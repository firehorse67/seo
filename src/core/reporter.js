'use strict';

const { detectPlatform } = require('./platform-notes');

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
 * Group repeated SEO issues by (id, severity, category) so multi-page reports
 * stay concise and show each rule's explanation once with all affected URLs.
 */
function groupIssuesByRule(issues) {
  const groups = new Map();
  for (const issue of issues || []) {
    const key = `${issue.id}::${issue.severity}::${issue.category}`;
    if (!groups.has(key)) {
      groups.set(key, {
        id: issue.id,
        severity: issue.severity,
        category: issue.category,
        title: issue.title,
        whyItMatters: issue.whyItMatters,
        recommendation: issue.recommendation,
        items: []
      });
    }
    groups.get(key).items.push({
      url: issue.url,
      evidence: issue.evidence || '',
      title: issue.title
    });
  }
  const sevOrder = { Critical: 0, Warning: 1, Info: 2 };
  return [...groups.values()].sort((a, b) => {
    const diff = (sevOrder[a.severity] ?? 9) - (sevOrder[b.severity] ?? 9);
    if (diff !== 0) return diff;
    return b.items.length - a.items.length;
  });
}

function formatGroupTitle(group) {
  if (group.items.length <= 1) return group.title;
  // Clean per-page parenthetical numbers/tags when grouped
  if (group.id === 'thin-content-severe') return 'Very thin content';
  if (group.id === 'thin-content') return 'Low word count';
  if (group.id === 'og-tags-missing') return 'Missing Open Graph tag(s)';
  return group.title;
}

/**
 * Build a concise, deduplicated, plain-English priority list combining the
 * highest-impact SEO issue groups and worst Lighthouse/Core Web Vitals findings.
 */
function buildTopPriorities(audit) {
  const priorities = [];
  const seo = audit.seo;
  const speed = audit.speed;
  const grouped = seo?.issues?.length ? groupIssuesByRule(seo.issues) : [];

  for (const g of grouped.filter((x) => x.severity === 'Critical').slice(0, 2)) {
    const countLabel = g.items.length > 1 ? ` (${g.items.length} pages)` : '';
    priorities.push(`SEO (Critical): ${formatGroupTitle(g)}${countLabel} — ${g.recommendation}`);
  }

  const mobile = speed?.results?.mobile;
  if (mobile) {
    const perf = mobile.categoryScores?.performance;
    const lcp = mobile.coreWebVitals?.LCP;
    const cls = mobile.coreWebVitals?.CLS;
    if (perf !== null && perf !== undefined && perf < 70) {
      const topOpp = mobile.opportunities?.[0];
      const oppNote = topOpp
        ? ` Top opportunity: ${topOpp.title}${topOpp.savingsMs ? ` (~${topOpp.savingsMs} ms)` : ''}${topOpp.savingsBytes ? ` (~${formatBytes(topOpp.savingsBytes)})` : ''}.`
        : '';
      priorities.push(`Mobile Performance is ${perf}/100 (LCP ${lcp?.displayValue || 'N/A'}, CLS ${cls?.displayValue || 'N/A'}).${oppNote}`);
    } else if (lcp?.rating === 'poor' || cls?.rating === 'poor') {
      priorities.push(`Mobile Core Web Vitals need attention (LCP ${lcp?.displayValue || 'N/A'}, CLS ${cls?.displayValue || 'N/A'}).`);
    }
  }

  if (priorities.length < 3) {
    for (const g of grouped.filter((x) => x.severity === 'Warning')) {
      if (priorities.length >= 3) break;
      const countLabel = g.items.length > 1 ? ` (${g.items.length} pages)` : '';
      priorities.push(`SEO (Warning): ${formatGroupTitle(g)}${countLabel} — ${g.recommendation}`);
    }
  }

  return priorities.slice(0, 4);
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
  const platform = detectPlatform(audit);
  const topPriorities = buildTopPriorities(audit);
  const prioritiesHtml = topPriorities.length
    ? `<div class="card priority-card"><h3>Top Priorities</h3><ol class="priority-list">${topPriorities.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ol></div>`
    : '';

  const platformIntroHtml = `
    <div class="card platform-card">
      <div class="card-label">Site Architecture · Detected: ${escapeHtml(platform.name)}</div>
      <p style="margin:0 0 8px;">${escapeHtml(platform.intro)}</p>
      ${platform.platformLimits.length ? `<ul class="platform-limits">${platform.platformLimits.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''}
    </div>
  `;

  const platformConclusionHtml = `
    <div class="card platform-card" style="margin-top:24px;">
      <h3>Practical Next Steps (${escapeHtml(platform.name)})</h3>
      <ul class="priority-list" style="margin-bottom:10px;">
        ${platform.howToFix.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}
      </ul>
      <p class="muted" style="margin:0; font-size:13px;"><strong>Summary:</strong> ${escapeHtml(platform.conclusion)}</p>
    </div>
  `;

  const categoryCards = seo
    ? Object.values(seo.categories).map((cat) => `
      <div class="card">
        <div class="card-label">${escapeHtml(cat.name)} <span class="muted">(${cat.weight}%)</span></div>
        <div class="score-big" style="color:${scoreColor(cat.score)}">${cat.score}</div>
        <div class="muted">${cat.passed} passed · ${cat.critical} critical · ${cat.warning} warn · ${cat.info} info</div>
      </div>
    `).join('')
    : '';

  const groupedIssues = seo ? groupIssuesByRule(seo.issues) : [];
  const issueRows = groupedIssues.length
    ? groupedIssues.map((group) => {
        const countBadge = group.items.length > 1
          ? ` <span class="count-pill">${group.items.length} pages</span>`
          : '';
        const shown = group.items.slice(0, 15);
        const remaining = group.items.length - shown.length;
        const urlListHtml = group.items.length === 1
          ? `<div class="muted small">${escapeHtml(group.category)} · ${escapeHtml(group.items[0].url)}</div>${group.items[0].evidence ? `<div class="evidence">${escapeHtml(group.items[0].evidence)}</div>` : ''}`
          : `<div class="muted small">${escapeHtml(group.category)}</div>
             <ul class="culprit-list">${shown.map((it) => `<li><code>${escapeHtml(it.url)}</code>${it.evidence ? ` <span class="muted">— ${escapeHtml(it.evidence)}</span>` : ''}</li>`).join('')}${remaining > 0 ? `<li class="muted">…and ${remaining} more</li>` : ''}</ul>`;
        return `
      <tr>
        <td><span class="badge badge-${escapeHtml(group.severity.toLowerCase())}">${escapeHtml(group.severity)}</span></td>
        <td>
          <strong>${escapeHtml(formatGroupTitle(group))}</strong>${countBadge}
          ${urlListHtml}
        </td>
        <td>${escapeHtml(group.whyItMatters)}</td>
        <td>${escapeHtml(group.recommendation)}</td>
      </tr>
    `;
      }).join('')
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

      const opps = (data.opportunities || []).map((o) => {
        const itemsHtml = (o.items && o.items.length)
          ? `<ul class="culprit-list">${o.items.map((item) => {
              const target = item.url || item.node;
              const stats = [
                item.wastedMs ? `${item.wastedMs} ms` : '',
                item.wastedBytes ? `-${formatBytes(item.wastedBytes)}` : ''
              ].filter(Boolean).join(', ');
              return `<li><code>${escapeHtml(target)}</code>${stats ? ` <span class="muted">(${escapeHtml(stats)})</span>` : ''}</li>`;
            }).join('')}</ul>`
          : '';
        return `
        <tr>
          <td><strong>${escapeHtml(o.title)}</strong>${itemsHtml}</td>
          <td>${escapeHtml(o.displayValue)}</td>
          <td>${o.savingsMs ? `${o.savingsMs} ms` : ''}${o.savingsMs && o.savingsBytes ? ' · ' : ''}${o.savingsBytes ? formatBytes(o.savingsBytes) : ''}</td>
        </tr>
      `;
      }).join('') || '<tr><td colspan="3" class="muted">No major opportunities flagged.</td></tr>';

      const lcpHtml = data.lcpElement
        ? `<div class="card diag-card"><div class="card-label">LCP Element</div><div class="evidence">${escapeHtml(data.lcpElement.snippet || data.lcpElement.selector || data.lcpElement.label)}</div></div>`
        : '';
      const clsHtml = (data.clsCulprits && data.clsCulprits.length)
        ? `<div class="card diag-card"><div class="card-label">Layout Shift (CLS) Culprits</div><ul class="culprit-list">${data.clsCulprits.map((c) => `<li><code>${escapeHtml(c.snippet || c.selector || c.label || 'element')}</code>${c.score !== null ? ` <span class="muted">(shift ${c.score})</span>` : ''}</li>`).join('')}</ul></div>`
        : '';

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
          ${lcpHtml || clsHtml ? `<div class="diag-grid">${lcpHtml}${clsHtml}</div>` : ''}
          <table>
            <thead><tr><th>Opportunity &amp; Offending Files</th><th>Impact</th><th>Est. Savings</th></tr></thead>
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
  .priority-card { border-left: 4px solid #38bdf8; margin-bottom: 14px; }
  .priority-card h3 { margin: 0 0 8px; color: #e2e8f0; }
  .platform-card { border-left: 4px solid #10b981; margin-bottom: 20px; }
  .platform-card h3 { margin: 0 0 8px; color: #e2e8f0; }
  .platform-limits { margin: 6px 0 0; padding-left: 18px; font-size: 12px; color: #94a3b8; }
  .count-pill { display: inline-block; font-size: 11px; font-weight: 600; background: #334155; color: #e2e8f0; padding: 1px 7px; border-radius: 999px; margin-left: 6px; vertical-align: middle; }
  .priority-list { margin: 0; padding-left: 20px; font-size: 13px; }
  .priority-list li { margin-bottom: 5px; }
  .diag-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; margin-bottom: 14px; }
  .diag-card { padding: 12px 14px; }
  .culprit-list { margin: 6px 0 0; padding-left: 16px; font-size: 11px; list-style: disc; }
  .culprit-list li { margin-bottom: 3px; word-break: break-all; }
  .culprit-list code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .report-footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid #334155; text-align: center; font-size: 12px; color: #94a3b8; }
  .report-footer a { color: #38bdf8; text-decoration: none; }
  .report-footer a:hover { text-decoration: underline; }
  @media print {
    body { background: #fff; color: #0f172a; padding: 16px; }
    .grid-4 { grid-template-columns: repeat(4, 1fr); gap: 10px; }
    .grid-vitals { grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .card, .vital, table { background: #f8fafc; border-color: #cbd5e1; break-inside: avoid; page-break-inside: avoid; }
    .priority-card h3, .platform-card h3 { color: #0f172a; }
    .platform-limits { color: #475569; }
    .count-pill { background: #e2e8f0; color: #0f172a; }
    .report-footer { border-top-color: #cbd5e1; color: #475569; }
    .report-footer a { color: #0284c7; }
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

  ${prioritiesHtml}

  ${platformIntroHtml}

  ${seo ? `
    <h2>SEO Overview</h2>
    <div class="grid-4">${categoryCards}</div>
    <h2>Issues &amp; Recommendations (${groupedIssues.length} rule${groupedIssues.length === 1 ? '' : 's'} · ${seo.counts.total} occurrence${seo.counts.total === 1 ? '' : 's'})</h2>
    <table>
      <thead><tr><th>Severity</th><th>Issue &amp; Affected URLs</th><th>Why It Matters</th><th>Recommendation</th></tr></thead>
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

  ${platformConclusionHtml}

  <footer class="report-footer">
    Report by Gorey Media (<a href="https://goreymedia.com" target="_blank" rel="noopener noreferrer">goreymedia.com</a>) &middot; ${generatedAt}
  </footer>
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
  const platform = detectPlatform(audit);
  const topPriorities = buildTopPriorities(audit);

  const summaryPairs = [
    `URL: ${targetUrl}`,
    `Date: ${displayDate}`,
    `Platform: ${platform.name}`,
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

  if (topPriorities.length > 0) {
    sections.push([
      '## Top Priorities',
      '',
      ...topPriorities.map((p, idx) => `${idx + 1}. ${p}`)
    ].join('\n'));
  }

  sections.push([
    `## Site Architecture (${platform.name})`,
    '',
    platform.intro,
    ...(platform.platformLimits.length ? ['', '**Platform notes:**', ...platform.platformLimits.map((l) => `- ${l}`)] : [])
  ].join('\n'));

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

    const grouped = groupIssuesByRule(seo.issues);
    if (grouped.length > 0) {
      const issueBlocks = grouped.map((g) => {
        const countLabel = g.items.length > 1 ? ` — ${g.items.length} pages` : '';
        const lines = [
          `- **[${g.severity}] ${formatGroupTitle(g)}${countLabel}** (${g.category})`,
          `  - Why: ${g.whyItMatters}`,
          `  - Fix: ${g.recommendation}`
        ];
        if (g.items.length === 1) {
          lines.push(`  - URL: ${g.items[0].url}`);
          if (g.items[0].evidence) lines.push(`  - Evidence: \`${g.items[0].evidence.replace(/`/g, "'")}\``);
        } else {
          lines.push('  - Affected URLs:');
          for (const it of g.items.slice(0, 15)) {
            lines.push(`    - \`${it.url}\`${it.evidence ? ` (${it.evidence.replace(/`/g, "'")})` : ''}`);
          }
          if (g.items.length > 15) lines.push(`    - …and ${g.items.length - 15} more`);
        }
        return lines.join('\n');
      });
      sections.push([
        `## Issues & Recommendations (${grouped.length} rules · ${seo.counts.total} occurrences)`,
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
      if (data.lcpElement) {
        speedLines.push('', `**LCP Element:** \`${(data.lcpElement.snippet || data.lcpElement.selector || data.lcpElement.label).replace(/`/g, "'")}\``);
      }
      if (data.clsCulprits?.length) {
        speedLines.push('', '### Layout Shift (CLS) Culprits', '');
        for (const c of data.clsCulprits) {
          const desc = (c.snippet || c.selector || c.label || 'element').replace(/`/g, "'");
          speedLines.push(`- \`${desc}\`${c.score !== null ? ` (shift ${c.score})` : ''}`);
        }
      }
      if (data.opportunities?.length) {
        speedLines.push('', '### Top Opportunities', '');
        for (const o of data.opportunities) {
          const savings = [
            o.savingsMs ? `${o.savingsMs} ms` : '',
            o.savingsBytes ? formatBytes(o.savingsBytes) : ''
          ].filter(Boolean).join(', ');
          speedLines.push(`- **${o.title}**${o.displayValue ? ` — ${o.displayValue}` : ''}${savings ? ` (est. savings: ${savings})` : ''}`);
          if (o.items?.length) {
            for (const item of o.items) {
              const target = (item.url || item.node).replace(/`/g, "'");
              const stats = [
                item.wastedMs ? `${item.wastedMs} ms` : '',
                item.wastedBytes ? `-${formatBytes(item.wastedBytes)}` : ''
              ].filter(Boolean).join(', ');
              speedLines.push(`  - \`${target}\`${stats ? ` (${stats})` : ''}`);
            }
          }
        }
      }
      sections.push(speedLines.join('\n'));
    }
  } else if (speed?.error) {
    sections.push(`## Lighthouse\n\nUnavailable: ${speed.error}`);
  }

  sections.push([
    `## Practical Next Steps (${platform.name})`,
    '',
    ...platform.howToFix.map((s) => `- ${s}`),
    '',
    `**Summary:** ${platform.conclusion}`
  ].join('\n'));

  sections.push(`---\n\n*Report by Gorey Media ([goreymedia.com](https://goreymedia.com)) · ${formatAuDateTime(completedDate)}*`);

  const tags = ['seo-audit', host.toLowerCase()];
  if (platform.id !== 'generic') tags.push(platform.id);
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
