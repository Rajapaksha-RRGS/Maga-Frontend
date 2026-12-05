/**
 * useActivityCodes.ts — State management for activity codes feature.
 */
import { useState, useEffect, useCallback } from 'react';
import type { ActivityCode, ActivityCodeFormData } from '../services/activityCodeService';
import * as svc from '../services/activityCodeService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';

export function useActivityCodes() {
  const cached = cacheManager.get<ActivityCode[]>('activity-codes:list');
  const [items, setItems] = useState<ActivityCode[]>(() => cached || []);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cached);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent && (forceRefresh || !cacheManager.get('activity-codes:list'))) {
      setIsLoading(true);
    }
    try { setItems(await svc.getAll(undefined, forceRefresh)); } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load(true, Boolean(cacheManager.get('activity-codes:list')));
  }, [load]);

  const filtered = items.filter((c) => {
    const q = search.toLowerCase();
    return !q || c.code.toLowerCase().includes(q) || c.description.toLowerCase().includes(q);
  });

  const add = async (data: ActivityCodeFormData) => {
    setError(null);
    try {
      await svc.create(data);
      await load();
      toast.success(`Activity code ${data.code} saved.`, { title: 'Saved' });
    } catch (e) {
      const msg = getErrorMessage(e, 'Save failed');
      setError(msg);
      toast.error(msg);
      throw e;
    }
  };

  const edit = async (id: string, data: Partial<ActivityCodeFormData>) => {
    setError(null);
    try {
      await svc.update(id, data);
      await load();
      toast.success('Activity code updated.', { title: 'Updated' });
    } catch (e) {
      const msg = getErrorMessage(e, 'Save failed');
      setError(msg);
      toast.error(msg);
      throw e;
    }
  };

  const del = async (id: string) => {
    try {
      await svc.remove(id);
      await load();
      toast.success('Activity code removed.', { title: 'Removed' });
    } catch (e) {
      toast.error(getErrorMessage(e, 'Failed to remove activity code'));
      throw e;
    }
  };

  const batchImport = async (
    importItems: Array<{ id?: string; code: string; description: string; unit?: string | null; projectCode?: string }>
  ) => {
    setError(null);
    try {
      const res = await svc.importFromCorporate(importItems);
      await load(true);
      toast.success(`Imported ${importItems.length} activity code(s).`, { title: 'Imported' });
      return res;
    } catch (e) {
      const msg = getErrorMessage(e, 'Batch import failed');
      setError(msg);
      toast.error(msg);
      throw e;
    }
  };

  const checkUnique = (code: string, excludeId?: string): boolean =>
    !items.some((c) => c.code.toLowerCase() === code.toLowerCase() && c.id !== excludeId);

  return { items, filtered, isLoading, search, setSearch, error, setError, add, edit, del, batchImport, checkUnique, refresh: load };
}
