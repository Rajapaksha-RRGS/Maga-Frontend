// backend/src/middleware/authMiddleware.ts
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthPayload {
  userId: string;
  tenantId: string;
  role: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: JWT_SECRET environment variable must be set in production');
  }
  return secret || 'supersecret';
}

function authenticateAndEnforceTenant(req: Request, res: Response): AuthPayload | null {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return null;
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getJwtSecret()) as AuthPayload;
    req.user = decoded;

    // Enforce tenant isolation: non-super_admin users cannot access another project's data
    if (decoded.role !== 'super_admin') {
      if (req.resolvedTenantId && req.resolvedTenantId !== decoded.tenantId) {
        res.status(403).json({ error: 'Access denied: Cross-tenant access forbidden' });
        return null;
      }
      if (!req.resolvedTenantId && decoded.tenantId && decoded.tenantId !== 'GLOBAL') {
        req.resolvedTenantId = decoded.tenantId;
        req.resolvedProjectId = decoded.tenantId;
      }
    }

    return decoded;
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return null;
  }
}

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  const decoded = authenticateAndEnforceTenant(req, res);
  if (decoded) next();
};

export const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
  const decoded = authenticateAndEnforceTenant(req, res);
  if (!decoded) return;

  if (decoded.role !== 'admin' && decoded.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied: Admin privilege required' });
    return;
  }
  next();
};

export const requireSuperAdmin = (req: Request, res: Response, next: NextFunction): void => {
  const decoded = authenticateAndEnforceTenant(req, res);
  if (!decoded) return;

  if (decoded.role !== 'super_admin') {
    res.status(403).json({ error: 'Access denied: Super Admin privilege required' });
    return;
  }
  next();
};
