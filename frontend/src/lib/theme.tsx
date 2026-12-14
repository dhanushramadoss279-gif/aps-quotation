import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

// Light / dark / system theme for the website only (PDFs are always white paper).
// The same choice is read by /theme-init.js before the first paint.
export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'aps-theme';
const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);
function read(): ThemeChoice {
  try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark' || v === 'system') return v; } catch { /* storage blocked */ }
  return 'system';
}
function write(c: ThemeChoice) { try { localStorage.setItem(KEY, c); } catch { /* storage blocked: the choice lasts until reload */ } }
function apply(c: ThemeChoice) { document.documentElement.classList.toggle('dark', c === 'dark' || (c === 'system' && !!media()?.matches)); }

const NEXT: Record<ThemeChoice, ThemeChoice> = { light: 'dark', dark: 'system', system: 'light' };
const LABEL: Record<ThemeChoice, string> = { light: 'Light', dark: 'Dark', system: 'System' };

/** Sun / moon / monitor button: Light -> Dark -> System (follows the device). */
export function ThemeToggle({ className = '', showLabel = false }: { className?: string; showLabel?: boolean }) {
  const [choice, setChoice] = useState<ThemeChoice>(read);
  useEffect(() => {
    apply(choice);
    if (choice !== 'system') return;
    const m = media(); if (!m) return;
    const on = () => apply('system'); m.addEventListener('change', on); return () => m.removeEventListener('change', on);
  }, [choice]);
  const Icon = choice === 'light' ? Sun : choice === 'dark' ? Moon : Monitor;
  const change = () => { const n = NEXT[choice]; write(n); setChoice(n); };
  return (
    <button type="button" onClick={change} className={className} title={`Theme: ${LABEL[choice]} (click for ${LABEL[NEXT[choice]]})`} aria-label={`Theme: ${LABEL[choice]}. Switch to ${LABEL[NEXT[choice]]}`}>
      <Icon size={16} />{showLabel && <span>{LABEL[choice]}</span>}
    </button>);
}
