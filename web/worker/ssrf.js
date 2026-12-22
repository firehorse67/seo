'use strict';

/**
 * Guard against SSRF by allowing only public http(s) URLs and rejecting
 * localhost, .local/.internal hostnames, and private/link-local IP ranges.
 */
function validatePublicUrl(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a website URL.' };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: 'URL is too long.' };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'Please enter a valid URL (e.g., https://example.com).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.')
  ) {
    return { ok: false, error: 'Local or internal addresses cannot be audited.' };
  }

  // Block private / loopback / link-local IPv4 literals
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b, c] = [Number(ipv4Match[1]), Number(ipv4Match[2]), Number(ipv4Match[3])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    ) {
      return { ok: false, error: 'Private or reserved IP addresses cannot be audited.' };
    }
  }

  // Block loopback / ULA / link-local IPv6 literals
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return { ok: false, error: 'Private or reserved IPv6 addresses cannot be audited.' };
    }
  }

  parsed.hash = '';
  return { ok: true, url: parsed.toString(), origin: parsed.origin };
}

module.exports = {
  validatePublicUrl
};
