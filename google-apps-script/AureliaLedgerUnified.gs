/**
 * Aurelia Ledger — Unified All-in-One Google Apps Script
 * ---------------------------------------------------------------------------
 * Handles EVERYTHING in ONE single file (paste as Code.gs — delete any other
 * .gs files in the same Apps Script project so nothing collides):
 *   1. Operations Sheet live API: Customers, Inventory, Orders, Invoices,
 *      Payments, and Form Responses
 *   2. Login & Access Sheet live API: Sign Up, Sign In (salted SHA-256),
 *      Sign Out, and Login_Audit logging
 *   3. Google Form Builder, auto-sync onFormSubmit trigger, and custom
 *      "Aurelia Ledger" menu inside Google Sheets
 *
 * Default Operations Sheet: 1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0
 * Default Login Sheet:      1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc
 *
 * DEPLOY / UPDATE (keeps your exact same /exec URL):
 *   1. Delete any extra .gs files (like SetupFormsAndSync / AuthSheetWebApp)
 *      in this Apps Script project so only ONE file remains.
 *   2. Replace Code.gs with this entire file and click Save (Ctrl+S).
 *   3. Click Deploy -> Manage deployments -> Edit (pencil icon)
 *      -> Version: New version -> Deploy.
 *   (Or Deploy -> New deployment -> Web app -> Execute as: Me -> Anyone.)
 */

const DEFAULT_SPREADSHEET_ID = '1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0';
const DEFAULT_AUTH_SPREADSHEET_ID = '1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc';
const DEFAULT_TAX_RATE = 18;
const USERS_TAB = 'Users';
const AUDIT_TAB = 'Login_Audit';

const TAB_HEADERS = {
  Inventory: [
    'SKU', 'Product Name', 'Category', 'Unit Price (INR)', 'Cost Price (INR)',
    'Stock Qty', 'Reorder Level', 'Stock Status', 'Supplier', 'Updated At'
  ],
  Customers: [
    'Customer ID', 'Full Name', 'Company', 'Email', 'Phone',
    'GSTIN', 'Billing Address', 'City', 'Total Orders', 'Lifetime Value (INR)', 'Created At'
  ],
  Orders: [
    'Order ID', 'Order Date', 'Customer ID', 'Customer Name', 'Items Summary',
    'Subtotal (INR)', 'Tax Rate (%)', 'Discount (INR)', 'Grand Total (INR)',
    'Order Status', 'Payment Status', 'Source', 'Form Response ID', 'Notes'
  ],
  Invoices: [
    'Invoice ID', 'Invoice Date', 'Due Date', 'Order ID', 'Customer ID',
    'Customer Name', 'Customer Email', 'Billing Address', 'GSTIN',
    'Line Items JSON', 'Subtotal (INR)', 'Tax Amount (INR)', 'Total Amount (INR)',
    'Amount Paid (INR)', 'Balance Due (INR)', 'Status'
  ],
  Form_Responses: [
    'Timestamp', 'Response ID', 'Customer Name', 'Company', 'Email',
    'Phone', 'Billing Address', 'City', 'GSTIN', 'Product / SKU',
    'Quantity', 'Payment Method', 'Notes', 'Sync Status'
  ]
};

/* ============================================================================
 * SHARED HELPERS
 * ============================================================================ */

function extractSheetId_(raw, fallback) {
  const s = String(raw || fallback || '').trim();
  const match = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
  return match ? match[1] : s;
}

function openBook_(body) {
  return SpreadsheetApp.openById(extractSheetId_(body && body.spreadsheetId, DEFAULT_SPREADSHEET_ID));
}

function openAuthBook_(body) {
  return SpreadsheetApp.openById(extractSheetId_(body && body.authSpreadsheetId, DEFAULT_AUTH_SPREADSHEET_ID));
}

function getTab_(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (TAB_HEADERS[name]) sheet.appendRow(TAB_HEADERS[name]);
  }
  return sheet;
}

function getAuthSheet_(body, name) {
  const ss = openAuthBook_(body);
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (name === USERS_TAB) {
      sheet.appendRow([
        'User ID', 'Full Name', 'Email', 'Role',
        'Password Hash (SHA-256)', 'Salt', 'Status', 'Created At', 'Last Login'
      ]);
    } else if (name === AUDIT_TAB) {
      sheet.appendRow(['Timestamp', 'Event', 'User ID', 'Email', 'Role', 'Channel', 'Status']);
    }
  }
  return sheet;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function num_(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback || 0;
  const cleaned = String(val).replace(/[₹$,\s]/g, '');
  const n = Number(cleaned);
  return isFinite(n) ? n : (fallback || 0);
}

function safeText_(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return /^[+=@-]/.test(s) ? "'" + s : s;
}

function todayIso_() {
  return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
}

function addDaysIso_(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}

function nowTs_() {
  return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH:mm:ss');
}

function fmtCellDate_(val) {
  if (!val) return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, 'UTC', 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function nextSeqId_(items, field, prefix, startNum, padLen) {
  let max = startNum;
  for (let i = 0; i < items.length; i++) {
    const m = String(items[i][field] || '').match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > max) max = n;
    }
  }
  const s = String(max + 1);
  return prefix + (padLen ? s.padStart(padLen, '0') : s);
}

function sha256Hex_(input) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input),
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) {
    const hex = (b < 0 ? b + 256 : b).toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  }).join('');
}

function randomSalt_() {
  const raw = Utilities.getUuid().replace(/-/g, '') + String(new Date().getTime());
  return sha256Hex_(raw).slice(0, 24);
}

/* ============================================================================
 * AUTHENTICATION HELPERS (Users & Login_Audit)
 * ============================================================================ */

function readUsers_(sheet) {
  const values = sheet.getDataRange().getValues();
  const users = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const userId = String(r[0] || '').trim();
    const email = String(r[2] || '').trim().toLowerCase();
    if (!userId && !email) continue;
    users.push({
      rowNumber: i + 1,
      userId: userId,
      fullName: String(r[1] || '').trim(),
      email: email,
      role: String(r[3] || 'Operations Manager').trim(),
      passwordHash: String(r[4] || '').trim().toLowerCase(),
      salt: String(r[5] || '').trim(),
      status: String(r[6] || 'Active').trim(),
      createdAt: String(r[7] || '').trim(),
      lastLogin: String(r[8] || '').trim()
    });
  }
  return users;
}

function appendAudit_(body, event, userId, email, role, channel, status) {
  try {
    const audit = getAuthSheet_(body, AUDIT_TAB);
    audit.appendRow([
      nowTs_(), event || 'Event', userId || '—', email || '—',
      role || '—', channel || 'Vercel Web App', status || 'Success'
    ]);
  } catch (ignore) {}
}

/* ============================================================================
 * OPERATIONS DATA HELPERS (Inventory, Customers, Orders, Invoices, Forms)
 * ============================================================================ */

function getRows_(ss, tabName) {
  const sheet = getTab_(ss, tabName);
  const lastRow = sheet.getLastRow();
  const lastCol = (TAB_HEADERS[tabName] || []).length || sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return [];
  return sheet.getRange(1, 1, lastRow, lastCol).getValues();
}

function readAllData_(ss) {
  const invRows = getRows_(ss, 'Inventory');
  const inventory = [];
  for (let i = 1; i < invRows.length; i++) {
    const r = invRows[i];
    const sku = String(r[0] || '').trim();
    if (!sku) continue;
    const stockQty = num_(r[5], 0);
    const reorderLevel = num_(r[6], 0);
    const computed = stockQty <= 0 ? 'Out of Stock' : (stockQty <= reorderLevel ? 'Low Stock' : 'In Stock');
    inventory.push({
      rowNumber: i + 1, sku: sku, name: String(r[1] || '').trim(), category: String(r[2] || '').trim(),
      unitPrice: num_(r[3], 0), costPrice: num_(r[4], 0), stockQty: stockQty, reorderLevel: reorderLevel,
      status: String(r[7] || computed).trim(), supplier: String(r[8] || '').trim(), updatedAt: fmtCellDate_(r[9])
    });
  }

  const custRows = getRows_(ss, 'Customers');
  const customers = [];
  for (let i = 1; i < custRows.length; i++) {
    const r = custRows[i];
    const customerId = String(r[0] || '').trim();
    if (!customerId) continue;
    customers.push({
      rowNumber: i + 1, customerId: customerId, fullName: String(r[1] || '').trim(),
      company: String(r[2] || '').trim(), email: String(r[3] || '').trim(),
      phone: String(r[4] || '').trim(), gstin: String(r[5] || '').trim(),
      billingAddress: String(r[6] || '').trim(), city: String(r[7] || '').trim(),
      totalOrders: num_(r[8], 0), lifetimeValue: num_(r[9], 0), createdAt: fmtCellDate_(r[10])
    });
  }

  const ordRows = getRows_(ss, 'Orders');
  const orders = [];
  for (let i = 1; i < ordRows.length; i++) {
    const r = ordRows[i];
    const orderId = String(r[0] || '').trim();
    if (!orderId) continue;
    orders.push({
      rowNumber: i + 1, orderId: orderId, orderDate: fmtCellDate_(r[1]),
      customerId: String(r[2] || '').trim(), customerName: String(r[3] || '').trim(),
      itemsSummary: String(r[4] || '').trim(), subtotal: num_(r[5], 0),
      taxRate: num_(r[6], DEFAULT_TAX_RATE), discount: num_(r[7], 0), grandTotal: num_(r[8], 0),
      orderStatus: String(r[9] || 'Pending').trim(), paymentStatus: String(r[10] || 'Pending').trim(),
      source: String(r[11] || 'Direct').trim(), formResponseId: String(r[12] || '').trim(),
      notes: String(r[13] || '').trim()
    });
  }

  const invcRows = getRows_(ss, 'Invoices');
  const invoices = [];
  const today = todayIso_();
  for (let i = 1; i < invcRows.length; i++) {
    const r = invcRows[i];
    const invoiceId = String(r[0] || '').trim();
    if (!invoiceId) continue;
    let lineItems = [];
    try {
      const parsed = JSON.parse(String(r[9] || '[]'));
      if (Array.isArray(parsed)) lineItems = parsed;
    } catch (ignore) {}
    const totalAmount = num_(r[12], 0);
    const amountPaid = num_(r[13], 0);
    const balanceDue = Math.max(0, Math.round((totalAmount - amountPaid) * 100) / 100);
    const dueDate = fmtCellDate_(r[2]);
    const fallbackStatus = (amountPaid >= totalAmount && totalAmount > 0)
      ? 'Paid' : (amountPaid > 0 ? 'Partial' : (dueDate && dueDate < today ? 'Overdue' : 'Sent'));
    invoices.push({
      rowNumber: i + 1, invoiceId: invoiceId, invoiceDate: fmtCellDate_(r[1]), dueDate: dueDate,
      orderId: String(r[3] || '').trim(), customerId: String(r[4] || '').trim(),
      customerName: String(r[5] || '').trim(), customerEmail: String(r[6] || '').trim(),
      billingAddress: String(r[7] || '').trim(), gstin: String(r[8] || '').trim(),
      lineItems: lineItems, subtotal: num_(r[10], 0), taxAmount: num_(r[11], 0),
      totalAmount: totalAmount, amountPaid: amountPaid,
      balanceDue: (r[14] !== '' && r[14] !== null && r[14] !== undefined) ? num_(r[14], balanceDue) : balanceDue,
      status: String(r[15] || fallbackStatus).trim()
    });
  }

  const formRows = getRows_(ss, 'Form_Responses');
  const formResponses = [];
  for (let i = 1; i < formRows.length; i++) {
    const r = formRows[i];
    const responseId = String(r[1] || '').trim();
    const customerName = String(r[2] || '').trim();
    if (!responseId && !customerName) continue;
    formResponses.push({
      rowNumber: i + 1, timestamp: fmtCellDate_(r[0]), responseId: responseId,
      customerName: customerName, company: String(r[3] || '').trim(),
      email: String(r[4] || '').trim(), phone: String(r[5] || '').trim(),
      billingAddress: String(r[6] || '').trim(), city: String(r[7] || '').trim(),
      gstin: String(r[8] || '').trim(), productSkuRaw: String(r[9] || '').trim(),
      quantity: num_(r[10], 1), paymentMethod: String(r[11] || '').trim(),
      notes: String(r[12] || '').trim(), syncStatus: String(r[13] || 'Pending').trim()
    });
  }

  const totalUnits = inventory.reduce(function (s, i) { return s + i.stockQty; }, 0);
  const lowStockCount = inventory.filter(function (i) { return i.status === 'Low Stock' || i.status === 'Out of Stock'; }).length;
  const outOfStockCount = inventory.filter(function (i) { return i.status === 'Out of Stock'; }).length;
  const inventoryValuation = inventory.reduce(function (s, i) { return s + i.unitPrice * i.stockQty; }, 0);
  const grossRevenue = orders.reduce(function (s, o) { return s + o.grandTotal; }, 0);
  const collectedPayments = invoices.reduce(function (s, i) { return s + i.amountPaid; }, 0);
  const outstandingReceivables = invoices.reduce(function (s, i) { return s + i.balanceDue; }, 0);
  const paidInvoices = invoices.filter(function (i) { return i.status === 'Paid'; }).length;
  const overdueInvoices = invoices.filter(function (i) { return i.status === 'Overdue'; }).length;
  const pendingFormResponses = formResponses.filter(function (f) { return f.syncStatus.toLowerCase() === 'pending'; }).length;

  const catTotals = {};
  inventory.forEach(function (item) {
    const key = item.category || 'Uncategorized';
    catTotals[key] = (catTotals[key] || 0) + item.unitPrice * item.stockQty;
  });
  const categoryBreakdown = Object.keys(catTotals)
    .map(function (k) { return { category: k, value: catTotals[k] }; })
    .sort(function (a, b) { return b.value - a.value; });

  const orderStatusCounts = {};
  orders.forEach(function (o) {
    orderStatusCounts[o.orderStatus] = (orderStatusCounts[o.orderStatus] || 0) + 1;
  });

  return {
    config: {
      spreadsheetId: ss.getId(),
      spreadsheetTitle: ss.getName(),
      spreadsheetUrl: ss.getUrl(),
      defaultTaxRate: DEFAULT_TAX_RATE,
      currency: 'INR'
    },
    inventory: inventory,
    customers: customers,
    orders: orders,
    invoices: invoices,
    formResponses: formResponses,
    kpis: {
      totalSkus: inventory.length, totalUnits: totalUnits,
      lowStockCount: lowStockCount, outOfStockCount: outOfStockCount,
      inventoryValuation: inventoryValuation, totalCustomers: customers.length,
      totalOrders: orders.length, grossRevenue: grossRevenue,
      collectedPayments: collectedPayments, outstandingReceivables: outstandingReceivables,
      paidInvoices: paidInvoices, overdueInvoices: overdueInvoices,
      pendingFormResponses: pendingFormResponses,
      formOrderCount: orders.filter(function (o) { return o.source === 'Google Form'; }).length,
      categoryBreakdown: categoryBreakdown, orderStatusCounts: orderStatusCounts
    },
    lastSyncedAt: new Date().toISOString()
  };
}

function createOrderInternal_(ss, state, input) {
  const custSheet = getTab_(ss, 'Customers');
  const invSheet = getTab_(ss, 'Inventory');
  const ordSheet = getTab_(ss, 'Orders');
  const invcSheet = getTab_(ss, 'Invoices');

  let customer = state.customers.find(function (c) {
    return (input.customerId && c.customerId === input.customerId) ||
      (input.customerEmail && c.email.toLowerCase() === String(input.customerEmail).toLowerCase());
  });

  if (!customer) {
    const newCustId = nextSeqId_(state.customers, 'customerId', 'CUS-', 200, 0);
    const nextCustRow = Math.max(2, state.customers.reduce(function (m, c) { return Math.max(m, c.rowNumber); }, 1) + 1);
    customer = {
      rowNumber: nextCustRow, customerId: newCustId,
      fullName: String(input.customerName || 'New Customer').trim(),
      company: String(input.company || '').trim(),
      email: String(input.customerEmail || '').trim(),
      phone: String(input.phone || '').trim(),
      gstin: String(input.gstin || '').trim(),
      billingAddress: String(input.billingAddress || '').trim(),
      city: String(input.city || '').trim()
    };
    custSheet.getRange(nextCustRow, 1, 1, 11).setValues([[
      customer.customerId, customer.fullName, customer.company, customer.email,
      safeText_(customer.phone), customer.gstin, customer.billingAddress, customer.city,
      '=COUNTIF(Orders!$C$2:$C$500,A' + nextCustRow + ')',
      '=SUMIF(Orders!$C$2:$C$500,A' + nextCustRow + ',Orders!$I$2:$I$500)',
      todayIso_()
    ]]);
    state.customers.push(customer);
  }

  const lineItems = [];
  let rawSub = 0;
  const itemsInput = input.items || [];
  for (let i = 0; i < itemsInput.length; i++) {
    const li = itemsInput[i];
    const skuKey = String(li.sku || '').split(' - ')[0].trim().toUpperCase();
    const qty = Math.max(1, parseInt(li.quantity || li.qty || 1, 10));
    const item = state.inventory.find(function (it) { return it.sku.toUpperCase() === skuKey; });
    if (!item) throw new Error('SKU "' + skuKey + '" not found in Inventory tab.');
    const unitPrice = li.unitPrice !== undefined ? num_(li.unitPrice, item.unitPrice) : item.unitPrice;
    lineItems.push({ sku: item.sku, name: item.name, qty: qty, unitPrice: unitPrice });
    rawSub += unitPrice * qty;
    const newQty = Math.max(0, item.stockQty - qty);
    item.stockQty = newQty;
    invSheet.getRange(item.rowNumber, 6).setValue(newQty);
    invSheet.getRange(item.rowNumber, 10).setValue(todayIso_());
  }
  if (!lineItems.length) throw new Error('Order must include at least one valid line item.');

  const taxRate = input.taxRate !== undefined ? num_(input.taxRate, DEFAULT_TAX_RATE) : DEFAULT_TAX_RATE;
  const discount = Math.max(0, num_(input.discount, 0));
  const taxable = Math.max(0, rawSub - discount);
  const taxAmount = Math.round(taxable * (taxRate / 100) * 100) / 100;
  const grandTotal = Math.round((taxable + taxAmount) * 100) / 100;
  const paid = Math.min(grandTotal, Math.max(0, num_(input.initialPayment, 0)));
  const payStatus = paid >= grandTotal ? 'Paid' : (paid > 0 ? 'Partial' : 'Pending');
  const orderStatus = input.orderStatus || (payStatus === 'Paid' ? 'Confirmed' : 'Pending');
  const orderDate = input.orderDate || todayIso_();
  const dueDate = input.dueDate || addDaysIso_(15);
  const itemsSummary = lineItems.map(function (l) { return l.sku + ' x' + l.qty; }).join(', ');

  const nextOrdRow = Math.max(2, state.orders.reduce(function (m, o) { return Math.max(m, o.rowNumber); }, 1) + 1);
  const orderId = nextSeqId_(state.orders, 'orderId', 'ORD-', 5000, 0);
  ordSheet.getRange(nextOrdRow, 1, 1, 14).setValues([[
    orderId, orderDate, customer.customerId, customer.fullName, itemsSummary,
    Math.round(rawSub * 100) / 100, taxRate, discount,
    '=ROUND((F' + nextOrdRow + '-H' + nextOrdRow + ')*(1+G' + nextOrdRow + '/100),2)',
    orderStatus, payStatus, input.source || 'Direct',
    input.formResponseId || '', String(input.notes || '').trim()
  ]]);
  state.orders.push({ rowNumber: nextOrdRow, orderId: orderId });

  const nextInvRow = Math.max(2, state.invoices.reduce(function (m, v) { return Math.max(m, v.rowNumber); }, 1) + 1);
  const invoiceId = nextSeqId_(state.invoices, 'invoiceId', 'TAX-2026-', 0, 3);
  const fullAddr = [customer.billingAddress, customer.city].filter(Boolean).join(', ');
  invcSheet.getRange(nextInvRow, 1, 1, 16).setValues([[
    invoiceId, orderDate, dueDate, orderId, customer.customerId,
    customer.fullName, customer.email, fullAddr, customer.gstin,
    JSON.stringify(lineItems), Math.round(taxable * 100) / 100,
    taxAmount, grandTotal, paid,
    '=MAX(0,ROUND(M' + nextInvRow + '-N' + nextInvRow + ',2))',
    '=IF(N' + nextInvRow + '>=M' + nextInvRow + ',"Paid",IF(N' + nextInvRow + '>0,"Partial",IF(DATEVALUE(C' + nextInvRow + ')<TODAY(),"Overdue","Sent")))'
  ]]);
  state.invoices.push({ rowNumber: nextInvRow, invoiceId: invoiceId });

  return { orderId: orderId, invoiceId: invoiceId, customerId: customer.customerId, grandTotal: grandTotal };
}

/* ============================================================================
 * WEB APP ENDPOINTS (UNIFIED: LOGIN + OPERATIONS DATA)
 * ============================================================================ */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const ss = openBook_(params);
    const tabs = ss.getSheets().map(function (s) { return s.getName(); });
    let userCount = 0;
    try {
      userCount = readUsers_(getAuthSheet_(params, USERS_TAB)).length;
    } catch (ignore) {}
    return jsonOut_({
      ok: true,
      mode: 'unified',
      spreadsheetId: ss.getId(),
      title: ss.getName(),
      tabs: tabs,
      customerCount: Math.max(0, getTab_(ss, 'Customers').getLastRow() - 1),
      userCount: userCount
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '').trim();

    /* ---- HEALTH (works for both Login & Operations modal checks) ---- */
    if (action === 'health' || action === 'authHealth') {
      const ss = openBook_(body);
      const tabs = ss.getSheets().map(function (s) { return s.getName(); });
      let userCount = 0;
      try { userCount = readUsers_(getAuthSheet_(body, USERS_TAB)).length; } catch (ignore) {}
      return jsonOut_({
        ok: true,
        mode: 'unified',
        spreadsheetId: ss.getId(),
        title: ss.getName(),
        spreadsheetUrl: ss.getUrl(),
        tabs: tabs,
        customerCount: Math.max(0, getTab_(ss, 'Customers').getLastRow() - 1),
        userCount: userCount
      });
    }

    /* ---- AUTHENTICATION ACTIONS (Users & Login_Audit) ---- */
    if (action === 'signup') {
      const fullName = String(body.fullName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const role = String(body.role || 'Operations Manager').trim();
      const password = String(body.password || '');
      if (!fullName || !email || email.indexOf('@') === -1 || password.length < 6) {
        return jsonOut_({ ok: false, error: 'Enter your full name, valid email, and a password of at least 6 characters.' });
      }
      const sheet = getAuthSheet_(body, USERS_TAB);
      const users = readUsers_(sheet);
      if (users.some(function (u) { return u.email === email; })) {
        return jsonOut_({ ok: false, error: 'An account with this email already exists in the Users spreadsheet.' });
      }
      const userId = nextSeqId_(users, 'userId', 'USR-', 0, 3);
      const salt = randomSalt_();
      const passwordHash = sha256Hex_(salt + ':' + password);
      const today = todayIso_();
      const now = nowTs_();
      sheet.appendRow([userId, fullName, email, role, passwordHash, salt, 'Active', today, now]);
      appendAudit_(body, 'Account Created', userId, email, role, 'Vercel Web App', 'Success');
      SpreadsheetApp.flush();
      return jsonOut_({
        ok: true,
        user: { userId: userId, fullName: fullName, email: email, role: role, lastLogin: now }
      });
    }

    if (action === 'login') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!email || !password) return jsonOut_({ ok: false, error: 'Email and password are required.' });
      const sheet = getAuthSheet_(body, USERS_TAB);
      const users = readUsers_(sheet);
      const user = users.find(function (u) { return u.email === email; });
      if (!user) {
        appendAudit_(body, 'Sign In Attempt', '—', email, '—', 'Vercel Web App', 'Failed');
        return jsonOut_({ ok: false, error: 'No account found with this email in the Users spreadsheet.' });
      }
      if (sha256Hex_(user.salt + ':' + password) !== user.passwordHash) {
        appendAudit_(body, 'Sign In Attempt', user.userId, email, user.role, 'Vercel Web App', 'Failed');
        return jsonOut_({ ok: false, error: 'Invalid password. Please check your credentials and try again.' });
      }
      if (user.status.toLowerCase() !== 'active') {
        appendAudit_(body, 'Blocked Suspended User', user.userId, email, user.role, 'Vercel Web App', 'Failed');
        return jsonOut_({ ok: false, error: 'This account is suspended in the Users spreadsheet.' });
      }
      const now = nowTs_();
      sheet.getRange(user.rowNumber, 9).setValue(now);
      appendAudit_(body, 'Sign In', user.userId, user.email, user.role, 'Vercel Web App', 'Success');
      SpreadsheetApp.flush();
      return jsonOut_({
        ok: true,
        user: { userId: user.userId, fullName: user.fullName, email: user.email, role: user.role, lastLogin: now }
      });
    }

    if (action === 'logout') {
      appendAudit_(body, 'Sign Out', body.userId || '—', body.email || '—', body.role || '—', 'Vercel Web App', 'Success');
      return jsonOut_({ ok: true });
    }

    /* ---- OPERATIONS ERP ACTIONS ---- */
    const ss = openBook_(body);

    if (action === 'getData') {
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, data: readAllData_(ss) });
    }

    if (action === 'createCustomer') {
      const fullName = String(body.fullName || '').trim();
      if (!fullName) return jsonOut_({ ok: false, error: 'Customer name is required.' });
      const sheet = getTab_(ss, 'Customers');
      const state = readAllData_(ss);
      const nextRow = Math.max(2, state.customers.reduce(function (m, c) { return Math.max(m, c.rowNumber); }, 1) + 1);
      const customerId = nextSeqId_(state.customers, 'customerId', 'CUS-', 200, 0);
      sheet.getRange(nextRow, 1, 1, 11).setValues([[
        customerId, fullName, String(body.company || '').trim(), String(body.email || '').trim(),
        safeText_(body.phone), String(body.gstin || '').trim(), String(body.billingAddress || '').trim(),
        String(body.city || '').trim(),
        '=COUNTIF(Orders!$C$2:$C$500,A' + nextRow + ')',
        '=SUMIF(Orders!$C$2:$C$500,A' + nextRow + ',Orders!$I$2:$I$500)',
        todayIso_()
      ]]);
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, customerId: customerId, data: readAllData_(ss) });
    }

    if (action === 'updateCustomer') {
      const targetId = String(body.customerId || '').trim().toUpperCase();
      const state = readAllData_(ss);
      const cust = state.customers.find(function (c) { return c.customerId.toUpperCase() === targetId; });
      if (!cust) return jsonOut_({ ok: false, error: 'Customer ' + targetId + ' not found.' });
      const r = cust.rowNumber;
      getTab_(ss, 'Customers').getRange(r, 1, 1, 11).setValues([[
        cust.customerId,
        String(body.fullName !== undefined ? body.fullName : cust.fullName).trim(),
        String(body.company !== undefined ? body.company : cust.company).trim(),
        String(body.email !== undefined ? body.email : cust.email).trim(),
        safeText_(body.phone !== undefined ? body.phone : cust.phone),
        String(body.gstin !== undefined ? body.gstin : cust.gstin).trim(),
        String(body.billingAddress !== undefined ? body.billingAddress : cust.billingAddress).trim(),
        String(body.city !== undefined ? body.city : cust.city).trim(),
        '=COUNTIF(Orders!$C$2:$C$500,A' + r + ')',
        '=SUMIF(Orders!$C$2:$C$500,A' + r + ',Orders!$I$2:$I$500)',
        cust.createdAt || todayIso_()
      ]]);
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, customerId: cust.customerId, data: readAllData_(ss) });
    }

    if (action === 'createInventory') {
      const name = String(body.name || '').trim();
      if (!name) return jsonOut_({ ok: false, error: 'Product name is required.' });
      const state = readAllData_(ss);
      const sku = String(body.sku || nextSeqId_(state.inventory, 'sku', 'INV-', 1000, 0)).trim().toUpperCase();
      if (state.inventory.some(function (i) { return i.sku.toUpperCase() === sku; })) {
        return jsonOut_({ ok: false, error: 'SKU ' + sku + ' already exists.' });
      }
      const nextRow = Math.max(2, state.inventory.reduce(function (m, i) { return Math.max(m, i.rowNumber); }, 1) + 1);
      getTab_(ss, 'Inventory').getRange(nextRow, 1, 1, 10).setValues([[
        sku, name, String(body.category || 'General').trim(),
        num_(body.unitPrice, 0), num_(body.costPrice, 0),
        Math.max(0, Math.floor(num_(body.stockQty, 0))),
        Math.max(0, Math.floor(num_(body.reorderLevel, 5))),
        '=IF(F' + nextRow + '<=0,"Out of Stock",IF(F' + nextRow + '<=G' + nextRow + ',"Low Stock","In Stock"))',
        String(body.supplier || '').trim(), todayIso_()
      ]]);
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, sku: sku, data: readAllData_(ss) });
    }

    if (action === 'updateInventory') {
      const targetSku = String(body.sku || '').trim().toUpperCase();
      const state = readAllData_(ss);
      const item = state.inventory.find(function (i) { return i.sku.toUpperCase() === targetSku; });
      if (!item) return jsonOut_({ ok: false, error: 'SKU ' + targetSku + ' not found.' });
      const r = item.rowNumber;
      getTab_(ss, 'Inventory').getRange(r, 1, 1, 10).setValues([[
        item.sku,
        String(body.name !== undefined ? body.name : item.name).trim(),
        String(body.category !== undefined ? body.category : item.category).trim(),
        num_(body.unitPrice, item.unitPrice), num_(body.costPrice, item.costPrice),
        Math.max(0, Math.floor(num_(body.stockQty, item.stockQty))),
        Math.max(0, Math.floor(num_(body.reorderLevel, item.reorderLevel))),
        '=IF(F' + r + '<=0,"Out of Stock",IF(F' + r + '<=G' + r + ',"Low Stock","In Stock"))',
        String(body.supplier !== undefined ? body.supplier : item.supplier).trim(), todayIso_()
      ]]);
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, sku: item.sku, data: readAllData_(ss) });
    }

    if (action === 'createOrder') {
      const state = readAllData_(ss);
      const created = createOrderInternal_(ss, state, body);
      SpreadsheetApp.flush();
      return jsonOut_({
        ok: true, orderId: created.orderId, invoiceId: created.invoiceId,
        grandTotal: created.grandTotal, data: readAllData_(ss)
      });
    }

    if (action === 'updateOrderStatus') {
      const orderId = String(body.orderId || '').trim().toUpperCase();
      const state = readAllData_(ss);
      const ord = state.orders.find(function (o) { return o.orderId.toUpperCase() === orderId; });
      if (!ord) return jsonOut_({ ok: false, error: 'Order ' + orderId + ' not found.' });
      const sheet = getTab_(ss, 'Orders');
      if (body.orderStatus) sheet.getRange(ord.rowNumber, 10).setValue(String(body.orderStatus));
      if (body.paymentStatus) sheet.getRange(ord.rowNumber, 11).setValue(String(body.paymentStatus));
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, orderId: ord.orderId, data: readAllData_(ss) });
    }

    if (action === 'recordPayment') {
      const invoiceId = String(body.invoiceId || '').trim().toUpperCase();
      const amt = num_(body.amount, 0);
      if (amt <= 0) return jsonOut_({ ok: false, error: 'Payment amount must be greater than zero.' });
      const state = readAllData_(ss);
      const inv = state.invoices.find(function (i) { return i.invoiceId.toUpperCase() === invoiceId; });
      if (!inv) return jsonOut_({ ok: false, error: 'Invoice ' + invoiceId + ' not found.' });
      const newPaid = Math.min(inv.totalAmount, Math.round((inv.amountPaid + amt) * 100) / 100);
      const status = newPaid >= inv.totalAmount ? 'Paid' : 'Partial';
      getTab_(ss, 'Invoices').getRange(inv.rowNumber, 14).setValue(newPaid);
      const ord = state.orders.find(function (o) { return o.orderId === inv.orderId; });
      if (ord) getTab_(ss, 'Orders').getRange(ord.rowNumber, 11).setValue(status);
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, invoiceId: inv.invoiceId, amountPaid: newPaid, status: status, data: readAllData_(ss) });
    }

    if (action === 'submitForm') {
      const customerName = String(body.customerName || '').trim();
      const email = String(body.email || '').trim();
      const productSku = String(body.productSku || '').trim();
      if (!customerName || !email || !productSku) {
        return jsonOut_({ ok: false, error: 'Customer name, email, and product are required.' });
      }
      const state = readAllData_(ss);
      const qty = Math.max(1, parseInt(body.quantity || 1, 10));
      const invItem = state.inventory.find(function (i) {
        return i.sku.toUpperCase() === productSku.split(' - ')[0].trim().toUpperCase();
      });
      const productDisplay = invItem ? (invItem.sku + ' - ' + invItem.name) : productSku;
      const sheet = getTab_(ss, 'Form_Responses');
      const nextRow = Math.max(2, state.formResponses.reduce(function (m, f) { return Math.max(m, f.rowNumber); }, 1) + 1);
      const responseId = nextSeqId_(state.formResponses, 'responseId', 'FRM-', 9000, 0);
      sheet.getRange(nextRow, 1, 1, 14).setValues([[
        nowTs_(), responseId, customerName, String(body.company || '').trim(),
        email, safeText_(body.phone), String(body.billingAddress || '').trim(),
        String(body.city || '').trim(), String(body.gstin || '').trim(),
        productDisplay, qty, String(body.paymentMethod || 'Net-15 Invoice').trim(),
        String(body.notes || '').trim(), 'Pending'
      ]]);
      let syncedOrder = null;
      if (body.autoSync !== false) {
        const refreshed = readAllData_(ss);
        const created = createOrderInternal_(ss, refreshed, {
          customerName: customerName, customerEmail: email, company: body.company,
          phone: body.phone, gstin: body.gstin, billingAddress: body.billingAddress,
          city: body.city, items: [{ sku: productDisplay, quantity: qty }],
          source: 'Google Form', formResponseId: responseId,
          notes: String(body.paymentMethod || 'Net-15 Invoice') + (body.notes ? ' — ' + body.notes : '')
        });
        sheet.getRange(nextRow, 14).setValue('Synced (' + created.orderId + ')');
        syncedOrder = { orderId: created.orderId, invoiceId: created.invoiceId };
      }
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, responseId: responseId, syncedOrder: syncedOrder, data: readAllData_(ss) });
    }

    if (action === 'syncForms') {
      const state = readAllData_(ss);
      const sheet = getTab_(ss, 'Form_Responses');
      const pending = state.formResponses.filter(function (f) { return f.syncStatus.toLowerCase() === 'pending'; });
      const results = [];
      const errors = [];
      pending.forEach(function (row) {
        try {
          const created = createOrderInternal_(ss, state, {
            customerName: row.customerName, customerEmail: row.email, company: row.company,
            phone: row.phone, gstin: row.gstin, billingAddress: row.billingAddress,
            city: row.city, items: [{ sku: row.productSkuRaw, quantity: row.quantity }],
            source: 'Google Form', formResponseId: row.responseId,
            notes: (row.paymentMethod || '') + (row.notes ? ' — ' + row.notes : '')
          });
          sheet.getRange(row.rowNumber, 14).setValue('Synced (' + created.orderId + ')');
          results.push({ responseId: row.responseId, orderId: created.orderId, invoiceId: created.invoiceId });
        } catch (err) {
          errors.push({ responseId: row.responseId, error: err.message || String(err) });
        }
      });
      SpreadsheetApp.flush();
      return jsonOut_({ ok: true, syncedCount: results.length, results: results, errors: errors, data: readAllData_(ss) });
    }

    return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

/* ============================================================================
 * GOOGLE SHEETS CUSTOM MENU & GOOGLE FORM AUTOMATION
 * ============================================================================ */

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Aurelia Ledger')
      .addItem('Sync Pending Form Responses', 'syncPendingFormResponsesFromMenu')
      .addItem('Create Linked Google Form', 'setupEnterpriseOrderForm')
      .addItem('Refresh Form Product Dropdown', 'refreshProductDropdown')
      .addToUi();
  } catch (ignore) {}
}

function syncPendingFormResponsesFromMenu() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = openBook_();
    const state = readAllData_(ss);
    const sheet = getTab_(ss, 'Form_Responses');
    const pending = state.formResponses.filter(function (f) { return f.syncStatus.toLowerCase() === 'pending'; });
    let synced = 0;
    pending.forEach(function (row) {
      const created = createOrderInternal_(ss, state, {
        customerName: row.customerName, customerEmail: row.email, company: row.company,
        phone: row.phone, gstin: row.gstin, billingAddress: row.billingAddress,
        city: row.city, items: [{ sku: row.productSkuRaw, quantity: row.quantity }],
        source: 'Google Form', formResponseId: row.responseId,
        notes: (row.paymentMethod || '') + (row.notes ? ' — ' + row.notes : '')
      });
      sheet.getRange(row.rowNumber, 14).setValue('Synced (' + created.orderId + ')');
      synced++;
    });
    SpreadsheetApp.flush();
    SpreadsheetApp.getActiveSpreadsheet().toast('Synced ' + synced + ' pending form response(s).', 'Aurelia Ledger', 5);
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function setupEnterpriseOrderForm() {
  const ss = openBook_();
  const invRows = getRows_(ss, 'Inventory');
  const productChoices = [];
  for (let i = 1; i < invRows.length; i++) {
    const sku = String(invRows[i][0] || '').trim();
    const name = String(invRows[i][1] || '').trim();
    const stock = num_(invRows[i][5], 0);
    if (sku && name) productChoices.push(sku + ' - ' + name + (stock <= 0 ? ' (Backorder)' : ''));
  }

  const form = FormApp.create('Enterprise Order & Customer Intake Form');
  form.setDescription('Submit customer details and product order requests. Orders sync automatically to Inventory, Customers, Orders, and Invoices.');
  form.setConfirmationMessage('Thank you! Your order request has been received and logged.');
  form.setCollectEmail(false);

  form.addTextItem().setTitle('Customer Full Name').setRequired(true);
  form.addTextItem().setTitle('Company / Organization').setRequired(true);
  form.addTextItem().setTitle('Email Address').setRequired(true);
  form.addTextItem().setTitle('Phone Number').setRequired(true);
  form.addParagraphTextItem().setTitle('Billing Address').setRequired(true);
  form.addTextItem().setTitle('City').setRequired(true);
  form.addTextItem().setTitle('GSTIN (Optional)').setRequired(false);

  const productItem = form.addListItem().setTitle('Product / SKU').setRequired(true);
  productItem.setChoiceValues(productChoices.length ? productChoices : ['INV-1001 - ProBook 14 Business Laptop']);

  form.addTextItem().setTitle('Quantity').setRequired(true).setValidation(
    FormApp.createTextValidation().setHelpText('Enter a positive whole number').requireNumberGreaterThan(0).build()
  );
  form.addListItem().setTitle('Payment Method')
    .setChoiceValues(['NEFT / Bank Transfer', 'UPI / Corporate Card', 'Net-15 Invoice', 'Net-30 Invoice'])
    .setRequired(true);
  form.addParagraphTextItem().setTitle('Order Notes / Delivery Instructions').setRequired(false);

  PropertiesService.getScriptProperties().setProperty('ORDER_FORM_ID', form.getId());
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'handleEnterpriseFormSubmit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('handleEnterpriseFormSubmit').forForm(form).onFormSubmit().create();

  Logger.log('LIVE GOOGLE FORM URL: ' + form.getPublishedUrl());
  Logger.log('EDIT FORM URL: ' + form.getEditUrl());
  return { formId: form.getId(), publishedUrl: form.getPublishedUrl(), editUrl: form.getEditUrl() };
}

function refreshProductDropdown() {
  const formId = PropertiesService.getScriptProperties().getProperty('ORDER_FORM_ID');
  if (!formId) throw new Error('Run setupEnterpriseOrderForm() first.');
  const ss = openBook_();
  const invRows = getRows_(ss, 'Inventory');
  const choices = [];
  for (let i = 1; i < invRows.length; i++) {
    if (invRows[i][0] && invRows[i][1]) choices.push(invRows[i][0] + ' - ' + invRows[i][1]);
  }
  const form = FormApp.openById(formId);
  form.getItems(FormApp.ItemType.LIST).forEach(function (item) {
    if (item.getTitle() === 'Product / SKU') item.asListItem().setChoiceValues(choices);
  });
}

function handleEnterpriseFormSubmit(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = openBook_();
    const map = {};
    e.response.getItemResponses().forEach(function (r) {
      map[r.getItem().getTitle()] = String(r.getResponse() || '').trim();
    });
    const state = readAllData_(ss);
    const respSheet = getTab_(ss, 'Form_Responses');
    const nextRow = Math.max(2, state.formResponses.reduce(function (m, f) { return Math.max(m, f.rowNumber); }, 1) + 1);
    const responseId = nextSeqId_(state.formResponses, 'responseId', 'FRM-', 9000, 0);
    const customerName = map['Customer Full Name'] || 'Unknown Customer';
    const email = map['Email Address'] || '';
    const phone = map['Phone Number'] || '';
    const productChoice = map['Product / SKU'] || '';
    const qty = Math.max(1, parseInt(map['Quantity'] || '1', 10));
    const paymentMethod = map['Payment Method'] || 'Net-15 Invoice';
    const notes = map['Order Notes / Delivery Instructions'] || '';

    respSheet.getRange(nextRow, 1, 1, 14).setValues([[
      nowTs_(), responseId, customerName, map['Company / Organization'] || '',
      email, safeText_(phone), map['Billing Address'] || '', map['City'] || '',
      map['GSTIN (Optional)'] || '', productChoice, qty, paymentMethod, notes, 'Pending'
    ]]);

    const refreshed = readAllData_(ss);
    const created = createOrderInternal_(ss, refreshed, {
      customerName: customerName, customerEmail: email,
      company: map['Company / Organization'] || '', phone: phone,
      gstin: map['GSTIN (Optional)'] || '', billingAddress: map['Billing Address'] || '',
      city: map['City'] || '', items: [{ sku: productChoice, quantity: qty }],
      source: 'Google Form', formResponseId: responseId,
      notes: paymentMethod + (notes ? ' — ' + notes : '')
    });
    respSheet.getRange(nextRow, 14).setValue('Synced (' + created.orderId + ')');
    SpreadsheetApp.flush();
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
