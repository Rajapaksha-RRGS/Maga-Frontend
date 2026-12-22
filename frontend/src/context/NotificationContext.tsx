/**
 * NotificationContext.tsx
 *
 * Global Notification and Alert Management System.
 * Loads live, batched operational alerts for Site Admins from
 * GET /api/notifications/site-admin instead of static mock data.
 * Keeps client-side read/dismiss state per session so resolved alerts
 * auto-clear while user-acknowledged alerts stay quiet until counts change.
 */
import {
  createContext,
  useContext,
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react';
import api from '../config/api';
import { useAuth } from './AuthContext';

export type NotificationType = 'warning' | 'info' | 'success' | 'error';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  timestamp: string;
  read: boolean;
  link?: string;
  actionText?: string;
  priority?: number;
}

interface NotificationContextValue {
  notifications: NotificationItem[];
  unreadCount: number;
  addNotification: (item: Omit<NotificationItem, 'id' | 'timestamp' | 'read'>) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  removeNotification: (id: string) => void;
  clearAll: () => void;
  refreshNotifications: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

const REFRESH_INTERVAL_MS = 2 * 60 * 1000; // 2m background poll

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [serverNotifications, setServerNotifications] = useState<NotificationItem[]>([]);
  const [localNotifications, setLocalNotifications] = useState<NotificationItem[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const isFetchingRef = useRef(false);

  const activeTenantId = user?.tenantId || '';
  const shouldPollSiteAdmin =
    Boolean(user) &&
    (user?.role === 'admin' || user?.role === 'super_admin') &&
    Boolean(activeTenantId) &&
    activeTenantId !== 'GLOBAL' &&
    activeTenantId !== 'superadmin';

  const fetchLiveNotifications = useCallback(async () => {
    if (!shouldPollSiteAdmin || isFetchingRef.current) {
      if (!shouldPollSiteAdmin) setServerNotifications([]);
      return;
    }
    isFetchingRef.current = true;
    try {
      const res = await api.get<{ items: NotificationItem[] }>('/notifications/site-admin');
      const items = Array.isArray(res.data?.items) ? res.data.items : [];
      setServerNotifications(items);
    } catch {
      // Keep last known notifications on transient network failures
    } finally {
      isFetchingRef.current = false;
    }
  }, [shouldPollSiteAdmin]);

  // Reset per-site acknowledged state when switching active site or user
  useEffect(() => {
    setReadIds(new Set());
    setDismissedIds(new Set());
    setServerNotifications([]);
    if (shouldPollSiteAdmin) {
      void fetchLiveNotifications();
    }
  }, [activeTenantId, user?.id, shouldPollSiteAdmin, fetchLiveNotifications]);

  // Periodic background refresh for active site admin sessions
  useEffect(() => {
    if (!shouldPollSiteAdmin) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchLiveNotifications();
      }
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [shouldPollSiteAdmin, fetchLiveNotifications]);

  const notifications = useMemo(() => {
    const merged = [...localNotifications, ...serverNotifications]
      .filter((n) => !dismissedIds.has(n.id))
      .map((n) => (readIds.has(n.id) ? { ...n, read: true } : n));
    return merged;
  }, [localNotifications, serverNotifications, readIds, dismissedIds]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const addNotification = useCallback((item: Omit<NotificationItem, 'id' | 'timestamp' | 'read'>) => {
    const newNotif: NotificationItem = {
      ...item,
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: 'Just now',
      read: false,
    };
    setLocalNotifications((prev) => [newNotif, ...prev]);
  }, []);

  const markAsRead = useCallback((id: string) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const markAllAsRead = useCallback(() => {
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const n of [...localNotifications, ...serverNotifications]) {
        next.add(n.id);
      }
      return next;
    });
  }, [localNotifications, serverNotifications]);

  const removeNotification = useCallback((id: string) => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setLocalNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      for (const n of serverNotifications) next.add(n.id);
      return next;
    });
    setLocalNotifications([]);
  }, [serverNotifications]);

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        addNotification,
        markAsRead,
        markAllAsRead,
        removeNotification,
        clearAll,
        refreshNotifications: fetchLiveNotifications,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotifications must be used within NotificationProvider');
  }
  return ctx;
}
