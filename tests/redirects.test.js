'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { crawlSite } = require('../src/core/crawler');
const { evaluateSeoRules } = require('../src/core/seo-rules');

function listen(t, handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    t.after(() => server.close());
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

const SITE_FILES = /^\/(robots\.txt|sitemap\.xml|llms\.txt)$/;

function redirect(res, location) {
  res.writeHead(301, { location });
  res.end();
}

function html(res, body) {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<html><head></head><body>${body}</body></html>`);
}

test('a redirecting start URL is audited as the site it lands on', async (t) => {
  const site = await listen(t, (req, res) => {
    if (SITE_FILES.test(req.url)) { res.writeHead(404); return res.end(); }
    html(res, '<a href="/">Home</a><a href="/about">About</a>');
  });
  const apex = await listen(t, (req, res) => redirect(res, `${site}${req.url}`));

  const crawl = await crawlSite(apex, { maxPages: 10 });
  assert.equal(crawl.origin, site);
  assert.deepEqual(crawl.pages.map((p) => p.finalUrl).sort(), [`${site}/`, `${site}/about`]);
  assert.equal(crawl.summary.totalExternalLinks, 0);

  const ids = evaluateSeoRules(crawl).issues.filter((i) => i.url === `${apex}/`).map((i) => i.id);
  assert.ok(ids.includes('single-redirect'));
  assert.ok(ids.includes('title-missing'));
  assert.ok(ids.includes('h1-missing'));
});

test('a site that uses trailing slashes is crawled without false redirects', async (t) => {
  const site = await listen(t, (req, res) => {
    if (SITE_FILES.test(req.url)) { res.writeHead(404); return res.end(); }
    if (!req.url.endsWith('/')) return redirect(res, `${req.url}/`);
    html(res, '<a href="/about/">About</a><a href="/contact">Contact</a>');
  });

  const crawl = await crawlSite(site, { maxPages: 10 });
  assert.equal(crawl.pages.length, 3);
  assert.ok(crawl.pages.every((p) => p.status === 200));

  const { issues } = evaluateSeoRules(crawl);
  const redirects = issues.filter((i) => i.id === 'single-redirect' || i.id === 'redirect-chain');
  assert.deepEqual(redirects.map((i) => i.url), [`${site}/contact`]);
  // The slash-only redirect has no separate record, so its content is still checked
  assert.ok(issues.some((i) => i.id === 'h1-missing' && i.url === `${site}/contact`));
});

test('the destination of a redirecting internal link is audited once, as its own page', async (t) => {
  const site = await listen(t, (req, res) => {
    if (SITE_FILES.test(req.url)) { res.writeHead(404); return res.end(); }
    if (req.url === '/old') return redirect(res, '/new');
    html(res, req.url === '/' ? '<a href="/old">Old</a>' : 'New page');
  });

  const crawl = await crawlSite(site, { maxPages: 10 });
  assert.deepEqual(crawl.pages.map((p) => p.url), [`${site}/`, `${site}/old`, `${site}/new`]);

  const { issues } = evaluateSeoRules(crawl);
  assert.deepEqual(issues.filter((i) => i.id === 'h1-missing').map((i) => i.url), [`${site}/`, `${site}/new`]);
  assert.ok(!issues.some((i) => i.id === 'orphan-page'));
});
