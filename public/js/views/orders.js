import { state } from '../state.js';
import { fmtINR, esc, badgeClass, toast } from '../utils.js';
import { api, isLiveSheetConnected } from '../api.js';
import { openCreateOrderModal, openInvoiceModal } from '../modals.js';
import { updateShellMeta } from '../router.js';

export function renderOrders(el) {
  const { orders } = state.data;
  const f = state.filters;
  const filtered = [...orders].reverse().filter((o) => {
    const q = f.ordersSearch.toLowerCase();
    const matchQ = !q || [o.orderId, o.customerName, o.customerId, o.itemsSummary, o.formResponseId]
      .some((v) => String(v || '').toLowerCase().includes(q));
    const matchStatus = f.ordersStatus === 'All' || o.orderStatus === f.ordersStatus;
    const matchSource = f.ordersSource === 'All' || o.source === f.ordersSource;
    return matchQ && matchStatus && matchSource;
  });

  const statuses = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="orders-search" placeholder="Search order ID, customer, SKU…" value="${esc(f.ordersSearch)}" />
          <select class="select-input" id="orders-status-filter">
            <option value="All">All Statuses</option>
            ${statuses.map((s) => `<option value="${s}" ${f.ordersStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <select class="select-input" id="orders-source-filter">
            <option value="All">All Channels</option>
            <option value="Direct" ${f.ordersSource === 'Direct' ? 'selected' : ''}>Direct</option>
            <option value="Google Form" ${f.ordersSource === 'Google Form' ? 'selected' : ''}>Google Form</option>
          </select>
        </div>
        <button class="btn btn-primary btn-sm" id="orders-create-btn">+ Create Order</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>Items Summary</th>
              <th>Channel</th>
              <th class="num">Subtotal</th>
              <th class="num">Total (GST)</th>
              <th>Status</th>
              <th>Payment</th>
              <th class="num">Bill</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="9"><div class="empty-state">No orders match the current filters.</div></td></tr>` :
              filtered.map((o) => {
                const inv = state.data.invoices.find((i) => i.orderId === o.orderId);
                return `
                  <tr>
                    <td class="nowrap"><div class="mono" style="font-weight:600">${esc(o.orderId)}</div><div class="cell-secondary">${esc(o.orderDate)}</div></td>
                    <td><div class="cell-primary">${esc(o.customerName)}</div><div class="cell-secondary mono nowrap">${esc(o.customerId)}</div></td>
                    <td style="max-width:170px;"><div class="mono" style="font-size:11.3px;">${esc(o.itemsSummary)}</div>${o.notes ? `<div class="cell-secondary">${esc(o.notes)}</div>` : ''}</td>
                    <td class="nowrap">
                      <span class="badge ${o.source === 'Google Form' ? 'badge-info' : 'badge-neutral'}">${esc(o.source)}</span>
                      ${o.formResponseId ? `<div class="cell-secondary mono">${esc(o.formResponseId)}</div>` : ''}
                    </td>
                    <td class="num"><div class="mono">${fmtINR(o.subtotal, true)}</div><div class="cell-secondary">+${o.taxRate}% GST${o.discount ? ` · -${fmtINR(o.discount, true)}` : ''}</div></td>
                    <td class="num mono" style="font-weight:700">${fmtINR(o.grandTotal, true)}</td>
                    <td class="nowrap">
                      <select class="inline-select" data-order-status="${esc(o.orderId)}" aria-label="Status for ${esc(o.orderId)}">
                        ${statuses.map((s) => `<option value="${s}" ${o.orderStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
                      </select>
                    </td>
                    <td class="nowrap"><span class="badge ${badgeClass(o.paymentStatus)}">${esc(o.paymentStatus)}</span></td>
                    <td class="num nowrap">
                      ${inv ? `<button class="btn btn-secondary btn-sm" data-view-inv="${esc(inv.invoiceId)}">PDF</button>` : '—'}
                    </td>
                  </tr>
                `;
              }).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#orders-search').addEventListener('input', (e) => {
    state.filters.ordersSearch = e.target.value;
    renderOrders(el);
    el.querySelector('#orders-search').focus();
    el.querySelector('#orders-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelector('#orders-status-filter').addEventListener('change', (e) => {
    state.filters.ordersStatus = e.target.value;
    renderOrders(el);
  });
  el.querySelector('#orders-source-filter').addEventListener('change', (e) => {
    state.filters.ordersSource = e.target.value;
    renderOrders(el);
  });
  el.querySelector('#orders-create-btn').addEventListener('click', openCreateOrderModal);
  el.querySelectorAll('[data-view-inv]').forEach((b) =>
    b.addEventListener('click', () => openInvoiceModal(b.dataset.viewInv))
  );
  el.querySelectorAll('[data-order-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const orderId = sel.dataset.orderStatus;
      sel.disabled = true;
      try {
        const res = await api(`/api/orders/${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ orderStatus: sel.value }),
        });
        state.data = res.data;
        updateShellMeta();
        toast(
          isLiveSheetConnected()
            ? `${orderId} marked ${sel.value} in Google Sheets`
            : `${orderId} updated in browser only — connect Live Sync in Settings for Google Sheets.`,
          isLiveSheetConnected() ? 'success' : 'info'
        );
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        sel.disabled = false;
      }
    });
  });
}
