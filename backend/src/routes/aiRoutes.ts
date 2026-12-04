import { Router } from 'express';
import { requireAdmin } from '../middleware/authMiddleware';
import { chatWithAiAgent, getAiStatus } from '../controllers/aiController';

const router = Router();

router.use(requireAdmin);

router.get('/status', getAiStatus);
router.post('/chat', chatWithAiAgent);

export default router;
