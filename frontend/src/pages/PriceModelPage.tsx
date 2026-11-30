import { useEffect, useState } from 'react';
import {
  DollarSign,
  Save,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Info,
  Users,
  Globe,
} from 'lucide-react';
import Breadcrumb from '../components/Breadcrumb';
import InternalTradeRatesSection, { type InternalTradeRateRow } from '../components/InternalTradeRatesSection';
import PriceModelSaveConfirmModal, { type SaveConfirmPayload } from '../components/PriceModelSaveConfirmModal';
import PriceModelSuccessModal from '../components/PriceModelSuccessModal';
import api from '../config/api';
import type { ProjectPriceModel } from '../utils/employeeTypes';

interface ProjectInfo {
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

export default function PriceModelPage() {
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [rates, setRates] = useState<ProjectPriceModel>(DEFAULT_RATES);
  const [internalRates, setInternalRates] = useState<InternalTradeRateRow[]>([]);
  const [loading, setLoading] = useState(true);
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

  const loadRates = async () => {
    setLoading(true);
    setError('');
    setSavedMsg('');
    try {
      const res = await api.get('/employees/trade-rates');
      setProject(res.data?.project || null);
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
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRates();
  }, []);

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
    setError('');
    setSavedMsg('');
    setIsSaveConfirmOpen(true);
  };

  const handleConfirmSave = async ({ applyToTimeEntries, fromDate, toDate }: SaveConfirmPayload) => {
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      const res = await api.put('/employees/trade-rates', {
        supplySkilledRate: rates.supplySkilledRate,
        supplyUnskilledRate: rates.supplyUnskilledRate,
        foreignSkilledRate: rates.foreignSkilledRate,
        foreignUnskilledRate: rates.foreignUnskilledRate,
        internalRates: internalRates.map(({ tradeGroupId, dailyRate }) => ({
          tradeGroupId,
          dailyRate,
        })),
        ...(applyToTimeEntries
          ? { applyToTimeEntries: true, fromDate, toDate }
          : { applyToTimeEntries: false }),
      });
      const updatedCount = res.data?.updatedEmployeesCount ?? 0;
      const teCount = res.data?.updatedTimeEntriesCount ?? 0;
      const parts = ['Price model saved successfully.'];
      if (updatedCount > 0) {
        parts.push(`Synced ${updatedCount} site worker rate${updatedCount === 1 ? '' : 's'}.`);
      }
      if (applyToTimeEntries) {
        parts.push(`Updated ${teCount} time entr${teCount === 1 ? 'y' : 'ies'} (${fromDate} to ${toDate}).`);
      }
      setIsSaveConfirmOpen(false);
      setSavedMsg(parts.join(' '));
      setSuccessPopup({
        isOpen: true,
        updatedEmployeesCount: updatedCount,
        updatedTimeEntriesCount: teCount,
        appliedToTimeEntries: applyToTimeEntries,
        fromDate,
        toDate,
      });
      setTimeout(() => setSavedMsg(''), 6000);
    } catch (err: any) {
      setIsSaveConfirmOpen(false);
      setError(err.response?.data?.error || err.message || 'Failed to save price model');
    } finally {
      setSaving(false);
    }
  };

  const currency = project?.currency || 'LKR';

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 max-w-4xl mx-auto">
      <Breadcrumb items={[{ label: 'Price Model' }]} />

      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2.5">
         
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              Price Model {project ? `— ${project.projectCode}` : ''}
            </h1>
            <p className="text-xs text-slate-500">
              Configure project-level daily rates ({currency}) for Supply &amp; Foreign trade groups
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadRates}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            disabled={saving || loading}
            onClick={() => handleSave()}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer disabled:opacity-50 transition-colors"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>{saving ? 'Saving...' : 'Save Rates'}</span>
          </button>
        </div>
      </div>

      
      {/* Alerts */}
      {error && (
        <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 px-4 py-2.5 rounded-lg">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}
      {savedMsg && (
        <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 px-4 py-2.5 rounded-lg">
          <CheckCircle2 size={15} />
          <span>{savedMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 size={18} className="animate-spin text-blue-600" />
          Loading project price model...
        </div>
      ) : (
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
        projectLabel={project ? `${project.projectCode} — ${project.projectName}` : ''}
        isSaving={saving}
      />

      <PriceModelSuccessModal
        isOpen={successPopup.isOpen}
        onClose={() => setSuccessPopup((prev) => ({ ...prev, isOpen: false }))}
        projectLabel={project ? `${project.projectCode} — ${project.projectName}` : ''}
        updatedEmployeesCount={successPopup.updatedEmployeesCount}
        updatedTimeEntriesCount={successPopup.updatedTimeEntriesCount}
        appliedToTimeEntries={successPopup.appliedToTimeEntries}
        fromDate={successPopup.fromDate}
        toDate={successPopup.toDate}
      />
    </div>
  );
}
