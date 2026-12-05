import { AlertTriangle } from 'lucide-react';
import type { AssignedEmployee } from '../services/timeEntryService';
import type { DayType } from '../../calendar/services/calendarService';
import { calculateShiftBreakdown, formatDecimalHours } from '../../../utils/overtimeCalculator';
import { TimeInput24 } from '../../../components/TimeInput24';

interface CheckoutRowProps {
  employee: AssignedEmployee;
  checkInTime: string | null;   // "HH:mm" or null if never checked in
  outTime: string | null;       // "HH:mm" or null
  date?: string;                // "YYYY-MM-DD"
  dayType?: DayType;
  onOutTimeChange: (employeeId: string, outTime: string) => void;
  submitted: boolean;           // locks all inputs after day submit
}

/**
 * CheckoutRow — one row per employee on the Checkout screen.
 *
 * Has three states:
 *  1. No check-in recorded → warning row (non-blocking)
 *  2. Normal: shows in-time + time input for out-time + live hours + OT breakdown according to site calendar rules
 *  3. Submitted: all locked / read-only
 */
export function CheckoutRow({
  employee,
  checkInTime,
  outTime,
  date,
  dayType,
  onOutTimeChange,
  submitted,
}: CheckoutRowProps) {
  const inputId = `checkout-out-${employee.id}`;
  const effectiveDate = date || new Date().toISOString().split('T')[0];

  // ── Warning row — no check-in ──────────────────────────────────────────────
  if (!checkInTime) {
    return (
      <div
        role="alert"
        className="flex items-start gap-3 px-4 py-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30"
      >
        <AlertTriangle
          size={20}
          className="text-amber-500 flex-shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="flex-1 min-w-0">
          <p className="font-medium text-slate-800 dark:text-zinc-100 leading-tight">
            {employee.callingName}
          </p>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">No check-in recorded</p>
        </div>
      </div>
    );
  }

  // ── Live hours & Overtime calculation using Site Rules ────────────────────
  const breakdown = outTime ? calculateShiftBreakdown(effectiveDate, checkInTime, outTime, dayType?.name) : null;

  return (
    <div className="px-4 py-3 rounded-lg bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700">
      {/* Employee name + trade + hours badge */}
      <div className="flex items-center justify-between mb-2">
        <div>
          <p className="font-medium text-slate-800 dark:text-zinc-100 leading-tight">
            {employee.callingName}
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">{employee.tradeGroup}</p>
        </div>

        {/* Live Hours & OT Badge */}
        {breakdown && (
          <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap justify-end">
            {breakdown.breakHours > 0 && (
              <span
                className="text-[11px] font-medium text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 px-1.5 py-0.5 rounded"
                title={`${formatDecimalHours(breakdown.grossHours)} gross - ${breakdown.breakHours}h break = ${formatDecimalHours(breakdown.effectiveHours)} effective`}
              >
                -{breakdown.breakHours}h break
              </span>
            )}
            {breakdown.isAllOvertime ? (
              <span className="text-xs font-semibold px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-500/20 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30">
                {formatDecimalHours(breakdown.effectiveHours)} (Full OT)
              </span>
            ) : breakdown.overtimeHours > 0 ? (
              <div className="flex items-center gap-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-zinc-200">
                  {formatDecimalHours(breakdown.normalHours)} normal
                </span>
                <span className="font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-1.5 py-0.5 rounded">
                  +{formatDecimalHours(breakdown.overtimeHours)} OT
                </span>
              </div>
            ) : (
              <span className="text-sm font-medium text-blue-700 dark:text-blue-400 tabular-nums">
                {formatDecimalHours(breakdown.effectiveHours)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* In / Out time row */}
      <div className="flex items-center gap-3">
        {/* In time (read-only display) */}
        <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded px-2.5 py-1.5">
          <span className="text-xs text-slate-500 dark:text-zinc-400">In</span>
          <time
            dateTime={checkInTime}
            className="text-sm font-medium text-slate-800 dark:text-zinc-100 tabular-nums"
          >
            {checkInTime}
          </time>
        </div>

        <span className="text-slate-300 dark:text-zinc-600" aria-hidden="true">→</span>

        {/* Out time input */}
        <div className="flex items-center gap-1.5 bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded px-2.5 py-1.5 flex-1">
          <label htmlFor={inputId} className="text-xs text-slate-500 dark:text-zinc-400">
            Out
          </label>
          <TimeInput24
            id={inputId}
            value={outTime ?? ''}
            onChange={(val) => onOutTimeChange(employee.id, val)}
            disabled={submitted}
            className={[
              'w-full bg-transparent text-sm font-medium font-mono text-slate-800 dark:text-zinc-100 tabular-nums outline-none',
              'focus-visible:ring-1 focus-visible:ring-blue-600 rounded',
              submitted ? 'text-slate-400 dark:text-zinc-400 cursor-not-allowed' : '',
            ].join(' ')}
            aria-label={`Check-out time for ${employee.callingName}`}
          />
        </div>
      </div>
    </div>
  );
}
