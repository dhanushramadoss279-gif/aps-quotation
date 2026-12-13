import { Link } from 'react-router-dom';
import { Download, Eye, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, Row } from '../api';
import { downloadPdf } from '../lib/pdfView';
import { inr } from '../lib/money';
import { Modal, Spinner, useToast } from '../lib/ui';

const fmt = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

export default function QuotationTable({ rows, onChanged }: { rows: Row[]; onChanged: () => void }) {
  const toast = useToast(); const [del, setDel] = useState<Row | null>(null); const [busy, setBusy] = useState(false); const [dl, setDl] = useState('');
  const download = async (r: Row) => { setDl(r._id); try { downloadPdf(await api.get(r._id)); } catch (e: any) { toast.err(e.message); } finally { setDl(''); } };
  const remove = async () => { if (!del) return; setBusy(true); try { await api.remove(del._id); toast.ok(`Quotation ${del.refNumber} deleted.`); setDel(null); onChanged(); } catch (e: any) { toast.err(e.message); } finally { setBusy(false); } };
  if (!rows.length) return <p className="p-8 text-center text-sm text-muted">No quotations yet.</p>;
  return (<>
    <div className="divide-y divide-line">{rows.map((r) => (
      <div key={r._id} className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
        <div className="min-w-0 flex-1"><Link to={`/q/${r._id}`} className="font-semibold text-secondary hover:underline">{r.refNumber}</Link><span className="text-muted text-sm"> | {fmt(r.date)}</span>
          <div className="text-sm truncate">{r.customer?.name}{r.projectName ? ` - ${r.projectName}` : ''}</div></div>
        <div className="font-semibold tabular-nums sm:w-36 sm:text-right">₹ {inr(r.grandTotal)}</div>
        <div className="flex gap-1.5"><Link to={`/q/${r._id}`} className="btn btn-ghost btn-sm"><Eye size={13} />View</Link><Link to={`/edit/${r._id}`} className="btn btn-ghost btn-sm"><Pencil size={13} />Edit</Link>
          <button className="btn btn-ghost btn-sm" disabled={dl === r._id} onClick={() => download(r)}>{dl === r._id ? <Spinner /> : <Download size={13} />}PDF</button>
          <button className="btn btn-danger btn-sm" aria-label={`Delete ${r.refNumber}`} onClick={() => setDel(r)}><Trash2 size={13} /></button></div></div>))}</div>
    {del && <Modal title="Delete quotation?" onClose={() => setDel(null)} footer={<><button className="btn btn-ghost" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={remove}>{busy && <Spinner />}Delete</button></>}>
      <p className="text-sm">Quotation <b>{del.refNumber}</b> for {del.customer?.name} will be permanently deleted.</p></Modal>}
  </>);
}
