import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ClipboardCheck,
  CheckCircle2,
  Clock,
  CircleDashed,
  ChevronRight,
  Users,
  ShieldCheck,
} from 'lucide-react';
import type { SupervisorStatus } from '../hooks/useDashboardStats';

interface Props {
  supervisorStatuses: SupervisorStatus[];
  submittedCount: number;
  inProgressCount: number;
}

type FilterKey = 'all' | 'done' | 'in-progress' | 'not-started';

const STATUS_CONFIG: Record<
  SupervisorStatus['status'],
  { label: string; pill: string; Icon: typeof CheckCircle2 }
> = {
  approved: {
    label: 'Approved',
    pill: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-[rgba(34,197,94,0.12)] dark:text-[#4ADE80] dark:border-emerald-500/30',
    Icon: ShieldCheck,
  },
  submitted: {
    label: 'Submitted',
    pill: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-[rgba(59,130,246,0.12)] dark:text-[#60A5FA] dark:border-[#3B82F6]/40',
    Icon: CheckCircle2,
  },
  'in-progress': {
    label: 'Draft',
    pill: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-[rgba(245,158,11,0.12)] dark:text-[#FBBF24] dark:border-amber-500/30',
    Icon: Clock,
  },
  'not-started': {
    label: 'Not Started',
    pill: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-[#1F1F24] dark:text-[#A1A1AA] dark:border-[#27272A]',
    Icon: CircleDashed,
  },
};

export default function SupervisorTrackerPanel({
  supervisorStatuses,
  submittedCount,
  inProgressCount,
}: Props) {
  const [filter, setFilter] = useState<FilterKey>('all');

  const total = supervisorStatuses.length;
  const pct = total > 0 ? Math.round((submittedCount / total) * 100) : 0;
  const notStartedCount = Math.max(0, total - submittedCount - inProgressCount);

  const filteredList = useMemo(() => {
    const ordered = [...supervisorStatuses].sort((a, b) => {
      const rank = { 'not-started': 0, 'in-progress': 1, submitted: 2, approved: 3 };
      return rank[a.status] - rank[b.status] || a.name.localeCompare(b.name);
    });
    if (filter === 'all') return ordered;
    if (filter === 'done') return ordered.filter((s) => s.status === 'submitted' || s.status === 'approved');
    return ordered.filter((s) => s.status === filter);
  }, [supervisorStatuses, filter]);

  return (
    <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200/80 dark:border-[#27272A] shadow-sm flex flex-col h-[480px] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200/80 dark:border-[#27272A] space-y-3 shrink-0">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200/80 dark:border-[#3B82F6]/30 flex items-center justify-center text-blue-700 dark:text-[#60A5FA]">
              <ClipboardCheck size={17} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#FAFAFA] leading-tight">
                Supervisor Sheet Status
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-0.5">
                Today&apos;s daily submission progress by supervisor
              </p>
            </div>
          </div>

          <span className="text-xs font-mono font-bold text-slate-800 dark:text-[#FAFAFA] bg-slate-100 dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] px-2.5 py-1 rounded-full shrink-0">
            {submittedCount} / {total}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#1F1F24] overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-[#A1A1AA]">
            <span>{pct}% submitted today</span>
            <span>
              {inProgressCount > 0 ? `${inProgressCount} in draft` : 'No drafts'}
              {notStartedCount > 0 ? ` · ${notStartedCount} pending` : ''}
            </span>
          </div>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'all', label: `All (${total})` },
              { key: 'done', label: `Submitted (${submittedCount})` },
              { key: 'in-progress', label: `Draft (${inProgressCount})` },
              { key: 'not-started', label: `Pending (${notStartedCount})` },
            ] as Array<{ key: FilterKey; label: string }>
          ).map((chip) => {
            const active = filter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => setFilter(chip.key)}
                className={[
                  'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer',
                  active
                    ? 'bg-blue-50 text-blue-700 border-blue-500 dark:bg-[rgba(59,130,246,0.12)] dark:text-[#FAFAFA] dark:border-[#3B82F6]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-[#18181B] dark:text-[#A1A1AA] dark:border-[#27272A] dark:hover:bg-[#1F1F24]',
                ].join(' ')}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#27272A]">
        {filteredList.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 dark:text-[#71717A] gap-2">
            <Users size={24} className="opacity-50" />
            <p className="font-medium text-slate-700 dark:text-[#A1A1AA]">
              {total === 0
                ? 'No supervisor sheets assigned for today yet.'
                : 'No supervisors match this status filter.'}
            </p>
          </div>
        ) : (
          filteredList.map((sup) => {
            const cfg = STATUS_CONFIG[sup.status];
            const Icon = cfg.Icon;
            return (
              <Link
                key={sup.id}
                to="/admin/approvals"
                className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-[#18181B] transition-colors group"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#FAFAFA] truncate">
                    {sup.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-0.5 flex items-center gap-2 flex-wrap font-mono">
                    <span>{sup.entriesCount}/{Math.max(sup.assignedCount, sup.entriesCount)} workers</span>
                    <span>·</span>
                    <span>{sup.totalHours.toFixed(1)}h</span>
                    {sup.otHours > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-amber-700 dark:text-[#FBBF24]">
                          +{sup.otHours.toFixed(1)}h OT
                        </span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${cfg.pill}`}
                  >
                    <Icon size={11} />
                    {cfg.label}
                  </span>
                  <ChevronRight
                    size={14}
                    className="text-slate-300 dark:text-[#71717A] group-hover:text-blue-600 dark:group-hover:text-[#60A5FA] transition-colors"
                  />
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
