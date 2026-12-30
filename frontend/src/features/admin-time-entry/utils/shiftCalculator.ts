/**
 * shiftCalculator.ts
 *
 * Shared live shift/break/overtime calculation engine matching backend
 * `calculateShiftAndOvertime` rules 1:1, plus vertical/horizontal spreadsheet
 * keyboard focus helpers used across Admin time entry grids.
 */
import type React from 'react';
import {
  computeBreakMinutes,
  parseHHmmToMinutes,
  type AlreadyDeductedMeals,
  type SiteMealPolicyConfig,
} from '../../supervisor/utils/timeUtils';
import type { DayType } from '../../calendar/services/calendarService';
import type {
  EquipmentLogEntry,
  LaborerEntry,
  OperatorEntry,
} from '../../supervisor/services/supervisorStorageService';

export interface ResolvedDayTypeRule {
  name: string;
  code: DayType['code'];
  standardHoursCap: number;
  isAllOvertime: boolean;
  isSaturday: boolean;
}

export interface ComputedShiftResult {
  grossHours: number;
  breakHours: number;
  shiftHours: number;
  regularHours: number;
  otHours: number;
  daysWorked: number;
  isLunchDeducted: boolean;
  isDinnerDeducted: boolean;
  additionalHours: number;
}

/**
 * Resolves the effective calendar day-type rule for a YYYY-MM-DD date string.
 */
export function resolveDayTypeRule(
  dateStr: string,
  dayType?: DayType | null
): ResolvedDayTypeRule {
  if (dayType) {
    const code = dayType.code;
    const isAllOvertime =
      code === 'sunday' ||
      code === 'poya' ||
      code === 'public_holiday';
    const isSaturday = code === 'saturday';
    return {
      name: dayType.name,
      code,
      standardHoursCap: isAllOvertime ? 0 : isSaturday ? 5.5 : 8.0,
      isAllOvertime,
      isSaturday,
    };
  }

  if (dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
    if (dow === 0) {
      return {
        name: 'Sunday',
        code: 'sunday',
        standardHoursCap: 0,
        isAllOvertime: true,
        isSaturday: false,
      };
    }
    if (dow === 6) {
      return {
        name: 'Saturday',
        code: 'saturday',
        standardHoursCap: 5.5,
        isAllOvertime: false,
        isSaturday: true,
      };
    }
  }

  return {
    name: 'Normal day',
    code: 'normal',
    standardHoursCap: 8.0,
    isAllOvertime: false,
    isSaturday: false,
  };
}

/**
 * Returns true if a worker belongs to an external/subcontractor partner.
 */
export function isExternalPartnerName(businessPartner?: string | null): boolean {
  const clean = String(businessPartner || '').trim().toLowerCase();
  if (!clean) return false;
  return !['direct', 'internal', 'none', '-'].includes(clean);
}

/**
 * Calculates shift hours, meal break deductions, regular hours, and overtime
 * using project-configured meal policy and calendar day type rules.
 */
export function calculateLiveShift(
  inTime: string | undefined | null,
  outTime: string | undefined | null,
  dayRule: ResolvedDayTypeRule,
  mealPolicy?: SiteMealPolicyConfig,
  additionalHours: number = 0,
  isExternal: boolean = false,
  alreadyDeducted?: AlreadyDeductedMeals
): ComputedShiftResult {
  if (!inTime || !outTime) {
    return {
      grossHours: 0,
      breakHours: 0,
      shiftHours: 0,
      regularHours: 0,
      otHours: 0,
      daysWorked: 0,
      isLunchDeducted: false,
      isDinnerDeducted: false,
      additionalHours: 0,
    };
  }

  const inMins = parseHHmmToMinutes(inTime);
  const outMins = parseHHmmToMinutes(outTime);
  if (inMins === null || outMins === null) {
    return {
      grossHours: 0,
      breakHours: 0,
      shiftHours: 0,
      regularHours: 0,
      otHours: 0,
      daysWorked: 0,
      isLunchDeducted: false,
      isDinnerDeducted: false,
      additionalHours: 0,
    };
  }

  let grossMinutes = outMins - inMins;
  if (grossMinutes <= 0) grossMinutes += 24 * 60;

  if (grossMinutes <= 0) {
    return {
      grossHours: 0,
      breakHours: 0,
      shiftHours: 0,
      regularHours: 0,
      otHours: 0,
      daysWorked: 0,
      isLunchDeducted: false,
      isDinnerDeducted: false,
      additionalHours: 0,
    };
  }

  const grossHours = Math.round((grossMinutes / 60) * 100) / 100;
  const { breakMinutes, isLunchDeducted, isDinnerDeducted } = computeBreakMinutes(
    inMins,
    outMins,
    mealPolicy,
    alreadyDeducted
  );
  const effectiveBreakMins = Math.min(breakMinutes, grossMinutes);
  const breakHours = Math.round((effectiveBreakMins / 60) * 100) / 100;
  const rawShift = Math.max(0, Math.round(((grossMinutes - effectiveBreakMins) / 60) * 100) / 100);
  const safeAdd = Number(additionalHours) || 0;
  const shiftHours = Math.max(0, Math.round((rawShift + safeAdd) * 100) / 100);

  if (shiftHours <= 0) {
    return {
      grossHours,
      breakHours,
      shiftHours: 0,
      regularHours: 0,
      otHours: 0,
      daysWorked: 0,
      isLunchDeducted,
      isDinnerDeducted,
      additionalHours: 0,
    };
  }

  const daily = computeDailyLivePayroll(shiftHours, dayRule, isExternal);

  return {
    grossHours,
    breakHours,
    shiftHours,
    regularHours: daily.regularHours,
    otHours: daily.otHours,
    daysWorked: daily.daysWorked,
    isLunchDeducted,
    isDinnerDeducted,
    additionalHours: safeAdd,
  };
}

/**
 * Day-level Payroll & OT breakdown across combined shifts (e.g. Sup A 5h + Sup B 5h = 10h).
 */
export function computeDailyLivePayroll(
  totalShiftHours: number,
  dayRule: ResolvedDayTypeRule,
  isExternal: boolean = false
): { regularHours: number; otHours: number; daysWorked: number } {
  const safeShift = Math.max(0, Math.round(totalShiftHours * 100) / 100);
  if (safeShift <= 0) {
    return { regularHours: 0, otHours: 0, daysWorked: 0 };
  }

  const isSat = dayRule.isSaturday || dayRule.standardHoursCap === 5.5;

  if (dayRule.isAllOvertime) {
    return { regularHours: 0, otHours: safeShift, daysWorked: 0 };
  }
  if (isExternal) {
    const cap = isSat ? 5.5 : 8.0;
    return {
      regularHours: Math.min(safeShift, cap),
      otHours: safeShift > cap ? Math.round((safeShift - cap) * 100) / 100 : 0,
      daysWorked: 0,
    };
  }
  if (isSat) {
    return {
      regularHours: Math.min(safeShift, 5.5),
      otHours: Math.round((safeShift - 5.5) * 100) / 100,
      daysWorked: 1.0,
    };
  }
  if (safeShift > 6.0) {
    return {
      regularHours: Math.min(safeShift, 8.0),
      otHours: Math.round((safeShift - 8.0) * 100) / 100,
      daysWorked: 1.0,
    };
  }
  return {
    regularHours: Math.min(safeShift, 4.0),
    otHours: Math.round((safeShift - 4.0) * 100) / 100,
    daysWorked: 0.5,
  };
}

/**
 * Moves focus vertically (Enter / ArrowUp / ArrowDown) within the same column
 * across rows using `data-grid-cell="{tableId}:{rowIndex}:{colKey}"`.
 */
export function handleGridCellVerticalKeyDown(
  e: React.KeyboardEvent<HTMLInputElement>,
  tableId: string,
  rowIndex: number,
  colKey: string,
  totalRows: number
): boolean {
  if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.altKey === false && e.shiftKey === false)) {
    // Allow TimeInput24's built-in ArrowUp/ArrowDown 15m stepping when Ctrl/Shift is not held,
    // EXCEPT Enter always advances straight down the column like Excel, and Alt+Arrow moves vertically!
    if (e.key === 'Enter') {
      const nextIdx = rowIndex + 1;
      if (nextIdx < totalRows) {
        const nextEl = document.querySelector<HTMLInputElement>(
          `[data-grid-cell="${tableId}:${nextIdx}:${colKey}"]`
        );
        if (nextEl && !nextEl.disabled) {
          e.preventDefault();
          nextEl.focus();
          nextEl.select();
          return true;
        }
      }
    }
  }
  if ((e.ctrlKey || e.altKey) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const targetIdx = e.key === 'ArrowDown' ? rowIndex + 1 : rowIndex - 1;
    if (targetIdx >= 0 && targetIdx < totalRows) {
      const targetEl = document.querySelector<HTMLInputElement>(
        `[data-grid-cell="${tableId}:${targetIdx}:${colKey}"]`
      );
      if (targetEl && !targetEl.disabled) {
        e.preventDefault();
        targetEl.focus();
        targetEl.select();
        return true;
      }
    }
  }
  return false;
}

/**
 * Focuses a specific cell in the spreadsheet grid.
 */
export function focusGridCell(tableId: string, rowIndex: number, colKey: string): void {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(
      `[data-grid-cell="${tableId}:${rowIndex}:${colKey}"]`
    );
    if (el && !('disabled' in el && (el as HTMLInputElement).disabled)) {
      el.focus();
      if (el instanceof HTMLInputElement) el.select();
    }
  });
}

export type GridRowStatus = 'absent' | 'conflict' | 'unsaved' | 'done' | 'partial' | 'default';

/**
 * Returns row, sticky identity-cell, and first-cell left indicator bar classes
 * for Admin Time Entry tables. The left bar lives on the first `<td>` instead
 * of `<tr>` so `border-collapse` tables render it reliably on every row.
 */
export function getGridRowClasses(
  status: GridRowStatus,
  rowIndex: number
): { rowClass: string; stickyCellClass: string; indicatorCellClass: string } {
  const isOddStripe = rowIndex % 2 === 1;

  const indicatorByStatus: Record<GridRowStatus, string> = {
    absent: 'border-l-4 border-l-rose-500',
    conflict: 'border-l-4 border-l-red-500',
    unsaved: 'border-l-4 border-l-red-500',
    partial: 'border-l-4 border-l-amber-400',
    done: 'border-l-4 border-l-emerald-500',
    default: 'border-l-4 border-l-transparent',
  };

  const rowBgByStatus: Record<GridRowStatus, string> = {
    absent: 'bg-rose-50/45 dark:bg-rose-500/10',
    conflict: 'bg-red-50/40 dark:bg-red-500/10',
    unsaved: isOddStripe
      ? 'bg-slate-50/85 dark:bg-obsidian-850/60'
      : 'bg-white dark:bg-obsidian-900',
    partial: 'bg-amber-50/35 dark:bg-amber-500/10',
    done: isOddStripe
      ? 'bg-slate-50/85 dark:bg-obsidian-850/60'
      : 'bg-white dark:bg-obsidian-900',
    default: isOddStripe
      ? 'bg-slate-50/85 dark:bg-obsidian-850/60'
      : 'bg-white dark:bg-obsidian-900',
  };

  // Sticky identity cells must stay opaque so horizontally scrolled columns do not bleed through.
  const stickyBgByStatus: Record<GridRowStatus, string> = {
    absent: 'bg-rose-50 dark:bg-obsidian-900',
    conflict: 'bg-red-50 dark:bg-obsidian-900',
    unsaved: isOddStripe
      ? 'bg-slate-50 dark:bg-obsidian-850'
      : 'bg-white dark:bg-obsidian-900',
    partial: 'bg-amber-50 dark:bg-obsidian-900',
    done: isOddStripe
      ? 'bg-slate-50 dark:bg-obsidian-850'
      : 'bg-white dark:bg-obsidian-900',
    default: isOddStripe
      ? 'bg-slate-50 dark:bg-obsidian-850'
      : 'bg-white dark:bg-obsidian-900',
  };

  return {
    rowClass: `group ${rowBgByStatus[status]} hover:bg-blue-50/75 dark:hover:bg-blue-500/15 transition-colors align-top`,
    stickyCellClass: `px-3 py-2 sticky left-0 z-10 ${stickyBgByStatus[status]} group-hover:bg-blue-50 dark:group-hover:bg-obsidian-800 border-r border-slate-200 dark:border-obsidian-700 transition-colors`,
    indicatorCellClass: indicatorByStatus[status],
  };
}

// ── Per-row save snapshot signatures ────────────────────────────────────────
// Ignore empty placeholder splits (added automatically for UX) so untouched
// rows match their loaded backend snapshot and never show false unsaved bars.

export function buildLaborRowSignature(l: LaborerEntry): string {
  const activities = (l.activities || [])
    .filter((a) => Boolean(a.activityCode?.trim() || Number(a.hours) > 0 || a.chargedBusinessPartnerId))
    .map((a) => [
      (a.activityCode || '').trim().toUpperCase(),
      Math.round((Number(a.hours) || 0) * 100) / 100,
      a.chargedBusinessPartnerId || '',
    ]);
  return JSON.stringify([
    Boolean(l.isAbsent),
    (l.inTime || '').trim(),
    (l.outTime || '').trim(),
    Math.round((Number(l.additionalHours) || 0) * 100) / 100,
    activities,
  ]);
}

export function hasLaborRowInput(l: LaborerEntry): boolean {
  return Boolean(
    l.isAbsent ||
      l.inTime ||
      l.outTime ||
      (Number(l.additionalHours) || 0) > 0 ||
      (l.activities || []).some((a) =>
        Boolean(a.activityCode?.trim() || Number(a.hours) > 0 || a.chargedBusinessPartnerId)
      )
  );
}

export function buildOperatorRowSignature(o: OperatorEntry): string {
  const splits = (o.equipmentSplits || [])
    .filter((s) => Boolean(s.equipmentId && s.equipmentId !== 'ZXQOPRIDLE') || Number(s.hours) > 0)
    .map((s) => [s.equipmentId || '', Math.round((Number(s.hours) || 0) * 100) / 100]);
  return JSON.stringify([
    (o.inTime || '').trim(),
    (o.outTime || '').trim(),
    Math.round((Number(o.additionalHours) || 0) * 100) / 100,
    (o.notes || '').trim(),
    splits,
  ]);
}

export function hasOperatorRowInput(o: OperatorEntry): boolean {
  return Boolean(
    o.inTime ||
      o.outTime ||
      (Number(o.additionalHours) || 0) > 0 ||
      (o.notes || '').trim() ||
      (o.equipmentSplits || []).some((s) => Boolean(s.equipmentId || Number(s.hours) > 0))
  );
}

export function buildEquipmentRowSignature(e: EquipmentLogEntry): string {
  const round5 = (n: unknown) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.round(v * 100000) / 100000 : 0;
  };
  const splits = (e.activitySplits || [])
    .filter((s) => Boolean(s.activityCode?.trim() || Number(s.utilization) > 0))
    .map((s) => [(s.activityCode || '').trim().toUpperCase(), round5(s.utilization)]);
  return JSON.stringify([
    round5(e.daysValue),
    round5(e.hoursValue),
    round5(e.extraHoursValue),
    round5(e.areaValue),
    round5(e.tonValue),
    round5(e.tripValue),
    round5(e.totalMileage),
    round5(e.startMeter),
    round5(e.endMeter),
    round5(e.startMileage),
    round5(e.endMileage),
    round5(e.fuelIssuedLiters),
    (e.remarks || '').trim(),
    e.operatorId || '',
    splits,
  ]);
}

export function hasEquipmentRowInput(e: EquipmentLogEntry): boolean {
  return Boolean(
    (Number(e.daysValue) || 0) > 0 ||
      (Number(e.hoursValue) || 0) > 0 ||
      (Number(e.extraHoursValue) || 0) > 0 ||
      (Number(e.areaValue) || 0) > 0 ||
      (Number(e.tonValue) || 0) > 0 ||
      (Number(e.tripValue) || 0) > 0 ||
      (Number(e.totalMileage) || 0) > 0 ||
      (Number(e.fuelIssuedLiters) || 0) > 0 ||
      (e.remarks || '').trim() ||
      (e.activitySplits || []).some((s) => Boolean(s.activityCode?.trim() || Number(s.utilization) > 0))
  );
}

export interface QuickTimePreset {
  inTime: string;
  outTime: string;
  label: string;
  isUsual: boolean;
  count?: number;
}

const DEFAULT_QUICK_TIME_PAIRS: ReadonlyArray<{ inTime: string; outTime: string }> = [
  { inTime: '07:00', outTime: '17:00' },
  { inTime: '08:00', outTime: '17:00' },
];

function formatCompactTime(hhmm: string): string {
  const [hh, mm] = hhmm.split(':');
  if (!mm || mm === '00') return hh;
  return `${hh}:${mm}`;
}

/**
 * Returns up to 2 quick-fill (inTime, outTime) presets for an employee,
 * prioritizing their most frequently recorded historical pairs and falling back
 * to standard 07–17 / 08–17 shifts when history has fewer than 2 entries.
 */
export function getQuickTimePresets(
  usualTimePairs?: Array<{ inTime: string; outTime: string; count?: number }>
): QuickTimePreset[] {
  const presets: QuickTimePreset[] = [];
  const seen = new Set<string>();

  for (const pair of usualTimePairs || []) {
    if (presets.length >= 2) break;
    const inTime = (pair.inTime || '').trim();
    const outTime = (pair.outTime || '').trim();
    if (!inTime || !outTime) continue;
    const key = `${inTime}-${outTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    presets.push({
      inTime,
      outTime,
      label: `${formatCompactTime(inTime)}–${formatCompactTime(outTime)}`,
      isUsual: true,
      count: pair.count,
    });
  }

  for (const def of DEFAULT_QUICK_TIME_PAIRS) {
    if (presets.length >= 2) break;
    const key = `${def.inTime}-${def.outTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    presets.push({
      inTime: def.inTime,
      outTime: def.outTime,
      label: `${formatCompactTime(def.inTime)}–${formatCompactTime(def.outTime)}`,
      isUsual: false,
    });
  }

  return presets;
}
