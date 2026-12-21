import { Users, HardHat, Clock, Zap } from 'lucide-react';
import type { WorkforceMixStats } from '../hooks/useDashboardStats';

interface Props {
  mix: WorkforceMixStats;
}

export default function WorkforceMixPanel({ mix }: Props) {
  const totalWorkers = mix.internalCount + mix.supplyCount + mix.foreignCount;
  const pct = (val: number) => (totalWorkers > 0 ? Math.round((val / totalWorkers) * 100) : 0);

  const totalHoursToday = Math.round((mix.normalHoursToday + mix.otHoursToday) * 10) / 10;
  const otShare = totalHoursToday > 0 ? Math.round((mix.otHoursToday / totalHoursToday) * 100) : 0;

  const segments = [
    {
      label: 'Internal',
      count: mix.internalCount,
      percent: pct(mix.internalCount),
      barClass: 'bg-blue-600',
      dotClass: 'bg-blue-600',
    },
    {
      label: 'Supply',
      count: mix.supplyCount,
      percent: pct(mix.supplyCount),
      barClass: 'bg-emerald-500',
      dotClass: 'bg-emerald-500',
    },
    {
      label: 'Foreign',
      count: mix.foreignCount,
      percent: pct(mix.foreignCount),
      barClass: 'bg-amber-500',
      dotClass: 'bg-amber-500',
    },
  ];

  return (
    <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200/80 dark:border-[#27272A] shadow-sm p-5 flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] border border-emerald-200/80 dark:border-emerald-500/30 flex items-center justify-center text-emerald-700 dark:text-[#4ADE80]">
            <Users size={17} />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-[#FAFAFA] leading-tight">
              Workforce Mix &amp; Hours
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] mt-0.5">
              Active site roster and today&apos;s logged hours split
            </p>
          </div>
        </div>
        <span className="text-xs font-mono font-bold text-slate-800 dark:text-[#FAFAFA] bg-slate-100 dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] px-2.5 py-1 rounded-full">
          {totalWorkers} active
        </span>
      </div>

      {/* Stacked Ratio Bar */}
      <div className="space-y-2.5">
        <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-[#1F1F24] overflow-hidden flex">
          {totalWorkers > 0 ? (
            segments.map(
              (seg) =>
                seg.count > 0 && (
                  <div
                    key={seg.label}
                    className={`${seg.barClass} h-full transition-all duration-500`}
                    style={{ width: `${(seg.count / totalWorkers) * 100}%` }}
                    title={`${seg.label}: ${seg.count} (${seg.percent}%)`}
                  />
                )
            )
          ) : null}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {segments.map((seg) => (
            <div
              key={seg.label}
              className="rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200/80 dark:border-[#27272A] px-3 py-2"
            >
              <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#A1A1AA]">
                <span className={`w-2 h-2 rounded-full ${seg.dotClass}`} />
                <span>{seg.label}</span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-lg font-semibold text-slate-900 dark:text-[#FAFAFA] tabular-nums leading-none">
                  {seg.count}
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-[#71717A]">
                  {seg.percent}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Role & Today's Hours Mini Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 border-t border-slate-100 dark:border-[#27272A]">
        <div className="rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200/70 dark:border-[#27272A] p-2.5">
          <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-[#71717A]">
            <Users size={11} />
            <span>Laborers</span>
          </div>
          <p className="text-base font-semibold text-slate-900 dark:text-[#FAFAFA] tabular-nums mt-1">
            {mix.laborCount}
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200/70 dark:border-[#27272A] p-2.5">
          <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-[#71717A]">
            <HardHat size={11} />
            <span>Operators</span>
          </div>
          <p className="text-base font-semibold text-slate-900 dark:text-[#FAFAFA] tabular-nums mt-1">
            {mix.operatorCount}
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-[#18181B] border border-slate-200/70 dark:border-[#27272A] p-2.5">
          <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-[#71717A]">
            <Clock size={11} className="text-blue-600 dark:text-[#60A5FA]" />
            <span>Normal Today</span>
          </div>
          <p className="text-base font-semibold text-slate-900 dark:text-[#FAFAFA] tabular-nums mt-1">
            {mix.normalHoursToday.toFixed(1)}h
          </p>
        </div>

        <div className="rounded-xl bg-amber-50/70 dark:bg-[rgba(245,158,11,0.1)] border border-amber-200/80 dark:border-amber-500/30 p-2.5">
          <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-[#FBBF24]">
            <Zap size={11} />
            <span>OT Today</span>
          </div>
          <p className="text-base font-semibold text-amber-800 dark:text-[#FBBF24] tabular-nums mt-1">
            {mix.otHoursToday.toFixed(1)}h{' '}
            <span className="text-[10px] font-mono opacity-80">({otShare}%)</span>
          </p>
        </div>
      </div>

      {/* Today's Entry Status Footnote */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#A1A1AA]">
        <span>Today&apos;s time entries:</span>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-emerald-700 dark:text-[#4ADE80]">
            {mix.approvedEntriesToday} approved
          </span>
          <span className="text-blue-700 dark:text-[#60A5FA]">
            {mix.submittedEntriesToday} submitted
          </span>
          <span className="text-amber-700 dark:text-[#FBBF24]">
            {mix.draftEntriesToday} draft
          </span>
        </div>
      </div>
    </div>
  );
}
