const { nowTimestamp } = require('../lib/formatters');
const { SESSION_COOKIE, parseCookies, randomToken } = require('../lib/crypto');
const { readRange, batchWrite } = require('../lib/gsheetsClient');

const sessions = new Map(); // token -> { user, expiresAt }

function createSession(user, remember = true) {
  const token = randomToken(32);
  sessions.set(token, {
    user,
    expiresAt: Date.now() + (remember ? 7 : 1) * 86400000,
  });
  return token;
}

function getSessionUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return sess.user;
}

function destroySession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  const sess = token ? sessions.get(token) : null;
  if (token) sessions.delete(token);
  return sess?.user || null;
}

async function readAuthUsers(authSpreadsheetId) {
  const rows = await readRange(authSpreadsheetId, 'Users!A1:I500');
  return rows.slice(1).map((r, idx) => ({
    rowNumber: idx + 2,
    userId: String(r[0] || '').trim(),
    fullName: String(r[1] || '').trim(),
    email: String(r[2] || '').trim().toLowerCase(),
    role: String(r[3] || 'Operations Manager').trim(),
    passwordHash: String(r[4] || '').trim(),
    salt: String(r[5] || '').trim(),
    status: String(r[6] || 'Active').trim(),
    createdAt: String(r[7] || '').trim(),
    lastLogin: String(r[8] || '').trim(),
  })).filter((u) => u.userId && u.email);
}

async function logAuthAudit(authSpreadsheetId, { event, userId, email, role, channel, status }) {
  try {
    const existing = await readRange(authSpreadsheetId, 'Login_Audit!A1:G500');
    const nextRow = Math.max(2, existing.length + 1);
    await batchWrite(authSpreadsheetId, [{
      op: 'write',
      range: `Login_Audit!A${nextRow}:G${nextRow}`,
      data: [[nowTimestamp(), event, userId || '—', email || '—', role || '—', channel || 'Web App', status || 'Success']],
    }]);
  } catch (err) {
    console.warn('Audit log write skipped:', err.message);
  }
}

module.exports = {
  createSession,
  getSessionUser,
  destroySession,
  readAuthUsers,
  logAuthAudit,
};
