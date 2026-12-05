import type { ReactNode } from 'react';

interface StatCardProps {
  label: string;
  value: string | number;
  icon?: ReactNode;
  /** Optional semantic variant */
  variant?: 'default' | 'success' | 'warning';
}

const variantClasses: Record<NonNullable<StatCardProps['variant']>, string> = {
  default: 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-800 dark:text-zinc-100',
  success: 'bg-green-50 dark:bg-emerald-500/10 border-green-200 dark:border-emerald-500/30 text-green-800 dark:text-emerald-300',
  warning: 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300',
};

const valueClasses: Record<NonNullable<StatCardProps['variant']>, string> = {
  default: 'text-slate-900 dark:text-zinc-50',
  success: 'text-green-700 dark:text-emerald-400',
  warning: 'text-amber-700 dark:text-amber-400',
};

/**
 * StatCard — flat metric card used on the supervisor dashboard.
 * Flat surface, no shadow, high-contrast for outdoor/field readability.
 */
export function StatCard({
  label,
  value,
  icon,
  variant = 'default',
}: StatCardProps) {
  return (
    <div
      className={`rounded-lg border p-4 flex flex-col gap-2 min-h-[88px] ${variantClasses[variant]}`}
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-500 dark:text-zinc-400 leading-tight">
          {label}
        </span>
        {icon && (
          <span className="text-slate-400 dark:text-zinc-400" aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <span className={`text-3xl font-medium tabular-nums ${valueClasses[variant]}`}>
        {value}
      </span>
    </div>
  );
}
