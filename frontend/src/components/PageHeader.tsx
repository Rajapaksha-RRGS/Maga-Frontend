/**
 * PageHeader.tsx
 *
 * Shared Admin page header enforcing consistent heading typography (text-lg font-semibold text-slate-900),
 * optional count badge, Breadcrumb trail, and responsive action button placement.
 */
import type { ReactNode } from 'react';
import Breadcrumb, { type BreadcrumbItem } from './Breadcrumb';

interface PageHeaderProps {
  title: string;
  badge?: string | number;
  breadcrumbs?: BreadcrumbItem[];
  actions?: ReactNode;
  subtitle?: string;
}

export default function PageHeader({
  title,
  badge,
  breadcrumbs,
  actions,
  subtitle,
}: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-zinc-50 tracking-tight">{title}</h1>
          {badge !== undefined && badge !== null && (
            <span className="text-[11px] font-semibold bg-slate-200/80 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-300 border border-transparent dark:border-obsidian-700 px-2 py-0.5 rounded-full">
              {badge}
            </span>
          )}
        </div>
        {subtitle && <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">{subtitle}</p>}
        {breadcrumbs && breadcrumbs.length > 0 && (
          <Breadcrumb items={breadcrumbs} className="mt-1" />
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
