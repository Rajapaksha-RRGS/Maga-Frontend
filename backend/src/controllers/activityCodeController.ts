import { Request, Response } from 'express';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId } from '../utils/tenantHelper';
import {
  classifyActivityCode,
  getSubActivityOrigin,
  validateSubActivityCodeFormat,
} from '../utils/activityCodeHelper';

const getParam = (param: string | string[] | undefined): string => {
  if (Array.isArray(param)) return param[0] || '';
  return param || '';
};

// 1. GET /api/activity-codes — List all activity codes scoped to project
export const getAllActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search } = req.query;
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const where: Record<string, any> = { projectId };
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }

    const activityCodes = await prisma.mF_P_ActivityCode.findMany({
      where,
      select: {
        id: true,
        projectId: true,
        code: true,
        description: true,
        unit: true,
        createdAt: true,
        corporateActivityCodeId: true,
        parentActivityId: true,
        isDerived: true,
        corporateActivityCode: {
          select: {
            id: true,
            code: true,
            description: true,
          },
        },
        parentActivity: {
          select: {
            id: true,
            code: true,
            description: true,
          },
        },
        _count: {
          select: {
            derivedActivities: true,
          },
        },
      },
      orderBy: [{ isDerived: 'asc' }, { code: 'asc' }],
    });

    res.json(
      activityCodes.map((ac) => ({
        ...ac,
        subActivityOrigin: getSubActivityOrigin(ac),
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
      select: {
        id: true,
        projectId: true,
        code: true,
        description: true,
        unit: true,
        createdAt: true,
        corporateActivityCodeId: true,
        parentActivityId: true,
        isDerived: true,
        parentActivity: {
          select: {
            id: true,
            code: true,
            description: true,
          },
        },
        corporateActivityCode: {
          select: {
            id: true,
            code: true,
            description: true,
          },
        },
      },
    });

    if (!code) {
      res.status(404).json({ error: 'Activity code not found' });
      return;
    }

    res.json({
      ...code,
      subActivityOrigin: getSubActivityOrigin(code),
    });
  } catch (error) {
    console.error('Error fetching activity code:', error);
    res.status(500).json({ error: 'Failed to fetch activity code' });
  }
};

// 3. POST /api/activity-codes — Create activity code (Standard or Derived Sub-Activity)
export const createActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, description, unit, parentActivityId, isDerived } = req.body || {};
    if (!code) {
      res.status(400).json({ error: 'Code is required' });
      return;
    }

    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const cleanCode = String(code).trim().toUpperCase();

    // If derived, verify parent activity exists in this project and IS a Master Activity (no sub-of-sub!)
    let parentAct: {
      id: string;
      code: string;
      corporateActivityCodeId: string | null;
      unit: string | null;
      isDerived: boolean;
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
          parentActivityId: true,
        },
      });
      if (!parentAct) {
        res.status(404).json({ error: 'Parent activity code not found in this project' });
        return;
      }

      // Strictly block creating a sub-activity under another sub-activity (ERP Master Sub OR Site Sub)
      if (parentAct.isDerived || parentAct.parentActivityId) {
        res.status(400).json({
          error: `Cannot create a sub-activity under "${parentAct.code}" because it is already a sub-activity. Site sub-activities can only be created under a Master Activity code.`,
        });
        return;
      }

      // Strictly block dividing standalone special codes (e.g. ZIDLE, ZOTHE)
      if (classifyActivityCode(parentAct.code).type === 'STANDALONE_SPECIAL') {
        res.status(400).json({
          error: `Cannot create a sub-activity under standalone code "${parentAct.code}". Only standard Master BOQ codes can be subdivided.`,
        });
        return;
      }

      // Enforce locked Master prefix + non-empty suffix
      const fmtCheck = validateSubActivityCodeFormat(parentAct.code, cleanCode);
      if (!fmtCheck.valid) {
        res.status(400).json({ error: fmtCheck.reason });
        return;
      }
    }

    // Check if corporate master has this exact code
    const corpMatch = await prisma.mF_G_ActivityCode.findUnique({
      where: { code: cleanCode },
      select: { id: true, code: true, description: true, unit: true },
    });

    // Prevent site admins from creating a "site custom" sub-activity with the exact same code as an existing ERP Master sub-activity
    if (parentAct && corpMatch) {
      res.status(409).json({
        error: `"${cleanCode}" already exists as an official ERP Master activity code. Please use "Add from ERP Master" to import it instead of creating a site sub-activity.`,
      });
      return;
    }

    // Sub-activities inherit parent corporateActivityCodeId so HO roll-up reports work automatically
    const finalCorpId = corpMatch?.id || parentAct?.corporateActivityCodeId || null;

    const newCode = await prisma.mF_P_ActivityCode.create({
      data: {
        projectId,
        code: cleanCode,
        description: description?.trim() || corpMatch?.description || cleanCode,
        unit: unit?.trim() || corpMatch?.unit || parentAct?.unit || null,
        corporateActivityCodeId: finalCorpId,
        parentActivityId: parentAct ? parentAct.id : null,
        isDerived: Boolean(parentAct || isDerived),
      },
      include: {
        parentActivity: {
          select: { id: true, code: true, description: true },
        },
        corporateActivityCode: {
          select: { id: true, code: true, description: true },
        },
      },
    });

    res.status(201).json({
      ...newCode,
      subActivityOrigin: getSubActivityOrigin(newCode),
    });
  } catch (error: any) {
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
    const { code, description, unit, parentActivityId, isDerived } = req.body || {};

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
      const nextCode = String(code).trim().toUpperCase();
      if (getSubActivityOrigin(existing) === 'SITE_CUSTOM' && existing.parentActivity?.code) {
        const fmtCheck = validateSubActivityCodeFormat(existing.parentActivity.code, nextCode);
        if (!fmtCheck.valid) {
          res.status(400).json({ error: fmtCheck.reason });
          return;
        }
      }
      data.code = nextCode;
    }
    if (description !== undefined) data.description = description?.trim() || null;
    if (unit !== undefined) data.unit = unit?.trim() || null;
    if (parentActivityId !== undefined) {
      if (parentActivityId) {
        const parentAct = await prisma.mF_P_ActivityCode.findFirst({
          where: { id: parentActivityId, projectId: existing.projectId },
          select: { id: true, isDerived: true, parentActivityId: true, code: true },
        });
        if (!parentAct) {
          res.status(404).json({ error: 'Parent activity code not found in this project' });
          return;
        }
        if (parentAct.isDerived || parentAct.parentActivityId) {
          res.status(400).json({
            error: `Cannot link under "${parentAct.code}" because it is already a sub-activity.`,
          });
          return;
        }
      }
      data.parentActivityId = parentActivityId || null;
    }
    if (isDerived !== undefined) data.isDerived = Boolean(isDerived);

    const updated = await prisma.mF_P_ActivityCode.update({
      where: { id },
      data,
      include: {
        parentActivity: {
          select: { id: true, code: true, description: true },
        },
        corporateActivityCode: {
          select: { id: true, code: true, description: true },
        },
      },
    });

    res.json({
      ...updated,
      subActivityOrigin: getSubActivityOrigin(updated),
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

// 5. DELETE /api/activity-codes/:id — Delete activity code
export const deleteActivityCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);

    // Check if derived child activities exist under this activity
    const derivedCount = await prisma.mF_P_ActivityCode.count({
      where: { parentActivityId: id },
    });
    if (derivedCount > 0) {
      res.status(400).json({
        error: `Cannot delete: ${derivedCount} derived sub-activity code(s) exist under this master activity. Delete sub-activities first.`,
      });
      return;
    }

    // Check if labor activity splits or equipment logs reference this activity
    const [splitsCount, equipLogsCount] = await Promise.all([
      prisma.mF_OP_LaborActivitySplit.count({ where: { activityCodeId: id } }),
      prisma.mF_OP_EquipmentDailyLogActivity.count({ where: { activityCodeId: id } }),
    ]);

    const totalUsage = splitsCount + equipLogsCount;
    if (totalUsage > 0) {
      res.status(400).json({
        error: `Cannot delete: ${totalUsage} active record(s) reference this activity code.`,
      });
      return;
    }

    await prisma.mF_P_ActivityCode.delete({
      where: { id },
    });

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

// ── CENTRAL CORPORATE ERP ACTIVITY CATALOG ───────────────────────────────

// 6. GET /api/activity-codes/corporate-master — Catalog from corporate
export const getCorporateActivityCodesCatalog = async (req: Request, res: Response): Promise<void> => {
  try {
    const { search } = req.query;
    const where: Record<string, any> = {};

    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }

    const list = await prisma.mF_G_ActivityCode.findMany({
      where,
      select: {
        id: true,
        code: true,
        description: true,
        unit: true,
        createdAt: true,
      },
      orderBy: { code: 'asc' },
    });

    res.json(list);
  } catch (error) {
    console.error('Error fetching corporate activity codes catalog:', error);
    res.status(500).json({ error: 'Failed to fetch corporate activity codes catalog' });
  }
};

// 7. POST /api/activity-codes/corporate-master/batch — Batch sync corporate activities
export const batchSyncCorporateActivityCodes = async (req: Request, res: Response): Promise<void> => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Array of items required' });
      return;
    }

    const validItems = items.filter((item: any) => item && item.code);
    const BATCH_CHUNK_SIZE = 25;
    const results: any[] = [];

    for (let i = 0; i < validItems.length; i += BATCH_CHUNK_SIZE) {
      const chunk = validItems.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResults = await Promise.all(
        chunk.map(async (item: any) => {
          const cleanCode = String(item.code).trim();
          return prisma.mF_G_ActivityCode.upsert({
            where: { code: cleanCode },
            update: {
              description: item.description?.trim() || cleanCode,
              unit: item.unit?.trim() || null,
            },
            create: {
              code: cleanCode,
              description: item.description?.trim() || cleanCode,
              unit: item.unit?.trim() || null,
            },
          });
        })
      );
      results.push(...chunkResults);
    }

    res.json({ success: true, count: results.length });
  } catch (error) {
    console.error('Error batch syncing corporate activity codes:', error);
    res.status(500).json({ error: 'Failed to batch sync corporate activity codes' });
  }
};

// 8. POST /api/activity-codes/import-from-corporate — Import into site project
export const importActivityCodesFromCorporate = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      req.body.projectId ||
      req.body.tenantId ||
      (await getDefaultTenantId());

    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Array of items required' });
      return;
    }

    const validItems = items.filter((item: any) => item && item.code);
    if (validItems.length === 0) {
      res.status(400).json({ error: 'No valid activity codes provided' });
      return;
    }

    // Step 1: Pre-fetch any Corporate Activity Code IDs from mF_G_ActivityCode in one query
    const codes = validItems.map((item: any) => String(item.code).trim());
    const corporateActivities = await prisma.mF_G_ActivityCode.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true, description: true, unit: true },
    });
    const corpMap = new Map(corporateActivities.map((c) => [c.code.toUpperCase(), c]));

    // Step 2: Separate items into Masters/Standalone vs. Derived Children
    const masterAndStandaloneItems: any[] = [];
    const derivedItems: any[] = [];

    for (const item of validItems) {
      const cleanCode = String(item.code).trim();
      const classification = classifyActivityCode(cleanCode);
      if (classification.type === 'DERIVED_CHILD') {
        derivedItems.push({ item, classification });
      } else {
        masterAndStandaloneItems.push({ item, classification });
      }
    }

    // Step 2.5: Auto-discover Derived Sub-Activities for selected Master Parent activities
    // When a user selects a master activity (e.g. 33-44-17-00), automatically fetch all its child
    // activities (e.g. 33-44-17-00-23, 33-44-17-00-27) from the corporate catalog so they are imported together.
    const masterBaseCodes = masterAndStandaloneItems
      .filter(({ classification }) => classification.type === 'STANDARD_MASTER')
      .map(({ item }) => String(item.code).trim().toUpperCase());

    if (masterBaseCodes.length > 0) {
      const childCorpRecords = await prisma.mF_G_ActivityCode.findMany({
        where: {
          OR: masterBaseCodes.map((base) => ({
            code: { startsWith: base },
          })),
        },
        select: { id: true, code: true, description: true, unit: true },
      });

      const existingDerivedCodes = new Set(
        derivedItems.map(({ item }) => String(item.code).trim().toUpperCase())
      );

      for (const childCorp of childCorpRecords) {
        const cleanChildCode = childCorp.code.trim().toUpperCase();
        const childClassification = classifyActivityCode(cleanChildCode);

        if (
          childClassification.type === 'DERIVED_CHILD' &&
          masterBaseCodes.includes(childClassification.baseCode) &&
          !existingDerivedCodes.has(cleanChildCode)
        ) {
          derivedItems.push({
            item: {
              id: childCorp.id,
              code: childCorp.code,
              description: childCorp.description,
              unit: childCorp.unit,
            },
            classification: childClassification,
          });
          existingDerivedCodes.add(cleanChildCode);
          corpMap.set(cleanChildCode, childCorp);
        }
      }
    }

    const imported: any[] = [];

    // Pre-load all existing site activities to resolve parent IDs quickly
    const existingSiteActivities = await prisma.mF_P_ActivityCode.findMany({
      where: { projectId },
      select: { id: true, code: true, corporateActivityCodeId: true },
    });
    const siteActMap = new Map<string, { id: string; code: string; corporateActivityCodeId: string | null }>(
      existingSiteActivities.map((a) => [a.code.toUpperCase().trim(), a])
    );

    // Pass 1: Upsert all Master Codes (00-00-00-00) and Standalone Special Codes (ZOTHE, ZIDEL, etc.)
    const BATCH_CHUNK_SIZE = 25;
    for (let i = 0; i < masterAndStandaloneItems.length; i += BATCH_CHUNK_SIZE) {
      const chunk = masterAndStandaloneItems.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResults = await Promise.all(
        chunk.map(async ({ item }) => {
          const cleanCode = String(item.code).trim();
          const corp = corpMap.get(cleanCode.toUpperCase());
          const finalCorpId = item.id || corp?.id || null;
          const finalDescription = item.description?.trim() || corp?.description || cleanCode;
          const finalUnit = item.unit?.trim() || corp?.unit || null;

          const saved = await prisma.mF_P_ActivityCode.upsert({
            where: {
              projectId_code: {
                projectId,
                code: cleanCode,
              },
            },
            update: {
              description: finalDescription,
              unit: finalUnit,
              isDerived: false,
              parentActivityId: null,
              ...(finalCorpId ? { corporateActivityCodeId: finalCorpId } : {}),
            },
            create: {
              projectId,
              code: cleanCode,
              description: finalDescription,
              unit: finalUnit,
              isDerived: false,
              parentActivityId: null,
              corporateActivityCodeId: finalCorpId,
            },
            select: {
              id: true,
              code: true,
              description: true,
              unit: true,
              corporateActivityCodeId: true,
            },
          });

          siteActMap.set(saved.code.toUpperCase().trim(), saved);
          return saved;
        })
      );
      imported.push(...chunkResults);
    }

    // Pass 2: Upsert Derived Sub-Activities (00-00-00-00 + Suffix) and link to Parent
    for (let i = 0; i < derivedItems.length; i += BATCH_CHUNK_SIZE) {
      const chunk = derivedItems.slice(i, i + BATCH_CHUNK_SIZE);
      const chunkResults = await Promise.all(
        chunk.map(async ({ item, classification }) => {
          const cleanCode = String(item.code).trim();
          const baseCode = classification.baseCode;
          let parentAct = siteActMap.get(baseCode);

          // If parent doesn't exist yet, auto-create master parent in project
          if (!parentAct) {
            const corpParent = corpMap.get(baseCode);
            const parentDesc = corpParent?.description || `Master Activity ${baseCode}`;
            const parentUnit = corpParent?.unit || item.unit?.trim() || null;
            const parentCorpId = corpParent?.id || null;

            const newParent = await prisma.mF_P_ActivityCode.upsert({
              where: {
                projectId_code: {
                  projectId,
                  code: baseCode,
                },
              },
              update: {},
              create: {
                projectId,
                code: baseCode,
                description: parentDesc,
                unit: parentUnit,
                isDerived: false,
                parentActivityId: null,
                corporateActivityCodeId: parentCorpId,
              },
              select: {
                id: true,
                code: true,
                corporateActivityCodeId: true,
              },
            });
            siteActMap.set(baseCode, newParent);
            parentAct = newParent;
          }

          const corp = corpMap.get(cleanCode.toUpperCase());
          const finalCorpId = item.id || corp?.id || parentAct.corporateActivityCodeId || null;
          const finalDescription = item.description?.trim() || corp?.description || cleanCode;
          const finalUnit = item.unit?.trim() || corp?.unit || null;

          return prisma.mF_P_ActivityCode.upsert({
            where: {
              projectId_code: {
                projectId,
                code: cleanCode,
              },
            },
            update: {
              description: finalDescription,
              unit: finalUnit,
              isDerived: true,
              parentActivityId: parentAct.id,
              ...(finalCorpId ? { corporateActivityCodeId: finalCorpId } : {}),
            },
            create: {
              projectId,
              code: cleanCode,
              description: finalDescription,
              unit: finalUnit,
              isDerived: true,
              parentActivityId: parentAct.id,
              corporateActivityCodeId: finalCorpId,
            },
            select: {
              id: true,
              code: true,
              description: true,
              unit: true,
            },
          });
        })
      );
      imported.push(...chunkResults);
    }

    res.json({
      success: true,
      importedCount: imported.length,
      activities: imported,
    });
  } catch (error) {
    console.error('Error importing activity codes from corporate:', error);
    res.status(500).json({ error: 'Failed to import activity codes' });
  }
};
