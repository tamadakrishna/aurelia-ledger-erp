const express = require('express');
const { todayIso, num, nextSequentialId } = require('../lib/formatters');
const { runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const { fetchAllSheetData, invalidateCache } = require('../services/erpDataService');

const router = express.Router();

router.post('/inventory', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const nextRow = state.inventory.reduce((m, i) => Math.max(m, i.rowNumber), 1) + 1;
      const sku = (req.body.sku || nextSequentialId(state.inventory, 'sku', 'INV-', 1000)).trim().toUpperCase();
      if (state.inventory.some((i) => i.sku.toUpperCase() === sku)) {
        throw new Error(`SKU ${sku} already exists.`);
      }
      const name = String(req.body.name || '').trim();
      if (!name) throw new Error('Product name is required.');

      await batchWrite(state.config.spreadsheetId, [{
        op: 'write',
        range: `Inventory!A${nextRow}:J${nextRow}`,
        data: [[
          sku,
          name,
          String(req.body.category || 'General').trim(),
          num(req.body.unitPrice, 0),
          num(req.body.costPrice, 0),
          Math.max(0, Math.floor(num(req.body.stockQty, 0))),
          Math.max(0, Math.floor(num(req.body.reorderLevel, 5))),
          `=IF(F${nextRow}<=0,"Out of Stock",IF(F${nextRow}<=G${nextRow},"Low Stock","In Stock"))`,
          String(req.body.supplier || '').trim(),
          todayIso(),
        ]],
      }]);
      invalidateCache();
      return { sku, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/inventory/:sku', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const targetSku = String(req.params.sku).trim().toUpperCase();
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const item = state.inventory.find((i) => i.sku.toUpperCase() === targetSku);
      if (!item) throw new Error(`SKU ${targetSku} not found.`);
      const r = item.rowNumber;
      await batchWrite(state.config.spreadsheetId, [{
        op: 'write',
        range: `Inventory!A${r}:J${r}`,
        data: [[
          item.sku,
          String(req.body.name ?? item.name).trim(),
          String(req.body.category ?? item.category).trim(),
          num(req.body.unitPrice, item.unitPrice),
          num(req.body.costPrice, item.costPrice),
          Math.max(0, Math.floor(num(req.body.stockQty, item.stockQty))),
          Math.max(0, Math.floor(num(req.body.reorderLevel, item.reorderLevel))),
          `=IF(F${r}<=0,"Out of Stock",IF(F${r}<=G${r},"Low Stock","In Stock"))`,
          String(req.body.supplier ?? item.supplier).trim(),
          todayIso(),
        ]],
      }]);
      invalidateCache();
      return { sku: item.sku, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
