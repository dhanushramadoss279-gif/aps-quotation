'use strict';
// Quotation revision numbers: editing 400 saves a new quotation 400_1, then 400_2, ...
// Editing 400_1 also uses base 400 and takes the next free number.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The number without a trailing _<digits>: "400_2" -> "400", "400" -> "400". */
const baseOf = (no) => String(no).trim().replace(/_\d+$/, '') || String(no).trim();
/** Matches the base itself and every revision of it: 400, 400_1, 400_2 ... */
const familyRegex = (base) => new RegExp(`^${esc(base)}(_(\\d+))?$`);
/** Highest existing revision + 1 (1 when there is none yet). */
function nextNumber(base, existingNumbers) {
  const re = familyRegex(base); let max = 0;
  for (const no of existingNumbers) { const m = re.exec(String(no)); if (m && m[2]) max = Math.max(max, parseInt(m[2], 10)); }
  return `${base}_${max + 1}`;
}
/**
 * A key whose plain (binary) string order is the natural, number-aware order of quotation numbers:
 * 1, 1_1, 2, 3, 10, 11 and 400, 400_1, 400_2, 400_10. Every run of digits becomes its length (2 digits) followed by
 * the digits without leading zeros, so a longer number always sorts after a shorter one; letters are compared
 * without case. An original always comes before its revisions, because its key is a prefix of theirs.
 */
const naturalKey = (no) => String(no).trim().toLowerCase()
  .replace(/\d+/g, (d) => { const n = d.replace(/^0+/, '') || '0'; return String(n.length).padStart(2, '0') + n; });
module.exports = { baseOf, nextNumber, familyRegex, naturalKey };
