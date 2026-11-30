import { Router, Request, Response, NextFunction } from 'express';
import {
  getAllTenants,
  getTenantById,
  getTenantBySubdomain,
  registerTenant,
  updateTenant,
  updateTenantStatus,
  resetTenantAdminPassword,
  getCorporateProjectsCatalog,
  updateEquipmentAssignMode,
  updatePoolModes,
  updateMealSettings,
} from '../controllers/tenantController';
import { getSiteEquipmentPool } from '../controllers/equipmentController';
import { getSiteEmployeePool } from '../controllers/employeeController';
import { requireAuth, requireAdmin, requireSuperAdmin } from '../middleware/authMiddleware';

const router = Router();

const enforceTenantParam = (req: Request, res: Response, next: NextFunction): void => {
  if (req.user && req.user.role !== 'super_admin' && req.params.id && String(req.params.id) !== req.user.tenantId) {
    res.status(403).json({ error: 'Access denied: Cross-tenant access forbidden' });
    return;
  }
  next();
};

router.get('/corporate-projects', requireAuth, getCorporateProjectsCatalog);
router.get('/', requireSuperAdmin, getAllTenants);
router.post('/register', requireSuperAdmin, registerTenant);
router.get('/by-subdomain/:subdomain', getTenantBySubdomain);
router.get('/:id', requireAuth, enforceTenantParam, getTenantById);
router.put('/:id', requireAdmin, enforceTenantParam, updateTenant);
router.patch('/:id/status', requireAdmin, enforceTenantParam, updateTenantStatus);
router.patch('/:id/equipment-mode', requireAdmin, enforceTenantParam, updateEquipmentAssignMode);
router.patch('/:id/pool-modes', requireAdmin, enforceTenantParam, updatePoolModes);
router.patch('/:id/meal-settings', requireAdmin, enforceTenantParam, updateMealSettings);
router.post('/:id/reset-admin-password', requireAdmin, enforceTenantParam, resetTenantAdminPassword);

// Aliases for Site Resource Pools scoped under /api/tenants/:id/
router.get('/:id/equipment-pool', requireAuth, enforceTenantParam, (req, res) => {
  const id = String(req.params.id);
  req.resolvedProjectId = id;
  req.resolvedTenantId = id;
  req.query.projectId = id;
  return getSiteEquipmentPool(req, res);
});
router.get('/:id/labor-pool', requireAuth, enforceTenantParam, (req, res) => {
  const id = String(req.params.id);
  req.resolvedProjectId = id;
  req.resolvedTenantId = id;
  req.query.projectId = id;
  req.query.type = 'labor';
  return getSiteEmployeePool(req, res);
});
router.get('/:id/operator-pool', requireAuth, enforceTenantParam, (req, res) => {
  const id = String(req.params.id);
  req.resolvedProjectId = id;
  req.resolvedTenantId = id;
  req.query.projectId = id;
  req.query.type = 'operator';
  return getSiteEmployeePool(req, res);
});

export default router;
