'use strict';

(() => {
  let currentSeo = null;
  let selectedSeverity = 'All';

  const el = {
    form: document.getElementById('scanForm'),
    urlInput: document.getElementById('urlInput'),
    scanBtn: document.getElementById('scanBtn'),
    runSpeedToggle: document.getElementById('runSpeedToggle'),
    turnstileBox: document.getElementById('turnstileBox'),
    statusBar: document.getElementById('statusBar'),
    statusText: document.getElementById('statusText'),
    errorBanner: document.getElementById('errorBanner'),
    results: document.getElementById('results'),
    overallScore: document.getElementById('overallScore'),
    overallGrade: document.getElementById('overallGrade'),
    categoryCards: document.getElementById('categoryCards'),
    platformCard: document.getElementById('platformCard'),
    siteFiles: document.getElementById('siteFiles'),
    aiCrawlers: document.getElementById('aiCrawlers'),
    issuesCount: document.getElementById('issuesCount'),
    issuesList: document.getElementById('issuesList'),
    speedSection: document.getElementById('speedSection'),
    speedCards: document.getElementById('speedCards'),
    nextStepsCard: document.getElementById('nextStepsCard'),
    footerTimestamp: document.getElementById('footerTimestamp')
  };

  function esc(str) {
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

  function formatAuDateTime(input) {
    const d = input ? new Date(input) : new Date();
    const datePart = d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
    const timePart = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    return `${datePart}, ${timePart}`;
  }

  function setStatus(text, show = true) {
    el.statusText.textContent = text;
    el.statusBar.classList.toggle('hidden', !show);
  }

  function setError(msg) {
    el.errorBanner.textContent = msg || '';
    el.errorBanner.classList.toggle('hidden', !msg);
  }

  // -------------------------------------------------------------------------
  // Turnstile bot protection (only active when the Worker returns a site key)
  // -------------------------------------------------------------------------
  let settleTurnstile = null;

  function loadTurnstileScript() {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load the bot check. Please turn off any content blocker for this page and refresh.'));
      document.head.appendChild(script);
    });
  }

  async function initTurnstile() {
    const res = await fetch('/api/config');
    const { turnstileSiteKey } = await res.json();
    if (!turnstileSiteKey) return null;
    await loadTurnstileScript();
    const fail = () => settleTurnstile?.reject(new Error('The bot check did not complete. Please try again.'));
    return window.turnstile.render(el.turnstileBox, {
      sitekey: turnstileSiteKey,
      action: 'scan',
      theme: 'dark',
      execution: 'execute',
      appearance: 'interaction-only',
      callback: (token) => settleTurnstile?.resolve(token),
      'error-callback': fail,
      'timeout-callback': fail
    });
  }

  const turnstileReady = initTurnstile();
  turnstileReady.catch(() => {}); // Reported when the visitor runs a scan

  /** Get a fresh single-use token, or null when bot protection is off. */
  async function getTurnstileToken() {
    const widgetId = await turnstileReady;
    if (widgetId === null) return null;
    setStatus('Checking that you are not a bot…', true);
    return new Promise((resolve, reject) => {
      settleTurnstile = { resolve, reject };
      window.turnstile.reset(widgetId);
      window.turnstile.execute(widgetId);
    });
  }

  function renderIssues() {
    if (!currentSeo) return;
    el.issuesCount.textContent = String(currentSeo.counts.total);

    const filtered = currentSeo.issues.filter(
      (i) => selectedSeverity === 'All' || i.severity === selectedSeverity
    );

    if (!filtered.length) {
      el.issuesList.innerHTML = '<div class="muted small">No issues match this filter.</div>';
      return;
    }

    el.issuesList.innerHTML = filtered.map((i) => `
      <div class="issue-card sev-${esc(i.severity)}">
        <div class="issue-top">
          <span class="badge badge-${esc(i.severity.toLowerCase())}">${esc(i.severity)}</span>
          <strong>${esc(i.title)}</strong>
          <span class="muted small">· ${esc(i.category)}</span>
        </div>
        <div class="issue-grid">
          <div><div class="card-label">Why It Matters</div>${esc(i.whyItMatters)}</div>
          <div><div class="card-label">How to Fix</div>${esc(i.recommendation)}</div>
        </div>
        ${i.evidence ? `<div class="evidence">${esc(i.evidence)}</div>` : ''}
      </div>
    `).join('');
  }

  function renderSeo(data) {
    const { seo, crawl, platform, completedAt } = data;
    currentSeo = seo;
    el.footerTimestamp.textContent = formatAuDateTime(completedAt);

    el.overallScore.textContent = seo.score;
    el.overallScore.style.borderColor = scoreColor(seo.score);
    el.overallScore.style.color = scoreColor(seo.score);
    el.overallGrade.textContent = `Grade ${seo.grade} · ${seo.counts.total} issue(s)`;

    el.categoryCards.innerHTML = Object.values(seo.categories).map((c) => `
      <div class="card">
        <div class="card-label">${esc(c.name)} (${c.weight}%)</div>
        <div class="cat-score" style="color:${scoreColor(c.score)}">${c.score}</div>
        <div class="muted small">${c.passed} passed · ${c.critical} crit · ${c.warning} warn · ${c.info} info</div>
      </div>
    `).join('');

    if (platform) {
      el.platformCard.innerHTML = `
        <div class="card-label">Site Architecture · Detected: ${esc(platform.name)}</div>
        <p style="margin:0 0 6px;">${esc(platform.intro)}</p>
        ${platform.platformLimits?.length ? `<ul>${platform.platformLimits.map((l) => `<li class="muted small">${esc(l)}</li>`).join('')}</ul>` : ''}
      `;
      el.platformCard.classList.remove('hidden');

      el.nextStepsCard.innerHTML = `
        <h3>Practical Next Steps (${esc(platform.name)})</h3>
        <ul>${platform.howToFix.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
        <p class="muted small" style="margin:10px 0 0;"><strong>Summary:</strong> ${esc(platform.conclusion)}</p>
      `;
      el.nextStepsCard.classList.remove('hidden');
    }

    const sf = crawl.siteFiles;
    el.siteFiles.innerHTML = `
      <div class="kv-row"><strong>robots.txt</strong><span class="badge ${sf.robots.exists ? 'badge-good' : 'badge-warning'}">${sf.robots.exists ? `Found (${sf.robots.status})` : `Missing (${sf.robots.status || 'ERR'})`}</span></div>
      <div class="kv-row"><strong>sitemap.xml</strong><span class="badge ${sf.sitemap.exists ? 'badge-good' : 'badge-warning'}">${sf.sitemap.exists ? `Found (${sf.sitemap.urlCount} URLs)` : `Missing (${sf.sitemap.status || 'ERR'})`}</span></div>
      <div class="kv-row"><strong>llms.txt</strong><span class="badge ${sf.llmsTxt.exists ? 'badge-good' : 'badge-info'}">${sf.llmsTxt.exists ? `Found (${sf.llmsTxt.length} chars)` : 'Not found'}</span></div>
    `;

    const rules = Object.entries(sf.robots.aiCrawlerRules || {});
    el.aiCrawlers.innerHTML = rules.map(([bot, info]) => {
      const blocked = info.status === 'disallowed' || info.status === 'disallowed-by-wildcard';
      const allowed = info.status === 'allowed';
      const cls = blocked ? 'badge-critical' : allowed ? 'badge-good' : 'badge-info';
      const label = blocked ? 'Blocked' : allowed ? 'Allowed' : info.status === 'partial' ? 'Partial' : 'Unspecified';
      return `<div class="bot-chip"><span>${esc(bot)}</span><span class="badge ${cls}">${label}</span></div>`;
    }).join('');

    renderIssues();
    el.results.classList.remove('hidden');
  }

  function renderSpeedCard(profile, res) {
    const id = `speed-${profile}`;
    let card = document.getElementById(id);
    if (!card) {
      card = document.createElement('div');
      card.id = id;
      card.className = 'card speed-card';
      el.speedCards.appendChild(card);
    }

    if (!res.ok) {
      card.innerHTML = `<h3>Lighthouse — ${esc(profile.toUpperCase())}</h3><div class="muted small">Unavailable: ${esc(res.error)}</div>`;
      return;
    }

    const d = res.result;
    const cs = d.categoryScores;
    const vitals = Object.values(d.coreWebVitals).map((v) => `
      <div class="cwv-card rating-${esc(v.rating)}">
        <div class="card-label">${esc(v.shortLabel)}</div>
        <div class="cwv-val">${esc(v.displayValue)}</div>
        <div class="muted small">${esc(v.label)}</div>
      </div>
    `).join('');

    const lcpBox = d.lcpElement
      ? `<div class="diag-box"><div class="card-label">LCP Element</div><div class="evidence" style="margin-top:0;">${esc(d.lcpElement.snippet || d.lcpElement.selector || d.lcpElement.label)}</div></div>`
      : '';
    const clsBox = d.clsCulprits?.length
      ? `<div class="diag-box"><div class="card-label">Layout Shift (CLS) Culprits</div><ul class="culprit-list">${d.clsCulprits.map((c) => `<li><code>${esc(c.snippet || c.selector || 'element')}</code>${c.score !== null ? ` <span class="muted">(shift ${c.score})</span>` : ''}</li>`).join('')}</ul></div>`
      : '';

    const opps = (d.opportunities || []).map((o) => {
      const items = (o.items || []).map((it) => {
        const target = it.url || it.node;
        const stats = [it.wastedMs ? `${it.wastedMs} ms` : '', it.wastedBytes ? `-${formatBytes(it.wastedBytes)}` : ''].filter(Boolean).join(', ');
        return `<li><code>${esc(target)}</code>${stats ? ` <span class="muted">(${esc(stats)})</span>` : ''}</li>`;
      }).join('');
      return `
        <tr>
          <td><strong>${esc(o.title)}</strong>${items ? `<ul class="culprit-list">${items}</ul>` : ''}</td>
          <td class="muted">${esc(o.displayValue)}</td>
          <td>${o.savingsMs ? `${o.savingsMs} ms` : ''}${o.savingsMs && o.savingsBytes ? ' · ' : ''}${o.savingsBytes ? formatBytes(o.savingsBytes) : ''}</td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="3" class="muted">No significant opportunities flagged.</td></tr>';

    card.innerHTML = `
      <div class="section-header">
        <h3>Lighthouse — ${esc(profile.toUpperCase())}${d.fieldOverall ? ` <span class="badge badge-info">Real-world CrUX: ${esc(d.fieldOverall)}</span>` : ''}</h3>
        <span class="muted small">v${esc(d.lighthouseVersion)}</span>
      </div>
      <div class="lh-gauges">
        <div class="lh-gauge"><div class="card-label">Performance</div><div class="lh-score" style="color:${scoreColor(cs.performance)}">${cs.performance ?? '—'}</div></div>
        <div class="lh-gauge"><div class="card-label">Accessibility</div><div class="lh-score" style="color:${scoreColor(cs.accessibility)}">${cs.accessibility ?? '—'}</div></div>
        <div class="lh-gauge"><div class="card-label">Best Practices</div><div class="lh-score" style="color:${scoreColor(cs.bestPractices)}">${cs.bestPractices ?? '—'}</div></div>
        <div class="lh-gauge"><div class="card-label">SEO</div><div class="lh-score" style="color:${scoreColor(cs.seo)}">${cs.seo ?? '—'}</div></div>
      </div>
      <div class="cwv-grid">${vitals}</div>
      ${lcpBox || clsBox ? `<div class="diag-grid">${lcpBox}${clsBox}</div>` : ''}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Opportunity &amp; Offending Files</th><th>Impact</th><th>Est. Savings</th></tr></thead>
          <tbody>${opps}</tbody>
        </table>
      </div>
    `;
  }

  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      selectedSeverity = btn.dataset.sev;
      renderIssues();
    });
  });

  el.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const url = el.urlInput.value.trim();
    if (!url) return;

    setError('');
    el.scanBtn.disabled = true;
    el.speedCards.innerHTML = '';
    el.speedSection.classList.add('hidden');
    setStatus('Running SEO quick scan…', true);

    try {
      const turnstileToken = await getTurnstileToken();
      setStatus('Running SEO quick scan…', true);
      const seoRes = await fetch('/api/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, turnstileToken })
      });
      const seoData = await seoRes.json();
      if (!seoData.ok) {
        setError(seoData.error || 'SEO scan failed.');
        setStatus('', false);
        el.scanBtn.disabled = false;
        return;
      }

      renderSeo(seoData);

      if (el.runSpeedToggle.checked) {
        el.speedSection.classList.remove('hidden');
        setStatus('SEO complete! Running Mobile & Desktop Lighthouse via PageSpeed Insights…', true);

        const profiles = ['mobile', 'desktop'];
        await Promise.all(profiles.map(async (profile) => {
          const placeholder = document.createElement('div');
          placeholder.id = `speed-${profile}`;
          placeholder.className = 'card speed-card';
          placeholder.innerHTML = `<h3>Lighthouse — ${profile.toUpperCase()}</h3><div class="muted small">Loading PageSpeed Insights (usually 15–30 seconds)…</div>`;
          el.speedCards.appendChild(placeholder);

          try {
            const spRes = await fetch('/api/speed', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: seoData.targetUrl, profile, speedPass: seoData.speedPass })
            });
            const spData = await spRes.json();
            renderSpeedCard(profile, spData);
          } catch (err) {
            renderSpeedCard(profile, { ok: false, error: err.message });
          }
        }));
      }

      setStatus('', false);
    } catch (err) {
      setError(err.message || 'Network error while running scan.');
      setStatus('', false);
    } finally {
      el.scanBtn.disabled = false;
    }
  });

  el.footerTimestamp.textContent = formatAuDateTime(new Date());
})();
