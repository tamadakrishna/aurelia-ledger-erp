const { ensureSheetsExist } = require('../lib/gsheetsClient');

const OPERATIONS_HEADERS = {
  Inventory: [
    'SKU', 'Product Name', 'Category', 'Unit Price (INR)', 'Cost Price (INR)',
    'Stock Qty', 'Reorder Level', 'Stock Status', 'Supplier', 'Updated At',
  ],
  Customers: [
    'Customer ID', 'Full Name', 'Company', 'Email', 'Phone',
    'GSTIN', 'Billing Address', 'City', 'Total Orders', 'Lifetime Value (INR)', 'Created At',
  ],
  Orders: [
    'Order ID', 'Order Date', 'Customer ID', 'Customer Name', 'Items Summary',
    'Subtotal (INR)', 'Tax Rate (%)', 'Discount (INR)', 'Grand Total (INR)',
    'Order Status', 'Payment Status', 'Source', 'Form Response ID', 'Notes',
  ],
  Invoices: [
    'Invoice ID', 'Invoice Date', 'Due Date', 'Order ID', 'Customer ID',
    'Customer Name', 'Customer Email', 'Billing Address', 'GSTIN',
    'Line Items JSON', 'Subtotal (INR)', 'Tax Amount (INR)', 'Total Amount (INR)',
    'Amount Paid (INR)', 'Balance Due (INR)', 'Status',
  ],
  Form_Responses: [
    'Timestamp', 'Response ID', 'Customer Name', 'Company', 'Email',
    'Phone', 'Billing Address', 'City', 'GSTIN', 'Product / SKU',
    'Quantity', 'Payment Method', 'Notes', 'Sync Status',
  ],
  Dashboard_Summary: [
    'Enterprise Metric', 'Value', 'Description',
  ],
};

const AUTH_HEADERS = {
  Users: [
    'User ID', 'Full Name', 'Email', 'Role',
    'Password Hash (SHA-256)', 'Salt', 'Status', 'Created At', 'Last Login',
  ],
  Login_Audit: [
    'Timestamp', 'Event', 'User ID', 'Email', 'Role', 'Channel', 'Status',
  ],
};

async function ensureOperationsSchema(spreadsheetId) {
  return ensureSheetsExist(spreadsheetId, OPERATIONS_HEADERS);
}

async function ensureAuthSchema(authSpreadsheetId) {
  return ensureSheetsExist(authSpreadsheetId, AUTH_HEADERS);
}

module.exports = {
  OPERATIONS_HEADERS,
  AUTH_HEADERS,
  ensureOperationsSchema,
  ensureAuthSchema,
};
