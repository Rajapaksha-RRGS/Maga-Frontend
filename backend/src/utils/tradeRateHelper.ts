import { EmployeeType, SkillLevel } from '@prisma/client';
import prisma from '../config/prisma';
import { warn } from 'console';
import {
  isExternalEmployeeType,
  isExternalWorkerType,
  isTransferableEmployeeType,
  isPriceModelEmployeeType,
  pickRateFromPriceModel,
  ProjectPriceModelValues,
} from './externalTradeRateHelper';
import {
  InternalTradeRateInput,
  InternalTradeRateItem,
  getProjectInternalTradeRatesList,
} from './internalTradeRateHelper';

export {
  isExternalEmployeeType,
  isExternalWorkerType,
  isTransferableEmployeeType,
  isPriceModelEmployeeType,
  pickRateFromPriceModel,
  ProjectPriceModelValues,
  InternalTradeRateInput,
  InternalTradeRateItem,
  getProjectInternalTradeRatesList,
};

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



export function isExternalBusinessPartner(
  bp?: { name?: string | null; type?: string | null } | null
): boolean {
  if (!bp) return false;
  const typeVal = String(bp.type ?? '').trim().toLowerCase();
  if (typeVal === 'internal' || typeVal === 'direct') return false;
  if (typeVal === 'subcontractor' || typeVal === 'external' || typeVal === 'supply') return true;
  const nameVal = String(bp.name ?? '').trim().toLowerCase();
  if (!nameVal) return false;
  if (
    nameVal.includes('direct') ||
    nameVal.includes('maga') ||
    nameVal.includes('mäga') ||
    nameVal === 'internal' ||
    nameVal === 'none' ||
    nameVal === '-'
  ) {
    return false;
  }
  return true;
}

export function isEmployeeExternal(emp: any): boolean {
  if (!emp) return false;
  const effectiveType =
    emp.tradeGroup?.employeeType ??
    emp.corporateEmployee?.tradeGroup?.employeeType ??
    emp.employeeType ??
    emp.corporateEmployee?.employeeType;

  if (emp.businessPartner) {
    if (isExternalBusinessPartner(emp.businessPartner)) return true;
  } else if (emp.businessPartnerId && String(effectiveType ?? '').toUpperCase() !== 'INTERNAL') {
    return true;
  }

  const corpBp = emp.corporateEmployee?.corporateBusinessPartner;
  if (corpBp) {
    if (isExternalBusinessPartner(corpBp)) return true;
  } else if (emp.corporateEmployee?.corporateBusinessPartnerId && String(effectiveType ?? '').toUpperCase() !== 'INTERNAL') {
    return true;
  }

  return isExternalEmployeeType(effectiveType);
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
 * - Internal workers use the destination project's Internal Trade Group rate (0 if not configured yet).
 * - Never falls back to the corporate employee's legacy `dailyRate`.
 */
export async function resolveSiteEmployeeDailyRate(
  projectId: string,
  corporateEmployee: {
    dailyRate?: unknown;
    tradeGroupId?: string | null;
    tradeGroup?: { employeeType?: EmployeeType | string | null } | null;
  }
): Promise<number> {
  const tradeRate = await resolveProjectTradeRate(projectId, corporateEmployee.tradeGroupId);
  return tradeRate !== null && Number.isFinite(tradeRate) && tradeRate > 0 ? tradeRate : 0;
}

export interface InitialSiteRateInput {
  employeeType: EmployeeType | string | null | undefined;
  projectTradeRate: number | null;
  manualRate?: number | null;
  corporateRate?: number | null;
  existingSiteRate?: number | null;
  existingHasSpecialRate?: boolean;
}

/**
 * Compute the site-level `dailyRate` and `hasSpecialRate` flag when provisioning
 * or re-importing an employee onto a project:
 * - Supply / Foreign workers always follow the project's Price Model (`0` if unconfigured, `hasSpecialRate: false`).
 * - Internal workers with an explicit positive manual rate (> 0) mark `hasSpecialRate`
 *   only when no matching project Internal Trade Group rate exists or when it differs from it.
 * - Internal workers without a positive manual rate inherit the project's Internal Trade Group
 *   rate (`0` if unconfigured — NEVER falls back to legacy corporate `dailyRate`) with `hasSpecialRate: false`,
 *   unless they already have a valid site Special Rate (> 0).
 */
export function computeInitialSiteRate(input: InitialSiteRateInput): {
  dailyRate: number;
  hasSpecialRate: boolean;
} {
  const usesPriceModel = isPriceModelEmployeeType(input.employeeType);
  const toPositive = (val: unknown): number | null => {
    if (val === undefined || val === null || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) && num > 0 ? num : null;
  };

  const projRate = toPositive(input.projectTradeRate);
  const manual = toPositive(input.manualRate);
  const existingSite = toPositive(input.existingSiteRate);

  if (usesPriceModel) {
    return {
      dailyRate: projRate ?? 0,
      hasSpecialRate: false,
    };
  }

  if (manual !== null) {
    return {
      dailyRate: manual,
      hasSpecialRate: projRate === null ? true : manual !== projRate,
    };
  }

  if (projRate !== null) {
    if (input.existingHasSpecialRate && existingSite !== null && existingSite >= projRate) {
      return { dailyRate: existingSite, hasSpecialRate: true };
    }
    return { dailyRate: projRate, hasSpecialRate: false };
  }

  if (input.existingHasSpecialRate && existingSite !== null) {
    return { dailyRate: existingSite, hasSpecialRate: true };
  }

  return {
    dailyRate: 0,
    hasSpecialRate: false,
  };
}

export const PRICE_MODEL_NUMERIC_FIELDS = [
  'supplySkilledRate',
  'supplyUnskilledRate',
  'foreignSkilledRate',
  'foreignUnskilledRate',
] as const;



export interface ValidatedPriceModelInput {
  supplySkilledRate: number;
  supplyUnskilledRate: number;
  foreignSkilledRate: number;
  foreignUnskilledRate: number;
  internalRates?: InternalTradeRateInput[];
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

      
    


  
