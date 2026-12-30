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
  XCircle,
  UploadCloud,
} from 'lucide-react';
import api from '../../config/api';
import { toast } from '../../context/ToastContext';
import SACsvImportModal from '../../components/SACsvImportModal';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import Input from '../../components/Input';
import SlidePanel from '../../components/SlidePanel';
import ConfirmDialog from '../../components/ConfirmDialog';
import FormErrorBanner from '../../components/FormErrorBanner';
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
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-32" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16" /></td>
      <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-8" /></td>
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
  const [deletingTradeGroup, setDeletingTradeGroup] = useState<TradeGroup | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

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
          toast.success(`Trade group ${formName.trim()} updated.`, { title: 'Updated' });
          setIsModalOpen(false);
          setEditingTradeGroup(null);
        }
      } catch (err: any) {
        const msg = err.response?.data?.error || err.message || 'Failed to update trade group';
        setFormError(msg);
        toast.error(msg);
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
        toast.success(`Trade group ${formName.trim()} created.`, { title: 'Saved' });
        setIsModalOpen(false);
        setFormCode('');
        setFormName('');
      }
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Failed to save trade group';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTradeGroup = (tg: TradeGroup) => {
    setDeletingTradeGroup(tg);
  };

  const handleConfirmDeleteTradeGroup = async () => {
    if (!deletingTradeGroup) return;
    setIsDeleting(true);
    setError(null);
    try {
      await api.delete(`/corporate/trade-groups/${deletingTradeGroup.id}`);
      setTradeGroups((prev) => prev.filter((item) => item.id !== deletingTradeGroup.id));
      toast.success(`Trade group ${deletingTradeGroup.name} deleted.`, { title: 'Deleted' });
      setDeletingTradeGroup(null);
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Failed to delete trade group';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  const getTypeBadgeClass = (empType: string) => {
    const norm = normalizeEmployeeTypeClient(empType);
    if (norm === 'SUPPLY') {
      return 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30';
    }
    if (norm === 'FOREIGN') {
      return 'text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30';
    }
    return 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30';
  };

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Trade Groups"
        subtitle="Master trade categories defining Origin (Internal / Supply / Foreign) and Skill Level (rates for Supply & Foreign are set in each Project's Price Model)"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Trade Groups' }]}
        actions={
          <>
            <Button
              id="sa-tg-import-csv-btn"
              variant="royal-outline"
              icon={<UploadCloud size={15} className="text-[#C9A84C]" />}
              onClick={() => setIsCsvModalOpen(true)}
            >
              Import Excel / CSV
            </Button>
            <Button
              variant="royal"
              icon={<Plus size={15} />}
              onClick={() => {
                setEditingTradeGroup(null);
                setFormCode('');
                setFormName('');
                setFormEmployeeType('INTERNAL');
                setFormSkillLevel('SKILLED');
                setFormError('');
                setIsModalOpen(true);
              }}
            >
              Add trade group
            </Button>
          </>
        }
      />

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg px-4 py-3">
          <XCircle size={16} />
          {error}
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none" />
          <input
            type="text"
            aria-label="Search trade code or designation"
            placeholder="Search trade code or designation…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent placeholder:text-slate-400"
          />
        </div>

        <Select
          aria-label="Filter by trade type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="all">All Trade Types</option>
          {TRADE_GROUP_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </Select>

        <Select
          aria-label="Filter by skill level"
          value={skillFilter}
          onChange={(e) => setSkillFilter(e.target.value)}
        >
          <option value="all">All Skill Levels</option>
          {SKILL_LEVEL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </Select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[380px]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-violet-50/95 dark:bg-violet-500/10 backdrop-blur-xs z-10">
              <tr className="border-b border-violet-100 dark:border-obsidian-700 bg-violet-50/90 dark:bg-violet-500/10">
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Code</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Trade Designation</th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Trade Type</th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Skill Level</th>
                
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-50">
              {isLoading
                ? [...Array(6)].map((_, i) => <SkeletonRow key={i} />)
                : filtered.length === 0
                ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-400 dark:text-zinc-400">
                      No trade groups found.
                    </td>
                  </tr>
                )
                : filtered.map((tg) => {
                    const isUnskilled = normalizeSkillLevelClient(tg.skillLevel) === 'UNSKILLED';
                    return (
                      <tr key={tg.id} className="hover:bg-violet-50/30 dark:hover:bg-violet-500/15 transition-colors">
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded font-semibold">
                            {tg.code}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800 dark:text-zinc-100">{tg.name}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${getTypeBadgeClass(tg.employeeType)}`}>
                            {formatEmployeeTypeLabel(tg.employeeType)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                              isUnskilled
                                ? 'text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-obsidian-800 border-slate-200 dark:border-obsidian-700'
                                : 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'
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
                              className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-violet-500/15 transition-colors cursor-pointer"
                              title="Edit Trade Group Name"
                              aria-label={`Edit ${tg.name}`}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTradeGroup(tg)}
                              className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors cursor-pointer"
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
          <div className="px-4 py-2.5 border-t border-violet-50 dark:border-obsidian-700 bg-violet-50/30 dark:bg-violet-500/10 shrink-0">
            <p className="text-xs text-slate-400 dark:text-zinc-400">{filtered.length} trade group{filtered.length !== 1 ? 's' : ''}</p>
          </div>
        )}
      </div>

      {/* Add / Edit Trade Group Modal */}
      <SlidePanel
        open={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingTradeGroup(null);
        }}
        title={editingTradeGroup ? 'Edit Trade Group' : 'Add Global Trade Group'}
        subtitle={
          editingTradeGroup
            ? 'Only the trade name / designation can be updated.'
            : 'Define a master trade designation. Supply & Foreign trade groups automatically pull rates from each project’s Price Model.'
        }
        icon={<HardHat size={18} />}
      >
        <form onSubmit={handleSaveTradeGroup} className="space-y-4">
          <FormErrorBanner message={formError} />

          <Input
            label="Trade Code"
            required
            type="text"
            placeholder="e.g. MMS, SMS, SUS, TCO"
            value={formCode}
            onChange={(e) => setFormCode(e.target.value.toUpperCase())}
            disabled={Boolean(editingTradeGroup)}
            className="font-mono uppercase"
          />

          <Input
            label="Trade Name / Designation"
            required
            type="text"
            placeholder="e.g. Mason, Supply - Mason, Tower Crane Operator"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Trade Type"
              required
              value={formEmployeeType}
              onChange={(e) => setFormEmployeeType(e.target.value as EmployeeTypeValue)}
              disabled={Boolean(editingTradeGroup)}
            >
              {TRADE_GROUP_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </Select>

            <Select
              label="Skill Level"
              required
              value={formSkillLevel}
              onChange={(e) => setFormSkillLevel(e.target.value as SkillLevelValue)}
              disabled={Boolean(editingTradeGroup)}
            >
              {SKILL_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </Select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button
              variant="outline"
              onClick={() => {
                setIsModalOpen(false);
                setEditingTradeGroup(null);
              }}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="royal"
              isLoading={isSubmitting}
              loadingText="Saving…"
            >
              {editingTradeGroup ? 'Save Changes' : 'Create Trade Group'}
            </Button>
          </div>
        </form>
      </SlidePanel>

      <ConfirmDialog
        open={Boolean(deletingTradeGroup)}
        title="Delete Trade Group"
        subtitle={deletingTradeGroup ? `${deletingTradeGroup.code} (${deletingTradeGroup.name})` : undefined}
        description="Are you sure you want to delete this Trade Group? This action cannot be undone."
        confirmLabel="Delete Trade Group"
        confirmVariant="danger"
        isProcessing={isDeleting}
        onConfirm={handleConfirmDeleteTradeGroup}
        onClose={() => setDeletingTradeGroup(null)}
      />

      {/* Universal CSV Import Modal */}
      <SACsvImportModal
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        title="Import Corporate Trade Groups via Excel / CSV"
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
