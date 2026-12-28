/**
 * useActivityCodes.ts — State management for project activity codes (MF_L_ACTIVITY_CODE).
 */
import { useState, useEffect, useCallback } from 'react';
import type { ActivityCode, ActivityCodeFormData } from '../services/activityCodeService';
import * as svc from '../services/activityCodeService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';

export function useActivityCodes(projectId?: string) {
  const cacheKey = projectId ? `activity-codes:list:projectId=${projectId}&status=all` : 'activity-codes:list:status=all';
  const cached = cacheManager.get<ActivityCode[]>(cacheKey);
  const [items, setItems] = useState<ActivityCode[]>(() => cached || []);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cached);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!silent && (forceRefresh || !cacheManager.get(cacheKey))) {
        setIsLoading(true);
      }
      try {
        const data = await svc.getAll({ projectId, status: 'all' }, forceRefresh);
        setItems(data);
      } catch (e) {
        const msg = getErrorMessage(e, 'Failed to load activity codes');
        setError(msg);
        toast.error(msg);
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [projectId, cacheKey]
  );

  useEffect(() => {
    load(true, Boolean(cacheManager.get(cacheKey)));
  }, [load, cacheKey]);

  const filtered = items.filter((c) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      c.code.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q) ||
      (c.corporateActivityCode?.code || '').toLowerCase().includes(q) ||
      (c.corporateActivityCode?.description || '').toLowerCase().includes(q)
    );
  });

  const add = async (data: ActivityCodeFormData) => {
    setError(null);
    try {
      await svc.create(projectId ? { ...data, projectId } : data);
      await load(true);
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
      await load(true);
      toast.success('Activity code updated.', { title: 'Updated' });
    } catch (e) {
      const msg = getErrorMessage(e, 'Save failed');
      setError(msg);
      toast.error(msg);
      throw e;
    }
  };

  const setStatus = async (id: string, status: 'active' | 'inactive') => {
    setError(null);
    try {
      await svc.updateStatus(id, status);
      await load(true);
      toast.success(`Activity code marked ${status}.`, { title: 'Status Updated' });
    } catch (e) {
      const msg = getErrorMessage(e, 'Failed to update status');
      setError(msg);
      toast.error(msg);
      throw e;
    }
  };

  const del = async (id: string) => {
    try {
      await svc.remove(id);
      await load(true);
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
      const res = await svc.importFromCorporate(importItems, projectId ? { projectId } : undefined);
      await load(true);
      toast.success(`Assigned ${res.importedCount} activity code(s).`, { title: 'Assigned' });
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

  return {
    items,
    filtered,
    isLoading,
    search,
    setSearch,
    error,
    setError,
    add,
    edit,
    setStatus,
    del,
    batchImport,
    checkUnique,
    refresh: load,
  };
}
