import { useEffect, useRef, useState } from 'react';
import { Loader2, Maximize2, Minus, Plus } from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { clampZoom, currentPage, errorText, fitScale, MAX_ZOOM, MIN_ZOOM, pageLabel, stepZoom, viewerState, zoomLabel, type ViewerState } from './viewerLogic';

// pdf.js and its worker (a file of this app's own build, no CDN) are loaded the first time a PDF is shown.
type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;
const loadPdfJs = () => (pdfjsPromise ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  .then(([p, w]) => { p.GlobalWorkerOptions.workerSrc = w.default; return p; })
  .catch((e) => { pdfjsPromise = null; throw e; }));
const MAX_CANVAS_PIXELS = 16_000_000; // larger canvases fail on phones: the resolution is lowered instead

/** Loading spinner or error message of the viewer (also used on its own for tests). */
export function ViewerStatus({ state }: { state: ViewerState }) {
  if (state.kind === 'error') return <div role="alert" className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{state.message}</div>;
  if (state.kind === 'loading') return <div role="status" className="flex justify-center items-center gap-2 py-16 text-muted text-sm"><Loader2 className="animate-spin" size={18} />Loading PDF…</div>;
  return null;
}

/** Page indicator and zoom buttons. */
export function PdfToolbar({ page, pages, zoom, onZoom }: { page: number; pages: number; zoom: number; onZoom: (z: number) => void }) {
  const b = 'btn btn-ghost min-h-11 min-w-11 !px-2.5';
  return (<div className="flex items-center justify-between gap-2 flex-wrap px-2 py-1.5 border-b border-line bg-panel rounded-t-xl">
    <span className="text-sm text-muted tabular-nums px-1" aria-live="polite">{pageLabel(page, pages)}</span>
    <div className="flex items-center gap-1.5">
      <button type="button" className={b} aria-label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => onZoom(stepZoom(zoom, -1))}><Minus size={16} /></button>
      <span className="text-sm tabular-nums w-12 text-center" aria-label="Zoom">{zoomLabel(zoom)}</span>
      <button type="button" className={b} aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => onZoom(stepZoom(zoom, 1))}><Plus size={16} /></button>
      <button type="button" className={b} aria-label="Fit page width" title="Fit page width" disabled={zoom === 1} onClick={() => onZoom(1)}><Maximize2 size={16} /></button>
    </div></div>);
}

/** One page drawn on a canvas at the given scale (sharp on high-density screens). */
function PdfPage({ doc, n, scale, width, height, onVisible }: { doc: PDFDocumentProxy; n: number; scale: number; width: number; height: number; onVisible: (n: number, h: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null); const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let task: RenderTask | null = null; let cancelled = false;
    (async () => {
      try {
        const page: PDFPageProxy = await doc.getPage(n); if (cancelled || !canvas.current) return;
        const vp = page.getViewport({ scale });
        let dpr = window.devicePixelRatio || 1;
        if (vp.width * vp.height * dpr * dpr > MAX_CANVAS_PIXELS) dpr = Math.max(1, Math.sqrt(MAX_CANVAS_PIXELS / (vp.width * vp.height)));
        const c = canvas.current; c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
        task = page.render({ canvas: c, viewport: vp, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
        await task.promise; setFailed(false);
      } catch (e: any) { if (!cancelled && e?.name !== 'RenderingCancelledException') setFailed(true); }
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [doc, n, scale]);
  // how much of this page is visible, for "Page X of N"
  useEffect(() => {
    const el = box.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => onVisible(n, e.isIntersecting ? e.intersectionRect.height : 0), { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
    io.observe(el); return () => io.disconnect();
  }, [n, onVisible]);
  return (<div ref={box} data-page={n} className="relative bg-white shadow-md ring-1 ring-black/10 shrink-0" style={{ width, height }}>
    <canvas ref={canvas} aria-label={`Page ${n}`} role="img" style={{ width, height, display: 'block' }} />
    {failed && <span className="absolute inset-0 flex items-center justify-center text-sm text-red-700">Page {n} could not be drawn.</span>}</div>);
}

/**
 * Shows a PDF inside the page: every page on its own canvas, one under another, in a scrollable area; the page width
 * fits the viewer, with zoom buttons and two-finger pinch zoom; "Page X of N". No iframe, so it works on phones.
 * The pages stay white in dark mode. data: the PDF (fetched with the login token); error: why it could not be fetched.
 */
export default function PdfViewer({ data, error, className = 'h-[calc(100dvh-13rem)] min-h-[26rem]' }: { data: Blob | null; error?: string | null; className?: string }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null); const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1); const [width, setWidth] = useState(0); const [page, setPage] = useState(1);
  const scroller = useRef<HTMLDivElement>(null); const column = useRef<HTMLDivElement>(null);
  const visible = useRef(new Map<number, number>());

  useEffect(() => { // open the document
    setDoc(null); setSizes([]); setLoadErr(null); setPage(1); visible.current.clear();
    if (!data) return;
    let cancelled = false; let task: ReturnType<PdfJs['getDocument']> | null = null;
    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        task = pdfjs.getDocument({ data: new Uint8Array(await data.arrayBuffer()), verbosity: pdfjs.VerbosityLevel.ERRORS });
        const opened = await task.promise;
        const s: { w: number; h: number }[] = [];
        for (let i = 1; i <= opened.numPages; i++) { const vp = (await opened.getPage(i)).getViewport({ scale: 1 }); s.push({ w: vp.width, h: vp.height }); }
        if (!cancelled) { setSizes(s); setDoc(opened); }
      } catch (e: any) { if (!cancelled) setLoadErr(errorText(e?.message)); }
    })();
    return () => { cancelled = true; task?.destroy(); };
  }, [data]);

  useEffect(() => { // the width available for a page
    const el = scroller.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth)); ro.observe(el); setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [doc]);

  const onVisible = useRef((n: number, h: number) => { visible.current.set(n, h); setPage((p) => currentPage([...visible.current], p)); }).current;

  // two-finger pinch: the pages are scaled with CSS while the fingers move, and drawn again at the new zoom at the end
  const pinch = useRef<{ dist: number; zoom: number; ratio: number } | null>(null);
  const dist = (t: React.TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const touchStart = (e: React.TouchEvent) => { if (e.touches.length === 2) pinch.current = { dist: dist(e.touches), zoom, ratio: 1 }; };
  const touchMove = (e: React.TouchEvent) => {
    const p = pinch.current; if (!p || e.touches.length !== 2 || !column.current) return;
    p.ratio = clampZoom(p.zoom * (dist(e.touches) / p.dist)) / p.zoom;
    column.current.style.transform = `scale(${p.ratio})`;
  };
  const touchEnd = () => { const p = pinch.current; if (!p) return; pinch.current = null; if (column.current) column.current.style.transform = ''; setZoom(clampZoom(p.zoom * p.ratio)); };

  const state = viewerState({ error: error ?? loadErr, pages: doc ? sizes.length : 0 });
  if (state.kind !== 'ready' || !doc) return <ViewerStatus state={state} />;
  return (<div className="rounded-xl border border-line bg-surface flex flex-col">
    <PdfToolbar page={page} pages={sizes.length} zoom={zoom} onZoom={setZoom} />
    <div ref={scroller} className={`overflow-auto overscroll-contain ${className}`} style={{ touchAction: 'pan-x pan-y', WebkitOverflowScrolling: 'touch' }}
      onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}>
      <div ref={column} className="flex flex-col items-center gap-3 p-2 sm:p-3 min-w-full w-max origin-top">
        {sizes.map((s, i) => { const sc = fitScale(width, s.w, zoom); const w = Math.floor(s.w * sc); const h = Math.floor(s.h * sc);
          return <PdfPage key={i} doc={doc} n={i + 1} scale={sc} width={w} height={h} onVisible={onVisible} />; })}
      </div></div></div>);
}
