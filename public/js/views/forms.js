import { state } from '../state.js';
import { fmtINR, esc, badgeClass, toast } from '../utils.js';
import { api, ensureAppsScriptLoaded } from '../api.js';
import { updateShellMeta, switchView, renderCurrentView } from '../router.js';

export async function handleSyncPendingForms() {
  try {
    toast('Syncing pending Google Form responses into ERP tabs…');
    const res = await api('/api/forms/sync', { method: 'POST' });
    state.data = res.data;
    updateShellMeta();
    if (res.syncedCount > 0) {
      toast(`Synced ${res.syncedCount} form response(s) into Orders, Customers, Inventory & Invoices!`, 'success');
    } else if (res.errors?.length) {
      toast(`Sync issue: ${res.errors[0].error}`, 'error');
    } else {
      toast('No pending form responses found.');
    }
    renderCurrentView();
  } catch (err) {
    toast(err.message, 'error');
  }
}

export async function renderForms(el) {
  const { formResponses, inventory, kpis, config } = state.data;
  const code = await ensureAppsScriptLoaded();
  const embedUrl = config.googleFormUrl
    ? (config.googleFormUrl.includes('embedded=true') ? config.googleFormUrl : `${config.googleFormUrl}${config.googleFormUrl.includes('?') ? '&' : '?'}embedded=true`)
    : '';

  el.innerHTML = `
    <div class="alert-strip ${kpis.pendingFormResponses > 0 ? 'info' : 'success'}">
      <div>
        ${kpis.pendingFormResponses > 0
          ? `<strong>${kpis.pendingFormResponses} pending Google Form submission${kpis.pendingFormResponses === 1 ? '' : 's'}</strong> in the <code>Form_Responses</code> sheet ready to convert into Customer records, Orders, Inventory deductions, and GST Invoices.`
          : `<strong>All Google Form responses are synced!</strong> Submit a new entry below, import a Form CSV, or link your live Google Form via Apps Script.`
        }
      </div>
      <button class="btn ${kpis.pendingFormResponses > 0 ? 'btn-primary' : 'btn-secondary'} btn-sm" id="forms-sync-all-btn" ${kpis.pendingFormResponses === 0 ? 'disabled' : ''}>
        Sync Pending (${kpis.pendingFormResponses})
      </button>
    </div>

    <div class="grid-2">
      <!-- Live In-App Intake Form -->
      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Submit Customer Order (Form Intake)</h3>
            <div class="panel-subtitle">Appends directly to <code>Form_Responses</code> in your Google Sheet</div>
          </div>
        </div>
        <div class="panel-body">
          <form id="intake-form" class="form-grid">
            <div class="form-field">
              <label class="form-label" for="if-name">Customer Full Name *</label>
              <input class="text-input" id="if-name" required placeholder="e.g., Kavya Sharma" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-company">Company / Organization</label>
              <input class="text-input" id="if-company" placeholder="e.g., Zenith Labs Pvt Ltd" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-email">Email Address *</label>
              <input class="text-input" type="email" id="if-email" required placeholder="name@company.in" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-phone">Phone Number</label>
              <input class="text-input" id="if-phone" placeholder="+91 98XXX XXXXX" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="if-address">Billing Address</label>
              <input class="text-input" id="if-address" placeholder="Street, building, area" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-city">City</label>
              <input class="text-input" id="if-city" placeholder="Mumbai / Bengaluru / Pune" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-gstin">GSTIN (Optional)</label>
              <input class="text-input mono" id="if-gstin" placeholder="27AABCM1234F1Z5" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="if-product">Product / SKU *</label>
              <select class="select-input full" id="if-product" required>
                ${inventory.map((i) => `<option value="${esc(i.sku)} - ${esc(i.name)}">${esc(i.sku)} — ${esc(i.name)} (${fmtINR(i.unitPrice, true)} · ${i.stockQty} in stock)</option>`).join('')}
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="if-qty">Quantity *</label>
              <input class="text-input" type="number" id="if-qty" min="1" value="1" required />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-pay">Payment Method</label>
              <select class="select-input full" id="if-pay">
                <option>Net-15 Invoice</option>
                <option>NEFT / Bank Transfer</option>
                <option>UPI / Corporate Card</option>
                <option>Net-30 Invoice</option>
              </select>
            </div>
            <div class="form-field full">
              <label class="form-label" for="if-notes">Notes / Delivery Instructions</label>
              <input class="text-input" id="if-notes" placeholder="Optional PO number or dispatch note" />
            </div>
            <div class="form-field full" style="flex-direction:row;align-items:center;justify-content:space-between;margin-top:4px;">
              <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);cursor:pointer;">
                <input type="checkbox" id="if-autosync" checked />
                Auto-create Customer, Order &amp; GST Invoice immediately
              </label>
              <button type="submit" class="btn btn-primary" id="if-submit-btn">Submit Form Entry</button>
            </div>
          </form>
        </div>
      </div>

      <!-- One-Click Google Form Builder (Apps Script) & CSV Import -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Connect a Real Google Form (1-Click Setup)</h3>
              <div class="panel-subtitle">Pre-wired to Spreadsheet ID <code class="mono">${esc(config.spreadsheetId)}</code></div>
            </div>
            <div class="toolbar">
              <button class="btn btn-secondary btn-sm" id="copy-gas-btn">Copy Script</button>
              <button class="btn btn-primary btn-sm" id="dl-gas-btn">Download .gs</button>
            </div>
          </div>
          <div class="panel-body">
            <ol class="step-list" style="margin-top:0;">
              <li>Open <a href="${esc(config.spreadsheetUrl)}" target="_blank" rel="noopener noreferrer">your Google Spreadsheet ↗</a> and click <strong>Extensions → Apps Script</strong>.</li>
              <li>Paste the script below, save, select <code>setupEnterpriseOrderForm</code>, and click <strong>Run</strong>.</li>
              <li>Open <strong>Execution Log</strong> to get your live shareable Google Form URL. Every submission auto-updates <code>Form_Responses</code>, <code>Customers</code>, <code>Inventory</code>, <code>Orders</code>, and <code>Invoices</code>!</li>
              <li>Optionally paste your Form URL in <a href="#" id="forms-go-settings">Settings</a> to embed it right here.</li>
            </ol>
            <pre class="code-box" id="gas-code-preview">${esc(code.slice(0, 1400))}\n// … click "Copy Script" or "Download .gs" for the full automation script (${code.split('\n').length} lines)</pre>
          </div>
        </div>

        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Import Google Form Responses CSV</h3>
              <div class="panel-subtitle">Bulk-append exported form responses to <code>Form_Responses</code></div>
            </div>
          </div>
          <div class="panel-body">
            <textarea class="textarea-input mono" id="csv-import-input" style="font-size:11.5px;" placeholder="Timestamp,Customer Name,Company,Email,Phone,Billing Address,City,GSTIN,Product / SKU,Quantity,Payment Method,Notes"></textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:10px;flex-wrap:wrap;">
              <input type="file" id="csv-file-input" accept=".csv,text/csv" style="font-size:12px;" />
              <button class="btn btn-secondary btn-sm" id="csv-import-btn">Append to Sheet</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    ${embedUrl ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Embedded Live Google Form</h3>
            <div class="panel-subtitle">Customers submit directly into Google Forms</div>
          </div>
          <a href="${esc(config.googleFormUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open Form in New Tab ↗</a>
        </div>
        <div class="panel-body">
          <iframe src="${esc(embedUrl)}" class="iframe-preview" title="Live Google Form">Loading Google Form…</iframe>
        </div>
      </div>
    ` : ''}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Form Responses Ledger (<code>Form_Responses</code>)</h3>
          <div class="panel-subtitle">${formResponses.length} total submissions captured in Google Sheets</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Response ID</th>
              <th>Customer</th>
              <th>Product / SKU</th>
              <th class="num">Qty</th>
              <th>Payment</th>
              <th>Notes</th>
              <th>Sync Status</th>
            </tr>
          </thead>
          <tbody>
            ${[...formResponses].reverse().map((r) => `
              <tr>
                <td><div class="mono" style="font-weight:600">${esc(r.responseId)}</div><div class="cell-secondary">${esc(r.timestamp)}</div></td>
                <td><div class="cell-primary">${esc(r.customerName)}</div><div class="cell-secondary">${esc(r.company || r.email)}</div></td>
                <td class="mono" style="font-size:11.8px;">${esc(r.productSkuRaw)}</td>
                <td class="num mono" style="font-weight:600">${r.quantity}</td>
                <td>${esc(r.paymentMethod || '—')}</td>
                <td style="color:var(--text-secondary);max-width:190px;">${esc(r.notes || '—')}</td>
                <td><span class="badge ${badgeClass(r.syncStatus)}">${esc(r.syncStatus)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#forms-sync-all-btn')?.addEventListener('click', handleSyncPendingForms);
  el.querySelector('#forms-go-settings')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchView('settings');
  });

  el.querySelector('#copy-gas-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast('Apps Script copied to clipboard!', 'success');
    } catch {
      toast('Could not copy automatically — use Download .gs instead.', 'error');
    }
  });
  el.querySelector('#dl-gas-btn').addEventListener('click', () => {
    const blob = new Blob([code], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'SetupFormsAndSync.gs';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Downloaded SetupFormsAndSync.gs', 'success');
  });

  el.querySelector('#csv-file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { el.querySelector('#csv-import-input').value = String(reader.result || ''); };
    reader.readAsText(file);
  });

  el.querySelector('#csv-import-btn').addEventListener('click', async () => {
    const csv = el.querySelector('#csv-import-input').value.trim();
    if (!csv) return toast('Paste or choose a CSV file first.', 'error');
    const btn = el.querySelector('#csv-import-btn');
    btn.disabled = true;
    try {
      const res = await api('/api/forms/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csv }),
      });
      state.data = res.data;
      updateShellMeta();
      toast(`Imported ${res.importedCount} response row(s) into Google Sheets!`, 'success');
      renderForms(el);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  el.querySelector('#intake-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = el.querySelector('#if-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    try {
      const res = await api('/api/forms/submit', {
        method: 'POST',
        body: JSON.stringify({
          customerName: el.querySelector('#if-name').value.trim(),
          company: el.querySelector('#if-company').value.trim(),
          email: el.querySelector('#if-email').value.trim(),
          phone: el.querySelector('#if-phone').value.trim(),
          billingAddress: el.querySelector('#if-address').value.trim(),
          city: el.querySelector('#if-city').value.trim(),
          gstin: el.querySelector('#if-gstin').value.trim(),
          productSku: el.querySelector('#if-product').value,
          quantity: Number(el.querySelector('#if-qty').value),
          paymentMethod: el.querySelector('#if-pay').value,
          notes: el.querySelector('#if-notes').value.trim(),
          autoSync: el.querySelector('#if-autosync').checked,
        }),
      });
      state.data = res.data;
      updateShellMeta();
      toast(
        res.syncedOrder
          ? `Saved ${res.responseId} → Order ${res.syncedOrder.orderId} & Invoice ${res.syncedOrder.invoiceId}`
          : `Saved ${res.responseId} to Form_Responses (Pending sync)`,
        'success'
      );
      renderForms(el);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Form Entry';
    }
  });
}
