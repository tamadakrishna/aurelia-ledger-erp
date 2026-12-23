import { state } from './state.js';
import { esc, toast } from './utils.js';
import { openModal, closeModal } from './modal.js';
import {
  getErpWebAppUrl,
  setErpWebAppUrl,
  callErpWebApp,
  loadErpAppsScript,
  loadData,
  isStaticMode,
  api,
} from './api.js';
import { renderCurrentView } from './router.js';

export async function openConnectErpSheetModal() {
  const cfg = state.data?.config || window.__SEED_DATA__?.config || {};
  const sheetUrl = cfg.spreadsheetUrl || 'https://docs.google.com/spreadsheets/d/1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0/edit';
  const currentUrl = getErpWebAppUrl();
  const scriptCode = await loadErpAppsScript();

  openModal({
    title: 'Connect Live Operations Google Sheet Sync',
    wide: true,
    bodyHtml: `
      <p style="margin-top:0;font-size:13px;color:var(--text-secondary);">
        Connect <strong>Add Customer</strong>, <strong>Inventory</strong>, <strong>Orders</strong>, and <strong>Invoices</strong>
        directly to <a href="${esc(sheetUrl)}" target="_blank" rel="noopener noreferrer"><strong>${esc(cfg.spreadsheetTitle || 'your Google Spreadsheet')} ↗</strong></a>
        from Vercel (100% free, zero API keys):
      </p>
      <ol class="step-list">
        <li>Open <a href="${esc(sheetUrl)}" target="_blank" rel="noopener noreferrer">your Operations Google Sheet ↗</a> → <strong>Extensions → Apps Script</strong>.</li>
        <li>Paste the script below, click <strong>Save</strong>, then click <strong>Deploy → New deployment</strong>.</li>
        <li>Select type <strong>Web app</strong>, set <strong>Execute as: Me</strong> and <strong>Who has access: Anyone</strong>, then click <strong>Deploy</strong>.</li>
        <li>Copy the generated URL ending in <code class="mono">/exec</code> and paste it below.</li>
      </ol>
      <div style="display:flex;gap:8px;margin:12px 0 6px;">
        <button type="button" class="btn btn-secondary btn-sm" id="modal-copy-erp-gs">Copy ErpSheetWebApp.gs</button>
        <button type="button" class="btn btn-secondary btn-sm" id="modal-dl-erp-gs">Download .gs</button>
        <a href="${esc(sheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Open Sheet ↗</a>
      </div>
      <pre class="code-box" style="max-height:170px;">${esc(scriptCode.slice(0, 1200))}\n// … click Copy or Download for the complete script</pre>
      <div class="form-field" style="margin-top:16px;">
        <label class="form-label" for="erp-webapp-input">Deployed Google Apps Script Web App URL (ends with <code>/exec</code>)</label>
        <input class="text-input mono" id="erp-webapp-input" placeholder="https://script.google.com/macros/s/AKfycb.../exec" value="${esc(currentUrl)}" />
      </div>
      <div id="erp-webapp-status" style="margin-top:8px;font-size:12.5px;"></div>
    `,
    footerHtml: `
      ${currentUrl ? '<button type="button" class="btn btn-ghost" id="modal-clear-erp-url">Disconnect</button>' : ''}
      <button type="button" class="btn btn-secondary" data-close-modal>Close</button>
      <button type="button" class="btn btn-primary" id="modal-test-erp-url">Test &amp; Enable Live Sync</button>
    `,
    onMount(modal) {
      modal.querySelector('#modal-copy-erp-gs').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(scriptCode);
          toast('Copied ErpSheetWebApp.gs to clipboard!', 'success');
        } catch {
          toast('Could not auto-copy — use Download .gs instead.', 'error');
        }
      });
      modal.querySelector('#modal-dl-erp-gs').addEventListener('click', () => {
        const blob = new Blob([scriptCode], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'ErpSheetWebApp.gs';
        a.click();
        URL.revokeObjectURL(a.href);
        toast('Downloaded ErpSheetWebApp.gs', 'success');
      });
      modal.querySelector('#modal-clear-erp-url')?.addEventListener('click', () => {
        setErpWebAppUrl('');
        closeModal();
        renderCurrentView();
        toast('Disconnected Operations Sheet Live Sync URL.', 'info');
      });
      modal.querySelector('#modal-test-erp-url').addEventListener('click', async () => {
        const url = modal.querySelector('#erp-webapp-input').value.trim();
        const statusDiv = modal.querySelector('#erp-webapp-status');
        const btn = modal.querySelector('#modal-test-erp-url');
        if (!url || !url.startsWith('https://script.google.com/')) {
          statusDiv.innerHTML = '<span style="color:var(--danger-ink)">Enter a valid https://script.google.com/macros/s/.../exec URL.</span>';
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Testing connection…';
        statusDiv.innerHTML = '<span style="color:var(--text-muted)">Verifying access to Google Spreadsheet…</span>';
        try {
          const health = await callErpWebApp({ action: 'health' }, url);
          setErpWebAppUrl(url);
          if (!isStaticMode() && state.data?.config) {
            try { await api('/api/config', { method: 'PUT', body: JSON.stringify({ erpWebAppUrl: url }) }); } catch { /* ignore */ }
          }
          toast(`Live Sync active! Connected to ${health.title} (${health.customerCount ?? 0} customers).`, 'success');
          closeModal();
          await loadData(true);
        } catch (err) {
          statusDiv.innerHTML = `<span style="color:var(--danger-ink)">${esc(err.message)}</span>`;
        } finally {
          btn.disabled = false;
          btn.textContent = 'Test & Enable Live Sync';
        }
      });
    },
  });
}
