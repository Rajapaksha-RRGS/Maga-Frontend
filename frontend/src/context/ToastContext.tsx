/**
 * ToastContext.tsx
 *
 * Global Toast Notification System.
 * Replaces plain browser `alert()` popups with clean, accessible, auto-dismissing
 * toast banners across desktop and mobile views.
 *
 * Usage in React components/hooks:
 *   const { error, success, warning, info } = useToast();
 *   error('Could not save record.');
 *
 * Usage in plain TypeScript utilities:
 *   import { toast } from '../context/ToastContext';
 *   toast.error('Please allow pop-ups in your browser.');
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export type ToastType = 'error' | 'success' | 'warning' | 'info';

export interface ToastOptions {
  title?: string;
  duration?: number;
}

export interface ToastItem {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
  duration: number;
}

type ToastListener = (item: ToastItem) => void;
const listeners = new Set<ToastListener>();

const DEFAULT_DURATIONS: Record<ToastType, number> = {
  error: 5500,
  warning: 4500,
  success: 3500,
  info: 3500,
};

function createToastItem(
  type: ToastType,
  message: string,
  options?: ToastOptions
): ToastItem {
  return {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    title: options?.title,
    message,
    duration: options?.duration ?? DEFAULT_DURATIONS[type],
  };
}

function emitToast(type: ToastType, message: string, options?: ToastOptions): string {
  const item = createToastItem(type, message, options);
  listeners.forEach((listener) => listener(item));
  return item.id;
}

/**
 * Imperative toast API usable anywhere (React components, hooks, or plain .ts utils).
 */
export const toast = {
  error: (message: string, options?: ToastOptions) => emitToast('error', message, options),
  success: (message: string, options?: ToastOptions) => emitToast('success', message, options),
  warning: (message: string, options?: ToastOptions) => emitToast('warning', message, options),
  info: (message: string, options?: ToastOptions) => emitToast('info', message, options),
};

interface ToastContextValue {
  toasts: ToastItem[];
  showToast: (type: ToastType, message: string, options?: ToastOptions) => string;
  dismissToast: (id: string) => void;
  error: (message: string, options?: ToastOptions) => string;
  success: (message: string, options?: ToastOptions) => string;
  warning: (message: string, options?: ToastOptions) => string;
  info: (message: string, options?: ToastOptions) => string;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const STYLE_MAP: Record<
  ToastType,
  {
    container: string;
    iconColor: string;
    titleColor: string;
    messageColor: string;
    defaultTitle: string;
    Icon: typeof AlertCircle;
  }
> = {
  error: {
    container:
      'bg-white dark:bg-obsidian-900 border-red-200 dark:border-red-500/30 shadow-lg shadow-red-950/10 dark:shadow-black/40',
    iconColor: 'text-red-600 dark:text-red-400',
    titleColor: 'text-red-950 dark:text-red-200',
    messageColor: 'text-slate-700 dark:text-zinc-300',
    defaultTitle: 'Request Failed',
    Icon: AlertCircle,
  },
  warning: {
    container:
      'bg-white dark:bg-obsidian-900 border-amber-200 dark:border-amber-500/30 shadow-lg shadow-amber-950/10 dark:shadow-black/40',
    iconColor: 'text-amber-600 dark:text-amber-400',
    titleColor: 'text-amber-950 dark:text-amber-200',
    messageColor: 'text-slate-700 dark:text-zinc-300',
    defaultTitle: 'Attention',
    Icon: AlertTriangle,
  },
  success: {
    container:
      'bg-white dark:bg-obsidian-900 border-emerald-200 dark:border-emerald-500/30 shadow-lg shadow-emerald-950/10 dark:shadow-black/40',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    titleColor: 'text-emerald-950 dark:text-emerald-200',
    messageColor: 'text-slate-700 dark:text-zinc-300',
    defaultTitle: 'Success',
    Icon: CheckCircle2,
  },
  info: {
    container:
      'bg-white dark:bg-obsidian-900 border-blue-200 dark:border-blue-500/30 shadow-lg shadow-blue-950/10 dark:shadow-black/40',
    iconColor: 'text-blue-600 dark:text-blue-400',
    titleColor: 'text-blue-950 dark:text-blue-200',
    messageColor: 'text-slate-700 dark:text-zinc-300',
    defaultTitle: 'Notice',
    Icon: Info,
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToastItem = useCallback(
    (item: ToastItem) => {
      setToasts((prev) => {
        // Deduplicate identical active message to prevent spam on rapid retries
        const filtered = prev.filter((t) => !(t.type === item.type && t.message === item.message));
        return [...filtered.slice(-4), item];
      });
      if (item.duration > 0) {
        window.setTimeout(() => {
          dismissToast(item.id);
        }, item.duration);
      }
    },
    [dismissToast]
  );

  useEffect(() => {
    listeners.add(addToastItem);
    return () => {
      listeners.delete(addToastItem);
    };
  }, [addToastItem]);

  const showToast = useCallback(
    (type: ToastType, message: string, options?: ToastOptions) => {
      const item = createToastItem(type, message, options);
      addToastItem(item);
      return item.id;
    },
    [addToastItem]
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      toasts,
      showToast,
      dismissToast,
      error: (msg, opts) => showToast('error', msg, opts),
      success: (msg, opts) => showToast('success', msg, opts),
      warning: (msg, opts) => showToast('warning', msg, opts),
      info: (msg, opts) => showToast('info', msg, opts),
    }),
    [toasts, showToast, dismissToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-3 inset-x-3 sm:inset-x-auto sm:top-4 sm:right-4 z-[9999] flex flex-col gap-2.5 sm:w-full sm:max-w-sm pointer-events-none"
        >
          {toasts.map((item) => {
            const style = STYLE_MAP[item.type];
            const Icon = style.Icon;
            const role = item.type === 'error' || item.type === 'warning' ? 'alert' : 'status';

            return (
              <div
                key={item.id}
                role={role}
                className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-3.5 py-3 transition-all duration-200 animate-in fade-in slide-in-from-top-2 ${style.container}`}
              >
                <Icon size={18} className={`mt-0.5 shrink-0 ${style.iconColor}`} />
                <div className="min-w-0 flex-1">
                  <p className={`text-xs font-semibold leading-tight ${style.titleColor}`}>
                    {item.title || style.defaultTitle}
                  </p>
                  <p className={`mt-0.5 text-xs leading-relaxed break-words ${style.messageColor}`}>
                    {item.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-obsidian-800 dark:hover:text-zinc-200 transition-colors"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside a ToastProvider');
  }
  return ctx;
}
