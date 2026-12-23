const express = require('express');
const { todayIso, safeSheetText, nextSequentialId } = require('../lib/formatters');
const { runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const { fetchAllSheetData, invalidateCache } = require('../services/erpDataService');

const router = express.Router();

router.post('/customers', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const fullName = String(req.body.fullName || '').trim();
      if (!fullName) throw new Error('Customer name is required.');
      const nextRow = state.customers.reduce((m, c) => Math.max(m, c.rowNumber), 1) + 1;
      const customerId = nextSequentialId(state.customers, 'customerId', 'CUS-', 200);

      await batchWrite(state.config.spreadsheetId, [{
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
      invalidateCache();
      return { customerId, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/customers/:id', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const targetId = String(req.params.id).trim().toUpperCase();
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const cust = state.customers.find((c) => c.customerId.toUpperCase() === targetId);
      if (!cust) throw new Error(`Customer ${targetId} not found.`);
      const r = cust.rowNumber;
      await batchWrite(state.config.spreadsheetId, [{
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
      invalidateCache();
      return { customerId: cust.customerId, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
