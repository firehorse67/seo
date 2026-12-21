'use strict';

const fs = require('fs');
const { execFileSync } = require('child_process');

const FEDORA_CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/usr/lib64/chromium-browser/chromium-browser',
  '/usr/bin/brave-browser',
  '/opt/google/chrome/chrome',
  '/snap/bin/chromium'
].filter(Boolean);

/**
 * Auto-detect an installed Chromium/Chrome binary on Fedora Linux (or other Unix hosts).
 */
function detectChromePath(customPath = '') {
  if (customPath && fs.existsSync(customPath)) {
    return customPath;
  }

  for (const candidate of FEDORA_CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Continue searching
    }
  }

  const bins = ['google-chrome', 'google-chrome-stable', 'chromium-browser', 'chromium', 'brave-browser'];
  for (const bin of bins) {
    try {
      const resolved = execFileSync('which', [bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (resolved && fs.existsSync(resolved)) {
        return resolved;
      }
    } catch {
      // Not found
    }
  }

  return null;
}

/**
 * Determine rating label for Core Web Vitals metrics.
 */
function rateVital(metric, valueMsOrScore) {
  if (valueMsOrScore === null || valueMsOrScore === undefined) return 'unknown';
  switch (metric) {
    case 'LCP':
      return valueMsOrScore <= 2500 ? 'good' : valueMsOrScore <= 4000 ? 'needs-improvement' : 'poor';
    case 'CLS':
      return valueMsOrScore <= 0.1 ? 'good' : valueMsOrScore <= 0.25 ? 'needs-improvement' : 'poor';
    case 'TBT':
      return valueMsOrScore <= 200 ? 'good' : valueMsOrScore <= 600 ? 'needs-improvement' : 'poor';
    case 'INP':
      return valueMsOrScore <= 200 ? 'good' : valueMsOrScore <= 500 ? 'needs-improvement' : 'poor';
    case 'FCP':
      return valueMsOrScore <= 1800 ? 'good' : valueMsOrScore <= 3000 ? 'needs-improvement' : 'poor';
    case 'TTFB':
      return valueMsOrScore <= 800 ? 'good' : valueMsOrScore <= 1800 ? 'needs-improvement' : 'poor';
    default:
      return 'unknown';
  }
}

function formatScore(raw) {
  if (raw === null || raw === undefined) return null;
  return Math.round(raw * 100);
}

/**
 * Extract structured Core Web Vitals, category scores, and top opportunities from a Lighthouse LHR.
 */
function parseLighthouseResult(lhr, formFactor) {
  const audits = lhr.audits || {};
  const categories = lhr.categories || {};

  const lcpVal = audits['largest-contentful-paint']?.numericValue ?? null;
  const clsVal = audits['cumulative-layout-shift']?.numericValue ?? null;
  const tbtVal = audits['total-blocking-time']?.numericValue ?? null;
  const fcpVal = audits['first-contentful-paint']?.numericValue ?? null;
  const ttfbVal = audits['server-response-time']?.numericValue ?? null;
  const siVal = audits['speed-index']?.numericValue ?? null;
  const inpVal = audits['interaction-to-next-paint']?.numericValue ?? null;

  const coreWebVitals = {
    LCP: {
      label: 'Largest Contentful Paint',
      shortLabel: 'LCP',
      displayValue: audits['largest-contentful-paint']?.displayValue || 'N/A',
      numericValue: lcpVal,
      rating: rateVital('LCP', lcpVal)
    },
    CLS: {
      label: 'Cumulative Layout Shift',
      shortLabel: 'CLS',
      displayValue: audits['cumulative-layout-shift']?.displayValue || 'N/A',
      numericValue: clsVal,
      rating: rateVital('CLS', clsVal)
    },
    TBT: {
      label: 'Total Blocking Time',
      shortLabel: 'TBT',
      displayValue: audits['total-blocking-time']?.displayValue || 'N/A',
      numericValue: tbtVal,
      rating: rateVital('TBT', tbtVal),
      note: 'Lab proxy for INP (Interaction to Next Paint)'
    },
    INP: {
      label: 'Interaction to Next Paint',
      shortLabel: 'INP',
      displayValue: audits['interaction-to-next-paint']?.displayValue || (tbtVal !== null ? `~${Math.round(tbtVal)} ms (TBT proxy)` : 'N/A'),
      numericValue: inpVal,
      rating: inpVal !== null ? rateVital('INP', inpVal) : rateVital('TBT', tbtVal)
    },
    FCP: {
      label: 'First Contentful Paint',
      shortLabel: 'FCP',
      displayValue: audits['first-contentful-paint']?.displayValue || 'N/A',
      numericValue: fcpVal,
      rating: rateVital('FCP', fcpVal)
    },
    TTFB: {
      label: 'Time to First Byte',
      shortLabel: 'TTFB',
      displayValue: audits['server-response-time']?.displayValue || 'N/A',
      numericValue: ttfbVal,
      rating: rateVital('TTFB', ttfbVal)
    },
    SI: {
      label: 'Speed Index',
      shortLabel: 'SI',
      displayValue: audits['speed-index']?.displayValue || 'N/A',
      numericValue: siVal,
      rating: 'unknown'
    }
  };

  const categoryScores = {
    performance: formatScore(categories.performance?.score),
    accessibility: formatScore(categories.accessibility?.score),
    bestPractices: formatScore(categories['best-practices']?.score),
    seo: formatScore(categories.seo?.score)
  };

  // Top actionable opportunities with estimated savings
  const opportunities = Object.values(audits)
    .filter((a) => {
      if (!a || a.score === null || a.score >= 0.9) return false;
      const isOpp = a.details?.type === 'opportunity' ||
        (a.details?.overallSavingsMs && a.details.overallSavingsMs > 0) ||
        (a.details?.overallSavingsBytes && a.details.overallSavingsBytes > 0);
      return isOpp;
    })
    .map((a) => ({
      id: a.id,
      title: a.title,
      description: a.description,
      displayValue: a.displayValue || '',
      score: formatScore(a.score),
      savingsMs: Math.round(a.details?.overallSavingsMs || 0),
      savingsBytes: Math.round(a.details?.overallSavingsBytes || 0)
    }))
    .sort((a, b) => (b.savingsMs - a.savingsMs) || (b.savingsBytes - a.savingsBytes))
    .slice(0, 12);

  return {
    formFactor,
    requestedUrl: lhr.requestedUrl,
    finalUrl: lhr.finalDisplayedUrl || lhr.finalUrl,
    fetchTime: lhr.fetchTime,
    lighthouseVersion: lhr.lighthouseVersion,
    categoryScores,
    coreWebVitals,
    opportunities
  };
}

/**
 * Run a single Lighthouse pass for a given formFactor ('mobile' or 'desktop').
 */
async function runSingleLighthouse(url, formFactor, chromePath, onProgress) {
  const { default: lighthouse } = await import('lighthouse');
  const chromeLauncher = await import('chrome-launcher');

  onProgress?.({
    phase: 'speed',
    message: `Launching Chromium (${formFactor}) for Lighthouse audit...`
  });

  const chrome = await chromeLauncher.launch({
    chromePath,
    chromeFlags: [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--disable-background-networking'
    ]
  });

  try {
    onProgress?.({
      phase: 'speed',
      message: `Running Lighthouse (${formFactor}) on ${url}...`
    });

    const isDesktop = formFactor === 'desktop';
    const options = {
      logLevel: 'error',
      output: 'json',
      onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      port: chrome.port,
      formFactor: isDesktop ? 'desktop' : 'mobile',
      screenEmulation: isDesktop
        ? { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }
        : { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false },
      throttlingMethod: 'simulate'
    };

    if (isDesktop) {
      options.throttling = {
        rttMs: 40,
        throughputKbps: 10240,
        cpuSlowdownMultiplier: 1,
        requestLatencyMs: 0,
        downloadThroughputKbps: 0,
        uploadThroughputKbps: 0
      };
    }

    const runnerResult = await lighthouse(url, options);
    if (!runnerResult || !runnerResult.lhr) {
      throw new Error(`Lighthouse returned no report data for ${formFactor}.`);
    }
    return parseLighthouseResult(runnerResult.lhr, formFactor);
  } finally {
    try {
      await chrome.kill();
    } catch {
      // Ignore cleanup errors if Chromium already exited
    }
  }
}

/**
 * Run Lighthouse audits for the selected profile: 'mobile', 'desktop', or 'both'.
 */
async function runSpeedAudit(url, options = {}) {
  const { profile = 'both', customChromePath = '', onProgress } = options;
  const chromePath = detectChromePath(customChromePath);

  if (!chromePath) {
    throw new Error(
      'Chrome/Chromium was not found on this system. Install Chromium on Fedora with `sudo dnf install chromium` or specify a custom browser path in Settings.'
    );
  }

  const startedAt = Date.now();
  const profiles = profile === 'both' ? ['mobile', 'desktop'] : [profile];
  const results = {};

  for (const formFactor of profiles) {
    results[formFactor] = await runSingleLighthouse(url, formFactor, chromePath, onProgress);
  }

  onProgress?.({
    phase: 'speed-done',
    message: `Lighthouse (${profiles.join(' & ')}) finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`
  });

  return {
    url,
    chromePath,
    profile,
    durationMs: Date.now() - startedAt,
    completedAt: new Date().toISOString(),
    results
  };
}

module.exports = {
  detectChromePath,
  runSpeedAudit,
  parseLighthouseResult
};
