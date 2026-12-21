'use strict';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scoreColor(score) {
  if (score === null || score === undefined) return '#64748b';
  if (score >= 90) return '#10b981';
  if (score >= 50) return '#f59e0b';
  return '#ef4444';
}

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAuDate(input) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  return d.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function formatAuDateTime(input) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  const datePart = formatAuDate(d);
  const timePart = d.toLocaleTimeString('en-AU', {
    hour: 'numeric',
    minute: '2-digit'
  });
  return `${datePart}, ${timePart}`;
}

/**
 * Generate a clean, self-contained HTML audit report with no external dependencies.
 */
function generateHtmlReport(audit) {
  const url = escapeHtml(audit.targetUrl || audit.crawl?.startUrl || audit.speed?.url || 'Unknown URL');
  const generatedAt = escapeHtml(formatAuDateTime(audit.completedAt || Date.now()));
  const seo = audit.seo;
  const crawl = audit.crawl;
  const speed = audit.speed;

  const categoryCards = seo
    ? Object.values(seo.categories).map((cat) => `
      <div class="card">
        <div class="card-label">${escapeHtml(cat.name)} <span class="muted">(${cat.weight}%)</span></div>
        <div class="score-big" style="color:${scoreColor(cat.score)}">${cat.score}</div>
        <div class="muted">${cat.passed} passed · ${cat.critical} critical · ${cat.warning} warn · ${cat.info} info</div>
      </div>
    `).join('')
    : '';

  const issueRows = seo && seo.issues.length
    ? seo.issues.map((issue) => `
      <tr>
        <td><span class="badge badge-${escapeHtml(issue.severity.toLowerCase())}">${escapeHtml(issue.severity)}</span></td>
        <td>
          <strong>${escapeHtml(issue.title)}</strong>
          <div class="muted small">${escapeHtml(issue.category)} · ${escapeHtml(issue.url)}</div>
          ${issue.evidence ? `<div class="evidence">${escapeHtml(issue.evidence)}</div>` : ''}
        </td>
        <td>${escapeHtml(issue.whyItMatters)}</td>
        <td>${escapeHtml(issue.recommendation)}</td>
      </tr>
    `).join('')
    : '<tr><td colspan="4" class="muted">No SEO issues recorded.</td></tr>';

  const pageRows = crawl && crawl.pages?.length
    ? crawl.pages.map((p) => `
      <tr>
        <td><span class="status ${p.status >= 400 || p.status === 0 ? 'bad' : p.status >= 300 ? 'warn' : 'ok'}">${p.status || 'ERR'}</span></td>
        <td class="wrap">${escapeHtml(p.url)}</td>
        <td>${escapeHtml(p.title || '—')}</td>
        <td>${p.wordCount ?? 0}</td>
        <td>${p.internalLinks?.length ?? 0} / ${p.externalLinks?.length ?? 0}</td>
        <td>${p.inlinks ?? 0}</td>
      </tr>
    `).join('')
    : '';

  let speedHtml = '';
  if (speed && speed.results && Object.keys(speed.results).length > 0) {
    speedHtml = Object.entries(speed.results).map(([ff, data]) => {
      const vitals = Object.values(data.coreWebVitals || {}).map((v) => `
        <div class="vital vital-${escapeHtml(v.rating)}">
          <div class="card-label">${escapeHtml(v.shortLabel)}</div>
          <div class="vital-val">${escapeHtml(v.displayValue)}</div>
          <div class="muted small">${escapeHtml(v.label)}</div>
        </div>
      `).join('');

      const opps = (data.opportunities || []).map((o) => `
        <tr>
          <td><strong>${escapeHtml(o.title)}</strong></td>
          <td>${escapeHtml(o.displayValue)}</td>
          <td>${o.savingsMs ? `${o.savingsMs} ms` : ''}${o.savingsMs && o.savingsBytes ? ' · ' : ''}${o.savingsBytes ? formatBytes(o.savingsBytes) : ''}</td>
        </tr>
      `).join('') || '<tr><td colspan="3" class="muted">No major opportunities flagged.</td></tr>';

      return `
        <div class="section-sub">
          <h3>Lighthouse — ${escapeHtml(ff.toUpperCase())}</h3>
          <div class="grid-4">
            <div class="card"><div class="card-label">Performance</div><div class="score-big" style="color:${scoreColor(data.categoryScores.performance)}">${data.categoryScores.performance ?? '—'}</div></div>
            <div class="card"><div class="card-label">Accessibility</div><div class="score-big" style="color:${scoreColor(data.categoryScores.accessibility)}">${data.categoryScores.accessibility ?? '—'}</div></div>
            <div class="card"><div class="card-label">Best Practices</div><div class="score-big" style="color:${scoreColor(data.categoryScores.bestPractices)}">${data.categoryScores.bestPractices ?? '—'}</div></div>
            <div class="card"><div class="card-label">SEO</div><div class="score-big" style="color:${scoreColor(data.categoryScores.seo)}">${data.categoryScores.seo ?? '—'}</div></div>
          </div>
          <div class="grid-vitals">${vitals}</div>
          <table>
            <thead><tr><th>Opportunity</th><th>Impact</th><th>Est. Savings</th></tr></thead>
            <tbody>${opps}</tbody>
          </table>
        </div>
      `;
    }).join('');
  } else if (speed && speed.error) {
    speedHtml = `<div class="card"><p class="muted" style="margin:0;"><strong>Lighthouse unavailable:</strong> ${escapeHtml(speed.error)}</p></div>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>SEO & Speed Audit Report — ${url}</title>
<style>
  :root { color-scheme: dark light; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; padding: 32px; background: #0f172a; color: #e2e8f0; line-height: 1.5; }
  .container { max-width: 1180px; margin: 0 auto; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #334155; padding-bottom: 20px; margin-bottom: 28px; }
  h1 { margin: 0 0 6px; font-size: 24px; }
  h2 { margin: 32px 0 12px; font-size: 18px; border-left: 4px solid #38bdf8; padding-left: 10px; }
  h3 { margin: 18px 0 10px; font-size: 15px; color: #94a3b8; }
  .muted { color: #94a3b8; }
  .small { font-size: 12px; }
  .overall { text-align: right; }
  .overall-score { font-size: 48px; font-weight: 800; line-height: 1; }
  .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 18px; }
  .grid-vitals { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .card, .vital { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px 16px; }
  .card-label { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #94a3b8; margin-bottom: 6px; }
  .score-big { font-size: 32px; font-weight: 700; }
  .vital-val { font-size: 20px; font-weight: 700; }
  .vital-good { border-color: #10b981; }
  .vital-needs-improvement { border-color: #f59e0b; }
  .vital-poor { border-color: #ef4444; }
  table { width: 100%; border-collapse: collapse; background: #1e293b; border-radius: 10px; overflow: hidden; margin-bottom: 24px; font-size: 13px; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #334155; vertical-align: top; }
  th { background: #0f172a; color: #94a3b8; font-weight: 600; text-transform: uppercase; font-size: 11px; letter-spacing: 0.04em; }
  .wrap { word-break: break-all; }
  .evidence { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #cbd5e1; background: #0f172a; padding: 4px 8px; border-radius: 4px; margin-top: 4px; display: inline-block; max-width: 100%; word-break: break-all; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .badge-critical { background: rgba(239,68,68,0.2); color: #fca5a5; border: 1px solid #ef4444; }
  .badge-warning { background: rgba(245,158,11,0.2); color: #fcd34d; border: 1px solid #f59e0b; }
  .badge-info { background: rgba(56,189,248,0.2); color: #7dd3fc; border: 1px solid #38bdf8; }
  .status { font-family: ui-monospace, monospace; font-weight: 700; }
  .status.ok { color: #34d399; }
  .status.warn { color: #fbbf24; }
  .status.bad { color: #f87171; }
  @media print {
    body { background: #fff; color: #0f172a; padding: 16px; }
    .card, .vital, table { background: #f8fafc; border-color: #cbd5e1; break-inside: avoid; page-break-inside: avoid; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    h2, h3 { break-after: avoid; page-break-after: avoid; }
    th { background: #e2e8f0; color: #0f172a; }
    .muted { color: #475569; }
    .evidence { background: #e2e8f0; color: #0f172a; }
    .badge-critical { background: #fee2e2; color: #991b1b; }
    .badge-warning { background: #fef3c7; color: #92400e; }
    .badge-info { background: #e0f2fe; color: #075985; }
  }
</style>
</head>
<body>
<div class="container">
  <header>
    <div>
      <h1>SEO &amp; Page Speed Audit Report</h1>
      <div class="muted">${url}</div>
      <div class="muted small">Generated ${generatedAt} · Mode: ${escapeHtml(audit.mode || 'full')}</div>
    </div>
    ${seo ? `<div class="overall"><div class="card-label">SEO Score</div><div class="overall-score" style="color:${scoreColor(seo.score)}">${seo.score}</div><div class="muted">Grade ${escapeHtml(seo.grade)}</div></div>` : ''}
  </header>

  ${seo ? `
    <h2>SEO Overview</h2>
    <div class="grid-4">${categoryCards}</div>
    <h2>Issues &amp; Recommendations (${seo.counts.total})</h2>
    <table>
      <thead><tr><th>Severity</th><th>Issue</th><th>Why It Matters</th><th>Recommendation</th></tr></thead>
      <tbody>${issueRows}</tbody>
    </table>
  ` : ''}

  ${crawl ? `
    <h2>Crawled Pages (${crawl.pages.length})</h2>
    <table>
      <thead><tr><th>Status</th><th>URL</th><th>Title</th><th>Words</th><th>Int / Ext</th><th>Inlinks</th></tr></thead>
      <tbody>${pageRows}</tbody>
    </table>
  ` : ''}

  ${speed && speedHtml ? `<h2>Page Speed &amp; Core Web Vitals</h2>${speedHtml}` : ''}
</div>
</body>
</html>`;
}

/**
 * Generate a Wiki-importable JSON note object ({ title, content, tags, date }).
 * A leading "Key: Value | Key: Value" line in `content` is converted into a
 * metadata table by the Wiki importer, and the remainder is parsed as Markdown.
 */
function generateWikiNoteJson(audit) {
  const targetUrl = audit.targetUrl || audit.crawl?.startUrl || audit.speed?.url || 'Unknown URL';
  let host = targetUrl;
  try {
    host = new URL(targetUrl).hostname;
  } catch {
    // keep raw string
  }

  const completedDate = new Date(audit.completedAt || Date.now());
  const dateStr = completedDate.toISOString().slice(0, 10);
  const displayDate = formatAuDate(completedDate);
  const seo = audit.seo;
  const crawl = audit.crawl;
  const speed = audit.speed;

  const summaryPairs = [
    `URL: ${targetUrl}`,
    `Date: ${displayDate}`,
    `Mode: ${audit.mode || 'full'}`
  ];
  if (seo) {
    summaryPairs.push(`SEO Score: ${seo.score}/100 (${seo.grade})`);
    summaryPairs.push(`Issues: ${seo.counts.critical} Critical, ${seo.counts.warning} Warning, ${seo.counts.info} Info`);
  }
  if (crawl) {
    summaryPairs.push(`Pages Crawled: ${crawl.summary?.pagesCrawled ?? crawl.pages?.length ?? 0}`);
  }
  if (speed?.results?.mobile?.categoryScores?.performance !== undefined && speed?.results?.mobile?.categoryScores?.performance !== null) {
    summaryPairs.push(`Mobile Perf: ${speed.results.mobile.categoryScores.performance}`);
  }
  if (speed?.results?.desktop?.categoryScores?.performance !== undefined && speed?.results?.desktop?.categoryScores?.performance !== null) {
    summaryPairs.push(`Desktop Perf: ${speed.results.desktop.categoryScores.performance}`);
  }

  const sections = [summaryPairs.join(' | ')];

  if (seo) {
    const catRows = Object.values(seo.categories).map(
      (c) => `| ${c.name} | ${c.weight}% | ${c.score} | ${c.passed} | ${c.critical} | ${c.warning} | ${c.info} |`
    );
    sections.push([
      '## SEO Overview',
      '',
      '| Category | Weight | Score | Passed | Critical | Warning | Info |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...catRows
    ].join('\n'));

    if (seo.issues.length > 0) {
      const issueBlocks = seo.issues.map((i) => {
        const lines = [
          `- **[${i.severity}] ${i.title}** (${i.category})`,
          `  - URL: ${i.url}`,
          `  - Why: ${i.whyItMatters}`,
          `  - Fix: ${i.recommendation}`
        ];
        if (i.evidence) lines.push(`  - Evidence: \`${i.evidence.replace(/`/g, "'")}\``);
        return lines.join('\n');
      });
      sections.push([
        `## Issues & Recommendations (${seo.counts.total})`,
        '',
        ...issueBlocks
      ].join('\n'));
    } else {
      sections.push('## Issues & Recommendations\n\nNo SEO issues found.');
    }
  }

  if (crawl?.siteFiles) {
    const sf = crawl.siteFiles;
    const aiRules = Object.entries(sf.robots?.aiCrawlerRules || {});
    const blocked = aiRules.filter(([, r]) => r.status === 'disallowed' || r.status === 'disallowed-by-wildcard').map(([b]) => b);
    const allowed = aiRules.filter(([, r]) => r.status === 'allowed').map(([b]) => b);

    const sfLines = [
      '## Site Files & AI Visibility',
      '',
      `- **robots.txt:** ${sf.robots?.exists ? `Found (HTTP ${sf.robots.status})` : `Missing (HTTP ${sf.robots?.status || 0})`}`,
      `- **sitemap.xml:** ${sf.sitemap?.exists ? `Found (${sf.sitemap.urlCount} URLs)` : `Missing (HTTP ${sf.sitemap?.status || 0})`}`,
      `- **llms.txt:** ${sf.llmsTxt?.exists ? `Found (${sf.llmsTxt.length} chars)` : 'Not found'}`
    ];
    if (blocked.length > 0) sfLines.push(`- **Blocked AI Crawlers:** ${blocked.join(', ')}`);
    if (allowed.length > 0) sfLines.push(`- **Allowed AI Crawlers:** ${allowed.join(', ')}`);
    sections.push(sfLines.join('\n'));
  }

  if (crawl?.pages?.length) {
    const pageRows = crawl.pages.map((p) => {
      const safeTitle = (p.title || '—').replace(/\|/g, '/');
      return `| ${p.status || 'ERR'} | ${p.url} | ${safeTitle} | ${p.wordCount ?? 0} | ${p.internalLinks?.length ?? 0}/${p.externalLinks?.length ?? 0} | ${p.inlinks ?? 0} |`;
    });
    const parts = [
      `## Crawled Pages (${crawl.pages.length})`,
      '',
      '| Status | URL | Title | Words | Int/Ext | Inlinks |',
      '| --- | --- | --- | --- | --- | --- |',
      ...pageRows
    ];
    if (crawl.brokenLinks?.length) {
      parts.push('', `### Broken Internal Links (${crawl.brokenLinks.length})`, '');
      for (const b of crawl.brokenLinks) {
        parts.push(`- \`${b.status || 'ERR'}\` ${b.targetUrl} (from ${b.sourceUrl})`);
      }
    }
    sections.push(parts.join('\n'));
  }

  if (speed?.results) {
    for (const [ff, data] of Object.entries(speed.results)) {
      const cs = data.categoryScores || {};
      const vitalRows = Object.values(data.coreWebVitals || {}).map(
        (v) => `| ${v.shortLabel} (${v.label}) | ${v.displayValue} | ${v.rating} |`
      );
      const speedLines = [
        `## Lighthouse — ${ff.toUpperCase()}`,
        '',
        `- **Performance:** ${cs.performance ?? '—'}`,
        `- **Accessibility:** ${cs.accessibility ?? '—'}`,
        `- **Best Practices:** ${cs.bestPractices ?? '—'}`,
        `- **SEO:** ${cs.seo ?? '—'}`,
        '',
        '| Metric | Value | Rating |',
        '| --- | --- | --- |',
        ...vitalRows
      ];
      if (data.opportunities?.length) {
        speedLines.push('', '### Top Opportunities', '');
        for (const o of data.opportunities) {
          const savings = [
            o.savingsMs ? `${o.savingsMs} ms` : '',
            o.savingsBytes ? formatBytes(o.savingsBytes) : ''
          ].filter(Boolean).join(', ');
          speedLines.push(`- **${o.title}**${o.displayValue ? ` — ${o.displayValue}` : ''}${savings ? ` (est. savings: ${savings})` : ''}`);
        }
      }
      sections.push(speedLines.join('\n'));
    }
  } else if (speed?.error) {
    sections.push(`## Lighthouse\n\nUnavailable: ${speed.error}`);
  }

  const tags = ['seo-audit', host.toLowerCase()];
  if (seo?.grade) tags.push(`grade-${seo.grade.toLowerCase()}`);
  if (speed?.results) tags.push('lighthouse');
  if (audit.mode === 'seo') tags.push('seo-only');

  return {
    title: `SEO Audit — ${host} (${dateStr})`,
    content: sections.join('\n\n'),
    tags: [...new Set(tags)],
    date: dateStr
  };
}

module.exports = {
  generateHtmlReport,
  generateWikiNoteJson
};
