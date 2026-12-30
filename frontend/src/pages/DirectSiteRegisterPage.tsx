/**
 * DirectSiteRegisterPage.tsx
 *
 * Full-page Direct Site Personnel & Subcontractor Registration (Gate Walk-in).
 * Replaces the cramped SlidePanel modal so Bulk Register (Grid / Paste) gets
 * full viewport width and Single Walk-In benefits from a clean 2-column layout.
 *
 * Key flows:
 * - Single Walk-In & Bulk Register share the same trade-group / price-model rules
 *   and support Quick Business Partner registration without leaving the page.
 * - NIC lookup checks Global Master (old 10-char V/X <-> new 12-digit) and lets
 *   Site Admins send an inter-site transfer request inline for active INTERNAL
 *   employees without closing or navigating away.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  UserPlus,
  Users,
  Upload,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Building2,
  ExternalLink,
  X,
  Info,
  RotateCcw,
} from 'lucide-react';
import api, { getCurrentTenantId, getFileUrl } from '../config/api';
import { toast } from '../context/ToastContext';
import { cacheManager } from '../utils/cacheManager';
import PageHeader from '../components/PageHeader';
import Button from '../components/Button';
import Input from '../components/Input';
import Select from '../components/Select';
import SearchableTradeGroupFilter from '../components/SearchableTradeGroupFilter';
import FormErrorBanner from '../components/FormErrorBanner';
import ConfirmDialog from '../components/ConfirmDialog';
import DirectSitePartnerRegisterModal from '../features/business-partners/components/DirectSitePartnerRegisterModal';
import * as businessPartnerService from '../features/business-partners/services/businessPartnerService';
import type { BusinessPartner } from '../features/business-partners/services/businessPartnerService';
import BulkDirectRegisterPanel, {
  type TradeGroupOption,
  type InternalTradeRateOption,
} from '../features/employees/components/BulkDirectRegisterPanel';
import NicValidationField from '../features/employees/components/NicValidationField';
import type { NicLookupResult } from '../features/employees/services/employeeService';
import { invalidateSiteLaborPool } from '../features/supervisor/hooks/useSiteLaborPoolQueries';
import {
  type ProjectPriceModel,
  normalizeEmployeeTypeClient,
  normalizeSkillLevelClient,
  isExternalEmployeeTypeClient,
  isPriceModelEmployeeTypeClient,
  formatEmployeeTypeLabel,
  pickProjectTradeRateClient,
  normalizeNicClient,
  isValidNicOrPassportClient,
} from '../utils/employeeTypes';

export default function DirectSiteRegisterPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const tenantId = getCurrentTenantId() || 'default';
  const partnersQueryKey = useMemo(() => ['business-partners', 'corporate', tenantId] as const, [tenantId]);
  const transfersQueryKey = useMemo(() => ['corporate-transfers-pending', tenantId] as const, [tenantId]);

  const modeParam = searchParams.get('mode') === 'bulk' ? 'bulk' : 'single';
  const [mode, setModeState] = useState<'single' | 'bulk'>(modeParam);
  const [hasUnsavedBulk, setHasUnsavedBulk] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null);
  const [localPartners, setLocalPartners] = useState<BusinessPartner[]>([]);
  const [showQuickBpModal, setShowQuickBpModal] = useState(false);

  // Sync mode when URL query changes
  useEffect(() => {
    setModeState(modeParam);
  }, [modeParam]);

  const switchMode = (nextMode: 'single' | 'bulk') => {
    setErrorMessage(null);
    setModeState(nextMode);
    setSearchParams(nextMode === 'bulk' ? { mode: 'bulk' } : {}, { replace: true });
  };

  // Load registered corporate Business Partners (shared query cache with EmployeesPage)
  const { data: existingPartners = [] } = useQuery<BusinessPartner[]>({
    queryKey: partnersQueryKey,
    queryFn: () => businessPartnerService.getAll('corporate', true),
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });

  const mergedPartners = useMemo(() => {
    const byId = new Map<string, BusinessPartner>();
    for (const p of existingPartners) byId.set(p.id, p);
    for (const p of localPartners) byId.set(p.id, p);
    return Array.from(byId.values());
  }, [existingPartners, localPartners]);

  // Single Walk-In Form State
  const [fullName, setFullName] = useState('');
  const [callingName, setCallingName] = useState('');
  const [nicNo, setNicNo] = useState('');
  const [epfNo, setEpfNo] = useState('');
  const [tradeGroupId, setTradeGroupId] = useState('');
  const [dailyRate, setDailyRate] = useState('0');
  const [isOperator, setIsOperator] = useState(false);

  // Employee Dossier PDF
  const [empDocumentFile, setEmpDocumentFile] = useState<File | null>(null);
  const [empDocumentUrl, setEmpDocumentUrl] = useState<string | null>(null);
  const [isUploadingEmpDoc, setIsUploadingEmpDoc] = useState(false);

  // Business Partner Selection (Supply trades only)
  const [selectedPartnerId, setSelectedPartnerId] = useState('');

  // Reference Data & Async States
  const [tradeGroups, setTradeGroups] = useState<TradeGroupOption[]>([]);
  const [projectPriceModel, setProjectPriceModel] = useState<ProjectPriceModel | null>(null);
  const [internalTradeRates, setInternalTradeRates] = useState<InternalTradeRateOption[]>([]);
  const [isLoadingTradeGroups, setIsLoadingTradeGroups] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nicLookupResult, setNicLookupResult] = useState<NicLookupResult | null>(null);
  const [isNicChecking, setIsNicChecking] = useState(false);
  const [transferJustSent, setTransferJustSent] = useState(false);

  const selectedTg = tradeGroups.find((tg) => tg.id === tradeGroupId);
  const derivedType = normalizeEmployeeTypeClient(selectedTg?.employeeType);
  const derivedSkill = normalizeSkillLevelClient(selectedTg?.skillLevel);
  const isExtTrade = isExternalEmployeeTypeClient(derivedType);
  const usesPriceModel = isPriceModelEmployeeTypeClient(derivedType);
  const isNicBlocked = Boolean(
    nicLookupResult &&
      (nicLookupResult.registrationStatus === 'BLOCKED_INTERNAL' ||
        nicLookupResult.registrationStatus === 'BLOCKED_SAME_SITE')
  );

  useEffect(() => {
    let active = true;
    const fetchTradeGroups = async () => {
      setIsLoadingTradeGroups(true);
      try {
        const [tgRes, rateRes] = await Promise.all([
          api.get('/corporate/trade-groups'),
          api.get('/employees/trade-rates').catch(() => ({ data: { rate: null, internalRates: [] } })),
        ]);
        if (!active) return;
        const groups = (tgRes.data?.items || tgRes.data || []) as TradeGroupOption[];
        const priceModel = (rateRes.data?.rate || null) as ProjectPriceModel | null;
        const internalList = Array.isArray(rateRes.data?.internalRates)
          ? (rateRes.data.internalRates as InternalTradeRateOption[])
          : [];
        setTradeGroups(groups);
        setProjectPriceModel(priceModel);
        setInternalTradeRates(internalList);
      } catch (err) {
        console.error('Failed to load trade groups:', err);
      } finally {
        if (active) setIsLoadingTradeGroups(false);
      }
    };
    void fetchTradeGroups();
    return () => {
      active = false;
    };
  }, []);

  const handleTradeGroupChange = (tgId: string) => {
    setTradeGroupId(tgId);
    const selected = tradeGroups.find((tg) => tg.id === tgId);
    if (selected) {
      if (!isExternalEmployeeTypeClient(selected.employeeType)) {
        setSelectedPartnerId('');
      }
      const rate = pickProjectTradeRateClient(projectPriceModel, selected.employeeType, selected.skillLevel);
      if (rate !== null) {
        setDailyRate(String(rate));
      } else {
        const internalMatch = internalTradeRates.find(
          (r) =>
            r.tradeGroupId === selected.id ||
            r.code.toLowerCase() === selected.code.toLowerCase() ||
            r.name.toLowerCase() === selected.name.toLowerCase()
        );
        setDailyRate(internalMatch && Number(internalMatch.dailyRate) > 0 ? String(internalMatch.dailyRate) : '0');
      }
      if (selected.name.toLowerCase().includes('operator') || selected.name.toLowerCase().includes('driver')) {
        setIsOperator(true);
      }
    }
  };

  const uploadDocument = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('document', file);
    const res = await api.post('/uploads/document', formData);
    return res.data.fileUrl || res.data.url;
  };

  const handleEmpFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEmpDocumentFile(file);
    setIsUploadingEmpDoc(true);
    setErrorMessage(null);
    try {
      const url = await uploadDocument(file);
      setEmpDocumentUrl(url);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to upload worker dossier PDF');
      setEmpDocumentFile(null);
      setEmpDocumentUrl(null);
    } finally {
      setIsUploadingEmpDoc(false);
    }
  };

  const resetSingleForm = () => {
    setFullName('');
    setCallingName('');
    setNicNo('');
    setEpfNo('');
    setTradeGroupId('');
    setDailyRate('0');
    setIsOperator(false);
    setEmpDocumentFile(null);
    setEmpDocumentUrl(null);
    setSelectedPartnerId('');
    setErrorMessage(null);
    setNicLookupResult(null);
    setIsNicChecking(false);
    setTransferJustSent(false);
  };

  const invalidateRegistrationCaches = async () => {
    cacheManager.invalidate('employees');
    cacheManager.invalidate('reports');
    cacheManager.invalidate('dashboard');
    cacheManager.invalidate('assignments:context');
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: partnersQueryKey }),
      queryClient.invalidateQueries({ queryKey: transfersQueryKey }),
      invalidateSiteLaborPool(queryClient),
    ]);
  };

  const handleTransferRequested = () => {
    setTransferJustSent(true);
    cacheManager.invalidate('employees');
    cacheManager.invalidate('assignments:context');
    void queryClient.invalidateQueries({ queryKey: transfersQueryKey });
    void invalidateSiteLaborPool(queryClient);
  };

  const guardNavigate = (action: () => void) => {
    if (isSubmitting) return;
    if (mode === 'bulk' && hasUnsavedBulk) {
      setPendingNavAction(() => action);
      setShowDiscardConfirm(true);
      return;
    }
    action();
  };

  const goBackToEmployees = () => {
    guardNavigate(() => navigate('/admin/employees'));
  };

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!callingName.trim() || !fullName.trim()) {
      setErrorMessage('Calling Name and Full Name are strictly required.');
      return;
    }
    const cleanNic = normalizeNicClient(nicNo);
    if (!cleanNic) {
      setErrorMessage('National Identity Card (NIC) number is strictly required.');
      return;
    }
    if (!isValidNicOrPassportClient(cleanNic, derivedType === 'FOREIGN')) {
      setErrorMessage(
        derivedType === 'FOREIGN'
          ? 'Invalid Passport / ID format. Enter 5-20 alphanumeric characters.'
          : 'Invalid Sri Lankan NIC format. Enter 9 digits + V/X (e.g. 882103412V) or 12 digits (e.g. 199120405123).'
      );
      return;
    }
    if (isNicBlocked) {
      setErrorMessage(
        nicLookupResult?.message || 'This NIC cannot be registered due to an existing active record.'
      );
      return;
    }
    if (!tradeGroupId) {
      setErrorMessage('Trade Group is strictly required. Please select a valid trade group.');
      return;
    }
    if (isExtTrade && !selectedPartnerId) {
      setErrorMessage('Please select a registered Business Partner for Supply trade groups.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: Record<string, any> = {
        fullName: fullName.trim(),
        callingName: callingName.trim(),
        nicNo: cleanNic,
        epfNo: epfNo.trim() || undefined,
        tradeGroup: selectedTg?.name || 'General Labour',
        tradeGroupId,
        dailyRate: parseFloat(dailyRate) || 0,
        isOperator,
        documentUrl: empDocumentUrl || undefined,
        status: 'active',
        isSiteWalkIn: true,
      };

      if (isExtTrade) {
        payload.businessPartnerId = selectedPartnerId;
        const matched = mergedPartners.find((p) => p.id === selectedPartnerId);
        if (matched) {
          payload.businessPartner = matched.name;
          payload.businessPartnerCode = matched.code;
        }
      }

      await api.post('/employees', payload);
      await invalidateRegistrationCaches();
      toast.success(
        `${fullName.trim()} registered and active for time cards. Click "Send to Head Office" when ready to email details.`,
        { title: 'Registered' }
      );
      navigate('/admin/employees');
    } catch (err: any) {
      console.error('Direct site registration failed:', err);
      const msg =
        err?.response?.data?.error ||
        err?.message ||
        'Registration failed. Please verify the information and try again.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedPartnerObj = mergedPartners.find((p) => p.id === selectedPartnerId);

  return (
    <div className="min-h-full w-full px-4 md:px-6 py-5 bg-[var(--maga-bg,#E5EAF0)] dark:bg-[#09090B] text-slate-900 dark:text-[#FAFAFA]">
      <PageHeader
        title={mode === 'bulk' ? 'Bulk Direct Site Registration' : 'Direct Site Registration'}
        subtitle={
          mode === 'bulk'
            ? 'Enroll multiple walk-in personnel or subcontractor crews at once with live NIC checks and inline transfers.'
            : 'Enroll walk-in personnel or subcontractors at the project gate. Active internal staff can be transferred inline.'
        }
        breadcrumbs={[
          { label: 'Employee Master', onClick: goBackToEmployees },
          { label: 'Direct Site Register' },
        ]}
        actions={
          <Button
            type="button"
            variant="outline"
            icon={<ArrowLeft size={15} />}
            onClick={goBackToEmployees}
            disabled={isSubmitting}
          >
            Back to Employees
          </Button>
        }
      />

      {/* Mode Switcher */}
      <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
        <div
          role="tablist"
          aria-label="Direct registration mode"
          className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-[#18181B] border border-slate-300/80 dark:border-[#27272A]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'single'}
            onClick={() => switchMode('single')}
            className={[
              'inline-flex items-center gap-2 px-4 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer',
              mode === 'single'
                ? 'bg-white dark:bg-[#27272A] text-[#0F172A] dark:text-[#FAFAFA] shadow-xs'
                : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#FAFAFA]',
            ].join(' ')}
          >
            <UserPlus size={15} />
            <span>Single Walk-In</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'bulk'}
            onClick={() => switchMode('bulk')}
            className={[
              'inline-flex items-center gap-2 px-4 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer',
              mode === 'bulk'
                ? 'bg-white dark:bg-[#27272A] text-[#0F172A] dark:text-[#FAFAFA] shadow-xs'
                : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#FAFAFA]',
            ].join(' ')}
          >
            <Users size={15} />
            <span>Bulk Register (Grid / Paste)</span>
          </button>
        </div>

        {mode === 'single' && (fullName || callingName || nicNo || tradeGroupId) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<RotateCcw size={14} />}
            onClick={resetSingleForm}
            disabled={isSubmitting}
          >
            Clear Form
          </Button>
        )}
      </div>

      {/* Bulk Mode — Full Width Workspace */}
      {mode === 'bulk' ? (
        <div className="bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] border border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] rounded-2xl p-4 md:p-5 shadow-xs">
          <BulkDirectRegisterPanel
            fullPage
            allowTransferRequest
            tradeGroups={tradeGroups}
            isLoadingTradeGroups={isLoadingTradeGroups}
            existingPartners={mergedPartners}
            onRequestNewPartner={() => setShowQuickBpModal(true)}
            onDirtyChange={setHasUnsavedBulk}
            onTransferRequested={handleTransferRequested}
            onClose={goBackToEmployees}
            onSuccess={() => {
              void invalidateRegistrationCaches();
              navigate('/admin/employees');
            }}
          />
        </div>
      ) : (
        /* Single Walk-In Mode — Spacious 2-Column Layout */
        <form onSubmit={handleSubmitSingle} className="space-y-5">
          <FormErrorBanner message={errorMessage} />

          {transferJustSent && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 flex-wrap rounded-2xl border border-blue-200 dark:border-blue-500/35 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] px-4 py-3 text-xs text-blue-900 dark:text-[#93C5FD]"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-blue-600 dark:text-[#60A5FA] shrink-0" />
                <span>
                  Transfer request submitted. This worker is now listed under <strong>Pending Transfer</strong> so daily attendance can be recorded while awaiting release approval. Reports will flag them until approved.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={resetSingleForm}>
                  Register Another
                </Button>
                <Button type="button" variant="primary" size="sm" onClick={() => navigate('/admin/employees')}>
                  Go to Employees
                </Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column: NIC Check & Core Personnel Info */}
            <div className="lg:col-span-7 bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] border border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] rounded-2xl p-5 space-y-5 shadow-xs">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-[#A1A1AA]">
                  1. Identity Check &amp; Personnel Details
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#71717A] mt-0.5">
                  Check the worker&apos;s NIC first — if they are already active at another site, request a transfer directly inside the result card below.
                </p>
              </div>

              <NicValidationField
                id="direct-register-nic"
                label="National ID Card (NIC)"
                required
                value={nicNo}
                onChange={(val) => {
                  setNicNo(val);
                  setErrorMessage(null);
                  setTransferJustSent(false);
                }}
                employeeType={selectedTg ? derivedType : undefined}
                hint="Enter old (10-char with V/X) or new (12-digit) NIC to check Global Master history across all sites."
                allowTransferRequest
                onTransferRequested={handleTransferRequested}
                onLookupResult={setNicLookupResult}
                onCheckingChange={setIsNicChecking}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Full Name"
                  required
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Kamal Piyasena Weerasinghe"
                />
                <Input
                  label="Calling Name / Short Name"
                  required
                  type="text"
                  value={callingName}
                  onChange={(e) => setCallingName(e.target.value)}
                  placeholder="e.g. Kamal"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="EPF No (Optional)"
                  type="text"
                  value={epfNo}
                  onChange={(e) => setEpfNo(e.target.value)}
                  placeholder="e.g. 89201"
                  className="font-mono"
                />
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-[#FAFAFA] mb-1.5">
                    Trade Group <span className="text-red-500">*</span>
                  </label>
                  <SearchableTradeGroupFilter
                    aria-label="Trade Group"
                    value={tradeGroupId}
                    onChange={handleTradeGroupChange}
                    options={tradeGroups.map((tg) => ({
                      value: tg.id,
                      label: `${tg.code} — ${tg.name} (${formatEmployeeTypeLabel(tg.employeeType)} · ${normalizeSkillLevelClient(tg.skillLevel) === 'UNSKILLED' ? 'Unskilled' : 'Skilled'})`,
                    }))}
                    allValue=""
                    allLabel={isLoadingTradeGroups ? 'Loading Trade Groups from Master...' : 'Select Trade Group...'}
                    searchPlaceholder="Search trade group..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <Input
                  label={usesPriceModel ? 'Daily Rate (LKR — From Price Model)' : 'Daily Rate (LKR — Internal Direct)'}
                  type="number"
                  step="0.01"
                  readOnly={usesPriceModel}
                  value={dailyRate}
                  onChange={(e) => {
                    if (!usesPriceModel) setDailyRate(e.target.value);
                  }}
                  className={
                    usesPriceModel
                      ? 'font-mono font-semibold bg-slate-100 dark:bg-[#18181B] text-slate-600 dark:text-[#A1A1AA] cursor-not-allowed'
                      : 'font-mono font-semibold'
                  }
                />

                <div className="flex items-center gap-2.5 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-[#27272A] bg-white/70 dark:bg-[#18181B]">
                  <input
                    type="checkbox"
                    id="site-op-checkbox"
                    checked={isOperator}
                    onChange={(e) => setIsOperator(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-700 dark:text-blue-400 border-slate-300 dark:border-[#3F3F46] focus:ring-blue-600 cursor-pointer"
                  />
                  <label
                    htmlFor="site-op-checkbox"
                    className="text-xs font-medium text-slate-700 dark:text-[#FAFAFA] cursor-pointer"
                  >
                    Equipment Operator / Driver
                  </label>
                </div>
              </div>
            </div>

            {/* Right Column: Classification, Business Partner, Dossier & Info */}
            <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-4">
              {/* Classification Card */}
              <div className="bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] border border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] rounded-2xl p-5 space-y-3 shadow-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-[#A1A1AA]">
                    2. Classification
                  </h2>
                  {selectedTg ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] text-blue-800 dark:text-[#60A5FA] border border-blue-200 dark:border-blue-500/30">
                      {formatEmployeeTypeLabel(derivedType)} · {derivedSkill === 'UNSKILLED' ? 'Unskilled' : 'Skilled'}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500 dark:text-[#71717A]">
                      Select Trade Group
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-[#A1A1AA]">
                  Automatically derived from the selected Master Trade Group to determine rate policy and subcontractor requirement.
                </p>

                {isExtTrade && (
                  <div className="pt-3 mt-1 border-t border-slate-200 dark:border-[#27272A] space-y-2.5">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-[#FAFAFA] flex items-center gap-1.5">
                        <Building2 size={14} className="text-blue-700 dark:text-[#60A5FA]" />
                        <span>Subcontractor / Business Partner</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowQuickBpModal(true)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[30px] rounded-lg bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] hover:bg-blue-100 dark:hover:bg-[rgba(59,130,246,0.20)] border border-blue-200 dark:border-blue-500/35 text-blue-700 dark:text-[#60A5FA] text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Building2 size={12} />
                        <span>+ New BP</span>
                      </button>
                    </div>

                    <Select
                      label="Select Business Partner"
                      required
                      value={selectedPartnerId}
                      onChange={(e) => setSelectedPartnerId(e.target.value)}
                    >
                      <option value="">-- Choose Subcontractor / Labour Supplier --</option>
                      {mergedPartners.map((bp) => (
                        <option key={bp.id} value={bp.id}>
                          {bp.code} — {bp.name}
                          {bp.isDirectRegistered && !bp.hoEmailSentAt ? ' (New · Unsent HO)' : ''}
                        </option>
                      ))}
                    </Select>

                    {selectedPartnerObj?.isDirectRegistered && !selectedPartnerObj?.hoEmailSentAt && (
                      <div className="p-2.5 bg-blue-50 dark:bg-[rgba(59,130,246,0.12)] border border-blue-200 dark:border-blue-500/30 rounded-xl text-blue-900 dark:text-[#93C5FD] text-[11px] flex items-start gap-1.5">
                        <AlertTriangle size={13} className="shrink-0 mt-0.5 text-blue-600 dark:text-[#60A5FA]" />
                        <span>
                          <strong>New BP (Active Immediately):</strong> Both this worker and partner can be used for time cards right away. Include both in <strong>Send to Head Office</strong>.
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Combined Dossier Upload Card */}
              <div className="bg-[var(--maga-card,#F4F6F9)] dark:bg-[#121215] border border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] rounded-2xl p-5 space-y-3 shadow-xs">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-[#A1A1AA] flex items-center gap-1.5">
                  <FileText size={14} className="text-blue-700 dark:text-[#60A5FA]" />
                  <span>3. Worker Identity Dossier (PDF)</span>
                </h2>
                <p className="text-[11px] text-slate-600 dark:text-[#A1A1AA]">
                  Upload the combined scan containing NIC (front/back) and Birth Certificate. Optional now, recommended before sending to Head Office.
                </p>

                <label className="flex items-center justify-center gap-2.5 p-4 border-2 border-dashed border-slate-300 dark:border-[#3F3F46] rounded-xl hover:bg-blue-50/50 dark:hover:bg-[rgba(59,130,246,0.08)] hover:border-blue-400 cursor-pointer transition-colors text-xs text-blue-800 dark:text-[#60A5FA] font-medium bg-white dark:bg-[#18181B]">
                  <Upload size={16} />
                  <span className="truncate">
                    {empDocumentFile ? empDocumentFile.name : 'Choose Combined Identity PDF Scan'}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    onChange={handleEmpFileChange}
                    className="hidden"
                  />
                </label>

                {isUploadingEmpDoc && (
                  <p className="text-[11px] text-blue-700 dark:text-[#60A5FA] font-medium">
                    Uploading worker dossier scan...
                  </p>
                )}
                {empDocumentUrl && (
                  <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-[#4ADE80] bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 rounded-xl">
                    <div className="flex items-center gap-1.5 truncate">
                      <CheckCircle2 size={14} className="shrink-0" />
                      <span className="truncate font-semibold">
                        {empDocumentFile?.name || 'Worker Identity Dossier PDF Attached'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={getFileUrl(empDocumentUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 dark:text-[#60A5FA] hover:underline font-semibold text-[11px] bg-blue-100/70 dark:bg-[rgba(59,130,246,0.18)] px-2.5 py-1 rounded-md"
                      >
                        <FileText size={12} />
                        <span>View</span>
                        <ExternalLink size={10} />
                      </a>
                      <button
                        type="button"
                        aria-label="Remove dossier"
                        onClick={() => {
                          setEmpDocumentFile(null);
                          setEmpDocumentUrl(null);
                        }}
                        className="text-slate-500 dark:text-[#A1A1AA] hover:text-red-600 p-1 rounded-md hover:bg-red-50 dark:hover:bg-[rgba(239,68,68,0.12)] cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Policy Note */}
              <div className="rounded-2xl border border-slate-200 dark:border-[#27272A] bg-slate-100/80 dark:bg-[#18181B] px-4 py-3 text-[11px] text-slate-600 dark:text-[#A1A1AA] flex items-start gap-2">
                <Info size={14} className="shrink-0 mt-0.5 text-slate-500 dark:text-[#71717A]" />
                <ul className="space-y-1 list-disc list-inside">
                  <li>New workers become <strong>Active</strong> immediately for daily attendance and time cards.</li>
                  <li>Use <strong>Send to Head Office</strong> from the Employees page to email Excel summaries.</li>
                </ul>
              </div>
            </div>
          </div>

          {/* Footer Action Bar */}
          <div className="sticky bottom-0 z-10 -mx-4 md:-mx-6 px-4 md:px-6 py-3.5 bg-[var(--maga-card,#F4F6F9)]/90 dark:bg-[#121215]/90 backdrop-blur-md border-t border-[var(--maga-border,#CFD6E0)] dark:border-[#27272A] flex items-center justify-between gap-3 flex-wrap">
            <span className="text-[11px] text-slate-600 dark:text-[#A1A1AA]">
              {isNicBlocked
                ? 'Registration blocked by active NIC match — use Request Transfer inside the NIC card above.'
                : 'Required fields are marked with an asterisk (*).'}
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <Button variant="outline" onClick={goBackToEmployees} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                icon={<UserPlus size={15} />}
                disabled={isUploadingEmpDoc || isNicChecking || isNicBlocked}
                isLoading={isSubmitting}
                loadingText="Registering Personnel..."
              >
                Enroll Personnel
              </Button>
            </div>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={showDiscardConfirm}
        title="Discard Unsaved Workers?"
        description="You have entered worker rows in Bulk Register that have not been submitted yet. Leaving this page will discard them."
        confirmLabel="Discard & Leave"
        cancelLabel="Keep Editing"
        confirmVariant="danger"
        onConfirm={() => {
          setShowDiscardConfirm(false);
          setHasUnsavedBulk(false);
          const next = pendingNavAction;
          setPendingNavAction(null);
          if (next) next();
        }}
        onClose={() => {
          setShowDiscardConfirm(false);
          setPendingNavAction(null);
        }}
      />

      <DirectSitePartnerRegisterModal
        isOpen={showQuickBpModal}
        onClose={() => setShowQuickBpModal(false)}
        onSuccess={(created) => {
          setLocalPartners((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
          setSelectedPartnerId(created.id);
        }}
        onSelectExisting={(existing) => {
          setLocalPartners((prev) => [existing, ...prev.filter((p) => p.id !== existing.id)]);
          setSelectedPartnerId(existing.id);
        }}
      />
    </div>
  );
}
