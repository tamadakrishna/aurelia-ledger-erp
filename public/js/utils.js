const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

const INR_INT = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function fmtINR(n, compact = false) {
  const v = Number(n) || 0;
  return compact ? INR_INT.format(v) : INR.format(v);
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function badgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (['paid', 'in stock', 'delivered'].includes(s) || s.startsWith('synced')) return 'badge-success';
  if (['sent', 'confirmed', 'processing', 'shipped'].includes(s)) return 'badge-info';
  if (['low stock', 'partial', 'pending'].includes(s)) return 'badge-warn';
  if (['overdue', 'out of stock', 'cancelled'].includes(s)) return 'badge-danger';
  return 'badge-neutral';
}

export function toast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

export function amountInWordsINR(num) {
  const val = Math.round(Number(num) || 0);
  if (val === 0) return 'Zero Rupees Only';
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function twoDigits(n) {
    if (n < 20) return a[n];
    return `${b[Math.floor(n / 10)]}${n % 10 ? ' ' + a[n % 10] : ''}`;
  }
  function threeDigits(n) {
    if (n >= 100) {
      return `${a[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + twoDigits(n % 100) : ''}`;
    }
    return twoDigits(n);
  }
  const crore = Math.floor(val / 10000000);
  const lakh = Math.floor((val % 10000000) / 100000);
  const thousand = Math.floor((val % 100000) / 1000);
  const rest = val % 1000;
  const parts = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `${parts.join(' ')} Rupees Only`;
}

export function parseSpreadsheetLink(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const urlMatch = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
  if (urlMatch) {
    const id = urlMatch[1];
    return { id, url: `https://docs.google.com/spreadsheets/d/${id}/edit` };
  }
  if (/^[a-zA-Z0-9-_]{20,}$/.test(raw)) {
    return { id: raw, url: `https://docs.google.com/spreadsheets/d/${raw}/edit` };
  }
  return null;
}
