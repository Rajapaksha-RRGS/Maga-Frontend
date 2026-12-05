/**
 * EquipmentForm.tsx — Add/edit form for equipment with primary unit + available units.
 */
import { useState, useEffect, type FormEvent } from 'react';
import type { Equipment, EquipmentFormData } from '../services/equipmentService';
import Input from '../../../components/Input';
import Select from '../../../components/Select';
import Button from '../../../components/Button';
import FormErrorBanner from '../../../components/FormErrorBanner';

interface Props {
  equipment?: Equipment | null;
  onSave: (data: EquipmentFormData) => Promise<void>;
  onDeactivate?: (id: string) => Promise<void>;
  onCancel: () => void;
}

const ALL_RATING_UNITS = [
  { code: 'mth',    label: 'mth – Service Meter Hours',   icon: '⚙️' },
  { code: 'km',     label: 'km – Mileage / Kilometers',   icon: '🚗' },
  { code: 'Days',   label: 'Days – Day / Shift Rate',     icon: '📅' },
  { code: 'Hrs',    label: 'Hrs – Operating Hours',       icon: '⏱️' },
  { code: 'EX.hrs', label: 'EX.hrs – Extra / OT Hours',  icon: '⚡' },
  { code: 'm2',     label: 'm² – Work Area (Sq. Meters)', icon: '📐' },
] as const;

export default function EquipmentForm({ equipment, onSave, onDeactivate, onCancel }: Props) {
  const [code, setCode] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [magaNo, setMagaNo] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [condition, setCondition] = useState<'DRY' | 'WET'>('DRY');
  const [costRate, setCostRate] = useState<string>('');
  const [primaryUnit, setPrimaryUnit] = useState<string>('mth');
  const [availableUnits, setAvailableUnits] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (equipment) {
      setCode(equipment.code || '');
      setVehicleNo(equipment.vehicleNo || equipment.code || '');
      setMagaNo(equipment.magaNo || '');
      setName(equipment.name);
      setType(equipment.type || '');
      setCondition(equipment.condition || 'DRY');
      setCostRate(equipment.costRate !== undefined && equipment.costRate !== null ? String(equipment.costRate) : '');
      setPrimaryUnit(equipment.primaryUnit || 'mth');
      setAvailableUnits(Array.isArray(equipment.availableUnits) && equipment.availableUnits.length > 0
        ? equipment.availableUnits
        : []);
    } else {
      setCode('');
      setVehicleNo('');
      setMagaNo('');
      setName('');
      setType('');
      setCondition('DRY');
      setCostRate('');
      setPrimaryUnit('mth');
      setAvailableUnits([]);
    }
  }, [equipment]);

  const toggleUnit = (unitCode: string) => {
    // Primary unit is always implicitly included — don't toggle it off
    if (unitCode === primaryUnit) return;
    setAvailableUnits((prev) =>
      prev.includes(unitCode) ? prev.filter((u) => u !== unitCode) : [...prev, unitCode]
    );
  };

  const handleChangePrimaryUnit = (newPrimary: string) => {
    setPrimaryUnit(newPrimary);
    // Ensure primary unit is removed from available list (it's always available by definition)
    setAvailableUnits((prev) => prev.filter((u) => u !== newPrimary));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setIsSaving(true);
    setError(null);
    try {
      await onSave({
        code: code.trim().toUpperCase(),
        vehicleNo: vehicleNo.trim() || code.trim().toUpperCase(),
        magaNo: magaNo.trim() || undefined,
        name: name.trim(),
        type: type.trim(),
        condition,
        costRate: costRate.trim() ? Number(costRate) : 0,
        primaryUnit,
        // Save the additional units (excluding primary which is always available)
        availableUnits: availableUnits.filter((u) => u !== primaryUnit),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save equipment');
    } finally {
      setIsSaving(false);
    }
  };

  // Units available for additional selection (excluding primary)
  const additionalUnitOptions = ALL_RATING_UNITS.filter((u) => u.code !== primaryUnit);

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <FormErrorBanner message={error} />

      <Input
        id="equip-code"
        label="Code / ID"
        required
        type="text"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="font-mono uppercase"
        placeholder="e.g. MACM0075"
      />

      {/* Vehicle No & Maga No (Dual ERP Identification) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          id="equip-vehicle-no"
          label="Vehicle No (වාහන අංකය)"
          type="text"
          value={vehicleNo}
          onChange={(e) => setVehicleNo(e.target.value)}
          className="font-mono"
          placeholder="e.g. PC-3450"
        />
        <Input
          id="equip-maga-no"
          label="Maga No (ERP Master)"
          type="text"
          value={magaNo}
          onChange={(e) => setMagaNo(e.target.value)}
          className="font-mono"
          placeholder="e.g. XQ0002932"
        />
      </div>

      <Input
        id="equip-name"
        label="Description / Name"
        required
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. CAT 320D Excavator"
      />

      {/* Type & Condition */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          id="equip-type"
          label="Type"
          type="text"
          value={type}
          onChange={(e) => setType(e.target.value)}
          placeholder="e.g. Heavy machinery"
        />
        <Select
          id="equip-condition"
          label="Condition (DRY / WET)"
          value={condition}
          onChange={(e) => setCondition(e.target.value as 'DRY' | 'WET')}
        >
          <option value="DRY">DRY (Without Fuel / Machine Only)</option>
          <option value="WET">WET (With Fuel & Operator)</option>
        </Select>
      </div>

      <Input
        id="equip-cost-rate"
        label="Cost Rate (LKR)"
        type="number"
        step="0.01"
        min="0"
        value={costRate}
        onChange={(e) => setCostRate(e.target.value)}
        className="font-mono"
        placeholder="e.g. 1500.00"
      />

      {/* ── Primary Unit Selector ── */}
      <div className="flex flex-col gap-2 p-3.5 rounded-xl bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 uppercase tracking-wider">
            ⚙️ Primary Rating Unit
          </label>
          <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
            Card opens on this unit
          </span>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
          The supervisor's card will pre-select this unit when it opens.
        </p>
        <div className="grid grid-cols-1 gap-1.5">
          {ALL_RATING_UNITS.map((unit) => (
            <label
              key={unit.code}
              className={[
                'flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg border transition-all text-sm',
                primaryUnit === unit.code
                  ? 'bg-emerald-600 border-emerald-600 text-white font-semibold shadow-xs'
                  : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-obsidian-800/70',
              ].join(' ')}
            >
              <input
                type="radio"
                name="primaryUnit"
                value={unit.code}
                checked={primaryUnit === unit.code}
                onChange={() => handleChangePrimaryUnit(unit.code)}
                className="sr-only"
              />
              <span className="text-base leading-none">{unit.icon}</span>
              <span className="font-mono text-xs font-bold">{unit.code}</span>
              <span className="text-xs">{unit.label.split('–')[1]?.trim()}</span>
              {primaryUnit === unit.code && (
                <span className="ml-auto text-[10px] bg-emerald-700/50 px-1.5 py-0.2 rounded font-bold">PRIMARY</span>
              )}
            </label>
          ))}
        </div>
      </div>

      {/* ── Additional Available Units ── */}
      <div className="flex flex-col gap-2 p-3.5 rounded-xl bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-slate-700 dark:text-zinc-200 uppercase tracking-wider">
            ➕ Additional Units
          </label>
          <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
            Supervisor can switch to these
          </span>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-zinc-400">
          Tick units the supervisor is allowed to also log this machine under. Primary unit is always available.
          {availableUnits.length === 0 && ' (None ticked = all 5 units shown)'}
        </p>
        <div className="grid grid-cols-1 gap-1.5">
          {additionalUnitOptions.map((unit) => {
            const checked = availableUnits.includes(unit.code);
            return (
              <label
                key={unit.code}
                className={[
                  'flex items-center gap-2.5 cursor-pointer px-3 py-2 rounded-lg border transition-all text-sm',
                  checked
                    ? 'bg-blue-50 dark:bg-blue-500/10 border-blue-300 dark:border-blue-500/40 text-blue-800 dark:text-blue-300'
                    : 'bg-white dark:bg-obsidian-900 border-slate-200 dark:border-obsidian-700 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-obsidian-800/70',
                ].join(' ')}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleUnit(unit.code)}
                  className="w-4 h-4 rounded accent-blue-600 cursor-pointer flex-shrink-0"
                />
                <span className="text-base leading-none">{unit.icon}</span>
                <span className="font-mono text-xs font-bold">{unit.code}</span>
                <span className="text-xs">{unit.label.split('–')[1]?.trim()}</span>
              </label>
            );
          })}
        </div>
        {availableUnits.length > 0 && (
          <div className="text-[11px] text-slate-500 dark:text-zinc-400 pt-1 border-t border-slate-200 dark:border-obsidian-700">
            Allowed in supervisor view: <strong className="text-emerald-700 dark:text-emerald-400">{primaryUnit}</strong>
            {availableUnits.map((u) => (
              <strong key={u} className="text-blue-700 dark:text-blue-400">, {u}</strong>
            ))}
          </div>
        )}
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
            disabled={!code.trim() || !name.trim()}
            isLoading={isSaving}
            loadingText="Saving…"
          >
            {equipment ? 'Save changes' : 'Add equipment'}
          </Button>
        </div>
      </div>
    </form>
  );
}
