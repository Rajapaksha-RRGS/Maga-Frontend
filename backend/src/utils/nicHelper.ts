import { EmployeeType } from '@prisma/client';
import prisma from '../config/prisma';
import { isExternalWorkerType } from './tradeRateHelper';

export function normalizeNic(raw: unknown): string {
  return String(raw ?? '').replace(/\s+/g, '').toUpperCase();
}

export function isValidSriLankanNic(nic: string): boolean {
  return /^(?:\d{9}[VX]|\d{12})$/.test(nic);
}

/**
 * Validates either a Sri Lankan NIC (9 digits + V/X or 12 digits)
 * or an alphanumeric Passport / Foreign ID (5-20 chars) for foreign workers.
 */
export function isValidNicOrPassport(nic: string, allowPassport: boolean = false): boolean {
  if (!nic) return false;
  if (isValidSriLankanNic(nic)) return true;
  if (allowPassport) {
    return /^[A-Z0-9-]{5,20}$/.test(nic);
  }
  return false;
}

export interface ExistingNicOwner {
  id: string;
  employeeCode: string;
  fullName: string;
  nicNo: string;
  status: string;
  tradeGroup?: { employeeType: EmployeeType } | null;
  currentProject?: { id: string; projectCode: string; projectName: string } | null;
  currentProjectId?: string | null;
  projectEmployees: Array<{
    id?: string;
    projectId: string;
    status: string;
    project?: { id: string; projectCode: string; projectName: string } | null;
  }>;
}

const existingNicOwnerSelect = {
  id: true,
  employeeCode: true,
  fullName: true,
  nicNo: true,
  status: true,
  currentProjectId: true,
  tradeGroup: { select: { employeeType: true } },
  currentProject: { select: { id: true, projectCode: true, projectName: true } },
  projectEmployees: {
    select: {
      id: true,
      projectId: true,
      status: true,
      project: { select: { id: true, projectCode: true, projectName: true } },
    },
  },
} as const;

export async function findEmployeeByNic(
  nic: string,
  excludeEmployeeId?: string
): Promise<ExistingNicOwner | null> {
  const cleanNic = normalizeNic(nic);
  if (!cleanNic) return null;

  return prisma.mF_G_Employee.findFirst({
    where: {
      nicNo: { equals: cleanNic, mode: 'insensitive' },
      ...(excludeEmployeeId ? { id: { not: excludeEmployeeId } } : {}),
    },
    select: existingNicOwnerSelect,
  });
}

export async function findAllEmployeesByNic(
  nic: string,
  excludeEmployeeId?: string,
  db: any = prisma
): Promise<ExistingNicOwner[]> {
  const cleanNic = normalizeNic(nic);
  if (!cleanNic) return [];

  return db.mF_G_Employee.findMany({
    where: {
      nicNo: { equals: cleanNic, mode: 'insensitive' },
      ...(excludeEmployeeId ? { id: { not: excludeEmployeeId } } : {}),
    },
    select: existingNicOwnerSelect,
  });
}

/**
 * Checks whether an existing employee with the same NIC conflicts under MAGA's rules:
 * - Resigned employees are ignored (NIC stays pure — no trailing '0' mutation needed).
 * - INTERNAL employees: globally unique NIC among non-resigned records (same code transfers between sites).
 * - EXTERNAL (SUPPLY / FOREIGN) employees: allowed on DIFFERENT sites with different codes,
 *   but BLOCKED if an active/pending employee with the same NIC already exists on the SAME site.
 */
export function pickNicConflictFromOwners(
  owners: ExistingNicOwner[],
  employeeType: EmployeeType | string | null | undefined,
  targetProjectId?: string | null,
  excludeEmployeeId?: string
): ExistingNicOwner | null {
  const candidates = (excludeEmployeeId ? owners.filter((o) => o.id !== excludeEmployeeId) : owners).filter(
    (o) => o.status !== 'resigned'
  );
  if (candidates.length === 0) return null;

  const isExternal = isExternalWorkerType(employeeType);
  if (!isExternal) {
    // Internal employees must have a globally unique NIC among non-resigned records
    const activeConflict = candidates.find((owner) => {
      if (owner.projectEmployees.length === 0) {
        return owner.status === 'active' || owner.status === 'pending_approval' || owner.status === 'inactive';
      }
      return owner.projectEmployees.some(
        (pe) => pe.status === 'active' || pe.status === 'pending_approval' || pe.status === 'inactive'
      );
    });
    return activeConflict || null;
  }

  // External (SUPPLY / FOREIGN) employees: only block duplicate NIC on the SAME project site (active/pending)
  if (!targetProjectId) {
    return null;
  }

  const sameSiteConflict = candidates.find((owner) => {
    const sameSiteRecord = owner.projectEmployees.find((pe) => pe.projectId === targetProjectId);
    if (sameSiteRecord) {
      return sameSiteRecord.status === 'active' || sameSiteRecord.status === 'pending_approval';
    }
    return (
      owner.currentProjectId === targetProjectId &&
      (owner.status === 'active' || owner.status === 'pending_approval')
    );
  });

  return sameSiteConflict || null;
}

export async function findNicConflict(params: {
  nic: string;
  employeeType: EmployeeType | string | null | undefined;
  projectId?: string | null;
  excludeEmployeeId?: string;
  db?: any;
}): Promise<ExistingNicOwner | null> {
  const owners = await findAllEmployeesByNic(params.nic, params.excludeEmployeeId, params.db || prisma);
  return pickNicConflictFromOwners(owners, params.employeeType, params.projectId, params.excludeEmployeeId);
}

export function formatNicConflictMessage(
  nic: string,
  owner: ExistingNicOwner,
  currentProjectId?: string
): string {
  if (currentProjectId) {
    const sameSite = owner.projectEmployees.find((pe) => pe.projectId === currentProjectId);
    if (sameSite) {
      return `NIC ${nic} is already registered in this project (${owner.employeeCode} — ${owner.fullName}, status: ${sameSite.status}). Duplicate NICs are not allowed on the same site.`;
    }
  }
  const otherSite =
    owner.projectEmployees.find((pe) => pe.status === 'active')?.project ||
    owner.projectEmployees[0]?.project ||
    owner.currentProject;
  const siteLabel = otherSite
    ? `${otherSite.projectCode} (${otherSite.projectName})`
    : 'Corporate Master';
  return `NIC ${nic} is already registered to ${owner.employeeCode} (${owner.fullName}) in ${siteLabel}. Internal employees must have a unique NIC — use Transfer instead of creating a duplicate record.`;
}
