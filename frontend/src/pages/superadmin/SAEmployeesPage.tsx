import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Users,
  Plus,
  Search,
  CheckCircle2,
  Building2,
  GitMerge,
  UploadCloud,
  Pencil,
  X,
  ScanSearch,
} from 'lucide-react';
import api from '../../config/api';
import { toast } from '../../context/ToastContext';
import SACsvImportModal from '../../components/SACsvImportModal';
import { TopUpErrorView } from '../../components/TopUpErrorView';
import { invalidateCrossSiteEmployeeCaches } from '../../features/supervisor/hooks/useSiteLaborPoolQueries';
import SearchableTradeGroupSelect from '../../components/SearchableTradeGroupSelect';
import SearchableTradeGroupFilter from '../../components/SearchableTradeGroupFilter';
import SearchablePartnerSelect from '../../components/SearchablePartnerSelect';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import ConstructionLottieLoader from '../../components/ConstructionLottieLoader';
import NicValidationField from '../../features/employees/components/NicValidationField';
import NicLookupModal from '../../features/employees/components/NicLookupModal';
import type { NicLookupResult } from '../../features/employees/services/employeeService';
import {
  TRADE_GROUP_TYPE_OPTIONS,
  type EmployeeTypeValue,
  type SkillLevelValue,
  normalizeEmployeeTypeClient,
  normalizeSkillLevelClient,
  isExternalEmployeeTypeClient,
  isTransferableEmployeeTypeClient,
  isPriceModelEmployeeTypeClient,
  formatEmployeeTypeLabel,
  normalizeNicClient,
  getCanonicalNicClient,
  isValidNicOrPassportClient,
} from '../../utils/employeeTypes';


const EMP_SAMPLE_HEADERS = [
  'employeeCode',
  'fullName',
  'nicNo',
  'tradeGroup',
  'dailyRate',
  'isOperator',
  'epfNo',
  'employeeType',
  'businessPartnerCode',
  'currentWorkingProject',
];
const EMP_SAMPLE_DATA: Record<string, string>[] = [
  {
    employeeCode: 'R8184',
    fullName: 'Piyasena PWM',
    nicNo: '921530170V',
    tradeGroup: 'Driver',
    dailyRate: '2500',
    isOperator: 'true',
    epfNo: '',
    employeeType: 'external',
    businessPartnerCode: 'BP1002885',
    currentWorkingProject: 'PRJ531',
  },
  {
    employeeCode: 'R8562',
    fullName: 'Vipula RA',
    nicNo: '672970342V',
    tradeGroup: 'Driver',
    dailyRate: '2500',
    isOperator: 'true',
    epfNo: '74493',
    employeeType: 'external',
    businessPartnerCode: 'BP1002885',
    currentWorkingProject: 'PRJ531',
  },
  {
    employeeCode: 'HI101',
    fullName: 'Kamal Perera',
    nicNo: '881234567V',
    tradeGroup: 'Mason',
    dailyRate: '1800',
    isOperator: 'false',
    epfNo: 'EPF-9021',
    employeeType: 'internal',
    businessPartnerCode: '',
    currentWorkingProject: 'PRJ001',
  },
  {
    employeeCode: 'HK030',
    fullName: 'Lab Helper HK030',
    nicNo: '961173612V',
    tradeGroup: 'Backlog Clearance',
    dailyRate: '1400',
    isOperator: 'false',
    epfNo: '',
    employeeType: 'external',
    businessPartnerCode: 'BP1020469',
    currentWorkingProject: '',
  },
];
const EMP_REQUIRED_FIELDS = ['employeeCode', 'fullName', 'nicNo', 'tradeGroup'];

interface CorporateEmployeeItem {
  id: string;
  employeeCode: string;
  fullName: string;
  nicNo: string;
  epfNo?: string;
  
  isOperator: boolean;
  status: string;
  tradeGroupId?: string;
  tradeGroup: string;
  tradeGroupCode?: string;
  employeeType: EmployeeTypeValue | string;
  skillLevel?: SkillLevelValue | string;
  businessPartnerId?: string | null;
  businessPartner: string;
  businessPartnerCode?: string;
  currentProjectId?: string | null;
  currentProject?: { id: string; projectCode: string; projectName: string } | null;
  activeProject?: { id: string; projectCode: string; projectName: string } | null;
  initialTransfer?: {
    id: string;
    toProjectId: string;
    toProjectCode?: string;
    startDate: string;
    endDate?: string | null;
    status: string;
  } | null;
  documentUrl?: string | null;
}

// Match backend getColomboTodayUtc() so date inputs default to Sri Lanka's calendar day even between 00:00–05:30 IST.
function getColomboTodayDateString(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

interface TradeGroupOption {
  id: string;
  code: string;
  name: string;
  employeeType?: EmployeeTypeValue | string;
  skillLevel?: SkillLevelValue | string;
  standardDailyRate?: number;
}

interface PartnerOption {
  id: string;
  code: string;
  name: string;
}

interface ProjectOption {
  id: string;
  projectCode: string;
  projectName: string;
}

const saEmployeeKeys = {
  employees: ['sa-corporate-employees'] as const,
  tradeGroups: ['sa-corporate-trade-groups'] as const,
  partners: ['sa-corporate-business-partners'] as const,
  projects: ['sa-tenants'] as const,
};

export default function SAEmployeesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [nicFilter, setNicFilter] = useState('');
  const [tradeGroupFilter, setTradeGroupFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [siteFilter, setSiteFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const employeesQuery = useQuery<CorporateEmployeeItem[]>({
    queryKey: saEmployeeKeys.employees,
    queryFn: async () => {
      const res = await api.get('/corporate/employees');
      return res.data?.items ?? [];
    },
    staleTime: 3 * 60 * 1000, // 3m: instant page switches without refetching
    gcTime: 15 * 60 * 1000,
  });

  const tradeGroupsQuery = useQuery<TradeGroupOption[]>({
    queryKey: saEmployeeKeys.tradeGroups,
    queryFn: async () => {
      const res = await api.get('/corporate/trade-groups');
      return res.data?.items ?? [];
    },
    staleTime: 10 * 60 * 1000, // 10m: master catalog
    gcTime: 15 * 60 * 1000,
  });

  const partnersQuery = useQuery<PartnerOption[]>({
    queryKey: saEmployeeKeys.partners,
    queryFn: async () => {
      const res = await api.get('/corporate/business-partners');
      return res.data?.items ?? [];
    },
    staleTime: 5 * 60 * 1000, // 5m: corporate business partners
    gcTime: 15 * 60 * 1000,
  });

  const projectsQuery = useQuery<ProjectOption[]>({
    queryKey: saEmployeeKeys.projects,
    queryFn: async () => {
      const res = await api.get('/tenants');
      return res.data ?? [];
    },
    staleTime: 10 * 60 * 1000, // 10m: project catalog
    gcTime: 15 * 60 * 1000,
  });

  const employees = employeesQuery.data ?? [];
  const tradeGroups = tradeGroupsQuery.data ?? [];
  const partners = partnersQuery.data ?? [];
  const projects = projectsQuery.data ?? [];

  const isLoading =
    employeesQuery.isLoading ||
    tradeGroupsQuery.isLoading ||
    partnersQuery.isLoading ||
    projectsQuery.isLoading;

  const firstQueryError =
    employeesQuery.error ||
    tradeGroupsQuery.error ||
    partnersQuery.error ||
    projectsQuery.error;
  const error = firstQueryError
    ? firstQueryError instanceof Error
      ? firstQueryError.message
      : 'Failed to load global employees.'
    : null;

  const refetchAll = () =>
    Promise.all([
      employeesQuery.refetch(),
      tradeGroupsQuery.refetch(),
      partnersQuery.refetch(),
      projectsQuery.refetch(),
    ]);

  // Add Employee Modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isNicLookupModalOpen, setIsNicLookupModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [addError, setAddError] = useState('');

  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formNic, setFormNic] = useState('');
  const [formEpf, setFormEpf] = useState('');
  const [formTradeGroupId, setFormTradeGroupId] = useState('');
  const [formDailyRate, setFormDailyRate] = useState('0');
  const [formIsOperator, setFormIsOperator] = useState(false);
  const [formPartnerId, setFormPartnerId] = useState('');
  const [formInitialProject, setFormInitialProject] = useState('');
  const [formEffectiveDate, setFormEffectiveDate] = useState(getColomboTodayDateString);
  const [addNicLookupResult, setAddNicLookupResult] = useState<NicLookupResult | null>(null);
  const [isAddNicChecking, setIsAddNicChecking] = useState(false);

  // Transfer Quick Modal
  const [transferTarget, setTransferTarget] = useState<CorporateEmployeeItem | null>(null);
  const [transferProject, setTransferProject] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [transferRemarks, setTransferRemarks] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferError, setTransferError] = useState('');

  // Edit Employee Modal State
  const [editingEmployee, setEditingEmployee] = useState<CorporateEmployeeItem | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [editError, setEditError] = useState('');

  const [editName, setEditName] = useState('');
  const [editNic, setEditNic] = useState('');
  const [editEpf, setEditEpf] = useState('');
  const [editTradeGroupId, setEditTradeGroupId] = useState('');
  const [editDailyRate, setEditDailyRate] = useState('1400');
  const [editIsOperator, setEditIsOperator] = useState(false);
  const [editPartnerId, setEditPartnerId] = useState('');
  const [editStatus, setEditStatus] = useState('active');
  const [editEffectiveDate, setEditEffectiveDate] = useState('');
  const [editNicLookupResult, setEditNicLookupResult] = useState<NicLookupResult | null>(null);
  const [isEditNicChecking, setIsEditNicChecking] = useState(false);

  const isAddNicBlocked = Boolean(
    addNicLookupResult &&
      (addNicLookupResult.registrationStatus === 'BLOCKED_INTERNAL' ||
        addNicLookupResult.registrationStatus === 'BLOCKED_SAME_SITE')
  );
  const isEditNicBlocked = Boolean(
    editNicLookupResult &&
      (editNicLookupResult.registrationStatus === 'BLOCKED_INTERNAL' ||
        editNicLookupResult.registrationStatus === 'BLOCKED_SAME_SITE')
  );

  const selectedAddTradeGroup = tradeGroups.find((tg) => tg.id === formTradeGroupId);
  const addDerivedType = normalizeEmployeeTypeClient(selectedAddTradeGroup?.employeeType);
  const addDerivedSkill = normalizeSkillLevelClient(selectedAddTradeGroup?.skillLevel);
  const isAddExternal = isExternalEmployeeTypeClient(addDerivedType);
  const isAddPriceModel = isPriceModelEmployeeTypeClient(addDerivedType);

  const selectedEditTradeGroup = tradeGroups.find((tg) => tg.id === editTradeGroupId);
  const editDerivedType = normalizeEmployeeTypeClient(selectedEditTradeGroup?.employeeType ?? editingEmployee?.employeeType);
  const editDerivedSkill = normalizeSkillLevelClient(selectedEditTradeGroup?.skillLevel ?? editingEmployee?.skillLevel);
  const isEditExternal = isExternalEmployeeTypeClient(editDerivedType);
  const isEditPriceModel = isPriceModelEmployeeTypeClient(editDerivedType);

  const openEditModal = (emp: CorporateEmployeeItem) => {
    setEditingEmployee(emp);
    setEditName(emp.fullName || '');
    setEditNic(emp.nicNo || '');
    setEditEpf(emp.epfNo || '');
    setEditTradeGroupId(emp.tradeGroupId || (tradeGroups.find(t => t.name === emp.tradeGroup)?.id || ''));
    
    setEditIsOperator(Boolean(emp.isOperator));
    setEditPartnerId(emp.businessPartnerId || (emp.businessPartnerCode ? (partners.find(p => p.code === emp.businessPartnerCode)?.id || '') : ''));
    setEditStatus(emp.status || 'active');
    setEditEffectiveDate(emp.initialTransfer?.startDate || '');
    setEditError('');
    setIsEditModalOpen(true);
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;
    const cleanEditNic = normalizeNicClient(editNic);
    if (!editName.trim() || !cleanEditNic) {
      setEditError('Full Name and NIC are required.');
      return;
    }
    if (!isValidNicOrPassportClient(cleanEditNic, true)) {
      setEditError('Invalid NIC / Passport format.');
      return;
    }
    // Rely on the live /employees/nic-lookup result when available so a stale cached
    // employee list (e.g. a worker recently resigned on another page) never blocks
    // re-registration with a false duplicate error or displays a re-hire warning as an error.
    if (isEditNicBlocked) {
      setEditError(
        editNicLookupResult?.message ||
          `NIC ${cleanEditNic} conflicts with an existing active employee record.`
      );
      return;
    }
    if (!editNicLookupResult) {
      const isEditInternal = isTransferableEmployeeTypeClient(editDerivedType);
      const editCanonicalNic = getCanonicalNicClient(cleanEditNic);
      const duplicateOwner = employees.find((emp) => {
        if (emp.id === editingEmployee.id) return false;
        if (emp.status === 'resigned') return false;
        if (getCanonicalNicClient(emp.nicNo) !== editCanonicalNic) return false;
        if (isEditInternal) return true;
        const empSiteId = emp.activeProject?.id || emp.currentProject?.id || null;
        const targetSiteId = editingEmployee.activeProject?.id || editingEmployee.currentProject?.id || null;
        return Boolean(targetSiteId && empSiteId === targetSiteId && emp.status === 'active');
      });
      if (duplicateOwner) {
        setEditError(
          `NIC ${cleanEditNic} is already registered to ${duplicateOwner.employeeCode} (${duplicateOwner.fullName}).`
        );
        return;
      }
    }
    if (!editTradeGroupId) {
      setEditError('Trade Group is strictly required.');
      return;
    }
    if (isEditExternal && !editPartnerId) {
      setEditError('Business Partner is required for Supply trade group employees.');
      return;
    }
    const initialTransferDateChanged = Boolean(
      editingEmployee.initialTransfer &&
        editEffectiveDate !== editingEmployee.initialTransfer.startDate
    );
    if (editingEmployee.initialTransfer && !editEffectiveDate) {
      setEditError('Initial Effective Date cannot be empty.');
      return;
    }

    setIsUpdating(true);
    setEditError('');
    try {
      const res = await api.put(`/corporate/employees/${editingEmployee.id}`, {
        fullName: editName.trim(),
        nicNo: editNic.trim().toUpperCase(),
        epfNo: editEpf.trim() ? editEpf.trim().toUpperCase() : null,
        tradeGroupId: editTradeGroupId,
        dailyRate: !isEditPriceModel && editDailyRate ? parseFloat(editDailyRate) : undefined,
        isOperator: editIsOperator,
        corporateBusinessPartnerId: isEditExternal ? editPartnerId : null,
        status: editStatus,
        ...(initialTransferDateChanged ? { initialEffectiveDate: editEffectiveDate } : {}),
      });

      if (res.data?.employee) {
        await invalidateCrossSiteEmployeeCaches(queryClient);
      }
      toast.success(`Employee ${editName.trim()} updated.`, { title: 'Updated' });
      setIsEditModalOpen(false);
      setEditingEmployee(null);
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Failed to update employee';
      setEditError(msg);
      toast.error(msg);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFormNic = normalizeNicClient(formNic);
    if (!formCode.trim() || !formName.trim() || !cleanFormNic) {
      setAddError('Employee Code, Full Name, and NIC No are required');
      return;
    }
    if (!isValidNicOrPassportClient(cleanFormNic, true)) {
      setAddError('Invalid NIC / Passport format.');
      return;
    }
    // Rely on the live /employees/nic-lookup result when available so a stale cached
    // employee list (e.g. a worker recently resigned at a site) never blocks re-registration
    // or renders the WARNING_REHIRE message inside the red error box. Backend enforces 409 on submit.
    if (isAddNicBlocked) {
      setAddError(
        addNicLookupResult?.message ||
          `NIC ${cleanFormNic} conflicts with an existing active employee record.`
      );
      return;
    }
    if (!addNicLookupResult) {
      const isAddInternal = isTransferableEmployeeTypeClient(addDerivedType);
      const addCanonicalNic = getCanonicalNicClient(cleanFormNic);
      const selectedTargetProj = projects.find(
        (p) => p.id === formInitialProject || p.projectCode === formInitialProject
      );
      const duplicateOwner = employees.find((emp) => {
        if (emp.status === 'resigned') return false;
        if (getCanonicalNicClient(emp.nicNo) !== addCanonicalNic) return false;
        if (isAddInternal) return true;
        const empSiteId = emp.activeProject?.id || emp.currentProject?.id || null;
        const targetSiteId = selectedTargetProj?.id || null;
        return Boolean(targetSiteId && empSiteId === targetSiteId && emp.status === 'active');
      });
      if (duplicateOwner) {
        setAddError(
          `NIC ${cleanFormNic} is already registered to ${duplicateOwner.employeeCode} (${duplicateOwner.fullName}).`
        );
        return;
      }
    }
    if (!formTradeGroupId) {
      setAddError('Trade Group is strictly required. Please select a valid Trade Group.');
      return;
    }
    if (isAddExternal && !formPartnerId) {
      setAddError('Please select a Business Partner for Supply trade group employee');
      return;
    }
    if (formInitialProject && !formEffectiveDate) {
      setAddError('Please select an Effective Date for the initial project assignment');
      return;
    }
    setIsSubmitting(true);
    setAddError('');
    try {
      const selectedProj = projects.find((p) => p.id === formInitialProject || p.projectCode === formInitialProject);
      await api.post('/corporate/employees', {
        employeeCode: formCode.trim().toUpperCase(),
        fullName: formName.trim(),
        nicNo: formNic.trim().toUpperCase(),
        epfNo: formEpf.trim() || undefined,
        tradeGroupId: formTradeGroupId,
        dailyRate: !isAddPriceModel && formDailyRate ? parseFloat(formDailyRate) : undefined,
        isOperator: formIsOperator,
        corporateBusinessPartnerId: isAddExternal ? formPartnerId : null,
        currentProjectId: selectedProj ? selectedProj.id : (formInitialProject || undefined),
        effectiveDate: formInitialProject ? formEffectiveDate : undefined,
      });
      toast.success(`Employee ${formName.trim()} created.`, { title: 'Saved' });
      setIsAddModalOpen(false);
      // Reset form
      setFormCode('');
      setFormName('');
      setFormNic('');
      setFormEpf('');
      setFormTradeGroupId('');
      setFormDailyRate('1400');
      setFormIsOperator(false);
      setFormPartnerId('');
      setFormInitialProject('');
      setFormEffectiveDate(getColomboTodayDateString());
      setAddNicLookupResult(null);
      setAddError('');
      await invalidateCrossSiteEmployeeCaches(queryClient);
    } catch (err: any) {
      const msg = err.message || 'Failed to create employee';
      setAddError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !transferProject) {
      setTransferError('Please select a target project.');
      return;
    }
    setIsTransferring(true);
    setTransferError('');
    try {
      await api.post('/corporate/transfers', {
        corporateEmployeeId: transferTarget.id,
        toProjectId: transferProject,
        startDate: transferDate,
        remarks: transferRemarks.trim() || undefined,
      });
      toast.success(`Transfer initiated for ${transferTarget.fullName}.`, { title: 'Transfer Created' });
      setTransferTarget(null);
      setTransferRemarks('');
      await invalidateCrossSiteEmployeeCaches(queryClient);
    } catch (err: any) {
      const msg = err.message || 'Failed to transfer employee';
      setTransferError(msg);
      toast.error(msg);
    } finally {
      setIsTransferring(false);
    }
  };

  const siteOptions = (() => {
    const map = new Map<string, string>();
    projects.forEach((p) => {
      if (p.projectCode) map.set(p.projectCode, p.projectName || p.projectCode);
    });
    employees.forEach((emp) => {
      const site = emp.activeProject || emp.currentProject;
      if (site?.projectCode && !map.has(site.projectCode)) {
        map.set(site.projectCode, site.projectName || site.projectCode);
      }
    });
    return Array.from(map.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code));
  })();

  const activeFilterCount = [
    search.trim() !== '',
    nicFilter.trim() !== '',
    typeFilter !== 'all',
    tradeGroupFilter !== 'all',
    siteFilter !== 'all',
    statusFilter !== 'all',
  ].filter(Boolean).length;

  const clearAllFilters = () => {
    setSearch('');
    setNicFilter('');
    setTypeFilter('all');
    setTradeGroupFilter('all');
    setSiteFilter('all');
    setStatusFilter('all');
  };

  const filtered = employees.filter((emp) => {
    const q = search.toLowerCase().trim();
    const matchSearch =
      !q ||
      emp.fullName.toLowerCase().includes(q) ||
      emp.employeeCode.toLowerCase().includes(q) ||
      emp.nicNo.toLowerCase().includes(q) ||
      (emp.tradeGroup && emp.tradeGroup.toLowerCase().includes(q)) ||
      (emp.businessPartner && emp.businessPartner.toLowerCase().includes(q)) ||
      (emp.businessPartnerCode && emp.businessPartnerCode.toLowerCase().includes(q));
    const nicQ = nicFilter.toLowerCase().trim();
    const matchNic =
      !nicQ ||
      emp.nicNo.toLowerCase().includes(nicQ) ||
      (emp.epfNo ? emp.epfNo.toLowerCase().includes(nicQ) : false);
    const matchTG = tradeGroupFilter === 'all' || emp.tradeGroupId === tradeGroupFilter;
    const matchType =
      typeFilter === 'all' ||
      normalizeEmployeeTypeClient(emp.employeeType) === normalizeEmployeeTypeClient(typeFilter);
    const empSiteCode = emp.activeProject?.projectCode || emp.currentProject?.projectCode || '';
    const matchSite =
      siteFilter === 'all' ||
      (siteFilter === 'central_pool' ? !empSiteCode : empSiteCode === siteFilter);
    const matchStatus = statusFilter === 'all' || emp.status === statusFilter;
    return matchSearch && matchNic && matchTG && matchType && matchSite && matchStatus;
  });
  if (isLoading && employees.length === 0) {
    return (
      <div className="min-h-[70vh] w-full flex items-center justify-center p-6">
        <ConstructionLottieLoader
          text="Loading Workforce Data"
          subtext="Fetching employee records from all sites..."
          minHeight="320px"
          maxWidth="380px"
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[80vh] w-full flex items-center justify-center p-6">
        <TopUpErrorView massage={error} onRetry={async () => { await refetchAll(); }} />
      </div>
    );
  }

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      <PageHeader
        title="Global Employee Master"
        subtitle="Head Office central workforce catalog across all sites"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Employees' }]}
        actions={
          <>
            <Button
              id="sa-emp-nic-lookup-btn"
              variant="royal-outline"
              icon={<ScanSearch size={15} className="text-[#C9A84C]" />}
              onClick={() => setIsNicLookupModalOpen(true)}
            >
              Check NIC
            </Button>
            <Button
              id="sa-emp-import-csv-btn"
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
                setFormEffectiveDate(getColomboTodayDateString());
                setAddNicLookupResult(null);
                setIsAddModalOpen(true);
                setAddError('');
              }}
            >
              Add Global Employee
            </Button>
          </>
        }
      />

      {/* Active Workforce Summary Bar */}
      <div className="flex items-center gap-2 border-b border-violet-100 dark:border-obsidian-700 pb-2">
        <div className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1A0A2E] text-white shadow-xs">
          <Users size={14} />
          <span>Active Workforce Master ({employees.length})</span>
        </div>
      </div>

      {/* Active Workforce Master Tab */}
      <>
          {/* Table with In-Header Column Filters */}
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-violet-100 dark:border-obsidian-700 shadow-sm overflow-hidden flex flex-col">
            <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-230px)] min-h-[380px]">
              <table className="w-full text-sm">
            <thead className="sticky top-0 bg-violet-50/95 dark:bg-violet-500/10 backdrop-blur-xs z-10">
              <tr className="border-b border-violet-100 dark:border-obsidian-700 bg-violet-50/90 dark:bg-violet-500/10">
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Code / Name</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">NIC / EPF</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Type / Partner</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Trade Group</th>
                
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Current Site</th>
                <th className="px-4 py-2.5 text-center text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Status</th>
                <th className="px-4 py-2.5 text-right text-xs font-semibold text-slate-500 dark:text-zinc-400 uppercase tracking-wide">Actions</th>
              </tr>
              <tr className="border-b border-violet-200/80 dark:border-obsidian-700 bg-white/95 dark:bg-obsidian-900/95">
                <th className="px-3 py-2 text-left font-normal">
                  <div className="relative min-w-[155px]">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400 pointer-events-none" />
                    <input
                      type="text"
                      aria-label="Filter by code or name"
                      placeholder="Code or name…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className={`w-full h-8 pl-7 pr-2 text-xs rounded-lg border transition-colors focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
                        search.trim()
                          ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
                          : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-800 dark:text-zinc-100 placeholder:text-slate-400'
                      }`}
                    />
                  </div>
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <input
                    type="text"
                    aria-label="Filter by NIC or EPF"
                    placeholder="NIC / EPF…"
                    value={nicFilter}
                    onChange={(e) => setNicFilter(e.target.value)}
                    className={`w-full min-w-[115px] h-8 px-2.5 text-xs rounded-lg border transition-colors focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
                      nicFilter.trim()
                        ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
                        : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-800 dark:text-zinc-100 placeholder:text-slate-400'
                    }`}
                  />
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <select
                    aria-label="Filter by employment type"
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    className={`w-full min-w-[130px] h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
                      typeFilter !== 'all'
                        ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
                        : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-700 dark:text-zinc-200'
                    }`}
                  >
                    <option value="all">All Types</option>
                    {TRADE_GROUP_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <SearchableTradeGroupFilter
                    compact
                    aria-label="Filter by trade group"
                    value={tradeGroupFilter}
                    onChange={setTradeGroupFilter}
                    options={tradeGroups.map((tg) => ({ value: tg.id, label: tg.name }))}
                    allValue="all"
                    allLabel="All Trade Groups"
                  />
                </th>
                <th className="px-3 py-2 text-left font-normal">
                  <select
                    aria-label="Filter by current site"
                    value={siteFilter}
                    onChange={(e) => setSiteFilter(e.target.value)}
                    className={`w-full min-w-[135px] h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
                      siteFilter !== 'all'
                        ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
                        : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-700 dark:text-zinc-200'
                    }`}
                  >
                    <option value="all">All Sites</option>
                    <option value="central_pool">Central Pool</option>
                    {siteOptions.map((site) => (
                      <option key={site.code} value={site.code}>
                        {site.code} — {site.name}
                      </option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 text-center font-normal">
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className={`w-full min-w-[95px] h-8 px-2 text-xs rounded-lg border transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500 ${
                      statusFilter !== 'all'
                        ? 'border-violet-400 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/10 text-violet-950 dark:text-violet-300 font-medium'
                        : 'border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850/70 text-slate-700 dark:text-zinc-200'
                    }`}
                  >
                    <option value="all">All Status</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="resigned">Resigned</option>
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
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-24" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-16" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-20" /></td>
                    <td className="px-4 py-3"><div className="h-4 bg-violet-50 dark:bg-violet-500/10 rounded w-12" /></td>
                    <td className="px-4 py-3" />
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-sm text-slate-400 dark:text-zinc-400">
                    <p>No corporate employees match the current filters.</p>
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
                filtered.map((emp) => (
                  <tr key={emp.id} className="hover:bg-violet-50/30 dark:hover:bg-violet-500/15 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 border border-violet-200 dark:border-violet-500/30 px-2 py-0.5 rounded font-semibold">
                          {emp.employeeCode}
                        </span>
                        <span className="font-medium text-slate-800 dark:text-zinc-100">{emp.fullName}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-zinc-400">
                      <div>{emp.nicNo}</div>
                      {emp.epfNo && <div className="text-[10px] text-slate-400 dark:text-zinc-400">EPF: {emp.epfNo}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {!isExternalEmployeeTypeClient(emp.employeeType) ? (
                        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                          normalizeEmployeeTypeClient(emp.employeeType) === 'FOREIGN'
                            ? 'text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30'
                            : 'text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30'
                        }`}>
                          <Building2 size={11} />
                          {normalizeEmployeeTypeClient(emp.employeeType) === 'FOREIGN' ? 'Foreign Worker' : 'Mäga Direct'}
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-700 dark:text-purple-400 bg-purple-50 dark:bg-purple-500/10 border border-purple-200 dark:border-purple-500/30 px-2 py-0.5 rounded-full"
                          title={
                            emp.businessPartnerCode
                              ? `${emp.businessPartnerCode}${emp.businessPartner ? ` — ${emp.businessPartner}` : ''}`
                              : emp.businessPartner || undefined
                          }
                        >
                          <Users size={11} className="text-purple-500" />
                          <span className={`max-w-[130px] truncate ${emp.businessPartnerCode ? 'font-mono' : ''}`}>
                            {emp.businessPartnerCode || emp.businessPartner || '—'}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span className="bg-slate-50 dark:bg-obsidian-850  px-2 py-0.5 rounded text-slate-700 dark:text-zinc-200">
                        {emp.tradeGroup}
                      </span>
                    </td>
                    
                    <td className="px-4 py-3 text-xs">
                      {emp.activeProject || emp.currentProject ? (
                        <span className="inline-flex items-center gap-1 bg-violet-50 dark:bg-violet-500/10 text-black-700 border-2px px-2 py-0.5 rounded font-semibold text-[11px]" title={emp.activeProject?.projectName || emp.currentProject?.projectName}>
                          <Building2 size={11} /> {emp.activeProject?.projectCode || emp.currentProject?.projectCode}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Central Pool
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {emp.status === 'active' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 rounded-full">
                          <CheckCircle2 size={10} /> Active
                        </span>
                      ) : emp.status === 'resigned' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700 dark:text-[#F87171] bg-red-50 dark:bg-[rgba(239,68,68,0.12)] border border-red-200 dark:border-red-500/30 px-2 py-0.5 rounded-full">
                          Resigned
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
                          onClick={() => openEditModal(emp)}
                          className="p-1 rounded text-slate-400 dark:text-zinc-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-violet-500/15 transition-colors cursor-pointer"
                          title="Edit Employee Details"
                        >
                          <Pencil size={13} />
                        </button>
                        {isTransferableEmployeeTypeClient(emp.employeeType) && emp.status !== 'resigned' && (
                          <button
                            type="button"
                            onClick={() => {
                              setTransferTarget(emp);
                              setTransferError('');
                              if (projects.length > 0) setTransferProject(projects[0].id);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:text-violet-900 bg-violet-50 dark:bg-violet-500/10 hover:bg-violet-100 dark:hover:bg-violet-500/25 border border-violet-200 dark:border-violet-500/30 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                            title="Transfer to another project"
                          >
                            <GitMerge size={12} className="text-[#C9A84C]" />
                            <span>Transfer</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!isLoading && filtered.length > 0 && (
          <div className="px-4 py-2.5 border-t border-violet-50 dark:border-obsidian-700 bg-violet-50/30 dark:bg-violet-500/10 shrink-0">
            <p className="text-xs text-slate-400 dark:text-zinc-400">
              {filtered.length} corporate employee{filtered.length !== 1 ? 's' : ''} in pool
            </p>
          </div>
        )}
      </div>
    </>
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200 sa-modal"
        >
          <div
            className="bg-white dark:bg-obsidian-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-violet-100 dark:border-obsidian-700 max-h-[90vh] overflow-y-auto text-slate-900 dark:text-zinc-50"
          >
            <h2 className="text-base font-bold text-slate-900 dark:text-zinc-50 mb-1">Add Global Employee (MF_G_EMPLOYEE)</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4">
              Register an employee in the central Head Office pool. Site Admins can then import them into their project.
            </p>

            {addError && (
              <div className="mb-4 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 p-2.5 rounded-lg border border-red-200 dark:border-red-500/30">
                {addError}
              </div>
            )}

            <form onSubmit={handleAddEmployee} className="space-y-3.5 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Employee Code *</label>
                <input
                  type="text"
                  placeholder="e.g. EMP1029"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                  className="w-full px-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-xl bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-600 focus:outline-none font-mono font-semibold"
                  required
                />
              </div>

              <NicValidationField
                id="sa-add-nic"
                label="NIC No"
                required
                value={formNic}
                onChange={(val) => setFormNic(val)}
                employeeType={selectedAddTradeGroup ? addDerivedType : undefined}
                projectId={formInitialProject || undefined}
                placeholder="e.g. 199014502891 or 901452891V"
                hint="Checks old (10-char V/X) and new (12-digit) formats across all projects."
                onLookupResult={setAddNicLookupResult}
                onCheckingChange={setIsAddNicChecking}
              />

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Full Name *</label>
                <input
                  type="text"
                  placeholder="e.g. K.M. Sunil Bandara"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">EPF No (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. EPF-89211"
                    value={formEpf}
                    onChange={(e) => setFormEpf(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                    Trade Group <span className="text-red-500">*</span>
                  </label>
                  <SearchableTradeGroupSelect
                    value={formTradeGroupId}
                    options={tradeGroups}
                    required
                    onChange={(selectedId, matchedTg) => {
                      setFormTradeGroupId(selectedId);
                      if (matchedTg && !isExternalEmployeeTypeClient(matchedTg.employeeType)) {
                        setFormPartnerId('');
                      }
                    }}
                  />
                </div>
              </div>

              {/* Derived Classification from Master Trade Group */}
              {selectedAddTradeGroup && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-violet-50/70 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 text-xs">
                  <span className="text-slate-600 dark:text-zinc-300 font-medium">Trade Group Classification</span>
                  <span className="font-semibold text-violet-900 dark:text-violet-200">
                    {formatEmployeeTypeLabel(addDerivedType)} · {addDerivedSkill === 'UNSKILLED' ? 'Unskilled' : 'Skilled'}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                    {isAddPriceModel ? 'Daily Rate (From Project Price Model)' : 'Corporate Daily Rate (LKR)'}
                  </label>
                  {isAddPriceModel ? (
                    <div className="w-full px-3 py-2 text-xs font-medium border border-amber-200 dark:border-amber-500/30 rounded-lg bg-amber-50/70 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300">
                      Auto-resolved per project ({formatEmployeeTypeLabel(addDerivedType)} · {addDerivedSkill === 'UNSKILLED' ? 'Unskilled' : 'Skilled'})
                    </div>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={formDailyRate}
                      onChange={(e) => setFormDailyRate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                    />
                  )}
                </div>
                <div>
                  {isAddExternal ? (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                        Business Partner / Contractor <span className="text-red-500">*</span>
                      </label>
                      <SearchablePartnerSelect
                        value={formPartnerId}
                        options={partners}
                        required
                        onChange={(selectedId) => setFormPartnerId(selectedId)}
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Employer / Entity</label>
                      <div className="w-full px-3 min-h-[44px] text-xs font-medium border border-blue-200 dark:border-blue-500/30 rounded-lg bg-blue-50/70 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 flex items-center gap-1.5">
                        <Building2 size={13} className="text-blue-600 dark:text-blue-400" />
                        <span>{addDerivedType === 'FOREIGN' ? 'Foreign Worker Pool' : 'Mäga Engineering (Direct Payroll)'}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <Select
                label="Initial Project Site Assignment (Optional)"
                value={formInitialProject}
                onChange={(e) => setFormInitialProject(e.target.value)}
              >
                <option value="">Keep in Central Available Pool</option>
                {projects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.projectCode} - {proj.projectName}
                  </option>
                ))}
              </Select>

              {formInitialProject && (() => {
                const colomboToday = getColomboTodayDateString();
                const isBacklog = Boolean(formEffectiveDate && formEffectiveDate < colomboToday);
                const isFuture = Boolean(formEffectiveDate && formEffectiveDate > colomboToday);
                return (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                      Effective Date (Assignment Start Date) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={formEffectiveDate}
                      onChange={(e) => setFormEffectiveDate(e.target.value)}
                      className="w-full px-3 min-h-[44px] text-sm font-mono border border-slate-300 dark:border-obsidian-700 rounded-xl bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                      required
                    />
                    <p
                      className={`mt-1 text-[11px] ${
                        isBacklog
                          ? 'text-amber-700 dark:text-amber-400'
                          : isFuture
                          ? 'text-sky-700 dark:text-sky-400'
                          : 'text-slate-500 dark:text-zinc-400'
                      }`}
                    >
                      {isBacklog
                        ? 'Backlog date — attendance and assignments will be allowed from this date.'
                        : isFuture
                        ? 'Future date — creates a scheduled transfer that activates automatically on this date.'
                        : 'Effective from today. Pick an earlier date for backlog entries.'}
                    </p>
                  </div>
                );
              })()}

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="isOperator"
                  checked={formIsOperator}
                  onChange={(e) => setFormIsOperator(e.target.checked)}
                  className="rounded text-violet-600 dark:text-violet-400 focus:ring-violet-400"
                />
                <label htmlFor="isOperator" className="text-xs text-slate-700 dark:text-zinc-200 font-medium cursor-pointer">
                  Certified Heavy Equipment Operator
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-obsidian-700">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || isAddNicChecking || isAddNicBlocked}
                  className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'Registering…' : 'Register Global Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Edit Corporate Employee Modal ─────────────────────────────── */}
      {isEditModalOpen && editingEmployee && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200 sa-modal"
        >
          <div
            className="bg-white dark:bg-obsidian-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-violet-100 dark:border-obsidian-700 max-h-[90vh] overflow-y-auto text-slate-900 dark:text-zinc-50"
          >
            <div className="flex items-center justify-between mb-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-50">Edit Corporate Employee</h2>
              <span className="font-mono text-xs bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 px-2 py-0.5 rounded font-semibold border border-violet-200 dark:border-violet-500/30">
                {editingEmployee.employeeCode}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4">
              Update worker profile, employment classification, and pay rates.
            </p>

            {editError && (
              <div className="mb-4 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 p-2.5 rounded-lg border border-red-200 dark:border-red-500/30">
                {editError}
              </div>
            )}

            <form onSubmit={handleUpdateEmployee} className="space-y-3.5 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Employee Code</label>
                <input
                  type="text"
                  value={editingEmployee.employeeCode}
                  disabled
                  className="w-full px-3 min-h-[44px] text-sm border border-slate-200 dark:border-obsidian-700 rounded-xl bg-slate-100 dark:bg-obsidian-800 text-slate-500 dark:text-zinc-400 cursor-not-allowed font-mono font-bold"
                />
              </div>

              <NicValidationField
                id="sa-edit-nic"
                label="NIC No"
                required
                value={editNic}
                onChange={(val) => setEditNic(val)}
                employeeType={selectedEditTradeGroup ? editDerivedType : undefined}
                projectId={editingEmployee.activeProject?.id || editingEmployee.currentProject?.id || undefined}
                excludeEmployeeId={editingEmployee.id}
                placeholder="e.g. 199014502891 or 901452891V"
                onLookupResult={setEditNicLookupResult}
                onCheckingChange={setIsEditNicChecking}
              />

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Full Name *</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">EPF No (Internal Only)</label>
                  <input
                    type="text"
                    placeholder="e.g. EPF-89211"
                    value={editEpf}
                    onChange={(e) => setEditEpf(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                    Trade Group <span className="text-red-500">*</span>
                  </label>
                  <SearchableTradeGroupSelect
                    value={editTradeGroupId}
                    options={tradeGroups}
                    required
                    onChange={(selectedId, matchedTg) => {
                      setEditTradeGroupId(selectedId);
                      if (matchedTg && !isExternalEmployeeTypeClient(matchedTg.employeeType)) {
                        setEditPartnerId('');
                      }
                    }}
                  />
                </div>
              </div>

              {/* Derived Classification from Master Trade Group */}
              {selectedEditTradeGroup && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-violet-50/70 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 text-xs">
                  <span className="text-slate-600 dark:text-zinc-300 font-medium">Trade Group Classification</span>
                  <span className="font-semibold text-violet-900 dark:text-violet-200">
                    {formatEmployeeTypeLabel(editDerivedType)} · {editDerivedSkill === 'UNSKILLED' ? 'Unskilled' : 'Skilled'}
                  </span>
                </div>
              )}

              {/* Business Partner (conditional if Supply) */}
              {isEditExternal && (
                <div className="bg-purple-50/50 dark:bg-purple-500/10 p-3 rounded-lg border border-purple-100 dark:border-purple-500/30">
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                    Select Subcontractor / Partner <span className="text-red-500">*</span>
                  </label>
                  <SearchablePartnerSelect
                    value={editPartnerId}
                    options={partners}
                    required={isEditExternal}
                    onChange={(selectedId) => setEditPartnerId(selectedId)}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                    {isEditPriceModel ? 'Daily Rate (From Project Price Model)' : 'Daily Wage Rate (LKR)'}
                  </label>
                  {isEditPriceModel ? (
                    <div className="w-full px-3 min-h-[44px] flex items-center text-xs font-medium border border-amber-200 dark:border-amber-500/30 rounded-lg bg-amber-50/70 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300">
                      Controlled by Project Price Model
                    </div>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={editDailyRate}
                      onChange={(e) => setEditDailyRate(e.target.value)}
                      className="w-full px-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-600 focus:border-transparent focus:outline-hidden"
                    />
                  )}
                </div>
                <Select
                  label="Status"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="resigned">Resigned</option>
                </Select>
              </div>

              {editingEmployee.initialTransfer && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                    Initial Effective Date
                    {editingEmployee.initialTransfer.toProjectCode && (
                      <span className="ml-1.5 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                        ({editingEmployee.initialTransfer.toProjectCode})
                      </span>
                    )}
                  </label>
                  <input
                    type="date"
                    value={editEffectiveDate}
                    onChange={(e) => setEditEffectiveDate(e.target.value)}
                    className="w-full px-3 min-h-[44px] text-sm font-mono border border-slate-300 dark:border-obsidian-700 rounded-xl bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                    required
                  />
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                    Updates the initial assignment record in the Transfer Ledger. Earlier dates unlock backlog attendance and assignments.
                  </p>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="editIsOperator"
                  checked={editIsOperator}
                  onChange={(e) => setEditIsOperator(e.target.checked)}
                  className="rounded text-violet-600 dark:text-violet-400 focus:ring-violet-400"
                />
                <label htmlFor="editIsOperator" className="text-xs text-slate-700 dark:text-zinc-200 font-medium cursor-pointer">
                  Certified Heavy Equipment Operator
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-obsidian-700">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating || isEditNicChecking || isEditNicBlocked}
                  className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {isUpdating ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Quick Transfer Modal ─────────────────────────────────────── */}
      {transferTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200 sa-modal"
        >
          <div
            className="bg-white dark:bg-obsidian-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-violet-100 dark:border-obsidian-700 text-slate-900 dark:text-zinc-50"
          >
            <h2 className="text-base font-bold text-slate-900 dark:text-zinc-50 mb-1">Transfer Employee</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mb-4">
              Reassign <span className="font-semibold text-slate-800 dark:text-zinc-100">{transferTarget.fullName}</span> ({transferTarget.employeeCode}) to a new project site.
            </p>

            {transferError && (
              <div className="mb-4 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 p-2.5 rounded-lg border border-red-200 dark:border-red-500/30">
                {transferError}
              </div>
            )}

            <form onSubmit={handleExecuteTransfer} className="space-y-3.5 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50">
              <Select
                label="Target Project Site"
                required
                value={transferProject}
                onChange={(e) => setTransferProject(e.target.value)}
              >
                <option value="">-- Choose Project --</option>
                {projects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.projectCode} - {proj.projectName}
                  </option>
                ))}
              </Select>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Effective Transfer Date *</label>
                <input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">Remarks (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. Transferred for civil works Phase 2"
                  value={transferRemarks}
                  onChange={(e) => setTransferRemarks(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:ring-2 focus:ring-violet-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setTransferTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isTransferring}
                  className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {isTransferring ? 'Transferring…' : 'Execute Transfer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Universal CSV Import Modal ──────────────────────────────── */}
      <SACsvImportModal
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        title="Import Corporate Employees via Excel / CSV"
        entityName="Employee"
        endpoint="/corporate/employees/bulk-import"
        sampleHeaders={EMP_SAMPLE_HEADERS}
        sampleData={EMP_SAMPLE_DATA}
        requiredFields={EMP_REQUIRED_FIELDS}
        columnLabels={{
          employeeCode: 'Employee Code',
          fullName: 'Full Name',
          nicNo: 'NIC Number',
          tradeGroup: 'Trade Group * (Strictly Required)',
          dailyRate: 'Daily Rate (LKR)',
          isOperator: 'Is Machine Operator (true/false)',
          epfNo: 'EPF Number',
          businessPartnerCode: 'Business Partner Code',
          employeeType: 'Employee Type (internal/external)',
          currentWorkingProject: 'Current Working Project (e.g. PRJ531)',
        }}
        onSuccess={() => {
          void invalidateCrossSiteEmployeeCaches(queryClient);
          void queryClient.invalidateQueries({ queryKey: saEmployeeKeys.tradeGroups });
          void queryClient.invalidateQueries({ queryKey: saEmployeeKeys.partners });
          void queryClient.invalidateQueries({ queryKey: saEmployeeKeys.projects });
        }}
      />

      {/* ── Standalone NIC Check & Site History Modal ─────────────── */}
      <NicLookupModal
        open={isNicLookupModalOpen}
        onClose={() => setIsNicLookupModalOpen(false)}
        scopeLabel="All Projects"
      />

    </div>
  );
}
