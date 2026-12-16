'use strict';
// Files that "Add quotation" accepts: PDF, Word, PowerPoint and Excel, at most 10 MB.
// The type is decided by the file name's extension AND checked against the file's first bytes; the MIME type the
// browser sends is not used. Macro-enabled Office files are refused (by extension, and by the macro part inside).
const { ValidationError } = require('./validate');

const UPLOAD_MAX = 10 * 1024 * 1024;
const MAGIC = {
  pdf: Buffer.from('%PDF-', 'latin1'),
  zip: Buffer.from([0x50, 0x4b, 0x03, 0x04]), // PK\x03\x04: .docx .pptx .xlsx
  ole: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), // .doc .ppt .xls
};
/** ext -> what it is. `part`: a file every real document of that kind has inside its ZIP. */
const TYPES = {
  pdf: { type: 'pdf', mime: 'application/pdf', magic: 'pdf' },
  docx: { type: 'word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: 'zip', part: 'word/document.xml' },
  doc: { type: 'word', mime: 'application/msword', magic: 'ole' },
  pptx: { type: 'ppt', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: 'zip', part: 'ppt/presentation.xml' },
  ppt: { type: 'ppt', mime: 'application/vnd.ms-powerpoint', magic: 'ole' },
  xlsx: { type: 'excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: 'zip', part: 'xl/workbook.xml' },
  xls: { type: 'excel', mime: 'application/vnd.ms-excel', magic: 'ole' },
};
const MACRO_EXTS = new Set(['docm', 'dotm', 'pptm', 'potm', 'ppsm', 'sldm', 'xlsm', 'xltm', 'xlam', 'ppam']);
const FILE_TYPES = ['pdf', 'word', 'ppt', 'excel'];
const ALLOWED_TEXT = 'Only PDF, Word (.docx, .doc), PowerPoint (.pptx, .ppt) and Excel (.xlsx, .xls) files can be added.';
const NAMES = { pdf: 'PDF', word: 'Word', ppt: 'PowerPoint', excel: 'Excel' };

const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || '').trim()); return m ? m[1].toLowerCase() : ''; };
/** Checks the name only (before the file is read): an allowed extension, never a macro file. Throws a ValidationError. */
function checkName(name) {
  const ext = extOf(name);
  if (MACRO_EXTS.has(ext)) throw new ValidationError(`Files with macros (.${ext}) are not allowed. Save it as .docx, .pptx or .xlsx (or as a PDF) and add that.`);
  if (!TYPES[ext]) throw new ValidationError(ALLOWED_TEXT);
  return ext;
}
// The macro part's name: plain in a ZIP's file list; UTF-16 in the directory of an old (OLE) Word/Excel file.
const VBA_ZIP = Buffer.from('vbaProject.bin', 'latin1');
const VBA_OLE = Buffer.from('_VBA_PROJECT', 'utf16le');
/**
 * The file's type from its name and content: { ext, type, mime }. Throws a ValidationError (400) when the content is
 * not that kind of file, or contains macros.
 */
function detect(name, buf) {
  const ext = checkName(name);
  const t = TYPES[ext];
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new ValidationError('The file is empty.');
  if (buf.length > UPLOAD_MAX) throw Object.assign(new ValidationError('The file is too large (max 10 MB).'), { status: 413 });
  const magic = MAGIC[t.magic];
  if (buf.length < magic.length || !buf.subarray(0, magic.length).equals(magic)) {
    throw new ValidationError(ext === 'pdf' ? 'This is not a PDF file (it does not start with %PDF).' : `This is not a real .${ext} file: its content does not match the extension.`);
  }
  if (t.magic === 'zip') {
    if (!buf.includes(Buffer.from(t.part, 'latin1'))) throw new ValidationError(`This is not a real .${ext} file: its content does not match the extension.`);
    if (buf.includes(VBA_ZIP)) throw new ValidationError('This file contains macros, which are not allowed.');
  }
  if (t.magic === 'ole' && buf.includes(VBA_OLE)) throw new ValidationError('This file contains macros, which are not allowed.');
  return { ext, type: t.type, mime: t.mime };
}
/** Content type for a stored upload (records saved before other types existed are PDFs). */
const mimeOf = (ext) => (TYPES[ext] || TYPES.pdf).mime;
const typeOf = (ext) => (TYPES[ext] || TYPES.pdf).type;

module.exports = { UPLOAD_MAX, TYPES, FILE_TYPES, NAMES, ALLOWED_TEXT, extOf, checkName, detect, mimeOf, typeOf };
