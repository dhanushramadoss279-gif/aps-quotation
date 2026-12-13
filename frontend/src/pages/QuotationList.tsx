import { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { api, Row } from '../api';
import QuotationTable from '../components/QuotationTable';
import { Loading } from '../lib/ui';

export default function QuotationList() {
  const [q, setQ] = useState(''); const [data, setData] = useState<{ total: number; rows: Row[] } | null>(null); const [err, setErr] = useState('');
  const load = useCallback(() => { api.list(q, 100).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)); }, [q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  return (<>
    <h1 className="text-2xl font-bold text-primary mb-4">All Quotations</h1>
    <div className="relative mb-4"><Search size={16} className="absolute left-3 top-2.5 text-muted" /><input className="input pl-9" placeholder="Search quotation number, customer or project" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {err ? <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err}</div> : !data ? <Loading /> : <div className="card overflow-hidden"><QuotationTable rows={data.rows} onChanged={load} /></div>}
  </>);
}
