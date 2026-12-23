const { nowTimestamp } = require('../lib/formatters');
const { SESSION_COOKIE, parseCookies, signSessionToken, verifySessionToken } = require('../lib/crypto');
const { readRange, batchWrite } = require('../lib/gsheetsClient');
const { ensureAuthSchema } = require('./sheetSchemaService');

function createSession(user, remember = true) {
  const ttlMs = (remember ? 7 : 1) * 86400000;
  return signSessionToken({ user, exp: Date.now() + ttlMs });
}

function getSessionUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  return verifySessionToken(token);
}

function destroySession(req) {
  return getSessionUser(req);
}

async function readAuthUsers(authSpreadsheetId, ensureSchema = false) {
  if (ensureSchema) {
    await ensureAuthSchema(authSpreadsheetId);
  }
  const rows = await readRange(authSpreadsheetId, 'Users!A1:I1000');
  return rows.slice(1).map((r, idx) => ({
    rowNumber: idx + 2,
    userId: String(r[0] || '').trim(),
    fullName: String(r[1] || '').trim(),
    email: String(r[2] || '').trim().toLowerCase(),
    role: String(r[3] || 'Operations Manager').trim(),
    passwordHash: String(r[4] || '').trim().toLowerCase(),
    salt: String(r[5] || '').trim(),
    status: String(r[6] || 'Active').trim(),
    createdAt: String(r[7] || '').trim(),
    lastLogin: String(r[8] || '').trim(),
  })).filter((u) => u.userId && u.email);
}

async function logAuthAudit(authSpreadsheetId, { event, userId, email, role, channel, status }) {
  try {
    const existing = await readRange(authSpreadsheetId, 'Login_Audit!A1:G2000');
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
