import ExcelJS from 'exceljs';

export interface DirectRegistrationExportRow {
  projectCode: string;
  projectName: string;
  employeeCode: string;
  fullName: string;
  callingName: string;
  nicNo: string;
  epfNo: string | null;
  tradeGroupCode: string;
  tradeGroupName: string;
  employeeType: string;
  skillLevel: string;
  businessPartnerCode?: string | null;
  businessPartnerName?: string | null;
  dailyRate: number;
  isOperator: boolean;
  registeredAt: Date | string;
  documentUrl?: string | null;
}

export async function buildDirectRegistrationExcelBuffer(params: {
  category: 'INTERNAL' | 'EXTERNAL';
  projectCode: string;
  projectName: string;
  rows: DirectRegistrationExportRow[];
  generatedAt?: Date;
}): Promise<Buffer> {
  const { category, projectCode, projectName, rows, generatedAt = new Date() } = params;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MAGA Engineering Site Portal';
  workbook.created = generatedAt;

  const isExternal = category === 'EXTERNAL';
  const sheetTitle = isExternal ? 'External Labors' : 'Internal Labors';
  const sheet = workbook.addWorksheet(sheetTitle, {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const columns: Array<{ header: string; key: string; width: number }> = [
    { header: 'Project Code', key: 'projectCode', width: 14 },
    { header: 'Project Name', key: 'projectName', width: 26 },
    { header: 'Employee Code', key: 'employeeCode', width: 18 },
    { header: 'Full Name', key: 'fullName', width: 28 },
    { header: 'Calling Name', key: 'callingName', width: 18 },
    { header: 'NIC / Passport', key: 'nicNo', width: 18 },
    { header: 'EPF No', key: 'epfNo', width: 14 },
    { header: 'Trade Group Code', key: 'tradeGroupCode', width: 16 },
    { header: 'Trade Group', key: 'tradeGroupName', width: 22 },
    { header: 'Employee Type', key: 'employeeType', width: 15 },
    { header: 'Skill Level', key: 'skillLevel', width: 13 },
    ...(isExternal
      ? [
          { header: 'Business Partner Code', key: 'businessPartnerCode', width: 20 },
          { header: 'Business Partner Name', key: 'businessPartnerName', width: 26 },
        ]
      : []),
    { header: 'Daily Rate (LKR)', key: 'dailyRate', width: 16 },
    { header: 'Operator', key: 'isOperator', width: 11 },
    { header: 'Registered Date', key: 'registeredDate', width: 16 },
    { header: 'Document Link', key: 'documentUrl', width: 34 },
  ];

  const totalCols = columns.length;
  const lastColLetter = sheet.getColumn(totalCols).letter;

  // Row 1: Title Banner
  sheet.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = `MAGA ENGINEERING (PVT) LTD — Direct Site Registered ${
    isExternal ? 'External' : 'Internal'
  } Labors`;
  titleCell.font = { name: 'Segoe UI', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF002B49' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(1).height = 28;

  // Row 2: Subtitle / Metadata
  sheet.mergeCells(`A2:${lastColLetter}2`);
  const metaCell = sheet.getCell('A2');
  const dateLabel = generatedAt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  metaCell.value = `Project: ${projectCode} - ${projectName}   |   Total Records: ${rows.length}   |   Generated: ${dateLabel}`;
  metaCell.font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF334155' } };
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 20;

  // Row 3: Blank spacer
  sheet.getRow(3).height = 8;

  // Set column keys & widths (do NOT overwrite rows 1-3 with auto headers)
  columns.forEach((col, index) => {
    const excelCol = sheet.getColumn(index + 1);
    excelCol.key = col.key;
    excelCol.width = col.width;
  });

  // Row 4: Table Header
  const headerRow = sheet.getRow(4);
  columns.forEach((col, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = col.header;
    cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FFE5A93C' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } },
    };
  });
  headerRow.height = 24;

  // Data rows starting at Row 5
  const rateColIndex = columns.findIndex((c) => c.key === 'dailyRate') + 1;
  const docColIndex = columns.findIndex((c) => c.key === 'documentUrl') + 1;

  rows.forEach((item, idx) => {
    const regDate = item.registeredAt
      ? new Date(item.registeredAt).toISOString().split('T')[0]
      : '';

    const rowValues: Record<string, any> = {
      projectCode: item.projectCode,
      projectName: item.projectName,
      employeeCode: item.employeeCode,
      fullName: item.fullName,
      callingName: item.callingName,
      nicNo: item.nicNo,
      epfNo: item.epfNo || '',
      tradeGroupCode: item.tradeGroupCode || '',
      tradeGroupName: item.tradeGroupName || '',
      employeeType: item.employeeType,
      skillLevel: item.skillLevel,
      ...(isExternal
        ? {
            businessPartnerCode: item.businessPartnerCode || '',
            businessPartnerName: item.businessPartnerName || '',
          }
        : {}),
      dailyRate: Number.isFinite(item.dailyRate) ? item.dailyRate : 0,
      isOperator: item.isOperator ? 'Yes' : 'No',
      registeredDate: regDate,
      documentUrl: item.documentUrl || '',
    };

    const excelRow = sheet.addRow(rowValues);
    excelRow.height = 20;
    const isZebra = idx % 2 === 1;

    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF0F172A' } };
      if (isZebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === rateColIndex ? 'right' : 'left',
      };
    });

    if (rateColIndex > 0) {
      excelRow.getCell(rateColIndex).numFmt = '#,##0.00';
    }

    if (docColIndex > 0 && item.documentUrl) {
      const docCell = excelRow.getCell(docColIndex);
      if (/^https?:\/\//i.test(item.documentUrl)) {
        docCell.value = { text: 'View Dossier PDF', hyperlink: item.documentUrl };
        docCell.font = {
          name: 'Segoe UI',
          size: 10,
          color: { argb: 'FF1D4ED8' },
          underline: true,
        };
      }
    }
  });

  // Enable AutoFilter on header row
  sheet.autoFilter = {
    from: `A4`,
    to: `${lastColLetter}4`,
  };

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

// ── Business Partner Direct Registration Excel Builder ──────────────────────

export interface DirectRegistrationBpExportRow {
  projectCode: string;
  projectName: string;
  code: string;
  name: string;
  type?: string | null;
  brNumber?: string | null;
  nicNo?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  registeredAt: Date | string;
  siteWorkerCount: number;
  documentUrl?: string | null;
}

export async function buildDirectRegistrationBpExcelBuffer(params: {
  projectCode: string;
  projectName: string;
  rows: DirectRegistrationBpExportRow[];
  generatedAt?: Date;
}): Promise<Buffer> {
  const { projectCode, projectName, rows, generatedAt = new Date() } = params;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MAGA Engineering Site Portal';
  workbook.created = generatedAt;

  const sheet = workbook.addWorksheet('New Business Partners', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const columns: Array<{ header: string; key: string; width: number }> = [
    { header: 'Project Code', key: 'projectCode', width: 14 },
    { header: 'Project Name', key: 'projectName', width: 24 },
    { header: 'BP Temp Code', key: 'code', width: 16 },
    { header: 'Company / Legal Name', key: 'name', width: 30 },
    { header: 'Partner Type', key: 'type', width: 18 },
    { header: 'BR Number', key: 'brNumber', width: 18 },
    { header: 'Owner NIC', key: 'nicNo', width: 18 },
    { header: 'Contact Person', key: 'contactPerson', width: 22 },
    { header: 'Phone', key: 'phone', width: 16 },
    { header: 'Email', key: 'email', width: 24 },
    { header: 'Address', key: 'address', width: 28 },
    { header: 'City', key: 'city', width: 16 },
    { header: 'Registered Date', key: 'registeredDate', width: 16 },
    { header: 'Linked Site Workers', key: 'siteWorkerCount', width: 18 },
    { header: 'Document Link', key: 'documentUrl', width: 30 },
  ];

  const totalCols = columns.length;
  const lastColLetter = sheet.getColumn(totalCols).letter;

  sheet.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = 'MAGA ENGINEERING (PVT) LTD — Direct Site Registered Business Partners';
  titleCell.font = { name: 'Segoe UI', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF002B49' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(1).height = 28;

  sheet.mergeCells(`A2:${lastColLetter}2`);
  const metaCell = sheet.getCell('A2');
  const dateLabel = generatedAt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  metaCell.value = `Project: ${projectCode} - ${projectName}   |   Total Partners: ${rows.length}   |   Generated: ${dateLabel}`;
  metaCell.font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF334155' } };
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 20;

  sheet.getRow(3).height = 8;

  columns.forEach((col, index) => {
    const excelCol = sheet.getColumn(index + 1);
    excelCol.key = col.key;
    excelCol.width = col.width;
  });

  const headerRow = sheet.getRow(4);
  columns.forEach((col, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = col.header;
    cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FFE5A93C' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } },
    };
  });
  headerRow.height = 24;

  const workersColIndex = columns.findIndex((c) => c.key === 'siteWorkerCount') + 1;
  const docColIndex = columns.findIndex((c) => c.key === 'documentUrl') + 1;

  rows.forEach((item, idx) => {
    const regDate = item.registeredAt
      ? new Date(item.registeredAt).toISOString().split('T')[0]
      : '';

    const excelRow = sheet.addRow({
      projectCode: item.projectCode,
      projectName: item.projectName,
      code: item.code,
      name: item.name,
      type: item.type || 'subcontractor',
      brNumber: item.brNumber || '',
      nicNo: item.nicNo || '',
      contactPerson: item.contactPerson || '',
      phone: item.phone || '',
      email: item.email || '',
      address: item.address || '',
      city: item.city || '',
      registeredDate: regDate,
      siteWorkerCount: Number.isFinite(item.siteWorkerCount) ? item.siteWorkerCount : 0,
      documentUrl: item.documentUrl || '',
    });
    excelRow.height = 20;
    const isZebra = idx % 2 === 1;

    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF0F172A' } };
      if (isZebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === workersColIndex ? 'center' : 'left',
      };
    });

    if (docColIndex > 0 && item.documentUrl) {
      const docCell = excelRow.getCell(docColIndex);
      if (/^https?:\/\//i.test(item.documentUrl)) {
        docCell.value = { text: 'View Dossier PDF', hyperlink: item.documentUrl };
        docCell.font = {
          name: 'Segoe UI',
          size: 10,
          color: { argb: 'FF1D4ED8' },
          underline: true,
        };
      }
    }
  });

  sheet.autoFilter = {
    from: 'A4',
    to: `${lastColLetter}4`,
  };

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

// ── HR Employee Transfer Notification Excel Builder ──────────────────────────

export interface HrTransferExportRow {
  employeeCode: string;
  fullName: string;
  nicNo: string;
  epfNo?: string | null;
  tradeGroupCode?: string | null;
  tradeGroupName?: string | null;
  isOperator: boolean;
  fromProjectCode: string;
  fromProjectName: string;
  toProjectCode: string;
  toProjectName: string;
  effectiveDate: Date | string;
  remarks?: string | null;
}

export async function buildHrTransferExcelBuffer(params: {
  projectCode: string;
  projectName: string;
  rows: HrTransferExportRow[];
  generatedAt?: Date;
}): Promise<Buffer> {
  const { projectCode, projectName, rows, generatedAt = new Date() } = params;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MAGA Engineering Site Portal';
  workbook.created = generatedAt;

  const sheet = workbook.addWorksheet('Employee Transfers (HR)', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const columns: Array<{ header: string; key: string; width: number }> = [
    { header: 'Employee Code', key: 'employeeCode', width: 16 },
    { header: 'Full Name', key: 'fullName', width: 28 },
    { header: 'NIC No', key: 'nicNo', width: 18 },
    { header: 'EPF No', key: 'epfNo', width: 14 },
    { header: 'Trade Code', key: 'tradeGroupCode', width: 14 },
    { header: 'Trade Group', key: 'tradeGroupName', width: 22 },
    { header: 'Operator', key: 'isOperator', width: 11 },
    { header: 'From Project Code', key: 'fromProjectCode', width: 18 },
    { header: 'From Project Name', key: 'fromProjectName', width: 26 },
    { header: 'To Project Code', key: 'toProjectCode', width: 18 },
    { header: 'To Project Name', key: 'toProjectName', width: 26 },
    { header: 'Effective Date', key: 'effectiveDate', width: 16 },
    { header: 'Remarks', key: 'remarks', width: 32 },
  ];

  const totalCols = columns.length;
  const lastColLetter = sheet.getColumn(totalCols).letter;

  sheet.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = sheet.getCell('A1');
  titleCell.value = 'MAGA ENGINEERING (PVT) LTD — Approved Internal Employee Transfers (HR Update Required)';
  titleCell.font = { name: 'Segoe UI', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF002B49' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(1).height = 28;

  sheet.mergeCells(`A2:${lastColLetter}2`);
  const metaCell = sheet.getCell('A2');
  const dateLabel = generatedAt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  metaCell.value = `Receiving Site: ${projectCode} - ${projectName}   |   Total Transferred Employees: ${rows.length}   |   Generated: ${dateLabel}`;
  metaCell.font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF334155' } };
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(2).height = 20;

  sheet.getRow(3).height = 8;

  columns.forEach((col, index) => {
    const excelCol = sheet.getColumn(index + 1);
    excelCol.key = col.key;
    excelCol.width = col.width;
  });

  const headerRow = sheet.getRow(4);
  columns.forEach((col, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = col.header;
    cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FFE5A93C' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } },
    };
  });
  headerRow.height = 24;

  const opColIndex = columns.findIndex((c) => c.key === 'isOperator') + 1;

  rows.forEach((item, idx) => {
    const effDate = item.effectiveDate
      ? new Date(item.effectiveDate).toISOString().split('T')[0]
      : '';

    const excelRow = sheet.addRow({
      employeeCode: item.employeeCode,
      fullName: item.fullName,
      nicNo: item.nicNo,
      epfNo: item.epfNo || '',
      tradeGroupCode: item.tradeGroupCode || '',
      tradeGroupName: item.tradeGroupName || '',
      isOperator: item.isOperator ? 'Yes' : 'No',
      fromProjectCode: item.fromProjectCode || '',
      fromProjectName: item.fromProjectName || '',
      toProjectCode: item.toProjectCode || '',
      toProjectName: item.toProjectName || '',
      effectiveDate: effDate,
      remarks: item.remarks || '',
    });
    excelRow.height = 20;
    const isZebra = idx % 2 === 1;

    excelRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF0F172A' } };
      if (isZebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === opColIndex ? 'center' : 'left',
      };
    });
  });

  sheet.autoFilter = {
    from: 'A4',
    to: `${lastColLetter}4`,
  };

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
