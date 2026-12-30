/**
 * EmployeeForm.tsx
 *
 * Add/edit form for employees, rendered inside a SlidePanel.
 * Fields match the `employees` table in dev-system-spec.md:
 *   calling_name, full_name, business_partner, trade_group, nic_no
 */
import { useState, useEffect, type FormEvent } from 'react';
import type { Employee, EmployeeFormData, NicLookupResult } from '../services/employeeService';
import NicValidationField from './NicValidationField';
import type { BusinessPartner } from '../../business-partners/services/businessPartnerService';
import * as businessPartnerService from '../../business-partners/services/businessPartnerService';
import StatusBadge from '../../../components/StatusBadge';
import Select from '../../../components/Select';
import Input from '../../../components/Input';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import { UserCheck, UserX, UserMinus, Upload, FileText, CheckCircle2, ExternalLink, X } from 'lucide-react';
import api, { getCurrentTenantId, getFileUrl } from '../../../config/api';
import { cacheManager } from '../../../utils/cacheManager';
import {
  type EmployeeTypeValue,
  type SkillLevelValue,
  type ProjectPriceModel,
  normalizeEmployeeTypeClient,
  normalizeSkillLevelClient,
  isExternalEmployeeTypeClient,
  isPriceModelEmployeeTypeClient,
  formatEmployeeTypeLabel,
  pickProjectTradeRateClient,
} from '../../../utils/employeeTypes';

interface EmployeeFormProps {
  /** If provided, form is in edit mode for this employee */
  employee?: Employee | null;
  businessPartners?: BusinessPartner[];
  onSave: (data: EmployeeFormData | Partial<EmployeeFormData>) => Promise<void>;
  onDeactivate?: (id: string) => Promise<void>;
  onActivate?: (id: string) => Promise<void>;
  onResign?: (emp: Employee) => void;
  onCancel: () => void;
}

export default function EmployeeForm({
  employee,
  businessPartners,
  onSave,
  onDeactivate,
  onActivate,
  onResign,
  onCancel,
}: EmployeeFormProps) {
  const [employeeCode, setEmployeeCode] = useState('');
  const [callingName, setCallingName] = useState('');
  const [fullName, setFullName] = useState('');
  const [businessPartnerId, setBusinessPartnerId] = useState('');
  const [tradeGroup, setTradeGroup] = useState('');
  const [nicNo, setNicNo] = useState('');
  const [dailyRate, setDailyRate] = useState('0');
  const [resetToTradeGroupRate, setResetToTradeGroupRate] = useState(false);
  const [epfNo, setEpfNo] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'resigned' | 'pending_approval' | 'pending_transfer' | 'rejected'>('active');
  const [documentUrl, setDocumentUrl] = useState<string | null>(null);
  const [documentFileName, setDocumentFileName] = useState<string | null>(null);
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isStatusChanging, setIsStatusChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nicLookupResult, setNicLookupResult] = useState<NicLookupResult | null>(null);
  const [isNicChecking, setIsNicChecking] = useState(false);
  const isNicBlocked =
    !employee &&
    Boolean(
      nicLookupResult &&
        (nicLookupResult.registrationStatus === 'BLOCKED_INTERNAL' ||
          nicLookupResult.registrationStatus === 'BLOCKED_SAME_SITE')
    );

  const [partners, setPartners] = useState<BusinessPartner[]>(businessPartners || []);
  const [loadingPartners, setLoadingPartners] = useState(!businessPartners || businessPartners.length === 0);
  const [availableTradeGroups, setAvailableTradeGroups] = useState<
    Array<{ id: string; name: string; code: string; employeeType?: string; skillLevel?: string }>
  >([]);
  const [projectPriceModel, setProjectPriceModel] = useState<ProjectPriceModel | null>(null);
  const [internalTradeRates, setInternalTradeRates] = useState<
    Array<{ tradeGroupId: string; code: string; name: string; dailyRate: number }>
  >([]);

  const tenantId = getCurrentTenantId() || 'default';

  // Fetch trade groups and project-level price model + internal trade rates (cached to avoid redundant requests on modal open)
  useEffect(() => {
    let isMounted = true;
    Promise.all([
      cacheManager.fetchWithCache(
        'corporate:trade-groups',
        () => api.get('/corporate/trade-groups').then((res) => res.data?.items ?? res.data ?? []),
        60_000
      ),
      cacheManager.fetchWithCache(
        `employees:trade-rates:${tenantId}`,
        () =>
          api
            .get('/employees/trade-rates')
            .then((res) => ({
              rate: res.data?.rate ?? null,
              internalRates: Array.isArray(res.data?.internalRates) ? res.data.internalRates : [],
            }))
            .catch(() => ({ rate: null, internalRates: [] })),
        15_000
      ),
    ])
      .then(([tgList, rateBundle]) => {
        if (!isMounted) return;
        setAvailableTradeGroups(tgList);
        setProjectPriceModel(rateBundle.rate);
        setInternalTradeRates(rateBundle.internalRates);
      })
      .catch((err) => console.error('Failed to load trade groups for EmployeeForm:', err));
    return () => { isMounted = false; };
  }, [tenantId]);

  const findTradeGroupMatch = (tgValue: string) =>
    availableTradeGroups.find(
      (tg) =>
        tg.name.toLowerCase() === tgValue.trim().toLowerCase() ||
        tg.code.toLowerCase() === tgValue.trim().toLowerCase()
    );

  const matchedTradeGroup = findTradeGroupMatch(tradeGroup);
  const derivedEmployeeType: EmployeeTypeValue = matchedTradeGroup
    ? normalizeEmployeeTypeClient(matchedTradeGroup.employeeType)
    : normalizeEmployeeTypeClient((employee as any)?.employeeType);
  const derivedSkillLevel: SkillLevelValue = matchedTradeGroup
    ? normalizeSkillLevelClient(matchedTradeGroup.skillLevel)
    : normalizeSkillLevelClient((employee as any)?.skillLevel);
  const isExternalTrade = isExternalEmployeeTypeClient(derivedEmployeeType);
  const usesPriceModel = isPriceModelEmployeeTypeClient(derivedEmployeeType);

  const findInternalTradeRate = (tg: { id: string; code: string; name: string } | undefined): number | null => {
    if (!tg) return null;
    const match = internalTradeRates.find(
      (r) =>
        r.tradeGroupId === tg.id ||
        r.code.toLowerCase() === tg.code.toLowerCase() ||
        r.name.toLowerCase() === tg.name.toLowerCase()
    );
    if (!match) return null;
    const val = Number(match.dailyRate);
    return Number.isFinite(val) && val > 0 ? val : null;
  };

  const applyProjectRate = (tgValue: string) => {
    const matched = findTradeGroupMatch(tgValue);
    if (!matched) return;
    const empType = normalizeEmployeeTypeClient(matched.employeeType);
    const skill = normalizeSkillLevelClient(matched.skillLevel);
    if (!isExternalEmployeeTypeClient(empType)) {
      setBusinessPartnerId('');
    }
    if (isPriceModelEmployeeTypeClient(empType)) {
      const rate = pickProjectTradeRateClient(projectPriceModel, empType, skill);
      if (rate !== null) {
        setDailyRate(String(rate));
      }
      setResetToTradeGroupRate(false);
      return;
    }
    const internalRate = findInternalTradeRate(matched);
    if (internalRate !== null) {
      setDailyRate(String(internalRate));
      setResetToTradeGroupRate(false);
    }
  };

  const handleTradeGroupChange = (value: string) => {
    setTradeGroup(value);
    applyProjectRate(value);
  };

  // Fetch partners if not supplied via props
  useEffect(() => {
    if (businessPartners && businessPartners.length > 0) {
      setPartners(businessPartners);
      setLoadingPartners(false);
      return;
    }
    let isMounted = true;
    setLoadingPartners(true);
    businessPartnerService.getAll()
      .then((res) => {
        if (isMounted) setPartners(res);
      })
      .catch((err) => {
        console.error('Failed to load business partners:', err);
      })
      .finally(() => {
        if (isMounted) setLoadingPartners(false);
      });
    return () => { isMounted = false; };
  }, [businessPartners]);

  // Populate for edit / reset for add
  useEffect(() => {
    if (employee) {
      setEmployeeCode(employee.employeeCode || employee.id);
      setCallingName(employee.callingName || '');
      setFullName(employee.fullName || '');
      setStatus((employee.status as any) || 'active');

      // Resolve businessPartnerId if already present, or match by name
      if (employee.businessPartnerId) {
        setBusinessPartnerId(employee.businessPartnerId);
      } else {
        const matched = partners.find(
          (p) => p.name.toLowerCase() === employee.businessPartner.toLowerCase() || p.id === employee.businessPartner
        );
        setBusinessPartnerId(matched ? matched.id : '');
      }

      setTradeGroup(employee.tradeGroup || '');
      setNicNo(employee.nicNo || '');
      setDailyRate(employee.dailyRate != null ? String(employee.dailyRate) : '0');
      setResetToTradeGroupRate(false);
      setEpfNo(employee.epfNo || '');
      setDocumentUrl(employee.documentUrl || null);
      setDocumentFileName(null);
    } else {
      setEmployeeCode('');
      setCallingName('');
      setFullName('');
      setStatus('active');
      // If partners available and none selected yet, default to first or empty
      setBusinessPartnerId('');
      setTradeGroup('');
      setNicNo('');
      setDailyRate('1400');
      setEpfNo('');
      setDocumentUrl(null);
      setDocumentFileName(null);
    }
  }, [employee, partners]);

  const isTempCodeWorker =
    Boolean(employee) && /-TMP-/i.test(employee?.employeeCode || '');

  const canEditDossier =
    Boolean(employee) &&
    (Boolean(employee?.isDirectRegistered && !employee?.hoEmailSentAt) ||
      employee?.status === 'pending_approval' ||
      employee?.corporateStatus === 'pending_approval');

  const handleDossierFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingDoc(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('document', file);
      const res = await api.post('/uploads/document', formData);
      const url = res.data?.fileUrl || res.data?.url;
      if (!url) throw new Error('Upload succeeded without a file URL');
      setDocumentUrl(url);
      setDocumentFileName(file.name);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Failed to upload worker dossier PDF');
    } finally {
      setIsUploadingDoc(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!tradeGroup.trim()) return;
    if (isExternalTrade && !businessPartnerId) return;
    const selectedPartner = isExternalTrade ? partners.find((p) => p.id === businessPartnerId) : undefined;

    const isEditMode = Boolean(employee);
    const nextEmployeeCode = employeeCode.trim();
    const nextCallingName = callingName.trim() || nextEmployeeCode || 'Worker';
    const nextFullName = fullName.trim() || callingName.trim() || nextEmployeeCode || 'Worker';
    const nextTradeGroup = tradeGroup.trim();
    const nextNicNo = nicNo.trim();
    const nextEpfNo = epfNo.trim();
    const nextDailyRate = parseFloat(dailyRate) || 0;
    const nextBpId = isExternalTrade ? (businessPartnerId || undefined) : undefined;

    if (isEditMode && employee) {
      // Corporate master fields (fullName, nicNo, epfNo) stay read-only for Site Admins;
      // employeeCode is unlocked only while the worker still has a temporary (-TMP-) code.
      const patch: Partial<EmployeeFormData> = {};
      if (isTempCodeWorker) {
        const normalizedNextCode = nextEmployeeCode.toUpperCase();
        const currentCodeUpper = (employee.employeeCode || '').trim().toUpperCase();
        if (!normalizedNextCode) {
          setError('Employee Code cannot be empty.');
          return;
        }
        if (normalizedNextCode !== currentCodeUpper) {
          if (/-TMP-/i.test(normalizedNextCode)) {
            setError('Please enter the official permanent Employee Code from Head Office (not a TMP code).');
            return;
          }
          if (!/^[A-Z0-9][A-Z0-9_-]{1,29}$/.test(normalizedNextCode)) {
            setError('Invalid Employee Code format. Use letters, numbers, "-" or "_" without spaces.');
            return;
          }
          patch.employeeCode = normalizedNextCode;
        }
      }
      if (nextCallingName !== (employee.callingName || '').trim()) {
        patch.callingName = nextCallingName;
      }
      const tradeGroupChanged = nextTradeGroup !== (employee.tradeGroup || '').trim();
      if (tradeGroupChanged) {
        patch.tradeGroup = nextTradeGroup;
      }
      if (status !== (employee.status || 'active')) {
        patch.status = status;
      }
      if (tradeGroupChanged || (nextBpId || '') !== (employee.businessPartnerId || '')) {
        if (isExternalTrade) {
          patch.businessPartnerId = nextBpId;
          patch.businessPartner = selectedPartner?.name || 'Mäga Engineering (Direct)';
        } else if (employee.businessPartnerId) {
          patch.businessPartnerId = '';
        }
      }
      const standardInternalRate = !usesPriceModel ? findInternalTradeRate(matchedTradeGroup) : null;
      if (
        resetToTradeGroupRate ||
        (tradeGroupChanged && !usesPriceModel && standardInternalRate !== null && nextDailyRate === standardInternalRate)
      ) {
        patch.resetToTradeGroupRate = true;
      } else if (!usesPriceModel && nextDailyRate !== Number(employee.dailyRate ?? 0)) {
        patch.dailyRate = nextDailyRate;
      }
      if (canEditDossier && (documentUrl || null) !== (employee.documentUrl || null)) {
        patch.documentUrl = documentUrl || '';
      }

      if (Object.keys(patch).length === 0) {
        onCancel();
        return;
      }

      if (!employee && isNicBlocked) {
      setError(nicLookupResult?.message || 'This NIC cannot be registered due to an existing active record.');
      return;
    }

    setIsSaving(true);
      setError(null);
      try {
        await onSave(patch);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save employee');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (!employee && isNicBlocked) {
      setError(nicLookupResult?.message || 'This NIC cannot be registered due to an existing active record.');
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      await onSave({
        employeeCode: employeeCode.trim() || undefined,
        callingName: nextCallingName,
        fullName: nextFullName,
        businessPartnerId: nextBpId,
        businessPartner: selectedPartner?.name || 'Mäga Engineering (Direct)',
        tradeGroup: nextTradeGroup,
        nicNo: nextNicNo,
        dailyRate: nextDailyRate,
        ...(resetToTradeGroupRate ? { resetToTradeGroupRate: true } : {}),
        epfNo: nextEpfNo || undefined,
        status: status,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save employee');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={error} />
      {/* Current Status banner with toggle if in edit mode */}
      {employee && (
        <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50/80 dark:bg-obsidian-850/80">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600 dark:text-zinc-300">Employee Status:</span>
            {status === 'pending_transfer' ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-[#FBBF24] bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full">
                Pending Transfer
              </span>
            ) : status === 'pending_approval' ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full">
                Pending HO Approval
              </span>
            ) : (
              <StatusBadge status={status === 'active' ? 'active' : status === 'resigned' ? 'resigned' : 'inactive'} />
            )}
          </div>
          {status === 'pending_transfer' ? (
            <span className="text-[11px] text-amber-800 dark:text-[#FBBF24] font-medium">
              Awaiting releasing site approval
            </span>
          ) : status === 'pending_approval' ? (
            <span className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              Legacy pending record
            </span>
          ) : status === 'resigned' ? (
            <span className="text-[11px] text-red-700 dark:text-[#F87171] font-medium font-mono">
              {employee.lastWorkingDate ? `Last day: ${employee.lastWorkingDate}` : 'Resigned'}
            </span>
          ) : (
            <Select
              id="emp-status-select"
              size="sm"
              value={status}
              onChange={(e) => setStatus(e.target.value as any)}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          )}
        </div>
      )}

      {employee && employee.status === 'resigned' && (
        <div className="p-3 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-[rgba(239,68,68,0.12)] text-red-800 dark:text-[#F87171] text-xs space-y-1">
          <div className="font-semibold">Employee Resigned</div>
          <div>Reason: {employee.resignationReason || '—'}</div>
          {employee.lastWorkingDate && <div>Last Working Date: <span className="font-mono font-semibold">{employee.lastWorkingDate}</span></div>}
          {employee.resignationRemarks && <div className="italic">"{employee.resignationRemarks}"</div>}
        </div>
      )}

      {/* Trade Group */}
      <div className="flex flex-col gap-1">
        <Input
          id="emp-tg"
          label="Trade group"
          required
          list="emp-tg-datalist"
          type="text"
          value={tradeGroup}
          onChange={(e) => handleTradeGroupChange(e.target.value)}
          placeholder="e.g. Mason, Supply - Mason, Driver, Carpenter"
        />
        <datalist id="emp-tg-datalist">
          {availableTradeGroups.map((tg) => (
            <option key={tg.id} value={tg.name}>
              {tg.code} — {tg.name} ({formatEmployeeTypeLabel(tg.employeeType)} · {normalizeSkillLevelClient(tg.skillLevel) === 'UNSKILLED' ? 'Unskilled' : 'Skilled'})
            </option>
          ))}
        </datalist>
        {tradeGroup.trim() && (
          <div className="flex items-center justify-between px-3 py-1.5 mt-1 rounded-lg bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 text-xs">
            <span className="text-slate-600 dark:text-zinc-300">Derived Classification</span>
            <span className="font-semibold text-slate-800 dark:text-zinc-100">
              {formatEmployeeTypeLabel(derivedEmployeeType)} · {derivedSkillLevel === 'UNSKILLED' ? 'Unskilled' : 'Skilled'}
            </span>
          </div>
        )}
      </div>

      {/* Business Partner selection (only required for Supply trade groups) */}
      {isExternalTrade && (
        <div className="flex flex-col gap-1">
          <Select
            id="emp-bp"
            label="Business partner / Supplier"
            required
            value={businessPartnerId}
            onChange={(e) => setBusinessPartnerId(e.target.value)}
            disabled={loadingPartners}
          >
            <option value="">-- Select Business Partner --</option>
            {partners.map((bp) => (
              <option key={bp.id} value={bp.id}>
                {bp.name} ({bp.code}) {bp.status === 'pending_approval' ? '⚠️ [Pending HO]' : ''}
              </option>
            ))}
          </Select>
          {partners.find((p) => p.id === businessPartnerId)?.status === 'pending_approval' && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg p-2 mt-1 font-medium leading-tight">
              <strong>Subcontractor Pending HO:</strong> This subcontractor is awaiting Head Office approval. Daily site attendance can be recorded, but wage disbursement will be held until approved.
            </p>
          )}
        </div>
      )}

      <NicValidationField
        id="emp-nic"
        label="NIC No."
        required={!employee}
        value={nicNo}
        onChange={(val) => setNicNo(val)}
        disabled={Boolean(employee)}
        employeeType={matchedTradeGroup ? derivedEmployeeType : undefined}
        hint={
          employee
            ? 'Corporate master field — managed by Head Office'
            : 'Checks old (10-char V/X) and new (12-digit) formats across Global Master.'
        }
        placeholder="e.g. 961173612V / 200531503866"
        onLookupResult={setNicLookupResult}
        onCheckingChange={setIsNicChecking}
      />

      {/* Daily Rate */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="emp-rate" className="text-xs font-medium text-slate-700 dark:text-zinc-200 flex items-center gap-1.5">
            <span>{usesPriceModel ? 'Daily Rate (LKR — From Project Price Model)' : 'Daily Rate (LKR — Direct / Internal)'}</span>
            {!usesPriceModel && employee?.hasSpecialRate && !resetToTradeGroupRate && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30">
                Special Rate
              </span>
            )}
          </label>
          {!usesPriceModel && employee?.hasSpecialRate && (
            <button
              type="button"
              onClick={() => setResetToTradeGroupRate((prev) => !prev)}
              className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:text-blue-900 cursor-pointer"
            >
              {resetToTradeGroupRate ? 'Cancel Reset' : 'Reset to Trade Group Rate'}
            </button>
          )}
        </div>
        <Input
          id="emp-rate"
          type="number"
          step="0.01"
          value={dailyRate}
          onChange={(e) => {
            if (!usesPriceModel) {
              setDailyRate(e.target.value);
              setResetToTradeGroupRate(false);
            }
          }}
          readOnly={usesPriceModel || resetToTradeGroupRate}
          className={usesPriceModel || resetToTradeGroupRate ? 'bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300 cursor-not-allowed' : ''}
          placeholder="0.00"
          hint={
            resetToTradeGroupRate
              ? "Saving will clear the Special Rate flag and apply the project's Internal Trade Group rate."
              : undefined
          }
        />
      </div>

      {isTempCodeWorker && employee && (
        <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 text-[11px] leading-relaxed">
          <strong>Temporary Code Active ({employee.employeeCode}):</strong> When Head Office sends the official permanent code in Excel, replace it in the <strong>Employee Code</strong> field below and click Save. All site rosters, time cards, and reports will automatically update, and the permanent code will be locked.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          id="emp-code"
          label={isTempCodeWorker ? 'Employee Code (Replace TMP Code)' : 'Employee Code'}
          type="text"
          value={employeeCode}
          onChange={(e) => setEmployeeCode(isTempCodeWorker ? e.target.value.toUpperCase() : e.target.value)}
          disabled={Boolean(employee) && !isTempCodeWorker}
          hint={
            employee
              ? isTempCodeWorker
                ? `Replaces ${employee.employeeCode} permanently across the system`
                : 'Managed by Head Office'
              : undefined
          }
          className="font-mono uppercase font-semibold"
          placeholder="e.g. HK030, HI258"
        />
        <Input
          id="emp-epf"
          label="EPF No"
          type="text"
          value={epfNo}
          onChange={(e) => setEpfNo(e.target.value)}
          disabled={Boolean(employee)}
          hint={employee ? 'Managed by Head Office' : undefined}
          className="font-mono"
          placeholder="EPF No (optional)"
        />
      </div>

      {/* Optional details (Calling name / Full name) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-obsidian-700">
        <Input
          id="emp-calling-name"
          label="Calling Name"
          type="text"
          value={callingName}
          onChange={(e) => setCallingName(e.target.value)}
          placeholder="Calling name"
        />
        <Input
          id="emp-full-name"
          label="Full Name"
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          disabled={Boolean(employee)}
          hint={employee ? 'Managed by Head Office' : undefined}
          placeholder="Full name"
        />
      </div>

      {/* Optional Identity Dossier Upload before emailing details to Head Office */}
      {canEditDossier && (
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-slate-50/80 dark:bg-obsidian-850 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
              <FileText size={14} className="text-blue-700 dark:text-blue-400" />
              <span>Worker Identity Dossier (Optional PDF / Scan)</span>
            </span>
          </div>
          <label className="flex items-center justify-center gap-2 p-2.5 border border-dashed border-slate-300 dark:border-obsidian-700 rounded-lg hover:bg-blue-50/50 dark:hover:bg-blue-500/15 hover:border-blue-400 cursor-pointer transition-colors text-xs text-blue-800 dark:text-blue-300 font-medium bg-white dark:bg-obsidian-900">
            <Upload size={14} />
            <span>
              {isUploadingDoc
                ? 'Uploading dossier...'
                : documentUrl
                  ? 'Replace Identity Dossier PDF'
                  : 'Attach Combined Identity PDF Scan'}
            </span>
            <input
              type="file"
              accept="application/pdf,image/*"
              onChange={handleDossierFileChange}
              disabled={isUploadingDoc}
              className="hidden"
            />
          </label>
          {documentUrl && (
            <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2.5 py-1.5 rounded-lg">
              <span className="flex items-center gap-1.5 truncate font-medium">
                <CheckCircle2 size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">{documentFileName || 'Worker Identity Dossier Attached'}</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={getFileUrl(documentUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline font-semibold text-[11px] px-2 py-0.5 rounded bg-blue-100/60 dark:bg-blue-500/20"
                >
                  <span>View</span>
                  <ExternalLink size={10} />
                </a>
                <button
                  type="button"
                  aria-label="Remove dossier"
                  onClick={() => {
                    setDocumentUrl(null);
                    setDocumentFileName(null);
                  }}
                  className="text-slate-500 dark:text-zinc-400 hover:text-red-600 p-1 rounded hover:bg-red-50 dark:hover:bg-red-500/15 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
        <div className="flex flex-wrap items-center gap-2">
          {employee && employee.status === 'active' && onDeactivate && (
            <Button
              variant="outline"
              size="sm"
              icon={<UserX size={15} className="text-slate-600 dark:text-zinc-300" />}
              disabled={isSaving || isStatusChanging}
              isLoading={isStatusChanging}
              loadingText="Deactivating…"
              onClick={async () => {
                setIsStatusChanging(true);
                setError(null);
                try {
                  await onDeactivate(employee.id);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to deactivate employee');
                } finally {
                  setIsStatusChanging(false);
                }
              }}
            >
              Deactivate
            </Button>
          )}

          {employee && employee.status === 'inactive' && onActivate && (
            <Button
              variant="emerald-outline"
              size="sm"
              icon={<UserCheck size={15} />}
              disabled={isSaving || isStatusChanging}
              isLoading={isStatusChanging}
              loadingText="Activating…"
              onClick={async () => {
                setIsStatusChanging(true);
                setError(null);
                try {
                  await onActivate(employee.id);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to activate employee');
                } finally {
                  setIsStatusChanging(false);
                }
              }}
            >
              Activate
            </Button>
          )}
          {employee && employee.status !== 'resigned' && onResign && (
            <Button
              variant="danger"
              size="sm"
              icon={<UserMinus size={15} />}
              disabled={isSaving || isStatusChanging}
              onClick={() => onResign(employee)}
            >
              Resign
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" onClick={onCancel} disabled={isSaving || isStatusChanging}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={isStatusChanging || isUploadingDoc || isNicChecking || isNicBlocked || !tradeGroup.trim() || (isExternalTrade && !businessPartnerId)}
            isLoading={isSaving}
            loadingText="Saving…"
          >
            {employee ? 'Save changes' : 'Add employee'}
          </Button>
        </div>
      </div>
    </form>
  );
}
