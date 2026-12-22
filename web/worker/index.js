'use strict';

const { evaluateSeoRules } = require('../../src/core/seo-rules');
const { detectPlatform } = require('../../src/core/platform-notes');
const { validatePublicUrl } = require('./ssrf');
const { normalizeUrl, parseRobotsTxt, parseHtmlWithRewriter } = require('./parser');

const USER_AGENT = 'GoreyMedia-SEO-QuickScan/1.0 (+https://seo.goreyapps.com)';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function fetchWithRedirects(url, timeoutMs = 10000, maxRedirects = 6) {
  const redirectChain = [];
  let currentUrl = url;
  const startedAt = Date.now();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-AU,en;q=0.9'
        },
        signal: controller.signal
      });

      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        const nextUrl = normalizeUrl(location, currentUrl) || new URL(location, currentUrl).toString();
        const check = validatePublicUrl(nextUrl);
        if (!check.ok) {
          throw new Error(`Redirect blocked: ${check.error}`);
        }
        redirectChain.push({ url: currentUrl, status: res.status, location: check.url });
        currentUrl = check.url;
        res.body?.cancel?.().catch(() => {});
        continue;
      }

      return {
        response: res,
        finalUrl: currentUrl,
        redirectChain,
        responseTimeMs: Date.now() - startedAt
      };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects.');
}

async function fetchSmallText(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal
    });
    const contentType = res.headers.get('content-type') || '';
    const text = res.ok ? (await res.text()).slice(0, 60000) : '';
    return { ok: res.ok, status: res.status, contentType, text, url: res.url || url };
  } catch {
    return { ok: false, status: 0, contentType: '', text: '', url };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyTurnstile(token, secret, ip) {
  if (!secret) return true;
  if (!token) return false;
  const formData = new FormData();
  formData.append('secret', secret);
  formData.append('response', token);
  if (ip) formData.append('remoteip', ip);

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData
    });
    const data = await res.json();
    return Boolean(data.success);
  } catch {
    return false;
  }
}

function rateVital(metric, value) {
  if (value === null || value === undefined) return 'unknown';
  switch (metric) {
    case 'LCP': return value <= 2500 ? 'good' : value <= 4000 ? 'needs-improvement' : 'poor';
    case 'CLS': return value <= 0.1 ? 'good' : value <= 0.25 ? 'needs-improvement' : 'poor';
    case 'TBT': return value <= 200 ? 'good' : value <= 600 ? 'needs-improvement' : 'poor';
    case 'INP': return value <= 200 ? 'good' : value <= 500 ? 'needs-improvement' : 'poor';
    case 'FCP': return value <= 1800 ? 'good' : value <= 3000 ? 'needs-improvement' : 'poor';
    case 'TTFB': return value <= 800 ? 'good' : value <= 1800 ? 'needs-improvement' : 'poor';
    default: return 'unknown';
  }
}

function parsePsiResponse(data, formFactor) {
  const lhr = data.lighthouseResult || {};
  const audits = lhr.audits || {};
  const cats = lhr.categories || {};
  const score = (v) => (v === null || v === undefined ? null : Math.round(v * 100));

  const lcpVal = audits['largest-contentful-paint']?.numericValue ?? null;
  const clsVal = audits['cumulative-layout-shift']?.numericValue ?? null;
  const tbtVal = audits['total-blocking-time']?.numericValue ?? null;
  const fcpVal = audits['first-contentful-paint']?.numericValue ?? null;
  const ttfbVal = audits['server-response-time']?.numericValue ?? null;
  const siVal = audits['speed-index']?.numericValue ?? null;
  const inpVal = audits['interaction-to-next-paint']?.numericValue ?? null;

  const opportunities = Object.values(audits)
    .filter((a) => {
      if (!a || a.score === null || a.score >= 0.9) return false;
      const ms = Math.round(a.details?.overallSavingsMs || 0);
      const bytes = Math.round(a.details?.overallSavingsBytes || 0);
      return ms > 0 || bytes > 0;
    })
    .map((a) => ({
      id: a.id,
      title: a.title,
      displayValue: a.displayValue || '',
      savingsMs: Math.round(a.details?.overallSavingsMs || 0),
      savingsBytes: Math.round(a.details?.overallSavingsBytes || 0),
      items: (Array.isArray(a.details?.items) ? a.details.items : [])
        .slice(0, 5)
        .map((item) => ({
          url: typeof item.url === 'string' ? item.url : '',
          node: item.node?.snippet || item.node?.selector || item.node?.nodeLabel || '',
          wastedBytes: Math.round(item.wastedBytes || 0),
          wastedMs: Math.round(item.wastedMs || 0)
        }))
        .filter((i) => i.url || i.node)
    }))
    .sort((a, b) => (b.savingsMs - a.savingsMs) || (b.savingsBytes - a.savingsBytes))
    .slice(0, 8);

  // Extract LCP element
  let lcpElement = null;
  const lcpAudit = audits['largest-contentful-paint-element'];
  if (lcpAudit?.details?.items?.length) {
    for (const entry of lcpAudit.details.items) {
      const candidate = entry?.node ? entry : (Array.isArray(entry?.items) ? entry.items.find((s) => s?.node) : null);
      if (candidate?.node) {
        lcpElement = {
          selector: candidate.node.selector || '',
          snippet: (candidate.node.snippet || '').slice(0, 220),
          label: candidate.node.nodeLabel || ''
        };
        break;
      }
    }
  }

  // Extract CLS culprits
  const clsCulprits = [];
  const clsAudit = audits['layout-shift-elements'] || audits['layout-shifts'];
  if (clsAudit?.details?.items?.length) {
    for (const item of clsAudit.details.items.slice(0, 5)) {
      const shiftScore = typeof item.score === 'number' ? Number(item.score.toFixed(3)) : null;
      const snippet = (item.node?.snippet || '').slice(0, 200);
      const selector = item.node?.selector || '';
      if (snippet || selector || shiftScore) {
        clsCulprits.push({ score: shiftScore, selector, snippet });
      }
    }
  }

  return {
    formFactor,
    finalUrl: lhr.finalDisplayedUrl || lhr.finalUrl || data.id,
    lighthouseVersion: lhr.lighthouseVersion || '',
    categoryScores: {
      performance: score(cats.performance?.score),
      accessibility: score(cats.accessibility?.score),
      bestPractices: score(cats['best-practices']?.score),
      seo: score(cats.seo?.score)
    },
    coreWebVitals: {
      LCP: { shortLabel: 'LCP', label: 'Largest Contentful Paint', displayValue: audits['largest-contentful-paint']?.displayValue || 'N/A', rating: rateVital('LCP', lcpVal) },
      CLS: { shortLabel: 'CLS', label: 'Cumulative Layout Shift', displayValue: audits['cumulative-layout-shift']?.displayValue || 'N/A', rating: rateVital('CLS', clsVal) },
      TBT: { shortLabel: 'TBT', label: 'Total Blocking Time', displayValue: audits['total-blocking-time']?.displayValue || 'N/A', rating: rateVital('TBT', tbtVal) },
      INP: { shortLabel: 'INP', label: 'Interaction to Next Paint', displayValue: audits['interaction-to-next-paint']?.displayValue || (tbtVal !== null ? `~${Math.round(tbtVal)} ms (TBT proxy)` : 'N/A'), rating: inpVal !== null ? rateVital('INP', inpVal) : rateVital('TBT', tbtVal) },
      FCP: { shortLabel: 'FCP', label: 'First Contentful Paint', displayValue: audits['first-contentful-paint']?.displayValue || 'N/A', rating: rateVital('FCP', fcpVal) },
      TTFB: { shortLabel: 'TTFB', label: 'Time to First Byte', displayValue: ttfbVal !== null ? `${Math.round(ttfbVal)} ms` : 'N/A', rating: rateVital('TTFB', ttfbVal) },
      SI: { shortLabel: 'SI', label: 'Speed Index', displayValue: audits['speed-index']?.displayValue || 'N/A', rating: 'unknown' }
    },
    opportunities,
    lcpElement,
    clsCulprits,
    fieldDataAvailable: Boolean(data.loadingExperience?.overall_category),
    fieldOverall: data.loadingExperience?.overall_category || null
  };
}

async function handleSeoRequest(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const clientIp = request.headers.get('CF-Connecting-IP') || '';
  const turnstileOk = await verifyTurnstile(payload.turnstileToken, env.TURNSTILE_SECRET, clientIp);
  if (!turnstileOk) {
    return jsonResponse({ ok: false, error: 'Bot verification failed. Please refresh and try again.' }, 403);
  }

  const checked = validatePublicUrl(payload.url);
  if (!checked.ok) {
    return jsonResponse({ ok: false, error: checked.error }, 400);
  }

  const { url: targetUrl, origin } = checked;

  try {
    const [pageFetch, robotsRes, llmsRes] = await Promise.all([
      fetchWithRedirects(targetUrl),
      fetchSmallText(`${origin}/robots.txt`),
      fetchSmallText(`${origin}/llms.txt`)
    ]);

    const robotsParsed = robotsRes.ok && !/text\/html/i.test(robotsRes.contentType)
      ? parseRobotsTxt(robotsRes.text)
      : parseRobotsTxt('');

    const sitemapCandidate = robotsParsed.sitemaps[0] || `${origin}/sitemap.xml`;
    const sitemapRes = await fetchSmallText(sitemapCandidate);
    const sitemapExists = sitemapRes.ok && /<urlset|<sitemapindex/i.test(sitemapRes.text);
    const sitemapMatches = sitemapExists ? (sitemapRes.text.match(/<loc\s*>[^<]+<\/loc>/gi) || []) : [];

    const res = pageFetch.response;
    const contentType = res.headers.get('content-type') || '';
    const xRobotsTag = res.headers.get('x-robots-tag') || '';
    const isHtml = /text\/html|application\/xhtml\+xml/i.test(contentType);

    const parsedPage = isHtml
      ? await parseHtmlWithRewriter(res, pageFetch.finalUrl, origin)
      : {
          title: '', titleLength: 0, metaDescription: '', metaDescriptionLength: 0,
          canonical: '', metaRobots: '', viewport: '', lang: '', charset: '',
          headings: { h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], sequence: [] },
          images: [], wordCount: 0,
          openGraph: { title: '', description: '', image: '', type: '', url: '', siteName: '' },
          twitter: { card: '', title: '', description: '', image: '' },
          jsonLd: [], internalLinks: [], externalLinks: []
        };

    const pageRecord = {
      url: targetUrl,
      finalUrl: pageFetch.finalUrl,
      depth: 0,
      status: res.status,
      ok: res.ok,
      error: null,
      redirectChain: pageFetch.redirectChain,
      contentType,
      responseTimeMs: pageFetch.responseTimeMs,
      xRobotsTag,
      isHtml,
      inlinks: 0,
      ...parsedPage
    };

    const llmsExists = llmsRes.ok && !/text\/html/i.test(llmsRes.contentType) && llmsRes.text.trim().length > 0;

    const crawlResult = {
      startUrl: targetUrl,
      origin,
      mode: 'single',
      pages: [pageRecord],
      brokenLinks: [],
      siteFiles: {
        robots: {
          exists: robotsRes.ok && !/text\/html/i.test(robotsRes.contentType),
          url: robotsRes.url,
          status: robotsRes.status,
          sitemaps: robotsParsed.sitemaps,
          aiCrawlerRules: robotsParsed.aiCrawlerRules
        },
        sitemap: {
          exists: sitemapExists,
          url: sitemapRes.url,
          status: sitemapRes.status,
          urlCount: sitemapMatches.length
        },
        llmsTxt: {
          exists: llmsExists,
          url: llmsRes.url,
          status: llmsRes.status,
          length: llmsExists ? llmsRes.text.trim().length : 0
        }
      },
      summary: {
        pagesCrawled: 1,
        totalInternalLinks: parsedPage.internalLinks.length,
        totalExternalLinks: parsedPage.externalLinks.length,
        redirects: pageFetch.redirectChain.length > 0 ? 1 : 0
      }
    };

    const seo = evaluateSeoRules(crawlResult);
    const platform = detectPlatform({ crawl: crawlResult, speed: null });

    return jsonResponse({
      ok: true,
      targetUrl,
      completedAt: new Date().toISOString(),
      crawl: crawlResult,
      seo,
      platform
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || 'Failed to audit URL.' }, 502);
  }
}

async function handleSpeedRequest(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const checked = validatePublicUrl(payload.url);
  if (!checked.ok) {
    return jsonResponse({ ok: false, error: checked.error }, 400);
  }

  const strategy = payload.profile === 'desktop' ? 'desktop' : 'mobile';
  const params = new URLSearchParams();
  params.set('url', checked.url);
  params.set('strategy', strategy);
  params.append('category', 'performance');
  params.append('category', 'accessibility');
  params.append('category', 'best-practices');
  params.append('category', 'seo');
  if (env.PSI_API_KEY) {
    params.set('key', env.PSI_API_KEY);
  }

  try {
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return jsonResponse({
        ok: false,
        error: `PageSpeed Insights API error (${res.status}): ${text.slice(0, 200)}`
      }, 502);
    }
    const data = await res.json();
    const parsed = parsePsiResponse(data, strategy);
    return jsonResponse({ ok: true, profile: strategy, result: parsed });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || 'PageSpeed Insights request failed.' }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/api/seo') {
      return handleSeoRequest(request, env);
    }
    if (request.method === 'POST' && url.pathname === '/api/speed') {
      return handleSpeedRequest(request, env);
    }
    if (url.pathname === '/api/health') {
      return jsonResponse({ ok: true, service: 'seo.goreyapps.com' });
    }

    // Serve static frontend assets from web/public/
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};
