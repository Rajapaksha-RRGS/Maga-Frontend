import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware';
import {
  getDayTypes,
  getCalendarMonth,
  setCalendarDay,
  batchSetCalendarDays,
  getCalendarEvents,
  setCalendarEvents,
  getSupervisorReminders,
} from '../controllers/calendarController';

const router = Router();

router.get('/day-types', requireAuth, getDayTypes);
router.get('/', requireAuth, getCalendarMonth);
router.post('/set-day', requireAdmin, setCalendarDay);
router.post('/batch-set', requireAdmin, batchSetCalendarDays);
router.get('/events', requireAuth, getCalendarEvents);
router.post('/events', requireAdmin, setCalendarEvents);
router.get('/supervisor-reminders', requireAuth, getSupervisorReminders);

export default router;
