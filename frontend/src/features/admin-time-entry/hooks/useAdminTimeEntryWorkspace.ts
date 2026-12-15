/**
 * useAdminTimeEntryWorkspace.ts
 *
 * Central state & orchestration hook for the Admin Daily Time Entry Workspace.
 * Reuses existing supervisorStorageService, assignmentService, approvalService,
 * calendarService, and tenantService endpoints with zero backend changes required.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch, API_URL } from '../../../config/api';
import { useAuth } from '../../../context/AuthContext';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';
import { getTodayLocalDateString, parseLocalDate } from '../../../utils/dateUtils';
import type { SiteMealPolicyConfig } from '../../supervisor/utils/timeUtils';
import {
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
  const [searchParams, setSearchParams] = useSearchParams();

  // Initialize date & supervisor from deep link params if provided (e.g., from ApprovalsPage)
  const [selectedDate, setSelectedDateState] = useState<string>(() => {
    const paramDate = searchParams.get('date');
    if (paramDate && /^\d{4}-\d{2}-\d{2}$/.test(paramDate)) return paramDate;
    return getTodayLocalDateString();
  });

  const [selectedSupervisorId, setSelectedSupervisorIdState] = useState<string>(() => {
    return searchParams.get('supervisorId') || '';
  });

  const [currentSite, setCurrentSite] = useState<SiteProject>(() =>
    supervisorStorage.getActiveSite()
  );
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
  const [pastRosterInfo, setPastRosterInfo] = useState<PastRosterInfo | null>(null);
  const [isCopyingRoster, setIsCopyingRoster] = useState<boolean>(false);

  // Sync & action states
  const [saveState, setSaveState] = useState<SaveSyncState>('idle');
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isReopening, setIsReopening] = useState<boolean>(false);
  const [approvalBlockError, setApprovalBlockError] = useState<string | null>(null);

  // Debounced save timers + refs for safe flushing across fast supervisor/date switches
  const laborTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const equipmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pendingLaborRef = useRef<{ supId: string; date: string; data: LaborerEntry[] } | null>(null);
  const pendingOperatorRef = useRef<{ supId: string; date: string; data: OperatorEntry[] } | null>(null);
  const pendingEquipmentRef = useRef<{ supId: string; date: string; data: EquipmentLogEntry[] } | null>(null);
  const loadSeqRef = useRef<number>(0);

  const isDayLocked = dayStatus.isLocked || dayStatus.status === 'submitted' || dayStatus.status === 'approved';
  const laborStatus = dayStatus.laborStatus || (isDayLocked ? (dayStatus.status === 'approved' ? 'approved' : 'submitted') : 'draft');
  const operatorStatus = dayStatus.operatorStatus || (isDayLocked ? (dayStatus.status === 'approved' ? 'approved' : 'submitted') : 'draft');
  const equipmentStatus = dayStatus.equipmentStatus || (isDayLocked ? (dayStatus.status === 'approved' ? 'approved' : 'submitted') : 'draft');

  const isLaborLocked = isDayLocked || laborStatus === 'submitted' || laborStatus === 'approved';
  const isOperatorLocked = isDayLocked || operatorStatus === 'submitted' || operatorStatus === 'approved';
  const isEquipmentLocked = isDayLocked || equipmentStatus === 'submitted' || equipmentStatus === 'approved';

  // Keep URL query params cleanly synced (without cluttering history)
  const syncUrlParams = useCallback(
    (date: string, supId: string) => {
      const next = new URLSearchParams();
      if (date) next.set('date', date);
      if (supId) next.set('supervisorId', supId);
      setSearchParams(next, { replace: true });
    },
    [setSearchParams]
  );

  // Flush any queued edits before switching supervisor/date or submitting
  const flushPendingSaves = useCallback(async () => {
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

    const tasks: Promise<boolean>[] = [];
    if (pendingLaborRef.current) {
      const snap = pendingLaborRef.current;
      pendingLaborRef.current = null;
      tasks.push(supervisorStorage.syncLaborersToBackend(snap.supId, snap.date, snap.data));
    }
    if (pendingOperatorRef.current) {
      const snap = pendingOperatorRef.current;
      pendingOperatorRef.current = null;
      tasks.push(supervisorStorage.syncOperatorsToBackend(snap.supId, snap.date, snap.data));
    }
    if (pendingEquipmentRef.current) {
      const snap = pendingEquipmentRef.current;
      pendingEquipmentRef.current = null;
      tasks.push(supervisorStorage.syncEquipmentToBackend(snap.supId, snap.date, snap.data));
    }

    if (tasks.length === 0) return true;
    setSaveState('saving');
    try {
      const results = await Promise.all(tasks);
      const ok = results.every(Boolean);
      setSaveState(ok ? 'saved' : 'error');
      if (ok) {
        setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
      return ok;
    } catch (err) {
      setSaveState('error');
      throw err;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (laborTimerRef.current) clearTimeout(laborTimerRef.current);
      if (operatorTimerRef.current) clearTimeout(operatorTimerRef.current);
      if (equipmentTimerRef.current) clearTimeout(equipmentTimerRef.current);
    };
  }, []);

  const userId = user?.id;
  const userTenantId = user?.tenantId;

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
    async (supId: string, date: string, showSpinner: boolean = true) => {
      const seq = ++loadSeqRef.current;
      if (!supId) {
        setLaborers([]);
        setOperators([]);
        setEquipment([]);
        setDayStatus(DEFAULT_DAY_STATUS);
        setPastRosterInfo(null);
        setApprovalBlockError(null);
        setSaveState('idle');
        return;
      }

      if (showSpinner) setLoadingRecords(true);
      setApprovalBlockError(null);

      try {
        const [freshStatus, freshLabor, freshOps, freshEquip, pastLabor, pastOps] =
          await Promise.all([
            supervisorStorage.fetchDayStatus(supId, date),
            supervisorStorage.getAssignedEmployees(supId, date),
            supervisorStorage.fetchOperators(supId, date),
            supervisorStorage.fetchEquipment(supId, date),
            supervisorStorage.getPastGangsForSupervisor(supId, date, 5),
            supervisorStorage.getPastOperatorsForSupervisor(supId, date, 5),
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
        setLaborers(laborLocked ? freshLabor : withDefaultLaborActivity(freshLabor));
        setOperators(freshOps);
        setEquipment(equipLocked ? freshEquip : withDefaultEquipmentActivity(freshEquip));
        setSaveState('idle');

        // Determine most recent working day prior to `date` for 1-click Load Roster Only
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
      } catch (err) {
        if (seq === loadSeqRef.current) {
          console.warn('Error loading supervisor records:', err);
          toast.error('Could not load supervisor sheet records.');
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingRecords(false);
        }
      }
    },
    []
  );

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
      await flushPendingSaves().catch(() => {});
      setSelectedDateState(nextDate);
      syncUrlParams(nextDate, selectedSupervisorId);
    },
    [selectedDate, selectedSupervisorId, flushPendingSaves, syncUrlParams]
  );

  const setSelectedSupervisorId = useCallback(
    async (nextSupId: string) => {
      if (nextSupId === selectedSupervisorId) return;
      await flushPendingSaves().catch(() => {});
      setSelectedSupervisorIdState(nextSupId);
      syncUrlParams(selectedDate, nextSupId);
    },
    [selectedDate, selectedSupervisorId, flushPendingSaves, syncUrlParams]
  );

  // Debounced auto-save handlers
  const updateLaborers = useCallback(
    (updater: LaborerEntry[] | ((prev: LaborerEntry[]) => LaborerEntry[])) => {
      if (isLaborLocked || !selectedSupervisorId) return;
      setLaborers((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const supId = selectedSupervisorId;
        const dateSnap = selectedDate;
        pendingLaborRef.current = { supId, date: dateSnap, data: next };
        setSaveState('pending');

        if (laborTimerRef.current) clearTimeout(laborTimerRef.current);
        laborTimerRef.current = setTimeout(async () => {
          laborTimerRef.current = null;
          const snap = pendingLaborRef.current;
          if (!snap) return;
          pendingLaborRef.current = null;
          setSaveState('saving');
          try {
            const ok = await supervisorStorage.syncLaborersToBackend(
              snap.supId,
              snap.date,
              snap.data
            );
            if (!pendingLaborRef.current && !pendingOperatorRef.current && !pendingEquipmentRef.current) {
              setSaveState(ok ? 'saved' : 'error');
              if (ok) {
                setLastSavedTime(
                  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                );
              }
            }
          } catch (err) {
            if (err instanceof DayLockedError) {
              toast.warning(err.message, { title: 'Sheet Locked' });
              void loadSupervisorData(supId, dateSnap, false);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            }
            setSaveState('error');
          }
        }, 800);

        return next;
      });
    },
    [isLaborLocked, selectedSupervisorId, selectedDate, loadSupervisorData]
  );

  const updateOperators = useCallback(
    (updater: OperatorEntry[] | ((prev: OperatorEntry[]) => OperatorEntry[])) => {
      if (isOperatorLocked || !selectedSupervisorId) return;
      setOperators((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const supId = selectedSupervisorId;
        const dateSnap = selectedDate;
        pendingOperatorRef.current = { supId, date: dateSnap, data: next };
        setSaveState('pending');

        if (operatorTimerRef.current) clearTimeout(operatorTimerRef.current);
        operatorTimerRef.current = setTimeout(async () => {
          operatorTimerRef.current = null;
          const snap = pendingOperatorRef.current;
          if (!snap) return;
          pendingOperatorRef.current = null;
          setSaveState('saving');
          try {
            const ok = await supervisorStorage.syncOperatorsToBackend(
              snap.supId,
              snap.date,
              snap.data
            );
            if (!pendingLaborRef.current && !pendingOperatorRef.current && !pendingEquipmentRef.current) {
              setSaveState(ok ? 'saved' : 'error');
              if (ok) {
                setLastSavedTime(
                  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                );
              }
            }
          } catch (err) {
            if (err instanceof DayLockedError) {
              toast.warning(err.message, { title: 'Sheet Locked' });
              void loadSupervisorData(supId, dateSnap, false);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            }
            setSaveState('error');
          }
        }, 800);

        return next;
      });
    },
    [isOperatorLocked, selectedSupervisorId, selectedDate, loadSupervisorData]
  );

  const updateEquipment = useCallback(
    (updater: EquipmentLogEntry[] | ((prev: EquipmentLogEntry[]) => EquipmentLogEntry[])) => {
      if (isEquipmentLocked || !selectedSupervisorId) return;
      setEquipment((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        const supId = selectedSupervisorId;
        const dateSnap = selectedDate;
        pendingEquipmentRef.current = { supId, date: dateSnap, data: next };
        setSaveState('pending');

        if (equipmentTimerRef.current) clearTimeout(equipmentTimerRef.current);
        equipmentTimerRef.current = setTimeout(async () => {
          equipmentTimerRef.current = null;
          const snap = pendingEquipmentRef.current;
          if (!snap) return;
          pendingEquipmentRef.current = null;
          setSaveState('saving');
          try {
            const ok = await supervisorStorage.syncEquipmentToBackend(
              snap.supId,
              snap.date,
              snap.data
            );
            if (!pendingLaborRef.current && !pendingOperatorRef.current && !pendingEquipmentRef.current) {
              setSaveState(ok ? 'saved' : 'error');
              if (ok) {
                setLastSavedTime(
                  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                );
              }
            }
          } catch (err) {
            if (err instanceof DayLockedError) {
              toast.warning(err.message, { title: 'Sheet Locked' });
              void loadSupervisorData(supId, dateSnap, false);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            }
            setSaveState('error');
          }
        }, 800);

        return next;
      });
    },
    [isEquipmentLocked, selectedSupervisorId, selectedDate, loadSupervisorData]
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
  ]);

  // Add / Remove from Site Pool (persisted immediately to backend assignments)
  const addLaborersFromPool = useCallback(
    async (newLaborers: LaborerEntry[]) => {
      if (isLaborLocked || !selectedSupervisorId) return;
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
        updateLaborers((prev) => [...prev, ...enriched]);
        toast.success(`Added ${toAdd.length} laborer(s) to sheet.`);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to add laborers to supervisor sheet.'));
      }
    },
    [isLaborLocked, selectedSupervisorId, selectedDate, laborers, updateLaborers]
  );

  const removeLaborer = useCallback(
    async (laborerId: string) => {
      if (isLaborLocked || !selectedSupervisorId) return;
      updateLaborers((prev) => prev.filter((l) => l.id !== laborerId));
      try {
        await assignmentService.unassign(selectedDate, laborerId, selectedSupervisorId);
      } catch (err) {
        console.warn('Unassign laborer error:', err);
      }
    },
    [isLaborLocked, selectedSupervisorId, selectedDate, updateLaborers]
  );

  const addOperatorsFromPool = useCallback(
    async (newOps: OperatorEntry[]) => {
      if (isOperatorLocked || !selectedSupervisorId) return;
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
        updateOperators((prev) => [...prev, ...enriched]);
        toast.success(`Added ${toAdd.length} operator(s) to sheet.`);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to add operators to supervisor sheet.'));
      }
    },
    [isOperatorLocked, selectedSupervisorId, selectedDate, operators, updateOperators]
  );

  const removeOperator = useCallback(
    async (operatorId: string) => {
      if (isOperatorLocked || !selectedSupervisorId) return;
      updateOperators((prev) => prev.filter((o) => o.id !== operatorId));
      try {
        await assignmentService.unassignOperator(operatorId, selectedDate, selectedSupervisorId);
      } catch (err) {
        console.warn('Unassign operator error:', err);
      }
    },
    [isOperatorLocked, selectedSupervisorId, selectedDate, updateOperators]
  );

  const addEquipmentFromPool = useCallback(
    async (newEntry: EquipmentLogEntry) => {
      if (isEquipmentLocked || !selectedSupervisorId) return;
      if (equipment.some((e) => e.id === newEntry.id)) return;
      try {
        await assignmentService.assignEquipment(
          selectedDate,
          selectedSupervisorId,
          [newEntry.id]
        );
        updateEquipment((prev) => [...withDefaultEquipmentActivity([newEntry]), ...prev]);
        toast.success(`Added ${newEntry.code} to equipment log.`);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to add equipment to supervisor sheet.'));
      }
    },
    [isEquipmentLocked, selectedSupervisorId, selectedDate, equipment, updateEquipment]
  );

  const removeEquipment = useCallback(
    async (eqId: string) => {
      if (isEquipmentLocked || !selectedSupervisorId) return;
      updateEquipment((prev) => prev.filter((e) => e.id !== eqId));
      try {
        await assignmentService.unassignEquipment(eqId, selectedDate, selectedSupervisorId);
      } catch (err) {
        console.warn('Unassign equipment error:', err);
      }
    },
    [isEquipmentLocked, selectedSupervisorId, selectedDate, updateEquipment]
  );

  // Manual Save Draft (only syncs unlocked tabs)
  const handleSaveDraft = useCallback(async () => {
    if (!selectedSupervisorId || isDayLocked) return;
    setSaveState('saving');
    try {
      await flushPendingSaves();
      const tasks: Promise<boolean>[] = [];
      if (!isLaborLocked) {
        tasks.push(supervisorStorage.syncLaborersToBackend(selectedSupervisorId, selectedDate, laborers));
      }
      if (!isOperatorLocked) {
        tasks.push(supervisorStorage.syncOperatorsToBackend(selectedSupervisorId, selectedDate, operators));
      }
      if (!isEquipmentLocked) {
        tasks.push(supervisorStorage.syncEquipmentToBackend(selectedSupervisorId, selectedDate, equipment));
      }
      const results = await Promise.all(tasks);
      const allOk = results.every(Boolean);
      if (allOk) {
        setSaveState('saved');
        setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        toast.success('Draft saved to server.');
      } else {
        setSaveState('error');
        toast.warning('Some entries failed to save.');
      }
      await refreshSheetStatuses(selectedDate);
    } catch (err) {
      setSaveState('error');
      toast.error(getErrorMessage(err, 'Failed to save draft.'));
    }
  }, [
    selectedSupervisorId,
    isDayLocked,
    isLaborLocked,
    isOperatorLocked,
    isEquipmentLocked,
    flushPendingSaves,
    selectedDate,
    laborers,
    operators,
    equipment,
    refreshSheetStatuses,
  ]);

  // Submit & Lock (supports per-tab scope: 'labor' | 'operators' | 'equipment' | 'all')
  const handleSubmitAndLock = useCallback(
    async (scope: 'labor' | 'operators' | 'equipment' | 'all' = 'all') => {
      if (!selectedSupervisorId) return;
      setIsSubmitting(true);
      setApprovalBlockError(null);
      try {
        await flushPendingSaves();
        const submitRes = await supervisorStorage.submitDayToBackend(
          selectedSupervisorId,
          selectedDate,
          laborers,
          operators,
          equipment,
          scope
        );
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
          loadSupervisorData(selectedSupervisorId, selectedDate, false),
          refreshSheetStatuses(selectedDate),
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
          await flushPendingSaves();
          const submitRes = await supervisorStorage.submitDayToBackend(
            selectedSupervisorId,
            selectedDate,
            laborers,
            operators,
            equipment,
            scope
          );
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
          loadSupervisorData(selectedSupervisorId, selectedDate, false),
          refreshSheetStatuses(selectedDate),
        ]);
      } catch (err) {
        const msg = getErrorMessage(err, 'Could not approve entries.');
        setApprovalBlockError(msg);
        toast.error(msg, { title: 'Approval Blocked' });
        await Promise.all([
          loadSupervisorData(selectedSupervisorId, selectedDate, false),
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
          loadSupervisorData(selectedSupervisorId, selectedDate, false),
          refreshSheetStatuses(selectedDate),
        ]);
      } catch (err) {
        toast.error(getErrorMessage(err, 'Failed to re-open sheet.'));
      } finally {
        setIsReopening(false);
      }
    },
    [selectedSupervisorId, selectedDate, loadSupervisorData, refreshSheetStatuses]
  );

  const selectedSupervisor = useMemo(
    () => supervisors.find((s) => s.id === selectedSupervisorId) || null,
    [supervisors, selectedSupervisorId]
  );

  return {
    selectedDate,
    setSelectedDate,
    selectedSupervisorId,
    setSelectedSupervisorId,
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
    dayStatus,
    laborStatus,
    operatorStatus,
    equipmentStatus,
    isDayLocked,
    isLaborLocked,
    isOperatorLocked,
    isEquipmentLocked,
    loadingRecords,
    pastRosterInfo,
    isCopyingRoster,
    saveState,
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
    refreshCurrent: () => loadSupervisorData(selectedSupervisorId, selectedDate, true),
  };
}
