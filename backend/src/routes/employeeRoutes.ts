import { Router } from 'express';
import {
  getAllEmployees,
  getEmployeeById,
  createEmployee,
  batchDirectRegisterEmployees,
  updateEmployee,
  updateEmployeeStatus,
  resignEmployee,
  deleteEmployee,
  getCrossTenantEmployeeStatus,
  lookupEmployeesByNic,
  transferEmployee,
  getCorporateEmployeesCatalog,
  getSiteEmployeePool,
  batchEnrollEmployees,
  getPendingHoDispatchEmployees,
  sendDirectRegisteredEmployeesToHO,
  getCurrentProjectTradeRates,
  upsertCurrentProjectTradeRates,
  upsertSupplyAndForingTradeRate,
  UpdateInternalTreadeRate
  
} from '../controllers/employeeController';
import { requireAuth, requireAdmin, requireSuperAdmin } from '../middleware/authMiddleware';

const router = Router();

// Direct Registration Head Office Excel Email Dispatch (Admin)
router.get('/ho-dispatch-pending', requireAdmin, getPendingHoDispatchEmployees);
router.post('/send-to-ho', requireAdmin, sendDirectRegisteredEmployeesToHO);

// Cross-tenant & Transfer routes (catalog is open for read; mutations require admin)
router.get('/corporate-master', requireAuth, getCorporateEmployeesCatalog);
router.post('/nic-lookup', requireAdmin, lookupEmployeesByNic);
router.post('/cross-tenant-status', requireAuth, getCrossTenantEmployeeStatus);
router.post('/transfer', requireSuperAdmin, transferEmployee);

// Standard routes matching frontend expectations
router.get('/trade-rates', requireAuth, getCurrentProjectTradeRates);
router.put('/trade-rates', requireAdmin, upsertCurrentProjectTradeRates);
router.put('/internal-trade-rates',requireAdmin,UpdateInternalTreadeRate);
router.put('/supply-trade-rates',requireAdmin,upsertSupplyAndForingTradeRate);
router.get('/site-pool', requireAuth, getSiteEmployeePool);
router.get('/', requireAuth, getAllEmployees);
router.get('/:id', requireAuth, getEmployeeById);
router.post('/batch-enroll', requireAdmin, batchEnrollEmployees);
router.post('/batch-direct-register', requireAdmin, batchDirectRegisterEmployees);
router.post('/', requireAdmin, createEmployee);
router.put('/:id', requireAdmin, updateEmployee);
router.patch('/:id/status', requireAdmin, updateEmployeeStatus);
router.post('/:id/resign', requireAdmin, resignEmployee);
router.delete('/:id', requireAdmin, deleteEmployee);

export default router;
