const crypto = require('crypto');

const SESSION_COOKIE = 'al_session';
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim()) {
    return process.env.SESSION_SECRET.trim();
  }
  if (process.env.GOOGLE_PRIVATE_KEY) {
    return crypto.createHash('sha256').update(`aurelia-session:${process.env.GOOGLE_PRIVATE_KEY}`).digest('hex');
  }
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return crypto.createHash('sha256').update(`aurelia-session:${process.env.GOOGLE_SERVICE_ACCOUNT_JSON}`).digest('hex');
  }
  return EPHEMERAL_SECRET;
}

function hashPassword(password, salt) {
  return crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
}

function timingSafeHexEqual(a, b) {
  try {
    const ba = Buffer.from(String(a || ''), 'hex');
    const bb = Buffer.from(String(b || ''), 'hex');
    if (ba.length === 0 || ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function base64UrlEncode(str) {
  return Buffer.from(str, 'utf8').toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = String(str).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signSessionToken(payload) {
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${body}.${sig}`;
}

function verifySessionToken(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expected = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64')
      .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(base64UrlDecode(body));
    if (!payload?.user || !payload.exp || Date.now() > payload.exp) return null;
    return payload.user;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const map = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return map;
}

function setSessionCookie(res, token, remember = true, req = null) {
  const maxAge = remember ? 60 * 60 * 24 * 7 : undefined;
  const isSecure = Boolean(process.env.VERCEL || req?.headers?.['x-forwarded-proto'] === 'https');
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (isSecure) parts.push('Secure');
  if (maxAge) parts.push(`Max-Age=${maxAge}`);
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res, req = null) {
  const isSecure = Boolean(process.env.VERCEL || req?.headers?.['x-forwarded-proto'] === 'https');
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

module.exports = {
  SESSION_COOKIE,
  hashPassword,
  timingSafeHexEqual,
  randomToken,
  signSessionToken,
  verifySessionToken,
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
};
