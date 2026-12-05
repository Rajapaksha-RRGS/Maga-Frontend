import { useEffect } from 'react';
import { CheckCircle2, Users, CalendarRange, X } from 'lucide-react';
import ConstructionLottieLoader from './ConstructionLottieLoader';

export interface PriceModelSuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectLabel?: string;
  updatedEmployeesCount?: number;
  updatedTimeEntriesCount?: number;
  appliedToTimeEntries?: boolean;
  fromDate?: string;
  toDate?: string;
}

export default function PriceModelSuccessModal({
  isOpen,
  onClose,
  projectLabel = '',
  updatedEmployeesCount = 0,
  updatedTimeEntriesCount = 0,
  appliedToTimeEntries = false,
  fromDate = '',
  toDate = '',
}: PriceModelSuccessModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 dark:bg-black/75 backdrop-blur-xs p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative bg-white dark:bg-obsidian-900 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 dark:border-obsidian-700 text-slate-900 dark:text-zinc-50"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close popup"
          className="absolute top-3 right-3 z-20 p-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 hover:bg-slate-900/20 dark:hover:bg-white/20 text-slate-600 dark:text-zinc-300 transition-colors cursor-pointer"
        >
          <X size={16} />
        </button>

        {/* Green Lottie Construction Banner */}
        <div className="relative w-full bg-gradient-to-b from-emerald-50/90 via-emerald-50/40 to-white dark:from-emerald-950/30 dark:via-obsidian-900/80 dark:to-obsidian-900 pt-4 pb-1 px-4 border-b border-emerald-100/80 dark:border-obsidian-700">
          <ConstructionLottieLoader
            showText={false}
            minHeight="160px"
            maxWidth="280px"
          />
        </div>

        {/* Content */}
        <div className="p-6 text-center space-y-4">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
            <CheckCircle2 size={14} />
            <span>Price Model Saved</span>
          </div>

          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-zinc-50">Rates Updated Successfully</h3>
            {projectLabel && (
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">{projectLabel}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
            <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700">
              <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Users size={16} />
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">Workers Synced</p>
                <p className="text-sm font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                  {updatedEmployeesCount}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700">
              <div className="w-8 h-8 rounded-lg bg-violet-50 dark:bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                <CalendarRange size={16} />
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">Time Entries</p>
                <p className="text-sm font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                  {appliedToTimeEntries ? updatedTimeEntriesCount : 'Not synced'}
                </p>
              </div>
            </div>
          </div>

          {appliedToTimeEntries && fromDate && toDate && (
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Applied to time entries from <span className="font-semibold text-slate-700 dark:text-zinc-200">{fromDate}</span> to{' '}
              <span className="font-semibold text-slate-700 dark:text-zinc-200">{toDate}</span>
            </p>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-xl transition-opacity cursor-pointer shadow-sm"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
