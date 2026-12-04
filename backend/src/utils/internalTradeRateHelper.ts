import prisma from '../config/prisma';
import type { TimeEntrySyncOptions } from './tradeRateHelper';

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

export async function validateInternalTradeRatesPayload(
  projectId: string,
  payload: unknown
): Promise<
  | { valid: true; internalRates: InternalTradeRateInput[] }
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
  if (!row || !Array.isArray(row.internalRates)) {
    return { valid: false, status: 400, error: 'internalRates must be an array' };
  }

  const internalRates: InternalTradeRateInput[] = [];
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
      return {
        valid: false,
        status: 400,
        error: 'Internal trade group dailyRate must be a valid non-negative number',
      };
    }
    internalRates.push({ tradeGroupId, dailyRate: Math.round(num * 100) / 100 });
  }

  return { valid: true, internalRates };
}

/**
 * Upsert/delete `MF_P_InternalTradeRate` records for a project and sync `dailyRate`
 * on active INTERNAL `MF_P_Employee` records (respecting `hasSpecialRate`).
 * Optionally updates `appliedDailyRate` on `MF_OP_TimeEntry` within a date range.
 */
export async function saveInternalTradeRatesAndSyncEmployees(
  projectId: string,
  internalRates: InternalTradeRateInput[],
  options?: TimeEntrySyncOptions
): Promise<{ savedCount: number; updatedEmployeesCount: number; updatedTimeEntriesCount: number }> {
  return prisma.$transaction(
    async (tx) => {
      const internalRateMap = new Map<string, number>();

      for (const item of internalRates) {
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
            },
          },
          corporateEmployee: {
            select: {
              tradeGroupId: true,
              tradeGroup: {
                select: {
                  id: true,
                  employeeType: true,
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
        if (!effectiveTg || String(effectiveTg.employeeType).toUpperCase() !== 'INTERNAL') {
          continue;
        }

        const tgId = emp.tradeGroupId || emp.corporateEmployee?.tradeGroupId || effectiveTg.id;
        const newRate = internalRateMap.get(tgId);
        if (newRate === undefined || newRate <= 0) continue;

        if (emp.hasSpecialRate) {
          if (newRate <= Number(emp.dailyRate)) {
            continue;
          }
          const clearBucket = idsByNewRateClearSpecial.get(newRate);
          if (clearBucket) clearBucket.push(emp.id);
          else idsByNewRateClearSpecial.set(newRate, [emp.id]);
          updatedEmployeesCount++;

          const eligibleBucket = allEligibleIdsByRate.get(newRate);
          if (eligibleBucket) eligibleBucket.push(emp.id);
          else allEligibleIdsByRate.set(newRate, [emp.id]);
          continue;
        }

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

      return {
        savedCount: internalRates.length,
        updatedEmployeesCount,
        updatedTimeEntriesCount,
      };
    },
    { timeout: 15000 }
  );
}
