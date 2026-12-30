import { Request, Response } from 'express';
import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { resolveStrictProjectId, ProjectContextError } from '../utils/tenantHelper';
import { getDayTypeRulesAndId } from './calendarController';
import {
  isEmployeeExternal,
  isExternalBusinessPartner,
  isPriceModelEmployeeType,
  pickRateFromPriceModel,
  resolveSiteEmployeeDailyRate,
} from '../utils/tradeRateHelper';
import { validateEmployeesEffectiveOnSite } from '../utils/transferEffectiveHelper';

interface ProjectRateLookupContext {
  priceModel: {
    supplySkilledRate: unknown;
    supplyUnskilledRate: unknown;
    foreignSkilledRate: unknown;
    foreignUnskilledRate: unknown;
  } | null;
  internalRateMap: Map<string, number>;
}

async function loadProjectRateLookupContext(projectId: string): Promise<ProjectRateLookupContext> {
  const [priceModel, internalRates] = await Promise.all([
    prisma.mF_P_TradeRate.findUnique({ where: { projectId } }),
    prisma.mF_P_InternalTradeRate.findMany({
      where: { projectId },
      select: { tradeGroupId: true, dailyRate: true },
    }),
  ]);
  const internalRateMap = new Map<string, number>();
  for (const ir of internalRates) {
    const val = Number(ir.dailyRate);
    if (Number.isFinite(val) && val > 0) {
      internalRateMap.set(ir.tradeGroupId, val);
    }
  }
  return { priceModel, internalRateMap };
}

function resolveSnapshotEmployeeDailyRateFromContext(
  ctx: ProjectRateLookupContext,
  emp: {
    dailyRate?: unknown;
    tradeGroupId?: string | null;
    tradeGroup?: { employeeType?: string | null; skillLevel?: string | null } | null;
    corporateEmployee?: {
      dailyRate?: unknown;
      tradeGroupId?: string | null;
      tradeGroup?: { employeeType?: string | null; skillLevel?: string | null } | null;
    } | null;
  } | null
): number | null {
  if (!emp) return null;
  const siteRate = Number(emp.dailyRate || 0);
  if (siteRate > 0) return siteRate;

  const tradeGroup = emp.tradeGroup || emp.corporateEmployee?.tradeGroup || null;
  const tradeGroupId = emp.tradeGroupId || emp.corporateEmployee?.tradeGroupId || null;

  if (isPriceModelEmployeeType(tradeGroup?.employeeType)) {
    const pmRate = pickRateFromPriceModel(
      ctx.priceModel,
      tradeGroup?.employeeType,
      tradeGroup?.skillLevel
    );
    return pmRate !== null && pmRate > 0 ? pmRate : null;
  }

  if (String(tradeGroup?.employeeType || '').toUpperCase() === 'INTERNAL' && tradeGroupId) {
    const internalRate = ctx.internalRateMap.get(tradeGroupId);
    if (internalRate !== undefined && internalRate > 0) {
      return internalRate;
    }
  }

  return null;
}

async function resolveSnapshotEmployeeDailyRate(
  projectId: string,
  emp: {
    dailyRate?: unknown;
    tradeGroupId?: string | null;
    tradeGroup?: { employeeType?: string | null } | null;
    corporateEmployee?: {
      dailyRate?: unknown;
      tradeGroupId?: string | null;
      tradeGroup?: { employeeType?: string | null } | null;
    } | null;
  } | null
): Promise<number | null> {
  if (!emp) return null;
  const siteRate = Number(emp.dailyRate || 0);
  if (siteRate > 0) return siteRate;

  const resolvedRate = await resolveSiteEmployeeDailyRate(projectId, {
    dailyRate: emp.corporateEmployee?.dailyRate,
    tradeGroupId: emp.tradeGroupId || emp.corporateEmployee?.tradeGroupId || null,
    tradeGroup: emp.tradeGroup || emp.corporateEmployee?.tradeGroup || null,
  });
  return resolvedRate > 0 ? resolvedRate : null;
}

function resolveSnapshotExternalBpId(emp: any): string | null {
  if (!emp) return null;
  if (emp.businessPartnerId && isExternalBusinessPartner(emp.businessPartner)) {
    return emp.businessPartnerId;
  }
  if (
    emp.corporateEmployee?.corporateBusinessPartnerId &&
    isExternalBusinessPartner(emp.corporateEmployee?.corporateBusinessPartner)
  ) {
    return emp.corporateEmployee.corporateBusinessPartnerId;
  }
  return null;
}
import {
  SiteMealPolicy,
  AlreadyDeductedMeals,
  DEFAULT_MEAL_POLICY,
  round2,
  toFiniteNumber,
  parseHHmmToMinutes,
  doShiftsOverlap,
  doesCheckInConflict,
  computeBreakHoursAndSnapshots,
  calculateShiftAndOvertime,
  computeDailyPayrollBreakdown,
  computeZidleTargetHours,
} from '../utils/timeCalculationHelper';

// Re-export helpers for backwards compatibility
export {
  getDayTypeRulesAndId,
  SiteMealPolicy,
  AlreadyDeductedMeals,
  DEFAULT_MEAL_POLICY,
  computeBreakHoursAndSnapshots,
  calculateShiftAndOvertime,
};

// Helper: parse date to UTC midnight for date column
function parseDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

type SheetTab = 'labor' | 'operators' | 'equipment';
type SheetScope = SheetTab | 'all';

interface SheetLockFields {
  status?: string | null;
  isLocked?: boolean | null;
  laborStatus?: string | null;
  operatorStatus?: string | null;
  equipmentStatus?: string | null;
}

function normalizeScope(raw: unknown): SheetScope {
  if (raw === 'labor' || raw === 'operators' || raw === 'equipment' || raw === 'all') {
    return raw;
  }
  return 'all';
}

function isSheetLocked(sheet: { status?: string | null; isLocked?: boolean | null } | null | undefined): boolean {
  if (!sheet) return false;
  return sheet.status === 'submitted' || sheet.status === 'approved' || Boolean(sheet.isLocked);
}

function isTabLocked(sheet: SheetLockFields | null | undefined, tab: SheetTab): boolean {
  if (!sheet) return false;
  if (isSheetLocked(sheet)) return true;
  const tabStatus =
    tab === 'labor'
      ? sheet.laborStatus
      : tab === 'operators'
      ? sheet.operatorStatus
      : sheet.equipmentStatus;
  return tabStatus === 'submitted' || tabStatus === 'approved';
}

function computeOverallSheetState(
  laborStatus: string,
  operatorStatus: string,
  equipmentStatus: string
): { status: 'draft' | 'submitted' | 'approved'; isLocked: boolean } {
  const statuses = [laborStatus, operatorStatus, equipmentStatus];
  if (statuses.every((s) => s === 'approved')) {
    return { status: 'approved', isLocked: true };
  }
  if (statuses.every((s) => s === 'submitted' || s === 'approved')) {
    return { status: 'submitted', isLocked: true };
  }
  return { status: 'draft', isLocked: false };
}

/**
 * Derive user-facing workflow status across populated sheet tabs so a day with
 * e.g. only Labor entries (0 Operators, 0 Equipment) advances to submitted/approved
 * without locking out currently empty tabs unnecessarily.
 */
export function computeEffectiveSheetStatus(
  sheet: SheetLockFields,
  presence: { hasLabor: boolean; hasOperators: boolean; hasEquipment: boolean }
): 'draft' | 'submitted' | 'approved' {
  if (sheet.status === 'approved') return 'approved';
  const activeTabStatuses: string[] = [];
  if (presence.hasLabor) activeTabStatuses.push(sheet.laborStatus || sheet.status || 'draft');
  if (presence.hasOperators) activeTabStatuses.push(sheet.operatorStatus || sheet.status || 'draft');
  if (presence.hasEquipment) activeTabStatuses.push(sheet.equipmentStatus || sheet.status || 'draft');

  if (activeTabStatuses.length === 0) {
    if (sheet.status === 'approved') return 'approved';
    if (sheet.status === 'submitted' || sheet.isLocked) return 'submitted';
    return 'draft';
  }
  if (activeTabStatuses.every((s) => s === 'approved')) return 'approved';
  if (activeTabStatuses.every((s) => s === 'submitted' || s === 'approved')) return 'submitted';
  return 'draft';
}

function buildScopeEmployeeFilter(scope: 'labor' | 'operators') {
  if (scope === 'operators') {
    return {
      OR: [
        { isOperator: true },
        { corporateEmployee: { isOperator: true } },
      ],
    };
  }
  return {
    isOperator: false,
    corporateEmployee: { isOperator: false },
  };
}

async function upsertLaborActivitySplit(
  timeEntryId: string,
  activityCodeId: string,
  hours: number,
  chargedBusinessPartnerId: string | null = null,
  db: any = prisma
) {
  const existing = await db.mF_OP_LaborActivitySplit.findFirst({
    where: {
      timeEntryId,
      activityCodeId,
      chargedBusinessPartnerId,
    },
    select: { id: true },
  });

  if (existing) {
    return db.mF_OP_LaborActivitySplit.update({
      where: { id: existing.id },
      data: { hours },
    });
  }

  return db.mF_OP_LaborActivitySplit.create({
    data: {
      timeEntryId,
      activityCodeId,
      chargedBusinessPartnerId,
      hours,
    },
  });
}

// Shared precision & unit helpers for Direct Equipment Utilization Model (up to 5 decimals)
function roundUtil5(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100000) / 100000;
}

function isHoursBasedEquipmentUnit(unit?: string | null): boolean {
  const u = String(unit || '').trim().toLowerCase();
  return u === 'hrs' || u === 'hr' || u === 'hour' || u === 'hours' || u === 'ex.hrs' || u === 'exhrs';
}

function buildEquipmentUnitLookup(units: Array<{ code: string }>): (raw?: string | null) => string | null {
  const exactSet = new Set(units.map((u) => u.code));
  const lowerMap = new Map<string, string>();
  for (const u of units) lowerMap.set(u.code.toLowerCase(), u.code);
  const aliases: Record<string, string[]> = {
    day: ['day', 'days'],
    days: ['day', 'days'],
    hr: ['hrs', 'hr'],
    hrs: ['hrs', 'hr'],
    hour: ['hrs', 'hr'],
    hours: ['hrs', 'hr'],
    exhrs: ['ex.hrs'],
    'ex.hrs': ['ex.hrs'],
    mth: ['mth'],
    month: ['mth'],
    km: ['km'],
    m2: ['m2'],
  };
  return (raw?: string | null): string | null => {
    const clean = String(raw || '').trim();
    if (!clean) return null;
    if (exactSet.has(clean)) return clean;
    const lower = clean.toLowerCase();
    if (lowerMap.has(lower)) return lowerMap.get(lower)!;
    const targets = aliases[lower];
    if (targets) {
      for (const t of targets) {
        if (lowerMap.has(t)) return lowerMap.get(t)!;
      }
    }
    return null;
  };
}

export async function getSiteMealPolicy(projectId?: string | null): Promise<SiteMealPolicy> {
  if (!projectId) return DEFAULT_MEAL_POLICY;

  try {
    const proj = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: {
        lunchBreakEnabled: true,
        lunchStartTime: true,
        lunchEndTime: true,
        lunchDurationHours: true,
        dinnerBreakEnabled: true,
        dinnerStartTime: true,
        dinnerEndTime: true,
        dinnerDurationHours: true,
      },
    });

    return {
      lunchBreakEnabled: proj?.lunchBreakEnabled ?? true,
      lunchStartTime: proj?.lunchStartTime || '12:00',
      lunchEndTime: proj?.lunchEndTime || '13:00',
      lunchDuration:
        proj?.lunchDurationHours !== null && proj?.lunchDurationHours !== undefined
          ? Number(proj.lunchDurationHours)
          : 1.0,
      dinnerBreakEnabled: proj?.dinnerBreakEnabled ?? true,
      dinnerStartTime: proj?.dinnerStartTime || '22:00',
      dinnerEndTime: proj?.dinnerEndTime || '23:00',
      dinnerDuration:
        proj?.dinnerDurationHours !== null && proj?.dinnerDurationHours !== undefined
          ? Number(proj.dinnerDurationHours)
          : 1.0,
    };
  } catch {
    return DEFAULT_MEAL_POLICY;
  }
}

// Backwards-compatible helper returning total break hours
export function computeBreakHours(
  inTime?: string | null,
  outTime?: string | null,
  policy: SiteMealPolicy = DEFAULT_MEAL_POLICY,
  alreadyDeducted?: AlreadyDeductedMeals
): number {
  return computeBreakHoursAndSnapshots(inTime, outTime, policy, alreadyDeducted).breakHours;
}

function getAlreadyDeductedFromEntries(
  entries: Array<{ isLunchDeducted?: boolean | null; isDinnerDeducted?: boolean | null }>
): AlreadyDeductedMeals {
  return {
    lunch: entries.some((e) => Boolean(e.isLunchDeducted)),
    dinner: entries.some((e) => Boolean(e.isDinnerDeducted)),
  };
}

/**
 * After saving or deleting entries for an employee on a date, re-evaluates draft shifts
 * for that employee on that date so lunch/dinner breaks are deducted once across the day
 * even if an earlier supervisor shortened or removed their shift.
 */
export async function rebalanceDraftMealsForEmployeesOnDate(
  projectId: string,
  targetDate: Date,
  employeeIds: string[],
  mealPolicy: SiteMealPolicy,
  dayRules: { standardHoursCap: number; isAllOvertime: boolean; isSaturday?: boolean },
  db: any = prisma
): Promise<void> {
  if (employeeIds.length === 0) return;
  const allEntries = await db.mF_OP_TimeEntry.findMany({
    where: { projectId, date: targetDate, employeeId: { in: employeeIds } },
    select: {
      id: true,
      employeeId: true,
      inTime: true,
      outTime: true,
      additionalHours: true,
      breakHours: true,
      shiftHours: true,
      isLunchDeducted: true,
      isDinnerDeducted: true,
      status: true,
      employee: {
        select: {
          businessPartnerId: true,
          businessPartner: { select: { name: true, type: true } },
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              corporateBusinessPartnerId: true,
              corporateBusinessPartner: { select: { name: true, type: true } },
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      },
      activitySplits: {
        include: { activityCode: { select: { code: true } } },
      },
    },
    orderBy: [{ inTime: 'asc' }, { createdAt: 'asc' }],
  });

  const byEmp = new Map<string, typeof allEntries>();
  for (const e of allEntries) {
    if (!byEmp.has(e.employeeId)) byEmp.set(e.employeeId, []);
    byEmp.get(e.employeeId)!.push(e);
  }

  for (const empList of byEmp.values()) {
    let lunchUsed = empList.some((e: any) => e.status !== 'draft' && e.isLunchDeducted);
    let dinnerUsed = empList.some((e: any) => e.status !== 'draft' && e.isDinnerDeducted);

    for (const e of empList) {
      if (e.status !== 'draft' || !e.inTime || !e.outTime) continue;
      const isExt = isEmployeeExternal(e.employee);
      const calc = calculateShiftAndOvertime(
        e.inTime,
        e.outTime,
        dayRules.standardHoursCap,
        dayRules.isAllOvertime,
        dayRules.isSaturday,
        isExt,
        mealPolicy,
        toFiniteNumber(e.additionalHours, 0),
        { lunch: lunchUsed, dinner: dinnerUsed }
      );
      if (calc.isLunchDeducted) lunchUsed = true;
      if (calc.isDinnerDeducted) dinnerUsed = true;

      if (
        round2(e.breakHours) !== calc.breakHours ||
        Boolean(e.isLunchDeducted) !== calc.isLunchDeducted ||
        Boolean(e.isDinnerDeducted) !== calc.isDinnerDeducted ||
        round2(e.shiftHours) !== calc.shiftHours
      ) {
        await db.mF_OP_TimeEntry.update({
          where: { id: e.id },
          data: {
            breakHours: calc.breakHours,
            isLunchDeducted: calc.isLunchDeducted,
            isDinnerDeducted: calc.isDinnerDeducted,
            shiftHours: calc.shiftHours,
            overtimeHours: calc.otHours,
          },
        });

        // Rebalance labor activity splits if shiftHours changed
        if (Array.isArray(e.activitySplits) && e.activitySplits.length > 0 && round2(e.shiftHours) !== calc.shiftHours) {
          const zidleSplits = e.activitySplits.filter((s: any) => s.activityCode?.code?.toUpperCase() === 'ZIDLE');
          const nonZidleSplits = e.activitySplits.filter((s: any) => s.activityCode?.code?.toUpperCase() !== 'ZIDLE');
          const nonZidleSum = round2(nonZidleSplits.reduce((sum: number, s: any) => sum + Number(s.hours || 0), 0));

          if (nonZidleSum <= calc.shiftHours) {
            const newZidle = round2(calc.shiftHours - nonZidleSum);
            if (zidleSplits.length > 0) {
              if (newZidle > 0) {
                await db.mF_OP_LaborActivitySplit.update({
                  where: { id: zidleSplits[0].id },
                  data: { hours: newZidle },
                });
              } else {
                await db.mF_OP_LaborActivitySplit.deleteMany({
                  where: { id: { in: zidleSplits.map((z: any) => z.id) } },
                });
              }
            }
          } else {
            // Trim non-idle splits proportionally to fit new shiftHours and drop ZIDLE
            if (zidleSplits.length > 0) {
              await db.mF_OP_LaborActivitySplit.deleteMany({
                where: { id: { in: zidleSplits.map((z: any) => z.id) } },
              });
            }
            let allocated = 0;
            for (let i = 0; i < nonZidleSplits.length; i++) {
              const sp = nonZidleSplits[i];
              const hrs = i === nonZidleSplits.length - 1
                ? Math.max(0, round2(calc.shiftHours - allocated))
                : round2((Number(sp.hours || 0) / nonZidleSum) * calc.shiftHours);
              allocated = round2(allocated + hrs);
              await db.mF_OP_LaborActivitySplit.update({
                where: { id: sp.id },
                data: { hours: hrs },
              });
            }
          }
        }
      }
    }
  }
}

async function getOrCreateDailySheet(projectId: string, supervisorId: string, date: Date) {
  return await prisma.mF_OP_DailySheet.upsert({
    where: {
      projectId_supervisorId_date: {
        projectId,
        supervisorId,
        date,
      },
    },
    update: {},
    create: {
      projectId,
      supervisorId,
      date,
      status: 'draft',
    },
  });
}

export class ActivityCodeRequiredError extends Error {
  statusCode = 400;
  constructor(message = 'Activity code is required.') {
    super(message);
    this.name = 'ActivityCodeRequiredError';
  }
}

export async function resolveProjectActivityId(
  rawActivityId: string,
  projectId: string,
  cache?: Map<string, string>
): Promise<string> {
  if (!rawActivityId || !rawActivityId.trim()) {
    throw new ActivityCodeRequiredError('Activity code is required.');
  }

  const clean = rawActivityId.trim();
  const cacheKey = `${projectId}_${clean}`;
  if (cache && cache.has(cacheKey)) {
    return cache.get(cacheKey)!;
  }

  // 0. Dedicated resolution for ZIDLE (Idle Hours)
  if (clean.toUpperCase() === 'ZIDLE') {
    let idleAct = await prisma.mF_P_ActivityCode.findFirst({
      where: { projectId, code: { equals: 'ZIDLE', mode: 'insensitive' } },
      select: { id: true },
    });
    if (!idleAct) {
      let corpIdle = await prisma.mF_G_ActivityCode.findFirst({
        where: { code: { equals: 'ZIDLE', mode: 'insensitive' } },
      });
      if (!corpIdle) {
        corpIdle = await prisma.mF_G_ActivityCode.create({
          data: { code: 'ZIDLE', description: 'Idle / Unallocated Hours', unit: 'hrs' },
        });
      }
      idleAct = await prisma.mF_P_ActivityCode.create({
        data: {
          projectId,
          code: 'ZIDLE',
          description: 'Idle / Unallocated Hours',
          unit: 'hrs',
          corporateActivityCodeId: corpIdle.id,
        },
        select: { id: true },
      });
    }
    if (cache) cache.set(cacheKey, idleAct.id);
    return idleAct.id;
  }

  // 1. Direct match by id in MF_P_ActivityCode for this project
  const directMatch = await prisma.mF_P_ActivityCode.findFirst({
    where: { id: clean, projectId },
    select: { id: true },
  });
  if (directMatch) {
    if (cache) cache.set(cacheKey, directMatch.id);
    return directMatch.id;
  }

  // 2. Check if clean matches code in MF_P_ActivityCode for this project (case-insensitive)
  const codeMatch = await prisma.mF_P_ActivityCode.findFirst({
    where: { projectId, code: { equals: clean, mode: 'insensitive' } },
    select: { id: true },
  });
  if (codeMatch) {
    if (cache) cache.set(cacheKey, codeMatch.id);
    return codeMatch.id;
  }

  // 3. Check if clean is a corporate activity code ID (MF_G_ActivityCode)
  const corpById = await prisma.mF_G_ActivityCode.findUnique({
    where: { id: clean },
    select: { id: true, code: true, description: true, unit: true },
  });
  if (corpById) {
    let projectAct = await prisma.mF_P_ActivityCode.findFirst({
      where: { projectId, code: { equals: corpById.code, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!projectAct) {
      projectAct = await prisma.mF_P_ActivityCode.create({
        data: {
          projectId,
          code: corpById.code,
          description: corpById.description,
          unit: corpById.unit,
          corporateActivityCodeId: corpById.id,
        },
        select: { id: true },
      });
    }
    if (cache) cache.set(cacheKey, projectAct.id);
    return projectAct.id;
  }

  // 4. Check if clean matches a code in corporate activity catalog (MF_G_ActivityCode) (case-insensitive)
  const corpByCode = await prisma.mF_G_ActivityCode.findFirst({
    where: { code: { equals: clean, mode: 'insensitive' } },
    select: { id: true, code: true, description: true, unit: true },
  });
  if (corpByCode) {
    let projectAct = await prisma.mF_P_ActivityCode.findFirst({
      where: { projectId, code: { equals: corpByCode.code, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!projectAct) {
      projectAct = await prisma.mF_P_ActivityCode.create({
        data: {
          projectId,
          code: corpByCode.code,
          description: corpByCode.description,
          unit: corpByCode.unit,
          corporateActivityCodeId: corpByCode.id,
        },
        select: { id: true },
      });
    }
    if (cache) cache.set(cacheKey, projectAct.id);
    return projectAct.id;
  }

  // 5. Check if it matches an MF_P_ActivityCode ID in another project
  const anyProjectMatch = await prisma.mF_P_ActivityCode.findUnique({
    where: { id: clean },
    select: { id: true, code: true, description: true, unit: true },
  });
  if (anyProjectMatch) {
    let localAct = await prisma.mF_P_ActivityCode.findFirst({
      where: { projectId, code: { equals: anyProjectMatch.code, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!localAct) {
      localAct = await prisma.mF_P_ActivityCode.create({
        data: {
          projectId,
          code: anyProjectMatch.code,
          description: anyProjectMatch.description,
          unit: anyProjectMatch.unit,
        },
        select: { id: true },
      });
    }
    if (cache) cache.set(cacheKey, localAct.id);
    return localAct.id;
  }

  // 6. Reject unknown activity codes instead of auto-creating master catalog rows
  throw new ActivityCodeRequiredError(`Unable to resolve activity code "${clean}" for this project.`);
}

export interface UsualTimePair {
  inTime: string;
  outTime: string;
  count: number;
}

/**
 * Computes the top-N most frequently recorded (inTime, outTime) pairs per employee
 * within a project, breaking frequency ties by most recent entry date.
 */
export async function getUsualTimePairsForEmployees(
  projectId: string,
  employeeIds: string[],
  limit = 2
): Promise<Map<string, UsualTimePair[]>> {
  const result = new Map<string, UsualTimePair[]>();
  const uniqueIds = Array.from(new Set(employeeIds.filter(Boolean)));
  if (!projectId || uniqueIds.length === 0 || limit <= 0) return result;

  const grouped = await prisma.mF_OP_TimeEntry.groupBy({
    by: ['employeeId', 'inTime', 'outTime'],
    where: {
      projectId,
      employeeId: { in: uniqueIds },
      inTime: { not: null },
      outTime: { not: null },
      status: { not: 'rejected' },
    },
    _count: { _all: true },
    _max: { date: true },
  });

  const byEmployee = new Map<string, Array<{ inTime: string; outTime: string; count: number; lastDate: number }>>();

  for (const row of grouped) {
    const inTime = (row.inTime || '').trim();
    const outTime = (row.outTime || '').trim();
    if (!inTime || !outTime) continue;

    const list = byEmployee.get(row.employeeId) || [];
    list.push({
      inTime,
      outTime,
      count: row._count._all,
      lastDate: row._max.date ? row._max.date.getTime() : 0,
    });
    byEmployee.set(row.employeeId, list);
  }

  for (const [empId, pairs] of byEmployee.entries()) {
    pairs.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.lastDate - a.lastDate;
    });
    result.set(
      empId,
      pairs.slice(0, limit).map(({ inTime, outTime, count }) => ({ inTime, outTime, count }))
    );
  }

  return result;
}

// GET /api/time-entries/usual-times?employeeIds=id1,id2&supervisorId=...
export const getUsualTimePairsHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawIds = String(req.query.employeeIds || '');
    const employeeIds = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (employeeIds.length === 0) {
      res.json({});
      return;
    }

    const supervisorId = (req.query.supervisorId as string) || undefined;
    const projectId = await resolveStrictProjectId(req, supervisorId);
    const map = await getUsualTimePairsForEmployees(projectId, employeeIds);

    const payload: Record<string, UsualTimePair[]> = {};
    for (const [empId, pairs] of map.entries()) {
      payload[empId] = pairs;
    }
    res.json(payload);
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error fetching usual time pairs:', error);
    res.status(500).json({ error: 'Failed to fetch usual time pairs' });
  }
};

// 1. GET /api/time-entries/assigned — Get assigned employees for supervisor & date
export const getAssignedEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = req.query.supervisorId as string;
    const dateStr = req.query.date as string;

    if (!supervisorId || !dateStr) {
      res.json([]);
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(dateStr);
    const includeUsualTimes = req.query.includeUsualTimes !== 'false';

    // Fetch explicit assignments, recorded entries, and all date claims in parallel
    const [assignedRecords, myRecordedEntries, existingEntriesOnDate] = await Promise.all([
      prisma.mF_OP_DailyAssignment.findMany({
        where: {
          dailySheet: {
            projectId,
            supervisorId,
            date: targetDate,
          },
          employee: {
            isOperator: false,
            corporateEmployee: { isOperator: false },
          },
        },
        select: {
          id: true,
          employee: {
            select: {
              id: true,
              callingName: true,
              corporateEmployee: {
                select: {
                  employeeCode: true,
                  fullName: true,
                  isOperator: true,
                  corporateBusinessPartner: { select: { name: true, type: true } },
                },
              },
              tradeGroup: { select: { name: true } },
              businessPartner: { select: { name: true, type: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.mF_OP_TimeEntry.findMany({
        where: {
          projectId,
          date: targetDate,
          dailySheet: { supervisorId },
          employee: {
            isOperator: false,
            corporateEmployee: { isOperator: false },
          },
        },
        select: {
          employee: {
            select: {
              id: true,
              callingName: true,
              corporateEmployee: {
                select: {
                  employeeCode: true,
                  fullName: true,
                  isOperator: true,
                  corporateBusinessPartner: { select: { name: true, type: true } },
                },
              },
              tradeGroup: { select: { name: true } },
              businessPartner: { select: { name: true, type: true } },
            },
          },
        },
      }),
      prisma.mF_OP_TimeEntry.findMany({
        where: {
          projectId,
          date: targetDate,
        },
        select: {
          id: true,
          employeeId: true,
          inTime: true,
          outTime: true,
          shiftHours: true,
          isLunchDeducted: true,
          isDinnerDeducted: true,
          dailySheet: {
            select: {
              supervisorId: true,
              status: true,
              isLocked: true,
              supervisor: { select: { id: true, fullName: true, username: true, role: true } },
            },
          },
        },
      }),
    ]);

    let employeePool: any[] = [];
    const seenIds = new Set<string>();

    for (const r of assignedRecords) {
      if (!seenIds.has(r.employee.id)) {
        seenIds.add(r.employee.id);
        employeePool.push(r.employee);
      }
    }

    for (const me of myRecordedEntries) {
      if (me.employee && !seenIds.has(me.employee.id)) {
        seenIds.add(me.employee.id);
        employeePool.push(me.employee);
      }
    }

    // Group entries by employeeId
    const claimsMap = new Map<string, Array<{
      supervisorId: string;
      supervisorName: string;
      inTime?: string | null;
      outTime?: string | null;
      hours: number;
      isLunchDeducted: boolean;
      isDinnerDeducted: boolean;
      isSheetLocked: boolean;
    }>>();

    for (const te of existingEntriesOnDate) {
      if (!te.employeeId) continue;
      const supId = te.dailySheet?.supervisorId || '';
      const supName = te.dailySheet?.supervisor?.fullName || te.dailySheet?.supervisor?.username || 'Another Supervisor';
      const locked = Boolean(
        te.dailySheet?.isLocked ||
        te.dailySheet?.status === 'submitted' ||
        te.dailySheet?.status === 'approved'
      );
      const list = claimsMap.get(te.employeeId) || [];
      list.push({
        supervisorId: supId,
        supervisorName: supName,
        inTime: te.inTime,
        outTime: te.outTime,
        hours: Number(te.shiftHours || 0),
        isLunchDeducted: Boolean(te.isLunchDeducted),
        isDinnerDeducted: Boolean(te.isDinnerDeducted),
        isSheetLocked: locked,
      });
      claimsMap.set(te.employeeId, list);
    }

    const usualTimesMap = includeUsualTimes
      ? await getUsualTimePairsForEmployees(
          projectId,
          employeePool.map((e) => e.id)
        )
      : new Map<string, UsualTimePair[]>();

    const result = employeePool.map((emp) => {
      const claims = claimsMap.get(emp.id) || [];
      const otherClaims = claims.filter((c) => c.supervisorId !== supervisorId);
      const otherClaim = otherClaims[0];
      const myClaim = claims.find((c) => c.supervisorId === supervisorId);

      const rawBp = emp.businessPartner || emp.corporateEmployee?.corporateBusinessPartner;
      const bpDisplay = isExternalBusinessPartner(rawBp) ? rawBp!.name : 'Direct';

      return {
        id: emp.id,
        employeeCode: emp.corporateEmployee?.employeeCode || '',
        callingName: emp.callingName || emp.corporateEmployee?.fullName || 'Worker',
        fullName: emp.corporateEmployee?.fullName || emp.callingName || '',
        tradeGroup: emp.tradeGroup?.name || 'General labour',
        businessPartner: bpDisplay,
        claimedBySupervisor: otherClaim?.supervisorName,
        claimedSupervisorId: otherClaim?.supervisorId,
        claimedInTime: otherClaim?.inTime || undefined,
        claimedOutTime: otherClaim?.outTime || undefined,
        claimedHours: otherClaim?.hours,
        claimedShifts: otherClaims,
        otherShiftHours: round2(otherClaims.reduce((s, c) => s + Number(c.hours || 0), 0)),
        otherShiftLunchDeducted: otherClaims.some((c) => c.isLunchDeducted),
        otherShiftDinnerDeducted: otherClaims.some((c) => c.isDinnerDeducted),
        claimedByMe: !!myClaim,
        usualTimePairs: usualTimesMap.get(emp.id) || [],
      };
    });

    res.json(result);
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error fetching assigned employees:', error);
    res.status(500).json({ error: 'Failed to fetch assigned employees' });
  }
};

// 2. POST /api/time-entries/check-in — Check-in employee
export const checkInEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, supervisorId, date, inTime } = req.body || {};
    if (!employeeId || !inTime || !date) {
      res.status(400).json({ error: 'employeeId, inTime, and date are required' });
      return;
    }

    if (parseHHmmToMinutes(inTime) === null) {
      res.status(400).json({ error: 'Invalid inTime format. Expected HH:mm' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const entryDate = parseDate(date);

    // Resolve supervisor & dailySheet first so locking & conflict checks are sheet-scoped
    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const assignment = await prisma.mF_OP_DailyAssignment.findFirst({
        where: {
          employeeId,
          dailySheet: { projectId, date: entryDate },
        },
        select: { dailySheet: { select: { supervisorId: true } } },
      });
      effectiveSupId = assignment?.dailySheet.supervisorId;
    }

    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, entryDate);
    if (isTabLocked(dailySheet, 'labor')) {
      res.status(403).json({ error: 'Cannot check in: Labor sheet is already submitted or approved.' });
      return;
    }

    const effectiveCheck = await validateEmployeesEffectiveOnSite(projectId, [employeeId], entryDate);
    if (!effectiveCheck.valid) {
      const first = effectiveCheck.invalidEmployees[0];
      res.status(403).json({
        error: `Cannot check in ${first.employeeCode} (${first.fullName}): ${first.reason}`,
        invalidEmployees: effectiveCheck.invalidEmployees,
      });
      return;
    }

    const allDayEntries = await prisma.mF_OP_TimeEntry.findMany({
      where: {
        projectId,
        employeeId,
        date: entryDate,
        status: { notIn: ['voided', 'conflict'] },
      },
      include: {
        dailySheet: {
          select: {
            supervisor: { select: { fullName: true, username: true } },
          },
        },
      },
    });

    const myEntries = allDayEntries.filter((e) => e.dailySheetId === dailySheet.id);
    if (myEntries.some((e) => e.status === 'submitted' || e.status === 'approved')) {
      res.status(403).json({ error: 'Cannot check in: Daily attendance is locked or approved.' });
      return;
    }

    // Check check-in time conflict against OTHER supervisors' shifts on the same date
    const conflictingOther = allDayEntries.find(
      (oe) => oe.dailySheetId !== dailySheet.id && oe.inTime && doesCheckInConflict(inTime, oe.inTime, oe.outTime)
    );
    if (conflictingOther) {
      const supName = conflictingOther.dailySheet?.supervisor?.fullName || conflictingOther.dailySheet?.supervisor?.username || 'another supervisor';
      res.status(409).json({
        error: `Time conflict: Worker is already recorded by Supervisor ${supName} from ${conflictingOther.inTime} to ${conflictingOther.outTime || '--:--'}.`,
      });
      return;
    }

    const { effectiveDayTypeId } = await getDayTypeRulesAndId(projectId, entryDate);

    if (myEntries.length > 0) {
      await prisma.mF_OP_TimeEntry.updateMany({
        where: { dailySheetId: dailySheet.id, employeeId },
        data: {
          inTime,
          effectiveDayTypeId: effectiveDayTypeId || undefined,
        },
      });
      res.json({ success: true, employeeId, inTime, count: myEntries.length });
      return;
    }

    // Snapshot employee point-in-time rate and subcontractor
    const emp = await prisma.mF_P_Employee.findUnique({
      where: { id: employeeId },
      select: {
        dailyRate: true,
        tradeGroupId: true,
        tradeGroup: { select: { employeeType: true } },
        businessPartnerId: true,
        businessPartner: { select: { name: true, type: true } },
        corporateEmployee: {
          select: {
            dailyRate: true,
            tradeGroupId: true,
            tradeGroup: { select: { employeeType: true } },
            corporateBusinessPartnerId: true,
            corporateBusinessPartner: { select: { name: true, type: true } },
          },
        },
      },
    });
    const snapDailyRate = await resolveSnapshotEmployeeDailyRate(projectId, emp);
    const snapBpId = resolveSnapshotExternalBpId(emp);

    const created = await prisma.mF_OP_TimeEntry.create({
      data: {
        projectId,
        dailySheetId: dailySheet.id,
        employeeId,
        recordedById: effectiveSupId,
        effectiveDayTypeId,
        date: entryDate,
        inTime,
        shiftHours: 0,
        overtimeHours: 0,
        appliedDailyRate: snapDailyRate,
        appliedBusinessPartnerId: snapBpId,
        status: 'draft',
      },
    });

    res.json({ success: true, employeeId, inTime, entryId: created.id });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error in checkInEmployee:', error);
    res.status(500).json({ error: 'Failed to record check-in' });
  }
};

// 2.1 POST /api/time-entries/check-out — Check-out employee
export const checkOutEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, supervisorId, date, outTime } = req.body || {};
    if (!employeeId || !outTime || !date) {
      res.status(400).json({ error: 'employeeId, outTime, and date are required' });
      return;
    }

    if (parseHHmmToMinutes(outTime) === null) {
      res.status(400).json({ error: 'Invalid outTime format. Expected HH:mm' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const entryDate = parseDate(date);

    let targetSheetId: string | null = null;
    if (supervisorId) {
      const sheet = await prisma.mF_OP_DailySheet.findUnique({
        where: {
          projectId_supervisorId_date: {
            projectId,
            supervisorId,
            date: entryDate,
          },
        },
        select: { id: true, status: true, isLocked: true, laborStatus: true },
      });
      if (isTabLocked(sheet, 'labor')) {
        res.status(403).json({ error: 'Cannot check out: Labor sheet is already submitted or approved.' });
        return;
      }
      targetSheetId = sheet?.id || null;
    }

    const allDayEntries = await prisma.mF_OP_TimeEntry.findMany({
      where: {
        projectId,
        employeeId,
        date: entryDate,
        status: { notIn: ['voided', 'conflict'] },
      },
      include: {
        dailySheet: {
          select: {
            id: true,
            status: true,
            isLocked: true,
            laborStatus: true,
            supervisor: { select: { fullName: true, username: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const targetEntries = targetSheetId
      ? allDayEntries.filter((e) => e.dailySheetId === targetSheetId)
      : allDayEntries.filter((e) => e.status === 'draft' && e.inTime && !e.outTime);

    const effectiveTargetEntries = targetEntries.length > 0 ? targetEntries : (targetSheetId ? [] : allDayEntries);

    if (effectiveTargetEntries.length === 0) {
      res.status(400).json({ error: 'Cannot check out: No check-in record found for this worker today.' });
      return;
    }

    const primaryEntry = effectiveTargetEntries[0];
    const resolvedSheetId = primaryEntry.dailySheetId || targetSheetId;

    if (
      primaryEntry.status === 'submitted' ||
      primaryEntry.status === 'approved' ||
      isTabLocked(primaryEntry.dailySheet, 'labor')
    ) {
      res.status(403).json({ error: 'Cannot check out: Daily attendance is locked or approved.' });
      return;
    }

    const inTime = primaryEntry.inTime || null;
    const otherSheetEntries = allDayEntries.filter((e) => e.dailySheetId !== resolvedSheetId);

    if (inTime) {
      const conflictingOther = otherSheetEntries.find((oe) =>
        oe.inTime && oe.outTime
          ? doShiftsOverlap(inTime, outTime, oe.inTime, oe.outTime)
          : oe.inTime
          ? doesCheckInConflict(oe.inTime, inTime, outTime)
          : false
      );
      if (conflictingOther) {
        const supName = conflictingOther.dailySheet?.supervisor?.fullName || conflictingOther.dailySheet?.supervisor?.username || 'another supervisor';
        res.status(409).json({
          error: `Time conflict: Worker is already recorded by Supervisor ${supName} from ${conflictingOther.inTime} to ${conflictingOther.outTime || '--:--'}.`,
        });
        return;
      }
    }

    let shiftHours = 0;
    let grossHours = 0;
    let otHours = 0;
    let breakHours = 0;
    let isLunchDeducted = false;
    let isDinnerDeducted = false;

    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, entryDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    if (inTime) {
      const alreadyDeducted = getAlreadyDeductedFromEntries(otherSheetEntries);
      const emp = await prisma.mF_P_Employee.findUnique({
        where: { id: employeeId },
        select: {
          businessPartnerId: true,
          businessPartner: { select: { name: true, type: true } },
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              corporateBusinessPartnerId: true,
              corporateBusinessPartner: { select: { name: true, type: true } },
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      });
      const isExternal = isEmployeeExternal(emp);
      const calc = calculateShiftAndOvertime(
        inTime,
        outTime,
        standardHoursCap,
        isAllOvertime,
        isSaturday,
        isExternal,
        mealPolicy,
        toFiniteNumber(primaryEntry.additionalHours, 0),
        alreadyDeducted
      );
      grossHours = calc.grossHours;
      shiftHours = calc.shiftHours;
      otHours = calc.otHours;
      breakHours = calc.breakHours;
      isLunchDeducted = calc.isLunchDeducted;
      isDinnerDeducted = calc.isDinnerDeducted;
    }

    await prisma.mF_OP_TimeEntry.update({
      where: { id: primaryEntry.id },
      data: {
        outTime,
        breakHours,
        isLunchDeducted,
        isDinnerDeducted,
        shiftHours,
        overtimeHours: otHours,
        effectiveDayTypeId: effectiveDayTypeId || undefined,
      },
    });

    await rebalanceDraftMealsForEmployeesOnDate(
      projectId,
      entryDate,
      [employeeId],
      mealPolicy,
      { standardHoursCap, isAllOvertime, isSaturday }
    );

    res.json({ success: true, employeeId, outTime, totalHours: grossHours, shiftHours, otHours, breakHours, isLunchDeducted, isDinnerDeducted });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error in checkOutEmployee:', error);
    res.status(500).json({ error: 'Failed to record check-out' });
  }
};

// 3. POST /api/time-entries/assign-activity — Assign activity to multiple workers
export const assignActivityBulk = async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeIds, activityId, hours, date, supervisorId, equipmentId, remarks } = req.body || {};

    if (!Array.isArray(employeeIds) || employeeIds.length === 0 || !activityId || !date) {
      res.status(400).json({ error: 'employeeIds array, activityId, and date are required' });
      return;
    }

    const numHours = parseFloat(hours);
    if (!Number.isFinite(numHours) || numHours <= 0) {
      res.status(400).json({ error: 'Valid positive hours number is required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    const resolvedActivityId = await resolveProjectActivityId(activityId, projectId);

    let validEquipmentId: string | null = null;
    if (equipmentId) {
      const eq = await prisma.mF_P_Equipment.findUnique({
        where: { id: equipmentId },
        select: { id: true },
      });
      validEquipmentId = eq ? eq.id : null;
    }

    const effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);
    if (isTabLocked(dailySheet, 'labor')) {
      res.status(403).json({ error: 'Cannot save labor entries: Labor sheet is already submitted or approved.' });
      return;
    }
    const createdEntries = [];

    // Pre-load employee snapshots for bulk assignment
    const employees = await prisma.mF_P_Employee.findMany({
      where: { id: { in: employeeIds } },
      select: {
        id: true,
        dailyRate: true,
        tradeGroupId: true,
        businessPartnerId: true,
        businessPartner: { select: { name: true, type: true } },
        tradeGroup: { select: { employeeType: true } },
        corporateEmployee: {
          select: {
            dailyRate: true,
            tradeGroupId: true,
            corporateBusinessPartnerId: true,
            corporateBusinessPartner: { select: { name: true, type: true } },
            tradeGroup: { select: { employeeType: true } },
          },
        },
      },
    });
    const resolvedEmpRates = await Promise.all(
      employees.map(async (e) => [
        e.id,
        {
          rate: await resolveSnapshotEmployeeDailyRate(projectId, e),
          bpId: resolveSnapshotExternalBpId(e),
          isExternal: isEmployeeExternal(e),
        },
      ] as const)
    );
    const empRateMap = new Map(resolvedEmpRates);

    for (const empId of employeeIds) {
      const empSnap = empRateMap.get(empId);
      const isExternal = Boolean(empSnap?.isExternal);

      const allDayEmpEntries = await prisma.mF_OP_TimeEntry.findMany({
        where: { projectId, employeeId: empId, date: targetDate },
        include: { activitySplits: { include: { activityCode: true } } },
      });

      const existingEntries = allDayEmpEntries.filter((e) => e.dailySheetId === dailySheet.id);
      const otherSheetEntries = allDayEmpEntries.filter((e) => e.dailySheetId !== dailySheet.id);

      const preservedInTime = existingEntries.find((e) => e.inTime)?.inTime || null;
      const preservedOutTime = existingEntries.find((e) => e.outTime)?.outTime || null;
      const alreadyDeducted = getAlreadyDeductedFromEntries(otherSheetEntries);
      const breakHours = computeBreakHours(preservedInTime, preservedOutTime, mealPolicy, alreadyDeducted);

      const { otHours: overtimeHours } = computeDailyPayrollBreakdown(
        numHours,
        standardHoursCap,
        isAllOvertime,
        isSaturday,
        isExternal
      );

      if (existingEntries.length > 0) {
        const primary = existingEntries[0];

        if (primary.inTime && primary.outTime && primary.shiftHours !== null && Number(primary.shiftHours) > 0) {
          const otherNonZidle = (primary.activitySplits || [])
            .filter((s) => s.activityCodeId !== resolvedActivityId && s.activityCode?.code?.toUpperCase() !== 'ZIDLE')
            .reduce((sum, s) => sum + Number(s.hours || 0), 0);
          if (otherNonZidle + numHours > Number(primary.shiftHours) + 0.01) {
            res.status(400).json({
              error: `Activity hours (${round2(otherNonZidle + numHours)}h) cannot exceed shift hours (${Number(primary.shiftHours)}h).`,
            });
            return;
          }
        }

        // Add or update split in MF_OP_LaborActivitySplit
        await upsertLaborActivitySplit(primary.id, resolvedActivityId, numHours, null);

        // Clean up redundant entries if any existed
        const redundant = existingEntries.slice(1);
        if (redundant.length > 0) {
          const redIds = redundant.map((r) => r.id);
          await prisma.mF_OP_LaborActivitySplit.deleteMany({
            where: { timeEntryId: { in: redIds } },
          });
          await prisma.mF_OP_TimeEntry.deleteMany({
            where: { id: { in: redIds } },
          });
        }

        // Recalculate total hours for primary from splits
        const allSplits = await prisma.mF_OP_LaborActivitySplit.findMany({
          where: { timeEntryId: primary.id },
        });
        const totalSplitHours = allSplits.reduce((s, x) => s + Number(x.hours || 0), 0);
        const effectiveShift = primary.inTime && primary.outTime && Number(primary.shiftHours) > 0
          ? Number(primary.shiftHours)
          : (totalSplitHours > 0 ? totalSplitHours : numHours);

        const { otHours: finalOt } = computeDailyPayrollBreakdown(
          effectiveShift,
          standardHoursCap,
          isAllOvertime,
          isSaturday,
          isExternal
        );

        const updated = await prisma.mF_OP_TimeEntry.update({
          where: { id: primary.id },
          data: {
            shiftHours: effectiveShift,
            overtimeHours: finalOt,
            effectiveDayTypeId: effectiveDayTypeId || undefined,
            inTime: primary.inTime || preservedInTime,
            outTime: primary.outTime || preservedOutTime,
            equipmentId: validEquipmentId || primary.equipmentId,
            remarks: remarks || primary.remarks,
          },
        });
        createdEntries.push(updated);
      } else {
        let parentId: string;
        try {
          const created = await prisma.mF_OP_TimeEntry.create({
            data: {
              projectId,
              dailySheetId: dailySheet.id,
              employeeId: empId,
              recordedById: effectiveSupId,
              equipmentId: validEquipmentId,
              effectiveDayTypeId,
              date: targetDate,
              inTime: preservedInTime,
              outTime: preservedOutTime,
              shiftHours: numHours,
              overtimeHours,
              breakHours,
              appliedDailyRate: empSnap ? empSnap.rate : null,
              appliedBusinessPartnerId: empSnap ? empSnap.bpId : null,
              remarks: remarks || null,
              status: 'draft',
            },
          });
          parentId = created.id;
          createdEntries.push(created);
        } catch (err: any) {
          if (err?.code === 'P2002') {
            const existing = await prisma.mF_OP_TimeEntry.findUnique({
              where: {
                dailySheetId_employeeId: {
                  dailySheetId: dailySheet.id,
                  employeeId: empId,
                },
              },
            });
            parentId = existing!.id;
          } else {
            throw err;
          }
        }
        if (numHours > 0) {
          await upsertLaborActivitySplit(parentId, resolvedActivityId, numHours, null);
        }
      }
    }

    res.status(201).json({
      success: true,
      count: createdEntries.length,
      entries: createdEntries,
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ActivityCodeRequiredError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error in assignActivityBulk:', error);
    res.status(500).json({ error: 'Failed to assign activity in bulk' });
  }
};

// 5. GET /api/time-entries — Query time entries
export const getTimeEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { date, supervisorId, employeeId, status } = req.query;
    const startDate = (req.query.startDate || req.query.dateFrom) as string | undefined;
    const endDate = (req.query.endDate || req.query.dateTo) as string | undefined;
    const projectId = await resolveStrictProjectId(
      req,
      typeof supervisorId === 'string' ? supervisorId : undefined
    );

    const where: Record<string, any> = { projectId };
    if (date && typeof date === 'string') {
      where.date = parseDate(date);
    } else if (startDate || endDate) {
      where.date = {};
      if (startDate && typeof startDate === 'string') {
        where.date.gte = parseDate(startDate);
      }
      if (endDate && typeof endDate === 'string') {
        where.date.lte = parseDate(endDate);
      }
    }
    if (supervisorId && typeof supervisorId === 'string') {
      where.OR = [
        { dailySheet: { supervisorId } },
        { dailySheetId: null, recordedById: supervisorId },
      ];
    }
    if (employeeId && typeof employeeId === 'string') {
      where.employeeId = employeeId;
    }
    if (status && typeof status === 'string') {
      where.status = status;
    }

    const entries = await prisma.mF_OP_TimeEntry.findMany({
      where,
      select: {
        id: true,
        projectId: true,
        dailySheetId: true,
        employeeId: true,
        date: true,
        inTime: true,
        outTime: true,
        overtimeHours: true,
        shiftHours: true,
        breakHours: true,
        isLunchDeducted: true,
        isDinnerDeducted: true,
        additionalHours: true,
        status: true,
        remarks: true,
        appliedDailyRate: true,
        appliedBusinessPartnerId: true,
        appliedBusinessPartner: { select: { id: true, name: true, code: true } },
        employee: {
          select: {
            id: true,
            callingName: true,
            corporateEmployee: { select: { employeeCode: true, fullName: true } },
            tradeGroup: { select: { name: true } },
            businessPartner: { select: { name: true } },
          },
        },
        activitySplits: {
          include: {
            activityCode: { select: { id: true, code: true, description: true } },
            chargedBusinessPartner: { select: { id: true, code: true, name: true } },
          },
        },
        equipment: {
          select: {
            id: true,
            corporateEquipment: { select: { standardEquipmentNumber: true, equipmentName: true } },
          },
        },
        recordedBy: { select: { id: true, fullName: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(entries);
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error fetching time entries:', error);
    res.status(500).json({ error: 'Failed to fetch time entries' });
  }
};

// 6. POST /api/time-entries/submit — Submit day (supports per-tab scope: 'labor' | 'operators' | 'equipment' | 'all')
export const submitDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const { supervisorId, date } = req.body || {};
    const scope = normalizeScope(req.body?.scope);
    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const submittedAt = new Date();

    if (!supervisorId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, supervisorId, targetDate);
// laborlage ekakdha balanna normalizationScipe function eka haraha 
    const includeLabor = scope === 'all' || scope === 'labor';
    const includeOperators = scope === 'all' || scope === 'operators';
    
        const timeEntryScopeWhere: Record<string, any> = {
          dailySheetId: dailySheet.id,
          status: { notIn: ['voided', 'conflict'] },
        };
        if (scope === 'labor') {
          timeEntryScopeWhere.employee = buildScopeEmployeeFilter('labor');
        } else if (scope === 'operators') {
          timeEntryScopeWhere.employee = buildScopeEmployeeFilter('operators');
        }
    const includeEquipment = scope === 'all' || scope === 'equipment';

    const [sheetEntries, eqAssignments] = await Promise.all([
      includeLabor || includeOperators
        ? prisma.mF_OP_TimeEntry.findMany({
            where: timeEntryScopeWhere,
            include: {
              employee: {
                select: {
                  callingName: true,
                  isOperator: true,
                  corporateEmployee: {
                    select: {
                      employeeCode: true,
                      fullName: true,
                      isOperator: true,
                    },
                  },
                },
              },
              activitySplits: {
                include: { activityCode: true },
              },
            },
          })
        : Promise.resolve([]),
      includeEquipment || includeOperators
        ? prisma.mF_OP_DailyEquipmentAssignment.findMany({
            where: { dailySheetId: dailySheet.id },
            select: { id: true, operatorId: true },
          })
        : Promise.resolve([]),
    ]);

    if (includeLabor || includeOperators) {
      const incompleteEntries = sheetEntries.filter(
        (te) => (te.inTime && !te.outTime) || (!te.inTime && te.outTime)
      );
      if (incompleteEntries.length > 0) {
        const names = incompleteEntries
          .slice(0, 5)
          .map((te) => {
            const name =
              te.employee?.callingName ||
              te.employee?.corporateEmployee?.fullName ||
              'Worker';
            const code = te.employee?.corporateEmployee?.employeeCode;
            return code ? `${name} (${code})` : name;
          })
          .join(', ');
        const extra =
          incompleteEntries.length > 5 ? ` +${incompleteEntries.length - 5} more` : '';
        res.status(400).json({
          error: `Cannot submit: ${incompleteEntries.length} worker(s) have incomplete In/Out times (${names}${extra}). Please enter Out time or clear incomplete check-ins before submitting.`,
          code: 'INCOMPLETE_TIME_ENTRY',
        });
        return;
      }
    }

    let zidleTxOps: any[] = [];

    if (sheetEntries.length > 0) {
      const pendingZidleOps: Array<{
        timeEntryId: string;
        targetZidleHours: number;
        existingZidleSplitId: string | null;
      }> = [];

      for (const te of sheetEntries) {
        const isOp = Boolean(te.employee?.isOperator || te.employee?.corporateEmployee?.isOperator);
        if (isOp) continue;

        const effShift = Number(te.shiftHours || 0);
        if (effShift <= 0) continue;

        const splits = te.activitySplits || [];
        const { existingZidleHours, targetZidleHours } = computeZidleTargetHours(
          effShift,
          splits.map((s) => ({ hours: s.hours, code: s.activityCode?.code }))
        );

        if (targetZidleHours > 0 && Math.abs(targetZidleHours - existingZidleHours) > 0.005) {
          const existingZidle = splits.find(
            (s) => s.activityCode?.code?.toUpperCase() === 'ZIDLE' && !s.chargedBusinessPartnerId
          );
          pendingZidleOps.push({
            timeEntryId: te.id,
            targetZidleHours,
            existingZidleSplitId: existingZidle?.id || null,
          });
        }
      }

      if (pendingZidleOps.length > 0) {
        const actCache = new Map<string, string>();
        const zidleId = await resolveProjectActivityId('ZIDLE', projectId, actCache);
        const toCreateZidle: Array<{
          timeEntryId: string;
          activityCodeId: string;
          chargedBusinessPartnerId: null;
          hours: number;
        }> = [];
        const updateOps: any[] = [];

        for (const op of pendingZidleOps) {
          if (op.existingZidleSplitId) {
            updateOps.push(
              prisma.mF_OP_LaborActivitySplit.update({
                where: { id: op.existingZidleSplitId },
                data: { hours: op.targetZidleHours },
              })
            );
          } else {
            toCreateZidle.push({
              timeEntryId: op.timeEntryId,
              activityCodeId: zidleId,
              chargedBusinessPartnerId: null,
              hours: op.targetZidleHours,
            });
          }
        }

        zidleTxOps = [
          ...(toCreateZidle.length > 0
            ? [prisma.mF_OP_LaborActivitySplit.createMany({ data: toCreateZidle })]
            : []),
          ...updateOps,
        ];
      }
    }

    const nextLaborStatus = includeLabor
      ? dailySheet.laborStatus === 'approved'
        ? 'approved'
        : 'submitted'
      : dailySheet.laborStatus;
    const nextOperatorStatus = includeOperators
      ? dailySheet.operatorStatus === 'approved'
        ? 'approved'
        : 'submitted'
      : dailySheet.operatorStatus;
    const nextEquipmentStatus = includeEquipment
      ? dailySheet.equipmentStatus === 'approved'
        ? 'approved'
        : 'submitted'
      : dailySheet.equipmentStatus;

    const overall = computeOverallSheetState(
      nextLaborStatus,
      nextOperatorStatus,
      nextEquipmentStatus
    );

    // Atomically update sheet tab statuses, ZIDLE splits, and mark scoped time entries / equipment logs submitted
    const txOps: any[] = [
      prisma.mF_OP_DailySheet.update({
        where: { id: dailySheet.id },
        data: {
          laborStatus: nextLaborStatus,
          operatorStatus: nextOperatorStatus,
          equipmentStatus: nextEquipmentStatus,
          status: overall.status,
          isLocked: overall.isLocked,
          submittedAt,
          remarks: null,
        },
      }),
    ];

    let timeEntryUpdateOpIndex: number | null = null;
    if (includeLabor || includeOperators) {
      timeEntryUpdateOpIndex = txOps.length;
      txOps.push(
        prisma.mF_OP_TimeEntry.updateMany({
          where: {
            ...timeEntryScopeWhere,
            status: 'draft',
          },
          data: {
            status: 'submitted',
            submittedAt,
          },
        })
      );
    }

    if (includeEquipment && eqAssignments.length > 0) {
      txOps.push(
        prisma.mF_OP_EquipmentDailyLog.updateMany({
          where: { assignmentId: { in: eqAssignments.map((a) => a.id) }, status: 'draft' },
          data: { status: 'submitted' },
        })
      );
    }

    if (zidleTxOps.length > 0) {
      txOps.push(...zidleTxOps);
    }

    // Auto-unassign unworked employees on submission (scoped to the submitted tab(s)) inside the same transaction
    if (includeLabor || includeOperators) {
      const workedEmpIds = new Set(
        sheetEntries
          .filter((te) => te.employeeId && (te.inTime || Number(te.shiftHours || 0) > 0))
          .map((te) => te.employeeId)
      );
      const eqAssignedOpIds = includeOperators
        ? new Set(eqAssignments.map((ea) => ea.operatorId).filter(Boolean))
        : new Set<string>();
      const validEmployeeIds = Array.from(new Set([...workedEmpIds, ...eqAssignedOpIds])) as string[];

      const unassignWhere: Record<string, any> = {
        dailySheetId: dailySheet.id,
      };
      if (validEmployeeIds.length > 0) {
        unassignWhere.employeeId = { notIn: validEmployeeIds };
      }
      if (scope === 'labor') {
        unassignWhere.employee = buildScopeEmployeeFilter('labor');
      } else if (scope === 'operators') {
        unassignWhere.employee = buildScopeEmployeeFilter('operators');
      }

      txOps.push(
        prisma.mF_OP_DailyAssignment.deleteMany({
          where: unassignWhere,
        })
      );
    }

    const txResults = await prisma.$transaction(txOps);
    const updatedCount =
      timeEntryUpdateOpIndex !== null
        ? ((txResults[timeEntryUpdateOpIndex] as { count: number })?.count ?? 0)
        : 0;

    res.json({
      success: true,
      scope,
      status: overall.status,
      laborStatus: nextLaborStatus,
      operatorStatus: nextOperatorStatus,
      equipmentStatus: nextEquipmentStatus,
      isLocked: overall.isLocked,
      submittedCount: updatedCount,
      submittedAt: submittedAt.toISOString(),
      message:
        scope === 'all'
          ? 'Successfully submitted daily entries.'
          : `Successfully submitted ${scope} entries.`,
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error submitting day:', error);
    res.status(500).json({ error: 'Failed to submit daily entries' });
  }
};

// 6.1 GET /api/time-entries/day-status — Get daily status
export const getDayStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = req.query.supervisorId as string;
    const dateStr = req.query.date as string;

    if (!supervisorId || !dateStr) {
      res.status(400).json({ error: 'supervisorId and date query parameters are required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(dateStr);
    const dailySheet = await prisma.mF_OP_DailySheet.findUnique({
      where: {
        projectId_supervisorId_date: {
          projectId,
          supervisorId,
          date: targetDate,
        },
      },
      select: {
        status: true,
        laborStatus: true,
        operatorStatus: true,
        equipmentStatus: true,
        isLocked: true,
        submittedAt: true,
        approvedAt: true,
        remarks: true,
        updatedAt: true,
        _count: {
          select: {
            assignments: true,
            equipmentAssignments: true,
            timeEntries: true,
          },
        },
      },
    });

    if (!dailySheet) {
      res.json({
        status: 'draft',
        laborStatus: 'draft',
        operatorStatus: 'draft',
        equipmentStatus: 'draft',
        isLocked: false,
        submittedAt: null,
        approvedAt: null,
        remarks: null,
        updatedAt: null,
        syncVersion: 'empty',
      });
      return;
    }

    const isLocked = dailySheet.status === 'submitted' || dailySheet.status === 'approved' || dailySheet.isLocked;
    const laborStatus = isLocked ? (dailySheet.laborStatus === 'approved' ? 'approved' : dailySheet.status) : dailySheet.laborStatus;
    const operatorStatus = isLocked ? (dailySheet.operatorStatus === 'approved' ? 'approved' : dailySheet.status) : dailySheet.operatorStatus;
    const equipmentStatus = isLocked ? (dailySheet.equipmentStatus === 'approved' ? 'approved' : dailySheet.status) : dailySheet.equipmentStatus;
    const syncVersion = [
      dailySheet.status,
      laborStatus,
      operatorStatus,
      equipmentStatus,
      isLocked ? '1' : '0',
      dailySheet.remarks || '',
      dailySheet.updatedAt?.toISOString() || '',
      dailySheet._count.assignments,
      dailySheet._count.equipmentAssignments,
      dailySheet._count.timeEntries,
    ].join('|');

    res.json({
      status: dailySheet.status,
      laborStatus,
      operatorStatus,
      equipmentStatus,
      isLocked,
      submittedAt: dailySheet.submittedAt,
      approvedAt: dailySheet.approvedAt,
      remarks: dailySheet.remarks,
      updatedAt: dailySheet.updatedAt,
      syncVersion,
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error fetching day status:', error);
    res.status(500).json({ error: 'Failed to fetch day status' });
  }
};

// 7. GET /api/time-entries/approval-overview — Admin Approval Overview
export const getApprovalOverview = async (req: Request, res: Response): Promise<void> => {
  try {
    const dateStr = req.query.date as string;
    if (!dateStr) {
      res.status(400).json({ error: 'Date query parameter (YYYY-MM-DD) is required' });
      return;
    }

    const projectId = await resolveStrictProjectId(
      req,
      typeof req.query.supervisorId === 'string' ? req.query.supervisorId : undefined
    );

    const targetDate = parseDate(dateStr);
    const dayTypeRules = await getDayTypeRulesAndId(projectId, targetDate);

    const dailySheets = await prisma.mF_OP_DailySheet.findMany({
      where: { projectId, date: targetDate },
      include: {
        supervisor: { select: { id: true, fullName: true, username: true } },
        assignments: {
          include: {
            employee: {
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
                    isOperator: true,
                    corporateBusinessPartnerId: true,
                    corporateBusinessPartner: { select: { name: true, type: true } },
                    tradeGroup: { select: { name: true, employeeType: true } },
                  },
                },
                tradeGroup: { select: { name: true, employeeType: true } },
                businessPartner: { select: { name: true, type: true } },
              },
            },
          },
        },
        timeEntries: {
          include: {
            employee: {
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
                    tradeGroup: { select: { name: true, employeeType: true } },
                  },
                },
                tradeGroup: { select: { name: true, employeeType: true } },
                businessPartner: { select: { name: true, type: true } },
              },
            },
            equipment: {
              select: {
                id: true,
                corporateEquipment: {
                  select: { standardEquipmentNumber: true, vehicleNo: true, equipmentName: true },
                },
              },
            },
            activitySplits: {
              include: {
                activityCode: { select: { id: true, code: true, description: true } },
                chargedBusinessPartner: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
        equipmentAssignments: {
          include: {
            equipment: {
              select: {
                id: true,
                condition: true,
                meterUnitCode: true,
                corporateEquipment: {
                  select: {
                    standardEquipmentNumber: true,
                    equipmentName: true,
                    vehicleNo: true,
                    condition: true,
                    unit: true,
                  },
                },
              },
            },
            operator: {
              select: {
                id: true,
                callingName: true,
                dailyRate: true,
                businessPartnerId: true,
                corporateEmployee: {
                  select: {
                    employeeCode: true,
                    fullName: true,
                    corporateBusinessPartnerId: true,
                    corporateBusinessPartner: { select: { name: true, type: true } },
                    tradeGroup: { select: { name: true, employeeType: true } },
                  },
                },
                tradeGroup: { select: { name: true, employeeType: true } },
                businessPartner: { select: { name: true, type: true } },
              },
            },
            dailyLog: {
              include: {
                activities: {
                  include: {
                    activityCode: { select: { code: true, description: true, unit: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    const submitted: any[] = [];
    const notSubmitted: any[] = [];
    const approved: any[] = [];
    const mealPolicy = await getSiteMealPolicy(projectId);

    // Pre-collect all employee shifts across all supervisor sheets on this date for day-level meal & OT coordination
    const allDayShiftsByEmp = new Map<string, Array<{
      sheetId: string;
      supervisorId: string;
      supervisorName: string;
      inTime: string;
      outTime: string;
      shiftHours: number;
      isLunchDeducted: boolean;
      isDinnerDeducted: boolean;
    }>>();

    for (const s of dailySheets) {
      const supName = s.supervisor?.fullName || s.supervisor?.username || 'Supervisor';
      for (const te of s.timeEntries) {
        if (!te.employeeId) continue;
        const sh = Number(te.shiftHours ?? 0);
        if (!te.inTime && sh <= 0) continue;
        const list = allDayShiftsByEmp.get(te.employeeId) || [];
        list.push({
          sheetId: s.id,
          supervisorId: s.supervisorId,
          supervisorName: supName,
          inTime: te.inTime || '',
          outTime: te.outTime || '',
          shiftHours: sh,
          isLunchDeducted: Boolean(te.isLunchDeducted),
          isDinnerDeducted: Boolean(te.isDinnerDeducted),
        });
        allDayShiftsByEmp.set(te.employeeId, list);
      }
    }

    for (const sheet of dailySheets) {
      const sup = sheet.supervisor;

      // Collect all operator employee IDs so they don't get mixed into Laborers list
      const operatorEmpIds = new Set<string>();
      for (const ea of sheet.equipmentAssignments) {
        if (ea.operatorId) operatorEmpIds.add(ea.operatorId);
      }
      for (const a of sheet.assignments) {
        if (a.employee && ((a.employee as any).isOperator || (a.employee as any).corporateEmployee?.isOperator)) {
          operatorEmpIds.add(a.employee.id);
        }
      }
      for (const te of sheet.timeEntries) {
        if (te.employee) {
          const isOp = (te.employee as any).isOperator || 
            te.employee.tradeGroup?.name?.toLowerCase().includes('operator') ||
            te.employee.tradeGroup?.name?.toLowerCase().includes('driver');
          if (isOp) operatorEmpIds.add(te.employee.id);
        }
      }

      // 1. Worker details (Laborers ONLY, excluding operators)
      const empMap = new Map<string, { employee: any; timeEntries: any[] }>();
      for (const a of sheet.assignments) {
        if (a.employee && !operatorEmpIds.has(a.employee.id)) {
          empMap.set(a.employee.id, {
            employee: a.employee,
            timeEntries: [],
          });
        }
      }
      for (const te of sheet.timeEntries) {
        if (te.employee && !operatorEmpIds.has(te.employee.id)) {
          if (!empMap.has(te.employee.id)) {
            empMap.set(te.employee.id, {
              employee: te.employee,
              timeEntries: [te],
            });
          } else {
            empMap.get(te.employee.id)!.timeEntries.push(te);
          }
        }
      }

      const workerDetails = Array.from(empMap.values()).map(({ employee: emp, timeEntries: entries }) => {
        const firstWithTimes = entries.find((e: any) => e.inTime && e.outTime) || entries[0];
        const inTime = firstWithTimes?.inTime || '';
        const outTime = firstWithTimes?.outTime || '';
        const additionalHours = firstWithTimes ? Number(firstWithTimes.additionalHours || 0) : 0;

        // Calculate shift hours, overtime, and regular hours
        let shiftHours = 0;
        let otHours = 0;
        let regularHours = 0;
        let daysWorked = 0;
        let breakHours = firstWithTimes ? Number(firstWithTimes.breakHours || 0) : 0;
        let isLunchDeducted = Boolean(firstWithTimes?.isLunchDeducted);
        let isDinnerDeducted = Boolean(firstWithTimes?.isDinnerDeducted);

        const isExternal = isEmployeeExternal(emp);
        const otherShifts = (allDayShiftsByEmp.get(emp.id) || []).filter((s) => s.sheetId !== sheet.id);
        const alreadyDeducted = otherShifts.length > 0
          ? {
              lunch: !isLunchDeducted && otherShifts.some((s) => s.isLunchDeducted),
              dinner: !isDinnerDeducted && otherShifts.some((s) => s.isDinnerDeducted),
            }
          : undefined;

        let grossHours = 0;
        if (inTime && outTime) {
          const calc = calculateShiftAndOvertime(
            inTime,
            outTime,
            dayTypeRules.standardHoursCap,
            dayTypeRules.isAllOvertime,
            dayTypeRules.isSaturday,
            isExternal,
            mealPolicy,
            additionalHours,
            alreadyDeducted
          );
          grossHours = calc.grossHours;
          shiftHours = calc.shiftHours;
          otHours = calc.otHours;
          regularHours = calc.regularHours;
          daysWorked = calc.daysWorked;
          breakHours = calc.breakHours;
          isLunchDeducted = calc.isLunchDeducted;
          isDinnerDeducted = calc.isDinnerDeducted;
        } else if (entries.length > 0) {
          shiftHours = entries.reduce((sum: number, e: any) => sum + Number(e.shiftHours || 0), 0);
          grossHours = shiftHours;
          const fallbackPayroll = computeDailyPayrollBreakdown(
            shiftHours,
            dayTypeRules.standardHoursCap,
            dayTypeRules.isAllOvertime,
            dayTypeRules.isSaturday,
            isExternal
          );
          otHours = entries.some((e: any) => Number(e.overtimeHours || 0) > 0)
            ? entries.reduce((sum: number, e: any) => sum + Number(e.overtimeHours || 0), 0)
            : fallbackPayroll.otHours;
          regularHours = fallbackPayroll.regularHours;
          daysWorked = fallbackPayroll.daysWorked;
        }

        const otherShiftHoursSum = round2(otherShifts.reduce((s, sh) => s + Number(sh.shiftHours || 0), 0));
        const dayTotalShiftHours = round2(shiftHours + otherShiftHoursSum);
        if (otherShifts.length > 0 && dayTotalShiftHours > 0 && shiftHours > 0) {
          const dayPayroll = computeDailyPayrollBreakdown(
            dayTotalShiftHours,
            dayTypeRules.standardHoursCap,
            dayTypeRules.isAllOvertime,
            dayTypeRules.isSaturday,
            isExternal
          );
          const ratio = shiftHours / dayTotalShiftHours;
          regularHours = round2(dayPayroll.regularHours * ratio);
          otHours = round2(dayPayroll.otHours * ratio);
          daysWorked = dayPayroll.daysWorked;
        }

        // Collect all activities worked across all entries
        const seenActivities = new Map<string, {
          activityCodeId?: string;
          id?: string;
          code: string;
          description: string;
          hours: number;
          chargedBusinessPartnerId?: string | null;
          chargedBusinessPartnerName?: string | null;
        }>();
        let nonZidleAllocatedHours = 0;
        for (const te of entries) {
          if (te.activitySplits && te.activitySplits.length > 0) {
            for (const s of te.activitySplits) {
              const code = s.activityCode?.code || 'N/A';
              const description = s.activityCode?.description || '';
              const h = Number(s.hours || 0);
              const chargedBpId = s.chargedBusinessPartnerId || null;
              const chargedBpName = s.chargedBusinessPartner?.name || null;
              const key = `${code}::${chargedBpId || ''}`;
              if (code.toUpperCase() !== 'ZIDLE') {
                nonZidleAllocatedHours += h;
              }
              if (seenActivities.has(key)) {
                seenActivities.get(key)!.hours += h;
              } else {
                seenActivities.set(key, {
                  activityCodeId: s.activityCodeId || s.activityCode?.id,
                  id: s.activityCodeId || s.activityCode?.id,
                  code,
                  description,
                  hours: h,
                  chargedBusinessPartnerId: chargedBpId,
                  chargedBusinessPartnerName: chargedBpName,
                });
              }
            }
          }
        }

        // Calculate idle hours: effective shiftHours - nonZidleAllocatedHours
        let idleHours = 0;
        if (seenActivities.has('ZIDLE')) {
          idleHours = seenActivities.get('ZIDLE')!.hours;
        } else if (shiftHours > 0) {
          idleHours = Math.max(0, round2(shiftHours - nonZidleAllocatedHours));
          if (idleHours > 0) {
            seenActivities.set('ZIDLE', {
              code: 'ZIDLE',
              description: 'Idle / Unallocated Hours',
              hours: idleHours,
            });
          }
        }

        const activities = Array.from(seenActivities.values());
        const primaryStatus = entries.find((e: any) => e.status)?.status || (inTime ? 'draft' : 'pending');

        const hasAttendance = Boolean(inTime || regularHours > 0 || shiftHours > 0);
        const firstEntryWithRate = entries.find((e: any) => e.appliedDailyRate !== null && Number(e.appliedDailyRate) > 0);
        const resolvedEmpRate = Number(emp.dailyRate || 0);
        const effectiveRate = firstEntryWithRate
          ? Number(firstEntryWithRate.appliedDailyRate)
          : (resolvedEmpRate > 0 ? resolvedEmpRate : null);
        const hasMissingRate = hasAttendance && !effectiveRate;

        return {
          employeeId: emp.id,
          employeeCode: emp.corporateEmployee?.employeeCode || 'N/A',
          callingName: emp.callingName || emp.corporateEmployee?.fullName || 'Worker',
          fullName: emp.corporateEmployee?.fullName || emp.callingName || '',
          tradeGroup: emp.tradeGroup?.name || 'General',
          businessPartner: isExternalBusinessPartner(emp.businessPartner)
            ? emp.businessPartner.name
            : isExternalBusinessPartner(emp.corporateEmployee?.corporateBusinessPartner)
            ? emp.corporateEmployee.corporateBusinessPartner.name
            : 'Direct / Maga',
          isExternal,
          employeeStatus: emp.status || 'active',
          isPendingTransfer: emp.status === 'pending_transfer',
          inTime,
          outTime,
          totalHours: grossHours,
          hours: regularHours,
          otHours,
          shiftHours,
          effectiveHours: shiftHours,
          daysWorked,
          breakHours,
          isLunchDeducted,
          isDinnerDeducted,
          additionalHours,
          idleHours,
          activities,
          status: primaryStatus,
          appliedDailyRate: effectiveRate,
          hasMissingRate,
          ...(otherShifts.length > 0 ? {
            dayTotalShiftHours,
            otherSupervisorShifts: otherShifts.map((s) => ({
              supervisorId: s.supervisorId,
              supervisorName: s.supervisorName,
              inTime: s.inTime,
              outTime: s.outTime,
              shiftHours: s.shiftHours,
            })),
          } : {}),
        };
      });

      // 2. Operator details (Grouped by unique operator)
      const opMap = new Map<string, {
        operator: any;
        equipmentDisplays: string[];
        equipmentIds: string[];
      }>();

      for (const a of sheet.assignments) {
        if (a.employee && operatorEmpIds.has(a.employee.id)) {
          if (!opMap.has(a.employee.id)) {
            opMap.set(a.employee.id, {
              operator: a.employee,
              equipmentDisplays: [],
              equipmentIds: [],
            });
          }
        }
      }

      for (const ea of sheet.equipmentAssignments) {
        if (ea.operator && ea.operatorId) {
          const eqDisplay =
            ea.equipment?.corporateEquipment?.standardEquipmentNumber ||
            ea.equipment?.corporateEquipment?.vehicleNo ||
            ea.equipment?.corporateEquipment?.equipmentName ||
            '—';
          if (!opMap.has(ea.operatorId)) {
            opMap.set(ea.operatorId, {
              operator: ea.operator,
              equipmentDisplays: eqDisplay !== '—' ? [eqDisplay] : [],
              equipmentIds: ea.equipmentId ? [ea.equipmentId] : [],
            });
          } else {
            const existing = opMap.get(ea.operatorId)!;
            if (eqDisplay !== '—' && !existing.equipmentDisplays.includes(eqDisplay)) {
              existing.equipmentDisplays.push(eqDisplay);
            }
            if (ea.equipmentId && !existing.equipmentIds.includes(ea.equipmentId)) {
              existing.equipmentIds.push(ea.equipmentId);
            }
          }
        }
      }

      for (const te of sheet.timeEntries) {
        if (te.employee && operatorEmpIds.has(te.employee.id)) {
          const teEqDisplay =
            (te as any).equipment?.corporateEquipment?.standardEquipmentNumber ||
            (te as any).equipment?.corporateEquipment?.vehicleNo ||
            (te as any).equipment?.corporateEquipment?.equipmentName ||
            '';
          if (!opMap.has(te.employee.id)) {
            opMap.set(te.employee.id, {
              operator: te.employee,
              equipmentDisplays: teEqDisplay ? [teEqDisplay] : [],
              equipmentIds: te.equipmentId ? [te.equipmentId] : [],
            });
          } else {
            const existing = opMap.get(te.employee.id)!;
            if (teEqDisplay && !existing.equipmentDisplays.includes(teEqDisplay)) {
              existing.equipmentDisplays.push(teEqDisplay);
            }
            if (te.equipmentId && !existing.equipmentIds.includes(te.equipmentId)) {
              existing.equipmentIds.push(te.equipmentId);
            }
          }
        }
      }

      const operatorDetails = Array.from(opMap.values()).map(({ operator: op, equipmentDisplays, equipmentIds }) => {
        const opTeList = sheet.timeEntries.filter((t) => t.employeeId === op.id);
        const firstOpTe = opTeList.find((t) => t.inTime && t.outTime) || opTeList[0];
        const inTime = firstOpTe?.inTime || '';
        const outTime = firstOpTe?.outTime || '';
        let shiftHours = 0;
        let hours = 0;
        let otHours = 0;
        let daysWorked = 0;

        const isExternal = isEmployeeExternal(op);
        const otherOpShifts = (allDayShiftsByEmp.get(op.id) || []).filter((s) => s.sheetId !== sheet.id);

        const additionalHours = firstOpTe ? Number(firstOpTe.additionalHours || 0) : 0;
        let breakHours = firstOpTe ? Number(firstOpTe.breakHours || 0) : 0;
        let isLunchDeducted = Boolean(firstOpTe?.isLunchDeducted);
        let isDinnerDeducted = Boolean(firstOpTe?.isDinnerDeducted);
        const alreadyDeducted = otherOpShifts.length > 0
          ? {
              lunch: !isLunchDeducted && otherOpShifts.some((s) => s.isLunchDeducted),
              dinner: !isDinnerDeducted && otherOpShifts.some((s) => s.isDinnerDeducted),
            }
          : undefined;

        let grossHours = 0;
        if (inTime && outTime) {
          const calc = calculateShiftAndOvertime(
            inTime,
            outTime,
            dayTypeRules.standardHoursCap,
            dayTypeRules.isAllOvertime,
            dayTypeRules.isSaturday,
            isExternal,
            mealPolicy,
            additionalHours,
            alreadyDeducted
          );
          grossHours = calc.grossHours;
          shiftHours = calc.shiftHours;
          otHours = calc.otHours;
          hours = calc.regularHours;
          daysWorked = calc.daysWorked;
          breakHours = calc.breakHours;
          isLunchDeducted = calc.isLunchDeducted;
          isDinnerDeducted = calc.isDinnerDeducted;
        } else if (opTeList.length > 0) {
          shiftHours = opTeList.reduce((sum, t) => sum + Number(t.shiftHours || 0), 0);
          grossHours = shiftHours;
          const fallbackPayroll = computeDailyPayrollBreakdown(
            shiftHours,
            dayTypeRules.standardHoursCap,
            dayTypeRules.isAllOvertime,
            dayTypeRules.isSaturday,
            isExternal
          );
          otHours = opTeList.some((t) => Number(t.overtimeHours || 0) > 0)
            ? opTeList.reduce((sum, t) => sum + Number(t.overtimeHours || 0), 0)
            : fallbackPayroll.otHours;
          hours = fallbackPayroll.regularHours;
          daysWorked = fallbackPayroll.daysWorked;
        }

        const otherOpShiftSum = round2(otherOpShifts.reduce((s, sh) => s + Number(sh.shiftHours || 0), 0));
        const dayTotalShiftHours = round2(shiftHours + otherOpShiftSum);
        if (otherOpShifts.length > 0 && dayTotalShiftHours > 0 && shiftHours > 0) {
          const dayPayroll = computeDailyPayrollBreakdown(
            dayTotalShiftHours,
            dayTypeRules.standardHoursCap,
            dayTypeRules.isAllOvertime,
            dayTypeRules.isSaturday,
            isExternal
          );
          const ratio = shiftHours / dayTotalShiftHours;
          hours = round2(dayPayroll.regularHours * ratio);
          otHours = round2(dayPayroll.otHours * ratio);
          daysWorked = dayPayroll.daysWorked;
        }
        const eqDisplay = equipmentDisplays.length > 0 ? equipmentDisplays.join(', ') : '—';
        const hasAttendance = Boolean(inTime || hours > 0 || shiftHours > 0);
        const opEntryWithRate = opTeList.find((t: any) => t.appliedDailyRate !== null && Number(t.appliedDailyRate) > 0);
        const opResolvedEmpRate = Number(op.dailyRate || 0);
        const opEffectiveRate = opEntryWithRate
          ? Number(opEntryWithRate.appliedDailyRate)
          : (opResolvedEmpRate > 0 ? opResolvedEmpRate : null);
        const opHasMissingRate = hasAttendance && !opEffectiveRate;

        return {
          operatorId: op.id,
          operatorCode: op.corporateEmployee?.employeeCode || 'N/A',
          callingName: op.callingName || op.corporateEmployee?.fullName || 'Operator',
          fullName: op.corporateEmployee?.fullName || op.callingName || '',
          tradeGroup: op.tradeGroup?.name || 'Machine Operator',
          isExternal,
          employeeStatus: op.status || 'active',
          isPendingTransfer: op.status === 'pending_transfer',
          inTime,
          outTime,
          totalHours: grossHours,
          hours,
          otHours,
          shiftHours,
          effectiveHours: shiftHours,
          daysWorked,
          breakHours,
          isLunchDeducted,
          isDinnerDeducted,
          additionalHours,
          assignedEquipmentId: equipmentIds[0] || null,
          assignedEquipmentDisplay: eqDisplay,
          status: firstOpTe?.status || (inTime ? 'draft' : 'pending'),
          notes: firstOpTe?.remarks || '',
          appliedDailyRate: opEffectiveRate,
          hasMissingRate: opHasMissingRate,
        };
      });

      // 3. Equipment details (Method 2: Show only equipment that have actual logged hours/usage)
      const allEquipmentDetails = sheet.equipmentAssignments.map((ea) => {
        const eq = ea.equipment;
        const corp = eq?.corporateEquipment;
        const log = ea.dailyLog;
        const primaryUnit = (log?.unitCode || eq?.meterUnitCode || corp?.unit || 'hrs').toLowerCase();
        const condition = eq?.condition || corp?.condition || 'DRY';
        const initialMeter = Number(log?.initialMeter || 0);
        const finalMeter = Number(log?.finalMeter || 0);
        const isHrUnit = isHoursBasedEquipmentUnit(primaryUnit);

        const splits = (log?.activities || []).map((act) => ({
          activityCode: act.activityCode?.code || 'N/A',
          activityDesc: act.activityCode?.description || '',
          unit: primaryUnit || 'hrs',
          utilization: roundUtil5(act.utilization || 0),
        }));

        const splitsSum = roundUtil5(splits.reduce((s, a) => s + Number(a.utilization || 0), 0));
        const rawTotalUtil = roundUtil5(log?.totalUtilization || 0);
        const totalMileage = Number(log?.totalMileage || 0);
        const loggedQuantity = splits.length > 0
          ? splitsSum
          : (rawTotalUtil > 0
              ? rawTotalUtil
              : (primaryUnit === 'km'
                  ? roundUtil5(totalMileage)
                  : (isHrUnit ? roundUtil5(log?.netRunningHours || log?.workingHours || 0) : 0)));

        const netHours = isHrUnit
          ? loggedQuantity
          : Number(log?.netRunningHours || log?.workingHours || 0);
        const workingHours = isHrUnit
          ? loggedQuantity
          : Number(log?.workingHours || log?.netRunningHours || 0);
        const idleHours = Number(log?.idleHours || 0);
        const fuelLiters = Number(log?.fuelLiters || 0);

        const isLogged = netHours > 0 || workingHours > 0 || loggedQuantity > 0 || fuelLiters > 0 || splits.length > 0;

        return {
          equipmentId: ea.equipmentId,
          equipmentCode: corp?.standardEquipmentNumber || corp?.vehicleNo || '—',
          equipmentName: corp?.equipmentName || '',
          vehicleNo: corp?.vehicleNo || '—',
          magaNo: corp?.standardEquipmentNumber || '—',
          condition,
          primaryUnit,
          loggedQuantity,
          initialMeter,
          finalMeter,
          netHours,
          workingHours,
          idleHours,
          fuelLiters,
          totalMileage,
          remarks: log?.remarks || '',
          status: log?.status === 'approved' ? 'approved' : (isLogged ? 'logged' : 'assigned'),
          isLogged,
          splits,
        };
      });

      // Filter only machines that were actually logged by supervisor
      const equipmentDetails = allEquipmentDetails.filter((e) => e.isLogged || e.status === 'approved');

      const laborHours = workerDetails.reduce((sum, w) => sum + Number(w.hours || 0), 0);
      const laborOvertime = workerDetails.reduce((sum, w) => sum + Number(w.otHours || 0), 0);
      const equipmentFuel = equipmentDetails.reduce((sum, e) => sum + Number(e.fuelLiters || 0), 0);
      const equipmentDays = roundUtil5(
        equipmentDetails.reduce(
          (sum, e) =>
            sum +
            (e.primaryUnit === 'mth' || e.primaryUnit === 'day' || e.primaryUnit === 'days'
              ? e.loggedQuantity > 0
                ? e.loggedQuantity
                : 0
              : 0),
          0
        )
      );

      // For submitted or approved labor/overall sheets, only show workers who actually attended/worked
      // (any unworked roster assignments are considered absent/unassigned)
      const isLaborFinished =
        sheet.laborStatus === 'submitted' ||
        sheet.laborStatus === 'approved' ||
        sheet.status === 'submitted' ||
        sheet.status === 'approved';
      const displayWorkers = isLaborFinished
        ? workerDetails.filter((w) => w.inTime || Number(w.hours || 0) > 0 || Number(w.shiftHours || 0) > 0)
        : workerDetails;

      const laborAssignedCount = isLaborFinished
        ? displayWorkers.length
        : Math.max(
            sheet.assignments.filter((a) => a.employee && !operatorEmpIds.has(a.employee.id)).length,
            workerDetails.length
          );
      const laborWorkedCount = displayWorkers.filter((w) => w.inTime || w.hours > 0).length;
      const operatorsWorkedCount = operatorDetails.filter((o) => o.inTime || o.hours > 0).length;
      const equipmentRunningCount = equipmentDetails.filter((e) => e.netHours > 0 || e.loggedQuantity > 0).length;
      const missingRatesCount = displayWorkers.filter((w) => w.hasMissingRate).length + operatorDetails.filter((o) => o.hasMissingRate).length;

      const effectiveStatus = computeEffectiveSheetStatus(sheet, {
        hasLabor: displayWorkers.length > 0 || laborAssignedCount > 0,
        hasOperators: operatorDetails.length > 0,
        hasEquipment: equipmentDetails.length > 0,
      });

      const groupData = {
        supervisorId: sup.id,
        supervisorName: sup.fullName,
        username: sup.username,
        status: effectiveStatus,
        sheetStatus: sheet.status,
        laborStatus: sheet.laborStatus,
        operatorStatus: sheet.operatorStatus,
        equipmentStatus: sheet.equipmentStatus,
        submittedAt: sheet.submittedAt,
        approvedAt: sheet.approvedAt,
        assignedCount: laborAssignedCount,
        workedCount: laborWorkedCount,
        totalHours: laborHours,
        totalOvertime: laborOvertime,
        missingRatesCount,
        counts: {
          laborAssigned: laborAssignedCount,
          laborWorked: laborWorkedCount,
          operatorsAssigned: operatorDetails.length,
          operatorsWorked: operatorsWorkedCount,
          equipmentAssigned: equipmentDetails.length,
          equipmentRunning: equipmentRunningCount,
          missingRates: missingRatesCount,
        },
        totals: {
          laborHours,
          laborOvertime,
          equipmentFuel,
          equipmentDays,
        },
        workers: displayWorkers,
        operators: operatorDetails,
        equipment: equipmentDetails,
      };

      // Skip completely empty sheets or sheets without any operational activity
      // (e.g. admin test view, supervisor with 0 logs, or sheets with 0 time entries and 0 equipment logs)
      const hasActualOperationalActivity =
        sheet.timeEntries.length > 0 ||
        sheet.equipmentAssignments.length > 0 ||
        displayWorkers.some((w) => w.inTime || Number(w.hours || 0) > 0) ||
        operatorDetails.some((o) => o.inTime || Number(o.hours || 0) > 0) ||
        equipmentDetails.length > 0;

      if (!hasActualOperationalActivity) {
        continue;
      }

      if (effectiveStatus === 'approved') {
        approved.push(groupData);
      } else if (effectiveStatus === 'submitted') {
        submitted.push(groupData);
      } else {
        notSubmitted.push(groupData);
      }
    }

    const allGroups = [...submitted, ...notSubmitted, ...approved];

    res.json({
      date: dateStr,
      dayType: {
        name: dayTypeRules.name,
        standardHoursCap: dayTypeRules.standardHoursCap,
        isAllOvertime: dayTypeRules.isAllOvertime,
      },
      submitted,
      notSubmitted,
      approved,
      stats: {
        totalSupervisors: allGroups.length,
        submittedCount: submitted.length,
        notSubmittedCount: notSubmitted.length,
        approvedCount: approved.length,
        totalWorkers: allGroups.reduce((sum, g) => sum + (g.counts?.laborAssigned || 0) + (g.counts?.operatorsAssigned || 0), 0),
        labor: {
          totalAssigned: allGroups.reduce((sum, g) => sum + (g.counts?.laborAssigned || 0), 0),
          attendedCount: allGroups.reduce((sum, g) => sum + (g.counts?.laborWorked || 0), 0),
          totalNormalHours: Math.round(allGroups.reduce((sum, g) => sum + (g.totals?.laborHours || 0), 0) * 100) / 100,
          totalOtHours: Math.round(allGroups.reduce((sum, g) => sum + (g.totals?.laborOvertime || 0), 0) * 100) / 100,
        },
        operators: {
          totalAssigned: allGroups.reduce((sum, g) => sum + (g.counts?.operatorsAssigned || 0), 0),
          deployedCount: allGroups.reduce((sum, g) => sum + (g.counts?.operatorsWorked || 0), 0),
          mappedCount: allGroups.reduce(
            (sum, g) =>
              sum +
              (g.operators || []).filter((o: any) => o.assignedEquipmentId || (o.assignedEquipmentDisplay && o.assignedEquipmentDisplay !== '—')).length,
            0
          ),
        },
        equipment: {
          totalAssigned: allGroups.reduce((sum, g) => sum + (g.counts?.equipmentAssigned || 0), 0),
          runningCount: allGroups.reduce((sum, g) => sum + (g.counts?.equipmentRunning || 0), 0),
          totalDays: allGroups.reduce((sum, g) => sum + (g.totals?.equipmentDays || 0), 0),
          totalHours: 0,
          totalFuelLiters: allGroups.reduce((sum, g) => sum + (g.totals?.equipmentFuel || 0), 0),
        },
      },
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error fetching approval overview:', error);
    res.status(500).json({ error: 'Failed to fetch approval overview' });
  }
};

// 7.1 POST /api/time-entries/approve — Approve time entries
export const approveTimeEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { supervisorId, date } = req.body || {};
    const scope = normalizeScope(req.body?.scope);
    if (!date) {
      res.status(400).json({ error: 'date (YYYY-MM-DD) is required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const approvedAt = new Date();

    const sheetWhere: Record<string, any> = { projectId, date: targetDate };
    if (supervisorId) sheetWhere.supervisorId = supervisorId;

    const sheets = await prisma.mF_OP_DailySheet.findMany({
      where: sheetWhere,
      select: {
        id: true,
        laborStatus: true,
        operatorStatus: true,
        equipmentStatus: true,
      },
    });

    const sheetIds = sheets.map((s) => s.id);
    const includeLabor = scope === 'all' || scope === 'labor';
    const includeOperators = scope === 'all' || scope === 'operators';
    const includeEquipment = scope === 'all' || scope === 'equipment';

    // Exclude terminal provisional statuses (`voided`, `conflict`) from all approval checks
    // and keep `pending_transfer` workers as `submitted` until the releasing site approves the transfer.
    const scopedEntryWhere: Record<string, any> = {
      dailySheetId: { in: sheetIds },
      status: { notIn: ['voided', 'conflict'] },
    };
    if (scope === 'labor') {
      scopedEntryWhere.employee = buildScopeEmployeeFilter('labor');
    } else if (scope === 'operators') {
      scopedEntryWhere.employee = buildScopeEmployeeFilter('operators');
    }

    const approvableEntryWhere: Record<string, any> = {
      ...scopedEntryWhere,
      AND: [
        ...(scopedEntryWhere.employee ? [{ employee: scopedEntryWhere.employee }] : []),
        { employee: { status: { not: 'pending_transfer' } } },
      ],
    };
    delete approvableEntryWhere.employee;

    const pendingTransferEntryWhere: Record<string, any> = {
      ...scopedEntryWhere,
      AND: [
        ...(scopedEntryWhere.employee ? [{ employee: scopedEntryWhere.employee }] : []),
        { employee: { status: 'pending_transfer' } },
      ],
    };
    delete pendingTransferEntryWhere.employee;

    const heldPendingTransferEntries =
      includeLabor || includeOperators
        ? await prisma.mF_OP_TimeEntry.findMany({
            where: pendingTransferEntryWhere,
            select: {
              id: true,
              dailySheetId: true,
              employee: {
                select: {
                  isOperator: true,
                  corporateEmployee: { select: { isOperator: true } },
                },
              },
            },
          })
        : [];

    const heldPendingTransferCount = heldPendingTransferEntries.length;
    const sheetsWithHeldLabor = new Set<string>();
    const sheetsWithHeldOperators = new Set<string>();
    for (const entry of heldPendingTransferEntries) {
      if (!entry.dailySheetId) continue;
      const isOp = Boolean(entry.employee?.isOperator || entry.employee?.corporateEmployee?.isOperator);
      if (isOp) sheetsWithHeldOperators.add(entry.dailySheetId);
      else sheetsWithHeldLabor.add(entry.dailySheetId);
    }

    if (includeLabor || includeOperators) {
      const [incompleteApproveEntries, unratedEntries] = await Promise.all([
        prisma.mF_OP_TimeEntry.findMany({
          where: {
            ...approvableEntryWhere,
            OR: [
              { AND: [{ inTime: { not: null } }, { outTime: null }] },
              { AND: [{ inTime: null }, { outTime: { not: null } }] },
            ],
          },
          select: {
            employeeId: true,
            employee: {
              select: {
                callingName: true,
                corporateEmployee: { select: { employeeCode: true, fullName: true } },
              },
            },
          },
        }),
        prisma.mF_OP_TimeEntry.findMany({
          where: {
            ...approvableEntryWhere,
            OR: [
              { shiftHours: { gt: 0 } },
              { inTime: { not: null } },
            ],
            AND: [
              ...approvableEntryWhere.AND,
              {
                OR: [
                  { appliedDailyRate: null },
                  { appliedDailyRate: 0 },
                ],
              },
            ],
          },
          include: {
            employee: {
              include: {
                corporateEmployee: {
                  include: { tradeGroup: true },
                },
                tradeGroup: true,
              },
            },
          },
        }),
      ]);

      if (incompleteApproveEntries.length > 0) {
        const names = incompleteApproveEntries
          .slice(0, 5)
          .map((te) => {
            const name =
              te.employee?.callingName ||
              te.employee?.corporateEmployee?.fullName ||
              'Worker';
            const code = te.employee?.corporateEmployee?.employeeCode;
            return code ? `${name} (${code})` : name;
          })
          .join(', ');
        const extra =
          incompleteApproveEntries.length > 5
            ? ` +${incompleteApproveEntries.length - 5} more`
            : '';
        res.status(400).json({
          error: `Cannot approve daily sheet: ${incompleteApproveEntries.length} worker(s) have incomplete In/Out times (${names}${extra}). Please complete Out times before approving.`,
          code: 'INCOMPLETE_TIME_ENTRY',
        });
        return;
      }

      // Validate daily rates for all attended entries in scope before approving (Method 2: Flag & Block at Approval)
      if (unratedEntries.length > 0) {
        const rateCtx = await loadProjectRateLookupContext(projectId);
        const entriesStillMissingRate: string[] = [];
        const rateBackfills: Array<{ id: string; rate: number }> = [];

        for (const te of unratedEntries) {
          const resolvedRate = resolveSnapshotEmployeeDailyRateFromContext(rateCtx, te.employee);

          if (resolvedRate !== null && resolvedRate > 0) {
            rateBackfills.push({ id: te.id, rate: resolvedRate });
          } else {
            const name = te.employee?.corporateEmployee?.fullName || te.employee?.callingName || 'Worker';
            const code = te.employee?.corporateEmployee?.employeeCode || te.employeeId;
            entriesStillMissingRate.push(`${name} (${code})`);
          }
        }

        if (entriesStillMissingRate.length > 0) {
          res.status(400).json({
            error: `Cannot approve daily sheet: ${entriesStillMissingRate.length} worker(s) have no daily rate or trade group rate configured (${entriesStillMissingRate.join(', ')}). Please configure daily rates in Master Data before approving.`,
            code: 'MISSING_DAILY_RATE',
            missingWorkers: entriesStillMissingRate,
          });
          return;
        }

        if (rateBackfills.length > 0) {
          const valueRows = rateBackfills.map((b) => Prisma.sql`(${b.id}::text, ${b.rate}::numeric(10,2))`);
          await prisma.$executeRaw(Prisma.sql`
            UPDATE "MF_L_TIME_ENTRY" AS t
            SET "applied_daily_rate" = v.rate, "updated_at" = NOW()
            FROM (VALUES ${Prisma.join(valueRows)}) AS v(id, rate)
            WHERE t."time_entry_id" = v.id
          `);
        }
      }
    }

    if (sheets.length > 0) {
      await Promise.all(
        sheets.map((sheet) => {
          const nextLabor = includeLabor
            ? sheetsWithHeldLabor.has(sheet.id)
              ? 'submitted'
              : 'approved'
            : sheet.laborStatus;
          const nextOperator = includeOperators
            ? sheetsWithHeldOperators.has(sheet.id)
              ? 'submitted'
              : 'approved'
            : sheet.operatorStatus;
          const nextEquipment = includeEquipment ? 'approved' : sheet.equipmentStatus;
          const overall = computeOverallSheetState(nextLabor, nextOperator, nextEquipment);
          return prisma.mF_OP_DailySheet.update({
            where: { id: sheet.id },
            data: {
              laborStatus: nextLabor,
              operatorStatus: nextOperator,
              equipmentStatus: nextEquipment,
              status: overall.status,
              isLocked: overall.isLocked,
              approvedAt,
            },
          });
        })
      );
    }

    let approvedTimeCount = 0;
    if (includeLabor || includeOperators) {
      // Ensure any remaining labor shift shortage is balanced as ZIDLE before approving (never for operators)
      if (includeLabor) {
        const unapprovedLaborEntries = await prisma.mF_OP_TimeEntry.findMany({
          where: approvableEntryWhere,
          include: {
            employee: {
              select: {
                isOperator: true,
                corporateEmployee: { select: { isOperator: true } },
              },
            },
            activitySplits: {
              include: { activityCode: true },
            },
          },
        });

        const pendingZidleOps: Array<{
          timeEntryId: string;
          targetZidleHours: number;
          existingZidleSplitId: string | null;
        }> = [];

        for (const te of unapprovedLaborEntries) {
          const isOp = Boolean(te.employee?.isOperator || te.employee?.corporateEmployee?.isOperator);
          if (isOp) continue;

          const effShift = Number(te.shiftHours || 0);
          if (effShift <= 0) continue;

          const splits = te.activitySplits || [];
          const { existingZidleHours, targetZidleHours } = computeZidleTargetHours(
            effShift,
            splits.map((s) => ({ hours: s.hours, code: s.activityCode?.code }))
          );

          if (targetZidleHours > 0 && Math.abs(targetZidleHours - existingZidleHours) > 0.005) {
            const existingZidle = splits.find(
              (s) => s.activityCode?.code?.toUpperCase() === 'ZIDLE' && !s.chargedBusinessPartnerId
            );
            pendingZidleOps.push({
              timeEntryId: te.id,
              targetZidleHours,
              existingZidleSplitId: existingZidle?.id || null,
            });
          }
        }

        if (pendingZidleOps.length > 0) {
          const actCache = new Map<string, string>();
          const zidleId = await resolveProjectActivityId('ZIDLE', projectId, actCache);
          const toCreateZidle: Array<{
            timeEntryId: string;
            activityCodeId: string;
            chargedBusinessPartnerId: null;
            hours: number;
          }> = [];
          const updatePromises: Promise<any>[] = [];

          for (const op of pendingZidleOps) {
            if (op.existingZidleSplitId) {
              updatePromises.push(
                prisma.mF_OP_LaborActivitySplit.update({
                  where: { id: op.existingZidleSplitId },
                  data: { hours: op.targetZidleHours },
                })
              );
            } else {
              toCreateZidle.push({
                timeEntryId: op.timeEntryId,
                activityCodeId: zidleId,
                chargedBusinessPartnerId: null,
                hours: op.targetZidleHours,
              });
            }
          }

          await Promise.all([
            toCreateZidle.length > 0
              ? prisma.mF_OP_LaborActivitySplit.createMany({ data: toCreateZidle })
              : Promise.resolve(),
            ...updatePromises,
          ]);
        }
      }

      const timeResult = await prisma.mF_OP_TimeEntry.updateMany({
        where: approvableEntryWhere,
        data: { status: 'approved' },
      });
      approvedTimeCount = timeResult.count;
    }

    if (includeEquipment) {
      const eqAssignments = await prisma.mF_OP_DailyEquipmentAssignment.findMany({
        where: { dailySheetId: { in: sheetIds } },
        select: { id: true },
      });

      if (eqAssignments.length > 0) {
        await prisma.mF_OP_EquipmentDailyLog.updateMany({
          where: { assignmentId: { in: eqAssignments.map((a) => a.id) } },
          data: { status: 'approved' },
        });
      }
    }

    res.json({
      success: true,
      scope,
      approvedCount: approvedTimeCount,
      heldPendingTransferCount,
      message:
        heldPendingTransferCount > 0
          ? `Approved ${approvedTimeCount} entries. ${heldPendingTransferCount} pending-transfer entry/entries kept as submitted until transfer release is approved.`
          : scope === 'all'
          ? `Successfully approved daily records for ${sheets.length} supervisor sheet(s).`
          : `Successfully approved ${scope} records for ${sheets.length} supervisor sheet(s).`,
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ActivityCodeRequiredError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error approving daily entries:', error);
    res.status(500).json({ error: 'Failed to approve daily entries' });
  }
};

// 7.2 POST /api/time-entries/reject — Reject time entries / return to draft (supports per-tab scope)
export const rejectTimeEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { supervisorId, date, reason } = req.body || {};
    const scope = normalizeScope(req.body?.scope);
    if (!date || !supervisorId) {
      res.status(400).json({ error: 'supervisorId and date are required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);

    const sheet = await prisma.mF_OP_DailySheet.findUnique({
      where: {
        projectId_supervisorId_date: {
          projectId,
          supervisorId,
          date: targetDate,
        },
      },
    });

    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    const returnedRemark = cleanReason ? `Returned: ${cleanReason}` : 'Returned for corrections by Admin.';

    if (sheet) {
      const includeLabor = scope === 'all' || scope === 'labor';
      const includeOperators = scope === 'all' || scope === 'operators';
      const includeEquipment = scope === 'all' || scope === 'equipment';

      const nextLabor = includeLabor ? 'draft' : sheet.laborStatus;
      const nextOperator = includeOperators ? 'draft' : sheet.operatorStatus;
      const nextEquipment = includeEquipment ? 'draft' : sheet.equipmentStatus;
      const overall = computeOverallSheetState(nextLabor, nextOperator, nextEquipment);

      await prisma.mF_OP_DailySheet.update({
        where: { id: sheet.id },
        data: {
          laborStatus: nextLabor,
          operatorStatus: nextOperator,
          equipmentStatus: nextEquipment,
          status: overall.status,
          isLocked: overall.isLocked,
          remarks: returnedRemark,
        },
      });

      if (includeLabor || includeOperators) {
        const entryWhere: Record<string, any> = {
          dailySheetId: sheet.id,
          status: { notIn: ['voided', 'conflict'] },
        };
        if (scope === 'labor') {
          entryWhere.employee = buildScopeEmployeeFilter('labor');
        } else if (scope === 'operators') {
          entryWhere.employee = buildScopeEmployeeFilter('operators');
        }
        await prisma.mF_OP_TimeEntry.updateMany({
          where: entryWhere,
          data: { status: 'draft', remarks: cleanReason ? `Returned: ${cleanReason}` : undefined },
        });
      }

      if (includeEquipment) {
        const eqAssignments = await prisma.mF_OP_DailyEquipmentAssignment.findMany({
          where: { dailySheetId: sheet.id },
          select: { id: true },
        });

        if (eqAssignments.length > 0) {
          await prisma.mF_OP_EquipmentDailyLog.updateMany({
            where: { assignmentId: { in: eqAssignments.map((a) => a.id) } },
            data: { status: 'draft' },
          });
        }
      }
    }

    res.json({
      success: true,
      scope,
      message:
        scope === 'all'
          ? 'Daily records returned to draft for supervisor editing.'
          : `${scope} records returned to draft for editing.`,
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error rejecting daily entries:', error);
    res.status(500).json({ error: 'Failed to return daily entries to draft' });
  }
};

// 7.3 POST /api/time-entries/admin-adjust — Admin inline adjustment
export const adminAdjustWorkerTimeEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      supervisorId,
      employeeId,
      date,
      inTime,
      outTime,
      hours,
      overtimeHours,
      additionalHours,
      activityCodeId,
      activityCode,
      activitySplits,
    } = req.body || {};
    if (!employeeId || !date) {
      res.status(400).json({ error: 'employeeId and date are required' });
      return;
    }

    if (inTime && parseHHmmToMinutes(inTime) === null) {
      res.status(400).json({ error: 'Invalid inTime format. Expected HH:mm' });
      return;
    }
    if (outTime && parseHHmmToMinutes(outTime) === null) {
      res.status(400).json({ error: 'Invalid outTime format. Expected HH:mm' });
      return;
    }
    if (!inTime && outTime) {
      res.status(400).json({ error: 'Out time cannot be recorded without an In time.' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);
    const addHoursVal = Math.max(0, toFiniteNumber(additionalHours, 0));

    let calculatedHours = inTime && outTime ? toFiniteNumber(hours, 0) : 0;
    let calculatedOt = inTime && outTime ? toFiniteNumber(overtimeHours, 0) : 0;
    let breakHours = 0;
    let regularHours = calculatedHours;
    let daysWorked = 0;
    let isLunchDeducted = false;
    let isDinnerDeducted = false;

    const [emp, allDayEntries] = await Promise.all([
      prisma.mF_P_Employee.findUnique({
        where: { id: employeeId },
        select: {
          dailyRate: true,
          tradeGroupId: true,
          businessPartnerId: true,
          businessPartner: { select: { name: true, type: true } },
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              dailyRate: true,
              tradeGroupId: true,
              corporateBusinessPartnerId: true,
              corporateBusinessPartner: { select: { name: true, type: true } },
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      }),
      prisma.mF_OP_TimeEntry.findMany({
        where: { projectId, employeeId, date: targetDate },
        orderBy: { createdAt: 'asc' },
        include: {
          activitySplits: { include: { activityCode: true } },
          dailySheet: {
            select: {
              id: true,
              supervisorId: true,
              supervisor: { select: { fullName: true, username: true } },
            },
          },
        },
      }),
    ]);
    const isExternal = isEmployeeExternal(emp);

    // Resolve the target supervisor's dailySheet strictly so we never overwrite another supervisor's shift
    let targetDailySheetId: string | null = null;
    if (supervisorId) {
      const sheet = await getOrCreateDailySheet(projectId, supervisorId, targetDate);
      targetDailySheetId = sheet.id;
    } else if (allDayEntries.length > 0 && allDayEntries[0].dailySheetId) {
      targetDailySheetId = allDayEntries[0].dailySheetId;
    } else {
      const assignment = await prisma.mF_OP_DailyAssignment.findFirst({
        where: { employeeId, dailySheet: { projectId, date: targetDate } },
        select: { dailySheetId: true },
      });
      if (assignment?.dailySheetId) {
        targetDailySheetId = assignment.dailySheetId;
      }
    }

    if (!targetDailySheetId) {
      res.status(400).json({ error: 'Unable to resolve supervisor daily sheet for this adjustment.' });
      return;
    }

    const otherSheetEntries = allDayEntries.filter((e) => e.dailySheetId !== targetDailySheetId);
    const entries = allDayEntries.filter((e) => e.dailySheetId === targetDailySheetId);

    // Conflict Protection: block overlapping shifts with OTHER supervisors before mutating DB
    if (inTime && outTime) {
      const conflicting = otherSheetEntries.find((oe) =>
        oe.inTime && oe.outTime
          ? doShiftsOverlap(inTime, outTime, oe.inTime, oe.outTime)
          : oe.inTime
          ? doesCheckInConflict(oe.inTime, inTime, outTime)
          : false
      );
      if (conflicting) {
        const supName = conflicting.dailySheet?.supervisor?.fullName || conflicting.dailySheet?.supervisor?.username || 'another supervisor';
        res.status(409).json({
          error: `Time conflict: Worker is already recorded by Supervisor ${supName} from ${conflicting.inTime} to ${conflicting.outTime || '--:--'}.`,
        });
        return;
      }
    }

    const alreadyDeducted = getAlreadyDeductedFromEntries(otherSheetEntries);

    let grossHours = 0;
    if (inTime && outTime) {
      const calc = calculateShiftAndOvertime(
        inTime,
        outTime,
        standardHoursCap,
        isAllOvertime,
        isSaturday,
        isExternal,
        mealPolicy,
        addHoursVal,
        alreadyDeducted
      );
      grossHours = calc.grossHours;
      calculatedHours = calc.shiftHours;
      calculatedOt = calc.otHours;
      breakHours = calc.breakHours;
      regularHours = calc.regularHours;
      daysWorked = calc.daysWorked;
      isLunchDeducted = calc.isLunchDeducted;
      isDinnerDeducted = calc.isDinnerDeducted;
    }

    // Resolve multiple activity splits if provided
    const zidleId = await resolveProjectActivityId('ZIDLE', projectId);
    const resolvedSplitsMap = new Map<string, { activityCodeId: string; hours: number; chargedBusinessPartnerId: string | null; isZidle: boolean }>();
    if (Array.isArray(activitySplits) && activitySplits.length > 0) {
      for (const sp of activitySplits) {
        const rawId = (sp.activityCodeId || sp.activityId || sp.activityCode || '').toString().trim();
        const spHours = round2(Math.max(0, toFiniteNumber(sp.hours, 0)));
        const chargedBpId = sp.chargedBusinessPartnerId ? String(sp.chargedBusinessPartnerId).trim() : null;
        if (rawId && spHours > 0) {
          const resId = await resolveProjectActivityId(rawId, projectId);
          if (resId) {
            const key = `${resId}::${chargedBpId || ''}`;
            const prev = resolvedSplitsMap.get(key);
            resolvedSplitsMap.set(key, {
              activityCodeId: resId,
              hours: round2((prev?.hours || 0) + spHours),
              chargedBusinessPartnerId: chargedBpId || null,
              isZidle: resId === zidleId,
            });
          }
        }
      }
    }

    // Resolve single activity code if provided and no splits array
    let targetActivityId: string | null = null;
    const rawActivityInput = (activityCodeId || activityCode || '').toString().trim();
    if (rawActivityInput && resolvedSplitsMap.size === 0) {
      targetActivityId = await resolveProjectActivityId(rawActivityInput, projectId);
    }

    const resolvedSplits = Array.from(resolvedSplitsMap.values());
    if (resolvedSplits.length > 0 && calculatedHours > 0) {
      const nonZidleSum = round2(resolvedSplits.filter((s) => !s.isZidle).reduce((sum, s) => sum + s.hours, 0));
      if (nonZidleSum > calculatedHours + 0.01) {
        res.status(400).json({
          error: `Activity hours (${nonZidleSum}h) cannot exceed shift hours (${calculatedHours}h).`,
        });
        return;
      }
      // Balance remainder to ZIDLE automatically
      const remainder = round2(calculatedHours - nonZidleSum);
      const filtered = resolvedSplits.filter((s) => !s.isZidle);
      if (remainder > 0) {
        filtered.push({
          activityCodeId: zidleId,
          hours: remainder,
          chargedBusinessPartnerId: null,
          isZidle: true,
        });
      }
      resolvedSplits.splice(0, resolvedSplits.length, ...filtered);
    }

    let primaryEntryId: string | null = null;

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${targetDailySheetId!}))`;

      if (entries.length > 0) {
        const primary = entries.find((e) => e.activitySplits.length > 0) || entries[0];
        const redundant = entries.filter((e) => e.id !== primary.id);
        primaryEntryId = primary.id;

        if (redundant.length > 0) {
          const redIds = redundant.map((r) => r.id);
          await tx.mF_OP_LaborActivitySplit.deleteMany({
            where: { timeEntryId: { in: redIds } },
          });
          await tx.mF_OP_TimeEntry.deleteMany({
            where: { id: { in: redIds } },
          });
        }

        await tx.mF_OP_TimeEntry.update({
          where: { id: primary.id },
          data: {
            inTime,
            outTime,
            breakHours,
            isLunchDeducted,
            isDinnerDeducted,
            additionalHours: addHoursVal,
            shiftHours: calculatedHours,
            overtimeHours: calculatedOt,
            effectiveDayTypeId: effectiveDayTypeId || undefined,
            remarks: 'Adjusted by Admin',
          },
        });

        if (resolvedSplits.length > 0) {
          await tx.mF_OP_LaborActivitySplit.deleteMany({
            where: { timeEntryId: primary.id },
          });
          await tx.mF_OP_LaborActivitySplit.createMany({
            data: resolvedSplits.map((sp) => ({
              id: crypto.randomUUID(),
              timeEntryId: primary.id,
              activityCodeId: sp.activityCodeId,
              chargedBusinessPartnerId: sp.chargedBusinessPartnerId,
              hours: sp.hours,
            })),
          });
        } else if (targetActivityId) {
          await tx.mF_OP_LaborActivitySplit.deleteMany({
            where: { timeEntryId: primary.id },
          });
          await tx.mF_OP_LaborActivitySplit.create({
            data: {
              id: crypto.randomUUID(),
              timeEntryId: primary.id,
              activityCodeId: targetActivityId,
              hours: calculatedHours,
            },
          });
        } else {
          const existingSplits = await tx.mF_OP_LaborActivitySplit.findMany({
            where: { timeEntryId: primary.id },
          });

          if (existingSplits.length > 1) {
            const oldSplitSum = existingSplits.reduce((s, x) => s + Number(x.hours || 0), 0);
            let allocated = 0;
            for (let i = 0; i < existingSplits.length; i++) {
              const split = existingSplits[i];
              let newHours = oldSplitSum > 0
                ? Math.round((Number(split.hours || 0) / oldSplitSum) * calculatedHours * 100) / 100
                : Math.round((calculatedHours / existingSplits.length) * 100) / 100;
              if (i === existingSplits.length - 1) {
                newHours = Math.max(0, Math.round((calculatedHours - allocated) * 100) / 100);
              } else {
                allocated += newHours;
              }
              await tx.mF_OP_LaborActivitySplit.update({
                where: { id: split.id },
                data: { hours: newHours },
              });
            }
          } else if (existingSplits.length === 1) {
            await tx.mF_OP_LaborActivitySplit.update({
              where: { id: existingSplits[0].id },
              data: { hours: calculatedHours },
            });
          }
        }

        await tx.mF_OP_DailySheet.update({
          where: { id: targetDailySheetId! },
          data: { updatedAt: new Date() },
        });
      } else {
        const snapRate = await resolveSnapshotEmployeeDailyRate(projectId, emp);
        const snapBpId = resolveSnapshotExternalBpId(emp);

        const created = await tx.mF_OP_TimeEntry.create({
          data: {
            projectId,
            dailySheetId: targetDailySheetId,
            employeeId,
            recordedById: supervisorId || null,
            date: targetDate,
            effectiveDayTypeId,
            inTime,
            outTime,
            shiftHours: calculatedHours,
            overtimeHours: calculatedOt,
            breakHours,
            isLunchDeducted,
            isDinnerDeducted,
            additionalHours: addHoursVal,
            appliedDailyRate: snapRate,
            appliedBusinessPartnerId: snapBpId,
            status: 'submitted',
            remarks: 'Adjusted by Admin',
          },
        });
        primaryEntryId = created.id;

        if (resolvedSplits.length > 0) {
          await tx.mF_OP_LaborActivitySplit.createMany({
            data: resolvedSplits.map((sp) => ({
              id: crypto.randomUUID(),
              timeEntryId: created.id,
              activityCodeId: sp.activityCodeId,
              chargedBusinessPartnerId: sp.chargedBusinessPartnerId,
              hours: sp.hours,
            })),
          });
        } else if (targetActivityId) {
          await tx.mF_OP_LaborActivitySplit.create({
            data: {
              id: crypto.randomUUID(),
              timeEntryId: created.id,
              activityCodeId: targetActivityId,
              hours: calculatedHours,
            },
          });
        }
      }

      await rebalanceDraftMealsForEmployeesOnDate(
        projectId,
        targetDate,
        [employeeId],
        mealPolicy,
        { standardHoursCap, isAllOvertime, isSaturday },
        tx
      );
    });

    // Retrieve fresh activities list
    let resultActivities: any[] = [];
    if (primaryEntryId) {
      const splits = await prisma.mF_OP_LaborActivitySplit.findMany({
        where: { timeEntryId: primaryEntryId },
        include: {
          activityCode: { select: { id: true, code: true, description: true } },
          chargedBusinessPartner: { select: { id: true, code: true, name: true } },
        },
      });
      resultActivities = splits.map((s) => ({
        activityCodeId: s.activityCodeId,
        id: s.activityCode?.id || s.activityCodeId,
        code: s.activityCode?.code || 'N/A',
        description: s.activityCode?.description || '',
        hours: Number(s.hours || 0),
        chargedBusinessPartnerId: s.chargedBusinessPartnerId || null,
        chargedBusinessPartnerName: s.chargedBusinessPartner?.name || null,
      }));
    }

    res.json({
      success: true,
      employeeId,
      inTime,
      outTime,
      totalHours: grossHours || calculatedHours,
      hours: regularHours,
      shiftHours: calculatedHours,
      effectiveHours: calculatedHours,
      overtimeHours: calculatedOt,
      additionalHours: addHoursVal,
      breakHours,
      isLunchDeducted,
      isDinnerDeducted,
      daysWorked,
      activities: resultActivities,
      message: 'Worker entry adjusted successfully by Admin.',
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ActivityCodeRequiredError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error in adminAdjustWorkerTimeEntry:', error);
    res.status(500).json({ error: 'Failed to adjust worker time entry' });
  }
};

// 7.4 POST /api/time-entries/admin-adjust-equipment — Admin equipment log adjustment
export const adminAdjustEquipmentLog = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      supervisorId,
      equipmentId,
      date,
      initialMeter,
      finalMeter,
      netHours,
      workingHours,
      idleHours,
      breakdownHours,
      fuelLiters,
      remarks,
      condition,
      splits,
    } = req.body || {};

    if (!equipmentId || !date) {
      res.status(400).json({ error: 'equipmentId and date are required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);

    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const existingEqAssign = await prisma.mF_OP_DailyEquipmentAssignment.findFirst({
        where: {
          equipmentId,
          dailySheet: { projectId, date: targetDate },
        },
        select: { dailySheet: { select: { supervisorId: true } } },
      });
      effectiveSupId = existingEqAssign?.dailySheet.supervisorId || '';
    }

    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);

    // Load equipment master unit & valid unit codes so unitCode & hours are stored accurately
    const [eqRecord, unitMasters] = await Promise.all([
      prisma.mF_P_Equipment.findUnique({
        where: { id: equipmentId },
        select: {
          meterUnitCode: true,
          corporateEquipment: { select: { unit: true } },
        },
      }),
      prisma.mF_G_UnitMaster.findMany({ select: { code: true } }),
    ]);
    const resolveUnitCode = buildEquipmentUnitLookup(unitMasters);
    const rawUnit = req.body.unitCode || eqRecord?.meterUnitCode || eqRecord?.corporateEquipment?.unit || 'hrs';
    const resolvedUnitCode = resolveUnitCode(rawUnit);
    const unitLower = (resolvedUnitCode || rawUnit || 'hrs').toLowerCase();
    const isHoursBased = isHoursBasedEquipmentUnit(unitLower);

    // Pre-resolve and deduplicate splits FIRST so totalUtilization = SUM(splits) (5-decimal precision)
    const consolidatedSplits = new Map<string, number>();
    let splitsSum = 0;
    if (Array.isArray(splits)) {
      for (const sp of splits) {
        const rawCode = String(sp.activityCode || sp.activityCodeId || '').trim();
        const util = roundUtil5(sp.utilization ?? sp.hours ?? 0);
        if (rawCode && util > 0) {
          const actId = await resolveProjectActivityId(rawCode, projectId);
          if (actId) {
            const prev = consolidatedSplits.get(actId) || 0;
            consolidatedSplits.set(actId, roundUtil5(prev + util));
          }
        }
      }
      splitsSum = roundUtil5(Array.from(consolidatedSplits.values()).reduce((s, v) => s + v, 0));
    }

    const inputTotal = roundUtil5(req.body.totalUtilization ?? req.body.loggedQuantity ?? netHours ?? workingHours ?? 0);
    const finalTotalUtil = consolidatedSplits.size > 0 ? splitsSum : inputTotal;

    const initMeterNum = initialMeter !== undefined ? Number(initialMeter) : undefined;
    const finMeterNum = finalMeter !== undefined ? Number(finalMeter) : undefined;
    const meterDiff = (initMeterNum !== undefined && finMeterNum !== undefined && finMeterNum > initMeterNum)
      ? round2(finMeterNum - initMeterNum)
      : 0;
    const effectiveNetHours = isHoursBased ? round2(finalTotalUtil) : meterDiff;
    const effectiveWorkHours = isHoursBased ? round2(finalTotalUtil) : 0;

    // Find or create assignment
    const assignment = await prisma.mF_OP_DailyEquipmentAssignment.upsert({
      where: {
        dailySheetId_equipmentId: {
          dailySheetId: dailySheet.id,
          equipmentId,
        },
      },
      update: {},
      create: {
        dailySheetId: dailySheet.id,
        equipmentId,
      },
    });

    const updatedLog = await prisma.mF_OP_EquipmentDailyLog.upsert({
      where: { assignmentId: assignment.id },
      create: {
        assignmentId: assignment.id,
        unitCode: resolvedUnitCode,
        initialMeter: initMeterNum ?? 0,
        finalMeter: finMeterNum ?? 0,
        netRunningHours: effectiveNetHours,
        workingHours: effectiveWorkHours,
        idleHours: idleHours !== undefined ? Number(idleHours) : 0,
        breakdownHours: breakdownHours !== undefined ? Number(breakdownHours) : 0,
        fuelLiters: fuelLiters !== undefined ? Number(fuelLiters) : 0,
        totalMileage: unitLower === 'km' ? finalTotalUtil : 0,
        totalUtilization: finalTotalUtil,
        remarks: remarks || null,
        status: 'submitted',
      },
      update: {
        unitCode: resolvedUnitCode || undefined,
        initialMeter: initMeterNum,
        finalMeter: finMeterNum,
        netRunningHours: effectiveNetHours,
        workingHours: effectiveWorkHours,
        idleHours: idleHours !== undefined ? Number(idleHours) : undefined,
        breakdownHours: breakdownHours !== undefined ? Number(breakdownHours) : undefined,
        fuelLiters: fuelLiters !== undefined ? Number(fuelLiters) : undefined,
        totalMileage: unitLower === 'km' ? finalTotalUtil : undefined,
        totalUtilization: finalTotalUtil,
        remarks: remarks !== undefined ? remarks : undefined,
        status: 'submitted',
      },
    });

    // Update equipment condition if provided
    if (condition) {
      await prisma.mF_P_Equipment.update({
        where: { id: equipmentId },
        data: { condition },
      }).catch(() => null);
    }

    // Handle activity splits atomically if provided (deduplicated by activityCodeId)
    if (Array.isArray(splits)) {
      const splitRows = Array.from(consolidatedSplits.entries()).map(([activityCodeId, utilization]) => ({
        dailyLogId: updatedLog.id,
        activityCodeId,
        utilization,
        hours: isHoursBased ? round2(utilization) : null,
      }));

      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${updatedLog.id}))`;
        await tx.mF_OP_EquipmentDailyLogActivity.deleteMany({
          where: { dailyLogId: updatedLog.id },
        });
        if (splitRows.length > 0) {
          await tx.mF_OP_EquipmentDailyLogActivity.createMany({
            data: splitRows,
            skipDuplicates: true,
          });
        }
      });
    }

    // Retrieve fresh splits
    const logActivities = await prisma.mF_OP_EquipmentDailyLogActivity.findMany({
      where: { dailyLogId: updatedLog.id },
      include: { activityCode: { select: { id: true, code: true, description: true, unit: true } } },
    });

    const resultSplits = logActivities.map((a) => ({
      activityCodeId: a.activityCodeId,
      activityCode: a.activityCode?.code || 'N/A',
      activityDesc: a.activityCode?.description || '',
      unit: unitLower || a.activityCode?.unit || 'hrs',
      utilization: roundUtil5(a.utilization || 0),
    }));

    const finalReturnedUtil = roundUtil5(updatedLog.totalUtilization || finalTotalUtil);

    res.json({
      success: true,
      equipmentId,
      primaryUnit: unitLower,
      unitCode: updatedLog.unitCode || unitLower,
      loggedQuantity: finalReturnedUtil,
      totalUtilization: finalReturnedUtil,
      initialMeter: Number(updatedLog.initialMeter || 0),
      finalMeter: Number(updatedLog.finalMeter || 0),
      netHours: isHoursBased ? finalReturnedUtil : Number(updatedLog.netRunningHours || 0),
      workingHours: isHoursBased ? finalReturnedUtil : Number(updatedLog.workingHours || 0),
      idleHours: Number(updatedLog.idleHours || 0),
      breakdownHours: Number(updatedLog.breakdownHours || 0),
      fuelLiters: Number(updatedLog.fuelLiters || 0),
      condition,
      remarks: updatedLog.remarks,
      splits: resultSplits,
      message: 'Equipment log adjusted successfully by Admin.',
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ActivityCodeRequiredError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error in adminAdjustEquipmentLog:', error);
    res.status(500).json({ error: 'Failed to adjust equipment log' });
  }
};

// 8. GET /api/time-entries/operators — Get operator entries
export const getOperatorEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = req.query.supervisorId as string;
    const dateStr = req.query.date as string;

    if (!dateStr) {
      res.status(400).json({ error: 'Date query parameter is required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(dateStr);

    const assignments = await prisma.mF_OP_DailyEquipmentAssignment.findMany({
      where: {
        dailySheet: {
          projectId,
          date: targetDate,
          ...(supervisorId ? { supervisorId } : {}),
        },
        operatorId: { not: null },
      },
      include: {
        operator: {
          select: {
            id: true,
            callingName: true,
            corporateEmployee: { select: { employeeCode: true, fullName: true, nicNo: true } },
            tradeGroup: { select: { name: true } },
          },
        },
        equipment: {
          select: {
            id: true,
            corporateEquipment: { select: { standardEquipmentNumber: true } },
          },
        },
        dailyLog: true,
      },
    });

    const result = assignments
      .filter((a) => Boolean(a.operator))
      .map((a) => ({
        id: a.id,
        operatorId: a.operator!.id,
        callingName: a.operator!.callingName || a.operator!.corporateEmployee.fullName,
        employeeNumber: a.operator!.corporateEmployee.employeeCode,
        licenseNo: a.operator!.corporateEmployee.nicNo || 'N/A',
        designation: a.operator!.tradeGroup?.name || 'Operator',
        assignedEquipmentId: a.equipmentId,
        assignedEquipmentCode: a.equipment.corporateEquipment.standardEquipmentNumber,
        status: a.dailyLog?.status || 'draft',
        notes: a.dailyLog?.remarks || '',
      }));

    res.json(result);
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error fetching operator entries:', error);
    res.status(500).json({ error: 'Failed to fetch operator entries' });
  }
};

// 9. POST /api/time-entries/operators — Save single operator entry
export const saveOperatorEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const { operatorId, supervisorId, date, inTime, outTime, assignedEquipmentId, notes, status, shiftHours, hours, otHours, additionalHours } = req.body || {};

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    const effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);
    if (isTabLocked(dailySheet, 'operators')) {
      res.status(403).json({ error: 'Cannot save operator entry: Operators sheet is already submitted or approved.' });
      return;
    }

    if (operatorId) {
      const effectiveCheck = await validateEmployeesEffectiveOnSite(projectId, [operatorId], targetDate);
      if (!effectiveCheck.valid) {
        const first = effectiveCheck.invalidEmployees[0];
        res.status(403).json({
          error: `Cannot save operator entry for ${first.employeeCode} (${first.fullName}): ${first.reason}`,
          invalidEmployees: effectiveCheck.invalidEmployees,
        });
        return;
      }
    }

    // Resolve an equipment
    let rawEqId = assignedEquipmentId;
    let validEquipmentId: string | null = null;
    if (rawEqId && rawEqId !== 'ZXQOPRIDLE') {
      const eqExists = await prisma.mF_P_Equipment.findUnique({
        where: { id: rawEqId },
        select: { id: true },
      });
      validEquipmentId = eqExists ? eqExists.id : null;
    }

    let assignmentId: string | undefined;
    if (validEquipmentId) {
      const assignment = await prisma.mF_OP_DailyEquipmentAssignment.upsert({
        where: {
          dailySheetId_equipmentId: {
            dailySheetId: dailySheet.id,
            equipmentId: validEquipmentId,
          },
        },
        update: {
          operatorId,
        },
        create: {
          dailySheetId: dailySheet.id,
          operatorId,
          equipmentId: validEquipmentId,
        },
      });
      assignmentId = assignment.id;

      if (notes || status) {
        await prisma.mF_OP_EquipmentDailyLog.upsert({
          where: { assignmentId: assignment.id },
          update: {
            remarks: notes || undefined,
            status: status || undefined,
          },
          create: {
            assignmentId: assignment.id,
            remarks: notes || null,
            status: status || 'draft',
          },
        });
      }
    }

    // Save/update operator shift time entry
    if (operatorId && (inTime || outTime || shiftHours)) {
      if (inTime && parseHHmmToMinutes(inTime) === null) {
        res.status(400).json({ error: 'Invalid inTime format. Expected HH:mm' });
        return;
      }
      if (outTime && parseHHmmToMinutes(outTime) === null) {
        res.status(400).json({ error: 'Invalid outTime format. Expected HH:mm' });
        return;
      }
      if (!inTime && outTime) {
        res.status(400).json({ error: 'Out time cannot be recorded without an In time.' });
        return;
      }

      const addHoursVal = Math.max(0, toFiniteNumber(additionalHours, 0));
      let shiftHoursVal = 0;
      let overtimeHours = 0;
      let breakHours = 0;
      let isLunchDeducted = false;
      let isDinnerDeducted = false;
      let regularHours = 0;

      // Preload operator snapshot, all entries on this date for conflict & meal checks
      const [opEmp, allDayOpEntries] = await Promise.all([
        prisma.mF_P_Employee.findUnique({
          where: { id: operatorId },
          select: {
            dailyRate: true,
            tradeGroupId: true,
            businessPartnerId: true,
            businessPartner: { select: { name: true, type: true } },
            tradeGroup: { select: { employeeType: true } },
            corporateEmployee: {
              select: {
                dailyRate: true,
                tradeGroupId: true,
                corporateBusinessPartnerId: true,
                corporateBusinessPartner: { select: { name: true, type: true } },
                tradeGroup: { select: { employeeType: true } },
              },
            },
          },
        }),
        prisma.mF_OP_TimeEntry.findMany({
          where: {
            projectId,
            employeeId: operatorId,
            date: targetDate,
          },
          include: {
            dailySheet: { select: { supervisor: { select: { fullName: true, username: true } } } },
          },
        }),
      ]);

      const otherSheetOpEntries = allDayOpEntries.filter((e) => e.dailySheetId !== dailySheet.id);
      if (inTime && outTime) {
        const conflictingOp = otherSheetOpEntries.find((oe) =>
          oe.inTime && oe.outTime
            ? doShiftsOverlap(inTime, outTime, oe.inTime, oe.outTime)
            : oe.inTime
            ? doesCheckInConflict(oe.inTime, inTime, outTime)
            : false
        );
        if (conflictingOp) {
          const supName = conflictingOp.dailySheet?.supervisor?.fullName || conflictingOp.dailySheet?.supervisor?.username || 'another supervisor';
          res.status(409).json({
            error: `Time conflict: Operator is already recorded by Supervisor ${supName} from ${conflictingOp.inTime} to ${conflictingOp.outTime || '--:--'}.`,
          });
          return;
        }
      }

      const snapRate = await resolveSnapshotEmployeeDailyRate(projectId, opEmp);
      const snapBpId = resolveSnapshotExternalBpId(opEmp);
      const isExternal = isEmployeeExternal(opEmp);
      const alreadyDeducted = getAlreadyDeductedFromEntries(otherSheetOpEntries);

      if (inTime && outTime) {
        const calc = calculateShiftAndOvertime(
          inTime,
          outTime,
          standardHoursCap,
          isAllOvertime,
          isSaturday,
          isExternal,
          mealPolicy,
          addHoursVal,
          alreadyDeducted
        );
        shiftHoursVal = calc.shiftHours;
        overtimeHours = calc.otHours;
        breakHours = calc.breakHours;
        isLunchDeducted = calc.isLunchDeducted;
        isDinnerDeducted = calc.isDinnerDeducted;
        regularHours = calc.regularHours;
      }

      const teStatus = (dailySheet.status === 'submitted' || dailySheet.status === 'approved')
        ? dailySheet.status
        : (status === 'done' ? 'draft' : (status || 'draft'));

      const existingTe = allDayOpEntries.find((e) => e.dailySheetId === dailySheet.id);

      const teData: any = {
        projectId,
        dailySheetId: dailySheet.id,
        employeeId: operatorId,
        recordedById: effectiveSupId || null,
        date: targetDate,
        equipmentId: validEquipmentId,
        effectiveDayTypeId,
        inTime: inTime || null,
        outTime: outTime || null,
        shiftHours: shiftHoursVal,
        overtimeHours,
        breakHours,
        isLunchDeducted,
        isDinnerDeducted,
        additionalHours: addHoursVal,
        appliedDailyRate: snapRate,
        appliedBusinessPartnerId: snapBpId,
        remarks: notes || null,
        status: teStatus,
      };

      let savedTeId: string | null = null;
      if (existingTe) {
        if (existingTe.appliedDailyRate !== null) {
          delete teData.appliedDailyRate;
          delete teData.appliedBusinessPartnerId;
        }
        const updated = await prisma.mF_OP_TimeEntry.update({
          where: { id: existingTe.id },
          data: teData,
          select: { id: true },
        });
        savedTeId = updated.id;
      } else {
        const created = await prisma.mF_OP_TimeEntry.create({
          data: teData,
          select: { id: true },
        });
        savedTeId = created.id;
      }

      if (savedTeId && validEquipmentId) {
        await prisma.mF_OP_OperatorEquipmentSplit.upsert({
          where: {
            timeEntryId_equipmentId: {
              timeEntryId: savedTeId,
              equipmentId: validEquipmentId,
            },
          },
          update: { hours: regularHours || shiftHoursVal },
          create: {
            timeEntryId: savedTeId,
            equipmentId: validEquipmentId,
            hours: regularHours || shiftHoursVal,
          },
        });
      }

      await rebalanceDraftMealsForEmployeesOnDate(
        projectId,
        targetDate,
        [operatorId],
        mealPolicy,
        { standardHoursCap, isAllOvertime, isSaturday }
      );
    }

    res.json({
      success: true,
      assignmentId,
    });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error saving operator entry:', error);
    res.status(500).json({ error: 'Failed to save operator entry' });
  }
};

// 10. POST /api/time-entries/operators/bulk — Save bulk operator entries
export const saveBulkOperatorEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { entries, date, supervisorId, activeEmployeeIds } = req.body || {};
    if (!Array.isArray(entries) || !date) {
      res.status(400).json({ error: 'entries array and date are required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    const effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);
    if (isTabLocked(dailySheet, 'operators')) {
      res.status(403).json({ error: 'Cannot save operator entries: Operators sheet is already submitted or approved.' });
      return;
    }

    // Deduplicate incoming entries by operatorId (latest wins)
    const opEntryMap = new Map<string, any>();
    for (const item of entries) {
      const opId = item?.operatorId || item?.id;
      if (opId) opEntryMap.set(String(opId), item);
    }
    const dedupedEntries = Array.from(opEntryMap.entries());
    const opIds = dedupedEntries.map(([opId]) => opId);

    if (opIds.length > 0) {
      const effectiveCheck = await validateEmployeesEffectiveOnSite(projectId, opIds, targetDate);
      if (!effectiveCheck.valid) {
        const first = effectiveCheck.invalidEmployees[0];
        res.status(403).json({
          error: `Cannot save operator entry for ${first.employeeCode} (${first.fullName}): ${first.reason}`,
          invalidEmployees: effectiveCheck.invalidEmployees,
        });
        return;
      }
    }

    // Pre-load operator snapshots, equipment, and existing operator entries in parallel BEFORE mutating DB
    const [opEmployees, allEqRecords, allExistingOpDateEntries] = await Promise.all([
      opIds.length > 0
        ? prisma.mF_P_Employee.findMany({
            where: { id: { in: opIds } },
            select: {
              id: true,
              dailyRate: true,
              tradeGroupId: true,
              businessPartnerId: true,
              businessPartner: { select: { name: true, type: true } },
              tradeGroup: { select: { employeeType: true } },
              corporateEmployee: {
                select: {
                  dailyRate: true,
                  tradeGroupId: true,
                  corporateBusinessPartnerId: true,
                  corporateBusinessPartner: { select: { name: true, type: true } },
                  tradeGroup: { select: { employeeType: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      prisma.mF_P_Equipment.findMany({
        where: { projectId },
        select: { id: true },
      }),
      prisma.mF_OP_TimeEntry.findMany({
        where: {
          projectId,
          date: targetDate,
        },
        include: {
          dailySheet: {
            select: {
              supervisor: { select: { fullName: true, username: true } },
            },
          },
          equipment: {
            select: {
              corporateEquipment: { select: { standardEquipmentNumber: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const validEquipmentSet = new Set(allEqRecords.map((e) => e.id));

    const existingOpByEmp = new Map<string, typeof allExistingOpDateEntries>();
    for (const entry of allExistingOpDateEntries) {
      if (!existingOpByEmp.has(entry.employeeId)) {
        existingOpByEmp.set(entry.employeeId, []);
      }
      existingOpByEmp.get(entry.employeeId)!.push(entry);
    }

    const resolvedOpEmpRates = await Promise.all(
      opEmployees.map(async (e) => [
        e.id,
        {
          rate: await resolveSnapshotEmployeeDailyRate(projectId, e),
          bpId: resolveSnapshotExternalBpId(e),
          isExternal: isEmployeeExternal(e),
        },
      ] as const)
    );
    const opEmpMap = new Map(resolvedOpEmpRates);

    interface PreparedOpEntry {
      opId: string;
      primaryExistingId: string | null;
      redundantIds: string[];
      teData: any;
      validSplits: Array<{ equipmentId: string; hours: number }>;
    }

    const preparedOps: PreparedOpEntry[] = [];

    // Phase 1: Validate ALL entries & time conflicts in-memory before ANY DB write/delete
    for (const [opId, item] of dedupedEntries) {
      const opSnap = opEmpMap.get(opId);
      const snapRate = opSnap ? opSnap.rate : null;
      const snapBpId = opSnap ? opSnap.bpId : null;

      const rawEqId = item.assignedEquipmentId || item.equipmentId;
      let validEquipmentId: string | null = null;
      if (rawEqId && rawEqId !== 'ZXQOPRIDLE' && validEquipmentSet.has(rawEqId)) {
        validEquipmentId = rawEqId;
      }

      const rawSplits = Array.isArray(item.splits) && item.splits.length > 0
        ? item.splits
        : (Array.isArray(item.equipmentSplits) && item.equipmentSplits.length > 0 ? item.equipmentSplits : []);

      // Validate and consolidate machine splits by equipmentId
      const splitByEq = new Map<string, number>();
      for (const s of rawSplits) {
        if (!s.equipmentId || s.equipmentId === 'ZXQOPRIDLE') continue;
        const splitHours = round2(toFiniteNumber(s.hours, 0));
        if (validEquipmentSet.has(s.equipmentId) && splitHours > 0) {
          splitByEq.set(s.equipmentId, round2((splitByEq.get(s.equipmentId) || 0) + splitHours));
        }
      }
      if (splitByEq.size === 0 && validEquipmentId) {
        const fallbackHrs = round2(Math.max(0, toFiniteNumber(item.hours ?? item.shiftHours, 0)));
        splitByEq.set(validEquipmentId, fallbackHrs);
      }
      const validSplits = Array.from(splitByEq.entries()).map(([equipmentId, splitHrs]) => ({
        equipmentId,
        hours: splitHrs,
      }));

      const inTime = typeof item.inTime === 'string' && item.inTime.trim() ? item.inTime.trim() : null;
      const outTime = typeof item.outTime === 'string' && item.outTime.trim() ? item.outTime.trim() : null;
      if (inTime && parseHHmmToMinutes(inTime) === null) {
        res.status(400).json({ error: `Invalid inTime "${inTime}" for operator.` });
        return;
      }
      if (outTime && parseHHmmToMinutes(outTime) === null) {
        res.status(400).json({ error: `Invalid outTime "${outTime}" for operator.` });
        return;
      }
      if (!inTime && outTime) {
        res.status(400).json({ error: 'Out time cannot be recorded without an In time.' });
        return;
      }

      if (inTime || outTime || toFiniteNumber(item.shiftHours, 0) > 0 || validSplits.length > 0) {
        let shiftHoursVal = 0;
        let overtimeHours = 0;
        let breakHours = 0;
        let isLunchDeducted = false;
        let isDinnerDeducted = false;
        let regularHours = 0;

        const addHoursVal = Math.max(0, toFiniteNumber(item.additionalHours, 0));
        const isExternal = Boolean(opSnap?.isExternal);

        const allOpEntriesOnDate = existingOpByEmp.get(opId) || [];
        const otherSupOpEntries = allOpEntriesOnDate.filter((oe) => oe.dailySheetId !== dailySheet.id);

        if (inTime && outTime) {
          const conflictingOp = otherSupOpEntries.find((oe) =>
            oe.inTime && oe.outTime
              ? doShiftsOverlap(inTime, outTime, oe.inTime, oe.outTime)
              : oe.inTime
              ? doesCheckInConflict(oe.inTime, inTime, outTime)
              : false
          );

          if (conflictingOp) {
            const supName = conflictingOp.dailySheet?.supervisor?.fullName || conflictingOp.dailySheet?.supervisor?.username || 'another supervisor';
            const eqCode = conflictingOp.equipment?.corporateEquipment?.standardEquipmentNumber || 'a machine';
            res.status(409).json({
              error: `Time conflict: Operator is already recorded by Supervisor ${supName} on ${eqCode} from ${conflictingOp.inTime} to ${conflictingOp.outTime || '--:--'}. Overlapping shifts cannot overwrite existing attendance.`,
            });
            return;
          }

          const alreadyDeducted = getAlreadyDeductedFromEntries(otherSupOpEntries);
          const calc = calculateShiftAndOvertime(
            inTime,
            outTime,
            standardHoursCap,
            isAllOvertime,
            isSaturday,
            isExternal,
            mealPolicy,
            addHoursVal,
            alreadyDeducted
          );
          shiftHoursVal = calc.shiftHours;
          overtimeHours = calc.otHours;
          breakHours = calc.breakHours;
          isLunchDeducted = calc.isLunchDeducted;
          isDinnerDeducted = calc.isDinnerDeducted;
          regularHours = calc.regularHours;
        } else if (inTime) {
          const conflictingOpen = otherSupOpEntries.find(
            (oe) => oe.inTime && doesCheckInConflict(inTime, oe.inTime, oe.outTime)
          );
          if (conflictingOpen) {
            const supName = conflictingOpen.dailySheet?.supervisor?.fullName || conflictingOpen.dailySheet?.supervisor?.username || 'another supervisor';
            res.status(409).json({
              error: `Time conflict: Operator is already recorded by Supervisor ${supName} from ${conflictingOpen.inTime} to ${conflictingOpen.outTime || '--:--'}.`,
            });
            return;
          }
        }

        const totalSplitMachineHours = round2(validSplits.reduce((sum, s) => sum + s.hours, 0));
        if (inTime && outTime && totalSplitMachineHours > shiftHoursVal + 0.01) {
          res.status(400).json({
            error: `Machine operating hours (${totalSplitMachineHours}h) cannot exceed operator shift hours (${shiftHoursVal}h).`,
          });
          return;
        }

        const existingSheetOpEntries = allOpEntriesOnDate.filter((oe) => oe.dailySheetId === dailySheet.id);
        const primaryExistingTe = existingSheetOpEntries[0] || null;
        if (primaryExistingTe && (primaryExistingTe.status === 'submitted' || primaryExistingTe.status === 'approved')) {
          continue;
        }

        const teStatus = (dailySheet.status === 'submitted' || dailySheet.status === 'approved')
          ? dailySheet.status
          : (item.status === 'done' ? 'draft' : (item.status || 'draft'));

        const primaryEquipmentId = validSplits.length > 0 ? validSplits[0].equipmentId : null;
        const teData: any = {
          projectId,
          dailySheetId: dailySheet.id,
          employeeId: opId,
          recordedById: effectiveSupId,
          date: targetDate,
          equipmentId: primaryEquipmentId,
          effectiveDayTypeId,
          inTime,
          outTime,
          shiftHours: shiftHoursVal,
          overtimeHours,
          breakHours,
          isLunchDeducted,
          isDinnerDeducted,
          additionalHours: addHoursVal,
          appliedDailyRate: snapRate,
          appliedBusinessPartnerId: snapBpId,
          remarks: item.notes || (primaryEquipmentId ? null : 'Exter. Equipment Operator Idle (ZXQOPRIDLE)'),
          status: teStatus,
        };

        if (primaryExistingTe && primaryExistingTe.appliedDailyRate !== null) {
          delete teData.appliedDailyRate;
          delete teData.appliedBusinessPartnerId;
        }

        preparedOps.push({
          opId,
          primaryExistingId: primaryExistingTe?.id || null,
          redundantIds: existingSheetOpEntries.slice(1).map((r) => r.id),
          teData,
          validSplits,
        });
      }
    }

    // Track employees whose draft entries were removed or cleared so meal deduplication rebalances cleanly
    const preparedOpIdSet = new Set(preparedOps.map((p) => p.opId));
    const preparedOpIds = Array.from(preparedOpIdSet);
    const activeOpSet = Array.isArray(activeEmployeeIds) ? new Set<string>(activeEmployeeIds) : null;
    const clearedOrRemovedOpIds = activeOpSet
      ? allExistingOpDateEntries
          .filter(
            (e) =>
              e.dailySheetId === dailySheet.id &&
              e.status === 'draft' &&
              (!activeOpSet.has(e.employeeId) || !preparedOpIdSet.has(e.employeeId))
          )
          .map((e) => e.employeeId)
      : [];
    const affectedOpIds = Array.from(new Set([...opIds, ...clearedOrRemovedOpIds]));

    // Phase 2: Execute all cleanup, upserts, and splits atomically inside a sheet-locked transaction
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dailySheet.id}))`;

        if (Array.isArray(activeEmployeeIds)) {
          await tx.mF_OP_TimeEntry.deleteMany({
            where: {
              dailySheetId: dailySheet.id,
              status: 'draft',
              ...(preparedOpIds.length > 0 ? { employeeId: { notIn: preparedOpIds } } : {}),
              employee: buildScopeEmployeeFilter('operators'),
            },
          });
          await tx.mF_OP_DailyEquipmentAssignment.updateMany({
            where: {
              dailySheetId: dailySheet.id,
              operatorId: { not: null, notIn: activeEmployeeIds },
            },
            data: {
              operatorId: null,
            },
          });
          await tx.mF_OP_DailyAssignment.deleteMany({
            where: {
              dailySheetId: dailySheet.id,
              employeeId: { notIn: activeEmployeeIds },
              employee: {
                OR: [
                  { isOperator: true },
                  { corporateEmployee: { isOperator: true } },
                ],
              },
            },
          });

          if (activeEmployeeIds.length > 0) {
            await tx.mF_OP_DailyAssignment.createMany({
              data: activeEmployeeIds.map((opId: string) => ({
                dailySheetId: dailySheet.id,
                employeeId: opId,
              })),
              skipDuplicates: true,
            });
          }
        }

        const allRedundantIds = preparedOps.flatMap((p) => p.redundantIds);
        if (allRedundantIds.length > 0) {
          await tx.mF_OP_OperatorEquipmentSplit.deleteMany({
            where: { timeEntryId: { in: allRedundantIds } },
          });
          await tx.mF_OP_TimeEntry.deleteMany({
            where: { id: { in: allRedundantIds } },
          });
        }

        const savedParents: Array<{ parentId: string; splits: Array<{ equipmentId: string; hours: number }> }> = [];

        for (const prep of preparedOps) {
          let parentId: string;
          if (prep.primaryExistingId) {
            try {
              const updated = await tx.mF_OP_TimeEntry.update({
                where: { id: prep.primaryExistingId },
                data: prep.teData,
                select: { id: true },
              });
              parentId = updated.id;
            } catch (err: any) {
              if (err?.code === 'P2025') {
                const upserted = await tx.mF_OP_TimeEntry.upsert({
                  where: {
                    dailySheetId_employeeId: {
                      dailySheetId: dailySheet.id,
                      employeeId: prep.opId,
                    },
                  },
                  create: prep.teData,
                  update: prep.teData,
                  select: { id: true },
                });
                parentId = upserted.id;
              } else {
                throw err;
              }
            }
          } else {
            const upserted = await tx.mF_OP_TimeEntry.upsert({
              where: {
                dailySheetId_employeeId: {
                  dailySheetId: dailySheet.id,
                  employeeId: prep.opId,
                },
              },
              create: prep.teData,
              update: prep.teData,
              select: { id: true },
            });
            parentId = upserted.id;
          }
          savedParents.push({ parentId, splits: prep.validSplits });
        }

        const allParentIds = savedParents.map((p) => p.parentId).filter(Boolean);
        if (allParentIds.length > 0) {
          await tx.mF_OP_OperatorEquipmentSplit.deleteMany({
            where: { timeEntryId: { in: allParentIds } },
          });

          const splitsToInsert: Array<{ id: string; timeEntryId: string; equipmentId: string; hours: number }> = [];
          for (const sp of savedParents) {
            for (const split of sp.splits) {
              splitsToInsert.push({
                id: crypto.randomUUID(),
                timeEntryId: sp.parentId,
                equipmentId: split.equipmentId,
                hours: split.hours,
              });
            }
          }
          if (splitsToInsert.length > 0) {
            await tx.mF_OP_OperatorEquipmentSplit.createMany({
              data: splitsToInsert,
            });
          }
        }

        await rebalanceDraftMealsForEmployeesOnDate(
          projectId,
          targetDate,
          affectedOpIds,
          mealPolicy,
          { standardHoursCap, isAllOvertime, isSaturday },
          tx
        );
      },
      { maxWait: 10000, timeout: 20000 }
    );

    res.json({ success: true, count: entries.length });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error saving bulk operator entries:', error);
    res.status(500).json({ error: 'Failed to save bulk operator entries' });
  }
};

// 11. POST /api/time-entries/equipment/bulk — Save bulk equipment daily logs
export const saveBulkEquipmentLogs = async (req: Request, res: Response): Promise<void> => {
  try {
    const { entries, date, supervisorId } = req.body || {};
    if (!Array.isArray(entries) || !date) {
      res.status(400).json({ error: 'entries array and date are required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, supervisorId);

    const targetDate = parseDate(date);
    const effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);
    if (isTabLocked(dailySheet, 'equipment')) {
      res.status(403).json({ error: 'Cannot save equipment logs: Equipment sheet is already submitted or approved.' });
      return;
    }

    // Deduplicate incoming entries by equipmentId (latest entry wins)
    const uniqueEntriesMap = new Map<string, any>();
    for (const item of entries) {
      const eqId = item.id || item.equipmentId;
      if (eqId) uniqueEntriesMap.set(eqId, item);
    }
    const dedupedEntries = Array.from(uniqueEntriesMap.entries());
    const incomingEqIds = dedupedEntries.map(([eqId]) => eqId);

    // Pre-load project activity codes, stale draft assignments, equipment master units, & unit master in parallel
    const [projectActivities, staleAssignments, projectEquipments, unitMasters] = await Promise.all([
      prisma.mF_P_ActivityCode.findMany({
        where: { projectId },
        select: { id: true, code: true },
      }),
      prisma.mF_OP_DailyEquipmentAssignment.findMany({
        where: {
          dailySheetId: dailySheet.id,
          ...(incomingEqIds.length > 0 ? { equipmentId: { notIn: incomingEqIds } } : {}),
        },
        include: { dailyLog: true },
      }),
      incomingEqIds.length > 0
        ? prisma.mF_P_Equipment.findMany({
            where: { id: { in: incomingEqIds } },
            select: {
              id: true,
              meterUnitCode: true,
              corporateEquipment: { select: { unit: true } },
            },
          })
        : Promise.resolve([]),
      prisma.mF_G_UnitMaster.findMany({ select: { code: true } }),
    ]);

    const eqUnitMap = new Map<string, string>();
    for (const pe of projectEquipments) {
      eqUnitMap.set(pe.id, pe.meterUnitCode || pe.corporateEquipment?.unit || 'hrs');
    }
    const resolveUnitCode = buildEquipmentUnitLookup(unitMasters);

    const activityResolutionCache = new Map<string, string>();
    for (const pa of projectActivities) {
      activityResolutionCache.set(`${projectId}_${pa.id}`, pa.id);
      if (pa.code) {
        activityResolutionCache.set(`${projectId}_${pa.code}`, pa.id);
        activityResolutionCache.set(`${projectId}_${pa.code.toUpperCase()}`, pa.id);
        activityResolutionCache.set(`${projectId}_${pa.code.toLowerCase()}`, pa.id);
      }
    }

    // Reconcile: delete stale draft equipment assignments removed by supervisor
    const removableStale = staleAssignments.filter(
      (asgn) => !asgn.dailyLog || asgn.dailyLog.status === 'draft' || asgn.dailyLog.status === 'pending'
    );
    if (removableStale.length > 0) {
      const staleLogIds = removableStale.map((a) => a.dailyLog?.id).filter((id): id is string => Boolean(id));
      const staleAsgnIds = removableStale.map((a) => a.id);
      await prisma.$transaction(async (tx) => {
        if (staleLogIds.length > 0) {
          await tx.mF_OP_EquipmentDailyLogActivity.deleteMany({ where: { dailyLogId: { in: staleLogIds } } });
          await tx.mF_OP_EquipmentDailyLog.deleteMany({ where: { id: { in: staleLogIds } } });
        }
        await tx.mF_OP_DailyEquipmentAssignment.deleteMany({ where: { id: { in: staleAsgnIds } } });
      });
    }

    // Step 1: Resolve unit, splits, and derived totalUtilization BEFORE writing daily logs
    interface PreparedEquipmentEntry {
      eqId: string;
      item: any;
      resolvedUnitCode: string | null;
      unitLower: string;
      isHoursBased: boolean;
      finalTotal: number;
      hasExplicitSplits: boolean;
      consolidatedSplits: Array<{ activityCodeId: string; utilization: number }>;
      shouldPersistLog: boolean;
    }

    const preparedEntries: PreparedEquipmentEntry[] = [];

    for (const [eqId, item] of dedupedEntries) {
      const rawUnit = item.unitCode || item.primaryUnit || eqUnitMap.get(eqId) || 'hrs';
      const resolvedUnitCode = resolveUnitCode(rawUnit);
      const unitLower = (resolvedUnitCode || rawUnit || 'hrs').toLowerCase();
      const isHoursBased = isHoursBasedEquipmentUnit(unitLower);

      const hasExplicitSplitsField = Array.isArray(item.activitySplits) || Array.isArray(item.splits);
      const rawSplits = (Array.isArray(item.activitySplits) && item.activitySplits.length > 0)
        ? item.activitySplits
        : (Array.isArray(item.splits) && item.splits.length > 0)
        ? item.splits
        : [];

      let directInput = 0;
      if (unitLower === 'km') {
        directInput = roundUtil5(item.totalMileage ?? item.totalUtilization ?? 0);
      } else if (unitLower === 'm2') {
        directInput = roundUtil5(item.areaValue ?? item.totalUtilization ?? 0);
      } else if (unitLower === 'ex.hrs' || unitLower === 'exhrs') {
        directInput = roundUtil5(item.extraHoursValue ?? item.totalUtilization ?? 0);
      } else if (unitLower === 'day' || unitLower === 'days' || unitLower === 'mth') {
        directInput = roundUtil5(item.daysValue ?? item.totalUtilization ?? 0);
      } else {
        directInput = roundUtil5(item.hoursValue ?? item.netHours ?? item.workingHours ?? item.totalUtilization ?? 0);
      }

      const consolidatedByAct = new Map<string, number>();
      if (rawSplits.length > 0) {
        for (const split of rawSplits) {
          const rawUtil = roundUtil5(split.utilization ?? split.hours ?? split.quantity ?? 0);
          const utilVal = rawUtil > 0 ? rawUtil : (rawSplits.length === 1 ? directInput : 0);
          if (utilVal <= 0) {
            continue;
          }

          let actCodeId: string | null = null;
          const rawCode = split.activityCode || split.code;

          if (rawCode && String(rawCode).trim()) {
            actCodeId = await resolveProjectActivityId(String(rawCode), projectId, activityResolutionCache);
          } else if (split.activityCodeId || split.activityId) {
            const possibleId = String(split.activityCodeId || split.activityId).trim();
            if (possibleId && !possibleId.startsWith('split-') && !possibleId.startsWith('eq-split-')) {
              actCodeId = await resolveProjectActivityId(possibleId, projectId, activityResolutionCache);
            }
          }

          if (!actCodeId) {
            throw new ActivityCodeRequiredError('Activity code is required when equipment utilization is greater than 0.');
          }

          const prev = consolidatedByAct.get(actCodeId) || 0;
          consolidatedByAct.set(actCodeId, roundUtil5(prev + utilVal));
        }
      }

      if (consolidatedByAct.size === 0 && directInput > 0) {
        throw new ActivityCodeRequiredError('Activity code is required when equipment utilization is greater than 0.');
      }

      const consolidatedSplits = Array.from(consolidatedByAct.entries()).map(([activityCodeId, utilization]) => ({
        activityCodeId,
        utilization,
      }));
      const sumSplits = roundUtil5(consolidatedSplits.reduce((s, a) => s + a.utilization, 0));
      const finalTotal = consolidatedSplits.length > 0 ? sumSplits : directInput;

      const fuelVal = Number(item.fuelIssuedLiters ?? item.fuelLiters ?? 0);
      const startM = Number(item.startMeter ?? 0);
      const endM = Number(item.endMeter ?? 0);
      const hasAnyData =
        finalTotal > 0 ||
        consolidatedSplits.length > 0 ||
        fuelVal > 0 ||
        (endM > 0 && endM > startM) ||
        Boolean(item.remarks && String(item.remarks).trim());

      preparedEntries.push({
        eqId,
        item,
        resolvedUnitCode,
        unitLower,
        isHoursBased,
        finalTotal,
        hasExplicitSplits: hasExplicitSplitsField,
        consolidatedSplits,
        shouldPersistLog: hasAnyData,
      });
    }

    // Step 2: Upsert assignments & daily logs in parallel
    const upsertedLogs = await Promise.all(
      preparedEntries.map(async (prep) => {
        const { eqId, item, resolvedUnitCode, unitLower, isHoursBased, finalTotal, shouldPersistLog } = prep;
        const hasOperatorIdField =
          Object.prototype.hasOwnProperty.call(item, 'operatorId') && item.operatorId !== undefined;
        const explicitOpId = hasOperatorIdField ? (item.operatorId || null) : undefined;

        const assignment = await prisma.mF_OP_DailyEquipmentAssignment.upsert({
          where: {
            dailySheetId_equipmentId: {
              dailySheetId: dailySheet.id,
              equipmentId: eqId,
            },
          },
          update: explicitOpId !== undefined ? { operatorId: explicitOpId } : {},
          create: {
            dailySheetId: dailySheet.id,
            operatorId: explicitOpId ?? null,
            equipmentId: eqId,
          },
        });

        // Avoid creating empty 0-utilization daily logs for untouched machines
        if (!shouldPersistLog) {
          const existingLog = await prisma.mF_OP_EquipmentDailyLog.findUnique({
            where: { assignmentId: assignment.id },
            select: { id: true },
          });
          if (!existingLog) {
            return { prep, dailyLog: null };
          }
        }

        const startM = item.startMeter !== undefined ? Number(item.startMeter) : 0;
        const endM = item.endMeter !== undefined ? Number(item.endMeter) : 0;
        const meterDiff = endM > startM ? round2(endM - startM) : 0;
        const effectiveNetHours = isHoursBased ? round2(finalTotal) : meterDiff;
        const effectiveWorkingHours = isHoursBased ? round2(finalTotal) : 0;
        const mileageVal = unitLower === 'km'
          ? finalTotal
          : (item.totalMileage !== undefined ? Number(item.totalMileage) : 0);

        const dailyLog = await prisma.mF_OP_EquipmentDailyLog.upsert({
          where: { assignmentId: assignment.id },
          create: {
            assignmentId: assignment.id,
            unitCode: resolvedUnitCode,
            initialMeter: startM,
            finalMeter: endM,
            netRunningHours: effectiveNetHours,
            workingHours: effectiveWorkingHours,
            idleHours: item.idleHours !== undefined ? Number(item.idleHours) : 0,
            breakdownHours: item.breakdownHours !== undefined ? Number(item.breakdownHours) : 0,
            fuelLiters: item.fuelIssuedLiters !== undefined ? Number(item.fuelIssuedLiters) : (item.fuelLiters ? Number(item.fuelLiters) : 0),
            totalMileage: mileageVal,
            startMileage: item.startMileage !== undefined ? Number(item.startMileage) : 0,
            endMileage: item.endMileage !== undefined ? Number(item.endMileage) : 0,
            totalUtilization: finalTotal,
            remarks: item.remarks || null,
            status: item.status || 'draft',
          },
          update: {
            unitCode: resolvedUnitCode || undefined,
            initialMeter: item.startMeter !== undefined ? Number(item.startMeter) : undefined,
            finalMeter: item.endMeter !== undefined ? Number(item.endMeter) : undefined,
            netRunningHours: effectiveNetHours,
            workingHours: effectiveWorkingHours,
            idleHours: item.idleHours !== undefined ? Number(item.idleHours) : undefined,
            breakdownHours: item.breakdownHours !== undefined ? Number(item.breakdownHours) : undefined,
            fuelLiters: item.fuelIssuedLiters !== undefined ? Number(item.fuelIssuedLiters) : (item.fuelLiters !== undefined ? Number(item.fuelLiters) : undefined),
            totalMileage: unitLower === 'km' ? finalTotal : (item.totalMileage !== undefined ? Number(item.totalMileage) : undefined),
            startMileage: item.startMileage !== undefined ? Number(item.startMileage) : undefined,
            endMileage: item.endMileage !== undefined ? Number(item.endMileage) : undefined,
            totalUtilization: finalTotal,
            remarks: item.remarks !== undefined ? item.remarks : undefined,
            status: item.status || undefined,
          },
        });

        return { prep, dailyLog };
      })
    );

    // Step 3: Collect activity split replacements
    const logIdsToReplace: string[] = [];
    const splitsToInsert: Array<{ dailyLogId: string; activityCodeId: string; utilization: number; hours: number | null }> = [];

    for (const { prep, dailyLog } of upsertedLogs) {
      if (!dailyLog) continue;

      if (prep.consolidatedSplits.length > 0) {
        logIdsToReplace.push(dailyLog.id);
        for (const sp of prep.consolidatedSplits) {
          splitsToInsert.push({
            dailyLogId: dailyLog.id,
            activityCodeId: sp.activityCodeId,
            utilization: sp.utilization,
            hours: prep.isHoursBased ? round2(sp.utilization) : null,
          });
        }
      } else if (prep.hasExplicitSplits && prep.finalTotal === 0) {
        logIdsToReplace.push(dailyLog.id);
      }
    }

    // Step 4: Atomically replace & insert activity splits under a sheet-scoped advisory lock
    if (logIdsToReplace.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dailySheet.id}))`;

        await tx.mF_OP_EquipmentDailyLogActivity.deleteMany({
          where: { dailyLogId: { in: logIdsToReplace } },
        });

        if (splitsToInsert.length > 0) {
          await tx.mF_OP_EquipmentDailyLogActivity.createMany({
            data: splitsToInsert,
            skipDuplicates: true,
          });
        }
      });
    }

    res.json({ success: true, count: dedupedEntries.length });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ActivityCodeRequiredError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error saving equipment logs:', error);
    res.status(500).json({ error: 'Failed to save equipment logs' });
  }
};

// 12. POST /api/time-entries/labor/bulk — Save bulk labor time entries
export const saveBulkLaborTimeEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { entries, date, supervisorId, activeEmployeeIds } = req.body || {};
    if (!Array.isArray(entries) || !date) {
      res.status(400).json({ error: 'entries array and date are required' });
      return;
    }

    const effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req, effectiveSupId);
    const targetDate = parseDate(date);

    // Group incoming entries by employeeId first so all independent DB reads can run in parallel
    const entriesByEmployee = new Map<string, typeof entries>();
    let hasAnyEquipmentId = false;
    for (const item of entries) {
      const { employeeId, activityId } = item;
      if (!employeeId) continue;
      if (item.equipmentId) hasAnyEquipmentId = true;
      const rawHours = toFiniteNumber(item.hours, 0);
      if (!activityId || !String(activityId).trim()) {
        if (rawHours > 0) {
          res.status(400).json({ error: 'Activity code is required for all allocated activity hours.' });
          return;
        }
        continue;
      }
      if (!entriesByEmployee.has(employeeId)) {
        entriesByEmployee.set(employeeId, []);
      }
      entriesByEmployee.get(employeeId)!.push(item);
    }

    const allEmpIds = Array.from(entriesByEmployee.keys());

    // Pre-load sheet, rules, meal policy, employee effective status, rate context, activities, equipment, & existing entries in parallel
    const [
      dayTypeRule,
      mealPolicy,
      dailySheet,
      effectiveCheck,
      empRecords,
      rateCtx,
      projectActivities,
      allEqRecords,
      allExistingDateEntries,
    ] = await Promise.all([
      getDayTypeRulesAndId(projectId, targetDate),
      getSiteMealPolicy(projectId),
      getOrCreateDailySheet(projectId, effectiveSupId, targetDate),
      allEmpIds.length > 0
        ? validateEmployeesEffectiveOnSite(projectId, allEmpIds, targetDate)
        : Promise.resolve({ valid: true, invalidEmployees: [] }),
      allEmpIds.length > 0
        ? prisma.mF_P_Employee.findMany({
            where: { id: { in: allEmpIds } },
            select: {
              id: true,
              dailyRate: true,
              tradeGroupId: true,
              businessPartnerId: true,
              businessPartner: { select: { name: true, type: true } },
              tradeGroup: { select: { employeeType: true, skillLevel: true } },
              corporateEmployee: {
                select: {
                  dailyRate: true,
                  tradeGroupId: true,
                  corporateBusinessPartnerId: true,
                  corporateBusinessPartner: { select: { name: true, type: true } },
                  tradeGroup: { select: { employeeType: true, skillLevel: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      allEmpIds.length > 0
        ? loadProjectRateLookupContext(projectId)
        : Promise.resolve({ priceModel: null, internalRateMap: new Map<string, number>() }),
      prisma.mF_P_ActivityCode.findMany({
        where: { projectId },
        select: { id: true, code: true },
      }),
      hasAnyEquipmentId
        ? prisma.mF_P_Equipment.findMany({
            where: { projectId },
            select: { id: true },
          })
        : Promise.resolve([]),
      prisma.mF_OP_TimeEntry.findMany({
        where: {
          projectId,
          date: targetDate,
        },
        include: {
          dailySheet: {
            select: {
              id: true,
              supervisor: { select: { fullName: true, username: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    if (isTabLocked(dailySheet, 'labor')) {
      res.status(403).json({ error: 'Cannot save labor entries: Labor sheet is already submitted or approved.' });
      return;
    }

    if (!effectiveCheck.valid) {
      const first = effectiveCheck.invalidEmployees[0];
      res.status(403).json({
        error: `Cannot save time entry for ${first.employeeCode} (${first.fullName}): ${first.reason}`,
        invalidEmployees: effectiveCheck.invalidEmployees,
      });
      return;
    }

    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = dayTypeRule;

    const empSnapMap = new Map(
      empRecords.map((e) => [
        e.id,
        {
          rate: resolveSnapshotEmployeeDailyRateFromContext(rateCtx, e),
          bpId: resolveSnapshotExternalBpId(e),
          isExternal: isEmployeeExternal(e),
        },
      ])
    );

    const activityResolutionCache = new Map<string, string>();
    const actIdToCode = new Map<string, string>();
    for (const pa of projectActivities) {
      activityResolutionCache.set(`${projectId}_${pa.id}`, pa.id);
      if (pa.code) {
        activityResolutionCache.set(`${projectId}_${pa.code.toUpperCase()}`, pa.id);
        actIdToCode.set(pa.id, pa.code.toUpperCase());
      }
    }
    const zidleId = await resolveProjectActivityId('ZIDLE', projectId, activityResolutionCache);
    actIdToCode.set(zidleId, 'ZIDLE');

    const validEquipmentSet = new Set(allEqRecords.map((e) => e.id));

    const existingByEmp = new Map<string, typeof allExistingDateEntries>();
    for (const entry of allExistingDateEntries) {
      if (!existingByEmp.has(entry.employeeId)) {
        existingByEmp.set(entry.employeeId, []);
      }
      existingByEmp.get(entry.employeeId)!.push(entry);
    }

    interface PreparedLaborEntry {
      employeeId: string;
      snapRate: number | null;
      snapBpId: string | null;
      validEquipmentId: string | null;
      combinedRemarks: string | null;
      finalInTime: string | null;
      finalOutTime: string | null;
      shiftHoursVal: number;
      overtimeHours: number;
      breakHours: number;
      isLunchDeducted: boolean;
      isDinnerDeducted: boolean;
      addHoursVal: number;
      hasOtherSupEntries: boolean;
      splits: Array<{ activityCodeId: string; chargedBusinessPartnerId: string | null; hours: number }>;
    }

    const preparedEntries: PreparedLaborEntry[] = [];

    // Phase 1: Validate ALL entries, activity limits, & time overlaps in-memory BEFORE touching DB
    for (const [employeeId, empEntries] of entriesByEmployee.entries()) {
      const empSnap = empSnapMap.get(employeeId);
      const snapRate = empSnap ? empSnap.rate : null;
      const snapBpId = empSnap ? empSnap.bpId : null;

      const rawInTime = empEntries.find((e) => e.inTime)?.inTime;
      const rawOutTime = empEntries.find((e) => e.outTime)?.outTime;
      const finalInTime = typeof rawInTime === 'string' && rawInTime.trim() ? rawInTime.trim() : null;
      const finalOutTime = typeof rawOutTime === 'string' && rawOutTime.trim() ? rawOutTime.trim() : null;

      if (finalInTime && parseHHmmToMinutes(finalInTime) === null) {
        res.status(400).json({ error: `Invalid inTime "${finalInTime}" for employee.` });
        return;
      }
      if (finalOutTime && parseHHmmToMinutes(finalOutTime) === null) {
        res.status(400).json({ error: `Invalid outTime "${finalOutTime}" for employee.` });
        return;
      }
      if (!finalInTime && finalOutTime) {
        res.status(400).json({ error: 'Out time cannot be recorded without an In time.' });
        return;
      }

      const addHoursVal = Math.max(0, ...empEntries.map((e) => toFiniteNumber(e.additionalHours, 0)));

      let validEquipmentId: string | null = null;
      const eqIdCandidate = empEntries.find((e) => e.equipmentId)?.equipmentId;
      if (eqIdCandidate && validEquipmentSet.has(eqIdCandidate)) {
        validEquipmentId = eqIdCandidate;
      }
      const combinedRemarks = empEntries.map((e) => e.remarks).filter(Boolean).join('; ') || null;

      const allEmpEntriesOnDate = existingByEmp.get(employeeId) || [];
      const otherSupEntries = allEmpEntriesOnDate.filter((oe) => oe.dailySheetId !== dailySheet.id);

      // Conflict Protection in-memory BEFORE any DB mutation
      if (finalInTime && finalOutTime) {
        const conflicting = otherSupEntries.find((oe) =>
          oe.inTime && oe.outTime
            ? doShiftsOverlap(finalInTime, finalOutTime, oe.inTime, oe.outTime)
            : oe.inTime
            ? doesCheckInConflict(oe.inTime, finalInTime, finalOutTime)
            : false
        );

        if (conflicting) {
          const supName = conflicting.dailySheet?.supervisor?.fullName || conflicting.dailySheet?.supervisor?.username || 'another supervisor';
          res.status(409).json({
            error: `Time conflict: Worker is already recorded by Supervisor ${supName} from ${conflicting.inTime} to ${conflicting.outTime || '--:--'}. Overlapping shifts cannot overwrite existing attendance.`,
          });
          return;
        }
      } else if (finalInTime) {
        const conflictingOpen = otherSupEntries.find(
          (oe) => oe.inTime && doesCheckInConflict(finalInTime, oe.inTime, oe.outTime)
        );
        if (conflictingOpen) {
          const supName = conflictingOpen.dailySheet?.supervisor?.fullName || conflictingOpen.dailySheet?.supervisor?.username || 'another supervisor';
          res.status(409).json({
            error: `Time conflict: Worker is already recorded by Supervisor ${supName} from ${conflictingOpen.inTime} to ${conflictingOpen.outTime || '--:--'}.`,
          });
          return;
        }
      }

      let shiftHoursVal = 0;
      let overtimeHours = 0;
      let breakHours = 0;
      let isLunchDeducted = false;
      let isDinnerDeducted = false;
      const isExternal = Boolean(empSnap?.isExternal);
      const alreadyDeducted = getAlreadyDeductedFromEntries(otherSupEntries);

      if (finalInTime && finalOutTime) {
        const calc = calculateShiftAndOvertime(
          finalInTime,
          finalOutTime,
          standardHoursCap,
          isAllOvertime,
          isSaturday,
          isExternal,
          mealPolicy,
          addHoursVal,
          alreadyDeducted
        );
        shiftHoursVal = calc.shiftHours;
        overtimeHours = calc.otHours;
        breakHours = calc.breakHours;
        isLunchDeducted = calc.isLunchDeducted;
        isDinnerDeducted = calc.isDinnerDeducted;
      } else {
        // Without both In & Out clock times (e.g. morning check-in draft), never fabricate shift/OT hours
        shiftHoursVal = 0;
        overtimeHours = 0;
        breakHours = 0;
        isLunchDeducted = false;
        isDinnerDeducted = false;
      }

      // Scope existing entries STRICTLY to this dailySheet.id (never steal another supervisor's sheet entry)
      const sheetEntries = allEmpEntriesOnDate.filter((e) => e.dailySheetId === dailySheet.id);
      const primary = sheetEntries[0] || null;
      if (primary && (primary.status === 'submitted' || primary.status === 'approved')) {
        continue;
      }

      // Resolve & merge splits by (activityCodeId, chargedBusinessPartnerId)
      const workerSplitsMap = new Map<string, { activityCodeId: string; chargedBusinessPartnerId: string | null; hours: number; code: string }>();
      for (const item of empEntries) {
        const itemHours = round2(Math.max(0, toFiniteNumber(item.hours, 0)));
        if (itemHours <= 0) continue;

        const resolvedId = await resolveProjectActivityId(item.activityId, projectId, activityResolutionCache);
        if (!actIdToCode.has(resolvedId)) {
          const actRec = await prisma.mF_P_ActivityCode.findUnique({
            where: { id: resolvedId },
            select: { code: true },
          });
          if (actRec?.code) actIdToCode.set(resolvedId, actRec.code.toUpperCase());
        }
        const actCode = actIdToCode.get(resolvedId) || '';
        const chargedBpId = item.chargedBusinessPartnerId ? String(item.chargedBusinessPartnerId).trim() : null;
        const key = `${resolvedId}::${chargedBpId || ''}`;
        const prev = workerSplitsMap.get(key);
        workerSplitsMap.set(key, {
          activityCodeId: resolvedId,
          chargedBusinessPartnerId: chargedBpId || null,
          hours: round2((prev?.hours || 0) + itemHours),
          code: actCode,
        });
      }

      const rawSplits = Array.from(workerSplitsMap.values());
      const { nonZidleHours, targetZidleHours } = computeZidleTargetHours(shiftHoursVal, rawSplits);

      // Enforce business rule: non-idle activity hours cannot exceed shift hours when clock times define shiftHours
      if (finalInTime && finalOutTime && nonZidleHours > shiftHoursVal + 0.01) {
        res.status(400).json({
          error: `Activity hours (${nonZidleHours}h) cannot exceed shift hours (${shiftHoursVal}h).`,
        });
        return;
      }

      const finalSplits: Array<{ activityCodeId: string; chargedBusinessPartnerId: string | null; hours: number }> = [];

      if (finalInTime && finalOutTime) {
        for (const sp of rawSplits) {
          if (sp.code !== 'ZIDLE') {
            finalSplits.push({
              activityCodeId: sp.activityCodeId,
              chargedBusinessPartnerId: sp.chargedBusinessPartnerId,
              hours: sp.hours,
            });
          }
        }
        // Whenever clock times define a completed shift (both in & out), any unallocated
        // shortage below shiftHours automatically balances into ZIDLE.
        if (targetZidleHours > 0) {
          finalSplits.push({
            activityCodeId: zidleId,
            chargedBusinessPartnerId: null,
            hours: targetZidleHours,
          });
        }
      } else {
        for (const sp of rawSplits) {
          finalSplits.push({
            activityCodeId: sp.activityCodeId,
            chargedBusinessPartnerId: sp.chargedBusinessPartnerId,
            hours: sp.hours,
          });
        }
      }

      preparedEntries.push({
        employeeId,
        snapRate,
        snapBpId,
        validEquipmentId,
        combinedRemarks,
        finalInTime,
        finalOutTime,
        shiftHoursVal,
        overtimeHours,
        breakHours,
        isLunchDeducted,
        isDinnerDeducted,
        addHoursVal,
        hasOtherSupEntries: otherSupEntries.length > 0,
        splits: finalSplits,
      });
    }

    const activeEmpSet = Array.isArray(activeEmployeeIds) ? new Set<string>(activeEmployeeIds) : null;
    const clearedOrRemovedEmpIds = activeEmpSet
      ? allExistingDateEntries
          .filter(
            (e) =>
              e.dailySheetId === dailySheet.id &&
              e.status === 'draft' &&
              (!activeEmpSet.has(e.employeeId) || !entriesByEmployee.has(e.employeeId))
          )
          .map((e) => e.employeeId)
      : [];
    // Only employees with multi-supervisor shifts or removed/cleared entries need cross-sheet meal rebalancing
    const empIdsNeedingMealRebalance = Array.from(
      new Set([
        ...preparedEntries.filter((p) => p.hasOtherSupEntries).map((p) => p.employeeId),
        ...clearedOrRemovedEmpIds,
      ])
    );

    // Phase 2: Execute cleanup, batched upserts, and splits atomically inside a sheet-locked transaction
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dailySheet.id}))`;

        if (Array.isArray(activeEmployeeIds)) {
          await tx.mF_OP_TimeEntry.deleteMany({
            where: {
              dailySheetId: dailySheet.id,
              status: 'draft',
              ...(allEmpIds.length > 0 ? { employeeId: { notIn: allEmpIds } } : {}),
              employee: buildScopeEmployeeFilter('labor'),
            },
          });

          await tx.mF_OP_DailyAssignment.deleteMany({
            where: {
              dailySheetId: dailySheet.id,
              employeeId: { notIn: activeEmployeeIds },
              employee: {
                isOperator: false,
                corporateEmployee: { isOperator: false },
              },
            },
          });

          if (activeEmployeeIds.length > 0) {
            await tx.mF_OP_DailyAssignment.createMany({
              data: activeEmployeeIds.map((empId: string) => ({
                dailySheetId: dailySheet.id,
                employeeId: empId,
              })),
              skipDuplicates: true,
            });
          }
        }

        if (preparedEntries.length > 0) {
          const lockedSheetEntries = await tx.mF_OP_TimeEntry.findMany({
            where: {
              dailySheetId: dailySheet.id,
              employeeId: { in: preparedEntries.map((p) => p.employeeId) },
            },
            select: {
              id: true,
              employeeId: true,
              status: true,
              equipmentId: true,
              remarks: true,
              appliedDailyRate: true,
              appliedBusinessPartnerId: true,
            },
            orderBy: { createdAt: 'asc' },
          });

          const lockedByEmp = new Map<string, typeof lockedSheetEntries>();
          for (const row of lockedSheetEntries) {
            const arr = lockedByEmp.get(row.employeeId) || [];
            arr.push(row);
            lockedByEmp.set(row.employeeId, arr);
          }

          const allRedundantIds: string[] = [];
          const toCreate: Prisma.MF_OP_TimeEntryCreateManyInput[] = [];
          const toUpdate: Array<{
            id: string;
            dailySheetId: string;
            recordedById: string;
            effectiveDayTypeId: string;
            shiftHours: number;
            overtimeHours: number;
            breakHours: number;
            isLunchDeducted: boolean;
            isDinnerDeducted: boolean;
            additionalHours: number;
            inTime: string | null;
            outTime: string | null;
            equipmentId: string | null;
            remarks: string | null;
            appliedDailyRate: number | null;
            appliedBusinessPartnerId: string | null;
          }> = [];
          const savedParents: Array<{ parentId: string; splits: PreparedLaborEntry['splits'] }> = [];

          for (const prep of preparedEntries) {
            const existingRows = lockedByEmp.get(prep.employeeId) || [];
            const primary = existingRows[0] || null;
            if (primary && (primary.status === 'submitted' || primary.status === 'approved')) {
              continue;
            }
            if (existingRows.length > 1) {
              for (let i = 1; i < existingRows.length; i++) {
                allRedundantIds.push(existingRows[i].id);
              }
            }

            if (primary) {
              const backfillRate = primary.appliedDailyRate === null && prep.snapRate !== null;
              toUpdate.push({
                id: primary.id,
                dailySheetId: dailySheet.id,
                recordedById: effectiveSupId,
                effectiveDayTypeId,
                shiftHours: prep.shiftHoursVal,
                overtimeHours: prep.overtimeHours,
                breakHours: prep.breakHours,
                isLunchDeducted: prep.isLunchDeducted,
                isDinnerDeducted: prep.isDinnerDeducted,
                additionalHours: prep.addHoursVal,
                inTime: prep.finalInTime,
                outTime: prep.finalOutTime,
                equipmentId: prep.validEquipmentId ?? primary.equipmentId,
                remarks: prep.combinedRemarks ?? primary.remarks,
                appliedDailyRate: backfillRate
                  ? prep.snapRate
                  : primary.appliedDailyRate !== null
                  ? Number(primary.appliedDailyRate)
                  : null,
                appliedBusinessPartnerId: backfillRate
                  ? prep.snapBpId
                  : primary.appliedBusinessPartnerId,
              });
              savedParents.push({ parentId: primary.id, splits: prep.splits });
            } else {
              const newId = crypto.randomUUID();
              toCreate.push({
                id: newId,
                projectId,
                dailySheetId: dailySheet.id,
                employeeId: prep.employeeId,
                recordedById: effectiveSupId,
                date: targetDate,
                equipmentId: prep.validEquipmentId,
                effectiveDayTypeId,
                inTime: prep.finalInTime,
                outTime: prep.finalOutTime,
                shiftHours: prep.shiftHoursVal,
                overtimeHours: prep.overtimeHours,
                breakHours: prep.breakHours,
                isLunchDeducted: prep.isLunchDeducted,
                isDinnerDeducted: prep.isDinnerDeducted,
                additionalHours: prep.addHoursVal,
                appliedDailyRate: prep.snapRate,
                appliedBusinessPartnerId: prep.snapBpId,
                remarks: prep.combinedRemarks,
                status: 'draft',
              });
              savedParents.push({ parentId: newId, splits: prep.splits });
            }
          }

          if (allRedundantIds.length > 0) {
            await tx.mF_OP_LaborActivitySplit.deleteMany({
              where: { timeEntryId: { in: allRedundantIds } },
            });
            await tx.mF_OP_TimeEntry.deleteMany({
              where: { id: { in: allRedundantIds } },
            });
          }

          if (toCreate.length > 0) {
            await tx.mF_OP_TimeEntry.createMany({ data: toCreate });
          }

          for (let i = 0; i < toUpdate.length; i += 500) {
            const chunk = toUpdate.slice(i, i + 500);
            const valueRows = chunk.map((u) => Prisma.sql`(
              ${u.id}::text,
              ${u.dailySheetId}::text,
              ${u.recordedById}::text,
              ${u.effectiveDayTypeId}::text,
              ${u.shiftHours}::numeric(5,2),
              ${u.overtimeHours}::numeric(5,2),
              ${u.breakHours}::numeric(4,2),
              ${u.isLunchDeducted}::boolean,
              ${u.isDinnerDeducted}::boolean,
              ${u.additionalHours}::numeric(5,2),
              ${u.inTime}::text,
              ${u.outTime}::text,
              ${u.equipmentId}::text,
              ${u.remarks}::text,
              ${u.appliedDailyRate}::numeric(10,2),
              ${u.appliedBusinessPartnerId}::text
            )`);
            await tx.$executeRaw(Prisma.sql`
              UPDATE "MF_L_TIME_ENTRY" AS t
              SET
                "daily_sheet_id" = v.daily_sheet_id,
                "recorded_by_id" = v.recorded_by_id,
                "day_type_id" = COALESCE(NULLIF(v.day_type_id, ''), t."day_type_id"),
                "shift_hours" = v.shift_hours,
                "overtime_hours" = v.overtime_hours,
                "break_hours" = v.break_hours,
                "is_lunch_deducted" = v.is_lunch_deducted,
                "is_dinner_deducted" = v.is_dinner_deducted,
                "additional_hours" = v.additional_hours,
                "in_time" = v.in_time,
                "out_time" = v.out_time,
                "equipment_id" = v.equipment_id,
                "remarks" = v.remarks,
                "applied_daily_rate" = v.applied_daily_rate,
                "applied_business_partner_id" = v.applied_business_partner_id,
                "updated_at" = NOW()
              FROM (VALUES ${Prisma.join(valueRows)}) AS v(
                time_entry_id,
                daily_sheet_id,
                recorded_by_id,
                day_type_id,
                shift_hours,
                overtime_hours,
                break_hours,
                is_lunch_deducted,
                is_dinner_deducted,
                additional_hours,
                in_time,
                out_time,
                equipment_id,
                remarks,
                applied_daily_rate,
                applied_business_partner_id
              )
              WHERE t."time_entry_id" = v.time_entry_id
            `);
          }

          const allParentIds = savedParents.map((p) => p.parentId).filter(Boolean);
          if (allParentIds.length > 0) {
            await tx.mF_OP_LaborActivitySplit.deleteMany({
              where: { timeEntryId: { in: allParentIds } },
            });
          }

          const splitsToInsert: Array<{
            id: string;
            timeEntryId: string;
            activityCodeId: string;
            chargedBusinessPartnerId: string | null;
            hours: number;
          }> = [];
          for (const sp of savedParents) {
            for (const split of sp.splits) {
              splitsToInsert.push({
                id: crypto.randomUUID(),
                timeEntryId: sp.parentId,
                activityCodeId: split.activityCodeId,
                chargedBusinessPartnerId: split.chargedBusinessPartnerId || null,
                hours: split.hours,
              });
            }
          }

          if (splitsToInsert.length > 0) {
            await tx.mF_OP_LaborActivitySplit.createMany({
              data: splitsToInsert,
            });
          }
        }

        if (empIdsNeedingMealRebalance.length > 0) {
          await rebalanceDraftMealsForEmployeesOnDate(
            projectId,
            targetDate,
            empIdsNeedingMealRebalance,
            mealPolicy,
            { standardHoursCap, isAllOvertime, isSaturday },
            tx
          );
        }
      },
      { maxWait: 10000, timeout: 20000 }
    );

    res.json({ success: true, count: entries.length });
  } catch (error) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof ActivityCodeRequiredError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('Error saving bulk labor time entries:', error);
    res.status(500).json({ error: 'Failed to save labor time entries' });
  }
};
