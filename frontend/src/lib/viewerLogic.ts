// Numbers and texts of the in-app PDF viewer (lib/PdfViewer.tsx). Plain functions, tested on their own.

/** Zoom steps of the - / + buttons; 1 = page width fits the viewer. */
export const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;
export const MIN_ZOOM = ZOOMS[0]; export const MAX_ZOOM = ZOOMS[ZOOMS.length - 1];
export const clampZoom = (z: number) => (Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : 1);
/** The next zoom step up (dir 1) or down (dir -1) from z. */
export function stepZoom(z: number, dir: 1 | -1): number {
  const cur = clampZoom(z);
  if (dir > 0) return ZOOMS.find((s) => s > cur + 1e-9) ?? MAX_ZOOM;
  return [...ZOOMS].reverse().find((s) => s < cur - 1e-9) ?? MIN_ZOOM;
}
/**
 * Scale at which a page (its width at scale 1, in PDF points) is drawn: zoom 1 = exactly the width available
 * (minus the padding around the pages), never below 0.1. A missing width (not measured yet) counts as an A4 page at 100%.
 */
export function fitScale(availableWidth: number, pageWidth: number, zoom: number): number {
  if (!(pageWidth > 0) || !(availableWidth > 0)) return clampZoom(zoom);
  return Math.max(0.1, (Math.max(availableWidth - 24, 40) / pageWidth) * clampZoom(zoom)); // 24 px: the padding around the pages
}
/** "Page 2 of 5" (always within 1..total). */
export function pageLabel(current: number, total: number): string {
  if (!(total > 0)) return '';
  return `Page ${Math.min(total, Math.max(1, Math.round(current) || 1))} of ${total}`;
}
/**
 * The page shown now: the one taking the most room in the viewer. visible: [pageNumber, visible height in px].
 * With nothing visible (all scrolled away) the previous page stays.
 */
export function currentPage(visible: [number, number][], previous: number): number {
  let best = previous; let most = 0;
  for (const [n, h] of visible) if (h > most) { most = h; best = n; }
  return best;
}
export const zoomLabel = (z: number) => `${Math.round(clampZoom(z) * 100)}%`;

export type ViewerState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; pages: number };
/** What the viewer shows: an error wins, then the loaded document, else the spinner. */
export function viewerState(o: { error?: string | null; pages?: number | null }): ViewerState {
  if (o.error) return { kind: 'error', message: o.error };
  if (o.pages && o.pages > 0) return { kind: 'ready', pages: o.pages };
  return { kind: 'loading' };
}
export const LOAD_ERROR = 'The PDF could not be shown';
/** The error text shown in the viewer, with the reason when there is one. */
export const errorText = (reason?: string) => (reason ? `${LOAD_ERROR}: ${reason}` : `${LOAD_ERROR}.`);
