/**
 * useAdminTimeEntryWorkspace.ts
 *
 * Central state & orchestration hook for the Admin Daily Time Entry Workspace.
 * Reuses existing supervisorStorageService, assignmentService, approvalService,
 * calendarService, and tenantService endpoints with zero backend changes required.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, API_URL, getCurrentTenantId } from '../../../config/api';
import { useAuth } from '../../../context/AuthContext';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';
import { getTodayLocalDateString, parseLocalDate } from '../../../utils/dateUtils';
import type { SiteMealPolicyConfig } from '../../supervisor/utils/timeUtils';
import {
  isValidDateParam,
  isValidResourceTab,
  loadWorkspaceSession,
  registerPendingFlush,
  saveWorkspaceSession,
  waitForPendingFlushes,
  type AdminTimeEntryTab,
} from '../utils/workspaceSession';
import {
  buildEquipmentRowSignature,
  buildLaborRowSignature,
  buildOperatorRowSignature,
  hasEquipmentRowInput,
  hasLaborRowInput,
  hasOperatorRowInput,
  resolveDayTypeRule,
  type ResolvedDayTypeRule,
} from '../utils/shiftCalculator';
import {
  supervisorStorage,
  DayLockedError,
  TimeConflictError,
  SheetValidationError,
  normalizeRatingUnit,
  type ActivityCodeItem,
  type LaborerEntry,
  type OperatorEntry,
  type EquipmentLogEntry,
  type SiteProject,
  type SitePoolEquipmentItem,
  type SupervisorDayStatus,
} from '../../supervisor/services/supervisorStorageService';
import {
  invalidateSiteLaborPool,
  pastGangsQueryOptions,
  prefetchSiteLaborPool,
} from '../../supervisor/hooks/useSiteLaborPoolQueries';
import {
  getAll as fetchProjectSupervisors,
  type Supervisor,
} from '../../supervisors/services/supervisorService';
import * as assignmentService from '../../assignments/services/assignmentService';
import type { DailySheetLockStatus } from '../../assignments/services/assignmentService';
import {
  approveSupervisor,
  rejectSupervisor,
} from '../../approvals/services/approvalService';
import { getTenantById } from '../../tenants/services/tenantService';
import {
  getDayTypes,
  getCalendarMonth,
} from '../../calendar/services/calendarService';

export interface SubcontractorOption {
  id: string;
  code: string;
  name: string;
  type?: string | null;
}

export interface PastRosterInfo {
  date: string;
  dayName: string;
  laborCount: number;
  operatorCount: number;
}

export type SaveSyncState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

const DEFAULT_DAY_STATUS: SupervisorDayStatus = {
  status: 'draft',
  isLocked: false,
  submittedAt: null,
  approvedAt: null,
  remarks: null,
};

function withDefaultLaborActivity(laborers: LaborerEntry[]): LaborerEntry[] {
  return laborers.map((l) => {
    if (l.isAbsent || (l.activities && l.activities.length > 0)) return l;
    return {
      ...l,
      activities: [
        {
          id: `split-init-${l.id}-${Date.now()}`,
          activityCode: '',
          hours: 0,
        },
      ],
    };
  });
}

function withDefaultEquipmentActivity(equipment: EquipmentLogEntry[]): EquipmentLogEntry[] {
  return equipment.map((eq) => {
    if (eq.activitySplits && eq.activitySplits.length > 0) return eq;
    const unit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
    const utilization =
      unit === 'Days' || unit === 'mth'
        ? Number(eq.daysValue) || 0
        : unit === 'Hrs'
        ? Number(eq.hoursValue ?? eq.netHours ?? eq.workingHours) || 0
        : unit === 'EX.hrs'
        ? Number(eq.extraHoursValue) || 0
        : unit === 'm2'
        ? Number(eq.areaValue) || 0
        : unit === 'ton'
        ? Number(eq.tonValue) || 0
        : unit === 'tri'
        ? Number(eq.tripValue) || 0
        : Number(eq.totalMileage) || 0;
    return {
      ...eq,
      activitySplits: [
        {
          id: `eq-split-init-${eq.id}-${Date.now()}`,
          activityCode: '',
          unit,
          utilization,
        },
      ],
    };
  });
}

export function useAdminTimeEntryWorkspace() {
  const { user } = useAuth();
  const userId = user?.id;
  const userTenantId = user?.tenantId;
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Resolve initial context once: explicit URL deep-link params (e.g. from ApprovalsPage)
  // always win over sessionStorage so deep links never open on an unrelated saved tab/date.
  const [initialContext] = useState<{
    date: string;
    supervisorId: string;
    tab: AdminTimeEntryTab;
  }>(() => {
    const hasExplicitUrlContext =
      searchParams.has('date') ||
      searchParams.has('supervisorId') ||
      searchParams.has('tab');

    if (hasExplicitUrlContext) {
      const paramDate = searchParams.get('date');
      const paramTab = searchParams.get('tab');
      return {
        date: isValidDateParam(paramDate) ? paramDate : getTodayLocalDateString(),
        supervisorId: searchParams.get('supervisorId') || '',
        tab: isValidResourceTab(paramTab) ? paramTab : 'labor',
      };
    }

    const saved = loadWorkspaceSession(userId, userTenantId);
    return {
      date: saved.date || getTodayLocalDateString(),
      supervisorId: saved.supervisorId || '',
      tab: saved.tab || 'labor',
    };
  });

  const [selectedDate, setSelectedDateState] = useState<string>(initialContext.date);
  const [selectedSupervisorId, setSelectedSupervisorIdState] = useState<string>(
    initialContext.supervisorId
  );
  const [activeTab, setActiveTab] = useState<AdminTimeEntryTab>(initialContext.tab);

  const [currentSite, setCurrentSite] = useState<SiteProject>(() =>
    supervisorStorage.getActiveSite()
  );
  const currentSiteIdRef = useRef<string | undefined>(currentSite?.id);
  useEffect(() => {
    currentSiteIdRef.current = currentSite?.id;
  }, [currentSite?.id]);
  const [mealPolicy, setMealPolicy] = useState<SiteMealPolicyConfig | undefined>(undefined);
  const [dayRule, setDayRule] = useState<ResolvedDayTypeRule>(() =>
    resolveDayTypeRule(selectedDate)
  );

  // Supervisors & per-date sheet status map
  const [supervisors, setSupervisors] = useState<Supervisor[]>([]);
  const [loadingSupervisors, setLoadingSupervisors] = useState<boolean>(true);
  const [sheetStatuses, setSheetStatuses] = useState<Record<string, DailySheetLockStatus>>({});

  // Master reference catalogs
  const [activityOptions, setActivityOptions] = useState<ActivityCodeItem[]>([]);
  const [subcontractors, setSubcontractors] = useState<SubcontractorOption[]>([]);
  const [sitePoolEquipment, setSitePoolEquipment] = useState<SitePoolEquipmentItem[]>([]);

  // Active supervisor daily records
  const [laborers, setLaborers] = useState<LaborerEntry[]>([]);
  const [operators, setOperators] = useState<OperatorEntry[]>([]);
  const [equipment, setEquipment] = useState<EquipmentLogEntry[]>([]);
  const [dayStatus, setDayStatus] = useState<SupervisorDayStatus>(DEFAULT_DAY_STATUS);
  const [loadingRecords, setLoadingRecords] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pastRosterInfo, setPastRosterInfo] = useState<PastRosterInfo | null>(null);
  const [isCopyingRoster, setIsCopyingRoster] = useState<boolean>(false);

  // Sync & action states
  const [saveState, setSaveState] = useState<SaveSyncState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isReopening, setIsReopening] = useState<boolean>(false);
  const [approvalBlockError, setApprovalBlockError] = useState<string | null>(null);

  // Debounced save timers + refs for safe flushing across fast supervisor/date switches
  const laborTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const equipmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pendingLaborRef = useRef<{ supId: string; date: string; data: LaborerEntry[]; clearedIds: string[] } | null>(null);
  const pendingOperatorRef = useRef<{ supId: string; date: string; data: OperatorEntry[]; clearedIds: string[] } | null>(null);
  const pendingEquipmentRef = useRef<{ supId: string; date: string; data: EquipmentLogEntry[] } | null>(null);
  // Track rows that had backend-confirmed input so explicit clearing sends `clearedEmployeeIds`
  // without risking clearing untouched blank workers edited on another device.
  const savedLaborInputIdsRef = useRef<Set<string>>(new Set());
  const savedOperatorInputIdsRef = useRef<Set<string>>(new Set());
  const dirtyTabsRef = useRef<{ labor: boolean; operators: boolean; equipment: boolean }>({
    labor: false,
    operators: false,
    equipment: false,
  });
  const inFlightSyncRef = useRef<{
    labor: { supId: string; date: string; promise: Promise<boolean> } | null;
    operators: { supId: string; date: string; promise: Promise<boolean> } | null;
    equipment: { supId: string; date: string; promise: Promise<boolean> } | null;
  }>({
    labor: null,
    operators: null,
    equipment: null,
  });
  // Snapshot the tenant active at mount so unmount flushes never write old rows under a new tenant header
  const mountTenantIdRef = useRef<string>(userTenantId || getCurrentTenantId() || '');
  const loadSeqRef = useRef<number>(0);
  const activeContextRef = useRef<{ supId: string; date: string }>({
    supId: selectedSupervisorId,
    date: selectedDate,
  });
  useEffect(() => {
    activeContextRef.current = { supId: selectedSupervisorId, date: selectedDate };
  }, [selectedSupervisorId, selectedDate]);

  // Per-row snapshots of the last backend-confirmed state so grids can color
  // each row's left edge green (saved) vs red (unsaved / failed to sync).
  const [savedLaborSigs, setSavedLaborSigs] = useState<Record<string, string>>({});
  const [savedOperatorSigs, setSavedOperatorSigs] = useState<Record<string, string>>({});
  const [savedEquipmentSigs, setSavedEquipmentSigs] = useState<Record<string, string>>({});

  const buildMap = useCallback(<T extends { id: string }>(rows: T[], fn: (r: T) => string) => {
    const map: Record<string, string> = {};
    for (const r of rows) map[r.id] = fn(r);
    return map;
  }, []);

  const isDayLocked = dayStatus.isLocked || dayStatus.status === 'submitted' || dayStatus.status === 'approved';
  const laborStatus = dayStatus.laborStatus || (isDayLocked ? (dayStatus.status === 'approved' ? 'approved' : 'submitted') : 'draft');
  const operatorStatus = dayStatus.operatorStatus || (isDayLocked ? (dayStatus.status === 'approved' ? 'approved' : 'submitted') : 'draft');
  const equipmentStatus = dayStatus.equipmentStatus || (isDayLocked ? (dayStatus.status === 'approved' ? 'approved' : 'submitted') : 'draft');

  const isLaborLocked = isDayLocked || laborStatus === 'submitted' || laborStatus === 'approved';
  const isOperatorLocked = isDayLocked || operatorStatus === 'submitted' || operatorStatus === 'approved';
  const isEquipmentLocked = isDayLocked || equipmentStatus === 'submitted' || equipmentStatus === 'approved';

  // Keep URL query params and tenant/user-scoped sessionStorage synced whenever context changes.
  // Compare key-by-key so query param ordering never triggers redundant replace calls.
  useEffect(() => {
    saveWorkspaceSession(userId, userTenantId, {
      date: selectedDate,
      supervisorId: selectedSupervisorId,
      tab: activeTab,
    });

    const curDate = searchParams.get('date') || '';
    const curSup = searchParams.get('supervisorId') || '';
    const curTab = searchParams.get('tab') || '';

    if (
      curDate !== selectedDate ||
      curSup !== selectedSupervisorId ||
      curTab !== activeTab
    ) {
      const next = new URLSearchParams();
      if (selectedDate) next.set('date', selectedDate);
      if (selectedSupervisorId) next.set('supervisorId', selectedSupervisorId);
      next.set('tab', activeTab);
      setSearchParams(next, { replace: true });
    }
  }, [selectedDate, selectedSupervisorId, activeTab, userId, userTenantId, searchParams, setSearchParams]);

  // Flush any queued edits (and await in-flight auto-saves) before switching supervisor/date or submitting
  const flushPendingSaves = useCallback(
    async (scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all') => {
      const doLabor = scope === 'all' || scope === 'labor';
      const doOps = scope === 'all' || scope === 'operators';
      const doEquip = scope === 'all' || scope === 'equipment';

      if (doLabor && laborTimerRef.current) {
        clearTimeout(laborTimerRef.current);
        laborTimerRef.current = null;
      }
      if (doOps && operatorTimerRef.current) {
        clearTimeout(operatorTimerRef.current);
        operatorTimerRef.current = null;
      }
      if (doEquip && equipmentTimerRef.current) {
        clearTimeout(equipmentTimerRef.current);
        equipmentTimerRef.current = null;
      }

      // Wait for any in-flight debounced save in scope before flushing newer pending edits.
      // Use allSettled so a failed in-flight request never prevents flushing newer edits whose timers were just cleared.
      const inFlightTabs: Array<'labor' | 'operators' | 'equipment'> = [];
      const inFlightPromises: Promise<boolean>[] = [];
      if (doLabor && inFlightSyncRef.current.labor) {
        inFlightTabs.push('labor');
        inFlightPromises.push(inFlightSyncRef.current.labor.promise);
      }
      if (doOps && inFlightSyncRef.current.operators) {
        inFlightTabs.push('operators');
        inFlightPromises.push(inFlightSyncRef.current.operators.promise);
      }
      if (doEquip && inFlightSyncRef.current.equipment) {
        inFlightTabs.push('equipment');
        inFlightPromises.push(inFlightSyncRef.current.equipment.promise);
      }
      const inFlightErrors: Partial<Record<'labor' | 'operators' | 'equipment', unknown>> = {};
      if (inFlightPromises.length > 0) {
        const settled = await Promise.allSettled(inFlightPromises);
        settled.forEach((res, idx) => {
          if (res.status === 'rejected') {
            inFlightErrors[inFlightTabs[idx]] = res.reason;
          }
        });
      }

      const unretriedInFlightError =
        (!pendingLaborRef.current ? inFlightErrors.labor : undefined) ??
        (!pendingOperatorRef.current ? inFlightErrors.operators : undefined) ??
        (!pendingEquipmentRef.current ? inFlightErrors.equipment : undefined);

      const tasks: Promise<boolean>[] = [];
      if (doLabor && pendingLaborRef.current) {
        const snap = pendingLaborRef.current;
        pendingLaborRef.current = null;
        const p = supervisorStorage
          .syncLaborersToBackend(snap.supId, snap.date, snap.data, { clearedEmployeeIds: snap.clearedIds })
          .then((ok) => {
            if (ok) {
              if (!pendingLaborRef.current) dirtyTabsRef.current.labor = false;
              if (
                activeContextRef.current.supId === snap.supId &&
                activeContextRef.current.date === snap.date
              ) {
                savedLaborInputIdsRef.current = new Set(snap.data.filter(hasLaborRowInput).map((l) => l.id));
                setSavedLaborSigs(buildMap(snap.data, buildLaborRowSignature));
              }
            }
            return ok;
          })
          .finally(() => {
            if (inFlightSyncRef.current.labor?.promise === p) inFlightSyncRef.current.labor = null;
          });
        inFlightSyncRef.current.labor = { supId: snap.supId, date: snap.date, promise: p };
        tasks.push(p);
      }
      if (doOps && pendingOperatorRef.current) {
        const snap = pendingOperatorRef.current;
        pendingOperatorRef.current = null;
        const p = supervisorStorage
          .syncOperatorsToBackend(snap.supId, snap.date, snap.data, { clearedEmployeeIds: snap.clearedIds })
          .then((ok) => {
            if (ok) {
              if (!pendingOperatorRef.current) dirtyTabsRef.current.operators = false;
              if (
                activeContextRef.current.supId === snap.supId &&
                activeContextRef.current.date === snap.date
              ) {
                savedOperatorInputIdsRef.current = new Set(snap.data.filter(hasOperatorRowInput).map((o) => o.id));
                setSavedOperatorSigs(buildMap(snap.data, buildOperatorRowSignature));
              }
            }
            return ok;
          })
          .finally(() => {
            if (inFlightSyncRef.current.operators?.promise === p) inFlightSyncRef.current.operators = null;
          });
        inFlightSyncRef.current.operators = { supId: snap.supId, date: snap.date, promise: p };
        tasks.push(p);
      }
      if (doEquip && pendingEquipmentRef.current) {
        const snap = pendingEquipmentRef.current;
        pendingEquipmentRef.current = null;
        const p = supervisorStorage
          .syncEquipmentToBackend(snap.supId, snap.date, snap.data)
          .then((ok) => {
            if (ok) {
              if (!pendingEquipmentRef.current) dirtyTabsRef.current.equipment = false;
              if (
                activeContextRef.current.supId === snap.supId &&
                activeContextRef.current.date === snap.date
              ) {
                setSavedEquipmentSigs(buildMap(snap.data, buildEquipmentRowSignature));
              }
            }
            return ok;
          })
          .finally(() => {
            if (inFlightSyncRef.current.equipment?.promise === p) inFlightSyncRef.current.equipment = null;
          });
        inFlightSyncRef.current.equipment = { supId: snap.supId, date: snap.date, promise: p };
        tasks.push(p);
      }

      if (tasks.length === 0) {
        if (unretriedInFlightError !== undefined) {
          throw unretriedInFlightError;
        }
        return true;
      }
      setSaveState('saving');
      setSaveError(null);
      try {
        const results = await Promise.all(tasks);
        if (unretriedInFlightError !== undefined) {
          throw unretriedInFlightError;
        }
        const ok = results.every(Boolean);
        setSaveState(ok ? 'saved' : 'error');
        if (!ok) {
          setSaveError('Some entries failed to sync to the server.');
        } else {
          setSaveError(null);
          setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        }
        return ok;
      } catch (err) {
        setSaveError(getErrorMessage(err, 'Failed to sync changes to server.'));
        setSaveState('error');
        throw err;
      }
    },
    []
  );

  // Flush queued auto-saves on unmount so switching routes (e.g., to Employees) inside the
  // 800ms debounce window never drops the last edit. Chain behind any in-flight sync for the
  // same tab to preserve write order, register promises globally so quick returns await them,
  // and skip flushing if the user logged out or switched tenants (avoids cross-tenant writes).
  useEffect(() => {
    const mountTenantId = mountTenantIdRef.current;
    const inFlightSync = inFlightSyncRef.current;
    return () => {
      if (laborTimerRef.current) {
        clearTimeout(laborTimerRef.current);
        laborTimerRef.current = null;
      }
      if (operatorTimerRef.current) {
        clearTimeout(operatorTimerRef.current);
        operatorTimerRef.current = null;
      }
      if (equipmentTimerRef.current) {
        clearTimeout(equipmentTimerRef.current);
        equipmentTimerRef.current = null;
      }

      const activeTenantId = getCurrentTenantId();
      const canFlushSafely = Boolean(
        activeTenantId &&
          activeTenantId !== 'GLOBAL' &&
          (!mountTenantId || activeTenantId === mountTenantId)
      );

      const pendingLabor = pendingLaborRef.current;
      const pendingOp = pendingOperatorRef.current;
      const pendingEq = pendingEquipmentRef.current;
      pendingLaborRef.current = null;
      pendingOperatorRef.current = null;
      pendingEquipmentRef.current = null;

      if (!canFlushSafely) return;

      const flushKeyTenant = mountTenantId || activeTenantId;

      const scheduleTabFlush = <T extends { supId: string; date: string }>(
        label: string,
        inFlight: { supId: string; date: string; promise: Promise<boolean> } | null,
        pending: T | null,
        syncFn: (snap: T) => Promise<boolean>
      ) => {
        if (inFlight) {
          registerPendingFlush(flushKeyTenant, inFlight.supId, inFlight.date, inFlight.promise);
        }
        if (!pending) return;

        const runSync = async () => {
          if (inFlight) {
            await inFlight.promise.catch(() => {});
          }
          try {
            const ok = await syncFn(pending);
            if (!ok) {
              toast.error(`Failed to save pending ${label} changes while leaving Time Entry.`, {
                title: 'Auto-Save Failed',
              });
            }
          } catch (err) {
            const msg = getErrorMessage(
              err,
              `Failed to save pending ${label} changes while leaving Time Entry.`
            );
            if (err instanceof DayLockedError) {
              toast.warning(msg, { title: 'Sheet Locked' });
            } else {
              toast.error(msg, { title: 'Auto-Save Failed' });
            }
          }
        };

        registerPendingFlush(flushKeyTenant, pending.supId, pending.date, runSync());
      };

      scheduleTabFlush(
        'labor',
        inFlightSync.labor,
        pendingLabor,
        (snap) => supervisorStorage.syncLaborersToBackend(snap.supId, snap.date, snap.data, { clearedEmployeeIds: snap.clearedIds })
      );
      scheduleTabFlush(
        'operator',
        inFlightSync.operators,
        pendingOp,
        (snap) => supervisorStorage.syncOperatorsToBackend(snap.supId, snap.date, snap.data, { clearedEmployeeIds: snap.clearedIds })
      );
      scheduleTabFlush(
        'equipment',
        inFlightSync.equipment,
        pendingEq,
        (snap) => supervisorStorage.syncEquipmentToBackend(snap.supId, snap.date, snap.data)
      );
    };
  }, []);

  // 1. Load Active Site, Meal Policy & Reference Catalogs on mount
  useEffect(() => {
    let cancelled = false;
    supervisorStorage
      .fetchActiveSite(userId, userTenantId)
      .then(async (site) => {
        if (cancelled) return;
        if (site) setCurrentSite(site);
        const projId = site?.id || userTenantId;
        if (projId && projId !== 'site-default') {
          try {
            const tenant = await getTenantById(projId);
            if (!cancelled && tenant) {
              setMealPolicy({
                lunchBreakEnabled: tenant.lunchBreakEnabled ?? true,
                lunchStartTime: tenant.lunchStartTime || '12:00',
                lunchEndTime: tenant.lunchEndTime || '13:00',
                lunchDuration: tenant.lunchDurationHours ?? 1.0,
                dinnerBreakEnabled: tenant.dinnerBreakEnabled ?? true,
                dinnerStartTime: tenant.dinnerStartTime || '22:00',
                dinnerEndTime: tenant.dinnerEndTime || '23:00',
                dinnerDuration: tenant.dinnerDurationHours ?? 1.0,
              });
            }
          } catch {
            // fallback to default meal rules in timeUtils
          }
        }
      })
      .catch(() => {});

    supervisorStorage
      .getActivityCodes()
      .then((codes) => {
        if (!cancelled && Array.isArray(codes)) setActivityOptions(codes);
      })
      .catch(() => {});

    apiFetch(`${API_URL}/business-partners?status=active&type=subcontractor`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data: unknown) => {
        if (cancelled) return;
        const rawObj = data as { data?: SubcontractorOption[] } | SubcontractorOption[];
        const list = Array.isArray(rawObj) ? rawObj : rawObj?.data || [];
        setSubcontractors(
          list.filter((bp) => String(bp.type || '').trim().toLowerCase() === 'subcontractor')
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [userId, userTenantId]);

  // 2. Load Active Project Supervisors
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoadingSupervisors(true);
      try {
        const list = await fetchProjectSupervisors(true, currentSite?.id);
        if (cancelled) return;
        const activeList = list.filter((s) => s.status === 'active');
        setSupervisors(activeList);
        setSelectedSupervisorIdState((prev) => {
          if (prev && activeList.some((s) => s.id === prev)) return prev;
          if (activeList.length === 1) return activeList[0].id;
          return '';
        });
      } catch {
        if (!cancelled) setSupervisors([]);
      } finally {
        if (!cancelled) setLoadingSupervisors(false);
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [currentSite?.id]);

  // 3. Load Calendar Day Type, Site Equipment Pool & Sheet Statuses whenever selectedDate changes
  const refreshSheetStatuses = useCallback(async (date: string) => {
    try {
      const map = await assignmentService.getDailySheetStatuses(date);
      setSheetStatuses(map || {});
    } catch {
      setSheetStatuses({});
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    assignmentService
      .getDailySheetStatuses(selectedDate)
      .then((map) => {
        if (!cancelled) setSheetStatuses(map || {});
      })
      .catch(() => {
        if (!cancelled) setSheetStatuses({});
      });

    supervisorStorage
      .fetchSiteEquipmentPool(currentSite?.id, selectedDate)
      .then((pool) => {
        if (!cancelled && Array.isArray(pool)) setSitePoolEquipment(pool);
      })
      .catch(() => {});

    // Resolve Calendar DayType for selectedDate (calendar API expects 0-indexed month 0..11)
    const dt = parseLocalDate(selectedDate);
    Promise.all([
      getDayTypes(),
      getCalendarMonth(dt.getFullYear(), dt.getMonth()),
    ])
      .then(([dayTypes, monthEntries]) => {
        if (cancelled) return;
        const match = monthEntries.find((e) => e.date === selectedDate);
        const foundType = match ? dayTypes.find((t) => t.id === match.dayTypeId) : undefined;
        setDayRule(resolveDayTypeRule(selectedDate, foundType));
      })
      .catch(() => {
        if (!cancelled) setDayRule(resolveDayTypeRule(selectedDate));
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDate, currentSite?.id]);

  // 4. Load Supervisor Records (Labor, Operators, Equipment, DayStatus, Past Roster)
  const loadSupervisorData = useCallback(
    async (
      supId: string,
      date: string,
      showSpinner: boolean = true,
      options?: {
        scope?: 'labor' | 'operators' | 'equipment' | 'all';
        includePastRoster?: boolean;
        includeUsualTimes?: boolean;
      }
    ) => {
      const seq = ++loadSeqRef.current;
      const scope = options?.scope || 'all';
      const includePastRoster = options?.includePastRoster ?? true;
      const includeUsualTimes = options?.includeUsualTimes ?? true;
      const loadLabor = scope === 'all' || scope === 'labor';
      const loadOps = scope === 'all' || scope === 'operators';
      const loadEquip = scope === 'all' || scope === 'equipment';

      if (!supId) {
        setLaborers([]);
        setOperators([]);
        setEquipment([]);
        setSavedLaborSigs({});
        setSavedOperatorSigs({});
        setSavedEquipmentSigs({});
        setDayStatus(DEFAULT_DAY_STATUS);
        setPastRosterInfo(null);
        setApprovalBlockError(null);
        setLoadError(null);
        setSaveError(null);
        setSaveState('idle');
        savedLaborInputIdsRef.current = new Set();
        savedOperatorInputIdsRef.current = new Set();
        dirtyTabsRef.current = { labor: false, operators: false, equipment: false };
        return;
      }

      if (showSpinner) setLoadingRecords(true);
      setApprovalBlockError(null);
      setLoadError(null);

      try {
        // Wait for any unmount/in-flight flush for this exact sheet before reading from server
        await waitForPendingFlushes(mountTenantIdRef.current || getCurrentTenantId() || '', supId, date);
        if (seq !== loadSeqRef.current) return;

        const [freshStatus, freshLabor, freshOps, freshEquip, pastLabor, pastOps] =
          await Promise.all([
            supervisorStorage.fetchDayStatus(supId, date),
            loadLabor
              ? supervisorStorage.getAssignedEmployees(supId, date, { includeUsualTimes })
              : Promise.resolve(null),
            loadOps ? supervisorStorage.fetchOperators(supId, date) : Promise.resolve(null),
            loadEquip ? supervisorStorage.fetchEquipment(supId, date) : Promise.resolve(null),
            includePastRoster
              ? queryClient
                  .fetchQuery(pastGangsQueryOptions(currentSiteIdRef.current, supId, date, 5))
                  .catch(() => [])
              : Promise.resolve(null),
            includePastRoster
              ? supervisorStorage.getPastOperatorsForSupervisor(supId, date, 5)
              : Promise.resolve(null),
          ]);

        if (seq !== loadSeqRef.current) return;

        const nextStatus = freshStatus.isFallback ? DEFAULT_DAY_STATUS : freshStatus;
        const dayLocked =
          nextStatus.isLocked ||
          nextStatus.status === 'submitted' ||
          nextStatus.status === 'approved';
        const laborLocked =
          dayLocked ||
          nextStatus.laborStatus === 'submitted' ||
          nextStatus.laborStatus === 'approved';
        const equipLocked =
          dayLocked ||
          nextStatus.equipmentStatus === 'submitted' ||
          nextStatus.equipmentStatus === 'approved';

        setDayStatus(nextStatus);
        if (freshLabor !== null) {
          const nextLabor = laborLocked ? freshLabor : withDefaultLaborActivity(freshLabor);
          setLaborers(nextLabor);
          savedLaborInputIdsRef.current = new Set(nextLabor.filter(hasLaborRowInput).map((l) => l.id));
          setSavedLaborSigs(buildMap(nextLabor, buildLaborRowSignature));
          dirtyTabsRef.current.labor = false;
        }
        if (freshOps !== null) {
          setOperators(freshOps);
          savedOperatorInputIdsRef.current = new Set(freshOps.filter(hasOperatorRowInput).map((o) => o.id));
          setSavedOperatorSigs(buildMap(freshOps, buildOperatorRowSignature));
          dirtyTabsRef.current.operators = false;
        }
        if (freshEquip !== null) {
          const nextEquip = equipLocked ? freshEquip : withDefaultEquipmentActivity(freshEquip);
          setEquipment(nextEquip);
          setSavedEquipmentSigs(buildMap(nextEquip, buildEquipmentRowSignature));
          dirtyTabsRef.current.equipment = false;
        }
        setSaveError(null);
        setSaveState('idle');

        // Determine most recent working day prior to `date` for 1-click Load Roster Only
        if (includePastRoster && pastLabor !== null && pastOps !== null) {
          const mostRecentLabor = pastLabor[0];
          const mostRecentOp = pastOps[0];
          let bestDate = '';
          let bestDayName = '';
          if (mostRecentLabor && mostRecentOp) {
            if (mostRecentLabor.date >= mostRecentOp.date) {
              bestDate = mostRecentLabor.date;
              bestDayName = mostRecentLabor.dayName;
            } else {
              bestDate = mostRecentOp.date;
              bestDayName = mostRecentOp.dayName;
            }
          } else if (mostRecentLabor) {
            bestDate = mostRecentLabor.date;
            bestDayName = mostRecentLabor.dayName;
          } else if (mostRecentOp) {
            bestDate = mostRecentOp.date;
            bestDayName = mostRecentOp.dayName;
          }

          if (bestDate) {
            const labCount =
              pastLabor.find((g) => g.date === bestDate)?.workerCount ?? 0;
            const opCount =
              pastOps.find((g) => g.date === bestDate)?.operatorCount ?? 0;
            setPastRosterInfo({
              date: bestDate,
              dayName: bestDayName,
              laborCount: labCount,
              operatorCount: opCount,
            });
          } else {
            setPastRosterInfo(null);
          }
        }
      } catch (err) {
        if (seq === loadSeqRef.current) {
          console.warn('Error loading supervisor records:', err);
          const msg = getErrorMessage(err, 'Could not load supervisor sheet records.');
          setLoadError(msg);
          toast.error(msg, { title: 'Load Failed' });
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingRecords(false);
        }
      }
    },
    [queryClient]
  );

  // Prefetch labor pool in the background when a supervisor & date are selected so "+ Add Labor" opens instantly
  useEffect(() => {
    if (!selectedSupervisorId || !selectedDate) return;
    void prefetchSiteLaborPool(queryClient, currentSite?.id, selectedDate, selectedSupervisorId);
  }, [queryClient, currentSite?.id, selectedDate, selectedSupervisorId]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadSupervisorData(selectedSupervisorId, selectedDate, true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedSupervisorId, selectedDate, loadSupervisorData]);

  // Safe date / supervisor switchers that flush pending edits first
  const setSelectedDate = useCallback(
    async (nextDate: string) => {
      if (!nextDate || nextDate === selectedDate) return;
      try {
        await flushPendingSaves();
      } catch (err) {
        toast.error(getErrorMessage(err, 'Some unsaved edits failed to sync before switching dates.'), {
          title: 'Auto-Save Failed',
        });
      }
      setSelectedDateState(nextDate);
    },
    [selectedDate, flushPendingSaves]
  );

  const setSelectedSupervisorId = useCallback(
    async (nextSupId: string) => {
      if (nextSupId === selectedSupervisorId) return;
      try {
        await flushPendingSaves();
      } catch (err) {
        toast.error(getErrorMessage(err, 'Some unsaved edits failed to sync before switching supervisors.'), {
          title: 'Auto-Save Failed',
        });
      }
      setSelectedSupervisorIdState(nextSupId);
    },
    [selectedSupervisorId, flushPendingSaves]
  );

  // Debounced auto-save handlers
  const updateLaborers = useCallback(
    (updater: LaborerEntry[] | ((prev: LaborerEntry[]) => LaborerEntry[])) => {
      if (isLaborLocked || !selectedSupervisorId || Boolean(loadError)) return;
      setLaborers((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const supId = selectedSupervisorId;
        const dateSnap = selectedDate;
        const clearedIds = next
          .filter((l) => savedLaborInputIdsRef.current.has(l.id) && !hasLaborRowInput(l))
          .map((l) => l.id);
        dirtyTabsRef.current.labor = true;
        pendingLaborRef.current = { supId, date: dateSnap, data: next, clearedIds };
        setSaveError(null);
        setSaveState('pending');

        if (laborTimerRef.current) clearTimeout(laborTimerRef.current);
        laborTimerRef.current = setTimeout(async () => {
          laborTimerRef.current = null;
          const snap = pendingLaborRef.current;
          if (!snap) return;
          pendingLaborRef.current = null;
          setSaveState('saving');
          const syncPromise = supervisorStorage.syncLaborersToBackend(
            snap.supId,
            snap.date,
            snap.data,
            { clearedEmployeeIds: snap.clearedIds }
          );
          inFlightSyncRef.current.labor = { supId: snap.supId, date: snap.date, promise: syncPromise };
          try {
            const ok = await syncPromise;
            if (ok) {
              if (!pendingLaborRef.current) {
                dirtyTabsRef.current.labor = false;
              }
              if (
                activeContextRef.current.supId === snap.supId &&
                activeContextRef.current.date === snap.date
              ) {
                savedLaborInputIdsRef.current = new Set(snap.data.filter(hasLaborRowInput).map((l) => l.id));
                setSavedLaborSigs(buildMap(snap.data, buildLaborRowSignature));
              }
            }
            if (!pendingLaborRef.current && !pendingOperatorRef.current && !pendingEquipmentRef.current) {
              setSaveState(ok ? 'saved' : 'error');
              if (ok) {
                setSaveError(null);
                setLastSavedTime(
                  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                );
              } else {
                const msg = 'Failed to sync labor entries to server.';
                setSaveError(msg);
                toast.error(msg, { title: 'Sync Error' });
              }
            }
          } catch (err) {
            const msg = getErrorMessage(err, 'Failed to sync labor entries to server.');
            setSaveError(msg);
            if (err instanceof DayLockedError) {
              dirtyTabsRef.current.labor = false;
              toast.warning(msg, { title: 'Sheet Locked' });
              void loadSupervisorData(supId, dateSnap, false, { scope: 'labor', includePastRoster: false });
            } else if (err instanceof TimeConflictError) {
              toast.error(msg, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(msg, { title: 'Validation Error' });
            } else {
              toast.error(msg, { title: 'Auto-Save Failed' });
            }
            setSaveState('error');
          } finally {
            if (inFlightSyncRef.current.labor?.promise === syncPromise) {
              inFlightSyncRef.current.labor = null;
            }
          }
        }, 800);

        return next;
      });
    },
    [isLaborLocked, selectedSupervisorId, selectedDate, loadError, loadSupervisorData]
  );

  const updateOperators = useCallback(
    (updater: OperatorEntry[] | ((prev: OperatorEntry[]) => OperatorEntry[])) => {
      if (isOperatorLocked || !selectedSupervisorId || Boolean(loadError)) return;
      setOperators((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const supId = selectedSupervisorId;
        const dateSnap = selectedDate;
        const clearedIds = next
          .filter((o) => savedOperatorInputIdsRef.current.has(o.id) && !hasOperatorRowInput(o))
          .map((o) => o.id);
        dirtyTabsRef.current.operators = true;
        pendingOperatorRef.current = { supId, date: dateSnap, data: next, clearedIds };
        setSaveError(null);
        setSaveState('pending');

        if (operatorTimerRef.current) clearTimeout(operatorTimerRef.current);
        operatorTimerRef.current = setTimeout(async () => {
          operatorTimerRef.current = null;
          const snap = pendingOperatorRef.current;
          if (!snap) return;
          pendingOperatorRef.current = null;
          setSaveState('saving');
          const syncPromise = supervisorStorage.syncOperatorsToBackend(
            snap.supId,
            snap.date,
            snap.data,
            { clearedEmployeeIds: snap.clearedIds }
          );
          inFlightSyncRef.current.operators = { supId: snap.supId, date: snap.date, promise: syncPromise };
          try {
            const ok = await syncPromise;
            if (ok) {
              if (!pendingOperatorRef.current) {
                dirtyTabsRef.current.operators = false;
              }
              if (
                activeContextRef.current.supId === snap.supId &&
                activeContextRef.current.date === snap.date
              ) {
                savedOperatorInputIdsRef.current = new Set(snap.data.filter(hasOperatorRowInput).map((o) => o.id));
                setSavedOperatorSigs(buildMap(snap.data, buildOperatorRowSignature));
              }
            }
            if (!pendingLaborRef.current && !pendingOperatorRef.current && !pendingEquipmentRef.current) {
              setSaveState(ok ? 'saved' : 'error');
              if (ok) {
                setSaveError(null);
                setLastSavedTime(
                  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                );
              } else {
                const msg = 'Failed to sync operator entries to server.';
                setSaveError(msg);
                toast.error(msg, { title: 'Sync Error' });
              }
            }
          } catch (err) {
            const msg = getErrorMessage(err, 'Failed to sync operator entries to server.');
            setSaveError(msg);
            if (err instanceof DayLockedError) {
              dirtyTabsRef.current.operators = false;
              toast.warning(msg, { title: 'Sheet Locked' });
              void loadSupervisorData(supId, dateSnap, false, { scope: 'operators', includePastRoster: false });
            } else if (err instanceof TimeConflictError) {
              toast.error(msg, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(msg, { title: 'Validation Error' });
            } else {
              toast.error(msg, { title: 'Auto-Save Failed' });
            }
            setSaveState('error');
          } finally {
            if (inFlightSyncRef.current.operators?.promise === syncPromise) {
              inFlightSyncRef.current.operators = null;
            }
          }
        }, 800);

        return next;
      });
    },
    [isOperatorLocked, selectedSupervisorId, selectedDate, loadError, loadSupervisorData]
  );

  const updateEquipment = useCallback(
    (updater: EquipmentLogEntry[] | ((prev: EquipmentLogEntry[]) => EquipmentLogEntry[])) => {
      if (isEquipmentLocked || !selectedSupervisorId || Boolean(loadError)) return;
      setEquipment((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const supId = selectedSupervisorId;
        const dateSnap = selectedDate;
        dirtyTabsRef.current.equipment = true;
        pendingEquipmentRef.current = { supId, date: dateSnap, data: next };
        setSaveError(null);
        setSaveState('pending');

        if (equipmentTimerRef.current) clearTimeout(equipmentTimerRef.current);
        equipmentTimerRef.current = setTimeout(async () => {
          equipmentTimerRef.current = null;
          const snap = pendingEquipmentRef.current;
          if (!snap) return;
          pendingEquipmentRef.current = null;
          setSaveState('saving');
          const syncPromise = supervisorStorage.syncEquipmentToBackend(
            snap.supId,
            snap.date,
            snap.data
          );
          inFlightSyncRef.current.equipment = { supId: snap.supId, date: snap.date, promise: syncPromise };
          try {
            const ok = await syncPromise;
            if (ok) {
              if (!pendingEquipmentRef.current) {
                dirtyTabsRef.current.equipment = false;
              }
              if (
                activeContextRef.current.supId === snap.supId &&
                activeContextRef.current.date === snap.date
              ) {
                setSavedEquipmentSigs(buildMap(snap.data, buildEquipmentRowSignature));
              }
            }
            if (!pendingLaborRef.current && !pendingOperatorRef.current && !pendingEquipmentRef.current) {
              setSaveState(ok ? 'saved' : 'error');
              if (ok) {
                setSaveError(null);
                setLastSavedTime(
                  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                );
              } else {
                const msg = 'Failed to sync equipment logs to server.';
                setSaveError(msg);
                toast.error(msg, { title: 'Sync Error' });
              }
            }
          } catch (err) {
            const msg = getErrorMessage(err, 'Failed to sync equipment logs to server.');
            setSaveError(msg);
            if (err instanceof DayLockedError) {
              dirtyTabsRef.current.equipment = false;
              toast.warning(msg, { title: 'Sheet Locked' });
              void loadSupervisorData(supId, dateSnap, false, { scope: 'equipment', includePastRoster: false });
            } else if (err instanceof TimeConflictError) {
              toast.error(msg, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(msg, { title: 'Validation Error' });
            } else {
              toast.error(msg, { title: 'Auto-Save Failed' });
            }
            setSaveState('error');
          } finally {
            if (inFlightSyncRef.current.equipment?.promise === syncPromise) {
              inFlightSyncRef.current.equipment = null;
            }
          }
        }, 800);

        return next;
      });
    },
    [isEquipmentLocked, selectedSupervisorId, selectedDate, loadError, loadSupervisorData]
  );

  // 1-Click Load Previous Day (Roster Only!)
  const loadPreviousRosterOnly = useCallback(async () => {
    if (!selectedSupervisorId || !pastRosterInfo || isDayLocked) return;
    setIsCopyingRoster(true);
    try {
      const results = await Promise.allSettled([
        assignmentService.copyFromDate(
          pastRosterInfo.date,
          selectedDate,
          [selectedSupervisorId],
          false
        ),
        assignmentService.copyOperatorGangsFromDate(
          pastRosterInfo.date,
          selectedDate,
          [selectedSupervisorId],
          false
        ),
      ]);

      const copiedLabor =
        results[0].status === 'fulfilled' ? results[0].value : 0;
      const copiedEquipOps =
        results[1].status === 'fulfilled' ? results[1].value : 0;

      if (copiedLabor === 0 && copiedEquipOps === 0) {
        const errResult = results.find((r) => r.status === 'rejected') as
          | PromiseRejectedResult
          | undefined;
        if (errResult) {
          toast.warning(getErrorMessage(errResult.reason, 'No unlocked roster items available to copy.'));
        } else {
          toast.info('All workers/equipment from that day are already on today’s sheet.');
        }
      } else {
        toast.success(
          `Loaded roster from ${pastRosterInfo.dayName} (${pastRosterInfo.date}). Times start blank.`,
          { title: 'Roster Loaded' }
        );
      }

      await Promise.all([
        loadSupervisorData(selectedSupervisorId, selectedDate, false),
        refreshSheetStatuses(selectedDate),
        invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate),
      ]);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to load previous day roster.'));
    } finally {
      setIsCopyingRoster(false);
    }
  }, [
    selectedSupervisorId,
    pastRosterInfo,
    isDayLocked,
    selectedDate,
    loadSupervisorData,
    refreshSheetStatuses,
    queryClient,
  ]);

  // Add / Remove from Site Pool (persisted immediately to backend assignments)
  const addLaborersFromPool = useCallback(
    async (newLaborers: LaborerEntry[]) => {
      if (isLaborLocked || !selectedSupervisorId || Boolean(loadError)) return;
      const existingIds = new Set(laborers.map((l) => l.id));
      const toAdd = newLaborers.filter((l) => !existingIds.has(l.id));
      if (toAdd.length === 0) return;
      try {
        const ids = toAdd.map((l) => l.id);
        const [, usualMap] = await Promise.all([
          assignmentService.assign(selectedDate, selectedSupervisorId, ids),
          supervisorStorage.fetchUsualTimePairs(ids, selectedSupervisorId),
        ]);
        const enriched = withDefaultLaborActivity(toAdd).map((l) => ({
          ...l,
          usualTimePairs: usualMap[l.id] || l.usualTimePairs || [],
        }));
        setLaborers((prev) => [...prev, ...enriched]);
        setSavedLaborSigs((prev) => ({ ...prev, ...buildMap(enriched, buildLaborRowSignature) }));
        void invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate);
        toast.success(`Added ${toAdd.length} laborer(s) to sheet.`);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to add laborers to supervisor sheet.'));
      }
    },
    [isLaborLocked, selectedSupervisorId, selectedDate, loadError, laborers, buildMap, queryClient]
  );

  const removeLaborer = useCallback(
    async (laborerId: string) => {
      if (isLaborLocked || !selectedSupervisorId || Boolean(loadError)) return;
      try {
        if (inFlightSyncRef.current.labor) {
          await inFlightSyncRef.current.labor.promise.catch(() => {});
        }
        await assignmentService.unassign(selectedDate, laborerId, selectedSupervisorId);
        // Strip removed ID from any queued auto-save so a pending edit cannot re-create it.
        if (pendingLaborRef.current) {
          pendingLaborRef.current = {
            ...pendingLaborRef.current,
            data: pendingLaborRef.current.data.filter((l) => l.id !== laborerId),
            clearedIds: pendingLaborRef.current.clearedIds.filter((id) => id !== laborerId),
          };
        }
        savedLaborInputIdsRef.current.delete(laborerId);
        setLaborers((prev) => prev.filter((l) => l.id !== laborerId));
        setSavedLaborSigs((prev) => {
          const next = { ...prev };
          delete next[laborerId];
          return next;
        });
        void invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to remove laborer from sheet.'));
      }
    },
    [isLaborLocked, selectedSupervisorId, selectedDate, loadError, queryClient]
  );

  const addOperatorsFromPool = useCallback(
    async (newOps: OperatorEntry[]) => {
      if (isOperatorLocked || !selectedSupervisorId || Boolean(loadError)) return;
      const existingIds = new Set(operators.map((o) => o.id));
      const toAdd = newOps.filter((o) => !existingIds.has(o.id));
      if (toAdd.length === 0) return;
      try {
        const ids = toAdd.map((o) => o.id);
        const [, usualMap] = await Promise.all([
          assignmentService.assignOperators(selectedDate, selectedSupervisorId, ids),
          supervisorStorage.fetchUsualTimePairs(ids, selectedSupervisorId),
        ]);
        const enriched = toAdd.map((o) => ({
          ...o,
          usualTimePairs: usualMap[o.id] || o.usualTimePairs || [],
        }));
        setOperators((prev) => [...prev, ...enriched]);
        setSavedOperatorSigs((prev) => ({ ...prev, ...buildMap(enriched, buildOperatorRowSignature) }));
        toast.success(`Added ${toAdd.length} operator(s) to sheet.`);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to add operators to supervisor sheet.'));
      }
    },
    [isOperatorLocked, selectedSupervisorId, selectedDate, loadError, operators, buildMap]
  );

  const removeOperator = useCallback(
    async (operatorId: string) => {
      if (isOperatorLocked || !selectedSupervisorId || Boolean(loadError)) return;
      try {
        if (inFlightSyncRef.current.operators) {
          await inFlightSyncRef.current.operators.promise.catch(() => {});
        }
        await assignmentService.unassignOperator(operatorId, selectedDate, selectedSupervisorId);
        if (pendingOperatorRef.current) {
          pendingOperatorRef.current = {
            ...pendingOperatorRef.current,
            data: pendingOperatorRef.current.data.filter((o) => o.id !== operatorId),
            clearedIds: pendingOperatorRef.current.clearedIds.filter((id) => id !== operatorId),
          };
        }
        savedOperatorInputIdsRef.current.delete(operatorId);
        setOperators((prev) => prev.filter((o) => o.id !== operatorId));
        setSavedOperatorSigs((prev) => {
          const next = { ...prev };
          delete next[operatorId];
          return next;
        });
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to remove operator from sheet.'));
      }
    },
    [isOperatorLocked, selectedSupervisorId, selectedDate, loadError]
  );

  const addEquipmentFromPool = useCallback(
    async (newEntry: EquipmentLogEntry) => {
      if (isEquipmentLocked || !selectedSupervisorId || Boolean(loadError)) return;
      if (equipment.some((e) => e.id === newEntry.id)) return;
      try {
        await assignmentService.assignEquipment(
          selectedDate,
          selectedSupervisorId,
          [newEntry.id]
        );
        const enriched = withDefaultEquipmentActivity([newEntry]);
        setEquipment((prev) => [...enriched, ...prev]);
        setSavedEquipmentSigs((prev) => ({ ...prev, ...buildMap(enriched, buildEquipmentRowSignature) }));
        toast.success(`Added ${newEntry.code} to equipment log.`);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to add equipment to supervisor sheet.'));
      }
    },
    [isEquipmentLocked, selectedSupervisorId, selectedDate, loadError, equipment, buildMap]
  );

  const removeEquipment = useCallback(
    async (eqId: string) => {
      if (isEquipmentLocked || !selectedSupervisorId || Boolean(loadError)) return;
      try {
        if (inFlightSyncRef.current.equipment) {
          await inFlightSyncRef.current.equipment.promise.catch(() => {});
        }
        await assignmentService.unassignEquipment(eqId, selectedDate, selectedSupervisorId);
        if (pendingEquipmentRef.current) {
          pendingEquipmentRef.current = {
            ...pendingEquipmentRef.current,
            data: pendingEquipmentRef.current.data.filter((e) => e.id !== eqId),
          };
        }
        setEquipment((prev) => prev.filter((e) => e.id !== eqId));
        setSavedEquipmentSigs((prev) => {
          const next = { ...prev };
          delete next[eqId];
          return next;
        });
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to remove equipment from log.'));
      }
    },
    [isEquipmentLocked, selectedSupervisorId, selectedDate, loadError]
  );

  // Manual Save Draft (only syncs unlocked tabs that have unsaved changes, avoiding redundant double-sync)
  const handleSaveDraft = useCallback(async () => {
    if (!selectedSupervisorId || isDayLocked || Boolean(loadError)) return;
    setSaveState('saving');
    setSaveError(null);
    try {
      const hadPending = Boolean(
        pendingLaborRef.current || pendingOperatorRef.current || pendingEquipmentRef.current
      );
      const flushedOk = await flushPendingSaves();
      const tasks: Promise<boolean>[] = [];
      if (!isLaborLocked && dirtyTabsRef.current.labor) {
        const laborSnap = laborers;
        const supSnap = selectedSupervisorId;
        const dateSnap = selectedDate;
        const clearedIds = laborSnap
          .filter((l) => savedLaborInputIdsRef.current.has(l.id) && !hasLaborRowInput(l))
          .map((l) => l.id);
        tasks.push(
          supervisorStorage
            .syncLaborersToBackend(supSnap, dateSnap, laborSnap, { clearedEmployeeIds: clearedIds })
            .then((ok) => {
              if (ok) {
                dirtyTabsRef.current.labor = false;
                if (
                  activeContextRef.current.supId === supSnap &&
                  activeContextRef.current.date === dateSnap
                ) {
                  savedLaborInputIdsRef.current = new Set(laborSnap.filter(hasLaborRowInput).map((l) => l.id));
                  setSavedLaborSigs(buildMap(laborSnap, buildLaborRowSignature));
                }
              }
              return ok;
            })
        );
      }
      if (!isOperatorLocked && dirtyTabsRef.current.operators) {
        const opSnap = operators;
        const supSnap = selectedSupervisorId;
        const dateSnap = selectedDate;
        const clearedIds = opSnap
          .filter((o) => savedOperatorInputIdsRef.current.has(o.id) && !hasOperatorRowInput(o))
          .map((o) => o.id);
        tasks.push(
          supervisorStorage
            .syncOperatorsToBackend(supSnap, dateSnap, opSnap, { clearedEmployeeIds: clearedIds })
            .then((ok) => {
              if (ok) {
                dirtyTabsRef.current.operators = false;
                if (
                  activeContextRef.current.supId === supSnap &&
                  activeContextRef.current.date === dateSnap
                ) {
                  savedOperatorInputIdsRef.current = new Set(opSnap.filter(hasOperatorRowInput).map((o) => o.id));
                  setSavedOperatorSigs(buildMap(opSnap, buildOperatorRowSignature));
                }
              }
              return ok;
            })
        );
      }
      if (!isEquipmentLocked && dirtyTabsRef.current.equipment) {
        const eqSnap = equipment;
        const supSnap = selectedSupervisorId;
        const dateSnap = selectedDate;
        tasks.push(
          supervisorStorage.syncEquipmentToBackend(supSnap, dateSnap, eqSnap).then((ok) => {
            if (ok) {
              dirtyTabsRef.current.equipment = false;
              if (
                activeContextRef.current.supId === supSnap &&
                activeContextRef.current.date === dateSnap
              ) {
                setSavedEquipmentSigs(buildMap(eqSnap, buildEquipmentRowSignature));
              }
            }
            return ok;
          })
        );
      }
      const results = tasks.length > 0 ? await Promise.all(tasks) : [];
      const allOk = flushedOk && results.every(Boolean);
      if (allOk) {
        setSaveError(null);
        setSaveState('saved');
        setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        toast.success(hadPending || tasks.length > 0 ? 'Draft saved to server.' : 'All changes are already saved.');
      } else {
        setSaveError('Some entries failed to save.');
        setSaveState('error');
        toast.warning('Some entries failed to save.');
      }
      await refreshSheetStatuses(selectedDate);
      void invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate);
    } catch (err) {
      const msg = getErrorMessage(err, 'Failed to save draft.');
      setSaveError(msg);
      setSaveState('error');
      toast.error(msg);
    }
  }, [
    selectedSupervisorId,
    isDayLocked,
    isLaborLocked,
    isOperatorLocked,
    isEquipmentLocked,
    loadError,
    flushPendingSaves,
    selectedDate,
    laborers,
    operators,
    equipment,
    refreshSheetStatuses,
    queryClient,
  ]);

  // Submit & Lock (supports per-tab scope: 'labor' | 'operators' | 'equipment' | 'all')
  const handleSubmitAndLock = useCallback(
    async (scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all') => {
      if (!selectedSupervisorId) return;
      setIsSubmitting(true);
      setApprovalBlockError(null);
      try {
        await flushPendingSaves(scope);
        const needsSync =
          scope === 'labor'
            ? dirtyTabsRef.current.labor
            : scope === 'operators'
            ? dirtyTabsRef.current.operators
            : scope === 'equipment'
            ? dirtyTabsRef.current.equipment
            : dirtyTabsRef.current.labor ||
              dirtyTabsRef.current.operators ||
              dirtyTabsRef.current.equipment;

        const submitRes = await supervisorStorage.submitDayToBackend(
          selectedSupervisorId,
          selectedDate,
          laborers,
          operators,
          equipment,
          scope,
          { skipSync: !needsSync }
        );
        if (scope === 'labor' || scope === 'all') dirtyTabsRef.current.labor = false;
        if (scope === 'operators' || scope === 'all') dirtyTabsRef.current.operators = false;
        if (scope === 'equipment' || scope === 'all') dirtyTabsRef.current.equipment = false;

        setDayStatus((prev) => ({
          ...prev,
          status: submitRes.status || prev.status,
          laborStatus: submitRes.laborStatus || prev.laborStatus,
          operatorStatus: submitRes.operatorStatus || prev.operatorStatus,
          equipmentStatus: submitRes.equipmentStatus || prev.equipmentStatus,
          isLocked: submitRes.isLocked ?? prev.isLocked,
          submittedAt: submitRes.submittedAt ?? prev.submittedAt,
          isFallback: false,
        }));
        const label =
          scope === 'labor'
            ? 'Labor tab'
            : scope === 'operators'
            ? 'Operators tab'
            : scope === 'equipment'
            ? 'Equipment tab'
            : 'Daily sheet';
        toast.success(`${label} submitted & locked.`, { title: 'Submitted' });
        await Promise.all([
          loadSupervisorData(selectedSupervisorId, selectedDate, false, {
            scope,
            includePastRoster: false,
            includeUsualTimes: false,
          }),
          refreshSheetStatuses(selectedDate),
          invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate),
        ]);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to submit entries.'));
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      selectedSupervisorId,
      selectedDate,
      laborers,
      operators,
      equipment,
      flushPendingSaves,
      loadSupervisorData,
      refreshSheetStatuses,
      queryClient,
    ]
  );

  // Submit & Approve (1-Click Admin Finalization, supports per-tab scope & already-submitted tabs)
  const handleSubmitAndApprove = useCallback(
    async (scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all') => {
      if (!selectedSupervisorId) return;
      setIsApproving(true);
      setApprovalBlockError(null);
      try {
        const alreadySubmittedForScope =
          scope === 'labor'
            ? isLaborLocked
            : scope === 'operators'
            ? isOperatorLocked
            : scope === 'equipment'
            ? isEquipmentLocked
            : isDayLocked;

        if (!alreadySubmittedForScope) {
          await flushPendingSaves(scope);
          const needsSync =
            scope === 'labor'
              ? dirtyTabsRef.current.labor
              : scope === 'operators'
              ? dirtyTabsRef.current.operators
              : scope === 'equipment'
              ? dirtyTabsRef.current.equipment
              : dirtyTabsRef.current.labor ||
                dirtyTabsRef.current.operators ||
                dirtyTabsRef.current.equipment;

          const submitRes = await supervisorStorage.submitDayToBackend(
            selectedSupervisorId,
            selectedDate,
            laborers,
            operators,
            equipment,
            scope,
            { skipSync: !needsSync }
          );
          if (scope === 'labor' || scope === 'all') dirtyTabsRef.current.labor = false;
          if (scope === 'operators' || scope === 'all') dirtyTabsRef.current.operators = false;
          if (scope === 'equipment' || scope === 'all') dirtyTabsRef.current.equipment = false;

          setDayStatus((prev) => ({
            ...prev,
            status: submitRes.status || prev.status,
            laborStatus: submitRes.laborStatus || prev.laborStatus,
            operatorStatus: submitRes.operatorStatus || prev.operatorStatus,
            equipmentStatus: submitRes.equipmentStatus || prev.equipmentStatus,
            isLocked: submitRes.isLocked ?? prev.isLocked,
            submittedAt: submitRes.submittedAt ?? prev.submittedAt,
            isFallback: false,
          }));
        }

        await approveSupervisor(selectedSupervisorId, selectedDate, scope);
        const label =
          scope === 'labor'
            ? 'Labor tab'
            : scope === 'operators'
            ? 'Operators tab'
            : scope === 'equipment'
            ? 'Equipment tab'
            : 'Daily sheet';
        toast.success(
          alreadySubmittedForScope ? `${label} approved!` : `${label} submitted & approved!`,
          { title: 'Approved' }
        );
        await Promise.all([
          loadSupervisorData(selectedSupervisorId, selectedDate, false, {
            scope,
            includePastRoster: false,
            includeUsualTimes: false,
          }),
          refreshSheetStatuses(selectedDate),
          invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate),
        ]);
      } catch (err) {
        const msg = getErrorMessage(err, 'Could not approve entries.');
        setApprovalBlockError(msg);
        toast.error(msg, { title: 'Approval Blocked' });
        await Promise.all([
          loadSupervisorData(selectedSupervisorId, selectedDate, false, {
            scope,
            includePastRoster: false,
            includeUsualTimes: false,
          }),
          refreshSheetStatuses(selectedDate),
        ]);
      } finally {
        setIsApproving(false);
      }
    },
    [
      selectedSupervisorId,
      selectedDate,
      isDayLocked,
      isLaborLocked,
      isOperatorLocked,
      isEquipmentLocked,
      laborers,
      operators,
      equipment,
      flushPendingSaves,
      loadSupervisorData,
      refreshSheetStatuses,
      queryClient,
    ]
  );

  // Re-Open Submitted / Approved Sheet (or single tab) back to Draft
  const handleReopenToDraft = useCallback(
    async (reason?: string, scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all') => {
      if (!selectedSupervisorId) return;
      setIsReopening(true);
      setApprovalBlockError(null);
      try {
        await rejectSupervisor(
          selectedSupervisorId,
          selectedDate,
          reason || 'Re-opened by Admin for editing',
          scope
        );
        const label =
          scope === 'labor'
            ? 'Labor tab'
            : scope === 'operators'
            ? 'Operators tab'
            : scope === 'equipment'
            ? 'Equipment tab'
            : 'Daily sheet';
        toast.info(`${label} unlocked to editable draft.`, { title: 'Re-Opened' });
        await Promise.all([
          loadSupervisorData(selectedSupervisorId, selectedDate, false, {
            scope,
            includePastRoster: false,
            includeUsualTimes: true,
          }),
          refreshSheetStatuses(selectedDate),
          invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate),
        ]);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to re-open sheet.'));
      } finally {
        setIsReopening(false);
      }
    },
    [selectedSupervisorId, selectedDate, loadSupervisorData, refreshSheetStatuses, queryClient]
  );

  const selectedSupervisor = useMemo(
    () => supervisors.find((s) => s.id === selectedSupervisorId) || null,
    [supervisors, selectedSupervisorId]
  );

  // Per-row unsaved ID sets compared against the last backend-confirmed snapshot.
  const emptyLaborSig = useMemo(() => buildLaborRowSignature({} as LaborerEntry), []);
  const emptyOperatorSig = useMemo(() => buildOperatorRowSignature({} as OperatorEntry), []);
  const emptyEquipmentSig = useMemo(() => buildEquipmentRowSignature({} as EquipmentLogEntry), []);

  const unsavedLaborIds = useMemo(() => {
    const ids = new Set<string>();
    for (const l of laborers) {
      const liveSig = buildLaborRowSignature(l);
      const savedSig = savedLaborSigs[l.id];
      if (savedSig !== liveSig && (hasLaborRowInput(l) || (savedSig !== undefined && savedSig !== emptyLaborSig))) {
        ids.add(l.id);
      }
    }
    return ids;
  }, [laborers, savedLaborSigs, emptyLaborSig]);

  const unsavedOperatorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of operators) {
      const liveSig = buildOperatorRowSignature(o);
      const savedSig = savedOperatorSigs[o.id];
      if (savedSig !== liveSig && (hasOperatorRowInput(o) || (savedSig !== undefined && savedSig !== emptyOperatorSig))) {
        ids.add(o.id);
      }
    }
    return ids;
  }, [operators, savedOperatorSigs, emptyOperatorSig]);

  const unsavedEquipmentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of equipment) {
      const liveSig = buildEquipmentRowSignature(e);
      const savedSig = savedEquipmentSigs[e.id];
      if (savedSig !== liveSig && (hasEquipmentRowInput(e) || (savedSig !== undefined && savedSig !== emptyEquipmentSig))) {
        ids.add(e.id);
      }
    }
    return ids;
  }, [equipment, savedEquipmentSigs, emptyEquipmentSig]);

  return {
    selectedDate,
    setSelectedDate,
    selectedSupervisorId,
    setSelectedSupervisorId,
    activeTab,
    setActiveTab,
    selectedSupervisor,
    supervisors,
    loadingSupervisors,
    sheetStatuses,
    currentSite,
    mealPolicy,
    dayRule,
    activityOptions,
    subcontractors,
    sitePoolEquipment,
    laborers,
    operators,
    equipment,
    unsavedLaborIds,
    unsavedOperatorIds,
    unsavedEquipmentIds,
    dayStatus,
    laborStatus,
    operatorStatus,
    equipmentStatus,
    isDayLocked,
    isLaborLocked,
    isOperatorLocked,
    isEquipmentLocked,
    loadingRecords,
    loadError,
    pastRosterInfo,
    isCopyingRoster,
    saveState,
    saveError,
    lastSavedTime,
    isSubmitting,
    isApproving,
    isReopening,
    approvalBlockError,
    setApprovalBlockError,
    updateLaborers,
    updateOperators,
    updateEquipment,
    loadPreviousRosterOnly,
    addLaborersFromPool,
    removeLaborer,
    addOperatorsFromPool,
    removeOperator,
    addEquipmentFromPool,
    removeEquipment,
    handleSaveDraft,
    handleSubmitAndLock,
    handleSubmitAndApprove,
    handleReopenToDraft,
    refreshCurrent: () => {
      void invalidateSiteLaborPool(queryClient, currentSiteIdRef.current, selectedDate);
      return loadSupervisorData(selectedSupervisorId, selectedDate, true);
    },
  };
}
