import { Request, Response } from 'express';
import prisma from '../config/prisma';

type ScanTabType = 'labor' | 'operators' | 'equipment';
type MatchTier = 'exact' | 'suggested' | 'unmatched';
type ConfidenceLevel = 'high' | 'medium' | 'low';

interface SiteCatalogItem {
  id: string;
  code: string;
  label: string;
  sublabel?: string;
  fullName?: string;
  tradeGroup?: string;
  employeeType?: string;
  businessPartner?: string;
  nicNo?: string;
  vehicleNo?: string;
  type?: string;
  condition?: 'DRY' | 'WET';
  primaryUnit?: string;
}

interface NormalizedParsedRow {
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
  matchTier: MatchTier;
  matchReason?: string;
}

const VALID_TABS = new Set<ScanTabType>(['labor', 'operators', 'equipment']);
const norm = (val?: string | null) => (val || '').trim().toLowerCase();
const normSpaces = (val?: string | null) => norm(val).replace(/\s+/g, ' ');
const alnum = (val?: string | null) => norm(val).replace(/[^a-z0-9]/g, '');

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      dp[j] =
        a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[b.length];
}

function tokenizeName(val?: string | null): string[] {
  return norm(val)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Scores similarity for Tier-2 (Suggested) matching only — never auto-selected as exact.
 */
function suggestedNameScore(queryName: string, targetName?: string): number {
  const qClean = normSpaces(queryName.replace(/[^a-z0-9\s]/gi, ' '));
  const tClean = normSpaces((targetName || '').replace(/[^a-z0-9\s]/gi, ' '));
  if (!qClean || !tClean) return 0;

  const qTokens = tokenizeName(qClean);
  const tTokens = tokenizeName(tClean);
  if (qTokens.length === 0 || tTokens.length === 0) return 0;

  let matchedTokens = 0;
  for (const qt of qTokens) {
    if (tTokens.some((tt) => tt === qt)) {
      matchedTokens += 1;
      continue;
    }
    if (qt.length === 1 && tTokens.some((tt) => tt.startsWith(qt))) {
      matchedTokens += 0.7;
      continue;
    }
    if (qt.length >= 4 && tTokens.some((tt) => levenshtein(qt, tt) <= 1)) {
      matchedTokens += 0.8;
    }
  }

  const coverage = matchedTokens / qTokens.length;
  if (coverage >= 0.99 && qTokens.length >= 2) return 90;
  if (coverage >= 0.99 && qTokens.length === 1 && qTokens[0].length >= 3) return 75;
  if (coverage >= 0.75 && qTokens.length >= 2) return 70;

  if (qClean.length >= 5 && tClean.length >= 5) {
    const dist = levenshtein(qClean, tClean);
    const maxDist = qClean.length >= 8 ? 2 : 1;
    if (dist <= maxDist) return 65 - dist * 5;
  }

  return 0;
}

/**
 * Normalizes common OCR/handwritten time formats (e.g. "8.30 a.m.", "5:15 pm", "0830", "17;00", "17:00 hrs")
 * into 24-hour "HH:mm" strings expected by TimeInput24.
 */
function normalizeTimeHHmm(raw: unknown): { time?: string; invalidRaw?: string } {
  if (typeof raw !== 'string') return {};
  const original = raw.trim();
  if (!original) return {};

  const cleaned = original
    .toUpperCase()
    .replace(/;/g, ':')
    .replace(/\b([AP])\.?\s*M\.?\b/g, '$1M')
    .replace(/\bHRS?\b\.?/g, '')
    .trim();

  const amPmMatch = cleaned.match(/^(\d{1,2})[:.\s]?(\d{2})?\s*(AM|PM)$/);
  if (amPmMatch) {
    let h = parseInt(amPmMatch[1], 10);
    const m = parseInt(amPmMatch[2] || '0', 10);
    const period = amPmMatch[3];
    if (h < 1 || h > 12 || m < 0 || m > 59) return { invalidRaw: original };
    if (period === 'AM' && h === 12) h = 0;
    if (period === 'PM' && h !== 12) h += 12;
    return { time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
  }

  const twentyFourMatch = cleaned.match(/^(\d{1,2})[:.](\d{2})$/);
  if (twentyFourMatch) {
    const h = parseInt(twentyFourMatch[1], 10);
    const m = parseInt(twentyFourMatch[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return { invalidRaw: original };
    return { time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
  }

  const compactMatch = cleaned.match(/^(\d{3,4})$/);
  if (compactMatch) {
    const padded = compactMatch[1].padStart(4, '0');
    const h = parseInt(padded.slice(0, 2), 10);
    const m = parseInt(padded.slice(2, 4), 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return { invalidRaw: original };
    return { time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
  }

  return { invalidRaw: original };
}

function hhmmToMins(hhmm?: string): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  return h * 60 + m;
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const num = Number(val.trim());
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function cleanStr(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Strictly resolves the active project UUID for tenant isolation.
 * Non-super_admin users are strictly locked to their authenticated tenantId.
 */
async function resolveStrictProjectId(req: Request): Promise<string | undefined> {
  const isSuperAdmin = req.user?.role === 'super_admin';

  if (!isSuperAdmin) {
    const tenantId = req.resolvedProjectId || req.resolvedTenantId || req.user?.tenantId;
    if (!tenantId || tenantId === 'GLOBAL' || tenantId === 'site-default') {
      return undefined;
    }
    return tenantId;
  }

  if (req.resolvedProjectId && req.resolvedProjectId !== 'site-default') {
    return req.resolvedProjectId;
  }
  if (req.resolvedTenantId && req.resolvedTenantId !== 'site-default') {
    return req.resolvedTenantId;
  }

  const rawBodyProject =
    typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
  if (!rawBodyProject || rawBodyProject === 'site-default' || rawBodyProject === 'GLOBAL') {
    return undefined;
  }

  const project = await prisma.mF_P_Project.findFirst({
    where: {
      OR: [
        { id: rawBodyProject },
        { subdomain: { equals: rawBodyProject, mode: 'insensitive' } },
        { projectCode: { equals: rawBodyProject, mode: 'insensitive' } },
        { projectCode: { equals: `PRJ${rawBodyProject}`, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });

  return project?.id;
}

async function loadTabScopedContext(projectId: string, tabType: ScanTabType) {
  let siteCatalog: SiteCatalogItem[] = [];
  let activityRows: Array<{ code: string; description: string }> = [];

  if (tabType === 'labor' || tabType === 'operators') {
    const isOperatorTab = tabType === 'operators';
    const [employees, activities] = await Promise.all([
      prisma.mF_P_Employee.findMany({
        where: {
          projectId,
          status: { in: ['active', 'pending_approval'] },
          ...(isOperatorTab
            ? { OR: [{ isOperator: true }, { corporateEmployee: { isOperator: true } }] }
            : { isOperator: false, corporateEmployee: { isOperator: false } }),
        },
        select: {
          id: true,
          callingName: true,
          corporateEmployee: {
            select: {
              employeeCode: true,
              fullName: true,
              nicNo: true,
              tradeGroup: { select: { name: true, employeeType: true } },
            },
          },
          tradeGroup: { select: { name: true, employeeType: true } },
          businessPartner: { select: { name: true } },
        },
        orderBy: { corporateEmployee: { employeeCode: 'asc' } },
      }),
      tabType === 'labor'
        ? prisma.mF_P_ActivityCode.findMany({
            where: { projectId },
            select: { code: true, description: true },
            orderBy: { code: 'asc' },
          })
        : Promise.resolve([]),
    ]);

    siteCatalog = employees.map((emp) => {
      const code = emp.corporateEmployee.employeeCode;
      const fullName = emp.corporateEmployee.fullName;
      const callingName = emp.callingName || fullName;
      const trade = emp.tradeGroup?.name || emp.corporateEmployee.tradeGroup?.name || '';
      const employeeType = emp.tradeGroup?.employeeType || emp.corporateEmployee.tradeGroup?.employeeType || 'INTERNAL';
      return {
        id: emp.id,
        code,
        label: callingName,
        sublabel: trade || undefined,
        fullName,
        tradeGroup: trade || (isOperatorTab ? 'Machine Operator' : 'General labour'),
        employeeType,
        businessPartner: emp.businessPartner?.name || 'Direct',
        nicNo: emp.corporateEmployee.nicNo || '',
      };
    });

    activityRows = activities.map((a) => ({
      code: a.code,
      description: a.description || a.code,
    }));
  } else {
    const [equipmentList, activities] = await Promise.all([
      prisma.mF_P_Equipment.findMany({
        where: { projectId, status: 'active' },
        select: {
          id: true,
          condition: true,
          meterUnitCode: true,
          corporateEquipment: {
            select: {
              standardEquipmentNumber: true,
              vehicleNo: true,
              equipmentName: true,
              type: true,
              unit: true,
            },
          },
        },
        orderBy: { corporateEquipment: { standardEquipmentNumber: 'asc' } },
      }),
      prisma.mF_P_ActivityCode.findMany({
        where: { projectId },
        select: { code: true, description: true },
        orderBy: { code: 'asc' },
      }),
    ]);

    siteCatalog = equipmentList.map((eq) => {
      const code = eq.corporateEquipment.standardEquipmentNumber;
      const vehicleNo = eq.corporateEquipment.vehicleNo || '';
      const unit = eq.meterUnitCode || eq.corporateEquipment.unit || 'Hrs';
      return {
        id: eq.id,
        code,
        label: eq.corporateEquipment.equipmentName,
        sublabel: vehicleNo && vehicleNo !== code ? `${vehicleNo} · ${unit}` : unit,
        vehicleNo,
        type: eq.corporateEquipment.type || 'Equipment',
        condition: eq.condition === 'WET' ? 'WET' : 'DRY',
        primaryUnit: unit,
      };
    });

    activityRows = activities.map((a) => ({
      code: a.code,
      description: a.description || a.code,
    }));
  }

  const rosterLines =
    siteCatalog.length > 0
      ? siteCatalog
          .map((item) =>
            tabType === 'equipment'
              ? `${item.code}|${item.vehicleNo || ''}|${item.label}|${item.primaryUnit || ''}`
              : `${item.code}|${item.label}|${item.fullName || ''}|${item.tradeGroup || ''}`
          )
          .join('\n')
      : 'None';

  const activityLines =
    activityRows.length > 0
      ? activityRows.map((a) => `${a.code}|${a.description}`).join('\n')
      : 'None';

  return { siteCatalog, activityRows, rosterLines, activityLines };
}

function doesNameAgreeWithCandidate(
  photoName: string | undefined,
  candidate: SiteCatalogItem,
  tabType: ScanTabType
): boolean {
  const cleanPhotoName = normSpaces(photoName);
  if (!cleanPhotoName) return true;
  if (
    normSpaces(candidate.label) === cleanPhotoName ||
    normSpaces(candidate.fullName) === cleanPhotoName ||
    (tabType === 'equipment' && normSpaces(candidate.vehicleNo) === cleanPhotoName)
  ) {
    return true;
  }
  const bestScore = Math.max(
    suggestedNameScore(cleanPhotoName, candidate.label),
    suggestedNameScore(cleanPhotoName, candidate.fullName),
    tabType === 'equipment' ? suggestedNameScore(cleanPhotoName, candidate.vehicleNo) : 0
  );
  if (bestScore >= 50) return true;

  // Allow partial prefix/substring agreement (e.g. "Kamal" inside "K. A. Kamal Perera")
  const photoTokens = tokenizeName(cleanPhotoName).filter((t) => t.length >= 3);
  const candTokens = new Set([
    ...tokenizeName(candidate.label),
    ...tokenizeName(candidate.fullName),
  ]);
  return photoTokens.some((pt) => candTokens.has(pt));
}

function stripNumericSuffixKey(val?: string | null): string {
  const clean = alnum(val);
  if (!clean) return '';
  const numMatch = clean.match(/(\d+)$/);
  if (!numMatch) return '';
  const stripped = numMatch[1].replace(/^0+/, '');
  return stripped.length >= 2 ? stripped : '';
}

/**
 * 3-Tier Matcher:
 *  - exact: unique exact code / vehicleNo (with name sanity cross-check if photo name is present) OR unique exact name -> auto-checked
 *  - suggested: close/partial/typo candidate OR code-vs-name mismatch -> pre-selected with warning, unchecked by default so user verifies
 *  - unmatched: no reliable match -> skipped
 */
function matchCatalogResult(
  row: { identifier?: string; name?: string },
  catalog: SiteCatalogItem[],
  tabType: ScanTabType
): { matchedId?: string; matchTier: MatchTier; matchReason?: string } {
  const idKey = norm(row.identifier);
  const idAlnum = alnum(row.identifier);
  const nameKey = normSpaces(row.name);
  if (!idKey && !nameKey) {
    return { matchTier: 'unmatched', matchReason: 'No code or name visible in photo' };
  }

  // Helper to verify code-matched candidate against photo name (guards against S/N or misread digit)
  const validateCodeCandidate = (cand: SiteCatalogItem): { matchedId: string; matchTier: MatchTier; matchReason?: string } => {
    if (nameKey && !doesNameAgreeWithCandidate(row.name, cand, tabType)) {
      return {
        matchedId: cand.id,
        matchTier: 'suggested',
        matchReason: `Code "${row.identifier}" matched "${cand.code} · ${cand.label}", but photo name "${row.name}" differs — verify`,
      };
    }
    return { matchedId: cand.id, matchTier: 'exact' };
  };

  // Tier 1A: Exact code / vehicleNo (case-insensitive)
  if (idKey) {
    const exactCodeMatches = catalog.filter(
      (c) => norm(c.code) === idKey || (tabType === 'equipment' && norm(c.vehicleNo) === idKey)
    );
    if (exactCodeMatches.length === 1) {
      return validateCodeCandidate(exactCodeMatches[0]);
    }
  }

  // Tier 1B: Exact alphanumeric code / vehicleNo / NIC (e.g. "E-012" == "E012", "WP AB 1234" == "WP-AB-1234")
  if (idAlnum) {
    const alnumMatches = catalog.filter(
      (c) =>
        alnum(c.code) === idAlnum ||
        (tabType === 'equipment' && alnum(c.vehicleNo) === idAlnum) ||
        (tabType !== 'equipment' && c.nicNo && alnum(c.nicNo) === idAlnum)
    );
    if (alnumMatches.length === 1) {
      return validateCodeCandidate(alnumMatches[0]);
    }
  }

  // Tier 1C: Unique exact callingName / fullName / equipmentName
  if (nameKey) {
    const exactNameMatches = catalog.filter(
      (c) => normSpaces(c.label) === nameKey || normSpaces(c.fullName) === nameKey
    );
    if (exactNameMatches.length === 1) {
      // If photo also gave a conflicting non-matching identifier, downgrade to suggested for safety
      if (idAlnum && alnum(exactNameMatches[0].code) !== idAlnum) {
        return {
          matchedId: exactNameMatches[0].id,
          matchTier: 'suggested',
          matchReason: `Name matched "${exactNameMatches[0].code}", but photo code "${row.identifier}" differs`,
        };
      }
      return { matchedId: exactNameMatches[0].id, matchTier: 'exact' };
    }
    if (exactNameMatches.length > 1) {
      return {
        matchTier: 'unmatched',
        matchReason: `Multiple site records share the name "${row.name}"`,
      };
    }
  }

  // Tier 2A: Numeric suffix match (e.g. supervisor wrote "452" for "M00452" / "EMP-0452")
  const idNumSuffix = stripNumericSuffixKey(row.identifier);
  if (idNumSuffix) {
    const suffixMatches = catalog.filter(
      (c) =>
        stripNumericSuffixKey(c.code) === idNumSuffix ||
        (tabType === 'equipment' && stripNumericSuffixKey(c.vehicleNo) === idNumSuffix)
    );
    if (suffixMatches.length === 1) {
      const cand = suffixMatches[0];
      return {
        matchedId: cand.id,
        matchTier: 'suggested',
        matchReason: `Short code "${row.identifier}" may match "${cand.code} · ${cand.label}" — please verify`,
      };
    }
  }

  // Tier 2B: Suggested close match (initials, partial name, minor OCR typo) — never auto-checked
  if (nameKey) {
    let bestScore = 0;
    let bestItems: SiteCatalogItem[] = [];

    for (const c of catalog) {
      const score = Math.max(
        suggestedNameScore(nameKey, c.label),
        suggestedNameScore(nameKey, c.fullName)
      );
      if (score > bestScore) {
        bestScore = score;
        bestItems = [c];
      } else if (score > 0 && score === bestScore) {
        bestItems.push(c);
      }
    }

    if (bestScore >= 65 && bestItems.length === 1) {
      return {
        matchedId: bestItems[0].id,
        matchTier: 'suggested',
        matchReason: `Possible match (${bestItems[0].code} · ${bestItems[0].label}) — please verify`,
      };
    }

    if (bestScore >= 65 && bestItems.length > 1) {
      return {
        matchTier: 'unmatched',
        matchReason: `Multiple possible matches for "${row.name}"`,
      };
    }
  }

  return {
    matchTier: 'unmatched',
    matchReason: 'Not found in active site database for this tab',
  };
}

function resolveActivityCodeFromDb(
  rawActivity: string | undefined,
  activityRows: Array<{ code: string; description: string }>
): string | undefined {
  const key = normSpaces(rawActivity);
  if (!key) return undefined;
  const byCode = activityRows.find((a) => norm(a.code) === norm(rawActivity));
  if (byCode) return byCode.code;
  const rawAlnum = alnum(rawActivity);
  if (rawAlnum) {
    const byAlnum = activityRows.find((a) => alnum(a.code) === rawAlnum);
    if (byAlnum) return byAlnum.code;
    const byPrefixAlnum = activityRows.find((a) => {
      const codeAlnum = alnum(a.code);
      return codeAlnum.length >= 6 && rawAlnum.startsWith(codeAlnum);
    });
    if (byPrefixAlnum) return byPrefixAlnum.code;
  }
  const byDesc = activityRows.find((a) => normSpaces(a.description) === key);
  if (byDesc) return byDesc.code;
  return rawActivity?.trim();
}

export const parseTimesheetPhoto = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No image file uploaded.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

    if (!apiKey) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the backend.' });
      return;
    }

    const rawTabType = String(req.body?.tabType || '').trim() as ScanTabType;
    if (!VALID_TABS.has(rawTabType)) {
      res.status(400).json({ error: 'Invalid or missing tabType (expected labor, operators, or equipment).' });
      return;
    }

    const projectId = await resolveStrictProjectId(req);
    if (!projectId) {
      res.status(400).json({ error: 'Valid project context is required to scan timesheets.' });
      return;
    }

    const { siteCatalog, activityRows, rosterLines, activityLines } = await loadTabScopedContext(
      projectId,
      rawTabType
    );

    const activityPromptSection =
      rawTabType === 'operators'
        ? ''
        : `\nKnown site activity codes (code|description):\n${activityLines}\n`;

    const matrixActivityRule =
      rawTabType === 'operators'
        ? ''
        : `- Activity codes (IMPORTANT for matrix/cross-tab sheets): Many site timesheets list Activity Codes and Descriptions in column headers at the top of the grid, and mark each row's assignment with a checkmark (✓), tick, dot, or hours in the column underneath that header. Trace every row's ✓ / tick / mark straight up to its column header's Activity Code (ignoring dot vs hyphen formatting differences like "10.40.10.00" vs "10-40-10-00") and match it to the exact code from Known site activity codes.\n`;

    const prompt = `You are reading a construction site daily timesheet photo for tab: "${rawTabType}".
Extract every data row from the table/sheet in the image accurately. Note that the photo may occasionally be rotated sideways; always orient yourself by the printed headers and table lines.

Known active site ${rawTabType} directory (${
      rawTabType === 'equipment' ? 'code|vehicleNo|name|unit' : 'code|callingName|fullName|trade'
    }):
${rosterLines}
${activityPromptSection}
Strict extraction rules:
- NEVER put row serial numbers (like "1", "2", "3" from a "No." or "S/N" column) into "identifier". Leave "identifier" blank if no Employee Code / NIC / Equipment No. is written.
- Only put a directory "code" into "identifier" when the row clearly matches that entry by code or full/calling name. Do NOT guess when unsure; instead transcribe the exact text written in the photo so the system can flag it for review.
- Put the person or machine name written in the photo in "name".
- Times ("inTime" and "outTime") — TRANSCRIBE ACCURATELY in 24-hour "HH:mm" format:
  * Extended and night shifts are very common on site (e.g., "20:00", "21:30", "22:00", "23:00", "00:00"). If the sheet writes "22.00" or "23.00", transcribe "22:00" or "23:00" literally — NEVER alter or normalize "22:00"/"23:00" down to "17:00" or "18:00".
  * Only add 12 hours when a daytime Out time is clearly written as a single 12-hour digit from 1 to 7 (e.g., "5.00" -> "17:00" after a morning In time).
  * If a row uses ditto marks (e.g. ", //, do) for In/Out or Activity, inherit the value from the row directly above.
- If a worker is marked Absent / A / AB / X, set isAbsent = true and omit inTime/outTime.
${matrixActivityRule}- For the equipment tab, put numeric usage (hours, days, area, or mileage) in "quantity" and meter/mileage readings in "startMeter" / "endMeter".
- Set "confidence" to "high" (clear text), "medium" (slightly messy, faint, or ditto-inferred), or "low" (blurry, crossed-out, or overwritten). If "medium" or "low", briefly explain in "issueNote" (e.g. "faint Out time" or "crossed-out tick").
- Only include values clearly visible in the image; omit unreadable or blank fields.`.trim();

    const base64Image = req.file.buffer.toString('base64');
    const isGemini25 = /^gemini-2\.5/i.test(model);

    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), 50_000);

    let geminiRes: globalThis.Response;
    try {
      geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: abortController.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: req.file.mimetype,
                      data: base64Image,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              ...(isGemini25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  rows: {
                    type: 'ARRAY',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        identifier: { type: 'STRING' },
                        name: { type: 'STRING' },
                        inTime: { type: 'STRING' },
                        outTime: { type: 'STRING' },
                        isAbsent: { type: 'BOOLEAN' },
                        activityCode: { type: 'STRING' },
                        quantity: { type: 'NUMBER' },
                        startMeter: { type: 'NUMBER' },
                        endMeter: { type: 'NUMBER' },
                        remarks: { type: 'STRING' },
                        confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
                        issueNote: { type: 'STRING' },
                      },
                    },
                  },
                },
                required: ['rows'],
              },
            },
          }),
        }
      );
    } finally {
      clearTimeout(timeoutId);
    }

    const geminiData: any = await geminiRes.json();
    if (!geminiRes.ok) {
      const status = geminiRes.status >= 400 && geminiRes.status < 600 ? geminiRes.status : 502;
      res.status(status).json({
        error: geminiData?.error?.message || 'Gemini API request failed.',
      });
      return;
    }

    const candidateParts: any[] = Array.isArray(geminiData?.candidates?.[0]?.content?.parts)
      ? geminiData.candidates[0].content.parts
      : [];
    const textPart = candidateParts.find((p) => !p?.thought && typeof p?.text === 'string');
    const rawText = textPart?.text || '{"rows":[]}';
    let parsed: { rows?: any[] } = { rows: [] };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { rows: [] };
    }

    const rawRows = Array.isArray(parsed?.rows) ? parsed.rows : [];
    const normalizedRows: NormalizedParsedRow[] = rawRows
      .filter((r) => r && typeof r === 'object')
      .map((r) => {
        const isAbsent = Boolean(r.isAbsent);
        const identifier = cleanStr(r.identifier);
        const name = cleanStr(r.name);
        const match = matchCatalogResult({ identifier, name }, siteCatalog, rawTabType);
        const rawConf = cleanStr(r.confidence)?.toLowerCase();
        let confidence: ConfidenceLevel =
          rawConf === 'low' || rawConf === 'medium' || rawConf === 'high' ? rawConf : 'high';

        const inNorm = isAbsent ? {} : normalizeTimeHHmm(r.inTime);
        const outNorm = isAbsent ? {} : normalizeTimeHHmm(r.outTime);

        const issueParts: string[] = [];
        const baseIssue = cleanStr(r.issueNote);
        if (baseIssue) issueParts.push(baseIssue);
        if (inNorm.invalidRaw) {
          issueParts.push(`Unparseable In time "${inNorm.invalidRaw}"`);
          if (confidence === 'high') confidence = 'medium';
        }
        if (outNorm.invalidRaw) {
          issueParts.push(`Unparseable Out time "${outNorm.invalidRaw}"`);
          if (confidence === 'high') confidence = 'medium';
        }

        const inMins = hhmmToMins(inNorm.time);
        const outMins = hhmmToMins(outNorm.time);
        if (inMins !== null && outMins !== null && outMins <= inMins) {
          // Flag potential 12h AM/PM confusion when morning In (05:00-11:59) has Out (01:00-07:59)
          if (inMins >= 5 * 60 && inMins < 12 * 60 && outMins >= 60 && outMins < 8 * 60) {
            issueParts.push(`Out "${outNorm.time}" is before In "${inNorm.time}" — verify AM/PM`);
            if (confidence === 'high') confidence = 'medium';
          }
        }

        return {
          identifier,
          name,
          isAbsent,
          inTime: inNorm.time,
          outTime: outNorm.time,
          activityCode: resolveActivityCodeFromDb(cleanStr(r.activityCode), activityRows),
          quantity: toFiniteNumber(r.quantity),
          startMeter: toFiniteNumber(r.startMeter),
          endMeter: toFiniteNumber(r.endMeter),
          remarks: cleanStr(r.remarks),
          confidence,
          issueNote: issueParts.length > 0 ? issueParts.join(' · ') : undefined,
          matchedId: match.matchedId,
          matchTier: match.matchTier,
          matchReason: match.matchReason,
        };
      })
      .filter(
        (r) =>
          r.identifier ||
          r.name ||
          r.inTime ||
          r.outTime ||
          r.isAbsent ||
          r.quantity !== undefined ||
          r.startMeter !== undefined ||
          r.endMeter !== undefined
      );

    res.json({ rows: normalizedRows, siteCatalog });
  } catch (error: any) {
    console.error('parseTimesheetPhoto error:', error);
    res.status(500).json({ error: error?.message || 'Failed to parse photo.' });
  }
};
