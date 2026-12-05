/**
 * AssignmentsPage.tsx — Admin daily labour assignment page.
 *
 * Layout:
 *   1. Page header with icon + description
 *   2. Stat cards row (total employees, assigned, unassigned, supervisors)
 *   3. Toolbar (date, copy, bulk)
 *   4. Two-panel: unassigned (left) + supervisor gangs (right)
 */
import { HardHat, Users, UserCheck, UserX, UserCog } from 'lucide-react';
import { useAssignments } from '../features/assignments/hooks/useAssignments';
import UnassignedPanel from '../features/assignments/components/UnassignedPanel';
import SupervisorPanel from '../features/assignments/components/SupervisorPanel';
import AssignmentToolbar from '../features/assignments/components/AssignmentToolbar';
import Breadcrumb from '../components/Breadcrumb';

interface AssignmentsPageProps {
  selectedDate?: string;
  onDateChange?: (date: string) => void;
  hideHeader?: boolean;
}

export default function AssignmentsPage({
  selectedDate: propDate,
  onDateChange: propOnDateChange,
  hideHeader = false,
}: AssignmentsPageProps = {}) {
  const hook = useAssignments(propDate, propOnDateChange);

  const totalEmployees = hook.employees.length;
  const assignedCount = totalEmployees - hook.unassignedCount;
  const assignRate = totalEmployees > 0 ? Math.round((assignedCount / totalEmployees) * 100) : 0;
  const supervisorCount = hook.supervisors.length;

  return (
    <div className={hideHeader ? "" : "px-4 md:px-6 py-5"}>

      {/* ── Page header ── */}
      {!hideHeader && (
        <div className="flex items-center gap-3 mb-6">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center flex-shrink-0">
            <HardHat size={18} className="text-emerald-700 dark:text-emerald-400" />
          </div>
          <div>
            <h1 className="text-base font-medium text-slate-800 dark:text-zinc-100">Labour assign</h1>
            <Breadcrumb items={[{ label: 'Assignments', to: '/admin/assignments/labour' }, { label: 'Labour assign' }]} className="mt-1" />
          </div>
        </div>
      )}

      {/* ── Stat cards ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        {/* Total employees */}
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-lg px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-100 dark:border-blue-500/25 flex items-center justify-center flex-shrink-0">
            <Users size={18} className="text-blue-600 dark:text-blue-400" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-400 dark:text-zinc-400 uppercase tracking-wide">Total employees</p>
            <p className="text-xl font-semibold text-slate-800 dark:text-zinc-100 tabular-nums leading-tight">
              {hook.isLoading ? '—' : totalEmployees}
            </p>
          </div>
        </div>

        {/* Assigned */}
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-lg px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-100 dark:border-emerald-500/25 flex items-center justify-center flex-shrink-0">
            <UserCheck size={18} className="text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-400 dark:text-zinc-400 uppercase tracking-wide">Assigned</p>
            <div className="flex items-baseline gap-1.5">
              <p className="text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight">
                {hook.isLoading ? '—' : assignedCount}
              </p>
              {!hook.isLoading && totalEmployees > 0 && (
                <span className="text-xs font-medium text-emerald-500 tabular-nums">{assignRate}%</span>
              )}
            </div>
          </div>
        </div>

        {/* Unassigned */}
        <div className={[
          'border rounded-lg px-4 py-3.5 flex items-center gap-3',
          !hook.isLoading && hook.unassignedCount > 0
            ? 'bg-amber-50/60 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30'
            : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700',
        ].join(' ')}>
          <div className={[
            'w-10 h-10 rounded-lg border flex items-center justify-center flex-shrink-0',
            !hook.isLoading && hook.unassignedCount > 0
              ? 'bg-amber-100 dark:bg-amber-500/20 border-amber-200 dark:border-amber-500/30'
              : 'bg-slate-50 dark:bg-obsidian-850 border-slate-100 dark:border-obsidian-700',
          ].join(' ')}>
            <UserX size={18} className={
              !hook.isLoading && hook.unassignedCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-zinc-400'
            } />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-400 dark:text-zinc-400 uppercase tracking-wide">Unassigned</p>
            <p className={[
              'text-xl font-semibold tabular-nums leading-tight',
              !hook.isLoading && hook.unassignedCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-800 dark:text-zinc-100',
            ].join(' ')}>
              {hook.isLoading ? '—' : hook.unassignedCount}
            </p>
          </div>
        </div>

        {/* Supervisors */}
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-lg px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-violet-50 dark:bg-violet-500/10 border border-violet-100 dark:border-obsidian-700 flex items-center justify-center flex-shrink-0">
            <UserCog size={18} className="text-violet-600 dark:text-violet-400" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-400 dark:text-zinc-400 uppercase tracking-wide">Supervisors</p>
            <p className="text-xl font-semibold text-slate-800 dark:text-zinc-100 tabular-nums leading-tight">
              {hook.isLoading ? '—' : supervisorCount}
            </p>
          </div>
        </div>
      </div>

      {/* ── Assignment progress bar ── */}
      {!hook.isLoading && totalEmployees > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">Assignment progress</p>
            <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 tabular-nums">{assignedCount}/{totalEmployees}</p>
          </div>
          <div className="h-2 bg-slate-100 dark:bg-obsidian-800 rounded-full overflow-hidden border border-slate-200 dark:border-obsidian-700">
            <div
              className="h-full rounded-full transition-all duration-500 ease-out"
              style={{
                width: `${assignRate}%`,
                background: assignRate === 100
                  ? 'linear-gradient(90deg, #059669, #10b981)'
                  : assignRate >= 50
                    ? 'linear-gradient(90deg, #2563eb, #3b82f6)'
                    : 'linear-gradient(90deg, #d97706, #f59e0b)',
              }}
            />
          </div>
        </div>
      )}

      {/* ── Toolbar ── */}
      <div className="mb-5">
        <AssignmentToolbar
          selectedDate={hook.selectedDate}
          onDateChange={hook.setSelectedDate}
          onCopyPreviousDay={hook.copyPreviousDay}
          onCopyFromDate={hook.copyFromSpecificDate}
          supervisors={hook.supervisors}
          tradeGroups={hook.tradeGroups}
          businessPartners={hook.businessPartners}
          onBulkAssign={hook.bulkAssignByGroup}
          getRecentGangSummaries={hook.getRecentGangSummaries}
          onRefresh={() => hook.refresh(true)}
          isLoading={hook.isLoading}
          hideDateSelector={hideHeader}
        />
      </div>

      {/* ── Loading ── */}
      {hook.isLoading && (
        <div className="flex flex-col items-center justify-center py-12">
          <div className="w-8 h-8 border-2 border-slate-200 dark:border-obsidian-700 border-t-blue-600 rounded-full animate-spin mb-3" />
          <p className="text-sm text-slate-400 dark:text-zinc-400">Loading assignments…</p>
        </div>
      )}

      {/* ── Two-panel layout ── */}
      {!hook.isLoading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <UnassignedPanel
            employees={hook.unassignedEmployees}
            selectedIds={hook.selectedEmployeeIds}
            onToggle={hook.toggleEmployeeSelection}
            onSelectAll={hook.selectAllUnassigned}
            onDeselectAll={hook.deselectAll}
            search={hook.employeeSearch}
            onSearchChange={hook.setEmployeeSearch}
            bpFilter={hook.employeeBPFilter}
            onBPFilterChange={hook.setEmployeeBPFilter}
            tgFilter={hook.employeeTGFilter}
            onTGFilterChange={hook.setEmployeeTGFilter}
            businessPartners={hook.businessPartners}
            tradeGroups={hook.tradeGroups}
          />
          <SupervisorPanel
            data={hook.supervisorAssignments}
            selectedCount={hook.selectedEmployeeIds.size}
            onAssignTo={hook.assignToSupervisor}
            onUnassign={hook.unassignEmployee}
            sheetStatuses={hook.sheetStatuses}
          />
        </div>
      )}
    </div>
  );
}
