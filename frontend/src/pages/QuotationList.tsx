import { useCallback, useEffect, useRef, useState } from 'react';
import { DatabaseBackup, FilePlus2, Search } from 'lucide-react';
import { api, RestoreResult, Row } from '../api';
import QuotationTable from '../components/QuotationTable';
import AddQuotation from '../components/AddQuotation';
import { Loading, Modal, Spinner, useToast } from '../lib/ui';

const PAGE = 50;

export default function QuotationList() {
  const toast = useToast();
  const [q, setQ] = useState(''); const [data, setData] = useState<{ total: number; rows: Row[]; next: string | null } | null>(null); const [err, setErr] = useState('');
  const [more, setMore] = useState(false); const [adding, setAdding] = useState(false);
  const [restoring, setRestoring] = useState(false); const [ask, setAsk] = useState(false); const [result, setResult] = useState<RestoreResult | null>(null);
  const loadId = useRef(0); // an older answer (e.g. for the previous search term) never replaces a newer one
  // First page: newest first, or with a search term in quotation-number order (1, 1_1, 2, 10).
  const load = useCallback(() => {
    const id = ++loadId.current;
    api.list(q.trim(), PAGE).then((d) => { if (id === loadId.current) { setData({ total: d.total, rows: d.rows, next: d.nextCursor }); setErr(''); } }).catch((e) => { if (id === loadId.current) setErr(e.message); });
  }, [q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  // Next page: continues exactly after the last row shown (no repeats, no gaps).
  const loadMore = async () => {
    if (!data?.next) return; const id = loadId.current; setMore(true);
    try { const d = await api.list(q.trim(), PAGE, data.next); if (id === loadId.current) setData({ total: d.total, rows: [...data.rows, ...d.rows], next: d.nextCursor }); }
    catch (e: any) { toast.err(e.message); } finally { setMore(false); }
  };
  const restore = async () => {
    setAsk(false); setRestoring(true);
    try { setResult(await api.restoreFromDrive()); load(); } catch (e: any) { toast.err(e.message); } finally { setRestoring(false); }
  };
  return (<>
    <div className="flex items-center justify-between gap-3 mb-4 flex-wrap"><h1 className="text-2xl font-bold text-primary">All Quotations</h1>
      <div className="flex gap-2 flex-wrap">
        <button className="btn btn-accent btn-sm" onClick={() => setAdding(true)} title="Add an existing quotation PDF from this computer"><FilePlus2 size={14} />Add quotation</button>
        <button className="btn btn-ghost btn-sm" disabled={restoring} onClick={() => setAsk(true)} title="Re-create quotations missing in the database from the JSON copies in Google Drive">{restoring ? <Spinner /> : <DatabaseBackup size={14} />}Restore from Drive</button></div></div>
    <div className="relative mb-4"><Search size={16} className="absolute left-3 top-2.5 text-muted" /><input className="input pl-9" placeholder="Search quotation number, company or project" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {err ? <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err}</div> : !data ? <Loading /> : (<>
      <div className="card overflow-hidden"><QuotationTable rows={data.rows} onChanged={load} /></div>
      {data.next && <div className="text-center mt-4"><button className="btn btn-ghost" disabled={more} onClick={loadMore}>{more && <Spinner />}Load more</button></div>}</>)}
    {adding && <AddQuotation onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setQ(''); load(); }} />}
    {ask && <Modal title="Restore from Google Drive?" onClose={() => setAsk(false)} footer={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Cancel</button><button className="btn btn-primary" onClick={restore}>Restore</button></>}>
      <p className="text-sm">Quotations whose JSON copy is in Google Drive but which are missing in the database are added again. Existing quotations are not changed.</p></Modal>}
    {result && <Modal title="Restore finished" onClose={() => setResult(null)} footer={<button className="btn btn-primary" onClick={() => setResult(null)}>OK</button>}>
      <p className="text-sm">{result.found} JSON file(s) in Drive. Restored: {result.restored.length ? result.restored.join(', ') : 'none'}. Already present: {result.skipped}.</p>
      {result.failed.length > 0 && <ul className="text-sm text-red-800 mt-2 list-disc pl-5">{result.failed.map((x) => <li key={x.file}>{x.file}: {x.reason}</li>)}</ul>}</Modal>}
  </>);
}
