/** Decimal-safe money maths using integers (no floating point). All values are strings in/out. */
const SCALE_Q = 1000n; // quantity: up to 3 decimals
const toScaled = (v: string | number | undefined | null, dec: number): bigint | null => {
  const t = String(v ?? '').trim();
  if (t === '') return 0n;
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [i, f = ''] = t.split('.');
  return BigInt(i + (f + '0'.repeat(dec)).slice(0, dec));
};
const fmtPaise = (p: bigint) => { const s = p < 0n ? -p : p; const str = s.toString().padStart(3, '0'); return `${p < 0n ? '-' : ''}${str.slice(0, -2)}.${str.slice(-2)}`; };

export function isNumberText(v: string) { return v.trim() === '' || /^\d+(\.\d+)?$/.test(v.trim()); }

/** qty x rate -> amount string with 2 decimals (half-up). Lump sum: amount = rate. */
export function lineAmount(qty: string, rate: string, unit?: string): string {
  const r = toScaled(rate, 2); if (r === null) return '0.00';
  if ((unit ?? '').trim().toLowerCase() === 'ls') return fmtPaise(r);
  const q = toScaled(qty, 3); if (q === null) return '0.00';
  const prod = q * r; // scale 1000 * 100
  return fmtPaise((prod + SCALE_Q / 2n) / SCALE_Q);
}
const toPaise = (s: string) => toScaled(s, 2) ?? 0n;

// ---------- the amount of one item
// Quantity is free text. A plain number (or nothing) is multiplied by the rate exactly as before; a lump sum (unit "Ls")
// is the rate. Any other quantity ("2 sets", "As per drawing") cannot be calculated, so the amount is typed by hand.
export const isLumpSum = (unit: string) => (unit ?? '').trim().toLowerCase() === 'ls';
/** true when the amount is typed by hand (the quantity is not a plain number and the item is not a lump sum). */
export const isManualAmount = (it: { qty: string; unit: string }) => !isLumpSum(it.unit) && !isNumberText(it.qty ?? '');
/** A money value typed by hand: digits with up to 2 decimals. */
export const isMoneyText = (v: string) => /^\d{1,13}(\.\d{0,2})?$/.test((v ?? '').trim());
/** The amount of an item as a string with 2 decimals: calculated, or the typed amount (invalid or empty = 0.00). */
export function itemAmount(it: { qty: string; unit: string; rate: string; amount: string }): string {
  if (!isManualAmount(it)) return lineAmount(it.qty, it.rate, it.unit);
  const t = (it.amount ?? '').trim();
  return isMoneyText(t) ? fmtPaise(toScaled(t.endsWith('.') ? t.slice(0, -1) : t, 2) ?? 0n) : '0.00';
}
export function totals(amounts: string[], gstPercent: string) {
  const sub = amounts.reduce((t, a) => t + toPaise(a), 0n);
  const g = toScaled(gstPercent, 2) ?? 0n; // percent x100
  const gst = (sub * g + 5000n) / 10000n;
  return { subtotal: fmtPaise(sub), gst: fmtPaise(gst), grand: fmtPaise(sub + gst) };
}
/** Indian digit grouping: 1234567.5 -> 12,34,567.50 */
export function inr(v: string | number): string {
  const [i, f = '00'] = String(v).split('.');
  const neg = i.startsWith('-'); const d = neg ? i.slice(1) : i;
  const last3 = d.slice(-3), rest = d.slice(0, -3);
  const g = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return `${neg ? '-' : ''}${g}.${(f + '00').slice(0, 2)}`;
}
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : ''));
const three = (n: number) => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + two(n % 100) : '') : two(n));
export function amountInWords(v: string): string {
  const [ip, fp = '00'] = v.replace('-', '').split('.');
  let n = parseInt(ip, 10); const paise = parseInt((fp + '00').slice(0, 2), 10);
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7); n %= 1e7; const lakh = Math.floor(n / 1e5); n %= 1e5; const th = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${three(crore)} ${crore === 1 ? 'Crore' : 'Crores'}`);
  if (lakh) parts.push(`${two(lakh)} ${lakh === 1 ? 'Lakh' : 'Lakhs'}`);
  if (th) parts.push(`${two(th)} Thousand`);
  if (n) parts.push(three(n));
  if (!parts.length) parts.push('Zero');
  let out = `${parts.join(' ')} Rupees`;
  if (paise) out += ` and ${two(paise)} Paise`;
  return out + ' Only';
}
