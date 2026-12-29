/**
 * AdminLaborGrid.tsx
 *
 * High-speed desktop spreadsheet grid for Labor time entry.
 * Features:
 *  - Sticky header & worker identity column
 *  - Keyboard vertical traversal (Enter / Ctrl+Arrow / Alt+Arrow) + Tab across cells
 *  - Ctrl+D or 1-click "Copy ↑" to copy row values from the previous visible worker
 *  - Live meal break & calendar day-type OT preview matching backend rules 1:1
 *  - Inline Activity Code combobox + Subcontractor back-charge pill + 1-click Fill Remainder
 *  - Real-time ZIDLE preview & cross-supervisor claim conflict badges
 */
import React, { useState, useMemo } from 'react';
import {
  Search,
  X,
  Plus,
  Copy,
  UserX,
  Trash2,
  CheckCircle2,
  PauseCircle,
  AlertTriangle,
  Building2,
  Users,
  Undo2,
} from 'lucide-react';
import { TimeInput24 } from '../../../components/TimeInput24';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { InlineCombobox, type ComboboxOption } from './InlineCombobox';
import type {
  ActivityCodeItem,
  ActivitySplit,
  LaborerEntry,
} from '../../supervisor/services/supervisorStorageService';
import type { SubcontractorOption } from '../hooks/useAdminTimeEntryWorkspace';
import {
  formatClockMinutes,
  formatHourWithClockText,
  getTimeInputHint,
  hhmmToMinutes,
  minutesToHhmm,
  sumHhmm,
  doShiftsOverlap,
  type AlreadyDeductedMeals,
  type SiteMealPolicyConfig,
} from '../../supervisor/utils/timeUtils';
import {
  calculateLiveShift,
  computeDailyLivePayroll,
  focusGridCell,
  getGridRowClasses,
  getQuickTimePresets,
  handleGridCellVerticalKeyDown,
  isExternalPartnerName,
  type ResolvedDayTypeRule,
} from '../utils/shiftCalculator';

interface AdminLaborGridProps {
  laborers: LaborerEntry[];
  unsavedIds?: Set<string>;
  onChangeLaborers: (updated: LaborerEntry[]) => void;
  onRemoveLaborer: (laborerId: string) => void;
  onOpenPoolModal: () => void;
  activityOptions: ActivityCodeItem[];
  subcontractors: SubcontractorOption[];
  dayRule: ResolvedDayTypeRule;
  mealPolicy?: SiteMealPolicyConfig;
  isDayLocked: boolean;
}

const TABLE_ID = 'admin-labor-grid';

export const AdminLaborGrid: React.FC<AdminLaborGridProps> = ({
  laborers,
  unsavedIds,
  onChangeLaborers,
  onRemoveLaborer,
  onOpenPoolModal,
  activityOptions,
  subcontractors,
  dayRule,
  mealPolicy,
  isDayLocked,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_in' | 'in_site' | 'done' | 'absent'>('all');
  const [tradeFilter, setTradeFilter] = useState<string>('all');
  const [openBackChargeIds, setOpenBackChargeIds] = useState<Set<string>>(new Set());
  const [pendingDeleteWorker, setPendingDeleteWorker] = useState<LaborerEntry | null>(null);

  const activityComboOptions = useMemo<ComboboxOption[]>(
    () =>
      activityOptions.map((a) => ({
        value: a.code,
        code: a.code,
        label: a.name || a.code,
        sublabel: a.trade ? `Trade: ${a.trade}` : undefined,
      })),
    [activityOptions]
  );

  const subconComboOptions = useMemo<ComboboxOption[]>(
    () =>
      subcontractors.map((s) => ({
        value: s.id,
        code: s.code,
        label: s.name,
      })),
    [subcontractors]
  );

  const tradeGroups = useMemo(() => {
    const counts: Record<string, number> = {};
    laborers.forEach((l) => {
      const t = l.tradeGroup || 'General labour';
      counts[t] = (counts[t] || 0) + 1;
    });
    return Object.keys(counts)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ name, count: counts[name] }));
  }, [laborers]);

  const counts = useMemo(() => {
    let done = 0;
    let inSite = 0;
    let pendingIn = 0;
    let absent = 0;
    laborers.forEach((l) => {
      if (l.isAbsent) absent++;
      else if (l.inTime && l.outTime) done++;
      else if (l.inTime && !l.outTime) inSite++;
      else pendingIn++;
    });
    return { done, inSite, pendingIn, absent };
  }, [laborers]);

  const filteredLaborers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return laborers
      .filter((l) => {
        if (tradeFilter !== 'all' && (l.tradeGroup || 'General labour') !== tradeFilter) {
          return false;
        }
        if (statusFilter === 'absent' && !l.isAbsent) return false;
        if (statusFilter === 'pending_in' && (l.isAbsent || Boolean(l.inTime))) return false;
        if (statusFilter === 'in_site' && (l.isAbsent || !l.inTime || Boolean(l.outTime))) return false;
        if (statusFilter === 'done' && (l.isAbsent || !l.inTime || !l.outTime)) return false;

        if (!q) return true;
        return (
          (l.employeeCode && l.employeeCode.toLowerCase().includes(q)) ||
          l.callingName.toLowerCase().includes(q) ||
          (l.fullName && l.fullName.toLowerCase().includes(q)) ||
          l.tradeGroup.toLowerCase().includes(q) ||
          l.businessPartner.toLowerCase().includes(q) ||
          (l.nic && l.nic.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const c1 = (a.callingName || '').localeCompare(b.callingName || '', undefined, {
          numeric: true,
          sensitivity: 'base',
        });
        if (c1 !== 0) return c1;
        return (a.employeeCode || '').localeCompare(b.employeeCode || '', undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      });
  }, [laborers, search, statusFilter, tradeFilter]);

  const trimActivitiesToShift = (activities: ActivitySplit[], shift: number): ActivitySplit[] => {
    if (shift <= 0) return activities;
    let runningMins = 0;
    const maxMins = hhmmToMinutes(shift);
    return activities
      .map((a) => {
        const actMins = hhmmToMinutes(a.hours);
        if (runningMins + actMins <= maxMins) {
          runningMins += actMins;
          return a;
        }
        const availMins = Math.max(0, maxMins - runningMins);
        runningMins += availMins;
        return { ...a, hours: minutesToHhmm(availMins) };
      })
      .filter((a) => a.hours > 0 || a.activityCode === '');
  };

  const getWorkerOtherShifts = (w: LaborerEntry) => {
    if (w.claimedShifts && w.claimedShifts.length > 0) return w.claimedShifts;
    if (w.claimedBySupervisor && !w.claimedByMe) {
      return [{
        supervisorId: w.claimedSupervisorId || '',
        supervisorName: w.claimedBySupervisor,
        inTime: w.claimedInTime,
        outTime: w.claimedOutTime,
        hours: Number(w.claimedHours || 0),
      }];
    }
    return [];
  };

  const getWorkerAlreadyDeducted = (w: LaborerEntry): AlreadyDeductedMeals => ({
    lunch: Boolean(w.otherShiftLunchDeducted),
    dinner: Boolean(w.otherShiftDinnerDeducted),
  });

  const updateWorkerTime = (
    workerId: string,
    inTime: string,
    outTime: string,
    additionalHours?: number
  ) => {
    const safeOutTime = inTime ? outTime : '';
    const updated = laborers.map((l) => {
      if (l.id !== workerId) return l;
      const addVal = additionalHours !== undefined ? Math.max(0, additionalHours) : l.additionalHours || 0;
      const isExt = isExternalPartnerName(l.businessPartner);
      const calc = calculateLiveShift(
        inTime,
        safeOutTime,
        dayRule,
        mealPolicy,
        addVal,
        isExt,
        getWorkerAlreadyDeducted(l)
      );
      const activities =
        !inTime && !safeOutTime && addVal === 0
          ? l.activities.map((a) => ({ ...a, hours: 0 }))
          : trimActivitiesToShift(l.activities, calc.shiftHours);

      return {
        ...l,
        inTime,
        outTime: safeOutTime,
        additionalHours: addVal,
        shiftHours: calc.shiftHours,
        otHours: calc.otHours,
        breakHours: calc.breakHours,
        isLunchDeducted: calc.isLunchDeducted,
        isDinnerDeducted: calc.isDinnerDeducted,
        activities,
        isAbsent: inTime ? false : l.isAbsent,
        status: (inTime && safeOutTime ? 'done' : 'draft') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeLaborers(updated);
  };

  const toggleAbsent = (workerId: string) => {
    const updated = laborers.map((l) => {
      if (l.id !== workerId) return l;
      const nextAbsent = !l.isAbsent;
      return {
        ...l,
        isAbsent: nextAbsent,
        inTime: nextAbsent ? '' : l.inTime,
        outTime: nextAbsent ? '' : l.outTime,
        shiftHours: nextAbsent ? 0 : l.shiftHours,
        otHours: nextAbsent ? 0 : l.otHours,
        breakHours: nextAbsent ? 0 : l.breakHours,
        activities: nextAbsent
          ? []
          : l.activities.length > 0
          ? l.activities
          : [
              {
                id: `split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                activityCode: '',
                hours: 0,
              },
            ],
        status: (nextAbsent ? 'draft' : l.inTime && l.outTime ? 'done' : 'pending') as
          | 'draft'
          | 'pending'
          | 'done',
      };
    });
    onChangeLaborers(updated);
  };

  const addActivityRow = (workerId: string) => {
    const updated = laborers.map((l) => {
      if (l.id !== workerId) return l;
      const newSplit: ActivitySplit = {
        id: `split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        activityCode: '',
        hours: 0,
      };
      return {
        ...l,
        activities: [...l.activities, newSplit],
        status: (!l.isAbsent && l.inTime && l.outTime ? 'done' : 'draft') as
          | 'draft'
          | 'pending'
          | 'done',
      };
    });
    onChangeLaborers(updated);
  };

  const updateActivityRow = (
    workerId: string,
    splitId: string,
    patch: Partial<ActivitySplit>
  ) => {
    const updated = laborers.map((l) => {
      if (l.id !== workerId) return l;
      const autoStatus = (!l.isAbsent && l.inTime && l.outTime ? 'done' : 'draft') as
        | 'draft'
        | 'pending'
        | 'done';
      const nextActs = l.activities.map((a) => {
        if (a.id !== splitId) return a;
        if (patch.chargedBusinessPartnerId !== undefined) {
          const bpId = patch.chargedBusinessPartnerId || null;
          const bpName = bpId
            ? subcontractors.find((s) => s.id === bpId)?.name || null
            : null;
          return { ...a, ...patch, chargedBusinessPartnerId: bpId, chargedBusinessPartnerName: bpName };
        }
        if (patch.hours !== undefined) {
          const safe = Number.isFinite(patch.hours) ? Math.max(0, patch.hours) : 0;
          return { ...a, ...patch, hours: safe };
        }
        return { ...a, ...patch };
      });
      return { ...l, activities: nextActs, status: autoStatus };
    });
    onChangeLaborers(updated);
  };

  const removeActivityRow = (workerId: string, splitId: string) => {
    const updated = laborers.map((l) => {
      if (l.id !== workerId) return l;
      return {
        ...l,
        activities: l.activities.filter((a) => a.id !== splitId),
        status: (!l.isAbsent && l.inTime && l.outTime ? 'done' : 'draft') as
          | 'draft'
          | 'pending'
          | 'done',
      };
    });
    onChangeLaborers(updated);
  };

  // Copy full shift & activities from previous visible row (Excel Ctrl+D / Copy Above)
  const copyFromPreviousRow = (rowIndex: number) => {
    if (isDayLocked || rowIndex <= 0) return;
    const prev = filteredLaborers[rowIndex - 1];
    const curr = filteredLaborers[rowIndex];
    if (!prev || !curr || prev.isAbsent) return;

    const isExt = isExternalPartnerName(curr.businessPartner);
    const calc = calculateLiveShift(
      prev.inTime,
      prev.outTime,
      dayRule,
      mealPolicy,
      prev.additionalHours || 0,
      isExt,
      getWorkerAlreadyDeducted(curr)
    );
    const clonedSplits: ActivitySplit[] = prev.activities.map((a, idx) => ({
      id: `split-${Date.now()}-${curr.id}-${idx}`,
      activityCode: a.activityCode,
      hours: a.hours,
      chargedBusinessPartnerId: a.chargedBusinessPartnerId || null,
      chargedBusinessPartnerName: a.chargedBusinessPartnerName || null,
    }));

    const updated = laborers.map((l) => {
      if (l.id !== curr.id) return l;
      return {
        ...l,
        inTime: prev.inTime,
        outTime: prev.outTime,
        additionalHours: prev.additionalHours || 0,
        shiftHours: calc.shiftHours,
        otHours: calc.otHours,
        breakHours: calc.breakHours,
        isLunchDeducted: calc.isLunchDeducted,
        isDinnerDeducted: calc.isDinnerDeducted,
        activities: trimActivitiesToShift(clonedSplits, calc.shiftHours),
        isAbsent: false,
        status: (prev.inTime && prev.outTime ? 'done' : 'draft') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeLaborers(updated);
  };

  const handleCtrlD = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    colKey: 'in' | 'out' | 'add'
  ) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (rowIndex > 0 && !isDayLocked && !filteredLaborers[rowIndex]?.isAbsent) {
        copyFromPreviousRow(rowIndex);
      }
      return;
    }
    handleGridCellVerticalKeyDown(e, TABLE_ID, rowIndex, colKey, filteredLaborers.length);
  };

  const requestRemoveWorker = (worker: LaborerEntry) => {
    const hasData = Boolean(
      worker.inTime ||
        worker.outTime ||
        (worker.activities &&
          worker.activities.some((a) => Boolean(a.activityCode || a.hours > 0)))
    );
    if (hasData) {
      setPendingDeleteWorker(worker);
    } else {
      onRemoveLaborer(worker.id);
    }
  };

  return (
    <div className="space-y-3">
      {/* Filter & Search Toolbar */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 p-3 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, trade, NIC…"
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 focus:bg-white text-xs text-slate-800 dark:text-zinc-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 hover:text-slate-600 dark:hover:text-zinc-300 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Status Filter Chips */}
          <div className="flex items-center gap-1 flex-wrap text-xs">
            {[
              { key: 'all' as const, label: `All (${laborers.length})`, active: 'bg-slate-900 text-white border-slate-900' },
              { key: 'pending_in' as const, label: `Pending (${counts.pendingIn})`, active: 'bg-amber-600 text-white border-amber-600' },
              { key: 'in_site' as const, label: `In-Site (${counts.inSite})`, active: 'bg-emerald-600 text-white border-emerald-600' },
              { key: 'done' as const, label: `Done (${counts.done})`, active: 'bg-blue-600 text-white border-blue-600' },
              ...(counts.absent > 0
                ? [{ key: 'absent' as const, label: `Absent (${counts.absent})`, active: 'bg-rose-600 text-white border-rose-600' }]
                : []),
            ].map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setStatusFilter(chip.key)}
                className={[
                  'px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer',
                  statusFilter === chip.key
                    ? chip.active
                    : 'bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700 hover:bg-slate-100 dark:hover:bg-obsidian-800',
                ].join(' ')}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {tradeGroups.length > 1 && (
            <select
              aria-label="Filter by trade group"
              value={tradeFilter}
              onChange={(e) => setTradeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              <option value="all">All Trades ({laborers.length})</option>
              {tradeGroups.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name} ({t.count})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {!isDayLocked && (
            <>
              

              <button
                type="button"
                onClick={onOpenPoolModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Add Labor</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Spreadsheet Table */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden">
        {filteredLaborers.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <Users size={32} className="mx-auto text-slate-300 dark:text-zinc-600" />
            <p className="text-sm font-semibold text-slate-700 dark:text-zinc-200">
              {laborers.length === 0 ? 'No laborers in this supervisor sheet' : 'No matching laborers'}
            </p>
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              {laborers.length === 0
                ? 'Use "Load Previous Roster" above or click "+ Add Labor" to pick from the site pool.'
                : 'Clear search or switch status filter chips to see all workers.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto min-h-[180px] max-h-[62vh] overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse min-w-[1020px]">
              <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-obsidian-800/95 backdrop-blur-xs border-b border-slate-200 dark:border-obsidian-700 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
                <tr>
                  <th className="px-2.5 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5 min-w-[220px] sticky left-0 z-30 bg-slate-100/95 dark:bg-obsidian-800/95 border-r border-slate-200 dark:border-obsidian-700">
                    Worker / Trade / Partner
                  </th>
                  <th className="px-2 py-2.5 w-24 text-center">In (24H)</th>
                  <th className="px-2 py-2.5 w-24 text-center">Out (24H)</th>
                  <th className="px-2 py-2.5 w-20 text-center">+Add (h)</th>
                  <th className="px-2.5 py-2.5 w-32 text-center">Shift & OT</th>
                  <th className="px-3 py-2.5 min-w-[340px]">Activity Allocation & Idle</th>
                  {!isDayLocked && <th className="px-2.5 py-2.5 w-28 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-obsidian-700">
                {filteredLaborers.map((worker, rowIdx) => {
                  const isDone = !worker.isAbsent && Boolean(worker.inTime && worker.outTime);
                  const isPartial = !worker.isAbsent && Boolean(worker.inTime && !worker.outTime);
                  const isExternal = isExternalPartnerName(worker.businessPartner);
                  const liveShift =
                    worker.inTime && worker.outTime
                      ? calculateLiveShift(
                          worker.inTime,
                          worker.outTime,
                          dayRule,
                          mealPolicy,
                          worker.additionalHours || 0,
                          isExternal,
                          getWorkerAlreadyDeducted(worker)
                        )
                      : null;
                  const effectiveShift = liveShift ? liveShift.shiftHours : worker.shiftHours || 0;
                  const effectiveOt = liveShift ? liveShift.otHours : worker.otHours || 0;
                  const actSum = sumHhmm(worker.activities.map((a) => a.hours));
                  const remMinutes = Math.max(0, hhmmToMinutes(effectiveShift) - hhmmToMinutes(actSum));
                  const remHours = minutesToHhmm(remMinutes);
                  const overMinutes = Math.max(0, hhmmToMinutes(actSum) - hhmmToMinutes(effectiveShift));
                  const isOver = overMinutes > 0 && effectiveShift > 0;
                  const otherShifts = getWorkerOtherShifts(worker);
                  const otherShiftHrs = Number(
                    worker.otherShiftHours ??
                    otherShifts.reduce((s, c) => s + (Number(c.hours) || 0), 0)
                  );
                  const overlappingClaims =
                    worker.inTime && worker.outTime
                      ? otherShifts.filter((c) =>
                          doShiftsOverlap(worker.inTime, worker.outTime, c.inTime, c.outTime)
                        )
                      : [];
                  const hasConflict = overlappingClaims.length > 0;
                  const isRowLocked = isDayLocked;
                  const combinedShift = Math.round((effectiveShift + otherShiftHrs) * 100) / 100;
                  const dayCombinedPayroll =
                    otherShiftHrs > 0 && effectiveShift > 0
                      ? computeDailyLivePayroll(combinedShift, dayRule, isExternal)
                      : null;

                  const isUnsaved = Boolean(unsavedIds?.has(worker.id));
                  const rowStatus = hasConflict
                    ? 'conflict'
                    : isUnsaved
                    ? 'unsaved'
                    : worker.isAbsent
                    ? 'absent'
                    : isDone
                    ? 'done'
                    : isPartial
                    ? 'partial'
                    : 'default';
                  const { rowClass, stickyCellClass, indicatorCellClass } = getGridRowClasses(
                    rowStatus,
                    rowIdx
                  );
                  const rowStatusTitle =
                    rowStatus === 'conflict'
                      ? 'Time conflict with another supervisor'
                      : rowStatus === 'unsaved'
                      ? 'Not saved yet'
                      : rowStatus === 'done'
                      ? 'Saved'
                      : rowStatus === 'absent'
                      ? 'Saved as absent'
                      : rowStatus === 'partial'
                      ? 'Partial time saved'
                      : undefined;

                  return (
                    <tr
                      key={worker.id}
                      className={rowClass}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
                          e.preventDefault();
                          if (rowIdx > 0 && !isRowLocked && !worker.isAbsent) {
                            copyFromPreviousRow(rowIdx);
                          }
                        } else if (e.altKey && e.key === 'Delete' && !isDayLocked) {
                          e.preventDefault();
                          requestRemoveWorker(worker);
                        }
                      }}
                    >
                      {/* # */}
                      <td
                        title={rowStatusTitle}
                        className={`px-2.5 py-2 text-center font-mono text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums ${indicatorCellClass}`}
                      >
                        {rowIdx + 1}
                      </td>

                      {/* Sticky Worker Column */}
                      <td className={stickyCellClass}>
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-slate-900 dark:text-zinc-50 truncate max-w-[155px]">
                                {worker.callingName || worker.fullName}
                              </span>
                              {isDone && (
                                <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 flex-wrap">
                              <span className="font-mono font-semibold text-slate-700 dark:text-zinc-200">
                                {worker.employeeCode}
                              </span>
                              <span>·</span>
                              <span className="truncate">{worker.tradeGroup}</span>
                              {isExternal && (
                                <span className="px-1.5 py-0.2 rounded bg-purple-50 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-200 dark:border-purple-500/30 text-[9px] font-semibold">
                                  {worker.businessPartner}
                                </span>
                              )}
                            </div>
                            {hasConflict ? (
                              <div className="mt-1 inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/10 border border-red-300 dark:border-red-500/40 text-[10px] font-semibold text-red-800 dark:text-red-300 flex-wrap">
                                <AlertTriangle size={10} className="text-red-600 dark:text-red-400 shrink-0" />
                                <span>
                                  Time overlaps{' '}
                                  {overlappingClaims
                                    .map((c) => `${c.supervisorName} (${c.inTime || '--'}–${c.outTime || '--'})`)
                                    .join(', ')}
                                </span>
                                {!isDayLocked && (
                                  <button
                                    type="button"
                                    onClick={() => onRemoveLaborer(worker.id)}
                                    className="px-1 py-0.2 rounded bg-red-600 hover:bg-red-700 text-white text-[9px] font-bold cursor-pointer"
                                    title="Remove conflicted worker from this sheet"
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                            ) : otherShifts.length > 0 ? (
                              <div className="mt-1 inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 text-[10px] font-semibold text-amber-800 dark:text-amber-300 flex-wrap">
                                <Users size={10} className="text-amber-600 dark:text-amber-400 shrink-0" />
                                <span>
                                  Other shift:{' '}
                                  {otherShifts
                                    .map((c) => `${c.supervisorName} (${c.inTime || '--'}–${c.outTime || '--'})`)
                                    .join(', ')}
                                </span>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      {worker.isAbsent ? (
                        <td colSpan={5} className="px-3 py-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 text-[11px] font-bold">
                              <UserX size={12} />
                              Marked Absent (0.00h)
                            </span>
                            {!isRowLocked && (
                              <button
                                type="button"
                                onClick={() => toggleAbsent(worker.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 px-2 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 cursor-pointer"
                              >
                                <Undo2 size={12} />
                                <span>Undo Absent</span>
                              </button>
                            )}
                          </div>
                        </td>
                      ) : (
                        <>
                          {/* In Time */}
                          <td className="px-1.5 py-1.5 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <TimeInput24
                                disabled={isRowLocked}
                                value={worker.inTime || ''}
                                onChange={(val) => updateWorkerTime(worker.id, val, worker.outTime || '')}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:in`}
                                onKeyDown={(e) => handleCtrlD(e, rowIdx, 'in')}
                                aria-label={`In time for ${worker.callingName}`}
                                className="w-20 px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50 disabled:bg-slate-100/80 dark:disabled:bg-obsidian-850 disabled:text-slate-700 dark:disabled:text-zinc-300"
                              />
                              {!worker.inTime && !worker.outTime && !isRowLocked && (
                                <div className="flex items-center gap-1">
                                  {getQuickTimePresets(worker.usualTimePairs).map((preset, idx) => (
                                    <button
                                      key={`${preset.inTime}-${preset.outTime}`}
                                      type="button"
                                      data-grid-cell={`${TABLE_ID}:${rowIdx}:in-preset-${idx}`}
                                      onClick={() => {
                                        updateWorkerTime(worker.id, preset.inTime, preset.outTime);
                                        focusGridCell(TABLE_ID, rowIdx, 'add');
                                      }}
                                      className={
                                        idx === 0
                                          ? 'px-1 py-0 rounded bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-400 text-[9px] leading-4 font-bold border border-blue-200 dark:border-blue-500/30 cursor-pointer'
                                          : 'px-1 py-0 rounded bg-slate-100 dark:bg-obsidian-800 hover:bg-slate-200 dark:hover:bg-obsidian-700 text-slate-700 dark:text-zinc-200 text-[9px] leading-4 font-bold border border-slate-200 dark:border-obsidian-700 cursor-pointer'
                                      }
                                      title={
                                        preset.isUsual && preset.count
                                          ? `Usual shift: ${preset.inTime} - ${preset.outTime} (${preset.count}×)`
                                          : `Quick fill ${preset.inTime} - ${preset.outTime}`
                                      }
                                    >
                                      {preset.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Out Time */}
                          <td className="px-1.5 py-1.5 text-center">
                            <TimeInput24
                              disabled={isRowLocked || !worker.inTime}
                              value={worker.outTime || ''}
                              onChange={(val) => updateWorkerTime(worker.id, worker.inTime || '', val)}
                              data-grid-cell={`${TABLE_ID}:${rowIdx}:out`}
                              onKeyDown={(e) => handleCtrlD(e, rowIdx, 'out')}
                              title={!worker.inTime ? 'Enter In time first' : undefined}
                              aria-label={`Out time for ${worker.callingName}`}
                              className="w-20 px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50 disabled:bg-slate-100/80 dark:disabled:bg-obsidian-850 disabled:text-slate-700 dark:disabled:text-zinc-300"
                            />
                          </td>

                          {/* +Add Hours */}
                          <td className="px-1.5 py-1.5 text-center">
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="24"
                              disabled={isRowLocked}
                              data-grid-cell={`${TABLE_ID}:${rowIdx}:add`}
                              value={worker.additionalHours ?? ''}
                              onChange={(e) =>
                                updateWorkerTime(
                                  worker.id,
                                  worker.inTime || '',
                                  worker.outTime || '',
                                  parseFloat(e.target.value) || 0
                                )
                              }
                              onKeyDown={(e) => handleCtrlD(e, rowIdx, 'add')}
                              placeholder="0"
                              aria-label={`Additional hours for ${worker.callingName}`}
                              className="w-16 px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-xs font-mono font-bold text-center text-amber-900 dark:text-amber-200 disabled:bg-slate-100/80 dark:disabled:bg-obsidian-850 disabled:text-slate-700 dark:disabled:text-zinc-300"
                            />
                          </td>

                          {/* Computed Shift / OT */}
                          <td className="px-2 py-2 text-center">
                            {worker.inTime && worker.outTime ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span
                                  className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 font-mono font-bold text-xs tabular-nums"
                                  title={
                                    liveShift
                                      ? `Gross ${liveShift.grossHours}h - Break ${liveShift.breakHours}h + Add ${liveShift.additionalHours}h = ${liveShift.shiftHours}h`
                                      : undefined
                                  }
                                >
                                  {formatHourWithClockText(effectiveShift)}
                                </span>
                                <div className="flex items-center gap-1 text-[10px] font-mono">
                                  {effectiveOt !== 0 && (
                                    <span
                                      className={`font-bold ${
                                        effectiveOt > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                      }`}
                                    >
                                      {effectiveOt > 0 ? `+${effectiveOt}h OT` : `${effectiveOt}h OT`}
                                    </span>
                                  )}
                                  {liveShift?.isLunchDeducted && (
                                    <span className="text-slate-400 dark:text-zinc-400" title="Lunch break deducted">
                                      (-L)
                                    </span>
                                  )}
                                  {liveShift?.isDinnerDeducted && (
                                    <span className="text-slate-400 dark:text-zinc-400" title="Dinner break deducted">
                                      (-D)
                                    </span>
                                  )}
                                </div>
                                {dayCombinedPayroll && (
                                  <span
                                    className="text-[9px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-200 dark:border-amber-500/30 whitespace-nowrap"
                                    title={`Combined day shift across supervisors: ${combinedShift}h -> ${dayCombinedPayroll.regularHours}h Normal, ${dayCombinedPayroll.otHours}h OT`}
                                  >
                                    Day: {combinedShift}h ({dayCombinedPayroll.otHours > 0 ? `+${dayCombinedPayroll.otHours}` : dayCombinedPayroll.otHours}h OT)
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-300 dark:text-zinc-600 font-mono">—</span>
                            )}
                          </td>

                          {/* Activity Allocation */}
                          <td className="px-3 py-1.5">
                            <div className="space-y-1.5">
                              {worker.activities.map((act, splitIdx) => {
                                const hint = getTimeInputHint(act.hours);
                                const isMissingActivityCode = act.hours > 0 && !act.activityCode.trim();
                                const isBackChargeOpen =
                                  Boolean(act.chargedBusinessPartnerId) ||
                                  openBackChargeIds.has(act.id);

                                return (
                                  <div key={act.id} className="space-y-1">
                                    <div className="flex items-center gap-1.5">
                                      <InlineCombobox
                                        compact
                                        codeOnlyTrigger
                                        accentTone={isMissingActivityCode ? 'red' : undefined}
                                        disabled={isRowLocked}
                                        value={act.activityCode}
                                        onChange={(code) =>
                                          updateActivityRow(worker.id, act.id, { activityCode: code })
                                        }
                                        options={activityComboOptions}
                                        placeholder={isMissingActivityCode ? 'Select code *' : 'Select activity…'}
                                        recentStorageKey="maga_recent_activities_v1"
                                        data-grid-cell={`${TABLE_ID}:${rowIdx}:act-code-${splitIdx}`}
                                        onAfterSelect={() =>
                                          focusGridCell(TABLE_ID, rowIdx, `act-hrs-${splitIdx}`)
                                        }
                                        aria-label={`Activity code for ${worker.callingName}`}
                                      />

                                      <div className="relative flex items-center gap-1 shrink-0">
                                        <input
                                          type="number"
                                          step="0.5"
                                          min="0"
                                          max={effectiveShift || 24}
                                          disabled={isRowLocked}
                                          data-grid-cell={`${TABLE_ID}:${rowIdx}:act-hrs-${splitIdx}`}
                                          value={act.hours}
                                          onChange={(e) =>
                                            updateActivityRow(worker.id, act.id, {
                                              hours: parseFloat(e.target.value) || 0,
                                            })
                                          }
                                          onKeyDown={(e) =>
                                            handleGridCellVerticalKeyDown(
                                              e,
                                              TABLE_ID,
                                              rowIdx,
                                              `act-hrs-${splitIdx}`,
                                              filteredLaborers.length
                                            )
                                          }
                                          className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 focus:bg-white text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-blue-600"
                                          title={hint || `Clock: ${formatClockMinutes(act.hours)}`}
                                        />
                                        {hint && (
                                          <span
                                            className="text-[10px] text-amber-600 dark:text-amber-400 font-bold"
                                            title={hint}
                                          >
                                            ⚠
                                          </span>
                                        )}
                                        {!isRowLocked && remHours > 0 && act.hours === 0 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateActivityRow(worker.id, act.id, { hours: remHours })
                                            }
                                            className="px-1.5 py-1 rounded-md bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30 text-[10px] font-bold whitespace-nowrap cursor-pointer"
                                            title={`Fill remaining ${remHours}h`}
                                          >
                                            Fill {remHours}h
                                          </button>
                                        )}
                                      </div>

                                      {/* Back-Charge Toggle */}
                                      {!isRowLocked && subcontractors.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setOpenBackChargeIds((prev) => {
                                              const next = new Set(prev);
                                              if (next.has(act.id)) next.delete(act.id);
                                              else next.add(act.id);
                                              return next;
                                            })
                                          }
                                          title="Subcontractor Back-Charge (Red-Pen)"
                                          className={[
                                            'px-1.5 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer shrink-0',
                                            act.chargedBusinessPartnerId
                                              ? 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40'
                                              : 'bg-white dark:bg-obsidian-900 text-slate-500 dark:text-zinc-400 border-slate-200 dark:border-obsidian-700 hover:bg-slate-50 dark:hover:bg-obsidian-800/70',
                                          ].join(' ')}
                                        >
                                          <Building2 size={12} />
                                        </button>
                                      )}

                                      {!isRowLocked && (
                                        <button
                                          type="button"
                                          onClick={() => removeActivityRow(worker.id, act.id)}
                                          title="Remove split"
                                          className="p-1 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer shrink-0"
                                        >
                                          <X size={13} />
                                        </button>
                                      )}
                                    </div>

                                    {isBackChargeOpen && (
                                      <div className="flex items-center gap-1.5 pl-2 border-l-2 border-red-300 dark:border-red-500/40">
                                        <span className="text-[10px] font-bold text-red-700 dark:text-red-400 shrink-0">
                                          Charge BP:
                                        </span>
                                        <InlineCombobox
                                          compact
                                          accentTone="red"
                                          disabled={isRowLocked}
                                          value={act.chargedBusinessPartnerId || ''}
                                          onChange={(bpId) =>
                                            updateActivityRow(worker.id, act.id, {
                                              chargedBusinessPartnerId: bpId || null,
                                            })
                                          }
                                          options={subconComboOptions}
                                          placeholder="Select subcontractor to back-charge…"
                                        />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}

                              {/* Bottom Activity Summary & + Add Task */}
                              <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {effectiveShift > 0 && remMinutes > 0 && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                                      <PauseCircle size={11} className="text-amber-600 dark:text-amber-400" />
                                      <span>ZIDLE: {formatHourWithClockText(remHours)}</span>
                                    </span>
                                  )}
                                  {effectiveShift > 0 && remMinutes === 0 && !isOver && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold">
                                      <CheckCircle2 size={11} />
                                      <span>100% Active</span>
                                    </span>
                                  )}
                                  {isOver && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-[10px] font-bold">
                                      <AlertTriangle size={11} />
                                      <span>+{minutesToHhmm(overMinutes)}h Over Shift</span>
                                    </span>
                                  )}
                                </div>

                                {!isRowLocked && (
                                  <button
                                    type="button"
                                    onClick={() => addActivityRow(worker.id)}
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 hover:bg-blue-50 dark:hover:bg-blue-500/15 px-2 py-0.5 rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Plus size={12} />
                                    <span>{worker.activities.length === 0 ? 'Add Activity' : 'Split'}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>
                        </>
                      )}

                      {/* Actions */}
                      {!isDayLocked && (
                        <td className="px-2 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            {rowIdx > 0 && !worker.isAbsent && !isRowLocked && (
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => copyFromPreviousRow(rowIdx)}
                                title="Copy shift & activities from row above"
                                className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/15 transition-colors cursor-pointer"
                              >
                                <Copy size={13} />
                              </button>
                            )}
                            {!worker.isAbsent && !isRowLocked && (
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => toggleAbsent(worker.id)}
                                title="Mark Absent"
                                className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors cursor-pointer"
                              >
                                <UserX size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => requestRemoveWorker(worker)}
                              title="Remove from today's sheet (Alt+Delete)"
                              className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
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

      <ConfirmDialog
        open={Boolean(pendingDeleteWorker)}
        title="Remove Laborer from Daily Sheet"
        description={`Are you sure you want to remove ${
          pendingDeleteWorker?.callingName || pendingDeleteWorker?.employeeCode || 'this worker'
        } and clear their entered times for this date?`}
        confirmLabel="Remove Worker"
        confirmVariant="danger"
        onConfirm={() => {
          if (pendingDeleteWorker) {
            onRemoveLaborer(pendingDeleteWorker.id);
          }
          setPendingDeleteWorker(null);
        }}
        onClose={() => setPendingDeleteWorker(null)}
      />
    </div>
  );
};
