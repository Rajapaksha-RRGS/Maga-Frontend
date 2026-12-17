import { FunctionDeclaration, Type } from '@google/genai';
import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { round2 } from '../utils/timeCalculationHelper';
import { pickRateFromPriceModel } from '../utils/tradeRateHelper';

export interface AiAgentContext {
  userId: string;
  role: string; // 'super_admin' | 'admin'
  projectId?: string; // undefined only when super_admin is querying globally
  projectName?: string;
}

const MAX_LIMIT = 50;
const SQL_ROW_LIMIT = 100;
const ANALYTICS_SCAN_CAP = 5000;
const SHEET_SCAN_CAP = 2000;

function clampLimit(val: unknown, fallback = 25, max = MAX_LIMIT): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function toNum(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

/**
 * Matches official ERP report status defaults:
 * - Omitted -> ['approved', 'submitted'] (excludes draft & rejected)
 * - 'all' -> undefined (all statuses)
 * - Specific status -> exact lowercase match
 */
function resolveStatusFilter(rawStatus: unknown): {
  filter?: string | { in: string[] };
  label: string;
} {
  if (typeof rawStatus === 'string' && rawStatus.trim()) {
    const clean = rawStatus.trim().toLowerCase();
    if (clean === 'all') {
      return { filter: undefined, label: 'all (including draft & rejected)' };
    }
    return { filter: clean, label: clean };
  }
  return {
    filter: { in: ['approved', 'submitted'] },
    label: 'approved + submitted (excluding draft & rejected)',
  };
}

function isAllOvertimeDayType(code?: string | null): boolean {
  const upper = String(code ?? '').trim().toUpperCase();
  return upper === 'SUNDAY' || upper === 'POYA' || upper === 'PUBLIC_HOLIDAY' || upper === 'HOLIDAY';
}

function splitWorkedRegularAndOt(
  shiftHours: unknown,
  overtimeHours: unknown,
  dayTypeCode?: string | null
): { totalWorkedHours: number; regularHours: number; overtimeHours: number } {
  const totalWorkedHours = Math.max(0, toNum(shiftHours));
  if (isAllOvertimeDayType(dayTypeCode)) {
    return {
      totalWorkedHours,
      regularHours: 0,
      overtimeHours: totalWorkedHours,
    };
  }
  const savedOt = Math.max(0, toNum(overtimeHours));
  const overtimeHoursVal = Math.min(totalWorkedHours, savedOt);
  const regularHours = Math.max(0, round2(totalWorkedHours - overtimeHoursVal));
  return {
    totalWorkedHours,
    regularHours,
    overtimeHours: overtimeHoursVal,
  };
}

interface ProjectRateLookup {
  currency: string;
  priceModel: {
    supplySkilledRate: unknown;
    supplyUnskilledRate: unknown;
    foreignSkilledRate: unknown;
    foreignUnskilledRate: unknown;
  } | null;
  internalRateMap: Map<string, number>;
}

async function loadProjectRateLookups(projectIds: string[]): Promise<Map<string, ProjectRateLookup>> {
  const uniqueIds = Array.from(new Set(projectIds.filter(Boolean)));
  const map = new Map<string, ProjectRateLookup>();
  if (uniqueIds.length === 0) return map;

  const [projects, tradeRates, internalRates] = await Promise.all([
    prisma.mF_P_Project.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, currency: true },
    }),
    prisma.mF_P_TradeRate.findMany({
      where: { projectId: { in: uniqueIds } },
    }),
    prisma.mF_P_InternalTradeRate.findMany({
      where: { projectId: { in: uniqueIds } },
      select: { projectId: true, tradeGroupId: true, dailyRate: true },
    }),
  ]);

  const currencyByProj = new Map(projects.map((p) => [p.id, p.currency || 'LKR']));
  const tradeRateByProj = new Map(tradeRates.map((tr) => [tr.projectId, tr]));
  const internalByProj = new Map<string, Map<string, number>>();
  for (const ir of internalRates) {
    if (!internalByProj.has(ir.projectId)) internalByProj.set(ir.projectId, new Map());
    internalByProj.get(ir.projectId)!.set(ir.tradeGroupId, Number(ir.dailyRate || 0));
  }

  for (const pid of uniqueIds) {
    map.set(pid, {
      currency: currencyByProj.get(pid) || 'LKR',
      priceModel: tradeRateByProj.get(pid) || null,
      internalRateMap: internalByProj.get(pid) || new Map(),
    });
  }
  return map;
}

function resolveEffectiveDailyRateForEntry(
  projectId: string,
  appliedDailyRate: unknown,
  emp: {
    dailyRate: unknown;
    tradeGroupId: string | null;
    tradeGroup?: { employeeType?: string | null; skillLevel?: string | null } | null;
    corporateEmployee?: { tradeGroup?: { employeeType?: string | null; skillLevel?: string | null } | null } | null;
  },
  lookups: Map<string, ProjectRateLookup>
): number {
  const snap = Number(appliedDailyRate);
  if (Number.isFinite(snap) && snap > 0) return snap;
  const empRate = Number(emp.dailyRate);
  if (Number.isFinite(empRate) && empRate > 0) return empRate;

  const lookup = lookups.get(projectId);
  if (!lookup) return 0;

  const effectiveType =
    emp.tradeGroup?.employeeType ?? emp.corporateEmployee?.tradeGroup?.employeeType ?? 'INTERNAL';
  const effectiveSkill =
    emp.tradeGroup?.skillLevel ?? emp.corporateEmployee?.tradeGroup?.skillLevel ?? 'SKILLED';

  if (String(effectiveType).toUpperCase() === 'INTERNAL') {
    if (emp.tradeGroupId && lookup.internalRateMap.has(emp.tradeGroupId)) {
      return lookup.internalRateMap.get(emp.tradeGroupId) || 0;
    }
    return 0;
  }

  return pickRateFromPriceModel(lookup.priceModel, effectiveType, effectiveSkill) ?? 0;
}

function computeEquipCost(
  log: {
    totalUtilization?: unknown;
    netRunningHours?: unknown;
    workingHours?: unknown;
    idleHours?: unknown;
    activities?: Array<{ utilization?: unknown }>;
  },
  eq: { costRate?: unknown; corporateEquipment?: { costRate?: unknown } | null }
): number {
  let util = 0;
  if (Array.isArray(log.activities) && log.activities.length > 0) {
    util = log.activities.reduce((s, a) => s + (Number(a.utilization) || 0), 0);
  }
  if (util <= 0) util = Number(log.totalUtilization) || 0;
  if (util <= 0) util = Number(log.netRunningHours) || 0;
  if (util <= 0) util = (Number(log.workingHours) || 0) + (Number(log.idleHours) || 0);

  const siteRate = Number(eq.costRate);
  const corpRate = Number(eq.corporateEquipment?.costRate);
  const rate = Number.isFinite(siteRate) && siteRate > 0
    ? siteRate
    : Number.isFinite(corpRate) && corpRate > 0
    ? corpRate
    : 0;
  return round2(util * rate);
}

function parseDateRange(dateFrom?: string, dateTo?: string): { gte?: Date; lte?: Date } | undefined {
  const range: { gte?: Date; lte?: Date } = {};
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom.trim())) {
    range.gte = new Date(`${dateFrom.trim()}T00:00:00.000Z`);
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo.trim())) {
    range.lte = new Date(`${dateTo.trim()}T23:59:59.999Z`);
  }
  return Object.keys(range).length > 0 ? range : undefined;
}

function formatDateOnly(d?: Date | null): string | null {
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Resolves the effective projectId filter.
 * - Non-super_admin users are ALWAYS locked to their authenticated projectId.
 * - Super admins may optionally filter by projectCode/projectId or leave undefined for global scope.
 */
async function resolveScopedProjectId(
  context: AiAgentContext,
  requestedProjectCodeOrId?: string
): Promise<string | undefined> {
  if (context.role !== 'super_admin') {
    if (!context.projectId) {
      throw new Error('Project scope is required for non-super-admin users.');
    }
    return context.projectId;
  }

  const target = requestedProjectCodeOrId?.trim() || context.projectId;
  if (!target) return undefined;

  const project = await prisma.mF_P_Project.findFirst({
    where: {
      OR: [
        { id: target },
        { projectCode: { equals: target, mode: 'insensitive' } },
        { subdomain: { equals: target, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });
  return project?.id;
}

function serializeSqlValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && 'toNumber' in (value as Record<string, unknown>)) {
    return Number((value as { toNumber: () => number }).toNumber());
  }
  if (Array.isArray(value)) return value.map(serializeSqlValue);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeSqlValue(v);
    }
    return out;
  }
  return value;
}

const FORBIDDEN_SQL_REGEX =
  /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|execute|call|copy|set|do|lock|vacuum|analyze|reindex|cluster|comment|merge|upsert|into|pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|dblink|lo_import|lo_export)\b/i;

const FORBIDDEN_IDENTIFIER_REGEX =
  /\b(mf_g_super_admin|password_hash|pg_shadow|pg_authid|pg_roles|pg_user)\b/i;

/**
 * Validates that a SQL query is strictly single-statement, read-only SELECT/WITH,
 * and does not reference sensitive auth tables/columns.
 */
export function validateReadOnlySql(rawSql: string): string {
  const trimmed = rawSql.trim().replace(/;+\s*$/, '');
  if (!trimmed) {
    throw new Error('SQL query cannot be empty.');
  }

  // Strip comments and quoted string literals before checking for semicolons or DML/DDL keywords
  const withoutComments = trimmed
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ');
  const withoutStrings = withoutComments.replace(/'(?:''|[^'])*'/g, "''");

  if (withoutStrings.includes(';')) {
    throw new Error('Multiple SQL statements are not allowed.');
  }

  if (!/^\s*(select|with)\b/i.test(withoutComments)) {
    throw new Error('Only SELECT or WITH read-only queries are permitted.');
  }

  if (FORBIDDEN_SQL_REGEX.test(withoutStrings)) {
    throw new Error('Query contains a forbidden write or system keyword. Only read-only queries are allowed.');
  }

  if (FORBIDDEN_IDENTIFIER_REGEX.test(withoutComments)) {
    throw new Error('Access to restricted authentication tables or password columns is forbidden.');
  }

  return trimmed;
}

// ── Tool Implementations ─────────────────────────────────────────────────────

async function getProjectOverview(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);

  if (projectId) {
    const project = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        projectCode: true,
        projectName: true,
        subdomain: true,
        projectManager: true,
        currency: true,
        status: true,
        equipmentAssignBySupervisor: true,
        laborAssignBySupervisor: true,
        operatorAssignBySupervisor: true,
        lunchBreakEnabled: true,
        lunchStartTime: true,
        lunchEndTime: true,
        dinnerBreakEnabled: true,
        dinnerStartTime: true,
        dinnerEndTime: true,
        _count: {
          select: {
            employees: true,
            equipment: true,
            activityCodes: true,
            users: true,
            dailySheets: true,
            timeEntries: true,
          },
        },
      },
    });

    if (!project) return { error: 'Project not found.' };

    const [activeEmployees, activeEquipment, supervisors] = await Promise.all([
      prisma.mF_P_Employee.count({ where: { projectId, status: 'active' } }),
      prisma.mF_P_Equipment.count({ where: { projectId, status: 'active' } }),
      prisma.mF_P_User.findMany({
        where: { projectId, status: 'active' },
        select: { username: true, fullName: true, role: true },
        orderBy: { role: 'asc' },
      }),
    ]);

    return {
      project: {
        ...project,
        activeEmployees,
        activeEquipment,
        users: supervisors,
      },
    };
  }

  // Global overview (super_admin only)
  const [projects, corporateEmployees, corporateEquipment, businessPartners, tradeGroups] =
    await Promise.all([
      prisma.mF_P_Project.findMany({
        select: {
          projectCode: true,
          projectName: true,
          subdomain: true,
          projectManager: true,
          currency: true,
          status: true,
          _count: {
            select: {
              employees: true,
              equipment: true,
              dailySheets: true,
              timeEntries: true,
            },
          },
        },
        orderBy: { projectCode: 'asc' },
      }),
      prisma.mF_G_Employee.count({ where: { status: 'active' } }),
      prisma.mF_G_Equipment.count({ where: { status: 'active' } }),
      prisma.mF_G_BusinessPartner.count({ where: { status: 'active' } }),
      prisma.mF_G_TradeGroup.count({ where: { status: 'active' } }),
    ]);

  return {
    globalSummary: {
      totalProjects: projects.length,
      activeCorporateEmployees: corporateEmployees,
      activeCorporateEquipment: corporateEquipment,
      activeBusinessPartners: businessPartners,
      activeTradeGroups: tradeGroups,
    },
    projects,
  };
}

async function queryEmployees(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const search = typeof args.search === 'string' ? args.search.trim() : '';
  const employeeType = typeof args.employeeType === 'string' ? args.employeeType.toUpperCase() : undefined;
  const skillLevel = typeof args.skillLevel === 'string' ? args.skillLevel.toUpperCase() : undefined;
  const status = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
  const isOperator = typeof args.isOperator === 'boolean' ? args.isOperator : undefined;
  const limit = clampLimit(args.limit, 25);

  if (projectId) {
    const where: Prisma.MF_P_EmployeeWhereInput = { projectId };
    if (status) where.status = status;
    if (isOperator !== undefined) where.isOperator = isOperator;
    if (employeeType || skillLevel) {
      where.tradeGroup = {
        ...(employeeType ? { employeeType: employeeType as 'INTERNAL' | 'SUPPLY' | 'FOREIGN' } : {}),
        ...(skillLevel ? { skillLevel: skillLevel as 'SKILLED' | 'UNSKILLED' } : {}),
      };
    }
    if (search) {
      where.OR = [
        { callingName: { contains: search, mode: 'insensitive' } },
        { corporateEmployee: { fullName: { contains: search, mode: 'insensitive' } } },
        { corporateEmployee: { employeeCode: { contains: search, mode: 'insensitive' } } },
        { corporateEmployee: { nicNo: { contains: search, mode: 'insensitive' } } },
        { corporateEmployee: { epfNo: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [totalMatched, rows, activeCount, operatorCount] = await Promise.all([
      prisma.mF_P_Employee.count({ where }),
      prisma.mF_P_Employee.findMany({
        where,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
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
            },
          },
          tradeGroup: {
            select: { code: true, name: true, employeeType: true, skillLevel: true },
          },
          businessPartner: { select: { code: true, name: true } },
        },
      }),
      prisma.mF_P_Employee.count({ where: { projectId, status: 'active' } }),
      prisma.mF_P_Employee.count({ where: { projectId, status: 'active', isOperator: true } }),
    ]);

    return {
      scope: 'project',
      summary: { totalMatched, totalActiveInProject: activeCount, activeOperatorsInProject: operatorCount },
      employees: rows.map((r) => ({
        employeeCode: r.corporateEmployee.employeeCode,
        fullName: r.corporateEmployee.fullName,
        callingName: r.callingName,
        nicNo: r.corporateEmployee.nicNo,
        epfNo: r.corporateEmployee.epfNo,
        dailyRate: toNum(r.dailyRate),
        hasSpecialRate: r.hasSpecialRate,
        isOperator: r.isOperator,
        status: r.status,
        tradeGroup: r.tradeGroup,
        businessPartner: r.businessPartner,
      })),
    };
  }

  // Global corporate employees (super_admin only)
  const where: Prisma.MF_G_EmployeeWhereInput = {};
  if (status) where.status = status;
  if (isOperator !== undefined) where.isOperator = isOperator;
  if (employeeType || skillLevel) {
    where.tradeGroup = {
      ...(employeeType ? { employeeType: employeeType as 'INTERNAL' | 'SUPPLY' | 'FOREIGN' } : {}),
      ...(skillLevel ? { skillLevel: skillLevel as 'SKILLED' | 'UNSKILLED' } : {}),
    };
  }
  if (search) {
    where.OR = [
      { fullName: { contains: search, mode: 'insensitive' } },
      { employeeCode: { contains: search, mode: 'insensitive' } },
      { nicNo: { contains: search, mode: 'insensitive' } },
      { epfNo: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [totalMatched, rows] = await Promise.all([
    prisma.mF_G_Employee.count({ where }),
    prisma.mF_G_Employee.findMany({
      where,
      take: limit,
      orderBy: { employeeCode: 'asc' },
      select: {
        employeeCode: true,
        fullName: true,
        nicNo: true,
        epfNo: true,
        dailyRate: true,
        isOperator: true,
        status: true,
        tradeGroup: { select: { code: true, name: true, employeeType: true, skillLevel: true } },
        corporateBusinessPartner: { select: { code: true, name: true } },
        currentProject: { select: { projectCode: true, projectName: true } },
      },
    }),
  ]);

  return {
    scope: 'global',
    summary: { totalMatched },
    employees: rows.map((r) => ({
      ...r,
      dailyRate: toNum(r.dailyRate),
    })),
  };
}

async function queryEquipment(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const search = typeof args.search === 'string' ? args.search.trim() : '';
  const condition = typeof args.condition === 'string' ? args.condition.toUpperCase() : undefined;
  const status = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
  const limit = clampLimit(args.limit, 25);

  if (projectId) {
    const where: Prisma.MF_P_EquipmentWhereInput = { projectId };
    if (status) where.status = status;
    if (condition) where.condition = condition;
    if (search) {
      where.corporateEquipment = {
        OR: [
          { standardEquipmentNumber: { contains: search, mode: 'insensitive' } },
          { equipmentName: { contains: search, mode: 'insensitive' } },
          { vehicleNo: { contains: search, mode: 'insensitive' } },
        ],
      };
    }

    const [totalMatched, rows] = await Promise.all([
      prisma.mF_P_Equipment.count({ where }),
      prisma.mF_P_Equipment.findMany({
        where,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          condition: true,
          costRate: true,
          status: true,
          meterUnitCode: true,
          corporateEquipment: {
            select: {
              standardEquipmentNumber: true,
              equipmentName: true,
              vehicleNo: true,
              unit: true,
              minimumUtilization: true,
              dailyRate: true,
              costRate: true,
              currency: true,
              type: true,
            },
          },
          ownerPartner: { select: { code: true, name: true } },
        },
      }),
    ]);

    return {
      scope: 'project',
      totalMatched,
      equipment: rows.map((r) => ({
        equipmentNumber: r.corporateEquipment.standardEquipmentNumber,
        equipmentName: r.corporateEquipment.equipmentName,
        vehicleNo: r.corporateEquipment.vehicleNo,
        type: r.corporateEquipment.type,
        condition: r.condition,
        meterUnit: r.meterUnitCode || r.corporateEquipment.unit,
        minimumUtilization: toNum(r.corporateEquipment.minimumUtilization),
        costRate: toNum(r.costRate) > 0 ? toNum(r.costRate) : toNum(r.corporateEquipment.costRate),
        currency: r.corporateEquipment.currency,
        status: r.status,
        ownerPartner: r.ownerPartner,
      })),
    };
  }

  // Global equipment (super_admin only)
  const where: Prisma.MF_G_EquipmentWhereInput = {};
  if (status) where.status = status;
  if (condition) where.condition = condition;
  if (search) {
    where.OR = [
      { standardEquipmentNumber: { contains: search, mode: 'insensitive' } },
      { equipmentName: { contains: search, mode: 'insensitive' } },
      { vehicleNo: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [totalMatched, rows] = await Promise.all([
    prisma.mF_G_Equipment.count({ where }),
    prisma.mF_G_Equipment.findMany({
      where,
      take: limit,
      orderBy: { standardEquipmentNumber: 'asc' },
      select: {
        standardEquipmentNumber: true,
        equipmentName: true,
        vehicleNo: true,
        condition: true,
        unit: true,
        minimumUtilization: true,
        dailyRate: true,
        costRate: true,
        currency: true,
        type: true,
        status: true,
        currentProject: { select: { projectCode: true, projectName: true } },
        businesspartner: { select: { code: true, name: true } },
      },
    }),
  ]);

  return {
    scope: 'global',
    totalMatched,
    equipment: rows.map((r) => ({
      ...r,
      minimumUtilization: toNum(r.minimumUtilization),
      dailyRate: toNum(r.dailyRate),
      costRate: toNum(r.costRate),
    })),
  };
}

async function queryTimeEntriesAndHours(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const statusInfo = resolveStatusFilter(args.status);
  const employeeSearch = typeof args.employeeSearch === 'string' ? args.employeeSearch.trim() : '';
  const dayTypeCode = typeof args.dayTypeCode === 'string' ? args.dayTypeCode.trim().toUpperCase() : undefined;
  const isOperator = typeof args.isOperator === 'boolean' ? args.isOperator : undefined;
  const limit = clampLimit(args.limit, 25);

  const where: Prisma.MF_OP_TimeEntryWhereInput = {};
  if (projectId) where.projectId = projectId;
  if (dateRange) where.date = dateRange;
  if (statusInfo.filter) where.status = statusInfo.filter;
  if (dayTypeCode) where.effectiveDayType = { code: dayTypeCode };
  if (isOperator !== undefined || employeeSearch) {
    where.employee = {
      ...(isOperator !== undefined ? { isOperator } : {}),
      ...(employeeSearch
        ? {
            OR: [
              { callingName: { contains: employeeSearch, mode: 'insensitive' } },
              { corporateEmployee: { fullName: { contains: employeeSearch, mode: 'insensitive' } } },
              { corporateEmployee: { employeeCode: { contains: employeeSearch, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
  }

  const [aggregates, statusBreakdown, calcEntries, rows] = await Promise.all([
    prisma.mF_OP_TimeEntry.aggregate({
      where,
      _count: { id: true },
      _sum: {
        shiftHours: true,
        overtimeHours: true,
        additionalHours: true,
        breakHours: true,
      },
    }),
    prisma.mF_OP_TimeEntry.groupBy({
      by: ['status'],
      where,
      _count: { id: true },
      _sum: { shiftHours: true, overtimeHours: true },
    }),
    prisma.mF_OP_TimeEntry.findMany({
      where,
      take: ANALYTICS_SCAN_CAP,
      orderBy: [{ date: 'desc' }],
      select: {
        projectId: true,
        shiftHours: true,
        overtimeHours: true,
        appliedDailyRate: true,
        effectiveDayType: { select: { code: true, rateMultiplier: true } },
        employee: {
          select: {
            dailyRate: true,
            tradeGroupId: true,
            tradeGroup: { select: { employeeType: true, skillLevel: true } },
            corporateEmployee: {
              select: { tradeGroup: { select: { employeeType: true, skillLevel: true } } },
            },
          },
        },
      },
    }),
    prisma.mF_OP_TimeEntry.findMany({
      where,
      take: limit,
      orderBy: [{ date: 'desc' }, { overtimeHours: 'desc' }],
      select: {
        projectId: true,
        date: true,
        inTime: true,
        outTime: true,
        shiftHours: true,
        overtimeHours: true,
        additionalHours: true,
        status: true,
        appliedDailyRate: true,
        project: { select: { projectCode: true, projectName: true } },
        effectiveDayType: { select: { code: true, name: true, rateMultiplier: true } },
        employee: {
          select: {
            isOperator: true,
            dailyRate: true,
            tradeGroupId: true,
            corporateEmployee: {
              select: {
                employeeCode: true,
                fullName: true,
                tradeGroup: { select: { employeeType: true, skillLevel: true } },
              },
            },
            tradeGroup: { select: { code: true, name: true, employeeType: true, skillLevel: true } },
          },
        },
        appliedBusinessPartner: { select: { code: true, name: true } },
      },
    }),
  ]);

  const rateLookups = await loadProjectRateLookups(calcEntries.map((e) => e.projectId));

  let totalRegularHours = 0;
  let totalOvertimeHoursCalc = 0;
  let totalRegularCost = 0;
  let totalOtCost = 0;
  let currency = 'LKR';

  for (const e of calcEntries) {
    const split = splitWorkedRegularAndOt(e.shiftHours, e.overtimeHours, e.effectiveDayType.code);
    const dailyRate = resolveEffectiveDailyRateForEntry(e.projectId, e.appliedDailyRate, e.employee, rateLookups);
    const hourlyRate = dailyRate / 8;
    const mult = Number(e.effectiveDayType.rateMultiplier ?? 1);
    const regCost = split.regularHours * hourlyRate;
    const otCost = split.overtimeHours * hourlyRate * mult;

    totalRegularHours += split.regularHours;
    totalOvertimeHoursCalc += split.overtimeHours;
    totalRegularCost += regCost;
    totalOtCost += otCost;
    currency = rateLookups.get(e.projectId)?.currency || currency;
  }

  const totalMatched = aggregates._count.id;
  const costAggregationTruncated = totalMatched > ANALYTICS_SCAN_CAP;

  return {
    statusFilterApplied: statusInfo.label,
    currency,
    costAggregationTruncated,
    totals: {
      totalEntries: totalMatched,
      totalWorkedHours: toNum(aggregates._sum.shiftHours),
      totalRegularHours: round2(totalRegularHours),
      totalOvertimeHours: costAggregationTruncated
        ? toNum(aggregates._sum.overtimeHours)
        : round2(totalOvertimeHoursCalc),
      totalAdditionalHours: toNum(aggregates._sum.additionalHours),
      totalBreakHours: toNum(aggregates._sum.breakHours),
      totalRegularCost: round2(totalRegularCost),
      totalOtCost: round2(totalOtCost),
      totalLaborCost: round2(totalRegularCost + totalOtCost),
    },
    statusBreakdown: statusBreakdown.map((s) => ({
      status: s.status,
      entries: s._count.id,
      totalWorkedHours: toNum(s._sum.shiftHours),
      overtimeHours: toNum(s._sum.overtimeHours),
    })),
    sampleEntriesTruncated: totalMatched > rows.length,
    entries: rows.map((r) => {
      const split = splitWorkedRegularAndOt(r.shiftHours, r.overtimeHours, r.effectiveDayType.code);
      const dailyRate = resolveEffectiveDailyRateForEntry(r.projectId, r.appliedDailyRate, r.employee, rateLookups);
      const hourlyRate = dailyRate / 8;
      const mult = Number(r.effectiveDayType.rateMultiplier ?? 1);
      const laborCost = round2(split.regularHours * hourlyRate + split.overtimeHours * hourlyRate * mult);
      return {
        date: formatDateOnly(r.date),
        projectCode: r.project.projectCode,
        employeeCode: r.employee.corporateEmployee.employeeCode,
        employeeName: r.employee.corporateEmployee.fullName,
        isOperator: r.employee.isOperator,
        employeeType: r.employee.tradeGroup?.employeeType,
        tradeGroup: r.employee.tradeGroup?.name,
        dayType: r.effectiveDayType.code,
        rateMultiplier: toNum(r.effectiveDayType.rateMultiplier),
        inTime: r.inTime,
        outTime: r.outTime,
        totalWorkedHours: split.totalWorkedHours,
        regularHours: split.regularHours,
        overtimeHours: split.overtimeHours,
        additionalHours: toNum(r.additionalHours),
        appliedDailyRate: round2(dailyRate),
        laborCost,
        appliedBusinessPartner: r.appliedBusinessPartner?.name || null,
        status: r.status,
      };
    }),
  };
}

async function queryDailySheetsAndApprovals(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const status = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
  const limit = clampLimit(args.limit, 25);

  const where: Prisma.MF_OP_DailySheetWhereInput = {};
  if (projectId) where.projectId = projectId;
  if (dateRange) where.date = dateRange;
  if (status) where.status = status;

  const [statusCounts, sheets] = await Promise.all([
    prisma.mF_OP_DailySheet.groupBy({
      by: ['status'],
      where,
      _count: { id: true },
    }),
    prisma.mF_OP_DailySheet.findMany({
      where,
      take: limit,
      orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }],
      select: {
        date: true,
        siteCode: true,
        status: true,
        isLocked: true,
        submittedAt: true,
        approvedAt: true,
        remarks: true,
        project: { select: { projectCode: true, projectName: true } },
        supervisor: { select: { username: true, fullName: true } },
        _count: {
          select: {
            assignments: true,
            equipmentAssignments: true,
            timeEntries: true,
          },
        },
      },
    }),
  ]);

  return {
    statusCounts: statusCounts.map((s) => ({ status: s.status, count: s._count.id })),
    dailySheets: sheets.map((s) => ({
      date: formatDateOnly(s.date),
      projectCode: s.project.projectCode,
      projectName: s.project.projectName,
      supervisorName: s.supervisor.fullName,
      supervisorUsername: s.supervisor.username,
      siteCode: s.siteCode,
      status: s.status,
      isLocked: s.isLocked,
      laborAssignments: s._count.assignments,
      equipmentAssignments: s._count.equipmentAssignments,
      timeEntries: s._count.timeEntries,
      submittedAt: s.submittedAt?.toISOString() ?? null,
      approvedAt: s.approvedAt?.toISOString() ?? null,
      remarks: s.remarks,
    })),
  };
}

async function queryEquipmentLogs(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const equipmentSearch = typeof args.equipmentSearch === 'string' ? args.equipmentSearch.trim() : '';
  const statusInfo = resolveStatusFilter(args.status);
  const limit = clampLimit(args.limit, 25);

  const where: Prisma.MF_OP_EquipmentDailyLogWhereInput = {};
  if (statusInfo.filter) where.status = statusInfo.filter;

  const assignmentWhere: Prisma.MF_OP_DailyEquipmentAssignmentWhereInput = {};
  if (projectId || dateRange || statusInfo.filter) {
    assignmentWhere.dailySheet = {
      ...(projectId ? { projectId } : {}),
      ...(dateRange ? { date: dateRange } : {}),
      ...(statusInfo.filter ? { status: statusInfo.filter } : {}),
    };
  }
  if (equipmentSearch) {
    assignmentWhere.equipment = {
      corporateEquipment: {
        OR: [
          { standardEquipmentNumber: { contains: equipmentSearch, mode: 'insensitive' } },
          { equipmentName: { contains: equipmentSearch, mode: 'insensitive' } },
          { vehicleNo: { contains: equipmentSearch, mode: 'insensitive' } },
        ],
      },
    };
  }
  if (Object.keys(assignmentWhere).length > 0) {
    where.assignment = assignmentWhere;
  }

  const [totalCount, allMatchedLogs, logs] = await Promise.all([
    prisma.mF_OP_EquipmentDailyLog.count({ where }),
    prisma.mF_OP_EquipmentDailyLog.findMany({
      where,
      take: SHEET_SCAN_CAP,
      select: {
        unitCode: true,
        totalUtilization: true,
        netRunningHours: true,
        totalMileage: true,
        workingHours: true,
        idleHours: true,
        breakdownHours: true,
        fuelLiters: true,
        activities: { select: { utilization: true } },
        assignment: {
          select: {
            equipment: {
              select: {
                meterUnitCode: true,
                costRate: true,
                corporateEquipment: { select: { unit: true, costRate: true } },
              },
            },
          },
        },
      },
    }),
    prisma.mF_OP_EquipmentDailyLog.findMany({
      where,
      take: limit,
      orderBy: { updatedAt: 'desc' },
      select: {
        unitCode: true,
        totalUtilization: true,
        initialMeter: true,
        finalMeter: true,
        netRunningHours: true,
        totalMileage: true,
        workingHours: true,
        idleHours: true,
        breakdownHours: true,
        fuelLiters: true,
        status: true,
        remarks: true,
        activities: { select: { utilization: true } },
        assignment: {
          select: {
            dailySheet: {
              select: {
                date: true,
                project: { select: { projectCode: true, projectName: true } },
              },
            },
            equipment: {
              select: {
                costRate: true,
                corporateEquipment: {
                  select: { standardEquipmentNumber: true, equipmentName: true, vehicleNo: true, costRate: true },
                },
              },
            },
            operator: {
              select: { corporateEmployee: { select: { employeeCode: true, fullName: true } } },
            },
          },
        },
      },
    }),
  ]);

  type UnitBucket = {
    unitCode: string;
    logCount: number;
    workingHours: number;
    idleHours: number;
    breakdownHours: number;
    netRunningHours: number;
    totalMileage: number;
    totalFuelLiters: number;
    totalUtilization: number;
    estimatedCost: number;
  };

  const byUnit = new Map<string, UnitBucket>();
  let totalFuelLiters = 0;
  let totalEstimatedCost = 0;
  let totalWorkingHours = 0;
  let totalIdleHours = 0;
  let totalBreakdownHours = 0;

  for (const l of allMatchedLogs) {
    const unitCode =
      l.unitCode ||
      l.assignment.equipment.meterUnitCode ||
      l.assignment.equipment.corporateEquipment.unit ||
      'Hrs';
    const cost = computeEquipCost(l, l.assignment.equipment);
    const working = toNum(l.workingHours);
    const idle = toNum(l.idleHours);
    const breakdown = toNum(l.breakdownHours);
    const fuel = toNum(l.fuelLiters);

    totalFuelLiters += fuel;
    totalEstimatedCost += cost;
    totalWorkingHours += working;
    totalIdleHours += idle;
    totalBreakdownHours += breakdown;

    const existing = byUnit.get(unitCode) || {
      unitCode,
      logCount: 0,
      workingHours: 0,
      idleHours: 0,
      breakdownHours: 0,
      netRunningHours: 0,
      totalMileage: 0,
      totalFuelLiters: 0,
      totalUtilization: 0,
      estimatedCost: 0,
    };
    existing.logCount += 1;
    existing.workingHours += working;
    existing.idleHours += idle;
    existing.breakdownHours += breakdown;
    existing.netRunningHours += toNum(l.netRunningHours);
    existing.totalMileage += toNum(l.totalMileage);
    existing.totalFuelLiters += fuel;
    existing.totalUtilization += toNum(l.totalUtilization);
    existing.estimatedCost += cost;
    byUnit.set(unitCode, existing);
  }

  return {
    statusFilterApplied: statusInfo.label,
    totalLogsMatched: totalCount,
    aggregationTruncated: totalCount > SHEET_SCAN_CAP,
    totalsSummary: {
      totalLogs: totalCount,
      workingHours: round2(totalWorkingHours),
      idleHours: round2(totalIdleHours),
      breakdownHours: round2(totalBreakdownHours),
      totalFuelLiters: round2(totalFuelLiters),
      estimatedEquipmentCost: round2(totalEstimatedCost),
    },
    totalsByUnit: Array.from(byUnit.values()).map((u) => ({
      unitCode: u.unitCode,
      logCount: u.logCount,
      workingHours: round2(u.workingHours),
      idleHours: round2(u.idleHours),
      breakdownHours: round2(u.breakdownHours),
      netRunningHours: round2(u.netRunningHours),
      totalMileage: round2(u.totalMileage),
      totalFuelLiters: round2(u.totalFuelLiters),
      totalUtilization: round2(u.totalUtilization),
      estimatedCost: round2(u.estimatedCost),
    })),
    sampleLogsTruncated: totalCount > logs.length,
    logs: logs.map((l) => ({
      date: formatDateOnly(l.assignment.dailySheet.date),
      projectCode: l.assignment.dailySheet.project.projectCode,
      equipmentNumber: l.assignment.equipment.corporateEquipment.standardEquipmentNumber,
      equipmentName: l.assignment.equipment.corporateEquipment.equipmentName,
      vehicleNo: l.assignment.equipment.corporateEquipment.vehicleNo,
      operatorName: l.assignment.operator?.corporateEmployee.fullName ?? null,
      unitCode: l.unitCode,
      totalUtilization: toNum(l.totalUtilization),
      workingHours: toNum(l.workingHours),
      idleHours: toNum(l.idleHours),
      breakdownHours: toNum(l.breakdownHours),
      netRunningHours: toNum(l.netRunningHours),
      totalMileage: toNum(l.totalMileage),
      fuelLiters: toNum(l.fuelLiters),
      estimatedCost: computeEquipCost(l, l.assignment.equipment),
      status: l.status,
    })),
  };
}

async function queryActivityWorkSummary(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const activitySearch = typeof args.activitySearch === 'string' ? args.activitySearch.trim() : '';
  const statusInfo = resolveStatusFilter(args.status);
  const limit = clampLimit(args.limit, 25);

  const laborWhere: Prisma.MF_OP_LaborActivitySplitWhereInput = {};
  if (projectId || dateRange || statusInfo.filter) {
    laborWhere.timeEntry = {
      ...(projectId ? { projectId } : {}),
      ...(dateRange ? { date: dateRange } : {}),
      ...(statusInfo.filter ? { status: statusInfo.filter } : {}),
    };
  }
  if (activitySearch) {
    laborWhere.activityCode = {
      OR: [
        { code: { contains: activitySearch, mode: 'insensitive' } },
        { description: { contains: activitySearch, mode: 'insensitive' } },
      ],
    };
  }

  const equipWhere: Prisma.MF_OP_EquipmentDailyLogActivityWhereInput = {};
  if (projectId || dateRange || statusInfo.filter) {
    equipWhere.dailyLog = {
      ...(statusInfo.filter ? { status: statusInfo.filter } : {}),
      assignment: {
        dailySheet: {
          ...(projectId ? { projectId } : {}),
          ...(dateRange ? { date: dateRange } : {}),
          ...(statusInfo.filter ? { status: statusInfo.filter } : {}),
        },
      },
    };
  }
  if (activitySearch) {
    equipWhere.activityCode = {
      OR: [
        { code: { contains: activitySearch, mode: 'insensitive' } },
        { description: { contains: activitySearch, mode: 'insensitive' } },
      ],
    };
  }

  const [laborTotals, equipTotals, laborGroupedAll, equipGroupedAll, bpDeductionGrouped] = await Promise.all([
    prisma.mF_OP_LaborActivitySplit.aggregate({
      where: laborWhere,
      _sum: { hours: true },
      _count: { id: true },
    }),
    prisma.mF_OP_EquipmentDailyLogActivity.aggregate({
      where: equipWhere,
      _sum: { hours: true, utilization: true },
      _count: { id: true },
    }),
    prisma.mF_OP_LaborActivitySplit.groupBy({
      by: ['activityCodeId'],
      where: laborWhere,
      _sum: { hours: true },
      _count: { id: true },
      orderBy: { _sum: { hours: 'desc' } },
    }),
    prisma.mF_OP_EquipmentDailyLogActivity.groupBy({
      by: ['activityCodeId'],
      where: equipWhere,
      _sum: { hours: true, utilization: true },
      _count: { id: true },
      orderBy: { _sum: { hours: 'desc' } },
    }),
    prisma.mF_OP_LaborActivitySplit.groupBy({
      by: ['chargedBusinessPartnerId'],
      where: { ...laborWhere, chargedBusinessPartnerId: { not: null } },
      _sum: { hours: true },
      _count: { id: true },
    }),
  ]);

  const laborGrouped = laborGroupedAll.slice(0, limit);
  const equipGrouped = equipGroupedAll.slice(0, limit);

  const activityIds = Array.from(
    new Set([
      ...laborGrouped.map((g) => g.activityCodeId),
      ...equipGrouped.map((g) => g.activityCodeId),
    ])
  );

  const bpIds = bpDeductionGrouped
    .map((b) => b.chargedBusinessPartnerId)
    .filter((id): id is string => Boolean(id));

  const [activities, bps] = await Promise.all([
    activityIds.length > 0
      ? prisma.mF_P_ActivityCode.findMany({
          where: { id: { in: activityIds } },
          select: {
            id: true,
            code: true,
            description: true,
            unit: true,
            project: { select: { projectCode: true } },
          },
        })
      : Promise.resolve([]),
    bpIds.length > 0
      ? prisma.mF_G_BusinessPartner.findMany({
          where: { id: { in: bpIds } },
          select: { id: true, code: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  const actMap = new Map(activities.map((a) => [a.id, a]));
  const bpMap = new Map(bps.map((b) => [b.id, b]));

  return {
    statusFilterApplied: statusInfo.label,
    grandTotals: {
      laborSplitEntries: laborTotals._count.id,
      totalLaborActivityHours: toNum(laborTotals._sum.hours),
      distinctLaborActivities: laborGroupedAll.length,
      laborTruncated: laborGroupedAll.length > laborGrouped.length,
      equipmentActivityEntries: equipTotals._count.id,
      totalEquipmentActivityHours: toNum(equipTotals._sum.hours),
      distinctEquipmentActivities: equipGroupedAll.length,
      equipmentTruncated: equipGroupedAll.length > equipGrouped.length,
    },
    laborByActivity: laborGrouped.map((g) => {
      const act = actMap.get(g.activityCodeId);
      return {
        projectCode: act?.project.projectCode,
        code: act?.code,
        description: act?.description,
        unit: act?.unit,
        entries: g._count.id,
        totalHours: toNum(g._sum.hours),
      };
    }),
    equipmentByActivity: equipGrouped.map((g) => {
      const act = actMap.get(g.activityCodeId);
      return {
        projectCode: act?.project.projectCode,
        code: act?.code,
        description: act?.description,
        unit: act?.unit,
        entries: g._count.id,
        totalHours: toNum(g._sum.hours),
        totalUtilization: toNum(g._sum.utilization),
      };
    }),
    subcontractorBackChargeHours: bpDeductionGrouped.map((b) => {
      const bp = b.chargedBusinessPartnerId ? bpMap.get(b.chargedBusinessPartnerId) : undefined;
      return {
        businessPartnerCode: bp?.code || null,
        businessPartnerName: bp?.name || 'Unknown Partner',
        entries: b._count.id,
        totalChargedHours: toNum(b._sum.hours),
      };
    }),
  };
}

async function queryBusinessPartnersAndRates(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const search = typeof args.search === 'string' ? args.search.trim() : '';
  const limit = clampLimit(args.limit, 25);

  const partnerWhere: Prisma.MF_G_BusinessPartnerWhereInput = {};
  if (search) {
    partnerWhere.OR = [
      { code: { contains: search, mode: 'insensitive' } },
      { name: { contains: search, mode: 'insensitive' } },
      { type: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [partners, dayTypes, tradeRates, internalRates] = await Promise.all([
    prisma.mF_G_BusinessPartner.findMany({
      where: partnerWhere,
      take: limit,
      orderBy: { name: 'asc' },
      select: {
        code: true,
        name: true,
        type: true,
        contactPerson: true,
        phone: true,
        email: true,
        rating: true,
        status: true,
      },
    }),
    prisma.mF_G_DayType.findMany({
      select: { code: true, name: true, rateMultiplier: true },
      orderBy: { code: 'asc' },
    }),
    projectId
      ? prisma.mF_P_TradeRate.findUnique({ where: { projectId } })
      : prisma.mF_P_TradeRate.findMany({
          take: 20,
          include: { project: { select: { projectCode: true, projectName: true } } },
        }),
    projectId
      ? prisma.mF_P_InternalTradeRate.findMany({
          where: { projectId },
          include: { tradeGroup: { select: { code: true, name: true, skillLevel: true } } },
        })
      : Promise.resolve([]),
  ]);

  return {
    businessPartners: partners,
    dayTypes: dayTypes.map((d) => ({ ...d, rateMultiplier: toNum(d.rateMultiplier) })),
    tradeRates,
    internalTradeRates: internalRates.map((r) => ({
      tradeGroupCode: r.tradeGroup.code,
      tradeGroupName: r.tradeGroup.name,
      skillLevel: r.tradeGroup.skillLevel,
      dailyRate: toNum(r.dailyRate),
    })),
  };
}

async function queryTransfers(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const status = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
  const limit = clampLimit(args.limit, 25);

  const empWhere: Prisma.MF_G_EmployeeTransferWhereInput = {};
  const eqWhere: Prisma.MF_G_EquipmentTransferWhereInput = {};
  if (status) {
    empWhere.status = status;
    eqWhere.status = status;
  }
  if (projectId) {
    empWhere.OR = [{ fromProjectId: projectId }, { toProjectId: projectId }];
    eqWhere.OR = [{ fromProjectId: projectId }, { toProjectId: projectId }];
  }

  const [employeeTransfers, equipmentTransfers] = await Promise.all([
    prisma.mF_G_EmployeeTransfer.findMany({
      where: empWhere,
      take: limit,
      orderBy: { startDate: 'desc' },
      select: {
        startDate: true,
        endDate: true,
        status: true,
        remarks: true,
        corporateEmployee: { select: { employeeCode: true, fullName: true } },
        fromProject: { select: { projectCode: true, projectName: true } },
        toProject: { select: { projectCode: true, projectName: true } },
      },
    }),
    prisma.mF_G_EquipmentTransfer.findMany({
      where: eqWhere,
      take: limit,
      orderBy: { startDate: 'desc' },
      select: {
        startDate: true,
        endDate: true,
        status: true,
        remarks: true,
        corporateEquipment: { select: { standardEquipmentNumber: true, equipmentName: true } },
        fromProject: { select: { projectCode: true, projectName: true } },
        toProject: { select: { projectCode: true, projectName: true } },
      },
    }),
  ]);

  return {
    employeeTransfers: employeeTransfers.map((t) => ({
      ...t,
      startDate: formatDateOnly(t.startDate),
      endDate: formatDateOnly(t.endDate),
    })),
    equipmentTransfers: equipmentTransfers.map((t) => ({
      ...t,
      startDate: formatDateOnly(t.startDate),
      endDate: formatDateOnly(t.endDate),
    })),
  };
}

async function queryCalendarDays(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const limit = clampLimit(args.limit, 31);

  if (!projectId) {
    return { error: 'Please specify a projectCode to query calendar days.' };
  }

  const days = await prisma.mF_P_CalendarDay.findMany({
    where: {
      projectId,
      ...(dateRange ? { date: dateRange } : {}),
    },
    take: limit,
    orderBy: { date: 'desc' },
    select: {
      date: true,
      remarks: true,
      dayType: { select: { code: true, name: true, rateMultiplier: true } },
    },
  });

  return {
    calendarDays: days.map((d) => ({
      date: formatDateOnly(d.date),
      dayTypeCode: d.dayType.code,
      dayTypeName: d.dayType.name,
      rateMultiplier: toNum(d.dayType.rateMultiplier),
      remarks: d.remarks,
    })),
  };
}

async function querySupervisorActivitySummary(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const supervisorSearch =
    typeof args.supervisorSearch === 'string' ? args.supervisorSearch.trim() : '';
  const statusInfo = resolveStatusFilter(args.status);
  const limit = clampLimit(args.limit, 50, 100);

  const sheetWhere: Prisma.MF_OP_DailySheetWhereInput = {};
  if (projectId) sheetWhere.projectId = projectId;
  if (dateRange) sheetWhere.date = dateRange;
  if (statusInfo.filter) sheetWhere.status = statusInfo.filter;
  if (supervisorSearch) {
    sheetWhere.supervisor = {
      OR: [
        { fullName: { contains: supervisorSearch, mode: 'insensitive' } },
        { username: { contains: supervisorSearch, mode: 'insensitive' } },
      ],
    };
  }

  const orphanEntryWhere: Prisma.MF_OP_TimeEntryWhereInput = {
    dailySheetId: null,
    recordedById: { not: null },
  };
  if (projectId) orphanEntryWhere.projectId = projectId;
  if (dateRange) orphanEntryWhere.date = dateRange;
  if (statusInfo.filter) orphanEntryWhere.status = statusInfo.filter;
  if (supervisorSearch) {
    orphanEntryWhere.recordedBy = {
      OR: [
        { fullName: { contains: supervisorSearch, mode: 'insensitive' } },
        { username: { contains: supervisorSearch, mode: 'insensitive' } },
      ],
    };
  }

  const [totalSheetsMatched, sheets, totalOrphansMatched, orphanEntries] = await Promise.all([
    prisma.mF_OP_DailySheet.count({ where: sheetWhere }),
    prisma.mF_OP_DailySheet.findMany({
      where: sheetWhere,
      orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }],
      take: SHEET_SCAN_CAP,
      select: {
        id: true,
        projectId: true,
        date: true,
        siteCode: true,
        status: true,
        isLocked: true,
        project: { select: { projectCode: true, projectName: true } },
        supervisor: { select: { id: true, username: true, fullName: true } },
        _count: { select: { assignments: true, equipmentAssignments: true } },
        timeEntries: {
          where: statusInfo.filter ? { status: statusInfo.filter } : undefined,
          select: {
            shiftHours: true,
            overtimeHours: true,
            additionalHours: true,
            appliedDailyRate: true,
            effectiveDayType: { select: { code: true, rateMultiplier: true } },
            employee: {
              select: {
                dailyRate: true,
                tradeGroupId: true,
                tradeGroup: { select: { employeeType: true, skillLevel: true } },
                corporateEmployee: {
                  select: { tradeGroup: { select: { employeeType: true, skillLevel: true } } },
                },
              },
            },
            activitySplits: {
              select: {
                hours: true,
                activityCode: { select: { code: true, description: true, unit: true } },
              },
            },
          },
        },
        equipmentAssignments: {
          select: {
            equipment: {
              select: {
                costRate: true,
                corporateEquipment: { select: { costRate: true } },
              },
            },
            dailyLog: {
              select: {
                status: true,
                workingHours: true,
                idleHours: true,
                breakdownHours: true,
                fuelLiters: true,
                netRunningHours: true,
                totalUtilization: true,
                activities: {
                  select: {
                    hours: true,
                    utilization: true,
                    activityCode: { select: { code: true, description: true, unit: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.mF_OP_TimeEntry.count({ where: orphanEntryWhere }),
    prisma.mF_OP_TimeEntry.findMany({
      where: orphanEntryWhere,
      take: SHEET_SCAN_CAP,
      select: {
        projectId: true,
        shiftHours: true,
        overtimeHours: true,
        additionalHours: true,
        appliedDailyRate: true,
        effectiveDayType: { select: { code: true, rateMultiplier: true } },
        employee: {
          select: {
            dailyRate: true,
            tradeGroupId: true,
            tradeGroup: { select: { employeeType: true, skillLevel: true } },
            corporateEmployee: {
              select: { tradeGroup: { select: { employeeType: true, skillLevel: true } } },
            },
          },
        },
        project: { select: { projectCode: true, projectName: true } },
        recordedBy: { select: { id: true, username: true, fullName: true } },
        activitySplits: {
          select: {
            hours: true,
            activityCode: { select: { code: true, description: true, unit: true } },
          },
        },
      },
    }),
  ]);

  const rateLookups = await loadProjectRateLookups([
    ...sheets.map((s) => s.projectId),
    ...orphanEntries.map((o) => o.projectId),
  ]);

  type ActivityBucket = {
    code: string;
    description: string | null;
    unit: string | null;
    hours: number;
    utilization: number;
    count: number;
  };

  type SupervisorBucket = {
    supervisorId: string;
    supervisorName: string;
    supervisorUsername: string;
    projectCode: string;
    projectName: string;
    currency: string;
    dailySheetsCount: number;
    statuses: Record<string, number>;
    laborAssignedCount: number;
    equipmentAssignedCount: number;
    timeEntriesCount: number;
    totalWorkedHours: number;
    totalRegularHours: number;
    totalOvertimeHours: number;
    totalAdditionalHours: number;
    totalRegularCost: number;
    totalOtCost: number;
    equipmentWorkingHours: number;
    equipmentIdleHours: number;
    equipmentBreakdownHours: number;
    equipmentFuelLiters: number;
    equipmentEstimatedCost: number;
    laborActivities: Map<string, ActivityBucket>;
    equipmentActivities: Map<string, ActivityBucket>;
  };

  const supMap = new Map<string, SupervisorBucket>();

  const getOrCreateSup = (
    supId: string,
    fullName: string,
    username: string,
    projectIdVal: string,
    projectCode: string,
    projectName: string
  ): SupervisorBucket => {
    const key = `${supId}::${projectCode}`;
    let bucket = supMap.get(key);
    if (!bucket) {
      bucket = {
        supervisorId: supId,
        supervisorName: fullName,
        supervisorUsername: username,
        projectCode,
        projectName,
        currency: rateLookups.get(projectIdVal)?.currency || 'LKR',
        dailySheetsCount: 0,
        statuses: {},
        laborAssignedCount: 0,
        equipmentAssignedCount: 0,
        timeEntriesCount: 0,
        totalWorkedHours: 0,
        totalRegularHours: 0,
        totalOvertimeHours: 0,
        totalAdditionalHours: 0,
        totalRegularCost: 0,
        totalOtCost: 0,
        equipmentWorkingHours: 0,
        equipmentIdleHours: 0,
        equipmentBreakdownHours: 0,
        equipmentFuelLiters: 0,
        equipmentEstimatedCost: 0,
        laborActivities: new Map(),
        equipmentActivities: new Map(),
      };
      supMap.set(key, bucket);
    }
    return bucket;
  };

  const accumulateTimeEntry = (
    bucket: SupervisorBucket,
    projectIdVal: string,
    te: {
      shiftHours: unknown;
      overtimeHours: unknown;
      additionalHours: unknown;
      appliedDailyRate: unknown;
      effectiveDayType: { code: string; rateMultiplier: unknown };
      employee: {
        dailyRate: unknown;
        tradeGroupId: string | null;
        tradeGroup?: { employeeType?: string | null; skillLevel?: string | null } | null;
        corporateEmployee?: { tradeGroup?: { employeeType?: string | null; skillLevel?: string | null } | null } | null;
      };
      activitySplits: Array<{
        hours: unknown;
        activityCode: { code: string; description: string | null; unit: string | null };
      }>;
    }
  ) => {
    const splitHrs = splitWorkedRegularAndOt(te.shiftHours, te.overtimeHours, te.effectiveDayType.code);
    const dailyRate = resolveEffectiveDailyRateForEntry(projectIdVal, te.appliedDailyRate, te.employee, rateLookups);
    const hourlyRate = dailyRate / 8;
    const mult = Number(te.effectiveDayType.rateMultiplier ?? 1);

    bucket.timeEntriesCount += 1;
    bucket.totalWorkedHours += splitHrs.totalWorkedHours;
    bucket.totalRegularHours += splitHrs.regularHours;
    bucket.totalOvertimeHours += splitHrs.overtimeHours;
    bucket.totalAdditionalHours += toNum(te.additionalHours);
    bucket.totalRegularCost += splitHrs.regularHours * hourlyRate;
    bucket.totalOtCost += splitHrs.overtimeHours * hourlyRate * mult;

    for (const split of te.activitySplits) {
      const code = split.activityCode.code;
      const existing = bucket.laborActivities.get(code) || {
        code,
        description: split.activityCode.description,
        unit: split.activityCode.unit,
        hours: 0,
        utilization: 0,
        count: 0,
      };
      existing.hours += toNum(split.hours);
      existing.count += 1;
      bucket.laborActivities.set(code, existing);
    }
  };

  for (const sheet of sheets) {
    const bucket = getOrCreateSup(
      sheet.supervisor.id,
      sheet.supervisor.fullName,
      sheet.supervisor.username,
      sheet.projectId,
      sheet.project.projectCode,
      sheet.project.projectName
    );
    bucket.dailySheetsCount += 1;
    bucket.statuses[sheet.status] = (bucket.statuses[sheet.status] || 0) + 1;
    bucket.laborAssignedCount += sheet._count.assignments;
    bucket.equipmentAssignedCount += sheet._count.equipmentAssignments;

    for (const te of sheet.timeEntries) {
      accumulateTimeEntry(bucket, sheet.projectId, te);
    }

    for (const eqAssign of sheet.equipmentAssignments) {
      const log = eqAssign.dailyLog;
      if (!log) continue;
      if (typeof statusInfo.filter === 'string' && log.status !== statusInfo.filter) continue;
      if (
        statusInfo.filter &&
        typeof statusInfo.filter === 'object' &&
        !statusInfo.filter.in.includes(log.status)
      ) {
        continue;
      }

      bucket.equipmentWorkingHours += toNum(log.workingHours);
      bucket.equipmentIdleHours += toNum(log.idleHours);
      bucket.equipmentBreakdownHours += toNum(log.breakdownHours);
      bucket.equipmentFuelLiters += toNum(log.fuelLiters);
      bucket.equipmentEstimatedCost += computeEquipCost(log, eqAssign.equipment);

      for (const act of log.activities) {
        const code = act.activityCode.code;
        const existing = bucket.equipmentActivities.get(code) || {
          code,
          description: act.activityCode.description,
          unit: act.activityCode.unit,
          hours: 0,
          utilization: 0,
          count: 0,
        };
        existing.hours += toNum(act.hours);
        existing.utilization += toNum(act.utilization);
        existing.count += 1;
        bucket.equipmentActivities.set(code, existing);
      }
    }
  }

  for (const te of orphanEntries) {
    if (!te.recordedBy) continue;
    const bucket = getOrCreateSup(
      te.recordedBy.id,
      te.recordedBy.fullName,
      te.recordedBy.username,
      te.projectId,
      te.project.projectCode,
      te.project.projectName
    );
    accumulateTimeEntry(bucket, te.projectId, te);
  }

  const allSupervisors = Array.from(supMap.values()).sort(
    (a, b) => b.totalWorkedHours - a.totalWorkedHours
  );

  const grandTotals = allSupervisors.reduce(
    (acc, b) => {
      acc.dailySheetsCount += b.dailySheetsCount;
      acc.timeEntriesCount += b.timeEntriesCount;
      acc.totalWorkedHours += b.totalWorkedHours;
      acc.totalRegularHours += b.totalRegularHours;
      acc.totalOvertimeHours += b.totalOvertimeHours;
      acc.totalAdditionalHours += b.totalAdditionalHours;
      acc.totalLaborCost += b.totalRegularCost + b.totalOtCost;
      acc.equipmentWorkingHours += b.equipmentWorkingHours;
      acc.equipmentFuelLiters += b.equipmentFuelLiters;
      acc.equipmentEstimatedCost += b.equipmentEstimatedCost;
      return acc;
    },
    {
      dailySheetsCount: 0,
      timeEntriesCount: 0,
      totalWorkedHours: 0,
      totalRegularHours: 0,
      totalOvertimeHours: 0,
      totalAdditionalHours: 0,
      totalLaborCost: 0,
      equipmentWorkingHours: 0,
      equipmentFuelLiters: 0,
      equipmentEstimatedCost: 0,
    }
  );

  const supervisors = allSupervisors.slice(0, limit).map((b) => ({
    supervisorName: b.supervisorName,
    supervisorUsername: b.supervisorUsername,
    projectCode: b.projectCode,
    projectName: b.projectName,
    currency: b.currency,
    dailySheetsCount: b.dailySheetsCount,
    sheetStatuses: b.statuses,
    laborAssignedCount: b.laborAssignedCount,
    equipmentAssignedCount: b.equipmentAssignedCount,
    timeEntriesCount: b.timeEntriesCount,
    totalWorkedHours: round2(b.totalWorkedHours),
    totalRegularHours: round2(b.totalRegularHours),
    totalOvertimeHours: round2(b.totalOvertimeHours),
    totalAdditionalHours: round2(b.totalAdditionalHours),
    totalRegularCost: round2(b.totalRegularCost),
    totalOtCost: round2(b.totalOtCost),
    totalLaborCost: round2(b.totalRegularCost + b.totalOtCost),
    equipmentWorkingHours: round2(b.equipmentWorkingHours),
    equipmentIdleHours: round2(b.equipmentIdleHours),
    equipmentBreakdownHours: round2(b.equipmentBreakdownHours),
    equipmentFuelLiters: round2(b.equipmentFuelLiters),
    equipmentEstimatedCost: round2(b.equipmentEstimatedCost),
    laborActivities: Array.from(b.laborActivities.values())
      .sort((a, c) => c.hours - a.hours)
      .slice(0, 15)
      .map((a) => ({
        code: a.code,
        description: a.description,
        unit: a.unit,
        totalHours: round2(a.hours),
        entryCount: a.count,
      })),
    equipmentActivities: Array.from(b.equipmentActivities.values())
      .sort((a, c) => c.hours - a.hours)
      .slice(0, 15)
      .map((a) => ({
        code: a.code,
        description: a.description,
        unit: a.unit,
        totalHours: round2(a.hours),
        totalUtilization: round2(a.utilization),
        logCount: a.count,
      })),
  }));

  return {
    statusFilterApplied: statusInfo.label,
    totalSheetsMatched,
    sheetsTruncated: totalSheetsMatched > SHEET_SCAN_CAP || totalOrphansMatched > SHEET_SCAN_CAP,
    totalSupervisorsMatched: allSupervisors.length,
    supervisorsReturned: supervisors.length,
    supervisorsTruncated: allSupervisors.length > supervisors.length,
    grandTotals: {
      dailySheetsCount: grandTotals.dailySheetsCount,
      timeEntriesCount: grandTotals.timeEntriesCount,
      totalWorkedHours: round2(grandTotals.totalWorkedHours),
      totalRegularHours: round2(grandTotals.totalRegularHours),
      totalOvertimeHours: round2(grandTotals.totalOvertimeHours),
      totalAdditionalHours: round2(grandTotals.totalAdditionalHours),
      totalLaborCost: round2(grandTotals.totalLaborCost),
      equipmentWorkingHours: round2(grandTotals.equipmentWorkingHours),
      equipmentFuelLiters: round2(grandTotals.equipmentFuelLiters),
      equipmentEstimatedCost: round2(grandTotals.equipmentEstimatedCost),
    },
    supervisors,
  };
}

async function runReadOnlySql(context: AiAgentContext, args: Record<string, unknown>) {
  if (context.role !== 'super_admin') {
    throw new Error('Arbitrary SQL queries are restricted to Super Admin.');
  }

  const rawSql = String(args.sql ?? '');
  const cleanSql = validateReadOnlySql(rawSql);

  const rows = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '5000'");
    return tx.$queryRawUnsafe<Record<string, unknown>[]>(cleanSql);
  });

  const serialized = Array.isArray(rows) ? rows.map(serializeSqlValue) : [];
  const truncated = serialized.length > SQL_ROW_LIMIT;
  return {
    rowCount: serialized.length,
    truncated,
    rows: truncated ? serialized.slice(0, SQL_ROW_LIMIT) : serialized,
  };
}

// ── Gemini Function Declarations ─────────────────────────────────────────────

const BASE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_project_overview',
    description:
      'Get high-level overview and record counts for the active project, or all projects when Super Admin.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        projectCode: {
          type: Type.STRING,
          description: 'Optional project code or subdomain (Super Admin only).',
        },
      },
    },
  },
  {
    name: 'query_employees',
    description:
      'Search and count employees (labor & operators), filter by employeeType (INTERNAL, SUPPLY, FOREIGN), skillLevel (SKILLED, UNSKILLED), isOperator, or status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        search: { type: Type.STRING, description: 'Search by name, employee code, NIC, or EPF.' },
        employeeType: { type: Type.STRING, description: 'INTERNAL, SUPPLY, or FOREIGN.' },
        skillLevel: { type: Type.STRING, description: 'SKILLED or UNSKILLED.' },
        isOperator: { type: Type.BOOLEAN, description: 'Filter operators only (true) or non-operators (false).' },
        status: { type: Type.STRING, description: 'e.g. active or inactive.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max rows to return (up to 50).' },
      },
    },
  },
  {
    name: 'query_equipment',
    description:
      'Search and count equipment/machinery by number, name, vehicle number, condition (DRY/WET), or status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        search: { type: Type.STRING, description: 'Search equipment number, name, or vehicle number.' },
        condition: { type: Type.STRING, description: 'DRY or WET.' },
        status: { type: Type.STRING, description: 'active or inactive.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max rows to return (up to 50).' },
      },
    },
  },
  {
    name: 'query_time_entries_and_hours',
    description:
      'Analyze labor & operator time entries: total worked hours, regular hours, overtime (OT) hours, additional hours, estimated labor cost, day types, and approval status. Defaults to approved + submitted (use status="all" or "draft" to include drafts).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date in YYYY-MM-DD format.' },
        dateTo: { type: Type.STRING, description: 'End date in YYYY-MM-DD format.' },
        employeeSearch: { type: Type.STRING, description: 'Filter by employee name or code.' },
        status: { type: Type.STRING, description: 'Optional: approved, submitted, draft, rejected, or all (defaults to approved+submitted).' },
        dayTypeCode: { type: Type.STRING, description: 'NORMAL, POYA, SUNDAY, or SPECIAL.' },
        isOperator: { type: Type.BOOLEAN, description: 'Filter operator entries vs general labor.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max sample rows to return (up to 50).' },
      },
    },
  },
  {
    name: 'query_daily_sheets_and_approvals',
    description:
      'Check daily sheets, supervisor submissions, lock status, approval status, and assignment counts.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD.' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        status: { type: Type.STRING, description: 'draft, submitted, approved, etc.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max rows (up to 50).' },
      },
    },
  },
  {
    name: 'query_equipment_logs',
    description:
      'Analyze daily equipment running logs grouped by unitCode (Hrs, Days, km): working hours, idle hours, breakdown hours, fuel liters, mileage, utilization, and estimated equipment cost. Defaults to approved + submitted.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD.' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        equipmentSearch: { type: Type.STRING, description: 'Filter by equipment number, name, or vehicle no.' },
        status: { type: Type.STRING, description: 'Optional log/sheet status: approved, submitted, draft, rejected, or all.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max rows (up to 50).' },
      },
    },
  },
  {
    name: 'query_activity_work_summary',
    description:
      'Aggregate labor hours, subcontractor back-charge hours, and equipment utilization grouped by Activity Code over a date range. Defaults to approved + submitted.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD.' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        activitySearch: { type: Type.STRING, description: 'Filter by activity code or description.' },
        status: { type: Type.STRING, description: 'Optional: approved, submitted, draft, rejected, or all.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max activity rows (up to 50).' },
      },
    },
  },
  {
    name: 'query_business_partners_and_rates',
    description:
      'List subcontractors/business partners, day type rate multipliers, and project trade rates (price model).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        search: { type: Type.STRING, description: 'Filter business partners by code, name, or type.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max partners (up to 50).' },
      },
    },
  },
  {
    name: 'query_transfers',
    description: 'List inter-project employee and equipment transfers.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        status: { type: Type.STRING, description: 'active, transferred, or released.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max rows per transfer type (up to 50).' },
      },
    },
  },
  {
    name: 'query_calendar_days',
    description: 'Check project calendar day types (NORMAL, POYA, SUNDAY, SPECIAL) for a date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD.' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        projectCode: { type: Type.STRING, description: 'Project code (required if Super Admin).' },
        limit: { type: Type.INTEGER, description: 'Max calendar rows (up to 50).' },
      },
    },
  },
  {
    name: 'query_supervisor_activity_summary',
    description:
      'Summarize work, hours, costs, and activity quantities recorded by each supervisor: daily sheets, totalWorkedHours, totalRegularHours, totalOvertimeHours, totalLaborCost, equipment working/fuel/cost, and per-supervisor activity code breakdowns. Defaults to approved + submitted (use status="all" or "draft" to include drafts).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD (use today for today\'s supervisor work).' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        supervisorSearch: { type: Type.STRING, description: 'Filter by supervisor full name or username.' },
        status: { type: Type.STRING, description: 'Optional: approved, submitted, draft, rejected, or all.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max supervisors to return (up to 100).' },
      },
    },
  },
];

const SUPER_ADMIN_SQL_TOOL: FunctionDeclaration = {
  name: 'run_readonly_sql',
  description:
    'SUPER ADMIN ONLY: Execute a strictly read-only PostgreSQL SELECT/WITH query for complex joins or custom aggregations not covered by other tools. Use exact quoted table names from schema (e.g. "MF_PROJECT", "MF_L_TIME_ENTRY", "MF_L_EMPLOYEE", "MF_G_EMPLOYEE", "MF_L_EQUIPMENT", "MF_G_EQUIPMENT", "MF_L_DAILY_SHEET", "MF_L_EQUIPMENT_DAILY_LOG", "MF_L_LABOR_ACTIVITY_SPLIT", "MF_L_ACTIVITY_CODE", "MF_G_BUSINESS_PARTNER", "MF_G_TRADE_GROUP", "MF_G_DAY_TYPE"). Never query password_hash or MF_G_SUPER_ADMIN.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      sql: {
        type: Type.STRING,
        description: 'A single PostgreSQL SELECT or WITH query.',
      },
    },
    required: ['sql'],
  },
};

export function getToolsForRole(role: string): FunctionDeclaration[] {
  return role === 'super_admin'
    ? [...BASE_TOOL_DECLARATIONS, SUPER_ADMIN_SQL_TOOL]
    : BASE_TOOL_DECLARATIONS;
}

export async function executeAiTool(
  name: string,
  args: Record<string, unknown>,
  context: AiAgentContext
): Promise<unknown> {
  switch (name) {
    case 'get_project_overview':
      return getProjectOverview(context, args);
    case 'query_employees':
      return queryEmployees(context, args);
    case 'query_equipment':
      return queryEquipment(context, args);
    case 'query_time_entries_and_hours':
      return queryTimeEntriesAndHours(context, args);
    case 'query_daily_sheets_and_approvals':
      return queryDailySheetsAndApprovals(context, args);
    case 'query_equipment_logs':
      return queryEquipmentLogs(context, args);
    case 'query_activity_work_summary':
      return queryActivityWorkSummary(context, args);
    case 'query_business_partners_and_rates':
      return queryBusinessPartnersAndRates(context, args);
    case 'query_transfers':
      return queryTransfers(context, args);
    case 'query_calendar_days':
      return queryCalendarDays(context, args);
    case 'query_supervisor_activity_summary':
      return querySupervisorActivitySummary(context, args);
    case 'run_readonly_sql':
      return runReadOnlySql(context, args);
    default:
      return { error: `Unknown tool: ${name}` };
  }
}
