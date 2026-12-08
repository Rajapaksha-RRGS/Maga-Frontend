export interface SiteMealPolicy {
  lunchBreakEnabled: boolean;
  lunchStartTime: string;
  lunchEndTime: string;
  lunchDuration: number;
  dinnerBreakEnabled: boolean;
  dinnerStartTime: string;
  dinnerEndTime: string;
  dinnerDuration: number;
}

export interface AlreadyDeductedMeals {
  lunch?: boolean;
  dinner?: boolean;
}

export const DEFAULT_MEAL_POLICY: SiteMealPolicy = {
  lunchBreakEnabled: true,
  lunchStartTime: '12:00',
  lunchEndTime: '13:00',
  lunchDuration: 1.0,
  dinnerBreakEnabled: true,
  dinnerStartTime: '22:00',
  dinnerEndTime: '23:00',
  dinnerDuration: 1.0,
};

export function round2(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function toFiniteNumber(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Strictly parses a 24-hour "HH:mm" string into minutes from 00:00.
 * Returns null if the string is missing or malformed.
 */
export function parseHHmmToMinutes(timeStr?: string | null): number | null {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const clean = timeStr.trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

function parseWindowBound(timeStr: string | undefined, fallbackHour: number, fallbackMin = 0): number {
  const parsed = parseHHmmToMinutes(timeStr);
  return parsed !== null ? parsed : fallbackHour * 60 + fallbackMin;
}

/**
 * Checks whether two shifts [inA, outA] and [inB, outB] overlap in time.
 * Supports overnight shifts (out <= in -> out + 1440) and permits touching boundaries
 * (e.g. 07:00-12:00 and 12:00-17:00 or 13:00-18:00 do NOT overlap).
 */
export function doShiftsOverlap(
  inA?: string | null,
  outA?: string | null,
  inB?: string | null,
  outB?: string | null
): boolean {
  const startA = parseHHmmToMinutes(inA);
  const endARaw = parseHHmmToMinutes(outA);
  const startB = parseHHmmToMinutes(inB);
  const endBRaw = parseHHmmToMinutes(outB);

  if (startA === null || endARaw === null || startB === null || endBRaw === null) {
    return false;
  }

  const endA = endARaw <= startA ? endARaw + 24 * 60 : endARaw;
  const endB = endBRaw <= startB ? endBRaw + 24 * 60 : endBRaw;

  return startA < endB && endA > startB;
}

/**
 * Checks whether a single clock check-in time falls strictly inside an existing shift interval,
 * or equals an already open check-in's start time.
 */
export function doesCheckInConflict(
  inTime: string,
  otherInTime?: string | null,
  otherOutTime?: string | null
): boolean {
  const targetStart = parseHHmmToMinutes(inTime);
  const otherStart = parseHHmmToMinutes(otherInTime);
  if (targetStart === null || otherStart === null) return false;

  const otherEndRaw = parseHHmmToMinutes(otherOutTime);
  if (otherEndRaw === null) {
    // Another supervisor has an open check-in with no outTime yet; block identical check-in time
    return targetStart === otherStart;
  }

  const otherEnd = otherEndRaw <= otherStart ? otherEndRaw + 24 * 60 : otherEndRaw;
  // Touching the exact end time (e.g. checking in at 12:00 when other ended at 12:00) is allowed
  return targetStart >= otherStart && targetStart < otherEnd;
}

/**
 * Window Overlap Break Calculator:
 * Deducts project-configured lunch and/or dinner breaks based on actual shift times,
 * while guaranteeing each meal window is deducted at most once per worker per day.
 */
export function computeBreakHoursAndSnapshots(
  inTime?: string | null,
  outTime?: string | null,
  policy: SiteMealPolicy = DEFAULT_MEAL_POLICY,
  alreadyDeducted?: AlreadyDeductedMeals
): { breakHours: number; isLunchDeducted: boolean; isDinnerDeducted: boolean } {
  const inMins = parseHHmmToMinutes(inTime);
  const outMins = parseHHmmToMinutes(outTime);
  if (inMins === null || outMins === null) {
    return { breakHours: 0, isLunchDeducted: false, isDinnerDeducted: false };
  }

  let grossMins = outMins - inMins;
  if (grossMins <= 0) grossMins += 24 * 60;

  const lunchStart = parseWindowBound(policy.lunchStartTime, 12, 0);
  const lunchEnd = parseWindowBound(policy.lunchEndTime, 13, 0);
  const dinnerStart = parseWindowBound(policy.dinnerStartTime, 22, 0);
  const dinnerEnd = parseWindowBound(policy.dinnerEndTime, 23, 0);

  const calcWindowOverlap = (wStart: number, wEnd: number): number => {
    if (wEnd <= wStart) {
      // Overnight meal window
      const shiftEnd = outMins <= inMins ? outMins + 1440 : outMins;
      const seg1 = Math.max(0, Math.min(shiftEnd, wEnd + 1440) - Math.max(inMins, wStart));
      const seg2 = Math.max(0, Math.min(shiftEnd, wEnd) - Math.max(inMins, 0));
      return seg1 + seg2;
    }
    if (outMins > inMins) {
      const overlapStart = Math.max(inMins, wStart);
      const overlapEnd = Math.min(outMins, wEnd);
      return Math.max(0, overlapEnd - overlapStart);
    }
    const seg1Overlap = Math.max(0, Math.min(1440, wEnd) - Math.max(inMins, wStart));
    const seg2Overlap = Math.max(0, Math.min(outMins, wEnd) - Math.max(0, wStart));
    return seg1Overlap + seg2Overlap;
  };

  let isLunchDeducted = false;
  let isDinnerDeducted = false;
  let totalBreak = 0;

  if (policy.lunchBreakEnabled && !alreadyDeducted?.lunch) {
    const lunchOverlap = calcWindowOverlap(lunchStart, lunchEnd);
    if (lunchOverlap > 0) {
      isLunchDeducted = true;
      totalBreak += toFiniteNumber(policy.lunchDuration, 1.0);
    }
  }

  if (policy.dinnerBreakEnabled && !alreadyDeducted?.dinner) {
    const dinnerOverlap = calcWindowOverlap(dinnerStart, dinnerEnd);
    if (dinnerOverlap > 0) {
      isDinnerDeducted = true;
      totalBreak += toFiniteNumber(policy.dinnerDuration, 1.0);
    }
  }

  const grossHours = grossMins / 60;
  totalBreak = Math.min(totalBreak, grossHours);

  return {
    breakHours: round2(totalBreak),
    isLunchDeducted,
    isDinnerDeducted,
  };
}

/**
 * Day-level Payroll & Overtime Breakdown:
 * Single source of truth for converting total effective shift hours on a day
 * into regular/normal hours, overtime hours, and payroll days worked.
 */
export function computeDailyPayrollBreakdown(
  totalShiftHours: number,
  standardHoursCap: number,
  isAllOvertime: boolean,
  isSaturday?: boolean,
  isExternal?: boolean
): { regularHours: number; otHours: number; daysWorked: number } {
  const safeShift = Math.max(0, round2(totalShiftHours));
  if (safeShift <= 0) {
    return { regularHours: 0, otHours: 0, daysWorked: 0 };
  }

  const isSat = Boolean(isSaturday || standardHoursCap === 5.5);

  if (isAllOvertime) {
    return { regularHours: 0, otHours: safeShift, daysWorked: 0 };
  }
  if (isExternal) {
    const cap = isSat ? 5.5 : 8.0;
    return {
      regularHours: Math.min(safeShift, cap),
      otHours: safeShift > cap ? round2(safeShift - cap) : 0,
      daysWorked: 0,
    };
  }
  if (isSat) {
    return {
      regularHours: Math.min(safeShift, 5.5),
      otHours: round2(safeShift - 5.5),
      daysWorked: 1.0,
    };
  }
  if (safeShift > 6.0) {
    return {
      regularHours: Math.min(safeShift, 8.0),
      otHours: round2(safeShift - 8.0),
      daysWorked: 1.0,
    };
  }
  return {
    regularHours: Math.min(safeShift, 4.0),
    otHours: round2(safeShift - 4.0),
    daysWorked: 0.5,
  };
}

/**
 * Calculates gross shift hours, meal break hours, net shift hours, overtime, and regular hours.
 */
export function calculateShiftAndOvertime(
  inTime: string,
  outTime: string,
  standardHoursCap: number,
  isAllOvertime: boolean,
  isSaturday?: boolean,
  isExternal?: boolean,
  policy: SiteMealPolicy = DEFAULT_MEAL_POLICY,
  additionalHours: number = 0,
  alreadyDeducted?: AlreadyDeductedMeals
): {
  shiftHours: number;
  otHours: number;
  breakHours: number;
  regularHours: number;
  daysWorked: number;
  isLunchDeducted: boolean;
  isDinnerDeducted: boolean;
  additionalHours: number;
  grossHours: number;
} {
  const inMins = parseHHmmToMinutes(inTime);
  const outMins = parseHHmmToMinutes(outTime);
  if (inMins === null || outMins === null) {
    return {
      shiftHours: 0,
      otHours: 0,
      breakHours: 0,
      regularHours: 0,
      daysWorked: 0,
      isLunchDeducted: false,
      isDinnerDeducted: false,
      additionalHours: 0,
      grossHours: 0,
    };
  }

  let diff = outMins - inMins;
  if (diff <= 0) diff += 24 * 60;

  const safeAdd = Math.max(0, toFiniteNumber(additionalHours, 0));
  const grossHours = round2(diff / 60);
  const { breakHours, isLunchDeducted, isDinnerDeducted } = computeBreakHoursAndSnapshots(
    inTime,
    outTime,
    policy,
    alreadyDeducted
  );
  const rawShiftHours = Math.max(0, round2(grossHours - breakHours));
  const shiftHours = Math.max(0, round2(rawShiftHours + safeAdd));

  if (shiftHours <= 0) {
    return {
      shiftHours: 0,
      otHours: 0,
      breakHours,
      regularHours: 0,
      daysWorked: 0,
      isLunchDeducted,
      isDinnerDeducted,
      additionalHours: 0,
      grossHours,
    };
  }

  const { regularHours, otHours, daysWorked } = computeDailyPayrollBreakdown(
    shiftHours,
    standardHoursCap,
    isAllOvertime,
    isSaturday,
    isExternal
  );

  return {
    shiftHours,
    otHours,
    breakHours,
    regularHours,
    daysWorked,
    isLunchDeducted,
    isDinnerDeducted,
    additionalHours: safeAdd,
    grossHours,
  };
}

/**
 * Computes exact ZIDLE hours needed so allocated activities + ZIDLE === shiftHours.
 */
export function computeZidleTargetHours(
  shiftHours: number,
  splits: Array<{ hours: unknown; code?: string | null }>
): { nonZidleHours: number; existingZidleHours: number; targetZidleHours: number } {
  let nonZidleHours = 0;
  let existingZidleHours = 0;
  for (const s of splits) {
    const h = Math.max(0, toFiniteNumber(s.hours, 0));
    if (String(s.code || '').trim().toUpperCase() === 'ZIDLE') {
      existingZidleHours = round2(existingZidleHours + h);
    } else {
      nonZidleHours = round2(nonZidleHours + h);
    }
  }
  const safeShift = Math.max(0, round2(shiftHours));
  const targetZidleHours = safeShift > nonZidleHours ? round2(safeShift - nonZidleHours) : 0;
  return { nonZidleHours, existingZidleHours, targetZidleHours };
}
