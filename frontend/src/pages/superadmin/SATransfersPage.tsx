/**
 * SATransfersPage.tsx — Super Admin: Inter-Project Employee & Equipment Transfers
 *
 * Central corporate mobilization ledger for Head Office.
 * Features tabbed views (All Transfer Requests, Pending Handshake Approvals, Equipment Transfers),
 * multi-dimensional filters with expandable "More Filters" tray, sortable effective date,
 * pagination, detail inspection drawer, 2-way handshake approval/rejection, and direct dispatch.
 */
import { useState, useEffect, useMemo, useCallback, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  GitMerge,
  Search,
  ArrowRight,
  ArrowRightLeft,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  XCircle,
  SlidersHorizontal,
  ChevronRight,
  ChevronLeft,
  X,
  HelpCircle,
  Wrench,
  Users,
  Building2,
  Calendar,
  ShieldCheck,
  RotateCcw,
  Loader2,
  Mail,
  Pencil,
} from 'lucide-react';
import SendTransfersToHrModal from '../../features/employees/components/SendTransfersToHrModal';
import api from '../../config/api';
import { toast } from '../../context/ToastContext';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import Input from '../../components/Input';
import SlidePanel from '../../components/SlidePanel';
import ConfirmDialog from '../../components/ConfirmDialog';
import FormErrorBanner from '../../components/FormErrorBanner';
import SearchableTradeGroupFilter from '../../components/SearchableTradeGroupFilter';
import {
  invalidateCrossSiteEmployeeCaches,
  invalidateEquipmentTransferCaches,
} from '../../features/supervisor/hooks/useSiteLaborPoolQueries';
import { isTransferableEmployeeTypeClient } from '../../utils/employeeTypes';

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProjectRef {
  id?: string;
  projectCode: string;
  projectName?: string;
}

interface EmployeeTransfer {
  id: string;
  corporateEmployeeId: string;
  corporateEmployee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    nicNo?: string;
    epfNo?: string | null;
    tradeGroup?: { name: string; employeeType?: string } | null;
  };
  fromProjectId?: string | null;
  toProjectId: string;
  fromProject?: ProjectRef | null;
  toProject?: ProjectRef | null;
  startDate: string;
  endDate?: string | null;
  createdAt?: string;
  hrEmailSentAt?: string | null;
  status: string;
  remarks?: string | null;
}

interface EquipmentTransfer {
  id: string;
  corporateEquipmentId: string;
  corporateEquipment?: {
    id: string;
    standardEquipmentNumber: string;
    equipmentName: string;
    vehicleNo?: string | null;
    unit?: string | null;
  };
  fromProjectId?: string | null;
  toProjectId?: string | null;
  fromProject?: ProjectRef | null;
  toProject?: ProjectRef | null;
  startDate: string;
  endDate?: string | null;
  createdAt?: string;
  status: string;
  remarks?: string | null;
}

interface ProjectOption {
  id: string;
  projectCode: string;
  projectName: string;
}

interface TradeGroupOption {
  id: string;
  code: string;
  name: string;
}

interface EmployeeOption {
  id: string;
  employeeCode: string;
  fullName: string;
  nicNo?: string;
  tradeGroup?: string;
  employeeType?: string;
  currentProject?: { id: string; projectCode: string; projectName: string } | null;
  activeProject?: { id: string; projectCode: string; projectName: string } | null;
}

interface EquipmentOption {
  id: string;
  standardEquipmentNumber: string;
  equipmentName: string;
  vehicleNo?: string | null;
  currentProjectId?: string | null;
  currentProject?: { id: string; projectCode: string; projectName: string } | null;
}

type ActiveTab = 'requests' | 'pending' | 'equipment';
type TransferKind = 'direct' | 'handshake' | 'hq';

// ── Constants & Helpers ───────────────────────────────────────────────────────

const STATUS_META: Record<
  string,
  { label: string; badgeClass: string; icon: typeof CheckCircle2 }
> = {
  active: {
    label: 'Active',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30',
    icon: CheckCircle2,
  },
  pending_approval: {
    label: 'Pending Approval',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/30',
    icon: Clock,
  },
  scheduled: {
    label: 'Scheduled',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:border-sky-500/30',
    icon: Calendar,
  },
  transferred: {
    label: 'Transferred',
    badgeClass:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/30',
    icon: ArrowRightLeft,
  },
  rejected: {
    label: 'Rejected',
    badgeClass:
      'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/30',
    icon: XCircle,
  },
  cancelled: {
    label: 'Cancelled',
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-obsidian-850 dark:text-zinc-400 dark:border-obsidian-700',
    icon: XCircle,
  },
  released: {
    label: 'Released',
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-obsidian-850 dark:text-zinc-400 dark:border-obsidian-700',
    icon: CheckCircle2,
  },
};

const TRANSFER_TYPE_LABELS: Record<TransferKind, string> = {
  handshake: 'Site Handshake',
  hq: 'Pool Mobilization',
  direct: 'Direct Transfer',
};

function classifyTransferType(t: EmployeeTransfer): TransferKind {
  if (
    t.status === 'pending_approval' ||
    t.status === 'rejected' ||
    /Transfer requested by site|Released on/i.test(t.remarks || '')
  ) {
    return 'handshake';
  }
  if (!t.fromProjectId) {
    return 'hq';
  }
  return 'direct';
}

function toIsoDateKey(d?: string | null): string {
  if (!d) return '';
  return d.slice(0, 10);
}

// Match backend Colombo calendar day so default transfer dates align right after midnight IST.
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

function toSortableTimestamp(primary?: string | null, fallback?: string | null): number {
  for (const candidate of [primary, fallback]) {
    if (!candidate) continue;
    const ms = new Date(candidate).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

function formatDisplayDate(d?: string | null): string {
  if (!d) return '—';
  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const e = err as { response?: { data?: { error?: string } }; message?: string };
    return e.response?.data?.error || e.message || fallback;
  }
  return fallback;
}

function buildPageRange(current: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(totalPages - 1, current + 1);
  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p += 1) pages.push(p);
  if (right < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

// ── Reusable UI Sub-Components ────────────────────────────────────────────────

function TransferStatusPill({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? {
    label: status.replace(/_/g, ' '),
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-obsidian-850 dark:text-zinc-400 dark:border-obsidian-700',
    icon: Clock,
  };
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border whitespace-nowrap ${meta.badgeClass}`}
    >
      <Icon size={12} className="shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
}

function FloatingField({
  label,
  children,
  className = '',
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <span className="absolute -top-2 left-2.5 px-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400 bg-gradient-to-b from-white to-white dark:from-obsidian-900 dark:to-obsidian-850 rounded-xs pointer-events-none z-10 leading-none">
        {label}
      </span>
      {children}
    </div>
  );
}

const FILTER_CONTROL_CLASS =
  'w-full h-[44px] px-3 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 text-sm text-slate-800 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-colors';

interface TabFilterState {
  search: string;
  statusFilter: string;
  typeFilter: 'all' | TransferKind;
  fromSiteFilter: string;
  toSiteFilter: string;
  tradeGroupFilter: string;
  exactDateFilter: string;
  dateFromFilter: string;
  dateToFilter: string;
}

const DEFAULT_TAB_FILTERS: TabFilterState = {
  search: '',
  statusFilter: 'all',
  typeFilter: 'all',
  fromSiteFilter: 'all',
  toSiteFilter: 'all',
  tradeGroupFilter: 'all',
  exactDateFilter: '',
  dateFromFilter: '',
  dateToFilter: '',
};

// ── Main Component ────────────────────────────────────────────────────────────

export default function SATransfersPage() {
  const queryClient = useQueryClient();
  // Core datasets
  const [transfers, setTransfers] = useState<EmployeeTransfer[]>([]);
  const [equipmentTransfers, setEquipmentTransfers] = useState<EquipmentTransfer[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [tradeGroups, setTradeGroups] = useState<TradeGroupOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Navigation & Filter States (isolated per tab so filters never leak across views)
  const [activeTab, setActiveTab] = useState<ActiveTab>('requests');
  const [filtersByTab, setFiltersByTab] = useState<Record<ActiveTab, TabFilterState>>(() => ({
    requests: { ...DEFAULT_TAB_FILTERS },
    pending: { ...DEFAULT_TAB_FILTERS },
    equipment: { ...DEFAULT_TAB_FILTERS },
  }));
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const activeFilters = filtersByTab[activeTab];
  const {
    search,
    statusFilter,
    typeFilter,
    fromSiteFilter,
    toSiteFilter,
    tradeGroupFilter,
    exactDateFilter,
    dateFromFilter,
    dateToFilter,
  } = activeFilters;

  // Sort & Pagination
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const updateActiveFilter = useCallback(
    <K extends keyof TabFilterState>(key: K, value: TabFilterState[K]) => {
      setFiltersByTab((prev) => ({
        ...prev,
        [activeTab]: {
          ...prev[activeTab],
          [key]: value,
        },
      }));
      setCurrentPage(1);
    },
    [activeTab],
  );

  // Detail & Workflow Guide Drawers
  const [selectedEmpTransfer, setSelectedEmpTransfer] = useState<EmployeeTransfer | null>(null);
  const [selectedEqTransfer, setSelectedEqTransfer] = useState<EquipmentTransfer | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);

  // 2-Way Handshake Approval / Rejection State (inside Detail Drawer)
  const [releaseDateInput, setReleaseDateInput] = useState('');
  const [releaseRemarksInput, setReleaseRemarksInput] = useState('');
  const [isApproving, setIsApproving] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<EmployeeTransfer | null>(null);
  const [isRejecting, setIsRejecting] = useState(false);

  // Inline Effective Date Editor (inside Detail Drawer)
  const [isEditingStartDate, setIsEditingStartDate] = useState(false);
  const [editStartDateValue, setEditStartDateValue] = useState('');
  const [editStartDateError, setEditStartDateError] = useState('');
  const [isSavingStartDate, setIsSavingStartDate] = useState(false);

  // New Employee Transfer Modal
  const [isEmpModalOpen, setIsEmpModalOpen] = useState(false);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [isLoadingEmpOptions, setIsLoadingEmpOptions] = useState(false);
  const [empPickerSearch, setEmpPickerSearch] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [remarks, setRemarks] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  // New Equipment Transfer Modal
  const [isEqModalOpen, setIsEqModalOpen] = useState(false);
  const [equipmentList, setEquipmentList] = useState<EquipmentOption[]>([]);
  const [isLoadingEqOptions, setIsLoadingEqOptions] = useState(false);
  const [eqPickerSearch, setEqPickerSearch] = useState('');
  const [selectedEqId, setSelectedEqId] = useState('');
  const [selectedEqProjectId, setSelectedEqProjectId] = useState('');
  const [eqTransferDate, setEqTransferDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [eqRemarks, setEqRemarks] = useState('');
  const [isEqSubmitting, setIsEqSubmitting] = useState(false);
  const [eqModalError, setEqModalError] = useState('');
  const [isSendHrModalOpen, setIsSendHrModalOpen] = useState(false);

  // ── Data Fetching ───────────────────────────────────────────────────────────

  const loadAllData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsLoading(true);
    setError(null);
    try {
      const [empTransRes, eqTransRes, projRes, tgRes] = await Promise.all([
        api.get('/corporate/transfers'),
        api.get('/corporate/equipment/transfers'),
        api.get('/tenants'),
        api.get('/corporate/trade-groups'),
      ]);
      setTransfers(empTransRes.data?.items ?? empTransRes.data ?? []);
      setEquipmentTransfers(eqTransRes.data?.items ?? eqTransRes.data ?? []);
      setProjects(Array.isArray(projRes.data) ? projRes.data : projRes.data?.items ?? []);
      setTradeGroups(tgRes.data?.items ?? []);
    } catch {
      setError('Failed to load transfer records.');
      toast.error('Failed to load transfer records.');
    } finally {
      if (showSpinner) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [empTransRes, eqTransRes, projRes, tgRes] = await Promise.all([
          api.get('/corporate/transfers'),
          api.get('/corporate/equipment/transfers'),
          api.get('/tenants'),
          api.get('/corporate/trade-groups'),
        ]);
        if (cancelled) return;
        setTransfers(empTransRes.data?.items ?? empTransRes.data ?? []);
        setEquipmentTransfers(eqTransRes.data?.items ?? eqTransRes.data ?? []);
        setProjects(Array.isArray(projRes.data) ? projRes.data : projRes.data?.items ?? []);
        setTradeGroups(tgRes.data?.items ?? []);
      } catch {
        if (!cancelled) {
          setError('Failed to load transfer records.');
          toast.error('Failed to load transfer records.');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTabChange = (tab: ActiveTab) => {
    setActiveTab(tab);
    setCurrentPage(1);
  };

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => a.projectCode.localeCompare(b.projectCode)),
    [projects],
  );

  const pendingCount = useMemo(
    () => transfers.filter((t) => t.status === 'pending_approval').length,
    [transfers],
  );

  // ── Filtering & Sorting ─────────────────────────────────────────────────────

  const filteredEmployeeTransfers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = transfers.filter((t) => {
      if (activeTab === 'pending' && t.status !== 'pending_approval') return false;
      if (activeTab === 'requests' && statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (activeTab === 'requests' && typeFilter !== 'all' && classifyTransferType(t) !== typeFilter) {
        return false;
      }

      if (q) {
        const matchName = t.corporateEmployee?.fullName?.toLowerCase().includes(q);
        const matchCode = t.corporateEmployee?.employeeCode?.toLowerCase().includes(q);
        const matchNic = t.corporateEmployee?.nicNo?.toLowerCase().includes(q);
        const matchFrom = t.fromProject?.projectCode?.toLowerCase().includes(q);
        const matchTo = t.toProject?.projectCode?.toLowerCase().includes(q);
        if (!matchName && !matchCode && !matchNic && !matchFrom && !matchTo) return false;
      }

      if (fromSiteFilter !== 'all') {
        if (fromSiteFilter === 'hq') {
          if (t.fromProjectId) return false;
        } else if (t.fromProjectId !== fromSiteFilter && t.fromProject?.projectCode !== fromSiteFilter) {
          return false;
        }
      }

      if (toSiteFilter !== 'all') {
        if (t.toProjectId !== toSiteFilter && t.toProject?.projectCode !== toSiteFilter) {
          return false;
        }
      }

      if (tradeGroupFilter !== 'all') {
        const tgName = t.corporateEmployee?.tradeGroup?.name || '';
        const selectedTg = tradeGroups.find((tg) => tg.id === tradeGroupFilter);
        if (selectedTg && tgName !== selectedTg.name) return false;
      }

      const startKey = toIsoDateKey(t.startDate);
      const createdKey = toIsoDateKey(t.createdAt);
      if (exactDateFilter && startKey !== exactDateFilter && createdKey !== exactDateFilter) {
        return false;
      }
      if (dateFromFilter && startKey < dateFromFilter) return false;
      if (dateToFilter && startKey > dateToFilter) return false;

      return true;
    });

    list.sort((a, b) => {
      const aTime = toSortableTimestamp(a.startDate, a.createdAt);
      const bTime = toSortableTimestamp(b.startDate, b.createdAt);
      return sortOrder === 'desc' ? bTime - aTime : aTime - bTime;
    });

    return list;
  }, [
    transfers,
    activeTab,
    statusFilter,
    typeFilter,
    search,
    fromSiteFilter,
    toSiteFilter,
    tradeGroupFilter,
    tradeGroups,
    exactDateFilter,
    dateFromFilter,
    dateToFilter,
    sortOrder,
  ]);

  const filteredEquipmentTransfers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = equipmentTransfers.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;

      if (q) {
        const matchNum = t.corporateEquipment?.standardEquipmentNumber?.toLowerCase().includes(q);
        const matchName = t.corporateEquipment?.equipmentName?.toLowerCase().includes(q);
        const matchVeh = t.corporateEquipment?.vehicleNo?.toLowerCase().includes(q);
        const matchFrom = t.fromProject?.projectCode?.toLowerCase().includes(q);
        const matchTo = t.toProject?.projectCode?.toLowerCase().includes(q);
        if (!matchNum && !matchName && !matchVeh && !matchFrom && !matchTo) return false;
      }

      if (fromSiteFilter !== 'all') {
        if (fromSiteFilter === 'hq') {
          if (t.fromProjectId) return false;
        } else if (t.fromProjectId !== fromSiteFilter) {
          return false;
        }
      }

      if (toSiteFilter !== 'all') {
        if (toSiteFilter === 'hq') {
          if (t.toProjectId) return false;
        } else if (t.toProjectId !== toSiteFilter) {
          return false;
        }
      }

      const startKey = toIsoDateKey(t.startDate);
      const createdKey = toIsoDateKey(t.createdAt);
      if (exactDateFilter && startKey !== exactDateFilter && createdKey !== exactDateFilter) {
        return false;
      }
      if (dateFromFilter && startKey < dateFromFilter) return false;
      if (dateToFilter && startKey > dateToFilter) return false;

      return true;
    });

    list.sort((a, b) => {
      const aTime = toSortableTimestamp(a.startDate, a.createdAt);
      const bTime = toSortableTimestamp(b.startDate, b.createdAt);
      return sortOrder === 'desc' ? bTime - aTime : aTime - bTime;
    });

    return list;
  }, [
    equipmentTransfers,
    statusFilter,
    search,
    fromSiteFilter,
    toSiteFilter,
    exactDateFilter,
    dateFromFilter,
    dateToFilter,
    sortOrder,
  ]);

  const activeListLength =
    activeTab === 'equipment' ? filteredEquipmentTransfers.length : filteredEmployeeTransfers.length;
  const totalPages = Math.max(1, Math.ceil(activeListLength / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, activeListLength);

  const pagedEmployeeTransfers = useMemo(
    () => filteredEmployeeTransfers.slice(startIdx, endIdx),
    [filteredEmployeeTransfers, startIdx, endIdx],
  );
  const pagedEquipmentTransfers = useMemo(
    () => filteredEquipmentTransfers.slice(startIdx, endIdx),
    [filteredEquipmentTransfers, startIdx, endIdx],
  );

  // Count extra filters inside "More Filters" drawer for the badge
  const extraFilterCount = useMemo(() => {
    let count = 0;
    if (activeTab === 'requests' && fromSiteFilter !== 'all') count += 1;
    if (activeTab !== 'pending' && toSiteFilter !== 'all') count += 1;
    if (activeTab !== 'equipment' && tradeGroupFilter !== 'all') count += 1;
    if (dateFromFilter) count += 1;
    if (dateToFilter) count += 1;
    return count;
  }, [activeTab, fromSiteFilter, toSiteFilter, tradeGroupFilter, dateFromFilter, dateToFilter]);

  const totalActiveFilters = useMemo(() => {
    let count = extraFilterCount;
    if (search.trim()) count += 1;
    if (activeTab !== 'pending' && statusFilter !== 'all') count += 1;
    if (activeTab === 'requests' && typeFilter !== 'all') count += 1;
    if (activeTab === 'pending' && fromSiteFilter !== 'all') count += 1;
    if (activeTab === 'pending' && toSiteFilter !== 'all') count += 1;
    if (activeTab === 'equipment' && fromSiteFilter !== 'all') count += 1;
    if (exactDateFilter) count += 1;
    return count;
  }, [
    extraFilterCount,
    search,
    activeTab,
    statusFilter,
    typeFilter,
    fromSiteFilter,
    toSiteFilter,
    exactDateFilter,
  ]);

  const clearAllFilters = () => {
    setFiltersByTab((prev) => ({
      ...prev,
      [activeTab]: { ...DEFAULT_TAB_FILTERS },
    }));
    setCurrentPage(1);
  };

  // ── Actions: Inspect, Approve, Reject, Create ───────────────────────────────

  const openEmpDetails = (transfer: EmployeeTransfer) => {
    setSelectedEmpTransfer(transfer);
    setReleaseDateInput(toIsoDateKey(transfer.startDate) || getColomboTodayDateString());
    setReleaseRemarksInput('');
    setIsEditingStartDate(false);
    setEditStartDateValue(toIsoDateKey(transfer.startDate));
    setEditStartDateError('');
  };

  const handleSaveEffectiveDate = async () => {
    if (!selectedEmpTransfer || isSavingStartDate) return;
    if (!editStartDateValue) {
      setEditStartDateError('Please select a valid effective date.');
      return;
    }
    setIsSavingStartDate(true);
    setEditStartDateError('');
    try {
      const res = await api.patch(`/corporate/transfers/${selectedEmpTransfer.id}/effective-date`, {
        effectiveDate: editStartDateValue,
      });
      const updatedTransfer: EmployeeTransfer | undefined = res.data?.transfer;
      if (updatedTransfer) {
        setSelectedEmpTransfer(updatedTransfer);
        setEditStartDateValue(toIsoDateKey(updatedTransfer.startDate));
      }
      setIsEditingStartDate(false);
      toast.success(res.data?.message || 'Effective date updated.', { title: 'Updated' });
      await Promise.all([loadAllData(false), invalidateCrossSiteEmployeeCaches(queryClient)]);
    } catch (err: unknown) {
      const msg = extractErrorMessage(err, 'Failed to update effective date.');
      setEditStartDateError(msg);
      toast.error(msg);
    } finally {
      setIsSavingStartDate(false);
    }
  };

  const handleApproveTransfer = async () => {
    if (!selectedEmpTransfer || isApproving) return;
    setIsApproving(true);
    try {
      await api.post(`/corporate/transfers/${selectedEmpTransfer.id}/approve`, {
        effectiveReleaseDate: releaseDateInput || undefined,
        releaseRemarks: releaseRemarksInput.trim() || undefined,
      });
      toast.success(
        `${selectedEmpTransfer.corporateEmployee?.fullName || 'Employee'} released & mobilized.`,
        { title: 'Transfer Approved' },
      );
      setSelectedEmpTransfer(null);
      await Promise.all([loadAllData(false), invalidateCrossSiteEmployeeCaches(queryClient)]);
    } catch (err: unknown) {
      toast.error(extractErrorMessage(err, 'Failed to approve transfer.'));
    } finally {
      setIsApproving(false);
    }
  };

  const handleConfirmReject = async (reason?: string) => {
    if (!rejectTarget || isRejecting) return;
    setIsRejecting(true);
    try {
      await api.post(`/corporate/transfers/${rejectTarget.id}/reject`, {
        reason: reason || undefined,
      });
      toast.info('Transfer request rejected.', { title: 'Request Declined' });
      setRejectTarget(null);
      setSelectedEmpTransfer(null);
      await Promise.all([loadAllData(false), invalidateCrossSiteEmployeeCaches(queryClient)]);
    } catch (err: unknown) {
      toast.error(extractErrorMessage(err, 'Failed to reject transfer.'));
    } finally {
      setIsRejecting(false);
    }
  };

  const openNewEmployeeTransferModal = async (preselectedEmployeeId?: string) => {
    setIsEmpModalOpen(true);
    setModalError('');
    setEmpPickerSearch('');
    setRemarks('');
    setSelectedEmpId(preselectedEmployeeId || '');
    setTransferDate(getColomboTodayDateString());
    setIsLoadingEmpOptions(true);
    try {
      const empRes = await api.get('/corporate/employees?status=active');
      const allEmpItems: EmployeeOption[] = empRes.data?.items ?? [];
      // Only INTERNAL employees can be transferred between sites
      const empItems = allEmpItems.filter(
        (e) => String(e.employeeType || 'INTERNAL').toUpperCase() === 'INTERNAL'
      );
      setEmployees(empItems);
      const targetEmpId = preselectedEmployeeId && empItems.some((e) => e.id === preselectedEmployeeId)
        ? preselectedEmployeeId
        : empItems[0]?.id || '';
      setSelectedEmpId(targetEmpId);
      const matchedEmp = empItems.find((e) => e.id === targetEmpId);
      const currentProjId = matchedEmp?.activeProject?.id || matchedEmp?.currentProject?.id;
      const firstOtherProj = sortedProjects.find((p) => p.id !== currentProjId) || sortedProjects[0];
      if (firstOtherProj) setSelectedProjectId(firstOtherProj.id);
    } catch {
      setModalError('Failed to load active corporate employees.');
    } finally {
      setIsLoadingEmpOptions(false);
    }
  };

  const handleCreateEmployeeTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmpId || !selectedProjectId) {
      setModalError('Please select both an employee and a target project site.');
      return;
    }
    setIsSubmitting(true);
    setModalError('');
    try {
      await api.post('/corporate/transfers', {
        corporateEmployeeId: selectedEmpId,
        toProjectId: selectedProjectId,
        startDate: transferDate,
        remarks: remarks.trim() || undefined,
      });
      toast.success('Personnel transfer executed.', { title: 'Transfer Created' });
      setIsEmpModalOpen(false);
      setRemarks('');
      await Promise.all([loadAllData(false), invalidateCrossSiteEmployeeCaches(queryClient)]);
    } catch (err: unknown) {
      const msg = extractErrorMessage(err, 'Failed to execute transfer.');
      setModalError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const openNewEquipmentTransferModal = async () => {
    setIsEqModalOpen(true);
    setEqModalError('');
    setEqPickerSearch('');
    setEqRemarks('');
    setSelectedEqId('');
    setEqTransferDate(new Date().toISOString().split('T')[0]);
    setIsLoadingEqOptions(true);
    try {
      const eqRes = await api.get('/corporate/equipment');
      const eqItems: EquipmentOption[] = eqRes.data?.items ?? [];
      setEquipmentList(eqItems);
      if (eqItems.length > 0) setSelectedEqId(eqItems[0].id);
      if (sortedProjects.length > 0) setSelectedEqProjectId(sortedProjects[0].id);
    } catch {
      setEqModalError('Failed to load corporate equipment catalog.');
    } finally {
      setIsLoadingEqOptions(false);
    }
  };

  const handleCreateEquipmentTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEqId) {
      setEqModalError('Please select an equipment item.');
      return;
    }
    setIsEqSubmitting(true);
    setEqModalError('');
    try {
      await api.post('/corporate/equipment/transfer', {
        corporateEquipmentId: selectedEqId,
        toProjectId: selectedEqProjectId || null,
        startDate: eqTransferDate,
        remarks: eqRemarks.trim() || undefined,
      });
      toast.success('Equipment transfer executed.', { title: 'Equipment Mobilized' });
      setIsEqModalOpen(false);
      setEqRemarks('');
      invalidateEquipmentTransferCaches();
      await loadAllData(false);
    } catch (err: unknown) {
      const msg = extractErrorMessage(err, 'Failed to execute equipment transfer.');
      setEqModalError(msg);
      toast.error(msg);
    } finally {
      setIsEqSubmitting(false);
    }
  };

  const filteredModalEmployees = useMemo(() => {
    const q = empPickerSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (emp) =>
        emp.fullName.toLowerCase().includes(q) ||
        emp.employeeCode.toLowerCase().includes(q) ||
        (emp.nicNo && emp.nicNo.toLowerCase().includes(q)),
    );
  }, [employees, empPickerSearch]);

  const filteredModalEquipment = useMemo(() => {
    const q = eqPickerSearch.trim().toLowerCase();
    if (!q) return equipmentList;
    return equipmentList.filter(
      (eq) =>
        eq.standardEquipmentNumber.toLowerCase().includes(q) ||
        eq.equipmentName.toLowerCase().includes(q) ||
        (eq.vehicleNo && eq.vehicleNo.toLowerCase().includes(q)),
    );
  }, [equipmentList, eqPickerSearch]);

  const selectedModalEmployee = useMemo(
    () => employees.find((e) => e.id === selectedEmpId) || null,
    [employees, selectedEmpId],
  );

  const selectedModalEquipment = useMemo(
    () => equipmentList.find((e) => e.id === selectedEqId) || null,
    [equipmentList, selectedEqId],
  );

  const hrUnsentTransferCount = useMemo(
    () =>
      transfers.filter(
        (t) =>
          Boolean(t.fromProjectId) &&
          (t.status === 'scheduled' || t.status === 'active' || t.status === 'transferred') &&
          !t.hrEmailSentAt &&
          isTransferableEmployeeTypeClient(t.corporateEmployee?.tradeGroup?.employeeType)
      ).length,
    [transfers]
  );

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0">
      {/* Page Header */}
      <PageHeader
        title="Inter-Project Transfers"
        subtitle="Track, review, and dispatch employee and equipment transfers across project sites"
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Transfers' }]}
        actions={
          <>
            {activeTab !== 'equipment' && hrUnsentTransferCount > 0 && (
              <Button
                variant="outline"
                icon={<Mail size={15} />}
                onClick={() => setIsSendHrModalOpen(true)}
              >
                Send to HR ({hrUnsentTransferCount})
              </Button>
            )}
            <button
              type="button"
              onClick={() => setIsGuideOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-sm font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors cursor-pointer"
            >
              <span>Transfer Guide</span>
              <HelpCircle size={15} />
            </button>
            {activeTab === 'equipment' ? (
              <Button
                variant="primary"
                icon={<Wrench size={15} />}
                onClick={openNewEquipmentTransferModal}
              >
                Transfer Equipment
              </Button>
            ) : (
              <Button
                variant="primary"
                icon={<GitMerge size={15} />}
                onClick={() => openNewEmployeeTransferModal()}
              >
                Transfer an Employee
              </Button>
            )}
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-xl px-4 py-3"
        >
          <div className="flex items-center gap-2">
            <XCircle size={16} className="shrink-0" />
            <span>{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => loadAllData(true)}>
            Retry
          </Button>
        </div>
      )}

      {/* Main Card Container (Photo-matched structure) */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden flex flex-col">
        {/* Card Tabs */}
        <div
          role="tablist"
          aria-label="Transfer ledger views"
          className="flex items-center gap-6 px-5 sm:px-6 border-b border-slate-200 dark:border-obsidian-700 overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'requests'}
            onClick={() => handleTabChange('requests')}
            className={[
              'inline-flex items-center gap-2 py-3.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap -mb-px',
              activeTab === 'requests'
                ? 'border-blue-700 dark:border-blue-500 text-blue-700 dark:text-blue-400 font-semibold'
                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200',
            ].join(' ')}
          >
            <Users size={15} />
            <span>Transfer Requests</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300">
              {transfers.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pending'}
            onClick={() => handleTabChange('pending')}
            className={[
              'inline-flex items-center gap-2 py-3.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap -mb-px',
              activeTab === 'pending'
                ? 'border-blue-700 dark:border-blue-500 text-blue-700 dark:text-blue-400 font-semibold'
                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200',
            ].join(' ')}
          >
            <Clock size={15} />
            <span>Pending Approvals</span>
            {pendingCount > 0 && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                {pendingCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'equipment'}
            onClick={() => handleTabChange('equipment')}
            className={[
              'inline-flex items-center gap-2 py-3.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap -mb-px',
              activeTab === 'equipment'
                ? 'border-blue-700 dark:border-blue-500 text-blue-700 dark:text-blue-400 font-semibold'
                : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200',
            ].join(' ')}
          >
            <Wrench size={15} />
            <span>Equipment Transfers</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300">
              {equipmentTransfers.length}
            </span>
          </button>
        </div>

        {/* Primary Filter Bar (5-slot layout matching reference photo) */}
        <div className="p-5 pb-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
            {/* 1. Search Input */}
            <div className="relative lg:col-span-4">
              <input
                type="text"
                aria-label={
                  activeTab === 'equipment'
                    ? 'Search by equipment number, name, or site'
                    : 'Search by employee name, code, or NIC'
                }
                placeholder={
                  activeTab === 'equipment'
                    ? 'Search by equipment no., name, or site…'
                    : 'Search by employee name, code, or NIC…'
                }
                value={search}
                onChange={(e) => updateActiveFilter('search', e.target.value)}
                className="w-full h-[44px] pl-3.5 pr-16 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 text-sm text-slate-800 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-colors"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => updateActiveFilter('search', '')}
                  className="absolute right-9 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:text-zinc-500 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
              <Search
                size={16}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500 pointer-events-none"
              />
            </div>

            {/* 2. Primary Dropdown 1 (Transfer Status / From Site) */}
            {activeTab === 'pending' ? (
              <FloatingField label="From Site (Releasing)" className="lg:col-span-2">
                <select
                  aria-label="Filter by releasing site"
                  value={fromSiteFilter}
                  onChange={(e) => updateActiveFilter('fromSiteFilter', e.target.value)}
                  className={FILTER_CONTROL_CLASS}
                >
                  <option value="all">All Sites</option>
                  <option value="hq">Central Pool</option>
                  {sortedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectCode} — {p.projectName}
                    </option>
                  ))}
                </select>
              </FloatingField>
            ) : (
              <FloatingField label="Transfer Status" className="lg:col-span-2">
                <select
                  aria-label="Filter by transfer status"
                  value={statusFilter}
                  onChange={(e) => updateActiveFilter('statusFilter', e.target.value)}
                  className={FILTER_CONTROL_CLASS}
                >
                  <option value="all">All</option>
                  <option value="active">Active</option>
                  {activeTab === 'requests' && (
                    <>
                      <option value="pending_approval">Pending Approval</option>
                      <option value="scheduled">Scheduled</option>
                    </>
                  )}
                  <option value="transferred">Transferred</option>
                  {activeTab === 'requests' && (
                    <>
                      <option value="rejected">Rejected</option>
                      <option value="cancelled">Cancelled</option>
                      <option value="released">Released</option>
                    </>
                  )}
                </select>
              </FloatingField>
            )}

            {/* 3. Primary Dropdown 2 (Transfer Type / To Site / From Site) */}
            {activeTab === 'requests' && (
              <FloatingField label="Transfer Type" className="lg:col-span-2">
                <select
                  aria-label="Filter by transfer type"
                  value={typeFilter}
                  onChange={(e) => updateActiveFilter('typeFilter', e.target.value as 'all' | TransferKind)}
                  className={FILTER_CONTROL_CLASS}
                >
                  <option value="all">All</option>
                  <option value="direct">Direct Transfer</option>
                  <option value="handshake">Site Handshake</option>
                  <option value="hq">Pool Mobilization</option>
                </select>
              </FloatingField>
            )}

            {activeTab === 'pending' && (
              <FloatingField label="To Site (Requesting)" className="lg:col-span-2">
                <select
                  aria-label="Filter by requesting site"
                  value={toSiteFilter}
                  onChange={(e) => updateActiveFilter('toSiteFilter', e.target.value)}
                  className={FILTER_CONTROL_CLASS}
                >
                  <option value="all">All Sites</option>
                  {sortedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectCode} — {p.projectName}
                    </option>
                  ))}
                </select>
              </FloatingField>
            )}

            {activeTab === 'equipment' && (
              <FloatingField label="From Site" className="lg:col-span-2">
                <select
                  aria-label="Filter by source site"
                  value={fromSiteFilter}
                  onChange={(e) => updateActiveFilter('fromSiteFilter', e.target.value)}
                  className={FILTER_CONTROL_CLASS}
                >
                  <option value="all">All Sites</option>
                  <option value="hq">Central Yard</option>
                  {sortedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectCode} — {p.projectName}
                    </option>
                  ))}
                </select>
              </FloatingField>
            )}

            {/* 4. Effective / Request Date Filter */}
            <FloatingField
              label={activeTab === 'pending' ? 'Requested Date' : 'Effective Date'}
              className="lg:col-span-2"
            >
              <div className="relative">
                <input
                  type="date"
                  aria-label="Filter by date"
                  value={exactDateFilter}
                  onChange={(e) => updateActiveFilter('exactDateFilter', e.target.value)}
                  className={`${FILTER_CONTROL_CLASS} pr-8 font-mono text-xs`}
                />
                {exactDateFilter && (
                  <button
                    type="button"
                    aria-label="Clear date filter"
                    onClick={() => updateActiveFilter('exactDateFilter', '')}
                    className="absolute right-8 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-600 dark:text-zinc-500 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </FloatingField>

            {/* 5. More Filters Button */}
            <div className="lg:col-span-2">
              <button
                type="button"
                aria-expanded={showMoreFilters}
                onClick={() => setShowMoreFilters((prev) => !prev)}
                className={[
                  'w-full h-[44px] px-3.5 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer',
                  showMoreFilters || extraFilterCount > 0
                    ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-500 text-blue-700 dark:text-blue-400'
                    : 'bg-white dark:bg-obsidian-850 border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800',
                ].join(' ')}
              >
                <SlidersHorizontal size={15} />
                <span>More Filters</span>
                {extraFilterCount > 0 && (
                  <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-blue-600 text-white leading-none">
                    {extraFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Expandable More Filters Tray */}
          {showMoreFilters && (
            <div className="mt-3 p-4 rounded-xl bg-slate-50/80 dark:bg-obsidian-850/70 border border-slate-200 dark:border-obsidian-700 space-y-3 animate-in fade-in duration-150">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {activeTab === 'requests' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">
                      From Site
                    </label>
                    <select
                      aria-label="Filter by source project"
                      value={fromSiteFilter}
                      onChange={(e) => updateActiveFilter('fromSiteFilter', e.target.value)}
                      className={FILTER_CONTROL_CLASS}
                    >
                      <option value="all">All Sites</option>
                      <option value="hq">Central Pool</option>
                      {sortedProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.projectCode} — {p.projectName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeTab !== 'pending' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">
                      To Site (Destination)
                    </label>
                    <select
                      aria-label="Filter by destination project"
                      value={toSiteFilter}
                      onChange={(e) => updateActiveFilter('toSiteFilter', e.target.value)}
                      className={FILTER_CONTROL_CLASS}
                    >
                      <option value="all">All Destination Sites</option>
                      {activeTab === 'equipment' && (
                        <option value="hq">Central Yard</option>
                      )}
                      {sortedProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.projectCode} — {p.projectName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeTab !== 'equipment' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">
                      Trade Group
                    </label>
                    <SearchableTradeGroupFilter
                      aria-label="Filter by trade group"
                      value={tradeGroupFilter}
                      onChange={(val) => updateActiveFilter('tradeGroupFilter', val)}
                      options={tradeGroups.map((tg) => ({ value: tg.id, label: tg.name }))}
                      allValue="all"
                      allLabel="All Trade Groups"
                      className="w-full"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">
                    Effective Date From
                  </label>
                  <input
                    type="date"
                    aria-label="Effective date from"
                    value={dateFromFilter}
                    onChange={(e) => updateActiveFilter('dateFromFilter', e.target.value)}
                    className={`${FILTER_CONTROL_CLASS} font-mono text-xs`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">
                    Effective Date To
                  </label>
                  <input
                    type="date"
                    aria-label="Effective date to"
                    value={dateToFilter}
                    onChange={(e) => updateActiveFilter('dateToFilter', e.target.value)}
                    className={`${FILTER_CONTROL_CLASS} font-mono text-xs`}
                  />
                </div>
              </div>

              {totalActiveFilters > 0 && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-200/80 dark:border-obsidian-700">
                  <span className="text-xs text-slate-500 dark:text-zinc-400">
                    {totalActiveFilters} active filter{totalActiveFilters !== 1 ? 's' : ''} applied
                  </span>
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                  >
                    <RotateCcw size={12} />
                    Clear all filters
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Quick reset strip when primary filters are active and More Filters is closed */}
          {!showMoreFilters && totalActiveFilters > 0 && (
            <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>
                Filtering {activeListLength} matching record{activeListLength !== 1 ? 's' : ''}
              </span>
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <RotateCcw size={11} />
                Reset filters ({totalActiveFilters})
              </button>
            </div>
          )}
        </div>

        {/* Table Section */}
        <div className="overflow-x-auto border-t border-slate-100 dark:border-obsidian-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50/70 dark:bg-obsidian-850/70 border-b border-slate-200 dark:border-obsidian-700 text-xs font-semibold text-slate-600 dark:text-zinc-300">
                <th className="px-6 py-3.5 text-left">
                  {activeTab === 'equipment' ? 'Equipment' : 'Employee Name'}
                </th>
                <th className="px-4 py-3.5 text-left">Transfer Type &amp; Route</th>
                <th className="px-4 py-3.5 text-left">Transfer Status</th>
                <th className="px-4 py-3.5 text-left">
                  <button
                    type="button"
                    onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                    className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-zinc-200 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                    title="Sort by effective date"
                  >
                    <span>{activeTab === 'pending' ? 'Requested Date' : 'Effective Date'}</span>
                    {sortOrder === 'desc' ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
                  </button>
                </th>
                <th className="px-6 py-3.5 text-right">Action</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-obsidian-800">
              {isLoading ? (
                [...Array(5)].map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="px-6 py-4">
                      <div className="h-4 bg-slate-100 dark:bg-obsidian-800 rounded w-36 mb-1.5" />
                      <div className="h-3 bg-slate-100 dark:bg-obsidian-800 rounded w-24" />
                    </td>
                    <td className="px-4 py-4">
                      <div className="h-4 bg-slate-100 dark:bg-obsidian-800 rounded w-28 mb-1.5" />
                      <div className="h-3 bg-slate-100 dark:bg-obsidian-800 rounded w-32" />
                    </td>
                    <td className="px-4 py-4">
                      <div className="h-6 bg-slate-100 dark:bg-obsidian-800 rounded-full w-28" />
                    </td>
                    <td className="px-4 py-4">
                      <div className="h-4 bg-slate-100 dark:bg-obsidian-800 rounded w-24" />
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="h-4 bg-slate-100 dark:bg-obsidian-800 rounded w-20 ml-auto" />
                    </td>
                  </tr>
                ))
              ) : activeListLength === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-2 max-w-sm mx-auto">
                      <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-obsidian-850 flex items-center justify-center text-slate-400 dark:text-zinc-500 mb-1">
                        {activeTab === 'equipment' ? <Wrench size={20} /> : <GitMerge size={20} />}
                      </div>
                      <p className="text-sm font-semibold text-slate-700 dark:text-zinc-200">
                        {activeTab === 'pending'
                          ? 'No pending transfer approvals'
                          : 'No transfer records found'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-zinc-400">
                        {totalActiveFilters > 0
                          ? 'Try adjusting or clearing your search and filter criteria.'
                          : activeTab === 'pending'
                          ? 'All site-to-site transfer requests have been processed.'
                          : 'Execute a new transfer to start tracking inter-project movements.'}
                      </p>
                      {totalActiveFilters > 0 ? (
                        <Button variant="outline" size="sm" onClick={clearAllFilters} className="mt-2">
                          Clear all filters
                        </Button>
                      ) : activeTab !== 'pending' ? (
                        <Button
                          variant="primary"
                          size="sm"
                          className="mt-2"
                          onClick={() =>
                            activeTab === 'equipment'
                              ? openNewEquipmentTransferModal()
                              : openNewEmployeeTransferModal()
                          }
                        >
                          {activeTab === 'equipment' ? 'Transfer Equipment' : 'Transfer an Employee'}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ) : activeTab === 'equipment' ? (
                pagedEquipmentTransfers.map((t) => (
                  <tr
                    key={t.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-obsidian-850/60 transition-colors"
                  >
                    <td className="px-6 py-4">
                      <div className="font-semibold text-slate-900 dark:text-zinc-50">
                        {t.corporateEquipment?.equipmentName ?? '—'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-zinc-400 font-mono mt-0.5">
                        {t.corporateEquipment?.standardEquipmentNumber}
                        {t.corporateEquipment?.vehicleNo ? ` · ${t.corporateEquipment.vehicleNo}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <div className="text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                        {t.toProjectId ? 'Fleet Dispatch' : 'Yard Return'}
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 font-mono text-slate-700 dark:text-zinc-300">
                          {t.fromProject?.projectCode ?? 'Central Yard'}
                        </span>
                        <ArrowRight size={12} className="text-slate-400 dark:text-zinc-500 shrink-0" />
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 font-mono text-blue-700 dark:text-blue-400 font-medium">
                          {t.toProject?.projectCode ?? 'Central Yard'}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <TransferStatusPill status={t.status} />
                    </td>
                    <td className="px-4 py-4 text-slate-700 dark:text-zinc-200 whitespace-nowrap">
                      <div className="font-medium">{formatDisplayDate(t.startDate)}</div>
                      {t.endDate && (
                        <div className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">
                          Ended {formatDisplayDate(t.endDate)}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedEqTransfer(t)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                      >
                        <span>View Details</span>
                        <ChevronRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                pagedEmployeeTransfers.map((t) => {
                  const kind = classifyTransferType(t);
                  return (
                    <tr
                      key={t.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-obsidian-850/60 transition-colors"
                    >
                      <td className="px-6 py-4">
                        <div className="font-semibold text-slate-900 dark:text-zinc-50">
                          {t.corporateEmployee?.fullName ?? '—'}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono">{t.corporateEmployee?.employeeCode ?? '—'}</span>
                          {t.corporateEmployee?.tradeGroup?.name && (
                            <>
                              <span className="text-slate-300 dark:text-zinc-600">·</span>
                              <span>{t.corporateEmployee.tradeGroup.name}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="text-xs font-medium text-slate-700 dark:text-zinc-200 mb-1">
                          {TRANSFER_TYPE_LABELS[kind]}
                        </div>
                        <div className="inline-flex items-center gap-1.5 text-xs">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 font-mono text-slate-700 dark:text-zinc-300">
                            {t.fromProject?.projectCode ?? 'Central Pool'}
                          </span>
                          <ArrowRight size={12} className="text-slate-400 dark:text-zinc-500 shrink-0" />
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 font-mono text-blue-700 dark:text-blue-400 font-medium">
                            {t.toProject?.projectCode ?? '—'}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex flex-col items-start gap-1">
                          <TransferStatusPill status={t.status} />
                          {/* Only INTERNAL transfers are eligible for HR email dispatch; hide badge for legacy external transfer rows. */}
                          {Boolean(t.fromProjectId) &&
                            (t.status === 'active' || t.status === 'transferred') &&
                            isTransferableEmployeeTypeClient(t.corporateEmployee?.tradeGroup?.employeeType) && (
                            <span
                              className={[
                                'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border',
                                t.hrEmailSentAt
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
                                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
                              ].join(' ')}
                            >
                              <Mail size={10} />
                              {t.hrEmailSentAt ? 'HR Sent' : 'HR Pending'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4 text-slate-700 dark:text-zinc-200 whitespace-nowrap">
                        <div className="font-medium">{formatDisplayDate(t.startDate)}</div>
                        {t.endDate ? (
                          <div className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">
                            Ended {formatDisplayDate(t.endDate)}
                          </div>
                        ) : t.createdAt ? (
                          <div className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">
                            Logged {formatDisplayDate(t.createdAt)}
                          </div>
                        ) : null}
                      </td>

                      <td className="px-6 py-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEmpDetails(t)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 cursor-pointer"
                        >
                          <span>
                            {t.status === 'pending_approval' ? 'Review & Action' : 'View Details'}
                          </span>
                          <ChevronRight size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer (matching reference photo) */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-100 dark:border-obsidian-800 flex flex-col sm:flex-row items-center justify-between gap-3 bg-white dark:bg-obsidian-900">
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-zinc-400">
            <span>
              {activeListLength === 0
                ? 'Showing 0 entries'
                : `Showing ${startIdx + 1} to ${endIdx} of ${activeListLength} entries`}
            </span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-xs text-slate-700 dark:text-zinc-200 cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-600"
            >
              <option value={10}>10 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-850 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
            >
              <ChevronLeft size={14} />
              <span>Previous</span>
            </button>

            {buildPageRange(safePage, totalPages).map((item, index) =>
              item === 'ellipsis' ? (
                <span
                  key={`el-${index}`}
                  className="px-2 text-xs text-slate-400 dark:text-zinc-500 select-none"
                >
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  onClick={() => setCurrentPage(item)}
                  aria-current={item === safePage ? 'page' : undefined}
                  className={[
                    'min-w-[32px] h-8 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                    item === safePage
                      ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30'
                      : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-850',
                  ].join(' ')}
                >
                  {item}
                </button>
              ),
            )}

            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 disabled:opacity-40 disabled:text-slate-400 disabled:pointer-events-none cursor-pointer transition-colors"
            >
              <span>Next</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* ── Employee Transfer Details SlidePanel ──────────────────────────────── */}
      <SlidePanel
        open={Boolean(selectedEmpTransfer)}
        onClose={() => setSelectedEmpTransfer(null)}
        title={selectedEmpTransfer?.corporateEmployee?.fullName || 'Transfer Details'}
        subtitle={
          selectedEmpTransfer
            ? `${selectedEmpTransfer.corporateEmployee?.employeeCode || ''} · ${TRANSFER_TYPE_LABELS[classifyTransferType(selectedEmpTransfer)]}`
            : undefined
        }
        icon={<ArrowRightLeft size={18} />}
        size="lg"
      >
        {selectedEmpTransfer && (
          <div className="space-y-5">
            {/* Status + Route Card */}
            <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                  Transfer Status
                </span>
                <TransferStatusPill status={selectedEmpTransfer.status} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-center pt-2 border-t border-slate-200/80 dark:border-obsidian-700">
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">From Site</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-zinc-50 flex items-center gap-1.5 mt-0.5">
                    <Building2 size={14} className="text-slate-400 shrink-0" />
                    <span>
                      {selectedEmpTransfer.fromProject
                        ? `${selectedEmpTransfer.fromProject.projectCode} — ${selectedEmpTransfer.fromProject.projectName || ''}`
                        : 'Central Pool'}
                    </span>
                  </div>
                </div>
                <div className="hidden sm:flex justify-center">
                  <ArrowRight size={18} className="text-blue-600 dark:text-blue-400" />
                </div>
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400">To Site</div>
                  <div className="text-sm font-semibold text-blue-700 dark:text-blue-400 flex items-center gap-1.5 mt-0.5">
                    <Building2 size={14} className="shrink-0" />
                    <span>
                      {selectedEmpTransfer.toProject
                        ? `${selectedEmpTransfer.toProject.projectCode} — ${selectedEmpTransfer.toProject.projectName || ''}`
                        : '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <div className="text-slate-500 dark:text-zinc-400 mb-0.5">Employee Code</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-zinc-100">
                  {selectedEmpTransfer.corporateEmployee?.employeeCode || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400 mb-0.5">NIC Number</div>
                <div className="font-mono text-slate-800 dark:text-zinc-200">
                  {selectedEmpTransfer.corporateEmployee?.nicNo || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400 mb-0.5">Trade Group</div>
                <div className="font-medium text-slate-800 dark:text-zinc-200">
                  {selectedEmpTransfer.corporateEmployee?.tradeGroup?.name || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400 mb-0.5 flex items-center justify-between gap-2">
                  <span>Effective / Start Date</span>
                  {['active', 'scheduled', 'transferred'].includes(selectedEmpTransfer.status) && !isEditingStartDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditStartDateValue(toIsoDateKey(selectedEmpTransfer.startDate));
                        setEditStartDateError('');
                        setIsEditingStartDate(true);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      <Pencil size={11} />
                      Edit
                    </button>
                  )}
                </div>
                {isEditingStartDate ? (
                  <div className="space-y-1.5 mt-1">
                    <input
                      type="date"
                      aria-label="Edit effective date"
                      value={editStartDateValue}
                      onChange={(e) => {
                        setEditStartDateValue(e.target.value);
                        setEditStartDateError('');
                      }}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-850 font-mono text-xs text-slate-900 dark:text-zinc-100 focus:outline-hidden focus:ring-2 focus:ring-blue-600"
                    />
                    {editStartDateError && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 leading-snug">
                        {editStartDateError}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isSavingStartDate}
                        onClick={handleSaveEffectiveDate}
                        className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        {isSavingStartDate ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        disabled={isSavingStartDate}
                        onClick={() => {
                          setIsEditingStartDate(false);
                          setEditStartDateError('');
                        }}
                        className="px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="font-medium text-slate-900 dark:text-zinc-100 flex items-center gap-1">
                    <Calendar size={12} className="text-slate-400" />
                    {formatDisplayDate(selectedEmpTransfer.startDate)}
                  </div>
                )}
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400 mb-0.5">End Date</div>
                <div className="font-medium text-slate-800 dark:text-zinc-200">
                  {selectedEmpTransfer.endDate ? formatDisplayDate(selectedEmpTransfer.endDate) : 'Ongoing'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400 mb-0.5">Logged At</div>
                <div className="font-medium text-slate-800 dark:text-zinc-200">
                  {formatDisplayDate(selectedEmpTransfer.createdAt)}
                </div>
              </div>
            </div>

            {/* Remarks */}
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-1">Remarks</div>
              <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-xs text-slate-700 dark:text-zinc-300">
                {selectedEmpTransfer.remarks || 'No remarks recorded.'}
              </div>
            </div>

            {/* Pending Approval Action Controls for Super Admin */}
            {selectedEmpTransfer.status === 'pending_approval' && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/60 dark:bg-amber-500/10 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <ShieldCheck size={15} className="text-amber-600 dark:text-amber-400" />
                  <span>2-Way Handshake Authorization (Super Admin Override)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Effective Release Date"
                    type="date"
                    value={releaseDateInput}
                    onChange={(e) => setReleaseDateInput(e.target.value)}
                    className="font-mono"
                  />
                  <Input
                    label="Release Remarks (Optional)"
                    type="text"
                    placeholder="e.g. Approved by Head Office"
                    value={releaseRemarksInput}
                    onChange={(e) => setReleaseRemarksInput(e.target.value)}
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={isApproving}
                    onClick={() => setRejectTarget(selectedEmpTransfer)}
                  >
                    Reject Request
                  </Button>
                  <Button
                    variant="emerald"
                    size="sm"
                    isLoading={isApproving}
                    loadingText="Approving…"
                    onClick={handleApproveTransfer}
                  >
                    Approve &amp; Release
                  </Button>
                </div>
              </div>
            )}

            {/* Footer Actions */}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-obsidian-700">
              {/* External (SUPPLY/FOREIGN) employees can no longer be transferred, so hide the CTA on legacy records. */}
              {selectedEmpTransfer.status === 'active' &&
              isTransferableEmployeeTypeClient(selectedEmpTransfer.corporateEmployee?.tradeGroup?.employeeType) ? (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<GitMerge size={14} />}
                  onClick={() => {
                    const empId = selectedEmpTransfer.corporateEmployeeId;
                    setSelectedEmpTransfer(null);
                    openNewEmployeeTransferModal(empId);
                  }}
                >
                  Transfer to Another Site
                </Button>
              ) : (
                <span />
              )}
              <Button variant="outline" size="sm" onClick={() => setSelectedEmpTransfer(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </SlidePanel>

      {/* ── Equipment Transfer Details SlidePanel ─────────────────────────────── */}
      <SlidePanel
        open={Boolean(selectedEqTransfer)}
        onClose={() => setSelectedEqTransfer(null)}
        title={selectedEqTransfer?.corporateEquipment?.equipmentName || 'Equipment Transfer Details'}
        subtitle={selectedEqTransfer?.corporateEquipment?.standardEquipmentNumber}
        icon={<Wrench size={18} />}
      >
        {selectedEqTransfer && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850 p-3.5">
              <div>
                <div className="text-slate-500 dark:text-zinc-400">Route</div>
                <div className="font-semibold text-sm text-slate-900 dark:text-zinc-50 flex items-center gap-2 mt-1">
                  <span>{selectedEqTransfer.fromProject?.projectCode ?? 'Central Yard'}</span>
                  <ArrowRight size={14} className="text-blue-600" />
                  <span className="text-blue-700 dark:text-blue-400">
                    {selectedEqTransfer.toProject?.projectCode ?? 'Central Yard'}
                  </span>
                </div>
              </div>
              <TransferStatusPill status={selectedEqTransfer.status} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-slate-500 dark:text-zinc-400">Equipment No.</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-zinc-100 mt-0.5">
                  {selectedEqTransfer.corporateEquipment?.standardEquipmentNumber || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400">Vehicle / Reg No.</div>
                <div className="font-mono text-slate-800 dark:text-zinc-200 mt-0.5">
                  {selectedEqTransfer.corporateEquipment?.vehicleNo || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400">Effective Date</div>
                <div className="font-medium text-slate-900 dark:text-zinc-100 mt-0.5">
                  {formatDisplayDate(selectedEqTransfer.startDate)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-zinc-400">End Date</div>
                <div className="font-medium text-slate-800 dark:text-zinc-200 mt-0.5">
                  {selectedEqTransfer.endDate ? formatDisplayDate(selectedEqTransfer.endDate) : 'Ongoing'}
                </div>
              </div>
            </div>

            <div>
              <div className="text-slate-500 dark:text-zinc-400 mb-1">Remarks</div>
              <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 px-3 py-2.5 text-slate-700 dark:text-zinc-300">
                {selectedEqTransfer.remarks || 'No remarks recorded.'}
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-obsidian-700">
              <Button variant="outline" size="sm" onClick={() => setSelectedEqTransfer(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </SlidePanel>

      {/* ── New Employee Transfer SlidePanel ──────────────────────────────────── */}
      <SlidePanel
        open={isEmpModalOpen}
        onClose={() => setIsEmpModalOpen(false)}
        title="Transfer an Employee"
        subtitle="Dispatch personnel to a target project site, automatically closing any prior active site assignment."
        icon={<GitMerge size={18} />}
      >
        <form onSubmit={handleCreateEmployeeTransfer} className="space-y-4">
          <FormErrorBanner message={modalError} />

          <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/60 dark:bg-blue-500/10 px-3 py-2 text-[11px] text-blue-900 dark:text-blue-200">
            Only <strong>INTERNAL</strong> employees can be transferred (same employee code moves across sites). External workers receive a new employee code when registered at a new site.
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                Find Employee
              </label>
              {isLoadingEmpOptions && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  <Loader2 size={12} className="animate-spin" />
                  Loading employees…
                </span>
              )}
            </div>
            <input
              type="text"
              placeholder="Filter employee list by name, code, or NIC…"
              value={empPickerSearch}
              disabled={isLoadingEmpOptions}
              onChange={(e) => setEmpPickerSearch(e.target.value)}
              className="w-full h-9 px-3 mb-2 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-xs text-slate-800 dark:text-zinc-100 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-hidden focus:ring-2 focus:ring-blue-600"
            />
            <Select
              label="Select Employee"
              required
              disabled={isLoadingEmpOptions || isSubmitting}
              value={selectedEmpId}
              onChange={(e) => setSelectedEmpId(e.target.value)}
            >
              <option value="">
                {isLoadingEmpOptions
                  ? 'Loading active employees…'
                  : filteredModalEmployees.length === 0
                    ? '-- No matching employees --'
                    : '-- Choose Employee --'}
              </option>
              {filteredModalEmployees.map((emp) => {
                const siteCode = emp.activeProject?.projectCode || emp.currentProject?.projectCode;
                return (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} — {emp.fullName} {siteCode ? `(${siteCode})` : '(Central Pool)'}
                  </option>
                );
              })}
            </Select>
          </div>

          {selectedModalEmployee && (
            <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-xs flex items-center justify-between">
              <span className="text-slate-500 dark:text-zinc-400">Current Station:</span>
              <span className="font-mono font-semibold text-slate-800 dark:text-zinc-100">
                {selectedModalEmployee.activeProject?.projectCode ||
                  selectedModalEmployee.currentProject?.projectCode ||
                  'Central Pool'}
              </span>
            </div>
          )}

          <Select
            label="Target Project Site"
            required
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
          >
            <option value="">-- Choose Target Project --</option>
            {sortedProjects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.projectCode} — {proj.projectName}
              </option>
            ))}
          </Select>

          <Input
            label="Effective Transfer Date"
            required
            type="date"
            value={transferDate}
            onChange={(e) => setTransferDate(e.target.value)}
            className="font-mono"
          />

          <Input
            label="Remarks (Optional)"
            type="text"
            placeholder="e.g. Reallocated for Phase 2 foundation works"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button variant="outline" onClick={() => setIsEmpModalOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isLoadingEmpOptions}
              isLoading={isSubmitting}
              loadingText="Transferring…"
            >
              Execute Transfer
            </Button>
          </div>
        </form>
      </SlidePanel>

      {/* ── New Equipment Transfer SlidePanel ─────────────────────────────────── */}
      <SlidePanel
        open={isEqModalOpen}
        onClose={() => setIsEqModalOpen(false)}
        title="Transfer Equipment"
        subtitle="Mobilize machinery to a project site or return it to the Central Equipment Yard."
        icon={<Wrench size={18} />}
      >
        <form onSubmit={handleCreateEquipmentTransfer} className="space-y-4">
          <FormErrorBanner message={eqModalError} />

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                Find Equipment
              </label>
              {isLoadingEqOptions && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  <Loader2 size={12} className="animate-spin" />
                  Loading equipment…
                </span>
              )}
            </div>
            <input
              type="text"
              placeholder="Filter equipment by number, name, or reg no…"
              value={eqPickerSearch}
              disabled={isLoadingEqOptions}
              onChange={(e) => setEqPickerSearch(e.target.value)}
              className="w-full h-9 px-3 mb-2 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-xs text-slate-800 dark:text-zinc-100 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-hidden focus:ring-2 focus:ring-blue-600"
            />
            <Select
              label="Select Equipment"
              required
              disabled={isLoadingEqOptions || isEqSubmitting}
              value={selectedEqId}
              onChange={(e) => setSelectedEqId(e.target.value)}
            >
              <option value="">
                {isLoadingEqOptions
                  ? 'Loading corporate equipment…'
                  : filteredModalEquipment.length === 0
                    ? '-- No matching equipment --'
                    : '-- Choose Equipment --'}
              </option>
              {filteredModalEquipment.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.standardEquipmentNumber} — {eq.equipmentName}
                </option>
              ))}
            </Select>
          </div>

          {selectedModalEquipment && (
            <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2.5 text-xs flex items-center justify-between">
              <span className="text-slate-500 dark:text-zinc-400">Current Location:</span>
              <span className="font-mono font-semibold text-slate-800 dark:text-zinc-100">
                {selectedModalEquipment.currentProject?.projectCode || 'Central Yard'}
              </span>
            </div>
          )}

          <Select
            label="Destination Site"
            value={selectedEqProjectId}
            onChange={(e) => setSelectedEqProjectId(e.target.value)}
          >
            <option value="">Central Equipment Yard (Release from Site)</option>
            {sortedProjects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.projectCode} — {proj.projectName}
              </option>
            ))}
          </Select>

          <Input
            label="Effective Transfer Date"
            required
            type="date"
            value={eqTransferDate}
            onChange={(e) => setEqTransferDate(e.target.value)}
            className="font-mono"
          />

          <Input
            label="Remarks (Optional)"
            type="text"
            placeholder="e.g. Dispatched for piling operations"
            value={eqRemarks}
            onChange={(e) => setEqRemarks(e.target.value)}
          />

          <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
            <Button variant="outline" onClick={() => setIsEqModalOpen(false)} disabled={isEqSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isLoadingEqOptions}
              isLoading={isEqSubmitting}
              loadingText="Mobilizing…"
            >
              Execute Transfer
            </Button>
          </div>
        </form>
      </SlidePanel>

      {/* ── Transfer Workflow Guide SlidePanel ────────────────────────────────── */}
      <SlidePanel
        open={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        title="How Inter-Project Transfers Work"
        subtitle="Summary of MAGA personnel and fleet transfer workflows"
        icon={<HelpCircle size={18} />}
      >
        <div className="space-y-4 text-xs text-slate-700 dark:text-zinc-300 leading-relaxed">
          <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 p-3.5 bg-slate-50/70 dark:bg-obsidian-850 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-zinc-100">
              1. Direct Transfer (Super Admin)
            </div>
            <p>
              Use <strong>Transfer an Employee</strong> or <strong>Transfer Equipment</strong> to immediately
              reassign personnel or machinery. Prior active site assignments are automatically closed
              with status <span className="font-mono">transferred</span>.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-obsidian-700 p-3.5 bg-slate-50/70 dark:bg-obsidian-850 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-zinc-100">
              2. 2-Way Site Handshake Requests
            </div>
            <p>
              When a Site Admin requests an employee from another project, the record enters{' '}
              <strong>Pending Approval</strong>. Releasing Project Managers can approve via email/site
              portal, or Super Admin can review, adjust the effective release date, and authorize or
              reject directly under the <strong>Pending Approvals</strong> tab.
            </p>
          </div>

          <div className="flex justify-end pt-2">
            <Button variant="outline" size="sm" onClick={() => setIsGuideOpen(false)}>
              Got it
            </Button>
          </div>
        </div>
      </SlidePanel>

      {/* ── Reject Transfer Reason Dialog ─────────────────────────────────────── */}
      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title="Reject Transfer Request"
        subtitle={
          rejectTarget
            ? `${rejectTarget.corporateEmployee?.fullName || ''} (${rejectTarget.corporateEmployee?.employeeCode || ''})`
            : undefined
        }
        description="Decline this inter-site transfer request. The employee will remain active at their current station and the requesting project will be notified."
        confirmLabel="Reject Transfer"
        confirmVariant="danger"
        requireReason
        reasonLabel="Rejection Reason *"
        reasonPlaceholder="e.g. Employee required for ongoing concrete pour until Friday"
        isProcessing={isRejecting}
        onConfirm={handleConfirmReject}
        onClose={() => setRejectTarget(null)}
      />

      {/* ── Batch Send Approved Transfers to HR Modal ─────────────────────────── */}
      <SendTransfersToHrModal
        isOpen={isSendHrModalOpen}
        onClose={() => setIsSendHrModalOpen(false)}
        onSuccess={() => {
          void loadAllData(false);
        }}
      />
    </div>
  );
}
