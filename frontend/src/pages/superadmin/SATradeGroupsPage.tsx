/**
 * SATradeGroupsPage.tsx — Super Admin: Master Trade Group Configuration
 *
 * Manage corporate trade categories (MF_G_TRADE_GROUP).
 * Trade groups define each worker's trade designation, employment classification
 * (Internal / Supply / Foreign), and skill level (Skilled / Unskilled).
 * Project Price Models use this classification automatically to resolve Supply & Foreign rates.
 */
import { useState, useEffect } from 'react';
import {
  Plus,
  HardHat,
  Pencil,
  Trash2,
  Search,
  CheckCircle2,
  XCircle,
  UploadCloud,
} from 'lucide-react';
import api from '../../config/api';
import SACsvImportModal from '../../components/SACsvImportModal';
import {
  TRADE_GROUP_TYPE_OPTIONS,
  SKILL_LEVEL_OPTIONS,
  type EmployeeTypeValue,
  type SkillLevelValue,
  normalizeEmployeeTypeClient,
  normalizeSkillLevelClient,
  formatEmployeeTypeLabel,
} from '../../utils/employeeTypes';

const TG_SAMPLE_HEADERS = ['code', 'name', 'employeeType', 'skillLevel'];
const TG_SAMPLE_DATA = [
  { code: 'MMS', name: 'Mason', employeeType: 'INTERNAL', skillLevel: 'SKILLED' },
  { code: 'MUS', name: 'Un Skilled Worker', employeeType: 'INTERNAL', skillLevel: 'UNSKILLED' },
  { code: 'SMS', name: 'Supply - Mason', employeeType: 'SUPPLY', skillLevel: 'SKILLED' },
  { code: 'SUS', name: 'Supply - Un Skilled Worker', employeeType: 'SUPPLY', skillLevel: 'UNSKILLED' },
  { code: 'TCO', name: 'Tower Crane Operator', employeeType: 'FOREIGN', skillLevel: 'SKILLED' },
];
const TG_REQUIRED_FIELDS = ['code', 'name'];

interface TradeGroup {
  id: string;
  code: string;
  name: string;
  employeeType: EmployeeTypeValue | string;
  skillLevel: SkillLevelValue | string;
  status: string;
  createdAt: string;
}

export function formatRateWithCurrency(rate: number, currency: string = 'LKR'): string {
  const num = Number(rate || 0);
  switch (currency?.toUpperCase()) {
    case 'USD':
      return `$ ${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'INR':
      return `₹ ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'LKR':
    default:
      return `LKR ${num.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}

function SkeletonRow() {
  return (
    <tr className="animate-pulse">
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 rounded w-20" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 rounded w-32" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 rounded w-20" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 rounded w-20" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 rounded w-16" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 rounded w-8" /></td>
    </tr>
  );
}

export default function SATradeGroupsPage() {
  const [tradeGroups, setTradeGroups] = useState<TradeGroup[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [skillFilter, setSkillFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function fetch() {
      setIsLoading(true);
      try {
        const res = await api.get('/corporate/trade-groups');
        if (!cancelled) setTradeGroups(res.data?.items ?? res.data ?? []);
      } catch {
        if (!cancelled) setError('Failed to load trade groups.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    fetch();
    return () => { cancelled = true; };
  }, []);

  const filtered = tradeGroups.filter((tg) => {
    const q = search.toLowerCase();
    const matchSearch =
      tg.name.toLowerCase().includes(q) || tg.code.toLowerCase().includes(q);
    const normType = normalizeEmployeeTypeClient(tg.employeeType);
    const normSkill = normalizeSkillLevelClient(tg.skillLevel);
    const matchType = typeFilter === 'all' || normType === typeFilter;
    const matchSkill = skillFilter === 'all' || normSkill === skillFilter;
    return matchSearch && matchType && matchSkill;
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTradeGroup, setEditingTradeGroup] = useState<TradeGroup | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formEmployeeType, setFormEmployeeType] = useState<EmployeeTypeValue>('INTERNAL');
  const [formSkillLevel, setFormSkillLevel] = useState<SkillLevelValue>('SKILLED');
  const [formError, setFormError] = useState('');

  const openEditModal = (tg: TradeGroup) => {
    setEditingTradeGroup(tg);
    setFormCode(tg.code);
    setFormName(tg.name);
    setFormEmployeeType(normalizeEmployeeTypeClient(tg.employeeType));
    setFormSkillLevel(normalizeSkillLevelClient(tg.skillLevel));
    setFormError('');
    setIsModalOpen(true);
  };

  const handleSaveTradeGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingTradeGroup) {
      if (!formName.trim()) {
        setFormError('Trade Name is required');
        return;
      }
      setIsSubmitting(true);
      setFormError('');
      try {
        const res = await api.put(`/corporate/trade-groups/${editingTradeGroup.id}`, {
          name: formName.trim(),
        });
        if (res.data?.tradeGroup) {
          setTradeGroups((prev) =>
            prev.map((item) =>
              item.id === editingTradeGroup.id ? { ...item, ...res.data.tradeGroup } : item
            )
          );
          setIsModalOpen(false);
          setEditingTradeGroup(null);
        }
      } catch (err: any) {
        setFormError(err.response?.data?.error || err.message || 'Failed to update trade group');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (!formCode.trim() || !formName.trim()) {
      setFormError('Code and Name are required');
      return;
    }
    setIsSubmitting(true);
    setFormError('');
    try {
      const res = await api.post('/corporate/trade-groups', {
        code: formCode.trim().toUpperCase(),
        name: formName.trim(),
        employeeType: formEmployeeType,
        skillLevel: formSkillLevel,
      });
      if (res.data?.tradeGroup) {
        setTradeGroups((prev) => [res.data.tradeGroup, ...prev]);
        setIsModalOpen(false);
        setFormCode('');
        setFormName('');
      }
    } catch (err: any) {
      setFormError(err.response?.data?.error || err.message || 'Failed to save trade group');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTradeGroup = async (tg: TradeGroup) => {
    if (!window.confirm(`Are you sure you want to delete Trade Group ${tg.code} (${tg.name})? This cannot be undone.`)) {
      return;
    }
    setError(null);
    try {
      await api.delete(`/corporate/trade-groups/${tg.id}`);
      setTradeGroups((prev) => prev.filter((item) => item.id !== tg.id));
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || 'Failed to delete trade group');
    }
  };

  const getTypeBadgeClass = (empType: string) => {
    const norm = normalizeEmployeeTypeClient(empType);
    if (norm === 'SUPPLY') {
      return 'text-amber-800 bg-amber-50 border-amber-200';
    }
    if (norm === 'FOREIGN') {
      return 'text-indigo-800 bg-indigo-50 border-indigo-200';
    }
    return 'text-blue-700 bg-blue-50 border-blue-200';
  };

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <HardHat size={20} className="text-[#C9A84C]" />
            <h1 className="text-base font-semibold text-slate-800">Trade Groups</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Master trade categories defining Origin (Internal / Supply / Foreign) and Skill Level (rates for Supply &amp; Foreign are set in each Project&apos;s Price Model)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            id="sa-tg-import-csv-btn"
            type="button"
            onClick={() => setIsCsvModalOpen(true)}
            className="flex items-center gap-1.5 bg-white border border-violet-200 hover:border-violet-300 hover:bg-violet-50 text-violet-800 text-xs font-semibold px-3.5 py-2.5 rounded-lg transition-colors shadow-2xs cursor-pointer"
          >
            <UploadCloud size={14} className="text-[#C9A84C]" />
            <span>Import CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingTradeGroup(null);
              setFormCode('');
              setFormName('');
              setFormEmployeeType('INTERNAL');
              setFormSkillLevel('SKILLED');
              setFormError('');
              setIsModalOpen(true);
            }}
            className="flex items-center gap-1.5 bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] text-white text-xs font-semibold px-3.5 py-2.5 rounded-lg hover:opacity-90 transition-opacity shadow-sm cursor-pointer"
          >
            <Plus size={14} />
            <span>Add trade group</span>
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
          <XCircle size={16} />
          {error}
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            placeholder="Search trade code or designation…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-2 text-sm border border-violet-200 rounded-lg bg-white text-slate-900 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400/50 placeholder:text-slate-400"
          />
        </div>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="text-sm border border-violet-200 rounded-lg bg-white px-3 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-400/50"
        >
          <option value="all">All Trade Types</option>
          {TRADE_GROUP_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          value={skillFilter}
          onChange={(e) => setSkillFilter(e.target.value)}
          className="text-sm border border-violet-200 rounded-lg bg-white px-3 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-400/50"
        >
          <option value="all">All Skill Levels</option>
          {SKILL_LEVEL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-violet-100 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[380px]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-violet-50/95 backdrop-blur-xs z-10">
              <tr className="border-b border-violet-100 bg-violet-50/90">
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Code</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Trade Designation</th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-slate-500 uppercase tracking-wide">Trade Type</th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-slate-500 uppercase tracking-wide">Skill Level</th>
                
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-50">
              {isLoading
                ? [...Array(6)].map((_, i) => <SkeletonRow key={i} />)
                : filtered.length === 0
                ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-400">
                      No trade groups found.
                    </td>
                  </tr>
                )
                : filtered.map((tg) => {
                    const isUnskilled = normalizeSkillLevelClient(tg.skillLevel) === 'UNSKILLED';
                    return (
                      <tr key={tg.id} className="hover:bg-violet-50/30 transition-colors">
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs bg-violet-50 text-violet-700 border border-violet-200 px-2 py-0.5 rounded font-semibold">
                            {tg.code}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800">{tg.name}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${getTypeBadgeClass(tg.employeeType)}`}>
                            {formatEmployeeTypeLabel(tg.employeeType)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                              isUnskilled
                                ? 'text-slate-600 bg-slate-100 border-slate-200'
                                : 'text-emerald-700 bg-emerald-50 border-emerald-200'
                            }`}
                          >
                            {isUnskilled ? 'Unskilled' : 'Skilled'}
                          </span>
                        </td>
                        
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(tg)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-violet-700 hover:bg-violet-50 transition-colors cursor-pointer"
                              title="Edit Trade Group Name"
                              aria-label={`Edit ${tg.name}`}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTradeGroup(tg)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                              title="Delete Trade Group"
                              aria-label={`Delete ${tg.name}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
              }
            </tbody>
          </table>
        </div>
        {!isLoading && filtered.length > 0 && (
          <div className="px-4 py-2.5 border-t border-violet-50 bg-violet-50/30 shrink-0">
            <p className="text-xs text-slate-400">{filtered.length} trade group{filtered.length !== 1 ? 's' : ''}</p>
          </div>
        )}
      </div>

      {/* Add / Edit Trade Group Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200 sa-modal"
          style={{ colorScheme: 'light' }}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-violet-100 text-slate-900"
            style={{ colorScheme: 'light' }}
          >
            <h2 className="text-base font-bold text-slate-900 mb-1">
              {editingTradeGroup ? 'Edit Trade Group' : 'Add Global Trade Group'}
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              {editingTradeGroup
                ? 'Only the trade name / designation can be updated.'
                : 'Define a master trade designation. Supply & Foreign trade groups automatically pull rates from each project’s Price Model.'}
            </p>

            {formError && (
              <div className="mb-4 text-xs text-red-600 bg-red-50 p-2.5 rounded-lg border border-red-200">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveTradeGroup} className="space-y-3.5 bg-white text-slate-900">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Trade Code *</label>
                <input
                  type="text"
                  placeholder="e.g. MMS, SMS, SUS, TCO"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                  disabled={Boolean(editingTradeGroup)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Trade Name / Designation *</label>
                <input
                  type="text"
                  placeholder="e.g. Mason, Supply - Mason, Tower Crane Operator"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Trade Type *</label>
                  <select
                    value={formEmployeeType}
                    onChange={(e) => setFormEmployeeType(e.target.value as EmployeeTypeValue)}
                    disabled={Boolean(editingTradeGroup)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    {TRADE_GROUP_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Skill Level *</label>
                  <select
                    value={formSkillLevel}
                    onChange={(e) => setFormSkillLevel(e.target.value as SkillLevelValue)}
                    disabled={Boolean(editingTradeGroup)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    {SKILL_LEVEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsModalOpen(false);
                    setEditingTradeGroup(null);
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving…' : editingTradeGroup ? 'Save Changes' : 'Create Trade Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Universal CSV Import Modal */}
      <SACsvImportModal
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        title="Import Corporate Trade Groups via CSV"
        entityName="Trade Group"
        endpoint="/corporate/trade-groups/bulk-import"
        sampleHeaders={TG_SAMPLE_HEADERS}
        sampleData={TG_SAMPLE_DATA}
        requiredFields={TG_REQUIRED_FIELDS}
        columnLabels={{
          code: 'Trade Group Code',
          name: 'Trade Name / Designation',
          employeeType: 'Trade Type (INTERNAL / SUPPLY / FOREIGN)',
          skillLevel: 'Skill Level (SKILLED / UNSKILLED)',
        }}
        onSuccess={() => {
          api.get('/corporate/trade-groups').then((res) => {
            setTradeGroups(res.data?.items ?? res.data ?? []);
          });
        }}
      />
    </div>
  );
}
