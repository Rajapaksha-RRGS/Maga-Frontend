import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireAdmin, requireSuperAdmin } from '../middleware/authMiddleware';
import {
  getCorporateStats,
  getCorporateTransfers,
  createCorporateTransfer,
  requestCorporateTransfer,
  getPendingCorporateTransfers,
  approveCorporateTransfer,
  rejectCorporateTransfer,
  updateCorporateTransferEffectiveDate,
  getPendingHrTransferDispatch,
  sendTransfersToHR,
  verifyTransferApprovalToken,
  approveTransferByToken,
  rejectTransferByToken,
  getCorporateEmployees,
  createCorporateEmployee,
  updateCorporateEmployee,
  bulkImportCorporateEmployees,
  getCorporateUnits,
  getCorporateEquipment,
  createCorporateEquipment,
  updateCorporateEquipment,
  bulkImportCorporateEquipment,
  createCorporateEquipmentTransfer,
  getCorporateEquipmentTransfers,
  getCorporateTradeGroups,
  createCorporateTradeGroup,
  updateCorporateTradeGroup,
  bulkImportCorporateTradeGroups,
  deleteCorporateTradeGroup,
  getProjectTradeRates,
  upsertProjectTradeRates,
  upsertProjectSupplyTradeRates,
  updateProjectInternalTradeRates,
  getCorporateBusinessPartners,
  createCorporateBusinessPartner,
  updateCorporateBusinessPartner,
  deleteCorporateBusinessPartner,
  bulkImportCorporateBusinessPartners,
  getCorporateActivityCodes,
  exportCorporateActivityCodes,
  createCorporateActivityCode,
  updateCorporateActivityCode,
  deleteCorporateActivityCode,
  bulkImportCorporateActivityCodes,
  bulkImportCorporateActivityCodesExcel,
  getCorporateProjects,
  createCorporateProject,
  updateCorporateProject,
  updateCorporateProjectStatus,
  resetCorporateProjectAdminPassword,
} from '../controllers/corporateController';

const router = Router();
const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

// Executive dashboard stats
router.get('/stats', requireSuperAdmin, getCorporateStats);

// Corporate Projects Management (Super Admin Project Master)
router.get('/projects', requireAuth, getCorporateProjects);
router.post('/projects', requireSuperAdmin, createCorporateProject);
router.put('/projects/:id', requireSuperAdmin, updateCorporateProject);
router.patch('/projects/:id/status', requireSuperAdmin, updateCorporateProjectStatus);
router.post('/projects/:id/reset-admin-password', requireSuperAdmin, resetCorporateProjectAdminPassword);

// Inter-Project Transfers (2-Way Handshake & Super Admin Mobilization)
router.get('/transfers', requireAuth, getCorporateTransfers);
router.post('/transfers', requireSuperAdmin, createCorporateTransfer);
router.post('/transfers/request', requireAdmin, requestCorporateTransfer);
router.get('/transfers/pending', requireAdmin, getPendingCorporateTransfers);
router.get('/transfers/hr-dispatch-pending', requireAdmin, getPendingHrTransferDispatch);
router.post('/transfers/send-to-hr', requireAdmin, sendTransfersToHR);
router.post('/transfers/:id/approve', requireAdmin, approveCorporateTransfer);
router.post('/transfers/:id/reject', requireAdmin, rejectCorporateTransfer);
router.patch('/transfers/:id/effective-date', requireSuperAdmin, updateCorporateTransferEffectiveDate);

// 1-Click Secure Mobile Handshake Authorization (public token-based)
router.get('/transfers/verify-token', verifyTransferApprovalToken);
router.post('/transfers/approve-by-token', approveTransferByToken);
router.post('/transfers/reject-by-token', rejectTransferByToken);

// Global Employees
router.get('/employees', requireAuth, getCorporateEmployees);
router.post('/employees', requireSuperAdmin, createCorporateEmployee);
router.put('/employees/:id', requireSuperAdmin, updateCorporateEmployee);
router.post('/employees/bulk-import', requireSuperAdmin, bulkImportCorporateEmployees);

// Global Unit Master (MF_G_UNIT_MASTER)
router.get('/units', requireAuth, getCorporateUnits);

// Global Equipment
router.get('/equipment', requireAuth, getCorporateEquipment);
router.post('/equipment', requireSuperAdmin, createCorporateEquipment);
router.put('/equipment/:id', requireSuperAdmin, updateCorporateEquipment);
router.post('/equipment/bulk-import', requireSuperAdmin, bulkImportCorporateEquipment);
router.get('/equipment/transfers', requireAuth, getCorporateEquipmentTransfers);
router.post('/equipment/transfer', requireSuperAdmin, createCorporateEquipmentTransfer);

// Global Trade Groups
router.get('/trade-groups', requireAuth, getCorporateTradeGroups);
router.post('/trade-groups', requireSuperAdmin, createCorporateTradeGroup);
router.put('/trade-groups/:id', requireSuperAdmin, updateCorporateTradeGroup);
router.post('/trade-groups/bulk-import', requireSuperAdmin, bulkImportCorporateTradeGroups);
router.delete('/trade-groups/:id', requireSuperAdmin, deleteCorporateTradeGroup);

// Project-Level Trade Rates
router.get('/projects/:projectId/trade-rates', requireAuth, getProjectTradeRates);
router.put('/projects/:projectId/trade-rates', requireAdmin, upsertProjectTradeRates);
router.put('/projects/:projectId/supply-trade-rates', requireAdmin, upsertProjectSupplyTradeRates);
router.put('/projects/:projectId/internal-trade-rates', requireAdmin, updateProjectInternalTradeRates);

// Global Business Partners
router.get('/business-partners', requireAuth, getCorporateBusinessPartners);
router.post('/business-partners', requireSuperAdmin, createCorporateBusinessPartner);
router.post('/business-partners/bulk-import', requireSuperAdmin, bulkImportCorporateBusinessPartners);
router.put('/business-partners/:id', requireSuperAdmin, updateCorporateBusinessPartner);
router.delete('/business-partners/:id', requireSuperAdmin, deleteCorporateBusinessPartner);

// Global Activity Codes (Pure Master Catalog ~10,000 codes)
router.get('/activity-codes', requireAuth, getCorporateActivityCodes);
router.get('/activity-codes/export', requireSuperAdmin, exportCorporateActivityCodes);
router.post('/activity-codes', requireSuperAdmin, createCorporateActivityCode);
router.post('/activity-codes/bulk-import', requireSuperAdmin, bulkImportCorporateActivityCodes);
router.post(
  '/activity-codes/bulk-import-excel',
  requireSuperAdmin,
  excelUpload.single('file'),
  bulkImportCorporateActivityCodesExcel
);
router.put('/activity-codes/:id', requireSuperAdmin, updateCorporateActivityCode);
router.delete('/activity-codes/:id', requireSuperAdmin, deleteCorporateActivityCode);

export default router;

