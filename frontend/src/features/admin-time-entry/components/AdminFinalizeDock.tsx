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

  const doneOperators = operators.filter((o) => o.inTime && o.outTime).length;
  const totalOperatorHours = sumHhmm(operators.map((o) => o.shiftHours));

  const loggedEquipment = equipment.filter(
    (e) =>
      (Number(e.daysValue) || 0) > 0 ||
      (Number(e.hoursValue) || 0) > 0 ||
      (Number(e.extraHoursValue) || 0) > 0 ||
      (Number(e.areaValue) || 0) > 0 ||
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
        <div className="bg-red-50 border border-red-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900 shadow-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Approval Blocked</p>
              <p className="text-red-800 mt-0.5">{approvalBlockError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/admin/employees"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-red-300 text-red-800 hover:bg-red-100 font-semibold"
            >
              <span>Check Employee Rates</span>
              <ExternalLink size={12} />
            </Link>
            <button
              type="button"
              onClick={onDismissApprovalError}
              className="px-2.5 py-1.5 rounded-xl text-red-700 hover:bg-red-100 font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Live Totals Strip */}
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <Users size={14} className="text-blue-600" />
            <span className="text-slate-500 font-medium">Labor:</span>
            <strong className="font-mono text-slate-900">
              {doneLabor}/{activeLabor.length}
            </strong>
            <span className="font-mono text-blue-700 font-semibold">
              ({formatHhmm(totalLaborHours)}h
              {totalLaborOt > 0 ? ` · +${formatHhmm(totalLaborOt)}h OT` : ''})
            </span>
          </div>

          <span className="text-slate-300 hidden sm:inline">|</span>

          <div className="flex items-center gap-1.5">
            <HardHat size={14} className="text-indigo-600" />
            <span className="text-slate-500 font-medium">Operators:</span>
            <strong className="font-mono text-slate-900">
              {doneOperators}/{operators.length}
            </strong>
            <span className="font-mono text-indigo-700 font-semibold">
              ({formatHhmm(totalOperatorHours)}h)
            </span>
          </div>

          <span className="text-slate-300 hidden sm:inline">|</span>

          <div className="flex items-center gap-1.5">
            <Tractor size={14} className="text-amber-600" />
            <span className="text-slate-500 font-medium">Equipment:</span>
            <strong className="font-mono text-slate-900">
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
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-blue-50 text-blue-800 border-blue-200'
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
                  onClick={() => setConfirmMode('approve')}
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                <Save size={14} />
                <span>{saveState === 'saving' ? 'Saving…' : 'Save Draft'}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmMode('submit')}
                disabled={isSubmitting || isApproving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Lock size={14} />
                <span>Submit {activeTabLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmMode('approve')}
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
