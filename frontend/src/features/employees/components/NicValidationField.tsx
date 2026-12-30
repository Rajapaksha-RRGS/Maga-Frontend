/**
 * NicValidationField.tsx
 *
 * Reusable Sri Lankan NIC (and optional Foreign Passport) input with:
 * - Instant format validation (old 10-char V/X or new 12-digit; passport when allowed)
 * - Counterpart NIC preview (e.g. 921530170V <-> 199215300170)
 * - Debounced Global Master lookup (MF_G_Employee across all projects & statuses, including resigned)
 * Inline display of matching employee records uses a flat, hairline-divided layout
 * (deduplicated Trade/Partner/NIC, collapsed previous resigned records when an active
 * record exists, and expandable site/transfer history) so users can read the verdict
 * in seconds without nested box clutter.
 *
 * Note: Lookup intentionally excludes daily time-entry counts per policy and reads
 * strictly from site enrollments (MF_P_Employee) and transfers (MF_G_EmployeeTransfer).
 */

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  MapPin,
  RefreshCw,
  Send,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import StatusBadge from '../../../components/StatusBadge';
import { toast } from '../../../context/ToastContext';
import {
  lookupNic,
  requestCorporateTransfer,
  type NicLookupMatch,
  type NicLookupResult,
  type NicLookupSiteHistoryItem,
} from '../services/employeeService';
import {
  formatEmployeeTypeLabel,
  getEquivalentNicLabelClient,
  isTransferableEmployeeTypeClient,
  isValidNicOrPassportClient,
  isValidSriLankanNicClient,
  normalizeNicClient,
} from '../../../utils/employeeTypes';

export interface TransferRequestedState {
  message: string;
  isAlreadyPending?: boolean;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Determine whether a Global Master NIC match is eligible for an inline
 * inter-site transfer request (INTERNAL, non-resigned, not already active/pending here).
 */
export function getNicMatchTransferEligibility(match: NicLookupMatch): {
  transferable: boolean;
  fromSiteName: string;
} {
  if (!isTransferableEmployeeTypeClient(match.employeeType)) {
    return { transferable: false, fromSiteName: '' };
  }
  if ((match.status || '').toLowerCase() === 'resigned') {
    return { transferable: false, fromSiteName: '' };
  }
  const activeOrPendingOnCurrent = match.siteHistory.some(
    (s) =>
      s.isCurrentSite &&
      ((s.status || '').toLowerCase() === 'active' ||
        (s.status || '').toLowerCase() === 'pending_approval')
  );
  if (activeOrPendingOnCurrent) {
    return { transferable: false, fromSiteName: '' };
  }

  const activeOtherSite = match.siteHistory.find(
    (s) => !s.isCurrentSite && (s.status || '').toLowerCase() === 'active'
  );
  const fromSiteName = activeOtherSite
    ? `${activeOtherSite.projectCode || 'SITE'} — ${activeOtherSite.projectName}`
    : match.currentProject
      ? `${match.currentProject.projectCode} — ${match.currentProject.projectName}`
      : 'Head Office Pool';

  return { transferable: true, fromSiteName };
}

function toStatusBadgeValue(status: string): 'active' | 'inactive' | 'resigned' {
  if (status === 'active') return 'active';
  if (status === 'resigned') return 'resigned';
  return 'inactive';
}

function formatSiteStatusPill(site: NicLookupSiteHistoryItem): { label: string; className: string } {
  const s = (site.status || '').toLowerCase();
  if (s === 'active') {
    return {
      label: site.isCurrentSite ? 'Active · This Site' : 'Active',
      className:
        'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-[rgba(34,197,94,0.12)] dark:text-[#4ADE80] dark:border-emerald-500/30',
    };
  }
  if (s === 'resigned') {
    return {
      label: site.isCurrentSite ? 'Resigned · This Site' : 'Resigned',
      className:
        'bg-red-50 text-red-700 border-red-200 dark:bg-[rgba(239,68,68,0.12)] dark:text-[#F87171] dark:border-red-500/30',
    };
  }
  if (s === 'pending_approval') {
    return {
      label: site.isCurrentSite ? 'Pending · This Site' : 'Pending',
      className:
        'bg-amber-50 text-amber-800 border-amber-200 dark:bg-[rgba(245,158,11,0.12)] dark:text-[#FBBF24] dark:border-amber-500/30',
    };
  }
  return {
    label: site.status ? site.status.replace(/_/g, ' ') : 'inactive',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-[#1F1F24] dark:text-[#A1A1AA] dark:border-[#27272A]',
  };
}

function getMeaningfulEpf(epf?: string | null): string | null {
  const clean = String(epf ?? '').trim();
  if (!clean || clean === '0' || clean === '-' || clean.toLowerCase() === 'n/a') {
    return null;
  }
  return clean;
}

function getReadableSiteLabel(site: { projectCode?: string | null; projectName?: string | null }): string {
  const name = String(site.projectName ?? '').trim();
  if (name && name.toLowerCase() !== 'unknown site') return name;
  return String(site.projectCode ?? '').trim() || 'Unknown Site';
}

// Resigned badge already states "Resigned", so avoid redundant "Resigned (Voluntary)" phrasing.
function formatCompactReason(reason?: string | null): string | null {
  const clean = String(reason ?? '').trim();
  if (!clean) return null;
  const wrapped = clean.match(/^resigned\s*\(([^)]+)\)$/i);
  return wrapped ? wrapped[1].trim() : clean;
}

function pickPrimarySite(match: NicLookupMatch): NicLookupSiteHistoryItem | null {
  const sites = match.siteHistory;
  if (sites.length === 0) return null;

  if ((match.status || '').toLowerCase() === 'resigned') {
    return [...sites].sort((a, b) => {
      const dateA = a.lastWorkingDate || a.enrolledAt || '';
      const dateB = b.lastWorkingDate || b.enrolledAt || '';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return Number(Boolean(b.isCurrentSite)) - Number(Boolean(a.isCurrentSite));
    })[0];
  }

  return (
    sites.find((s) => s.isCurrentSite && (s.status || '').toLowerCase() === 'active') ||
    sites.find((s) => (s.status || '').toLowerCase() === 'active') ||
    sites.find((s) => s.isCurrentSite) ||
    sites[0]
  );
}

function getVerdictSummary(
  result: NicLookupResult,
  allowTransferRequest: boolean
): { title: string; subtitle: string } {
  switch (result.registrationStatus) {
    case 'NEW':
      return {
        title: 'Ready to register',
        subtitle: 'No existing record found.',
      };
    case 'WARNING_REHIRE':
      return {
        title: 'Previously resigned · Can re-register',
        subtitle: 'Warning only — use a new employee code.',
      };
    case 'WARNING_OTHER_SITE':
      return {
        title: 'Existing record found',
        subtitle: 'Review details below before registering.',
      };
    case 'BLOCKED_SAME_SITE': {
      const hasPendingHere = result.matches.some((m) =>
        m.siteHistory.some(
          (s) => s.isCurrentSite && (s.status || '').toLowerCase() === 'pending_approval'
        )
      );
      const hasActiveHere = result.matches.some((m) =>
        m.siteHistory.some((s) => s.isCurrentSite && (s.status || '').toLowerCase() === 'active')
      );
      return {
        title:
          hasPendingHere && !hasActiveHere
            ? 'Pending approval on this site'
            : 'Already active on this site',
        subtitle: 'Duplicate NIC is not allowed on the same site.',
      };
    }
    case 'BLOCKED_INTERNAL':
      return {
        title: 'Active at another site',
        subtitle: allowTransferRequest
          ? 'Request a transfer below instead of registering again.'
          : 'Use Transfer instead of creating a duplicate.',
      };
    default:
      return {
        title: 'NIC Check Result',
        subtitle: result.message || '',
      };
  }
}

interface NicHistoryCardsProps {
  matches: NicLookupMatch[];
  compact?: boolean;
  /** Remove outer card border/radius when rendered inside NicValidationField's verdict shell. */
  embedded?: boolean;
  /** Enable inline 2-way handshake transfer request form on eligible active INTERNAL matches. */
  allowTransferRequest?: boolean;
  /** Optional explicit target project override sent to the transfer request API. */
  targetProjectId?: string | null;
  /** Optional parent-controlled map of employeeId -> sent transfer confirmation (survives collapse/expand). */
  requestedTransfers?: Record<string, TransferRequestedState>;
  /** Fires after a transfer request succeeds (or is already pending on the server). */
  onTransferRequested?: (match: NicLookupMatch, transfer?: any, state?: TransferRequestedState) => void;
}

/** Shared match & site-history list (also reused by BulkDirectRegisterPanel). */
export function NicHistoryCards({
  matches,
  compact = false,
  embedded = false,
  allowTransferRequest = false,
  targetProjectId,
  requestedTransfers,
  onTransferRequested,
}: NicHistoryCardsProps) {
  const [expandedDetailsById, setExpandedDetailsById] = useState<Record<string, boolean>>({});

  // Inline transfer request state (scoped to the expanded card inside this list)
  const [openTransferForId, setOpenTransferForId] = useState<string | null>(null);
  const [transferDate, setTransferDate] = useState<string>(() => getLocalTodayIso());
  const [transferRemarks, setTransferRemarks] = useState<string>('');
  const [submittingTransferId, setSubmittingTransferId] = useState<string | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [localSentTransfers, setLocalSentTransfers] = useState<Record<string, TransferRequestedState>>({});

  if (matches.length === 0) return null;

  const handleOpenTransferForm = (matchId: string) => {
    setOpenTransferForId((prev) => (prev === matchId ? null : matchId));
    setTransferDate(getLocalTodayIso());
    setTransferRemarks('');
    setTransferError(null);
  };

  const handleSubmitTransfer = async (match: NicLookupMatch, fromSiteName: string) => {
    if (!transferDate) {
      setTransferError('Please select a required start date.');
      return;
    }
    setSubmittingTransferId(match.id);
    setTransferError(null);
    try {
      const res = await requestCorporateTransfer({
        corporateEmployeeId: match.id,
        employeeCode: match.employeeCode,
        toProjectId: targetProjectId || undefined,
        startDate: transferDate,
        remarks: transferRemarks.trim() || undefined,
      });
      const sentState: TransferRequestedState = {
        message: `Transfer request sent for ${match.employeeCode}. Awaiting release approval from ${fromSiteName}.`,
      };
      setLocalSentTransfers((prev) => ({ ...prev, [match.id]: sentState }));
      setOpenTransferForId(null);
      setTransferRemarks('');
      toast.success(sentState.message, { title: 'Transfer Requested' });
      onTransferRequested?.(match, res.transfer, sentState);
    } catch (err: any) {
      const msg = err?.message || 'Failed to submit transfer request.';
      // 409 with "already pending" means a request is already open — show status instead of allowing retries.
      if (err?.status === 409 && /pending/i.test(msg)) {
        const pendingState: TransferRequestedState = {
          message: msg,
          isAlreadyPending: true,
        };
        setLocalSentTransfers((prev) => ({ ...prev, [match.id]: pendingState }));
        setOpenTransferForId(null);
        toast.info(msg);
        onTransferRequested?.(match, undefined, pendingState);
      } else {
        setTransferError(msg);
        toast.error(msg);
      }
    } finally {
      setSubmittingTransferId(null);
    }
  };

  // Prioritize active/non-resigned matches; collapse resigned history rows beneath them
  // so users immediately spot the record that matters without reading duplicate boxes.
  const activeMatches = matches.filter((m) => (m.status || '').toLowerCase() !== 'resigned');
  const resignedMatches = matches.filter((m) => (m.status || '').toLowerCase() === 'resigned');
  const hasActiveMatches = activeMatches.length > 0;
  const orderedMatches = [...activeMatches, ...resignedMatches];

  const renderMatchRow = (match: NicLookupMatch, isCollapsedPrevious: boolean) => {
    const isResigned = (match.status || '').toLowerCase() === 'resigned';
    const isExpanded = Boolean(expandedDetailsById[match.id]);
    const primarySite = pickPrimarySite(match);
    const meaningfulEpf = getMeaningfulEpf(match.epfNo);
    const reasonText = formatCompactReason(match.resignationReason);
    const hasExtraHistory =
      isCollapsedPrevious ||
      match.siteHistory.length > 1 ||
      match.transfers.length > 0 ||
      Boolean(meaningfulEpf);

    const roleMeta = [match.tradeGroupName, match.businessPartnerName]
      .filter(Boolean)
      .join(' · ');

    const eligibility = allowTransferRequest
      ? getNicMatchTransferEligibility(match)
      : { transferable: false, fromSiteName: '' };
    const sentState = requestedTransfers?.[match.id] ?? localSentTransfers[match.id];
    const isFormOpen = openTransferForId === match.id;
    const isSubmittingThis = submittingTransferId === match.id;

    const resignSummaryParts = [
      match.lastWorkingDate ? `Left ${match.lastWorkingDate}` : null,
      reasonText,
      match.resignationRemarks ? `"${match.resignationRemarks}"` : null,
    ].filter(Boolean) as string[];

    const toggleLabel = isCollapsedPrevious
      ? isExpanded
        ? 'Hide'
        : 'Details'
      : isExpanded
        ? 'Hide history'
        : match.siteHistory.length > 1
          ? `History (${match.siteHistory.length})`
          : match.transfers.length > 0
            ? `Transfers (${match.transfers.length})`
            : 'History';

    const rowPadding = compact ? 'px-3 py-2.5' : 'px-3.5 py-3';
    const rowBg = isCollapsedPrevious
      ? 'bg-slate-50/75 dark:bg-[#18181B]/65'
      : 'bg-white dark:bg-[#121215]';

    return (
      <div key={match.id} className={`${rowBg} ${rowPadding} space-y-1.5`}>
        {/* Line 1: Employee Code + Full Name + Status */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1F1F24] border border-slate-200 dark:border-[#27272A] text-slate-900 dark:text-[#FAFAFA] shrink-0">
              {match.employeeCode}
            </span>
            <span
              className={[
                'text-xs font-semibold truncate',
                isCollapsedPrevious
                  ? 'text-slate-700 dark:text-[#A1A1AA]'
                  : 'text-slate-900 dark:text-[#FAFAFA]',
              ].join(' ')}
            >
              {match.fullName}
            </span>
            {match.matchedViaVariant && (
              <span
                title={`Matched via old/new NIC format (${match.nicNo})`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 dark:bg-[rgba(59,130,246,0.12)] dark:text-[#60A5FA] dark:border-blue-500/30 text-[10px] font-mono font-medium shrink-0"
              >
                <ArrowRightLeft size={10} />
                {match.nicNo}
              </span>
            )}
          </div>
          <StatusBadge status={toStatusBadgeValue(match.status)} />
        </div>

        {/* Compact Collapsed Row (Resigned history beneath an active record) */}
        {isCollapsedPrevious ? (
          <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-600 dark:text-[#A1A1AA]">
            <span className="min-w-0 truncate">
              {resignSummaryParts.length > 0
                ? resignSummaryParts.join(' · ')
                : roleMeta || formatEmployeeTypeLabel(match.employeeType)}
            </span>
            <button
              type="button"
              aria-expanded={isExpanded}
              onClick={() =>
                setExpandedDetailsById((prev) => ({
                  ...prev,
                  [match.id]: !prev[match.id],
                }))
              }
              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-700 dark:text-[#60A5FA] hover:underline cursor-pointer shrink-0 ml-auto"
            >
              <span>{toggleLabel}</span>
              {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </div>
        ) : (
          <>
            {/* Line 2: Trade · Partner (shown once, never repeated per site unless different) */}
            {roleMeta && (
              <p className="text-[11px] text-slate-600 dark:text-[#A1A1AA] truncate">
                {roleMeta}
              </p>
            )}

            {/* Line 3: Primary Site & Key Date (or Resignation one-liner) + History toggle */}
            <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-600 dark:text-[#A1A1AA]">
              <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                {isResigned ? (
                  <>
                    {resignSummaryParts.length > 0 && (
                      <span className="text-red-700 dark:text-[#F87171] font-medium">
                        {resignSummaryParts.join(' · ')}
                      </span>
                    )}
                    {primarySite && (
                      <span
                        title={primarySite.projectCode || undefined}
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-[#A1A1AA]"
                      >
                        <MapPin size={11} className="shrink-0 text-slate-400 dark:text-[#71717A]" />
                        <span>{getReadableSiteLabel(primarySite)}</span>
                      </span>
                    )}
                  </>
                ) : primarySite ? (
                  <span
                    title={primarySite.projectCode || undefined}
                    className="inline-flex items-center gap-1.5 flex-wrap min-w-0"
                  >
                    <MapPin size={11} className="shrink-0 text-slate-400 dark:text-[#71717A]" />
                    <span className="font-medium text-slate-800 dark:text-[#FAFAFA]">
                      {getReadableSiteLabel(primarySite)}
                    </span>
                    {primarySite.enrolledAt && (
                      <span className="text-slate-500 dark:text-[#71717A] font-mono text-[10px]">
                        · Joined {primarySite.enrolledAt}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="italic text-slate-500 dark:text-[#71717A]">
                    No site assigned yet
                  </span>
                )}
              </div>

              {hasExtraHistory && (
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedDetailsById((prev) => ({
                      ...prev,
                      [match.id]: !prev[match.id],
                    }))
                  }
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-700 dark:text-[#60A5FA] hover:underline cursor-pointer shrink-0 ml-auto"
                >
                  <span>{toggleLabel}</span>
                  {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
              )}
            </div>
          </>
        )}

        {/* Expanded History (Progressive Disclosure — flat rows separated by hairlines) */}
        {isExpanded && (
          <div className="pt-2 mt-1 border-t border-slate-100 dark:border-[#27272A] space-y-2 text-[11px]">
            {(isCollapsedPrevious && roleMeta) || meaningfulEpf ? (
              <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-slate-600 dark:text-[#A1A1AA]">
                {isCollapsedPrevious && roleMeta && <span>{roleMeta}</span>}
                {meaningfulEpf && (
                  <span className="font-mono text-[10px] text-slate-500 dark:text-[#71717A]">
                    EPF {meaningfulEpf}
                  </span>
                )}
              </div>
            ) : null}

            {match.siteHistory.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#71717A]">
                  Sites ({match.siteHistory.length})
                </p>
                <div className="divide-y divide-slate-100 dark:divide-[#27272A]">
                  {match.siteHistory.map((site, idx) => {
                    const pill = formatSiteStatusPill(site);
                    const siteDiffMeta = [
                      site.tradeGroupName && site.tradeGroupName !== match.tradeGroupName
                        ? site.tradeGroupName
                        : null,
                      site.businessPartnerName &&
                      site.businessPartnerName !== match.businessPartnerName
                        ? site.businessPartnerName
                        : null,
                    ].filter(Boolean);
                    const siteReason =
                      site.status === 'resigned' && !isResigned
                        ? formatCompactReason(site.resignationReason)
                        : null;

                    return (
                      <div
                        key={`${match.id}-${site.projectId}-${idx}`}
                        className="py-1.5 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div
                            title={site.projectCode || undefined}
                            className="font-medium text-slate-800 dark:text-[#FAFAFA] truncate"
                          >
                            {getReadableSiteLabel(site)}
                          </div>
                          <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[10px] text-slate-500 dark:text-[#71717A]">
                            {site.enrolledAt && (
                              <span className="font-mono">Joined {site.enrolledAt}</span>
                            )}
                            {site.status === 'resigned' && site.lastWorkingDate && (
                              <span className="font-mono text-red-700 dark:text-[#F87171]">
                                Left {site.lastWorkingDate}
                              </span>
                            )}
                            {siteReason && (
                              <span className="text-red-700 dark:text-[#F87171]">
                                {siteReason}
                              </span>
                            )}
                            {siteDiffMeta.length > 0 && <span>{siteDiffMeta.join(' · ')}</span>}
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap shrink-0 ${pill.className}`}
                        >
                          {pill.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {match.transfers.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#71717A]">
                  Transfers ({match.transfers.length})
                </p>
                <div className="divide-y divide-slate-100 dark:divide-[#27272A]">
                  {match.transfers.map((tr) => (
                    <div
                      key={tr.id}
                      className="py-1.5 flex items-center justify-between gap-2 flex-wrap text-[10px] text-slate-600 dark:text-[#A1A1AA]"
                    >
                      <span className="font-medium text-slate-800 dark:text-[#FAFAFA]">
                        {tr.fromProjectCode || 'HO Pool'} → {tr.toProjectCode || tr.toProjectName}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-[#71717A]">
                        {tr.startDate || '—'}
                        {tr.endDate ? ` → ${tr.endDate}` : ''} · {tr.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Inline 2-Way Handshake Transfer Request Action & Form */}
        {allowTransferRequest && eligibility.transferable && (
          <div className="pt-2 mt-1 border-t border-slate-100 dark:border-[#27272A] space-y-2">
            {sentState ? (
              <div
                role="status"
                className={[
                  'flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px]',
                  sentState.isAlreadyPending
                    ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-[rgba(245,158,11,0.12)] dark:text-[#FBBF24] dark:border-amber-500/30'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-[rgba(34,197,94,0.12)] dark:text-[#4ADE80] dark:border-emerald-500/30',
                ].join(' ')}
              >
                <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold">
                    {sentState.isAlreadyPending ? 'Transfer Already Pending' : 'Transfer Request Sent'}
                  </p>
                  <p className="opacity-95 leading-snug">{sentState.message}</p>
                </div>
              </div>
            ) : !isFormOpen ? (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => handleOpenTransferForm(match.id)}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white text-[11px] font-semibold transition-colors cursor-pointer shadow-xs"
                >
                  <ArrowRightLeft size={13} />
                  <span>Request Transfer</span>
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-blue-200 dark:border-blue-500/35 bg-blue-50/60 dark:bg-[rgba(59,130,246,0.08)] p-3 space-y-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#FAFAFA] flex items-center gap-1.5">
                    <ArrowRightLeft size={13} className="text-blue-700 dark:text-[#60A5FA] shrink-0" />
                    <span>Request Inter-Site Transfer</span>
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-[#A1A1AA] mt-0.5">
                    <span className="font-mono font-semibold text-slate-800 dark:text-[#FAFAFA]">
                      {match.employeeCode}
                    </span>{' '}
                    · From <strong>{eligibility.fromSiteName}</strong> → This Site
                  </p>
                </div>

                {transferError && (
                  <div
                    role="alert"
                    className="flex items-start gap-1.5 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-[rgba(239,68,68,0.12)] px-2.5 py-1.5 text-[11px] text-red-800 dark:text-[#F87171]"
                  >
                    <AlertCircle size={13} className="shrink-0 mt-0.5" />
                    <span>{transferError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor={`tr-date-${match.id}`}
                      className="block text-[11px] font-semibold text-slate-700 dark:text-[#FAFAFA] mb-1"
                    >
                      Required From Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      id={`tr-date-${match.id}`}
                      type="date"
                      value={transferDate}
                      onChange={(e) => setTransferDate(e.target.value)}
                      disabled={isSubmittingThis}
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-[#27272A] bg-white dark:bg-[#18181B] text-xs text-slate-900 dark:text-[#FAFAFA] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`tr-remarks-${match.id}`}
                      className="block text-[11px] font-semibold text-slate-700 dark:text-[#FAFAFA] mb-1"
                    >
                      Reason / Remarks
                    </label>
                    <input
                      id={`tr-remarks-${match.id}`}
                      type="text"
                      value={transferRemarks}
                      onChange={(e) => setTransferRemarks(e.target.value)}
                      disabled={isSubmittingThis}
                      placeholder="e.g. Needed for urgent casting works"
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-[#27272A] bg-white dark:bg-[#18181B] text-xs text-slate-900 dark:text-[#FAFAFA] placeholder:text-slate-400 dark:placeholder:text-[#71717A] focus:outline-hidden focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  <span className="text-[10px] text-slate-500 dark:text-[#71717A]">
                    Notifies the releasing PM for 2-way handshake approval.
                  </span>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      disabled={isSubmittingThis}
                      onClick={() => {
                        setOpenTransferForId(null);
                        setTransferError(null);
                      }}
                      className="px-3 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#27272A] bg-white dark:bg-[#18181B] text-slate-700 dark:text-[#FAFAFA] hover:bg-slate-100 dark:hover:bg-[#1F1F24] text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSubmittingThis || !transferDate}
                      onClick={() => void handleSubmitTransfer(match, eligibility.fromSiteName)}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {isSubmittingThis ? (
                        <>
                          <Loader2 size={12} className="animate-spin" />
                          <span>Sending…</span>
                        </>
                      ) : (
                        <>
                          <Send size={12} />
                          <span>Send Transfer Request</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={[
        'divide-y divide-slate-200 dark:divide-[#27272A] overflow-hidden',
        embedded
          ? ''
          : 'rounded-xl border border-slate-200 dark:border-[#27272A] bg-white dark:bg-[#121215]',
      ].join(' ')}
    >
      {orderedMatches.map((match, idx) => {
        const isResigned = (match.status || '').toLowerCase() === 'resigned';
        const isFirstResignedAfterActive =
          hasActiveMatches && isResigned && idx === activeMatches.length;

        return (
          <div key={match.id}>
            {isFirstResignedAfterActive && (
              <div className="px-3.5 py-1.5 bg-slate-50 dark:bg-[#18181B] border-b border-slate-200/80 dark:border-[#27272A] text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#71717A]">
                Previous resigned ({resignedMatches.length})
              </div>
            )}
            {renderMatchRow(match, hasActiveMatches && isResigned)}
          </div>
        );
      })}
    </div>
  );
}

export interface NicValidationFieldProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** Used to allow passports for FOREIGN workers and enforce Internal vs External conflict rules. */
  employeeType?: string | null;
  /** Explicit project scope override (useful in Super Admin modals). */
  projectId?: string | null;
  /** Exclude current employee when editing an existing corporate record. */
  excludeEmployeeId?: string;
  /** Optional hint shown when input is empty or unverified. */
  hint?: string;
  /** Fires whenever lookup result updates (or becomes null on empty/invalid/loading). */
  onLookupResult?: (result: NicLookupResult | null) => void;
  /** Fires when debounced Global Master request starts/finishes. */
  onCheckingChange?: (checking: boolean) => void;
  /** Enable inline Request Transfer action inside matched active INTERNAL employee cards. */
  allowTransferRequest?: boolean;
  /** Fires after an inline transfer request succeeds (or hits already-pending 409). */
  onTransferRequested?: (match: NicLookupMatch, transfer?: any, state?: TransferRequestedState) => void;
  className?: string;
  debounceMs?: number;
}

export default function NicValidationField({
  id,
  label = 'National ID Card (NIC)',
  value,
  onChange,
  required = false,
  disabled = false,
  placeholder = 'e.g. 199120405123 or 882103412V',
  employeeType,
  projectId,
  excludeEmployeeId,
  hint,
  onLookupResult,
  onCheckingChange,
  allowTransferRequest = false,
  onTransferRequested,
  className = '',
  debounceMs = 350,
}: NicValidationFieldProps) {
  const autoId = useId();
  const inputId = id || autoId;
  const feedbackId = `${inputId}-nic-feedback`;

  const [lookupResult, setLookupResult] = useState<NicLookupResult | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const requestSeqRef = useRef(0);
  const onLookupResultRef = useRef(onLookupResult);
  const onCheckingChangeRef = useRef(onCheckingChange);
  onLookupResultRef.current = onLookupResult;
  onCheckingChangeRef.current = onCheckingChange;

  const allowPassport = String(employeeType ?? '').trim().toUpperCase() === 'FOREIGN';
  const normalized = normalizeNicClient(value);
  const isSriLankan = isValidSriLankanNicClient(normalized);
  const isValidFormat = Boolean(normalized) && isValidNicOrPassportClient(normalized, allowPassport);
  const equivalentNic = isSriLankan ? getEquivalentNicLabelClient(normalized) : null;

  useEffect(() => {
    // Clear state immediately when disabled, empty, or invalid format
    if (disabled || !normalized) {
      requestSeqRef.current += 1;
      setLookupResult(null);
      setLookupError(null);
      setIsChecking(false);
      onCheckingChangeRef.current?.(false);
      onLookupResultRef.current?.(null);
      return;
    }

    if (!isValidFormat) {
      requestSeqRef.current += 1;
      setLookupResult(null);
      setLookupError(null);
      setIsChecking(false);
      onCheckingChangeRef.current?.(false);
      onLookupResultRef.current?.(null);
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    setIsChecking(true);
    setLookupError(null);
    onCheckingChangeRef.current?.(true);

    const timer = window.setTimeout(async () => {
      try {
        const result = await lookupNic(
          {
            nic: normalized,
            employeeType: employeeType || undefined,
            projectId: projectId || undefined,
            excludeEmployeeId: excludeEmployeeId || undefined,
            allowPassport,
          },
          controller.signal
        );
        if (seq !== requestSeqRef.current) return;
        setLookupResult(result);
        setLookupError(null);
        onLookupResultRef.current?.(result);
      } catch (err: any) {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        setLookupResult(null);
        setLookupError(err?.message || 'Unable to verify NIC with Global Master.');
        onLookupResultRef.current?.(null);
      } finally {
        if (seq === requestSeqRef.current) {
          setIsChecking(false);
          onCheckingChangeRef.current?.(false);
        }
      }
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [normalized, isValidFormat, allowPassport, employeeType, projectId, excludeEmployeeId, disabled, debounceMs, retryTick]);

  const showInvalidFormat = Boolean(normalized) && !isValidFormat && !disabled;
  const isBlocked =
    lookupResult?.registrationStatus === 'BLOCKED_INTERNAL' ||
    lookupResult?.registrationStatus === 'BLOCKED_SAME_SITE';
  const isWarning =
    lookupResult?.registrationStatus === 'WARNING_REHIRE' ||
    lookupResult?.registrationStatus === 'WARNING_OTHER_SITE';
  const isNew = lookupResult?.registrationStatus === 'NEW';

  const inputBorderClass = showInvalidFormat || isBlocked
    ? 'border-red-400 dark:border-red-500/70 focus:ring-red-500'
    : isWarning
      ? 'border-amber-400 dark:border-amber-500/60 focus:ring-amber-500'
      : isNew
        ? 'border-emerald-400 dark:border-emerald-500/60 focus:ring-emerald-500'
        : 'border-slate-300 dark:border-[#27272A] focus:ring-blue-600';

  return (
    <div className="space-y-2">
      <div>
        <label
          htmlFor={inputId}
          className="block text-xs font-medium text-slate-700 dark:text-[#FAFAFA] mb-1.5"
        >
          {label} {required && <span className="text-red-500">*</span>}
        </label>

        <div className="relative">
          <input
            id={inputId}
            type="text"
            value={value}
            required={required}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            placeholder={allowPassport ? 'e.g. N1234567 or 199120405123' : placeholder}
            aria-invalid={showInvalidFormat || isBlocked || undefined}
            aria-describedby={feedbackId}
            className={[
              'w-full min-h-[44px] px-3 pr-10 rounded-xl border text-sm font-mono uppercase font-semibold transition-colors',
              'bg-white dark:bg-[#18181B] text-slate-900 dark:text-[#FAFAFA] placeholder:text-slate-400 dark:placeholder:text-[#71717A]',
              'focus:outline-hidden focus:ring-2',
              disabled ? 'opacity-65 cursor-not-allowed bg-slate-100 dark:bg-[#1F1F24]' : '',
              inputBorderClass,
              className,
            ].join(' ')}
          />
          <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none flex items-center">
            {isChecking && <Loader2 size={16} className="animate-spin text-blue-600 dark:text-[#60A5FA]" />}
            {!isChecking && isNew && (
              <CheckCircle2 size={16} className="text-emerald-600 dark:text-[#4ADE80]" />
            )}
            {!isChecking && isWarning && (
              <AlertTriangle size={16} className="text-amber-600 dark:text-[#FBBF24]" />
            )}
            {!isChecking && (showInvalidFormat || isBlocked) && (
              <AlertCircle size={16} className="text-red-600 dark:text-[#F87171]" />
            )}
          </div>
        </div>

        {/* Counterpart old/new NIC preview chip */}
        {!disabled && equivalentNic && (
          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap text-[11px] text-slate-600 dark:text-[#A1A1AA]">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 dark:bg-[rgba(59,130,246,0.12)] dark:text-[#93C5FD] dark:border-blue-500/30 font-mono">
              <ArrowRightLeft size={10} />
              Also checks: {equivalentNic}
            </span>
          </div>
        )}

        {!disabled && !normalized && hint && (
          <p className="mt-1 text-[11px] text-slate-500 dark:text-[#71717A]">{hint}</p>
        )}
        {disabled && hint && (
          <p className="mt-1 text-[11px] text-slate-500 dark:text-[#71717A]">{hint}</p>
        )}
      </div>

      {/* Live Feedback Region */}
      <div id={feedbackId} aria-live="polite" className="space-y-2">
        {showInvalidFormat && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-[rgba(239,68,68,0.12)] px-3 py-2 text-[11px] text-red-800 dark:text-[#F87171]"
          >
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>
              {allowPassport
                ? 'Invalid Passport / ID format. Enter 5–20 alphanumeric characters (or a valid Sri Lankan NIC).'
                : 'Invalid Sri Lankan NIC format. Enter 9 digits + V/X (e.g. 882103412V) or 12 digits (e.g. 199120405123).'}
            </span>
          </div>
        )}

        {!disabled && isChecking && isValidFormat && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-[#27272A] bg-slate-50 dark:bg-[#18181B] px-3 py-2 text-[11px] text-slate-600 dark:text-[#A1A1AA]">
            <Loader2 size={13} className="animate-spin text-blue-600 dark:text-[#60A5FA]" />
            <span>Checking Global Master across all sites (old &amp; new NIC formats)…</span>
          </div>
        )}

        {!disabled && !isChecking && lookupError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] px-3 py-2 text-[11px] text-amber-900 dark:text-[#FBBF24]"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle size={14} className="shrink-0" />
              <span className="truncate">{lookupError}</span>
            </span>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="inline-flex items-center gap-1 shrink-0 font-semibold underline cursor-pointer"
            >
              <RefreshCw size={11} />
              Retry
            </button>
          </div>
        )}

        {!disabled && !isChecking && isNew && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-[rgba(34,197,94,0.12)] px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:text-[#4ADE80]"
          >
            <UserCheck size={15} className="shrink-0" />
            <span>Ready to register — no existing record found.</span>
          </div>
        )}

        {!disabled && !isChecking && isWarning && lookupResult && (() => {
          const verdict = getVerdictSummary(lookupResult, allowTransferRequest);
          return (
            <div
              role="status"
              className="rounded-xl border border-amber-300 dark:border-amber-500/40 overflow-hidden bg-white dark:bg-[#121215]"
            >
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 bg-amber-50 dark:bg-[rgba(245,158,11,0.12)] border-b border-amber-200/80 dark:border-amber-500/30 text-amber-900 dark:text-[#FBBF24]">
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold leading-tight">{verdict.title}</p>
                  <p className="text-[11px] opacity-90 mt-0.5 leading-snug">{verdict.subtitle}</p>
                </div>
              </div>
              <NicHistoryCards
                matches={lookupResult.matches}
                embedded
                allowTransferRequest={allowTransferRequest}
                targetProjectId={projectId}
                onTransferRequested={onTransferRequested}
              />
            </div>
          );
        })()}

        {!disabled && !isChecking && isBlocked && lookupResult && (() => {
          const verdict = getVerdictSummary(lookupResult, allowTransferRequest);
          return (
            <div
              role="alert"
              className="rounded-xl border border-red-300 dark:border-red-500/40 overflow-hidden bg-white dark:bg-[#121215]"
            >
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 bg-red-50 dark:bg-[rgba(239,68,68,0.12)] border-b border-red-200/80 dark:border-red-500/30 text-red-900 dark:text-[#F87171]">
                <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold leading-tight">{verdict.title}</p>
                  <p className="text-[11px] opacity-90 mt-0.5 leading-snug">{verdict.subtitle}</p>
                </div>
              </div>
              <NicHistoryCards
                matches={lookupResult.matches}
                embedded
                allowTransferRequest={allowTransferRequest}
                targetProjectId={projectId}
                onTransferRequested={onTransferRequested}
              />
            </div>
          );
        })()}
      </div>
    </div>
  );
}
