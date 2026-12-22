# SEO & Page Speed Auditor

A local desktop SEO and Page Speed auditing application built with **Electron**, **Cheerio**, and **Google Lighthouse** — tuned for **Fedora Linux 45 (KDE Plasma / Wayland)**.

![SEO & Page Speed Auditor Screenshot](docs/screenshot.png)

## Features

- **Single-page & multi-page BFS crawling** (same-domain, configurable max pages, default 25)
- **Respects `robots.txt`** by default with a toggle and full preview + **AI crawler rule inspection** (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `CCBot`, etc.)
- **Deterministic weighted SEO rule engine (0–100 score)**:
  - **Metadata & Indexing (35%)**: `<title>`, `<meta name="description">`, duplicates across crawl, `canonical`, `robots` / `X-Robots-Tag`, `sitemap.xml`, `robots.txt`, mobile viewport, `html[lang]`
  - **Structure & Accessibility (30%)**: `H1`–`H6` hierarchy & skipped levels, image `alt` attributes, redirect chains, broken internal links, orphan pages
  - **Content & Social (25%)**: Word count / thin content, Open Graph, Twitter/X cards, JSON-LD syntax validation
  - **AI Visibility (10%)**: `llms.txt` presence and AI crawler access rules in `robots.txt`
- **Google Lighthouse Page Speed** (desktop, mobile, or both) using auto-detected local Chrome/Chromium:
  - Core Web Vitals (`LCP`, `CLS`, `INP`/`TBT`, `FCP`, `TTFB`, `SI`)
  - Category scores (Performance, Accessibility, Best Practices, SEO)
  - Top actionable opportunities with estimated time/byte savings
- **Exports**: Save audit reports as a **PDF** (A4, no print dialog), a self-contained single-file **HTML report**, **JSON**, or a Wiki note
- **Optional AI Advisor**: Configure Gemini API or any OpenAI-compatible local endpoint (e.g., Ollama / LM Studio) to generate rewritten `<title>` / `<meta description>` tags, suggested `alt` text, and a prioritised developer fix checklist, with a one-click **Copy** button for the full Markdown. API keys are stored locally in your OS user-data directory and never committed.

## Prerequisites (Fedora Linux)

```bash
# Node.js 22.19 or later & Chromium (auto-detected by Lighthouse)
sudo dnf install nodejs chromium
```

## Setup & Run

```bash
npm install
npm start
```

For explicit Wayland Ozone flags on Fedora Plasma:

```bash
npm run start:wayland
```

> `main.js` also automatically enables `ozone-platform-hint=auto` and `WaylandWindowDecorations` when `WAYLAND_DISPLAY` is present.

## Tests

```bash
npm test
```

## Project Structure

```text
seo/
├── package.json
├── .gitignore
├── README.md
├── main.js                   # Electron main process + IPC handlers
├── preload.js                # Secure contextBridge API
├── electron-builder.json     # Optional RPM / AppImage packaging config
├── src/
│   ├── core/
│   │   ├── crawler.js        # Same-domain BFS crawler + site-file inspector
│   │   ├── seo-rules.js      # Weighted 0–100 deterministic rule engine
│   │   ├── speed-runner.js   # Programmatic Lighthouse runner + Chrome auto-detect
│   │   ├── reporter.js       # Self-contained HTML report generator
│   │   ├── pdf-exporter.js   # Renders the report to PDF in a hidden window
│   │   └── ai-advisor.js     # Optional Gemini / OpenAI-compatible advisor
│   └── renderer/
│       ├── index.html        # Desktop UI layout & settings modal
│       ├── styles.css        # Responsive dark theme styles
│       └── app.js            # UI state, filtering, tabs & IPC wiring
└── tests/
    └── core.test.js          # Unit tests for core modules
```

## Packaging (Optional)

Install `electron-builder` as a dev dependency if you want to build `.rpm` or `.AppImage` artifacts:

```bash
npm install -D electron-builder
npm run dist:rpm
# or
npm run dist:appimage
```

## Security

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true` on renderer
- Strict Content Security Policy (`default-src 'self'`)
- Secure IPC via `ipcRenderer.invoke` / `ipcMain.handle`
