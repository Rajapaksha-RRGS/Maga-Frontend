import { Router } from 'express';
import {
  getAssignedEmployees,
  checkInEmployee,
  checkOutEmployee,
  assignActivityBulk,
  getTimeEntries,
  submitDay,
  getDayStatus,
  getApprovalOverview,
  approveTimeEntries,
  rejectTimeEntries,
  adminAdjustWorkerTimeEntry,
  adminAdjustEquipmentLog,
  getOperatorEntries,
  saveOperatorEntry,
  saveBulkOperatorEntries,
  saveBulkEquipmentLogs,
  saveBulkLaborTimeEntries,
  getUsualTimePairsHandler,
} from '../controllers/timeEntryController';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware';

const router = Router();
router.use(requireAuth);

// Routes
router.get('/assigned', getAssignedEmployees);
router.get('/usual-times', getUsualTimePairsHandler);
router.get('/', getTimeEntries);
router.post('/check-in', checkInEmployee);
router.post('/check-out', checkOutEmployee);
router.post('/assign-activity', assignActivityBulk);
router.post('/labor/bulk', saveBulkLaborTimeEntries);
router.post('/submit', submitDay);
router.get('/day-status', getDayStatus);

// Approval & Admin Adjustment routes (protected with authorization)
router.get('/approval-overview', requireAdmin, getApprovalOverview);
router.post('/approve', requireAdmin, approveTimeEntries);
router.post('/reject', requireAdmin, rejectTimeEntries);
router.post('/admin-adjust', requireAdmin, adminAdjustWorkerTimeEntry);
router.post('/admin-adjust-equipment', requireAdmin, adminAdjustEquipmentLog);

// Operator routes
router.get('/operators', getOperatorEntries);
router.post('/operators', saveOperatorEntry);
router.post('/operators/bulk', saveBulkOperatorEntries);

// Equipment log routes
router.post('/equipment/bulk', saveBulkEquipmentLogs);

export default router;

