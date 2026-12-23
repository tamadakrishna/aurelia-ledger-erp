import { state } from '../state.js';
import { esc, toast, parseSpreadsheetLink } from '../utils.js';
import { api, loadData, isStaticMode, getBackendMode, isLiveSheetConnected } from '../api.js';
import { updateShellMeta } from '../router.js';
import { openConnectErpSheetModal } from '../erpSyncModal.js';

export function renderSettings(el) {
  const { config } = state.data;
  const mode = getBackendMode();
  const live = isLiveSheetConnected();
  const modeLabel = live
    ? (mode === 'sheets-api' ? 'Sheets API v4' : 'Local CLI')
    : 'Browser Only';
  const opsTabs = ['Inventory', 'Customers', 'Orders', 'Invoices', 'Form_Responses', 'Dashboard_Summary'];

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
              <label class="form-label" for="cfg-form-url">Published Form URL (optional live embed)</label>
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
            <h3 class="panel-title">Google Spreadsheet Mapping</h3>
            <div class="panel-subtitle">Server-side Google Sheets API v4 — zero Apps Script needed</div>
          </div>
          <span class="badge ${live ? 'badge-success' : 'badge-warn'}" id="cfg-sheet-badge">${modeLabel}</span>
        </div>
        <div class="panel-body">
          <form id="sheet-map-form" style="display:flex;flex-direction:column;gap:14px;">
            <div class="form-field">
              <label class="form-label" for="cfg-sheet-url">Operations Spreadsheet Link or ID</label>
              <input
                class="text-input mono"
                id="cfg-sheet-url"
                style="font-size:12px;"
                placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                value="${esc(config.spreadsheetUrl || config.spreadsheetId || '')}"
                required
              />
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                Extracted ID: <code class="mono" id="cfg-sheet-id-preview">${esc(config.spreadsheetId || '—')}</code>
              </div>
            </div>

            <div class="form-field">
              <label class="form-label" for="cfg-sheet-title">Display Name (auto-filled when verified)</label>
              <input
                class="text-input"
                id="cfg-sheet-title"
                placeholder="e.g., Acme Corp ERP DB"
                value="${esc(config.spreadsheetTitle || '')}"
              />
            </div>

            <div id="cfg-sheet-feedback" style="font-size:12px;line-height:1.45;" hidden></div>

            <div>
              <div class="form-label">Expected Tabs</div>
              <div id="cfg-tabs-list" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                ${opsTabs.map((t) => `<span class="badge badge-neutral mono">${t}</span>`).join('')}
              </div>
            </div>

            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary btn-sm" id="cfg-test-sheet">Test Connection</button>
              <button type="button" class="btn btn-secondary btn-sm" id="cfg-init-sheet">Initialize Missing Tabs</button>
              <button type="submit" class="btn btn-primary btn-sm" id="cfg-save-sheet">Save &amp; Map Sheet</button>
              <button type="button" class="btn ${live ? 'btn-ghost' : 'btn-success'} btn-sm" id="cfg-server-setup">${live ? 'Server Setup' : 'Configure Server'}</button>
              <a href="${esc(config.spreadsheetUrl || '#')}" id="cfg-open-sheet-link" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Open Sheet ↗</a>
              <button type="button" class="btn btn-ghost btn-sm" id="cfg-force-sync">Refresh</button>
            </div>

            <div style="border-top:1px solid var(--border);padding-top:14px;margin-top:2px;display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <div class="form-label" style="margin:0;">Login &amp; Access Spreadsheet</div>
                <span class="badge ${live ? 'badge-success' : 'badge-warn'}">${live ? 'Server Auth Active' : 'Setup Env Vars'}</span>
              </div>
              <div class="form-field">
                <input
                  class="text-input mono"
                  id="cfg-auth-sheet-url"
                  style="font-size:12px;"
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                  value="${esc(config.authSpreadsheetUrl || config.authSpreadsheetId || '')}"
                />
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                  Extracted ID: <code class="mono" id="cfg-auth-sheet-id-preview">${esc(config.authSpreadsheetId || '—')}</code>
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <span class="badge badge-neutral mono">Users</span>
                <span class="badge badge-neutral mono">Login_Audit</span>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <a href="${esc(config.authSpreadsheetUrl || '#')}" id="cfg-open-auth-sheet-link" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open Login Sheet ↗</a>
                <button type="button" class="btn btn-secondary btn-sm" id="cfg-init-auth-sheet">Init Auth Tabs</button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;

  const urlInput = el.querySelector('#cfg-sheet-url');
  const titleInput = el.querySelector('#cfg-sheet-title');
  const idPreview = el.querySelector('#cfg-sheet-id-preview');
  const feedbackEl = el.querySelector('#cfg-sheet-feedback');
  const tabsList = el.querySelector('#cfg-tabs-list');
  const badgeEl = el.querySelector('#cfg-sheet-badge');
  const openSheetLink = el.querySelector('#cfg-open-sheet-link');

  const authUrlInput = el.querySelector('#cfg-auth-sheet-url');
  const authIdPreview = el.querySelector('#cfg-auth-sheet-id-preview');
  const openAuthLink = el.querySelector('#cfg-open-auth-sheet-link');

  function showFeedback(html, color = 'var(--text-secondary)') {
    feedbackEl.hidden = false;
    feedbackEl.style.color = color;
    feedbackEl.innerHTML = html;
  }

  function refreshPreviews() {
    const opsParsed = parseSpreadsheetLink(urlInput.value);
    idPreview.textContent = opsParsed ? opsParsed.id : 'Invalid link or ID';
    idPreview.style.color = opsParsed ? '' : 'var(--danger-ink)';
    if (opsParsed) openSheetLink.href = opsParsed.url;

    const rawAuth = authUrlInput.value.trim();
    if (!rawAuth) {
      authIdPreview.textContent = '—';
      authIdPreview.style.color = '';
    } else {
      const authParsed = parseSpreadsheetLink(rawAuth);
      authIdPreview.textContent = authParsed ? authParsed.id : 'Invalid link or ID';
      authIdPreview.style.color = authParsed ? '' : 'var(--danger-ink)';
      if (authParsed) openAuthLink.href = authParsed.url;
    }
  }

  urlInput.addEventListener('input', refreshPreviews);
  authUrlInput.addEventListener('input', refreshPreviews);

  el.querySelector('#cfg-test-sheet').addEventListener('click', async () => {
    const parsed = parseSpreadsheetLink(urlInput.value);
    if (!parsed) {
      showFeedback('Paste a valid Google Sheets link (<code>https://docs.google.com/spreadsheets/d/.../edit</code>) or spreadsheet ID.', 'var(--danger-ink)');
      return;
    }
    const btn = el.querySelector('#cfg-test-sheet');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    showFeedback('Verifying backend access and inspecting tabs…', 'var(--text-muted)');

    if (isStaticMode()) {
      badgeEl.className = 'badge badge-info';
      badgeEl.textContent = 'Link Valid';
      showFeedback(
        `Valid Google Sheet ID <code>${esc(parsed.id)}</code>. Set <code>GOOGLE_SERVICE_ACCOUNT_EMAIL</code> and <code>GOOGLE_PRIVATE_KEY</code> on the server to verify live tabs.`,
        'var(--brand)'
      );
      btn.disabled = false;
      btn.textContent = 'Test Connection';
      return;
    }

    try {
      const info = await api('/api/config/test-spreadsheet', {
        method: 'POST',
        body: JSON.stringify({ link: urlInput.value.trim(), type: 'operations' }),
      });
      if (info.title) titleInput.value = info.title;
      tabsList.innerHTML = opsTabs.map((t) => {
        const found = info.tabs.includes(t);
        return `<span class="badge ${found ? 'badge-success' : 'badge-warn'} mono">${found ? '✓ ' : '! '}${esc(t)}</span>`;
      }).join('');
      if (info.missingTabs.length === 0) {
        badgeEl.className = 'badge badge-success';
        badgeEl.textContent = 'Verified';
        showFeedback(`Connected to <strong>${esc(info.title)}</strong> — all ${opsTabs.length} expected tabs found.`, 'var(--success-ink)');
      } else {
        badgeEl.className = 'badge badge-warn';
        badgeEl.textContent = 'Missing Tabs';
        showFeedback(
          `Accessible (<strong>${esc(info.title)}</strong>), missing tab(s): <code>${esc(info.missingTabs.join(', '))}</code>. Click <strong>Initialize Missing Tabs</strong> to create them automatically.`,
          'var(--warn-ink)'
        );
      }
    } catch (err) {
      badgeEl.className = 'badge badge-danger';
      badgeEl.textContent = 'Check Access';
      showFeedback(esc(err.message), 'var(--danger-ink)');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Test Connection';
    }
  });

  async function initSchema(type, inputEl, btn) {
    const parsed = parseSpreadsheetLink(inputEl.value);
    if (!parsed) {
      showFeedback('Enter a valid Google Spreadsheet link or ID first.', 'var(--danger-ink)');
      return;
    }
    if (isStaticMode()) {
      openConnectErpSheetModal();
      return;
    }
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = 'Initializing…';
    try {
      const res = await api('/api/config/init-spreadsheet', {
        method: 'POST',
        body: JSON.stringify({ type, link: parsed.url }),
      });
      const msg = res.createdTabs?.length
        ? `Created tab(s): ${res.createdTabs.join(', ')} with headers!`
        : 'All required tabs & headers already exist!';
      showFeedback(esc(msg), 'var(--success-ink)');
      toast(msg, 'success');
    } catch (err) {
      showFeedback(esc(err.message), 'var(--danger-ink)');
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  }

  el.querySelector('#cfg-init-sheet').addEventListener('click', (e) => initSchema('operations', urlInput, e.currentTarget));
  el.querySelector('#cfg-init-auth-sheet').addEventListener('click', (e) => initSchema('auth', authUrlInput, e.currentTarget));

  el.querySelector('#sheet-map-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const opsParsed = parseSpreadsheetLink(urlInput.value);
    if (!opsParsed) {
      showFeedback('Please enter a valid Operations Google Spreadsheet link or ID.', 'var(--danger-ink)');
      return;
    }
    const rawAuth = authUrlInput.value.trim();
    const authParsed = rawAuth ? parseSpreadsheetLink(rawAuth) : null;
    if (rawAuth && !authParsed) {
      showFeedback('Please enter a valid Login & Access Google Spreadsheet link or ID.', 'var(--danger-ink)');
      return;
    }

    const prevId = config.spreadsheetId;
    const btn = el.querySelector('#cfg-save-sheet');
    btn.disabled = true;
    btn.textContent = 'Saving…';

    try {
      const payload = {
        spreadsheetUrl: opsParsed.url,
        spreadsheetId: opsParsed.id,
        spreadsheetTitle: titleInput.value.trim() || config.spreadsheetTitle,
      };
      if (authParsed) {
        payload.authSpreadsheetUrl = authParsed.url;
        payload.authSpreadsheetId = authParsed.id;
      }

      const updated = await api('/api/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      state.data.config = updated;
      if (window.__SEED_DATA__?.config) {
        Object.assign(window.__SEED_DATA__.config, {
          spreadsheetId: updated.spreadsheetId,
          spreadsheetUrl: updated.spreadsheetUrl,
          spreadsheetTitle: updated.spreadsheetTitle,
          authSpreadsheetId: updated.authSpreadsheetId,
          authSpreadsheetUrl: updated.authSpreadsheetUrl,
        });
      }
      updateShellMeta();

      if (!isStaticMode() && prevId !== updated.spreadsheetId) {
        toast('Spreadsheet mapped! Loading data from the new workbook…', 'success');
        await loadData(true);
      } else {
        toast(
          isStaticMode
            ? `Mapped spreadsheet ${updated.spreadsheetId} locally (set server env vars for live sync).`
            : 'Spreadsheet mapping saved!',
          'success'
        );
        renderSettings(el);
      }
    } catch (err) {
      showFeedback(esc(err.message), 'var(--danger-ink)');
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save & Map Sheet';
    }
  });

  el.querySelector('#cfg-server-setup')?.addEventListener('click', openConnectErpSheetModal);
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
