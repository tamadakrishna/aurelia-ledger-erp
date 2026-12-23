const express = require('express');
const { resolveRequestConfig } = require('../config/appConfig');
const { todayIso, safeSheetText, nextSequentialId } = require('../lib/formatters');
const { isBackendConfigured, runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const { ensureOperationsSchema } = require('../services/sheetSchemaService');
const { fetchAllSheetData, invalidateCache } = require('../services/erpDataService');

const router = express.Router();

router.post('/customers', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const result = await runSerializedWrite(async () => {
      await ensureOperationsSchema(cfg.spreadsheetId);
      const state = await fetchAllSheetData(true, cfg);
      const fullName = String(req.body.fullName || '').trim();
      if (!fullName) throw new Error('Customer name is required.');
      const nextRow = state.customers.reduce((m, c) => Math.max(m, c.rowNumber), 1) + 1;
      const customerId = nextSequentialId(state.customers, 'customerId', 'CUS-', 200);

      await batchWrite(cfg.spreadsheetId, [{
        op: 'write',
        range: `Customers!A${nextRow}:K${nextRow}`,
        data: [[
          customerId,
          fullName,
          String(req.body.company || '').trim(),
          String(req.body.email || '').trim(),
          safeSheetText(req.body.phone),
          String(req.body.gstin || '').trim(),
          String(req.body.billingAddress || '').trim(),
          String(req.body.city || '').trim(),
          `=COUNTIF(Orders!$C$2:$C$500,A${nextRow})`,
          `=SUMIF(Orders!$C$2:$C$500,A${nextRow},Orders!$I$2:$I$500)`,
          todayIso(),
        ]],
      }]);
      invalidateCache(cfg.spreadsheetId);
      return { customerId, data: await fetchAllSheetData(true, cfg) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/customers/:id', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const targetId = String(req.params.id).trim().toUpperCase();
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true, cfg);
      const cust = state.customers.find((c) => c.customerId.toUpperCase() === targetId);
      if (!cust) throw new Error(`Customer ${targetId} not found.`);
      const r = cust.rowNumber;
      await batchWrite(cfg.spreadsheetId, [{
        op: 'write',
        range: `Customers!A${r}:K${r}`,
        data: [[
          cust.customerId,
          String(req.body.fullName ?? cust.fullName).trim(),
          String(req.body.company ?? cust.company).trim(),
          String(req.body.email ?? cust.email).trim(),
          safeSheetText(req.body.phone ?? cust.phone),
          String(req.body.gstin ?? cust.gstin).trim(),
          String(req.body.billingAddress ?? cust.billingAddress).trim(),
          String(req.body.city ?? cust.city).trim(),
          `=COUNTIF(Orders!$C$2:$C$500,A${r})`,
          `=SUMIF(Orders!$C$2:$C$500,A${r},Orders!$I$2:$I$500)`,
          cust.createdAt || todayIso(),
        ]],
      }]);
      invalidateCache(cfg.spreadsheetId);
      return { customerId: cust.customerId, data: await fetchAllSheetData(true, cfg) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
