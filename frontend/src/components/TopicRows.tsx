import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { backspaceRow, enterRow, removeRow, type RowChange } from '../lib/sizeRows';
import { topicLabel } from '../lib/labels';
import TitleInput from './TitleInput';

export const MAX_TOPICS = 40;
export const TOPIC_MAX_LENGTH = 200;

/**
 * Topics of an added quotation, one per row: 1), 2), 3) ... Enter adds the next row below and moves there; Backspace
 * in an empty row removes it; each row has a remove button. UPPER CASE like item titles; at most 40 rows.
 */
export default function TopicRows({ rows, onChange, disabled }: { rows: string[]; onChange: (rows: string[]) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => { // after a row was added or removed: cursor to the end of that row
    if (focus === null) return;
    const el = refs.current[focus]; setFocus(null);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [focus, rows]);
  const apply = (c: RowChange) => { if (!c) return false; if (c.rows !== rows) onChange(c.rows); setFocus(c.focus); return true; };
  return (<div>
    <span className="label">Topics (optional)</span>
    <div className="space-y-1.5">{rows.map((v, i) => (
      <div key={i} className="flex items-center gap-1.5">
        <span className="w-7 shrink-0 text-right text-sm text-muted tabular-nums" aria-hidden>{topicLabel(i)}</span>
        <TitleInput inputRef={(el) => { refs.current[i] = el; }} className="input flex-1 min-w-0" value={v} maxLength={TOPIC_MAX_LENGTH} disabled={disabled}
          aria-label={`Topic ${topicLabel(i)}`} placeholder={i === 0 ? 'e.g. GUTTER' : ''}
          onChange={(nv) => onChange(rows.map((x, k) => (k === i ? nv : x)))}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); apply(enterRow(rows, i)); }
            else if (e.key === 'Backspace' && v === '' && apply(backspaceRow(rows, i))) e.preventDefault();
          }} />
        {rows.length > 1 && <button type="button" disabled={disabled} className="p-1.5 rounded text-muted hover:text-red-700 hover:bg-surface shrink-0" title={`Remove topic ${topicLabel(i)}`} aria-label={`Remove topic ${topicLabel(i)}`} onClick={() => apply(removeRow(rows, i))}><X size={14} /></button>}
      </div>))}</div>
    <p className="text-xs text-muted mt-1">Press Enter for the next topic ({rows.length}/{MAX_TOPICS}).</p>
  </div>);
}
