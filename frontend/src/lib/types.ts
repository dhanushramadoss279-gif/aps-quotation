export interface Company { name: string; tagline: string; established: string; address: string; phone: string; email: string; contactLine: string; logo: string; signature: string; /** Printed as "GST NO : ..." in the first-page header; empty = not printed. */ gstNo?: string; showSignature: boolean; bankName: string; accountNo: string; ifsc: string; branch: string }
export interface Item {
  workTitle: string; materialName: string; grade: string; thickness: string; finish: string;
  /** Size rows a), b), c) ... (at most MAX_SIZES). Quotations saved before this held one `size` string; see normalizeItem. */
  sizes: string[];
  /** Saved before the size rows existed. Only read (by normalizeItem), never written. */
  size?: string;
  description: string; materialsHeading: boolean; specHeading: boolean; listStyle: 'number' | 'alpha' | 'none'; specification: string; images: string[];
  /** Quantity as typed: a plain number ("475") is multiplied by the rate; text ("2 sets") makes `amount` typed by hand. */
  qty: string;
  /** Unit of the quantity, printed next to it in the PDF ("475 kgs"). "Ls" = lump sum (amount = rate). */
  unit: string; rate: string; amount: string;
}
export interface Quotation {
  _id?: string; refNumber: string; date: string; subject: string;
  customer: { name: string; address: string; mobile: string }; projectName: string; projectAddress: string;
  items: Item[]; gstPercent: string; notes: string;
  company: Company; subtotal: string; gstAmount: string; grandTotal: string;
  createdAt?: string; updatedAt?: string;
  /** "ok" when the PDF and JSON copy are in Google Drive. */
  pdfStatus?: 'ok' | 'pending'; pdfMessage?: string;
  /** Set on a revision: id of the quotation it was edited from, and the base number (400 for 400_2). */
  revisionOf?: string; baseNo?: string;
}
export const UNITS = ['Nos', 'kgs', 'rft', 'sq ft', 'sq mt', 'sides', 'Ls', 'mm', 'cm', 'inch', 'ft', 'm'];
export const DEFAULT_NOTES = [
  '50% advance', '30% payment', '• Coating materials (before went to coating process)', '• Materials reach to site and start with the work need to release',
  'Final payment made "upon completion," of work', '18%GST extra', 'SAC/HSN Code: 00440410',
  'Civil, Water, Electrical Supply, Scaffolding this all should provide from the customer if its needed',
].join('\n');
export const DEFAULT_SPEC = 'As per our discussion, we use the above materials to do this work.';
export const blankItem = (): Item => ({ workTitle: '', materialName: '', grade: '', thickness: '', sizes: [''], finish: '', description: '', materialsHeading: true, specHeading: true, listStyle: 'number', specification: '', images: [], qty: '', unit: '', rate: '', amount: '0.00' });

// ---------- size rows
export const MAX_SIZES = 40;
export const SIZE_MAX_LENGTH = 120;
/** Row label for index i: a) ... z), then aa) ab) ... */
export function sizeLabel(i: number): string {
  const letter = (n: number) => String.fromCharCode(97 + n);
  return (i < 26 ? letter(i) : letter(Math.floor(i / 26) - 1) + letter(i % 26)) + ')';
}
/** The filled size rows, trimmed (what is saved and printed). */
export const filledSizes = (it: Pick<Item, 'sizes' | 'size'>): string[] =>
  (Array.isArray(it.sizes) ? it.sizes : typeof it.size === 'string' ? [it.size] : []).map((s) => String(s ?? '').trim()).filter(Boolean);
/**
 * An item as the form and the PDF use it. A quotation saved before the size rows had one `size` string: it becomes
 * row a) exactly as it was (not split). The item's `unit` was already the quantity's unit, so it stays where it is.
 */
export function normalizeItem(it: Partial<Item>): Item {
  const { size, ...rest } = it;
  const sizes = Array.isArray(it.sizes) && it.sizes.length ? it.sizes.map((s) => String(s ?? '')) : typeof size === 'string' && size.trim() ? [size] : [''];
  return { ...blankItem(), ...rest, sizes };
}
