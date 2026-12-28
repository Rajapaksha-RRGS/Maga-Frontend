/**
 * SAEquipmentPage.tsx — Super Admin: Global Equipment Master
 *
 * Central Corporate Machinery & Equipment Catalog (MF_G_EQUIPMENT).
 * Allows Super Admin to view the entire corporate fleet across all depots and sites,
 * register new equipment, and track current project deployment.
 */
import { useState, useEffect, useMemo } from 'react';
import {
  Wrench,
  Plus,
  Search,
  CheckCircle2,
  Building2,
  UploadCloud,
  GitMerge,
  Pencil,
  X,
} from 'lucide-react';
import api from '../../config/api';
import { toast } from '../../context/ToastContext';
import SACsvImportModal from '../../components/SACsvImportModal';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import Input from '../../components/Input';
import SlidePanel from '../../components/SlidePanel';
import FormErrorBanner from '../../components/FormErrorBanner';

const EQ_SAMPLE_HEADERS = [
  'standardEquipmentNumber',
  'equipmentName',
  'condition',
  'unit',
  'minimumUtilization',
  'dailyRate',
  'costRate',
  'vehicleNo',
  'businessPartner',
  'currentWorkingProject',
];
const EQ_SAMPLE_DATA = [
  {
    standardEquipmentNumber: 'MACM0075',
    equipmentName: 'AIR COMPRESSOR INGERSOLL RAND',
    condition: 'DRY',
    unit: 'Hrs',
    minimumUtilization: '0',
    dailyRate: '12000',
    costRate: '12000',
    vehicleNo: 'MACM0075',
    businessPartner: 'BP1002885',
    currentWorkingProject: '531',
  },
  {
    standardEquipmentNumber: 'MEXC0012',
    equipmentName: 'EXCAVATOR CAT 320D',
    condition: 'DRY',
    unit: 'Hrs',
    minimumUtilization: '125',
    dailyRate: '45000',
    costRate: '45000',
    vehicleNo: 'CAT 320D',
    businessPartner: 'BP1002885',
    currentWorkingProject: '531',
  },
];
const EQ_REQUIRED_FIELDS = ['standardEquipmentNumber', 'equipmentName'];

interface CorporateEquipmentItem {
  id: string;
  standardEquipmentNumber: string;
  equipmentName: string;
  condition: string;
  unit: string;
  costRate?: number | null;
  dailyRate?: number | null;
  vehicleNo?: string;
  type?: string;
  status: string;
  currentProjectId?: string | null;
  currentProject?: { id: string; projectCode: string; projectName: string } | null;
}

interface ProjectOption {
  id: string;
  projectCode: string;
  projectName: string;
}

export default function SAEquipmentPage() {
  const [equipmentList, setEquipmentList] = useState<CorporateEquipmentItem[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [codeFilter, setCodeFilter] = useState('');
  const [descriptionFilter, setDescriptionFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [conditionFilter, setConditionFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');
  const [rateFilter, setRateFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [error, setError] = useState<string | null>(null);

  // Add Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const [formNumber, setFormNumber] = useState('');
  const [formName, setFormName] = useState('');
  const [formCondition, setFormCondition] = useState('DRY');
  const [formUnit, setFormUnit] = useState('Hrs');
  const [formCostRate, setFormCostRate] = useState('');
  const [formDailyRate, setFormDailyRate] = useState('');
  const [formVehicleNo, setFormVehicleNo] = useState('');
  const [formType, setFormType] = useState('Heavy Machinery');
  const [formProject, setFormProject] = useState('');

  // Transfer Modal State
  const [transferTarget, setTransferTarget] = useState<CorporateEquipmentItem | null>(null);
  const [transferProject, setTransferProject] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [transferRemarks, setTransferRemarks] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferError, setTransferError] = useState('');

  // Edit Equipment Modal State
  const [editingEquipment, setEditingEquipment] = useState<CorporateEquipmentItem | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [editError, setEditError] = useState('');

  const [editNumber, setEditNumber] = useState('');
  const [editName, setEditName] = useState('');
  const [editCondition, setEditCondition] = useState('DRY');
  const [editUnit, setEditUnit] = useState('Hrs');
  const [editCostRate, setEditCostRate] = useState('');
  const [editDailyRate, setEditDailyRate] = useState('');
  const [editVehicleNo, setEditVehicleNo] = useState('');
  const [editType, setEditType] = useState('Heavy Machinery');
  const [editStatus, setEditStatus] = useState('active');

  const openEditModal = (eq: CorporateEquipmentItem) => {
    setEditingEquipment(eq);
    setEditNumber(eq.standardEquipmentNumber || '');
    setEditName(eq.equipmentName || '');
    setEditCondition(eq.condition || 'DRY');
    setEditUnit(eq.unit || 'Hrs');
    setEditCostRate(eq.costRate != null ? String(eq.costRate) : '');
    setEditDailyRate(eq.dailyRate != null ? String(eq.dailyRate) : '');
    setEditVehicleNo(eq.vehicleNo || '');
    setEditType(eq.type || 'Heavy Machinery');
    setEditStatus(eq.status || 'active');
    setEditError('');
    setIsEditModalOpen(true);
  };

  const handleUpdateEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEquipment) return;
    if (!editNumber.trim()) {
      setEditError('Equipment Code is required');
      return;
    }
    setIsUpdating(true);
    setEditError('');
    try {
      const res = await api.put(`/corporate/equipment/${editingEquipment.id}`, {
        standardEquipmentNumber: editNumber.trim().toUpperCase(),
        equipmentName: editName.trim() || editNumber.trim().toUpperCase(),
        condition: editCondition,
        unit: editUnit,
        costRate: editCostRate.trim() !== '' && !isNaN(parseFloat(editCostRate)) ? parseFloat(editCostRate) : null,
        dailyRate: editDailyRate.trim() !== '' && !isNaN(parseFloat(editDailyRate)) ? parseFloat(editDailyRate) : null,
        vehicleNo: editVehicleNo.trim() ? editVehicleNo.trim().toUpperCase() : null,
        type: editType || null,
        status: editStatus,
      });

      if (res.data?.equipment) {
        setEquipmentList((prev) =>
          prev.map((item) => (item.id === editingEquipment.id ? { ...item, ...res.data.equipment } : item))
        );
      }
      toast.success(`Equipment ${editNumber.trim().toUpperCase()} updated.`, { title: 'Updated' });
      setIsEditModalOpen(false);
      setEditingEquipment(null);
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Failed to update equipment';
      setEditError(msg);
      toast.error(msg);
    } finally {
      setIsUpdating(false);
    }
  };

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [eqRes, projRes] = await Promise.all([
        api.get('/corporate/equipment'),
        api.get('/tenants'),
      ]);
      setEquipmentList(eqRes.data?.items ?? []);
      setProjects(projRes.data ?? []);
    } catch {
      const msg = 'Failed to load global equipment.';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formNumber.trim()) {
      setFormError('Equipment Number is required');
      return;
    }
    setIsSubmitting(true);
    setFormError('');
    try {
      const selectedProj = projects.find((p) => p.id === formProject || p.projectCode === formProject);
      await api.post('/corporate/equipment', {
        standardEquipmentNumber: formNumber.trim().toUpperCase(),
        equipmentName: formName.trim() || formNumber.trim().toUpperCase(),
        condition: formCondition,
        unit: formUnit,
        costRate: formCostRate.trim() !== '' && !isNaN(parseFloat(formCostRate)) ? parseFloat(formCostRate) : undefined,
        dailyRate: formDailyRate.trim() !== '' && !isNaN(parseFloat(formDailyRate)) ? parseFloat(formDailyRate) : undefined,
        vehicleNo: formVehicleNo.trim() || undefined,
        type: formType || undefined,
        currentProjectId: selectedProj ? selectedProj.id : (formProject || undefined),
      });
      toast.success(`Equipment ${formNumber.trim().toUpperCase()} created.`, { title: 'Saved' });
      setIsModalOpen(false);
      setFormNumber('');
      setFormName('');
      setFormVehicleNo('');
      setFormCostRate('');
      setFormDailyRate('');
      setFormProject('');
      await loadData();
    } catch (err: any) {
      const msg = err.message || 'Failed to create equipment';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    setIsTransferring(true);
    setTransferError('');
    try {
      await api.post('/corporate/equipment/transfer', {
        corporateEquipmentId: transferTarget.id,
        toProjectId: transferProject || null,
        startDate: transferDate,
        remarks: transferRemarks.trim() || undefined,
      });
      toast.success(`Transfer completed for ${transferTarget.standardEquipmentNumber}.`, { title: 'Transferred' });
      setTransferTarget(null);
      setTransferRemarks('');
      await loadData();
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Failed to transfer equipment';
      setTransferError(msg);
      toast.error(msg);
    } finally {
      setIsTransferring(false);
    }
  };

  // Derive filter option lists from loaded fleet data so legacy/imported casing
  // differences (e.g. "km" vs "Km") collapse into a single option, and rows with
  // missing type values remain reachable via the "General Plant" bucket.
  const { typeOptions, hasUntyped, conditionOptions, unitOptions, locationOptions, statusOptions } = useMemo(() => {
    const typeSet = new Set<string>();
    let untyped = false;
    const condMap = new Map<string, string>();
    const unitMap = new Map<string, string>();
    const locMap = new Map<string, string>();
    const statusMap = new Map<string, string>([
      ['active', 'Active'],
      ['inactive', 'Inactive'],
    ]);

    projects.forEach((p) => {
      if (p.projectCode) locMap.set(p.projectCode, p.projectName || p.projectCode);
    });

    equipmentList.forEach((eq) => {
      const trimmedType = eq.type?.trim();
      if (trimmedType) typeSet.add(trimmedType);
      else untyped = true;

      const cond = eq.condition?.trim();
      if (cond) {
        const key = cond.toUpperCase();
        if (!condMap.has(key)) condMap.set(key, key);
      }

      const unit = eq.unit?.trim();
      if (unit) {
        const key = unit.toLowerCase();
        if (!unitMap.has(key)) unitMap.set(key, unit);
      }

      if (eq.currentProject?.projectCode && !locMap.has(eq.currentProject.projectCode)) {
        locMap.set(eq.currentProject.projectCode, eq.currentProject.projectName || eq.currentProject.projectCode);
      }

      const status = eq.status?.trim();
      if (status) {
        const key = status.toLowerCase();
        if (!statusMap.has(key)) {
          statusMap.set(key, status.charAt(0).toUpperCase() + status.slice(1));
        }
      }
    });

    return {
      typeOptions: Array.from(typeSet).sort((a, b) => a.localeCompare(b)),
      hasUntyped: untyped,
      conditionOptions: Array.from(condMap.entries())
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      unitOptions: Array.from(unitMap.entries())
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      locationOptions: Array.from(locMap.entries())
        .map(([code, name]) => ({ code, name }))
        .sort((a, b) => a.code.localeCompare(b.code)),
      statusOptions: Array.from(statusMap.entries()).map(([value, label]) => ({ value, label })),
    };
  }, [equipmentList, projects]);

  const activeFilterCount = [
    codeFilter.trim() !== '',
    descriptionFilter.trim() !== '',
    typeFilter !== 'all',
    conditionFilter !== 'all',
    unitFilter !== 'all',
    rateFilter !== 'all',
    locationFilter !== 'all',
    statusFilter !== 'all',
  ].filter(Boolean).length;

  const clearAllFilters = () => {
    setCodeFilter('');
    setDescriptionFilter('');
    setTypeFilter('all');
    setConditionFilter('all');
    setUnitFilter('all');
    setRateFilter('all');
    setLocationFilter('all');
    setStatusFilter('all');
  };

  const filtered = useMemo(() => {
    const codeQ = codeFilter.trim().toLowerCase();
    const descQ = descriptionFilter.trim().toLowerCase();

    return equipmentList.filter((eq) => {
      const matchCode =
        !codeQ ||
        (eq.standardEquipmentNumber || '').toLowerCase().includes(codeQ) ||
        (eq.vehicleNo || '').toLowerCase().includes(codeQ);
      const matchDesc =
        !descQ ||
        (eq.equipmentName || '').toLowerCase().includes(descQ);
      const trimmedType = eq.type?.trim() || '';
      const matchType =
        typeFilter === 'all' ||
        (typeFilter === '__none__' ? trimmedType === '' : trimmedType === typeFilter);
      const matchCondition =
        conditionFilter === 'all' ||
        (eq.condition || '').trim().toUpperCase() === conditionFilter;
      const matchUnit =
        unitFilter === 'all' ||
        (eq.unit || '').trim().toLowerCase() === unitFilter;
      const hasRate = eq.costRate != null && !Number.isNaN(Number(eq.costRate));
      const matchRate =
        rateFilter === 'all' ||
        (rateFilter === 'has_rate' ? hasRate : !hasRate);
      const eqLocationCode = eq.currentProject?.projectCode || '';
      const matchLocation =
        locationFilter === 'all' ||
        (locationFilter === 'central_yard' ? !eqLocationCode : eqLocationCode === locationFilter);
      const matchStatus =
        statusFilter === 'all' ||
        (eq.status || '').trim().toLowerCase() === statusFilter;

      return (
        matchCode &&
        matchDesc &&
        matchType &&
        matchCondition &&
        matchUnit &&
        matchRate &&
        matchLocation &&
        matchStatus
      );
    });
  }, [
    equipmentList,
    codeFilter,
    descriptionFilter,
    typeFilter,
    conditionFilter,
    unitFilter,
    rateFilter,
    locationFilter,
    statusFilter,
  ]);

  const filterSelectClass = (isActive: boolean) =>
    `w-full h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
      isActive
        ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
        : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-700 dark:text-zinc-200'
    }`;

  const filterInputClass = (isActive: boolean) =>
    `w-full h-8 text-xs rounded-lg border transition-colors focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
      isActive
        ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
        : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-800 dark:text-zinc-100 placeholder:text-slate-400'
    }`;

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Global Equipment Master"
        subtitle="Head Office central machinery & plant register"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Equipment' }]}
        actions={
          <>
            <Button
              id="sa-eq-import-csv-btn"
              variant="royal-outline"
              icon={<UploadCloud size={15} className="text-[#C9A84C]" />}
              onClick={() => setIsCsvModalOpen(true)}
            >
              Import CSV
            </Button>
            <Button
              variant="royal"
              icon={<Plus size={15} />}
              onClick={() => {
                setIsModalOpen(true);
                setFormError('');
              }}
            >
              Add Global Equipment
            </Button>
          </>
        }
      />

      <FormErrorBanner message={error} />

      {/* Table with In-Header Column Filters */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-230px)] min-h-[380px]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-violet-50/95 dark:bg-violet-500/10 backdrop-blur-xs z-10">
              <tr className="border-b border-violet-100 dark:border-obsidian-700 bg-violet-50/90 dark:bg-violet-500/10">
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Equip Code / Reg</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Description</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Type / Condition</th>
                <th className="px-4 py-2.5 text-center text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Unit</th>
                <th className="px-4 py-2.5 text-right text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Cost Rate (LKR)</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Current Location</th>
                <th className="px-4 py-2.5 text-center text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Status</th>
                <th className="px-4 py-2.5 text-right text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Actions</th>
              </tr>
              <tr className="border-b border-violet-200/80 dark:border-obsidian-700 bg-white/95 dark:bg-obsidian-900/95">
                <th className="px-3 py-2 text-left font-normal">
                  <div className="relative min-w-[140px]">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none" />
                    <input
                      type="text"
                      aria-label="Filter by equipment code or registration number"
                      placeholder="Code or Reg…"
                      value={codeFilter}
                      onChange={(e) => setCodeFilter(e.target.value)}
                      className={`${filterInputClass(codeFilter.trim() !== '')} pl-7 pr-2`}
                    />
                  </div>
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <input
                    type="text"
                    aria-label="Filter by equipment description"
                    placeholder="Description…"
                    value={descriptionFilter}
                    onChange={(e) => setDescriptionFilter(e.target.value)}
                    className={`${filterInputClass(descriptionFilter.trim() !== '')} min-w-[140px] px-2.5`}
                  />
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <div className="flex items-center gap-1.5 min-w-[195px]">
                    <select
                      aria-label="Filter by equipment type"
                      value={typeFilter}
                      onChange={(e) => setTypeFilter(e.target.value)}
                      className={`${filterSelectClass(typeFilter !== 'all')} min-w-[115px]`}
                    >
                      <option value="all">All Types</option>
                      {typeOptions.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                      {hasUntyped && <option value="__none__">General Plant</option>}
                    </select>
                    <select
                      aria-label="Filter by equipment condition"
                      value={conditionFilter}
                      onChange={(e) => setConditionFilter(e.target.value)}
                      className={`${filterSelectClass(conditionFilter !== 'all')} w-[88px] shrink-0`}
                    >
                      <option value="all">All Cond.</option>
                      {conditionOptions.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </th>
                <th className="px-3 py-2 text-center font-normal">
                  <select
                    aria-label="Filter by meter unit"
                    value={unitFilter}
                    onChange={(e) => setUnitFilter(e.target.value)}
                    className={`${filterSelectClass(unitFilter !== 'all')} min-w-[85px]`}
                  >
                    <option value="all">All Units</option>
                    {unitOptions.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 text-right font-normal">
                  <select
                    aria-label="Filter by cost rate availability"
                    value={rateFilter}
                    onChange={(e) => setRateFilter(e.target.value)}
                    className={`${filterSelectClass(rateFilter !== 'all')} min-w-[95px]`}
                  >
                    <option value="all">All Rates</option>
                    <option value="has_rate">Has Rate</option>
                    <option value="no_rate">No Rate</option>
                  </select>
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <select
                    aria-label="Filter by current location"
                    value={locationFilter}
                    onChange={(e) => setLocationFilter(e.target.value)}
                    className={`${filterSelectClass(locationFilter !== 'all')} min-w-[135px]`}
                  >
                    <option value="all">All Locations</option>
                    <option value="central_yard">Central Yard</option>
                    {locationOptions.map((loc) => (
                      <option key={loc.code} value={loc.code}>
                        {loc.code} — {loc.name}
                      </option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 text-center font-normal">
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className={`${filterSelectClass(statusFilter !== 'all')} min-w-[95px]`}
                  >
                    <option value="all">All Status</option>
                    {statusOptions.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 text-right font-normal">
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 transition-colors cursor-pointer whitespace-nowrap"
                      title="Clear all column filters"
                    >
                      <X size={12} />
                      Clear ({activeFilterCount})
                    </button>
                  )}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-50">
              {isLoading ? (
                [...Array(6)].map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-28" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-36" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-12" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-12" /></td>
                    <td className="px-4 py-3" />
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-sm text-slate-400 dark:text-zinc-400">
                    <p>
                      {activeFilterCount > 0
                        ? 'No corporate equipment matches the current filters.'
                        : 'No corporate equipment found.'}
                    </p>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-violet-700 dark:text-violet-400 bg-violet-50 dark:bg-violet-500/10 hover:bg-violet-100 dark:hover:bg-violet-500/25 border border-violet-200 dark:border-violet-500/30 transition-colors cursor-pointer"
                      >
                        <X size={12} />
                        Clear all filters
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((eq) => (
                  <tr key={eq.id} className="hover:bg-violet-50/30 dark:hover:bg-violet-500/15 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded font-semibold">
                          {eq.standardEquipmentNumber}
                        </span>
                        {eq.vehicleNo && (
                          <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-400">
                            {eq.vehicleNo}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800 dark:text-zinc-100">{eq.equipmentName}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-zinc-400">
                      <span>{eq.type || 'General Plant'}</span>
                      <span className="ml-2 font-mono text-[10px] bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 px-1 py-0.2 rounded text-slate-600 dark:text-zinc-300">
                        {eq.condition}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-xs font-mono text-slate-600 dark:text-zinc-300">
                      {eq.unit}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-medium text-slate-700 dark:text-zinc-200 tabular-nums">
                      {eq.costRate != null ? Number(eq.costRate).toLocaleString('en-LK', { minimumFractionDigits: 2 }) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {eq.currentProject ? (
                        <span className="inline-flex items-center gap-1 bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded font-semibold text-[11px]" title={eq.currentProject.projectName}>
                          <Building2 size={11} /> {eq.currentProject.projectCode}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Central Yard
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {eq.status === 'active' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full">
                          <CheckCircle2 size={10} /> Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 px-2 py-0.5 rounded-full">
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        <button
                          type="button"
                          onClick={() => openEditModal(eq)}
                          className="p-1 rounded text-slate-400 dark:text-zinc-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-violet-500/15 transition-colors cursor-pointer"
                          title="Edit Equipment Details"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTransferTarget(eq);
                            setTransferError('');
                            setTransferProject(eq.currentProjectId ? '' : (projects[0]?.id || ''));
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:text-violet-900 bg-violet-50 dark:bg-violet-500/10 hover:bg-violet-100 dark:hover:bg-violet-500/25 border border-violet-200 dark:border-violet-500/30 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                          title="Transfer to another project or yard"
                        >
                          <GitMerge size={12} className="text-[#C9A84C]" />
                          <span>Transfer</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!isLoading && equipmentList.length > 0 && (
          <div className="px-4 py-2.5 border-t border-violet-50 dark:border-obsidian-700 bg-violet-50/30 dark:bg-violet-500/10 shrink-0">
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              {activeFilterCount > 0
                ? `Showing ${filtered.length} of ${equipmentList.length} equipment unit${equipmentList.length !== 1 ? 's' : ''}`
                : `${equipmentList.length} equipment unit${equipmentList.length !== 1 ? 's' : ''} in fleet`}
            </p>
          </div>
        )}
      </div>

      {/* ── Add Global Equipment Modal ─────────────────────────────────── */}
      <SlidePanel
        open={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Add Global Equipment (MF_G_EQUIPMENT)"
        subtitle="Register a machine or vehicle in the central Head Office fleet."
        icon={<Wrench size={18} />}
      >
        <form onSubmit={handleCreateEquipment} className="space-y-4">
          <FormErrorBanner message={formError} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Equipment Code"
              required
              type="text"
              placeholder="e.g. MEXC0015"
              value={formNumber}
              onChange={(e) => setFormNumber(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
            <Input
              label="Vehicle / Reg No"
              type="text"
              placeholder="e.g. WP-SP-4821"
              value={formVehicleNo}
              onChange={(e) => setFormVehicleNo(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
          </div>

          <Input
            label="Equipment Name / Model"
            required
            type="text"
            placeholder="e.g. CAT 320D Hydraulic Excavator"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Category Type"
              value={formType}
              onChange={(e) => setFormType(e.target.value)}
            >
              <option value="Heavy Machinery">Heavy Machinery</option>
              <option value="Earthmoving">Earthmoving</option>
              <option value="Compaction">Compaction</option>
              <option value="Transport">Transport</option>
              <option value="Concrete">Concrete</option>
              <option value="Crane">Crane</option>
              <option value="Power">Power/Generator</option>
            </Select>

            <Select
              label="Condition"
              value={formCondition}
              onChange={(e) => setFormCondition(e.target.value)}
            >
              <option value="DRY">DRY (No Fuel)</option>
              <option value="WET">WET (With Fuel)</option>
            </Select>

            <Select
              label="Meter Unit"
              value={formUnit}
              onChange={(e) => setFormUnit(e.target.value)}
            >
              <option value="Hrs">Hrs</option>
              <option value="km">km</option>
              <option value="Days">Days</option>
              <option value="mth">mth</option>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Cost Rate (LKR) — Optional"
              type="number"
              step="0.01"
              placeholder="e.g. 15000 (Optional)"
              value={formCostRate}
              onChange={(e) => setFormCostRate(e.target.value)}
              className="font-mono"
            />
            <Input
              label="Daily / Base Rate (LKR) — Optional"
              type="number"
              step="0.01"
              placeholder="e.g. 20000 (Optional)"
              value={formDailyRate}
              onChange={(e) => setFormDailyRate(e.target.value)}
              className="font-mono"
            />
          </div>

          <Select
            label="Current Location / Deployment (Optional)"
            value={formProject}
            onChange={(e) => setFormProject(e.target.value)}
          >
            <option value="">Central Equipment Yard / Depot</option>
            {projects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.projectCode} - {proj.projectName}
              </option>
            ))}
          </Select>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button variant="outline" onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="royal"
              isLoading={isSubmitting}
              loadingText="Registering…"
            >
              Register Equipment
            </Button>
          </div>
        </form>
      </SlidePanel>

      {/* ── Edit Global Equipment Modal ─────────────────────────────────── */}
      <SlidePanel
        open={Boolean(isEditModalOpen && editingEquipment)}
        onClose={() => setIsEditModalOpen(false)}
        title={`Edit Global Equipment${editingEquipment ? ` — ${editingEquipment.standardEquipmentNumber}` : ''}`}
        subtitle="Update central fleet specifications, rates, and condition."
        icon={<Wrench size={18} />}
      >
        <form onSubmit={handleUpdateEquipment} className="space-y-4">
          <FormErrorBanner message={editError} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Equipment Code"
              required
              type="text"
              value={editNumber}
              onChange={(e) => setEditNumber(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
            <Input
              label="Vehicle / Reg No"
              type="text"
              value={editVehicleNo}
              onChange={(e) => setEditVehicleNo(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
          </div>

          <Input
            label="Equipment Name / Model"
            required
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Category Type"
              value={editType}
              onChange={(e) => setEditType(e.target.value)}
            >
              <option value="Heavy Machinery">Heavy Machinery</option>
              <option value="Earthmoving">Earthmoving</option>
              <option value="Compaction">Compaction</option>
              <option value="Transport">Transport</option>
              <option value="Concrete">Concrete</option>
              <option value="Crane">Crane</option>
              <option value="Power">Power/Generator</option>
            </Select>

            <Select
              label="Condition"
              value={editCondition}
              onChange={(e) => setEditCondition(e.target.value)}
            >
              <option value="DRY">DRY (No Fuel)</option>
              <option value="WET">WET (With Fuel)</option>
            </Select>

            <Select
              label="Meter Unit"
              value={editUnit}
              onChange={(e) => setEditUnit(e.target.value)}
            >
              <option value="Hrs">Hrs (Operating Hours)</option>
              <option value="Km">Km (Kilometers)</option>
              <option value="Days">Days (Calendar Days)</option>
              <option value="Month">Month (Monthly Rate)</option>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Internal Cost Rate (LKR)"
              type="number"
              step="0.01"
              placeholder="0.00"
              value={editCostRate}
              onChange={(e) => setEditCostRate(e.target.value)}
              className="font-mono"
            />
            <Input
              label="Daily Billing Rate (LKR)"
              type="number"
              step="0.01"
              placeholder="0.00"
              value={editDailyRate}
              onChange={(e) => setEditDailyRate(e.target.value)}
              className="font-mono"
            />
          </div>

          <Select
            label="Status"
            value={editStatus}
            onChange={(e) => setEditStatus(e.target.value)}
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive / Decommissioned</option>
          </Select>

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button variant="outline" onClick={() => setIsEditModalOpen(false)} disabled={isUpdating}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="royal"
              isLoading={isUpdating}
              loadingText="Saving…"
            >
              Save Changes
            </Button>
          </div>
        </form>
      </SlidePanel>

      {/* ── Universal CSV Import Modal ──────────────────────────────── */}
      <SACsvImportModal
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        title="Import Corporate Equipment via CSV"
        entityName="Equipment"
        endpoint="/corporate/equipment/bulk-import"
        sampleHeaders={EQ_SAMPLE_HEADERS}
        sampleData={EQ_SAMPLE_DATA}
        requiredFields={EQ_REQUIRED_FIELDS}
        columnLabels={{
          standardEquipmentNumber: 'Standard Equipment Number',
          equipmentName: 'Equipment Name / Model',
          condition: 'Condition (DRY / WET)',
          unit: 'Meter Unit (Hrs, km, Days)',
          minimumUtilization: 'Min Utilization',
          dailyRate: 'Daily Rate (LKR)',
          costRate: 'Cost Rate (LKR)',
          vehicleNo: 'Vehicle / Registration No',
          businessPartner: 'Business Partner Code',
          currentWorkingProject: 'Current Working Project / Subdomain (e.g. 531, PRJ531, or ALL)',
        }}
        onSuccess={() => {
          loadData();
        }}
      />

      {/* ── Transfer Quick Modal ────────────────────────────────────── */}
      <SlidePanel
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        title="Transfer Fleet Asset"
        subtitle={
          transferTarget
            ? `Relocate ${transferTarget.standardEquipmentNumber} (${transferTarget.equipmentName}) to a new site or central yard.`
            : undefined
        }
        icon={<GitMerge size={18} />}
      >
        {transferTarget && (
          <form onSubmit={handleExecuteTransfer} className="space-y-4">
            <FormErrorBanner message={transferError} />

            {/* Current Location Info */}
            <div className="p-3 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl text-xs space-y-1">
              <span className="text-slate-600 dark:text-zinc-300 font-medium">Current Deployment:</span>
              <div className="font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                <Building2 size={13} className="text-violet-700 dark:text-violet-400" />
                {transferTarget.currentProject
                  ? `${transferTarget.currentProject.projectCode} - ${transferTarget.currentProject.projectName}`
                  : 'Central Equipment Yard / Depot'}
              </div>
            </div>

            <Select
              label="Destination Project / Yard"
              required
              value={transferProject}
              onChange={(e) => setTransferProject(e.target.value)}
              hint="Selecting Central Yard will release the machine from its current active site."
            >
              <option value="">
                Central Equipment Yard / Depot (Release from Site)
              </option>
              <optgroup label="Active Construction Projects">
                {projects
                  .filter((p) => p.id !== transferTarget.currentProjectId)
                  .map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.projectCode} - {proj.projectName}
                    </option>
                  ))}
              </optgroup>
            </Select>

            <Input
              label="Effective Movement Date"
              required
              type="date"
              value={transferDate}
              onChange={(e) => setTransferDate(e.target.value)}
              className="font-mono"
            />

            <Input
              label="Remarks / Dispatch Gate Pass (Optional)"
              type="text"
              placeholder="e.g. Transferred on Low-bed Trailer #42, Gate Pass #GP-891"
              value={transferRemarks}
              onChange={(e) => setTransferRemarks(e.target.value)}
            />

            <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
              <Button variant="outline" onClick={() => setTransferTarget(null)} disabled={isTransferring}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="royal"
                isLoading={isTransferring}
                loadingText="Processing Transfer…"
              >
                Execute Transfer
              </Button>
            </div>
          </form>
        )}
      </SlidePanel>
    </div>
  );
}
