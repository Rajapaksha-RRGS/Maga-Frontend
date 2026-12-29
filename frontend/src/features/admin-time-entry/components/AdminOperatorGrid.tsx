/**
 * AdminOperatorGrid.tsx
 *
 * High-speed desktop spreadsheet grid for Machine Operators:
 *  - Inline In / Out / +Add with live meal break & day-type OT computation
 *  - Multi-machine equipment splits via fast InlineCombobox
 *  - Live ZXQOPRIDLE (Operator Idle) calculation & shared machine indicator
 *  - 1-click "Sync → Equip" when a paired machine is in the Equipment Logs tab
 */
import React, { useState, useMemo } from 'react';
import {
  Search,
  X,
  Plus,
  Copy,
  Trash2,
  CheckCircle2,
  PauseCircle,
  HardHat,
  ArrowRightLeft,
  AlertTriangle,
} from 'lucide-react';
import { TimeInput24 } from '../../../components/TimeInput24';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { InlineCombobox, type ComboboxOption } from './InlineCombobox';
import type {
  EquipmentLogEntry,
  OperatorEntry,
  OperatorEquipmentSplit,
  SitePoolEquipmentItem,
} from '../../supervisor/services/supervisorStorageService';
import {
  formatHourWithClockText,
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
  type ResolvedDayTypeRule,
} from '../utils/shiftCalculator';
import { toast } from '../../../context/ToastContext';

interface AdminOperatorGridProps {
  operators: OperatorEntry[];
  unsavedIds?: Set<string>;
  equipment: EquipmentLogEntry[];
  sitePoolEquipment: SitePoolEquipmentItem[];
  onChangeOperators: (updated: OperatorEntry[]) => void;
  onSyncHoursToEquipment?: (equipmentId: string, hours: number, operatorId: string) => void;
  onRemoveOperator: (operatorId: string) => void;
  onOpenPoolModal: () => void;
  dayRule: ResolvedDayTypeRule;
  mealPolicy?: SiteMealPolicyConfig;
  isDayLocked: boolean;
}

const TABLE_ID = 'admin-operator-grid';

export const AdminOperatorGrid: React.FC<AdminOperatorGridProps> = ({
  operators,
  unsavedIds,
  equipment,
  sitePoolEquipment,
  onChangeOperators,
  onSyncHoursToEquipment,
  onRemoveOperator,
  onOpenPoolModal,
  dayRule,
  mealPolicy,
  isDayLocked,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_in' | 'in_site' | 'done'>('all');
  const [pendingDeleteOp, setPendingDeleteOp] = useState<OperatorEntry | null>(null);

  const equipmentComboOptions = useMemo<ComboboxOption[]>(() => {
    const map = new Map<string, ComboboxOption>();
    sitePoolEquipment.forEach((p) => {
      map.set(p.id, {
        value: p.id,
        code: p.code,
        label: p.name,
        sublabel: p.vehicleNo && p.vehicleNo !== p.code ? `Vehicle: ${p.vehicleNo}` : p.type,
        badge: p.totalLoggedHours && p.totalLoggedHours > 0 ? `${p.totalLoggedHours}h` : undefined,
      });
    });
    equipment.forEach((e) => {
      if (!map.has(e.id)) {
        map.set(e.id, {
          value: e.id,
          code: e.code,
          label: e.name,
          sublabel: e.type,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [sitePoolEquipment, equipment]);

  const counts = useMemo(() => {
    let done = 0;
    let inSite = 0;
    let pendingIn = 0;
    operators.forEach((o) => {
      if (o.inTime && o.outTime) done++;
      else if (o.inTime && !o.outTime) inSite++;
      else pendingIn++;
    });
    return { done, inSite, pendingIn };
  }, [operators]);

  const filteredOperators = useMemo(() => {
    const q = search.trim().toLowerCase();
    return operators.filter((o) => {
      if (statusFilter === 'pending_in' && o.inTime) return false;
      if (statusFilter === 'in_site' && (!o.inTime || o.outTime)) return false;
      if (statusFilter === 'done' && (!o.inTime || !o.outTime)) return false;
      if (!q) return true;
      return (
        (o.employeeNumber && o.employeeNumber.toLowerCase().includes(q)) ||
        o.callingName.toLowerCase().includes(q) ||
        o.designation.toLowerCase().includes(q) ||
        (o.licenseNo && o.licenseNo.toLowerCase().includes(q))
      );
    });
  }, [operators, search, statusFilter]);

  const getSharedOperators = (equipmentId: string, currentOpId: string): string[] => {
    if (!equipmentId || equipmentId === 'ZXQOPRIDLE') return [];
    return operators
      .filter(
        (o) =>
          o.id !== currentOpId &&
          (o.equipmentSplits || []).some((s) => s.equipmentId === equipmentId)
      )
      .map((o) => o.callingName || o.employeeNumber);
  };

  const getOpOtherShifts = (o: OperatorEntry) => {
    if (o.claimedShifts && o.claimedShifts.length > 0) return o.claimedShifts;
    if (o.claimedBySupervisor && !o.claimedByMe) {
      return [{
        supervisorId: o.claimedSupervisorId || '',
        supervisorName: o.claimedBySupervisor,
        inTime: o.claimedInTime,
        outTime: o.claimedOutTime,
        hours: Number(o.claimedHours || 0),
      }];
    }
    return [];
  };

  const getOpAlreadyDeducted = (o: OperatorEntry): AlreadyDeductedMeals => ({
    lunch: Boolean(o.otherShiftLunchDeducted),
    dinner: Boolean(o.otherShiftDinnerDeducted),
  });

  const updateOperatorTime = (
    opId: string,
    inTime: string,
    outTime: string,
    additionalHours?: number
  ) => {
    const safeOutTime = inTime ? outTime : '';
    const updated = operators.map((o) => {
      if (o.id !== opId) return o;
      const addVal = additionalHours !== undefined ? Math.max(0, additionalHours) : o.additionalHours || 0;
      const calc = calculateLiveShift(
        inTime,
        safeOutTime,
        dayRule,
        mealPolicy,
        addVal,
        false,
        getOpAlreadyDeducted(o)
      );
      let splits = o.equipmentSplits || [];
      if (!inTime && !safeOutTime && addVal === 0) {
        splits = splits.map((s) => ({ ...s, hours: 0 }));
      } else if (splits.length === 1 && calc.shiftHours > 0) {
        splits = [{ ...splits[0], hours: calc.shiftHours }];
      }
      return {
        ...o,
        inTime,
        outTime: safeOutTime,
        additionalHours: addVal,
        shiftHours: calc.shiftHours,
        otHours: calc.otHours,
        breakHours: calc.breakHours,
        isLunchDeducted: calc.isLunchDeducted,
        isDinnerDeducted: calc.isDinnerDeducted,
        equipmentSplits: splits,
        status: (inTime && safeOutTime ? 'done' : 'draft') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeOperators(updated);
  };

  const addMachineSplit = (opId: string) => {
    const updated = operators.map((o) => {
      if (o.id !== opId) return o;
      const shift = Number(o.shiftHours) || 0;
      const current = o.equipmentSplits || [];
      const sum = sumHhmm(current.map((s) => s.hours));
      const remMins = Math.max(0, hhmmToMinutes(shift) - hhmmToMinutes(sum));
      const fillHours = current.length === 0 ? shift : minutesToHhmm(remMins);
      const newSplit: OperatorEquipmentSplit = {
        id: `op-split-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        equipmentId: '',
        hours: fillHours,
      };
      const nextSplits = [...current, newSplit];
      return {
        ...o,
        assignedEquipmentId: nextSplits[0]?.equipmentId || '',
        equipmentSplits: nextSplits,
      };
    });
    onChangeOperators(updated);
  };

  const updateMachineSplit = (
    opId: string,
    splitId: string,
    patch: Partial<OperatorEquipmentSplit>
  ) => {
    const updated = operators.map((o) => {
      if (o.id !== opId) return o;
      const nextSplits = (o.equipmentSplits || []).map((s) => {
        if (s.id !== splitId) return s;
        if (patch.hours !== undefined) {
          return { ...s, ...patch, hours: Number.isFinite(patch.hours) ? Math.max(0, patch.hours) : 0 };
        }
        return { ...s, ...patch };
      });
      return {
        ...o,
        assignedEquipmentId: nextSplits[0]?.equipmentId || '',
        equipmentSplits: nextSplits,
      };
    });
    onChangeOperators(updated);
  };

  const removeMachineSplit = (opId: string, splitId: string) => {
    const updated = operators.map((o) => {
      if (o.id !== opId) return o;
      const nextSplits = (o.equipmentSplits || []).filter((s) => s.id !== splitId);
      return {
        ...o,
        assignedEquipmentId: nextSplits[0]?.equipmentId || '',
        equipmentSplits: nextSplits,
      };
    });
    onChangeOperators(updated);
  };

  const copyFromPreviousRow = (rowIdx: number) => {
    if (isDayLocked || rowIdx <= 0) return;
    const prev = filteredOperators[rowIdx - 1];
    const curr = filteredOperators[rowIdx];
    if (!prev || !curr) return;

    const addVal = prev.additionalHours || 0;
    const safeOutTime = prev.inTime ? prev.outTime || '' : '';
    const calc = calculateLiveShift(
      prev.inTime || '',
      safeOutTime,
      dayRule,
      mealPolicy,
      addVal,
      false,
      getOpAlreadyDeducted(curr)
    );
    const clonedSplits = (prev.equipmentSplits || []).map((sp, idx) => ({
      id: `op-eq-${Date.now()}-${curr.id}-${idx}`,
      equipmentId: sp.equipmentId,
      hours: sp.hours,
    }));

    const updated = operators.map((o) => {
      if (o.id !== curr.id) return o;
      return {
        ...o,
        inTime: prev.inTime || '',
        outTime: safeOutTime,
        additionalHours: addVal,
        shiftHours: calc.shiftHours,
        otHours: calc.otHours,
        breakHours: calc.breakHours,
        isLunchDeducted: calc.isLunchDeducted,
        isDinnerDeducted: calc.isDinnerDeducted,
        assignedEquipmentId: clonedSplits[0]?.equipmentId || '',
        equipmentSplits: clonedSplits,
        status: (prev.inTime && safeOutTime ? 'done' : 'draft') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeOperators(updated);
  };

  const requestRemove = (op: OperatorEntry) => {
    const hasData = Boolean(
      op.inTime || op.outTime || (op.equipmentSplits && op.equipmentSplits.length > 0)
    );
    if (hasData) setPendingDeleteOp(op);
    else onRemoveOperator(op.id);
  };

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 p-3 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search operator code, name, license…"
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

          <div className="flex items-center gap-1 flex-wrap text-xs">
            {[
              { key: 'all' as const, label: `All (${operators.length})`, active: 'bg-slate-900 text-white border-slate-900' },
              { key: 'pending_in' as const, label: `Pending (${counts.pendingIn})`, active: 'bg-amber-600 text-white border-amber-600' },
              { key: 'in_site' as const, label: `In-Site (${counts.inSite})`, active: 'bg-emerald-600 text-white border-emerald-600' },
              { key: 'done' as const, label: `Done (${counts.done})`, active: 'bg-blue-600 text-white border-blue-600' },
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
        </div>

        {!isDayLocked && (
          <button
            type="button"
            onClick={onOpenPoolModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer shrink-0 self-start lg:self-auto"
          >
            <Plus size={14} />
            <span>Add Operator</span>
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden">
        {filteredOperators.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <HardHat size={32} className="mx-auto text-slate-300 dark:text-zinc-600" />
            <p className="text-sm font-semibold text-slate-700 dark:text-zinc-200">
              {operators.length === 0 ? 'No operators assigned for this sheet' : 'No matching operators'}
            </p>
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              Load the previous roster or click &ldquo;+ Add Operator&rdquo; to assign operators.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto min-h-[180px] max-h-[62vh] overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse min-w-[1060px]">
              <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-obsidian-800/95 backdrop-blur-xs border-b border-slate-200 dark:border-obsidian-700 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
                <tr>
                  <th className="px-2.5 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5 min-w-[200px] sticky left-0 z-30 bg-slate-100/95 dark:bg-obsidian-800/95 border-r border-slate-200 dark:border-obsidian-700">
                    Operator
                  </th>
                  <th className="px-2 py-2.5 w-24 text-center">In (24H)</th>
                  <th className="px-2 py-2.5 w-24 text-center">Out (24H)</th>
                  <th className="px-2 py-2.5 w-20 text-center">+Add</th>
                  <th className="px-2.5 py-2.5 w-32 text-center">Shift & OT</th>
                  <th className="px-3 py-2.5 min-w-[330px]">Machines Operated</th>
                  <th className="px-2.5 py-2.5 w-32 text-center">Op Idle</th>
                  <th className="px-2.5 py-2.5 w-36">Notes</th>
                  {!isDayLocked && <th className="px-2.5 py-2.5 w-20 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-obsidian-700">
                {filteredOperators.map((op, rowIdx) => {
                  const isDone = Boolean(op.inTime && op.outTime);
                  const liveShift =
                    op.inTime && op.outTime
                      ? calculateLiveShift(
                          op.inTime,
                          op.outTime,
                          dayRule,
                          mealPolicy,
                          op.additionalHours || 0,
                          false,
                          getOpAlreadyDeducted(op)
                        )
                      : null;
                  const effectiveShift = liveShift ? liveShift.shiftHours : op.shiftHours || 0;
                  const effectiveOt = liveShift ? liveShift.otHours : op.otHours || 0;
                  const splits = op.equipmentSplits || [];
                  const operatingHours = sumHhmm(splits.map((s) => s.hours));
                  const idleMins = Math.max(
                    0,
                    hhmmToMinutes(effectiveShift) - hhmmToMinutes(operatingHours)
                  );
                  const idleHours = minutesToHhmm(idleMins);
                  const otherShifts = getOpOtherShifts(op);
                  const otherShiftHrs = Number(
                    op.otherShiftHours ??
                    otherShifts.reduce((s, c) => s + (Number(c.hours) || 0), 0)
                  );
                  const overlappingClaims =
                    op.inTime && op.outTime
                      ? otherShifts.filter((c) =>
                          doShiftsOverlap(op.inTime, op.outTime, c.inTime, c.outTime)
                        )
                      : [];
                  const hasConflict = overlappingClaims.length > 0;
                  const isRowLocked = isDayLocked;
                  const combinedShift = Math.round((effectiveShift + otherShiftHrs) * 100) / 100;
                  const dayCombinedPayroll =
                    otherShiftHrs > 0 && effectiveShift > 0
                      ? computeDailyLivePayroll(combinedShift, dayRule, false)
                      : null;

                  const isUnsaved = Boolean(unsavedIds?.has(op.id));
                  const rowStatus = hasConflict
                    ? 'conflict'
                    : isUnsaved
                    ? 'unsaved'
                    : isDone
                    ? 'done'
                    : op.inTime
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
                      : rowStatus === 'partial'
                      ? 'Partial time saved'
                      : undefined;

                  return (
                    <tr
                      key={op.id}
                      className={rowClass}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
                          e.preventDefault();
                          if (rowIdx > 0 && !isRowLocked) {
                            copyFromPreviousRow(rowIdx);
                          }
                        } else if (e.altKey && e.key === 'Delete' && !isDayLocked) {
                          e.preventDefault();
                          requestRemove(op);
                        }
                      }}
                    >
                      <td
                        title={rowStatusTitle}
                        className={`px-2.5 py-2 text-center font-mono text-[11px] text-slate-500 dark:text-zinc-400 ${indicatorCellClass}`}
                      >
                        {rowIdx + 1}
                      </td>

                      {/* Sticky Operator Identity */}
                      <td className={stickyCellClass}>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-zinc-50">{op.callingName}</span>
                          {isDone && <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-slate-700 dark:text-zinc-200">
                            {op.employeeNumber}
                          </span>
                          <span>·</span>
                          <span className="truncate">{op.designation}</span>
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
                                onClick={() => onRemoveOperator(op.id)}
                                className="px-1 py-0.2 rounded bg-red-600 hover:bg-red-700 text-white text-[9px] font-bold cursor-pointer"
                                title="Remove conflicted operator from this sheet"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        ) : otherShifts.length > 0 ? (
                          <div className="mt-1 inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 text-[10px] font-semibold text-amber-800 dark:text-amber-300 flex-wrap">
                            <HardHat size={10} className="text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>
                              Other shift:{' '}
                              {otherShifts
                                .map((c) => `${c.supervisorName} (${c.inTime || '--'}–${c.outTime || '--'})`)
                                .join(', ')}
                            </span>
                          </div>
                        ) : null}
                      </td>

                      {/* In Time */}
                      <td className="px-1.5 py-1.5 text-center">
                        <div className="flex flex-col items-center gap-0.5">
                          <TimeInput24
                            disabled={isRowLocked}
                            value={op.inTime || ''}
                            onChange={(val) => updateOperatorTime(op.id, val, op.outTime || '')}
                            data-grid-cell={`${TABLE_ID}:${rowIdx}:in`}
                            onKeyDown={(e) =>
                              handleGridCellVerticalKeyDown(e, TABLE_ID, rowIdx, 'in', filteredOperators.length)
                            }
                            aria-label={`In time for ${op.callingName}`}
                            className="w-20 px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-500"
                          />
                          {!op.inTime && !op.outTime && !isRowLocked && (
                            <div className="flex items-center gap-1">
                              {getQuickTimePresets(op.usualTimePairs).map((preset, idx) => (
                                <button
                                  key={`${preset.inTime}-${preset.outTime}`}
                                  type="button"
                                  data-grid-cell={`${TABLE_ID}:${rowIdx}:in-preset-${idx}`}
                                  onClick={() => {
                                    updateOperatorTime(op.id, preset.inTime, preset.outTime);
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
                          disabled={isRowLocked || !op.inTime}
                          value={op.outTime || ''}
                          onChange={(val) => updateOperatorTime(op.id, op.inTime || '', val)}
                          data-grid-cell={`${TABLE_ID}:${rowIdx}:out`}
                          onKeyDown={(e) =>
                            handleGridCellVerticalKeyDown(e, TABLE_ID, rowIdx, 'out', filteredOperators.length)
                          }
                          title={!op.inTime ? 'Enter In time first' : undefined}
                          aria-label={`Out time for ${op.callingName}`}
                          className="w-20 px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50 focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-500"
                        />
                      </td>

                      {/* +Add */}
                      <td className="px-1.5 py-1.5 text-center">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="24"
                          disabled={isRowLocked}
                          data-grid-cell={`${TABLE_ID}:${rowIdx}:add`}
                          value={op.additionalHours ?? ''}
                          onChange={(e) =>
                            updateOperatorTime(
                              op.id,
                              op.inTime || '',
                              op.outTime || '',
                              parseFloat(e.target.value) || 0
                            )
                          }
                          onKeyDown={(e) =>
                            handleGridCellVerticalKeyDown(
                              e,
                              TABLE_ID,
                              rowIdx,
                              'add',
                              filteredOperators.length
                            )
                          }
                          placeholder="0"
                          className="w-16 px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-mono font-bold text-center text-amber-900 dark:text-amber-200"
                        />
                      </td>

                      {/* Shift & OT */}
                      <td className="px-2 py-2 text-center">
                        {op.inTime && op.outTime ? (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <span className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 font-mono font-bold text-xs tabular-nums">
                              {formatHourWithClockText(effectiveShift)}
                            </span>
                            {effectiveOt !== 0 && (
                              <span
                                className={`text-[10px] font-mono font-bold ${
                                  effectiveOt > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {effectiveOt > 0 ? `+${effectiveOt}h OT` : `${effectiveOt}h OT`}
                              </span>
                            )}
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

                      {/* Machines Operated */}
                      <td className="px-3 py-1.5">
                        <div className="space-y-1.5">
                          {splits.map((sp, splitIdx) => {
                            const sharedWith = getSharedOperators(sp.equipmentId, op.id);
                            const eqInLog = equipment.some((e) => e.id === sp.equipmentId);
                            return (
                              <div key={sp.id} className="space-y-1">
                                <div className="flex items-center gap-1.5">
                                  <InlineCombobox
                                    compact
                                    disabled={isRowLocked}
                                    value={sp.equipmentId}
                                    onChange={(eqId) =>
                                      updateMachineSplit(op.id, sp.id, { equipmentId: eqId })
                                    }
                                    options={equipmentComboOptions}
                                    placeholder="Select machine…"
                                    data-grid-cell={`${TABLE_ID}:${rowIdx}:op-eq-${splitIdx}`}
                                    onAfterSelect={() =>
                                      focusGridCell(TABLE_ID, rowIdx, `op-hrs-${splitIdx}`)
                                    }
                                  />
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max={effectiveShift || 24}
                                    disabled={isRowLocked}
                                    data-grid-cell={`${TABLE_ID}:${rowIdx}:op-hrs-${splitIdx}`}
                                    value={sp.hours}
                                    onChange={(e) =>
                                      updateMachineSplit(op.id, sp.id, {
                                        hours: parseFloat(e.target.value) || 0,
                                      })
                                    }
                                    onKeyDown={(e) =>
                                      handleGridCellVerticalKeyDown(
                                        e,
                                        TABLE_ID,
                                        rowIdx,
                                        `op-hrs-${splitIdx}`,
                                        filteredOperators.length
                                      )
                                    }
                                    className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 focus:bg-white text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50"
                                  />
                                  {eqInLog && !isRowLocked && onSyncHoursToEquipment && sp.hours > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSyncHoursToEquipment(sp.equipmentId, sp.hours, op.id);
                                        toast.success(`Synced ${sp.hours}h to Equipment Log.`);
                                      }}
                                      title="Copy operating hours to Equipment Logs tab"
                                      className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-[10px] font-bold shrink-0 cursor-pointer"
                                    >
                                      <ArrowRightLeft size={10} />
                                      <span>Sync</span>
                                    </button>
                                  )}
                                  {!isRowLocked && (
                                    <button
                                      type="button"
                                      onClick={() => removeMachineSplit(op.id, sp.id)}
                                      className="p-1 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer shrink-0"
                                    >
                                      <X size={13} />
                                    </button>
                                  )}
                                </div>
                                {sharedWith.length > 0 && (
                                  <span className="inline-block text-[10px] text-blue-600 dark:text-blue-400 font-medium pl-1">
                                    Shared w/ {sharedWith.join(', ')}
                                  </span>
                                )}
                              </div>
                            );
                          })}

                          {!isRowLocked && (
                            <button
                              type="button"
                              onClick={() => addMachineSplit(op.id)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 px-2 py-0.5 rounded-lg transition-colors cursor-pointer"
                            >
                              <Plus size={12} />
                              <span>{splits.length === 0 ? 'Assign Machine' : 'Split Machine'}</span>
                            </button>
                          )}
                        </div>
                      </td>

                      {/* ZXQOPRIDLE */}
                      <td className="px-2 py-2 text-center">
                        {effectiveShift > 0 ? (
                          idleMins > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-[10px] font-bold font-mono">
                              <PauseCircle size={11} className="text-amber-600 dark:text-amber-400" />
                              <span>{idleHours}h</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold">
                              0h Idle
                            </span>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-300 dark:text-zinc-600 font-mono">—</span>
                        )}
                      </td>

                      {/* Notes */}
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          disabled={isRowLocked}
                          value={op.notes || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            onChangeOperators(
                              operators.map((item) =>
                                item.id === op.id ? { ...item, notes: val } : item
                              )
                            );
                          }}
                          placeholder="Remarks…"
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 focus:bg-white text-xs text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>

                      {/* Actions */}
                      {!isDayLocked && (
                        <td className="px-2 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            {rowIdx > 0 && !isRowLocked && (
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => copyFromPreviousRow(rowIdx)}
                                title="Copy shift times from row above"
                                className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/15 cursor-pointer"
                              >
                                <Copy size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => requestRemove(op)}
                              title="Remove operator (Alt+Delete)"
                              className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer"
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
        open={Boolean(pendingDeleteOp)}
        title="Remove Operator from Daily Sheet"
        description={`Are you sure you want to remove ${
          pendingDeleteOp?.callingName || pendingDeleteOp?.employeeNumber || 'this operator'
        } from today's sheet?`}
        confirmLabel="Remove Operator"
        confirmVariant="danger"
        onConfirm={() => {
          if (pendingDeleteOp) onRemoveOperator(pendingDeleteOp.id);
          setPendingDeleteOp(null);
        }}
        onClose={() => setPendingDeleteOp(null)}
      />
    </div>
  );
};
