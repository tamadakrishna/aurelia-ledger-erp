const fs = require('fs');
const path = require('path');
const { parseSpreadsheetLink } = require('../lib/formatters');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

// In-memory override for read-only serverless filesystems (e.g. Vercel)
let runtimeOverride = null;

function applyEnvOverrides(base) {
  const cfg = { ...base };
  if (process.env.OPERATIONS_SPREADSHEET_ID) {
    const parsed = parseSpreadsheetLink(process.env.OPERATIONS_SPREADSHEET_ID);
    if (parsed) {
      cfg.spreadsheetId = parsed.id;
      cfg.spreadsheetUrl = parsed.url;
    }
  }
  if (process.env.OPERATIONS_SPREADSHEET_TITLE) cfg.spreadsheetTitle = process.env.OPERATIONS_SPREADSHEET_TITLE;
  if (process.env.AUTH_SPREADSHEET_ID) {
    const parsed = parseSpreadsheetLink(process.env.AUTH_SPREADSHEET_ID);
    if (parsed) {
      cfg.authSpreadsheetId = parsed.id;
      cfg.authSpreadsheetUrl = parsed.url;
    }
  }
  if (process.env.AUTH_SPREADSHEET_TITLE) cfg.authSpreadsheetTitle = process.env.AUTH_SPREADSHEET_TITLE;
  if (process.env.COMPANY_NAME) cfg.companyName = process.env.COMPANY_NAME;
  if (process.env.COMPANY_GSTIN) cfg.companyGstin = process.env.COMPANY_GSTIN;
  if (process.env.COMPANY_ADDRESS) cfg.companyAddress = process.env.COMPANY_ADDRESS;
  if (process.env.COMPANY_EMAIL) cfg.companyEmail = process.env.COMPANY_EMAIL;
  if (process.env.COMPANY_PHONE) cfg.companyPhone = process.env.COMPANY_PHONE;
  if (process.env.DEFAULT_TAX_RATE) cfg.defaultTaxRate = Number(process.env.DEFAULT_TAX_RATE) || cfg.defaultTaxRate;
  if (process.env.GOOGLE_FORM_URL) cfg.googleFormUrl = process.env.GOOGLE_FORM_URL;
  if (process.env.GOOGLE_FORM_EDIT_URL) cfg.googleFormEditUrl = process.env.GOOGLE_FORM_EDIT_URL;
  return cfg;
}

function loadConfig() {
  const fromDisk = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const merged = applyEnvOverrides(fromDisk);
  return runtimeOverride ? { ...merged, ...runtimeOverride } : merged;
}

function saveConfig(next) {
  runtimeOverride = { ...next };
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  } catch (err) {
    // Vercel / read-only filesystem: keep changes in memory and rely on client headers
    if (err.code !== 'EROFS' && err.code !== 'EACCES') {
      console.warn('Could not persist config.json:', err.message);
    }
  }
  return loadConfig();
}

// Resolve per-request config allowing customers to map custom spreadsheets via headers on stateless hosts
function resolveRequestConfig(req) {
  const cfg = loadConfig();
  const customOps = req?.headers?.['x-spreadsheet-id'];
  if (customOps) {
    const parsed = parseSpreadsheetLink(customOps);
    if (parsed) {
      cfg.spreadsheetId = parsed.id;
      cfg.spreadsheetUrl = parsed.url;
    }
  }
  const customAuth = req?.headers?.['x-auth-spreadsheet-id'];
  if (customAuth) {
    const parsed = parseSpreadsheetLink(customAuth);
    if (parsed) {
      cfg.authSpreadsheetId = parsed.id;
      cfg.authSpreadsheetUrl = parsed.url;
    }
  }
  return cfg;
}

module.exports = {
  ROOT_DIR,
  CONFIG_PATH,
  PUBLIC_DIR,
  loadConfig,
  saveConfig,
  resolveRequestConfig,
};
