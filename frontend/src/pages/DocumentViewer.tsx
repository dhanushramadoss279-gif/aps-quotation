import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, FileText, RefreshCw } from 'lucide-react';
import { api, type QuotationMeta } from '../api';
import PdfViewer from '../lib/PdfViewer';
import { downloadFile, fetchQuotationPdf, isDownloadOnly, isOfficeFile, pdfFileName, saveBlob } from '../lib/pdfView';
import { Loading, Spinner, useToast } from '../lib/ui';
import { useAuth } from '../lib/auth';
import { DOWNLOAD_NOTE, DriveBadge, FILE_LABEL, UploadedBadge } from '../components/QuotationTable';

/**
 * "Open": the quotation's document shown inside the app (its own URL, so Back/Forward and reload work).
 * A quotation made in the app: its PDF. An added PDF: that PDF. An added Word/PowerPoint/Excel file: its PDF preview
 * made by Google Drive, or "Preview not available" with Download (and, for the admin, Create preview).
 * Everything is fetched through the backend with the login token; nothing opens in a new tab or downloads by itself.
 */
export default function DocumentViewer() {
  const { id } = useParams(); const toast = useToast(); const { isAdmin } = useAuth();
  const [meta, setMeta] = useState<QuotationMeta | null>(null); const [metaErr, setMetaErr] = useState('');
  const [blob, setBlob] = useState<Blob | null>(null); const [error, setError] = useState<string | null>(null); const [note, setNote] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false); const [making, setMaking] = useState(false); const [attempt, setAttempt] = useState(0);

  useEffect(() => { setMeta(null); setMetaErr(''); api.get(id!).then(setMeta).catch((e) => setMetaErr(e.message)); }, [id]);
  const office = !!meta && isOfficeFile(meta);
  const noPreview = !!meta && isDownloadOnly(meta);
  useEffect(() => {
    setBlob(null); setError(null); setNote(null);
    if (!meta || noPreview) return;
    let cancelled = false;
    fetchQuotationPdf(meta).then((r) => { if (!cancelled) { setBlob(r.blob); setNote(r.note); } })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [meta, noPreview, attempt]);

  // Download: the original file of an added quotation (as an attachment); for a quotation made in the app, its PDF.
  const download = useCallback(async () => {
    if (!meta) return; setDownloading(true);
    try { if (meta.source === 'upload') await downloadFile(meta); else saveBlob(blob ?? (await fetchQuotationPdf(meta)).blob, pdfFileName(meta)); }
    catch (e: any) { toast.err(e.message); } finally { setDownloading(false); }
  }, [meta, blob, toast]);
  const makePreview = async () => {
    setMaking(true);
    try { setMeta(await api.createPreview(id!)); setAttempt((n) => n + 1); toast.ok('Preview created.'); }
    catch (e: any) { toast.err(e.message); api.get(id!).then(setMeta).catch(() => {}); } finally { setMaking(false); }
  };

  if (metaErr) return <div role="alert" className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{metaErr} <Link className="underline" to="/quotations">All Quotations</Link></div>;
  if (!meta) return <Loading />;
  // An added Office file whose preview could not be fetched (e.g. removed in Drive) is shown like one without a preview.
  const showMissing = noPreview || (office && !!error);
  const why = (office && error ? error : meta.previewMessage || '').replace(DOWNLOAD_NOTE, '').trim();
  const createBtn = isAdmin && office && showMissing && <button className="btn btn-ghost btn-sm min-h-11" disabled={making} title="Ask Google Drive to make a PDF preview of the original (can take up to a minute)" onClick={makePreview}>{making ? <Spinner /> : <RefreshCw size={14} />}{making ? 'Creating preview…' : 'Create preview'}</button>;
  return (<>
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
      <div className="min-w-0"><h1 className="text-xl sm:text-2xl font-bold text-primary flex items-center gap-2 flex-wrap"><Link to={`/q/${meta._id}`} className="hover:underline">{meta.refNumber}</Link><DriveBadge status={meta.pdfStatus} />{meta.source === 'upload' && <UploadedBadge fileType={meta.fileType} />}</h1>
        <p className="text-sm text-muted truncate">{meta.customer.name}{meta.projectName ? ` | ${meta.projectName}` : ''}</p></div>
      <div className="flex flex-wrap gap-2">
        {!showMissing && <button className="btn btn-accent min-h-11" disabled={downloading || (meta.source !== 'upload' && !blob && !error)} onClick={download} title={meta.source === 'upload' ? `The original ${FILE_LABEL[meta.fileType ?? 'pdf']} file` : 'The PDF'}>{downloading ? <Spinner /> : <Download size={16} />}Download</button>}</div></div>
    {note && <div className="card p-3 mb-3 border-amber-300 bg-amber-50 text-amber-900 text-sm">{note}</div>}
    {showMissing
      ? <div className="card p-6 text-center"><FileText className="mx-auto text-secondary" size={36} />
          <p className="text-sm font-semibold mt-3">Preview not available</p>
          <p className="text-sm text-muted mt-1 mb-3">This quotation was added as a {FILE_LABEL[meta.fileType!]} file (.{meta.fileExt}). Download the original to open it.{why ? ` ${why}` : ''}</p>
          <div className="flex flex-wrap justify-center gap-2"><button className="btn btn-primary min-h-11" disabled={downloading} onClick={download}>{downloading ? <Spinner /> : <Download size={16} />}Download original</button>{createBtn}</div></div>
      : <PdfViewer data={blob} error={error ? `The PDF could not be loaded: ${error}` : null} />}
  </>);
}
