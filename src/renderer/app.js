'use strict';

(() => {
  const api = window.seoApi;

  // State
  let currentReport = null;
  let currentSettings = null;
  let selectedSeverity = 'All';
  let logVisible = true;
  let isRunning = false;
  let aiMarkdown = '';
  let copyLabelTimer = null;

  // DOM Elements
  const el = {
    chromeStatusBadge: document.getElementById('chromeStatusBadge'),
    waylandBadge: document.getElementById('waylandBadge'),
    openSettingsBtn: document.getElementById('openSettingsBtn'),
    auditForm: document.getElementById('auditForm'),
    urlInput: document.getElementById('urlInput'),
    modeSelect: document.getElementById('modeSelect'),
    speedProfileGroup: document.getElementById('speedProfileGroup'),
    speedProfileSelect: document.getElementById('speedProfileSelect'),
    crawlOptionsGroup: document.getElementById('crawlOptionsGroup'),
    crawlToggle: document.getElementById('crawlToggle'),
    maxPagesInput: document.getElementById('maxPagesInput'),
    robotsOptionGroup: document.getElementById('robotsOptionGroup'),
    respectRobotsToggle: document.getElementById('respectRobotsToggle'),
    runAuditBtn: document.getElementById('runAuditBtn'),
    cancelAuditBtn: document.getElementById('cancelAuditBtn'),
    exportPdfBtn: document.getElementById('exportPdfBtn'),
    exportHtmlBtn: document.getElementById('exportHtmlBtn'),
    exportWikiBtn: document.getElementById('exportWikiBtn'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    progressSection: document.getElementById('progressSection'),
    progressMessage: document.getElementById('progressMessage'),
    progressBar: document.getElementById('progressBar'),
    progressSpinner: document.getElementById('progressSpinner'),
    crawlLog: document.getElementById('crawlLog'),
    toggleLogBtn: document.getElementById('toggleLogBtn'),
    errorBanner: document.getElementById('errorBanner'),
    emptyState: document.getElementById('emptyState'),
    resultsSection: document.getElementById('resultsSection'),
    issuesCountBadge: document.getElementById('issuesCountBadge'),
    pagesCountBadge: document.getElementById('pagesCountBadge'),
    overallScoreValue: document.getElementById('overallScoreValue'),
    overallGradeText: document.getElementById('overallGradeText'),
    categoryCards: document.getElementById('categoryCards'),
    quickStatsRow: document.getElementById('quickStatsRow'),
    siteFilesContent: document.getElementById('siteFilesContent'),
    aiCrawlersContent: document.getElementById('aiCrawlersContent'),
    robotsPreviewCard: document.getElementById('robotsPreviewCard'),
    robotsUrlLabel: document.getElementById('robotsUrlLabel'),
    robotsPreview: document.getElementById('robotsPreview'),
    categoryFilter: document.getElementById('categoryFilter'),
    issueSearchInput: document.getElementById('issueSearchInput'),
    issuesList: document.getElementById('issuesList'),
    brokenLinksCard: document.getElementById('brokenLinksCard'),
    brokenLinksTableBody: document.querySelector('#brokenLinksTable tbody'),
    crawlSummaryLabel: document.getElementById('crawlSummaryLabel'),
    pagesTableBody: document.querySelector('#pagesTable tbody'),
    speedContent: document.getElementById('speedContent'),
    aiConfigureBtn: document.getElementById('aiConfigureBtn'),
    runAiBtn: document.getElementById('runAiBtn'),
    copyAiBtn: document.getElementById('copyAiBtn'),
    aiStatusText: document.getElementById('aiStatusText'),
    aiOutput: document.getElementById('aiOutput'),
    // Modal
    settingsModal: document.getElementById('settingsModal'),
    settingsBackdrop: document.getElementById('settingsBackdrop'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    cancelSettingsBtn: document.getElementById('cancelSettingsBtn'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    chromePathInput: document.getElementById('chromePathInput'),
    aiProviderSelect: document.getElementById('aiProviderSelect'),
    aiEndpointField: document.getElementById('aiEndpointField'),
    aiEndpointInput: document.getElementById('aiEndpointInput'),
    aiModelInput: document.getElementById('aiModelInput'),
    aiApiKeyInput: document.getElementById('aiApiKeyInput')
  };

  function scoreColor(score) {
    if (score === null || score === undefined) return '#64748b';
    if (score >= 90) return '#10b981';
    if (score >= 50) return '#f59e0b';
    return '#ef4444';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function showError(msg) {
    if (!msg) {
      el.errorBanner.classList.add('hidden');
      el.errorBanner.textContent = '';
      return;
    }
    el.errorBanner.textContent = msg;
    el.errorBanner.classList.remove('hidden');
  }

  function appendLog(line) {
    const ts = new Date().toLocaleTimeString('en-AU');
    el.crawlLog.textContent += `[${ts}] ${line}\n`;
    el.crawlLog.scrollTop = el.crawlLog.scrollHeight;
  }

  function updateModeControls() {
    const mode = el.modeSelect.value;
    const showSeo = mode === 'seo' || mode === 'full';
    const showSpeed = mode === 'speed' || mode === 'full';
    el.crawlOptionsGroup.classList.toggle('hidden', !showSeo);
    el.robotsOptionGroup.classList.toggle('hidden', !showSeo);
    el.speedProfileGroup.classList.toggle('hidden', !showSpeed);
  }

  function setRunningState(running) {
    isRunning = running;
    el.runAuditBtn.disabled = running;
    el.cancelAuditBtn.classList.toggle('hidden', !running);
    el.progressSpinner.classList.toggle('hidden', !running);
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `tab-${tabName}`);
    });
  }

  function renderChromeBadge(chromePath) {
    if (chromePath) {
      el.chromeStatusBadge.textContent = `Chromium ready`;
      el.chromeStatusBadge.title = chromePath;
      el.chromeStatusBadge.className = 'pill pill-good';
    } else {
      el.chromeStatusBadge.textContent = 'Chromium not found';
      el.chromeStatusBadge.title = 'Install chromium (sudo dnf install chromium) or set a custom path in Settings';
      el.chromeStatusBadge.className = 'pill pill-warn';
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering Results
  // ---------------------------------------------------------------------------

  function renderOverview(report) {
    const seo = report.seo;
    const crawl = report.crawl;

    if (seo) {
      el.overallScoreValue.textContent = seo.score;
      el.overallScoreValue.style.borderColor = scoreColor(seo.score);
      el.overallScoreValue.style.color = scoreColor(seo.score);
      el.overallGradeText.textContent = `Grade ${seo.grade} · ${seo.counts.total} issue(s)`;

      el.categoryCards.innerHTML = Object.values(seo.categories).map((cat) => `
        <div class="card">
          <div class="card-label">${escapeHtml(cat.name)} (${cat.weight}%)</div>
          <div class="cat-score" style="color:${scoreColor(cat.score)}">${cat.score}</div>
          <div class="muted small">${cat.passed} passed · ${cat.critical} crit · ${cat.warning} warn · ${cat.info} info</div>
        </div>
      `).join('');
    } else {
      el.overallScoreValue.textContent = '—';
      el.overallScoreValue.style.borderColor = '#334155';
      el.overallScoreValue.style.color = '#94a3b8';
      el.overallGradeText.textContent = 'Speed-only mode';
      el.categoryCards.innerHTML = `<div class="card"><div class="muted">SEO rules were skipped in Page Speed-only mode. Run <strong>SEO Only</strong> or <strong>Full Audit</strong> to score on-page SEO.</div></div>`;
    }

    // Quick stats
    const stats = [];
    if (crawl) {
      stats.push({ label: 'Pages Crawled', val: crawl.summary.pagesCrawled });
      stats.push({ label: 'Internal Links', val: crawl.summary.totalInternalLinks });
      stats.push({ label: 'External Links', val: crawl.summary.totalExternalLinks });
      stats.push({ label: 'Redirects', val: crawl.summary.redirects });
      stats.push({ label: 'Broken Links', val: crawl.summary.brokenLinks });
      stats.push({ label: 'Crawl Time', val: `${(crawl.durationMs / 1000).toFixed(1)}s` });
    }
    if (report.speed?.results?.mobile) {
      stats.push({ label: 'Mobile Perf', val: report.speed.results.mobile.categoryScores.performance ?? '—' });
    }
    if (report.speed?.results?.desktop) {
      stats.push({ label: 'Desktop Perf', val: report.speed.results.desktop.categoryScores.performance ?? '—' });
    }
    el.quickStatsRow.innerHTML = stats.map((s) => `
      <div class="stat-tile">
        <div class="card-label">${escapeHtml(s.label)}</div>
        <div class="stat-tile-val">${escapeHtml(s.val)}</div>
      </div>
    `).join('');

    // Site-level files & AI crawler rules
    const sf = crawl?.siteFiles;
    if (sf) {
      el.siteFilesContent.innerHTML = `
        <div class="kv-row">
          <span><strong>robots.txt</strong></span>
          <span class="badge ${sf.robots.exists ? 'badge-good' : 'badge-warning'}">${sf.robots.exists ? `Found (HTTP ${sf.robots.status})` : `Missing (${sf.robots.status || 'ERR'})`}</span>
        </div>
        <div class="kv-row">
          <span><strong>sitemap.xml</strong></span>
          <span class="badge ${sf.sitemap.exists ? 'badge-good' : 'badge-warning'}">${sf.sitemap.exists ? `Found (${sf.sitemap.urlCount} URLs)` : `Missing (${sf.sitemap.status || 'ERR'})`}</span>
        </div>
        <div class="kv-row">
          <span><strong>llms.txt</strong></span>
          <span class="badge ${sf.llmsTxt.exists ? 'badge-good' : 'badge-info'}">${sf.llmsTxt.exists ? `Found (${sf.llmsTxt.length} chars)` : `Not found`}</span>
        </div>
      `;

      const rules = sf.robots.aiCrawlerRules || {};
      const entries = Object.entries(rules);
      if (entries.length) {
        el.aiCrawlersContent.innerHTML = entries.map(([bot, info]) => {
          const isBlocked = info.status === 'disallowed' || info.status === 'disallowed-by-wildcard';
          const isAllowed = info.status === 'allowed';
          const badgeClass = isBlocked ? 'badge-critical' : isAllowed ? 'badge-good' : 'badge-info';
          const label = isBlocked ? 'Blocked' : isAllowed ? 'Allowed' : info.status === 'partial' ? 'Partial' : 'Unspecified';
          return `<div class="bot-chip"><span>${escapeHtml(bot)}</span><span class="badge ${badgeClass}">${label}</span></div>`;
        }).join('');
      } else {
        el.aiCrawlersContent.innerHTML = '<div class="muted small">No robots.txt data available.</div>';
      }

      if (sf.robots.exists && sf.robots.rawPreview) {
        el.robotsPreviewCard.classList.remove('hidden');
        el.robotsUrlLabel.textContent = sf.robots.url;
        el.robotsPreview.textContent = sf.robots.rawPreview;
      } else {
        el.robotsPreviewCard.classList.add('hidden');
      }
    } else {
      el.siteFilesContent.innerHTML = '<div class="muted small">Run SEO audit to inspect site files.</div>';
      el.aiCrawlersContent.innerHTML = '<div class="muted small">Run SEO audit to inspect AI crawler rules.</div>';
      el.robotsPreviewCard.classList.add('hidden');
    }
  }

  function renderIssues() {
    const seo = currentReport?.seo;
    if (!seo) {
      el.issuesCountBadge.textContent = '0';
      el.issuesList.innerHTML = '<div class="card muted">No SEO issues data in this report.</div>';
      return;
    }

    el.issuesCountBadge.textContent = String(seo.counts.total);

    const cat = el.categoryFilter.value;
    const query = el.issueSearchInput.value.trim().toLowerCase();

    const filtered = seo.issues.filter((i) => {
      if (selectedSeverity !== 'All' && i.severity !== selectedSeverity) return false;
      if (cat !== 'All' && i.category !== cat) return false;
      if (query) {
        const hay = `${i.title} ${i.url} ${i.whyItMatters} ${i.recommendation} ${i.evidence}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      el.issuesList.innerHTML = '<div class="card muted">No issues match your current filters.</div>';
      return;
    }

    el.issuesList.innerHTML = filtered.map((i) => `
      <div class="issue-card sev-${escapeHtml(i.severity)}">
        <div class="issue-top">
          <span class="badge badge-${escapeHtml(i.severity.toLowerCase())}">${escapeHtml(i.severity)}</span>
          <strong>${escapeHtml(i.title)}</strong>
          <span class="muted small">· ${escapeHtml(i.category)}</span>
        </div>
        <div class="issue-meta">${escapeHtml(i.url)}</div>
        <div class="issue-detail">
          <div><div class="card-label">Why It Matters</div>${escapeHtml(i.whyItMatters)}</div>
          <div><div class="card-label">How to Fix</div>${escapeHtml(i.recommendation)}</div>
        </div>
        ${i.evidence ? `<div class="issue-evidence">${escapeHtml(i.evidence)}</div>` : ''}
      </div>
    `).join('');
  }

  function renderPages(report) {
    const crawl = report.crawl;
    if (!crawl) {
      el.pagesCountBadge.textContent = '0';
      el.crawlSummaryLabel.textContent = 'Run SEO audit to inspect pages and links.';
      el.pagesTableBody.innerHTML = '';
      el.brokenLinksCard.classList.add('hidden');
      return;
    }

    el.pagesCountBadge.textContent = String(crawl.pages.length);
    el.crawlSummaryLabel.textContent = `${crawl.summary.pagesCrawled} crawled · ${crawl.summary.totalInternalLinks} internal links · ${crawl.summary.totalExternalLinks} external links`;

    if (crawl.brokenLinks && crawl.brokenLinks.length > 0) {
      el.brokenLinksCard.classList.remove('hidden');
      el.brokenLinksTableBody.innerHTML = crawl.brokenLinks.map((b) => `
        <tr>
          <td><span class="status-bad">${b.status || 'ERR'}</span></td>
          <td class="wrap">${escapeHtml(b.targetUrl)}</td>
          <td class="wrap muted small">${escapeHtml(b.sourceUrl)}</td>
          <td>${escapeHtml(b.anchorText || '—')}</td>
        </tr>
      `).join('');
    } else {
      el.brokenLinksCard.classList.add('hidden');
    }

    el.pagesTableBody.innerHTML = crawl.pages.map((p) => {
      const statusCls = p.status >= 400 || p.status === 0 ? 'status-bad' : p.status >= 300 ? 'status-warn' : 'status-ok';
      const redirectBadge = p.redirectChain?.length ? `<span class="badge badge-warning" title="${escapeHtml(p.redirectChain.map((h) => `${h.status} ${h.url}`).join(' → '))}">${p.redirectChain.length} hop(s)</span>` : '';
      const orphanBadge = (crawl.mode === 'crawl' && p.depth > 0 && p.inlinks === 0) ? `<span class="badge badge-warning">Orphan</span>` : '';
      return `
        <tr>
          <td><span class="${statusCls}">${p.status || 'ERR'}</span> ${redirectBadge}</td>
          <td class="wrap">${escapeHtml(p.url)} ${orphanBadge}</td>
          <td>${escapeHtml(p.title || '—')}</td>
          <td>${p.wordCount ?? 0}</td>
          <td>${p.internalLinks?.length ?? 0} / ${p.externalLinks?.length ?? 0}</td>
          <td>${p.inlinks ?? 0}</td>
          <td class="muted small">${p.responseTimeMs ?? 0} ms</td>
        </tr>
      `;
    }).join('');
  }

  function renderSpeed(report) {
    const speed = report.speed;
    if (!speed) {
      el.speedContent.innerHTML = '<div class="card muted">Page Speed (Lighthouse) was skipped in SEO-only mode.</div>';
      return;
    }

    if (speed.error && !speed.results) {
      el.speedContent.innerHTML = `
        <div class="banner banner-error">
          <strong>Lighthouse unavailable:</strong> ${escapeHtml(speed.error)}
        </div>
      `;
      return;
    }

    const profiles = Object.entries(speed.results || {});
    if (profiles.length === 0) {
      el.speedContent.innerHTML = '<div class="card muted">No Lighthouse results available.</div>';
      return;
    }

    el.speedContent.innerHTML = profiles.map(([formFactor, data]) => {
      const vitalsHtml = Object.values(data.coreWebVitals || {}).map((v) => `
        <div class="cwv-card rating-${escapeHtml(v.rating)}">
          <div class="card-label">${escapeHtml(v.shortLabel)}</div>
          <div class="cwv-val">${escapeHtml(v.displayValue)}</div>
          <div class="muted small">${escapeHtml(v.label)}</div>
        </div>
      `).join('');

      const oppsRows = (data.opportunities || []).map((o) => {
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
          <td class="muted">${escapeHtml(o.displayValue)}</td>
          <td>${o.savingsMs ? `${o.savingsMs} ms` : ''}${o.savingsMs && o.savingsBytes ? ' · ' : ''}${o.savingsBytes ? formatBytes(o.savingsBytes) : ''}</td>
        </tr>
      `;
      }).join('') || '<tr><td colspan="3" class="muted">No significant opportunities flagged.</td></tr>';

      const lcpHtml = data.lcpElement
        ? `<div class="diag-card"><div class="card-label">LCP Element</div><div class="issue-evidence">${escapeHtml(data.lcpElement.snippet || data.lcpElement.selector || data.lcpElement.label)}</div></div>`
        : '';
      const clsHtml = (data.clsCulprits && data.clsCulprits.length)
        ? `<div class="diag-card"><div class="card-label">Layout Shift (CLS) Culprits</div><ul class="culprit-list">${data.clsCulprits.map((c) => `<li><code>${escapeHtml(c.snippet || c.selector || c.label || 'element')}</code>${c.score !== null ? ` <span class="muted">(shift ${c.score})</span>` : ''}</li>`).join('')}</ul></div>`
        : '';

      return `
        <div class="card speed-section-card">
          <div class="card-header-row">
            <h3>Lighthouse — ${escapeHtml(formFactor.toUpperCase())}</h3>
            <span class="muted small">v${escapeHtml(data.lighthouseVersion || '')} · ${escapeHtml(data.finalUrl || '')}</span>
          </div>
          <div class="lh-gauges">
            <div class="lh-gauge"><div class="card-label">Performance</div><div class="lh-gauge-score" style="color:${scoreColor(data.categoryScores.performance)}">${data.categoryScores.performance ?? '—'}</div></div>
            <div class="lh-gauge"><div class="card-label">Accessibility</div><div class="lh-gauge-score" style="color:${scoreColor(data.categoryScores.accessibility)}">${data.categoryScores.accessibility ?? '—'}</div></div>
            <div class="lh-gauge"><div class="card-label">Best Practices</div><div class="lh-gauge-score" style="color:${scoreColor(data.categoryScores.bestPractices)}">${data.categoryScores.bestPractices ?? '—'}</div></div>
            <div class="lh-gauge"><div class="card-label">SEO</div><div class="lh-gauge-score" style="color:${scoreColor(data.categoryScores.seo)}">${data.categoryScores.seo ?? '—'}</div></div>
          </div>
          <div class="card-label">Core Web Vitals &amp; Metrics</div>
          <div class="cwv-grid">${vitalsHtml}</div>
          ${lcpHtml || clsHtml ? `<div class="diag-grid">${lcpHtml}${clsHtml}</div>` : ''}
          <div class="card-label">Top Actionable Opportunities &amp; Offending Files</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Opportunity &amp; Offending Files</th><th>Current Impact</th><th>Est. Savings</th></tr></thead>
              <tbody>${oppsRows}</tbody>
            </table>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderReport(report) {
    currentReport = report;
    el.emptyState.classList.add('hidden');
    el.resultsSection.classList.remove('hidden');
    el.exportPdfBtn.disabled = false;
    el.exportHtmlBtn.disabled = false;
    el.exportWikiBtn.disabled = false;
    el.exportJsonBtn.disabled = false;

    renderOverview(report);
    renderIssues();
    renderPages(report);
    renderSpeed(report);

    el.aiOutput.classList.add('hidden');
    el.copyAiBtn.classList.add('hidden');
    el.aiStatusText.textContent = '';

    if (report.mode === 'speed') {
      switchTab('speed');
    } else {
      switchTab('overview');
    }
  }

  // ---------------------------------------------------------------------------
  // Settings Modal
  // ---------------------------------------------------------------------------

  function updateAiEndpointVisibility() {
    el.aiEndpointField.classList.toggle('hidden', el.aiProviderSelect.value !== 'openai-compatible');
  }

  function openSettings() {
    if (currentSettings) {
      el.chromePathInput.value = currentSettings.customChromePath || '';
      el.aiProviderSelect.value = currentSettings.ai?.provider || 'gemini';
      el.aiEndpointInput.value = currentSettings.ai?.endpoint || 'http://localhost:11434/v1';
      el.aiModelInput.value = currentSettings.ai?.model || 'gemini-3.6-flash';
      el.aiApiKeyInput.value = currentSettings.ai?.apiKey || '';
    }
    updateAiEndpointVisibility();
    el.settingsModal.classList.remove('hidden');
  }

  function closeSettings() {
    el.settingsModal.classList.add('hidden');
  }

  async function saveSettings() {
    const next = {
      customChromePath: el.chromePathInput.value.trim(),
      ai: {
        provider: el.aiProviderSelect.value,
        endpoint: el.aiEndpointInput.value.trim(),
        model: el.aiModelInput.value.trim(),
        apiKey: el.aiApiKeyInput.value.trim()
      }
    };
    const res = await api.saveSettings(next);
    if (res.ok) {
      currentSettings = res.settings;
      renderChromeBadge(res.chromePath);
      closeSettings();
    }
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------

  el.modeSelect.addEventListener('change', updateModeControls);
  el.crawlToggle.addEventListener('change', () => {
    el.maxPagesInput.disabled = !el.crawlToggle.checked;
  });

  el.toggleLogBtn.addEventListener('click', () => {
    logVisible = !logVisible;
    el.crawlLog.classList.toggle('hidden', !logVisible);
    el.toggleLogBtn.textContent = logVisible ? 'Hide Log' : 'Show Log';
  });

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      selectedSeverity = pill.dataset.severity;
      renderIssues();
    });
  });

  el.categoryFilter.addEventListener('change', renderIssues);
  el.issueSearchInput.addEventListener('input', renderIssues);

  el.auditForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const url = el.urlInput.value.trim();
    if (!url || isRunning) return;

    showError('');
    el.crawlLog.textContent = '';
    el.progressSection.classList.remove('hidden');
    el.progressBar.style.width = '10%';
    el.progressMessage.textContent = 'Starting audit…';
    setRunningState(true);

    try {
      const response = await api.runAudit({
        url,
        mode: el.modeSelect.value,
        crawlEnabled: el.crawlToggle.checked,
        maxPages: Number(el.maxPagesInput.value) || 25,
        respectRobots: el.respectRobotsToggle.checked,
        verifyLinks: true,
        speedProfile: el.speedProfileSelect.value
      });

      if (!response.ok) {
        showError(response.error || 'Audit failed.');
        el.progressMessage.textContent = 'Audit failed.';
      } else {
        el.progressBar.style.width = '100%';
        el.progressMessage.textContent = 'Audit complete.';
        renderReport(response.report);
      }
    } catch (err) {
      showError(err.message || String(err));
    } finally {
      setRunningState(false);
    }
  });

  el.cancelAuditBtn.addEventListener('click', async () => {
    await api.cancelAudit();
    appendLog('Cancellation requested…');
  });

  el.exportPdfBtn.addEventListener('click', async () => {
    if (!currentReport) return;
    el.exportPdfBtn.disabled = true;
    try {
      const res = await api.exportReport({ format: 'pdf', report: currentReport });
      if (res.ok) appendLog(`Exported PDF report: ${res.filePath}`);
      else if (!res.canceled) showError(res.error || 'Failed to export PDF report.');
    } finally {
      el.exportPdfBtn.disabled = false;
    }
  });

  el.exportHtmlBtn.addEventListener('click', async () => {
    if (!currentReport) return;
    const res = await api.exportReport({ format: 'html', report: currentReport });
    if (res.ok) appendLog(`Exported HTML report: ${res.filePath}`);
    else if (!res.canceled) showError(res.error || 'Failed to export HTML report.');
  });

  el.exportWikiBtn.addEventListener('click', async () => {
    if (!currentReport) return;
    const res = await api.exportReport({ format: 'wiki-json', report: currentReport });
    if (res.ok) appendLog(`Exported Wiki JSON note: ${res.filePath}`);
    else if (!res.canceled) showError(res.error || 'Failed to export Wiki JSON note.');
  });

  el.exportJsonBtn.addEventListener('click', async () => {
    if (!currentReport) return;
    const res = await api.exportReport({ format: 'json', report: currentReport });
    if (res.ok) appendLog(`Exported JSON report: ${res.filePath}`);
    else if (!res.canceled) showError(res.error || 'Failed to export JSON report.');
  });

  el.openSettingsBtn.addEventListener('click', openSettings);
  el.aiConfigureBtn.addEventListener('click', openSettings);
  el.closeSettingsBtn.addEventListener('click', closeSettings);
  el.cancelSettingsBtn.addEventListener('click', closeSettings);
  el.settingsBackdrop.addEventListener('click', closeSettings);
  el.saveSettingsBtn.addEventListener('click', saveSettings);
  el.aiProviderSelect.addEventListener('change', updateAiEndpointVisibility);

  el.runAiBtn.addEventListener('click', async () => {
    if (!currentReport) return;
    el.runAiBtn.disabled = true;
    el.aiStatusText.textContent = 'Requesting AI recommendations…';
    el.aiOutput.classList.add('hidden');
    el.copyAiBtn.classList.add('hidden');

    const res = await api.requestAiRecommendations({ report: currentReport });
    el.runAiBtn.disabled = false;

    if (!res.ok) {
      el.aiStatusText.textContent = `Error: ${res.error}`;
      return;
    }

    el.aiStatusText.textContent = `Generated by ${res.result.provider} (${res.result.model})`;
    aiMarkdown = res.result.markdown;
    el.aiOutput.textContent = aiMarkdown;
    el.aiOutput.classList.remove('hidden');
    el.copyAiBtn.textContent = 'Copy';
    el.copyAiBtn.classList.remove('hidden');
  });

  el.copyAiBtn.addEventListener('click', async () => {
    const res = await api.copyText(aiMarkdown);
    el.copyAiBtn.textContent = res.ok ? 'Copied' : 'Copy failed';
    clearTimeout(copyLabelTimer);
    copyLabelTimer = setTimeout(() => {
      el.copyAiBtn.textContent = 'Copy';
    }, 2000);
  });

  // Live progress listener
  api.onProgress((data) => {
    if (data.message) {
      el.progressMessage.textContent = data.message;
      appendLog(data.message);
    }
    if (data.phase === 'site-files') el.progressBar.style.width = '18%';
    else if (data.phase === 'crawl' && data.maxPages) {
      const pct = Math.min(70, 20 + Math.round(((data.crawled || 0) / data.maxPages) * 50));
      el.progressBar.style.width = `${pct}%`;
    } else if (data.phase === 'links') el.progressBar.style.width = '75%';
    else if (data.phase === 'rules') el.progressBar.style.width = '82%';
    else if (data.phase === 'speed') el.progressBar.style.width = '90%';
    else if (data.phase === 'complete') el.progressBar.style.width = '100%';
  });

  // Initial load
  async function init() {
    updateModeControls();
    try {
      const info = await api.getInfo();
      currentSettings = info.settings;
      renderChromeBadge(info.chromePath);
      if (info.wayland) {
        el.waylandBadge.classList.remove('hidden');
      }
    } catch (err) {
      showError(`Initialisation error: ${err.message}`);
    }
  }

  init();
})();
