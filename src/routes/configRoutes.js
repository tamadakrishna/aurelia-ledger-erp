const express = require('express');
const { loadConfig, saveConfig, resolveRequestConfig } = require('../config/appConfig');
const { num, parseSpreadsheetLink } = require('../lib/formatters');
const { getBackendMode, isBackendConfigured, getSpreadsheetInfo } = require('../lib/gsheetsClient');
const { OPERATIONS_HEADERS, AUTH_HEADERS, ensureOperationsSchema, ensureAuthSchema } = require('../services/sheetSchemaService');
const { fetchAllSheetData, invalidateCache } = require('../services/erpDataService');

const router = express.Router();

const EXPECTED_TABS = {
  operations: Object.keys(OPERATIONS_HEADERS),
  auth: Object.keys(AUTH_HEADERS),
};

router.get('/health', (req, res) => {
  const cfg = resolveRequestConfig(req);
  const mode = getBackendMode();
  res.json({
    ok: true,
    mode,
    backendConfigured: mode !== 'unconfigured',
    spreadsheetId: cfg.spreadsheetId,
    authSpreadsheetId: cfg.authSpreadsheetId,
  });
});

router.get('/config', (req, res) => {
  const cfg = resolveRequestConfig(req);
  const mode = getBackendMode();
  res.json({
    ...cfg,
    backendMode: mode,
    backendConfigured: mode !== 'unconfigured',
  });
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

  const saved = saveConfig(updated);
  invalidateCache();
  const mode = getBackendMode();
  res.json({
    ...saved,
    backendMode: mode,
    backendConfigured: mode !== 'unconfigured',
  });
});

router.post('/config/test-spreadsheet', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({
      error: 'Google Sheets backend credentials are not configured on this server.',
      mode: 'unconfigured',
    });
  }
  const type = req.body.type === 'auth' ? 'auth' : 'operations';
  const parsed = parseSpreadsheetLink(req.body.link || req.body.spreadsheetUrl || req.body.spreadsheetId);
  if (!parsed) {
    return res.status(400).json({
      error: 'Invalid Google Spreadsheet link or ID. Expected https://docs.google.com/spreadsheets/d/<ID>/edit',
    });
  }
  try {
    const info = await getSpreadsheetInfo(parsed.id);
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
      backendMode: getBackendMode(),
      spreadsheetId: parsed.id,
      spreadsheetUrl: url,
      title,
      tabs,
      expectedTabs: expected,
      missingTabs,
    });
  } catch (err) {
    res.status(400).json({
      error: `Could not access spreadsheet ${parsed.id}. Share it as Editor with your Google Service Account email or connected account. (${err.message})`,
    });
  }
});

router.post('/config/init-spreadsheet', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({
      error: 'Google Sheets backend credentials are not configured on this server.',
      mode: 'unconfigured',
    });
  }
  const type = req.body.type === 'auth' ? 'auth' : 'operations';
  const cfg = resolveRequestConfig(req);
  const rawLink = req.body.link || req.body.spreadsheetUrl || req.body.spreadsheetId
    || (type === 'auth' ? cfg.authSpreadsheetId : cfg.spreadsheetId);
  const parsed = parseSpreadsheetLink(rawLink);
  if (!parsed) {
    return res.status(400).json({ error: 'Invalid Google Spreadsheet link or ID.' });
  }
  try {
    const result = type === 'auth'
      ? await ensureAuthSchema(parsed.id)
      : await ensureOperationsSchema(parsed.id);
    invalidateCache(parsed.id);
    res.json({ ok: true, type, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/data', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({
      error: 'Google Sheets backend credentials are not configured. Set GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_PRIVATE_KEY.',
      mode: 'unconfigured',
    });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const force = req.query.refresh === '1';
    const data = await fetchAllSheetData(force, cfg);
    res.json({
      ...data,
      backendMode: getBackendMode(),
      backendConfigured: true,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/sync', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({
      error: 'Google Sheets backend credentials are not configured.',
      mode: 'unconfigured',
    });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const data = await fetchAllSheetData(true, cfg);
    res.json({
      ...data,
      backendMode: getBackendMode(),
      backendConfigured: true,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
