/**
 * useEquipment.ts — State management for equipment feature.
 */
import { useState, useEffect, useCallback } from 'react';
import type { Equipment, EquipmentFormData } from '../services/equipmentService';
import * as svc from '../services/equipmentService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';
import { downloadImportErrorReportExcel } from '../../../utils/importErrorReport';

export function useEquipment() {
  const [items, setItems] = useState<Equipment[]>(() => cacheManager.get<Equipment[]>('equipment:list') || []);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cacheManager.get<Equipment[]>('equipment:list'));
  const [search, setSearch] = useState('');

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent && (forceRefresh || !cacheManager.get('equipment:list'))) {
      setIsLoading(true);
    }
    try {
      const data = await svc.getAll(forceRefresh);
      setItems(data);
    } finally {
      if (!silent) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    load(true, Boolean(cacheManager.get('equipment:list')));
  }, [load]);

  const filtered = items.filter((e) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      (e.code && e.code.toLowerCase().includes(q)) ||
      (e.vehicleNo && e.vehicleNo.toLowerCase().includes(q)) ||
      (e.magaNo && e.magaNo.toLowerCase().includes(q)) ||
      (e.name && e.name.toLowerCase().includes(q)) ||
      (e.type && e.type.toLowerCase().includes(q)) ||
      (e.businessPartner && e.businessPartner.toLowerCase().includes(q)) ||
      (e.businessPartnerCode && e.businessPartnerCode.toLowerCase().includes(q)) ||
      (e.costRate !== undefined && String(e.costRate).toLowerCase().includes(q))
    );
  });

  const add = async (data: EquipmentFormData) => {
    try {
      await svc.create(data);
      await load(true);
      toast.success('Equipment added successfully.', { title: 'Saved' });
    } catch (e) {
      toast.error(getErrorMessage(e, 'Failed to add equipment'));
      throw e;
    }
  };
  const batchImport = async (items: any[]) => {
    try {
      const res = await svc.batchImportErp(items);
      if (res.committed === false || res.failedCount > 0) {
        const downloaded = await downloadImportErrorReportExcel({
          entityName: 'site_equipment_import',
          errors: res.errors,
        });
        toast.error(
          `${res.error || `Import rejected: ${res.failedCount} error(s) found. No equipment was imported.`}${
            downloaded ? ` Error report downloaded: ${downloaded}` : ''
          }`,
          { title: 'Import Rejected (0 Imported)' }
        );
        return res;
      }
      await load(true);
      toast.success(`Imported ${res.importedCount} equipment item(s).`, { title: 'Imported' });
      return res;
    } catch (e) {
      toast.error(getErrorMessage(e, 'Failed to import equipment'));
      throw e;
    }
  };
  const edit = async (id: string, data: Partial<EquipmentFormData>) => {
    try {
      await svc.update(id, data);
      await load(true);
      toast.success('Equipment updated.', { title: 'Updated' });
    } catch (e) {
      toast.error(getErrorMessage(e, 'Failed to update equipment'));
      throw e;
    }
  };
  const remove = async (id: string) => {
    try {
      await svc.deactivate(id);
      await load(true);
      toast.success('Equipment deactivated.', { title: 'Removed' });
    } catch (e) {
      toast.error(getErrorMessage(e, 'Failed to remove equipment'));
      throw e;
    }
  };

  return { items, filtered, isLoading, search, setSearch, add, batchImport, edit, remove, refresh: load };
}
