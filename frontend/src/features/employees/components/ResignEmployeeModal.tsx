import { useEffect, useState, type FormEvent } from 'react';
import { UserMinus, X, AlertTriangle, Calendar } from 'lucide-react';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import type { Employee } from '../services/employeeService';
import { formatEmployeeTypeLabel } from '../../../utils/employeeTypes';

const RESIGNATION_REASONS = [
  'Resigned (Voluntary)',
  'Contract / Work Completed',
  'Absconded (No-Show)',
  'Terminated',
  'Medical / Personal',
  'Other',
] as const;

interface ResignEmployeeModalProps {
  employee: Employee | null;
  isProcessing: boolean;
  onConfirm: (payload: { lastWorkingDate: string; reason: string; remarks?: string }) => Promise<void>;
  onClose: () => void;
}

export default function ResignEmployeeModal({
  employee,
  isProcessing,
  onConfirm,
  onClose,
}: ResignEmployeeModalProps) {
  const [lastWorkingDate, setLastWorkingDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [reason, setReason] = useState<string>(RESIGNATION_REASONS[0]);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (employee) {
      setLastWorkingDate(new Date().toISOString().split('T')[0]);
      setReason(RESIGNATION_REASONS[0]);
      setRemarks('');
      setError(null);
    }
  }, [employee]);

  useEffect(() => {
    if (!employee) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [employee, isProcessing, onClose]);

  if (!employee) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!lastWorkingDate) {
      setError('Please select the last working date.');
      return;
    }
    if (!reason.trim()) {
      setError('Please select a resignation reason.');
      return;
    }
    setError(null);
    try {
      await onConfirm({
        lastWorkingDate,
        reason: reason.trim(),
        remarks: remarks.trim() || undefined,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to mark employee as resigned.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="resign-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="bg-[var(--maga-card,white)] dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] shadow-2xl w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#27272A] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-500/12 border border-red-200 dark:border-red-500/30 flex items-center justify-center text-red-700 dark:text-[#F87171] shrink-0">
              <UserMinus size={19} />
            </div>
            <div>
              <h2
                id="resign-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-[#FAFAFA]"
              >
                Resign Employee
              </h2>
              <p className="text-xs text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                {employee.fullName || employee.callingName} ({employee.employeeCode || employee.id})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-500 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#1F1F24] cursor-pointer disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <FormErrorBanner message={error} />

          {/* Employee Snapshot */}
          <div className="rounded-xl border border-slate-200 dark:border-[#27272A] bg-slate-50 dark:bg-[#18181B] px-3.5 py-2.5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-[#A1A1AA]">NIC / Passport</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-[#FAFAFA]">
                {employee.nicNo || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-[#A1A1AA]">Category / Trade</span>
              <span className="font-medium text-slate-800 dark:text-[#FAFAFA]">
                {formatEmployeeTypeLabel(employee.employeeType)} · {employee.tradeGroup}
              </span>
            </div>
          </div>

          {/* Info Callout */}
          <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/12 px-3.5 py-2.5 text-[11px] text-amber-900 dark:text-[#FBBF24] flex items-start gap-2 leading-relaxed">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>
              NIC remains unchanged (no trailing <code>0</code> added). Historical time cards stay intact, and attendance or assignments after the Last Working Date will be blocked. This external worker can be re-registered later if returning.
            </span>
          </div>

          {/* Last Working Date */}
          <div>
            <label
              htmlFor="resign-last-working-date"
              className="block text-xs font-semibold text-slate-700 dark:text-[#FAFAFA] mb-1.5"
            >
              Last Working Date *
            </label>
            <div className="relative">
              <Calendar
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-[#71717A] pointer-events-none"
              />
              <input
                id="resign-last-working-date"
                type="date"
                required
                value={lastWorkingDate}
                onChange={(e) => setLastWorkingDate(e.target.value)}
                disabled={isProcessing}
                className="w-full h-10 pl-9 pr-3 text-sm rounded-xl border border-slate-200 dark:border-[#27272A] bg-white dark:bg-[#18181B] text-slate-900 dark:text-[#FAFAFA] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-[#71717A] mt-1">
              Attendance is allowed up to this date and blocked starting the next day.
            </p>
          </div>

          {/* Reason */}
          <div>
            <label
              htmlFor="resign-reason"
              className="block text-xs font-semibold text-slate-700 dark:text-[#FAFAFA] mb-1.5"
            >
              Reason *
            </label>
            <select
              id="resign-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={isProcessing}
              className="w-full h-10 px-3 text-sm rounded-xl border border-slate-200 dark:border-[#27272A] bg-white dark:bg-[#18181B] text-slate-900 dark:text-[#FAFAFA] focus:outline-hidden focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              {RESIGNATION_REASONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {/* Remarks */}
          <div>
            <label
              htmlFor="resign-remarks"
              className="block text-xs font-semibold text-slate-700 dark:text-[#FAFAFA] mb-1.5"
            >
              Remarks (Optional)
            </label>
            <textarea
              id="resign-remarks"
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              disabled={isProcessing}
              placeholder="e.g. Handed over safety gear & gate pass."
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-[#27272A] bg-white dark:bg-[#18181B] text-slate-900 dark:text-[#FAFAFA] placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-hidden focus:ring-2 focus:ring-blue-600 resize-none"
            />
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#27272A]">
            <Button variant="outline" onClick={onClose} disabled={isProcessing}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              icon={<UserMinus size={14} />}
              isLoading={isProcessing}
              loadingText="Resigning…"
            >
              Confirm Resign
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
