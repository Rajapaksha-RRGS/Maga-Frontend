/**
 * activityCodeHelper.ts
 *
 * Categorizes Activity Codes into:
 * 1. STANDARD_MASTER: Original 00-00-00-00 ERP master codes (stored in MF_G_ACTIVITY_CODE).
 * 2. DERIVED_CHILD: 00-00-00-00 with suffix (primary Monitoring format: "-01", also supports "/01", "-M").
 *    Stored ONLY in project-scoped MF_L_ACTIVITY_CODE — never in MF_G_ACTIVITY_CODE.
 * 3. STANDALONE_SPECIAL: Non-standard ERP codes (ZOTHE, ZIDLE, ZFUEL, ZMATS, etc.). Never subdivided.
 *
 * ERP Upload Sheet rollup rules (3-tier hierarchy):
 * - Imported/assigned codes (source: ERP_MASTER | MONITORING_EXCEL | SUPER_ADMIN, exportMode: 'SELF')
 *   export as their OWN code in ERP Upload Sheets — even when derived (e.g. 01-10-10-00-01).
 * - Site-created custom sub-activities (source: SITE_CUSTOM, exportMode: 'ROLLUP_PARENT')
 *   roll up 1 level to their direct imported parent (parentActivity.code).
 */

/**
 * Matches all official 4-segment ERP master codes (e.g. 00-00-00-00, 04-21-13-1A,
 * 41-00-00-CE, 1-4-1-00, 11-7-0-00) plus optional derived suffix (-01, -N, /01, or glued like 1BN -> 1B + N).
 */
export const ACTIVITY_CODE_REGEX =
  /^([A-Za-z0-9]{1,2}-[A-Za-z0-9]{1,2}-[A-Za-z0-9]{1,2}-[A-Za-z0-9]{1,2})(?:[-/.]([A-Za-z0-9_-]+)|([A-Za-z0-9]+))?$/i;

export type ActivityClassificationType = 'STANDARD_MASTER' | 'DERIVED_CHILD' | 'STANDALONE_SPECIAL';
export type ActivitySource = 'ERP_MASTER' | 'MONITORING_EXCEL' | 'SUPER_ADMIN' | 'SITE_CUSTOM';
export type ActivityExportMode = 'SELF' | 'ROLLUP_PARENT';
export type SubActivityOrigin = 'ERP_MASTER' | 'MONITORING_EXCEL' | 'SUPER_ADMIN' | 'SITE_CUSTOM' | null;

export interface ActivityClassification {
  type: ActivityClassificationType;
  baseCode: string;
  suffix: string | null;
  isDivisible: boolean;
}

/**
 * Normalizes raw user/Excel activity code input: converts Unicode dashes to ASCII '-'
 * and uppercases/trims whitespace so lookups match consistently.
 */
export function normalizeActivityCode(rawCode: string): string {
  return String(rawCode || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

export function classifyActivityCode(rawCode: string): ActivityClassification {
  const code = normalizeActivityCode(rawCode);
  const match = code.match(ACTIVITY_CODE_REGEX);

  if (!match) {
    return {
      type: 'STANDALONE_SPECIAL',
      baseCode: code,
      suffix: null,
      isDivisible: false,
    };
  }

  const baseCode = match[1];
  const suffix = match[2] || match[3] || null;

  if (!suffix) {
    return {
      type: 'STANDARD_MASTER',
      baseCode,
      suffix: null,
      isDivisible: true,
    };
  }

  return {
    type: 'DERIVED_CHILD',
    baseCode,
    suffix,
    isDivisible: false,
  };
}

export interface ActivityHierarchyLike {
  code: string;
  description?: string | null;
  isDerived?: boolean | null;
  source?: string | null;
  exportMode?: string | null;
  parentActivityId?: string | null;
  parentActivity?: { code?: string | null; description?: string | null } | null;
  corporateActivityCode?: { code?: string | null; description?: string | null } | null;
}

/**
 * Returns the origin label for any project activity code.
 * Explicit `source` takes precedence so imported Monitoring/Super Admin derived codes
 * never depend on existing inside MF_G_ACTIVITY_CODE.
 */
export function getSubActivityOrigin(activity: ActivityHierarchyLike): SubActivityOrigin {
  const explicit = (activity.source || '').trim().toUpperCase();
  if (explicit === 'SITE_CUSTOM') return 'SITE_CUSTOM';
  if (explicit === 'MONITORING_EXCEL') return 'MONITORING_EXCEL';
  if (explicit === 'SUPER_ADMIN') return 'SUPER_ADMIN';

  const isChild = Boolean(activity.isDerived || activity.parentActivityId);
  if (!isChild) return null;

  // Legacy fallback for rows created before `source` / `exportMode` were added
  const ownCode = normalizeActivityCode(activity.code);
  const corpCode = normalizeActivityCode(activity.corporateActivityCode?.code || '');
  if (corpCode && corpCode === ownCode) {
    return 'ERP_MASTER';
  }
  return 'SITE_CUSTOM';
}

export function isSiteDerivedSubActivity(activity: ActivityHierarchyLike): boolean {
  if ((activity.exportMode || '').toUpperCase() === 'ROLLUP_PARENT') return true;
  if ((activity.exportMode || '').toUpperCase() === 'SELF') return false;
  return getSubActivityOrigin(activity) === 'SITE_CUSTOM';
}

/**
 * Whether a Site Admin can derive a local SITE_CUSTOM sub-activity under this row.
 * Any imported/assigned official project code (master OR imported derived like 01-10-10-00-01)
 * is a valid parent; only SITE_CUSTOM rows and standalone overhead codes (ZIDLE, ZOTHE) are blocked.
 */
export function canCreateSiteSubActivityUnder(activity: ActivityHierarchyLike): boolean {
  if (isSiteDerivedSubActivity(activity)) return false;
  if (classifyActivityCode(activity.code).type === 'STANDALONE_SPECIAL') return false;
  return true;
}

/**
 * Resolves the Activity Code to export in ERP Upload Sheets:
 * - Site-created sub-activity (exportMode === 'ROLLUP_PARENT') -> rolls up 1 level to parentActivity.code
 * - Master, imported Monitoring/Super Admin derived, or standalone code -> stays as its own code
 */
export function resolveErpActivityCode(activity: ActivityHierarchyLike | null | undefined): {
  code: string;
  description: string;
  isRolledUp: boolean;
  originalCode: string;
} {
  if (!activity) {
    return { code: '', description: '', isRolledUp: false, originalCode: '' };
  }

  const ownCode = (activity.code || '').trim();
  const ownDesc = (activity.description || ownCode).trim();

  if (isSiteDerivedSubActivity(activity) && activity.parentActivity?.code) {
    const parentCode = activity.parentActivity.code.trim();
    const parentDesc = (activity.parentActivity.description || parentCode).trim();
    return {
      code: parentCode,
      description: parentDesc,
      isRolledUp: true,
      originalCode: ownCode,
    };
  }

  return {
    code: ownCode,
    description: ownDesc,
    isRolledUp: false,
    originalCode: ownCode,
  };
}

/**
 * Validates that a derived sub-activity code strictly keeps its parent code prefix
 * followed by '-' or '/' and a non-empty suffix (default convention: "-01").
 */
export function validateSubActivityCodeFormat(
  parentCode: string,
  childCode: string
): { valid: boolean; suffix?: string; reason?: string } {
  const p = normalizeActivityCode(parentCode);
  const c = normalizeActivityCode(childCode);

  if (!c) {
    return { valid: false, reason: 'Sub-activity code is required.' };
  }

  if (!c.startsWith(`${p}-`) && !c.startsWith(`${p}/`)) {
    return {
      valid: false,
      reason: `Sub-activity code must keep the locked parent prefix "${p}-" or "${p}/" and only add a suffix (e.g. ${p}-01).`,
    };
  }

  const suffix = c.slice(p.length + 1).trim();
  if (!suffix) {
    return {
      valid: false,
      reason: `Please enter a suffix after "${p}${c[p.length]}".`,
    };
  }

  if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(suffix)) {
    return {
      valid: false,
      reason: 'Suffix may only contain letters, numbers, "-" or "_" (no spaces or slashes).',
    };
  }

  return { valid: true, suffix };
}
