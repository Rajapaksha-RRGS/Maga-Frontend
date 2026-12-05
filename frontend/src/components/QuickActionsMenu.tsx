/**
 * QuickActionsMenu.tsx
 *
 * Shared compact dropdown shell for feature-specific Quick Roster / Quick Action banners.
 * Centralizes outside-click dismissal, Escape key handling, trigger styling, and menu rendering.
 */
import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';

export type QuickActionTone = 'blue' | 'emerald' | 'indigo' | 'amber' | 'rose' | 'slate';

export interface QuickActionItem {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  trailingIcon?: ReactNode;
  onClick: () => void;
  tone?: QuickActionTone;
  variant?: 'default' | 'featured';
  disabled?: boolean;
  isLoading?: boolean;
  dividerAfter?: boolean;
}

export interface QuickActionsMenuProps {
  label: string;
  badgeText?: string | number;
  triggerIcon?: ReactNode;
  highlight?: boolean;
  isLoading?: boolean;
  disabled?: boolean;
  headerTitle?: ReactNode;
  headerSubtitle?: ReactNode;
  items: QuickActionItem[];
  align?: 'left' | 'right';
  className?: string;
}

const DEFAULT_HOVER_BY_TONE: Record<QuickActionTone, string> = {
  blue: 'hover:bg-blue-50 hover:text-blue-800 dark:hover:bg-blue-500/15 dark:hover:text-blue-300',
  emerald: 'hover:bg-emerald-50 hover:text-emerald-800 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300',
  indigo: 'hover:bg-indigo-50 hover:text-indigo-800 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300',
  amber: 'hover:bg-amber-50 hover:text-amber-800 dark:hover:bg-amber-500/15 dark:hover:text-amber-300',
  rose: 'hover:bg-rose-50 hover:text-rose-800 dark:hover:bg-rose-500/15 dark:hover:text-rose-300',
  slate: 'hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-obsidian-800 dark:hover:text-zinc-100',
};

const FEATURED_BY_TONE: Record<QuickActionTone, string> = {
  blue: 'bg-blue-50 hover:bg-blue-100/80 border border-blue-200/80 text-blue-900 dark:bg-blue-500/10 dark:hover:bg-blue-500/20 dark:border-blue-500/30 dark:text-blue-200',
  emerald: 'bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200/80 text-emerald-900 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 dark:border-emerald-500/30 dark:text-emerald-200',
  indigo: 'bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-200/80 text-indigo-900 dark:bg-indigo-500/10 dark:hover:bg-indigo-500/20 dark:border-indigo-500/30 dark:text-indigo-200',
  amber: 'bg-amber-50 hover:bg-amber-100/80 border border-amber-200/80 text-amber-900 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:border-amber-500/30 dark:text-amber-200',
  rose: 'bg-rose-50 hover:bg-rose-100/80 border border-rose-200/80 text-rose-900 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:border-rose-500/30 dark:text-rose-200',
  slate: 'bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-900 dark:bg-obsidian-850 dark:hover:bg-obsidian-800 dark:border-obsidian-700 dark:text-zinc-100',
};

export const QuickActionsMenu: React.FC<QuickActionsMenuProps> = ({
  label,
  badgeText,
  triggerIcon,
  highlight = false,
  isLoading = false,
  disabled = false,
  headerTitle,
  headerSubtitle,
  items,
  align = 'right',
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (disabled || items.length === 0) return null;

  const runAction = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={containerRef} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={[
          'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98]',
          highlight
            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
            : 'bg-white dark:bg-obsidian-850 hover:bg-slate-50 dark:hover:bg-obsidian-800 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-obsidian-700 shadow-2xs',
        ].join(' ')}
      >
        {isLoading ? <Loader2 size={14} className="animate-spin" /> : triggerIcon}
        <span>{label}</span>
        {badgeText !== undefined && badgeText !== '' && (
          <span
            className={[
              'px-1.5 py-0.5 rounded-full text-[10px] font-semibold',
              highlight ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300',
            ].join(' ')}
          >
            {badgeText}
          </span>
        )}
        <ChevronDown
          size={14}
          className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute ${
            align === 'left' ? 'left-0' : 'right-0'
          } mt-2 w-76 rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 shadow-xl dark:shadow-black/50 z-40 p-2 space-y-1.5`}
        >
          {(headerTitle || headerSubtitle) && (
            <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-obsidian-700">
              {headerTitle && (
                <div className="text-[11px] font-bold text-slate-900 dark:text-zinc-50 truncate">{headerTitle}</div>
              )}
              {headerSubtitle && (
                <div className="text-[10px] text-slate-500 dark:text-zinc-400 mt-0.5">{headerSubtitle}</div>
              )}
            </div>
          )}

          {items.map((item) => {
            const tone = item.tone ?? 'slate';
            const isFeatured = item.variant === 'featured';

            return (
              <React.Fragment key={item.id}>
                {isFeatured ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled || item.isLoading}
                    onClick={() => runAction(item.onClick)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl transition-colors flex items-start gap-2.5 disabled:opacity-60 cursor-pointer ${FEATURED_BY_TONE[tone]}`}
                  >
                    <span className="mt-0.5 shrink-0">
                      {item.isLoading ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        item.icon
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold leading-tight">{item.label}</div>
                      {item.description && (
                        <div className="text-[10px] opacity-80 mt-0.5">{item.description}</div>
                      )}
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled || item.isLoading}
                    onClick={() => runAction(item.onClick)}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-zinc-200 transition-colors disabled:opacity-60 cursor-pointer ${DEFAULT_HOVER_BY_TONE[tone]}`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span className="shrink-0">
                        {item.isLoading ? <Loader2 size={14} className="animate-spin" /> : item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.trailingIcon && <span className="shrink-0">{item.trailingIcon}</span>}
                  </button>
                )}

                {item.dividerAfter && <div className="border-t border-slate-100 dark:border-obsidian-700 my-1" />}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};
