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
 * 4. Status set to 'pending_approval' with clear payroll lock notification.
 */

import React, { useState, useEffect } from 'react';
import SearchableTradeGroupFilter from '../../../components/SearchableTradeGroupFilter';
import {
  X,
  UserPlus,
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
import Input from '../../../components/Input';
import Select from '../../../components/Select';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import {
  type ProjectPriceModel,
  normalizeEmployeeTypeClient,
  normalizeSkillLevelClient,
  isExternalEmployeeTypeClient,
  isPriceModelEmployeeTypeClient,
  formatEmployeeTypeLabel,
  pickProjectTradeRateClient,
} from '../../../utils/employeeTypes';

interface TradeGroupOption {
  id: string;
  code: string;
  name: string;
  employeeType?: string;
  skillLevel?: string;
}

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
  const [isLoadingTradeGroups, setIsLoadingTradeGroups] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const selectedTg = tradeGroups.find((tg) => tg.id === tradeGroupId);
  const derivedType = normalizeEmployeeTypeClient(selectedTg?.employeeType);
  const derivedSkill = normalizeSkillLevelClient(selectedTg?.skillLevel);
  const isExtTrade = isExternalEmployeeTypeClient(derivedType);
  const usesPriceModel = isPriceModelEmployeeTypeClient(derivedType);

  // Load Table-Driven Trade Groups from Central Master + Project Price Model
  useEffect(() => {
    if (!isOpen) return;
    const fetchTradeGroups = async () => {
      setIsLoadingTradeGroups(true);
      try {
        const [tgRes, rateRes] = await Promise.all([
          api.get('/corporate/trade-groups'),
          api.get('/employees/trade-rates').catch(() => ({ data: { rate: null } })),
        ]);
        const groups = (tgRes.data?.items || tgRes.data || []) as TradeGroupOption[];
        const priceModel = (rateRes.data?.rate || null) as ProjectPriceModel | null;
        setTradeGroups(groups);
        setProjectPriceModel(priceModel);
        if (groups.length > 0 && !tradeGroupId) {
          const firstTg = groups[0];
          setTradeGroupId(firstTg.id);
          const rate = pickProjectTradeRateClient(priceModel, firstTg.employeeType, firstTg.skillLevel);
          setDailyRate(String(rate ?? 1400));
        }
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
      } else if (dailyRate === '0') {
        setDailyRate('1400');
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
    setDailyRate('1400');
    setIsOperator(false);
    setEmpDocumentFile(null);
    setEmpDocumentUrl(null);
    setSelectedPartnerId('');
    setErrorMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Validation
    if (!callingName.trim() || !fullName.trim()) {
      setErrorMessage('Calling Name and Full Name are strictly required.');
      return;
    }
    if (!nicNo.trim()) {
      setErrorMessage('National Identity Card (NIC) number is strictly required.');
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
        nicNo: nicNo.trim().toUpperCase(),
        epfNo: epfNo.trim() || undefined,
        tradeGroup: tradeGroupName,
        tradeGroupId,
        dailyRate: parseFloat(dailyRate) || 0,
        isOperator,
        documentUrl: empDocumentUrl || undefined,
        status: 'pending_approval',
        isSiteWalkIn: true,
      };

      if (isExtTrade) {
        payload.businessPartnerId = selectedPartnerId;
        const matched = existingPartners.find((p) => p.id === selectedPartnerId);
        if (matched) {
          payload.businessPartner = matched.name;
          payload.businessPartnerCode = matched.code;
        }
      }

      // 2. Submit to backend
      await api.post('/employees', payload);

      // 3. Complete and notify
      toast.success(`${fullName.trim()} registered at site gate (Pending Approval).`, { title: 'Registered' });
      resetForm();
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error('Direct site registration failed:', err);
      const msg = err.response?.data?.error || 'Registration failed. Please verify the information and try again.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <SlidePanel
      open={isOpen}
      onClose={onClose}
      title="Direct Site Registration (Walk-in)"
      subtitle="Enroll walk-in personnel or subcontractor workers at the project gate."
      icon={<UserPlus size={18} />}
      size="lg"
    >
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
          <div className="p-4 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-1">
              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-2">
                <Building2 size={15} className="text-blue-700 dark:text-blue-400" />
                <span>Subcontractor Details</span>
              </span>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                Register new subcontractors in{' '}
                <span className="font-semibold text-slate-700 dark:text-zinc-200">Master Data &gt; Business Partners</span>
              </span>
            </div>

            <div>
              <Select
                label="Select Registered Business Partner"
                required
                value={selectedPartnerId}
                onChange={(e) => setSelectedPartnerId(e.target.value)}
              >
                <option value="">-- Choose Subcontractor / Labour Supplier --</option>
                {existingPartners.map((bp) => (
                  <option key={bp.id} value={bp.id}>
                    {bp.code} — {bp.name} {bp.status === 'pending_approval' ? '⚠️ (Pending HO Approval)' : ''}
                  </option>
                ))}
              </Select>
              {existingPartners.find((p) => p.id === selectedPartnerId)?.status === 'pending_approval' && (
                <div className="mt-2 p-2.5 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg text-amber-900 dark:text-amber-200 text-[11px] flex items-start gap-1.5">
                  <AlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                  <div>
                    <strong>Subcontractor Pending HO Approval:</strong> This partner is awaiting Super Admin verification. You can enroll this worker now, but payroll disbursement will be held until both the worker and subcontractor are approved.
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="National ID Card (NIC)"
              required
              type="text"
              value={nicNo}
              onChange={(e) => setNicNo(e.target.value)}
              placeholder="e.g. 199120405123 or 882103412V"
              className="font-mono uppercase font-semibold"
            />
            <Input
              label="EPF No (Optional)"
              type="text"
              value={epfNo}
              onChange={(e) => setEpfNo(e.target.value)}
              placeholder="e.g. 89201"
              className="font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            icon={<UserPlus size={15} />}
            disabled={isUploadingEmpDoc}
            isLoading={isSubmitting}
            loadingText="Submitting to Head Office..."
          >
            Enroll Personnel (Pending HO Approval)
          </Button>
        </div>
      </form>
    </SlidePanel>
  );
}
