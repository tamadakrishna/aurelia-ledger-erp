const express = require('express');
const { loadConfig } = require('../config/appConfig');
const { todayIso, nowTimestamp, nextSequentialId } = require('../lib/formatters');
const {
  hashPassword,
  timingSafeHexEqual,
  randomToken,
  setSessionCookie,
  clearSessionCookie,
} = require('../lib/crypto');
const { runSerializedWrite, batchWrite } = require('../lib/gsheetsClient');
const {
  createSession,
  getSessionUser,
  destroySession,
  readAuthUsers,
  logAuthAudit,
} = require('../services/authService');

const router = express.Router();

router.get('/auth/me', (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  res.json({ user });
});

router.post('/auth/login', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const cfg = loadConfig();
    const authSpreadsheetId = cfg.authSpreadsheetId;
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const remember = req.body.remember !== false;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const users = await readAuthUsers(authSpreadsheetId);
    const user = users.find((u) => u.email === email);
    const valid = user && timingSafeHexEqual(hashPassword(password, user.salt), user.passwordHash);

    if (!valid) {
      logAuthAudit(authSpreadsheetId, { event: 'Sign In Attempt', userId: user?.userId, email, role: user?.role, channel: 'Password', status: 'Failed' });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.status.toLowerCase() !== 'active') {
      logAuthAudit(authSpreadsheetId, { event: 'Blocked Suspended User', userId: user.userId, email, role: user.role, channel: 'Password', status: 'Failed' });
      return res.status(403).json({ error: 'This account is suspended. Contact an administrator.' });
    }

    const lastLogin = nowTimestamp();
    await batchWrite(authSpreadsheetId, [{ op: 'write', range: `Users!I${user.rowNumber}`, data: [[lastLogin]] }]);
    await logAuthAudit(authSpreadsheetId, { event: 'Sign In', userId: user.userId, email: user.email, role: user.role, channel: 'Password', status: 'Success' });

    const safeUser = { userId: user.userId, fullName: user.fullName, email: user.email, role: user.role, lastLogin };
    const token = createSession(safeUser, remember);
    setSessionCookie(res, token, remember);
    res.json({ user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/auth/signup', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({ error: 'Vercel snapshot mode active', mode: 'static' });
  }
  try {
    const result = await runSerializedWrite(async () => {
      const cfg = loadConfig();
      const authSpreadsheetId = cfg.authSpreadsheetId;
      const fullName = String(req.body.fullName || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const role = String(req.body.role || 'Operations Manager').trim();
      const password = String(req.body.password || '');

      if (!fullName || !email || password.length < 6) {
        throw new Error('Name, valid email, and a password of at least 6 characters are required.');
      }

      const users = await readAuthUsers(authSpreadsheetId);
      if (users.some((u) => u.email === email)) {
        throw new Error('An account with this email already exists.');
      }

      const nextRow = users.reduce((m, u) => Math.max(m, u.rowNumber), 1) + 1;
      const userId = nextSequentialId(users, 'userId', 'USR-', 0, 3);
      const salt = randomToken(12);
      const passwordHash = hashPassword(password, salt);
      const now = nowTimestamp();
      const today = todayIso();

      await batchWrite(authSpreadsheetId, [{
        op: 'write',
        range: `Users!A${nextRow}:I${nextRow}`,
        data: [[userId, fullName, email, role, passwordHash, salt, 'Active', today, now]],
      }]);
      await logAuthAudit(authSpreadsheetId, { event: 'Account Created', userId, email, role, channel: 'Sign Up', status: 'Success' });

      return { userId, fullName, email, role, lastLogin: now };
    });

    const token = createSession(result, true);
    setSessionCookie(res, token, true);
    res.status(201).json({ user: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/auth/logout', (req, res) => {
  const user = destroySession(req);
  clearSessionCookie(res);
  if (user && !process.env.VERCEL) {
    const cfg = loadConfig();
    if (cfg.authSpreadsheetId) {
      logAuthAudit(cfg.authSpreadsheetId, { event: 'Sign Out', userId: user.userId, email: user.email, role: user.role, channel: 'Web App', status: 'Success' });
    }
  }
  res.json({ ok: true });
});

module.exports = router;
