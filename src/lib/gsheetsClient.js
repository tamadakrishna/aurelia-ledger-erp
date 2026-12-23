const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sheetsApi = require('./sheetsApi');

const execFileAsync = promisify(execFile);

// Serialize Google Sheets write operations to prevent row-index race conditions
let writeChain = Promise.resolve();
function runSerializedWrite(fn) {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
}

function getBackendMode() {
  if (sheetsApi.isSheetsApiConfigured()) return 'sheets-api';
  if (!process.env.VERCEL) return 'gsheets-cli';
  return 'unconfigured';
}

function isBackendConfigured() {
  return getBackendMode() !== 'unconfigured';
}

async function runGsheets(args) {
  try {
    const { stdout } = await execFileAsync('gsheets', args, {
      maxBuffer: 15 * 1024 * 1024,
      timeout: 30000,
    });
    return stdout;
  } catch (err) {
    const msg = (err.stderr || err.stdout || err.message || 'gsheets command failed').trim();
    throw new Error(`Google Sheets Error: ${msg}`);
  }
}

function parseReadAllJson(out) {
  const sheets = {};
  const parts = String(out || '').split(/^---\s*(.+?)\s*---\s*$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const title = parts[i].trim();
    const raw = (parts[i + 1] || '').trim();
    try {
      sheets[title] = raw ? JSON.parse(raw) : [];
    } catch {
      sheets[title] = [];
    }
  }
  return sheets;
}

async function getSpreadsheetInfo(spreadsheetId) {
  if (getBackendMode() === 'sheets-api') {
    return sheetsApi.getSpreadsheetInfo(spreadsheetId);
  }
  const raw = await runGsheets(['readonly', 'info', spreadsheetId, '--json']);
  return JSON.parse(raw || '{}');
}

async function readRange(spreadsheetId, range) {
  if (getBackendMode() === 'sheets-api') {
    return sheetsApi.readRange(spreadsheetId, range);
  }
  const out = await runGsheets(['readonly', 'read', spreadsheetId, range, '--json']);
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

async function readAllTabs(spreadsheetId, tabNames = ['Inventory', 'Customers', 'Orders', 'Invoices', 'Form_Responses']) {
  if (getBackendMode() === 'sheets-api') {
    return sheetsApi.readAllRanges(spreadsheetId, tabNames);
  }
  const out = await runGsheets(['readonly', 'read-all', spreadsheetId, '--json']);
  return parseReadAllJson(out);
}

async function batchWrite(spreadsheetId, ops) {
  if (!ops || !ops.length) return;
  if (getBackendMode() === 'sheets-api') {
    return sheetsApi.batchWrite(spreadsheetId, ops);
  }
  const tmpFile = path.join('/tmp', `gsheets_batch_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(ops), 'utf8');
    await runGsheets(['mutate', 'batch', spreadsheetId, '-f', tmpFile]);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

async function clearRange(spreadsheetId, range) {
  if (getBackendMode() === 'sheets-api') {
    return sheetsApi.clearRange(spreadsheetId, range);
  }
  await runGsheets(['mutate', 'clear', spreadsheetId, range]);
}

async function ensureSheetsExist(spreadsheetId, tabHeadersMap) {
  const info = await getSpreadsheetInfo(spreadsheetId);
  const existing = new Set((info.sheets || []).map((s) => s.properties?.title).filter(Boolean));
  const missing = Object.keys(tabHeadersMap).filter((t) => !existing.has(t));

  if (missing.length > 0) {
    if (getBackendMode() === 'sheets-api') {
      await sheetsApi.addSheets(spreadsheetId, missing);
    } else {
      for (const title of missing) {
        await runGsheets(['mutate', 'add-sheet', spreadsheetId, '--title', title]);
      }
    }
    const headerOps = missing.map((title) => ({
      op: 'write',
      range: `${title}!A1`,
      data: [tabHeadersMap[title]],
    }));
    await batchWrite(spreadsheetId, headerOps);
  }

  return {
    spreadsheetId,
    title: info.properties?.title || 'Google Spreadsheet',
    createdTabs: missing,
    allTabs: Array.from(new Set([...existing, ...missing])),
  };
}

module.exports = {
  getBackendMode,
  isBackendConfigured,
  runSerializedWrite,
  runGsheets,
  getSpreadsheetInfo,
  readRange,
  readAllTabs,
  batchWrite,
  clearRange,
  ensureSheetsExist,
  parseReadAllJson,
};
