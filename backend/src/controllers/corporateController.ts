import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { EmployeeType, SkillLevel } from '@prisma/client';
import prisma from '../config/prisma';
import { invalidateTenantResolutionCache } from '../middleware/tenantMiddleware';
import ExcelJS from 'exceljs';
import { classifyActivityCode, normalizeActivityCode } from '../utils/activityCodeHelper';
import { parseActivityCodeFile } from '../services/activityCodeExcelService';
import {
  normalizeNic,
  getNicVariants,
  getCanonicalNic,
  isScientificNotationNic,
  validateNicOrPassport,
  findNicConflict,
  pickNicConflictFromOwners,
  formatNicConflictMessage,
  type ExistingNicOwner,
} from '../utils/nicHelper';
import {
  buildHrTransferExcelBuffer,
  type HrTransferExportRow,
} from '../utils/hoExcelBuilder';
import {
  normalizeEmployeeType,
  normalizeSkillLevel,
  isExternalEmployeeType,
  isExternalWorkerType,
  isTransferableEmployeeType,
  isPriceModelEmployeeType,
  resolveProjectTradeRate,
  resolveSiteEmployeeDailyRate,
  computeInitialSiteRate,
  validateProjectTradeRatesPayload,
  saveProjectTradeRatesAndSyncEmployees,
  validateTimeEntrySyncOptions,
  getProjectInternalTradeRatesList,
} from '../utils/tradeRateHelper';
import {
  getColomboTodayUtc,
  normalizeToUtcDate,
  parseIsoDateParam,
  syncDueScheduledTransfers,
  reconcileProvisionalEntriesOnTransferApproved,
  reconcileProvisionalEntriesOnTransferRejected,
} from '../utils/transferEffectiveHelper';
import {
  validateInternalTradeRatesPayload,
  saveInternalTradeRatesAndSyncEmployees,
} from '../utils/internalTradeRateHelper';
import {
  validateExternalTradeRatesPayload,
  saveExternalTradeRatesAndSyncEmployees,
} from '../utils/externalTradeRateHelper';
import {
  sendTransferRequestedEmail,
  sendTransferApprovedEmail,
  sendTransferRejectedEmail,
  sendTransferCancelledEmail,
  sendHrTransferBatchEmail,
  verifyTransferTokenPayload,
} from '../services/emailService';

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  let pw = 'ERP@';
  for (let i = 0; i <= 4; i++) pw += chars[Math.floor(Math.random() * chars.length)];
  return pw;
}

export interface SimpleProjectRef {
  id: string;
  projectCode: string;
  projectName: string;
  subdomain: string;
  email?: string | null;
  projectManager?: string | null;
}

export const PROJECT_FIELD_ALIASES = [
  'currentWorkingProject',
  'current_working_project',
  'curantworking project',
  'curantworkingproject',
  'curant working project',
  'subdomain',
  'subdomainName',
  'subdomain_name',
  'subdomain name',
  'sub domain',
  'sub_domain',
  'currentProject',
  'current_project',
  'workingProject',
  'working_project',
  'projectCode',
  'project_code',
  'projectName',
  'project_name',
  'project',
  'site',
  'siteName',
  'site_name',
  'workingPlace',
  'working_place',
  'siteCode',
  'site_code',
];

export function resolveProjectByCode(
  input: string | undefined | null,
  projects: SimpleProjectRef[]
): SimpleProjectRef | null {
  if (!input) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  const rawLower = raw.toLowerCase();
  const rawUpper = raw.toUpperCase();
  const clean = rawUpper.replace(/[^A-Z0-9]/g, '');
  if (!clean) return null;

  // Deterministic matching only — avoid loose substring/endsWith heuristics that can
  // silently route master records to the wrong project (e.g. "PRJ1" matching "PRJ10").

  // 1. Exact ID (UUID)
  const byId = projects.find((p) => p.id.toLowerCase() === rawLower);
  if (byId) return byId;

  // 2. Exact projectCode (case-insensitive, or exact alphanumeric e.g. "PRJ-531" === "PRJ531")
  const byCode = projects.find(
    (p) =>
      p.projectCode.toUpperCase() === rawUpper ||
      p.projectCode.toUpperCase().replace(/[^A-Z0-9]/g, '') === clean
  );
  if (byCode) return byCode;

  // 3. Exact subdomain (e.g. "531")
  const bySub = projects.find((p) => p.subdomain.toUpperCase() === rawUpper);
  if (bySub) return bySub;

  // 4. Exact subdomain extracted from URL / host (e.g. "531.localhost:3000", "https://531.maga.lk")
  if (rawLower.includes('.') || rawLower.includes(':') || rawLower.includes('/')) {
    const hostMatch = rawLower.replace(/^https?:\/\//, '').split(/[:/.]/)[0];
    if (hostMatch) {
      const byHost = projects.find((p) => p.subdomain.toLowerCase() === hostMatch);
      if (byHost) return byHost;
    }
  }

  // 5. Explicit site-code numeric equality (e.g. "PRJ531", "M00000531", "SITE 531" -> "531").
  // Reject ambiguous matches if more than one project shares the same normalized number.
  const sitePatternMatch = rawUpper.match(/^(?:PRJ|SITE|M|P)?[\s_-]*0*(\d+)$/);
  if (sitePatternMatch) {
    const normalizedInputDigits = sitePatternMatch[1];
    const numericMatches = projects.filter((p) => {
      const subClean = p.subdomain.replace(/[^0-9]/g, '').replace(/^0+/, '');
      const codeMatch = p.projectCode.toUpperCase().match(/^(?:PRJ|SITE|M|P)?[\s_-]*0*(\d+)$/);
      const normalizedCodeDigits = codeMatch ? codeMatch[1] : '';
      return (
        (subClean && subClean === normalizedInputDigits) ||
        (normalizedCodeDigits && normalizedCodeDigits === normalizedInputDigits)
      );
    });
    if (numericMatches.length === 1) return numericMatches[0];
  }

  // 6. Exact projectName match (case-insensitive or normalized alphanumeric equality)
  const byName = projects.find((p) => {
    const nLower = (p.projectName || '').trim().toLowerCase();
    const nClean = (p.projectName || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (nLower && nLower === rawLower) || (nClean && nClean === clean);
  });
  if (byName) return byName;

  return null;
}


export interface SimpleTradeGroupRef {
  id: string;
  code: string;
  name: string;
}

export function resolveTradeGroupSmart(
  rawInput: string | undefined | null,
  isExternal: boolean,
  allTradeGroups: SimpleTradeGroupRef[]
): SimpleTradeGroupRef | null {
  const trimmed = (rawInput || '').trim();
  const lower = trimmed.toLowerCase();

  // 1. Unassigned, '0', empty, or general helper indicators -> Fall back to Unskilled Worker
  const isHelperOrUnassigned =
    !trimmed ||
    lower === '0' ||
    lower === 'none' ||
    lower === 'null' ||
    lower === '-' ||
    lower === 'helper' ||
    lower === 'helpers' ||
    lower === 'general helper' ||
    lower === 'general labour' ||
    lower === 'general labor' ||
    lower === 'labour' ||
    lower === 'labor' ||
    lower === 'unskilled' ||
    lower === 'un skilled' ||
    lower === 'unskilled worker';

  if (isHelperOrUnassigned) {
    const defaultCode = isExternal ? 'SUS' : 'MUS';
    const fallback = allTradeGroups.find((tg) => tg.code.toUpperCase() === defaultCode);
    if (fallback) return fallback;
  }

  // 2. Direct code or name match (case-insensitive)
  const direct = allTradeGroups.find(
    (tg) => tg.code.toLowerCase() === lower || tg.name.toLowerCase() === lower
  );
  if (direct) return direct;

  // 3. Clean alphanumeric string (e.g. "barbender" matches "bar bender")
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanInput = clean(trimmed);

  // Common aliases & ERP trade mappings
  const ALIAS_MAP: Record<string, string> = {
    carpenter: 'carpenters',
    carpentry: 'carpenters',
    barbender: 'bar bender',
    ironbender: 'bar bender',
    steelfixer: 'bar bender',
    machanic: 'mechanic',
    traineemachanic: 'trainee mechanic',
    traineemechanic: 'trainee mechanic',
    storehelper: 'stores helper',
    storeshelper: 'stores helper',
    storekeeperhelper: 'stores helper',
    storeman: 'stores helper',
    surveyinghelper: 'survey helper',
    surveyorhelper: 'survey helper',
    labhelper: 'lab helper',
    laboratoryhelper: 'lab helper',
    officehelper: 'office helper',
    flagman: 'flagman',
    mason: 'mason',
    welder: 'welder',
    electrician: 'electrician',
    cook: 'cook',
    heavyvehicledriver: 'driver-heavy vehicle',
    lightvehicledriver: 'driver-light vehicle',
    powerelectrician: 'power electrician',
    tractordriver: 'tractor driver',
    caretaker: 'care taker',
    motorgraderoperator: 'motor grader operator',
    excavatoroperator: 'excavator operator',
    heavyrolleroperator: 'heavy roller operator',
    rolleroperator: 'roller operator',
    loaderbackhoeoperator: 'loader backhoe operator',
    backhoeloaderoperator: 'loader backhoe operator',
    craneoperator: 'crane operator',
    vibratoryrolleroperator: 'vibratory roller operator',
    skidsteerloaderoperator: 'skid steer loader operator',
    mobilecraneoperator: 'mobile crane operator',
    crawlercraneoperator: 'crawler crane operator',
    supplyhelper: 'supply - helper',
    supplycarpenter: 'supply - carpenters',
    supplymason: 'supply - mason',
  };

  const canonicalTarget = ALIAS_MAP[cleanInput] || null;

  // If external, check for "Supply - <target>" first
  if (isExternal) {
    const supplyMatch = allTradeGroups.find((tg) => {
      const cleanTg = clean(tg.name);
      if (canonicalTarget && (cleanTg === clean(`supply - ${canonicalTarget}`) || cleanTg === clean(`supply ${canonicalTarget}`))) return true;
      if (cleanTg === clean(`supply - ${trimmed}`) || cleanTg === clean(`supply ${trimmed}`)) return true;
      return false;
    });
    if (supplyMatch) return supplyMatch;
  }

  // Check alias target against trade groups
  if (canonicalTarget) {
    const aliasMatch = allTradeGroups.find((tg) => {
      return (
        tg.code.toLowerCase() === canonicalTarget ||
        tg.name.toLowerCase() === canonicalTarget ||
        clean(tg.name) === clean(canonicalTarget) ||
        clean(tg.code) === clean(canonicalTarget)
      );
    });
    if (aliasMatch) return aliasMatch;
  }

  // 4. Normalized alphanumeric match (including plural/singular tolerance)
  const alphaMatch = allTradeGroups.find((tg) => {
    const cName = clean(tg.name);
    const cCode = clean(tg.code);
    if (cName === cleanInput || cCode === cleanInput) return true;
    if (cName === cleanInput + 's' || cName + 's' === cleanInput) return true;
    return false;
  });
  if (alphaMatch) return alphaMatch;

  return null;
}

// ── 1. GET /api/corporate/stats ───────────────────────────────────────────────
export const getCorporateStats = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [
      totalProjects,
      totalEmployees,
      totalEquipment,
      pendingTransfers,
      activeBusinessPartners,
      totalTradeGroups,
      projectsList,
    ] = await Promise.all([
      prisma.mF_P_Project.count({ where: { status: 'active' } }),
      prisma.mF_G_Employee.count({ where: { status: 'active' } }),
      prisma.mF_G_Equipment.count({ where: { status: 'active' } }),
      prisma.mF_G_EmployeeTransfer.count({ where: { status: 'active' } }),
      prisma.mF_G_BusinessPartner.count({ where: { status: 'active' } }),
      prisma.mF_G_TradeGroup.count({ where: { status: 'active' } }),
      prisma.mF_P_Project.findMany({
        where: { status: 'active' },
        select: {
          id: true,
          projectCode: true,
          projectName: true,
          subdomain: true,
          _count: {
            select: {
              employees: { where: { status: 'active' } },
              equipment: { where: { status: 'active' } },
            },
          },
        },
        orderBy: { projectCode: 'asc' },
      }),
    ]);

    res.json({
      totalProjects,
      totalEmployees,
      totalEquipment,
      pendingTransfers,
      activeBusinessPartners,
      totalTradeGroups,
      projects: projectsList.map((p) => ({
        id: p.id,
        code: p.projectCode,
        name: p.projectName,
        subdomain: p.subdomain,
        activeEmployees: p._count.employees,
        activeEquipment: p._count.equipment,
      })),
    });
  } catch (error) {
    console.error('Error fetching corporate stats:', error);
    res.status(500).json({ error: 'Failed to fetch corporate stats' });
  }
};

// ── 2. GET /api/corporate/transfers ───────────────────────────────────────────
export const getCorporateTransfers = async (req: Request, res: Response): Promise<void> => {
  try {
    await syncDueScheduledTransfers();
    const { status, search } = req.query;

    const where: any = {};
    if (status && status !== 'all') {
      where.status = status;
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { corporateEmployee: { fullName: { contains: q, mode: 'insensitive' } } },
        { corporateEmployee: { employeeCode: { contains: q, mode: 'insensitive' } } },
        { corporateEmployee: { nicNo: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.mF_G_EmployeeTransfer.findMany({
        where,
        include: {
          corporateEmployee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              nicNo: true,
              epfNo: true,
              tradeGroup: { select: { name: true, employeeType: true } },
            },
          },
          fromProject: {
            select: { id: true, projectCode: true, projectName: true },
          },
          toProject: {
            select: { id: true, projectCode: true, projectName: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.mF_G_EmployeeTransfer.count({ where }),
    ]);

    res.json({ items, total });
  } catch (error) {
    console.error('Error fetching corporate transfers:', error);
    res.status(500).json({ error: 'Failed to fetch corporate transfers' });
  }
};

// ── 3. POST /api/corporate/transfers ──────────────────────────────────────────
export const createCorporateTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      corporateEmployeeId,
      toProjectId,
      fromProjectId,
      startDate,
      remarks,
    } = req.body || {};

    if (!corporateEmployeeId || !toProjectId) {
      res.status(400).json({ error: 'corporateEmployeeId and toProjectId are required' });
      return;
    }

    const corpEmp = await prisma.mF_G_Employee.findUnique({
      where: { id: corporateEmployeeId },
      include: { tradeGroup: true, corporateBusinessPartner: true },
    });
    if (!corpEmp) {
      res.status(404).json({ error: 'Corporate employee not found' });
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

    const todayColombo = getColomboTodayUtc();
    const effectiveStartDate = startDate ? normalizeToUtcDate(String(startDate)) : todayColombo;
    const isFutureScheduled = effectiveStartDate.getTime() > todayColombo.getTime();

    // Identify fromProjectId if not provided
    let resolvedFromProjectId = fromProjectId;
    if (!resolvedFromProjectId) {
      const prevActiveSite = await prisma.mF_P_Employee.findFirst({
        where: { corporateEmployeeId, status: 'active', projectId: { not: toProjectId } },
      });
      resolvedFromProjectId = prevActiveSite?.projectId || null;
    }

    if (resolvedFromProjectId && resolvedFromProjectId === toProjectId) {
      res.status(400).json({ error: 'Employee cannot be transferred to the same project.' });
      return;
    }

    // Resolve the target site's daily rate before opening the transaction so we avoid
    // extra global-client round-trips (and pool contention) inside the interactive tx.
    const targetSiteDailyRate = isFutureScheduled
      ? 0
      : await resolveSiteEmployeeDailyRate(toProjectId, corpEmp);

    const result = await prisma.$transaction(
      async (tx) => {
        if (!isFutureScheduled) {
          // 1. Close any existing open transfers immediately when effective today/past
          await tx.mF_G_EmployeeTransfer.updateMany({
            where: {
              corporateEmployeeId,
              status: 'active',
              endDate: null,
            },
            data: {
              status: 'transferred',
              endDate: effectiveStartDate,
            },
          });
        }

        // 2. Insert new transfer ledger record ('scheduled' for future dates, 'active' for today/past)
        const transfer = await tx.mF_G_EmployeeTransfer.create({
          data: {
            corporateEmployeeId,
            fromProjectId: resolvedFromProjectId,
            toProjectId,
            startDate: effectiveStartDate,
            status: isFutureScheduled ? 'scheduled' : 'active',
            approvedById: req.user?.userId || null,
            approvedAt: new Date(),
            remarks: remarks || `Dispatched to project by Super Admin`,
          },
          include: {
            corporateEmployee: { include: { tradeGroup: { select: { name: true } } } },
            fromProject: true,
            toProject: true,
          },
        });

        if (!isFutureScheduled) {
          // 3. Deactivate from previous project site
          if (resolvedFromProjectId) {
            await tx.mF_P_Employee.updateMany({
              where: { corporateEmployeeId, projectId: resolvedFromProjectId, status: { not: 'resigned' } },
              data: { status: 'inactive' },
            });
          }

          // 4. Upsert into target site (target site rate, 0 if unconfigured)
          await tx.mF_P_Employee.upsert({
            where: {
              projectId_corporateEmployeeId: {
                projectId: toProjectId,
                corporateEmployeeId,
              },
            },
            update: {
              status: 'active',
              dailyRate: targetSiteDailyRate,
              hasSpecialRate: false,
              tradeGroupId: corpEmp.tradeGroupId,
              businessPartnerId: corpEmp.corporateBusinessPartnerId,
              isOperator: corpEmp.isOperator,
            },
            create: {
              projectId: toProjectId,
              corporateEmployeeId,
              callingName: corpEmp.fullName.split(' ')[0] || corpEmp.fullName,
              status: 'active',
              dailyRate: targetSiteDailyRate,
              hasSpecialRate: false,
              tradeGroupId: corpEmp.tradeGroupId,
              businessPartnerId: corpEmp.corporateBusinessPartnerId,
              isOperator: corpEmp.isOperator,
            },
          });

          // 5. Update corporate employee currentProjectId
          await tx.mF_G_Employee.update({
            where: { id: corporateEmployeeId },
            data: {
              currentProjectId: toProjectId,
            },
          });
        }

        // Reconcile any provisional attendance recorded before this transfer's effective startDate
        await reconcileProvisionalEntriesOnTransferApproved(
          tx,
          toProjectId,
          corporateEmployeeId,
          effectiveStartDate
        );

        return transfer;
      },
      { maxWait: 10000, timeout: 20000 }
    );

    // Notify both Site A and Site B PMs on Super Admin direct transfers
    if (result.toProject) {
      sendTransferApprovedEmail({
        transferId: result.id,
        employee: {
          fullName: corpEmp.fullName,
          employeeCode: corpEmp.employeeCode,
          nicNo: corpEmp.nicNo,
          tradeGroupName: corpEmp.tradeGroup?.name,
        },
        fromProject: {
          projectCode: result.fromProject?.projectCode || 'POOL',
          projectName: result.fromProject?.projectName || 'Central Pool',
          email: result.fromProject?.email,
          projectManager: result.fromProject?.projectManager,
        },
        toProject: {
          projectCode: result.toProject.projectCode,
          projectName: result.toProject.projectName,
          email: result.toProject.email,
          projectManager: result.toProject.projectManager,
        },
        requestedDate: effectiveStartDate,
        effectiveReleaseDate: effectiveStartDate,
        releaseRemarks: remarks || (isFutureScheduled ? 'Scheduled by Head Office Super Admin.' : 'Dispatched by Head Office Super Admin.'),
      }).catch((e) => console.error('[EMAIL ERROR] Failed to send direct transfer email:', e));
    }

    res.status(201).json({
      success: true,
      message: isFutureScheduled
        ? `Transfer scheduled for ${effectiveStartDate.toISOString().split('T')[0]}`
        : 'Transfer successfully executed',
      transfer: result,
    });
  } catch (error: any) {
    console.error('Error creating corporate transfer:', error);
    res.status(500).json({ error: error.message || 'Failed to create transfer' });
  }
};

// ── 3B. POST /api/corporate/transfers/request (2-Way Handshake: Site Request) ─
export const requestCorporateTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    const { corporateEmployeeId, employeeCode, toProjectId, startDate, remarks } = req.body || {};
    const targetInput = toProjectId || req.resolvedProjectId || req.resolvedTenantId;

    if ((!corporateEmployeeId && !employeeCode) || !targetInput) {
      res.status(400).json({ error: 'corporateEmployeeId (or employeeCode) and toProjectId are required' });
      return;
    }

    let corpEmp = null;
    if (corporateEmployeeId) {
      corpEmp = await prisma.mF_G_Employee.findUnique({
        where: { id: corporateEmployeeId },
        include: { tradeGroup: true },
      });
    } else if (employeeCode) {
      corpEmp = await prisma.mF_G_Employee.findUnique({
        where: { employeeCode: String(employeeCode).trim().toUpperCase() },
        include: { tradeGroup: true },
      });
    }

    if (!corpEmp) {
      res.status(404).json({ error: 'Corporate employee not found' });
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
        error: `Cannot request transfer for ${corpEmp.employeeCode} (${corpEmp.fullName}) because this employee has resigned.`,
      });
      return;
    }

    const resolvedCorpId = corpEmp.id;

    // Resolve target project by code or id
    const allProjects = await prisma.mF_P_Project.findMany({
      select: { id: true, projectCode: true, projectName: true, subdomain: true, email: true, projectManager: true },
    });
    const targetProj = resolveProjectByCode(targetInput, allProjects);
    if (!targetProj) {
      res.status(404).json({ error: 'Target project not found' });
      return;
    }

    // Check if employee is already active on target project
    const alreadyOnTarget = await prisma.mF_P_Employee.findFirst({
      where: { corporateEmployeeId: resolvedCorpId, projectId: targetProj.id, status: 'active' },
    });
    if (alreadyOnTarget) {
      res.status(409).json({ error: 'Employee is already active on the target project.' });
      return;
    }

    // Find current active site (fromProjectId)
    const prevActiveSite = await prisma.mF_P_Employee.findFirst({
      where: { corporateEmployeeId: resolvedCorpId, status: 'active', projectId: { not: targetProj.id } },
      include: { project: true },
    });
    const fromProjectId = prevActiveSite?.projectId || null;

    // Check if there is already a pending request for this employee
    const existingPending = await prisma.mF_G_EmployeeTransfer.findFirst({
      where: {
        corporateEmployeeId: resolvedCorpId,
        toProjectId: targetProj.id,
        status: 'pending_approval',
      },
    });
    if (existingPending) {
      res.status(409).json({ error: 'A transfer request for this employee is already pending release approval.' });
      return;
    }

    const effectiveStartDate = startDate ? normalizeToUtcDate(String(startDate)) : normalizeToUtcDate(new Date());

    // Pre-resolve destination site daily rate outside the transaction so the worker can
    // receive provisional attendance immediately under `status = 'pending_transfer'`.
    const provisionalDailyRate = await resolveSiteEmployeeDailyRate(targetProj.id, corpEmp);

    const transfer = await prisma.$transaction(
      async (tx) => {
        const createdTransfer = await tx.mF_G_EmployeeTransfer.create({
          data: {
            corporateEmployeeId: resolvedCorpId,
            fromProjectId,
            toProjectId: targetProj.id,
            startDate: effectiveStartDate,
            status: 'pending_approval',
            requestedById: req.user?.userId || null,
            remarks: remarks || `Transfer requested by site ${targetProj.projectCode}`,
          },
          include: {
            corporateEmployee: {
              select: { id: true, employeeCode: true, fullName: true, nicNo: true, tradeGroup: { select: { name: true } } },
            },
            fromProject: { select: { id: true, projectCode: true, projectName: true, email: true, projectManager: true } },
            toProject: { select: { id: true, projectCode: true, projectName: true, email: true, projectManager: true } },
          },
        });

        // Create/refresh destination site record as `pending_transfer` without modifying the
        // releasing site or `currentProjectId` until the 2-way handshake is approved.
        await tx.mF_P_Employee.upsert({
          where: {
            projectId_corporateEmployeeId: {
              projectId: targetProj.id,
              corporateEmployeeId: resolvedCorpId,
            },
          },
          update: {
            status: 'pending_transfer',
            dailyRate: provisionalDailyRate,
            hasSpecialRate: false,
            tradeGroupId: corpEmp.tradeGroupId,
            businessPartnerId: corpEmp.corporateBusinessPartnerId,
            isOperator: corpEmp.isOperator,
          },
          create: {
            projectId: targetProj.id,
            corporateEmployeeId: resolvedCorpId,
            callingName: corpEmp.fullName.split(' ')[0] || corpEmp.fullName,
            status: 'pending_transfer',
            dailyRate: provisionalDailyRate,
            hasSpecialRate: false,
            tradeGroupId: corpEmp.tradeGroupId,
            businessPartnerId: corpEmp.corporateBusinessPartnerId,
            isOperator: corpEmp.isOperator,
          },
        });

        return createdTransfer;
      },
      { maxWait: 10000, timeout: 20000 }
    );

    // Dispatch Official MAGA Notification Email to Releasing Site PM (with Site B CC)
    if (transfer.fromProject) {
      sendTransferRequestedEmail({
        transferId: transfer.id,
        employee: {
          fullName: corpEmp.fullName,
          employeeCode: corpEmp.employeeCode,
          nicNo: corpEmp.nicNo,
          tradeGroupName: corpEmp.tradeGroup?.name,
        },
        fromProject: {
          projectCode: transfer.fromProject.projectCode,
          projectName: transfer.fromProject.projectName,
          email: transfer.fromProject.email,
          projectManager: transfer.fromProject.projectManager,
        },
        toProject: {
          projectCode: targetProj.projectCode,
          projectName: targetProj.projectName,
          email: targetProj.email,
          projectManager: targetProj.projectManager,
        },
        requestedDate: effectiveStartDate,
        requestRemarks: remarks,
      }).catch((e) => console.error('[EMAIL ERROR] Failed to send transfer request email:', e));
    }

    res.status(201).json({
      success: true,
      message: 'Transfer request submitted. Employee added under Pending Transfer so attendance can be recorded while awaiting release approval.',
      transfer,
    });
  } catch (error: any) {
    console.error('Error requesting transfer:', error);
    res.status(500).json({ error: error.message || 'Failed to submit transfer request' });
  }
};

// ── 3C. GET /api/corporate/transfers/pending (Pending requests for project) ───
export const getPendingCorporateTransfers = async (req: Request, res: Response): Promise<void> => {
  try {
    await syncDueScheduledTransfers();
    const isSuperAdmin = req.user?.role === 'super_admin';

    const rawProjectId = isSuperAdmin
      ? ((req.query.projectId as string) ||
          (req.query.tenantId as string) ||
          req.resolvedProjectId ||
          req.resolvedTenantId ||
          (req.headers['x-tenant-id'] as string) ||
          (req.headers['x-project-id'] as string))
      : (req.resolvedProjectId || req.resolvedTenantId || req.user?.tenantId);

    const allProjects = await prisma.mF_P_Project.findMany({
      select: { id: true, projectCode: true, projectName: true, subdomain: true },
    });

    let targetProjectId: string | undefined = undefined;
    if (rawProjectId && rawProjectId !== 'GLOBAL' && rawProjectId !== 'superadmin') {
      const resolved = resolveProjectByCode(rawProjectId, allProjects);
      targetProjectId = resolved?.id || rawProjectId;
    }

    const direction = (req.query.direction as string) || (req.query.type as string);

    // If super admin without specific target project, return all pending transfers
    if (isSuperAdmin && !req.query.projectId && !targetProjectId) {
      const allPending = await prisma.mF_G_EmployeeTransfer.findMany({
        where: { status: 'pending_approval' },
        include: {
          corporateEmployee: {
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              nicNo: true,
              tradeGroup: { select: { name: true } },
            },
          },
          fromProject: { select: { id: true, projectCode: true, projectName: true } },
          toProject: { select: { id: true, projectCode: true, projectName: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      res.json({ items: allPending, inboundItems: allPending, outboundItems: [] });
      return;
    }

    if (!targetProjectId) {
      res.json({ items: [], inboundItems: [], outboundItems: [] });
      return;
    }

    // Inbound: other sites requesting OUR employees (requires this site to Approve & Release)
    const inboundTransfers = await prisma.mF_G_EmployeeTransfer.findMany({
      where: {
        status: 'pending_approval',
        fromProjectId: targetProjectId,
      },
      include: {
        corporateEmployee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            nicNo: true,
            tradeGroup: { select: { name: true } },
          },
        },
        fromProject: { select: { id: true, projectCode: true, projectName: true } },
        toProject: { select: { id: true, projectCode: true, projectName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Outbound: requests WE made to other sites (waiting for them to release)
    const outboundTransfers = await prisma.mF_G_EmployeeTransfer.findMany({
      where: {
        status: 'pending_approval',
        toProjectId: targetProjectId,
      },
      include: {
        corporateEmployee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            nicNo: true,
            tradeGroup: { select: { name: true } },
          },
        },
        fromProject: { select: { id: true, projectCode: true, projectName: true } },
        toProject: { select: { id: true, projectCode: true, projectName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    let items = inboundTransfers;
    if (direction === 'outbound') {
      items = outboundTransfers;
    } else if (direction === 'all' || direction === 'both') {
      items = [...inboundTransfers, ...outboundTransfers];
    }

    res.json({
      items,
      inboundItems: inboundTransfers,
      outboundItems: outboundTransfers,
    });
  } catch (error: any) {
    console.error('Error fetching pending transfers:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch pending transfers' });
  }
};

// ── 3D. POST /api/corporate/transfers/:id/approve (Release / Handshake Approve)
export const approveCorporateTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { effectiveReleaseDate, releaseRemarks } = req.body || {};

    const transfer = await prisma.mF_G_EmployeeTransfer.findUnique({
      where: { id },
      include: {
        corporateEmployee: {
          include: { tradeGroup: true },
        },
        toProject: true,
        fromProject: true,
      },
    }); 

    if (!transfer) {
      res.status(404).json({ error: 'Transfer request not found' });
      return;
    }

    if (transfer.status !== 'pending_approval') {
      res.status(400).json({ error: `Transfer cannot be approved because its current status is '${transfer.status}'.` });
      return;
    }

    if (!isTransferableEmployeeType(transfer.corporateEmployee?.tradeGroup?.employeeType)) {
      res.status(400).json({
        error: `Only INTERNAL employees can be transferred. ${transfer.corporateEmployee.employeeCode} (${transfer.corporateEmployee.fullName}) is an external (${transfer.corporateEmployee.tradeGroup?.employeeType}) employee.`,
      });
      return;
    }

    if (transfer.corporateEmployee?.status === 'resigned') {
      res.status(400).json({
        error: `Cannot approve transfer: ${transfer.corporateEmployee.employeeCode} (${transfer.corporateEmployee.fullName}) has resigned.`,
      });
      return;
    }

    // Security Check: Only the source project (fromProject) or SuperAdmin can approve/release
    const isSuperAdmin = req.user?.role === 'super_admin';

    if (!isSuperAdmin) {
      const rawRequesterProject =
        req.resolvedProjectId ||
        req.resolvedTenantId ||
        req.user?.tenantId;
      const allProjects = await prisma.mF_P_Project.findMany({
        select: { id: true, projectCode: true, projectName: true, subdomain: true },
      });
      const resolved = resolveProjectByCode(rawRequesterProject || '', allProjects);
      const requesterId = resolved?.id || rawRequesterProject;

      if (!requesterId || (transfer.fromProjectId && transfer.fromProjectId !== requesterId)) {
        res.status(403).json({
          error: `Unauthorized: Only project ${transfer.fromProject?.projectCode || 'the releasing site'} or Super Admin can release this employee.`,
        });
        return;
      }
    }

    const { corporateEmployeeId, fromProjectId, toProjectId, corporateEmployee, toProject } = transfer;

    // Use Releasing PM's actual effective release date if adjusted, otherwise fallback to requested startDate
    const finalReleaseDate = effectiveReleaseDate
      ? normalizeToUtcDate(String(effectiveReleaseDate))
      : normalizeToUtcDate(transfer.startDate);
    const todayColombo = getColomboTodayUtc();
    const isFutureScheduled = finalReleaseDate.getTime() > todayColombo.getTime();

    // Resolve target site daily rate outside the interactive tx to prevent timeout/pool contention.
    const targetSiteDailyRate = isFutureScheduled
      ? 0
      : await resolveSiteEmployeeDailyRate(toProjectId, corporateEmployee);

    const result = await prisma.$transaction(
      async (tx) => {
        if (!isFutureScheduled) {
          // 1. Close older active transfers up to the effective release date
          await tx.mF_G_EmployeeTransfer.updateMany({
            where: {
              corporateEmployeeId,
              status: 'active',
              id: { not: id },
              endDate: null,
            },
            data: {
              status: 'transferred',
              endDate: finalReleaseDate,
            },
          });
        }

        // 2. Mark this transfer as 'scheduled' (future date) or 'active' (today/past)
        const formattedRemarks = releaseRemarks
          ? `${transfer.remarks ? transfer.remarks + ' | ' : ''}Released on ${finalReleaseDate.toISOString().split('T')[0]}: ${releaseRemarks}`
          : transfer.remarks;

        const updatedTransfer = await tx.mF_G_EmployeeTransfer.update({
          where: { id },
          data: {
            status: isFutureScheduled ? 'scheduled' : 'active',
            startDate: finalReleaseDate,
            approvedById: req.user?.userId || null,
            approvedAt: new Date(),
            remarks: formattedRemarks,
          },
          include: {
            corporateEmployee: true,
            fromProject: true,
            toProject: true,
          },
        });

        if (!isFutureScheduled) {
          // 3. Deactivate from old project site
          if (fromProjectId) {
            await tx.mF_P_Employee.updateMany({
              where: { corporateEmployeeId, projectId: fromProjectId, status: { not: 'resigned' } },
              data: { status: 'inactive' },
            });
          }

          // 4. Activate / Upsert into target site (target site rate, 0 if unconfigured)
          await tx.mF_P_Employee.upsert({
            where: {
              projectId_corporateEmployeeId: {
                projectId: toProjectId,
                corporateEmployeeId,
              },
            },
            update: {
              status: 'active',
              dailyRate: targetSiteDailyRate,
              hasSpecialRate: false,
              tradeGroupId: corporateEmployee.tradeGroupId,
              businessPartnerId: corporateEmployee.corporateBusinessPartnerId,
              isOperator: corporateEmployee.isOperator,
            },
            create: {
              projectId: toProjectId,
              corporateEmployeeId,
              callingName: corporateEmployee.fullName.split(' ')[0] || corporateEmployee.fullName,
              status: 'active',
              dailyRate: targetSiteDailyRate,
              hasSpecialRate: false,
              tradeGroupId: corporateEmployee.tradeGroupId,
              businessPartnerId: corporateEmployee.corporateBusinessPartnerId,
              isOperator: corporateEmployee.isOperator,
            },
          });

          // 5. Update corporate employee currentProjectId
          await tx.mF_G_Employee.update({
            where: { id: corporateEmployeeId },
            data: {
              currentProjectId: toProjectId,
            },
          });
        }

        // Reconcile provisional attendance recorded prior to finalReleaseDate into `conflict`.
        const { conflictCount } = await reconcileProvisionalEntriesOnTransferApproved(
          tx,
          toProjectId,
          corporateEmployeeId,
          finalReleaseDate
        );

        return { updatedTransfer, conflictCount };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    const { updatedTransfer: approvedTransferRecord, conflictCount } = result;

    // Dispatch Official MAGA Notification Email to both PMs
    sendTransferApprovedEmail({
      transferId: id,
      employee: {
        fullName: corporateEmployee.fullName,
        employeeCode: corporateEmployee.employeeCode,
        nicNo: corporateEmployee.nicNo,
        tradeGroupName: corporateEmployee.tradeGroup?.name,
      },
      fromProject: {
        projectCode: transfer.fromProject?.projectCode || 'Unknown',
        projectName: transfer.fromProject?.projectName || 'Source Station',
        email: transfer.fromProject?.email,
        projectManager: transfer.fromProject?.projectManager,
      },
      toProject: {
        projectCode: toProject.projectCode,
        projectName: toProject.projectName,
        email: toProject.email,
        projectManager: toProject.projectManager,
      },
      requestedDate: transfer.startDate,
      effectiveReleaseDate: finalReleaseDate,
      releaseRemarks: releaseRemarks || null,
    }).catch((e) => console.error('[EMAIL ERROR] Failed to send transfer approval email:', e));

    res.json({
      success: true,
      message:
        conflictCount > 0
          ? `Transfer approved. ${conflictCount} provisional attendance entry/entries dated before ${finalReleaseDate.toISOString().split('T')[0]} were flagged as conflict for audit.`
          : 'Transfer approved and employee successfully mobilized to new project site.',
      conflictCount,
      transfer: approvedTransferRecord,
    });
  } catch (error: any) {
    console.error('Error approving transfer:', error);
    res.status(500).json({ error: error.message || 'Failed to approve transfer' });
  }
};

// ── 3E. POST /api/corporate/transfers/:id/reject (Reject Transfer Request) ────
export const rejectCorporateTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { reason } = req.body || {};

    const transfer = await prisma.mF_G_EmployeeTransfer.findUnique({
      where: { id },
      include: {
        corporateEmployee: {
          include: { tradeGroup: true },
        },
        fromProject: true,
        toProject: true,
      },
    });

    if (!transfer) {
      res.status(404).json({ error: 'Transfer request not found' });
      return;
    }

    if (transfer.status !== 'pending_approval') {
      res.status(400).json({ error: `Transfer cannot be rejected because its current status is '${transfer.status}'.` });
      return;
    }

    // Security Check: Only the involved project sites or Super Admin can reject or cancel
    const isSuperAdmin = req.user?.role === 'super_admin';
    let isCancelledByRequester = false;

    if (!isSuperAdmin) {
      const rawRequesterProject =
        req.resolvedProjectId ||
        req.resolvedTenantId ||
        req.user?.tenantId;
      const allProjects = await prisma.mF_P_Project.findMany({
        select: { id: true, projectCode: true, projectName: true, subdomain: true },
      });
      const resolved = resolveProjectByCode(rawRequesterProject || '', allProjects);
      const requesterId = resolved?.id || rawRequesterProject;

      const isReleasingSite = Boolean(requesterId && transfer.fromProjectId && transfer.fromProjectId === requesterId);
      const isRequestingSite = Boolean(requesterId && transfer.toProjectId === requesterId);

      if (!isReleasingSite && !isRequestingSite) {
        res.status(403).json({
          error: `Unauthorized: Only the involved project sites or Super Admin can reject or cancel this transfer.`,
        });
        return;
      }

      isCancelledByRequester = isRequestingSite && !isReleasingSite;
    }

    const nextStatus = isCancelledByRequester ? 'cancelled' : 'rejected';
    const { updated, voidedCount } = await prisma.$transaction(
      async (tx) => {
        const updatedRecord = await tx.mF_G_EmployeeTransfer.update({
          where: { id },
          data: {
            status: nextStatus,
            ...(isCancelledByRequester
              ? { cancelledById: req.user?.userId || null, cancelledAt: new Date() }
              : { rejectedById: req.user?.userId || null }),
            remarks: reason
              ? `${isCancelledByRequester ? 'Cancelled' : 'Rejected'}: ${reason}`
              : isCancelledByRequester
              ? 'Transfer request cancelled by requesting project.'
              : 'Transfer request rejected by releasing project.',
          },
        });

        // Deactivate destination pending_transfer record and void provisional entries for audit.
        const { voidedCount: vCount } = await reconcileProvisionalEntriesOnTransferRejected(
          tx,
          transfer.toProjectId,
          transfer.corporateEmployeeId,
          nextStatus
        );

        return { updated: updatedRecord, voidedCount: vCount };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    if (transfer.fromProject && transfer.toProject) {
      const emailPayload = {
        transferId: id,
        employee: {
          fullName: transfer.corporateEmployee.fullName,
          employeeCode: transfer.corporateEmployee.employeeCode,
          nicNo: transfer.corporateEmployee.nicNo,
          tradeGroupName: transfer.corporateEmployee.tradeGroup?.name,
        },
        fromProject: {
          projectCode: transfer.fromProject.projectCode,
          projectName: transfer.fromProject.projectName,
          email: transfer.fromProject.email,
          projectManager: transfer.fromProject.projectManager,
        },
        toProject: {
          projectCode: transfer.toProject.projectCode,
          projectName: transfer.toProject.projectName,
          email: transfer.toProject.email,
          projectManager: transfer.toProject.projectManager,
        },
        requestedDate: transfer.startDate,
        reason: reason || (isCancelledByRequester ? 'Withdrawn by requesting project site.' : 'Not specified by releasing project manager.'),
      };
      if (isCancelledByRequester) {
        sendTransferCancelledEmail(emailPayload).catch((e) =>
          console.error('[EMAIL ERROR] Failed to send transfer cancellation email:', e)
        );
      } else {
        sendTransferRejectedEmail(emailPayload).catch((e) =>
          console.error('[EMAIL ERROR] Failed to send transfer rejection email:', e)
        );
      }
    }

    res.json({
      success: true,
      message: isCancelledByRequester
        ? voidedCount > 0
          ? `Transfer request cancelled. ${voidedCount} provisional attendance entry/entries marked as voided.`
          : 'Transfer request cancelled.'
        : voidedCount > 0
        ? `Transfer request rejected. ${voidedCount} provisional attendance entry/entries marked as voided.`
        : 'Transfer request rejected.',
      voidedCount,
      transfer: updated,
    });
  } catch (error: any) {
    console.error('Error rejecting transfer:', error);
    res.status(500).json({ error: error.message || 'Failed to reject transfer' });
  }
};

// ── 3F. GET /api/corporate/transfers/verify-token (1-Click Mobile Verify) ────
export const verifyTransferApprovalToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = (req.query.token as string) || (req.body?.token as string);
    if (!token) {
      res.status(400).json({ error: 'Authorization token is required' });
      return;
    }

    const payload = verifyTransferTokenPayload(token);
    if (!payload || !payload.transferId) {
      res.status(401).json({ error: 'This authorization link is invalid or has expired.' });
      return;
    }

    const transfer = await prisma.mF_G_EmployeeTransfer.findUnique({
      where: { id: payload.transferId },
      include: {
        corporateEmployee: {
          include: { tradeGroup: true },
        },
        fromProject: true,
        toProject: true,
      },
    });

    if (!transfer) {
      res.status(404).json({ error: 'Transfer record not found.' });
      return;
    }

    if (transfer.status !== 'pending_approval') {
      res.json({
        success: false,
        isProcessed: true,
        status: transfer.status,
        message:
          transfer.status === 'active'
            ? 'This personnel transfer has already been approved and mobilized.'
            : `This transfer request has already been ${transfer.status}.`,
        transfer,
      });
      return;
    }

    res.json({
      success: true,
      isProcessed: false,
      status: 'pending_approval',
      transfer,
    });
  } catch (error: any) {
    console.error('Error verifying transfer token:', error);
    res.status(500).json({ error: error.message || 'Verification failed.' });
  }
};

// ── 3G. POST /api/corporate/transfers/approve-by-token (1-Click Mobile Approve)
export const approveTransferByToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, effectiveReleaseDate, releaseRemarks } = req.body || {};
    if (!token) {
      res.status(400).json({ error: 'Authorization token is required.' });
      return;
    }

    const payload = verifyTransferTokenPayload(token);
    if (!payload || !payload.transferId) {
      res.status(401).json({ error: 'Invalid or expired authorization token.' });
      return;
    }

    const id = payload.transferId;
    const transfer = await prisma.mF_G_EmployeeTransfer.findUnique({
      where: { id },
      include: {
        corporateEmployee: { include: { tradeGroup: true } },
        fromProject: true,
        toProject: true,
      },
    });

    if (!transfer) {
      res.status(404).json({ error: 'Transfer request not found.' });
      return;
    }

    if (transfer.status !== 'pending_approval') {
      res.status(400).json({ error: `Transfer cannot be approved because its current status is '${transfer.status}'.` });
      return;
    }

    if (
      payload.approverEmail &&
      transfer.fromProject?.email &&
      payload.approverEmail !== transfer.fromProject.email.trim().toLowerCase()
    ) {
      res.status(403).json({ error: 'This authorization link is not valid for the current releasing site contact.' });
      return;
    }

    if (!isTransferableEmployeeType(transfer.corporateEmployee?.tradeGroup?.employeeType)) {
      res.status(400).json({
        error: `Only INTERNAL employees can be transferred. ${transfer.corporateEmployee.employeeCode} (${transfer.corporateEmployee.fullName}) is an external (${transfer.corporateEmployee.tradeGroup?.employeeType}) employee.`,
      });
      return;
    }

    if (transfer.corporateEmployee?.status === 'resigned') {
      res.status(400).json({
        error: `Cannot approve transfer: ${transfer.corporateEmployee.employeeCode} (${transfer.corporateEmployee.fullName}) has resigned.`,
      });
      return;
    }

    const { corporateEmployeeId, fromProjectId, toProjectId, corporateEmployee, toProject } = transfer;

    const finalReleaseDate = effectiveReleaseDate
      ? normalizeToUtcDate(String(effectiveReleaseDate))
      : normalizeToUtcDate(transfer.startDate);
    const todayColombo = getColomboTodayUtc();
    const isFutureScheduled = finalReleaseDate.getTime() > todayColombo.getTime();

    // Resolve target site daily rate outside the interactive tx to prevent timeout/pool contention.
    const targetSiteDailyRate = isFutureScheduled
      ? 0
      : await resolveSiteEmployeeDailyRate(toProjectId, corporateEmployee);

    const result = await prisma.$transaction(
      async (tx) => {
        if (!isFutureScheduled) {
          // 1. Close older active transfers
          await tx.mF_G_EmployeeTransfer.updateMany({
            where: {
              corporateEmployeeId,
              status: 'active',
              id: { not: id },
              endDate: null,
            },
            data: {
              status: 'transferred',
              endDate: finalReleaseDate,
            },
          });
        }

        // 2. Mark this transfer as 'scheduled' or 'active'
        const formattedRemarks = releaseRemarks
          ? `${transfer.remarks ? transfer.remarks + ' | ' : ''}Released on ${finalReleaseDate.toISOString().split('T')[0]}: ${releaseRemarks}`
          : transfer.remarks;

        const updatedTransfer = await tx.mF_G_EmployeeTransfer.update({
          where: { id },
          data: {
            status: isFutureScheduled ? 'scheduled' : 'active',
            startDate: finalReleaseDate,
            approvedAt: new Date(),
            remarks: formattedRemarks,
          },
          include: {
            corporateEmployee: true,
            fromProject: true,
            toProject: true,
          },
        });

        if (!isFutureScheduled) {
          // 3. Deactivate from old project site
          if (fromProjectId) {
            await tx.mF_P_Employee.updateMany({
              where: { corporateEmployeeId, projectId: fromProjectId, status: { not: 'resigned' } },
              data: { status: 'inactive' },
            });
          }

          // 4. Activate / Upsert into target site (target site rate, 0 if unconfigured)
          await tx.mF_P_Employee.upsert({
            where: {
              projectId_corporateEmployeeId: {
                projectId: toProjectId,
                corporateEmployeeId,
              },
            },
            update: {
              status: 'active',
              dailyRate: targetSiteDailyRate,
              hasSpecialRate: false,
              tradeGroupId: corporateEmployee.tradeGroupId,
              businessPartnerId: corporateEmployee.corporateBusinessPartnerId,
              isOperator: corporateEmployee.isOperator,
            },
            create: {
              projectId: toProjectId,
              corporateEmployeeId,
              callingName: corporateEmployee.fullName.split(' ')[0] || corporateEmployee.fullName,
              status: 'active',
              dailyRate: targetSiteDailyRate,
              hasSpecialRate: false,
              tradeGroupId: corporateEmployee.tradeGroupId,
              businessPartnerId: corporateEmployee.corporateBusinessPartnerId,
              isOperator: corporateEmployee.isOperator,
            },
          });

          // 5. Update corporate employee currentProjectId
          await tx.mF_G_Employee.update({
            where: { id: corporateEmployeeId },
            data: {
              currentProjectId: toProjectId,
            },
          });
        }

        // Reconcile provisional attendance recorded prior to finalReleaseDate into `conflict`.
        const { conflictCount } = await reconcileProvisionalEntriesOnTransferApproved(
          tx,
          toProjectId,
          corporateEmployeeId,
          finalReleaseDate
        );

        return { updatedTransfer, conflictCount };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    const { updatedTransfer: tokenApprovedRecord, conflictCount: tokenConflictCount } = result;

    // Dispatch Official Confirmation Email to both PMs
    sendTransferApprovedEmail({
      transferId: id,
      employee: {
        fullName: corporateEmployee.fullName,
        employeeCode: corporateEmployee.employeeCode,
        nicNo: corporateEmployee.nicNo,
        tradeGroupName: corporateEmployee.tradeGroup?.name,
      },
      fromProject: {
        projectCode: transfer.fromProject?.projectCode || 'Unknown',
        projectName: transfer.fromProject?.projectName || 'Source Station',
        email: transfer.fromProject?.email,
        projectManager: transfer.fromProject?.projectManager,
      },
      toProject: {
        projectCode: toProject.projectCode,
        projectName: toProject.projectName,
        email: toProject.email,
        projectManager: toProject.projectManager,
      },
      requestedDate: transfer.startDate,
      effectiveReleaseDate: finalReleaseDate,
      releaseRemarks: releaseRemarks || null,
    }).catch((e) => console.error('[EMAIL ERROR] Failed to send transfer approval email:', e));

    res.json({
      success: true,
      message:
        tokenConflictCount > 0
          ? `Personnel transfer authorized. ${tokenConflictCount} provisional entry/entries dated before ${finalReleaseDate.toISOString().split('T')[0]} flagged as conflict.`
          : 'Personnel transfer successfully authorized and mobilized.',
      conflictCount: tokenConflictCount,
      transfer: tokenApprovedRecord,
    });
  } catch (error: any) {
    console.error('Error approving transfer by token:', error);
    res.status(500).json({ error: error.message || 'Failed to approve transfer.' });
  }
};

// ── 3H. POST /api/corporate/transfers/reject-by-token (1-Click Mobile Decline)
export const rejectTransferByToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, reason } = req.body || {};
    if (!token) {
      res.status(400).json({ error: 'Token is required.' });
      return;
    }

    const payload = verifyTransferTokenPayload(token);
    if (!payload || !payload.transferId) {
      res.status(401).json({ error: 'Invalid or expired authorization token.' });
      return;
    }

    const id = payload.transferId;
    const transfer = await prisma.mF_G_EmployeeTransfer.findUnique({
      where: { id },
      include: {
        corporateEmployee: { include: { tradeGroup: true } },
        fromProject: true,
        toProject: true,
      },
    });

    if (!transfer) {
      res.status(404).json({ error: 'Transfer request not found.' });
      return;
    }

    if (transfer.status !== 'pending_approval') {
      res.status(400).json({ error: `Transfer cannot be declined because its current status is '${transfer.status}'.` });
      return;
    }

    if (
      payload.approverEmail &&
      transfer.fromProject?.email &&
      payload.approverEmail !== transfer.fromProject.email.trim().toLowerCase()
    ) {
      res.status(403).json({ error: 'This authorization link is not valid for the current releasing site contact.' });
      return;
    }

    const { updated, voidedCount } = await prisma.$transaction(
      async (tx) => {
        const updatedRecord = await tx.mF_G_EmployeeTransfer.update({
          where: { id },
          data: {
            status: 'rejected',
            remarks: reason ? `Rejected: ${reason}` : 'Transfer request declined by releasing project.',
          },
        });
        const { voidedCount: vCount } = await reconcileProvisionalEntriesOnTransferRejected(
          tx,
          transfer.toProjectId,
          transfer.corporateEmployeeId,
          'rejected'
        );
        return { updated: updatedRecord, voidedCount: vCount };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    if (transfer.fromProject && transfer.toProject) {
      sendTransferRejectedEmail({
        transferId: id,
        employee: {
          fullName: transfer.corporateEmployee.fullName,
          employeeCode: transfer.corporateEmployee.employeeCode,
          nicNo: transfer.corporateEmployee.nicNo,
          tradeGroupName: transfer.corporateEmployee.tradeGroup?.name,
        },
        fromProject: {
          projectCode: transfer.fromProject.projectCode,
          projectName: transfer.fromProject.projectName,
          email: transfer.fromProject.email,
          projectManager: transfer.fromProject.projectManager,
        },
        toProject: {
          projectCode: transfer.toProject.projectCode,
          projectName: transfer.toProject.projectName,
          email: transfer.toProject.email,
          projectManager: transfer.toProject.projectManager,
        },
        requestedDate: transfer.startDate,
        reason: reason || 'Declined by releasing project manager.',
      }).catch((e) => console.error('[EMAIL ERROR] Failed to send rejection email:', e));
    }

    res.json({
      success: true,
      message:
        voidedCount > 0
          ? `Transfer request declined. ${voidedCount} provisional attendance entry/entries marked as voided.`
          : 'Transfer request declined.',
      voidedCount,
      transfer: updated,
    });
  } catch (error: any) {
    console.error('Error rejecting transfer by token:', error);
    res.status(500).json({ error: error.message || 'Failed to decline transfer.' });
  }
};

// ── 3I. GET /api/corporate/transfers/hr-dispatch-pending ─────────────────────
// Returns approved INTERNAL inter-site transfers received by this project whose HR Excel email hasn't been sent yet.
export const getPendingHrTransferDispatch = async (req: Request, res: Response): Promise<void> => {
  try {
    const isSuperAdmin = req.user?.role === 'super_admin';
    // Express 5 exposes req.query as a read-only getter, so resolveTenantMiddleware's
    // req.query.tenantId write does not persist. Read resolved/header project context
    // for super_admin too so site-switched views stay scoped to the active site.
    const rawProjectId = isSuperAdmin
      ? ((req.query.projectId as string) ||
          (req.query.tenantId as string) ||
          req.resolvedProjectId ||
          req.resolvedTenantId ||
          (req.headers['x-tenant-id'] as string) ||
          (req.headers['x-project-id'] as string) ||
          '')
      : (req.resolvedProjectId || req.resolvedTenantId || req.user?.tenantId || '');

    let targetProjectId: string | undefined;
    if (rawProjectId && rawProjectId !== 'GLOBAL' && rawProjectId !== 'superadmin') {
      const allProjects = await prisma.mF_P_Project.findMany({
        select: { id: true, projectCode: true, projectName: true, subdomain: true },
      });
      const resolved = resolveProjectByCode(rawProjectId, allProjects);
      targetProjectId = resolved?.id || rawProjectId;
    }

    if (!isSuperAdmin && !targetProjectId) {
      res.status(400).json({ error: 'Project context is required.' });
      return;
    }

    const where: any = {
      status: { in: ['scheduled', 'active', 'transferred'] },
      fromProjectId: { not: null },
      hrEmailSentAt: null,
      corporateEmployee: {
        tradeGroup: { employeeType: EmployeeType.INTERNAL },
      },
      ...(targetProjectId ? { toProjectId: targetProjectId } : {}),
    };

    const records = await prisma.mF_G_EmployeeTransfer.findMany({
      where,
      select: {
        id: true,
        startDate: true,
        status: true,
        remarks: true,
        createdAt: true,
        hrEmailSentAt: true,
        corporateEmployee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            nicNo: true,
            epfNo: true,
            isOperator: true,
            tradeGroup: { select: { code: true, name: true, employeeType: true } },
          },
        },
        fromProject: {
          select: { id: true, projectCode: true, projectName: true },
        },
        toProject: {
          select: { id: true, projectCode: true, projectName: true },
        },
      },
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
    });

    const recipientEmail = (process.env.HO_INTERNAL_LABOR_EMAIL || '').trim();

    res.json({
      total: records.length,
      recipientConfigured: Boolean(recipientEmail),
      recipientEmail: recipientEmail || null,
      items: records.map((t) => ({
        id: t.id,
        effectiveDate: t.startDate,
        status: t.status,
        remarks: t.remarks || null,
        employeeCode: t.corporateEmployee.employeeCode,
        fullName: t.corporateEmployee.fullName,
        nicNo: t.corporateEmployee.nicNo,
        epfNo: t.corporateEmployee.epfNo || null,
        isOperator: Boolean(t.corporateEmployee.isOperator),
        tradeGroupCode: t.corporateEmployee.tradeGroup?.code || '',
        tradeGroupName: t.corporateEmployee.tradeGroup?.name || 'General Labour',
        fromProjectCode: t.fromProject?.projectCode || '',
        fromProjectName: t.fromProject?.projectName || '',
        toProjectCode: t.toProject?.projectCode || '',
        toProjectName: t.toProject?.projectName || '',
      })),
    });
  } catch (error: any) {
    console.error('Error fetching pending HR transfer dispatch:', error);
    res.status(500).json({ error: error.message || 'Failed to load pending HR transfer notifications.' });
  }
};

// ── 3J. POST /api/corporate/transfers/send-to-hr ─────────────────────────────
// Sends a batch Excel email to HO_INTERNAL_LABOR_EMAIL listing approved INTERNAL transfers received by this site.
export const sendTransfersToHR = async (req: Request, res: Response): Promise<void> => {
  try {
    const isSuperAdmin = req.user?.role === 'super_admin';
    // Same Express 5 scoping fix as getPendingHrTransferDispatch: prevent a site-scoped
    // super_admin HR email dispatch from bundling transfers belonging to other sites.
    const rawProjectId = isSuperAdmin
      ? ((req.body?.projectId as string) ||
          (req.query.projectId as string) ||
          (req.query.tenantId as string) ||
          req.resolvedProjectId ||
          req.resolvedTenantId ||
          (req.headers['x-tenant-id'] as string) ||
          (req.headers['x-project-id'] as string) ||
          '')
      : (req.resolvedProjectId || req.resolvedTenantId || req.user?.tenantId || '');

    let targetProjectId: string | undefined;
    if (rawProjectId && rawProjectId !== 'GLOBAL' && rawProjectId !== 'superadmin') {
      const allProjects = await prisma.mF_P_Project.findMany({
        select: { id: true, projectCode: true, projectName: true, subdomain: true },
      });
      const resolved = resolveProjectByCode(rawProjectId, allProjects);
      targetProjectId = resolved?.id || rawProjectId;
    }

    if (!isSuperAdmin && !targetProjectId) {
      res.status(400).json({ error: 'Project context is required.' });
      return;
    }

    const recipientEmail = (process.env.HO_INTERNAL_LABOR_EMAIL || '').trim();
    if (!recipientEmail) {
      res.status(400).json({ error: 'HO_INTERNAL_LABOR_EMAIL is not configured in backend environment (.env).' });
      return;
    }

    const requestedIds = Array.isArray(req.body?.transferIds)
      ? req.body.transferIds.map((v: any) => String(v || '').trim()).filter(Boolean)
      : [];

    const where: any = {
      status: { in: ['scheduled', 'active', 'transferred'] },
      fromProjectId: { not: null },
      hrEmailSentAt: null,
      corporateEmployee: {
        tradeGroup: { employeeType: EmployeeType.INTERNAL },
      },
      ...(targetProjectId ? { toProjectId: targetProjectId } : {}),
      ...(requestedIds.length > 0 ? { id: { in: requestedIds } } : {}),
    };

    const [records, proj, submitter] = await Promise.all([
      prisma.mF_G_EmployeeTransfer.findMany({
        where,
        include: {
          corporateEmployee: {
            select: {
              employeeCode: true,
              fullName: true,
              nicNo: true,
              epfNo: true,
              isOperator: true,
              tradeGroup: { select: { code: true, name: true, employeeType: true } },
            },
          },
          fromProject: { select: { projectCode: true, projectName: true } },
          toProject: { select: { projectCode: true, projectName: true } },
        },
        orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
      }),
      targetProjectId
        ? prisma.mF_P_Project.findUnique({
            where: { id: targetProjectId },
            select: { projectCode: true, projectName: true },
          })
        : Promise.resolve(null),
      !isSuperAdmin && req.user?.userId
        ? prisma.mF_P_User.findUnique({
            where: { id: req.user.userId },
            select: { fullName: true, username: true },
          })
        : Promise.resolve(null),
    ]);

    if (records.length === 0) {
      res.status(400).json({ error: 'No unsent approved internal employee transfers found to send to HR.' });
      return;
    }

    const projectCode = proj?.projectCode || records[0].toProject?.projectCode || 'ALL';
    const projectName = proj?.projectName || (targetProjectId ? 'Project Site' : 'All Project Sites');
    const now = new Date();
    const dateStamp = now.toISOString().split('T')[0];
    const submittedBy = submitter?.fullName || submitter?.username || (isSuperAdmin ? 'Head Office Super Admin' : undefined);

    const exportRows: HrTransferExportRow[] = records.map((t) => ({
      employeeCode: t.corporateEmployee.employeeCode,
      fullName: t.corporateEmployee.fullName,
      nicNo: t.corporateEmployee.nicNo,
      epfNo: t.corporateEmployee.epfNo || null,
      tradeGroupCode: t.corporateEmployee.tradeGroup?.code || '',
      tradeGroupName: t.corporateEmployee.tradeGroup?.name || 'General Labour',
      isOperator: Boolean(t.corporateEmployee.isOperator),
      fromProjectCode: t.fromProject?.projectCode || '',
      fromProjectName: t.fromProject?.projectName || '',
      toProjectCode: t.toProject?.projectCode || '',
      toProjectName: t.toProject?.projectName || '',
      effectiveDate: t.startDate,
      remarks: t.remarks || null,
    }));

    const excelBuffer = await buildHrTransferExcelBuffer({
      projectCode,
      projectName,
      rows: exportRows,
      generatedAt: now,
    });
    const excelFilename = `${projectCode}_Employee_Transfers_HR_${dateStamp}.xlsx`;

    const emailOutcome = await sendHrTransferBatchEmail({
      to: recipientEmail,
      projectCode,
      projectName,
      recordCount: records.length,
      excelFilename,
      excelBuffer,
      submittedBy,
      previewRows: exportRows.map((r) => ({
        employeeCode: r.employeeCode,
        fullName: r.fullName,
        nicNo: r.nicNo,
        tradeGroupName: r.tradeGroupName || 'General Labour',
        fromProjectCode: r.fromProjectCode,
        toProjectCode: r.toProjectCode,
        effectiveDate: new Date(r.effectiveDate).toISOString().split('T')[0],
      })),
    });

    if (!emailOutcome.success) {
      res.status(502).json({
        error: emailOutcome.error || 'Failed to send transfer notification email to HR.',
      });
      return;
    }

    await prisma.mF_G_EmployeeTransfer.updateMany({
      where: { id: { in: records.map((r) => r.id) } },
      data: { hrEmailSentAt: now },
    });

    res.json({
      success: true,
      sentCount: records.length,
      recipientEmail,
      excelFilename,
      mock: Boolean(emailOutcome.mock),
      message: `Sent ${records.length} approved transfer${records.length !== 1 ? 's' : ''} to HR (${recipientEmail}) with Excel attachment.`,
    });
  } catch (error: any) {
    console.error('Error sending transfers to HR:', error);
    res.status(500).json({ error: error.message || 'Failed to send transfers to HR.' });
  }
};

// ── 4. GET /api/corporate/employees ───────────────────────────────────────────
export const getCorporateEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    await syncDueScheduledTransfers();
    const { search, tradeGroupId, status, employeeType, page, limit } = req.query;

    const where: any = {};
    if (status && status !== 'all') {
      where.status = status;
    }
    if (tradeGroupId && tradeGroupId !== 'all') {
      where.tradeGroupId = tradeGroupId;
    }
    if (employeeType && employeeType !== 'all') {
      where.tradeGroup = { employeeType: normalizeEmployeeType(String(employeeType)) };
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { employeeCode: { contains: q, mode: 'insensitive' } },
        { nicNo: { contains: q, mode: 'insensitive' } },
      ];
    }

    const usePagination = page !== undefined || limit !== undefined;
    const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
    const limitNum = Math.min(500, Math.max(1, parseInt(String(limit || '50'), 10) || 50));

    const [items, total] = await Promise.all([
      prisma.mF_G_Employee.findMany({
        where,
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          nicNo: true,
          epfNo: true,
          
          isOperator: true,
          status: true,
          tradeGroupId: true,
          corporateBusinessPartnerId: true,
          currentProjectId: true,
          documentUrl: true,
          resignedAt: true,
          lastWorkingDate: true,
          resignationReason: true,
          resignationRemarks: true,
          tradeGroup: { select: { code: true, name: true, employeeType: true, skillLevel: true } },
          corporateBusinessPartner: { select: { code: true, name: true } },
          currentProject: { select: { id: true, projectCode: true, projectName: true } },
          projectEmployees: {
            where: { status: 'active' },
            take: 1,
            select: {
              project: { select: { id: true, projectCode: true, projectName: true } },
            },
          },
          transfers: {
            where: {
              fromProjectId: null,
              status: { in: ['active', 'scheduled', 'transferred'] },
            },
            orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
            take: 1,
            select: {
              id: true,
              toProjectId: true,
              startDate: true,
              endDate: true,
              status: true,
              toProject: { select: { projectCode: true, projectName: true } },
            },
          },
        },
        orderBy: { employeeCode: 'asc' },
        ...(usePagination ? { skip: (pageNum - 1) * limitNum, take: limitNum } : {}),
      }),
      prisma.mF_G_Employee.count({ where }),
    ]);

    const formatted = items.map((emp) => ({
      id: emp.id,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      nicNo: emp.nicNo,
      epfNo: emp.epfNo,
      
      isOperator: emp.isOperator,
      status: emp.status,
      tradeGroupId: emp.tradeGroupId,
      tradeGroup: emp.tradeGroup?.name || 'General Labour',
      tradeGroupCode: emp.tradeGroup?.code || '',
      employeeType: emp.tradeGroup?.employeeType || EmployeeType.INTERNAL,
      skillLevel: emp.tradeGroup?.skillLevel || SkillLevel.SKILLED,
      businessPartnerId: emp.corporateBusinessPartnerId,
      businessPartner: emp.corporateBusinessPartner?.name || 'Mäga Engineering (Direct)',
      businessPartnerCode: emp.corporateBusinessPartner?.code || '',
      currentProjectId: emp.currentProjectId || null,
      currentProject: emp.currentProject || null,
      activeProject: emp.projectEmployees[0]?.project || null,
      initialTransfer: emp.transfers[0]
        ? {
            id: emp.transfers[0].id,
            toProjectId: emp.transfers[0].toProjectId,
            toProjectCode: emp.transfers[0].toProject?.projectCode || '',
            startDate: emp.transfers[0].startDate.toISOString().split('T')[0],
            endDate: emp.transfers[0].endDate ? emp.transfers[0].endDate.toISOString().split('T')[0] : null,
            status: emp.transfers[0].status,
          }
        : null,
      documentUrl: emp.documentUrl || null,
      resignedAt: emp.resignedAt || null,
      lastWorkingDate: emp.lastWorkingDate ? emp.lastWorkingDate.toISOString().split('T')[0] : null,
      resignationReason: emp.resignationReason || null,
      resignationRemarks: emp.resignationRemarks || null,
    }));

    res.json(
      usePagination
        ? { items: formatted, total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) }
        : { items: formatted, total }
    );
  } catch (error) {
    console.error('Error fetching corporate employees:', error);
    res.status(500).json({ error: 'Failed to fetch corporate employees' });
  }
};

// ── 5. POST /api/corporate/employees ──────────────────────────────────────────
export const createCorporateEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      employeeCode,
      fullName,
      nicNo,
      epfNo,
      tradeGroupId,
      dailyRate,
      isOperator,
      corporateBusinessPartnerId,
      currentProjectId,
      currentWorkingProject,
      effectiveDate,
      startDate,
    } = req.body || {};

    if (!employeeCode || !fullName || !nicNo) {
      res.status(400).json({ error: 'employeeCode, fullName, and nicNo are required' });
      return;
    }

    if (!tradeGroupId || !String(tradeGroupId).trim()) {
      res.status(400).json({ error: 'Trade Group is strictly required. An employee must belong to a Trade Group.' });
      return;
    }
    const targetTradeGroupId = String(tradeGroupId).trim();

    const tradeGroup = await prisma.mF_G_TradeGroup.findUnique({
      where: { id: targetTradeGroupId },
      select: { id: true, employeeType: true, skillLevel: true },
    });
    if (!tradeGroup) {
      res.status(400).json({ error: 'Selected Trade Group was not found.' });
      return;
    }

    const resolvedType = tradeGroup.employeeType;
    const isExt = isExternalEmployeeType(resolvedType);
    if (isExt && !corporateBusinessPartnerId) {
      res.status(400).json({ error: 'Business Partner is required for Supply trade group employees' });
      return;
    }
    const finalBpId = isExt ? corporateBusinessPartnerId : null;

    const cleanCode = employeeCode.trim().toUpperCase();
    const cleanNic = normalizeNic(nicNo);
    const nicCheck = validateNicOrPassport(cleanNic, resolvedType === 'FOREIGN');
    if (!nicCheck.valid) {
      res.status(400).json({ error: nicCheck.reason, suggestion: nicCheck.suggestion });
      return;
    }

    // Resolve project relation first so NIC uniqueness can check same-site for external workers
    const targetProjectInput = currentProjectId || currentWorkingProject;
    let resolvedProjectId: string | null = null;
    let resolvedProjObj: any = null;

    if (targetProjectInput) {
      const allProjects = await prisma.mF_P_Project.findMany({
        select: { id: true, projectCode: true, projectName: true, subdomain: true },
      });
      const resolvedProj = resolveProjectByCode(targetProjectInput, allProjects);
      if (resolvedProj) {
        resolvedProjectId = resolvedProj.id;
        resolvedProjObj = resolvedProj;
      }
    }

    // Check duplicate code or NIC (INTERNAL = globally unique, EXTERNAL = unique per site)
    const [existingByCode, existingByNic] = await Promise.all([
      prisma.mF_G_Employee.findFirst({
        where: { employeeCode: { equals: cleanCode, mode: 'insensitive' } },
        select: { id: true, employeeCode: true, fullName: true },
      }),
      findNicConflict({
        nic: cleanNic,
        employeeType: resolvedType,
        projectId: resolvedProjectId,
      }),
    ]);

    if (existingByCode) {
      res.status(409).json({
        error: `Employee Code ${cleanCode} already exists (${existingByCode.fullName}).`,
      });
      return;
    }
    if (existingByNic) {
      res.status(409).json({
        error: formatNicConflictMessage(cleanNic, existingByNic, resolvedProjectId || undefined),
      });
      return;
    }

    // Validate optional effective date for initial site assignment so Super Admin can register
    // backlog workers with past dates or schedule future mobilizations instead of hardcoding today.
    const todayColombo = getColomboTodayUtc();
    const rawEffectiveDate = effectiveDate ?? startDate;
    let effectiveStartDate = todayColombo;
    if (resolvedProjObj && rawEffectiveDate !== undefined && rawEffectiveDate !== null && String(rawEffectiveDate).trim() !== '') {
      const parsed = parseIsoDateParam(String(rawEffectiveDate));
      if (!parsed) {
        res.status(400).json({ error: 'Invalid effective date. Use YYYY-MM-DD format.' });
        return;
      }
      effectiveStartDate = parsed;
    }
    const isFutureScheduled = Boolean(resolvedProjObj) && effectiveStartDate.getTime() > todayColombo.getTime();

    const manualRateNum =
      dailyRate !== undefined && dailyRate !== null && dailyRate !== '' && !isNaN(Number(dailyRate))
        ? Number(dailyRate)
        : null;
    const positiveManualRate = manualRateNum !== null && manualRateNum > 0 ? manualRateNum : null;

    // Pre-resolve the site rate before the transaction to avoid nested global-client round-trips.
    const preResolvedSiteRate =
      resolvedProjObj && !isFutureScheduled
        ? await resolveProjectTradeRate(resolvedProjObj.id, targetTradeGroupId)
        : null;

    const { created, initialTransfer } = await prisma.$transaction(
      async (tx) => {
        const emp = await tx.mF_G_Employee.create({
          data: {
            employeeCode: employeeCode.trim().toUpperCase(),
            fullName: fullName.trim(),
            nicNo: cleanNic,
            epfNo: epfNo ? epfNo.trim() : null,
            tradeGroupId: targetTradeGroupId,
            dailyRate: !isPriceModelEmployeeType(resolvedType) ? positiveManualRate : null,
            isOperator: Boolean(isOperator),
            corporateBusinessPartnerId: finalBpId,
            // Future-dated employees stay in Central Pool until syncDueScheduledTransfers activates them.
            currentProjectId: resolvedProjObj && !isFutureScheduled ? resolvedProjObj.id : null,
            documentUrl: req.body.documentUrl || null,
            status: req.body.status || 'active',
          },
          include: {
            tradeGroup: true,
            corporateBusinessPartner: true,
          },
        });

        let createdTransfer = null;
        if (resolvedProjObj) {
          if (!isFutureScheduled) {
            const { dailyRate: resolvedSiteRate, hasSpecialRate } = computeInitialSiteRate({
              employeeType: resolvedType,
              projectTradeRate: preResolvedSiteRate,
              manualRate: positiveManualRate,
            });

            await tx.mF_P_Employee.upsert({
              where: {
                projectId_corporateEmployeeId: {
                  projectId: resolvedProjObj.id,
                  corporateEmployeeId: emp.id,
                },
              },
              update: {
                status: 'active',
                callingName: fullName.trim().split(' ')[0],
                dailyRate: resolvedSiteRate,
                hasSpecialRate,
                tradeGroupId: emp.tradeGroupId,
                businessPartnerId: finalBpId,
                isOperator: Boolean(isOperator),
              },
              create: {
                projectId: resolvedProjObj.id,
                corporateEmployeeId: emp.id,
                callingName: fullName.trim().split(' ')[0],
                status: 'active',
                dailyRate: resolvedSiteRate,
                hasSpecialRate,
                tradeGroupId: emp.tradeGroupId,
                businessPartnerId: finalBpId,
                isOperator: Boolean(isOperator),
              },
            });
          }

          createdTransfer = await tx.mF_G_EmployeeTransfer.create({
            data: {
              corporateEmployeeId: emp.id,
              fromProjectId: null,
              toProjectId: resolvedProjObj.id,
              startDate: effectiveStartDate,
              status: isFutureScheduled ? 'scheduled' : 'active',
              remarks: isFutureScheduled
                ? 'Scheduled initial assignment upon employee registration'
                : 'Initial assignment upon employee registration',
            },
          });
        }

        return { created: emp, initialTransfer: createdTransfer };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    res.status(201).json({
      success: true,
      message: isFutureScheduled
        ? `Global employee created and scheduled for ${resolvedProjObj.projectCode} effective ${effectiveStartDate.toISOString().split('T')[0]}`
        : 'Global employee created successfully',
      employee: created,
      initialTransfer: initialTransfer
        ? {
            id: initialTransfer.id,
            toProjectId: initialTransfer.toProjectId,
            toProjectCode: resolvedProjObj?.projectCode || '',
            startDate: initialTransfer.startDate.toISOString().split('T')[0],
            endDate: null,
            status: initialTransfer.status,
          }
        : null,
    });
  } catch (error: any) {
    console.error('Error creating corporate employee:', error);
    res.status(500).json({ error: error.message || 'Failed to create corporate employee' });
  }
};

// ── 5A. PATCH /api/corporate/transfers/:id/effective-date ─────────────────────
/**
 * Finds the earliest time entry or daily assignment date for an employee on a project
 * within `[fromDateInclusive, toDateExclusive)` so effective-date edits cannot orphan logged work.
 */
async function findConflictingSiteWorkDate(
  projectId: string,
  corporateEmployeeId: string,
  fromDateInclusive: Date | null,
  toDateExclusive: Date
): Promise<string | null> {
  const siteEmp = await prisma.mF_P_Employee.findUnique({
    where: {
      projectId_corporateEmployeeId: {
        projectId,
        corporateEmployeeId,
      },
    },
    select: { id: true },
  });
  if (!siteEmp) return null;

  const dateFilter = {
    ...(fromDateInclusive ? { gte: fromDateInclusive } : {}),
    lt: toDateExclusive,
  };

  const [earliestEntry, earliestAssignment] = await Promise.all([
    prisma.mF_OP_TimeEntry.findFirst({
      where: {
        projectId,
        employeeId: siteEmp.id,
        date: dateFilter,
      },
      orderBy: { date: 'asc' },
      select: { date: true },
    }),
    prisma.mF_OP_DailyAssignment.findFirst({
      where: {
        employeeId: siteEmp.id,
        dailySheet: {
          projectId,
          date: dateFilter,
        },
      },
      orderBy: { dailySheet: { date: 'asc' } },
      select: { dailySheet: { select: { date: true } } },
    }),
  ]);

  const candidates = [earliestEntry?.date, earliestAssignment?.dailySheet?.date]
    .filter((d): d is Date => Boolean(d))
    .map((d) => normalizeToUtcDate(d).getTime());

  if (candidates.length === 0) return null;
  return new Date(Math.min(...candidates)).toISOString().split('T')[0];
}

/**
 * Updates `MF_G_EmployeeTransfer.startDate` for backlog corrections or rescheduling while keeping
 * linked prior closeouts, site employee status, and logged attendance/assignments consistent.
 */
async function updateTransferEffectiveDateRecord(
  transferId: string,
  newDate: Date
): Promise<
  | { ok: true; transfer: any; message: string; demotedToScheduled: boolean }
  | { ok: false; status: number; error: string }
> {
  const transfer = await prisma.mF_G_EmployeeTransfer.findUnique({
    where: { id: transferId },
    include: {
      corporateEmployee: {
        include: {
          tradeGroup: { select: { id: true, name: true, employeeType: true, skillLevel: true } },
        },
      },
      fromProject: { select: { id: true, projectCode: true, projectName: true } },
      toProject: { select: { id: true, projectCode: true, projectName: true } },
    },
  });

  if (!transfer) {
    return { ok: false, status: 404, error: 'Transfer record not found.' };
  }

  if (!['active', 'scheduled', 'transferred'].includes(transfer.status)) {
    return {
      ok: false,
      status: 400,
      error: `Cannot change effective date for a transfer with status '${transfer.status}'.`,
    };
  }

  const fmt = (d: Date) => d.toISOString().split('T')[0];
  const oldDate = normalizeToUtcDate(transfer.startDate);
  if (newDate.getTime() === oldDate.getTime()) {
    return { ok: true, transfer, message: 'Effective date unchanged.', demotedToScheduled: false };
  }

  if (transfer.corporateEmployee.status === 'resigned' && transfer.corporateEmployee.lastWorkingDate) {
    const lastDay = normalizeToUtcDate(transfer.corporateEmployee.lastWorkingDate);
    if (newDate.getTime() > lastDay.getTime()) {
      return {
        ok: false,
        status: 400,
        error: `Effective date cannot be after the employee's last working date (${fmt(lastDay)}).`,
      };
    }
  }

  const allTransfers = await prisma.mF_G_EmployeeTransfer.findMany({
    where: {
      corporateEmployeeId: transfer.corporateEmployeeId,
      status: { in: ['active', 'scheduled', 'transferred'] },
    },
    include: {
      toProject: { select: { id: true, projectCode: true } },
    },
    orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
  });

  const idx = allTransfers.findIndex((t) => t.id === transfer.id);
  const prev = idx > 0 ? allTransfers[idx - 1] : null;
  const next = idx >= 0 && idx < allTransfers.length - 1 ? allTransfers[idx + 1] : null;

  // Treat the prior closed transfer as linked when its endDate matches this transfer's current startDate.
  const prevIsLinked = Boolean(
    prev &&
      prev.status === 'transferred' &&
      prev.endDate &&
      normalizeToUtcDate(prev.endDate).getTime() === oldDate.getTime() &&
      (!transfer.fromProjectId || prev.toProjectId === transfer.fromProjectId)
  );

  if (prev) {
    const prevStart = normalizeToUtcDate(prev.startDate);
    if (newDate.getTime() < prevStart.getTime()) {
      return {
        ok: false,
        status: 400,
        error: `Effective date cannot be earlier than the previous assignment start date (${fmt(prevStart)}).`,
      };
    }
    if (!prevIsLinked && prev.endDate) {
      const prevEnd = normalizeToUtcDate(prev.endDate);
      if (newDate.getTime() < prevEnd.getTime()) {
        return {
          ok: false,
          status: 400,
          error: `Effective date cannot overlap the previous assignment ending ${fmt(prevEnd)}.`,
        };
      }
    }
  }

  if (transfer.endDate) {
    const ownEnd = normalizeToUtcDate(transfer.endDate);
    if (newDate.getTime() > ownEnd.getTime()) {
      return {
        ok: false,
        status: 400,
        error: `Effective date cannot be after this transfer's end date (${fmt(ownEnd)}).`,
      };
    }
  }

  if (next) {
    const nextStart = normalizeToUtcDate(next.startDate);
    if (newDate.getTime() > nextStart.getTime()) {
      return {
        ok: false,
        status: 400,
        error: `Effective date cannot be after the next transfer's start date (${fmt(nextStart)}).`,
      };
    }
  }

  // Moving forward must not orphan logged attendance or assignments at the destination site.
  if (newDate.getTime() > oldDate.getTime()) {
    const conflictDate = await findConflictingSiteWorkDate(
      transfer.toProjectId,
      transfer.corporateEmployeeId,
      prev ? oldDate : null,
      newDate
    );
    if (conflictDate) {
      return {
        ok: false,
        status: 409,
        error: `Cannot move effective date to ${fmt(newDate)}. Existing time entry or assignment found on ${conflictDate} for project ${transfer.toProject?.projectCode || transfer.toProjectId}.`,
      };
    }
  }

  // Moving earlier when linked to a previous site must not invalidate work already logged there.
  if (newDate.getTime() < oldDate.getTime() && prevIsLinked && prev) {
    const prevConflict = await findConflictingSiteWorkDate(
      prev.toProjectId,
      transfer.corporateEmployeeId,
      newDate,
      oldDate
    );
    if (prevConflict) {
      return {
        ok: false,
        status: 409,
        error: `Cannot move effective date earlier to ${fmt(newDate)}. Existing time entry or assignment found on ${prevConflict} at previous site (${prev.toProject?.projectCode || prev.toProjectId}).`,
      };
    }
  }

  const todayColombo = getColomboTodayUtc();
  const isOpenLatest = !transfer.endDate && !next;
  const promoteToActive = transfer.status === 'scheduled' && newDate.getTime() <= todayColombo.getTime();
  const demoteToScheduled = transfer.status === 'active' && newDate.getTime() > todayColombo.getTime();

  if (promoteToActive && !isOpenLatest) {
    return {
      ok: false,
      status: 400,
      error: 'Cannot activate a scheduled transfer that already has a later transfer or end date.',
    };
  }
  if (demoteToScheduled && !isOpenLatest) {
    return {
      ok: false,
      status: 400,
      error: 'Cannot reschedule an active transfer to a future date because a later transfer or end date exists.',
    };
  }
  if (demoteToScheduled && transfer.fromProjectId && !prevIsLinked) {
    return {
      ok: false,
      status: 400,
      error: 'Cannot move an active inter-project transfer to a future date because the previous site assignment is not linked.',
    };
  }

  const targetSiteDailyRate = promoteToActive
    ? await resolveSiteEmployeeDailyRate(transfer.toProjectId, transfer.corporateEmployee)
    : 0;

  const updated = await prisma.$transaction(
    async (tx) => {
      if (promoteToActive) {
        await tx.mF_G_EmployeeTransfer.updateMany({
          where: {
            corporateEmployeeId: transfer.corporateEmployeeId,
            status: 'active',
            id: { not: transfer.id },
            endDate: null,
          },
          data: {
            status: 'transferred',
            endDate: newDate,
          },
        });

        const nextTransfer = await tx.mF_G_EmployeeTransfer.update({
          where: { id: transfer.id },
          data: { startDate: newDate, status: 'active' },
          include: {
            corporateEmployee: {
              include: { tradeGroup: { select: { name: true, employeeType: true } } },
            },
            fromProject: { select: { id: true, projectCode: true, projectName: true } },
            toProject: { select: { id: true, projectCode: true, projectName: true } },
          },
        });

        if (transfer.fromProjectId) {
          await tx.mF_P_Employee.updateMany({
            where: {
              corporateEmployeeId: transfer.corporateEmployeeId,
              projectId: transfer.fromProjectId,
              status: { not: 'resigned' },
            },
            data: { status: 'inactive' },
          });
        }

        await tx.mF_P_Employee.upsert({
          where: {
            projectId_corporateEmployeeId: {
              projectId: transfer.toProjectId,
              corporateEmployeeId: transfer.corporateEmployeeId,
            },
          },
          update: {
            status: 'active',
            dailyRate: targetSiteDailyRate,
            hasSpecialRate: false,
            tradeGroupId: transfer.corporateEmployee.tradeGroupId,
            businessPartnerId: transfer.corporateEmployee.corporateBusinessPartnerId,
            isOperator: transfer.corporateEmployee.isOperator,
          },
          create: {
            projectId: transfer.toProjectId,
            corporateEmployeeId: transfer.corporateEmployeeId,
            callingName: transfer.corporateEmployee.fullName.split(' ')[0] || transfer.corporateEmployee.fullName,
            status: 'active',
            dailyRate: targetSiteDailyRate,
            hasSpecialRate: false,
            tradeGroupId: transfer.corporateEmployee.tradeGroupId,
            businessPartnerId: transfer.corporateEmployee.corporateBusinessPartnerId,
            isOperator: transfer.corporateEmployee.isOperator,
          },
        });

        await tx.mF_G_Employee.update({
          where: { id: transfer.corporateEmployeeId },
          data: { currentProjectId: transfer.toProjectId },
        });

        return nextTransfer;
      }

      if (demoteToScheduled) {
        const nextTransfer = await tx.mF_G_EmployeeTransfer.update({
          where: { id: transfer.id },
          data: { startDate: newDate, status: 'scheduled' },
          include: {
            corporateEmployee: {
              include: { tradeGroup: { select: { name: true, employeeType: true } } },
            },
            fromProject: { select: { id: true, projectCode: true, projectName: true } },
            toProject: { select: { id: true, projectCode: true, projectName: true } },
          },
        });

        await tx.mF_P_Employee.updateMany({
          where: {
            corporateEmployeeId: transfer.corporateEmployeeId,
            projectId: transfer.toProjectId,
            status: { not: 'resigned' },
          },
          data: { status: 'inactive' },
        });

        if (prevIsLinked && prev) {
          await tx.mF_G_EmployeeTransfer.update({
            where: { id: prev.id },
            data: { status: 'active', endDate: null },
          });
          await tx.mF_P_Employee.updateMany({
            where: {
              corporateEmployeeId: transfer.corporateEmployeeId,
              projectId: prev.toProjectId,
              status: { not: 'resigned' },
            },
            data: { status: 'active' },
          });
          await tx.mF_G_Employee.update({
            where: { id: transfer.corporateEmployeeId },
            data: { currentProjectId: prev.toProjectId },
          });
        } else {
          await tx.mF_G_Employee.update({
            where: { id: transfer.corporateEmployeeId },
            data: { currentProjectId: null },
          });
        }

        return nextTransfer;
      }

      if (prevIsLinked && prev) {
        await tx.mF_G_EmployeeTransfer.update({
          where: { id: prev.id },
          data: { endDate: newDate },
        });
      }

      return tx.mF_G_EmployeeTransfer.update({
        where: { id: transfer.id },
        data: { startDate: newDate },
        include: {
          corporateEmployee: {
            include: { tradeGroup: { select: { name: true, employeeType: true } } },
          },
          fromProject: { select: { id: true, projectCode: true, projectName: true } },
          toProject: { select: { id: true, projectCode: true, projectName: true } },
        },
      });
    },
    { maxWait: 10000, timeout: 20000 }
  );

  const message = promoteToActive
    ? `Effective date updated to ${fmt(newDate)} and transfer activated.`
    : demoteToScheduled
    ? `Effective date updated to ${fmt(newDate)} and transfer moved to scheduled.`
    : `Effective date updated to ${fmt(newDate)}.`;

  return { ok: true, transfer: updated, message, demotedToScheduled: demoteToScheduled };
}

export const updateCorporateTransferEffectiveDate = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const rawDate = req.body?.effectiveDate ?? req.body?.startDate;
    const parsedDate = parseIsoDateParam(rawDate);
    if (!parsedDate) {
      res.status(400).json({ error: 'Valid effectiveDate (YYYY-MM-DD) is required.' });
      return;
    }

    const result = await updateTransferEffectiveDateRecord(id, parsedDate);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json({
      success: true,
      message: result.message,
      transfer: result.transfer,
    });
  } catch (error: any) {
    console.error('Error updating transfer effective date:', error);
    res.status(500).json({ error: error.message || 'Failed to update transfer effective date.' });
  }
};

// ── 5B. PUT /api/corporate/employees/:id ───────────────────────────────────────
export const updateCorporateEmployee = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const {
      fullName,
      nicNo,
      epfNo,
      tradeGroupId,
      dailyRate,
      isOperator,
      corporateBusinessPartnerId,
      status,
      documentUrl,
      initialEffectiveDate,
    } = req.body || {};

    const existing = await prisma.mF_G_Employee.findUnique({
      where: { id },
      include: { tradeGroup: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Corporate employee not found' });
      return;
    }

    const targetTgId = tradeGroupId ? String(tradeGroupId).trim() : existing.tradeGroupId;
    const targetTg = await prisma.mF_G_TradeGroup.findUnique({
      where: { id: targetTgId },
      select: { id: true, employeeType: true, skillLevel: true },
    });
    if (!targetTg) {
      res.status(400).json({ error: 'Selected Trade Group was not found.' });
      return;
    }

    if (nicNo !== undefined) {
      const cleanNic = normalizeNic(nicNo);
      const nicFormatCheck = validateNicOrPassport(cleanNic, targetTg.employeeType === 'FOREIGN');
      if (!nicFormatCheck.valid) {
        res.status(400).json({ error: nicFormatCheck.reason, suggestion: nicFormatCheck.suggestion });
        return;
      }
      if (cleanNic !== normalizeNic(existing.nicNo)) {
        const nicCheck = await findNicConflict({
          nic: cleanNic,
          employeeType: targetTg.employeeType,
          projectId: existing.currentProjectId,
          excludeEmployeeId: id,
        });
        if (nicCheck) {
          res.status(409).json({
            error: formatNicConflictMessage(cleanNic, nicCheck, existing.currentProjectId || undefined),
          });
          return;
        }
      }
    }

    // Allow both internal and external employees to be marked as resigned; transfers remain INTERNAL-only.
    const isExt = isExternalEmployeeType(targetTg.employeeType);
    const finalBpId = isExt
      ? (corporateBusinessPartnerId !== undefined ? corporateBusinessPartnerId : existing.corporateBusinessPartnerId)
      : null;

    if (isExt && !finalBpId) {
      res.status(400).json({ error: 'Business Partner is required for Supply trade group employees' });
      return;
    }

    // Apply initial assignment effective-date change before profile writes so a 400/409 conflict
    // leaves the employee record untouched.
    let initialDateDemotedToScheduled = false;
    if (initialEffectiveDate !== undefined && initialEffectiveDate !== null && String(initialEffectiveDate).trim() !== '') {
      const parsedInitialDate = parseIsoDateParam(String(initialEffectiveDate));
      if (!parsedInitialDate) {
        res.status(400).json({ error: 'Invalid initial effective date. Use YYYY-MM-DD format.' });
        return;
      }
      const initialTransfer = await prisma.mF_G_EmployeeTransfer.findFirst({
        where: {
          corporateEmployeeId: id,
          fromProjectId: null,
          status: { in: ['active', 'scheduled', 'transferred'] },
        },
        orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      if (!initialTransfer) {
        res.status(404).json({ error: 'No initial assignment transfer record found for this employee.' });
        return;
      }
      const dateResult = await updateTransferEffectiveDateRecord(initialTransfer.id, parsedInitialDate);
      if (!dateResult.ok) {
        res.status(dateResult.status).json({ error: dateResult.error });
        return;
      }
      initialDateDemotedToScheduled = dateResult.demotedToScheduled;
    }

    const usesPriceModel = isPriceModelEmployeeType(targetTg.employeeType);
    const hasManualRate = dailyRate !== undefined && dailyRate !== '' && !isNaN(Number(dailyRate));

    const updated = await prisma.mF_G_Employee.update({
      where: { id },
      data: {
        ...(fullName ? { fullName: fullName.trim() } : {}),
        ...(nicNo ? { nicNo: normalizeNic(nicNo) } : {}),
        ...(epfNo !== undefined ? { epfNo: epfNo ? epfNo.trim() : null } : {}),
        ...(tradeGroupId ? { tradeGroupId: targetTgId } : {}),
        ...(hasManualRate && !usesPriceModel ? { dailyRate: Number(dailyRate) } : {}),
        ...(isOperator !== undefined ? { isOperator: Boolean(isOperator) } : {}),
        corporateBusinessPartnerId: finalBpId,
        ...(status ? { status } : {}),
        ...(documentUrl !== undefined ? { documentUrl: documentUrl || null } : {}),
      },
      include: {
        tradeGroup: true,
        corporateBusinessPartner: true,
        currentProject: { select: { id: true, projectCode: true, projectName: true } },
      },
    });

    // Sync site employees (MF_P_Employee)
    // Skip flipping site status back to 'active' if the initial transfer was just moved to a future date.
    const shouldSyncSiteStatus = Boolean(status) && !(initialDateDemotedToScheduled && status === 'active');
    await prisma.mF_P_Employee.updateMany({
      where: { corporateEmployeeId: id },
      data: {
        ...(fullName ? { callingName: fullName.trim().split(' ')[0] } : {}),
        ...(hasManualRate && !usesPriceModel ? { dailyRate: Number(dailyRate) } : {}),
        ...(tradeGroupId ? { tradeGroupId: targetTgId } : {}),
        businessPartnerId: finalBpId,
        ...(isOperator !== undefined ? { isOperator: Boolean(isOperator) } : {}),
        ...(shouldSyncSiteStatus ? { status } : {}),
      },
    });

    // If tradeGroup changed to Supply/Foreign, sync each site employee's dailyRate from that site's Price Model
    if (tradeGroupId && usesPriceModel) {
      const siteEmps = await prisma.mF_P_Employee.findMany({
        where: { corporateEmployeeId: id },
        select: { id: true, projectId: true },
      });
      for (const se of siteEmps) {
        const pmRate = await resolveProjectTradeRate(se.projectId, targetTgId);
        if (pmRate !== null) {
          await prisma.mF_P_Employee.update({
            where: { id: se.id },
            data: { dailyRate: pmRate },
          });
        }
      }
    }

    res.json({
      success: true,
      message: 'Corporate employee updated successfully',
      employee: updated,
    });
  } catch (error: any) {
    console.error('Error updating corporate employee:', error);
    res.status(500).json({ error: error.message || 'Failed to update corporate employee' });
  }
};

/**
 * Deduplicates legacy case/alias variants in MF_G_UNIT_MASTER (e.g. seeded
 * "Hrs" / "Running Hours" vs auto-created "hrs" / "hrs", or "Days" vs "day").
 * Prefers the descriptive row whose name differs from its raw code so dropdowns
 * show canonical master records without breaking foreign keys on legacy rows.
 */
function pickCanonicalUnitRow<T extends { code: string; name: string }>(existing: T | undefined, candidate: T): T {
  if (!existing) return candidate;
  const existingDescriptive = existing.name.trim().toLowerCase() !== existing.code.trim().toLowerCase();
  const candidateDescriptive = candidate.name.trim().toLowerCase() !== candidate.code.trim().toLowerCase();
  if (!existingDescriptive && candidateDescriptive) return candidate;
  return existing;
}

function getCanonicalUnitAlias(raw: string): string | null {
  const lower = raw.trim().toLowerCase();
  if (lower === 'hr' || lower === 'hrs' || lower === 'hour' || lower === 'hours') return 'hrs';
  if (lower === 'day' || lower === 'days') return 'days';
  if (lower === 'km' || lower === 'kms' || lower === 'kilometer' || lower === 'kilometers') return 'km';
  if (lower === 'mth' || lower === 'month' || lower === 'months') return 'mth';
  if (lower === 'ton' || lower === 'tons' || lower === 'tonne' || lower === 'tonnes') return 'ton';
  if (lower === 'tri' || lower === 'trip' || lower === 'trips') return 'tri';
  if (lower === 'ex.hrs' || lower === 'exhrs' || lower === 'ex hr' || lower === 'ex hrs') return 'ex.hrs';
  return null;
}

async function resolveCanonicalMasterUnits(db: Pick<typeof prisma, 'mF_G_UnitMaster'>) {
  const allUnits = await db.mF_G_UnitMaster.findMany({
    select: { id: true, code: true, name: true, category: true },
    orderBy: { code: 'asc' },
  });

  const byKey = new Map<string, (typeof allUnits)[0]>();
  for (const u of allUnits) {
    const key = getCanonicalUnitAlias(u.code) ?? u.code.trim().toLowerCase();
    byKey.set(key, pickCanonicalUnitRow(byKey.get(key), u));
  }

  return {
    items: Array.from(byKey.values()).sort((a, b) => a.code.localeCompare(b.code)),
    byKey,
  };
}

/**
 * Resolves a requested unit string to an exact MF_G_UNIT_MASTER.code value
 * before writing MF_G_EQUIPMENT or MF_L_EQUIPMENT, preventing case-mismatch
 * foreign-key failures (e.g. "Km" vs "km" or "Month" vs "mth").
 */
async function resolveUnitMasterCode(
  db: Pick<typeof prisma, 'mF_G_UnitMaster'>,
  rawUnit: string | null | undefined,
  defaultToHrs = true
): Promise<{ code: string | null; validCodes: string[] }> {
  const { items, byKey } = await resolveCanonicalMasterUnits(db);
  const validCodes = items.map((u) => u.code);

  const trimmed = (rawUnit ?? '').trim();
  if (!trimmed) {
    if (!defaultToHrs) return { code: null, validCodes };
    return { code: byKey.get('hrs')?.code ?? validCodes[0] ?? 'Hrs', validCodes };
  }

  const lower = trimmed.toLowerCase();
  const aliasKey = getCanonicalUnitAlias(lower);
  const match = (aliasKey ? byKey.get(aliasKey) : undefined) ?? byKey.get(lower);
  return { code: match?.code ?? null, validCodes };
}

// ── 6B. GET /api/corporate/units ──────────────────────────────────────────────
export const getCorporateUnits = async (_req: Request, res: Response): Promise<void> => {
  try {
    const { items } = await resolveCanonicalMasterUnits(prisma);
    res.json({ items, total: items.length });
  } catch (error) {
    console.error('Error fetching unit master list:', error);
    res.status(500).json({ error: 'Failed to fetch unit master list' });
  }
};

// ── 7. GET /api/corporate/equipment ───────────────────────────────────────────
export const getCorporateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search, type, status } = req.query;

    const where: any = {};
    if (status && status !== 'all') where.status = status;
    if (type && type !== 'all') where.type = type;
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { standardEquipmentNumber: { contains: q, mode: 'insensitive' } },
        { equipmentName: { contains: q, mode: 'insensitive' } },
        { vehicleNo: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.mF_G_Equipment.findMany({
        where,
        include: {
          currentProject: { select: { id: true, projectCode: true, projectName: true } },
          businesspartner: { select: { id: true, code: true, name: true } },
        },
        orderBy: { standardEquipmentNumber: 'asc' },
      }),
      prisma.mF_G_Equipment.count({ where }),
    ]);

    res.json({ items, total });
  } catch (error) {
    console.error('Error fetching corporate equipment:', error);
    res.status(500).json({ error: 'Failed to fetch corporate equipment' });
  }
};

// ── 8. POST /api/corporate/equipment ──────────────────────────────────────────
export const createCorporateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      standardEquipmentNumber,
      equipmentName,
      condition,
      unit,
      costRate,
      dailyRate,
      vehicleNo,
      type,
      currentProjectId,
      currentWorkingProject,
      businessPartnerId,
    } = req.body || {};

    const code = (standardEquipmentNumber || '').trim().toUpperCase();
    if (!code) {
      res.status(400).json({ error: 'standardEquipmentNumber is required' });
      return;
    }

    const existing = await prisma.mF_G_Equipment.findFirst({
      where: { standardEquipmentNumber: code },
    });
    if (existing) {
      res.status(409).json({ error: `Equipment ${code} already exists` });
      return;
    }

    // Resolve project relation
    const targetProjectInput = currentProjectId || currentWorkingProject;
    let resolvedProjectId: string | null = null;

    if (targetProjectInput) {
      const allProjects = await prisma.mF_P_Project.findMany({
        select: { id: true, projectCode: true, projectName: true, subdomain: true },
      });
      const resolvedProj = resolveProjectByCode(targetProjectInput, allProjects);
      if (resolvedProj) {
        resolvedProjectId = resolvedProj.id;
      }
    }

    // Resolve business partner relation
    let resolvedBpId: string | null = null;
    const bpInput = businessPartnerId || (req.body as any).businessPartner || (req.body as any).bpCode;
    if (
      bpInput &&
      typeof bpInput === 'string' &&
      bpInput.trim() &&
      bpInput.trim() !== '-' &&
      bpInput.trim() !== '0' &&
      bpInput.toLowerCase() !== 'none' &&
      bpInput.toLowerCase() !== 'n/a'
    ) {
      const trimmed = bpInput.trim();
      const bpRecord = await prisma.mF_G_BusinessPartner.findFirst({
        where: {
          OR: [
            { id: trimmed },
            { code: { equals: trimmed, mode: 'insensitive' } },
            { name: { equals: trimmed, mode: 'insensitive' } },
          ],
        },
      });
      if (bpRecord) {
        resolvedBpId = bpRecord.id;
      } else {
        res.status(400).json({ error: `Business Partner '${trimmed}' is not registered in the system.` });
        return;
      }
    }

    // Validate & resolve unit against MF_G_UNIT_MASTER before inserting so invalid
    // values or casing mismatches (e.g. "Km" vs "km") return 400 instead of a FK error.
    const { code: resolvedUnit, validCodes: validUnitCodes } = await resolveUnitMasterCode(prisma, unit, true);
    if (!resolvedUnit) {
      res.status(400).json({
        error: `Unit '${String(unit).trim()}' is not registered in Unit Master. Valid units: ${validUnitCodes.join(', ')}.`,
      });
      return;
    }

    const created = await prisma.mF_G_Equipment.create({
      data: {
        standardEquipmentNumber: code,
        equipmentName: (equipmentName || code).trim(),
        condition: condition || 'DRY',
        unit: resolvedUnit,
        costRate: costRate !== undefined && costRate !== '' && !isNaN(Number(costRate)) ? Number(costRate) : null,
        dailyRate: dailyRate !== undefined && dailyRate !== '' && !isNaN(Number(dailyRate)) ? Number(dailyRate) : null,
        vehicleNo: vehicleNo ? vehicleNo.trim() : null,
        type: type || null,
        businessPartnerId: resolvedBpId,
        currentProjectId: resolvedProjectId,
        status: 'active',
      },
      include: {
        currentProject: { select: { id: true, projectCode: true, projectName: true } },
        businesspartner: { select: { id: true, code: true, name: true } },
      },
    });

    // Auto-provision to site project (MF_L_EQUIPMENT) if project assigned
    if (resolvedProjectId) {
      await prisma.mF_P_Equipment.upsert({
        where: {
          projectId_corporateEquipmentId: {
            projectId: resolvedProjectId,
            corporateEquipmentId: created.id,
          },
        },
        update: {
          condition: created.condition,
          costRate: created.costRate,
          status: 'active',
          meterUnitCode: resolvedUnit,
          ownerPartnerId: resolvedBpId,
        },
        create: {
          projectId: resolvedProjectId,
          corporateEquipmentId: created.id,
          condition: created.condition,
          costRate: created.costRate,
          status: 'active',
          meterUnitCode: resolvedUnit,
          ownerPartnerId: resolvedBpId,
        },
      });
    }

    res.status(201).json({
      success: true,
      message: 'Global equipment created successfully',
      equipment: created,
    });
  } catch (error: any) {
    console.error('Error creating corporate equipment:', error);
    res.status(500).json({ error: error.message || 'Failed to create equipment' });
  }
};

// ── 8A. PUT /api/corporate/equipment/:id ───────────────────────────────────────
export const updateCorporateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const {
      standardEquipmentNumber,
      equipmentName,
      condition,
      unit,
      costRate,
      dailyRate,
      vehicleNo,
      type,
      status,
      businessPartnerId,
    } = req.body || {};

    const existing = await prisma.mF_G_Equipment.findUnique({
      where: { id },
    });

    if (!existing) {
      res.status(404).json({ error: 'Equipment not found' });
      return;
    }

    if (standardEquipmentNumber && standardEquipmentNumber.trim().toUpperCase() !== existing.standardEquipmentNumber) {
      const codeCheck = await prisma.mF_G_Equipment.findFirst({
        where: {
          standardEquipmentNumber: standardEquipmentNumber.trim().toUpperCase(),
          id: { not: id },
        },
      });
      if (codeCheck) {
        res.status(409).json({ error: `Equipment number ${standardEquipmentNumber} already exists` });
        return;
      }
    }

    // Resolve business partner relation if provided
    let resolvedBpId: string | null | undefined = undefined;
    const bpInput = businessPartnerId !== undefined ? businessPartnerId : ((req.body as any).businessPartner || (req.body as any).bpCode);
    if (bpInput !== undefined) {
      if (
        !bpInput ||
        typeof bpInput !== 'string' ||
        !bpInput.trim() ||
        bpInput.trim() === '-' ||
        bpInput.trim() === '0' ||
        bpInput.toLowerCase() === 'none' ||
        bpInput.toLowerCase() === 'n/a'
      ) {
        resolvedBpId = null;
      } else {
        const trimmed = bpInput.trim();
        const bpRecord = await prisma.mF_G_BusinessPartner.findFirst({
          where: {
            OR: [
              { id: trimmed },
              { code: { equals: trimmed, mode: 'insensitive' } },
              { name: { equals: trimmed, mode: 'insensitive' } },
            ],
          },
        });
        if (bpRecord) {
          resolvedBpId = bpRecord.id;
        } else {
          res.status(400).json({ error: `Business Partner '${trimmed}' is not registered in the system.` });
          return;
        }
      }
    }

    let resolvedUnit: string | undefined = undefined;
    if (unit !== undefined) {
      const { code: matchedUnit, validCodes: validUnitCodes } = await resolveUnitMasterCode(prisma, unit, true);
      if (!matchedUnit) {
        res.status(400).json({
          error: `Unit '${String(unit).trim()}' is not registered in Unit Master. Valid units: ${validUnitCodes.join(', ')}.`,
        });
        return;
      }
      resolvedUnit = matchedUnit;
    }

    const updated = await prisma.mF_G_Equipment.update({
      where: { id },
      data: {
        ...(standardEquipmentNumber ? { standardEquipmentNumber: standardEquipmentNumber.trim().toUpperCase() } : {}),
        ...(equipmentName ? { equipmentName: equipmentName.trim() } : {}),
        ...(condition ? { condition } : {}),
        ...(resolvedUnit !== undefined ? { unit: resolvedUnit } : {}),
        ...(costRate !== undefined && costRate !== '' && !isNaN(Number(costRate)) ? { costRate: Number(costRate) } : {}),
        ...(dailyRate !== undefined && dailyRate !== '' && !isNaN(Number(dailyRate)) ? { dailyRate: Number(dailyRate) } : {}),
        ...(vehicleNo !== undefined ? { vehicleNo: vehicleNo ? vehicleNo.trim() : null } : {}),
        ...(type !== undefined ? { type: type || null } : {}),
        ...(status ? { status } : {}),
        ...(resolvedBpId !== undefined ? { businessPartnerId: resolvedBpId } : {}),
      },
      include: {
        currentProject: { select: { id: true, projectCode: true, projectName: true } },
        businesspartner: { select: { id: true, code: true, name: true } },
      },
    });

    // Also update any site equipment referencing this corporate equipment so condition, unit, and rates sync
    await prisma.mF_P_Equipment.updateMany({
      where: { corporateEquipmentId: id },
      data: {
        ...(condition ? { condition } : {}),
        ...(resolvedUnit !== undefined ? { meterUnitCode: resolvedUnit } : {}),
        ...(costRate !== undefined && costRate !== '' && !isNaN(Number(costRate)) ? { costRate: Number(costRate) } : {}),
        ...(status ? { status } : {}),
        ...(resolvedBpId !== undefined ? { ownerPartnerId: resolvedBpId } : {}),
      },
    });

    res.json({
      success: true,
      message: 'Corporate equipment updated successfully',
      equipment: updated,
    });
  } catch (error: any) {
    console.error('Error updating corporate equipment:', error);
    res.status(500).json({ error: error.message || 'Failed to update equipment' });
  }
};

// ── 8B. POST /api/corporate/equipment/transfer ─────────────────────────────────
export const createCorporateEquipmentTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      corporateEquipmentId,
      toProjectId,
      fromProjectId,
      startDate,
      remarks,
    } = req.body || {};

    if (!corporateEquipmentId) {
      res.status(400).json({ error: 'corporateEquipmentId is required' });
      return;
    }

    const corpEquip = await prisma.mF_G_Equipment.findUnique({
      where: { id: corporateEquipmentId },
      include: { businesspartner: true },
    });

    if (!corpEquip) {
      res.status(404).json({ error: 'Corporate equipment not found' });
      return;
    }

    const effectiveStartDate = startDate ? new Date(startDate) : new Date();

    // Determine current/from location
    let resolvedFromProjectId = fromProjectId;
    if (!resolvedFromProjectId) {
      resolvedFromProjectId = corpEquip.currentProjectId || null;
      if (!resolvedFromProjectId) {
        const activeSiteEquip = await prisma.mF_P_Equipment.findFirst({
          where: { corporateEquipmentId, status: 'active' },
        });
        resolvedFromProjectId = activeSiteEquip?.projectId || null;
      }
    }

    // Target project ID or null for Central Yard
    const targetProjectId = toProjectId || null;

    if (resolvedFromProjectId && targetProjectId && resolvedFromProjectId === targetProjectId) {
      res.status(400).json({ error: 'Equipment is already deployed at this project site' });
      return;
    }

    if (!resolvedFromProjectId && !targetProjectId) {
      res.status(400).json({ error: 'Equipment is already at Central Equipment Yard' });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Close open active transfers
      await tx.mF_G_EquipmentTransfer.updateMany({
        where: {
          corporateEquipmentId,
          status: 'active',
          endDate: null,
        },
        data: {
          status: 'transferred',
          endDate: effectiveStartDate,
        },
      });

      // 2. Create new transfer record
      const transfer = await tx.mF_G_EquipmentTransfer.create({
        data: {
          corporateEquipmentId,
          fromProjectId: resolvedFromProjectId,
          toProjectId: targetProjectId,
          startDate: effectiveStartDate,
          status: 'active',
          remarks:
            remarks ||
            (targetProjectId
              ? 'Dispatched to project site by Super Admin'
              : 'Returned to Central Equipment Yard by Super Admin'),
        },
        include: {
          corporateEquipment: true,
          fromProject: true,
          toProject: true,
        },
      });

      // 3. Deactivate on previous site
      if (resolvedFromProjectId) {
        await tx.mF_P_Equipment.updateMany({
          where: { corporateEquipmentId, projectId: resolvedFromProjectId },
          data: { status: 'transferred' },
        });
      }

      // 4. Enroll or activate on new site (if deployed to site)
      if (targetProjectId) {
        await tx.mF_P_Equipment.upsert({
          where: {
            projectId_corporateEquipmentId: {
              projectId: targetProjectId,
              corporateEquipmentId,
            },
          },
          update: {
            status: 'active',
            condition: corpEquip.condition || 'DRY',
            costRate: corpEquip.costRate,
            meterUnitCode: corpEquip.unit,
            ownerPartnerId: corpEquip.businessPartnerId,
          },
          create: {
            projectId: targetProjectId,
            corporateEquipmentId,
            status: 'active',
            condition: corpEquip.condition || 'DRY',
            costRate: corpEquip.costRate,
            meterUnitCode: corpEquip.unit,
            ownerPartnerId: corpEquip.businessPartnerId,
          },
        });
      }

      // 5. Update corporate equipment master location
      await tx.mF_G_Equipment.update({
        where: { id: corporateEquipmentId },
        data: {
          currentProjectId: targetProjectId,
        },
      });

      return transfer;
    });

    res.status(201).json({
      success: true,
      message: targetProjectId ? 'Equipment transferred successfully to project site' : 'Equipment returned to Central Yard',
      transfer: result,
    });
  } catch (error: any) {
    console.error('Error executing equipment transfer:', error);
    res.status(500).json({ error: error.message || 'Failed to transfer equipment' });
  }
};

// ── 8C. GET /api/corporate/equipment/transfers ─────────────────────────────────
export const getCorporateEquipmentTransfers = async (req: Request, res: Response): Promise<void> => {
  try {
    const { equipmentId, projectId } = req.query;
    const where: any = {};
    if (equipmentId) where.corporateEquipmentId = String(equipmentId);
    if (projectId) {
      where.OR = [{ fromProjectId: String(projectId) }, { toProjectId: String(projectId) }];
    }

    const transfers = await prisma.mF_G_EquipmentTransfer.findMany({
      where,
      include: {
        corporateEquipment: {
          select: {
            id: true,
            standardEquipmentNumber: true,
            equipmentName: true,
            vehicleNo: true,
            unit: true,
          },
        },
        fromProject: { select: { id: true, projectCode: true, projectName: true } },
        toProject: { select: { id: true, projectCode: true, projectName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    res.json({ items: transfers, total: transfers.length });
  } catch (error: any) {
    console.error('Error fetching equipment transfers:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch equipment transfers' });
  }
};

// ── 9. GET /api/corporate/trade-groups ────────────────────────────────────────
export const getCorporateTradeGroups = async (_req: Request, res: Response): Promise<void> => {
  try {
    const list = await prisma.mF_G_TradeGroup.findMany({
      orderBy: { name: 'asc' },
      select:{

      id:true,
      code: true,
      name: true,
      skillLevel:true,
      employeeType:true,

      _count: {
          select: { corporateEmployees: true },
        },
      },
    });
    res.json({ items: list, total: list.length });
  } catch (error) {
    console.error('Error fetching trade groups:', error);
    res.status(500).json({ error: 'Failed to fetch trade groups' });
  }
};

// ── 10. POST /api/corporate/trade-groups ──────────────────────────────────────
export const createCorporateTradeGroup = async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, name, employeeType, skillLevel } = req.body || {};
    if (!code || !name) {
      res.status(400).json({ error: 'code and name are required' });
      return;
    }

    const cleanCode = code.trim().toUpperCase();
    const resolvedType = employeeType
      ? normalizeEmployeeType(employeeType)
      : (cleanCode.startsWith('S') && cleanCode !== 'SG' ? EmployeeType.SUPPLY : EmployeeType.INTERNAL);
    const resolvedSkill = normalizeSkillLevel(skillLevel);

    const created = await prisma.mF_G_TradeGroup.create({
      data: {
        code: cleanCode,
        name: name.trim(),
        employeeType: resolvedType,
        skillLevel: resolvedSkill,
        status: 'active',
      },
    });

    res.status(201).json({ success: true, tradeGroup: created });
  } catch (error: any) {
    console.error('Error creating trade group:', error);
    res.status(500).json({ error: error.message || 'Failed to create trade group' });
  }
};

// ── 10.0. PUT /api/corporate/trade-groups/:id ─────────────────────────────────
export const updateCorporateTradeGroup = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { name } = req.body || {};
    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) {
      res.status(400).json({ error: 'name is required' });
      return;
    }

    const existing = await prisma.mF_G_TradeGroup.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Trade group not found' });
      return;
    }

    const updated = await prisma.mF_G_TradeGroup.update({
      where: { id },
      data: { name: cleanName },
      include: {
        _count: {
          select: { corporateEmployees: true },
        },
      },
    });

    res.json({ success: true, tradeGroup: updated });
  } catch (error: any) {
    console.error('Error updating trade group:', error);
    res.status(500).json({ error: error.message || 'Failed to update trade group' });
  }
};

// ── 10.1. DELETE /api/corporate/trade-groups/:id ──────────────────────────────
export const deleteCorporateTradeGroup = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);

    const existing = await prisma.mF_G_TradeGroup.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Trade group not found' });
      return;
    }

    const [corpEmpCount, siteEmpCount] = await Promise.all([
      prisma.mF_G_Employee.count({ where: { tradeGroupId: id } }),
      prisma.mF_P_Employee.count({ where: { tradeGroupId: id } }),
    ]);

    if (corpEmpCount > 0 || siteEmpCount > 0) {
      res.status(400).json({
        error: `Cannot delete: ${corpEmpCount} corporate employee(s) and ${siteEmpCount} site employee(s) are assigned to this trade group.`,
      });
      return;
    }

    await prisma.mF_G_TradeGroup.delete({ where: { id } });

    res.json({ success: true, message: 'Trade group deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting trade group:', error);
    res.status(500).json({ error: error.message || 'Failed to delete trade group' });
  }
};

// ── 10.2. GET /api/corporate/projects/:projectId/trade-rates ──────────────────
export const getProjectTradeRates = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = String(req.params.projectId);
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
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    res.json({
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
    console.error('Error fetching project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch project trade rates' });
  }
};

// ── 10.3. PUT /api/corporate/projects/:projectId/trade-rates ──────────────────
export const upsertProjectTradeRates = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = String(req.params.projectId);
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

    if (syncValidation.options?.applyToTimeEntries && req.user?.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can retroactively update time entry rates' });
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
      message: 'Project price model updated successfully',
    });
  } catch (error: any) {
    console.error('Error updating project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to update project trade rates' });
  }
};

// ── 10.4. PUT /api/corporate/projects/:projectId/supply-trade-rates ───────────
export const upsertProjectSupplyTradeRates = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = String(req.params.projectId);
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

    if (syncValidation.options?.applyToTimeEntries && req.user?.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can retroactively update time entry rates' });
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
    console.error('Error saving corporate supply project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save supply project trade rates' });
  }
};

// ── 10.5. PUT /api/corporate/projects/:projectId/internal-trade-rates ─────────
export const updateProjectInternalTradeRates = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = String(req.params.projectId);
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

    if (syncValidation.options?.applyToTimeEntries && req.user?.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can retroactively update time entry rates' });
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
    console.error('Error saving corporate internal project trade rates:', error);
    res.status(500).json({ error: error.message || 'Failed to save internal project trade rates' });
  }
};

// ── 11. GET /api/corporate/business-partners ──────────────────────────────────
export const getCorporateBusinessPartners = async (_req: Request, res: Response): Promise<void> => {
  try {
    const list = await prisma.mF_G_BusinessPartner.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: { corporateEmployees: true },
        },
      },
    });
    res.json({ items: list, total: list.length });
  } catch (error) {
    console.error('Error fetching business partners:', error);
    res.status(500).json({ error: 'Failed to fetch business partners' });
  }
};

// ── 12. POST /api/corporate/business-partners ─────────────────────────────────
export const createCorporateBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, name, type, contactPerson, phone, email, rating, nicNo, businessEntityIdentifier, address, city, country, brNumber, documentUrl, status } = req.body || {};
    if (!code || !name) {
      res.status(400).json({ error: 'code and name are required' });
      return;
    }

    const created = await prisma.mF_G_BusinessPartner.create({
      data: {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        type: type ? String(type).trim() : null,
        nicNo: (nicNo || businessEntityIdentifier)?.trim() || null,
        brNumber: brNumber?.trim() || null,
        documentUrl: documentUrl?.trim() || null,
        address: address?.trim() || null,
        city: city?.trim() || null,
        country: country?.trim() || 'Sri Lanka',
        contactPerson: contactPerson || null,
        phone: phone || null,
        email: email || null,
        rating: rating || null,
        status: status || 'active',
      },
    });

    res.status(201).json({ success: true, businessPartner: created });
  } catch (error: any) {
    console.error('Error creating business partner:', error);
    res.status(500).json({ error: error.message || 'Failed to create business partner' });
  }
};

// ── 13. PUT /api/corporate/business-partners/:id ──────────────────────────────
export const updateCorporateBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { name, type, contactPerson, phone, email, rating, status, nicNo, businessEntityIdentifier, address, city, country, brNumber, documentUrl } = req.body || {};

    const updated = await prisma.mF_G_BusinessPartner.update({
      where: { id },
      data: {
        ...(name ? { name: name.trim() } : {}),
        ...(type !== undefined ? { type: type ? String(type).trim() : null } : {}),
        ...(nicNo !== undefined || businessEntityIdentifier !== undefined ? { nicNo: (nicNo || businessEntityIdentifier)?.trim() || null } : {}),
        ...(brNumber !== undefined ? { brNumber: brNumber?.trim() || null } : {}),
        ...(documentUrl !== undefined ? { documentUrl: documentUrl?.trim() || null } : {}),
        ...(address !== undefined ? { address: address?.trim() || null } : {}),
        ...(city !== undefined ? { city: city?.trim() || null } : {}),
        ...(country !== undefined ? { country: country?.trim() || 'Sri Lanka' } : {}),
        ...(contactPerson !== undefined ? { contactPerson: contactPerson || null } : {}),
        ...(phone !== undefined ? { phone: phone || null } : {}),
        ...(email !== undefined ? { email: email || null } : {}),
        ...(rating !== undefined ? { rating: rating || null } : {}),
        ...(status ? { status } : {}),
      },
    });

    res.json({ success: true, businessPartner: updated });
  } catch (error: any) {
    console.error('Error updating business partner:', error);
    res.status(500).json({ error: error.message || 'Failed to update business partner' });
  }
};

// ── 14. DELETE /api/corporate/business-partners/:id ───────────────────────────
export const deleteCorporateBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);

    const empCount = await prisma.mF_G_Employee.count({
      where: { corporateBusinessPartnerId: id },
    });
    if (empCount > 0) {
      res.status(400).json({
        error: `Cannot delete: ${empCount} corporate employee(s) are associated with this business partner.`,
      });
      return;
    }

    await prisma.mF_G_BusinessPartner.delete({
      where: { id },
    });

    res.json({ success: true, message: 'Business partner deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting business partner:', error);
    res.status(500).json({ error: error.message || 'Failed to delete business partner' });
  }
};

// ── 15. GET /api/corporate/activity-codes (Server-Side Paginated for ~10k+) ────
export const getCorporateActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search, unit, codeType } = req.query;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (unit && typeof unit === 'string' && unit !== 'all') {
      where.unit = unit === 'none' ? null : { equals: unit, mode: 'insensitive' };
    }
    if (codeType && typeof codeType === 'string' && codeType !== 'all') {
      where.codeType = codeType.toUpperCase();
    }

    const [items, total, masterCount, standaloneCount, catalogTotal] = await Promise.all([
      prisma.mF_G_ActivityCode.findMany({
        where,
        orderBy: { code: 'asc' },
        skip,
        take: limit,
      }),
      prisma.mF_G_ActivityCode.count({ where }),
      prisma.mF_G_ActivityCode.count({ where: { codeType: 'MASTER' } }),
      prisma.mF_G_ActivityCode.count({ where: { codeType: 'STANDALONE' } }),
      prisma.mF_G_ActivityCode.count(),
    ]);

    res.json({
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      stats: {
        total: catalogTotal,
        masterCount,
        standaloneCount,
      },
    });
  } catch (error) {
    console.error('Error fetching corporate activity codes:', error);
    res.status(500).json({ error: 'Failed to fetch corporate activity codes' });
  }
};

// ── 15B. GET /api/corporate/activity-codes/export (Export all matching to .xlsx) ─
export const exportCorporateActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search, unit, codeType } = req.query;
    const where: any = {};
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (unit && typeof unit === 'string' && unit !== 'all') {
      where.unit = unit === 'none' ? null : { equals: unit, mode: 'insensitive' };
    }
    if (codeType && typeof codeType === 'string' && codeType !== 'all') {
      where.codeType = codeType.toUpperCase();
    }

    const items = await prisma.mF_G_ActivityCode.findMany({
      where,
      select: {
        code: true,
        description: true,
        codeType: true,
        unit: true,
        isActive: true,
        createdAt: true,
      },
      orderBy: { code: 'asc' },
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Maga App';
    wb.created = new Date();

    const sheet = wb.addWorksheet('ERP Master Activity Codes');
    sheet.columns = [
      { header: 'Activity Code', key: 'code', width: 20 },
      { header: 'Description', key: 'description', width: 60 },
      { header: 'Type', key: 'codeType', width: 14 },
      { header: 'Unit', key: 'unit', width: 12 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Created Date', key: 'createdAt', width: 16 },
    ];

    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    header.alignment = { vertical: 'middle', horizontal: 'left' };
    header.height = 24;

    for (const item of items) {
      sheet.addRow({
        code: item.code,
        description: item.description,
        codeType: item.codeType,
        unit: item.unit || '',
        status: item.isActive ? 'active' : 'inactive',
        createdAt: item.createdAt.toISOString().split('T')[0],
      });
    }

    // Format Activity Code as Text so Excel keeps leading zeros intact
    sheet.getColumn(1).numFmt = '@';
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: 'A1', to: 'F1' };

    const stamp = new Date().toISOString().split('T')[0];
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="erp_master_activity_codes_${stamp}.xlsx"`);
    res.send(buffer);
  } catch (error) {
    console.error('Error exporting corporate activity codes:', error);
    res.status(500).json({ error: 'Failed to export corporate activity codes' });
  }
};

// ── 16. POST /api/corporate/activity-codes (Pure Master / Standalone Only) ─────
export const createCorporateActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, description, unit } = req.body || {};
    if (!code || !description) {
      res.status(400).json({ error: 'code and description are required' });
      return;
    }

    const cleanCode = normalizeActivityCode(String(code));
    const cls = classifyActivityCode(cleanCode);
    if (cls.type === 'DERIVED_CHILD') {
      res.status(400).json({
        error: `Derived code "${cleanCode}" cannot be added to ERP Master Catalog (MF_G_ACTIVITY_CODE). Add only original 00-00-00-00 master codes here, and assign derived codes under Project Assignment.`,
      });
      return;
    }

    const existing = await prisma.mF_G_ActivityCode.findUnique({
      where: { code: cleanCode },
    });
    if (existing) {
      res.status(409).json({ error: `Activity Code ${cleanCode} already exists in corporate master` });
      return;
    }

    const created = await prisma.mF_G_ActivityCode.create({
      data: {
        code: cleanCode,
        description: String(description).trim(),
        unit: unit ? String(unit).trim() : null,
        codeType: cls.type === 'STANDARD_MASTER' ? 'MASTER' : 'STANDALONE',
      },
    });

    res.status(201).json({ success: true, activityCode: created });
  } catch (error: any) {
    console.error('Error creating corporate activity code:', error);
    res.status(500).json({ error: error.message || 'Failed to create corporate activity code' });
  }
};

// ── 17. PUT /api/corporate/activity-codes/:id ──────────────────────────────────
export const updateCorporateActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { description, unit } = req.body || {};

    const updated = await prisma.mF_G_ActivityCode.update({
      where: { id },
      data: {
        ...(description ? { description: String(description).trim() } : {}),
        ...(unit !== undefined ? { unit: unit ? String(unit).trim() : null } : {}),
      },
    });

    res.json({ success: true, activityCode: updated });
  } catch (error: any) {
    console.error('Error updating corporate activity code:', error);
    res.status(500).json({ error: error.message || 'Failed to update corporate activity code' });
  }
};

// ── 18. DELETE /api/corporate/activity-codes/:id ───────────────────────────────
export const deleteCorporateActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);

    const projectUsageCount = await prisma.mF_P_ActivityCode.count({
      where: { corporateActivityCodeId: id },
    });
    if (projectUsageCount > 0) {
      res.status(400).json({
        error: `Cannot delete: ${projectUsageCount} project(s) have adopted this activity code.`,
      });
      return;
    }

    await prisma.mF_G_ActivityCode.delete({
      where: { id },
    });

    res.json({ success: true, message: 'Activity code deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting corporate activity code:', error);
    res.status(500).json({ error: error.message || 'Failed to delete activity code' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// BULK IMPORT UTILITIES: Smart Field Normalization & Human-Friendly Error Translation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Safely extracts a value from an object using a list of possible alias keys.
 * Matches case-insensitively and strips non-alphanumeric formatting.
 */
function getFieldVal(item: Record<string, any>, aliases: string[]): string {
  if (!item || typeof item !== 'object') return '';
  const itemKeys = Object.keys(item);
  const cleanKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

  for (const alias of aliases) {
    const target = cleanKey(alias);
    if (item[alias] !== undefined && item[alias] !== null && String(item[alias]).trim() !== '') {
      return String(item[alias]).trim();
    }
    const matchedKey = itemKeys.find((k) => cleanKey(k) === target);
    if (matchedKey && item[matchedKey] !== undefined && item[matchedKey] !== null && String(item[matchedKey]).trim() !== '') {
      return String(item[matchedKey]).trim();
    }
  }
  return '';
}

/**
 * Checks if an entire row is blank / empty
 */
function isRowEmpty(item: Record<string, any>): boolean {
  if (!item || typeof item !== 'object') return true;
  return Object.values(item).every((v) => v === undefined || v === null || String(v).trim() === '');
}

/**
 * Translates raw database/Prisma errors into clean human-readable reasons & suggestions
 */
function translateError(err: any, entity: string, code?: string): { reason: string; suggestion: string } {
  const msg = String(err?.message || '');
  if (msg.includes('Unique constraint failed') || msg.includes('unique constraint')) {
    if (msg.includes('nic_no') || msg.includes('nic')) {
      return {
        reason: `Duplicate NIC number. Another record with this National ID already exists in the system.`,
        suggestion: `Verify the NIC in your spreadsheet row. Each record must have a unique National ID.`,
      };
    }
    if (msg.includes('employee_code')) {
      return {
        reason: `Duplicate Employee Code '${code || ''}'. An employee with this Code is already registered.`,
        suggestion: `Use a unique Employee Code or edit the existing employee.`,
      };
    }
    if (msg.includes('standard_equipment_number')) {
      return {
        reason: `Duplicate Equipment Number '${code || ''}'. Equipment with this number is already logged.`,
        suggestion: `Check your equipment list for duplicated asset numbers.`,
      };
    }
    if (msg.includes('vehicle_no')) {
      return {
        reason: `Duplicate Vehicle Registration Number.`,
        suggestion: `Check the vehicle number column for duplicate plate numbers.`,
      };
    }
    if (msg.includes('code')) {
      return {
        reason: `Duplicate Code '${code || ''}'. This code is already in use.`,
        suggestion: `Ensure every entry has a distinct identifier code.`,
      };
    }
    return {
      reason: `Duplicate record conflict in database. A record with identical unique fields already exists.`,
      suggestion: `Check for existing records in the system or duplicates in your spreadsheet.`,
    };
  }

  if (
    msg.includes('Foreign key constraint failed') ||
    msg.includes('Foreign key constraint violated') ||
    msg.includes('foreign key constraint')
  ) {
    if (msg.includes('business_partner_id') || msg.includes('businessPartner')) {
      return {
        reason: `Business Partner reference not found in database.`,
        suggestion: `Ensure the specified Business Partner is registered in the Business Partner Master first.`,
      };
    }
    if (msg.includes('unit')) {
      return {
        reason: `Invalid Unit of Measure.`,
        suggestion: `Use a valid registered unit (e.g. Hrs, Days, km, mth, ton).`,
      };
    }
    return {
      reason: `Linked reference not found in database.`,
      suggestion: `Make sure referenced items (such as Business Partner, Trade Group, or Unit) exist first.`,
    };
  }

  return {
    reason: err?.message || `Database error while saving ${entity}`,
    suggestion: `Verify that all column values are properly formatted.`,
  };
}

interface BulkImportErrorItem {
  row: number;
  code?: string;
  name?: string;
  field?: string;
  reason: string;
  suggestion?: string;
}

/**
 * Shared strict ALL-OR-NOTHING rejection response for every Super Admin bulk import.
 * Guarantees zero records are persisted whenever any validation or DB error occurs.
 */
function sendBulkImportRejection(
  res: Response,
  total: number,
  errors: BulkImportErrorItem[],
  entityLabel: string
): void {
  const sortedErrors = [...errors].sort((a, b) => (a.row || 0) - (b.row || 0));
  res.status(422).json({
    success: false,
    committed: false,
    error: `Import rejected: ${sortedErrors.length} error(s) found. No ${entityLabel} were saved.`,
    total,
    importedCount: 0,
    insertedCount: 0,
    updatedCount: 0,
    failedCount: sortedErrors.length,
    errors: sortedErrors,
  });
}

/**
 * Wraps a bulk import error with row context so a rolled-back Prisma transaction
 * can report the exact offending record to the user.
 */
function tagBulkOpError(
  err: unknown,
  op: { rowNum: number; code?: string; name?: string }
): Error {
  const wrapped = err instanceof Error ? err : new Error(String(err));
  (wrapped as any).__bulkOp = op;
  return wrapped;
}

// ── 19. POST /api/corporate/business-partners/bulk-import ──────────────────────
export const bulkImportCorporateBusinessPartners = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body.records || req.body.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'records array is required' });
      return;
    }

    const codes = rawItems
      .map((item: any) =>
        getFieldVal(item, [
          'code',
          'bpCode',
          'partnerCode',
          'vendorCode',
          'supplierCode',
          'erpCode',
          'erpNewCode',
          'bp',
        ]).toUpperCase().trim()
      )
      .filter(Boolean);

    // Pre-fetch all matching business partners in 1 single query
    const existingBPs = codes.length > 0
      ? await prisma.mF_G_BusinessPartner.findMany({
          where: { code: { in: codes } },
        })
      : [];

    const existingMap = new Map<string, (typeof existingBPs)[0]>();
    for (const bp of existingBPs) {
      existingMap.set(bp.code.toUpperCase().trim(), bp);
    }

    const errors: BulkImportErrorItem[] = [];

    interface ValidBpOp {
      rowNum: number;
      code: string;
      name: string;
      cleanNic: string | null;
      type: string | null;
      bAddress: string | null;
      bCity: string | null;
      bCountry: string;
      contactPerson: string | null;
      phone: string | null;
      email: string | null;
      rating: string | null;
      existing?: (typeof existingBPs)[0];
    }

    const ops: ValidBpOp[] = [];
    const seenCodesInBatch = new Set<string>();

    for (let i = 0; i < rawItems.length; i++) {
      const rowNum = i + 1;
      const item = rawItems[i] || {};

      if (isRowEmpty(item)) continue;

      const code = getFieldVal(item, [
        'code',
        'bpCode',
        'partnerCode',
        'vendorCode',
        'supplierCode',
        'erpCode',
        'erpNewCode',
        'bp',
      ]).toUpperCase().trim();

      const name = getFieldVal(item, [
        'name',
        'companyName',
        'partnerName',
        'businessPartner',
        'bpName',
        'supplierName',
        'vendorName',
        'title',
      ]);

      if (!code || !name) {
        errors.push({
          row: rowNum,
          code: code || undefined,
          name: name || undefined,
          field: !code ? 'Partner Code' : 'Partner Name',
          reason: !code ? 'Partner Code is required' : 'Company / Partner Name is required',
          suggestion: 'Provide both a unique Partner Code (e.g. BP1002885) and Partner Name.',
        });
        continue;
      }

      if (seenCodesInBatch.has(code)) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Partner Code',
          reason: `Duplicate partner code '${code}' found within the uploaded spreadsheet.`,
          suggestion: 'Ensure each row has a unique Partner Code.',
        });
        continue;
      }
      seenCodesInBatch.add(code);

      const cleanNic = getFieldVal(item, [
        'nicNo',
        'nic',
        'businessEntityIdentifier',
        'brNumber',
        'brNo',
        'businessRegistrationNo',
        'idNumber',
      ]) || null;

      if (cleanNic && isScientificNotationNic(cleanNic)) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'NIC / BR No',
          reason: `Identifier '${cleanNic}' is in Excel scientific notation — original digits were lost.`,
          suggestion: 'Re-export from the original source with this column formatted as Text (@).',
        });
        continue;
      }

      const type = getFieldVal(item, ['type', 'partnerType', 'category']) || null;
      const bAddress = getFieldVal(item, ['address', 'street', 'addressLine1']) || null;
      const bCity = getFieldVal(item, ['city', 'town']) || null;
      const bCountry = getFieldVal(item, ['country']) || 'Sri Lanka';
      const contactPerson = getFieldVal(item, ['contactPerson', 'contact', 'person', 'representative']) || null;
      const phone = getFieldVal(item, ['phone', 'telephone', 'mobile', 'contactNo', 'phoneNo']) || null;
      const email = getFieldVal(item, ['email', 'emailAddress', 'mail']) || null;
      const rating = getFieldVal(item, ['rating', 'grade', 'score']) || null;

      ops.push({
        rowNum,
        code,
        name,
        cleanNic,
        type,
        bAddress,
        bCity,
        bCountry,
        contactPerson,
        phone,
        email,
        rating,
        existing: existingMap.get(code),
      });
    }

    // Strict ALL-OR-NOTHING: abort with 0 writes if any row failed validation
    if (errors.length > 0) {
      sendBulkImportRejection(res, rawItems.length, errors, 'business partners');
      return;
    }

    const toCreate = ops.filter((op) => !op.existing);
    const toUpdate = ops.filter((op) => op.existing);

    try {
      await prisma.$transaction(
        async (tx) => {
          for (let i = 0; i < toCreate.length; i += 500) {
            await tx.mF_G_BusinessPartner.createMany({
              data: toCreate.slice(i, i + 500).map((op) => ({
                code: op.code,
                name: op.name,
                type: op.type,
                nicNo: op.cleanNic,
                address: op.bAddress,
                city: op.bCity,
                country: op.bCountry,
                contactPerson: op.contactPerson,
                phone: op.phone,
                email: op.email,
                rating: op.rating,
                status: 'active',
              })),
            });
          }

          for (const op of toUpdate) {
            try {
              await tx.mF_G_BusinessPartner.update({
                where: { id: op.existing!.id },
                data: {
                  name: op.name,
                  type: op.type || op.existing!.type,
                  nicNo: op.cleanNic || op.existing!.nicNo,
                  address: op.bAddress || op.existing!.address,
                  city: op.bCity || op.existing!.city,
                  country: op.bCountry || op.existing!.country,
                  contactPerson: op.contactPerson || op.existing!.contactPerson,
                  phone: op.phone || op.existing!.phone,
                  email: op.email || op.existing!.email,
                  rating: op.rating || op.existing!.rating,
                  status: 'active',
                },
              });
            } catch (err) {
              throw tagBulkOpError(err, op);
            }
          }
        },
        { maxWait: 10000, timeout: 60000 }
      );
    } catch (err: any) {
      const failedOp = err?.__bulkOp as ValidBpOp | undefined;
      const translated = translateError(err, 'business partner', failedOp?.code);
      sendBulkImportRejection(
        res,
        rawItems.length,
        [
          {
            row: failedOp?.rowNum ?? 0,
            code: failedOp?.code,
            name: failedOp?.name,
            field: 'Database',
            reason: translated.reason,
            suggestion: translated.suggestion,
          },
        ],
        'business partners'
      );
      return;
    }

    const insertedCount = toCreate.length;
    const updatedCount = toUpdate.length;

    res.json({
      success: true,
      committed: true,
      total: rawItems.length,
      importedCount: insertedCount + updatedCount,
      insertedCount,
      updatedCount,
      failedCount: 0,
      errors: [],
    });
  } catch (error: any) {
    console.error('Error in bulkImportCorporateBusinessPartners:', error);
    res.status(500).json({ error: error.message || 'Failed to bulk import business partners' });
  }
};

export const bulkImportCorporateEmployees = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body.records || req.body.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'records array is required' });
      return;
    }

    const codes = rawItems
      .map((item: any) =>
        getFieldVal(item, [
          'employeeCode',
          'empCode',
          'erpNewCode',
          'erpCode',
          'code',
          'empNo',
          'employeeNo',
          'emp_no',
        ]).toUpperCase().trim()
      )
      .filter(Boolean);

    const nicVariants = Array.from(
      new Set(
        rawItems
          .flatMap((item: any) =>
            getNicVariants(
              getFieldVal(item, ['nicNo', 'nic', 'nationalId', 'idNumber', 'nicNumber'])
            )
          )
          .filter(Boolean)
      )
    );

    // Pre-cache Trade Groups, Business Partners, Projects, and Existing Corporate Employees in parallel
    const [allTradeGroups, allBusinessPartners, allProjects, existingEmployees, existingByNicList] = await Promise.all([
      prisma.mF_G_TradeGroup.findMany({ select: { id: true, code: true, name: true, employeeType: true, skillLevel: true } }),
      prisma.mF_G_BusinessPartner.findMany({ select: { id: true, code: true, name: true } }),
      prisma.mF_P_Project.findMany({ select: { id: true, projectCode: true, projectName: true, subdomain: true } }),
      codes.length > 0
        ? prisma.mF_G_Employee.findMany({
            where: {
              OR: codes.map((c: string) => ({ employeeCode: { equals: c, mode: 'insensitive' as const } })),
            },
            include: {
              currentProject: { select: { id: true, projectCode: true, projectName: true } },
              projectEmployees: {
                select: {
                  projectId: true,
                  status: true,
                  dailyRate: true,
                  hasSpecialRate: true,
                  project: { select: { id: true, projectCode: true, projectName: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      nicVariants.length > 0
        ? prisma.mF_G_Employee.findMany({
            where: {
              OR: nicVariants.map((n) => ({ nicNo: { equals: n, mode: 'insensitive' as const } })),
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
          })
        : Promise.resolve([]),
    ]);

    const tradeGroupMap = new Map<string, string>();
    for (const tg of allTradeGroups) {
      tradeGroupMap.set(tg.name.toLowerCase().trim(), tg.id);
      tradeGroupMap.set(tg.code.toLowerCase().trim(), tg.id);
    }

    const bpMap = new Map<string, string>();
    for (const bp of allBusinessPartners) {
      bpMap.set(bp.code.toLowerCase().trim(), bp.id);
      bpMap.set(bp.name.toLowerCase().trim(), bp.id);
    }

    const existingMap = new Map<string, (typeof existingEmployees)[0]>();
    for (const emp of existingEmployees) {
      existingMap.set(emp.employeeCode.toUpperCase().trim(), emp);
    }

    const existingByNicMap = new Map<string, ExistingNicOwner[]>();
    for (const emp of existingByNicList) {
      const key = getCanonicalNic(emp.nicNo);
      const list = existingByNicMap.get(key) || [];
      list.push(emp);
      existingByNicMap.set(key, list);
    }

    const errors: BulkImportErrorItem[] = [];

    interface ValidEmpOp {
      rowNum: number;
      code: string;
      name: string;
      nic: string;
      dailyRate?: number;
      isOperator: boolean;
      rawOp: string;
      epfNo: string | null;
      resolvedTradeGroupId: string;
      resolvedEmpType: EmployeeType;
      isExternal: boolean;
      finalBpId: string | null;
      resolvedProj: (typeof allProjects)[0] | null;
      existing?: (typeof existingEmployees)[0];
    }

    const ops: ValidEmpOp[] = [];
    const seenCodesInBatch = new Set<string>();
    const seenInternalNicsInBatch = new Map<string, { rowNum: number; code: string }>();
    const seenSiteNicsInBatch = new Map<string, { rowNum: number; code: string }>();

    for (let i = 0; i < rawItems.length; i++) {
      const rowNum = i + 1;
      const item = rawItems[i] || {};

      if (isRowEmpty(item)) continue;

      const code = getFieldVal(item, [
        'employeeCode',
        'empCode',
        'erpNewCode',
        'erpCode',
        'code',
        'empNo',
        'employeeNo',
        'emp_no',
      ]).toUpperCase().trim();

      const name = getFieldVal(item, [
        'fullName',
        'employeeName',
        'name',
        'callingName',
        'empName',
        'workerName',
      ]);

      // Normalize NIC identically to the DB pre-fetch so spaces/dashes can't bypass duplicate checks.
      const nic = normalizeNic(
        getFieldVal(item, [
          'nicNo',
          'nic',
          'nationalId',
          'idNumber',
          'nicNumber',
        ])
      );

      if (!code || !name) {
        errors.push({
          row: rowNum,
          code: code || undefined,
          name: name || undefined,
          field: !code ? 'Employee Code' : 'Full Name',
          reason: !code ? 'Employee Code is required' : 'Full Name is required',
          suggestion: 'Ensure both Employee Code (e.g. X52106 or R8184) and Full Name are provided.',
        });
        continue;
      }

      if (seenCodesInBatch.has(code)) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Employee Code',
          reason: `Duplicate employee code '${code}' found within the uploaded spreadsheet.`,
          suggestion: 'Ensure each row has a unique Employee Code.',
        });
        continue;
      }
      seenCodesInBatch.add(code);

      const existing = existingMap.get(code);
      if (!existing && !nic) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'NIC No',
          reason: 'NIC / Passport No is required for new employee registration.',
          suggestion: 'Provide a valid unique NIC or Passport number.',
        });
        continue;
      }

      if (nic && isScientificNotationNic(nic)) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'NIC No',
          reason: `NIC '${nic}' is in Excel scientific notation — the original digits were truncated.`,
          suggestion:
            'Re-export from the original source (.xlsx / ERP) with the nicNo column formatted as Text (@). Do not open and re-save the CSV in Excel.',
        });
        continue;
      }

      // Resolve Business Partner & Trade Group (Origin comes from Trade Group)
      const explicitTypeHint = getFieldVal(item, ['employeeType', 'type', 'employmentType']);
      const bpCodeInput = getFieldVal(item, [
        'businessPartnerCode',
        'bpCode',
        'businessPartner',
        'bp',
        'supplier',
        'vendor',
        'partnerCode',
      ]);

      let resolvedBpId: string | null = null;
      if (bpCodeInput) {
        const cleanBpCode = bpCodeInput.toUpperCase().trim();
        resolvedBpId = bpMap.get(cleanBpCode.toLowerCase()) || null;
        if (!resolvedBpId) {
          errors.push({
            row: rowNum,
            code,
            name,
            field: 'Business Partner Code',
            reason: `Business Partner '${cleanBpCode}' is NOT registered in the system.`,
            suggestion: `Please register '${cleanBpCode}' in the Business Partner Master first before importing employees under this partner.`,
          });
          continue;
        }
      }

      const hasExternalHint =
        Boolean(bpCodeInput || resolvedBpId) ||
        isExternalEmployeeType(explicitTypeHint);

      // Resolve Trade Group intelligently using smart normalization & ERP aliases
      const tradeGroupInput = getFieldVal(item, [
        'tradeGroup',
        'trade',
        'designation',
        'occupation',
        'tradeCode',
        'tradeGroupId',
      ]);

      // Reject blank Trade Group explicitly so missing spreadsheet cells are never silently
      // misclassified as Unskilled Labor (explicit terms like "Helper" still resolve via fallback).
      if (!tradeGroupInput || !tradeGroupInput.trim()) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Trade Group',
          reason: 'Trade Group is strictly required. An employee cannot exist without a Trade Group.',
          suggestion: 'Provide a valid Trade Group Name or Code from the Trade Group Master table.',
        });
        continue;
      }

      const matchedTradeGroup = resolveTradeGroupSmart(tradeGroupInput, hasExternalHint, allTradeGroups) as
        | (typeof allTradeGroups)[number]
        | null;

      if (!matchedTradeGroup) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Trade Group',
          reason: `Trade Group '${tradeGroupInput}' is not found in the Trade Group Master table.`,
          suggestion: 'Please specify a valid Trade Group Name or Code that is registered in your Trade Group table.',
        });
        continue;
      }

      const resolvedEmpType = matchedTradeGroup.employeeType;
      const isExternal = isExternalEmployeeType(resolvedEmpType);
      const allowPassport = resolvedEmpType === 'FOREIGN';

      // Validate NIC AFTER resolving Trade Group so passports are only accepted for FOREIGN workers
      // and Excel scientific notation / truncated 12-digit values are always rejected.
      if (nic) {
        const nicCheck = validateNicOrPassport(nic, allowPassport);
        if (!nicCheck.valid) {
          errors.push({
            row: rowNum,
            code,
            name,
            field: 'NIC No',
            reason: nicCheck.reason || `Invalid NIC / Passport format '${nic}'.`,
            suggestion: nicCheck.suggestion,
          });
          continue;
        }
      }

      if (isExternal && !resolvedBpId) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Business Partner Code',
          reason: `Business Partner Code is required for Supply trade group '${matchedTradeGroup.name}' and must be registered in the system.`,
          suggestion: 'Provide a valid Business Partner Code that is registered in the Business Partner Master table.',
        });
        continue;
      }

      const rawRate = getFieldVal(item, ['dailyRate', 'rateRs', 'rate', 'basicRate', 'rateLkr']);
      const cleanedRate = rawRate.replace(/,/g, '').trim();
      const parsedRateNum = cleanedRate !== '' && !isNaN(Number(cleanedRate)) ? Number(cleanedRate) : undefined;
      if (parsedRateNum !== undefined && parsedRateNum < 0) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Daily Rate',
          reason: `Daily Rate '${rawRate}' cannot be negative.`,
          suggestion: 'Provide a positive Daily Rate or leave it blank to use the project Trade Group rate.',
        });
        continue;
      }
      const dailyRate = parsedRateNum !== undefined && parsedRateNum > 0 ? parsedRateNum : undefined;

      const rawOp = getFieldVal(item, ['isOperator', 'operator', 'operatorYN', 'machineOperator']).toLowerCase();
      const isOperator =
        rawOp === 'true' || rawOp === '1' || rawOp === 'yes' || rawOp === 'y' || rawOp === 'operator';

      const epfNo = getFieldVal(item, ['epfNo', 'epf', 'epfNumber']) || null;

      const rawProject = getFieldVal(item, PROJECT_FIELD_ALIASES);
      const resolvedProj = resolveProjectByCode(rawProject, allProjects);

      if (rawProject && !resolvedProj) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Current Working Project',
          reason: `Project site '${rawProject}' was not found in the system.`,
          suggestion: 'Provide a valid Project Code (e.g. PRJ531, PRJ001) or leave it blank for Head Office pool.',
        });
        continue;
      }

      // Enforce NIC uniqueness AFTER resolving trade group & target project,
      // keyed by canonical NIC so old (10-char V/X) and new (12-digit) match each other.
      // - INTERNAL: globally unique NIC (in-batch + DB)
      // - EXTERNAL: allowed across different sites with new codes, blocked on the SAME site
      if (nic) {
        const canonicalNic = getCanonicalNic(nic);
        if (!isExternal) {
          const internalConflict = seenInternalNicsInBatch.get(canonicalNic);
          if (internalConflict && internalConflict.code !== code) {
            errors.push({
              row: rowNum,
              code,
              name,
              field: 'NIC No',
              reason: `Duplicate NIC '${nic}' found in spreadsheet (already used on row #${internalConflict.rowNum} for '${internalConflict.code}' — matches old/new NIC format).`,
              suggestion: 'Internal employees must have a unique NIC number across all sites.',
            });
            continue;
          }
          seenInternalNicsInBatch.set(canonicalNic, { rowNum, code });
        } else if (resolvedProj) {
          const siteKey = `${resolvedProj.id}::${canonicalNic}`;
          const sameSiteConflict = seenSiteNicsInBatch.get(siteKey);
          if (sameSiteConflict && sameSiteConflict.code !== code) {
            errors.push({
              row: rowNum,
              code,
              name,
              field: 'NIC No',
              reason: `Duplicate NIC '${nic}' for project '${resolvedProj.projectCode}' in spreadsheet (already used on row #${sameSiteConflict.rowNum} for '${sameSiteConflict.code}' — matches old/new NIC format).`,
              suggestion: 'Duplicate NICs are not allowed on the same project site.',
            });
            continue;
          }
          seenSiteNicsInBatch.set(siteKey, { rowNum, code });
        }

        const dbOwners = existingByNicMap.get(canonicalNic) || [];
        const dbNicOwner = pickNicConflictFromOwners(
          dbOwners,
          resolvedEmpType,
          resolvedProj?.id || null,
          existing?.id
        );
        if (dbNicOwner && dbNicOwner.employeeCode.toUpperCase().trim() !== code) {
          errors.push({
            row: rowNum,
            code,
            name,
            field: 'NIC No',
            reason: formatNicConflictMessage(nic, dbNicOwner, resolvedProj?.id),
            suggestion: isExternal
              ? 'Duplicate NICs are not allowed on the same site.'
              : 'Internal employees must have a unique NIC — use Transfer instead.',
          });
          continue;
        }
      }

      if (existing && resolvedProj) {
        const activeOtherProject = existing.projectEmployees.find(
          (pe) => pe.status === 'active' && pe.projectId !== resolvedProj.id
        )?.project;
        const currentOtherProject =
          existing.currentProjectId && existing.currentProjectId !== resolvedProj.id ? existing.currentProject : null;
        const conflictProject = activeOtherProject || currentOtherProject;
        if (conflictProject) {
          errors.push({
            row: rowNum,
            code,
            name,
            field: 'Current Working Project',
            reason: `Employee '${code}' is currently active in project '${conflictProject.projectCode}' (${conflictProject.projectName}).`,
            suggestion: `Use the Employee Transfer flow to transfer '${code}' from '${conflictProject.projectCode}' to '${resolvedProj.projectCode}' with an effective date.`,
          });
          continue;
        }
      }

      ops.push({
        rowNum,
        code,
        name,
        nic,
        dailyRate,
        isOperator,
        rawOp,
        epfNo,
        resolvedTradeGroupId: matchedTradeGroup.id,
        resolvedEmpType,
        isExternal,
        finalBpId: isExternal ? resolvedBpId : null,
        resolvedProj: resolvedProj || null,
        existing: existingMap.get(code),
      });
    }

    // Strict ALL-OR-NOTHING: abort with 0 writes if any row failed validation
    if (errors.length > 0) {
      sendBulkImportRejection(res, rawItems.length, errors, 'employees');
      return;
    }

    // Pre-resolve project trade rates (read-only) before opening the write transaction
    const projTradeRateCache = new Map<string, Promise<number | null>>();
    const getCachedProjectTradeRate = (projectId: string, tradeGroupId: string): Promise<number | null> => {
      const key = `${projectId}:${tradeGroupId}`;
      let pending = projTradeRateCache.get(key);
      if (!pending) {
        pending = resolveProjectTradeRate(projectId, tradeGroupId);
        projTradeRateCache.set(key, pending);
      }
      return pending;
    };

    const resolvedProjRates = new Map<string, number | null>();
    const uniqueRateKeys = new Set(
      ops
        .filter((op) => op.resolvedProj)
        .map((op) => `${op.resolvedProj!.id}::${op.resolvedTradeGroupId}`)
    );
    await Promise.all(
      Array.from(uniqueRateKeys).map(async (key) => {
        const [projectId, tradeGroupId] = key.split('::');
        resolvedProjRates.set(key, await getCachedProjectTradeRate(projectId, tradeGroupId));
      })
    );

    const toCreate = ops.filter((op) => !op.existing);
    const toUpdate = ops.filter((op) => op.existing);

    try {
      await prisma.$transaction(
        async (tx) => {
          for (let i = 0; i < toCreate.length; i += 500) {
            await tx.mF_G_Employee.createMany({
              data: toCreate.slice(i, i + 500).map((op) => {
                const usesPriceModel = isPriceModelEmployeeType(op.resolvedEmpType);
                return {
                  employeeCode: op.code,
                  fullName: op.name,
                  nicNo: op.nic || `NIC-${op.code}`,
                  dailyRate: !usesPriceModel && op.dailyRate !== undefined ? op.dailyRate : null,
                  tradeGroupId: op.resolvedTradeGroupId,
                  corporateBusinessPartnerId: op.finalBpId,
                  epfNo: op.epfNo,
                  isOperator: op.isOperator,
                  currentProjectId: op.resolvedProj?.id || null,
                  status: 'active',
                };
              }),
            });
          }

          const savedIdByCode = new Map<string, string>();
          for (const op of toUpdate) {
            savedIdByCode.set(op.code, op.existing!.id);
            const usesPriceModel = isPriceModelEmployeeType(op.resolvedEmpType);
            try {
              await tx.mF_G_Employee.update({
                where: { id: op.existing!.id },
                data: {
                  fullName: op.name,
                  nicNo: op.nic || op.existing!.nicNo,
                  tradeGroupId: op.resolvedTradeGroupId || op.existing!.tradeGroupId,
                  ...(!usesPriceModel && op.dailyRate !== undefined ? { dailyRate: op.dailyRate } : {}),
                  corporateBusinessPartnerId:
                    op.finalBpId !== null ? op.finalBpId : op.existing!.corporateBusinessPartnerId,
                  epfNo: op.epfNo || op.existing!.epfNo,
                  isOperator: op.rawOp !== '' ? op.isOperator : op.existing!.isOperator,
                  currentProjectId: op.resolvedProj?.id || op.existing!.currentProjectId,
                  status: 'active',
                },
              });
            } catch (err) {
              throw tagBulkOpError(err, op);
            }
          }

          const opsWithProject = ops.filter((op) => op.resolvedProj);
          if (opsWithProject.length > 0) {
            const newCodesWithProject = toCreate
              .filter((op) => op.resolvedProj)
              .map((op) => op.code);
            if (newCodesWithProject.length > 0) {
              const createdRows = await tx.mF_G_Employee.findMany({
                where: { employeeCode: { in: newCodesWithProject } },
                select: { id: true, employeeCode: true },
              });
              for (const row of createdRows) {
                savedIdByCode.set(row.employeeCode.toUpperCase().trim(), row.id);
              }
            }

            const targetEmpIds = Array.from(
              new Set(opsWithProject.map((op) => savedIdByCode.get(op.code)).filter(Boolean) as string[])
            );
            const targetProjIds = Array.from(
              new Set(opsWithProject.map((op) => op.resolvedProj!.id))
            );
            const existingSiteRows = await tx.mF_P_Employee.findMany({
              where: {
                corporateEmployeeId: { in: targetEmpIds },
                projectId: { in: targetProjIds },
              },
              select: {
                id: true,
                projectId: true,
                corporateEmployeeId: true,
                dailyRate: true,
                hasSpecialRate: true,
              },
            });
            const existingSiteMap = new Map(
              existingSiteRows.map((pe) => [`${pe.projectId}::${pe.corporateEmployeeId}`, pe])
            );

            const siteCreates: any[] = [];
            const siteUpdates: Array<{ op: ValidEmpOp; id: string; data: any }> = [];

            for (const op of opsWithProject) {
              const savedEmployeeId = savedIdByCode.get(op.code);
              if (!savedEmployeeId) {
                throw tagBulkOpError(
                  new Error(`Failed to resolve saved ID for employee '${op.code}'.`),
                  op
                );
              }
              const projRate =
                resolvedProjRates.get(`${op.resolvedProj!.id}::${op.resolvedTradeGroupId}`) ?? null;
              const existingSiteEmp = existingSiteMap.get(`${op.resolvedProj!.id}::${savedEmployeeId}`);
              const { dailyRate: siteRate, hasSpecialRate } = computeInitialSiteRate({
                employeeType: op.resolvedEmpType,
                projectTradeRate: projRate,
                manualRate: op.dailyRate,
                corporateRate:
                  op.existing?.dailyRate !== null && op.existing?.dailyRate !== undefined
                    ? Number(op.existing.dailyRate)
                    : null,
                existingSiteRate:
                  existingSiteEmp?.dailyRate !== null && existingSiteEmp?.dailyRate !== undefined
                    ? Number(existingSiteEmp.dailyRate)
                    : null,
                existingHasSpecialRate: Boolean(existingSiteEmp?.hasSpecialRate),
              });

              const payload = {
                callingName: op.name.split(' ')[0] || op.name,
                status: 'active',
                dailyRate: siteRate,
                hasSpecialRate,
                tradeGroupId: op.resolvedTradeGroupId,
                businessPartnerId: op.finalBpId,
                isOperator: op.isOperator,
              };

              if (existingSiteEmp) {
                siteUpdates.push({ op, id: existingSiteEmp.id, data: payload });
              } else {
                siteCreates.push({
                  projectId: op.resolvedProj!.id,
                  corporateEmployeeId: savedEmployeeId,
                  ...payload,
                });
              }
            }

            for (let i = 0; i < siteCreates.length; i += 500) {
              await tx.mF_P_Employee.createMany({ data: siteCreates.slice(i, i + 500) });
            }
            for (const upd of siteUpdates) {
              try {
                await tx.mF_P_Employee.update({ where: { id: upd.id }, data: upd.data });
              } catch (err) {
                throw tagBulkOpError(err, upd.op);
              }
            }
          }
        },
        { maxWait: 10000, timeout: 60000 }
      );
    } catch (err: any) {
      const failedOp = err?.__bulkOp as ValidEmpOp | undefined;
      const translated = translateError(err, 'employee', failedOp?.code);
      sendBulkImportRejection(
        res,
        rawItems.length,
        [
          {
            row: failedOp?.rowNum ?? 0,
            code: failedOp?.code,
            name: failedOp?.name,
            field: 'Database',
            reason: translated.reason,
            suggestion: translated.suggestion,
          },
        ],
        'employees'
      );
      return;
    }

    const insertedCount = toCreate.length;
    const updatedCount = toUpdate.length;

    res.json({
      success: true,
      committed: true,
      total: rawItems.length,
      importedCount: insertedCount + updatedCount,
      insertedCount,
      updatedCount,
      failedCount: 0,
      errors: [],
    });
  } catch (error: any) {
    console.error('Error in bulkImportCorporateEmployees:', error);
    res.status(500).json({ error: error.message || 'Failed to bulk import employees' });
  }
};

export const bulkImportCorporateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body.records || req.body.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'records array is required' });
      return;
    }

    const standardNumbers = rawItems
      .map((item: any) =>
        getFieldVal(item, [
          'standardEquipmentNumber',
          'equipmentNumber',
          'erpNewCode',
          'erpCode',
          'equipmentCode',
          'machineCode',
          'assetNo',
          'code',
        ]).toUpperCase().trim()
      )
      .filter(Boolean);

    // Pre-cache Business Partners, Unit Master, Projects, and Existing Equipment for fast O(1) relational lookups
    const [allPartners, allUnits, allProjects, existingEquipment] = await Promise.all([
      prisma.mF_G_BusinessPartner.findMany({ select: { id: true, code: true, name: true } }),
      prisma.mF_G_UnitMaster.findMany({ select: { id: true, code: true, name: true } }),
      prisma.mF_P_Project.findMany({ select: { id: true, projectCode: true, projectName: true, subdomain: true } }),
      standardNumbers.length > 0
        ? prisma.mF_G_Equipment.findMany({
            where: {
              OR: standardNumbers.map((num: string) => ({
                standardEquipmentNumber: { equals: num, mode: 'insensitive' as const },
              })),
            },
            include: {
              currentProject: { select: { id: true, projectCode: true, projectName: true } },
              projectEquipment: {
                where: { status: 'active' },
                select: {
                  projectId: true,
                  status: true,
                  project: { select: { id: true, projectCode: true, projectName: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const bpMap = new Map<string, string>();
    for (const p of allPartners) {
      bpMap.set(p.id.toLowerCase().trim(), p.id);
      bpMap.set(p.code.toLowerCase().trim(), p.id);
      bpMap.set(p.name.toLowerCase().trim(), p.id);
    }

    const unitCodeByLower = new Map<string, string>();
    for (const u of allUnits) {
      unitCodeByLower.set(u.code.toLowerCase().trim(), u.code);
    }

    const existingMap = new Map<string, (typeof existingEquipment)[0]>();
    for (const eq of existingEquipment) {
      existingMap.set(eq.standardEquipmentNumber.toUpperCase().trim(), eq);
    }

    // Strict unit matcher: blank defaults to 'Hrs'; non-blank unrecognized units return null
    // so invalid values are reported instead of silently coerced to 'Hrs'.
    const resolveValidUnit = (rawUnit: string | null | undefined): string | null => {
      if (!rawUnit || !rawUnit.trim()) return 'Hrs';
      const clean = rawUnit.trim();
      const lower = clean.toLowerCase();
      const exact = unitCodeByLower.get(lower);
      if (exact) return exact;
      if (lower === 'hr' || lower === 'hrs' || lower === 'hour' || lower === 'hours') return unitCodeByLower.get('hrs') || 'Hrs';
      if (lower === 'day' || lower === 'days') return unitCodeByLower.get('days') || 'Days';
      if (lower === 'km' || lower === 'kms' || lower === 'kilometer' || lower === 'kilometers') return unitCodeByLower.get('km') || 'km';
      if (lower === 'mth' || lower === 'month' || lower === 'months') return unitCodeByLower.get('mth') || 'mth';
      if (lower === 'ton' || lower === 'tons' || lower === 'tonne' || lower === 'tonnes') return unitCodeByLower.get('ton') || 'ton';
      if (lower === 'tri' || lower === 'trip' || lower === 'trips') return unitCodeByLower.get('tri') || 'tri';
      if (lower === 'ex.hrs' || lower === 'exhrs' || lower === 'ex hr' || lower === 'ex hrs') return unitCodeByLower.get('ex.hrs') || 'EX.hrs';
      return null;
    };

    const parseOptionalNumber = (raw: string): { value: number | null; invalid: boolean } => {
      if (!raw || !raw.trim()) return { value: null, invalid: false };
      const cleaned = raw.replace(/,/g, '').trim();
      const num = Number(cleaned);
      if (!Number.isFinite(num) || num < 0) {
        return { value: null, invalid: true };
      }
      return { value: num, invalid: false };
    };

    const errors: BulkImportErrorItem[] = [];

    interface ValidEquipmentOp {
      rowNum: number;
      standardNumber: string;
      name: string;
      condition: string;
      unit: string;
      minUtil: number | null;
      dailyRate: number | null;
      costRate: number | null;
      vehicleNo: string | null;
      resolvedBpId: string | null;
      targetProjects: typeof allProjects;
      existing?: (typeof existingEquipment)[0];
    }

    const ops: ValidEquipmentOp[] = [];
    const seenCodesInBatch = new Set<string>();

    for (let i = 0; i < rawItems.length; i++) {
      const rowNum = i + 1;
      const item = rawItems[i] || {};

      if (isRowEmpty(item)) continue;

      const standardNumber = getFieldVal(item, [
        'standardEquipmentNumber',
        'equipmentNumber',
        'erpNewCode',
        'erpCode',
        'equipmentCode',
        'machineCode',
        'assetNo',
        'code',
      ]).toUpperCase().trim();

      const name = getFieldVal(item, [
        'equipmentName',
        'machineName',
        'name',
        'description',
        'model',
      ]);

      if (!standardNumber || !name) {
        errors.push({
          row: rowNum,
          code: standardNumber || undefined,
          name: name || undefined,
          field: !standardNumber ? 'Equipment Number' : 'Equipment Name',
          reason: !standardNumber ? 'Equipment Number / Code is required' : 'Equipment Name is required',
          suggestion: 'Provide both Standard Equipment Number (e.g. MEXC0012) and Equipment Name.',
        });
        continue;
      }

      if (seenCodesInBatch.has(standardNumber)) {
        errors.push({
          row: rowNum,
          code: standardNumber,
          name,
          field: 'Equipment Number',
          reason: `Duplicate equipment number '${standardNumber}' found within the uploaded spreadsheet.`,
          suggestion: 'Ensure each row has a unique Standard Equipment Number.',
        });
        continue;
      }
      seenCodesInBatch.add(standardNumber);

      // Keep dailyRate and costRate aliases distinct so a single "Rate" column does not silently overwrite both.
      const rawDailyRate = getFieldVal(item, ['dailyRate', 'dailyRateLkr', 'baseRate']);
      const parsedDailyRate = parseOptionalNumber(rawDailyRate);
      if (parsedDailyRate.invalid) {
        errors.push({
          row: rowNum,
          code: standardNumber,
          name,
          field: 'Daily Rate',
          reason: `Invalid Daily Rate '${rawDailyRate}'. Must be a non-negative number.`,
          suggestion: 'Enter a valid numeric Daily Rate (e.g. 12500) or leave blank.',
        });
        continue;
      }
      const dailyRate = parsedDailyRate.value;

      const rawCostRate = getFieldVal(item, ['costRate', 'costRateLkr', 'rate']);
      const parsedCostRate = parseOptionalNumber(rawCostRate);
      if (parsedCostRate.invalid) {
        errors.push({
          row: rowNum,
          code: standardNumber,
          name,
          field: 'Cost Rate',
          reason: `Invalid Cost Rate '${rawCostRate}'. Must be a non-negative number.`,
          suggestion: 'Enter a valid numeric Cost Rate (e.g. 12500) or leave blank.',
        });
        continue;
      }
      const costRate = parsedCostRate.value;

      const rawMinUtil = getFieldVal(item, ['minimumUtilization', 'minUtilization', 'minHours']);
      const parsedMinUtil = parseOptionalNumber(rawMinUtil);
      if (parsedMinUtil.invalid) {
        errors.push({
          row: rowNum,
          code: standardNumber,
          name,
          field: 'Minimum Utilization',
          reason: `Invalid Minimum Utilization '${rawMinUtil}'. Must be a non-negative number.`,
          suggestion: 'Enter a valid numeric value (e.g. 125) or leave blank.',
        });
        continue;
      }
      const minUtil = parsedMinUtil.value;

      const rawCondition = getFieldVal(item, ['condition', 'machineCondition']);
      const condition = rawCondition ? rawCondition.toUpperCase().trim() : 'DRY';

      const rawUnit = getFieldVal(item, ['unit', 'meterUnit', 'unitOfMeasure']);
      const resolvedUnit = resolveValidUnit(rawUnit);
      if (!resolvedUnit) {
        errors.push({
          row: rowNum,
          code: standardNumber,
          name,
          field: 'Unit',
          reason: `Unrecognized unit '${rawUnit}'.`,
          suggestion: `Use a valid registered unit (e.g. ${Array.from(unitCodeByLower.values()).join(', ') || 'Hrs, Days, km, mth, ton, EX.hrs'}).`,
        });
        continue;
      }
      const unit = resolvedUnit;

      const vehicleNo = getFieldVal(item, ['vehicleNo', 'vehicleNumber', 'registrationNo', 'plateNo']) || null;
      
      const bpInput = getFieldVal(item, [
        'businessPartner',
        'bpCode',
        'businessPartnerCode',
        'bp',
        'supplier',
        'vendor',
        'partnerCode',
      ]);

      let resolvedBpId: string | null = null;
      if (
        bpInput &&
        bpInput.trim() &&
        bpInput.trim() !== '-' &&
        bpInput.trim() !== '0' &&
        bpInput.toLowerCase() !== 'none' &&
        bpInput.toLowerCase() !== 'n/a'
      ) {
        const cleanBp = bpInput.trim().toLowerCase();
        resolvedBpId = bpMap.get(cleanBp) || null;
        if (!resolvedBpId) {
          errors.push({
            row: rowNum,
            code: standardNumber,
            name,
            field: 'Business Partner Code',
            reason: `Business Partner '${bpInput.trim()}' is NOT registered in the Business Partner Master.`,
            suggestion: `Please register '${bpInput.trim()}' in the Business Partner Master first before importing equipment for this partner, or leave blank for internal equipment.`,
          });
          continue;
        }
      }

      // Resolve project assignment (support single project e.g. 531/PRJ531, comma-separated, or ALL)
      const rawProject = getFieldVal(item, PROJECT_FIELD_ALIASES);

      let targetProjects: typeof allProjects = [];
      let isAllProjects = false;
      let hasInvalidProject = false;
      if (rawProject) {
        const cleanProject = rawProject.trim().toUpperCase();
        if (cleanProject === 'ALL' || cleanProject === '*') {
          isAllProjects = true;
          targetProjects = allProjects;
        } else {
          const parts = rawProject.split(/[,;|]/).map((p: string) => p.trim()).filter(Boolean);
          for (const part of parts) {
            const resolved = resolveProjectByCode(part, allProjects);
            if (resolved) {
              const fullProj = allProjects.find((p) => p.id === resolved.id);
              if (fullProj && !targetProjects.some((tp) => tp.id === fullProj.id)) {
                targetProjects.push(fullProj);
              }
            } else {
              hasInvalidProject = true;
              errors.push({
                row: rowNum,
                code: standardNumber,
                name,
                field: 'Current Working Project',
                reason: `Project site '${part}' was not found in the system.`,
                suggestion: 'Provide a valid exact Project Code (e.g. PRJ531, 531) or leave blank for Head Office pool.',
              });
            }
          }
        }
      }

      // Skip saving this row if any referenced project code was invalid
      if (hasInvalidProject) {
        continue;
      }

      const existingEquip = existingMap.get(standardNumber);

      // Guard against silently moving / double-enrolling equipment active at another site.
      // Explicit "ALL" / "*" broadcast skips this single-site transfer guard.
      if (existingEquip && !isAllProjects && targetProjects.length > 0) {
        const targetIdSet = new Set(targetProjects.map((tp) => tp.id));
        const activeOtherSite = existingEquip.projectEquipment.find(
          (pe) => pe.status === 'active' && !targetIdSet.has(pe.projectId)
        )?.project;
        const currentOtherSite =
          existingEquip.currentProjectId && !targetIdSet.has(existingEquip.currentProjectId)
            ? existingEquip.currentProject
            : null;
        const conflictProject = activeOtherSite || currentOtherSite;
        if (conflictProject) {
          errors.push({
            row: rowNum,
            code: standardNumber,
            name,
            field: 'Current Working Project',
            reason: `Equipment '${standardNumber}' is currently active in project '${conflictProject.projectCode}' (${conflictProject.projectName}).`,
            suggestion: `Use the Equipment Transfer flow to relocate '${standardNumber}' from '${conflictProject.projectCode}' instead of overwriting its site via CSV import.`,
          });
          continue;
        }
      }

      ops.push({
        rowNum,
        standardNumber,
        name,
        condition,
        unit,
        minUtil,
        dailyRate,
        costRate,
        vehicleNo,
        resolvedBpId,
        targetProjects,
        existing: existingEquip,
      });
    }

    // Strict ALL-OR-NOTHING: abort with 0 writes if any row failed validation
    if (errors.length > 0) {
      sendBulkImportRejection(res, rawItems.length, errors, 'equipment records');
      return;
    }

    const toCreate = ops.filter((op) => !op.existing);
    const toUpdate = ops.filter((op) => op.existing);

    try {
      await prisma.$transaction(
        async (tx) => {
          for (let i = 0; i < toCreate.length; i += 500) {
            await tx.mF_G_Equipment.createMany({
              data: toCreate.slice(i, i + 500).map((op) => ({
                standardEquipmentNumber: op.standardNumber,
                equipmentName: op.name,
                condition: op.condition,
                unit: op.unit,
                minimumUtilization: op.minUtil,
                dailyRate: op.dailyRate,
                costRate: op.costRate,
                vehicleNo: op.vehicleNo,
                businessPartnerId: op.resolvedBpId,
                currentProjectId: op.targetProjects.length > 0 ? op.targetProjects[0].id : null,
                currency: 'LKR',
                status: 'active',
              })),
            });
          }

          const savedIdByCode = new Map<string, string>();
          for (const op of toUpdate) {
            savedIdByCode.set(op.standardNumber, op.existing!.id);
            const primaryProjectId = op.targetProjects.length > 0 ? op.targetProjects[0].id : null;
            try {
              await tx.mF_G_Equipment.update({
                where: { id: op.existing!.id },
                data: {
                  equipmentName: op.name,
                  condition: op.condition || op.existing!.condition,
                  unit: op.unit || op.existing!.unit,
                  minimumUtilization: op.minUtil !== null ? op.minUtil : op.existing!.minimumUtilization,
                  dailyRate: op.dailyRate !== null ? op.dailyRate : op.existing!.dailyRate,
                  costRate: op.costRate !== null ? op.costRate : op.existing!.costRate,
                  vehicleNo: op.vehicleNo || op.existing!.vehicleNo,
                  businessPartnerId:
                    op.resolvedBpId !== null ? op.resolvedBpId : op.existing!.businessPartnerId,
                  currentProjectId: primaryProjectId || op.existing!.currentProjectId,
                  status: 'active',
                },
              });
            } catch (err) {
              throw tagBulkOpError(err, { rowNum: op.rowNum, code: op.standardNumber, name: op.name });
            }
          }

          const opsWithProjects = ops.filter((op) => op.targetProjects.length > 0);
          if (opsWithProjects.length > 0) {
            const newCodesWithProjects = toCreate
              .filter((op) => op.targetProjects.length > 0)
              .map((op) => op.standardNumber);
            if (newCodesWithProjects.length > 0) {
              const createdRows = await tx.mF_G_Equipment.findMany({
                where: { standardEquipmentNumber: { in: newCodesWithProjects } },
                select: { id: true, standardEquipmentNumber: true },
              });
              for (const row of createdRows) {
                savedIdByCode.set(row.standardEquipmentNumber.toUpperCase().trim(), row.id);
              }
            }

            const targetEquipIds = Array.from(
              new Set(
                opsWithProjects.map((op) => savedIdByCode.get(op.standardNumber)).filter(Boolean) as string[]
              )
            );
            const targetProjIds = Array.from(
              new Set(opsWithProjects.flatMap((op) => op.targetProjects.map((p) => p.id)))
            );
            const existingSiteRows = await tx.mF_P_Equipment.findMany({
              where: {
                corporateEquipmentId: { in: targetEquipIds },
                projectId: { in: targetProjIds },
              },
              select: { id: true, projectId: true, corporateEquipmentId: true },
            });
            const existingSiteMap = new Map(
              existingSiteRows.map((pe) => [`${pe.projectId}::${pe.corporateEquipmentId}`, pe.id])
            );

            const siteCreates: any[] = [];
            const siteUpdates: Array<{ op: ValidEquipmentOp; id: string; data: any }> = [];

            for (const op of opsWithProjects) {
              const savedEquipmentId = savedIdByCode.get(op.standardNumber);
              if (!savedEquipmentId) {
                throw tagBulkOpError(
                  new Error(`Failed to resolve saved ID for equipment '${op.standardNumber}'.`),
                  { rowNum: op.rowNum, code: op.standardNumber, name: op.name }
                );
              }
              const payload = {
                condition: op.condition,
                costRate: op.costRate,
                status: 'active',
                meterUnitCode: unitCodeByLower.has(op.unit.toLowerCase()) ? op.unit : null,
                ownerPartnerId: op.resolvedBpId,
              };
              for (const proj of op.targetProjects) {
                const existingSiteId = existingSiteMap.get(`${proj.id}::${savedEquipmentId}`);
                if (existingSiteId) {
                  siteUpdates.push({ op, id: existingSiteId, data: payload });
                } else {
                  siteCreates.push({
                    projectId: proj.id,
                    corporateEquipmentId: savedEquipmentId,
                    ...payload,
                  });
                }
              }
            }

            for (let i = 0; i < siteCreates.length; i += 500) {
              await tx.mF_P_Equipment.createMany({ data: siteCreates.slice(i, i + 500) });
            }
            for (const upd of siteUpdates) {
              try {
                await tx.mF_P_Equipment.update({ where: { id: upd.id }, data: upd.data });
              } catch (err) {
                throw tagBulkOpError(err, {
                  rowNum: upd.op.rowNum,
                  code: upd.op.standardNumber,
                  name: upd.op.name,
                });
              }
            }
          }
        },
        { maxWait: 10000, timeout: 60000 }
      );
    } catch (err: any) {
      const failedOp = err?.__bulkOp as { rowNum: number; code?: string; name?: string } | undefined;
      const translated = translateError(err, 'equipment', failedOp?.code);
      sendBulkImportRejection(
        res,
        rawItems.length,
        [
          {
            row: failedOp?.rowNum ?? 0,
            code: failedOp?.code,
            name: failedOp?.name,
            field: 'Database',
            reason: translated.reason,
            suggestion: translated.suggestion,
          },
        ],
        'equipment records'
      );
      return;
    }

    const insertedCount = toCreate.length;
    const updatedCount = toUpdate.length;

    res.json({
      success: true,
      committed: true,
      total: rawItems.length,
      importedCount: insertedCount + updatedCount,
      insertedCount,
      updatedCount,
      failedCount: 0,
      errors: [],
    });
  } catch (error: any) {
    console.error('Error in bulkImportCorporateEquipment:', error);
    res.status(500).json({ error: error.message || 'Failed to bulk import equipment' });
  }
};

/**
 * Bulk imports ONLY pure ERP Master codes (00-00-00-00) and Standalone codes into MF_G_ACTIVITY_CODE.
 * Derived project codes (e.g. 01-10-10-00-01) are strictly rejected here so the global catalog
 * stays pure; assign derived codes per project under Project Assignment or Monitoring Excel Import.
 */
export const bulkImportCorporateActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body.records || req.body.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'records array is required' });
      return;
    }

    const errors: Array<{
      row: number;
      code?: string;
      name?: string;
      field?: string;
      reason: string;
      suggestion?: string;
    }> = [];

    const seenMap = new Map<
      string,
      { rowNum: number; code: string; description: string; unit: string | null; codeType: string }
    >();

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i] || {};
      const rowNum = Number.isInteger(item.rowNumber) && item.rowNumber > 0 ? item.rowNumber : i + 1;
      if (isRowEmpty(item)) continue;

      const rawCode = getFieldVal(item, ['code', 'activityCode', 'activity', 'codeNo']).trim();
      const description = getFieldVal(item, ['description', 'name', 'activityName', 'title']).trim();
      const unit = getFieldVal(item, ['unit', 'unitOfMeasure', 'uom']).trim() || null;

      if (!rawCode || !description) {
        errors.push({
          row: rowNum,
          code: rawCode || undefined,
          name: description || undefined,
          field: !rawCode ? 'Activity Code' : 'Description',
          reason: !rawCode ? 'Activity Code is required' : 'Description is required',
          suggestion: 'Provide an original master code (00-00-00-00) and description.',
        });
        continue;
      }

      const cleanCode = normalizeActivityCode(rawCode);
      const cls = classifyActivityCode(cleanCode);

      if (cls.type === 'DERIVED_CHILD') {
        errors.push({
          row: rowNum,
          code: cleanCode,
          name: description,
          field: 'Activity Code',
          reason: `Derived code "${cleanCode}" is not allowed in the Global Master Catalog (MF_G_ACTIVITY_CODE).`,
          suggestion: `Keep only base master "${cls.baseCode}" here, and upload derived codes under Project Assignment.`,
        });
        continue;
      }

      // Report duplicates instead of silently letting the last row overwrite an earlier one
      const existingInFile = seenMap.get(cleanCode);
      if (existingInFile) {
        errors.push({
          row: rowNum,
          code: cleanCode,
          name: description,
          field: 'Activity Code',
          reason: `Duplicate activity code "${cleanCode}" in file (already appears on row ${existingInFile.rowNum}).`,
          suggestion: 'Remove duplicate rows so each master activity code appears only once.',
        });
        continue;
      }

      seenMap.set(cleanCode, {
        rowNum,
        code: cleanCode,
        description,
        unit,
        codeType: cls.type === 'STANDARD_MASTER' ? 'MASTER' : 'STANDALONE',
      });
    }

    // Strict ALL-OR-NOTHING: write zero rows to MF_G_ACTIVITY_CODE if any validation error exists
    if (errors.length > 0) {
      res.status(422).json({
        success: false,
        committed: false,
        error: `Import rejected: ${errors.length} error(s) found. No master activity codes were saved.`,
        total: rawItems.length,
        importedCount: 0,
        insertedCount: 0,
        updatedCount: 0,
        failedCount: errors.length,
        errors,
      });
      return;
    }

    const ops = Array.from(seenMap.values());
    let insertedCount = 0;
    let updatedCount = 0;

    if (ops.length > 0) {
      const existingRows = await prisma.mF_G_ActivityCode.findMany({
        where: { code: { in: ops.map((o) => o.code) } },
        select: { id: true, code: true },
      });
      const existingByCode = new Map(existingRows.map((e) => [normalizeActivityCode(e.code), e.id]));

      const toCreate = ops
        .filter((o) => !existingByCode.has(o.code))
        .map((o) => ({ code: o.code, description: o.description, unit: o.unit, codeType: o.codeType }));
      const toUpdate = ops.filter((o) => existingByCode.has(o.code));

      try {
        await prisma.$transaction(
          async (tx) => {
            for (let i = 0; i < toCreate.length; i += 500) {
              await tx.mF_G_ActivityCode.createMany({
                data: toCreate.slice(i, i + 500),
              });
            }

            for (const o of toUpdate) {
              try {
                await tx.mF_G_ActivityCode.update({
                  where: { id: existingByCode.get(o.code)! },
                  data: { description: o.description, unit: o.unit, codeType: o.codeType },
                });
              } catch (err) {
                throw tagBulkOpError(err, { rowNum: o.rowNum, code: o.code, name: o.description });
              }
            }
          },
          { maxWait: 10000, timeout: 60000 }
        );
      } catch (err: any) {
        const failedOp = err?.__bulkOp as { rowNum: number; code?: string; name?: string } | undefined;
        const translated = translateError(err, 'activity code', failedOp?.code);
        sendBulkImportRejection(
          res,
          rawItems.length,
          [
            {
              row: failedOp?.rowNum ?? 0,
              code: failedOp?.code,
              name: failedOp?.name,
              field: 'Database',
              reason: translated.reason,
              suggestion: translated.suggestion,
            },
          ],
          'master activity codes'
        );
        return;
      }
      insertedCount = toCreate.length;
      updatedCount = toUpdate.length;
    }

    res.json({
      success: true,
      committed: true,
      total: rawItems.length,
      importedCount: insertedCount + updatedCount,
      insertedCount,
      updatedCount,
      failedCount: 0,
      errors: [],
    });
  } catch (error: any) {
    console.error('Error in bulkImportCorporateActivityCodes:', error);
    res.status(500).json({ error: error.message || 'Failed to bulk import activity codes' });
  }
};

// Fast .xlsx/.csv upload directly into MF_G_ACTIVITY_CODE (handles ~10,000 original master rows)
export const bulkImportCorporateActivityCodesExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) {
      res.status(400).json({ error: 'Excel/CSV file is required' });
      return;
    }

    const { rows } = await parseActivityCodeFile(file.buffer, file.originalname);
    req.body = {
      records: rows.map((r) => ({
        rowNumber: r.rowNumber,
        code: r.code,
        description: r.description,
        unit: r.unit,
      })),
    };
    await bulkImportCorporateActivityCodes(req, res);
  } catch (error: any) {
    console.error('Error in bulkImportCorporateActivityCodesExcel:', error);
    res.status(400).json({ error: error.message || 'Failed to parse Excel file' });
  }
};

export const bulkImportCorporateTradeGroups = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawItems = req.body.records || req.body.items || [];
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'records array is required' });
      return;
    }

    const codes = rawItems
      .map((item: any) => getFieldVal(item, ['code', 'tradeGroup', 'tradeCode', 'tradeGroupId']).toUpperCase().trim())
      .filter(Boolean);

    const existingTg = codes.length > 0
      ? await prisma.mF_G_TradeGroup.findMany({
          where: { code: { in: codes } },
        })
      : [];

    const existingMap = new Map<string, (typeof existingTg)[0]>();
    for (const tg of existingTg) {
      existingMap.set(tg.code.toUpperCase().trim(), tg);
    }

    const errors: BulkImportErrorItem[] = [];

    interface ValidTgOp {
      rowNum: number;
      code: string;
      name: string;
      employeeType: EmployeeType;
      skillLevel: SkillLevel;
      existing?: (typeof existingTg)[0];
    }

    const ops: ValidTgOp[] = [];
    const seenCodesInBatch = new Set<string>();

    for (let i = 0; i < rawItems.length; i++) {
      const rowNum = i + 1;
      const item = rawItems[i] || {};

      if (isRowEmpty(item)) continue;

      const code = getFieldVal(item, ['code', 'tradeGroup', 'tradeCode', 'tradeGroupId']).toUpperCase().trim();
      const name = getFieldVal(item, ['name', 'tradeName', 'tradeGroupName', 'title']);
      const rawType = getFieldVal(item, ['employeeType', 'tradeType', 'type', 'origin', 'category']);
      const rawSkill = getFieldVal(item, ['skillLevel', 'skill', 'skillType']);

      const resolvedEmpType = rawType
        ? normalizeEmployeeType(rawType)
        : (code.startsWith('S') && code !== 'SG' ? EmployeeType.SUPPLY : EmployeeType.INTERNAL);
      const resolvedSkill = rawSkill
        ? normalizeSkillLevel(rawSkill)
        : (/(helper|trainee|un.?skilled|semi.?skilled|flagman|care.?taker|security|cook|backlog)/i.test(name)
            ? SkillLevel.UNSKILLED
            : SkillLevel.SKILLED);

      if (!code || !name) {
        errors.push({
          row: rowNum,
          code: code || undefined,
          name: name || undefined,
          field: !code ? 'Trade Code' : 'Trade Name',
          reason: !code ? 'Trade Group Code is required' : 'Trade Group Name is required',
          suggestion: 'Provide a code (e.g. MMS or MAS) and trade name (e.g. Mason).',
        });
        continue;
      }

      if (seenCodesInBatch.has(code)) {
        errors.push({
          row: rowNum,
          code,
          name,
          field: 'Trade Code',
          reason: `Duplicate trade group code '${code}' found within the uploaded spreadsheet.`,
          suggestion: 'Ensure each row has a unique Trade Group Code.',
        });
        continue;
      }
      seenCodesInBatch.add(code);

      ops.push({
        rowNum,
        code,
        name,
        employeeType: resolvedEmpType,
        skillLevel: resolvedSkill,
        existing: existingMap.get(code),
      });
    }

    // Strict ALL-OR-NOTHING: abort with 0 writes if any row failed validation
    if (errors.length > 0) {
      sendBulkImportRejection(res, rawItems.length, errors, 'trade groups');
      return;
    }

    const toCreate = ops.filter((op) => !op.existing);
    const toUpdate = ops.filter((op) => op.existing);

    try {
      await prisma.$transaction(
        async (tx) => {
          for (let i = 0; i < toCreate.length; i += 500) {
            await tx.mF_G_TradeGroup.createMany({
              data: toCreate.slice(i, i + 500).map((op) => ({
                code: op.code,
                name: op.name,
                employeeType: op.employeeType,
                skillLevel: op.skillLevel,
                status: 'active',
              })),
            });
          }

          for (const op of toUpdate) {
            try {
              await tx.mF_G_TradeGroup.update({
                where: { id: op.existing!.id },
                data: {
                  name: op.name,
                  employeeType: op.employeeType,
                  skillLevel: op.skillLevel,
                  status: 'active',
                },
              });
            } catch (err) {
              throw tagBulkOpError(err, op);
            }
          }
        },
        { maxWait: 10000, timeout: 60000 }
      );
    } catch (err: any) {
      const failedOp = err?.__bulkOp as ValidTgOp | undefined;
      const translated = translateError(err, 'trade group', failedOp?.code);
      sendBulkImportRejection(
        res,
        rawItems.length,
        [
          {
            row: failedOp?.rowNum ?? 0,
            code: failedOp?.code,
            name: failedOp?.name,
            field: 'Database',
            reason: translated.reason,
            suggestion: translated.suggestion,
          },
        ],
        'trade groups'
      );
      return;
    }

    const insertedCount = toCreate.length;
    const updatedCount = toUpdate.length;

    res.json({
      success: true,
      committed: true,
      total: rawItems.length,
      importedCount: insertedCount + updatedCount,
      insertedCount,
      updatedCount,
      failedCount: 0,
      errors: [],
    });
  } catch (error: any) {
    console.error('Error in bulkImportCorporateTradeGroups:', error);
    res.status(500).json({ error: error.message || 'Failed to bulk import trade groups' });
  }
};

// ── 25. Corporate Projects Management (Super Admin Project Master) ───────────

function formatCorporateProject(p: any) {
  const primaryAdmin = p.users && p.users.length > 0 ? {
    id: p.users[0].id,
    username: p.users[0].username,
    fullName: p.users[0].fullName,
    status: p.users[0].status,
  } : null;

  return {
    id: p.id,
    projectCode: p.projectCode,
    projectName: p.projectName,
    subdomain: p.subdomain,
    description: p.description || '',
    searchKey: p.searchKey || '',
    projectManager: p.projectManager || '',
    addressCode: p.addressCode || '',
    enterpriseUnit: p.enterpriseUnit || '',
    currency: p.currency || 'LKR',
    addressLine1: p.addressLine1 || '',
    addressLine2: p.addressLine2 || '',
    phone: p.phone || '',
    fax: p.fax || '',
    email: p.email || '',
    status: p.status || 'active',
    createdAt: p.createdAt,
    userCount: p._count?.users ?? 0,
    employeeCount: p._count?.employees ?? 0,
    equipmentCount: p._count?.equipment ?? 0,
    dailySheetCount: p._count?.dailySheets ?? 0,
    primaryAdmin,
  };
}

// GET /api/corporate/projects — Get all projects with counts and admin info
export const getCorporateProjects = async (_req: Request, res: Response): Promise<void> => {
  try {
    const projects = await prisma.mF_P_Project.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        users: {
          where: { role: 'admin' },
          take: 1,
          select: {
            id: true,
            username: true,
            fullName: true,
            status: true,
          },
        },
        _count: {
          select: {
            users: true,
            employees: true,
            equipment: true,
            dailySheets: true,
          },
        },
      },
    });

    res.json({
      success: true,
      items: projects.map(formatCorporateProject),
      total: projects.length,
    });
  } catch (error: any) {
    console.error('Error fetching corporate projects:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch corporate projects' });
  }
};

// POST /api/corporate/projects — Register new project (with optional site admin)
export const createCorporateProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      projectCode,
      projectName,
      subdomain,
      description,
      searchKey,
      projectManager,
      addressCode,
      enterpriseUnit,
      currency,
      addressLine1,
      addressLine2,
      phone,
      fax,
      email,
      status,
      adminFullName,
      adminUsername,
      adminPassword,
    } = req.body || {};

    if (!projectCode?.trim() || !projectName?.trim()) {
      res.status(400).json({ error: 'Project Code (M-Code) and Project Name are required.' });
      return;
    }

    const cleanCode = projectCode.trim().toUpperCase();
    const cleanSubdomain = (subdomain?.trim() || cleanCode).toLowerCase();

    // Check uniqueness
    const existing = await prisma.mF_P_Project.findFirst({
      where: {
        OR: [
          { projectCode: { equals: cleanCode, mode: 'insensitive' } },
          { subdomain: { equals: cleanSubdomain, mode: 'insensitive' } },
        ],
      },
    });

    if (existing) {
      res.status(409).json({ error: `Project with code "${cleanCode}" or subdomain "${cleanSubdomain}" already exists.` });
      return;
    }

    let tempPassword: string | undefined = undefined;

    const result = await prisma.$transaction(async (tx) => {
      const project = await tx.mF_P_Project.create({
        data: {
          projectCode: cleanCode,
          projectName: projectName.trim(),
          subdomain: cleanSubdomain,
          description: description?.trim() || null,
          searchKey: searchKey?.trim() || null,
          projectManager: projectManager?.trim() || null,
          addressCode: addressCode?.trim() || null,
          enterpriseUnit: enterpriseUnit?.trim() || null,
          currency: currency?.trim() || 'LKR',
          addressLine1: addressLine1?.trim() || null,
          addressLine2: addressLine2?.trim() || null,
          phone: phone?.trim() || null,
          fax: fax?.trim() || null,
          email: email?.trim() || null,
          status: status || 'active',
        },
        include: {
          users: {
            where: { role: 'admin' },
            take: 1,
            select: { id: true, username: true, fullName: true, status: true },
          },
          _count: {
            select: { users: true, employees: true, equipment: true, dailySheets: true },
          },
        },
      });

      // Optional Site Admin
      if (adminUsername?.trim() && adminFullName?.trim()) {
        const finalPassword = adminPassword?.trim() || generateTempPassword();
        tempPassword = finalPassword;
        const passwordHash = await bcrypt.hash(finalPassword, 10);

        const adminUser = await tx.mF_P_User.create({
          data: {
            projectId: project.id,
            username: adminUsername.trim().toLowerCase(),
            fullName: adminFullName.trim(),
            passwordHash,
            role: 'admin',
            status: 'active',
            mustChangePassword: !adminPassword,
          },
        });

        project.users = [{
          id: adminUser.id,
          username: adminUser.username,
          fullName: adminUser.fullName,
          status: adminUser.status,
        }];
      }

      return project;
    });

    res.status(201).json({
      success: true,
      project: formatCorporateProject(result),
      tempPassword,
    });
  } catch (error: any) {
    console.error('Error creating corporate project:', error);
    res.status(500).json({ error: error.message || 'Failed to create project' });
  }
};

// PUT /api/corporate/projects/:id — Update project details (and optionally create/update site admin)
export const updateCorporateProject = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const {
      projectName,
      description,
      searchKey,
      projectManager,
      addressCode,
      enterpriseUnit,
      currency,
      addressLine1,
      addressLine2,
      phone,
      fax,
      email,
      status,
      adminFullName,
      adminUsername,
      adminPassword,
    } = req.body || {};

    if (!projectName?.trim()) {
      res.status(400).json({ error: 'Project Name is required.' });
      return;
    }

    let tempPassword: string | undefined = undefined;

    const updated = await prisma.$transaction(async (tx) => {
      const proj = await tx.mF_P_Project.update({
        where: { id },
        data: {
          projectName: projectName.trim(),
          description: description !== undefined ? (description?.trim() || null) : undefined,
          searchKey: searchKey !== undefined ? (searchKey?.trim() || null) : undefined,
          projectManager: projectManager !== undefined ? (projectManager?.trim() || null) : undefined,
          addressCode: addressCode !== undefined ? (addressCode?.trim() || null) : undefined,
          enterpriseUnit: enterpriseUnit !== undefined ? (enterpriseUnit?.trim() || null) : undefined,
          currency: currency !== undefined ? (currency?.trim() || 'LKR') : undefined,
          addressLine1: addressLine1 !== undefined ? (addressLine1?.trim() || null) : undefined,
          addressLine2: addressLine2 !== undefined ? (addressLine2?.trim() || null) : undefined,
          phone: phone !== undefined ? (phone?.trim() || null) : undefined,
          fax: fax !== undefined ? (fax?.trim() || null) : undefined,
          email: email !== undefined ? (email?.trim() || null) : undefined,
          status: status || undefined,
        },
        include: {
          users: {
            where: { role: 'admin' },
            take: 1,
            select: { id: true, username: true, fullName: true, status: true },
          },
          _count: {
            select: { users: true, employees: true, equipment: true, dailySheets: true },
          },
        },
      });

      // If admin details are provided, create or update the admin
      if (adminUsername?.trim() && adminFullName?.trim()) {
        const existingAdmin = await tx.mF_P_User.findFirst({
          where: { projectId: id, role: 'admin' },
        });

        if (existingAdmin) {
          // Update existing admin
          let updateData: any = {
            fullName: adminFullName.trim(),
            username: adminUsername.trim().toLowerCase(),
          };
          if (adminPassword?.trim()) {
            const newPwd = adminPassword.trim();
            tempPassword = newPwd;
            updateData.passwordHash = await bcrypt.hash(newPwd, 10);
            updateData.mustChangePassword = false;
          }
          await tx.mF_P_User.update({
            where: { id: existingAdmin.id },
            data: updateData,
          });
          proj.users = [{
            id: existingAdmin.id,
            username: adminUsername.trim().toLowerCase(),
            fullName: adminFullName.trim(),
            status: existingAdmin.status,
          }];
        } else {
          // Create new admin
          const finalPassword = adminPassword?.trim() || generateTempPassword();
          tempPassword = finalPassword;
          const passwordHash = await bcrypt.hash(finalPassword, 10);

          const newAdmin = await tx.mF_P_User.create({
            data: {
              projectId: id,
              username: adminUsername.trim().toLowerCase(),
              fullName: adminFullName.trim(),
              passwordHash,
              role: 'admin',
              status: 'active',
              mustChangePassword: !adminPassword,
            },
          });

          proj.users = [{
            id: newAdmin.id,
            username: newAdmin.username,
            fullName: newAdmin.fullName,
            status: newAdmin.status,
          }];
        }
      }

      return proj;
    });

    invalidateTenantResolutionCache(id);

    res.json({
      success: true,
      project: formatCorporateProject(updated),
      tempPassword,
    });
  } catch (error: any) {
    console.error('Error updating corporate project:', error);
    res.status(500).json({ error: error.message || 'Failed to update project' });
  }
};

// PATCH /api/corporate/projects/:id/status — Toggle or update status
export const updateCorporateProjectStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const { status } = req.body || {};

    if (!status || !['active', 'on_hold', 'completed', 'suspended'].includes(status)) {
      res.status(400).json({ error: 'Status must be active, on_hold, completed, or suspended.' });
      return;
    }

    const updated = await prisma.mF_P_Project.update({
      where: { id },
      data: { status },
      include: {
        users: {
          where: { role: 'admin' },
          take: 1,
          select: { id: true, username: true, fullName: true, status: true },
        },
        _count: {
          select: { users: true, employees: true, equipment: true, dailySheets: true },
        },
      },
    });

    invalidateTenantResolutionCache(id);

    res.json({
      success: true,
      project: formatCorporateProject(updated),
    });
  } catch (error: any) {
    console.error('Error updating project status:', error);
    res.status(500).json({ error: error.message || 'Failed to update status' });
  }
};

// POST /api/corporate/projects/:id/reset-admin-password — Reset site admin password
export const resetCorporateProjectAdminPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const admin = await prisma.mF_P_User.findFirst({
      where: { projectId: id, role: 'admin' },
    });

    if (!admin) {
      res.status(404).json({ error: 'No admin user found for this project.' });
      return;
    }

    const tempPassword = generateTempPassword();
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    await prisma.mF_P_User.update({
      where: { id: admin.id },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
    });

    res.json({
      success: true,
      adminName: admin.fullName,
      adminUsername: admin.username,
      tempPassword,
    });
  } catch (error: any) {
    console.error('Error resetting project admin password:', error);
    res.status(500).json({ error: error.message || 'Failed to reset password' });
  }
};





