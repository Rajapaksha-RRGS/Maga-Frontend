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

export function isValidNicOrPassportClient(raw: unknown, allowPassport: boolean = false): boolean {
  const nic = normalizeNicClient(raw);
  if (!nic) return false;
  if (isValidSriLankanNicClient(nic)) return true;
  if (allowPassport) {
    return /^[A-Z0-9-]{5,20}$/.test(nic);
  }
  return false;
}
