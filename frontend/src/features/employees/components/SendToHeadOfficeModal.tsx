import { useEffect, useMemo, useState } from 'react';
import {
  Mail,
  Send,
  Users,
  Building2,
  Briefcase,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  X,
  Link2,
} from 'lucide-react';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import { toast } from '../../../context/ToastContext';
import {
  getPendingHoDispatch,
  sendEmployeesToHeadOffice,
  type PendingHoDispatchItem,
  type PendingHoDispatchResponse,
} from '../services/employeeService';
import {
  getPendingHoDispatch as getPendingHoDispatchBp,
  sendToHeadOffice as sendBpsToHeadOffice,
  type PendingHoDispatchBpItem,
  type PendingHoDispatchBpResponse,
} from '../../business-partners/services/businessPartnerService';

interface SendToHeadOfficeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialFocus?: 'employees' | 'partners';
}

type BucketFilter = 'all' | 'internal' | 'external' | 'partners';

export default function SendToHeadOfficeModal({
  isOpen,
  onClose,
  onSuccess,
  initialFocus = 'employees',
}: SendToHeadOfficeModalProps) {
  const [empData, setEmpData] = useState<PendingHoDispatchResponse | null>(null);
  const [bpData, setBpData] = useState<PendingHoDispatchBpResponse | null>(null);
  const [selectedEmpIds, setSelectedEmpIds] = useState<Set<string>>(new Set());
  const [selectedBpIds, setSelectedBpIds] = useState<Set<string>>(new Set());
  const [bucketFilter, setBucketFilter] = useState<BucketFilter>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setErrorMessage(null);
      setBucketFilter(initialFocus === 'partners' ? 'partners' : 'all');
      try {
        const [eRes, bRes] = await Promise.all([
          getPendingHoDispatch(),
          getPendingHoDispatchBp(),
        ]);
        if (cancelled) return;
        setEmpData(eRes);
        setBpData(bRes);
        setSelectedEmpIds(new Set(eRes.items.map((i) => i.id)));
        setSelectedBpIds(new Set(bRes.items.map((i) => i.id)));
        // Fall back to 'all' if focused bucket has 0 items
        if (initialFocus === 'partners' && bRes.total === 0 && eRes.total > 0) {
          setBucketFilter('all');
        }
      } catch (err: any) {
        if (cancelled) return;
        setErrorMessage(err?.message || 'Failed to load pending Head Office dispatch records.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialFocus]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSending) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSending, onClose]);

  const selectedInternal = useMemo(
    () => (empData?.internal ?? []).filter((i) => selectedEmpIds.has(i.id)),
    [empData, selectedEmpIds]
  );
  const selectedExternal = useMemo(
    () => (empData?.external ?? []).filter((i) => selectedEmpIds.has(i.id)),
    [empData, selectedEmpIds]
  );
  const selectedPartners = useMemo(
    () => (bpData?.items ?? []).filter((i) => selectedBpIds.has(i.id)),
    [bpData, selectedBpIds]
  );

  const totalPending = (empData?.total ?? 0) + (bpData?.total ?? 0);
  const totalSelected = selectedEmpIds.size + selectedBpIds.size;

  const emailBatchCount =
    (selectedInternal.length > 0 ? 1 : 0) +
    (selectedExternal.length > 0 ? 1 : 0) +
    (selectedPartners.length > 0 ? 1 : 0);

  const toggleEmpId = (id: string) => {
    setSelectedEmpIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleEmpGroup = (items: PendingHoDispatchItem[], selectAll: boolean) => {
    setSelectedEmpIds((prev) => {
      const next = new Set(prev);
      items.forEach((item) => {
        if (selectAll) next.add(item.id);
        else next.delete(item.id);
      });
      return next;
    });
  };

  const toggleBpId = (id: string) => {
    setSelectedBpIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleBpGroup = (items: PendingHoDispatchBpItem[], selectAll: boolean) => {
    setSelectedBpIds((prev) => {
      const next = new Set(prev);
      items.forEach((item) => {
        if (selectAll) next.add(item.id);
        else next.delete(item.id);
      });
      return next;
    });
  };

  const handleSend = async () => {
    if (totalSelected === 0) return;
    setIsSending(true);
    setErrorMessage(null);

    const summaryParts: string[] = [];
    const errors: string[] = [];
    let anyMock = false;

    try {
      const tasks: Array<Promise<void>> = [];

      if (selectedEmpIds.size > 0) {
        tasks.push(
          sendEmployeesToHeadOffice(Array.from(selectedEmpIds))
            .then((res) => {
              if (res.results.internal.sent) {
                summaryParts.push(`${res.results.internal.count} Internal`);
                if (res.results.internal.mock) anyMock = true;
              }
              if (res.results.external.sent) {
                summaryParts.push(`${res.results.external.count} External`);
                if (res.results.external.mock) anyMock = true;
              }
              if (res.errors?.length) errors.push(...res.errors);
            })
            .catch((err) => {
              errors.push(`Employees: ${err?.message || 'Dispatch failed'}`);
            })
        );
      }

      if (selectedBpIds.size > 0) {
        tasks.push(
          sendBpsToHeadOffice(Array.from(selectedBpIds))
            .then((res) => {
              if (res.success && res.sentCount > 0) {
                summaryParts.push(`${res.sentCount} Business Partner${res.sentCount === 1 ? '' : 's'}`);
                if (res.mock) anyMock = true;
              }
            })
            .catch((err) => {
              errors.push(`Business Partners: ${err?.message || 'Dispatch failed'}`);
            })
        );
      }

      await Promise.all(tasks);

      if (summaryParts.length > 0 && errors.length === 0) {
        toast.success(
          `Dispatched Excel report(s) to Head Office: ${summaryParts.join(' · ')}${anyMock ? ' (Dev/Mock mode)' : ''}.`,
          { title: 'Sent to Head Office' }
        );
        onSuccess();
        onClose();
      } else if (summaryParts.length > 0 && errors.length > 0) {
        toast.info(`Sent: ${summaryParts.join(' · ')}. Some failed — see details.`, {
          title: 'Partially Sent',
        });
        setErrorMessage(errors.join(' | '));
        onSuccess();
        // Refresh remaining unsent items
        const [eRes, bRes] = await Promise.all([
          getPendingHoDispatch(),
          getPendingHoDispatchBp(),
        ]);
        setEmpData(eRes);
        setBpData(bRes);
        setSelectedEmpIds(new Set(eRes.items.map((i) => i.id)));
        setSelectedBpIds(new Set(bRes.items.map((i) => i.id)));
      } else {
        const msg = errors.join(' | ') || 'Failed to dispatch Excel emails to Head Office.';
        setErrorMessage(msg);
        toast.error(msg);
      }
    } finally {
      setIsSending(false);
    }
  };

  if (!isOpen) return null;

  const missingInternalCfg =
    selectedInternal.length > 0 && empData && !empData.config.internalEmailConfigured;
  const missingExternalCfg =
    selectedExternal.length > 0 && empData && !empData.config.externalEmailConfigured;
  const missingBpCfg =
    selectedPartners.length > 0 && bpData && !bpData.config.bpEmailConfigured;
  const smtpConfigured =
    (empData?.config.smtpConfigured ?? false) || (bpData?.config.smtpConfigured ?? false);

  const renderEmpGroup = (
    title: string,
    items: PendingHoDispatchItem[],
    selectedCount: number,
    isExternal: boolean,
    configured: boolean
  ) => {
    if (items.length === 0) return null;
    const allSelected = selectedCount === items.length;
    return (
      <div className="border border-slate-200 dark:border-obsidian-700 rounded-2xl overflow-hidden bg-white dark:bg-obsidian-900">
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            {isExternal ? (
              <Users size={15} className="text-purple-600 dark:text-purple-400" />
            ) : (
              <Building2 size={15} className="text-blue-600 dark:text-blue-400" />
            )}
            <span className="text-xs font-bold text-slate-900 dark:text-zinc-50">{title}</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 tabular-nums">
              {selectedCount} / {items.length}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30">
              <FileSpreadsheet size={10} />
              <span>Excel</span>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            {!configured && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-2 py-0.5 rounded-full">
                <AlertTriangle size={10} />
                <span>.env Missing</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => toggleEmpGroup(items, !allSelected)}
              className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {allSelected ? 'Unselect All' : 'Select All'}
            </button>
          </div>
        </div>
        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-obsidian-700">
          {items.map((emp) => {
            const checked = selectedEmpIds.has(emp.id);
            return (
              <label
                key={emp.id}
                className="flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-obsidian-800/60 cursor-pointer transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleEmpId(emp.id)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-obsidian-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span className="font-mono font-semibold text-slate-800 dark:text-zinc-100 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded text-[11px] shrink-0">
                  {emp.employeeCode}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-zinc-50 truncate">
                    {emp.fullName}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                    {emp.nicNo} · {emp.tradeGroupName}
                    {isExternal && emp.businessPartnerName ? ` · ${emp.businessPartnerName}` : ''}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-600 dark:text-zinc-300 shrink-0 tabular-nums">
                  LKR {emp.dailyRate.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    );
  };

  const renderBpGroup = () => {
    const items = bpData?.items ?? [];
    if (items.length === 0) return null;
    const allSelected = selectedPartners.length === items.length;
    const configured = bpData?.config.bpEmailConfigured ?? false;

    return (
      <div className="border border-slate-200 dark:border-obsidian-700 rounded-2xl overflow-hidden bg-white dark:bg-obsidian-900">
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Briefcase size={15} className="text-amber-600 dark:text-amber-400" />
            <span className="text-xs font-bold text-slate-900 dark:text-zinc-50">
              New Business Partners / Subcontractors
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 tabular-nums">
              {selectedPartners.length} / {items.length}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30">
              <FileSpreadsheet size={10} />
              <span>Excel · {bpData?.config.bpEmailEnvKey || 'HO_BP_EMAIL'}</span>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            {!configured && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-2 py-0.5 rounded-full">
                <AlertTriangle size={10} />
                <span>.env Missing</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => toggleBpGroup(items, !allSelected)}
              className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {allSelected ? 'Unselect All' : 'Select All'}
            </button>
          </div>
        </div>
        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-obsidian-700">
          {items.map((bp) => {
            const checked = selectedBpIds.has(bp.id);
            return (
              <label
                key={bp.id}
                className="flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-obsidian-800/60 cursor-pointer transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleBpId(bp.id)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-obsidian-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span className="font-mono font-semibold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 px-1.5 py-0.5 rounded text-[11px] shrink-0">
                  {bp.code}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-zinc-50 truncate">
                    {bp.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate flex items-center gap-1.5 flex-wrap">
                    <span>{bp.brNumber ? `BR: ${bp.brNumber}` : 'No BR'}</span>
                    {bp.contactPerson && <span>· {bp.contactPerson}</span>}
                    {bp.phone && <span>· {bp.phone}</span>}
                  </div>
                </div>
                {bp.unsentLinkedWorkerCount > 0 ? (
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 shrink-0"
                    title="Send this partner together with its newly registered external workers"
                  >
                    <Link2 size={10} />
                    <span>{bp.unsentLinkedWorkerCount} unsent worker{bp.unsentLinkedWorkerCount === 1 ? '' : 's'}</span>
                  </span>
                ) : bp.siteWorkerCount > 0 ? (
                  <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 shrink-0 tabular-nums">
                    {bp.siteWorkerCount} worker{bp.siteWorkerCount === 1 ? '' : 's'}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-ho-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-obsidian-700 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden text-slate-900 dark:text-zinc-50">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between bg-slate-50/60 dark:bg-obsidian-850/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 flex items-center justify-center text-blue-700 dark:text-blue-400">
              <Mail size={19} />
            </div>
            <div>
              <h2 id="send-ho-modal-title" className="text-sm font-bold text-slate-900 dark:text-zinc-50">
                Head Office Dispatch Command Center
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Generates separate formatted Excel workbooks for Internal Labors, External Labors, and New Business Partners.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            disabled={isSending}
            onClick={onClose}
            className="text-slate-500 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 rounded-lg p-2 transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <FormErrorBanner message={errorMessage} />

          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
              <Loader2 size={24} className="animate-spin text-blue-600 dark:text-blue-400" />
              <span>Loading unsent registrations across workforce &amp; subcontractors...</span>
            </div>
          ) : totalPending === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-center">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center">
                <CheckCircle2 size={28} className="text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="text-sm font-bold text-slate-900 dark:text-zinc-50">All caught up!</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-sm">
                There are no unsent direct-registered workers or Business Partners waiting to be emailed to Head Office.
              </p>
            </div>
          ) : (
            <>
              {/* 3-Card Summary & Filter Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  {
                    key: 'internal' as BucketFilter,
                    label: 'Internal Labors',
                    count: empData?.internalCount ?? 0,
                    selected: selectedInternal.length,
                    ready: empData?.config.internalEmailConfigured ?? false,
                    icon: Building2,
                    accent: 'text-blue-600 dark:text-blue-400',
                    env: 'HO_INTERNAL_LABOR_EMAIL',
                  },
                  {
                    key: 'external' as BucketFilter,
                    label: 'External Labors',
                    count: empData?.externalCount ?? 0,
                    selected: selectedExternal.length,
                    ready: empData?.config.externalEmailConfigured ?? false,
                    icon: Users,
                    accent: 'text-purple-600 dark:text-purple-400',
                    env: 'HO_EXTERNAL_LABOR_EMAIL',
                  },
                  {
                    key: 'partners' as BucketFilter,
                    label: 'Business Partners',
                    count: bpData?.total ?? 0,
                    selected: selectedPartners.length,
                    ready: bpData?.config.bpEmailConfigured ?? false,
                    icon: Briefcase,
                    accent: 'text-amber-600 dark:text-amber-400',
                    env: bpData?.config.bpEmailEnvKey || 'HO_BP_EMAIL',
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  const active = bucketFilter === card.key;
                  return (
                    <button
                      key={card.key}
                      type="button"
                      onClick={() => setBucketFilter(active ? 'all' : card.key)}
                      className={[
                        'text-left p-3 rounded-2xl border transition-all cursor-pointer',
                        active
                          ? 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-500 dark:border-blue-400 ring-1 ring-blue-500/20'
                          : 'bg-slate-50/70 dark:bg-obsidian-850 border-slate-200 dark:border-obsidian-700 hover:border-slate-300 dark:hover:border-obsidian-600',
                      ].join(' ')}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-200">
                          <Icon size={13} className={card.accent} />
                          <span>{card.label}</span>
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full ${card.ready ? 'bg-emerald-500' : 'bg-red-500'}`}
                          title={card.ready ? `${card.env} configured` : `${card.env} missing in .env`}
                        />
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-xl font-bold text-slate-900 dark:text-zinc-50 tabular-nums">
                          {card.count}
                        </span>
                        <span className="text-[10px] font-medium text-slate-500 dark:text-zinc-400 tabular-nums">
                          {card.selected} selected
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {bucketFilter !== 'all' && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setBucketFilter('all')}
                    className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Show all 3 dispatch buckets
                  </button>
                </div>
              )}

              {!smtpConfigured && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 text-[11px] flex items-start gap-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div>
                    <strong>SMTP Not Configured:</strong> Sending will run in dev/mock mode until{' '}
                    <code className="font-mono">SMTP_USER</code> and <code className="font-mono">SMTP_PASS</code> are set in{' '}
                    <code className="font-mono">backend/.env</code>.
                  </div>
                </div>
              )}

              {(missingInternalCfg || missingExternalCfg || missingBpCfg) && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-300 text-[11px] flex items-start gap-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <div>
                    <strong>Missing .env Email Address:</strong> Configure{' '}
                    {[
                      missingInternalCfg && 'HO_INTERNAL_LABOR_EMAIL',
                      missingExternalCfg && 'HO_EXTERNAL_LABOR_EMAIL',
                      missingBpCfg && 'HO_BP_EMAIL (or HO_EXTERNAL_LABOR_EMAIL)',
                    ]
                      .filter(Boolean)
                      .join(', ')}{' '}
                    in <code className="font-mono">backend/.env</code>.
                  </div>
                </div>
              )}

              {(bucketFilter === 'all' || bucketFilter === 'partners') && renderBpGroup()}

              {(bucketFilter === 'all' || bucketFilter === 'internal') &&
                renderEmpGroup(
                  'Internal Labors',
                  empData?.internal ?? [],
                  selectedInternal.length,
                  false,
                  empData?.config.internalEmailConfigured ?? false
                )}

              {(bucketFilter === 'all' || bucketFilter === 'external') &&
                renderEmpGroup(
                  'External Labors (Supply / Foreign)',
                  empData?.external ?? [],
                  selectedExternal.length,
                  true,
                  empData?.config.externalEmailConfigured ?? false
                )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-obsidian-700 bg-slate-50/70 dark:bg-obsidian-850 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-[11px] text-slate-600 dark:text-zinc-400">
            {totalPending > 0 ? (
              <span>
                Sending <strong>{totalSelected}</strong> record{totalSelected === 1 ? '' : 's'} across{' '}
                <strong>{emailBatchCount}</strong> Excel email{emailBatchCount === 1 ? '' : 's'}
              </span>
            ) : (
              <span>No pending dispatches</span>
            )}
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="outline" onClick={onClose} disabled={isSending}>
              Close
            </Button>
            {totalPending > 0 && (
              <Button
                variant="primary"
                icon={<Send size={14} />}
                onClick={handleSend}
                disabled={totalSelected === 0 || isLoading}
                isLoading={isSending}
                loadingText="Generating Excels & Sending..."
              >
                Send {emailBatchCount > 1 ? `${emailBatchCount} Excel Emails` : 'Excel Email'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
