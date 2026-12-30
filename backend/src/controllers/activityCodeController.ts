import { Request, Response } from 'express';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId, ProjectContextError, resolveStrictProjectId } from '../utils/tenantHelper';
import {
  canCreateSiteSubActivityUnder,
  classifyActivityCode,
  getSubActivityOrigin,
  normalizeActivityCode,
  validateSubActivityCodeFormat,
} from '../utils/activityCodeHelper';
import {
  buildActivityCodeTemplateWorkbook,
  buildErrorReportWorkbook,
  commitProjectActivityImport,
  parseActivityCodeFile,
  validateProjectActivityImport,
  type ActivityImportError,
} from '../services/activityCodeExcelService';

const getParam = (param: string | string[] | undefined): string => {
  if (Array.isArray(param)) return param[0] || '';
  return param || '';
};

/**
 * Resolves target projectId safely:
 * - Non-super_admin users are strictly locked to their JWT tenant (enforced by authMiddleware).
 * - Super Admin may pass projectId, tenantId, or projectCode to manage any project.
 */
async function resolveTargetProjectId(req: Request, strict = false): Promise<string> {
  const isSuperAdmin = req.user?.role === 'super_admin';
  const candidateId =
    (isSuperAdmin
      ? ((req.body?.projectId as string) ||
          (req.query?.projectId as string) ||
          (req.body?.tenantId as string) ||
          (req.query?.tenantId as string))
      : undefined) ||
    req.resolvedProjectId ||
    req.resolvedTenantId ||
    (req.query?.projectId as string) ||
    (req.body?.projectId as string);

  if (candidateId && candidateId !== 'GLOBAL' && candidateId !== 'superadmin') {
    const byId = await prisma.mF_P_Project.findFirst({
      where: { id: candidateId },
      select: { id: true },
    });
    if (byId) return byId.id;
    if (strict) {
      throw new ProjectContextError(404, `Project "${candidateId}" was not found.`);
    }
  }

  const candidateCode = (req.body?.projectCode as string) || (req.query?.projectCode as string);
  if (isSuperAdmin && candidateCode) {
    const clean = candidateCode.trim().toUpperCase();
    const byCode = await prisma.mF_P_Project.findFirst({
      where: {
        OR: [
          { projectCode: { equals: clean, mode: 'insensitive' } },
          { subdomain: { equals: clean, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });
    if (byCode) return byCode.id;
  }

  if (strict) {
    return resolveStrictProjectId(req);
  }
  return (await getDefaultTenantId()) || '';
}

const PROJECT_ACTIVITY_SELECT = {
  id: true,
  projectId: true,
  code: true,
  description: true,
  unit: true,
  source: true,
  exportMode: true,
  status: true,
  importBatchId: true,
  createdAt: true,
  updatedAt: true,
  corporateActivityCodeId: true,
  parentActivityId: true,
  isDerived: true,
  corporateActivityCode: {
    select: {
      id: true,
      code: true,
      description: true,
      unit: true,
    },
  },
  parentActivity: {
    select: {
      id: true,
      code: true,
      description: true,
      source: true,
      exportMode: true,
    },
  },
  _count: {
    select: {
      derivedActivities: true,
    },
  },
} as const;

// 1. GET /api/activity-codes — List activity codes scoped to project
export const getAllActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search, status, source } = req.query;
    const projectId = await resolveTargetProjectId(req);

    const where: Record<string, any> = { projectId };
    if (status && typeof status === 'string' && status !== 'all') {
      where.status = status.toLowerCase();
    }
    if (source && typeof source === 'string' && source !== 'all') {
      where.source = source.toUpperCase();
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { corporateActivityCode: { code: { contains: q, mode: 'insensitive' } } },
        { corporateActivityCode: { description: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const activityCodes = await prisma.mF_P_ActivityCode.findMany({
      where,
      select: PROJECT_ACTIVITY_SELECT,
      orderBy: [{ code: 'asc' }],
    });

    res.json(
      activityCodes.map((ac) => ({
        ...ac,
        subActivityOrigin: getSubActivityOrigin(ac),
        canAddSiteSub: canCreateSiteSubActivityUnder(ac),
      }))
    );
  } catch (error) {
    console.error('Error fetching activity codes:', error);
    res.status(500).json({ error: 'Failed to fetch activity codes' });
  }
};

// 2. GET /api/activity-codes/:id — Get activity code by ID
export const getActivityCodeById = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const code = await prisma.mF_P_ActivityCode.findUnique({
      where: { id },
      select: PROJECT_ACTIVITY_SELECT,
    });

    if (!code) {
      res.status(404).json({ error: 'Activity code not found' });
      return;
    }

    res.json({
      ...code,
      subActivityOrigin: getSubActivityOrigin(code),
      canAddSiteSub: canCreateSiteSubActivityUnder(code),
    });
  } catch (error) {
    console.error('Error fetching activity code:', error);
    res.status(500).json({ error: 'Failed to fetch activity code' });
  }
};

// 3. POST /api/activity-codes — Create site sub-activity OR Super Admin official derived code
export const createActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, description, unit, parentActivityId, isDerived, asOfficial } = req.body || {};
    if (!code) {
      res.status(400).json({ error: 'Code is required' });
      return;
    }

    const projectId = await resolveTargetProjectId(req, true);
    const cleanCode = normalizeActivityCode(String(code));
    const isSuperAdminOfficial = req.user?.role === 'super_admin' && Boolean(asOfficial);

    // Super Admin creating an official project derived code (e.g. 01-10-10-00-01) directly
    if (isSuperAdminOfficial) {
      const cls = classifyActivityCode(cleanCode);
      const corpMaster = await prisma.mF_G_ActivityCode.findUnique({
        where: { code: cls.baseCode },
        select: { id: true, code: true, description: true, unit: true },
      });

      if (!corpMaster) {
        res.status(400).json({
          error: `Base master code "${cls.baseCode}" does not exist in ERP Master Catalog (MF_G_ACTIVITY_CODE). Add the master code first.`,
        });
        return;
      }

      const created = await prisma.mF_P_ActivityCode.create({
        data: {
          projectId,
          code: cleanCode,
          description: description?.trim() || corpMaster.description || cleanCode,
          unit: unit?.trim() || corpMaster.unit || null,
          corporateActivityCodeId: corpMaster.id,
          parentActivityId: null,
          isDerived: cls.type === 'DERIVED_CHILD',
          source: 'SUPER_ADMIN',
          exportMode: 'SELF',
          status: 'active',
        },
        select: PROJECT_ACTIVITY_SELECT,
      });

      res.status(201).json({
        ...created,
        subActivityOrigin: getSubActivityOrigin(created),
        canAddSiteSub: canCreateSiteSubActivityUnder(created),
      });
      return;
    }

    // Standard flow: Site Admin creating a SITE_CUSTOM sub-activity under ANY imported parent
    // (including imported Master 01-10-10-00 OR imported Derived 01-10-10-00-01).
    let parentAct: {
      id: string;
      code: string;
      corporateActivityCodeId: string | null;
      unit: string | null;
      isDerived: boolean;
      source: string;
      exportMode: string;
      parentActivityId: string | null;
    } | null = null;

    if (parentActivityId) {
      parentAct = await prisma.mF_P_ActivityCode.findFirst({
        where: { id: parentActivityId, projectId },
        select: {
          id: true,
          code: true,
          corporateActivityCodeId: true,
          unit: true,
          isDerived: true,
          source: true,
          exportMode: true,
          parentActivityId: true,
        },
      });
      if (!parentAct) {
        res.status(404).json({ error: 'Parent activity code not found in this project' });
        return;
      }

      // Allow sub-activities under ANY imported official code (master OR derived -01);
      // block only sub-of-SITE_CUSTOM and standalone overhead codes (ZIDLE, ZOTHE).
      if (!canCreateSiteSubActivityUnder(parentAct)) {
        const isStandalone = classifyActivityCode(parentAct.code).type === 'STANDALONE_SPECIAL';
        res.status(400).json({
          error: isStandalone
            ? `Cannot create a sub-activity under standalone code "${parentAct.code}".`
            : `Cannot create a sub-activity under "${parentAct.code}" because it is already a site-created sub-activity. Sub-activities can only be created under imported/assigned project codes.`,
        });
        return;
      }

      const fmtCheck = validateSubActivityCodeFormat(parentAct.code, cleanCode);
      if (!fmtCheck.valid) {
        res.status(400).json({ error: fmtCheck.reason });
        return;
      }
    } else {
      // Non-parented manual creation must match an official ERP Master code
      const corpMatch = await prisma.mF_G_ActivityCode.findUnique({
        where: { code: cleanCode },
        select: { id: true, code: true, description: true, unit: true },
      });
      if (!corpMatch) {
        res.status(400).json({
          error: `"${cleanCode}" is not in the ERP Master Catalog. Import project codes via Monitoring Excel or "Add from ERP Master", or create a sub-task under an existing project code.`,
        });
        return;
      }

      const created = await prisma.mF_P_ActivityCode.create({
        data: {
          projectId,
          code: cleanCode,
          description: description?.trim() || corpMatch.description || cleanCode,
          unit: unit?.trim() || corpMatch.unit || null,
          corporateActivityCodeId: corpMatch.id,
          parentActivityId: null,
          isDerived: false,
          source: req.user?.role === 'super_admin' ? 'SUPER_ADMIN' : 'ERP_MASTER',
          exportMode: 'SELF',
          status: 'active',
        },
        select: PROJECT_ACTIVITY_SELECT,
      });

      res.status(201).json({
        ...created,
        subActivityOrigin: getSubActivityOrigin(created),
        canAddSiteSub: canCreateSiteSubActivityUnder(created),
      });
      return;
    }

    const newCode = await prisma.mF_P_ActivityCode.create({
      data: {
        projectId,
        code: cleanCode,
        description: description?.trim() || cleanCode,
        unit: unit?.trim() || parentAct.unit || null,
        corporateActivityCodeId: parentAct.corporateActivityCodeId || null,
        parentActivityId: parentAct.id,
        isDerived: Boolean(parentAct || isDerived),
        source: 'SITE_CUSTOM',
        exportMode: 'ROLLUP_PARENT',
        status: 'active',
      },
      select: PROJECT_ACTIVITY_SELECT,
    });

    res.status(201).json({
      ...newCode,
      subActivityOrigin: getSubActivityOrigin(newCode),
      canAddSiteSub: canCreateSiteSubActivityUnder(newCode),
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error creating activity code:', error);
    if (error.code === 'P2002') {
      res.status(409).json({ error: `Activity code "${req.body.code}" already exists in this project` });
      return;
    }
    res.status(500).json({ error: 'Failed to create activity code' });
  }
};

// 4. PUT /api/activity-codes/:id — Update activity code
export const updateActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const { code, description, unit, status } = req.body || {};

    const existing = await prisma.mF_P_ActivityCode.findUnique({
      where: { id },
      include: {
        parentActivity: { select: { id: true, code: true } },
        corporateActivityCode: { select: { code: true } },
      },
    });
    if (!existing) {
      res.status(404).json({ error: 'Activity code not found' });
      return;
    }

    const data: Record<string, any> = {};
    if (code !== undefined) {
      const nextCode = normalizeActivityCode(String(code));
      if (getSubActivityOrigin(existing) === 'SITE_CUSTOM' && existing.parentActivity?.code) {
        const fmtCheck = validateSubActivityCodeFormat(existing.parentActivity.code, nextCode);
        if (!fmtCheck.valid) {
          res.status(400).json({ error: fmtCheck.reason });
          return;
        }
        data.code = nextCode;
      } else if (nextCode !== existing.code && req.user?.role === 'super_admin') {
        data.code = nextCode;
      }
    }
    if (description !== undefined) data.description = description?.trim() || null;
    if (unit !== undefined) data.unit = unit?.trim() || null;
    if (status === 'active' || status === 'inactive') data.status = status;

    const updated = await prisma.mF_P_ActivityCode.update({
      where: { id },
      data,
      select: PROJECT_ACTIVITY_SELECT,
    });

    res.json({
      ...updated,
      subActivityOrigin: getSubActivityOrigin(updated),
      canAddSiteSub: canCreateSiteSubActivityUnder(updated),
    });
  } catch (error: any) {
    console.error('Error updating activity code:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Activity code not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to update activity code' });
  }
};

// 4B. PATCH /api/activity-codes/:id/status — Soft enable/disable project activity code
export const updateActivityCodeStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const { status } = req.body || {};
    if (status !== 'active' && status !== 'inactive') {
      res.status(400).json({ error: 'status must be "active" or "inactive"' });
      return;
    }

    const updated = await prisma.mF_P_ActivityCode.update({
      where: { id },
      data: { status },
      select: PROJECT_ACTIVITY_SELECT,
    });

    res.json({
      ...updated,
      subActivityOrigin: getSubActivityOrigin(updated),
      canAddSiteSub: canCreateSiteSubActivityUnder(updated),
    });
  } catch (error: any) {
    console.error('Error updating activity code status:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Activity code not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to update activity code status' });
  }
};

// 5. DELETE /api/activity-codes/:id — Delete activity code (only if unused)
export const deleteActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);

    const derivedCount = await prisma.mF_P_ActivityCode.count({
      where: { parentActivityId: id },
    });
    if (derivedCount > 0) {
      res.status(400).json({
        error: `Cannot delete: ${derivedCount} site sub-activity code(s) exist under this activity. Delete sub-activities first.`,
      });
      return;
    }

    const [splitsCount, equipLogsCount] = await Promise.all([
      prisma.mF_OP_LaborActivitySplit.count({ where: { activityCodeId: id } }),
      prisma.mF_OP_EquipmentDailyLogActivity.count({ where: { activityCodeId: id } }),
    ]);

    const totalUsage = splitsCount + equipLogsCount;
    if (totalUsage > 0) {
      res.status(400).json({
        error: `Cannot delete: ${totalUsage} active record(s) reference this activity code. Deactivate it instead.`,
      });
      return;
    }

    await prisma.mF_P_ActivityCode.delete({ where: { id } });
    res.json({ message: 'Activity code deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting activity code:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Activity code not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to delete activity code' });
  }
};

// ── CENTRAL CORPORATE ERP MASTER CATALOG (Server-Side Paginated for ~10k+) ───

// 6. GET /api/activity-codes/corporate-master — Paginated catalog from MF_G_ACTIVITY_CODE
export const getCorporateActivityCodesCatalog = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search, unit, codeType } = req.query;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    const skip = (page - 1) * limit;

    const where: Record<string, any> = { isActive: true };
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

    const [items, total] = await Promise.all([
      prisma.mF_G_ActivityCode.findMany({
        where,
        select: {
          id: true,
          code: true,
          description: true,
          unit: true,
          codeType: true,
          createdAt: true,
        },
        orderBy: { code: 'asc' },
        skip,
        take: limit,
      }),
      prisma.mF_G_ActivityCode.count({ where }),
    ]);

    res.json({
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    console.error('Error fetching corporate activity codes catalog:', error);
    res.status(500).json({ error: 'Failed to fetch corporate activity codes catalog' });
  }
};

// 7. POST /api/activity-codes/corporate-master/batch — Sync ONLY pure Master/Standalone codes
export const batchSyncCorporateActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Array of items required' });
      return;
    }

    const rejected: Array<{ row: number; code: string; field: string; reason: string; suggestion?: string }> = [];
    const validMap = new Map<string, { code: string; description: string; unit: string | null; codeType: string }>();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.code) {
        rejected.push({
          row: i + 1,
          code: '',
          field: 'Activity Code',
          reason: 'Activity code is required.',
          suggestion: 'Provide a valid master activity code (00-00-00-00).',
        });
        continue;
      }
      const cleanCode = normalizeActivityCode(String(item.code));
      const cls = classifyActivityCode(cleanCode);
      if (cls.type === 'DERIVED_CHILD') {
        rejected.push({
          row: i + 1,
          code: cleanCode,
          field: 'Activity Code',
          reason: 'Derived codes cannot be stored in ERP Master Catalog (MF_G_ACTIVITY_CODE). Assign them per project instead.',
          suggestion: `Use the base master code '${cls.baseCode}' here and assign derived codes per project.`,
        });
        continue;
      }
      if (validMap.has(cleanCode)) {
        rejected.push({
          row: i + 1,
          code: cleanCode,
          field: 'Activity Code',
          reason: `Duplicate activity code '${cleanCode}' in batch.`,
          suggestion: 'Remove duplicate rows before syncing.',
        });
        continue;
      }
      validMap.set(cleanCode, {
        code: cleanCode,
        description: item.description?.trim() || cleanCode,
        unit: item.unit?.trim() || null,
        codeType: cls.type === 'STANDARD_MASTER' ? 'MASTER' : 'STANDALONE',
      });
    }

    // Strict ALL-OR-NOTHING: reject entire batch if any row is invalid or derived
    if (rejected.length > 0) {
      res.status(422).json({
        success: false,
        committed: false,
        error: `Import rejected: ${rejected.length} error(s) found. No master activity codes were saved.`,
        count: 0,
        insertedCount: 0,
        updatedCount: 0,
        failedCount: rejected.length,
        rejected,
        errors: rejected,
      });
      return;
    }

    const validList = Array.from(validMap.values());
    if (validList.length === 0) {
      res.status(400).json({ error: 'No valid master activity codes provided', rejected });
      return;
    }

    const existing = await prisma.mF_G_ActivityCode.findMany({
      where: { code: { in: validList.map((v) => v.code) } },
      select: { id: true, code: true },
    });
    const existingByCode = new Map(existing.map((e) => [normalizeActivityCode(e.code), e.id]));

    const toCreate = validList.filter((v) => !existingByCode.has(v.code));
    const toUpdate = validList.filter((v) => existingByCode.has(v.code));

    await prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < toCreate.length; i += 500) {
          await tx.mF_G_ActivityCode.createMany({
            data: toCreate.slice(i, i + 500),
          });
        }
        for (const item of toUpdate) {
          await tx.mF_G_ActivityCode.update({
            where: { id: existingByCode.get(item.code)! },
            data: { description: item.description, unit: item.unit, codeType: item.codeType },
          });
        }
      },
      { maxWait: 10000, timeout: 60000 }
    );

    res.json({
      success: true,
      committed: true,
      count: validList.length,
      insertedCount: toCreate.length,
      updatedCount: toUpdate.length,
      failedCount: 0,
      rejected: [],
      errors: [],
    });
  } catch (error) {
    console.error('Error batch syncing corporate activity codes:', error);
    res.status(500).json({ error: 'Failed to batch sync corporate activity codes' });
  }
};

// 8. POST /api/activity-codes/import-from-corporate — Assign pure Master/Standalone codes to a project
// Never auto-discovers derived codes from other projects; projects stay strictly isolated.
export const importActivityCodesFromCorporate = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveTargetProjectId(req, true);
    const { items } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Array of items required' });
      return;
    }

    const normalizedCodes = Array.from(
      new Set(
        items
          .filter((item: any) => item && item.code)
          .map((item: any) => normalizeActivityCode(String(item.code)))
      )
    );
    if (normalizedCodes.length === 0) {
      res.status(400).json({ error: 'No valid activity codes provided' });
      return;
    }

    const corporateActivities = await prisma.mF_G_ActivityCode.findMany({
      where: { code: { in: normalizedCodes }, isActive: true },
      select: { id: true, code: true, description: true, unit: true, codeType: true },
    });
    const corpMap = new Map(corporateActivities.map((c) => [normalizeActivityCode(c.code), c]));

    const missing = normalizedCodes.filter((code) => !corpMap.has(code));
    if (missing.length > 0) {
      res.status(400).json({
        error: `${missing.length} code(s) were not found in ERP Master Catalog: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}`,
      });
      return;
    }

    const existingProject = await prisma.mF_P_ActivityCode.findMany({
      where: { projectId, code: { in: normalizedCodes } },
      select: { id: true, code: true },
    });
    const existingMap = new Map(existingProject.map((p) => [normalizeActivityCode(p.code), p.id]));

    const source = req.user?.role === 'super_admin' ? 'SUPER_ADMIN' : 'ERP_MASTER';

    const toCreate: any[] = [];
    const toUpdate: any[] = [];

    for (const code of normalizedCodes) {
      const corp = corpMap.get(code)!;
      const existingId = existingMap.get(code);
      if (existingId) {
        toUpdate.push({
          id: existingId,
          description: corp.description,
          unit: corp.unit,
          corporateActivityCodeId: corp.id,
          source,
          exportMode: 'SELF',
          status: 'active',
        });
      } else {
        toCreate.push({
          projectId,
          code: corp.code,
          description: corp.description,
          unit: corp.unit,
          corporateActivityCodeId: corp.id,
          parentActivityId: null,
          isDerived: false,
          source,
          exportMode: 'SELF',
          status: 'active',
        });
      }
    }

    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < toCreate.length; i += 500) {
        await tx.mF_P_ActivityCode.createMany({
          data: toCreate.slice(i, i + 500),
          skipDuplicates: true,
        });
      }
      for (let i = 0; i < toUpdate.length; i += 50) {
        await Promise.all(
          toUpdate.slice(i, i + 50).map((item) =>
            tx.mF_P_ActivityCode.update({
              where: { id: item.id },
              data: {
                description: item.description,
                unit: item.unit,
                corporateActivityCodeId: item.corporateActivityCodeId,
                isDerived: false,
                parentActivityId: null,
                source: item.source,
                exportMode: 'SELF',
                status: 'active',
              },
            })
          )
        );
      }
    });

    res.json({
      success: true,
      importedCount: toCreate.length + toUpdate.length,
      insertedCount: toCreate.length,
      updatedCount: toUpdate.length,
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error importing activity codes from corporate:', error);
    res.status(500).json({ error: 'Failed to import activity codes' });
  }
};

// ── MONITORING DEPT EXCEL IMPORT (STRICT ALL-OR-NOTHING) ─────────────────────

// 9. GET /api/activity-codes/excel/template — Download official .xlsx template
export const downloadActivityCodeTemplate = async (_req: Request, res: Response): Promise<void> => {
  try {
    const buffer = await buildActivityCodeTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="monitoring_activity_codes_template.xlsx"');
    res.send(buffer);
  } catch (error) {
    console.error('Error generating activity code template:', error);
    res.status(500).json({ error: 'Failed to generate Excel template' });
  }
};

// 10. POST /api/activity-codes/excel/preview — Dry-run parse & strict validation (zero DB writes)
export const previewActivityCodeExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) {
      res.status(400).json({ error: 'Excel/CSV file is required' });
      return;
    }

    const projectId = await resolveTargetProjectId(req, true);
    const { rows: parsedRows, detectedColumns } = await parseActivityCodeFile(file.buffer, file.originalname);
    const validation = await validateProjectActivityImport(projectId, parsedRows);

    res.json({
      fileName: file.originalname,
      detectedColumns,
      ...validation,
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error previewing activity code Excel:', error);
    res.status(400).json({ error: error.message || 'Failed to parse Excel file' });
  }
};

// 11. POST /api/activity-codes/excel/commit — Atomic ALL-OR-NOTHING commit to MF_L_ACTIVITY_CODE
export const commitActivityCodeExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) {
      res.status(400).json({ error: 'Excel/CSV file is required' });
      return;
    }

    const projectId = await resolveTargetProjectId(req, true);
    const project = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: { id: true, projectCode: true, projectName: true },
    });

    const { rows: parsedRows } = await parseActivityCodeFile(file.buffer, file.originalname);
    const source = req.user?.role === 'super_admin' ? 'SUPER_ADMIN' : 'MONITORING_EXCEL';

    const result = await commitProjectActivityImport({
      projectId,
      fileName: file.originalname,
      parsedRows,
      source,
      uploadedById: req.user?.userId,
      uploadedByName: (req.body?.uploadedByName as string) || undefined,
      uploadedByRole: req.user?.role || 'admin',
    });

    if (!result.committed) {
      res.status(422).json({
        committed: false,
        error: `Import rejected: ${result.validation.errors.length} error(s) found. No activity codes were imported.`,
        projectLabel: project ? `${project.projectCode} - ${project.projectName}` : '',
        batch: result.batch,
        ...result.validation,
      });
      return;
    }

    res.json({
      committed: true,
      batch: result.batch,
      ...result.validation,
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error committing activity code Excel:', error);
    res.status(500).json({ error: error.message || 'Failed to import Excel file' });
  }
};

// 12. POST /api/activity-codes/excel/error-report — Generate downloadable .xlsx error report
export const downloadActivityCodeErrorReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const { fileName, errors, projectLabel } = req.body || {};
    if (!Array.isArray(errors) || errors.length === 0) {
      res.status(400).json({ error: 'Errors array is required' });
      return;
    }

    const buffer = await buildErrorReportWorkbook(
      String(fileName || 'activity_codes.xlsx'),
      errors as ActivityImportError[],
      projectLabel ? String(projectLabel) : undefined
    );

    const safeProj = String(projectLabel || 'project')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 30);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeProj}_activity_code_errors_${stamp}.xlsx"`);
    res.send(buffer);
  } catch (error) {
    console.error('Error generating error report workbook:', error);
    res.status(500).json({ error: 'Failed to generate error report' });
  }
};

// 13. GET /api/activity-codes/import-batches — Audit log of uploads & rejected attempts
export const getActivityImportBatches = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveTargetProjectId(req);
    const batches = await prisma.mF_P_ActivityImportBatch.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json(batches);
  } catch (error) {
    console.error('Error fetching activity import batches:', error);
    res.status(500).json({ error: 'Failed to fetch import history' });
  }
};
