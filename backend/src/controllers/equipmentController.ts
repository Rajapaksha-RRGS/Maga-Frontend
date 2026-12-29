import crypto from 'crypto';
import { Request, Response } from 'express';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId, ProjectContextError, resolveStrictProjectId } from '../utils/tenantHelper';

/**
 * Reuses an existing Unit Master code case-insensitively before creating a new row;
 * when legacy duplicates exist (e.g. "Hrs" and "hrs"), prefers the descriptive row.
 */
async function resolveOrCreateUnitCode(tx: any, rawUnit: string): Promise<string> {
  const cleaned = rawUnit.trim() || 'Hrs';
  const matchingUnits: Array<{ code: string; name: string }> = await tx.mF_G_UnitMaster.findMany({
    where: { code: { equals: cleaned, mode: 'insensitive' } },
    select: { code: true, name: true },
  });
  const existingUnit =
    matchingUnits.find((u) => u.name.trim().toLowerCase() !== u.code.trim().toLowerCase()) ||
    matchingUnits[0];
  if (existingUnit) return existingUnit.code;

  const created = await tx.mF_G_UnitMaster.create({
    data: {
      code: cleaned,
      name: cleaned,
      category: 'meter',
    },
  });
  return created.code;
}

/**
 * Keeps MF_L_BUSINESS_PARTNER in sync when a BP is assigned to a site equipment,
 * so the partner immediately appears in that site's Business Partners list.
 */
async function ensurePartnerLinkedToProject(
  tx: any,
  projectId: string,
  businessPartnerId: string
): Promise<void> {
  const linkId = crypto.randomUUID();
  await tx.$executeRawUnsafe(
    `INSERT INTO "MF_L_BUSINESS_PARTNER" ("id", "project_id", "business_partner_id", "status")
     VALUES ($1, $2, $3, 'active')
     ON CONFLICT ("project_id", "business_partner_id") DO UPDATE SET "status" = 'active'`,
    linkId,
    projectId,
    businessPartnerId
  );
}

const getParam = (param: string | string[] | undefined): string => {
  if (Array.isArray(param)) return param[0] || '';
  return param || '';
};

const equipmentSelectOptimized = {
  id: true,
  projectId: true,
  corporateEquipmentId: true,
  condition: true,
  costRate: true,
  status: true,
  meterUnitCode: true,
  ownerPartnerId: true,
  createdAt: true,
  corporateEquipment: {
    select: {
      id: true,
      standardEquipmentNumber: true,
      equipmentName: true,
      condition: true,
      unit: true,
      minimumUtilization: true,
      dailyRate: true,
      businesspartner: {
        select: {
          id: true,
          name: true,
          code: true,
        },
      },
      vehicleNo: true,
      costRate: true,
      type: true,
    },
  },
  ownerPartner: {
    select: {
      id: true,
      code: true,
      name: true,
    },
  },
  meterUnit: {
    select: {
      code: true,
      name: true,
    },
  },
};

function formatEquipment(item: any) {
  const corp = item.corporateEquipment || {};
  const costRateNum = Number(item.costRate ?? corp.costRate ?? corp.dailyRate ?? 0);
  const primaryUnitStr = item.meterUnitCode || corp.unit || 'Hrs';

  return {
    id: item.id,
    projectId: item.projectId,
    tenantId: item.projectId, // Frontend backwards compatibility
    corporateEquipmentId: item.corporateEquipmentId,
    code: corp.standardEquipmentNumber || corp.vehicleNo || item.id,
    vehicleNo: corp.vehicleNo || corp.standardEquipmentNumber || '',
    vehicle_no: corp.vehicleNo || corp.standardEquipmentNumber || '',
    magaNo: corp.standardEquipmentNumber || '',
    maga_no: corp.standardEquipmentNumber || '',
    name: corp.equipmentName || '',
    type: corp.type || '',
    condition: item.condition || corp.condition || 'DRY',
    costRate: costRateNum,
    cost_rate: costRateNum,
    primaryUnit: primaryUnitStr,
    primary_unit: primaryUnitStr,
    availableUnits: [
      primaryUnitStr,
      ...['mth', 'Hrs', 'Days', 'EX.hrs', 'km', 'm2'].filter(
        (u) => u.toLowerCase() !== primaryUnitStr.toLowerCase()
      ),
    ],
    unitRates: [
      {
        unit: primaryUnitStr,
        rate: costRateNum,
        minUtilization: corp.minimumUtilization ? Number(corp.minimumUtilization) : undefined,
      },
    ],
    status: item.status || 'active',
    ownerPartnerId: item.ownerPartnerId || corp.businesspartner?.id || null,
    businessPartnerId: item.ownerPartnerId || corp.businesspartner?.id || null,
    businessPartner: item.ownerPartner?.name || corp.businesspartner?.name || null,
    businessPartnerCode: item.ownerPartner?.code || corp.businesspartner?.code || '',
    createdAt: item.createdAt,
  };
}

// 1. GET /api/equipment — List equipment for project
export const getAllEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const { status, type, query } = req.query;
    const where: Record<string, any> = { projectId };

    if (status && typeof status === 'string' && status !== 'all') {
      where.status = status;
    }
    if (type && typeof type === 'string') {
      where.corporateEquipment = {
        type: { equals: type, mode: 'insensitive' },
      };
    }
    if (query && typeof query === 'string' && query.trim()) {
      const q = query.trim();
      where.corporateEquipment = {
        ...(where.corporateEquipment || {}),
        OR: [
          { equipmentName: { contains: q, mode: 'insensitive' } },
          { standardEquipmentNumber: { contains: q, mode: 'insensitive' } },
          { vehicleNo: { contains: q, mode: 'insensitive' } },
        ],
      };
    }

    const equipment = await prisma.mF_P_Equipment.findMany({
      where,
      select: equipmentSelectOptimized,
      orderBy: { createdAt: 'desc' },
    });

    res.json(equipment.map(formatEquipment));
  } catch (error) {
    console.error('Error fetching equipment:', error);
    res.status(500).json({ error: 'Failed to fetch equipment list' });
  }
};

// 2. GET /api/equipment/:id — Get equipment by ID
export const getEquipmentById = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const item = await prisma.mF_P_Equipment.findUnique({
      where: { id },
      select: equipmentSelectOptimized,
    });

    if (!item) {
      res.status(404).json({ error: 'Equipment not found' });
      return;
    }

    res.json(formatEquipment(item));
  } catch (error) {
    console.error('Error fetching equipment by id:', error);
    res.status(500).json({ error: 'Failed to fetch equipment record' });
  }
};

// 2A. GET /api/equipment/check-duplicate?code=...&vehicleNo=... — Live global master guard
export const checkDuplicateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      null;

    const code = String(req.query.code || '').trim();
    const vehicleNo = String(req.query.vehicleNo || '').trim();

    if (code.length < 2 && vehicleNo.length < 2) {
      res.json({ matches: [] });
      return;
    }

    const orClauses: any[] = [];
    if (code.length >= 2) {
      orClauses.push({ standardEquipmentNumber: { equals: code, mode: 'insensitive' } });
      orClauses.push({ vehicleNo: { equals: code, mode: 'insensitive' } });
    }
    if (vehicleNo.length >= 2) {
      orClauses.push({ vehicleNo: { equals: vehicleNo, mode: 'insensitive' } });
      orClauses.push({ standardEquipmentNumber: { equals: vehicleNo, mode: 'insensitive' } });
    }

    const matches = await prisma.mF_G_Equipment.findMany({
      where: { OR: orClauses },
      select: {
        id: true,
        standardEquipmentNumber: true,
        equipmentName: true,
        vehicleNo: true,
        type: true,
        condition: true,
        unit: true,
        costRate: true,
        status: true,
        currentProjectId: true,
        businessPartnerId: true,
        businesspartner: {
          select: { id: true, code: true, name: true },
        },
        currentProject: {
          select: { id: true, projectCode: true, projectName: true },
        },
        projectEquipment: {
          where: { status: 'active' },
          select: {
            projectId: true,
            project: { select: { id: true, projectCode: true, projectName: true } },
          },
        },
      },
      take: 5,
      orderBy: { standardEquipmentNumber: 'asc' },
    });

    const formatted = matches.map((m) => {
      const sameSiteActive = Boolean(
        projectId &&
          m.projectEquipment.some((pe) => pe.projectId === projectId)
      );
      const otherSiteActive =
        (projectId &&
          m.projectEquipment.find((pe) => pe.projectId !== projectId)?.project) ||
        (projectId && m.currentProjectId && m.currentProjectId !== projectId
          ? m.currentProject
          : null);

      const matchState = sameSiteActive
        ? 'SAME_SITE'
        : otherSiteActive
          ? 'OTHER_SITE'
          : 'AVAILABLE';

      return {
        id: m.id,
        code: m.standardEquipmentNumber,
        name: m.equipmentName,
        vehicleNo: m.vehicleNo || m.standardEquipmentNumber,
        type: m.type || '',
        condition: m.condition || 'DRY',
        primaryUnit: m.unit || 'Hrs',
        costRate: m.costRate !== null && m.costRate !== undefined ? Number(m.costRate) : 0,
        status: m.status,
        businessPartnerId: m.businessPartnerId || m.businesspartner?.id || null,
        businessPartnerCode: m.businesspartner?.code || '',
        businessPartnerName: m.businesspartner?.name || '',
        matchState,
        activeProject: otherSiteActive
          ? {
              id: otherSiteActive.id,
              projectCode: otherSiteActive.projectCode,
              projectName: otherSiteActive.projectName,
            }
          : null,
      };
    });

    res.json({ matches: formatted });
  } catch (error) {
    console.error('Error checking duplicate equipment:', error);
    res.status(500).json({ error: 'Failed to check duplicate equipment' });
  }
};

// 3. POST /api/equipment — Create or enroll equipment for the current project
// Handles both internal fleet units and external hired vehicles (linked to a BP).
// Prevents silently double-enrolling units active at another project site and
// reactivates inactive enrollments on the same site instead of failing with P2002.
export const createEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const {
      corporateEquipmentId,
      code,
      vehicleNo,
      magaNo,
      name,
      type,
      condition,
      costRate,
      primaryUnit,
      businessPartnerId,
    } = req.body || {};

    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) {
      res.status(400).json({ error: 'Equipment name is required' });
      return;
    }

    const rawCode = typeof code === 'string' ? code.trim() : '';
    const rawMaga = typeof magaNo === 'string' ? magaNo.trim() : '';
    const rawVehicle = typeof vehicleNo === 'string' ? vehicleNo.trim() : '';
    const assignedCode = (rawCode || rawMaga || rawVehicle).toUpperCase();
    if (!assignedCode) {
      res.status(400).json({ error: 'Equipment Code or Vehicle Registration Number is required' });
      return;
    }
    const assignedVehicle = (rawVehicle || assignedCode).toUpperCase();

    let numericCost = 0;
    if (costRate !== undefined && costRate !== null && String(costRate).trim() !== '') {
      const parsed = Number(String(costRate).replace(/,/g, '').trim());
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: 'Cost rate must be a valid non-negative number' });
        return;
      }
      numericCost = parsed;
    }

    const cleanBpId = typeof businessPartnerId === 'string' && businessPartnerId.trim()
      ? businessPartnerId.trim()
      : null;

    if (cleanBpId) {
      const bp = await prisma.mF_G_BusinessPartner.findUnique({
        where: { id: cleanBpId },
        select: { id: true },
      });
      if (!bp) {
        res.status(400).json({ error: 'Selected Business Partner was not found.' });
        return;
      }
    }

    const rawAssignedUnit = (typeof primaryUnit === 'string' ? primaryUnit : 'Hrs').trim() || 'Hrs';
    const cleanCondition = typeof condition === 'string' && condition.trim().toUpperCase() === 'WET' ? 'WET' : 'DRY';

    const outcome = await prisma.$transaction(async (tx) => {
      const assignedUnit = await resolveOrCreateUnitCode(tx, rawAssignedUnit);

      // Find existing corporate equipment either by explicit ID (from duplicate guard)
      // or by case-insensitive code / vehicle number match.
      const cleanCorpId = typeof corporateEquipmentId === 'string' && corporateEquipmentId.trim()
        ? corporateEquipmentId.trim()
        : null;

      const corpEquipInclude = {
        currentProject: { select: { id: true, projectCode: true, projectName: true } },
        projectEquipment: {
          select: {
            id: true,
            projectId: true,
            status: true,
            project: { select: { id: true, projectCode: true, projectName: true } },
          },
        },
      };

      let corpEquip = cleanCorpId
        ? await tx.mF_G_Equipment.findUnique({
            where: { id: cleanCorpId },
            include: corpEquipInclude,
          })
        : await tx.mF_G_Equipment.findFirst({
            where: {
              OR: [
                { standardEquipmentNumber: { equals: assignedCode, mode: 'insensitive' } },
                { vehicleNo: { equals: assignedVehicle, mode: 'insensitive' } },
              ],
            },
            include: corpEquipInclude,
          });

      if (corpEquip) {
        const sameSiteEnrollment = corpEquip.projectEquipment.find((pe) => pe.projectId === projectId);
        if (sameSiteEnrollment && sameSiteEnrollment.status === 'active') {
          return {
            status: 409 as const,
            error: `Equipment '${corpEquip.standardEquipmentNumber}' is already enrolled on this site.`,
          };
        }

        const activeOtherSite = corpEquip.projectEquipment.find(
          (pe) => pe.status === 'active' && pe.projectId !== projectId
        )?.project;
        const currentOtherSite =
          corpEquip.currentProjectId && corpEquip.currentProjectId !== projectId
            ? corpEquip.currentProject
            : null;
        const conflictProject = activeOtherSite || currentOtherSite;
        if (conflictProject) {
          return {
            status: 409 as const,
            error: `Equipment '${corpEquip.standardEquipmentNumber}' is currently active at project '${conflictProject.projectCode}' (${conflictProject.projectName}). Request an Equipment Transfer from Head Office instead.`,
          };
        }

        // Available in Corporate Master — update site location and backfill BP if missing
        await tx.mF_G_Equipment.update({
          where: { id: corpEquip.id },
          data: {
            currentProjectId: projectId,
            ...(cleanBpId && !corpEquip.businessPartnerId ? { businessPartnerId: cleanBpId } : {}),
            status: 'active',
          },
        });

        const resolvedOwnerBpId = cleanBpId ?? corpEquip.businessPartnerId ?? null;
        if (resolvedOwnerBpId) {
          await ensurePartnerLinkedToProject(tx, projectId, resolvedOwnerBpId);
        }

        const siteEquip = sameSiteEnrollment
          ? await tx.mF_P_Equipment.update({
              where: { id: sameSiteEnrollment.id },
              data: {
                condition: cleanCondition || corpEquip.condition,
                costRate: numericCost > 0 ? numericCost : Number(corpEquip.costRate ?? 0),
                meterUnitCode: assignedUnit,
                ownerPartnerId: resolvedOwnerBpId,
                status: 'active',
              },
              select: equipmentSelectOptimized,
            })
          : await tx.mF_P_Equipment.create({
              data: {
                projectId,
                corporateEquipmentId: corpEquip.id,
                condition: cleanCondition || corpEquip.condition,
                costRate: numericCost > 0 ? numericCost : Number(corpEquip.costRate ?? 0),
                meterUnitCode: assignedUnit,
                ownerPartnerId: resolvedOwnerBpId,
                status: 'active',
              },
              select: equipmentSelectOptimized,
            });

        return { status: (sameSiteEnrollment ? 200 : 201) as 200 | 201, data: siteEquip };
      }

      // Brand-new equipment (e.g. walk-in external vehicle): persist BP and current site on both layers
      const createdCorp = await tx.mF_G_Equipment.create({
        data: {
          standardEquipmentNumber: assignedCode,
          equipmentName: cleanName,
          vehicleNo: assignedVehicle,
          type: typeof type === 'string' && type.trim() ? type.trim() : null,
          condition: cleanCondition,
          costRate: numericCost,
          unit: assignedUnit,
          businessPartnerId: cleanBpId,
          currentProjectId: projectId,
          status: 'active',
        },
      });

      if (cleanBpId) {
        await ensurePartnerLinkedToProject(tx, projectId, cleanBpId);
      }

      const siteEquip = await tx.mF_P_Equipment.create({
        data: {
          projectId,
          corporateEquipmentId: createdCorp.id,
          condition: cleanCondition,
          costRate: numericCost,
          meterUnitCode: assignedUnit,
          ownerPartnerId: cleanBpId,
          status: 'active',
        },
        select: equipmentSelectOptimized,
      });

      return { status: 201 as const, data: siteEquip };
    });

    if ('error' in outcome) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.status(outcome.status).json(formatEquipment(outcome.data));
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error creating equipment:', error);
    if (error.code === 'P2002') {
      res.status(409).json({ error: 'Equipment already enrolled in this project' });
      return;
    }
    res.status(500).json({ error: 'Failed to create equipment' });
  }
};

// 4. PUT /api/equipment/:id — Update equipment
// Enforces site ownership for non-super-admins and only syncs shared MF_G_EQUIPMENT
// metadata when no other project has this equipment enrolled.
export const updateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const {
      vehicleNo,
      name,
      type,
      condition,
      costRate,
      status,
      primaryUnit,
      businessPartnerId,
    } = req.body || {};

    const existing = await prisma.mF_P_Equipment.findUnique({
      where: { id },
      select: { id: true, projectId: true, corporateEquipmentId: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Equipment not found' });
      return;
    }

    if (
      req.user?.role !== 'super_admin' &&
      req.resolvedProjectId &&
      existing.projectId !== req.resolvedProjectId
    ) {
      res.status(403).json({ error: 'Access denied: Equipment belongs to another project' });
      return;
    }

    let cleanBpId: string | null | undefined;
    if (businessPartnerId !== undefined) {
      cleanBpId =
        typeof businessPartnerId === 'string' && businessPartnerId.trim()
          ? businessPartnerId.trim()
          : null;
      if (cleanBpId) {
        const bp = await prisma.mF_G_BusinessPartner.findUnique({
          where: { id: cleanBpId },
          select: { id: true },
        });
        if (!bp) {
          res.status(400).json({ error: 'Selected Business Partner was not found.' });
          return;
        }
      }
    }

    const data: Record<string, any> = {};
    if (condition !== undefined) {
      data.condition = typeof condition === 'string' && condition.trim().toUpperCase() === 'WET' ? 'WET' : 'DRY';
    }
    if (costRate !== undefined) {
      if (costRate === null || String(costRate).trim() === '') {
        data.costRate = null;
      } else {
        const parsed = Number(String(costRate).replace(/,/g, '').trim());
        if (!Number.isFinite(parsed) || parsed < 0) {
          res.status(400).json({ error: 'Cost rate must be a valid non-negative number' });
          return;
        }
        data.costRate = parsed;
      }
    }
    if (status !== undefined) data.status = status;
    if (cleanBpId !== undefined) data.ownerPartnerId = cleanBpId;

    await prisma.$transaction(async (tx) => {
      if (primaryUnit !== undefined && typeof primaryUnit === 'string' && primaryUnit.trim()) {
        data.meterUnitCode = await resolveOrCreateUnitCode(tx, primaryUnit);
      }

      await tx.mF_P_Equipment.update({
        where: { id },
        data,
      });

      if (cleanBpId) {
        await ensurePartnerLinkedToProject(tx, existing.projectId, cleanBpId);
      }

      const otherSitesCount = await tx.mF_P_Equipment.count({
        where: {
          corporateEquipmentId: existing.corporateEquipmentId,
          projectId: { not: existing.projectId },
        },
      });

      const corpUpdate: Record<string, any> = {};
      if (typeof name === 'string' && name.trim()) corpUpdate.equipmentName = name.trim();
      if (type !== undefined) corpUpdate.type = typeof type === 'string' && type.trim() ? type.trim() : null;
      if (otherSitesCount === 0) {
        if (typeof vehicleNo === 'string' && vehicleNo.trim()) {
          corpUpdate.vehicleNo = vehicleNo.trim().toUpperCase();
        }
        if (cleanBpId !== undefined) {
          corpUpdate.businessPartnerId = cleanBpId;
        }
        if (data.meterUnitCode) corpUpdate.unit = data.meterUnitCode;
        if (data.condition) corpUpdate.condition = data.condition;
        if (data.costRate !== undefined) corpUpdate.costRate = data.costRate;
      }

      if (Object.keys(corpUpdate).length > 0) {
        await tx.mF_G_Equipment.update({
          where: { id: existing.corporateEquipmentId },
          data: corpUpdate,
        });
      }
    });

    const refreshed = await prisma.mF_P_Equipment.findUnique({
      where: { id },
      select: equipmentSelectOptimized,
    });

    res.json(formatEquipment(refreshed));
  } catch (error) {
    console.error('Error updating equipment:', error);
    res.status(500).json({ error: 'Failed to update equipment' });
  }
};

// 5. PATCH /api/equipment/:id/status — Toggle status
export const toggleEquipmentStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const { status } = req.body || {};

    let targetStatus = status;
    if (!targetStatus) {
      const existing = await prisma.mF_P_Equipment.findUnique({ where: { id }, select: { status: true } });
      if (!existing) {
        res.status(404).json({ error: 'Equipment not found' });
        return;
      }
      targetStatus = existing.status === 'active' ? 'inactive' : 'active';
    }

    const updated = await prisma.mF_P_Equipment.update({
      where: { id },
      data: { status: targetStatus },
      select: equipmentSelectOptimized,
    });

    res.json(formatEquipment(updated));
  } catch (error) {
    console.error('Error toggling equipment status:', error);
    res.status(500).json({ error: 'Failed to toggle equipment status' });
  }
};

// 6. DELETE /api/equipment/:id — Delete or soft-deactivate
export const deleteEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);

    const [assignmentsCount, entriesCount] = await Promise.all([
      prisma.mF_OP_DailyEquipmentAssignment.count({ where: { equipmentId: id } }),
      prisma.mF_OP_TimeEntry.count({ where: { equipmentId: id } }),
    ]);

    const totalUsage = assignmentsCount + entriesCount;
    if (totalUsage > 0) {
      await prisma.mF_P_Equipment.update({
        where: { id },
        data: { status: 'inactive' },
      });
      res.json({ message: 'Equipment deactivated successfully (has operational history)' });
      return;
    }

    await prisma.mF_P_Equipment.delete({
      where: { id },
    });

    res.json({ message: 'Equipment deleted successfully' });
  } catch (error) {
    console.error('Error deleting equipment:', error);
    res.status(500).json({ error: 'Failed to delete equipment' });
  }
};

// 7. POST /api/equipment/batch-erp-import — High-speed parallel bulk import into project
export const batchImportErpEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Non-empty items array is required' });
      return;
    }

    const codes = items
      .map((i: any) => (i.standardEquipmentNumber || i.code || i.vehicleNo || '').trim().toUpperCase())
      .filter(Boolean);

    // Pre-fetch matching corporate equipment (with active site enrollments) & units in parallel
    const [existingCorps, allUnits] = await Promise.all([
      codes.length > 0
        ? prisma.mF_G_Equipment.findMany({
            where: {
              OR: [
                { standardEquipmentNumber: { in: codes } },
                { vehicleNo: { in: codes } },
              ],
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
      prisma.mF_G_UnitMaster.findMany({ select: { code: true, name: true } }),
    ]);

    const parseOptionalRate = (raw: unknown): number | null => {
      if (raw === undefined || raw === null) return null;
      const cleaned = String(raw).replace(/,/g, '').trim();
      if (cleaned === '') return null;
      const parsed = Number(cleaned);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    };

    const corpMap = new Map<string, (typeof existingCorps)[0]>();
    for (const c of existingCorps) {
      corpMap.set(c.standardEquipmentNumber.toUpperCase().trim(), c);
      if (c.vehicleNo) {
        corpMap.set(c.vehicleNo.toUpperCase().trim(), c);
      }
    }

    const unitByLower = new Map<string, string>();
    const unitMetaByLower = new Map<string, { code: string; name: string }>();
    for (const u of allUnits) {
      const key = u.code.trim().toLowerCase();
      const prev = unitMetaByLower.get(key);
      const prevDescriptive = prev ? prev.name.trim().toLowerCase() !== prev.code.trim().toLowerCase() : false;
      const curDescriptive = u.name.trim().toLowerCase() !== u.code.trim().toLowerCase();
      if (!prev || (!prevDescriptive && curDescriptive)) {
        unitMetaByLower.set(key, u);
        unitByLower.set(key, u.code);
      }
    }

    // Ensure missing units are created only when no case-insensitive match exists
    const missingUnits = new Map<string, string>();
    for (const item of items) {
      const u = (item.primaryUnit || item.unit || 'Hrs').trim();
      const key = u.toLowerCase();
      if (!unitByLower.has(key) && !missingUnits.has(key)) {
        missingUnits.set(key, u);
      }
    }
    if (missingUnits.size > 0) {
      await Promise.all(
        Array.from(missingUnits.entries()).map(async ([key, u]) => {
          const created = await prisma.mF_G_UnitMaster.upsert({
            where: { code: u },
            update: {},
            create: { code: u, name: u, category: 'meter' },
          });
          unitByLower.set(key, created.code);
        })
      );
    }

    const resolveBatchUnit = (raw: string | undefined | null): string => {
      const trimmed = (raw || 'Hrs').trim();
      return unitByLower.get(trimmed.toLowerCase()) || trimmed;
    };

    // Ensure any corporate equipment that doesn't exist yet is created first
    for (const item of items) {
      const code = (item.standardEquipmentNumber || item.code || item.vehicleNo || '').trim().toUpperCase();
      if (!code) continue;

      let corp = corpMap.get(code);
      if (!corp) {
        const name = item.name || item.equipmentName || code;
        const unit = resolveBatchUnit(item.primaryUnit || item.unit);
        const numericRate = parseOptionalRate(item.costRate) ?? 0;

        const createdCorp = await prisma.mF_G_Equipment.create({
          data: {
            standardEquipmentNumber: code,
            equipmentName: name,
            vehicleNo: item.vehicleNo || code,
            unit,
            costRate: numericRate,
            condition: item.condition || 'DRY',
            type: item.type || null,
            currentProjectId: projectId,
            status: 'active',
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
        });
        corpMap.set(code, createdCorp);
      }
    }

    const errors: Array<{ code: string; reason: string }> = [];

    // High-speed parallel site upserts with cross-site conflict guard & corporate rate preservation
    const upsertPromises = items.map(async (item: any) => {
      const code = (item.standardEquipmentNumber || item.code || item.vehicleNo || '').trim().toUpperCase();
      if (!code) return null;

      const corp = corpMap.get(code);
      if (!corp) return null;

      // Prevent silently double-enrolling equipment currently active at another project site
      const activeOtherSite = corp.projectEquipment.find(
        (pe) => pe.status === 'active' && pe.projectId !== projectId
      )?.project;
      const currentOtherSite =
        corp.currentProjectId && corp.currentProjectId !== projectId ? corp.currentProject : null;
      const conflictProject = activeOtherSite || currentOtherSite;
      if (conflictProject) {
        errors.push({
          code,
          reason: `Equipment '${code}' is currently active at project '${conflictProject.projectCode}' (${conflictProject.projectName}). Use Equipment Transfer instead.`,
        });
        return null;
      }

      const unit = resolveBatchUnit(item.primaryUnit || item.unit || corp.unit);
      // Avoid Number("") === 0 overwriting an existing corporate cost rate
      const explicitRate = parseOptionalRate(item.costRate);
      const numericRate = explicitRate !== null ? explicitRate : Number(corp.costRate ?? 0);

      const site = await prisma.mF_P_Equipment.upsert({
        where: {
          projectId_corporateEquipmentId: {
            projectId,
            corporateEquipmentId: corp.id,
          },
        },
        update: {
          condition: item.condition || corp.condition,
          costRate: numericRate,
          meterUnitCode: unit,
          ownerPartnerId: corp.businessPartnerId ?? undefined,
          status: 'active',
        },
        create: {
          projectId,
          corporateEquipmentId: corp.id,
          condition: item.condition || corp.condition,
          costRate: numericRate,
          meterUnitCode: unit,
          ownerPartnerId: corp.businessPartnerId || null,
          status: 'active',
        },
        select: equipmentSelectOptimized,
      });

      if (!corp.currentProjectId) {
        await prisma.mF_G_Equipment.update({
          where: { id: corp.id },
          data: { currentProjectId: projectId },
        });
      }

      return formatEquipment(site);
    });

    const results = await Promise.all(upsertPromises);
    const imported = results.filter(Boolean);

    res.json({
      success: true,
      count: imported.length,
      importedCount: imported.length,
      items: imported,
      equipment: imported,
      failedCount: errors.length,
      errors,
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error batch importing ERP equipment:', error);
    res.status(500).json({ error: error.message || 'Failed to batch import equipment' });
  }
};

// 8. GET /api/equipment/corporate-master — Catalog from corporate
export const getCorporateEquipmentCatalog = async (_req: Request, res: Response): Promise<void> => {
  try {
    const list = await prisma.mF_G_Equipment.findMany({
      orderBy: { standardEquipmentNumber: 'asc' },
    });
    res.json(list);
  } catch (error) {
    console.error('Error fetching corporate equipment catalog:', error);
    res.status(500).json({ error: 'Failed to fetch corporate equipment catalog' });
  }
};

// 9. POST /api/equipment/corporate-master/batch — Batch sync corporate equipment
export const batchSyncCorporateEquipment = async (req: Request, res: Response): Promise<void> => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Array of items required' });
      return;
    }

    const results = [];
    for (const item of items) {
      const code = (item.standardEquipmentNumber || item.code || item.vehicleNo || '').trim().toUpperCase();
      if (!code) continue;

      let record = await prisma.mF_G_Equipment.findFirst({
        where: { standardEquipmentNumber: code },
      });

      if (record) {
        record = await prisma.mF_G_Equipment.update({
          where: { id: record.id },
          data: {
            equipmentName: item.equipmentName || item.name || code,
            vehicleNo: item.vehicleNo || null,
            condition: item.condition || 'DRY',
            unit: item.unit || 'Hrs',
            dailyRate: item.dailyRate ? Number(item.dailyRate) : 0,
            costRate: item.costRate ? Number(item.costRate) : 0,
            type: item.type || null,
          },
        });
      } else {
        record = await prisma.mF_G_Equipment.create({
          data: {
            standardEquipmentNumber: code,
            equipmentName: item.equipmentName || item.name || code,
            vehicleNo: item.vehicleNo || null,
            condition: item.condition || 'DRY',
            unit: item.unit || 'Hrs',
            dailyRate: item.dailyRate ? Number(item.dailyRate) : 0,
            costRate: item.costRate ? Number(item.costRate) : 0,
            type: item.type || null,
          },
        });
      }
      results.push(record);
    }

    res.json({ success: true, count: results.length });
  } catch (error) {
    console.error('Error batch syncing corporate equipment:', error);
    res.status(500).json({ error: 'Failed to batch sync corporate equipment' });
  }
};

function parseDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
}

// 12. GET /api/equipment/site-pool — List site equipment pool with live status & smart meter
export const getSiteEquipmentPool = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const dateStr = req.query.date as string;
    const targetDate = dateStr ? parseDate(dateStr) : new Date();

    // 1. Get all active equipment allocated to this project
    const equipmentList = await prisma.mF_P_Equipment.findMany({
      where: {
        projectId,
        status: 'active',
      },
      include: {
        corporateEquipment: {
          select: {
            id: true,
            standardEquipmentNumber: true,
            equipmentName: true,
            condition: true,
            unit: true,
            vehicleNo: true,
            type: true,
          },
        },
        meterUnit: true,
      },
      orderBy: {
        corporateEquipment: {
          standardEquipmentNumber: 'asc',
        },
      },
    });

    // 2. Fetch today's assignments on this targetDate to see who is using what
    const todayAssignments = await prisma.mF_OP_DailyEquipmentAssignment.findMany({
      where: {
        dailySheet: {
          projectId,
          date: targetDate,
        },
      },
      select: {
        equipmentId: true,
        dailySheet: {
          select: {
            supervisorId: true,
            status: true,
            supervisor: {
              select: {
                id: true,
                fullName: true,
                username: true,
              },
            },
          },
        },
        dailyLog: {
          select: {
            unitCode: true,
            totalUtilization: true,
            workingHours: true,
            idleHours: true,
            breakdownHours: true,
            initialMeter: true,
            finalMeter: true,
            startMileage: true,
            endMileage: true,
            totalMileage: true,
            status: true,
            activities: {
              select: {
                activityCode: {
                  select: {
                    code: true,
                    description: true,
                  },
                },
                hours: true,
                utilization: true,
              },
            },
          },
        },
      },
    });

    interface EquipmentUsageDetail {
      supervisorName: string;
      supervisorId: string;
      unitCode?: string;
      totalUtilization: number;
      workingHours: number;
      initialMeter?: number;
      finalMeter?: number;
      startMileage?: number;
      endMileage?: number;
      status: string;
      activities: Array<{
        code: string;
        name: string;
        hours: number;
        utilization: number;
      }>;
    }

    // Group today's assignments by equipmentId
    const usageByEquipment = new Map<string, EquipmentUsageDetail[]>();
    for (const asgn of todayAssignments) {
      const list = usageByEquipment.get(asgn.equipmentId) || [];
      const sup = asgn.dailySheet.supervisor;
      const log = asgn.dailyLog;
      const activities = (log?.activities || []).map((a: any) => ({
        code: a.activityCode?.code || '',
        name: a.activityCode?.description || '',
        hours: a.hours ? Number(a.hours) : 0,
        utilization: a.utilization ? Number(a.utilization) : 0,
      }));

      // Determine real status: submitted/approved on dailySheet takes precedence over draft
      const effectiveStatus = (asgn.dailySheet?.status === 'submitted' || asgn.dailySheet?.status === 'approved')
        ? asgn.dailySheet.status
        : (log?.status || 'draft');

      list.push({
        supervisorName: sup?.fullName || sup?.username || 'Supervisor',
        supervisorId: asgn.dailySheet.supervisorId,
        unitCode: log?.unitCode || undefined,
        totalUtilization: log?.totalUtilization ? Number(log.totalUtilization) : 0,
        workingHours: log?.workingHours ? Number(log.workingHours) : 0,
        initialMeter: log?.initialMeter ? Number(log.initialMeter) : undefined,
        finalMeter: log?.finalMeter ? Number(log.finalMeter) : undefined,
        startMileage: log?.startMileage ? Number(log.startMileage) : undefined,
        endMileage: log?.endMileage ? Number(log.endMileage) : undefined,
        status: effectiveStatus,
        activities,
      });
      usageByEquipment.set(asgn.equipmentId, list);
    }

    // 3. For each equipment, find the latest recorded final meter and mileage (for smart handover)
    const latestLogs = await prisma.mF_OP_DailyEquipmentAssignment.findMany({
      where: {
        equipment: { projectId },
        dailyLog: { isNot: null },
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 200,
      select: {
        equipmentId: true,
        dailyLog: {
          select: {
            finalMeter: true,
            endMileage: true,
          },
        },
      },
    });

    const latestMeterMap = new Map<string, number>();
    const latestMileageMap = new Map<string, number>();
    for (const log of latestLogs) {
      if (!latestMeterMap.has(log.equipmentId) && log.dailyLog?.finalMeter) {
        latestMeterMap.set(log.equipmentId, Number(log.dailyLog.finalMeter));
      }
      if (!latestMileageMap.has(log.equipmentId) && log.dailyLog?.endMileage) {
        latestMileageMap.set(log.equipmentId, Number(log.dailyLog.endMileage));
      }
    }

    const pool = equipmentList.map((item) => {
      const corp = item.corporateEquipment || {};
      const primaryUnit = item.meterUnitCode || corp.unit || 'Hrs';
      const usages = usageByEquipment.get(item.id) || [];
      const isInUseToday = usages.length > 0;
      const currentSupervisors = Array.from(new Set(usages.map((u) => u.supervisorName)));

      // Calculate unit-specific aggregates across all supervisors on this equipment today
      let totalLoggedDays = 0;
      let totalLoggedHours = 0;
      let totalLoggedMileage = 0;

      for (const u of usages) {
        // Only count towards capacity if actual work was recorded
        const hasQuantity = (u.totalUtilization > 0) || (u.workingHours > 0);
        if (!hasQuantity) continue;

        const uCode = (u.unitCode || primaryUnit || '').toLowerCase();
        if (uCode === 'days' || uCode === 'day') {
          totalLoggedDays += u.totalUtilization || 0;
        } else if (uCode === 'hrs' || uCode === 'hr' || uCode === 'ex.hrs') {
          totalLoggedHours += (u.workingHours || u.totalUtilization || 0);
        } else if (uCode === 'km') {
          totalLoggedMileage += u.totalUtilization || 0;
        } else {
          // If totalUtilization was logged under Days/mth
          if (u.totalUtilization <= 1.5 && (primaryUnit.toLowerCase() === 'days' || primaryUnit.toLowerCase() === 'mth')) {
            totalLoggedDays += u.totalUtilization;
          } else {
            totalLoggedHours += (u.workingHours || u.totalUtilization || 0);
          }
        }
      }

      // Best starting meter reading:
      // If someone logged today and recorded a final meter, use the latest; otherwise fallback to historical
      const todayFinalMeter = usages.slice().reverse().find((u) => u.finalMeter && u.finalMeter > 0)?.finalMeter;
      const latestMeter = todayFinalMeter ?? latestMeterMap.get(item.id) ?? 0;

      // Best starting mileage reading:
      const todayEndMileage = usages.slice().reverse().find((u) => u.endMileage && u.endMileage > 0)?.endMileage;
      const latestMileage = todayEndMileage ?? latestMileageMap.get(item.id) ?? 0;

      return {
        id: item.id,
        projectId: item.projectId,
        code: corp.standardEquipmentNumber || corp.vehicleNo || item.id,
        vehicleNo: corp.vehicleNo || corp.standardEquipmentNumber || '',
        magaNo: corp.standardEquipmentNumber || '',
        name: corp.equipmentName || '',
        type: corp.type || 'Equipment',
        condition: item.condition || corp.condition || 'DRY',
        primaryUnit,
        availableUnits: [primaryUnit, ...['Hrs', 'Days', 'EX.hrs', 'mth', 'km', 'm2'].filter((u) => u.toLowerCase() !== primaryUnit.toLowerCase())],
        status: item.status || 'active',
        isInUseToday,
        currentSupervisors,
        latestMeter,
        latestMileage,
        totalLoggedDays: Number(totalLoggedDays.toFixed(2)),
        totalLoggedHours: Number(totalLoggedHours.toFixed(1)),
        totalLoggedMileage: Number(totalLoggedMileage.toFixed(1)),
        existingUsages: usages,
      };
    });

    res.json(pool);
  } catch (error) {
    console.error('Error fetching site equipment pool:', error);
    res.status(500).json({ error: 'Failed to fetch site equipment pool' });
  }
};

