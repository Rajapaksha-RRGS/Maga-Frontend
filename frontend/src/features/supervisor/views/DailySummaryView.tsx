import { useState } from 'react';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';
import { 
  ClipboardCheck, 
  Users, 
  HardHat, 
  Lock, 
  CheckCircle2, 
  AlertTriangle, 
  ShieldCheck, 
  Calendar, 
  Building2,
  WifiOff,
  RefreshCw
} from 'lucide-react';
import {
  normalizeRatingUnit,
  type LaborerEntry,
  type OperatorEntry,
  type EquipmentLogEntry,
  type EquipmentRatingUnit,
  type SiteProject,
} from '../services/supervisorStorageService';
import { formatHhmm, sumHhmm } from '../utils/timeUtils';

interface DailySummaryViewProps {
  supervisorName: string;
  currentSite: SiteProject;
  selectedDate: string;
  laborers: LaborerEntry[];
  operators: OperatorEntry[];
  equipment: EquipmentLogEntry[];
  isDayLocked: boolean;
  dayStatus?: 'draft' | 'pending_submit' | 'submitted' | 'approved';
  adminRemarks?: string | null;
  onLockDay: () => Promise<void> | void;
  onNavigateTab: (tab: 'labor' | 'operators' | 'equipment') => void;
}

export function DailySummaryView({
  supervisorName,
  currentSite,
  selectedDate,
  laborers,
  operators,
  equipment,
  isDayLocked,
  dayStatus,
  adminRemarks,
  onLockDay,
  onNavigateTab,
}: DailySummaryViewProps) {
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [submitSuccessToast, setSubmitSuccessToast] = useState(false);

  // Aggregated calculations
  const totalLaborers = (laborers || []).length;
  const completedLaborers = (laborers || []).filter((l) => l.inTime && l.outTime).length;
  const totalLaborHours = sumHhmm((laborers || []).map((l) => l.shiftHours));

  const totalOperators = (operators || []).length;
  // An operator is "complete" when inTime & outTime are set.
  // Machine assignment is optional — unassigned operators auto-balance to ZXQOPRIDLE.
  const completedOperators = (operators || []).filter((o) => o.inTime && o.outTime).length;
  const totalOperatorHours = sumHhmm((operators || []).map((o) => o.shiftHours));

  // Equipment aggregation across all rating units (Hrs, EX.hrs, Days, mth, km, m2, ton, tri)
  const round5 = (n: number): number => (Number.isFinite(n) ? Math.round(n * 100000) / 100000 : 0);
  const formatEquipmentQty = (n: number): string => {
    const r = round5(n);
    return Number(r.toFixed(5)).toString();
  };
  const getDirectEquipmentVal = (eq: EquipmentLogEntry, unit: EquipmentRatingUnit): number => {
    switch (unit) {
      case 'Days':
        return round5(Number(eq.daysValue) || 0);
      case 'mth':
        return round5(Number(eq.daysValue) || Number(eq.netHours) || 0);
      case 'Hrs':
        return round5(
          Number(eq.hoursValue) ||
          Number(eq.netHours) ||
          Number(eq.workingHours) ||
          (Number(eq.endMeter) > Number(eq.startMeter) ? Number(eq.endMeter) - Number(eq.startMeter) : 0)
        );
      case 'EX.hrs':
        return round5(Number(eq.extraHoursValue) || 0);
      case 'm2':
        return round5(Number(eq.areaValue) || 0);
      case 'ton':
        return round5(Number(eq.tonValue) || 0);
      case 'tri':
        return round5(Number(eq.tripValue) || 0);
      case 'km':
        return round5(
          Number(eq.totalMileage) ||
          (Number(eq.endMileage) > Number(eq.startMileage) ? Number(eq.endMileage) - Number(eq.startMileage) : 0)
        );
      default:
        return round5(Number(eq.hoursValue) || Number(eq.daysValue) || Number(eq.netHours) || 0);
    }
  };

  const equipmentUnitTotals: Partial<Record<EquipmentRatingUnit, number>> = {};
  let loggedEquipmentCount = 0;

  (equipment || []).forEach((eq) => {
    const primaryUnit = normalizeRatingUnit(eq.primaryUnit || eq.activeUnit);
    const positiveSplits = (eq.activitySplits || []).filter((s) => Number(s.utilization) > 0);
    let hasLoggedValue = false;

    if (positiveSplits.length > 0) {
      hasLoggedValue = true;
      positiveSplits.forEach((s) => {
        const u = normalizeRatingUnit(s.unit || primaryUnit);
        equipmentUnitTotals[u] = round5((equipmentUnitTotals[u] || 0) + (Number(s.utilization) || 0));
      });
    } else {
      const primaryVal = getDirectEquipmentVal(eq, primaryUnit);
      if (primaryVal > 0) {
        hasLoggedValue = true;
        equipmentUnitTotals[primaryUnit] = round5((equipmentUnitTotals[primaryUnit] || 0) + primaryVal);
      }
      if (eq.additionalUnit) {
        const addUnit = normalizeRatingUnit(eq.additionalUnit);
        if (addUnit !== primaryUnit) {
          const addVal = getDirectEquipmentVal(eq, addUnit);
          if (addVal > 0) {
            hasLoggedValue = true;
            equipmentUnitTotals[addUnit] = round5((equipmentUnitTotals[addUnit] || 0) + addVal);
          }
        }
      }
    }

    if (hasLoggedValue || eq.status === 'done') {
      loggedEquipmentCount += 1;
    }
  });

  const totalEquipmentHours = sumHhmm([
    equipmentUnitTotals['Hrs'] || 0,
    equipmentUnitTotals['EX.hrs'] || 0,
  ]);
  const equipmentUnitOrder: EquipmentRatingUnit[] = ['Hrs', 'EX.hrs', 'Days', 'mth', 'km', 'm2', 'ton', 'tri'];
  const equipmentSummaryParts = equipmentUnitOrder
    .filter((u) => (equipmentUnitTotals[u] || 0) > 0)
    .map((u) => {
      const val = equipmentUnitTotals[u] || 0;
      const unitLabel = u === 'm2' ? 'm²' : u === 'tri' ? (val === 1 ? 'Trip' : 'Trips') : u;
      return `${formatEquipmentQty(val)} ${unitLabel}`;
    });
  const equipmentSummaryLabel = equipmentSummaryParts.length > 0 ? equipmentSummaryParts.join(', ') : '0h';

  const totalLoggedHours = sumHhmm([totalLaborHours, totalOperatorHours, totalEquipmentHours]);
  const operatorsMissingTime = (operators || []).filter((o) => !o.inTime || !o.outTime).length;
  // Operators that have times but no machine assignment → will be ZXQOPRIDLE (valid)
  const zxqopridleOperators = (operators || []).filter((o) => o.inTime && o.outTime && !o.assignedEquipmentId && (!o.equipmentSplits || o.equipmentSplits.length === 0)).length;

  // Activity breakdown aggregation
  const activityHoursMap: Record<string, number> = {};
  (laborers || []).forEach((l) => {
    (l.activities || []).forEach((a) => {
      const h = Number(a.hours) || 0;
      if (a.activityCode && h > 0) {
        activityHoursMap[a.activityCode] = (activityHoursMap[a.activityCode] || 0) + h;
      }
    });
  });

  // Only flag as pending if laborers/operators are missing in/out times.
  // Operators without a machine are valid (auto-mapped to ZXQOPRIDLE).
  const hasPendingItems =
    completedLaborers < totalLaborers ||
    operatorsMissingTime > 0;

  const incompleteLaborers = (laborers || []).filter(
    (l) => !l.isAbsent && ((l.inTime && !l.outTime) || (!l.inTime && l.outTime))
  );
  const incompleteOperators = (operators || []).filter(
    (o) => (o.inTime && !o.outTime) || (!o.inTime && o.outTime)
  );
  const laborMissingActivity = (laborers || []).some(
    (l) =>
      !l.isAbsent &&
      (l.activities || []).some((a) => Number(a.hours) > 0 && !a.activityCode?.trim())
  );
  const hasBlockingIncomplete =
    incompleteLaborers.length > 0 || incompleteOperators.length > 0 || laborMissingActivity;

  const handleOpenSubmitConfirm = () => {
    if (incompleteLaborers.length > 0 || incompleteOperators.length > 0) {
      const names = [...incompleteLaborers, ...incompleteOperators]
        .slice(0, 3)
        .map((w) => w.callingName || 'Worker')
        .join(', ');
      toast.error(
        `Cannot submit: ${incompleteLaborers.length + incompleteOperators.length} worker(s) have incomplete In/Out times (${names}). Enter Out time or clear In time first.`,
        { title: 'Incomplete Check-Ins' }
      );
      return;
    }
    if (laborMissingActivity) {
      toast.error(
        'Please select an activity code for all labor rows with allocated hours before submitting.',
        { title: 'Missing Activity Code' }
      );
      return;
    }
    setShowConfirmModal(true);
  };

  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleConfirmSubmit = async () => {
    setIsSubmitting(true);
    try {
      await onLockDay();
      setShowConfirmModal(false);
      setSubmitSuccessToast(true);
      setTimeout(() => setSubmitSuccessToast(false), 3000);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to submit and lock day'), {
        title: 'Submission Failed',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const formattedDate = new Date(selectedDate).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="space-y-4 pb-24 animate-in fade-in duration-150">
      {/* ── Status Banner Lifecycle (Offline Queued, Submitted, Approved, or Admin Returned) ── */}
      {dayStatus === 'pending_submit' ? (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-2xl p-4 shadow-xs flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center flex-shrink-0">
            <WifiOff size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-amber-900 dark:text-amber-200">
                Offline: Queued for Submission
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200">
                Queued
              </span>
            </div>
            <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
              Your shift roster is locked and saved safely on this device. It will automatically submit to the server as soon as internet connection is restored.
            </p>
            <div className="mt-3">
              <button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-obsidian-850 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-slate-700"
              >
                <RefreshCw size={13} className={isSubmitting ? "animate-spin" : ""} />
                <span>{isSubmitting ? 'Submitting...' : 'Retry Submit Now'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : dayStatus === 'approved' ? (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-400 dark:border-emerald-800 rounded-2xl p-4 shadow-xs flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0">
            <ShieldCheck size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                Approved by Management
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-200 dark:bg-emerald-800 text-emerald-800 dark:text-emerald-100">
                Approved
              </span>
            </div>
            <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">
              Audited and approved by Project Management for {currentSite.name} on {formattedDate}. Roster is finalized and read-only.
            </p>
          </div>
        </div>
      ) : isDayLocked || dayStatus === 'submitted' ? (
        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-800 rounded-2xl p-4 shadow-xs flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-700 text-white flex items-center justify-center flex-shrink-0">
            <Lock size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-blue-950 dark:text-blue-200">
                Shift Roster Submitted & Locked
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-200 dark:bg-blue-900 text-blue-800 dark:text-blue-200">
                Awaiting Approval
              </span>
            </div>
            <p className="text-xs text-blue-700 dark:text-blue-300 mt-1">
              Signed and submitted by <strong className="font-semibold">{supervisorName}</strong> for {currentSite.name} on {formattedDate}. Roster cannot be edited unless returned by Admin.
            </p>
          </div>
        </div>
      ) : adminRemarks ? (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-2xl p-4 shadow-xs flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center flex-shrink-0">
            <AlertTriangle size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-rose-900 dark:text-rose-200">
                Returned for Corrections by Admin
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-200 dark:bg-rose-900 text-rose-900 dark:text-rose-200">
                Action Required
              </span>
            </div>
            <p className="text-xs text-rose-800 dark:text-rose-300 mt-1 font-medium">
              {adminRemarks}
            </p>
            <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
              The day has been returned to editable draft. Please make the corrections and submit again.
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-slate-50 dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl p-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-700 text-white flex items-center justify-center flex-shrink-0">
              <ClipboardCheck size={18} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                End-of-Day Daily Consolidation
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Review verified hours and machine logs before submitting today's shift to project admin.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── Shift Summary Metadata Card ──────────────────────────────────────── */}
      <div className="p-3.5 rounded-2xl bg-white dark:bg-obsidian-850/80 border border-slate-200 dark:border-obsidian-700 shadow-2xs space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Building2 size={14} className="text-blue-600 dark:text-blue-400" /> Project Site
          </span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">{currentSite.name}</span>
        </div>
        <div className="flex items-center justify-between text-xs border-t border-slate-100 dark:border-obsidian-700/60 pt-2">
          <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Calendar size={14} className="text-blue-600 dark:text-blue-400" /> Work Date
          </span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">{formattedDate}</span>
        </div>
        <div className="flex items-center justify-between text-xs border-t border-slate-100 dark:border-obsidian-700/60 pt-2">
          <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-blue-600 dark:text-blue-400" /> Site Supervisor
          </span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">{supervisorName}</span>
        </div>
      </div>

      {/* ── 3 Operational Streams Consolidated ────────────────────────────────── */}
      <div className="space-y-2.5">
        {/* Stream 1: Labor Attendance */}
        <div className="p-3.5 rounded-2xl bg-white dark:bg-obsidian-850/80 border border-slate-200 dark:border-obsidian-700 shadow-2xs">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 flex items-center justify-center">
                <Users size={15} />
              </div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                1. General  Labor Records ({completedLaborers}/{totalLaborers})
              </h4>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('labor')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-semibold"
            >
              Edit
            </button>
          </div>

          <div className=" gap-2 text-xs max-h-[220px] overflow-y-auto">
            {/* <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-750 border border-slate-100 dark:border-obsidian-700">
              <p className="text-slate-400 text-[10px]">Total Normal Shift Hours</p>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {totalLaborHours.toFixed(1)} hrs
              </p>
            </div>
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-750 border border-slate-100 dark:border-obsidian-700">
              <p className="text-slate-400 text-[10px]">Total Overtime (OT)</p>
              <p className="text-sm font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                +{totalOtHours.toFixed(1)} hrs
              </p>
            </div> */}
            <div className="grid grid-cols-5 px-4 py-2.5 bg-gray-50 border-b dark:bg-obsidian-850/80 dark:border-gray-700 text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider">
                <div className='text-xs text-left  font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider'>Emp Code</div>
                <div className="text-center text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider">In</div>
                <div className="text-center text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider">Out</div>
                <div className="text-center text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider">hrs</div>
                <div className="text-center text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider">Activity</div>
            </div>

            {laborers.map((laborer) => (
              <div key={laborer.id} className="grid grid-cols-5 px-4 py-2.5  bg-white dark:bg-obsidian-850/80 border-b border-slate-200 dark:border-obsidian-700 last:border-none text-xs">
                <span className="text-slate-900 dark:text-slate-100 font-medium">
                  {laborer.employeeCode ? `${laborer.employeeCode}` : ''} 
                </span>
                <span className="text-center text-slate-900 dark:text-slate-100">
                  {laborer.inTime || '---'}
                </span>
                <span className="text-center text-slate-900 dark:text-slate-100">
                  {laborer.outTime || '---'}
                </span>
                <span className="text-center text-slate-900 dark:text-slate-100 font-mono">
                  {laborer.shiftHours ? `${formatHhmm(laborer.shiftHours)}h` : '---'} 
                </span>
                <span className="text-center text-slate-900 dark:text-slate-100">
                  {laborer.activities.length || '0'} 
                </span>
              </div>
            ))}
            




          </div>
        </div>

        {/* Stream 2: Machinery Operators */}
        <div className="p-3.5 rounded-2xl bg-white dark:bg-obsidian-850/80 border border-slate-200 dark:border-obsidian-700 shadow-2xs">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                <HardHat size={15} />
              </div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                2. Machinery Operators ({completedOperators}/{totalOperators})
              </h4>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('operators')}
              className="text-xs text-amber-600 dark:text-amber-400 hover:underline font-semibold"
            >
              Edit
            </button>
          </div>

          <div className="space-y-1.5 text-xs">
            {operators.map((op) => {
              // Check for primary machine or any split machine assignments
              const primaryMachine = equipment.find((e) => e.id === op.assignedEquipmentId);
              const hasSplits = op.equipmentSplits && op.equipmentSplits.length > 0;
              const isIdle = !op.assignedEquipmentId && !hasSplits;
              const missingTime = !op.inTime || !op.outTime;
              return (
                <div key={op.id} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-750 last:border-none">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {op.employeeNumber ? `${op.employeeNumber} · ` : ''}{op.callingName}
                  </span>
                  <div className="flex items-center gap-2">
                    {missingTime ? (
                      <span className="text-[10px] font-bold text-red-500">No Time</span>
                    ) : hasSplits ? (
                      <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                        Multi-Machine
                      </span>
                    ) : primaryMachine ? (
                      <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                        {primaryMachine.code}
                      </span>
                    ) : isIdle ? (
                      <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                        ZXQOPRIDLE
                      </span>
                    ) : null}
                    <span className="font-bold text-slate-700 dark:text-slate-300 font-mono">{formatHhmm(op.shiftHours)}h</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Stream 3: Master Activity Breakdown */}
        <div className="p-3.5 rounded-2xl bg-white dark:bg-obsidian-850/80 border border-slate-200 dark:border-obsidian-700 shadow-2xs">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 mb-2">
            3. Activity Hours Allocation
          </h4>
          <div className="space-y-1.5">
            {Object.entries(activityHoursMap).map(([code, hrs]) => (
              <div key={code} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-750 last:border-none">
                <span className="font-mono font-medium text-slate-700 dark:text-slate-300">{code}</span>
                <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums font-mono">{formatHhmm(hrs)} hrs</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Submit & Lock Day Action Button ──────────────────────────────────── */}
      {!isDayLocked && (
        <div className="pt-2">
          {hasBlockingIncomplete && (
            <div className="mb-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Action required before submitting:</p>
                {incompleteLaborers.length > 0 && (
                  <p className="mt-0.5">
                    • {incompleteLaborers.length} laborer(s) checked in without Out time
                  </p>
                )}
                {incompleteOperators.length > 0 && (
                  <p className="mt-0.5">
                    • {incompleteOperators.length} operator(s) checked in without Out time
                  </p>
                )}
                {laborMissingActivity && (
                  <p className="mt-0.5">
                    • Some labor activity hours are missing an activity code
                  </p>
                )}
              </div>
            </div>
          )}
          {hasPendingItems && !hasBlockingIncomplete && (
            <div className="mb-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Some records are missing In/Out times.</p>
                {completedLaborers < totalLaborers && (
                  <p className="mt-0.5">• {totalLaborers - completedLaborers} laborer(s) incomplete</p>
                )}
                {operatorsMissingTime > 0 && (
                  <p className="mt-0.5">• {operatorsMissingTime} operator(s) missing in/out time</p>
                )}
                {zxqopridleOperators > 0 && (
                  <p className="mt-0.5 text-amber-600 dark:text-amber-400">
                    ⓘ {zxqopridleOperators} operator(s) without machine → auto-mapped to ZXQOPRIDLE
                  </p>
                )}
              </div>
            </div>
          )}
          {!hasPendingItems && zxqopridleOperators > 0 && (
            <div className="mb-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle size={15} className="text-amber-500 flex-shrink-0 mt-0.5" />
              <p>
                ⓘ {zxqopridleOperators} operator(s) have no machine assigned — their shift will be recorded as{' '}
                <span className="font-mono font-bold">ZXQOPRIDLE</span> (Operator Idle). You can still submit.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={handleOpenSubmitConfirm}
            disabled={isSubmitting}
            className="w-full flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-bold text-sm shadow-md transition-all active:scale-[0.99]"
          >
            {isSubmitting ? (
              <>
                <RefreshCw size={17} className="animate-spin" />
                <span>Locking Day Roster...</span>
              </>
            ) : (
              <>
                <Lock size={17} />
                <span>Submit & Lock Day Roster</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* ── Confirmation Modal ──────────────────────────────────────────────── */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl p-5 w-full max-w-sm shadow-2xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 flex items-center justify-center mx-auto">
              <Lock size={24} />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Confirm Daily Submission & Lock
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Are you sure you want to sign off and lock the work records for {formattedDate}?
              </p>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-obsidian-850/60 rounded-xl border border-slate-200 dark:border-obsidian-700 text-xs space-y-1">
              <p className="text-slate-600 dark:text-slate-300">
                • <strong>{completedLaborers}</strong> Laborers checked in ({totalLaborHours}h)
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                • <strong>{completedOperators}</strong> Equipment Operators verified ({totalOperatorHours}h)
              </p>
              <p className="text-slate-600 dark:text-slate-300">
                • <strong>{loggedEquipmentCount}</strong> Equipment logged ({equipmentSummaryLabel})
              </p>
              <p className="text-slate-900 dark:text-slate-100 font-semibold pt-1.5 mt-1.5 border-t border-slate-200 dark:border-obsidian-700">
                • Total Logged Hours: <strong>{totalLoggedHours}h</strong>
              </p>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={isSubmitting}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-obsidian-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 disabled:opacity-50"
              >
                Review Again
              </button>
              <button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={isSubmitting}
                className="flex-1 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw size={13} className="animate-spin" />
                    <span>Locking Day Roster...</span>
                  </>
                ) : (
                  'Confirm & Lock'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {submitSuccessToast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-emerald-700 text-white text-xs px-4 py-2 rounded-full shadow-lg flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 size={16} />
          <span>Shift Roster Locked and verified successfully!</span>
        </div>
      )}
    </div>
  );
}
