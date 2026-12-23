import { state } from '../state.js';
import { fmtINR, esc, badgeClass } from '../utils.js';
import { buildCategoryBarSvg, buildOrderStatusDonut } from '../charts.js';
import { openInvoiceModal } from '../modals.js';
import { switchView } from '../router.js';
import { handleSyncPendingForms } from './forms.js';

export function renderOverview(el) {
  const { kpis, orders, inventory, config } = state.data;
  const recentOrders = [...orders].reverse().slice(0, 6);
  const lowStockItems = inventory.filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock');

  el.innerHTML = `
    ${kpis.pendingFormResponses > 0 ? `
      <div class="alert-strip info">
        <div><strong>${kpis.pendingFormResponses} pending Google Form ${kpis.pendingFormResponses === 1 ? 'response' : 'responses'}</strong> awaiting sync into Customers, Orders, Inventory, and Invoices.</div>
        <button class="btn btn-primary btn-sm" id="ov-sync-forms-btn">Sync Now</button>
      </div>
    ` : ''}

    ${lowStockItems.length > 0 ? `
      <div class="alert-strip">
        <div><strong>Stock Alert:</strong> ${lowStockItems.length} ${lowStockItems.length === 1 ? 'SKU is' : 'SKUs are'} low or out of stock (${esc(lowStockItems.map((i) => i.sku).join(', '))}).</div>
        <button class="btn btn-secondary btn-sm" id="ov-view-lowstock">Review Inventory</button>
      </div>
    ` : ''}

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Gross Order Revenue</div>
        <div class="kpi-value">${fmtINR(kpis.grossRevenue, true)}</div>
        <div class="kpi-meta good"><strong>${fmtINR(kpis.collectedPayments, true)}</strong> collected across ${kpis.paidInvoices} paid invoices</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Outstanding Receivables</div>
        <div class="kpi-value">${fmtINR(kpis.outstandingReceivables, true)}</div>
        <div class="kpi-meta ${kpis.overdueInvoices > 0 ? 'bad' : 'good'}"><strong>${kpis.overdueInvoices} overdue</strong> invoice${kpis.overdueInvoices === 1 ? '' : 's'} needing follow-up</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Inventory Valuation</div>
        <div class="kpi-value">${fmtINR(kpis.inventoryValuation, true)}</div>
        <div class="kpi-meta">${kpis.totalUnits} units across <strong>${kpis.totalSkus} SKUs</strong></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Orders &amp; Form Intake</div>
        <div class="kpi-value">${kpis.totalOrders} <span style="font-size:14px;font-weight:600;color:var(--text-muted)">orders</span></div>
        <div class="kpi-meta">${kpis.totalCustomers} customers · <strong>${kpis.formOrderCount}</strong> from Google Forms</div>
      </div>
    </div>

    <div class="grid-2-wide">
      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Inventory Valuation by Category</h3>
            <div class="panel-subtitle">Computed live from your Inventory sheet</div>
          </div>
          <a href="${esc(config.spreadsheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">View Sheet ↗</a>
        </div>
        <div class="panel-body">${buildCategoryBarSvg(kpis.categoryBreakdown)}</div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Order Fulfillment Status</h3>
            <div class="panel-subtitle">Across all ${kpis.totalOrders} recorded orders</div>
          </div>
        </div>
        <div class="panel-body">${buildOrderStatusDonut(kpis.orderStatusCounts)}</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Recent Orders</h3>
          <div class="panel-subtitle">Latest activity across Direct &amp; Google Form channels</div>
        </div>
        <div class="toolbar">
          <button class="btn btn-secondary btn-sm" id="ov-open-forms">Google Form Intake</button>
          <button class="btn btn-ghost btn-sm" id="ov-all-orders">All Orders →</button>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>Items</th>
              <th>Source</th>
              <th class="num">Total (GST Incl.)</th>
              <th>Order Status</th>
              <th>Payment</th>
              <th class="num">Invoice</th>
            </tr>
          </thead>
          <tbody>
            ${recentOrders.map((o) => {
              const inv = state.data.invoices.find((i) => i.orderId === o.orderId);
              return `
                <tr>
                  <td class="mono nowrap" style="font-weight:600">${esc(o.orderId)}<div class="cell-secondary">${esc(o.orderDate)}</div></td>
                  <td><div class="cell-primary">${esc(o.customerName)}</div><div class="cell-secondary mono">${esc(o.customerId)}</div></td>
                  <td class="mono" style="font-size:11.8px;color:var(--text-secondary)">${esc(o.itemsSummary)}</td>
                  <td><span class="badge ${o.source === 'Google Form' ? 'badge-info' : 'badge-neutral'}">${esc(o.source)}</span></td>
                  <td class="num mono" style="font-weight:600">${fmtINR(o.grandTotal)}</td>
                  <td><span class="badge ${badgeClass(o.orderStatus)}">${esc(o.orderStatus)}</span></td>
                  <td><span class="badge ${badgeClass(o.paymentStatus)}">${esc(o.paymentStatus)}</span></td>
                  <td class="num">${inv ? `<button class="btn btn-ghost btn-sm" data-view-inv="${esc(inv.invoiceId)}">View PDF</button>` : '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#ov-sync-forms-btn')?.addEventListener('click', handleSyncPendingForms);
  el.querySelector('#ov-view-lowstock')?.addEventListener('click', () => {
    state.filters.invStatus = 'Low Stock';
    switchView('inventory');
  });
  el.querySelector('#ov-open-forms')?.addEventListener('click', () => switchView('forms'));
  el.querySelector('#ov-all-orders')?.addEventListener('click', () => switchView('orders'));
  el.querySelectorAll('[data-view-inv]').forEach((b) =>
    b.addEventListener('click', () => openInvoiceModal(b.dataset.viewInv))
  );
}
