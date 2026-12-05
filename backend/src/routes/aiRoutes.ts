import { Router } from 'express';
import { requireAdmin } from '../middleware/authMiddleware';
import { chatWithAiAgent, generateAiDashboard, getAiStatus } from '../controllers/aiController';

const router = Router();

router.use(requireAdmin);

router.get('/status', getAiStatus);
router.post('/chat', chatWithAiAgent);
router.post('/dashboard', generateAiDashboard);

export default router;
