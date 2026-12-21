import { Router } from 'express';
import { requireAdmin } from '../middleware/authMiddleware';
import {
  applyTimeCardAdjustments,
  listTimeCardAdjustments,
  previewTimeCardAdjustments,
  reverseTimeCardAdjustment,
  reverseTimeCardAdjustmentBatch,
} from '../controllers/timeCardAdjustmentController';

const router = Router();

// Only Admin / Super Admin can view, preview, apply, or reverse Time Card adjustments
router.use(requireAdmin);

router.get('/adjustments', listTimeCardAdjustments);
router.post('/adjustments/preview', previewTimeCardAdjustments);
router.post('/adjustments', applyTimeCardAdjustments);
router.post('/adjustments/batch/:batchId/reverse', reverseTimeCardAdjustmentBatch);
router.post('/adjustments/:id/reverse', reverseTimeCardAdjustment);

export default router;
