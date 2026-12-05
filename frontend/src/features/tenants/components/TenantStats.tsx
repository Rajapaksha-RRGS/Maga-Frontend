/**
 * TenantStats.tsx
 *
 * Overview statistics cards strictly adhering to design-system.json DNA:
 * - rounded-lg border, min-h-[88px], no shadows
 * - uppercase tracking-wide text-xs text-slate-500 labels
 * - font-medium text-3xl tabular-nums values
 */
import { Building2, CheckCircle2, ShieldCheck } from 'lucide-react';

interface TenantStatsProps {
  stats: {
    total: number;
    active: number;
    suspended: number;
    totalAdmins: number;
  };
}

export default function TenantStats({ stats }: TenantStatsProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
      {/* 1. Total Projects */}
      <div className="rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 p-4 min-h-[88px] flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-zinc-400">
            Registered Projects
          </span>
          <Building2 size={16} className="text-slate-400 dark:text-zinc-400" />
        </div>
        <div className="flex items-baseline gap-2 mt-1">
          <span className="text-3xl font-medium text-slate-900 dark:text-zinc-50 tabular-nums">
            {stats.total}
          </span>
          <span className="text-xs text-slate-500 dark:text-zinc-400">project sites</span>
        </div>
      </div>

      {/* 2. Active Projects (Semantic Green) */}
      <div className="rounded-lg border border-green-200 dark:border-emerald-500/30 bg-green-50/70 dark:bg-emerald-500/10 p-4 min-h-[88px] flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-green-700 dark:text-emerald-400">
            Active Projects
          </span>
          <CheckCircle2 size={16} className="text-green-600 dark:text-emerald-400" />
        </div>
        <div className="flex items-baseline gap-2 mt-1">
          <span className="text-3xl font-medium text-green-800 dark:text-emerald-300 tabular-nums">
            {stats.active}
          </span>
          <span className="text-xs text-green-700 dark:text-emerald-400">online & active</span>
        </div>
      </div>

      {/* 3. Total Admins Provisioned */}
      <div className="rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/60 dark:bg-blue-500/10 p-4 min-h-[88px] flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-blue-700 dark:text-blue-400">
            Site Admins
          </span>
          <ShieldCheck size={16} className="text-blue-600 dark:text-blue-400" />
        </div>
        <div className="flex items-baseline gap-2 mt-1">
          <span className="text-3xl font-medium text-blue-900 dark:text-blue-200 tabular-nums">
            {stats.totalAdmins}
          </span>
          <span className="text-xs text-blue-700 dark:text-blue-400">site admin accounts</span>
        </div>
      </div>
    </div>
  );
}
