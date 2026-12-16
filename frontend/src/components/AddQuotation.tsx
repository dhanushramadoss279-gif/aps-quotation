import { useRef, useState } from 'react';
import { FileText, Info, Upload } from 'lucide-react';
import { api, type UploadFields } from '../api';
import { Modal, Spinner, useToast } from '../lib/ui';
import { LeavePrompt, useUnsavedChanges } from '../lib/nav';
import { cleanTitle } from '../lib/labels';
import TopicRows from './TopicRows';

const MAX = 10 * 1024 * 1024;
const LIMITS: Record<keyof UploadFields, number> = { refNumber: 40, companyName: 200, projectName: 200 };
const LABELS: Record<keyof UploadFields, string> = { refNumber: 'Quotation number', companyName: 'Company name', projectName: 'Project name' };
const EMPTY: UploadFields = { refNumber: '', companyName: '', projectName: '' };
// Kinds of file that can be added (checked again on the server, by extension and content). Macro files are refused.
const KINDS: Record<string, string> = { pdf: 'PDF', docx: 'Word', doc: 'Word', pptx: 'PowerPoint', ppt: 'PowerPoint', xlsx: 'Excel', xls: 'Excel' };
const ACCEPT = Object.keys(KINDS).map((e) => '.' + e).join(',');
const MACRO = /\.(docm|dotm|pptm|potm|ppsm|sldm|xlsm|xltm|xlam|ppam)$/i;
const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * "Add quotation": an existing PDF, Word, PowerPoint or Excel file from this computer with its number, company and project.
 * Choosing a PDF, .docx or .pptx reads its text in the browser and fills the fields as suggestions (also the subject
 * and the item titles as topics); a field the user has typed in is never overwritten. Other files (.doc, .ppt, .xls, .xlsx) are not read: the fields are typed.
 * Nothing is saved until Save.
 */
export default function AddQuotation({ onClose, onSaved }: { onClose: () => void; onSaved: (refNumber: string) => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null); const [f, setF] = useState<UploadFields>(EMPTY);
  const [note, setNote] = useState<{ kind: 'info' | 'error'; text: string } | null>(null); const [reading, setReading] = useState(false); const [busy, setBusy] = useState(false);
  const typed = useRef<Partial<Record<keyof UploadFields, boolean>>>({}); // fields the user typed in: never auto-filled again
  const readId = useRef(0); // only the newest chosen file may fill the fields
  // Unsaved: a file chosen or something typed. Cancel, X, Escape, a click outside and browser/phone Back then ask first.
  // Subject and topics: suggested from a PDF, .docx or .pptx like the other fields, always editable; saved for search.
  const [subject, setSubject] = useState(''); const [topics, setTopics] = useState<string[]>(['']);
  const typedExtra = useRef({ subject: false, topics: false });
  const [read, setRead] = useState(false); // the text of the chosen file was read: empty fields get a "Not found" hint
  const latest = useRef({ file, f, subject, topics }); latest.current = { file, f, subject, topics };
  const isDirty = () => !!latest.current.file || Object.values(latest.current.f).some((v) => v.trim() !== '') || latest.current.subject.trim() !== '' || latest.current.topics.some((t) => t.trim() !== '');
  const { markSaved } = useUnsavedChanges(isDirty);
  const [asking, setAsking] = useState(false);
  const close = () => { if (busy) return; if (isDirty()) setAsking(true); else onClose(); };

  const choose = async (picked: File | undefined) => {
    const id = ++readId.current; setNote(null); setRead(false);
    if (!picked) { setFile(null); return; }
    const ext = extOf(picked.name);
    if (MACRO.test(picked.name)) { setFile(null); setNote({ kind: 'error', text: `Files with macros (.${ext}) are not allowed. Save it as .docx, .pptx or .xlsx (or as a PDF) and add that.` }); return; }
    if (!KINDS[ext]) { setFile(null); setNote({ kind: 'error', text: 'Choose a PDF, Word (.docx, .doc), PowerPoint (.pptx, .ppt) or Excel (.xlsx, .xls) file.' }); return; }
    if (picked.size > MAX) { setFile(null); setNote({ kind: 'error', text: `This file is ${size(picked.size)}; the limit is 10 MB.` }); return; }
    setFile(picked);
    // suggestions of a file chosen before are removed (what the user typed stays); .doc, .ppt, .xls and .xlsx leave them empty
    if (!typedExtra.current.subject) setSubject('');
    if (!typedExtra.current.topics) setTopics(['']);
    const kind = KINDS[ext];
    if (ext !== 'pdf' && ext !== 'docx' && ext !== 'pptx') { // the text of these cannot be read reliably: no guessing
      setReading(false); setNote({ kind: 'info', text: `The details cannot be read from a .${ext} file; please type them.` }); return;
    }
    setReading(true);
    let suggested: UploadFields = EMPTY; let extras = { subject: '', topics: [] as string[] }; let text = ''; let ok = false;
    try {
      // The readers are loaded only here: pdf.js for a PDF, the small ZIP/XML reader for Word and PowerPoint.
      const r = ext === 'pdf' ? await (await import('../lib/pdfText')).readPdfFields(picked) : await (await import('../lib/officeText')).readOfficeFields(picked, ext);
      if (!r.hasText) text = 'No text found, please type the details.';
      else { suggested = r.fields; extras = r.extras; ok = true; if (!r.fields.refNumber || !r.fields.companyName || !r.fields.projectName) text = `Some details were not found in the ${kind} file; please type them.`; }
    } catch { text = `The text of this ${kind} file could not be read; please type the details.`; }
    if (id !== readId.current) return; // another file was chosen meanwhile
    setReading(false);
    setF((cur) => ({ refNumber: typed.current.refNumber ? cur.refNumber : suggested.refNumber, companyName: typed.current.companyName ? cur.companyName : suggested.companyName, projectName: typed.current.projectName ? cur.projectName : suggested.projectName }));
    if (!typedExtra.current.subject) setSubject(extras.subject);
    if (!typedExtra.current.topics) setTopics(extras.topics.length ? extras.topics : ['']);
    setRead(ok);
    setNote(text ? { kind: 'info', text } : { kind: 'info', text: `Filled in from the ${kind} file. Please check the details before saving.` });
  };
  const notFound = (empty: boolean) => read && empty && <span className="block text-xs text-muted mt-0.5">Not found, type it if needed</span>;
  const edit = (k: keyof UploadFields, v: string) => { typed.current[k] = true; setF((cur) => ({ ...cur, [k]: v })); };
  const ready = !!file && !reading && (Object.keys(EMPTY) as (keyof UploadFields)[]).every((k) => f[k].trim());
  const save = async () => {
    if (!file || !ready) return;
    setBusy(true); setNote(null);
    try {
      const saved = await api.addUploaded(file, { refNumber: f.refNumber.trim(), companyName: f.companyName.trim(), projectName: f.projectName.trim() },
        { subject: subject.trim(), topics: topics.map(cleanTitle).filter(Boolean) }); // empty topic rows are dropped
      if (saved.preview === 'missing') toast.err(`Quotation ${saved.refNumber} added and saved to Drive. ${saved.previewMessage || 'Preview not available, download the original.'}`);
      else toast.ok(`Quotation ${saved.refNumber} added and saved to Drive.`);
      markSaved(); onSaved(saved.refNumber);
    } catch (e: any) { setNote({ kind: 'error', text: e.message }); setBusy(false); }
  };

  return (
    <Modal title="Add quotation" onClose={close} footer={<>
      <button className="btn btn-ghost" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn btn-primary" disabled={!ready || busy} onClick={save}>{busy ? <Spinner /> : <Upload size={16} />}Save</button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted">Add an existing quotation from this computer: a PDF, Word, PowerPoint or Excel file. It is stored in Google Drive and listed with the other quotations.</p>
        <label className="block"><span className="label">File: PDF, Word, PowerPoint or Excel (max 10 MB) *</span>
          <input type="file" accept={ACCEPT} disabled={busy} className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-panel file:text-ink file:px-3 file:py-1.5 file:text-sm file:font-semibold file:cursor-pointer" onChange={(e) => choose(e.target.files?.[0])} /></label>
        {file && <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2"><FileText size={16} className="text-secondary shrink-0" />
          <span className="truncate flex-1" title={file.name}>{file.name}</span><span className="text-muted tabular-nums">{size(file.size)}</span>
          {reading && <span className="flex items-center gap-1 text-muted"><Spinner />Reading…</span>}</div>}
        {(Object.keys(EMPTY) as (keyof UploadFields)[]).map((k) => (
          <label key={k} className="block"><span className="label">{LABELS[k]} *</span>
            <input className="input" value={f[k]} maxLength={LIMITS[k]} disabled={busy} onChange={(e) => edit(k, e.target.value)} placeholder={k === 'refNumber' ? 'e.g. AR101' : ''} />
            {notFound(!f[k].trim())}</label>))}
        <label className="block"><span className="label">Subject (optional)</span>
          <input className="input" value={subject} maxLength={200} disabled={busy} onChange={(e) => { typedExtra.current.subject = true; setSubject(e.target.value); }} placeholder="e.g. QUOTATION FOR FABRICATION WORK" />
          {notFound(!subject.trim())}</label>
        <div><TopicRows rows={topics} onChange={(r) => { typedExtra.current.topics = true; setTopics(r); }} disabled={busy} />
          {notFound(topics.every((t) => !t.trim()))}</div>
        <p className="text-xs text-muted -mt-1">Subject and topics are only for searching; the file itself is not changed.</p>
        {busy && file && extOf(file.name) !== 'pdf' && <p className="flex items-center gap-1.5 text-muted"><Spinner />Saving, and making a PDF preview with Google Drive. This can take up to a minute.</p>}
        {note && <p className={`flex items-start gap-1.5 rounded-lg border px-3 py-2 ${note.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-line bg-surface text-muted'}`}>
          <Info size={15} className="shrink-0 mt-0.5" />{note.text}</p>}
      </div>
      {asking && <LeavePrompt onStay={() => setAsking(false)} onLeave={() => { markSaved(); setAsking(false); onClose(); }} />}
    </Modal>);
}
