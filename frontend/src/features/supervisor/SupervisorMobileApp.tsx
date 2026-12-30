import { useState, useEffect, useRef } from 'react';
import { UserCheck, Loader2, AlertTriangle, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { toast } from '../../context/ToastContext';
import { getErrorMessage } from '../../utils/apiError';
import {
  getAll as fetchProjectSupervisors,
  type Supervisor as ProjectSupervisor,
} from '../supervisors/services/supervisorService';
import { 
  supervisorStorage, 
  DayLockedError,
  TimeConflictError,
  SheetValidationError,
  type LaborerEntry, 
  type OperatorEntry, 
  type EquipmentLogEntry, 
  type SiteProject,
  type SupervisorDayStatus
} from './services/supervisorStorageService';

// Layout & Components
import { SupervisorTopBar } from './components/SupervisorTopBar';
import { SupervisorDrawer } from './components/SupervisorDrawer';
import { SupervisorSubHeader } from './components/SupervisorSubHeader';
import { SupervisorBottomNav, type SupervisorTabKey } from './components/SupervisorBottomNav';
import { SupervisorNotificationModal } from './components/SupervisorNotificationModal';
import { fetchSupervisorReminders, type CalendarEvent } from '../calendar/services/calendarEventService';
import { 
  initializeNotifications, 
  notifyNewAdminEvents 
} from '../../services/localNotificationService';
import { initPushNotifications } from '../../services/pushNotificationService';

// 5 Dedicated Tab Views
import { SupervisorDashboardView } from './views/SupervisorDashboardView';
import { LaborEntryView } from './views/LaborEntryView';
import { OperatorEntryView } from './views/OperatorEntryView';
import { EquipmentLogsView } from './views/EquipmentLogsView';
import { DailySummaryView } from './views/DailySummaryView';

import { getTodayLocalDateString } from '../../utils/dateUtils';

export default function SupervisorMobileApp() {
  const { user } = useAuth();

  // State
  const [activeTab, setActiveTab] = useState<SupervisorTabKey>('dashboard');
  const [currentSite, setCurrentSite] = useState<SiteProject>(() => supervisorStorage.getActiveSite());
  const [availableSites, setAvailableSites] = useState<SiteProject[]>(() => supervisorStorage.getAvailableSites());
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayLocalDateString());

  // Admin / Super Admin acting-as-supervisor selection
  const isAdminActing = user?.role === 'admin' || user?.role === 'super_admin';
  const [supervisors, setSupervisors] = useState<ProjectSupervisor[]>([]);
  const [loadingSupervisors, setLoadingSupervisors] = useState(false);
  const [selectedSupervisorId, setSelectedSupervisorId] = useState<string>('');
  const effectiveSupervisorId = isAdminActing ? selectedSupervisorId : (user?.id || '');

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Sync state
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState(false);

  // Admin Reminders & Notifications state
  const [reminders, setReminders] = useState<CalendarEvent[]>([]);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [readReminderIds, setReadReminderIds] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem('maga_supervisor_read_reminders');
      return stored ? new Set(JSON.parse(stored)) : new Set<string>();
    } catch {
      return new Set<string>();
    }
  });

  // Data state per selected date
  const [laborers, setLaborers] = useState<LaborerEntry[]>([]);
  const [operators, setOperators] = useState<OperatorEntry[]>([]);
  const [equipment, setEquipment] = useState<EquipmentLogEntry[]>([]);
  const [isDayLocked, setIsDayLocked] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dayStatus, setDayStatus] = useState<SupervisorDayStatus>({
    status: 'draft',
    isLocked: false,
    submittedAt: null,
    approvedAt: null,
    remarks: null,
  });

  const isLaborLocked =
    isDayLocked || dayStatus.laborStatus === 'submitted' || dayStatus.laborStatus === 'approved';
  const isOperatorLocked =
    isDayLocked || dayStatus.operatorStatus === 'submitted' || dayStatus.operatorStatus === 'approved';
  const isEquipmentLocked =
    isDayLocked || dayStatus.equipmentStatus === 'submitted' || dayStatus.equipmentStatus === 'approved';

  // Live debounced auto-save refs (Single Source of Truth)
  const laborSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operatorSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const equipmentSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLaborSaveRef = useRef<{ supId: string; date: string; data: LaborerEntry[]; clearedIds: string[] } | null>(null);
  const pendingOperatorSaveRef = useRef<{ supId: string; date: string; data: OperatorEntry[]; clearedIds: string[] } | null>(null);
  const pendingEquipmentSaveRef = useRef<{ supId: string; date: string; data: EquipmentLogEntry[] } | null>(null);
  const inFlightCountsRef = useRef<{ labor: number; operators: number; equipment: number }>({
    labor: 0,
    operators: 0,
    equipment: 0,
  });
  const inFlightPromisesRef = useRef<{
    labor: Promise<void> | null;
    operators: Promise<void> | null;
    equipment: Promise<void> | null;
  }>({ labor: null, operators: null, equipment: null });
  // Track rows that actually had server-confirmed input so explicit clearing sends
  // `clearedEmployeeIds` without wiping untouched blank workers edited on another device.
  const savedLaborInputIdsRef = useRef<Set<string>>(new Set());
  const savedOperatorInputIdsRef = useRef<Set<string>>(new Set());
  const loadSeqRef = useRef<number>(0);
  const activeContextRef = useRef<{ supId: string; date: string }>({
    supId: effectiveSupervisorId,
    date: selectedDate,
  });
  useEffect(() => {
    activeContextRef.current = { supId: effectiveSupervisorId, date: selectedDate };
  }, [effectiveSupervisorId, selectedDate]);

  const isCheckingServerRef = useRef<boolean>(false);
  const lastSyncVersionRef = useRef<string | null>(null);
  const lastIsLockedRef = useRef<boolean>(false);
  const lastStatusRef = useRef<SupervisorDayStatus['status']>('draft');
  const [statusToast, setStatusToast] = useState<{ type: 'returned' | 'approved' | 'info'; message: string } | null>(null);
  const statusToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasLaborInput = (l: LaborerEntry) =>
    Boolean(
      l.inTime ||
        l.outTime ||
        Number(l.additionalHours || 0) > 0 ||
        (l.activities || []).some((a) => Number(a.hours || 0) > 0)
    );

  const hasOperatorInput = (o: OperatorEntry) =>
    Boolean(
      o.inTime ||
        o.outTime ||
        Number(o.additionalHours || 0) > 0 ||
        (o.equipmentSplits || []).some((s) => Number(s.hours || 0) > 0)
    );

  const recomputePendingSync = () => {
    const hasPending = Boolean(
      pendingLaborSaveRef.current ||
        pendingOperatorSaveRef.current ||
        pendingEquipmentSaveRef.current ||
        laborSaveTimeoutRef.current ||
        operatorSaveTimeoutRef.current ||
        equipmentSaveTimeoutRef.current ||
        inFlightCountsRef.current.labor > 0 ||
        inFlightCountsRef.current.operators > 0 ||
        inFlightCountsRef.current.equipment > 0
    );
    setPendingSyncCount(hasPending ? 1 : 0);
  };

  const showStatusToast = (type: 'returned' | 'approved' | 'info', message: string) => {
    setStatusToast({ type, message });
    if (statusToastTimerRef.current) clearTimeout(statusToastTimerRef.current);
    statusToastTimerRef.current = setTimeout(() => setStatusToast(null), 6000);
  };

  const hasPendingLocalEdits = () =>
    Boolean(
      laborSaveTimeoutRef.current ||
        operatorSaveTimeoutRef.current ||
        equipmentSaveTimeoutRef.current ||
        pendingLaborSaveRef.current ||
        pendingOperatorSaveRef.current ||
        pendingEquipmentSaveRef.current ||
        inFlightCountsRef.current.labor > 0 ||
        inFlightCountsRef.current.operators > 0 ||
        inFlightCountsRef.current.equipment > 0
    );

  const flushPendingSaves = async () => {
    if (laborSaveTimeoutRef.current) {
      clearTimeout(laborSaveTimeoutRef.current);
      laborSaveTimeoutRef.current = null;
    }
    if (operatorSaveTimeoutRef.current) {
      clearTimeout(operatorSaveTimeoutRef.current);
      operatorSaveTimeoutRef.current = null;
    }
    if (equipmentSaveTimeoutRef.current) {
      clearTimeout(equipmentSaveTimeoutRef.current);
      equipmentSaveTimeoutRef.current = null;
    }

    const waiters: Promise<void>[] = [];
    if (inFlightPromisesRef.current.labor) waiters.push(inFlightPromisesRef.current.labor);
    if (inFlightPromisesRef.current.operators) waiters.push(inFlightPromisesRef.current.operators);
    if (inFlightPromisesRef.current.equipment) waiters.push(inFlightPromisesRef.current.equipment);
    if (waiters.length > 0) {
      await Promise.allSettled(waiters);
    }

    const tasks: Promise<void>[] = [];
    if (pendingLaborSaveRef.current) {
      tasks.push(flushLaborSaveQueue());
    }
    if (pendingOperatorSaveRef.current) {
      tasks.push(flushOperatorSaveQueue());
    }
    if (pendingEquipmentSaveRef.current) {
      tasks.push(flushEquipmentSaveQueue());
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
    recomputePendingSync();
  };

  useEffect(() => {
    return () => {
      if (laborSaveTimeoutRef.current) {
        clearTimeout(laborSaveTimeoutRef.current);
        laborSaveTimeoutRef.current = null;
      }
      if (operatorSaveTimeoutRef.current) {
        clearTimeout(operatorSaveTimeoutRef.current);
        operatorSaveTimeoutRef.current = null;
      }
      if (equipmentSaveTimeoutRef.current) {
        clearTimeout(equipmentSaveTimeoutRef.current);
        equipmentSaveTimeoutRef.current = null;
      }
      if (statusToastTimerRef.current) clearTimeout(statusToastTimerRef.current);
      // Fire-and-forget flush of any edits queued inside the 800ms debounce window before unmount
      if (pendingLaborSaveRef.current) {
        const snap = pendingLaborSaveRef.current;
        pendingLaborSaveRef.current = null;
        void supervisorStorage
          .syncLaborersToBackend(snap.supId, snap.date, snap.data, { clearedEmployeeIds: snap.clearedIds })
          .catch(() => {});
      }
      if (pendingOperatorSaveRef.current) {
        const snap = pendingOperatorSaveRef.current;
        pendingOperatorSaveRef.current = null;
        void supervisorStorage
          .syncOperatorsToBackend(snap.supId, snap.date, snap.data, { clearedEmployeeIds: snap.clearedIds })
          .catch(() => {});
      }
      if (pendingEquipmentSaveRef.current) {
        const snap = pendingEquipmentSaveRef.current;
        pendingEquipmentSaveRef.current = null;
        void supervisorStorage.syncEquipmentToBackend(snap.supId, snap.date, snap.data).catch(() => {});
      }
    };
  }, []);

  // Load supervisor active site on mount or when user changes
  useEffect(() => {
    supervisorStorage.fetchActiveSite(user?.id, (user as any)?.tenantId)
      .then((site) => {
        if (site) {
          setCurrentSite(site);
          setAvailableSites(supervisorStorage.getAvailableSites());
        }
      })
      .catch((err) => console.warn('Could not fetch active site for supervisor:', err));
  }, [user?.id, (user as any)?.tenantId]);

  // Load project supervisors when logged in as admin / super_admin
  useEffect(() => {
    if (!isAdminActing) return;
    let cancelled = false;
    setLoadingSupervisors(true);
    fetchProjectSupervisors(true, currentSite?.id)
      .then((list) => {
        if (cancelled) return;
        const activeList = list.filter((s) => s.status === 'active');
        setSupervisors(activeList);
        setSelectedSupervisorId((prev) =>
          prev && activeList.some((s) => s.id === prev) ? prev : ''
        );
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn('Could not load project supervisors:', err);
          setSupervisors([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSupervisors(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAdminActing, currentSite?.id]);

  // Load data whenever selectedDate or effectiveSupervisorId changes (Direct from Backend - Single Source of Truth)
  const loadShiftForContext = async (supId: string, date: string) => {
    const seq = ++loadSeqRef.current;
    // Immediately clear previous date/supervisor state & lock UI while fetching so edits
    // can never be saved against an empty or stale roster during a transition.
    setLaborers([]);
    setOperators([]);
    setEquipment([]);
    savedLaborInputIdsRef.current = new Set();
    savedOperatorInputIdsRef.current = new Set();
    setLoadError(null);
    setIsLoadingData(true);
    lastSyncVersionRef.current = null;

    try {
      const [freshStatus, freshLaborers, freshOperators, freshEquipment, freshReminders] = await Promise.all([
        supervisorStorage.fetchDayStatus(supId, date),
        supervisorStorage.getAssignedEmployees(supId, date),
        supervisorStorage.fetchOperators(supId, date),
        supervisorStorage.fetchEquipment(supId, date),
        fetchSupervisorReminders(supId, date).catch(() => []),
      ]);
      if (seq !== loadSeqRef.current) return;

      if (!freshStatus.isFallback) {
        setDayStatus(freshStatus);
        setIsDayLocked(freshStatus.isLocked);
        lastIsLockedRef.current = freshStatus.isLocked;
        lastStatusRef.current = freshStatus.status;
        lastSyncVersionRef.current = freshStatus.syncVersion ?? null;
      }
      setLaborers(freshLaborers);
      setOperators(freshOperators);
      setEquipment(freshEquipment);
      savedLaborInputIdsRef.current = new Set(freshLaborers.filter(hasLaborInput).map((l) => l.id));
      savedOperatorInputIdsRef.current = new Set(freshOperators.filter(hasOperatorInput).map((o) => o.id));
      setReminders(freshReminders);
      recomputePendingSync();
      notifyNewAdminEvents(freshReminders, () => {
        setNotificationsModalOpen(true);
      });
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const msg = getErrorMessage(err, 'Could not load shift data from server. Please retry.');
      setLoadError(msg);
      toast.error(msg, { title: 'Load Failed' });
    } finally {
      if (seq === loadSeqRef.current) {
        setIsLoadingData(false);
      }
    }
  };

  useEffect(() => {
    if (!effectiveSupervisorId) {
      loadSeqRef.current++;
      setLaborers([]);
      setOperators([]);
      setEquipment([]);
      setReminders([]);
      savedLaborInputIdsRef.current = new Set();
      savedOperatorInputIdsRef.current = new Set();
      setLoadError(null);
      setIsLoadingData(false);
      setDayStatus({
        status: 'draft',
        isLocked: false,
        submittedAt: null,
        approvedAt: null,
        remarks: null,
      });
      setIsDayLocked(false);
      lastIsLockedRef.current = false;
      lastStatusRef.current = 'draft';
      lastSyncVersionRef.current = null;
      setPendingSyncCount(0);
      return;
    }

    void loadShiftForContext(effectiveSupervisorId, selectedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, effectiveSupervisorId]);

  // Initialize native local & push notifications channel (manual refresh only — no background polling)
  useEffect(() => {
    if (!effectiveSupervisorId) return;

    initializeNotifications();
    initPushNotifications({
      onToken: (token) => {
        console.log('FCM Token ready:', token);
      },
      onNotificationReceived: () => {
        // Refresh reminders when push arrives in foreground
        fetchSupervisorReminders(effectiveSupervisorId, selectedDate)
          .then((latest) => setReminders(latest))
          .catch(() => {});
      },
      onNotificationActionPerformed: () => {
        setNotificationsModalOpen(true);
      },
    });
  }, [effectiveSupervisorId, selectedDate]);

  const handleMarkReminderAsRead = (id: string) => {
    setReadReminderIds((prev) => {
      const updated = new Set(prev);
      updated.add(id);
      try {
        localStorage.setItem('maga_supervisor_read_reminders', JSON.stringify(Array.from(updated)));
      } catch {}
      return updated;
    });
  };

  const handleMarkAllRemindersAsRead = () => {
    setReadReminderIds((prev) => {
      const updated = new Set(prev);
      reminders.forEach((r) => updated.add(r.id));
      try {
        localStorage.setItem('maga_supervisor_read_reminders', JSON.stringify(Array.from(updated)));
      } catch {}
      return updated;
    });
  };

  const refreshDayLockAndData = async (supId: string, date: string, reloadRecords: boolean = false) => {
    if (isCheckingServerRef.current && !reloadRecords) return null;
    isCheckingServerRef.current = true;
    try {
      const freshStatus = await supervisorStorage.fetchDayStatus(supId, date);
      if (freshStatus.isFallback) {
        return null;
      }

      const wasLocked = lastIsLockedRef.current;
      const prevStatus = lastStatusRef.current;
      const syncChanged =
        lastSyncVersionRef.current !== null &&
        freshStatus.syncVersion !== undefined &&
        freshStatus.syncVersion !== lastSyncVersionRef.current;

      lastIsLockedRef.current = freshStatus.isLocked;
      lastStatusRef.current = freshStatus.status;
      lastSyncVersionRef.current = freshStatus.syncVersion ?? null;

      setDayStatus(freshStatus);
      setIsDayLocked(freshStatus.isLocked);

      const lockTransition = wasLocked !== freshStatus.isLocked;
      const statusTransition = prevStatus !== freshStatus.status;

      if (wasLocked && !freshStatus.isLocked) {
        showStatusToast(
          'returned',
          freshStatus.remarks || 'Sheet returned by Admin — unlocked for editing.'
        );
      } else if (statusTransition && freshStatus.status === 'approved') {
        showStatusToast('approved', 'Daily sheet has been approved by Management.');
      }

      const shouldReload =
        reloadRecords ||
        lockTransition ||
        (syncChanged && !hasPendingLocalEdits());

      if (shouldReload) {
        const [freshLaborers, freshOperators, freshEquipment] = await Promise.all([
          supervisorStorage.getAssignedEmployees(supId, date),
          supervisorStorage.fetchOperators(supId, date),
          supervisorStorage.fetchEquipment(supId, date),
        ]);
        // Guard against overwriting edits started while fetch was in-flight or switching contexts
        if (
          activeContextRef.current.supId === supId &&
          activeContextRef.current.date === date &&
          (reloadRecords || lockTransition || !hasPendingLocalEdits())
        ) {
          setLaborers(freshLaborers);
          setOperators(freshOperators);
          setEquipment(freshEquipment);
          savedLaborInputIdsRef.current = new Set(freshLaborers.filter(hasLaborInput).map((l) => l.id));
          savedOperatorInputIdsRef.current = new Set(freshOperators.filter(hasOperatorInput).map((o) => o.id));
          setLoadError(null);
          if (syncChanged && !lockTransition && !reloadRecords) {
            showStatusToast('info', 'Shift data updated from server.');
          }
        }
      }
      return freshStatus;
    } finally {
      isCheckingServerRef.current = false;
    }
  };

  const handleManualRefresh = async () => {
    if (!effectiveSupervisorId) return;
    setIsSyncing(true);
    try {
      const prevLocked = lastIsLockedRef.current;
      const prevStatus = lastStatusRef.current;
      const pendingEdits = hasPendingLocalEdits();
      const fresh = await refreshDayLockAndData(effectiveSupervisorId, selectedDate, !pendingEdits);
      const latestReminders = await fetchSupervisorReminders(effectiveSupervisorId, selectedDate).catch(() => null);
      if (latestReminders) setReminders(latestReminders);

      if (fresh) {
        const unlockedOrApproved =
          (prevLocked && !fresh.isLocked) ||
          (prevStatus !== fresh.status && fresh.status === 'approved');
        if (!unlockedOrApproved) {
          showStatusToast(
            'info',
            pendingEdits
              ? 'Server status checked — tap Sync to push pending local drafts.'
              : 'Refreshed from server.'
          );
        }
      }
    } catch (err) {
      console.warn('Manual refresh failed:', err);
      showStatusToast('info', 'Could not reach server. Please try again.');
    } finally {
      setIsSyncing(false);
    }
  };

  // Site change
  const handleSelectSite = (site: SiteProject) => {
    void flushPendingSaves();
    setCurrentSite(site);
    supervisorStorage.setActiveSite(site);
    if (isAdminActing) {
      setSelectedSupervisorId('');
    }
  };

  const handleDateChange = (nextDate: string) => {
    if (!nextDate || nextDate === selectedDate) return;
    void flushPendingSaves();
    setSelectedDate(nextDate);
  };

  const handleSelectSupervisor = (newSupId: string) => {
    if (newSupId === selectedSupervisorId) return;
    void flushPendingSaves();
    setSelectedSupervisorId(newSupId);
  };

  const refreshSyncVersionAfterLocalSave = async (supId: string, date: string) => {
    try {
      const freshStatus = await supervisorStorage.fetchDayStatus(supId, date);
      if (!freshStatus.isFallback) {
        lastIsLockedRef.current = freshStatus.isLocked;
        lastStatusRef.current = freshStatus.status;
        lastSyncVersionRef.current = freshStatus.syncVersion ?? null;
      }
    } catch {
      // ignore
    }
  };

  // Sync trigger to backend
  const handleSync = async () => {
    if (!effectiveSupervisorId || isDayLocked || isLoadingData || loadError) return;
    setIsSyncing(true);
    try {
      await flushPendingSaves();

      const laborCleared = laborers
        .filter((l) => savedLaborInputIdsRef.current.has(l.id) && !hasLaborInput(l))
        .map((l) => l.id);
      const opCleared = operators
        .filter((o) => savedOperatorInputIdsRef.current.has(o.id) && !hasOperatorInput(o))
        .map((o) => o.id);

      const tasks: Promise<boolean>[] = [];
      if (!isLaborLocked && laborers.length > 0) {
        tasks.push(
          supervisorStorage.syncLaborersToBackend(effectiveSupervisorId, selectedDate, laborers, {
            clearedEmployeeIds: laborCleared,
          })
        );
      }
      if (!isOperatorLocked && operators.length > 0) {
        tasks.push(
          supervisorStorage.syncOperatorsToBackend(effectiveSupervisorId, selectedDate, operators, {
            clearedEmployeeIds: opCleared,
          })
        );
      }
      if (!isEquipmentLocked && equipment.length > 0) {
        tasks.push(
          supervisorStorage.syncEquipmentToBackend(effectiveSupervisorId, selectedDate, equipment)
        );
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }

      // Re-fetch fresh state directly from backend to guarantee synchronization
      await refreshDayLockAndData(effectiveSupervisorId, selectedDate, true);
      recomputePendingSync();
    } catch (err: any) {
      if (err instanceof DayLockedError) {
        await refreshDayLockAndData(effectiveSupervisorId, selectedDate, true).catch(() => {});
        recomputePendingSync();
        toast.warning(err.message, { title: 'Sheet Locked' });
      } else {
        toast.error(getErrorMessage(err, 'Failed to sync shift data.'), { title: 'Sync Failed' });
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleLockedSyncRejection = async (message: string) => {
    recomputePendingSync();
    if (effectiveSupervisorId) {
      await refreshDayLockAndData(effectiveSupervisorId, selectedDate, true).catch(() => {});
    }
    toast.warning(message, { title: 'Sheet Locked' });
  };

  const flushLaborSaveQueue = async () => {
    if (inFlightPromisesRef.current.labor) return inFlightPromisesRef.current.labor;
    const run = (async () => {
      inFlightCountsRef.current.labor++;
      try {
        while (pendingLaborSaveRef.current) {
          const next = pendingLaborSaveRef.current;
          pendingLaborSaveRef.current = null;
          try {
            await supervisorStorage.syncLaborersToBackend(next.supId, next.date, next.data, {
              clearedEmployeeIds: next.clearedIds,
            });
            if (activeContextRef.current.supId === next.supId && activeContextRef.current.date === next.date) {
              savedLaborInputIdsRef.current = new Set(next.data.filter(hasLaborInput).map((l) => l.id));
            }
            if (!pendingLaborSaveRef.current) {
              await refreshSyncVersionAfterLocalSave(next.supId, next.date);
            }
          } catch (err: any) {
            if (err instanceof DayLockedError) {
              pendingLaborSaveRef.current = null;
              await handleLockedSyncRejection(err.message);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            } else {
              toast.error(getErrorMessage(err, 'Failed to save labor entries.'), { title: 'Auto-Save Failed' });
            }
          }
        }
      } finally {
        inFlightCountsRef.current.labor--;
        inFlightPromisesRef.current.labor = null;
        recomputePendingSync();
      }
    })();
    inFlightPromisesRef.current.labor = run;
    await run;
  };

  const flushOperatorSaveQueue = async () => {
    if (inFlightPromisesRef.current.operators) return inFlightPromisesRef.current.operators;
    const run = (async () => {
      inFlightCountsRef.current.operators++;
      try {
        while (pendingOperatorSaveRef.current) {
          const next = pendingOperatorSaveRef.current;
          pendingOperatorSaveRef.current = null;
          try {
            await supervisorStorage.syncOperatorsToBackend(next.supId, next.date, next.data, {
              clearedEmployeeIds: next.clearedIds,
            });
            if (activeContextRef.current.supId === next.supId && activeContextRef.current.date === next.date) {
              savedOperatorInputIdsRef.current = new Set(next.data.filter(hasOperatorInput).map((o) => o.id));
            }
            if (!pendingOperatorSaveRef.current) {
              await refreshSyncVersionAfterLocalSave(next.supId, next.date);
            }
          } catch (err: any) {
            if (err instanceof DayLockedError) {
              pendingOperatorSaveRef.current = null;
              await handleLockedSyncRejection(err.message);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            } else {
              toast.error(getErrorMessage(err, 'Failed to save operator entries.'), { title: 'Auto-Save Failed' });
            }
          }
        }
      } finally {
        inFlightCountsRef.current.operators--;
        inFlightPromisesRef.current.operators = null;
        recomputePendingSync();
      }
    })();
    inFlightPromisesRef.current.operators = run;
    await run;
  };

  const flushEquipmentSaveQueue = async () => {
    if (inFlightPromisesRef.current.equipment) return inFlightPromisesRef.current.equipment;
    const run = (async () => {
      inFlightCountsRef.current.equipment++;
      try {
        while (pendingEquipmentSaveRef.current) {
          const next = pendingEquipmentSaveRef.current;
          pendingEquipmentSaveRef.current = null;
          try {
            await supervisorStorage.syncEquipmentToBackend(next.supId, next.date, next.data);
            if (!pendingEquipmentSaveRef.current) {
              await refreshSyncVersionAfterLocalSave(next.supId, next.date);
            }
          } catch (err: any) {
            if (err instanceof DayLockedError) {
              pendingEquipmentSaveRef.current = null;
              await handleLockedSyncRejection(err.message);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            } else {
              toast.error(getErrorMessage(err, 'Failed to save equipment logs.'), { title: 'Auto-Save Failed' });
            }
          }
        }
      } finally {
        inFlightCountsRef.current.equipment--;
        inFlightPromisesRef.current.equipment = null;
        recomputePendingSync();
      }
    })();
    inFlightPromisesRef.current.equipment = run;
    await run;
  };

  // Live Auto-Save Data update handlers (Debounced to Backend API)
  const handleSaveLaborers = (updated: LaborerEntry[]) => {
    if (isLaborLocked || isLoadingData || Boolean(loadError)) return;
    setLaborers(updated);
    if (!effectiveSupervisorId) return;
    const supId = effectiveSupervisorId;
    const dateSnapshot = selectedDate;
    const clearedIds = updated
      .filter((l) => savedLaborInputIdsRef.current.has(l.id) && !hasLaborInput(l))
      .map((l) => l.id);
    pendingLaborSaveRef.current = { supId, date: dateSnapshot, data: updated, clearedIds };
    recomputePendingSync();
    if (laborSaveTimeoutRef.current) clearTimeout(laborSaveTimeoutRef.current);
    laborSaveTimeoutRef.current = setTimeout(() => {
      laborSaveTimeoutRef.current = null;
      void flushLaborSaveQueue();
    }, 800);
  };

  const handleSaveOperators = (updated: OperatorEntry[]) => {
    if (isOperatorLocked || isLoadingData || Boolean(loadError)) return;
    setOperators(updated);
    if (!effectiveSupervisorId) return;
    const supId = effectiveSupervisorId;
    const dateSnapshot = selectedDate;
    const clearedIds = updated
      .filter((o) => savedOperatorInputIdsRef.current.has(o.id) && !hasOperatorInput(o))
      .map((o) => o.id);
    pendingOperatorSaveRef.current = { supId, date: dateSnapshot, data: updated, clearedIds };
    recomputePendingSync();
    if (operatorSaveTimeoutRef.current) clearTimeout(operatorSaveTimeoutRef.current);
    operatorSaveTimeoutRef.current = setTimeout(() => {
      operatorSaveTimeoutRef.current = null;
      void flushOperatorSaveQueue();
    }, 800);
  };

  const handleSaveEquipment = (updated: EquipmentLogEntry[]) => {
    if (isEquipmentLocked || isLoadingData || Boolean(loadError)) return;
    setEquipment(updated);
    if (!effectiveSupervisorId) return;
    const supId = effectiveSupervisorId;
    const dateSnapshot = selectedDate;
    pendingEquipmentSaveRef.current = { supId, date: dateSnapshot, data: updated };
    recomputePendingSync();
    if (equipmentSaveTimeoutRef.current) clearTimeout(equipmentSaveTimeoutRef.current);
    equipmentSaveTimeoutRef.current = setTimeout(() => {
      equipmentSaveTimeoutRef.current = null;
      void flushEquipmentSaveQueue();
    }, 800);
  };

  // Explicit removal handlers strip deleted IDs from pending auto-save queues so an older
  // debounced save cannot race with DELETE /api/assignments/* and re-insert removed rows.
  const handleRemoveLaborersState = (removedIds: string[]) => {
    const idSet = new Set(removedIds);
    setLaborers((prev) => prev.filter((l) => !idSet.has(l.id)));
    for (const id of removedIds) savedLaborInputIdsRef.current.delete(id);
    if (pendingLaborSaveRef.current) {
      pendingLaborSaveRef.current = {
        ...pendingLaborSaveRef.current,
        data: pendingLaborSaveRef.current.data.filter((l) => !idSet.has(l.id)),
        clearedIds: pendingLaborSaveRef.current.clearedIds.filter((id) => !idSet.has(id)),
      };
    }
  };

  const handleRemoveOperatorsState = (removedIds: string[]) => {
    const idSet = new Set(removedIds);
    setOperators((prev) => prev.filter((o) => !idSet.has(o.id)));
    for (const id of removedIds) savedOperatorInputIdsRef.current.delete(id);
    if (pendingOperatorSaveRef.current) {
      pendingOperatorSaveRef.current = {
        ...pendingOperatorSaveRef.current,
        data: pendingOperatorSaveRef.current.data.filter((o) => !idSet.has(o.id)),
        clearedIds: pendingOperatorSaveRef.current.clearedIds.filter((id) => !idSet.has(id)),
      };
    }
  };

  const handleRemoveEquipmentState = (removedIds: string[]) => {
    const idSet = new Set(removedIds);
    setEquipment((prev) => prev.filter((e) => !idSet.has(e.id)));
    if (pendingEquipmentSaveRef.current) {
      pendingEquipmentSaveRef.current = {
        ...pendingEquipmentSaveRef.current,
        data: pendingEquipmentSaveRef.current.data.filter((e) => !idSet.has(e.id)),
      };
    }
  };

  const handleLockDay = async () => {
    if (!effectiveSupervisorId) {
      toast.warning('Please select a supervisor first.', { title: 'Supervisor Required' });
      return;
    }
    if (isLoadingData || loadError) {
      toast.warning('Wait for shift data to finish loading before submitting.', { title: 'Not Ready' });
      return;
    }
    try {
      await flushPendingSaves();

      const result = await supervisorStorage.submitDayToBackend(
        effectiveSupervisorId,
        selectedDate,
        isLaborLocked ? [] : laborers,
        isOperatorLocked ? [] : operators,
        isEquipmentLocked ? [] : equipment
      );
      if (result.status && result.isLocked !== undefined) {
        setDayStatus({
          status: result.status,
          laborStatus: result.laborStatus,
          operatorStatus: result.operatorStatus,
          equipmentStatus: result.equipmentStatus,
          isLocked: result.isLocked,
          submittedAt: result.submittedAt,
          remarks: null,
        });
        setIsDayLocked(result.isLocked);
        lastIsLockedRef.current = result.isLocked;
        lastStatusRef.current = result.status;
        await refreshSyncVersionAfterLocalSave(effectiveSupervisorId, selectedDate);
      } else {
        const freshStatus = await supervisorStorage.fetchDayStatus(effectiveSupervisorId, selectedDate);
        if (!freshStatus.isFallback) {
          setDayStatus(freshStatus);
          setIsDayLocked(freshStatus.isLocked);
          lastIsLockedRef.current = freshStatus.isLocked;
          lastStatusRef.current = freshStatus.status;
          lastSyncVersionRef.current = freshStatus.syncVersion ?? null;
        }
      }
      recomputePendingSync();
      if (result.offline && result.message) {
        toast.info(result.message, { title: 'Saved Offline' });
      }
    } catch (err: unknown) {
      throw err;
    }
  };

  // Compute badge counts for Bottom Nav (checks all unit modalities)
  const isEquipmentLogged = (e: EquipmentLogEntry): boolean => {
    if (e.status === 'done') return true;
    if ((Number(e.daysValue) || 0) > 0) return true;
    if ((Number(e.hoursValue) || 0) > 0) return true;
    if ((Number(e.extraHoursValue) || 0) > 0) return true;
    if ((Number(e.areaValue) || 0) > 0) return true;
    if ((Number(e.tonValue) || 0) > 0) return true;
    if ((Number(e.tripValue) || 0) > 0) return true;
    if ((Number(e.totalMileage) || 0) > 0) return true;
    if ((Number(e.netHours) || 0) > 0) return true;
    if ((Number(e.workingHours) || 0) > 0) return true;
    if (Number(e.endMeter) > 0 && Number(e.endMeter) > Number(e.startMeter)) return true;
    if (e.activitySplits && e.activitySplits.some((s) => Number(s.utilization) > 0)) return true;
    return false;
  };

  const laborPendingCount = (laborers || []).filter((l) => !l.inTime || !l.outTime).length;
  // Operator is incomplete only if inTime or outTime is missing.
  // No machine assignment is valid — auto-balanced to ZXQOPRIDLE on sync.
  const operatorPendingCount = (operators || []).filter((o) => !o.inTime || !o.outTime).length;
  const equipmentPendingCount = (equipment || []).filter((e) => !isEquipmentLogged(e)).length;

  const selectedSupervisor = supervisors.find((s) => s.id === selectedSupervisorId);
  const supervisorDisplayName = isAdminActing
    ? (selectedSupervisor?.fullName || 'Select Supervisor')
    : (user?.fullName || 'Supervisor');
  const unreadNotificationsCount = reminders.filter((r) => !readReminderIds.has(r.id)).length;

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 dark:bg-obsidian-950 text-slate-900 dark:text-slate-100 font-sans transition-colors">
      {/* ── Top Bar ─────────────────────────────────────────────────────────── */}
      <SupervisorTopBar
        currentSite={currentSite}
        onSelectSite={handleSelectSite}
        pendingSyncCount={pendingSyncCount}
        onSync={handleSync}
        onRefresh={handleManualRefresh}
        isSyncing={isSyncing}
        onOpenDrawer={() => setDrawerOpen(true)}
        isDayLocked={isDayLocked}
        unreadNotificationsCount={unreadNotificationsCount}
        onOpenNotifications={() => setNotificationsModalOpen(true)}
      />

      {/* ── Live Status Change Toast ─────────────────────────────────────────── */}
      {statusToast && (
        <div
          className={`mx-auto mt-2 w-[calc(100%-1.5rem)] max-w-md px-3.5 py-2.5 rounded-xl text-xs font-semibold shadow-md border flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top-1 ${
            statusToast.type === 'returned'
              ? 'bg-rose-50 dark:bg-rose-950/80 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-100'
              : statusToast.type === 'approved'
              ? 'bg-emerald-50 dark:bg-emerald-950/80 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100'
              : 'bg-blue-50 dark:bg-blue-950/80 border-blue-300 dark:border-blue-700 text-blue-900 dark:text-blue-100'
          }`}
        >
          <span>{statusToast.message}</span>
          <button
            type="button"
            onClick={() => setStatusToast(null)}
            className="text-[11px] font-bold opacity-70 hover:opacity-100 px-1.5 py-0.5 rounded"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── Slide Drawer ────────────────────────────────────────────────────── */}
      <SupervisorDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        pendingSyncCount={pendingSyncCount}
        onSync={handleSync}
        isSyncing={isSyncing}
        currentSite={currentSite}
        availableSites={availableSites}
        onSelectSite={handleSelectSite}
      />

      {/* ── Sub-Header (Date Stepper & Contextual Action) ──────────────────── */}
      <SupervisorSubHeader
        selectedDate={selectedDate}
        onDateChange={handleDateChange}
        showSupervisorSelector={isAdminActing}
        supervisors={supervisors}
        selectedSupervisorId={selectedSupervisorId}
        onSelectSupervisor={handleSelectSupervisor}
        loadingSupervisors={loadingSupervisors}
      />

      {/* ── Main Viewport Content ────────────────────────────────────────────── */}
      <main className="flex-1 w-full max-w-md mx-auto px-3.5 pt-3">
        {isAdminActing && !effectiveSupervisorId ? (
          <div className="mt-6 bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl p-6 text-center shadow-xs space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
              <UserCheck size={24} />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Select a Project Supervisor
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {loadingSupervisors
                ? 'Loading supervisors for this project...'
                : supervisors.length === 0
                  ? 'No active supervisors are configured for this project yet.'
                  : 'Choose a supervisor from the dropdown above to load their assigned workers, operators, and equipment for this date.'}
            </p>
          </div>
        ) : isLoadingData ? (
          <div className="mt-6 bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl p-8 text-center shadow-xs space-y-2.5">
            <Loader2 size={24} className="animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Loading shift records for {selectedDate}…
            </p>
          </div>
        ) : loadError ? (
          <div className="mt-6 bg-white dark:bg-obsidian-900 border border-rose-200 dark:border-rose-800 rounded-2xl p-6 text-center shadow-xs space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Failed to Load Shift Data
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {loadError} Editing is paused until the latest records load safely.
            </p>
            <button
              type="button"
              onClick={() => void loadShiftForContext(effectiveSupervisorId, selectedDate)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <>
        {activeTab === 'dashboard' && (
          <SupervisorDashboardView
            supervisorName={supervisorDisplayName}
            currentSite={currentSite}
            laborers={laborers}
            operators={operators}
            equipment={equipment}
            pendingSyncCount={pendingSyncCount}
            isDayLocked={isDayLocked}
            dayStatus={dayStatus.status}
            adminRemarks={dayStatus.remarks}
            reminders={reminders}
            onOpenNotifications={() => setNotificationsModalOpen(true)}
            onNavigateTab={(tab) => {
              setActiveTab(tab);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onQuickSync={handleSync}
            onRefresh={handleManualRefresh}
            isRefreshing={isSyncing}
          />
        )}

        {activeTab === 'labor' && (
          <LaborEntryView
            laborers={laborers}
            onSaveLaborers={handleSaveLaborers}
            onRemoveLaborers={handleRemoveLaborersState}
            isDayLocked={isLaborLocked}
            selectedDate={selectedDate}
            projectId={currentSite.id}
            supervisorId={effectiveSupervisorId}
          />
        )}

        {activeTab === 'operators' && (
          <OperatorEntryView
            operators={operators}
            equipment={equipment}
            onSaveOperators={handleSaveOperators}
            onRemoveOperators={handleRemoveOperatorsState}
            onSaveEquipment={handleSaveEquipment}
            isDayLocked={isOperatorLocked}
            selectedDate={selectedDate}
            projectId={currentSite.id}
            supervisorId={effectiveSupervisorId}
          />
        )}

        {activeTab === 'equipment' && (
          <EquipmentLogsView
            equipment={equipment}
            operators={operators}
            onSaveEquipment={handleSaveEquipment}
            onRemoveEquipment={handleRemoveEquipmentState}
            isDayLocked={isEquipmentLocked}
            selectedDate={selectedDate}
            projectId={currentSite.id}
            supervisorId={effectiveSupervisorId}
          />
        )}

        {activeTab === 'summary' && (
          <DailySummaryView
            supervisorName={supervisorDisplayName}
            currentSite={currentSite}
            selectedDate={selectedDate}
            laborers={laborers}
            operators={operators}
            equipment={equipment}
            isDayLocked={isDayLocked}
            dayStatus={dayStatus.status}
            adminRemarks={dayStatus.remarks}
            onLockDay={handleLockDay}
            onNavigateTab={(tab) => setActiveTab(tab)}
          />
        )}
          </>
        )}
      </main>

      {/* ── Bottom Navigation Bar (5 Tabs) ──────────────────────────────────── */}
      <SupervisorBottomNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        badgeCounts={{
          laborPending: laborPendingCount,
          operatorPending: operatorPendingCount,
          equipmentPending: equipmentPendingCount,
        }}
      />

      {/* ── Admin Reminders & Notifications Modal ───────────────────────── */}
      <SupervisorNotificationModal
        isOpen={notificationsModalOpen}
        onClose={() => setNotificationsModalOpen(false)}
        reminders={reminders}
        selectedDate={selectedDate}
        readReminderIds={readReminderIds}
        onMarkAsRead={handleMarkReminderAsRead}
        onMarkAllAsRead={handleMarkAllRemindersAsRead}
      />
    </div>
  );
}
