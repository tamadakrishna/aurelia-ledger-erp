const express = require('express');
const { nowTimestamp, safeSheetText, nextSequentialId, parseCsvLine } = require('../lib/formatters');
const { runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const { fetchAllSheetData, invalidateCache, createOrderRecord } = require('../services/erpDataService');

const router = express.Router();

// GOOGLE FORMS: SUBMIT INTAKE FORM DIRECTLY TO FORM_RESPONSES
router.post('/forms/submit', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const customerName = String(req.body.customerName || '').trim();
      const email = String(req.body.email || '').trim();
      const productSkuRaw = String(req.body.productSku || '').trim();
      const quantity = Math.max(1, parseInt(req.body.quantity || 1, 10));
      if (!customerName || !email || !productSkuRaw) {
        throw new Error('Customer name, email, and product are required.');
      }

      const nextRow = state.formResponses.reduce((m, f) => Math.max(m, f.rowNumber), 1) + 1;
      const responseId = nextSequentialId(state.formResponses, 'responseId', 'FRM-', 9000);
      const invItem = state.inventory.find((i) => i.sku.toUpperCase() === productSkuRaw.split(' - ')[0].trim().toUpperCase());
      const productDisplay = invItem ? `${invItem.sku} - ${invItem.name}` : productSkuRaw;

      const ops = [{
        op: 'write',
        range: `Form_Responses!A${nextRow}:N${nextRow}`,
        data: [[
          nowTimestamp(),
          responseId,
          customerName,
          String(req.body.company || '').trim(),
          email,
          safeSheetText(req.body.phone),
          String(req.body.billingAddress || '').trim(),
          String(req.body.city || '').trim(),
          String(req.body.gstin || '').trim(),
          productDisplay,
          quantity,
          String(req.body.paymentMethod || 'Net-15 Invoice').trim(),
          String(req.body.notes || '').trim(),
          'Pending',
        ]],
      }];

      await batchWrite(state.config.spreadsheetId, ops);

      let syncedOrder = null;
      if (req.body.autoSync !== false) {
        const refreshed = await fetchAllSheetData(true);
        const created = await createOrderRecord(refreshed, {
          customerName,
          customerEmail: email,
          company: req.body.company,
          phone: req.body.phone,
          gstin: req.body.gstin,
          billingAddress: req.body.billingAddress,
          city: req.body.city,
          items: [{ sku: productDisplay, quantity }],
          source: 'Google Form',
          formResponseId: responseId,
          notes: `${req.body.paymentMethod || 'Net-15 Invoice'}${req.body.notes ? ' — ' + req.body.notes : ''}`,
        });
        created.ops.push({
          op: 'write',
          range: `Form_Responses!N${nextRow}`,
          data: [[`Synced (${created.orderId})`]],
        });
        await batchWrite(refreshed.config.spreadsheetId, created.ops);
        syncedOrder = { orderId: created.orderId, invoiceId: created.invoiceId };
      }

      invalidateCache();
      return { responseId, syncedOrder, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GOOGLE FORMS: SYNC ALL PENDING FORM RESPONSES INTO CUSTOMERS, ORDERS, INVENTORY & INVOICES
router.post('/forms/sync', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const pending = state.formResponses.filter((f) => f.syncStatus.toLowerCase() === 'pending');
      if (pending.length === 0) {
        return { syncedCount: 0, results: [], data: state };
      }

      const allOps = [];
      const results = [];
      const errors = [];

      for (const row of pending) {
        try {
          const created = await createOrderRecord(state, {
            customerName: row.customerName,
            customerEmail: row.email,
            company: row.company,
            phone: row.phone,
            gstin: row.gstin,
            billingAddress: row.billingAddress,
            city: row.city,
            items: [{ sku: row.productSkuRaw, quantity: row.quantity }],
            source: 'Google Form',
            formResponseId: row.responseId,
            notes: `${row.paymentMethod}${row.notes ? ' — ' + row.notes : ''}`,
          });
          allOps.push(...created.ops);
          allOps.push({
            op: 'write',
            range: `Form_Responses!N${row.rowNumber}`,
            data: [[`Synced (${created.orderId})`]],
          });
          results.push({
            responseId: row.responseId,
            orderId: created.orderId,
            invoiceId: created.invoiceId,
            customerName: row.customerName,
          });
        } catch (err) {
          errors.push({ responseId: row.responseId, error: err.message });
        }
      }

      if (allOps.length > 0) {
        await batchWrite(state.config.spreadsheetId, allOps);
      }
      invalidateCache();
      return { syncedCount: results.length, results, errors, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GOOGLE FORMS: IMPORT CSV EXPORT
router.post('/forms/import-csv', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const csvText = String(req.body.csv || '').trim();
    if (!csvText) throw new Error('CSV content is empty.');

    const lines = csvText.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error('Provide a header row plus at least one form response row.');

    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      const findCol = (keywords) => headers.findIndex((h) => keywords.some((k) => h.includes(k)));

      const iTs = findCol(['timestamp', 'date']);
      const iName = findCol(['name']);
      const iComp = findCol(['company', 'org']);
      const iEmail = findCol(['email']);
      const iPhone = findCol(['phone', 'mobile']);
      const iAddr = findCol(['address']);
      const iCity = findCol(['city']);
      const iGstin = findCol(['gst']);
      const iProd = findCol(['product', 'sku', 'item']);
      const iQty = findCol(['qty', 'quantity']);
      const iPay = findCol(['payment']);
      const iNotes = findCol(['note', 'instruction', 'comment']);

      let nextRow = state.formResponses.reduce((m, f) => Math.max(m, f.rowNumber), 1) + 1;
      let nextSeq = state.formResponses.reduce((m, f) => {
        const match = String(f.responseId).match(/(\d+)$/);
        return Math.max(m, match ? parseInt(match[1], 10) : 9000);
      }, 9000);

      const ops = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const name = iName >= 0 ? cols[iName] : cols[1];
        const product = iProd >= 0 ? cols[iProd] : cols[8];
        if (!name || !product) continue;
        nextSeq++;
        const respId = `FRM-${nextSeq}`;
        ops.push({
          op: 'write',
          range: `Form_Responses!A${nextRow}:N${nextRow}`,
          data: [[
            (iTs >= 0 && cols[iTs]) || nowTimestamp(),
            respId,
            name,
            iComp >= 0 ? cols[iComp] || '' : '',
            iEmail >= 0 ? cols[iEmail] || '' : '',
            iPhone >= 0 ? safeSheetText(cols[iPhone] || '') : '',
            iAddr >= 0 ? cols[iAddr] || '' : '',
            iCity >= 0 ? cols[iCity] || '' : '',
            iGstin >= 0 ? cols[iGstin] || '' : '',
            product,
            Math.max(1, parseInt((iQty >= 0 ? cols[iQty] : '1') || '1', 10)),
            iPay >= 0 ? cols[iPay] || 'Net-15 Invoice' : 'Net-15 Invoice',
            iNotes >= 0 ? cols[iNotes] || '' : '',
            'Pending',
          ]],
        });
        nextRow++;
      }

      if (ops.length === 0) throw new Error('No valid rows found in CSV.');
      await batchWrite(state.config.spreadsheetId, ops);
      invalidateCache();
      return { importedCount: ops.length, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
