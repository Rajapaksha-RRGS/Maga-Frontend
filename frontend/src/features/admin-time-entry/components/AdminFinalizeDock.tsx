/**
 * AdminFinalizeDock.tsx
 *
 * Sticky bottom summary and finalization bar for Admin Daily Time Entry:
 *  - Shows live Labor, Operator, and Equipment totals
 *  - Actions: Save Draft | Submit & Lock | Submit & Approve (1-click)
 *  - When locked: shows status + "Re-Open to Draft" unlock action
 *  - Surfaces actionable missing daily rate errors if Approval is blocked
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Save,
  Lock,
  ShieldCheck,
  Unlock,
  AlertTriangle,
  Users,
  HardHat,
  Tractor,
  ExternalLink,
} from 'lucide-react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { toast } from '../../../context/ToastContext';
import type {
  EquipmentLogEntry,
  LaborerEntry,
  OperatorEntry,
  SupervisorDayStatus,
  TimeSheetScope,
} from '../../supervisor/services/supervisorStorageService';
import { formatHhmm, sumHhmm } from '../../supervisor/utils/timeUtils';
import type { SaveSyncState } from '../hooks/useAdminTimeEntryWorkspace';

type ResourceTab = 'labor' | 'operators' | 'equipment';

interface AdminFinalizeDockProps {
  supervisorName: string;
  selectedDate: string;
  activeTab: ResourceTab;
  laborers: LaborerEntry[];
  operators: OperatorEntry[];
  equipment: EquipmentLogEntry[];
  dayStatus: SupervisorDayStatus;
  laborStatus: 'draft' | 'submitted' | 'approved';
  operatorStatus: 'draft' | 'submitted' | 'approved';
  equipmentStatus: 'draft' | 'submitted' | 'approved';
  isDayLocked: boolean;
  saveState: SaveSyncState;
  isSubmitting: boolean;
  isApproving: boolean;
  isReopening: boolean;
  approvalBlockError: string | null;
  onDismissApprovalError: () => void;
  onSaveDraft: () => void;
  onSubmitAndLock: (scope?: TimeSheetScope) => Promise<void>;
  onSubmitAndApprove: (scope?: TimeSheetScope) => Promise<void>;
  onReopenToDraft: (reason?: string, scope?: TimeSheetScope) => Promise<void>;
}

export const AdminFinalizeDock: React.FC<AdminFinalizeDockProps> = ({
  supervisorName,
  selectedDate,
  activeTab,
  laborers,
  operators,
  equipment,
  dayStatus,
  laborStatus,
  operatorStatus,
  equipmentStatus,
  isDayLocked,
  saveState,
  isSubmitting,
  isApproving,
  isReopening,
  approvalBlockError,
  onDismissApprovalError,
  onSaveDraft,
  onSubmitAndLock,
  onSubmitAndApprove,
  onReopenToDraft,
}) => {
  const [confirmMode, setConfirmMode] = useState<null | 'submit' | 'approve' | 'reopen'>(null);

  const activeTabLabel =
    activeTab === 'labor' ? 'Labor' : activeTab === 'operators' ? 'Operators' : 'Equipment';
  const activeTabStatus =
    activeTab === 'labor'
      ? laborStatus
      : activeTab === 'operators'
      ? operatorStatus
      : equipmentStatus;
  const isActiveTabLocked =
    isDayLocked || activeTabStatus === 'submitted' || activeTabStatus === 'approved';
  const isActiveTabApproved =
    dayStatus.status === 'approved' || activeTabStatus === 'approved';

  const activeLabor = laborers.filter((l) => !l.isAbsent);
  const doneLabor = activeLabor.filter((l) => l.inTime && l.outTime).length;
  const totalLaborHours = sumHhmm(activeLabor.map((l) => l.shiftHours));
  const totalLaborOt = sumHhmm(activeLabor.map((l) => l.otHours));
  const incompleteLabor = activeLabor.filter(
    (l) => (l.inTime && !l.outTime) || (!l.inTime && l.outTime)
  );
  const laborMissingActivity = activeLabor.some((l) =>
    (l.activities || []).some((a) => Number(a.hours) > 0 && !a.activityCode?.trim())
  );

  const doneOperators = operators.filter((o) => o.inTime && o.outTime).length;
  const totalOperatorHours = sumHhmm(operators.map((o) => o.shiftHours));
  const incompleteOperators = operators.filter(
    (o) => (o.inTime && !o.outTime) || (!o.inTime && o.outTime)
  );

  const activeTabIncomplete =
    activeTab === 'labor'
      ? incompleteLabor.map((l) => l.callingName || l.employeeCode || 'Worker')
      : activeTab === 'operators'
      ? incompleteOperators.map((o) => o.callingName || o.employeeNumber || 'Operator')
      : [];

  const handleRequestAction = (mode: 'submit' | 'approve') => {
    if (activeTabIncomplete.length > 0) {
      const preview = activeTabIncomplete.slice(0, 3).join(', ');
      const extra = activeTabIncomplete.length > 3 ? ` +${activeTabIncomplete.length - 3} more` : '';
      toast.error(
        `${activeTabIncomplete.length} worker(s) have incomplete In/Out times (${preview}${extra}). Enter Out time or clear their In time before ${mode === 'approve' ? 'approving' : 'submitting'}.`,
        { title: 'Incomplete In/Out Time' }
      );
      return;
    }
    if (activeTab === 'labor' && laborMissingActivity) {
      toast.error(
        'Please select an activity code for all rows that have allocated hours before finalizing.',
        { title: 'Missing Activity Code' }
      );
      return;
    }
    setConfirmMode(mode);
  };

  const loggedEquipment = equipment.filter(
    (e) =>
      (Number(e.daysValue) || 0) > 0 ||
      (Number(e.hoursValue) || 0) > 0 ||
      (Number(e.extraHoursValue) || 0) > 0 ||
      (Number(e.areaValue) || 0) > 0 ||
      (Number(e.tonValue) || 0) > 0 ||
      (Number(e.tripValue) || 0) > 0 ||
      (Number(e.totalMileage) || 0) > 0 ||
      (Number(e.netHours) || 0) > 0 ||
      (Number(e.workingHours) || 0) > 0 ||
      (e.activitySplits || []).some((s) => Number(s.utilization) > 0)
  ).length;

  const activeTabSummary =
    activeTab === 'labor'
      ? `Labor: ${doneLabor}/${activeLabor.length} (${formatHhmm(totalLaborHours)}h)`
      : activeTab === 'operators'
      ? `Operators: ${doneOperators}/${operators.length} (${formatHhmm(totalOperatorHours)}h)`
      : `Equipment: ${loggedEquipment}/${equipment.length}`;
  const summaryDesc = `${supervisorName} · ${selectedDate} — ${activeTabSummary}.`;

  return (
    <>
      {approvalBlockError && (
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900 dark:text-red-200 shadow-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Approval Blocked</p>
              <p className="text-red-800 dark:text-red-300 mt-0.5">{approvalBlockError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/admin/employees"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-900 border border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/25 font-semibold"
            >
              <span>Check Employee Rates</span>
              <ExternalLink size={12} />
            </Link>
            <button
              type="button"
              onClick={onDismissApprovalError}
              className="px-2.5 py-1.5 rounded-xl text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/25 font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
        {/* Live Totals Strip */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <Users size={14} className="text-blue-600 dark:text-blue-400" />
            <span className="text-slate-500 dark:text-zinc-400 font-medium">Labor:</span>
            <strong className="font-mono text-slate-900 dark:text-zinc-50">
              {doneLabor}/{activeLabor.length}
            </strong>
            <span className="font-mono text-blue-700 dark:text-blue-400 font-semibold">
              ({formatHhmm(totalLaborHours)}h
              {totalLaborOt > 0 ? ` · +${formatHhmm(totalLaborOt)}h OT` : ''})
            </span>
          </div>

          <span className="text-slate-300 dark:text-zinc-600 hidden sm:inline">|</span>

          <div className="flex items-center gap-1.5">
            <HardHat size={14} className="text-indigo-600 dark:text-indigo-400" />
            <span className="text-slate-500 dark:text-zinc-400 font-medium">Operators:</span>
            <strong className="font-mono text-slate-900 dark:text-zinc-50">
              {doneOperators}/{operators.length}
            </strong>
            <span className="font-mono text-indigo-700 dark:text-indigo-400 font-semibold">
              ({formatHhmm(totalOperatorHours)}h)
            </span>
          </div>

          <span className="text-slate-300 dark:text-zinc-600 hidden sm:inline">|</span>

          <div className="flex items-center gap-1.5">
            <Tractor size={14} className="text-amber-600 dark:text-amber-400" />
            <span className="text-slate-500 dark:text-zinc-400 font-medium">Equipment:</span>
            <strong className="font-mono text-slate-900 dark:text-zinc-50">
              {loggedEquipment}/{equipment.length}
            </strong>
          </div>
        </div>

        {/* Action Buttons (Scoped to Active Tab) */}
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {isActiveTabLocked ? (
            <>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border ${
                  isActiveTabApproved
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                    : 'bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-500/30'
                }`}
              >
                {isActiveTabApproved ? <ShieldCheck size={14} /> : <Lock size={14} />}
                <span>
                  {activeTabLabel}: {isActiveTabApproved ? 'Approved & Finalized' : 'Submitted & Locked'}
                </span>
              </span>

              {!isActiveTabApproved && (
                <button
                  type="button"
                  onClick={() => handleRequestAction('approve')}
                  disabled={isApproving || isReopening}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold shadow-xs transition-all cursor-pointer"
                >
                  <ShieldCheck size={14} />
                  <span>Approve {activeTabLabel}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmMode('reopen')}
                disabled={isReopening || isApproving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 text-slate-700 dark:text-zinc-200 text-xs font-bold transition-colors cursor-pointer"
              >
                <Unlock size={14} />
                <span>Re-Open {activeTabLabel}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onSaveDraft}
                disabled={saveState === 'saving' || isSubmitting || isApproving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 text-slate-700 dark:text-zinc-200 text-xs font-bold transition-colors cursor-pointer"
              >
                <Save size={14} />
                <span>{saveState === 'saving' ? 'Saving…' : 'Save Draft'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleRequestAction('submit')}
                disabled={isSubmitting || isApproving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Lock size={14} />
                <span>Submit {activeTabLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => handleRequestAction('approve')}
                disabled={isSubmitting || isApproving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold shadow-xs shadow-emerald-600/20 transition-all cursor-pointer"
              >
                <ShieldCheck size={14} />
                <span>Submit &amp; Approve {activeTabLabel}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Confirm Submit (Active Tab Only) */}
      <ConfirmDialog
        open={confirmMode === 'submit'}
        title={`Submit & Lock ${activeTabLabel} Tab`}
        subtitle={`${supervisorName} · ${selectedDate}`}
        description={`Confirm submitting and locking only the ${activeTabLabel} tab? Other tabs will remain editable. (${summaryDesc})`}
        confirmLabel={`Submit ${activeTabLabel}`}
        confirmVariant="primary"
        isProcessing={isSubmitting}
        onConfirm={async () => {
          await onSubmitAndLock(activeTab);
          setConfirmMode(null);
        }}
        onClose={() => setConfirmMode(null)}
      />

      {/* Confirm Submit & Approve (Active Tab Only) */}
      <ConfirmDialog
        open={confirmMode === 'approve'}
        title={isActiveTabLocked ? `Approve ${activeTabLabel} Tab` : `Submit & Approve ${activeTabLabel} Tab`}
        subtitle={`${supervisorName} · ${selectedDate}`}
        description={`This will finalize, lock, and approve ${activeTabLabel} records for payroll & ERP reporting. Other tabs will not be affected. (${summaryDesc})`}
        confirmLabel={isActiveTabLocked ? `Approve ${activeTabLabel}` : `Submit & Approve ${activeTabLabel}`}
        confirmVariant="emerald"
        isProcessing={isApproving}
        onConfirm={async () => {
          await onSubmitAndApprove(activeTab);
          setConfirmMode(null);
        }}
        onClose={() => setConfirmMode(null)}
      />

      {/* Confirm Re-Open (Active Tab Only) */}
      <ConfirmDialog
        open={confirmMode === 'reopen'}
        title={`Re-Open ${activeTabLabel} Tab to Draft`}
        subtitle={`${supervisorName} · ${selectedDate}`}
        description={`Unlock the ${activeTabLabel} tab back to editable draft so you can adjust entries?`}
        confirmLabel={`Re-Open ${activeTabLabel}`}
        confirmVariant="danger"
        requireReason
        reasonLabel="Reason / Audit Note *"
        reasonPlaceholder="e.g. Admin correcting OT hours or equipment meter reading."
        isProcessing={isReopening}
        onConfirm={async (reason) => {
          await onReopenToDraft(reason, activeTab);
          setConfirmMode(null);
        }}
        onClose={() => setConfirmMode(null)}
      />
    </>
  );
};
