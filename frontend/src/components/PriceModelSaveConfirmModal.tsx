import { useEffect, useState } from 'react';
import { CalendarRange, Save, X, AlertCircle } from 'lucide-react';

export interface SaveConfirmPayload {
  applyToTimeEntries: boolean;
  fromDate: string;
  toDate: string;
}

interface PriceModelSaveConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (payload: SaveConfirmPayload) => void;
  projectLabel?: string;
  isSaving?: boolean;
}

export default function PriceModelSaveConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  projectLabel = '',
  isSaving = false,
}: PriceModelSaveConfirmModalProps) {
  const [applyToTimeEntries, setApplyToTimeEntries] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setApplyToTimeEntries(false);
      setFromDate('');
      setToDate('');
      setLocalError('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    if (applyToTimeEntries) {
      if (!fromDate || !toDate) {
        setLocalError('Please select both From Date and To Date.');
        return;
      }
      if (fromDate > toDate) {
        setLocalError('From Date must be on or before To Date.');
        return;
      }
    }
    setLocalError('');
    onConfirm({ applyToTimeEntries, fromDate, toDate });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/75 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={() => !isSaving && onClose()}
    >
      <div
        className="bg-white dark:bg-obsidian-900 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 dark:border-obsidian-700 text-slate-900 dark:text-zinc-50"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-obsidian-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarRange size={18} className="text-violet-700 dark:text-violet-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-50">Save Price Model</h3>
              {projectLabel && (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">{projectLabel}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-slate-600 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
            Do you also want to update existing Time Entries with these new rates?
          </p>

          <div className="space-y-2.5">
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                !applyToTimeEntries
                  ? 'border-violet-400 dark:border-violet-500/60 bg-violet-50/50 dark:bg-violet-500/10'
                  : 'border-slate-200 dark:border-obsidian-700 hover:bg-slate-50 dark:hover:bg-obsidian-800'
              }`}
            >
              <input
                type="radio"
                name="sync-time-entries"
                checked={!applyToTimeEntries}
                onChange={() => {
                  setApplyToTimeEntries(false);
                  setLocalError('');
                }}
                className="mt-0.5 text-violet-700 dark:text-violet-400 focus:ring-violet-500"
              />
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-zinc-100">
                  No — Save rates &amp; sync active workers only
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                  Past time entries remain unchanged; new entries will use the updated rates.
                </p>
              </div>
            </label>

            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                applyToTimeEntries
                  ? 'border-violet-400 dark:border-violet-500/60 bg-violet-50/50 dark:bg-violet-500/10'
                  : 'border-slate-200 dark:border-obsidian-700 hover:bg-slate-50 dark:hover:bg-obsidian-800'
              }`}
            >
              <input
                type="radio"
                name="sync-time-entries"
                checked={applyToTimeEntries}
                onChange={() => {
                  setApplyToTimeEntries(true);
                  setLocalError('');
                }}
                className="mt-0.5 text-violet-700 dark:text-violet-400 focus:ring-violet-500"
              />
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-zinc-100">
                  Yes — Update existing Time Entries in a date range
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                  Overwrites Draft, Submitted &amp; Approved time entries (Internal workers with higher Special Rates stay protected).
                </p>
              </div>
            </label>
          </div>

          {applyToTimeEntries && (
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-violet-50/40 dark:bg-obsidian-850 border border-violet-200 dark:border-obsidian-700">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                  From Date *
                </label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setLocalError('');
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-violet-200 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                  To Date *
                </label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setLocalError('');
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-violet-200 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </div>
            </div>
          )}

          {localError && (
            <div className="flex items-center gap-1.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3 py-2 rounded-lg">
              <AlertCircle size={14} className="shrink-0" />
              <span>{localError}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-obsidian-850 border-t border-slate-100 dark:border-obsidian-700 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-200/60 dark:hover:bg-obsidian-800 rounded-lg cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={handleConfirm}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Save size={13} />
            <span>{isSaving ? 'Saving...' : 'Confirm & Save'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
