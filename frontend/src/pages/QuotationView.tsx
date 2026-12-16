import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CloudOff, CloudUpload, Download, ExternalLink, FileText, GitBranch, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { api, type QuotationMeta } from '../api';
import { downloadFile, isDownloadOnly, isOfficeFile, pdfFileName, saveBlob, uploadPdfToDrive, usePdfUrl } from '../lib/pdfView';
import type { Quotation } from '../lib/types';
import { Loading, Modal, Spinner, useToast } from '../lib/ui';
import { DOWNLOAD_NOTE, DriveBadge, FILE_LABEL, UploadedBadge, UPLOAD_NO_EDIT } from '../components/QuotationTable';
import { useAuth } from '../lib/auth';

/**
 * The PDF stored in Google Drive (for an added Word/PowerPoint/Excel file: its PDF preview) as a blob URL; null while
 * loading, error text if it cannot be fetched. A new `attempt` fetches it again.
 */
function useDrivePdf(id: string, enabled: boolean, attempt = 0) {
  const [state, setState] = useState<{ url: string | null; blob: Blob | null; error: string | null }>({ url: null, blob: null, error: null });
  useEffect(() => {
    if (!enabled) return;
    let url: string | null = null; let cancelled = false;
    api.pdf(id).then((blob) => { if (cancelled) return; url = URL.createObjectURL(blob); setState({ url, blob, error: null }); })
      .catch((e) => { if (!cancelled) setState({ url: null, blob: null, error: e.message }); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [id, enabled, attempt]);
  return state;
}

export default function QuotationView() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { isAdmin } = useAuth();
  const [meta, setMeta] = useState<QuotationMeta | null>(null); const [full, setFull] = useState<Quotation | null>(null);
  const [err, setErr] = useState(''); const [del, setDel] = useState(false); const [busy, setBusy] = useState(false); const [uploading, setUploading] = useState(false);
  const [dataErr, setDataErr] = useState(''); // the data could not be loaded (shown in place of the PDF)
  const load = useCallback(() => { setFull(null); setDataErr(''); api.get(id!).then(setMeta).catch((e) => setErr(e.message)); }, [id]);
  useEffect(load, [load]);
  const inDrive = meta?.pdfStatus === 'ok';
  const isUpload = meta?.source === 'upload'; // an added file: only the file in Drive, no data to build one from
  const office = !!meta && isOfficeFile(meta); // an added Word, PowerPoint or Excel file: shown through its PDF preview
  const [fetching, setFetching] = useState(false); const [making, setMaking] = useState(false); const [attempt, setAttempt] = useState(0);
  const drive = useDrivePdf(id!, !!meta && inDrive && !isDownloadOnly(meta), attempt);
  // No preview to show (none made yet, or it could not be fetched): only the original can be downloaded.
  const fileOnly = !!meta && (isDownloadOnly(meta) || (office && !!drive.error));
  // Why there is no preview, beyond the heading "Preview not available" (e.g. "(Google Drive took too long to convert it.)").
  const previewWhy = (drive.error || meta?.previewMessage || '').replace(DOWNLOAD_NOTE, '').trim();
  // Without a Drive copy (or when Drive cannot be reached) the PDF is built here from the saved data and pictures.
  const needLocal = !!meta && !isUpload && (!inDrive || !!drive.error);
  // If the data cannot be loaded either, the error is shown in place of the PDF; the page (and Delete) stays usable.
  useEffect(() => { if (needLocal && !full && !dataErr) api.load(id!).then(setFull).catch((e) => setDataErr(e.message)); }, [needLocal, full, dataErr, id]);
  const local = usePdfUrl(needLocal ? full : null);
  const pdf = needLocal ? { url: local.url, error: dataErr ? `The PDF cannot be shown: ${dataErr}` : local.error } : { url: drive.url, error: isUpload && drive.error ? `Could not open the PDF in Google Drive (${drive.error}).` : null };

  const remove = async () => { setBusy(true); try { await api.remove(id!); toast.ok('Quotation deleted.'); nav('/quotations', { replace: true }); } catch (e: any) { toast.err(e.message); setBusy(false); } };
  const upload = async () => {
    if (!full) return; setUploading(true);
    try { await uploadPdfToDrive(id!, full); toast.ok('Saved to Drive.'); load(); } catch (e: any) { toast.err(e.message); } finally { setUploading(false); }
  };
  const makePreview = async () => {
    setMaking(true);
    try { setMeta(await api.createPreview(id!)); setAttempt((n) => n + 1); toast.ok('Preview created.'); }
    catch (e: any) { toast.err(e.message); api.get(id!).then(setMeta).catch(() => {}); } finally { setMaking(false); }
  };
  const getFile = async () => { if (!meta) return; setFetching(true); try { await downloadFile(meta); } catch (e: any) { toast.err(e.message); } finally { setFetching(false); } };
  const download = () => { if (!meta) return; if (!needLocal && drive.blob) saveBlob(drive.blob, office ? pdfFileName(meta).replace(/\.pdf$/, '-preview.pdf') : pdfFileName(meta)); else if (local.url) { const a = document.createElement('a'); a.href = local.url; a.download = pdfFileName(meta); a.click(); } };

  if (err) return <div className="card p-4 border-red-200 bg-red-50 text-red-800 text-sm">{err} <Link className="underline" to="/quotations">All Quotations</Link></div>;
  if (!meta) return <Loading />;
  return (<>
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
      <div><h1 className="text-2xl font-bold text-primary flex items-center gap-2 flex-wrap">{meta.refNumber}<DriveBadge status={meta.pdfStatus} />{isUpload && <UploadedBadge fileType={meta.fileType} />}</h1>
        <p className="text-sm text-muted">{meta.customer.name}{meta.projectName ? ` | ${meta.projectName}` : ''}</p>
        {meta.revisionOf && <p className="text-xs text-secondary flex items-center gap-1 mt-0.5"><GitBranch size={13} />Revision of {meta.baseNo}</p>}</div>
      <div className="flex flex-wrap gap-2">{!fileOnly && <button className="btn btn-accent" disabled={!pdf.url} onClick={download}><Download size={16} />Download PDF</button>}
        {office && !fileOnly && <button className="btn btn-ghost" disabled={fetching} title={`The original ${FILE_LABEL[meta.fileType!]} file (.${meta.fileExt})`} onClick={getFile}>{fetching ? <Spinner /> : <Download size={16} />}Download original</button>}
        {isUpload ? <span title={UPLOAD_NO_EDIT}><button className="btn btn-ghost" disabled><Pencil size={16} />Edit</button></span> : <Link to={`/edit/${id}`} className="btn btn-ghost"><Pencil size={16} />Edit</Link>}{isAdmin && <button className="btn btn-danger" onClick={() => setDel(true)}><Trash2 size={16} />Delete</button>}</div></div>
    {!inDrive && !isUpload && <div className="card p-3 mb-4 border-amber-300 bg-amber-50 text-amber-900 text-sm flex flex-col sm:flex-row sm:items-center gap-3">
      <CloudOff size={18} className="shrink-0" /><span className="flex-1">PDF not in Google Drive yet.{meta.pdfMessage ? ` ${meta.pdfMessage}` : ''} The preview below is built from the saved data.</span>
      <button className="btn btn-primary btn-sm" disabled={!full || uploading} onClick={upload}>{uploading ? <Spinner /> : <CloudUpload size={14} />}Upload to Drive</button></div>}
    {inDrive && !isUpload && drive.error && <div className="card p-3 mb-4 border-amber-300 bg-amber-50 text-amber-900 text-sm">Could not open the PDF in Google Drive ({drive.error}). Showing a PDF built from the saved data.</div>}
    {fileOnly ? <div className="card p-6 text-center"><FileText className="mx-auto text-secondary" size={36} />
      <p className="text-sm font-semibold mt-3">Preview not available</p>
      <p className="text-sm text-muted mt-1 mb-3">This quotation was added as a {FILE_LABEL[meta.fileType!]} file (.{meta.fileExt}). Download the original to open it.{previewWhy ? ` ${previewWhy}` : ''}</p>
      <div className="flex flex-wrap justify-center gap-2"><button className="btn btn-primary" disabled={fetching} onClick={getFile}>{fetching ? <Spinner /> : <Download size={16} />}Download original</button>
        {isAdmin && <button className="btn btn-ghost btn-sm" disabled={making} title="Ask Google Drive to make a PDF preview of the original (can take up to a minute)" onClick={makePreview}>{making ? <Spinner /> : <RefreshCw size={14} />}{making ? 'Creating preview…' : 'Create preview'}</button>}</div></div>
    : pdf.error ? <div className="card p-4 text-red-800 text-sm">{pdf.error}</div> : !pdf.url ? <Loading /> : (<>
      <iframe title="Quotation PDF" src={pdf.url} className="hidden md:block w-full h-[82vh] rounded-xl border border-line bg-white" />
      <div className="md:hidden card p-6 text-center"><FileText className="mx-auto text-secondary" size={36} /><p className="text-sm text-muted my-3">Open the PDF in your phone's viewer for a full-page view.</p><a className="btn btn-primary" href={pdf.url} target="_blank" rel="noreferrer"><ExternalLink size={16} />Open PDF</a></div></>)}
    {isAdmin && del && <Modal title="Delete quotation?" onClose={() => setDel(false)} footer={<><button className="btn btn-ghost" onClick={() => setDel(false)}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={remove}>{busy && <Spinner />}Delete</button></>}><p className="text-sm">Delete <b>{meta.refNumber}</b> permanently? Its {isUpload ? (office ? 'original file, PDF preview and JSON copy' : 'file and JSON copy') : 'PDF, JSON copy and pictures'} in Google Drive are moved to the Drive trash. Other revisions are not affected.</p></Modal>}
  </>);
}
