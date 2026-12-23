import { fmtINR, esc } from './utils.js';

export function buildCategoryBarSvg(categories) {
  if (!categories.length) return '<div class="empty-state">No inventory data yet</div>';
  const top = categories.slice(0, 6);
  const maxVal = Math.max(...top.map((c) => c.value), 1);
  const rowH = 36;
  const height = top.length * rowH + 12;
  const palette = ['#0f4c81', '#1a659e', '#0d7a5f', '#2b8a78', '#3c6e71', '#64748b'];

  const bars = top.map((c, idx) => {
    const y = idx * rowH + 8;
    const pct = Math.max(2, (c.value / maxVal) * 100);
    return `
      <g transform="translate(0, ${y})">
        <text x="0" y="13" fill="#334155" font-size="12" font-weight="600" font-family="Plus Jakarta Sans, sans-serif">${esc(c.category)}</text>
        <text x="480" y="13" text-anchor="end" fill="#0f172a" font-size="11.5" font-weight="600" font-family="JetBrains Mono, monospace">${esc(fmtINR(c.value, true))}</text>
        <rect x="0" y="19" width="480" height="8" rx="4" fill="#edf1f6"/>
        <rect x="0" y="19" width="${(480 * pct / 100).toFixed(1)}" height="8" rx="4" fill="${palette[idx % palette.length]}"/>
      </g>
    `;
  }).join('');

  return `<svg viewBox="0 0 480 ${height}" style="width:100%;height:auto;display:block;" role="img" aria-label="Inventory valuation by category">${bars}</svg>`;
}

export function buildOrderStatusDonut(counts) {
  const entries = [
    { key: 'Delivered', color: '#0d7a5f' },
    { key: 'Shipped', color: '#0f4c81' },
    { key: 'Confirmed', color: '#2b8a78' },
    { key: 'Processing', color: '#3b82f6' },
    { key: 'Pending', color: '#d97706' },
    { key: 'Cancelled', color: '#b91c1c' },
  ].map((e) => ({ ...e, count: counts[e.key] || 0 })).filter((e) => e.count > 0);

  const total = entries.reduce((s, e) => s + e.count, 0);
  if (!total) return '<div class="empty-state">No orders yet</div>';

  const r = 56;
  const cx = 74;
  const cy = 74;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const slices = entries.map((e) => {
    const len = (e.count / total) * circ;
    const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${e.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`;
    offset += len;
    return el;
  }).join('');

  const legend = entries.map((e) => `
    <div class="legend-row">
      <div class="legend-left">
        <span class="legend-swatch" style="background:${e.color}"></span>
        <span>${esc(e.key)}</span>
      </div>
      <span class="mono" style="font-weight:600">${e.count} <span style="color:var(--text-muted);font-weight:400">(${Math.round(e.count / total * 100)}%)</span></span>
    </div>
  `).join('');

  return `
    <div style="display:flex;align-items:center;gap:22px;flex-wrap:wrap;">
      <svg viewBox="0 0 148 148" style="width:148px;height:148px;flex-shrink:0;" role="img" aria-label="Order status distribution">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#edf1f6" stroke-width="18"/>
        ${slices}
        <text x="${cx}" y="${cy - 3}" text-anchor="middle" fill="#0f172a" font-size="22" font-weight="800" font-family="Plus Jakarta Sans, sans-serif">${total}</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="#64748b" font-size="10.5" font-weight="600" font-family="Plus Jakarta Sans, sans-serif">ORDERS</text>
      </svg>
      <div class="chart-legend" style="flex:1;min-width:150px;margin-top:0;">${legend}</div>
    </div>
  `;
}
