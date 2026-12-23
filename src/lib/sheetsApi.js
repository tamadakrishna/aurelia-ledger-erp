const crypto = require('crypto');

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

let cachedToken = null;
let cachedTokenExpiresAt = 0;

function parseServiceAccountCredentials() {
  const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (rawJson && rawJson.trim()) {
    const trimmed = rawJson.trim();
    const decoded = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);
    if (parsed.client_email && parsed.private_key) {
      return {
        clientEmail: String(parsed.client_email).trim(),
        privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
      };
    }
  }
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY;
  if (email && key) {
    return {
      clientEmail: String(email).trim(),
      privateKey: String(key).replace(/\\n/g, '\n'),
    };
  }
  return null;
}

function isSheetsApiConfigured() {
  try {
    return Boolean(parseServiceAccountCredentials());
  } catch {
    return false;
  }
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function buildSignedJwt(clientEmail, privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(JSON.stringify({
    iss: clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64Url(signer.sign(privateKey));
  return `${signingInput}.${signature}`;
}

async function getAccessToken() {
  if (cachedToken && Date.now() < cachedTokenExpiresAt - 60000) {
    return cachedToken;
  }
  const creds = parseServiceAccountCredentials();
  if (!creds) {
    throw new Error('Google Service Account credentials are not configured.');
  }
  const assertion = buildSignedJwt(creds.clientEmail, creds.privateKey);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new Error(`Google OAuth Error: ${json.error_description || json.error || res.statusText}`);
  }
  cachedToken = json.access_token;
  cachedTokenExpiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000;
  return cachedToken;
}

async function sheetsRequest(url, opts = {}) {
  const token = await getAccessToken();
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || res.statusText || `HTTP ${res.status}`;
    throw new Error(`Google Sheets API Error: ${msg}`);
  }
  return json;
}

async function getSpreadsheetInfo(spreadsheetId) {
  const fields = encodeURIComponent('spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title)');
  return sheetsRequest(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=${fields}`);
}

async function addSheets(spreadsheetId, titles) {
  if (!titles.length) return;
  const requests = titles.map((title) => ({
    addSheet: { properties: { title } },
  }));
  await sheetsRequest(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({ requests }),
  });
}

async function readRange(spreadsheetId, range) {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`;
  const json = await sheetsRequest(url);
  return Array.isArray(json.values) ? json.values : [];
}

async function readAllRanges(spreadsheetId, tabNames) {
  const qs = tabNames.map((t) => `ranges=${encodeURIComponent(`${t}!A1:Z2000`)}`).join('&');
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${qs}&valueRenderOption=FORMATTED_VALUE`;
  const json = await sheetsRequest(url);
  const result = {};
  const ranges = Array.isArray(json.valueRanges) ? json.valueRanges : [];
  tabNames.forEach((name, idx) => {
    result[name] = Array.isArray(ranges[idx]?.values) ? ranges[idx].values : [];
  });
  return result;
}

async function batchWrite(spreadsheetId, ops) {
  if (!ops || !ops.length) return;
  const data = ops.map((op) => ({
    range: op.range,
    values: op.data,
  }));
  await sheetsRequest(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data,
    }),
  });
}

async function clearRange(spreadsheetId, range) {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:clear`;
  await sheetsRequest(url, { method: 'POST', body: '{}' });
}

module.exports = {
  parseServiceAccountCredentials,
  isSheetsApiConfigured,
  getAccessToken,
  getSpreadsheetInfo,
  addSheets,
  readRange,
  readAllRanges,
  batchWrite,
  clearRange,
};
