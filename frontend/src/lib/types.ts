export interface Company { name: string; tagline: string; established: string; address: string; phone: string; email: string; contactLine: string; logo: string; signature: string; /** Printed as "GST NO : ..." in the first-page header; empty = not printed. */ gstNo?: string; showSignature: boolean; bankName: string; accountNo: string; ifsc: string; branch: string }
export interface Item {
  workTitle: string; materialName: string; grade: string; thickness: string; size: string; finish: string;
  description: string; materialsHeading: boolean; specHeading: boolean; listStyle: 'number' | 'alpha' | 'none'; specification: string; images: string[];
  qty: string; unit: string; rate: string; amount: string;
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
export const blankItem = (): Item => ({ workTitle: '', materialName: '', grade: '', thickness: '', size: '', finish: '', description: '', materialsHeading: true, specHeading: true, listStyle: 'number', specification: '', images: [], qty: '', unit: '', rate: '', amount: '0.00' });
