/**
 * AdminTimeEntryPage.tsx
 *
 * Desktop-first "Excel-Beater" Daily Time Entry workspace for Site Admins & Super Admins.
 * Allows selecting any project supervisor, auto-loading their assigned Labor, Operators,
 * and Equipment (or 1-click loading the previous working day's roster only), entering
 * entries in a keyboard-first spreadsheet grid, and finalizing via Save Draft,
 * Submit & Lock, or 1-click Submit & Approve.
 */
import { useState } from 'react';
import {
  Users,
  HardHat,
  Tractor,
  UserCheck,
  Loader2,
  ChevronRight,
  
  Images,
} from 'lucide-react';
import { useAdminTimeEntryWorkspace } from '../features/admin-time-entry/hooks/useAdminTimeEntryWorkspace';
import { SupervisorCommandBar } from '../features/admin-time-entry/components/SupervisorCommandBar';
import { SmartRosterBanner } from '../features/admin-time-entry/components/SmartRosterBanner';
import { AdminLaborGrid } from '../features/admin-time-entry/components/AdminLaborGrid';
import { AdminOperatorGrid } from '../features/admin-time-entry/components/AdminOperatorGrid';
import { AdminEquipmentGrid } from '../features/admin-time-entry/components/AdminEquipmentGrid';
import { AdminFinalizeDock } from '../features/admin-time-entry/components/AdminFinalizeDock';
import { SiteLaborPoolModal } from '../features/supervisor/components/SiteLaborPoolModal';
import { SiteOperatorPoolModal } from '../features/supervisor/components/SiteOperatorPoolModal';
import { SiteEquipmentPoolModal } from '../features/supervisor/components/SiteEquipmentPoolModal';
import { TimesheetPhotoImportModal } from '../features/admin-time-entry/components/TimesheetPhotoImportModal';
import { resolveSheetDisplayStatus } from '../features/assignments/services/assignmentService';
type ResourceTab = 'labor' | 'operators' | 'equipment';

export function AdminTimeEntryPage() {
  const ws = useAdminTimeEntryWorkspace();

  const [activeTab, setActiveTab] = useState<ResourceTab>('labor');

  // Pool modals
  const [laborPoolOpen, setLaborPoolOpen] = useState(false);
  const [operatorPoolOpen, setOperatorPoolOpen] = useState(false);
  const [equipmentPoolOpen, setEquipmentPoolOpen] = useState(false);
  const [isPhotoImportOpen, setIsPhotoImportOpen] = useState(false);

  const handleSyncOperatorHoursToEquipment = (
    equipmentId: string,
    hours: number,
    operatorId: string
  ) => {
    const safeHours = Math.max(0, Math.round(hours * 100000) / 100000);
    ws.updateEquipment((prev) =>
      prev.map((eq) => {
        if (eq.id !== equipmentId) return eq;
        let splits = eq.activitySplits || [];
        if (splits.length === 1) {
          splits = [{ ...splits[0], utilization: safeHours }];
        }
        return {
          ...eq,
          operatorId: eq.operatorId || operatorId,
          hoursValue: safeHours,
          netHours: safeHours,
          workingHours: safeHours,
          activitySplits: splits,
          status: safeHours > 0 ? 'draft' : eq.status,
        };
      })
    );
  };

  const laborPendingCount = ws.laborers.filter((l) => !l.isAbsent && (!l.inTime || !l.outTime)).length;
  const operatorPendingCount = ws.operators.filter((o) => !o.inTime || !o.outTime).length;
  const equipmentPendingCount = ws.equipment.filter(
    (e) =>
      !(
        (Number(e.daysValue) || 0) > 0 ||
        (Number(e.hoursValue) || 0) > 0 ||
        (Number(e.extraHoursValue) || 0) > 0 ||
        (Number(e.areaValue) || 0) > 0 ||
        (Number(e.totalMileage) || 0) > 0 ||
        (Number(e.netHours) || 0) > 0 ||
        (Number(e.workingHours) || 0) > 0 ||
        (e.activitySplits || []).some((s) => Number(s.utilization) > 0)
      )
  ).length;

  const supervisorName = ws.selectedSupervisor?.fullName || 'Supervisor';
  const isActiveTabLocked =
    activeTab === 'labor'
      ? ws.isLaborLocked
      : activeTab === 'operators'
      ? ws.isOperatorLocked
      : ws.isEquipmentLocked;

  const renderTabStatusBadge = (tabStatus: 'draft' | 'submitted' | 'approved') => {
    if (tabStatus === 'approved') {
      return (
        <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300">
          Approved
        </span>
      );
    }
    if (tabStatus === 'submitted') {
      return (
        <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300">
          Submitted
        </span>
      );
    }
    return null;
  };

  return (
    <div className="px-4 md:px-6 pt-3.5 pb-0 w-full flex-1 min-h-full flex flex-col gap-3 bg-[#F7F8FA] dark:bg-obsidian-950">
      {/* Command Context Bar (Date + Day Type + Quick Roster + Supervisor + Sync) */}
      <SupervisorCommandBar
        selectedDate={ws.selectedDate}
        onDateChange={ws.setSelectedDate}
        dayRule={ws.dayRule}
        mealPolicy={ws.mealPolicy}
        supervisors={ws.supervisors}
        loadingSupervisors={ws.loadingSupervisors}
        selectedSupervisorId={ws.selectedSupervisorId}
        onSelectSupervisor={ws.setSelectedSupervisorId}
        sheetStatuses={ws.sheetStatuses}
        dayStatus={ws.dayStatus}
        activeTabStatus={
          activeTab === 'labor'
            ? ws.laborStatus
            : activeTab === 'operators'
            ? ws.operatorStatus
            : ws.equipmentStatus
        }
        saveState={ws.saveState}
        saveError={ws.saveError}
        lastSavedTime={ws.lastSavedTime}
        onRetrySave={ws.handleSaveDraft}
        onRefresh={ws.refreshCurrent}
        isRefreshing={ws.loadingRecords}
        quickRosterControl={
          ws.selectedSupervisorId && !ws.loadingRecords ? (
            <SmartRosterBanner
              supervisorName={supervisorName}
              selectedDate={ws.selectedDate}
              isDayLocked={ws.isDayLocked}
              laborCount={ws.laborers.length}
              operatorCount={ws.operators.length}
              equipmentCount={ws.equipment.length}
              pastRosterInfo={ws.pastRosterInfo}
              isCopyingRoster={ws.isCopyingRoster}
              onLoadPreviousRosterOnly={ws.loadPreviousRosterOnly}
              onOpenLaborPool={() => setLaborPoolOpen(true)}
              onOpenOperatorPool={() => setOperatorPoolOpen(true)}
              onOpenEquipmentPool={() => setEquipmentPoolOpen(true)}
            />
          ) : null
        }
      />
      

      

      {/* No Supervisor Selected State — Fast Clickable Supervisor Cards */}
      {!ws.selectedSupervisorId ? (
        <div className="mb-3.5 bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-500/10 border border-blue-100 dark:border-blue-500/25 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <UserCheck size={22} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-50">
                Select a Supervisor to Load or Enter Time Entries
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Choose a supervisor below to automatically load their assigned laborers, operators, and equipment for{' '}
                <strong className="font-mono text-slate-700 dark:text-zinc-200">{ws.selectedDate}</strong>.
              </p>
            </div>
          </div>

          {ws.loadingSupervisors ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400 flex items-center justify-center gap-2">
              <Loader2 size={16} className="animate-spin text-blue-600 dark:text-blue-400" />
              <span>Loading project supervisors…</span>
            </div>
          ) : ws.supervisors.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 dark:text-zinc-400 border border-dashed border-slate-200 dark:border-obsidian-700 rounded-xl">
              No active supervisors found in this project.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {ws.supervisors.map((sup) => {
                const st = resolveSheetDisplayStatus(ws.sheetStatuses[sup.id]);
                const statusBadge =
                  st === 'approved'
                    ? { label: 'Approved', cls: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30' }
                    : st === 'submitted'
                    ? { label: 'Submitted', cls: 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30' }
                    : st === 'partial'
                    ? { label: 'Partial Submit', cls: 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-500/30' }
                    : st === 'draft'
                    ? { label: 'Draft In Progress', cls: 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30' }
                    : { label: 'Not Started', cls: 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700' };

                return (
                  <button
                    key={sup.id}
                    type="button"
                    onClick={() => ws.setSelectedSupervisorId(sup.id)}
                    className="group text-left p-4 rounded-xl border border-slate-200 dark:border-obsidian-700 hover:border-blue-400 hover:shadow-sm bg-slate-50/40 dark:bg-obsidian-850/40 hover:bg-white dark:hover:bg-obsidian-800 transition-all flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 dark:text-zinc-50 truncate">
                        {sup.fullName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5">
                        @{sup.username}
                      </div>
                      <span
                        className={`inline-block mt-2 px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadge.cls}`}
                      >
                        {statusBadge.label}
                      </span>
                    </div>
                    <ChevronRight
                      size={16}
                      className="text-slate-400 dark:text-zinc-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all shrink-0"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : ws.loadingRecords ? (
        <div className="mb-3.5 bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-12 text-center space-y-2 shadow-xs">
          <Loader2 size={24} className="animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
          <p className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
            Loading {supervisorName}&apos;s roster &amp; entries for {ws.selectedDate}…
          </p>
        </div>
      ) : (
        <>
          {/* Resource Tabs: Labor | Operators | Equipment */}
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-obsidian-700">
            <button
              type="button"
              onClick={() => setActiveTab('labor')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 -mb-px transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'labor'
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100'
              }`}
            >
              <Users size={15} />
              <span>Labor ({ws.laborers.length})</span>
              {renderTabStatusBadge(ws.laborStatus)}
              {!ws.isLaborLocked && laborPendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">
                  {laborPendingCount} pending
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('operators')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 -mb-px transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'operators'
                  ? 'border-indigo-600 text-indigo-700 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100'
              }`}
            >
              <HardHat size={15} />
              <span>Operators ({ws.operators.length})</span>
              {renderTabStatusBadge(ws.operatorStatus)}
              {!ws.isOperatorLocked && operatorPendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">
                  {operatorPendingCount} pending
                </span>
              )}


            </button>

            <button
              type="button"
              onClick={() => setActiveTab('equipment')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 -mb-px transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'equipment'
                  ? 'border-amber-600 text-amber-700 dark:text-amber-400'
                  : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-100'
              }`}
            >
              <Tractor size={15} />
              <span>Equipment ({ws.equipment.length})</span>
              {renderTabStatusBadge(ws.equipmentStatus)}
              {!ws.isEquipmentLocked && equipmentPendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">
                  {equipmentPendingCount} pending
                </span>
              )}
            </button>
            <button
               type = "button"
              disabled={isActiveTabLocked}
              onClick={()=>{setIsPhotoImportOpen(true)}}
              className='inline-flex items-center gap-1.5 px-3 py-1.5 mb-1 rounded-xl bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30 text-xs font-bold disabled:opacity-40 cursor-pointer ml-auto'
              >
                <Images size={24}/>
                <span>Import Photo</span>
              </button>
               
          </div>


          {/* Active Workspace Body (Sheet Grid) */}
          <div className="min-w-0 flex-1">
            {activeTab === 'labor' && (
              <AdminLaborGrid
                laborers={ws.laborers}
                onChangeLaborers={ws.updateLaborers}
                onRemoveLaborer={ws.removeLaborer}
                onOpenPoolModal={() => setLaborPoolOpen(true)}
                activityOptions={ws.activityOptions}
                subcontractors={ws.subcontractors}
                dayRule={ws.dayRule}
                mealPolicy={ws.mealPolicy}
                isDayLocked={ws.isLaborLocked}
              />
            )}

            {activeTab === 'operators' && (
              <AdminOperatorGrid
                operators={ws.operators}
                equipment={ws.equipment}
                sitePoolEquipment={ws.sitePoolEquipment}
                onChangeOperators={ws.updateOperators}
                onSyncHoursToEquipment={handleSyncOperatorHoursToEquipment}
                onRemoveOperator={ws.removeOperator}
                onOpenPoolModal={() => setOperatorPoolOpen(true)}
                dayRule={ws.dayRule}
                mealPolicy={ws.mealPolicy}
                isDayLocked={ws.isOperatorLocked}
              />
            )}

            {activeTab === 'equipment' && (
              <AdminEquipmentGrid
                equipment={ws.equipment}
                operators={ws.operators}
                sitePoolEquipment={ws.sitePoolEquipment}
                activityOptions={ws.activityOptions}
                selectedSupervisorId={ws.selectedSupervisorId}
                onChangeEquipment={ws.updateEquipment}
                onRemoveEquipment={ws.removeEquipment}
                onOpenPoolModal={() => setEquipmentPoolOpen(true)}
                isDayLocked={ws.isEquipmentLocked}
              />
            )}
          </div>

          {/* Sticky Finalization & Totals Dock — pinned to bottom on all screen sizes */}
          <div className="sticky bottom-0 z-30 mt-auto -mx-4 md:-mx-6 px-4 md:px-6 pt-2 pb-3 bg-[#F7F8FA] dark:bg-obsidian-950 border-t border-slate-200/70 dark:border-obsidian-700/70 space-y-2">
            <AdminFinalizeDock
              supervisorName={supervisorName}
              selectedDate={ws.selectedDate}
              activeTab={activeTab}
              laborers={ws.laborers}
              operators={ws.operators}
              equipment={ws.equipment}
              dayStatus={ws.dayStatus}
              laborStatus={ws.laborStatus}
              operatorStatus={ws.operatorStatus}
              equipmentStatus={ws.equipmentStatus}
              isDayLocked={ws.isDayLocked}
              saveState={ws.saveState}
              isSubmitting={ws.isSubmitting}
              isApproving={ws.isApproving}
              isReopening={ws.isReopening}
              approvalBlockError={ws.approvalBlockError}
              onDismissApprovalError={() => ws.setApprovalBlockError(null)}
              onSaveDraft={ws.handleSaveDraft}
              onSubmitAndLock={ws.handleSubmitAndLock}
              onSubmitAndApprove={ws.handleSubmitAndApprove}
              onReopenToDraft={ws.handleReopenToDraft}
            />
          </div>
        </>
      )}

      {/* Site Resource Pool Modals (Always scoped to selectedSupervisorId) */}
      <SiteLaborPoolModal
        isOpen={laborPoolOpen}
        onClose={() => setLaborPoolOpen(false)}
        selectedDate={ws.selectedDate}
        currentLaborers={ws.laborers}
        onAddLaborers={ws.addLaborersFromPool}
        projectId={ws.currentSite.id}
        supervisorId={ws.selectedSupervisorId}
      />

      <SiteOperatorPoolModal
        isOpen={operatorPoolOpen}
        onClose={() => setOperatorPoolOpen(false)}
        selectedDate={ws.selectedDate}
        currentOperators={ws.operators}
        onAddOperator={(op) => ws.addOperatorsFromPool([op])}
        onAddOperators={ws.addOperatorsFromPool}
        projectId={ws.currentSite.id}
        supervisorId={ws.selectedSupervisorId}
      />

      <SiteEquipmentPoolModal
        isOpen={equipmentPoolOpen}
        onClose={() => setEquipmentPoolOpen(false)}
        selectedDate={ws.selectedDate}
        currentEquipment={ws.equipment}
        onAddEquipment={ws.addEquipmentFromPool}
        projectId={ws.currentSite.id}
        supervisorId={ws.selectedSupervisorId}
      />
      <TimesheetPhotoImportModal
        isOpen={isPhotoImportOpen}
        onClose={() => setIsPhotoImportOpen(false)}
        activeTab={activeTab}
        projectId={ws.currentSite.id}
        laborers={ws.laborers}
        operators={ws.operators}
        equipment={ws.equipment}
        sitePoolEquipment={ws.sitePoolEquipment}
        activityOptions={ws.activityOptions}
        dayRule={ws.dayRule}
        mealPolicy={ws.mealPolicy}
        onApplyLabor={ws.updateLaborers}
        onApplyOperator={ws.updateOperators}
        onApplyEquipment={ws.updateEquipment}
        onAddLaborersFromPool={ws.addLaborersFromPool}
        onAddOperatorsFromPool={ws.addOperatorsFromPool}
        onAddEquipmentFromPool={ws.addEquipmentFromPool}
      />
    </div>
  );
}

export default AdminTimeEntryPage;
