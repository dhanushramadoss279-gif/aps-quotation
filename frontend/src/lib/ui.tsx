import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { usePopup } from './nav';

type T = { id: number; kind: 'ok' | 'err'; text: string };
const Ctx = createContext<(k: T['kind'], t: string) => void>(() => {});
export const useToast = () => { const push = useContext(Ctx); return { ok: (t: string) => push('ok', t), err: (t: string) => push('err', t) }; };
export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<T[]>([]);
  const push = useCallback((kind: T['kind'], text: string) => { const id = Date.now() + Math.random(); setList((l) => [...l, { id, kind, text }]); setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), kind === 'err' ? 8000 : 4000); }, []);
  return (<Ctx.Provider value={push}>{children}
    <div className="fixed z-[100] top-3 right-3 left-3 sm:left-auto sm:w-96 space-y-2" aria-live="polite">{list.map((t) => (
      <div key={t.id} className={`bg-panel border rounded-lg shadow-lg p-3 flex gap-2 text-sm ${t.kind === 'ok' ? 'border-emerald-300 text-emerald-800' : 'border-red-300 text-red-800'}`}>
        {t.kind === 'ok' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}<span className="flex-1 break-words">{t.text}</span><button onClick={() => setList((l) => l.filter((x) => x.id !== t.id))} aria-label="Dismiss"><X size={14} /></button></div>))}</div></Ctx.Provider>);
}
export const Spinner = () => <Loader2 className="animate-spin" size={16} />;
export const Loading = () => <div className="flex justify-center items-center gap-2 py-16 text-muted text-sm"><Spinner />Loading...</div>;
/** A dialog. Escape, the X, a click outside and the browser/phone Back button all call onClose (Back never leaves the page). */
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const isTop = usePopup(true, onClose);
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && isTop() && onClose(); document.addEventListener('keydown', h); document.body.style.overflow = 'hidden'; return () => { document.removeEventListener('keydown', h); document.body.style.overflow = ''; }; }, [onClose, isTop]);
  return (<div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-brand/50 dark:bg-black/70 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div role="dialog" aria-modal="true" className={`bg-panel w-full rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[94vh] flex flex-col ${wide ? 'sm:max-w-5xl' : 'sm:max-w-md'}`}>
      <div className="flex items-center justify-between px-5 py-3 border-b border-line"><h2 className="font-semibold text-primary">{title}</h2><button onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-surface"><X size={18} /></button></div>
      <div className="p-4 overflow-y-auto flex-1">{children}</div>{footer && <div className="px-5 py-3 border-t border-line bg-surface rounded-b-2xl flex justify-end gap-2 flex-wrap">{footer}</div>}</div></div>);
}
export const Field = ({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) => <label className={`block ${className}`}><span className="label">{label}</span>{children}</label>;
export function NumInput({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return <input {...rest} inputMode="decimal" className="input" value={value} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && onChange(e.target.value)} />;
}
/** Shrinks an uploaded picture to a JPEG/PNG data URL small enough to store with the quotation. */
export function fileToDataUrl(file: File, maxW: number, type: 'image/jpeg' | 'image/png' = 'image/jpeg'): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Choose a PNG or JPG picture.'));
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => { const s = Math.min(1, maxW / im.width); const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      const g = c.getContext('2d')!; if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); } g.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); resolve(c.toDataURL(type, 0.82)); };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that picture.')); }; im.src = url;
  });
}
