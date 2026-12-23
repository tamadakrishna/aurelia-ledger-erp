/**
 * Aurelia Ledger — Login & Access Google Sheet Web App API
 * ---------------------------------------------------------------------------
 * Bound Spreadsheet: Aurelia Ledger - Login & Access DB
 * Spreadsheet ID:    1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc
 *
 * SETUP (takes ~45 seconds — 100% free, zero API keys):
 * 1. Open your Login Google Sheet:
 *    https://docs.google.com/spreadsheets/d/1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc/edit
 * 2. Click Extensions -> Apps Script.
 * 3. Delete any placeholder code and paste this entire file.
 * 4. Click Save (Ctrl+S / Cmd+S).
 * 5. Click Deploy -> New deployment.
 * 6. Select type: Web app (gear icon -> Web app).
 *    - Description: Aurelia Ledger Auth API
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 7. Click Deploy -> Authorize access (if prompted: Advanced -> Go to project -> Allow).
 * 8. Copy the Web app URL (ends with /exec).
 * 9. Paste that /exec URL into Aurelia Ledger -> "Connect Login Sheet" (on the Login page
 *    or in Settings) — or send it back to bake it into your Vercel deployment!
 *
 * Every Sign Up writes directly to `Users` (salted SHA-256 hash — zero plaintext passwords)
 * and every Sign In verifies directly against the live `Users` tab and logs to `Login_Audit`.
 */

const AUTH_SPREADSHEET_ID = '1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc';
const USERS_TAB = 'Users';
const AUDIT_TAB = 'Login_Audit';

function getAuthSheet_(name) {
  const ss = SpreadsheetApp.openById(AUTH_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (name === USERS_TAB) {
      sheet.appendRow([
        'User ID', 'Full Name', 'Email', 'Role',
        'Password Hash (SHA-256)', 'Salt', 'Status', 'Created At', 'Last Login'
      ]);
    } else if (name === AUDIT_TAB) {
      sheet.appendRow(['Timestamp', 'Event', 'User ID', 'Email', 'Role', 'Channel', 'Status']);
    }
  }
  return sheet;
}

function sha256Hex_(input) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input),
    Utilities.Charset.UTF_8
  );
  return bytes
    .map(function (b) {
      const hex = (b < 0 ? b + 256 : b).toString(16);
      return hex.length === 1 ? '0' + hex : hex;
    })
    .join('');
}

function nowTs_() {
  return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH:mm:ss');
}

function todayStr_() {
  return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function appendAudit_(event, userId, email, role, channel, status) {
  try {
    const audit = getAuthSheet_(AUDIT_TAB);
    audit.appendRow([
      nowTs_(),
      event || 'Event',
      userId || '—',
      email || '—',
      role || '—',
      channel || 'Vercel Web App',
      status || 'Success'
    ]);
  } catch (err) {
    // Non-blocking audit log
  }
}

function readUsers_(sheet) {
  const values = sheet.getDataRange().getValues();
  const users = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const userId = String(r[0] || '').trim();
    const email = String(r[2] || '').trim().toLowerCase();
    if (!userId && !email) continue;
    users.push({
      rowNumber: i + 1,
      userId: userId,
      fullName: String(r[1] || '').trim(),
      email: email,
      role: String(r[3] || 'Operations Manager').trim(),
      passwordHash: String(r[4] || '').trim().toLowerCase(),
      salt: String(r[5] || '').trim(),
      status: String(r[6] || 'Active').trim(),
      createdAt: String(r[7] || '').trim(),
      lastLogin: String(r[8] || '').trim()
    });
  }
  return users;
}

function nextUserId_(users) {
  let max = 0;
  for (let i = 0; i < users.length; i++) {
    const m = String(users[i].userId || '').match(/(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return 'USR-' + String(max + 1).padStart(3, '0');
}

function randomSalt_() {
  const raw = Utilities.getUuid().replace(/-/g, '') + String(new Date().getTime());
  return sha256Hex_(raw).slice(0, 24);
}

/**
 * Health check (GET ?action=health)
 */
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || 'health';
    if (action === 'health') {
      const sheet = getAuthSheet_(USERS_TAB);
      const users = readUsers_(sheet);
      return jsonOut_({
        ok: true,
        spreadsheetId: AUTH_SPREADSHEET_ID,
        title: SpreadsheetApp.openById(AUTH_SPREADSHEET_ID).getName(),
        userCount: users.length
      });
    }
    return jsonOut_({ ok: false, error: 'Unsupported GET action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message || String(err) });
  }
}

/**
 * Main POST handler (expects JSON body sent as text/plain to avoid CORS preflight)
 * Actions: "signup" | "login" | "logout" | "health"
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '').toLowerCase();

    if (action === 'health') {
      const users = readUsers_(getAuthSheet_(USERS_TAB));
      return jsonOut_({ ok: true, spreadsheetId: AUTH_SPREADSHEET_ID, userCount: users.length });
    }

    if (action === 'signup') {
      const fullName = String(body.fullName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const role = String(body.role || 'Operations Manager').trim();
      const password = String(body.password || '');

      if (!fullName || !email || email.indexOf('@') === -1 || password.length < 6) {
        return jsonOut_({ ok: false, error: 'Enter your full name, valid email, and a password of at least 6 characters.' });
      }

      const sheet = getAuthSheet_(USERS_TAB);
      const users = readUsers_(sheet);
      if (users.some(function (u) { return u.email === email; })) {
        return jsonOut_({ ok: false, error: 'An account with this email already exists in the Users spreadsheet.' });
      }

      const userId = nextUserId_(users);
      const salt = randomSalt_();
      const passwordHash = sha256Hex_(salt + ':' + password);
      const today = todayStr_();
      const now = nowTs_();

      sheet.appendRow([userId, fullName, email, role, passwordHash, salt, 'Active', today, now]);
      appendAudit_('Account Created', userId, email, role, 'Vercel Web App', 'Success');

      return jsonOut_({
        ok: true,
        user: { userId: userId, fullName: fullName, email: email, role: role, lastLogin: now }
      });
    }

    if (action === 'login') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!email || !password) {
        return jsonOut_({ ok: false, error: 'Email and password are required.' });
      }

      const sheet = getAuthSheet_(USERS_TAB);
      const users = readUsers_(sheet);
      const user = users.find(function (u) { return u.email === email; });

      if (!user) {
        appendAudit_('Sign In Attempt', '—', email, '—', 'Vercel Web App', 'Failed');
        return jsonOut_({ ok: false, error: 'No account found with this email in the Users spreadsheet.' });
      }

      const computedHash = sha256Hex_(user.salt + ':' + password);
      if (computedHash !== user.passwordHash) {
        appendAudit_('Sign In Attempt', user.userId, email, user.role, 'Vercel Web App', 'Failed');
        return jsonOut_({ ok: false, error: 'Invalid password. Please check your credentials and try again.' });
      }

      if (user.status.toLowerCase() !== 'active') {
        appendAudit_('Blocked Suspended User', user.userId, email, user.role, 'Vercel Web App', 'Failed');
        return jsonOut_({ ok: false, error: 'This account is suspended in the Users spreadsheet.' });
      }

      const now = nowTs_();
      sheet.getRange(user.rowNumber, 9).setValue(now);
      appendAudit_('Sign In', user.userId, user.email, user.role, 'Vercel Web App', 'Success');

      return jsonOut_({
        ok: true,
        user: { userId: user.userId, fullName: user.fullName, email: user.email, role: user.role, lastLogin: now }
      });
    }

    if (action === 'logout') {
      appendAudit_('Sign Out', body.userId || '—', body.email || '—', body.role || '—', 'Vercel Web App', 'Success');
      return jsonOut_({ ok: true });
    }

    return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
