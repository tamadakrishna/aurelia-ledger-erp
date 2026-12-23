export const state = {
  data: null,
  currentUser: null,
  activeView: 'overview',
  appsScriptCode: '',
  filters: {
    ordersSearch: '',
    ordersStatus: 'All',
    ordersSource: 'All',
    invSearch: '',
    invCategory: 'All',
    invStatus: 'All',
    custSearch: '',
    invoiceStatus: 'All',
    invoiceSearch: '',
  },
};

export const VIEW_META = {
  overview: { title: 'Overview', subtitle: 'Real-time operational snapshot synced with Google Sheets' },
  orders: { title: 'Orders', subtitle: 'Track fulfillment, sources, and create GST-ready orders' },
  inventory: { title: 'Inventory', subtitle: 'Live SKU stock levels, reorder alerts, and unit margins' },
  customers: { title: 'Customers', subtitle: 'B2B directory with live formula-computed order value' },
  invoices: { title: 'Invoices', subtitle: 'GST tax invoices, payment recording, and printable PDFs' },
  forms: { title: 'Google Forms', subtitle: 'Capture customer orders via Google Forms and sync to Sheets' },
  settings: { title: 'Settings', subtitle: 'Company billing identity, tax defaults, and live links' },
};
