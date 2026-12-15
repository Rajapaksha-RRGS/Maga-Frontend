import { Router, Request, Response, NextFunction } from 'express';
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
import multer from 'multer';
import { parseTimesheetPhoto } from '../controllers/photoScanController';

const router = Router();
router.use(requireAuth);

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPG, PNG, and WebP images are supported.'));
    }
  },
});

const handlePhotoUpload = (req: Request, res: Response, next: NextFunction) => {
  photoUpload.single('image')(req, res, (err: any) => {
    if (err) {
      res.status(400).json({ error: err?.message || 'Image upload failed.' });
      return;
    }
    next();
  });
};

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

// Photo scan route (Gemini Vision auto-fill)
router.post('/parse-photo', handlePhotoUpload, parseTimesheetPhoto);

export default router;

