import { EmployeeType, SkillLevel } from '@prisma/client';
import prisma from '../config/prisma';

export function normalizeEmployeeType(
  raw?: string | null,
  hasBusinessPartner?: boolean
): EmployeeType {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'INTERNAL') return EmployeeType.INTERNAL;
  if (val === 'FOREIGN') return EmployeeType.FOREIGN;
  if (val === 'SUPPLY') return EmployeeType.SUPPLY;
  return hasBusinessPartner ? EmployeeType.SUPPLY : EmployeeType.INTERNAL;
}

export function normalizeSkillLevel(raw?: string | null): SkillLevel {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'UNSKILLED' || val === 'UN_SKILLED' || val === 'UN SKILLED') {
    return SkillLevel.UNSKILLED;
  }
  return SkillLevel.SKILLED;
}

export function isExternalEmployeeType(type?: EmployeeType | string | null): boolean {
  return String(type ?? '').trim().toUpperCase() === 'SUPPLY';
}

export function isPriceModelEmployeeType(type?: EmployeeType | string | null): boolean {
  const val = String(type ?? '').trim().toUpperCase();
  return val === 'FOREIGN' || isExternalEmployeeType(val);
}

export function isEmployeeExternal(emp: any): boolean {
  if (!emp) return false;
  if (emp.businessPartnerId || emp.corporateEmployee?.corporateBusinessPartnerId) {
    return true;
  }
  if (emp.businessPartner?.name && !String(emp.businessPartner.name).toLowerCase().includes('direct')) {
    return true;
  }
  const effectiveType =
    emp.tradeGroup?.employeeType ??
    emp.corporateEmployee?.tradeGroup?.employeeType ??
    emp.employeeType ??
    emp.corporateEmployee?.employeeType;
  return isExternalEmployeeType(effectiveType);
}

export interface ProjectPriceModelValues {
  supplySkilledRate: unknown;
  supplyUnskilledRate: unknown;
  foreignSkilledRate: unknown;
  foreignUnskilledRate: unknown;
}

export function pickRateFromPriceModel(
  row: ProjectPriceModelValues | null | undefined,
  employeeType: EmployeeType | string | null | undefined,
  skillLevel: SkillLevel | string | null | undefined
): number | null {
  if (!row || !employeeType) return null;
  const typeVal = String(employeeType).trim().toUpperCase();
  const skilled = String(skillLevel ?? 'SKILLED').trim().toUpperCase() !== 'UNSKILLED';

  if (typeVal === 'SUPPLY') {
    return Number(skilled ? row.supplySkilledRate : row.supplyUnskilledRate) || 0;
  }
  if (typeVal === 'FOREIGN') {
    return Number(skilled ? row.foreignSkilledRate : row.foreignUnskilledRate) || 0;
  }
  // INTERNAL employees do NOT use the project price model; they use their own corporate/employee dailyRate.
  return null;
}

export async function resolveProjectTradeRate(
  projectId: string,
  tradeGroupId: string | null | undefined
): Promise<number | null> {
  if (!projectId || !tradeGroupId) return null;

  const tradeGroup = await prisma.mF_G_TradeGroup.findUnique({
    where: { id: tradeGroupId },
    select: { employeeType: true, skillLevel: true },
  });

  if (!tradeGroup) return null;

  if (isPriceModelEmployeeType(tradeGroup.employeeType)) {
    const priceModel = await prisma.mF_P_TradeRate.findUnique({
      where: { projectId },
    });
    if (!priceModel) return null;
    return pickRateFromPriceModel(priceModel, tradeGroup.employeeType, tradeGroup.skillLevel);
  }

  if (String(tradeGroup.employeeType).toUpperCase() === 'INTERNAL') {
    const internalRate = await prisma.mF_P_InternalTradeRate.findUnique({
      where: {
        projectId_tradeGroupId: {
          projectId,
          tradeGroupId,
        },
      },
    });
    if (!internalRate) return null;
    const val = Number(internalRate.dailyRate);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  return null;
}

/**
 * Resolve the site-level dailyRate for a corporate employee entering a project:
 * - Supply / Foreign workers use the destination project's Price Model rate (0 if not configured yet).
 * - Internal workers use the destination project's Internal Trade Group rate if configured,
 *   otherwise fall back to their corporate dailyRate (0 if not configured).
 */
export async function resolveSiteEmployeeDailyRate(
  projectId: string,
  corporateEmployee: {
    dailyRate?: unknown;
    tradeGroupId?: string | null;
    tradeGroup?: { employeeType?: EmployeeType | string | null } | null;
  }
): Promise<number> {
  if (isPriceModelEmployeeType(corporateEmployee.tradeGroup?.employeeType)) {
    const pmRate = await resolveProjectTradeRate(projectId, corporateEmployee.tradeGroupId);
    return pmRate ?? 0;
  }
  const internalPmRate = await resolveProjectTradeRate(projectId, corporateEmployee.tradeGroupId);
  if (internalPmRate !== null && internalPmRate > 0) {
    return internalPmRate;
  }
  const corpRate = Number(corporateEmployee.dailyRate ?? 0);
  return Number.isFinite(corpRate) && corpRate > 0 ? corpRate : 0;
}

export const PRICE_MODEL_NUMERIC_FIELDS = [
  'supplySkilledRate',
  'supplyUnskilledRate',
  'foreignSkilledRate',
  'foreignUnskilledRate',
] as const;

export interface InternalTradeRateInput {
  tradeGroupId: string;
  dailyRate: number;
}

export interface InternalTradeRateItem {
  tradeGroupId: string;
  code: string;
  name: string;
  skillLevel: string;
  dailyRate: number;
  workerCount: number;
  specialWorkerCount: number;
  updatedAt: Date | null;
}

export interface ValidatedPriceModelInput {
  supplySkilledRate: number;
  supplyUnskilledRate: number;
  foreignSkilledRate: number;
  foreignUnskilledRate: number;
  internalRates?: InternalTradeRateInput[];
}

export async function getProjectInternalTradeRatesList(
  projectId: string
): Promise<InternalTradeRateItem[]> {
  const [internalGroups, savedRates, projectEmployees] = await Promise.all([
    prisma.mF_G_TradeGroup.findMany({
      where: { employeeType: 'INTERNAL', status: 'active' },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, skillLevel: true },
    }),
    prisma.mF_P_InternalTradeRate.findMany({
      where: { projectId },
      select: { tradeGroupId: true, dailyRate: true, updatedAt: true },
    }),
    prisma.mF_P_Employee.findMany({
      where: { projectId, status: 'active' },
      select: {
        tradeGroupId: true,
        hasSpecialRate: true,
        corporateEmployee: { select: { tradeGroupId: true } },
      },
    }),
  ]);

  const savedMap = new Map(
    savedRates.map((r) => [r.tradeGroupId, { dailyRate: Number(r.dailyRate), updatedAt: r.updatedAt }])
  );
  const countsMap = new Map<string, { total: number; special: number }>();

  for (const emp of projectEmployees) {
    const tgId = emp.tradeGroupId || emp.corporateEmployee?.tradeGroupId;
    if (!tgId) continue;
    const entry = countsMap.get(tgId) || { total: 0, special: 0 };
    entry.total += 1;
    if (emp.hasSpecialRate) entry.special += 1;
    countsMap.set(tgId, entry);
  }

  return internalGroups.map((tg) => {
    const saved = savedMap.get(tg.id);
    const counts = countsMap.get(tg.id) || { total: 0, special: 0 };
    return {
      tradeGroupId: tg.id,
      code: tg.code,
      name: tg.name,
      skillLevel: String(tg.skillLevel),
      dailyRate: saved ? saved.dailyRate : 0,
      workerCount: counts.total,
      specialWorkerCount: counts.special,
      updatedAt: saved ? saved.updatedAt : null,
    };
  });
}

export async function validateProjectTradeRatesPayload(
  projectId: string,
  payload: unknown
): Promise<
  | { valid: true; data: ValidatedPriceModelInput }
  | { valid: false; status: number; error: string }
> {
  const project = await prisma.mF_P_Project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) {
    return { valid: false, status: 404, error: 'Project not found' };
  }

  const row = (payload && typeof payload === 'object' ? payload : null) as Record<string, unknown> | null;
  if (!row) {
    return { valid: false, status: 400, error: 'Price model payload must be an object' };
  }

  const parsed: Record<string, number> = {};
  for (const field of PRICE_MODEL_NUMERIC_FIELDS) {
    const raw = row[field];
    const num = raw === undefined || raw === null || raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      return {
        valid: false,
        status: 400,
        error: `${field} must be a valid non-negative number`,
      };
    }
    parsed[field] = Math.round(num * 100) / 100;
  }

  let internalRates: InternalTradeRateInput[] | undefined;
  if (row.internalRates !== undefined) {
    if (!Array.isArray(row.internalRates)) {
      return { valid: false, status: 400, error: 'internalRates must be an array' };
    }
    internalRates = [];
    for (const item of row.internalRates) {
      if (!item || typeof item !== 'object') {
        return { valid: false, status: 400, error: 'Each internalRates item must be an object' };
      }
      const rec = item as Record<string, unknown>;
      const tradeGroupId = typeof rec.tradeGroupId === 'string' ? rec.tradeGroupId.trim() : '';
      if (!tradeGroupId) {
        return { valid: false, status: 400, error: 'Each internalRates item requires a tradeGroupId' };
      }
      const rawRate = rec.dailyRate;
      const num = rawRate === undefined || rawRate === null || rawRate === '' ? 0 : Number(rawRate);
      if (!Number.isFinite(num) || num < 0) {
        return { valid: false, status: 400, error: 'Internal trade group dailyRate must be a valid non-negative number' };
      }
      internalRates.push({ tradeGroupId, dailyRate: Math.round(num * 100) / 100 });
    }
  }

  return {
    valid: true,
    data: {
      supplySkilledRate: parsed.supplySkilledRate,
      supplyUnskilledRate: parsed.supplyUnskilledRate,
      foreignSkilledRate: parsed.foreignSkilledRate,
      foreignUnskilledRate: parsed.foreignUnskilledRate,
      ...(internalRates !== undefined ? { internalRates } : {}),
    },
  };
}

export interface TimeEntrySyncOptions {
  applyToTimeEntries?: boolean;
  fromDate?: string;
  toDate?: string;
}

export function validateTimeEntrySyncOptions(
  body: any
):
  | { valid: true; options?: TimeEntrySyncOptions }
  | { valid: false; status: number; error: string } {
  const { applyToTimeEntries, fromDate, toDate } = body || {};
  if (!applyToTimeEntries) {
    return { valid: true, options: undefined };
  }

  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (
    typeof fromDate !== 'string' ||
    typeof toDate !== 'string' ||
    !dateRe.test(fromDate) ||
    !dateRe.test(toDate)
  ) {
    return {
      valid: false,
      status: 400,
      error: 'Valid fromDate and toDate (YYYY-MM-DD) are required when applying rates to time entries',
    };
  }
  if (fromDate > toDate) {
    return { valid: false, status: 400, error: 'fromDate must be on or before toDate' };
  }

  return { valid: true, options: { applyToTimeEntries: true, fromDate, toDate } };
}

/**
 * Upsert the project's 4-rate Price Model (Supply Skilled/Unskilled, Foreign Skilled/Unskilled)
 * and sync `dailyRate` on all existing Supply & Foreign `MF_P_Employee` records in the project.
 * Optionally updates `appliedDailyRate` on Supply & Foreign `MF_OP_TimeEntry` records within a date range.
 * Internal employees are never modified by the Price Model.
 */
export async function saveProjectTradeRatesAndSyncEmployees(
  projectId: string,
  input: ValidatedPriceModelInput,
  options?: TimeEntrySyncOptions
): Promise<{ savedCount: number; updatedEmployeesCount: number; updatedTimeEntriesCount: number }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.mF_P_TradeRate.upsert({
        where: { projectId },
        update: {
          supplySkilledRate: input.supplySkilledRate,
          supplyUnskilledRate: input.supplyUnskilledRate,
          foreignSkilledRate: input.foreignSkilledRate,
          foreignUnskilledRate: input.foreignUnskilledRate,
        },
        create: {
          projectId,
          supplySkilledRate: input.supplySkilledRate,
          supplyUnskilledRate: input.supplyUnskilledRate,
          foreignSkilledRate: input.foreignSkilledRate,
          foreignUnskilledRate: input.foreignUnskilledRate,
        },
      });

      const internalRateMap = new Map<string, number>();
      if (input.internalRates && input.internalRates.length > 0) {
        for (const item of input.internalRates) {
          internalRateMap.set(item.tradeGroupId, item.dailyRate);
          if (item.dailyRate > 0) {
            await tx.mF_P_InternalTradeRate.upsert({
              where: {
                projectId_tradeGroupId: {
                  projectId,
                  tradeGroupId: item.tradeGroupId,
                },
              },
              update: { dailyRate: item.dailyRate },
              create: {
                projectId,
                tradeGroupId: item.tradeGroupId,
                dailyRate: item.dailyRate,
              },
            });
          } else {
            await tx.mF_P_InternalTradeRate.deleteMany({
              where: { projectId, tradeGroupId: item.tradeGroupId },
            });
          }
        }
      }

      const projectEmployees = await tx.mF_P_Employee.findMany({
        where: { projectId, status: 'active' },
        select: {
          id: true,
          dailyRate: true,
          hasSpecialRate: true,
          tradeGroupId: true,
          tradeGroup: {
            select: {
              id: true,
              employeeType: true,
              skillLevel: true,
            },
          },
          corporateEmployee: {
            select: {
              tradeGroupId: true,
              tradeGroup: {
                select: {
                  id: true,
                  employeeType: true,
                  skillLevel: true,
                },
              },
            },
          },
        },
      });

      const idsByNewRate = new Map<number, string[]>();
      const idsByNewRateClearSpecial = new Map<number, string[]>();
      const allEligibleIdsByRate = new Map<number, string[]>();
      let updatedEmployeesCount = 0;

      for (const emp of projectEmployees) {
        const effectiveTg = emp.tradeGroup || emp.corporateEmployee?.tradeGroup;
        if (!effectiveTg) continue;

        let newRate: number | null = null;
        let isInternal = false;

        if (isPriceModelEmployeeType(effectiveTg.employeeType)) {
          newRate = pickRateFromPriceModel(input, effectiveTg.employeeType, effectiveTg.skillLevel);
        } else if (String(effectiveTg.employeeType).toUpperCase() === 'INTERNAL') {
          isInternal = true;
          const tgId = emp.tradeGroupId || emp.corporateEmployee?.tradeGroupId || effectiveTg.id;
          const configuredRate = internalRateMap.get(tgId);
          // Only sync Internal workers if a positive rate was configured for their Trade Group
          if (configuredRate !== undefined && configuredRate > 0) {
            newRate = configuredRate;
          }
        }

        if (newRate === null) continue;

        if (isInternal && emp.hasSpecialRate) {
          // Only override a special rate if the new Trade Group rate is strictly higher
          if (newRate <= Number(emp.dailyRate)) {
            continue;
          }
          const clearBucket = idsByNewRateClearSpecial.get(newRate);
          if (clearBucket) {
            clearBucket.push(emp.id);
          } else {
            idsByNewRateClearSpecial.set(newRate, [emp.id]);
          }
          updatedEmployeesCount++;
          const eligibleBucket = allEligibleIdsByRate.get(newRate);
          if (eligibleBucket) eligibleBucket.push(emp.id);
          else allEligibleIdsByRate.set(newRate, [emp.id]);
          continue;
        }

        const eligibleBucket = allEligibleIdsByRate.get(newRate);
        if (eligibleBucket) {
          eligibleBucket.push(emp.id);
        } else {
          allEligibleIdsByRate.set(newRate, [emp.id]);
        }

        if (Number(emp.dailyRate) === newRate) continue;

        const bucket = idsByNewRate.get(newRate);
        if (bucket) {
          bucket.push(emp.id);
        } else {
          idsByNewRate.set(newRate, [emp.id]);
        }
        updatedEmployeesCount++;
      }

      for (const [newRate, ids] of idsByNewRate.entries()) {
        await tx.mF_P_Employee.updateMany({
          where: { id: { in: ids } },
          data: { dailyRate: newRate },
        });
      }

      for (const [newRate, ids] of idsByNewRateClearSpecial.entries()) {
        await tx.mF_P_Employee.updateMany({
          where: { id: { in: ids } },
          data: { dailyRate: newRate, hasSpecialRate: false },
        });
      }

      let updatedTimeEntriesCount = 0;
      if (options?.applyToTimeEntries && options.fromDate && options.toDate) {
        const startDate = new Date(`${options.fromDate}T00:00:00.000Z`);
        const endDate = new Date(`${options.toDate}T23:59:59.999Z`);
        for (const [newRate, ids] of allEligibleIdsByRate.entries()) {
          const result = await tx.mF_OP_TimeEntry.updateMany({
            where: {
              projectId,
              employeeId: { in: ids },
              date: { gte: startDate, lte: endDate },
            },
            data: { appliedDailyRate: newRate },
          });
          updatedTimeEntriesCount += result.count;
        }
      }

      return { savedCount: 1, updatedEmployeesCount, updatedTimeEntriesCount };
    },
    { timeout: 15000 }
  );
}
