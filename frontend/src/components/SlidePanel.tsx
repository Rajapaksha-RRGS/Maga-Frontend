/**
 * SlidePanel.tsx
 *
 * Clean Light Enterprise centered modal for Admin & Super Admin forms.
 * Supports Escape-to-close, accessible dialog attributes, optional icon/subtitle,
 * and consistent white surface matching the rest of the Admin Portal.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface SlidePanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  size?: 'md' | 'lg' | 'xl' | '2xl';
  children: ReactNode;
}

export default function SlidePanel({
  open,
  onClose,
  title,
  subtitle,
  icon,
  size = 'md',
  children,
}: SlidePanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  useEffect(() => {
    if (open && panelRef.current) {
      panelRef.current.focus();
    }
  }, [open]);

  if (!open) return null;

  const maxWidthClass =
    size === '2xl'
      ? 'max-w-6xl'
      : size === 'xl'
        ? 'max-w-4xl'
        : size === 'lg'
          ? 'max-w-2xl'
          : 'max-w-lg';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/50 dark:bg-black/75 backdrop-blur-xs transition-opacity duration-200"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Modal Container */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={[
          'relative w-full max-h-[90vh] bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 border border-slate-200 dark:border-obsidian-700 rounded-2xl shadow-xl dark:shadow-black/50 z-50',
          'flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden',
          maxWidthClass,
        ].join(' ')}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-obsidian-700 bg-slate-50/80 dark:bg-obsidian-850 shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {icon && (
              <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-slate-900 dark:text-zinc-50 truncate">
                {title}
              </h2>
              {subtitle && <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5 truncate">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-200/70 dark:hover:bg-obsidian-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 bg-white dark:bg-obsidian-900">
          {children}
        </div>
      </div>
    </div>
  );
}
