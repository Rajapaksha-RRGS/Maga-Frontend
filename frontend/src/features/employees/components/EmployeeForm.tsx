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
import { UserCheck, UserX } from 'lucide-react';
import api from '../../../config/api';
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
  onSave: (data: EmployeeFormData) => Promise<void>;
  onDeactivate?: (id: string) => Promise<void>;
  onActivate?: (id: string) => Promise<void>;
  onCancel: () => void;
}

const INPUT_CLASS =
  'w-full px-4 py-3 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm min-h-[44px] focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-colors placeholder:text-slate-400 font-medium';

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

  const [partners, setPartners] = useState<BusinessPartner[]>(businessPartners || []);
  const [loadingPartners, setLoadingPartners] = useState(!businessPartners || businessPartners.length === 0);
  const [availableTradeGroups, setAvailableTradeGroups] = useState<
    Array<{ id: string; name: string; code: string; employeeType?: string; skillLevel?: string }>
  >([]);
  const [projectPriceModel, setProjectPriceModel] = useState<ProjectPriceModel | null>(null);

  // Fetch trade groups and project-level price model
  useEffect(() => {
    let isMounted = true;
    Promise.all([
      api.get('/corporate/trade-groups'),
      api.get('/employees/trade-rates').catch(() => ({ data: { rate: null } })),
    ])
      .then(([tgRes, rateRes]) => {
        if (!isMounted) return;
        setAvailableTradeGroups(tgRes.data?.items ?? tgRes.data ?? []);
        setProjectPriceModel(rateRes.data?.rate ?? null);
      })
      .catch((err) => console.error('Failed to load trade groups for EmployeeForm:', err));
    return () => { isMounted = false; };
  }, []);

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

  const applyProjectRate = (tgValue: string) => {
    const matched = findTradeGroupMatch(tgValue);
    if (!matched) return;
    const empType = normalizeEmployeeTypeClient(matched.employeeType);
    const skill = normalizeSkillLevelClient(matched.skillLevel);
    if (!isExternalEmployeeTypeClient(empType)) {
      setBusinessPartnerId('');
    }
    const rate = pickProjectTradeRateClient(projectPriceModel, empType, skill);
    if (rate !== null) {
      setDailyRate(String(rate));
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

    setIsSaving(true);
    try {
      await onSave({
        employeeCode: employeeCode.trim() || undefined,
        callingName: callingName.trim() || employeeCode.trim() || 'Worker',
        fullName: fullName.trim() || callingName.trim() || employeeCode.trim() || 'Worker',
        businessPartnerId: isExternalTrade ? (businessPartnerId || undefined) : undefined,
        businessPartner: selectedPartner?.name || 'Mäga Engineering (Direct)',
        tradeGroup: tradeGroup.trim(),
        nicNo: nicNo.trim(),
        dailyRate: parseFloat(dailyRate) || 0,
        ...(resetToTradeGroupRate ? { resetToTradeGroupRate: true } : {}),
        epfNo: epfNo.trim() || undefined,
        status: status,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {/* Current Status banner with toggle if in edit mode */}
      {employee && (
        <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200 bg-slate-50/80">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Employee Status:</span>
            {status === 'pending_approval' ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-full">
                Pending HO Approval
              </span>
            ) : (
              <StatusBadge status={status === 'active' ? 'active' : 'inactive'} />
            )}
          </div>
          <select
            id="emp-status-select"
            value={status}
            onChange={(e) => setStatus(e.target.value as any)}
            className="text-xs font-medium bg-white border border-slate-300 rounded px-2.5 py-1 text-slate-700 focus:ring-1 focus:ring-blue-600 focus:outline-none"
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            {status === 'pending_approval' && <option value="pending_approval">Pending Approval</option>}
          </select>
        </div>
      )}

      {/* Trade Group */}
      <div className="flex flex-col gap-1">
        <label htmlFor="emp-tg" className="text-xs font-medium text-slate-500 uppercase tracking-wide">
          Trade group *
        </label>
        <input
          id="emp-tg"
          list="emp-tg-datalist"
          type="text"
          value={tradeGroup}
          onChange={(e) => handleTradeGroupChange(e.target.value)}
          className={INPUT_CLASS}
          placeholder="e.g. Mason, Supply - Mason, Driver, Carpenter"
          required
        />
        <datalist id="emp-tg-datalist">
          {availableTradeGroups.map((tg) => (
            <option key={tg.id} value={tg.name}>
              {tg.code} — {tg.name} ({formatEmployeeTypeLabel(tg.employeeType)} · {normalizeSkillLevelClient(tg.skillLevel) === 'UNSKILLED' ? 'Unskilled' : 'Skilled'})
            </option>
          ))}
        </datalist>
        {tradeGroup.trim() && (
          <div className="flex items-center justify-between px-3 py-1.5 mt-1 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <span className="text-slate-500">Derived Classification</span>
            <span className="font-semibold text-slate-800">
              {formatEmployeeTypeLabel(derivedEmployeeType)} · {derivedSkillLevel === 'UNSKILLED' ? 'Unskilled' : 'Skilled'}
            </span>
          </div>
        )}
      </div>

      {/* Business Partner selection (only required for Supply trade groups) */}
      {isExternalTrade && (
        <div className="flex flex-col gap-1">
          <label htmlFor="emp-bp" className="text-xs font-medium text-slate-500 uppercase tracking-wide">
            Business partner / Supplier *
          </label>
          <select
            id="emp-bp"
            value={businessPartnerId}
            onChange={(e) => setBusinessPartnerId(e.target.value)}
            className={INPUT_CLASS}
            disabled={loadingPartners}
            required
          >
            <option value="">-- Select Business Partner --</option>
            {partners.map((bp) => (
              <option key={bp.id} value={bp.id}>
                {bp.name} ({bp.code}) {bp.status === 'pending_approval' ? '⚠️ [Pending HO]' : ''}
              </option>
            ))}
          </select>
          {partners.find((p) => p.id === businessPartnerId)?.status === 'pending_approval' && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-1 font-medium leading-tight">
              ⚠️ <strong>Subcontractor Pending HO:</strong> This subcontractor is awaiting Head Office approval. Daily site attendance can be recorded, but wage disbursement will be held until approved.
            </p>
          )}
        </div>
      )}

      {/* NIC No. */}
      <div className="flex flex-col gap-1">
        <label htmlFor="emp-nic" className="text-xs font-medium text-slate-500 uppercase tracking-wide">
          NIC No.
        </label>
        <input
          id="emp-nic"
          type="text"
          value={nicNo}
          onChange={(e) => setNicNo(e.target.value)}
          className={INPUT_CLASS}
          placeholder="e.g. 961173612V / 200531503866"
        />
      </div>

      {/* Daily Rate */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="emp-rate" className="text-xs font-medium text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
            <span>{usesPriceModel ? 'Daily Rate (LKR — From Project Price Model)' : 'Daily Rate (LKR — Direct / Internal)'}</span>
            {!usesPriceModel && employee?.hasSpecialRate && !resetToTradeGroupRate && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 normal-case">
                Special Rate
              </span>
            )}
          </label>
          {!usesPriceModel && employee?.hasSpecialRate && (
            <button
              type="button"
              onClick={() => setResetToTradeGroupRate((prev) => !prev)}
              className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
            >
              {resetToTradeGroupRate ? 'Cancel Reset' : 'Reset to Trade Group Rate'}
            </button>
          )}
        </div>
        <input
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
          className={usesPriceModel || resetToTradeGroupRate ? `${INPUT_CLASS} bg-slate-50 text-slate-600 cursor-not-allowed` : INPUT_CLASS}
          placeholder="0.00"
        />
        {resetToTradeGroupRate && (
          <p className="text-[11px] text-blue-600">
            Saving will clear the Special Rate flag and apply the project&apos;s Internal Trade Group rate.
          </p>
        )}
      </div>

      {/* Employee Code */}
      <div className="flex flex-col gap-1">
        <label htmlFor="emp-code" className="text-xs font-medium text-slate-500 uppercase tracking-wide">
          Employee Code
        </label>
        <input
          id="emp-code"
          type="text"
          value={employeeCode}
          onChange={(e) => setEmployeeCode(e.target.value)}
          className={INPUT_CLASS}
          placeholder="e.g. HK030, HI258"
        />
      </div>

      {/* EPF No */}
      <div className="flex flex-col gap-1">
        <label htmlFor="emp-epf" className="text-xs font-medium text-slate-500 uppercase tracking-wide">
          EPF No
        </label>
        <input
          id="emp-epf"
          type="text"
          value={epfNo}
          onChange={(e) => setEpfNo(e.target.value)}
          className={INPUT_CLASS}
          placeholder="EPF No (optional)"
        />
      </div>

      {/* Optional details (Calling name / Full name) */}
      <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100">
        <div className="flex flex-col gap-1">
          <label htmlFor="emp-calling-name" className="text-xs font-medium text-slate-400 uppercase tracking-wide">
            Calling Name
          </label>
          <input
            id="emp-calling-name"
            type="text"
            value={callingName}
            onChange={(e) => setCallingName(e.target.value)}
            className={INPUT_CLASS}
            placeholder="Calling name"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="emp-full-name" className="text-xs font-medium text-slate-400 uppercase tracking-wide">
            Full Name
          </label>
          <input
            id="emp-full-name"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className={INPUT_CLASS}
            placeholder="Full name"
          />
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-2 pt-2">
        <button
          type="submit"
          disabled={isSaving || isStatusChanging || !tradeGroup.trim() || (isExternalTrade && !businessPartnerId)}
          className="w-full bg-blue-700 text-white font-medium rounded-lg min-h-[52px] px-4 transition-colors hover:bg-blue-800 active:bg-blue-900 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed shadow-2xs"
        >
          {isSaving ? 'Saving…' : employee ? 'Save changes' : 'Add employee'}
        </button>

        {employee && employee.status === 'active' && onDeactivate && (
          <button
            type="button"
            disabled={isSaving || isStatusChanging}
            onClick={async () => {
              setIsStatusChanging(true);
              try {
                await onDeactivate(employee.id);
              } finally {
                setIsStatusChanging(false);
              }
            }}
            className="w-full flex items-center justify-center gap-2 border border-slate-200 text-slate-700 hover:bg-slate-50 active:bg-slate-100 font-medium rounded-lg min-h-[48px] px-4 transition-colors focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50"
          >
            <UserX size={16} className="text-slate-500" />
            <span>{isStatusChanging ? 'Deactivating…' : 'Deactivate employee'}</span>
          </button>
        )}

        {employee && employee.status === 'inactive' && onActivate && (
          <button
            type="button"
            disabled={isSaving || isStatusChanging}
            onClick={async () => {
              setIsStatusChanging(true);
              try {
                await onActivate(employee.id);
              } finally {
                setIsStatusChanging(false);
              }
            }}
            className="w-full flex items-center justify-center gap-2 border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200 font-medium rounded-lg min-h-[48px] px-4 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
          >
            <UserCheck size={16} className="text-emerald-600" />
            <span>{isStatusChanging ? 'Activating…' : 'Activate employee'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving || isStatusChanging}
          className="w-full text-sm text-slate-500 py-2 transition-colors hover:text-slate-700 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
