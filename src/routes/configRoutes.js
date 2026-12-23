const express = require('express');
const fs = require('fs');
const { APPS_SCRIPT_PATH, loadConfig, saveConfig } = require('../config/appConfig');
const { num } = require('../lib/formatters');
const { fetchAllSheetData, invalidateCache } = require('../services/erpDataService');

const router = express.Router();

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
  };
  saveConfig(updated);
  invalidateCache();
  res.json(updated);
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
