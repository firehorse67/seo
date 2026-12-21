'use strict';

/**
 * Collect searchable text signals (asset URLs, snippets, page URLs) from an audit
 * without requiring any extra HTTP requests.
 */
function collectSignals(audit) {
  const tokens = [];

  for (const page of audit.crawl?.pages || []) {
    if (page.url) tokens.push(page.url);
    for (const img of page.images || []) {
      if (img.src) tokens.push(img.src);
    }
    for (const link of page.internalLinks || []) {
      if (link.url) tokens.push(link.url);
    }
    for (const link of page.externalLinks || []) {
      if (link.url) tokens.push(link.url);
    }
  }

  for (const data of Object.values(audit.speed?.results || {})) {
    if (data.lcpElement?.snippet) tokens.push(data.lcpElement.snippet);
    if (data.lcpElement?.selector) tokens.push(data.lcpElement.selector);
    for (const c of data.clsCulprits || []) {
      if (c.snippet) tokens.push(c.snippet);
      if (c.selector) tokens.push(c.selector);
    }
    for (const opp of data.opportunities || []) {
      for (const item of opp.items || []) {
        if (item.url) tokens.push(item.url);
        if (item.node) tokens.push(item.node);
      }
    }
  }

  return tokens.join('\n').toLowerCase();
}

const PLATFORM_DETECTORS = [
  {
    id: 'squarespace',
    name: 'Squarespace',
    markers: ['squarespace.com', 'sqspcdn.com', 'squarespace-cdn.com', 'sqs-button-element'],
    intro: 'This site appears to be built on Squarespace, a hosted website builder. Because Squarespace manages the underlying servers, templates, and core scripts for you, most SEO and speed wins come from page settings, heading styles, image sizing, and clean URLs rather than editing code.',
    platformLimits: [
      'Core JavaScript and CSS bundles from assets.squarespace.com, static1.squarespace.com, and definitions.sqspcdn.com are platform overhead — you cannot tree-shake or remove them yourself.',
      'Legacy polyfill scripts (@sqs/polyfiller) are also controlled by Squarespace.'
    ],
    howToFix: [
      'Set one H1 per page: In the page editor, change the main visible headline from Heading 2/3 to Heading 1 (avoid using H1 purely for visual sizing on multiple blocks).',
      'Replace placeholder titles & meta descriptions: Open each page’s Gear icon → SEO tab and replace default labels (like "General 1", "Services 3", or template text) with unique 50–60 char titles and 120–160 char descriptions.',
      'Fix social sharing cards: In the same page Gear icon → Social Image tab, upload a clean 1200×630 image so links look sharp on LinkedIn and Slack.',
      'Speed up Mobile LCP: Resize large hero/cutout PNGs and JPGs before uploading (aim for ≤ 1600px wide for heroes, compress JPG/WebP under ~200 KB) and avoid heavy entrance animations on above-the-fold headings.',
      'Clean up duplicate URLs: Ensure internal navigation links point to the canonical destination (e.g., avoid linking to a redirecting URL or keeping a separate /home duplicate).'
    ],
    conclusion: 'Focus on the content, metadata, heading structure, and oversized images — those are fully within your control in Squarespace and will deliver the biggest real-world lift in both Google rankings and mobile load speed.'
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    markers: ['/wp-content/', '/wp-includes/', '/wp-json/'],
    intro: 'This site appears to be built on WordPress. You have full control over both content and performance, which means most SEO issues can be resolved with an SEO plugin and most speed issues can be improved with caching, image optimisation, and plugin hygiene.',
    platformLimits: [
      'Page builders (Elementor, Divi, WPBakery) and stacked plugins are the most common cause of unused CSS/JS and slow mobile LCP.'
    ],
    howToFix: [
      'Metadata & Open Graph: Use an SEO plugin (e.g., Yoast SEO, Rank Math, or SEOPress) to set unique titles, meta descriptions, canonicals, and social images per page.',
      'Heading hierarchy: Ensure the page template outputs a single <h1> for the main page title, and use H2/H3 sequentially inside the block editor.',
      'Speed & Core Web Vitals: Enable page caching + asset minification (e.g., LiteSpeed Cache, WP Rocket, or Autoptimize), serve WebP/AVIF images with explicit width/height attributes, and deactivate unused plugins.',
      'Redirects & sitemap: Configure permanent 301 redirects for moved pages and submit the generated XML sitemap to Google Search Console.'
    ],
    conclusion: 'Start by fixing missing H1s and metadata in your SEO plugin, then tackle the specific oversized images and render-blocking plugin assets listed in the Lighthouse section.'
  },
  {
    id: 'shopify',
    name: 'Shopify',
    markers: ['cdn.shopify.com', 'myshopify.com', 'shopify-section'],
    intro: 'This site appears to be built on Shopify. Shopify handles hosting, SSL, CDN delivery, and XML sitemaps automatically, so improvements focus on theme Liquid templates, app script bloat, and product/collection SEO.',
    platformLimits: [
      'Core Shopify checkout and platform scripts cannot be edited; third-party apps injecting scripts on every page are usually the biggest source of unused JavaScript.'
    ],
    howToFix: [
      'Titles & descriptions: Update each page, collection, and product under "Search engine listing" at the bottom of its Shopify admin page.',
      'Reduce unused JS: Audit installed Shopify apps and remove unused ones — especially checking if old apps left orphaned script tags in theme.liquid.',
      'Images & LCP: Ensure the above-the-fold hero image uses fetchpriority="high" (not loading="lazy") and explicit dimensions to prevent layout shifts.',
      'Heading structure: Confirm product/collection titles use a single <h1> inside the active theme.'
    ],
    conclusion: 'Removing unnecessary app scripts and optimising hero images usually gives Shopify stores the fastest boost to mobile Core Web Vitals.'
  },
  {
    id: 'wix',
    name: 'Wix',
    markers: ['wixstatic.com', 'parastorage.com', 'wixsite.com'],
    intro: 'This site appears to be built on Wix, a hosted visual builder. Wix manages hosting and core runtime scripts, so your best levers are Wix SEO settings, page structure, image compression, and minimising heavy visual effects.',
    platformLimits: [
      'Wix core JavaScript bundles (parastorage.com) are platform-managed and cannot be directly removed.'
    ],
    howToFix: [
      'SEO Basics: Open Pages & Menu → page Settings (⋯) → SEO Basics to set unique titles, meta descriptions, and clean URL slugs.',
      'Headings: Select the main page headline text element and set its semantic HTML tag to H1 under Edit Text → SEO & Accessibility.',
      'Mobile speed: Simplify heavy above-the-fold animations/sliders and compress large PNG/JPG assets before uploading.'
    ],
    conclusion: 'Concentrate on clean H1 tags, unique page metadata, and lighter hero visuals to get the best results inside Wix.'
  },
  {
    id: 'webflow',
    name: 'Webflow',
    markers: ['website-files.com', 'webflow.js', 'w-webflow-badge'],
    intro: 'This site appears to be built on Webflow. You have granular control over HTML semantics, meta tags, responsive images, and custom scripts.',
    platformLimits: [
      'Webflow’s base runtime script is hosted on CDN; custom embeds (chat widgets, analytics, animations) are usually the main cause of mobile blocking.'
    ],
    howToFix: [
      'Metadata & Open Graph: Configure title, meta description, and Open Graph tags inside each page’s Settings panel (or CMS collection template fields).',
      'Clean up unused CSS: Run Style Manager → Clean Up unused classes before publishing to shrink stylesheet weight.',
      'Images: Enable WebP/AVIF conversion in Webflow’s asset settings and set above-the-fold hero images to Eager loading (not Lazy).'
    ],
    conclusion: 'Because Webflow exposes clean semantic tags and image controls, fixing the flagged H1s, metadata, and oversized assets is straightforward and high impact.'
  },
  {
    id: 'nextjs',
    name: 'Next.js',
    markers: ['/_next/static/', '__next_data__'],
    intro: 'This site appears to be built with Next.js. A developer has full control over rendering, metadata, code splitting, and image optimisation.',
    platformLimits: [],
    howToFix: [
      'Metadata & OG: Use the Metadata API (`generateMetadata` / `export const metadata`) to provide unique titles, descriptions, canonicals, and Open Graph images per route.',
      'Images & LCP: Use `next/image` with `priority` on the above-the-fold hero image and explicit `width`/`height` or `sizes`.',
      'Unused JS: Dynamically import heavy below-the-fold components (`next/dynamic`) and inspect bundles with `@next/bundle-analyzer`.',
      'Redirects: Use permanent `301`/`308` redirects in `next.config` and link directly to canonical URLs internally.'
    ],
    conclusion: 'Address the semantic H1/metadata issues in your layout templates, then trim the offending client bundles and optimise the LCP image.'
  },
  {
    id: 'astro',
    name: 'Astro',
    markers: ['/_astro/'],
    intro: 'This site appears to be built with Astro. Astro ships minimal JavaScript by default, so any remaining performance issues are usually unoptimised images, large third-party scripts, or render-blocking CSS.',
    platformLimits: [],
    howToFix: [
      'Metadata: Centralise `<title>`, meta description, canonical, and Open Graph tags in your base layout component with per-page props.',
      'Images: Use `astro:assets` `<Image />` with explicit dimensions and `loading="eager"` / `fetchpriority="high"` for the LCP image.',
      'Hydration: Verify interactive islands only hydrate when needed (`client:visible` or `client:idle`).'
    ],
    conclusion: 'Fixing the flagged metadata and image dimensions will bring an Astro site close to 100 across both SEO and Core Web Vitals.'
  },
  {
    id: 'sveltekit',
    name: 'SvelteKit',
    markers: ['/_app/immutable/', '__sveltekit', 'data-sveltekit-'],
    intro: 'This site appears to be built with SvelteKit. SvelteKit compiles components cleanly with minimal runtime overhead, so SEO and speed wins typically focus on `<svelte:head>` metadata, image optimisation, and prerendering static routes.',
    platformLimits: [],
    howToFix: [
      'Metadata & OG: Render unique `<title>`, `<meta name="description">`, canonical link, and Open Graph tags inside `<svelte:head>` on every route (or via a shared layout helper).',
      'Images & LCP: Use `@sveltejs/enhanced-img` (`<enhanced:img>`) or explicit `width`/`height` with `fetchpriority="high"` on above-the-fold hero images to avoid layout shifts.',
      'Prerendering & Caching: Add `export const prerender = true` on marketing/content routes for near-instant TTFB and fast mobile FCP.',
      'Code splitting: Keep heavy third-party libraries dynamically imported inside `onMount` so they do not bloat the initial route chunk.'
    ],
    conclusion: 'Ensure every route outputs complete `<svelte:head>` metadata and one `<h1>`, then optimise the LCP image and any oversized route chunks flagged in Lighthouse.'
  }
];

/**
 * Detect the site's likely CMS / web framework from crawled assets and Lighthouse URLs.
 */
function detectPlatform(audit) {
  const haystack = collectSignals(audit);
  for (const detector of PLATFORM_DETECTORS) {
    const matched = detector.markers.filter((m) => haystack.includes(m));
    if (matched.length > 0) {
      return {
        id: detector.id,
        name: detector.name,
        confidence: matched.length >= 2 ? 'high' : 'medium',
        evidence: matched,
        intro: detector.intro,
        platformLimits: detector.platformLimits,
        howToFix: detector.howToFix,
        conclusion: detector.conclusion
      };
    }
  }

  return {
    id: 'generic',
    name: 'Custom / Unidentified Stack',
    confidence: 'generic',
    evidence: [],
    intro: 'No specific website builder or CMS signature was detected. The recommendations below focus on universal HTML, SEO, and Core Web Vitals improvements.',
    platformLimits: [],
    howToFix: [
      'Ensure every indexable page has one descriptive <h1>, a unique 50–60 char <title>, a 120–160 char meta description, and a self-referencing canonical URL.',
      'Compress and properly size the largest above-the-fold image (LCP element) and reserve explicit width/height attributes to prevent layout shifts.',
      'Defer or remove unused JavaScript/CSS listed in the Lighthouse opportunities section.'
    ],
    conclusion: 'Tackle the Critical SEO items first, then work through the top offending assets and images highlighted in the Page Speed section.'
  };
}

module.exports = {
  detectPlatform
};
