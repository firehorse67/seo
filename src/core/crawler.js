'use strict';

const cheerio = require('cheerio');

const DEFAULT_USER_AGENT = 'SEO-Speed-Auditor/1.0 (+https://github.com/firehorse67/seo)';
const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-Web',
  'anthropic-ai',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
  'Bytespider',
  'Applebot-Extended',
  'Meta-ExternalAgent',
  'cohere-ai'
];

const NON_HTML_EXTENSIONS = /\.(jpg|jpeg|png|gif|webp|avif|svg|ico|bmp|pdf|zip|tar|gz|bz2|rar|7z|mp3|mp4|webm|ogg|wav|woff|woff2|ttf|eot|otf|css|js|mjs|json|xml|txt|csv|rss|atom)$/i;

/**
 * Resolve a URL to the form that should be requested (strips hash, lowercases host).
 * The trailing slash is kept, because many servers redirect between the two forms.
 */
function resolveUrl(rawUrl, baseUrl) {
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    // Normalize default ports
    if ((parsed.protocol === 'http:' && parsed.port === '80') ||
        (parsed.protocol === 'https:' && parsed.port === '443')) {
      parsed.port = '';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalize a URL string to a canonical crawl key (resolveUrl plus trailing slash trimmed except root).
 * Use this to compare or de-duplicate URLs, never to request them.
 */
function normalizeUrl(rawUrl, baseUrl) {
  const resolved = resolveUrl(rawUrl, baseUrl);
  if (!resolved) return null;
  const parsed = new URL(resolved);
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }
  return parsed.toString();
}

/**
 * Ensure user-provided input has a protocol scheme.
 */
function sanitizeStartUrl(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a valid URL.');
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const resolved = resolveUrl(withScheme);
  if (!resolved) {
    throw new Error(`Invalid URL: ${trimmed}`);
  }
  return resolved;
}

/**
 * Minimal RFC 9309-inspired robots.txt parser.
 */
function parseRobotsTxt(content) {
  const result = {
    raw: content || '',
    sitemaps: [],
    groups: {},
    aiCrawlerRules: {}
  };

  if (!content) return result;

  let currentAgents = [];
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf('#');
    const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      const agentKey = value.toLowerCase();
      if (!result.groups[agentKey]) {
        result.groups[agentKey] = { allow: [], disallow: [] };
      }
      // Consecutive user-agent lines share the following rules
      if (currentAgents.length > 0 &&
          (result.groups[currentAgents[currentAgents.length - 1]].allow.length > 0 ||
           result.groups[currentAgents[currentAgents.length - 1]].disallow.length > 0)) {
        currentAgents = [];
      }
      currentAgents.push(agentKey);
    } else if (directive === 'disallow' || directive === 'allow') {
      for (const agent of currentAgents) {
        if (value) {
          result.groups[agent][directive].push(value);
        }
      }
    } else if (directive === 'sitemap' && value) {
      result.sitemaps.push(value);
    }
  }

  for (const bot of AI_CRAWLERS) {
    const key = bot.toLowerCase();
    const group = result.groups[key];
    if (!group) {
      // Check wildcard fallback
      const wildcard = result.groups['*'];
      const blockedByWildcard = wildcard && wildcard.disallow.includes('/') && !wildcard.allow.includes('/');
      result.aiCrawlerRules[bot] = {
        explicit: false,
        status: blockedByWildcard ? 'disallowed-by-wildcard' : 'unspecified',
        allow: [],
        disallow: []
      };
    } else {
      const disallowsRoot = group.disallow.includes('/');
      const allowsRoot = group.allow.includes('/');
      let status = 'partial';
      if (disallowsRoot && !allowsRoot) {
        status = 'disallowed';
      } else if (group.disallow.length === 0 || (allowsRoot && !disallowsRoot)) {
        status = 'allowed';
      }
      result.aiCrawlerRules[bot] = {
        explicit: true,
        status,
        allow: group.allow,
        disallow: group.disallow
      };
    }
  }

  return result;
}

/**
 * Determine if a given URL path is allowed by parsed robots.txt for a user-agent.
 */
function isAllowedByRobots(robots, urlStr, userAgent = '*') {
  if (!robots || !robots.groups) return true;
  let pathname = '/';
  try {
    const u = new URL(urlStr);
    pathname = u.pathname + u.search;
  } catch {
    return true;
  }

  const uaLower = userAgent.toLowerCase();
  const group = robots.groups[uaLower] || robots.groups['*'];
  if (!group) return true;

  const matchLength = (pattern, target) => {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    const regex = new RegExp('^' + escaped);
    return regex.test(target) ? pattern.length : -1;
  };

  let bestAllow = -1;
  for (const p of group.allow) {
    const len = matchLength(p, pathname);
    if (len > bestAllow) bestAllow = len;
  }

  let bestDisallow = -1;
  for (const p of group.disallow) {
    const len = matchLength(p, pathname);
    if (len > bestDisallow) bestDisallow = len;
  }

  if (bestAllow === -1 && bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

/**
 * Fetch a URL following redirects manually so we capture every hop in the redirect chain.
 */
async function fetchWithRedirects(url, options = {}) {
  const {
    timeoutMs = 12000,
    maxRedirects = 8,
    method = 'GET',
    userAgent = DEFAULT_USER_AGENT,
    signal
  } = options;

  const redirectChain = [];
  let currentUrl = url;
  const startTime = Date.now();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw new Error('Audit cancelled by user.');
      }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const response = await fetch(currentUrl, {
        method,
        redirect: 'manual',
        headers: {
          'User-Agent': userAgent,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        signal: controller.signal
      });

      const status = response.status;
      const location = response.headers.get('location');

      if (status >= 300 && status < 400 && location) {
        const nextUrl = resolveUrl(location, currentUrl) || new URL(location, currentUrl).toString();
        redirectChain.push({ url: currentUrl, status, location: nextUrl });
        currentUrl = nextUrl;
        // Consume body to free socket
        response.body?.cancel?.().catch(() => {});
        if (hop === maxRedirects) {
          return {
            ok: false,
            status,
            finalUrl: currentUrl,
            redirectChain,
            headers: response.headers,
            body: '',
            responseTimeMs: Date.now() - startTime,
            error: `Exceeded maximum redirects (${maxRedirects})`
          };
        }
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      let body = '';
      if (method === 'GET' && /text\/|xml|json|javascript/i.test(contentType)) {
        body = await response.text();
      } else if (method === 'GET') {
        response.body?.cancel?.().catch(() => {});
      }

      return {
        ok: response.ok,
        status,
        finalUrl: currentUrl,
        redirectChain,
        contentType,
        xRobotsTag: response.headers.get('x-robots-tag') || '',
        contentLength: body.length,
        body,
        responseTimeMs: Date.now() - startTime,
        error: null
      };
    } catch (err) {
      if (signal?.aborted) {
        throw new Error('Audit cancelled by user.');
      }
      return {
        ok: false,
        status: 0,
        finalUrl: currentUrl,
        redirectChain,
        contentType: '',
        xRobotsTag: '',
        contentLength: 0,
        body: '',
        responseTimeMs: Date.now() - startTime,
        error: err.name === 'AbortError' ? `Request timed out after ${timeoutMs}ms` : (err.message || String(err))
      };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Parse an HTML document into structured SEO metadata, headings, images, links, social tags, and JSON-LD.
 */
function parseHtmlPage(html, pageUrl, origin) {
  const $ = cheerio.load(html || '');

  const title = $('head > title').first().text().trim() || $('title').first().text().trim();
  const metaDescription = ($('meta[name="description" i]').first().attr('content') || '').trim();
  const canonicalRaw = ($('link[rel="canonical" i]').first().attr('href') || '').trim();
  const canonical = canonicalRaw ? (resolveUrl(canonicalRaw, pageUrl) || canonicalRaw) : '';
  const metaRobots = ($('meta[name="robots" i]').first().attr('content') || '').trim();
  const viewport = ($('meta[name="viewport" i]').first().attr('content') || '').trim();
  const lang = ($('html').attr('lang') || '').trim();
  const charset = ($('meta[charset]').attr('charset') || '').trim() ||
    ($('meta[http-equiv="content-type" i]').attr('content') || '').trim();

  // Headings
  const headings = { h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], sequence: [] };
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const level = Number(tag[1]);
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    headings[tag].push(text);
    headings.sequence.push({ level, tag, text: text.slice(0, 120) });
  });

  // Images
  const images = [];
  $('img').each((_, el) => {
    const $el = $(el);
    const src = ($el.attr('src') || $el.attr('data-src') || '').trim();
    const altAttr = $el.attr('alt');
    const hasAlt = altAttr !== undefined;
    const alt = hasAlt ? altAttr.trim() : '';
    images.push({
      src: src ? (resolveUrl(src, pageUrl) || src) : '',
      alt,
      hasAlt,
      isEmptyAlt: hasAlt && alt.length === 0,
      loading: ($el.attr('loading') || '').trim(),
      width: $el.attr('width') || '',
      height: $el.attr('height') || ''
    });
  });

  // Open Graph & Twitter/X
  const openGraph = {
    title: ($('meta[property="og:title" i]').attr('content') || '').trim(),
    description: ($('meta[property="og:description" i]').attr('content') || '').trim(),
    image: ($('meta[property="og:image" i]').attr('content') || '').trim(),
    type: ($('meta[property="og:type" i]').attr('content') || '').trim(),
    url: ($('meta[property="og:url" i]').attr('content') || '').trim(),
    siteName: ($('meta[property="og:site_name" i]').attr('content') || '').trim()
  };

  const twitter = {
    card: ($('meta[name="twitter:card" i]').attr('content') || '').trim(),
    title: ($('meta[name="twitter:title" i]').attr('content') || '').trim(),
    description: ($('meta[name="twitter:description" i]').attr('content') || '').trim(),
    image: ($('meta[name="twitter:image" i]').attr('content') || '').trim()
  };

  // JSON-LD structured data validation
  const jsonLd = [];
  $('script[type="application/ld+json" i]').each((_, el) => {
    const raw = ($(el).html() || '').trim();
    if (!raw) {
      jsonLd.push({ raw: '', valid: false, error: 'Empty JSON-LD script block', type: null });
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      let type = null;
      if (parsed && typeof parsed === 'object') {
        if (parsed['@type']) {
          type = Array.isArray(parsed['@type']) ? parsed['@type'].join(', ') : String(parsed['@type']);
        } else if (Array.isArray(parsed['@graph'])) {
          type = parsed['@graph'].map((item) => item?.['@type']).filter(Boolean).join(', ') || '@graph';
        }
      }
      jsonLd.push({ raw: raw.slice(0, 500), valid: true, error: null, type });
    } catch (err) {
      jsonLd.push({ raw: raw.slice(0, 500), valid: false, error: err.message, type: null });
    }
  });

  // Links (internal vs external)
  const internalLinks = [];
  const externalLinks = [];
  const seenInternal = new Set();
  const seenExternal = new Set();

  $('a[href]').each((_, el) => {
    const $el = $(el);
    const href = ($el.attr('href') || '').trim();
    if (!href || /^(mailto:|tel:|javascript:|data:|#)/i.test(href)) return;

    const resolved = resolveUrl(href, pageUrl);
    if (!resolved) return;
    const key = normalizeUrl(resolved);

    const text = $el.text().replace(/\s+/g, ' ').trim().slice(0, 120);
    const rel = ($el.attr('rel') || '').trim().toLowerCase();
    const nofollow = /\bnofollow\b/.test(rel);

    try {
      const targetOrigin = new URL(resolved).origin;
      if (targetOrigin === origin) {
        if (!seenInternal.has(key)) {
          seenInternal.add(key);
          internalLinks.push({ url: resolved, text, rel, nofollow, status: null });
        }
      } else {
        if (!seenExternal.has(key)) {
          seenExternal.add(key);
          externalLinks.push({ url: resolved, text, rel, nofollow });
        }
      }
    } catch {
      // Ignore malformed URLs
    }
  });

  // Word count (visible text in body)
  const $clone = cheerio.load(html || '');
  $clone('script, style, noscript, svg, template').remove();
  const bodyText = ($clone('body').text() || '').replace(/\s+/g, ' ').trim();
  const wordCount = bodyText ? bodyText.split(' ').filter((w) => w.length > 0).length : 0;

  return {
    title,
    titleLength: title.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    canonical,
    metaRobots,
    viewport,
    lang,
    charset,
    headings,
    images,
    wordCount,
    openGraph,
    twitter,
    jsonLd,
    internalLinks,
    externalLinks
  };
}

/**
 * Inspect site-level files: robots.txt, sitemap.xml, and llms.txt.
 */
async function inspectSiteFiles(origin, options = {}) {
  const { signal, onProgress } = options;

  onProgress?.({ phase: 'site-files', message: `Checking ${origin}/robots.txt, sitemap.xml, and llms.txt...` });

  const [robotsRes, llmsRes] = await Promise.all([
    fetchWithRedirects(`${origin}/robots.txt`, { timeoutMs: 8000, signal }),
    fetchWithRedirects(`${origin}/llms.txt`, { timeoutMs: 8000, signal })
  ]);

  const robotsParsed = robotsRes.ok && robotsRes.body
    ? parseRobotsTxt(robotsRes.body)
    : parseRobotsTxt('');

  // Check declared sitemap first, else fallback to /sitemap.xml
  const sitemapCandidates = robotsParsed.sitemaps.length > 0
    ? [robotsParsed.sitemaps[0], `${origin}/sitemap.xml`]
    : [`${origin}/sitemap.xml`];

  const uniqueCandidates = [...new Set(sitemapCandidates)];
  let sitemapInfo = {
    exists: false,
    url: `${origin}/sitemap.xml`,
    status: 0,
    urlCount: 0,
    isSitemapIndex: false,
    error: null
  };

  for (const candidate of uniqueCandidates) {
    const res = await fetchWithRedirects(candidate, { timeoutMs: 8000, signal });
    if (res.ok && res.body && /<urlset|<sitemapindex/i.test(res.body)) {
      const isIndex = /<sitemapindex/i.test(res.body);
      const matches = res.body.match(/<loc\s*>[^<]+<\/loc>/gi) || [];
      sitemapInfo = {
        exists: true,
        url: res.finalUrl,
        status: res.status,
        urlCount: matches.length,
        isSitemapIndex: isIndex,
        error: null
      };
      break;
    } else if (!sitemapInfo.status) {
      sitemapInfo = {
        exists: false,
        url: candidate,
        status: res.status,
        urlCount: 0,
        isSitemapIndex: false,
        error: res.error
      };
    }
  }

  const llmsExists = llmsRes.ok && llmsRes.body &&
    !/text\/html/i.test(llmsRes.contentType || '') &&
    llmsRes.body.trim().length > 0;

  return {
    robots: {
      exists: robotsRes.ok && !/text\/html/i.test(robotsRes.contentType || ''),
      url: robotsRes.finalUrl || `${origin}/robots.txt`,
      status: robotsRes.status,
      sitemaps: robotsParsed.sitemaps,
      aiCrawlerRules: robotsParsed.aiCrawlerRules,
      rawPreview: (robotsRes.body || '').slice(0, 4000),
      parsed: robotsParsed
    },
    sitemap: sitemapInfo,
    llmsTxt: {
      exists: Boolean(llmsExists),
      url: llmsRes.finalUrl || `${origin}/llms.txt`,
      status: llmsRes.status,
      length: llmsExists ? llmsRes.body.trim().length : 0,
      preview: llmsExists ? llmsRes.body.trim().slice(0, 1500) : ''
    }
  };
}

/**
 * Same-domain BFS crawler.
 */
async function crawlSite(inputUrl, options = {}) {
  const {
    maxPages = 1,
    respectRobots = true,
    verifyLinks = true,
    timeoutMs = 12000,
    concurrency = 3,
    signal,
    onProgress
  } = options;

  const startUrl = sanitizeStartUrl(inputUrl);
  const effectiveMaxPages = Math.max(1, Math.min(200, Number(maxPages) || 1));

  const crawlStartedAt = Date.now();
  onProgress?.({ phase: 'crawl', message: `Fetching ${startUrl}...`, currentUrl: startUrl });

  // Fetch the start page first: if it redirects (e.g. example.com to www.example.com),
  // the site being audited is the one it lands on.
  const startResponse = await fetchWithRedirects(startUrl, { timeoutMs, signal });
  const landingUrl = startResponse.error ? startUrl : startResponse.finalUrl;
  const origin = new URL(landingUrl).origin;

  const siteFiles = await inspectSiteFiles(origin, { signal, onProgress });
  const robotsParsed = siteFiles.robots.exists ? siteFiles.robots.parsed : null;

  // visited, urlStatusMap and inlinkCounts are keyed by normalizeUrl(), not by the requested URL
  const visited = new Set([normalizeUrl(startUrl), normalizeUrl(landingUrl)]);
  const queue = [{ url: startUrl, depth: 0, response: startResponse }];
  const pages = [];
  const skippedByRobots = [];
  const urlStatusMap = new Map();

  async function processUrl(item) {
    const { url, depth } = item;

    if (respectRobots && depth > 0 && robotsParsed && !isAllowedByRobots(robotsParsed, url)) {
      skippedByRobots.push(url);
      onProgress?.({
        phase: 'crawl',
        message: `Skipped (robots.txt): ${url}`,
        crawled: pages.length,
        totalQueued: visited.size,
        maxPages: effectiveMaxPages,
        currentUrl: url
      });
      return;
    }

    onProgress?.({
      phase: 'crawl',
      message: `Crawling (${pages.length + 1}/${effectiveMaxPages}): ${url}`,
      crawled: pages.length,
      totalQueued: visited.size,
      maxPages: effectiveMaxPages,
      currentUrl: url
    });

    const res = item.response || await fetchWithRedirects(url, { timeoutMs, signal });
    const finalKey = normalizeUrl(res.finalUrl || url);
    urlStatusMap.set(normalizeUrl(url), res.status);
    urlStatusMap.set(finalKey, res.status);

    // A redirecting link is reported as a redirect; its destination is audited as a page of its own.
    if (effectiveMaxPages > 1 && res.ok && !visited.has(finalKey) && new URL(res.finalUrl).origin === origin) {
      visited.add(finalKey);
      queue.push({ url: res.finalUrl, depth });
    }

    const isHtml = /text\/html|application\/xhtml\+xml/i.test(res.contentType || '') ||
      (res.body && /^\s*<!doctype html|^\s*<html/i.test(res.body));

    const parsed = isHtml ? parseHtmlPage(res.body, res.finalUrl || url, origin) : {
      title: '',
      titleLength: 0,
      metaDescription: '',
      metaDescriptionLength: 0,
      canonical: '',
      metaRobots: '',
      viewport: '',
      lang: '',
      charset: '',
      headings: { h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], sequence: [] },
      images: [],
      wordCount: 0,
      openGraph: { title: '', description: '', image: '', type: '', url: '', siteName: '' },
      twitter: { card: '', title: '', description: '', image: '' },
      jsonLd: [],
      internalLinks: [],
      externalLinks: []
    };

    const pageRecord = {
      url,
      finalUrl: res.finalUrl || url,
      depth,
      status: res.status,
      ok: res.ok,
      error: res.error,
      redirectChain: res.redirectChain,
      contentType: res.contentType,
      contentLength: res.contentLength,
      responseTimeMs: res.responseTimeMs,
      xRobotsTag: res.xRobotsTag,
      isHtml,
      inlinks: 0,
      ...parsed
    };

    pages.push(pageRecord);

    // Enqueue newly discovered same-domain links if within maxPages
    if (effectiveMaxPages > 1 && isHtml && res.ok) {
      for (const link of parsed.internalLinks) {
        if (visited.size >= effectiveMaxPages * 3) break;
        if (NON_HTML_EXTENSIONS.test(new URL(link.url).pathname)) continue;
        const linkKey = normalizeUrl(link.url);
        if (!visited.has(linkKey)) {
          visited.add(linkKey);
          queue.push({ url: link.url, depth: depth + 1 });
        }
      }
      // Also enqueue canonical if same-origin and not visited
      if (parsed.canonical) {
        try {
          const canonicalKey = normalizeUrl(parsed.canonical);
          if (new URL(parsed.canonical).origin === origin && !visited.has(canonicalKey)) {
            visited.add(canonicalKey);
            queue.push({ url: parsed.canonical, depth: depth + 1 });
          }
        } catch {
          // ignore
        }
      }
    }
  }

  // BFS loop with bounded concurrency
  while (queue.length > 0 && pages.length < effectiveMaxPages) {
    if (signal?.aborted) {
      throw new Error('Audit cancelled by user.');
    }
    const remaining = effectiveMaxPages - pages.length;
    const batch = queue.splice(0, Math.min(concurrency, remaining, queue.length));
    await Promise.all(batch.map((item) => processUrl(item)));
  }

  // Optionally verify status of uncrawled internal links (capped for speed)
  const brokenLinks = [];
  if (verifyLinks) {
    const uncrawledLinks = new Map();
    for (const page of pages) {
      for (const link of page.internalLinks) {
        const linkKey = normalizeUrl(link.url);
        if (!urlStatusMap.has(linkKey) && !uncrawledLinks.has(linkKey)) {
          uncrawledLinks.set(linkKey, link.url);
        }
      }
    }
    const toCheck = [...uncrawledLinks.values()].slice(0, 30);
    if (toCheck.length > 0) {
      onProgress?.({
        phase: 'links',
        message: `Verifying ${toCheck.length} internal link target(s)...`,
        crawled: pages.length,
        totalQueued: visited.size,
        maxPages: effectiveMaxPages
      });
      for (let i = 0; i < toCheck.length; i += 5) {
        if (signal?.aborted) throw new Error('Audit cancelled by user.');
        const chunk = toCheck.slice(i, i + 5);
        await Promise.all(chunk.map(async (targetUrl) => {
          const check = await fetchWithRedirects(targetUrl, {
            method: 'HEAD',
            timeoutMs: 6000,
            maxRedirects: 5,
            signal
          });
          // Fallback to GET if HEAD is disallowed (405) or blocked (403)
          if (check.status === 405 || check.status === 403 || check.status === 0) {
            const getCheck = await fetchWithRedirects(targetUrl, {
              method: 'GET',
              timeoutMs: 6000,
              maxRedirects: 5,
              signal
            });
            urlStatusMap.set(normalizeUrl(targetUrl), getCheck.status);
          } else {
            urlStatusMap.set(normalizeUrl(targetUrl), check.status);
          }
        }));
      }
    }
  }

  // Compute inlink counts and populate link statuses / broken links
  const inlinkCounts = new Map();
  for (const page of pages) {
    for (const link of page.internalLinks) {
      const linkKey = normalizeUrl(link.url);
      const targetStatus = urlStatusMap.get(linkKey) ?? null;
      link.status = targetStatus;
      inlinkCounts.set(linkKey, (inlinkCounts.get(linkKey) || 0) + 1);
      if (targetStatus !== null && (targetStatus >= 400 || targetStatus === 0)) {
        brokenLinks.push({
          sourceUrl: page.url,
          targetUrl: link.url,
          anchorText: link.text,
          status: targetStatus
        });
      }
    }
  }

  // Links that reach a page through a redirect count as inlinks to that page too
  const redirectedInlinks = new Map();
  for (const page of pages) {
    const key = normalizeUrl(page.url);
    const finalKey = normalizeUrl(page.finalUrl);
    if (key !== finalKey) {
      redirectedInlinks.set(finalKey, (redirectedInlinks.get(finalKey) || 0) + (inlinkCounts.get(key) || 0));
    }
  }

  for (const page of pages) {
    const key = normalizeUrl(page.url);
    const finalKey = normalizeUrl(page.finalUrl);
    page.inlinks = key === finalKey
      ? (inlinkCounts.get(key) || 0) + (redirectedInlinks.get(key) || 0)
      : (inlinkCounts.get(key) || 0) + (inlinkCounts.get(finalKey) || 0);
  }

  // Strip raw parsed robots helper before returning serializable data
  const serializableSiteFiles = {
    robots: {
      exists: siteFiles.robots.exists,
      url: siteFiles.robots.url,
      status: siteFiles.robots.status,
      sitemaps: siteFiles.robots.sitemaps,
      aiCrawlerRules: siteFiles.robots.aiCrawlerRules,
      rawPreview: siteFiles.robots.rawPreview
    },
    sitemap: siteFiles.sitemap,
    llmsTxt: siteFiles.llmsTxt
  };

  onProgress?.({
    phase: 'crawl-done',
    message: `Crawled ${pages.length} page(s) in ${((Date.now() - crawlStartedAt) / 1000).toFixed(1)}s.`,
    crawled: pages.length,
    totalQueued: visited.size,
    maxPages: effectiveMaxPages
  });

  return {
    startUrl,
    origin,
    mode: effectiveMaxPages > 1 ? 'crawl' : 'single',
    maxPages: effectiveMaxPages,
    respectRobots,
    durationMs: Date.now() - crawlStartedAt,
    crawledAt: new Date().toISOString(),
    pages,
    brokenLinks,
    skippedByRobots,
    siteFiles,
    summary: {
      pagesCrawled: pages.length,
      htmlPages: pages.filter((p) => p.isHtml).length,
      redirects: pages.filter((p) => p.redirectChain && p.redirectChain.length > 0).length,
      brokenPages: pages.filter((p) => p.status >= 400 || p.status === 0).length,
      brokenLinks: brokenLinks.length,
      totalInternalLinks: pages.reduce((acc, p) => acc + p.internalLinks.length, 0),
      totalExternalLinks: pages.reduce((acc, p) => acc + p.externalLinks.length, 0)
    }
  };
}

module.exports = {
  AI_CRAWLERS,
  crawlSite,
  sanitizeStartUrl,
  resolveUrl,
  normalizeUrl,
  parseRobotsTxt,
  isAllowedByRobots,
  parseHtmlPage
};
