'use strict';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_ACTION = 'scan';
const SPEED_PASS_TTL_MS = 5 * 60 * 1000;

/**
 * Turnstile is enforced only when both halves are configured. The page can only send a token
 * once it has the site key, so a secret on its own must not block scans.
 */
function isTurnstileEnabled(env) {
  return Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY);
}

/**
 * Verify a Turnstile token with Cloudflare. Any failure, including a network error, is a refusal.
 */
async function verifyTurnstile(token, env, ip) {
  if (!isTurnstileEnabled(env)) return true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;

  const hostnames = String(env.TURNSTILE_HOSTNAMES || '').split(',').map((h) => h.trim()).filter(Boolean);
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  if (ip) body.set('remoteip', ip);

  try {
    const res = await fetch(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return false;
    const data = await res.json();
    return data.success === true && data.action === TURNSTILE_ACTION && hostnames.includes(data.hostname);
  } catch {
    return false;
  }
}

function passKey(secret, usage) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`speed-pass:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

function passMessage(url, expires) {
  return new TextEncoder().encode(`${expires}|${url}`);
}

/**
 * A Turnstile token works once, but one scan makes three requests. A verified SEO scan therefore
 * returns a short-lived signed pass that lets the page run speed tests for that same URL.
 */
async function createSpeedPass(url, env, now = Date.now()) {
  if (!isTurnstileEnabled(env)) return null;
  const expires = now + SPEED_PASS_TTL_MS;
  const signature = await crypto.subtle.sign('HMAC', await passKey(env.TURNSTILE_SECRET, 'sign'), passMessage(url, expires));
  const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${expires}.${hex}`;
}

async function verifySpeedPass(pass, url, env, now = Date.now()) {
  if (!isTurnstileEnabled(env)) return true;
  const match = /^(\d{1,15})\.([0-9a-f]{64})$/.exec(typeof pass === 'string' ? pass : '');
  if (!match) return false;
  const expires = Number(match[1]);
  if (expires < now) return false;
  const signature = Uint8Array.from(match[2].match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', await passKey(env.TURNSTILE_SECRET, 'verify'), signature, passMessage(url, expires));
}

/**
 * Per-visitor limit using a Workers rate limiting binding. Allows the request if the binding is absent.
 */
async function withinRateLimit(limiter, ip) {
  if (!limiter) return true;
  const { success } = await limiter.limit({ key: ip || 'unknown' });
  return success;
}

module.exports = {
  isTurnstileEnabled,
  verifyTurnstile,
  createSpeedPass,
  verifySpeedPass,
  withinRateLimit
};
