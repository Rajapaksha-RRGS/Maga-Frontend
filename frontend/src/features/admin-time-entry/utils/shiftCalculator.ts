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
  type SiteMealPolicyConfig,
} from '../../supervisor/utils/timeUtils';
import type { DayType } from '../../calendar/services/calendarService';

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
      code === 'public_holiday' ||
      code === 'shutdown';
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
  isExternal: boolean = false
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

  const [inH, inM] = inTime.split(':').map(Number);
  const [outH, outM] = outTime.split(':').map(Number);
  if (isNaN(inH) || isNaN(outH)) {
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

  const inMins = inH * 60 + (inM || 0);
  const outMins = outH * 60 + (outM || 0);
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
    mealPolicy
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

  let otHours: number;
  let regularHours: number;
  let daysWorked: number;
  const isSat = dayRule.isSaturday || dayRule.standardHoursCap === 5.5;

  if (dayRule.isAllOvertime) {
    otHours = shiftHours;
    regularHours = 0;
    daysWorked = 0;
  } else if (isExternal) {
    const cap = isSat ? 5.5 : 8.0;
    regularHours = Math.min(shiftHours, cap);
    otHours = shiftHours > cap ? Math.round((shiftHours - cap) * 100) / 100 : 0;
    daysWorked = 0;
  } else if (isSat) {
    daysWorked = 1.0;
    regularHours = Math.min(shiftHours, 5.5);
    otHours = Math.round((shiftHours - 5.5) * 100) / 100;
  } else if (shiftHours > 6.0) {
    daysWorked = 1.0;
    regularHours = Math.min(shiftHours, 8.0);
    otHours = Math.round((shiftHours - 8.0) * 100) / 100;
  } else {
    daysWorked = 0.5;
    regularHours = Math.min(shiftHours, 4.0);
    otHours = Math.round((shiftHours - 4.0) * 100) / 100;
  }

  return {
    grossHours,
    breakHours,
    shiftHours,
    regularHours,
    otHours,
    daysWorked,
    isLunchDeducted,
    isDinnerDeducted,
    additionalHours: safeAdd,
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
