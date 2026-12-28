/**
 * ActivityCodeExcelImportModal.tsx
 *
 * Shared Excel/CSV import modal used by BOTH Site Admin (Monitoring Dept Excel flow)
 * and Super Admin (Project Assignment tab).
 *
 * Strict ALL-OR-NOTHING UX:
 * - Previews & validates every row against MF_G_ACTIVITY_CODE on the server before commit.
 * - If ANY error exists (missing base 00-00-00-00 master, duplicate, blank description,
 *   invalid format), the Commit button is disabled, ZERO rows are saved, and a styled
 *   Excel error report (.xlsx) is auto-downloaded to the user's Downloads folder.
 * - Users can also re-download the error report anytime or download the .xlsx template.
 */
import { useState, useRef, useMemo } from 'react';
import {
  X,
  UploadCloud,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import {
  previewExcelImport,
  commitExcelImport,
  downloadExcelTemplate,
  downloadErrorReportExcel,
  type ActivityExcelPreviewResponse,
} from '../services/activityCodeService';
import { toast } from '../../../context/ToastContext';

interface ActivityCodeExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  projectLabel?: string;
  uploadedByName?: string;
  title?: string;
  subtitle?: string;
  onSuccess: () => void;
}

type PreviewFilter = 'ALL' | 'NEW' | 'UPDATE' | 'ERROR';

export default function ActivityCodeExcelImportModal({
  isOpen,
  onClose,
  projectId,
  projectLabel,
  uploadedByName,
  title = 'Import Monitoring Activity Codes (Excel)',
  subtitle = 'Upload .xlsx or .csv from Monitoring Dept — strict validation prevents partial imports.',
  onSuccess,
}: ActivityCodeExcelImportModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<ActivityExcelPreviewResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState<PreviewFilter>('ALL');
  const [autoDownloaded, setAutoDownloaded] = useState(false);
  const [commitSuccess, setCommitSuccess] = useState<{
    insertedCount: number;
    updatedCount: number;
    fileName: string;
  } | null>(null);

  const reset = () => {
    setSelectedFile(null);
    setPreview(null);
    setErrorMessage(null);
    setFilter('ALL');
    setAutoDownloaded(false);
    setCommitSuccess(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleClose = () => {
    if (isPreviewing || isCommitting) return;
    reset();
    onClose();
  };

  const triggerAutoErrorDownload = async (
    fileName: string,
    errors: ActivityExcelPreviewResponse['errors'],
    label?: string
  ) => {
    if (!errors || errors.length === 0) return;
    try {
      await downloadErrorReportExcel({ fileName, errors, projectLabel: label || projectLabel });
      setAutoDownloaded(true);
    } catch {
      toast.error('Could not auto-download error Excel. Please click "Download Error Report".');
    }
  };

  const handleFileSelected = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.tsv') && !lower.endsWith('.txt')) {
      setErrorMessage('Please upload an .xlsx Excel file or .csv file.');
      return;
    }

    setSelectedFile(file);
    setErrorMessage(null);
    setPreview(null);
    setCommitSuccess(null);
    setAutoDownloaded(false);
    setIsPreviewing(true);

    try {
      const result = await previewExcelImport(file, projectId);
      setPreview(result);

      if (result.errors.length > 0) {
        setFilter('ERROR');
        toast.error(
          `${result.errors.length} validation error(s) found — NO rows will be imported. Downloading error report…`,
          { title: 'Validation Failed' }
        );
        // Auto-download error report workbook so Site Admin can send it back to Monitoring Dept
        await triggerAutoErrorDownload(result.fileName, result.errors, projectLabel);
      } else {
        setFilter('ALL');
        toast.success(`All ${result.summary.totalRows} row(s) validated cleanly. Ready to import!`, {
          title: 'Validation Passed',
        });
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to read or validate the uploaded file.');
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleCommit = async () => {
    if (!selectedFile || !preview?.canCommit || isCommitting) return;
    setIsCommitting(true);
    setErrorMessage(null);

    try {
      const res = await commitExcelImport(selectedFile, { projectId, uploadedByName });

      if (!res.committed) {
        setPreview({
          fileName: selectedFile.name,
          detectedColumns: preview.detectedColumns,
          canCommit: false,
          summary: res.summary,
          rows: res.rows,
          errors: res.errors,
        });
        setFilter('ERROR');
        toast.error(res.error || 'Import rejected due to validation errors. Nothing was saved.', {
          title: 'Import Rejected',
        });
        await triggerAutoErrorDownload(selectedFile.name, res.errors, res.projectLabel || projectLabel);
        return;
      }

      setCommitSuccess({
        insertedCount: res.batch.insertedCount,
        updatedCount: res.batch.updatedCount,
        fileName: res.batch.fileName,
      });
      toast.success(
        `Imported ${res.batch.insertedCount + res.batch.updatedCount} activity code(s) successfully.`,
        { title: 'Import Complete' }
      );
      onSuccess();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to import activity codes.');
    } finally {
      setIsCommitting(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!preview) return [];
    if (filter === 'ERROR') return preview.rows.filter((r) => !r.isValid);
    if (filter === 'UPDATE') return preview.rows.filter((r) => r.action === 'UPDATE' || r.action === 'PROMOTE_TO_OFFICIAL');
    if (filter === 'NEW') {
      return preview.rows.filter(
        (r) => r.action === 'NEW_MASTER' || r.action === 'NEW_DERIVED' || r.action === 'NEW_STANDALONE'
      );
    }
    return preview.rows;
  }, [preview, filter]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 dark:bg-black/75 backdrop-blur-xs">
      <div className="bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] border border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden text-slate-900 dark:text-[#FAFAFA]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-[#27272A] flex items-center justify-between bg-white/80 dark:bg-[#121215]/90 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-[#FAFAFA]">{title}</h2>
              <p className="text-xs text-slate-500 dark:text-[#A1A1AA]">
                {projectLabel ? `${projectLabel} — ` : ''}
                {subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isPreviewing || isCommitting}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-[#1F1F24] cursor-pointer disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4">
          {/* Template & Format Info */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-100/80 dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A]">
            <div className="text-xs text-slate-600 dark:text-[#A1A1AA] space-y-0.5">
              <div className="font-semibold text-slate-800 dark:text-[#FAFAFA]">
                Accepted Formats: <span className="font-mono">00-00-00-00</span> (Master) &amp;{' '}
                <span className="font-mono">00-00-00-00-01</span> (Derived)
              </div>
              <p>
                All-or-nothing rule: if any row has a missing ERP master or validation error,{' '}
                <strong className="text-red-600 dark:text-[#F87171]">zero rows are imported</strong> and the error report auto-downloads.
              </p>
            </div>
            <button
              type="button"
              onClick={() => downloadExcelTemplate().catch(() => toast.error('Template download failed'))}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-[#3F3F46] bg-white dark:bg-[#1F1F24] text-xs font-semibold text-slate-800 dark:text-[#FAFAFA] hover:bg-slate-50 dark:hover:bg-[#27272A] shrink-0 cursor-pointer"
            >
              <Download size={14} className="text-blue-600 dark:text-blue-400" />
              Download Template (.xlsx)
            </button>
          </div>

          {errorMessage && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 dark:bg-[rgba(239,68,68,0.12)] border border-red-200 dark:border-red-500/30 text-red-700 dark:text-[#F87171] text-xs">
              <XCircle size={16} className="shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Success State */}
          {commitSuccess ? (
            <div className="p-8 rounded-2xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-[rgba(34,197,94,0.12)] text-center space-y-3">
              <CheckCircle2 size={36} className="mx-auto text-emerald-600 dark:text-[#4ADE80]" />
              <h3 className="text-base font-bold text-emerald-900 dark:text-[#4ADE80]">
                Import Successful
              </h3>
              <p className="text-xs text-emerald-800 dark:text-zinc-200">
                File <span className="font-mono font-semibold">{commitSuccess.fileName}</span> committed:{' '}
                <strong>{commitSuccess.insertedCount}</strong> added,{' '}
                <strong>{commitSuccess.updatedCount}</strong> updated.
              </p>
              <div className="pt-2 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={reset}
                  className="px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-500/40 text-xs font-semibold text-emerald-800 dark:text-[#4ADE80] hover:bg-emerald-100/60 cursor-pointer"
                >
                  Import Another File
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : !preview ? (
            /* Upload Dropzone */
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleFileSelected(f);
              }}
              onClick={() => !isPreviewing && inputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-all ${
                isDragging
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-[rgba(59,130,246,0.12)]'
                  : 'border-slate-300 dark:border-[#3F3F46] bg-white/60 dark:bg-[#18181B] hover:border-blue-400'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.csv,.tsv,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileSelected(f);
                }}
              />
              {isPreviewing ? (
                <div className="space-y-2">
                  <Loader2 size={28} className="mx-auto animate-spin text-blue-600 dark:text-blue-400" />
                  <p className="text-sm font-semibold">Validating against ERP Master Catalog…</p>
                  <p className="text-xs text-slate-500 dark:text-[#71717A]">{selectedFile?.name}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <UploadCloud size={24} />
                  </div>
                  <p className="text-sm font-semibold">Click to browse or drag &amp; drop Excel file here</p>
                  <p className="text-xs text-slate-500 dark:text-[#71717A]">
                    Supports <span className="font-mono">.xlsx</span> and <span className="font-mono">.csv</span>
                  </p>
                </div>
              )}
            </div>
          ) : (
            /* Preview & Validation Summary */
            <div className="space-y-4">
              {/* Banner */}
              {preview.errors.length > 0 ? (
                <div className="p-4 rounded-2xl bg-red-50 dark:bg-[rgba(239,68,68,0.12)] border border-red-200 dark:border-red-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle size={18} className="text-red-600 dark:text-[#F87171] shrink-0 mt-0.5" />
                    <div className="text-xs space-y-0.5">
                      <div className="font-bold text-red-800 dark:text-[#F87171]">
                        Import Blocked — {preview.errors.length} Error(s) Found (0 rows imported)
                      </div>
                      <p className="text-red-700 dark:text-zinc-300">
                        {autoDownloaded
                          ? 'Error report (.xlsx) was automatically downloaded to your Downloads folder.'
                          : 'Fix all errors below in Excel and re-upload.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      triggerAutoErrorDownload(preview.fileName, preview.errors, projectLabel)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    <Download size={14} />
                    Download Error Report (.xlsx)
                  </button>
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] border border-emerald-200 dark:border-emerald-500/30 flex items-center gap-2.5 text-xs">
                  <CheckCircle2 size={18} className="text-emerald-600 dark:text-[#4ADE80] shrink-0" />
                  <div>
                    <div className="font-bold text-emerald-900 dark:text-[#4ADE80]">
                      All {preview.summary.totalRows} row(s) valid — ready to import!
                    </div>
                    <p className="text-emerald-800 dark:text-zinc-300">
                      File: <span className="font-mono">{preview.fileName}</span>
                    </p>
                  </div>
                </div>
              )}

              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                {[
                  { label: 'Total Rows', value: preview.summary.totalRows, tone: 'text-slate-900 dark:text-[#FAFAFA]' },
                  { label: 'New Masters', value: preview.summary.newMasters, tone: 'text-indigo-700 dark:text-indigo-400' },
                  { label: 'New Derived (-01)', value: preview.summary.newDerived, tone: 'text-blue-700 dark:text-blue-400' },
                  { label: 'Updates', value: preview.summary.updates, tone: 'text-amber-700 dark:text-[#FBBF24]' },
                  { label: 'Errors', value: preview.summary.errorCount, tone: preview.summary.errorCount > 0 ? 'text-red-700 dark:text-[#F87171]' : 'text-emerald-700 dark:text-[#4ADE80]' },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="p-3 rounded-xl bg-white dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A]"
                  >
                    <div className={`text-lg font-bold tabular-nums ${k.tone}`}>{k.value}</div>
                    <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">{k.label}</div>
                  </div>
                ))}
              </div>

              {/* Filter Tabs + Re-upload */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(['ALL', 'NEW', 'UPDATE', 'ERROR'] as PreviewFilter[]).map((f) => {
                    const count =
                      f === 'ALL'
                        ? preview.rows.length
                        : f === 'ERROR'
                        ? preview.rows.filter((r) => !r.isValid).length
                        : f === 'UPDATE'
                        ? preview.rows.filter((r) => r.action === 'UPDATE' || r.action === 'PROMOTE_TO_OFFICIAL').length
                        : preview.rows.filter((r) => r.action.startsWith('NEW_')).length;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFilter(f)}
                        className={`px-3 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                          filter === f
                            ? 'bg-blue-500/15 border-blue-500 text-blue-700 dark:text-white'
                            : 'bg-white dark:bg-[#18181B] border-slate-200 dark:border-[#27272A] text-slate-600 dark:text-[#A1A1AA]'
                        }`}
                      >
                        {f === 'ALL' ? 'All' : f === 'NEW' ? 'New' : f === 'UPDATE' ? 'Updates' : 'Errors'} ({count})
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={reset}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <RefreshCw size={13} /> Choose Different File
                </button>
              </div>

              {/* Preview Table */}
              <div className="rounded-xl border border-slate-200 dark:border-[#27272A] overflow-auto max-h-[300px] bg-white dark:bg-[#121215]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-100 dark:bg-[#18181B] border-b border-slate-200 dark:border-[#27272A] text-slate-600 dark:text-[#A1A1AA]">
                    <tr>
                      <th className="px-3 py-2 font-semibold w-14">Row</th>
                      <th className="px-3 py-2 font-semibold">Activity Code</th>
                      <th className="px-3 py-2 font-semibold">Base Master</th>
                      <th className="px-3 py-2 font-semibold">Description</th>
                      <th className="px-3 py-2 font-semibold w-16">Unit</th>
                      <th className="px-3 py-2 font-semibold">Status / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#27272A]">
                    {filteredRows.slice(0, 300).map((row) => (
                      <tr
                        key={`${row.rowNumber}-${row.code}`}
                        className={
                          row.isValid
                            ? 'hover:bg-slate-50 dark:hover:bg-[#18181B]'
                            : 'bg-red-50/60 dark:bg-[rgba(239,68,68,0.08)]'
                        }
                      >
                        <td className="px-3 py-2 font-mono text-slate-500">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-mono font-bold whitespace-nowrap">{row.code || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                          <span className={row.baseMasterDescription ? 'text-emerald-700 dark:text-[#4ADE80]' : 'text-red-600 dark:text-[#F87171]'}>
                            {row.baseCode || '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2 max-w-[260px] truncate">{row.description || '—'}</td>
                        <td className="px-3 py-2 font-mono">{row.unit || '—'}</td>
                        <td className="px-3 py-2">
                          {row.isValid ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-[rgba(34,197,94,0.12)] text-emerald-800 dark:text-[#4ADE80]">
                              {row.action === 'NEW_DERIVED'
                                ? 'New Derived'
                                : row.action === 'NEW_MASTER'
                                ? 'New Master'
                                : row.action === 'NEW_STANDALONE'
                                ? 'New Standalone'
                                : row.action === 'PROMOTE_TO_OFFICIAL'
                                ? 'Promote Official'
                                : 'Update'}
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              {row.errors.map((err, idx) => (
                                <div key={idx} className="text-[11px] text-red-700 dark:text-[#F87171] font-medium">
                                  {err.reason}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredRows.length > 300 && (
                  <p className="px-3 py-2 text-[11px] text-slate-500 text-center">
                    Showing first 300 of {filteredRows.length} rows. Download Error Report for full error list.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {!commitSuccess && (
          <div className="px-6 py-3.5 border-t border-slate-200 dark:border-[#27272A] bg-white/80 dark:bg-[#121215] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={isPreviewing || isCommitting}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-[#3F3F46] text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCommit}
              disabled={!preview?.canCommit || isCommitting || isPreviewing}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isCommitting && <Loader2 size={14} className="animate-spin" />}
              {preview?.canCommit
                ? `Import ${preview.summary.totalRows} Code(s)`
                : 'Fix Errors to Import'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
