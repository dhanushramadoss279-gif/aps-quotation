'use strict';
// Decimal-safe money maths with integers (BigInt). Mirrors frontend/src/lib/money.ts.
const toScaled = (v, dec) => {
  const t = String(v ?? '').trim();
  if (t === '') return 0n;
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  return BigInt(i + (f + '0'.repeat(dec)).slice(0, dec));
};
const fmt = (p) => { const s = p < 0n ? -p : p; const str = s.toString().padStart(3, '0'); return `${p < 0n ? '-' : ''}${str.slice(0, -2)}.${str.slice(-2)}`; };
function lineAmount(qty, rate, unit) {
  const r = toScaled(rate, 2); if (r === null) return null;
  if (String(unit ?? '').trim().toLowerCase() === 'ls') return fmt(r);
  const q = toScaled(qty, 3); if (q === null) return null;
  return fmt((q * r + 500n) / 1000n);
}
function totals(amounts, gstPercent) {
  const sub = amounts.reduce((t, a) => t + toScaled(a, 2), 0n);
  const g = toScaled(gstPercent, 2); if (g === null) return null;
  const gst = (sub * g + 5000n) / 10000n;
  return { subtotal: fmt(sub), gstAmount: fmt(gst), grandTotal: fmt(sub + gst) };
}
// Quantity is free text. A plain number (or nothing) is multiplied by the rate; a lump sum ("Ls") is the rate; any other
// quantity ("2 sets") makes the amount typed by hand. Mirrors itemAmount in frontend/src/lib/money.ts.
const isLumpSum = (unit) => String(unit ?? '').trim().toLowerCase() === 'ls';
const isPlainNumber = (v) => { const t = String(v ?? '').trim(); return t === '' || /^\d+(\.\d+)?$/.test(t); };
const isManualAmount = (qty, unit) => !isLumpSum(unit) && !isPlainNumber(qty);
/** A typed amount: digits with up to 2 decimals -> "1234.50"; anything else -> null. */
const money = (v) => { const t = String(v ?? '').trim().replace(/\.$/, ''); if (!/^\d{1,13}(\.\d{1,2})?$/.test(t)) return null; return fmt(toScaled(t, 2)); };
module.exports = { lineAmount, totals, isManualAmount, money };
