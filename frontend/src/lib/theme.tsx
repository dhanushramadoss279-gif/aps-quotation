import { useEffect, useState } from 'react';
import { Moon } from 'lucide-react';

// Light or dark theme for the website only (PDFs are always white paper). Light unless dark mode is switched on.
// The same choice is read by /theme-init.js before the first paint.
const KEY = 'aps-theme';
function readDark(): boolean { try { return localStorage.getItem(KEY) === 'dark'; } catch { return false; /* storage blocked */ } }
function write(dark: boolean) { try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch { /* storage blocked: the choice lasts until reload */ } }

/** "Dark mode" on/off switch. */
export function ThemeToggle({ className = '', showLabel = false }: { className?: string; showLabel?: boolean }) {
  const [dark, setDark] = useState(readDark);
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);
  const change = () => { write(!dark); setDark(!dark); };
  return (
    <button type="button" role="switch" aria-checked={dark} onClick={change} className={className}
      title={dark ? 'Dark mode is on (click to turn off)' : 'Dark mode is off (click to turn on)'} aria-label="Dark mode">
      <Moon size={16} />{showLabel && <span>Dark mode</span>}
      <span aria-hidden className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${dark ? 'bg-gold' : 'bg-current/30'}`}>
        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${dark ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
      </span>
    </button>);
}
