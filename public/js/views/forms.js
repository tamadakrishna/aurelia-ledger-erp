import { state } from '../state.js';
import { fmtINR, esc, badgeClass, toast } from '../utils.js';
import { api, isLiveSheetConnected } from '../api.js';
import { updateShellMeta, switchView, renderCurrentView } from '../router.js';

export async function handleSyncPendingForms() {
  try {
    toast('Syncing pending form responses into ERP tabs…');
    const res = await api('/api/forms/sync', { method: 'POST' });
    state.data = res.data;
    updateShellMeta();
    if (res.syncedCount > 0) {
      toast(
        isLiveSheetConnected()
          ? `Synced ${res.syncedCount} form response(s) into Google Sheets!`
          : `Synced ${res.syncedCount} response(s) in browser demo mode.`,
        isLiveSheetConnected() ? 'success' : 'info'
      );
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
  const webhookUrl = `${window.location.origin}/api/forms/webhook`;
  const schemaUrl = `${window.location.origin}/api/forms/schema`;
  const samplePayload = JSON.stringify({
    customerName: 'Kavya Sharma',
    company: 'Zenith Labs Pvt Ltd',
    email: 'kavya@zenithlabs.in',
    phone: '+91 98200 11223',
    billingAddress: '42 Tech Park Road',
    city: 'Bengaluru',
    gstin: '29AABCZ1234F1Z5',
    productSku: inventory[0] ? `${inventory[0].sku} - ${inventory[0].name}` : 'INV-1001',
    quantity: 2,
    paymentMethod: 'Net-15 Invoice',
    notes: 'PO-2026-88',
    autoSync: true,
  }, null, 2);

  const embedUrl = config.googleFormUrl
    ? (config.googleFormUrl.includes('embedded=true') ? config.googleFormUrl : `${config.googleFormUrl}${config.googleFormUrl.includes('?') ? '&' : '?'}embedded=true`)
    : '';

  el.innerHTML = `
    <div class="alert-strip ${kpis.pendingFormResponses > 0 ? 'info' : 'success'}">
      <div>
        ${kpis.pendingFormResponses > 0
          ? `<strong>${kpis.pendingFormResponses} pending form submission${kpis.pendingFormResponses === 1 ? '' : 's'}</strong> in <code>Form_Responses</code> ready to convert into Customer records, Orders, Inventory deductions, and GST Invoices.`
          : `<strong>All form responses are synced!</strong> Submit a new order below, send JSON to the backend webhook API, or bulk-import CSV exports.`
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
            <div class="panel-subtitle">Writes via backend server straight into <code>Form_Responses</code></div>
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

      <!-- Backend Webhook API & CSV Import -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Backend Form Webhook API (No Apps Script)</h3>
              <div class="panel-subtitle">Connect external forms (Zapier, Make, Tally, Typeform, Google Forms)</div>
            </div>
            <div class="toolbar">
              <button class="btn btn-secondary btn-sm" id="copy-webhook-url">Copy URL</button>
              <button class="btn btn-primary btn-sm" id="copy-webhook-curl">Copy cURL</button>
            </div>
          </div>
          <div class="panel-body">
            <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;">
              <div><strong>Submit Endpoint:</strong> <code class="mono">POST ${esc(webhookUrl)}</code></div>
              <div><strong>Live Product Dropdown Schema:</strong> <code class="mono">GET ${esc(schemaUrl)}</code></div>
              <div style="color:var(--text-muted);">Accepts both camelCase keys and Google Form titles (e.g., <code>Customer Full Name</code>, <code>Product / SKU</code>). Optional env var <code>FORM_WEBHOOK_SECRET</code> protects it via <code>X-Webhook-Secret</code> header.</div>
              <div style="color:var(--text-muted);">Optionally paste a Form URL in <a href="#" id="forms-go-settings">Settings</a> to embed it below.</div>
            </div>
            <pre class="code-box" style="max-height:210px;">${esc(samplePayload)}</pre>
          </div>
        </div>

        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Import Form Responses CSV</h3>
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
            <h3 class="panel-title">Embedded Live Form</h3>
            <div class="panel-subtitle">Customers submit directly into your configured form</div>
          </div>
          <a href="${esc(config.googleFormUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open Form in New Tab ↗</a>
        </div>
        <div class="panel-body">
          <iframe src="${esc(embedUrl)}" class="iframe-preview" title="Live Form">Loading Form…</iframe>
        </div>
      </div>
    ` : ''}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Form Responses Ledger (<code>Form_Responses</code>)</h3>
          <div class="panel-subtitle">${formResponses.length} total submissions captured</div>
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

  el.querySelector('#copy-webhook-url').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      toast('Webhook URL copied!', 'success');
    } catch {
      toast('Could not copy automatically.', 'error');
    }
  });
  el.querySelector('#copy-webhook-curl').addEventListener('click', async () => {
    const cmd = `curl -X POST "${webhookUrl}" -H "Content-Type: application/json" -d '${samplePayload.replace(/\n/g, ' ')}'`;
    try {
      await navigator.clipboard.writeText(cmd);
      toast('Sample cURL copied!', 'success');
    } catch {
      toast('Could not copy automatically.', 'error');
    }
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
      toast(
        isLiveSheetConnected()
          ? `Imported ${res.importedCount} response row(s) into Google Sheets!`
          : `Imported ${res.importedCount} row(s) in browser demo mode.`,
        isLiveSheetConnected() ? 'success' : 'info'
      );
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
        isLiveSheetConnected() ? 'success' : 'info'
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
