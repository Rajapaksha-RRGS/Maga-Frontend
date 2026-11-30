import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware';
import {
  getAllActivityCodes,
  getActivityCodeById,
  createActivityCode,
  updateActivityCode,
  deleteActivityCode,
  getCorporateActivityCodesCatalog,
  batchSyncCorporateActivityCodes,
  importActivityCodesFromCorporate,
} from '../controllers/activityCodeController';

const router = Router();

// Corporate Master Catalog Endpoints (Global ERP Data)
router.get('/corporate-master', requireAuth, getCorporateActivityCodesCatalog);
router.post('/corporate-master/batch', requireAdmin, batchSyncCorporateActivityCodes);
router.post('/import-from-corporate', requireAdmin, importActivityCodesFromCorporate);

// Tenant-specific Activity Codes
router.get('/', requireAuth, getAllActivityCodes);
router.get('/:id', requireAuth, getActivityCodeById);
router.post('/', requireAdmin, createActivityCode);
router.put('/:id', requireAdmin, updateActivityCode);
router.delete('/:id', requireAdmin, deleteActivityCode);

export default router;

