const { loadConfig } = require('../config/appConfig');
const { todayIso, addDaysIso, num, safeSheetText, nextSequentialId } = require('../lib/formatters');
const { readAllTabs } = require('../lib/gsheetsClient');

// In-memory read cache keyed by spreadsheetId (invalidated on every write mutation)
const cacheBySheet = new Map();
const CACHE_TTL_MS = 20000;

function invalidateCache(spreadsheetId) {
  if (spreadsheetId) cacheBySheet.delete(spreadsheetId);
  else cacheBySheet.clear();
}

function parseInventory(rows) {
  return rows.slice(1).map((r, idx) => {
    const stockQty = num(r[5], 0);
    const reorderLevel = num(r[6], 0);
    const computedStatus = stockQty <= 0 ? 'Out of Stock' : stockQty <= reorderLevel ? 'Low Stock' : 'In Stock';
    return {
      rowNumber: idx + 2,
      sku: String(r[0] || '').trim(),
      name: String(r[1] || '').trim(),
      category: String(r[2] || '').trim(),
      unitPrice: num(r[3], 0),
      costPrice: num(r[4], 0),
      stockQty,
      reorderLevel,
      status: String(r[7] || computedStatus).trim(),
      supplier: String(r[8] || '').trim(),
      updatedAt: String(r[9] || '').trim(),
    };
  }).filter((item) => item.sku);
}

function parseCustomers(rows) {
  return rows.slice(1).map((r, idx) => ({
    rowNumber: idx + 2,
    customerId: String(r[0] || '').trim(),
    fullName: String(r[1] || '').trim(),
    company: String(r[2] || '').trim(),
    email: String(r[3] || '').trim(),
    phone: String(r[4] || '').trim(),
    gstin: String(r[5] || '').trim(),
    billingAddress: String(r[6] || '').trim(),
    city: String(r[7] || '').trim(),
    totalOrders: num(r[8], 0),
    lifetimeValue: num(r[9], 0),
    createdAt: String(r[10] || '').trim(),
  })).filter((c) => c.customerId);
}

function parseOrders(rows) {
  return rows.slice(1).map((r, idx) => ({
    rowNumber: idx + 2,
    orderId: String(r[0] || '').trim(),
    orderDate: String(r[1] || '').trim(),
    customerId: String(r[2] || '').trim(),
    customerName: String(r[3] || '').trim(),
    itemsSummary: String(r[4] || '').trim(),
    subtotal: num(r[5], 0),
    taxRate: num(r[6], 18),
    discount: num(r[7], 0),
    grandTotal: num(r[8], 0),
    orderStatus: String(r[9] || 'Pending').trim(),
    paymentStatus: String(r[10] || 'Pending').trim(),
    source: String(r[11] || 'Direct').trim(),
    formResponseId: String(r[12] || '').trim(),
    notes: String(r[13] || '').trim(),
  })).filter((o) => o.orderId);
}

function parseInvoices(rows) {
  return rows.slice(1).map((r, idx) => {
    let lineItems = [];
    try {
      const parsed = JSON.parse(r[9] || '[]');
      if (Array.isArray(parsed)) lineItems = parsed;
    } catch {
      lineItems = [];
    }
    const totalAmount = num(r[12], 0);
    const amountPaid = num(r[13], 0);
    const balanceDue = Math.max(0, Math.round((totalAmount - amountPaid) * 100) / 100);
    const dueDate = String(r[2] || '').trim();
    const fallbackStatus = amountPaid >= totalAmount && totalAmount > 0
      ? 'Paid'
      : amountPaid > 0
        ? 'Partial'
        : dueDate && dueDate < todayIso()
          ? 'Overdue'
          : 'Sent';
    return {
      rowNumber: idx + 2,
      invoiceId: String(r[0] || '').trim(),
      invoiceDate: String(r[1] || '').trim(),
      dueDate,
      orderId: String(r[3] || '').trim(),
      customerId: String(r[4] || '').trim(),
      customerName: String(r[5] || '').trim(),
      customerEmail: String(r[6] || '').trim(),
      billingAddress: String(r[7] || '').trim(),
      gstin: String(r[8] || '').trim(),
      lineItems,
      subtotal: num(r[10], 0),
      taxAmount: num(r[11], 0),
      totalAmount,
      amountPaid,
      balanceDue: r[14] !== undefined && r[14] !== '' ? num(r[14], balanceDue) : balanceDue,
      status: String(r[15] || fallbackStatus).trim(),
    };
  }).filter((inv) => inv.invoiceId);
}

function parseFormResponses(rows) {
  return rows.slice(1).map((r, idx) => ({
    rowNumber: idx + 2,
    timestamp: String(r[0] || '').trim(),
    responseId: String(r[1] || '').trim(),
    customerName: String(r[2] || '').trim(),
    company: String(r[3] || '').trim(),
    email: String(r[4] || '').trim(),
    phone: String(r[5] || '').trim(),
    billingAddress: String(r[6] || '').trim(),
    city: String(r[7] || '').trim(),
    gstin: String(r[8] || '').trim(),
    productSkuRaw: String(r[9] || '').trim(),
    quantity: num(r[10], 1),
    paymentMethod: String(r[11] || '').trim(),
    notes: String(r[12] || '').trim(),
    syncStatus: String(r[13] || 'Pending').trim(),
  })).filter((f) => f.responseId || f.customerName);
}

function computeKpis(data) {
  const totalSkus = data.inventory.length;
  const totalUnits = data.inventory.reduce((s, i) => s + i.stockQty, 0);
  const lowStockCount = data.inventory.filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock').length;
  const outOfStockCount = data.inventory.filter((i) => i.status === 'Out of Stock').length;
  const inventoryValuation = data.inventory.reduce((s, i) => s + i.unitPrice * i.stockQty, 0);

  const grossRevenue = data.orders.reduce((s, o) => s + o.grandTotal, 0);
  const collectedPayments = data.invoices.reduce((s, i) => s + i.amountPaid, 0);
  const outstandingReceivables = data.invoices.reduce((s, i) => s + i.balanceDue, 0);
  const paidInvoices = data.invoices.filter((i) => i.status === 'Paid').length;
  const overdueInvoices = data.invoices.filter((i) => i.status === 'Overdue').length;
  const pendingFormResponses = data.formResponses.filter((f) => f.syncStatus.toLowerCase() === 'pending').length;

  const catMap = new Map();
  for (const item of data.inventory) {
    const key = item.category || 'Uncategorized';
    catMap.set(key, (catMap.get(key) || 0) + item.unitPrice * item.stockQty);
  }
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, value]) => ({ category, value }))
    .sort((a, b) => b.value - a.value);

  const orderStatusCounts = {};
  for (const o of data.orders) {
    orderStatusCounts[o.orderStatus] = (orderStatusCounts[o.orderStatus] || 0) + 1;
  }

  return {
    totalSkus,
    totalUnits,
    lowStockCount,
    outOfStockCount,
    inventoryValuation,
    totalCustomers: data.customers.length,
    totalOrders: data.orders.length,
    grossRevenue,
    collectedPayments,
    outstandingReceivables,
    paidInvoices,
    overdueInvoices,
    pendingFormResponses,
    formOrderCount: data.orders.filter((o) => o.source === 'Google Form').length,
    categoryBreakdown,
    orderStatusCounts,
  };
}

async function fetchAllSheetData(forceRefresh = false, configOverride = null) {
  const cfg = configOverride || loadConfig();
  const sheetId = cfg.spreadsheetId;
  const cached = cacheBySheet.get(sheetId);
  if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return { ...cached.payload, config: cfg };
  }
  const sheets = await readAllTabs(sheetId, ['Inventory', 'Customers', 'Orders', 'Invoices', 'Form_Responses']);

  const inventory = parseInventory(sheets.Inventory || []);
  const customers = parseCustomers(sheets.Customers || []);
  const orders = parseOrders(sheets.Orders || []);
  const invoices = parseInvoices(sheets.Invoices || []);
  const formResponses = parseFormResponses(sheets.Form_Responses || []);

  const payload = {
    config: cfg,
    inventory,
    customers,
    orders,
    invoices,
    formResponses,
    kpis: computeKpis({ inventory, customers, orders, invoices, formResponses }),
    lastSyncedAt: new Date().toISOString(),
  };

  cacheBySheet.set(sheetId, { payload, ts: Date.now() });
  return payload;
}

// Build a serialized Google Sheets batch creating Customer (if new), decrementing Inventory,
// appending Order row with GST formula, and generating linked Invoice row.
async function createOrderRecord(state, input) {
  const cfg = state.config;
  const ops = [];

  let customer = state.customers.find(
    (c) => (input.customerId && c.customerId === input.customerId) ||
           (input.customerEmail && c.email.toLowerCase() === input.customerEmail.toLowerCase())
  );
  const nextCustRow = state.customers.reduce((m, c) => Math.max(m, c.rowNumber), 1) + 1;

  if (!customer) {
    const newCustId = nextSequentialId(state.customers, 'customerId', 'CUS-', 200);
    const createdAt = todayIso();
    customer = {
      rowNumber: nextCustRow,
      customerId: newCustId,
      fullName: String(input.customerName || 'New Customer').trim(),
      company: String(input.company || '').trim(),
      email: String(input.customerEmail || '').trim(),
      phone: String(input.phone || '').trim(),
      gstin: String(input.gstin || '').trim(),
      billingAddress: String(input.billingAddress || '').trim(),
      city: String(input.city || '').trim(),
      createdAt,
    };
    ops.push({
      op: 'write',
      range: `Customers!A${nextCustRow}:K${nextCustRow}`,
      data: [[
        customer.customerId,
        customer.fullName,
        customer.company,
        customer.email,
        safeSheetText(customer.phone),
        customer.gstin,
        customer.billingAddress,
        customer.city,
        `=COUNTIF(Orders!$C$2:$C$500,A${nextCustRow})`,
        `=SUMIF(Orders!$C$2:$C$500,A${nextCustRow},Orders!$I$2:$I$500)`,
        createdAt,
      ]],
    });
    state.customers.push(customer);
  }

  const lineItems = [];
  let rawSubtotal = 0;
  for (const li of input.items || []) {
    const skuKey = String(li.sku || '').split(' - ')[0].trim().toUpperCase();
    const qty = Math.max(1, parseInt(li.quantity || li.qty || 1, 10));
    const invItem = state.inventory.find((it) => it.sku.toUpperCase() === skuKey);
    if (!invItem) {
      throw new Error(`SKU "${skuKey}" not found in Inventory sheet.`);
    }
    const unitPrice = li.unitPrice !== undefined ? num(li.unitPrice, invItem.unitPrice) : invItem.unitPrice;
    lineItems.push({ sku: invItem.sku, name: invItem.name, qty, unitPrice });
    rawSubtotal += unitPrice * qty;

    const updatedQty = Math.max(0, invItem.stockQty - qty);
    invItem.stockQty = updatedQty;
    invItem.updatedAt = todayIso();
    ops.push({ op: 'write', range: `Inventory!F${invItem.rowNumber}`, data: [[updatedQty]] });
    ops.push({ op: 'write', range: `Inventory!J${invItem.rowNumber}`, data: [[invItem.updatedAt]] });
  }

  if (lineItems.length === 0) {
    throw new Error('Order must contain at least one valid line item.');
  }

  const taxRate = input.taxRate !== undefined ? num(input.taxRate, cfg.defaultTaxRate) : num(cfg.defaultTaxRate, 18);
  const discount = Math.max(0, num(input.discount, 0));
  const taxableAmount = Math.max(0, rawSubtotal - discount);
  const taxAmount = Math.round(taxableAmount * (taxRate / 100) * 100) / 100;
  const grandTotal = Math.round((taxableAmount + taxAmount) * 100) / 100;
  const itemsSummary = lineItems.map((l) => `${l.sku} x${l.qty}`).join(', ');
  const orderDate = input.orderDate || todayIso();
  const dueDate = input.dueDate || addDaysIso(orderDate, 15);
  const source = input.source || 'Direct';
  const formResponseId = input.formResponseId || '';
  const notes = String(input.notes || '').trim();
  const initialPaid = Math.min(grandTotal, Math.max(0, num(input.initialPayment, 0)));
  const paymentStatus = initialPaid >= grandTotal ? 'Paid' : initialPaid > 0 ? 'Partial' : 'Pending';
  const orderStatus = input.orderStatus || (paymentStatus === 'Paid' ? 'Confirmed' : 'Pending');

  const nextOrderRow = state.orders.reduce((m, o) => Math.max(m, o.rowNumber), 1) + 1;
  const orderId = nextSequentialId(state.orders, 'orderId', 'ORD-', 5000);
  ops.push({
    op: 'write',
    range: `Orders!A${nextOrderRow}:N${nextOrderRow}`,
    data: [[
      orderId,
      orderDate,
      customer.customerId,
      customer.fullName,
      itemsSummary,
      Math.round(rawSubtotal * 100) / 100,
      taxRate,
      discount,
      `=ROUND((F${nextOrderRow}-H${nextOrderRow})*(1+G${nextOrderRow}/100),2)`,
      orderStatus,
      paymentStatus,
      source,
      formResponseId,
      notes,
    ]],
  });
  state.orders.push({ rowNumber: nextOrderRow, orderId });

  const nextInvRow = state.invoices.reduce((m, inv) => Math.max(m, inv.rowNumber), 1) + 1;
  const invoiceId = nextSequentialId(state.invoices, 'invoiceId', 'TAX-2026-', 0, 3);
  const fullAddr = [customer.billingAddress, customer.city].filter(Boolean).join(', ');
  ops.push({
    op: 'write',
    range: `Invoices!A${nextInvRow}:P${nextInvRow}`,
    data: [[
      invoiceId,
      orderDate,
      dueDate,
      orderId,
      customer.customerId,
      customer.fullName,
      customer.email,
      fullAddr,
      customer.gstin,
      JSON.stringify(lineItems),
      Math.round(taxableAmount * 100) / 100,
      taxAmount,
      grandTotal,
      initialPaid,
      `=MAX(0,ROUND(M${nextInvRow}-N${nextInvRow},2))`,
      `=IF(N${nextInvRow}>=M${nextInvRow},"Paid",IF(N${nextInvRow}>0,"Partial",IF(DATEVALUE(C${nextInvRow})<TODAY(),"Overdue","Sent")))`,
    ]],
  });
  state.invoices.push({ rowNumber: nextInvRow, invoiceId });

  return { ops, orderId, invoiceId, customerId: customer.customerId, grandTotal };
}

module.exports = {
  invalidateCache,
  parseInventory,
  parseCustomers,
  parseOrders,
  parseInvoices,
  parseFormResponses,
  computeKpis,
  fetchAllSheetData,
  createOrderRecord,
};
