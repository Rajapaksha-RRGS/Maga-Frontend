/**
 * SAActivityCodesPage.tsx — Super Admin: Global Activity Code Master
 *
 * Central Corporate IFS / SAP Activity Code Catalog (MF_G_ACTIVITY_CODE).
 * Super Admin manages corporate construction work package codes & standard UOMs.
 * (Note: Per corporate requirements, Project Adoption Status is excluded).
 */
import { useState, useEffect, useMemo } from 'react';
import {
  ListFilter,
  Plus,
  Search,
  Pencil,
  Trash2,
  Layers,
  UploadCloud,
  Split,
  Tag,
  CornerDownRight,
  Filter,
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

export const ACTIVITY_REGEX = /^(\d{2}-\d{2}-\d{2}-\d{2})(?:[-/.]([A-Za-z0-9_-]+)|([A-Za-z0-9]+))?$/i;

export function getActivityClassification(code: string) {
  const clean = (code || '').trim().toUpperCase();
  const match = clean.match(ACTIVITY_REGEX);
  if (!match) return 'STANDALONE_SPECIAL' as const;
  if (!match[2] && !match[3]) return 'STANDARD_MASTER' as const;
  return 'DERIVED_CHILD' as const;
}

const ACT_SAMPLE_HEADERS = ['code', 'description', 'unit', 'currentWorkingProject'];
const ACT_SAMPLE_DATA: Record<string, string>[] = [
  { code: '01-10-10-00', description: 'Excavation & Earthwork (Master BOQ)', unit: 'm3', currentWorkingProject: 'PRJ531' },
  { code: '01-10-10-00/01', description: 'Bulk Excavation Sector A (Derived Sub-Activity)', unit: 'm3', currentWorkingProject: 'PRJ531' },
  { code: '00-00-11-11-M', description: 'Direct Labour Masonry Works (Derived Sub-Activity)', unit: 'hrs', currentWorkingProject: 'PRJ531' },
  { code: 'ZOTHE', description: 'Site Other Overheads (Standalone Special)', unit: 'hrs', currentWorkingProject: 'ALL' },
  { code: 'ZIDLE', description: 'Waiting / Idle Time (Standalone Special)', unit: 'hrs', currentWorkingProject: 'ALL' },
];
const ACT_REQUIRED_FIELDS = ['code', 'description'];

interface CorporateActivityCodeItem {
  id: string;
  code: string;
  description: string;
  unit?: string | null;
  createdAt: string;
}

const COMMON_UNITS = ['m3', 'm2', 'm', 'hrs', 'days', 'Nos', 'Kg', 'Ton', 'L.S', 'km'];

export default function SAActivityCodesPage() {
  const [activityCodes, setActivityCodes] = useState<CorporateActivityCodeItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'master' | 'derived' | 'standalone'>('all');
  const [error, setError] = useState<string | null>(null);
  const [deletingCode, setDeletingCode] = useState<CorporateActivityCodeItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [editingCode, setEditingCode] = useState<CorporateActivityCodeItem | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Form Fields
  const [parentForSub, setParentForSub] = useState<CorporateActivityCodeItem | null>(null);
  const [subSeparator, setSubSeparator] = useState<'/' | '-'>('-');
  const [subSuffix, setSubSuffix] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formUnit, setFormUnit] = useState('m3');

  const fetchActivityCodes = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.get('/corporate/activity-codes');
      setActivityCodes(res.data?.items ?? []);
    } catch {
      setError('Failed to fetch corporate activity codes.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchActivityCodes();
  }, []);

  // Filtered Activity Codes
  const filtered = useMemo(() => {
    return activityCodes.filter((ac) => {
      const q = search.toLowerCase().trim();
      const matchSearch =
        !q ||
        ac.code.toLowerCase().includes(q) ||
        ac.description.toLowerCase().includes(q) ||
        (ac.unit && ac.unit.toLowerCase().includes(q));

      const matchUnit =
        unitFilter === 'all' ||
        (ac.unit ? ac.unit.toLowerCase() === unitFilter.toLowerCase() : unitFilter === 'none');

      const classification = getActivityClassification(ac.code);
      const matchType =
        typeFilter === 'all' ||
        (typeFilter === 'master' && classification === 'STANDARD_MASTER') ||
        (typeFilter === 'derived' && classification === 'DERIVED_CHILD') ||
        (typeFilter === 'standalone' && classification === 'STANDALONE_SPECIAL');

      return matchSearch && matchUnit && matchType;
    });
  }, [activityCodes, search, unitFilter, typeFilter]);

  // Aggregate stats
  const totalCount = activityCodes.length;
  const masterCount = useMemo(
    () => activityCodes.filter((ac) => getActivityClassification(ac.code) === 'STANDARD_MASTER').length,
    [activityCodes]
  );
  const derivedCount = useMemo(
    () => activityCodes.filter((ac) => getActivityClassification(ac.code) === 'DERIVED_CHILD').length,
    [activityCodes]
  );
  const standaloneCount = useMemo(
    () => activityCodes.filter((ac) => getActivityClassification(ac.code) === 'STANDALONE_SPECIAL').length,
    [activityCodes]
  );


  const openAddModal = () => {
    setEditingCode(null);
    setParentForSub(null);
    setSubSuffix('');
    setFormCode('');
    setFormDescription('');
    setFormUnit('m3');
    setFormError('');
    setIsModalOpen(true);
  };

  const openAddSubModal = (parent: CorporateActivityCodeItem) => {
    setEditingCode(null);
    setParentForSub(parent);
    setSubSeparator('-');
    setSubSuffix('');
    setFormCode('');
    setFormDescription('');
    setFormUnit(parent.unit || '');
    setFormError('');
    setIsModalOpen(true);
  };

  const openEditModal = (ac: CorporateActivityCodeItem) => {
    setEditingCode(ac);
    setParentForSub(null);
    setSubSuffix('');
    setFormCode(ac.code);
    setFormDescription(ac.description);
    setFormUnit(ac.unit || '');
    setFormError('');
    setIsModalOpen(true);
  };

  const handleSaveActivityCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCode = parentForSub
      ? `${parentForSub.code.trim().toUpperCase()}${subSeparator}${subSuffix.trim().toUpperCase()}`
      : formCode.trim().toUpperCase();

    if (parentForSub && !subSuffix.trim()) {
      setFormError('Please enter the sub-activity suffix.');
      return;
    }
    if (parentForSub && !/^[A-Z0-9][A-Z0-9_-]*$/.test(subSuffix.trim().toUpperCase())) {
      setFormError('Suffix may only contain letters, numbers, "-" or "_".');
      return;
    }
    if (!resolvedCode || !formDescription.trim()) {
      setFormError('Activity Code and Description are required.');
      return;
    }

    setIsSubmitting(true);
    setFormError('');

    try {
      if (editingCode) {
        // Update
        const res = await api.put(`/corporate/activity-codes/${editingCode.id}`, {
          description: formDescription.trim(),
          unit: formUnit.trim() || null,
        });
        if (res.data?.activityCode) {
          setActivityCodes((prev) =>
            prev.map((c) =>
              c.id === editingCode.id ? { ...c, ...res.data.activityCode } : c,
            ),
          );
        }
        toast.success(`Activity code ${editingCode.code} updated.`, { title: 'Updated' });
      } else {
        // Create (Master or Official ERP Master Sub-Activity)
        const res = await api.post('/corporate/activity-codes', {
          code: resolvedCode,
          description: formDescription.trim(),
          unit: formUnit.trim() || null,
        });
        if (res.data?.activityCode) {
          setActivityCodes((prev) => [res.data.activityCode, ...prev]);
        }
        toast.success(
          parentForSub
            ? `ERP Master sub-activity ${resolvedCode} created.`
            : `Activity code ${resolvedCode} created.`,
          { title: 'Saved' }
        );
      }
      setIsModalOpen(false);
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Operation failed';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteActivityCode = (ac: CorporateActivityCodeItem) => {
    setDeletingCode(ac);
  };

  const handleConfirmDeleteActivityCode = async () => {
    if (!deletingCode) return;
    setIsDeleting(true);
    setError(null);
    try {
      await api.delete(`/corporate/activity-codes/${deletingCode.id}`);
      setActivityCodes((prev) => prev.filter((c) => c.id !== deletingCode.id));
      toast.success(`Activity code ${deletingCode.code} deleted.`, { title: 'Deleted' });
      setDeletingCode(null);
    } catch (err: any) {
      const msg = err.response?.data?.error || 'Failed to delete activity code';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Corporate Activity Codes Master"
        subtitle="Head Office IFS / SAP Work Breakdown Catalog (MF_G_ACTIVITY_CODE) — Standard construction activities & BOQ items"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Activity Codes' }]}
        actions={
          <>
            <Button
              id="sa-act-import-csv-btn"
              variant="royal-outline"
              icon={<UploadCloud size={15} className="text-[#C9A84C]" />}
              onClick={() => setIsCsvModalOpen(true)}
            >
              Import CSV
            </Button>
            <Button
              id="sa-add-activity-btn"
              variant="royal"
              icon={<Plus size={15} />}
              onClick={openAddModal}
            >
              Add Activity Code
            </Button>
          </>
        }
      />

      {/* ── Error Banner ──────────────────────────────────────────────── */}
      <FormErrorBanner message={error} />

      {/* ── KPI Summary Cards ────────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-violet-100 dark:border-obsidian-700 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-violet-50 dark:bg-violet-500/10 text-[#1A0A2E] flex items-center justify-center shrink-0">
            <Layers size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-800 dark:text-zinc-100 tabular-nums">
              {isLoading ? '—' : totalCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Total Activities</div>
          </div>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-indigo-100 dark:border-indigo-500/30 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Layers size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-indigo-900 dark:text-indigo-200 tabular-nums">
              {isLoading ? '—' : masterCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Master BOQ (00-00-00-00)</div>
          </div>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-blue-100 dark:border-blue-500/25 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Split size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
              {isLoading ? '—' : derivedCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Derived Sub-Activities</div>
          </div>
        </div>

        <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-amber-100 dark:border-amber-500/30 p-3.5 shadow-xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Tag size={18} />
          </div>
          <div>
            <div className="text-xl font-bold text-amber-800 dark:text-amber-300 tabular-nums">
              {isLoading ? '—' : standaloneCount}
            </div>
            <div className="text-[11px] font-medium text-slate-400 dark:text-zinc-400">Standalone (ZOTHE / ZIDEL)</div>
          </div>
        </div>
      </div>

      {/* ── Search & Filter Controls ──────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none"
          />
          <input
            type="text"
            aria-label="Search activity code or description"
            placeholder="Search activity code or description…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent placeholder:text-slate-400"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Classification Type Filter */}
          <div className="flex items-center gap-1.5">
            <Filter size={15} className="text-slate-500 dark:text-zinc-400" />
            <Select
              aria-label="Filter by activity classification"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as any)}
            >
              <option value="all">All Activity Types</option>
              <option value="master">Master BOQ (00-00-00-00)</option>
              <option value="derived">Derived Sub-Activities</option>
              <option value="standalone">Standalone Special (ZOTHE, ZIDLE)</option>
            </Select>
          </div>

          {/* Unit Filter */}
          <div className="flex items-center gap-1.5">
            <ListFilter size={15} className="text-slate-500 dark:text-zinc-400" />
            <Select
              aria-label="Filter by unit of measure"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
            >
              <option value="all">All Units of Measure</option>
              {COMMON_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
              <option value="none">No Unit Specified</option>
            </Select>
          </div>
        </div>
      </div>

      {/* ── Activity Codes Data Table ─────────────────────────────────── */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-300px)] min-h-[380px]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-violet-50/95 dark:bg-violet-500/10 backdrop-blur-xs z-10">
              <tr className="border-b border-violet-100 dark:border-obsidian-700 bg-violet-50/90 dark:bg-violet-500/10">
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Activity Code
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Level / Type
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Task / Work Package Description
                </th>
                <th className="px-4 py-3 font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Unit of Measure
                </th>
                <th className="px-4 py-3 text-right font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-50">
              {isLoading ? (
                [...Array(6)].map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-24" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-56" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-12 ml-auto" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-slate-400 dark:text-zinc-400">
                    <Layers size={32} className="mx-auto text-slate-300 dark:text-zinc-600 mb-2" />
                    <p className="font-medium text-slate-600 dark:text-zinc-300">No Activity Codes Found</p>
                    <p className="text-[11px] text-slate-400 dark:text-zinc-400 mt-0.5">
                      {search
                        ? 'Try clearing your search query'
                        : 'Click "Add Activity Code" above to register your first global activity code.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map((ac) => {
                  const classification = getActivityClassification(ac.code);
                  return (
                    <tr key={ac.id} className="hover:bg-violet-50/30 dark:hover:bg-violet-500/15 transition-colors">
                      {/* Activity Code */}
                      <td className="px-4 py-3 font-mono font-bold text-violet-700 dark:text-violet-400">
                        {classification === 'DERIVED_CHILD' ? (
                          <div className="flex items-center gap-1.5 pl-3">
                            <CornerDownRight size={13} className="text-blue-500 shrink-0" />
                            <span className="bg-blue-50/80 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-blue-900 dark:text-blue-200 px-2 py-0.5 rounded">
                              {ac.code}
                            </span>
                          </div>
                        ) : classification === 'STANDALONE_SPECIAL' ? (
                          <span className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 px-2 py-0.5 rounded">
                            {ac.code}
                          </span>
                        ) : (
                          <span className="bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded">
                            {ac.code}
                          </span>
                        )}
                      </td>

                      {/* Level / Type */}
                      <td className="px-4 py-3">
                        {classification === 'DERIVED_CHILD' ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-2 py-0.5 rounded-full">
                            <Split size={10} />
                            <span>Derived Sub</span>
                          </span>
                        ) : classification === 'STANDALONE_SPECIAL' ? (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded-full"
                            title="Standalone Special/Overhead code (Non-divisible)"
                          >
                            <Tag size={10} />
                            <span>Standalone</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-2 py-0.5 rounded-full">
                            <Layers size={10} />
                            <span>Master BOQ</span>
                          </span>
                        )}
                      </td>

                      {/* Description */}
                      <td className="px-4 py-3">
                        <div className={`font-semibold ${classification === 'DERIVED_CHILD' ? 'text-slate-700 dark:text-zinc-200' : 'text-slate-800 dark:text-zinc-100'}`}>
                          {ac.description}
                        </div>
                      </td>

                      {/* Unit */}
                      <td className="px-4 py-3">
                        {ac.unit ? (
                          <span className="inline-flex items-center font-mono text-[11px] font-semibold text-violet-700 dark:text-violet-400 bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded">
                            {ac.unit}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-zinc-400 italic text-[11px]">—</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {classification === 'STANDARD_MASTER' && (
                            <button
                              type="button"
                              onClick={() => openAddSubModal(ac)}
                              title={`Add official ERP sub-activity under ${ac.code}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/20 border border-blue-200 dark:border-blue-500/30 transition-colors cursor-pointer mr-1"
                            >
                              <Split size={11} />
                              <span>Sub</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(ac)}
                            title="Edit Activity Code"
                            className="p-1 rounded text-slate-400 dark:text-zinc-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-violet-500/15 transition-colors cursor-pointer"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteActivityCode(ac)}
                            title="Delete Activity Code"
                            className="p-1 rounded text-slate-400 dark:text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {!isLoading && filtered.length > 0 && (
          <div className="px-4 py-2.5 border-t border-violet-50 dark:border-obsidian-700 bg-violet-50/30 dark:bg-violet-500/10 shrink-0">
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              {filtered.length} activity code{filtered.length !== 1 ? 's' : ''} in catalog
            </p>
          </div>
        )}
      </div>

      {/* ── Add / Edit Activity Code Modal ────────────────────────────── */}
      <SlidePanel
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={
          editingCode
            ? 'Edit Activity Code'
            : parentForSub
            ? `Add ERP Sub-Activity`
            : 'Add Corporate Activity Code'
        }
        subtitle={
          parentForSub
            ? `Official ERP sub-activity under master ${parentForSub.code} — exports as its own code in ERP Upload Sheet`
            : 'Corporate standard construction activity & unit of measure'
        }
        icon={parentForSub ? <Split size={18} /> : <Layers size={18} />}
      >
        <form onSubmit={handleSaveActivityCode} className="flex flex-col gap-4">
          <FormErrorBanner message={formError} />

          {parentForSub ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-200">
                  Sub-Activity Code (Master Prefix Locked) <span className="text-red-500">*</span>
                </label>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  <span>Separator:</span>
                  {(['-', '/'] as const).map((sep) => (
                    <button
                      key={sep}
                      type="button"
                      onClick={() => setSubSeparator(sep)}
                      className={[
                        'px-1.5 py-0.5 rounded font-mono font-bold border cursor-pointer',
                        subSeparator === sep
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-300 border-slate-300 dark:border-obsidian-700',
                      ].join(' ')}
                    >
                      {sep}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-stretch rounded-lg border border-slate-300 dark:border-obsidian-700 overflow-hidden focus-within:ring-2 focus-within:ring-violet-500">
                <span className="px-3 py-2 bg-slate-100 dark:bg-obsidian-800 border-r border-slate-300 dark:border-obsidian-700 font-mono text-xs font-bold text-slate-600 dark:text-zinc-300 select-none flex items-center whitespace-nowrap">
                  {parentForSub.code.trim().toUpperCase()}
                  {subSeparator}
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  value={subSuffix}
                  onChange={(e) =>
                    setSubSuffix(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                  }
                  placeholder="e.g. M, 01, E"
                  className="flex-1 min-w-0 px-3 py-2 text-xs font-mono font-bold uppercase bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 outline-none placeholder:text-slate-400"
                />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Preview:{' '}
                <span className="font-mono font-semibold text-violet-700 dark:text-violet-400">
                  {parentForSub.code.trim().toUpperCase()}
                  {subSeparator}
                  {subSuffix.trim().toUpperCase() || '___'}
                </span>
              </p>
            </div>
          ) : (
            <Input
              label="Activity Code"
              required
              type="text"
              disabled={!!editingCode}
              placeholder="e.g. 01-10-10-00, ZIDLE, ZOTHE"
              value={formCode}
              onChange={(e) => setFormCode(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
          )}

          <Input
            label="Work Package / Task Description"
            required
            type="text"
            placeholder="e.g. Earth Excavation for Column Foundations"
            value={formDescription}
            onChange={(e) => setFormDescription(e.target.value)}
          />

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-zinc-200">Unit of Measure (UOM)</span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">Optional</span>
            </div>
            <div className="flex items-center gap-2">
              <Input
                wrapperClassName="flex-1"
                aria-label="Unit of Measure"
                type="text"
                placeholder="e.g. m3, m2, hrs, Nos"
                value={formUnit}
                onChange={(e) => setFormUnit(e.target.value)}
                className="font-mono"
              />
              <Select
                aria-label="Unit presets"
                value=""
                onChange={(e) => {
                  if (e.target.value) setFormUnit(e.target.value);
                }}
              >
                <option value="">Presets…</option>
                {COMMON_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button variant="outline" onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="royal"
              icon={!editingCode ? <Plus size={15} /> : undefined}
              isLoading={isSubmitting}
              loadingText="Saving…"
            >
              {editingCode ? 'Update Activity Code' : 'Save Activity Code'}
            </Button>
          </div>
        </form>
      </SlidePanel>

      <ConfirmDialog
        open={Boolean(deletingCode)}
        title="Delete Activity Code"
        subtitle={deletingCode ? `${deletingCode.code} (${deletingCode.description})` : undefined}
        description="Are you sure you want to delete this Corporate Activity Code? This action cannot be undone."
        confirmLabel="Delete Activity Code"
        confirmVariant="danger"
        isProcessing={isDeleting}
        onConfirm={handleConfirmDeleteActivityCode}
        onClose={() => setDeletingCode(null)}
      />

      {/* ── Universal CSV Import Modal ──────────────────────────────── */}
      <SACsvImportModal
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        title="Import Corporate Activity Codes via CSV"
        entityName="Activity Code"
        endpoint="/corporate/activity-codes/bulk-import"
        sampleHeaders={ACT_SAMPLE_HEADERS}
        sampleData={ACT_SAMPLE_DATA}
        requiredFields={ACT_REQUIRED_FIELDS}
        columnLabels={{
          code: 'Activity / Task Code',
          description: 'Work Package Description',
          unit: 'Unit of Measure (UOM)',
          currentWorkingProject: 'Assigned Project Code (Optional, e.g. PRJ531 or ALL)',
        }}
        onSuccess={() => {
          fetchActivityCodes();
        }}
      />
    </div>
  );
}
