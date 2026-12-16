// Auto-fill of "Add quotation" from Word (.docx) and PowerPoint (.pptx) files, with the same rules as for PDFs.
// The files are small .docx/.pptx made here (a ZIP with the XML parts Word and PowerPoint write); no customer files.
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';
import { zipSync, strToU8 } from 'fflate';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let vite; let office;
before(async () => {
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  office = await vite.ssrLoadModule('/src/lib/officeText.ts');
});
after(async () => { await vite?.close(); });

// ---------- Word
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const run = (t) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const p = (...texts) => `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${texts.map(run).join('')}</w:p>`;
const cell = (...paras) => `<w:tc><w:tcPr/>${paras.join('')}</w:tc>`;
const table = (...rowsOfCells) => `<w:tbl><w:tblPr/>${rowsOfCells.map((cells) => `<w:tr>${cells.join('')}</w:tr>`).join('')}</w:tbl>`;
const docx = (body, extra = {}) => zipSync({
  '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'),
  'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`),
  ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])),
});
const fromDocx = (body, extra) => office.fieldsFromOffice('docx', docx(body, extra));

test('docx: Ref.No, first line after "To," and after "PROJECT ADDRESS" (paragraphs)', () => {
  const body = p('GST NO : 29ANDPA0238J1ZA') + p('Ref.No: ', 'AR101') + p('Date: 14/12/2026') + p('To,') + p('') + p('Soundarya decorators') + p('No. 5, Indiranagar')
    + p('PROJECT ADDRESS') + p('Mumbai project') + p('Plot 7, Andheri East');
  assert.deepEqual(fromDocx(body), { fields: { refNumber: 'AR101', companyName: 'Soundarya decorators', projectName: 'Mumbai project' }, extras: { subject: '', topics: [] }, hasText: true });
});

test('docx: "To," and Account Details side by side in a table stay in their own columns; a line break counts as a new line', () => {
  const body = table(
    [cell(p('Ref.No: VA096_2')), cell(p('Date: 14/12/2026'))],
    [cell(p('To,'), `<w:p>${run('Sri Lakshmi Builders')}<w:r><w:br/></w:r>${run('Jayanagar, Bengaluru')}</w:p>`), cell(p('Account Details'), p('Name:- APS Fabrication'))],
  ) + p('PROJECT ADDRESS') + p('Office stairs &amp; railing'.replace('&amp;', '&'));
  assert.deepEqual(fromDocx(body).fields, { refNumber: 'VA096_2', companyName: 'Sri Lakshmi Builders', projectName: 'Office stairs & railing' });
});

test('docx: the number in the page header is found; XML entities are decoded; old-Word fallback copies are not read twice', () => {
  const header = `<?xml version="1.0"?><w:hdr ${W}>${p('Ref No : APS/2026/07.3')}</w:hdr>`;
  const body = p('To,') + `<w:p><mc:AlternateContent><mc:Choice>${run('')}</mc:Choice><mc:Fallback>${run('FALLBACK')}</mc:Fallback></mc:AlternateContent></w:p>`
    + '<w:p><w:r><w:t>A &amp; B Steels &#8211; Unit&#x20;2</w:t></w:r></w:p>';
  const r = office.fieldsFromOffice('docx', docx(body, { 'word/header1.xml': header }));
  assert.equal(r.fields.refNumber, 'APS/2026/07.3');
  assert.equal(r.fields.companyName, 'A & B Steels – Unit 2');
  assert.equal(r.fields.projectName, '');
});

test('docx: nothing found -> empty fields; no text -> hasText false; not a ZIP -> error; an oversized part is not unpacked', () => {
  assert.deepEqual(fromDocx(p('Quotation') + p('Thank you')).fields, { refNumber: '', companyName: '', projectName: '' });
  assert.equal(fromDocx(p('')).hasText, false);
  assert.throws(() => office.fieldsFromOffice('docx', strToU8('%PDF-1.4 not a zip')));
  // a document.xml of 6 MB (over the 5 MB limit per part) is skipped, not unpacked
  const big = docx(p('Ref.No: BIG1') + p('x'.repeat(6 * 1024 * 1024)));
  assert.deepEqual(office.fieldsFromOffice('docx', big), { fields: { refNumber: '', companyName: '', projectName: '' }, extras: { subject: '', topics: [] }, hasText: false });
});

// ---------- PowerPoint
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const EMU = 12700;
const box = (x, y, ...paras) => `<p:sp><p:nvSpPr/><p:spPr><a:xfrm><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="1" cy="1"/></a:xfrm></p:spPr><p:txBody>${paras.map((t) => `<a:p><a:r><a:t>${esc(t)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
const slide = (...shapes) => `<?xml version="1.0"?><p:sld ${A}><p:cSld><p:spTree>${shapes.join('')}</p:spTree></p:cSld></p:sld>`;
const pptx = (...slides) => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'ppt/presentation.xml': strToU8('<p:presentation/>'), ...Object.fromEntries(slides.map((s, i) => [`ppt/slides/slide${i + 1}.xml`, strToU8(s)])) });

test('pptx: text boxes by position; "To," with the customer below, Account Details in a box to the right', () => {
  const s1 = slide(
    box(40, 30, 'Ref.No: P-77'), box(420, 30, 'Date: 14/12/2026'),
    box(40, 60, 'To,', 'Metro Constructions', 'Chennai'), box(420, 62, 'Account Details', 'Name:- APS'),
    box(40, 140, 'PROJECT ADDRESS', 'Airport canopy'),
  );
  assert.deepEqual(office.fieldsFromOffice('pptx', pptx(s1)), { fields: { refNumber: 'P-77', companyName: 'Metro Constructions', projectName: 'Airport canopy' }, extras: { subject: '', topics: [] }, hasText: true });
});

test('pptx: a line break inside a paragraph, slides read in order, a table with PROJECT ADDRESS in the first column', () => {
  const br = `<p:sp><p:spPr><a:xfrm><a:off x="${40 * EMU}" y="${60 * EMU}"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>To,</a:t></a:r><a:br/><a:r><a:t>Kaveri Steels</a:t></a:r></a:p></p:txBody></p:sp>`;
  const tbl = `<p:graphicFrame><p:xfrm><a:off x="${40 * EMU}" y="${200 * EMU}"/></p:xfrm><a:graphic><a:graphicData><a:tbl>`
    + `<a:tr><a:tc><a:txBody><a:p><a:r><a:t>PROJECT ADDRESS</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Bank: SBI</a:t></a:r></a:p></a:txBody></a:tc></a:tr>`
    + `<a:tr><a:tc><a:txBody><a:p><a:r><a:t>Ring road flyover</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>IFSC</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const file = pptx(slide(box(40, 20, 'Ref.No: K1'), br, tbl), slide(box(40, 20, 'Ref.No: SECOND')));
  assert.deepEqual(office.fieldsFromOffice('pptx', file).fields, { refNumber: 'K1', companyName: 'Kaveri Steels', projectName: 'Ring road flyover' });
  assert.deepEqual(office.fieldsFromOffice('pptx', pptx(slide(box(40, 20, 'Hello')))).fields, { refNumber: '', companyName: '', projectName: '' });
});

// ---------- Subject and topics (item titles) from Word and PowerPoint
const plain = (t) => `<w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const pp = (...texts) => `<w:p>${texts.map(plain).join('')}</w:p>`; // not bold
const offBold = (t) => `<w:p><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t>${esc(t)}</w:t></w:r></w:p>`; // bold switched off

test('docx: subject without its label (case kept); bold titles in the Description column become topics', () => {
  const body = p('Ref.No: AR7') + pp('Sub: Quotation for Gate and Railing work') + table(
    [cell(p('Sl. No')), cell(p('Description of the works')), cell(p('Qty')), cell(p('Rate')), cell(p('Amount'))],
    [cell(pp('1.')), cell(p('Main gate'), p('Using Materials:'), pp('a) 40mm x 40mm MS pipe'), p('Specification:'), pp('As per our discussion')), cell(pp('1 Nos')), cell(pp('5000')), cell(pp('5000'))],
    [cell(pp('2.')), cell(p('Staircase railing'), pp('SS 304 pipe')), cell(pp('20 rft')), cell(pp('900')), cell(pp('18000'))],
    [cell(pp('3.')), cell(pp('Transport charges')), cell(pp('Ls')), cell(pp('')), cell(pp('2000'))],
    [cell(pp('4.')), cell(offBold('Grill work'), pp('12mm rod')), cell(pp('10')), cell(pp('')), cell(pp('1'))],
    [cell(pp('5.')), cell(p('main  GATE')), cell(pp('1')), cell(pp('')), cell(pp('1'))],
    [cell(pp('')), cell(p('GRAND TOTAL')), cell(pp('')), cell(pp('')), cell(pp('25000'))],
  ) + p('Notes:') + p('Painting extra');
  const r = fromDocx(body);
  assert.equal(r.extras.subject, 'Quotation for Gate and Railing work');
  assert.deepEqual(r.extras.topics, ['MAIN GATE', 'STAIRCASE RAILING']); // not bold, bold switched off, repeats: left out
});

test('docx/pptx: no table or no bold titles -> empty topics; no subject line -> empty subject', () => {
  assert.deepEqual(fromDocx(p('To,') + p('Acme') + pp('Gate work')).extras, { subject: '', topics: [] });
  const notBold = table([cell(p('Sl. No')), cell(p('Description')), cell(p('Qty'))], [cell(pp('1.')), cell(pp('Metal Sheet')), cell(pp('10'))]);
  assert.deepEqual(fromDocx(notBold).extras.topics, []);
});

test('pptx: subject and bold item titles from a table on a slide', () => {
  const c = (t, b) => `<a:tc><a:txBody><a:p><a:r><a:rPr lang="en-IN"${b ? ' b="1"' : ''}/><a:t>${esc(t)}</a:t></a:r></a:p></a:txBody></a:tc>`;
  const row = (...cells) => `<a:tr>${cells.join('')}</a:tr>`;
  const tbl = `<p:graphicFrame><p:xfrm><a:off x="${40 * EMU}" y="${300 * EMU}"/></p:xfrm><a:graphic><a:graphicData><a:tbl>`
    + row(c('Sl. No', 1), c('Description of the works', 1), c('Qty', 1)) + row(c('1.'), c('Ridge cap', 1), c('10'))
    + row(c(''), c('Using Materials', 1), c('')) + row(c('2.'), c('0.5mm sheet'), c('5')) + row(c('3.'), c('Down pipe', 1), c('4'))
    + `</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const s1 = slide(box(40, 40, 'Ref.No: P-9'), box(40, 200, 'SUBJECT: Roofing work'), tbl);
  assert.deepEqual(office.fieldsFromOffice('pptx', pptx(s1)).extras, { subject: 'Roofing work', topics: ['RIDGE CAP', 'DOWN PIPE'] });
});
