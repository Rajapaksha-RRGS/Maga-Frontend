import { FunctionDeclaration, Type } from '@google/genai';
import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';

export interface AiAgentContext {
  userId: string;
  role: string; // 'super_admin' | 'admin'
  projectId?: string; // undefined only when super_admin is querying globally
  projectName?: string;
}

const MAX_LIMIT = 50;
const SQL_ROW_LIMIT = 100;

function clampLimit(val: unknown, fallback = 25): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

function toNum(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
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
        costRate: toNum(r.costRate ?? r.corporateEquipment.dailyRate),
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
  const status = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
  const employeeSearch = typeof args.employeeSearch === 'string' ? args.employeeSearch.trim() : '';
  const dayTypeCode = typeof args.dayTypeCode === 'string' ? args.dayTypeCode.trim().toUpperCase() : undefined;
  const isOperator = typeof args.isOperator === 'boolean' ? args.isOperator : undefined;
  const limit = clampLimit(args.limit, 25);

  const where: Prisma.MF_OP_TimeEntryWhereInput = {};
  if (projectId) where.projectId = projectId;
  if (dateRange) where.date = dateRange;
  if (status) where.status = status;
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

  const [aggregates, statusBreakdown, rows] = await Promise.all([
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
      take: limit,
      orderBy: [{ date: 'desc' }, { overtimeHours: 'desc' }],
      select: {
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
            corporateEmployee: { select: { employeeCode: true, fullName: true } },
            tradeGroup: { select: { code: true, name: true, employeeType: true } },
          },
        },
        appliedBusinessPartner: { select: { code: true, name: true } },
      },
    }),
  ]);

  return {
    totals: {
      totalEntries: aggregates._count.id,
      totalShiftHours: toNum(aggregates._sum.shiftHours),
      totalOvertimeHours: toNum(aggregates._sum.overtimeHours),
      totalAdditionalHours: toNum(aggregates._sum.additionalHours),
      totalBreakHours: toNum(aggregates._sum.breakHours),
    },
    statusBreakdown: statusBreakdown.map((s) => ({
      status: s.status,
      entries: s._count.id,
      shiftHours: toNum(s._sum.shiftHours),
      overtimeHours: toNum(s._sum.overtimeHours),
    })),
    entries: rows.map((r) => ({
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
      shiftHours: toNum(r.shiftHours),
      overtimeHours: toNum(r.overtimeHours),
      additionalHours: toNum(r.additionalHours),
      appliedDailyRate: toNum(r.appliedDailyRate ?? r.employee.dailyRate),
      appliedBusinessPartner: r.appliedBusinessPartner?.name || null,
      status: r.status,
    })),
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
  const status = typeof args.status === 'string' ? args.status.toLowerCase() : undefined;
  const limit = clampLimit(args.limit, 25);

  const where: Prisma.MF_OP_EquipmentDailyLogWhereInput = {};
  if (status) where.status = status;

  const assignmentWhere: Prisma.MF_OP_DailyEquipmentAssignmentWhereInput = {};
  if (projectId || dateRange) {
    assignmentWhere.dailySheet = {
      ...(projectId ? { projectId } : {}),
      ...(dateRange ? { date: dateRange } : {}),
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

  const [aggregates, logs] = await Promise.all([
    prisma.mF_OP_EquipmentDailyLog.aggregate({
      where,
      _count: { id: true },
      _sum: {
        workingHours: true,
        idleHours: true,
        breakdownHours: true,
        fuelLiters: true,
        netRunningHours: true,
        totalMileage: true,
        totalUtilization: true,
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
                corporateEquipment: {
                  select: { standardEquipmentNumber: true, equipmentName: true, vehicleNo: true },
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

  return {
    totals: {
      totalLogs: aggregates._count.id,
      workingHours: toNum(aggregates._sum.workingHours),
      idleHours: toNum(aggregates._sum.idleHours),
      breakdownHours: toNum(aggregates._sum.breakdownHours),
      netRunningHours: toNum(aggregates._sum.netRunningHours),
      totalMileage: toNum(aggregates._sum.totalMileage),
      totalFuelLiters: toNum(aggregates._sum.fuelLiters),
      totalUtilization: toNum(aggregates._sum.totalUtilization),
    },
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
      status: l.status,
    })),
  };
}

async function queryActivityWorkSummary(context: AiAgentContext, args: Record<string, unknown>) {
  const projectId = await resolveScopedProjectId(context, args.projectCode as string | undefined);
  const dateRange = parseDateRange(args.dateFrom as string | undefined, args.dateTo as string | undefined);
  const activitySearch = typeof args.activitySearch === 'string' ? args.activitySearch.trim() : '';
  const limit = clampLimit(args.limit, 25);

  const laborWhere: Prisma.MF_OP_LaborActivitySplitWhereInput = {};
  if (projectId || dateRange) {
    laborWhere.timeEntry = {
      ...(projectId ? { projectId } : {}),
      ...(dateRange ? { date: dateRange } : {}),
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
  if (projectId || dateRange) {
    equipWhere.dailyLog = {
      assignment: {
        dailySheet: {
          ...(projectId ? { projectId } : {}),
          ...(dateRange ? { date: dateRange } : {}),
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

  const [laborGrouped, equipGrouped] = await Promise.all([
    prisma.mF_OP_LaborActivitySplit.groupBy({
      by: ['activityCodeId'],
      where: laborWhere,
      _sum: { hours: true },
      _count: { id: true },
      orderBy: { _sum: { hours: 'desc' } },
      take: limit,
    }),
    prisma.mF_OP_EquipmentDailyLogActivity.groupBy({
      by: ['activityCodeId'],
      where: equipWhere,
      _sum: { hours: true, utilization: true },
      _count: { id: true },
      orderBy: { _sum: { hours: 'desc' } },
      take: limit,
    }),
  ]);

  const activityIds = Array.from(
    new Set([
      ...laborGrouped.map((g) => g.activityCodeId),
      ...equipGrouped.map((g) => g.activityCodeId),
    ])
  );

  const activities =
    activityIds.length > 0
      ? await prisma.mF_P_ActivityCode.findMany({
          where: { id: { in: activityIds } },
          select: {
            id: true,
            code: true,
            description: true,
            unit: true,
            project: { select: { projectCode: true } },
          },
        })
      : [];

  const actMap = new Map(activities.map((a) => [a.id, a]));

  return {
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
  const limit = clampLimit(args.limit, 25);

  const sheetWhere: Prisma.MF_OP_DailySheetWhereInput = {};
  if (projectId) sheetWhere.projectId = projectId;
  if (dateRange) sheetWhere.date = dateRange;
  if (supervisorSearch) {
    sheetWhere.supervisor = {
      OR: [
        { fullName: { contains: supervisorSearch, mode: 'insensitive' } },
        { username: { contains: supervisorSearch, mode: 'insensitive' } },
      ],
    };
  }

  const sheets = await prisma.mF_OP_DailySheet.findMany({
    where: sheetWhere,
    orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }],
    take: 200,
    select: {
      id: true,
      date: true,
      siteCode: true,
      status: true,
      isLocked: true,
      project: { select: { projectCode: true, projectName: true } },
      supervisor: { select: { id: true, username: true, fullName: true } },
      _count: { select: { assignments: true, equipmentAssignments: true } },
      timeEntries: {
        select: {
          shiftHours: true,
          overtimeHours: true,
          additionalHours: true,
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
          dailyLog: {
            select: {
              workingHours: true,
              idleHours: true,
              breakdownHours: true,
              fuelLiters: true,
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
  });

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
    dailySheetsCount: number;
    statuses: Record<string, number>;
    laborAssignedCount: number;
    equipmentAssignedCount: number;
    timeEntriesCount: number;
    totalNormalHours: number;
    totalOvertimeHours: number;
    totalAdditionalHours: number;
    equipmentWorkingHours: number;
    equipmentIdleHours: number;
    equipmentBreakdownHours: number;
    equipmentFuelLiters: number;
    equipmentTotalUtilization: number;
    laborActivities: Map<string, ActivityBucket>;
    equipmentActivities: Map<string, ActivityBucket>;
  };

  const supMap = new Map<string, SupervisorBucket>();

  const getOrCreateSup = (
    supId: string,
    fullName: string,
    username: string,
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
        dailySheetsCount: 0,
        statuses: {},
        laborAssignedCount: 0,
        equipmentAssignedCount: 0,
        timeEntriesCount: 0,
        totalNormalHours: 0,
        totalOvertimeHours: 0,
        totalAdditionalHours: 0,
        equipmentWorkingHours: 0,
        equipmentIdleHours: 0,
        equipmentBreakdownHours: 0,
        equipmentFuelLiters: 0,
        equipmentTotalUtilization: 0,
        laborActivities: new Map(),
        equipmentActivities: new Map(),
      };
      supMap.set(key, bucket);
    }
    return bucket;
  };

  for (const sheet of sheets) {
    const bucket = getOrCreateSup(
      sheet.supervisor.id,
      sheet.supervisor.fullName,
      sheet.supervisor.username,
      sheet.project.projectCode,
      sheet.project.projectName
    );
    bucket.dailySheetsCount += 1;
    bucket.statuses[sheet.status] = (bucket.statuses[sheet.status] || 0) + 1;
    bucket.laborAssignedCount += sheet._count.assignments;
    bucket.equipmentAssignedCount += sheet._count.equipmentAssignments;

    for (const te of sheet.timeEntries) {
      bucket.timeEntriesCount += 1;
      bucket.totalNormalHours += toNum(te.shiftHours);
      bucket.totalOvertimeHours += toNum(te.overtimeHours);
      bucket.totalAdditionalHours += toNum(te.additionalHours);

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
    }

    for (const eqAssign of sheet.equipmentAssignments) {
      const log = eqAssign.dailyLog;
      if (!log) continue;
      bucket.equipmentWorkingHours += toNum(log.workingHours);
      bucket.equipmentIdleHours += toNum(log.idleHours);
      bucket.equipmentBreakdownHours += toNum(log.breakdownHours);
      bucket.equipmentFuelLiters += toNum(log.fuelLiters);
      bucket.equipmentTotalUtilization += toNum(log.totalUtilization);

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

  // Also include standalone time entries recorded by a supervisor without a dailySheetId
  const orphanEntryWhere: Prisma.MF_OP_TimeEntryWhereInput = {
    dailySheetId: null,
    recordedById: { not: null },
  };
  if (projectId) orphanEntryWhere.projectId = projectId;
  if (dateRange) orphanEntryWhere.date = dateRange;
  if (supervisorSearch) {
    orphanEntryWhere.recordedBy = {
      OR: [
        { fullName: { contains: supervisorSearch, mode: 'insensitive' } },
        { username: { contains: supervisorSearch, mode: 'insensitive' } },
      ],
    };
  }

  const orphanEntries = await prisma.mF_OP_TimeEntry.findMany({
    where: orphanEntryWhere,
    take: 200,
    select: {
      shiftHours: true,
      overtimeHours: true,
      additionalHours: true,
      project: { select: { projectCode: true, projectName: true } },
      recordedBy: { select: { id: true, username: true, fullName: true } },
      activitySplits: {
        select: {
          hours: true,
          activityCode: { select: { code: true, description: true, unit: true } },
        },
      },
    },
  });

  for (const te of orphanEntries) {
    if (!te.recordedBy) continue;
    const bucket = getOrCreateSup(
      te.recordedBy.id,
      te.recordedBy.fullName,
      te.recordedBy.username,
      te.project.projectCode,
      te.project.projectName
    );
    bucket.timeEntriesCount += 1;
    bucket.totalNormalHours += toNum(te.shiftHours);
    bucket.totalOvertimeHours += toNum(te.overtimeHours);
    bucket.totalAdditionalHours += toNum(te.additionalHours);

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
  }

  const supervisors = Array.from(supMap.values())
    .slice(0, limit)
    .map((b) => ({
      supervisorName: b.supervisorName,
      supervisorUsername: b.supervisorUsername,
      projectCode: b.projectCode,
      projectName: b.projectName,
      dailySheetsCount: b.dailySheetsCount,
      sheetStatuses: b.statuses,
      laborAssignedCount: b.laborAssignedCount,
      equipmentAssignedCount: b.equipmentAssignedCount,
      timeEntriesCount: b.timeEntriesCount,
      totalNormalHours: Number(b.totalNormalHours.toFixed(2)),
      totalOvertimeHours: Number(b.totalOvertimeHours.toFixed(2)),
      totalAdditionalHours: Number(b.totalAdditionalHours.toFixed(2)),
      equipmentWorkingHours: Number(b.equipmentWorkingHours.toFixed(2)),
      equipmentIdleHours: Number(b.equipmentIdleHours.toFixed(2)),
      equipmentBreakdownHours: Number(b.equipmentBreakdownHours.toFixed(2)),
      equipmentFuelLiters: Number(b.equipmentFuelLiters.toFixed(2)),
      equipmentTotalUtilization: Number(b.equipmentTotalUtilization.toFixed(2)),
      laborActivities: Array.from(b.laborActivities.values())
        .sort((a, c) => c.hours - a.hours)
        .map((a) => ({
          code: a.code,
          description: a.description,
          unit: a.unit,
          totalHours: Number(a.hours.toFixed(2)),
          entryCount: a.count,
        })),
      equipmentActivities: Array.from(b.equipmentActivities.values())
        .sort((a, c) => c.hours - a.hours)
        .map((a) => ({
          code: a.code,
          description: a.description,
          unit: a.unit,
          totalHours: Number(a.hours.toFixed(2)),
          totalUtilization: Number(a.utilization.toFixed(2)),
          logCount: a.count,
        })),
    }));

  return {
    supervisorCount: supervisors.length,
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
      'Analyze labor & operator time entries, normal hours, overtime (OT) hours, additional hours, day types, and approval status over a date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date in YYYY-MM-DD format.' },
        dateTo: { type: Type.STRING, description: 'End date in YYYY-MM-DD format.' },
        employeeSearch: { type: Type.STRING, description: 'Filter by employee name or code.' },
        status: { type: Type.STRING, description: 'draft, submitted, approved, or rejected.' },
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
      'Analyze daily equipment running logs: working hours, idle hours, breakdown hours, fuel liters, mileage, and utilization.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD.' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        equipmentSearch: { type: Type.STRING, description: 'Filter by equipment number, name, or vehicle no.' },
        status: { type: Type.STRING, description: 'Log status (draft, submitted, approved).' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max rows (up to 50).' },
      },
    },
  },
  {
    name: 'query_activity_work_summary',
    description:
      'Aggregate labor hours and equipment utilization grouped by Activity Code over a date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD.' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        activitySearch: { type: Type.STRING, description: 'Filter by activity code or description.' },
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
      'Summarize work and activity quantities recorded by each supervisor: daily sheets, labor normal/OT hours, equipment working/fuel/utilization, and per-supervisor activity code breakdowns over a date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateFrom: { type: Type.STRING, description: 'Start date YYYY-MM-DD (use today for today\'s supervisor work).' },
        dateTo: { type: Type.STRING, description: 'End date YYYY-MM-DD.' },
        supervisorSearch: { type: Type.STRING, description: 'Filter by supervisor full name or username.' },
        projectCode: { type: Type.STRING, description: 'Optional project code (Super Admin only).' },
        limit: { type: Type.INTEGER, description: 'Max supervisors to return (up to 50).' },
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
