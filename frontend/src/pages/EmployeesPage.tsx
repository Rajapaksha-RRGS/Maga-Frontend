/**
 * EmployeesPage.tsx
 *
 * Admin employee management page. Assembles feature components —
 * no business logic here (all in useEmployees hook per spec rule).
 *
 * Responsive: DataTable on md+, CardList below md.
 */
import { useState, useEffect, useMemo } from 'react';
import { ArrowRightLeft, Check, Clock, UserPlus, Building2, X, Loader2 } from 'lucide-react';
import api from '../config/api';
import { useEmployees } from '../features/employees/hooks/useEmployees';
import EmployeeTable from '../features/employees/components/EmployeeTable';
import EmployeeCardList from '../features/employees/components/EmployeeCardList';
import EmployeeForm from '../features/employees/components/EmployeeForm';
import EmployeeFilters from '../features/employees/components/EmployeeFilters';
import SearchInput from '../components/SearchInput';
import SlidePanel from '../components/SlidePanel';
import EmptyState from '../components/EmptyState';
import EmployeeImportView from '../features/employees/components/EmployeeImportView';
import DirectSiteRegisterModal from '../features/employees/components/DirectSiteRegisterModal';
import Breadcrumb from '../components/Breadcrumb';
import ConstructionLottieLoader from '../components/ConstructionLottieLoader';
import type { CorporateEmployee } from '../features/master-import/services/corporateMasterService';
import type { Employee } from '../features/employees/services/employeeService';
import * as employeeService from '../features/employees/services/employeeService';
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
    toggleStatus,
    refresh,
  } = useEmployees();

  const [panelOpen, setPanelOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [registeredPartners, setRegisteredPartners] = useState<BusinessPartner[]>([]);
  const [loadingPartners, setLoadingPartners] = useState(true);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [pendingTransfers, setPendingTransfers] = useState<PendingTransferItem[]>([]);
  const [outboundTransfers, setOutboundTransfers] = useState<PendingTransferItem[]>([]);
  const [isProcessingTransfer, setIsProcessingTransfer] = useState(false);
  const [isDirectRegisterModalOpen, setIsDirectRegisterModalOpen] = useState(false);
  const [releasingTransfer, setReleasingTransfer] = useState<PendingTransferItem | null>(null);
  const [effectiveReleaseDate, setEffectiveReleaseDate] = useState<string>('');
  const [releaseRemarks, setReleaseRemarks] = useState<string>('');
  const [successAlert, setSuccessAlert] = useState<string | null>(null);

  const fetchPendingTransfers = async () => {
    try {
      const res = await api.get('/corporate/transfers/pending');
      // Inbound release requests that require THIS site to approve & release
      setPendingTransfers(res.data?.inboundItems || res.data?.items || []);
      // Outbound transfer requests made by THIS site waiting for other sites to release
      setOutboundTransfers(res.data?.outboundItems || []);
    } catch (e) {
      console.error('Failed to load pending transfers:', e);
    }
  };

  useEffect(() => {
    fetchPendingTransfers();
  }, []);

  // Direct link listener from official MAGA email: ?action=review-transfer&id=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const transferId = params.get('id');

    if (action === 'review-transfer' && transferId && pendingTransfers.length > 0) {
      const match = pendingTransfers.find((t) => t.id === transferId);
      if (match) {
        openReleaseModal(match);
      }
    }
  }, [pendingTransfers]);

  // Open Releasing PM modal to allow reviewing requested date and adjusting actual release date
  const openReleaseModal = (req: PendingTransferItem) => {
    setReleasingTransfer(req);
    const reqDate = req.startDate ? req.startDate.split('T')[0] : new Date().toISOString().split('T')[0];
    setEffectiveReleaseDate(reqDate);
    setReleaseRemarks('');
  };

  const handleConfirmRelease = async () => {
    if (!releasingTransfer) return;
    setIsProcessingTransfer(true);
    try {
      await api.post(`/corporate/transfers/${releasingTransfer.id}/approve`, {
        effectiveReleaseDate: effectiveReleaseDate || undefined,
        releaseRemarks: releaseRemarks.trim() || undefined,
      });
      setSuccessAlert(
        `Personnel ${releasingTransfer.corporateEmployee?.fullName || ''} (${releasingTransfer.corporateEmployee?.employeeCode || ''}) successfully released effective ${effectiveReleaseDate}. Auto-transfer complete.`
      );
      setReleasingTransfer(null);
      await refresh();
      await fetchPendingTransfers();
      setTimeout(() => setSuccessAlert(null), 8000);
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || 'Failed to approve transfer');
    } finally {
      setIsProcessingTransfer(false);
    }
  };

  const handleRejectRelease = async (transferId: string) => {
    const reason = prompt('Please enter reason:');
    if (reason === null) return;
    setIsProcessingTransfer(true);
    try {
      await api.post(`/corporate/transfers/${transferId}/reject`, { reason });
      await fetchPendingTransfers();
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || 'Failed to update transfer');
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
      await fetchPartners();
    } catch (err: any) {
      console.error('Batch import failed:', err);
      alert(err.message || 'Failed to import employees');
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
    } catch (err: any) {
      console.warn('Fallback direct transfer notice:', err);
      await employeeService.transferEmployee({
        employeeCode: item.employeeCode,
        callingName: item.callingName,
        fullName: item.fullName,
        nicNo: item.nicNo,
        businessPartnerName: item.businessPartner,
        tradeGroup: item.tradeGroup,
        dailyRate: item.dailyRate,
        epfNo: item.epfNo,
      });
    }

    // Refresh active employees in project view
    await refresh();
    await fetchPendingTransfers();
  };

  const fetchPartners = async () => {
    setLoadingPartners(true);
    try {
      const res = await businessPartnerService.getAll('corporate');
      setRegisteredPartners(res);
    } catch (err) {
      console.error('Failed to load registered partners in EmployeesPage:', err);
    } finally {
      setLoadingPartners(false);
    }
  };

  useEffect(() => {
    fetchPartners();
  }, []);

  const openEdit = (emp: Employee) => {
    setEditingEmployee(emp);
    setPanelOpen(true);
  };

  const closePanel = () => {
    setPanelOpen(false);
    setEditingEmployee(null);
  };

  const handleSave = async (data: Parameters<typeof addEmployee>[0]) => {
    if (editingEmployee) {
      await updateEmployee(editingEmployee.id, data);
    } else {
      await addEmployee(data);
    }
    closePanel();
  };

  const handleDeactivate = async (id: string) => {
    await deactivateEmployee(id);
    closePanel();
  };

  const handleActivate = async (id: string) => {
    await activateEmployee(id);
    closePanel();
  };

  // Partner names for filter: prefer registered partners, fallback to employee derived
  const filterPartnerNames =
    registeredPartners.length > 0
      ? [...new Set(registeredPartners.map((p) => p.name))].sort()
      : businessPartners;

  return (
    <div
      className={[
        'bg-[#F7F8FA] w-full',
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
          <div className="flex items-center justify-between mb-5">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-medium text-slate-800">Employees</h1>
                {!isLoading && (
                  <span className="text-[11px] font-semibold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                    {filteredEmployees.length} of {employees.length}
                  </span>
                )}
              </div>
              <Breadcrumb items={[{ label: 'Master Data' }, { label: 'Employee Master' }]} className="mt-1" />
            </div>
            <div className="flex items-center gap-2">
              <button
                id="site-direct-register-btn"
                onClick={() => setIsDirectRegisterModalOpen(true)}
                title="Enroll walk-in personnel and subcontractors directly at site gate"
                className="flex items-center gap-2 bg-emerald-700 text-white font-medium text-sm rounded-lg px-3.5 min-h-[44px] transition-colors hover:bg-emerald-800 active:bg-emerald-900 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 cursor-pointer shadow-xs"
              >
                <UserPlus size={16} />
                <span>+ Direct Site Register</span>
              </button>
              <button
                id="emp-import-btn"
                onClick={() => setImportModalOpen(true)}
                title="Mobilize new personnel from Central Depot or request transfers from other sites"
                className="flex items-center gap-2 bg-blue-700 text-white font-medium text-sm rounded-lg px-4 min-h-[44px] transition-colors hover:bg-blue-800 active:bg-blue-900 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 cursor-pointer shadow-xs"
              >
                <UserPlus size={16} />
                <span>Mobilize from Corporate</span>
              </button>
            </div>
          </div>

          {/* Success Notification Banner */}
          {successAlert && (
            <div className="mb-4 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-xl p-3.5 flex items-center justify-between text-xs animate-in fade-in shadow-xs">
              <div className="flex items-center gap-2">
                <Check size={16} className="text-emerald-600 flex-shrink-0" />
                <span className="font-semibold">{successAlert}</span>
              </div>
              <button
                type="button"
                onClick={() => setSuccessAlert(null)}
                className="text-emerald-700 hover:text-emerald-900 cursor-pointer p-1"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* 2-Way Handshake: Inbound Release Requests Banner (Action Required) */}
          {pendingTransfers.length > 0 && (
            <div className="mb-5 bg-amber-50 border border-amber-300 rounded-xl p-4 shadow-xs animate-in fade-in">
              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-2 text-amber-900 font-bold text-xs sm:text-sm">
                  <ArrowRightLeft size={16} className="text-amber-600" />
                  <span>Pending Inter-Site Release Requests ({pendingTransfers.length})</span>
                </div>
                <span className="text-[11px] font-medium text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-full border border-amber-300">
                  2-Way Handshake Release Required
                </span>
              </div>
              <div className="space-y-2">
                {pendingTransfers.map((req) => (
                  <div
                    key={req.id}
                    className="bg-white p-3 rounded-lg border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-800">{req.corporateEmployee?.fullName}</span>
                        <span className="font-mono text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded text-[11px]">
                          {req.corporateEmployee?.employeeCode}
                        </span>
                        <span className="text-slate-500 font-medium">
                          ({req.corporateEmployee?.tradeGroup?.name || 'General Labour'})
                        </span>
                      </div>
                      <div className="text-slate-600 text-[11px] mt-1 flex items-center gap-1.5 flex-wrap">
                        <span>Requested by Project:</span>
                        <span className="font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                          {req.toProject?.projectName || req.toProject?.projectCode}
                        </span>
                        {req.startDate && (
                          <span className="text-slate-500 flex items-center gap-1 ml-1">
                            <Clock size={11} /> Effective: {new Date(req.startDate).toLocaleDateString()}
                          </span>
                        )}
                        {req.remarks && (
                          <span className="italic text-slate-600 ml-1">
                            — "{req.remarks}"
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRejectRelease(req.id)}
                        disabled={isProcessingTransfer}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-medium cursor-pointer transition-colors"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => openReleaseModal(req)}
                        disabled={isProcessingTransfer}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs cursor-pointer flex items-center gap-1.5 transition-colors"
                      >
                        <Check size={13} />
                        <span>Approve & Release</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2-Way Handshake: Outbound Transfer Requests Banner (Awaiting Source Site Release) */}
          {outboundTransfers.length > 0 && (
            <div className="mb-5 bg-sky-50 border border-sky-200 rounded-xl p-4 shadow-xs animate-in fade-in">
              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-2 text-sky-900 font-bold text-xs sm:text-sm">
                  <Clock size={16} className="text-sky-600" />
                  <span>Transfers Requested by This Site ({outboundTransfers.length})</span>
                </div>
                <span className="text-[11px] font-medium text-sky-800 bg-sky-100/90 px-2 py-0.5 rounded-full border border-sky-300">
                  Awaiting Source Site Release
                </span>
              </div>
              <div className="space-y-2">
                {outboundTransfers.map((req) => (
                  <div
                    key={req.id}
                    className="bg-white p-3 rounded-lg border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-800">{req.corporateEmployee?.fullName}</span>
                        <span className="font-mono text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded text-[11px]">
                          {req.corporateEmployee?.employeeCode}
                        </span>
                        <span className="text-slate-500 font-medium">
                          ({req.corporateEmployee?.tradeGroup?.name || 'General Labour'})
                        </span>
                      </div>
                      <div className="text-slate-600 text-[11px] mt-1 flex items-center gap-1.5 flex-wrap">
                        <span>Current Station:</span>
                        <span className="font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                          {req.fromProject?.projectName || req.fromProject?.projectCode || 'Central Depot'}
                        </span>
                        {req.startDate && (
                          <span className="text-slate-500 flex items-center gap-1 ml-1">
                            <Clock size={11} /> Effective: {new Date(req.startDate).toLocaleDateString()}
                          </span>
                        )}
                        {req.remarks && (
                          <span className="italic text-slate-600 ml-1">
                            — "{req.remarks}"
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto flex-shrink-0">
                      <span className="text-[11px] text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-md font-medium">
                        ⏳ Pending Release by Station
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRejectRelease(req.id)}
                        disabled={isProcessingTransfer}
                        title="Cancel this request"
                        className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 text-xs font-medium cursor-pointer transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Prerequisite banner: If no business partners exist */}
          {!loadingPartners && registeredPartners.length === 0 && (
            <div className="p-4 mb-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
              <div>
                <h3 className="text-sm font-semibold text-amber-900">No Business Partners Registered</h3>
                <p className="text-xs text-amber-700 mt-0.5">
                  Employees must be linked to a registered business partner. Please register at least one business partner before adding employees.
                </p>
              </div>
              <a
                href="/admin/business-partners"
                className="whitespace-nowrap px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg transition-colors shadow-sm"
              >
                Register Business Partner
              </a>
            </div>
          )}

          {/* Error notification */}
          {error && !isLoading && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg mb-4 flex items-center justify-between">
              <span>{error}</span>
              <button
                onClick={() => {
                  refresh();
                  fetchPartners();
                }}
                className="text-xs font-semibold underline hover:text-red-900 ml-2"
              >
                Retry
              </button>
            </div>
          )}

          {/* Search + Filters */}
          <div className="flex flex-col md:flex-row gap-3 mb-4">
            <div className="flex-1">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search by Trade Group, NIC, Code, BP code or Name…"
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

          {/* Loading */}
          {isLoading && (
            <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm py-6">
              <ConstructionLottieLoader
                text="Loading employees"
                subtext="Fetching site workforce and rate details..."
                minHeight="300px"
                maxWidth="360px"
              />
            </div>
          )}

          {/* Data */}
          {!isLoading && filteredEmployees.length === 0 && (
            <EmptyState message="No employees match your search." />
          )}

          {!isLoading && filteredEmployees.length > 0 && (
            <>
              <EmployeeTable
                data={filteredEmployees}
                onRowClick={openEdit}
                onToggleStatus={toggleStatus}
              />
              <EmployeeCardList
                data={filteredEmployees}
                onCardClick={openEdit}
                onToggleStatus={toggleStatus}
              />
            </>
          )}

          {/* Result count */}
          {!isLoading && filteredEmployees.length > 0 && (
            <p className="text-xs text-slate-400 mt-3">
              {filteredEmployees.length} employee{filteredEmployees.length !== 1 ? 's' : ''}
            </p>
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
          onCancel={closePanel}
        />
      </SlidePanel>

      {/* Direct Site Registration Modal */}
      <DirectSiteRegisterModal
        isOpen={isDirectRegisterModalOpen}
        onClose={() => setIsDirectRegisterModalOpen(false)}
        onSuccess={refresh}
        existingPartners={registeredPartners}
      />

      {/* ── Releasing PM Handshake Release Modal ──────────────────────── */}
      {releasingTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 text-slate-900">
                <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700">
                  <ArrowRightLeft size={16} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Confirm Personnel Release</h3>
                  <p className="text-[11px] text-slate-500">MAGA Inter-Site Handshake Approval &amp; Auto-Transfer</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReleasingTransfer(null)}
                className="text-slate-400 hover:text-slate-600 rounded-lg p-1 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Personnel Summary Card */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-900 text-sm">
                    {releasingTransfer.corporateEmployee?.fullName}
                  </span>
                  <span className="ml-2 font-mono text-[11px] bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded">
                    {releasingTransfer.corporateEmployee?.employeeCode}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full">
                  {releasingTransfer.corporateEmployee?.tradeGroup?.name || 'General Labour'}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 flex items-center gap-1.5 pt-1 border-t border-slate-200">
                <Building2 size={13} className="text-slate-500 flex-shrink-0" />
                <span>Destination Project:</span>
                <span className="font-semibold text-slate-800">
                  {releasingTransfer.toProject?.projectName || releasingTransfer.toProject?.projectCode}
                </span>
              </div>
            </div>

            {/* Requested Mobilization Date (Read-only Badge) */}
            <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-amber-900 font-semibold flex items-center gap-1">
                  <Clock size={12} className="text-amber-600" />
                  Requested Mobilization Date (ඉල්ලූ දිනය):
                </span>
                <span className="font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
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
                <p className="text-[11px] text-amber-800 italic pt-1">
                  Scope / Justification: "{releasingTransfer.remarks}"
                </p>
              )}
            </div>

            {/* Releasing PM Inputs (Actual Release Date & Remarks) */}
            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1">
                  Actual Effective Release Date (ඔබට සැබවින්ම මුදාහළ හැකි දිනය) *
                </label>
                <div className="relative">
                  <input
                    type="date"
                    value={effectiveReleaseDate}
                    onChange={(e) => setEffectiveReleaseDate(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-blue-600 bg-white font-medium"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  * If ongoing site casting or works delay release, adjust this date. The worker will be auto-transferred effective on this date.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1">
                  Release / Handover Remarks (සටහන් / Gate Pass විස්තර):
                </label>
                <input
                  type="text"
                  placeholder="e.g. Released after slab casting. Gate pass #GP-891 issued."
                  value={releaseRemarks}
                  onChange={(e) => setReleaseRemarks(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 focus:outline-hidden focus:ring-2 focus:ring-blue-600 bg-white"
                />
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={isProcessingTransfer}
                onClick={() => setReleasingTransfer(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isProcessingTransfer || !effectiveReleaseDate}
                onClick={handleConfirmRelease}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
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
    </div>
  );
}
