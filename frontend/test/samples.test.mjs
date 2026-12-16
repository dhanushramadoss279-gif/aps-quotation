// Subject and topics read from real quotation PDFs. The PDFs and their expected values are client files: they stay in
// aps-demo/samples/ (git-ignored, never committed) with samples/expected.json:
//   { "<file name>": { "subject": "...", "topics": ["..."] }, ... }
// Without that folder these tests are skipped. Failures name the file number and the field, never the text.
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, '..', 'samples');
const expectedFile = path.join(dir, 'expected.json');
const have = fs.existsSync(expectedFile);
let vite; let text; let rules;
before(async () => {
  if (!have) return;
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  text = await vite.ssrLoadModule('/src/lib/pdfText.ts');
  rules = await vite.ssrLoadModule('/src/lib/pdfFields.ts');
});
after(async () => { await vite?.close(); });

test('real sample PDFs: subject and topics as expected', { skip: !have && 'no samples/expected.json' }, async () => {
  const expected = JSON.parse(fs.readFileSync(expectedFile, 'utf8'));
  const names = Object.keys(expected);
  assert.ok(names.length > 0, 'expected.json lists no files');
  assert.ok(names.some((n) => expected[n].topics.length === 0), 'one sample has no topics');
  const wrong = [];
  for (const [i, name] of names.entries()) {
    const lines = await text.linesFromPdf(pdfjs, new Uint8Array(fs.readFileSync(path.join(dir, name))), text.PDF_PAGES, true);
    const got = rules.extrasFromLines(lines);
    if (got.subject !== expected[name].subject) wrong.push(`file ${i + 1}: subject`);
    if (JSON.stringify(got.topics) !== JSON.stringify(expected[name].topics)) wrong.push(`file ${i + 1}: topics (${got.topics.length} found, ${expected[name].topics.length} expected)`);
  }
  assert.deepEqual(wrong, []); // only the file numbers and fields that differ are shown
});
