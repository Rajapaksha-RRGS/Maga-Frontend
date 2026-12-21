import React, { useCallback, useEffect, useState } from 'react';
import { X, History, Undo2, Layers, User, CheckCircle2, Ban } from 'lucide-react';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import {
  getTimeCardAdjustments,
  reverseTimeCardAdjustment,
  reverseTimeCardAdjustmentBatch,
  type TimeCardAdjustmentItem,
} from '../services/reportService';
import { ADJUSTMENT_CATEGORY_LABELS } from './TimeCardAdjustmentModal';

function formatLKR(amount: number): string {
  return amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

interface TimeCardHistoryModalProps {
  open: boolean;
  month: string;
  monthLabel: string;
  employeeId?: string;
  employeeLabel?: string;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export const TimeCardHistoryModal: React.FC<TimeCardHistoryModalProps> = ({
  open,
  month,
  monthLabel,
  employeeId,
  employeeLabel,
  canManage,
  onClose,
  onChanged,
}) => {
  const [items, setItems] = useState<TimeCardAdjustmentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pendingUndo, setPendingUndo] = useState<
    { mode: 'single'; id: string; label: string } | { mode: 'batch'; batchId: string; label: string } | null
  >(null);
  const [undoReason, setUndoReason] = useState('');
  const [isReversing, setIsReversing] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getTimeCardAdjustments({ month, employeeId });
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load adjustment history.');
    } finally {
      setLoading(false);
    }
  }, [open, month, employeeId]);

  useEffect(() => {
    loadHistory();
    setPendingUndo(null);
    setUndoReason('');
  }, [loadHistory]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isReversing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isReversing, onClose]);

  const confirmUndo = async () => {
    if (!pendingUndo) return;
    if (undoReason.trim().length < 3) {
      setError('Enter a reversal reason (min 3 characters).');
      return;
    }
    setIsReversing(true);
    setError(null);
    try {
      if (pendingUndo.mode === 'single') {
        await reverseTimeCardAdjustment(pendingUndo.id, undoReason.trim());
      } else {
        await reverseTimeCardAdjustmentBatch(pendingUndo.batchId, undoReason.trim());
      }
      setPendingUndo(null);
      setUndoReason('');
      await loadHistory();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse adjustment.');
    } finally {
      setIsReversing(false);
    }
  };

  if (!open) return null;

  const activeBatchCounts = items.reduce<Record<string, number>>((acc, item) => {
    if (item.status === 'APPROVED') {
      acc[item.batchId] = (acc[item.batchId] || 0) + 1;
    }
    return acc;
  }, {});

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tc-history-modal-title"
    >
      <div className="bg-[var(--color-card)] rounded-2xl max-w-5xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[var(--color-border)] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center justify-between bg-slate-50/70 dark:bg-[#18181B]">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200">
              <History size={18} />
            </span>
            <div>
              <h3 id="tc-history-modal-title" className="text-sm sm:text-base font-bold text-[var(--color-neutral)]">
                {employeeLabel
                  ? `Adjustment History — ${employeeLabel}`
                  : `All Time Card Adjustments — ${monthLabel}`}
              </h3>
              <p className="text-xs text-[var(--color-neutral-muted)]">
                Append-only audit trail · Reversing preserves the original record for Finance review
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close history dialog"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--color-neutral-muted)] hover:bg-slate-200/70 dark:hover:bg-[#27272A] transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-3">
          <FormErrorBanner message={error} />

          {/* Inline Undo Confirmation Bar */}
          {pendingUndo && (
            <div className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 space-y-2.5">
              <div className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                Reverse: {pendingUndo.label}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Enter reversal reason (min 3 characters)..."
                  value={undoReason}
                  onChange={(e) => setUndoReason(e.target.value)}
                  className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg text-xs bg-white dark:bg-[#18181B] border border-rose-300 dark:border-rose-500/40 text-[var(--color-neutral)] focus:outline-hidden focus:ring-2 focus:ring-rose-500"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isReversing}
                  onClick={() => {
                    setPendingUndo(null);
                    setUndoReason('');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  isLoading={isReversing}
                  loadingText="Reversing…"
                  onClick={confirmUndo}
                  className="!bg-rose-600 hover:!bg-rose-700 !text-white"
                >
                  Confirm Undo
                </Button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-xs text-[var(--color-neutral-muted)]">
              Loading adjustment history...
            </div>
          ) : items.length === 0 ? (
            <div className="py-14 text-center text-xs text-[var(--color-neutral-muted)]">
              No Time Card adjustments recorded for this period yet.
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--color-border)] overflow-x-auto">
              <table className="w-full text-[11px] text-left border-collapse min-w-[880px]">
                <thead className="bg-slate-50 dark:bg-[#18181B] border-b border-[var(--color-border)] text-[var(--color-neutral-muted)] uppercase">
                  <tr>
                    <th className="px-3 py-2.5">Date</th>
                    {!employeeId && <th className="px-3 py-2.5">Worker</th>}
                    <th className="px-2.5 py-2.5">Type & Category</th>
                    <th className="px-2.5 py-2.5 text-right">Applied</th>
                    <th className="px-2.5 py-2.5 text-right">LKR Impact</th>
                    <th className="px-3 py-2.5">Reason / Audit</th>
                    <th className="px-2.5 py-2.5">Status</th>
                    {canManage && <th className="px-3 py-2.5 text-center">Undo</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {items.map((item) => {
                    const isRev = item.status === 'REVERSED';
                    const sign = item.direction === 'ADD' ? '+' : '-';
                    const batchActiveCount = activeBatchCounts[item.batchId] || 0;
                    const showBatchUndo =
                      canManage && !isRev && item.scope === 'BULK' && batchActiveCount > 1;

                    return (
                      <tr
                        key={item.id}
                        className={isRev ? 'opacity-60 bg-slate-50/50 dark:bg-[#18181B]/40' : ''}
                      >
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap text-[var(--color-neutral-muted)]">
                          <div>{formatTimestamp(item.createdAt)}</div>
                          <div className="inline-flex items-center gap-1 mt-0.5 text-[10px]">
                            {item.scope === 'BULK' ? <Layers size={10} /> : <User size={10} />}
                            <span>{item.scope}</span>
                          </div>
                        </td>
                        {!employeeId && (
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[var(--color-neutral)]">
                              {item.employeeName || '—'}
                            </div>
                            <div className="font-mono text-[10px] text-[var(--color-neutral-muted)]">
                              {item.employeeCode || item.employeeId.slice(0, 6)}
                            </div>
                          </td>
                        )}
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          <div className="font-semibold text-[var(--color-neutral)]">
                            {ADJUSTMENT_CATEGORY_LABELS[item.category] || item.category}
                          </div>
                          <div className="text-[10px] text-[var(--color-neutral-muted)]">
                            {item.adjustmentType === 'OT_HOURS'
                              ? `OT Hours @ ${formatLKR(item.appliedRate || 0)}/hr${
                                  item.isFlatRateOverride ? ' (Flat)' : ' (1.5×)'
                                }`
                              : 'Monetary Value'}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          <div
                            className={[
                              'font-bold',
                              isRev ? 'line-through' : '',
                              item.direction === 'ADD'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400',
                            ].join(' ')}
                          >
                            {item.adjustmentType === 'OT_HOURS'
                              ? `${sign}${item.appliedValue.toFixed(2)}h`
                              : `${sign}LKR ${formatLKR(item.appliedValue)}`}
                          </div>
                          {item.wasCapped && (
                            <div className="text-[10px] text-amber-700 dark:text-amber-300">
                              Req {item.requestedValue.toFixed(2)}h (capped)
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                          <span
                            className={[
                              isRev ? 'line-through' : '',
                              item.direction === 'ADD'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400',
                            ].join(' ')}
                          >
                            {sign}LKR {formatLKR(item.computedAmount)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 max-w-[260px]">
                          <div className="text-[var(--color-neutral)] break-words">{item.reason}</div>
                          <div className="text-[10px] text-[var(--color-neutral-muted)] mt-0.5">
                            By {item.createdByName || 'Admin'}
                          </div>
                          {isRev && item.reversalReason && (
                            <div className="text-[10px] text-rose-700 dark:text-rose-400 mt-0.5">
                              Reversed by {item.reversedByName || 'Admin'}: {item.reversalReason}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          {isRev ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200 text-slate-700 dark:bg-zinc-700 dark:text-zinc-200">
                              <Ban size={10} />
                              Reversed
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <CheckCircle2 size={10} />
                              Active
                            </span>
                          )}
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            {!isRev ? (
                              <div className="flex flex-col items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPendingUndo({
                                      mode: 'single',
                                      id: item.id,
                                      label: `${item.employeeName || 'Worker'} (${sign}${
                                        item.adjustmentType === 'OT_HOURS'
                                          ? `${item.appliedValue.toFixed(2)}h`
                                          : `LKR ${formatLKR(item.computedAmount)}`
                                      })`,
                                    });
                                    setUndoReason('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Undo2 size={11} />
                                  <span>Undo</span>
                                </button>
                                {showBatchUndo && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPendingUndo({
                                        mode: 'batch',
                                        batchId: item.batchId,
                                        label: `Entire bulk batch (${batchActiveCount} active entries)`,
                                      });
                                      setUndoReason('');
                                    }}
                                    className="text-[9.5px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                                  >
                                    Undo Batch ({batchActiveCount})
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-[var(--color-neutral-muted)]">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--color-border)] bg-slate-50/70 dark:bg-[#18181B] flex justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};
