import type { ManpowerSheetResponse, ManpowerSupervisorSheet } from '../services/reportService';
import { toast } from '../../../context/ToastContext';

const COLS_PER_SHEET = 10;
const MIN_BODY_ROWS = 14;

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtHours(val: number): string {
  if (!val || val <= 0) return '-';
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded).padStart(2, '0') : rounded.toFixed(2);
}

function fmtCellHours(val: number): string {
  if (!val || val <= 0) return '';
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded).padStart(2, '0') : rounded.toFixed(2);
}

function renderSingleSheetHtml(
  meta: ManpowerSheetResponse['meta'],
  supSheet: ManpowerSupervisorSheet,
  chunkCols: ManpowerSupervisorSheet['columns'],
  isLastPage: boolean
): string {
  const paddedCols: Array<ManpowerSupervisorSheet['columns'][number] | null> = [];
  for (let i = 0; i < COLS_PER_SHEET; i++) {
    paddedCols.push(chunkCols[i] || null);
  }

  const totalBodyRows = Math.max(MIN_BODY_ROWS, supSheet.rows.length);
  const bodyRowsHtml: string[] = [];

  for (let rIdx = 0; rIdx < totalBodyRows; rIdx++) {
    const row = supSheet.rows[rIdx];
    const cellsHtml = paddedCols
      .map((col) => {
        if (!row || !col) return '<td class="num-cell"></td>';
        const hrs = row.hoursByEmployee[col.employeeId] || 0;
        return `<td class="num-cell">${escapeHtml(fmtCellHours(hrs))}</td>`;
      })
      .join('');

    bodyRowsHtml.push(`
      <tr class="body-row">
        <td class="code-cell">${row ? escapeHtml(row.code) : ''}</td>
        <td class="desc-cell">${row ? escapeHtml(row.description) : ''}</td>
        <td class="label-spacer"></td>
        ${cellsHtml}
        <td class="unit-cell">${row && row.unit ? escapeHtml(row.unit) : ''}</td>
        <td class="workdone-cell"></td>
      </tr>
    `);
  }

  const totalCellsHtml = paddedCols
    .map((col) => {
      if (!col) return '<td class="num-cell"></td>';
      const sum = supSheet.rows.reduce((acc, r) => acc + (r.hoursByEmployee[col.employeeId] || 0), 0);
      return `<td class="num-cell">${escapeHtml(fmtHours(sum))}</td>`;
    })
    .join('');

  const projectDisplay = `${meta.projectName}${meta.projectCode ? ` (${meta.projectCode})` : ''}`;
  const isOperatorSheet = meta.workerType === 'operator';
  const isLaborSheet = meta.workerType === 'labor';
  const sheetTitle = isOperatorSheet
    ? 'DAILY RECORD OF MANPOWER DISTRIBUTION — OPERATORS'
    : isLaborSheet
      ? 'DAILY RECORD OF MANPOWER DISTRIBUTION — EMPLOYEES / LABORS'
      : 'DAILY RECORD OF MANPOWER DISTRIBUTION';
  const codeColTitle = isOperatorSheet ? 'Equipment / Code' : 'Activity Code';
  const descColTitle = isOperatorSheet ? 'Equipment Name / Description' : 'Description';

  return `
    <div class="sheet-page ${isLastPage ? '' : 'page-break'}">
      <table class="header-grid">
        <tr>
          <td class="company-cell" rowspan="4">
            <div class="company-name">${escapeHtml(meta.companyName || 'Māga Engineering (Pvt) Ltd')}</div>
            <div class="company-line">${escapeHtml(meta.address)}</div>
            <div class="company-line">Tel : ${escapeHtml(meta.tel)} &nbsp; Fax : ${escapeHtml(meta.fax)} &nbsp; Email : ${escapeHtml(meta.email)}</div>
            <div class="project-line"><strong>Project / Activity Centre:</strong> ${escapeHtml(projectDisplay)}</div>
          </td>
          <td class="title-banner" colspan="6">${sheetTitle}</td>
        </tr>
        <tr>
          <td class="meta-label">Prepared by</td>
          <td class="meta-val">${escapeHtml(supSheet.supervisorName)}</td>
          <td class="meta-label">Checked by</td>
          <td class="meta-val"></td>
          <td class="meta-label">Date</td>
          <td class="meta-val center">${escapeHtml(meta.displayDate)}</td>
        </tr>
        <tr>
          <td class="meta-label">Designation</td>
          <td class="meta-val"></td>
          <td class="meta-label">Designation</td>
          <td class="meta-val"></td>
          <td class="meta-label">Sheet No</td>
          <td class="meta-val"></td>
        </tr>
        <tr>
          <td class="meta-label">Signature</td>
          <td class="meta-val"></td>
          <td class="meta-label">Signature</td>
          <td class="meta-val"></td>
          <td class="meta-label">Month</td>
          <td class="meta-val center">${escapeHtml(meta.monthName)}</td>
        </tr>
      </table>

      <table class="matrix-table">
        <thead>
          <tr>
            <th class="col-code" rowspan="5">${codeColTitle}</th>
            <th class="col-desc" rowspan="5">${descColTitle}</th>
            <th class="col-meta-lbl">Emp. No</th>
            ${paddedCols.map((c) => `<th class="col-emp emp-no">${c ? escapeHtml(c.employeeCode) : ''}</th>`).join('')}
            <th class="col-unit" rowspan="5"><div class="vertical-text">Unit of Measure</div></th>
            <th class="col-workdone" rowspan="5">Work Done</th>
          </tr>
          <tr>
            <th class="col-meta-lbl">In:</th>
            ${paddedCols.map((c) => `<td class="col-emp">${c ? escapeHtml(c.inTime) : ''}</td>`).join('')}
          </tr>
          <tr>
            <th class="col-meta-lbl">Out:</th>
            ${paddedCols.map((c) => `<td class="col-emp">${c ? escapeHtml(c.outTime) : ''}</td>`).join('')}
          </tr>
          <tr>
            <th class="col-meta-lbl">Normal Hrs</th>
            ${paddedCols.map((c) => `<td class="col-emp">${c ? escapeHtml(fmtHours(c.normalHours)) : ''}</td>`).join('')}
          </tr>
          <tr>
            <th class="col-meta-lbl">OT</th>
            ${paddedCols.map((c) => `<td class="col-emp">${c ? escapeHtml(fmtHours(c.otHours)) : ''}</td>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${bodyRowsHtml.join('')}
        </tbody>
        <tfoot>
          <tr class="total-row">
            <td colspan="3" class="total-label">Total Hrs</td>
            ${totalCellsHtml}
            <td></td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

export function printManpowerSheets(data: ManpowerSheetResponse): void {
  if (!data.sheets || data.sheets.length === 0) {
    toast.warning('No manpower records available to print.', { title: 'Nothing to Print' });
    return;
  }

  const win = window.open('', '_blank', 'width=1200,height=820');
  if (!win) {
    toast.warning('Please allow pop-ups in your browser to print or save as PDF.', {
      title: 'Pop-up Blocked',
    });
    return;
  }

  const pages: Array<{ supSheet: ManpowerSupervisorSheet; chunk: ManpowerSupervisorSheet['columns'] }> = [];
  for (const supSheet of data.sheets) {
    const totalChunks = Math.max(1, Math.ceil(supSheet.columns.length / COLS_PER_SHEET));
    for (let i = 0; i < totalChunks; i++) {
      pages.push({
        supSheet,
        chunk: supSheet.columns.slice(i * COLS_PER_SHEET, (i + 1) * COLS_PER_SHEET),
      });
    }
  }

  const sheetsHtml = pages
    .map((p, idx) => renderSingleSheetHtml(data.meta, p.supSheet, p.chunk, idx === pages.length - 1))
    .join('');

  const docLabel =
    data.meta.workerType === 'operator'
      ? 'Operator Manpower Sheet'
      : data.meta.workerType === 'labor'
        ? 'Employee Manpower Sheet'
        : 'Daily Manpower Distribution Sheet';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${docLabel} — ${escapeHtml(data.meta.displayDate)}</title>
  <style>
    @page { size: A4 landscape; margin: 7mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      color: #0f172a;
      background: #f1f5f9;
      margin: 0;
      padding: 12px;
      font-size: 10px;
    }
    .toolbar {
      max-width: 1100px;
      margin: 0 auto 10px auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .toolbar-info { font-size: 12px; color: #334155; font-weight: 600; }
    .toolbar-actions { display: flex; gap: 8px; }
    .btn {
      padding: 7px 14px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #1e293b;
    }
    .btn-primary { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
    .sheet-page {
      max-width: 1100px;
      margin: 0 auto 18px auto;
      background: #fff;
      padding: 10px;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12);
    }
    .page-break { page-break-after: always; }

    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .header-grid td {
      border: 1.5px solid #0f172a;
      padding: 2.5px 5px;
      vertical-align: middle;
      font-size: 9.5px;
    }
    .company-cell { width: 35%; vertical-align: top !important; padding: 4px 6px !important; }
    .company-name { font-size: 12px; font-weight: 800; margin-bottom: 2px; }
    .company-line { font-size: 8.5px; color: #1e293b; line-height: 1.3; }
    .project-line { font-size: 9.5px; margin-top: 4px; }
    .title-banner {
      background: #cbd5e1;
      text-align: center;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.4px;
      padding: 4px 6px !important;
    }
    .meta-label { width: 10%; font-weight: 700; font-style: italic; background: #f8fafc; }
    .meta-val { width: 11.6%; font-weight: 600; }
    .center { text-align: center; }

    .matrix-table { margin-top: -1.5px; }
    .matrix-table th,
    .matrix-table td {
      border-left: 1.5px solid #0f172a;
      border-right: 1.5px solid #0f172a;
      padding: 2px 3px;
      text-align: center;
      vertical-align: middle;
    }
    .matrix-table thead th,
    .matrix-table thead td {
      border-top: 1.5px solid #0f172a;
      border-bottom: 1.5px solid #0f172a;
      font-size: 9.5px;
      height: 20px;
    }
    .col-code { width: 11%; font-weight: 700; }
    .col-desc { width: 24%; font-weight: 700; }
    .col-meta-lbl { width: 9%; font-weight: 700; font-style: italic; background: #f8fafc; }
    .col-emp { width: 4.1%; font-weight: 600; font-variant-numeric: tabular-nums; }
    .emp-no { font-weight: 800 !important; background: #f8fafc; }
    .col-unit { width: 4%; font-weight: 700; }
    .col-workdone { width: 11%; font-weight: 700; }

    .vertical-text {
      writing-mode: vertical-rl;
      transform: rotate(180deg);
      white-space: nowrap;
      margin: 0 auto;
      font-size: 8.5px;
    }

    .body-row td {
      height: 21px;
      border-bottom: 1px dotted #475569;
      font-size: 9.5px;
    }
    .body-row:last-child td {
      border-bottom: 1.5px solid #0f172a;
    }
    .code-cell { text-align: left !important; font-family: monospace; font-size: 9px; padding-left: 4px !important; }
    .desc-cell { text-align: left !important; padding-left: 5px !important; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .num-cell { font-weight: 600; font-variant-numeric: tabular-nums; }
    .unit-cell { font-size: 8.5px; }

    .total-row td {
      border-top: 1.5px solid #0f172a;
      border-bottom: 1.5px solid #0f172a;
      height: 23px;
      font-weight: 800;
      font-size: 10px;
      background: #f8fafc;
    }
    .total-label { text-align: center !important; }

    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet-page {
        max-width: none;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-info">
      Daily Manpower Distribution Sheet — ${escapeHtml(data.meta.displayDate)} (${pages.length} ${pages.length === 1 ? 'sheet' : 'sheets'})
    </div>
    <div class="toolbar-actions">
      <button class="btn" onclick="window.close()">Close</button>
      <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
    </div>
  </div>
  ${sheetsHtml}
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
