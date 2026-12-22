'use strict';

const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';

/**
 * Build a structured prompt summarising the failed SEO audit findings
 * so any local or remote LLM can return rewritten meta tags, alt text, and a developer fix checklist.
 */
function buildAdvisorPrompt(audit) {
  const startPage = audit.crawl?.pages?.[0] || {};
  const failedIssues = (audit.seo?.issues || []).slice(0, 25).map((i) => ({
    severity: i.severity,
    category: i.category,
    title: i.title,
    url: i.url,
    evidence: i.evidence
  }));

  const imagesMissingAlt = (audit.crawl?.pages || [])
    .flatMap((p) => (p.images || []).filter((img) => !img.hasAlt).map((img) => ({ page: p.url, src: img.src })))
    .slice(0, 15);

  const payload = {
    targetUrl: audit.targetUrl || audit.crawl?.startUrl,
    seoScore: audit.seo?.score,
    currentTitle: startPage.title || '',
    currentMetaDescription: startPage.metaDescription || '',
    h1: startPage.headings?.h1 || [],
    failedIssues,
    imagesMissingAlt
  };

  return [
    'You are a senior technical SEO engineer. Review the JSON audit results below and provide:',
    '1. Three improved `<title>` options (50-60 chars) and two `<meta name="description">` options (120-160 chars).',
    '2. Suggested `alt` text for any images missing alt attributes (based on filename/context, or note where manual review is needed).',
    '3. A concise, prioritised developer fix checklist grouped by Quick Wins, High Impact, and Ongoing Polish.',
    '',
    'Audit JSON:',
    JSON.stringify(payload, null, 2)
  ].join('\n');
}

/**
 * Request AI recommendations from either:
 *  - Gemini API (provider: 'gemini')
 *  - Any OpenAI-compatible API endpoint (provider: 'openai-compatible', e.g., Ollama, LM Studio, vLLM, OpenRouter)
 */
async function generateAiRecommendations(audit, settings = {}) {
  const {
    provider = 'gemini',
    endpoint = '',
    apiKey = '',
    model = ''
  } = settings;

  const prompt = buildAdvisorPrompt(audit);

  if (provider === 'gemini') {
    if (!apiKey) {
      throw new Error('Gemini API key is required. Configure it in AI Advisor settings.');
    }
    const chosenModel = model || DEFAULT_GEMINI_MODEL;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      })
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Gemini API error (${res.status}): ${text.slice(0, 300)}`);
    }

    const data = await res.json();
    const output = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') || '';
    return {
      provider,
      model: chosenModel,
      generatedAt: new Date().toISOString(),
      markdown: output || 'No recommendation text returned.'
    };
  }

  if (provider === 'openai-compatible') {
    const base = (endpoint || 'http://localhost:11434/v1').replace(/\/+$/, '');
    const url = `${base}/chat/completions`;
    const chosenModel = model || 'llama3.2';

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: chosenModel,
        messages: [
          { role: 'system', content: 'You are a concise, practical technical SEO engineer.' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.4
      })
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LLM endpoint error (${res.status}): ${text.slice(0, 300)}`);
    }

    const data = await res.json();
    const output = data?.choices?.[0]?.message?.content || '';
    return {
      provider,
      model: chosenModel,
      endpoint: base,
      generatedAt: new Date().toISOString(),
      markdown: output || 'No recommendation text returned.'
    };
  }

  throw new Error(`Unsupported AI provider: ${provider}`);
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  buildAdvisorPrompt,
  generateAiRecommendations
};
