import prisma from '../config/prisma';
import { resolveSiteEmployeeDailyRate } from './tradeRateHelper';

const EFFECTIVE_TRANSFER_STATUSES = ['active', 'transferred', 'scheduled'] as const;

export interface TransferRecordSlice {
  corporateEmployeeId: string;
  fromProjectId: string | null;
  toProjectId: string;
  startDate: Date;
  endDate: Date | null;
  status: string;
  toProject?: { projectCode: string; projectName: string } | null;
}

/**
 * Normalize a Date or YYYY-MM-DD string to UTC midnight for consistent date-only comparisons.
 */
export function normalizeToUtcDate(input: Date | string): Date {
  if (typeof input === 'string') {
    const [y, m, d] = input.split('T')[0].split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }
  return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
}

/**
 * Strictly parses a YYYY-MM-DD date string into UTC midnight, rejecting malformed
 * strings or rolled-over calendar dates (e.g. 2026-02-31).
 */
export function parseIsoDateParam(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return null;
  }
  return parsed;
}

function formatIsoDate(d: Date): string {
  return d.toISOString().split('T')[0];
}

function coversDate(t: TransferRecordSlice, targetTime: number): boolean {
  const start = normalizeToUtcDate(t.startDate).getTime();
  const end = t.endDate ? normalizeToUtcDate(t.endDate).getTime() : null;
  return start <= targetTime && (end === null || targetTime < end);
}

/**
 * Determines whether a corporate employee is effective at `projectId` on `targetDate`
 * based on their resignation cutoff (`lastWorkingDate`), transfer ledger (`MF_G_EmployeeTransfer`),
 * and fallback site status when no transfer history exists.
 *
 * Provisional transfer rule: when the destination site holds `status = 'pending_transfer'`
 * AND has an active `pending_approval` inbound transfer request (`hasPendingInboundTransfer`),
 * we allow provisional attendance/submission on that site before release. Existing `active`
 * transfer records at the releasing site are NOT altered, and reconciliation happens when
 * the transfer is approved or rejected.
 */
export function isEmployeeEffectiveOnSiteForDate(
  projectId: string,
  targetDate: Date,
  siteStatus: string,
  corpTransfers: TransferRecordSlice[],
  lastWorkingDate?: Date | null,
  hasPendingInboundTransfer: boolean = false
): { effective: boolean; reason?: string } {
  const targetTime = normalizeToUtcDate(targetDate).getTime();

  // Resigned employees are strictly blocked AFTER their last working date
  if (siteStatus === 'resigned') {
    if (lastWorkingDate) {
      const lastDayTime = normalizeToUtcDate(lastWorkingDate).getTime();
      if (targetTime > lastDayTime) {
        return {
          effective: false,
          reason: `Employee resigned (last working date: ${formatIsoDate(lastWorkingDate)}).`,
        };
      }
      // On or before lastWorkingDate, allow historical/final-day entries
    } else {
      return {
        effective: false,
        reason: 'Employee has resigned from this site.',
      };
    }
  }

  // Destination site can record provisional attendance/submissions while the inbound
  // transfer request is still awaiting release approval; once approved with a future
  // date ('scheduled'), normal date-bound transfer checks take over below.
  if (siteStatus === 'pending_transfer') {
    if (hasPendingInboundTransfer) {
      return { effective: true };
    }
    return {
      effective: false,
      reason: 'Pending transfer request is no longer awaiting approval for this site.',
    };
  }

  if (corpTransfers.length === 0) {
    if (siteStatus === 'active' || siteStatus === 'pending_approval' || siteStatus === 'resigned') {
      return { effective: true };
    }
    return { effective: false, reason: `Employee status is '${siteStatus}' on this site.` };
  }

  // 1. Check if any transfer into this project covers targetDate
  const activeHere = corpTransfers.find((t) => t.toProjectId === projectId && coversDate(t, targetTime));
  if (activeHere) {
    return { effective: true };
  }

  // 2. Check if any transfer places the employee on another project on targetDate
  const activeElsewhere = corpTransfers.find((t) => t.toProjectId !== projectId && coversDate(t, targetTime));
  if (activeElsewhere) {
    const otherLabel = activeElsewhere.toProject?.projectCode || activeElsewhere.toProjectId;
    return {
      effective: false,
      reason: `Employee is assigned to project ${otherLabel} effective ${formatIsoDate(activeElsewhere.startDate)}.`,
    };
  }

  // 3. targetDate is before the earliest recorded transfer
  const sorted = [...corpTransfers].sort(
    (a, b) => normalizeToUtcDate(a.startDate).getTime() - normalizeToUtcDate(b.startDate).getTime()
  );
  const earliest = sorted[0];

  if (earliest.fromProjectId === projectId) {
    return { effective: true };
  }

  if (earliest.toProjectId === projectId) {
    return {
      effective: false,
      reason: `Transfer to this project is effective from ${formatIsoDate(earliest.startDate)}.`,
    };
  }

  return {
    effective: false,
    reason: `Employee is not effective on this project on ${formatIsoDate(targetDate)}.`,
  };
}

/**
 * Fetches active/transferred transfer records grouped by `corporateEmployeeId`.
 */
export async function getTransfersByCorporateIds(
  corpIds: string[],
  includeToProject: boolean = false
): Promise<Map<string, TransferRecordSlice[]>> {
  const transfersByCorp = new Map<string, TransferRecordSlice[]>();
  const uniqueCorpIds = Array.from(new Set(corpIds.filter(Boolean)));
  if (uniqueCorpIds.length === 0) return transfersByCorp;

  const transfers = await prisma.mF_G_EmployeeTransfer.findMany({
    where: {
      corporateEmployeeId: { in: uniqueCorpIds },
      status: { in: [...EFFECTIVE_TRANSFER_STATUSES] },
    },
    select: {
      corporateEmployeeId: true,
      fromProjectId: true,
      toProjectId: true,
      startDate: true,
      endDate: true,
      status: true,
      ...(includeToProject
        ? { toProject: { select: { projectCode: true, projectName: true } } }
        : {}),
    },
    orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
  });

  for (const t of transfers) {
    const list = transfersByCorp.get(t.corporateEmployeeId) || [];
    list.push(t);
    transfersByCorp.set(t.corporateEmployeeId, list);
  }

  return transfersByCorp;
}

/**
 * Returns `corporateEmployeeId`s that currently have an open `pending_approval`
 * transfer request targeting `projectId`.
 */
export async function getPendingInboundTransferCorpIds(
  projectId: string,
  corpIds: string[]
): Promise<Set<string>> {
  const uniqueCorpIds = Array.from(new Set(corpIds.filter(Boolean)));
  if (uniqueCorpIds.length === 0) return new Set();

  const pending = await prisma.mF_G_EmployeeTransfer.findMany({
    where: {
      toProjectId: projectId,
      corporateEmployeeId: { in: uniqueCorpIds },
      status: 'pending_approval',
    },
    select: { corporateEmployeeId: true },
  });

  return new Set(pending.map((p) => p.corporateEmployeeId));
}

/**
 * Returns the set of `corporateEmployeeId`s (among the site's `MF_P_Employee` records)
 * that are effective on `projectId` on `targetDate`.
 */
export async function getEffectiveCorporateEmployeeIdsForSite(
  projectId: string,
  targetDate: Date
): Promise<Set<string>> {
  const siteEmployees = await prisma.mF_P_Employee.findMany({
    where: { projectId },
    select: { corporateEmployeeId: true, status: true, lastWorkingDate: true },
  });

  if (siteEmployees.length === 0) return new Set();

  const corpIds = siteEmployees.map((e) => e.corporateEmployeeId);
  const pendingTransferCorpIds = siteEmployees
    .filter((e) => e.status === 'pending_transfer')
    .map((e) => e.corporateEmployeeId);

  const [transfersByCorp, pendingInboundSet] = await Promise.all([
    getTransfersByCorporateIds(corpIds),
    getPendingInboundTransferCorpIds(projectId, pendingTransferCorpIds),
  ]);

  const effectiveSet = new Set<string>();
  for (const emp of siteEmployees) {
    const corpTransfers = transfersByCorp.get(emp.corporateEmployeeId) || [];
    const { effective } = isEmployeeEffectiveOnSiteForDate(
      projectId,
      targetDate,
      emp.status,
      corpTransfers,
      emp.lastWorkingDate,
      pendingInboundSet.has(emp.corporateEmployeeId)
    );
    if (effective) {
      effectiveSet.add(emp.corporateEmployeeId);
    }
  }

  return effectiveSet;
}

export interface InvalidEffectiveEmployee {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  reason: string;
}

/**
 * Validates that every `MF_P_Employee.id` in `siteEmployeeIds` belongs to `projectId`
 * and is effective on `targetDate`.
 */
export async function validateEmployeesEffectiveOnSite(
  projectId: string,
  siteEmployeeIds: string[],
  targetDate: Date
): Promise<{ valid: boolean; invalidEmployees: InvalidEffectiveEmployee[] }> {
  const uniqueIds = Array.from(new Set(siteEmployeeIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { valid: true, invalidEmployees: [] };
  }

  const siteEmployees = await prisma.mF_P_Employee.findMany({
    where: { id: { in: uniqueIds }, projectId },
    select: {
      id: true,
      corporateEmployeeId: true,
      status: true,
      lastWorkingDate: true,
      corporateEmployee: {
        select: { employeeCode: true, fullName: true },
      },
    },
  });

  const foundMap = new Map(siteEmployees.map((e) => [e.id, e]));
  const corpIds = siteEmployees.map((e) => e.corporateEmployeeId);
  const pendingTransferCorpIds = siteEmployees
    .filter((e) => e.status === 'pending_transfer')
    .map((e) => e.corporateEmployeeId);

  const [transfersByCorp, pendingInboundSet] = await Promise.all([
    getTransfersByCorporateIds(corpIds, true),
    getPendingInboundTransferCorpIds(projectId, pendingTransferCorpIds),
  ]);

  const invalidEmployees: InvalidEffectiveEmployee[] = [];
  for (const empId of uniqueIds) {
    const emp = foundMap.get(empId);
    if (!emp) {
      invalidEmployees.push({
        employeeId: empId,
        employeeCode: empId,
        fullName: 'Unknown Employee',
        reason: 'Employee does not belong to this project.',
      });
      continue;
    }

    const corpTransfers = transfersByCorp.get(emp.corporateEmployeeId) || [];
    const check = isEmployeeEffectiveOnSiteForDate(
      projectId,
      targetDate,
      emp.status,
      corpTransfers,
      emp.lastWorkingDate,
      pendingInboundSet.has(emp.corporateEmployeeId)
    );
    if (!check.effective) {
      invalidEmployees.push({
        employeeId: emp.id,
        employeeCode: emp.corporateEmployee.employeeCode,
        fullName: emp.corporateEmployee.fullName,
        reason: check.reason || 'Employee is not effective on this site for the selected date.',
      });
    }
  }

  return { valid: invalidEmployees.length === 0, invalidEmployees };
}

/**
 * Reconciles provisional attendance entries recorded at the destination site (`toProjectId`)
 * once a transfer is approved (including future-scheduled approvals):
 * - Entries dated strictly BEFORE `effectiveReleaseDate` are marked `conflict` so they stay
 *   excluded from payroll/reports while preserved for audit review.
 * - Entries on or AFTER `effectiveReleaseDate` remain untouched and automatically lose the
 *   `pending_transfer` flag once `MF_P_Employee.status` becomes `active`.
 */
export async function reconcileProvisionalEntriesOnTransferApproved(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  toProjectId: string,
  corporateEmployeeId: string,
  effectiveReleaseDate: Date
): Promise<{ conflictCount: number }> {
  const siteEmp = await tx.mF_P_Employee.findUnique({
    where: {
      projectId_corporateEmployeeId: {
        projectId: toProjectId,
        corporateEmployeeId,
      },
    },
    select: { id: true },
  });
  if (!siteEmp) return { conflictCount: 0 };

  const releaseIso = formatIsoDate(effectiveReleaseDate);
  const conflictingEntries = await tx.mF_OP_TimeEntry.findMany({
    where: {
      projectId: toProjectId,
      employeeId: siteEmp.id,
      date: { lt: effectiveReleaseDate },
      status: { in: ['draft', 'submitted'] },
    },
    select: { id: true, remarks: true },
  });

  if (conflictingEntries.length === 0) return { conflictCount: 0 };

  const note = `[CONFLICT: Recorded before approved transfer release date ${releaseIso}]`;
  await Promise.all(
    conflictingEntries.map((entry) =>
      tx.mF_OP_TimeEntry.update({
        where: { id: entry.id },
        data: {
          status: 'conflict',
          remarks: entry.remarks ? `${entry.remarks} | ${note}` : note,
        },
      })
    )
  );

  return { conflictCount: conflictingEntries.length };
}

/**
 * Reconciles provisional site records and attendance entries at `toProjectId` when a
 * pending transfer request is rejected or cancelled:
 * - Transitions `MF_P_Employee.status` from `pending_transfer` to `inactive` (only if no
 *   other open `pending_approval`/`scheduled` inbound transfer exists for this employee).
 * - Marks post-cutoff `draft`/`submitted` time entries as `voided` so they are excluded
 *   from payroll/reports while preserved for audit history.
 */
export async function reconcileProvisionalEntriesOnTransferRejected(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  toProjectId: string,
  corporateEmployeeId: string,
  decisionLabel: 'rejected' | 'cancelled'
): Promise<{ voidedCount: number }> {
  const siteEmp = await tx.mF_P_Employee.findUnique({
    where: {
      projectId_corporateEmployeeId: {
        projectId: toProjectId,
        corporateEmployeeId,
      },
    },
    select: { id: true, status: true },
  });
  if (!siteEmp || siteEmp.status !== 'pending_transfer') {
    return { voidedCount: 0 };
  }

  const remainingOpenTransfer = await tx.mF_G_EmployeeTransfer.findFirst({
    where: {
      toProjectId,
      corporateEmployeeId,
      status: { in: ['pending_approval', 'scheduled'] },
    },
    select: { id: true },
  });
  if (remainingOpenTransfer) {
    return { voidedCount: 0 };
  }

  await tx.mF_P_Employee.update({
    where: { id: siteEmp.id },
    data: { status: 'inactive' },
  });

  // Guard against voiding ancient draft entries from a previous completed stint at this same site.
  const latestPriorInbound = await tx.mF_G_EmployeeTransfer.findFirst({
    where: {
      toProjectId,
      corporateEmployeeId,
      status: { in: ['transferred', 'released'] },
      endDate: { not: null },
    },
    orderBy: { endDate: 'desc' },
    select: { endDate: true },
  });

  const entriesToVoid = await tx.mF_OP_TimeEntry.findMany({
    where: {
      projectId: toProjectId,
      employeeId: siteEmp.id,
      status: { in: ['draft', 'submitted'] },
      ...(latestPriorInbound?.endDate ? { date: { gte: latestPriorInbound.endDate } } : {}),
    },
    select: { id: true, remarks: true },
  });

  if (entriesToVoid.length === 0) return { voidedCount: 0 };

  const note = `[VOIDED: Transfer request ${decisionLabel}]`;
  await Promise.all(
    entriesToVoid.map((entry) =>
      tx.mF_OP_TimeEntry.update({
        where: { id: entry.id },
        data: {
          status: 'voided',
          remarks: entry.remarks ? `${entry.remarks} | ${note}` : note,
        },
      })
    )
  );

  return { voidedCount: entriesToVoid.length };
}

/**
 * Returns today's calendar date in Sri Lanka (Asia/Colombo) normalized to UTC midnight
 * so date-only `@db.Date` comparisons flip right at 00:00 IST instead of 05:30 IST.
 */
export function getColomboTodayUtc(): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  return new Date(Date.UTC(y, m - 1, d));
}

const SCHEDULED_SYNC_COOLDOWN_MS = 60 * 1000;
let lastScheduledSyncAt = 0;
let lastScheduledSyncDay = 0;
let inFlightScheduledSync: Promise<number> | null = null;

/**
 * Promotes any approved future-dated ('scheduled') transfers whose startDate <= today (Asia/Colombo)
 * into 'active', closing prior transfers and syncing site employee active/inactive statuses.
 * Throttled with a 60s cooldown + single-flight guard so high-traffic endpoints (e.g. GET /api/employees)
 * do not hit the database on every request; resets automatically when the Colombo date rolls over midnight.
 */
export async function syncDueScheduledTransfers(): Promise<number> {
  const todayColombo = getColomboTodayUtc();
  const todayKey = todayColombo.getTime();
  const nowMs = Date.now();

  if (
    lastScheduledSyncDay === todayKey &&
    nowMs - lastScheduledSyncAt < SCHEDULED_SYNC_COOLDOWN_MS
  ) {
    return 0;
  }

  if (inFlightScheduledSync) {
    return inFlightScheduledSync;
  }

  inFlightScheduledSync = (async () => {
    try {
      const dueTransfers = await prisma.mF_G_EmployeeTransfer.findMany({
        where: {
          status: 'scheduled',
          startDate: { lte: todayColombo },
        },
        include: {
          corporateEmployee: {
            select: {
              id: true,
              fullName: true,
              tradeGroupId: true,
              tradeGroup: { select: { employeeType: true, skillLevel: true } },
              corporateBusinessPartnerId: true,
              isOperator: true,
            },
          },
        },
        orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
      });

      if (dueTransfers.length === 0) {
        lastScheduledSyncDay = todayKey;
        lastScheduledSyncAt = Date.now();
        return 0;
      }

      let promotedCount = 0;
      for (const t of dueTransfers) {
        try {
          // Pre-resolve daily rate outside the interactive tx to avoid extra round-trips inside the lock.
          const targetSiteDailyRate = await resolveSiteEmployeeDailyRate(t.toProjectId, {
            tradeGroupId: t.corporateEmployee.tradeGroupId,
            tradeGroup: t.corporateEmployee.tradeGroup,
          });

          await prisma.$transaction(
            async (tx) => {
              await tx.mF_G_EmployeeTransfer.updateMany({
                where: {
                  corporateEmployeeId: t.corporateEmployeeId,
                  status: 'active',
                  id: { not: t.id },
                  endDate: null,
                },
                data: {
                  status: 'transferred',
                  endDate: t.startDate,
                },
              });

              await tx.mF_G_EmployeeTransfer.update({
                where: { id: t.id },
                data: { status: 'active' },
              });

              if (t.fromProjectId) {
                await tx.mF_P_Employee.updateMany({
                  where: {
                    corporateEmployeeId: t.corporateEmployeeId,
                    projectId: t.fromProjectId,
                    status: { not: 'resigned' },
                  },
                  data: { status: 'inactive' },
                });
              }

              await tx.mF_P_Employee.upsert({
                where: {
                  projectId_corporateEmployeeId: {
                    projectId: t.toProjectId,
                    corporateEmployeeId: t.corporateEmployeeId,
                  },
                },
                update: {
                  status: 'active',
                  dailyRate: targetSiteDailyRate,
                  tradeGroupId: t.corporateEmployee.tradeGroupId,
                  businessPartnerId: t.corporateEmployee.corporateBusinessPartnerId,
                  isOperator: t.corporateEmployee.isOperator,
                  hasSpecialRate: false,
                },
                create: {
                  projectId: t.toProjectId,
                  corporateEmployeeId: t.corporateEmployeeId,
                  callingName: t.corporateEmployee.fullName.split(' ')[0] || t.corporateEmployee.fullName,
                  status: 'active',
                  dailyRate: targetSiteDailyRate,
                  hasSpecialRate: false,
                  tradeGroupId: t.corporateEmployee.tradeGroupId,
                  businessPartnerId: t.corporateEmployee.corporateBusinessPartnerId,
                  isOperator: t.corporateEmployee.isOperator,
                },
              });

              await tx.mF_G_Employee.update({
                where: { id: t.corporateEmployeeId },
                data: { currentProjectId: t.toProjectId },
              });

              await reconcileProvisionalEntriesOnTransferApproved(
                tx,
                t.toProjectId,
                t.corporateEmployeeId,
                t.startDate
              );
            },
            { maxWait: 10000, timeout: 20000 }
          );
          promotedCount++;
        } catch (err) {
          console.error(`[TRANSFER SYNC] Failed to promote scheduled transfer ${t.id}:`, err);
        }
      }

      lastScheduledSyncDay = todayKey;
      lastScheduledSyncAt = Date.now();
      return promotedCount;
    } finally {
      inFlightScheduledSync = null;
    }
  })();

  return inFlightScheduledSync;
}
