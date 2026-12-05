/**
 * useTenants.ts — Hook managing Multi-Tenant portal state.
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import type {
  TenantRecord,
  TenantRegisterInput,
  TenantUpdateInput,
} from '../services/tenantService';
import * as svc from '../services/tenantService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';

export function useTenants() {
  const [tenants, setTenants] = useState<TenantRecord[]>(() => cacheManager.get<TenantRecord[]>('tenants:list') || []);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cacheManager.get<TenantRecord[]>('tenants:list'));
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Temporary password banner for created or reset credentials
  const [tempPasswordResult, setTempPasswordResult] = useState<{
    name: string;
    username?: string;
    password: string;
  } | null>(null);

  const load = useCallback(async (forceRefresh = false) => {
    if (forceRefresh || !cacheManager.get('tenants:list')) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const data = await svc.getAllTenants();
      setTenants(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load tenants');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return tenants.filter((t) => {
      const matchesSearch =
        !q ||
        t.companyName.toLowerCase().includes(q) ||
        t.subdomain.toLowerCase().includes(q) ||
        t.primaryAdmin?.fullName.toLowerCase().includes(q) ||
        t.primaryAdmin?.username.toLowerCase().includes(q) ||
        (t.email && t.email.toLowerCase().includes(q));

      const matchesStatus =
        statusFilter === 'all' ? true : t.status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [tenants, search, statusFilter]);

  const stats = useMemo(() => {
    const total = tenants.length;
    const active = tenants.filter((t) => t.status === 'active').length;
    const suspended = total - active;
    const totalAdmins = tenants.filter((t) => t.primaryAdmin).length;
    return { total, active, suspended, totalAdmins };
  }, [tenants]);

  const register = async (input: TenantRegisterInput): Promise<{ success: boolean; error?: string }> => {
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await svc.registerTenant(input);
      if (result.tempPassword) {
        setTempPasswordResult({
          name: `${result.tenant.companyName} Admin (${input.adminFullName})`,
          username: input.adminUsername,
          password: result.tempPassword,
        });
      }
      await load();
      toast.success(`Project ${result.tenant.companyName} registered.`, { title: 'Registered' });
      return { success: true };
    } catch (err: any) {
      const msg = err.message || 'Failed to register tenant';
      setError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    } finally {
      setIsSubmitting(false);
    }
  };

  const update = async (id: string, input: TenantUpdateInput): Promise<{ success: boolean; error?: string }> => {
    setIsSubmitting(true);
    setError(null);
    try {
      await svc.updateTenant(id, input);
      await load();
      toast.success('Project details updated.', { title: 'Updated' });
      return { success: true };
    } catch (err: any) {
      const msg = err.message || 'Failed to update tenant';
      setError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleStatus = async (id: string, currentStatus: 'active' | 'suspended') => {
    const nextStatus = currentStatus === 'active' ? 'suspended' : 'active';
    try {
      await svc.toggleTenantStatus(id, nextStatus);
      await load();
      toast.info(`Project status set to ${nextStatus}.`, { title: 'Status Updated' });
    } catch (err: any) {
      const msg = err.message || 'Failed to change tenant status';
      setError(msg);
      toast.error(msg);
    }
  };

  const resetAdminPassword = async (id: string) => {
    try {
      const result = await svc.resetTenantAdminPassword(id);
      setTempPasswordResult({
        name: result.adminName,
        password: result.tempPassword,
      });
      toast.success(`Admin password reset for ${result.adminName}.`, { title: 'Password Reset' });
    } catch (err: any) {
      const msg = err.message || 'Failed to reset admin password';
      setError(msg);
      toast.error(msg);
    }
  };

  const clearTempPassword = () => setTempPasswordResult(null);

  return {
    tenants,
    filtered,
    stats,
    isLoading,
    isSubmitting,
    error,
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    tempPasswordResult,
    clearTempPassword,
    register,
    update,
    toggleStatus,
    resetAdminPassword,
    refresh: load,
  };
}
