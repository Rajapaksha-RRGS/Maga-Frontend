import { useEffect, useState } from 'react';
import {
  Save,
  Loader2,
  RefreshCw,
  Users,
  Globe,
} from 'lucide-react';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import InternalTradeRatesSection, { type InternalTradeRateRow } from '../components/InternalTradeRatesSection';
import PriceModelSaveConfirmModal, { type SaveConfirmPayload } from '../components/PriceModelSaveConfirmModal';
import PriceModelSuccessModal from '../components/PriceModelSuccessModal';
import api from '../config/api';
import { toast } from '../context/ToastContext';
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
  const [activeTab, setActiveTab] = useState<'Supply Price Rate' | 'Internal Trade rate'>('Supply Price Rate');
  const [saving, setSaving] = useState(false);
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
      toast.error(err.response?.data?.error || err.message || 'Failed to load project price model');
    } finally {
      setLoading(false);
    }
  };
//  gatapi eka connect karala rate eka save karana tikahthe 
  const saveSupplyPriseRate = async ({
    fromDate,
    applyToTimeEntries,
    toDate,
  }: SaveConfirmPayload) =>{
    const res = await api.put('/employees/supply-trade-rates',{
      supplySkilledRate: rates.supplySkilledRate,
      supplyUnskilledRate: rates.supplyUnskilledRate,
      foreignSkilledRate: rates.foreignSkilledRate,
      foreignUnskilledRate: rates.foreignUnskilledRate,
      ...(applyToTimeEntries
        ? {applyToTimeEntries :true  ,fromDate ,toDate} 
        : {applyToTimeEntries : false}
      ),
    });
    return res.data;
  }

  const saveInternalTradeRate = async ({applyToTimeEntries, fromDate,toDate} : SaveConfirmPayload) => {
    const res = await api.put('/employees/internal-trade-rates',{
      internalRates : internalRates.map(({tradeGroupId,dailyRate})=>({
        tradeGroupId,
        dailyRate,    
      })),
      ...(applyToTimeEntries 
        ? {applyToTimeEntries:true , fromDate , toDate}
        : {applyToTimeEntries : false}
      )
    })
     return res.data ;
  }

  const handaleComformsave = async (payload : SaveConfirmPayload) =>{
    setSaving(true);

    try{
      const data = activeTab === 'Supply Price Rate' 
      ? await saveSupplyPriseRate(payload) 
      : await saveInternalTradeRate(payload);

      const updatedCount = data?.updatedEmployeesCount ?? 0;
      const teCount = data?.updatedTimeEntriesCount ?? 0;
      const parts = [`${activeTab} saved successfully.`];

      if (updatedCount > 0)
        parts.push(`Synced ${updatedCount} site worker rate${updatedCount === 1 ? '' : 's'}.`);
      if(payload.applyToTimeEntries){
        parts.push(`Updated ${teCount} time entr${teCount === 1 ? '' : 'ies'} (${payload.fromDate} to ${payload.toDate}).`);
      }

      setIsSaveConfirmOpen(false);
      toast.success(parts.join(' '), { title: 'Price Model Saved' });
      setSuccessPopup({
        isOpen: true,
        updatedEmployeesCount: updatedCount,
        updatedTimeEntriesCount: teCount,
        appliedToTimeEntries: payload.applyToTimeEntries,
        fromDate: payload.fromDate,
        toDate: payload.toDate,
      });

    }catch(err:any){
      setIsSaveConfirmOpen(false);
      toast.error(err.response?.data?.error || err.message || 'Failed to save price model');
    }finally {
      setSaving(false);
    }
    

  }

  useEffect(() => {
    loadRates();
  }, []);

  const handleChange = (field: keyof ProjectPriceModel, raw: string) => {
    const val = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
    setRates((prev) => ({ ...prev, [field]: val }));
  };

  const handleInternalRateChange = (tradeGroupId: string, nextRate: number) => {
    setInternalRates((prev) =>
      prev.map((item) =>
        item.tradeGroupId === tradeGroupId ? { ...item, dailyRate: nextRate } : item
      )
    );
  };

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSaveConfirmOpen(true);
  };

  const currency = project?.currency || 'LKR';

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 max-w-4xl mx-auto">
      <PageHeader
        title={`Price Model${project ? ` — ${project.projectCode}` : ''}`}
        subtitle={`Configure project-level daily rates (${currency}) for Supply & Foreign trade groups`}
        breadcrumbs={[{ label: 'Price Model' }]}
        actions={
          <>
            <Button
              variant="outline"
              icon={<RefreshCw size={14} className={loading ? 'animate-spin' : ''} />}
              disabled={loading}
              onClick={loadRates}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              icon={<Save size={14} />}
              disabled={saving || loading}
              isLoading={saving}
              loadingText="Saving..."
              onClick={() => handleSave()}
            
            >
              Save Rates
            </Button>
          </>
        }
      />
      <div
        role="tablist"
        aria-label="Price model sections"
        className="inline-flex p-1 bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 rounded-xl gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'Supply Price Rate'}
          onClick={() => setActiveTab('Supply Price Rate')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === 'Supply Price Rate'
              ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-200/80 dark:border-obsidian-700'
              : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-white/50 dark:hover:bg-obsidian-800/50'
          }`}
        >
          <Users size={14} className={activeTab === 'Supply Price Rate' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-zinc-400'} />
          <span>Supply Price Rate</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'Internal Trade rate'}
          onClick={() => setActiveTab('Internal Trade rate')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
            activeTab === 'Internal Trade rate'
              ? 'bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 shadow-2xs border border-slate-200/80 dark:border-obsidian-700'
              : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-white/50 dark:hover:bg-obsidian-800/50'
          }`}
        >
          <Globe size={14} className={activeTab === 'Internal Trade rate' ? 'text-violet-600 dark:text-violet-400' : 'text-slate-400 dark:text-zinc-400'} />
          <span>Internal Trade rate</span>
        </button>
      </div>

      
      {loading ? (
        <div className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl py-16 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-zinc-400">
          <Loader2 size={18} className="animate-spin text-blue-600 dark:text-blue-400" />
          Loading project price model...
        </div>
      ) : activeTab === 'Supply Price Rate' ?  (
        <form onSubmit={handleSave} className="space-y-5">

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Supply Labor Card */}
          <div className="bg-white dark:bg-obsidian-900 border border-amber-200 dark:border-amber-500/30 rounded-2xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3.5 bg-amber-50/80 dark:bg-amber-500/15 border-b border-amber-200 dark:border-amber-500/30 flex items-center gap-2">
              <Users size={16} className="text-amber-700 dark:text-amber-400" />
              <div>
                <h2 className="text-sm font-bold text-amber-950 dark:text-amber-200">Supply Labor Rates</h2>
                <p className="text-[11px] text-amber-800/80 dark:text-amber-300">
                  Applies to all Supply trade groups (e.g. SMS, SBB, SUH, SUS)
                </p>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-200 mb-1.5">
                  Supply — Skilled Daily Rate ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={rates.supplySkilledRate}
                  onChange={(e) => handleChange('supplySkilledRate', e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-200 mb-1.5">
                  Supply — Unskilled Daily Rate ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={rates.supplyUnskilledRate}
                  onChange={(e) => handleChange('supplyUnskilledRate', e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Foreign Labor Card */}
          <div className="bg-white dark:bg-obsidian-900 border border-indigo-200 dark:border-indigo-500/30 rounded-2xl overflow-hidden shadow-2xs">
            <div className="px-5 py-3.5 bg-indigo-50/80 dark:bg-indigo-500/10 border-b border-indigo-200 dark:border-indigo-500/30 flex items-center gap-2">
              <Globe size={16} className="text-indigo-700 dark:text-indigo-400" />
              <div>
                <h2 className="text-sm font-bold text-indigo-950 dark:text-indigo-300">Foreign Worker Rates</h2>
                <p className="text-[11px] text-indigo-800/80 dark:text-indigo-300">
                  Applies to all Foreign trade groups (e.g. TCO, Foreign Trades)
                </p>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-200 mb-1.5">
                  Foreign — Skilled Daily Rate ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={rates.foreignSkilledRate}
                  onChange={(e) => handleChange('foreignSkilledRate', e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-200 mb-1.5">
                  Foreign — Unskilled Daily Rate ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={rates.foreignUnskilledRate}
                  onChange={(e) => handleChange('foreignUnskilledRate', e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-right border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>
          </div>

          
        </form>
        ):(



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
        onConfirm={handaleComformsave}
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
