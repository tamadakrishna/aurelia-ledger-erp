import { state } from '../state.js';
import { esc, toast } from '../utils.js';
import { api, loadData } from '../api.js';
import { getAuthWebAppUrl, openConnectAuthSheetModal } from '../auth.js';

export function renderSettings(el) {
  const { config } = state.data;
  el.innerHTML = `
    <div class="grid-2">
      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Billing Entity &amp; GST Configuration</h3>
            <div class="panel-subtitle">Displayed on generated &amp; printable Tax Invoices</div>
          </div>
        </div>
        <div class="panel-body">
          <form id="settings-form" class="form-grid">
            <div class="form-field full">
              <label class="form-label" for="cfg-name">Company Name</label>
              <input class="text-input" id="cfg-name" value="${esc(config.companyName)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-gstin">Company GSTIN</label>
              <input class="text-input mono" id="cfg-gstin" value="${esc(config.companyGstin)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-tax">Default GST Rate (%)</label>
              <input class="text-input mono" type="number" step="0.5" min="0" max="28" id="cfg-tax" value="${esc(config.defaultTaxRate)}" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="cfg-addr">Registered Office Address</label>
              <textarea class="textarea-input" id="cfg-addr">${esc(config.companyAddress)}</textarea>
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-email">Billing Email</label>
              <input class="text-input" id="cfg-email" value="${esc(config.companyEmail)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-phone">Phone</label>
              <input class="text-input" id="cfg-phone" value="${esc(config.companyPhone)}" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="cfg-form-url">Published Google Form URL (for live embed)</label>
              <input class="text-input" id="cfg-form-url" placeholder="https://docs.google.com/forms/d/e/.../viewform" value="${esc(config.googleFormUrl)}" />
            </div>
            <div class="form-field full" style="align-items:flex-end;">
              <button type="submit" class="btn btn-primary">Save Settings</button>
            </div>
          </form>
        </div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Connected Live Google Spreadsheet</h3>
            <div class="panel-subtitle">All records read &amp; write directly to this workbook</div>
          </div>
          <span class="badge badge-success">Connected</span>
        </div>
        <div class="panel-body" style="display:flex;flex-direction:column;gap:14px;">
          <div>
            <div class="form-label">Spreadsheet Title</div>
            <div style="font-weight:700;font-size:15px;margin-top:2px;">${esc(config.spreadsheetTitle)}</div>
          </div>
          <div>
            <div class="form-label">Spreadsheet ID</div>
            <div class="mono" style="margin-top:2px;word-break:break-all;color:var(--text-secondary);">${esc(config.spreadsheetId)}</div>
          </div>
          <div>
            <div class="form-label">Managed Tabs</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
              ${['Inventory', 'Customers', 'Orders', 'Invoices', 'Form_Responses', 'Dashboard_Summary'].map((t) => `<span class="badge badge-neutral mono">${t}</span>`).join('')}
            </div>
          </div>
          ${config.authSpreadsheetUrl ? `
            <div style="border-top:1px solid var(--border);padding-top:14px;margin-top:2px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div class="form-label">Login &amp; Access Spreadsheet</div>
                <span class="badge ${getAuthWebAppUrl() ? 'badge-success' : 'badge-warn'}">${getAuthWebAppUrl() ? 'Live Web App Connected' : 'Setup Web App Sync'}</span>
              </div>
              <div style="font-weight:700;font-size:14px;margin-top:2px;">${esc(config.authSpreadsheetTitle || 'Aurelia Ledger - Login & Access DB')}</div>
              <div class="mono" style="margin-top:2px;font-size:11.5px;word-break:break-all;color:var(--text-secondary);">${esc(config.authSpreadsheetId || '')}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                <span class="badge badge-neutral mono">Users</span>
                <span class="badge badge-neutral mono">Login_Audit</span>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
                <a href="${esc(config.authSpreadsheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open Login Sheet ↗</a>
                <button type="button" class="btn btn-primary btn-sm" id="cfg-connect-auth-sheet">${getAuthWebAppUrl() ? 'Manage Sync URL' : 'Connect Live Sync'}</button>
              </div>
            </div>
          ` : ''}
          <div style="display:flex;gap:10px;padding-top:8px;">
            <a href="${esc(config.spreadsheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Open Google Sheet ↗</a>
            <button class="btn btn-secondary" id="cfg-force-sync">Force Refresh</button>
          </div>
        </div>
      </div>
    </div>
  `;

  el.querySelector('#cfg-connect-auth-sheet')?.addEventListener('click', openConnectAuthSheetModal);
  el.querySelector('#cfg-force-sync').addEventListener('click', () => loadData(true));
  el.querySelector('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const updated = await api('/api/config', {
        method: 'PUT',
        body: JSON.stringify({
          companyName: el.querySelector('#cfg-name').value,
          companyGstin: el.querySelector('#cfg-gstin').value,
          defaultTaxRate: Number(el.querySelector('#cfg-tax').value),
          companyAddress: el.querySelector('#cfg-addr').value,
          companyEmail: el.querySelector('#cfg-email').value,
          companyPhone: el.querySelector('#cfg-phone').value,
          googleFormUrl: el.querySelector('#cfg-form-url').value,
        }),
      });
      state.data.config = updated;
      toast('Settings saved!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}
