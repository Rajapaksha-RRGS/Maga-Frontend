export type EmployeeTypeValue = 'INTERNAL' | 'SUPPLY' | 'FOREIGN';

export type SkillLevelValue = 'SKILLED' | 'UNSKILLED';

export const TRADE_GROUP_TYPE_OPTIONS: { value: EmployeeTypeValue; label: string; shortLabel: string }[] = [
  { value: 'INTERNAL', label: 'Internal (Direct)', shortLabel: 'Internal' },
  { value: 'SUPPLY', label: 'Supply Labor', shortLabel: 'Supply' },
  { value: 'FOREIGN', label: 'Foreign Worker', shortLabel: 'Foreign' },
];

export const EMPLOYEE_TYPE_OPTIONS = TRADE_GROUP_TYPE_OPTIONS;

export const SKILL_LEVEL_OPTIONS: { value: SkillLevelValue; label: string }[] = [
  { value: 'SKILLED', label: 'Skilled' },
  { value: 'UNSKILLED', label: 'Unskilled' },
];

export function normalizeEmployeeTypeClient(raw?: string | null): EmployeeTypeValue {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'FOREIGN') return 'FOREIGN';
  if (val === 'SUPPLY') return 'SUPPLY';
  return 'INTERNAL';
}

export function normalizeSkillLevelClient(raw?: string | null): SkillLevelValue {
  return String(raw ?? '').trim().toUpperCase() === 'UNSKILLED' ? 'UNSKILLED' : 'SKILLED';
}

export function isExternalEmployeeTypeClient(type?: string | null): boolean {
  return normalizeEmployeeTypeClient(type) === 'SUPPLY';
}

/**
 * Only INTERNAL employees can be transferred between sites.
 * Both SUPPLY and FOREIGN workers are external (X) and cannot be transferred.
 */
export function isTransferableEmployeeTypeClient(type?: string | null): boolean {
  return normalizeEmployeeTypeClient(type) === 'INTERNAL';
}

export function isExternalWorkerTypeClient(type?: string | null): boolean {
  return !isTransferableEmployeeTypeClient(type);
}

export function isPriceModelEmployeeTypeClient(type?: string | null): boolean {
  const normalized = normalizeEmployeeTypeClient(type);
  return normalized === 'SUPPLY' || normalized === 'FOREIGN';
}

export function formatEmployeeTypeLabel(type?: string | null): string {
  const normalized = normalizeEmployeeTypeClient(type);
  return TRADE_GROUP_TYPE_OPTIONS.find((o) => o.value === normalized)?.shortLabel || 'Internal';
}

export interface ProjectPriceModel {
  id?: string | null;
  projectId?: string;
  supplySkilledRate: number;
  supplyUnskilledRate: number;
  foreignSkilledRate: number;
  foreignUnskilledRate: number;
  updatedAt?: string | null;
}

export function pickProjectTradeRateClient(
  priceModel: ProjectPriceModel | null | undefined,
  employeeType?: EmployeeTypeValue | string | null,
  skillLevel?: SkillLevelValue | string | null
): number | null {
  if (!priceModel) return null;
  const normalized = normalizeEmployeeTypeClient(employeeType);
  const skilled = normalizeSkillLevelClient(skillLevel) !== 'UNSKILLED';
  switch (normalized) {
    case 'SUPPLY':
      return Number(skilled ? priceModel.supplySkilledRate : priceModel.supplyUnskilledRate) || 0;
    case 'FOREIGN':
      return Number(skilled ? priceModel.foreignSkilledRate : priceModel.foreignUnskilledRate) || 0;
    case 'INTERNAL':
    default:
      return null;
  }
}

export {
  normalizeNicClient,
  isValidSriLankanNicClient,
  isScientificNotationNicClient,
  isExcelTruncatedNicClient,
  validateNicOrPassportClient,
  isValidNicOrPassportClient,
  getNicVariantsClient,
  getCanonicalNicClient,
  getEquivalentNicLabelClient,
} from './nicUtils';
