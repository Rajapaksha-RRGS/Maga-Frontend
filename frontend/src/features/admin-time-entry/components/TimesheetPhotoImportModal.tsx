import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  ClipboardPaste,
  Sparkles,
  X,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Trash2,
  Database,
} from 'lucide-react';
import { apiFetch, API_URL } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import { InlineCombobox, type ComboboxOption } from './InlineCombobox';
import {
  calculateLiveShift,
  isExternalPartnerName,
  type ResolvedDayTypeRule,
} from '../utils/shiftCalculator';
import type { SiteMealPolicyConfig } from '../../supervisor/utils/timeUtils';
import {
  normalizeRatingUnit,
  supervisorStorage,
  type ActivityCodeItem,
  type EquipmentActivitySplit,
  type EquipmentLogEntry,
  type LaborerEntry,
  type OperatorEntry,
  type SitePoolEquipmentItem,
} from '../../supervisor/services/supervisorStorageService';

export type ScanTabType = 'labor' | 'operators' | 'equipment';

export interface SiteCatalogItem {
  id: string;
  code: string;
  label: string;
  sublabel?: string;
  fullName?: string;
  tradeGroup?: string;
  businessPartner?: string;
  nicNo?: string;
  vehicleNo?: string;
  type?: string;
  condition?: 'DRY' | 'WET';
  primaryUnit?: string;
}

export type MatchTier = 'exact' | 'suggested' | 'unmatched';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface ParsedPhotoRow {
  identifier?: string;
  name?: string;
  inTime?: string;
  outTime?: string;
  isAbsent?: boolean;
  activityCode?: string;
  quantity?: number;
  startMeter?: number;
  endMeter?: number;
  remarks?: string;
  confidence?: ConfidenceLevel;
  issueNote?: string;
  matchedId?: string;
  matchTier?: MatchTier;
  matchReason?: string;
}

interface ReviewRow extends ParsedPhotoRow {
  rowKey: string;
  targetId: string;
  include: boolean;
}

const TIME_24H_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function getRowWarnings(row: ReviewRow, tab: ScanTabType): string[] {
  const warnings: string[] = [];
  if (row.matchTier === 'suggested') {
    warnings.push(row.matchReason || 'Suggested match — please verify');
  }
  if (row.confidence === 'low') {
    warnings.push(row.issueNote ? `Low clarity: ${row.issueNote}` : 'Low photo clarity — verify values');
  } else if (row.issueNote) {
    warnings.push(row.issueNote);
  }

  if (tab !== 'equipment' && !row.isAbsent) {
    if (row.inTime && !TIME_24H_RE.test(row.inTime)) {
      warnings.push(`Invalid In time "${row.inTime}" (use HH:mm)`);
    }
    if (row.outTime && !TIME_24H_RE.test(row.outTime)) {
      warnings.push(`Invalid Out time "${row.outTime}" (use HH:mm)`);
    }
    if (
      row.inTime &&
      row.outTime &&
      TIME_24H_RE.test(row.inTime) &&
      TIME_24H_RE.test(row.outTime)
    ) {
      const [ih, im] = row.inTime.split(':').map(Number);
      const [oh, om] = row.outTime.split(':').map(Number);
      const inMins = ih * 60 + im;
      let outMins = oh * 60 + om;
      if (outMins <= inMins) outMins += 24 * 60;
      const diffHours = (outMins - inMins) / 60;
      if (diffHours === 24 || diffHours > 16) {
        warnings.push(`Unusual shift (${diffHours.toFixed(1)}h) — check In/Out`);
      }
    }
  }
  return warnings;
}

interface TimesheetPhotoImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: ScanTabType;
  projectId?: string;
  laborers: LaborerEntry[];
  operators: OperatorEntry[];
  equipment: EquipmentLogEntry[];
  sitePoolEquipment?: SitePoolEquipmentItem[];
  activityOptions: ActivityCodeItem[];
  dayRule: ResolvedDayTypeRule;
  mealPolicy?: SiteMealPolicyConfig;
  onApplyLabor: (updated: LaborerEntry[] | ((prev: LaborerEntry[]) => LaborerEntry[])) => void;
  onApplyOperator: (updated: OperatorEntry[] | ((prev: OperatorEntry[]) => OperatorEntry[])) => void;
  onApplyEquipment: (updated: EquipmentLogEntry[] | ((prev: EquipmentLogEntry[]) => EquipmentLogEntry[])) => void;
  onAddLaborersFromPool?: (items: LaborerEntry[]) => Promise<void> | void;
  onAddOperatorsFromPool?: (items: OperatorEntry[]) => Promise<void> | void;
  onAddEquipmentFromPool?: (item: EquipmentLogEntry) => Promise<void> | void;
}

const norm = (val?: string | null) => (val || '').trim().toLowerCase();
const round5 = (n: number): number => (Number.isFinite(n) ? Math.round(n * 100000) / 100000 : 0);

export const TimesheetPhotoImportModal: React.FC<TimesheetPhotoImportModalProps> = ({
  isOpen,
  onClose,
  activeTab,
  projectId,
  laborers,
  operators,
  equipment,
  sitePoolEquipment = [],
  activityOptions,
  dayRule,
  mealPolicy,
  onApplyLabor,
  onApplyOperator,
  onApplyEquipment,
  onAddLaborersFromPool,
  onAddOperatorsFromPool,
  onAddEquipmentFromPool,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [reviewRows, setReviewRows] = useState<ReviewRow[] | null>(null);
  const [siteCatalog, setSiteCatalog] = useState<SiteCatalogItem[]>([]);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [rowFilter, setRowFilter] = useState<'all' | 'warnings' | 'skipped' | 'ready'>('all');

  const clearImage = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setImageFile(null);
    setPreviewUrl(null);
    setReviewRows(null);
    setSiteCatalog([]);
    setIsScanning(false);
    setIsApplying(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSelectFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Please select a valid image file (JPG, PNG, WebP).');
      return;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextUrl;
    setImageFile(file);
    setPreviewUrl(nextUrl);
    setReviewRows(null);
  };

  // Reset state when modal closes or active tab changes
  useEffect(() => {
    if (!isOpen) {
      clearImage();
      setOverwriteExisting(false);
    }
  }, [isOpen]);

  useEffect(() => {
    setReviewRows(null);
    setSiteCatalog([]);
  }, [activeTab]);

  // Listen for Ctrl+V image paste & Escape key while modal is open
  useEffect(() => {
    if (!isOpen) return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            handleSelectFile(file);
            toast.info('Image pasted from clipboard.');
          }
          break;
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isScanning && !isApplying) {
        onClose();
      }
    };

    window.addEventListener('paste', handlePaste);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isScanning, isApplying, onClose]);

  const inGridIds = useMemo(() => {
    if (activeTab === 'labor') return new Set(laborers.map((l) => l.id));
    if (activeTab === 'operators') return new Set(operators.map((o) => o.id));
    return new Set(equipment.map((e) => e.id));
  }, [activeTab, laborers, operators, equipment]);

  const siteCatalogMap = useMemo(() => {
    const map = new Map<string, SiteCatalogItem>();
    siteCatalog.forEach((item) => map.set(item.id, item));
    return map;
  }, [siteCatalog]);

  const targetOptions = useMemo<ComboboxOption[]>(() => {
    const map = new Map<string, ComboboxOption>();

    if (activeTab === 'labor') {
      laborers.forEach((l) =>
        map.set(l.id, {
          value: l.id,
          code: l.employeeCode || '—',
          label: l.callingName || l.fullName || 'Worker',
          sublabel: l.tradeGroup,
          badge: 'In Grid',
          tone: 'emerald',
        })
      );
    } else if (activeTab === 'operators') {
      operators.forEach((o) =>
        map.set(o.id, {
          value: o.id,
          code: o.employeeNumber || '—',
          label: o.callingName || 'Operator',
          sublabel: o.designation,
          badge: 'In Grid',
          tone: 'emerald',
        })
      );
    } else {
      equipment.forEach((e) =>
        map.set(e.id, {
          value: e.id,
          code: e.code || e.vehicleNo || '—',
          label: e.name,
          sublabel: e.vehicleNo && e.vehicleNo !== e.code ? `Vehicle: ${e.vehicleNo}` : e.type,
          badge: 'In Grid',
          tone: 'emerald',
        })
      );
    }

    // Merge remaining active Site DB items so even unassigned site resources can be matched & auto-added
    siteCatalog.forEach((c) => {
      if (!map.has(c.id)) {
        map.set(c.id, {
          value: c.id,
          code: c.code || '—',
          label: c.label,
          sublabel: c.sublabel,
          badge: '+ Site DB',
          tone: 'blue',
        });
      }
    });

    return Array.from(map.values());
  }, [activeTab, laborers, operators, equipment, siteCatalog]);

  const activityComboOptions = useMemo<ComboboxOption[]>(
    () =>
      activityOptions.map((a) => ({
        value: a.code,
        code: a.code,
        label: a.name || a.code,
      })),
    [activityOptions]
  );

  const findFallbackGridId = (row: ParsedPhotoRow): string => {
    const idKey = norm(row.identifier);
    const nameKey = norm(row.name);

    if (activeTab === 'labor') {
      const found = laborers.find(
        (l) =>
          (idKey && norm(l.employeeCode) === idKey) ||
          (nameKey && (norm(l.callingName) === nameKey || norm(l.fullName) === nameKey))
      );
      return found?.id || '';
    }
    if (activeTab === 'operators') {
      const found = operators.find(
        (o) =>
          (idKey && norm(o.employeeNumber) === idKey) ||
          (nameKey && norm(o.callingName) === nameKey)
      );
      return found?.id || '';
    }
    const found = equipment.find(
      (e) =>
        (idKey && (norm(e.code) === idKey || norm(e.vehicleNo) === idKey || norm(e.magaNo) === idKey)) ||
        (nameKey && norm(e.name) === nameKey)
    );
    return found?.id || '';
  };

  const resolveActivityCode = (rawCode?: string): string => {
    const key = norm(rawCode);
    if (!key) return '';
    const exact = activityOptions.find((a) => norm(a.code) === key);
    return exact ? exact.code : (rawCode || '').trim();
  };

  const handleScanPhoto = async () => {
    if (!imageFile) {
      toast.error('Please upload or paste a photo first.');
      return;
    }

    setIsScanning(true);
    try {
      // Only image + tabType (+ projectId) needed — backend loads tab-scoped DB context directly!
      const formData = new FormData();
      formData.append('image', imageFile);
      formData.append('tabType', activeTab);
      if (projectId) {
        formData.append('projectId', projectId);
      }

      const res = await apiFetch(`${API_URL}/time-entries/parse-photo`, {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to read photo with AI.');
      }

      const catalog: SiteCatalogItem[] = Array.isArray(data?.siteCatalog) ? data.siteCatalog : [];
      setSiteCatalog(catalog);

      const rawRows: ParsedPhotoRow[] = Array.isArray(data?.rows) ? data.rows : [];
      const mapped: ReviewRow[] = rawRows.map((r, i) => {
        const fallbackId = !r.matchedId ? findFallbackGridId(r) : '';
        const targetId = r.matchedId || fallbackId;
        const effectiveTier: MatchTier = r.matchTier || (targetId ? 'exact' : 'unmatched');
        return {
          ...r,
          matchTier: effectiveTier,
          activityCode: resolveActivityCode(r.activityCode),
          rowKey: `scan-${Date.now()}-${i}`,
          targetId,
          // Strictly auto-check ONLY exact matches; suggested/unmatched stay unchecked until verified
          include: effectiveTier === 'exact' && Boolean(targetId),
        };
      });

      setReviewRows(mapped);
      setRowFilter('all');

      if (mapped.length === 0) {
        toast.warning('No readable rows were detected in this image.');
      } else {
        const exactCount = mapped.filter((m) => m.include && m.targetId).length;
        const skippedOrVerify = mapped.length - exactCount;
        if (skippedOrVerify > 0) {
          toast.warning(
            `Detected ${mapped.length} row(s): ${exactCount} exact, ${skippedOrVerify} need verification or skipped.`
          );
        } else {
          toast.success(`Detected ${mapped.length} row(s) — all exact matched!`);
        }
      }
    } catch (err: any) {
      toast.error(err?.message || 'Error scanning photo.');
    } finally {
      setIsScanning(false);
    }
  };

  const updateReviewRow = (rowKey: string, patch: Partial<ReviewRow>) => {
    setReviewRows((prev) =>
      prev ? prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)) : prev
    );
  };

  const summary = useMemo(() => {
    if (!reviewRows) {
      return { total: 0, ready: 0, fromDb: 0, warnings: 0, skipped: 0, suggested: 0, unmatched: 0 };
    }
    const total = reviewRows.length;
    const ready = reviewRows.filter((r) => r.include && Boolean(r.targetId)).length;
    const fromDb = reviewRows.filter(
      (r) => r.include && Boolean(r.targetId) && !inGridIds.has(r.targetId)
    ).length;
    const warnings = reviewRows.filter((r) => getRowWarnings(r, activeTab).length > 0).length;
    const skipped = reviewRows.filter((r) => !r.include || !r.targetId).length;
    const suggested = reviewRows.filter((r) => r.matchTier === 'suggested' && !r.include).length;
    const unmatched = reviewRows.filter((r) => !r.targetId).length;
    return { total, ready, fromDb, warnings, skipped, suggested, unmatched };
  }, [reviewRows, inGridIds, activeTab]);

  const buildLaborerFromCatalog = (id: string): LaborerEntry | null => {
    const c = siteCatalogMap.get(id);
    if (!c) return null;
    return {
      id: c.id,
      employeeCode: c.code || '',
      callingName: c.label || c.fullName || 'Worker',
      fullName: c.fullName || c.label || '',
      tradeGroup: c.tradeGroup || 'General labour',
      businessPartner: c.businessPartner || 'Direct',
      nic: c.nicNo || '',
      inTime: '',
      outTime: '',
      shiftHours: 0,
      otHours: 0,
      activities: [],
      status: 'pending',
    };
  };

  const buildOperatorFromCatalog = (id: string): OperatorEntry | null => {
    const c = siteCatalogMap.get(id);
    if (!c) return null;
    return {
      id: c.id,
      callingName: c.label || c.fullName || 'Operator',
      employeeNumber: c.code || '',
      licenseNo: c.nicNo || '',
      designation: c.tradeGroup || 'Machine Operator',
      inTime: '',
      outTime: '',
      shiftHours: 0,
      otHours: 0,
      assignedEquipmentId: '',
      equipmentSplits: [],
      status: 'pending',
    };
  };

  const buildEquipmentFromCatalog = (id: string): EquipmentLogEntry | null => {
    const poolItem = sitePoolEquipment.find((p) => p.id === id);
    if (poolItem) {
      return supervisorStorage.createEquipmentLogEntryFromPool(poolItem);
    }
    const c = siteCatalogMap.get(id);
    if (!c) return null;
    const unit = normalizeRatingUnit(c.primaryUnit || 'Hrs');
    return {
      id: c.id,
      code: c.code || c.vehicleNo || '',
      vehicleNo: c.vehicleNo || c.code || '',
      magaNo: c.code || '',
      name: c.label,
      type: c.type || 'Equipment',
      condition: c.condition || 'DRY',
      primaryUnit: unit,
      availableUnits: [unit],
      activeUnit: unit,
      startMeter: 0,
      endMeter: 0,
      netHours: 0,
      workingHours: 0,
      idleHours: 0,
      breakdownHours: 0,
      fuelIssuedLiters: 0,
      activitySplits: [],
      status: 'pending',
    };
  };

  const applyRowToLaborer = (curr: LaborerEntry, row: ReviewRow, forceOverwrite: boolean): LaborerEntry => {
    const isAbsent = Boolean(row.isAbsent);
    const inTime = isAbsent
      ? ''
      : forceOverwrite || !curr.inTime
      ? row.inTime ?? curr.inTime
      : curr.inTime;
    const outTime = isAbsent
      ? ''
      : forceOverwrite || !curr.outTime
      ? row.outTime ?? curr.outTime
      : curr.outTime;

    const isExt = isExternalPartnerName(curr.businessPartner);
    const calc = isAbsent
      ? { shiftHours: 0, otHours: 0, breakHours: 0, isLunchDeducted: false, isDinnerDeducted: false }
      : calculateLiveShift(inTime, outTime, dayRule, mealPolicy, curr.additionalHours || 0, isExt);

    const nextActivities = isAbsent
      ? []
      : row.activityCode && (forceOverwrite || curr.activities.length === 0)
      ? [
          {
            id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            activityCode: row.activityCode,
            hours: calc.shiftHours,
          },
        ]
      : curr.activities;

    return {
      ...curr,
      isAbsent,
      inTime,
      outTime,
      shiftHours: calc.shiftHours,
      otHours: calc.otHours,
      breakHours: calc.breakHours,
      isLunchDeducted: calc.isLunchDeducted,
      isDinnerDeducted: calc.isDinnerDeducted,
      activities: nextActivities,
      status: isAbsent ? 'draft' : inTime && outTime ? 'done' : 'draft',
    };
  };

  const applyRowToOperator = (curr: OperatorEntry, row: ReviewRow, forceOverwrite: boolean): OperatorEntry => {
    const inTime = forceOverwrite || !curr.inTime ? row.inTime ?? curr.inTime : curr.inTime;
    const outTime = forceOverwrite || !curr.outTime ? row.outTime ?? curr.outTime : curr.outTime;
    const calc = calculateLiveShift(inTime, outTime, dayRule, mealPolicy, curr.additionalHours || 0, false);

    let splits = curr.equipmentSplits || [];
    if (splits.length === 1 && calc.shiftHours > 0) {
      splits = [{ ...splits[0], hours: calc.shiftHours }];
    }

    return {
      ...curr,
      inTime,
      outTime,
      shiftHours: calc.shiftHours,
      otHours: calc.otHours,
      breakHours: calc.breakHours,
      isLunchDeducted: calc.isLunchDeducted,
      isDinnerDeducted: calc.isDinnerDeducted,
      equipmentSplits: splits,
      notes: row.remarks && (forceOverwrite || !curr.notes) ? row.remarks : curr.notes,
      status: inTime && outTime ? 'done' : 'draft',
    };
  };

  const applyRowToEquipment = (curr: EquipmentLogEntry, row: ReviewRow, forceOverwrite: boolean): EquipmentLogEntry => {
    const unit = normalizeRatingUnit(curr.primaryUnit || curr.activeUnit);

    const nextStart =
      row.startMeter !== undefined && (forceOverwrite || !curr.startMeter)
        ? row.startMeter
        : curr.startMeter;
    const nextEnd =
      row.endMeter !== undefined && (forceOverwrite || !curr.endMeter)
        ? row.endMeter
        : curr.endMeter;

    const derivedQty =
      row.quantity !== undefined
        ? round5(row.quantity)
        : nextEnd > 0 && nextEnd >= nextStart && (unit === 'Hrs' || unit === 'km')
        ? round5(nextEnd - nextStart)
        : 0;

    let daysValue = curr.daysValue;
    let hoursValue = curr.hoursValue;
    let extraHoursValue = curr.extraHoursValue;
    let areaValue = curr.areaValue;
    let totalMileage = curr.totalMileage;
    let netHours = curr.netHours;
    let workingHours = curr.workingHours;
    let startMileage = curr.startMileage;
    let endMileage = curr.endMileage;

    if (derivedQty > 0) {
      if ((unit === 'Days' || unit === 'mth') && (forceOverwrite || !(curr.daysValue || 0))) {
        daysValue = derivedQty;
        if (unit === 'mth') netHours = derivedQty;
      } else if (unit === 'Hrs' && (forceOverwrite || !(curr.hoursValue || 0))) {
        hoursValue = derivedQty;
        workingHours = derivedQty;
        netHours = derivedQty;
      } else if (unit === 'EX.hrs' && (forceOverwrite || !(curr.extraHoursValue || 0))) {
        extraHoursValue = derivedQty;
      } else if (unit === 'm2' && (forceOverwrite || !(curr.areaValue || 0))) {
        areaValue = derivedQty;
      } else if (unit === 'km' && (forceOverwrite || !(curr.totalMileage || 0))) {
        totalMileage = derivedQty;
        if (row.startMeter !== undefined) startMileage = row.startMeter;
        if (row.endMeter !== undefined) endMileage = row.endMeter;
      }
    }

    let nextSplits: EquipmentActivitySplit[] = curr.activitySplits || [];
    if (row.activityCode && (forceOverwrite || nextSplits.length === 0)) {
      nextSplits = [
        {
          id: `eq-split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          activityCode: row.activityCode,
          unit,
          utilization: derivedQty,
        },
      ];
    } else if (nextSplits.length === 1 && derivedQty > 0 && forceOverwrite) {
      nextSplits = [{ ...nextSplits[0], utilization: derivedQty }];
    }

    return {
      ...curr,
      startMeter: nextStart,
      endMeter: nextEnd,
      startMileage,
      endMileage,
      daysValue,
      hoursValue,
      extraHoursValue,
      areaValue,
      totalMileage,
      netHours,
      workingHours,
      activitySplits: nextSplits,
      remarks: row.remarks && (forceOverwrite || !curr.remarks) ? row.remarks : curr.remarks,
      status: derivedQty > 0 ? 'done' : curr.status,
    };
  };

  const handleApplyToGrid = async () => {
    if (!reviewRows) return;
    const rowsToApply = reviewRows.filter((r) => r.include && r.targetId);
    if (rowsToApply.length === 0) {
      toast.warning('Select and match at least one row to apply.');
      return;
    }

    setIsApplying(true);
    try {
      let updatedExistingCount = 0;
      let addedFromPoolCount = 0;

      if (activeTab === 'labor') {
        const existingMap = new Map<string, LaborerEntry>();
        const newFromPool: LaborerEntry[] = [];

        rowsToApply.forEach((row) => {
          const currExisting = existingMap.get(row.targetId) || laborers.find((l) => l.id === row.targetId);
          if (currExisting) {
            existingMap.set(row.targetId, applyRowToLaborer(currExisting, row, overwriteExisting));
          } else {
            const poolIdx = newFromPool.findIndex((n) => n.id === row.targetId);
            if (poolIdx !== -1) {
              // Merge additional activity split if the same worker appears on multiple photo rows
              if (row.activityCode) {
                const currPool = newFromPool[poolIdx];
                if (!currPool.activities.some((a) => a.activityCode === row.activityCode)) {
                  newFromPool[poolIdx] = {
                    ...currPool,
                    activities: [
                      ...currPool.activities,
                      {
                        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        activityCode: row.activityCode,
                        hours: currPool.shiftHours,
                      },
                    ],
                  };
                }
              }
            } else {
              const base = buildLaborerFromCatalog(row.targetId);
              if (base) {
                newFromPool.push(applyRowToLaborer(base, row, true));
              }
            }
          }
        });

        updatedExistingCount = existingMap.size;
        if (newFromPool.length > 0 && onAddLaborersFromPool) {
          await onAddLaborersFromPool(newFromPool);
          addedFromPoolCount = newFromPool.length;
        }
        if (existingMap.size > 0) {
          onApplyLabor((prev) => prev.map((l) => existingMap.get(l.id) || l));
        }
      } else if (activeTab === 'operators') {
        const existingMap = new Map<string, OperatorEntry>();
        const newFromPool: OperatorEntry[] = [];

        rowsToApply.forEach((row) => {
          const currExisting = existingMap.get(row.targetId) || operators.find((o) => o.id === row.targetId);
          if (currExisting) {
            existingMap.set(row.targetId, applyRowToOperator(currExisting, row, overwriteExisting));
          } else {
            const base = buildOperatorFromCatalog(row.targetId);
            if (base && !newFromPool.some((n) => n.id === base.id)) {
              newFromPool.push(applyRowToOperator(base, row, true));
            }
          }
        });

        updatedExistingCount = existingMap.size;
        if (newFromPool.length > 0 && onAddOperatorsFromPool) {
          await onAddOperatorsFromPool(newFromPool);
          addedFromPoolCount = newFromPool.length;
        }
        if (existingMap.size > 0) {
          onApplyOperator((prev) => prev.map((o) => existingMap.get(o.id) || o));
        }
      } else {
        const existingMap = new Map<string, EquipmentLogEntry>();
        const newFromPool: EquipmentLogEntry[] = [];

        rowsToApply.forEach((row) => {
          const currExisting = existingMap.get(row.targetId) || equipment.find((e) => e.id === row.targetId);
          if (currExisting) {
            existingMap.set(row.targetId, applyRowToEquipment(currExisting, row, overwriteExisting));
          } else {
            const poolIdx = newFromPool.findIndex((n) => n.id === row.targetId);
            if (poolIdx !== -1) {
              if (row.activityCode) {
                const currPool = newFromPool[poolIdx];
                const existingSplits = currPool.activitySplits || [];
                if (!existingSplits.some((s) => s.activityCode === row.activityCode)) {
                  const unit = normalizeRatingUnit(currPool.primaryUnit || currPool.activeUnit);
                  newFromPool[poolIdx] = {
                    ...currPool,
                    activitySplits: [
                      ...existingSplits,
                      {
                        id: `eq-split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        activityCode: row.activityCode,
                        unit,
                        utilization: Number(row.quantity) || 0,
                      },
                    ],
                  };
                }
              }
            } else {
              const base = buildEquipmentFromCatalog(row.targetId);
              if (base) {
                newFromPool.push(applyRowToEquipment(base, row, true));
              }
            }
          }
        });

        updatedExistingCount = existingMap.size;
        if (newFromPool.length > 0 && onAddEquipmentFromPool) {
          for (const entry of newFromPool) {
            await onAddEquipmentFromPool(entry);
          }
          addedFromPoolCount = newFromPool.length;
        }
        if (existingMap.size > 0) {
          onApplyEquipment((prev) => prev.map((e) => existingMap.get(e.id) || e));
        }
      }

      const parts: string[] = [];
      if (updatedExistingCount > 0) parts.push(`filled ${updatedExistingCount} existing`);
      if (addedFromPoolCount > 0) parts.push(`added & filled ${addedFromPoolCount} from Site DB`);
      toast.success(`Auto-fill complete: ${parts.join(', ') || 'done'}.`);
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white dark:bg-obsidian-900 w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between bg-slate-50/80 dark:bg-obsidian-850/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Sparkles size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-50">
                  Import Timesheet Photo
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400">
                  {activeTab}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Upload, drag &amp; drop, or press{' '}
                <kbd className="px-1.5 py-0.2 bg-slate-200 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 rounded text-[10px] font-mono">
                  Ctrl+V
                </kbd>{' '}
                — AI matches directly against this site&apos;s {activeTab} database
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isScanning || isApplying}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 dark:text-zinc-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-200/60 dark:hover:bg-obsidian-800 disabled:opacity-40 cursor-pointer"
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleSelectFile(file);
            }}
          />

          {/* Dropzone / Image Preview */}
          {!previewUrl ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all ${
                isDragging
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-500/10'
                  : 'border-slate-300 dark:border-obsidian-700 hover:border-blue-400 bg-slate-50/60 dark:bg-obsidian-850/60 hover:bg-slate-50 dark:hover:bg-obsidian-800/70'
              }`}
            >
              <div className="flex flex-col items-center gap-2.5 text-slate-500 dark:text-zinc-400">
                <div className="flex items-center gap-3 text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-100 dark:border-blue-500/25 px-4 py-2.5 rounded-xl">
                  <Upload size={19} />
                  <Camera size={19} />
                  <ClipboardPaste size={19} />
                </div>
                <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-zinc-200">
                  Click to upload / take photo, drag &amp; drop, or Ctrl+V paste
                </p>
                <p className="text-[11px] text-slate-400 dark:text-zinc-400">
                  Supports JPG, PNG, WebP (max 10 MB)
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-obsidian-700 bg-slate-50/60 dark:bg-obsidian-850/60 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-slate-600 dark:text-zinc-300 truncate">
                  <span className="font-semibold text-slate-800 dark:text-zinc-100">{imageFile?.name || 'Pasted image'}</span>
                  {imageFile && (
                    <span className="ml-2 text-[11px] text-slate-400 dark:text-zinc-400">
                      ({(imageFile.size / 1024).toFixed(0)} KB)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isScanning || isApplying}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 hover:bg-slate-100 dark:hover:bg-obsidian-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw size={12} />
                    <span>Replace</span>
                  </button>
                  <button
                    type="button"
                    disabled={isScanning || isApplying}
                    onClick={clearImage}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-500/30 bg-white dark:bg-obsidian-900 hover:bg-red-50 dark:hover:bg-red-500/15 text-[11px] font-semibold text-red-600 dark:text-red-400 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 size={12} />
                    <span>Clear</span>
                  </button>
                </div>
              </div>

              <div className="bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-2 flex items-center justify-center">
                <img
                  src={previewUrl}
                  alt="Timesheet preview"
                  className="max-h-56 rounded-lg object-contain"
                />
              </div>

              {!reviewRows && (
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={handleScanPhoto}
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-colors"
                >
                  {isScanning ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      <span>Reading photo &amp; matching site database…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={15} />
                      <span>Extract Table Data</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Extracted Review Table */}
          {reviewRows && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setRowFilter('all')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                      rowFilter === 'all'
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white dark:bg-obsidian-900 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-obsidian-700 hover:bg-slate-50 dark:hover:bg-obsidian-800/70'
                    }`}
                  >
                    All ({summary.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowFilter('ready')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                      rowFilter === 'ready'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/25'
                    }`}
                  >
                    Ready ({summary.ready})
                  </button>
                  {summary.warnings > 0 && (
                    <button
                      type="button"
                      onClick={() => setRowFilter('warnings')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                        rowFilter === 'warnings'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30 hover:bg-amber-100 dark:hover:bg-amber-500/25'
                      }`}
                    >
                      Warnings ({summary.warnings})
                    </button>
                  )}
                  {summary.skipped > 0 && (
                    <button
                      type="button"
                      onClick={() => setRowFilter('skipped')}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                        rowFilter === 'skipped'
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-500/30 hover:bg-rose-100 dark:hover:bg-rose-500/25'
                      }`}
                    >
                      Skipped ({summary.skipped})
                    </button>
                  )}
                  {summary.fromDb > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300">
                      <Database size={10} />
                      {summary.fromDb} from Site DB
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-zinc-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={overwriteExisting}
                      onChange={(e) => setOverwriteExisting(e.target.checked)}
                      className="rounded border-slate-300 dark:border-obsidian-700 text-blue-600 dark:text-blue-400"
                    />
                    Overwrite existing cells
                  </label>

                  <button
                    type="button"
                    disabled={isScanning || isApplying}
                    onClick={handleScanPhoto}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-[11px] font-bold text-blue-700 dark:text-blue-400 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw size={12} />
                    <span>Re-Scan</span>
                  </button>
                </div>
              </div>

              {(summary.warnings > 0 || summary.skipped > 0) && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 space-y-1 text-[11px] text-amber-950 dark:text-amber-200">
                  {summary.warnings > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>
                          <strong>{summary.warnings}</strong> row(s) have a warning (not an exact match, low photo clarity, or unusual time). Please verify before ticking.
                        </span>
                      </div>
                      {rowFilter !== 'warnings' && (
                        <button
                          type="button"
                          onClick={() => setRowFilter('warnings')}
                          className="shrink-0 font-bold underline text-amber-800 dark:text-amber-300 hover:text-amber-950 cursor-pointer"
                        >
                          Review Warnings
                        </button>
                      )}
                    </div>
                  )}
                  {summary.skipped > 0 && (
                    <div className="flex items-center justify-between gap-2 text-rose-900 dark:text-rose-300">
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={14} className="text-rose-600 dark:text-rose-400 shrink-0" />
                        <span>
                          <strong>{summary.skipped}</strong> row(s) will be <strong>skipped</strong> (unmatched or unchecked) unless you match &amp; tick them.
                        </span>
                      </div>
                      {rowFilter !== 'skipped' && (
                        <button
                          type="button"
                          onClick={() => setRowFilter('skipped')}
                          className="shrink-0 font-bold underline text-rose-800 dark:text-rose-300 hover:text-rose-950 cursor-pointer"
                        >
                          Show Skipped
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {reviewRows.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400 border border-dashed border-slate-200 dark:border-obsidian-700 rounded-xl bg-slate-50/50 dark:bg-obsidian-850/50">
                  No rows could be extracted from this image. Try a clearer or closer photo.
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-obsidian-700 rounded-xl overflow-hidden">
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 dark:bg-obsidian-850 text-[11px] font-semibold text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-obsidian-700 sticky top-0 z-10">
                        <tr>
                          <th className="px-2.5 py-2 w-8 text-center">Use</th>
                          <th className="px-2.5 py-2">Read from Photo</th>
                          <th className="px-2.5 py-2 min-w-[230px]">Match Site Database</th>
                          {activeTab === 'equipment' ? (
                            <>
                              <th className="px-2.5 py-2 w-24">Qty</th>
                              <th className="px-2.5 py-2 w-24">Start Mtr</th>
                              <th className="px-2.5 py-2 w-24">End Mtr</th>
                              <th className="px-2.5 py-2 min-w-[140px]">Activity</th>
                            </>
                          ) : (
                            <>
                              <th className="px-2.5 py-2 w-16 text-center">Absent</th>
                              <th className="px-2.5 py-2 w-24">In (24h)</th>
                              <th className="px-2.5 py-2 w-24">Out (24h)</th>
                              {activeTab === 'labor' && (
                                <th className="px-2.5 py-2 min-w-[140px]">Activity</th>
                              )}
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
                        {reviewRows
                          .filter((r) => {
                            if (rowFilter === 'warnings') return getRowWarnings(r, activeTab).length > 0;
                            if (rowFilter === 'skipped') return !r.include || !r.targetId;
                            if (rowFilter === 'ready') return r.include && Boolean(r.targetId);
                            return true;
                          })
                          .map((row) => {
                          const isMatched = Boolean(row.targetId);
                          const isAlreadyInGrid = isMatched && inGridIds.has(row.targetId);
                          const rowWarnings = getRowWarnings(row, activeTab);
                          const isSkipped = !row.include || !isMatched;
                          return (
                            <tr
                              key={row.rowKey}
                              className={
                                isSkipped
                                  ? 'bg-rose-50/40 dark:bg-rose-500/10'
                                  : rowWarnings.length > 0
                                  ? 'bg-amber-50/60 dark:bg-amber-500/10'
                                  : 'bg-white dark:bg-obsidian-900'
                              }
                            >
                              <td className="px-2.5 py-2 text-center">
                                <input
                                  type="checkbox"
                                  disabled={!isMatched}
                                  checked={row.include}
                                  onChange={(e) =>
                                    updateReviewRow(row.rowKey, { include: e.target.checked })
                                  }
                                  className="rounded border-slate-300 dark:border-obsidian-700 text-blue-600 dark:text-blue-400 cursor-pointer disabled:opacity-40"
                                />
                              </td>

                              <td className="px-2.5 py-2">
                                <div className="flex items-start gap-1.5">
                                  {rowWarnings.length > 0 ? (
                                    <AlertTriangle size={13} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                  ) : isAlreadyInGrid ? (
                                    <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                  ) : isMatched ? (
                                    <Database size={13} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                                  ) : (
                                    <AlertTriangle size={13} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                                  )}
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="font-mono text-[11px] font-semibold text-slate-800 dark:text-zinc-100 truncate">
                                      {row.identifier || 'No Code'}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate max-w-[160px]">
                                      {row.name || '—'}
                                    </div>
                                    {isSkipped && (
                                      <span className="inline-block px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-400">
                                        {isMatched ? 'Skipped (unchecked)' : 'Skipped (unmatched)'}
                                      </span>
                                    )}
                                    {rowWarnings.map((w, wi) => (
                                      <div
                                        key={wi}
                                        className="text-[10px] font-medium text-amber-800 dark:text-amber-300 leading-tight max-w-[190px]"
                                      >
                                        ⚠ {w}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>

                              <td className="px-2.5 py-2">
                                <InlineCombobox
                                  value={row.targetId}
                                  onChange={(val) =>
                                    updateReviewRow(row.rowKey, {
                                      targetId: val,
                                      matchTier: val ? 'exact' : 'unmatched',
                                      matchReason: undefined,
                                      include: Boolean(val),
                                    })
                                  }
                                  options={targetOptions}
                                  placeholder="Pick matching row…"
                                  compact
                                  accentTone={row.matchTier === 'suggested' || !isMatched ? 'amber' : 'blue'}
                                />
                              </td>

                              {activeTab === 'equipment' ? (
                                <>
                                  <td className="px-2.5 py-2">
                                    <input
                                      type="number"
                                      step="any"
                                      value={row.quantity ?? ''}
                                      onChange={(e) =>
                                        updateReviewRow(row.rowKey, {
                                          quantity: e.target.value === '' ? undefined : Number(e.target.value),
                                        })
                                      }
                                      placeholder="0"
                                      className="w-full px-2 py-1 text-xs font-mono border border-slate-200 dark:border-obsidian-700 rounded-md focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <input
                                      type="number"
                                      step="any"
                                      value={row.startMeter ?? ''}
                                      onChange={(e) =>
                                        updateReviewRow(row.rowKey, {
                                          startMeter: e.target.value === '' ? undefined : Number(e.target.value),
                                        })
                                      }
                                      placeholder="—"
                                      className="w-full px-2 py-1 text-xs font-mono border border-slate-200 dark:border-obsidian-700 rounded-md focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <input
                                      type="number"
                                      step="any"
                                      value={row.endMeter ?? ''}
                                      onChange={(e) =>
                                        updateReviewRow(row.rowKey, {
                                          endMeter: e.target.value === '' ? undefined : Number(e.target.value),
                                        })
                                      }
                                      placeholder="—"
                                      className="w-full px-2 py-1 text-xs font-mono border border-slate-200 dark:border-obsidian-700 rounded-md focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <InlineCombobox
                                      value={row.activityCode || ''}
                                      onChange={(val) =>
                                        updateReviewRow(row.rowKey, { activityCode: val })
                                      }
                                      options={activityComboOptions}
                                      placeholder="Activity…"
                                      compact
                                      codeOnlyTrigger
                                    />
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td className="px-2.5 py-2 text-center">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(row.isAbsent)}
                                      onChange={(e) =>
                                        updateReviewRow(row.rowKey, {
                                          isAbsent: e.target.checked,
                                          inTime: e.target.checked ? '' : row.inTime,
                                          outTime: e.target.checked ? '' : row.outTime,
                                        })
                                      }
                                      className="rounded border-slate-300 dark:border-obsidian-700 text-red-600 dark:text-red-400 cursor-pointer"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <input
                                      type="text"
                                      disabled={Boolean(row.isAbsent)}
                                      value={row.inTime || ''}
                                      onChange={(e) =>
                                        updateReviewRow(row.rowKey, { inTime: e.target.value })
                                      }
                                      placeholder="HH:mm"
                                      className="w-full px-2 py-1 text-xs font-mono border border-slate-200 dark:border-obsidian-700 rounded-md focus:outline-none focus:border-blue-500 disabled:bg-slate-100 dark:disabled:bg-obsidian-850"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <input
                                      type="text"
                                      disabled={Boolean(row.isAbsent)}
                                      value={row.outTime || ''}
                                      onChange={(e) =>
                                        updateReviewRow(row.rowKey, { outTime: e.target.value })
                                      }
                                      placeholder="HH:mm"
                                      className="w-full px-2 py-1 text-xs font-mono border border-slate-200 dark:border-obsidian-700 rounded-md focus:outline-none focus:border-blue-500 disabled:bg-slate-100 dark:disabled:bg-obsidian-850"
                                    />
                                  </td>
                                  {activeTab === 'labor' && (
                                    <td className="px-2.5 py-2">
                                      <InlineCombobox
                                        value={row.activityCode || ''}
                                        onChange={(val) =>
                                          updateReviewRow(row.rowKey, { activityCode: val })
                                        }
                                        options={activityComboOptions}
                                        placeholder="Activity…"
                                        compact
                                        codeOnlyTrigger
                                      />
                                    </td>
                                  )}
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400 dark:text-zinc-400">
            Review extracted values before applying to the grid
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isScanning || isApplying}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-obsidian-800 disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            {reviewRows && reviewRows.length > 0 && (
              <button
                type="button"
                disabled={summary.ready === 0 || isApplying}
                onClick={handleApplyToGrid}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shadow-xs transition-colors"
              >
                {isApplying && <Loader2 size={14} className="animate-spin" />}
                <span>
                  Auto-Fill {summary.ready} Row{summary.ready === 1 ? '' : 's'}
                  {summary.skipped > 0 ? ` (${summary.skipped} Skipped)` : ''}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
