import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware';
import {
  getAllEquipment,
  getEquipmentById,
  checkDuplicateEquipment,
  createEquipment,
  updateEquipment,
  toggleEquipmentStatus,
  deleteEquipment,
  batchImportErpEquipment,
  getCorporateEquipmentCatalog,
  batchSyncCorporateEquipment,
  getSiteEquipmentPool,
} from '../controllers/equipmentController';

const router = Router();

router.get('/corporate-master', requireAuth, getCorporateEquipmentCatalog);
router.post('/corporate-master/batch', requireAdmin, batchSyncCorporateEquipment);
router.get('/site-pool', requireAuth, getSiteEquipmentPool);
router.get('/check-duplicate', requireAuth, checkDuplicateEquipment);
router.get('/', requireAuth, getAllEquipment);
router.get('/:id', requireAuth, getEquipmentById);
router.post('/', requireAdmin, createEquipment);
router.post('/batch-erp-import', requireAdmin, batchImportErpEquipment);
router.put('/:id', requireAdmin, updateEquipment);
router.patch('/:id/status', requireAdmin, toggleEquipmentStatus);
router.delete('/:id', requireAdmin, deleteEquipment);

export default router;

