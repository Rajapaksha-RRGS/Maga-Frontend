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
  Lock,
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
  type SiteMealPolicyConfig,
} from '../../supervisor/utils/timeUtils';
import {
  calculateLiveShift,
  focusGridCell,
  handleGridCellVerticalKeyDown,
  isExternalPartnerName,
  type ResolvedDayTypeRule,
} from '../utils/shiftCalculator';

interface AdminLaborGridProps {
  laborers: LaborerEntry[];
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

  const updateWorkerTime = (
    workerId: string,
    inTime: string,
    outTime: string,
    additionalHours?: number
  ) => {
    const updated = laborers.map((l) => {
      if (l.id !== workerId) return l;
      const addVal = additionalHours !== undefined ? Math.max(0, additionalHours) : l.additionalHours || 0;
      const isExt = isExternalPartnerName(l.businessPartner);
      const calc = calculateLiveShift(inTime, outTime, dayRule, mealPolicy, addVal, isExt);
      const activities = trimActivitiesToShift(l.activities, calc.shiftHours);

      return {
        ...l,
        inTime,
        outTime,
        additionalHours: addVal,
        shiftHours: calc.shiftHours,
        otHours: calc.otHours,
        breakHours: calc.breakHours,
        isLunchDeducted: calc.isLunchDeducted,
        isDinnerDeducted: calc.isDinnerDeducted,
        activities,
        isAbsent: inTime ? false : l.isAbsent,
        status: (inTime && outTime ? 'done' : 'draft') as 'draft' | 'pending' | 'done',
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
      isExt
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
      if (rowIndex <= 0 || isDayLocked) return;
      const prev = filteredLaborers[rowIndex - 1];
      const curr = filteredLaborers[rowIndex];
      if (!prev || !curr) return;
      if (colKey === 'in') {
        updateWorkerTime(curr.id, prev.inTime || '', curr.outTime || '');
      } else if (colKey === 'out') {
        updateWorkerTime(curr.id, curr.inTime || '', prev.outTime || '');
      } else if (colKey === 'add') {
        updateWorkerTime(curr.id, curr.inTime || '', curr.outTime || '', prev.additionalHours || 0);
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
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, trade, NIC…"
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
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
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100',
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
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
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
          <span className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-500 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg">
            <span>Enter ↓ Next Row</span>
            <span>·</span>
            <span>Ctrl+D Copy Above</span>
            <span>·</span>
            <span>↑↓ ±15m</span>
          </span>

          {!isDayLocked && (
            <button
              type="button"
              onClick={onOpenPoolModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>Add Labor</span>
            </button>
          )}
        </div>
      </div>

      {/* Spreadsheet Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {filteredLaborers.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <Users size={32} className="mx-auto text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">
              {laborers.length === 0 ? 'No laborers in this supervisor sheet' : 'No matching laborers'}
            </p>
            <p className="text-xs text-slate-400">
              {laborers.length === 0
                ? 'Use "Load Previous Roster" above or click "+ Add Labor" to pick from the site pool.'
                : 'Clear search or switch status filter chips to see all workers.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto min-h-[320px] max-h-[68vh] overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse min-w-[1020px]">
              <thead className="sticky top-0 z-20 bg-slate-100/95 backdrop-blur-xs border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="px-2.5 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5 min-w-[220px] sticky left-0 z-30 bg-slate-100/95 border-r border-slate-200">
                    Worker / Trade / Partner
                  </th>
                  <th className="px-2 py-2.5 w-24 text-center">In (24H)</th>
                  <th className="px-2 py-2.5 w-24 text-center">Out (24H)</th>
                  <th className="px-2 py-2.5 w-20 text-center">+Add (h)</th>
                  <th className="px-2.5 py-2.5 w-32 text-center">Shift & OT</th>
                  <th className="px-3 py-2.5 min-w-[340px]">Activity Allocation & Idle</th>
                  <th className="px-2.5 py-2.5 w-28 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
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
                          isExternal
                        )
                      : null;
                  const effectiveShift = liveShift ? liveShift.shiftHours : worker.shiftHours || 0;
                  const effectiveOt = liveShift ? liveShift.otHours : worker.otHours || 0;
                  const actSum = sumHhmm(worker.activities.map((a) => a.hours));
                  const remMinutes = Math.max(0, hhmmToMinutes(effectiveShift) - hhmmToMinutes(actSum));
                  const remHours = minutesToHhmm(remMinutes);
                  const overMinutes = Math.max(0, hhmmToMinutes(actSum) - hhmmToMinutes(effectiveShift));
                  const isOver = overMinutes > 0 && effectiveShift > 0;
                  const hasConflict = Boolean(worker.claimedBySupervisor && !worker.claimedByMe);

                  const rowStripe = worker.isAbsent
                    ? 'border-l-4 border-l-rose-400 bg-rose-50/25'
                    : hasConflict
                    ? 'border-l-4 border-l-red-500 bg-red-50/20'
                    : isDone
                    ? 'border-l-4 border-l-emerald-500 bg-emerald-50/10'
                    : isPartial
                    ? 'border-l-4 border-l-amber-400 bg-amber-50/15'
                    : 'border-l-4 border-l-transparent bg-white';

                  return (
                    <tr key={worker.id} className={`${rowStripe} hover:bg-blue-50/25 transition-colors align-top`}>
                      {/* # */}
                      <td className="px-2.5 py-2 text-center font-mono text-[11px] text-slate-400 tabular-nums">
                        {rowIdx + 1}
                      </td>

                      {/* Sticky Worker Column */}
                      <td className="px-3 py-2 sticky left-0 z-10 bg-white/95 backdrop-blur-xs border-r border-slate-100">
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-slate-900 truncate max-w-[155px]">
                                {worker.callingName || worker.fullName}
                              </span>
                              {isDone && (
                                <CheckCircle2 size={12} className="text-emerald-600 shrink-0" />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 flex-wrap">
                              <span className="font-mono font-semibold text-slate-700">
                                {worker.employeeCode}
                              </span>
                              <span>·</span>
                              <span className="truncate">{worker.tradeGroup}</span>
                              {isExternal && (
                                <span className="px-1.5 py-0.2 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[9px] font-semibold">
                                  {worker.businessPartner}
                                </span>
                              )}
                            </div>
                            {hasConflict && (
                              <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-[10px] font-semibold text-amber-900">
                                <Lock size={10} className="text-amber-600 shrink-0" />
                                <span>
                                  Claimed by {worker.claimedBySupervisor} ({worker.claimedInTime || '--'}–{worker.claimedOutTime || '--'})
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {worker.isAbsent ? (
                        <td colSpan={5} className="px-3 py-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold">
                              <UserX size={12} />
                              Marked Absent (0.00h)
                            </span>
                            {!isDayLocked && (
                              <button
                                type="button"
                                onClick={() => toggleAbsent(worker.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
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
                                disabled={isDayLocked}
                                value={worker.inTime || ''}
                                onChange={(val) => updateWorkerTime(worker.id, val, worker.outTime || '')}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:in`}
                                onKeyDown={(e) => handleCtrlD(e, rowIdx, 'in')}
                                aria-label={`In time for ${worker.callingName}`}
                                className="w-20 px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-xs font-mono font-bold text-center text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                              />
                              {!worker.inTime && !worker.outTime && !isDayLocked && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => updateWorkerTime(worker.id, '07:00', '17:00')}
                                    className="px-1 py-0 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 text-[9px] leading-4 font-bold border border-blue-200 cursor-pointer"
                                    title="Quick fill 07:00 - 17:00"
                                  >
                                    07–17
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateWorkerTime(worker.id, '08:00', '17:00')}
                                    className="px-1 py-0 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[9px] leading-4 font-bold border border-slate-200 cursor-pointer"
                                    title="Quick fill 08:00 - 17:00"
                                  >
                                    08–17
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Out Time */}
                          <td className="px-1.5 py-1.5 text-center">
                            <TimeInput24
                              disabled={isDayLocked}
                              value={worker.outTime || ''}
                              onChange={(val) => updateWorkerTime(worker.id, worker.inTime || '', val)}
                              data-grid-cell={`${TABLE_ID}:${rowIdx}:out`}
                              onKeyDown={(e) => handleCtrlD(e, rowIdx, 'out')}
                              aria-label={`Out time for ${worker.callingName}`}
                              className="w-20 px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 text-xs font-mono font-bold text-center text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                            />
                          </td>

                          {/* +Add Hours */}
                          <td className="px-1.5 py-1.5 text-center">
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="24"
                              disabled={isDayLocked}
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
                              className="w-16 px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 text-xs font-mono font-bold text-center text-amber-900 disabled:bg-slate-100 disabled:text-slate-500"
                            />
                          </td>

                          {/* Computed Shift / OT */}
                          <td className="px-2 py-2 text-center">
                            {worker.inTime && worker.outTime ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span
                                  className="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-mono font-bold text-xs tabular-nums"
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
                                        effectiveOt > 0 ? 'text-emerald-700' : 'text-rose-600'
                                      }`}
                                    >
                                      {effectiveOt > 0 ? `+${effectiveOt}h OT` : `${effectiveOt}h OT`}
                                    </span>
                                  )}
                                  {liveShift?.isLunchDeducted && (
                                    <span className="text-slate-400" title="Lunch break deducted">
                                      (-L)
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-300 font-mono">—</span>
                            )}
                          </td>

                          {/* Activity Allocation */}
                          <td className="px-3 py-1.5">
                            <div className="space-y-1.5">
                              {worker.activities.map((act, splitIdx) => {
                                const hint = getTimeInputHint(act.hours);
                                const isBackChargeOpen =
                                  Boolean(act.chargedBusinessPartnerId) ||
                                  openBackChargeIds.has(act.id);

                                return (
                                  <div key={act.id} className="space-y-1">
                                    <div className="flex items-center gap-1.5">
                                      <InlineCombobox
                                        compact
                                        codeOnlyTrigger
                                        disabled={isDayLocked}
                                        value={act.activityCode}
                                        onChange={(code) =>
                                          updateActivityRow(worker.id, act.id, { activityCode: code })
                                        }
                                        options={activityComboOptions}
                                        placeholder="Select activity…"
                                        recentStorageKey="maga_recent_activities_v1"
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
                                          disabled={isDayLocked}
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
                                          className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-xs font-mono font-bold text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                                          title={hint || `Clock: ${formatClockMinutes(act.hours)}`}
                                        />
                                        {hint && (
                                          <span
                                            className="text-[10px] text-amber-600 font-bold"
                                            title={hint}
                                          >
                                            ⚠
                                          </span>
                                        )}
                                        {!isDayLocked && remHours > 0 && act.hours === 0 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateActivityRow(worker.id, act.id, { hours: remHours })
                                            }
                                            className="px-1.5 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold whitespace-nowrap cursor-pointer"
                                            title={`Fill remaining ${remHours}h`}
                                          >
                                            Fill {remHours}h
                                          </button>
                                        )}
                                      </div>

                                      {/* Back-Charge Toggle */}
                                      {!isDayLocked && subcontractors.length > 0 && (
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
                                              ? 'bg-red-100 text-red-700 border-red-300'
                                              : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50',
                                          ].join(' ')}
                                        >
                                          <Building2 size={12} />
                                        </button>
                                      )}

                                      {!isDayLocked && (
                                        <button
                                          type="button"
                                          onClick={() => removeActivityRow(worker.id, act.id)}
                                          title="Remove split"
                                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                                        >
                                          <X size={13} />
                                        </button>
                                      )}
                                    </div>

                                    {isBackChargeOpen && (
                                      <div className="flex items-center gap-1.5 pl-2 border-l-2 border-red-300">
                                        <span className="text-[10px] font-bold text-red-700 shrink-0">
                                          Charge BP:
                                        </span>
                                        <InlineCombobox
                                          compact
                                          accentTone="red"
                                          disabled={isDayLocked}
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
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                                      <PauseCircle size={11} className="text-amber-600" />
                                      <span>ZIDLE: {formatHourWithClockText(remHours)}</span>
                                    </span>
                                  )}
                                  {effectiveShift > 0 && remMinutes === 0 && !isOver && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                                      <CheckCircle2 size={11} />
                                      <span>100% Active</span>
                                    </span>
                                  )}
                                  {isOver && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 text-[10px] font-bold">
                                      <AlertTriangle size={11} />
                                      <span>+{minutesToHhmm(overMinutes)}h Over Shift</span>
                                    </span>
                                  )}
                                </div>

                                {!isDayLocked && (
                                  <button
                                    type="button"
                                    onClick={() => addActivityRow(worker.id)}
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 hover:bg-blue-50 px-2 py-0.5 rounded-lg transition-colors cursor-pointer"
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
                      <td className="px-2 py-2 text-right">
                        {!isDayLocked && (
                          <div className="inline-flex items-center gap-1">
                            {rowIdx > 0 && !worker.isAbsent && (
                              <button
                                type="button"
                                onClick={() => copyFromPreviousRow(rowIdx)}
                                title="Copy shift & activities from row above"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                              >
                                <Copy size={13} />
                              </button>
                            )}
                            {!worker.isAbsent && (
                              <button
                                type="button"
                                onClick={() => toggleAbsent(worker.id)}
                                title="Mark Absent"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              >
                                <UserX size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => requestRemoveWorker(worker)}
                              title="Remove from today's sheet"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </td>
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
