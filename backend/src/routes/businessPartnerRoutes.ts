import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/authMiddleware';
import {
  getAllBusinessPartners,
  getBusinessPartnerById,
  getNextBusinessPartnerCode,
  createBusinessPartner,
  updateBusinessPartner,
  deleteBusinessPartner,
  toggleBusinessPartnerStatus,
  getCorporateBusinessPartnersCatalog,
  getPendingBusinessPartners,
  approveBusinessPartner,
  rejectBusinessPartner,
  assignBusinessPartnerToSite,
  unassignBusinessPartnerFromSite,
} from '../controllers/businessPartnerController';

const router = Router();

// Routes
router.get('/pending', requireAdmin, getPendingBusinessPartners);
router.get('/corporate-master', requireAuth, getCorporateBusinessPartnersCatalog);
router.get('/next-code', requireAdmin, getNextBusinessPartnerCode);
router.post('/assign-site', requireAdmin, assignBusinessPartnerToSite);
router.delete('/:id/site-assignment', requireAdmin, unassignBusinessPartnerFromSite);
router.get('/', requireAuth, getAllBusinessPartners);
router.get('/:id', requireAuth, getBusinessPartnerById);
router.post('/', requireAdmin, createBusinessPartner);
router.put('/:id', requireAdmin, updateBusinessPartner);
router.post('/:id/approve', requireAdmin, approveBusinessPartner);
router.post('/:id/reject', requireAdmin, rejectBusinessPartner);
router.patch('/:id/status', requireAdmin, toggleBusinessPartnerStatus);
router.delete('/:id', requireAdmin, deleteBusinessPartner);

export default router;
