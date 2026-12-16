import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CloudOff, Eye, GitBranch, ImagePlus, Loader2, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { api, Finish, Material, Settings, StoredQuotation } from '../api';
import MaterialPicker from '../components/MaterialPicker';
import ListPicker from '../components/ListPicker';
import DimInput from '../components/DimInput';
import { amountInWords, inr, isLumpSum, isManualAmount, itemAmount, totals } from '../lib/money';
import { pdfBlob, uploadPdfToDrive, usePdfUrl } from '../lib/pdfView';
import { blankItem, filledSizes, Item, MAX_SIZES, normalizeItem, Quotation, SIZE_MAX_LENGTH, sizeLabel, UNITS } from '../lib/types';
import { backspaceRow, enterRow, removeRow, type RowChange } from '../lib/sizeRows';
import { Field, fileToDataUrl, Loading, Modal, NumInput, Spinner, useToast } from '../lib/ui';
import PdfViewer from '../lib/PdfViewer';
import { useUnsavedChanges } from '../lib/nav';
import { changedSince } from '../lib/navLogic';
import { cleanTitle, itemHeading, typeTitle } from '../lib/labels';
import TitleInput from '../components/TitleInput';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Sheets are measured in sq mt or sq ft (1 sq mt = 10.7639 sq ft). Returns the same area in the other unit, or null.
const SQFT_PER_SQMT = 10.7639;
function areaOther(unit: string, qty: string): { qty: string; unit: string } | null {
  const u = unit.trim().toLowerCase().replace(/[\s.]/g, ''); const q = Number(qty);
  if (!qty.trim() || !Number.isFinite(q) || q <= 0) return null;
  const r = (x: number) => String(Math.round(x * 100) / 100);
  if (['sqft', 'sft', 'sqfeet'].includes(u)) return { qty: r(q / SQFT_PER_SQMT), unit: 'sq mt' };
  if (['sqmt', 'sqm', 'sqmtr', 'sqmeter', 'sqmetre'].includes(u)) return { qty: r(q * SQFT_PER_SQMT), unit: 'sq ft' };
  return null;
}
/**
 * Size rows a), b), c) ...: Enter adds the next row below (not on an empty row), Backspace in an empty row removes it,
 * x removes a row. Row a) always stays. At most MAX_SIZES rows.
 */
function SizeRows({ rows, onChange }: { rows: string[]; onChange: (rows: string[]) => void }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => { // after a row was added or removed: cursor to the end of that row
    if (focus === null) return;
    const el = refs.current[focus]; setFocus(null);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [focus, rows]);
  const apply = (c: RowChange) => { if (!c) return false; if (c.rows !== rows) onChange(c.rows); setFocus(c.focus); return true; };
  return (
    <div className="col-span-2">
      <span className="label">Size</span>
      <div className="space-y-1.5">{rows.map((v, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="w-7 shrink-0 text-right text-sm text-muted tabular-nums" aria-hidden>{sizeLabel(i)}</span>
          <input ref={(el) => { refs.current[i] = el; }} className="input flex-1 min-w-0" value={v} maxLength={SIZE_MAX_LENGTH} aria-label={`Size ${sizeLabel(i)}`}
            placeholder={i === 0 ? 'e.g. 10X10' : ''}
            onChange={(e) => onChange(rows.map((x, k) => (k === i ? e.target.value : x)))}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') { e.preventDefault(); apply(enterRow(rows, i)); }
              else if (e.key === 'Backspace' && v === '' && apply(backspaceRow(rows, i))) e.preventDefault();
            }} />
          {rows.length > 1 && <button type="button" className="p-1.5 rounded text-muted hover:text-red-700 hover:bg-surface shrink-0" title={`Remove row ${sizeLabel(i)}`} aria-label={`Remove size ${sizeLabel(i)}`} onClick={() => apply(removeRow(rows, i))}><X size={14} /></button>}
        </div>))}</div>
      <p className="text-xs text-muted mt-1">Press Enter for the next row ({rows.length}/{MAX_SIZES}).</p>
    </div>);
}
type Form = Omit<Quotation, 'company' | 'subtotal' | 'gstAmount' | 'grandTotal' | 'pdfStatus' | 'pdfMessage' | 'revisionOf' | 'baseNo'>;
/** A quotation that is saved in MongoDB but whose PDF is not yet in Google Drive. */
type Pending = { id: string; refNumber: string; blob: Blob; q: Quotation; message: string };

export function ItemCard({ it, n, materials, finishes, defaultSpec, onChange, onRemove, canRemove, onAddMaterial, onRemoveMaterial, onAddFinish, onRemoveFinish }: { it: Item; n: number; materials: Material[]; finishes: Finish[]; onAddFinish: (name: string) => void; onRemoveFinish?: (f: Finish) => void; defaultSpec: string; onChange: (p: Partial<Item>) => void; onRemove: () => void; canRemove: boolean; onAddMaterial: (it: Item) => void; onRemoveMaterial?: (m: Material) => void }) {
  const toast = useToast(); const file = useRef<HTMLInputElement>(null);
  const ls = isLumpSum(it.unit);
  const manual = isManualAmount(it); // quantity is not a plain number: the amount is typed by hand
  const area = areaOther(it.unit, it.qty);
  const addImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    try { const room = 3 - it.images.length; const added = await Promise.all(files.slice(0, room).map((f) => fileToDataUrl(f, 900))); onChange({ images: [...it.images, ...added] }); if (files.length > room) toast.err('Only 3 pictures per item.'); } catch (er: any) { toast.err(er.message); }
  };
  return (
    <section className="card p-4">
      <div className="flex items-center justify-between gap-2 mb-3"><h3 className="font-semibold text-primary min-w-0 break-words">{itemHeading(n, it.workTitle)}</h3>{canRemove && <button className="btn btn-danger btn-sm shrink-0" onClick={onRemove}><Trash2 size={13} />Remove</button>}</div>
      <div className="grid sm:grid-cols-6 gap-3">
        {/* The item's topic first. Printed on the PDF in bold where it always was. */}
        <Field label="Title (optional)" className="sm:col-span-6"><TitleInput className="input" value={it.workTitle} maxLength={200} onChange={(v) => onChange({ workTitle: v })} placeholder="e.g. GUTTER" /></Field>
        <div className="sm:col-span-4"><MaterialPicker value={it.materialName} grade={it.grade} workTitle={it.workTitle} materials={materials}
          onType={(v) => onChange({ materialName: v })}
          onPick={(m) => onChange({ materialName: m.name, grade: m.grade || it.grade, workTitle: typeTitle(m.workTitle || it.workTitle), unit: m.unit || it.unit })}
          onAdd={() => onAddMaterial(it)} onRemove={onRemoveMaterial} /></div>
        <Field label="Grade" className="sm:col-span-2"><input className="input" value={it.grade} onChange={(e) => onChange({ grade: e.target.value })} /></Field>
        <div className="sm:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-3 items-start">
        <DimInput label="Thickness" value={it.thickness} defaultUnit="mm" placeholder="e.g. 2" onChange={(v) => onChange({ thickness: v })} />
        <SizeRows rows={it.sizes} onChange={(sizes) => onChange({ sizes })} />
        <ListPicker label="Finish" value={it.finish} items={finishes} placeholder="Pick or type"
          onType={(v) => onChange({ finish: v })} onPick={(f) => onChange({ finish: f.name })} onAdd={() => onAddFinish(it.finish)} onRemove={onRemoveFinish} />
        </div>
        <Field label="Description (one line per entry)" className="sm:col-span-6"><textarea className="input" rows={3} value={it.description} onChange={(e) => onChange({ description: e.target.value })} placeholder="Extra material lines or details" /></Field>
        <div className="sm:col-span-6 flex flex-wrap gap-x-6 gap-y-2 items-center text-sm">
          <label className="flex items-center gap-2">List style <select className="input !w-auto" value={it.listStyle} onChange={(e) => onChange({ listStyle: e.target.value as Item['listStyle'] })}><option value="number">1. 2. 3.</option><option value="alpha">a) b) c)</option><option value="none">No numbering</option></select></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={it.materialsHeading} onChange={(e) => onChange({ materialsHeading: e.target.checked })} />"Using Materials:" heading</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={it.specHeading} onChange={(e) => onChange({ specHeading: e.target.checked })} />"Specification:" heading</label></div>
        <Field label="Specification (optional)" className="sm:col-span-6"><textarea className="input" rows={2} value={it.specification} onChange={(e) => onChange({ specification: e.target.value })} />
          <button type="button" className="text-xs text-secondary underline mt-1" onClick={() => onChange({ specification: defaultSpec })}>Insert default text</button></Field>
        <div className="sm:col-span-6"><span className="label">Pictures / sketches (up to 3)</span><div className="flex flex-wrap gap-2 items-center">
          {it.images.map((src, i) => <div key={i} className="relative"><img src={src} alt="" className="h-16 rounded border border-line bg-white" /><button className="absolute -top-2 -right-2 bg-panel border border-line rounded-full p-0.5" aria-label="Remove picture" onClick={() => onChange({ images: it.images.filter((_, j) => j !== i) })}><X size={12} /></button></div>)}
          {it.images.length < 3 && <><input ref={file} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={addImages} /><button className="btn btn-ghost btn-sm" onClick={() => file.current?.click()}><ImagePlus size={14} />Add picture</button></>}</div></div>
        <div className="sm:col-span-2"><span className="label">{ls ? 'Quantity (not used for Ls) and unit' : 'Quantity and unit'}</span>
          <div className="flex">
            <input className="input flex-1 min-w-0 !rounded-r-none" value={it.qty} maxLength={40} disabled={ls} aria-label="Quantity" placeholder="e.g. 475 or 2 sets" onChange={(e) => onChange({ qty: e.target.value })} />
            <input className="input !w-28 !rounded-l-none !border-l-0" list="units" placeholder="Search unit" aria-label="Unit" maxLength={20} value={it.unit} onChange={(e) => onChange({ unit: e.target.value })} />
          </div>
          {area && <button type="button" className="text-xs text-secondary underline mt-1 text-left" title={`Change to ${area.unit}`} onClick={() => onChange({ qty: area.qty, unit: area.unit })}>= {area.qty} {area.unit}</button>}
          {manual && <p className="text-xs text-muted mt-1">Not a plain number, so the amount is not calculated: type it.</p>}</div>
        <Field label={ls ? 'Lump sum amount' : 'Rate'} className="sm:col-span-2"><NumInput value={it.rate} onChange={(v) => onChange({ rate: v })} /></Field>
        {manual
          ? <Field label="Amount (typed)" className="sm:col-span-2"><input className="input sm:text-right tabular-nums font-semibold" inputMode="decimal" placeholder="0.00" aria-label="Amount" value={it.amount}
              onChange={(e) => /^\d{0,13}(\.\d{0,2})?$/.test(e.target.value) && onChange({ amount: e.target.value })} /></Field>
          : <div className="sm:col-span-2 sm:text-right"><span className="label">Amount</span><div className="py-2 text-lg font-bold tabular-nums">₹ {inr(itemAmount(it))}</div></div>}
      </div>
    </section>);
}

export default function QuotationForm() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null); const [materials, setMaterials] = useState<Material[]>([]); const [finishes, setFinishes] = useState<Finish[]>([]);
  const [f, setF] = useState<Form | null>(null); const [busy, setBusy] = useState(false); const [preview, setPreview] = useState(false); const [err, setErr] = useState('');
  const [rev, setRev] = useState<{ source: string; baseNo: string; next: string } | null>(null); const [pending, setPending] = useState<Pending | null>(null);
  // Unsaved changes: the form as loaded (JSON) is compared with the current one only when someone tries to leave.
  const initial = useRef<string | null>(null); const current = useRef<Form | null>(null); current.current = f;
  const { markSaved } = useUnsavedChanges(() => changedSince(initial.current, current.current));
  const start = (form: Form) => { initial.current = JSON.stringify(form); setF(form); };

  useEffect(() => {
    (async () => {
      try {
        const [s, m, fl] = await Promise.all([api.settings(), api.materials(), api.finishes()]); setSettings(s); setMaterials(m); setFinishes(fl);
        if (id) {
          // Data from the quotation's JSON copy in Google Drive, pictures through the image endpoint. Saving makes a new revision; this one stays as it is.
          const [{ company, subtotal, gstAmount, grandTotal, _id, createdAt, updatedAt, pdfStatus, pdfMessage, revisionOf, baseNo, ...rest }, next] = await Promise.all([api.load(id), api.nextRevision(id)]);
          setRev({ source: rest.refNumber, baseNo: next.baseNo, next: next.refNumber });
          start({ refNumber: rest.refNumber, date: rest.date, subject: rest.subject, customer: rest.customer, projectName: rest.projectName, projectAddress: rest.projectAddress, gstPercent: rest.gstPercent, notes: rest.notes, items: rest.items.map((i) => ({ ...normalizeItem(i), workTitle: cleanTitle(i.workTitle) })) }); // titles in capitals, as on the PDF // an old single size becomes row a)
        }
        else start({ refNumber: '', date: today(), subject: 'QUOTATION FOR FABRICATION WORK', customer: { name: '', address: '', mobile: '' }, projectName: '', projectAddress: '', items: [blankItem()], gstPercent: s.defaults.gstPercent, notes: s.defaults.notes });
      } catch (e: any) { setErr(e.message); }
    })();
  }, [id]);

  const calc = useMemo(() => f ? totals(f.items.map(itemAmount), f.gstPercent || '0') : null, [f]);
  const full: Quotation | null = useMemo(() => (f && settings && calc ? { ...f, refNumber: rev ? rev.next : f.refNumber, company: settings.company, subtotal: calc.subtotal, gstAmount: calc.gst, grandTotal: calc.grand } : null), [f, settings, calc, rev]);
  const pdf = usePdfUrl(preview ? full : null);

  if (err) return <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err}</div>;
  if (!f || !settings || !calc) return <Loading />;
  const set = (p: Partial<Form>) => setF({ ...f, ...p });
  // A calculated amount is kept up to date in the item, so it is the starting value if the quantity becomes text.
  const setItem = (i: number, p: Partial<Item>) => set({ items: f.items.map((x, j) => { if (j !== i) return x; const n = { ...x, ...p }; return isManualAmount(n) ? n : { ...n, amount: itemAmount(n) }; }) });

  const addMaterial = async (it: Item) => {
    try { const m = await api.addMaterial({ name: it.materialName.trim(), grade: it.grade.trim(), workTitle: it.workTitle.trim(), unit: it.unit.trim() }); setMaterials((l) => [...l, m]); toast.ok(`"${m.name}" added to your materials.`); }
    catch (e: any) { toast.err(e.message); }
  };
  const removeMaterial = async (m: Material) => {
    if (!window.confirm(`Remove "${m.name}"${m.grade ? ` (${m.grade})` : ''} from your material list?\nSaved quotations are not affected.`)) return;
    try { await api.removeMaterial(m._id); setMaterials((l) => l.filter((x) => x._id !== m._id)); toast.ok('Removed from materials.'); } catch (e: any) { toast.err(e.message); }
  };
  const addFinish = async (name: string) => {
    try { const x = await api.addFinish(name.trim()); setFinishes((l) => [...l, x]); toast.ok(`"${x.name}" added to your finishes.`); }
    catch (e: any) { toast.err(e.message); }
  };
  const removeFinish = async (x: Finish) => {
    if (!window.confirm(`Remove "${x.name}" from your finish list?\nSaved quotations are not affected.`)) return;
    try { await api.removeFinish(x._id); setFinishes((l) => l.filter((y) => y._id !== x._id)); toast.ok('Removed from finishes.'); } catch (e: any) { toast.err(e.message); }
  };
  /** Uploads the PDF; on success opens the saved quotation, otherwise keeps it as pending with a Retry button. */
  const upload = async (p: Omit<Pending, 'message'>) => {
    try { await uploadPdfToDrive(p.id, p.q, p.blob); setPending(null); toast.ok(`Quotation ${p.refNumber}: Saved to Drive.`); nav(`/q/${p.id}`, { replace: true }); }
    catch (e: any) { setPending({ ...p, message: e.message }); }
  };
  const save = async () => {
    if (!f.refNumber.trim()) return toast.err('Enter the quotation number.');
    if (!f.customer.name.trim()) return toast.err('Enter the customer name.');
    if (f.items.some((i) => !i.materialName.trim() && !i.workTitle.trim() && !i.description.trim())) return toast.err('Each item needs a material name, title or description.');
    setBusy(true);
    let saved: StoredQuotation;
    const body = { ...f, items: f.items.map((i) => ({ ...i, workTitle: cleanTitle(i.workTitle), sizes: filledSizes(i), amount: itemAmount(i) })) }; // empty size rows are dropped; titles trimmed
    try { saved = id ? await api.saveRevision(id, body) : await api.create(body); }
    catch (e: any) { toast.err(e.message); setBusy(false); return; }
    markSaved(); // saved: leaving no longer asks (also while the PDF upload is pending)
    // The PDF is built from what the server saved (its number, e.g. 400_1, and amounts) with the pictures from this form.
    const q: Quotation = { ...saved, items: saved.items.map((it, i) => ({ ...it, images: body.items[i]?.images ?? [] })) };
    let blob: Blob;
    try { blob = pdfBlob(q); } catch (e: any) { setPending(null); toast.err(`Quotation ${saved.refNumber} saved, but the PDF could not be built: ${e.message}`); nav(`/q/${saved._id}`, { replace: true }); return; }
    await upload({ id: saved._id, refNumber: saved.refNumber, blob, q });
    setBusy(false);
  };
  const retry = async () => { if (!pending) return; setBusy(true); await upload(pending); setBusy(false); };
  const gstOn = Number(f.gstPercent || 0) > 0;
  return (<>
    <h1 className="text-2xl font-bold text-primary mb-1">{id ? 'Edit Quotation' : 'New Quotation'}</h1>
    {rev ? <p className="text-sm mb-4 flex items-center gap-1.5 text-secondary"><GitBranch size={15} /><span>Revision of <b>{rev.baseNo}</b>{rev.source !== rev.baseNo && <> (editing {rev.source})</>}. Saving creates the new quotation <b>{rev.next}</b>; {rev.source} stays unchanged.</span></p>
      : <p className="text-sm text-muted mb-4">Customer details, then materials with specifications, quantity and rate. Totals update as you type.</p>}
    <datalist id="units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
    <div className="space-y-4 pb-28">
      <section className="card p-4"><h2 className="font-semibold text-primary mb-3">Customer and quotation</h2><div className="grid sm:grid-cols-6 gap-3">
        <Field label={rev ? 'Quotation number (given on save)' : 'Quotation number *'} className="sm:col-span-2">{rev ? <input className="input bg-surface" value={rev.next} readOnly title={`Revision of ${rev.baseNo}`} />
          : <input className="input" value={f.refNumber} onChange={(e) => set({ refNumber: e.target.value })} placeholder="e.g. VA096" />}</Field>
        <Field label="Quotation date" className="sm:col-span-2"><input type="date" className="input" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Mobile number" className="sm:col-span-2"><input className="input" inputMode="tel" value={f.customer.mobile} onChange={(e) => set({ customer: { ...f.customer, mobile: e.target.value } })} /></Field>
        <Field label="Customer name *" className="sm:col-span-3"><input className="input" value={f.customer.name} onChange={(e) => set({ customer: { ...f.customer, name: e.target.value } })} /></Field>
        <Field label="Customer address" className="sm:col-span-3"><textarea className="input" rows={2} value={f.customer.address} onChange={(e) => set({ customer: { ...f.customer, address: e.target.value } })} /></Field>
        <Field label="Project name" className="sm:col-span-3"><input className="input" value={f.projectName} onChange={(e) => set({ projectName: e.target.value })} /></Field>
        <Field label="Project address" className="sm:col-span-3"><textarea className="input" rows={2} value={f.projectAddress} onChange={(e) => set({ projectAddress: e.target.value })} /></Field>
        <Field label="Subject line on PDF" className="sm:col-span-6"><input className="input" value={f.subject} onChange={(e) => set({ subject: e.target.value })} /></Field></div></section>
      {f.items.map((it, i) => <ItemCard key={i} it={it} n={i + 1} materials={materials} onAddMaterial={addMaterial} onRemoveMaterial={removeMaterial} finishes={finishes} onAddFinish={addFinish} onRemoveFinish={removeFinish} defaultSpec={settings.defaults.specification} canRemove={f.items.length > 1} onChange={(p) => setItem(i, p)} onRemove={() => set({ items: f.items.filter((_, j) => j !== i) })} />)}
      <button className="btn btn-ghost" onClick={() => set({ items: [...f.items, blankItem()] })}><Plus size={16} />Add another material</button>
      <section className="card p-4 grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2"><Field label="Notes / terms (one per line; start with • for a sub-point)"><textarea className="input font-mono text-xs" rows={9} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field></div>
        <div><Field label="GST %"><NumInput value={f.gstPercent} onChange={(v) => set({ gstPercent: v })} /></Field><p className="text-xs text-muted mt-1 mb-3">0 = no GST rows (the printed notes can say "18%GST extra").</p>
          <dl className="text-sm space-y-1.5"><div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular-nums">₹ {inr(calc.subtotal)}</dd></div>{gstOn && <div className="flex justify-between"><dt className="text-muted">GST ({Number(f.gstPercent)}%)</dt><dd className="tabular-nums">₹ {inr(calc.gst)}</dd></div>}
            <div className="flex justify-between border-t border-line pt-2 text-base font-bold text-primary"><dt>Grand total</dt><dd className="tabular-nums">₹ {inr(calc.grand)}</dd></div></dl>
          <p className="text-xs text-muted mt-2">{amountInWords(calc.grand)}</p></div></section>
    </div>
    <div className="fixed bottom-0 inset-x-0 z-30 bg-panel border-t border-line shadow-[0_-4px_12px_rgba(0,0,0,0.06)]"><div className="max-w-6xl mx-auto px-3 sm:px-6 py-2.5 flex items-center gap-3">
      <div className="flex-1 min-w-0"><div className="text-[11px] uppercase tracking-wide text-muted">Grand total</div><div className="text-lg font-bold text-primary tabular-nums truncate">₹ {inr(calc.grand)}</div></div>
      {pending ? (<>
        <div className="flex items-center gap-2 text-sm text-amber-800 min-w-0"><CloudOff size={16} className="shrink-0" /><span className="truncate" title={pending.message}>Quotation {pending.refNumber} saved, PDF upload pending</span></div>
        <Link to={`/q/${pending.id}`} className="btn btn-ghost">Open</Link>
        <button className="btn btn-accent" disabled={busy} onClick={retry}>{busy ? <Loader2 className="animate-spin" size={16} /> : <RotateCcw size={16} />}Retry</button></>) : (<>
        <button className="btn btn-ghost" onClick={() => setPreview(true)}><Eye size={16} />Preview PDF</button>
        <button className="btn btn-accent" disabled={busy} onClick={save}>{busy ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}{rev ? `Save as new revision (${rev.next})` : 'Save'}</button></>)}</div></div>
    {pending && <div className="fixed bottom-16 inset-x-0 z-30 px-3"><div className="max-w-6xl mx-auto card p-3 border-amber-300 bg-amber-50 text-amber-900 text-sm">The quotation is saved (with its data and pictures in Google Drive). {pending.message}</div></div>}
    {preview && <Modal wide title="PDF preview (unsaved)" onClose={() => setPreview(false)} footer={<button className="btn btn-ghost" onClick={() => setPreview(false)}>Close</button>}>
      <PdfViewer data={pdf.blob} error={pdf.error} className="h-[68vh]" /></Modal>}
  </>);
}
