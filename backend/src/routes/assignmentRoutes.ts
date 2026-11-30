import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware';
import {
  getDailySheetStatusesForDate,
  getAssignmentsForDate,
  getRecentGangSummaries,
  getSupervisorPastGangs,
  assignEmployees,
  unassignEmployee,
  copyGangsFromDate,
  getOperatorAssignmentsForDate,
  assignOperators,
  unassignOperator,
  copyOperatorGangsFromDate,
  getEquipmentAssignmentsForDate,
  assignEquipment,
  unassignEquipment,
  copyEquipmentGangsFromDate,
  getStandbyPoolForDate,
} from '../controllers/assignmentController';

const router = Router();
router.use(requireAuth);

// ── Daily Sheet Lock Statuses ─────────────────────────────────────────
router.get('/sheet-statuses', getDailySheetStatusesForDate);

// ── Standby Pool ──────────────────────────────────────────────────────
router.get('/standby-pool', getStandbyPoolForDate);

// ── Operator Assignments ─────────────────────────────────────────────
router.get('/operator', getOperatorAssignmentsForDate);
router.post('/operator', assignOperators);
router.post('/operator/copy', copyOperatorGangsFromDate);
router.delete('/operator/:id', unassignOperator);

// ── Equipment Assignments ────────────────────────────────────────────
router.get('/equipment', getEquipmentAssignmentsForDate);
router.post('/equipment', assignEquipment);
router.post('/equipment/copy', copyEquipmentGangsFromDate);
router.delete('/equipment/:id', unassignEquipment);

// ── Labour Assignments ───────────────────────────────────────────────
router.get('/', getAssignmentsForDate);
router.get('/recent-gangs', getRecentGangSummaries);
router.get('/supervisor-past-gangs', getSupervisorPastGangs);
router.post('/', assignEmployees);
router.post('/copy', copyGangsFromDate);
router.delete('/:id', unassignEmployee);

export default router;

