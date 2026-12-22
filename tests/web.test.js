'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { validatePublicUrl } = require('../web/worker/ssrf');
const { normalizeUrl, parseRobotsTxt } = require('../web/worker/parser');

test('validatePublicUrl accepts public http/https URLs and blocks private/SSRF targets', () => {
  assert.equal(validatePublicUrl('example.com').url, 'https://example.com/');
  assert.equal(validatePublicUrl('https://goreymedia.com/about#top').url, 'https://goreymedia.com/about');

  assert.equal(validatePublicUrl('').ok, false);
  assert.equal(validatePublicUrl('ftp://example.com').ok, false);
  assert.equal(validatePublicUrl('http://localhost:8080').ok, false);
  assert.equal(validatePublicUrl('http://127.0.0.1/admin').ok, false);
  assert.equal(validatePublicUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validatePublicUrl('http://192.168.1.1').ok, false);
  assert.equal(validatePublicUrl('http://10.0.0.5').ok, false);
  assert.equal(validatePublicUrl('http://[::1]/').ok, false);
  assert.equal(validatePublicUrl('http://internal.local').ok, false);
  assert.equal(validatePublicUrl('https://user:pass@example.com').ok, false);
});

test('web parser normalizeUrl and parseRobotsTxt work without cheerio', () => {
  assert.equal(normalizeUrl('/services/', 'https://example.com/about'), 'https://example.com/services');
  assert.equal(normalizeUrl('mailto:hi@example.com', 'https://example.com'), null);

  const parsed = parseRobotsTxt([
    'User-agent: GPTBot',
    'Disallow: /',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Sitemap: https://example.com/sitemap.xml'
  ].join('\n'));
  assert.equal(parsed.aiCrawlerRules.GPTBot.status, 'disallowed');
  assert.equal(parsed.aiCrawlerRules['OAI-SearchBot'].status, 'allowed');
  assert.deepEqual(parsed.sitemaps, ['https://example.com/sitemap.xml']);
});
