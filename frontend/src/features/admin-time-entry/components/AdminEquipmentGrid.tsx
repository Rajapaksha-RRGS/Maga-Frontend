/**
 * AdminEquipmentGrid.tsx
 *
 * High-speed desktop spreadsheet grid for Equipment daily logs:
 *  - Unit-adaptive quantity entry (`Days`, `Hrs`, `EX.hrs`, `mth`, `m2`, `km`, `ton`, `tri`) with 5-decimal precision
 *  - 1-click quick preset chips per unit + "Match Operator Shift" helper
 *  - Inline Start/End Meter & Mileage readings pre-filled from handover meter
 *  - Multi-supervisor usage sharing warning badge
 *  - Inline Activity Code splits with "Fill Unassigned" 1-click button
 */
import React, { useState, useMemo } from 'react';
import {
  Search,
  X,
  Plus,
  Trash2,
  Tractor,
  AlertTriangle,
  CheckCircle2,
  Users,
  Sparkles,
} from 'lucide-react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { InlineCombobox, type ComboboxOption } from './InlineCombobox';
import {
  normalizeRatingUnit,
  type ActivityCodeItem,
  type EquipmentActivitySplit,
  type EquipmentLogEntry,
  type EquipmentRatingUnit,
  type OperatorEntry,
  type SitePoolEquipmentItem,
} from '../../supervisor/services/supervisorStorageService';
import {
  focusGridCell,
  getGridRowClasses,
  handleGridCellVerticalKeyDown,
} from '../utils/shiftCalculator';

interface AdminEquipmentGridProps {
  equipment: EquipmentLogEntry[];
  unsavedIds?: Set<string>;
  operators: OperatorEntry[];
  sitePoolEquipment: SitePoolEquipmentItem[];
  activityOptions: ActivityCodeItem[];
  selectedSupervisorId: string;
  onChangeEquipment: (updated: EquipmentLogEntry[]) => void;
  onRemoveEquipment: (eqId: string) => void;
  onOpenPoolModal: () => void;
  isDayLocked: boolean;
}

const TABLE_ID = 'admin-equipment-grid';
const round5 = (n: number): number => (Number.isFinite(n) ? Math.round(n * 100000) / 100000 : 0);
const fmtQty = (n: number): string => Number(round5(n).toFixed(5)).toString();

function buildUnitQuantityPatch(unit: EquipmentRatingUnit, value: number): Partial<EquipmentLogEntry> {
  const safe = Math.max(0, round5(value));
  switch (unit) {
    case 'Days':
    case 'mth':
      return { daysValue: safe };
    case 'Hrs':
      return { hoursValue: safe, netHours: safe, workingHours: safe };
    case 'EX.hrs':
      return { extraHoursValue: safe };
    case 'm2':
      return { areaValue: safe };
    case 'ton':
      return { tonValue: safe };
    case 'tri':
      return { tripValue: safe };
    case 'km':
      return { totalMileage: safe };
  }
}

function getPrimaryValue(eq: EquipmentLogEntry, unit: EquipmentRatingUnit): number {
  switch (unit) {
    case 'Days':
    case 'mth':
      return round5(eq.daysValue ?? 0);
    case 'Hrs':
      return round5((eq.hoursValue ?? 0) > 0 ? eq.hoursValue! : eq.netHours ?? 0);
    case 'EX.hrs':
      return round5(eq.extraHoursValue ?? 0);
    case 'm2':
      return round5(eq.areaValue ?? 0);
    case 'ton':
      return round5(eq.tonValue ?? 0);
    case 'tri':
      return round5(eq.tripValue ?? 0);
    case 'km':
      return round5(
        eq.totalMileage ??
          (eq.endMileage && eq.startMileage ? Math.max(0, eq.endMileage - eq.startMileage) : 0)
      );
    default:
      return round5(eq.hoursValue ?? eq.daysValue ?? eq.netHours ?? 0);
  }
}

function getPresetsForUnit(unit: EquipmentRatingUnit): Array<{ val: number; label: string }> {
  switch (unit) {
    case 'Days':
      return [
        { val: 1, label: '1d' },
        { val: 0.75, label: '¾d' },
        { val: 0.5, label: '½d' },
        { val: 0.25, label: '¼d' },
      ];
    case 'Hrs':
      return [
        { val: 4, label: '4h' },
        { val: 8, label: '8h' },
        { val: 9, label: '9h' },
        { val: 10, label: '10h' },
      ];
    case 'EX.hrs':
      return [
        { val: 1, label: '+1' },
        { val: 1.5, label: '+1.5' },
        { val: 2, label: '+2' },
        { val: 3, label: '+3' },
      ];
    case 'mth':
      return [
        { val: 0.02, label: '0.02' },
        { val: 0.04, label: '0.04' },
        { val: 0.05, label: '0.05' },
        { val: 1, label: '1.0' },
      ];
    case 'km':
      return [
        { val: 10, label: '10' },
        { val: 25, label: '25' },
        { val: 50, label: '50' },
        { val: 100, label: '100' },
      ];
    case 'm2':
      return [
        { val: 50, label: '50' },
        { val: 100, label: '100' },
        { val: 250, label: '250' },
        { val: 500, label: '500' },
      ];
    case 'ton':
      return [
        { val: 1, label: '1t' },
        { val: 5, label: '5t' },
        { val: 10, label: '10t' },
        { val: 20, label: '20t' },
      ];
    case 'tri':
      return [
        { val: 1, label: '1' },
        { val: 2, label: '2' },
        { val: 3, label: '3' },
        { val: 4, label: '4' },
      ];
  }
}

export const AdminEquipmentGrid: React.FC<AdminEquipmentGridProps> = ({
  equipment,
  unsavedIds,
  operators,
  sitePoolEquipment,
  activityOptions,
  selectedSupervisorId,
  onChangeEquipment,
  onRemoveEquipment,
  onOpenPoolModal,
  isDayLocked,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'done' | 'pending'>('all');
  const [pendingDeleteEq, setPendingDeleteEq] = useState<EquipmentLogEntry | null>(null);

  const activityComboOptions = useMemo<ComboboxOption[]>(
    () =>
      activityOptions.map((a) => ({
        value: a.code,
        code: a.code,
        label: a.name || a.code,
      })),
    [activityOptions]
  );

  const sitePoolMap = useMemo(() => {
    const map: Record<string, SitePoolEquipmentItem> = {};
    sitePoolEquipment.forEach((p) => {
      map[p.id] = p;
      if (p.code) map[p.code] = p;
    });
    return map;
  }, [sitePoolEquipment]);

  const counts = useMemo(() => {
    let done = 0;
    equipment.forEach((e) => {
      const unit = normalizeRatingUnit(e.primaryUnit || e.activeUnit);
      if (getPrimaryValue(e, unit) > 0 || (e.activitySplits || []).some((s) => s.utilization > 0)) {
        done++;
      }
    });
    return { done, pending: equipment.length - done };
  }, [equipment]);

  const filteredEquipment = useMemo(() => {
    const q = search.trim().toLowerCase();
    return equipment.filter((eq) => {
      const unit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
      const isDone =
        getPrimaryValue(eq, unit) > 0 ||
        (eq.activitySplits || []).some((s) => Number(s.utilization) > 0);
      if (statusFilter === 'done' && !isDone) return false;
      if (statusFilter === 'pending' && isDone) return false;
      if (!q) return true;
      return (
        eq.code.toLowerCase().includes(q) ||
        eq.name.toLowerCase().includes(q) ||
        (eq.vehicleNo && eq.vehicleNo.toLowerCase().includes(q)) ||
        (eq.magaNo && eq.magaNo.toLowerCase().includes(q)) ||
        eq.type.toLowerCase().includes(q)
      );
    });
  }, [equipment, search, statusFilter]);

  const updatePrimaryQuantity = (eqId: string, unit: EquipmentRatingUnit, qty: number) => {
    const safe = Math.max(0, round5(qty));
    const updated = equipment.map((eq) => {
      if (eq.id !== eqId) return eq;
      let splits = eq.activitySplits || [];
      if (splits.length === 1) {
        splits = [{ ...splits[0], utilization: safe, unit }];
      }

      const patch = buildUnitQuantityPatch(unit, safe);

      return {
        ...eq,
        ...patch,
        activitySplits: splits,
        status: (safe > 0 ? 'draft' : 'pending') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeEquipment(updated);
  };

  const updateMeterReadings = (eqId: string, start: number, end: number) => {
    const net = end >= start ? round5(end - start) : 0;
    const updated = equipment.map((eq) => {
      if (eq.id !== eqId) return eq;
      const unit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
      let splits = eq.activitySplits || [];
      if (unit === 'Hrs' && splits.length === 1) {
        splits = [{ ...splits[0], utilization: net, unit: 'Hrs' }];
      }
      return {
        ...eq,
        startMeter: start,
        endMeter: end,
        netHours: net,
        workingHours: unit === 'Hrs' ? net : eq.workingHours,
        ...(unit === 'Hrs' ? { hoursValue: net } : {}),
        activitySplits: splits,
        status: (net > 0 ? 'draft' : eq.status) as 'draft' | 'pending' | 'done',
      };
    });
    onChangeEquipment(updated);
  };

  const updateMileageReadings = (eqId: string, start: number, end: number) => {
    const total = end >= start ? round5(end - start) : 0;
    const updated = equipment.map((eq) => {
      if (eq.id !== eqId) return eq;
      let splits = eq.activitySplits || [];
      if (splits.length === 1) {
        splits = [{ ...splits[0], utilization: total, unit: 'km' }];
      }
      return {
        ...eq,
        startMileage: start,
        endMileage: end,
        totalMileage: total,
        activitySplits: splits,
        status: (total > 0 ? 'draft' : eq.status) as 'draft' | 'pending' | 'done',
      };
    });
    onChangeEquipment(updated);
  };

  const addActivitySplit = (eqId: string, unit: EquipmentRatingUnit) => {
    const updated = equipment.map((eq) => {
      if (eq.id !== eqId) return eq;
      const existing = eq.activitySplits || [];
      const target = getPrimaryValue(eq, unit);
      const allocated = round5(existing.reduce((s, a) => s + (Number(a.utilization) || 0), 0));
      const rem = Math.max(0, round5(target - allocated));
      const newSplit: EquipmentActivitySplit = {
        id: `eq-split-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        activityCode: '',
        unit,
        utilization: existing.length === 0 && target > 0 ? target : rem,
      };
      return {
        ...eq,
        activitySplits: [...existing, newSplit],
        status: 'draft' as const,
      };
    });
    onChangeEquipment(updated);
  };

  const updateActivitySplit = (
    eqId: string,
    splitId: string,
    unit: EquipmentRatingUnit,
    patch: Partial<EquipmentActivitySplit>
  ) => {
    const updated = equipment.map((eq) => {
      if (eq.id !== eqId) return eq;
      const splits = (eq.activitySplits || []).map((s) => {
        if (s.id !== splitId) return s;
        if (patch.utilization !== undefined) {
          return { ...s, ...patch, utilization: Math.max(0, round5(patch.utilization)) };
        }
        return { ...s, ...patch };
      });
      const sum = round5(splits.reduce((acc, s) => acc + (Number(s.utilization) || 0), 0));
      const qtyPatch: Partial<EquipmentLogEntry> =
        patch.utilization !== undefined ? buildUnitQuantityPatch(unit, sum) : {};

      return {
        ...eq,
        ...qtyPatch,
        activitySplits: splits,
        status: (sum > 0 ? 'draft' : 'pending') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeEquipment(updated);
  };

  const removeActivitySplit = (eqId: string, splitId: string) => {
    const updated = equipment.map((eq) => {
      if (eq.id !== eqId) return eq;
      const unit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
      const nextSplits = (eq.activitySplits || []).filter((s) => s.id !== splitId);
      const sum = round5(nextSplits.reduce((acc, s) => acc + (Number(s.utilization) || 0), 0));
      return {
        ...eq,
        ...buildUnitQuantityPatch(unit, sum),
        activitySplits: nextSplits,
        status: (sum > 0 ? 'draft' : 'pending') as 'draft' | 'pending' | 'done',
      };
    });
    onChangeEquipment(updated);
  };

  const requestRemove = (eq: EquipmentLogEntry) => {
    const unit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
    const hasData = Boolean(
      getPrimaryValue(eq, unit) > 0 ||
        (eq.fuelIssuedLiters && eq.fuelIssuedLiters > 0) ||
        (eq.activitySplits &&
          eq.activitySplits.some((s) => Boolean(s.activityCode || Number(s.utilization) > 0)))
    );
    if (hasData) setPendingDeleteEq(eq);
    else onRemoveEquipment(eq.id);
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
              placeholder="Search machine code, Maga No, name, type…"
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
              { key: 'all' as const, label: `All (${equipment.length})`, active: 'bg-slate-900 text-white border-slate-900' },
              { key: 'done' as const, label: `Logged (${counts.done})`, active: 'bg-emerald-600 text-white border-emerald-600' },
              { key: 'pending' as const, label: `Pending (${counts.pending})`, active: 'bg-amber-600 text-white border-amber-600' },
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer shrink-0 self-start lg:self-auto"
          >
            <Plus size={14} />
            <span>Add Equipment</span>
          </button>
        )}
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden">
        {filteredEquipment.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <Tractor size={32} className="mx-auto text-slate-300 dark:text-zinc-600" />
            <p className="text-sm font-semibold text-slate-700 dark:text-zinc-200">
              {equipment.length === 0 ? 'No equipment assigned for this sheet' : 'No matching equipment'}
            </p>
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              Load the previous roster or click &ldquo;+ Add Equipment&rdquo; to select machinery from the site yard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto min-h-[180px] max-h-[62vh] overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse min-w-[1100px]">
              <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-obsidian-800/95 backdrop-blur-xs border-b border-slate-200 dark:border-obsidian-700 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
                <tr>
                  <th className="px-2.5 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5 min-w-[230px] sticky left-0 z-30 bg-slate-100/95 dark:bg-obsidian-800/95 border-r border-slate-200 dark:border-obsidian-700">
                    Equipment / Condition
                  </th>
                  <th className="px-2 py-2.5 w-20 text-center">Unit</th>
                  <th className="px-3 py-2.5 w-48">Utilization / Qty</th>
                  <th className="px-3 py-2.5 w-44">Meter / Mileage</th>
                  <th className="px-2 py-2.5 w-24 text-center">Fuel (L)</th>
                  <th className="px-3 py-2.5 min-w-[300px]">Activity Splits</th>
                  <th className="px-2.5 py-2.5 w-36">Remarks</th>
                  {!isDayLocked && <th className="px-2 py-2.5 w-14 text-right">Del</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-obsidian-700">
                {filteredEquipment.map((eq, rowIdx) => {
                  const unit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
                  const qtyVal = getPrimaryValue(eq, unit);
                  const splits = eq.activitySplits || [];
                  const splitSum = round5(splits.reduce((s, a) => s + (Number(a.utilization) || 0), 0));
                  const isDone = qtyVal > 0 || splitSum > 0;
                  const presets = getPresetsForUnit(unit);

                  const linkedOps = operators.filter(
                    (o) =>
                      o.id === eq.operatorId ||
                      o.assignedEquipmentId === eq.id ||
                      (o.equipmentSplits || []).some((s) => s.equipmentId === eq.id)
                  );
                  const linkedOpHours = linkedOps.reduce((sum, op) => {
                    const match = (op.equipmentSplits || []).find((s) => s.equipmentId === eq.id);
                    return sum + (match ? Number(match.hours) || 0 : Number(op.shiftHours) || 0);
                  }, 0);

                  const poolItem = sitePoolMap[eq.id] || (eq.code ? sitePoolMap[eq.code] : undefined);
                  const otherUsages = (poolItem?.existingUsages || []).filter(
                    (u) => !selectedSupervisorId || u.supervisorId !== selectedSupervisorId
                  );
                  const sharedSupNames = Array.from(new Set(otherUsages.map((u) => u.supervisorName)));
                  const handoverMeter = poolItem?.latestMeter ?? eq.previousFinalMeter ?? 0;
                  const isMeterInvalid = eq.endMeter > 0 && eq.endMeter < eq.startMeter;
                  const isMileageInvalid =
                    (eq.endMileage ?? 0) > 0 && (eq.endMileage ?? 0) < (eq.startMileage ?? 0);

                  const isUnsaved = Boolean(unsavedIds?.has(eq.id));
                  const rowStatus = isUnsaved ? 'unsaved' : isDone ? 'done' : 'default';
                  const { rowClass, stickyCellClass, indicatorCellClass } = getGridRowClasses(
                    rowStatus,
                    rowIdx
                  );
                  const rowStatusTitle =
                    rowStatus === 'unsaved'
                      ? 'Not saved yet'
                      : rowStatus === 'done'
                      ? 'Saved'
                      : undefined;

                  return (
                    <tr
                      key={eq.id}
                      className={rowClass}
                      onKeyDown={(e) => {
                        if (e.altKey && e.key === 'Delete' && !isDayLocked) {
                          e.preventDefault();
                          requestRemove(eq);
                        }
                      }}
                    >
                      <td
                        title={rowStatusTitle}
                        className={`px-2.5 py-2 text-center font-mono text-[11px] text-slate-500 dark:text-zinc-400 ${indicatorCellClass}`}
                      >
                        {rowIdx + 1}
                      </td>

                      {/* Sticky Equipment Identity */}
                      <td className={stickyCellClass}>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-slate-900 dark:text-zinc-50">{eq.code}</span>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.2 rounded border uppercase ${
                              eq.condition === 'WET'
                                ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                                : 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                            }`}
                          >
                            {eq.condition || 'DRY'}
                          </span>
                          {isDone && <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-zinc-300 font-medium truncate max-w-[215px]">
                          {eq.name}
                        </div>
                        {linkedOps.length > 0 && (
                          <div className="text-[10px] text-indigo-700 dark:text-indigo-400 mt-0.5 font-medium">
                            Op: {linkedOps.map((o) => o.callingName).join(', ')}
                          </div>
                        )}
                        {sharedSupNames.length > 0 && (
                          <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                            <Users size={10} />
                            <span>Shared w/ {sharedSupNames.join(', ')}</span>
                          </div>
                        )}
                      </td>

                      {/* Unit */}
                      <td className="px-2 py-2 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 font-mono font-bold text-[11px] text-slate-700 dark:text-zinc-200">
                          {unit === 'tri' ? 'Trip' : unit === 'm2' ? 'm²' : unit}
                        </span>
                      </td>

                      {/* Quantity + Quick Presets */}
                      <td className="px-2.5 py-1.5 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            disabled={isDayLocked}
                            data-grid-cell={`${TABLE_ID}:${rowIdx}:qty`}
                            value={qtyVal}
                            onChange={(e) =>
                              updatePrimaryQuantity(eq.id, unit, parseFloat(e.target.value) || 0)
                            }
                            onKeyDown={(e) =>
                              handleGridCellVerticalKeyDown(
                                e,
                                TABLE_ID,
                                rowIdx,
                                'qty',
                                filteredEquipment.length
                              )
                            }
                            className="w-24 px-2 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50 focus:ring-2 focus:ring-blue-600"
                          />
                          {!isDayLocked && unit === 'Hrs' && linkedOpHours > 0 && qtyVal !== linkedOpHours && (
                            <button
                              type="button"
                              onClick={() => updatePrimaryQuantity(eq.id, 'Hrs', linkedOpHours)}
                              title={`Set to operator logged hours (${linkedOpHours}h)`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-md bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-500/30 text-[10px] font-bold cursor-pointer"
                            >
                              <Sparkles size={10} />
                              <span>{linkedOpHours}h</span>
                            </button>
                          )}
                        </div>

                        {!isDayLocked && (
                          <div className="flex items-center gap-1 flex-wrap">
                            {presets.map((p, pIdx) => (
                              <button
                                key={p.label}
                                type="button"
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:qty-preset-${pIdx}`}
                                onClick={() => updatePrimaryQuantity(eq.id, unit, p.val)}
                                className={[
                                  'px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition-colors',
                                  qtyVal === p.val
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700 hover:bg-slate-100 dark:hover:bg-obsidian-800',
                                ].join(' ')}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      {/* Meter / Mileage */}
                      <td className="px-2.5 py-1.5">
                        {unit === 'km' ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="1"
                                disabled={isDayLocked}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:start-km`}
                                value={eq.startMileage ?? 0}
                                onChange={(e) =>
                                  updateMileageReadings(
                                    eq.id,
                                    parseFloat(e.target.value) || 0,
                                    eq.endMileage ?? 0
                                  )
                                }
                                onKeyDown={(e) =>
                                  handleGridCellVerticalKeyDown(
                                    e,
                                    TABLE_ID,
                                    rowIdx,
                                    'start-km',
                                    filteredEquipment.length
                                  )
                                }
                                placeholder="Start km"
                                className="w-16 px-1.5 py-1 rounded border border-slate-200 dark:border-obsidian-700 text-[11px] font-mono text-center"
                                title="Start Mileage"
                              />
                              <span className="text-slate-400 dark:text-zinc-400">→</span>
                              <input
                                type="number"
                                step="1"
                                disabled={isDayLocked}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:end-km`}
                                value={eq.endMileage ?? 0}
                                onChange={(e) =>
                                  updateMileageReadings(
                                    eq.id,
                                    eq.startMileage ?? 0,
                                    parseFloat(e.target.value) || 0
                                  )
                                }
                                onKeyDown={(e) =>
                                  handleGridCellVerticalKeyDown(
                                    e,
                                    TABLE_ID,
                                    rowIdx,
                                    'end-km',
                                    filteredEquipment.length
                                  )
                                }
                                placeholder="End km"
                                className={`w-16 px-1.5 py-1 rounded border text-[11px] font-mono text-center ${
                                  isMileageInvalid ? 'border-red-500 bg-red-50 dark:bg-red-500/10' : 'border-slate-200 dark:border-obsidian-700'
                                }`}
                                title="End Mileage"
                              />
                            </div>
                            {isMileageInvalid && (
                              <span className="text-[10px] text-red-600 dark:text-red-400 font-semibold flex items-center gap-0.5">
                                <AlertTriangle size={10} /> End &lt; Start
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.1"
                                disabled={isDayLocked}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:start-meter`}
                                value={eq.startMeter ?? 0}
                                onChange={(e) =>
                                  updateMeterReadings(
                                    eq.id,
                                    parseFloat(e.target.value) || 0,
                                    eq.endMeter ?? 0
                                  )
                                }
                                onKeyDown={(e) =>
                                  handleGridCellVerticalKeyDown(
                                    e,
                                    TABLE_ID,
                                    rowIdx,
                                    'start-meter',
                                    filteredEquipment.length
                                  )
                                }
                                placeholder="Start"
                                className="w-16 px-1.5 py-1 rounded border border-slate-200 dark:border-obsidian-700 text-[11px] font-mono text-center"
                                title="Start Meter"
                              />
                              <span className="text-slate-400 dark:text-zinc-400">→</span>
                              <input
                                type="number"
                                step="0.1"
                                disabled={isDayLocked}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:end-meter`}
                                value={eq.endMeter ?? 0}
                                onChange={(e) =>
                                  updateMeterReadings(
                                    eq.id,
                                    eq.startMeter ?? 0,
                                    parseFloat(e.target.value) || 0
                                  )
                                }
                                onKeyDown={(e) =>
                                  handleGridCellVerticalKeyDown(
                                    e,
                                    TABLE_ID,
                                    rowIdx,
                                    'end-meter',
                                    filteredEquipment.length
                                  )
                                }
                                placeholder="End"
                                className={`w-16 px-1.5 py-1 rounded border text-[11px] font-mono text-center ${
                                  isMeterInvalid ? 'border-red-500 bg-red-50 dark:bg-red-500/10' : 'border-slate-200 dark:border-obsidian-700'
                                }`}
                                title="End Meter"
                              />
                            </div>
                            {handoverMeter > 0 && eq.startMeter === 0 && !isDayLocked && (
                              <button
                                type="button"
                                onClick={() => updateMeterReadings(eq.id, handoverMeter, eq.endMeter || handoverMeter)}
                                className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                              >
                                Use prev meter ({handoverMeter})
                              </button>
                            )}
                            {isMeterInvalid && (
                              <span className="text-[10px] text-red-600 dark:text-red-400 font-semibold flex items-center gap-0.5">
                                <AlertTriangle size={10} /> End &lt; Start
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Fuel (L) */}
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          disabled={isDayLocked}
                          data-grid-cell={`${TABLE_ID}:${rowIdx}:fuel`}
                          value={eq.fuelIssuedLiters ?? 0}
                          onChange={(e) => {
                            const val = Math.max(0, parseFloat(e.target.value) || 0);
                            onChangeEquipment(
                              equipment.map((item) =>
                                item.id === eq.id
                                  ? { ...item, fuelIssuedLiters: val, status: 'draft' as const }
                                  : item
                              )
                            );
                          }}
                          onKeyDown={(e) =>
                            handleGridCellVerticalKeyDown(
                              e,
                              TABLE_ID,
                              rowIdx,
                              'fuel',
                              filteredEquipment.length
                            )
                          }
                          className="w-16 px-1.5 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50"
                        />
                      </td>

                      {/* Activity Splits */}
                      <td className="px-3 py-1.5">
                        <div className="space-y-1.5">
                          {splits.map((sp, splitIdx) => (
                            <div key={sp.id} className="flex items-center gap-1.5">
                              <InlineCombobox
                                compact
                                codeOnlyTrigger
                                disabled={isDayLocked}
                                value={sp.activityCode}
                                onChange={(code) =>
                                  updateActivitySplit(eq.id, sp.id, unit, { activityCode: code })
                                }
                                options={activityComboOptions}
                                placeholder="Select activity…"
                                recentStorageKey="maga_recent_activities_v1"
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:eq-act-${splitIdx}`}
                                onAfterSelect={() =>
                                  focusGridCell(TABLE_ID, rowIdx, `eq-qty-${splitIdx}`)
                                }
                              />
                              <input
                                type="number"
                                step="any"
                                min="0"
                                disabled={isDayLocked}
                                data-grid-cell={`${TABLE_ID}:${rowIdx}:eq-qty-${splitIdx}`}
                                value={sp.utilization}
                                onChange={(e) =>
                                  updateActivitySplit(eq.id, sp.id, unit, {
                                    utilization: parseFloat(e.target.value) || 0,
                                  })
                                }
                                onKeyDown={(e) =>
                                  handleGridCellVerticalKeyDown(
                                    e,
                                    TABLE_ID,
                                    rowIdx,
                                    `eq-qty-${splitIdx}`,
                                    filteredEquipment.length
                                  )
                                }
                                className="w-20 px-1.5 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 focus:bg-white text-xs font-mono font-bold text-center text-slate-900 dark:text-zinc-50"
                              />
                              {!isDayLocked && (
                                <button
                                  type="button"
                                  onClick={() => removeActivitySplit(eq.id, sp.id)}
                                  className="p-1 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer shrink-0"
                                >
                                  <X size={13} />
                                </button>
                              )}
                            </div>
                          ))}

                          <div className="flex items-center justify-between gap-2">
                            {(qtyVal > 0 || splitSum > 0) && (
                              <span
                                className={`text-[10px] font-mono font-bold ${
                                  Math.abs(splitSum - qtyVal) < 0.00001
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {fmtQty(splitSum)} / {fmtQty(qtyVal)} {unit}
                              </span>
                            )}
                            {!isDayLocked && (
                              <button
                                type="button"
                                onClick={() => addActivitySplit(eq.id, unit)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:text-blue-800 hover:bg-blue-50 dark:hover:bg-blue-500/15 px-2 py-0.5 rounded-lg cursor-pointer ml-auto"
                              >
                                <Plus size={12} />
                                <span>{splits.length === 0 ? 'Add Activity' : 'Split'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Remarks */}
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          disabled={isDayLocked}
                          value={eq.remarks || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            onChangeEquipment(
                              equipment.map((item) =>
                                item.id === eq.id ? { ...item, remarks: val } : item
                              )
                            );
                          }}
                          placeholder="Remarks…"
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 focus:bg-white text-xs text-slate-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>

                      {/* Remove */}
                      {!isDayLocked && (
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => requestRemove(eq)}
                            title="Remove equipment from sheet (Alt+Delete)"
                            className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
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
        open={Boolean(pendingDeleteEq)}
        title="Remove Equipment from Daily Sheet"
        description={`Are you sure you want to remove ${
          pendingDeleteEq?.name || pendingDeleteEq?.code || 'this equipment'
        } and its logged entries for this date?`}
        confirmLabel="Remove Equipment"
        confirmVariant="danger"
        onConfirm={() => {
          if (pendingDeleteEq) onRemoveEquipment(pendingDeleteEq.id);
          setPendingDeleteEq(null);
        }}
        onClose={() => setPendingDeleteEq(null)}
      />
    </div>
  );
};
