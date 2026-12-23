export const LOCAL_STORAGE_KEY = 'aurelia_ledger_erp_v1';

export function recomputeLocalKpis(data) {
  const totalSkus = data.inventory.length;
  const totalUnits = data.inventory.reduce((s, i) => s + Number(i.stockQty || 0), 0);
  const lowStockCount = data.inventory.filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock').length;
  const outOfStockCount = data.inventory.filter((i) => i.status === 'Out of Stock').length;
  const inventoryValuation = data.inventory.reduce((s, i) => s + Number(i.unitPrice || 0) * Number(i.stockQty || 0), 0);
  const grossRevenue = data.orders.reduce((s, o) => s + Number(o.grandTotal || 0), 0);
  const collectedPayments = data.invoices.reduce((s, i) => s + Number(i.amountPaid || 0), 0);
  const outstandingReceivables = data.invoices.reduce((s, i) => s + Number(i.balanceDue || 0), 0);
  const paidInvoices = data.invoices.filter((i) => i.status === 'Paid').length;
  const overdueInvoices = data.invoices.filter((i) => i.status === 'Overdue').length;
  const pendingFormResponses = data.formResponses.filter((f) => String(f.syncStatus || '').toLowerCase() === 'pending').length;

  const catMap = new Map();
  for (const item of data.inventory) {
    const key = item.category || 'Uncategorized';
    catMap.set(key, (catMap.get(key) || 0) + Number(item.unitPrice || 0) * Number(item.stockQty || 0));
  }
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, value]) => ({ category, value }))
    .sort((a, b) => b.value - a.value);

  const orderStatusCounts = {};
  for (const o of data.orders) {
    orderStatusCounts[o.orderStatus] = (orderStatusCounts[o.orderStatus] || 0) + 1;
  }

  for (const c of data.customers) {
    const co = data.orders.filter((o) => o.customerId === c.customerId);
    c.totalOrders = co.length;
    c.lifetimeValue = Math.round(co.reduce((s, o) => s + Number(o.grandTotal || 0), 0) * 100) / 100;
  }

  data.kpis = {
    totalSkus, totalUnits, lowStockCount, outOfStockCount, inventoryValuation,
    totalCustomers: data.customers.length, totalOrders: data.orders.length,
    grossRevenue, collectedPayments, outstandingReceivables, paidInvoices,
    overdueInvoices, pendingFormResponses,
    formOrderCount: data.orders.filter((o) => o.source === 'Google Form').length,
    categoryBreakdown, orderStatusCounts,
  };
  data.lastSyncedAt = new Date().toISOString();
  return data;
}

export function getLocalStore() {
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (saved) return recomputeLocalKpis(JSON.parse(saved));
  } catch { /* ignore storage parse error */ }
  const seed = JSON.parse(JSON.stringify(window.__SEED_DATA__ || {
    config: {}, inventory: [], customers: [], orders: [], invoices: [], formResponses: [], kpis: {},
  }));
  return saveLocalStore(seed);
}

export function saveLocalStore(store) {
  recomputeLocalKpis(store);
  try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store)); } catch { /* quota */ }
  return store;
}

export function localNextId(items, field, prefix, startNum, padLen = 0) {
  let max = startNum;
  for (const item of items) {
    const m = String(item[field] || '').match(/(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  const n = max + 1;
  return `${prefix}${padLen ? String(n).padStart(padLen, '0') : n}`;
}

export function localCreateOrder(store, body) {
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
  let cust = store.customers.find(
    (c) => (body.customerId && c.customerId === body.customerId) ||
           (body.customerEmail && c.email.toLowerCase() === String(body.customerEmail).toLowerCase())
  );
  if (!cust) {
    cust = {
      customerId: localNextId(store.customers, 'customerId', 'CUS-', 200),
      fullName: String(body.customerName || 'New Customer').trim(),
      company: String(body.company || '').trim(),
      email: String(body.customerEmail || '').trim(),
      phone: String(body.phone || '').trim(),
      gstin: String(body.gstin || '').trim(),
      billingAddress: String(body.billingAddress || '').trim(),
      city: String(body.city || '').trim(),
      totalOrders: 0, lifetimeValue: 0, createdAt: today,
    };
    store.customers.push(cust);
  }
  const lineItems = [];
  let rawSub = 0;
  for (const li of body.items || []) {
    const skuKey = String(li.sku || '').split(' - ')[0].trim().toUpperCase();
    const qty = Math.max(1, parseInt(li.quantity || li.qty || 1, 10));
    const item = store.inventory.find((i) => i.sku.toUpperCase() === skuKey);
    if (!item) throw new Error(`SKU "${skuKey}" not found.`);
    lineItems.push({ sku: item.sku, name: item.name, qty, unitPrice: item.unitPrice });
    rawSub += item.unitPrice * qty;
    item.stockQty = Math.max(0, Number(item.stockQty) - qty);
    item.status = item.stockQty <= 0 ? 'Out of Stock' : item.stockQty <= item.reorderLevel ? 'Low Stock' : 'In Stock';
    item.updatedAt = today;
  }
  const taxRate = body.taxRate !== undefined ? Number(body.taxRate) : Number(store.config.defaultTaxRate || 18);
  const discount = Math.max(0, Number(body.discount || 0));
  const taxable = Math.max(0, rawSub - discount);
  const taxAmount = Math.round(taxable * (taxRate / 100) * 100) / 100;
  const grandTotal = Math.round((taxable + taxAmount) * 100) / 100;
  const paid = Math.min(grandTotal, Math.max(0, Number(body.initialPayment || 0)));
  const payStatus = paid >= grandTotal ? 'Paid' : paid > 0 ? 'Partial' : 'Pending';
  const orderId = localNextId(store.orders, 'orderId', 'ORD-', 5000);
  const invoiceId = localNextId(store.invoices, 'invoiceId', 'TAX-2026-', 0, 3);

  store.orders.push({
    orderId, orderDate: today, customerId: cust.customerId, customerName: cust.fullName,
    itemsSummary: lineItems.map((l) => `${l.sku} x${l.qty}`).join(', '),
    subtotal: Math.round(rawSub * 100) / 100, taxRate, discount, grandTotal,
    orderStatus: body.orderStatus || (payStatus === 'Paid' ? 'Confirmed' : 'Pending'),
    paymentStatus: payStatus, source: body.source || 'Direct',
    formResponseId: body.formResponseId || '', notes: String(body.notes || '').trim(),
  });
  store.invoices.push({
    invoiceId, invoiceDate: today, dueDate: due, orderId,
    customerId: cust.customerId, customerName: cust.fullName, customerEmail: cust.email,
    billingAddress: [cust.billingAddress, cust.city].filter(Boolean).join(', '),
    gstin: cust.gstin, lineItems, subtotal: Math.round(taxable * 100) / 100, taxAmount,
    totalAmount: grandTotal, amountPaid: paid, balanceDue: Math.max(0, Math.round((grandTotal - paid) * 100) / 100),
    status: paid >= grandTotal ? 'Paid' : paid > 0 ? 'Partial' : 'Sent',
  });
  return { orderId, invoiceId, grandTotal };
}

export function handleLocalApi(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : {};
  const store = getLocalStore();
  const cleanUrl = url.split('?')[0];

  if (cleanUrl === '/api/data' || cleanUrl === '/api/sync') return store;
  if (cleanUrl === '/api/config' && method === 'PUT') {
    const nextCfg = { ...store.config, ...body };
    const sheetInput = body.spreadsheetUrl ?? body.spreadsheetId;
    if (sheetInput !== undefined && String(sheetInput).trim() !== '') {
      const m = String(sheetInput).trim().match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
      const id = m ? m[1] : (/^[a-zA-Z0-9-_]{20,}$/.test(String(sheetInput).trim()) ? String(sheetInput).trim() : '');
      if (!id) throw new Error('Invalid Operations Google Spreadsheet link or ID.');
      nextCfg.spreadsheetId = id;
      nextCfg.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${id}/edit`;
    }
    const authInput = body.authSpreadsheetUrl ?? body.authSpreadsheetId;
    if (authInput !== undefined && String(authInput).trim() !== '') {
      const m = String(authInput).trim().match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
      const id = m ? m[1] : (/^[a-zA-Z0-9-_]{20,}$/.test(String(authInput).trim()) ? String(authInput).trim() : '');
      if (!id) throw new Error('Invalid Login & Access Google Spreadsheet link or ID.');
      nextCfg.authSpreadsheetId = id;
      nextCfg.authSpreadsheetUrl = `https://docs.google.com/spreadsheets/d/${id}/edit`;
    }
    store.config = nextCfg;
    saveLocalStore(store);
    return store.config;
  }
  if (cleanUrl === '/api/inventory' && method === 'POST') {
    const sku = (body.sku || localNextId(store.inventory, 'sku', 'INV-', 1000)).trim().toUpperCase();
    const stockQty = Math.max(0, Math.floor(Number(body.stockQty || 0)));
    const reorderLevel = Math.max(0, Math.floor(Number(body.reorderLevel || 5)));
    store.inventory.push({
      sku, name: body.name, category: body.category || 'General',
      unitPrice: Number(body.unitPrice || 0), costPrice: Number(body.costPrice || 0),
      stockQty, reorderLevel,
      status: stockQty <= 0 ? 'Out of Stock' : stockQty <= reorderLevel ? 'Low Stock' : 'In Stock',
      supplier: body.supplier || '', updatedAt: new Date().toISOString().slice(0, 10),
    });
    return { sku, data: saveLocalStore(store) };
  }
  if (cleanUrl.startsWith('/api/inventory/') && method === 'PUT') {
    const sku = decodeURIComponent(cleanUrl.split('/').pop()).toUpperCase();
    const item = store.inventory.find((i) => i.sku.toUpperCase() === sku);
    if (!item) throw new Error(`SKU ${sku} not found.`);
    Object.assign(item, body, { sku: item.sku, updatedAt: new Date().toISOString().slice(0, 10) });
    item.status = item.stockQty <= 0 ? 'Out of Stock' : item.stockQty <= item.reorderLevel ? 'Low Stock' : 'In Stock';
    return { sku: item.sku, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/customers' && method === 'POST') {
    const customerId = localNextId(store.customers, 'customerId', 'CUS-', 200);
    store.customers.push({ customerId, ...body, totalOrders: 0, lifetimeValue: 0, createdAt: new Date().toISOString().slice(0, 10) });
    return { customerId, data: saveLocalStore(store) };
  }
  if (cleanUrl.startsWith('/api/customers/') && method === 'PUT') {
    const id = decodeURIComponent(cleanUrl.split('/').pop()).toUpperCase();
    const cust = store.customers.find((c) => c.customerId.toUpperCase() === id);
    if (!cust) throw new Error(`Customer ${id} not found.`);
    Object.assign(cust, body, { customerId: cust.customerId });
    return { customerId: cust.customerId, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/orders' && method === 'POST') {
    const created = localCreateOrder(store, body);
    return { ...created, data: saveLocalStore(store) };
  }
  if (cleanUrl.startsWith('/api/orders/') && method === 'PATCH') {
    const id = decodeURIComponent(cleanUrl.split('/').pop()).toUpperCase();
    const ord = store.orders.find((o) => o.orderId.toUpperCase() === id);
    if (!ord) throw new Error(`Order ${id} not found.`);
    if (body.orderStatus) ord.orderStatus = body.orderStatus;
    if (body.paymentStatus) ord.paymentStatus = body.paymentStatus;
    return { orderId: ord.orderId, data: saveLocalStore(store) };
  }
  if (/^\/api\/invoices\/[^/]+\/payment$/.test(cleanUrl) && method === 'POST') {
    const id = decodeURIComponent(cleanUrl.split('/')[3]).toUpperCase();
    const inv = store.invoices.find((i) => i.invoiceId.toUpperCase() === id);
    if (!inv) throw new Error(`Invoice ${id} not found.`);
    inv.amountPaid = Math.min(inv.totalAmount, Math.round((inv.amountPaid + Number(body.amount || 0)) * 100) / 100);
    inv.balanceDue = Math.max(0, Math.round((inv.totalAmount - inv.amountPaid) * 100) / 100);
    inv.status = inv.amountPaid >= inv.totalAmount ? 'Paid' : 'Partial';
    const ord = store.orders.find((o) => o.orderId === inv.orderId);
    if (ord) ord.paymentStatus = inv.status;
    return { invoiceId: inv.invoiceId, amountPaid: inv.amountPaid, status: inv.status, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/forms/submit' && method === 'POST') {
    const responseId = localNextId(store.formResponses, 'responseId', 'FRM-', 9000);
    const fr = {
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      responseId, customerName: body.customerName, company: body.company || '',
      email: body.email, phone: body.phone || '', billingAddress: body.billingAddress || '',
      city: body.city || '', gstin: body.gstin || '', productSkuRaw: body.productSku,
      quantity: Math.max(1, parseInt(body.quantity || 1, 10)),
      paymentMethod: body.paymentMethod || 'Net-15 Invoice', notes: body.notes || '', syncStatus: 'Pending',
    };
    store.formResponses.push(fr);
    let syncedOrder = null;
    if (body.autoSync !== false) {
      const created = localCreateOrder(store, {
        customerName: fr.customerName, customerEmail: fr.email, company: fr.company,
        phone: fr.phone, gstin: fr.gstin, billingAddress: fr.billingAddress, city: fr.city,
        items: [{ sku: fr.productSkuRaw, quantity: fr.quantity }],
        source: 'Google Form', formResponseId: responseId, notes: fr.notes || fr.paymentMethod,
      });
      fr.syncStatus = `Synced (${created.orderId})`;
      syncedOrder = { orderId: created.orderId, invoiceId: created.invoiceId };
    }
    return { responseId, syncedOrder, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/forms/sync' && method === 'POST') {
    const pending = store.formResponses.filter((f) => String(f.syncStatus || '').toLowerCase() === 'pending');
    const results = [];
    for (const row of pending) {
      const created = localCreateOrder(store, {
        customerName: row.customerName, customerEmail: row.email, company: row.company,
        phone: row.phone, gstin: row.gstin, billingAddress: row.billingAddress, city: row.city,
        items: [{ sku: row.productSkuRaw, quantity: row.quantity }],
        source: 'Google Form', formResponseId: row.responseId, notes: row.notes || row.paymentMethod,
      });
      row.syncStatus = `Synced (${created.orderId})`;
      results.push({ responseId: row.responseId, orderId: created.orderId, invoiceId: created.invoiceId });
    }
    return { syncedCount: results.length, results, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/forms/import-csv' && method === 'POST') {
    const lines = String(body.csv || '').trim().split(/\r?\n/).filter((l) => l.trim());
    let importedCount = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
      if (cols.length < 4) continue;
      store.formResponses.push({
        timestamp: cols[0] || new Date().toISOString().replace('T', ' ').slice(0, 19),
        responseId: localNextId(store.formResponses, 'responseId', 'FRM-', 9000),
        customerName: cols[1] || 'CSV Customer', company: cols[2] || '', email: cols[3] || '',
        phone: cols[4] || '', billingAddress: cols[5] || '', city: cols[6] || '',
        gstin: cols[7] || '', productSkuRaw: cols[8] || store.inventory[0]?.sku || '',
        quantity: Math.max(1, parseInt(cols[9] || '1', 10)),
        paymentMethod: cols[10] || 'Net-15 Invoice', notes: cols[11] || '', syncStatus: 'Pending',
      });
      importedCount++;
    }
    return { importedCount, data: saveLocalStore(store) };
  }
  return store;
}
