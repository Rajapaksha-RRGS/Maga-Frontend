/**
 * useSiteLaborPoolQueries.ts
 *
 * TanStack Query keys, query options, hooks, prefetch, and invalidation helpers
 * for the Site Labor Pool modal and Past Gangs quick-copy lookup.
 */
import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { getCurrentTenantId } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';
import { siteEmployeeKeys } from '../../employees/hooks/useEmployees';
import { supervisorStorage } from '../services/supervisorStorageService';

export interface PastGangSummary {
  date: string;
  dayName: string;
  workerIds: string[];
  workerCount: number;
}

export const LABOR_POOL_STALE_TIME_MS = 45 * 1000; // 45s: instant modal open, keeps claiming status fresh
export const PAST_GANGS_STALE_TIME_MS = 5 * 60 * 1000; // 5m: historical sheets rarely change

export function resolvePoolProjectId(projectId?: string): string {
  return projectId || supervisorStorage.getActiveSite().id || getCurrentTenantId() || 'site-default';
}

export const siteLaborPoolKeys = {
  all: ['site-labor-pool'] as const,
  byDate: (projectId: string, date: string) =>
    ['site-labor-pool', projectId, date] as const,
  detail: (projectId: string, date: string, supervisorId: string) =>
    ['site-labor-pool', projectId, date, supervisorId] as const,
  pastGangsAll: ['supervisor-past-gangs'] as const,
  pastGangs: (projectId: string, supervisorId: string, date: string, daysCount: number = 5) =>
    ['supervisor-past-gangs', projectId, supervisorId, date, daysCount] as const,
};

export function siteLaborPoolQueryOptions(
  projectId?: string,
  date?: string,
  supervisorId?: string
) {
  const resolvedProjectId = resolvePoolProjectId(projectId);
  const resolvedDate = date || '';
  const resolvedSupervisorId = supervisorId || '';

  return queryOptions({
    queryKey: siteLaborPoolKeys.detail(resolvedProjectId, resolvedDate, resolvedSupervisorId),
    queryFn: () =>
      supervisorStorage.fetchSiteLaborPool(
        resolvedProjectId,
        resolvedDate || undefined,
        resolvedSupervisorId || undefined,
        { throwOnError: true }
      ),
    staleTime: LABOR_POOL_STALE_TIME_MS,
    gcTime: 10 * 60 * 1000,
  });
}

export function pastGangsQueryOptions(
  projectId?: string,
  supervisorId?: string,
  date?: string,
  daysCount: number = 5
) {
  const resolvedProjectId = resolvePoolProjectId(projectId);
  const resolvedSupervisorId = supervisorId || '';
  const resolvedDate = date || '';

  return queryOptions<PastGangSummary[]>({
    queryKey: siteLaborPoolKeys.pastGangs(
      resolvedProjectId,
      resolvedSupervisorId,
      resolvedDate,
      daysCount
    ),
    queryFn: () =>
      supervisorStorage.getPastGangsForSupervisor(
        resolvedSupervisorId || undefined,
        resolvedDate || undefined,
        daysCount,
        { projectId: resolvedProjectId, throwOnError: true }
      ),
    staleTime: PAST_GANGS_STALE_TIME_MS,
    gcTime: 15 * 60 * 1000,
  });
}

export function useSiteLaborPool(
  options: {
    projectId?: string;
    date?: string;
    supervisorId?: string;
    enabled?: boolean;
  }
) {
  const base = siteLaborPoolQueryOptions(options.projectId, options.date, options.supervisorId);
  return useQuery({
    ...base,
    enabled: Boolean(options.enabled ?? true) && Boolean(options.date),
  });
}

export function usePastGangsForSupervisor(
  options: {
    projectId?: string;
    supervisorId?: string;
    date?: string;
    daysCount?: number;
    enabled?: boolean;
  }
) {
  const base = pastGangsQueryOptions(
    options.projectId,
    options.supervisorId,
    options.date,
    options.daysCount ?? 5
  );
  return useQuery({
    ...base,
    enabled:
      Boolean(options.enabled ?? true) &&
      Boolean(options.date) &&
      Boolean(options.supervisorId),
  });
}

export function prefetchSiteLaborPool(
  queryClient: QueryClient,
  projectId?: string,
  date?: string,
  supervisorId?: string
): Promise<void> {
  if (!date || !supervisorId) return Promise.resolve();
  return queryClient.prefetchQuery(siteLaborPoolQueryOptions(projectId, date, supervisorId));
}

export function invalidateSiteLaborPool(
  queryClient: QueryClient,
  projectId?: string,
  date?: string
): Promise<void> {
  if (date) {
    const resolvedProjectId = resolvePoolProjectId(projectId);
    return queryClient.invalidateQueries({
      queryKey: siteLaborPoolKeys.byDate(resolvedProjectId, date),
    });
  }
  return queryClient.invalidateQueries({ queryKey: siteLaborPoolKeys.all });
}

/**
 * Invalidates employee, transfer, and labor pool caches across both
 * Head Office (Super Admin) and Site Admin views after corporate mutations.
 */
export function invalidateCrossSiteEmployeeCaches(queryClient: QueryClient): Promise<void[]> {
  cacheManager.invalidate('employees');
  cacheManager.invalidate('assignments');
  return Promise.all([
    invalidateSiteLaborPool(queryClient),
    queryClient.invalidateQueries({ queryKey: siteEmployeeKeys.all }),
    queryClient.invalidateQueries({ queryKey: ['corporate-transfers-pending'] }),
    queryClient.invalidateQueries({ queryKey: ['sa-corporate-employees'] }),
    queryClient.invalidateQueries({ queryKey: ['sa-corporate-employees-pending'] }),
  ]);
}

export function invalidateEquipmentTransferCaches(): void {
  cacheManager.invalidate('equipment');
  cacheManager.invalidate('assignments');
}
