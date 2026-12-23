import { state } from './state.js';
import { toast } from './utils.js';
import { getLocalStore, handleLocalApi } from './localStore.js';
import { updateShellMeta, renderCurrentView } from './router.js';

let staticMode = false;

export function isStaticMode() {
  return staticMode;
}

export function setStaticMode(flag) {
  staticMode = Boolean(flag);
}

export async function api(url, opts = {}) {
  if (staticMode) {
    return handleLocalApi(url, opts);
  }
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

export async function loadData(forceRefresh = false) {
  const statusEl = document.getElementById('sync-status');
  const refreshBtn = document.getElementById('btn-refresh');
  statusEl.textContent = forceRefresh ? 'Syncing Sheet…' : 'Loading…';
  refreshBtn.disabled = true;
  try {
    let data;
    if (!staticMode) {
      try {
        const res = await fetch(forceRefresh ? '/api/sync' : '/api/data', {
          method: forceRefresh ? 'POST' : 'GET',
        });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) throw new Error('Static host');
        data = await res.json();
      } catch {
        // Fallback seamlessly to browser-persisted live spreadsheet snapshot (e.g. Vercel static hosting)
        staticMode = true;
        data = getLocalStore();
      }
    } else {
      data = getLocalStore();
    }
    state.data = data;
    updateShellMeta();
    document.getElementById('loading-state').hidden = true;
    renderCurrentView();
    const t = new Date(data.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    statusEl.textContent = staticMode ? `Local Snapshot · ${t}` : `Synced ${t}`;
    if (forceRefresh) {
      toast(staticMode ? 'Reloaded interactive browser snapshot (run locally for live Sheets API)' : 'Refreshed live rows from Google Sheets', 'success');
    }
  } catch (err) {
    statusEl.textContent = 'Sync error';
    toast(err.message, 'error');
  } finally {
    refreshBtn.disabled = false;
  }
}

export function clearAppsScriptCache() {
  state.appsScriptCode = '';
}

function injectAppsScriptConfig(code) {
  const cfg = state.data?.config || {};
  let out = String(code || '');
  if (cfg.spreadsheetId) {
    out = out.replace(/const SPREADSHEET_ID = '[^']*';/, `const SPREADSHEET_ID = '${cfg.spreadsheetId}';`);
  }
  if (cfg.defaultTaxRate !== undefined && cfg.defaultTaxRate !== '') {
    out = out.replace(/const DEFAULT_TAX_RATE = \d+(?:\.\d+)?;/, `const DEFAULT_TAX_RATE = ${Number(cfg.defaultTaxRate) || 18};`);
  }
  return out;
}

export async function ensureAppsScriptLoaded() {
  if (state.appsScriptCode) return state.appsScriptCode;
  try {
    const res = await fetch('/SetupFormsAndSync.gs');
    if (res.ok) {
      state.appsScriptCode = injectAppsScriptConfig(await res.text());
      return state.appsScriptCode;
    }
  } catch { /* fallback below */ }
  try {
    const res = await api('/api/form-automation');
    state.appsScriptCode = injectAppsScriptConfig(res.code || '');
  } catch (err) {
    state.appsScriptCode = `// Could not load automation script: ${err.message}`;
  }
  return state.appsScriptCode;
}
