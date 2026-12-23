import { state } from './state.js';
import { esc, toast } from './utils.js';
import { openModal, closeModal } from './modal.js';
import { api, loadData, isStaticMode } from './api.js';
import { renderCurrentView } from './router.js';

const AUTH_USERS_KEY = 'aurelia_ledger_users_v1';
const AUTH_SESSION_KEY = 'aurelia_ledger_session_v1';
const AUTH_WEBAPP_URL_KEY = 'aurelia_auth_webapp_url_v1';

export const DEMO_ADMIN = {
  userId: 'USR-001',
  fullName: 'Aurelia Admin',
  email: 'admin@aurelialedger.in',
  role: 'Administrator',
  salt: 'aurelia_admin_salt_2026',
  passwordHash: '81e98073aad5940d179871c618c1bc376acd07925b6098f84de404cf6dbfdd8b',
  status: 'Active',
};

let authStaticMode = false;
let authAppsScriptCache = '';

export async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getLocalAuthUsers() {
  try {
    const raw = localStorage.getItem(AUTH_USERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch { /* ignore */ }
  const initial = [{ ...DEMO_ADMIN }];
  try { localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(initial)); } catch { /* ignore */ }
  return initial;
}

function saveLocalAuthUsers(users) {
  try { localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(users)); } catch { /* ignore */ }
}

function saveLocalSession(user, remember = true) {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    sessionStorage.removeItem(AUTH_SESSION_KEY);
    (remember ? localStorage : sessionStorage).setItem(AUTH_SESSION_KEY, JSON.stringify(user));
  } catch { /* ignore */ }
}

function loadLocalSession() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY) || sessionStorage.getItem(AUTH_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function clearLocalSession() {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    sessionStorage.removeItem(AUTH_SESSION_KEY);
  } catch { /* ignore */ }
}

function showAuthAlert(message, type = 'error') {
  const el = document.getElementById('auth-alert');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.className = `auth-alert ${type === 'error' ? '' : type}`;
  el.textContent = message;
  el.hidden = false;
}

function setAuthTab(mode) {
  const isLogin = mode === 'login';
  document.getElementById('auth-tab-login').classList.toggle('active', isLogin);
  document.getElementById('auth-tab-login').setAttribute('aria-selected', String(isLogin));
  document.getElementById('auth-tab-signup').classList.toggle('active', !isLogin);
  document.getElementById('auth-tab-signup').setAttribute('aria-selected', String(!isLogin));
  document.getElementById('login-form').hidden = !isLogin;
  document.getElementById('signup-form').hidden = isLogin;
  document.getElementById('auth-title').textContent = isLogin ? 'Welcome back' : 'Create operator account';
  document.getElementById('auth-subtitle').textContent = isLogin
    ? 'Sign in to access your inventory, orders, and GST invoices.'
    : 'Register a new user account saved to the Login & Access spreadsheet.';
  showAuthAlert('');
}

function updateOperatorChip(user) {
  if (!user) return;
  const initials = String(user.fullName || 'AU')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || 'AL';
  document.getElementById('user-avatar').textContent = initials;
  document.getElementById('user-name').textContent = user.fullName || user.email;
  document.getElementById('user-role').textContent = user.role || 'Operator';
}

export function getAuthWebAppUrl() {
  try {
    const saved = localStorage.getItem(AUTH_WEBAPP_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch { /* ignore */ }
  const fromState = state.data?.config?.authWebAppUrl;
  if (fromState && fromState.trim()) return fromState.trim();
  const fromSeed = window.__SEED_DATA__?.config?.authWebAppUrl;
  if (fromSeed && fromSeed.trim()) return fromSeed.trim();
  return '';
}

export function setAuthWebAppUrl(url) {
  const clean = String(url || '').trim();
  try {
    if (clean) localStorage.setItem(AUTH_WEBAPP_URL_KEY, clean);
    else localStorage.removeItem(AUTH_WEBAPP_URL_KEY);
  } catch { /* ignore */ }
  if (state.data?.config) state.data.config.authWebAppUrl = clean;
  if (window.__SEED_DATA__?.config) window.__SEED_DATA__.config.authWebAppUrl = clean;
  return clean;
}

export async function callAuthWebApp(payload, overrideUrl = '') {
  const url = (overrideUrl || getAuthWebAppUrl()).trim();
  if (!url) throw new Error('Google Sheet Auth Web App URL is not configured.');
  let authSheetId = state.data?.config?.authSpreadsheetId || '';
  if (!authSheetId) {
    try {
      const saved = JSON.parse(localStorage.getItem('aurelia_ledger_erp_v1') || '{}');
      authSheetId = saved?.config?.authSpreadsheetId || '';
    } catch { /* ignore */ }
  }
  if (!authSheetId) authSheetId = window.__SEED_DATA__?.config?.authSpreadsheetId || '';
  // Send JSON as text/plain to avoid CORS OPTIONS preflight with Google Apps Script Web Apps
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ authSpreadsheetId: authSheetId, ...payload }),
    redirect: 'follow',
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Unexpected response from Web App URL. Make sure you deployed AureliaLedgerUnified.gs as a single Web app file with "Execute as: Me" and "Who has access: Anyone".');
  }
  if (!parsed.ok) throw new Error(parsed.error || 'Google Sheet authentication failed.');
  return parsed;
}

export async function loadAuthAppsScript() {
  if (authAppsScriptCache) return authAppsScriptCache;
  for (const path of ['/AureliaLedgerUnified.gs', '/AuthSheetWebApp.gs']) {
    try {
      const res = await fetch(path);
      if (res.ok) {
        authAppsScriptCache = await res.text();
        return authAppsScriptCache;
      }
    } catch { /* fallback */ }
  }
  return '// Open google-apps-script/AureliaLedgerUnified.gs in the GitHub repository.';
}

export async function openConnectAuthSheetModal() {
  const sheetUrl = state.data?.config?.authSpreadsheetUrl
    || window.__SEED_DATA__?.config?.authSpreadsheetUrl
    || 'https://docs.google.com/spreadsheets/d/1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc/edit';
  const currentUrl = getAuthWebAppUrl();
  const scriptCode = await loadAuthAppsScript();

  openModal({
    title: 'Connect Live Login Google Sheet',
    wide: true,
    bodyHtml: `
      <p style="margin-top:0;font-size:13px;color:var(--text-secondary);">
        To make <strong>Create Account</strong> and <strong>Sign In</strong> save &amp; verify directly inside
        <a href="${esc(sheetUrl)}" target="_blank" rel="noopener noreferrer"><strong>Aurelia Ledger - Login &amp; Access DB ↗</strong></a>
        from Vercel (free, zero API keys):
      </p>
      <ol class="step-list">
        <li>Open <a href="${esc(sheetUrl)}" target="_blank" rel="noopener noreferrer">your Login Google Sheet ↗</a> → <strong>Extensions → Apps Script</strong>.</li>
        <li>Paste the script below, click <strong>Save</strong>, then click <strong>Deploy → New deployment</strong>.</li>
        <li>Choose type <strong>Web app</strong>, set <strong>Execute as: Me</strong> and <strong>Who has access: Anyone</strong>, then click <strong>Deploy</strong>.</li>
        <li>Copy the generated Web app URL ending in <code class="mono">/exec</code> and paste it below.</li>
      </ol>
      <div style="display:flex;gap:8px;margin:12px 0 6px;">
        <button type="button" class="btn btn-secondary btn-sm" id="modal-copy-auth-gs">Copy AuthSheetWebApp.gs</button>
        <button type="button" class="btn btn-secondary btn-sm" id="modal-dl-auth-gs">Download .gs</button>
        <a href="${esc(sheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Open Login Sheet ↗</a>
      </div>
      <pre class="code-box" style="max-height:170px;">${esc(scriptCode.slice(0, 1200))}\n// … click Copy or Download for the complete script</pre>
      <div class="form-field" style="margin-top:16px;">
        <label class="form-label" for="auth-webapp-input">Deployed Google Apps Script Web App URL (ends with <code>/exec</code>)</label>
        <input class="text-input mono" id="auth-webapp-input" placeholder="https://script.google.com/macros/s/AKfycb.../exec" value="${esc(currentUrl)}" />
      </div>
      <div id="auth-webapp-status" style="margin-top:8px;font-size:12.5px;"></div>
    `,
    footerHtml: `
      ${currentUrl ? '<button type="button" class="btn btn-ghost" id="modal-clear-auth-url">Disconnect</button>' : ''}
      <button type="button" class="btn btn-secondary" data-close-modal>Close</button>
      <button type="button" class="btn btn-primary" id="modal-test-auth-url">Test &amp; Save Live Sync</button>
    `,
    onMount(modal) {
      modal.querySelector('#modal-copy-auth-gs').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(scriptCode);
          toast('Copied AuthSheetWebApp.gs to clipboard!', 'success');
        } catch {
          toast('Could not auto-copy — use Download .gs instead.', 'error');
        }
      });
      modal.querySelector('#modal-dl-auth-gs').addEventListener('click', () => {
        const blob = new Blob([scriptCode], { type: 'text/plain' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'AuthSheetWebApp.gs';
        a.click();
        URL.revokeObjectURL(a.href);
        toast('Downloaded AuthSheetWebApp.gs', 'success');
      });
      modal.querySelector('#modal-clear-auth-url')?.addEventListener('click', () => {
        setAuthWebAppUrl('');
        showAuthScreen();
        closeModal();
        toast('Disconnected Auth Web App URL.', 'info');
      });
      modal.querySelector('#modal-test-auth-url').addEventListener('click', async () => {
        const url = modal.querySelector('#auth-webapp-input').value.trim();
        const statusDiv = modal.querySelector('#auth-webapp-status');
        const btn = modal.querySelector('#modal-test-auth-url');
        if (!url || !url.startsWith('https://script.google.com/')) {
          statusDiv.innerHTML = '<span style="color:var(--danger-ink)">Enter a valid https://script.google.com/macros/s/.../exec URL.</span>';
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Testing connection…';
        statusDiv.innerHTML = '<span style="color:var(--text-muted)">Verifying connection to Users tab…</span>';
        try {
          const health = await callAuthWebApp({ action: 'health' }, url);
          setAuthWebAppUrl(url);
          if (!isStaticMode() && state.data?.config) {
            try { await api('/api/config', { method: 'PUT', body: JSON.stringify({ authWebAppUrl: url }) }); } catch { /* ignore */ }
          }
          toast(`Connected! Found ${health.userCount ?? 0} account(s) in Google Sheet.`, 'success');
          updateAuthModeNotice();
          if (state.activeView === 'settings' && !document.getElementById('app-shell').hidden) renderCurrentView();
          closeModal();
        } catch (err) {
          statusDiv.innerHTML = `<span style="color:var(--danger-ink)">${esc(err.message)}</span>`;
        } finally {
          btn.disabled = false;
          btn.textContent = 'Test & Save Live Sync';
        }
      });
    },
  });
}

export function updateAuthModeNotice() {
  const noteEl = document.getElementById('auth-mode-note');
  if (!noteEl) return;
  if (getAuthWebAppUrl()) {
    noteEl.innerHTML = '<span style="color:var(--success-ink);font-weight:600;">● Live Google Sheet sync active</span> — accounts saved &amp; verified directly in <code>Users</code> tab.';
  } else if (!authStaticMode) {
    noteEl.innerHTML = 'Backed by live Google Sheet: <strong>Aurelia Ledger - Login &amp; Access DB</strong>';
  } else {
    noteEl.innerHTML = '<span style="color:var(--warn-ink);font-weight:600;">Browser demo mode only</span> — connect your Sheet Web App below to save accounts into Google Sheets.';
  }
}

export function showAuthScreen() {
  state.currentUser = null;
  document.getElementById('app-shell').hidden = true;
  document.getElementById('auth-screen').hidden = false;
  updateAuthModeNotice();
}

export function enterApp(user) {
  state.currentUser = user;
  updateOperatorChip(user);
  document.getElementById('auth-screen').hidden = true;
  document.getElementById('app-shell').hidden = false;
  showAuthAlert('');
  loadData(false);
}

export async function checkInitialAuth() {
  if (getAuthWebAppUrl()) {
    authStaticMode = true;
    const savedUser = loadLocalSession();
    if (savedUser) {
      enterApp(savedUser);
    } else {
      showAuthScreen();
    }
    return;
  }

  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const ct = res.headers.get('content-type') || '';
    if (res.status === 503 || !ct.includes('application/json')) {
      authStaticMode = true;
    } else if (res.ok) {
      const { user } = await res.json();
      if (user) { enterApp(user); return; }
      showAuthScreen();
      return;
    } else if (res.status === 401) {
      authStaticMode = false;
      showAuthScreen();
      return;
    }
  } catch {
    authStaticMode = true;
  }

  const localUser = loadLocalSession();
  if (localUser) {
    enterApp(localUser);
  } else {
    showAuthScreen();
  }
}

export async function performLogin(email, password, remember = true) {
  // Priority 1: Live Google Apps Script Web App wired directly to Users & Login_Audit tabs
  if (getAuthWebAppUrl()) {
    const res = await callAuthWebApp({ action: 'login', email, password });
    saveLocalSession(res.user, remember);
    return res.user;
  }

  // Priority 2: Local Express backend writing directly via gsheets CLI
  if (!authStaticMode) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email, password, remember }),
    });
    const ct = res.headers.get('content-type') || '';
    if (res.status !== 503 && ct.includes('application/json')) {
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Invalid email or password.');
      return body.user;
    }
    authStaticMode = true;
  }

  // Priority 3: Static browser-only fallback when no Web App URL is configured yet
  const users = getLocalAuthUsers();
  const user = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user) throw new Error('Invalid email or password. (Connect your Login Sheet Web App to verify against Google Sheets.)');
  const computed = await sha256Hex(`${user.salt}:${password}`);
  if (computed !== user.passwordHash) throw new Error('Invalid email or password.');
  if (String(user.status || 'Active').toLowerCase() !== 'active') {
    throw new Error('This account is suspended. Contact an administrator.');
  }
  const safeUser = { userId: user.userId, fullName: user.fullName, email: user.email, role: user.role };
  saveLocalSession(safeUser, remember);
  return safeUser;
}

export async function performSignup(fullName, email, role, password) {
  // Priority 1: Live Google Apps Script Web App writing directly to Users & Login_Audit tabs
  if (getAuthWebAppUrl()) {
    const res = await callAuthWebApp({ action: 'signup', fullName, email, role, password });
    saveLocalSession(res.user, true);
    return res.user;
  }

  // Priority 2: Local Express backend writing directly via gsheets CLI
  if (!authStaticMode) {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ fullName, email, role, password }),
    });
    const ct = res.headers.get('content-type') || '';
    if (res.status !== 503 && ct.includes('application/json')) {
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not create account.');
      return body.user;
    }
    authStaticMode = true;
  }

  // Priority 3: Static browser-only fallback when no Web App URL is configured yet
  const users = getLocalAuthUsers();
  if (users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
    throw new Error('An account with this email already exists.');
  }
  const saltBytes = new Uint8Array(12);
  crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const passwordHash = await sha256Hex(`${salt}:${password}`);
  const userId = `USR-${String(users.length + 1).padStart(3, '0')}`;
  users.push({ userId, fullName, email: email.toLowerCase(), role, salt, passwordHash, status: 'Active' });
  saveLocalAuthUsers(users);
  const safeUser = { userId, fullName, email: email.toLowerCase(), role };
  saveLocalSession(safeUser, true);
  toast('Saved to browser storage only — click "Configure Google Sheet Login Sync" to write directly to Google Sheets.', 'info');
  return safeUser;
}

export async function handleLogout() {
  const prevUser = state.currentUser;
  try {
    if (getAuthWebAppUrl() && prevUser) {
      callAuthWebApp({ action: 'logout', userId: prevUser.userId, email: prevUser.email, role: prevUser.role }).catch(() => {});
    } else if (!authStaticMode) {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    }
  } catch { /* ignore */ }
  clearLocalSession();
  state.data = null;
  document.getElementById('login-password').value = '';
  setAuthTab('login');
  showAuthScreen();
  toast('Signed out of Aurelia Ledger', 'info');
}

export function bindAuthEvents() {
  document.getElementById('auth-tab-login').addEventListener('click', () => setAuthTab('login'));
  document.getElementById('auth-tab-signup').addEventListener('click', () => setAuthTab('signup'));
  document.getElementById('btn-connect-auth-sheet')?.addEventListener('click', openConnectAuthSheetModal);

  document.querySelectorAll('.pw-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById(btn.dataset.pwTarget);
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  document.getElementById('btn-forgot-pw').addEventListener('click', () => {
    showAuthAlert('Use the demo credentials shown below (admin@aurelialedger.in / Aurelia@2026) or contact your workspace administrator to reset your hash in the Users sheet.', 'info');
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const remember = document.getElementById('login-remember').checked;
    const btn = document.getElementById('login-submit-btn');
    if (!email || !password) return showAuthAlert('Please enter your work email and password.');

    btn.disabled = true;
    btn.textContent = getAuthWebAppUrl() ? 'Verifying with Google Sheet…' : 'Signing in…';
    showAuthAlert('');
    try {
      const user = await performLogin(email, password, remember);
      enterApp(user);
      toast(`Welcome back, ${user.fullName}!`, 'success');
    } catch (err) {
      showAuthAlert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In to Workspace';
    }
  });

  document.getElementById('signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = document.getElementById('signup-name').value.trim();
    const email = document.getElementById('signup-email').value.trim();
    const role = document.getElementById('signup-role').value;
    const password = document.getElementById('signup-password').value;
    const btn = document.getElementById('signup-submit-btn');
    if (!fullName || !email || password.length < 6) {
      return showAuthAlert('Enter your full name, email, and a password of at least 6 characters.');
    }

    btn.disabled = true;
    btn.textContent = getAuthWebAppUrl() ? 'Saving to Google Sheet…' : 'Creating account…';
    showAuthAlert('');
    try {
      const user = await performSignup(fullName, email, role, password);
      enterApp(user);
      toast(
        getAuthWebAppUrl()
          ? `Saved ${user.email} (${user.userId}) directly into Users Google Sheet!`
          : `Account created! Welcome, ${user.fullName}.`,
        'success'
      );
    } catch (err) {
      showAuthAlert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Operator Account';
    }
  });

  document.getElementById('btn-demo-login').addEventListener('click', async () => {
    const btn = document.getElementById('btn-demo-login');
    btn.disabled = true;
    showAuthAlert('');
    try {
      const user = await performLogin('admin@aurelialedger.in', 'Aurelia@2026', true);
      enterApp(user);
      toast('Signed in as Aurelia Admin', 'success');
    } catch (err) {
      showAuthAlert(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-signout').addEventListener('click', handleLogout);
}
