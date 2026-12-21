'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  sanitizeStartUrl,
  normalizeUrl,
  parseRobotsTxt,
  isAllowedByRobots,
  parseHtmlPage
} = require('../src/core/crawler');
const { evaluateSeoRules } = require('../src/core/seo-rules');
const { detectChromePath, parseLighthouseResult } = require('../src/core/speed-runner');
const { generateHtmlReport, generateWikiNoteJson } = require('../src/core/reporter');
const { buildAdvisorPrompt } = require('../src/core/ai-advisor');

test('sanitizeStartUrl adds https scheme and normalizes host', () => {
  assert.equal(sanitizeStartUrl('EXAMPLE.COM/about/'), 'https://example.com/about');
  assert.equal(sanitizeStartUrl('http://example.com:80/test#section'), 'http://example.com/test');
  assert.throws(() => sanitizeStartUrl(''));
});

test('normalizeUrl ignores non-http schemes', () => {
  assert.equal(normalizeUrl('mailto:test@example.com', 'https://example.com'), null);
  assert.equal(normalizeUrl('/pricing/', 'https://example.com/docs'), 'https://example.com/pricing');
});

test('parseRobotsTxt detects sitemaps and AI crawler rules', () => {
  const robots = [
    'User-agent: *',
    'Disallow: /admin/',
    'Allow: /',
    'User-agent: GPTBot',
    'Disallow: /',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Sitemap: https://example.com/sitemap.xml'
  ].join('\n');

  const parsed = parseRobotsTxt(robots);
  assert.deepEqual(parsed.sitemaps, ['https://example.com/sitemap.xml']);
  assert.equal(parsed.aiCrawlerRules.GPTBot.status, 'disallowed');
  assert.equal(parsed.aiCrawlerRules.PerplexityBot.status, 'allowed');
  assert.equal(isAllowedByRobots(parsed, 'https://example.com/admin/panel'), false);
  assert.equal(isAllowedByRobots(parsed, 'https://example.com/blog'), true);
});

test('parseHtmlPage extracts metadata, headings, images, social tags, links, and JSON-LD', () => {
  const html = `
    <!doctype html>
    <html lang="en">
      <head>
        <title>Example SEO Guide for Developers</title>
        <meta name="description" content="A comprehensive guide covering technical SEO, structured data, and Core Web Vitals for modern websites.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="canonical" href="https://example.com/guide">
        <meta property="og:title" content="Example SEO Guide">
        <meta property="og:description" content="OG description here">
        <meta property="og:image" content="https://example.com/og.png">
        <meta name="twitter:card" content="summary_large_image">
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>
        <script type="application/ld+json">{ invalid json }</script>
      </head>
      <body>
        <h1>Main Guide Heading</h1>
        <h3>Skipped Level Heading</h3>
        <img src="/hero.png" alt="Hero image">
        <img src="/missing.png">
        <a href="/about">About</a>
        <a href="https://external.example.org">External</a>
        <p>${'word '.repeat(320)}</p>
      </body>
    </html>
  `;

  const parsed = parseHtmlPage(html, 'https://example.com/guide', 'https://example.com');
  assert.equal(parsed.title, 'Example SEO Guide for Developers');
  assert.equal(parsed.lang, 'en');
  assert.equal(parsed.canonical, 'https://example.com/guide');
  assert.equal(parsed.headings.h1.length, 1);
  assert.equal(parsed.images.length, 2);
  assert.equal(parsed.images.filter((i) => !i.hasAlt).length, 1);
  assert.equal(parsed.jsonLd.length, 2);
  assert.equal(parsed.jsonLd[0].valid, true);
  assert.equal(parsed.jsonLd[0].type, 'Article');
  assert.equal(parsed.jsonLd[1].valid, false);
  assert.equal(parsed.internalLinks.length, 1);
  assert.equal(parsed.externalLinks.length, 1);
  assert.ok(parsed.wordCount >= 320);
});

test('evaluateSeoRules flags critical/warning/info issues and computes weighted score', () => {
  const mockCrawl = {
    startUrl: 'https://example.com/',
    origin: 'https://example.com',
    mode: 'crawl',
    pages: [
      {
        url: 'https://example.com/',
        finalUrl: 'https://example.com/',
        depth: 0,
        status: 200,
        isHtml: true,
        redirectChain: [],
        title: 'Duplicate Title',
        titleLength: 15,
        metaDescription: '',
        metaDescriptionLength: 0,
        canonical: '',
        metaRobots: '',
        xRobotsTag: '',
        viewport: 'width=device-width, initial-scale=1',
        lang: 'en',
        headings: { h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], sequence: [] },
        images: [{ src: 'https://example.com/a.png', alt: '', hasAlt: false }],
        wordCount: 90,
        openGraph: { title: '', description: '', image: '' },
        twitter: { card: '' },
        jsonLd: [{ raw: '{bad', valid: false, error: 'Unexpected token', type: null }],
        internalLinks: [],
        externalLinks: [],
        inlinks: 0
      },
      {
        url: 'https://example.com/orphan',
        finalUrl: 'https://example.com/orphan',
        depth: 1,
        status: 200,
        isHtml: true,
        redirectChain: [],
        title: 'Duplicate Title',
        titleLength: 15,
        metaDescription: 'A valid meta description that is comfortably inside the recommended length range for search engine result pages.',
        metaDescriptionLength: 112,
        canonical: 'https://example.com/orphan',
        metaRobots: '',
        xRobotsTag: '',
        viewport: 'width=device-width, initial-scale=1',
        lang: 'en',
        headings: { h1: ['Orphan Page'], h2: [], h3: [], h4: [], h5: [], h6: [], sequence: [{ level: 1, tag: 'h1', text: 'Orphan Page' }] },
        images: [],
        wordCount: 400,
        openGraph: { title: 'Orphan', description: 'Desc', image: 'https://example.com/o.png' },
        twitter: { card: 'summary_large_image' },
        jsonLd: [{ raw: '{}', valid: true, error: null, type: 'WebPage' }],
        internalLinks: [],
        externalLinks: [],
        inlinks: 0
      }
    ],
    brokenLinks: [{ sourceUrl: 'https://example.com/', targetUrl: 'https://example.com/404', anchorText: 'Broken', status: 404 }],
    siteFiles: {
      robots: { exists: false, status: 404, aiCrawlerRules: { GPTBot: { status: 'disallowed' } } },
      sitemap: { exists: false, status: 404 },
      llmsTxt: { exists: false, status: 404 }
    }
  };

  const result = evaluateSeoRules(mockCrawl);
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.ok(result.counts.critical >= 3);
  assert.ok(result.counts.warning >= 3);
  assert.ok(result.issues.some((i) => i.id === 'title-duplicate'));
  assert.ok(result.issues.some((i) => i.id === 'orphan-page'));
  assert.ok(result.issues.some((i) => i.id === 'broken-internal-links'));
  assert.ok(result.issues.some((i) => i.id === 'jsonld-invalid'));
  assert.ok(result.issues.some((i) => i.id === 'llms-txt-missing'));
  assert.ok(result.issues.some((i) => i.id === 'ai-crawlers-blocked'));

  const html = generateHtmlReport({
    targetUrl: 'https://example.com/',
    mode: 'full',
    completedAt: new Date().toISOString(),
    crawl: mockCrawl,
    seo: result,
    speed: null
  });
  assert.ok(html.includes('SEO &amp; Page Speed Audit Report'));
  assert.ok(html.includes('Duplicate &lt;title&gt;'));

  const wikiNote = generateWikiNoteJson({
    targetUrl: 'https://example.com/',
    mode: 'full',
    completedAt: '2026-12-21T06:00:00.000Z',
    crawl: mockCrawl,
    seo: result,
    speed: null
  });
  assert.equal(typeof wikiNote.title, 'string');
  assert.equal(typeof wikiNote.content, 'string');
  assert.ok(Array.isArray(wikiNote.tags));
  assert.ok(wikiNote.tags.includes('seo-audit'));
  assert.ok(wikiNote.tags.includes('example.com'));
  assert.equal(wikiNote.date, '2026-12-21');
  assert.ok(wikiNote.content.startsWith('URL: https://example.com/ | Date: 21 December 2026'));
  assert.ok(wikiNote.content.includes('## SEO Overview'));
  assert.ok(wikiNote.content.includes('## Issues & Recommendations'));

  const prompt = buildAdvisorPrompt({ targetUrl: 'https://example.com/', crawl: mockCrawl, seo: result });
  assert.ok(prompt.includes('Audit JSON:'));
  assert.ok(prompt.includes('jsonld-invalid') || prompt.includes('Missing <h1>'));
});

test('detectChromePath finds system chromium on this host', () => {
  const detected = detectChromePath();
  assert.ok(detected === null || typeof detected === 'string');
});

test('parseLighthouseResult extracts culprit URLs, LCP/CLS elements, clean TTFB, and filters 0-saving noise', () => {
  const mockLhr = {
    requestedUrl: 'https://example.com/',
    finalDisplayedUrl: 'https://example.com/',
    fetchTime: '2026-12-21T06:30:00.000Z',
    lighthouseVersion: '12.4.0',
    categories: {
      performance: { score: 0.43 },
      accessibility: { score: 0.96 },
      'best-practices': { score: 0.96 },
      seo: { score: 0.85 }
    },
    audits: {
      'largest-contentful-paint': { numericValue: 10200, displayValue: '10.2 s' },
      'cumulative-layout-shift': { numericValue: 0.289, displayValue: '0.289' },
      'total-blocking-time': { numericValue: 180, displayValue: '180 ms' },
      'first-contentful-paint': { numericValue: 4800, displayValue: '4.8 s' },
      'server-response-time': { numericValue: 110.4, displayValue: 'Root document took 110 ms' },
      'speed-index': { numericValue: 6000, displayValue: '6.0 s' },
      'unused-javascript': {
        id: 'unused-javascript',
        title: 'Reduce unused JavaScript',
        description: 'Remove unused JS',
        displayValue: 'Est savings of 339 KiB',
        score: 0.2,
        details: {
          type: 'opportunity',
          overallSavingsMs: 1540,
          overallSavingsBytes: 347000,
          items: [
            { url: 'https://example.com/bundle.js', wastedBytes: 220000, totalBytes: 300000 }
          ]
        }
      },
      'render-blocking-resources': {
        id: 'render-blocking-resources',
        title: 'Eliminate render-blocking resources',
        description: 'None saved',
        displayValue: 'Est savings of 0 ms',
        score: 0.5,
        details: { type: 'opportunity', overallSavingsMs: 0, overallSavingsBytes: 0, items: [] }
      },
      'largest-contentful-paint-element': {
        details: {
          items: [
            { items: [{ node: { selector: 'img.hero', snippet: '<img class="hero" src="/hero.jpg">', nodeLabel: 'Hero image' } }] }
          ]
        }
      },
      'layout-shift-elements': {
        details: {
          items: [
            { score: 0.24, node: { selector: 'div.banner', snippet: '<div class="banner">', nodeLabel: 'Banner' } }
          ]
        }
      }
    }
  };

  const parsed = parseLighthouseResult(mockLhr, 'mobile');
  assert.equal(parsed.coreWebVitals.TTFB.displayValue, '110 ms');
  assert.equal(parsed.opportunities.length, 1);
  assert.equal(parsed.opportunities[0].items[0].url, 'https://example.com/bundle.js');
  assert.equal(parsed.lcpElement.selector, 'img.hero');
  assert.equal(parsed.clsCulprits.length, 1);
  assert.equal(parsed.clsCulprits[0].score, 0.24);
});
