const express = require('express');
const { resolveRequestConfig } = require('../config/appConfig');
const { nowTimestamp, safeSheetText, nextSequentialId, parseCsvLine } = require('../lib/formatters');
const { isBackendConfigured, runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const { ensureOperationsSchema } = require('../services/sheetSchemaService');
const { fetchAllSheetData, invalidateCache, createOrderRecord } = require('../services/erpDataService');

const router = express.Router();

function normalizeFormPayload(body = {}) {
  return {
    customerName: String(body.customerName || body['Customer Full Name'] || body.name || '').trim(),
    company: String(body.company || body['Company / Organization'] || '').trim(),
    email: String(body.email || body['Email Address'] || '').trim(),
    phone: String(body.phone || body['Phone Number'] || '').trim(),
    billingAddress: String(body.billingAddress || body['Billing Address'] || body.address || '').trim(),
    city: String(body.city || body['City'] || '').trim(),
    gstin: String(body.gstin || body['GSTIN (Optional)'] || body.GSTIN || '').trim(),
    productSkuRaw: String(body.productSku || body['Product / SKU'] || body.sku || '').trim(),
    quantity: Math.max(1, parseInt(body.quantity || body['Quantity'] || 1, 10)),
    paymentMethod: String(body.paymentMethod || body['Payment Method'] || 'Net-15 Invoice').trim(),
    notes: String(body.notes || body['Order Notes / Delivery Instructions'] || '').trim(),
    autoSync: body.autoSync !== false,
  };
}

async function processFormSubmission(cfg, rawBody, sourceLabel = 'Google Form') {
  return runSerializedWrite(async () => {
    await ensureOperationsSchema(cfg.spreadsheetId);
    const state = await fetchAllSheetData(true, cfg);
    const input = normalizeFormPayload(rawBody);
    if (!input.customerName || !input.email || !input.productSkuRaw) {
      throw new Error('Customer name, email, and product are required.');
    }

    const nextRow = state.formResponses.reduce((m, f) => Math.max(m, f.rowNumber), 1) + 1;
    const responseId = nextSequentialId(state.formResponses, 'responseId', 'FRM-', 9000);
    const invItem = state.inventory.find((i) => i.sku.toUpperCase() === input.productSkuRaw.split(' - ')[0].trim().toUpperCase());
    const productDisplay = invItem ? `${invItem.sku} - ${invItem.name}` : input.productSkuRaw;

    await batchWrite(cfg.spreadsheetId, [{
      op: 'write',
      range: `Form_Responses!A${nextRow}:N${nextRow}`,
      data: [[
        nowTimestamp(),
        responseId,
        input.customerName,
        input.company,
        input.email,
        safeSheetText(input.phone),
        input.billingAddress,
        input.city,
        input.gstin,
        productDisplay,
        input.quantity,
        input.paymentMethod,
        input.notes,
        'Pending',
      ]],
    }]);

    let syncedOrder = null;
    if (input.autoSync) {
      const refreshed = await fetchAllSheetData(true, cfg);
      const created = await createOrderRecord(refreshed, {
        customerName: input.customerName,
        customerEmail: input.email,
        company: input.company,
        phone: input.phone,
        gstin: input.gstin,
        billingAddress: input.billingAddress,
        city: input.city,
        items: [{ sku: productDisplay, quantity: input.quantity }],
        source: sourceLabel,
        formResponseId: responseId,
        notes: `${input.paymentMethod}${input.notes ? ' — ' + input.notes : ''}`,
      });
      created.ops.push({
        op: 'write',
        range: `Form_Responses!N${nextRow}`,
        data: [[`Synced (${created.orderId})`]],
      });
      await batchWrite(cfg.spreadsheetId, created.ops);
      syncedOrder = { orderId: created.orderId, invoiceId: created.invoiceId, grandTotal: created.grandTotal };
    }

    invalidateCache(cfg.spreadsheetId);
    return { responseId, syncedOrder, data: await fetchAllSheetData(true, cfg) };
  });
}

// LIVE FORM SCHEMA & PRODUCT DROPDOWN (migrated from setupEnterpriseOrderForm / refreshProductDropdown)
router.get('/forms/schema', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const state = await fetchAllSheetData(false, cfg);
    const products = state.inventory.map((i) => ({
      sku: i.sku,
      name: i.name,
      label: `${i.sku} - ${i.name}${i.stockQty <= 0 ? ' (Backorder)' : ''}`,
      unitPrice: i.unitPrice,
      stockQty: i.stockQty,
      status: i.status,
    }));
    res.json({
      ok: true,
      spreadsheetId: cfg.spreadsheetId,
      defaultTaxRate: cfg.defaultTaxRate,
      webhookEndpoint: '/api/forms/webhook',
      fields: [
        { name: 'customerName', label: 'Customer Full Name', type: 'text', required: true },
        { name: 'company', label: 'Company / Organization', type: 'text', required: false },
        { name: 'email', label: 'Email Address', type: 'email', required: true },
        { name: 'phone', label: 'Phone Number', type: 'text', required: false },
        { name: 'billingAddress', label: 'Billing Address', type: 'textarea', required: false },
        { name: 'city', label: 'City', type: 'text', required: false },
        { name: 'gstin', label: 'GSTIN (Optional)', type: 'text', required: false },
        { name: 'productSku', label: 'Product / SKU', type: 'select', required: true, options: products.map((p) => p.label) },
        { name: 'quantity', label: 'Quantity', type: 'number', required: true, min: 1 },
        { name: 'paymentMethod', label: 'Payment Method', type: 'select', required: false, options: ['NEFT / Bank Transfer', 'UPI / Corporate Card', 'Net-15 Invoice', 'Net-30 Invoice'] },
        { name: 'notes', label: 'Order Notes / Delivery Instructions', type: 'textarea', required: false },
      ],
      products,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// IN-APP FORM SUBMIT
router.post('/forms/submit', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const result = await processFormSubmission(cfg, req.body, 'Google Form');
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// EXTERNAL FORM WEBHOOK (migrated from handleEnterpriseFormSubmit — works with Google Forms, Tally, Typeform, Zapier, Make)
router.post('/forms/webhook', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  const requiredSecret = process.env.FORM_WEBHOOK_SECRET;
  if (requiredSecret) {
    const provided = req.headers['x-webhook-secret'] || req.body?.secret || req.query?.secret;
    if (String(provided || '') !== requiredSecret) {
      return res.status(401).json({ error: 'Invalid webhook secret.' });
    }
  }
  try {
    const cfg = resolveRequestConfig(req);
    const result = await processFormSubmission(cfg, req.body, req.body?.source || 'Google Form');
    res.status(201).json({ ok: true, responseId: result.responseId, syncedOrder: result.syncedOrder });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// BATCH SYNC ALL PENDING FORM RESPONSES
router.post('/forms/sync', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  try {
    const cfg = resolveRequestConfig(req);
    const result = await runSerializedWrite(async () => {
      await ensureOperationsSchema(cfg.spreadsheetId);
      const state = await fetchAllSheetData(true, cfg);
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
        await batchWrite(cfg.spreadsheetId, allOps);
      }
      invalidateCache(cfg.spreadsheetId);
      return { syncedCount: results.length, results, errors, data: await fetchAllSheetData(true, cfg) };
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// CSV BULK IMPORT
router.post('/forms/import-csv', async (req, res) => {
  if (!isBackendConfigured()) {
    return res.status(503).json({ error: 'Google Sheets backend credentials are not configured.', mode: 'unconfigured' });
  }
  try {
    const csvText = String(req.body.csv || '').trim();
    if (!csvText) throw new Error('CSV content is empty.');

    const lines = csvText.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error('Provide a header row plus at least one form response row.');

    const cfg = resolveRequestConfig(req);
    const result = await runSerializedWrite(async () => {
      await ensureOperationsSchema(cfg.spreadsheetId);
      const state = await fetchAllSheetData(true, cfg);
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
      await batchWrite(cfg.spreadsheetId, ops);
      invalidateCache(cfg.spreadsheetId);
      return { importedCount: ops.length, data: await fetchAllSheetData(true, cfg) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
