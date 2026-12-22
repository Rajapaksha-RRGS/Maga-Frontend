import { EmployeeType, SkillLevel } from '@prisma/client';
import prisma from '../config/prisma';
import type { TimeEntrySyncOptions } from './tradeRateHelper';

export interface ProjectPriceModelValues {
  supplySkilledRate?: unknown;
  supplyUnskilledRate?: unknown;
  foreignSkilledRate?: unknown;
  foreignUnskilledRate?: unknown;
}

export interface ExternalPriceModelInput {
  supplySkilledRate: number;
  supplyUnskilledRate: number;
  foreignSkilledRate: number;
  foreignUnskilledRate: number;
}

const PRICE_MODEL_NUMERIC_FIELDS = [
  'supplySkilledRate',
  'supplyUnskilledRate',
  'foreignSkilledRate',
  'foreignUnskilledRate',
] as const;

export function isExternalEmployeeType(type?: EmployeeType | string | null): boolean {
  return String(type ?? '').trim().toUpperCase() === 'SUPPLY';
}

/**
 * Only INTERNAL employees are transferable between sites.
 * Both SUPPLY and FOREIGN workers are external (X) and cannot be transferred.
 */
export function isTransferableEmployeeType(type?: EmployeeType | string | null): boolean {
  const val = String(type ?? '').trim().toUpperCase();
  return val === 'INTERNAL' || val === '';
}

export function isExternalWorkerType(type?: EmployeeType | string | null): boolean {
  return !isTransferableEmployeeType(type);
}

export function isPriceModelEmployeeType(type?: EmployeeType | string | null): boolean {
  const val = String(type ?? '').trim().toUpperCase();
  return val === 'FOREIGN' || isExternalEmployeeType(val);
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
    return Number(skilled ? row.supplySkilledRate : row.supplyUnskilledRate);
  }
  if (typeVal === 'FOREIGN') {
    return Number(skilled ? row.foreignSkilledRate : row.foreignUnskilledRate);
  }
  // INTERNAL employees do NOT use the project price model; they use their own corporate/employee dailyRate.
  return null;
}

export async function validateExternalTradeRatesPayload(
  projectId: string,
  payload: unknown
): Promise<
  | { valid: true; data: ExternalPriceModelInput }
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

  return {
    valid: true,
    data: {
      supplySkilledRate: parsed.supplySkilledRate,
      supplyUnskilledRate: parsed.supplyUnskilledRate,
      foreignSkilledRate: parsed.foreignSkilledRate,
      foreignUnskilledRate: parsed.foreignUnskilledRate,
    },
  };
}

/**
 * Upsert the project's 4-rate Price Model (Supply Skilled/Unskilled, Foreign Skilled/Unskilled)
 * and sync `dailyRate` on active Supply & Foreign `MF_P_Employee` records.
 * Optionally updates `appliedDailyRate` on Supply & Foreign `MF_OP_TimeEntry` records within a date range.
 * Internal employees and `MF_P_InternalTradeRate` are never modified.
 */
export async function saveExternalTradeRatesAndSyncEmployees(
  projectId: string,
  input: ExternalPriceModelInput,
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

      const projectEmployees = await tx.mF_P_Employee.findMany({
        where: { projectId, status: 'active' },
        select: {
          id: true,
          dailyRate: true,
          tradeGroup: {
            select: {
              id: true,
              employeeType: true,
              skillLevel: true,
            },
          },
          corporateEmployee: {
            select: {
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
      const allEligibleIdsByRate = new Map<number, string[]>();
      let updatedEmployeesCount = 0;

      for (const emp of projectEmployees) {
        const effectiveTg = emp.tradeGroup || emp.corporateEmployee?.tradeGroup;
        if (!effectiveTg || !isPriceModelEmployeeType(effectiveTg.employeeType)) continue;

        const newRate = pickRateFromPriceModel(
          input,
          effectiveTg.employeeType,
          effectiveTg.skillLevel
        );
        if (newRate === null) continue;

        const eligibleBucket = allEligibleIdsByRate.get(newRate);
        if (eligibleBucket) eligibleBucket.push(emp.id);
        else allEligibleIdsByRate.set(newRate, [emp.id]);

        if (Number(emp.dailyRate) === newRate) continue;

        const bucket = idsByNewRate.get(newRate);
        if (bucket) bucket.push(emp.id);
        else idsByNewRate.set(newRate, [emp.id]);
        updatedEmployeesCount++;
      }

      for (const [newRate, ids] of idsByNewRate.entries()) {
        await tx.mF_P_Employee.updateMany({
          where: { id: { in: ids } },
          data: { dailyRate: newRate },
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
