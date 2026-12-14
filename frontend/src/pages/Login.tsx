import { FormEvent, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { api } from '../api';

/** Password page. The password is checked by the server only (APP_PASSWORD); nothing is stored here except the token it returns. */
export default function Login({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!password) return setErr('Enter the password.');
    setBusy(true); setErr('');
    try { await api.login(password); setPassword(''); onLogin(); }
    catch (er: any) { setErr(er.message); setBusy(false); }
  };
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface p-4">
      <form onSubmit={submit} className="card w-full max-w-sm p-6 space-y-4">
        <div className="text-center">
          <span className="inline-flex bg-primary text-white rounded-full p-3 mb-2"><Lock size={20} /></span>
          <h1 className="text-xl font-bold text-primary">APS Fabrication</h1>
          <p className="text-sm text-muted">Quotation Generator - enter the password to continue</p>
        </div>
        <label className="block"><span className="label">Password</span>
          <input type="password" className="input" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button type="submit" className="btn btn-primary w-full justify-center" disabled={busy}>{busy && <Loader2 className="animate-spin" size={16} />}Log in</button>
        <p className="text-center text-xs"><a href="/privacy" className="text-muted underline">Privacy policy</a></p>
      </form>
    </div>);
}
