import { state } from '../state.js';
import { fmtINR, esc } from '../utils.js';
import { isLiveSheetConnected } from '../api.js';
import { openCustomerModal, openCustomerOrdersModal } from '../modals.js';
import { openConnectErpSheetModal } from '../erpSyncModal.js';

export function renderCustomers(el) {
  const { customers } = state.data;
  const liveConnected = isLiveSheetConnected();
  const q = state.filters.custSearch.toLowerCase();
  const filtered = customers.filter((c) =>
    !q || [c.customerId, c.fullName, c.company, c.email, c.gstin, c.city].some((v) => String(v || '').toLowerCase().includes(q))
  );

  el.innerHTML = `
    ${!liveConnected ? `
      <div class="alert-strip">
        <div><strong>Browser-only mode:</strong> New customers are currently saved only in this browser, not in your Google Spreadsheet. Connect the free Apps Script Web App to write straight to Google Sheets.</div>
        <button class="btn btn-primary btn-sm" id="cust-connect-sheet-btn">Connect Live Sheet</button>
      </div>
    ` : ''}
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="cust-search" placeholder="Search name, company, GSTIN, city…" value="${esc(state.filters.custSearch)}" />
          <span style="font-size:12px;color:var(--text-muted)">${filtered.length} account${filtered.length === 1 ? '' : 's'}</span>
        </div>
        <button class="btn btn-primary btn-sm" id="cust-add-btn">+ Add Customer</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Name &amp; Company</th>
              <th>Contact</th>
              <th>GSTIN / City</th>
              <th class="num">Orders</th>
              <th class="num">LTV</th>
              <th class="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="7"><div class="empty-state">No customers match your search.</div></td></tr>` :
              filtered.map((c) => `
                <tr>
                  <td class="mono nowrap" style="font-weight:600">${esc(c.customerId)}</td>
                  <td><div class="cell-primary">${esc(c.fullName)}</div><div class="cell-secondary">${esc(c.company || 'Individual')}</div></td>
                  <td><div style="font-size:12px;">${esc(c.email || '—')}</div><div class="cell-secondary mono nowrap">${esc(c.phone || '—')}</div></td>
                  <td><div class="mono nowrap" style="font-size:11.5px;color:var(--text-secondary)">${esc(c.gstin || '—')}</div><div class="cell-secondary">${esc(c.city || '—')}</div></td>
                  <td class="num mono nowrap" style="font-weight:600">${c.totalOrders}</td>
                  <td class="num mono nowrap" style="font-weight:700">${fmtINR(c.lifetimeValue, true)}</td>
                  <td class="num nowrap">
                    <button class="btn btn-ghost btn-sm" data-cust-orders="${esc(c.customerId)}">Orders</button>
                    <button class="btn btn-secondary btn-sm" data-edit-cust="${esc(c.customerId)}">Edit</button>
                  </td>
                </tr>
              `).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#cust-connect-sheet-btn')?.addEventListener('click', openConnectErpSheetModal);
  el.querySelector('#cust-search').addEventListener('input', (e) => {
    state.filters.custSearch = e.target.value;
    renderCustomers(el);
    el.querySelector('#cust-search').focus();
    el.querySelector('#cust-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelector('#cust-add-btn').addEventListener('click', () => openCustomerModal(null));
  el.querySelectorAll('[data-edit-cust]').forEach((b) => {
    const cust = state.data.customers.find((c) => c.customerId === b.dataset.editCust);
    b.addEventListener('click', () => openCustomerModal(cust));
  });
  el.querySelectorAll('[data-cust-orders]').forEach((b) => {
    b.addEventListener('click', () => openCustomerOrdersModal(b.dataset.custOrders));
  });
}
