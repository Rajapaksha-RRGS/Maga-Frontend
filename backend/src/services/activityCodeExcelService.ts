/**
 * activityCodeExcelService.ts
 *
 * Shared Excel/CSV parsing, strict ALL-OR-NOTHING validation, template generation,
 * error-report workbook export, and atomic DB commit for Project Activity Codes.
 *
 * Business rules enforced here:
 * 1. MF_G_ACTIVITY_CODE stores ONLY original master codes (00-00-00-00) and approved
 *    standalone codes (ZIDLE, ZOTHE, etc.). Derived codes (e.g. 01-10-10-00-01) NEVER
 *    get inserted into MF_G_ACTIVITY_CODE.
 * 2. Every imported code in a project Excel (master, standalone, OR derived like -01)
 *    must resolve against MF_G_ACTIVITY_CODE (for derived codes, its base 00-00-00-00
 *    master must exist in MF_G_ACTIVITY_CODE).
 * 3. Validation is strictly ALL-OR-NOTHING: if even 1 row fails validation, zero rows
 *    are written to MF_L_ACTIVITY_CODE and a downloadable Excel error report is produced.
 * 4. Imported derived codes are saved WITHOUT phantom parent rows in MF_L_ACTIVITY_CODE,
 *    with exportMode = 'SELF', so they can be grouped visually under their master code
 *    AND serve as valid parents for Site Admin SITE_CUSTOM sub-activities.
 */
import ExcelJS from 'exceljs';
import prisma from '../config/prisma';
import {
  classifyActivityCode,
  normalizeActivityCode,
  type ActivityClassificationType,
} from '../utils/activityCodeHelper';

export interface ParsedActivityRow {
  rowNumber: number; // 1-based Excel row number (including header row = 1)
  code: string;
  description: string;
  unit: string;
  statusRaw: string;
}

export interface ActivityImportError {
  row: number;
  code: string;
  baseCode: string;
  description: string;
  unit: string;
  field: string;
  reason: string;
  suggestion: string;
}

export interface ActivityPreviewRow {
  rowNumber: number;
  code: string;
  description: string;
  unit: string;
  baseCode: string;
  baseMasterDescription: string | null;
  classification: ActivityClassificationType;
  action: 'NEW_MASTER' | 'NEW_DERIVED' | 'NEW_STANDALONE' | 'UPDATE' | 'PROMOTE_TO_OFFICIAL' | 'ERROR';
  isValid: boolean;
  errors: ActivityImportError[];
}

export interface ActivityValidationResult {
  canCommit: boolean;
  summary: {
    totalRows: number;
    newMasters: number;
    newDerived: number;
    newStandalone: number;
    updates: number;
    errorCount: number;
    missingMasterCount: number;
  };
  rows: ActivityPreviewRow[];
  errors: ActivityImportError[];
}

const CODE_HEADER_ALIASES = [
  'activitycode', 'code', 'actcode', 'activity', 'codeno', 'boqcode', 'itemcode', 'costcode', 'taskcode',
];
const DESC_HEADER_ALIASES = [
  'description', 'activitydescription', 'taskdescription', 'workpackage', 'workpackagedescription',
  'name', 'activityname', 'title', 'details',
];
const UNIT_HEADER_ALIASES = [
  'unit', 'uom', 'unitofmeasure', 'unitname', 'measureunit',
];
const STATUS_HEADER_ALIASES = [
  'status', 'state', 'active',
];

function cleanHeaderKey(raw: string): string {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function mapCanonicalColumn(rawHeader: string): 'code' | 'description' | 'unit' | 'status' | null {
  const key = cleanHeaderKey(rawHeader);
  if (!key) return null;
  if (CODE_HEADER_ALIASES.includes(key)) return 'code';
  if (DESC_HEADER_ALIASES.includes(key)) return 'description';
  if (UNIT_HEADER_ALIASES.includes(key)) return 'unit';
  if (STATUS_HEADER_ALIASES.includes(key)) return 'status';
  return null;
}

/**
 * Safely reads an ExcelJS cell into a trimmed string without letting rich text,
 * formula objects, or numbers degrade to "[object Object]".
 */
function cellToString(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (val instanceof Date) return val.toISOString().split('T')[0];
  if (typeof val === 'object') {
    if ('text' in val && val.text !== undefined) return String(val.text).trim();
    if ('result' in val && val.result !== undefined && val.result !== null) return String(val.result).trim();
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
  }
  return String(cell.text || '').trim();
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const candidates = [',', ';', '|', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    const count = firstLine.split(delim).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return bestCount > 0 ? best : ',';
}

interface MatrixRow {
  rowNumber: number; // Original 1-based Excel/CSV physical row number
  values: string[];
}

function parseCsvMatrix(rawText: string): MatrixRow[] {
  const text = rawText.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(text);
  const matrix: MatrixRow[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let physicalRow = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"') {
      if (inQuotes && next === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(field.trim());
      field = '';
    } else if ((ch === '\r' || ch === '\n') && !inQuotes) {
      if (ch === '\r' && next === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) matrix.push({ rowNumber: physicalRow, values: row });
      row = [];
      field = '';
      physicalRow++;
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) matrix.push({ rowNumber: physicalRow, values: row });
  return matrix;
}

/**
 * Parses an uploaded .xlsx, .csv, .tsv, or .txt buffer into normalized activity rows.
 * Preserves each row's true 1-based spreadsheet row number even when blank rows appear above or between entries.
 * Scans the first 10 non-empty rows to locate the header row in case Monitoring Dept adds a title banner.
 */
export async function parseActivityCodeFile(
  buffer: Buffer,
  fileName: string
): Promise<{ rows: ParsedActivityRow[]; detectedColumns: string[] }> {
  const lower = (fileName || '').toLowerCase();
  let matrix: MatrixRow[] = [];

  if (lower.endsWith('.xlsx')) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets.find((ws) => ws.actualRowCount > 0);
    if (!sheet) {
      return { rows: [], detectedColumns: [] };
    }
    sheet.eachRow({ includeEmpty: false }, (excelRow) => {
      const values: string[] = [];
      const maxCol = Math.max(excelRow.cellCount, 10);
      for (let c = 1; c <= maxCol; c++) {
        values.push(cellToString(excelRow.getCell(c)));
      }
      if (values.some((v) => v !== '')) {
        matrix.push({ rowNumber: excelRow.number, values });
      }
    });
  } else if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    matrix = parseCsvMatrix(buffer.toString('utf8'));
  } else {
    throw new Error('Unsupported file type. Please upload an Excel (.xlsx) or CSV (.csv) file.');
  }

  if (matrix.length === 0) {
    return { rows: [], detectedColumns: [] };
  }

  // Locate header row within first 10 non-empty rows (handles title rows above table)
  let headerIdx = 0;
  let colMap: Partial<Record<'code' | 'description' | 'unit' | 'status', number>> = {};
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const candidate: Partial<Record<'code' | 'description' | 'unit' | 'status', number>> = {};
    matrix[i].values.forEach((headerCell, idx) => {
      const canonical = mapCanonicalColumn(headerCell);
      if (canonical && candidate[canonical] === undefined) {
        candidate[canonical] = idx;
      }
    });
    if (candidate.code !== undefined) {
      headerIdx = i;
      colMap = candidate;
      break;
    }
  }

  if (colMap.code === undefined) {
    throw new Error(
      'Could not find an "Activity Code" column header. Please use the template or include columns: Activity Code, Description, Unit.'
    );
  }

  const detectedColumns = matrix[headerIdx].values.map((h) => h.trim()).filter(Boolean);
  const rows: ParsedActivityRow[] = [];

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r].values;
    const code = colMap.code !== undefined ? (cells[colMap.code] || '').trim() : '';
    const description = colMap.description !== undefined ? (cells[colMap.description] || '').trim() : '';
    const unit = colMap.unit !== undefined ? (cells[colMap.unit] || '').trim() : '';
    const statusRaw = colMap.status !== undefined ? (cells[colMap.status] || '').trim() : '';

    if (!code && !description && !unit) continue;

    rows.push({
      rowNumber: matrix[r].rowNumber,
      code,
      description,
      unit,
      statusRaw,
    });
  }

  return { rows, detectedColumns };
}

/**
 * Validates every row strictly against MF_G_ACTIVITY_CODE (pure master catalog)
 * and existing project rows in MF_L_ACTIVITY_CODE. Zero DB mutations occur here.
 */
export async function validateProjectActivityImport(
  projectId: string,
  parsedRows: ParsedActivityRow[]
): Promise<ActivityValidationResult> {
  if (parsedRows.length === 0) {
    return {
      canCommit: false,
      summary: {
        totalRows: 0,
        newMasters: 0,
        newDerived: 0,
        newStandalone: 0,
        updates: 0,
        errorCount: 1,
        missingMasterCount: 0,
      },
      rows: [],
      errors: [
        {
          row: 0,
          code: '',
          baseCode: '',
          description: '',
          unit: '',
          field: 'File',
          reason: 'No data rows found in the uploaded file.',
          suggestion: 'Add at least one activity code row below the header and try again.',
        },
      ],
    };
  }

  // Collect every lookup code (normalized exact code + derived base 00-00-00-00 code)
  const masterLookupSet = new Set<string>();
  const exactCodes = new Set<string>();

  for (const r of parsedRows) {
    const norm = normalizeActivityCode(r.code);
    if (!norm) continue;
    exactCodes.add(norm);
    const cls = classifyActivityCode(norm);
    masterLookupSet.add(cls.baseCode);
    masterLookupSet.add(norm);
  }

  const [masterRecords, existingProjectRows] = await Promise.all([
    prisma.mF_G_ActivityCode.findMany({
      where: {
        code: { in: Array.from(masterLookupSet) },
        isActive: true,
      },
      select: { id: true, code: true, description: true, unit: true, codeType: true },
    }),
    prisma.mF_P_ActivityCode.findMany({
      where: {
        projectId,
        code: { in: Array.from(exactCodes) },
      },
      select: { id: true, code: true, source: true, exportMode: true, status: true },
    }),
  ]);

  const masterMap = new Map(masterRecords.map((m) => [normalizeActivityCode(m.code), m]));
  const existingMap = new Map(existingProjectRows.map((p) => [normalizeActivityCode(p.code), p]));

  // Track duplicates inside the uploaded file
  const firstSeenRowByCode = new Map<string, number>();

  const rows: ActivityPreviewRow[] = [];
  const errors: ActivityImportError[] = [];
  let newMasters = 0;
  let newDerived = 0;
  let newStandalone = 0;
  let updates = 0;
  let missingMasterCount = 0;

  for (const raw of parsedRows) {
    const rowErrors: ActivityImportError[] = [];
    const code = normalizeActivityCode(raw.code);
    const cls = classifyActivityCode(code);
    const unit = raw.unit.trim();
    let description = raw.description.trim();

    if (!code) {
      rowErrors.push({
        row: raw.rowNumber,
        code: '',
        baseCode: '',
        description,
        unit,
        field: 'Activity Code',
        reason: 'Activity code is empty.',
        suggestion: 'Enter a valid code (e.g. 01-10-10-00 or 01-10-10-00-01).',
      });
    } else {
      const prevRow = firstSeenRowByCode.get(code);
      if (prevRow !== undefined) {
        rowErrors.push({
          row: raw.rowNumber,
          code,
          baseCode: cls.baseCode,
          description,
          unit,
          field: 'Activity Code',
          reason: `Duplicate activity code "${code}" (already appears on row ${prevRow}).`,
          suggestion: 'Remove duplicate rows so each activity code appears only once.',
        });
      } else {
        firstSeenRowByCode.set(code, raw.rowNumber);
      }
    }

    // Validate against pure Master Catalog (MF_G_ACTIVITY_CODE)
    let matchedMaster: (typeof masterRecords)[number] | undefined;
    if (code) {
      if (cls.type === 'DERIVED_CHILD') {
        matchedMaster = masterMap.get(cls.baseCode);
        if (!matchedMaster) {
          missingMasterCount++;
          rowErrors.push({
            row: raw.rowNumber,
            code,
            baseCode: cls.baseCode,
            description,
            unit,
            field: 'Base Master Code',
            reason: `Base master code "${cls.baseCode}" does not exist in ERP Master Catalog (MF_G_ACTIVITY_CODE).`,
            suggestion: `Confirm "${cls.baseCode}" is registered in Super Admin → ERP Master Catalog, or fix the code format (e.g. ${cls.baseCode}-01).`,
          });
        }
      } else if (cls.type === 'STANDARD_MASTER') {
        matchedMaster = masterMap.get(code);
        if (!matchedMaster) {
          missingMasterCount++;
          rowErrors.push({
            row: raw.rowNumber,
            code,
            baseCode: cls.baseCode,
            description,
            unit,
            field: 'Activity Code',
            reason: `Master code "${code}" does not exist in ERP Master Catalog (MF_G_ACTIVITY_CODE).`,
            suggestion: `Add "${code}" to Super Admin → ERP Master Catalog before assigning it to this project.`,
          });
        }
      } else {
        // STANDALONE_SPECIAL: must match an approved standalone code in MF_G_ACTIVITY_CODE
        matchedMaster = masterMap.get(code);
        if (!matchedMaster) {
          missingMasterCount++;
          rowErrors.push({
            row: raw.rowNumber,
            code,
            baseCode: code,
            description,
            unit,
            field: 'Activity Code',
            reason: `Code "${code}" is not a valid 00-00-00-00 / 00-00-00-00-01 code and is not registered as a Standalone ERP code.`,
            suggestion: 'Use format 00-00-00-00 or 00-00-00-00-01, or register this standalone code in ERP Master Catalog.',
          });
        }
      }
    }

    if (!description) {
      if (matchedMaster?.description && cls.type !== 'DERIVED_CHILD') {
        description = matchedMaster.description;
      } else {
        rowErrors.push({
          row: raw.rowNumber,
          code,
          baseCode: cls.baseCode,
          description: '',
          unit,
          field: 'Description',
          reason: 'Description is required.',
          suggestion: 'Provide a clear work package / task description.',
        });
      }
    }

    const existing = code ? existingMap.get(code) : undefined;
    let action: ActivityPreviewRow['action'] = 'ERROR';

    if (rowErrors.length === 0) {
      if (existing) {
        if ((existing.source || '').toUpperCase() === 'SITE_CUSTOM') {
          action = 'PROMOTE_TO_OFFICIAL';
        } else {
          action = 'UPDATE';
        }
        updates++;
      } else if (cls.type === 'DERIVED_CHILD') {
        action = 'NEW_DERIVED';
        newDerived++;
      } else if (cls.type === 'STANDALONE_SPECIAL') {
        action = 'NEW_STANDALONE';
        newStandalone++;
      } else {
        action = 'NEW_MASTER';
        newMasters++;
      }
    } else {
      errors.push(...rowErrors);
    }

    rows.push({
      rowNumber: raw.rowNumber,
      code: code || raw.code,
      description,
      unit: unit || matchedMaster?.unit || '',
      baseCode: cls.baseCode,
      baseMasterDescription: matchedMaster?.description || null,
      classification: cls.type,
      action,
      isValid: rowErrors.length === 0,
      errors: rowErrors,
    });
  }

  return {
    canCommit: errors.length === 0 && rows.length > 0,
    summary: {
      totalRows: rows.length,
      newMasters,
      newDerived,
      newStandalone,
      updates,
      errorCount: errors.length,
      missingMasterCount,
    },
    rows,
    errors,
  };
}

/**
 * Atomically commits a validated Monitoring Excel / Super Admin import to MF_L_ACTIVITY_CODE.
 * Re-validates server-side; if ANY error exists, records a REJECTED batch log and writes ZERO rows.
 */
export async function commitProjectActivityImport(params: {
  projectId: string;
  fileName: string;
  parsedRows: ParsedActivityRow[];
  source: 'MONITORING_EXCEL' | 'SUPER_ADMIN';
  uploadedById?: string;
  uploadedByName?: string;
  uploadedByRole: string;
}) {
  const { projectId, fileName, parsedRows, source, uploadedById, uploadedByName, uploadedByRole } = params;
  const validation = await validateProjectActivityImport(projectId, parsedRows);

  if (!validation.canCommit) {
    // Audit rejected attempt without mutating MF_L_ACTIVITY_CODE
    const rejectedBatch = await prisma.mF_P_ActivityImportBatch.create({
      data: {
        projectId,
        fileName: fileName || 'activity_codes.xlsx',
        uploadedById: uploadedById || null,
        uploadedByName: uploadedByName || null,
        uploadedByRole,
        source,
        status: 'REJECTED',
        totalRows: validation.summary.totalRows,
        insertedCount: 0,
        updatedCount: 0,
        failedCount: validation.errors.length,
        errorSummary: validation.errors.slice(0, 500) as any,
      },
    });

    return {
      committed: false,
      batch: rejectedBatch,
      validation,
    };
  }

  const baseCodes = Array.from(new Set(validation.rows.map((r) => r.baseCode).filter(Boolean)));
  const exactCodes = validation.rows.map((r) => r.code);

  const [masters, existingRows] = await Promise.all([
    prisma.mF_G_ActivityCode.findMany({
      where: { code: { in: baseCodes } },
      select: { id: true, code: true, unit: true },
    }),
    prisma.mF_P_ActivityCode.findMany({
      where: { projectId, code: { in: exactCodes } },
      select: { id: true, code: true },
    }),
  ]);

  const masterIdByCode = new Map(masters.map((m) => [normalizeActivityCode(m.code), m]));
  const existingIdByCode = new Map(existingRows.map((e) => [normalizeActivityCode(e.code), e.id]));

  const toCreate: Array<{
    projectId: string;
    code: string;
    description: string;
    unit: string | null;
    corporateActivityCodeId: string | null;
    parentActivityId: null;
    isDerived: boolean;
    source: string;
    exportMode: string;
    status: string;
    importBatchId: string;
  }> = [];

  const toUpdate: Array<{
    id: string;
    description: string;
    unit: string | null;
    corporateActivityCodeId: string | null;
    isDerived: boolean;
    source: string;
    exportMode: string;
    status: string;
    importBatchId: string;
  }> = [];

  const batchResult = await prisma.$transaction(
    async (tx) => {
      const batch = await tx.mF_P_ActivityImportBatch.create({
        data: {
          projectId,
          fileName: fileName || 'activity_codes.xlsx',
          uploadedById: uploadedById || null,
          uploadedByName: uploadedByName || null,
          uploadedByRole,
          source,
          status: 'COMMITTED',
          totalRows: validation.summary.totalRows,
          insertedCount: 0,
          updatedCount: 0,
          failedCount: 0,
        },
      });

      for (const row of validation.rows) {
        const master = masterIdByCode.get(row.baseCode);
        const existingId = existingIdByCode.get(row.code);
        const isDerived = row.classification === 'DERIVED_CHILD';
        const finalUnit = row.unit.trim() || master?.unit || null;

        if (existingId) {
          toUpdate.push({
            id: existingId,
            description: row.description,
            unit: finalUnit,
            corporateActivityCodeId: master?.id || null,
            isDerived,
            source,
            exportMode: 'SELF',
            status: 'active',
            importBatchId: batch.id,
          });
        } else {
          toCreate.push({
            projectId,
            code: row.code,
            description: row.description,
            unit: finalUnit,
            corporateActivityCodeId: master?.id || null,
            parentActivityId: null, // No phantom parent row; UI groups by corporateActivityCodeId/baseCode
            isDerived,
            source,
            exportMode: 'SELF',
            status: 'active',
            importBatchId: batch.id,
          });
        }
      }

      const CREATE_CHUNK = 500;
      for (let i = 0; i < toCreate.length; i += CREATE_CHUNK) {
        await tx.mF_P_ActivityCode.createMany({
          data: toCreate.slice(i, i + CREATE_CHUNK),
          skipDuplicates: true,
        });
      }

      const UPDATE_CHUNK = 50;
      for (let i = 0; i < toUpdate.length; i += UPDATE_CHUNK) {
        const chunk = toUpdate.slice(i, i + UPDATE_CHUNK);
        await Promise.all(
          chunk.map((item) =>
            tx.mF_P_ActivityCode.update({
              where: { id: item.id },
              data: {
                description: item.description,
                unit: item.unit,
                corporateActivityCodeId: item.corporateActivityCodeId,
                isDerived: item.isDerived,
                parentActivityId: null,
                source: item.source,
                exportMode: item.exportMode,
                status: item.status,
                importBatchId: item.importBatchId,
              },
            })
          )
        );
      }

      const updatedBatch = await tx.mF_P_ActivityImportBatch.update({
        where: { id: batch.id },
        data: {
          insertedCount: toCreate.length,
          updatedCount: toUpdate.length,
        },
      });

      return updatedBatch;
    },
    { maxWait: 10000, timeout: 60000 }
  );

  return {
    committed: true,
    batch: batchResult,
    validation,
  };
}

/**
 * Generates the official Monitoring Dept Activity Code Excel Template (.xlsx).
 */
export async function buildActivityCodeTemplateWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Maga App';
  wb.created = new Date();

  const sheet = wb.addWorksheet('Activity Codes');
  sheet.columns = [
    { header: 'Activity Code', key: 'code', width: 22 },
    { header: 'Description', key: 'description', width: 48 },
    { header: 'Unit', key: 'unit', width: 12 },
  ];

  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
  header.alignment = { vertical: 'middle', horizontal: 'left' };
  header.height = 24;

  sheet.addRows([
    { code: '01-10-10-00', description: 'Excavation & Earthwork (Master Code)', unit: 'm3' },
    { code: '01-10-10-00-01', description: 'Bulk Excavation - Sector A (Derived Code)', unit: 'm3' },
    { code: '01-10-10-00-02', description: 'Rock Excavation - Sector B (Derived Code)', unit: 'm3' },
    { code: 'ZIDLE', description: 'Idle / Waiting Time (Standalone ERP Code)', unit: 'hrs' },
  ]);

  // Keep Activity Code formatted as Text so Excel does not strip leading zeros
  sheet.getColumn(1).numFmt = '@';
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const info = wb.addWorksheet('Instructions');
  info.columns = [{ header: 'Monitoring Dept — Project Activity Code Upload Rules', key: 'rule', width: 90 }];
  info.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  info.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  [
    '1. Master Code format: 00-00-00-00 (must exist in ERP Master Catalog).',
    '2. Derived Project Code format: 00-00-00-00-01, 00-00-00-00-02, etc. (base 00-00-00-00 must exist in ERP Master Catalog).',
    '3. Standalone codes (e.g. ZIDLE, ZOTHE) must already be registered in ERP Master Catalog.',
    '4. Strict ALL-OR-NOTHING rule: If ANY row has an error (missing master, duplicate, blank description), NO rows are imported.',
    '5. When errors occur, an Excel error report is downloaded automatically with Row #, Reason, and Suggested Fix.',
    '6. Keep Activity Code column formatted as Text to preserve leading zeros (e.g. 01-10-10-00-01).',
  ].forEach((text) => info.addRow({ rule: text }));

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

/**
 * Generates a styled Excel error report workbook (.xlsx) for rejected Monitoring imports.
 */
export async function buildErrorReportWorkbook(
  sourceFileName: string,
  errors: ActivityImportError[],
  projectLabel?: string
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Maga App';
  wb.created = new Date();

  const sheet = wb.addWorksheet('Import Errors');
  sheet.columns = [
    { header: 'Excel Row', key: 'row', width: 12 },
    { header: 'Activity Code', key: 'code', width: 22 },
    { header: 'Base Master Code', key: 'baseCode', width: 20 },
    { header: 'Description', key: 'description', width: 34 },
    { header: 'Unit', key: 'unit', width: 10 },
    { header: 'Issue Field', key: 'field', width: 18 },
    { header: 'Error Reason', key: 'reason', width: 52 },
    { header: 'Suggested Fix', key: 'suggestion', width: 48 },
  ];

  sheet.mergeCells('A1:H1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `Activity Code Import Rejected — ${errors.length} Error(s) Found${projectLabel ? ` (${projectLabel})` : ''} | File: ${sourceFileName}`;
  titleCell.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB91C1C' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(1).height = 28;

  const headerRow = sheet.getRow(2);
  headerRow.values = ['Excel Row', 'Activity Code', 'Base Master Code', 'Description', 'Unit', 'Issue Field', 'Error Reason', 'Suggested Fix'];
  headerRow.font = { bold: true, color: { argb: 'FF0F172A' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
  headerRow.height = 22;

  for (const err of errors) {
    const row = sheet.addRow({
      row: err.row,
      code: err.code,
      baseCode: err.baseCode,
      description: err.description,
      unit: err.unit,
      field: err.field,
      reason: err.reason,
      suggestion: err.suggestion,
    });
    row.getCell(2).numFmt = '@';
    row.getCell(3).numFmt = '@';
    row.alignment = { vertical: 'top', wrapText: true };
  }

  sheet.views = [{ state: 'frozen', ySplit: 2 }];

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
