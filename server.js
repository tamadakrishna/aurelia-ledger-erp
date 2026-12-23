const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const CONFIG_PATH = path.join(__dirname, 'config.json');
const APPS_SCRIPT_PATH = path.join(__dirname, 'google-apps-script', 'SetupFormsAndSync.gs');

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// In-memory read cache (invalidated on every write mutation)
let cache = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 20000;

// Serialize Google Sheets write operations to prevent row-index race conditions
let writeChain = Promise.resolve();
function runSerializedWrite(fn) {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
}

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function saveConfig(next) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function nowTimestamp() {
  const d = new Date();
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function num(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = String(val).replace(/[₹$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

// Prefix leading +/=/@ with apostrophe so Google Sheets stores phone/text verbatim instead of parsing formulas
function safeSheetText(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return /^[+=@-]/.test(s) ? `'${s}` : s;
}

async function runGsheets(args) {
  try {
    const { stdout } = await execFileAsync('gsheets', args, {
      maxBuffer: 15 * 1024 * 1024,
      timeout: 30000,
    });
    return stdout;
  } catch (err) {
    const msg = (err.stderr || err.stdout || err.message || 'gsheets command failed').trim();
    throw new Error(`Google Sheets Error: ${msg}`);
  }
}

async function readRange(spreadsheetId, range) {
  const out = await runGsheets(['readonly', 'read', spreadsheetId, range, '--json']);
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

async function batchWrite(spreadsheetId, ops) {
  const tmpFile = path.join('/tmp', `gsheets_batch_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(ops), 'utf8');
    await runGsheets(['mutate', 'batch', spreadsheetId, '-f', tmpFile]);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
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

  // Category valuation breakdown
  const catMap = new Map();
  for (const item of data.inventory) {
    const key = item.category || 'Uncategorized';
    catMap.set(key, (catMap.get(key) || 0) + item.unitPrice * item.stockQty);
  }
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, value]) => ({ category, value }))
    .sort((a, b) => b.value - a.value);

  // Order status counts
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

function parseReadAllJson(out) {
  const sheets = {};
  const parts = String(out || '').split(/^---\s*(.+?)\s*---\s*$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const title = parts[i].trim();
    const raw = (parts[i + 1] || '').trim();
    try {
      sheets[title] = raw ? JSON.parse(raw) : [];
    } catch {
      sheets[title] = [];
    }
  }
  return sheets;
}

async function fetchAllSheetData(forceRefresh = false) {
  if (!forceRefresh && cache && Date.now() - cacheTimestamp < CACHE_TTL_MS) {
    return cache;
  }
  const cfg = loadConfig();
  const out = await runGsheets(['readonly', 'read-all', cfg.spreadsheetId, '--json']);
  const sheets = parseReadAllJson(out);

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

  cache = payload;
  cacheTimestamp = Date.now();
  return payload;
}

function nextSequentialId(items, field, prefix, startNum, padLen = 0) {
  let max = startNum;
  for (const item of items) {
    const val = String(item[field] || '');
    const match = val.match(/(\d+)$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (parsed > max) max = parsed;
    }
  }
  const next = max + 1;
  return `${prefix}${padLen ? String(next).padStart(padLen, '0') : next}`;
}

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// Helper to create an Order + decrement Inventory + generate Invoice in one serialized batch
async function createOrderRecord(state, input) {
  const cfg = state.config;
  const spreadsheetId = cfg.spreadsheetId;
  const ops = [];

  // 1. Resolve or create customer
  let customer = state.customers.find(
    (c) => (input.customerId && c.customerId === input.customerId) ||
           (input.customerEmail && c.email.toLowerCase() === input.customerEmail.toLowerCase())
  );
  let nextCustRow = state.customers.reduce((m, c) => Math.max(m, c.rowNumber), 1) + 1;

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

  // 2. Resolve line items and update inventory stock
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
    ops.push({
      op: 'write',
      range: `Inventory!F${invItem.rowNumber}`,
      data: [[updatedQty]],
    });
    ops.push({
      op: 'write',
      range: `Inventory!J${invItem.rowNumber}`,
      data: [[invItem.updatedAt]],
    });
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

  // 3. Append Order row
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

  // 4. Append Invoice row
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

// -----------------------------------------------------------------------------
// API ROUTES
// -----------------------------------------------------------------------------

app.get('/api/health', (req, res) => {
  res.json({ ok: true, spreadsheetId: loadConfig().spreadsheetId });
});

app.get('/api/config', (req, res) => {
  res.json(loadConfig());
});

app.put('/api/config', (req, res) => {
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
  cache = null;
  res.json(updated);
});

// -----------------------------------------------------------------------------
// AUTHENTICATION (BACKED BY LIVE LOGIN & ACCESS GOOGLE SPREADSHEET)
// -----------------------------------------------------------------------------

const SESSION_COOKIE = 'al_session';
const sessions = new Map(); // token -> { user, expiresAt }

function hashPassword(password, salt) {
  return crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
}

function timingSafeHexEqual(a, b) {
  try {
    const ba = Buffer.from(String(a || ''), 'hex');
    const bb = Buffer.from(String(b || ''), 'hex');
    if (ba.length === 0 || ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const map = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return map;
}

function setSessionCookie(res, token, remember = true) {
  const maxAge = remember ? 60 * 60 * 24 * 7 : undefined;
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge) parts.push(`Max-Age=${maxAge}`);
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function getSessionUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return sess.user;
}

async function readAuthUsers(authSpreadsheetId) {
  const rows = await readRange(authSpreadsheetId, 'Users!A1:I500');
  return rows.slice(1).map((r, idx) => ({
    rowNumber: idx + 2,
    userId: String(r[0] || '').trim(),
    fullName: String(r[1] || '').trim(),
    email: String(r[2] || '').trim().toLowerCase(),
    role: String(r[3] || 'Operations Manager').trim(),
    passwordHash: String(r[4] || '').trim(),
    salt: String(r[5] || '').trim(),
    status: String(r[6] || 'Active').trim(),
    createdAt: String(r[7] || '').trim(),
    lastLogin: String(r[8] || '').trim(),
  })).filter((u) => u.userId && u.email);
}

async function logAuthAudit(authSpreadsheetId, { event, userId, email, role, channel, status }) {
  try {
    const existing = await readRange(authSpreadsheetId, 'Login_Audit!A1:G500');
    const nextRow = Math.max(2, existing.length + 1);
    await batchWrite(authSpreadsheetId, [{
      op: 'write',
      range: `Login_Audit!A${nextRow}:G${nextRow}`,
      data: [[nowTimestamp(), event, userId || '—', email || '—', role || '—', channel || 'Web App', status || 'Success']],
    }]);
  } catch (err) {
    console.warn('Audit log write skipped:', err.message);
  }
}

app.get('/api/auth/me', (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  res.json({ user });
});

app.post('/api/auth/login', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const cfg = loadConfig();
    const authSpreadsheetId = cfg.authSpreadsheetId;
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const remember = req.body.remember !== false;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const users = await readAuthUsers(authSpreadsheetId);
    const user = users.find((u) => u.email === email);
    const valid = user && timingSafeHexEqual(hashPassword(password, user.salt), user.passwordHash);

    if (!valid) {
      logAuthAudit(authSpreadsheetId, { event: 'Sign In Attempt', userId: user?.userId, email, role: user?.role, channel: 'Password', status: 'Failed' });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.status.toLowerCase() !== 'active') {
      logAuthAudit(authSpreadsheetId, { event: 'Blocked Suspended User', userId: user.userId, email, role: user.role, channel: 'Password', status: 'Failed' });
      return res.status(403).json({ error: 'This account is suspended. Contact an administrator.' });
    }

    const lastLogin = nowTimestamp();
    await batchWrite(authSpreadsheetId, [{ op: 'write', range: `Users!I${user.rowNumber}`, data: [[lastLogin]] }]);
    await logAuthAudit(authSpreadsheetId, { event: 'Sign In', userId: user.userId, email: user.email, role: user.role, channel: 'Password', status: 'Success' });

    const safeUser = { userId: user.userId, fullName: user.fullName, email: user.email, role: user.role, lastLogin };
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { user: safeUser, expiresAt: Date.now() + (remember ? 7 : 1) * 86400000 });
    setSessionCookie(res, token, remember);
    res.json({ user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/signup', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const result = await runSerializedWrite(async () => {
      const cfg = loadConfig();
      const authSpreadsheetId = cfg.authSpreadsheetId;
      const fullName = String(req.body.fullName || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const role = String(req.body.role || 'Operations Manager').trim();
      const password = String(req.body.password || '');

      if (!fullName || !email || password.length < 6) {
        throw new Error('Name, valid email, and a password of at least 6 characters are required.');
      }

      const users = await readAuthUsers(authSpreadsheetId);
      if (users.some((u) => u.email === email)) {
        throw new Error('An account with this email already exists.');
      }

      const nextRow = users.reduce((m, u) => Math.max(m, u.rowNumber), 1) + 1;
      const userId = nextSequentialId(users, 'userId', 'USR-', 0, 3);
      const salt = crypto.randomBytes(12).toString('hex');
      const passwordHash = hashPassword(password, salt);
      const now = nowTimestamp();
      const today = todayIso();

      await batchWrite(authSpreadsheetId, [{
        op: 'write',
        range: `Users!A${nextRow}:I${nextRow}`,
        data: [[userId, fullName, email, role, passwordHash, salt, 'Active', today, now]],
      }]);
      await logAuthAudit(authSpreadsheetId, { event: 'Account Created', userId, email, role, channel: 'Sign Up', status: 'Success' });

      return { userId, fullName, email, role, lastLogin: now };
    });

    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { user: result, expiresAt: Date.now() + 7 * 86400000 });
    setSessionCookie(res, token, true);
    res.status(201).json({ user: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req)[SESSION_COOKIE];
  const sess = token ? sessions.get(token) : null;
  if (token) sessions.delete(token);
  clearSessionCookie(res);
  if (sess?.user && !process.env.VERCEL) {
    const cfg = loadConfig();
    if (cfg.authSpreadsheetId) {
      logAuthAudit(cfg.authSpreadsheetId, { event: 'Sign Out', userId: sess.user.userId, email: sess.user.email, role: sess.user.role, channel: 'Web App', status: 'Success' });
    }
  }
  res.json({ ok: true });
});

app.get('/api/data', async (req, res) => {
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

app.post('/api/sync', async (req, res) => {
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

app.get('/api/form-automation', serveAppsScript);
app.get('/api/apps-script', serveAppsScript);

// INVENTORY CRUD
app.post('/api/inventory', async (req, res) => {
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
      cache = null;
      return { sku, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/inventory/:sku', async (req, res) => {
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
      cache = null;
      return { sku: item.sku, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// CUSTOMERS CRUD
app.post('/api/customers', async (req, res) => {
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
      cache = null;
      return { customerId, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/customers/:id', async (req, res) => {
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
      cache = null;
      return { customerId: cust.customerId, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ORDERS & AUTO-INVOICING
app.post('/api/orders', async (req, res) => {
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
      cache = null;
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

app.patch('/api/orders/:id', async (req, res) => {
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
      cache = null;
      return { orderId: order.orderId, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// INVOICE PAYMENT RECORDING
app.post('/api/invoices/:id/payment', async (req, res) => {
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
      cache = null;
      return { invoiceId: inv.invoiceId, amountPaid: newPaid, status: newOrderPayStatus, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GOOGLE FORMS: SUBMIT INTAKE FORM DIRECTLY TO FORM_RESPONSES
app.post('/api/forms/submit', async (req, res) => {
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

      cache = null;
      return { responseId, syncedOrder, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GOOGLE FORMS: SYNC ALL PENDING FORM RESPONSES INTO CUSTOMERS, ORDERS, INVENTORY & INVOICES
app.post('/api/forms/sync', async (req, res) => {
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
      cache = null;
      return { syncedCount: results.length, results, errors, data: await fetchAllSheetData(true) };
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GOOGLE FORMS: IMPORT CSV EXPORT
app.post('/api/forms/import-csv', async (req, res) => {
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
      cache = null;
      return { importedCount: ops.length, data: await fetchAllSheetData(true) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Fallback to SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module && !process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Enterprise ERP server listening at http://localhost:${PORT}`);
  });
}

module.exports = app;
