import prisma from '../config/prisma';

const EFFECTIVE_TRANSFER_STATUSES = ['active', 'transferred'] as const;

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
 * based on their transfer ledger (`MF_G_EmployeeTransfer` with status 'active' | 'transferred')
 * and fallback site status when no transfer history exists.
 */
export function isEmployeeEffectiveOnSiteForDate(
  projectId: string,
  targetDate: Date,
  siteStatus: string,
  corpTransfers: TransferRecordSlice[]
): { effective: boolean; reason?: string } {
  const targetTime = normalizeToUtcDate(targetDate).getTime();

  if (corpTransfers.length === 0) {
    if (siteStatus === 'active' || siteStatus === 'pending_approval') {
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
 * Returns the set of `corporateEmployeeId`s (among the site's `MF_P_Employee` records)
 * that are effective on `projectId` on `targetDate`.
 */
export async function getEffectiveCorporateEmployeeIdsForSite(
  projectId: string,
  targetDate: Date
): Promise<Set<string>> {
  const siteEmployees = await prisma.mF_P_Employee.findMany({
    where: { projectId },
    select: { corporateEmployeeId: true, status: true },
  });

  if (siteEmployees.length === 0) return new Set();

  const corpIds = siteEmployees.map((e) => e.corporateEmployeeId);
  const transfers = await prisma.mF_G_EmployeeTransfer.findMany({
    where: {
      corporateEmployeeId: { in: corpIds },
      status: { in: [...EFFECTIVE_TRANSFER_STATUSES] },
    },
    select: {
      corporateEmployeeId: true,
      fromProjectId: true,
      toProjectId: true,
      startDate: true,
      endDate: true,
      status: true,
    },
    orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
  });

  const transfersByCorp = new Map<string, TransferRecordSlice[]>();
  for (const t of transfers) {
    const list = transfersByCorp.get(t.corporateEmployeeId) || [];
    list.push(t);
    transfersByCorp.set(t.corporateEmployeeId, list);
  }

  const effectiveSet = new Set<string>();
  for (const emp of siteEmployees) {
    const corpTransfers = transfersByCorp.get(emp.corporateEmployeeId) || [];
    const { effective } = isEmployeeEffectiveOnSiteForDate(
      projectId,
      targetDate,
      emp.status,
      corpTransfers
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
      corporateEmployee: {
        select: { employeeCode: true, fullName: true },
      },
    },
  });

  const foundMap = new Map(siteEmployees.map((e) => [e.id, e]));
  const corpIds = siteEmployees.map((e) => e.corporateEmployeeId);

  const transfers =
    corpIds.length > 0
      ? await prisma.mF_G_EmployeeTransfer.findMany({
          where: {
            corporateEmployeeId: { in: corpIds },
            status: { in: [...EFFECTIVE_TRANSFER_STATUSES] },
          },
          select: {
            corporateEmployeeId: true,
            fromProjectId: true,
            toProjectId: true,
            startDate: true,
            endDate: true,
            status: true,
            toProject: { select: { projectCode: true, projectName: true } },
          },
          orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
        })
      : [];

  const transfersByCorp = new Map<string, TransferRecordSlice[]>();
  for (const t of transfers) {
    const list = transfersByCorp.get(t.corporateEmployeeId) || [];
    list.push(t);
    transfersByCorp.set(t.corporateEmployeeId, list);
  }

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
      corpTransfers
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
