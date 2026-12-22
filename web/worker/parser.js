'use strict';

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

/**
 * Resolve a URL to the form that should be requested. Keeps the trailing slash, because
 * many servers redirect between the two forms.
 */
function resolveUrl(rawUrl, baseUrl) {
  try {
    const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Trim the trailing slash as well, for comparing or de-duplicating URLs. Never request this form.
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
 * Minimal robots.txt parser (mirrors src/core/crawler.js without importing cheerio).
 */
function parseRobotsTxt(content) {
  const result = {
    sitemaps: [],
    groups: {},
    aiCrawlerRules: {}
  };
  if (!content) return result;

  let currentAgents = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const commentIdx = rawLine.indexOf('#');
    const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      const agentKey = value.toLowerCase();
      if (!result.groups[agentKey]) result.groups[agentKey] = { allow: [], disallow: [] };
      if (
        currentAgents.length > 0 &&
        (result.groups[currentAgents[currentAgents.length - 1]].allow.length > 0 ||
         result.groups[currentAgents[currentAgents.length - 1]].disallow.length > 0)
      ) {
        currentAgents = [];
      }
      currentAgents.push(agentKey);
    } else if (directive === 'disallow' || directive === 'allow') {
      for (const agent of currentAgents) {
        if (value) result.groups[agent][directive].push(value);
      }
    } else if (directive === 'sitemap' && value) {
      result.sitemaps.push(value);
    }
  }

  for (const bot of AI_CRAWLERS) {
    const group = result.groups[bot.toLowerCase()];
    if (!group) {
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
      if (disallowsRoot && !allowsRoot) status = 'disallowed';
      else if (group.disallow.length === 0 || (allowsRoot && !disallowsRoot)) status = 'allowed';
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
 * Parse an HTML Response using Cloudflare Workers' streaming HTMLRewriter
 * (zero dependencies, ultra-low CPU time for Workers Free tier).
 */
async function parseHtmlWithRewriter(response, pageUrl, origin) {
  let title = '';
  let inTitle = false;
  let metaDescription = '';
  let canonical = '';
  let metaRobots = '';
  let viewport = '';
  let lang = '';
  let charset = '';

  const headings = { h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], sequence: [] };
  let activeHeading = null;

  const images = [];
  const openGraph = { title: '', description: '', image: '', type: '', url: '', siteName: '' };
  const twitter = { card: '', title: '', description: '', image: '' };

  const jsonLdChunks = [];
  let activeJsonLd = null;

  const internalLinks = [];
  const externalLinks = [];
  const seenInternal = new Set();
  const seenExternal = new Set();

  let inBody = false;
  let skipDepth = 0;
  let bodyText = '';

  const rewriter = new HTMLRewriter()
    .on('html', {
      element(el) {
        if (!lang) lang = (el.getAttribute('lang') || '').trim();
      }
    })
    .on('title', {
      element(el) {
        if (!title) {
          inTitle = true;
          el.onEndTag(() => { inTitle = false; });
        }
      },
      text(chunk) {
        if (inTitle) title += chunk.text;
      }
    })
    .on('meta', {
      element(el) {
        const name = (el.getAttribute('name') || '').toLowerCase();
        const prop = (el.getAttribute('property') || '').toLowerCase();
        const content = (el.getAttribute('content') || '').trim();
        const cs = (el.getAttribute('charset') || '').trim();
        if (cs && !charset) charset = cs;
        if (name === 'description' && !metaDescription) metaDescription = content;
        else if (name === 'robots' && !metaRobots) metaRobots = content;
        else if (name === 'viewport' && !viewport) viewport = content;
        else if (prop === 'og:title' && !openGraph.title) openGraph.title = content;
        else if (prop === 'og:description' && !openGraph.description) openGraph.description = content;
        else if (prop === 'og:image' && !openGraph.image) openGraph.image = content;
        else if (prop === 'og:type' && !openGraph.type) openGraph.type = content;
        else if (prop === 'og:url' && !openGraph.url) openGraph.url = content;
        else if (prop === 'og:site_name' && !openGraph.siteName) openGraph.siteName = content;
        else if (name === 'twitter:card' && !twitter.card) twitter.card = content;
        else if (name === 'twitter:title' && !twitter.title) twitter.title = content;
        else if (name === 'twitter:description' && !twitter.description) twitter.description = content;
        else if (name === 'twitter:image' && !twitter.image) twitter.image = content;
      }
    })
    .on('link[rel]', {
      element(el) {
        const rel = (el.getAttribute('rel') || '').toLowerCase();
        if (/\bcanonical\b/.test(rel) && !canonical) {
          const href = (el.getAttribute('href') || '').trim();
          canonical = href ? (resolveUrl(href, pageUrl) || href) : '';
        }
      }
    })
    .on('h1, h2, h3, h4, h5, h6', {
      element(el) {
        const tag = el.tagName.toLowerCase();
        activeHeading = { tag, level: Number(tag[1]), text: '' };
        el.onEndTag(() => {
          const clean = activeHeading.text.replace(/\s+/g, ' ').trim();
          headings[activeHeading.tag].push(clean);
          headings.sequence.push({ level: activeHeading.level, tag: activeHeading.tag, text: clean.slice(0, 120) });
          activeHeading = null;
        });
      },
      text(chunk) {
        if (activeHeading) activeHeading.text += chunk.text;
      }
    })
    .on('img', {
      element(el) {
        const src = (el.getAttribute('src') || el.getAttribute('data-src') || '').trim();
        const hasAlt = el.hasAttribute('alt');
        const alt = hasAlt ? (el.getAttribute('alt') || '').trim() : '';
        images.push({
          src: src ? (resolveUrl(src, pageUrl) || src) : '',
          alt,
          hasAlt,
          isEmptyAlt: hasAlt && alt.length === 0,
          loading: (el.getAttribute('loading') || '').trim(),
          width: el.getAttribute('width') || '',
          height: el.getAttribute('height') || ''
        });
      }
    })
    .on('script[type="application/ld+json"]', {
      element(el) {
        activeJsonLd = '';
        el.onEndTag(() => {
          jsonLdChunks.push(activeJsonLd);
          activeJsonLd = null;
        });
      },
      text(chunk) {
        if (activeJsonLd !== null) activeJsonLd += chunk.text;
      }
    })
    .on('a[href]', {
      element(el) {
        const href = (el.getAttribute('href') || '').trim();
        if (!href || /^(mailto:|tel:|javascript:|data:|#)/i.test(href)) return;
        const resolved = resolveUrl(href, pageUrl);
        if (!resolved) return;
        const key = normalizeUrl(resolved);
        const rel = (el.getAttribute('rel') || '').trim().toLowerCase();
        const nofollow = /\bnofollow\b/.test(rel);
        try {
          if (new URL(resolved).origin === origin) {
            if (!seenInternal.has(key)) {
              seenInternal.add(key);
              internalLinks.push({ url: resolved, text: '', rel, nofollow, status: null });
            }
          } else {
            if (!seenExternal.has(key)) {
              seenExternal.add(key);
              externalLinks.push({ url: resolved, text: '', rel, nofollow });
            }
          }
        } catch {
          // ignore
        }
      }
    })
    .on('body', {
      element(el) {
        inBody = true;
        el.onEndTag(() => { inBody = false; });
      },
      text(chunk) {
        if (inBody && skipDepth === 0) bodyText += chunk.text + ' ';
      }
    })
    .on('body script, body style, body noscript, body svg, body template', {
      element(el) {
        skipDepth++;
        el.onEndTag(() => { skipDepth = Math.max(0, skipDepth - 1); });
      }
    });

  // Stream through HTMLRewriter and discard body bytes
  await rewriter.transform(response).text();

  const cleanTitle = title.replace(/\s+/g, ' ').trim();
  const cleanWords = bodyText.replace(/\s+/g, ' ').trim();
  const wordCount = cleanWords ? cleanWords.split(' ').filter(Boolean).length : 0;

  const jsonLd = jsonLdChunks.map((rawBlock) => {
    const raw = (rawBlock || '').trim();
    if (!raw) return { raw: '', valid: false, error: 'Empty JSON-LD script block', type: null };
    try {
      const parsed = JSON.parse(raw);
      let type = null;
      if (parsed && typeof parsed === 'object') {
        if (parsed['@type']) {
          type = Array.isArray(parsed['@type']) ? parsed['@type'].join(', ') : String(parsed['@type']);
        } else if (Array.isArray(parsed['@graph'])) {
          type = parsed['@graph'].map((i) => i?.['@type']).filter(Boolean).join(', ') || '@graph';
        }
      }
      return { raw: raw.slice(0, 300), valid: true, error: null, type };
    } catch (err) {
      return { raw: raw.slice(0, 300), valid: false, error: err.message, type: null };
    }
  });

  return {
    title: cleanTitle,
    titleLength: cleanTitle.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    canonical,
    metaRobots,
    viewport,
    lang,
    charset,
    headings,
    images: images.slice(0, 100),
    wordCount,
    openGraph,
    twitter,
    jsonLd,
    internalLinks: internalLinks.slice(0, 150),
    externalLinks: externalLinks.slice(0, 100)
  };
}

module.exports = {
  resolveUrl,
  normalizeUrl,
  parseRobotsTxt,
  parseHtmlWithRewriter
};
