import prisma from '../config/prisma';
import {
  computeDailyPayrollBreakdown,
  computeBreakHoursAndSnapshots,
  parseHHmmToMinutes,
  round2,
} from '../utils/timeCalculationHelper';
import {
  isEmployeeExternal,
  isExternalBusinessPartner,
} from '../utils/tradeRateHelper';
import {
  buildRateBreakdownFromDayRows,
  computeTimeCardTotalsWithAdjustments,
  isPrismaTableMissingError,
  type WorkedDayMetricForSlab,
  type TimeCardRateSlab,
  type SerializedTimeCardAdjustment,
  type TimeCardAdjustmentsSummary,
  type TimeCardFinalTotals,
  type TimeCardAdjustmentRecord,
} from '../utils/timeCardCalculationHelper';

interface DayTypeRuleInfo {
  code: string;
  name: string;
  rateMultiplier: number;
  isAllOvertime: boolean;
  isSaturday: boolean;
  isSunday: boolean;
  standardCap: number;
  label: string;
}

function buildCalendarMapFromDays(
  calendarDays: Array<{ date: Date; dayType?: { code?: string; name?: string; rateMultiplier?: unknown } | null }>
): Map<string, DayTypeRuleInfo> {
  const map = new Map<string, DayTypeRuleInfo>();
  for (const cd of calendarDays) {
    const dateKey = cd.date.toISOString().split('T')[0];
    const code = (cd.dayType?.code || 'NORMAL').toUpperCase();
    const name = cd.dayType?.name || 'Special Day';
    const isSaturday = code === 'SATURDAY';
    const isSunday = code === 'SUNDAY';
    const isAllOvertime = isSunday || code === 'POYA' || code === 'PUBLIC_HOLIDAY' || code === 'HOLIDAY';
    map.set(dateKey, {
      code,
      name,
      rateMultiplier: Number(cd.dayType?.rateMultiplier ?? 1.5),
      isAllOvertime,
      isSaturday,
      isSunday,
      standardCap: isAllOvertime ? 0.0 : isSaturday ? 5.5 : 8.0,
      label: name,
    });
  }
  return map;
}

function resolveDayTypeRule(
  dateStr: string,
  calendarMap?: Map<string, DayTypeRuleInfo>,
  entryDayType?: { code?: string | null; name?: string | null; rateMultiplier?: unknown } | null
): DayTypeRuleInfo {
  if (entryDayType?.code) {
    const code = entryDayType.code.toUpperCase();
    const name = entryDayType.name || code;
    const isSaturday = code === 'SATURDAY';
    const isSunday = code === 'SUNDAY';
    const isAllOvertime = isSunday || code === 'POYA' || code === 'PUBLIC_HOLIDAY' || code === 'HOLIDAY';
    return {
      code,
      name,
      rateMultiplier: Number(entryDayType.rateMultiplier ?? 1.5),
      isAllOvertime,
      isSaturday,
      isSunday,
      standardCap: isAllOvertime ? 0.0 : isSaturday ? 5.5 : 8.0,
      label: name,
    };
  }

  if (calendarMap?.has(dateStr)) {
    return calendarMap.get(dateStr)!;
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = !isNaN(y) && !isNaN(m) && !isNaN(d) ? new Date(Date.UTC(y, m - 1, d)) : new Date(dateStr);
  const dow = dt.getUTCDay();

  if (dow === 0) {
    return {
      code: 'SUNDAY',
      name: 'Sunday',
      rateMultiplier: 1.5,
      isAllOvertime: true,
      isSaturday: false,
      isSunday: true,
      standardCap: 0.0,
      label: 'Sunday',
    };
  }
  if (dow === 6) {
    return {
      code: 'SATURDAY',
      name: 'Saturday',
      rateMultiplier: 1.5,
      isAllOvertime: false,
      isSaturday: true,
      isSunday: false,
      standardCap: 5.5,
      label: 'Saturday',
    };
  }
  return {
    code: 'NORMAL',
    name: 'Normal Day',
    rateMultiplier: 1.5,
    isAllOvertime: false,
    isSaturday: false,
    isSunday: false,
    standardCap: 8.0,
    label: 'Normal Day',
  };
}

interface DayEntryMetricInput {
  inTime?: string | null;
  outTime?: string | null;
  shiftHours?: unknown;
  overtimeHours?: unknown;
  breakHours?: unknown;
  isLunchDeducted?: boolean | null;
  isDinnerDeducted?: boolean | null;
}

function computeDayEntriesShiftAndBreakdown(
  dayEntries: DayEntryMetricInput[],
  dayRule: DayTypeRuleInfo,
  isExternal = false
): {
  totalWorkHours: number;
  otHours: number;
  regularHours: number;
  daysWorked: number;
} {
  if (!dayEntries || dayEntries.length === 0) {
    return { totalWorkHours: 0, otHours: 0, regularHours: 0, daysWorked: 0 };
  }

  let alreadyLunch = dayEntries.some((e) => Boolean(e.isLunchDeducted));
  let alreadyDinner = dayEntries.some((e) => Boolean(e.isDinnerDeducted));

  const perEntryWorkHours = dayEntries.map((entry) => {
    const hasShiftField = entry.shiftHours !== null && entry.shiftHours !== undefined;
    const rawShift = hasShiftField ? Number(entry.shiftHours) : NaN;
    const hasBreakField = entry.breakHours !== null && entry.breakHours !== undefined;
    const rawBreak = hasBreakField ? Number(entry.breakHours) : NaN;

    if (Number.isFinite(rawShift) && rawShift > 0) {
      return round2(rawShift);
    }
    if (Number.isFinite(rawShift) && rawShift === 0 && !entry.inTime && !entry.outTime) {
      return 0;
    }

    if (entry.inTime && entry.outTime) {
      const inMins = parseHHmmToMinutes(entry.inTime);
      const outMins = parseHHmmToMinutes(entry.outTime);
      if (inMins !== null && outMins !== null) {
        let diffMins = outMins - inMins;
        if (diffMins <= 0) diffMins += 24 * 60;
        let breakHrs = Number.isFinite(rawBreak) && rawBreak >= 0 ? rawBreak : 0;
        if (breakHrs === 0 && !Number.isFinite(rawShift)) {
          const snap = computeBreakHoursAndSnapshots(entry.inTime, entry.outTime, undefined, {
            lunch: alreadyLunch,
            dinner: alreadyDinner,
          });
          breakHrs = snap.breakHours;
          if (snap.isLunchDeducted) alreadyLunch = true;
          if (snap.isDinnerDeducted) alreadyDinner = true;
        }
        return Math.max(0, round2(diffMins / 60 - breakHrs));
      }
    }

    return 0;
  });

  const totalWorkHours = round2(perEntryWorkHours.reduce((sum, h) => sum + h, 0));

  if (dayEntries.length === 1) {
    const single = dayEntries[0];
    const hasStoredShift = single.shiftHours !== null && single.shiftHours !== undefined;
    const hasStoredOt = single.overtimeHours !== null && single.overtimeHours !== undefined;
    const breakdown = computeDailyPayrollBreakdown(
      totalWorkHours,
      dayRule.standardCap,
      dayRule.isAllOvertime,
      dayRule.isSaturday,
      isExternal
    );

    if (hasStoredShift && hasStoredOt && !dayRule.isAllOvertime && !dayRule.isSaturday && !isExternal) {
      return {
        totalWorkHours,
        otHours: round2(Number(single.overtimeHours)),
        regularHours: breakdown.regularHours,
        daysWorked: breakdown.daysWorked,
      };
    }

    return {
      totalWorkHours,
      otHours: breakdown.otHours,
      regularHours: breakdown.regularHours,
      daysWorked: breakdown.daysWorked,
    };
  }

  const breakdown = computeDailyPayrollBreakdown(
    totalWorkHours,
    dayRule.standardCap,
    dayRule.isAllOvertime,
    dayRule.isSaturday,
    isExternal
  );

  return {
    totalWorkHours,
    otHours: breakdown.otHours,
    regularHours: breakdown.regularHours,
    daysWorked: breakdown.daysWorked,
  };
}

function buildEmployeeTypeWhere(employeeType?: string) {
  if (!employeeType) return undefined;
  const val = employeeType.trim().toUpperCase();
  let tgFilter: any;
  if (val === 'INTERNAL') tgFilter = { employeeType: 'INTERNAL' as const };
  else if (val === 'FOREIGN') tgFilter = { employeeType: 'FOREIGN' as const };
  else if (val === 'SUPPLY') tgFilter = { employeeType: 'SUPPLY' as const };
  if (!tgFilter) return undefined;
  return {
    OR: [
      { tradeGroup: tgFilter },
      { corporateEmployee: { tradeGroup: tgFilter } },
    ],
  };
}

export interface CompiledTimeCardDay {
  day: number;
  date: string;
  key: string;
  inTime: string;
  outTime: string;
  daysWorked: number | null;
  otHours: number | null;
  dailyRate: number | null;
  rateChanged: boolean;
  advance: number | null;
  equipmentCode: string | null;
  isOffMonth: boolean;
}

export interface CompiledTimeCard {
  employeeId: string;
  employeeCode: string;
  callingName: string;
  fullName: string;
  trade: string;
  nicNo: string;
  epfNo: string;
  dailyRate: number;
  hourlyOtRate: number;
  hasMultipleRates: boolean;
  rateBreakdown: TimeCardRateSlab[];
  isOperator: boolean;
  businessPartner: string;
  siteName: string;
  companyName: string;
  month: string;
  days: CompiledTimeCardDay[];
  adjustments: SerializedTimeCardAdjustment[];
  adjustmentSummary: TimeCardAdjustmentsSummary;
  totals: TimeCardFinalTotals;
}

export interface BuildTimeCardsOptions {
  projectId: string;
  month: string; // YYYY-MM
  employeeId?: string;
  employeeIds?: string[];
  workerType?: string; // 'all' | 'labor' | 'operator'
  employeeType?: string;
  businessPartnerId?: string;
  includeEmpty?: boolean; // when true, include requested employeeIds even with 0 base work
  db?: any; // optional Prisma transaction client
}

export interface BuildTimeCardsResult {
  month: string;
  monthLabel: string;
  totalCards: number;
  migrationPending: boolean;
  cards: CompiledTimeCard[];
}

export async function buildTimeCardsForProject(
  options: BuildTimeCardsOptions
): Promise<BuildTimeCardsResult> {
  const db = options.db || prisma;
  const {
    projectId,
    month: monthParam,
    employeeId,
    employeeIds,
    workerType = 'all',
    employeeType,
    businessPartnerId: bpId,
    includeEmpty = false,
  } = options;

  const [yearStr, monthNumStr] = monthParam.split('-');
  const year = parseInt(yearStr, 10);
  const monthIndex = parseInt(monthNumStr, 10) - 1;
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

  const startDate = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0));
  const endDate = new Date(Date.UTC(year, monthIndex, daysInMonth, 23, 59, 59, 999));

  // 1. Project details
  const project = await db.mF_P_Project.findUnique({
    where: { id: projectId },
    select: { projectName: true, subdomain: true, projectCode: true },
  });

  // 2. Calendar days for holiday / shutdown markings
  const calendarDays = await db.mF_P_CalendarDay.findMany({
    where: { projectId, date: { gte: startDate, lte: endDate } },
    select: {
      date: true,
      dayType: { select: { code: true, name: true, rateMultiplier: true } },
    },
  });
  const calendarMap = buildCalendarMapFromDays(calendarDays);
  const holidayDateMap = new Map<string, string>();
  for (const cd of calendarDays) {
    const dStr = cd.date.toISOString().slice(0, 10);
    const dtName = cd.dayType?.name?.toLowerCase() || '';
    if (dtName.includes('holiday') || dtName.includes('poya')) holidayDateMap.set(dStr, '*');
    else if (dtName.includes('shut')) holidayDateMap.set(dStr, '@');
  }

  // 3. Employees query
  const empWhere: any = { projectId };
  if (employeeIds && employeeIds.length > 0) {
    empWhere.id = { in: employeeIds };
  } else if (employeeId) {
    empWhere.id = employeeId;
  } else {
    empWhere.status = 'active';
  }
  if (bpId) empWhere.businessPartnerId = bpId;
  if (workerType === 'labor') empWhere.isOperator = false;
  else if (workerType === 'operator') empWhere.isOperator = true;
  const empTypeCond = buildEmployeeTypeWhere(employeeType);
  if (empTypeCond) {
    empWhere.AND = [...(empWhere.AND || []), empTypeCond];
  }

  const employees = await db.mF_P_Employee.findMany({
    where: empWhere,
    select: {
      id: true,
      callingName: true,
      isOperator: true,
      dailyRate: true,
      businessPartnerId: true,
      corporateEmployee: {
        select: {
          employeeCode: true,
          fullName: true,
          corporateBusinessPartnerId: true,
          corporateBusinessPartner: { select: { name: true, type: true } },
          nicNo: true,
          epfNo: true,
          tradeGroup: { select: { name: true, employeeType: true } },
        },
      },
      businessPartner: { select: { name: true, type: true } },
      tradeGroup: { select: { name: true, employeeType: true } },
    },
    orderBy: [{ isOperator: 'asc' }, { callingName: 'asc' }],
  });

  const targetEmpFilter =
    employeeIds && employeeIds.length > 0
      ? { in: employeeIds }
      : employeeId
      ? employeeId
      : undefined;

  // 4. Time Entries (chronological order so latest rate lookup is deterministic)
  const timeEntries = await db.mF_OP_TimeEntry.findMany({
    where: {
      projectId,
      status: { in: ['approved', 'submitted'] },
      date: { gte: startDate, lte: endDate },
      ...(targetEmpFilter ? { employeeId: targetEmpFilter } : {}),
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    select: {
      employeeId: true,
      date: true,
      inTime: true,
      outTime: true,
      breakHours: true,
      isLunchDeducted: true,
      isDinnerDeducted: true,
      shiftHours: true,
      overtimeHours: true,
      appliedDailyRate: true,
      appliedBusinessPartnerId: true,
      dailySheet: { select: { supervisorId: true } },
      equipment: {
        select: {
          corporateEquipment: {
            select: { standardEquipmentNumber: true, vehicleNo: true },
          },
        },
      },
      appliedBusinessPartner: { select: { name: true, type: true } },
      effectiveDayType: { select: { code: true, name: true, rateMultiplier: true } },
    },
  });

  // 4.1 Operator Assignments
  const opAssignments = await db.mF_OP_DailyEquipmentAssignment.findMany({
    where: {
      dailySheet: {
        projectId,
        date: { gte: startDate, lte: endDate },
      },
      ...(targetEmpFilter ? { operatorId: targetEmpFilter } : {}),
    },
    select: {
      operatorId: true,
      dailySheet: { select: { date: true } },
      equipment: {
        select: {
          corporateEquipment: {
            select: { standardEquipmentNumber: true, vehicleNo: true },
          },
        },
      },
      dailyLog: { select: { workingHours: true, netRunningHours: true } },
    },
  });

  // 4.2 Monthly Time Card Adjustments (graceful notice if migration not yet applied)
  let allAdjustments: TimeCardAdjustmentRecord[] = [];
  let migrationPending = false;
  try {
    allAdjustments = await db.mF_OP_TimeCardAdjustment.findMany({
      where: {
        projectId,
        month: monthParam,
        ...(targetEmpFilter ? { employeeId: targetEmpFilter } : {}),
      },
      orderBy: [{ createdAt: 'asc' }],
    });
  } catch (err) {
    if (isPrismaTableMissingError(err)) {
      migrationPending = true;
      console.warn(
        '[TimeCard] Table MF_L_TIME_CARD_ADJUSTMENT is not yet created. Run migration 20261221093500_add_time_card_adjustments.'
      );
    } else {
      throw err;
    }
  }

  // Group entries by employeeId + date
  const entryMap = new Map<string, Array<any>>();
  for (const te of timeEntries) {
    const dStr = te.date.toISOString().slice(0, 10);
    const key = `${te.employeeId}_${dStr}`;
    if (!entryMap.has(key)) entryMap.set(key, []);
    entryMap.get(key)!.push(te);
  }
  for (const oa of opAssignments) {
    const dStr = oa.dailySheet.date.toISOString().slice(0, 10);
    const key = `${oa.operatorId}_${dStr}`;
    if (!entryMap.has(key)) entryMap.set(key, []);
    const hours = Number(oa.dailyLog?.workingHours || oa.dailyLog?.netRunningHours || 8);
    entryMap.get(key)!.push({
      inTime: null,
      outTime: null,
      shiftHours: hours,
      overtimeHours: 0,
      equipment: oa.equipment,
    });
  }

  // Group adjustments by employeeId
  const adjByEmployee = new Map<string, TimeCardAdjustmentRecord[]>();
  for (const adj of allAdjustments) {
    if (!adjByEmployee.has(adj.employeeId)) adjByEmployee.set(adj.employeeId, []);
    adjByEmployee.get(adj.employeeId)!.push(adj);
  }

  // 5. Month display label (e.g., "Dec-26")
  const monthDateObj = new Date(Date.UTC(year, monthIndex, 1));
  const monthShort = monthDateObj.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const yearShort = String(year).slice(-2);
  const monthLabel = `${monthShort}-${yearShort}`;

  // 6. Build Time Cards
  const timeCards: CompiledTimeCard[] = [];

  for (const emp of employees) {
    // External / Supply / Foreign workers are excluded from Time Cards (Internal workers only)
    if (isEmployeeExternal(emp)) {
      continue;
    }

    const empTimeEntries = timeEntries.filter((te: any) => te.employeeId === emp.id);
    // Latest positive appliedDailyRate in the month as fallback, else MF_P_Employee.dailyRate
    let latestSnapRate = 0;
    for (let i = empTimeEntries.length - 1; i >= 0; i--) {
      const r = Number(empTimeEntries[i].appliedDailyRate || 0);
      if (r > 0) {
        latestSnapRate = r;
        break;
      }
    }
    const fallbackDailyRate = latestSnapRate > 0 ? latestSnapRate : Number(emp.dailyRate || 0);

    const latestBpEntry = [...empTimeEntries]
      .reverse()
      .find((te: any) => te.appliedBusinessPartner || te.appliedBusinessPartnerId);
    const effectiveBpName =
      latestBpEntry?.appliedBusinessPartner?.name || emp.businessPartner?.name || 'Direct';

    const days: CompiledTimeCardDay[] = [];
    const workedDayMetrics: WorkedDayMetricForSlab[] = [];
    let prevWorkedRate: number | null = null;

    for (let dayNum = 1; dayNum <= 31; dayNum++) {
      if (dayNum > daysInMonth) {
        days.push({
          day: dayNum,
          date: '',
          key: '',
          inTime: '-',
          outTime: '-',
          daysWorked: null,
          otHours: null,
          dailyRate: null,
          rateChanged: false,
          advance: null,
          equipmentCode: null,
          isOffMonth: true,
        });
        continue;
      }

      const dateObj = new Date(Date.UTC(year, monthIndex, dayNum));
      const dateStr = dateObj.toISOString().slice(0, 10);
      const dow = dateObj.getUTCDay();

      let keyMarker = '';
      if (dow === 0) keyMarker = 'X';
      else if (dow === 6) keyMarker = '\\';
      else if (holidayDateMap.has(dateStr)) keyMarker = holidayDateMap.get(dateStr)!;

      const dayEntries = entryMap.get(`${emp.id}_${dateStr}`) || [];
      let inTimeStr = '-';
      let outTimeStr = '-';
      let dayWorked = 0;
      let dayOt = 0;
      let dayDailyRate: number | null = null;
      let rateChanged = false;
      let eqCode: string | null = null;

      if (dayEntries.length > 0) {
        const sortedEntries = [...dayEntries].sort((a, b) => {
          const ma = parseHHmmToMinutes(a.inTime);
          const mb = parseHHmmToMinutes(b.inTime);
          return (ma ?? 9999) - (mb ?? 9999);
        });
        const first = sortedEntries[0];
        const inList = sortedEntries.map((e) => e.inTime).filter(Boolean) as string[];
        const outList = sortedEntries.map((e) => e.outTime).filter(Boolean) as string[];
        inTimeStr = inList.length > 0 ? inList.join(', ') : '-';
        outTimeStr = outList.length > 0 ? outList.join(', ') : '-';
        const eqCorp = sortedEntries.find((e) => e.equipment)?.equipment?.corporateEquipment;
        eqCode = eqCorp?.standardEquipmentNumber || eqCorp?.vehicleNo || null;

        const isExternalWorker =
          sortedEntries.some((e) => isExternalBusinessPartner(e.appliedBusinessPartner)) ||
          isEmployeeExternal(emp);
        const dayRule = resolveDayTypeRule(dateStr, calendarMap, first?.effectiveDayType);
        const dayBreakdown = computeDayEntriesShiftAndBreakdown(
          sortedEntries,
          dayRule,
          isExternalWorker
        );

        dayWorked = round2(dayBreakdown.daysWorked);
        dayOt = round2(dayBreakdown.otHours);

        const daySnapEntry = sortedEntries.find(
          (e) => e.appliedDailyRate !== null && Number(e.appliedDailyRate) > 0
        );
        const effectiveRate = round2(
          daySnapEntry ? Number(daySnapEntry.appliedDailyRate) : fallbackDailyRate
        );
        const dayOtRate = round2((effectiveRate / 8) * dayRule.rateMultiplier);
        const dayBasicPay = round2(dayWorked * effectiveRate);
        const dayOtPay = round2(dayOt * dayOtRate);

        if (dayWorked > 0 || dayOt > 0) {
          dayDailyRate = effectiveRate;
          if (prevWorkedRate !== null && Math.abs(prevWorkedRate - effectiveRate) > 0.005) {
            rateChanged = true;
          }
          prevWorkedRate = effectiveRate;

          workedDayMetrics.push({
            date: dateStr,
            day: dayNum,
            dailyRate: effectiveRate,
            daysWorked: dayWorked,
            basicPay: dayBasicPay,
            otHours: dayOt,
            otPay: dayOtPay,
            rateMultiplier: dayRule.rateMultiplier,
          });
        }
      }

      days.push({
        day: dayNum,
        date: dateStr,
        key: keyMarker,
        inTime: inTimeStr,
        outTime: outTimeStr,
        daysWorked: dayWorked > 0 ? dayWorked : null,
        otHours: dayOt > 0 ? dayOt : null,
        dailyRate: dayDailyRate,
        rateChanged,
        advance: null,
        equipmentCode: eqCode,
        isOffMonth: false,
      });
    }

    // Stage 1: Rate-slab base breakdown
    const { rateBreakdown, hasMultipleRates, primaryDailyRate, primaryOtRate15x, base } =
      buildRateBreakdownFromDayRows(workedDayMetrics, fallbackDailyRate);

    const empAdjustments = adjByEmployee.get(emp.id) || [];

    // Include workers who have worked days OR OT hours (fixes Sunday/Poya & External omission!) OR adjustments
    if (
      !includeEmpty &&
      base.totalDays <= 0 &&
      base.totalOtHours <= 0 &&
      empAdjustments.length === 0
    ) {
      continue;
    }

    // Stage 2: Apply approved adjustments on top of Stage 1 base
    const { adjustments, adjustmentSummary, totals } = computeTimeCardTotalsWithAdjustments(
      base,
      empAdjustments
    );

    const corp = emp.corporateEmployee;

    timeCards.push({
      employeeId: emp.id,
      employeeCode: corp.employeeCode || emp.id.slice(0, 6),
      callingName: emp.callingName || corp.fullName || '—',
      fullName: corp.fullName || emp.callingName || '—',
      trade: emp.tradeGroup?.name || (emp.isOperator ? 'Operator' : 'General'),
      nicNo: corp.nicNo || '—',
      epfNo: corp.epfNo || '0',
      dailyRate: primaryDailyRate,
      hourlyOtRate: primaryOtRate15x,
      hasMultipleRates,
      rateBreakdown,
      isOperator: emp.isOperator,
      businessPartner: effectiveBpName,
      siteName: project?.projectName ? `${project.projectName}` : 'Main Project Site',
      companyName: 'Maga Engineering (Pvt) Ltd.',
      month: monthLabel,
      days,
      adjustments,
      adjustmentSummary,
      totals,
    });
  }

  return {
    month: monthParam,
    monthLabel,
    totalCards: timeCards.length,
    migrationPending,
    cards: timeCards,
  };
}
