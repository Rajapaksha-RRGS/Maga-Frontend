import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  Check,
  Clock,
  UserPlus,
  Building2,
  X,
  Loader2,
  Users,
  RotateCcw,
  Mail,
} from 'lucide-react';
import api, { getCurrentTenantId } from '../config/api';
import { toast } from '../context/ToastContext';
import { useEmployees } from '../features/employees/hooks/useEmployees';
import { invalidateSiteLaborPool } from '../features/supervisor/hooks/useSiteLaborPoolQueries';
import EmployeeTable from '../features/employees/components/EmployeeTable';
import EmployeeCardList from '../features/employees/components/EmployeeCardList';
import EmployeeForm from '../features/employees/components/EmployeeForm';
import EmployeeFilters from '../features/employees/components/EmployeeFilters';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import EmptyState from '../components/EmptyState';
import EmployeeImportView from '../features/employees/components/EmployeeImportView';
import DirectSiteRegisterModal from '../features/employees/components/DirectSiteRegisterModal';
import SendToHeadOfficeModal from '../features/employees/components/SendToHeadOfficeModal';
import SendTransfersToHrModal, {
  type PendingHrTransferItem,
} from '../features/employees/components/SendTransfersToHrModal';
import ResignEmployeeModal from '../features/employees/components/ResignEmployeeModal';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import ConfirmDialog from '../components/ConfirmDialog';
import ConstructionLottieLoader from '../components/ConstructionLottieLoader';
import type { CorporateEmployee } from '../features/master-import/services/corporateMasterService';
import type { Employee, EmployeeFormData } from '../features/employees/services/employeeService';
import type { BusinessPartner } from '../features/business-partners/services/businessPartnerService';
import * as businessPartnerService from '../features/business-partners/services/businessPartnerService';
import { isExternalEmployeeTypeClient } from '../utils/employeeTypes';

interface PendingTransferItem {
  id: string;
  corporateEmployee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    nicNo: string;
    tradeGroup?: { name: string };
  };
  fromProject?: { id: string; projectCode: string; projectName: string };
  toProject?: { id: string; projectCode: string; projectName: string };
  startDate: string;
  remarks?: string;
}

export default function EmployeesPage() {
  const {
    employees,
    filteredEmployees,
    isLoading,
    error,
    search,
    setSearch,
    businessPartnerFilter,
    setBusinessPartnerFilter,
    tradeGroupFilter,
    setTradeGroupFilter,
    statusFilter,
    setStatusFilter,
    clearFilters,
    businessPartners,
    tradeGroups,
    batchEnrollEmployees,
    addEmployee,
    updateEmployee,
    activateEmployee,
    deactivateEmployee,
    resignEmployee,
    toggleStatus,
    deleteEmployee,
    refresh,
  } = useEmployees();

  const queryClient = useQueryClient();
  const tenantId = getCurrentTenantId() || 'default';
  const partnersQueryKey = useMemo(() => ['business-partners', 'corporate', tenantId] as const, [tenantId]);
  const transfersQueryKey = useMemo(() => ['corporate-transfers-pending', tenantId] as const, [tenantId]);
  const hrPendingTransfersQueryKey = useMemo(() => ['corporate-transfers-hr-pending', tenantId] as const, [tenantId]);

  const [panelOpen, setPanelOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [isProcessingTransfer, setIsProcessingTransfer] = useState(false);
  const [isDirectRegisterModalOpen, setIsDirectRegisterModalOpen] = useState(false);
  const [isSendHoModalOpen, setIsSendHoModalOpen] = useState(false);
  const [isSendTransfersHrModalOpen, setIsSendTransfersHrModalOpen] = useState(false);
  const [releasingTransfer, setReleasingTransfer] = useState<PendingTransferItem | null>(null);
  const [effectiveReleaseDate, setEffectiveReleaseDate] = useState<string>('');
  const [releaseRemarks, setReleaseRemarks] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'workforce' | 'transfers'>('workforce');
  const [rejectingTransfer, setRejectingTransfer] = useState<{
    item: PendingTransferItem;
    isOutbound: boolean;
  } | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState<Employee | null>(null);
  const [isDeletingEmployee, setIsDeletingEmployee] = useState(false);
  const [deleteWarning, setDeleteWarning] = useState<string | null>(null);
  const [resigningEmployee, setResigningEmployee] = useState<Employee | null>(null);
  const [isResigningEmployee, setIsResigningEmployee] = useState(false);

  const {
    data: registeredPartners = [],
    isLoading: loadingPartners,
    refetch: refetchPartners,
  } = useQuery<BusinessPartner[]>({
    queryKey: partnersQueryKey,
    queryFn: () => businessPartnerService.getAll('corporate', true),
    staleTime: 5 * 60 * 1000, // 5m: corporate partner catalog rarely changes
    gcTime: 15 * 60 * 1000,
  });

  const { data: transfersData, refetch: refetchTransfers } = useQuery<{
    inbound: PendingTransferItem[];
    outbound: PendingTransferItem[];
  }>({
    queryKey: transfersQueryKey,
    queryFn: async () => {
      const res = await api.get('/corporate/transfers/pending');
      return {
        inbound: res.data?.inboundItems || res.data?.items || [],
        outbound: res.data?.outboundItems || [],
      };
    },
    staleTime: 30 * 1000, // 30s: operational multi-site transfer handshakes
    gcTime: 10 * 60 * 1000,
  });

  const pendingTransfers = useMemo(
    () => transfersData?.inbound ?? [],
    [transfersData?.inbound]
  );
  const outboundTransfers = useMemo(
    () => transfersData?.outbound ?? [],
    [transfersData?.outbound]
  );

  const { data: hrPendingTransfersData, refetch: refetchHrPendingTransfers } = useQuery<{
    total: number;
    recipientConfigured: boolean;
    recipientEmail: string | null;
    items: PendingHrTransferItem[];
  }>({
    queryKey: hrPendingTransfersQueryKey,
    queryFn: async () => {
      const res = await api.get('/corporate/transfers/hr-dispatch-pending');
      return {
        total: res.data?.total ?? 0,
        recipientConfigured: Boolean(res.data?.recipientConfigured),
        recipientEmail: res.data?.recipientEmail || null,
        items: res.data?.items || [],
      };
    },
    staleTime: 30 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  const hrPendingTransfers = useMemo(
    () => hrPendingTransfersData?.items ?? [],
    [hrPendingTransfersData?.items]
  );

  const showFeedback = (type: 'success' | 'error', message: string) => {
    if (type === 'success') {
      toast.success(message);
    } else {
      toast.error(message);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && releasingTransfer && !isProcessingTransfer) {
        setReleasingTransfer(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [releasingTransfer, isProcessingTransfer]);

  const handledReviewIdRef = useRef<string | null>(null);

  // Open Releasing PM modal to allow reviewing requested date and adjusting actual release date
  const openReleaseModal = useCallback((req: PendingTransferItem) => {
    setReleasingTransfer(req);
    const reqDate = req.startDate ? req.startDate.split('T')[0] : new Date().toISOString().split('T')[0];
    setEffectiveReleaseDate(reqDate);
    setReleaseRemarks('');
  }, []);

  // Direct link listener from official MAGA email: ?action=review-transfer&id=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const transferId = params.get('id');

    if (
      action === 'review-transfer' &&
      transferId &&
      handledReviewIdRef.current !== transferId &&
      pendingTransfers.length > 0
    ) {
      const match = pendingTransfers.find((t) => t.id === transferId);
      if (match) {
        handledReviewIdRef.current = transferId;
        let cancelled = false;
        Promise.resolve().then(() => {
          if (cancelled) return;
          setActiveTab('transfers');
          openReleaseModal(match);
        });
        return () => {
          cancelled = true;
        };
      }
    }
  }, [pendingTransfers, openReleaseModal]);

  const handleConfirmRelease = async () => {
    if (!releasingTransfer) return;
    setIsProcessingTransfer(true);
    try {
      await api.post(`/corporate/transfers/${releasingTransfer.id}/approve`, {
        effectiveReleaseDate: effectiveReleaseDate || undefined,
        releaseRemarks: releaseRemarks.trim() || undefined,
      });
      showFeedback(
        'success',
        `Personnel ${releasingTransfer.corporateEmployee?.fullName || ''} (${releasingTransfer.corporateEmployee?.employeeCode || ''}) successfully released effective ${effectiveReleaseDate}. Auto-transfer complete.`
      );
      setReleasingTransfer(null);
      await Promise.all([refresh(), refetchTransfers(), invalidateSiteLaborPool(queryClient)]);
    } catch (err: any) {
      showFeedback('error', err.response?.data?.error || err.message || 'Failed to approve transfer');
    } finally {
      setIsProcessingTransfer(false);
    }
  };

  const openRejectModal = (item: PendingTransferItem, isOutbound = false) => {
    setRejectingTransfer({ item, isOutbound });
  };

  const handleConfirmReject = async (reason?: string) => {
    if (!rejectingTransfer || !reason) return;
    setIsProcessingTransfer(true);
    try {
      await api.post(`/corporate/transfers/${rejectingTransfer.item.id}/reject`, { reason });
      showFeedback(
        'success',
        rejectingTransfer.isOutbound
          ? 'Outbound transfer request cancelled.'
          : 'Transfer release request rejected.'
      );
      setRejectingTransfer(null);
      await refetchTransfers();
    } catch (err: any) {
      showFeedback('error', err.response?.data?.error || err.message || 'Failed to update transfer');
    } finally {
      setIsProcessingTransfer(false);
    }
  };

  const existingCodes = useMemo(() => {
    return new Set(employees.map((e) => (e.employeeCode || e.id).toUpperCase()));
  }, [employees]);

  const handleBatchImport = async (items: CorporateEmployee[]) => {
    try {
      const payload = items.map((item) => {
        const isInternal = !isExternalEmployeeTypeClient(item.employeeType);
        const partnerCodeOrName = isInternal
          ? ''
          : (item.businessPartnerCode || item.businessPartnerName || item.businessPartner || '');
        const matchedPartner = partnerCodeOrName
          ? registeredPartners.find(
              (p) =>
                p.code.toLowerCase() === partnerCodeOrName.toLowerCase() ||
                p.name.toLowerCase() === partnerCodeOrName.toLowerCase()
            )
          : null;
        return {
          employeeCode: item.employeeCode,
          callingName: item.callingName,
          fullName: item.fullName,
          businessPartnerId: matchedPartner?.id || '',
          businessPartner: isInternal ? '' : partnerCodeOrName,
          tradeGroup: item.tradeGroup,
          nicNo: item.nicNo,
          dailyRate: item.dailyRate ?? 0,
          epfNo: item.epfNo,
          isOperator: item.isOperator,
          licenseNo: item.licenseNo,
        };
      });

      await batchEnrollEmployees(payload);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: partnersQueryKey }),
        invalidateSiteLaborPool(queryClient),
      ]);
      showFeedback('success', `Successfully enrolled ${payload.length} employee${payload.length !== 1 ? 's' : ''}.`);
    } catch (err: any) {
      console.error('Batch import failed:', err);
      showFeedback('error', err.message || 'Failed to import employees');
    }
  };

  const handleTransferEmployee = async (
    item: CorporateEmployee,
    _fromSiteName?: string,
    startDate?: string,
    remarks?: string
  ) => {
    try {
      await api.post('/corporate/transfers/request', {
        employeeCode: item.employeeCode,
        startDate: startDate || new Date().toISOString().split('T')[0],
        remarks: remarks || 'Transfer requested via Site Admin Portal',
      });

      // Refresh active employees in project view
      await Promise.all([refresh(), refetchTransfers(), invalidateSiteLaborPool(queryClient)]);
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Failed to submit transfer request';
      showFeedback('error', msg);
      throw err;
    }
  };

  const openEdit = (emp: Employee) => {
    setEditingEmployee(emp);
    setPanelOpen(true);
  };

  const closePanel = () => {
    setPanelOpen(false);
    setEditingEmployee(null);
  };

  const handleSave = async (data: EmployeeFormData | Partial<EmployeeFormData>) => {
    if (editingEmployee) {
      await updateEmployee(editingEmployee.id, data);
    } else {
      await addEmployee(data as EmployeeFormData);
    }
    void invalidateSiteLaborPool(queryClient);
    closePanel();
  };

  const handleDeactivate = async (id: string) => {
    await deactivateEmployee(id);
    void invalidateSiteLaborPool(queryClient);
    closePanel();
  };

  const handleActivate = async (id: string) => {
    await activateEmployee(id);
    void invalidateSiteLaborPool(queryClient);
    closePanel();
  };

  const openResignModal = (emp: Employee) => {
    setResigningEmployee(emp);
  };

  const handleConfirmResign = async (payload: { lastWorkingDate: string; reason: string; remarks?: string }) => {
    if (!resigningEmployee) return;
    setIsResigningEmployee(true);
    try {
      await resignEmployee(resigningEmployee.id, payload);
      setResigningEmployee(null);
      if (editingEmployee?.id === resigningEmployee.id) {
        closePanel();
      }
      await Promise.all([refetchTransfers(), invalidateSiteLaborPool(queryClient)]);
    } finally {
      setIsResigningEmployee(false);
    }
  };

  const openDeleteDialog = (emp: Employee) => {
    setDeleteWarning(null);
    setDeletingEmployee(emp);
  };

  const handleConfirmDelete = async () => {
    if (!deletingEmployee) return;
    setIsDeletingEmployee(true);
    try {
      await deleteEmployee(deletingEmployee.id);
      void invalidateSiteLaborPool(queryClient);
      setDeletingEmployee(null);
      setDeleteWarning(null);
    } catch (err: any) {
      if (err?.code === 'HAS_TIME_ENTRIES' || err?.status === 409) {
        setDeleteWarning(err?.message || 'This employee already has time entries and cannot be deleted. Please deactivate them instead.');
      } else {
        setDeletingEmployee(null);
        setDeleteWarning(null);
      }
    } finally {
      setIsDeletingEmployee(false);
    }
  };

  const unsentHoCount = useMemo(
    () => employees.filter((e) => e.isDirectRegistered && !e.hoEmailSentAt).length,
    [employees]
  );

  // Partner names for filter: prefer registered partners, fallback to employee derived
  const filterPartnerNames =
    registeredPartners.length > 0
      ? [...new Set(registeredPartners.map((p) => p.name))].sort()
      : businessPartners;

  return (
    <div
      className={[
        'bg-[#F7F8FA] dark:bg-obsidian-950 w-full min-h-full',
        importModalOpen
          ? 'h-full max-h-full flex-1 flex flex-col min-h-0 p-2 md:p-3 overflow-hidden box-border overscroll-none'
          : 'min-h-full px-4 md:px-6 py-5',
      ].join(' ')}
    >
      {importModalOpen ? (
        <div className="flex-1 min-h-0 h-full flex flex-col animate-in fade-in duration-150">
          <EmployeeImportView
            onBack={() => setImportModalOpen(false)}
            existingCodes={existingCodes}
            onImport={handleBatchImport}
            onTransfer={handleTransferEmployee}
          />
        </div>
      ) : (
        <>
          {/* Header */}
          <PageHeader
            title="Employees"
            badge={!isLoading ? `${filteredEmployees.length} of ${employees.length}` : undefined}
            breadcrumbs={[{ label: 'Master Data' }, { label: 'Employee Master' }]}
            actions={
              <>
                <Button
                  id="site-send-ho-btn"
                  variant={unsentHoCount > 0 ? 'secondary' : 'outline'}
                  icon={<Mail size={16} />}
                  title="Email unsent direct-registered employee Excel sheets to Head Office"
                  onClick={() => setIsSendHoModalOpen(true)}
                >
                  Send to Head Office{unsentHoCount > 0 ? ` (${unsentHoCount})` : ''}
                </Button>
                <Button
                  id="site-direct-register-btn"
                  variant="emerald-outline"
                  icon={<UserPlus size={16} />}
                  title="Enroll walk-in personnel and subcontractors directly at site gate"
                  onClick={() => setIsDirectRegisterModalOpen(true)}
                >
                  Direct Site Register
                </Button>
                <Button
                  id="emp-import-btn"
                  variant="primary"
                  icon={<UserPlus size={16} />}
                  title="Mobilize new personnel from Central Depot or request transfers from other sites"
                  onClick={() => setImportModalOpen(true)}
                >
                  Mobilize from Corporate
                </Button>
              </>
            }
          />

          {/* Prerequisite banner: If no business partners exist */}
          {!loadingPartners && registeredPartners.length === 0 && (
            <div className="p-4 mb-4 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
              <div>
                <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">No Business Partners Registered</h2>
                <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                  Employees must be linked to a registered business partner. Please register at least one business partner before adding employees.
                </p>
              </div>
              <a
                href="/admin/business-partners"
                className="whitespace-nowrap px-3.5 min-h-[44px] inline-flex items-center bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm"
              >
                Register Business Partner
              </a>
            </div>
          )}

          {/* Segmented Navigation Tabs: Keeps Workforce above the fold while isolating Transfer Handshakes */}
          <div
            role="tablist"
            aria-label="Employee management views"
            className="flex items-center gap-1 border-b border-slate-200 dark:border-obsidian-700 mb-4"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'workforce'}
              onClick={() => setActiveTab('workforce')}
              className={[
                'inline-flex items-center gap-2 px-4 min-h-[44px] text-sm font-medium border-b-2 transition-colors cursor-pointer -mb-px',
                activeTab === 'workforce'
                  ? 'border-blue-700 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:border-slate-300',
              ].join(' ')}
            >
              <Users size={16} />
              <span>Workforce</span>
              <span
                className={[
                  'text-[11px] font-semibold px-2 py-0.5 rounded-full',
                  activeTab === 'workforce' ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400' : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300',
                ].join(' ')}
              >
                {employees.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'transfers'}
              onClick={() => setActiveTab('transfers')}
              className={[
                'inline-flex items-center gap-2 px-4 min-h-[44px] text-sm font-medium border-b-2 transition-colors cursor-pointer -mb-px',
                activeTab === 'transfers'
                  ? 'border-blue-700 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:border-slate-300',
              ].join(' ')}
            >
              <ArrowRightLeft size={16} />
              <span>Transfer Requests</span>
              {(pendingTransfers.length > 0 || outboundTransfers.length > 0 || hrPendingTransfers.length > 0) && (
                <span
                  className={[
                    'text-[11px] font-semibold px-2 py-0.5 rounded-full',
                    pendingTransfers.length > 0
                      ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-500/40'
                      : hrPendingTransfers.length > 0
                      ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-500/40'
                      : 'bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300',
                  ].join(' ')}
                >
                  {pendingTransfers.length + outboundTransfers.length + hrPendingTransfers.length}
                </span>
              )}
            </button>
          </div>

          {activeTab === 'workforce' ? (
            <>
              {/* Compact Action-Required Strip when direct-registered employees haven't been emailed to Head Office */}
              {unsentHoCount > 0 && (
                <div className="mb-4 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-blue-900 dark:text-blue-200 font-medium">
                    <Mail size={15} className="text-blue-700 dark:text-blue-400 flex-shrink-0" />
                    <span>
                      <strong>{unsentHoCount}</strong> direct-registered worker
                      {unsentHoCount !== 1 ? 's are' : ' is'} active on site and waiting to be emailed to Head Office (Internal / External Excel).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsSendHoModalOpen(true)}
                    className="self-start sm:self-auto px-3 min-h-[36px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Send to Head Office
                  </button>
                </div>
              )}

              {/* Compact Action-Required Strip when approved inbound transfers haven't been emailed to HR */}
              {hrPendingTransfers.length > 0 && (
                <div className="mb-4 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200 font-medium">
                    <Mail size={15} className="text-emerald-700 dark:text-emerald-400 flex-shrink-0" />
                    <span>
                      <strong>{hrPendingTransfers.length}</strong> approved internal employee transfer
                      {hrPendingTransfers.length !== 1 ? 's are' : ' is'} waiting to be emailed to HR (Excel sheet).
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsSendTransfersHrModalOpen(true)}
                    className="self-start sm:self-auto px-3 min-h-[36px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Send Transfers to HR ({hrPendingTransfers.length})
                  </button>
                </div>
              )}

              {/* Compact Action-Required Strip when inbound releases are pending */}
              {pendingTransfers.length > 0 && (
                <div className="mb-4 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-medium">
                    <ArrowRightLeft size={15} className="text-amber-700 dark:text-amber-400 flex-shrink-0" />
                    <span>
                      <strong>{pendingTransfers.length}</strong> inter-site release request
                      {pendingTransfers.length !== 1 ? 's' : ''} awaiting your approval.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('transfers')}
                    className="self-start sm:self-auto px-3 min-h-[36px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Review Transfers
                  </button>
                </div>
              )}

              {/* Error notification */}
              {error && !isLoading && (
                <div
                  role="alert"
                  className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-300 text-sm px-4 py-3 rounded-lg mb-4 flex items-center justify-between"
                >
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void refresh();
                      void refetchPartners();
                    }}
                    className="text-xs font-semibold underline hover:text-red-950 ml-2 min-h-[36px] px-2 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Mobile-only Search + Filters (Desktop filters live inside EmployeeTable header) */}
              <div className="flex md:hidden flex-col gap-3 mb-3">
                <div className="flex-1">
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search by Name, Employee Code, NIC, or Trade Group…"
                  />
                </div>
                <EmployeeFilters
                  businessPartners={filterPartnerNames}
                  tradeGroups={tradeGroups}
                  businessPartnerFilter={businessPartnerFilter}
                  tradeGroupFilter={tradeGroupFilter}
                  statusFilter={statusFilter}
                  onBusinessPartnerChange={setBusinessPartnerFilter}
                  onTradeGroupChange={setTradeGroupFilter}
                  onStatusChange={setStatusFilter}
                  onClearFilters={clearFilters}
                />
              </div>

              {/* Active Filter Chips (Recognition rather than recall) */}
              {(search || tradeGroupFilter || statusFilter) && (
                <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
                  <span className="text-slate-600 dark:text-zinc-300 font-medium">Active filters:</span>
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="inline-flex items-center gap-1 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 px-2.5 py-1 rounded-full hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer"
                    >
                      <span>Search: "{search}"</span>
                      <X size={12} />
                    </button>
                  )}
                  {tradeGroupFilter && (
                    <button
                      type="button"
                      onClick={() => setTradeGroupFilter('')}
                      className="inline-flex items-center gap-1 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 px-2.5 py-1 rounded-full hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer"
                    >
                      <span>Trade: {tradeGroupFilter}</span>
                      <X size={12} />
                    </button>
                  )}
                  {statusFilter && (
                    <button
                      type="button"
                      onClick={() => setStatusFilter('')}
                      className="inline-flex items-center gap-1 bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 px-2.5 py-1 rounded-full hover:bg-slate-100 dark:hover:bg-obsidian-800 cursor-pointer capitalize"
                    >
                      <span>Status: {statusFilter}</span>
                      <X size={12} />
                    </button>
                  )}
                </div>
              )}

              {/* Loading */}
              {isLoading && (
                <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm py-6">
                  <ConstructionLottieLoader
                    text="Loading employees"
                    subtext="Fetching site workforce and rate details..."
                    minHeight="300px"
                    maxWidth="360px"
                  />
                </div>
              )}

              {/* Empty States (Differentiated: No data vs No filter match) */}
              {!isLoading && employees.length === 0 && (
                <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm p-6 text-center">
                  <EmptyState message="No employees enrolled on this site yet." />
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                    <button
                      type="button"
                      onClick={() => setIsDirectRegisterModalOpen(true)}
                      className="inline-flex items-center gap-2 bg-white dark:bg-obsidian-900 border border-emerald-600 text-emerald-800 dark:text-emerald-300 font-medium text-xs rounded-lg px-3.5 min-h-[44px] hover:bg-emerald-50 dark:hover:bg-emerald-500/15 cursor-pointer"
                    >
                      <UserPlus size={14} />
                      <span>Direct Site Register</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportModalOpen(true)}
                      className="inline-flex items-center gap-2 bg-blue-700 text-white font-medium text-xs rounded-lg px-4 min-h-[44px] hover:bg-blue-800 cursor-pointer"
                    >
                      <UserPlus size={14} />
                      <span>Mobilize from Corporate</span>
                    </button>
                  </div>
                </div>
              )}

              {!isLoading && employees.length > 0 && filteredEmployees.length === 0 && (
                <div className="md:hidden bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm p-6 text-center">
                  <EmptyState message="No employees match your current search or filters." />
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      clearFilters();
                    }}
                    className="inline-flex items-center gap-1.5 mt-1 px-4 min-h-[44px] rounded-lg bg-slate-100 dark:bg-obsidian-800 hover:bg-slate-200 dark:hover:bg-obsidian-700 text-slate-800 dark:text-zinc-100 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <RotateCcw size={14} />
                    <span>Reset Search &amp; Filters</span>
                  </button>
                </div>
              )}

              {/* Data */}
              {!isLoading && employees.length > 0 && (
                <>
                  <EmployeeTable
                    data={filteredEmployees}
                    onRowClick={openEdit}
                    onToggleStatus={toggleStatus}
                    onResign={openResignModal}
                    onDelete={openDeleteDialog}
                    search={search}
                    onSearchChange={setSearch}
                    businessPartners={filterPartnerNames}
                    businessPartnerFilter={businessPartnerFilter}
                    onBusinessPartnerChange={setBusinessPartnerFilter}
                    tradeGroups={tradeGroups}
                    tradeGroupFilter={tradeGroupFilter}
                    onTradeGroupChange={setTradeGroupFilter}
                    statusFilter={statusFilter}
                    onStatusChange={setStatusFilter}
                    onClearFilters={() => {
                      setSearch('');
                      clearFilters();
                    }}
                  />
                  {filteredEmployees.length > 0 && (
                    <EmployeeCardList
                      data={filteredEmployees}
                      onCardClick={openEdit}
                      onToggleStatus={toggleStatus}
                      onResign={openResignModal}
                      onDelete={openDeleteDialog}
                    />
                  )}
                </>
              )}

              {/* Result count (WCAG AA compliant contrast) */}
              {!isLoading && filteredEmployees.length > 0 && (
                <p className="text-xs text-slate-600 dark:text-zinc-300 mt-3 font-medium">
                  Showing {filteredEmployees.length} of {employees.length} employee
                  {employees.length !== 1 ? 's' : ''}
                </p>
              )}
            </>
          ) : (
            <div className="space-y-5">
              {/* Empty state when no transfers exist */}
              {pendingTransfers.length === 0 && outboundTransfers.length === 0 && hrPendingTransfers.length === 0 && (
                <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200/80 dark:border-obsidian-700 shadow-sm p-6 text-center">
                  <EmptyState
                    icon={<ArrowRightLeft size={32} />}
                    message="No pending inbound, outbound, or HR-unsent transfer requests."
                  />
                </div>
              )}

              {/* Approved Transfers Waiting to be Sent to HR (Batch Excel Email) */}
              {hrPendingTransfers.length > 0 && (
                <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-4 shadow-xs animate-in fade-in">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                    <div>
                      <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200 font-bold text-xs sm:text-sm">
                        <Mail size={16} className="text-emerald-700 dark:text-emerald-400" />
                        <span>Approved Transfers — Ready to Send to HR ({hrPendingTransfers.length})</span>
                      </div>
                      <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                        These internal employees were approved and transferred into your site. Collect and send them together as one Excel sheet to HR.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsSendTransfersHrModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shadow-xs cursor-pointer transition-colors"
                    >
                      <Mail size={14} />
                      <span>Send to HR (Excel)</span>
                    </button>
                  </div>
                  <div className="space-y-2">
                    {hrPendingTransfers.slice(0, 8).map((item) => (
                      <div
                        key={item.id}
                        className="bg-white dark:bg-obsidian-900 px-3.5 py-2.5 rounded-lg border border-emerald-200/80 dark:border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-zinc-50">{item.fullName}</span>
                          <span className="font-mono text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded text-[11px]">
                            {item.employeeCode}
                          </span>
                          <span className="text-slate-600 dark:text-zinc-300">({item.tradeGroupName})</span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600 dark:text-zinc-300">
                          <span className="text-amber-700 dark:text-amber-400 font-semibold">{item.fromProjectCode}</span>
                          <span>→</span>
                          <span className="text-blue-700 dark:text-blue-400 font-semibold">{item.toProjectCode}</span>
                          <span className="text-slate-400">·</span>
                          <span>{new Date(item.effectiveDate).toISOString().split('T')[0]}</span>
                        </div>
                      </div>
                    ))}
                    {hrPendingTransfers.length > 8 && (
                      <p className="text-[11px] text-emerald-800 dark:text-emerald-300 pl-1">
                        +{hrPendingTransfers.length - 8} more transferred employee(s) — click "Send to HR (Excel)" to review all.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* 2-Way Handshake: Inbound Release Requests Banner (Action Required) */}
              {pendingTransfers.length > 0 && (
                <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 rounded-xl p-4 shadow-xs animate-in fade-in">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-bold text-xs sm:text-sm">
                      <ArrowRightLeft size={16} className="text-amber-700 dark:text-amber-400" />
                      <span>Pending Inter-Site Release Requests ({pendingTransfers.length})</span>
                    </div>
                    <span className="text-[11px] font-medium text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/20 px-2.5 py-0.5 rounded-full border border-amber-300 dark:border-amber-500/40">
                      2-Way Handshake Release Required
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {pendingTransfers.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-obsidian-900 p-3.5 rounded-lg border border-amber-200 dark:border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-slate-900 dark:text-zinc-50">{req.corporateEmployee?.fullName}</span>
                            <span className="font-mono text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded text-[11px]">
                              {req.corporateEmployee?.employeeCode}
                            </span>
                            <span className="text-slate-600 dark:text-zinc-300 font-medium">
                              ({req.corporateEmployee?.tradeGroup?.name || 'General Labour'})
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-zinc-300 text-[11px] mt-1.5 flex items-center gap-1.5 flex-wrap">
                            <span>Requested by Project:</span>
                            <span className="font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-500/30">
                              {req.toProject?.projectName || req.toProject?.projectCode}
                            </span>
                            {req.startDate && (
                              <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-1 ml-1">
                                <Clock size={11} /> Effective: {req.startDate.split('T')[0]}
                              </span>
                            )}
                            {req.remarks && (
                              <span className="italic text-slate-600 dark:text-zinc-300 ml-1">
                                — "{req.remarks}"
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 self-stretch sm:self-auto flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => openRejectModal(req, false)}
                            disabled={isProcessingTransfer}
                            className="flex-1 sm:flex-initial px-3.5 min-h-[44px] rounded-lg border border-slate-300 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 text-xs font-medium cursor-pointer transition-colors"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => openReleaseModal(req)}
                            disabled={isProcessingTransfer}
                            className="flex-1 sm:flex-initial px-4 min-h-[44px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shadow-xs cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Check size={14} />
                            <span>Approve &amp; Release</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 2-Way Handshake: Outbound Transfer Requests Banner (Awaiting Source Site Release) */}
              {outboundTransfers.length > 0 && (
                <div className="bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 rounded-xl p-4 shadow-xs animate-in fade-in">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 text-sky-900 dark:text-sky-300 font-bold text-xs sm:text-sm">
                      <Clock size={16} className="text-sky-700 dark:text-sky-400" />
                      <span>Transfers Requested by This Site ({outboundTransfers.length})</span>
                    </div>
                    <span className="text-[11px] font-medium text-sky-900 dark:text-sky-300 bg-sky-100 dark:bg-sky-500/20 px-2.5 py-0.5 rounded-full border border-sky-300 dark:border-sky-500/30">
                      Awaiting Source Site Release
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {outboundTransfers.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white dark:bg-obsidian-900 p-3.5 rounded-lg border border-sky-200 dark:border-sky-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-slate-900 dark:text-zinc-50">{req.corporateEmployee?.fullName}</span>
                            <span className="font-mono text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded text-[11px]">
                              {req.corporateEmployee?.employeeCode}
                            </span>
                            <span className="text-slate-600 dark:text-zinc-300 font-medium">
                              ({req.corporateEmployee?.tradeGroup?.name || 'General Labour'})
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-zinc-300 text-[11px] mt-1.5 flex items-center gap-1.5 flex-wrap">
                            <span>Current Station:</span>
                            <span className="font-semibold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-500/30">
                              {req.fromProject?.projectName || req.fromProject?.projectCode || 'Central Depot'}
                            </span>
                            {req.startDate && (
                              <span className="text-slate-600 dark:text-zinc-300 flex items-center gap-1 ml-1">
                                <Clock size={11} /> Effective: {req.startDate.split('T')[0]}
                              </span>
                            )}
                            {req.remarks && (
                              <span className="italic text-slate-600 dark:text-zinc-300 ml-1">
                                — "{req.remarks}"
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 self-stretch sm:self-auto flex-shrink-0 justify-between sm:justify-end">
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 px-2.5 py-1.5 rounded-md font-medium">
                            <Clock size={12} />
                            <span>Pending Release by Station</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => openRejectModal(req, true)}
                            disabled={isProcessingTransfer}
                            title="Cancel this request"
                            className="px-3.5 min-h-[44px] rounded-lg border border-slate-300 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15 hover:border-red-300 text-xs font-medium cursor-pointer transition-colors"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Manual Slide Panel Form */}
      <SlidePanel open={panelOpen} onClose={closePanel} title={editingEmployee ? 'Edit Employee' : 'Add Employee'}>
        <EmployeeForm
          employee={editingEmployee}
          businessPartners={registeredPartners}
          onSave={handleSave}
          onDeactivate={handleDeactivate}
          onActivate={handleActivate}
          onResign={(emp) => {
            closePanel();
            openResignModal(emp);
          }}
          onCancel={closePanel}
        />
      </SlidePanel>

      {/* Direct Site Registration Modal */}
      <DirectSiteRegisterModal
        isOpen={isDirectRegisterModalOpen}
        onClose={() => setIsDirectRegisterModalOpen(false)}
        onSuccess={() => {
          void refresh();
          void queryClient.invalidateQueries({ queryKey: partnersQueryKey });
          void invalidateSiteLaborPool(queryClient);
        }}
        existingPartners={registeredPartners}
      />

      {/* Send Direct Registrations to Head Office Modal */}
      <SendToHeadOfficeModal
        isOpen={isSendHoModalOpen}
        onClose={() => setIsSendHoModalOpen(false)}
        onSuccess={() => {
          void refresh();
          void queryClient.invalidateQueries({ queryKey: partnersQueryKey });
        }}
        initialFocus="employees"
      />

      {/* Send Approved Transfers to HR Modal */}
      <SendTransfersToHrModal
        isOpen={isSendTransfersHrModalOpen}
        onClose={() => setIsSendTransfersHrModalOpen(false)}
        onSuccess={() => {
          void refetchHrPendingTransfers();
          void refetchTransfers();
        }}
      />

      {/* ── Releasing PM Handshake Release Modal ──────────────────────── */}
      {releasingTransfer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="release-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div className="bg-white dark:bg-obsidian-900 rounded-xl shadow-xl border border-slate-200 dark:border-obsidian-700 w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-obsidian-700 pb-3">
              <div className="flex items-center gap-2 text-slate-900 dark:text-zinc-50">
                <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-center justify-center text-blue-700 dark:text-blue-400">
                  <ArrowRightLeft size={16} />
                </div>
                <div>
                  <h3 id="release-modal-title" className="text-sm font-bold text-slate-900 dark:text-zinc-50">
                    Confirm Personnel Release
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">MAGA Inter-Site Handshake Approval &amp; Auto-Transfer</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                disabled={isProcessingTransfer}
                onClick={() => setReleasingTransfer(null)}
                className="text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg p-2 transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>

            {/* Personnel Summary Card */}
            <div className="p-3 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-lg space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-900 dark:text-zinc-50 text-sm">
                    {releasingTransfer.corporateEmployee?.fullName}
                  </span>
                  <span className="ml-2 font-mono text-[11px] bg-slate-200 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 px-1.5 py-0.5 rounded">
                    {releasingTransfer.corporateEmployee?.employeeCode}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-100 dark:bg-blue-500/20 px-2 py-0.5 rounded-full">
                  {releasingTransfer.corporateEmployee?.tradeGroup?.name || 'General Labour'}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 dark:text-zinc-300 flex items-center gap-1.5 pt-1 border-t border-slate-200 dark:border-obsidian-700">
                <Building2 size={13} className="text-slate-500 dark:text-zinc-400 flex-shrink-0" />
                <span>Destination Project:</span>
                <span className="font-semibold text-slate-800 dark:text-zinc-100">
                  {releasingTransfer.toProject?.projectName || releasingTransfer.toProject?.projectCode}
                </span>
              </div>
            </div>

            {/* Requested Mobilization Date (Read-only Badge) */}
            <div className="p-3 bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-amber-900 dark:text-amber-200 font-semibold flex items-center gap-1">
                  <Clock size={12} className="text-amber-600 dark:text-amber-400" />
                  Requested Mobilization Date (ඉල්ලූ දිනය):
                </span>
                <span className="font-bold text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/20 px-2 py-0.5 rounded border border-amber-300 dark:border-amber-500/40">
                  {releasingTransfer.startDate
                    ? new Date(releasingTransfer.startDate).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })
                    : 'Not specified'}
                </span>
              </div>
              {releasingTransfer.remarks && (
                <p className="text-[11px] text-amber-800 dark:text-amber-300 italic pt-1">
                  Scope / Justification: "{releasingTransfer.remarks}"
                </p>
              )}
            </div>

            {/* Releasing PM Inputs (Actual Release Date & Remarks) */}
            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-zinc-100 mb-1">
                  Actual Effective Release Date (ඔබට සැබවින්ම මුදාහළ හැකි දිනය) *
                </label>
                <div className="relative">
                  <input
                    type="date"
                    value={effectiveReleaseDate}
                    onChange={(e) => setEffectiveReleaseDate(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-obsidian-700 focus:outline-hidden focus:ring-2 focus:ring-blue-600 bg-white dark:bg-obsidian-900 font-medium"
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                  * If ongoing site casting or works delay release, adjust this date. The worker will be auto-transferred effective on this date.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-zinc-100 mb-1">
                  Release / Handover Remarks (සටහන් / Gate Pass විස්තර):
                </label>
                <input
                  type="text"
                  placeholder="e.g. Released after slab casting. Gate pass #GP-891 issued."
                  value={releaseRemarks}
                  onChange={(e) => setReleaseRemarks(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-obsidian-700 focus:outline-hidden focus:ring-2 focus:ring-blue-600 bg-white dark:bg-obsidian-900"
                />
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-obsidian-700">
              <button
                type="button"
                disabled={isProcessingTransfer}
                onClick={() => setReleasingTransfer(null)}
                className="px-4 min-h-[44px] rounded-lg border border-slate-300 dark:border-obsidian-700 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800/70 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isProcessingTransfer || !effectiveReleaseDate}
                onClick={handleConfirmRelease}
                className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
              >
                {isProcessingTransfer ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Processing Auto-Transfer…</span>
                  </>
                ) : (
                  <>
                    <Check size={13} />
                    <span>Confirm &amp; Auto-Transfer</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reject / Cancel Transfer Modal (shared ConfirmDialog) ───── */}
      <ConfirmDialog
        open={Boolean(rejectingTransfer)}
        title={rejectingTransfer?.isOutbound ? 'Cancel Transfer Request' : 'Reject Release Request'}
        subtitle={
          rejectingTransfer
            ? `${rejectingTransfer.item.corporateEmployee?.fullName || ''} (${rejectingTransfer.item.corporateEmployee?.employeeCode || ''})`
            : undefined
        }
        confirmLabel={rejectingTransfer?.isOutbound ? 'Confirm Cancel' : 'Confirm Reject'}
        cancelLabel="Keep Request"
        confirmVariant="danger"
        requireReason
        reasonPlaceholder={
          rejectingTransfer?.isOutbound
            ? 'e.g. Requirement fulfilled locally; cancelling request.'
            : 'e.g. Ongoing slab casting requires worker until next week.'
        }
        isProcessing={isProcessingTransfer}
        onConfirm={handleConfirmReject}
        onClose={() => setRejectingTransfer(null)}
      />

      {/* ── Resign Employee Modal (keeps NIC clean, no trailing '0') ───── */}
      <ResignEmployeeModal
        employee={resigningEmployee}
        isProcessing={isResigningEmployee}
        onConfirm={handleConfirmResign}
        onClose={() => {
          if (!isResigningEmployee) setResigningEmployee(null);
        }}
      />

      {/* ── Delete Temporary Employee Dialog ───── */}
      <ConfirmDialog
        open={Boolean(deletingEmployee)}
        title={deleteWarning ? 'Cannot Delete Employee' : 'Delete Temporary Employee'}
        subtitle={
          deletingEmployee
            ? `${deletingEmployee.fullName || deletingEmployee.callingName} (${deletingEmployee.employeeCode || deletingEmployee.id})`
            : undefined
        }
        description={
          deleteWarning
            ? deleteWarning
            : 'Are you sure you want to permanently delete this temporary (TMP) employee? This is only allowed when no time entries or assignments exist.'
        }
        confirmLabel={deleteWarning ? 'Deactivate Instead' : 'Delete Employee'}
        cancelLabel={deleteWarning ? 'Close' : 'Cancel'}
        confirmVariant={deleteWarning ? 'primary' : 'danger'}
        isProcessing={isDeletingEmployee}
        onConfirm={async () => {
          if (!deletingEmployee) return;
          if (deleteWarning) {
            const targetId = deletingEmployee.id;
            setDeletingEmployee(null);
            setDeleteWarning(null);
            if (deletingEmployee.status === 'active') {
              await handleDeactivate(targetId);
            }
            return;
          }
          await handleConfirmDelete();
        }}
        onClose={() => {
          if (!isDeletingEmployee) {
            setDeletingEmployee(null);
            setDeleteWarning(null);
          }
        }}
      />
    </div>
  );
}
