function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function nowTimestamp() {
  const d = new Date();
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function num(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = String(val).replace(/[₹$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

// Prefix leading +/=/@ with apostrophe so Google Sheets stores phone/text verbatim instead of parsing formulas
function safeSheetText(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  return /^[+=@-]/.test(s) ? `'${s}` : s;
}

function nextSequentialId(items, field, prefix, startNum, padLen = 0) {
  let max = startNum;
  for (const item of items) {
    const val = String(item[field] || '');
    const match = val.match(/(\d+)$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (parsed > max) max = parsed;
    }
  }
  const next = max + 1;
  return `${prefix}${padLen ? String(next).padStart(padLen, '0') : next}`;
}

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

module.exports = {
  todayIso,
  addDaysIso,
  nowTimestamp,
  num,
  safeSheetText,
  nextSequentialId,
  parseCsvLine,
};
