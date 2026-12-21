/**
 * BulkDirectRegisterPanel.tsx
 *
 * Editable multi-row grid + Excel/CSV paste importer for Bulk Direct Site Registration.
 * Features:
 * - Batch Defaults bar (Trade Group & Business Partner) with "Apply to All"
 * - Paste from Excel/Google Sheets (TSV) or CSV file upload + CSV template download
 * - Live client-side Sri Lankan NIC format + duplicate NIC + required field validation
 * - Optional per-row Identity Dossier PDF upload
 * - Atomic All-or-Nothing submission mapped to row-level server error feedback
 */

import React, { useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Copy,
  Upload,
  FileText,
  CheckCircle2,
  AlertTriangle,
  ClipboardPaste,
  Download,
  ExternalLink,
  X,
  Users,
  Sparkles,
} from 'lucide-react';
import api, { getFileUrl } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import type { BusinessPartner } from '../../business-partners/services/businessPartnerService';
import SearchableTradeGroupFilter from '../../../components/SearchableTradeGroupFilter';
import Button from '../../../components/Button';
import Select from '../../../components/Select';
import FormErrorBanner from '../../../components/FormErrorBanner';
import {
  batchDirectRegister,
  type BatchDirectRegisterRowError,
  type BatchDirectRegisterRowInput,
} from '../services/employeeService';
import {
  normalizeSkillLevelClient,
  isExternalEmployeeTypeClient,
  formatEmployeeTypeLabel,
  normalizeNicClient,
  isValidNicOrPassportClient,
} from '../../../utils/employeeTypes';

export interface TradeGroupOption {
  id: string;
  code: string;
  name: string;
  employeeType?: string;
  skillLevel?: string;
}

export interface InternalTradeRateOption {
  tradeGroupId: string;
  code: string;
  name: string;
  dailyRate: number;
}

interface BulkWorkerRow {
  rowId: string;
  fullName: string;
  callingName: string;
  callingNameTouched: boolean;
  nicNo: string;
  tradeGroupId: string;
  businessPartnerId: string;
  isOperator: boolean;
  documentUrl: string | null;
  documentFileName: string | null;
  isUploadingDoc: boolean;
}

interface BulkDirectRegisterPanelProps {
  tradeGroups: TradeGroupOption[];
  isLoadingTradeGroups: boolean;
  existingPartners: BusinessPartner[];
  onRequestNewPartner?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

let rowCounter = 1;
const nextRowId = () => `bulk-row-${Date.now()}-${rowCounter++}`;

function parseDelimitedLine(line: string, delimiter: '\t' | ','): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.trim());
  }
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isRowTouched(row: BulkWorkerRow): boolean {
  return Boolean(
    row.fullName.trim() ||
      row.callingName.trim() ||
      row.nicNo.trim() ||
      row.documentUrl
  );
}

export default function BulkDirectRegisterPanel({
  tradeGroups,
  isLoadingTradeGroups,
  existingPartners,
  onRequestNewPartner,
  onDirtyChange,
  onClose,
  onSuccess,
}: BulkDirectRegisterPanelProps) {
  const isOperatorTrade = (tg?: TradeGroupOption): boolean => {
    if (!tg) return false;
    const lower = tg.name.toLowerCase();
    return lower.includes('operator') || lower.includes('driver');
  };

  const createEmptyRow = (tgId: string, bpId: string): BulkWorkerRow => {
    const tg = tradeGroups.find((t) => t.id === tgId);
    const isExt = isExternalEmployeeTypeClient(tg?.employeeType);
    return {
      rowId: nextRowId(),
      fullName: '',
      callingName: '',
      callingNameTouched: false,
      nicNo: '',
      tradeGroupId: tgId,
      businessPartnerId: isExt ? bpId : '',
      isOperator: isOperatorTrade(tg),
      documentUrl: null,
      documentFileName: null,
      isUploadingDoc: false,
    };
  };

  const [defaultTradeGroupId, setDefaultTradeGroupId] = useState<string>('');
  const [defaultPartnerId, setDefaultPartnerId] = useState<string>('');
  const [rows, setRows] = useState<BulkWorkerRow[]>(() => [
    createEmptyRow('', ''),
    createEmptyRow('', ''),
    createEmptyRow('', ''),
  ]);

  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [showValidationErrors, setShowValidationErrors] = useState(false);
  const [serverRowErrors, setServerRowErrors] = useState<Record<string, string[]>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const defaultTg = useMemo(
    () => tradeGroups.find((t) => t.id === defaultTradeGroupId),
    [tradeGroups, defaultTradeGroupId]
  );
  const isDefaultExternal = isExternalEmployeeTypeClient(defaultTg?.employeeType);

  const clearRowServerError = (rowId: string) => {
    setServerRowErrors((prev) => {
      if (!prev[rowId]) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  };

  const updateRow = (rowId: string, updater: (row: BulkWorkerRow) => BulkWorkerRow) => {
    clearRowServerError(rowId);
    setBannerError(null);
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? updater(r) : r)));
  };

  const handleRowTradeGroupChange = (rowId: string, newTgId: string) => {
    const tg = tradeGroups.find((t) => t.id === newTgId);
    const isExt = isExternalEmployeeTypeClient(tg?.employeeType);
    updateRow(rowId, (r) => ({
      ...r,
      tradeGroupId: newTgId,
      businessPartnerId: isExt ? r.businessPartnerId || defaultPartnerId : '',
      isOperator: isOperatorTrade(tg),
    }));
  };

  const handleApplyDefaultsToAll = () => {
    if (!defaultTradeGroupId) return;
    const tg = tradeGroups.find((t) => t.id === defaultTradeGroupId);
    const isExt = isExternalEmployeeTypeClient(tg?.employeeType);
    setServerRowErrors({});
    setBannerError(null);
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        tradeGroupId: defaultTradeGroupId,
        businessPartnerId: isExt ? defaultPartnerId : '',
        isOperator: isOperatorTrade(tg),
      }))
    );
    toast.success('Batch defaults applied to all rows.', { title: 'Defaults Applied' });
  };

  const addRows = (count: number) => {
    setRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () => createEmptyRow(defaultTradeGroupId, defaultPartnerId)),
    ]);
  };

  const duplicateRow = (rowId: string) => {
    const idx = rows.findIndex((r) => r.rowId === rowId);
    if (idx === -1) return;
    const src = rows[idx];
    const copy: BulkWorkerRow = {
      ...src,
      rowId: nextRowId(),
      fullName: '',
      callingName: '',
      callingNameTouched: false,
      nicNo: '',
      documentUrl: null,
      documentFileName: null,
      isUploadingDoc: false,
    };
    setRows((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
  };

  const removeRow = (rowId: string) => {
    clearRowServerError(rowId);
    setRows((prev) => {
      if (prev.length <= 1) {
        return [createEmptyRow(defaultTradeGroupId, defaultPartnerId)];
      }
      return prev.filter((r) => r.rowId !== rowId);
    });
  };

  const handleRowFileChange = async (rowId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    updateRow(rowId, (r) => ({ ...r, isUploadingDoc: true }));
    try {
      const formData = new FormData();
      formData.append('document', file);
      const res = await api.post('/uploads/document', formData);
      const url = res.data?.fileUrl || res.data?.url;
      if (!url) throw new Error('Upload succeeded without file URL');
      updateRow(rowId, (r) => ({
        ...r,
        documentUrl: url,
        documentFileName: file.name,
        isUploadingDoc: false,
      }));
    } catch (err: any) {
      updateRow(rowId, (r) => ({ ...r, isUploadingDoc: false }));
      toast.error(err?.response?.data?.error || err?.message || 'Failed to upload worker dossier PDF');
    } finally {
      e.target.value = '';
    }
  };

  // Parse Excel (TSV) or CSV text into BulkWorkerRow[]
  const importDelimitedText = (rawText: string) => {
    const cleaned = rawText.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      setBannerError('Paste rows or upload a CSV file before importing.');
      return;
    }

    const lines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return;

    const tgMap = new Map<string, TradeGroupOption>();
    for (const tg of tradeGroups) {
      tgMap.set(tg.code.toLowerCase().trim(), tg);
      tgMap.set(tg.name.toLowerCase().trim(), tg);
    }
    const bpMap = new Map<string, BusinessPartner>();
    for (const bp of existingPartners) {
      bpMap.set(bp.code.toLowerCase().trim(), bp);
      bpMap.set(bp.name.toLowerCase().trim(), bp);
    }

    const parsedRows: BulkWorkerRow[] = [];
    let unmatchedTgCount = 0;
    let unmatchedBpCount = 0;

    lines.forEach((line, idx) => {
      const delimiter: '\t' | ',' = line.includes('\t') ? '\t' : ',';
      const cols = parseDelimitedLine(line, delimiter);
      if (cols.every((c) => !c)) return;

      // Skip header row if first line looks like column titles
      const c0 = (cols[0] || '').toLowerCase().trim();
      const c2 = (cols[2] || '').toLowerCase().trim();
      if (idx === 0 && (c0.includes('full name') || c0 === 'fullname' || c0 === 'name' || c2.includes('nic'))) {
        return;
      }

      const fullName = cols[0] || '';
      const callingName = cols[1] || (fullName ? fullName.split(/\s+/)[0] : '');
      const nicNo = normalizeNicClient(cols[2] || '');
      const tgInput = (cols[3] || '').toLowerCase().trim();
      const bpInput = (cols[4] || '').toLowerCase().trim();

      let matchedTg: TradeGroupOption | undefined;
      if (tgInput) {
        matchedTg = tgMap.get(tgInput);
        if (!matchedTg) unmatchedTgCount += 1;
      } else if (defaultTradeGroupId) {
        matchedTg = tradeGroups.find((t) => t.id === defaultTradeGroupId);
      }

      const tgId = matchedTg?.id || '';
      const isExt = isExternalEmployeeTypeClient(matchedTg?.employeeType);

      let bpId = '';
      if (isExt) {
        if (bpInput) {
          const matchedBp = bpMap.get(bpInput);
          if (matchedBp) {
            bpId = matchedBp.id;
          } else {
            unmatchedBpCount += 1;
          }
        } else {
          bpId = defaultPartnerId;
        }
      }

      parsedRows.push({
        rowId: nextRowId(),
        fullName,
        callingName,
        callingNameTouched: Boolean(cols[1]),
        nicNo,
        tradeGroupId: tgId,
        businessPartnerId: bpId,
        isOperator: isOperatorTrade(matchedTg),
        documentUrl: null,
        documentFileName: null,
        isUploadingDoc: false,
      });
    });

    if (parsedRows.length === 0) {
      setBannerError('No worker rows were detected in the pasted data.');
      return;
    }

    setRows((prev) => {
      const hasTouched = prev.some(isRowTouched);
      return hasTouched ? [...prev, ...parsedRows] : parsedRows;
    });
    setPasteText('');
    setShowPasteBox(false);
    setServerRowErrors({});

    if (unmatchedTgCount > 0 || unmatchedBpCount > 0) {
      const warnings: string[] = [];
      if (unmatchedTgCount > 0) {
        warnings.push(`${unmatchedTgCount} row${unmatchedTgCount === 1 ? '' : 's'} had an unrecognized Trade Group`);
      }
      if (unmatchedBpCount > 0) {
        warnings.push(`${unmatchedBpCount} row${unmatchedBpCount === 1 ? '' : 's'} had an unrecognized Business Partner`);
      }
      setShowValidationErrors(true);
      setBannerError(`Rows loaded, but ${warnings.join(' and ')}. Please select the correct value(s) below.`);
    } else {
      setBannerError(null);
    }

    toast.success(`Loaded ${parsedRows.length} worker row${parsedRows.length === 1 ? '' : 's'} into the grid.`, {
      title: 'Rows Imported',
    });
  };

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      importDelimitedText(text);
    } catch {
      setBannerError('Failed to read CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const downloadCsvTemplate = () => {
    const sampleTg = defaultTg?.code || 'TG001';
    const sampleBp = isDefaultExternal
      ? existingPartners.find((p) => p.id === defaultPartnerId)?.code || ''
      : '';
    const csv = [
      'Full Name,Calling Name,NIC No,Trade Group Code/Name,Business Partner Code/Name',
      `Kamal Piyasena Weerasinghe,Kamal,199120405123,${sampleTg},${sampleBp}`,
      `Nimal Bandara Perera,Nimal,882103412V,${sampleTg},${sampleBp}`,
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'direct-site-register-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Live client validation on touched rows
  const clientValidation = useMemo(() => {
    const errorMap = new Map<string, string[]>();
    const touchedRows = rows.filter(isRowTouched);
    const seenNics = new Map<string, number>();

    rows.forEach((row, idx) => {
      if (!isRowTouched(row)) return;
      const errs: string[] = [];
      if (!row.fullName.trim()) errs.push('Full Name is required.');
      if (!row.callingName.trim()) errs.push('Calling Name is required.');

      const tg = tradeGroups.find((t) => t.id === row.tradeGroupId);
      const allowPassport = tg?.employeeType === 'FOREIGN';
      const nic = normalizeNicClient(row.nicNo);
      if (!nic) {
        errs.push('NIC No is required.');
      } else if (!isValidNicOrPassportClient(nic, allowPassport)) {
        errs.push(
          allowPassport
            ? 'Invalid Passport / ID format (5-20 alphanumeric chars).'
            : 'Invalid Sri Lankan NIC (expected 9 digits + V/X or 12 digits).'
        );
      } else if (seenNics.has(nic)) {
        errs.push(`Duplicate NIC in batch (matches row #${seenNics.get(nic)! + 1}).`);
      } else {
        seenNics.set(nic, idx);
      }

      if (!tg) {
        errs.push('Trade Group is required.');
      } else if (isExternalEmployeeTypeClient(tg.employeeType) && !row.businessPartnerId) {
        errs.push('Business Partner is required for Supply trade groups.');
      }

      if (errs.length > 0) {
        errorMap.set(row.rowId, errs);
      }
    });

    return {
      touchedCount: touchedRows.length,
      errorMap,
      invalidRowCount: errorMap.size,
    };
  }, [rows, tradeGroups]);

  const anyUploading = rows.some((r) => r.isUploadingDoc);

  React.useEffect(() => {
    onDirtyChange?.(clientValidation.touchedCount > 0 && !isSubmitting);
  }, [clientValidation.touchedCount, isSubmitting, onDirtyChange]);

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowValidationErrors(true);
    setBannerError(null);
    setServerRowErrors({});

    const activeRows = rows.filter(isRowTouched);
    if (activeRows.length === 0) {
      setBannerError('Enter at least one worker row before submitting.');
      return;
    }

    if (clientValidation.invalidRowCount > 0) {
      setBannerError(
        `Please fix ${clientValidation.invalidRowCount} row${clientValidation.invalidRowCount === 1 ? '' : 's'} with validation errors before submitting (All-or-Nothing).`
      );
      return;
    }

    if (anyUploading) {
      setBannerError('Please wait for worker dossier uploads to finish.');
      return;
    }

    const payload: BatchDirectRegisterRowInput[] = activeRows.map((r) => {
      const tg = tradeGroups.find((t) => t.id === r.tradeGroupId);
      return {
        fullName: r.fullName.trim(),
        callingName: r.callingName.trim(),
        nicNo: normalizeNicClient(r.nicNo),
        tradeGroupId: r.tradeGroupId,
        tradeGroup: tg?.name || '',
        businessPartnerId: isExternalEmployeeTypeClient(tg?.employeeType)
          ? r.businessPartnerId || undefined
          : undefined,
        isOperator: r.isOperator,
        documentUrl: r.documentUrl || undefined,
      };
    });

    setIsSubmitting(true);
    try {
      const result = await batchDirectRegister(payload);
      toast.success(
        `${result.createdCount} worker${result.createdCount === 1 ? '' : 's'} registered and active for time cards. Click "Send to Head Office" when ready to email details.`,
        { title: 'Bulk Registration Complete' }
      );
      onDirtyChange?.(false);
      onSuccess();
    } catch (err: any) {
      const msg = err?.message || 'Bulk registration failed. Please check highlighted rows.';
      setBannerError(msg);
      if (Array.isArray(err?.errors)) {
        const mapped: Record<string, string[]> = {};
        (err.errors as BatchDirectRegisterRowError[]).forEach((rowErr) => {
          const targetRow = activeRows[rowErr.rowIndex];
          if (targetRow) {
            mapped[targetRow.rowId] = [...(mapped[targetRow.rowId] || []), rowErr.reason];
          }
        });
        setServerRowErrors(mapped);
      }
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleBulkSubmit} className="space-y-4 text-slate-900 dark:text-zinc-50">
      <FormErrorBanner message={bannerError} />

      {/* Batch Defaults + Toolbar */}
      <div className="p-3.5 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles size={14} className="text-blue-600 dark:text-blue-400" />
              <span>Batch Defaults (Auto-applied to new &amp; pasted rows)</span>
            </span>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
              Set a Trade Group &amp; Business Partner once for a crew arriving together, or customize individual rows below.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<ClipboardPaste size={14} />}
              onClick={() => setShowPasteBox((v) => !v)}
            >
              {showPasteBox ? 'Hide Excel / CSV Import' : 'Paste Excel / CSV'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<Download size={14} />}
              onClick={downloadCsvTemplate}
            >
              CSV Template
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
              Default Trade Group
            </label>
            <SearchableTradeGroupFilter
              aria-label="Default Trade Group"
              value={defaultTradeGroupId}
              onChange={(tgId) => {
                setDefaultTradeGroupId(tgId);
                const tg = tradeGroups.find((t) => t.id === tgId);
                if (tg && !isExternalEmployeeTypeClient(tg.employeeType)) {
                  setDefaultPartnerId('');
                }
              }}
              options={tradeGroups.map((tg) => ({
                value: tg.id,
                label: `${tg.code} — ${tg.name} (${formatEmployeeTypeLabel(tg.employeeType)} · ${
                  normalizeSkillLevelClient(tg.skillLevel) === 'UNSKILLED' ? 'Unskilled' : 'Skilled'
                })`,
              }))}
              allValue=""
              allLabel={isLoadingTradeGroups ? 'Loading Trade Groups...' : 'Select Default Trade Group...'}
              searchPlaceholder="Search trade group..."
            />
          </div>

          <div className="md:col-span-5">
            {isDefaultExternal ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Default Subcontractor / Business Partner
                  </label>
                  {onRequestNewPartner && (
                    <button
                      type="button"
                      onClick={onRequestNewPartner}
                      className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      + New BP
                    </button>
                  )}
                </div>
                <Select
                  value={defaultPartnerId}
                  onChange={(e) => setDefaultPartnerId(e.target.value)}
                >
                  <option value="">-- Choose Subcontractor --</option>
                  {existingPartners.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      {bp.code} — {bp.name}
                      {bp.isDirectRegistered && !bp.hoEmailSentAt ? ' (New · Unsent HO)' : ''}
                    </option>
                  ))}
                </Select>
              </div>
            ) : !defaultTradeGroupId ? (
              <div className="px-3 py-2.5 rounded-lg border border-dashed border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs text-slate-500 dark:text-zinc-400">
                Optional: pick a Default Trade Group to pre-fill new rows, or select per row below.
              </div>
            ) : (
              <div className="px-3 py-2.5 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs text-slate-600 dark:text-zinc-300">
                <span className="font-semibold text-slate-800 dark:text-zinc-100">
                  {defaultTg ? formatEmployeeTypeLabel(defaultTg.employeeType) : 'Internal'}
                </span>{' '}
                — No subcontractor required.
              </div>
            )}
          </div>

          <div className="md:col-span-2 flex justify-end">
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="w-full"
              disabled={!defaultTradeGroupId}
              onClick={handleApplyDefaultsToAll}
            >
              Apply to All
            </Button>
          </div>
        </div>

        {/* Collapsible Excel / CSV Paste Panel */}
        {showPasteBox && (
          <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <p className="text-xs text-slate-600 dark:text-zinc-300">
                Copy rows from Excel / Google Sheets and paste below. Column order:{' '}
                <span className="font-mono text-[11px] bg-slate-200/70 dark:bg-obsidian-800 px-1.5 py-0.5 rounded">
                  Full Name | Calling Name | NIC No | Trade Group (opt) | Partner (opt)
                </span>
              </p>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer">
                <Upload size={13} />
                <span>Upload .CSV</span>
                <input type="file" accept=".csv,text/csv" onChange={handleCsvFileUpload} className="hidden" />
              </label>
            </div>
            <textarea
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'Kamal Piyasena Weerasinghe\tKamal\t199120405123\nNimal Bandara Perera\tNimal\t882103412V'}
              className="w-full rounded-xl border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowPasteBox(false)}>
                Close
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => importDelimitedText(pasteText)}>
                Load Rows into Grid
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Grid Controls */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Button type="button" variant="outline" size="sm" icon={<Plus size={14} />} onClick={() => addRows(1)}>
            Add Row
          </Button>
          <Button type="button" variant="outline" size="sm" icon={<Plus size={14} />} onClick={() => addRows(5)}>
            +5 Rows
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setRows([createEmptyRow(defaultTradeGroupId, defaultPartnerId)]);
              setServerRowErrors({});
              setShowValidationErrors(false);
              setBannerError(null);
            }}
          >
            Clear All
          </Button>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-zinc-300 font-medium">
            <Users size={14} className="text-blue-600 dark:text-blue-400" />
            <span>
              <strong>{clientValidation.touchedCount}</strong> worker{clientValidation.touchedCount === 1 ? '' : 's'} entered
            </span>
          </span>
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            Dossier PDF is optional — can be attached before sending to Head Office
          </span>
        </div>
      </div>

      {/* Multi-Row Editable Grid */}
      <div className="border border-slate-200 dark:border-obsidian-700 rounded-xl overflow-hidden bg-white dark:bg-obsidian-900">
        <div className="overflow-x-auto max-h-[46vh]">
          <table className="w-full text-left border-collapse min-w-[980px]">
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 uppercase tracking-wider">
              <tr>
                <th className="py-2.5 px-2.5 w-10 text-center">#</th>
                <th className="py-2.5 px-2 min-w-[165px]">
                  Full Name <span className="text-red-500">*</span>
                </th>
                <th className="py-2.5 px-2 min-w-[120px]">
                  Calling Name <span className="text-red-500">*</span>
                </th>
                <th className="py-2.5 px-2 min-w-[140px]">
                  NIC No <span className="text-red-500">*</span>
                </th>
                <th className="py-2.5 px-2 min-w-[190px]">
                  Trade Group <span className="text-red-500">*</span>
                </th>
                <th className="py-2.5 px-2 min-w-[170px]">Business Partner</th>
                <th className="py-2.5 px-2 w-12 text-center" title="Equipment Operator">
                  Op.
                </th>
                <th className="py-2.5 px-2 min-w-[140px]">Dossier PDF (Opt.)</th>
                <th className="py-2.5 px-2 w-20 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-obsidian-700 text-xs">
              {rows.map((row, idx) => {
                const tg = tradeGroups.find((t) => t.id === row.tradeGroupId);
                const isExt = isExternalEmployeeTypeClient(tg?.employeeType);
                const allowPassport = tg?.employeeType === 'FOREIGN';
                const clientErrs = showValidationErrors ? clientValidation.errorMap.get(row.rowId) || [] : [];
                const srvErrs = serverRowErrors[row.rowId] || [];
                const rowErrs = [...srvErrs, ...clientErrs];
                const hasErr = rowErrs.length > 0;
                const nicTrimmed = normalizeNicClient(row.nicNo);
                const liveNicInvalid = Boolean(nicTrimmed) && !isValidNicOrPassportClient(nicTrimmed, allowPassport);

                return (
                  <React.Fragment key={row.rowId}>
                    <tr
                      className={
                        hasErr
                          ? 'bg-red-50/60 dark:bg-red-500/10'
                          : 'hover:bg-slate-50/70 dark:hover:bg-obsidian-850/60'
                      }
                    >
                      <td className="py-2 px-2 text-center font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                        {idx + 1}
                      </td>

                      {/* Full Name */}
                      <td className="py-1.5 px-1.5">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} Full Name`}
                          value={row.fullName}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateRow(row.rowId, (r) => ({
                              ...r,
                              fullName: val,
                              callingName: !r.callingNameTouched ? val.trim().split(/\s+/)[0] || '' : r.callingName,
                            }));
                          }}
                          placeholder="Full Name"
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-950 text-xs text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>

                      {/* Calling Name */}
                      <td className="py-1.5 px-1.5">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} Calling Name`}
                          value={row.callingName}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateRow(row.rowId, (r) => ({
                              ...r,
                              callingName: val,
                              callingNameTouched: Boolean(val.trim()),
                            }));
                          }}
                          placeholder="Calling Name"
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-950 text-xs text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>

                      {/* NIC */}
                      <td className="py-1.5 px-1.5">
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} NIC Number`}
                          value={row.nicNo}
                          onChange={(e) =>
                            updateRow(row.rowId, (r) => ({ ...r, nicNo: e.target.value.toUpperCase() }))
                          }
                          placeholder="199120405123 / 882103412V"
                          className={[
                            'w-full h-9 px-2.5 rounded-lg border bg-white dark:bg-obsidian-950 text-xs font-mono uppercase font-semibold focus:outline-none focus:ring-2',
                            liveNicInvalid || hasErr
                              ? 'border-red-400 dark:border-red-500/60 text-red-700 dark:text-red-300 focus:ring-red-500'
                              : 'border-slate-300 dark:border-obsidian-700 text-slate-900 dark:text-zinc-100 focus:ring-blue-600',
                          ].join(' ')}
                        />
                      </td>

                      {/* Trade Group */}
                      <td className="py-1.5 px-1.5">
                        <select
                          aria-label={`Row ${idx + 1} Trade Group`}
                          value={row.tradeGroupId}
                          onChange={(e) => handleRowTradeGroupChange(row.rowId, e.target.value)}
                          className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-950 text-xs text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                          <option value="">-- Select Trade Group --</option>
                          {tradeGroups.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.code} — {opt.name} ({formatEmployeeTypeLabel(opt.employeeType)} ·{' '}
                              {normalizeSkillLevelClient(opt.skillLevel) === 'UNSKILLED' ? 'Unskilled' : 'Skilled'})
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Business Partner */}
                      <td className="py-1.5 px-1.5">
                        {isExt ? (
                          <select
                            aria-label={`Row ${idx + 1} Business Partner`}
                            value={row.businessPartnerId}
                            onChange={(e) =>
                              updateRow(row.rowId, (r) => ({ ...r, businessPartnerId: e.target.value }))
                            }
                            className={[
                              'w-full h-9 px-2 rounded-lg border bg-white dark:bg-obsidian-950 text-xs text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600',
                              showValidationErrors && !row.businessPartnerId && isRowTouched(row)
                                ? 'border-red-400 dark:border-red-500/60'
                                : 'border-slate-300 dark:border-obsidian-700',
                            ].join(' ')}
                          >
                            <option value="">-- Select Partner --</option>
                            {existingPartners.map((bp) => (
                              <option key={bp.id} value={bp.id}>
                                {bp.code} — {bp.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="inline-flex items-center px-2.5 h-9 w-full rounded-lg bg-slate-100 dark:bg-obsidian-850 text-[11px] text-slate-500 dark:text-zinc-400 border border-slate-200 dark:border-obsidian-700">
                            Direct / Maga
                          </span>
                        )}
                      </td>

                      {/* Operator */}
                      <td className="py-1.5 px-1 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Row ${idx + 1} Equipment Operator`}
                          checked={row.isOperator}
                          onChange={(e) =>
                            updateRow(row.rowId, (r) => ({ ...r, isOperator: e.target.checked }))
                          }
                          className="w-4 h-4 rounded text-blue-700 dark:text-blue-400 border-slate-300 dark:border-obsidian-700 cursor-pointer"
                        />
                      </td>

                      {/* Dossier PDF (Optional) */}
                      <td className="py-1.5 px-1.5">
                        {row.isUploadingDoc ? (
                          <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium">
                            Uploading...
                          </span>
                        ) : row.documentUrl ? (
                          <div className="flex items-center justify-between gap-1 px-2 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300">
                            <span className="flex items-center gap-1 truncate text-[11px] font-medium">
                              <CheckCircle2 size={12} className="shrink-0" />
                              <span className="truncate max-w-[70px]">{row.documentFileName || 'PDF'}</span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={getFileUrl(row.documentUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="View PDF"
                                className="text-blue-700 dark:text-blue-400 hover:underline"
                              >
                                <ExternalLink size={11} />
                              </a>
                              <button
                                type="button"
                                aria-label={`Remove PDF for row ${idx + 1}`}
                                onClick={() =>
                                  updateRow(row.rowId, (r) => ({
                                    ...r,
                                    documentUrl: null,
                                    documentFileName: null,
                                  }))
                                }
                                className="text-slate-500 hover:text-red-600 cursor-pointer"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <label className="flex items-center justify-center gap-1.5 h-9 px-2 rounded-lg border border-dashed border-slate-300 dark:border-obsidian-700 hover:border-blue-400 hover:bg-blue-50/50 dark:hover:bg-blue-500/10 text-[11px] font-medium text-slate-600 dark:text-zinc-300 cursor-pointer transition-colors">
                            <FileText size={12} className="text-blue-600 dark:text-blue-400" />
                            <span>Attach PDF</span>
                            <input
                              type="file"
                              accept="application/pdf,image/*"
                              onChange={(e) => handleRowFileChange(row.rowId, e)}
                              className="hidden"
                            />
                          </label>
                        )}
                      </td>

                      {/* Row Actions */}
                      <td className="py-1.5 px-1.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Duplicate trade/partner settings into a new row"
                            aria-label={`Duplicate row ${idx + 1}`}
                            onClick={() => duplicateRow(row.rowId)}
                            className="p-1.5 rounded-md text-slate-500 dark:text-zinc-400 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                          >
                            <Copy size={13} />
                          </button>
                          <button
                            type="button"
                            title="Remove row"
                            aria-label={`Remove row ${idx + 1}`}
                            onClick={() => removeRow(row.rowId)}
                            className="p-1.5 rounded-md text-slate-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>

                    {hasErr && (
                      <tr className="bg-red-50/80 dark:bg-red-500/10">
                        <td colSpan={9} className="px-3 py-1.5 text-[11px] text-red-700 dark:text-red-300">
                          <div className="flex items-start gap-1.5">
                            <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                            <span>
                              <strong>Row #{idx + 1}:</strong> {rowErrs.join(' ')}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between flex-wrap gap-3 pt-3 border-t border-slate-200 dark:border-obsidian-700">
        <p className="text-[11px] text-slate-600 dark:text-zinc-400">
          <strong>All-or-Nothing Validation:</strong> All entered rows must pass NIC &amp; business rules before saving.
          Workers become <span className="font-semibold">Active</span> immediately for time cards and queued for Head Office email.
        </p>
        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            icon={<Users size={15} />}
            disabled={anyUploading || clientValidation.touchedCount === 0}
            isLoading={isSubmitting}
            loadingText="Registering Batch..."
          >
            Register {clientValidation.touchedCount || 0} Worker{clientValidation.touchedCount === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
    </form>
  );
}
