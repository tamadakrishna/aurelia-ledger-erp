const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

// Serialize Google Sheets write operations to prevent row-index race conditions
let writeChain = Promise.resolve();
function runSerializedWrite(fn) {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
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

async function readRange(spreadsheetId, range) {
  const out = await runGsheets(['readonly', 'read', spreadsheetId, range, '--json']);
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

async function batchWrite(spreadsheetId, ops) {
  const tmpFile = path.join('/tmp', `gsheets_batch_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(ops), 'utf8');
    await runGsheets(['mutate', 'batch', spreadsheetId, '-f', tmpFile]);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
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

module.exports = {
  runSerializedWrite,
  runGsheets,
  readRange,
  batchWrite,
  parseReadAllJson,
};
