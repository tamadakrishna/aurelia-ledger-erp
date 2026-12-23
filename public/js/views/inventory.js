import { state } from '../state.js';
import { fmtINR, esc, badgeClass } from '../utils.js';
import { openInventoryModal } from '../modals.js';

export function renderInventory(el) {
  const { inventory } = state.data;
  const f = state.filters;
  const categories = ['All', ...new Set(inventory.map((i) => i.category).filter(Boolean))];
  const filtered = inventory.filter((i) => {
    const q = f.invSearch.toLowerCase();
    const matchQ = !q || [i.sku, i.name, i.category, i.supplier].some((v) => String(v || '').toLowerCase().includes(q));
    const matchCat = f.invCategory === 'All' || i.category === f.invCategory;
    const matchStatus = f.invStatus === 'All' ||
      (f.invStatus === 'Low Stock' ? (i.status === 'Low Stock' || i.status === 'Out of Stock') : i.status === f.invStatus);
    return matchQ && matchCat && matchStatus;
  });

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="inv-search" placeholder="Search SKU, product, supplier…" value="${esc(f.invSearch)}" />
          <select class="select-input" id="inv-cat-filter">
            ${categories.map((c) => `<option value="${esc(c)}" ${f.invCategory === c ? 'selected' : ''}>${esc(c === 'All' ? 'All Categories' : c)}</option>`).join('')}
          </select>
          <div class="filter-tabs" role="tablist">
            ${['All', 'In Stock', 'Low Stock', 'Out of Stock'].map((s) =>
              `<button class="filter-tab ${f.invStatus === s ? 'active' : ''}" data-inv-status="${s}">${s === 'Low Stock' ? 'Needs Restock' : s}</button>`
            ).join('')}
          </div>
        </div>
        <button class="btn btn-primary btn-sm" id="inv-add-btn">+ Add SKU</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Product</th>
              <th class="num">Unit Price</th>
              <th class="num">Cost / Margin</th>
              <th>Stock</th>
              <th>Status</th>
              <th>Supplier</th>
              <th class="num">Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="8"><div class="empty-state">No SKUs match the current filters.</div></td></tr>` :
              filtered.map((item) => {
                const margin = item.unitPrice > 0 ? Math.round(((item.unitPrice - item.costPrice) / item.unitPrice) * 100) : 0;
                const meterPct = Math.min(100, Math.round((item.stockQty / Math.max(item.reorderLevel * 3, 10)) * 100));
                const meterColor = item.status === 'Out of Stock' ? '#dc2626' : item.status === 'Low Stock' ? '#d97706' : '#0d7a5f';
                return `
                  <tr>
                    <td class="mono nowrap" style="font-weight:600">${esc(item.sku)}</td>
                    <td><div class="cell-primary">${esc(item.name)}</div><div class="cell-secondary">${esc(item.category)} · Updated <span class="nowrap">${esc(item.updatedAt || '—')}</span></div></td>
                    <td class="num mono nowrap" style="font-weight:600">${fmtINR(item.unitPrice, true)}</td>
                    <td class="num nowrap"><div class="mono">${fmtINR(item.costPrice, true)}</div><div class="cell-secondary">${margin}% margin</div></td>
                    <td class="nowrap">
                      <div class="mono" style="font-weight:600">${item.stockQty} <span style="color:var(--text-muted);font-weight:400">/ min ${item.reorderLevel}</span></div>
                      <div class="stock-meter"><div class="stock-meter-fill" style="width:${meterPct}%;background:${meterColor}"></div></div>
                    </td>
                    <td class="nowrap"><span class="badge ${badgeClass(item.status)}">${esc(item.status)}</span></td>
                    <td style="color:var(--text-secondary)">${esc(item.supplier || '—')}</td>
                    <td class="num nowrap"><button class="btn btn-secondary btn-sm" data-edit-sku="${esc(item.sku)}">Edit</button></td>
                  </tr>
                `;
              }).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#inv-search').addEventListener('input', (e) => {
    state.filters.invSearch = e.target.value;
    renderInventory(el);
    el.querySelector('#inv-search').focus();
    el.querySelector('#inv-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelector('#inv-cat-filter').addEventListener('change', (e) => {
    state.filters.invCategory = e.target.value;
    renderInventory(el);
  });
  el.querySelectorAll('[data-inv-status]').forEach((b) =>
    b.addEventListener('click', () => {
      state.filters.invStatus = b.dataset.invStatus;
      renderInventory(el);
    })
  );
  el.querySelector('#inv-add-btn').addEventListener('click', () => openInventoryModal(null));
  el.querySelectorAll('[data-edit-sku]').forEach((b) => {
    const item = state.data.inventory.find((i) => i.sku === b.dataset.editSku);
    b.addEventListener('click', () => openInventoryModal(item));
  });
}
