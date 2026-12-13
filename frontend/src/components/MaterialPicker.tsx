import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Material } from '../api';

const norm = (s?: string) => (s ?? '').trim().toLowerCase();

/** Type to search the saved materials (name, grade, work title) - results in A-Z order. Picking one also sets its unit.
 *  "+" saves what is typed as a new material, "-" removes a saved material from the list. */
export default function MaterialPicker({ value, grade, workTitle, materials, onType, onPick, onAdd, onRemove }: {
  value: string; grade: string; workTitle: string; materials: Material[];
  onType: (v: string) => void; onPick: (m: Material) => void; onAdd: () => void; onRemove: (m: Material) => void;
}) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  const q = norm(value);
  const list = useMemo(() => materials
    .filter((m) => !q || [m.name, m.grade, m.workTitle].some((x) => norm(x).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.grade ?? '').localeCompare(b.grade ?? '')), [materials, q]);
  const exists = materials.some((m) => norm(m.name) === q && norm(m.grade) === norm(grade) && norm(m.workTitle) === norm(workTitle));
  const canAdd = !!q && !exists;
  return (
    <div ref={box} className="relative" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <span className="label">Material name</span>
      <div className="flex gap-2">
        <input className="input flex-1" value={value} placeholder="Type to search your materials..." role="combobox" aria-expanded={open} aria-label="Material name"
          onFocus={() => setOpen(true)} onChange={(e) => { onType(e.target.value); setOpen(true); }} />
        <button type="button" className="btn btn-ghost !px-3" disabled={!canAdd} aria-label="Add to material list" title={canAdd ? 'Save to material list' : exists ? 'Already in the list' : 'Type a material name first'}
          onClick={() => { onAdd(); }}><Plus size={16} /></button>
      </div>
      {open && (
        <div className="absolute z-20 left-0 right-0 mt-1 card max-h-64 overflow-auto shadow-lg" role="listbox">
          {list.length === 0 && <div className="px-3 py-2 text-sm text-muted">{q ? <>No saved material matches. Click <b>+</b> to save &ldquo;{value.trim()}&rdquo;.</> : 'No materials saved yet. Type a name and click +.'}</div>}
          {list.map((m) => (
            <div key={m._id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-surface" role="option">
              <button type="button" className="flex-1 text-left min-w-0" onClick={() => { onPick(m); setOpen(false); }}>
                <span className="font-medium">{m.name}</span>
                {(m.grade || m.workTitle || m.unit) && <span className="block text-xs text-muted truncate">{[m.grade && `Grade ${m.grade}`, m.workTitle, m.unit && `per ${m.unit}`].filter(Boolean).join('  |  ')}</span>}
              </button>
              <button type="button" className="btn btn-danger btn-sm !px-2" aria-label={`Remove ${m.name} from list`} title="Remove from list" onClick={() => onRemove(m)}><Minus size={13} /></button>
            </div>))}
        </div>)}
    </div>);
}
