'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { BrowserWindow } = require('electron');
const { generateHtmlReport } = require('./reporter');

// Applied to the PDF only, so the exported HTML report is unchanged.
// Long tables flow across pages instead of being pushed whole onto the next one.
const PDF_CSS = `
  :root { color-scheme: light; }
  html, body { background: #fff; }
  body { padding: 0; font-size: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .container { max-width: none; }
  header { border-bottom-color: #cbd5e1; }
  table { break-inside: auto; page-break-inside: auto; overflow: visible; border-radius: 0; font-size: 11px; }
  th, td { border-bottom-color: #cbd5e1; overflow-wrap: anywhere; }
  th { overflow-wrap: normal; }
  .grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .card-label, h3 { color: #475569; }
  .badge { white-space: nowrap; }
  li, .culprit-list li { break-inside: avoid; word-break: normal; }
  /* The issues table is the only one with four columns: give its URL lists the most room */
  table:has(th:nth-child(4):last-child) { table-layout: fixed; }
  table:has(th:nth-child(4):last-child) tr { break-inside: auto; page-break-inside: auto; }
  th:nth-child(1):nth-last-child(4) { width: 11%; }
  th:nth-child(2):nth-last-child(3) { width: 45%; }
`;

const PDF_OPTIONS = {
  pageSize: 'A4',
  printBackground: true,
  margins: { top: 0.5, bottom: 0.65, left: 0.5, right: 0.5 },
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate:
    '<div style="width:100%;font-family:sans-serif;font-size:8px;color:#475569;text-align:center;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>'
};

/** The report HTML with the PDF styles added last, so they win over its own print styles. */
function buildPdfHtml(audit) {
  return generateHtmlReport(audit).replace('</head>', () => `<style>@media print {${PDF_CSS}}</style>\n</head>`);
}

/**
 * Render the audit report in a hidden window and return it as a PDF buffer.
 * The HTML goes through a private temp file because data: URLs are capped at 2 MB.
 */
async function generatePdfReport(audit) {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'seo-report-'));
  let pdfWindow = null;
  try {
    const htmlPath = path.join(tempDir, 'report.html');
    await fs.promises.writeFile(htmlPath, buildPdfHtml(audit), { encoding: 'utf8', mode: 0o600 });

    pdfWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false
      }
    });
    await pdfWindow.loadURL(pathToFileURL(htmlPath).href);
    return await pdfWindow.webContents.printToPDF(PDF_OPTIONS);
  } finally {
    if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.destroy();
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

module.exports = { generatePdfReport };
