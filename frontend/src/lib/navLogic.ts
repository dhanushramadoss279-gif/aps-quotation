// Decisions for Back, browser Back/Forward, open popups and unsaved changes. Plain functions (no React), so they can be
// tested on their own; lib/nav.tsx applies them.

/**
 * Where the "Back" button goes. `idx` is the router's position in this tab's history (history.state.idx): above 0 there
 * is an earlier page of this app to go back to. At 0 (page opened by a link, typed, or the first page after a full load)
 * going back would leave the app or show a blank page, so the fallback page is opened instead (replacing this entry).
 */
export function backTarget(idx: unknown, fallback: string): { back: true } | { to: string } {
  return typeof idx === 'number' && idx > 0 ? { back: true } : { to: fallback };
}

export type BlockReason = 'popup' | 'unsaved' | null;
/**
 * Whether a navigation must be stopped, and why:
 *  - 'popup': browser/phone Back or Forward (a POP) while a dialog or dropdown is open: close it, stay on the page.
 *    Except when the popup added its own same-page history entry (fromMarker): then Back simply takes that entry
 *    (and the popup closes), so it is let through.
 *  - 'unsaved': going to another page while a form has unsaved changes: ask "Stay / Leave".
 *  - null: go.
 */
export function blockReason(o: { action: 'POP' | 'PUSH' | 'REPLACE'; popupOpen: boolean; samePage: boolean; fromMarker?: boolean; unsaved: boolean }): BlockReason {
  if (o.popupOpen && o.action === 'POP') return o.fromMarker && o.samePage ? null : 'popup';
  if (o.samePage) return null;
  return o.unsaved ? 'unsaved' : null;
}

/** Inner pages get a Back button; the two main lists (Dashboard, All Quotations) do not. */
export const hasBackButton = (pathname: string) => !['/', '/quotations'].includes(pathname.replace(/\/+$/, '') || '/');

/** true when the form differs from what was loaded (compared only when someone tries to leave). */
export const changedSince = (initial: string | null, current: unknown) => initial !== null && current != null && JSON.stringify(current) !== initial;

export const LEAVE_QUESTION = 'You have unsaved changes. Leave this page?';
