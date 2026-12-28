import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../config/prisma';
import '../middleware/tenantMiddleware';
import { getDefaultTenantId, ProjectContextError, resolveStrictProjectId } from '../utils/tenantHelper';

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let pw = '';
  for (let i = 0; i < 8; i++) {
    pw += chars[Math.floor(Math.random() * chars.length)];
  }
  return pw;
}

// 1. GET /api/supervisors/active-site — Fetch supervisor active site project details
export const getSupervisorActiveSite = async (req: Request, res: Response): Promise<void> => {
  try {
    const supervisorId = (req.query.supervisorId as string) || (req.query.userId as string);
    let tenantId = (req.query.tenantId as string);

    // If tenantId is 'GLOBAL' or empty, clear it so it doesn't query id = 'GLOBAL'
    if (!tenantId || tenantId.trim().toUpperCase() === 'GLOBAL') {
      tenantId = '';
    }

    if (!tenantId && supervisorId) {
      const user = await prisma.mF_P_User.findUnique({
        where: { id: supervisorId },
        select: { projectId: true },
      });
      if (user && user.projectId) {
        tenantId = user.projectId;
      }
    }

    if (!tenantId || tenantId.trim().toUpperCase() === 'GLOBAL') {
      const rId = req.resolvedTenantId;
      tenantId = (rId && rId.toUpperCase() !== 'GLOBAL') ? rId : (await getDefaultTenantId());
    }

    // Direct indexed Project lookup — with automatic fallback to default active project
    let project = await prisma.mF_P_Project.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        projectName: true,
        projectCode: true,
        subdomain: true,
        projectManager: true,
        addressCode: true,
        addressLine1: true,
        addressLine2: true,
      },
    });

    if (!project) {
      const fallbackId = await getDefaultTenantId();
      project = await prisma.mF_P_Project.findUnique({
        where: { id: fallbackId },
        select: {
          id: true,
          projectName: true,
          projectCode: true,
          subdomain: true,
          projectManager: true,
          addressCode: true,
          addressLine1: true,
          addressLine2: true,
        },
      });
    }

    if (!project) {
      res.status(404).json({ error: 'Tenant/Site not found' });
      return;
    }

    const activeSite = {
      id: project.id,
      name: project.projectName,
      code: project.projectCode || project.subdomain,
      location: project.addressCode || project.addressLine1 || project.addressLine2 || 'Site Base Office',
      projectManager: project.projectManager ? `Eng. ${project.projectManager}` : 'Eng. Project Lead',
    };

    // Also fetch all active projects for the drawer site switcher (especially for superadmin)
    const allProjects = await prisma.mF_P_Project.findMany({
      where: { status: 'active' },
      select: {
        id: true,
        projectName: true,
        projectCode: true,
        subdomain: true,
        projectManager: true,
        addressCode: true,
        addressLine1: true,
        addressLine2: true,
      },
      orderBy: { projectName: 'asc' },
    });

    const availableSites = allProjects.map((p) => ({
      id: p.id,
      name: p.projectName,
      code: p.projectCode || p.subdomain,
      location: p.addressCode || p.addressLine1 || p.addressLine2 || 'Site Base Office',
      projectManager: p.projectManager ? `Eng. ${p.projectManager}` : 'Eng. Project Lead',
    }));

    res.json({
      activeSite,
      availableSites: availableSites.length > 0 ? availableSites : [activeSite],
    });
  } catch (error) {
    console.error('Error fetching supervisor active site:', error);
    res.status(500).json({ error: 'Failed to fetch supervisor active site' });
  }
};

// 2. GET /api/supervisors — List all supervisors for the project
export const getAllSupervisors = async (req: Request, res: Response): Promise<void> => {
  try {
    const requestedProjectId =
      (req.query.projectId as string) || (req.query.tenantId as string) || '';
    const resolved =
      req.resolvedTenantId && req.resolvedTenantId.toUpperCase() !== 'GLOBAL'
        ? req.resolvedTenantId
        : '';
    const tenantId =
      (req.user?.role === 'super_admin' && requestedProjectId ? requestedProjectId : '') ||
      resolved ||
      requestedProjectId ||
      (await getDefaultTenantId());

    if (!tenantId) {
      res.status(401).json({ message: 'Unauthorized: No tenantId found' });
      return;
    }

    const supervisors = await prisma.mF_P_User.findMany({
      where: {
        projectId: tenantId,
        role: 'supervisor',
      },
      select: {
        id: true,
        fullName: true,
        username: true,
        status: true,
        employeeId: true,
        createdAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Populate linked employee names if any
    const employeeIds = supervisors
      .map((s) => s.employeeId)
      .filter(Boolean) as string[];

    const empMap = new Map<string, string>();
    if (employeeIds.length > 0) {
      const employees = await prisma.mF_P_Employee.findMany({
        where: { id: { in: employeeIds } },
        select: {
          id: true,
          callingName: true,
          corporateEmployee: {
            select: { fullName: true },
          },
        },
      });
      employees.forEach((e) => {
        empMap.set(e.id, e.callingName || e.corporateEmployee?.fullName || '');
      });
    }

    const formatted = supervisors.map((s) => ({
      id: s.id,
      fullName: s.fullName,
      username: s.username,
      status: s.status,
      linkedEmployeeId: s.employeeId || null,
      linkedEmployeeName: s.employeeId ? empMap.get(s.employeeId) || null : null,
      createdAt: s.createdAt,
    }));

    res.json(formatted);
  } catch (error) {
    console.error('Error fetching supervisors:', error);
    res.status(500).json({ message: 'Error fetching supervisors' });
  }
};

// 3. POST /api/supervisors — Create supervisor
export const createSupervisor = async (req: Request, res: Response): Promise<void> => {
  let tenantId = '';
  let cleanUsername = '';

  try {
    const { fullName, username, linkedEmployeeId, employeeId } = req.body || {};
    if (!fullName || !username) {
      res.status(400).json({ message: 'All fields are required' });
      return;
    }

    // Strict project resolution: never silently create a supervisor in the oldest
    // active project (getDefaultTenantId) when super_admin lacks a selected site context.
    tenantId = await resolveStrictProjectId(req);
    cleanUsername = String(username).trim().toLowerCase();
    const cleanFullName = String(fullName).trim();
    const resolvedEmployeeId = linkedEmployeeId || employeeId || null;

    let linkedEmployeeName: string | null = null;
    if (resolvedEmployeeId) {
      const emp = await prisma.mF_P_Employee.findFirst({
        where: { id: resolvedEmployeeId, projectId: tenantId },
        select: {
          callingName: true,
          corporateEmployee: {
            select: { fullName: true },
          },
        },
      });
      if (!emp) {
        res.status(400).json({ message: 'Linked employee does not belong to the selected project' });
        return;
      }
      linkedEmployeeName = emp.callingName || emp.corporateEmployee?.fullName || null;
    }

    const tempPassword = generateTempPassword();
    const hashedPassword = await bcrypt.hash(tempPassword, 10);

    const newSupervisor = await prisma.mF_P_User.create({
      data: {
        projectId: tenantId,
        fullName: cleanFullName,
        username: cleanUsername,
        role: 'supervisor',
        passwordHash: hashedPassword,
        employeeId: resolvedEmployeeId,
        status: 'active',
        mustChangePassword: true,
      },
    });

    res.status(201).json({
      supervisor: {
        id: newSupervisor.id,
        fullName: newSupervisor.fullName,
        username: newSupervisor.username,
        status: newSupervisor.status,
        linkedEmployeeId: newSupervisor.employeeId,
        linkedEmployeeName,
      },
      tempPassword,
      message: 'Supervisor created successfully',
    });
  } catch (error: any) {
    if (error instanceof ProjectContextError) {
      res.status(error.statusCode).json({ message: error.message });
      return;
    }
    console.error('Error creating supervisor:', error);
    if (error.code === 'P2002') {
      // Surface the exact conflicting account (fullName, role, status, project) because
      // admins/inactive users or differently spelled names share the (projectId, username) key.
      const existing = tenantId && cleanUsername
        ? await prisma.mF_P_User.findUnique({
            where: { projectId_username: { projectId: tenantId, username: cleanUsername } },
            select: {
              fullName: true,
              role: true,
              status: true,
              project: { select: { projectCode: true, projectName: true } },
            },
          }).catch(() => null)
        : null;

      const message = existing
        ? `Username "${cleanUsername}" is already used in ${existing.project.projectCode} (${existing.project.projectName}) by "${existing.fullName}" (${existing.role}, ${existing.status}).`
        : 'A user with this username already exists in this project';

      res.status(409).json({ message });
      return;
    }
    res.status(500).json({ message: 'Failed to create supervisor' });
  }
};

// Verifies the target user belongs to the caller's project when the caller is not super_admin.
async function findScopedSupervisor(req: Request, id: string) {
  const existing = await prisma.mF_P_User.findUnique({
    where: { id },
    select: { id: true, projectId: true, fullName: true },
  });
  if (!existing) return { error: { status: 404, message: 'Supervisor not found' } as const };

  if (req.user?.role !== 'super_admin') {
    const callerProjectId = req.resolvedProjectId || req.resolvedTenantId || req.user?.tenantId;
    if (!callerProjectId || existing.projectId !== callerProjectId) {
      return { error: { status: 403, message: 'Access denied: Supervisor belongs to another project' } as const };
    }
  }
  return { existing };
}

// 4. POST /api/supervisors/:id/reset-password — Reset password
export const resetSupervisorPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = (req.params.id as string) || '';
    const scope = await findScopedSupervisor(req, id);
    if (scope.error) {
      res.status(scope.error.status).json({ message: scope.error.message });
      return;
    }

    const tempPassword = generateTempPassword();
    const hashedPassword = await bcrypt.hash(tempPassword, 10);

    const update = await prisma.mF_P_User.update({
      where: { id },
      data: {
        passwordHash: hashedPassword,
        mustChangePassword: true,
      },
    });

    res.json({
      message: 'Password reset successfully',
      tempPassword,
      name: update.fullName,
    });
  } catch (error: any) {
    console.error('Error resetting supervisor password:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ message: 'Supervisor not found' });
      return;
    }
    res.status(500).json({ message: 'Error resetting supervisor password' });
  }
};

// 5. PATCH /api/supervisors/:id/status — Toggle status
export const updateSupervisorStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = (req.params.id as string) || '';
    const scope = await findScopedSupervisor(req, id);
    if (scope.error) {
      res.status(scope.error.status).json({ message: scope.error.message });
      return;
    }

    const { status } = req.body || {};

    const update = await prisma.mF_P_User.update({
      where: { id },
      data: { status: status || 'inactive' },
    });

    res.json(update);
  } catch (error: any) {
    console.error('Error updating supervisor status:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ message: 'Supervisor not found' });
      return;
    }
    res.status(500).json({ message: 'Error updating supervisor status' });
  }
};

// 6. DELETE /api/supervisors/:id — Delete or deactivate supervisor
export const deleteSupervisor = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = (req.params.id as string) || '';
    const scope = await findScopedSupervisor(req, id);
    if (scope.error) {
      res.status(scope.error.status).json({ message: scope.error.message });
      return;
    }

    // Check if supervisor has operational records (daily sheets or recorded time entries)
    const sheetsCount = await prisma.mF_OP_DailySheet.count({ where: { supervisorId: id } });
    const entriesCount = await prisma.mF_OP_TimeEntry.count({ where: { recordedById: id } });

    if (sheetsCount > 0 || entriesCount > 0) {
      // Soft-delete / deactivate to preserve audit trail and foreign key integrity
      await prisma.mF_P_User.update({
        where: { id },
        data: { status: 'inactive' },
      });
      res.json({ message: 'Supervisor deactivated successfully (retained due to existing daily sheet records)' });
      return;
    }

    await prisma.mF_P_User.delete({
      where: { id },
    });

    res.json({ message: 'Supervisor deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting supervisor:', error);
    if (error.code === 'P2025') {
      res.status(404).json({ message: 'Supervisor not found' });
      return;
    }
    res.status(500).json({ message: 'Failed to delete supervisor' });
  }
};
