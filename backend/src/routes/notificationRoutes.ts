import { Router } from 'express';
import { requireAdmin } from '../middleware/authMiddleware';
import { getSiteAdminNotifications } from '../controllers/notificationController';

const router = Router();

router.get('/site-admin', requireAdmin, getSiteAdminNotifications);

export default router;
