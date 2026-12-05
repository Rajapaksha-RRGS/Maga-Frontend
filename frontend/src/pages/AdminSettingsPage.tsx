/**
 * AdminSettingsPage.tsx — Site Admin Settings
 *
 * Operational and site configuration for the Site Admin:
 *  - Labour Pool Mode: Supervisor Self-Assign from Pool vs Admin Pre-Assignment
 *  - Operator Pool Mode: Supervisor Self-Assign from Pool vs Admin Pre-Assignment
 *  - Equipment Pool Mode: Supervisor Self-Assign from Yard vs Admin Pre-Assignment
 *  - Site profile and active project parameters
 */
import { useState, useEffect } from 'react';
import {
  HardHat,
  Cog,
  Tractor,
  Loader2,
  Utensils,
  Sun,
  Moon,
  Save,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Select from '../components/Select';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';
import { TimeInput24 } from '../components/TimeInput24';
import {
  getTenantById,
  updatePoolModes,
  updateMealSettings,
  fetchCorporateProjects,
  type CorporateProjectOption,
  type TenantRecord,
} from '../features/tenants/services/tenantService';
import { notifyPoolModeChanged } from '../features/assignments/hooks/useEquipmentPoolMode';

type ResourceType = 'labour' | 'operator' | 'equipment';

export default function AdminSettingsPage() {
  const { user } = useAuth();
  const [project, setProject] = useState<TenantRecord | null>(null);
  const [corporateProjects, setCorporateProjects] = useState<CorporateProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(user?.tenantId || '');
  const [isLoading, setIsLoading] = useState(true);
  const [updatingResource, setUpdatingResource] = useState<ResourceType | null>(null);

  // Site Meal Policy state
  const [lunchEnabled, setLunchEnabled] = useState(true);
  const [lunchStart, setLunchStart] = useState('12:00');
  const [lunchEnd, setLunchEnd] = useState('13:00');
  const [lunchDuration, setLunchDuration] = useState('1.00');

  const [dinnerEnabled, setDinnerEnabled] = useState(true);
  const [dinnerStart, setDinnerStart] = useState('22:00');
  const [dinnerEnd, setDinnerEnd] = useState('23:00');
  const [dinnerDuration, setDinnerDuration] = useState('1.00');
  const [isSavingMeal, setIsSavingMeal] = useState(false);

  // Sync meal policy when project loads
  useEffect(() => {
    if (project) {
      setLunchEnabled(project.lunchBreakEnabled ?? true);
      setLunchStart(project.lunchStartTime || '12:00');
      setLunchEnd(project.lunchEndTime || '13:00');
      setLunchDuration(project.lunchDurationHours ? String(project.lunchDurationHours) : '1.00');

      setDinnerEnabled(project.dinnerBreakEnabled ?? true);
      setDinnerStart(project.dinnerStartTime || '22:00');
      setDinnerEnd(project.dinnerEndTime || '23:00');
      setDinnerDuration(project.dinnerDurationHours ? String(project.dinnerDurationHours) : '1.00');
    }
  }, [project]);

  const handleSaveMealSettings = async () => {
    if (!selectedProjectId) return;
    setIsSavingMeal(true);

    try {
      const updated = await updateMealSettings(selectedProjectId, {
        lunchBreakEnabled: lunchEnabled,
        lunchStartTime: lunchStart,
        lunchEndTime: lunchEnd,
        lunchDurationHours: parseFloat(lunchDuration) || 1.0,
        dinnerBreakEnabled: dinnerEnabled,
        dinnerStartTime: dinnerStart,
        dinnerEndTime: dinnerEnd,
        dinnerDurationHours: parseFloat(dinnerDuration) || 1.0,
      });
      setProject(updated);
      toast.success('Site meal break deduction rules saved successfully.', { title: 'Saved' });
    } catch (err: any) {
      toast.error(err.message || 'Failed to save site meal break rules');
    } finally {
      setIsSavingMeal(false);
    }
  };

  // Load project configuration
  const loadProjectConfig = async (projId: string) => {
    if (!projId) return;
    setIsLoading(true);
    try {
      const data = await getTenantById(projId);
      setProject(data);
    } catch (err: any) {
      console.warn('Failed to load project settings:', err);
      toast.error('Could not load site configuration. Please refresh.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    // If admin has a tenantId, load it directly
    if (user?.tenantId) {
      setSelectedProjectId(user.tenantId);
      loadProjectConfig(user.tenantId);
    } else {
      // If no tenantId is tied to auth, fallback to corporate projects list
      fetchCorporateProjects()
        .then((list) => {
          setCorporateProjects(list);
          if (list.length > 0) {
            setSelectedProjectId(list[0].id);
            loadProjectConfig(list[0].id);
          }
        })
        .catch(() => setIsLoading(false));
    }
  }, [user?.tenantId]);

  const handleToggleMode = async (resource: ResourceType, nextState: boolean) => {
    if (!selectedProjectId || updatingResource) return;
    setUpdatingResource(resource);

    const payload = {
      ...(resource === 'labour' ? { laborAssignBySupervisor: nextState } : {}),
      ...(resource === 'operator' ? { operatorAssignBySupervisor: nextState } : {}),
      ...(resource === 'equipment' ? { equipmentAssignBySupervisor: nextState } : {}),
    };

    try {
      await updatePoolModes(selectedProjectId, payload);
      notifyPoolModeChanged(selectedProjectId, {
        [resource === 'labour' ? 'labor' : resource]: nextState,
      });

      setProject((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          ...(resource === 'labour' ? { laborAssignBySupervisor: nextState } : {}),
          ...(resource === 'operator' ? { operatorAssignBySupervisor: nextState } : {}),
          ...(resource === 'equipment' ? { equipmentAssignBySupervisor: nextState } : {}),
        };
      });

      const messages: Record<ResourceType, { enabled: string; disabled: string }> = {
        labour: {
          enabled: 'Labour Pool Mode Enabled: Supervisors can directly pick site workers from the labour pool.',
          disabled: 'Classic Admin Pre-Assign Enforced: Site labourers must be assigned by Admin daily.',
        },
        operator: {
          enabled: 'Operator Pool Mode Enabled: Supervisors can directly claim plant operators from the pool.',
          disabled: 'Classic Admin Pre-Assign Enforced: Operators must be pre-assigned by Admin daily.',
        },
        equipment: {
          enabled: 'Equipment Pool Mode Enabled: Supervisors can directly select machinery from the site yard.',
          disabled: 'Classic Admin Pre-Assign Enforced: Machinery must be pre-assigned by Admin daily.',
        },
      };

      toast.success(nextState ? messages[resource].enabled : messages[resource].disabled, { title: 'Settings Updated' });
    } catch (err: any) {
      toast.error(err.message || `Failed to update ${resource} assignment mode.`);
    } finally {
      setUpdatingResource(null);
    }
  };

  const isLabourPool = !!project?.laborAssignBySupervisor;
  const isOperatorPool = !!project?.operatorAssignBySupervisor;
  const isEquipmentPool = !!project?.equipmentAssignBySupervisor;

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-6 min-h-0 pb-16">
      <PageHeader
        title="Site Settings"
        subtitle="Configure operational dispatch rules and assignment modes (Pool Mode vs Admin Pre-Assignment) for site resources."
        breadcrumbs={[{ label: 'Settings' }]}
        actions={
          corporateProjects.length > 1 ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-600 dark:text-zinc-300 font-medium">Select Site:</span>
              <Select
                aria-label="Select site"
                value={selectedProjectId}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  loadProjectConfig(e.target.value);
                }}
              >
                {corporateProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} — {p.projectName || p.description}
                  </option>
                ))}
              </Select>
            </div>
          ) : undefined
        }
      />

      {isLoading ? (
        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-8 text-center space-y-2 max-w-3xl">
          <Loader2 size={20} className="animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
          <p className="text-xs text-slate-500 dark:text-zinc-400 font-medium">Loading site settings...</p>
        </div>
      ) : (
        <div className="space-y-4 max-w-3xl">
          {/* Section Subtitle */}
          <div className="border-b border-slate-200/80 dark:border-obsidian-700 pb-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Site Resource Assignment Modes (Pool vs Pre-Assign)
            </h2>
          </div>

          {/* ── 1. Labour Pool Mode Card ── */}
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${
                  isLabourPool
                    ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                    : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
                }`}
              >
                <HardHat size={18} />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-100">
                    Labour Pool Mode
                  </h3>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      isLabourPool
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                        : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700'
                    }`}
                  >
                    {isLabourPool ? 'Pool Mode Active' : 'Classic Mode'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed max-w-xl">
                  Allow field supervisors to directly search and pull site workers from the central site labour pool into their daily work sheets without requiring daily manual pre-assignment by Site Admin.
                </p>
              </div>
            </div>

            {/* Toggle switch */}
            <div className="flex items-center gap-2.5 self-end sm:self-center flex-shrink-0">
              <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300 hidden sm:inline">
                {isLabourPool ? 'Active' : 'Disabled'}
              </span>
              <button
                type="button"
                disabled={updatingResource !== null}
                onClick={() => handleToggleMode('labour', !isLabourPool)}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden disabled:opacity-50 ${
                  isLabourPool ? 'bg-emerald-500' : 'bg-slate-300 hover:bg-slate-400'
                }`}
                title={isLabourPool ? 'Disable Labour Pool Mode' : 'Enable Labour Pool Mode'}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-obsidian-900 shadow-sm ring-0 transition duration-200 ease-in-out flex items-center justify-center ${
                    isLabourPool ? 'translate-x-5' : 'translate-x-0'
                  }`}
                >
                  {updatingResource === 'labour' && (
                    <Loader2 size={10} className="animate-spin text-emerald-600 dark:text-emerald-400" />
                  )}
                </span>
              </button>
            </div>
          </div>

          {/* ── 2. Operator Pool Mode Card ── */}
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${
                  isOperatorPool
                    ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                    : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
                }`}
              >
                <Cog size={18} />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-100">
                    Operator Pool Mode
                  </h3>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      isOperatorPool
                        ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                        : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700'
                    }`}
                  >
                    {isOperatorPool ? 'Pool Mode Active' : 'Classic Mode'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed max-w-xl">
                  Allow field supervisors to claim plant and vehicle operators directly from the project operator pool. Includes real-time claiming badges and cross-supervisor conflict protection.
                </p>
              </div>
            </div>

            {/* Toggle switch */}
            <div className="flex items-center gap-2.5 self-end sm:self-center flex-shrink-0">
              <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300 hidden sm:inline">
                {isOperatorPool ? 'Active' : 'Disabled'}
              </span>
              <button
                type="button"
                disabled={updatingResource !== null}
                onClick={() => handleToggleMode('operator', !isOperatorPool)}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden disabled:opacity-50 ${
                  isOperatorPool ? 'bg-blue-500' : 'bg-slate-300 hover:bg-slate-400'
                }`}
                title={isOperatorPool ? 'Disable Operator Pool Mode' : 'Enable Operator Pool Mode'}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-obsidian-900 shadow-sm ring-0 transition duration-200 ease-in-out flex items-center justify-center ${
                    isOperatorPool ? 'translate-x-5' : 'translate-x-0'
                  }`}
                >
                  {updatingResource === 'operator' && (
                    <Loader2 size={10} className="animate-spin text-blue-600 dark:text-blue-400" />
                  )}
                </span>
              </button>
            </div>
          </div>

          {/* ── 3. Equipment Pool Mode Card ── */}
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${
                  isEquipmentPool
                    ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400'
                    : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
                }`}
              >
                <Tractor size={18} />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-800 dark:text-zinc-100">
                    Equipment Pool Mode
                  </h3>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      isEquipmentPool
                        ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                        : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700'
                    }`}
                  >
                    {isEquipmentPool ? 'Pool Mode Active' : 'Classic Mode'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed max-w-xl">
                  Allow supervisors to select and log machinery, vehicles, and equipment directly from the site yard without requiring daily manual pre-assignment by Site Admin.
                </p>
              </div>
            </div>

            {/* Toggle switch */}
            <div className="flex items-center gap-2.5 self-end sm:self-center flex-shrink-0">
              <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300 hidden sm:inline">
                {isEquipmentPool ? 'Active' : 'Disabled'}
              </span>
              <button
                type="button"
                disabled={updatingResource !== null}
                onClick={() => handleToggleMode('equipment', !isEquipmentPool)}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden disabled:opacity-50 ${
                  isEquipmentPool ? 'bg-amber-500' : 'bg-slate-300 hover:bg-slate-400'
                }`}
                title={isEquipmentPool ? 'Disable Equipment Pool Mode' : 'Enable Equipment Pool Mode'}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-obsidian-900 shadow-sm ring-0 transition duration-200 ease-in-out flex items-center justify-center ${
                    isEquipmentPool ? 'translate-x-5' : 'translate-x-0'
                  }`}
                >
                  {updatingResource === 'equipment' && (
                    <Loader2 size={10} className="animate-spin text-amber-600 dark:text-amber-400" />
                  )}
                </span>
              </button>
            </div>
          </div>

          {/* ── 4. Site Meal Break Deduction Rules Card ── */}
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200/90 dark:border-obsidian-700 shadow-2xs p-5 md:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-obsidian-700">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center font-bold">
                  <Utensils size={20} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-800 dark:text-zinc-100">
                    Site Meal & Break Deduction Rules
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                    Configure official site lunch and dinner break deduction windows for all workers on site.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveMealSettings}
                disabled={isSavingMeal}
                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm hover:shadow active:scale-98 disabled:opacity-50 cursor-pointer self-start sm:self-auto"
              >
                {isSavingMeal ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Saving Rules...</span>
                  </>
                ) : (
                  <>
                    <Save size={14} />
                    <span>Save Break Rules</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Lunch Break Configuration */}
              <div className="p-4 rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/30 dark:bg-amber-500/10 space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sun size={17} className="text-amber-600 dark:text-amber-400" />
                    <span className="text-sm font-bold text-slate-800 dark:text-zinc-100">Lunch Break</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lunchEnabled}
                      onChange={(e) => setLunchEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-slate-300 dark:bg-obsidian-700 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
                  </label>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                  Automatically deducted when a laborer or operator works across this mid-day window.
                </p>

                <div className="grid grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">Start Time (24H)</label>
                    <TimeInput24
                      value={lunchStart}
                      disabled={!lunchEnabled}
                      onChange={(val) => setLunchStart(val)}
                      className="w-full text-xs font-mono font-bold py-1.5 px-2 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">End Time (24H)</label>
                    <TimeInput24
                      value={lunchEnd}
                      disabled={!lunchEnabled}
                      onChange={(val) => setLunchEnd(val)}
                      className="w-full text-xs font-mono font-bold py-1.5 px-2 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">Duration (Hrs)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0.25"
                      max="3.00"
                      value={lunchDuration}
                      disabled={!lunchEnabled}
                      onChange={(e) => setLunchDuration(e.target.value)}
                      className="w-full text-xs font-mono font-bold py-1.5 px-2 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>

              {/* Dinner Break Configuration */}
              <div className="p-4 rounded-xl border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/30 dark:bg-indigo-500/10 space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Moon size={17} className="text-indigo-600 dark:text-indigo-400" />
                    <span className="text-sm font-bold text-slate-800 dark:text-zinc-100">Dinner / Night Break</span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dinnerEnabled}
                      onChange={(e) => setDinnerEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-slate-300 dark:bg-obsidian-700 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600"></div>
                  </label>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                  Automatically deducted when a worker continues working into the late night across this window.
                </p>

                <div className="grid grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">Start Time (24H)</label>
                    <TimeInput24
                      value={dinnerStart}
                      disabled={!dinnerEnabled}
                      onChange={(val) => setDinnerStart(val)}
                      className="w-full text-xs font-mono font-bold py-1.5 px-2 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">End Time (24H)</label>
                    <TimeInput24
                      value={dinnerEnd}
                      disabled={!dinnerEnabled}
                      onChange={(val) => setDinnerEnd(val)}
                      className="w-full text-xs font-mono font-bold py-1.5 px-2 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">Duration (Hrs)</label>
                    <input
                      type="number"
                      step="0.25"
                      min="0.25"
                      max="3.00"
                      value={dinnerDuration}
                      disabled={!dinnerEnabled}
                      onChange={(e) => setDinnerDuration(e.target.value)}
                      className="w-full text-xs font-mono font-bold py-1.5 px-2 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded-lg text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
