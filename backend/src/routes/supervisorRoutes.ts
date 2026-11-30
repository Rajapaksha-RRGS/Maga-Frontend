import { Router } from "express";
import { requireAuth, requireAdmin } from "../middleware/authMiddleware";
import {
  getAllSupervisors,
  getSupervisorActiveSite,
  createSupervisor,
  resetSupervisorPassword,
  updateSupervisorStatus,
  deleteSupervisor,
} from "../controllers/supervisorController";

const router: Router = Router();

router.get('/active-site', requireAuth, getSupervisorActiveSite);
router.get('/', requireAuth, getAllSupervisors);
router.post('/', requireAdmin, createSupervisor);

// Password reset endpoints (support both conventions)
router.put('/:id/resetPassword', requireAdmin, resetSupervisorPassword);
router.post('/:id/reset-password', requireAdmin, resetSupervisorPassword);
router.put('/:id/reset-password', requireAdmin, resetSupervisorPassword);

// Status update endpoints (support both conventions)
router.put('/:id/updateStatus', requireAdmin, updateSupervisorStatus);
router.patch('/:id/status', requireAdmin, updateSupervisorStatus);
router.put('/:id/status', requireAdmin, updateSupervisorStatus);

// Delete supervisor
router.delete('/:id', requireAdmin, deleteSupervisor);

export default router;