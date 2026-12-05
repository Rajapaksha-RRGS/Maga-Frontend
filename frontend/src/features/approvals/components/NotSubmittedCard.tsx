import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, ChevronDown, ChevronUp, Bell, Users, HardHat, Truck, ClipboardEdit } from 'lucide-react';
import type { SupervisorApprovalGroup } from '../services/approvalService';
import { toast } from '../../../context/ToastContext';

interface NotSubmittedCardProps {
  group: SupervisorApprovalGroup;
  selectedDate?: string;
}

export const NotSubmittedCard: React.FC<NotSubmittedCardProps> = ({ group, selectedDate }) => {
  const [expanded, setExpanded] = useState(false);
  const [subTab, setSubTab] = useState<'labor' | 'operators' | 'equipment'>('labor');

  const isDraftInProgress = group.status === 'draft';

  const workersCount = group.counts?.laborWorked ?? group.workedCount ?? 0;
  const workersTotal = group.counts?.laborAssigned ?? group.assignedCount ?? 0;
  const operatorsCount = group.counts?.operatorsWorked ?? (group.operators?.length || 0);
  const operatorsTotal = group.counts?.operatorsAssigned ?? (group.operators?.length || 0);
  const equipmentCount = group.counts?.equipmentRunning ?? (group.equipment?.length || 0);
  const equipmentTotal = group.counts?.equipmentAssigned ?? (group.equipment?.length || 0);

  const workersList = group.workers || [];
  const operatorsList = group.operators || [];
  const equipmentList = group.equipment || [];
  const totalLaborHours = group.totalHours ?? group.totals?.laborHours ?? 0;

  return (
    <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-amber-200 dark:border-amber-500/30 shadow-xs overflow-hidden transition-all hover:border-amber-300">
      <div className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Supervisor info */}
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-center justify-center text-amber-700 dark:text-amber-400 flex-shrink-0 font-bold text-base">
            {group.supervisorName ? group.supervisorName.charAt(0).toUpperCase() : 'S'}
          </div>

          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-slate-900 dark:text-zinc-50 tracking-tight">
                {group.supervisorName}
              </h3>
              <span className="text-xs px-2 py-0.5 rounded-md bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 font-mono">
                @{group.username}
              </span>
              <span
                className={`text-xs px-2.5 py-0.5 rounded-full font-semibold border ${
                  isDraftInProgress
                    ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                    : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                }`}
              >
                {isDraftInProgress ? 'Draft In Progress (Unsubmitted)' : 'Not Started (No Submission)'}
              </span>
            </div>

            <div className="flex items-center gap-3 mt-2 text-xs text-slate-600 dark:text-zinc-300 flex-wrap">
              <span className="inline-flex items-center gap-1 text-slate-700 dark:text-zinc-200">
                <Users size={12} className="text-blue-600 dark:text-blue-400" />
                Labor: <strong>{workersCount}/{workersTotal}</strong>
              </span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 text-slate-700 dark:text-zinc-200">
                <HardHat size={12} className="text-violet-600 dark:text-violet-400" />
                Operators: <strong>{operatorsCount}/{operatorsTotal}</strong>
              </span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 text-slate-700 dark:text-zinc-200">
                <Truck size={12} className="text-amber-600 dark:text-amber-400" />
                Equipment: <strong>{equipmentCount}/{equipmentTotal}</strong>
              </span>
              {isDraftInProgress && (
                <>
                  <span>•</span>
                  <span className="text-blue-700 dark:text-blue-400 font-medium flex items-center gap-1">
                    <Clock size={12} />
                    Labor Logged: {totalLaborHours.toFixed(1)}h
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right action button */}
        <div className="flex items-center gap-2.5 self-end md:self-center">
          <Link
            to={`/admin/time-entry?${new URLSearchParams({
              ...(selectedDate ? { date: selectedDate } : {}),
              supervisorId: group.supervisorId,
            }).toString()}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl text-white bg-blue-600 hover:bg-blue-700 shadow-2xs transition-colors cursor-pointer"
          >
            <ClipboardEdit size={13} />
            <span>Enter Time Sheet</span>
          </Link>

          <button
            type="button"
            onClick={() =>
              toast.info(
                `Reminder alert sent to supervisor ${group.supervisorName} to submit daily operations.`,
                { title: 'Reminder Sent' }
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-500/20 hover:bg-amber-200/80 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/40 transition-colors cursor-pointer"
          >
            <Bell size={13} />
            <span>Remind Supervisor</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="p-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-100 dark:hover:bg-obsidian-800 transition-colors cursor-pointer"
          >
            {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
        </div>
      </div>

      {/* Assigned items waiting for entry */}
      {expanded && (
        <div className="border-t border-slate-200 dark:border-obsidian-700 bg-amber-50/20 dark:bg-amber-500/10 p-4 sm:p-5 space-y-3">
          {/* Sub-tabs */}
          <div className="flex items-center gap-2 border-b border-amber-200/60 dark:border-amber-500/30 pb-2.5">
            <button
              type="button"
              onClick={() => setSubTab('labor')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                subTab === 'labor'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 border border-slate-200 dark:border-obsidian-700'
              }`}
            >
              <Users size={12} />
              <span>Assigned Labor ({workersList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('operators')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                subTab === 'operators'
                  ? 'bg-violet-600 text-white shadow-xs'
                  : 'bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 border border-slate-200 dark:border-obsidian-700'
              }`}
            >
              <HardHat size={12} />
              <span>Assigned Operators ({operatorsList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('equipment')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                subTab === 'equipment'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 border border-slate-200 dark:border-obsidian-700'
              }`}
            >
              <Truck size={12} />
              <span>Assigned Equipment ({equipmentList.length})</span>
            </button>
          </div>

          {subTab === 'labor' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {workersList.length === 0 ? (
                <div className="col-span-full py-4 text-center text-xs text-slate-400 dark:text-zinc-400">
                  No workers assigned.
                </div>
              ) : (
                workersList.map((w) => (
                  <div
                    key={w.employeeId}
                    className="p-3 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 flex items-center justify-between text-xs shadow-2xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-zinc-50">{w.callingName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                        {w.employeeCode} • {w.tradeGroup}
                      </div>
                    </div>
                    <div>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          w.inTime
                            ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                            : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700'
                        }`}
                      >
                        {w.inTime ? 'Draft In' : 'No Check-in'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'operators' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {operatorsList.length === 0 ? (
                <div className="col-span-full py-4 text-center text-xs text-slate-400 dark:text-zinc-400">
                  No machine operators assigned.
                </div>
              ) : (
                operatorsList.map((op) => (
                  <div
                    key={op.operatorId}
                    className="p-3 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 flex items-center justify-between text-xs shadow-2xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-zinc-50">{op.callingName || op.fullName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                        {op.operatorCode} {op.assignedEquipmentDisplay && op.assignedEquipmentDisplay !== '—' && `• ${op.assignedEquipmentDisplay}`}
                      </div>
                    </div>
                    <div>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          op.inTime
                            ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                            : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700'
                        }`}
                      >
                        {op.inTime ? 'Draft In' : 'Pending'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'equipment' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {equipmentList.length === 0 ? (
                <div className="col-span-full py-4 text-center text-xs text-slate-400 dark:text-zinc-400">
                  No equipment assigned.
                </div>
              ) : (
                equipmentList.map((eq) => {
                  const isLogged = (eq.netHours || 0) > 0 || (eq.loggedQuantity || 0) > 0;
                  return (
                    <div
                      key={eq.equipmentId}
                      className="p-3 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 flex items-center justify-between text-xs shadow-2xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-zinc-50">{eq.equipmentName}</div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                          {eq.equipmentCode} {eq.magaNo && `• ${eq.magaNo}`}
                        </div>
                      </div>
                      <div>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            isLogged
                              ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                              : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700'
                          }`}
                        >
                          {isLogged ? 'Draft Log' : 'Pending'}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};


