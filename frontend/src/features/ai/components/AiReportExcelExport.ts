import ExcelJS from 'exceljs';
import type { AiDashboardReport } from '../services/aiService';

function getUniqueSheetName(name: string, index: number, usedNames: Set<string>): string {
  const cleaned = name.replace(/[\\/*?:[\]]/g, '').trim();
  const base = (cleaned || `Table ${index + 1}`).slice(0, 31);
  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }
  let suffixNum = 2;
  while (true) {
    const suffix = ` (${suffixNum})`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
    suffixNum += 1;
  }
}

function parseExcelCellValue(raw: string): { value: string | number; numFmt?: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { value: '' };

  // Preserve codes with leading zeros (e.g. "00123") or date/time/range strings
  if (/^0\d+$/.test(trimmed) || /^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return { value: trimmed };
  }

  // Percentage e.g. "85.5%"
  const pctMatch = trimmed.match(/^(-?[\d,]+(?:\.\d+)?)\s*%$/);
  if (pctMatch) {
    const num = Number(pctMatch[1].replace(/,/g, ''));
    if (Number.isFinite(num)) {
      return { value: num / 100, numFmt: '0.00%' };
    }
  }

  // Currency prefix/suffix or known operational unit suffix (hrs, L, km, days)
  const unitMatch = trimmed.match(
    /^(?:(?:LKR|USD|Rs\.?)\s+)?(-?[\d,]+(?:\.\d+)?)(?:\s*(?:hrs?|hours?|LKR|USD|L|km|days?))?$/i
  );
  if (unitMatch) {
    const rawNumStr = unitMatch[1].replace(/,/g, '');
    // Avoid converting leading-zero identifiers like "0450"
    if (/^-?0\d+/.test(rawNumStr) && !rawNumStr.includes('.')) {
      return { value: trimmed };
    }
    const num = Number(rawNumStr);
    if (Number.isFinite(num)) {
      const hasDecimals = rawNumStr.includes('.');
      return {
        value: num,
        numFmt: hasDecimals ? '#,##0.00' : '#,##0',
      };
    }
  }

  return { value: trimmed };
}

export async function exportAiReportToExcel(
  report: AiDashboardReport,
  scopeLabel: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mäga AI Report Studio';
  workbook.created = new Date();

  const usedSheetNames = new Set<string>(['executive summary']);

  // Sheet 1: Executive Summary & KPIs
  const summarySheet = workbook.addWorksheet('Executive Summary');
  summarySheet.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 64 },
    { header: 'Notes', key: 'notes', width: 38 },
  ];

  summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summarySheet.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF091D36' },
  };

  summarySheet.addRow({ field: 'Report Title', value: report.title, notes: scopeLabel });
  summarySheet.addRow({ field: 'Subtitle', value: report.subtitle, notes: new Date().toLocaleString() });
  summarySheet.addRow({ field: 'Executive Interpretation', value: report.executiveSummary, notes: '' });
  summarySheet.addRow({ field: '', value: '', notes: '' });

  if (report.kpis.length > 0) {
    const kpiHeader = summarySheet.addRow({ field: 'KPI Metric', value: 'Value', notes: 'Context' });
    kpiHeader.font = { bold: true };
    for (const k of report.kpis) {
      const parsed = parseExcelCellValue(k.value);
      const addedRow = summarySheet.addRow({
        field: k.label,
        value: parsed.value,
        notes: k.subtitle || '',
      });
      if (parsed.numFmt) {
        addedRow.getCell(2).numFmt = parsed.numFmt;
      }
    }
    summarySheet.addRow({ field: '', value: '', notes: '' });
  }

  if (report.insights.length > 0) {
    const insHeader = summarySheet.addRow({ field: 'Key Insight Type', value: 'Observation', notes: '' });
    insHeader.font = { bold: true };
    for (const ins of report.insights) {
      summarySheet.addRow({ field: ins.type.toUpperCase(), value: ins.text, notes: '' });
    }
  }

  // Subsequent Sheets: One per report table (with real numeric cells for QS formulas)
  report.tables.forEach((tbl, idx) => {
    const sheet = workbook.addWorksheet(getUniqueSheetName(tbl.title, idx, usedSheetNames));
    sheet.columns = tbl.columns.map((col) => ({
      header: col,
      key: col,
      width: Math.max(16, Math.min(36, col.length + 6)),
    }));

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0D284A' },
    };

    for (const row of tbl.rows) {
      const parsedCells = tbl.columns.map((_, ci) => parseExcelCellValue(row[ci] ?? ''));
      const addedRow = sheet.addRow(parsedCells.map((p) => p.value));
      parsedCells.forEach((p, ci) => {
        if (p.numFmt) {
          addedRow.getCell(ci + 1).numFmt = p.numFmt;
        }
      });
    }
  });

  // Optional Chart Data sheet if charts exist
  if (report.charts.length > 0) {
    const chartSheet = workbook.addWorksheet(getUniqueSheetName('Chart Data', 99, usedSheetNames));
    chartSheet.columns = [
      { header: 'Chart', key: 'chart', width: 32 },
      { header: 'Label', key: 'label', width: 28 },
      { header: 'Series', key: 'series', width: 26 },
      { header: 'Value', key: 'value', width: 16 },
      { header: 'Unit', key: 'unit', width: 12 },
    ];
    const hdr = chartSheet.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0D284A' },
    };
    for (const ch of report.charts) {
      for (const pt of ch.points) {
        ch.series.forEach((s, si) => {
          const row = chartSheet.addRow({
            chart: ch.title,
            label: pt.label,
            series: s.name,
            value: pt.values[si] ?? 0,
            unit: s.unit || '',
          });
          row.getCell(4).numFmt = '#,##0.00';
        });
      }
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = report.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 40);
  a.href = url;
  a.download = `${slug || 'maga-ai-report'}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
