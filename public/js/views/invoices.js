import { state } from '../state.js';
import { fmtINR, esc, badgeClass } from '../utils.js';
import { openCreateOrderModal, openInvoiceModal, openRecordPaymentModal } from '../modals.js';

export function renderInvoices(el) {
  const { invoices } = state.data;
  const f = state.filters;
  const filtered = [...invoices].reverse().filter((inv) => {
    const q = f.invoiceSearch.toLowerCase();
    const matchQ = !q || [inv.invoiceId, inv.orderId, inv.customerName, inv.gstin].some((v) => String(v || '').toLowerCase().includes(q));
    const matchStatus = f.invoiceStatus === 'All' || inv.status === f.invoiceStatus;
    return matchQ && matchStatus;
  });

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="invoice-search" placeholder="Search invoice #, order #, customer…" value="${esc(f.invoiceSearch)}" />
          <div class="filter-tabs" role="tablist">
            ${['All', 'Paid', 'Partial', 'Sent', 'Overdue'].map((s) =>
              `<button class="filter-tab ${f.invoiceStatus === s ? 'active' : ''}" data-inv-tab="${s}">${s}</button>`
            ).join('')}
          </div>
        </div>
        <button class="btn btn-primary btn-sm" id="invoice-new-order-btn">+ Order &amp; Invoice</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Customer</th>
              <th>Due Date</th>
              <th class="num">Total</th>
              <th class="num">Paid</th>
              <th class="num">Balance</th>
              <th>Status</th>
              <th class="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="8"><div class="empty-state">No invoices match the current filter.</div></td></tr>` :
              filtered.map((inv) => `
                <tr>
                  <td class="nowrap"><div class="mono" style="font-weight:700">${esc(inv.invoiceId)}</div><div class="cell-secondary mono">${esc(inv.orderId)} · ${esc(inv.invoiceDate)}</div></td>
                  <td><div class="cell-primary">${esc(inv.customerName)}</div><div class="cell-secondary mono nowrap">${esc(inv.gstin || 'Unregistered')}</div></td>
                  <td class="mono nowrap">${esc(inv.dueDate)}</td>
                  <td class="num mono nowrap" style="font-weight:600">${fmtINR(inv.totalAmount, true)}</td>
                  <td class="num mono nowrap" style="color:var(--success-ink)">${fmtINR(inv.amountPaid, true)}</td>
                  <td class="num mono nowrap" style="font-weight:700;color:${inv.balanceDue > 0 ? 'var(--text-primary)' : 'var(--text-muted)'}">${fmtINR(inv.balanceDue, true)}</td>
                  <td class="nowrap"><span class="badge ${badgeClass(inv.status)}">${esc(inv.status)}</span></td>
                  <td class="num nowrap">
                    ${inv.balanceDue > 0 ? `<button class="btn btn-success btn-sm" data-pay-inv="${esc(inv.invoiceId)}">Pay</button>` : ''}
                    <button class="btn btn-secondary btn-sm" data-view-inv="${esc(inv.invoiceId)}">PDF</button>
                  </td>
                </tr>
              `).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#invoice-search').addEventListener('input', (e) => {
    state.filters.invoiceSearch = e.target.value;
    renderInvoices(el);
    el.querySelector('#invoice-search').focus();
    el.querySelector('#invoice-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelectorAll('[data-inv-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      state.filters.invoiceStatus = b.dataset.invTab;
      renderInvoices(el);
    })
  );
  el.querySelector('#invoice-new-order-btn').addEventListener('click', openCreateOrderModal);
  el.querySelectorAll('[data-view-inv]').forEach((b) =>
    b.addEventListener('click', () => openInvoiceModal(b.dataset.viewInv))
  );
  el.querySelectorAll('[data-pay-inv]').forEach((b) =>
    b.addEventListener('click', () => openRecordPaymentModal(b.dataset.payInv))
  );
}
