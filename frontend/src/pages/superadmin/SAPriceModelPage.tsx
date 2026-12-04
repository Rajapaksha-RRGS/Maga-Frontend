/**
 * SAPriceModelPage.tsx — Super Admin: Project Price Model & Retroactive Time Entry Rate Sync
 *
 * Allows Super Admin to select any project, configure its 4 Supply & Foreign daily rates,
 * and optionally retroactively update `appliedDailyRate` on existing time entries
 * (including submitted & approved entries) within a chosen From/To date range.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Save,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Users,
  Globe,
  Building2,
  Search,
  ChevronDown,
  Check,
} from 'lucide-react';
import api from '../../config/api';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import InternalTradeRatesSection, { type InternalTradeRateRow } from '../../components/InternalTradeRatesSection';
import PriceModelSaveConfirmModal, { type SaveConfirmPayload } from '../../components/PriceModelSaveConfirmModal';
import PriceModelSuccessModal from '../../components/PriceModelSuccessModal';
import type { ProjectPriceModel } from '../../utils/employeeTypes';

interface ProjectOption {
  id: string;
  projectCode: string;
  projectName: string;
  currency?: string;
}

const DEFAULT_RATES: ProjectPriceModel = {
  supplySkilledRate: 0,
  supplyUnskilledRate: 0,
  foreignSkilledRate: 0,
  foreignUnskilledRate: 0,
};

export default function SAPriceModelPage() {
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [selectedProject, setSelectedProject] = useState<ProjectOption | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);

  const [rates, setRates] = useState<ProjectPriceModel>(DEFAULT_RATES);
  const [internalRates, setInternalRates] = useState<InternalTradeRateRow[]>([]);
  const [loadingRates, setLoadingRates] = useState(false);
  const [activeTab, setActiveTab] = useState<'Supply Price Rate' | 'Internal Trade rate'>('Supply Price Rate');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [isSaveConfirmOpen, setIsSaveConfirmOpen] = useState(false);
  const [successPopup, setSuccessPopup] = useState<{
    isOpen: boolean;
    updatedEmployeesCount: number;
    updatedTimeEntriesCount: number;
    appliedToTimeEntries: boolean;
    fromDate: string;
    toDate: string;
  }>({
    isOpen: false,
    updatedEmployeesCount: 0,
    updatedTimeEntriesCount: 0,
    appliedToTimeEntries: false,
    fromDate: '',
    toDate: '',
  });

  // Searchable project dropdown state
  const [projectDropdownOpen, setProjectDropdownOpen] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const projectDropdownRef = useRef<HTMLDivElement>(null);
  const projectSearchInputRef = useRef<HTMLInputElement>(null);

  const activeProjectOption = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || selectedProject,
    [projects, selectedProjectId, selectedProject]
  );

  const filteredProjects = useMemo(() => {
    const q = projectSearch.toLowerCase().trim();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.projectCode.toLowerCase().includes(q) ||
        p.projectName.toLowerCase().includes(q) ||
        (p.currency && p.currency.toLowerCase().includes(q))
    );
  }, [projects, projectSearch]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (projectDropdownRef.current && !projectDropdownRef.current.contains(event.target as Node)) {
        setProjectDropdownOpen(false);
      }
    }
    if (projectDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
      projectSearchInputRef.current?.focus();
    } else {
      setProjectSearch('');
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [projectDropdownOpen]);

  useEffect(() => {
    let cancelled = false;
    async function loadProjects() {
      setLoadingProjects(true);
      try {
        const res = await api.get('/corporate/projects');
        const list: ProjectOption[] = res.data?.items ?? [];
        if (!cancelled) {
          setProjects(list);
         
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err.response?.data?.error || err.message || 'Failed to load projects');
        }
      } finally {
        if (!cancelled) setLoadingProjects(false);
      }
    }
    loadProjects();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadRates = async (projectId: string) => {
    if (!projectId) return;
    setLoadingRates(true);
    setError('');
    setSavedMsg('');
    try {
      const res = await api.get(`/corporate/projects/${projectId}/trade-rates`);
      setSelectedProject(res.data?.project || null);
      const r = res.data?.rate;
      setRates({
        supplySkilledRate: Number(r?.supplySkilledRate ?? 0),
        supplyUnskilledRate: Number(r?.supplyUnskilledRate ?? 0),
        foreignSkilledRate: Number(r?.foreignSkilledRate ?? 0),
        foreignUnskilledRate: Number(r?.foreignUnskilledRate ?? 0),
        updatedAt: r?.updatedAt || null,
      });
      setInternalRates(Array.isArray(res.data?.internalRates) ? res.data.internalRates : []);
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || 'Failed to load project price model');
    } finally {
      setLoadingRates(false);
    }
  };

  useEffect(() => {
    if (selectedProjectId) {
      loadRates(selectedProjectId);
    }
  }, [selectedProjectId]);

  const handleChange = (field: keyof ProjectPriceModel, raw: string) => {
    const val = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
    setRates((prev) => ({ ...prev, [field]: val }));
    setSavedMsg('');
  };

  const handleInternalRateChange = (tradeGroupId: string, nextRate: number) => {
    setInternalRates((prev) =>
      prev.map((item) =>
        item.tradeGroupId === tradeGroupId ? { ...item, dailyRate: nextRate } : item
      )
    );
    setSavedMsg('');
  };

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedProjectId) return;
    setError('');
    setSavedMsg('');
    setIsSaveConfirmOpen(true);
  };

  const saveSupplyPriceRate = async ({ applyToTimeEntries, fromDate, toDate }: SaveConfirmPayload) => {
    const res = await api.put(`/corporate/projects/${selectedProjectId}/supply-trade-rates`, {
      supplySkilledRate: rates.supplySkilledRate,
      supplyUnskilledRate: rates.supplyUnskilledRate,
      foreignSkilledRate: rates.foreignSkilledRate,
      foreignUnskilledRate: rates.foreignUnskilledRate,
      ...(applyToTimeEntries
        ? { applyToTimeEntries: true, fromDate, toDate }
        : { applyToTimeEntries: false }),
    });
    return res.data;
  };

  const saveInternalTradeRate = async ({ applyToTimeEntries, fromDate, toDate }: SaveConfirmPayload) => {
    const res = await api.put(`/corporate/projects/${selectedProjectId}/internal-trade-rates`, {
      internalRates: internalRates.map(({ tradeGroupId, dailyRate }) => ({
        tradeGroupId,
        dailyRate,
      })),
      ...(applyToTimeEntries
        ? { applyToTimeEntries: true, fromDate, toDate }
        : { applyToTimeEntries: false }),
    });
    return res.data;
  };

  const handleConfirmSave = async (payload: SaveConfirmPayload) => {
    if (!selectedProjectId) return;
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      const data =
        activeTab === 'Supply Price Rate'
          ? await saveSupplyPriceRate(payload)
          : await saveInternalTradeRate(payload);
      const empCount = data?.updatedEmployeesCount ?? 0;
      const teCount = data?.updatedTimeEntriesCount ?? 0;
      const parts = [`${activeTab} saved successfully.`];
      if (empCount > 0) {
        parts.push(`Synced ${empCount} worker${empCount === 1 ? '' : 's'}.`);
      }
      if (payload.applyToTimeEntries) {
        parts.push(`Updated ${teCount} time entr${teCount === 1 ? 'y' : 'ies'} (${payload.fromDate} to ${payload.toDate}).`);
      }
      setIsSaveConfirmOpen(false);
      setSavedMsg(parts.join(' '));
      setSuccessPopup({
        isOpen: true,
        updatedEmployeesCount: empCount,
        updatedTimeEntriesCount: teCount,
        appliedToTimeEntries: payload.applyToTimeEntries,
        fromDate: payload.fromDate,
        toDate: payload.toDate,
      });
      setTimeout(() => setSavedMsg(''), 6000);
    } catch (err: any) {
      setIsSaveConfirmOpen(false);
      setError(err.response?.data?.error || err.message || 'Failed to save price model');
    } finally {
      setSaving(false);
    }
  };

  const currency = selectedProject?.currency || 'LKR';

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 max-w-4xl mx-auto">
      <PageHeader
        title={`Project Price Model${selectedProject ? ` — ${selectedProject.projectCode}` : ''}`}
        subtitle={`Configure daily rates (${currency}) for Supply & Foreign trade groups and optionally update past time entries`}
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Price Model' }]}
        actions={
          <>
            <Button
              variant="royal-outline"
              icon={<RefreshCw size={14} className={loadingRates ? 'animate-spin' : ''} />}
              disabled={loadingRates || !selectedProjectId}
              onClick={() => selectedProjectId && loadRates(selectedProjectId)}
            >
              Refresh
            </Button>
            <Button
              variant="royal"
              icon={<Save size={14} />}
              disabled={loadingRates || !selectedProjectId}
              isLoading={saving}
              loadingText="Saving..."
              onClick={() => handleSave()}
            >
              Save Rates
            </Button>
          </>
        }
      />

      {/* Project Selector */}
      <div className="bg-white border border-violet-100 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 shrink-0">
          <Building2 size={15} className="text-[rgb(201,168,76)]" />
          <span>Select Project:</span>
        </div>
        {loadingProjects ? (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 size={14} className="animate-spin" />
            <span>Loading projects...</span>
          </div>
        ) : (
          <div ref={projectDropdownRef} className="relative flex-1">
            <button
              type="button"
              disabled={projects.length === 0}
              onClick={() => setProjectDropdownOpen((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-sm border border-slate-300 rounded-lg bg-white px-3.5 min-h-[44px] text-slate-800 hover:border-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-600 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="truncate text-left">
                {activeProjectOption
                  ? `${activeProjectOption.projectCode} — ${activeProjectOption.projectName} (${activeProjectOption.currency || 'LKR'})`
                  : 'Select Traget projects '}
              </span>
              <ChevronDown
                size={15}
                className={`text-slate-400 shrink-0 transition-transform ${projectDropdownOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {projectDropdownOpen && (
              <div className="absolute z-30 mt-1.5 w-full bg-white border border-violet-200 rounded-xl shadow-lg overflow-hidden">
                <div className="p-2 border-b border-violet-100 bg-violet-50/40">
                  <div className="relative">
                    <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      ref={projectSearchInputRef}
                      type="text"
                      value={projectSearch}
                      onChange={(e) => setProjectSearch(e.target.value)}
                      placeholder="Search by project code, name, or currency..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs border border-violet-200 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-400/50"
                    />
                  </div>
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-violet-50">
                  {filteredProjects.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-slate-400">
                      No matching projects found.
                    </div>
                  ) : (
                    filteredProjects.map((p) => {
                      const isSelected = p.id === selectedProjectId;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelectedProjectId(p.id);
                            setProjectDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-violet-50 text-violet-900 font-semibold'
                              : 'text-slate-700 hover:bg-violet-50/50'
                          }`}
                        >
                          <span className="truncate">
                            <span className="font-mono text-violet-700 font-semibold">{p.projectCode}</span>
                            {' — '}
                            {p.projectName}{' '}
                            <span className="text-slate-400">({p.currency || 'LKR'})</span>
                          </span>
                          {isSelected && <Check size={14} className="text-violet-700 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Alerts */}
      {error && (
        <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 px-4 py-2.5 rounded-lg">
          <AlertCircle size={15} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {savedMsg && (
        <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-4 py-2.5 rounded-lg">
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      <div
        role="tablist"
        aria-label="Price model sections"
        className="inline-flex p-1 bg-slate-100 border border-slate-200 rounded-xl gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'Supply Price Rate'}
          onClick={() => setActiveTab('Supply Price Rate')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === 'Supply Price Rate'
              ? 'bg-white text-slate-900 shadow-2xs border border-slate-200/80'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <Users size={14} className={activeTab === 'Supply Price Rate' ? 'text-amber-600' : 'text-slate-400'} />
          <span>Supply Price Rate</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'Internal Trade rate'}
          onClick={() => setActiveTab('Internal Trade rate')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === 'Internal Trade rate'
              ? 'bg-white text-slate-900 shadow-2xs border border-slate-200/80'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
          }`}
        >
          <Globe size={14} className={activeTab === 'Internal Trade rate' ? 'text-violet-600' : 'text-slate-400'} />
          <span>Internal Trade rate</span>
        </button>
      </div>

      {loadingRates ? (
        <div className="bg-white border border-violet-100 rounded-2xl py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 size={18} className="animate-spin text-violet-600" />
          Loading project price model...
        </div>
      ) : activeTab === 'Supply Price Rate' ? (
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Supply Labor Card */}
            <div className="bg-white border border-amber-200 rounded-2xl overflow-hidden shadow-2xs">
              <div className="px-5 py-3.5 bg-amber-50/80 border-b border-amber-200 flex items-center gap-2">
                <Users size={16} className="text-amber-700" />
                <div>
                  <h2 className="text-sm font-bold text-amber-950">Supply Labor Rates</h2>
                  <p className="text-[11px] text-amber-800/80">
                    Applies to all Supply trade groups (e.g. SMS, SBB, SUH, SUS)
                  </p>
                </div>
              </div>
              <div className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Supply — Skilled Daily Rate ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rates.supplySkilledRate}
                    onChange={(e) => handleChange('supplySkilledRate', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Supply — Unskilled Daily Rate ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rates.supplyUnskilledRate}
                    onChange={(e) => handleChange('supplyUnskilledRate', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Foreign Labor Card */}
            <div className="bg-white border border-indigo-200 rounded-2xl overflow-hidden shadow-2xs">
              <div className="px-5 py-3.5 bg-indigo-50/80 border-b border-indigo-200 flex items-center gap-2">
                <Globe size={16} className="text-indigo-700" />
                <div>
                  <h2 className="text-sm font-bold text-indigo-950">Foreign Worker Rates</h2>
                  <p className="text-[11px] text-indigo-800/80">
                    Applies to all Foreign trade groups (e.g. TCO, Foreign Trades)
                  </p>
                </div>
              </div>
              <div className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Foreign — Skilled Daily Rate ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rates.foreignSkilledRate}
                    onChange={(e) => handleChange('foreignSkilledRate', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Foreign — Unskilled Daily Rate ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rates.foreignUnskilledRate}
                    onChange={(e) => handleChange('foreignUnskilledRate', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
            </div>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          <InternalTradeRatesSection
            items={internalRates}
            currency={currency}
            onChangeRate={handleInternalRateChange}
          />
        </form>
      )}

      <PriceModelSaveConfirmModal
        isOpen={isSaveConfirmOpen}
        onClose={() => setIsSaveConfirmOpen(false)}
        onConfirm={handleConfirmSave}
        projectLabel={selectedProject ? `${selectedProject.projectCode} — ${selectedProject.projectName}` : ''}
        isSaving={saving}
      />

      <PriceModelSuccessModal
        isOpen={successPopup.isOpen}
        onClose={() => setSuccessPopup((prev) => ({ ...prev, isOpen: false }))}
        projectLabel={selectedProject ? `${selectedProject.projectCode} — ${selectedProject.projectName}` : ''}
        updatedEmployeesCount={successPopup.updatedEmployeesCount}
        updatedTimeEntriesCount={successPopup.updatedTimeEntriesCount}
        appliedToTimeEntries={successPopup.appliedToTimeEntries}
        fromDate={successPopup.fromDate}
        toDate={successPopup.toDate}
      />
    </div>
  );
}
