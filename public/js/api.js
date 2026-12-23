import { state } from './state.js';
import { toast } from './utils.js';
import { getLocalStore, handleLocalApi } from './localStore.js';
import { updateShellMeta, renderCurrentView } from './router.js';

const ERP_WEBAPP_URL_KEY = 'aurelia_erp_webapp_url_v1';
let staticMode = false;
let erpAppsScriptCache = '';

export function isStaticMode() {
  return staticMode;
}

export function setStaticMode(flag) {
  staticMode = Boolean(flag);
}

export function getErpWebAppUrl() {
  try {
    const saved = localStorage.getItem(ERP_WEBAPP_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch { /* ignore */ }
  const fromState = state.data?.config?.erpWebAppUrl;
  if (fromState && fromState.trim()) return fromState.trim();
  const fromSeed = window.__SEED_DATA__?.config?.erpWebAppUrl;
  if (fromSeed && fromSeed.trim()) return fromSeed.trim();
  return '';
}

export function setErpWebAppUrl(url) {
  const clean = String(url || '').trim();
  try {
    if (clean) localStorage.setItem(ERP_WEBAPP_URL_KEY, clean);
    else localStorage.removeItem(ERP_WEBAPP_URL_KEY);
  } catch { /* ignore */ }
  if (state.data?.config) state.data.config.erpWebAppUrl = clean;
  if (window.__SEED_DATA__?.config) window.__SEED_DATA__.config.erpWebAppUrl = clean;
  return clean;
}

export function isLiveSheetConnected() {
  return Boolean(getErpWebAppUrl()) || !staticMode;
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

function getActiveSpreadsheetId() {
  return state.data?.config?.spreadsheetId
    || getSavedLocalConfig()?.spreadsheetId
    || window.__SEED_DATA__?.config?.spreadsheetId
    || '';
}

function mergeServerConfig(liveData) {
  const baseCfg = state.data?.config || getSavedLocalConfig() || window.__SEED_DATA__?.config || {};
  const mergedCfg = {
    ...baseCfg,
    ...(liveData.config || {}),
    // Keep client-side billing/auth/form settings intact
    authSpreadsheetId: baseCfg.authSpreadsheetId || liveData.config?.authSpreadsheetId || '',
    authSpreadsheetTitle: baseCfg.authSpreadsheetTitle || liveData.config?.authSpreadsheetTitle || '',
    authSpreadsheetUrl: baseCfg.authSpreadsheetUrl || liveData.config?.authSpreadsheetUrl || '',
    authWebAppUrl: baseCfg.authWebAppUrl || '',
    erpWebAppUrl: getErpWebAppUrl() || baseCfg.erpWebAppUrl || '',
    companyName: baseCfg.companyName || liveData.config?.companyName || 'Aurelia Enterprise Supplies Pvt. Ltd.',
    companyGstin: baseCfg.companyGstin || liveData.config?.companyGstin || '',
    companyAddress: baseCfg.companyAddress || liveData.config?.companyAddress || '',
    companyEmail: baseCfg.companyEmail || liveData.config?.companyEmail || '',
    companyPhone: baseCfg.companyPhone || liveData.config?.companyPhone || '',
    googleFormUrl: baseCfg.googleFormUrl || liveData.config?.googleFormUrl || '',
  };
  return { ...liveData, config: mergedCfg };
}

export async function callErpWebApp(payload, overrideUrl = '') {
  const url = (overrideUrl || getErpWebAppUrl()).trim();
  if (!url) throw new Error('Operations Sheet Web App URL is not configured.');
  const reqBody = {
    spreadsheetId: getActiveSpreadsheetId(),
    ...payload,
  };
  // Send JSON as text/plain to bypass CORS OPTIONS preflight with Google Apps Script
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(reqBody),
    redirect: 'follow',
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Unexpected response from Web App URL. Deploy ErpSheetWebApp.gs as Web app with "Execute as: Me" and "Who has access: Anyone", and copy the /exec URL.');
  }
  if (!parsed.ok) throw new Error(parsed.error || 'Google Sheet sync request failed.');
  if (parsed.data) parsed.data = mergeServerConfig(parsed.data);
  return parsed;
}

async function routeViaErpWebApp(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : {};
  const cleanUrl = url.split('?')[0];

  if (cleanUrl === '/api/data' || cleanUrl === '/api/sync') {
    const res = await callErpWebApp({ action: 'getData' });
    return res.data;
  }
  if (cleanUrl === '/api/config' && method === 'PUT') {
    return handleLocalApi(url, opts);
  }
  if (cleanUrl === '/api/customers' && method === 'POST') {
    return callErpWebApp({ action: 'createCustomer', ...body });
  }
  if (cleanUrl.startsWith('/api/customers/') && method === 'PUT') {
    const customerId = decodeURIComponent(cleanUrl.split('/').pop());
    return callErpWebApp({ action: 'updateCustomer', customerId, ...body });
  }
  if (cleanUrl === '/api/inventory' && method === 'POST') {
    return callErpWebApp({ action: 'createInventory', ...body });
  }
  if (cleanUrl.startsWith('/api/inventory/') && method === 'PUT') {
    const sku = decodeURIComponent(cleanUrl.split('/').pop());
    return callErpWebApp({ action: 'updateInventory', sku, ...body });
  }
  if (cleanUrl === '/api/orders' && method === 'POST') {
    return callErpWebApp({ action: 'createOrder', ...body });
  }
  if (cleanUrl.startsWith('/api/orders/') && method === 'PATCH') {
    const orderId = decodeURIComponent(cleanUrl.split('/').pop());
    return callErpWebApp({ action: 'updateOrderStatus', orderId, ...body });
  }
  if (/^\/api\/invoices\/[^/]+\/payment$/.test(cleanUrl) && method === 'POST') {
    const invoiceId = decodeURIComponent(cleanUrl.split('/')[3]);
    return callErpWebApp({ action: 'recordPayment', invoiceId, ...body });
  }
  if (cleanUrl === '/api/forms/submit' && method === 'POST') {
    return callErpWebApp({ action: 'submitForm', ...body });
  }
  if (cleanUrl === '/api/forms/sync' && method === 'POST') {
    return callErpWebApp({ action: 'syncForms' });
  }
  return handleLocalApi(url, opts);
}

export async function api(url, opts = {}) {
  if (getErpWebAppUrl() && staticMode) {
    return routeViaErpWebApp(url, opts);
  }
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
    let sourceLabel = 'Synced';

    // Priority 1: Live Google Apps Script Web App URL (works from Vercel & anywhere!)
    if (getErpWebAppUrl()) {
      try {
        const res = await callErpWebApp({ action: 'getData' });
        data = res.data;
        staticMode = true;
        sourceLabel = 'Live Sheet';
      } catch (err) {
        toast(`Live Sheet sync failed: ${err.message}`, 'error');
        staticMode = true;
        data = getLocalStore();
        sourceLabel = 'Browser Only';
      }
    } else if (!staticMode) {
      // Priority 2: Connected Express backend (local npm start with gsheets CLI)
      try {
        const res = await fetch(forceRefresh ? '/api/sync' : '/api/data', {
          method: forceRefresh ? 'POST' : 'GET',
        });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) throw new Error('Static host');
        data = await res.json();
        sourceLabel = 'Synced';
      } catch {
        // Priority 3: Browser-persisted demo snapshot (no live Google Sheets write access)
        staticMode = true;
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
        toast('Showing browser-only snapshot — connect Live Sheet Sync in Settings to sync Google Sheets.', 'info');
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

export function clearAppsScriptCache() {
  state.appsScriptCode = '';
  erpAppsScriptCache = '';
}

function injectAppsScriptConfig(code) {
  const cfg = state.data?.config || {};
  let out = String(code || '');
  if (cfg.spreadsheetId) {
    out = out.replace(/const (DEFAULT_)?SPREADSHEET_ID = '[^']*';/, (m, prefix) => `const ${prefix || ''}SPREADSHEET_ID = '${cfg.spreadsheetId}';`);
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

export async function loadErpAppsScript() {
  if (erpAppsScriptCache) return injectAppsScriptConfig(erpAppsScriptCache);
  for (const path of ['/AureliaLedgerUnified.gs', '/ErpSheetWebApp.gs']) {
    try {
      const res = await fetch(path);
      if (res.ok) {
        erpAppsScriptCache = await res.text();
        return injectAppsScriptConfig(erpAppsScriptCache);
      }
    } catch { /* fallback */ }
  }
  return '// Open google-apps-script/AureliaLedgerUnified.gs in the GitHub repository.';
}
