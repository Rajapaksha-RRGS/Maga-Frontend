/**
 * SAActivityCodesPage.tsx — Super Admin Activity Codes Portal (2 Tabs)
 *
 * Tab 1 — ERP Master Catalog (MF_G_ACTIVITY_CODE, ~10,000 pure original codes):
 *   - Server-side pagination & debounced search safe for 10,000+ rows.
 *   - Accepts ONLY original 00-00-00-00 master codes & standalone codes (ZIDLE, ZOTHE).
 *   - Derived codes (-01) are strictly rejected here so the global master catalog stays pure.
 *   - Supports fast bulk Excel (.xlsx) / CSV upload for master seeding.
 *
 * Tab 2 — Project Assignment (MF_L_ACTIVITY_CODE):
 *   - Super Admin selects a project and views its 3-level Activity Code tree.
 *   - Actions: Assign from ERP Master (paginated), Import Project Excel (strict all-or-nothing),
 *     Add Official Derived Code (-01, exportMode: 'SELF'), or view Import History.
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ListFilter,
  Plus,
  Search,
  Pencil,
  Trash2,
  Layers,
  UploadCloud,
  Tag,
  Filter,
  Building2,
  Database,
  FileSpreadsheet,
  History,
  Split,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  X,
  Download,
} from 'lucide-react';
import api, { API_URL, apiFetch } from '../../config/api';
import { toast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import Input from '../../components/Input';
import SlidePanel from '../../components/SlidePanel';
import ConfirmDialog from '../../components/ConfirmDialog';
import FormErrorBanner from '../../components/FormErrorBanner';
import SearchInput from '../../components/SearchInput';
import EmptyState from '../../components/EmptyState';
import ActivityCodeTable from '../../features/activity-codes/components/ActivityCodeTable';
import ActivityCodeCardList from '../../features/activity-codes/components/ActivityCodeCardList';
import ActivityCodeForm from '../../features/activity-codes/components/ActivityCodeForm';
import ActivityCodeImportView, {
  type MasterPickerItem,
} from '../../features/activity-codes/components/ActivityCodeImportView';
import ActivityCodeExcelImportModal from '../../features/activity-codes/components/ActivityCodeExcelImportModal';
import ActivityCodeImportHistoryModal from '../../features/activity-codes/components/ActivityCodeImportHistoryModal';
import DeriveSubActivityModal from '../../features/activity-codes/components/DeriveSubActivityModal';
import { useActivityCodes } from '../../features/activity-codes/hooks/useActivityCodes';
import {
  downloadErrorReportExcel,
  type ActivityCode,
} from '../../features/activity-codes/services/activityCodeService';
import { extractBaseCode } from '../../features/activity-codes/utils/groupActivityCodes';

interface CorporateActivityCodeItem {
  id: string;
  code: string;
  description: string;
  unit?: string | null;
  codeType?: 'MASTER' | 'STANDALONE';
  createdAt: string;
}

interface ProjectOption {
  id: string;
  projectCode: string;
  projectName: string;
  subdomain: string;
}

const COMMON_UNITS = ['m3', 'm2', 'm', 'hrs', 'days', 'Nos', 'Kg', 'Ton', 'L.S', 'km'];

export default function SAActivityCodesPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'projects' ? 'projects' : 'master';
  const initialProjectId = searchParams.get('projectId') || '';

  const [activeTab, setActiveTab] = useState<'master' | 'projects'>(initialTab);

  // ── TAB 1: PURE ERP MASTER CATALOG (~10,000 rows, server-side paginated) ───
  const [masterItems, setMasterItems] = useState<CorporateActivityCodeItem[]>([]);
  const [masterTotal, setMasterTotal] = useState(0);
  const [masterTotalPages, setMasterTotalPages] = useState(1);
  const [masterStats, setMasterStats] = useState({ total: 0, masterCount: 0, standaloneCount: 0 });
  const [masterPage, setMasterPage] = useState(1);
  const [masterLimit, setMasterLimit] = useState(50);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState('all');
  const [codeTypeFilter, setCodeTypeFilter] = useState<'all' | 'MASTER' | 'STANDALONE'>('all');
  const [isLoadingMaster, setIsLoadingMaster] = useState(true);
  const [masterError, setMasterError] = useState<string | null>(null);

  // Master Add / Edit SlidePanel
  const [isMasterModalOpen, setIsMasterModalOpen] = useState(false);
  const [editingMaster, setEditingMaster] = useState<CorporateActivityCodeItem | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formUnit, setFormUnit] = useState('m3');
  const [formError, setFormError] = useState('');
  const [isSubmittingMaster, setIsSubmittingMaster] = useState(false);
  const [deletingMaster, setDeletingMaster] = useState<CorporateActivityCodeItem | null>(null);
  const [isDeletingMaster, setIsDeletingMaster] = useState(false);

  // Master Bulk Excel/CSV Upload & Export
  const masterFileRef = useRef<HTMLInputElement>(null);
  const [isUploadingMaster, setIsUploadingMaster] = useState(false);
  const [isExportingMaster, setIsExportingMaster] = useState(false);
  const [masterUploadReport, setMasterUploadReport] = useState<{
    fileName: string;
    insertedCount: number;
    updatedCount: number;
    failedCount: number;
    errors: Array<{
      row: number;
      code?: string;
      name?: string;
      field?: string;
      reason: string;
      suggestion?: string;
    }>;
  } | null>(null);

  // ── TAB 2: PROJECT ASSIGNMENT STATE ────────────────────────────────────────
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setMasterPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchMasterCatalog = useCallback(async () => {
    setIsLoadingMaster(true);
    setMasterError(null);
    try {
      const qs = new URLSearchParams({
        page: String(masterPage),
        limit: String(masterLimit),
      });
      if (debouncedSearch) qs.set('search', debouncedSearch);
      if (unitFilter !== 'all') qs.set('unit', unitFilter);
      if (codeTypeFilter !== 'all') qs.set('codeType', codeTypeFilter);

      const res = await api.get(`/corporate/activity-codes?${qs.toString()}`);
      setMasterItems(res.data?.items ?? []);
      setMasterTotal(res.data?.total ?? 0);
      setMasterTotalPages(res.data?.totalPages ?? 1);
      if (res.data?.stats) setMasterStats(res.data.stats);
    } catch {
      setMasterError('Failed to fetch ERP Master Activity Codes.');
    } finally {
      setIsLoadingMaster(false);
    }
  }, [masterPage, masterLimit, debouncedSearch, unitFilter, codeTypeFilter]);

  useEffect(() => {
    fetchMasterCatalog();
  }, [fetchMasterCatalog]);

  useEffect(() => {
    api
      .get('/corporate/projects')
      .then((res) => {
        const list = res.data?.items || res.data || [];
        const mapped: ProjectOption[] = list.map((p: any) => ({
          id: p.id,
          projectCode: p.projectCode,
          projectName: p.projectName,
          subdomain: p.subdomain,
        }));
        setProjects(mapped);
        if (!selectedProjectId && mapped.length > 0) {
          setSelectedProjectId(mapped[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const switchTab = (tab: 'master' | 'projects') => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    if (selectedProjectId && tab === 'projects') next.set('projectId', selectedProjectId);
    setSearchParams(next, { replace: true });
  };

  const handleSaveMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = formCode.trim().toUpperCase();
    if (!cleanCode || !formDescription.trim()) {
      setFormError('Activity Code and Description are required.');
      return;
    }

    if (!editingMaster && extractBaseCode(cleanCode).isDerived) {
      setFormError(
        `Derived code "${cleanCode}" belongs under Project Assignment, not the Global ERP Master Catalog.`
      );
      return;
    }

    setIsSubmittingMaster(true);
    setFormError('');
    try {
      if (editingMaster) {
        await api.put(`/corporate/activity-codes/${editingMaster.id}`, {
          description: formDescription.trim(),
          unit: formUnit.trim() || null,
        });
        toast.success(`Master code ${editingMaster.code} updated.`, { title: 'Updated' });
      } else {
        await api.post('/corporate/activity-codes', {
          code: cleanCode,
          description: formDescription.trim(),
          unit: formUnit.trim() || null,
        });
        toast.success(`Master code ${cleanCode} added.`, { title: 'Saved' });
      }
      setIsMasterModalOpen(false);
      fetchMasterCatalog();
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Operation failed';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setIsSubmittingMaster(false);
    }
  };

  const handleConfirmDeleteMaster = async () => {
    if (!deletingMaster) return;
    setIsDeletingMaster(true);
    try {
      await api.delete(`/corporate/activity-codes/${deletingMaster.id}`);
      toast.success(`Master code ${deletingMaster.code} deleted.`, { title: 'Deleted' });
      setDeletingMaster(null);
      fetchMasterCatalog();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to delete master code');
    } finally {
      setIsDeletingMaster(false);
    }
  };

  const downloadMasterErrorsExcel = async (
    fileName: string,
    errors: Array<{
      row: number;
      code?: string;
      name?: string;
      field?: string;
      reason: string;
      suggestion?: string;
    }>
  ) => {
    if (!errors.length) return;
    try {
      await downloadErrorReportExcel({
        fileName,
        projectLabel: 'ERP_MASTER_CATALOG',
        errors: errors.map((err) => ({
          row: err.row,
          code: err.code || '',
          baseCode: err.code ? extractBaseCode(err.code).baseCode : '',
          description: err.name || '',
          unit: '',
          field: err.field || 'Activity Code',
          reason: err.reason,
          suggestion: err.suggestion || '',
        })),
      });
    } catch {
      toast.error('Failed to download error report Excel.');
    }
  };

  const handleMasterBulkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (masterFileRef.current) masterFileRef.current.value = '';

    setIsUploadingMaster(true);
    setMasterUploadReport(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch(`${API_URL}/corporate/activity-codes/bulk-import-excel`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json().catch(() => null);

      // Handle strict ALL-OR-NOTHING 422 rejection directly (api.post throws without err.response)
      if (res.status === 422 && data) {
        const errors = Array.isArray(data.errors) ? data.errors : [];
        setMasterUploadReport({
          fileName: file.name,
          insertedCount: 0,
          updatedCount: 0,
          failedCount: data.failedCount ?? errors.length,
          errors,
        });
        toast.error(
          data.error ||
            `Import rejected: ${errors.length} error(s) found. No master codes were saved.`,
          { title: 'Validation Failed' }
        );
        if (errors.length > 0) {
          await downloadMasterErrorsExcel(file.name, errors);
        }
        return;
      }

      if (!res.ok) {
        throw new Error(data?.error || data?.message || `Master bulk import failed (${res.status})`);
      }

      const errors = data?.errors ?? [];
      setMasterUploadReport({
        fileName: file.name,
        insertedCount: data?.insertedCount ?? 0,
        updatedCount: data?.updatedCount ?? 0,
        failedCount: data?.failedCount ?? 0,
        errors,
      });
      toast.success(
        `Master sync complete: +${data?.insertedCount ?? 0} added, ${data?.updatedCount ?? 0} updated${
          data?.failedCount ? `, ${data.failedCount} rejected` : ''
        }.`,
        { title: 'Master Import' }
      );
      if (errors.length > 0) {
        await downloadMasterErrorsExcel(file.name, errors);
      }
      fetchMasterCatalog();
    } catch (err: any) {
      toast.error(err?.message || 'Master bulk import failed');
    } finally {
      setIsUploadingMaster(false);
    }
  };

  const handleExportMasterExcel = async () => {
    if (isExportingMaster) return;
    setIsExportingMaster(true);
    try {
      const qs = new URLSearchParams();
      if (debouncedSearch) qs.set('search', debouncedSearch);
      if (unitFilter !== 'all') qs.set('unit', unitFilter);
      if (codeTypeFilter !== 'all') qs.set('codeType', codeTypeFilter);
      const url = `${API_URL}/corporate/activity-codes/export${qs.toString() ? `?${qs.toString()}` : ''}`;

      const res = await apiFetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || 'Failed to export master activity codes');
      }

      const blob = await res.blob();
      const disp = res.headers.get('content-disposition');
      const match = disp?.match(/filename="?([^"]+)"?/i);
      const fileName = match?.[1] || `erp_master_activity_codes_${new Date().toISOString().split('T')[0]}.xlsx`;

      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(dlUrl);
      toast.success(`Downloaded ${fileName}`, { title: 'Export Complete' });
    } catch (err: any) {
      toast.error(err?.message || 'Export failed');
    } finally {
      setIsExportingMaster(false);
    }
  };

  const selectedProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Activity Codes Management"
        subtitle="Manage the pure ERP Master Catalog (~10,000 original codes) and assign project/derived codes per site"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Activity Codes' }]}
        actions={
          activeTab === 'master' ? (
            <div className="flex items-center gap-2 flex-wrap">
              <input
                ref={masterFileRef}
                type="file"
                accept=".xlsx,.csv,.tsv,.txt"
                className="hidden"
                onChange={handleMasterBulkFile}
              />
              <Button
                variant="outline"
                icon={isExportingMaster ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                disabled={isExportingMaster}
                onClick={handleExportMasterExcel}
              >
                {isExportingMaster ? 'Exporting…' : `Export Excel (${masterTotal.toLocaleString()})`}
              </Button>
              <Button
                variant="royal-outline"
                icon={isUploadingMaster ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />}
                disabled={isUploadingMaster}
                onClick={() => masterFileRef.current?.click()}
              >
                {isUploadingMaster ? 'Uploading…' : 'Import Master Excel/CSV'}
              </Button>
              <Button
                variant="royal"
                icon={<Plus size={15} />}
                onClick={() => {
                  setEditingMaster(null);
                  setFormCode('');
                  setFormDescription('');
                  setFormUnit('m3');
                  setFormError('');
                  setIsMasterModalOpen(true);
                }}
              >
                Add Master Code
              </Button>
            </div>
          ) : undefined
        }
      />

      {/* Mode Switch Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#18181B] border border-slate-300/60 dark:border-[#27272A] w-fit">
        <button
          type="button"
          onClick={() => switchTab('master')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'master'
              ? 'bg-white dark:bg-[#27272A] text-slate-900 dark:text-[#FAFAFA] shadow-xs'
              : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Database size={14} />
          <span>ERP Master Catalog ({masterStats.total.toLocaleString()})</span>
        </button>
        <button
          type="button"
          onClick={() => switchTab('projects')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'projects'
              ? 'bg-white dark:bg-[#27272A] text-slate-900 dark:text-[#FAFAFA] shadow-xs'
              : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Building2 size={14} />
          <span>Project Assignment</span>
        </button>
      </div>

      {activeTab === 'master' ? (
        <>
          <FormErrorBanner message={masterError} />

          {/* Upload Result Banner */}
          {masterUploadReport && (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#18181B] border border-slate-200 dark:border-[#27272A] text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-800 dark:text-[#FAFAFA]">
                  Master Upload Summary: +{masterUploadReport.insertedCount} inserted •{' '}
                  {masterUploadReport.updatedCount} updated •{' '}
                  <span className={masterUploadReport.failedCount > 0 ? 'text-red-600 dark:text-[#F87171]' : 'text-emerald-600'}>
                    {masterUploadReport.failedCount} rejected
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {masterUploadReport.errors.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadMasterErrorsExcel(masterUploadReport.fileName, masterUploadReport.errors)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <Download size={13} />
                      Download Error Report (.xlsx)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMasterUploadReport(null)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
              {masterUploadReport.errors.length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50/70 dark:bg-[rgba(239,68,68,0.1)] p-2.5 space-y-1 text-[11px] text-red-700 dark:text-[#F87171]">
                  {masterUploadReport.errors.slice(0, 50).map((err, i) => (
                    <div key={i}>
                      <strong>Row {err.row}</strong> ({err.code || '—'}): {err.reason}
                    </div>
                  ))}
                  {masterUploadReport.errors.length > 50 && (
                    <div className="font-semibold">…and {masterUploadReport.errors.length - 50} more rejected rows.</div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#1F1F24] flex items-center justify-center text-slate-700 dark:text-zinc-200">
                <Layers size={18} />
              </div>
              <div>
                <div className="text-xl font-bold tabular-nums">{masterStats.total.toLocaleString()}</div>
                <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Total Pure ERP Codes</div>
              </div>
            </div>
            <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/10 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <Layers size={18} />
              </div>
              <div>
                <div className="text-xl font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                  {masterStats.masterCount.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Master BOQ (00-00-00-00)</div>
              </div>
            </div>
            <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-[#FBBF24]">
                <Tag size={18} />
              </div>
              <div>
                <div className="text-xl font-bold tabular-nums text-amber-700 dark:text-[#FBBF24]">
                  {masterStats.standaloneCount.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Standalone (ZIDLE, ZOTHE)</div>
              </div>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search master code or description…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="w-full pl-9 pr-3 min-h-[42px] text-xs border border-slate-300 dark:border-[#3F3F46] rounded-xl bg-white dark:bg-[#18181B] text-slate-900 dark:text-[#FAFAFA] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Filter size={14} className="text-slate-400" />
              <Select
                value={codeTypeFilter}
                onChange={(e) => {
                  setCodeTypeFilter(e.target.value as any);
                  setMasterPage(1);
                }}
              >
                <option value="all">All Pure Types</option>
                <option value="MASTER">Master (00-00-00-00)</option>
                <option value="STANDALONE">Standalone (ZIDLE, ZOTHE)</option>
              </Select>
              <ListFilter size={14} className="text-slate-400" />
              <Select
                value={unitFilter}
                onChange={(e) => {
                  setUnitFilter(e.target.value);
                  setMasterPage(1);
                }}
              >
                <option value="all">All Units</option>
                {COMMON_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                <option value="none">No Unit</option>
              </Select>
            </div>
          </div>

          {/* Paginated Table */}
          <div className="bg-white dark:bg-[#121215] rounded-2xl border border-slate-200 dark:border-[#27272A] shadow-sm overflow-hidden flex flex-col">
            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-360px)] min-h-[340px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-[#18181B] border-b border-slate-200 dark:border-[#27272A] z-10">
                  <tr className="text-slate-500 dark:text-[#A1A1AA] uppercase tracking-wide text-[11px]">
                    <th className="px-4 py-3 font-semibold">Activity Code</th>
                    <th className="px-4 py-3 font-semibold">Type</th>
                    <th className="px-4 py-3 font-semibold">Description</th>
                    <th className="px-4 py-3 font-semibold">Unit</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#27272A]">
                  {isLoadingMaster ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-500">
                        <Loader2 size={16} className="inline animate-spin mr-2" />
                        Loading master catalog…
                      </td>
                    </tr>
                  ) : masterItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-500 dark:text-[#A1A1AA]">
                        No master activity codes found.
                      </td>
                    </tr>
                  ) : (
                    masterItems.map((ac) => (
                      <tr key={ac.id} className="hover:bg-slate-50 dark:hover:bg-[#18181B]">
                        <td className="px-4 py-3 font-mono font-bold whitespace-nowrap">{ac.code}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {ac.codeType === 'STANDALONE' ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded-full">
                              <Tag size={10} /> Standalone
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-2 py-0.5 rounded-full">
                              <Layers size={10} /> Master BOQ
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800 dark:text-zinc-200">
                          {ac.description}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600 dark:text-[#A1A1AA]">
                          {ac.unit || '—'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMaster(ac);
                              setFormCode(ac.code);
                              setFormDescription(ac.description);
                              setFormUnit(ac.unit || '');
                              setFormError('');
                              setIsMasterModalOpen(true);
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 cursor-pointer"
                            title="Edit"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingMaster(ac)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="px-4 py-2.5 border-t border-slate-200 dark:border-[#27272A] bg-slate-50 dark:bg-[#18181B] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-[#A1A1AA]">
              <div className="flex items-center gap-2">
                <span>Rows:</span>
                <Select
                  size="sm"
                  value={masterLimit}
                  onChange={(e) => {
                    setMasterLimit(Number(e.target.value));
                    setMasterPage(1);
                  }}
                >
                  {[25, 50, 100, 200].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
                <span className="tabular-nums">
                  ({masterTotal.toLocaleString()} match{masterTotal !== 1 ? 'es' : ''})
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span className="mr-2 tabular-nums">
                  Page <strong>{masterPage}</strong> of <strong>{masterTotalPages}</strong>
                </span>
                <button
                  type="button"
                  disabled={masterPage <= 1}
                  onClick={() => setMasterPage(1)}
                  className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronsLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={masterPage <= 1}
                  onClick={() => setMasterPage((p) => Math.max(1, p - 1))}
                  className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={masterPage >= masterTotalPages}
                  onClick={() => setMasterPage((p) => Math.min(masterTotalPages, p + 1))}
                  className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight size={14} />
                </button>
                <button
                  type="button"
                  disabled={masterPage >= masterTotalPages}
                  onClick={() => setMasterPage(masterTotalPages)}
                  className="p-1 rounded border border-slate-300 dark:border-[#3F3F46] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronsRight size={14} />
                </button>
              </div>
            </div>
          </div>

          <SlidePanel
            open={isMasterModalOpen}
            onClose={() => setIsMasterModalOpen(false)}
            title={editingMaster ? 'Edit ERP Master Code' : 'Add ERP Master Code'}
            subtitle="Pure original 00-00-00-00 or standalone ERP code only (derived codes belong in Project Assignment)."
          >
            <form onSubmit={handleSaveMaster} className="flex flex-col gap-4">
              <FormErrorBanner message={formError} />
              <Input
                label="Activity Code"
                required
                disabled={Boolean(editingMaster)}
                value={formCode}
                onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                placeholder="e.g. 01-10-10-00 or ZIDLE"
                className="font-mono uppercase"
              />
              <Input
                label="Description"
                required
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="e.g. Excavation & Earthwork"
              />
              <Input
                label="Unit (Optional)"
                value={formUnit}
                onChange={(e) => setFormUnit(e.target.value)}
                placeholder="e.g. m3, m2, hrs"
                className="font-mono"
              />
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-200 dark:border-[#27272A]">
                <Button variant="outline" onClick={() => setIsMasterModalOpen(false)} disabled={isSubmittingMaster}>
                  Cancel
                </Button>
                <Button type="submit" variant="royal" isLoading={isSubmittingMaster}>
                  {editingMaster ? 'Update' : 'Save Master Code'}
                </Button>
              </div>
            </form>
          </SlidePanel>

          <ConfirmDialog
            open={Boolean(deletingMaster)}
            title="Delete Master Code"
            subtitle={deletingMaster ? `${deletingMaster.code} — ${deletingMaster.description}` : undefined}
            description="Only unused master codes can be deleted."
            confirmLabel="Delete"
            confirmVariant="danger"
            isProcessing={isDeletingMaster}
            onConfirm={handleConfirmDeleteMaster}
            onClose={() => setDeletingMaster(null)}
          />
        </>
      ) : (
        <SAProjectAssignmentTab
          projects={projects}
          selectedProjectId={selectedProjectId}
          selectedProject={selectedProject}
          onSelectProject={(id) => {
            setSelectedProjectId(id);
            const next = new URLSearchParams(searchParams);
            next.set('tab', 'projects');
            next.set('projectId', id);
            setSearchParams(next, { replace: true });
          }}
          uploadedByName={user?.fullName}
        />
      )}
    </div>
  );
}

// ── Project Assignment Sub-Component ─────────────────────────────────────────
function SAProjectAssignmentTab({
  projects,
  selectedProjectId,
  selectedProject,
  onSelectProject,
  uploadedByName,
}: {
  projects: ProjectOption[];
  selectedProjectId: string;
  selectedProject?: ProjectOption;
  onSelectProject: (id: string) => void;
  uploadedByName?: string;
}) {
  const { items, filtered, isLoading, search, setSearch, add, edit, setStatus, del, checkUnique, batchImport, refresh } =
    useActivityCodes(selectedProjectId || undefined);

  const [showMasterPicker, setShowMasterPicker] = useState(false);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showAddDerived, setShowAddDerived] = useState(false);
  const [editing, setEditing] = useState<ActivityCode | null>(null);
  const [deriveParent, setDeriveParent] = useState<ActivityCode | null>(null);

  // Official Derived Code (-01) form state
  const [derivedCode, setDerivedCode] = useState('');
  const [derivedDesc, setDerivedDesc] = useState('');
  const [derivedUnit, setDerivedUnit] = useState('');
  const [derivedErr, setDerivedErr] = useState('');
  const [isSavingDerived, setIsSavingDerived] = useState(false);

  const existingCodes = useMemo(() => new Set(items.map((i) => i.code.toUpperCase())), [items]);
  const projectLabel = selectedProject ? `${selectedProject.projectCode} — ${selectedProject.projectName}` : '';

  const stats = useMemo(() => {
    const derivedOfficial = items.filter(
      (i) => i.source !== 'SITE_CUSTOM' && extractBaseCode(i.code).isDerived
    ).length;
    const siteCustom = items.filter((i) => i.source === 'SITE_CUSTOM').length;
    const inactive = items.filter((i) => i.status === 'inactive').length;
    return { total: items.length, derivedOfficial, siteCustom, inactive };
  }, [items]);

  const handleAssignFromMaster = async (pickerItems: MasterPickerItem[]) => {
    await batchImport(
      pickerItems.map((p) => ({ id: p.id, code: p.code, description: p.description, unit: p.unit }))
    );
  };

  const handleCreateOfficialDerived = async (e: React.FormEvent) => {
    e.preventDefault();
    setDerivedErr('');
    if (!derivedCode.trim() || !derivedDesc.trim()) {
      setDerivedErr('Code and description are required.');
      return;
    }
    setIsSavingDerived(true);
    try {
      await add({
        code: derivedCode.trim().toUpperCase(),
        description: derivedDesc.trim(),
        unit: derivedUnit.trim() || null,
        asOfficial: true,
      });
      setShowAddDerived(false);
      setDerivedCode('');
      setDerivedDesc('');
      setDerivedUnit('');
    } catch (err: any) {
      setDerivedErr(err?.message || 'Failed to add derived code.');
    } finally {
      setIsSavingDerived(false);
    }
  };

  if (showMasterPicker && selectedProjectId) {
    return (
      <div className="h-[calc(100vh-220px)] min-h-[500px] flex flex-col">
        <ActivityCodeImportView
          title={`Assign ERP Master Codes → ${projectLabel}`}
          onBack={() => setShowMasterPicker(false)}
          existingCodes={existingCodes}
          onImport={handleAssignFromMaster}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Project Selector Bar */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#121215] border border-slate-200 dark:border-[#27272A] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <Building2 size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="flex-1 max-w-md">
            <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-[#A1A1AA] mb-1">
              Selected Project Site
            </label>
            <Select
              value={selectedProjectId}
              onChange={(e) => onSelectProject(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" icon={<History size={14} />} onClick={() => setShowHistoryModal(true)}>
            History
          </Button>
          <Button
            variant="outline"
            icon={<Split size={14} />}
            onClick={() => {
              setDerivedErr('');
              setShowAddDerived(true);
            }}
          >
            Add Derived (-01)
          </Button>
          <Button variant="outline" icon={<Database size={14} />} onClick={() => setShowMasterPicker(true)}>
            Assign from Master
          </Button>
          <Button variant="primary" icon={<FileSpreadsheet size={14} />} onClick={() => setShowExcelModal(true)}>
            Import Excel
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Assigned', val: stats.total },
          { label: 'Derived (-01, Official)', val: stats.derivedOfficial },
          { label: 'Site Custom Subs', val: stats.siteCustom },
          { label: 'Inactive', val: stats.inactive },
        ].map((k) => (
          <div
            key={k.label}
            className="p-3.5 rounded-2xl bg-white dark:bg-[#121215] border border-slate-200 dark:border-[#27272A]"
          >
            <div className="text-xl font-bold tabular-nums">{k.val}</div>
            <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">{k.label}</div>
          </div>
        ))}
      </div>

      <SearchInput value={search} onChange={setSearch} placeholder="Search assigned codes in this project…" />

      {!selectedProjectId ? (
        <EmptyState message="Select a project above to view and assign activity codes." />
      ) : isLoading ? (
        <div className="py-16 text-center text-xs text-slate-500">
          <Loader2 size={16} className="inline animate-spin mr-2" /> Loading project activity codes…
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState message="No activity codes assigned to this project yet. Use Assign from Master or Import Excel." />
      ) : (
        <>
          <ActivityCodeTable
            data={filtered}
            onRowClick={(c) => setEditing(c)}
            onDerive={(p) => setDeriveParent(p)}
            search={search}
          />
          <ActivityCodeCardList
            data={filtered}
            onCardClick={(c) => setEditing(c)}
            onDerive={(p) => setDeriveParent(p)}
          />
        </>
      )}

      <ActivityCodeExcelImportModal
        isOpen={showExcelModal}
        onClose={() => setShowExcelModal(false)}
        projectId={selectedProjectId}
        projectLabel={projectLabel}
        uploadedByName={uploadedByName}
        title="Import Project Activity Codes (Excel)"
        onSuccess={() => refresh(true)}
      />

      <ActivityCodeImportHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        projectId={selectedProjectId}
        projectLabel={projectLabel}
      />

      <DeriveSubActivityModal
        isOpen={Boolean(deriveParent)}
        onClose={() => setDeriveParent(null)}
        parentActivity={deriveParent}
        existingActivities={items}
        onSubmit={async (data) => {
          await add(data);
        }}
      />

      <SlidePanel
        open={showAddDerived}
        onClose={() => setShowAddDerived(false)}
        title="Add Official Derived Code"
        subtitle={`Assigned to ${projectLabel} with exportMode = SELF (base 00-00-00-00 must exist in Master Catalog).`}
      >
        <form onSubmit={handleCreateOfficialDerived} className="flex flex-col gap-4">
          <FormErrorBanner message={derivedErr} />
          <Input
            label="Derived Activity Code"
            required
            value={derivedCode}
            onChange={(e) => setDerivedCode(e.target.value.toUpperCase())}
            placeholder="e.g. 01-10-10-00-01"
            className="font-mono uppercase"
          />
          <Input
            label="Description"
            required
            value={derivedDesc}
            onChange={(e) => setDerivedDesc(e.target.value)}
            placeholder="e.g. Bulk Excavation - Sector A"
          />
          <Input
            label="Unit (Optional)"
            value={derivedUnit}
            onChange={(e) => setDerivedUnit(e.target.value)}
            placeholder="e.g. m3, m2, hrs"
            className="font-mono"
          />
          <div className="flex justify-end gap-2 pt-4 border-t border-slate-200 dark:border-[#27272A]">
            <Button variant="outline" onClick={() => setShowAddDerived(false)} disabled={isSavingDerived}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSavingDerived}>
              Assign to Project
            </Button>
          </div>
        </form>
      </SlidePanel>

      <SlidePanel open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit project activity code">
        <ActivityCodeForm
          activityCode={editing}
          allowCodeEdit
          onSave={async (data) => {
            if (editing) await edit(editing.id, data);
            setEditing(null);
          }}
          onDelete={async (id) => {
            await del(id);
            setEditing(null);
          }}
          onToggleStatus={setStatus}
          onCancel={() => setEditing(null)}
          checkUnique={checkUnique}
        />
      </SlidePanel>
    </div>
  );
}
