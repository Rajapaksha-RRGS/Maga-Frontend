import { Request, Response } from 'express';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId } from '../utils/tenantHelper';
import {
  isExternalEmployeeType,
  isPriceModelEmployeeType,
  pickRateFromPriceModel,
  resolveProjectTradeRate,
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
  getEffectiveCorporateEmployeeIdsForSite,
  getTransfersByCorporateIds,
  isEmployeeEffectiveOnSiteForDate,
} from '../utils/transferEffectiveHelper';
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
  corporateEmployee: {
    select: {
      employeeCode: true,
      fullName: true,
      nicNo: true,
      epfNo: true,
      isOperator: true,
      documentUrl: true,
      status: true,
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

  const isEmployeeActive = emp.status === 'active' && corp.status === 'active';
  const isPartnerActive = !effectiveBusinessPartner || effectiveBusinessPartner.status === 'active';
  const isPayable = isEmployeeActive && isPartnerActive;

  let payrollStatus = 'PAYABLE';
  let lockReason: string | null = null;
  if (!isPayable) {
    payrollStatus = 'HOLD_PENDING_HO_APPROVAL';
    if (!isEmployeeActive && !isPartnerActive) {
      lockReason = 'Both Employee and Business Partner are pending Head Office Super Admin approval';
    } else if (!isEmployeeActive) {
      lockReason = 'Employee dossier is pending Head Office Super Admin approval';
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
    corporateStatus: corp.status || 'active',
    documentUrl: corp.documentUrl || null,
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
    isApproved: isEmployeeActive && isPartnerActive,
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

      // If status filter is passed with date, allow active or transferred employees who were valid on that date
      if (status && status !== 'all') {
        where.status = { in: ['active', 'transferred', 'inactive'] };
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
      where.OR = [
        { callingName: { contains: q, mode: 'insensitive' } },
        {
          corporateEmployee: {
            OR: [
              { fullName: { contains: q, mode: 'insensitive' } },
              { employeeCode: { contains: q, mode: 'insensitive' } },
              { nicNo: { contains: q, mode: 'insensitive' } },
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const targetStatus = status || (isSiteWalkIn ? 'pending_approval' : 'active');

    // Retrieve Project Code for provisional sequence prefix
    const projRecord = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: { projectCode: true },
    });
    const projCode = projRecord?.projectCode || 'SITE';

    let cleanCode = employeeCode?.trim();
    if (!cleanCode) {
      if (targetStatus === 'pending_approval') {
        const empCount = await prisma.mF_G_Employee.count();
        cleanCode = `${projCode}-TMP-${String(empCount + 1).padStart(3, '0')}`;
      } else {
        cleanCode = `EMP${Date.now().toString().slice(-4)}`;
      }
    }
    const cleanNic = String(nicNo).trim().toUpperCase();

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
      // 1. Ensure Corporate Employee exists
      let corpEmp = await tx.mF_G_Employee.findFirst({
        where: {
          OR: [{ employeeCode: cleanCode }, { nicNo: cleanNic }],
        },
      });

      if (!corpEmp) {
        corpEmp = await tx.mF_G_Employee.create({
          data: {
            employeeCode: cleanCode,
            fullName: fullName?.trim() || callingName.trim(),
            nicNo: cleanNic,
            epfNo: epfNo?.trim() || null,
            dailyRate: !isPriceModelEmployeeType(resolvedType) && parsedManualRate > 0 ? parsedManualRate : null,
            isOperator: isOperatorBool,
            tradeGroupId: resolvedTradeGroupId,
            corporateBusinessPartnerId: finalBpId,
            documentUrl: documentUrl?.trim() || null,
            status: targetStatus,
          },
        });
      } else if (documentUrl) {
        corpEmp = await tx.mF_G_Employee.update({
          where: { id: corpEmp.id },
          data: { documentUrl: documentUrl.trim() },
        });
      }

      const projectRate = isPriceModelEmployeeType(resolvedType)
        ? await resolveProjectTradeRate(projectId, resolvedTradeGroupId)
        : null;
      const resolvedSiteRate = isPriceModelEmployeeType(resolvedType)
        ? (projectRate ?? (parsedManualRate > 0 ? parsedManualRate : 0))
        : (parsedManualRate > 0 ? parsedManualRate : Number(corpEmp.dailyRate || 0));

      // 2. Create Site Employee enrollment
      const siteEmp = await tx.mF_P_Employee.create({
        data: {
          projectId,
          corporateEmployeeId: corpEmp.id,
          callingName: callingName.trim(),
          dailyRate: resolvedSiteRate,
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
    console.error('Error creating employee:', error);
    if (error.code === 'P2002') {
      res.status(409).json({ error: 'Employee already exists in this project' });
      return;
    }
    res.status(500).json({ error: 'Failed to create employee' });
  }
};

// 4. PUT /api/employees/:id — Update employee
export const updateEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const {
      callingName,
      dailyRate,
      resetToTradeGroupRate,
      isOperator,
      status,
      tradeGroup,
      tradeGroupId: bodyTradeGroupId,
      businessPartnerId,
      businessPartnerName,
    } = req.body || {};

    const existing = await prisma.mF_P_Employee.findUnique({
      where: { id },
      select: {
        id: true,
        projectId: true,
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
    // corporate master fields (employeeCode, fullName, nicNo, epfNo) stay protected in MF_G_Employee.
    const hasSiteUpdates = Object.keys(updateData).length > 0;
    const refreshed = hasSiteUpdates
      ? await prisma.mF_P_Employee.update({
          where: { id },
          data: updateData,
          select: employeeSelectOptimized,
        })
      : await prisma.mF_P_Employee.findUnique({
          where: { id },
          select: employeeSelectOptimized,
        });

    res.json(formatEmployee(refreshed));
  } catch (error: any) {
    console.error('Error updating employee:', error);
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

// 6. DELETE /api/employees/:id — Delete or soft-deactivate
export const deleteEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);

    const [assignmentsCount, opAssignmentsCount, entriesCount] = await Promise.all([
      prisma.mF_OP_DailyAssignment.count({ where: { employeeId: id } }),
      prisma.mF_OP_DailyEquipmentAssignment.count({ where: { operatorId: id } }),
      prisma.mF_OP_TimeEntry.count({ where: { employeeId: id } }),
    ]);

    const totalUsage = assignmentsCount + opAssignmentsCount + entriesCount;
    if (totalUsage > 0) {
      await prisma.mF_P_Employee.update({
        where: { id },
        data: { status: 'inactive' },
      });
      res.json({ message: 'Employee deactivated successfully (has operational history)' });
      return;
    }

    await prisma.mF_P_Employee.delete({
      where: { id },
    });

    res.json({ message: 'Employee deleted successfully' });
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

    const nics = items.map((i: any) => i.nicNo).filter(Boolean) as string[];
    const codes = items.map((i: any) => i.code).filter(Boolean) as string[];

    const existingEmployees = await prisma.mF_P_Employee.findMany({
      where: {
        OR: [
          nics.length > 0 ? { corporateEmployee: { nicNo: { in: nics } } } : undefined,
          codes.length > 0 ? { corporateEmployee: { employeeCode: { in: codes } } } : undefined,
        ].filter(Boolean) as any,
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
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const resultMap: Record<
      string,
      {
        status: 'in_current_site' | 'in_other_site' | 'available';
        currentSiteName?: string;
        currentSiteCode?: string;
        currentTenantId?: string;
        employeeId?: string;
      }
    > = {};

    for (const item of items) {
      const matches = existingEmployees.filter(
        (emp) =>
          (item.nicNo && emp.corporateEmployee.nicNo === item.nicNo) ||
          (item.code && emp.corporateEmployee.employeeCode === item.code)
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
        };
      } else if (inOther) {
        resultMap[item.code] = {
          status: 'in_other_site',
          currentSiteName: inOther.project?.projectName || `Site ${inOther.project?.subdomain}`,
          currentSiteCode: inOther.project?.projectCode || inOther.project?.subdomain,
          currentTenantId: inOther.projectId,
          employeeId: inOther.id,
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

// 8. POST /api/employees/transfer — Transfer employee between projects
export const transferEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const targetProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.targetTenantId ||
      req.body.targetProjectId ||
      (await getDefaultTenantId());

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

    const cleanCode = employeeCode?.trim();
    const cleanNic = nicNo.trim();

    // 1. Find corporate employee
    let corpEmp = await prisma.mF_G_Employee.findFirst({
      where: {
        OR: [
          { nicNo: cleanNic },
          cleanCode ? { employeeCode: cleanCode } : undefined,
        ].filter(Boolean) as any,
      },
    });

    if (!corpEmp) {
      res.status(404).json({ error: 'Corporate employee not found. Transfer requires an existing Corporate Master record.' });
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

    // 3. Perform transfer atomically
    const result = await prisma.$transaction(async (tx) => {
      // Deactivate in previous site
      if (prevSiteEmp) {
        await tx.mF_P_Employee.update({
          where: { id: prevSiteEmp.id },
          data: { status: 'inactive' },
        });
      }

      const transferDate = req.body.startDate ? new Date(req.body.startDate) : new Date();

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

      // Resolve business partner and trade group for target site
      const targetBpId = businessPartnerName
        ? await resolveOrCreateBusinessPartner(targetProjectId, { name: businessPartnerName })
        : corpEmp.corporateBusinessPartnerId || null;
      const targetTradeGroupId = (await resolveTradeGroup(tradeGroup)) || corpEmp.tradeGroupId;

      // Resolve daily rate: explicit input -> corporate employee rate -> project trade rate (no silent 1400 default)
      let resolvedSiteDailyRate: number | null = null;
      if (dailyRate !== undefined && dailyRate !== null && String(dailyRate).trim() !== '') {
        const parsed = parseFloat(String(dailyRate));
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw Object.assign(new Error('Daily rate must be a valid number greater than 0'), { statusCode: 400 });
        }
        resolvedSiteDailyRate = parsed;
      } else if (corpEmp.dailyRate !== null && Number(corpEmp.dailyRate) > 0) {
        resolvedSiteDailyRate = Number(corpEmp.dailyRate);
      } else {
        const effectiveTgId = targetTradeGroupId || corpEmp.tradeGroupId;
        const tradeRate = await resolveProjectTradeRate(targetProjectId, effectiveTgId);
        if (tradeRate !== null && tradeRate > 0) {
          resolvedSiteDailyRate = tradeRate;
        }
      }

      if (resolvedSiteDailyRate === null || resolvedSiteDailyRate <= 0) {
        throw Object.assign(
          new Error('Daily rate is required. Please configure a Project Trade Rate or provide a valid daily rate.'),
          { statusCode: 400 }
        );
      }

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
    });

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
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const dateStr = req.query.date as string;
    const supervisorId = req.query.supervisorId as string;
    const typeFilter = req.query.type as 'labor' | 'operator' | 'all';
    
    let targetDate = (() => {
      const now = new Date();
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    })();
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

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const codes = rawItems
      .map((item: any) => String(item.employeeCode || item.code || '').trim().toUpperCase())
      .filter(Boolean);

    if (codes.length === 0) {
      res.status(400).json({ error: 'No valid employee codes provided' });
      return;
    }

    // 1. Fetch matching corporate employees, BPs, and TradeGroups in parallel
    const [corpEmployees, allBp, allTg] = await Promise.all([
      prisma.mF_G_Employee.findMany({
        where: { employeeCode: { in: codes } },
        include: { tradeGroup: true, corporateBusinessPartner: true },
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

    let enrolledCount = 0;
    const errors: Array<{ code: string; reason: string }> = [];

    // 2. Perform high-speed parallel site upserts across the connection pool (no 5s transaction timeout!)
    const enrollPromises = rawItems.map(async (item: any) => {
      const code = String(item.employeeCode || item.code || '').trim().toUpperCase();
      const corpEmp = corpMap.get(code);

      if (!corpEmp) {
        errors.push({ code, reason: `Employee '${code}' not found in Corporate Master.` });
        return;
      }

      const tgNameOrCode = item.tradeGroup || item.trade || '';
      const resolvedTg =
        (corpEmp.tradeGroupId ? tgByKey.get(corpEmp.tradeGroupId.toLowerCase().trim()) : null) ||
        (tgNameOrCode ? tgByKey.get(tgNameOrCode.toLowerCase().trim()) : null) ||
        null;
      const resolvedTgId = resolvedTg?.id || corpEmp.tradeGroupId || null;

      const empType = resolvedTg?.employeeType || corpEmp.tradeGroup?.employeeType || 'INTERNAL';
      const isInternal = !isExternalEmployeeType(empType);
      const bpCodeOrName = isInternal ? '' : (item.businessPartnerCode || item.businessPartnerName || item.businessPartner || '');
      const resolvedBpId = isInternal
        ? null
        : (corpEmp.corporateBusinessPartnerId || (bpCodeOrName ? bpMap.get(bpCodeOrName.toLowerCase().trim()) : null) || null);

      const callingName = (item.callingName || corpEmp.fullName || 'Worker').trim().split(' ')[0] || 'Worker';
      const projectRate = isPriceModelEmployeeType(empType)
        ? await resolveProjectTradeRate(projectId, resolvedTgId)
        : null;
      const dailyRate = isPriceModelEmployeeType(empType)
        ? (projectRate ?? (Number(corpEmp.dailyRate || item.dailyRate) || 0))
        : (Number(corpEmp.dailyRate || item.dailyRate) || 0);

      const isOperator =
        item.isOperator !== undefined
          ? Boolean(item.isOperator === true || item.isOperator === 'true')
          : corpEmp.isOperator;

      await prisma.mF_P_Employee.upsert({
        where: {
          projectId_corporateEmployeeId: {
            projectId,
            corporateEmployeeId: corpEmp.id,
          },
        },
        update: {
          callingName,
          dailyRate,
          tradeGroupId: resolvedTgId,
          businessPartnerId: resolvedBpId,
          isOperator,
          status: 'active',
        },
        create: {
          projectId,
          corporateEmployeeId: corpEmp.id,
          callingName,
          dailyRate,
          tradeGroupId: resolvedTgId,
          businessPartnerId: resolvedBpId,
          isOperator,
          status: 'active',
        },
      });

      enrolledCount++;
    });

    await Promise.all(enrollPromises);

    res.json({
      success: true,
      total: rawItems.length,
      enrolledCount,
      failedCount: errors.length,
      errors,
    });
  } catch (error: any) {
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
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.body?.projectId as string) ||
      (await getDefaultTenantId());
    if (!projectId) {
      res.status(400).json({ error: 'Project context is required' });
      return;
    }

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
    console.error('Error saving current project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save project trade rates' });
  }
};


// 2. Internal Trade Rates Controller (PUT /employees/internal-trade-rates)

export const UpdateInternalTreadeRate = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.body?.projectId as string) ||
      (await getDefaultTenantId());
    if (!projectId) {
      res.status(400).json({ error: 'Project context is required' });
      return;
    }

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
    console.error('Error saving internal project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save internal project trade rates' });
  }
};

// 3. External Trade Rates Controller (PUT /employees/supply-trade-rates)
export const upsertSupplyAndForingTradeRate = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.body?.projectId as string) ||
      (await getDefaultTenantId());
    if (!projectId) {
      res.status(400).json({ error: 'Project context is required' });
      return;
    }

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
    console.error('Error saving supply project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save supply project trade rates' });
  }
};
