import { Router } from 'express';
import { requireAdmin } from '../middleware/authMiddleware';
import {
  chatWithAiAgent,
  generateAiDashboard,
  generateAiDashboardStream,
  getAiStatus,
} from '../controllers/aiController';

const router = Router();

router.use(requireAdmin);

router.get('/status', getAiStatus);
router.post('/chat', chatWithAiAgent);
router.post('/dashboard', generateAiDashboard);
router.post('/dashboard/stream', generateAiDashboardStream);

export default router;
