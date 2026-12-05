/**
 * useSupervisors.ts — State management for supervisor management.
 * 
 */
import { useState, useEffect, useCallback } from 'react';
import type { Supervisor, SupervisorCreateData } from '../services/supervisorService';
import type { Employee } from '../../employees/services/employeeService';
import * as svc from '../services/supervisorService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';

export function useSupervisors() {
  const cachedSups = cacheManager.get<Supervisor[]>('supervisors:list');
  const [supervisors, setSupervisors] = useState<Supervisor[]>(() => cachedSups || []);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cachedSups);
  const [search, setSearch] = useState('');
  const [tempPasswordResult, setTempPasswordResult] = useState<{ name: string; password: string } | null>(null);

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent && (forceRefresh || !cacheManager.get('supervisors:list'))) {
      setIsLoading(true);
    }
    try {
      const [supsRes, empsRes] = await Promise.allSettled([
        svc.getAll(forceRefresh),
        svc.getAvailableEmployees(),
      ]);
      if (supsRes.status === 'fulfilled') {
        setSupervisors(supsRes.value);
      } else {
        console.error('Failed to load supervisors:', supsRes.reason);
      }
      if (empsRes.status === 'fulfilled') {
        setEmployees(empsRes.value);
      } else {
        console.error('Failed to load available employees:', empsRes.reason);
      }
    } finally {
      if (!silent) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    load(true, Boolean(cacheManager.get('supervisors:list')));
  }, [load]);

  const filtered = supervisors.filter((s) => {
    const q = search.toLowerCase();
    return !q || s.fullName.toLowerCase().includes(q) || s.username.toLowerCase().includes(q);
  });

  const add = async (data: SupervisorCreateData) => {
    try {
      const result = await svc.create(data);
      setTempPasswordResult({ name: result.supervisor.fullName, password: result.tempPassword });
      await load();
      toast.success(`Supervisor ${result.supervisor.fullName} added.`, { title: 'Supervisor Created' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add supervisor'));
      throw err;
    }
  };

  const resetPassword = async (id: string) => {
    try {
      const sup = supervisors.find((s) => s.id === id);
      const pw = await svc.resetPassword(id);
      setTempPasswordResult({ name: sup?.fullName ?? 'Supervisor', password: pw });
      toast.success(`Password reset for ${sup?.fullName ?? 'Supervisor'}.`, { title: 'Password Reset' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to reset password'));
      throw err;
    }
  };

  const deactivateSupervisor = async (id: string) => {
    try {
      await svc.deactivate(id);
      await load();
      toast.info('Supervisor deactivated.', { title: 'Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to deactivate supervisor'));
      throw err;
    }
  };

  const deleteSupervisor = async (id: string) => {
    try {
      await svc.deleteSupervisor(id);
      await load();
      toast.success('Supervisor deleted.', { title: 'Deleted' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete supervisor'));
      throw err;
    }
  };

  const clearTempPassword = () => setTempPasswordResult(null);

  return {
    supervisors, filtered, employees, isLoading, search, setSearch,
    tempPasswordResult, clearTempPassword,
    add, resetPassword, deactivateSupervisor, deleteSupervisor, refresh: load,
  };
}
