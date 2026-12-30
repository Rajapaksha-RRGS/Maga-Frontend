/**
 * nicUtils.ts
 *
 * Client-side Sri Lankan NIC validation & old (10-char V/X) <-> new (12-digit)
 * canonical conversion utilities. Mirrors backend/src/utils/nicHelper.ts so
 * live UI checks and server enforcement always agree.
 */

export function normalizeNicClient(raw: unknown): string {
  return String(raw ?? '').replace(/[\s-]+/g, '').toUpperCase();
}

export function isValidSriLankanNicClient(raw: unknown): boolean {
  const nic = normalizeNicClient(raw);
  return /^(?:\d{9}[VX]|\d{12})$/.test(nic);
}

/**
 * Generates equivalent NIC forms so old 10-char (V/X) and new 12-digit NICs
 * match the same individual. Old V and X suffixes are treated as equivalent.
 * 2000+ 12-digit NICs and foreign passports return only their normalized form.
 */
export function getNicVariantsClient(raw: unknown): string[] {
  const clean = normalizeNicClient(raw);
  if (!clean) return [];

  const variants = new Set<string>([clean]);

  if (/^\d{9}[VX]$/.test(clean)) {
    const base9 = clean.slice(0, 9);
    const yy = base9.slice(0, 2);
    const ddd = base9.slice(2, 5);
    const serial4 = base9.slice(5, 9);
    variants.add(`${base9}V`);
    variants.add(`${base9}X`);
    variants.add(`19${yy}${ddd}0${serial4}`);
    return Array.from(variants);
  }

  if (/^\d{12}$/.test(clean)) {
    const year = clean.slice(0, 4);
    if (year.startsWith('19') && clean[7] === '0') {
      const base9 = clean.slice(2, 7) + clean.slice(8, 12);
      variants.add(`${base9}V`);
      variants.add(`${base9}X`);
    }
    return Array.from(variants);
  }

  return Array.from(variants);
}

/**
 * Deterministic key for duplicate detection maps: both 10-char (V/X) and
 * 12-digit formats resolve to the 12-digit form (for 19xx NICs).
 */
export function getCanonicalNicClient(raw: unknown): string {
  const clean = normalizeNicClient(raw);
  if (!clean) return '';

  if (/^\d{9}[VX]$/.test(clean)) {
    const yy = clean.slice(0, 2);
    const ddd = clean.slice(2, 5);
    const serial4 = clean.slice(5, 9);
    return `19${yy}${ddd}0${serial4}`;
  }

  return clean;
}

/**
 * Display string showing the counterpart NIC format (old <-> new),
 * or null if there is no counterpart (2000+ NICs or passports).
 */
export function getEquivalentNicLabelClient(raw: unknown): string | null {
  const clean = normalizeNicClient(raw);
  if (/^\d{9}[VX]$/.test(clean)) {
    return getCanonicalNicClient(clean);
  }
  if (/^\d{12}$/.test(clean) && clean.startsWith('19') && clean[7] === '0') {
    const base9 = clean.slice(2, 7) + clean.slice(8, 12);
    return `${base9}V / ${base9}X`;
  }
  return null;
}

/**
 * Detects Excel-mangled scientific notation (e.g. "1.99416E+11", "199416E+11")
 * produced when 12-digit Sri Lankan NICs are saved from a General/Number Excel column.
 */
export function isScientificNotationNicClient(raw: unknown): boolean {
  const clean = normalizeNicClient(raw);
  if (!clean) return false;
  return /^\d+\.\d+E[+-]?\d+$/i.test(clean) || /^\d+E[+-]\d+$/i.test(clean);
}

/**
 * Detects 12-digit numeric values likely rounded/truncated by Excel (ending in 5+ zeros).
 */
export function isExcelTruncatedNicClient(raw: unknown): boolean {
  const clean = normalizeNicClient(raw);
  return /^\d{12}$/.test(clean) && /0{5,}$/.test(clean);
}

export interface NicValidationResultClient {
  valid: boolean;
  code?: 'EMPTY' | 'SCIENTIFIC_NOTATION' | 'EXCEL_TRUNCATED' | 'INVALID_FORMAT';
  reason?: string;
  suggestion?: string;
}

export function validateNicOrPassportClient(
  raw: unknown,
  allowPassport: boolean = false
): NicValidationResultClient {
  const clean = normalizeNicClient(raw);
  if (!clean) {
    return {
      valid: false,
      code: 'EMPTY',
      reason: allowPassport ? 'NIC / Passport No is required.' : 'NIC No is required.',
      suggestion: allowPassport
        ? 'Provide a valid Sri Lankan NIC or Foreign Passport number.'
        : 'Provide a valid Sri Lankan NIC (9 digits + V/X or 12 digits).',
    };
  }
  if (isScientificNotationNicClient(clean)) {
    return {
      valid: false,
      code: 'SCIENTIFIC_NOTATION',
      reason: `NIC '${clean}' is in Excel scientific notation — original digits were lost.`,
      suggestion:
        'Re-export from the original source (.xlsx / ERP) with nicNo formatted as Text (@). Do not re-save CSV in Excel.',
    };
  }
  if (isExcelTruncatedNicClient(clean)) {
    return {
      valid: false,
      code: 'EXCEL_TRUNCATED',
      reason: `NIC '${clean}' appears truncated/rounded by Excel (ends with 5+ zeros).`,
      suggestion:
        'Verify the full 12-digit NIC in the original source file and export with nicNo formatted as Text (@).',
    };
  }
  if (isValidSriLankanNicClient(clean)) {
    return { valid: true };
  }
  if (allowPassport && /^[A-Z0-9-]{5,20}$/.test(clean)) {
    return { valid: true };
  }
  return {
    valid: false,
    code: 'INVALID_FORMAT',
    reason: allowPassport
      ? `Invalid NIC / Passport format '${clean}'.`
      : `Invalid Sri Lankan NIC format '${clean}'. Expected 9 digits + V/X or 12 digits.`,
    suggestion: allowPassport
      ? 'Provide a valid Sri Lankan NIC or alphanumeric Passport number (5-20 chars).'
      : 'Provide a valid Sri Lankan NIC (e.g. 921530170V or 199215300170). Passports are only allowed for FOREIGN trade groups.',
  };
}

export function isValidNicOrPassportClient(raw: unknown, allowPassport: boolean = false): boolean {
  return validateNicOrPassportClient(raw, allowPassport).valid;
}
