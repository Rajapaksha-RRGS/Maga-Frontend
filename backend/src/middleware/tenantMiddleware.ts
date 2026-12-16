import { Request, Response, NextFunction } from 'express';
import prisma from '../config/prisma';

declare global {
  namespace Express {
    interface Request {
      resolvedTenantId?: string;
      resolvedProjectId?: string;
    }
  }
}

const TENANT_CACHE_TTL_MS = 60_000;
const tenantResolutionCache = new Map<string, { projectId: string; expiresAt: number }>();

export function invalidateTenantResolutionCache(projectId?: string): void {
  if (!projectId) {
    tenantResolutionCache.clear();
    return;
  }
  for (const [key, entry] of tenantResolutionCache.entries()) {
    if (entry.projectId === projectId) {
      tenantResolutionCache.delete(key);
    }
  }
}

export const resolveTenantMiddleware = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  if (req.path.includes('/auth/')) {
    return next();
  }

  try {
    const rawId =
      (req.headers['x-tenant-id'] as string) ||
      (req.headers['x-project-id'] as string) ||
      (req.query.projectId as string) ||
      (req.query.tenantId as string) ||
      (req.body && req.body.tenantId) ||
      (req.body && req.body.projectId);

    if (rawId && typeof rawId === 'string' && rawId.trim()) {
      const clean = rawId.trim();
      const cacheKey = clean.toLowerCase();
      const now = Date.now();
      const cached = tenantResolutionCache.get(cacheKey);

      let projectId: string | null = null;
      if (cached && cached.expiresAt > now) {
        projectId = cached.projectId;
      } else {
        const project = await prisma.mF_P_Project.findFirst({
          where: {
            OR: [
              { id: clean },
              { subdomain: { equals: clean, mode: 'insensitive' } },
              { projectCode: { equals: clean, mode: 'insensitive' } },
              { projectCode: { equals: `PRJ${clean}`, mode: 'insensitive' } },
            ],
          },
          select: { id: true },
        });
        if (project) {
          projectId = project.id;
          if (tenantResolutionCache.size > 500) {
            tenantResolutionCache.clear();
          }
          tenantResolutionCache.set(cacheKey, {
            projectId: project.id,
            expiresAt: now + TENANT_CACHE_TTL_MS,
          });
        }
      }

      if (projectId) {
        req.resolvedTenantId = projectId;
        req.resolvedProjectId = projectId;
        if (req.query) req.query.tenantId = projectId;
        if (req.body && typeof req.body === 'object') req.body.tenantId = projectId;
      }
    }
    next()
  } catch (error) {
    console.error('Error in resolveTenantMiddleware:', error);
    next();
  }
};
