import { Request, Response } from 'express';
import crypto from 'crypto';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId } from '../utils/tenantHelper';
import { getDayTypeRulesAndId } from './calendarController';
import { isEmployeeExternal } from '../utils/tradeRateHelper';

// Re-export getDayTypeRulesAndId for backwards compatibility
export { getDayTypeRulesAndId };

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
  chargedBusinessPartnerId: string | null = null
) {
  const existing = await prisma.mF_OP_LaborActivitySplit.findFirst({
    where: {
      timeEntryId,
      activityCodeId,
      chargedBusinessPartnerId,
    },
    select: { id: true },
  });

  if (existing) {
    return prisma.mF_OP_LaborActivitySplit.update({
      where: { id: existing.id },
      data: { hours },
    });
  }

  return prisma.mF_OP_LaborActivitySplit.create({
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

function round2(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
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

// Site Meal Policy configuration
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

const mealPolicyCache = new Map<string, { policy: SiteMealPolicy; expiresAt: number }>();

export async function getSiteMealPolicy(projectId?: string | null): Promise<SiteMealPolicy> {
  if (!projectId) return DEFAULT_MEAL_POLICY;
  const cached = mealPolicyCache.get(projectId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.policy;
  }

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

    const policy: SiteMealPolicy = {
      lunchBreakEnabled: proj?.lunchBreakEnabled ?? true,
      lunchStartTime: proj?.lunchStartTime || '12:00',
      lunchEndTime: proj?.lunchEndTime || '13:00',
      lunchDuration: proj?.lunchDurationHours ? Number(proj.lunchDurationHours) : 1.0,
      dinnerBreakEnabled: proj?.dinnerBreakEnabled ?? true,
      dinnerStartTime: proj?.dinnerStartTime || '22:00',
      dinnerEndTime: proj?.dinnerEndTime || '23:00',
      dinnerDuration: proj?.dinnerDurationHours ? Number(proj.dinnerDurationHours) : 1.0,
    };

    mealPolicyCache.set(projectId, { policy, expiresAt: Date.now() + 60_000 });
    return policy;
  } catch (err) {
    return DEFAULT_MEAL_POLICY;
  }
}

// Window Overlap Break Calculator:
// Deducts lunch (default 12:00 - 13:00) and/or dinner (default 22:00 - 23:00) based on actual shift times
export function computeBreakHoursAndSnapshots(
  inTime?: string | null,
  outTime?: string | null,
  policy: SiteMealPolicy = DEFAULT_MEAL_POLICY
): { breakHours: number; isLunchDeducted: boolean; isDinnerDeducted: boolean } {
  if (!inTime || !outTime) {
    return { breakHours: 0, isLunchDeducted: false, isDinnerDeducted: false };
  }

  const [inH, inM] = inTime.split(':').map(Number);
  const [outH, outM] = outTime.split(':').map(Number);
  if (isNaN(inH) || isNaN(outH)) {
    return { breakHours: 0, isLunchDeducted: false, isDinnerDeducted: false };
  }

  const inMins = inH * 60 + (inM || 0);
  const outMins = outH * 60 + (outM || 0);

  let grossMins = outMins - inMins;
  if (grossMins <= 0) grossMins += 24 * 60; // Overnight or 24h shift

  // Parse lunch window
  const [lStartH, lStartM] = (policy.lunchStartTime || '12:00').split(':').map(Number);
  const [lEndH, lEndM] = (policy.lunchEndTime || '13:00').split(':').map(Number);
  const lunchStart = (lStartH || 12) * 60 + (lStartM || 0);
  const lunchEnd = (lEndH || 13) * 60 + (lEndM || 0);

  // Parse dinner window
  const [dStartH, dStartM] = (policy.dinnerStartTime || '22:00').split(':').map(Number);
  const [dEndH, dEndM] = (policy.dinnerEndTime || '23:00').split(':').map(Number);
  const dinnerStart = (dStartH || 22) * 60 + (dStartM || 0);
  const dinnerEnd = (dEndH || 23) * 60 + (dEndM || 0);

  const calcWindowOverlap = (wStart: number, wEnd: number): number => {
    if (outMins > inMins) {
      // Normal shift within same day
      const overlapStart = Math.max(inMins, wStart);
      const overlapEnd = Math.min(outMins, wEnd);
      return Math.max(0, overlapEnd - overlapStart);
    } else {
      // Overnight shift crossing midnight:
      // Segment 1: [inMins, 1440] (Day 1)
      // Segment 2: [0, outMins]    (Day 2)
      const seg1Overlap = Math.max(0, Math.min(1440, wEnd) - Math.max(inMins, wStart));
      const seg2Overlap = Math.max(0, Math.min(outMins, wEnd) - Math.max(0, wStart));
      return seg1Overlap + seg2Overlap;
    }
  };

  let isLunchDeducted = false;
  let isDinnerDeducted = false;
  let totalBreak = 0;

  if (policy.lunchBreakEnabled) {
    const lunchOverlap = calcWindowOverlap(lunchStart, lunchEnd);
    if (lunchOverlap > 0) {
      isLunchDeducted = true;
      totalBreak += policy.lunchDuration;
    }
  }

  if (policy.dinnerBreakEnabled) {
    const dinnerOverlap = calcWindowOverlap(dinnerStart, dinnerEnd);
    if (dinnerOverlap > 0) {
      isDinnerDeducted = true;
      totalBreak += policy.dinnerDuration;
    }
  }

  const grossHours = grossMins / 60;
  totalBreak = Math.min(totalBreak, grossHours);

  return {
    breakHours: Math.round(totalBreak * 100) / 100,
    isLunchDeducted,
    isDinnerDeducted,
  };
}

// Backwards-compatible helper returning total break hours
export function computeBreakHours(
  inTime?: string | null,
  outTime?: string | null,
  policy: SiteMealPolicy = DEFAULT_MEAL_POLICY
): number {
  return computeBreakHoursAndSnapshots(inTime, outTime, policy).breakHours;
}

// Helper: calculate gross shift hours, break hours, overtime, and regular hours per logic document
export function calculateShiftAndOvertime(
  inTime: string,
  outTime: string,
  standardHoursCap: number,
  isAllOvertime: boolean,
  isSaturday?: boolean,
  isExternal?: boolean,
  policy: SiteMealPolicy = DEFAULT_MEAL_POLICY,
  additionalHours: number = 0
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
  const [inH, inM] = inTime.split(':').map(Number);
  const [outH, outM] = outTime.split(':').map(Number);

  let diff = (outH * 60 + (outM || 0)) - (inH * 60 + (inM || 0));
  if (diff <= 0) diff += 24 * 60;

  const grossHours = Math.round((diff / 60) * 100) / 100;
  const { breakHours, isLunchDeducted, isDinnerDeducted } = computeBreakHoursAndSnapshots(inTime, outTime, policy);
  const rawShiftHours = Math.max(0, Math.round((grossHours - breakHours) * 100) / 100);
  // Additional hours are added directly as effective shift hours:
  const shiftHours = Math.max(0, Math.round((rawShiftHours + (additionalHours || 0)) * 100) / 100);

  if (shiftHours <= 0) {
    return { shiftHours: 0, otHours: 0, breakHours, regularHours: 0, daysWorked: 0, isLunchDeducted, isDinnerDeducted, additionalHours: 0, grossHours };
  }

  let otHours = 0;
  let regularHours = 0;
  let daysWorked = 0;

  const isSat = isSaturday || standardHoursCap === 5.5;

  if (isAllOvertime) {
    // Sundays, Poya, Public Holidays: Entire work time counts directly as OT, no regular day
    otHours = shiftHours;
    regularHours = 0;
    daysWorked = 0;
  } else if (isExternal) {
    // External / Subcontractor Labor:
    // Billed purely on actual hours worked. No "Days" counted. No negative OT.
    const cap = isSat ? 5.5 : 8.0;
    regularHours = Math.min(shiftHours, cap);
    otHours = shiftHours > cap ? Math.round((shiftHours - cap) * 100) / 100 : 0;
    daysWorked = 0;
  } else if (isSat) {
    // Internal Saturday:
    // Any attendance is counted as Full Day (1.0). Regular working hours is actual worked hours (capped at 5.5).
    daysWorked = 1.0;
    regularHours = Math.min(shiftHours, 5.5);
    otHours = Math.round((shiftHours - 5.5) * 100) / 100;
  } else {
    // Internal Weekday:
    if (shiftHours > 6.0) {
      // Full Day (1.0): Base standard is 8.0 hours
      daysWorked = 1.0;
      regularHours = Math.min(shiftHours, 8.0);
      otHours = Math.round((shiftHours - 8.0) * 100) / 100;
    } else {
      // Half Day (0.5): Base standard is 4.0 hours
      daysWorked = 0.5;
      regularHours = Math.min(shiftHours, 4.0);
      otHours = Math.round((shiftHours - 4.0) * 100) / 100;
    }
  }

  return { shiftHours, otHours, breakHours, regularHours, daysWorked, isLunchDeducted, isDinnerDeducted, additionalHours, grossHours };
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

async function getOrCreateDefaultActivityId(projectId: string): Promise<string> {
  const existing = await prisma.mF_P_ActivityCode.findFirst({
    where: { projectId },
    orderBy: { code: 'asc' },
    select: { id: true },
  });
  if (existing) return existing.id;

  const created = await prisma.mF_P_ActivityCode.create({
    data: {
      projectId,
      code: 'GEN-01',
      description: 'General Site Works',
    },
    select: { id: true },
  });
  return created.id;
}

export async function resolveProjectActivityId(
  rawActivityId: string,
  projectId: string,
  cache?: Map<string, string>
): Promise<string> {
  if (!rawActivityId || !rawActivityId.trim()) {
    return await getOrCreateDefaultActivityId(projectId);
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

  // 6. If clean is not found in master catalogs, create it in MF_P_ActivityCode instead of mapping to a wrong default activity
  try {
    const createdCustom = await prisma.mF_P_ActivityCode.create({
      data: {
        projectId,
        code: clean,
        description: clean,
      },
      select: { id: true },
    });
    if (cache) cache.set(cacheKey, createdCustom.id);
    return createdCustom.id;
  } catch {
    const retryFind = await prisma.mF_P_ActivityCode.findFirst({
      where: { projectId, code: { equals: clean, mode: 'insensitive' } },
      select: { id: true },
    });
    if (retryFind) {
      if (cache) cache.set(cacheKey, retryFind.id);
      return retryFind.id;
    }
  }

  // 7. Fallback: default activity for this project
  const defId = await getOrCreateDefaultActivityId(projectId);
  if (cache) cache.set(cacheKey, defId);
  return defId;
}

// 1. GET /api/time-entries/assigned — Get assigned employees for supervisor & date
export const getAssignedEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = req.query.supervisorId as string;
    const dateStr = req.query.date as string;
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    if (!supervisorId || !dateStr) {
      res.json([]);
      return;
    }

    const targetDate = parseDate(dateStr);

    // 1. Check if Site Resource Pool Mode is enabled
    const project = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: { equipmentAssignBySupervisor: true },
    });
    const isPoolMode = !!project?.equipmentAssignBySupervisor;

    // 2. Fetch explicit assignments for this supervisor (excluding operators)
    const assignedRecords = await prisma.mF_OP_DailyAssignment.findMany({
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
              select: { employeeCode: true, fullName: true, isOperator: true },
            },
            tradeGroup: { select: { name: true } },
            businessPartner: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    let employeePool: any[] = [];
    const seenIds = new Set<string>();

    for (const r of assignedRecords) {
      if (!seenIds.has(r.employee.id)) {
        seenIds.add(r.employee.id);
        employeePool.push(r.employee);
      }
    }

    // Also include any employees this supervisor has already recorded entries for on this date (excluding operators)
    if (supervisorId) {
      const myRecordedEntries = await prisma.mF_OP_TimeEntry.findMany({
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
                select: { employeeCode: true, fullName: true, isOperator: true },
              },
              tradeGroup: { select: { name: true } },
              businessPartner: { select: { name: true } },
            },
          },
        },
      });

      for (const me of myRecordedEntries) {
        if (me.employee && !seenIds.has(me.employee.id)) {
          seenIds.add(me.employee.id);
          employeePool.push(me.employee);
        }
      }
    }

    // 3. Query all time entries on this date across the project to attach Ownership/Claiming Context
    const existingEntriesOnDate = await prisma.mF_OP_TimeEntry.findMany({
      where: {
        projectId,
        date: targetDate,
      },
      select: {
        id: true,
        employeeId: true,
        inTime: true,
        outTime: true,
        hours: true,
        shiftHours: true,
        dailySheet: {
          select: {
            supervisorId: true,
            supervisor: { select: { id: true, fullName: true, username: true, role: true } },
          },
        },
      },
    });

    // Group entries by employeeId
    const claimsMap = new Map<string, Array<{
      supervisorId: string;
      supervisorName: string;
      inTime?: string | null;
      outTime?: string | null;
      hours: number;
    }>>();

    for (const te of existingEntriesOnDate) {
      if (!te.employeeId) continue;
      const supId = te.dailySheet?.supervisorId || '';
      const supName = te.dailySheet?.supervisor?.fullName || te.dailySheet?.supervisor?.username || 'Another Supervisor';
      const list = claimsMap.get(te.employeeId) || [];
      list.push({
        supervisorId: supId,
        supervisorName: supName,
        inTime: te.inTime,
        outTime: te.outTime,
        hours: Number(te.shiftHours || te.hours || 0),
      });
      claimsMap.set(te.employeeId, list);
    }

    const result = employeePool.map((emp) => {
      const claims = claimsMap.get(emp.id) || [];
      const otherClaim = claims.find((c) => c.supervisorId !== supervisorId);
      const myClaim = claims.find((c) => c.supervisorId === supervisorId);

      return {
        id: emp.id,
        employeeCode: emp.corporateEmployee.employeeCode,
        callingName: emp.callingName || emp.corporateEmployee.fullName,
        fullName: emp.corporateEmployee.fullName,
        tradeGroup: emp.tradeGroup?.name || 'General labour',
        businessPartner: emp.businessPartner?.name || 'Direct',
        claimedBySupervisor: otherClaim?.supervisorName,
        claimedSupervisorId: otherClaim?.supervisorId,
        claimedInTime: otherClaim?.inTime || undefined,
        claimedOutTime: otherClaim?.outTime || undefined,
        claimedHours: otherClaim?.hours,
        claimedByMe: !!myClaim,
      };
    });

    res.json(result);
  } catch (error) {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const entryDate = parseDate(date);

    // Guard: Prevent edit if already submitted or approved
    const lockedCheck = await prisma.mF_OP_TimeEntry.findFirst({
      where: {
        projectId,
        date: entryDate,
        employeeId,
        status: { in: ['submitted', 'approved'] },
      },
    });

    if (lockedCheck) {
      res.status(403).json({ error: 'Cannot check in: Daily attendance is locked or approved.' });
      return;
    }

    // Resolve supervisor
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
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
    }

    const dailySheet = effectiveSupId ? await getOrCreateDailySheet(projectId, effectiveSupId, entryDate) : null;
    if (isTabLocked(dailySheet, 'labor')) {
      res.status(403).json({ error: 'Cannot check in: Labor sheet is already submitted or approved.' });
      return;
    }

    // Check existing entries
    const existingEntries = await prisma.mF_OP_TimeEntry.findMany({
      where: { projectId, employeeId, date: entryDate },
    });

    const { effectiveDayTypeId } = await getDayTypeRulesAndId(projectId, entryDate);

    if (existingEntries.length > 0) {
      await prisma.mF_OP_TimeEntry.updateMany({
        where: { projectId, employeeId, date: entryDate },
        data: {
          inTime,
          effectiveDayTypeId: effectiveDayTypeId || undefined,
        },
      });
      res.json({ success: true, employeeId, inTime, count: existingEntries.length });
      return;
    }

    // Snapshot employee point-in-time rate and subcontractor
    const emp = await prisma.mF_P_Employee.findUnique({
      where: { id: employeeId },
      select: {
        dailyRate: true,
        businessPartnerId: true,
      },
    });
    const snapDailyRate = emp && Number(emp.dailyRate) > 0 ? Number(emp.dailyRate) : null;
    const snapBpId = emp?.businessPartnerId || null;

    const created = await prisma.mF_OP_TimeEntry.create({
      data: {
        projectId,
        dailySheetId: dailySheet?.id || null,
        employeeId,
        recordedById: effectiveSupId || null,
        effectiveDayTypeId,
        date: entryDate,
        inTime,
        hours: 0,
        overtimeHours: 0,
        appliedDailyRate: snapDailyRate,
        appliedBusinessPartnerId: snapBpId,
        status: 'draft',
      },
    });

    res.json({ success: true, employeeId, inTime, entryId: created.id });
  } catch (error) {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const entryDate = parseDate(date);

    const lockedCheck = await prisma.mF_OP_TimeEntry.findFirst({
      where: {
        projectId,
        date: entryDate,
        employeeId,
        OR: [
          { status: { in: ['submitted', 'approved'] } },
          { dailySheet: { isLocked: true } },
          { dailySheet: { status: { in: ['submitted', 'approved'] } } },
          { dailySheet: { laborStatus: { in: ['submitted', 'approved'] } } },
        ],
      },
    });

    if (lockedCheck) {
      res.status(403).json({ error: 'Cannot check out: Daily attendance is locked or approved.' });
      return;
    }

    if (supervisorId) {
      const sheet = await prisma.mF_OP_DailySheet.findUnique({
        where: {
          projectId_supervisorId_date: {
            projectId,
            supervisorId,
            date: entryDate,
          },
        },
        select: { status: true, isLocked: true, laborStatus: true },
      });
      if (isTabLocked(sheet, 'labor')) {
        res.status(403).json({ error: 'Cannot check out: Labor sheet is already submitted or approved.' });
        return;
      }
    }

    const existingEntries = await prisma.mF_OP_TimeEntry.findMany({
      where: { projectId, employeeId, date: entryDate },
    });

    if (existingEntries.length === 0) {
      res.status(400).json({ error: 'Cannot check out: No check-in record found for this worker today.' });
      return;
    }

    const inTime = existingEntries[0].inTime || null;
    let shiftHours = 0;
    let otHours = 0;
    let breakHours = 0;
    let isLunchDeducted = false;
    let isDinnerDeducted = false;

    let grossHours = 0;
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, entryDate);

    if (inTime) {
      const mealPolicy = await getSiteMealPolicy(projectId);
      const emp = await prisma.mF_P_Employee.findUnique({
        where: { id: employeeId },
        select: {
          businessPartnerId: true,
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              corporateBusinessPartnerId: true,
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      });
      const isExternal = isEmployeeExternal(emp);
      const calc = calculateShiftAndOvertime(inTime, outTime, standardHoursCap, isAllOvertime, isSaturday, isExternal, mealPolicy);
      grossHours = calc.grossHours;
      shiftHours = calc.shiftHours;
      otHours = calc.otHours;
      breakHours = calc.breakHours;
      isLunchDeducted = calc.isLunchDeducted;
      isDinnerDeducted = calc.isDinnerDeducted;
    }

    await prisma.mF_OP_TimeEntry.updateMany({
      where: { projectId, employeeId, date: entryDate },
      data: {
        outTime,
        hours: grossHours,
        breakHours,
        isLunchDeducted,
        isDinnerDeducted,
        shiftHours,
        overtimeHours: otHours,
        effectiveDayTypeId: effectiveDayTypeId || undefined,
      },
    });

    res.json({ success: true, employeeId, outTime, totalHours: grossHours, shiftHours, otHours, breakHours, isLunchDeducted, isDinnerDeducted });
  } catch (error) {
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
    if (isNaN(numHours) || numHours <= 0) {
      res.status(400).json({ error: 'Valid positive hours number is required' });
      return;
    }

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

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

    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
    }

    const dailySheet = effectiveSupId ? await getOrCreateDailySheet(projectId, effectiveSupId, targetDate) : null;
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
        businessPartnerId: true,
        tradeGroup: { select: { employeeType: true } },
        corporateEmployee: {
          select: {
            corporateBusinessPartnerId: true,
            tradeGroup: { select: { employeeType: true } },
          },
        },
      },
    });
    const empRateMap = new Map(
      employees.map((e) => [
        e.id,
        {
          rate: Number(e.dailyRate) > 0 ? Number(e.dailyRate) : null,
          bpId: e.businessPartnerId || null,
          isExternal: isEmployeeExternal(e),
        },
      ])
    );

    for (const empId of employeeIds) {
      const empSnap = empRateMap.get(empId);
      const isExternal = Boolean(empSnap?.isExternal || empSnap?.bpId);

      const existingEntries = await prisma.mF_OP_TimeEntry.findMany({
        where: { projectId, employeeId: empId, date: targetDate },
      });

      const previousHours = existingEntries.reduce((acc, curr) => acc + Number(curr.hours), 0);
      const newTotalHours = previousHours + numHours;

      const preservedInTime = existingEntries.find((e) => e.inTime)?.inTime || null;
      const preservedOutTime = existingEntries.find((e) => e.outTime)?.outTime || null;
      const breakHours = computeBreakHours(preservedInTime, preservedOutTime);

      let overtimeHours = 0;
      if (numHours <= 0) {
        overtimeHours = 0;
      } else if (isAllOvertime) {
        overtimeHours = numHours;
      } else if (isExternal) {
        const cap = isSaturday || standardHoursCap === 5.5 ? 5.5 : 8.0;
        overtimeHours = numHours > cap ? Math.round((numHours - cap) * 100) / 100 : 0;
      } else if (isSaturday || standardHoursCap === 5.5) {
        overtimeHours = Math.round((numHours - 5.5) * 100) / 100;
      } else if (numHours > 6.0) {
        overtimeHours = Math.round((numHours - 8.0) * 100) / 100;
      } else {
        overtimeHours = Math.round((numHours - 4.0) * 100) / 100;
      }

      if (existingEntries.length > 0) {
        const primary = existingEntries[0];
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
        const finalHours = totalSplitHours > 0 ? totalSplitHours : numHours;

        let finalOt = 0;
        if (finalHours <= 0) {
          finalOt = 0;
        } else if (isAllOvertime) {
          finalOt = finalHours;
        } else if (isExternal) {
          const cap = isSaturday || standardHoursCap === 5.5 ? 5.5 : 8.0;
          finalOt = finalHours > cap ? Math.round((finalHours - cap) * 100) / 100 : 0;
        } else if (isSaturday || standardHoursCap === 5.5) {
          finalOt = Math.round((finalHours - 5.5) * 100) / 100;
        } else if (finalHours > 6.0) {
          finalOt = Math.round((finalHours - 8.0) * 100) / 100;
        } else {
          finalOt = Math.round((finalHours - 4.0) * 100) / 100;
        }

        const updated = await prisma.mF_OP_TimeEntry.update({
          where: { id: primary.id },
          data: {
            hours: finalHours,
            shiftHours: finalHours,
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
              dailySheetId: dailySheet?.id || null,
              employeeId: empId,
              recordedById: effectiveSupId || null,
              equipmentId: validEquipmentId,
              effectiveDayTypeId,
              date: targetDate,
              inTime: preservedInTime,
              outTime: preservedOutTime,
              hours: numHours,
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
                projectId_employeeId_date: {
                  projectId,
                  employeeId: empId,
                  date: targetDate,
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
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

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
        { recordedById: supervisorId },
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
        hours: true,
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
    console.error('Error fetching time entries:', error);
    res.status(500).json({ error: 'Failed to fetch time entries' });
  }
};

// 6. POST /api/time-entries/submit — Submit day (supports per-tab scope: 'labor' | 'operators' | 'equipment' | 'all')
export const submitDay = async (req: Request, res: Response): Promise<void> => {
  try {
    const { supervisorId, date } = req.body || {};
    const scope = normalizeScope(req.body?.scope);
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);
    const submittedAt = new Date();

    if (!supervisorId) {
      res.status(400).json({ error: 'supervisorId is required' });
      return;
    }

    const dailySheet = await getOrCreateDailySheet(projectId, supervisorId, targetDate);

    const includeLabor = scope === 'all' || scope === 'labor';
    const includeOperators = scope === 'all' || scope === 'operators';
    const includeEquipment = scope === 'all' || scope === 'equipment';

    const timeEntryScopeWhere: Record<string, any> = { dailySheetId: dailySheet.id };
    if (scope === 'labor') {
      timeEntryScopeWhere.employee = buildScopeEmployeeFilter('labor');
    } else if (scope === 'operators') {
      timeEntryScopeWhere.employee = buildScopeEmployeeFilter('operators');
    }

    const sheetEntries =
      includeLabor || includeOperators
        ? await prisma.mF_OP_TimeEntry.findMany({
            where: timeEntryScopeWhere,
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
          })
        : [];

    if (sheetEntries.length > 0) {
      const actCache = new Map<string, string>();
      const zidleId = await resolveProjectActivityId('ZIDLE', projectId, actCache);

      const splitOps: Promise<any>[] = [];
      for (const te of sheetEntries) {
        const isOp = Boolean(te.employee?.isOperator || te.employee?.corporateEmployee?.isOperator);
        if (isOp) continue;

        const effShift = Number(te.shiftHours || 0);
        if (effShift <= 0) continue;

        const splits = te.activitySplits || [];
        const sumSplits = splits.reduce((sum, s) => sum + Number(s.hours || 0), 0);
        const shortage = Math.round((effShift - sumSplits) * 100) / 100;
        const hasZidle = splits.some((s) => s.activityCode?.code?.toUpperCase() === 'ZIDLE');

        if (shortage > 0.05 && !hasZidle) {
          splitOps.push(
            upsertLaborActivitySplit(te.id, zidleId, shortage, null),
            prisma.mF_OP_TimeEntry.update({
              where: { id: te.id },
              data: { hours: effShift },
            })
          );
        }
      }

      if (splitOps.length > 0) {
        await Promise.all(splitOps);
      }
    }

    const eqAssignments = includeEquipment || includeOperators
      ? await prisma.mF_OP_DailyEquipmentAssignment.findMany({
          where: { dailySheetId: dailySheet.id },
          select: { id: true, operatorId: true },
        })
      : [];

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

    // Atomically update sheet tab statuses and mark scoped time entries / equipment logs submitted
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

    if (includeLabor || includeOperators) {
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

    const txResults = await prisma.$transaction(txOps);
    const updatedCount =
      includeLabor || includeOperators ? ((txResults[1] as { count: number })?.count ?? 0) : 0;

    // Auto-unassign unworked employees on submission (scoped to the submitted tab(s)):
    if (includeLabor || includeOperators) {
      const workedEmpIds = new Set(
        sheetEntries
          .filter((te) => te.employeeId && (te.inTime || Number(te.hours || 0) > 0 || Number(te.shiftHours || 0) > 0))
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

      if (validEmployeeIds.length > 0) {
        await prisma.mF_OP_DailyAssignment.deleteMany({
          where: unassignWhere,
        });
      }
    }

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
    console.error('Error submitting day:', error);
    res.status(500).json({ error: 'Failed to submit daily entries' });
  }
};

// 6.1 GET /api/time-entries/day-status — Get daily status
export const getDayStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = req.query.supervisorId as string;
    const dateStr = req.query.date as string;
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    if (!supervisorId || !dateStr) {
      res.status(400).json({ error: 'supervisorId and date query parameters are required' });
      return;
    }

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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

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
                    tradeGroup: { select: { name: true, employeeType: true } },
                  },
                },
                tradeGroup: { select: { name: true, employeeType: true } },
                businessPartner: { select: { name: true } },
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
                    tradeGroup: { select: { name: true, employeeType: true } },
                  },
                },
                tradeGroup: { select: { name: true, employeeType: true } },
                businessPartner: { select: { name: true } },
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
                    tradeGroup: { select: { name: true, employeeType: true } },
                  },
                },
                tradeGroup: { select: { name: true, employeeType: true } },
                businessPartner: { select: { name: true } },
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
            additionalHours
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
          grossHours = entries.reduce((sum: number, e: any) => sum + Number(e.hours || e.shiftHours || 0), 0);
          shiftHours = entries.reduce((sum: number, e: any) => sum + Number(e.shiftHours ?? e.hours ?? 0), 0);
          otHours = entries.reduce((sum: number, e: any) => sum + Number(e.overtimeHours || 0), 0);
          regularHours = entries.reduce((sum: number, e: any) => sum + Number(e.hours || 0), 0);
          daysWorked = isExternal ? 0 : dayTypeRules.isAllOvertime ? 0 : (dayTypeRules.isSaturday || shiftHours > 6.0) ? 1.0 : shiftHours > 0 ? 0.5 : 0;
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
        let totalAllocatedHours = 0;
        for (const te of entries) {
          if (te.activitySplits && te.activitySplits.length > 0) {
            for (const s of te.activitySplits) {
              const code = s.activityCode?.code || 'N/A';
              const description = s.activityCode?.description || '';
              const h = Number(s.hours || 0);
              const chargedBpId = s.chargedBusinessPartnerId || null;
              const chargedBpName = s.chargedBusinessPartner?.name || null;
              const key = `${code}::${chargedBpId || ''}`;
              totalAllocatedHours += h;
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

        // Calculate idle hours: effective shiftHours - totalAllocatedHours
        let idleHours = 0;
        if (seenActivities.has('ZIDLE')) {
          idleHours = seenActivities.get('ZIDLE')!.hours;
        } else if (shiftHours > 0) {
          idleHours = Math.max(0, Math.round((shiftHours - totalAllocatedHours) * 100) / 100);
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
          businessPartner: emp.businessPartner?.name || 'Direct / Maga',
          isExternal,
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

        const additionalHours = firstOpTe ? Number(firstOpTe.additionalHours || 0) : 0;
        let breakHours = firstOpTe ? Number(firstOpTe.breakHours || 0) : 0;
        let isLunchDeducted = Boolean(firstOpTe?.isLunchDeducted);
        let isDinnerDeducted = Boolean(firstOpTe?.isDinnerDeducted);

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
            additionalHours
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
          grossHours = opTeList.reduce((sum, t) => sum + Number(t.hours || t.shiftHours || 0), 0);
          shiftHours = opTeList.reduce((sum, t) => sum + Number(t.shiftHours ?? t.hours ?? 0), 0);
          otHours = opTeList.reduce((sum, t) => sum + Number(t.overtimeHours || 0), 0);
          hours = opTeList.reduce((sum, t) => sum + Number(t.hours || 0), 0);
          daysWorked = isExternal ? 0 : dayTypeRules.isAllOvertime ? 0 : (dayTypeRules.isSaturday || shiftHours > 6.0) ? 1.0 : shiftHours > 0 ? 0.5 : 0;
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

      // For submitted or approved sheets, only show workers who actually attended/worked
      // (any unworked roster assignments are considered absent/unassigned)
      const isSheetFinished = sheet.status === 'submitted' || sheet.status === 'approved';
      const displayWorkers = isSheetFinished
        ? workerDetails.filter((w) => w.inTime || Number(w.hours || 0) > 0 || Number(w.shiftHours || 0) > 0)
        : workerDetails;

      const laborAssignedCount = isSheetFinished
        ? displayWorkers.length
        : Math.max(
            sheet.assignments.filter((a) => a.employee && !operatorEmpIds.has(a.employee.id)).length,
            workerDetails.length
          );
      const laborWorkedCount = displayWorkers.filter((w) => w.inTime || w.hours > 0).length;
      const operatorsWorkedCount = operatorDetails.filter((o) => o.inTime || o.hours > 0).length;
      const equipmentRunningCount = equipmentDetails.filter((e) => e.netHours > 0 || e.loggedQuantity > 0).length;
      const missingRatesCount = displayWorkers.filter((w) => w.hasMissingRate).length + operatorDetails.filter((o) => o.hasMissingRate).length;

      const groupData = {
        supervisorId: sup.id,
        supervisorName: sup.fullName,
        username: sup.username,
        status: sheet.status,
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

      if (sheet.status === 'approved') {
        approved.push(groupData);
      } else if (sheet.status === 'submitted') {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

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

    const scopedEntryWhere: Record<string, any> = {
      dailySheetId: { in: sheetIds },
    };
    if (scope === 'labor') {
      scopedEntryWhere.employee = buildScopeEmployeeFilter('labor');
    } else if (scope === 'operators') {
      scopedEntryWhere.employee = buildScopeEmployeeFilter('operators');
    }

    if (includeLabor || includeOperators) {
      // Validate daily rates for all attended entries in scope before approving (Method 2: Flag & Block at Approval)
      const unratedEntries = await prisma.mF_OP_TimeEntry.findMany({
        where: {
          ...scopedEntryWhere,
          OR: [
            { hours: { gt: 0 } },
            { shiftHours: { gt: 0 } },
            { inTime: { not: null } },
          ],
          AND: [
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
              corporateEmployee: true,
              tradeGroup: true,
            },
          },
        },
      });

      const entriesStillMissingRate: string[] = [];
      for (const te of unratedEntries) {
        const empDailyRate = Number(te.employee?.dailyRate || 0);
        const resolvedRate = empDailyRate > 0 ? empDailyRate : null;

        if (resolvedRate !== null && resolvedRate > 0) {
          // Backfill snapshot rate if master data was updated
          await prisma.mF_OP_TimeEntry.update({
            where: { id: te.id },
            data: { appliedDailyRate: resolvedRate },
          });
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
    }

    for (const sheet of sheets) {
      const nextLabor = includeLabor ? 'approved' : sheet.laborStatus;
      const nextOperator = includeOperators ? 'approved' : sheet.operatorStatus;
      const nextEquipment = includeEquipment ? 'approved' : sheet.equipmentStatus;
      const overall = computeOverallSheetState(nextLabor, nextOperator, nextEquipment);
      await prisma.mF_OP_DailySheet.update({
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
    }

    let approvedTimeCount = 0;
    if (includeLabor || includeOperators) {
      // Ensure any remaining shift shortage is balanced as ZIDLE before approving
      const unapprovedEntries = await prisma.mF_OP_TimeEntry.findMany({
        where: scopedEntryWhere,
        include: {
          activitySplits: {
            include: { activityCode: true },
          },
        },
      });

      const actCache = new Map<string, string>();
      for (const te of unapprovedEntries) {
        const effShift = Number(te.shiftHours || 0);
        if (effShift <= 0) continue;

        const splits = te.activitySplits || [];
        const sumSplits = splits.reduce((sum, s) => sum + Number(s.hours || 0), 0);
        const shortage = Math.round((effShift - sumSplits) * 100) / 100;
        const hasZidle = splits.some((s) => s.activityCode?.code?.toUpperCase() === 'ZIDLE');

        if (shortage > 0.05 && !hasZidle) {
          const zidleId = await resolveProjectActivityId('ZIDLE', projectId, actCache);
          await upsertLaborActivitySplit(te.id, zidleId, shortage, null);
          await prisma.mF_OP_TimeEntry.update({
            where: { id: te.id },
            data: { hours: effShift, status: 'approved' },
          });
        }
      }

      const timeResult = await prisma.mF_OP_TimeEntry.updateMany({
        where: scopedEntryWhere,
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
      message:
        scope === 'all'
          ? `Successfully approved daily records for ${sheets.length} supervisor sheet(s).`
          : `Successfully approved ${scope} records for ${sheets.length} supervisor sheet(s).`,
    });
  } catch (error) {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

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
        const entryWhere: Record<string, any> = { dailySheetId: sheet.id };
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
    console.error('Error rejecting daily entries:', error);
    res.status(500).json({ error: 'Failed to return daily entries to draft' });
  }
};

// 7.3 POST /api/time-entries/admin-adjust — Admin inline adjustment
export const adminAdjustWorkerTimeEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);
    const addHoursVal = additionalHours !== undefined ? parseFloat(additionalHours) : 0;

    let calculatedHours = hours !== undefined ? parseFloat(hours) : 0;
    let calculatedOt = overtimeHours !== undefined ? parseFloat(overtimeHours) : 0;
    let breakHours = 0;
    let regularHours = calculatedHours;
    let daysWorked = 0;
    let isLunchDeducted = false;
    let isDinnerDeducted = false;

    const emp = await prisma.mF_P_Employee.findUnique({
      where: { id: employeeId },
      select: { businessPartnerId: true, corporateEmployee: { select: { corporateBusinessPartnerId: true } } },
    });
    const isExternal = Boolean(emp?.businessPartnerId || emp?.corporateEmployee?.corporateBusinessPartnerId);

    let grossHours = 0;
    if (inTime && outTime) {
      const calc = calculateShiftAndOvertime(inTime, outTime, standardHoursCap, isAllOvertime, isSaturday, isExternal, mealPolicy, addHoursVal);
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
    let resolvedSplits: Array<{ activityCodeId: string; hours: number; chargedBusinessPartnerId: string | null }> = [];
    if (Array.isArray(activitySplits) && activitySplits.length > 0) {
      for (const sp of activitySplits) {
        const rawId = (sp.activityCodeId || sp.activityCode || '').toString().trim();
        const spHours = parseFloat(String(sp.hours ?? 0)) || 0;
        const chargedBpId = sp.chargedBusinessPartnerId ? String(sp.chargedBusinessPartnerId).trim() : null;
        if (rawId) {
          const resId = await resolveProjectActivityId(rawId, projectId);
          if (resId) {
            resolvedSplits.push({
              activityCodeId: resId,
              hours: spHours,
              chargedBusinessPartnerId: chargedBpId || null,
            });
          }
        }
      }
    }

    // Resolve single activity code if provided and no splits array
    let targetActivityId: string | null = null;
    const rawActivityInput = (activityCodeId || activityCode || '').toString().trim();
    if (rawActivityInput && resolvedSplits.length === 0) {
      targetActivityId = await resolveProjectActivityId(rawActivityInput, projectId);
    }

    const entries = await prisma.mF_OP_TimeEntry.findMany({
      where: { projectId, employeeId, date: targetDate },
      orderBy: { createdAt: 'asc' },
      include: { activitySplits: true },
    });

    let primaryEntryId: string | null = null;

    if (entries.length > 0) {
      const primary = entries.find((e) => e.activitySplits.length > 0) || entries[0];
      const redundant = entries.filter((e) => e.id !== primary.id);
      primaryEntryId = primary.id;

      // Consolidate redundant entries into primary if any exist
      if (redundant.length > 0) {
        for (const r of redundant) {
          if (r.activitySplits.length > 0) {
            await prisma.mF_OP_LaborActivitySplit.updateMany({
              where: { timeEntryId: r.id },
              data: { timeEntryId: primary.id },
            });
          }
        }
        const redIds = redundant.map((r) => r.id);
        await prisma.mF_OP_LaborActivitySplit.deleteMany({
          where: { timeEntryId: { in: redIds } },
        });
        await prisma.mF_OP_TimeEntry.deleteMany({
          where: { id: { in: redIds } },
        });
      }

      // Update primary time entry
      await prisma.mF_OP_TimeEntry.update({
        where: { id: primary.id },
        data: {
          inTime,
          outTime,
          breakHours,
          isLunchDeducted,
          isDinnerDeducted,
          additionalHours: addHoursVal,
          shiftHours: calculatedHours,
          hours: grossHours || calculatedHours,
          overtimeHours: calculatedOt,
          effectiveDayTypeId: effectiveDayTypeId || undefined,
          remarks: 'Adjusted by Admin',
        },
      });

      // Update splits:
      if (resolvedSplits.length > 0) {
        // Admin explicitly provided multi-activity splits with hours
        await prisma.mF_OP_LaborActivitySplit.deleteMany({
          where: { timeEntryId: primary.id },
        });
        for (const sp of resolvedSplits) {
          await prisma.mF_OP_LaborActivitySplit.create({
            data: {
              id: crypto.randomUUID(),
              timeEntryId: primary.id,
              activityCodeId: sp.activityCodeId,
              chargedBusinessPartnerId: sp.chargedBusinessPartnerId,
              hours: sp.hours,
            },
          });
        }
      } else if (targetActivityId) {
        // Single activity code provided
        await prisma.mF_OP_LaborActivitySplit.deleteMany({
          where: { timeEntryId: primary.id },
        });
        await prisma.mF_OP_LaborActivitySplit.create({
          data: {
            id: crypto.randomUUID(),
            timeEntryId: primary.id,
            activityCodeId: targetActivityId,
            hours: calculatedHours,
          },
        });
      } else {
        // Update splits proportionally if no explicit activity code or splits provided
        const existingSplits = await prisma.mF_OP_LaborActivitySplit.findMany({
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
            await prisma.mF_OP_LaborActivitySplit.update({
              where: { id: split.id },
              data: { hours: newHours },
            });
          }
        } else if (existingSplits.length === 1) {
          await prisma.mF_OP_LaborActivitySplit.update({
            where: { id: existingSplits[0].id },
            data: { hours: calculatedHours },
          });
        }
      }

      if (primary.dailySheetId) {
        await prisma.mF_OP_DailySheet.update({
          where: { id: primary.dailySheetId },
          data: { updatedAt: new Date() },
        });
      }
    } else {
      // Create new time entry if none existed yet
      const created = await prisma.mF_OP_TimeEntry.create({
        data: {
          projectId,
          employeeId,
          date: targetDate,
          effectiveDayTypeId,
          inTime,
          outTime,
          hours: grossHours || calculatedHours,
          shiftHours: calculatedHours,
          overtimeHours: calculatedOt,
          breakHours,
          isLunchDeducted,
          isDinnerDeducted,
          additionalHours: addHoursVal,
          status: 'submitted',
          remarks: 'Adjusted by Admin',
        },
      });
      primaryEntryId = created.id;

      if (resolvedSplits.length > 0) {
        for (const sp of resolvedSplits) {
          await prisma.mF_OP_LaborActivitySplit.create({
            data: {
              id: crypto.randomUUID(),
              timeEntryId: created.id,
              activityCodeId: sp.activityCodeId,
              chargedBusinessPartnerId: sp.chargedBusinessPartnerId,
              hours: sp.hours,
            },
          });
        }
      } else if (targetActivityId) {
        await prisma.mF_OP_LaborActivitySplit.create({
          data: {
            id: crypto.randomUUID(),
            timeEntryId: created.id,
            activityCodeId: targetActivityId,
            hours: calculatedHours,
          },
        });
      }
    }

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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);

    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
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
    console.error('Error in adminAdjustEquipmentLog:', error);
    res.status(500).json({ error: 'Failed to adjust equipment log' });
  }
};

// 8. GET /api/time-entries/operators — Get operator entries
export const getOperatorEntries = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = req.query.supervisorId as string;
    const dateStr = req.query.date as string;
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    if (!dateStr) {
      res.status(400).json({ error: 'Date query parameter is required' });
      return;
    }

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
    console.error('Error fetching operator entries:', error);
    res.status(500).json({ error: 'Failed to fetch operator entries' });
  }
};

// 9. POST /api/time-entries/operators — Save single operator entry
export const saveOperatorEntry = async (req: Request, res: Response): Promise<void> => {
  try {
    const { operatorId, supervisorId, date, inTime, outTime, assignedEquipmentId, notes, status, shiftHours, hours, otHours, additionalHours } = req.body || {};

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);
    if (isTabLocked(dailySheet, 'operators')) {
      res.status(403).json({ error: 'Cannot save operator entry: Operators sheet is already submitted or approved.' });
      return;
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
      const addHoursVal = Number(additionalHours || 0);
      let shiftHoursVal = Number(shiftHours || 0);
      let overtimeHours = Number(otHours || 0);
      let breakHours = 0;
      let isLunchDeducted = false;
      let isDinnerDeducted = false;
      let regularHours = Number(hours || 0);

      // Preload operator snapshot rate and subcontractor
      const opEmp = await prisma.mF_P_Employee.findUnique({
        where: { id: operatorId },
        select: {
          dailyRate: true,
          businessPartnerId: true,
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              corporateBusinessPartnerId: true,
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      });
      const snapRate = opEmp && Number(opEmp.dailyRate) > 0 ? Number(opEmp.dailyRate) : null;
      const snapBpId = opEmp?.businessPartnerId || null;
      const isExternal = isEmployeeExternal(opEmp);

      if (inTime && outTime) {
        const calc = calculateShiftAndOvertime(inTime, outTime, standardHoursCap, isAllOvertime, isSaturday, isExternal, mealPolicy, addHoursVal);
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

      const existingTe = await prisma.mF_OP_TimeEntry.findFirst({
        where: {
          projectId,
          employeeId: operatorId,
          date: targetDate,
        },
      });

      const teData: any = {
        projectId,
        dailySheetId: dailySheet.id,
        employeeId: operatorId,
        date: targetDate,
        equipmentId: validEquipmentId,
        effectiveDayTypeId,
        inTime: inTime || null,
        outTime: outTime || null,
        shiftHours: shiftHoursVal,
        hours: regularHours,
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
    }

    res.json({
      success: true,
      assignmentId,
    });
  } catch (error) {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
    }

    const dailySheet = await getOrCreateDailySheet(projectId, effectiveSupId, targetDate);
    if (isTabLocked(dailySheet, 'operators')) {
      res.status(403).json({ error: 'Cannot save operator entries: Operators sheet is already submitted or approved.' });
      return;
    }

    if (Array.isArray(activeEmployeeIds) && dailySheet) {
      await prisma.mF_OP_TimeEntry.deleteMany({
        where: {
          dailySheetId: dailySheet.id,
          status: 'draft',
          employeeId: { notIn: activeEmployeeIds },
          employee: buildScopeEmployeeFilter('operators'),
        },
      });
      await prisma.mF_OP_DailyEquipmentAssignment.deleteMany({
        where: {
          dailySheetId: dailySheet.id,
          operatorId: { not: null, notIn: activeEmployeeIds },
        },
      });

      // Synchronize MF_OP_DailyAssignment for operators on sync
      await prisma.mF_OP_DailyAssignment.deleteMany({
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
        await prisma.mF_OP_DailyAssignment.createMany({
          data: activeEmployeeIds.map((opId: string) => ({
            dailySheetId: dailySheet.id,
            employeeId: opId,
          })),
          skipDuplicates: true,
        });
      }
    }

    // Pre-load operator snapshots, equipment, and existing operator entries in parallel
    const opIds = entries.map((e: any) => e.operatorId || e.id).filter(Boolean);
    const [opEmployees, allEqRecords, allExistingOpDateEntries] = await Promise.all([
      prisma.mF_P_Employee.findMany({
        where: { id: { in: opIds } },
        select: {
          id: true,
          dailyRate: true,
          businessPartnerId: true,
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              corporateBusinessPartnerId: true,
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      }),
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

    const opEmpMap = new Map(
      opEmployees.map((e) => [
        e.id,
        {
          rate: Number(e.dailyRate) > 0 ? Number(e.dailyRate) : null,
          bpId: e.businessPartnerId || null,
          isExternal: isEmployeeExternal(e),
        },
      ])
    );

    const opTimeEntryOps: Promise<any>[] = [];

    for (const item of entries) {
      const opId = item.operatorId || item.id;
      if (!opId) continue;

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

      // Validate all machine splits in-memory
      const validSplits: Array<{ equipmentId: string; hours: number }> = [];
      for (const s of rawSplits) {
        if (!s.equipmentId || s.equipmentId === 'ZXQOPRIDLE') continue;
        if (validEquipmentSet.has(s.equipmentId) && Number(s.hours) > 0) {
          validSplits.push({ equipmentId: s.equipmentId, hours: Number(s.hours) });
        }
      }

      // If no valid splits passed but single assignedEquipmentId exists:
      if (validSplits.length === 0 && validEquipmentId) {
        validSplits.push({ equipmentId: validEquipmentId, hours: Number(item.hours || item.shiftHours || 0) });
      }

      // Operator machine assignments are recorded directly on the operator's time entry splits.
      // Do NOT auto-create DailyEquipmentAssignment / EquipmentDailyLog records here so they do not pollute the Equipment tab or Admin Plant & Equipment logs.
      const activeEqIds = validSplits.map((s) => s.equipmentId);

      // 2. Upsert Operator Shift Time Entry with In/Out Times
      if (item.inTime || item.outTime || item.shiftHours || validSplits.length > 0) {
        let shiftHoursVal: number = Number(item.shiftHours || 0);
        let overtimeHours: number = Number(item.otHours || item.overtimeHours || 0);
        let breakHours: number = 0;
        let isLunchDeducted: boolean = false;
        let isDinnerDeducted: boolean = false;
        let regularHours: number = Number(item.hours || 0);

        const addHoursVal = Number(item.additionalHours || 0);
        const isExternal = Boolean(opSnap?.isExternal || snapBpId);

        if (item.inTime && item.outTime) {
          // Conflict Protection in-memory: Check if operator is already booked on overlapping hours by another supervisor
          const otherSupOpEntries = (existingOpByEmp.get(opId) || []).filter(
            (oe) => oe.dailySheetId !== dailySheet.id && oe.inTime && oe.outTime
          );

          const conflictingOp = otherSupOpEntries.find((oe) => {
            if (!oe.inTime || !oe.outTime) return false;
            return item.inTime < oe.outTime && item.outTime > oe.inTime;
          });

          if (conflictingOp) {
            const supName = conflictingOp.dailySheet?.supervisor?.fullName || conflictingOp.dailySheet?.supervisor?.username || 'another supervisor';
            const eqCode = conflictingOp.equipment?.corporateEquipment?.standardEquipmentNumber || 'a machine';
            res.status(409).json({
              error: `Time conflict: Operator is already recorded by Supervisor ${supName} on ${eqCode} from ${conflictingOp.inTime} to ${conflictingOp.outTime}. Overlapping shifts cannot overwrite existing attendance.`,
            });
            return;
          }

          const calc = calculateShiftAndOvertime(item.inTime, item.outTime, standardHoursCap, isAllOvertime, isSaturday, isExternal, mealPolicy, addHoursVal);
          shiftHoursVal = calc.shiftHours;
          overtimeHours = calc.otHours;
          breakHours = calc.breakHours;
          isLunchDeducted = calc.isLunchDeducted;
          isDinnerDeducted = calc.isDinnerDeducted;
          regularHours = calc.regularHours;
        }

        const teStatus = (dailySheet.status === 'submitted' || dailySheet.status === 'approved')
          ? dailySheet.status
          : (item.status === 'done' ? 'draft' : (item.status || 'draft'));

        // Reconcile operator time entries: delete stale draft entries for this operator on this date under this sheet
        // that are not part of current valid splits
        if (activeEqIds.length > 0) {
          await prisma.mF_OP_TimeEntry.deleteMany({
            where: {
              projectId,
              dailySheetId: dailySheet.id,
              employeeId: opId,
              date: targetDate,
              status: { not: 'approved' },
              OR: [
                { equipmentId: null },
                { equipmentId: { notIn: activeEqIds } },
              ],
            },
          });
        } else {
          await prisma.mF_OP_TimeEntry.deleteMany({
            where: {
              projectId,
              dailySheetId: dailySheet.id,
              employeeId: opId,
              date: targetDate,
              status: { not: 'approved' },
              equipmentId: { not: null },
            },
          });
        }

        const existingSheetOpEntries = (existingOpByEmp.get(opId) || []).filter(
          (oe) => oe.dailySheetId === dailySheet.id
        );
        const primaryExistingTe = existingSheetOpEntries[0] || (existingOpByEmp.get(opId) || [])[0];
        const primaryEquipmentId = validSplits.length > 0 ? validSplits[0].equipmentId : null;

        // Clean up any historical duplicate entries for this operator on this sheet
        if (existingSheetOpEntries.length > 1) {
          const redundantIds = existingSheetOpEntries.slice(1).map((r) => r.id);
          await prisma.mF_OP_OperatorEquipmentSplit.deleteMany({
            where: { timeEntryId: { in: redundantIds } },
          });
          await prisma.mF_OP_TimeEntry.deleteMany({
            where: { id: { in: redundantIds } },
          });
        }

        const teData: any = {
          projectId,
          dailySheetId: dailySheet.id,
          employeeId: opId,
          date: targetDate,
          equipmentId: primaryEquipmentId,
          effectiveDayTypeId,
          inTime: item.inTime || null,
          outTime: item.outTime || null,
          shiftHours: shiftHoursVal,
          hours: regularHours,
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

        let saveOpPromise: Promise<{ parentId: string; splits: typeof validSplits }>;
        const createOrFindOpEntry = async () => {
          try {
            const created = await prisma.mF_OP_TimeEntry.create({
              data: teData,
              select: { id: true },
            });
            return { parentId: created.id, splits: validSplits };
          } catch (err: any) {
            if (err?.code === 'P2002') {
              const existing = await prisma.mF_OP_TimeEntry.findUnique({
                where: {
                  projectId_employeeId_date: {
                    projectId,
                    employeeId: opId,
                    date: targetDate,
                  },
                },
                select: { id: true },
              });
              return { parentId: existing!.id, splits: validSplits };
            }
            throw err;
          }
        };

        if (primaryExistingTe) {
          if (primaryExistingTe.status === 'submitted' || primaryExistingTe.status === 'approved') {
            continue;
          }
          if (primaryExistingTe.appliedDailyRate !== null) {
            delete teData.appliedDailyRate;
            delete teData.appliedBusinessPartnerId;
          }
          saveOpPromise = prisma.mF_OP_TimeEntry.update({
            where: { id: primaryExistingTe.id },
            data: teData,
            select: { id: true },
          })
            .then((res) => ({ parentId: res.id, splits: validSplits }))
            .catch(async (err: any) => {
              // Concurrent sync/delete may remove the draft row before update executes
              if (err?.code === 'P2025') {
                return createOrFindOpEntry();
              }
              throw err;
            });
        } else {
          saveOpPromise = createOrFindOpEntry();
        }
        opTimeEntryOps.push(saveOpPromise);
      }
    }

    if (opTimeEntryOps.length > 0) {
      const savedParents = await Promise.all(opTimeEntryOps);
      const allParentIds = savedParents.map((p) => p.parentId).filter(Boolean);

      if (allParentIds.length > 0) {
        await prisma.mF_OP_OperatorEquipmentSplit.deleteMany({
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
          await prisma.mF_OP_OperatorEquipmentSplit.createMany({
            data: splitsToInsert,
          });
        }
      }
    }

    res.json({ success: true, count: entries.length });
  } catch (error) {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);
    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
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

    let cachedDefaultActId: string | null = null;
    const getCachedDefaultActivityId = async (): Promise<string> => {
      if (!cachedDefaultActId) {
        cachedDefaultActId = await getOrCreateDefaultActivityId(projectId);
      }
      return cachedDefaultActId;
    };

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
          let actCodeId: string | null = null;
          const rawCode = split.activityCode || split.code;

          if (rawCode) {
            actCodeId = await resolveProjectActivityId(String(rawCode), projectId, activityResolutionCache);
          } else if (split.activityCodeId || split.activityId) {
            const possibleId = String(split.activityCodeId || split.activityId);
            if (!possibleId.startsWith('split-')) {
              actCodeId = await resolveProjectActivityId(possibleId, projectId, activityResolutionCache);
            }
          }

          if (!actCodeId) {
            actCodeId = await getCachedDefaultActivityId();
          }

          if (actCodeId) {
            const rawUtil = roundUtil5(split.utilization ?? split.hours ?? split.quantity ?? 0);
            const utilVal = rawUtil > 0 ? rawUtil : (rawSplits.length === 1 ? directInput : 0);
            if (utilVal > 0) {
              const prev = consolidatedByAct.get(actCodeId) || 0;
              consolidatedByAct.set(actCodeId, roundUtil5(prev + utilVal));
            }
          }
        }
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
        hasExplicitSplits: rawSplits.length > 0,
        consolidatedSplits,
        shouldPersistLog: hasAnyData,
      });
    }

    // Step 2: Upsert assignments & daily logs in parallel
    const upsertedLogs = await Promise.all(
      preparedEntries.map(async (prep) => {
        const { eqId, item, resolvedUnitCode, unitLower, isHoursBased, finalTotal, shouldPersistLog } = prep;
        const explicitOpId = item.operatorId || null;

        const assignment = await prisma.mF_OP_DailyEquipmentAssignment.upsert({
          where: {
            dailySheetId_equipmentId: {
              dailySheetId: dailySheet.id,
              equipmentId: eqId,
            },
          },
          update: {
            operatorId: explicitOpId,
          },
          create: {
            dailySheetId: dailySheet.id,
            operatorId: explicitOpId,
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

    // Step 3: Collect activity split replacements & fallbacks
    const logIdsToReplace: string[] = [];
    const splitsToInsert: Array<{ dailyLogId: string; activityCodeId: string; utilization: number; hours: number | null }> = [];
    const fallbackCandidates: Array<{ dailyLogId: string; utilization: number; isHoursBased: boolean }> = [];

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
      } else if (prep.finalTotal > 0) {
        fallbackCandidates.push({
          dailyLogId: dailyLog.id,
          utilization: prep.finalTotal,
          isHoursBased: prep.isHoursBased,
        });
      }
    }

    // Prepare fallback default activity ID if needed (outside transaction to keep tx brief)
    const fallbackDefaultActId = fallbackCandidates.length > 0 ? await getCachedDefaultActivityId() : null;

    // Step 4: Atomically replace & insert activity splits under a sheet-scoped advisory lock
    if (logIdsToReplace.length > 0 || fallbackCandidates.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dailySheet.id}))`;

        if (logIdsToReplace.length > 0) {
          await tx.mF_OP_EquipmentDailyLogActivity.deleteMany({
            where: { dailyLogId: { in: logIdsToReplace } },
          });
        }

        const finalInserts = [...splitsToInsert];

        if (fallbackCandidates.length > 0 && fallbackDefaultActId) {
          const existingForFallback = await tx.mF_OP_EquipmentDailyLogActivity.findMany({
            where: { dailyLogId: { in: fallbackCandidates.map((c) => c.dailyLogId) } },
            select: { dailyLogId: true },
          });
          const hasActivitiesSet = new Set(existingForFallback.map((e) => e.dailyLogId));

          for (const cand of fallbackCandidates) {
            if (!hasActivitiesSet.has(cand.dailyLogId)) {
              finalInserts.push({
                dailyLogId: cand.dailyLogId,
                activityCodeId: fallbackDefaultActId,
                utilization: cand.utilization,
                hours: cand.isHoursBased ? round2(cand.utilization) : null,
              });
            }
          }
        }

        if (finalInserts.length > 0) {
          await tx.mF_OP_EquipmentDailyLogActivity.createMany({
            data: finalInserts,
            skipDuplicates: true,
          });
        }
      });
    }

    res.json({ success: true, count: dedupedEntries.length });
  } catch (error) {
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetDate = parseDate(date);
    const { effectiveDayTypeId, standardHoursCap, isAllOvertime, isSaturday } = await getDayTypeRulesAndId(projectId, targetDate);
    const mealPolicy = await getSiteMealPolicy(projectId);

    let effectiveSupId = supervisorId;
    if (!effectiveSupId) {
      const supUser = await prisma.mF_P_User.findFirst({
        where: { projectId, role: 'supervisor' },
        select: { id: true },
      });
      effectiveSupId = supUser?.id || '';
    }

    const dailySheet = effectiveSupId ? await getOrCreateDailySheet(projectId, effectiveSupId, targetDate) : null;
    if (isTabLocked(dailySheet, 'labor')) {
      res.status(403).json({ error: 'Cannot save labor entries: Labor sheet is already submitted or approved.' });
      return;
    }

    if (Array.isArray(activeEmployeeIds) && dailySheet) {
      await prisma.mF_OP_TimeEntry.deleteMany({
        where: {
          dailySheetId: dailySheet.id,
          status: 'draft',
          employeeId: { notIn: activeEmployeeIds },
          employee: buildScopeEmployeeFilter('labor'),
        },
      });

      // Synchronize MF_OP_DailyAssignment for laborers on sync
      await prisma.mF_OP_DailyAssignment.deleteMany({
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
        await prisma.mF_OP_DailyAssignment.createMany({
          data: activeEmployeeIds.map((empId: string) => ({
            dailySheetId: dailySheet.id,
            employeeId: empId,
          })),
          skipDuplicates: true,
        });
      }
    }
    // Group incoming entries by employeeId
    const entriesByEmployee = new Map<string, typeof entries>();
    for (const item of entries) {
      const { employeeId, activityId } = item;
      if (!employeeId || !activityId) continue;
      if (!entriesByEmployee.has(employeeId)) {
        entriesByEmployee.set(employeeId, []);
      }
      entriesByEmployee.get(employeeId)!.push(item);
    }

    // Pre-load labor snapshots, project activities, equipment, and existing date entries in parallel
    const allEmpIds = Array.from(entriesByEmployee.keys());
    const [empRecords, projectActivities, allEqRecords, allExistingDateEntries] = await Promise.all([
      prisma.mF_P_Employee.findMany({
        where: { id: { in: allEmpIds } },
        select: {
          id: true,
          dailyRate: true,
          businessPartnerId: true,
          tradeGroup: { select: { employeeType: true } },
          corporateEmployee: {
            select: {
              corporateBusinessPartnerId: true,
              tradeGroup: { select: { employeeType: true } },
            },
          },
        },
      }),
      prisma.mF_P_ActivityCode.findMany({
        where: { projectId },
        select: { id: true, code: true },
      }),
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
              id: true,
              supervisor: { select: { fullName: true, username: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const empSnapMap = new Map(
      empRecords.map((e) => [
        e.id,
        {
          rate: Number(e.dailyRate) > 0 ? Number(e.dailyRate) : null,
          bpId: e.businessPartnerId || null,
          isExternal: isEmployeeExternal(e),
        },
      ])
    );

    const activityResolutionCache = new Map<string, string>();
    const actIdToCode = new Map<string, string>();
    for (const pa of projectActivities) {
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

    const allRedundantIds: string[] = [];
    const timeEntryOps: Promise<{ parentId: string; splits: Array<{ activityCodeId: string; chargedBusinessPartnerId: string | null; hours: number }> }>[] = [];

    for (const [employeeId, empEntries] of entriesByEmployee.entries()) {
      const empSnap = empSnapMap.get(employeeId);
      const snapRate = empSnap ? empSnap.rate : null;
      const snapBpId = empSnap ? empSnap.bpId : null;

      // Extract shift attributes across all activity splits for this worker
      const finalInTime = empEntries.find((e) => e.inTime)?.inTime ?? null;
      const finalOutTime = empEntries.find((e) => e.outTime)?.outTime ?? null;
      const addHoursVal = Math.max(...empEntries.map((e) => Number(e.additionalHours || 0)), 0);
      const totalActivityHours = empEntries.reduce((sum, item) => sum + (item.hours !== undefined ? parseFloat(item.hours) : 0), 0);

      let validEquipmentId: string | null = null;
      const eqIdCandidate = empEntries.find((e) => e.equipmentId)?.equipmentId;
      if (eqIdCandidate && validEquipmentSet.has(eqIdCandidate)) {
        validEquipmentId = eqIdCandidate;
      }
      const combinedRemarks = empEntries.map((e) => e.remarks).filter(Boolean).join('; ') || null;

      let shiftHoursVal: number | null = null;
      let overtimeHours = 0;
      let breakHours = 0;
      let isLunchDeducted = false;
      let isDinnerDeducted = false;
      const isExternal = Boolean(empSnap?.isExternal || empSnap?.bpId);

      if (finalInTime && finalOutTime) {
        const calc = calculateShiftAndOvertime(finalInTime, finalOutTime, standardHoursCap, isAllOvertime, isSaturday, isExternal, mealPolicy, addHoursVal);
        shiftHoursVal = calc.shiftHours;
        overtimeHours = calc.otHours;
        breakHours = calc.breakHours;
        isLunchDeducted = calc.isLunchDeducted;
        isDinnerDeducted = calc.isDinnerDeducted;
      } else {
        const breakSnap = computeBreakHoursAndSnapshots(finalInTime, finalOutTime, mealPolicy);
        breakHours = breakSnap.breakHours;
        isLunchDeducted = breakSnap.isLunchDeducted;
        isDinnerDeducted = breakSnap.isDinnerDeducted;
        const effectiveWithAdd = Math.max(0, totalActivityHours + addHoursVal);
        shiftHoursVal = effectiveWithAdd;
        if (effectiveWithAdd <= 0) {
          overtimeHours = 0;
        } else if (isAllOvertime) {
          overtimeHours = effectiveWithAdd;
        } else if (isExternal) {
          const cap = isSaturday || standardHoursCap === 5.5 ? 5.5 : 8.0;
          overtimeHours = effectiveWithAdd > cap ? Math.round((effectiveWithAdd - cap) * 100) / 100 : 0;
        } else if (isSaturday || standardHoursCap === 5.5) {
          overtimeHours = Math.round((effectiveWithAdd - 5.5) * 100) / 100;
        } else if (effectiveWithAdd > 6.0) {
          overtimeHours = Math.round((effectiveWithAdd - 8.0) * 100) / 100;
        } else {
          overtimeHours = Math.round((effectiveWithAdd - 4.0) * 100) / 100;
        }
      }

      // Conflict Protection in-memory: Check if worker has an active overlapping shift logged by another supervisor
      if (finalInTime && finalOutTime) {
        const otherSupEntries = (existingByEmp.get(employeeId) || []).filter(
          (oe) => oe.dailySheetId !== dailySheet?.id && oe.inTime && oe.outTime
        );

        const conflicting = otherSupEntries.find(
          (oe) => finalInTime < oe.outTime! && finalOutTime > oe.inTime!
        );

        if (conflicting) {
          const supName = conflicting.dailySheet?.supervisor?.fullName || conflicting.dailySheet?.supervisor?.username || 'another supervisor';
          res.status(409).json({
            error: `Time conflict: Worker is already recorded by Supervisor ${supName} from ${conflicting.inTime} to ${conflicting.outTime}. Overlapping shifts cannot overwrite existing attendance.`,
          });
          return;
        }
      }

      // Scope to employee and date to find existing entries in memory
      const existingEntries = existingByEmp.get(employeeId) || [];
      const primary = existingEntries[0];
      const redundant = existingEntries.slice(1);
      if (redundant.length > 0) {
        allRedundantIds.push(...redundant.map((r) => r.id));
      }

      // Calculate splits and ZIDLE in-memory (merge duplicate activityCodeIds + chargedBusinessPartnerId)
      let totalSavedSplitHours = 0;
      let hasZidleExplicit = false;
      const workerSplitsMap = new Map<string, { activityCodeId: string; chargedBusinessPartnerId: string | null; hours: number }>();
      const addWorkerSplit = (activityCodeId: string, hours: number, chargedBusinessPartnerId: string | null = null) => {
        const key = `${activityCodeId}::${chargedBusinessPartnerId || ''}`;
        const prev = workerSplitsMap.get(key);
        const nextHours = Math.round(((prev?.hours || 0) + hours) * 100) / 100;
        workerSplitsMap.set(key, {
          activityCodeId,
          chargedBusinessPartnerId: chargedBusinessPartnerId || null,
          hours: nextHours,
        });
        totalSavedSplitHours = Math.round((totalSavedSplitHours + hours) * 100) / 100;
      };

      for (const item of empEntries) {
        const resolvedId = await resolveProjectActivityId(item.activityId, projectId, activityResolutionCache);
        const itemHours = item.hours !== undefined ? parseFloat(item.hours) : 0;
        const chargedBpId = item.chargedBusinessPartnerId ? String(item.chargedBusinessPartnerId).trim() : null;
        if (itemHours > 0) {
          const actCode = actIdToCode.get(resolvedId);
          if (actCode === 'ZIDLE') {
            hasZidleExplicit = true;
          }

          addWorkerSplit(resolvedId, itemHours, chargedBpId);
        }
      }

      const isSheetLockedOrSubmitted = dailySheet?.status === 'submitted' || dailySheet?.status === 'approved' || dailySheet?.isLocked;
      const isDone = empEntries.some((e: any) => e.status === 'done');

      const effectiveShift = shiftHoursVal !== null && shiftHoursVal !== undefined ? Number(shiftHoursVal) : totalSavedSplitHours;
      const idleShortage = !hasZidleExplicit && effectiveShift > totalSavedSplitHours
        ? Math.round((effectiveShift - totalSavedSplitHours) * 100) / 100
        : 0;

      if (idleShortage > 0 && (isSheetLockedOrSubmitted || isDone)) {
        addWorkerSplit(zidleId, idleShortage, null);
      }

      const workerSplits = Array.from(workerSplitsMap.values());

      const finalHours = totalSavedSplitHours > 0 ? totalSavedSplitHours : totalActivityHours;

      const createOrFindLaborEntry = async () => {
        try {
          const created = await prisma.mF_OP_TimeEntry.create({
            data: {
              projectId,
              dailySheetId: dailySheet?.id || null,
              employeeId,
              recordedById: effectiveSupId || null,
              date: targetDate,
              equipmentId: validEquipmentId,
              effectiveDayTypeId,
              inTime: finalInTime,
              outTime: finalOutTime,
              hours: finalHours,
              shiftHours: shiftHoursVal,
              overtimeHours,
              breakHours,
              isLunchDeducted,
              isDinnerDeducted,
              additionalHours: addHoursVal,
              appliedDailyRate: snapRate,
              appliedBusinessPartnerId: snapBpId,
              remarks: combinedRemarks,
              status: 'draft',
            },
            select: { id: true },
          });
          return { parentId: created.id, splits: workerSplits };
        } catch (err: any) {
          if (err?.code === 'P2002') {
            const existing = await prisma.mF_OP_TimeEntry.findUnique({
              where: {
                projectId_employeeId_date: {
                  projectId,
                  employeeId,
                  date: targetDate,
                },
              },
              select: { id: true },
            });
            return { parentId: existing!.id, splits: workerSplits };
          }
          throw err;
        }
      };

      if (primary) {
        if (primary.status !== 'submitted' && primary.status !== 'approved') {
          timeEntryOps.push(
            prisma.mF_OP_TimeEntry.update({
              where: { id: primary.id },
              data: {
                dailySheetId: dailySheet?.id || primary.dailySheetId || null,
                recordedById: effectiveSupId || primary.recordedById || null,
                effectiveDayTypeId: effectiveDayTypeId || undefined,
                hours: finalHours,
                shiftHours: shiftHoursVal,
                overtimeHours,
                breakHours,
                isLunchDeducted,
                isDinnerDeducted,
                additionalHours: addHoursVal,
                inTime: finalInTime,
                outTime: finalOutTime,
                equipmentId: validEquipmentId ?? primary.equipmentId,
                remarks: combinedRemarks ?? primary.remarks,
                ...(primary.appliedDailyRate === null && snapRate !== null ? {
                  appliedDailyRate: snapRate,
                  appliedBusinessPartnerId: snapBpId,
                } : {}),
              },
              select: { id: true },
            })
              .then((res) => ({ parentId: res.id, splits: workerSplits }))
              .catch(async (err: any) => {
                // Concurrent sync/delete may remove the draft row before update executes
                if (err?.code === 'P2025') {
                  return createOrFindLaborEntry();
                }
                throw err;
              })
          );
        }
      } else {
        timeEntryOps.push(createOrFindLaborEntry());
      }
    }

    const savedParents = await Promise.all(timeEntryOps);

    // Delete redundant entries
    if (allRedundantIds.length > 0) {
      await prisma.mF_OP_LaborActivitySplit.deleteMany({
        where: { timeEntryId: { in: allRedundantIds } },
      });
      await prisma.mF_OP_TimeEntry.deleteMany({
        where: { id: { in: allRedundantIds } },
      });
    }

    // Delete existing splits for all parents in a single fast query
    const allParentIds = savedParents.map((p) => p.parentId).filter(Boolean);
    if (allParentIds.length > 0) {
      await prisma.mF_OP_LaborActivitySplit.deleteMany({
        where: { timeEntryId: { in: allParentIds } },
      });
    }

    // Batch insert all splits in a single multi-row query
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
      await prisma.mF_OP_LaborActivitySplit.createMany({
        data: splitsToInsert,
      });
    }

    res.json({ success: true, count: entries.length });
  } catch (error) {
    console.error('Error saving bulk labor time entries:', error);
    res.status(500).json({ error: 'Failed to save labor time entries' });
  }
};
