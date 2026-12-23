import { state } from './state.js';
import { fmtINR, esc, badgeClass, toast, amountInWordsINR } from './utils.js';
import { openModal, closeModal } from './modal.js';
import { api, isLiveSheetConnected } from './api.js';
import { updateShellMeta, renderCurrentView } from './router.js';

export function openCreateOrderModal() {
  const { customers, inventory, config } = state.data;
  const lineState = [{ sku: inventory[0]?.sku || '', qty: 1 }];

  function renderLineRows(modal) {
    const wrap = modal.querySelector('#ord-lines-wrap');
    wrap.innerHTML = lineState.map((row, idx) => {
      const prod = inventory.find((i) => i.sku === row.sku);
      const lineTotal = (prod?.unitPrice || 0) * (row.qty || 1);
      return `
        <div class="line-item-row">
          <select class="select-input full" data-line-sku="${idx}">
            ${inventory.map((i) => `<option value="${esc(i.sku)}" ${i.sku === row.sku ? 'selected' : ''}>${esc(i.sku)} — ${esc(i.name)} (${fmtINR(i.unitPrice, true)} · ${i.stockQty} left)</option>`).join('')}
          </select>
          <input class="text-input mono" type="number" min="1" value="${row.qty}" data-line-qty="${idx}" />
          <div class="num mono" style="font-weight:600">${fmtINR(lineTotal, true)}</div>
          <button type="button" class="icon-btn" data-line-del="${idx}" title="Remove item" ${lineState.length === 1 ? 'disabled' : ''}>✕</button>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-line-sku]').forEach((s) => s.addEventListener('change', () => {
      lineState[s.dataset.lineSku].sku = s.value;
      renderLineRows(modal);
    }));
    wrap.querySelectorAll('[data-line-qty]').forEach((inp) => inp.addEventListener('input', () => {
      lineState[inp.dataset.lineQty].qty = Math.max(1, parseInt(inp.value || '1', 10));
      updateTotals(modal);
      renderLineRows(modal);
    }));
    wrap.querySelectorAll('[data-line-del]').forEach((btn) => btn.addEventListener('click', () => {
      lineState.splice(Number(btn.dataset.lineDel), 1);
      renderLineRows(modal);
    }));
    updateTotals(modal);
  }

  function updateTotals(modal) {
    const subtotal = lineState.reduce((sum, r) => {
      const p = inventory.find((i) => i.sku === r.sku);
      return sum + (p?.unitPrice || 0) * (r.qty || 1);
    }, 0);
    const discount = Math.max(0, Number(modal.querySelector('#ord-discount')?.value || 0));
    const taxRate = Number(modal.querySelector('#ord-tax')?.value ?? config.defaultTaxRate);
    const taxable = Math.max(0, subtotal - discount);
    const tax = taxable * (taxRate / 100);
    const total = taxable + tax;
    modal.querySelector('#sum-subtotal').textContent = fmtINR(subtotal);
    modal.querySelector('#sum-discount').textContent = `− ${fmtINR(discount)}`;
    modal.querySelector('#sum-tax').textContent = `${fmtINR(tax)} (${taxRate}% GST)`;
    modal.querySelector('#sum-total').textContent = fmtINR(total);
  }

  openModal({
    title: 'Create New Order & GST Invoice',
    wide: true,
    bodyHtml: `
      <form id="create-order-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label" for="ord-cust">Customer *</label>
          <select class="select-input full" id="ord-cust" required>
            ${customers.map((c) => `<option value="${esc(c.customerId)}">${esc(c.fullName)} — ${esc(c.company || c.city)} (${esc(c.customerId)})</option>`).join('')}
          </select>
        </div>
        <div class="form-field full">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="form-label">Line Items (auto-decrements Inventory stock)</span>
            <button type="button" class="btn btn-ghost btn-sm" id="ord-add-line">+ Add Item</button>
          </div>
          <div class="line-items-box" id="ord-lines-wrap"></div>
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-discount">Discount (INR)</label>
          <input class="text-input mono" type="number" min="0" id="ord-discount" value="0" />
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-tax">GST Rate (%)</label>
          <input class="text-input mono" type="number" min="0" max="28" step="0.5" id="ord-tax" value="${esc(config.defaultTaxRate)}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-initial-pay">Initial Payment Received (INR)</label>
          <input class="text-input mono" type="number" min="0" id="ord-initial-pay" value="0" />
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-notes">Order Notes</label>
          <input class="text-input" id="ord-notes" placeholder="PO reference or delivery notes" />
        </div>
        <div class="form-field full">
          <div class="summary-box">
            <div class="summary-row"><span>Subtotal</span><span class="mono" id="sum-subtotal">₹0.00</span></div>
            <div class="summary-row"><span>Discount</span><span class="mono" id="sum-discount">− ₹0.00</span></div>
            <div class="summary-row"><span>GST Tax</span><span class="mono" id="sum-tax">₹0.00</span></div>
            <div class="summary-row total"><span>Grand Total</span><span class="mono" id="sum-total">₹0.00</span></div>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="ord-cancel">Cancel</button>
      <button class="btn btn-primary" id="ord-save">Create Order &amp; Generate Invoice</button>
    `,
    onMount(modal) {
      renderLineRows(modal);
      modal.querySelector('#ord-add-line').addEventListener('click', () => {
        lineState.push({ sku: inventory[0]?.sku || '', qty: 1 });
        renderLineRows(modal);
      });
      modal.querySelector('#ord-discount').addEventListener('input', () => updateTotals(modal));
      modal.querySelector('#ord-tax').addEventListener('input', () => updateTotals(modal));
      modal.querySelector('#ord-cancel').addEventListener('click', closeModal);
      modal.querySelector('#ord-save').addEventListener('click', async () => {
        const btn = modal.querySelector('#ord-save');
        btn.disabled = true;
        btn.textContent = 'Writing to Google Sheets…';
        try {
          const res = await api('/api/orders', {
            method: 'POST',
            body: JSON.stringify({
              customerId: modal.querySelector('#ord-cust').value,
              items: lineState.map((l) => ({ sku: l.sku, quantity: l.qty })),
              discount: Number(modal.querySelector('#ord-discount').value || 0),
              taxRate: Number(modal.querySelector('#ord-tax').value),
              initialPayment: Number(modal.querySelector('#ord-initial-pay').value || 0),
              notes: modal.querySelector('#ord-notes').value.trim(),
            }),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(
            isLiveSheetConnected()
              ? `Created ${res.orderId} & Invoice ${res.invoiceId} in Google Sheets!`
              : `Saved ${res.orderId} in browser only — connect Live Sync in Settings to write to Google Sheets.`,
            isLiveSheetConnected() ? 'success' : 'info'
          );
          openInvoiceModal(res.invoiceId);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Create Order & Generate Invoice';
        }
      });
    },
  });
}

export function openInventoryModal(existing) {
  const isEdit = Boolean(existing);
  openModal({
    title: isEdit ? `Edit / Restock ${existing.sku}` : 'Add New Inventory SKU',
    bodyHtml: `
      <form class="form-grid" id="inv-modal-form">
        <div class="form-field">
          <label class="form-label" for="m-sku">SKU (auto if blank)</label>
          <input class="text-input mono" id="m-sku" value="${esc(existing?.sku || '')}" ${isEdit ? 'disabled' : ''} placeholder="INV-1013" />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-cat">Category</label>
          <input class="text-input" id="m-cat" value="${esc(existing?.category || 'Accessories')}" />
        </div>
        <div class="form-field full">
          <label class="form-label" for="m-name">Product Name *</label>
          <input class="text-input" id="m-name" required value="${esc(existing?.name || '')}" placeholder="e.g., Enterprise Dock Pro" />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-price">Unit Selling Price (INR)</label>
          <input class="text-input mono" type="number" min="0" step="0.01" id="m-price" value="${esc(existing?.unitPrice ?? '')}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-cost">Cost Price (INR)</label>
          <input class="text-input mono" type="number" min="0" step="0.01" id="m-cost" value="${esc(existing?.costPrice ?? '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-qty">Stock Quantity</label>
          <input class="text-input mono" type="number" min="0" id="m-qty" value="${esc(existing?.stockQty ?? 10)}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-reorder">Reorder Threshold</label>
          <input class="text-input mono" type="number" min="0" id="m-reorder" value="${esc(existing?.reorderLevel ?? 5)}" />
        </div>
        <div class="form-field full">
          <label class="form-label" for="m-supplier">Supplier</label>
          <input class="text-input" id="m-supplier" value="${esc(existing?.supplier || '')}" placeholder="Distributor name" />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="m-cancel">Cancel</button>
      <button class="btn btn-primary" id="m-save">${isEdit ? 'Update SKU in Sheet' : 'Add SKU to Sheet'}</button>
    `,
    onMount(modal) {
      modal.querySelector('#m-cancel').addEventListener('click', closeModal);
      modal.querySelector('#m-save').addEventListener('click', async () => {
        const btn = modal.querySelector('#m-save');
        btn.disabled = true;
        try {
          const payload = {
            sku: modal.querySelector('#m-sku').value.trim(),
            name: modal.querySelector('#m-name').value.trim(),
            category: modal.querySelector('#m-cat').value.trim(),
            unitPrice: Number(modal.querySelector('#m-price').value),
            costPrice: Number(modal.querySelector('#m-cost').value || 0),
            stockQty: Number(modal.querySelector('#m-qty').value),
            reorderLevel: Number(modal.querySelector('#m-reorder').value || 5),
            supplier: modal.querySelector('#m-supplier').value.trim(),
          };
          const res = await api(isEdit ? `/api/inventory/${encodeURIComponent(existing.sku)}` : '/api/inventory', {
            method: isEdit ? 'PUT' : 'POST',
            body: JSON.stringify(payload),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(
            isLiveSheetConnected()
              ? `${isEdit ? 'Updated' : 'Added'} ${res.sku} in Google Sheets!`
              : `Saved ${res.sku} in browser only — connect Live Sync in Settings to write to Google Sheets.`,
            isLiveSheetConnected() ? 'success' : 'info'
          );
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}

export function openCustomerModal(existing) {
  const isEdit = Boolean(existing);
  openModal({
    title: isEdit ? `Edit Customer ${existing.customerId}` : 'Add Customer Account',
    bodyHtml: `
      <form class="form-grid">
        <div class="form-field">
          <label class="form-label" for="c-name">Full Name *</label>
          <input class="text-input" id="c-name" value="${esc(existing?.fullName || '')}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-company">Company</label>
          <input class="text-input" id="c-company" value="${esc(existing?.company || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-email">Email</label>
          <input class="text-input" type="email" id="c-email" value="${esc(existing?.email || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-phone">Phone</label>
          <input class="text-input" id="c-phone" value="${esc(existing?.phone || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-gstin">GSTIN</label>
          <input class="text-input mono" id="c-gstin" value="${esc(existing?.gstin || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-city">City</label>
          <input class="text-input" id="c-city" value="${esc(existing?.city || '')}" />
        </div>
        <div class="form-field full">
          <label class="form-label" for="c-addr">Billing Address</label>
          <textarea class="textarea-input" id="c-addr">${esc(existing?.billingAddress || '')}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="c-cancel">Cancel</button>
      <button class="btn btn-primary" id="c-save">${isEdit ? 'Save Changes' : 'Add Customer'}</button>
    `,
    onMount(modal) {
      const saveBtn = modal.querySelector('#c-save');
      modal.querySelector('#c-cancel').addEventListener('click', closeModal);
      modal.querySelector('form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        saveBtn.click();
      });
      saveBtn.addEventListener('click', async () => {
        const fullName = modal.querySelector('#c-name').value.trim();
        if (!fullName) {
          toast('Customer name is required.', 'error');
          modal.querySelector('#c-name').focus();
          return;
        }
        saveBtn.disabled = true;
        try {
          const payload = {
            fullName,
            company: modal.querySelector('#c-company').value.trim(),
            email: modal.querySelector('#c-email').value.trim(),
            phone: modal.querySelector('#c-phone').value.trim(),
            gstin: modal.querySelector('#c-gstin').value.trim(),
            city: modal.querySelector('#c-city').value.trim(),
            billingAddress: modal.querySelector('#c-addr').value.trim(),
          };
          const res = await api(isEdit ? `/api/customers/${encodeURIComponent(existing.customerId)}` : '/api/customers', {
            method: isEdit ? 'PUT' : 'POST',
            body: JSON.stringify(payload),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(
            isLiveSheetConnected()
              ? `${isEdit ? 'Updated' : 'Created'} ${res.customerId} in Google Sheets!`
              : `Saved ${res.customerId} in browser only — connect Live Sync in Settings to write to Google Sheets.`,
            isLiveSheetConnected() ? 'success' : 'info'
          );
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          saveBtn.disabled = false;
        }
      });
    },
  });
}

export function openCustomerOrdersModal(customerId) {
  const cust = state.data.customers.find((c) => c.customerId === customerId);
  const custOrders = state.data.orders.filter((o) => o.customerId === customerId);
  openModal({
    title: `Order History — ${cust?.fullName || customerId}`,
    wide: true,
    bodyHtml: custOrders.length === 0
      ? '<div class="empty-state">No orders recorded for this customer yet.</div>'
      : `
        <table class="data-table">
          <thead><tr><th>Order</th><th>Date</th><th>Items</th><th class="num">Total</th><th>Status</th><th>Payment</th></tr></thead>
          <tbody>
            ${custOrders.map((o) => `
              <tr>
                <td class="mono" style="font-weight:600">${esc(o.orderId)}</td>
                <td>${esc(o.orderDate)}</td>
                <td class="mono" style="font-size:11.8px;">${esc(o.itemsSummary)}</td>
                <td class="num mono">${fmtINR(o.grandTotal)}</td>
                <td><span class="badge ${badgeClass(o.orderStatus)}">${esc(o.orderStatus)}</span></td>
                <td><span class="badge ${badgeClass(o.paymentStatus)}">${esc(o.paymentStatus)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `,
    footerHtml: '<button class="btn btn-secondary" data-close-modal>Close</button>',
  });
}

export function openInvoiceModal(invoiceId) {
  const inv = state.data.invoices.find((i) => i.invoiceId === invoiceId);
  if (!inv) return;
  const { config } = state.data;
  const halfTax = Math.round((inv.taxAmount / 2) * 100) / 100;
  const taxPct = inv.subtotal > 0 ? Math.round((inv.taxAmount / inv.subtotal) * 1000) / 10 : config.defaultTaxRate;

  openModal({
    title: `Tax Invoice — ${inv.invoiceId}`,
    wide: true,
    bodyHtml: `
      <div class="invoice-paper">
        <div class="inv-top">
          <div>
            <div class="inv-company">${esc(config.companyName)}</div>
            <div style="font-size:12px;color:var(--text-secondary);max-width:340px;margin-top:4px;">${esc(config.companyAddress)}</div>
            <div style="font-size:12px;margin-top:4px;">GSTIN: <strong class="mono">${esc(config.companyGstin)}</strong></div>
            <div style="font-size:12px;color:var(--text-muted);">${esc(config.companyEmail)} · ${esc(config.companyPhone)}</div>
          </div>
          <div>
            <div class="inv-meta-title">TAX INVOICE</div>
            <div style="text-align:right;font-size:12.5px;margin-top:6px;">
              <div>Invoice #: <strong class="mono">${esc(inv.invoiceId)}</strong></div>
              <div>Order Ref: <strong class="mono">${esc(inv.orderId)}</strong></div>
              <div>Issued: <span class="mono">${esc(inv.invoiceDate)}</span></div>
              <div>Due Date: <span class="mono">${esc(inv.dueDate)}</span></div>
              <div style="margin-top:6px;"><span class="badge ${badgeClass(inv.status)}">${esc(inv.status)}</span></div>
            </div>
          </div>
        </div>

        <div class="inv-parties">
          <div>
            <div class="inv-label">Billed To</div>
            <div style="font-weight:700;font-size:14px;">${esc(inv.customerName)}</div>
            <div style="color:var(--text-secondary);margin-top:2px;">${esc(inv.billingAddress || '—')}</div>
            <div style="color:var(--text-secondary);">${esc(inv.customerEmail || '')}</div>
            <div style="margin-top:4px;">GSTIN: <strong class="mono">${esc(inv.gstin || 'Unregistered')}</strong></div>
          </div>
          <div style="text-align:right;">
            <div class="inv-label">Payment Summary</div>
            <div>Invoice Total: <strong class="mono">${fmtINR(inv.totalAmount)}</strong></div>
            <div style="color:var(--success-ink);">Amount Paid: <strong class="mono">${fmtINR(inv.amountPaid)}</strong></div>
            <div style="font-size:14px;margin-top:4px;">Balance Due: <strong class="mono">${fmtINR(inv.balanceDue)}</strong></div>
          </div>
        </div>

        <table class="inv-table">
          <thead>
            <tr>
              <th>#</th>
              <th>SKU</th>
              <th>Item Description</th>
              <th class="num">Qty</th>
              <th class="num">Unit Rate</th>
              <th class="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${inv.lineItems.length ? inv.lineItems.map((li, i) => `
              <tr>
                <td>${i + 1}</td>
                <td class="mono">${esc(li.sku)}</td>
                <td>${esc(li.name)}</td>
                <td class="num mono">${li.qty}</td>
                <td class="num mono">${fmtINR(li.unitPrice)}</td>
                <td class="num mono" style="font-weight:600">${fmtINR(li.qty * li.unitPrice)}</td>
              </tr>
            `).join('') : `
              <tr><td colspan="5">Order ${esc(inv.orderId)} consolidated line item</td><td class="num mono">${fmtINR(inv.subtotal)}</td></tr>
            `}
          </tbody>
        </table>

        <div class="inv-totals-wrap">
          <div class="inv-words">
            <div class="inv-label">Amount in Words</div>
            <strong>${esc(amountInWordsINR(inv.totalAmount))}</strong>
            <div style="margin-top:10px;font-size:11.5px;color:var(--text-muted);">
              Remittance via NEFT/RTGS/UPI to <strong>${esc(config.companyName)}</strong>. Please quote <span class="mono">${esc(inv.invoiceId)}</span> on payment reference.
            </div>
          </div>
          <div class="inv-totals">
            ${(() => {
              const itemsGross = inv.lineItems.reduce((s, li) => s + Number(li.qty || 0) * Number(li.unitPrice || 0), 0);
              const discountAmt = Math.max(0, Math.round((itemsGross - inv.subtotal) * 100) / 100);
              return discountAmt > 0.01 ? `
                <div class="inv-totals-row"><span>Items Subtotal</span><span class="mono">${fmtINR(itemsGross)}</span></div>
                <div class="inv-totals-row" style="color:var(--success-ink);"><span>Discount</span><span class="mono">− ${fmtINR(discountAmt)}</span></div>
              ` : '';
            })()}
            <div class="inv-totals-row"><span>Taxable Subtotal</span><span class="mono">${fmtINR(inv.subtotal)}</span></div>
            <div class="inv-totals-row"><span>CGST (${(taxPct / 2).toFixed(1)}%)</span><span class="mono">${fmtINR(halfTax)}</span></div>
            <div class="inv-totals-row"><span>SGST (${(taxPct / 2).toFixed(1)}%)</span><span class="mono">${fmtINR(inv.taxAmount - halfTax)}</span></div>
            <div class="inv-totals-row grand"><span>Total Amount</span><span class="mono">${fmtINR(inv.totalAmount)}</span></div>
            <div class="inv-totals-row" style="color:var(--success-ink);"><span>Paid to Date</span><span class="mono">${fmtINR(inv.amountPaid)}</span></div>
            <div class="inv-totals-row" style="font-weight:700;"><span>Balance Due</span><span class="mono">${fmtINR(inv.balanceDue)}</span></div>
          </div>
        </div>
      </div>
    `,
    footerHtml: `
      ${inv.balanceDue > 0 ? `<button class="btn btn-success no-print" id="inv-modal-pay">Record Payment</button>` : ''}
      <button class="btn btn-secondary no-print" data-close-modal>Close</button>
      <button class="btn btn-primary no-print" data-print-modal>Print / Save PDF</button>
    `,
    onMount(modal) {
      modal.querySelector('#inv-modal-pay')?.addEventListener('click', () => openRecordPaymentModal(inv.invoiceId));
    },
  });
}

export function openRecordPaymentModal(invoiceId) {
  const inv = state.data.invoices.find((i) => i.invoiceId === invoiceId);
  if (!inv) return;
  openModal({
    title: `Record Payment — ${inv.invoiceId}`,
    bodyHtml: `
      <div style="margin-bottom:14px;font-size:13px;color:var(--text-secondary);">
        Customer: <strong>${esc(inv.customerName)}</strong> · Total: <span class="mono">${fmtINR(inv.totalAmount)}</span> · Current Balance: <strong class="mono">${fmtINR(inv.balanceDue)}</strong>
      </div>
      <div class="form-field">
        <label class="form-label" for="pay-amount">Payment Amount Received (INR)</label>
        <input class="text-input mono" type="number" min="1" max="${inv.balanceDue}" step="0.01" id="pay-amount" value="${inv.balanceDue}" />
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="pay-cancel">Cancel</button>
      <button class="btn btn-success" id="pay-confirm">Save Payment to Google Sheet</button>
    `,
    onMount(modal) {
      modal.querySelector('#pay-cancel').addEventListener('click', closeModal);
      modal.querySelector('#pay-confirm').addEventListener('click', async () => {
        const amt = Number(modal.querySelector('#pay-amount').value);
        const btn = modal.querySelector('#pay-confirm');
        btn.disabled = true;
        try {
          const res = await api(`/api/invoices/${encodeURIComponent(inv.invoiceId)}/payment`, {
            method: 'POST',
            body: JSON.stringify({ amount: amt }),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(`Recorded ${fmtINR(amt)} on ${inv.invoiceId} (${res.status})!`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}
