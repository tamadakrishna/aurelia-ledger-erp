import { state } from './state.js';
import { toast } from './utils.js';
import { getLocalStore, handleLocalApi } from './localStore.js';
import { updateShellMeta, renderCurrentView } from './router.js';

let staticMode = false;
let backendMode = 'unknown'; // 'sheets-api' | 'gsheets-cli' | 'unconfigured' | 'unknown'

export function isStaticMode() {
  return staticMode;
}

export function setStaticMode(flag) {
  staticMode = Boolean(flag);
}

export function getBackendMode() {
  return backendMode;
}

export function isLiveSheetConnected() {
  return !staticMode;
}

function getSavedLocalConfig() {
  try {
    const raw = localStorage.getItem('aurelia_ledger_erp_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.config && typeof parsed.config === 'object') return parsed.config;
    }
  } catch { /* ignore */ }
  return null;
}

export function getSheetHeaders() {
  const cfg = state.data?.config || getSavedLocalConfig() || window.__SEED_DATA__?.config || {};
  const headers = {};
  if (cfg.spreadsheetId) headers['X-Spreadsheet-Id'] = cfg.spreadsheetId;
  if (cfg.authSpreadsheetId) headers['X-Auth-Spreadsheet-Id'] = cfg.authSpreadsheetId;
  return headers;
}

export function clearAppsScriptCache() {
  state.appsScriptCode = '';
}

export async function api(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const isConfigPut = url.split('?')[0] === '/api/config' && method === 'PUT';

  if (staticMode) {
    return handleLocalApi(url, opts);
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...getSheetHeaders(),
      ...(opts.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 503 && body.mode === 'unconfigured') {
    staticMode = true;
    backendMode = 'unconfigured';
    return handleLocalApi(url, opts);
  }
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  if (isConfigPut) {
    try { handleLocalApi(url, opts); } catch { /* persist custom sheet link locally too */ }
  }
  return body;
}

export async function loadData(forceRefresh = false) {
  const statusEl = document.getElementById('sync-status');
  const refreshBtn = document.getElementById('btn-refresh');
  statusEl.textContent = forceRefresh ? 'Syncing Sheet…' : 'Loading…';
  refreshBtn.disabled = true;
  try {
    let data;
    let sourceLabel = 'Live Sheet';

    if (!staticMode) {
      try {
        const res = await fetch(forceRefresh ? '/api/sync' : '/api/data', {
          method: forceRefresh ? 'POST' : 'GET',
          credentials: 'same-origin',
          headers: getSheetHeaders(),
        });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) {
          const errJson = ct.includes('application/json') ? await res.json().catch(() => ({})) : {};
          if (res.status === 503 && errJson.mode === 'unconfigured') {
            backendMode = 'unconfigured';
          }
          throw new Error(errJson.error || 'Backend unconfigured');
        }
        data = await res.json();
        backendMode = data.backendMode || 'gsheets-cli';
        sourceLabel = backendMode === 'sheets-api' ? 'Sheets API' : 'Live Sheet';
      } catch {
        // Fallback to browser snapshot only when backend credentials aren't configured
        staticMode = true;
        if (backendMode === 'unknown') backendMode = 'unconfigured';
        data = getLocalStore();
        sourceLabel = 'Browser Only';
      }
    } else {
      data = getLocalStore();
      sourceLabel = 'Browser Only';
    }

    state.data = data;
    updateShellMeta();
    document.getElementById('loading-state').hidden = true;
    renderCurrentView();
    const t = new Date(data.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    statusEl.textContent = `${sourceLabel} · ${t}`;
    if (forceRefresh) {
      if (sourceLabel === 'Browser Only') {
        toast('Running in browser-only demo mode — set Google Service Account env vars on the server to sync live.', 'info');
      } else {
        toast('Refreshed live rows from Google Sheets', 'success');
      }
    }
  } catch (err) {
    statusEl.textContent = 'Sync error';
    toast(err.message, 'error');
  } finally {
    refreshBtn.disabled = false;
  }
}
