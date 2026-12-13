import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Download, ExternalLink, FileText, Pencil, Trash2 } from 'lucide-react';
import { api } from '../api';
import { downloadPdf, usePdfUrl } from '../lib/pdfView';
import type { Quotation } from '../lib/types';
import { Loading, Modal, Spinner, useToast } from '../lib/ui';

export default function QuotationView() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const [q, setQ] = useState<Quotation | null>(null); const [err, setErr] = useState(''); const [del, setDel] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get(id!).then(setQ).catch((e) => setErr(e.message)); }, [id]);
  const pdf = usePdfUrl(q);
  const remove = async () => { setBusy(true); try { await api.remove(id!); toast.ok('Quotation deleted.'); nav('/'); } catch (e: any) { toast.err(e.message); setBusy(false); } };
  if (err) return <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err} <Link className="underline" to="/">Back</Link></div>;
  if (!q) return <Loading />;
  return (<>
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
      <div><h1 className="text-2xl font-bold text-primary">{q.refNumber}</h1><p className="text-sm text-muted">{q.customer.name}{q.projectName ? ` | ${q.projectName}` : ''}</p></div>
      <div className="flex flex-wrap gap-2"><button className="btn btn-accent" onClick={() => downloadPdf(q)}><Download size={16} />Download PDF</button>
        <Link to={`/edit/${id}`} className="btn btn-ghost"><Pencil size={16} />Edit</Link><button className="btn btn-danger" onClick={() => setDel(true)}><Trash2 size={16} />Delete</button></div></div>
    {pdf.error ? <div className="card p-4 text-red-800 text-sm">{pdf.error}</div> : !pdf.url ? <Loading /> : (<>
      <iframe title="Quotation PDF preview" src={pdf.url} className="hidden md:block w-full h-[82vh] rounded-xl border border-line bg-white" />
      <div className="md:hidden card p-6 text-center"><FileText className="mx-auto text-secondary" size={36} /><p className="text-sm text-muted my-3">Open the PDF in your phone's viewer for a full-page preview.</p><a className="btn btn-primary" href={pdf.url} target="_blank" rel="noreferrer"><ExternalLink size={16} />Open PDF preview</a></div></>)}
    {del && <Modal title="Delete quotation?" onClose={() => setDel(false)} footer={<><button className="btn btn-ghost" onClick={() => setDel(false)}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={remove}>{busy && <Spinner />}Delete</button></>}><p className="text-sm">Delete <b>{q.refNumber}</b> permanently?</p></Modal>}
  </>);
}
