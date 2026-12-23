const express = require('express');
const { num } = require('../lib/formatters');
const { runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const { fetchAllSheetData, invalidateCache, createOrderRecord } = require('../services/erpDataService');

const router = express.Router();

// ORDERS & AUTO-INVOICING
router.post('/orders', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const created = await createOrderRecord(state, {
        customerId: req.body.customerId,
        customerName: req.body.customerName,
        customerEmail: req.body.customerEmail,
        company: req.body.company,
        phone: req.body.phone,
        gstin: req.body.gstin,
        billingAddress: req.body.billingAddress,
        city: req.body.city,
        items: req.body.items,
        discount: req.body.discount,
        taxRate: req.body.taxRate,
        dueDate: req.body.dueDate,
        initialPayment: req.body.initialPayment,
        orderStatus: req.body.orderStatus,
        source: req.body.source || 'Direct',
        notes: req.body.notes,
      });
      await batchWrite(state.config.spreadsheetId, created.ops);
      invalidateCache();
      return {
        orderId: created.orderId,
        invoiceId: created.invoiceId,
        grandTotal: created.grandTotal,
        data: await fetchAllSheetData(true),
      };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.patch('/orders/:id', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const orderId = String(req.params.id).trim().toUpperCase();
    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const order = state.orders.find((o) => o.orderId.toUpperCase() === orderId);
      if (!order) throw new Error(`Order ${orderId} not found.`);
      const ops = [];
      if (req.body.orderStatus) {
        ops.push({ op: 'write', range: `Orders!J${order.rowNumber}`, data: [[String(req.body.orderStatus)]] });
      }
      if (req.body.paymentStatus) {
        ops.push({ op: 'write', range: `Orders!K${order.rowNumber}`, data: [[String(req.body.paymentStatus)]] });
      }
      if (ops.length) {
        await batchWrite(state.config.spreadsheetId, ops);
      }
      invalidateCache();
      return { orderId: order.orderId, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// INVOICE PAYMENT RECORDING
router.post('/invoices/:id/payment', async (req, res) => {
  if (process.env.VERCEL) return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  try {
    const invoiceId = String(req.params.id).trim().toUpperCase();
    const paymentAmount = num(req.body.amount, 0);
    if (paymentAmount <= 0) throw new Error('Payment amount must be greater than zero.');

    const result = await runSerializedWrite(async () => {
      const state = await fetchAllSheetData(true);
      const inv = state.invoices.find((i) => i.invoiceId.toUpperCase() === invoiceId);
      if (!inv) throw new Error(`Invoice ${invoiceId} not found.`);

      const newPaid = Math.min(inv.totalAmount, Math.round((inv.amountPaid + paymentAmount) * 100) / 100);
      const newOrderPayStatus = newPaid >= inv.totalAmount ? 'Paid' : 'Partial';
      const ops = [{
        op: 'write',
        range: `Invoices!N${inv.rowNumber}`,
        data: [[newPaid]],
      }];
      const linkedOrder = state.orders.find((o) => o.orderId === inv.orderId);
      if (linkedOrder) {
        ops.push({
          op: 'write',
          range: `Orders!K${linkedOrder.rowNumber}`,
          data: [[newOrderPayStatus]],
        });
      }
      await batchWrite(state.config.spreadsheetId, ops);
      invalidateCache();
      return { invoiceId: inv.invoiceId, amountPaid: newPaid, status: newOrderPayStatus, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
