// Keyboard rules of the size rows a), b), c) ... as plain functions (no React), so they can be tested.
// Each returns the new rows and the row to put the cursor in, or null when the key does nothing.
import { MAX_SIZES } from './types';

export type RowChange = { rows: string[]; focus: number } | null;

/**
 * Enter in row i: a new empty row below it, cursor there. Nothing happens on an empty row, or when there are already
 * MAX_SIZES rows. If the row below is already empty, the cursor just moves there (no second empty row).
 */
export function enterRow(rows: string[], i: number): RowChange {
  if (!rows[i]?.trim()) return null;
  if (i + 1 < rows.length && !rows[i + 1].trim()) return { rows, focus: i + 1 };
  if (rows.length >= MAX_SIZES) return null;
  return { rows: [...rows.slice(0, i + 1), '', ...rows.slice(i + 1)], focus: i + 1 };
}

/** Backspace in an empty row (not the first): the row is removed and the cursor goes to the end of the row above. */
export function backspaceRow(rows: string[], i: number): RowChange {
  if (i === 0 || rows[i] !== '') return null;
  return { rows: rows.filter((_, k) => k !== i), focus: i - 1 };
}

/** The remove button of row i. Row a) always stays: removing the only row just empties it. */
export function removeRow(rows: string[], i: number): RowChange {
  if (rows.length <= 1) return { rows: [''], focus: 0 };
  return { rows: rows.filter((_, k) => k !== i), focus: Math.max(0, i - 1) };
}
