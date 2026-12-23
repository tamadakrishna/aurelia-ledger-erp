import { state, VIEW_META } from './state.js';

let viewRenderers = {};

export function registerViews(map) {
  viewRenderers = map;
}

export function updateShellMeta() {
  const { config, kpis } = state.data;
  const link = document.getElementById('sidebar-sheet-link');
  link.href = config.spreadsheetUrl || '#';
  document.getElementById('sidebar-sheet-name').textContent = config.spreadsheetTitle || 'Google Spreadsheet';

  document.getElementById('badge-orders').textContent = kpis.totalOrders;

  const lowBadge = document.getElementById('badge-lowstock');
  lowBadge.textContent = kpis.lowStockCount;
  lowBadge.style.display = kpis.lowStockCount > 0 ? '' : 'none';

  const overdueBadge = document.getElementById('badge-overdue');
  overdueBadge.textContent = kpis.overdueInvoices;
  overdueBadge.style.display = kpis.overdueInvoices > 0 ? '' : 'none';

  const formsBadge = document.getElementById('badge-pending-forms');
  formsBadge.textContent = kpis.pendingFormResponses;
  formsBadge.style.display = kpis.pendingFormResponses > 0 ? '' : 'none';
}

export function switchView(view) {
  state.activeView = view;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  const meta = VIEW_META[view] || VIEW_META.overview;
  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;
  document.getElementById('sidebar').classList.remove('open');
  renderCurrentView();
}

export function renderCurrentView() {
  if (!state.data) return;
  document.querySelectorAll('.view').forEach((el) => { el.hidden = true; });
  const target = document.getElementById(`view-${state.activeView}`);
  target.hidden = false;
  const renderer = viewRenderers[state.activeView];
  if (typeof renderer === 'function') renderer(target);
}
