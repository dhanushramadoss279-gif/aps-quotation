// Auto-fill rules of "Add quotation", tested on PDFs made with the app's own PDF code (src/lib/pdf.ts, loaded through
// Vite like in the browser) and read back with pdf.js, exactly as the dialog does. No customer PDFs are used.
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaults = createRequire(path.join(root, '..', 'backend', 'package.json'))('./src/defaults.js');
let vite; let pdf; let text; let rules; let jsPDF;
before(async () => {
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  pdf = await vite.ssrLoadModule('/src/lib/pdf.ts');
  text = await vite.ssrLoadModule('/src/lib/pdfText.ts');
  rules = await vite.ssrLoadModule('/src/lib/pdfFields.ts');
  ({ jsPDF } = await import('jspdf'));
});
after(async () => { await vite?.close(); });

const quotation = (o = {}) => pdf.recompute({
  refNumber: 'AR101', date: '2026-12-14', subject: 'QUOTATION FOR FABRICATION WORK',
  customer: { name: 'Soundarya decorators', address: 'No. 5, 1st Main\nIndiranagar, Bengaluru', mobile: '9000000000' },
  projectName: 'Mumbai project', projectAddress: 'Plot 7, Andheri East, Mumbai',
  items: [{ workTitle: 'GATE', materialName: 'MS Pipe', grade: 'IS 2062', thickness: '2 mm', size: '10 x 10 ft', finish: 'Powder coated', description: '', materialsHeading: true, specHeading: true, listStyle: 'number', specification: '', images: [], qty: '10', unit: 'kgs', rate: '160', amount: '0' }],
  gstPercent: '0', notes: defaults.notes, company: defaults.company(), subtotal: '0', gstAmount: '0', grandTotal: '0', ...o,
});
/** Builds the PDF with the app's code and reads it like the dialog does. */
const fieldsOf = async (q) => {
  const bytes = new Uint8Array(pdf.buildQuotationPdf(q).output('arraybuffer'));
  const lines = await text.linesFromPdf(pdfjs, bytes);
  return { fields: rules.fieldsFromLines(lines), lines };
};

test('a quotation like AR101: number, company and project are found', async () => {
  const { fields, lines } = await fieldsOf(quotation());
  assert.deepEqual(fields, { refNumber: 'AR101', companyName: 'Soundarya decorators', projectName: 'Mumbai project' });
  // the customer line shares its row with "Account Details" on the right: they stay separate segments
  const row = lines.find((l) => l.segments.some((s) => s.text === 'Soundarya decorators'));
  assert.ok(row.segments.length >= 2 && row.text.includes('Account Details'), row.text);
});

test('revision numbers, slashes and other customers', async () => {
  assert.deepEqual((await fieldsOf(quotation({ refNumber: '400_1', customer: { name: 'Sri Lakshmi Builders', address: '', mobile: '' }, projectName: 'Office stairs' }))).fields,
    { refNumber: '400_1', companyName: 'Sri Lakshmi Builders', projectName: 'Office stairs' });
  assert.equal((await fieldsOf(quotation({ refNumber: 'APS/2026/07.3' }))).fields.refNumber, 'APS/2026/07.3');
});

test('without a project name the first line under PROJECT ADDRESS is used; without both the project stays empty', async () => {
  assert.equal((await fieldsOf(quotation({ projectName: '' }))).fields.projectName, 'Plot 7, Andheri East, Mumbai');
  assert.equal((await fieldsOf(quotation({ projectName: '', projectAddress: '' }))).fields.projectName, '');
});

test('a long company name: the first line under "To," (as printed)', async () => {
  const long = 'Soundarya decorators and interior contractors private limited, Mumbai and Bengaluru branch office';
  const { fields } = await fieldsOf(quotation({ customer: { name: long, address: '', mobile: '' } }));
  assert.ok(fields.companyName.length > 10 && long.startsWith(fields.companyName), fields.companyName);
});

test('a PDF without text (scanned) gives no lines and empty fields', async () => {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.addImage('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'PNG', 40, 40, 500, 700);
  const lines = await text.linesFromPdf(pdfjs, new Uint8Array(doc.output('arraybuffer')));
  assert.equal(lines.length, 0);
  assert.deepEqual(rules.fieldsFromLines(lines), { refNumber: '', companyName: '', projectName: '' });
});

test('rules on rebuilt lines: Ref.No spellings, case, spaces; same row = same line; nothing found = empty', () => {
  const P = (str, x, y) => ({ str, x, y, w: str.length * 5, h: 9 });
  const num = (s) => rules.fieldsFromLines(rules.buildLines([P(s, 40, 700)])).refNumber;
  assert.equal(num('Ref.No: AR101'), 'AR101');
  assert.equal(num('Ref No AR101'), 'AR101');
  assert.equal(num('REF. NO : va-96_2'), 'va-96_2');
  assert.equal(num('ref.no:AR101.'), 'AR101'); // a full stop after the number is not part of it
  assert.equal(num('Reference AR101'), '');
  // pieces of one row are joined; a slightly different baseline is the same row; rows are read top to bottom
  const lines = rules.buildLines([P('Date: 14-12-2026', 422, 700.8), P('Ref.No:', 40, 700), P('AR', 78, 700), P('101', 88, 700.4), P('To,', 40, 684), P('Acme Steel', 40, 671), P('Account Details', 428, 672)]);
  assert.equal(lines.length, 3);
  assert.deepEqual(rules.fieldsFromLines(lines), { refNumber: 'AR101', companyName: 'Acme Steel', projectName: '' });
  // the value is taken from the heading's column, skipping empty rows
  const proj = rules.buildLines([P('PROJECT ADDRESS', 40, 600), P('Bank: SBI', 430, 588), P('Mumbai project', 40, 575)]);
  assert.equal(rules.fieldsFromLines(proj).projectName, 'Mumbai project');
  assert.deepEqual(rules.fieldsFromLines([]), { refNumber: '', companyName: '', projectName: '' });
});

// ---------- Subject and topics (item titles)
const extrasOf = async (q) => rules.extrasFromLines(await text.linesFromPdf(pdfjs, new Uint8Array(pdf.buildQuotationPdf(q).output('arraybuffer')), 8, true));
const item = (o) => ({ workTitle: '', materialName: 'MS Pipe', grade: '', thickness: '2 mm', size: '', finish: '', description: '', materialsHeading: true, specHeading: true, listStyle: 'number', specification: 'As per our discussion', images: [], qty: '10', unit: 'kgs', rate: '160', amount: '0', ...o });

test('app PDF: the subject without "SUBJECT:" as printed; the bold item titles in order, in capitals', async () => {
  const r = await extrasOf(quotation({ subject: 'Quotation for Gate & Railing work', items: [item({ workTitle: 'gate' }), item({ workTitle: '' }), item({ workTitle: 'Staircase railing' }), item({ workTitle: 'GATE' })] }));
  assert.equal(r.subject, 'Quotation for Gate & Railing work');
  assert.deepEqual(r.topics, ['GATE', 'STAIRCASE RAILING']); // the item without a title adds nothing; a repeat is left out
});

test('app PDF: titles on later pages are found; at most 40', async () => {
  const many = Array.from({ length: 45 }, (_, i) => item({ workTitle: `Gate ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` }));
  const r = await text.linesFromPdf(pdfjs, new Uint8Array(pdf.buildQuotationPdf(quotation({ items: many.slice(0, 12) })).output('arraybuffer')), 8, true);
  assert.ok(r.some((l) => l.page > 1), 'the items go over more than one page');
  assert.equal(rules.topicsFromLines(r).length, 12);
  const lines = rules.buildLines([P2('Sl. No', 50, 800, true), P2('Description', 150, 800, true), P2('Qty', 400, 800, true),
    ...many.flatMap((it, i) => [P2(`${i + 1}.`, 60, 780 - i * 15), P2(it.workTitle, 90, 780 - i * 15, true)])]);
  assert.equal(rules.topicsFromLines(lines).length, 40);
});

const P2 = (str, x, y, bold = false) => ({ str, x, y, w: str.length * 5, h: 10, bold });
const table = (...rows) => rules.buildLines([P2('Sl. No', 50, 800, true), P2('Description of the works', 150, 800, true), P2('Qty', 400, 800, true), ...rows]);

test('rules: subject spellings; "Sub total" is not a subject; a "QUOTATION FOR" line above the table; nothing -> empty', () => {
  const subj = (...l) => rules.subjectFromLines(rules.buildLines(l.map((s, i) => P2(s, 40, 700 - i * 20))));
  assert.equal(subj('SUBJECT: QUOTATION FOR FABRICATION WORK'), 'QUOTATION FOR FABRICATION WORK');
  assert.equal(subj('Sub:  Quotation for  gate work'), 'Quotation for gate work');
  assert.equal(subj('SUB.- roofing'), 'roofing');
  assert.equal(subj('Sub total 5000'), '');
  assert.equal(subj('To,', 'Quotation for Railing work'), 'Quotation for Railing work');
  assert.equal(subj('To,', 'Acme'), '');
  assert.equal(rules.subjectFromLines(table(P2('Quotation for x', 90, 700))), ''); // inside the table: not the subject
});

test('rules: only bold titles at the column edge; headings, sizes, sentences, totals and terms are not topics', () => {
  const t = table(
    P2('1.', 60, 780), P2('_Main gate –', 90, 780, true),
    P2('Using materials:-', 105, 765, true), P2('a) 40mm pipe', 105, 750, true),
    P2('Specification:', 90, 735, true), P2('As per our discussion we use the above materials', 90, 720, true),
    P2('2.', 60, 700), P2('25mm x 25 mm 2mm MS pipe', 90, 700, true),
    P2('Totally 8 places', 90, 688, true),
    P2('Window frame', 90, 670, true), P2('Using Material', 90, 655, true),
    P2('3.', 60, 630), P2('Transport charges', 90, 630),
    P2('4.', 60, 600), P2('Side panel – 4 Nos', 90, 604, true),
    P2('Note :-', 90, 560, true), P2('Shed', 90, 545, true), P2('Using materials', 105, 530, true),
  );
  assert.deepEqual(rules.topicsFromLines(t), ['MAIN GATE', 'WINDOW FRAME', 'SIDE PANEL']);
  // after the totals nothing counts
  assert.deepEqual(rules.topicsFromLines(table(P2('GRAND TOTAL', 90, 700, true), P2('1.', 60, 650), P2('Gate', 90, 650, true))), []);
  // no table header or no bold: nothing
  assert.deepEqual(rules.topicsFromLines(rules.buildLines([P2('1.', 60, 650), P2('Gate', 90, 650, true)])), []);
  assert.deepEqual(rules.topicsFromLines(table(P2('1.', 60, 650), P2('Metal Sheet', 90, 650))), []);
  assert.deepEqual(rules.extrasFromLines([]), { subject: '', topics: [] });
});
