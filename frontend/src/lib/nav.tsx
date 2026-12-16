import { useEffect, useRef } from 'react';
import { useBlocker, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { backTarget, blockReason, LEAVE_QUESTION, type BlockReason } from './navLogic';

// Open dialogs and dropdowns, newest last. Browser/phone Back closes the newest one instead of leaving the page.
// marker: the popup added a history entry of its own (see usePopup); seen: that entry is the current one.
type Popup = { close: () => void; marker: boolean; seen: boolean };
const popups: Popup[] = [];
// The router's history position of the first page of this load. Back from there leaves this document (to another site,
// or a page loaded earlier), which no blocker can stop, so a popup opened there adds an entry for Back to take instead.
const DOC_START = typeof window === 'undefined' ? 0 : Number(window.history.state?.idx ?? 0);
const MARK = 'apsPopup';
const usrState = () => (typeof window === 'undefined' ? null : window.history.state?.usr ?? null);
const onMarker = () => !!usrState()?.[MARK];
let markPending = false; // a marker entry is being added (React StrictMode runs effects twice in development)
// Forms with unsaved changes: each returns true while leaving would lose something.
const guards = new Set<() => boolean>();
const anyUnsaved = () => [...guards].some((g) => g());

/**
 * Registers an open dialog or dropdown: browser/phone Back (and Forward) then closes it instead of changing the page.
 * Returns isTop(): true when it is the newest one (only that one should react to Escape).
 */
export function usePopup(open: boolean, close: () => void) {
  const closeRef = useRef(close); closeRef.current = close;
  const entry = useRef<Popup | null>(null);
  const nav = useNavigate(); const location = useLocation();
  useEffect(() => {
    if (!open) return;
    const p: Popup = { close: () => closeRef.current(), marker: false, seen: false };
    popups.push(p); entry.current = p;
    // On the first page of this load, Back would leave the app: add a same-URL entry for Back to take instead.
    if (markPending || (Number(window.history.state?.idx ?? 0) <= DOC_START && !onMarker())) {
      p.marker = true;
      if (!markPending) {
        markPending = true; setTimeout(() => { markPending = false; }, 0);
        nav({ pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }, { state: { ...(usrState() || {}), [MARK]: true } });
      }
    }
    return () => {
      const i = popups.indexOf(p); if (i >= 0) popups.splice(i, 1); entry.current = null;
      // Closed on the page (button, Escape...): take its entry away again, so Back and Forward stay as they were.
      // Not when the page itself changed (the new page has no marker).
      if (p.marker && p.seen && onMarker() && !popups.some((x) => x.marker)) nav(-1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Back took the marker entry: close the popup (the page stays, the history is as before the popup).
  useEffect(() => {
    const p = entry.current; if (!p || !p.marker) return;
    if ((location.state as any)?.[MARK]) p.seen = true;
    else if (p.seen) { p.marker = false; closeRef.current(); }
  }, [location]);
  return () => !!entry.current && popups[popups.length - 1] === entry.current;
}

/**
 * Protects unsaved changes: leaving the page (Back button, links, browser/phone Back) asks first, and closing or
 * reloading the tab shows the browser's own warning. isDirty is called only then. markSaved() turns the guard off
 * at once (call it right before navigating after a successful save).
 */
export function useUnsavedChanges(isDirty: () => boolean) {
  const dirtyRef = useRef(isDirty); dirtyRef.current = isDirty;
  const saved = useRef(false);
  useEffect(() => {
    const g = () => !saved.current && dirtyRef.current();
    const beforeUnload = (e: BeforeUnloadEvent) => { if (g()) { e.preventDefault(); e.returnValue = ''; } };
    guards.add(g); window.addEventListener('beforeunload', beforeUnload);
    return () => { guards.delete(g); window.removeEventListener('beforeunload', beforeUnload); };
  }, []);
  return { markSaved: () => { saved.current = true; } };
}

/** "You have unsaved changes. Leave this page?" with Stay / Leave. Escape, a click outside or browser/phone Back = Stay. */
export function LeavePrompt({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  usePopup(true, onStay); // browser/phone Back = Stay
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onStay(); } }; document.addEventListener('keydown', h, true); return () => document.removeEventListener('keydown', h, true); }, [onStay]);
  return (<div className="fixed inset-0 z-[60] flex items-center justify-center bg-brand/50 dark:bg-black/70 p-4" onMouseDown={(e) => e.target === e.currentTarget && onStay()}>
    <div role="alertdialog" aria-modal="true" aria-labelledby="leave-q" className="bg-panel w-full max-w-sm rounded-2xl shadow-2xl p-5">
      <p id="leave-q" className="font-semibold text-primary">{LEAVE_QUESTION}</p>
      <p className="text-sm text-muted mt-1">Your changes are not saved.</p>
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" className="btn btn-primary min-h-11" autoFocus onClick={onStay}>Stay</button>
        <button type="button" className="btn btn-ghost min-h-11" onClick={onLeave}>Leave</button></div></div></div>);
}

/**
 * The app's only navigation blocker (a router supports one). Placed once at the root, inside the router:
 * Back/Forward with a popup open closes the popup; leaving a page with unsaved changes asks Stay / Leave.
 */
export function NavGuard() {
  const why = useRef<BlockReason>(null);
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    why.current = blockReason({ action: historyAction, popupOpen: popups.length > 0, samePage: currentLocation.pathname === nextLocation.pathname, fromMarker: !!(currentLocation.state as any)?.[MARK] && popups.some((p) => p.marker), unsaved: anyUnsaved() });
    return why.current !== null;
  });
  useEffect(() => {
    if (blocker.state === 'blocked' && why.current === 'popup') { blocker.reset(); popups[popups.length - 1]?.close(); }
  }, [blocker]);
  if (blocker.state === 'blocked' && why.current === 'unsaved') return <LeavePrompt onStay={() => blocker.reset?.()} onLeave={() => blocker.proceed?.()} />;
  return null;
}

/**
 * "← Back": the previous page of this app, or `fallback` when there is none (opened by a link, or the first page
 * after a full load), so it never leaves the app or shows a blank page.
 */
export function BackButton({ fallback = '/quotations', className = '' }: { fallback?: string; className?: string }) {
  const nav = useNavigate();
  const back = () => { const t = backTarget(window.history.state?.idx, fallback); if ('back' in t) nav(-1); else nav(t.to, { replace: true }); };
  return <button type="button" onClick={back} aria-label="Back to the previous page" className={`btn btn-ghost min-h-11 min-w-11 ${className}`}><ArrowLeft size={18} aria-hidden="true" />Back</button>;
}
