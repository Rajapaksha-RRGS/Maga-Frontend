import { useState, useEffect, useRef } from 'react';
import { UserCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { toast } from '../../context/ToastContext';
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
  const [dayStatus, setDayStatus] = useState<SupervisorDayStatus>({
    status: 'draft',
    isLocked: false,
    submittedAt: null,
    approvedAt: null,
    remarks: null,
  });

  // Live debounced auto-save refs (Single Source of Truth)
  const laborSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const operatorSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const equipmentSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const equipmentSavePromiseRef = useRef<Promise<void> | null>(null);
  const pendingEquipmentSaveRef = useRef<{ supId: string; date: string; data: EquipmentLogEntry[] } | null>(null);
  const isInFlightSaveRef = useRef<boolean>(false);
  const isCheckingServerRef = useRef<boolean>(false);
  const lastSyncVersionRef = useRef<string | null>(null);
  const lastIsLockedRef = useRef<boolean>(false);
  const lastStatusRef = useRef<SupervisorDayStatus['status']>('draft');
  const [statusToast, setStatusToast] = useState<{ type: 'returned' | 'approved' | 'info'; message: string } | null>(null);
  const statusToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        equipmentSavePromiseRef.current ||
        pendingEquipmentSaveRef.current ||
        isInFlightSaveRef.current
    );

  useEffect(() => {
    return () => {
      if (laborSaveTimeoutRef.current) clearTimeout(laborSaveTimeoutRef.current);
      if (operatorSaveTimeoutRef.current) clearTimeout(operatorSaveTimeoutRef.current);
      if (equipmentSaveTimeoutRef.current) clearTimeout(equipmentSaveTimeoutRef.current);
      if (statusToastTimerRef.current) clearTimeout(statusToastTimerRef.current);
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
  useEffect(() => {
    if (!effectiveSupervisorId) {
      setLaborers([]);
      setOperators([]);
      setEquipment([]);
      setReminders([]);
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

    // Reset view states while fetching fresh records from Database
    let isCancelled = false;
    lastSyncVersionRef.current = null;

    Promise.all([
      supervisorStorage.fetchDayStatus(effectiveSupervisorId, selectedDate),
      supervisorStorage.getAssignedEmployees(effectiveSupervisorId, selectedDate),
      supervisorStorage.fetchOperators(effectiveSupervisorId, selectedDate),
      supervisorStorage.fetchEquipment(effectiveSupervisorId, selectedDate),
      fetchSupervisorReminders(effectiveSupervisorId, selectedDate).catch(() => []),
    ]).then(([freshStatus, freshLaborers, freshOperators, freshEquipment, freshReminders]) => {
      if (isCancelled) return;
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
      setReminders(freshReminders);
      setPendingSyncCount(0);
      notifyNewAdminEvents(freshReminders, () => {
        setNotificationsModalOpen(true);
      });
    }).catch((err) => {
      if (!isCancelled) {
        console.warn('Error loading shift data from backend:', err);
      }
    });

    return () => {
      isCancelled = true;
    };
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
        // Guard against overwriting edits started while fetch was in-flight
        if (reloadRecords || lockTransition || !hasPendingLocalEdits()) {
          setLaborers(freshLaborers);
          setOperators(freshOperators);
          setEquipment(freshEquipment);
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
    setCurrentSite(site);
    supervisorStorage.setActiveSite(site);
    if (isAdminActing) {
      setSelectedSupervisorId('');
    }
  };

  const handleSelectSupervisor = (newSupId: string) => {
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
    pendingEquipmentSaveRef.current = null;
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
    if (!effectiveSupervisorId || isDayLocked) return;
    setIsSyncing(true);
    isInFlightSaveRef.current = true;
    try {
      if (laborSaveTimeoutRef.current) { clearTimeout(laborSaveTimeoutRef.current); laborSaveTimeoutRef.current = null; }
      if (operatorSaveTimeoutRef.current) { clearTimeout(operatorSaveTimeoutRef.current); operatorSaveTimeoutRef.current = null; }
      if (equipmentSaveTimeoutRef.current) { clearTimeout(equipmentSaveTimeoutRef.current); equipmentSaveTimeoutRef.current = null; }
      pendingEquipmentSaveRef.current = null;
      if (equipmentSavePromiseRef.current) {
        await equipmentSavePromiseRef.current.catch(() => {});
      }

      await supervisorStorage.syncToBackend(effectiveSupervisorId, selectedDate, laborers, operators, equipment);
      
      // Re-fetch fresh state directly from backend to guarantee synchronization
      await refreshDayLockAndData(effectiveSupervisorId, selectedDate, true);
      setPendingSyncCount(0);
    } catch (err: any) {
      if (err instanceof DayLockedError) {
        await refreshDayLockAndData(effectiveSupervisorId, selectedDate, true).catch(() => {});
        setPendingSyncCount(0);
        toast.warning(err.message, { title: 'Sheet Locked' });
      } else {
        console.error('Sync failed:', err);
      }
    } finally {
      isInFlightSaveRef.current = false;
      setIsSyncing(false);
    }
  };

  const handleLockedSyncRejection = async (message: string) => {
    setPendingSyncCount(0);
    if (effectiveSupervisorId) {
      await refreshDayLockAndData(effectiveSupervisorId, selectedDate, true).catch(() => {});
    }
    toast.warning(message, { title: 'Sheet Locked' });
  };

  // Live Auto-Save Data update handlers (Debounced to Backend API)
  const handleSaveLaborers = (updated: LaborerEntry[]) => {
    if (isDayLocked) return;
    setLaborers(updated);
    if (!effectiveSupervisorId) return;
    const supId = effectiveSupervisorId;
    const dateSnapshot = selectedDate;
    setPendingSyncCount(1);
    if (laborSaveTimeoutRef.current) clearTimeout(laborSaveTimeoutRef.current);
    laborSaveTimeoutRef.current = setTimeout(async () => {
      laborSaveTimeoutRef.current = null;
      isInFlightSaveRef.current = true;
      try {
        await supervisorStorage.syncLaborersToBackend(supId, dateSnapshot, updated);
        setPendingSyncCount(0);
        await refreshSyncVersionAfterLocalSave(supId, dateSnapshot);
      } catch (err: any) {
        if (err instanceof DayLockedError) {
          await handleLockedSyncRejection(err.message);
        } else if (err instanceof TimeConflictError) {
          toast.error(err.message, { title: 'Time Conflict' });
        } else if (err instanceof SheetValidationError) {
          toast.error(err.message, { title: 'Validation Error' });
        } else {
          console.warn('Auto-save laborers error:', err);
        }
      } finally {
        isInFlightSaveRef.current = false;
      }
    }, 800);
  };

  const handleSaveOperators = (updated: OperatorEntry[]) => {
    if (isDayLocked) return;
    setOperators(updated);
    if (!effectiveSupervisorId) return;
    const supId = effectiveSupervisorId;
    const dateSnapshot = selectedDate;
    setPendingSyncCount(1);
    if (operatorSaveTimeoutRef.current) clearTimeout(operatorSaveTimeoutRef.current);
    operatorSaveTimeoutRef.current = setTimeout(async () => {
      operatorSaveTimeoutRef.current = null;
      isInFlightSaveRef.current = true;
      try {
        await supervisorStorage.syncOperatorsToBackend(supId, dateSnapshot, updated);
        setPendingSyncCount(0);
        await refreshSyncVersionAfterLocalSave(supId, dateSnapshot);
      } catch (err: any) {
        if (err instanceof DayLockedError) {
          await handleLockedSyncRejection(err.message);
        } else if (err instanceof TimeConflictError) {
          toast.error(err.message, { title: 'Time Conflict' });
        } else if (err instanceof SheetValidationError) {
          toast.error(err.message, { title: 'Validation Error' });
        } else {
          console.warn('Auto-save operators error:', err);
        }
      } finally {
        isInFlightSaveRef.current = false;
      }
    }, 800);
  };

  const flushEquipmentSaveQueue = async () => {
    if (equipmentSavePromiseRef.current) return;

    const run = (async () => {
      isInFlightSaveRef.current = true;
      try {
        while (pendingEquipmentSaveRef.current) {
          const next = pendingEquipmentSaveRef.current;
          pendingEquipmentSaveRef.current = null;
          try {
            await supervisorStorage.syncEquipmentToBackend(next.supId, next.date, next.data);
            if (!pendingEquipmentSaveRef.current) {
              setPendingSyncCount(0);
              await refreshSyncVersionAfterLocalSave(next.supId, next.date);
            }
          } catch (err: any) {
            pendingEquipmentSaveRef.current = null;
            if (err instanceof DayLockedError) {
              await handleLockedSyncRejection(err.message);
            } else if (err instanceof TimeConflictError) {
              toast.error(err.message, { title: 'Time Conflict' });
            } else if (err instanceof SheetValidationError) {
              toast.error(err.message, { title: 'Validation Error' });
            } else {
              console.warn('Auto-save equipment error:', err);
            }
          }
        }
      } finally {
        equipmentSavePromiseRef.current = null;
        isInFlightSaveRef.current = false;
      }
    })();

    equipmentSavePromiseRef.current = run;
    await run;
  };

  const handleSaveEquipment = (updated: EquipmentLogEntry[]) => {
    if (isDayLocked) return;
    setEquipment(updated);
    if (!effectiveSupervisorId) return;
    const supId = effectiveSupervisorId;
    const dateSnapshot = selectedDate;
    setPendingSyncCount(1);
    if (equipmentSaveTimeoutRef.current) clearTimeout(equipmentSaveTimeoutRef.current);
    equipmentSaveTimeoutRef.current = setTimeout(() => {
      equipmentSaveTimeoutRef.current = null;
      pendingEquipmentSaveRef.current = { supId, date: dateSnapshot, data: updated };
      void flushEquipmentSaveQueue();
    }, 800);
  };

  const handleLockDay = async () => {
    if (!effectiveSupervisorId) {
      toast.warning('Please select a supervisor first.', { title: 'Supervisor Required' });
      return;
    }
    isInFlightSaveRef.current = true;
    try {
      if (laborSaveTimeoutRef.current) { clearTimeout(laborSaveTimeoutRef.current); laborSaveTimeoutRef.current = null; }
      if (operatorSaveTimeoutRef.current) { clearTimeout(operatorSaveTimeoutRef.current); operatorSaveTimeoutRef.current = null; }
      if (equipmentSaveTimeoutRef.current) { clearTimeout(equipmentSaveTimeoutRef.current); equipmentSaveTimeoutRef.current = null; }
      pendingEquipmentSaveRef.current = null;
      if (equipmentSavePromiseRef.current) {
        await equipmentSavePromiseRef.current.catch(() => {});
      }

      const result = await supervisorStorage.submitDayToBackend(effectiveSupervisorId, selectedDate, laborers, operators, equipment);
      if (result.status && result.isLocked !== undefined) {
        setDayStatus({
          status: result.status,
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
      setPendingSyncCount(0);
      if (result.offline && result.message) {
        toast.info(result.message, { title: 'Saved Offline' });
      }
    } catch (err: unknown) {
      throw err;
    } finally {
      isInFlightSaveRef.current = false;
    }
  };

  // Compute badge counts for Bottom Nav (checks all unit modalities)
  const isEquipmentLogged = (e: EquipmentLogEntry): boolean => {
    if (e.status === 'done') return true;
    if ((Number(e.daysValue) || 0) > 0) return true;
    if ((Number(e.hoursValue) || 0) > 0) return true;
    if ((Number(e.extraHoursValue) || 0) > 0) return true;
    if ((Number(e.areaValue) || 0) > 0) return true;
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
        onDateChange={setSelectedDate}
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
            isDayLocked={isDayLocked}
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
            onSaveEquipment={handleSaveEquipment}
            isDayLocked={isDayLocked}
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
            isDayLocked={isDayLocked}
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
