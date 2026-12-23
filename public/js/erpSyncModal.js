import { state } from './state.js';
import { esc } from './utils.js';
import { openModal } from './modal.js';
import { getBackendMode } from './api.js';

export function openConnectErpSheetModal() {
  const cfg = state.data?.config || window.__SEED_DATA__?.config || {};
  const opsUrl = cfg.spreadsheetUrl || 'https://docs.google.com/spreadsheets/d/1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0/edit';
  const authUrl = cfg.authSpreadsheetUrl || 'https://docs.google.com/spreadsheets/d/1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc/edit';
  const mode = getBackendMode();

  openModal({
    title: 'Server-Side Google Sheets Setup (No Apps Script)',
    wide: true,
    bodyHtml: `
      <p style="margin-top:0;font-size:13px;color:var(--text-secondary);">
        Aurelia Ledger reads and writes directly to Google Sheets from the <strong>Node.js backend server</strong>
        using the official <strong>Google Sheets API v4</strong> — no Apps Script or manual script redeploys required.
      </p>

      <div class="alert-strip ${mode === 'sheets-api' || mode === 'gsheets-cli' ? 'success' : 'info'}" style="margin-bottom:14px;">
        <div>
          <strong>Current Backend Status:</strong>
          ${mode === 'sheets-api'
            ? 'Connected via Google Sheets API v4 (Service Account)'
            : mode === 'gsheets-cli'
              ? 'Connected via local gsheets CLI'
              : 'Service Account credentials not set yet on this server (Browser demo mode active)'}
        </div>
      </div>

      <ol class="step-list">
        <li>In <strong>Google Cloud Console</strong>, create or select a project and enable the <strong>Google Sheets API</strong>.</li>
        <li>Go to <strong>IAM &amp; Admin → Service Accounts</strong>, create a service account, and download a JSON key (<strong>Keys → Add Key → Create new key → JSON</strong>).</li>
        <li>Share both spreadsheets as <strong>Editor</strong> with the service account's <code>client_email</code>:
          <ul style="margin:6px 0 0;padding-left:18px;">
            <li><a href="${esc(opsUrl)}" target="_blank" rel="noopener noreferrer">Operations Spreadsheet ↗</a></li>
            <li><a href="${esc(authUrl)}" target="_blank" rel="noopener noreferrer">Login &amp; Access Spreadsheet ↗</a></li>
          </ul>
        </li>
        <li>Add these environment variables in <strong>Vercel → Settings → Environment Variables</strong> (or local <code>.env</code>), then redeploy:</li>
      </ol>

      <pre class="code-box" style="max-height:170px;">GOOGLE_SERVICE_ACCOUNT_EMAIL=your-service-account@your-project.iam.gserviceaccount.com
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----\\n"
OPERATIONS_SPREADSHEET_ID=${esc(cfg.spreadsheetId || '1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0')}
AUTH_SPREADSHEET_ID=${esc(cfg.authSpreadsheetId || '1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc')}
SESSION_SECRET=change-this-to-a-long-random-secret
FORM_WEBHOOK_SECRET=optional-secret-for-external-form-webhooks</pre>

      <p style="margin:12px 0 0;font-size:12px;color:var(--text-muted);">
        Alternative: paste the entire JSON key (raw or base64) into <code>GOOGLE_SERVICE_ACCOUNT_JSON</code> instead of the email + private key pair.
      </p>
    `,
    footerHtml: `
      <a href="${esc(opsUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost">Open Ops Sheet ↗</a>
      <button type="button" class="btn btn-primary" data-close-modal>Done</button>
    `,
  });
}
