import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CloudOff, Eye, GitBranch, ImagePlus, Loader2, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { api, Finish, Material, Settings, StoredQuotation } from '../api';
import MaterialPicker from '../components/MaterialPicker';
import ListPicker from '../components/ListPicker';
import DimInput, { splitDim } from '../components/DimInput';
import { amountInWords, inr, lineAmount, totals } from '../lib/money';
import { pdfBlob, uploadPdfToDrive, usePdfUrl } from '../lib/pdfView';
import { blankItem, Item, Quotation, UNITS } from '../lib/types';
import { Field, fileToDataUrl, Loading, Modal, NumInput, Spinner, useToast } from '../lib/ui';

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
// The item's unit is chosen beside Size and printed after it in brackets: "10X10 (sq ft)". The quantity column shows the number only.
const isLs = (unit: string) => unit.trim().toLowerCase() === 'ls';
/** "10X10" + "sq ft" -> "10X10 (sq ft)". No unit, or Ls (lump sum), -> no brackets. Empty size -> "". */
const sizeText = (num: string, unit: string) => { const n = num.trim(), u = unit.trim(); return n ? (u && !isLs(u) ? `${n} (${u})` : n) : ''; };
/** The size without its unit: strips "(unit)" or a length unit at the end ("10X10 ft" saved before the unit moved here). */
function sizeNumber(size: string, unit: string): string {
  const t = (size ?? '').trim(); const u = unit.trim();
  if (u && t.toLowerCase().endsWith(`(${u.toLowerCase()})`)) return t.slice(0, -(u.length + 2)).trim();
  return splitDim(t).num;
}
/** Size box with a searchable unit box on its right (all units: sq ft, rft, kgs, Nos, ft, mm ...). */
function SizeInput({ size, unit, onChange }: { size: string; unit: string; onChange: (p: Partial<Item>) => void }) {
  const [num, setNum] = useState(() => sizeNumber(size, unit));
  useEffect(() => { // size changed from outside (edit page loaded, another item removed)
    if (size !== sizeText(num, unit) && sizeNumber(size, unit) !== num.trim()) setNum(sizeNumber(size, unit));
  }, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="block col-span-2">
      <span className="label">Size and unit</span>
      <div className="flex">
        <input className="input flex-1 min-w-0 !rounded-r-none" value={num} placeholder="e.g. 10 x 10" aria-label="Size"
          onChange={(e) => { setNum(e.target.value); onChange({ size: sizeText(e.target.value, unit) }); }} />
        <input className="input !w-28 !rounded-l-none !border-l-0" list="units" placeholder="Search unit" aria-label="Unit" value={unit}
          onChange={(e) => onChange({ unit: e.target.value, size: sizeText(num, e.target.value) })} />
      </div>
    </div>);
}
type Form = Omit<Quotation, 'company' | 'subtotal' | 'gstAmount' | 'grandTotal' | 'pdfStatus' | 'pdfMessage' | 'revisionOf' | 'baseNo'>;
/** A quotation that is saved in MongoDB but whose PDF is not yet in Google Drive. */
type Pending = { id: string; refNumber: string; blob: Blob; q: Quotation; message: string };

function ItemCard({ it, n, materials, finishes, defaultSpec, onChange, onRemove, canRemove, onAddMaterial, onRemoveMaterial, onAddFinish, onRemoveFinish }: { it: Item; n: number; materials: Material[]; finishes: Finish[]; onAddFinish: (name: string) => void; onRemoveFinish?: (f: Finish) => void; defaultSpec: string; onChange: (p: Partial<Item>) => void; onRemove: () => void; canRemove: boolean; onAddMaterial: (it: Item) => void; onRemoveMaterial?: (m: Material) => void }) {
  const toast = useToast(); const file = useRef<HTMLInputElement>(null);
  // A unit set from elsewhere (material picked, sq ft <-> sq mt) also updates the "(unit)" after the size.
  const change = (p: Partial<Item>) => onChange('unit' in p && !('size' in p) ? { ...p, size: sizeText(sizeNumber(it.size, it.unit), p.unit ?? '') } : p);
  const ls = it.unit.trim().toLowerCase() === 'ls';
  const area = areaOther(it.unit, it.qty);
  const addImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    try { const room = 3 - it.images.length; const added = await Promise.all(files.slice(0, room).map((f) => fileToDataUrl(f, 900))); onChange({ images: [...it.images, ...added] }); if (files.length > room) toast.err('Only 3 pictures per item.'); } catch (er: any) { toast.err(er.message); }
  };
  return (
    <section className="card p-4">
      <div className="flex items-center justify-between mb-3"><h3 className="font-semibold text-primary">Item {n}</h3>{canRemove && <button className="btn btn-danger btn-sm" onClick={onRemove}><Trash2 size={13} />Remove</button>}</div>
      <div className="grid sm:grid-cols-6 gap-3">
        <div className="sm:col-span-4"><MaterialPicker value={it.materialName} grade={it.grade} workTitle={it.workTitle} materials={materials}
          onType={(v) => onChange({ materialName: v })}
          onPick={(m) => change({ materialName: m.name, grade: m.grade || it.grade, workTitle: m.workTitle || it.workTitle, unit: m.unit || it.unit })}
          onAdd={() => onAddMaterial(it)} onRemove={onRemoveMaterial} /></div>
        <Field label="Grade" className="sm:col-span-2"><input className="input" value={it.grade} onChange={(e) => onChange({ grade: e.target.value })} /></Field>
        <div className="sm:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
        <DimInput label="Thickness" value={it.thickness} defaultUnit="mm" placeholder="e.g. 2" onChange={(v) => onChange({ thickness: v })} />
        <SizeInput size={it.size} unit={it.unit} onChange={change} />
        <ListPicker label="Finish" value={it.finish} items={finishes} placeholder="Pick or type"
          onType={(v) => onChange({ finish: v })} onPick={(f) => onChange({ finish: f.name })} onAdd={() => onAddFinish(it.finish)} onRemove={onRemoveFinish} />
        </div>
        <Field label="Work title (optional, bold on PDF)" className="sm:col-span-6"><input className="input" value={it.workTitle} onChange={(e) => onChange({ workTitle: e.target.value })} placeholder="e.g. GUTTER" /></Field>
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
        <Field label={ls ? 'Quantity (not used for Ls)' : 'Quantity'} className="sm:col-span-2"><NumInput value={it.qty} disabled={ls} onChange={(v) => onChange({ qty: v })} />
          {area && <button type="button" className="text-xs text-secondary underline mt-1 text-left" title={`Change to ${area.unit}`} onClick={() => change({ qty: area.qty, unit: area.unit })}>= {area.qty} {area.unit}</button>}</Field>
        <Field label={ls ? 'Lump sum amount' : 'Rate'} className="sm:col-span-2"><NumInput value={it.rate} onChange={(v) => onChange({ rate: v })} /></Field>
        <div className="sm:col-span-2 sm:text-right"><span className="label">Amount</span><div className="py-2 text-lg font-bold tabular-nums">₹ {inr(lineAmount(it.qty, it.rate, it.unit))}</div></div>
      </div>
    </section>);
}

export default function QuotationForm() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null); const [materials, setMaterials] = useState<Material[]>([]); const [finishes, setFinishes] = useState<Finish[]>([]);
  const [f, setF] = useState<Form | null>(null); const [busy, setBusy] = useState(false); const [preview, setPreview] = useState(false); const [err, setErr] = useState('');
  const [rev, setRev] = useState<{ source: string; baseNo: string; next: string } | null>(null); const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [s, m, fl] = await Promise.all([api.settings(), api.materials(), api.finishes()]); setSettings(s); setMaterials(m); setFinishes(fl);
        if (id) {
          // Data from the quotation's JSON copy in Google Drive, pictures through the image endpoint. Saving makes a new revision; this one stays as it is.
          const [{ company, subtotal, gstAmount, grandTotal, _id, createdAt, updatedAt, pdfStatus, pdfMessage, revisionOf, baseNo, ...rest }, next] = await Promise.all([api.load(id), api.nextRevision(id)]);
          setRev({ source: rest.refNumber, baseNo: next.baseNo, next: next.refNumber });
          setF({ refNumber: rest.refNumber, date: rest.date, subject: rest.subject, customer: rest.customer, projectName: rest.projectName, projectAddress: rest.projectAddress, gstPercent: rest.gstPercent, notes: rest.notes, items: rest.items.map((i) => ({ ...blankItem(), ...i })) });
        }
        else setF({ refNumber: '', date: today(), subject: 'QUOTATION FOR FABRICATION WORK', customer: { name: '', address: '', mobile: '' }, projectName: '', projectAddress: '', items: [blankItem()], gstPercent: s.defaults.gstPercent, notes: s.defaults.notes });
      } catch (e: any) { setErr(e.message); }
    })();
  }, [id]);

  const calc = useMemo(() => f ? totals(f.items.map((i) => lineAmount(i.qty, i.rate, i.unit)), f.gstPercent || '0') : null, [f]);
  const full: Quotation | null = useMemo(() => (f && settings && calc ? { ...f, refNumber: rev ? rev.next : f.refNumber, company: settings.company, subtotal: calc.subtotal, gstAmount: calc.gst, grandTotal: calc.grand } : null), [f, settings, calc, rev]);
  const pdf = usePdfUrl(preview ? full : null);

  if (err) return <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err}</div>;
  if (!f || !settings || !calc) return <Loading />;
  const set = (p: Partial<Form>) => setF({ ...f, ...p });
  const setItem = (i: number, p: Partial<Item>) => set({ items: f.items.map((x, j) => (j === i ? { ...x, ...p } : x)) });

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
    try { await uploadPdfToDrive(p.id, p.q, p.blob); setPending(null); toast.ok(`Quotation ${p.refNumber}: Saved to Drive.`); nav(`/q/${p.id}`); }
    catch (e: any) { setPending({ ...p, message: e.message }); }
  };
  const save = async () => {
    if (!f.refNumber.trim()) return toast.err('Enter the quotation number.');
    if (!f.customer.name.trim()) return toast.err('Enter the customer name.');
    if (f.items.some((i) => !i.materialName.trim() && !i.workTitle.trim() && !i.description.trim())) return toast.err('Each item needs a material name, title or description.');
    setBusy(true);
    let saved: StoredQuotation;
    const body = { ...f, items: f.items.map((i) => ({ ...i, amount: lineAmount(i.qty, i.rate, i.unit) })) };
    try { saved = id ? await api.saveRevision(id, body) : await api.create(body); }
    catch (e: any) { toast.err(e.message); setBusy(false); return; }
    // The PDF is built from what the server saved (its number, e.g. 400_1, and amounts) with the pictures from this form.
    const q: Quotation = { ...saved, items: saved.items.map((it, i) => ({ ...it, images: body.items[i]?.images ?? [] })) };
    let blob: Blob;
    try { blob = pdfBlob(q); } catch (e: any) { setPending(null); toast.err(`Quotation ${saved.refNumber} saved, but the PDF could not be built: ${e.message}`); nav(`/q/${saved._id}`); return; }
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
      {pdf.error ? <p className="text-red-700 text-sm">{pdf.error}</p> : !pdf.url ? <div className="py-10 text-center"><Spinner /></div> : (<><iframe title="Preview" src={pdf.url} className="hidden md:block w-full h-[72vh] rounded border border-line bg-white" /><a className="md:hidden btn btn-primary" href={pdf.url} target="_blank" rel="noreferrer">Open PDF preview</a></>)}</Modal>}
  </>);
}
