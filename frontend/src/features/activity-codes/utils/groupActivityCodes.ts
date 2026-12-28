/**
 * groupActivityCodes.ts
 *
 * Groups flat project rows from MF_L_ACTIVITY_CODE into a clean 3-level hierarchy:
 *   Level 0/Group Header: Base Master code (00-00-00-00) from MF_G_ACTIVITY_CODE (visual only — no phantom rows)
 *   Level 1 (Official):   Assigned/imported master or derived (-01) codes (exportMode: 'SELF', valid Site Sub parents)
 *   Level 2 (Site Sub):   SITE_CUSTOM sub-activities nested directly under their imported parent (exportMode: 'ROLLUP_PARENT')
 */
import type { ActivityCode } from '../services/activityCodeService';

const STANDARD_OR_DERIVED_RE = /^(\d{2}-\d{2}-\d{2}-\d{2})(?:[-/.]([A-Za-z0-9_-]+)|([A-Za-z0-9]+))?$/i;

export interface OfficialNode {
  item: ActivityCode;
  siteSubs: ActivityCode[];
  isDerivedOfficial: boolean;
  canAddSiteSub: boolean;
}

export interface ActivityMasterGroup {
  groupKey: string;
  baseCode: string;
  baseDescription: string;
  isStandalone: boolean;
  isSingleMasterMatch: boolean;
  officialItems: OfficialNode[];
  totalSiteSubs: number;
}

export function isSiteCustomActivity(item: ActivityCode): boolean {
  return (
    item.source === 'SITE_CUSTOM' ||
    item.exportMode === 'ROLLUP_PARENT' ||
    item.subActivityOrigin === 'SITE_CUSTOM'
  );
}

export function extractBaseCode(rawCode: string): {
  baseCode: string;
  isDerived: boolean;
  isStandalone: boolean;
} {
  const clean = (rawCode || '').trim().toUpperCase();
  const match = clean.match(STANDARD_OR_DERIVED_RE);
  if (!match) {
    return { baseCode: clean, isDerived: false, isStandalone: true };
  }
  const suffix = match[2] || match[3] || null;
  return { baseCode: match[1], isDerived: Boolean(suffix), isStandalone: false };
}

export function groupProjectActivityCodes(data: ActivityCode[]): {
  groups: ActivityMasterGroup[];
  totalOfficialCount: number;
  totalDerivedOfficialCount: number;
  totalSiteSubCount: number;
} {
  const officialMap = new Map<string, OfficialNode>();
  const siteSubsList: ActivityCode[] = [];
  const codeToOfficialId = new Map<string, string>();

  // Pass 1: separate official imported rows vs SITE_CUSTOM sub-tasks
  for (const item of data) {
    if (isSiteCustomActivity(item)) {
      siteSubsList.push(item);
    } else {
      const info = extractBaseCode(item.code);
      const canAdd =
        typeof item.canAddSiteSub === 'boolean' ? item.canAddSiteSub : !info.isStandalone;
      officialMap.set(item.id, {
        item,
        siteSubs: [],
        isDerivedOfficial: info.isDerived || Boolean(item.isDerived),
        canAddSiteSub: canAdd,
      });
      codeToOfficialId.set(item.code.toUpperCase().trim(), item.id);
    }
  }

  // Pass 2: nest each SITE_CUSTOM row under its direct imported parent
  const orphanSiteSubs: ActivityCode[] = [];
  for (const sub of siteSubsList) {
    let parentId = sub.parentActivityId || undefined;
    if (!parentId && sub.parentActivity?.code) {
      parentId = codeToOfficialId.get(sub.parentActivity.code.toUpperCase().trim());
    }
    if (parentId && officialMap.has(parentId)) {
      officialMap.get(parentId)!.siteSubs.push(sub);
    } else {
      orphanSiteSubs.push(sub);
    }
  }

  // Pass 3: group official rows visually by their base master code (no phantom DB rows needed)
  const groupMap = new Map<string, ActivityMasterGroup>();
  let totalDerivedOfficialCount = 0;

  for (const node of officialMap.values()) {
    node.siteSubs.sort((a, b) => a.code.localeCompare(b.code));
    if (node.isDerivedOfficial) totalDerivedOfficialCount++;

    const info = extractBaseCode(node.item.code);
    const groupKey = info.baseCode;

    if (!groupMap.has(groupKey)) {
      const masterDesc =
        node.item.corporateActivityCode?.description ||
        (!info.isDerived ? node.item.description : '') ||
        `Master Activity ${info.baseCode}`;

      groupMap.set(groupKey, {
        groupKey,
        baseCode: info.baseCode,
        baseDescription: masterDesc,
        isStandalone: info.isStandalone,
        isSingleMasterMatch: false,
        officialItems: [],
        totalSiteSubs: 0,
      });
    }

    const group = groupMap.get(groupKey)!;
    group.officialItems.push(node);
    group.totalSiteSubs += node.siteSubs.length;
  }

  // Orphan SITE_CUSTOM rows fallback so nothing ever vanishes from the UI
  for (const orphan of orphanSiteSubs) {
    const info = extractBaseCode(orphan.code);
    const key = info.baseCode || orphan.code;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        groupKey: key,
        baseCode: key,
        baseDescription: orphan.corporateActivityCode?.description || orphan.description,
        isStandalone: info.isStandalone,
        isSingleMasterMatch: false,
        officialItems: [],
        totalSiteSubs: 0,
      });
    }
    groupMap.get(key)!.officialItems.push({
      item: orphan,
      siteSubs: [],
      isDerivedOfficial: false,
      canAddSiteSub: false,
    });
  }

  const groups = Array.from(groupMap.values())
    .map((g) => {
      g.officialItems.sort((a, b) => a.item.code.localeCompare(b.item.code));
      g.isSingleMasterMatch =
        g.officialItems.length === 1 &&
        g.officialItems[0].item.code.toUpperCase().trim() === g.baseCode.toUpperCase().trim();
      return g;
    })
    .sort((a, b) => {
      if (a.isStandalone !== b.isStandalone) return a.isStandalone ? 1 : -1;
      return a.baseCode.localeCompare(b.baseCode);
    });

  return {
    groups,
    totalOfficialCount: officialMap.size,
    totalDerivedOfficialCount,
    totalSiteSubCount: siteSubsList.length,
  };
}
