'use strict';

const SEVERITY_ORDER = { Critical: 0, Warning: 1, Info: 2 };

const CATEGORY_WEIGHTS = {
  'Metadata & Indexing': 35,
  'Structure & Accessibility': 30,
  'Content & Social': 25,
  'AI Visibility': 10
};

function scoreToGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

function clampScore(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function isNoindexPage(page) {
  const combined = `${page.metaRobots || ''} ${page.xRobotsTag || ''}`.toLowerCase();
  return /\bnoindex\b/.test(combined);
}

function isRedirectedPage(page) {
  return Array.isArray(page.redirectChain) && page.redirectChain.length > 0;
}

/**
 * Should this record's HTML be checked? A redirecting link is skipped, because its destination is
 * audited as its own page. The start page, and a redirect that only adds or removes a trailing
 * slash, have no separate record, so the page they land on is checked here.
 */
function hasAuditableContent(page) {
  if (!isRedirectedPage(page) || page.depth === 0) return true;
  const withoutSlash = (url) => String(url || '').replace(/\/(?=$|\?)/, '');
  return withoutSlash(page.url) === withoutSlash(page.finalUrl);
}

/**
 * Evaluate a crawlResult with the deterministic, weighted SEO rule engine.
 */
function evaluateSeoRules(crawlResult) {
  const pages = crawlResult.pages || [];
  const htmlPages = pages.filter((p) => p.isHtml);
  const auditableHtmlPages = htmlPages.filter(hasAuditableContent);
  const indexableHtmlPages = auditableHtmlPages.filter((p) => !isNoindexPage(p));
  const siteFiles = crawlResult.siteFiles || { robots: {}, sitemap: {}, llmsTxt: {} };
  const brokenLinks = crawlResult.brokenLinks || [];
  const isMultiPage = (crawlResult.mode === 'crawl') || pages.length > 1;

  const issues = [];
  const categoryStats = {};

  for (const [name, weight] of Object.entries(CATEGORY_WEIGHTS)) {
    categoryStats[name] = {
      name,
      weight,
      deductions: 0,
      passed: 0,
      failed: 0,
      critical: 0,
      warning: 0,
      info: 0
    };
  }

  function pass(category) {
    categoryStats[category].passed += 1;
  }

  function fail({ id, category, severity, title, url, whyItMatters, recommendation, evidence = '', impact = 0 }) {
    const cat = categoryStats[category];
    cat.failed += 1;
    cat.deductions += impact;
    if (severity === 'Critical') cat.critical += 1;
    else if (severity === 'Warning') cat.warning += 1;
    else cat.info += 1;

    issues.push({
      id,
      category,
      severity,
      title,
      url: url || 'Site-wide',
      whyItMatters,
      recommendation,
      evidence,
      impact
    });
  }

  // Track duplicates across crawl (indexable, auditable pages only)
  const titleMap = new Map();
  const descMap = new Map();

  for (const page of indexableHtmlPages) {
    if (page.title) {
      const key = page.title.toLowerCase();
      if (!titleMap.has(key)) titleMap.set(key, []);
      titleMap.get(key).push(page.url);
    }
    if (page.metaDescription) {
      const key = page.metaDescription.toLowerCase();
      if (!descMap.has(key)) descMap.set(key, []);
      descMap.get(key).push(page.url);
    }
  }

  // Per-page deduction scaling so large crawls don't unfairly zero-out every category
  const pageScale = indexableHtmlPages.length > 0 ? Math.min(1, 3 / indexableHtmlPages.length) : 1;

  // ---------------------------------------------------------------------------
  // 1. Metadata & Indexing (weight 35)
  // ---------------------------------------------------------------------------
  const META = 'Metadata & Indexing';

  if (siteFiles.robots?.exists) {
    pass(META);
  } else {
    fail({
      id: 'robots-txt-missing',
      category: META,
      severity: 'Warning',
      title: 'Missing robots.txt file',
      url: `${crawlResult.origin}/robots.txt`,
      whyItMatters: 'Search engines and AI crawlers look for robots.txt to understand crawl boundaries and locate your XML sitemap.',
      recommendation: 'Create a /robots.txt file at the site root allowing crawlers and referencing your sitemap with a `Sitemap:` directive.',
      evidence: `HTTP ${siteFiles.robots?.status || 0}`,
      impact: 8
    });
  }

  if (siteFiles.sitemap?.exists) {
    pass(META);
  } else {
    fail({
      id: 'sitemap-missing',
      category: META,
      severity: 'Warning',
      title: 'Missing XML sitemap',
      url: siteFiles.sitemap?.url || `${crawlResult.origin}/sitemap.xml`,
      whyItMatters: 'An XML sitemap helps search engines discover, crawl, and prioritise all important URLs reliably.',
      recommendation: 'Generate and publish a valid sitemap.xml listing canonical indexable URLs, and link to it from robots.txt.',
      evidence: `HTTP ${siteFiles.sitemap?.status || 0}`,
      impact: 8
    });
  }

  // Check robots directives on all auditable HTML pages first
  for (const page of auditableHtmlPages) {
    const combinedRobots = `${page.metaRobots || ''} ${page.xRobotsTag || ''}`.toLowerCase();
    if (/\bnoindex\b/.test(combinedRobots)) {
      const isStart = page.url === crawlResult.startUrl || page.depth === 0;
      fail({
        id: 'robots-noindex',
        category: META,
        severity: isStart ? 'Critical' : 'Info',
        title: isStart ? 'Start page is marked noindex' : 'Page is marked noindex (excluded from SEO content checks)',
        url: page.url,
        whyItMatters: isStart
          ? 'The noindex directive tells search engines not to include your main page in search results.'
          : 'This page is intentionally hidden from search engines (common for /cart, login, or thank-you pages).',
        recommendation: isStart
          ? 'Remove noindex from the robots meta tag or X-Robots-Tag header immediately so search engines can index this page.'
          : 'Confirm this noindex is intentional; if this page should rank in search, remove noindex.',
        evidence: combinedRobots.trim(),
        impact: isStart ? 30 : 0
      });
    } else if (/\bnofollow\b/.test(combinedRobots)) {
      fail({
        id: 'robots-nofollow',
        category: META,
        severity: 'Info',
        title: 'Page is marked nofollow',
        url: page.url,
        whyItMatters: 'The nofollow directive prevents search engines from following links and passing link equity from this page.',
        recommendation: 'Remove `nofollow` unless you intentionally want to prevent crawlers from following links on this page.',
        evidence: combinedRobots.trim(),
        impact: 3 * pageScale
      });
    } else {
      pass(META);
    }
  }

  for (const page of indexableHtmlPages) {
    // Title checks
    if (!page.title) {
      fail({
        id: 'title-missing',
        category: META,
        severity: 'Critical',
        title: 'Missing <title> tag',
        url: page.url,
        whyItMatters: 'The title tag is the strongest on-page relevance signal and the primary clickable headline shown in search results.',
        recommendation: 'Add a unique, descriptive <title> between 50 and 60 characters summarising the page topic.',
        evidence: 'No <title> found',
        impact: 18 * pageScale
      });
    } else {
      if (page.titleLength < 30) {
        fail({
          id: 'title-too-short',
          category: META,
          severity: 'Warning',
          title: 'Title tag is too short (< 30 chars)',
          url: page.url,
          whyItMatters: 'Very short titles miss opportunities to target relevant keywords and clearly describe the page to searchers.',
          recommendation: 'Expand the <title> to roughly 50–60 characters with primary keywords and brand context.',
          evidence: `"${page.title}" (${page.titleLength} chars)`,
          impact: 5 * pageScale
        });
      } else if (page.titleLength > 65) {
        fail({
          id: 'title-too-long',
          category: META,
          severity: 'Info',
          title: 'Title tag may truncate in SERPs (> 65 chars)',
          url: page.url,
          whyItMatters: 'Search engines typically truncate titles beyond ~60 characters, which can cut off important words or branding.',
          recommendation: 'Tighten the <title> to approximately 50–60 characters keeping the most important terms first.',
          evidence: `"${page.title}" (${page.titleLength} chars)`,
          impact: 3 * pageScale
        });
      } else {
        pass(META);
      }
    }

    // Meta description checks
    if (!page.metaDescription) {
      fail({
        id: 'meta-description-missing',
        category: META,
        severity: 'Warning',
        title: 'Missing meta description',
        url: page.url,
        whyItMatters: 'A compelling meta description improves click-through rates from search results by giving users a clear preview.',
        recommendation: 'Add a unique <meta name="description" content="..."> around 120–160 characters highlighting page value.',
        evidence: 'No meta description found',
        impact: 10 * pageScale
      });
    } else if (page.metaDescriptionLength < 70) {
      fail({
        id: 'meta-description-short',
        category: META,
        severity: 'Info',
        title: 'Meta description is short (< 70 chars)',
        url: page.url,
        whyItMatters: 'Short descriptions underutilize the snippet space available in search engine result pages.',
        recommendation: 'Expand the meta description to 120–160 characters with a clear summary and call to action.',
        evidence: `"${page.metaDescription}" (${page.metaDescriptionLength} chars)`,
        impact: 3 * pageScale
      });
    } else if (page.metaDescriptionLength > 165) {
      fail({
        id: 'meta-description-long',
        category: META,
        severity: 'Info',
        title: 'Meta description may truncate (> 165 chars)',
        url: page.url,
        whyItMatters: 'Search snippets usually trim descriptions beyond ~160 characters, potentially hiding key details.',
        recommendation: 'Trim the meta description to ~120–160 characters while preserving the core message.',
        evidence: `"${page.metaDescription.slice(0, 80)}..." (${page.metaDescriptionLength} chars)`,
        impact: 2 * pageScale
      });
    } else {
      pass(META);
    }

    // Canonical check
    if (!page.canonical) {
      fail({
        id: 'canonical-missing',
        category: META,
        severity: 'Warning',
        title: 'Missing canonical link tag',
        url: page.url,
        whyItMatters: 'Without a canonical URL, query parameters or trailing-slash variations can cause duplicate content issues.',
        recommendation: 'Add <link rel="canonical" href="https://..."> pointing to the preferred version of this URL.',
        evidence: 'No rel="canonical" found',
        impact: 6 * pageScale
      });
    } else {
      let sameOrigin = false;
      try {
        sameOrigin = new URL(page.canonical).origin === new URL(page.finalUrl).origin;
      } catch {
        sameOrigin = false;
      }
      if (!sameOrigin) {
        fail({
          id: 'canonical-cross-domain',
          category: META,
          severity: 'Info',
          title: 'Canonical points to a different domain',
          url: page.url,
          whyItMatters: 'Cross-domain canonicals instruct search engines to credit and index the external URL instead of this page.',
          recommendation: 'Confirm this cross-domain canonical is intentional (e.g., syndicated content); otherwise point it to this page.',
          evidence: page.canonical,
          impact: 2 * pageScale
        });
      } else {
        pass(META);
      }
    }

    // Mobile viewport & HTML lang
    if (!page.viewport) {
      fail({
        id: 'viewport-missing',
        category: META,
        severity: 'Warning',
        title: 'Missing mobile viewport meta tag',
        url: page.url,
        whyItMatters: 'Mobile-first indexing requires responsive scaling on phones and tablets.',
        recommendation: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to <head>.',
        evidence: 'No viewport tag found',
        impact: 6 * pageScale
      });
    } else {
      pass(META);
    }

    if (!page.lang) {
      fail({
        id: 'html-lang-missing',
        category: META,
        severity: 'Info',
        title: 'Missing lang attribute on <html>',
        url: page.url,
        whyItMatters: 'Declaring the document language helps screen readers pronounce content correctly and informs search engines.',
        recommendation: 'Add an appropriate BCP 47 language attribute, e.g. <html lang="en">.',
        evidence: '<html> has no lang attribute',
        impact: 2 * pageScale
      });
    } else {
      pass(META);
    }
  }

  // Duplicate titles & descriptions across multi-page crawl
  if (isMultiPage) {
    for (const [dupTitle, urls] of titleMap.entries()) {
      if (urls.length > 1) {
        fail({
          id: 'title-duplicate',
          category: META,
          severity: 'Warning',
          title: `Duplicate <title> across ${urls.length} pages`,
          url: urls[0],
          whyItMatters: 'Duplicate titles make it harder for search engines to differentiate pages and decide which one should rank.',
          recommendation: `Write unique title tags for each of: ${urls.slice(0, 4).join(', ')}`,
          evidence: `"${dupTitle}" (${urls.length} pages)`,
          impact: 8
        });
      }
    }
    for (const [dupDesc, urls] of descMap.entries()) {
      if (urls.length > 1) {
        fail({
          id: 'meta-description-duplicate',
          category: META,
          severity: 'Warning',
          title: `Duplicate meta description across ${urls.length} pages`,
          url: urls[0],
          whyItMatters: 'Unique descriptions prevent boilerplate snippets and help users pick the most relevant page in search results.',
          recommendation: `Customise the meta description on: ${urls.slice(0, 4).join(', ')}`,
          evidence: `"${dupDesc.slice(0, 60)}..." (${urls.length} pages)`,
          impact: 5
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Structure & Accessibility (weight 30)
  // ---------------------------------------------------------------------------
  const STRUCT = 'Structure & Accessibility';

  for (const page of pages) {
    if (page.status >= 400 || page.status === 0) {
      fail({
        id: 'page-http-error',
        category: STRUCT,
        severity: 'Critical',
        title: `Page returned HTTP ${page.status || 'Network Error'}`,
        url: page.url,
        whyItMatters: 'Broken pages waste crawl budget, frustrate visitors, and cause search engines to drop URLs from the index.',
        recommendation: page.status === 404
          ? 'Restore the missing page or configure a 301 redirect to the closest relevant live URL.'
          : 'Inspect server logs and fix the underlying error so this URL reliably returns HTTP 200.',
        evidence: page.error || `HTTP status ${page.status}`,
        impact: page.depth === 0 ? 40 : 15 * pageScale
      });
    } else if (page.redirectChain && page.redirectChain.length >= 2) {
      fail({
        id: 'redirect-chain',
        category: STRUCT,
        severity: 'Warning',
        title: `Redirect chain (${page.redirectChain.length} hops)`,
        url: page.url,
        whyItMatters: 'Multi-hop redirect chains add latency for users and weaken link equity passed to the destination URL.',
        recommendation: `Update internal links and server rules to redirect directly to ${page.finalUrl}.`,
        evidence: page.redirectChain.map((h) => `${h.status} ${h.url}`).join(' → '),
        impact: 8 * pageScale
      });
    } else if (page.redirectChain && page.redirectChain.length === 1) {
      fail({
        id: 'single-redirect',
        category: STRUCT,
        severity: 'Info',
        title: `URL redirects (${page.redirectChain[0].status})`,
        url: page.url,
        whyItMatters: 'While a single 301 is fine for moved pages, internal links should point directly to final HTTP 200 URLs.',
        recommendation: `Link directly to ${page.finalUrl} to avoid an unnecessary round trip.`,
        evidence: `${page.redirectChain[0].status} → ${page.finalUrl}`,
        impact: 2 * pageScale
      });
    } else {
      pass(STRUCT);
    }
  }

  // Broken internal links
  if (brokenLinks.length > 0) {
    fail({
      id: 'broken-internal-links',
      category: STRUCT,
      severity: 'Critical',
      title: `${brokenLinks.length} broken internal link(s) detected`,
      url: brokenLinks[0].sourceUrl,
      whyItMatters: 'Broken internal links harm user experience, trap crawlers, and leak PageRank.',
      recommendation: 'Fix or remove broken href targets, or add 301 redirects for moved content.',
      evidence: brokenLinks.slice(0, 3).map((b) => `${b.status || 'ERR'} ${b.targetUrl}`).join('; '),
      impact: Math.min(25, 10 + brokenLinks.length * 3)
    });
  } else {
    pass(STRUCT);
  }

  for (const page of indexableHtmlPages) {
    // H1 checks
    const h1Count = page.headings.h1.length;
    if (h1Count === 0) {
      fail({
        id: 'h1-missing',
        category: STRUCT,
        severity: 'Critical',
        title: 'Missing <h1> heading',
        url: page.url,
        whyItMatters: 'The H1 establishes the primary topic of the page for both search engines and assistive technologies.',
        recommendation: 'Add a single, clear <h1> heading near the top of the main content area.',
        evidence: '0 <h1> elements found',
        impact: 12 * pageScale
      });
    } else if (h1Count > 1) {
      fail({
        id: 'h1-multiple',
        category: STRUCT,
        severity: 'Warning',
        title: `Multiple <h1> headings (${h1Count})`,
        url: page.url,
        whyItMatters: 'Using multiple H1s can dilute the primary content hierarchy and confuse screen reader navigation.',
        recommendation: 'Keep one primary <h1> for the page title and demote secondary headings to <h2> or <h3>.',
        evidence: page.headings.h1.slice(0, 3).map((t) => `"${t}"`).join(', '),
        impact: 5 * pageScale
      });
    } else {
      pass(STRUCT);
    }

    // Skipped heading levels
    const skipped = [];
    for (let i = 1; i < page.headings.sequence.length; i++) {
      const prev = page.headings.sequence[i - 1];
      const curr = page.headings.sequence[i];
      if (curr.level - prev.level > 1) {
        skipped.push(`${prev.tag.toUpperCase()} → ${curr.tag.toUpperCase()}`);
      }
    }
    if (skipped.length > 0) {
      fail({
        id: 'heading-skip',
        category: STRUCT,
        severity: 'Warning',
        title: 'Skipped heading hierarchy level(s)',
        url: page.url,
        whyItMatters: 'Jumping heading levels (e.g., H1 to H3) breaks document outline semantics for accessibility tools.',
        recommendation: 'Use sequential heading levels (H1 → H2 → H3) and style them with CSS rather than skipping levels.',
        evidence: [...new Set(skipped)].slice(0, 4).join(', '),
        impact: 4 * pageScale
      });
    } else if (page.headings.sequence.length > 0) {
      pass(STRUCT);
    }

    // Image alt attributes
    const missingAlt = page.images.filter((img) => !img.hasAlt);
    if (missingAlt.length > 0) {
      fail({
        id: 'img-alt-missing',
        category: STRUCT,
        severity: 'Warning',
        title: `${missingAlt.length} image(s) missing alt attribute`,
        url: page.url,
        whyItMatters: 'Missing alt text hurts screen reader accessibility and prevents images from being indexed for image search.',
        recommendation: 'Add concise, descriptive `alt` text to informative images, and use `alt=""` for purely decorative images.',
        evidence: missingAlt.slice(0, 3).map((i) => i.src || '(no src)').join(', '),
        impact: Math.min(12, 4 + missingAlt.length * 1.5) * pageScale
      });
    } else if (page.images.length > 0) {
      pass(STRUCT);
    }

    // Orphan page check (multi-page crawl)
    if (isMultiPage && page.depth > 0 && page.inlinks === 0) {
      fail({
        id: 'orphan-page',
        category: STRUCT,
        severity: 'Warning',
        title: 'Orphan page (0 internal inlinks found)',
        url: page.url,
        whyItMatters: 'Pages with no internal links pointing to them are difficult for users and search engines to discover.',
        recommendation: 'Link to this page from relevant hub pages, navigation, or contextual body content.',
        evidence: '0 internal inlinks during crawl',
        impact: 6 * pageScale
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Content & Social (weight 25)
  // ---------------------------------------------------------------------------
  const CONTENT = 'Content & Social';

  for (const page of indexableHtmlPages) {
    // Word count / thin content
    if (page.wordCount < 150) {
      fail({
        id: 'thin-content-severe',
        category: CONTENT,
        severity: 'Warning',
        title: `Very thin content (${page.wordCount} words)`,
        url: page.url,
        whyItMatters: 'Pages with very little visible text often struggle to rank because they lack sufficient topical depth.',
        recommendation: 'Expand the page with helpful, original content that directly answers user intent (typically 300+ words).',
        evidence: `${page.wordCount} words in <body>`,
        impact: 10 * pageScale
      });
    } else if (page.wordCount < 300) {
      fail({
        id: 'thin-content',
        category: CONTENT,
        severity: 'Info',
        title: `Low word count (${page.wordCount} words)`,
        url: page.url,
        whyItMatters: 'Short pages may miss opportunities to cover related questions and semantic keywords.',
        recommendation: 'Review whether adding concise, high-value context or FAQs would better satisfy visitor intent.',
        evidence: `${page.wordCount} words in <body>`,
        impact: 4 * pageScale
      });
    } else {
      pass(CONTENT);
    }

    // Open Graph checks
    const ogMissing = [];
    if (!page.openGraph.title) ogMissing.push('og:title');
    if (!page.openGraph.description) ogMissing.push('og:description');
    if (!page.openGraph.image) ogMissing.push('og:image');

    if (ogMissing.length > 0) {
      const ogRecs = ogMissing.map((tag) => {
        if (tag === 'og:image') return '<meta property="og:image" content="https://..."> (1200×630 recommended)';
        if (tag === 'og:description') return '<meta property="og:description" content="...">';
        return '<meta property="og:title" content="...">';
      });
      fail({
        id: 'og-tags-missing',
        category: CONTENT,
        severity: ogMissing.length === 3 ? 'Warning' : 'Info',
        title: `Missing Open Graph tag(s): ${ogMissing.join(', ')}`,
        url: page.url,
        whyItMatters: 'Open Graph metadata controls how links appear when shared on Slack, LinkedIn, Facebook, and Discord.',
        recommendation: `Add the missing tag${ogMissing.length > 1 ? 's' : ''} in <head>: ${ogRecs.join(', ')}.`,
        evidence: `Missing: ${ogMissing.join(', ')}`,
        impact: (ogMissing.length * 3) * pageScale
      });
    } else {
      pass(CONTENT);
    }

    // Twitter/X card check
    if (!page.twitter.card) {
      fail({
        id: 'twitter-card-missing',
        category: CONTENT,
        severity: 'Info',
        title: 'Missing Twitter/X card meta tag',
        url: page.url,
        whyItMatters: 'Without twitter:card, shared links on X/Twitter may render as plain text or small low-contrast previews.',
        recommendation: 'Add <meta name="twitter:card" content="summary_large_image"> along with title, description, and image.',
        evidence: 'No twitter:card meta tag found',
        impact: 3 * pageScale
      });
    } else {
      pass(CONTENT);
    }

    // JSON-LD syntax validation
    const invalidLd = page.jsonLd.filter((item) => !item.valid);
    if (invalidLd.length > 0) {
      fail({
        id: 'jsonld-invalid',
        category: CONTENT,
        severity: 'Critical',
        title: `Invalid JSON-LD structured data (${invalidLd.length} block(s))`,
        url: page.url,
        whyItMatters: 'Syntax errors in JSON-LD prevent search engines from parsing Schema.org markup and qualifying pages for rich results.',
        recommendation: 'Fix the JSON syntax error (check trailing commas, unescaped quotes, or missing braces) and re-validate.',
        evidence: invalidLd[0].error || 'JSON parse error',
        impact: 15 * pageScale
      });
    } else if (page.jsonLd.length === 0) {
      fail({
        id: 'jsonld-missing',
        category: CONTENT,
        severity: 'Info',
        title: 'No JSON-LD structured data found',
        url: page.url,
        whyItMatters: 'Structured data helps search engines and AI systems understand entities, products, articles, and breadcrumbs.',
        recommendation: 'Add appropriate Schema.org JSON-LD (e.g., Organization, WebSite, Article, or Product) in <head>.',
        evidence: '0 application/ld+json blocks',
        impact: 4 * pageScale
      });
    } else {
      pass(CONTENT);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. AI Visibility (weight 10)
  // ---------------------------------------------------------------------------
  const AI = 'AI Visibility';

  if (siteFiles.llmsTxt?.exists) {
    pass(AI);
  } else {
    fail({
      id: 'llms-txt-missing',
      category: AI,
      severity: 'Info',
      title: 'Missing llms.txt file',
      url: `${crawlResult.origin}/llms.txt`,
      whyItMatters: 'An emerging standard, /llms.txt gives AI assistants a concise Markdown index of your key pages and documentation.',
      recommendation: 'Publish a concise /llms.txt file at the site root summarising what your site offers with links to core pages.',
      evidence: `HTTP ${siteFiles.llmsTxt?.status || 0}`,
      impact: 15
    });
  }

  const aiRules = siteFiles.robots?.aiCrawlerRules || {};
  const blockedBots = Object.entries(aiRules)
    .filter(([, rule]) => rule.status === 'disallowed' || rule.status === 'disallowed-by-wildcard')
    .map(([bot]) => bot);

  if (blockedBots.length > 0) {
    fail({
      id: 'ai-crawlers-blocked',
      category: AI,
      severity: 'Info',
      title: `${blockedBots.length} AI crawler(s) blocked in robots.txt`,
      url: `${crawlResult.origin}/robots.txt`,
      whyItMatters: 'Blocking AI crawlers can reduce citations and visibility in AI-powered search engines and assistants.',
      recommendation: 'Review whether blocking these crawlers matches your content licensing policy; explicitly allow search bots like OAI-SearchBot or PerplexityBot if you want AI referrals.',
      evidence: blockedBots.join(', '),
      impact: 10
    });
  } else if (siteFiles.robots?.exists) {
    pass(AI);
  }

  // ---------------------------------------------------------------------------
  // Compute category scores & overall weighted score
  // ---------------------------------------------------------------------------
  const categories = {};
  let weightedSum = 0;
  let totalWeight = 0;

  for (const [name, stat] of Object.entries(categoryStats)) {
    const score = clampScore(100 - stat.deductions);
    categories[name] = {
      name,
      score,
      weight: stat.weight,
      passed: stat.passed,
      failed: stat.failed,
      critical: stat.critical,
      warning: stat.warning,
      info: stat.info
    };
    weightedSum += score * stat.weight;
    totalWeight += stat.weight;
  }

  const overallScore = totalWeight > 0 ? clampScore(weightedSum / totalWeight) : 0;

  issues.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return b.impact - a.impact;
  });

  const counts = {
    total: issues.length,
    critical: issues.filter((i) => i.severity === 'Critical').length,
    warning: issues.filter((i) => i.severity === 'Warning').length,
    info: issues.filter((i) => i.severity === 'Info').length,
    passed: Object.values(categories).reduce((acc, c) => acc + c.passed, 0)
  };

  return {
    score: overallScore,
    grade: scoreToGrade(overallScore),
    categories,
    counts,
    issues
  };
}

module.exports = {
  CATEGORY_WEIGHTS,
  evaluateSeoRules,
  scoreToGrade
};
