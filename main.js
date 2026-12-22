'use strict';

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, clipboard, ipcMain, dialog, shell } = require('electron');

const { crawlSite, sanitizeStartUrl } = require('./src/core/crawler');
const { evaluateSeoRules } = require('./src/core/seo-rules');
const { detectChromePath, runSpeedAudit } = require('./src/core/speed-runner');
const { generateHtmlReport, generateWikiNoteJson } = require('./src/core/reporter');
const { generatePdfReport } = require('./src/core/pdf-exporter');
const { DEFAULT_GEMINI_MODEL, generateAiRecommendations } = require('./src/core/ai-advisor');

// Fedora Linux / KDE Plasma Wayland friendliness
if (process.platform === 'linux' && process.env.WAYLAND_DISPLAY) {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('enable-features', 'UseOzonePlatform,WaylandWindowDecorations');
}

let mainWindow = null;
let activeAbortController = null;

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  const defaults = {
    customChromePath: '',
    ai: {
      provider: 'gemini',
      endpoint: 'http://localhost:11434/v1',
      model: DEFAULT_GEMINI_MODEL,
      apiKey: ''
    }
  };
  try {
    const file = getSettingsPath();
    if (!fs.existsSync(file)) return defaults;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const ai = { ...defaults.ai, ...(raw.ai || {}) };
    // The previous default was saved to disk, and Google has since shut that model down
    if (ai.provider === 'gemini' && ai.model === 'gemini-2.0-flash') {
      ai.model = DEFAULT_GEMINI_MODEL;
    }
    return { ...defaults, ...raw, ai };
  } catch {
    return defaults;
  }
}

function saveSettings(next) {
  const file = getSettingsPath();
  const merged = loadSettings();
  const updated = {
    ...merged,
    ...next,
    ai: { ...merged.ai, ...(next.ai || {}) }
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(updated, null, 2), { mode: 0o600 });
  return updated;
}

function emitProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('audit:progress', payload);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'SEO & Page Speed Auditor',
    icon: path.join(__dirname, 'src', 'renderer', 'icon.svg'),
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  // Open external links in default system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ---------------------------------------------------------------------------
// IPC Handlers
// ---------------------------------------------------------------------------

ipcMain.handle('app:get-info', async () => {
  const settings = loadSettings();
  return {
    version: app.getVersion(),
    platform: process.platform,
    wayland: Boolean(process.env.WAYLAND_DISPLAY),
    chromePath: detectChromePath(settings.customChromePath),
    settings: {
      customChromePath: settings.customChromePath,
      ai: {
        provider: settings.ai.provider,
        endpoint: settings.ai.endpoint,
        model: settings.ai.model,
        hasApiKey: Boolean(settings.ai.apiKey),
        apiKey: settings.ai.apiKey
      }
    }
  };
});

ipcMain.handle('settings:save', async (_event, nextSettings) => {
  const updated = saveSettings(nextSettings || {});
  return {
    ok: true,
    chromePath: detectChromePath(updated.customChromePath),
    settings: updated
  };
});

ipcMain.handle('audit:cancel', async () => {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
    return { cancelled: true };
  }
  return { cancelled: false };
});

ipcMain.handle('audit:run', async (_event, request = {}) => {
  if (activeAbortController) {
    activeAbortController.abort();
  }
  activeAbortController = new AbortController();
  const signal = activeAbortController.signal;

  const {
    url: rawUrl,
    mode = 'full', // 'seo' | 'speed' | 'full'
    crawlEnabled = false,
    maxPages = 25,
    respectRobots = true,
    verifyLinks = true,
    speedProfile = 'both' // 'mobile' | 'desktop' | 'both'
  } = request;

  const settings = loadSettings();
  const targetUrl = sanitizeStartUrl(rawUrl);
  const startedAt = new Date().toISOString();

  try {
    let crawlResult = null;
    let seoResult = null;
    let speedResult = null;

    if (mode === 'seo' || mode === 'full') {
      emitProgress({
        phase: 'start',
        message: crawlEnabled
          ? `Starting multi-page SEO crawl (max ${maxPages} pages) on ${targetUrl}`
          : `Starting single-page SEO audit on ${targetUrl}`
      });

      crawlResult = await crawlSite(targetUrl, {
        maxPages: crawlEnabled ? maxPages : 1,
        respectRobots,
        verifyLinks,
        signal,
        onProgress: emitProgress
      });

      emitProgress({ phase: 'rules', message: 'Evaluating weighted SEO rule engine...' });
      seoResult = evaluateSeoRules(crawlResult);
    }

    if (mode === 'speed' || mode === 'full') {
      if (signal.aborted) throw new Error('Audit cancelled by user.');
      try {
        speedResult = await runSpeedAudit(targetUrl, {
          profile: speedProfile,
          customChromePath: settings.customChromePath,
          onProgress: emitProgress
        });
      } catch (err) {
        if (mode === 'speed') {
          throw err;
        }
        // In full mode, preserve SEO results and report speed error cleanly
        speedResult = {
          url: targetUrl,
          error: err.message || String(err),
          results: null
        };
        emitProgress({ phase: 'speed-error', message: `Lighthouse skipped: ${err.message}` });
      }
    }

    const report = {
      targetUrl,
      mode,
      crawlEnabled: Boolean(crawlEnabled),
      startedAt,
      completedAt: new Date().toISOString(),
      crawl: crawlResult
        ? {
            ...crawlResult,
            // Ensure no functions/non-cloneable fields exist
            siteFiles: {
              robots: {
                exists: crawlResult.siteFiles.robots.exists,
                url: crawlResult.siteFiles.robots.url,
                status: crawlResult.siteFiles.robots.status,
                sitemaps: crawlResult.siteFiles.robots.sitemaps,
                aiCrawlerRules: crawlResult.siteFiles.robots.aiCrawlerRules,
                rawPreview: crawlResult.siteFiles.robots.rawPreview
              },
              sitemap: crawlResult.siteFiles.sitemap,
              llmsTxt: crawlResult.siteFiles.llmsTxt
            }
          }
        : null,
      seo: seoResult,
      speed: speedResult
    };

    emitProgress({ phase: 'complete', message: 'Audit complete.' });
    return { ok: true, report };
  } catch (err) {
    emitProgress({ phase: 'error', message: err.message || String(err) });
    return { ok: false, error: err.message || String(err) };
  } finally {
    activeAbortController = null;
  }
});

ipcMain.handle('report:export', async (_event, { format = 'html', report }) => {
  if (!report) {
    return { ok: false, error: 'No audit report available to export.' };
  }

  let hostSlug = 'site';
  try {
    hostSlug = new URL(report.targetUrl).hostname.replace(/[^a-z0-9.-]/gi, '_');
  } catch {
    // fallback
  }
  const dateSlug = new Date().toISOString().slice(0, 10);
  const isHtml = format === 'html';
  const isPdf = format === 'pdf';
  const isWiki = format === 'wiki-json';
  const ext = isHtml || isPdf ? format : 'json';
  const defaultName = isWiki
    ? `seo-wiki-${hostSlug}-${dateSlug}.json`
    : `seo-report-${hostSlug}-${dateSlug}.${ext}`;

  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: isWiki
      ? 'Export Wiki Note (JSON)'
      : `Export Audit Report (${ext.toUpperCase()})`,
    defaultPath: defaultName,
    filters: [{ name: `${ext.toUpperCase()} Report`, extensions: [ext] }]
  });

  if (canceled || !filePath) {
    return { ok: false, canceled: true };
  }

  try {
    let content;
    if (isPdf) {
      content = await generatePdfReport(report);
    } else if (isHtml) {
      content = generateHtmlReport(report);
    } else if (isWiki) {
      content = JSON.stringify(generateWikiNoteJson(report), null, 2);
    } else {
      content = JSON.stringify(report, null, 2);
    }

    fs.writeFileSync(filePath, content);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: `Export failed: ${err.message || String(err)}` };
  }
});

ipcMain.handle('ai:recommend', async (_event, { report, settingsOverride }) => {
  if (!report) {
    return { ok: false, error: 'Run an audit first before requesting AI recommendations.' };
  }
  try {
    const saved = loadSettings();
    const aiSettings = { ...saved.ai, ...(settingsOverride || {}) };
    const result = await generateAiRecommendations(report, aiSettings);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('clipboard:write-text', async (_event, text) => {
  if (typeof text !== 'string' || !text) {
    return { ok: false, error: 'Nothing to copy.' };
  }
  try {
    await clipboard.writeText(text);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('shell:open-external', async (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
    return { ok: true };
  }
  return { ok: false };
});

// ---------------------------------------------------------------------------
// App Lifecycle
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
