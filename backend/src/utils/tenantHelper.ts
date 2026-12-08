import type { Request } from 'express';
import prisma from '../config/prisma';

export class ProjectContextError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'ProjectContextError';
  }
}

/**
 * Returns the first active project ID when explicitly requested for non-mutation fallback previews.
 * Throws instead of silently creating a dummy PRJ001 project.
 */
export const getDefaultTenantId = async (): Promise<string> => {
  const project = await prisma.mF_P_Project.findFirst({
    where: { status: 'active' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (project) return project.id;

  throw new ProjectContextError(400, 'No active project found. Please configure a project first.');
};

export const getDefaultProjectId = getDefaultTenantId;

/**
 * Resolves projectId strictly for operational time-entry requests:
 * 1. Uses middleware-verified `req.resolvedProjectId` / `req.resolvedTenantId`.
 * 2. If a non-GLOBAL raw projectId/tenantId was supplied but could not be verified -> 404.
 * 3. For super_admin ('GLOBAL') without an explicit project, derives projectId from `supervisorId` if provided.
 * 4. Otherwise throws 400 ProjectContextError instead of silently writing to an arbitrary project.
 */
export async function resolveStrictProjectId(
  req: Request,
  supervisorId?: unknown
): Promise<string> {
  if (req.resolvedProjectId || req.resolvedTenantId) {
    return (req.resolvedProjectId || req.resolvedTenantId)!;
  }

  const rawSupplied = [
    req.headers['x-tenant-id'],
    req.headers['x-project-id'],
    req.query?.projectId,
    req.query?.tenantId,
    req.body?.projectId,
    req.body?.tenantId,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .find((v) => v.length > 0 && v.toUpperCase() !== 'GLOBAL');

  if (rawSupplied) {
    throw new ProjectContextError(404, `Project "${rawSupplied}" was not found.`);
  }

  const cleanSupId = typeof supervisorId === 'string' ? supervisorId.trim() : '';
  if (cleanSupId) {
    const sup = await prisma.mF_P_User.findUnique({
      where: { id: cleanSupId },
      select: { projectId: true },
    });
    if (sup?.projectId) {
      return sup.projectId;
    }
  }

  throw new ProjectContextError(400, 'Project/site context (projectId or supervisorId) is required.');
}
