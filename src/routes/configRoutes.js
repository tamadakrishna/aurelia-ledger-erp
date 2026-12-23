const express = require('express');
const fs = require('fs');
const { APPS_SCRIPT_PATH, loadConfig, saveConfig } = require('../config/appConfig');
const { num, parseSpreadsheetLink } = require('../lib/formatters');
const { runGsheets } = require('../lib/gsheetsClient');
const { fetchAllSheetData, invalidateCache } = require('../services/erpDataService');

const router = express.Router();

const EXPECTED_TABS = {
  operations: ['Inventory', 'Customers', 'Orders', 'Invoices', 'Form_Responses', 'Dashboard_Summary'],
  auth: ['Users', 'Login_Audit'],
};

router.get('/health', (req, res) => {
  res.json({ ok: true, spreadsheetId: loadConfig().spreadsheetId });
});

router.get('/config', (req, res) => {
  res.json(loadConfig());
});

router.put('/config', (req, res) => {
  const current = loadConfig();
  const updated = {
    ...current,
    companyName: String(req.body.companyName ?? current.companyName).trim(),
    companyGstin: String(req.body.companyGstin ?? current.companyGstin).trim(),
    companyAddress: String(req.body.companyAddress ?? current.companyAddress).trim(),
    companyEmail: String(req.body.companyEmail ?? current.companyEmail).trim(),
    companyPhone: String(req.body.companyPhone ?? current.companyPhone).trim(),
    defaultTaxRate: num(req.body.defaultTaxRate, current.defaultTaxRate),
    googleFormUrl: String(req.body.googleFormUrl ?? current.googleFormUrl).trim(),
    googleFormEditUrl: String(req.body.googleFormEditUrl ?? current.googleFormEditUrl).trim(),
    authWebAppUrl: String(req.body.authWebAppUrl ?? current.authWebAppUrl ?? '').trim(),
    erpWebAppUrl: String(req.body.erpWebAppUrl ?? current.erpWebAppUrl ?? '').trim(),
  };

  const sheetInput = req.body.spreadsheetUrl ?? req.body.spreadsheetId;
  if (sheetInput !== undefined && String(sheetInput).trim() !== '') {
    const parsed = parseSpreadsheetLink(sheetInput);
    if (!parsed) {
      return res.status(400).json({
        error: 'Invalid Operations Google Spreadsheet link or ID. Paste a URL like https://docs.google.com/spreadsheets/d/.../edit',
      });
    }
    updated.spreadsheetId = parsed.id;
    updated.spreadsheetUrl = parsed.url;
  }
  if (req.body.spreadsheetTitle !== undefined && String(req.body.spreadsheetTitle).trim() !== '') {
    updated.spreadsheetTitle = String(req.body.spreadsheetTitle).trim();
  }

  const authSheetInput = req.body.authSpreadsheetUrl ?? req.body.authSpreadsheetId;
  if (authSheetInput !== undefined && String(authSheetInput).trim() !== '') {
    const parsedAuth = parseSpreadsheetLink(authSheetInput);
    if (!parsedAuth) {
      return res.status(400).json({
        error: 'Invalid Login & Access Google Spreadsheet link or ID. Paste a URL like https://docs.google.com/spreadsheets/d/.../edit',
      });
    }
    updated.authSpreadsheetId = parsedAuth.id;
    updated.authSpreadsheetUrl = parsedAuth.url;
  }
  if (req.body.authSpreadsheetTitle !== undefined && String(req.body.authSpreadsheetTitle).trim() !== '') {
    updated.authSpreadsheetTitle = String(req.body.authSpreadsheetTitle).trim();
  }

  saveConfig(updated);
  invalidateCache();
  res.json(updated);
});

router.post('/config/test-spreadsheet', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  const type = req.body.type === 'auth' ? 'auth' : 'operations';
  const parsed = parseSpreadsheetLink(req.body.link || req.body.spreadsheetUrl || req.body.spreadsheetId);
  if (!parsed) {
    return res.status(400).json({
      error: 'Invalid Google Spreadsheet link or ID. Expected https://docs.google.com/spreadsheets/d/<ID>/edit',
    });
  }
  try {
    const raw = await runGsheets(['readonly', 'info', parsed.id, '--json']);
    const info = JSON.parse(raw || '{}');
    const title = info.properties?.title || 'Google Spreadsheet';
    const url = info.spreadsheetUrl || parsed.url;
    const tabs = (Array.isArray(info.sheets) ? info.sheets : [])
      .map((s) => s.properties?.title)
      .filter(Boolean);
    const expected = EXPECTED_TABS[type];
    const missingTabs = expected.filter((t) => !tabs.includes(t));
    res.json({
      ok: true,
      type,
      spreadsheetId: parsed.id,
      spreadsheetUrl: url,
      title,
      tabs,
      expectedTabs: expected,
      missingTabs,
    });
  } catch (err) {
    res.status(400).json({
      error: `Could not access spreadsheet ${parsed.id}. Ensure it is shared with your connected Google account. (${err.message})`,
    });
  }
});

router.get('/data', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const force = req.query.refresh === '1';
    const data = await fetchAllSheetData(force);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/sync', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const data = await fetchAllSheetData(true);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function serveAppsScript(req, res) {
  const cfg = loadConfig();
  let code = fs.readFileSync(APPS_SCRIPT_PATH, 'utf8');
  code = code.replace(
    /const SPREADSHEET_ID = '[^']*';/,
    `const SPREADSHEET_ID = '${cfg.spreadsheetId}';`
  );
  code = code.replace(
    /const DEFAULT_TAX_RATE = \d+;/,
    `const DEFAULT_TAX_RATE = ${num(cfg.defaultTaxRate, 18)};`
  );
  res.json({ spreadsheetId: cfg.spreadsheetId, code });
}

router.get('/form-automation', serveAppsScript);
router.get('/apps-script', serveAppsScript);

module.exports = router;
