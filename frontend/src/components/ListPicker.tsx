import { useEffect, useMemo, useRef, useState } from 'react';
import { usePopup } from '../lib/nav';
import { Minus, Plus } from 'lucide-react';

const norm = (s?: string) => (s ?? '').trim().toLowerCase();
export interface ListEntry { _id: string; name: string }

/** Reusable pick-or-type box with a saved list (same look as MaterialPicker).
 *  Typing filters the list (A-Z), clicking an entry picks it, "+" saves the typed text, "-" removes an entry.
 *  Any typed text is allowed as the value, even if it is not in the list. */
export default function ListPicker<T extends ListEntry>({ label, value, items, placeholder, onType, onPick, onAdd, onRemove }: {
  label: string; value: string; items: T[]; placeholder?: string;
  onType: (v: string) => void; onPick: (x: T) => void; onAdd: () => void; onRemove?: (x: T) => void;
}) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  usePopup(open, () => setOpen(false)); // browser/phone Back closes the list first
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  const q = norm(value);
  const list = useMemo(() => items.filter((x) => !q || norm(x.name).includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })), [items, q]);
  const exists = items.some((x) => norm(x.name) === q);
  const canAdd = !!q && !exists;
  const what = label.toLowerCase();
  return (
    <div ref={box} className="relative" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <span className="label">{label}</span>
      <div className="flex gap-2">
        <input className="input flex-1 min-w-0" value={value} placeholder={placeholder} role="combobox" aria-expanded={open} aria-label={label}
          onFocus={() => setOpen(true)} onChange={(e) => { onType(e.target.value); setOpen(true); }} />
        <button type="button" className="btn btn-ghost !px-3" disabled={!canAdd} aria-label={`Add to ${what} list`} title={canAdd ? `Save to ${what} list` : exists ? 'Already in the list' : `Type a ${what} first`}
          onClick={() => onAdd()}><Plus size={16} /></button>
      </div>
      {open && (
        <div className="absolute z-20 left-0 right-0 mt-1 card max-h-64 overflow-auto shadow-lg min-w-[12rem]" role="listbox">
          {list.length === 0 && <div className="px-3 py-2 text-sm text-muted">{q ? <>Not in the list. Click <b>+</b> to save &ldquo;{value.trim()}&rdquo;.</> : 'Nothing saved yet. Type and click +.'}</div>}
          {list.map((x) => (
            <div key={x._id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-surface" role="option" aria-selected={norm(x.name) === q}>
              <button type="button" className="flex-1 text-left min-w-0 font-medium truncate" onClick={() => { onPick(x); setOpen(false); }}>{x.name}</button>
              {onRemove && <button type="button" className="btn btn-danger btn-sm !px-2" aria-label={`Remove ${x.name} from list`} title="Remove from list" onClick={() => onRemove(x)}><Minus size={13} /></button>}
            </div>))}
        </div>)}
    </div>);
}
