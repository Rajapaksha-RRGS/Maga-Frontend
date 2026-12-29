import { EmployeeType } from '@prisma/client';
import prisma from '../config/prisma';
import { isExternalWorkerType } from './tradeRateHelper';

export function normalizeNic(raw: unknown): string {
  return String(raw ?? '').replace(/[\s-]+/g, '').toUpperCase();
}

export function isValidSriLankanNic(nic: string): boolean {
  const clean = normalizeNic(nic);
  return /^(?:\d{9}[VX]|\d{12})$/.test(clean);
}

/**
 * Generates all equivalent Sri Lankan NIC representations so old 10-char
 * (9 digits + V/X) and new 12-digit (YYYYDDD0SSSC) numbers match the same person.
 *
 * Assumptions & edge cases:
 * - Old -> New: inserts "19" prefix and "0" before the last 4 digits (e.g. 921530170V -> 199215300170).
 * - Old V <-> X: treated as equivalent for the same 9-digit base per MAGA HR policy.
 * - New -> Old: only applies to 1900-1999 births whose 8th digit is "0"; 2000+ NICs have no old format.
 *   Because 12-digit NICs drop the V/X suffix, both V and X variants are generated.
 * - Foreign passports / non-SL IDs return only their normalized form.
 */
export function getNicVariants(raw: unknown): string[] {
  const clean = normalizeNic(raw);
  if (!clean) return [];

  const variants = new Set<string>([clean]);

  // Old 10-char NIC: YY DDD SSSC (V/X)
  if (/^\d{9}[VX]$/.test(clean)) {
    const base9 = clean.slice(0, 9);
    const yy = base9.slice(0, 2);
    const ddd = base9.slice(2, 5);
    const serial4 = base9.slice(5, 9);
    variants.add(`${base9}V`);
    variants.add(`${base9}X`);
    variants.add(`19${yy}${ddd}0${serial4}`);
    return Array.from(variants);
  }

  // New 12-digit NIC: YYYY DDD 0 SSSC (only 19xx with 8th digit '0' maps to old 10-char format)
  if (/^\d{12}$/.test(clean)) {
    const year = clean.slice(0, 4);
    const eighthDigit = clean[7];
    if (year.startsWith('19') && eighthDigit === '0') {
      const base9 = clean.slice(2, 7) + clean.slice(8, 12);
      variants.add(`${base9}V`);
      variants.add(`${base9}X`);
    }
    return Array.from(variants);
  }

  return Array.from(variants);
}

/**
 * Returns a single deterministic key for duplicate detection maps / batch deduping.
 * Both old 10-char (V or X) and converted 12-digit NICs resolve to the same 12-digit key.
 */
export function getCanonicalNic(raw: unknown): string {
  const clean = normalizeNic(raw);
  if (!clean) return '';

  if (/^\d{9}[VX]$/.test(clean)) {
    const yy = clean.slice(0, 2);
    const ddd = clean.slice(2, 5);
    const serial4 = clean.slice(5, 9);
    return `19${yy}${ddd}0${serial4}`;
  }

  return clean;
}

/**
 * Returns a human-readable label for the counterpart NIC format (old <-> new),
 * or null for 2000+ NICs and foreign passports.
 */
export function getEquivalentNicLabel(raw: unknown): string | null {
  const clean = normalizeNic(raw);
  if (/^\d{9}[VX]$/.test(clean)) {
    return getCanonicalNic(clean);
  }
  if (/^\d{12}$/.test(clean) && clean.startsWith('19') && clean[7] === '0') {
    const base9 = clean.slice(2, 7) + clean.slice(8, 12);
    return `${base9}V / ${base9}X`;
  }
  return null;
}

/**
 * Validates either a Sri Lankan NIC (9 digits + V/X or 12 digits)
 * or an alphanumeric Passport / Foreign ID (5-20 chars) for foreign workers.
 */
export function isValidNicOrPassport(nic: string, allowPassport: boolean = false): boolean {
  const clean = normalizeNic(nic);
  if (!clean) return false;
  if (isValidSriLankanNic(clean)) return true;
  if (allowPassport) {
    return /^[A-Z0-9-]{5,20}$/.test(clean);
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

export const existingNicOwnerSelect = {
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

export const nicLookupSelect = {
  id: true,
  employeeCode: true,
  fullName: true,
  nicNo: true,
  epfNo: true,
  status: true,
  isOperator: true,
  currentProjectId: true,
  createdAt: true,
  resignedAt: true,
  lastWorkingDate: true,
  resignationReason: true,
  resignationRemarks: true,
  tradeGroup: {
    select: {
      id: true,
      code: true,
      name: true,
      employeeType: true,
      skillLevel: true,
    },
  },
  corporateBusinessPartner: {
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
    },
  },
  currentProject: {
    select: { id: true, projectCode: true, projectName: true },
  },
  projectEmployees: {
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      projectId: true,
      callingName: true,
      status: true,
      createdAt: true,
      resignedAt: true,
      lastWorkingDate: true,
      resignationReason: true,
      resignationRemarks: true,
      project: { select: { id: true, projectCode: true, projectName: true } },
      tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
      businessPartner: { select: { id: true, code: true, name: true } },
    },
  },
  transfers: {
    orderBy: { startDate: 'desc' as const },
    select: {
      id: true,
      fromProjectId: true,
      toProjectId: true,
      startDate: true,
      endDate: true,
      status: true,
      remarks: true,
      fromProject: { select: { id: true, projectCode: true, projectName: true } },
      toProject: { select: { id: true, projectCode: true, projectName: true } },
    },
  },
} as const;

export async function findEmployeeByNic(
  nic: string,
  excludeEmployeeId?: string
): Promise<ExistingNicOwner | null> {
  const variants = getNicVariants(nic);
  if (variants.length === 0) return null;

  return prisma.mF_G_Employee.findFirst({
    where: {
      OR: variants.map((v) => ({ nicNo: { equals: v, mode: 'insensitive' } })),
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
  const variants = getNicVariants(nic);
  if (variants.length === 0) return [];

  return db.mF_G_Employee.findMany({
    where: {
      OR: variants.map((v) => ({ nicNo: { equals: v, mode: 'insensitive' } })),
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
