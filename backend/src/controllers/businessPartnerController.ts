import { Request, Response } from 'express';
import crypto from 'crypto';
import prisma from '../config/prisma';
import { getDefaultTenantId, ProjectContextError, resolveStrictProjectId } from '../utils/tenantHelper';
import {
  buildDirectRegistrationBpExcelBuffer,
  type DirectRegistrationBpExportRow,
} from '../utils/hoExcelBuilder';
import { sendDirectRegistrationBpHOEmail } from '../services/emailService';

// Helper to extract string param safely
const getParam = (param: string | string[] | undefined): string => {
  if (Array.isArray(param)) return param[0] || '';
  return param || '';
};

const partnerSelectOptimized = {
  id: true,
  code: true,
  name: true,
  type: true,
  contactPerson: true,
  phone: true,
  email: true,
  rating: true,
  nicNo: true,
  brNumber: true,
  documentUrl: true,
  isDirectRegistered: true,
  hoEmailSentAt: true,
  registeredProjectId: true,
  address: true,
  city: true,
  country: true,
  status: true,
  createdAt: true,
  _count: {
    select: {
      employees: true,
      equipment: true,
    },
  },
};

// 1. GET /api/business-partners — List all business partners
export const getAllBusinessPartners = async (req: Request, res: Response): Promise<void> => {
  try {
    const { status, search, type } = req.query;

    const where: Record<string, any> = {};
    if (status && typeof status === 'string' && status !== 'all') {
      where.status = status;
    }
    if (type && typeof type === 'string' && type !== 'all' && type.trim()) {
      const types = type
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      if (types.length === 1) {
        where.type = { equals: types[0], mode: 'insensitive' };
      } else if (types.length > 1) {
        where.OR = [
          ...(where.OR || []),
          ...types.map((t) => ({ type: { equals: t, mode: 'insensitive' } })),
        ];
      }
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { code: { contains: q, mode: 'insensitive' } },
        { contactPerson: { contains: q, mode: 'insensitive' } },
      ];
    }

    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string);

    const isCorporateScope =
      req.query.scope === 'corporate' ||
      req.query.all === 'true' ||
      currentProjectId === 'superadmin' ||
      currentProjectId === 'GLOBAL';

    let siteWorkerCounts: Record<string, number> = {};
    let siteEquipmentCounts: Record<string, number> = {};

    if (currentProjectId && currentProjectId !== 'superadmin' && currentProjectId !== 'GLOBAL') {
      try {
        const siteCounts = await prisma.mF_P_Employee.groupBy({
          by: ['businessPartnerId'],
          where: {
            projectId: currentProjectId,
            status: 'active',
            businessPartnerId: { not: null },
          },
          _count: { id: true },
        });
        siteCounts.forEach((sc) => {
          if (sc.businessPartnerId) {
            siteWorkerCounts[sc.businessPartnerId] = sc._count.id;
          }
        });
      } catch (err) {
        console.warn('Could not compute siteWorkerCounts:', err);
      }

      try {
        const siteEqCounts = await prisma.mF_P_Equipment.groupBy({
          by: ['ownerPartnerId'],
          where: {
            projectId: currentProjectId,
            status: 'active',
            ownerPartnerId: { not: null },
          },
          _count: { id: true },
        });
        siteEqCounts.forEach((sc) => {
          if (sc.ownerPartnerId) {
            siteEquipmentCounts[sc.ownerPartnerId] = sc._count.id;
          }
        });
      } catch (err) {
        console.warn('Could not compute siteEquipmentCounts:', err);
      }

      // In Site Admin context (not corporate scope), filter strictly to this site's partners
      if (!isCorporateScope) {
        try {
          const assignedRows: any[] = await prisma.$queryRawUnsafe(
            `SELECT "business_partner_id" FROM "MF_L_BUSINESS_PARTNER" WHERE "project_id" = $1 AND "status" != 'deleted'`,
            currentProjectId
          );
          const sitePartnerIds = new Set<string>(assignedRows.map((r) => r.business_partner_id));

          // Also include partners who currently have active workers or equipment on this site
          Object.keys(siteWorkerCounts).forEach((id) => sitePartnerIds.add(id));
          Object.keys(siteEquipmentCounts).forEach((id) => sitePartnerIds.add(id));

          // Also include walk-in registrations pending approval
          const pendingPartners = await prisma.mF_G_BusinessPartner.findMany({
            where: { status: 'pending_approval' },
            select: { id: true },
          });
          pendingPartners.forEach((p) => sitePartnerIds.add(p.id));

          where.id = { in: Array.from(sitePartnerIds) };
        } catch (err) {
          console.warn('Could not filter by site partner IDs:', err);
        }
      }
    }

    const partners = await prisma.mF_G_BusinessPartner.findMany({
      where,
      select: partnerSelectOptimized,
      orderBy: { code: 'asc' },
    });

    const formatted = partners.map((p) => {
      const workerCount = siteWorkerCounts[p.id] || 0;
      const equipmentCount = siteEquipmentCounts[p.id] || 0;
      const isActiveOnSite = workerCount > 0 || equipmentCount > 0;
      return {
        ...p,
        employeeCount: p._count.employees,
        equipmentCount: p._count.equipment,
        siteWorkerCount: workerCount,
        siteEquipmentCount: equipmentCount,
        isActiveOnSite,
      };
    });

    res.json(formatted);
  } catch (error) {
    console.error('Error fetching business partners:', error);
    res.status(500).json({ error: 'Failed to fetch business partners' });
  }
};

// 2. GET /api/business-partners/:id — Get single business partner by ID
export const getBusinessPartnerById = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const partner = await prisma.mF_G_BusinessPartner.findUnique({
      where: { id },
      select: partnerSelectOptimized,
    });

    if (!partner) {
      res.status(404).json({ error: 'Business partner not found' });
      return;
    }

    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string);

    let siteWorkerCount = 0;
    let siteEquipmentCount = 0;

    if (currentProjectId && currentProjectId !== 'superadmin' && currentProjectId !== 'GLOBAL') {
      try {
        siteWorkerCount = await prisma.mF_P_Employee.count({
          where: { projectId: currentProjectId, status: 'active', businessPartnerId: id },
        });
        siteEquipmentCount = await prisma.mF_P_Equipment.count({
          where: { projectId: currentProjectId, status: 'active', ownerPartnerId: id },
        });
      } catch (err) {
        console.warn('Could not compute site counts for partner:', err);
      }
    }

    res.json({
      ...partner,
      employeeCount: partner._count.employees,
      equipmentCount: partner._count.equipment,
      siteWorkerCount,
      siteEquipmentCount,
      isActiveOnSite: Boolean(siteWorkerCount > 0 || siteEquipmentCount > 0),
    });
  } catch (error) {
    console.error('Error fetching business partner:', error);
    res.status(500).json({ error: 'Failed to fetch business partner' });
  }
};

// 3. GET /api/business-partners/next-code — Get next available BP code
export const getNextBusinessPartnerCode = async (_req: Request, res: Response): Promise<void> => {
  try {
    const regularPartners = await prisma.mF_G_BusinessPartner.findMany({
      where: { code: { startsWith: 'BP1' } },
      select: { code: true },
    });

    let maxBp = 1001000;
    for (const p of regularPartners) {
      const num = parseInt(p.code.replace(/[^0-9]/g, ''), 10);
      if (!isNaN(num) && num > maxBp) maxBp = num;
    }

    const nextCode = `BP${maxBp + 1}`;
    res.json({ nextCode });
  } catch (error) {
    console.error('Error getting next code:', error);
    res.status(500).json({ error: 'Failed to generate next code' });
  }
};

// 4. POST /api/business-partners — Create business partner
export const createBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      code,
      name,
      contactPerson,
      phone,
      email,
      status,
      type,
      nicNo,
      businessEntityIdentifier,
      address,
      city,
      country,
      brNumber,
      documentUrl,
      isSiteWalkIn,
      isDirectSiteRegister,
    } = req.body || {};

    const cleanName = String(name || '').trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Company or Subcontractor name is required' });
      return;
    }

    const cleanBr = brNumber?.trim();

    // Check if partner with same BR Number already exists to prevent duplicate entries
    if (cleanBr) {
      const existingBr = await prisma.mF_G_BusinessPartner.findFirst({
        where: { brNumber: { equals: cleanBr, mode: 'insensitive' } },
        select: partnerSelectOptimized,
      });
      if (existingBr) {
        res.status(409).json({
          error: `A Business Partner with BR Number "${cleanBr}" is already enrolled (${existingBr.name} - ${existingBr.code}).`,
          existingPartner: {
            ...existingBr,
            employeeCount: existingBr._count.employees,
            equipmentCount: existingBr._count.equipment,
          },
        });
        return;
      }
    }

    const isDirectWalkIn = Boolean(isSiteWalkIn || isDirectSiteRegister || status === 'pending_approval');
    // Direct site registrations are immediately active so external labors can be registered & time cards created without waiting for Super Admin approval.
    const cleanStatus = isDirectWalkIn ? 'active' : (status || 'active');
    let cleanCode = code ? String(code).trim().toUpperCase() : '';

    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string) ||
      req.body?.projectId;
    const validSiteProjectId =
      currentProjectId && currentProjectId !== 'superadmin' && currentProjectId !== 'GLOBAL'
        ? currentProjectId
        : null;

    if (!cleanCode) {
      if (isDirectWalkIn) {
        const tmpPartners = await prisma.mF_G_BusinessPartner.findMany({
          where: { code: { startsWith: 'BP-TMP-' } },
          select: { code: true },
        });
        let maxTmp = 0;
        for (const p of tmpPartners) {
          const num = parseInt(p.code.replace(/[^0-9]/g, ''), 10);
          if (!isNaN(num) && num > maxTmp) maxTmp = num;
        }
        let nextTmpNum = maxTmp + 1;
        cleanCode = `BP-TMP-${String(nextTmpNum).padStart(4, '0')}`;
        while (await prisma.mF_G_BusinessPartner.findUnique({ where: { code: cleanCode } })) {
          nextTmpNum++;
          cleanCode = `BP-TMP-${String(nextTmpNum).padStart(4, '0')}`;
        }
      } else {
        const regularPartners = await prisma.mF_G_BusinessPartner.findMany({
          where: { code: { startsWith: 'BP1' } },
          select: { code: true },
        });
        let maxBp = 1001000;
        for (const p of regularPartners) {
          const num = parseInt(p.code.replace(/[^0-9]/g, ''), 10);
          if (!isNaN(num) && num > maxBp) maxBp = num;
        }
        let nextBpNum = maxBp + 1;
        cleanCode = `BP${nextBpNum}`;
        while (await prisma.mF_G_BusinessPartner.findUnique({ where: { code: cleanCode } })) {
          nextBpNum++;
          cleanCode = `BP${nextBpNum}`;
        }
      }
    }

    const partner = await prisma.mF_G_BusinessPartner.create({
      data: {
        code: cleanCode,
        name: cleanName,
        type: type ? String(type).trim() : null,
        nicNo: (nicNo || businessEntityIdentifier)?.trim() || null,
        brNumber: brNumber?.trim() || null,
        documentUrl: documentUrl?.trim() || null,
        isDirectRegistered: isDirectWalkIn,
        hoEmailSentAt: null,
        registeredProjectId: isDirectWalkIn ? validSiteProjectId : null,
        address: address?.trim() || null,
        city: city?.trim() || null,
        country: country?.trim() || 'Sri Lanka',
        contactPerson: contactPerson?.trim() || null,
        phone: phone?.trim() || null,
        email: email?.trim() || null,
        status: cleanStatus,
      },
      select: partnerSelectOptimized,
    });

    if (validSiteProjectId) {
      try {
        const linkId = crypto.randomUUID();
        await prisma.$executeRawUnsafe(
          `INSERT INTO "MF_L_BUSINESS_PARTNER" ("id", "project_id", "business_partner_id", "status")
           VALUES ($1, $2, $3, 'active')
           ON CONFLICT ("project_id", "business_partner_id") DO NOTHING`,
          linkId,
          validSiteProjectId,
          partner.id
        );
      } catch (linkErr) {
        console.warn('Could not associate new partner with current site:', linkErr);
      }
    }

    res.status(201).json({
      ...partner,
      employeeCount: 0,
      equipmentCount: 0,
      siteWorkerCount: 0,
      siteEquipmentCount: 0,
      isActiveOnSite: false,
    });
  } catch (error: any) {
    console.error('Error creating business partner:', error);
    if (error.code === 'P2002') {
      res.status(409).json({ error: `Business Partner with code ${req.body?.code || 'specified'} already exists` });
      return;
    }
    res.status(500).json({ error: 'Failed to create business partner' });
  }
};

// 5. PUT /api/business-partners/:id — Update business partner
export const updateBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const {
      code,
      name,
      contactPerson,
      phone,
      email,
      status,
      type,
      nicNo,
      businessEntityIdentifier,
      address,
      city,
      country,
      brNumber,
      documentUrl,
    } = req.body || {};

    const existing = await prisma.mF_G_BusinessPartner.findUnique({
      where: { id },
      select: { id: true, code: true, name: true, isDirectRegistered: true, hoEmailSentAt: true },
    });
    if (!existing) {
      res.status(404).json({ error: 'Business partner not found' });
      return;
    }

    let nextOfficialCode: string | undefined;
    if (code !== undefined) {
      const normalizedNext = String(code || '').trim().toUpperCase();
      const currentCodeUpper = existing.code.trim().toUpperCase();
      if (normalizedNext !== currentCodeUpper) {
        const isCurrentTemp = /-TMP-/i.test(currentCodeUpper) || /^BP-TMP/i.test(currentCodeUpper);
        if (!isCurrentTemp) {
          res.status(403).json({
            error: 'Only temporary (BP-TMP) partner codes can be replaced by Site Admin. Permanent corporate codes are managed by Head Office.',
          });
          return;
        }
        if (!normalizedNext) {
          res.status(400).json({ error: 'Official Business Partner Code cannot be empty.' });
          return;
        }
        if (/-TMP-/i.test(normalizedNext) || /^BP-TMP/i.test(normalizedNext)) {
          res.status(400).json({ error: 'Please enter the official permanent Business Partner Code from Head Office (not a TMP code).' });
          return;
        }
        if (!/^[A-Z0-9][A-Z0-9_-]{1,29}$/.test(normalizedNext)) {
          res.status(400).json({ error: 'Invalid Business Partner Code format. Use letters, numbers, "-" or "_" without spaces.' });
          return;
        }
        const duplicate = await prisma.mF_G_BusinessPartner.findFirst({
          where: {
            code: { equals: normalizedNext, mode: 'insensitive' },
            id: { not: id },
          },
          select: { id: true, code: true, name: true },
        });
        if (duplicate) {
          res.status(409).json({
            error: `Business Partner Code ${normalizedNext} is already assigned to ${duplicate.name} (${duplicate.code}).`,
          });
          return;
        }
        nextOfficialCode = normalizedNext;
      }
    }

    const partner = await prisma.mF_G_BusinessPartner.update({
      where: { id },
      data: {
        ...(nextOfficialCode ? { code: nextOfficialCode } : {}),
        ...(name !== undefined ? { name: name.trim() } : {}),
        type: type !== undefined ? (type ? String(type).trim() : null) : undefined,
        nicNo: (nicNo !== undefined || businessEntityIdentifier !== undefined) ? ((nicNo || businessEntityIdentifier)?.trim() || null) : undefined,
        brNumber: brNumber !== undefined ? (brNumber?.trim() || null) : undefined,
        documentUrl: documentUrl !== undefined ? (documentUrl?.trim() || null) : undefined,
        address: address !== undefined ? (address?.trim() || null) : undefined,
        city: city !== undefined ? (city?.trim() || null) : undefined,
        country: country !== undefined ? (country?.trim() || 'Sri Lanka') : undefined,
        contactPerson: contactPerson !== undefined ? (contactPerson?.trim() || null) : undefined,
        phone: phone !== undefined ? (phone?.trim() || null) : undefined,
        email: email !== undefined ? (email?.trim() || null) : undefined,
        status: status || undefined,
      },
      select: partnerSelectOptimized,
    });

    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string);

    let siteWorkerCount = 0;
    let siteEquipmentCount = 0;

    if (currentProjectId && currentProjectId !== 'superadmin' && currentProjectId !== 'GLOBAL') {
      try {
        siteWorkerCount = await prisma.mF_P_Employee.count({
          where: { projectId: currentProjectId, status: 'active', businessPartnerId: id },
        });
        siteEquipmentCount = await prisma.mF_P_Equipment.count({
          where: { projectId: currentProjectId, status: 'active', ownerPartnerId: id },
        });
      } catch (err) {
        console.warn('Could not compute site counts for partner:', err);
      }
    }

    res.json({
      ...partner,
      employeeCount: partner._count.employees,
      equipmentCount: partner._count.equipment,
      siteWorkerCount,
      siteEquipmentCount,
      isActiveOnSite: Boolean(siteWorkerCount > 0 || siteEquipmentCount > 0),
    });
  } catch (error: any) {
    console.error('Error updating business partner:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Business partner not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to update business partner' });
  }
};

// 6. DELETE /api/business-partners/:id — Delete business partner
export const deleteBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);

    // Check if any employees or equipment are linked
    const linkedEmployees = await prisma.mF_P_Employee.count({
      where: { businessPartnerId: id },
    });
    const linkedCorpEmployees = await prisma.mF_G_Employee.count({
      where: { corporateBusinessPartnerId: id },
    });
    const linkedEquipment = await prisma.mF_P_Equipment.count({
      where: { ownerPartnerId: id },
    });
    const linkedCorpEquipment = await prisma.mF_G_Equipment.count({
      where: { businessPartnerId: id },
    });

    const totalEq = linkedEquipment + linkedCorpEquipment;
    if (linkedEmployees > 0 || linkedCorpEmployees > 0 || totalEq > 0) {
      res.status(400).json({
        error: `Cannot delete: ${linkedEmployees + linkedCorpEmployees} employee(s) and ${totalEq} equipment unit(s) are assigned to this Business Partner.`,
      });
      return;
    }

    await prisma.mF_G_BusinessPartner.delete({
      where: { id },
    });

    res.json({ message: 'Business partner deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting business partner:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Business partner not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to delete business partner' });
  }
};

// 7. PATCH /api/business-partners/:id/status — Toggle status
export const toggleBusinessPartnerStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const { status } = req.body || {};

    if (!status || !['active', 'inactive'].includes(status)) {
      res.status(400).json({ error: 'Valid status ("active" | "inactive") is required' });
      return;
    }

    const partner = await prisma.mF_G_BusinessPartner.update({
      where: { id },
      data: { status },
      select: partnerSelectOptimized,
    });

    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string);

    let siteWorkerCount = 0;
    let siteEquipmentCount = 0;

    if (currentProjectId && currentProjectId !== 'superadmin' && currentProjectId !== 'GLOBAL') {
      try {
        siteWorkerCount = await prisma.mF_P_Employee.count({
          where: { projectId: currentProjectId, status: 'active', businessPartnerId: id },
        });
        siteEquipmentCount = await prisma.mF_P_Equipment.count({
          where: { projectId: currentProjectId, status: 'active', ownerPartnerId: id },
        });
      } catch (err) {
        console.warn('Could not compute site counts for partner:', err);
      }
    }

    res.json({
      ...partner,
      employeeCount: partner._count.employees,
      equipmentCount: partner._count.equipment,
      siteWorkerCount,
      siteEquipmentCount,
      isActiveOnSite: Boolean(siteWorkerCount > 0 || siteEquipmentCount > 0),
    });
  } catch (error: any) {
    console.error('Error toggling business partner status:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ error: 'Business partner not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to update status' });
  }
};

// 8. GET /api/business-partners/catalog — Catalog for dropdowns/pickers
export const getCorporateBusinessPartnersCatalog = async (_req: Request, res: Response): Promise<void> => {
  try {
    const list = await prisma.mF_G_BusinessPartner.findMany({
      where: { status: 'active' },
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        contactPerson: true,
        phone: true,
        rating: true,
        status: true,
      },
      orderBy: { code: 'asc' },
    });
    res.json(list);
  } catch (error) {
    console.error('Error fetching corporate business partners catalog:', error);
    res.status(500).json({ error: 'Failed to fetch corporate business partners catalog' });
  }
};

// ── Smart Duplicate Check & Head Office Excel Email Dispatch ─────────────────

function buildAbsoluteBpDocUrl(req: Request, rawUrl?: string | null): string | null {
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

// 9. GET /api/business-partners/check-duplicate?brNumber=...&name=...
export const checkDuplicateBusinessPartner = async (req: Request, res: Response): Promise<void> => {
  try {
    const brNumber = String(req.query.brNumber || '').trim();
    const name = String(req.query.name || '').trim();

    if (!brNumber && name.length < 3) {
      res.json({ matches: [] });
      return;
    }

    const orClauses: any[] = [];
    if (brNumber) {
      orClauses.push({ brNumber: { equals: brNumber, mode: 'insensitive' } });
    }
    if (name.length >= 3) {
      orClauses.push({ name: { contains: name, mode: 'insensitive' } });
    }

    const matches = await prisma.mF_G_BusinessPartner.findMany({
      where: { OR: orClauses },
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        brNumber: true,
        nicNo: true,
        contactPerson: true,
        phone: true,
        status: true,
      },
      take: 5,
      orderBy: { name: 'asc' },
    });

    res.json({
      matches: matches.map((m) => ({
        ...m,
        matchReason:
          brNumber && m.brNumber && m.brNumber.toLowerCase() === brNumber.toLowerCase()
            ? 'brNumber'
            : 'name',
      })),
    });
  } catch (error) {
    console.error('Error checking duplicate business partner:', error);
    res.status(500).json({ error: 'Failed to check duplicate business partner' });
  }
};

function resolveBpRecipientEmail(): { email: string; envKey: string } {
  const dedicated = (process.env.HO_BP_EMAIL || '').trim();
  if (dedicated) return { email: dedicated, envKey: 'HO_BP_EMAIL' };
  const fallback = (process.env.HO_EXTERNAL_LABOR_EMAIL || '').trim();
  if (fallback) return { email: fallback, envKey: 'HO_EXTERNAL_LABOR_EMAIL' };
  return { email: '', envKey: 'HO_BP_EMAIL' };
}

// 10. GET /api/business-partners/ho-dispatch-pending — Unsent direct-registered BPs for current site
export const getPendingHoDispatchBusinessPartners = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (await getDefaultTenantId());

    const [project, partners] = await Promise.all([
      prisma.mF_P_Project.findUnique({
        where: { id: projectId },
        select: { id: true, projectCode: true, projectName: true },
      }),
      prisma.mF_G_BusinessPartner.findMany({
        where: {
          isDirectRegistered: true,
          hoEmailSentAt: null,
          OR: [
            { registeredProjectId: projectId },
            { registeredProjectId: null },
          ],
        },
        select: partnerSelectOptimized,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const workerCounts = partners.length
      ? await prisma.mF_P_Employee.groupBy({
          by: ['businessPartnerId'],
          where: {
            projectId,
            businessPartnerId: { in: partners.map((p) => p.id) },
          },
          _count: { id: true },
        })
      : [];

    const countByBpId = new Map<string, number>();
    for (const row of workerCounts) {
      if (row.businessPartnerId) countByBpId.set(row.businessPartnerId, row._count.id);
    }

    const unsentWorkerCounts = partners.length
      ? await prisma.mF_P_Employee.groupBy({
          by: ['businessPartnerId'],
          where: {
            projectId,
            businessPartnerId: { in: partners.map((p) => p.id) },
            corporateEmployee: { isDirectRegistered: true, hoEmailSentAt: null },
          },
          _count: { id: true },
        })
      : [];

    const unsentCountByBpId = new Map<string, number>();
    for (const row of unsentWorkerCounts) {
      if (row.businessPartnerId) unsentCountByBpId.set(row.businessPartnerId, row._count.id);
    }

    const { email, envKey } = resolveBpRecipientEmail();

    const items = partners.map((bp) => ({
      id: bp.id,
      code: bp.code,
      name: bp.name,
      type: bp.type || 'subcontractor',
      brNumber: bp.brNumber || null,
      nicNo: bp.nicNo || null,
      contactPerson: bp.contactPerson || null,
      phone: bp.phone || null,
      email: bp.email || null,
      address: bp.address || null,
      city: bp.city || null,
      documentUrl: buildAbsoluteBpDocUrl(req, bp.documentUrl),
      registeredAt: bp.createdAt,
      siteWorkerCount: countByBpId.get(bp.id) || 0,
      unsentLinkedWorkerCount: unsentCountByBpId.get(bp.id) || 0,
      projectCode: project?.projectCode || 'SITE',
      projectName: project?.projectName || 'Project Site',
    }));

    res.json({
      items,
      total: items.length,
      config: {
        bpEmailConfigured: Boolean(email),
        bpEmailEnvKey: envKey,
        smtpConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
      },
    });
  } catch (error: any) {
    console.error('Error fetching pending HO dispatch business partners:', error);
    res.status(500).json({ error: error?.message || 'Failed to fetch pending Head Office BP records' });
  }
};

// 11. POST /api/business-partners/send-to-ho — Email unsent direct-registered BPs as Excel attachment
export const sendDirectRegisteredBusinessPartnersToHO = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);

    const requestedIds = Array.isArray(req.body?.partnerIds)
      ? req.body.partnerIds.map((id: any) => String(id || '').trim()).filter(Boolean)
      : [];

    const { email: recipientEmail, envKey } = resolveBpRecipientEmail();
    if (!recipientEmail) {
      res.status(500).json({
        success: false,
        error: 'Neither HO_BP_EMAIL nor HO_EXTERNAL_LABOR_EMAIL is configured in backend environment (.env).',
      });
      return;
    }

    const [project, submitter, partners] = await Promise.all([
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
      prisma.mF_G_BusinessPartner.findMany({
        where: {
          isDirectRegistered: true,
          hoEmailSentAt: null,
          ...(requestedIds.length > 0 ? { id: { in: requestedIds } } : {}),
          OR: [
            { registeredProjectId: projectId },
            { registeredProjectId: null },
          ],
        },
        select: partnerSelectOptimized,
        orderBy: { code: 'asc' },
      }),
    ]);

    if (partners.length === 0) {
      res.status(400).json({ error: 'No unsent direct-registered Business Partners found to send to Head Office.' });
      return;
    }

    const workerCounts = await prisma.mF_P_Employee.groupBy({
      by: ['businessPartnerId'],
      where: {
        projectId,
        businessPartnerId: { in: partners.map((p) => p.id) },
      },
      _count: { id: true },
    });
    const countByBpId = new Map<string, number>();
    for (const row of workerCounts) {
      if (row.businessPartnerId) countByBpId.set(row.businessPartnerId, row._count.id);
    }

    const projInfo = {
      projectCode: project?.projectCode || 'SITE',
      projectName: project?.projectName || 'Project Site',
    };
    const now = new Date();
    const dateStamp = now.toISOString().split('T')[0];

    const exportRows: DirectRegistrationBpExportRow[] = partners.map((bp) => ({
      projectCode: projInfo.projectCode,
      projectName: projInfo.projectName,
      code: bp.code,
      name: bp.name,
      type: bp.type,
      brNumber: bp.brNumber,
      nicNo: bp.nicNo,
      contactPerson: bp.contactPerson,
      phone: bp.phone,
      email: bp.email,
      address: bp.address,
      city: bp.city,
      registeredAt: bp.createdAt,
      siteWorkerCount: countByBpId.get(bp.id) || 0,
      documentUrl: buildAbsoluteBpDocUrl(req, bp.documentUrl),
    }));

    const excelBuffer = await buildDirectRegistrationBpExcelBuffer({
      projectCode: projInfo.projectCode,
      projectName: projInfo.projectName,
      rows: exportRows,
      generatedAt: now,
    });
    const excelFilename = `${projInfo.projectCode}_Business_Partners_${dateStamp}.xlsx`;

    const emailOutcome = await sendDirectRegistrationBpHOEmail({
      to: recipientEmail,
      projectCode: projInfo.projectCode,
      projectName: projInfo.projectName,
      recordCount: partners.length,
      excelFilename,
      excelBuffer,
      submittedBy: submitter?.fullName || submitter?.username || undefined,
      previewRows: exportRows.map((r) => ({
        code: r.code,
        name: r.name,
        brNumber: r.brNumber,
        contactPerson: r.contactPerson,
        phone: r.phone,
        siteWorkerCount: r.siteWorkerCount,
      })),
    });

    if (!emailOutcome.success) {
      res.status(500).json({
        success: false,
        error: emailOutcome.error || 'Failed to send Business Partners email to Head Office.',
      });
      return;
    }

    await prisma.mF_G_BusinessPartner.updateMany({
      where: { id: { in: partners.map((p) => p.id) } },
      data: { hoEmailSentAt: now },
    });

    res.json({
      success: true,
      sentCount: partners.length,
      mock: emailOutcome.mock,
      envKey,
      message: `Successfully emailed ${partners.length} Business Partner(s) to Head Office.`,
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('Error sending direct-registered BPs to HO:', error);
    res.status(500).json({ error: error?.message || 'Failed to send Business Partners to Head Office' });
  }
};

// 12. POST /api/business-partners/assign-site — Assign partner(s) to this site
export const assignBusinessPartnerToSite = async (req: Request, res: Response): Promise<void> => {
  try {
    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string) ||
      req.body?.projectId;

    if (!currentProjectId || currentProjectId === 'superadmin' || currentProjectId === 'GLOBAL') {
      res.status(400).json({ error: 'Valid site project ID is required' });
      return;
    }

    const { partnerId, partnerIds } = req.body || {};
    const ids: string[] = Array.isArray(partnerIds) ? partnerIds : partnerId ? [partnerId] : [];

    if (ids.length === 0) {
      res.status(400).json({ error: 'At least one business partner ID is required' });
      return;
    }

    let assignedCount = 0;
    for (const pId of ids) {
      const linkId = crypto.randomUUID();
      await prisma.$executeRawUnsafe(
        `INSERT INTO "MF_L_BUSINESS_PARTNER" ("id", "project_id", "business_partner_id", "status")
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT ("project_id", "business_partner_id") DO UPDATE SET "status" = 'active'`,
        linkId,
        currentProjectId,
        pId
      );
      assignedCount++;
    }

    res.json({
      success: true,
      count: assignedCount,
      message: `Successfully assigned ${assignedCount} partner(s) to this site.`,
    });
  } catch (error) {
    console.error('Error assigning partner to site:', error);
    res.status(500).json({ error: 'Failed to assign partner to site' });
  }
};

// 13. DELETE /api/business-partners/:id/site-assignment — Unassign partner from this site
export const unassignBusinessPartnerFromSite = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = getParam(req.params.id);
    const currentProjectId =
      req.resolvedProjectId ||
      req.resolvedTenantId ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.headers['x-tenant-id'] as string);

    if (!currentProjectId || currentProjectId === 'superadmin' || currentProjectId === 'GLOBAL') {
      res.status(400).json({ error: 'Valid site project ID is required' });
      return;
    }

    // Check if partner has active employees or equipment on this site
    const activeEmployees = await prisma.mF_P_Employee.count({
      where: { projectId: currentProjectId, businessPartnerId: id, status: 'active' },
    });
    const activeEquipment = await prisma.mF_P_Equipment.count({
      where: { projectId: currentProjectId, ownerPartnerId: id, status: 'active' },
    });

    if (activeEmployees > 0 || activeEquipment > 0) {
      res.status(400).json({
        error: `Cannot remove partner: this partner currently has ${activeEmployees} active worker(s) and ${activeEquipment} active equipment assigned on this site.`,
      });
      return;
    }

    await prisma.$executeRawUnsafe(
      `DELETE FROM "MF_L_BUSINESS_PARTNER" WHERE "project_id" = $1 AND "business_partner_id" = $2`,
      currentProjectId,
      id
    );

    res.json({ success: true, message: 'Partner removed from this site successfully' });
  } catch (error) {
    console.error('Error unassigning partner from site:', error);
    res.status(500).json({ error: 'Failed to remove partner from site' });
  }
};

