/**
 * useEmployees.ts
 *
 * State management hook for the employees feature.
 * Handles: fetching, search, filtering (business partner, trade group),
 * CRUD operations. All business logic lives here, not in the page.
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import type { Employee, EmployeeFormData } from '../services/employeeService';
import * as employeeService from '../services/employeeService';
import { cacheManager } from '../../../utils/cacheManager';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';

interface UseEmployeesReturn {
  employees: Employee[];
  filteredEmployees: Employee[];
  isLoading: boolean;
  error: string | null;
  search: string;
  setSearch: (v: string) => void;
  businessPartnerFilter: string;
  setBusinessPartnerFilter: (v: string) => void;
  tradeGroupFilter: string;
  setTradeGroupFilter: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  clearFilters: () => void;
  businessPartners: string[];
  tradeGroups: string[];
  batchEnrollEmployees: (items: any[]) => Promise<any>;
  addEmployee: (data: EmployeeFormData) => Promise<void>;
  updateEmployee: (id: string, data: Partial<EmployeeFormData>) => Promise<void>;
  activateEmployee: (id: string) => Promise<void>;
  deactivateEmployee: (id: string) => Promise<void>;
  toggleStatus: (id: string, currentStatus: 'active' | 'inactive') => Promise<void>;
  deleteEmployee: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useEmployees(): UseEmployeesReturn {
  const cached = cacheManager.get<Employee[]>('employees:list:{}');
  const [employees, setEmployees] = useState<Employee[]>(() => cached || []);
  const [isLoading, setIsLoading] = useState<boolean>(() => !cached);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [businessPartnerFilter, setBusinessPartnerFilter] = useState('');
  const [tradeGroupFilter, setTradeGroupFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent && (forceRefresh || !cacheManager.get('employees:list:{}'))) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const data = await employeeService.getAll(undefined, forceRefresh);
      setEmployees(data);
    } catch (err: any) {
      console.error('Failed to load employees from backend:', err);
      if (!silent) {
        setError(err?.message || 'Failed to load employees from backend');
        setEmployees([]);
      }
    } finally {
      if (!silent) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    load(true, Boolean(cacheManager.get('employees:list:{}')));
  }, [load]);

  // Derived unique filter lists directly from backend employees
  const businessPartners = useMemo(() => {
    return employeeService.getBusinessPartners(employees);
  }, [employees]);

  const tradeGroups = useMemo(() => {
    return employeeService.getTradeGroups(employees);
  }, [employees]);

  // Filter + search
  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        (e.callingName && e.callingName.toLowerCase().includes(q)) ||
        (e.fullName && e.fullName.toLowerCase().includes(q)) ||
        (e.employeeCode && e.employeeCode.toLowerCase().includes(q)) ||
        (e.id && e.id.toLowerCase().includes(q)) ||
        (e.tradeGroup && e.tradeGroup.toLowerCase().includes(q)) ||
        (e.nicNo && e.nicNo.toLowerCase().includes(q)) ||
        (e.businessPartner && e.businessPartner.toLowerCase().includes(q)) ||
        (e.businessPartnerCode && e.businessPartnerCode.toLowerCase().includes(q));

      const matchesBP =
        !businessPartnerFilter ||
        e.businessPartner.toLowerCase() === businessPartnerFilter.toLowerCase() ||
        (e.businessPartnerCode && e.businessPartnerCode.toLowerCase() === businessPartnerFilter.toLowerCase());
      const matchesTG = !tradeGroupFilter || e.tradeGroup.toLowerCase() === tradeGroupFilter.toLowerCase();
      const matchesStatus = !statusFilter || e.status === statusFilter;

      return matchesSearch && matchesBP && matchesTG && matchesStatus;
    });
  }, [employees, search, businessPartnerFilter, tradeGroupFilter, statusFilter]);

  const clearFilters = useCallback(() => {
    setSearch('');
    setBusinessPartnerFilter('');
    setTradeGroupFilter('');
    setStatusFilter('');
  }, []);

  const batchEnrollEmployees = async (items: any[]) => {
    try {
      const result = await employeeService.batchEnroll(items);
      await load(true);
      toast.success(`Enrolled ${items.length} employee(s).`, { title: 'Enrolled' });
      return result;
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to enroll employees'));
      throw err;
    }
  };

  const addEmployee = async (data: EmployeeFormData) => {
    try {
      await employeeService.create(data);
      await load();
      toast.success(`Employee ${data.callingName || data.fullName} added.`, { title: 'Saved' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to add employee'));
      throw err;
    }
  };

  const updateEmployee = async (id: string, data: Partial<EmployeeFormData>) => {
    try {
      await employeeService.update(id, data);
      await load();
      toast.success('Employee updated.', { title: 'Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update employee'));
      throw err;
    }
  };

  const activateEmployee = async (id: string) => {
    try {
      await employeeService.activate(id);
      await load();
      toast.success('Employee activated.', { title: 'Activated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to activate employee'));
      throw err;
    }
  };

  const deactivateEmployee = async (id: string) => {
    try {
      await employeeService.deactivate(id);
      await load();
      toast.info('Employee deactivated.', { title: 'Deactivated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to deactivate employee'));
      throw err;
    }
  };

  const toggleStatus = async (id: string, currentStatus: 'active' | 'inactive') => {
    const nextStatus = currentStatus === 'active' ? 'inactive' : 'active';
    try {
      await employeeService.updateStatus(id, nextStatus);
      await load();
      toast.success(`Employee marked ${nextStatus}.`, { title: 'Status Updated' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update employee status'));
      throw err;
    }
  };

  const deleteEmployee = async (id: string) => {
    try {
      await employeeService.deleteEmployee(id);
      await load();
      toast.success('Employee deleted.', { title: 'Deleted' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete employee'));
      throw err;
    }
  };

  return {
    employees,
    filteredEmployees,
    isLoading,
    error,
    search,
    setSearch,
    businessPartnerFilter,
    setBusinessPartnerFilter,
    tradeGroupFilter,
    setTradeGroupFilter,
    statusFilter,
    setStatusFilter,
    clearFilters,
    businessPartners,
    tradeGroups,
    batchEnrollEmployees,
    addEmployee,
    updateEmployee,
    activateEmployee,
    deactivateEmployee,
    toggleStatus,
    deleteEmployee,
    refresh: () => load(true),
  };
}

