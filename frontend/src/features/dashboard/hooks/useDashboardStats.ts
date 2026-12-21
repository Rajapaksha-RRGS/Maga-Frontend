/**
 * useDashboardStats.ts
 *
 * Aggregates data from employee, supervisor, assignment, and time-entry
 * services into dashboard stat counts, "needs attention" items, and
 * supervisor submission status for the activity panel and feed.
 */
import { useState, useEffect, useCallback } from 'react';
import * as empSvc from '../../employees/services/employeeService';
import * as supSvc from '../../supervisors/services/supervisorService';
import * as asgnSvc from '../../assignments/services/assignmentService';
import * as timeEntrySvc from '../../time-entries/services/timeEntryService';
import type { BackendTimeEntry } from '../../time-entries/services/timeEntryService';
import api from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';

export interface AttentionItem {
  id: string;
  type: 'unassigned' | 'unsubmitted';
  label: string;
  detail: string;
  link: string;
}

export interface SupervisorStatus {
  id: string;
  name: string;
  status: 'submitted' | 'approved' | 'in-progress' | 'not-started';
  assignedCount: number;
  entriesCount: number;
  totalHours: number;
  otHours: number;
}

export interface WorkforceMixStats {
  internalCount: number;
  supplyCount: number;
  foreignCount: number;
  laborCount: number;
  operatorCount: number;
  normalHoursToday: number;
  otHoursToday: number;
  approvedEntriesToday: number;
  submittedEntriesToday: number;
  draftEntriesToday: number;
}

export interface SiteClearanceCounts {
  pendingApprovalsToday: number;
  inboundTransfers: number;
  outboundTransfers: number;
  unsentHoRegistrations: number;
  unsentHrTransfers: number;
  missingDailyRates: number;
}

export interface DashboardStats {
  totalEmployees: number;
  activeSupervisors: number;
  unassignedToday: number;
  pendingSubmissions: number;
  submittedSupervisors: number;
  inProgressSupervisors: number;
  supervisorStatuses: SupervisorStatus[];
  workforceMix: WorkforceMixStats;
  clearances: SiteClearanceCounts;
  attentionItems: AttentionItem[];
  todayEntries: BackendTimeEntry[];
  activityCodes: timeEntrySvc.ActivityCode[];
  isLoading: boolean;
}

function formatDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const EMPTY_MIX: WorkforceMixStats = {
  internalCount: 0,
  supplyCount: 0,
  foreignCount: 0,
  laborCount: 0,
  operatorCount: 0,
  normalHoursToday: 0,
  otHoursToday: 0,
  approvedEntriesToday: 0,
  submittedEntriesToday: 0,
  draftEntriesToday: 0,
};

const EMPTY_CLEARANCES: SiteClearanceCounts = {
  pendingApprovalsToday: 0,
  inboundTransfers: 0,
  outboundTransfers: 0,
  unsentHoRegistrations: 0,
  unsentHrTransfers: 0,
  missingDailyRates: 0,
};

const INITIAL: DashboardStats = {
  totalEmployees: 0,
  activeSupervisors: 0,
  unassignedToday: 0,
  pendingSubmissions: 0,
  submittedSupervisors: 0,
  inProgressSupervisors: 0,
  supervisorStatuses: [],
  workforceMix: EMPTY_MIX,
  clearances: EMPTY_CLEARANCES,
  attentionItems: [],
  todayEntries: [],
  activityCodes: [],
  isLoading: true,
};

export function useDashboardStats(): DashboardStats & { isRefreshing: boolean; refresh: () => Promise<void> } {
  const cached = cacheManager.get<DashboardStats>('dashboard:stats');
  const [stats, setStats] = useState<DashboardStats>(() => cached ?? INITIAL);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const load = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent && (forceRefresh || !cacheManager.get('dashboard:stats'))) {
      setStats((prev) => ({ ...prev, isLoading: true }));
    }
    try {
      const today = formatDate(new Date());
      const [employees, supervisors, assignments, todayEntries, activityCodes, transfersRes, hoRes, hrRes] =
        await Promise.all([
          empSvc.getAll(undefined, forceRefresh),
          supSvc.getAll(forceRefresh),
          asgnSvc.getForDate(today, forceRefresh),
          timeEntrySvc.getTimeEntries(undefined, today),
          timeEntrySvc.getActivityCodes(),
          api.get('/corporate/transfers/pending').catch(() => null),
          api.get('/employees/ho-dispatch-pending').catch(() => null),
          api.get('/corporate/transfers/hr-dispatch-pending').catch(() => null),
        ]);

      const activeEmps = employees.filter((e) => e.status === 'active');
      const activeSups = supervisors.filter((s) => s.status === 'active');
      const assignedEmpIds = new Set(assignments.map((a) => a.employeeId));
      const unassignedEmps = activeEmps.filter((e) => !assignedEmpIds.has(e.id));

      // Workforce mix (Internal / Supply / Foreign, Labor vs Operator, Missing Daily Rates)
      let internalCount = 0;
      let supplyCount = 0;
      let foreignCount = 0;
      let laborCount = 0;
      let operatorCount = 0;
      let missingDailyRates = 0;

      for (const emp of activeEmps) {
        const type = String(emp.employeeType || 'INTERNAL').toUpperCase();
        if (type === 'FOREIGN') foreignCount++;
        else if (type === 'SUPPLY') supplyCount++;
        else internalCount++;

        if (emp.isOperator) operatorCount++;
        else laborCount++;

        if (!emp.dailyRate || Number(emp.dailyRate) <= 0) {
          missingDailyRates++;
        }
      }

      // Today's time entry totals
      let normalHoursToday = 0;
      let otHoursToday = 0;
      let approvedEntriesToday = 0;
      let submittedEntriesToday = 0;
      let draftEntriesToday = 0;

      for (const te of todayEntries) {
        const shift = Number(te.shiftHours || 0);
        const ot = Number(te.overtimeHours || 0);
        otHoursToday += ot;
        normalHoursToday += Math.max(0, shift - ot);
        if (te.status === 'approved') approvedEntriesToday++;
        else if (te.status === 'submitted') submittedEntriesToday++;
        else draftEntriesToday++;
      }

      const workforceMix: WorkforceMixStats = {
        internalCount,
        supplyCount,
        foreignCount,
        laborCount,
        operatorCount,
        normalHoursToday: Math.round(normalHoursToday * 10) / 10,
        otHoursToday: Math.round(otHoursToday * 10) / 10,
        approvedEntriesToday,
        submittedEntriesToday,
        draftEntriesToday,
      };

      // Active supervisors who have assignments or time entries today
      const supsWithWork = activeSups.filter(
        (sup) =>
          assignments.some((a) => a.supervisorId === sup.id) ||
          todayEntries.some((t) => t.supervisorId === sup.id)
      );

      // Build per-supervisor tracker status
      const supervisorStatuses: SupervisorStatus[] = [];
      let submittedSupervisors = 0;
      let inProgressSupervisors = 0;
      let pendingApprovalsToday = 0;

      for (const sup of supsWithWork) {
        const assignedCount = assignments.filter((a) => a.supervisorId === sup.id).length;
        const supEntries = todayEntries.filter((t) => t.supervisorId === sup.id);
        const totalHours = Math.round(
          supEntries.reduce((sum, t) => sum + Number(t.shiftHours || 0), 0) * 10
        ) / 10;
        const otHours = Math.round(
          supEntries.reduce((sum, t) => sum + Number(t.overtimeHours || 0), 0) * 10
        ) / 10;

        let status: SupervisorStatus['status'];
        if (supEntries.length === 0) {
          status = 'not-started';
        } else if (supEntries.every((t) => t.status === 'approved')) {
          status = 'approved';
          submittedSupervisors++;
        } else if (supEntries.every((t) => t.status === 'submitted' || t.status === 'approved')) {
          status = 'submitted';
          submittedSupervisors++;
          pendingApprovalsToday++;
        } else {
          status = 'in-progress';
          inProgressSupervisors++;
        }

        supervisorStatuses.push({
          id: sup.id,
          name: sup.fullName,
          status,
          assignedCount,
          entriesCount: supEntries.length,
          totalHours,
          otHours,
        });
      }

      const pendingSubmissions = supsWithWork.length - submittedSupervisors;

      const inboundTransfers = Number(
        (transfersRes?.data?.inboundItems || transfersRes?.data?.items || []).length
      );
      const outboundTransfers = Number((transfersRes?.data?.outboundItems || []).length);
      const unsentHoRegistrations = Number(hoRes?.data?.total ?? 0);
      const unsentHrTransfers = Number(hrRes?.data?.total ?? 0);

      const clearances: SiteClearanceCounts = {
        pendingApprovalsToday,
        inboundTransfers,
        outboundTransfers,
        unsentHoRegistrations,
        unsentHrTransfers,
        missingDailyRates,
      };

      // Build attention items (kept for backwards compatibility)
      const attentionItems: AttentionItem[] = [];

      const newStats: DashboardStats = {
        totalEmployees: activeEmps.length,
        activeSupervisors: activeSups.length,
        unassignedToday: unassignedEmps.length,
        pendingSubmissions,
        submittedSupervisors,
        inProgressSupervisors,
        supervisorStatuses,
        workforceMix,
        clearances,
        attentionItems,
        todayEntries,
        activityCodes: activityCodes || [],
        isLoading: false,
      };

      cacheManager.set('dashboard:stats', newStats, 15_000); // 15s TTL
      setStats(newStats);
    } catch {
      setStats((prev) => ({ ...prev, isLoading: false }));
    }
  }, []);

  useEffect(() => {
    // Load on mount (manual Refresh button handles subsequent updates)
    load(!cacheManager.get('dashboard:stats'), Boolean(cached));
  }, [load]);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await load(true, true);
    } finally {
      setIsRefreshing(false);
    }
  }, [load]);

  return { ...stats, isRefreshing, refresh };
}
