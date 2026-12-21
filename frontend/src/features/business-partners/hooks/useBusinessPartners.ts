/**
 * useBusinessPartners.ts
 *
 * State management hook for Business Partners CRUD and search.
 */
import { useState, useEffect, useCallback } from 'react';
import type {
  BusinessPartner,
  BusinessPartnerFormData,
} from '../services/businessPartnerService';
import * as bpService from '../services/businessPartnerService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';

export type PartnerStatusFilter = 'all' | 'active_on_site' | 'unsent_ho' | 'temp_code' | 'inactive';

export function useBusinessPartners(initialFilter: PartnerStatusFilter = 'all') {
  const cached = cacheManager.get<BusinessPartner[]>('business-partners:list');
  const [partners, setPartners] = useState<BusinessPartner[]>(() => cached || []);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cached);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PartnerStatusFilter>(initialFilter);

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (forceRefresh) {
      cacheManager.invalidate('business-partners');
    }
    if (!silent && (forceRefresh || !cacheManager.get('business-partners:list'))) {
      setIsLoading(true);
    }
    try {
      const data = await bpService.getAll(undefined, forceRefresh);
      setPartners(data);
    } finally {
      if (!silent) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    load(true, Boolean(cacheManager.get('business-partners:list')));
  }, [load]);

  // Filtered partners by search & status
  const filteredPartners = partners.filter((bp) => {
    const q = search.toLowerCase().trim();
    const matchesSearch =
      !q ||
      bp.name.toLowerCase().includes(q) ||
      bp.code.toLowerCase().includes(q) ||
      (bp.brNumber && bp.brNumber.toLowerCase().includes(q)) ||
      (bp.contactPerson && bp.contactPerson.toLowerCase().includes(q)) ||
      (bp.phone && bp.phone.toLowerCase().includes(q));

    const matchesStatus =
      statusFilter === 'all'
        ? true
        : statusFilter === 'active_on_site'
        ? Boolean(
            bp.isActiveOnSite ||
            (bp.siteWorkerCount && bp.siteWorkerCount > 0) ||
            (bp.siteEquipmentCount && bp.siteEquipmentCount > 0)
          )
        : statusFilter === 'unsent_ho'
        ? Boolean(bp.isDirectRegistered && !bp.hoEmailSentAt)
        : statusFilter === 'temp_code'
        ? /-TMP-/i.test(bp.code || '') || /^BP-TMP/i.test(bp.code || '')
        : bp.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  const addPartner = async (data: BusinessPartnerFormData) => {
    try {
      await bpService.create(data);
      await load();
      toast.success(`Business partner ${data.name} added.`, { title: 'Saved' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add business partner'));
      throw err;
    }
  };

  const updatePartner = async (id: string, data: Partial<BusinessPartnerFormData>) => {
    try {
      await bpService.update(id, data);
      await load();
      toast.success('Business partner updated.', { title: 'Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update business partner'));
      throw err;
    }
  };

  const deletePartner = async (id: string) => {
    try {
      await bpService.remove(id);
      await load();
      toast.success('Business partner removed.', { title: 'Removed' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove business partner'));
      throw err;
    }
  };

  const togglePartnerStatus = async (id: string) => {
    try {
      await bpService.toggleStatus(id);
      await load();
      toast.success('Partner status updated.', { title: 'Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update partner status'));
      throw err;
    }
  };

  const checkUniqueCode = (code: string, excludeId?: string): boolean => {
    const clean = code.trim().toUpperCase();
    return !partners.some(
      (bp) => bp.code.toUpperCase() === clean && bp.id !== excludeId
    );
  };

  // Synchronous local next-code suggestion (derived from already-loaded partners list).
  // Returns a BP code immediately without waiting for a network call,
  // which is required because BusinessPartnerForm calls suggestNextCode() synchronously.
  const suggestNextCode = (): string => {
    const nums = partners
      .map((bp) => bp.code.toUpperCase())
      .filter((c) => /^BP1\d{6}$/.test(c))
      .map((c) => parseInt(c.slice(3), 10));
    const max = nums.length > 0 ? Math.max(...nums) : 4093;
    return `BP1${String(max + 1).padStart(6, '0')}`;
  };

  const addPartnerDirectly = (newPartner: BusinessPartner) => {
    cacheManager.invalidate('business-partners');
    setPartners((prev) => [newPartner, ...prev.filter((p) => p.id !== newPartner.id)]);
  };

  const assignCorporatePartners = async (partnerIds: string[]) => {
    try {
      await bpService.assignToSite(partnerIds);
      await load(true);
      toast.success(`Assigned ${partnerIds.length} partner(s) to site.`, { title: 'Assigned' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to assign corporate partners'));
      throw err;
    }
  };

  const unassignPartner = async (id: string) => {
    try {
      await bpService.unassignFromSite(id);
      await load(true);
      toast.success('Partner unassigned from site.', { title: 'Unassigned' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to unassign partner'));
      throw err;
    }
  };

  return {
    partners,
    filteredPartners,
    isLoading,
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    addPartner,
    addPartnerDirectly,
    assignCorporatePartners,
    unassignPartner,
    updatePartner,
    deletePartner,
    togglePartnerStatus,
    checkUniqueCode,
    suggestNextCode,
    refresh: load,
  };
}
