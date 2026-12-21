/**
 * activityCodeHelper.ts
 *
 * Categorizes Activity Codes into:
 * 1. STANDARD_MASTER: Standard 00-00-00-00 BOQ codes. Can have derived sub-activities.
 * 2. DERIVED_CHILD: 00-00-00-00 with suffix (-M, -E, /01, etc.). Automatically linked to parent.
 * 3. STANDALONE_SPECIAL: Non-standard codes (ZOTHE, ZIDLE, ZFUEL, ZMATS, etc.). Never divided.
 *
 * Also distinguishes ERP Master Sub-Activities (which have their OWN row in MF_G_ActivityCode
 * and MUST export as their own official code in ERP Upload Sheets) vs Site-Created Sub-Activities
 * (created locally on a site under a Master code, used in Time Entries, and rolled up to their
 * parent Master code in ERP Upload Sheets).
 */

export const ACTIVITY_CODE_REGEX = /^(\d{2}-\d{2}-\d{2}-\d{2})(?:[-/.]([A-Za-z0-9_-]+)|([A-Za-z0-9]+))?$/i;

export type ActivityClassificationType = 'STANDARD_MASTER' | 'DERIVED_CHILD' | 'STANDALONE_SPECIAL';
export type SubActivityOrigin = 'ERP_MASTER' | 'SITE_CUSTOM' | null;

export interface ActivityClassification {
  type: ActivityClassificationType;
  baseCode: string;
  suffix: string | null;
  isDivisible: boolean;
}

export function classifyActivityCode(rawCode: string): ActivityClassification {
  const code = (rawCode || '').trim().toUpperCase();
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
  parentActivityId?: string | null;
  parentActivity?: { code?: string | null; description?: string | null } | null;
  corporateActivityCode?: { code?: string | null; description?: string | null } | null;
}

/**
 * Classifies a derived activity as:
 * - 'ERP_MASTER': exists as its own official code in MF_G_ActivityCode (corporateActivityCode.code === code)
 * - 'SITE_CUSTOM': created by a site admin under a parent master (NOT its own code in MF_G_ActivityCode)
 * - null: root master or standalone code
 */
export function getSubActivityOrigin(activity: ActivityHierarchyLike): SubActivityOrigin {
  const isChild = Boolean(activity.isDerived || activity.parentActivityId);
  if (!isChild) return null;

  const ownCode = (activity.code || '').trim().toUpperCase();
  const corpCode = (activity.corporateActivityCode?.code || '').trim().toUpperCase();
  if (corpCode && corpCode === ownCode) {
    return 'ERP_MASTER';
  }
  return 'SITE_CUSTOM';
}

export function isSiteDerivedSubActivity(activity: ActivityHierarchyLike): boolean {
  return getSubActivityOrigin(activity) === 'SITE_CUSTOM';
}

/**
 * Resolves the Activity Code to export in ERP Upload Sheets:
 * - Site-created sub-activity -> rolls up to parentActivity.code
 * - Master code / ERP Master sub-activity / Standalone code -> stays as its own code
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
 * Validates that a derived sub-activity code strictly keeps its parent Master code prefix
 * followed by '/' or '-' and a non-empty suffix (letters, numbers, '_', or '-').
 */
export function validateSubActivityCodeFormat(
  parentCode: string,
  childCode: string
): { valid: boolean; suffix?: string; reason?: string } {
  const p = (parentCode || '').trim().toUpperCase();
  const c = (childCode || '').trim().toUpperCase();

  if (!c) {
    return { valid: false, reason: 'Sub-activity code is required.' };
  }

  if (!c.startsWith(`${p}/`) && !c.startsWith(`${p}-`)) {
    return {
      valid: false,
      reason: `Sub-activity code must keep the locked master prefix "${p}/" or "${p}-" and only add a suffix.`,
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
