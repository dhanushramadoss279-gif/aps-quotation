'use strict';
const crypto = require('crypto');
const { lineAmount, totals, isManualAmount, money } = require('./money');
class ValidationError extends Error { constructor(msg) { super(msg); this.status = 400; } }

const str = (v, max, label, { required = false } = {}) => {
  const t = v === undefined || v === null ? '' : String(v);
  if (t.length > max) throw new ValidationError(`${label} is too long (max ${max} characters).`);
  if (required && !t.trim()) throw new ValidationError(`${label} is required.`);
  return t;
};
const img = (v, label, max = 700_000) => {
  if (v === '' || v === undefined || v === null) return '';
  if (typeof v !== 'string' || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v)) throw new ValidationError(`${label} must be a PNG or JPEG image.`);
  if (v.length > max) throw new ValidationError(`${label} is too large.`);
  return v;
};
// Quotation pictures: JPEG, PNG or WebP, at most 2 MB each. The bytes must really be that kind of picture.
const PICTURE_MAX = 2 * 1024 * 1024;
const PICTURE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const magicOk = (mime, b) => (mime === 'image/png' ? b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  : mime === 'image/jpeg' ? b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
    : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP');
/** Checks a picture data URL and returns { mime, bytes }. */
function picture(v, label) {
  const m = typeof v === 'string' ? /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(v) : null;
  if (!m) throw new ValidationError(`${label} must be a JPEG, PNG or WebP picture.`);
  if (m[2].length > Math.ceil(PICTURE_MAX / 3) * 4) throw new ValidationError(`${label} is too large (max 2 MB).`);
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > PICTURE_MAX) throw new ValidationError(`${label} is too large (max 2 MB).`);
  if (!magicOk(m[1], bytes)) throw new ValidationError(`${label} is not a valid ${m[1].slice(6).toUpperCase()} picture.`);
  return { mime: m[1], bytes };
}
// Plain text from a one-line box: no control characters (also no line breaks), trimmed, limited.
const CONTROL = /[\u0000-\u001f\u007f]/;
const line = (v, max, label) => {
  if (v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number') throw new ValidationError(`${label} must be text.`);
  const t = str(v, max, label).trim();
  if (CONTROL.test(t)) throw new ValidationError(`${label} must be one line of plain text.`);
  return t;
};
// Item titles (topics): one line, always UPPER CASE, spaces trimmed and collapsed, at most 200 characters.
// Tabs and line breaks count as spaces; any other control character is refused.
const TITLE_MAX = 200; const MAX_TOPICS = 40;
function title(v, label) {
  if (v !== undefined && v !== null && typeof v !== 'string' && typeof v !== 'number') throw new ValidationError(`${label} must be text.`);
  const raw = str(v, TITLE_MAX, label).replace(/[\t\r\n]+/g, ' ');
  if (CONTROL.test(raw)) throw new ValidationError(`${label} must be one line of plain text.`);
  const t = raw.replace(/ {2,}/g, ' ').trim().toUpperCase();
  if (t.length > TITLE_MAX) throw new ValidationError(`${label} is too long (max ${TITLE_MAX} characters).`);
  return t;
}
/** Topics of an added file: a list (or its JSON text) of at most 40 titles; empty rows are dropped. */
function topics(v) {
  let list = v === undefined || v === null || v === '' ? [] : v;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch { throw new ValidationError('Topics must be a list.'); } }
  if (!Array.isArray(list)) throw new ValidationError('Topics must be a list.');
  if (list.length > MAX_TOPICS) throw new ValidationError(`At most ${MAX_TOPICS} topics.`);
  return list.map((x, k) => title(x, `Topic ${k + 1}`)).filter(Boolean);
}
// Size rows a), b), c) ...: at most 40, each one line of at most 120 characters; empty rows are dropped.
// A quotation saved before the rows existed has one "size" string: it becomes row a) as it is.
const MAX_SIZES = 40, SIZE_MAX = 120;
function sizes(it, n) {
  const list = Array.isArray(it.sizes) ? it.sizes : it.sizes === undefined || it.sizes === null ? (typeof it.size === 'string' ? [it.size] : []) : null;
  if (!list) throw new ValidationError(`Item ${n} sizes must be a list.`);
  if (list.length > MAX_SIZES) throw new ValidationError(`Item ${n}: at most ${MAX_SIZES} size rows.`);
  return list.map((v, k) => line(v, SIZE_MAX, `Item ${n} size row ${k + 1}`)).filter(Boolean);
}
const num = (v, label) => { const t = String(v ?? '').trim(); if (t !== '' && !/^\d+(\.\d+)?$/.test(t)) throw new ValidationError(`${label} must be a positive number.`); return t; };

/** A new picture from the browser (a data URL), checked and turned into bytes for the upload to Drive: { id, mime, bytes }. */
const newPicture = (v, label) => ({ id: crypto.randomUUID(), ...picture(v, label) });

const DEFAULT_GST_NO = require('./defaults').company().gstNo;
function company(c = {}) {
  return {
    name: str(c.name, 120, 'Company name', { required: true }), tagline: str(c.tagline, 160, 'Tagline'), established: str(c.established, 10, 'Established'),
    address: str(c.address, 400, 'Address'), phone: str(c.phone, 80, 'Phone'), email: str(c.email, 120, 'Email'), contactLine: str(c.contactLine, 300, 'Contact line'),
    logo: img(c.logo, 'Logo'), signature: img(c.signature, 'Signature'), showSignature: c.showSignature !== false,
    gstNo: str(c.gstNo ?? DEFAULT_GST_NO, 30, 'GST number').trim(),
    bankName: str(c.bankName, 120, 'Bank name'), accountNo: str(c.accountNo, 40, 'Account number'), ifsc: str(c.ifsc, 20, 'IFSC'), branch: str(c.branch, 120, 'Branch'),
  };
}

function quotation(b, companySnapshot) {
  if (!b || typeof b !== 'object') throw new ValidationError('Invalid request.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date))) throw new ValidationError('Quotation date is invalid.');
  const cust = b.customer ?? {};
  if (!Array.isArray(b.items) || b.items.length === 0) throw new ValidationError('Add at least one item.');
  if (b.items.length > 60) throw new ValidationError('Too many items (max 60).');
  const items = b.items.map((it, i) => {
    const n = i + 1;
    const images = Array.isArray(it.images) ? it.images : [];
    if (images.length > 3) throw new ValidationError(`Item ${n}: at most 3 images.`);
    const out = {
      workTitle: title(it.workTitle, `Item ${n} title`), materialName: str(it.materialName, 120, `Item ${n} material`), grade: str(it.grade, 80, `Item ${n} grade`),
      thickness: str(it.thickness, 80, `Item ${n} thickness`), sizes: sizes(it, n), finish: str(it.finish, 120, `Item ${n} finish`),
      description: str(it.description, 3000, `Item ${n} description`), materialsHeading: it.materialsHeading !== false, specHeading: it.specHeading !== false,
      listStyle: ['number', 'alpha', 'none'].includes(it.listStyle) ? it.listStyle : 'number', specification: str(it.specification, 3000, `Item ${n} specification`),
      images: images.map((x, k) => newPicture(x, `Item ${n} picture ${k + 1}`)), qty: line(it.qty, 40, `Item ${n} quantity`), unit: line(it.unit, 20, `Item ${n} unit`), rate: num(it.rate, `Item ${n} rate`),
    };
    // A plain-number quantity (or a lump sum) is calculated here, whatever the browser sent; any other quantity
    // ("2 sets") cannot be, so the amount typed by hand is used (empty = 0.00).
    if (isManualAmount(out.qty, out.unit)) {
      out.amount = String(it.amount ?? '').trim() === '' ? '0.00' : money(it.amount);
      if (out.amount === null) throw new ValidationError(`Item ${n}: the amount must be a number with at most 2 decimals.`);
    } else out.amount = lineAmount(out.qty, out.rate, out.unit);
    if (out.amount === null) throw new ValidationError(`Item ${n}: quantity or rate is invalid.`);
    return out;
  });
  const gstPercent = num(b.gstPercent ?? '0', 'GST %') || '0';
  if (Number(gstPercent) > 100) throw new ValidationError('GST % cannot exceed 100.');
  const t = totals(items.map((x) => x.amount), gstPercent);
  return {
    refNumber: str(b.refNumber, 40, 'Quotation number', { required: true }).trim(), date: b.date, subject: str(b.subject, 200, 'Subject') || 'QUOTATION FOR FABRICATION WORK',
    customer: { name: str(cust.name, 200, 'Customer name', { required: true }), address: str(cust.address, 500, 'Customer address'), mobile: str(cust.mobile, 40, 'Mobile number') },
    projectName: str(b.projectName, 200, 'Project name'), projectAddress: str(b.projectAddress, 600, 'Project address'),
    items, gstPercent, notes: str(b.notes, 4000, 'Notes'), company: companySnapshot, ...t,
  };
}
module.exports = { ValidationError, company, quotation, str, line, title, topics, TITLE_MAX, MAX_TOPICS, picture, PICTURE_MIMES, PICTURE_MAX, MAX_SIZES, SIZE_MAX };
