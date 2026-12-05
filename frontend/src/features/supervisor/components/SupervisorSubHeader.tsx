import { useState } from 'react';
import { 
  Calendar as CalendarIcon, 
  X, 
  ChevronLeft, 
  ChevronRight, 
  CalendarDays,
  UserCheck
} from 'lucide-react';

import { 
  getTodayLocalDateString, 
  formatLocalDateString, 
  parseLocalDate 
} from '../../../utils/dateUtils';

export interface SupervisorSelectorOption {
  id: string;
  fullName: string;
  username: string;
}

interface SupervisorSubHeaderProps {
  selectedDate: string;
  onDateChange: (date: string) => void;
  rightAction?: React.ReactNode;
  showSupervisorSelector?: boolean;
  supervisors?: SupervisorSelectorOption[];
  selectedSupervisorId?: string;
  onSelectSupervisor?: (supervisorId: string) => void;
  loadingSupervisors?: boolean;
}

export function SupervisorSubHeader({
  selectedDate,
  onDateChange,
  rightAction,
  showSupervisorSelector = false,
  supervisors = [],
  selectedSupervisorId = '',
  onSelectSupervisor,
  loadingSupervisors = false,
}: SupervisorSubHeaderProps) {
  const [showDatePickerModal, setShowDatePickerModal] = useState(false);

  // Format date display using local time
  const dateObj = parseLocalDate(selectedDate);

  const formattedDisplayDate = dateObj.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const isToday = getTodayLocalDateString() === selectedDate;

  // Date shifting
  const shiftDate = (days: number) => {
    const d = parseLocalDate(selectedDate);
    d.setDate(d.getDate() + days);
    onDateChange(formatLocalDateString(d));
  };

  return (
    <div className="bg-white dark:bg-obsidian-900 border-b border-slate-200 dark:border-obsidian-700 transition-colors shadow-2xs">
      <div className="max-w-md mx-auto px-3.5 py-2.5">
        {/* Row 1: Interactive Date Selector & Action */}
        <div className="flex items-center justify-between gap-2">
          {/* Quick Date Stepper */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-obsidian-850 p-1 rounded-xl border border-slate-200 dark:border-obsidian-700/80">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              aria-label="Previous day"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-700 transition-colors"
            >
              <ChevronLeft size={16} />
            </button>

            <button
              type="button"
              onClick={() => setShowDatePickerModal(true)}
              className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-slate-700 transition-colors"
            >
              <CalendarIcon size={14} className="text-blue-600 dark:text-blue-400" />
              <span className="truncate">{isToday ? 'Today, ' : ''}{formattedDisplayDate}</span>
            </button>

            <button
              type="button"
              onClick={() => shiftDate(1)}
              aria-label="Next day"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-700 transition-colors"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          {rightAction}
        </div>

        {/* Row 2: Admin / Super Admin Supervisor Selector */}
        {showSupervisorSelector && (
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-obsidian-700 flex items-center gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
              <UserCheck size={14} className="text-blue-600 dark:text-blue-400" />
              <span>Supervisor:</span>
            </div>
            <select
              aria-label="Select Supervisor"
              value={selectedSupervisorId}
              disabled={loadingSupervisors || supervisors.length === 0}
              onChange={(e) => onSelectSupervisor?.(e.target.value)}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60"
            >
              {loadingSupervisors ? (
                <option value="">Loading supervisors...</option>
              ) : supervisors.length === 0 ? (
                <option value="">No active supervisors in project</option>
              ) : (
                <>
                  <option value="">Select Supervisor...</option>
                  {supervisors.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.fullName} ({sup.username})
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>
        )}
      </div>

      {/* Date Picker Modal */}
      {showDatePickerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-obsidian-850 rounded-2xl p-4 w-full max-w-xs shadow-2xl border border-slate-200 dark:border-obsidian-700 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-obsidian-700">
              <div className="flex items-center gap-2">
                <CalendarDays size={18} className="text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Select Work Date
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowDatePickerModal(false)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 dark:text-zinc-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X size={16} />
              </button>
            </div>

            {/* Native Date Input with Pre-set Buttons */}
            <div>
              <label className="text-xs text-slate-500 dark:text-slate-400 mb-1.5 block">
                Choose Calendar Date
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) {
                    onDateChange(e.target.value);
                  }
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-900 text-slate-800 dark:text-slate-100 text-sm focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {/* Quick shortcuts */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onDateChange(getTodayLocalDateString());
                  setShowDatePickerModal(false);
                }}
                className="py-2 px-3 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-slate-700/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-obsidian-800"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => {
                  const y = new Date();
                  y.setDate(y.getDate() - 1);
                  onDateChange(formatLocalDateString(y));
                  setShowDatePickerModal(false);
                }}
                className="py-2 px-3 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-slate-700/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-obsidian-800"
              >
                Yesterday
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowDatePickerModal(false)}
              className="w-full py-2.5 rounded-xl bg-blue-700 text-white font-medium text-xs hover:bg-blue-800 transition-colors"
            >
              Done & Load Gang Roster
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
