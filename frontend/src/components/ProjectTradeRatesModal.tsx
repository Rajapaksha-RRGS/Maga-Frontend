import { useEffect, useState } from 'react';
import { X, Save, Loader2, DollarSign, AlertCircle, CheckCircle2, Info, Users, Globe } from 'lucide-react';
import api from '../config/api';
import type { ProjectPriceModel } from '../utils/employeeTypes';

interface ProjectTradeRatesModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: { id: string; projectCode: string; projectName: string; currency?: string } | null;
}

const DEFAULT_RATES: ProjectPriceModel = {
  supplySkilledRate: 0,
  supplyUnskilledRate: 0,
  foreignSkilledRate: 0,
  foreignUnskilledRate: 0,
};

export default function ProjectTradeRatesModal({
  isOpen,
  onClose,
  project,
}: ProjectTradeRatesModalProps) {
  const [rates, setRates] = useState<ProjectPriceModel>(DEFAULT_RATES);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    if (!isOpen || !project?.id) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setSavedMsg('');
    api
      .get(`/corporate/projects/${project.id}/trade-rates`)
      .then((res) => {
        if (!cancelled) {
          const r = res.data?.rate;
          setRates({
            supplySkilledRate: Number(r?.supplySkilledRate ?? 0),
            supplyUnskilledRate: Number(r?.supplyUnskilledRate ?? 0),
            foreignSkilledRate: Number(r?.foreignSkilledRate ?? 0),
            foreignUnskilledRate: Number(r?.foreignUnskilledRate ?? 0),
            updatedAt: r?.updatedAt || null,
          });
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err.response?.data?.error || err.message || 'Failed to load project price model');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, project?.id]);

  const handleChange = (field: keyof ProjectPriceModel, raw: string) => {
    const val = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
    setRates((prev) => ({ ...prev, [field]: val }));
    setSavedMsg('');
  };

  const handleSave = async () => {
    if (!project?.id) return;
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      const res = await api.put(`/corporate/projects/${project.id}/trade-rates`, {
        supplySkilledRate: rates.supplySkilledRate,
        supplyUnskilledRate: rates.supplyUnskilledRate,
        foreignSkilledRate: rates.foreignSkilledRate,
        foreignUnskilledRate: rates.foreignUnskilledRate,
      });
      const updatedCount = res.data?.updatedEmployeesCount ?? 0;
      setSavedMsg(
        `Project price model saved successfully.${updatedCount > 0 ? ` Synced ${updatedCount} Supply/Foreign worker rate${updatedCount === 1 ? '' : 's'}.` : ''}`
      );
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || 'Failed to save price model');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || !project) return null;
  const currency = project.currency || 'LKR';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/75 backdrop-blur-xs p-4 sa-modal">
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl border border-violet-100 dark:border-obsidian-700 text-slate-900 dark:text-zinc-50 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-violet-100 dark:border-obsidian-700 flex items-center justify-between gap-4 bg-violet-50/40 dark:bg-obsidian-850 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <DollarSign size={18} className="text-[#C9A84C]" />
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-50">
                Project Price Model — {project.projectCode} ({project.projectName})
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Configure daily rates ({currency}) for Supply &amp; Foreign trade groups
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-6 space-y-4">
          <div className="flex items-start gap-2.5 bg-violet-50/60 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 rounded-xl p-3 text-xs text-slate-700 dark:text-zinc-300">
            <Info size={15} className="text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
            <span>
              <strong>Supply</strong> &amp; <strong>Foreign</strong> trade group workers automatically use these 4 project rates.{' '}
              <strong>Internal</strong> workers retain their corporate/individual daily rate.
            </span>
          </div>

          {error && (
            <div className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3 py-2 rounded-lg">
              <AlertCircle size={14} /> {error}
            </div>
          )}
          {savedMsg && (
            <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 rounded-lg">
              <CheckCircle2 size={14} /> {savedMsg}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-zinc-400">
              <Loader2 size={18} className="animate-spin text-violet-600 dark:text-violet-400" />
              Loading project price model...
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Supply Rates */}
              <div className="border border-amber-200 dark:border-amber-500/30 rounded-xl overflow-hidden bg-white dark:bg-obsidian-850">
                <div className="px-4 py-2.5 bg-amber-50/80 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/30 flex items-center gap-2">
                  <Users size={15} className="text-amber-700 dark:text-amber-400" />
                  <span className="text-xs font-bold text-amber-950 dark:text-amber-200">Supply Labor ({currency})</span>
                </div>
                <div className="p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">Supply Skilled Rate</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={rates.supplySkilledRate}
                      onChange={(e) => handleChange('supplySkilledRate', e.target.value)}
                      className="w-full px-3 py-2 text-right text-sm font-mono font-semibold border border-slate-200 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">Supply Unskilled Rate</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={rates.supplyUnskilledRate}
                      onChange={(e) => handleChange('supplyUnskilledRate', e.target.value)}
                      className="w-full px-3 py-2 text-right text-sm font-mono font-semibold border border-slate-200 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                </div>
              </div>

              {/* Foreign Rates */}
              <div className="border border-indigo-200 dark:border-indigo-500/30 rounded-xl overflow-hidden bg-white dark:bg-obsidian-850">
                <div className="px-4 py-2.5 bg-indigo-50/80 dark:bg-indigo-500/10 border-b border-indigo-200 dark:border-indigo-500/30 flex items-center gap-2">
                  <Globe size={15} className="text-indigo-700 dark:text-indigo-400" />
                  <span className="text-xs font-bold text-indigo-950 dark:text-indigo-200">Foreign Workers ({currency})</span>
                </div>
                <div className="p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">Foreign Skilled Rate</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={rates.foreignSkilledRate}
                      onChange={(e) => handleChange('foreignSkilledRate', e.target.value)}
                      className="w-full px-3 py-2 text-right text-sm font-mono font-semibold border border-slate-200 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">Foreign Unskilled Rate</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={rates.foreignUnskilledRate}
                      onChange={(e) => handleChange('foreignUnskilledRate', e.target.value)}
                      className="w-full px-3 py-2 text-right text-sm font-mono font-semibold border border-slate-200 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-100 dark:border-obsidian-700 bg-slate-50/60 dark:bg-obsidian-850 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-200/60 dark:hover:bg-obsidian-800 rounded-lg cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={handleSave}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-lg cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            <span>{saving ? 'Saving...' : 'Save Rates'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
