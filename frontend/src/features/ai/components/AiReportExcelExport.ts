import ExcelJS from 'exceljs';
import type { AiDashboardReport } from '../services/aiService';

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/*?:[\]]/g, '').trim();
  const base = cleaned ? cleaned.slice(0, 26) : `Table ${index + 1}`;
  return `${base}`.slice(0, 31);
}

export async function exportAiReportToExcel(
  report: AiDashboardReport,
  scopeLabel: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mäga AI Report Studio';
  workbook.created = new Date();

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
      summarySheet.addRow({ field: k.label, value: k.value, notes: k.subtitle || '' });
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

  // Subsequent Sheets: One per report table
  report.tables.forEach((tbl, idx) => {
    const sheet = workbook.addWorksheet(sanitizeSheetName(tbl.title, idx));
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
      sheet.addRow(row);
    }
  });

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
