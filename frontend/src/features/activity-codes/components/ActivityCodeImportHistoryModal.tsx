/**
 * ActivityCodeImportHistoryModal.tsx — Shows committed and rejected Monitoring Excel uploads.
 * Allows re-downloading the Excel error report for any rejected batch.
 */
import { useEffect, useState } from 'react';
import { X, History, CheckCircle2, XCircle, Download, Loader2 } from 'lucide-react';
import {
  getImportBatches,
  downloadErrorReportExcel,
  type ActivityImportBatch,
} from '../services/activityCodeService';
import { toast } from '../../../context/ToastContext';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  projectLabel?: string;
}

export default function ActivityCodeImportHistoryModal({ isOpen, onClose, projectId, projectLabel }: Props) {
  const [batches, setBatches] = useState<ActivityImportBatch[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setIsLoading(true);
    getImportBatches(projectId)
      .then(setBatches)
      .catch((err) => toast.error(err?.message || 'Failed to load import history'))
      .finally(() => setIsLoading(false));
  }, [isOpen, projectId]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 dark:bg-black/75 backdrop-blur-xs">
      <div className="bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] border border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden text-slate-900 dark:text-[#FAFAFA]">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-[#27272A] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <History size={18} className="text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-bold">Excel Import History</h2>
              <p className="text-xs text-slate-500 dark:text-[#A1A1AA]">
                {projectLabel || 'Project'} — Committed uploads &amp; rejected attempts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/60 dark:hover:bg-[#1F1F24] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1">
          {isLoading ? (
            <div className="py-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 size={16} className="animate-spin" /> Loading history…
            </div>
          ) : batches.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
              No Excel import records yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {batches.map((b) => {
                const isRejected = b.status === 'REJECTED';
                return (
                  <div
                    key={b.id}
                    className="p-3.5 rounded-xl bg-white dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5">
                      {isRejected ? (
                        <XCircle size={16} className="text-red-600 dark:text-[#F87171] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 size={16} className="text-emerald-600 dark:text-[#4ADE80] shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold flex items-center gap-2 flex-wrap">
                          <span className="font-mono">{b.fileName}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isRejected
                                ? 'bg-red-100 dark:bg-[rgba(239,68,68,0.12)] text-red-700 dark:text-[#F87171]'
                                : 'bg-emerald-100 dark:bg-[rgba(34,197,94,0.12)] text-emerald-700 dark:text-[#4ADE80]'
                            }`}
                          >
                            {isRejected ? 'REJECTED' : 'COMMITTED'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-0.5">
                          {new Date(b.createdAt).toLocaleString()} • By {b.uploadedByName || b.uploadedByRole} •{' '}
                          {isRejected
                            ? `${b.failedCount} error(s) — 0 imported`
                            : `+${b.insertedCount} added, ${b.updatedCount} updated`}
                        </div>
                      </div>
                    </div>

                    {isRejected && Array.isArray(b.errorSummary) && b.errorSummary.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadErrorReportExcel({
                            fileName: b.fileName,
                            errors: b.errorSummary!,
                            projectLabel,
                          }).catch(() => toast.error('Failed to download error report'))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-500/30 text-red-700 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-red-500/10 text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        <Download size={13} /> Error Report
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
