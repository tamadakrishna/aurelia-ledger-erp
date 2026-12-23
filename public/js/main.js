/* ==========================================================================
   Aurelia Ledger — Enterprise ERP Client Entrypoint (ES Modules)
   Live-synced with Google Spreadsheets & Google Forms intake
   ========================================================================== */

import { closeModal } from './modal.js';
import { loadData } from './api.js';
import { registerViews, switchView } from './router.js';
import { openCreateOrderModal } from './modals.js';
import { bindAuthEvents, checkInitialAuth } from './auth.js';

import { renderOverview } from './views/overview.js';
import { renderOrders } from './views/orders.js';
import { renderInventory } from './views/inventory.js';
import { renderCustomers } from './views/customers.js';
import { renderInvoices } from './views/invoices.js';
import { renderForms } from './views/forms.js';
import { renderSettings } from './views/settings.js';

registerViews({
  overview: renderOverview,
  orders: renderOrders,
  inventory: renderInventory,
  customers: renderCustomers,
  invoices: renderInvoices,
  forms: renderForms,
  settings: renderSettings,
});

function init() {
  bindAuthEvents();
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('btn-refresh').addEventListener('click', () => loadData(true));
  document.getElementById('btn-new-order-global').addEventListener('click', openCreateOrderModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  checkInitialAuth();
}

init();
