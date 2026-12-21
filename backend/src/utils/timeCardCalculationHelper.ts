import { round2 } from './timeCalculationHelper';

export type AdjustmentType = 'OT_HOURS' | 'AMOUNT';
export type AdjustmentDirection = 'ADD' | 'DEDUCT';
export type AdjustmentScope = 'SINGLE' | 'BULK';
export type AdjustmentStatus = 'APPROVED' | 'REVERSED';

export type AdjustmentCategory =
  | 'OT_ADJUSTMENT'
  | 'ALLOWANCE'
  | 'OTHER_EARNING'
  | 'DEDUCTION_ADVANCE'
  | 'DEDUCTION_EPF'
  | 'DEDUCTION_LOAN'
  | 'DEDUCTION_MESS'
  | 'DEDUCTION_ADVANCE_OTHER_SITE'
  | 'DEDUCTION_FESTIVAL'
  | 'DEDUCTION_OTHER';

export const ALLOWED_ADD_AMOUNT_CATEGORIES: ReadonlySet<string> = new Set([
  'ALLOWANCE',
  'OTHER_EARNING',
]);

export const ALLOWED_DEDUCT_AMOUNT_CATEGORIES: ReadonlySet<string> = new Set([
  'DEDUCTION_ADVANCE',
  'DEDUCTION_EPF',
  'DEDUCTION_LOAN',
  'DEDUCTION_MESS',
  'DEDUCTION_ADVANCE_OTHER_SITE',
  'DEDUCTION_FESTIVAL',
  'DEDUCTION_OTHER',
]);

export interface WorkedDayMetricForSlab {
  date: string; // YYYY-MM-DD
  day: number;  // 1..31
  dailyRate: number;
  daysWorked: number;
  basicPay: number;
  otHours: number;
  otPay: number;
  rateMultiplier: number;
}

export interface TimeCardRateSlab {
  dailyRate: number;
  otRate15x: number;
  days: number;
  basicPay: number;
  otHours: number;
  otPay: number;
  firstDate: string;
  lastDate: string;
  dateRangeLabel: string;
  hasVariableMultiplier: boolean;
}

export interface TimeCardAdjustmentRecord {
  id: string;
  projectId: string;
  month: string;
  employeeId: string;
  scope: string;
  batchId: string;
  adjustmentType: string;
  direction: string;
  category: string;
  requestedValue: unknown;
  appliedValue: unknown;
  skippedValue: unknown;
  wasCapped: boolean;
  appliedRate: unknown;
  computedAmount: unknown;
  baseRateSource: unknown;
  isFlatRateOverride: boolean;
  reason: string;
  status: string;
  reversalReason?: string | null;
  createdById?: string | null;
  createdByName?: string | null;
  reversedById?: string | null;
  reversedByName?: string | null;
  reversedAt?: Date | string | null;
  createdAt: Date | string;
}

export interface SerializedTimeCardAdjustment {
  id: string;
  projectId: string;
  month: string;
  employeeId: string;
  scope: AdjustmentScope;
  batchId: string;
  adjustmentType: AdjustmentType;
  direction: AdjustmentDirection;
  category: AdjustmentCategory;
  requestedValue: number;
  appliedValue: number;
  skippedValue: number;
  wasCapped: boolean;
  appliedRate: number | null;
  computedAmount: number;
  baseRateSource: number | null;
  isFlatRateOverride: boolean;
  reason: string;
  status: AdjustmentStatus;
  reversalReason: string | null;
  createdByName: string | null;
  reversedByName: string | null;
  reversedAt: string | null;
  createdAt: string;
}

export interface TimeCardDeductionsBreakdown {
  advances: number;
  epf: number;
  loans: number;
  messAdvances: number;
  advancesOtherSite: number;
  festivalAdvances: number;
  others: number;
  total: number;
}

export interface TimeCardBaseSummary {
  totalDays: number;
  totalOtHours: number;
  basicPay: number;
  otPay: number;
  grossPay: number;
}

export interface TimeCardAdjustmentsSummary {
  activeCount: number;
  reversedCount: number;
  otAddHours: number;
  otDeductHours: number;
  netOtHours: number;
  otAddPay: number;
  otDeductPay: number;
  netOtPay: number;
  allowances: number;
  otherEarnings: number;
  totalDeductions: number;
  netAmountImpact: number;
}

export interface TimeCardFinalTotals {
  totalDays: number;
  totalOtHours: number;
  baseDays: number;
  baseOtHours: number;
  baseBasicPay: number;
  baseOtPay: number;
  baseGrossPay: number;
  basicPay: number;
  otPay: number;
  otAdjustmentHours: number;
  otAdjustmentPay: number;
  allowances: number;
  otherEarnings: number;
  grossPay: number;
  deductions: TimeCardDeductionsBreakdown;
  rawNetPay: number;
  netPay: number;
  excessDeduction: number;
  isNetPayCapped: boolean;
}

/**
 * Standard normal 1.5x hourly OT rate formula used for Time Card adjustments.
 */
export function computeNormalOtRate15x(dailyRate: number): number {
  const safeRate = Number.isFinite(dailyRate) && dailyRate > 0 ? dailyRate : 0;
  return round2((safeRate / 8) * 1.5);
}

/**
 * Formats a sorted list of day-of-month integers into compact ranges (e.g. [1,2,3,16,17] -> "01-03, 16-17").
 */
export function formatDayRanges(days: number[]): string {
  if (!days || days.length === 0) return '';
  const uniqueSorted = Array.from(new Set(days)).sort((a, b) => a - b);
  const pad = (n: number) => String(n).padStart(2, '0');
  const ranges: string[] = [];
  let start = uniqueSorted[0];
  let end = uniqueSorted[0];

  for (let i = 1; i < uniqueSorted.length; i++) {
    const curr = uniqueSorted[i];
    if (curr === end + 1) {
      end = curr;
    } else {
      ranges.push(start === end ? pad(start) : `${pad(start)}–${pad(end)}`);
      start = curr;
      end = curr;
    }
  }
  ranges.push(start === end ? pad(start) : `${pad(start)}–${pad(end)}`);
  return ranges.join(', ');
}

/**
 * Stage 1: Groups actual worked days chronologically by daily rate slab.
 * Guarantees sum(slabs.basicPay) == baseBasicPay and sum(slabs.otPay) == baseOtPay.
 */
export function buildRateBreakdownFromDayRows(
  dayRows: WorkedDayMetricForSlab[],
  fallbackDailyRate: number
): {
  rateBreakdown: TimeCardRateSlab[];
  hasMultipleRates: boolean;
  primaryDailyRate: number;
  primaryOtRate15x: number;
  base: TimeCardBaseSummary;
} {
  const sorted = [...dayRows]
    .filter((d) => d.daysWorked > 0 || d.otHours > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const slabMap = new Map<
    string,
    {
      dailyRate: number;
      days: number;
      basicPay: number;
      otHours: number;
      otPay: number;
      firstDate: string;
      lastDate: string;
      dayNumbers: number[];
      hasVariableMultiplier: boolean;
    }
  >();

  let totalDays = 0;
  let totalBasicPay = 0;
  let totalOtHours = 0;
  let totalOtPay = 0;

  for (const row of sorted) {
    const normalizedRate = round2(row.dailyRate);
    const key = normalizedRate.toFixed(2);
    if (!slabMap.has(key)) {
      slabMap.set(key, {
        dailyRate: normalizedRate,
        days: 0,
        basicPay: 0,
        otHours: 0,
        otPay: 0,
        firstDate: row.date,
        lastDate: row.date,
        dayNumbers: [],
        hasVariableMultiplier: false,
      });
    }
    const slab = slabMap.get(key)!;
    slab.days = round2(slab.days + row.daysWorked);
    slab.basicPay = round2(slab.basicPay + row.basicPay);
    slab.otHours = round2(slab.otHours + row.otHours);
    slab.otPay = round2(slab.otPay + row.otPay);
    if (row.date < slab.firstDate) slab.firstDate = row.date;
    if (row.date > slab.lastDate) slab.lastDate = row.date;
    slab.dayNumbers.push(row.day);
    if (row.otHours > 0 && Math.abs(row.rateMultiplier - 1.5) > 0.001) {
      slab.hasVariableMultiplier = true;
    }

    totalDays = round2(totalDays + row.daysWorked);
    totalBasicPay = round2(totalBasicPay + row.basicPay);
    totalOtHours = round2(totalOtHours + row.otHours);
    totalOtPay = round2(totalOtPay + row.otPay);
  }

  const rateBreakdown: TimeCardRateSlab[] = Array.from(slabMap.values())
    .sort((a, b) => a.firstDate.localeCompare(b.firstDate))
    .map((s) => ({
      dailyRate: s.dailyRate,
      otRate15x: computeNormalOtRate15x(s.dailyRate),
      days: s.days,
      basicPay: s.basicPay,
      otHours: s.otHours,
      otPay: s.otPay,
      firstDate: s.firstDate,
      lastDate: s.lastDate,
      dateRangeLabel: formatDayRanges(s.dayNumbers),
      hasVariableMultiplier: s.hasVariableMultiplier,
    }));

  // Use the latest worked day's daily rate as the primary rate (so mid-month raises apply cleanly)
  const latestWorkedRate = sorted.length > 0 ? round2(sorted[sorted.length - 1].dailyRate) : 0;
  const primaryDailyRate = latestWorkedRate > 0 ? latestWorkedRate : round2(Math.max(0, fallbackDailyRate));
  const primaryOtRate15x = computeNormalOtRate15x(primaryDailyRate);

  return {
    rateBreakdown,
    hasMultipleRates: rateBreakdown.length > 1,
    primaryDailyRate,
    primaryOtRate15x,
    base: {
      totalDays,
      totalOtHours,
      basicPay: totalBasicPay,
      otPay: totalOtPay,
      grossPay: round2(totalBasicPay + totalOtPay),
    },
  };
}

export function serializeTimeCardAdjustment(
  rec: TimeCardAdjustmentRecord
): SerializedTimeCardAdjustment {
  return {
    id: rec.id,
    projectId: rec.projectId,
    month: rec.month,
    employeeId: rec.employeeId,
    scope: rec.scope === 'BULK' ? 'BULK' : 'SINGLE',
    batchId: rec.batchId,
    adjustmentType: rec.adjustmentType === 'OT_HOURS' ? 'OT_HOURS' : 'AMOUNT',
    direction: rec.direction === 'DEDUCT' ? 'DEDUCT' : 'ADD',
    category: rec.category as AdjustmentCategory,
    requestedValue: round2(Number(rec.requestedValue || 0)),
    appliedValue: round2(Number(rec.appliedValue || 0)),
    skippedValue: round2(Number(rec.skippedValue || 0)),
    wasCapped: Boolean(rec.wasCapped),
    appliedRate: rec.appliedRate !== null && rec.appliedRate !== undefined ? round2(Number(rec.appliedRate)) : null,
    computedAmount: round2(Number(rec.computedAmount || 0)),
    baseRateSource:
      rec.baseRateSource !== null && rec.baseRateSource !== undefined ? round2(Number(rec.baseRateSource)) : null,
    isFlatRateOverride: Boolean(rec.isFlatRateOverride),
    reason: rec.reason,
    status: rec.status === 'REVERSED' ? 'REVERSED' : 'APPROVED',
    reversalReason: rec.reversalReason || null,
    createdByName: rec.createdByName || null,
    reversedByName: rec.reversedByName || null,
    reversedAt: rec.reversedAt ? new Date(rec.reversedAt).toISOString() : null,
    createdAt: new Date(rec.createdAt).toISOString(),
  };
}

/**
 * Computes effective OT hour adjustment with the locked rule:
 *   - Deducting below 0.00h caps strictly at 0.00h.
 *   - Monetary amount is ALWAYS computed from `appliedHours`, NEVER `requestedHours`.
 */
export function computeEffectiveOtAdjustment(
  direction: AdjustmentDirection,
  requestedHours: number,
  availableOtHours: number,
  appliedRate: number
): {
  requestedHours: number;
  appliedHours: number;
  skippedHours: number;
  wasCapped: boolean;
  computedAmount: number;
} {
  const safeReq = round2(Math.max(0, requestedHours));
  const safeAvail = round2(Math.max(0, availableOtHours));
  const safeRate = round2(Math.max(0, appliedRate));

  if (direction === 'ADD') {
    return {
      requestedHours: safeReq,
      appliedHours: safeReq,
      skippedHours: 0,
      wasCapped: false,
      computedAmount: round2(safeReq * safeRate),
    };
  }

  const appliedHours = round2(Math.min(safeReq, safeAvail));
  const skippedHours = round2(Math.max(0, safeReq - appliedHours));
  return {
    requestedHours: safeReq,
    appliedHours,
    skippedHours,
    wasCapped: skippedHours > 0,
    computedAmount: round2(appliedHours * safeRate),
  };
}

/**
 * Stage 2: Applies all APPROVED adjustments on top of Stage 1 Base earnings.
 * Guarantees Net Payable never goes below 0.00 (reports excessDeduction separately if exceeded).
 */
export function computeTimeCardTotalsWithAdjustments(
  base: TimeCardBaseSummary,
  rawAdjustments: TimeCardAdjustmentRecord[]
): {
  adjustments: SerializedTimeCardAdjustment[];
  adjustmentSummary: TimeCardAdjustmentsSummary;
  totals: TimeCardFinalTotals;
} {
  const serialized = rawAdjustments
    .map(serializeTimeCardAdjustment)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  let activeCount = 0;
  let reversedCount = 0;

  let otAddHours = 0;
  let otDeductHours = 0;
  let otAddPay = 0;
  let otDeductPay = 0;

  let allowances = 0;
  let otherEarnings = 0;

  const deductions: TimeCardDeductionsBreakdown = {
    advances: 0,
    epf: 0,
    loans: 0,
    messAdvances: 0,
    advancesOtherSite: 0,
    festivalAdvances: 0,
    others: 0,
    total: 0,
  };

  for (const adj of serialized) {
    if (adj.status === 'REVERSED') {
      reversedCount++;
      continue;
    }
    activeCount++;

    if (adj.adjustmentType === 'OT_HOURS') {
      if (adj.direction === 'ADD') {
        otAddHours = round2(otAddHours + adj.appliedValue);
        otAddPay = round2(otAddPay + adj.computedAmount);
      } else {
        otDeductHours = round2(otDeductHours + adj.appliedValue);
        otDeductPay = round2(otDeductPay + adj.computedAmount);
      }
    } else {
      // AMOUNT adjustment
      if (adj.direction === 'ADD') {
        if (adj.category === 'ALLOWANCE') {
          allowances = round2(allowances + adj.computedAmount);
        } else {
          otherEarnings = round2(otherEarnings + adj.computedAmount);
        }
      } else {
        switch (adj.category) {
          case 'DEDUCTION_ADVANCE':
            deductions.advances = round2(deductions.advances + adj.computedAmount);
            break;
          case 'DEDUCTION_EPF':
            deductions.epf = round2(deductions.epf + adj.computedAmount);
            break;
          case 'DEDUCTION_LOAN':
            deductions.loans = round2(deductions.loans + adj.computedAmount);
            break;
          case 'DEDUCTION_MESS':
            deductions.messAdvances = round2(deductions.messAdvances + adj.computedAmount);
            break;
          case 'DEDUCTION_ADVANCE_OTHER_SITE':
            deductions.advancesOtherSite = round2(deductions.advancesOtherSite + adj.computedAmount);
            break;
          case 'DEDUCTION_FESTIVAL':
            deductions.festivalAdvances = round2(deductions.festivalAdvances + adj.computedAmount);
            break;
          default:
            deductions.others = round2(deductions.others + adj.computedAmount);
            break;
        }
      }
    }
  }

  deductions.total = round2(
    deductions.advances +
      deductions.epf +
      deductions.loans +
      deductions.messAdvances +
      deductions.advancesOtherSite +
      deductions.festivalAdvances +
      deductions.others
  );

  const netOtHours = round2(otAddHours - otDeductHours);
  const netOtPay = round2(otAddPay - otDeductPay);

  // Safeguard: final OT hours and OT pay cannot drop below zero
  const finalOtHours = round2(Math.max(0, base.totalOtHours + netOtHours));
  const finalOtPay = round2(Math.max(0, base.otPay + netOtPay));

  const effectiveOtAdjPay = round2(finalOtPay - base.otPay);
  const grossPay = round2(base.basicPay + finalOtPay + allowances + otherEarnings);
  const rawNetPay = round2(grossPay - deductions.total);
  const netPay = rawNetPay < 0 ? 0 : rawNetPay;
  const excessDeduction = rawNetPay < 0 ? round2(Math.abs(rawNetPay)) : 0;

  return {
    adjustments: serialized,
    adjustmentSummary: {
      activeCount,
      reversedCount,
      otAddHours,
      otDeductHours,
      netOtHours: round2(finalOtHours - base.totalOtHours),
      otAddPay,
      otDeductPay,
      netOtPay: effectiveOtAdjPay,
      allowances,
      otherEarnings,
      totalDeductions: deductions.total,
      netAmountImpact: round2(effectiveOtAdjPay + allowances + otherEarnings - deductions.total),
    },
    totals: {
      totalDays: base.totalDays,
      totalOtHours: finalOtHours,
      baseDays: base.totalDays,
      baseOtHours: base.totalOtHours,
      baseBasicPay: base.basicPay,
      baseOtPay: base.otPay,
      baseGrossPay: base.grossPay,
      basicPay: base.basicPay,
      otPay: finalOtPay,
      otAdjustmentHours: round2(finalOtHours - base.totalOtHours),
      otAdjustmentPay: effectiveOtAdjPay,
      allowances,
      otherEarnings,
      grossPay,
      deductions,
      rawNetPay,
      netPay,
      excessDeduction,
      isNetPayCapped: rawNetPay < 0,
    },
  };
}

/**
 * Validates that a positive monetary/hour amount has at most 2 decimal places.
 */
export function parsePositiveTwoDecimals(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num <= 0) return null;
  const rounded = Math.round(num * 100) / 100;
  if (Math.abs(num - rounded) > 1e-9) return null;
  return rounded;
}

export function isValidYearMonth(month: unknown): month is string {
  if (typeof month !== 'string') return false;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month.trim());
}

export function validateAdjustmentCategory(
  adjustmentType: AdjustmentType,
  direction: AdjustmentDirection,
  rawCategory: unknown
): AdjustmentCategory | null {
  const cat = typeof rawCategory === 'string' ? rawCategory.trim().toUpperCase() : '';
  if (adjustmentType === 'OT_HOURS') {
    return cat === '' || cat === 'OT_ADJUSTMENT' ? 'OT_ADJUSTMENT' : null;
  }
  if (direction === 'ADD') {
    return ALLOWED_ADD_AMOUNT_CATEGORIES.has(cat) ? (cat as AdjustmentCategory) : null;
  }
  return ALLOWED_DEDUCT_AMOUNT_CATEGORIES.has(cat) ? (cat as AdjustmentCategory) : null;
}

export function isPrismaTableMissingError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2021'
  );
}
