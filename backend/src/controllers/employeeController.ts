import { Request, Response } from 'express';
import { EmployeeType } from '@prisma/client';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId, ProjectContextError, resolveStrictProjectId } from '../utils/tenantHelper';
import {
  isExternalEmployeeType,
  isTransferableEmployeeType,
  isPriceModelEmployeeType,
  pickRateFromPriceModel,
  resolveProjectTradeRate,
  computeInitialSiteRate,
  validateProjectTradeRatesPayload,
  saveProjectTradeRatesAndSyncEmployees,
  validateTimeEntrySyncOptions,
  getProjectInternalTradeRatesList,
} from '../utils/tradeRateHelper';
import {
  validateInternalTradeRatesPayload,
  saveInternalTradeRatesAndSyncEmployees,
} from '../utils/internalTradeRateHelper';
import {
  validateExternalTradeRatesPayload,
  saveExternalTradeRatesAndSyncEmployees,
} from '../utils/externalTradeRateHelper';
import {
  getColomboTodayUtc,
  getEffectiveCorporateEmployeeIdsForSite,
  getTransfersByCorporateIds,
  isEmployeeEffectiveOnSiteForDate,
  normalizeToUtcDate,
  syncDueScheduledTransfers,
} from '../utils/transferEffectiveHelper';
import {
  normalizeNic,
  getNicVariants,
  getCanonicalNic,
  getEquivalentNicLabel,
  isValidSriLankanNic,
  isValidNicOrPassport,
  validateNicOrPassport,
  formatNicConflictMessage,
  findNicConflict,
  pickNicConflictFromOwners,
  nicLookupSelect,
  type ExistingNicOwner,
} from '../utils/nicHelper';
import {
  buildDirectRegistrationExcelBuffer,
  type DirectRegistrationExportRow,
} from '../utils/hoExcelBuilder';
import { sendDirectRegistrationHOEmail } from '../services/emailService';
import { count, error } from 'console';

// Re-export getDefaultTenantId for backwards compatibility
export { getDefaultTenantId };

const getParam = (param: string | string[] | undefined): string => {
  if (Array.isArray(param)) return param[0] || '';
  return param || '';
};

const employeeSelectOptimized = {
  id: true,
  projectId: true,
  corporateEmployeeId: true,
  callingName: true,
  dailyRate: true,
  hasSpecialRate: true,
  isOperator: true,
  status: true,
  resignedAt: true,
  lastWorkingDate: true,
  resignationReason: true,
  resignationRemarks: true,
  corporateEmployee: {
    select: {
      employeeCode: true,
      fullName: true,
      nicNo: true,
      epfNo: true,
      isOperator: true,
      documentUrl: true,
      isDirectRegistered: true,
      hoEmailSentAt: true,
      status: true,
      createdAt: true,
      tradeGroup: {
        select: {
          id: true,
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
    },
  },
  tradeGroup: {
    select: {
      id: true,
      name: true,
      employeeType: true,
      skillLevel: true,
    },
  },
  businessPartner: {
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
    },
  },
};

function formatEmployee(emp: any) {
  const corp = emp.corporateEmployee || {};
  const effectiveTradeGroup = emp.tradeGroup || corp.tradeGroup || null;
  const resolvedEmpType = effectiveTradeGroup?.employeeType || 'INTERNAL';
  const resolvedSkillLevel = effectiveTradeGroup?.skillLevel || 'SKILLED';
  const isInternalEmp = !isExternalEmployeeType(resolvedEmpType);
  const effectiveBusinessPartner = isInternalEmp ? null : (emp.businessPartner || corp.corporateBusinessPartner || null);

  const isPendingTransfer = emp.status === 'pending_transfer';
  const isEmployeeActive = emp.status === 'active' && corp.status === 'active';
  const isPartnerActive = !effectiveBusinessPartner || effectiveBusinessPartner.status === 'active';
  const isPayable = !isPendingTransfer && isEmployeeActive && isPartnerActive;

  let payrollStatus = 'PAYABLE';
  let lockReason: string | null = null;
  if (isPendingTransfer) {
    payrollStatus = 'HOLD_PENDING_TRANSFER';
    lockReason = 'Pending inter-site transfer approval from releasing station';
  } else if (!isPayable) {
    payrollStatus = 'HOLD_PENDING_HO_APPROVAL';
    if (!isEmployeeActive && !isPartnerActive) {
      lockReason = 'Both Employee and Business Partner are inactive or pending approval';
    } else if (!isEmployeeActive) {
      lockReason = 'Employee record is inactive or pending verification';
    } else {
      lockReason = 'Business Partner BR & Dossier is pending Head Office Super Admin approval';
    }
  }

  const resolvedDailyRate = emp.dailyRate !== null && emp.dailyRate !== undefined ? Number(emp.dailyRate) : 0;

  return {
    id: emp.id,
    projectId: emp.projectId,
    corporateEmployeeId: emp.corporateEmployeeId,
    employeeCode: corp.employeeCode || emp.id,
    callingName: emp.callingName || corp.fullName || '',
    fullName: corp.fullName || emp.callingName || '',
    nicNo: corp.nicNo || '',
    epfNo: corp.epfNo || '',
    dailyRate: resolvedDailyRate,
    hasSpecialRate: Boolean(emp.hasSpecialRate),
    isOperator: Boolean(emp.isOperator ?? corp.isOperator ?? false),
    status: emp.status || 'active',
    resignedAt: emp.resignedAt || null,
    lastWorkingDate: emp.lastWorkingDate ? new Date(emp.lastWorkingDate).toISOString().split('T')[0] : null,
    resignationReason: emp.resignationReason || null,
    resignationRemarks: emp.resignationRemarks || null,
    corporateStatus: corp.status || 'active',
    documentUrl: corp.documentUrl || null,
    isDirectRegistered: Boolean(corp.isDirectRegistered),
    hoEmailSentAt: corp.hoEmailSentAt || null,
    registeredAt: corp.createdAt || null,
    tradeGroupId: effectiveTradeGroup?.id || null,
    tradeGroup: effectiveTradeGroup?.name || 'General Labour',
    employeeType: resolvedEmpType,
    skillLevel: resolvedSkillLevel,
    businessPartnerId: effectiveBusinessPartner?.id || null,
    businessPartner: effectiveBusinessPartner
      ? {
          id: effectiveBusinessPartner.id,
          code: effectiveBusinessPartner.code,
          name: effectiveBusinessPartner.name,
          status: effectiveBusinessPartner.status,
        }
      : null,
    isApproved: !isPendingTransfer && isEmployeeActive && isPartnerActive,
    isPendingTransfer,
    isPayable,
    payrollStatus,
    lockReason,
  };
}

function parseDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

// 1. GET /api/employees — List all employees scoped to project
export const getAllEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    await syncDueScheduledTransfers();
    const { status, tradeGroup, businessPartner, date, search, page, limit } = req.query;
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const where: Record<string, any> = { projectId };

    // Date-effective filtering for transfer boundaries
    if (date && typeof date === 'string') {
      const targetDate = parseDate(date);
      const effectiveCorpIds = await getEffectiveCorporateEmployeeIdsForSite(projectId, targetDate);
      where.corporateEmployeeId = { in: Array.from(effectiveCorpIds) };

      // If status filter is passed with date, allow active, pending-transfer, transferred, or inactive employees valid on that date
      if (status && status !== 'all') {
        where.status = { in: ['active', 'pending_transfer', 'transferred', 'inactive'] };
      }
    } else if (status && typeof status === 'string' && status !== 'all') {
      where.status = status;
    }

    if (tradeGroup && typeof tradeGroup === 'string') {
      where.tradeGroup = {
        name: { contains: tradeGroup, mode: 'insensitive' },
      };
    }
    if (businessPartner && typeof businessPartner === 'string') {
      where.businessPartner = {
        name: { contains: businessPartner, mode: 'insensitive' },
      };
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      const nicVariants = isValidSriLankanNic(q) ? getNicVariants(q) : [];
      where.OR = [
        { callingName: { contains: q, mode: 'insensitive' } },
        {
          corporateEmployee: {
            OR: [
              { fullName: { contains: q, mode: 'insensitive' } },
              { employeeCode: { contains: q, mode: 'insensitive' } },
              { nicNo: { contains: q, mode: 'insensitive' } },
              ...nicVariants.map((v) => ({ nicNo: { equals: v, mode: 'insensitive' as const } })),
            ],
          },
        },
      ];
    }

    const usePagination = page !== undefined || limit !== undefined;
    const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
    const limitNum = Math.min(500, Math.max(1, parseInt(String(limit || '50'), 10) || 50));

    if (usePagination) {
      const [employees, total] = await Promise.all([
        prisma.mF_P_Employee.findMany({
          where,
          select: employeeSelectOptimized,
          orderBy: { corporateEmployee: { employeeCode: 'asc' } },
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
        }),
        prisma.mF_P_Employee.count({ where }),
      ]);

      res.json({
        items: employees.map(formatEmployee),
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      });
      return;
    }

    const employees = await prisma.mF_P_Employee.findMany({
      where,
      select: employeeSelectOptimized,
      orderBy: {
        corporateEmployee: {
          employeeCode: 'asc',
        },
      },
    });

    res.json(employees.map(formatEmployee));
  } catch (error) {
    console.error('Error fetching employees:', error);
    res.status(500).json({ error: 'Failed to fetch employees' });
  }
};

// 2. GET /api/employees/:id — Fetch single employee by ID
export const getEmployeeById = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const employee = await prisma.mF_P_Employee.findUnique({
      where: { id },
      select: employeeSelectOptimized,
    });

    if (!employee) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }

    res.json(formatEmployee(employee));
  } catch (error) {
    console.error('Error fetching employee:', error);
    res.status(500).json({ error: 'Failed to fetch employee' });
  }
};

interface ResolvedTradeGroupDetails {
  id: string;
  employeeType: any;
  skillLevel: any;
}

// Helper: Resolve or create a Corporate Trade Group (returns classification fields too)
async function resolveTradeGroupDetails(
  tradeGroupName?: string,
  tradeGroupId?: string
): Promise<ResolvedTradeGroupDetails | null> {
  if (tradeGroupId && tradeGroupId.length > 20) {
    const foundById = await prisma.mF_G_TradeGroup.findUnique({
      where: { id: tradeGroupId },
      select: { id: true, employeeType: true, skillLevel: true },
    });
    if (foundById) return foundById;
  }
  if (!tradeGroupName || !tradeGroupName.trim()) return null;
  const cleanName = tradeGroupName.trim();

  const found = await prisma.mF_G_TradeGroup.findFirst({
    where: {
      OR: [
        { name: { equals: cleanName, mode: 'insensitive' } },
        { code: { equals: cleanName, mode: 'insensitive' } },
      ],
    },
    select: { id: true, employeeType: true, skillLevel: true },
  });
  if (found) return found;

  const count = await prisma.mF_G_TradeGroup.count();
  const code = `TG${String(count + 1).padStart(3, '0')}`;
  return prisma.mF_G_TradeGroup.create({
    data: {
      code,
      name: cleanName,
      status: 'active',
    },
    select: { id: true, employeeType: true, skillLevel: true },
  });
}

async function resolveTradeGroup(tradeGroupName?: string, tradeGroupId?: string): Promise<string | null> {
  const details = await resolveTradeGroupDetails(tradeGroupName, tradeGroupId);
  return details ? details.id : null;
}

// Helper: Resolve or create a Corporate Business Partner
export const resolveOrCreateBusinessPartner = async (
  _projectId: string,
  input?: {
    id?: string;
    code?: string;
    name?: string;
    brNumber?: string;
    nicNo?: string;
    documentUrl?: string;
    status?: string;
  }
): Promise<string | null> => {
  if (input?.id && input.id.length > 20) {
    const existing = await prisma.mF_G_BusinessPartner.findUnique({
      where: { id: input.id },
      select: { id: true },
    });
    if (existing) return existing.id;
  }

  const searchCode = input?.code?.trim();
  const searchName = input?.name?.trim();

  if (searchCode || searchName) {
    const existing = await prisma.mF_G_BusinessPartner.findFirst({
      where: {
        OR: [
          ...(searchCode ? [{ code: { equals: searchCode, mode: 'insensitive' as const } }] : []),
          ...(searchName ? [{ name: { equals: searchName, mode: 'insensitive' as const } }] : []),
        ],
      },
      select: { id: true },
    });
    if (existing) return existing.id;

    const count = await prisma.mF_G_BusinessPartner.count();
    const isPending = input?.status === 'pending_approval';
    const bpCode = searchCode || (isPending ? `BP-TMP-${String(count + 1).padStart(4, '0')}` : `BP1${String(count + 1).padStart(6, '0')}`);
    const created = await prisma.mF_G_BusinessPartner.create({
      data: {
        code: bpCode,
        name: searchName || searchCode || 'Subcontractor Partner',
        type: (searchName || '').toLowerCase().includes('maga') ? 'internal' : 'subcontractor',
        brNumber: input?.brNumber?.trim() || null,
        nicNo: input?.nicNo?.trim() || null,
        documentUrl: input?.documentUrl?.trim() || null,
        status: input?.status || 'active',
      },
      select: { id: true },
    });
    return created.id;
  }

  // If no partner was specified, this is an internal / direct employee
  return null;
};

// 3. POST /api/employees — Create employee
export const createEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      employeeCode,
      callingName,
      fullName,
      businessPartnerId,
      businessPartnerCode,
      businessPartnerName,
      businessPartner,
      businessPartnerBrNumber,
      businessPartnerNicNo,
      businessPartnerDocumentUrl,
      tradeGroup,
      nicNo,
      dailyRate,
      epfNo,
      status,
      isOperator,
      documentUrl,
      isSiteWalkIn,
    } = req.body || {};

    if (!callingName || !nicNo) {
      res.status(400).json({ error: 'Calling name and NIC number are required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req);

    const isDirectWalkIn = Boolean(isSiteWalkIn);
    // Direct site registrations are immediately active so site admins can assign & record time cards without waiting for Super Admin approval.
    const targetStatus = isDirectWalkIn ? 'active' : (status || 'active');

    // Retrieve Project Code for provisional sequence prefix
    const projRecord = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: { projectCode: true },
    });
    const projCode = projRecord?.projectCode || 'SITE';

    let cleanCode = employeeCode?.trim().toUpperCase();
    const cleanNic = normalizeNic(nicNo);

    const resolvedBpId = await resolveOrCreateBusinessPartner(projectId, {
      id: businessPartnerId,
      code: businessPartnerCode || (typeof businessPartner === 'string' && businessPartner.startsWith('BP') ? businessPartner : undefined),
      name: businessPartnerName || (typeof businessPartner === 'string' ? businessPartner : undefined),
      brNumber: businessPartnerBrNumber,
      nicNo: businessPartnerNicNo,
      documentUrl: businessPartnerDocumentUrl,
      status: targetStatus === 'pending_approval' ? 'pending_approval' : undefined,
    });

    const tgInput = tradeGroup || req.body.tradeGroupId || req.body.tradeGroupName;
    if (!tgInput || !String(tgInput).trim()) {
      res.status(400).json({ error: 'Trade Group is strictly required. An employee must belong to a Trade Group.' });
      return;
    }

    const resolvedTradeGroupId = await resolveTradeGroup(tradeGroup, req.body.tradeGroupId);
    if (!resolvedTradeGroupId) {
      res.status(400).json({ error: 'Failed to resolve Trade Group. Please select a valid registered Trade Group.' });
      return;
    }

    const tgRecord = await prisma.mF_G_TradeGroup.findUnique({
      where: { id: resolvedTradeGroupId },
      select: { id: true, name: true, employeeType: true, skillLevel: true },
    });
    if (!tgRecord) {
      res.status(400).json({ error: 'Selected Trade Group was not found.' });
      return;
    }

    const resolvedType = tgRecord.employeeType;
    if (!isValidNicOrPassport(cleanNic, resolvedType === 'FOREIGN')) {
      res.status(400).json({
        error:
          resolvedType === 'FOREIGN'
            ? `Invalid ID / Passport format ("${cleanNic}").`
            : `Invalid Sri Lankan NIC format ("${cleanNic}"). Expected 9 digits + V/X or 12 digits.`,
      });
      return;
    }

    const isExt = isExternalEmployeeType(resolvedType);
    const finalBpId = isExt ? resolvedBpId : null;

    const isOperatorBool = Boolean(
      isOperator === true ||
      isOperator === 'true' ||
      (tradeGroup && ['operator', 'driver', 'heavy operator'].some((t: string) => tradeGroup.toLowerCase().includes(t)))
    );

    const parsedManualRate = dailyRate !== undefined && dailyRate !== null && String(dailyRate).trim() !== ''
      ? Number(dailyRate)
      : 0;

    const result = await prisma.$transaction(async (tx) => {
      // 1. Enforce NIC uniqueness:
      //    - INTERNAL: strictly unique globally (same code transfers between sites)
      //    - EXTERNAL (SUPPLY / FOREIGN): allowed across different sites with new codes, blocked on same site
      const existingByNic = await findNicConflict({
        nic: cleanNic,
        employeeType: resolvedType,
        projectId,
        db: tx,
      });

      if (existingByNic) {
        throw Object.assign(new Error(formatNicConflictMessage(cleanNic, existingByNic, projectId)), {
          statusCode: 409,
        });
      }

      // Generate collision-free provisional TMP code if none was provided
      let finalCode = cleanCode;
      if (!finalCode) {
        if (isDirectWalkIn || targetStatus === 'pending_approval') {
          const tmpPrefix = `${projCode}-TMP-`;
          const existingTmps = await tx.mF_G_Employee.findMany({
            where: { employeeCode: { startsWith: tmpPrefix } },
            select: { employeeCode: true },
          });
          const used = new Set(existingTmps.map((e) => e.employeeCode.toUpperCase()));
          let maxSeq = 0;
          for (const e of existingTmps) {
            const suffix = e.employeeCode.slice(tmpPrefix.length);
            if (/^\d+$/.test(suffix)) {
              maxSeq = Math.max(maxSeq, parseInt(suffix, 10));
            }
          }
          let seq = maxSeq + 1;
          finalCode = `${tmpPrefix}${String(seq).padStart(3, '0')}`;
          while (used.has(finalCode.toUpperCase())) {
            seq += 1;
            finalCode = `${tmpPrefix}${String(seq).padStart(3, '0')}`;
          }
        } else {
          finalCode = `EMP${Date.now().toString().slice(-6)}`;
        }
      }

      const existingByCode = await tx.mF_G_Employee.findUnique({
        where: { employeeCode: finalCode },
        select: { id: true },
      });
      if (existingByCode) {
        throw Object.assign(new Error(`Employee Code ${finalCode} already exists.`), {
          statusCode: 409,
        });
      }

      const corpEmp = await tx.mF_G_Employee.create({
        data: {
          employeeCode: finalCode,
          fullName: fullName?.trim() || callingName.trim(),
          nicNo: cleanNic,
          epfNo: epfNo?.trim() || null,
          dailyRate: !isPriceModelEmployeeType(resolvedType) && parsedManualRate > 0 ? parsedManualRate : null,
          isOperator: isOperatorBool,
          tradeGroupId: resolvedTradeGroupId,
          corporateBusinessPartnerId: finalBpId,
          currentProjectId: projectId,
          documentUrl: documentUrl?.trim() || null,
          isDirectRegistered: isDirectWalkIn,
          hoEmailSentAt: null,
          status: targetStatus,
        },
      });

      const projectRate = await resolveProjectTradeRate(projectId, resolvedTradeGroupId);
      const { dailyRate: resolvedSiteRate, hasSpecialRate } = computeInitialSiteRate({
        employeeType: resolvedType,
        projectTradeRate: projectRate,
        manualRate: parsedManualRate > 0 ? parsedManualRate : null,
        corporateRate: corpEmp.dailyRate !== null && corpEmp.dailyRate !== undefined ? Number(corpEmp.dailyRate) : null,
      });

      // 2. Create Site Employee enrollment
      const siteEmp = await tx.mF_P_Employee.create({
        data: {
          projectId,
          corporateEmployeeId: corpEmp.id,
          callingName: callingName.trim(),
          dailyRate: resolvedSiteRate,
          hasSpecialRate,
          isOperator: isOperatorBool,
          tradeGroupId: resolvedTradeGroupId,
          businessPartnerId: finalBpId,
          status: targetStatus,
        },
        select: employeeSelectOptimized,
      });

      return siteEmp;
    });

    res.status(201).json(formatEmployee(result));
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error creating employee:', error);
    if (error?.statusCode === 409) {
      res.status(409).json({ error: error.message });
      return;
    }
    if (error.code === 'P2002') {
      res.status(409).json({ error: 'Employee already exists in this project' });
      return;
    }
    res.status(500).json({ error: 'Failed to create employee' });
  }
};

// 3b. POST /api/employees/batch-direct-register — Atomic (All-or-Nothing) Bulk Direct Site Registration
export const batchDirectRegisterEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body?.employees || req.body?.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'At least one worker row is required.' });
      return;
    }
    if (rawItems.length > 200) {
      res.status(400).json({ error: 'Maximum 200 workers can be registered in a single batch.' });
      return;
    }

    const projectId = await resolveStrictProjectId(req);

    const [projRecord, allTradeGroups, allBusinessPartners, priceModel, internalRates] = await Promise.all([
      prisma.mF_P_Project.findUnique({
        where: { id: projectId },
        select: { id: true, projectCode: true },
      }),
      prisma.mF_G_TradeGroup.findMany({
        select: { id: true, code: true, name: true, employeeType: true, skillLevel: true },
      }),
      prisma.mF_G_BusinessPartner.findMany({
        select: { id: true, code: true, name: true, status: true },
      }),
      prisma.mF_P_TradeRate.findUnique({
        where: { projectId },
      }),
      getProjectInternalTradeRatesList(projectId),
    ]);

    const projCode = projRecord?.projectCode || 'SITE';

    const tgById = new Map<string, (typeof allTradeGroups)[0]>();
    const tgByKey = new Map<string, (typeof allTradeGroups)[0]>();
    for (const tg of allTradeGroups) {
      tgById.set(tg.id, tg);
      tgByKey.set(tg.id.toLowerCase().trim(), tg);
      tgByKey.set(tg.code.toLowerCase().trim(), tg);
      tgByKey.set(tg.name.toLowerCase().trim(), tg);
    }

    const bpById = new Map<string, (typeof allBusinessPartners)[0]>();
    const bpByKey = new Map<string, (typeof allBusinessPartners)[0]>();
    for (const bp of allBusinessPartners) {
      bpById.set(bp.id, bp);
      bpByKey.set(bp.id.toLowerCase().trim(), bp);
      bpByKey.set(bp.code.toLowerCase().trim(), bp);
      bpByKey.set(bp.name.toLowerCase().trim(), bp);
    }

    const internalRateByTgId = new Map<string, number>();
    for (const r of internalRates) {
      const val = Number(r.dailyRate);
      if (Number.isFinite(val) && val > 0) {
        internalRateByTgId.set(r.tradeGroupId, val);
      }
    }

    // Expand every entered NIC into old (10-char V/X) <-> new (12-digit) variants
    // so duplicates stored under the opposite format are always caught.
    const lookupVariants = Array.from(
      new Set(rawItems.flatMap((item: any) => getNicVariants(item?.nicNo)).filter(Boolean))
    );

    const existingOwnersByCanonicalNic = new Map<string, ExistingNicOwner[]>();

    if (lookupVariants.length > 0) {
      const existingCorpEmps = await prisma.mF_G_Employee.findMany({
        where: {
          OR: lookupVariants.map((nic) => ({ nicNo: { equals: nic, mode: 'insensitive' as const } })),
        },
        select: {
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
        },
      });
      for (const emp of existingCorpEmps) {
        const key = getCanonicalNic(emp.nicNo);
        const list = existingOwnersByCanonicalNic.get(key) || [];
        list.push(emp);
        existingOwnersByCanonicalNic.set(key, list);
      }
    }

    interface RowError {
      rowIndex: number;
      nicNo: string;
      field?: string;
      reason: string;
    }

    interface PreparedWorker {
      fullName: string;
      callingName: string;
      nicNo: string;
      epfNo: string | null;
      tradeGroupId: string;
      employeeType: EmployeeType;
      businessPartnerId: string | null;
      corpDailyRate: number | null;
      siteDailyRate: number;
      isOperator: boolean;
      documentUrl: string | null;
    }

    const errors: RowError[] = [];
    const prepared: PreparedWorker[] = [];
    const seenNicRows = new Map<string, number>();

    rawItems.forEach((raw: any, rowIndex: number) => {
      const fullName = String(raw?.fullName ?? '').trim();
      const callingName = String(raw?.callingName ?? '').trim();
      const nicNo = normalizeNic(raw?.nicNo);
      const epfNo = String(raw?.epfNo ?? '').trim() || null;
      const documentUrl = String(raw?.documentUrl ?? '').trim() || null;

      let rowHasError = false;
      const pushErr = (field: string, reason: string) => {
        rowHasError = true;
        errors.push({ rowIndex, nicNo, field, reason });
      };

      if (!fullName) {
        pushErr('fullName', 'Full Name is required.');
      }
      if (!callingName) {
        pushErr('callingName', 'Calling Name is required.');
      }

      const tgIdRaw = String(raw?.tradeGroupId ?? '').trim();
      const tgNameRaw = String(raw?.tradeGroup ?? '').trim();
      const resolvedTg =
        (tgIdRaw ? tgById.get(tgIdRaw) || tgByKey.get(tgIdRaw.toLowerCase()) : undefined) ||
        (tgNameRaw ? tgByKey.get(tgNameRaw.toLowerCase()) : undefined);

      if (!resolvedTg) {
        pushErr('tradeGroupId', 'Valid Trade Group is required.');
      }

      const allowPassport = resolvedTg?.employeeType === 'FOREIGN';
      const canonicalNic = getCanonicalNic(nicNo);
      const nicFormatCheck = nicNo ? validateNicOrPassport(nicNo, allowPassport) : null;
      if (!nicNo) {
        pushErr('nicNo', 'NIC number is required.');
      } else if (nicFormatCheck && !nicFormatCheck.valid) {
        pushErr(
          'nicNo',
          nicFormatCheck.suggestion
            ? `${nicFormatCheck.reason} ${nicFormatCheck.suggestion}`
            : nicFormatCheck.reason || `Invalid NIC format ("${nicNo}").`
        );
      } else if (seenNicRows.has(canonicalNic)) {
        const firstIdx = seenNicRows.get(canonicalNic)!;
        pushErr('nicNo', `Duplicate NIC in batch (matches row #${firstIdx + 1} — same person under old/new NIC format). Duplicate NICs are not allowed on the same site.`);
      } else {
        seenNicRows.set(canonicalNic, rowIndex);
        const nicOwners = existingOwnersByCanonicalNic.get(canonicalNic) || [];
        const nicConflict = pickNicConflictFromOwners(nicOwners, resolvedTg?.employeeType, projectId);
        if (nicConflict) {
          pushErr('nicNo', formatNicConflictMessage(nicNo, nicConflict, projectId));
        }
      }

      let resolvedBpId: string | null = null;
      if (resolvedTg && isExternalEmployeeType(resolvedTg.employeeType)) {
        const bpIdRaw = String(raw?.businessPartnerId ?? '').trim();
        const bpCodeOrNameRaw = String(
          raw?.businessPartnerCode || raw?.businessPartnerName || raw?.businessPartner || ''
        ).trim();
        const matchedBp =
          (bpIdRaw ? bpById.get(bpIdRaw) || bpByKey.get(bpIdRaw.toLowerCase()) : undefined) ||
          (bpCodeOrNameRaw ? bpByKey.get(bpCodeOrNameRaw.toLowerCase()) : undefined);
        if (!matchedBp) {
          pushErr('businessPartnerId', 'Business Partner is required for Supply trade groups.');
        } else {
          resolvedBpId = matchedBp.id;
        }
      }

      let siteDailyRate = 0;
      let corpDailyRate: number | null = null;
      if (resolvedTg) {
        const usesPriceModel = isPriceModelEmployeeType(resolvedTg.employeeType);
        if (usesPriceModel) {
          const modelRate = priceModel
            ? pickRateFromPriceModel(priceModel, resolvedTg.employeeType, resolvedTg.skillLevel)
            : null;
          siteDailyRate = Number(modelRate ?? 0);
          corpDailyRate = null;
        } else {
          const rawRate = raw?.dailyRate;
          if (rawRate !== undefined && rawRate !== null && String(rawRate).trim() !== '') {
            const parsed = Number(rawRate);
            if (!Number.isFinite(parsed) || parsed < 0) {
              pushErr('dailyRate', 'Daily rate must be a non-negative number.');
            } else if (parsed === 0) {
              siteDailyRate = internalRateByTgId.get(resolvedTg.id) ?? 0;
            } else {
              siteDailyRate = parsed;
            }
          } else {
            siteDailyRate = internalRateByTgId.get(resolvedTg.id) ?? 0;
          }
          corpDailyRate = siteDailyRate > 0 ? siteDailyRate : null;
        }
      }

      if (!rowHasError && resolvedTg) {
        const isOp =
          raw?.isOperator !== undefined
            ? Boolean(raw.isOperator === true || raw.isOperator === 'true')
            : ['operator', 'driver', 'heavy operator'].some((t) => resolvedTg.name.toLowerCase().includes(t));

        prepared.push({
          fullName,
          callingName,
          nicNo,
          epfNo,
          tradeGroupId: resolvedTg.id,
          employeeType: resolvedTg.employeeType,
          businessPartnerId: resolvedBpId,
          corpDailyRate,
          siteDailyRate,
          isOperator: isOp,
          documentUrl,
        });
      }
    });

    if (errors.length > 0) {
      res.status(400).json({
        error: `Validation failed on ${errors.length} issue${errors.length === 1 ? '' : 's'}. No workers were registered.`,
        errors,
      });
      return;
    }

    const createdSiteEmployees = await prisma.$transaction(
      async (tx) => {
        // Re-verify NIC uniqueness inside transaction across all old/new NIC variants
        // using the SAME site/type scoping rules as pre-validation.
        const txVariants = Array.from(new Set(prepared.flatMap((w) => getNicVariants(w.nicNo))));
        const concurrentExisting = await tx.mF_G_Employee.findMany({
          where: {
            OR: txVariants.map((nic) => ({ nicNo: { equals: nic, mode: 'insensitive' as const } })),
          },
          select: {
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
          },
        });
        if (concurrentExisting.length > 0) {
          const txOwnersByCanonical = new Map<string, ExistingNicOwner[]>();
          for (const emp of concurrentExisting) {
            const key = getCanonicalNic(emp.nicNo);
            const list = txOwnersByCanonical.get(key) || [];
            list.push(emp);
            txOwnersByCanonical.set(key, list);
          }
          const conflictErrs: RowError[] = [];
          prepared.forEach((w, idx) => {
            const owners = txOwnersByCanonical.get(getCanonicalNic(w.nicNo)) || [];
            const conflict = pickNicConflictFromOwners(owners, w.employeeType, projectId);
            if (conflict) {
              conflictErrs.push({
                rowIndex: idx,
                nicNo: w.nicNo,
                field: 'nicNo',
                reason: formatNicConflictMessage(w.nicNo, conflict, projectId),
              });
            }
          });
          if (conflictErrs.length > 0) {
            throw Object.assign(new Error('Concurrent NIC conflict detected.'), {
              statusCode: 409,
              validationErrors: conflictErrs,
            });
          }
        }

        // Compute highest existing TMP sequence for this project code to avoid P2002 collisions
        const tmpPrefix = `${projCode}-TMP-`;
        const existingTmpCodes = await tx.mF_G_Employee.findMany({
          where: { employeeCode: { startsWith: tmpPrefix } },
          select: { employeeCode: true },
        });

        const usedCodes = new Set<string>();
        let maxSeq = 0;
        for (const rec of existingTmpCodes) {
          usedCodes.add(rec.employeeCode.toUpperCase());
          const suffix = rec.employeeCode.slice(tmpPrefix.length);
          const parsedSeq = /^\d+$/.test(suffix) ? parseInt(suffix, 10) : NaN;
          if (!isNaN(parsedSeq) && parsedSeq > maxSeq) {
            maxSeq = parsedSeq;
          }
        }

        let nextSeq = maxSeq + 1;
        const created: any[] = [];

        for (const worker of prepared) {
          let candidateCode = `${tmpPrefix}${String(nextSeq).padStart(3, '0')}`;
          while (usedCodes.has(candidateCode.toUpperCase())) {
            nextSeq += 1;
            candidateCode = `${tmpPrefix}${String(nextSeq).padStart(3, '0')}`;
          }
          usedCodes.add(candidateCode.toUpperCase());
          nextSeq += 1;

          const corpEmp = await tx.mF_G_Employee.create({
            data: {
              employeeCode: candidateCode,
              fullName: worker.fullName,
              nicNo: worker.nicNo,
              epfNo: worker.epfNo,
              dailyRate: worker.corpDailyRate,
              isOperator: worker.isOperator,
              tradeGroupId: worker.tradeGroupId,
              corporateBusinessPartnerId: worker.businessPartnerId,
              currentProjectId: projectId,
              documentUrl: worker.documentUrl,
              isDirectRegistered: true,
              hoEmailSentAt: null,
              status: 'active',
            },
          });

          const siteEmp = await tx.mF_P_Employee.create({
            data: {
              projectId,
              corporateEmployeeId: corpEmp.id,
              callingName: worker.callingName,
              dailyRate: worker.siteDailyRate,
              isOperator: worker.isOperator,
              tradeGroupId: worker.tradeGroupId,
              businessPartnerId: worker.businessPartnerId,
              status: 'active',
            },
            select: employeeSelectOptimized,
          });

          created.push(siteEmp);
        }

        return created;
      },
      { timeout: 20000 }
    );

    res.status(201).json({
      success: true,
      total: createdSiteEmployees.length,
      createdCount: createdSiteEmployees.length,
      employees: createdSiteEmployees.map(formatEmployee),
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error in batchDirectRegisterEmployees:', error);
    if (error?.statusCode === 409 && Array.isArray(error?.validationErrors)) {
      res.status(409).json({
        error: error.message || 'Concurrent NIC conflict detected.',
        errors: error.validationErrors,
      });
      return;
    }
    if (error?.code === 'P2002') {
      res.status(409).json({ error: 'Duplicate employee code or project enrollment conflict. Please retry.' });
      return;
    }
    res.status(500).json({ error: error?.message || 'Failed to bulk register workers' });
  }
};

// 4. PUT /api/employees/:id — Update employee
export const updateEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const {
      employeeCode,
      callingName,
      dailyRate,
      resetToTradeGroupRate,
      isOperator,
      status,
      tradeGroup,
      tradeGroupId: bodyTradeGroupId,
      businessPartnerId,
      businessPartnerName,
      documentUrl,
    } = req.body || {};

    const existing = await prisma.mF_P_Employee.findUnique({
      where: { id },
      select: {
        id: true,
        projectId: true,
        corporateEmployeeId: true,
        callingName: true,
        tradeGroupId: true,
        businessPartnerId: true,
        dailyRate: true,
        hasSpecialRate: true,
        isOperator: true,
        status: true,
        tradeGroup: { select: { id: true, name: true, code: true, employeeType: true, skillLevel: true } },
        corporateEmployee: {
          select: {
            employeeCode: true,
            status: true,
            documentUrl: true,
            isDirectRegistered: true,
            hoEmailSentAt: true,
            tradeGroupId: true,
            tradeGroup: { select: { id: true, name: true, code: true, employeeType: true, skillLevel: true } },
          },
        },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Employee not found' });
      return;
    }

    const currentTg = existing.tradeGroup || existing.corporateEmployee?.tradeGroup || null;
    const requestedTgName = typeof tradeGroup === 'string' ? tradeGroup.trim() : '';
    const isSameTradeGroup =
      (bodyTradeGroupId !== undefined && bodyTradeGroupId === (existing.tradeGroupId || existing.corporateEmployee?.tradeGroupId)) ||
      (bodyTradeGroupId === undefined &&
        tradeGroup !== undefined &&
        currentTg !== null &&
        (requestedTgName.toLowerCase() === currentTg.name.toLowerCase() ||
          requestedTgName.toLowerCase() === currentTg.code.toLowerCase()));

    let resolvedNewTg: ResolvedTradeGroupDetails | null = null;
    if (!isSameTradeGroup && (tradeGroup !== undefined || bodyTradeGroupId !== undefined)) {
      resolvedNewTg = await resolveTradeGroupDetails(tradeGroup, bodyTradeGroupId);
    }

    const resolvedNewTgId = resolvedNewTg ? resolvedNewTg.id : undefined;
    const nextTg = resolvedNewTg || currentTg;
    const nextTgId = resolvedNewTgId !== undefined ? resolvedNewTgId : (existing.tradeGroupId || existing.corporateEmployee?.tradeGroupId);
    const nextEmpType = nextTg?.employeeType || 'INTERNAL';
    const isExt = isExternalEmployeeType(nextEmpType);
    const usesPriceModel = isPriceModelEmployeeType(nextEmpType);

    const bpId = !isExt
      ? undefined
      : businessPartnerId !== undefined
        ? (businessPartnerId || null)
        : (businessPartnerName ? await resolveOrCreateBusinessPartner(existing.projectId, { name: businessPartnerName }) : undefined);

    const updateData: Record<string, any> = {};
    if (callingName !== undefined) {
      const trimmedCalling = String(callingName).trim();
      if (trimmedCalling !== (existing.callingName ?? '')) {
        updateData.callingName = trimmedCalling;
      }
    }
    if (resolvedNewTgId !== undefined && resolvedNewTgId !== existing.tradeGroupId) {
      updateData.tradeGroupId = resolvedNewTgId;
    }

    if (usesPriceModel) {
      if (existing.hasSpecialRate) {
        updateData.hasSpecialRate = false;
      }
      if ((resolvedNewTgId !== undefined || resetToTradeGroupRate) && nextTg) {
        const priceModel = await prisma.mF_P_TradeRate.findUnique({
          where: { projectId: existing.projectId },
        });
        const resolvedRate = priceModel
          ? pickRateFromPriceModel(priceModel, nextTg.employeeType, nextTg.skillLevel)
          : null;
        if (resolvedRate !== null) {
          updateData.dailyRate = resolvedRate;
        }
      }
    } else if (resetToTradeGroupRate) {
      if (existing.hasSpecialRate) {
        updateData.hasSpecialRate = false;
      }
      const resolvedRate = await resolveProjectTradeRate(existing.projectId, nextTgId);
      if (resolvedRate !== null && resolvedRate !== Number(existing.dailyRate)) {
        updateData.dailyRate = resolvedRate;
      }
    } else if (
      resolvedNewTgId !== undefined &&
      (dailyRate === undefined || dailyRate === null || String(dailyRate).trim() === '')
    ) {
      const resolvedRate = await resolveProjectTradeRate(existing.projectId, nextTgId);
      if (resolvedRate !== null) {
        if (resolvedRate !== Number(existing.dailyRate)) {
          updateData.dailyRate = resolvedRate;
        }
        if (existing.hasSpecialRate) {
          updateData.hasSpecialRate = false;
        }
      }
    } else if (dailyRate !== undefined && dailyRate !== null && String(dailyRate).trim() !== '' && !isNaN(Number(dailyRate))) {
      const parsedRate = Number(dailyRate);
      if (parsedRate !== Number(existing.dailyRate) || !existing.hasSpecialRate) {
        updateData.dailyRate = parsedRate;
        updateData.hasSpecialRate = true;
      }
    }

    if (isOperator !== undefined && Boolean(isOperator) !== existing.isOperator) {
      updateData.isOperator = Boolean(isOperator);
    }
    if (status !== undefined && status !== existing.status) {
      if (existing.status === 'pending_transfer' || status === 'pending_transfer') {
        res.status(409).json({
          error: 'Pending Transfer status is managed automatically by the transfer approval handshake and cannot be changed manually.',
        });
        return;
      }
      updateData.status = status;
    }
    if (!isExt) {
      if (existing.businessPartnerId !== null) {
        updateData.businessPartnerId = null;
      }
    } else if (bpId !== undefined && bpId !== existing.businessPartnerId) {
      updateData.businessPartnerId = bpId;
    }

    // Site Admin updates are strictly scoped to site-level MF_P_Employee fields;
    // corporate master fields (fullName, nicNo, epfNo) stay protected in MF_G_Employee,
    // except:
    //  1. Attaching/updating the identity dossier PDF before the direct-registered worker is emailed to Head Office.
    //  2. Replacing a temporary (-TMP-) code with the official permanent code received from Head Office.
    const nextDocUrl = documentUrl !== undefined ? (String(documentUrl || '').trim() || null) : undefined;
    const canUpdateDossier =
      Boolean(existing.corporateEmployee?.isDirectRegistered && !existing.corporateEmployee?.hoEmailSentAt) ||
      existing.status === 'pending_approval' ||
      existing.corporateEmployee?.status === 'pending_approval';
    const shouldUpdateDoc =
      nextDocUrl !== undefined &&
      canUpdateDossier &&
      nextDocUrl !== (existing.corporateEmployee?.documentUrl ?? null);

    const currentCorpCode = String(existing.corporateEmployee?.employeeCode || '').trim();
    const isCurrentCodeTemp = /-TMP-/i.test(currentCorpCode);
    let nextOfficialCode: string | null = null;
    if (employeeCode !== undefined) {
      const normalizedNextCode = String(employeeCode || '').trim().toUpperCase();
      if (normalizedNextCode !== currentCorpCode.toUpperCase()) {
        if (!isCurrentCodeTemp) {
          res.status(403).json({
            error: 'Only temporary (TMP) employee codes can be replaced by Site Admin. Permanent corporate codes are managed by Head Office.',
          });
          return;
        }
        if (!normalizedNextCode) {
          res.status(400).json({ error: 'Official Employee Code cannot be empty.' });
          return;
        }
        if (/-TMP-/i.test(normalizedNextCode)) {
          res.status(400).json({ error: 'Please enter the official permanent Employee Code from Head Office (not a TMP code).' });
          return;
        }
        if (!/^[A-Z0-9][A-Z0-9_-]{1,29}$/.test(normalizedNextCode)) {
          res.status(400).json({ error: 'Invalid Employee Code format. Use letters, numbers, "-" or "_" without spaces.' });
          return;
        }
        const duplicateCode = await prisma.mF_G_Employee.findFirst({
          where: {
            employeeCode: { equals: normalizedNextCode, mode: 'insensitive' },
            id: { not: existing.corporateEmployeeId },
          },
          select: { id: true, employeeCode: true, fullName: true },
        });
        if (duplicateCode) {
          res.status(409).json({
            error: `Employee Code ${normalizedNextCode} is already assigned to ${duplicateCode.fullName} (${duplicateCode.employeeCode}).`,
          });
          return;
        }
        nextOfficialCode = normalizedNextCode;
      }
    }

    const corpUpdateData: Record<string, any> = {};
    if (shouldUpdateDoc) corpUpdateData.documentUrl = nextDocUrl;
    if (nextOfficialCode) corpUpdateData.employeeCode = nextOfficialCode;

    const hasSiteUpdates = Object.keys(updateData).length > 0;
    const hasCorpUpdates = Object.keys(corpUpdateData).length > 0;
    const refreshed = await prisma.$transaction(async (tx) => {
      if (hasCorpUpdates) {
        await tx.mF_G_Employee.update({
          where: { id: existing.corporateEmployeeId },
          data: corpUpdateData,
        });
      }
      if (hasSiteUpdates) {
        return tx.mF_P_Employee.update({
          where: { id },
          data: updateData,
          select: employeeSelectOptimized,
        });
      }
      return tx.mF_P_Employee.findUnique({
        where: { id },
        select: employeeSelectOptimized,
      });
    });

    res.json(formatEmployee(refreshed));
  } catch (error: any) {
    console.error('Error updating employee:', error);
    if (error?.code === 'P2002') {
      res.status(409).json({ error: 'Employee Code is already assigned to another employee.' });
      return;
    }
    res.status(500).json({ error: 'Failed to update employee' });
  }
};

// 5. PATCH /api/employees/:id/status — Toggle status
export const updateEmployeeStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const { status } = req.body || {};

    if (!status || !['active', 'inactive'].includes(status)) {
      res.status(400).json({ error: 'Valid status ("active" | "inactive") is required' });
      return;
    }

    const existing = await prisma.mF_P_Employee.findUnique({
      where: { id },
      select: { id: true, status: true, projectId: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    if (existing.status === 'resigned') {
      res.status(409).json({
        error: 'Resigned employees cannot be toggled back to active/inactive. If returning to work, register them again with a new employee code.',
      });
      return;
    }

    const updated = await prisma.mF_P_Employee.update({
      where: { id },
      data: { status },
      select: employeeSelectOptimized,
    });

    res.json(formatEmployee(updated));
  } catch (error: any) {
    console.error('Error updating employee status:', error);
    res.status(500).json({ error: 'Failed to update employee status' });
  }
};

// 5B. POST /api/employees/:id/resign — Formally resign employee (keeps NIC pure — NO trailing '0')
export const resignEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const { lastWorkingDate, reason, remarks } = req.body || {};

    if (!lastWorkingDate || !/^\d{4}-\d{2}-\d{2}/.test(String(lastWorkingDate))) {
      res.status(400).json({ error: 'A valid Last Working Date (YYYY-MM-DD) is required.' });
      return;
    }

    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      res.status(400).json({ error: 'Resignation reason is required.' });
      return;
    }

    const existing = await prisma.mF_P_Employee.findUnique({
      where: { id },
      include: {
        tradeGroup: { select: { employeeType: true } },
        corporateEmployee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            nicNo: true,
            status: true,
            tradeGroup: { select: { employeeType: true } },
          },
        },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    // Project scope check for non-super-admin users
    const scopedProjectId = req.resolvedProjectId || req.resolvedTenantId;
    if (scopedProjectId && req.user?.role !== 'super_admin' && existing.projectId !== scopedProjectId) {
      res.status(403).json({ error: 'You do not have permission to resign an employee from another project.' });
      return;
    }

    // Both internal and external employees may formally resign; NIC remains unchanged
    // so historical records stay intact and returning workers can be re-registered cleanly.
    if (existing.status === 'resigned') {
      res.status(409).json({ error: 'This employee is already marked as resigned.' });
      return;
    }
    if (existing.status === 'pending_transfer') {
      res.status(409).json({
        error: 'Cannot resign an employee whose inter-site transfer is still pending release approval. Cancel the transfer request instead.',
      });
      return;
    }

    const lastDayUtc = normalizeToUtcDate(String(lastWorkingDate));
    const now = new Date();
    const cleanRemarks = remarks ? String(remarks).trim() : null;
    const resignedById = req.user?.userId || null;

    // Count any open future assignments/entries after lastWorkingDate so UI can display clear feedback
    const [futureAssignments, futureOpAssignments, futureTimeEntries] = await Promise.all([
      prisma.mF_OP_DailyAssignment.count({
        where: { employeeId: id, dailySheet: { projectId: existing.projectId, date: { gt: lastDayUtc } } },
      }),
      prisma.mF_OP_DailyEquipmentAssignment.count({
        where: { operatorId: id, dailySheet: { projectId: existing.projectId, date: { gt: lastDayUtc } } },
      }),
      prisma.mF_OP_TimeEntry.count({
        where: { employeeId: id, projectId: existing.projectId, date: { gt: lastDayUtc } },
      }),
    ]);

    const updatedSiteEmployee = await prisma.$transaction(async (tx) => {
      const siteUpdated = await tx.mF_P_Employee.update({
        where: { id },
        data: {
          status: 'resigned',
          resignedAt: now,
          lastWorkingDate: lastDayUtc,
          resignationReason: cleanReason,
          resignationRemarks: cleanRemarks,
          resignedById,
        },
        select: employeeSelectOptimized,
      });

      // Cancel any pending/scheduled transfers involving this employee if they were resigned
      await tx.mF_G_EmployeeTransfer.updateMany({
        where: {
          corporateEmployeeId: existing.corporateEmployeeId,
          status: { in: ['pending_approval', 'scheduled'] },
          OR: [{ fromProjectId: existing.projectId }, { toProjectId: existing.projectId }],
        },
        data: {
          status: 'cancelled',
          cancelledById: resignedById,
          cancelledAt: now,
          remarks: `Auto-cancelled due to employee resignation (${lastWorkingDate}).`,
        },
      });

      // If no other active/pending site links exist, mark corporate employee as resigned too (NIC stays untouched!)
      const otherActiveLinks = await tx.mF_P_Employee.count({
        where: {
          corporateEmployeeId: existing.corporateEmployeeId,
          id: { not: id },
          status: { in: ['active', 'pending_approval'] },
        },
      });

      if (otherActiveLinks === 0) {
        await tx.mF_G_Employee.update({
          where: { id: existing.corporateEmployeeId },
          data: {
            status: 'resigned',
            resignedAt: now,
            lastWorkingDate: lastDayUtc,
            resignationReason: cleanReason,
            resignationRemarks: cleanRemarks,
            resignedById,
          },
        });
      }

      return siteUpdated;
    });

    res.json({
      success: true,
      message: `${existing.corporateEmployee.employeeCode} (${existing.corporateEmployee.fullName}) marked as resigned effective after ${lastDayUtc.toISOString().split('T')[0]}.`,
      employee: formatEmployee(updatedSiteEmployee),
      warnings: {
        futureAssignments,
        futureOperatorAssignments: futureOpAssignments,
        futureTimeEntries,
      },
    });
  } catch (error: any) {
    console.error('Error resigning employee:', error);
    res.status(500).json({ error: error?.message || 'Failed to resign employee' });
  }
};

// 6. DELETE /api/employees/:id — Hard-delete TEMP employees only if they have no operational history
export const deleteEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);

    const existing = await prisma.mF_P_Employee.findUnique({
      where: { id },
      include: {
        corporateEmployee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            nicNo: true,
          },
        },
      },
    });

    if (!existing) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    // Enforce project scoping for non-super-admin users
    const scopedProjectId = req.resolvedProjectId;
    if (scopedProjectId && req.user?.role !== 'super_admin' && existing.projectId !== scopedProjectId) {
      res.status(403).json({ error: 'You do not have permission to delete an employee from another project.' });
      return;
    }

    const employeeCode = existing.corporateEmployee?.employeeCode || '';
    const isTempEmployee = /-TMP-/i.test(employeeCode);

    if (!isTempEmployee) {
      res.status(400).json({
        code: 'NOT_TEMP_EMPLOYEE',
        error: 'Only temporary (TMP) employees can be deleted. Permanent employees can only be deactivated.',
      });
      return;
    }

    const [entriesCount, assignmentsCount, opAssignmentsCount, adjustmentsCount] = await Promise.all([
      prisma.mF_OP_TimeEntry.count({ where: { employeeId: id } }),
      prisma.mF_OP_DailyAssignment.count({ where: { employeeId: id } }),
      prisma.mF_OP_DailyEquipmentAssignment.count({ where: { operatorId: id } }),
      prisma.mF_OP_TimeCardAdjustment.count({ where: { employeeId: id } }),
    ]);

    const totalUsage = entriesCount + assignmentsCount + opAssignmentsCount + adjustmentsCount;
    if (totalUsage > 0) {
      const reasons: string[] = [];
      if (entriesCount > 0) reasons.push(`${entriesCount} time ${entriesCount === 1 ? 'entry' : 'entries'}`);
      if (assignmentsCount > 0) reasons.push(`${assignmentsCount} daily ${assignmentsCount === 1 ? 'assignment' : 'assignments'}`);
      if (opAssignmentsCount > 0) reasons.push(`${opAssignmentsCount} equipment operator ${opAssignmentsCount === 1 ? 'assignment' : 'assignments'}`);
      if (adjustmentsCount > 0) reasons.push(`${adjustmentsCount} time card ${adjustmentsCount === 1 ? 'adjustment' : 'adjustments'}`);

      res.status(409).json({
        code: 'HAS_TIME_ENTRIES',
        error: `Cannot delete ${employeeCode} because this employee already has ${reasons.join(', ')}. Please deactivate them instead.`,
        counts: {
          timeEntries: entriesCount,
          assignments: assignmentsCount,
          operatorAssignments: opAssignmentsCount,
          adjustments: adjustmentsCount,
        },
      });
      return;
    }

    let deletedCorporateRecord = false;
    await prisma.$transaction(async (tx) => {
      await tx.mF_P_Employee.delete({
        where: { id },
      });

      const [otherSiteLinks, transferCount] = await Promise.all([
        tx.mF_P_Employee.count({ where: { corporateEmployeeId: existing.corporateEmployeeId } }),
        tx.mF_G_EmployeeTransfer.count({ where: { corporateEmployeeId: existing.corporateEmployeeId } }),
      ]);

      // Remove orphaned temporary corporate record so the NIC can be re-registered cleanly if added by mistake
      if (otherSiteLinks === 0 && transferCount === 0) {
        await tx.mF_G_Employee.delete({
          where: { id: existing.corporateEmployeeId },
        });
        deletedCorporateRecord = true;
      }
    });

    res.json({
      message: `Temporary employee ${employeeCode} deleted successfully.`,
      deletedCorporateRecord,
    });
  } catch (error: any) {
    console.error('Error deleting employee:', error);
    res.status(500).json({ error: 'Failed to delete employee' });
  }
};

// 7. POST /api/employees/cross-tenant-status — Check cross-project employee availability
export const getCrossTenantEmployeeStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const { items } = req.body || {};
    if (!items || !Array.isArray(items) || items.length === 0) {
      res.json({});
      return;
    }

    const codes = items.map((i: any) => i.code).filter(Boolean) as string[];

    // Cross-site status is matched STRICTLY by employeeCode (not NIC), because external workers
    // can share the same NIC across different sites under distinct employee codes.
    const existingEmployees = codes.length > 0
      ? await prisma.mF_P_Employee.findMany({
          where: {
            corporateEmployee: { employeeCode: { in: codes } },
          },
          select: {
            id: true,
            projectId: true,
            status: true,
            project: {
              select: {
                id: true,
                projectName: true,
                subdomain: true,
                projectCode: true,
              },
            },
            corporateEmployee: {
              select: {
                employeeCode: true,
                nicNo: true,
                fullName: true,
                tradeGroup: { select: { employeeType: true } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        })
      : [];

    const resultMap: Record<
      string,
      {
        status: 'in_current_site' | 'in_other_site' | 'available';
        currentSiteName?: string;
        currentSiteCode?: string;
        currentTenantId?: string;
        employeeId?: string;
        employeeType?: string;
      }
    > = {};

    for (const item of items) {
      const codeUpper = String(item.code || '').trim().toUpperCase();
      const matches = existingEmployees.filter(
        (emp) => codeUpper && emp.corporateEmployee.employeeCode.toUpperCase() === codeUpper
      );

      const inCurrent = matches.find((m) => m.projectId === currentProjectId && m.status === 'active');
      const inOther = matches.find((m) => m.projectId !== currentProjectId && m.status === 'active');

      if (inCurrent) {
        resultMap[item.code] = {
          status: 'in_current_site',
          currentSiteName: inCurrent.project?.projectName,
          currentSiteCode: inCurrent.project?.projectCode || inCurrent.project?.subdomain,
          currentTenantId: inCurrent.projectId,
          employeeId: inCurrent.id,
          employeeType: inCurrent.corporateEmployee.tradeGroup?.employeeType || 'INTERNAL',
        };
      } else if (inOther) {
        resultMap[item.code] = {
          status: 'in_other_site',
          currentSiteName: inOther.project?.projectName || `Site ${inOther.project?.subdomain}`,
          currentSiteCode: inOther.project?.projectCode || inOther.project?.subdomain,
          currentTenantId: inOther.projectId,
          employeeId: inOther.id,
          employeeType: inOther.corporateEmployee.tradeGroup?.employeeType || 'INTERNAL',
        };
      } else {
        resultMap[item.code] = { status: 'available' };
      }
    }

    res.json(resultMap);
  } catch (error) {
    console.error('Error checking cross-tenant employee status:', error);
    res.status(500).json({ error: 'Failed to check cross-tenant employee status' });
  }
};

// 7B. POST /api/employees/nic-lookup — Global Master NIC lookup (supports old 10-char V/X <-> new 12-digit)
// Queries MF_G_Employee across ALL projects and ALL statuses (including resigned) so
// direct site registration and master forms can show previous/resigned records and site history.
export const lookupEmployeesByNic = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body || {};
    const isSuperAdmin = req.user?.role === 'super_admin';
    const rawTargetProject = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const targetProjectId = isSuperAdmin
      ? rawTargetProject || req.resolvedProjectId || req.resolvedTenantId || null
      : req.resolvedProjectId || req.resolvedTenantId || rawTargetProject || null;

    interface LookupRequestItem {
      nic: string;
      employeeType?: string | null;
      excludeEmployeeId?: string;
    }

    const isBatchMode = Array.isArray(body.items) || Array.isArray(body.nics);
    let requestItems: LookupRequestItem[] = [];

    if (Array.isArray(body.items)) {
      requestItems = body.items
        .slice(0, 200)
        .map((it: any) => ({
          nic: String(it?.nic ?? it?.nicNo ?? ''),
          employeeType: it?.employeeType ?? null,
          excludeEmployeeId: it?.excludeEmployeeId ? String(it.excludeEmployeeId) : undefined,
        }))
        .filter((it: LookupRequestItem) => it.nic.trim().length > 0);
    } else if (Array.isArray(body.nics)) {
      requestItems = body.nics
        .slice(0, 200)
        .map((nic: any) => ({
          nic: String(nic ?? ''),
          employeeType: body.employeeType ?? null,
          excludeEmployeeId: body.excludeEmployeeId ? String(body.excludeEmployeeId) : undefined,
        }))
        .filter((it: LookupRequestItem) => it.nic.trim().length > 0);
    } else if (body.nic || body.nicNo) {
      requestItems = [
        {
          nic: String(body.nic ?? body.nicNo ?? ''),
          employeeType: body.employeeType ?? null,
          excludeEmployeeId: body.excludeEmployeeId ? String(body.excludeEmployeeId) : undefined,
        },
      ];
    } else {
      res.status(400).json({ error: 'Provide a "nic" string or an "items" / "nics" array.' });
      return;
    }

    const toIsoDate = (val: Date | string | null | undefined): string | null => {
      if (!val) return null;
      const d = val instanceof Date ? val : new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString().split('T')[0];
    };

    // Build all search variants for valid NICs/passports in one single DB query.
    const allVariants = new Set<string>();
    const preparedItems = requestItems.map((item) => {
      const normalizedNic = normalizeNic(item.nic);
      const canonicalNic = getCanonicalNic(normalizedNic);
      const allowPassport = String(item.employeeType ?? '').trim().toUpperCase() === 'FOREIGN' || Boolean(body.allowPassport);
      const isSriLankan = isValidSriLankanNic(normalizedNic);
      const isValid = isValidNicOrPassport(normalizedNic, allowPassport);
      const variants = isValid ? getNicVariants(normalizedNic) : [];
      if (isValid) {
        for (const v of variants) allVariants.add(v);
      }
      return {
        ...item,
        normalizedNic,
        canonicalNic,
        isSriLankan,
        isValid,
        variants,
        equivalentNic: isSriLankan ? getEquivalentNicLabel(normalizedNic) : null,
      };
    });

    const variantList = Array.from(allVariants);
    const matchingEmployees =
      variantList.length > 0
        ? await prisma.mF_G_Employee.findMany({
            where: {
              OR: variantList.map((v) => ({ nicNo: { equals: v, mode: 'insensitive' as const } })),
            },
            select: nicLookupSelect,
          })
        : [];

    const ownersByCanonical = new Map<string, typeof matchingEmployees>();
    for (const emp of matchingEmployees) {
      const key = getCanonicalNic(emp.nicNo);
      const list = ownersByCanonical.get(key) || [];
      list.push(emp);
      ownersByCanonical.set(key, list);
    }

    const statusRank: Record<string, number> = {
      active: 0,
      pending_transfer: 1,
      pending_approval: 1,
      inactive: 2,
      rejected: 3,
      resigned: 4,
    };

    const formatResult = (item: (typeof preparedItems)[number]) => {
      if (!item.isValid) {
        return {
          inputNic: item.nic,
          normalizedNic: item.normalizedNic,
          canonicalNic: item.canonicalNic,
          isValid: false,
          isSriLankanNic: false,
          variants: [],
          equivalentNic: null,
          registrationStatus: 'INVALID' as const,
          canRegister: false,
          message: 'Invalid NIC / ID format.',
          matches: [],
        };
      }

      const rawOwners = (ownersByCanonical.get(item.canonicalNic) || []).filter(
        (o) => !item.excludeEmployeeId || o.id !== item.excludeEmployeeId
      );

      // Sort active/pending records first, resigned records last (newest first within each group)
      const owners = [...rawOwners].sort((a, b) => {
        const rankDiff = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
        if (rankDiff !== 0) return rankDiff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      const matches = owners.map((emp) => {
        const siteEntries = emp.projectEmployees.map((pe) => ({
          source: 'enrollment' as const,
          projectId: pe.projectId,
          projectCode: pe.project?.projectCode || '',
          projectName: pe.project?.projectName || 'Unknown Site',
          callingName: pe.callingName || null,
          status: pe.status,
          tradeGroupCode: pe.tradeGroup?.code || emp.tradeGroup?.code || null,
          tradeGroupName: pe.tradeGroup?.name || emp.tradeGroup?.name || null,
          businessPartnerCode: pe.businessPartner?.code || emp.corporateBusinessPartner?.code || null,
          businessPartnerName: pe.businessPartner?.name || emp.corporateBusinessPartner?.name || null,
          enrolledAt: toIsoDate(pe.createdAt),
          resignedAt: toIsoDate(pe.resignedAt),
          lastWorkingDate: toIsoDate(pe.lastWorkingDate),
          resignationReason: pe.resignationReason || null,
          resignationRemarks: pe.resignationRemarks || null,
          isCurrentSite: Boolean(targetProjectId && pe.projectId === targetProjectId),
        }));

        // Fallback to currentProject when an employee exists in Corporate Master without an MF_P_Employee link yet
        if (
          emp.currentProject &&
          !siteEntries.some((s) => s.projectId === emp.currentProject?.id)
        ) {
          siteEntries.unshift({
            source: 'current_project' as any,
            projectId: emp.currentProject.id,
            projectCode: emp.currentProject.projectCode,
            projectName: emp.currentProject.projectName,
            callingName: null,
            status: emp.status,
            tradeGroupCode: emp.tradeGroup?.code || null,
            tradeGroupName: emp.tradeGroup?.name || null,
            businessPartnerCode: emp.corporateBusinessPartner?.code || null,
            businessPartnerName: emp.corporateBusinessPartner?.name || null,
            enrolledAt: toIsoDate(emp.createdAt),
            resignedAt: toIsoDate(emp.resignedAt),
            lastWorkingDate: toIsoDate(emp.lastWorkingDate),
            resignationReason: emp.resignationReason || null,
            resignationRemarks: emp.resignationRemarks || null,
            isCurrentSite: Boolean(targetProjectId && emp.currentProject.id === targetProjectId),
          });
        }

        const transfers = emp.transfers.map((tr) => ({
          id: tr.id,
          fromProjectCode: tr.fromProject?.projectCode || null,
          fromProjectName: tr.fromProject?.projectName || null,
          toProjectCode: tr.toProject?.projectCode || '',
          toProjectName: tr.toProject?.projectName || 'Unknown Site',
          startDate: toIsoDate(tr.startDate),
          endDate: toIsoDate(tr.endDate),
          status: tr.status,
          remarks: tr.remarks || null,
        }));

        return {
          id: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          nicNo: emp.nicNo,
          matchedViaVariant: normalizeNic(emp.nicNo) !== item.normalizedNic,
          epfNo: emp.epfNo || null,
          status: emp.status,
          isOperator: Boolean(emp.isOperator),
          employeeType: emp.tradeGroup?.employeeType || 'INTERNAL',
          skillLevel: emp.tradeGroup?.skillLevel || 'SKILLED',
          tradeGroupCode: emp.tradeGroup?.code || null,
          tradeGroupName: emp.tradeGroup?.name || null,
          businessPartnerCode: emp.corporateBusinessPartner?.code || null,
          businessPartnerName: emp.corporateBusinessPartner?.name || null,
          registeredAt: toIsoDate(emp.createdAt),
          resignedAt: toIsoDate(emp.resignedAt),
          lastWorkingDate: toIsoDate(emp.lastWorkingDate),
          resignationReason: emp.resignationReason || null,
          resignationRemarks: emp.resignationRemarks || null,
          currentProject: emp.currentProject,
          siteHistory: siteEntries,
          transfers,
        };
      });

      const conflict = pickNicConflictFromOwners(
        owners,
        item.employeeType || 'INTERNAL',
        targetProjectId,
        item.excludeEmployeeId
      );

      let registrationStatus:
        | 'NEW'
        | 'WARNING_REHIRE'
        | 'WARNING_OTHER_SITE'
        | 'BLOCKED_INTERNAL'
        | 'BLOCKED_SAME_SITE' = 'NEW';
      let canRegister = true;
      let message: string | null = null;

      if (conflict) {
        canRegister = false;
        const isSameSiteConflict = Boolean(
          targetProjectId &&
            (conflict.projectEmployees.some(
              (pe) =>
                pe.projectId === targetProjectId &&
                (pe.status === 'active' || pe.status === 'pending_approval')
            ) ||
              (conflict.currentProjectId === targetProjectId &&
                (conflict.status === 'active' || conflict.status === 'pending_approval')))
        );
        registrationStatus = isSameSiteConflict ? 'BLOCKED_SAME_SITE' : 'BLOCKED_INTERNAL';
        message = formatNicConflictMessage(item.normalizedNic, conflict, targetProjectId || undefined);
      } else if (owners.length > 0) {
        const hasResignedHistory = owners.some(
          (o) => o.status === 'resigned' || o.projectEmployees.some((pe) => pe.status === 'resigned')
        );
        const hasNonResignedOther = owners.some((o) => o.status !== 'resigned');
        const activeInternalElsewhere = owners.find(
          (o) =>
            o.status !== 'resigned' &&
            (o.tradeGroup?.employeeType || 'INTERNAL') === 'INTERNAL'
        );

        if (activeInternalElsewhere) {
          registrationStatus = 'WARNING_OTHER_SITE';
          message = `This NIC belongs to an existing Internal employee (${activeInternalElsewhere.employeeCode} — ${activeInternalElsewhere.fullName}). Review site history before registering under another category.`;
        } else if (hasResignedHistory && !hasNonResignedOther) {
          registrationStatus = 'WARNING_REHIRE';
          message = `Previously resigned employee found under this NIC (${owners.length} record${owners.length === 1 ? '' : 's'}). Review previous sites and resignation details before re-registering.`;
        } else {
          registrationStatus = 'WARNING_OTHER_SITE';
          message = `Existing record${owners.length === 1 ? '' : 's'} found in Global Master under this NIC. Review previous site history below.`;
        }
      }

      return {
        inputNic: item.nic,
        normalizedNic: item.normalizedNic,
        canonicalNic: item.canonicalNic,
        isValid: true,
        isSriLankanNic: item.isSriLankan,
        variants: item.variants,
        equivalentNic: item.equivalentNic,
        registrationStatus,
        canRegister,
        message,
        matches,
      };
    };

    const items = preparedItems.map(formatResult);

    if (!isBatchMode) {
      res.json(items[0]);
      return;
    }

    const results: Record<string, (typeof items)[number]> = {};
    for (const r of items) {
      if (r.normalizedNic) results[r.normalizedNic] = r;
      if (r.canonicalNic) results[r.canonicalNic] = r;
    }
    res.json({ items, results });
  } catch (error) {
    console.error('Error in lookupEmployeesByNic:', error);
    res.status(500).json({ error: 'Failed to look up NIC in Global Master' });
  }
};

// 8. POST /api/employees/transfer — Transfer employee between projects
export const transferEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawTarget =
      (req.body?.targetProjectId as string) ||
      (req.body?.targetTenantId as string) ||
      '';
    let targetProjectId: string;
    if (rawTarget && rawTarget.trim() && rawTarget.trim().toUpperCase() !== 'GLOBAL') {
      const clean = rawTarget.trim();
      const proj = await prisma.mF_P_Project.findFirst({
        where: {
          OR: [
            { id: clean },
            { subdomain: { equals: clean, mode: 'insensitive' } },
            { projectCode: { equals: clean, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });
      if (!proj) {
        res.status(404).json({ error: `Target project "${clean}" was not found.` });
        return;
      }
      targetProjectId = proj.id;
    } else {
      targetProjectId = await resolveStrictProjectId(req);
    }

    const {
      employeeCode,
      callingName,
      fullName,
      nicNo,
      businessPartnerName,
      tradeGroup,
      dailyRate,
      epfNo,
      remarks,
    } = req.body || {};

    if (!callingName || !nicNo) {
      res.status(400).json({ error: 'Calling name and NIC number are required' });
      return;
    }

    const cleanCode = employeeCode?.trim().toUpperCase();
    const cleanNic = normalizeNic(nicNo);

    // 1. Find corporate employee — prioritize employeeCode so external employees sharing the same NIC never collide
    let corpEmp = cleanCode
      ? await prisma.mF_G_Employee.findUnique({
          where: { employeeCode: cleanCode },
          include: { tradeGroup: true },
        })
      : null;

    if (!corpEmp && !cleanCode) {
      const variants = getNicVariants(cleanNic);
      const matches = await prisma.mF_G_Employee.findMany({
        where: { OR: variants.map((v) => ({ nicNo: { equals: v, mode: 'insensitive' as const } })) },
        include: { tradeGroup: true },
      });
      if (matches.length > 1) {
        res.status(400).json({
          error: `Multiple employee records found for NIC ${cleanNic}. Please provide employeeCode to transfer an internal employee.`,
        });
        return;
      }
      corpEmp = matches[0] || null;
    }

    if (!corpEmp) {
      res.status(404).json({ error: 'Corporate employee not found. Transfer requires an existing Corporate Master record.' });
      return;
    }

    if (!isTransferableEmployeeType(corpEmp.tradeGroup?.employeeType)) {
      res.status(400).json({
        error: `Only INTERNAL employees can be transferred. ${corpEmp.employeeCode} (${corpEmp.fullName}) is an external (${corpEmp.tradeGroup?.employeeType}) employee and must be registered with a new employee code at the new site.`,
      });
      return;
    }

    if (corpEmp.status === 'resigned') {
      res.status(400).json({
        error: `Cannot transfer ${corpEmp.employeeCode} (${corpEmp.fullName}) because this employee has resigned.`,
      });
      return;
    }

    // 2. Identify previous active site assignment
    const prevSiteEmp = await prisma.mF_P_Employee.findFirst({
      where: {
        corporateEmployeeId: corpEmp.id,
        status: 'active',
        projectId: { not: targetProjectId },
      },
    });

    const fromProjectId = prevSiteEmp?.projectId || null;

    // Pre-resolve trade group and daily rate outside the interactive tx so we avoid
    // extra global-client round-trips and 5000ms default timeout failures.
    const targetBpId = null;
    const targetTradeGroupId = (await resolveTradeGroup(tradeGroup)) || corpEmp.tradeGroupId;
    let resolvedSiteDailyRate = 0;
    if (dailyRate !== undefined && dailyRate !== null && String(dailyRate).trim() !== '') {
      const parsed = parseFloat(String(dailyRate));
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: 'Daily rate must be a valid non-negative number' });
        return;
      }
      resolvedSiteDailyRate = parsed;
    } else {
      const effectiveTgId = targetTradeGroupId || corpEmp.tradeGroupId;
      const tradeRate = await resolveProjectTradeRate(targetProjectId, effectiveTgId);
      resolvedSiteDailyRate = tradeRate !== null && tradeRate > 0 ? tradeRate : 0;
    }

    const transferDate = req.body.startDate ? new Date(req.body.startDate) : new Date();

    // 3. Perform transfer atomically
    const result = await prisma.$transaction(
      async (tx) => {
        // Deactivate in previous site
        if (prevSiteEmp) {
          await tx.mF_P_Employee.update({
            where: { id: prevSiteEmp.id },
            data: { status: 'inactive' },
          });
        }

        // Close any previous open transfers for this employee
        await tx.mF_G_EmployeeTransfer.updateMany({
          where: {
            corporateEmployeeId: corpEmp.id,
            status: 'active',
            endDate: null,
          },
          data: {
            status: 'transferred',
            endDate: transferDate,
          },
        });

        // Record transfer in ledger
        await tx.mF_G_EmployeeTransfer.create({
          data: {
            corporateEmployeeId: corpEmp.id,
            fromProjectId,
            toProjectId: targetProjectId,
            startDate: transferDate,
            status: 'active',
            remarks: remarks || `Transferred to site ${targetProjectId}`,
          },
        });

        // Keep corporate employee currentProjectId in sync
        await tx.mF_G_Employee.update({
          where: { id: corpEmp.id },
          data: {
            currentProjectId: targetProjectId,
          },
        });

        // Upsert into target site
        const siteEmp = await tx.mF_P_Employee.upsert({
          where: {
            projectId_corporateEmployeeId: {
              projectId: targetProjectId,
              corporateEmployeeId: corpEmp.id,
            },
          },
          update: {
            callingName: callingName.trim(),
            dailyRate: resolvedSiteDailyRate,
            tradeGroupId: targetTradeGroupId,
            businessPartnerId: targetBpId,
            status: 'active',
          },
          create: {
            projectId: targetProjectId,
            corporateEmployeeId: corpEmp.id,
            callingName: callingName.trim(),
            dailyRate: resolvedSiteDailyRate,
            tradeGroupId: targetTradeGroupId,
            businessPartnerId: targetBpId,
            status: 'active',
          },
          select: employeeSelectOptimized,
        });

        return siteEmp;
      },
      { maxWait: 10000, timeout: 20000 }
    );

    res.status(200).json({
      success: true,
      message: `Employee ${callingName} successfully transferred to target site`,
      employee: formatEmployee(result),
    });
  } catch (error: any) {
    if (error?.statusCode) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error transferring employee:', error);
    res.status(500).json({ error: 'Failed to transfer employee' });
  }
};

// 9. GET /api/employees/corporate-master — Catalog from corporate master
export const getCorporateEmployeesCatalog = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string);

    const where: Record<string, any> = {};

    // Filter out employees already enrolled/active in this project when scoped to a site
    const shouldExclude =
      req.query.excludeCurrentSite === 'true' ||
      (Boolean(projectId) && req.query.includeCurrentSite !== 'true');

    if (projectId && shouldExclude) {
      where.projectEmployees = {
        none: {
          projectId,
          status: 'active',
        },
      };
    }

    const list = await prisma.mF_G_Employee.findMany({
      where,
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        nicNo: true,
        epfNo: true,
        dailyRate: true,
        isOperator: true,
        status: true,
        currentProjectId: true,
        tradeGroup: {
          select: { id: true, code: true, name: true, employeeType: true, skillLevel: true },
        },
        corporateBusinessPartner: {
          select: { id: true, code: true, name: true },
        },
      },
      orderBy: { employeeCode: 'asc' },
    });
    res.json(
      list.map((emp: any) => ({
        ...emp,
        employeeType: emp.tradeGroup?.employeeType || 'INTERNAL',
        skillLevel: emp.tradeGroup?.skillLevel || 'SKILLED',
        dailyRate: Number(emp.dailyRate ?? 0),
      }))
    );
  } catch (error) {
    console.error('Error fetching corporate employees catalog:', error);
    res.status(500).json({ error: 'Failed to fetch corporate employees catalog' });
  }
};

// 10. GET /api/employees/site-pool — List site employee pool with real-time claiming status
export const getSiteEmployeePool = async (req: Request, res: Response): Promise<void> => {
  try {
    await syncDueScheduledTransfers();
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const dateStr = req.query.date as string;
    const supervisorId = req.query.supervisorId as string;
    const typeFilter = req.query.type as 'labor' | 'operator' | 'all';
    
    let targetDate = getColomboTodayUtc();
    if (dateStr) {
      const [y, m, d] = dateStr.split('-').map(Number);
      targetDate = new Date(Date.UTC(y, m - 1, d));
    }

    const isOperatorFilter = typeFilter === 'operator' 
      ? true 
      : typeFilter === 'labor' 
      ? false 
      : undefined;

    const includeEquipmentClaims = typeFilter !== 'labor';

    const [siteEmployees, entriesOnDate, dailyAssignments, opAssignments] = await Promise.all([
      prisma.mF_P_Employee.findMany({
        where: {
          projectId,
          // Exclude resigned employees whose last working date is before targetDate
          NOT: {
            status: 'resigned',
            OR: [{ lastWorkingDate: null }, { lastWorkingDate: { lt: targetDate } }],
          },
          ...(isOperatorFilter !== undefined
            ? isOperatorFilter
              ? { OR: [{ isOperator: true }, { corporateEmployee: { isOperator: true } }] }
              : { isOperator: false, corporateEmployee: { isOperator: false } }
            : {}),
        },
        include: {
          corporateEmployee: {
            select: {
              employeeCode: true,
              fullName: true,
              nicNo: true,
              isOperator: true,
              tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
            },
          },
          tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
          businessPartner: { select: { id: true, name: true, code: true } },
        },
        orderBy: { corporateEmployee: { employeeCode: 'asc' } },
      }),
      // Check today's time entries on targetDate across project to identify claiming
      prisma.mF_OP_TimeEntry.findMany({
        where: {
          projectId,
          date: targetDate,
        },
        include: {
          employee: {
            select: {
              isOperator: true,
              corporateEmployee: { select: { isOperator: true } },
            },
          },
          dailySheet: {
            select: {
              supervisorId: true,
              status: true,
              laborStatus: true,
              operatorStatus: true,
              isLocked: true,
              supervisor: { select: { id: true, fullName: true, username: true } },
            },
          },
          ...(includeEquipmentClaims
            ? {
                equipment: {
                  select: {
                    corporateEquipment: { select: { standardEquipmentNumber: true } },
                  },
                },
              }
            : {}),
        },
      }),
      // Also check daily assignments on targetDate across project to identify claimed/assigned workers
      prisma.mF_OP_DailyAssignment.findMany({
        where: {
          dailySheet: {
            projectId,
            date: targetDate,
          },
        },
        include: {
          employee: {
            select: {
              isOperator: true,
              corporateEmployee: { select: { isOperator: true } },
            },
          },
          dailySheet: {
            select: {
              supervisorId: true,
              status: true,
              laborStatus: true,
              operatorStatus: true,
              isLocked: true,
              supervisor: { select: { id: true, fullName: true, username: true } },
            },
          },
        },
      }),
      // Operator equipment assignments are only relevant when operator claims are included
      includeEquipmentClaims
        ? prisma.mF_OP_DailyEquipmentAssignment.findMany({
            where: {
              dailySheet: {
                projectId,
                date: targetDate,
              },
              operatorId: { not: null },
            },
            include: {
              dailySheet: {
                select: {
                  supervisorId: true,
                  status: true,
                  operatorStatus: true,
                  isLocked: true,
                  supervisor: { select: { id: true, fullName: true, username: true } },
                },
              },
              equipment: {
                select: {
                  corporateEquipment: { select: { standardEquipmentNumber: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const transfersByCorp = await getTransfersByCorporateIds(
      siteEmployees.map((e) => e.corporateEmployeeId)
    );

    const employees = siteEmployees.filter((emp) => {
      const corpTransfers = transfersByCorp.get(emp.corporateEmployeeId) || [];
      return isEmployeeEffectiveOnSiteForDate(projectId, targetDate, emp.status, corpTransfers).effective;
    });

    const claimsMap = new Map<string, Array<{
      supervisorId: string;
      supervisorName: string;
      isSheetLocked: boolean;
      inTime?: string | null;
      outTime?: string | null;
      hours: number;
      isLunchDeducted: boolean;
      isDinnerDeducted: boolean;
      machineCode?: string;
    }>>();

    for (const te of entriesOnDate) {
      if (!te.employeeId) continue;
      const sId = te.dailySheet?.supervisorId || '';
      const sName = te.dailySheet?.supervisor?.fullName || te.dailySheet?.supervisor?.username || 'Another Supervisor';
      const isOpEntry = Boolean(te.employee?.isOperator || te.employee?.corporateEmployee?.isOperator);
      const tabStatus = isOpEntry ? te.dailySheet?.operatorStatus : te.dailySheet?.laborStatus;
      const locked = Boolean(
        te.status === 'submitted' ||
        te.status === 'approved' ||
        te.dailySheet?.isLocked ||
        te.dailySheet?.status === 'submitted' ||
        te.dailySheet?.status === 'approved' ||
        tabStatus === 'submitted' ||
        tabStatus === 'approved'
      );
      const mCode = (te as any).equipment?.corporateEquipment?.standardEquipmentNumber;
      const list = claimsMap.get(te.employeeId) || [];
      list.push({
        supervisorId: sId,
        supervisorName: sName,
        isSheetLocked: locked,
        inTime: te.inTime,
        outTime: te.outTime,
        hours: Number(te.shiftHours || 0),
        isLunchDeducted: Boolean(te.isLunchDeducted),
        isDinnerDeducted: Boolean(te.isDinnerDeducted),
        machineCode: mCode,
      });
      claimsMap.set(te.employeeId, list);
    }

    for (const da of dailyAssignments) {
      if (!da.employeeId) continue;
      const sId = da.dailySheet?.supervisorId || '';
      const sName = da.dailySheet?.supervisor?.fullName || da.dailySheet?.supervisor?.username || 'Supervisor';
      const isOpAsgn = Boolean(da.employee?.isOperator || da.employee?.corporateEmployee?.isOperator);
      const tabStatus = isOpAsgn ? da.dailySheet?.operatorStatus : da.dailySheet?.laborStatus;
      const locked = Boolean(
        da.dailySheet?.isLocked ||
        da.dailySheet?.status === 'submitted' ||
        da.dailySheet?.status === 'approved' ||
        tabStatus === 'submitted' ||
        tabStatus === 'approved'
      );
      const list = claimsMap.get(da.employeeId) || [];
      const existing = list.find(c => c.supervisorId === sId);
      if (existing) {
        if (locked) existing.isSheetLocked = true;
      } else {
        list.push({
          supervisorId: sId,
          supervisorName: sName,
          isSheetLocked: locked,
          inTime: null,
          outTime: null,
          hours: 0,
          isLunchDeducted: false,
          isDinnerDeducted: false,
        });
        claimsMap.set(da.employeeId, list);
      }
    }

    for (const oa of opAssignments) {
      if (!oa.operatorId) continue;
      const sId = oa.dailySheet?.supervisorId || '';
      const sName = oa.dailySheet?.supervisor?.fullName || oa.dailySheet?.supervisor?.username || 'Supervisor';
      const locked = Boolean(
        oa.dailySheet?.isLocked ||
        oa.dailySheet?.status === 'submitted' ||
        oa.dailySheet?.status === 'approved' ||
        oa.dailySheet?.operatorStatus === 'submitted' ||
        oa.dailySheet?.operatorStatus === 'approved'
      );
      const mCode = oa.equipment?.corporateEquipment?.standardEquipmentNumber;
      const list = claimsMap.get(oa.operatorId) || [];
      const existing = list.find(c => c.supervisorId === sId);
      if (existing) {
        if (locked) existing.isSheetLocked = true;
      } else {
        list.push({
          supervisorId: sId,
          supervisorName: sName,
          isSheetLocked: locked,
          inTime: null,
          outTime: null,
          hours: 0,
          isLunchDeducted: false,
          isDinnerDeducted: false,
          machineCode: mCode,
        });
        claimsMap.set(oa.operatorId, list);
      }
    }

    const formatted = employees.map((emp) => {
      const claims = claimsMap.get(emp.id) || [];
      const otherClaims = claims.filter((c) => c.supervisorId !== supervisorId);
      const lockedOtherClaim = otherClaims.find((c) => c.isSheetLocked);
      const otherClaim = lockedOtherClaim || otherClaims[0];
      const myClaim = claims.find((c) => c.supervisorId === supervisorId);

      const effectiveTg = emp.tradeGroup || emp.corporateEmployee.tradeGroup;
      const resolvedEmpType = effectiveTg?.employeeType || 'INTERNAL';
      const resolvedSkillLevel = effectiveTg?.skillLevel || 'SKILLED';
      const isInternal = !isExternalEmployeeType(resolvedEmpType) && !emp.businessPartnerId;

      return {
        id: emp.id,
        employeeCode: emp.corporateEmployee.employeeCode,
        callingName: emp.callingName || emp.corporateEmployee.fullName,
        fullName: emp.corporateEmployee.fullName,
        nicNo: emp.corporateEmployee.nicNo,
        tradeGroup: effectiveTg?.name || 'General labour',
        tradeGroupId: effectiveTg?.id,
        employeeType: resolvedEmpType,
        skillLevel: resolvedSkillLevel,
        businessPartner: isInternal ? 'Direct' : (emp.businessPartner?.name || 'Direct'),
        businessPartnerId: isInternal ? null : (emp.businessPartner?.id || null),
        businessPartnerCode: isInternal ? null : (emp.businessPartner?.code || null),
        isOperator: Boolean(emp.isOperator || emp.corporateEmployee.isOperator),
        isClaimed: Boolean(otherClaim),
        claimedSheetLocked: Boolean(otherClaim?.isSheetLocked),
        claimedBySupervisor: otherClaim?.supervisorName,
        claimedSupervisorId: otherClaim?.supervisorId,
        claimedInTime: otherClaim?.inTime || undefined,
        claimedOutTime: otherClaim?.outTime || undefined,
        claimedHours: otherClaim?.hours,
        claimedShifts: otherClaims,
        otherShiftLunchDeducted: otherClaims.some((c) => c.isLunchDeducted),
        otherShiftDinnerDeducted: otherClaims.some((c) => c.isDinnerDeducted),
        claimedMachineCodes: claims.map((c) => c.machineCode).filter(Boolean),
        claimedByMe: Boolean(myClaim),
      };
    });

    res.json(formatted);
  } catch (error) {
    console.error('Error fetching site employee pool:', error);
    res.status(500).json({ error: 'Failed to fetch site employee pool' });
  }
};

// 11. POST /api/employees/batch-enroll — Fast bulk enrollment of Corporate Master employees to Site (Local)
export const batchEnrollEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body.employees || req.body.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'employees array is required' });
      return;
    }

    const projectId = await resolveStrictProjectId(req);

    const codes = rawItems
      .map((item: any) => String(item.employeeCode || item.code || '').trim().toUpperCase())
      .filter(Boolean);

    if (codes.length === 0) {
      res.status(400).json({ error: 'No valid employee codes provided' });
      return;
    }

    // 1. Fetch matching corporate employees (with active site enrollments), BPs, and TradeGroups in parallel
    const [corpEmployees, allBp, allTg] = await Promise.all([
      prisma.mF_G_Employee.findMany({
        where: { employeeCode: { in: codes } },
        include: {
          tradeGroup: true,
          corporateBusinessPartner: true,
          currentProject: { select: { id: true, projectCode: true, projectName: true } },
          projectEmployees: {
            select: {
              projectId: true,
              status: true,
              callingName: true,
              dailyRate: true,
              hasSpecialRate: true,
              project: { select: { id: true, projectCode: true, projectName: true } },
            },
          },
        },
      }),
      prisma.mF_G_BusinessPartner.findMany({ select: { id: true, code: true, name: true } }),
      prisma.mF_G_TradeGroup.findMany({ select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } }),
    ]);

    const corpMap = new Map<string, (typeof corpEmployees)[0]>();
    for (const ce of corpEmployees) {
      corpMap.set(ce.employeeCode.toUpperCase(), ce);
    }

    const bpMap = new Map<string, string>();
    for (const bp of allBp) {
      bpMap.set(bp.id.toLowerCase().trim(), bp.id);
      bpMap.set(bp.code.toLowerCase().trim(), bp.id);
      bpMap.set(bp.name.toLowerCase().trim(), bp.id);
    }

    const tgByKey = new Map<string, (typeof allTg)[0]>();
    for (const tg of allTg) {
      tgByKey.set(tg.id.toLowerCase().trim(), tg);
      tgByKey.set(tg.name.toLowerCase().trim(), tg);
      tgByKey.set(tg.code.toLowerCase().trim(), tg);
    }

    const errors: Array<{ row: number; code: string; name?: string; field: string; reason: string; suggestion?: string }> = [];
    const seenCodes = new Set<string>();

    interface ValidEnrollOp {
      rowNum: number;
      code: string;
      corpEmp: (typeof corpEmployees)[0];
      callingName: string;
      resolvedTgId: string | null;
      resolvedBpId: string | null;
      empType: string;
      manualRate: number | null;
      existingSiteEmp?: (typeof corpEmployees)[0]['projectEmployees'][0];
      isOperator: boolean;
    }

    const validOps: ValidEnrollOp[] = [];

    // 2. Validate ALL rows first (strict ALL-OR-NOTHING: 0 rows written if any row fails)
    for (let i = 0; i < rawItems.length; i++) {
      const rowNum = i + 1;
      const item = rawItems[i] || {};
      const code = String(item.employeeCode || item.code || '').trim().toUpperCase();
      if (!code) {
        errors.push({
          row: rowNum,
          code: '',
          name: item.fullName || undefined,
          field: 'Employee Code',
          reason: 'Employee Code is required.',
          suggestion: 'Provide a valid Corporate Master employee code.',
        });
        continue;
      }
      if (seenCodes.has(code)) {
        errors.push({
          row: rowNum,
          code,
          name: item.fullName || undefined,
          field: 'Employee Code',
          reason: `Duplicate employee code '${code}' in batch.`,
          suggestion: 'Remove duplicate selections before importing.',
        });
        continue;
      }
      seenCodes.add(code);

      const corpEmp = corpMap.get(code);
      if (!corpEmp) {
        errors.push({
          row: rowNum,
          code,
          name: item.fullName || undefined,
          field: 'Employee Code',
          reason: `Employee '${code}' not found in Corporate Master.`,
          suggestion: 'Register the employee in Global Employee Master first.',
        });
        continue;
      }

      const tgNameOrCode = item.tradeGroup || item.trade || '';
      const resolvedTg =
        (corpEmp.tradeGroupId ? tgByKey.get(corpEmp.tradeGroupId.toLowerCase().trim()) : null) ||
        (tgNameOrCode ? tgByKey.get(tgNameOrCode.toLowerCase().trim()) : null) ||
        null;
      const resolvedTgId = resolvedTg?.id || corpEmp.tradeGroupId || null;

      const empType = resolvedTg?.employeeType || corpEmp.tradeGroup?.employeeType || 'INTERNAL';
      const isInternal = !isExternalEmployeeType(empType);

      // Guard server-side against silently double-enrolling an employee active at another site
      const activeOtherSite = corpEmp.projectEmployees.find(
        (pe) => pe.status === 'active' && pe.projectId !== projectId
      )?.project;
      const currentOtherSite =
        isInternal && corpEmp.currentProjectId && corpEmp.currentProjectId !== projectId
          ? corpEmp.currentProject
          : null;
      const conflictProject = activeOtherSite || currentOtherSite;
      if (conflictProject) {
        errors.push({
          row: rowNum,
          code,
          name: corpEmp.fullName,
          field: 'Current Site',
          reason: `Employee '${code}' is currently active in project '${conflictProject.projectCode}' (${conflictProject.projectName}). Use Employee Transfer instead.`,
          suggestion: isInternal
            ? `Submit a transfer request from '${conflictProject.projectCode}' instead of enrolling.`
            : `Deactivate/resign on '${conflictProject.projectCode}' or register under a new code if applicable.`,
        });
        continue;
      }

      const existingSiteEmp = corpEmp.projectEmployees.find((pe) => pe.projectId === projectId);
      const bpCodeOrName = isInternal
        ? ''
        : item.businessPartnerCode || item.businessPartnerName || item.businessPartner || '';
      const resolvedBpId = isInternal
        ? null
        : corpEmp.corporateBusinessPartnerId ||
          (bpCodeOrName ? bpMap.get(bpCodeOrName.toLowerCase().trim()) : null) ||
          null;

      // Preserve existing site callingName on re-enrollment when caller doesn't supply one explicitly
      const explicitCallingName = typeof item.callingName === 'string' ? item.callingName.trim() : '';
      const callingName =
        explicitCallingName ||
        existingSiteEmp?.callingName ||
        (corpEmp.fullName || 'Worker').trim().split(' ')[0] ||
        'Worker';
      const itemRateNum = Number(item.dailyRate);
      const isOperator =
        item.isOperator !== undefined
          ? Boolean(item.isOperator === true || item.isOperator === 'true')
          : corpEmp.isOperator;

      validOps.push({
        rowNum,
        code,
        corpEmp,
        callingName,
        resolvedTgId,
        resolvedBpId,
        empType,
        manualRate: Number.isFinite(itemRateNum) && itemRateNum > 0 ? itemRateNum : null,
        existingSiteEmp,
        isOperator,
      });
    }

    if (errors.length > 0) {
      res.status(422).json({
        success: false,
        committed: false,
        error: `Import rejected: ${errors.length} error(s) found. No employees were enrolled.`,
        total: rawItems.length,
        enrolledCount: 0,
        failedCount: errors.length,
        errors,
      });
      return;
    }

    // Pre-resolve trade rates (read-only) before opening the write transaction
    const rateByTgId = new Map<string, number | null>();
    const uniqueTgIds = Array.from(new Set(validOps.map((op) => op.resolvedTgId || '')));
    await Promise.all(
      uniqueTgIds.map(async (tgKey) => {
        rateByTgId.set(tgKey, await resolveProjectTradeRate(projectId, tgKey || null));
      })
    );

    const toCreate: any[] = [];
    const toUpdate: Array<{ corporateEmployeeId: string; data: any }> = [];

    for (const op of validOps) {
      const projectRate = rateByTgId.get(op.resolvedTgId || '') ?? null;
      const { dailyRate, hasSpecialRate } = computeInitialSiteRate({
        employeeType: op.empType,
        projectTradeRate: projectRate,
        manualRate: op.manualRate,
        corporateRate:
          op.corpEmp.dailyRate !== null && op.corpEmp.dailyRate !== undefined
            ? Number(op.corpEmp.dailyRate)
            : null,
        existingSiteRate:
          op.existingSiteEmp?.dailyRate !== null && op.existingSiteEmp?.dailyRate !== undefined
            ? Number(op.existingSiteEmp.dailyRate)
            : null,
        existingHasSpecialRate: Boolean(op.existingSiteEmp?.hasSpecialRate),
      });

      const payload = {
        callingName: op.callingName,
        dailyRate,
        hasSpecialRate,
        tradeGroupId: op.resolvedTgId,
        businessPartnerId: op.resolvedBpId,
        isOperator: op.isOperator,
        status: 'active',
      };

      if (op.existingSiteEmp) {
        toUpdate.push({ corporateEmployeeId: op.corpEmp.id, data: payload });
      } else {
        toCreate.push({
          projectId,
          corporateEmployeeId: op.corpEmp.id,
          ...payload,
        });
      }
    }

    await prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < toCreate.length; i += 500) {
          await tx.mF_P_Employee.createMany({ data: toCreate.slice(i, i + 500) });
        }
        for (const upd of toUpdate) {
          await tx.mF_P_Employee.update({
            where: {
              projectId_corporateEmployeeId: {
                projectId,
                corporateEmployeeId: upd.corporateEmployeeId,
              },
            },
            data: upd.data,
          });
        }
      },
      { maxWait: 10000, timeout: 60000 }
    );

    res.json({
      success: true,
      committed: true,
      total: rawItems.length,
      enrolledCount: validOps.length,
      failedCount: 0,
      errors: [],
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error in batchEnrollEmployees:', error);
    res.status(500).json({ error: error.message || 'Failed to batch enroll employees' });
  }
};

// 12. GET /api/employees/trade-rates — Fetch active project's 4-rate Price Model
export const getCurrentProjectTradeRates = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (await getDefaultTenantId());
    if (!projectId) {
      res.status(400).json({ error: 'Project context is required' });
      return;
    }

    const [project, priceModel, internalRates] = await Promise.all([
      prisma.mF_P_Project.findUnique({
        where: { id: projectId },
        select: { id: true, projectCode: true, projectName: true, currency: true },
      }),
      prisma.mF_P_TradeRate.findUnique({
        where: { projectId },
      }),
      getProjectInternalTradeRatesList(projectId),
    ]);

    res.json({
      projectId,
      project,
      rate: {
        id: priceModel?.id || null,
        projectId,
        supplySkilledRate: priceModel ? Number(priceModel.supplySkilledRate) : 0,
        supplyUnskilledRate: priceModel ? Number(priceModel.supplyUnskilledRate) : 0,
        foreignSkilledRate: priceModel ? Number(priceModel.foreignSkilledRate) : 0,
        foreignUnskilledRate: priceModel ? Number(priceModel.foreignUnskilledRate) : 0,
        updatedAt: priceModel?.updatedAt || null,
      },
      internalRates,
    });
  } catch (error: any) {
    console.error('Error fetching current project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch project trade rates' });
  }
};

// 13. PUT /api/employees/employees/trade-rates — Save active project's 4-rate Price Model
export const upsertCurrentProjectTradeRates = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const validation = await validateProjectTradeRatesPayload(projectId, req.body);
    if (!validation.valid) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const syncValidation = validateTimeEntrySyncOptions(req.body);
    if (!syncValidation.valid) {
      res.status(syncValidation.status).json({ error: syncValidation.error });
      return;
    }

    const { savedCount, updatedEmployeesCount, updatedTimeEntriesCount } = await saveProjectTradeRatesAndSyncEmployees(
      projectId,
      validation.data,
      syncValidation.options
    );

    res.json({
      success: true,
      count: savedCount,
      updatedEmployeesCount,
      updatedTimeEntriesCount,
      message: 'Project price model saved successfully',
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error saving current project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save project trade rates' });
  }
};


// 2. Internal Trade Rates Controller (PUT /employees/internal-trade-rates)

export const UpdateInternalTreadeRate = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const validation = await validateInternalTradeRatesPayload(projectId, req.body);
    if (!validation.valid) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const syncValidation = validateTimeEntrySyncOptions(req.body);
    if (!syncValidation.valid) {
      res.status(syncValidation.status).json({ error: syncValidation.error });
      return;
    }

    const { savedCount, updatedEmployeesCount, updatedTimeEntriesCount } =
      await saveInternalTradeRatesAndSyncEmployees(
        projectId,
        validation.internalRates,
        syncValidation.options
      );

    res.json({
      success: true,
      count: savedCount,
      updatedEmployeesCount,
      updatedTimeEntriesCount,
      message: 'Internal project trade rates saved successfully',
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error saving internal project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save internal project trade rates' });
  }
};

// 3. External Trade Rates Controller (PUT /employees/supply-trade-rates)
export const upsertSupplyAndForingTradeRate = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const validation = await validateExternalTradeRatesPayload(projectId, req.body);
    if (!validation.valid) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const syncValidation = validateTimeEntrySyncOptions(req.body);
    if (!syncValidation.valid) {
      res.status(syncValidation.status).json({ error: syncValidation.error });
      return;
    }

    const { savedCount, updatedEmployeesCount, updatedTimeEntriesCount } =
      await saveExternalTradeRatesAndSyncEmployees(
        projectId,
        validation.data,
        syncValidation.options
      );

    res.json({
      success: true,
      count: savedCount,
      updatedEmployeesCount,
      updatedTimeEntriesCount,
      message: 'Supply & foreign project trade rates saved successfully',
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error saving supply project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save supply project trade rates' });
  }
};

// ── Head Office Direct Registration Excel Email Dispatch ─────────────────────

function buildAbsoluteDocumentUrl(req: Request, rawUrl?: string | null): string | null {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const configuredBase = (process.env.BACKEND_URL || process.env.PUBLIC_API_URL || '').trim().replace(/\/+$/, '');
  if (configuredBase) {
    return `${configuredBase}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto || req.protocol || 'http';
  const host = req.get('host');
  if (host) {
    return `${proto}://${host}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }
  return trimmed;
}

function mapSiteEmployeeForHoDispatch(emp: any, project: { projectCode: string; projectName: string }, req: Request) {
  const corp = emp.corporateEmployee || {};
  const effectiveTg = emp.tradeGroup || corp.tradeGroup || null;
  const employeeType = effectiveTg?.employeeType || 'INTERNAL';
  const skillLevel = effectiveTg?.skillLevel || 'SKILLED';
  const isExternal = isExternalEmployeeType(employeeType);
  const effectiveBp = isExternal ? (emp.businessPartner || corp.corporateBusinessPartner || null) : null;

  return {
    id: emp.id,
    corporateEmployeeId: emp.corporateEmployeeId,
    employeeCode: corp.employeeCode || emp.id,
    fullName: corp.fullName || emp.callingName || '',
    callingName: emp.callingName || corp.fullName || '',
    nicNo: corp.nicNo || '',
    epfNo: corp.epfNo || null,
    tradeGroupCode: effectiveTg?.code || '',
    tradeGroupName: effectiveTg?.name || 'General Labour',
    employeeType,
    skillLevel,
    isExternal,
    businessPartnerCode: effectiveBp?.code || null,
    businessPartnerName: effectiveBp?.name || null,
    dailyRate: emp.dailyRate !== null && emp.dailyRate !== undefined ? Number(emp.dailyRate) : 0,
    isOperator: Boolean(emp.isOperator ?? corp.isOperator ?? false),
    registeredAt: corp.createdAt || new Date(),
    documentUrl: buildAbsoluteDocumentUrl(req, corp.documentUrl),
    rawDocumentUrl: corp.documentUrl || null,
    projectCode: project.projectCode,
    projectName: project.projectName,
  };
}

// GET /api/employees/ho-dispatch-pending — Unsent direct-registered workers grouped by Internal / External
export const getPendingHoDispatchEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const [project, records] = await Promise.all([
      prisma.mF_P_Project.findUnique({
        where: { id: projectId },
        select: { id: true, projectCode: true, projectName: true },
      }),
      prisma.mF_P_Employee.findMany({
        where: {
          projectId,
          corporateEmployee: {
            isDirectRegistered: true,
            hoEmailSentAt: null,
          },
        },
        select: {
          id: true,
          corporateEmployeeId: true,
          callingName: true,
          dailyRate: true,
          isOperator: true,
          tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
          businessPartner: { select: { id: true, code: true, name: true, status: true } },
          corporateEmployee: {
            select: {
              employeeCode: true,
              fullName: true,
              nicNo: true,
              epfNo: true,
              isOperator: true,
              documentUrl: true,
              createdAt: true,
              tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
              corporateBusinessPartner: { select: { id: true, code: true, name: true, status: true } },
            },
          },
        },
        orderBy: { corporateEmployee: { createdAt: 'desc' } },
      }),
    ]);

    const projInfo = {
      projectCode: project?.projectCode || 'SITE',
      projectName: project?.projectName || 'Project Site',
    };

    const items = records.map((rec) => mapSiteEmployeeForHoDispatch(rec, projInfo, req));
    const internal = items.filter((item) => !item.isExternal);
    const external = items.filter((item) => item.isExternal);

    res.json({
      items,
      internal,
      external,
      total: items.length,
      internalCount: internal.length,
      externalCount: external.length,
      config: {
        internalEmailConfigured: Boolean((process.env.HO_INTERNAL_LABOR_EMAIL || '').trim()),
        externalEmailConfigured: Boolean((process.env.HO_EXTERNAL_LABOR_EMAIL || '').trim()),
        smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
      },
    });
  } catch (error: any) {
    console.error('Error fetching pending HO dispatch employees:', error);
    res.status(500).json({ error: error?.message || 'Failed to load pending Head Office dispatch records' });
  }
};

// POST /api/employees/send-to-ho — Email unsent direct-registered workers as Internal & External Excel attachments
export const sendDirectRegisteredEmployeesToHO = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const requestedIds = Array.isArray(req.body?.employeeIds)
      ? req.body.employeeIds.map((id: any) => String(id || '').trim()).filter(Boolean)
      : [];

    const [project, submitter] = await Promise.all([
      prisma.mF_P_Project.findUnique({
        where: { id: projectId },
        select: { id: true, projectCode: true, projectName: true },
      }),
      req.user?.userId
        ? prisma.mF_P_User.findUnique({
            where: { id: req.user.userId },
            select: { fullName: true, username: true },
          })
        : Promise.resolve(null),
    ]);

    const projInfo = {
      projectCode: project?.projectCode || 'SITE',
      projectName: project?.projectName || 'Project Site',
    };

    const records = await prisma.mF_P_Employee.findMany({
      where: {
        projectId,
        ...(requestedIds.length > 0 ? { id: { in: requestedIds } } : {}),
        corporateEmployee: {
          isDirectRegistered: true,
          hoEmailSentAt: null,
        },
      },
      select: {
        id: true,
        corporateEmployeeId: true,
        callingName: true,
        dailyRate: true,
        isOperator: true,
        tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
        businessPartner: { select: { id: true, code: true, name: true, status: true } },
        corporateEmployee: {
          select: {
            employeeCode: true,
            fullName: true,
            nicNo: true,
            epfNo: true,
            isOperator: true,
            documentUrl: true,
            createdAt: true,
            tradeGroup: { select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } },
            corporateBusinessPartner: { select: { id: true, code: true, name: true, status: true } },
          },
        },
      },
      orderBy: { corporateEmployee: { employeeCode: 'asc' } },
    });

    if (records.length === 0) {
      res.status(400).json({ error: 'No unsent direct-registered employees found to send to Head Office.' });
      return;
    }

    const mapped = records.map((rec) => mapSiteEmployeeForHoDispatch(rec, projInfo, req));
    const internalItems = mapped.filter((i) => !i.isExternal);
    const externalItems = mapped.filter((i) => i.isExternal);

    const internalEmail = (process.env.HO_INTERNAL_LABOR_EMAIL || '').trim();
    const externalEmail = (process.env.HO_EXTERNAL_LABOR_EMAIL || '').trim();
    const dateStamp = new Date().toISOString().split('T')[0];
    const submittedBy = submitter?.fullName || submitter?.username || undefined;
    const now = new Date();

    const errors: string[] = [];
    let sentCount = 0;

    const toExportRow = (item: (typeof mapped)[number]): DirectRegistrationExportRow => ({
      projectCode: item.projectCode,
      projectName: item.projectName,
      employeeCode: item.employeeCode,
      fullName: item.fullName,
      callingName: item.callingName,
      nicNo: item.nicNo,
      epfNo: item.epfNo,
      tradeGroupCode: item.tradeGroupCode,
      tradeGroupName: item.tradeGroupName,
      employeeType: item.employeeType,
      skillLevel: item.skillLevel,
      businessPartnerCode: item.businessPartnerCode,
      businessPartnerName: item.businessPartnerName,
      dailyRate: item.dailyRate,
      isOperator: item.isOperator,
      registeredAt: item.registeredAt,
      documentUrl: item.documentUrl,
    });

    const internalResult: { count: number; sent: boolean; mock?: boolean; error?: string } = {
      count: internalItems.length,
      sent: false,
    };
    const externalResult: { count: number; sent: boolean; mock?: boolean; error?: string } = {
      count: externalItems.length,
      sent: false,
    };

    if (internalItems.length > 0) {
      if (!internalEmail) {
        const msg = 'HO_INTERNAL_LABOR_EMAIL is not configured in backend environment (.env).';
        internalResult.error = msg;
        errors.push(`Internal labors (${internalItems.length}): ${msg}`);
      } else {
        const excelBuffer = await buildDirectRegistrationExcelBuffer({
          category: 'INTERNAL',
          projectCode: projInfo.projectCode,
          projectName: projInfo.projectName,
          rows: internalItems.map(toExportRow),
          generatedAt: now,
        });
        const excelFilename = `${projInfo.projectCode}_Internal_Labors_${dateStamp}.xlsx`;
        const emailOutcome = await sendDirectRegistrationHOEmail({
          to: internalEmail,
          category: 'INTERNAL',
          projectCode: projInfo.projectCode,
          projectName: projInfo.projectName,
          recordCount: internalItems.length,
          excelFilename,
          excelBuffer,
          submittedBy,
          previewRows: internalItems.map((i) => ({
            employeeCode: i.employeeCode,
            fullName: i.fullName,
            nicNo: i.nicNo,
            tradeGroupName: i.tradeGroupName,
          })),
        });

        if (emailOutcome.success) {
          await prisma.mF_G_Employee.updateMany({
            where: { id: { in: internalItems.map((i) => i.corporateEmployeeId) } },
            data: { hoEmailSentAt: now },
          });
          internalResult.sent = true;
          internalResult.mock = emailOutcome.mock;
          sentCount += internalItems.length;
        } else {
          const msg = emailOutcome.error || 'Failed to send Internal labors email.';
          internalResult.error = msg;
          errors.push(`Internal labors (${internalItems.length}): ${msg}`);
        }
      }
    }

    if (externalItems.length > 0) {
      if (!externalEmail) {
        const msg = 'HO_EXTERNAL_LABOR_EMAIL is not configured in backend environment (.env).';
        externalResult.error = msg;
        errors.push(`External labors (${externalItems.length}): ${msg}`);
      } else {
        const excelBuffer = await buildDirectRegistrationExcelBuffer({
          category: 'EXTERNAL',
          projectCode: projInfo.projectCode,
          projectName: projInfo.projectName,
          rows: externalItems.map(toExportRow),
          generatedAt: now,
        });
        const excelFilename = `${projInfo.projectCode}_External_Labors_${dateStamp}.xlsx`;
        const emailOutcome = await sendDirectRegistrationHOEmail({
          to: externalEmail,
          category: 'EXTERNAL',
          projectCode: projInfo.projectCode,
          projectName: projInfo.projectName,
          recordCount: externalItems.length,
          excelFilename,
          excelBuffer,
          submittedBy,
          previewRows: externalItems.map((i) => ({
            employeeCode: i.employeeCode,
            fullName: i.fullName,
            nicNo: i.nicNo,
            tradeGroupName: i.tradeGroupName,
            businessPartnerName: i.businessPartnerName,
          })),
        });

        if (emailOutcome.success) {
          await prisma.mF_G_Employee.updateMany({
            where: { id: { in: externalItems.map((i) => i.corporateEmployeeId) } },
            data: { hoEmailSentAt: now },
          });
          externalResult.sent = true;
          externalResult.mock = emailOutcome.mock;
          sentCount += externalItems.length;
        } else {
          const msg = emailOutcome.error || 'Failed to send External labors email.';
          externalResult.error = msg;
          errors.push(`External labors (${externalItems.length}): ${msg}`);
        }
      }
    }

    const totalExpected = mapped.length;
    if (sentCount === 0 && errors.length > 0) {
      res.status(500).json({
        success: false,
        error: errors.join(' | '),
        sentCount: 0,
        results: { internal: internalResult, external: externalResult },
        errors,
      });
      return;
    }

    const partial = sentCount > 0 && sentCount < totalExpected;
    res.json({
      success: true,
      partial,
      sentCount,
      totalCount: totalExpected,
      results: { internal: internalResult, external: externalResult },
      errors,
      message: partial
        ? `Sent ${sentCount} of ${totalExpected} worker(s). Some groups failed: ${errors.join(' | ')}`
        : `Successfully emailed ${sentCount} worker(s) to Head Office.`,
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error sending direct-registered employees to HO:', error);
    res.status(500).json({ error: error?.message || 'Failed to send employee details to Head Office' });
  }
};
