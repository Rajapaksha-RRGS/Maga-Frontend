import { useEffect, useMemo, useState } from 'react';
import {
  Mail,
  Send,
  ArrowRight,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  X,
} from 'lucide-react';
import api from '../../../config/api';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import { toast } from '../../../context/ToastContext';

export interface PendingHrTransferItem {
  id: string;
  effectiveDate: string;
  status: string;
  remarks?: string | null;
  employeeCode: string;
  fullName: string;
  nicNo: string;
  epfNo?: string | null;
  isOperator: boolean;
  tradeGroupCode?: string;
  tradeGroupName: string;
  fromProjectCode: string;
  fromProjectName: string;
  toProjectCode: string;
  toProjectName: string;
}

interface PendingHrTransferResponse {
  total: number;
  recipientConfigured: boolean;
  recipientEmail: string | null;
  items: PendingHrTransferItem[];
}

interface SendTransfersToHrModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  projectId?: string;
}

export default function SendTransfersToHrModal({
  isOpen,
  onClose,
  onSuccess,
  projectId,
}: SendTransfersToHrModalProps) {
  const [data, setData] = useState<PendingHrTransferResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
        const res = await api.get<PendingHrTransferResponse>(
          `/corporate/transfers/hr-dispatch-pending${query}`
        );
        if (cancelled) return;
        const payload = res.data;
        setData(payload);
        setSelectedIds(new Set((payload.items || []).map((i) => i.id)));
      } catch (err: any) {
        if (cancelled) return;
        setErrorMessage(
          err?.response?.data?.error ||
            err?.message ||
            'Failed to load pending HR transfer notifications.'
        );
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [isOpen, projectId]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSending) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSending, onClose]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const allSelected = items.length > 0 && items.every((i) => selectedIds.has(i.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSend = async () => {
    if (selectedIds.size === 0 || isSending) return;
    setIsSending(true);
    setErrorMessage(null);
    try {
      const res = await api.post('/corporate/transfers/send-to-hr', {
        transferIds: Array.from(selectedIds),
        ...(projectId ? { projectId } : {}),
      });
      toast.success(
        res.data?.message ||
          `Sent ${selectedIds.size} approved transfer(s) to HR with Excel attachment.`,
        { title: 'HR Email Sent' }
      );
      onSuccess();
      onClose();
    } catch (err: any) {
      const msg =
        err?.response?.data?.error ||
        err?.message ||
        'Failed to send transfer notification email to HR.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-transfers-hr-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#27272A] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-center justify-center text-blue-700 dark:text-blue-400 shrink-0">
              <FileSpreadsheet size={19} />
            </div>
            <div>
              <h2
                id="send-transfers-hr-title"
                className="text-base font-semibold text-slate-900 dark:text-[#FAFAFA]"
              >
                Send Approved Transfers to HR
              </h2>
              <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                Collect approved internal employees transferred to your site and send one Excel update sheet to HR.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSending}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-500 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          <FormErrorBanner message={errorMessage} />

          {/* Recipient Summary */}
          {data && (
            <div
              className={[
                'rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2',
                data.recipientConfigured
                  ? 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30 text-blue-900 dark:text-blue-200'
                  : 'bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200',
              ].join(' ')}
            >
              <div className="flex items-center gap-2">
                {data.recipientConfigured ? (
                  <Mail size={14} className="shrink-0" />
                ) : (
                  <AlertTriangle size={14} className="shrink-0" />
                )}
                <span>
                  {data.recipientConfigured ? (
                    <>
                      Recipient (HR): <strong className="font-mono">{data.recipientEmail}</strong>
                    </>
                  ) : (
                    <>
                      <strong>HO_INTERNAL_LABOR_EMAIL</strong> is not configured in{' '}
                      <code className="font-mono">backend/.env</code>.
                    </>
                  )}
                </span>
              </div>
              <span className="font-mono font-semibold">
                {selectedIds.size} / {items.length} selected
              </span>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-sm text-slate-500 dark:text-[#A1A1AA]">
              <Loader2 size={22} className="animate-spin text-blue-600 dark:text-blue-400" />
              <span>Loading approved transfers waiting for HR…</span>
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <CheckCircle2 size={32} className="mx-auto text-emerald-600 dark:text-emerald-400" />
              <p className="text-sm font-medium text-slate-800 dark:text-[#FAFAFA]">
                All approved transfers have been sent to HR.
              </p>
              <p className="text-xs text-slate-500 dark:text-[#71717A]">
                Only approved internal employee transfers received from other sites appear here.
              </p>
            </div>
          ) : (
            <div className="border border-slate-200 dark:border-[#27272A] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-[#18181B] border-b border-slate-200 dark:border-[#27272A] text-slate-600 dark:text-[#A1A1AA]">
                      <th className="px-3 py-2.5 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleAll}
                          aria-label="Select all transfers"
                          className="rounded border-slate-300 dark:border-[#3F3F46] text-blue-600 cursor-pointer"
                        />
                      </th>
                      <th className="px-3 py-2.5 font-semibold">Employee</th>
                      <th className="px-3 py-2.5 font-semibold">NIC / EPF</th>
                      <th className="px-3 py-2.5 font-semibold">Trade Group</th>
                      <th className="px-3 py-2.5 font-semibold">Transfer Route</th>
                      <th className="px-3 py-2.5 font-semibold">Effective Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#27272A]">
                    {items.map((item) => {
                      const checked = selectedIds.has(item.id);
                      const effDate = item.effectiveDate
                        ? new Date(item.effectiveDate).toISOString().split('T')[0]
                        : '—';
                      return (
                        <tr
                          key={item.id}
                          onClick={() => toggleId(item.id)}
                          className={[
                            'cursor-pointer transition-colors',
                            checked
                              ? 'bg-blue-50/50 dark:bg-blue-500/10'
                              : 'bg-white dark:bg-[#121215] hover:bg-slate-50 dark:hover:bg-[#1F1F24]',
                          ].join(' ')}
                        >
                          <td
                            className="px-3 py-2.5 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleId(item.id)}
                              aria-label={`Select ${item.employeeCode}`}
                              className="rounded border-slate-300 dark:border-[#3F3F46] text-blue-600 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-semibold text-slate-900 dark:text-[#FAFAFA]">
                              {item.employeeCode}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-[#A1A1AA]">
                              {item.fullName}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 dark:text-[#A1A1AA]">
                            <div>{item.nicNo}</div>
                            {item.epfNo && (
                              <div className="text-slate-500 dark:text-[#71717A] font-sans">
                                EPF: {item.epfNo}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-[#A1A1AA]">
                            {item.tradeGroupName}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">
                              {item.fromProjectCode || 'N/A'}
                            </span>
                            <ArrowRight
                              size={11}
                              className="inline mx-1.5 text-slate-400 dark:text-[#71717A]"
                            />
                            <span className="text-blue-700 dark:text-blue-400 font-semibold">
                              {item.toProjectCode}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 dark:text-[#A1A1AA] whitespace-nowrap">
                            {effDate}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#27272A] bg-slate-50 dark:bg-[#18181B] flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500 dark:text-[#71717A]">
            An Excel sheet (.xlsx) will be attached with all selected transfer details.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose} disabled={isSending}>
              Close
            </Button>
            <Button
              variant="primary"
              icon={<Send size={14} />}
              disabled={
                isLoading ||
                selectedIds.size === 0 ||
                !data?.recipientConfigured
              }
              isLoading={isSending}
              loadingText="Sending…"
              onClick={handleSend}
            >
              Send to HR ({selectedIds.size})
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
