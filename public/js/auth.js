import { state } from './state.js';
import { toast } from './utils.js';
import { loadData, getSheetHeaders } from './api.js';
import { openConnectErpSheetModal } from './erpSyncModal.js';

const AUTH_USERS_KEY = 'aurelia_ledger_users_v1';
const AUTH_SESSION_KEY = 'aurelia_ledger_session_v1';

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
let authBackendMode = 'unknown';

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

export function isAuthBackendConnected() {
  return !authStaticMode;
}

export function getAuthBackendMode() {
  return authBackendMode;
}

export function openConnectAuthSheetModal() {
  return openConnectErpSheetModal();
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

export function updateAuthModeNotice() {
  const noteEl = document.getElementById('auth-mode-note');
  if (!noteEl) return;
  if (!authStaticMode) {
    const label = authBackendMode === 'sheets-api'
      ? 'Google Sheets API v4 (Server-side)'
      : 'Live Google Sheet Backend';
    noteEl.innerHTML = `<span style="color:var(--success-ink);font-weight:600;">● ${label} active</span> — accounts verified directly in <code>Users</code> tab.`;
  } else {
    noteEl.innerHTML = '<span style="color:var(--warn-ink);font-weight:600;">Browser demo mode only</span> — add Service Account env vars on the server to sync Google Sheets.';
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
  try {
    const res = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      headers: getSheetHeaders(),
    });
    const ct = res.headers.get('content-type') || '';
    if (res.status === 503 || !ct.includes('application/json')) {
      authStaticMode = true;
      authBackendMode = 'unconfigured';
    } else if (res.ok) {
      const { user, backendMode } = await res.json();
      authStaticMode = false;
      authBackendMode = backendMode || 'gsheets-cli';
      if (user) { enterApp(user); return; }
      showAuthScreen();
      return;
    } else if (res.status === 401) {
      authStaticMode = false;
      try {
        const h = await fetch('/api/health').then((r) => r.json());
        authBackendMode = h.mode || 'gsheets-cli';
      } catch { /* ignore */ }
      showAuthScreen();
      return;
    }
  } catch {
    authStaticMode = true;
    authBackendMode = 'unconfigured';
  }

  const localUser = loadLocalSession();
  if (localUser) enterApp(localUser);
  else showAuthScreen();
}

export async function performLogin(email, password, remember = true) {
  if (!authStaticMode) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getSheetHeaders() },
      credentials: 'same-origin',
      body: JSON.stringify({ email, password, remember }),
    });
    const ct = res.headers.get('content-type') || '';
    if (res.status !== 503 && ct.includes('application/json')) {
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Invalid email or password.');
      authBackendMode = body.backendMode || authBackendMode;
      return body.user;
    }
    authStaticMode = true;
    authBackendMode = 'unconfigured';
  }

  // Fallback only when server has no Google Sheets credentials configured
  const users = getLocalAuthUsers();
  const user = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user) throw new Error('Invalid email or password.');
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
  if (!authStaticMode) {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getSheetHeaders() },
      credentials: 'same-origin',
      body: JSON.stringify({ fullName, email, role, password }),
    });
    const ct = res.headers.get('content-type') || '';
    if (res.status !== 503 && ct.includes('application/json')) {
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not create account.');
      authBackendMode = body.backendMode || authBackendMode;
      return body.user;
    }
    authStaticMode = true;
    authBackendMode = 'unconfigured';
  }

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
  toast('Saved in browser demo mode only — configure Server Sheets API env vars to write directly to Google Sheets.', 'info');
  return safeUser;
}

export async function handleLogout() {
  try {
    if (!authStaticMode) {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: getSheetHeaders() });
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
  document.getElementById('btn-connect-auth-sheet')?.addEventListener('click', openConnectErpSheetModal);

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
    btn.textContent = 'Verifying…';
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
    btn.textContent = 'Creating account…';
    showAuthAlert('');
    try {
      const user = await performSignup(fullName, email, role, password);
      enterApp(user);
      toast(
        !authStaticMode
          ? `Account ${user.email} (${user.userId}) saved to Users Google Sheet!`
          : `Account created in browser demo mode.`,
        !authStaticMode ? 'success' : 'info'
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
