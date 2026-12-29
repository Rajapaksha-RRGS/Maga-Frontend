/**
 * DirectSiteRegisterModal.tsx
 *
 * Direct Site Personnel & Subcontractor Registration (Gate Walk-in).
 * Allows Project Sites to register new walk-in personnel and subcontractors
 * immediately so daily attendance and line-ups are not blocked.
 *
 * Requirements:
 * 1. Single combined PDF dossier for Employee (NIC front/back + Birth Certificate).
 * 2. If subcontractor is new: BR Number, Owner NIC, and single combined PDF dossier.
 * 3. Table-driven Trade Group selection (strictly required).
 * 4. Worker is saved as 'active' immediately for assignments and time cards.
 * 5. Details can be dispatched to Head Office via Excel email from Employees page.
 */

import React, { useState, useEffect } from 'react';
import SearchableTradeGroupFilter from '../../../components/SearchableTradeGroupFilter';
import {
  X,
  UserPlus,
  Users,
  Upload,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Building2,
  ExternalLink,
} from 'lucide-react';
import api, { getFileUrl } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import type { BusinessPartner } from '../../business-partners/services/businessPartnerService';
import SlidePanel from '../../../components/SlidePanel';
import ConfirmDialog from '../../../components/ConfirmDialog';
import DirectSitePartnerRegisterModal from '../../business-partners/components/DirectSitePartnerRegisterModal';
import Input from '../../../components/Input';
import Select from '../../../components/Select';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import BulkDirectRegisterPanel, {
  type TradeGroupOption,
  type InternalTradeRateOption,
} from './BulkDirectRegisterPanel';
import NicValidationField from './NicValidationField';
import type { NicLookupResult } from '../services/employeeService';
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
} from '../../../utils/employeeTypes';

interface DirectSiteRegisterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  existingPartners: BusinessPartner[];
}

export default function DirectSiteRegisterModal({
  isOpen,
  onClose,
  onSuccess,
  existingPartners,
}: DirectSiteRegisterModalProps) {
  // Mode Switcher ('single' | 'bulk') & Close Guard
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [hasUnsavedBulk, setHasUnsavedBulk] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [localPartners, setLocalPartners] = useState<BusinessPartner[]>([]);
  const [showQuickBpModal, setShowQuickBpModal] = useState(false);

  const mergedPartners = React.useMemo(() => {
    const byId = new Map<string, BusinessPartner>();
    for (const p of existingPartners) byId.set(p.id, p);
    for (const p of localPartners) byId.set(p.id, p);
    return Array.from(byId.values());
  }, [existingPartners, localPartners]);

  // Employee Form State
  const [fullName, setFullName] = useState('');
  const [callingName, setCallingName] = useState('');
  const [nicNo, setNicNo] = useState('');
  const [epfNo, setEpfNo] = useState('');
  const [tradeGroupId, setTradeGroupId] = useState('');
  const [dailyRate, setDailyRate] = useState('0');
  const [isOperator, setIsOperator] = useState(false);

  // Employee Dossier File
  const [empDocumentFile, setEmpDocumentFile] = useState<File | null>(null);
  const [empDocumentUrl, setEmpDocumentUrl] = useState<string | null>(null);
  const [isUploadingEmpDoc, setIsUploadingEmpDoc] = useState(false);

  // Business Partner Selection (if External)
  const [selectedPartnerId, setSelectedPartnerId] = useState('');

  // Data Loading & State
  const [tradeGroups, setTradeGroups] = useState<TradeGroupOption[]>([]);
  const [projectPriceModel, setProjectPriceModel] = useState<ProjectPriceModel | null>(null);
  const [internalTradeRates, setInternalTradeRates] = useState<InternalTradeRateOption[]>([]);
  const [isLoadingTradeGroups, setIsLoadingTradeGroups] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nicLookupResult, setNicLookupResult] = useState<NicLookupResult | null>(null);
  const [isNicChecking, setIsNicChecking] = useState(false);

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

  // Load Table-Driven Trade Groups from Central Master + Project Price Model
  useEffect(() => {
    if (!isOpen) return;
    const fetchTradeGroups = async () => {
      setIsLoadingTradeGroups(true);
      try {
        const [tgRes, rateRes] = await Promise.all([
          api.get('/corporate/trade-groups'),
          api.get('/employees/trade-rates').catch(() => ({ data: { rate: null, internalRates: [] } })),
        ]);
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
        setIsLoadingTradeGroups(false);
      }
    };
    fetchTradeGroups();
  }, [isOpen]);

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
        if (internalMatch && Number(internalMatch.dailyRate) > 0) {
          setDailyRate(String(internalMatch.dailyRate));
        } else {
          setDailyRate('0');
        }
      }
      if (selected.name.toLowerCase().includes('operator') || selected.name.toLowerCase().includes('driver')) {
        setIsOperator(true);
      }
    }
  };

  // Upload Document Helper
  const uploadDocument = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('document', file);
    const res = await api.post('/uploads/document', formData);
    return res.data.fileUrl || res.data.url;
  };

  // Handle Worker Dossier File Selection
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

  // Reset form
  const resetForm = () => {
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
  };

  const performClose = () => {
    resetForm();
    setHasUnsavedBulk(false);
    setShowDiscardConfirm(false);
    setMode('single');
    onClose();
  };

  const handleRequestClose = () => {
    if (isSubmitting) return;
    if (mode === 'bulk' && hasUnsavedBulk) {
      setShowDiscardConfirm(true);
      return;
    }
    performClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Validation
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
      setErrorMessage(nicLookupResult?.message || 'This NIC cannot be registered due to an existing active record.');
      return;
    }
    if (!tradeGroupId) {
      setErrorMessage('Trade Group is strictly required. Please select a valid trade group.');
      return;
    }

    const tradeGroupName = selectedTg?.name || 'General Labour';

    if (isExtTrade && !selectedPartnerId) {
      setErrorMessage('Please select a registered Business Partner for Supply trade groups.');
      return;
    }

    setIsSubmitting(true);
    try {
      // 1. Prepare submission payload
      const payload: Record<string, any> = {
        fullName: fullName.trim(),
        callingName: callingName.trim(),
        nicNo: cleanNic,
        epfNo: epfNo.trim() || undefined,
        tradeGroup: tradeGroupName,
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

      // 2. Submit to backend
      await api.post('/employees', payload);

      // 3. Complete and notify
      toast.success(
        `${fullName.trim()} registered and active for time cards. Click "Send to Head Office" when ready to email details.`,
        { title: 'Registered' }
      );
      onSuccess();
      performClose();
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

  if (!isOpen) return null;

  return (
    <>
    <SlidePanel
      open={isOpen}
      onClose={() => {
        if (!showDiscardConfirm) handleRequestClose();
      }}
      title={mode === 'bulk' ? 'Bulk Direct Site Registration (Walk-in)' : 'Direct Site Registration (Walk-in)'}
      subtitle={
        mode === 'bulk'
          ? 'Enroll multiple walk-in personnel or subcontractor crews at once (All-or-Nothing validation).'
          : 'Enroll walk-in personnel or subcontractor workers at the project gate.'
      }
      icon={mode === 'bulk' ? <Users size={18} /> : <UserPlus size={18} />}
      size={mode === 'bulk' ? '2xl' : 'lg'}
    >
      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Direct registration mode"
        className="inline-flex p-1 mb-5 rounded-xl bg-slate-100 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'single'}
          onClick={() => {
            setErrorMessage(null);
            setMode('single');
          }}
          className={[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
            mode === 'single'
              ? 'bg-white dark:bg-obsidian-700 text-slate-900 dark:text-zinc-50 shadow-xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100',
          ].join(' ')}
        >
          <UserPlus size={14} />
          <span>Single Walk-In</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'bulk'}
          onClick={() => {
            setErrorMessage(null);
            setMode('bulk');
          }}
          className={[
            'inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
            mode === 'bulk'
              ? 'bg-white dark:bg-obsidian-700 text-slate-900 dark:text-zinc-50 shadow-xs'
              : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100',
          ].join(' ')}
        >
          <Users size={14} />
          <span>Bulk Register (Grid / Paste)</span>
        </button>
      </div>

      {mode === 'bulk' ? (
        <BulkDirectRegisterPanel
          tradeGroups={tradeGroups}
          isLoadingTradeGroups={isLoadingTradeGroups}
          existingPartners={mergedPartners}
          onRequestNewPartner={() => setShowQuickBpModal(true)}
          onDirtyChange={setHasUnsavedBulk}
          onClose={handleRequestClose}
          onSuccess={() => {
            onSuccess();
            performClose();
          }}
        />
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5 text-slate-900 dark:text-zinc-50">
        <FormErrorBanner message={errorMessage} />

        {/* 1. Trade Group Classification Banner */}
        <div className="p-3.5 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl flex items-center justify-between flex-wrap gap-2">
          <div>
            <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wider">
              1. Classification (Auto-derived from Trade Group)
            </span>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
              Select the worker&apos;s Master Trade Group below to determine origin and rate policy.
            </p>
          </div>
          {selectedTg && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30">
              {formatEmployeeTypeLabel(derivedType)} · {derivedSkill === 'UNSKILLED' ? 'Unskilled' : 'Skilled'}
            </span>
          )}
        </div>

        {/* Subcontractor / Business Partner Section (If Supply) */}
        {isExtTrade && (
          <div className="p-4 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-2xl space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-2">
                <Building2 size={15} className="text-blue-700 dark:text-blue-400" />
                <span>Subcontractor / Business Partner</span>
              </span>
              <button
                type="button"
                onClick={() => setShowQuickBpModal(true)}
                className="inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-lg bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/35 text-blue-700 dark:text-blue-300 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Building2 size={12} />
                <span>+ New BP (Quick Register)</span>
              </button>
            </div>

            <div>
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
              {mergedPartners.find((p) => p.id === selectedPartnerId)?.isDirectRegistered &&
                !mergedPartners.find((p) => p.id === selectedPartnerId)?.hoEmailSentAt && (
                <div className="mt-2 p-2.5 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 rounded-lg text-blue-900 dark:text-blue-200 text-[11px] flex items-start gap-1.5">
                  <AlertTriangle size={13} className="shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                  <div>
                    <strong>New BP (Active Immediately):</strong> Both this worker and partner can be used for time cards right away. Remember to send both in <strong>Send to Head Office</strong>.
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Personnel Information Section */}
        <div className="space-y-3.5">
          <p className="text-xs font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wider">
            2. Personnel Information
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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

          <NicValidationField
            id="direct-register-nic"
            label="National ID Card (NIC)"
            required
            value={nicNo}
            onChange={(val) => {
              setNicNo(val);
              setErrorMessage(null);
            }}
            employeeType={selectedTg ? derivedType : undefined}
            hint="Enter old (10-char with V/X) or new (12-digit) NIC to check Global Master history across all sites."
            onLookupResult={setNicLookupResult}
            onCheckingChange={setIsNicChecking}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="EPF No (Optional)"
              type="text"
              value={epfNo}
              onChange={(e) => setEpfNo(e.target.value)}
              placeholder="e.g. 89201"
              className="font-mono"
            />
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1.5">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label={usesPriceModel ? 'Daily Rate (LKR — From Price Model)' : 'Daily Rate (LKR — Internal Direct)'}
              type="number"
              step="0.01"
              readOnly={usesPriceModel}
              value={dailyRate}
              onChange={(e) => {
                if (!usesPriceModel) setDailyRate(e.target.value);
              }}
              className={usesPriceModel ? 'font-mono font-semibold bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 cursor-not-allowed' : 'font-mono font-semibold'}
            />
          </div>

          <div className="flex items-center gap-2.5 pt-1 min-h-[36px]">
            <input
              type="checkbox"
              id="site-op-checkbox"
              checked={isOperator}
              onChange={(e) => setIsOperator(e.target.checked)}
              className="w-4 h-4 rounded text-blue-700 dark:text-blue-400 border-slate-300 dark:border-obsidian-700 focus:ring-blue-600 cursor-pointer"
            />
            <label htmlFor="site-op-checkbox" className="text-xs font-medium text-slate-700 dark:text-zinc-200 cursor-pointer">
              This worker is an Equipment Operator / Heavy Machinery Driver
            </label>
          </div>
        </div>

        {/* Combined Dossier Upload Section */}
        <div className="p-4 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
              <FileText size={15} className="text-blue-700 dark:text-blue-400" />
              <span>3. Worker Identity Dossier (Single Combined PDF)</span>
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-zinc-300">
            Upload the field scan combining worker NIC (front/back) and Birth Certificate into 1 PDF document.
          </p>

          <label className="flex items-center justify-center gap-2.5 p-3.5 border-2 border-dashed border-slate-300 dark:border-obsidian-700 rounded-xl hover:bg-blue-50/50 dark:hover:bg-blue-500/15 hover:border-blue-400 cursor-pointer transition-colors text-xs text-blue-800 dark:text-blue-300 font-medium bg-white dark:bg-obsidian-900">
            <Upload size={16} />
            <span>{empDocumentFile ? empDocumentFile.name : 'Choose Combined Identity PDF Scan'}</span>
            <input
              type="file"
              accept="application/pdf,image/*"
              onChange={handleEmpFileChange}
              className="hidden"
            />
          </label>

          {isUploadingEmpDoc && (
            <p className="text-[11px] text-blue-700 dark:text-blue-400 font-medium">Uploading worker dossier scan...</p>
          )}
          {empDocumentUrl && (
            <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 rounded-xl mt-1">
              <div className="flex items-center gap-1.5 truncate">
                <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate font-semibold">{empDocumentFile?.name || 'Worker Identity Dossier PDF Attached'}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={getFileUrl(empDocumentUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:text-blue-900 hover:underline font-semibold text-[11px] bg-blue-100/60 dark:bg-blue-500/20 px-2.5 py-1 rounded-md transition-colors"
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
                  className="text-slate-500 dark:text-zinc-400 hover:text-red-600 p-1 rounded-md hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors cursor-pointer"
                  title="Remove dossier"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
          <Button variant="outline" onClick={handleRequestClose} disabled={isSubmitting}>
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
      </form>
      )}
    </SlidePanel>
    <ConfirmDialog
      open={showDiscardConfirm}
      title="Discard Unsaved Workers?"
      description="You have entered worker rows in Bulk Register that have not been submitted yet. Closing now will discard them."
      confirmLabel="Discard & Close"
      cancelLabel="Keep Editing"
      confirmVariant="danger"
      onConfirm={performClose}
      onClose={() => setShowDiscardConfirm(false)}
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
    </>
  );
}
