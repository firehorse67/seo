'use strict';

/**
 * Helpers for reading Lighthouse audits. Shared by the desktop app and the quick check Worker,
 * and compatible with both Lighthouse 12 (opportunity audits) and 13 (insight audits).
 */

function findNode(value) {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const node = findNode(entry);
      if (node) return node;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  if (value.type === 'node') return value;
  if (value.node && typeof value.node === 'object') return value.node;
  return findNode(value.items);
}

/**
 * Get the Largest Contentful Paint element. Lighthouse 13 reports it in lcp-breakdown-insight.
 */
function extractLcpElement(audits) {
  const node = findNode(audits['largest-contentful-paint-element']?.details?.items) ||
    findNode(audits['lcp-breakdown-insight']?.details?.items);
  if (!node) return null;
  return {
    selector: node.selector || '',
    snippet: (node.snippet || '').slice(0, 220),
    label: node.nodeLabel || ''
  };
}

/**
 * Get estimated savings for an audit. Insight audits have no overallSavings fields: they report
 * time in metricSavings and bytes in debugData.
 */
function getAuditSavings(audit) {
  const details = audit?.details || {};
  const { FCP = 0, LCP = 0, TBT = 0, INP = 0 } = audit?.metricSavings || {};
  return {
    savingsMs: Math.round(details.overallSavingsMs ?? Math.max(FCP, LCP, TBT, INP)),
    savingsBytes: Math.round(details.overallSavingsBytes ?? details.debugData?.wastedBytes ?? 0)
  };
}

module.exports = { extractLcpElement, getAuditSavings };
