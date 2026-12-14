import { useEffect, useRef, useState } from 'react';
import { ImageUp, Save } from 'lucide-react';
import { api, Settings } from '../api';
import { Field, fileToDataUrl, Loading, NumInput, Spinner, useToast } from '../lib/ui';

export default function SettingsPage() {
  const toast = useToast(); const [s, setS] = useState<Settings | null>(null); const [busy, setBusy] = useState(false);
  const logoRef = useRef<HTMLInputElement>(null); const sigRef = useRef<HTMLInputElement>(null);
  useEffect(() => { api.settings().then(setS).catch((e) => toast.err(e.message)); /* eslint-disable-next-line */ }, []);
  if (!s) return <Loading />;
  const c = s.company; const setC = (p: Partial<typeof c>) => setS({ ...s, company: { ...c, ...p } });
  const t = (k: keyof typeof c, label: string, cls = '') => <Field label={label} className={cls}><input className="input" value={String(c[k] ?? '')} onChange={(e) => setC({ [k]: e.target.value } as any)} /></Field>;
  const pick = (kind: 'logo' | 'signature') => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try { setC({ [kind]: await fileToDataUrl(f, kind === 'logo' ? 600 : 500, 'image/png') } as any); } catch (er: any) { toast.err(er.message); }
  };
  const save = async () => { setBusy(true); try { setS(await api.saveSettings(s)); toast.ok('Settings saved. New and edited quotations use them; saved quotations keep their original details until edited.'); } catch (e: any) { toast.err(e.message); } finally { setBusy(false); } };
  return (<>
    <div className="flex items-center justify-between mb-4"><div><h1 className="text-2xl font-bold text-primary">Settings</h1><p className="text-sm text-muted">Company details, logo, bank information and quotation defaults.</p></div>
      <button className="btn btn-accent" onClick={save} disabled={busy}>{busy ? <Spinner /> : <Save size={16} />}Save settings</button></div>
    <div className="grid lg:grid-cols-3 gap-4 items-start">
      <div className="lg:col-span-2 space-y-4">
        <section className="card p-4"><h2 className="font-semibold text-primary mb-3">Company</h2><div className="grid sm:grid-cols-2 gap-3">
          {t('name', 'Company name')}{t('tagline', 'Tagline')}{t('established', 'Established')}{t('email', 'Email')}{t('phone', 'Phone (optional)')}{t('gstNo', 'GST number (printed as "GST NO" on the first page; leave empty to hide)')}
          <Field label="Address" className="sm:col-span-2"><textarea className="input" rows={2} value={c.address} onChange={(e) => setC({ address: e.target.value })} /></Field>
          <Field label="Contact line printed in the footer" className="sm:col-span-2"><input className="input" value={c.contactLine} onChange={(e) => setC({ contactLine: e.target.value })} /></Field></div></section>
        <section className="card p-4"><h2 className="font-semibold text-primary mb-3">Bank (Account Details on the PDF)</h2><div className="grid sm:grid-cols-2 gap-3">{t('bankName', 'Bank name')}{t('accountNo', 'Account number')}{t('ifsc', 'IFSC code')}{t('branch', 'Branch')}</div>
          <p className="text-xs text-amber-800 mt-2">The supplied quotations show two different IFSC codes. Please confirm the correct one with your bank.</p></section>
        <section className="card p-4"><h2 className="font-semibold text-primary mb-3">Quotation defaults</h2>
          <div className="grid sm:grid-cols-3 gap-3 mb-3"><Field label="Default GST %"><NumInput value={s.defaults.gstPercent} onChange={(v) => setS({ ...s, defaults: { ...s.defaults, gstPercent: v } })} /></Field></div>
          <p className="text-xs text-muted mb-3">0 = no GST rows (like your printed quotations, where Notes say "18%GST extra"). Above 0, the PDF shows Subtotal, GST and Grand Total.</p>
          <Field label="Default specification text"><textarea className="input" rows={2} value={s.defaults.specification} onChange={(e) => setS({ ...s, defaults: { ...s.defaults, specification: e.target.value } })} /></Field>
          <Field label="Default notes / terms" className="mt-3"><textarea className="input font-mono text-xs" rows={9} value={s.defaults.notes} onChange={(e) => setS({ ...s, defaults: { ...s.defaults, notes: e.target.value } })} /></Field>
          <p className="text-xs text-muted mt-1">One note per line. Start a line with • to make it a bullet under the previous note.</p></section>
      </div>
      <div className="space-y-4">
        <section className="card p-4"><h2 className="font-semibold text-primary mb-3">Logo</h2><div className="border border-line rounded-lg p-3 flex justify-center bg-white min-h-24">{c.logo ? <img src={c.logo} alt="Logo" className="max-h-24 object-contain" /> : <span className="text-sm text-muted self-center">No logo</span>}</div>
          <input ref={logoRef} type="file" accept="image/png,image/jpeg" hidden onChange={pick('logo')} /><button className="btn btn-ghost btn-sm mt-3" onClick={() => logoRef.current?.click()}><ImageUp size={14} />Upload logo</button></section>
        <section className="card p-4"><h2 className="font-semibold text-primary mb-3">Signature</h2><div className="border border-line rounded-lg p-3 flex justify-center bg-white min-h-16">{c.signature ? <img src={c.signature} alt="Signature" className="max-h-16 object-contain" /> : <span className="text-sm text-muted self-center">No signature</span>}</div>
          <input ref={sigRef} type="file" accept="image/png,image/jpeg" hidden onChange={pick('signature')} /><div className="flex gap-2 mt-3 flex-wrap"><button className="btn btn-ghost btn-sm" onClick={() => sigRef.current?.click()}><ImageUp size={14} />Upload signature</button>{c.signature && <button className="btn btn-ghost btn-sm" onClick={() => setC({ signature: '' })}>Remove</button>}</div>
          <label className="flex items-center gap-2 text-sm mt-3"><input type="checkbox" checked={c.showSignature} onChange={(e) => setC({ showSignature: e.target.checked })} />Print signature under "Yours faithfully"</label>
          <p className="text-xs text-muted mt-2">The signature taken from your sample quotation is preloaded. Remove it or untick the box if it should not print automatically.</p></section>
      </div>
    </div></>);
}
