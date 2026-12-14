import { useCallback, useEffect, useState } from 'react';
import { DatabaseBackup, Search } from 'lucide-react';
import { api, RestoreResult, Row } from '../api';
import QuotationTable from '../components/QuotationTable';
import { Loading, Modal, Spinner, useToast } from '../lib/ui';

export default function QuotationList() {
  const toast = useToast();
  const [q, setQ] = useState(''); const [data, setData] = useState<{ total: number; rows: Row[] } | null>(null); const [err, setErr] = useState('');
  const [restoring, setRestoring] = useState(false); const [ask, setAsk] = useState(false); const [result, setResult] = useState<RestoreResult | null>(null);
  const load = useCallback(() => { api.list(q, 100).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)); }, [q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const restore = async () => {
    setAsk(false); setRestoring(true);
    try { setResult(await api.restoreFromDrive()); load(); } catch (e: any) { toast.err(e.message); } finally { setRestoring(false); }
  };
  return (<>
    <div className="flex items-center justify-between gap-3 mb-4 flex-wrap"><h1 className="text-2xl font-bold text-primary">All Quotations</h1>
      <button className="btn btn-ghost btn-sm" disabled={restoring} onClick={() => setAsk(true)} title="Re-create quotations missing in the database from the JSON copies in Google Drive">{restoring ? <Spinner /> : <DatabaseBackup size={14} />}Restore from Drive</button></div>
    <div className="relative mb-4"><Search size={16} className="absolute left-3 top-2.5 text-muted" /><input className="input pl-9" placeholder="Search quotation number, customer or project" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {err ? <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err}</div> : !data ? <Loading /> : <div className="card overflow-hidden"><QuotationTable rows={data.rows} onChanged={load} /></div>}
    {ask && <Modal title="Restore from Google Drive?" onClose={() => setAsk(false)} footer={<><button className="btn btn-ghost" onClick={() => setAsk(false)}>Cancel</button><button className="btn btn-primary" onClick={restore}>Restore</button></>}>
      <p className="text-sm">Quotations whose JSON copy is in Google Drive but which are missing in the database are added again. Existing quotations are not changed.</p></Modal>}
    {result && <Modal title="Restore finished" onClose={() => setResult(null)} footer={<button className="btn btn-primary" onClick={() => setResult(null)}>OK</button>}>
      <p className="text-sm">{result.found} JSON file(s) in Drive. Restored: {result.restored.length ? result.restored.join(', ') : 'none'}. Already present: {result.skipped}.</p>
      {result.failed.length > 0 && <ul className="text-sm text-red-800 mt-2 list-disc pl-5">{result.failed.map((x) => <li key={x.file}>{x.file}: {x.reason}</li>)}</ul>}</Modal>}
  </>);
}
