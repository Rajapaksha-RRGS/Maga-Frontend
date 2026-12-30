/**
 * importErrorReport.ts
 *
 * Shared spreadsheet helper for all bulk import flows:
 * - Styled .xlsx template downloads with Text (@) format locked on NIC/EPF/Code/Phone
 *   columns so Excel never converts 12-digit Sri Lankan NICs into scientific notation.
 * - Safe .xlsx workbook parsing via ExcelJS (converts integer cells without E+ notation).
 * - Styled .xlsx (and .csv fallback) error report auto-download on all-or-nothing rejection.
 */
import ExcelJS from 'exceljs';

export interface ImportErrorEntry {
  row?: number;
  code?: string;
  name?: string;
  field?: string;
  reason: string;
  suggestion?: string;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Columns that store identifiers or digit strings where Excel must never coerce
 * values to numbers (scientific notation or stripped leading zeros).
 */
export function isTextLockedColumn(header: string): boolean {
  const clean = String(header || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!clean) return false;
  return [
    'nic',
    'nicno',
    'nicnumber',
    'nationalid',
    'idnumber',
    'epf',
    'epfno',
    'epfnumber',
    'employeecode',
    'empcode',
    'code',
    'identifier',
    'businesspartnercode',
    'bpcode',
    'vehicleno',
    'vehiclenumber',
    'standardequipmentnumber',
    'phone',
    'telephone',
    'mobile',
    'contactno',
    'brno',
    'brnumber',
    'businessentityidentifier',
  ].some((token) => clean === token || clean.includes('nic') || clean.includes('epf'));
}

function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[:\\/?*[\]]/g, ' ').trim();
  return (cleaned || 'Sheet1').slice(0, 31);
}

function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Extracts a cell value as a trimmed string without letting ExcelJS turn 12-digit
 * numeric NICs (e.g. 199416201234) into scientific notation strings.
 */
function extractExcelCellString(rawValue: ExcelJS.CellValue): string {
  if (rawValue === null || rawValue === undefined) return '';
  if (typeof rawValue === 'string') return rawValue.trim();
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return '';
    // Keep exact integer representation for IDs/NICs within IEEE-754 safe range
    if (Number.isInteger(rawValue) && Math.abs(rawValue) < 1e20) {
      return rawValue.toFixed(0);
    }
    return String(rawValue);
  }
  if (typeof rawValue === 'boolean') return rawValue ? 'true' : 'false';
  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime()) ? '' : rawValue.toISOString().slice(0, 10);
  }
  if (typeof rawValue === 'object') {
    if ('richText' in rawValue && Array.isArray(rawValue.richText)) {
      return rawValue.richText.map((part) => part.text || '').join('').trim();
    }
    if ('result' in rawValue) {
      return extractExcelCellString(rawValue.result as ExcelJS.CellValue);
    }
    if ('text' in rawValue && typeof rawValue.text === 'string') {
      return rawValue.text.trim();
    }
    if ('error' in rawValue && rawValue.error) {
      return String(rawValue.error).trim();
    }
  }
  return String(rawValue).trim();
}

/**
 * Serializes rows into RFC-4180 CSV with a UTF-8 BOM so Excel opens Unicode text cleanly.
 * Raw cell values (e.g. "1.99416E+11") are preserved verbatim so users can trace bad inputs.
 */
export function exportToCsvString(headers: string[], data: Record<string, any>[]): string {
  const headerRow = headers.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(',');
  const dataRows = data.map((row) =>
    headers
      .map((h) => {
        const val = row[h] !== undefined && row[h] !== null ? String(row[h]) : '';
        return `"${val.replace(/"/g, '""')}"`;
      })
      .join(',')
  );
  return `\uFEFF${[headerRow, ...dataRows].join('\r\n')}`;
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(filename, blob);
}

/**
 * Parses the first worksheet of an uploaded .xlsx file into mapped row records.
 * Preserves raw headers alongside canonical keys so both preview UI and backend aliases work.
 */
export async function parseExcelFileToRows(
  file: File,
  sampleHeaders: string[],
  findCanonicalKey: (rawHeader: string, targetKeys: string[]) => string | null
): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 1) {
    return { headers: [], rows: [] };
  }

  const headerRow = worksheet.getRow(1);
  const rawHeaders: Array<{ colIndex: number; raw: string; canonical: string }> = [];

  for (let c = 1; c <= worksheet.columnCount; c++) {
    const raw = extractExcelCellString(headerRow.getCell(c).value);
    if (!raw) continue;
    const canonical = findCanonicalKey(raw, sampleHeaders) || raw;
    rawHeaders.push({ colIndex: c, raw, canonical });
  }

  if (rawHeaders.length === 0) {
    return { headers: [], rows: [] };
  }

  const rows: Record<string, string>[] = [];
  for (let r = 2; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    const values = rawHeaders.map((h) => extractExcelCellString(row.getCell(h.colIndex).value));
    if (values.every((v) => !v)) continue;

    const rowObj: Record<string, string> = {};
    rawHeaders.forEach((h, idx) => {
      const val = values[idx];
      rowObj[h.raw] = val;
      if (h.canonical) {
        rowObj[h.canonical] = val;
      }
    });
    rows.push(rowObj);
  }

  return { headers: sampleHeaders, rows };
}

/**
 * Downloads a styled .xlsx import template with Text (@) number format locked on
 * identifier columns (NIC, EPF, Code, Phone) to prevent scientific notation mangling.
 */
export async function downloadExcelTemplate(params: {
  entityName: string;
  headers: string[];
  sampleData: Record<string, any>[];
  filename?: string;
}): Promise<string> {
  const { entityName, headers, sampleData, filename } = params;
  const slug = entityName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'import';
  const outName = filename || `${slug}_template.xlsx`;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mäga Engineering';
  workbook.created = new Date();

  const ws = workbook.addWorksheet(sanitizeSheetName(`${entityName} Template`), {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  ws.columns = headers.map((header) => {
    const maxSampleLen = sampleData.reduce(
      (max, row) => Math.max(max, String(row[header] ?? '').length),
      header.length
    );
    return {
      header,
      key: header,
      width: Math.min(40, Math.max(16, maxSampleLen + 4)),
      style: isTextLockedColumn(header) ? { numFmt: '@' } : undefined,
    };
  });

  const headerRow = ws.getRow(1);
  headerRow.height = 26;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A0A2E' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF3F3F46' } },
      left: { style: 'thin', color: { argb: 'FF3F3F46' } },
      bottom: { style: 'medium', color: { argb: 'FFC9A84C' } },
      right: { style: 'thin', color: { argb: 'FF3F3F46' } },
    };
  });

  sampleData.forEach((dataRow, idx) => {
    const rowObj: Record<string, any> = {};
    headers.forEach((h) => {
      rowObj[h] = dataRow[h] !== undefined && dataRow[h] !== null ? String(dataRow[h]) : '';
    });
    const added = ws.addRow(rowObj);
    added.height = 20;
    const isAlt = idx % 2 === 1;
    headers.forEach((h, colIdx) => {
      const cell = added.getCell(colIdx + 1);
      if (isTextLockedColumn(h)) {
        cell.numFmt = '@';
      }
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isAlt ? 'FFF8FAFC' : 'FFFFFFFF' },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  // Pre-format blank entry rows below samples so pasting NICs/Codes stays Text (@)
  const textColIndexes = headers
    .map((h, i) => (isTextLockedColumn(h) ? i + 1 : -1))
    .filter((i) => i > 0);
  if (textColIndexes.length > 0) {
    for (let r = sampleData.length + 2; r <= sampleData.length + 200; r++) {
      const row = ws.getRow(r);
      for (const colIdx of textColIndexes) {
        row.getCell(colIdx).numFmt = '@';
      }
    }
  }

  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: headers.length },
  };

  const buffer = await workbook.xlsx.writeBuffer();
  triggerBlobDownload(outName, new Blob([buffer], { type: XLSX_MIME }));
  return outName;
}

/**
 * Immediately downloads a failed-records CSV report into the user's Downloads folder.
 * Returns the generated filename, or null when there are no errors to export.
 */
export function downloadImportErrorReportCsv(params: {
  entityName: string;
  errors: ImportErrorEntry[];
  originalRows?: Record<string, any>[];
  sampleHeaders?: string[];
  filename?: string;
}): string | null {
  const { entityName, errors, originalRows, sampleHeaders = [], filename } = params;
  if (!errors || errors.length === 0) return null;

  const hasOriginalRows = Array.isArray(originalRows) && originalRows.length > 0 && sampleHeaders.length > 0;
  const rows = errors.map((err, idx) => {
    const dataRowNum = typeof err.row === 'number' && err.row > 0 ? err.row : idx + 1;
    const originalRow = hasOriginalRows ? originalRows[dataRowNum - 1] || {} : {};
    return {
      Excel_Row: typeof err.row === 'number' && err.row > 0 ? err.row + 1 : '',
      Identifier: err.code || err.name || '—',
      Issue_Field: err.field || 'General',
      Failure_Reason: err.reason,
      Suggested_Fix: err.suggestion || '',
      ...originalRow,
    };
  });

  const baseHeaders = ['Excel_Row', 'Identifier', 'Issue_Field', 'Failure_Reason', 'Suggested_Fix'];
  const exportHeaders = hasOriginalRows ? [...baseHeaders, ...sampleHeaders] : baseHeaders;
  const slug = entityName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'import';
  const outName = filename || `${slug}_failed_records.csv`;

  triggerCsvDownload(outName, exportToCsvString(exportHeaders, rows));
  return outName;
}

/**
 * Immediately downloads a styled .xlsx error report with Text (@) locked on NIC/Code columns
 * so valid 12-digit NICs never turn into scientific notation when the user opens it in Excel.
 * Automatically falls back to CSV if Excel generation fails.
 */
export async function downloadImportErrorReportExcel(params: {
  entityName: string;
  errors: ImportErrorEntry[];
  originalRows?: Record<string, any>[];
  sampleHeaders?: string[];
  filename?: string;
}): Promise<string | null> {
  const { entityName, errors, originalRows, sampleHeaders = [], filename } = params;
  if (!errors || errors.length === 0) return null;

  try {
    const hasOriginalRows =
      Array.isArray(originalRows) && originalRows.length > 0 && sampleHeaders.length > 0;
    const baseHeaders = ['Excel_Row', 'Identifier', 'Issue_Field', 'Failure_Reason', 'Suggested_Fix'];
    const exportHeaders = hasOriginalRows ? [...baseHeaders, ...sampleHeaders] : baseHeaders;
    const slug = entityName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'import';
    const outName = filename || `${slug}_failed_records.xlsx`;

    const rowObjects = errors.map((err, idx) => {
      const dataRowNum = typeof err.row === 'number' && err.row > 0 ? err.row : idx + 1;
      const originalRow = hasOriginalRows ? originalRows[dataRowNum - 1] || {} : {};
      const rowData: Record<string, string> = {
        Excel_Row: typeof err.row === 'number' && err.row > 0 ? String(err.row + 1) : 'DB',
        Identifier: String(err.code || err.name || '—'),
        Issue_Field: String(err.field || 'General'),
        Failure_Reason: String(err.reason || ''),
        Suggested_Fix: String(err.suggestion || ''),
      };
      if (hasOriginalRows) {
        sampleHeaders.forEach((h) => {
          rowData[h] =
            originalRow[h] !== undefined && originalRow[h] !== null ? String(originalRow[h]) : '';
        });
      }
      return rowData;
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Mäga Engineering';
    workbook.created = new Date();

    const ws = workbook.addWorksheet('Failed Records', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    ws.columns = exportHeaders.map((header) => {
      const maxLen = rowObjects.reduce(
        (max, r) => Math.max(max, String(r[header] ?? '').length),
        header.length
      );
      const isDiagLong = header === 'Failure_Reason' || header === 'Suggested_Fix';
      const width = isDiagLong
        ? Math.min(52, Math.max(28, maxLen * 0.7))
        : Math.min(34, Math.max(12, maxLen + 4));
      return {
        header,
        key: header,
        width,
        style: isTextLockedColumn(header) ? { numFmt: '@' } : undefined,
      };
    });

    const headerRow = ws.getRow(1);
    headerRow.height = 26;
    exportHeaders.forEach((h, i) => {
      const cell = headerRow.getCell(i + 1);
      const isDiag = baseHeaders.includes(h);
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isDiag ? 'FF991B1B' : 'FF1A0A2E' },
      };
      cell.alignment = { vertical: 'middle', horizontal: i === 0 ? 'center' : 'left', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF3F3F46' } },
        left: { style: 'thin', color: { argb: 'FF3F3F46' } },
        bottom: { style: 'medium', color: { argb: 'FFEF4444' } },
        right: { style: 'thin', color: { argb: 'FF3F3F46' } },
      };
    });

    rowObjects.forEach((dataRow, rowIdx) => {
      const added = ws.addRow(dataRow);
      const isAlt = rowIdx % 2 === 1;
      exportHeaders.forEach((h, colIdx) => {
        const cell = added.getCell(colIdx + 1);
        if (isTextLockedColumn(h)) {
          cell.numFmt = '@';
        }
        if (h === 'Failure_Reason') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { color: { argb: 'FF991B1B' }, bold: true, size: 10 };
        } else if (h === 'Issue_Field') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          cell.font = { color: { argb: 'FF92400E' }, bold: true, size: 10 };
        } else {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: isAlt ? 'FFF8FAFC' : 'FFFFFFFF' },
          };
          cell.font = { size: 10, color: { argb: 'FF0F172A' } };
        }
        cell.alignment = {
          vertical: 'middle',
          horizontal: h === 'Excel_Row' ? 'center' : 'left',
          wrapText: h === 'Failure_Reason' || h === 'Suggested_Fix',
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    });

    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: exportHeaders.length },
    };

    const buffer = await workbook.xlsx.writeBuffer();
    triggerBlobDownload(outName, new Blob([buffer], { type: XLSX_MIME }));
    return outName;
  } catch {
    return downloadImportErrorReportCsv({
      entityName,
      errors,
      originalRows,
      sampleHeaders,
      filename: filename ? filename.replace(/\.xlsx$/i, '.csv') : undefined,
    });
  }
}
