import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

// Light or dark theme for the website only (PDFs are always white paper). Light unless dark mode is switched on.
// The same choice is read by /theme-init.js before the first paint.
const KEY = 'aps-theme';
function readDark(): boolean { try { return localStorage.getItem(KEY) === 'dark'; } catch { return false; /* storage blocked */ } }
function write(dark: boolean) { try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch { /* storage blocked: the choice lasts until reload */ } }

/** Click to switch Light <-> Dark: an icon and the current mode as plain text (no switch, no button box). */
export function ThemeToggle({ className = '', showLabel = false }: { className?: string; showLabel?: boolean }) {
  const [dark, setDark] = useState(readDark);
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);
  const change = () => { write(!dark); setDark(!dark); };
  const Icon = dark ? Moon : Sun;
  return (
    <button type="button" onClick={change} className={className}
      title={dark ? 'Dark mode (click for light)' : 'Light mode (click for dark)'} aria-label={dark ? 'Dark mode. Switch to light' : 'Light mode. Switch to dark'}>
      <Icon size={16} />{showLabel && <span>{dark ? 'Dark' : 'Light'}</span>}
    </button>);
}
