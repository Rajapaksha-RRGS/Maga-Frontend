/**
 * SACsvImportModal.tsx — Super Admin Universal CSV Bulk Import Modal
 *
 * Provides enterprise-grade CSV import with:
 *   1. Downloadable sample template (.csv)
 *   2. RFC-4180 robust client-side CSV parsing (handles quotes, commas, BOM, empty rows)
 *   3. Smart Column Alias Normalizer (auto-maps "ERP New Code" -> "employeeCode", "Trade Group" -> "tradeGroup", etc.)
 *   4. Client-side preview & pre-validation (missing required fields, duplicate warnings)
 *   5. Detailed failure ledger per row (Row #, Code, Name, Field, Reason, Actionable Suggestion)
 *   6. 1-click "Download Failed Rows (.csv)" for effortless correction in Excel
 */
import { useState, useEffect, useRef, useId, useMemo } from 'react';
import {
  X,
  UploadCloud,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  RefreshCw,
  HelpCircle,
  Info,
} from 'lucide-react';
import api from '../config/api';

export interface CsvImportErrorItem {
  row: number;
  code?: string;
  name?: string;
  field?: string;
  reason: string;
  suggestion?: string;
}

export interface SACsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  entityName: string;
  endpoint: string;
  sampleHeaders: string[];
  sampleData: Record<string, string>[];
  requiredFields: string[];
  columnLabels?: Record<string, string>;
  onSuccess?: () => void;
}

/**
 * Common column name aliases used in Excel/ERP exports
 */
const ALIAS_MAP: Record<string, string[]> = {
  employeeCode: ['employee code', 'emp code', 'erp new code', 'erp code', 'code', 'emp_no', 'emp no', 'employee no'],
  fullName: ['full name', 'employee name', 'name', 'calling name', 'emp name', 'worker name'],
  nicNo: ['nic no', 'nic number', 'nic', 'national id', 'id number', 'business entity identifier'],
  tradeGroup: ['trade group', 'trade', 'designation', 'occupation', 'trade code', 'trade name'],
  dailyRate: ['daily rate', 'rate (rs.)', 'rate', 'basic rate', 'daily rate (lkr)', 'rate rs'],
  costRate: ['cost rate', 'cost rate (lkr)', 'cost'],
  minimumUtilization: ['minimum utilization', 'min utilization', 'min hours'],
  epfNo: ['epf no', 'epf', 'epf number'],
  employeeType: ['employee type', 'type', 'employment type'],
  currentWorkingProject: [
    'current working project',
    'curantworking project',
    'curant working project',
    'curantworkingproject',
    'current_working_project',
    'subdomain',
    'subdomain name',
    'subdomain_name',
    'sub domain',
    'sub_domain',
    'project code',
    'project',
    'project name',
    'site',
    'site name',
    'working project',
    'site code',
    'current project',
    'working place',
    'assigned project',
  ],
  businessPartnerCode: ['business partner code', 'bp code', 'business partner', 'bp', 'supplier', 'vendor'],
  businessPartner: ['business partner', 'bp code', 'bp', 'business partner code'],
  isOperator: ['operator (y/n)', 'is operator', 'operator', 'is_operator', 'machine operator'],
  standardEquipmentNumber: ['standard equipment number', 'erp new code', 'equipment code', 'machine code', 'asset no', 'code'],
  equipmentName: ['equipment name', 'machine name', 'name', 'description', 'model'],
  vehicleNo: ['vehicle no', 'vehicle number', 'registration no', 'plate no', 'reg no'],
  unit: ['unit', 'meter unit', 'unit of measure'],
  condition: ['condition', 'machine condition'],
  code: ['code', 'partner code', 'bp code', 'activity code', 'trade code'],
  name: ['name', 'company name', 'partner name', 'trade name', 'activity name'],
  description: ['description', 'title', 'details'],
  address: ['address', 'street', 'address line 1'],
  city: ['city', 'town'],
  country: ['country'],
  contactPerson: ['contact person', 'contact', 'person'],
  phone: ['phone', 'telephone', 'mobile', 'contact no'],
  email: ['email', 'email address'],
  rating: ['rating', 'grade'],
};

/**
 * Finds the canonical sample header key that matches a given raw header string
 */
function findCanonicalKey(rawHeader: string, targetKeys: string[]): string | null {
  const cleanRaw = rawHeader.toLowerCase().replace(/[^a-z0-9]/g, '');

  for (const target of targetKeys) {
    const cleanTarget = target.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanRaw === cleanTarget) return target;

    const aliases = ALIAS_MAP[target] || [];
    for (const alias of aliases) {
      const cleanAlias = alias.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanRaw === cleanAlias) return target;
    }
  }
  return null;
}

/**
 * Robust RFC-4180 compliant CSV parser that handles:
 * - Windows (CRLF) and Unix (LF) line breaks
 * - Escaped double quotes ("" inside "...")
 * - Commas inside quoted fields
 * - Excel UTF-8 BOM (\uFEFF)
 * - Trailing blank rows
 */
/**
 * Auto-detects the delimiter used in the text (Comma ',', Pipe '|', Semicolon ';', or Tab '\t')
 */
function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return ',';
  const firstLine = lines[0];

  const counts: Record<string, number> = {
    ',': (firstLine.match(/,/g) || []).length,
    '|': (firstLine.match(/\|/g) || []).length,
    ';': (firstLine.match(/;/g) || []).length,
    '\t': (firstLine.match(/\t/g) || []).length,
  };

  let bestDelimiter = ',';
  let maxCount = 0;
  for (const [delim, count] of Object.entries(counts)) {
    if (count > maxCount) {
      maxCount = count;
      bestDelimiter = delim;
    }
  }

  return maxCount > 0 ? bestDelimiter : ',';
}

function parseCsvText(
  text: string,
  sampleHeaders: string[],
): { headers: string[]; rows: Record<string, string>[]; delimiter: string } {
  const cleanText = text.replace(/^\uFEFF/, '').trim();
  if (!cleanText) return { headers: [], rows: [], delimiter: ',' };

  const delimiter = detectDelimiter(cleanText);

  const parsedMatrix: string[][] = [];
  let currentRow: string[] = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (char === '"') {
      if (inQuotes) {
        if (nextChar === '"') {
          currentVal += '"';
          i++; // Escaped quote
        } else if (nextChar === delimiter || nextChar === '\r' || nextChar === '\n' || nextChar === undefined) {
          inQuotes = false; // Valid closing quote at boundary
        } else {
          currentVal += '"'; // Stray quote inside quoted text
        }
      } else {
        if (currentVal.trim() === '') {
          inQuotes = true; // Opening quote at start of field
        } else {
          currentVal += '"'; // Literal quote inside field (e.g. 4" or unescaped quote)
        }
      }
    } else if (char === delimiter && !inQuotes) {
      currentRow.push(currentVal.trim());
      currentVal = '';
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') i++;
      currentRow.push(currentVal.trim());
      if (currentRow.some((c) => c !== '')) {
        parsedMatrix.push(currentRow);
      }
      currentRow = [];
      currentVal = '';
    } else {
      currentVal += char;
    }
  }

  if (currentVal || currentRow.length > 0) {
    currentRow.push(currentVal.trim());
    if (currentRow.some((c) => c !== '')) {
      parsedMatrix.push(currentRow);
    }
  }

  if (parsedMatrix.length === 0) return { headers: [], rows: [], delimiter };

  const rawHeaders = parsedMatrix[0].map((h) => h.replace(/^["']|["']$/g, '').trim());

  // Build header mapping: originalHeader -> canonicalKey
  const headerMapping: Record<string, string> = {};
  rawHeaders.forEach((raw) => {
    const canonical = findCanonicalKey(raw, sampleHeaders);
    headerMapping[raw] = canonical || raw;
  });

  const rows: Record<string, string>[] = [];
  for (let r = 1; r < parsedMatrix.length; r++) {
    const rowVals = parsedMatrix[r];
    // Skip empty lines
    if (rowVals.every((val) => !val || val.trim() === '')) continue;

    const rowObj: Record<string, string> = {};
    rawHeaders.forEach((raw, idx) => {
      const val = rowVals[idx] !== undefined ? rowVals[idx].trim() : '';
      rowObj[raw] = val; // Store original
      const canonicalKey = headerMapping[raw];
      if (canonicalKey) {
        rowObj[canonicalKey] = val; // Store canonical key for system consumption
      }
    });
    rows.push(rowObj);
  }

  return { headers: sampleHeaders, rows, delimiter };
}

/**
 * Converts array of objects to standard CSV string
 */
function exportToCsvString(headers: string[], data: Record<string, any>[]): string {
  const headerRow = headers.map((h) => `"${h.replace(/"/g, '""')}"`).join(',');
  const dataRows = data.map((row) =>
    headers
      .map((h) => {
        const val = row[h] !== undefined && row[h] !== null ? String(row[h]) : '';
        return `"${val.replace(/"/g, '""')}"`;
      })
      .join(','),
  );
  return [headerRow, ...dataRows].join('\r\n');
}

/**
 * Triggers browser download of a CSV file
 */
function triggerCsvDownload(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function SACsvImportModal({
  isOpen,
  onClose,
  title,
  entityName,
  endpoint,
  sampleHeaders = [],
  sampleData = [],
  requiredFields = [],
  columnLabels = {},
  onSuccess,
}: SACsvImportModalProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // States
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<Record<string, string>[]>([]);
  const [detectedDelimiter, setDetectedDelimiter] = useState<string>(',');
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Submission & Results
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [importResult, setImportResult] = useState<{
    success: boolean;
    total: number;
    importedCount: number;
    insertedCount?: number;
    updatedCount?: number;
    failedCount: number;
    errors: CsvImportErrorItem[];
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    processed: number;
    total: number;
    percentage: number;
    currentBatch: number;
    totalBatches: number;
    statusText: string;
  } | null>(null);
  const [displayPercentage, setDisplayPercentage] = useState<number>(0);

  // ── Ultra-Smooth Micro-Tick Easing Engine (60fps Interpolation) ─────────────
  useEffect(() => {
    if (!uploadProgress || !isSubmitting) {
      if (!isSubmitting && !importResult) setDisplayPercentage(0);
      return;
    }

    const target = uploadProgress.percentage;
    const interval = setInterval(() => {
      setDisplayPercentage((prev) => {
        if (prev < target) {
          const diff = target - prev;
          const step = Math.max(0.3, diff * 0.12);
          return Math.min(target, +(prev + step).toFixed(1));
        } else if (target < 98) {
          return +(prev + 0.08).toFixed(1);
        }
        return prev;
      });
    }, 28);

    return () => clearInterval(interval);
  }, [uploadProgress?.percentage, isSubmitting, importResult]);

  // ── Pre-Validation Analysis (Unconditional Hook at Top-Level) ───────────────
  const validationSummary = useMemo(() => {
    if (parsedRows.length === 0) return { missingCount: 0, duplicateCount: 0, duplicateNicCount: 0, validCount: 0 };

    let missing = 0;
    const seenCodes = new Set<string>();
    const seenNics = new Set<string>();
    let duplicates = 0;
    let duplicateNics = 0;

    const primaryKey = requiredFields[0] || 'code';

    parsedRows.forEach((row) => {
      const isMissing = requiredFields.some((f) => !row[f]?.trim());
      if (isMissing) {
        missing++;
      }
      const codeVal = row[primaryKey]?.trim().toLowerCase();
      if (codeVal) {
        if (seenCodes.has(codeVal)) {
          duplicates++;
        } else {
          seenCodes.add(codeVal);
        }
      }
      const nicVal = row.nicNo?.trim().toUpperCase();
      if (nicVal) {
        if (seenNics.has(nicVal)) {
          duplicateNics++;
        } else {
          seenNics.add(nicVal);
        }
      }
    });

    return {
      missingCount: missing,
      duplicateCount: duplicates,
      duplicateNicCount: duplicateNics,
      validCount: parsedRows.length - missing,
    };
  }, [parsedRows, requiredFields]);

  // ── 1. Reset state ──────────────────────────────────────────────────────────
  const handleReset = () => {
    setSelectedFile(null);
    setParsedHeaders([]);
    setParsedRows([]);
    setDetectedDelimiter(',');
    setParseError(null);
    setImportResult(null);
    setUploadProgress(null);
    setDisplayPercentage(0);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // ── 2. Handle File Processing ───────────────────────────────────────────────
  const processFile = (file: File) => {
    const lower = file.name.toLowerCase();
    const isAllowed = lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv');
    if (!isAllowed) {
      setParseError('Please upload a valid spreadsheet file (.csv, .txt, or .tsv format).');
      return;
    }

    setParseError(null);
    setImportResult(null);
    setSelectedFile(file);

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = (e.target?.result as string) || '';
        const { headers, rows, delimiter } = parseCsvText(text, sampleHeaders);

        if (rows.length === 0) {
          setParseError('The uploaded file is empty or contains only blank rows.');
          setParsedRows([]);
          setParsedHeaders([]);
          return;
        }

        setDetectedDelimiter(delimiter);
        setParsedHeaders(headers);
        setParsedRows(rows);
      } catch (err: any) {
        setParseError(`Failed to parse file: ${err.message || 'Syntax error'}`);
      }
    };
    reader.onerror = () => {
      setParseError('Failed to read the file.');
    };
    reader.readAsText(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  // ── 3. Download Sample CSV Template ─────────────────────────────────────────
  const handleDownloadSample = () => {
    const csvContent = exportToCsvString(sampleHeaders, sampleData);
    const filename = `${entityName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_template.csv`;
    triggerCsvDownload(filename, csvContent);
  };

  // ── 4. Download Failed Rows CSV with Error & Suggestion Columns ─────────────
  const handleDownloadFailedRows = () => {
    if (!importResult || importResult.errors.length === 0) return;

    // Export only failed rows with clear error explanation columns (+1 accounts for header row in Excel)
    const failedRowsData = importResult.errors.map((err) => {
      const originalRow = parsedRows[err.row - 1] || {};
      return {
        Excel_Row: err.row + 1,
        Identifier: err.code || err.name || '—',
        Issue_Field: err.field || 'General',
        Failure_Reason: err.reason,
        Suggested_Fix: err.suggestion || '',
        ...originalRow,
      };
    });

    const exportHeaders = [
      'Excel_Row',
      'Identifier',
      'Issue_Field',
      'Failure_Reason',
      'Suggested_Fix',
      ...sampleHeaders,
    ];
    const csvContent = exportToCsvString(exportHeaders, failedRowsData);
    const filename = `${entityName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_failed_records.csv`;
    triggerCsvDownload(filename, csvContent);
  };

  // ── 5. Execute Import API Call with Chunked Progress ────────────────────────
  const BATCH_SIZE = 50;

  const handleExecuteImport = async () => {
    if (parsedRows.length === 0 || isSubmitting) return;

    setIsSubmitting(true);
    setParseError(null);
    setImportResult(null);

    const totalRecords = parsedRows.length;
    let accumulatedImported = 0;
    let accumulatedInserted = 0;
    let accumulatedUpdated = 0;
    const accumulatedErrors: CsvImportErrorItem[] = [];

    // Filter duplicate primary keys across the entire CSV BEFORE chunking into batches.
    // Otherwise batch 1 inserts row N and batch 2 sees it in the DB as "existing", silently overwriting it.
    const primaryKey = requiredFields[0] || 'code';
    const seenPrimaryRow = new Map<string, number>();
    const rowsToUpload: Array<{ originalRowNum: number; record: Record<string, string> }> = [];

    parsedRows.forEach((row, idx) => {
      const originalRowNum = idx + 1;
      const rawKey = (row[primaryKey] || '').trim().toUpperCase();
      if (rawKey) {
        const firstRow = seenPrimaryRow.get(rawKey);
        if (firstRow !== undefined) {
          accumulatedErrors.push({
            row: originalRowNum,
            code: rawKey,
            name: row.fullName || row.equipmentName || row.name || undefined,
            field: columnLabels[primaryKey] || primaryKey,
            reason: `Duplicate ${columnLabels[primaryKey] || primaryKey} '${rawKey}' in spreadsheet (already appears on data row #${firstRow}). Skipped to prevent overwriting the earlier row.`,
            suggestion: 'Remove duplicate rows or give each record a unique identifier code before re-uploading.',
          });
          return;
        }
        seenPrimaryRow.set(rawKey, originalRowNum);
      }
      rowsToUpload.push({ originalRowNum, record: row });
    });

    const uploadTotal = rowsToUpload.length;
    const totalBatches = Math.max(1, Math.ceil(uploadTotal / BATCH_SIZE));

    setUploadProgress({
      processed: 0,
      total: totalRecords,
      percentage: 0,
      currentBatch: 1,
      totalBatches,
      statusText:
        uploadTotal === 0
          ? 'No unique records left to upload. Compiling scorecard…'
          : `Preparing to import ${uploadTotal} unique records across ${totalBatches} batch${totalBatches > 1 ? 'es' : ''}…`,
    });

    try {
      for (let b = 0; b < totalBatches && uploadTotal > 0; b++) {
        const startIdx = b * BATCH_SIZE;
        const endIdx = Math.min(startIdx + BATCH_SIZE, uploadTotal);
        const batchSlice = rowsToUpload.slice(startIdx, endIdx);
        const batchRecords = batchSlice.map((entry) => entry.record);

        setUploadProgress({
          processed: startIdx,
          total: totalRecords,
          percentage: Math.round((startIdx / uploadTotal) * 100),
          currentBatch: b + 1,
          totalBatches,
          statusText: `Uploading batch ${b + 1} of ${totalBatches} (rows ${startIdx + 1}–${endIdx})…`,
        });

        const res = await api.post(endpoint, { records: batchRecords });
        const data = res.data;

        accumulatedImported += data.importedCount ?? 0;
        accumulatedInserted += data.insertedCount ?? 0;
        accumulatedUpdated += data.updatedCount ?? 0;

        if (Array.isArray(data.errors) && data.errors.length > 0) {
          const adjustedErrors = data.errors.map((err: CsvImportErrorItem) => {
            const batchIdx = Math.max(0, (err.row || 1) - 1);
            const mappedOriginalRow = batchSlice[batchIdx]?.originalRowNum ?? ((err.row || 1) + startIdx);
            return {
              ...err,
              row: mappedOriginalRow,
            };
          });
          accumulatedErrors.push(...adjustedErrors);
        }

        const currentProcessed = endIdx;
        const currentPercent = Math.round((currentProcessed / uploadTotal) * 100);

        setUploadProgress({
          processed: currentProcessed,
          total: totalRecords,
          percentage: currentPercent,
          currentBatch: b + 1,
          totalBatches,
          statusText:
            currentProcessed < uploadTotal
              ? `Batch ${b + 1} done (${currentProcessed}/${uploadTotal} records). Continuing…`
              : `All ${totalRecords} records processed. Compiling scorecard…`,
        });

        if (b < totalBatches - 1) {
          await new Promise((r) => setTimeout(r, 60));
        }
      }

      // Sort combined errors by original row order so diagnosis matches the spreadsheet
      accumulatedErrors.sort((a, b) => (a.row || 0) - (b.row || 0));

      setUploadProgress((prev) =>
        prev
          ? {
              ...prev,
              percentage: 100,
              processed: totalRecords,
              statusText: `All ${totalRecords} records processed! Compiling scorecard…`,
            }
          : null
      );
      // Allow visual display to glide smoothly to 100%
      await new Promise((r) => setTimeout(r, 380));

      const finalFailed = accumulatedErrors.length;
      setImportResult({
        success: true,
        total: totalRecords,
        importedCount: accumulatedImported,
        insertedCount: accumulatedInserted,
        updatedCount: accumulatedUpdated,
        failedCount: finalFailed,
        errors: accumulatedErrors,
      });

      if (onSuccess && accumulatedImported > 0) {
        onSuccess();
      }
    } catch (err: any) {
      setParseError(
        err.response?.data?.error ||
          err.message ||
          'Failed to upload records to server. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 dark:bg-black/75 backdrop-blur-xs p-4 animate-in fade-in duration-150 sa-modal">
      <div className="bg-white dark:bg-obsidian-900 rounded-2xl shadow-2xl border border-violet-100 dark:border-obsidian-700 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden text-slate-800 dark:text-zinc-100 animate-in zoom-in-95 duration-150">
        {/* ── Modal Header ────────────────────────────────────────────────── */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-400/20 text-[#C9A84C] flex items-center justify-center">
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
              <p className="text-[11px] text-violet-200/80">
                Bulk add or update {entityName.toLowerCase()}s using a CSV spreadsheet with smart column mapping
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className={`w-7 h-7 rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors ${
              isSubmitting ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <X size={16} />
          </button>
        </div>

        {/* ── Modal Body (Scrollable) ─────────────────────────────────────── */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5 bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-100">
          {/* Top Info Banner & Sample Download */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-violet-50/70 dark:bg-obsidian-850 border border-violet-100 dark:border-obsidian-700 rounded-xl p-3.5">
            <div className="text-xs text-slate-600 dark:text-zinc-300 space-y-0.5">
              <div className="font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                <Info size={14} className="text-violet-600 dark:text-violet-400" />
                <span>Standard CSV Template & Column Aliases:</span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Required columns:{' '}
                <span className="font-mono font-medium text-violet-700 dark:text-violet-300">
                  {requiredFields.join(', ')}
                </span>
                <span className="text-slate-400 dark:text-zinc-500 ml-1.5">
                  (Smart mapping supports ERP Code, Full Name, Trade Group, etc.)
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadSample}
              className="inline-flex items-center gap-1.5 bg-white dark:bg-obsidian-800 border border-violet-200 dark:border-obsidian-700 hover:border-violet-300 dark:hover:border-obsidian-600 hover:bg-violet-50 dark:hover:bg-obsidian-700 text-violet-700 dark:text-zinc-100 text-xs font-semibold px-3 py-1.5 rounded-lg shadow-2xs transition-colors cursor-pointer shrink-0"
            >
              <Download size={13} className="text-[#C9A84C]" />
              <span>Download Sample (.csv)</span>
            </button>
          </div>

          {/* ── Parse / Upload Error Banner ─────────────────────────────────── */}
          {parseError && (
            <div className="flex items-start gap-2.5 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 rounded-xl p-3.5 text-xs">
              <XCircle size={16} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <div>
                <div className="font-semibold">Import Issue</div>
                <div>{parseError}</div>
              </div>
            </div>
          )}

          {/* ── Step 1: Upload Dropzone (When not submitted yet) ─────────────── */}
          {!importResult && (
            <>
              {parsedRows.length === 0 ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all ${
                    isDragging
                      ? 'border-violet-600 bg-violet-50/80 dark:bg-violet-500/10'
                      : 'border-slate-300 dark:border-obsidian-700 hover:border-violet-400 dark:hover:border-violet-500/60 bg-slate-50/50 dark:bg-obsidian-850 hover:bg-violet-50/30 dark:hover:bg-obsidian-800'
                  }`}
                >
                  <input
                    id={fileInputId}
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv,.txt,text/plain,.tsv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <div className="w-12 h-12 mx-auto rounded-full bg-violet-100/70 dark:bg-violet-500/15 text-violet-700 dark:text-violet-400 flex items-center justify-center mb-3">
                    <UploadCloud size={24} />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                    Click to browse or drag & drop your data file here
                  </h3>
                  <p className="text-xs text-slate-400 dark:text-zinc-400 mt-1">
                    Supports .csv, .txt, or .tsv files (Auto-detects Comma <span className="font-mono text-violet-600 dark:text-violet-400 font-bold">,</span> or Pipe <span className="font-mono text-violet-600 dark:text-violet-400 font-bold">|</span> or Semicolon <span className="font-mono text-violet-600 dark:text-violet-400 font-bold">;</span>)
                  </p>
                </div>
              ) : (
                /* ── Step 2: Preview Parsed Rows with Pre-Validation ────────── */
                <div className="space-y-3">
                  {/* ── Real-Time Batch Upload Progress Bar ─────────────────── */}
                  {isSubmitting && uploadProgress && (
                    <div className="bg-gradient-to-r from-[#1A0A2E] via-[#2A114B] to-[#1A0A2E] text-white rounded-2xl p-4 shadow-xl border border-violet-700/50 space-y-3 animate-in fade-in zoom-in-95 duration-150">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <Loader2 size={16} className="animate-spin text-[#C9A84C]" />
                          <span className="font-semibold text-white tracking-wide">
                            Uploading & Validating {entityName} Records…
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] bg-white/10 border border-white/15 px-2 py-0.5 rounded font-mono text-[#C9A84C]">
                            Batch {uploadProgress.currentBatch} of {uploadProgress.totalBatches}
                          </span>
                          <span className="text-sm font-bold font-mono text-[#C9A84C] min-w-[42px] text-right">
                            {Math.round(displayPercentage)}%
                          </span>
                        </div>
                      </div>

                      {/* Progress Bar Track with Smooth Fluid Shimmer */}
                      <style>{`
                        @keyframes fluidShimmer {
                          0% { transform: translateX(-100%); }
                          100% { transform: translateX(200%); }
                        }
                      `}</style>
                      <div className="w-full bg-black/40 h-3.5 rounded-full overflow-hidden p-0.5 border border-white/10 shadow-inner">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-violet-600 via-amber-400 to-[#C9A84C] transition-[width] duration-75 ease-linear shadow-sm relative overflow-hidden"
                          style={{ width: `${Math.max(displayPercentage, 3)}%` }}
                        >
                          <div
                            className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                            style={{ animation: 'fluidShimmer 1.8s infinite linear' }}
                          />
                        </div>
                      </div>

                      {/* Status Text & Record Count */}
                      <div className="flex items-center justify-between text-[11px] text-violet-200/80">
                        <span className="truncate max-w-md font-medium text-violet-200">
                          {uploadProgress.statusText}
                        </span>
                        <span className="font-mono text-[#C9A84C] shrink-0 font-bold">
                          {uploadProgress.processed} / {uploadProgress.total} records
                        </span>
                      </div>
                    </div>
                  )}

                  <div className={`flex flex-wrap items-center justify-between gap-2 ${isSubmitting ? 'opacity-50 pointer-events-none' : ''}`}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2.5 py-1 rounded-full">
                        <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
                        {parsedRows.length} total rows detected
                      </span>

                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-2.5 py-1 rounded-full font-mono">
                        Format: {detectedDelimiter === '|' ? 'Pipe (|)' : detectedDelimiter === ';' ? 'Semicolon (;)' : detectedDelimiter === '\t' ? 'Tab (\\t)' : 'Comma (,)'}
                      </span>

                      {validationSummary.missingCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2.5 py-1 rounded-full">
                          <AlertTriangle size={12} className="text-amber-600 dark:text-amber-400" />
                          {validationSummary.missingCount} row{validationSummary.missingCount !== 1 ? 's' : ''} missing required fields
                        </span>
                      )}

                      {validationSummary.duplicateNicCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-2.5 py-1 rounded-full">
                          <XCircle size={12} className="text-red-600 dark:text-red-400" />
                          {validationSummary.duplicateNicCount} duplicate NIC{validationSummary.duplicateNicCount !== 1 ? 's' : ''} in CSV
                        </span>
                      )}

                      {selectedFile && (
                        <span className="text-xs text-slate-400 dark:text-zinc-400 truncate max-w-xs font-mono">
                          {selectedFile.name}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-zinc-400 hover:text-slate-800 transition-colors cursor-pointer"
                    >
                      <RefreshCw size={12} /> Choose another file
                    </button>
                  </div>

                  {/* Preview Table (First 10 rows) */}
                  <div className={`border border-slate-200 dark:border-obsidian-700 rounded-xl overflow-hidden bg-white dark:bg-obsidian-900 shadow-2xs ${isSubmitting ? 'opacity-50 pointer-events-none' : ''}`}>
                    <div className="overflow-x-auto max-h-60">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-obsidian-850 border-b border-slate-200 dark:border-obsidian-700 sticky top-0 z-10 text-slate-600 dark:text-zinc-300">
                          <tr>
                            <th className="px-3 py-2 font-semibold w-12 text-center">#</th>
                            {parsedHeaders.map((header) => (
                              <th key={header} className="px-3 py-2 font-semibold">
                                {columnLabels[header] || header}
                                {requiredFields.includes(header) && (
                                  <span className="text-red-500 ml-0.5">*</span>
                                )}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700">
                          {parsedRows.slice(0, 10).map((row, idx) => {
                            const isMissingReq = requiredFields.some((f) => !row[f]?.trim());
                            return (
                              <tr
                                key={idx}
                                className={
                                  isMissingReq ? 'bg-amber-50/50 dark:bg-amber-500/10' : 'hover:bg-slate-50/50 dark:hover:bg-obsidian-800/60'
                                }
                              >
                                <td className="px-3 py-2 text-center text-slate-400 dark:text-zinc-500 font-mono text-[11px]">
                                  {idx + 1}
                                </td>
                                {parsedHeaders.map((header) => (
                                  <td
                                    key={header}
                                    className={`px-3 py-2 font-mono text-[11px] truncate max-w-[160px] ${
                                      !row[header]?.trim() && requiredFields.includes(header)
                                        ? 'text-red-500 dark:text-red-400 italic'
                                        : 'text-slate-700 dark:text-zinc-200'
                                    }`}
                                  >
                                    {row[header]?.trim() || (
                                      <span className="text-slate-300 dark:text-zinc-600 italic">empty</span>
                                    )}
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {parsedRows.length > 10 && (
                      <div className="px-3 py-1.5 bg-slate-50/80 dark:bg-obsidian-850 border-t border-slate-100 dark:border-obsidian-700 text-[11px] text-slate-400 dark:text-zinc-500 text-center">
                        Showing first 10 of {parsedRows.length} records…
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── Step 3: Execution Results View (Detailed Error Ledger & Scorecard) ── */}
          {importResult && (
            <div className="space-y-4 animate-in fade-in duration-150">
              {/* Summary Scorecard */}
              <div
                className={`p-4 rounded-xl border flex items-start gap-3 ${
                  importResult.failedCount === 0
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
                    : 'bg-red-50 dark:bg-red-500/10 border-red-300 dark:border-red-500/30 text-red-950 dark:text-red-200'
                }`}
              >
                {importResult.failedCount === 0 ? (
                  <CheckCircle2 size={24} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle size={24} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                )}

                <div className="flex-1">
                  <h4 className="text-sm text-black dark:text-zinc-50 font-bold">
                    {importResult.failedCount === 0
                      ? 'Import Completed Successfully!'
                      : `⚠️ Import Incomplete: ${importResult.failedCount} Records Were REJECTED and NOT Saved!`}
                  </h4>
                  <div className="text-xs mt-1 flex items-center gap-3 font-semibold flex-wrap">
                    <span className="text-emerald-700 dark:text-emerald-400">
                      ✓ {importResult.importedCount} Valid Records Saved
                      {importResult.insertedCount !== undefined &&
                        importResult.updatedCount !== undefined && (
                          <span className="font-normal text-[11px] ml-1">
                            ({importResult.insertedCount} new, {importResult.updatedCount} updated)
                          </span>
                        )}
                    </span>
                    {importResult.failedCount > 0 && (
                      <span className="text-red-700 dark:text-red-300 font-bold bg-red-100/80 dark:bg-red-500/20 border border-red-300 dark:border-red-500/40 px-2 py-0.5 rounded">
                        ✕ {importResult.failedCount} Invalid Records REJECTED (Missing BP / Trade)
                      </span>
                    )}
                    <span className="text-slate-500 dark:text-zinc-400 font-normal">
                      Total: {importResult.total}
                    </span>
                  </div>
                </div>
              </div>

              {/* High-visibility Warning Alert when any row failed */}
             {/* {importResult.failedCount > 0 && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 flex items-start gap-2.5 text-xs">
                  <XCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <span className="font-bold">Attention: {importResult.failedCount} records were skipped!</span>
                    <p className="text-[11px] text-red-700 mt-0.5">
                      Check the diagnosis table below for exact row numbers and reasons, or click &quot;Download Failed Rows Only (.csv)&quot; to view and correct them in Excel.
                    </p>
                  </div>
                </div>
              )}*/}

              {/* Detailed Error Breakdown (If any rows failed) */}
              {importResult.errors.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                      <AlertTriangle size={13} className="text-amber-600 dark:text-amber-400" />
                      <span>Failed Records Diagnosis ({importResult.errors.length} rows):</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadFailedRows}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 hover:bg-red-100 dark:hover:bg-red-500/20 border border-red-200 dark:border-red-500/30 px-3 py-1.5 rounded-lg shadow-2xs transition-colors cursor-pointer"
                    >
                      <Download size={13} />
                      <span>Download Failed Rows Only (.csv)</span>
                    </button>
                  </div>

                  <div className="border border-red-200/80 dark:border-red-500/30 rounded-xl overflow-hidden bg-white dark:bg-obsidian-900 max-h-72 overflow-y-auto shadow-2xs">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-red-50/80 dark:bg-obsidian-850 border-b border-red-100 dark:border-obsidian-700 text-slate-700 dark:text-zinc-200 sticky top-0 z-10">
                        <tr>
                          <th className="px-3 py-2 w-20 text-center font-bold" title="Row number including the header row (matches Excel)">Excel Row</th>
                          <th className="px-3 py-2 font-bold w-40">Identifier / Name</th>
                          <th className="px-3 py-2 font-bold w-32">Problem Field</th>
                          <th className="px-3 py-2 font-bold">Failure Reason & Suggested Fix</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100/60 dark:divide-obsidian-700">
                        {importResult.errors.map((err, idx) => (
                          <tr key={idx} className="hover:bg-red-50/30 dark:hover:bg-red-500/5 transition-colors">
                            <td className="px-3 py-2.5 text-center font-mono text-xs font-semibold text-slate-600 dark:text-zinc-300">
                              <span
                                className="bg-slate-100 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 px-1.5 py-0.5 rounded"
                                title={`Data row #${err.row} (Excel row #${err.row + 1} including header)`}
                              >
                                {err.row + 1}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-zinc-100">
                              <div className="font-mono text-xs font-bold text-violet-700 dark:text-violet-400">
                                {err.code || '—'}
                              </div>
                              {err.name && (
                                <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate max-w-[150px]">
                                  {err.name}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-zinc-300">
                              {err.field ? (
                                <span className="bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 rounded font-semibold text-[10px]">
                                  {err.field}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-[11px]">
                              <div className="text-red-700 dark:text-red-400 font-semibold mb-0.5">
                                {err.reason}
                              </div>
                              {err.suggestion && (
                                <div className="text-slate-600 dark:text-zinc-300 flex items-start gap-1 text-[10px] mt-0.5 bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded px-2 py-1">
                                  <HelpCircle size={11} className="text-amber-500 shrink-0 mt-0.5" />
                                  <span>{err.suggestion}</span>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Modal Footer ────────────────────────────────────────────────── */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-obsidian-850 border-t border-slate-200 dark:border-obsidian-700 flex items-center justify-between gap-3 shrink-0">
          <div>
            {importResult && (
              <button
                type="button"
                onClick={handleReset}
                className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:text-violet-900 dark:hover:text-violet-300 underline transition-colors cursor-pointer"
              >
                Upload another file
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
                isSubmitting
                  ? 'text-slate-400 dark:text-zinc-500 cursor-not-allowed opacity-50'
                  : 'text-slate-600 dark:text-zinc-300 hover:text-slate-800 dark:hover:text-zinc-100 hover:bg-slate-200/60 dark:hover:bg-obsidian-800 cursor-pointer'
              }`}
            >
              {importResult ? 'Close' : 'Cancel'}
            </button>

            {!importResult && (
              <button
                id="sa-confirm-import-btn"
                type="button"
                disabled={parsedRows.length === 0 || isSubmitting}
                onClick={handleExecuteImport}
                className={`flex items-center gap-2 text-xs font-semibold px-5 py-2.5 rounded-lg text-white shadow-sm transition-all cursor-pointer ${
                  parsedRows.length === 0 || isSubmitting
                    ? 'bg-slate-400 cursor-not-allowed opacity-60'
                    : 'bg-gradient-to-r from-[#1A0A2E] to-[#2D1055] hover:opacity-90 active:scale-98'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin text-[#C9A84C]" />
                    <span>
                      {uploadProgress
                        ? `Importing… ${Math.round(displayPercentage)}% (${uploadProgress.processed}/${uploadProgress.total})`
                        : `Importing ${parsedRows.length} records…`}
                    </span>
                  </>
                ) : (
                  <>
                    <UploadCloud size={14} className="text-[#C9A84C]" />
                    <span>Import {parsedRows.length > 0 ? `${parsedRows.length} Records` : 'CSV'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
