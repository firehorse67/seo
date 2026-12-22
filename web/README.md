# seo.goreyapps.com — Quick Scan Web App

Cloudflare Workers + static assets deployment for a fast, single-page SEO & Page Speed quick scan powered by the shared rule engine in `../src/core/seo-rules.js` and `../src/core/platform-notes.js`.

## Architecture
- `POST /api/seo`: Fetches target page, `robots.txt`, `sitemap.xml`, and `llms.txt` with SSRF protection, streams HTML through Cloudflare's native `HTMLRewriter` (low CPU footprint), scores SEO (0–100), and detects site architecture.
- `POST /api/speed`: Calls Google **PageSpeed Insights API** (mobile / desktop) to return Core Web Vitals, offending file URLs, LCP/CLS culprits, and real-world CrUX data when available.
- `public/`: Static dark-theme UI linked back to `https://goreymedia.com` for full multi-page audits.

## Deploy to Cloudflare

```bash
cd web
npx wrangler login
npm run deploy
```

## Optional Secrets (Recommended)

```bash
# Higher Google PageSpeed Insights quota (free API key from Google Cloud Console)
npm run secret:psi

```

## Bot protection

- **Rate limits** (`[[ratelimits]]` in `wrangler.toml`): 10 SEO scans and 10 speed tests per minute per visitor IP address. Always on. Needs Wrangler 4.36 or later.
- **Turnstile**: enforced only when both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` are set, so a partial setup never blocks scans. The SEO scan verifies the token and returns a five-minute signed pass, which `/api/speed` requires for the same URL.

The site key is already in `wrangler.toml`. To turn Turnstile on:

1. Run `npm run deploy`. Scans keep working without a bot check at this point.
2. Run `npm run secret:turnstile` and paste the secret key of the "goreyapps.com (Spin)" widget. Enforcement starts straight away.

Do not set the secret before deploying: versions from before this change block every scan once a secret exists.

To turn it off, empty `TURNSTILE_SITE_KEY` and deploy again.

## Local Dev

```bash
cd web
npm run dev
```
