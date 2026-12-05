/**
 * SupervisorPanel.tsx — Right panel: supervisors with their assigned employees.
 * Card design with assign buttons, collapsible employee lists, and unassign controls.
 */
import { UserPlus, X as XIcon, UserCog, ChevronDown, Lock } from 'lucide-react';
import { useState } from 'react';
import type { Employee } from '../../employees/services/employeeService';
import type { Supervisor } from '../../supervisors/services/supervisorService';
import type { Assignment, DailySheetLockStatus } from '../services/assignmentService';

interface SupervisorWithEmployees {
  supervisor: Supervisor;
  employees: { assignment: Assignment; employee: Employee }[];
}

interface Props {
  data: SupervisorWithEmployees[];
  selectedCount: number;
  onAssignTo: (supervisorId: string) => void;
  onUnassign: (assignmentId: string) => void;
  sheetStatuses?: Record<string, DailySheetLockStatus>;
}

// Color palette for supervisor avatars — cycles through these
const AVATAR_COLORS = [
  { cls: 'bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-500/35', dot: '#8b5cf6' },
  { cls: 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-500/35', dot: '#3b82f6' },
  { cls: 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/35', dot: '#10b981' },
  { cls: 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-500/35', dot: '#f59e0b' },
  { cls: 'bg-pink-100 dark:bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-300 dark:border-pink-500/35', dot: '#ec4899' },
  { cls: 'bg-indigo-100 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-500/35', dot: '#6366f1' },
];

export default function SupervisorPanel({ data, selectedCount, onAssignTo, onUnassign, sheetStatuses }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const totalAssigned = data.reduce((sum, d) => sum + d.employees.length, 0);

  return (
    <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-lg overflow-hidden flex flex-col">
      {/* Panel header */}
      <div className="px-4 py-3 border-b border-slate-100 dark:border-obsidian-700 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <UserCog size={16} className="text-violet-500" />
          <h3 className="text-sm font-medium text-slate-700 dark:text-zinc-200">Supervisor gangs</h3>
          <span className="text-xs text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded-md font-medium tabular-nums">
            {data.length} supervisors
          </span>
        </div>
        <span className="text-xs text-slate-400 dark:text-zinc-400 tabular-nums">
          {totalAssigned} assigned
        </span>
      </div>

      {/* Supervisor list */}
      <div
        className="flex-1 max-h-[500px] overflow-y-auto divide-y divide-slate-100 dark:divide-obsidian-700 scrollbar-none"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        {data.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center px-4">
            <div className="w-11 h-11 rounded-lg bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 flex items-center justify-center mb-3">
              <UserCog size={18} className="text-slate-300 dark:text-zinc-600" />
            </div>
            <p className="text-sm text-slate-500 dark:text-zinc-400 font-medium">No supervisors loaded</p>
            <p className="text-xs text-slate-400 dark:text-zinc-400 mt-0.5">Connect to the API to load the supervisor list</p>
          </div>
        ) : (
          data.map(({ supervisor, employees }, index) => {
            const color = AVATAR_COLORS[index % AVATAR_COLORS.length];
            const isCollapsed = collapsed.has(supervisor.id);
            const lockInfo = sheetStatuses?.[supervisor.id];
            const isLocked = Boolean(lockInfo?.isLocked);
            const lockLabel = lockInfo?.status === 'approved' ? 'Approved' : 'Submitted';

            return (
              <div key={supervisor.id} className={isLocked ? 'group bg-amber-50/20 dark:bg-amber-500/10' : 'group'}>
                {/* Supervisor row */}
                <div className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50/50 dark:hover:bg-obsidian-800/50 transition-colors">
                  {/* Avatar */}
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-semibold border ${color.cls}`}
                  >
                    {supervisor.fullName.charAt(0)}
                  </div>

                  {/* Name + count */}
                  <button
                    type="button"
                    onClick={() => toggleCollapse(supervisor.id)}
                    className="flex-1 min-w-0 text-left flex items-center gap-2"
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
                      <p className="text-sm font-medium text-slate-800 dark:text-zinc-100 truncate">{supervisor.fullName}</p>
                      {isLocked && (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${
                          lockInfo?.status === 'approved'
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                            : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                        }`}>
                          <Lock size={10} />
                          {lockLabel}
                        </span>
                      )}
                    </div>
                    <span className={[
                      'text-xs font-medium px-1.5 py-0.5 rounded tabular-nums',
                      employees.length > 0
                        ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30'
                        : 'text-slate-400 dark:text-zinc-400 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700',
                    ].join(' ')}>
                      {employees.length}
                    </span>
                    <ChevronDown
                      size={14}
                      className={[
                        'text-slate-400 dark:text-zinc-400 transition-transform duration-200 flex-shrink-0',
                        isCollapsed ? '-rotate-90' : '',
                      ].join(' ')}
                    />
                  </button>

                  {/* Assign button */}
                  {isLocked ? (
                    <span
                      title={`Daily sheet is ${lockLabel.toLowerCase()} and locked`}
                      className="flex items-center gap-1 text-xs text-slate-400 dark:text-zinc-400 font-medium bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 px-2.5 py-1.5 rounded-lg min-h-[32px] flex-shrink-0 cursor-not-allowed"
                    >
                      <Lock size={12} />
                      <span>Locked</span>
                    </span>
                  ) : selectedCount > 0 ? (
                    <button
                      onClick={() => onAssignTo(supervisor.id)}
                      className="flex items-center gap-1 text-xs text-white font-medium bg-blue-600 hover:bg-blue-700 active:bg-blue-800 px-3 py-1.5 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-blue-600 min-h-[32px] flex-shrink-0"
                    >
                      <UserPlus size={13} />
                      <span>Assign {selectedCount}</span>
                    </button>
                  ) : null}
                </div>

                {/* Assigned employees (collapsible) */}
                {!isCollapsed && employees.length > 0 && (
                  <div className="bg-slate-50/40 dark:bg-obsidian-850/40 border-t border-slate-50 dark:border-obsidian-700">
                    {employees.map(({ assignment, employee }) => (
                      <div
                        key={assignment.id}
                        className="flex items-center justify-between pl-14 pr-4 py-2 hover:bg-slate-100/50 dark:hover:bg-obsidian-800 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                            style={{ backgroundColor: color.dot }}
                          />
                          <div className="min-w-0">
                            <p className="text-sm text-slate-700 dark:text-zinc-200 truncate">{employee.callingName}</p>
                            <p className="text-xs text-slate-400 dark:text-zinc-400 truncate">{employee.tradeGroup}</p>
                          </div>
                        </div>
                        <button
                          onClick={() => onUnassign(assignment.id)}
                          disabled={isLocked}
                          title={isLocked ? `Sheet is ${lockLabel.toLowerCase()} and locked` : 'Unassign'}
                          className={
                            isLocked
                              ? 'w-7 h-7 rounded-md flex items-center justify-center text-slate-300 dark:text-zinc-600 cursor-not-allowed flex-shrink-0'
                              : 'w-7 h-7 rounded-md flex items-center justify-center text-slate-400 dark:text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors flex-shrink-0'
                          }
                        >
                          <XIcon size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Empty state for supervisor */}
                {!isCollapsed && employees.length === 0 && (
                  <div className="pl-14 pr-4 py-2 bg-slate-50/30 dark:bg-obsidian-850/30 border-t border-slate-50 dark:border-obsidian-700">
                    <p className="text-xs text-slate-400 dark:text-zinc-400 italic">No employees assigned</p>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
