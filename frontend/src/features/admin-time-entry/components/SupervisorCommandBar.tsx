/**
 * SupervisorCommandBar.tsx
 *
 * Top command bar for Admin Daily Time Entry:
 *  - Work date stepper + live Calendar Day Type & Meal Break policy badge
 *  - Supervisor selector with live per-supervisor sheet status pills
 *  - Quick Supervisor Queue chips to switch between supervisors in 1 click
 *  - Auto-save sync status indicator & refresh control
 */
import React from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  RefreshCw,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Clock,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type { Supervisor } from '../../supervisors/services/supervisorService';
import {
  resolveSheetDisplayStatus,
  type DailySheetLockStatus,
} from '../../assignments/services/assignmentService';
import type { SupervisorDayStatus } from '../../supervisor/services/supervisorStorageService';
import type { ResolvedDayTypeRule } from '../utils/shiftCalculator';
import type { SaveSyncState } from '../hooks/useAdminTimeEntryWorkspace';
import type { SiteMealPolicyConfig } from '../../supervisor/utils/timeUtils';
import {
  formatLocalDateString,
  getTodayLocalDateString,
  parseLocalDate,
} from '../../../utils/dateUtils';

interface SupervisorCommandBarProps {
  selectedDate: string;
  onDateChange: (date: string) => void;
  dayRule: ResolvedDayTypeRule;
  mealPolicy?: SiteMealPolicyConfig;
  supervisors: Supervisor[];
  loadingSupervisors: boolean;
  selectedSupervisorId: string;
  onSelectSupervisor: (supId: string) => void;
  sheetStatuses: Record<string, DailySheetLockStatus>;
  dayStatus: SupervisorDayStatus;
  activeTabStatus?: 'draft' | 'submitted' | 'approved';
  saveState: SaveSyncState;
  saveError?: string | null;
  lastSavedTime: string | null;
  onRetrySave?: () => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  quickRosterControl?: React.ReactNode;
}

function getStatusPillMeta(status?: string) {
  switch (status) {
    case 'approved':
      return {
        label: 'Approved',
        dot: 'bg-emerald-500',
        badge: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
      };
    case 'submitted':
      return {
        label: 'Submitted',
        dot: 'bg-blue-500',
        badge: 'bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-500/30',
      };
    case 'partial':
      return {
        label: 'Partial Submit',
        dot: 'bg-sky-500',
        badge: 'bg-sky-50 dark:bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-500/30',
      };
    case 'draft':
      return {
        label: 'Draft',
        dot: 'bg-amber-500',
        badge: 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
      };
    default:
      return {
        label: 'Not Started',
        dot: 'bg-slate-400',
        badge: 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700',
      };
  }
}

export const SupervisorCommandBar: React.FC<SupervisorCommandBarProps> = ({
  selectedDate,
  onDateChange,
  dayRule,
  mealPolicy,
  supervisors,
  loadingSupervisors,
  selectedSupervisorId,
  onSelectSupervisor,
  sheetStatuses,
  dayStatus,
  activeTabStatus,
  saveState,
  saveError,
  lastSavedTime,
  onRetrySave,
  onRefresh,
  isRefreshing,
  quickRosterControl,
}) => {
  const isToday = selectedDate === getTodayLocalDateString();

  const shiftDate = (days: number) => {
    const dt = parseLocalDate(selectedDate);
    dt.setDate(dt.getDate() + days);
    onDateChange(formatLocalDateString(dt));
  };

  const lunchSummary =
    mealPolicy?.lunchBreakEnabled === false
      ? 'No lunch deduction'
      : `Lunch ${mealPolicy?.lunchStartTime || '12:00'}–${mealPolicy?.lunchEndTime || '13:00'}`;

  const resolvedActiveStatus = selectedSupervisorId
    ? activeTabStatus === 'approved' || activeTabStatus === 'submitted'
      ? activeTabStatus
      : resolveSheetDisplayStatus(sheetStatuses[selectedSupervisorId]) || dayStatus.status
    : undefined;
  const activeSupStatusMeta = getStatusPillMeta(resolvedActiveStatus);

  return (
    <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-xs p-3.5 sm:p-4 space-y-3">
      {/* Row 1: Date Stepper, Day Type Rule, View Toggle & Sync Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Date Stepper */}
          <div className="flex items-center gap-1 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              aria-label="Previous day"
              title="Previous day"
              className="p-1.5 rounded-lg text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-white dark:hover:bg-obsidian-800 transition-colors cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>

            <div className="flex items-center gap-1.5 px-2">
              <Calendar size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
              <input
                type="date"
                aria-label="Select work date"
                value={selectedDate}
                onChange={(e) => e.target.value && onDateChange(e.target.value)}
                className="text-xs font-bold font-mono text-slate-800 dark:text-zinc-100 bg-transparent focus:outline-none cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => shiftDate(1)}
              aria-label="Next day"
              title="Next day"
              className="p-1.5 rounded-lg text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-white dark:hover:bg-obsidian-800 transition-colors cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>

            {!isToday && (
              <button
                type="button"
                onClick={() => onDateChange(getTodayLocalDateString())}
                className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer"
              >
                Today
              </button>
            )}
          </div>

          {/* Live Day Type & Meal Deduction Badge */}
          <div
            className={[
              'inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold border',
              dayRule.isAllOvertime
                ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-500/30'
                : dayRule.isSaturday
                ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-900 dark:text-blue-200 border-blue-200 dark:border-blue-500/30'
                : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-500/30',
            ].join(' ')}
            title={`OT Cap: ${dayRule.standardHoursCap}h · ${lunchSummary}`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                dayRule.isAllOvertime
                  ? 'bg-amber-500'
                  : dayRule.isSaturday
                  ? 'bg-blue-500'
                  : 'bg-emerald-500'
              }`}
            />
            <span>{dayRule.name}</span>
            <span className="text-[11px] font-normal opacity-80">
              ({dayRule.isAllOvertime ? '100% OT' : `${dayRule.standardHoursCap}h cap`} · {lunchSummary})
            </span>
          </div>
        </div>

        {/* Right Controls: Quick Roster, Save State & Refresh */}
        <div className="flex items-center gap-2 flex-wrap">
          {quickRosterControl}
          {selectedSupervisorId && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300">
              {saveState === 'saving' ? (
                <>
                  <Loader2 size={12} className="animate-spin text-blue-600 dark:text-blue-400" />
                  <span className="text-blue-700 dark:text-blue-400">Saving…</span>
                </>
              ) : saveState === 'pending' ? (
                <>
                  <Clock size={12} className="text-amber-600 dark:text-amber-400" />
                  <span className="text-amber-700 dark:text-amber-400">Unsaved edits…</span>
                </>
              ) : saveState === 'error' ? (
                <>
                  <AlertCircle size={12} className="text-red-600 dark:text-red-400" />
                  <span
                    className="text-red-700 dark:text-red-400"
                    title={saveError || 'Auto-save failed'}
                  >
                    Sync error
                  </span>
                </>
              ) : saveState === 'saved' ? (
                <>
                  <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Saved{lastSavedTime ? ` ${lastSavedTime}` : ''}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={12} className="text-slate-400 dark:text-zinc-400" />
                  <span>Ready</span>
                </>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={!selectedSupervisorId || isRefreshing}
            title="Refresh records from server"
            className="p-2 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 text-slate-600 dark:text-zinc-300 hover:text-blue-600 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin text-blue-600 dark:text-blue-400' : ''} />
          </button>
        </div>
      </div>

      {/* Row 2: Supervisor Dropdown + Quick Switch Chips */}
      <div className="pt-2.5 border-t border-slate-100 dark:border-obsidian-700 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex items-center gap-2 min-w-[260px] lg:max-w-sm">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-200 shrink-0">
            <UserCheck size={15} className="text-blue-600 dark:text-blue-400" />
            <span>Supervisor:</span>
          </div>
          <select
            aria-label="Select Supervisor"
            value={selectedSupervisorId}
            disabled={loadingSupervisors || supervisors.length === 0}
            onChange={(e) => onSelectSupervisor(e.target.value)}
            className="flex-1 min-w-0 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 hover:bg-white dark:hover:bg-obsidian-800 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
          >
            {loadingSupervisors ? (
              <option value="">Loading supervisors…</option>
            ) : supervisors.length === 0 ? (
              <option value="">No active supervisors configured</option>
            ) : (
              <>
                <option value="">Choose a supervisor…</option>
                {supervisors.map((sup) => {
                  const st = resolveSheetDisplayStatus(sheetStatuses[sup.id]);
                  const tag =
                    st === 'approved'
                      ? '✓ Approved'
                      : st === 'submitted'
                      ? '🔒 Submitted'
                      : st === 'partial'
                      ? '◐ Partial Submit'
                      : st === 'draft'
                      ? '✎ Draft'
                      : '○ Not Started';
                  return (
                    <option key={sup.id} value={sup.id}>
                      {sup.fullName} (@{sup.username}) — {tag}
                    </option>
                  );
                })}
              </>
            )}
          </select>

          {selectedSupervisorId && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 ${activeSupStatusMeta.badge}`}
            >
              {resolvedActiveStatus === 'approved' ? (
                <ShieldCheck size={12} />
              ) : resolvedActiveStatus === 'submitted' ? (
                <Lock size={12} />
              ) : (
                <span className={`w-1.5 h-1.5 rounded-full ${activeSupStatusMeta.dot}`} />
              )}
              <span>{activeSupStatusMeta.label}</span>
            </span>
          )}
        </div>

        {/* Quick 1-Click Supervisor Pills */}
        {supervisors.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-1 scrollbar-none">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-400 shrink-0 mr-1">
              Quick Switch:
            </span>
            {supervisors.map((sup) => {
              const st = resolveSheetDisplayStatus(sheetStatuses[sup.id]);
              const meta = getStatusPillMeta(st);
              const isSelected = sup.id === selectedSupervisorId;
              return (
                <button
                  key={sup.id}
                  type="button"
                  onClick={() => onSelectSupervisor(sup.id)}
                  className={[
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap transition-all shrink-0 cursor-pointer',
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                      : 'bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-obsidian-700 hover:border-blue-300 hover:bg-blue-50/40 dark:hover:bg-blue-500/15',
                  ].join(' ')}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                  <span>{sup.fullName}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Auto-save Sync Error Details Banner */}
      {selectedSupervisorId && saveState === 'error' && saveError && (
        <div className="mt-1 px-3 py-2 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-3 text-xs text-red-800 dark:text-red-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle size={14} className="text-red-600 dark:text-red-400 shrink-0" />
            <span className="font-semibold shrink-0">Auto-save failed:</span>
            <span className="truncate sm:whitespace-normal">{saveError}</span>
          </div>
          {onRetrySave && (
            <button
              type="button"
              onClick={onRetrySave}
              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
            >
              Retry Sync
            </button>
          )}
        </div>
      )}
    </div>
  );
};
