/**
 * ActivityCodeTable.tsx — 3-level Accordion Tree for Project Activity Codes.
 *
 * Groups Monitoring/Super Admin derived codes (-01, -02, etc.) visually under their
 * base master code (00-00-00-00) with zero phantom DB rows.
 * Allows Site Admin to click "+ Sub task" on ANY imported code (master OR derived -01).
 */
import { useState, useMemo, useEffect, Fragment } from 'react';
import type { ActivityCode } from '../services/activityCodeService';
import {
  groupProjectActivityCodes,
  isSiteCustomActivity,
} from '../utils/groupActivityCodes';
import {
  Split,
  Layers,
  CornerDownRight,
  Tag,
  ChevronRight,
  Pencil,
  ChevronsDown,
  ChevronsUp,
  FileSpreadsheet,
} from 'lucide-react';

interface Props {
  data: ActivityCode[];
  onRowClick: (c: ActivityCode) => void;
  onDerive?: (parent: ActivityCode) => void;
  search?: string;
}

function OriginBadge({ item }: { item: ActivityCode }) {
  if (isSiteCustomActivity(item)) {
    return (
      <span
        title={`Site-created sub-activity — rolls up to ${item.parentActivity?.code || 'parent'} in ERP Upload Sheet`}
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 px-2 py-0.5 rounded-full whitespace-nowrap"
      >
        <Split size={10} />
        <span>Site Sub → {item.parentActivity?.code || 'Parent'}</span>
      </span>
    );
  }
  if (item.source === 'MONITORING_EXCEL') {
    return (
      <span
        title="Imported from Monitoring Dept Excel — exports as its own code (SELF) in ERP Upload Sheet"
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-[#4ADE80] bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full whitespace-nowrap"
      >
        <FileSpreadsheet size={10} />
        <span>Monitoring</span>
      </span>
    );
  }
  if (item.source === 'SUPER_ADMIN') {
    return (
      <span
        title="Assigned by Super Admin — exports as its own code (SELF) in ERP Upload Sheet"
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-2 py-0.5 rounded-full whitespace-nowrap"
      >
        <Layers size={10} />
        <span>Assigned</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-700 dark:text-zinc-300 bg-slate-100 dark:bg-[#1F1F24] border border-slate-200 dark:border-[#3F3F46] px-2 py-0.5 rounded-full whitespace-nowrap">
      <Layers size={10} />
      <span>ERP Master</span>
    </span>
  );
}

export default function ActivityCodeTable({ data, onRowClick, onDerive, search = '' }: Props) {
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  const { groups, totalOfficialCount, totalDerivedOfficialCount, totalSiteSubCount } = useMemo(
    () => groupProjectActivityCodes(data),
    [data]
  );

  // Only actual assigned records render as top-level rows; unassigned master codes are never shown
  // as phantom "Master Group" headers.
  const collapsibleKeys = useMemo(() => {
    const keys: string[] = [];
    for (const g of groups) {
      const baseNode = g.officialItems.find(
        (n) => n.item.code.toUpperCase().trim() === g.baseCode.toUpperCase().trim()
      );
      if (baseNode) {
        if (g.officialItems.length > 1 || g.totalSiteSubs > 0) {
          keys.push(g.groupKey);
        }
      } else {
        for (const node of g.officialItems) {
          if (node.siteSubs.length > 0) {
            keys.push(node.item.id);
          }
        }
      }
    }
    return keys;
  }, [groups]);

  // Auto-expand rows matching search query so nested derived/site sub rows are immediately visible
  useEffect(() => {
    const q = search.trim().toLowerCase();
    if (!q) return;
    const toExpand = new Set<string>();
    for (const g of groups) {
      const baseNode = g.officialItems.find(
        (n) => n.item.code.toUpperCase().trim() === g.baseCode.toUpperCase().trim()
      );
      if (baseNode) {
        const hit = g.officialItems.some(
          (n) =>
            n.item.code.toLowerCase().includes(q) ||
            n.item.description.toLowerCase().includes(q) ||
            n.siteSubs.some(
              (s) => s.code.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
            )
        );
        if (hit && (g.officialItems.length > 1 || g.totalSiteSubs > 0)) {
          toExpand.add(g.groupKey);
        }
      } else {
        for (const node of g.officialItems) {
          const hit = node.siteSubs.some(
            (s) => s.code.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
          );
          if (hit) toExpand.add(node.item.id);
        }
      }
    }
    if (toExpand.size > 0) {
      setExpandedGroups((prev) => new Set([...prev, ...toExpand]));
    }
  }, [search, groups]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allExpanded =
    collapsibleKeys.length > 0 && collapsibleKeys.every((k) => expandedGroups.has(k));

  return (
    <div className="hidden md:flex bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] shadow-2xs overflow-hidden flex-col">
      {/* Toolbar */}
      <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-[#18181B] border-b border-slate-200 dark:border-[#27272A] flex items-center justify-between text-xs text-slate-500 dark:text-[#A1A1AA]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-slate-800 dark:text-[#FAFAFA]">
            {totalOfficialCount} Imported
          </span>
          <span>•</span>
          <span>{totalDerivedOfficialCount} Derived (-01)</span>
          <span>•</span>
          <span>{totalSiteSubCount} Site Sub</span>
        </div>

        {collapsibleKeys.length > 0 && (
          <button
            type="button"
            onClick={() => setExpandedGroups(allExpanded ? new Set() : new Set(collapsibleKeys))}
            className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-400 bg-white dark:bg-[#1F1F24] border border-blue-200 dark:border-blue-500/30 px-2.5 py-1 rounded-lg cursor-pointer hover:bg-blue-50 dark:hover:bg-blue-500/10"
          >
            {allExpanded ? <ChevronsUp size={13} /> : <ChevronsDown size={13} />}
            <span>{allExpanded ? 'Collapse All' : `Expand All (${collapsibleKeys.length})`}</span>
          </button>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-300px)] min-h-[340px]">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="sticky top-0 bg-slate-100/95 dark:bg-[#18181B] backdrop-blur-xs z-10 border-b border-slate-200 dark:border-[#27272A]">
            <tr className="text-slate-600 dark:text-[#A1A1AA] font-semibold uppercase tracking-wide text-[11px]">
              <th className="w-10 px-2 py-3 text-center" />
              <th className="px-3 py-3 w-[190px] whitespace-nowrap">Activity Code</th>
              <th className="px-3 py-3 min-w-[240px]">Description</th>
              <th className="px-3 py-3 w-[180px] whitespace-nowrap">Origin / ERP Rule</th>
              <th className="px-3 py-3 w-[80px] whitespace-nowrap">Unit</th>
              <th className="px-3 py-3 w-[160px] text-right pr-4 whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#27272A]">
            {groups.map((group) => {
              // Fast single-row rendering when a bare master code is assigned without derived children
              if (group.isSingleMasterMatch && group.totalSiteSubs === 0) {
                const { item, canAddSiteSub } = group.officialItems[0];
                const inactive = item.status === 'inactive';
                return (
                  <tr
                    key={group.groupKey}
                    onClick={() => onRowClick(item)}
                    className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-[#18181B] ${inactive ? 'opacity-60' : ''}`}
                  >
                    <td className="w-10 px-2 py-3 text-center">
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-[#3F3F46]" />
                    </td>
                    <td className="px-3 py-3 font-mono font-bold whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          group.isStandalone
                            ? 'bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-[#FBBF24]'
                            : 'bg-slate-100 dark:bg-[#1F1F24] border-slate-300 dark:border-[#3F3F46] text-slate-900 dark:text-[#FAFAFA]'
                        }`}
                      >
                        {item.code}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-semibold text-slate-800 dark:text-[#FAFAFA] flex items-center gap-2">
                        <span>{item.description}</span>
                        {inactive && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#27272A] text-slate-600 dark:text-[#A1A1AA]">
                            Inactive
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      {group.isStandalone ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded-full">
                          <Tag size={10} /> Standalone
                        </span>
                      ) : (
                        <OriginBadge item={item} />
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-600 dark:text-[#A1A1AA]">{item.unit || '—'}</td>
                    <td className="px-3 py-3 text-right pr-4 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        {canAddSiteSub && onDerive && !inactive && (
                          <button
                            type="button"
                            onClick={() => onDerive(item)}
                            className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] hover:bg-blue-100 border border-blue-200 dark:border-blue-500/30 rounded-lg cursor-pointer"
                          >
                            <Split size={11} /> Sub task
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRowClick(item)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer"
                          title="Edit"
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              }

              const baseNode = group.officialItems.find(
                (n) => n.item.code.toUpperCase().trim() === group.baseCode.toUpperCase().trim()
              );

              // When the base master code itself is NOT assigned to this project, omit the
              // phantom "Master Group" header and render each assigned derived code directly.
              if (!baseNode) {
                return (
                  <Fragment key={group.groupKey}>
                    {group.officialItems.map(({ item, siteSubs, canAddSiteSub }) => {
                      const inactive = item.status === 'inactive';
                      const hasSubs = siteSubs.length > 0;
                      const isRowExpanded = hasSubs && expandedGroups.has(item.id);
                      return (
                        <Fragment key={item.id}>
                          <tr
                            onClick={() => (hasSubs ? toggleGroup(item.id) : onRowClick(item))}
                            className={`cursor-pointer ${hasSubs ? 'select-none' : ''} ${
                              inactive ? 'opacity-60' : ''
                            } ${
                              isRowExpanded
                                ? 'bg-indigo-50/40 dark:bg-[#18181B]'
                                : 'bg-white dark:bg-[#121215] hover:bg-slate-50 dark:hover:bg-[#18181B]'
                            }`}
                          >
                            <td className="w-10 px-2 py-3 text-center">
                              {hasSubs ? (
                                <ChevronRight
                                  size={15}
                                  className={`mx-auto text-slate-400 transition-transform ${
                                    isRowExpanded ? 'rotate-90 text-blue-600 dark:text-blue-400' : ''
                                  }`}
                                />
                              ) : (
                                <span className="inline-block w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-[#3F3F46]" />
                              )}
                            </td>
                            <td className="px-3 py-3 font-mono font-bold whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded border ${
                                  hasSubs
                                    ? 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-300'
                                    : 'bg-slate-100 dark:bg-[#1F1F24] border-slate-300 dark:border-[#3F3F46] text-slate-900 dark:text-[#FAFAFA]'
                                }`}
                              >
                                {item.code}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-semibold text-slate-800 dark:text-[#FAFAFA] flex items-center gap-2 flex-wrap">
                                <span>{item.description}</span>
                                {inactive && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#27272A] text-slate-600 dark:text-[#A1A1AA]">
                                    Inactive
                                  </span>
                                )}
                                {hasSubs && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                                    {siteSubs.length} sub
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <OriginBadge item={item} />
                            </td>
                            <td className="px-3 py-3 font-mono text-slate-600 dark:text-[#A1A1AA]">
                              {item.unit || '—'}
                            </td>
                            <td
                              className="px-3 py-3 text-right pr-4 whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                {canAddSiteSub && onDerive && !inactive && (
                                  <button
                                    type="button"
                                    onClick={() => onDerive(item)}
                                    title={`Add site sub-activity under ${item.code}`}
                                    className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] hover:bg-blue-100 border border-blue-200 dark:border-blue-500/30 rounded-lg cursor-pointer"
                                  >
                                    <Split size={11} /> Sub task
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onRowClick(item)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer"
                                  title="Edit"
                                >
                                  <Pencil size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isRowExpanded &&
                            siteSubs.map((sub) => (
                              <tr
                                key={sub.id}
                                onClick={() => onRowClick(sub)}
                                className={`bg-blue-50/30 dark:bg-[rgba(59,130,246,0.06)] hover:bg-blue-50/70 dark:hover:bg-[rgba(59,130,246,0.12)] cursor-pointer ${
                                  sub.status === 'inactive' ? 'opacity-60' : ''
                                }`}
                              >
                                <td className="px-2 py-2 border-l-4 border-blue-500/60" />
                                <td className="px-3 py-2 font-mono font-bold whitespace-nowrap pl-8">
                                  <span className="inline-flex items-center gap-1.5">
                                    <CornerDownRight size={12} className="text-blue-500 shrink-0" />
                                    <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 text-blue-800 dark:text-blue-300">
                                      {sub.code}
                                    </span>
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-slate-700 dark:text-zinc-200">{sub.description}</td>
                                <td className="px-3 py-2">
                                  <OriginBadge item={sub} />
                                </td>
                                <td className="px-3 py-2 font-mono text-slate-600 dark:text-[#A1A1AA]">
                                  {sub.unit || '—'}
                                </td>
                                <td className="px-3 py-2 text-right pr-4">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onRowClick(sub);
                                    }}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 cursor-pointer"
                                    title="Edit"
                                  >
                                    <Pencil size={13} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              }

              const derivedNodes = group.officialItems.filter((n) => n.item.id !== baseNode.item.id);
              const isExpanded = expandedGroups.has(group.groupKey);
              const nestedCodeCount = derivedNodes.length;
              const childSummary = [
                nestedCodeCount > 0 ? `${nestedCodeCount} derived` : '',
                group.totalSiteSubs > 0 ? `${group.totalSiteSubs} sub` : '',
              ]
                .filter(Boolean)
                .join(' • ');

              return (
                <Fragment key={group.groupKey}>
                  <tr
                    onClick={() => toggleGroup(group.groupKey)}
                    className={`cursor-pointer select-none ${
                      baseNode.item.status === 'inactive' ? 'opacity-60' : ''
                    } ${
                      isExpanded
                        ? 'bg-indigo-50/40 dark:bg-[#18181B]'
                        : 'bg-white dark:bg-[#121215] hover:bg-slate-50 dark:hover:bg-[#18181B]'
                    }`}
                  >
                    <td className="w-10 px-2 py-3 text-center">
                      <ChevronRight
                        size={15}
                        className={`mx-auto text-slate-400 transition-transform ${isExpanded ? 'rotate-90 text-blue-600 dark:text-blue-400' : ''}`}
                      />
                    </td>
                    <td className="px-3 py-3 font-mono font-bold whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          group.isStandalone
                            ? 'bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-[#FBBF24]'
                            : 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-300'
                        }`}
                      >
                        {baseNode.item.code}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-semibold text-slate-800 dark:text-[#FAFAFA] flex items-center gap-2 flex-wrap">
                        <span>{baseNode.item.description}</span>
                        {baseNode.item.status === 'inactive' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#27272A] text-slate-600 dark:text-[#A1A1AA]">
                            Inactive
                          </span>
                        )}
                        {childSummary && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                            {childSummary}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      {group.isStandalone ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded-full">
                          <Tag size={10} /> Standalone
                        </span>
                      ) : (
                        <OriginBadge item={baseNode.item} />
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-600 dark:text-[#A1A1AA]">
                      {baseNode.item.unit || group.baseUnit || '—'}
                    </td>
                    <td
                      className="px-3 py-3 text-right pr-4 whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        {baseNode.canAddSiteSub && onDerive && baseNode.item.status !== 'inactive' && (
                          <button
                            type="button"
                            onClick={() => onDerive(baseNode.item)}
                            title={`Add site sub-activity under ${baseNode.item.code}`}
                            className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] hover:bg-blue-100 border border-blue-200 dark:border-blue-500/30 rounded-lg cursor-pointer"
                          >
                            <Split size={11} /> Sub task
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRowClick(baseNode.item)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer"
                          title="Edit"
                        >
                          <Pencil size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>

                  {isExpanded &&
                    baseNode.siteSubs.map((sub) => (
                      <tr
                        key={sub.id}
                        onClick={() => onRowClick(sub)}
                        className={`bg-blue-50/30 dark:bg-[rgba(59,130,246,0.06)] hover:bg-blue-50/70 dark:hover:bg-[rgba(59,130,246,0.12)] cursor-pointer ${
                          sub.status === 'inactive' ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="px-2 py-2 border-l-4 border-blue-500/60" />
                        <td className="px-3 py-2 font-mono font-bold whitespace-nowrap pl-8">
                          <span className="inline-flex items-center gap-1.5">
                            <CornerDownRight size={12} className="text-blue-500 shrink-0" />
                            <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 text-blue-800 dark:text-blue-300">
                              {sub.code}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-zinc-200">{sub.description}</td>
                        <td className="px-3 py-2">
                          <OriginBadge item={sub} />
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600 dark:text-[#A1A1AA]">
                          {sub.unit || '—'}
                        </td>
                        <td className="px-3 py-2 text-right pr-4">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRowClick(sub);
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 cursor-pointer"
                            title="Edit"
                          >
                            <Pencil size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}

                  {isExpanded &&
                    derivedNodes.map(({ item, siteSubs, canAddSiteSub }) => {
                      const inactive = item.status === 'inactive';
                      return (
                        <Fragment key={item.id}>
                          {/* Level 1: Official Imported Code (Master or Derived -01) */}
                          <tr
                            onClick={() => onRowClick(item)}
                            className={`bg-slate-50/70 dark:bg-[#16161A] hover:bg-blue-50/40 dark:hover:bg-[#1F1F24] cursor-pointer ${inactive ? 'opacity-60' : ''}`}
                          >
                            <td className="px-2 py-2.5 text-center border-l-4 border-indigo-500/70">
                              <CornerDownRight size={13} className="mx-auto text-indigo-400" />
                            </td>
                            <td className="px-3 py-2.5 font-mono font-bold whitespace-nowrap pl-5">
                              <span className="px-2 py-0.5 rounded bg-white dark:bg-[#18181B] border border-slate-300 dark:border-[#3F3F46] text-slate-900 dark:text-[#FAFAFA]">
                                {item.code}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-800 dark:text-zinc-200 font-medium">
                              <div className="flex items-center gap-2">
                                <span>{item.description}</span>
                                {inactive && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#27272A] text-slate-600">
                                    Inactive
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <OriginBadge item={item} />
                            </td>
                            <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-[#A1A1AA]">
                              {item.unit || '—'}
                            </td>
                            <td
                              className="px-3 py-2.5 text-right pr-4 whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                {canAddSiteSub && onDerive && !inactive && (
                                  <button
                                    type="button"
                                    onClick={() => onDerive(item)}
                                    title={`Add site sub-activity under ${item.code}`}
                                    className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] hover:bg-blue-100 border border-blue-200 dark:border-blue-500/30 rounded-lg cursor-pointer"
                                  >
                                    <Split size={11} /> Sub task
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onRowClick(item)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 cursor-pointer"
                                  title="Edit"
                                >
                                  <Pencil size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Level 2: SITE_CUSTOM sub-activities nested directly under their imported parent */}
                          {siteSubs.map((sub) => (
                            <tr
                              key={sub.id}
                              onClick={() => onRowClick(sub)}
                              className={`bg-blue-50/30 dark:bg-[rgba(59,130,246,0.06)] hover:bg-blue-50/70 dark:hover:bg-[rgba(59,130,246,0.12)] cursor-pointer ${
                                sub.status === 'inactive' ? 'opacity-60' : ''
                              }`}
                            >
                              <td className="px-2 py-2 border-l-4 border-blue-500/60" />
                              <td className="px-3 py-2 font-mono font-bold whitespace-nowrap pl-10">
                                <span className="inline-flex items-center gap-1.5">
                                  <CornerDownRight size={12} className="text-blue-500 shrink-0" />
                                  <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 text-blue-800 dark:text-blue-300">
                                    {sub.code}
                                  </span>
                                </span>
                              </td>
                              <td className="px-3 py-2 text-slate-700 dark:text-zinc-200">{sub.description}</td>
                              <td className="px-3 py-2">
                                <OriginBadge item={sub} />
                              </td>
                              <td className="px-3 py-2 font-mono text-slate-600 dark:text-[#A1A1AA]">
                                {sub.unit || '—'}
                              </td>
                              <td className="px-3 py-2 text-right pr-4">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onRowClick(sub);
                                  }}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 cursor-pointer"
                                  title="Edit"
                                >
                                  <Pencil size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
