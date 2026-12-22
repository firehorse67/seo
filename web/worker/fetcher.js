'use strict';

const { validatePublicUrl } = require('./ssrf');
const { resolveUrl } = require('./parser');

const USER_AGENT = 'GoreyMedia-SEO-QuickScan/1.0 (+https://seo.goreyapps.com)';

/**
 * Fetch a URL, following redirects manually so that the first URL and every hop
 * pass the public-address check before they are requested.
 */
async function fetchWithRedirects(url, { timeoutMs = 10000, maxRedirects = 6, signal } = {}) {
  const first = validatePublicUrl(url);
  if (!first.ok) throw new Error(first.error);

  const redirectChain = [];
  let currentUrl = first.url;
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
        signal: signal || controller.signal
      });

      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        const nextUrl = resolveUrl(location, currentUrl) || new URL(location, currentUrl).toString();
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

/**
 * Fetch a small site file (robots.txt, sitemap.xml, llms.txt). Never throws: a blocked,
 * failed or timed-out request is reported as status 0. The timeout covers the body too.
 */
async function fetchSmallText(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { response, finalUrl } = await fetchWithRedirects(url, { maxRedirects: 5, signal: controller.signal });
    const contentType = response.headers.get('content-type') || '';
    const text = response.ok ? (await response.text()).slice(0, 60000) : '';
    return { ok: response.ok, status: response.status, contentType, text, url: finalUrl };
  } catch {
    return { ok: false, status: 0, contentType: '', text: '', url };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchWithRedirects, fetchSmallText };
