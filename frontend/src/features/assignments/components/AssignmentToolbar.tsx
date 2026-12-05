/**
 * AssignmentToolbar.tsx — Date picker, past days gang picker modal, copy previous day, bulk-assign controls.
 */
import { useState } from 'react';
import { Copy, Users, History, Calendar, Check, X, ChevronRight, ChevronLeft, RefreshCw } from 'lucide-react';
import type { Supervisor } from '../../supervisors/services/supervisorService';
import type { RecentGangSummary } from '../services/assignmentService';
import Select from '../../../components/Select';
import Input from '../../../components/Input';

interface Props {
  selectedDate: string;
  onDateChange: (date: string) => void;
  onCopyPreviousDay: () => Promise<void>;
  onCopyFromDate?: (sourceDate: string, supervisorIds?: string[]) => Promise<void>;
  supervisors: Supervisor[];
  tradeGroups: string[];
  businessPartners: string[];
  onBulkAssign: (supervisorId: string, filter: { tradeGroup?: string; businessPartner?: string }) => Promise<void>;
  getRecentGangSummaries?: (days?: number, beforeDate?: string) => Promise<RecentGangSummary[]>;
  onRefresh?: () => void;
  isLoading?: boolean;
  hideDateSelector?: boolean;
}

function shiftDate(dateStr: string, days: number): string {
  if (!dateStr) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function getTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getDayName(dateStr: string): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return dayNames[dt.getUTCDay()];
}

export default function AssignmentToolbar({
  selectedDate,
  onDateChange,
  onCopyPreviousDay,
  onCopyFromDate,
  supervisors,
  tradeGroups,
  businessPartners,
  onBulkAssign,
  getRecentGangSummaries,
  onRefresh,
  isLoading,
  hideDateSelector = false,
}: Props) {
  const [showBulk, setShowBulk] = useState(false);
  const [showPastGangsModal, setShowPastGangsModal] = useState(false);
  const [recentGangs, setRecentGangs] = useState<RecentGangSummary[]>([]);
  const [loadingPastGangs, setLoadingPastGangs] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [customPastDate, setCustomPastDate] = useState('');
  const [copySuccessMsg, setCopySuccessMsg] = useState<string | null>(null);

  const [bulkSupervisorId, setBulkSupervisorId] = useState('');
  const [bulkTG, setBulkTG] = useState('');
  const [bulkBP, setBulkBP] = useState('');

  // Fetch recent 5 days gang records strictly before selectedDate
  const openPastGangsModal = async () => {
    setShowPastGangsModal(true);
    setLoadingPastGangs(true);
    try {
      if (getRecentGangSummaries) {
        const data = await getRecentGangSummaries(5, selectedDate);
        setRecentGangs(data.filter((g) => g.date < selectedDate));
      }
    } catch (err) {
      console.error('Failed to load recent gangs:', err);
    } finally {
      setLoadingPastGangs(false);
    }
  };

  const handleApplyPastGang = async (sourceDate: string) => {
    setIsApplying(true);
    try {
      if (!onCopyFromDate) {
        await onCopyPreviousDay();
      } else {
        await onCopyFromDate(sourceDate);
      }
      setCopySuccessMsg(`Gangs from ${sourceDate} copied successfully to ${selectedDate}!`);
      setTimeout(() => {
        setCopySuccessMsg(null);
        setShowPastGangsModal(false);
      }, 1200);
    } catch (err) {
      console.error('Failed to apply past gang:', err);
    } finally {
      setIsApplying(false);
    }
  };

  const handleBulkAssign = async () => {
    if (!bulkSupervisorId) return;
    await onBulkAssign(bulkSupervisorId, {
      tradeGroup: bulkTG || undefined,
      businessPartner: bulkBP || undefined,
    });
    setShowBulk(false);
    setBulkSupervisorId('');
    setBulkTG('');
    setBulkBP('');
  };

  // Helper to format date with day name safely in UTC
  const formatFriendlyDate = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d));
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return `${dateStr} (${dayNames[dateObj.getUTCDay()]})`;
  };

  const isToday = selectedDate === getTodayStr();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {/* Date Selector with Previous / Next Day controls */}
        {!hideDateSelector && (
          <div className="flex items-center gap-1.5 bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-1.5 rounded-2xl shadow-xs">
            <button
              type="button"
              onClick={() => onDateChange(shiftDate(selectedDate, -1))}
              className="p-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors cursor-pointer"
              title="Previous Day"
            >
              <ChevronLeft size={18} />
            </button>

            <div className="flex items-center gap-2 px-2.5 py-1 bg-slate-50 dark:bg-obsidian-850 rounded-xl border border-slate-100 dark:border-obsidian-700">
              <Calendar size={16} className="text-blue-600 dark:text-blue-400 flex-shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && onDateChange(e.target.value)}
                className="text-xs font-semibold text-slate-800 dark:text-zinc-100 bg-transparent border-none focus:outline-none cursor-pointer font-mono"
              />
              <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 px-2 py-0.5 rounded-md hidden sm:inline-block">
                {getDayName(selectedDate)}
              </span>
              {isToday && (
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full">
                  Today
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => onDateChange(shiftDate(selectedDate, 1))}
              className="p-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors cursor-pointer"
              title="Next Day"
            >
              <ChevronRight size={18} />
            </button>

            {!isToday && (
              <button
                type="button"
                onClick={() => onDateChange(getTodayStr())}
                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-obsidian-800 hover:bg-slate-200 dark:hover:bg-obsidian-700 text-slate-700 dark:text-zinc-200 transition-colors cursor-pointer"
                title="Jump to Today"
              >
                Today
              </button>
            )}

            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="p-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors cursor-pointer"
                title="Refresh"
              >
                <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
              </button>
            )}
          </div>
        )}

        {/* Copy Gang from Past Days (Modal Trigger) */}
        <button
          type="button"
          onClick={openPastGangsModal}
          className="flex items-center gap-2 border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 font-medium text-sm rounded-lg px-4 min-h-[44px] transition-colors hover:bg-blue-100 dark:hover:bg-blue-500/25 active:bg-blue-200 focus-visible:ring-2 focus-visible:ring-blue-600"
          title="Pick and copy gang from past 5 days"
        >
          <History size={16} className="text-blue-700 dark:text-blue-400" />
          <span>Copy Gang from Past Days</span>
        </button>

        {/* Quick Copy 1 Day Previous */}
        <button
          type="button"
          onClick={onCopyPreviousDay}
          className="flex items-center gap-2 border border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 font-medium text-sm rounded-lg px-4 min-h-[44px] transition-colors hover:bg-slate-50 dark:hover:bg-obsidian-800/70 active:bg-slate-100 dark:active:bg-obsidian-800 focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <Copy size={16} />
          <span>Copy yesterday</span>
        </button>

        {/* Bulk assign toggle */}
        <button
          type="button"
          onClick={() => setShowBulk(!showBulk)}
          className="flex items-center gap-2 border border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 font-medium text-sm rounded-lg px-4 min-h-[44px] transition-colors hover:bg-slate-50 dark:hover:bg-obsidian-800/70 active:bg-slate-100 dark:active:bg-obsidian-800 focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <Users size={16} />
          <span>Bulk assign</span>
        </button>
      </div>

      {/* Bulk assign controls */}
      {showBulk && (
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-lg p-4 flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Supervisor</label>
            <Select aria-label="Bulk assign supervisor" value={bulkSupervisorId} onChange={(e) => setBulkSupervisorId(e.target.value)}>
              <option value="">Select supervisor</option>
              {supervisors.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Trade group</label>
            <Select aria-label="Bulk assign trade group" value={bulkTG} onChange={(e) => setBulkTG(e.target.value)}>
              <option value="">Any</option>
              {tradeGroups.map((tg) => <option key={tg} value={tg}>{tg}</option>)}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Business partner</label>
            <Select aria-label="Bulk assign business partner" value={bulkBP} onChange={(e) => setBulkBP(e.target.value)}>
              <option value="">Any</option>
              {businessPartners.map((bp) => <option key={bp} value={bp}>{bp}</option>)}
            </Select>
          </div>
          <button
            onClick={handleBulkAssign}
            disabled={!bulkSupervisorId}
            className="bg-blue-700 text-white font-medium text-sm rounded-lg px-4 min-h-[44px] transition-colors active:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-400 disabled:cursor-not-allowed"
          >
            Assign matching
          </button>
        </div>
      )}

      {/* ── Past Gangs Selection Modal ── */}
      {showPastGangsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="bg-white dark:bg-obsidian-900 rounded-xl shadow-xl border border-slate-200 dark:border-obsidian-700 w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh]">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850">
              <div className="flex items-center gap-2">
                <History size={20} className="text-blue-700 dark:text-blue-400" />
                <div>
                  <h2 className="text-base font-semibold text-slate-800 dark:text-zinc-100">Copy Gang From Past Days</h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">Apply previous gang allocations to {selectedDate}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPastGangsModal(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 dark:text-zinc-400 hover:text-slate-600 dark:hover:text-zinc-300 hover:bg-slate-200/60 dark:hover:bg-obsidian-800 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* Success Toast Banner */}
            {copySuccessMsg && (
              <div className="mx-5 mt-4 p-3 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 rounded-lg text-sm flex items-center gap-2">
                <Check size={16} className="text-emerald-600 dark:text-emerald-400" />
                <span>{copySuccessMsg}</span>
              </div>
            )}

            {/* Content List */}
            <div
              className="p-5 overflow-y-auto space-y-4 flex-1 scrollbar-none"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              {loadingPastGangs ? (
                <p className="text-center py-6 text-sm text-slate-400 dark:text-zinc-400">Loading past gang records…</p>
              ) : recentGangs.length === 0 ? (
                <div className="text-center py-6">
                  <Calendar size={36} className="mx-auto text-slate-300 dark:text-zinc-600 mb-2" />
                  <p className="text-sm text-slate-600 dark:text-zinc-300 font-medium">No previous gang records stored yet.</p>
                  <p className="text-xs text-slate-400 dark:text-zinc-400 mt-1">You can pick any custom date below to check.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 mb-1">
                    Recorded Gangs (Past 5 Days):
                  </p>
                  {recentGangs.map((item) => (
                    <div
                      key={item.date}
                      className="border border-slate-200 dark:border-obsidian-700 rounded-lg p-3 hover:border-blue-400 hover:bg-blue-50/30 dark:hover:bg-blue-500/15 transition-all flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-slate-800 dark:text-zinc-100">
                            {formatFriendlyDate(item.date)}
                          </span>
                          <span className="bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 text-xs font-semibold px-2 py-0.5 rounded-full">
                            {item.totalWorkers} workers
                          </span>
                        </div>
                        {item.gangs && item.gangs.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {item.gangs.map((g) => (
                              <span
                                key={g.supervisorId}
                                className="inline-flex items-center gap-1 text-xs bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 font-medium px-2 py-0.5 rounded"
                              >
                                <span className="font-semibold text-slate-900 dark:text-zinc-50">{g.supervisorName}:</span>
                                <span className="text-blue-700 dark:text-blue-400 font-bold tabular-nums">{g.workerCount}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={isApplying}
                        onClick={() => handleApplyPastGang(item.date)}
                        className="flex items-center gap-1 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 dark:disabled:bg-obsidian-700 text-white text-xs font-medium px-3.5 py-2 rounded-lg transition-colors flex-shrink-0 shadow-2xs"
                      >
                        <span>{isApplying ? 'Applying…' : 'Apply Gang'}</span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Custom Date Option */}
              <div className="pt-4 border-t border-slate-100 dark:border-obsidian-700">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 block mb-2">
                  Or Pick Any Other Past Date:
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    wrapperClassName="flex-1"
                    type="date"
                    value={customPastDate}
                    max={selectedDate}
                    onChange={(e) => setCustomPastDate(e.target.value)}
                    className="font-mono"
                  />
                  <button
                    type="button"
                    disabled={!customPastDate || isApplying}
                    onClick={() => handleApplyPastGang(customPastDate)}
                    className="bg-slate-800 hover:bg-slate-900 disabled:bg-slate-200 dark:disabled:bg-obsidian-800 disabled:text-slate-400 text-white text-xs font-medium px-4 min-h-[44px] rounded-lg transition-colors"
                  >
                    {isApplying ? 'Copying…' : 'Copy That Date'}
                  </button>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-slate-100 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 flex justify-end">
              <button
                type="button"
                onClick={() => setShowPastGangsModal(false)}
                className="text-xs font-medium text-slate-600 dark:text-zinc-300 hover:text-slate-800 dark:hover:text-zinc-100 px-4 py-2 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
