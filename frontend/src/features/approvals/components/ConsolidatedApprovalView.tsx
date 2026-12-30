import React, { useState, useMemo, useEffect } from 'react';
import { apiFetch, API_URL } from '../../../config/api';
import { toast } from '../../../context/ToastContext';
import { getErrorMessage } from '../../../utils/apiError';
import {
  Users,
  HardHat,
  Truck,
  CheckCircle2,
  RotateCcw,
  Tag,
  Pencil,
  Check,
  X,
  Loader2,
  Fuel,
  Gauge,
  Filter,
  FileSpreadsheet,
  Plus,
  Trash2
} from 'lucide-react';
import {
  adminAdjustWorker,
  adminAdjustEquipment,
  type SupervisorApprovalGroup,
  type ApprovalWorkerItem,
  type ApprovalOperatorItem,
  type ApprovalEquipmentItem,
  type ApprovalDayTypeInfo,
} from '../services/approvalService';
import { computeBreakMinutes } from '../../supervisor/utils/timeUtils';
import { formatHoursDisplay, toHhMmTooltip } from './SupervisorApprovalCard';
import { TimeInput24 } from '../../../components/TimeInput24';
import {
  exportConsolidatedLaborToExcel,
  exportConsolidatedOperatorsToExcel,
  exportConsolidatedEquipmentToExcel,
} from '../utils/exportConsolidatedExcel';
import { getAll as getAllActivityCodes } from '../../activity-codes/services/activityCodeService';
import { SearchableActivitySelect } from '../../supervisor/components/SearchableActivitySelect';
import type { ActivityCodeItem } from '../../supervisor/services/supervisorStorageService';

export interface EditActivitySplit {
  id: string;
  activityCodeId?: string;
  activityCode: string;
  hours: string;
  chargedBusinessPartnerId?: string | null;
}

export interface ConsolidatedWorkerItem extends ApprovalWorkerItem {
  supervisorId: string;
  supervisorName: string;
  supervisorUsername: string;
}

export interface ConsolidatedOperatorItem extends ApprovalOperatorItem {
  supervisorId: string;
  supervisorName: string;
  supervisorUsername: string;
}

export interface ConsolidatedEquipmentItem extends ApprovalEquipmentItem {
  supervisorId: string;
  supervisorName: string;
  supervisorUsername: string;
}

const roundEq5 = (n: unknown): number => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100000) / 100000 : 0;
};

const formatEqDecimal = (n: unknown): string => {
  const r = roundEq5(n);
  return Number(r.toFixed(5)).toString();
};

const formatEqUnitLabel = (unit?: string | null): string => {
  const u = String(unit || 'hrs').trim().toLowerCase();
  if (u === 'mth' || u === 'month') return 'mth';
  if (u === 'day' || u === 'days') return 'Day';
  if (u === 'hrs' || u === 'hr' || u === 'hour' || u === 'hours') return 'Hrs';
  if (u === 'ex.hrs' || u === 'exhrs') return 'EX.hrs';
  if (u === 'km') return 'km';
  if (u === 'm2') return 'm²';
  if (u === 'ton' || u === 'tons' || u === 'tonne' || u === 'tonnes') return 'ton';
  if (u === 'tri' || u === 'trip' || u === 'trips') return 'Trip';
  return unit || 'Hrs';
};

const isEquipmentLogged = (eq: ApprovalEquipmentItem) =>
  eq.netHours > 0 ||
  eq.workingHours > 0 ||
  eq.loggedQuantity > 0 ||
  eq.fuelLiters > 0 ||
  eq.status === 'approved' ||
  eq.status === 'logged' ||
  Boolean(eq.splits && eq.splits.length > 0 && eq.splits.some((s) => s.utilization > 0));

interface ConsolidatedApprovalViewProps {
  groups: SupervisorApprovalGroup[];
  selectedDate: string;
  dayType?: ApprovalDayTypeInfo;
  isApprovedView?: boolean;
  onApproveSupervisor: (supervisorId: string) => Promise<void>;
  onRejectSupervisor: (supervisorId: string) => Promise<void>;
  onRefresh?: () => void;
  processingId?: string | null;
  searchQuery?: string;
  searchScope?: 'all' | 'labor' | 'operators' | 'equipment';
  onSearchScopeChange?: (scope: 'all' | 'labor' | 'operators' | 'equipment') => void;
}

export const ConsolidatedApprovalView: React.FC<ConsolidatedApprovalViewProps> = ({
  groups,
  selectedDate,
  dayType,
  isApprovedView = false,
  onApproveSupervisor,
  onRejectSupervisor,
  onRefresh,
  processingId,
  searchQuery = '',
  searchScope = 'all',
  onSearchScopeChange,
}) => {
  // Active Resource Tab (Labor | Operators | Equipment)
  const [activeTab, setActiveTab] = useState<'labor' | 'operators' | 'equipment'>('labor');
  const [selectedSupervisorId, setSelectedSupervisorId] = useState<string | 'all'>('all');

  // Inline editing state for labor
  const [editingKey, setEditingKey] = useState<string | null>(null); // supervisorId_employeeId
  const [editInTime, setEditInTime] = useState<string>('07:30');
  const [editOutTime, setEditOutTime] = useState<string>('17:00');
  const [editAdditionalHours, setEditAdditionalHours] = useState<string>('0.0');
  const [editActivitySplits, setEditActivitySplits] = useState<EditActivitySplit[]>([]);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Inline editing state for operator
  const [editingOperatorKey, setEditingOperatorKey] = useState<string | null>(null); // supervisorId_operatorId
  const [editOpInTime, setEditOpInTime] = useState<string>('07:30');
  const [editOpOutTime, setEditOpOutTime] = useState<string>('17:00');
  const [editOpAdditionalHours, setEditOpAdditionalHours] = useState<string>('0.0');
  const [isSavingOpEdit, setIsSavingOpEdit] = useState(false);

  // Inline editing state for equipment
  const [editingEquipmentKey, setEditingEquipmentKey] = useState<string | null>(null); // supervisorId_equipmentId
  const [editEqCondition, setEditEqCondition] = useState<string>('WORKING');
  const [editEqNetHours, setEditEqNetHours] = useState<string>('0');
  const [editEqInitialMeter, setEditEqInitialMeter] = useState<string>('0');
  const [editEqFinalMeter, setEditEqFinalMeter] = useState<string>('0');
  const [editEqFuelLiters, setEditEqFuelLiters] = useState<string>('0');
  const [editEqSplits, setEditEqSplits] = useState<EditActivitySplit[]>([]);
  const [isSavingEqEdit, setIsSavingEqEdit] = useState(false);

  const [activityOptions, setActivityOptions] = useState<ActivityCodeItem[]>([]);
  const [subcontractors, setSubcontractors] = useState<Array<{ id: string; code: string; name: string }>>([]);

  useEffect(() => {
    getAllActivityCodes()
      .then((codes) => {
        setActivityOptions(
          codes.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.description || c.code,
            trade: 'General',
            category: 'Labor',
            projectCode: c.projectCode,
          }))
        );
      })
      .catch((err) => console.error('Failed to load activity codes for approvals:', err));

    apiFetch(`${API_URL}/business-partners?status=active&type=subcontractor`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        const list = Array.isArray(data) ? data : (data?.data || []);
        setSubcontractors(
          list.filter((bp: any) => String(bp.type || '').trim().toLowerCase() === 'subcontractor')
        );
      })
      .catch(() => setSubcontractors([]));
  }, []);

  // Local state for workers to allow immediate optimistic feedback on edit
  const [localGroups, setLocalGroups] = useState<SupervisorApprovalGroup[]>(groups);

  useEffect(() => {
    setLocalGroups(groups);
  }, [groups]);

  // Sync activeTab with searchScope when searchScope changes externally
  useEffect(() => {
    if (searchScope === 'labor') {
      setActiveTab('labor');
    } else if (searchScope === 'operators') {
      setActiveTab('operators');
    } else if (searchScope === 'equipment') {
      setActiveTab('equipment');
    }
  }, [searchScope]);

  const handleTabChange = (tab: 'labor' | 'operators' | 'equipment') => {
    setActiveTab(tab);
    if (onSearchScopeChange) {
      onSearchScopeChange(tab);
    }
  };

  const q = searchQuery.toLowerCase().trim();

  // 1. Flatten all workers across all groups
  const allWorkers = useMemo<ConsolidatedWorkerItem[]>(() => {
    return localGroups.flatMap((group) =>
      (group.workers || []).map((w) => ({
        ...w,
        supervisorId: group.supervisorId,
        supervisorName: group.supervisorName,
        supervisorUsername: group.username,
      }))
    );
  }, [localGroups]);

  // 2. Flatten all operators across all groups
  const allOperators = useMemo<ConsolidatedOperatorItem[]>(() => {
    return localGroups.flatMap((group) =>
      (group.operators || []).map((op) => ({
        ...op,
        supervisorId: group.supervisorId,
        supervisorName: group.supervisorName,
        supervisorUsername: group.username,
      }))
    );
  }, [localGroups]);

  // 3. Flatten all equipment across all groups
  const allEquipment = useMemo<ConsolidatedEquipmentItem[]>(() => {
    return localGroups.flatMap((group) =>
      (group.equipment || []).filter(isEquipmentLogged).map((eq) => ({
        ...eq,
        supervisorId: group.supervisorId,
        supervisorName: group.supervisorName,
        supervisorUsername: group.username,
      }))
    );
  }, [localGroups]);

  // Filtered workers
  const displayedWorkers = useMemo(() => {
    return allWorkers.filter((w) => {
      if (selectedSupervisorId !== 'all' && w.supervisorId !== selectedSupervisorId) {
        return false;
      }
      if (!q) return true;
      return (
        (w.callingName && w.callingName.toLowerCase().includes(q)) ||
        (w.fullName && w.fullName.toLowerCase().includes(q)) ||
        (w.employeeCode && w.employeeCode.toLowerCase().includes(q)) ||
        (w.tradeGroup && w.tradeGroup.toLowerCase().includes(q)) ||
        (w.businessPartner && w.businessPartner.toLowerCase().includes(q)) ||
        (w.supervisorName && w.supervisorName.toLowerCase().includes(q)) ||
        (w.supervisorUsername && w.supervisorUsername.toLowerCase().includes(q))
      );
    });
  }, [allWorkers, selectedSupervisorId, q]);

  // Filtered operators
  const displayedOperators = useMemo(() => {
    return allOperators.filter((op) => {
      if (selectedSupervisorId !== 'all' && op.supervisorId !== selectedSupervisorId) {
        return false;
      }
      if (!q) return true;
      return (
        (op.callingName && op.callingName.toLowerCase().includes(q)) ||
        (op.fullName && op.fullName.toLowerCase().includes(q)) ||
        (op.operatorCode && op.operatorCode.toLowerCase().includes(q)) ||
        (op.assignedEquipmentDisplay && op.assignedEquipmentDisplay.toLowerCase().includes(q)) ||
        (op.supervisorName && op.supervisorName.toLowerCase().includes(q)) ||
        (op.supervisorUsername && op.supervisorUsername.toLowerCase().includes(q))
      );
    });
  }, [allOperators, selectedSupervisorId, q]);

  // Filtered equipment
  const displayedEquipment = useMemo(() => {
    return allEquipment.filter((eq) => {
      if (selectedSupervisorId !== 'all' && eq.supervisorId !== selectedSupervisorId) {
        return false;
      }
      if (!q) return true;
      return (
        (eq.equipmentCode && eq.equipmentCode.toLowerCase().includes(q)) ||
        (eq.magaNo && eq.magaNo.toLowerCase().includes(q)) ||
        (eq.equipmentName && eq.equipmentName.toLowerCase().includes(q)) ||
        (eq.supervisorName && eq.supervisorName.toLowerCase().includes(q)) ||
        (eq.supervisorUsername && eq.supervisorUsername.toLowerCase().includes(q))
      );
    });
  }, [allEquipment, selectedSupervisorId, q]);

  // Inline edit calculation helper
  const computePreviewHours = (inTime: string, outTime: string, addHours = 0, worker?: ConsolidatedWorkerItem) => {
    if (!inTime || !outTime) return { hours: 0, otHours: 0, effectiveHours: 0, totalHours: 0 };
    const [inH, inM] = inTime.split(':').map(Number);
    const [outH, outM] = outTime.split(':').map(Number);
    const inMins = inH * 60 + (inM || 0);
    const outMins = outH * 60 + (outM || 0);
    let diff = outMins - inMins;
    if (diff <= 0) diff += 24 * 60;
    if (diff <= 0) return { hours: 0, otHours: 0, effectiveHours: 0, totalHours: 0 };

    const totalHours = parseFloat((diff / 60).toFixed(2));
    const { breakMinutes: breakMins } = computeBreakMinutes(inMins, outMins);
    const netMins = Math.max(0, diff - breakMins);
    const rawEffective = netMins > 0 ? parseFloat((netMins / 60).toFixed(2)) : 0;
    const effectiveHours = Math.max(0, parseFloat((rawEffective + (addHours || 0)).toFixed(2)));

    const d = new Date(selectedDate);
    const dow = d.getDay(); // 0 = Sun, 6 = Sat
    const isExt = worker ? Boolean(worker.isExternal || (worker.businessPartner && !worker.businessPartner.toLowerCase().includes('direct'))) : false;

    let ot = 0;
    let reg = effectiveHours;

    if (dayType?.isAllOvertime || dayType?.standardHoursCap === 0 || dow === 0) {
      ot = effectiveHours;
      reg = 0;
    } else if (isExt) {
      const cap = dow === 6 ? 5.5 : 8.0;
      reg = Math.min(effectiveHours, cap);
      ot = effectiveHours > cap ? parseFloat((effectiveHours - cap).toFixed(2)) : 0;
    } else if (dow === 6) {
      reg = Math.min(effectiveHours, 5.5);
      ot = parseFloat((effectiveHours - 5.5).toFixed(2));
    } else {
      if (effectiveHours > 6.0) {
        reg = Math.min(effectiveHours, 8.0);
        ot = parseFloat((effectiveHours - 8.0).toFixed(2));
      } else {
        reg = Math.min(effectiveHours, 4.0);
        ot = parseFloat((effectiveHours - 4.0).toFixed(2));
      }
    }
    return { hours: reg, otHours: ot, effectiveHours, totalHours };
  };

  const startEditing = (w: ConsolidatedWorkerItem) => {
    setEditingKey(`${w.supervisorId}_${w.employeeId}`);
    setEditInTime(w.inTime || '07:30');
    setEditOutTime(w.outTime || '17:00');
    const addStr = w.additionalHours !== undefined ? String(w.additionalHours) : '0.0';
    setEditAdditionalHours(addStr);

    const preview = computePreviewHours(w.inTime || '07:30', w.outTime || '17:00', parseFloat(addStr) || 0, w);
    const existingNonIdle = (w.activities || []).filter(
      (a) => a.code !== 'ZIDLE' && !a.code.toLowerCase().includes('idle')
    );

    if (existingNonIdle.length > 0) {
      setEditActivitySplits(
        existingNonIdle.map((a, idx) => ({
          id: `split-${idx}-${Date.now()}`,
          activityCodeId: a.activityCodeId || a.id,
          activityCode: a.code,
          hours: a.hours !== undefined ? String(a.hours) : '0',
          chargedBusinessPartnerId: a.chargedBusinessPartnerId || null,
        }))
      );
    } else {
      setEditActivitySplits([
        {
          id: `split-0-${Date.now()}`,
          activityCodeId: '',
          activityCode: '',
          hours: String(preview.effectiveHours > 0 ? preview.effectiveHours : 8),
          chargedBusinessPartnerId: null,
        },
      ]);
    }
  };

  const cancelEditing = () => {
    setEditingKey(null);
    setEditActivitySplits([]);
  };

  const handleAddSplitRow = (suggestedHours?: number) => {
    setEditActivitySplits((prev) => {
      const sum = prev.reduce((acc, s) => acc + (parseFloat(s.hours) || 0), 0);
      const preview = computePreviewHours(editInTime, editOutTime, parseFloat(editAdditionalHours) || 0);
      const rem =
        suggestedHours !== undefined
          ? suggestedHours
          : Math.max(0, parseFloat((preview.effectiveHours - sum).toFixed(2)));
      return [
        ...prev,
        {
          id: `split-${Date.now()}-${Math.random()}`,
          activityCodeId: '',
          activityCode: '',
          hours: rem > 0 ? String(rem) : '0',
        },
      ];
    });
  };

  const handleRemoveSplitRow = (rowId: string) => {
    setEditActivitySplits((prev) => {
      if (prev.length <= 1) {
        return [{ id: `split-${Date.now()}`, activityCodeId: '', activityCode: '', hours: '0' }];
      }
      return prev.filter((s) => s.id !== rowId);
    });
  };

  const handleUpdateSplitRow = (
    rowId: string,
    field: 'activityCode' | 'hours' | 'chargedBusinessPartnerId',
    val: any
  ) => {
    setEditActivitySplits((prev) =>
      prev.map((s) => {
        if (s.id !== rowId) return s;
        if (field === 'activityCode') {
          const matched = activityOptions.find(
            (o) => o.code.toUpperCase() === String(val).trim().toUpperCase()
          );
          return {
            ...s,
            activityCode: val,
            activityCodeId: matched?.id || s.activityCodeId,
          };
        }
        if (field === 'chargedBusinessPartnerId') {
          return { ...s, chargedBusinessPartnerId: val ? String(val) : null };
        }
        return { ...s, hours: val };
      })
    );
  };

  const handleSaveEdit = async (w: ConsolidatedWorkerItem) => {
    setIsSavingEdit(true);
    try {
      const addVal = parseFloat(editAdditionalHours) || 0;
      const { hours, otHours, effectiveHours, totalHours } = computePreviewHours(editInTime, editOutTime, addVal, w);

      const validSplits = editActivitySplits
        .filter((s) => s.activityCode && s.activityCode.trim() !== '')
        .map((s) => {
          const matched = activityOptions.find(
            (a) => a.code.toUpperCase() === s.activityCode.trim().toUpperCase()
          );
          return {
            activityCodeId: matched?.id || s.activityCodeId,
            activityCode: s.activityCode.trim(),
            hours: parseFloat(s.hours) || 0,
            chargedBusinessPartnerId: s.chargedBusinessPartnerId || null,
          };
        });

      const res = await adminAdjustWorker({
        supervisorId: w.supervisorId,
        employeeId: w.employeeId,
        date: selectedDate,
        inTime: editInTime,
        outTime: editOutTime,
        hours,
        overtimeHours: otHours,
        additionalHours: addVal,
        activitySplits: validSplits,
        activityCodeId: validSplits[0]?.activityCodeId,
        activityCode: validSplits[0]?.activityCode,
      });

      // Prepare updated activities list
      let nextActivities = res.activities;
      if (!nextActivities || nextActivities.length === 0) {
        if (validSplits.length > 0) {
          nextActivities = validSplits.map((sp) => {
            const opt = activityOptions.find((o) => o.code.toUpperCase() === sp.activityCode.toUpperCase());
            return {
              activityCodeId: sp.activityCodeId,
              id: sp.activityCodeId,
              code: sp.activityCode,
              description: opt?.name || sp.activityCode,
              hours: sp.hours,
            };
          });
        } else {
          nextActivities = w.activities;
        }
      }

      // Update optimistic local state
      setLocalGroups((prev) =>
        prev.map((group) => {
          if (group.supervisorId !== w.supervisorId) return group;
          return {
            ...group,
            workers: (group.workers || []).map((worker) =>
              worker.employeeId === w.employeeId
                ? {
                    ...worker,
                    inTime: editInTime,
                    outTime: editOutTime,
                    totalHours: res.totalHours ?? totalHours ?? worker.totalHours,
                    hours: res.hours ?? hours,
                    otHours: res.overtimeHours ?? otHours,
                    additionalHours: addVal,
                    shiftHours: res.shiftHours ?? effectiveHours,
                    effectiveHours: res.effectiveHours ?? res.shiftHours ?? effectiveHours,
                    activities: nextActivities,
                    idleHours: (nextActivities || []).some((a) => a.code === 'ZIDLE') ? worker.idleHours : 0,
                    status: 'submitted',
                  }
                : worker
            ),
          };
        })
      );

      setEditingKey(null);
      setEditActivitySplits([]);
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save admin adjustments'), {
        title: 'Save Failed',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  // --- Operator Editing Handlers ---
  const startEditingOperator = (op: any) => {
    setEditingOperatorKey(`${op.supervisorId}_${op.operatorId}`);
    setEditOpInTime(op.inTime || '07:30');
    setEditOpOutTime(op.outTime || '17:00');
    const addStr = op.additionalHours !== undefined ? String(op.additionalHours) : '0.0';
    setEditOpAdditionalHours(addStr);
  };

  const cancelEditingOperator = () => {
    setEditingOperatorKey(null);
  };

  const handleSaveOperatorEdit = async (op: any) => {
    setIsSavingOpEdit(true);
    try {
      const addVal = parseFloat(editOpAdditionalHours) || 0;
      const { hours, otHours, effectiveHours, totalHours } = computePreviewHours(editOpInTime, editOpOutTime, addVal);

      const res = await adminAdjustWorker({
        supervisorId: op.supervisorId,
        employeeId: op.operatorId,
        date: selectedDate,
        inTime: editOpInTime,
        outTime: editOpOutTime,
        hours,
        overtimeHours: otHours,
        additionalHours: addVal,
      });

      setLocalGroups((prev) =>
        prev.map((group) => {
          if (group.supervisorId !== op.supervisorId) return group;
          return {
            ...group,
            operators: (group.operators || []).map((o) =>
              o.operatorId === op.operatorId
                ? {
                    ...o,
                    inTime: editOpInTime,
                    outTime: editOpOutTime,
                    totalHours: res.totalHours ?? totalHours ?? o.totalHours,
                    hours: res.hours ?? hours,
                    otHours: res.overtimeHours ?? otHours,
                    additionalHours: addVal,
                    shiftHours: res.shiftHours ?? effectiveHours,
                    effectiveHours: res.effectiveHours ?? res.shiftHours ?? effectiveHours,
                    status: 'submitted',
                  }
                : o
            ),
          };
        })
      );

      setEditingOperatorKey(null);
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      console.error('Failed to save operator edit:', err);
      toast.error(getErrorMessage(err, 'Failed to update operator entry'), {
        title: 'Update Failed',
      });
    } finally {
      setIsSavingOpEdit(false);
    }
  };

  // --- Equipment Editing Handlers (Direct Unit + 5 Decimals + Splits-Synced Total) ---
  const startEditingEquipment = (eq: any) => {
    setEditingEquipmentKey(`${eq.supervisorId}_${eq.equipmentId}`);
    setEditEqCondition(eq.condition || 'DRY');
    const splitsSum = eq.splits && eq.splits.length > 0
      ? roundEq5(eq.splits.reduce((acc: number, s: any) => acc + (Number(s.utilization) || 0), 0))
      : 0;
    const baseQty = splitsSum > 0
      ? splitsSum
      : roundEq5(eq.loggedQuantity || eq.netHours || eq.workingHours || 0);
    setEditEqNetHours(formatEqDecimal(baseQty));
    setEditEqInitialMeter(String(eq.initialMeter || 0));
    setEditEqFinalMeter(String(eq.finalMeter || 0));
    setEditEqFuelLiters(String(eq.fuelLiters || 0));

    if (eq.splits && eq.splits.length > 0) {
      setEditEqSplits(
        eq.splits.map((s: any, idx: number) => ({
          id: `eq-split-${idx}-${Date.now()}`,
          activityCodeId: s.activityCodeId || '',
          activityCode: s.activityCode || '',
          hours: s.utilization !== undefined ? formatEqDecimal(s.utilization) : '0',
        }))
      );
    } else {
      setEditEqSplits([
        {
          id: `eq-split-0-${Date.now()}`,
          activityCodeId: '',
          activityCode: '',
          hours: formatEqDecimal(baseQty),
        },
      ]);
    }
  };

  const cancelEditingEquipment = () => {
    setEditingEquipmentKey(null);
    setEditEqSplits([]);
  };

  const handleAddEqSplitRow = (suggestedHours?: number) => {
    setEditEqSplits((prev) => {
      const sum = roundEq5(prev.reduce((acc, s) => acc + (parseFloat(s.hours) || 0), 0));
      const netVal = roundEq5(parseFloat(editEqNetHours) || 0);
      const rem =
        suggestedHours !== undefined
          ? roundEq5(suggestedHours)
          : Math.max(0, roundEq5(netVal - sum));
      const next = [
        ...prev,
        {
          id: `eq-split-${Date.now()}-${Math.random()}`,
          activityCodeId: '',
          activityCode: '',
          hours: rem > 0 ? formatEqDecimal(rem) : '0',
        },
      ];
      const nextSum = roundEq5(next.reduce((acc, s) => acc + (parseFloat(s.hours) || 0), 0));
      if (nextSum > 0) setEditEqNetHours(formatEqDecimal(nextSum));
      return next;
    });
  };

  const handleRemoveEqSplitRow = (rowId: string) => {
    setEditEqSplits((prev) => {
      const next = prev.length <= 1
        ? [{ id: `eq-split-${Date.now()}`, activityCodeId: '', activityCode: '', hours: '0' }]
        : prev.filter((s) => s.id !== rowId);
      const nextSum = roundEq5(next.reduce((acc, s) => acc + (parseFloat(s.hours) || 0), 0));
      setEditEqNetHours(formatEqDecimal(nextSum));
      return next;
    });
  };

  const handleUpdateEqSplitRow = (rowId: string, field: 'activityCode' | 'hours', val: any) => {
    setEditEqSplits((prev) => {
      const next = prev.map((s) => {
        if (s.id !== rowId) return s;
        if (field === 'activityCode') {
          const matched = activityOptions.find(
            (o) => o.code.toUpperCase() === String(val).trim().toUpperCase()
          );
          return {
            ...s,
            activityCode: val,
            activityCodeId: matched?.id || s.activityCodeId,
          };
        }
        return { ...s, hours: val };
      });
      if (field === 'hours') {
        const nextSum = roundEq5(next.reduce((acc, s) => acc + (parseFloat(s.hours) || 0), 0));
        setEditEqNetHours(formatEqDecimal(nextSum));
      }
      return next;
    });
  };

  const handleSaveEquipmentEdit = async (eq: any) => {
    setIsSavingEqEdit(true);
    try {
      const initMeter = parseFloat(editEqInitialMeter) || 0;
      const finMeter = parseFloat(editEqFinalMeter) || 0;
      const fuelVal = parseFloat(editEqFuelLiters) || 0;

      const validSplits = editEqSplits
        .filter((s) => s.activityCode && s.activityCode.trim() !== '')
        .map((s) => {
          const matched = activityOptions.find(
            (a) => a.code.toUpperCase() === s.activityCode.trim().toUpperCase()
          );
          const util = roundEq5(parseFloat(s.hours) || 0);
          return {
            activityCodeId: matched?.id || s.activityCodeId,
            activityCode: s.activityCode.trim(),
            utilization: util,
            hours: util,
          };
        });

      const splitsSum = roundEq5(validSplits.reduce((acc, s) => acc + s.utilization, 0));
      const finalQty = validSplits.length > 0 ? splitsSum : roundEq5(parseFloat(editEqNetHours) || 0);

      const res = await adminAdjustEquipment({
        supervisorId: eq.supervisorId,
        equipmentId: eq.equipmentId,
        date: selectedDate,
        unitCode: eq.primaryUnit,
        totalUtilization: finalQty,
        loggedQuantity: finalQty,
        initialMeter: initMeter,
        finalMeter: finMeter,
        netHours: finalQty,
        workingHours: finalQty,
        fuelLiters: fuelVal,
        condition: editEqCondition,
        splits: validSplits,
      });

      const eqUnit = res.primaryUnit || eq.primaryUnit || 'hrs';
      let nextSplits: Array<{ activityCode: string; activityDesc: string; unit: string; utilization: number }> = [];
      if (res.splits && res.splits.length > 0) {
        nextSplits = res.splits.map((s) => ({
          activityCode: s.activityCode,
          activityDesc: s.activityDesc,
          unit: s.unit || eqUnit,
          utilization: roundEq5(s.utilization),
        }));
      } else if (validSplits.length > 0) {
        nextSplits = validSplits.map((sp) => {
          const opt = activityOptions.find((o) => o.code.toUpperCase() === sp.activityCode.toUpperCase());
          return {
            activityCode: sp.activityCode,
            activityDesc: opt?.name || sp.activityCode,
            unit: eqUnit,
            utilization: sp.utilization,
          };
        });
      } else {
        nextSplits = eq.splits || [];
      }

      const savedTotal = roundEq5(res.loggedQuantity ?? res.totalUtilization ?? finalQty);

      setLocalGroups((prev) =>
        prev.map((group) => {
          if (group.supervisorId !== eq.supervisorId) return group;
          return {
            ...group,
            equipment: (group.equipment || []).map((e) =>
              e.equipmentId === eq.equipmentId
                ? {
                    ...e,
                    condition: editEqCondition,
                    netHours: res.netHours ?? savedTotal,
                    workingHours: res.workingHours ?? savedTotal,
                    loggedQuantity: savedTotal,
                    initialMeter: res.initialMeter ?? initMeter,
                    finalMeter: res.finalMeter ?? finMeter,
                    fuelLiters: res.fuelLiters ?? fuelVal,
                    splits: nextSplits,
                    status: 'submitted',
                  }
                : e
            ),
          };
        })
      );

      setEditingEquipmentKey(null);
      setEditEqSplits([]);
      if (onRefresh) onRefresh();
    } catch (err: unknown) {
      console.error('Failed to save equipment edit:', err);
      toast.error(getErrorMessage(err, 'Failed to update equipment log'), {
        title: 'Update Failed',
      });
    } finally {
      setIsSavingEqEdit(false);
    }
  };

  const handleExportExcel = async () => {
    const supGroup =
      selectedSupervisorId !== 'all'
        ? localGroups.find((g) => g.supervisorId === selectedSupervisorId)
        : null;
    const supName = supGroup ? supGroup.supervisorName : 'All_Supervisors';

    if (activeTab === 'labor') {
      await exportConsolidatedLaborToExcel(displayedWorkers, selectedDate, supName, isApprovedView);
    } else if (activeTab === 'operators') {
      await exportConsolidatedOperatorsToExcel(
        displayedOperators,
        selectedDate,
        supName,
        isApprovedView
      );
    } else if (activeTab === 'equipment') {
      await exportConsolidatedEquipmentToExcel(
        displayedEquipment,
        selectedDate,
        supName,
        isApprovedView
      );
    }
  };

  const activeDisplayedCount =
    activeTab === 'labor'
      ? displayedWorkers.length
      : activeTab === 'operators'
      ? displayedOperators.length
      : displayedEquipment.length;

  const activeTotalCount =
    activeTab === 'labor'
      ? allWorkers.length
      : activeTab === 'operators'
      ? allOperators.length
      : allEquipment.length;

  const exportButtonTitle =
    activeTab === 'labor'
      ? 'Download currently filtered worker entries to Excel sheet'
      : activeTab === 'operators'
      ? 'Download currently filtered machine operator entries to Excel sheet'
      : 'Download currently filtered plant & equipment entries to Excel sheet';

  return (
    <div className="space-y-4">
      {/* ── Resource Sub-Tabs Selector ─────────────────────────────────────── */}
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 p-2 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Left Sub-tabs (Laborers | Machine Operators | Plant & Equipment) */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => handleTabChange('labor')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'labor'
                ? 'bg-blue-600 text-white shadow-xs ring-2 ring-blue-500/20'
                : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-slate-100 dark:hover:bg-obsidian-800'
            }`}
          >
            <Users size={15} />
            <span>Laborers</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                activeTab === 'labor' ? 'bg-blue-700 text-white' : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
              }`}
            >
              {allWorkers.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('operators')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'operators'
                ? 'bg-violet-600 text-white shadow-xs ring-2 ring-violet-500/20'
                : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-slate-100 dark:hover:bg-obsidian-800'
            }`}
          >
            <HardHat size={15} />
            <span>Machine Operators</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                activeTab === 'operators' ? 'bg-violet-700 text-white' : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
              }`}
            >
              {allOperators.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('equipment')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'equipment'
                ? 'bg-amber-600 text-white shadow-xs ring-2 ring-amber-500/20'
                : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50 hover:bg-slate-100 dark:hover:bg-obsidian-800'
            }`}
          >
            <Truck size={15} />
            <span>Plant & Equipment</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                activeTab === 'equipment' ? 'bg-amber-700 text-white' : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
              }`}
            >
              {allEquipment.length}
            </span>
          </button>
        </div>

        {/* Status Count Helper & Export Button */}
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-zinc-400 px-2 flex-wrap">
          <span>
            Showing <strong className="text-slate-800 dark:text-zinc-100">{activeDisplayedCount}</strong> of{' '}
            {activeTotalCount} record(s)
          </span>

          {activeDisplayedCount > 0 && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30 transition-colors shadow-2xs cursor-pointer ml-auto"
              title={exportButtonTitle}
            >
              <FileSpreadsheet size={14} className="text-emerald-600 dark:text-emerald-400" />
              <span>Export to Excel</span>
            </button>
          )}
        </div>
      </div>

      {/* ── Supervisor Filter & Action Pills Bar ────────────────────────────── */}
      <div className="bg-slate-50 dark:bg-obsidian-850 border border-slate-200/90 dark:border-obsidian-700 rounded-2xl p-3 shadow-2xs space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-200">
            <Filter size={14} className="text-blue-600 dark:text-blue-400" />
            <span>Filter by Supervisor:</span>
            {selectedSupervisorId !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedSupervisorId('all')}
                className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-800 font-semibold underline ml-1 cursor-pointer"
              >
                Clear filter (Show all)
              </button>
            )}
          </div>

          <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium">
            {localGroups.length} supervisor{localGroups.length === 1 ? '' : 's'} submitted
          </div>
        </div>

        {/* Supervisor horizontal chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-0.5">
          {/* ALL SUPERVISORS PILL */}
          <button
            type="button"
            onClick={() => setSelectedSupervisorId('all')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex-shrink-0 ${
              selectedSupervisorId === 'all'
                ? 'bg-slate-900 text-white shadow-2xs ring-2 ring-slate-800/30'
                : 'bg-white dark:bg-obsidian-900 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700'
            }`}
          >
            <span>All Supervisors</span>
            <span
              className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
                selectedSupervisorId === 'all' ? 'bg-slate-800 text-white' : 'bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300'
              }`}
            >
              {activeTab === 'labor'
                ? allWorkers.length
                : activeTab === 'operators'
                ? allOperators.length
                : allEquipment.length}
            </span>
          </button>

          {/* INDIVIDUAL SUPERVISOR CHIPS */}
          {localGroups.map((group) => {
            const isSelected = selectedSupervisorId === group.supervisorId;
            const isSupervisorProcessing = processingId === group.supervisorId;
            const wCount = group.workers?.length || 0;
            const opCount = group.operators?.length || 0;
            const eqCount = (group.equipment || []).filter(isEquipmentLogged).length;
            const activeItemCount = activeTab === 'labor' ? wCount : activeTab === 'operators' ? opCount : eqCount;

            return (
              <div
                key={group.supervisorId}
                className={`inline-flex items-center gap-1.5 p-1 pr-2.5 rounded-xl text-xs font-semibold transition-all border flex-shrink-0 ${
                  isSelected
                    ? 'bg-blue-50 dark:bg-blue-500/10 border-blue-300 dark:border-blue-500/40 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/20'
                    : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 hover:border-slate-300'
                }`}
              >
                {/* Supervisor Selector Button */}
                <button
                  type="button"
                  onClick={() => setSelectedSupervisorId(group.supervisorId)}
                  className="flex items-center gap-1.5 text-left cursor-pointer"
                  title={`Filter by ${group.supervisorName}`}
                >
                  <div className="w-6 h-6 rounded-lg bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400 flex items-center justify-center font-bold text-[11px] flex-shrink-0">
                    {group.supervisorName ? group.supervisorName.charAt(0).toUpperCase() : 'S'}
                  </div>
                  <span className="font-bold text-slate-900 dark:text-zinc-50 truncate max-w-[120px]">
                    {group.supervisorName}
                  </span>
                  <span className="px-1.5 py-0.2 rounded-md text-[10px] font-mono bg-slate-100 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-300">
                    {activeItemCount}
                  </span>
                </button>

                {/* Supervisor Approval Actions (when submitted view and not approved) */}
                {!isApprovedView && (
                  <div className="flex items-center gap-1 pl-1 border-l border-slate-200 dark:border-obsidian-700 ml-1">
                    <button
                      type="button"
                      disabled={isSupervisorProcessing}
                      onClick={() => onApproveSupervisor(group.supervisorId)}
                      className="p-1 rounded-md text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/30 transition-colors cursor-pointer disabled:opacity-50"
                      title={`Approve all entries for ${group.supervisorName}`}
                    >
                      {isSupervisorProcessing ? (
                        <Loader2 size={12} className="animate-spin text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <CheckCircle2 size={12} />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isSupervisorProcessing}
                      onClick={() => onRejectSupervisor(group.supervisorId)}
                      className="p-1 rounded-md text-slate-600 dark:text-zinc-300 bg-slate-100 dark:bg-obsidian-800 hover:bg-slate-200 dark:hover:bg-obsidian-700 transition-colors cursor-pointer disabled:opacity-50"
                      title={`Return ${group.supervisorName} entries to draft`}
                    >
                      <RotateCcw size={12} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── 1. UNIFIED LABOR TABLE ─────────────────────────────────────────── */}
      {activeTab === 'labor' && (
        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-200 font-semibold">
                  <th className="py-3 px-3.5 min-w-[150px]">Supervisor</th>
                  <th className="py-3 px-3.5 min-w-[150px]">Worker</th>
                  <th className="py-3 px-3 min-w-[140px]">Trade & Partner</th>
                  <th className="py-3 px-3 min-w-[150px]">In / Out Time</th>
                  <th className="py-3 px-3 text-center min-w-[90px]">Total Hours</th>
                  <th className="py-3 px-3">Effective Hours</th>
                  <th className="py-3 px-3">OT Hrs</th>
                  <th className="py-3 px-3 min-w-[290px]">Activities Worked</th>
                  <th className="py-3 px-3 text-right">Status</th>
                  {!isApprovedView && <th className="py-3 px-3 text-center min-w-[80px]">Admin Edit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
                {displayedWorkers.length === 0 ? (
                  <tr>
                    <td colSpan={isApprovedView ? 9 : 10} className="py-12 text-center text-slate-400 dark:text-zinc-400">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <Users size={28} className="text-slate-300 dark:text-zinc-600" />
                        <span className="font-medium text-slate-600 dark:text-zinc-300">
                          {q || selectedSupervisorId !== 'all'
                            ? 'No laborers match the selected filters.'
                            : 'No laborers submitted.'}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  displayedWorkers.map((w) => {
                    const rowKey = `${w.supervisorId}_${w.employeeId}`;
                    const isEditingThis = editingKey === rowKey;
                    const hasAttendance = Boolean(w.inTime && w.outTime);
                    const preview = isEditingThis ? computePreviewHours(editInTime, editOutTime, parseFloat(editAdditionalHours) || 0, w) : null;
                    const effectiveVal = w.effectiveHours ?? w.shiftHours ?? ((w.hours ?? 0) + (w.otHours ?? 0));

                    return (
                      <tr
                        key={rowKey}
                        className={isEditingThis ? 'bg-blue-50/50 dark:bg-blue-500/10 relative z-20' : 'hover:bg-slate-50/70 dark:hover:bg-obsidian-800/70 transition-colors'}
                      >
                        {/* SUPERVISOR BADGE */}
                        <td className="py-2.5 px-3.5">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-500/20 border border-blue-200 dark:border-blue-500/30 text-blue-800 dark:text-blue-300 flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-2xs">
                              {w.supervisorName ? w.supervisorName.charAt(0).toUpperCase() : 'S'}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-zinc-50 text-xs truncate max-w-[130px]" title={w.supervisorName}>
                                {w.supervisorName}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono truncate max-w-[130px]">
                                @{w.supervisorUsername}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* WORKER DETAILS */}
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-slate-900 dark:text-zinc-50 flex items-center gap-1.5">
                            <span>{w.callingName}</span>
                            {!w.isExternal && (w.daysWorked ?? 0) > 0 && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30">
                                {w.daysWorked === 1 ? '1.0 Day' : `${w.daysWorked} Day`}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                            {w.employeeCode}
                          </div>
                        </td>

                        {/* TRADE & PARTNER */}
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-800 dark:text-zinc-100">
                            {w.tradeGroup || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate max-w-[140px]" title={w.businessPartner}>
                            {w.businessPartner || 'Direct Mäga'}
                          </div>
                        </td>

                        {/* IN / OUT TIME */}
                        <td className="py-2.5 px-3">
                          {isEditingThis ? (
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5 bg-white dark:bg-obsidian-900 p-1 rounded-lg border border-blue-300 dark:border-blue-500/40 shadow-2xs">
                                <TimeInput24
                                  value={editInTime}
                                  onChange={(val) => setEditInTime(val)}
                                  className="w-16 px-1 py-0.5 rounded text-xs font-bold text-slate-900 dark:text-zinc-50 font-mono border border-slate-200 dark:border-obsidian-700 focus:outline-none focus:border-blue-500"
                                />
                                <span className="text-slate-400 dark:text-zinc-400 font-bold">–</span>
                                <TimeInput24
                                  value={editOutTime}
                                  onChange={(val) => setEditOutTime(val)}
                                  className="w-16 px-1 py-0.5 rounded text-xs font-bold text-slate-900 dark:text-zinc-50 font-mono border border-slate-200 dark:border-obsidian-700 focus:outline-none focus:border-blue-500"
                                />
                              </div>
                              <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
                                <span>+Add Hrs:</span>
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  max="12"
                                  value={editAdditionalHours}
                                  onChange={(e) => setEditAdditionalHours(e.target.value)}
                                  className="w-12 px-1 py-0.5 rounded text-[11px] font-bold font-mono border border-slate-200 dark:border-obsidian-700 focus:outline-none focus:border-blue-500 bg-white dark:bg-obsidian-900"
                                  placeholder="0.0"
                                />
                              </div>
                            </div>
                          ) : hasAttendance ? (
                            <div>
                              <div className="flex items-center gap-1 flex-wrap">
                                <span className="font-mono text-slate-900 dark:text-zinc-50 font-medium">
                                  {w.inTime} – {w.outTime}
                                </span>
                                {(w.additionalHours ?? 0) > 0 && (
                                  <span
                                    className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-purple-50 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-200 dark:border-purple-500/30"
                                    title={`Additional Hours: +${w.additionalHours}h`}
                                  >
                                    +{w.additionalHours}h Add
                                  </span>
                                )}
                              </div>
                              {(w.breakHours ?? 0) > 0 && (
                                <div
                                  className="text-[10px] text-slate-400 dark:text-zinc-400 font-mono flex items-center gap-1 mt-0.5"
                                  title={`Break deducted: ${w.breakHours}h`}
                                >
                                  <span>Break: -{w.breakHours}h</span>
                                  {w.isLunchDeducted && w.isDinnerDeducted && (
                                    <span className="text-slate-500 dark:text-zinc-400 font-semibold">(Lunch+Dinner)</span>
                                  )}
                                  {w.isLunchDeducted && !w.isDinnerDeducted && (
                                    <span className="text-slate-500 dark:text-zinc-400 font-semibold">(Lunch)</span>
                                  )}
                                  {!w.isLunchDeducted && w.isDinnerDeducted && (
                                    <span className="text-slate-500 dark:text-zinc-400 font-semibold">(Dinner)</span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold text-[11px]">
                              Not Recorded
                            </span>
                          )}
                        </td>

                        {/* TOTAL HOURS (GROSS) */}
                        <td className="py-2.5 px-3 text-center">
                          {(() => {
                            const curIn = isEditingThis ? editInTime : w.inTime;
                            const curOut = isEditingThis ? editOutTime : w.outTime;
                            let grossVal = isEditingThis && preview ? preview.totalHours : (w.totalHours || 0);
                            if (!grossVal && curIn && curOut) {
                              const [inH, inM] = curIn.split(':').map(Number);
                              const [outH, outM] = curOut.split(':').map(Number);
                              if (!isNaN(inH) && !isNaN(outH)) {
                                let diff = (outH * 60 + (outM || 0)) - (inH * 60 + (inM || 0));
                                if (diff <= 0) diff += 24 * 60;
                                grossVal = Math.round((diff / 60) * 100) / 100;
                              }
                            }
                            return grossVal > 0 ? (
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-md font-mono font-bold text-xs bg-slate-100 dark:bg-obsidian-800 text-slate-800 dark:text-zinc-100 border border-slate-200 dark:border-obsidian-700 shadow-2xs"
                                title={`Total Presence (Gross Out - In): ${formatHoursDisplay(grossVal)}`}
                              >
                                {formatHoursDisplay(grossVal)}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-zinc-400 font-mono text-xs">-</span>
                            );
                          })()}
                        </td>

                        {/* EFFECTIVE HOURS */}
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-zinc-50">
                          {isEditingThis && preview ? (
                            <span
                              className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 font-bold font-mono"
                              title={toHhMmTooltip(preview.effectiveHours)}
                            >
                              {formatHoursDisplay(preview.effectiveHours)}
                            </span>
                          ) : effectiveVal > 0 ? (
                            <span title={toHhMmTooltip(effectiveVal)}>
                              {formatHoursDisplay(effectiveVal)}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>

                        {/* OT HOURS */}
                        <td className="py-2.5 px-3">
                          {isEditingThis && preview ? (
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold font-mono ${
                                preview.otHours > 0
                                  ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                  : preview.otHours < 0
                                  ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300'
                                  : 'bg-slate-100 dark:bg-obsidian-800 text-slate-700 dark:text-zinc-200'
                              }`}
                              title={toHhMmTooltip(preview.otHours)}
                            >
                              {preview.otHours > 0
                                ? `+${formatHoursDisplay(preview.otHours)}`
                                : formatHoursDisplay(preview.otHours)}
                            </span>
                          ) : (w.otHours ?? 0) > 0 ? (
                            <span className="font-bold text-amber-600 dark:text-amber-400" title={toHhMmTooltip(w.otHours)}>
                              +{formatHoursDisplay(w.otHours)}
                            </span>
                          ) : (w.otHours ?? 0) < 0 ? (
                            <span className="font-bold text-rose-600 dark:text-rose-400" title={toHhMmTooltip(w.otHours)}>
                              {formatHoursDisplay(w.otHours)}
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-zinc-400">0.0h</span>
                          )}
                        </td>

                        {/* ACTIVITIES WORKED */}
                        <td className={`py-2.5 px-3 ${isEditingThis ? 'relative z-30' : ''}`}>
                          {isEditingThis ? (
                            (() => {
                              const totalAllocated = editActivitySplits.reduce(
                                (acc, s) => acc + (parseFloat(s.hours) || 0),
                                0
                              );
                              const targetShift = preview?.effectiveHours ?? 0;
                              const diff = parseFloat((targetShift - totalAllocated).toFixed(2));
                              const isBalanced = Math.abs(diff) < 0.05;

                              return (
                                <div className="flex flex-col gap-1.5 min-w-[280px] max-w-sm bg-white/95 dark:bg-obsidian-900/95 p-2 rounded-xl border border-blue-200 dark:border-blue-500/30 shadow-sm">
                                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-zinc-200 pb-1 border-b border-slate-100 dark:border-obsidian-700">
                                    <span>Activity Allocation</span>
                                    <span
                                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded font-bold border ${
                                        isBalanced
                                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                                          : diff > 0
                                          ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                                          : 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/30'
                                      }`}
                                      title={
                                        isBalanced
                                          ? 'Shift hours fully allocated'
                                          : diff > 0
                                          ? `${diff}h unallocated`
                                          : `${Math.abs(diff)}h over-allocated`
                                      }
                                    >
                                      {totalAllocated.toFixed(1)}h / {targetShift.toFixed(1)}h
                                    </span>
                                  </div>

                                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5 scrollbar-thin">
                                    {editActivitySplits.map((split, sIdx) => (
                                      <div
                                        key={split.id}
                                        className={`flex flex-col gap-1 p-1.5 rounded-lg border ${
                                          split.chargedBusinessPartnerId
                                            ? 'bg-red-50/70 dark:bg-red-500/10 border-red-300 dark:border-red-500/40'
                                            : 'border-transparent p-0'
                                        }`}
                                      >
                                        <div className="flex items-center gap-1.5">
                                          <div className="flex-1 min-w-0">
                                            <SearchableActivitySelect
                                              value={split.activityCode}
                                              onChange={(code) =>
                                                handleUpdateSplitRow(split.id, 'activityCode', code)
                                              }
                                              options={activityOptions}
                                              placeholder={`Activity #${sIdx + 1}...`}
                                              className="w-full text-xs shadow-2xs"
                                            />
                                          </div>
                                          <div className="flex items-center gap-0.5 flex-shrink-0">
                                            <input
                                              type="number"
                                              step="0.5"
                                              min="0"
                                              max="24"
                                              value={split.hours}
                                              onChange={(e) =>
                                                handleUpdateSplitRow(split.id, 'hours', e.target.value)
                                              }
                                              className="w-14 px-1 py-1 rounded text-xs font-bold font-mono text-center border border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900 focus:outline-none focus:border-blue-500 shadow-2xs"
                                              placeholder="0.0"
                                              title="Hours on this activity"
                                            />
                                            <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-bold">h</span>
                                          </div>
                                          {editActivitySplits.length > 1 && (
                                            <button
                                              type="button"
                                              onClick={() => handleRemoveSplitRow(split.id)}
                                              className="p-1 text-slate-400 dark:text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 rounded transition-colors cursor-pointer flex-shrink-0"
                                              title="Remove this activity split"
                                            >
                                              <Trash2 size={13} />
                                            </button>
                                          )}
                                        </div>
                                        <select
                                          value={split.chargedBusinessPartnerId || ''}
                                          onChange={(e) =>
                                            handleUpdateSplitRow(split.id, 'chargedBusinessPartnerId', e.target.value)
                                          }
                                          className={`w-full px-1.5 py-0.5 rounded border text-[10px] font-semibold focus:outline-none ${
                                            split.chargedBusinessPartnerId
                                              ? 'border-red-400 dark:border-red-500/30 bg-white dark:bg-obsidian-900 text-red-700 dark:text-red-400'
                                              : 'border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-600 dark:text-zinc-300'
                                          }`}
                                        >
                                          <option value="">Company (Normal)</option>
                                          {subcontractors.map((bp) => (
                                            <option key={bp.id} value={bp.id}>
                                              SUB DEDUCT: {bp.name} ({bp.code})
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    ))}
                                  </div>

                                  <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-obsidian-700">
                                    <button
                                      type="button"
                                      onClick={() => handleAddSplitRow()}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 transition-colors cursor-pointer"
                                    >
                                      <Plus size={11} />
                                      <span>Add Activity</span>
                                    </button>

                                    {diff > 0.05 && (
                                      <button
                                        type="button"
                                        onClick={() => handleAddSplitRow(diff)}
                                        className="text-[10px] text-amber-600 dark:text-amber-400 hover:text-amber-700 font-semibold underline cursor-pointer"
                                        title="Click to add split with remaining unallocated hours"
                                      >
                                        +{diff.toFixed(1)}h unallocated
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })()
                          ) : (
                            (() => {
                              const acts = w.activities || [];
                            const hasZidleInActs = acts.some(
                              (a) => a.code === 'ZIDLE' || a.code.toLowerCase().includes('idle')
                            );
                            const effHours = w.effectiveHours ?? w.shiftHours ?? ((w.hours ?? 0) + (w.otHours ?? 0));
                            const totalAllocated = acts.reduce((s, a) => s + (a.hours || 0), 0);
                            const fallbackIdle =
                              !hasZidleInActs && effHours > totalAllocated
                                ? Math.max(0, parseFloat((effHours - totalAllocated).toFixed(2)))
                                : w.idleHours || 0;

                            if (acts.length === 0 && fallbackIdle === 0 && !hasAttendance) {
                              return <span className="text-slate-400 dark:text-zinc-400 text-[11px]">-</span>;
                            }

                            if (acts.length === 0 && (fallbackIdle > 0 || effHours > 0)) {
                              const idleAmount = fallbackIdle > 0 ? fallbackIdle : effHours;
                              return (
                                <div className="flex flex-wrap gap-1 max-w-xs">
                                  <span
                                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 font-semibold"
                                    title="Idle / Unallocated Shift Hours"
                                  >
                                    <Tag size={10} className="text-amber-600 dark:text-amber-400" />
                                    Idle (ZIDLE): {formatHoursDisplay(idleAmount)}
                                  </span>
                                </div>
                              );
                            }

                            return (
                              <div className="flex flex-wrap gap-1 max-w-xs">
                                {acts.map((act, i) => {
                                  const isIdle = act.code === 'ZIDLE' || act.code.toLowerCase().includes('idle');
                                  const isSub = Boolean(act.chargedBusinessPartnerId);
                                  return (
                                    <span
                                      key={i}
                                      className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium border ${
                                        isSub
                                          ? 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40 font-semibold'
                                          : isIdle
                                          ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40 font-semibold'
                                          : 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                                      }`}
                                      title={
                                        isSub
                                          ? `Subcontractor Back-Charge: ${act.chargedBusinessPartnerName || 'Subcontractor'}`
                                          : act.description || (isIdle ? 'Idle / Unallocated Hours' : '')
                                      }
                                    >
                                      <Tag size={10} className={isSub ? 'text-red-600 dark:text-red-400' : isIdle ? 'text-amber-600 dark:text-amber-400' : 'text-blue-500'} />
                                      {isIdle
                                        ? `Idle (${act.code}): ${formatHoursDisplay(act.hours)}`
                                        : `${act.code}: ${formatHoursDisplay(act.hours)}`}
                                      {isSub && (
                                        <span className="ml-0.5 font-bold text-red-700 dark:text-red-400">
                                          [SUB: {act.chargedBusinessPartnerName || 'Deduct'}]
                                        </span>
                                      )}
                                    </span>
                                  );
                                })}
                                {!hasZidleInActs && fallbackIdle > 0 && (
                                  <span
                                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40 font-semibold"
                                    title="Idle / Unallocated Shift Hours"
                                  >
                                    <Tag size={10} className="text-amber-600 dark:text-amber-400" />
                                    Idle (ZIDLE): {formatHoursDisplay(fallbackIdle)}
                                  </span>
                                )}
                              </div>
                            );
                          })()
                        )}
                      </td>

                        {/* STATUS */}
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              w.status === 'approved' || isApprovedView
                                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                                : hasAttendance
                                ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                                : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                            }`}
                          >
                            {w.status === 'approved' || isApprovedView
                              ? 'Approved'
                              : hasAttendance
                              ? 'Done'
                              : 'Absent'}
                          </span>
                        </td>

                        {/* ADMIN INLINE EDIT */}
                        {!isApprovedView && (
                          <td className="py-2.5 px-3 text-center">
                            {isEditingThis ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  disabled={isSavingEdit}
                                  onClick={() => handleSaveEdit(w)}
                                  className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                                  title="Save adjustments"
                                >
                                  {isSavingEdit ? (
                                    <Loader2 size={13} className="animate-spin" />
                                  ) : (
                                    <Check size={13} />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingEdit}
                                  onClick={cancelEditing}
                                  className="p-1 rounded-lg bg-slate-200 dark:bg-obsidian-700 hover:bg-slate-300 dark:hover:bg-obsidian-600 text-slate-700 dark:text-zinc-200 transition-colors cursor-pointer"
                                  title="Cancel"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEditing(w)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 transition-colors cursor-pointer"
                                title="Edit In/Out times for this worker"
                              >
                                <Pencil size={11} />
                                <span>Edit</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── 2. UNIFIED OPERATORS TABLE ─────────────────────────────────────── */}
      {activeTab === 'operators' && (
        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-200 font-semibold">
                  <th className="py-3 px-3.5 min-w-[150px]">Supervisor</th>
                  <th className="py-3 px-3.5 min-w-[150px]">Machine Operator</th>
                  <th className="py-3 px-3 min-w-[140px]">Assigned Machine</th>
                  <th className="py-3 px-3 min-w-[140px]">In / Out Time</th>
                  <th className="py-3 px-3 text-center min-w-[90px]">Total Hours</th>
                  <th className="py-3 px-3">Effective Hours</th>
                  <th className="py-3 px-3">OT Hrs</th>
                  <th className="py-3 px-3 text-right">Status</th>
                  {!isApprovedView && (
                    <th className="py-3 px-3 text-center min-w-[80px]">Admin Edit</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
                {displayedOperators.length === 0 ? (
                  <tr>
                    <td colSpan={!isApprovedView ? 9 : 8} className="py-12 text-center text-slate-400 dark:text-zinc-400">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <HardHat size={28} className="text-slate-300 dark:text-zinc-600" />
                        <span className="font-medium text-slate-600 dark:text-zinc-300">
                          {q || selectedSupervisorId !== 'all'
                            ? 'No machine operators match the selected filters.'
                            : 'No machine operators submitted.'}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  displayedOperators.map((op) => {
                    const rowKey = `${op.supervisorId}_${op.operatorId}`;
                    const isEditingThisOp = editingOperatorKey === rowKey;
                    const preview = isEditingThisOp
                      ? computePreviewHours(editOpInTime, editOpOutTime, parseFloat(editOpAdditionalHours) || 0)
                      : null;
                    const hasAttendance = Boolean(op.inTime && op.outTime);
                    const effectiveVal =
                      op.effectiveHours ?? op.shiftHours ?? ((op.hours ?? 0) + (op.otHours ?? 0));
                    return (
                      <tr
                        key={rowKey}
                        className={isEditingThisOp ? 'bg-blue-50/40 dark:bg-blue-500/10 transition-colors' : 'hover:bg-slate-50/70 dark:hover:bg-obsidian-800/70 transition-colors'}
                      >
                        {/* SUPERVISOR BADGE */}
                        <td className="py-2.5 px-3.5">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-lg bg-violet-100 dark:bg-violet-500/20 border border-violet-200 dark:border-violet-500/30 text-violet-800 dark:text-violet-300 flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-2xs">
                              {op.supervisorName ? op.supervisorName.charAt(0).toUpperCase() : 'S'}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-zinc-50 text-xs truncate max-w-[130px]" title={op.supervisorName}>
                                {op.supervisorName}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono truncate max-w-[130px]">
                                @{op.supervisorUsername}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* OPERATOR DETAILS */}
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-slate-900 dark:text-zinc-50 flex items-center gap-1.5">
                            <span>{op.callingName || op.fullName}</span>
                            {!op.isExternal && (op.daysWorked ?? 0) > 0 && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30">
                                {op.daysWorked === 1 ? '1.0 Day' : `${op.daysWorked} Day`}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                            {op.operatorCode}
                          </div>
                        </td>

                        {/* ASSIGNED MACHINE */}
                        <td className="py-2.5 px-3">
                          {op.assignedEquipmentDisplay && op.assignedEquipmentDisplay !== '—' ? (
                            <div
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                op.assignedEquipmentDisplay.includes('ZXQOPRIDLE')
                                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-500/40'
                                  : 'bg-blue-50 dark:bg-blue-500/10 text-blue-900 dark:text-blue-200 border-blue-200 dark:border-blue-500/30'
                              }`}
                            >
                              <Truck
                                size={12}
                                className={
                                  op.assignedEquipmentDisplay.includes('ZXQOPRIDLE')
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-blue-600 dark:text-blue-400'
                                }
                              />
                              <span>{op.assignedEquipmentDisplay}</span>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-400 dark:text-zinc-400 text-[11px]">
                              <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-obsidian-700" />
                              Unassigned Machine
                            </span>
                          )}
                        </td>

                        {/* IN / OUT TIME */}
                        <td className="py-2.5 px-3 font-mono">
                          {isEditingThisOp ? (
                            <div className="flex flex-col gap-1.5 p-1 bg-blue-50/50 dark:bg-blue-500/10 rounded-lg border border-blue-200/60 dark:border-blue-500/30">
                              <div className="flex items-center gap-1">
                                <TimeInput24
                                  value={editOpInTime}
                                  onChange={(val) => setEditOpInTime(val)}
                                  className="px-1.5 py-0.5 text-xs font-mono font-bold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-blue-500 w-[64px]"
                                  title="In Time (24H)"
                                />
                                <span className="text-slate-400 dark:text-zinc-400 font-bold">–</span>
                                <TimeInput24
                                  value={editOpOutTime}
                                  onChange={(val) => setEditOpOutTime(val)}
                                  className="px-1.5 py-0.5 text-xs font-mono font-bold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-blue-500 w-[64px]"
                                  title="Out Time (24H)"
                                />
                              </div>
                              <div className="flex items-center gap-1.5 pt-1 border-t border-blue-100 dark:border-blue-500/25">
                                <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-semibold whitespace-nowrap">Add Hrs:</span>
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  max="24"
                                  value={editOpAdditionalHours}
                                  onChange={(e) => setEditOpAdditionalHours(e.target.value)}
                                  className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-blue-500 text-center"
                                  title="Additional Shift Hours"
                                />
                              </div>
                            </div>
                          ) : hasAttendance ? (
                            <div>
                              <span className="text-slate-900 dark:text-zinc-50 font-medium">
                                {op.inTime} – {op.outTime}
                              </span>
                              {(op.breakHours ?? 0) > 0 && (
                                <div
                                  className="text-[10px] text-slate-400 dark:text-zinc-400 font-mono flex items-center gap-1 mt-0.5"
                                  title={`Break deducted: ${op.breakHours}h`}
                                >
                                  <span>Break: -{op.breakHours}h</span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold text-[11px]">
                              Not Recorded
                            </span>
                          )}
                        </td>

                        {/* TOTAL HOURS (GROSS) */}
                        <td className="py-2.5 px-3 text-center">
                          {isEditingThisOp && preview ? (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md font-mono font-bold text-xs bg-blue-100 dark:bg-blue-500/20 text-blue-900 dark:text-blue-200 border border-blue-300 dark:border-blue-500/40 shadow-2xs"
                              title={`Total Presence (Gross Out - In): ${formatHoursDisplay(preview.totalHours)}`}
                            >
                              {formatHoursDisplay(preview.totalHours)}
                            </span>
                          ) : (() => {
                            let grossVal = op.totalHours || 0;
                            if (!grossVal && op.inTime && op.outTime) {
                              const [inH, inM] = op.inTime.split(':').map(Number);
                              const [outH, outM] = op.outTime.split(':').map(Number);
                              if (!isNaN(inH) && !isNaN(outH)) {
                                let diff = (outH * 60 + (outM || 0)) - (inH * 60 + (inM || 0));
                                if (diff <= 0) diff += 24 * 60;
                                grossVal = Math.round((diff / 60) * 100) / 100;
                              }
                            }
                            return grossVal > 0 ? (
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-md font-mono font-bold text-xs bg-slate-100 dark:bg-obsidian-800 text-slate-800 dark:text-zinc-100 border border-slate-200 dark:border-obsidian-700 shadow-2xs"
                                title={`Total Presence (Gross Out - In): ${formatHoursDisplay(grossVal)}`}
                              >
                                {formatHoursDisplay(grossVal)}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-zinc-400 font-mono text-xs">-</span>
                            );
                          })()}
                        </td>

                        {/* EFFECTIVE HOURS */}
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-zinc-50">
                          {isEditingThisOp && preview ? (
                            <span className="font-bold text-blue-700 dark:text-blue-400 font-mono">
                              {formatHoursDisplay(preview.effectiveHours)}
                            </span>
                          ) : effectiveVal > 0 ? (
                            <span title={toHhMmTooltip(effectiveVal)}>
                              {formatHoursDisplay(effectiveVal)}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>

                        {/* OT HOURS */}
                        <td className="py-2.5 px-3">
                          {isEditingThisOp && preview ? (
                            preview.otHours > 0 ? (
                              <span className="font-bold text-amber-600 dark:text-amber-400 font-mono">
                                +{formatHoursDisplay(preview.otHours)}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-zinc-400 font-mono">0.0h</span>
                            )
                          ) : (op.otHours ?? 0) > 0 ? (
                            <span className="font-bold text-amber-600 dark:text-amber-400" title={toHhMmTooltip(op.otHours)}>
                              +{formatHoursDisplay(op.otHours)}
                            </span>
                          ) : (op.otHours ?? 0) < 0 ? (
                            <span className="font-bold text-rose-600 dark:text-rose-400" title={toHhMmTooltip(op.otHours)}>
                              {formatHoursDisplay(op.otHours)}
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-zinc-400">0.0h</span>
                          )}
                        </td>

                        {/* STATUS */}
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              op.status === 'approved' || isApprovedView
                                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                                : hasAttendance
                                ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                                : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                            }`}
                          >
                            {op.status === 'approved' || isApprovedView
                              ? 'Approved'
                              : hasAttendance
                              ? 'Done'
                              : 'Absent'}
                          </span>
                        </td>

                        {/* ADMIN EDIT ACTION */}
                        {!isApprovedView && (
                          <td className="py-2.5 px-3 text-center">
                            {isEditingThisOp ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSaveOperatorEdit(op)}
                                  disabled={isSavingOpEdit}
                                  className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 shadow-2xs transition-colors disabled:opacity-50"
                                  title="Save Changes"
                                >
                                  {isSavingOpEdit ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEditingOperator}
                                  disabled={isSavingOpEdit}
                                  className="p-1 rounded bg-slate-200 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-300 dark:hover:bg-obsidian-600 shadow-2xs transition-colors disabled:opacity-50"
                                  title="Cancel"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEditingOperator(op)}
                                disabled={op.status === 'approved'}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                title="Admin edit operator hours"
                              >
                                <Pencil size={11} />
                                <span>Edit</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── 3. UNIFIED PLANT & EQUIPMENT TABLE ─────────────────────────────── */}
      {activeTab === 'equipment' && (
        <div className="bg-white dark:bg-obsidian-900 rounded-2xl border border-slate-200 dark:border-obsidian-700 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 text-slate-700 dark:text-zinc-200 font-semibold">
                  <th className="py-3 px-3.5 min-w-[150px]">Supervisor</th>
                  <th className="py-3 px-3.5 min-w-[150px]">Equipment / Machine</th>
                  <th className="py-3 px-3">Condition</th>
                  <th className="py-3 px-3">Logged Usage</th>
                  <th className="py-3 px-3">Meters</th>
                  <th className="py-3 px-3">Fuel (L)</th>
                  <th className="py-3 px-3 min-w-[290px]">Activities Worked</th>
                  <th className="py-3 px-3 text-right">Status</th>
                  {!isApprovedView && (
                    <th className="py-3 px-3 text-center min-w-[80px]">Admin Edit</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
                {displayedEquipment.length === 0 ? (
                  <tr>
                    <td colSpan={!isApprovedView ? 9 : 8} className="py-12 text-center text-slate-400 dark:text-zinc-400">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <Truck size={28} className="text-slate-300 dark:text-zinc-600" />
                        <span className="font-medium text-slate-600 dark:text-zinc-300">
                          {q || selectedSupervisorId !== 'all'
                            ? 'No plant & equipment match the selected filters.'
                            : 'No plant & equipment logged.'}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  displayedEquipment.map((eq) => {
                    const rowKey = `${eq.supervisorId}_${eq.equipmentId}`;
                    const isEditingThisEq = editingEquipmentKey === rowKey;
                    const isWorking = eq.condition === 'WORKING';
                    const isBreakdown = eq.condition === 'BREAKDOWN';
                    const isLogged = eq.netHours > 0 || eq.loggedQuantity > 0;
                    return (
                      <tr
                        key={rowKey}
                        className={isEditingThisEq ? 'bg-amber-50/40 dark:bg-amber-500/10 transition-colors' : 'hover:bg-slate-50/70 dark:hover:bg-obsidian-800/70 transition-colors'}
                      >
                        {/* SUPERVISOR BADGE */}
                        <td className="py-2.5 px-3.5">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-lg bg-amber-100 dark:bg-amber-500/20 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-2xs">
                              {eq.supervisorName ? eq.supervisorName.charAt(0).toUpperCase() : 'S'}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-zinc-50 text-xs truncate max-w-[130px]" title={eq.supervisorName}>
                                {eq.supervisorName}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono truncate max-w-[130px]">
                                @{eq.supervisorUsername}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* EQUIPMENT DETAILS */}
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-slate-900 dark:text-zinc-50">
                            {eq.equipmentName}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400 font-mono">
                            <span>{eq.equipmentCode}</span>
                            {eq.magaNo && <span>• {eq.magaNo}</span>}
                          </div>
                        </td>

                        {/* CONDITION */}
                        <td className="py-2.5 px-3">
                          {isEditingThisEq ? (
                            <select
                              value={editEqCondition}
                              onChange={(e) => setEditEqCondition(e.target.value)}
                              className="px-2 py-1 text-[11px] font-bold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-amber-500 shadow-2xs"
                            >
                              <option value="WORKING">WORKING</option>
                              <option value="BREAKDOWN">BREAKDOWN</option>
                              <option value="STANDBY">STANDBY</option>
                              <option value="IDLE">IDLE</option>
                              <option value="DRY">DRY</option>
                            </select>
                          ) : (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                isWorking
                                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                                  : isBreakdown
                                  ? 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400 border-red-200 dark:border-red-500/30'
                                  : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                              }`}
                            >
                              {eq.condition || 'DRY'}
                            </span>
                          )}
                        </td>

                        {/* LOGGED USAGE */}
                        <td className="py-2.5 px-3">
                          {isEditingThisEq ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={editEqNetHours}
                                onChange={(e) => setEditEqNetHours(e.target.value)}
                                className="w-20 px-1.5 py-0.5 text-xs font-mono font-bold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-amber-500 text-center"
                                title={`Logged Usage (${formatEqUnitLabel(eq.primaryUnit)})`}
                              />
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                                {formatEqUnitLabel(eq.primaryUnit)}
                              </span>
                            </div>
                          ) : (() => {
                            const unitUpper = (eq.primaryUnit || 'hrs').toUpperCase();
                            const splitsSum = eq.splits && eq.splits.length > 0
                              ? roundEq5(eq.splits.reduce((s, a) => s + (Number(a.utilization) || 0), 0))
                              : 0;
                            const effectiveQty = splitsSum > 0 ? splitsSum : roundEq5(eq.loggedQuantity ?? 0);
                            if (unitUpper === 'HRS' || unitUpper === 'HR') {
                              const hrs = effectiveQty > 0 ? effectiveQty : roundEq5(eq.netHours || eq.workingHours || 0);
                              return (
                                <>
                                  <div className="font-semibold text-slate-900 dark:text-zinc-50">{formatEqDecimal(hrs)} Hrs</div>
                                  <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-mono">Unit: HRS</span>
                                </>
                              );
                            }
                            if (unitUpper === 'MTH') {
                              return (
                                <>
                                  <div className="font-semibold text-slate-900 dark:text-zinc-50">{formatEqDecimal(effectiveQty)} mth</div>
                                  <span className="text-[10px] text-violet-600 dark:text-violet-400 font-medium">Monthly Hire (mth)</span>
                                </>
                              );
                            }
                            if (unitUpper === 'DAYS' || unitUpper === 'DAY') {
                              return (
                                <>
                                  <div className="font-semibold text-slate-900 dark:text-zinc-50">{formatEqDecimal(effectiveQty)} Day{effectiveQty === 1 ? '' : 's'}</div>
                                  <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-mono">Unit: DAY</span>
                                </>
                              );
                            }
                            if (unitUpper === 'TON' || unitUpper === 'TONS' || unitUpper === 'TONNE' || unitUpper === 'TONNES') {
                              return (
                                <>
                                  <div className="font-semibold text-slate-900 dark:text-zinc-50">{formatEqDecimal(effectiveQty)} ton</div>
                                  <span className="text-[10px] text-teal-600 dark:text-teal-400 font-mono">Unit: TON</span>
                                </>
                              );
                            }
                            if (unitUpper === 'TRI' || unitUpper === 'TRIP' || unitUpper === 'TRIPS') {
                              return (
                                <>
                                  <div className="font-semibold text-slate-900 dark:text-zinc-50">{formatEqDecimal(effectiveQty)} Trip{effectiveQty === 1 ? '' : 's'}</div>
                                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-mono">Unit: TRIP</span>
                                </>
                              );
                            }
                            return (
                              <>
                                <div className="font-semibold text-slate-900 dark:text-zinc-50">{formatEqDecimal(effectiveQty)} {formatEqUnitLabel(eq.primaryUnit)}</div>
                                <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-mono">Unit: {unitUpper}</span>
                              </>
                            );
                          })()}
                        </td>

                        {/* METERS */}
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          {isEditingThisEq ? (
                            <div className="flex items-center gap-1 font-mono text-[11px]">
                              <input
                                type="number"
                                step="1"
                                min="0"
                                value={editEqInitialMeter}
                                onChange={(e) => {
                                  setEditEqInitialMeter(e.target.value);
                                  const init = parseFloat(e.target.value) || 0;
                                  const fin = parseFloat(editEqFinalMeter) || 0;
                                  if (fin > init) {
                                    setEditEqNetHours(String(parseFloat((fin - init).toFixed(2))));
                                  }
                                }}
                                placeholder="Init"
                                className="w-14 px-1 py-0.5 text-xs font-mono bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-amber-500 text-center"
                                title="Initial Meter"
                              />
                              <span className="text-slate-400 dark:text-zinc-400">–</span>
                              <input
                                type="number"
                                step="1"
                                min="0"
                                value={editEqFinalMeter}
                                onChange={(e) => {
                                  setEditEqFinalMeter(e.target.value);
                                  const fin = parseFloat(e.target.value) || 0;
                                  const init = parseFloat(editEqInitialMeter) || 0;
                                  if (fin > init) {
                                    setEditEqNetHours(String(parseFloat((fin - init).toFixed(2))));
                                  }
                                }}
                                placeholder="Final"
                                className="w-14 px-1 py-0.5 text-xs font-mono bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-amber-500 text-center"
                                title="Final Meter"
                              />
                            </div>
                          ) : eq.initialMeter > 0 || eq.finalMeter > 0 ? (
                            <div className="flex items-center gap-1 text-slate-700 dark:text-zinc-200">
                              <Gauge size={12} className="text-slate-400 dark:text-zinc-400" />
                              <span>{eq.initialMeter} – {eq.finalMeter}</span>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-zinc-400">-</span>
                          )}
                        </td>

                        {/* FUEL */}
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-zinc-50">
                          {isEditingThisEq ? (
                            <div className="flex items-center gap-1 font-mono text-[11px]">
                              <input
                                type="number"
                                step="1"
                                min="0"
                                value={editEqFuelLiters}
                                onChange={(e) => setEditEqFuelLiters(e.target.value)}
                                className="w-14 px-1 py-0.5 text-xs font-mono font-bold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-amber-500 text-center"
                                title="Fuel Liters"
                              />
                              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">L</span>
                            </div>
                          ) : eq.fuelLiters > 0 ? (
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                              <Fuel size={12} />
                              <span>{eq.fuelLiters} L</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-zinc-400">0 L</span>
                          )}
                        </td>

                        {/* ACTIVITIES */}
                        <td className="py-2.5 px-3">
                          {isEditingThisEq ? (
                            <div className="space-y-1.5 py-1">
                              {editEqSplits.map((sp) => (
                                <div key={sp.id} className="flex items-center gap-1.5">
                                  <div className="w-[180px]">
                                    <SearchableActivitySelect
                                      value={sp.activityCode}
                                      options={activityOptions}
                                      onChange={(newCode) => handleUpdateEqSplitRow(sp.id, 'activityCode', newCode)}
                                      placeholder="Activity..."
                                      className="w-full text-xs shadow-2xs"
                                    />
                                  </div>
                                  <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={sp.hours}
                                    onChange={(e) => handleUpdateEqSplitRow(sp.id, 'hours', e.target.value)}
                                    className="w-20 px-1 py-1 text-xs font-mono font-semibold bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 rounded focus:ring-1 focus:ring-amber-500 text-center"
                                    placeholder={formatEqUnitLabel(eq.primaryUnit)}
                                    title={`Utilization (${formatEqUnitLabel(eq.primaryUnit)}) — up to 5 decimals`}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveEqSplitRow(sp.id)}
                                    className="p-1 text-slate-400 dark:text-zinc-400 hover:text-rose-600 rounded transition-colors"
                                    title="Remove activity row"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              ))}
                              <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-obsidian-700">
                                <button
                                  type="button"
                                  onClick={() => handleAddEqSplitRow()}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-900 transition-colors"
                                >
                                  <Plus size={12} />
                                  <span>Add Split</span>
                                </button>
                                {(() => {
                                  const unitLbl = formatEqUnitLabel(eq.primaryUnit);
                                  const sum = roundEq5(editEqSplits.reduce((acc, s) => acc + (parseFloat(s.hours) || 0), 0));
                                  const netVal = roundEq5(parseFloat(editEqNetHours) || 0);
                                  const isMismatch = Math.abs(sum - netVal) > 0.00001 && netVal > 0;
                                  return (
                                    <span
                                      className={`text-[10px] font-mono font-bold ${
                                        isMismatch ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                                      }`}
                                      title={isMismatch ? `Split total (${formatEqDecimal(sum)} ${unitLbl}) differs from logged usage (${formatEqDecimal(netVal)} ${unitLbl})` : `Split sum matches logged usage (${formatEqDecimal(sum)} ${unitLbl})`}
                                    >
                                      Σ {formatEqDecimal(sum)} / {formatEqDecimal(netVal)} {unitLbl}
                                    </span>
                                  );
                                })()}
                              </div>
                            </div>
                          ) : eq.splits && eq.splits.length > 0 ? (
                            <div className="flex flex-wrap gap-1 max-w-xs">
                              {eq.splits.map((act, i) => (
                                <span
                                  key={i}
                                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30"
                                  title={act.activityDesc}
                                >
                                  <Tag size={10} />
                                  {act.activityCode}: {formatEqDecimal(act.utilization)} {act.unit}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-zinc-400 text-[11px]">-</span>
                          )}
                        </td>

                        {/* STATUS */}
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              eq.status === 'approved' || isApprovedView
                                ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30'
                                : isLogged
                                ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
                                : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30'
                            }`}
                          >
                            {eq.status === 'approved' || isApprovedView ? 'Approved' : 'Logged'}
                          </span>
                        </td>

                        {/* ADMIN EDIT ACTION */}
                        {!isApprovedView && (
                          <td className="py-2.5 px-3 text-center">
                            {isEditingThisEq ? (
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSaveEquipmentEdit(eq)}
                                  disabled={isSavingEqEdit}
                                  className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 shadow-2xs transition-colors disabled:opacity-50"
                                  title="Save Changes"
                                >
                                  {isSavingEqEdit ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEditingEquipment}
                                  disabled={isSavingEqEdit}
                                  className="p-1 rounded bg-slate-200 dark:bg-obsidian-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-300 dark:hover:bg-obsidian-600 shadow-2xs transition-colors disabled:opacity-50"
                                  title="Cancel"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEditingEquipment(eq)}
                                disabled={eq.status === 'approved'}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-200 dark:border-amber-500/30 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                title="Admin edit equipment log"
                              >
                                <Pencil size={11} />
                                <span>Edit</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
