/**
 * EquipmentForm.tsx — Site Admin Add/Edit form for internal & external hired equipment.
 *
 * Supports:
 * - Switching between Internal (Maga fleet) and External / Hired (linked to a Business Partner)
 * - Selecting an existing corporate/site BP OR opening Quick BP Registration inline
 * - Live debounced Global Equipment duplicate check to prevent duplicate vehicle/code entries
 *   and allow 1-click enrollment of idle Corporate Master units
 * - Canonical Unit Master lookup from /api/corporate/units with safe fallback options
 *
 * Mount with `key={equipment?.id ?? 'new'}` so switching records resets state cleanly.
 */
import { useState, useEffect, useMemo, type FormEvent } from 'react';
import {
  Building2,
  Truck,
  Plus,
  AlertTriangle,
  ArrowRight,
  Loader2,
  CheckCircle2,
  X,
} from 'lucide-react';
import api from '../../../config/api';
import SearchablePartnerSelect, {
  type PartnerSelectOption,
} from '../../../components/SearchablePartnerSelect';
import Input from '../../../components/Input';
import Select from '../../../components/Select';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';
import {
  checkDuplicate,
  type DuplicateEquipmentMatch,
  type Equipment,
  type EquipmentFormData,
} from '../services/equipmentService';

interface Props {
  equipment?: Equipment | null;
  partners: PartnerSelectOption[];
  isLoadingPartners?: boolean;
  /** Controlled BP selection so newly registered BPs from the sibling modal auto-select here. */
  selectedPartnerId: string;
  onSelectedPartnerChange: (partnerId: string) => void;
  onOpenQuickBp: () => void;
  onSave: (data: EquipmentFormData) => Promise<void>;
  onDeactivate?: (id: string) => Promise<void>;
  onCancel: () => void;
}

interface UnitOption {
  code: string;
  name: string;
}

const FALLBACK_UNITS: UnitOption[] = [
  { code: 'Hrs', name: 'Operating Hours' },
  { code: 'Days', name: 'Day / Shift Rate' },
  { code: 'mth', name: 'Monthly / Service Meter Hours' },
  { code: 'km', name: 'Mileage / Kilometers' },
  { code: 'EX.hrs', name: 'Extra / OT Hours' },
  { code: 'm2', name: 'Work Area (Sq. Meters)' },
  { code: 'ton', name: 'Metric Tonne Capacity' },
  { code: 'tri', name: 'Trip' },
];

const EQUIPMENT_TYPE_SUGGESTIONS = [
  'Tipper Truck',
  'Excavator',
  'Backhoe Loader',
  'Dump Truck',
  'Bowser',
  'Concrete Mixer',
  'Transit Mixer',
  'Mobile Crane',
  'Tower Crane',
  'Roller / Compactor',
  'Generator',
  'Air Compressor',
  'Boom Lift',
  'Prime Mover / Low Bed',
  'Van / Crew Cab',
  'Tractor',
  'Heavy Machinery',
];

function matchCanonicalUnit(raw: string | undefined | null, units: UnitOption[]): string {
  const cleaned = (raw || '').trim();
  if (!cleaned) return units.find((u) => u.code.toLowerCase() === 'hrs')?.code ?? 'Hrs';
  const found = units.find((u) => u.code.toLowerCase() === cleaned.toLowerCase());
  return found ? found.code : cleaned;
}

export default function EquipmentForm({
  equipment,
  partners,
  isLoadingPartners = false,
  selectedPartnerId,
  onSelectedPartnerChange,
  onOpenQuickBp,
  onSave,
  onDeactivate,
  onCancel,
}: Props) {
  const isEditing = Boolean(equipment);

  const [ownership, setOwnership] = useState<'internal' | 'external'>(() =>
    equipment
      ? equipment.ownerPartnerId || equipment.businessPartnerId
        ? 'external'
        : 'internal'
      : 'external'
  );
  const [vehicleNo, setVehicleNo] = useState(equipment ? equipment.vehicleNo || equipment.code || '' : '');
  const [code, setCode] = useState(equipment ? equipment.magaNo || equipment.code || '' : '');
  const [name, setName] = useState(equipment?.name || '');
  const [type, setType] = useState(equipment?.type || '');
  const [condition, setCondition] = useState<'DRY' | 'WET'>(equipment?.condition === 'WET' ? 'WET' : 'DRY');
  const [costRate, setCostRate] = useState<string>(
    equipment && equipment.costRate !== undefined && equipment.costRate !== null
      ? String(equipment.costRate)
      : ''
  );
  const [primaryUnit, setPrimaryUnit] = useState<string>(equipment?.primaryUnit || 'Hrs');
  const [units, setUnits] = useState<UnitOption[]>(FALLBACK_UNITS);

  // Selected existing corporate equipment when enrolling via duplicate guard
  const [linkedCorpEquipment, setLinkedCorpEquipment] = useState<DuplicateEquipmentMatch | null>(null);
  const [dupMatches, setDupMatches] = useState<DuplicateEquipmentMatch[]>([]);
  const [isCheckingDup, setIsCheckingDup] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load canonical unit master once so site-registered equipment matches HQ casing
  useEffect(() => {
    let cancelled = false;
    api
      .get('/corporate/units')
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res.data?.items)
          ? (res.data.items as Array<{ code?: string; name?: string }>)
          : [];
        if (rows.length > 0) {
          setUnits(
            rows
              .filter((u): u is { code: string; name?: string } => Boolean(u.code))
              .map((u) => ({
                code: String(u.code),
                name: String(u.name || u.code),
              }))
          );
        }
      })
      .catch(() => {
        // Fallback units already populated
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const shouldCheckDuplicate =
    !isEditing &&
    !linkedCorpEquipment &&
    (code.trim().length >= 2 || vehicleNo.trim().length >= 2);

  // Live debounced duplicate check while creating a new equipment record
  useEffect(() => {
    if (!shouldCheckDuplicate) return;
    const cleanCode = code.trim();
    const cleanVehicle = vehicleNo.trim();

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsCheckingDup(true);
      try {
        const matches = await checkDuplicate({
          code: cleanCode,
          vehicleNo: cleanVehicle,
        });
        if (!cancelled) setDupMatches(matches);
      } finally {
        if (!cancelled) setIsCheckingDup(false);
      }
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [shouldCheckDuplicate, code, vehicleNo]);

  const effectivePrimaryUnit = useMemo(
    () => matchCanonicalUnit(primaryUnit, units),
    [primaryUnit, units]
  );

  const visibleDupMatches = shouldCheckDuplicate ? dupMatches : [];

  const blockingMatch = useMemo(
    () => visibleDupMatches.find((m) => m.matchState === 'SAME_SITE' || m.matchState === 'OTHER_SITE'),
    [visibleDupMatches]
  );

  const unitOptionsWithCurrent = useMemo(() => {
    const exists = units.some((u) => u.code.toLowerCase() === effectivePrimaryUnit.toLowerCase());
    return exists ? units : [{ code: effectivePrimaryUnit, name: effectivePrimaryUnit }, ...units];
  }, [units, effectivePrimaryUnit]);

  const handleSelectExistingCorporate = (match: DuplicateEquipmentMatch) => {
    setLinkedCorpEquipment(match);
    setCode(match.code);
    setVehicleNo(match.vehicleNo || match.code);
    setName(match.name || '');
    setType(match.type || '');
    setCondition(match.condition === 'WET' ? 'WET' : 'DRY');
    setPrimaryUnit(matchCanonicalUnit(match.primaryUnit, units));
    setCostRate(match.costRate > 0 ? String(match.costRate) : '');
    if (match.businessPartnerId) {
      setOwnership('external');
      onSelectedPartnerChange(match.businessPartnerId);
    } else {
      setOwnership('internal');
      onSelectedPartnerChange('');
    }
    setDupMatches([]);
    setError(null);
  };

  const handleClearLinkedCorporate = () => {
    setLinkedCorpEquipment(null);
  };

  const handleOwnershipChange = (next: 'internal' | 'external') => {
    setOwnership(next);
    setError(null);
    if (next === 'internal') {
      onSelectedPartnerChange('');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanVehicle = vehicleNo.trim().toUpperCase();
    const cleanCode = (code.trim() || cleanVehicle).toUpperCase();
    const cleanName = name.trim();

    if (ownership === 'external' && !selectedPartnerId) {
      setError('Please select a Business Partner or click "+ Register New BP" for external/hired equipment.');
      return;
    }

    if (!cleanCode && !cleanVehicle) {
      setError('Please enter a Vehicle / Registration Number or Equipment Code.');
      return;
    }

    if (!cleanName) {
      setError('Equipment Description / Name is required.');
      return;
    }

    if (blockingMatch) {
      setError(
        blockingMatch.matchState === 'SAME_SITE'
          ? `Equipment ${blockingMatch.code} is already enrolled on this site.`
          : `Equipment ${blockingMatch.code} is currently active at project ${blockingMatch.activeProject?.projectCode || ''}. Request an Equipment Transfer from Head Office.`
      );
      return;
    }

    const numericCost = costRate.trim() !== '' ? Number(costRate) : 0;
    if (!Number.isFinite(numericCost) || numericCost < 0) {
      setError('Cost Rate must be a valid non-negative number.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave({
        ...(linkedCorpEquipment ? { corporateEquipmentId: linkedCorpEquipment.id } : {}),
        code: cleanCode,
        vehicleNo: cleanVehicle || cleanCode,
        magaNo: code.trim() ? code.trim().toUpperCase() : cleanCode,
        name: cleanName,
        type: type.trim() || undefined,
        condition,
        costRate: numericCost,
        primaryUnit: effectivePrimaryUnit,
        businessPartnerId: ownership === 'external' ? selectedPartnerId : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save equipment');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={error} />

      {/* ── 1. Ownership & Business Partner Selection ── */}
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 uppercase tracking-wide flex items-center gap-1.5">
            <Truck size={14} className="text-blue-600 dark:text-blue-400" />
            <span>1. Ownership / Supplier</span>
          </span>
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            External vehicles must link to a BP
          </span>
        </div>

        {/* Segmented Ownership Toggle (44px+ touch targets) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleOwnershipChange('external')}
            className={[
              'min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer',
              ownership === 'external'
                ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-500 dark:border-blue-400 text-blue-900 dark:text-blue-200 shadow-2xs'
                : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-obsidian-600',
            ].join(' ')}
          >
            <Building2 size={14} className={ownership === 'external' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'} />
            <span>External / Hired (BP)</span>
          </button>

          <button
            type="button"
            onClick={() => handleOwnershipChange('internal')}
            className={[
              'min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer',
              ownership === 'internal'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500 dark:border-emerald-400 text-emerald-900 dark:text-emerald-200 shadow-2xs'
                : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-obsidian-600',
            ].join(' ')}
          >
            <Truck size={14} className={ownership === 'internal' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'} />
            <span>Internal (Maga Own)</span>
          </button>
        </div>

        {/* Business Partner Picker + Inline Quick Register */}
        {ownership === 'external' && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                Owner Business Partner <span className="text-red-500">*</span>
              </label>
              <button
                type="button"
                id="equip-quick-register-bp-btn"
                onClick={onOpenQuickBp}
                className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Plus size={13} />
                <span>Register New BP</span>
              </button>
            </div>

            <SearchablePartnerSelect
              value={selectedPartnerId}
              onChange={(bpId) => {
                onSelectedPartnerChange(bpId);
                setError(null);
              }}
              options={partners}
              disabled={isLoadingPartners}
              placeholder={
                isLoadingPartners
                  ? 'Loading Business Partners…'
                  : 'Search & select owner BP (or click Register New BP)…'
              }
            />

            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              New supplier arrived at gate? Click <strong>Register New BP</strong> to save them immediately with a <code className="font-mono font-semibold">BP-TMP</code> code and auto-select here.
            </p>
          </div>
        )}
      </div>

      {/* Linked Existing Corporate Equipment Pill */}
      {linkedCorpEquipment && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="truncate">
              Enrolling existing corporate record{' '}
              <strong className="font-mono">{linkedCorpEquipment.code}</strong> ({linkedCorpEquipment.name})
            </span>
          </div>
          <button
            type="button"
            onClick={handleClearLinkedCorporate}
            aria-label="Unlink existing corporate equipment"
            className="p-1 rounded-md text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── 2. Vehicle / Equipment Identification ── */}
      <div className="space-y-3">
        <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 uppercase tracking-wide block">
          2. Equipment Details
        </span>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="relative">
            <Input
              id="equip-vehicle-no"
              label="Vehicle"
              required
              type="text"
              value={vehicleNo}
              onChange={(e) => {
                setVehicleNo(e.target.value.toUpperCase());
                setError(null);
              }}
              className="font-mono uppercase font-semibold"
              placeholder="e.g. WP-LD-4821"
            />
            {isCheckingDup && shouldCheckDuplicate && (
              <Loader2
                size={13}
                className="animate-spin text-blue-500 absolute right-3 top-[34px] pointer-events-none"
              />
            )}
          </div>

          <Input
            id="equip-code"
            label="Equipment Code / Maga No"
            type="text"
            value={code}
            disabled={isEditing || Boolean(linkedCorpEquipment)}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setError(null);
            }}
            className={[
              'font-mono uppercase',
              isEditing || linkedCorpEquipment ? 'opacity-70 cursor-not-allowed' : '',
            ].join(' ')}
            placeholder={vehicleNo.trim() ? `Auto: ${vehicleNo.trim().toUpperCase()}` : 'Optional (uses Vehicle No)'}
          />
        </div>

        {/* Live Corporate Master Duplicate Guard */}
        {visibleDupMatches.length > 0 && (
          <div
            className={[
              'p-3.5 rounded-2xl border space-y-2',
              blockingMatch
                ? 'border-red-200 dark:border-red-500/35 bg-red-50/80 dark:bg-red-500/10'
                : 'border-amber-200 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10',
            ].join(' ')}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <AlertTriangle
                size={14}
                className={blockingMatch ? 'text-red-600 dark:text-red-400 shrink-0' : 'text-amber-600 dark:text-amber-400 shrink-0'}
              />
              <span className={blockingMatch ? 'text-red-900 dark:text-red-200' : 'text-amber-900 dark:text-amber-200'}>
                {blockingMatch
                  ? 'Matching Equipment Already Active'
                  : 'Existing Equipment Found in Corporate Master'}
              </span>
            </div>

            <div className="space-y-1.5">
              {visibleDupMatches.map((m) => (
                <div
                  key={m.id}
                  className="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-slate-900 dark:text-zinc-50 bg-slate-100 dark:bg-obsidian-800 px-1.5 py-0.5 rounded text-[11px]">
                        {m.code}
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-zinc-100 truncate">
                        {m.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                      {m.vehicleNo ? `Reg: ${m.vehicleNo}` : ''}
                      {m.businessPartnerName ? ` · BP: ${m.businessPartnerName}` : ' · Internal'}
                      {m.matchState === 'SAME_SITE' && ' · Already on this site'}
                      {m.matchState === 'OTHER_SITE' &&
                        ` · Active at ${m.activeProject?.projectCode || 'another site'} (request transfer)`}
                    </div>
                  </div>
                  {m.matchState === 'AVAILABLE' && (
                    <button
                      type="button"
                      onClick={() => handleSelectExistingCorporate(m)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      <span>Use Existing</span>
                      <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <Input
          id="equip-name"
          label="Description / Equipment Name"
          required
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Isuzu 10 Cube Tipper Truck / CAT 320D Excavator"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Input
              id="equip-type"
              label="Category / Type (Optional)"
              type="text"
              list="equip-type-suggestions"
              value={type}
              onChange={(e) => setType(e.target.value)}
              placeholder="e.g. Tipper Truck, Excavator"
            />
            <datalist id="equip-type-suggestions">
              {EQUIPMENT_TYPE_SUGGESTIONS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>

          <Select
            id="equip-condition"
            label="Condition (DRY / WET)"
            value={condition}
            onChange={(e) => setCondition(e.target.value as 'DRY' | 'WET')}
          >
            <option value="DRY">DRY (Without Fuel / Machine Only)</option>
            <option value="WET">WET (With Fuel &amp; Operator)</option>
          </Select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            id="equip-primary-unit"
            label="Primary Billing Unit"
            value={effectivePrimaryUnit}
            onChange={(e) => setPrimaryUnit(e.target.value)}
          >
            {unitOptionsWithCurrent.map((u) => (
              <option key={u.code} value={u.code}>
                {u.code} — {u.name}
              </option>
            ))}
          </Select>

          <Input
            id="equip-cost-rate"
            label="Cost Rate (LKR)"
            type="number"
            step="0.01"
            min="0"
            value={costRate}
            onChange={(e) => setCostRate(e.target.value)}
            className="font-mono"
            placeholder="e.g. 4500.00"
          />
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-obsidian-700">
        <div>
          {equipment && equipment.status === 'active' && onDeactivate && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onDeactivate(equipment.id)}
              disabled={isSaving}
            >
              Deactivate
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" onClick={onCancel} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={isSaving || Boolean(blockingMatch)}
            isLoading={isSaving}
            loadingText="Saving…"
          >
            {equipment
              ? 'Save Changes'
              : linkedCorpEquipment
                ? 'Enroll Equipment'
                : 'Register Equipment'}
          </Button>
        </div>
      </div>
    </form>
  );
}
