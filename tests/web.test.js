'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { validatePublicUrl } = require('../web/worker/ssrf');
const { normalizeUrl, parseRobotsTxt } = require('../web/worker/parser');
const { fetchWithRedirects, fetchSmallText } = require('../web/worker/fetcher');
const {
  verifyTurnstile,
  createSpeedPass,
  verifySpeedPass,
  withinRateLimit
} = require('../web/worker/bot-protection');

/** Replace global fetch for one test and record every URL requested. */
function stubFetch(t, handler) {
  const requested = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested.push(String(url));
    return handler(String(url), init);
  });
  return requested;
}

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
  assert.equal(validatePublicUrl('http://localhost./').ok, false);
  assert.equal(validatePublicUrl('http://metadata.internal./').ok, false);
  assert.equal(validatePublicUrl('http://198.18.0.1/').ok, false);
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

test('site file fetches never request a private address, directly or through a redirect', async (t) => {
  const requested = stubFetch(t, () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.5/secret' } }));

  assert.equal((await fetchSmallText('http://169.254.169.254/latest/meta-data')).status, 0);
  assert.equal((await fetchSmallText('https://example.com/llms.txt')).ok, false);
  await assert.rejects(fetchWithRedirects('https://example.com/'), /Redirect blocked/);
  assert.deepEqual(requested, ['https://example.com/llms.txt', 'https://example.com/']);
});

test('fetchWithRedirects keeps the trailing slash a server redirects to', async (t) => {
  stubFetch(t, (url) => (url.endsWith('/')
    ? new Response('ok')
    : new Response(null, { status: 301, headers: { location: '/about/' } })));
  const result = await fetchWithRedirects('https://example.com/about');
  assert.equal(result.finalUrl, 'https://example.com/about/');
  assert.equal(result.redirectChain.length, 1);
});

const TURNSTILE_ENV = {
  TURNSTILE_SECRET: 'test-secret',
  TURNSTILE_SITE_KEY: 'test-site-key',
  TURNSTILE_HOSTNAMES: 'seo.goreyapps.com'
};

test('Turnstile is not enforced until both the secret and the site key are set', async () => {
  for (const env of [{}, { TURNSTILE_SECRET: 'x' }, { TURNSTILE_SITE_KEY: 'x' }, { TURNSTILE_SECRET: '', TURNSTILE_SITE_KEY: 'x' }]) {
    assert.equal(await verifyTurnstile(undefined, env, ''), true);
    assert.equal(await createSpeedPass('https://example.com/', env), null);
    assert.equal(await verifySpeedPass(undefined, 'https://example.com/', env), true);
  }
});

test('verifyTurnstile requires success, the scan action and an approved hostname', async (t) => {
  let answer = { success: true, action: 'scan', hostname: 'seo.goreyapps.com' };
  const requested = stubFetch(t, () => Response.json(answer));

  assert.equal(await verifyTurnstile(undefined, TURNSTILE_ENV, ''), false);
  assert.equal(await verifyTurnstile('x'.repeat(2049), TURNSTILE_ENV, ''), false);
  assert.equal(requested.length, 0);

  assert.equal(await verifyTurnstile('token', TURNSTILE_ENV, '203.0.113.1'), true);
  for (const change of [{ success: false }, { action: 'login' }, { hostname: 'localhost' }]) {
    answer = { success: true, action: 'scan', hostname: 'seo.goreyapps.com', ...change };
    assert.equal(await verifyTurnstile('token', TURNSTILE_ENV, ''), false);
  }
});

test('speed passes work only for the same URL, secret and five-minute window', async () => {
  const url = 'https://example.com/';
  const now = Date.now();
  const pass = await createSpeedPass(url, TURNSTILE_ENV, now);

  assert.equal(await verifySpeedPass(pass, url, TURNSTILE_ENV, now + 60000), true);
  assert.equal(await verifySpeedPass(pass, 'https://other.example/', TURNSTILE_ENV, now), false);
  assert.equal(await verifySpeedPass(pass, url, { ...TURNSTILE_ENV, TURNSTILE_SECRET: 'other' }, now), false);
  assert.equal(await verifySpeedPass(pass, url, TURNSTILE_ENV, now + 5 * 60000 + 1), false);
  assert.equal(await verifySpeedPass(`${now + 9e9}.${pass.split('.')[1]}`, url, TURNSTILE_ENV, now), false);
  assert.equal(await verifySpeedPass(undefined, url, TURNSTILE_ENV, now), false);
});

test('withinRateLimit keys on the visitor address and allows requests without a binding', async () => {
  const keys = [];
  const limiter = { limit: async ({ key }) => { keys.push(key); return { success: false }; } };
  assert.equal(await withinRateLimit(limiter, '203.0.113.1'), false);
  assert.deepEqual(keys, ['203.0.113.1']);
  assert.equal(await withinRateLimit(undefined, '203.0.113.1'), true);
});
