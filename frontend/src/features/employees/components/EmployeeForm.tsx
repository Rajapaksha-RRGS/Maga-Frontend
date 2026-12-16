/**
 * EmployeeForm.tsx
 *
 * Add/edit form for employees, rendered inside a SlidePanel.
 * Fields match the `employees` table in dev-system-spec.md:
 *   calling_name, full_name, business_partner, trade_group, nic_no
 */
import { useState, useEffect, type FormEvent } from 'react';
import type { Employee, EmployeeFormData } from '../services/employeeService';
import type { BusinessPartner } from '../../business-partners/services/businessPartnerService';
import * as businessPartnerService from '../../business-partners/services/businessPartnerService';
import StatusBadge from '../../../components/StatusBadge';
import Select from '../../../components/Select';
import Input from '../../../components/Input';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import { UserCheck, UserX } from 'lucide-react';
import api, { getCurrentTenantId } from '../../../config/api';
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
  onCancel: () => void;
}

export default function EmployeeForm({
  employee,
  businessPartners,
  onSave,
  onDeactivate,
  onActivate,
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
  const [status, setStatus] = useState<'active' | 'inactive' | 'pending_approval' | 'rejected'>('active');
  const [isSaving, setIsSaving] = useState(false);
  const [isStatusChanging, setIsStatusChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    }
  }, [employee, partners]);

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
      // Corporate master fields (employeeCode, fullName, nicNo, epfNo) are read-only for Site Admins
      const patch: Partial<EmployeeFormData> = {};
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

      if (Object.keys(patch).length === 0) {
        onCancel();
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
            {status === 'pending_approval' ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 px-2 py-0.5 rounded-full">
                Pending HO Approval
              </span>
            ) : (
              <StatusBadge status={status === 'active' ? 'active' : 'inactive'} />
            )}
          </div>
          <Select
            id="emp-status-select"
            size="sm"
            value={status}
            onChange={(e) => setStatus(e.target.value as any)}
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            {status === 'pending_approval' && <option value="pending_approval">Pending Approval</option>}
          </Select>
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

      <Input
        id="emp-nic"
        label="NIC No."
        type="text"
        value={nicNo}
        onChange={(e) => setNicNo(e.target.value)}
        disabled={Boolean(employee)}
        hint={employee ? 'Corporate master field — managed by Head Office' : undefined}
        placeholder="e.g. 961173612V / 200531503866"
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

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          id="emp-code"
          label="Employee Code"
          type="text"
          value={employeeCode}
          onChange={(e) => setEmployeeCode(e.target.value)}
          disabled={Boolean(employee)}
          hint={employee ? 'Managed by Head Office' : undefined}
          className="font-mono"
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

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
        <div>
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
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" onClick={onCancel} disabled={isSaving || isStatusChanging}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={isStatusChanging || !tradeGroup.trim() || (isExternalTrade && !businessPartnerId)}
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
