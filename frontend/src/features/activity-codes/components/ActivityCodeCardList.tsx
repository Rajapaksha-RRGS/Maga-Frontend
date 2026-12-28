/**
 * ActivityCodeCardList.tsx — Mobile 3-level Accordion Card list for project activity codes.
 */
import { useState, useMemo } from 'react';
import type { ActivityCode } from '../services/activityCodeService';
import { groupProjectActivityCodes } from '../utils/groupActivityCodes';
import { Split, Layers, CornerDownRight, Tag, ChevronRight, Pencil } from 'lucide-react';

interface Props {
  data: ActivityCode[];
  onCardClick: (c: ActivityCode) => void;
  onDerive?: (parent: ActivityCode) => void;
}

export default function ActivityCodeCardList({ data, onCardClick, onDerive }: Props) {
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const { groups } = useMemo(() => groupProjectActivityCodes(data), [data]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="md:hidden flex flex-col gap-3">
      {groups.map((group) => {
        const isSingle = group.isSingleMasterMatch && group.totalSiteSubs === 0;
        if (isSingle) {
          const { item, canAddSiteSub } = group.officialItems[0];
          return (
            <div
              key={group.groupKey}
              onClick={() => onCardClick(item)}
              className="rounded-2xl border border-slate-200 dark:border-[#27272A] bg-white dark:bg-[#121215] p-3.5 space-y-2 cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1F1F24] border border-slate-300 dark:border-[#3F3F46]">
                  {item.code}
                </span>
                {group.isStandalone ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] px-2 py-0.5 rounded-full">
                    <Tag size={10} /> Standalone
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-[#4ADE80] bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] px-2 py-0.5 rounded-full">
                    <Layers size={10} /> {item.source === 'MONITORING_EXCEL' ? 'Monitoring' : 'Master'}
                  </span>
                )}
              </div>
              <div className="text-xs font-semibold text-slate-900 dark:text-[#FAFAFA]">{item.description}</div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-[#27272A] text-[11px] text-slate-500">
                <span className="font-mono">Unit: {item.unit || '—'}</span>
                {canAddSiteSub && onDerive && item.status !== 'inactive' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDerive(item);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] text-blue-700 dark:text-blue-400 font-semibold border border-blue-200 dark:border-blue-500/30"
                  >
                    <Split size={10} /> Sub task
                  </button>
                )}
              </div>
            </div>
          );
        }

        const isExpanded = expandedGroups.has(group.groupKey);
        return (
          <div
            key={group.groupKey}
            className="rounded-2xl border border-slate-200 dark:border-[#27272A] bg-white dark:bg-[#121215] overflow-hidden"
          >
            <button
              type="button"
              onClick={() => toggleGroup(group.groupKey)}
              className="w-full p-3.5 text-left flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                  {group.baseCode}
                </span>
                <div className="text-xs font-semibold text-slate-900 dark:text-[#FAFAFA] mt-1 truncate">
                  {group.baseDescription}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-400 shrink-0">
                <span>{group.officialItems.length}</span>
                <ChevronRight size={15} className={`transition-transform ${isExpanded ? 'rotate-90' : ''}`} />
              </div>
            </button>

            {isExpanded && (
              <div className="border-t border-slate-100 dark:border-[#27272A] p-2.5 space-y-2 bg-slate-50/70 dark:bg-[#16161A]">
                {group.officialItems.map(({ item, siteSubs, canAddSiteSub }) => (
                  <div key={item.id} className="space-y-1.5">
                    <div
                      onClick={() => onCardClick(item)}
                      className="p-2.5 rounded-xl bg-white dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold">{item.code}</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] text-emerald-700 dark:text-[#4ADE80]">
                          {item.source === 'MONITORING_EXCEL' ? 'Monitoring' : 'Official'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-700 dark:text-zinc-200">{item.description}</div>
                      <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                        <span className="font-mono">{item.unit || '—'}</span>
                        {canAddSiteSub && onDerive && item.status !== 'inactive' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDerive(item);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] text-blue-700 dark:text-blue-400 font-semibold border border-blue-200 dark:border-blue-500/30"
                          >
                            <Split size={10} /> Sub task
                          </button>
                        )}
                      </div>
                    </div>

                    {siteSubs.map((sub) => (
                      <div
                        key={sub.id}
                        onClick={() => onCardClick(sub)}
                        className="ml-4 p-2 rounded-xl bg-blue-50/40 dark:bg-[rgba(59,130,246,0.08)] border border-blue-200 dark:border-blue-500/30 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <CornerDownRight size={12} className="text-blue-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] font-bold text-blue-800 dark:text-blue-300">
                              {sub.code}
                            </div>
                            <div className="text-[11px] text-slate-700 dark:text-zinc-200 truncate">
                              {sub.description}
                            </div>
                          </div>
                        </div>
                        <Pencil size={11} className="text-slate-400 shrink-0" />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
