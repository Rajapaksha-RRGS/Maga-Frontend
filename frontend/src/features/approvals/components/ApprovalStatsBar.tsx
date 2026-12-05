import React from 'react';
import { Users, HardHat, Truck, Clock, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { ApprovalStats } from '../services/approvalService';

interface ApprovalStatsBarProps {
  stats: ApprovalStats;
  activeTab: 'submitted' | 'notSubmitted' | 'approved';
  onTabChange: (tab: 'submitted' | 'notSubmitted' | 'approved') => void;
}

export const ApprovalStatsBar: React.FC<ApprovalStatsBarProps> = ({
  stats,
  activeTab,
  onTabChange,
}) => {
  const laborAttended = stats.labor?.attendedCount ?? stats.totalWorkers;
  const laborAssigned = stats.labor?.totalAssigned ?? stats.totalWorkers;
  const laborNormal = stats.labor?.totalNormalHours ?? 0;
  const laborOt = stats.labor?.totalOtHours ?? 0;

  const opDeployed = stats.operators?.deployedCount ?? 0;
  const opAssigned = stats.operators?.totalAssigned ?? 0;
  const opMapped = stats.operators?.mappedCount ?? 0;

  const eqRunning = stats.equipment?.runningCount ?? 0;
  const eqDays = stats.equipment?.totalDays ?? 0;
  const eqFuel = stats.equipment?.totalFuelLiters ?? 0;

  const pillars = [
    {
      key: 'labor',
      title: 'Labor Attendance',
      icon: Users,
      titleColor: 'text-blue-700 dark:text-blue-400',
      iconColor: 'text-blue-600 dark:text-blue-400',
      primaryValue: laborAttended,
      primarySuffix: `/${laborAssigned} active`,
      leftLabel: 'Normal:',
      leftValue: `${laborNormal.toFixed(2)}h`,
      leftValueClass: 'text-slate-900 dark:text-zinc-50',
      rightLabel: 'OT:',
      rightValue: `${laborOt.toFixed(2)}h`,
      rightClass: 'text-amber-700 dark:text-amber-400',
    },
    {
      key: 'operators',
      title: 'Machine Operators',
      icon: HardHat,
      titleColor: 'text-emerald-700 dark:text-emerald-400',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      primaryValue: opDeployed,
      primarySuffix: `/${opAssigned} deployed`,
      leftLabel: 'Mapped:',
      leftValue: String(opMapped),
      leftValueClass: 'text-emerald-700 dark:text-emerald-400',
      rightLabel: '',
      rightValue: opAssigned > 0 ? `${Math.round((opDeployed / opAssigned) * 100)}% deployed` : '—',
      rightClass: 'text-slate-500 dark:text-zinc-400',
    },
    {
      key: 'equipment',
      title: 'Plant & Equipment',
      icon: Truck,
      titleColor: 'text-orange-700 dark:text-orange-400',
      iconColor: 'text-orange-600 dark:text-orange-400',
      primaryValue: eqRunning,
      primarySuffix: 'units operating',
      leftLabel: 'Days:',
      leftValue: `${eqDays.toFixed(1)}d`,
      leftValueClass: 'text-slate-900 dark:text-zinc-50',
      rightLabel: 'Fuel:',
      rightValue: eqFuel > 0 ? `${eqFuel.toFixed(1)}L` : '—',
      rightClass: 'text-orange-700 dark:text-orange-400',
    },
  ];

  return (
    <div className="space-y-2.5">
      {/* ── 3 Compact Resource Pillars: Labor | Machine Operators | Equipment ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {pillars.map((pillar) => {
          const Icon = pillar.icon;
          return (
            <div
              key={pillar.key}
              className="px-3.5 py-2.5 rounded-xl border bg-white dark:bg-obsidian-900 border-slate-200/90 dark:border-obsidian-700 shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 min-w-0 truncate ${pillar.titleColor}`}>
                  <Icon size={14} className={`flex-shrink-0 ${pillar.iconColor}`} />
                  <span className="truncate">{pillar.title}</span>
                </span>
                <div className="flex items-baseline gap-1 flex-shrink-0">
                  <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-zinc-50 tabular-nums leading-none">
                    {pillar.primaryValue}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                    {pillar.primarySuffix}
                  </span>
                </div>
              </div>
              <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-obsidian-700 flex items-center justify-between text-[11px] font-mono">
                <span className="text-slate-600 dark:text-zinc-300">
                  {pillar.leftLabel} <strong className={pillar.leftValueClass}>{pillar.leftValue}</strong>
                </span>
                <span className={pillar.rightClass}>
                  {pillar.rightLabel ? `${pillar.rightLabel} ` : ''}
                  <strong>{pillar.rightValue}</strong>
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Approval Status Tabs Selector ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {/* Tab 1: Pending Approval */}
        <button
          type="button"
          onClick={() => onTabChange('submitted')}
          className={`px-4 py-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
            activeTab === 'submitted'
              ? 'bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-500/20 ring-2 ring-blue-500/30'
              : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 hover:border-blue-300 hover:bg-blue-50/20 dark:hover:bg-blue-500/15 text-slate-700 dark:text-zinc-200 shadow-2xs'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className={`p-1.5 rounded-lg ${activeTab === 'submitted' ? 'bg-white/20 text-white' : 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400'}`}>
              <Clock size={16} />
            </div>
            <div>
              <div className="text-xs font-bold leading-tight">Pending Approval</div>
              <div className={`text-[11px] ${activeTab === 'submitted' ? 'text-blue-100' : 'text-slate-500 dark:text-zinc-400'}`}>
                {stats.submittedCount} supervisor{stats.submittedCount === 1 ? '' : 's'} waiting
              </div>
            </div>
          </div>
          {stats.submittedCount > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-slate-900 dark:text-zinc-50 shadow-xs">
              Action Req.
            </span>
          )}
        </button>

        {/* Tab 2: Not Submitted */}
        <button
          type="button"
          onClick={() => onTabChange('notSubmitted')}
          className={`px-4 py-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
            activeTab === 'notSubmitted'
              ? 'bg-amber-600 text-white border-amber-600 shadow-sm shadow-amber-500/20 ring-2 ring-amber-500/30'
              : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 hover:border-amber-300 hover:bg-amber-50/20 dark:hover:bg-amber-500/15 text-slate-700 dark:text-zinc-200 shadow-2xs'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className={`p-1.5 rounded-lg ${activeTab === 'notSubmitted' ? 'bg-white/20 text-white' : 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400'}`}>
              <AlertTriangle size={16} />
            </div>
            <div>
              <div className="text-xs font-bold leading-tight">Not Submitted</div>
              <div className={`text-[11px] ${activeTab === 'notSubmitted' ? 'text-amber-100' : 'text-slate-500 dark:text-zinc-400'}`}>
                {stats.notSubmittedCount} supervisor{stats.notSubmittedCount === 1 ? '' : 's'} pending entry
              </div>
            </div>
          </div>
        </button>

        {/* Tab 3: Approved */}
        <button
          type="button"
          onClick={() => onTabChange('approved')}
          className={`px-4 py-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
            activeTab === 'approved'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm shadow-emerald-500/20 ring-2 ring-emerald-500/30'
              : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 hover:border-emerald-300 hover:bg-emerald-50/20 dark:hover:bg-emerald-500/15 text-slate-700 dark:text-zinc-200 shadow-2xs'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className={`p-1.5 rounded-lg ${activeTab === 'approved' ? 'bg-white/20 text-white' : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'}`}>
              <CheckCircle2 size={16} />
            </div>
            <div>
              <div className="text-xs font-bold leading-tight">Approved & Locked</div>
              <div className={`text-[11px] ${activeTab === 'approved' ? 'text-emerald-100' : 'text-slate-500 dark:text-zinc-400'}`}>
                {stats.approvedCount} supervisor{stats.approvedCount === 1 ? '' : 's'} verified
              </div>
            </div>
          </div>
        </button>
      </div>
    </div>
  );
};
