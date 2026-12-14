import { Link } from 'react-router-dom';
import { Cloud, CloudOff, FileText, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, PdfStatus, Row } from '../api';
import { openPdf } from '../lib/pdfView';
import { inr } from '../lib/money';
import { Modal, Spinner, useToast } from '../lib/ui';
import { useAuth } from '../lib/auth';

const fmt = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

/** "In Drive" when the PDF and JSON copy are stored in Google Drive, otherwise "PDF pending". */
export function DriveBadge({ status }: { status?: PdfStatus }) {
  return status === 'ok'
    ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-0.5 text-[11px] font-medium" title="PDF saved to Google Drive"><Cloud size={12} />In Drive</span>
    : <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5 text-[11px] font-medium" title="The PDF is not in Google Drive yet; open the quotation to upload it"><CloudOff size={12} />PDF pending</span>;
}

export default function QuotationTable({ rows, onChanged }: { rows: Row[]; onChanged: () => void }) {
  const toast = useToast(); const { isAdmin } = useAuth(); const [del, setDel] = useState<Row | null>(null); const [busy, setBusy] = useState(false); const [opening, setOpening] = useState('');
  const open = async (r: Row) => { setOpening(r._id); try { const note = await openPdf(r._id, r.pdfStatus); if (note) toast.err(note); } catch (e: any) { toast.err(e.message); } finally { setOpening(''); } };
  const remove = async () => { if (!del) return; setBusy(true); try { await api.remove(del._id); toast.ok(`Quotation ${del.refNumber} deleted.`); setDel(null); onChanged(); } catch (e: any) { toast.err(e.message); } finally { setBusy(false); } };
  if (!rows.length) return <p className="p-8 text-center text-sm text-muted">No quotations found.</p>;
  return (<>
    <div className="divide-y divide-line">{rows.map((r) => (
      <div key={r._id} className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
        <div className="min-w-0 flex-1"><div className="flex items-center gap-2 flex-wrap"><Link to={`/q/${r._id}`} className="font-semibold text-secondary hover:underline">{r.refNumber}</Link><span className="text-muted text-sm">| {fmt(r.date)}</span><DriveBadge status={r.pdfStatus} />
          {r.revisionOf && <span className="text-[11px] text-muted">revision of {r.baseNo}</span>}</div>
          <div className="text-sm truncate">{r.customer?.name}{r.projectName ? ` - ${r.projectName}` : ''}</div></div>
        <div className="font-semibold tabular-nums sm:w-36 sm:text-right">₹ {inr(r.grandTotal)}</div>
        <div className="flex gap-1.5"><button className="btn btn-ghost btn-sm" disabled={opening === r._id} onClick={() => open(r)}>{opening === r._id ? <Spinner /> : <FileText size={13} />}Open PDF</button>
          <Link to={`/edit/${r._id}`} className="btn btn-ghost btn-sm"><Pencil size={13} />Edit</Link>
          {isAdmin && <button className="btn btn-danger btn-sm" aria-label={`Delete ${r.refNumber}`} onClick={() => setDel(r)}><Trash2 size={13} /></button>}</div></div>))}</div>
    {isAdmin && del && <Modal title="Delete quotation?" onClose={() => setDel(null)} footer={<><button className="btn btn-ghost" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={remove}>{busy && <Spinner />}Delete</button></>}>
      <p className="text-sm">Quotation <b>{del.refNumber}</b> for {del.customer?.name} will be permanently deleted. Its PDF, JSON copy and pictures in Google Drive are moved to the Drive trash. Other revisions are not affected.</p></Modal>}
  </>);
}
