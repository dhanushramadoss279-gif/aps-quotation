import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FilePlus2, List, Settings as SettingsIcon } from 'lucide-react';
import { api, Row } from '../api';
import QuotationTable from '../components/QuotationTable';
import { Loading } from '../lib/ui';

export default function Dashboard() {
  const [data, setData] = useState<{ total: number; rows: Row[] } | null>(null); const [err, setErr] = useState('');
  const load = useCallback(() => { api.list('', 8).then(setData).catch((e) => setErr(e.message)); }, []);
  useEffect(load, [load]);
  return (<>
    <div className="mb-5"><h1 className="text-2xl font-bold text-primary">Dashboard</h1><p className="text-sm text-muted">Create a quotation, open all quotations or change settings.</p></div>
    <div className="grid sm:grid-cols-3 gap-4 mb-5">
      <Link to="/new" className="card p-5 flex items-center gap-4 hover:border-secondary transition-colors"><span className="bg-gold/60 dark:bg-gold text-on-gold rounded-lg p-3"><FilePlus2 size={24} /></span><div><div className="font-semibold text-primary text-lg">New Quotation</div><div className="text-sm text-muted">Start a new quotation</div></div></Link>
      <Link to="/quotations" className="card p-5 flex items-center gap-4 hover:border-secondary transition-colors"><span className="bg-gold/60 dark:bg-gold text-on-gold rounded-lg p-3"><List size={24} /></span><div><div className="font-semibold text-primary text-lg">All Quotations</div><div className="text-sm text-muted">{data ? `${data.total} saved` : 'View, edit, download'}</div></div></Link>
      <Link to="/settings" className="card p-5 flex items-center gap-4 hover:border-secondary transition-colors"><span className="bg-gold/60 dark:bg-gold text-on-gold rounded-lg p-3"><SettingsIcon size={24} /></span><div><div className="font-semibold text-primary text-lg">Settings</div><div className="text-sm text-muted">Company, bank, logo, defaults</div></div></Link>
    </div>
    {err ? <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err}</div> : !data ? <Loading /> : (<>
      <div className="card overflow-hidden"><div className="flex justify-between items-center p-4 pb-2"><h2 className="font-semibold text-primary">Recent quotations</h2><Link to="/quotations" className="text-sm text-secondary hover:underline">View all</Link></div>
        <QuotationTable rows={data.rows} onChanged={load} /></div></>)}
  </>);
}
