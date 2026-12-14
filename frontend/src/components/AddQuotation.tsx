import { useRef, useState } from 'react';
import { FileText, Info, Upload } from 'lucide-react';
import { api, type UploadFields } from '../api';
import { Modal, Spinner, useToast } from '../lib/ui';

const MAX = 10 * 1024 * 1024;
const LIMITS: Record<keyof UploadFields, number> = { refNumber: 40, companyName: 200, projectName: 200 };
const LABELS: Record<keyof UploadFields, string> = { refNumber: 'Quotation number', companyName: 'Company name', projectName: 'Project name' };
const EMPTY: UploadFields = { refNumber: '', companyName: '', projectName: '' };
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * "Add quotation": an existing PDF from this computer with its number, company and project.
 * Choosing the PDF reads its text in the browser and fills the fields as suggestions; a field the user has typed in
 * is never overwritten. Nothing is saved until Save.
 */
export default function AddQuotation({ onClose, onSaved }: { onClose: () => void; onSaved: (refNumber: string) => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null); const [f, setF] = useState<UploadFields>(EMPTY);
  const [note, setNote] = useState<{ kind: 'info' | 'error'; text: string } | null>(null); const [reading, setReading] = useState(false); const [busy, setBusy] = useState(false);
  const typed = useRef<Partial<Record<keyof UploadFields, boolean>>>({}); // fields the user typed in: never auto-filled again
  const readId = useRef(0); // only the newest chosen file may fill the fields

  const choose = async (picked: File | undefined) => {
    const id = ++readId.current; setNote(null);
    if (!picked) { setFile(null); return; }
    if (!/\.pdf$/i.test(picked.name) && picked.type !== 'application/pdf') { setFile(null); setNote({ kind: 'error', text: 'Choose a PDF file (.pdf).' }); return; }
    if (picked.size > MAX) { setFile(null); setNote({ kind: 'error', text: `This PDF is ${size(picked.size)}; the limit is 10 MB.` }); return; }
    setFile(picked); setReading(true);
    let suggested: UploadFields = EMPTY; let text = '';
    try {
      const { readPdfFields } = await import('../lib/pdfText'); // pdf.js is loaded only here
      const r = await readPdfFields(picked);
      if (!r.hasText) text = 'No text found, please type the details.';
      else { suggested = r.fields; if (!r.fields.refNumber || !r.fields.companyName || !r.fields.projectName) text = 'Some details were not found in the PDF; please type them.'; }
    } catch { text = 'The text of this PDF could not be read; please type the details.'; }
    if (id !== readId.current) return; // another file was chosen meanwhile
    setReading(false);
    setF((cur) => ({ refNumber: typed.current.refNumber ? cur.refNumber : suggested.refNumber, companyName: typed.current.companyName ? cur.companyName : suggested.companyName, projectName: typed.current.projectName ? cur.projectName : suggested.projectName }));
    setNote(text ? { kind: 'info', text } : { kind: 'info', text: 'Filled in from the PDF. Please check the details before saving.' });
  };
  const edit = (k: keyof UploadFields, v: string) => { typed.current[k] = true; setF((cur) => ({ ...cur, [k]: v })); };
  const ready = !!file && !reading && (Object.keys(EMPTY) as (keyof UploadFields)[]).every((k) => f[k].trim());
  const save = async () => {
    if (!file || !ready) return;
    setBusy(true); setNote(null);
    try {
      const saved = await api.addUploaded(file, { refNumber: f.refNumber.trim(), companyName: f.companyName.trim(), projectName: f.projectName.trim() });
      toast.ok(`Quotation ${saved.refNumber} added and saved to Drive.`); onSaved(saved.refNumber);
    } catch (e: any) { setNote({ kind: 'error', text: e.message }); setBusy(false); }
  };

  return (
    <Modal title="Add quotation" onClose={() => !busy && onClose()} footer={<>
      <button className="btn btn-ghost" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!ready || busy} onClick={save}>{busy ? <Spinner /> : <Upload size={16} />}Save</button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted">Add an existing quotation PDF from this computer. It is stored in Google Drive and listed with the other quotations.</p>
        <label className="block"><span className="label">PDF file (max 10 MB) *</span>
          <input type="file" accept=".pdf,application/pdf" disabled={busy} className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-line file:bg-panel file:text-ink file:px-3 file:py-1.5 file:text-sm file:font-semibold file:cursor-pointer" onChange={(e) => choose(e.target.files?.[0])} /></label>
        {file && <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2"><FileText size={16} className="text-secondary shrink-0" />
          <span className="truncate flex-1" title={file.name}>{file.name}</span><span className="text-muted tabular-nums">{size(file.size)}</span>
          {reading && <span className="flex items-center gap-1 text-muted"><Spinner />Reading…</span>}</div>}
        {(Object.keys(EMPTY) as (keyof UploadFields)[]).map((k) => (
          <label key={k} className="block"><span className="label">{LABELS[k]} *</span>
            <input className="input" value={f[k]} maxLength={LIMITS[k]} disabled={busy} onChange={(e) => edit(k, e.target.value)} placeholder={k === 'refNumber' ? 'e.g. AR101' : ''} /></label>))}
        {note && <p className={`flex items-start gap-1.5 rounded-lg border px-3 py-2 ${note.kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-line bg-surface text-muted'}`}>
          <Info size={15} className="shrink-0 mt-0.5" />{note.text}</p>}
      </div>
    </Modal>);
}
