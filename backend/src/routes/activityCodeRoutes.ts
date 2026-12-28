import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware';
import {
  getAllActivityCodes,
  getActivityCodeById,
  createActivityCode,
  updateActivityCode,
  updateActivityCodeStatus,
  deleteActivityCode,
  getCorporateActivityCodesCatalog,
  batchSyncCorporateActivityCodes,
  importActivityCodesFromCorporate,
  downloadActivityCodeTemplate,
  previewActivityCodeExcel,
  commitActivityCodeExcel,
  downloadActivityCodeErrorReport,
  getActivityImportBatches,
} from '../controllers/activityCodeController';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

// Corporate Master Catalog Endpoints (Pure 00-00-00-00 Master + Standalone)
router.get('/corporate-master', requireAuth, getCorporateActivityCodesCatalog);
router.post('/corporate-master/batch', requireAdmin, batchSyncCorporateActivityCodes);
router.post('/import-from-corporate', requireAdmin, importActivityCodesFromCorporate);

// Monitoring Dept Excel Import (Strict ALL-OR-NOTHING) & Audit History
router.get('/excel/template', requireAuth, downloadActivityCodeTemplate);
router.post('/excel/preview', requireAdmin, upload.single('file'), previewActivityCodeExcel);
router.post('/excel/commit', requireAdmin, upload.single('file'), commitActivityCodeExcel);
router.post('/excel/error-report', requireAdmin, downloadActivityCodeErrorReport);
router.get('/import-batches', requireAdmin, getActivityImportBatches);

// Project-specific Activity Codes (MF_L_ACTIVITY_CODE)
router.get('/', requireAuth, getAllActivityCodes);
router.get('/:id', requireAuth, getActivityCodeById);
router.post('/', requireAdmin, createActivityCode);
router.put('/:id', requireAdmin, updateActivityCode);
router.patch('/:id/status', requireAdmin, updateActivityCodeStatus);
router.delete('/:id', requireAdmin, deleteActivityCode);

export default router;
