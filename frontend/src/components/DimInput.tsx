import { useEffect, useState } from 'react';

export const DIM_UNITS = ['mm', 'cm', 'inch', 'ft', 'm'];
const TAIL = /^(.*?)\s*(?:\((mm|cm|inch|ft|m)\)|(?<![a-z])(mm|cm|inch|ft|m))$/i;

/** Splits "10x10 ft" or "10x10 (ft)" into { num: "10x10", unit: "ft" }. If the last word is not a length unit, unit is null. */
export function splitDim(value: string): { num: string; unit: string | null } {
  const t = (value ?? '').trim(); const m = TAIL.exec(t);
  return m ? { num: m[1], unit: (m[2] ?? m[3]).toLowerCase() } : { num: t, unit: null };
}
/** "12" + "mm" -> "12 mm"; with brackets "10x10" + "ft" -> "10x10 (ft)". Empty number -> "" (no unit on its own). */
export const joinDim = (num: string, unit: string, brackets = false) =>
  (num.trim() ? (unit ? `${num.trim()} ${brackets ? `(${unit})` : unit}` : num.trim()) : '');

/** Text box with a length-unit select on the right. The value stays one string (e.g. "12 mm", "10x10 ft"). */
export default function DimInput({ label, value, onChange, defaultUnit, placeholder, brackets = false }: {
  label: string; value: string; onChange: (v: string) => void; defaultUnit: string; placeholder?: string; brackets?: boolean;
}) {
  const start = splitDim(value);
  // A saved value with no unit at the end keeps "no unit" so it is not changed just by opening the form.
  const [unit, setUnit] = useState(start.unit ?? (value.trim() ? '' : defaultUnit));
  const [num, setNum] = useState(start.num);
  useEffect(() => { // value changed from outside (e.g. edit page loaded)
    if (value !== joinDim(num, unit, brackets)) { const p = splitDim(value); setNum(p.num); setUnit(p.unit ?? (value.trim() ? '' : defaultUnit)); }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="flex">
        <input className="input flex-1 min-w-0 !rounded-r-none" value={num} placeholder={placeholder} aria-label={label}
          onChange={(e) => { setNum(e.target.value); onChange(joinDim(e.target.value, unit, brackets)); }} />
        <select className="input !w-auto !rounded-l-none !border-l-0 !px-1.5" value={unit} aria-label={`${label} unit`}
          onChange={(e) => { setUnit(e.target.value); onChange(joinDim(num, e.target.value, brackets)); }}>
          <option value="">-</option>
          {DIM_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
    </label>);
}
