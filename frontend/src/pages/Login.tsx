import { FormEvent, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { api, Who } from '../api';
import { ThemeToggle } from '../lib/theme';

/** Login page. Username and password are checked by the server only; nothing is stored here except the token and role it returns. */
export default function Login({ onLogin }: { onLogin: (who: Who) => void }) {
  const [username, setUsername] = useState(''); const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!username.trim() || !password) return setErr('Enter your username and password.');
    setBusy(true); setErr('');
    try { const who = await api.login(username, password); setPassword(''); onLogin(who); }
    catch (er: any) { setErr(er.message); setBusy(false); }
  };
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface p-4">
      <ThemeToggle showLabel className="btn btn-ghost btn-sm fixed top-3 right-3" />
      <form onSubmit={submit} className="card w-full max-w-sm p-6 space-y-4">
        <div className="text-center">
          <span className="inline-flex bg-brand text-white rounded-full p-3 mb-2"><Lock size={20} /></span>
          <h1 className="text-xl font-bold text-primary">APS Fabrication</h1>
          <p className="text-sm text-muted">Quotation Generator - log in to continue</p>
        </div>
        <label className="block"><span className="label">Username</span>
          <input className="input" autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label className="block"><span className="label">Password</span>
          <input type="password" className="input" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button type="submit" className="btn btn-primary w-full justify-center" disabled={busy}>{busy && <Loader2 className="animate-spin" size={16} />}Log in</button>
        <p className="text-center text-xs"><a href="/privacy" className="text-muted underline">Privacy policy</a></p>
      </form>
    </div>);
}
