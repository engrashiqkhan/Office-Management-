import ExcelJS from 'exceljs';
import { PDFDocument, rgb, StandardFonts, type PDFPage } from 'pdf-lib';
import { FILE_AUTHOR_METADATA } from './workspace.ts';
import { verifyDeskSiteListExcelWithAi } from './aiService.ts';
import {
  computeDeskFeasibility,
  DEFAULT_DESK_ASSUMPTIONS,
  fmtNum,
  normalizeDeskAssumptions,
  type DeskAssumptions,
  type DeskFeasibilityRowRaw,
} from '../src/lib/deskFeasibility.ts';

export interface ParsedDeskInputRow {
  division: string;
  district: string;
  site_name: string;
  building_name: string;
  roof_area_sqft: number;
  existing_solar: string;
  existing_solar_condition: string;
  avg_monthly_bill_bdt: number | null;
  remarks: string;
  warning?: string;
}

export interface DeskExcelAuditInfo {
  usedAi: boolean;
  status: 'verified' | 'warnings' | 'fallback';
  summary: string;
  warnings: string[];
}

export interface DeskExcelUploadResult {
  sheetName: string;
  totalParsed: number;
  skippedEmpty: number;
  rejectedCellsCount: number;
  detectedColumns: Array<{ field: string; headerLabel: string }>;
  warnings: string[];
  aiAudit: DeskExcelAuditInfo;
  rows: ParsedDeskInputRow[];
}

const normalizeDigits = (s: string): string =>
  s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

const cleanCell = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    const obj = val as any;
    if (obj instanceof Date && !Number.isNaN(obj.getTime())) {
      return obj.toISOString().slice(0, 10);
    }
    if ('result' in obj && obj.result !== undefined && obj.result !== null) return cleanCell(obj.result);
    if (Array.isArray(obj.richText)) return obj.richText.map((t: any) => String(t?.text || '')).join('').trim();
    if ('text' in obj) return String(obj.text || '').trim();
  }
  return String(val).replace(/\s+/g, ' ').trim();
};

const ELECTRICAL_OR_BAD_UNIT_RE =
  /(mccb|breaker|cable|busbar|tpn|spn|mdb|sdb|volt|kva|kwp|kw\b|amp|amps|earthing|phase|tariff|\b\d+(?:\.\d+)?\s*(?:a|v|kv|kva|kw|kwp|mw|rm|mm2?|sqmm|core|hz|pf)\b|\b\d+\s*[x×c]\s*\d+(?:\.\d+)?\s*(?:rm|mm|sqmm)?\b)/i;

const BD_MOBILE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;

function parseAreaSqftSafe(val: unknown): { value: number; rejectedReason?: string } {
  const raw = cleanCell(val);
  if (!raw) return { value: 0 };
  const ascii = normalizeDigits(raw).replace(/,/g, '').trim();
  if (!ascii || /^[-–—]+$/.test(ascii) || /^(n\/?a|none|nil)$/i.test(ascii)) {
    return { value: 0 };
  }
  if (BD_MOBILE_RE.test(ascii.replace(/[\s\-]/g, ''))) {
    return { value: 0, rejectedReason: `Blocked phone number "${raw}" from Roof Area` };
  }
  if (ELECTRICAL_OR_BAD_UNIT_RE.test(ascii)) {
    return { value: 0, rejectedReason: `Blocked electrical/MCCB value "${raw}" from Roof Area` };
  }
  const stripped = ascii
    .replace(/\b(sq\.?\s*ft|sqft|sft|ft2|ft²|feet|foot|ft)\b\.?/gi, '')
    .trim();
  if (!/^\d+(?:\.\d+)?$/.test(stripped)) {
    return { value: 0, rejectedReason: `Ignored non-numeric value "${raw}" in Roof Area` };
  }
  const n = Number(stripped);
  return Number.isFinite(n) && n > 0 ? { value: Math.round(n * 100) / 100 } : { value: 0 };
}

const toPositiveBill = (val: unknown): number => {
  const raw = cleanCell(val);
  if (!raw) return 0;
  const ascii = normalizeDigits(raw).replace(/,/g, '').trim();
  if (ELECTRICAL_OR_BAD_UNIT_RE.test(ascii) || BD_MOBILE_RE.test(ascii.replace(/[\s\-]/g, ''))) return 0;
  const stripped = ascii.replace(/\b(bdt|tk|taka)\b\.?/gi, '').replace(/৳/g, '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(stripped)) return 0;
  const n = Number(stripped);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const normHeader = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\(\)\[\]\.,:/\\\-_?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const NON_DESK_AREA_HEADER_RE =
  /\b(mccb|breaker|cable|amp|amps|volt|kv|kva|busbar|mdb|sdb|generator|transformer|tariff|earthing|phase|pf|power factor|ats|mobile|phone|kwh|per 1 kw|stated|diff)\b/;

export async function parseDeskExcelUpload(
  buffer: Buffer,
  originalname: string
): Promise<DeskExcelUploadResult> {
  const wb = new ExcelJS.Workbook();
  const isCsv = originalname.toLowerCase().endsWith('.csv');

  if (isCsv) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const ws = wb.addWorksheet('Sheet1');
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      // Basic RFC4180 CSV row parser
      const cells: string[] = [];
      let cur = '';
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQ = !inQ;
          }
        } else if (ch === ',' && !inQ) {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      ws.addRow(cells);
    }
  } else {
    await wb.xlsx.load(buffer as any);
  }

  if (wb.worksheets.length === 0) {
    throw new Error('The uploaded workbook has no sheets.');
  }

  // Pick the best sheet (prioritize Clean Input / Data / sheet with both Site/Building and Roof Area headers)
  let bestSheet: ExcelJS.Worksheet | null = null;
  let bestHeaderRow = 1;
  let bestColMap: Record<string, number> = {};
  let bestScore = -1;

  for (const ws of wb.worksheets) {
    const sName = ws.name.toLowerCase();
    const sheetPenalty =
      sName.includes('dashboard') || sName.includes('assumption') || sName.includes('summary') ? -5 : 0;

    const maxScan = Math.min(25, ws.rowCount);
    for (let r = 1; r <= maxScan; r++) {
      const row = ws.getRow(r);
      const map: Record<string, number> = {};
      let score = sheetPenalty;

      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const h = normHeader(cleanCell(cell.value));
        if (!h) return;

        if (!map.division && /\b(division|div)\b/.test(h)) {
          map.division = colNumber;
          score += 3;
        } else if (!map.district && /\b(district|dist)\b/.test(h)) {
          map.district = colNumber;
          score += 3;
        } else if (
          !map.site_name &&
          /(fire station|station office|site name|site|office|campus|location|project name|station)/.test(h) &&
          !/(existing|condition|district|division)/.test(h) &&
          !NON_DESK_AREA_HEADER_RE.test(h)
        ) {
          map.site_name = colNumber;
          score += 4;
        } else if (
          !map.building_name &&
          /(building|block|structure|shed|quarter)/.test(h) &&
          !/(total|existing|with|capex|opex|count|%|bill)/.test(h) &&
          !NON_DESK_AREA_HEADER_RE.test(h)
        ) {
          map.building_name = colNumber;
          score += 4;
        } else if (
          !map.roof_area_sqft &&
          /(roof area|total area|area sq|sqft|sq ft|usable area|free space)/.test(h) &&
          !NON_DESK_AREA_HEADER_RE.test(h) &&
          !/(usable)/.test(h)
        ) {
          map.roof_area_sqft = colNumber;
          score += 5;
        } else if (
          !map.existing_solar_condition &&
          /(solar condition|existing condition|panel condition|status of solar|condition)/.test(h)
        ) {
          map.existing_solar_condition = colNumber;
          score += 2;
        } else if (
          !map.existing_solar &&
          /(existing solar|has solar|solar exist|existing)/.test(h) &&
          !/(condition|count|buildings with|mccb|cable)/.test(h)
        ) {
          map.existing_solar = colNumber;
          score += 2;
        } else if (
          !map.avg_monthly_bill_bdt &&
          /(monthly bill|avg bill|electricity bill|actual bill)/.test(h) &&
          !/(value|coverage)/.test(h)
        ) {
          map.avg_monthly_bill_bdt = colNumber;
          score += 2;
        } else if (!map.remarks && /(remark|note|comment)/.test(h)) {
          map.remarks = colNumber;
          score += 1;
        }
      });

      if ((map.roof_area_sqft || map.site_name) && (map.site_name || map.building_name)) {
        if (sName.includes('clean input') || sName.includes('all building') || sName.includes('input') || sName.includes('data')) {
          score += 3;
        }
        if (score > bestScore) {
          bestScore = score;
          bestSheet = ws;
          bestHeaderRow = r;
          bestColMap = map;
        }
      }
    }
  }

  // Fallback to first sheet row 1 if headers are non-standard / Bengali so Gemini AI can inspect & map them
  if (!bestSheet) {
    bestSheet = wb.worksheets[0];
    bestHeaderRow = 1;
    bestColMap = {};
  }

  const hdrRow = bestSheet.getRow(bestHeaderRow);
  const maxColCount = Math.min(Math.max(hdrRow.cellCount || 0, bestSheet.columnCount || 0), 40);
  const rawHeaders: string[] = [];
  for (let c = 1; c <= maxColCount; c++) {
    rawHeaders.push(cleanCell(hdrRow.getCell(c).value));
  }

  // Collect sample rows for Gemini AI column audit
  const sampleData: string[][] = [];
  for (let r = bestHeaderRow + 1; r <= Math.min(bestSheet.rowCount, bestHeaderRow + 7); r++) {
    const row = bestSheet.getRow(r);
    const arr: string[] = [];
    for (let c = 1; c <= maxColCount; c++) arr.push(cleanCell(row.getCell(c).value));
    if (arr.some(Boolean)) sampleData.push(arr);
  }

  const aiAudit: DeskExcelAuditInfo = {
    usedAi: false,
    status: 'fallback',
    summary: 'Verified with deterministic electrical & unit guardrails.',
    warnings: [],
  };

  if (process.env.GEMINI_API_KEY?.trim() && maxColCount > 0) {
    try {
      const colsPayload = rawHeaders.map((hdr, idx) => ({
        index: idx,
        header: hdr || `(Column ${idx + 1})`,
        samples: sampleData.map((row) => row[idx] || '').filter(Boolean).slice(0, 5),
      }));
      const aiRes = await verifyDeskSiteListExcelWithAi({
        fileName: originalname,
        sheetName: bestSheet.name,
        columns: colsPayload,
      });
      aiAudit.usedAi = true;
      aiAudit.summary = aiRes.summary;
      aiAudit.warnings.push(...aiRes.warnings);

      const ci = aiRes.columnIndices;
      const colIsAreaPoisoned = (colIdx0: number) => {
        if (colIdx0 < 0) return false;
        const hdrNorm = normHeader(rawHeaders[colIdx0] || '');
        if (NON_DESK_AREA_HEADER_RE.test(hdrNorm)) return true;
        const vals = sampleData.map((row) => row[colIdx0] || '').filter(Boolean);
        if (vals.length === 0) return false;
        const bad = vals.filter((v) => ELECTRICAL_OR_BAD_UNIT_RE.test(normalizeDigits(v))).length;
        const explicitAreaHdr = /(roof area|total area|area sq|sqft|sq ft|free space)/.test(hdrNorm);
        return explicitAreaHdr ? bad === vals.length : bad > 0 && bad / vals.length >= 0.8;
      };

      const setFromAi = (field: string, zeroIdx: number) => {
        if (zeroIdx >= 0 && zeroIdx < maxColCount) {
          bestColMap[field] = zeroIdx + 1;
        }
      };

      if (ci.division >= 0 && !bestColMap.division) setFromAi('division', ci.division);
      if (ci.district >= 0 && !bestColMap.district) setFromAi('district', ci.district);
      if (ci.site_name >= 0 && !bestColMap.site_name) setFromAi('site_name', ci.site_name);
      if (ci.building_name >= 0 && !bestColMap.building_name) setFromAi('building_name', ci.building_name);
      if (ci.existing_solar >= 0 && !bestColMap.existing_solar) setFromAi('existing_solar', ci.existing_solar);
      if (ci.existing_solar_condition >= 0 && !bestColMap.existing_solar_condition) {
        setFromAi('existing_solar_condition', ci.existing_solar_condition);
      }
      if (ci.avg_monthly_bill_bdt >= 0 && !bestColMap.avg_monthly_bill_bdt) {
        setFromAi('avg_monthly_bill_bdt', ci.avg_monthly_bill_bdt);
      }
      if (ci.remarks >= 0 && !bestColMap.remarks) setFromAi('remarks', ci.remarks);

      // Guard roof_area_sqft carefully against MCCB/electrical leakage
      if (bestColMap.roof_area_sqft && colIsAreaPoisoned(bestColMap.roof_area_sqft - 1)) {
        aiAudit.warnings.push(`Blocked heuristic Roof Area column "${rawHeaders[bestColMap.roof_area_sqft - 1]}" because it holds electrical/MCCB data.`);
        delete bestColMap.roof_area_sqft;
      }
      if (ci.roof_area_sqft >= 0 && !colIsAreaPoisoned(ci.roof_area_sqft)) {
        setFromAi('roof_area_sqft', ci.roof_area_sqft);
      }
      aiAudit.status = aiAudit.warnings.length > 0 ? 'warnings' : 'verified';
    } catch (aiErr: any) {
      aiAudit.warnings.push(`AI column audit unavailable (${aiErr?.message || 'check API key'}) — strict rules applied.`);
    }
  }

  if (!bestColMap.roof_area_sqft || (!bestColMap.site_name && !bestColMap.building_name)) {
    throw new Error(
      'Could not detect valid "Site Name" and "Roof Area (sq ft)" columns (electrical/MCCB columns are automatically blocked). Download the Template (.xlsx) for reference.'
    );
  }

  const detectedColumns: Array<{ field: string; headerLabel: string }> = [];
  Object.entries(bestColMap).forEach(([field, colNum]) => {
    if (colNum > 0) {
      detectedColumns.push({ field, headerLabel: rawHeaders[colNum - 1] || `Col ${colNum}` });
    }
  });

  const rows: ParsedDeskInputRow[] = [];
  let skippedEmpty = 0;
  let rejectedCellsCount = 0;
  const warningsSet = new Set<string>(aiAudit.warnings);

  for (let r = bestHeaderRow + 1; r <= bestSheet.rowCount; r++) {
    const row = bestSheet.getRow(r);
    const division = bestColMap.division ? cleanCell(row.getCell(bestColMap.division).value) : '';
    const district = bestColMap.district ? cleanCell(row.getCell(bestColMap.district).value) : '';
    const siteName = bestColMap.site_name ? cleanCell(row.getCell(bestColMap.site_name).value) : '';
    const buildingName = bestColMap.building_name ? cleanCell(row.getCell(bestColMap.building_name).value) : '';
    const areaCheck = parseAreaSqftSafe(row.getCell(bestColMap.roof_area_sqft).value);
    const roofArea = areaCheck.value;
    const exRaw = bestColMap.existing_solar ? cleanCell(row.getCell(bestColMap.existing_solar).value) : '';
    const exCond = bestColMap.existing_solar_condition
      ? cleanCell(row.getCell(bestColMap.existing_solar_condition).value)
      : '';
    const billNum = bestColMap.avg_monthly_bill_bdt
      ? toPositiveBill(row.getCell(bestColMap.avg_monthly_bill_bdt).value)
      : 0;
    const remarks = bestColMap.remarks ? cleanCell(row.getCell(bestColMap.remarks).value) : '';

    // Skip empty rows, TOTAL summary rows, and footer legend/instruction paragraphs
    const joinedCheck = `${division} ${district} ${siteName} ${buildingName}`.trim().toLowerCase();
    if (!joinedCheck || /\btotal\b/.test(division.toLowerCase()) || /^total$/i.test(siteName) || /^total$/i.test(buildingName)) {
      skippedEmpty++;
      continue;
    }
    if (
      roofArea <= 0 &&
      !buildingName &&
      (siteName.length > 100 ||
        /^(?:note|notes|legend|remark|remarks|disclaimer|nb|n\.b\.|grand total)\s*[:\-]/i.test(siteName) ||
        /(?:each building has its own|checked building by building|verify on site)/i.test(siteName))
    ) {
      skippedEmpty++;
      warningsSet.add(`Skipped narrative note/legend row ${r} ("${siteName.slice(0, 60)}...")`);
      continue;
    }
    if (roofArea <= 0 && !siteName && !buildingName) {
      skippedEmpty++;
      continue;
    }

    if (areaCheck.rejectedReason) {
      rejectedCellsCount++;
      warningsSet.add(`Row ${r}: ${areaCheck.rejectedReason}`);
    }

    const exLower = exRaw.toLowerCase();
    const existing_solar =
      exLower === 'yes' || exLower === 'y' || exLower === 'true' || exLower === '1'
        ? 'Yes'
        : 'No';

    rows.push({
      division,
      district,
      site_name: siteName || buildingName || 'Unnamed Site',
      building_name: buildingName || '',
      roof_area_sqft: roofArea,
      existing_solar,
      existing_solar_condition: exCond,
      avg_monthly_bill_bdt: billNum > 0 ? billNum : null,
      remarks,
      ...(areaCheck.rejectedReason ? { warning: areaCheck.rejectedReason } : {}),
    });
  }

  if (rows.length === 0) {
    throw new Error('No data rows found below the detected header row.');
  }

  const allWarnings = Array.from(warningsSet);
  if (allWarnings.length > 0 && aiAudit.status === 'verified') {
    aiAudit.status = 'warnings';
  }
  aiAudit.warnings = allWarnings;

  return {
    sheetName: bestSheet.name,
    totalParsed: rows.length,
    skippedEmpty,
    rejectedCellsCount,
    detectedColumns,
    warnings: allWarnings,
    aiAudit,
    rows,
  };
}

// =========================================================================
// CLEAN UPLOAD TEMPLATE (.xlsx)
// =========================================================================
export async function generateDeskTemplateExcel(projectTitle: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = FILE_AUTHOR_METADATA;
  const ws = wb.addWorksheet('Site List Input');

  ws.columns = [
    { header: 'Division', key: 'division', width: 16 },
    { header: 'District', key: 'district', width: 16 },
    { header: 'Site Name / Fire Station / Office', key: 'site_name', width: 32 },
    { header: 'Building (Optional)', key: 'building_name', width: 24 },
    { header: 'Total Area (sq ft)', key: 'roof_area_sqft', width: 18 },
    { header: 'Existing Solar?', key: 'existing_solar', width: 15 },
    { header: 'Existing Solar Condition', key: 'existing_solar_condition', width: 24 },
    { header: 'Monthly Bill (BDT)', key: 'avg_monthly_bill_bdt', width: 18 },
    { header: 'Remarks', key: 'remarks', width: 28 },
  ];

  const hdr = ws.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
  hdr.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  hdr.height = 28;

  ws.addRow({
    division: 'Dhaka',
    district: 'Dhaka',
    site_name: 'Sample Fire Station',
    building_name: 'Main Building',
    roof_area_sqft: 3500,
    existing_solar: 'No',
    existing_solar_condition: '',
    avg_monthly_bill_bdt: '',
    remarks: 'Google Earth desk study measurement',
  });
  ws.addRow({
    division: 'Chattogram',
    district: 'Chattogram',
    site_name: 'Sample Regional Office',
    building_name: 'Barrack Roof',
    roof_area_sqft: 1850,
    existing_solar: 'Yes',
    existing_solar_condition: 'Not working / not connected',
    avg_monthly_bill_bdt: '',
    remarks: '17-20 kW special band example',
  });

  ws.getColumn(5).numFmt = '#,##0';
  ws.getColumn(8).numFmt = '#,##0';
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  // Info note row below sample
  ws.getCell('A5').value = `Project: ${projectTitle} — Leave Building blank for Site-only rows, or add multiple rows with the same Site Name to nest Buildings underneath. Division & District are preserved.`;
  ws.getCell('A5').font = { italic: true, size: 9, color: { argb: 'FF475569' } };

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

// =========================================================================
// 7-SHEET LIVE-FORMULA EXCEL EXPORT (MATCHING Fire_all_785c2e69.pdf STYLE)
// =========================================================================
const NAVY = 'FF0F2942';
const SLATE_HDR = 'FF1E3A5F';
const TEAL = 'FF0F766E';
const RED_BG = 'FFF8CBAD';
const YELLOW_BG = 'FFFFF2CC';
const GREEN_BG = 'FFC6EFCE';
const WHITE_BG = 'FFFFFFFF';
const LIGHT_GRAY = 'FFF1F5F9';
const TOTAL_BG = 'FFE2E8F0';
const EDIT_YELLOW = 'FFFFFF99';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function styleHeaderRow(row: ExcelJS.Row, bg = NAVY, height = 28) {
  row.height = height;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function modelRowColor(model: string, isSpecial: boolean): string {
  if (model === 'OPEX (Priority)') return GREEN_BG;
  if (isSpecial) return YELLOW_BG;
  if (model === 'OPEX') return WHITE_BG;
  return RED_BG;
}

export async function generateDeskWorkbookExcel(
  projectTitle: string,
  rawRows: DeskFeasibilityRowRaw[],
  assumpInput?: Partial<DeskAssumptions> | null
): Promise<Buffer> {
  const a = normalizeDeskAssumptions(assumpInput || DEFAULT_DESK_ASSUMPTIONS);
  const summary = computeDeskFeasibility(rawRows, a);
  const title = a.title_override || `${projectTitle} — Rooftop Solar OPEX / CAPEX Feasibility Dashboard`;

  const wb = new ExcelJS.Workbook();
  wb.creator = FILE_AUTHOR_METADATA;
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  // Create sheets in exact executive order matching Fire_all_785c2e69.pdf
  const wsDash = wb.addWorksheet('Dashboard', { views: [{ showGridLines: false }] });
  const wsFeas = wb.addWorksheet('Feasible Plan', { views: [{ state: 'frozen', ySplit: 5 }] });
  const wsCapex = wb.addWorksheet('CAPEX Recommended', { views: [{ state: 'frozen', ySplit: 6 }] });
  const wsDiv = wb.addWorksheet('Division Summary', { views: [{ state: 'frozen', ySplit: 3 }] });
  const wsDist = wb.addWorksheet('District Summary', { views: [{ state: 'frozen', ySplit: 3 }] });
  const wsAll = wb.addWorksheet('All Buildings', { views: [{ state: 'frozen', ySplit: 2 }] });
  const wsClean = wb.addWorksheet('Clean Input', { views: [{ state: 'frozen', ySplit: 2 }] });
  const wsAssump = wb.addWorksheet('Assumptions', { views: [{ showGridLines: true }] });

  // -----------------------------------------------------------------------
  // SHEET 7: ASSUMPTIONS (Yellow editable cells — entire workbook linked!)
  // -----------------------------------------------------------------------
  wsAssump.columns = [
    { width: 38 },
    { width: 16 },
    { width: 58 },
  ];
  wsAssump.mergeCells('A1:C1');
  wsAssump.getCell('A1').value = 'Assumptions — change yellow cells, whole workbook recalculates';
  wsAssump.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF0F2942' } };
  wsAssump.getRow(1).height = 24;

  const aHdr = wsAssump.getRow(2);
  aHdr.values = ['Parameter', 'Value', 'Note'];
  styleHeaderRow(aHdr, NAVY, 22);

  const assumpRows: Array<[string, number | string | null, string, string]> = [
    ['Usable roof % of area', a.usable_pct / 100, 'Usable area = roof area × usable % (default 70% = 30% obstacle)', '0%'],
    ['Roof area per 1 kW DC (sq ft)', a.sqft_per_kw_dc, 'DC kW = usable area / value (70% / 70 = Roof / 100)', '#,##0'],
    ['DC : AC Ratio', a.dc_ac_ratio, 'AC kW = DC kW / ratio (1.2 => 83.3%, 1.25 => 80%)', '0.00'],
    ['Generation (kWh per kW per year)', a.gen_kwh_per_kw_yr, '1 kW generates this many kWh per year', '#,##0'],
    ['Panel wattage (W)', a.panel_watt, 'ASSUMPTION — only for approximate panel count', '#,##0'],
    ['OPEX feasible from DC (kW)', a.opex_min_kw, 'Below this = CAPEX suggested. 17–20 kW treated as feasible (special)', '#,##0.0'],
    ['OPEX priority above DC (kW)', a.opex_priority_kw, 'Above this = high priority (green)', '#,##0.0'],
    ['Tariff / unit price (BDT per kWh)', a.tariff_bdt_per_kwh, 'Bill value cells recalculate automatically', '#,##0.00'],
    ['Average actual monthly bill per building (BDT)', a.default_monthly_bill_bdt, 'Optional — if entered, solar coverage % fills in', '#,##0'],
    ['Special band upper limit (kW)', a.special_upper_kw, 'Buildings from OPEX min up to this DC are marked Special (yellow)', '#,##0.0'],
    ...(a.hq_combined_billing_below_kw && a.hq_combined_billing_below_kw > 0
      ? ([
          [
            'HQ Combined Billing Threshold (kW)',
            a.hq_combined_billing_below_kw,
            'Optional: Sites below this DC capacity can qualify as OPEX if billed centrally via Head Office (HQ)',
            '#,##0.0',
          ],
        ] as Array<[string, number | string | null, string, string]>)
      : []),
  ];

  assumpRows.forEach(([param, val, note, fmt], idx) => {
    const r = wsAssump.getRow(idx + 3);
    r.values = [param, val, note];
    r.getCell(1).font = { size: 9.5 };
    r.getCell(1).border = THIN_BORDER;
    r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EDIT_YELLOW } };
    r.getCell(2).font = { bold: true, size: 9.5, color: { argb: 'FF000080' } };
    r.getCell(2).alignment = { horizontal: 'right' };
    r.getCell(2).numFmt = fmt;
    r.getCell(2).border = THIN_BORDER;
    r.getCell(3).font = { italic: true, size: 9, color: { argb: 'FF475569' } };
    r.getCell(3).border = THIN_BORDER;
  });

  // Color Legend
  wsAssump.getCell('A15').value = 'Colour legend (all sheets)';
  wsAssump.getCell('A15').font = { bold: true, size: 10 };
  const legends: Array<[string, string]> = [
    [`CAPEX suggested (DC below ${a.opex_min_kw} kW — standard CAPEX scope)`, RED_BG],
    [`Special: feasible in OPEX (${a.opex_min_kw} to below ${a.special_upper_kw} kW)`, YELLOW_BG],
    [`OPEX feasible (${a.special_upper_kw} to ${a.opex_priority_kw} kW)`, WHITE_BG],
    [`OPEX high priority (above ${a.opex_priority_kw} kW)`, GREEN_BG],
  ];
  legends.forEach(([txt, bg], i) => {
    const cell = wsAssump.getCell(`A${16 + i}`);
    wsAssump.mergeCells(`A${16 + i}:B${16 + i}`);
    cell.value = txt;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
    cell.font = { size: 9.5 };
    cell.border = THIN_BORDER;
  });

  // Cell references on Assumptions:
  // B3=usable_pct, B4=sqft_per_kw_dc, B5=dc_ac_ratio, B6=gen_kwh_per_kw_yr,
  // B7=panel_watt, B8=opex_min_kw, B9=opex_priority_kw, B10=tariff, B11=default_bill, B12=special_upper
  const rowCount = summary.rows.length;
  const allStart = 3;
  const allEnd = allStart + Math.max(rowCount, 1) - 1;

  // -----------------------------------------------------------------------
  // SHEET 5: ALL BUILDINGS MASTER (LIVE FORMULAS!)
  // -----------------------------------------------------------------------
  wsAll.columns = [
    { width: 6 },  // A SL
    { width: 15 }, // B Division
    { width: 15 }, // C District
    { width: 28 }, // D Site
    { width: 24 }, // E Building
    { width: 13 }, // F Roof Area
    { width: 13 }, // G Usable Area
    { width: 12 }, // H DC kW
    { width: 12 }, // I AC kW
    { width: 12 }, // J Panels
    { width: 13 }, // K Annual Gen MWh
    { width: 16 }, // L Model
    { width: 10 }, // M Rank by DC
    { width: 10 }, // N Existing Solar?
    { width: 22 }, // O Condition
    { width: 13 }, // P Monthly Gen kWh
    { width: 15 }, // Q Monthly Bill Value
    { width: 12 }, // R Coverage %
    { width: 11 }, // S OPEX Feasible?
    { width: 11 }, // T Special 17-20?
  ];

  wsAll.mergeCells('A1:T1');
  wsAll.getCell('A1').value = `${projectTitle} — All Buildings Master Sheet (Live Excel Formulas Linked to Assumptions)`;
  wsAll.getCell('A1').font = { bold: true, size: 11, color: { argb: 'FF0F2942' } };

  const allHdr = wsAll.getRow(2);
  allHdr.values = [
    'SL', 'Division', 'District', 'Site / Office', 'Building',
    'Roof Area (sq ft)', 'Usable Area (sq ft)', 'DC Capacity (kW)', 'AC Capacity (kW)',
    'Approx. Panels (nos)', 'Est. Annual Gen (MWh)', 'Recommended Model', 'Rank by DC',
    'Existing Solar?', 'Existing Solar Condition', 'Monthly Gen (kWh)',
    'Monthly Bill Value (BDT)', 'Bill Coverage %', 'OPEX Feasible?', 'Special (17-20 kW)?',
  ];
  styleHeaderRow(allHdr, NAVY, 28);

  summary.rows.forEach((row, i) => {
    const rIdx = allStart + i;
    const r = wsAll.getRow(rIdx);
    const bg = modelRowColor(row.model, row.isSpecial17to20);
    r.values = [
      i + 1,
      row.division,
      row.district,
      row.site_name,
      row.building_name,
      row.roof_area_sqft,
      { formula: `F${rIdx}*Assumptions!$B$3`, result: row.usableAreaSqft },
      { formula: `G${rIdx}/Assumptions!$B$4`, result: row.dcKw },
      { formula: `H${rIdx}/Assumptions!$B$5`, result: row.acKw },
      { formula: `ROUND(H${rIdx}*1000/Assumptions!$B$7,0)`, result: row.approxPanels },
      { formula: `(H${rIdx}*Assumptions!$B$6)/1000`, result: row.annualGenMwh },
      {
        formula: `IF(H${rIdx}>Assumptions!$B$9,"OPEX (Priority)",IF(H${rIdx}>=Assumptions!$B$8,"OPEX","CAPEX"))`,
        result: row.model,
      },
      { formula: `RANK(H${rIdx},$H$${allStart}:$H$${allEnd},0)`, result: row.rankByDc },
      row.existingSolarBool ? 'Yes' : 'No',
      row.existing_solar_condition || '',
      { formula: `(K${rIdx}*1000)/12`, result: row.monthlyGenKwh },
      { formula: `P${rIdx}*Assumptions!$B$10`, result: row.monthlyBillValueBdt },
      {
        formula: row.avg_monthly_bill_bdt
          ? `Q${rIdx}/${row.avg_monthly_bill_bdt}`
          : `IF(Assumptions!$B$11>0,Q${rIdx}/Assumptions!$B$11,"")`,
        result: row.billCoveragePct !== null ? row.billCoveragePct / 100 : '',
      },
      { formula: `IF(H${rIdx}>=Assumptions!$B$8,"Yes","No")`, result: row.opexFeasible ? 'Yes' : 'No' },
      {
        formula: `IF(AND(H${rIdx}>=Assumptions!$B$8,H${rIdx}<Assumptions!$B$12),"Yes","No")`,
        result: row.isSpecial17to20 ? 'Yes' : 'No',
      },
    ];
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.font = { size: 8.5 };
      if (col === 6 || col === 7 || col === 10 || col === 16 || col === 17) cell.numFmt = '#,##0';
      if (col === 8 || col === 9 || col === 11) cell.numFmt = '#,##0.00';
      if (col === 18) cell.numFmt = '0.0%';
      if (col === 1 || col === 13 || col === 14 || col === 19 || col === 20) {
        cell.alignment = { horizontal: 'center' };
      }
    });
  });

  if (rowCount > 0) {
    const tRow = wsAll.getRow(allEnd + 1);
    tRow.values = [
      '', '', '', '', 'TOTAL',
      { formula: `SUM(F${allStart}:F${allEnd})`, result: summary.totalRoofAreaSqft },
      { formula: `SUM(G${allStart}:G${allEnd})`, result: summary.totalUsableAreaSqft },
      { formula: `SUM(H${allStart}:H${allEnd})`, result: summary.totalDcKw },
      { formula: `SUM(I${allStart}:I${allEnd})`, result: summary.totalAcKw },
      { formula: `SUM(J${allStart}:J${allEnd})`, result: summary.totalPanels },
      { formula: `SUM(K${allStart}:K${allEnd})`, result: summary.totalAnnualGenMwh },
      '', '',
      { formula: `COUNTIF(N${allStart}:N${allEnd},"Yes")`, result: summary.existingSolarCount },
      '',
      { formula: `SUM(P${allStart}:P${allEnd})`, result: Math.round((summary.totalAnnualGenMwh * 1000) / 12) },
      { formula: `SUM(Q${allStart}:Q${allEnd})`, result: Math.round(summary.rows.reduce((s, x) => s + x.monthlyBillValueBdt, 0)) },
      '',
      { formula: `COUNTIF(S${allStart}:S${allEnd},"Yes")`, result: summary.opexFeasibleCount },
      { formula: `COUNTIF(T${allStart}:T${allEnd},"Yes")`, result: summary.specialCount },
    ];
    tRow.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { bold: true, size: 9 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_BG } };
      cell.border = THIN_BORDER;
      if (col === 6 || col === 7 || col === 10 || col === 16 || col === 17) cell.numFmt = '#,##0';
      if (col === 8 || col === 9 || col === 11) cell.numFmt = '#,##0.00';
    });
  }

  // -----------------------------------------------------------------------
  // SHEET 2: FEASIBLE PLAN (All OPEX feasible incl. 17-20 kW, sorted DC desc)
  // -----------------------------------------------------------------------
  wsFeas.columns = [
    { width: 7 }, { width: 15 }, { width: 15 }, { width: 30 }, { width: 24 },
    { width: 14 }, { width: 12 }, { width: 12 }, { width: 16 },
    { width: 14 }, { width: 14 }, { width: 16 }, { width: 13 }, { width: 11 }, { width: 42 },
  ];
  wsFeas.mergeCells('A1:O1');
  wsFeas.getCell('A1').value = `Feasible Plan — OPEX Feasible Facilities (including Special Consideration ${a.opex_min_kw} to <${a.special_upper_kw} kW), sorted by DC capacity`;
  wsFeas.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF0F2942' } };

  wsFeas.mergeCells('A2:O2');
  wsFeas.getCell('A2').value = `Portfolio Evaluation Overview: Out of ${summary.totalBuildings} facility roof(s) evaluated across the full project, ${summary.opexFeasibleCount} are OPEX feasible (including ${summary.specialCount} under Special Consideration), while ${summary.capexCount} smaller-capacity facility(ies) are not viable under OPEX and are recommended for CAPEX EPC (see 'CAPEX Recommended' sheet).`;
  wsFeas.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF334155' } };
  wsFeas.getCell('A2').alignment = { wrapText: true, vertical: 'middle' };
  wsFeas.getRow(2).height = 24;

  wsFeas.getCell('A3').value = 'Total evaluated';
  wsFeas.getCell('B3').value = summary.totalBuildings;
  wsFeas.getCell('C3').value = 'OPEX feasible';
  wsFeas.getCell('D3').value = { formula: `COUNTA(D6:D${Math.max(6, 5 + summary.feasibleRows.length)})`, result: summary.opexFeasibleCount };
  wsFeas.getCell('E3').value = `Special (<${a.special_upper_kw} kW)`;
  wsFeas.getCell('F3').value = { formula: `COUNTIF('All Buildings'!T${allStart}:T${allEnd},"Yes")`, result: summary.specialCount };
  wsFeas.getCell('G3').value = 'CAPEX suggested';
  wsFeas.getCell('H3').value = summary.capexCount;
  wsFeas.getCell('I3').value = 'Tariff (BDT/kWh)';
  wsFeas.getCell('J3').value = { formula: `Assumptions!$B$10`, result: a.tariff_bdt_per_kwh };
  wsFeas.getCell('J3').numFmt = '0.00';
  ['A3', 'C3', 'E3', 'G3', 'I3'].forEach((k) => { wsFeas.getCell(k).font = { bold: true, size: 9 }; });
  ['B3', 'D3', 'F3', 'H3', 'J3'].forEach((k) => { wsFeas.getCell(k).font = { bold: true, size: 10, color: { argb: 'FF0F766E' } }; });

  const fHdr = wsFeas.getRow(5);
  fHdr.values = [
    'Rank', 'Division', 'District', 'Site / Station / Office', 'Building',
    'Roof Area (sq ft)', 'DC (kW)', 'AC (kW)', 'Model',
    'Annual Gen. (MWh)', 'Monthly Gen. (MWh)', 'Monthly Bill Value (BDT)',
    'Bill Coverage %', 'Existing Solar?', 'Remarks',
  ];
  styleHeaderRow(fHdr, NAVY, 28);

  const fStart = 6;
  summary.feasibleRows.forEach((row, i) => {
    const rIdx = fStart + i;
    const bg = row.model === 'OPEX (Priority)' ? GREEN_BG : row.isSpecial17to20 ? YELLOW_BG : WHITE_BG;
    const r = wsFeas.getRow(rIdx);
    r.values = [
      i + 1,
      row.division,
      row.district,
      row.site_name,
      row.building_name,
      row.roof_area_sqft,
      { formula: `(F${rIdx}*Assumptions!$B$3)/Assumptions!$B$4`, result: row.dcKw },
      { formula: `G${rIdx}/Assumptions!$B$5`, result: row.acKw },
      {
        formula: `IF(G${rIdx}>Assumptions!$B$9,"OPEX (Priority)",IF(G${rIdx}>=Assumptions!$B$8,"OPEX","CAPEX"))`,
        result: row.model,
      },
      { formula: `(G${rIdx}*Assumptions!$B$6)/1000`, result: row.annualGenMwh },
      { formula: `J${rIdx}/12`, result: row.monthlyGenMwh },
      { formula: `K${rIdx}*1000*Assumptions!$B$10`, result: row.monthlyBillValueBdt },
      {
        formula: row.avg_monthly_bill_bdt
          ? `L${rIdx}/${row.avg_monthly_bill_bdt}`
          : `IF(Assumptions!$B$11>0,L${rIdx}/Assumptions!$B$11,"")`,
        result: row.billCoveragePct !== null ? row.billCoveragePct / 100 : '',
      },
      row.existingSolarBool ? 'Yes' : 'No',
      row.isSpecial17to20
        ? 'Included under Special Consideration — strategically viable rooftop with strong solar yield potential'
        : '',
    ];
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.font = col === 15 && row.isSpecial17to20 ? { size: 8.5, italic: true, color: { argb: 'FF78350F' } } : { size: 8.5 };
      if (col === 6 || col === 12) cell.numFmt = '#,##0';
      if (col === 7 || col === 8 || col === 10 || col === 11) cell.numFmt = '#,##0.00';
      if (col === 13) cell.numFmt = '0.0%';
      if (col === 1 || col === 14) cell.alignment = { horizontal: 'center' };
      if (col === 15) cell.alignment = { wrapText: true, vertical: 'middle' };
    });
  });

  if (summary.feasibleRows.length > 0) {
    const fEnd = fStart + summary.feasibleRows.length - 1;
    const tr = wsFeas.getRow(fEnd + 1);
    tr.values = [
      '', '', '', '', 'TOTAL',
      { formula: `SUM(F${fStart}:F${fEnd})`, result: summary.feasibleRows.reduce((s, x) => s + x.roof_area_sqft, 0) },
      { formula: `SUM(G${fStart}:G${fEnd})`, result: summary.opexFeasibleDcKw },
      { formula: `SUM(H${fStart}:H${fEnd})`, result: summary.opexFeasibleAcKw },
      '',
      { formula: `SUM(J${fStart}:J${fEnd})`, result: summary.feasibleAnnualGenMwh },
      { formula: `SUM(K${fStart}:K${fEnd})`, result: summary.feasibleMonthlyGenMwh },
      { formula: `SUM(L${fStart}:L${fEnd})`, result: summary.feasibleMonthlyBillBdt },
      '',
      { formula: `COUNTIF(N${fStart}:N${fEnd},"Yes")`, result: summary.feasibleRows.filter((x) => x.existingSolarBool).length },
      '',
    ];
    tr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { bold: true, size: 9 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_BG } };
      cell.border = THIN_BORDER;
      if (col === 6 || col === 12) cell.numFmt = '#,##0';
      if (col === 7 || col === 8 || col === 10 || col === 11) cell.numFmt = '#,##0.00';
    });
  }

  // -----------------------------------------------------------------------
  // SHEET 2B: CAPEX RECOMMENDED (Non-OPEX facilities < opex_min_kw)
  // -----------------------------------------------------------------------
  wsCapex.columns = [
    { width: 7 }, { width: 15 }, { width: 15 }, { width: 30 }, { width: 24 },
    { width: 14 }, { width: 12 }, { width: 12 }, { width: 18 },
    { width: 14 }, { width: 14 }, { width: 16 }, { width: 13 }, { width: 11 }, { width: 42 },
  ];
  wsCapex.mergeCells('A1:O1');
  wsCapex.getCell('A1').value = `CAPEX Recommended Facilities — Not Viable Under OPEX Model (< ${a.opex_min_kw} kW DC)`;
  wsCapex.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF0F2942' } };

  wsCapex.mergeCells('A2:O3');
  wsCapex.getCell('A2').value =
    summary.capexRows.length > 0
      ? `Out of ${summary.totalBuildings} facility roof(s) evaluated across the full project portfolio, ${summary.opexFeasibleCount} are OPEX feasible, while the ${summary.capexCount} facility(ies) listed below fall below the ${a.opex_min_kw} kW minimum threshold for third-party OPEX financing—where fixed mobilization, metering, and 25-year O&M overheads prevent attractive third-party investor returns. Their roofs remain technically suitable for solar generation; therefore, direct CAPEX (turnkey EPC) implementation is positively recommended to secure immediate ownership and clean energy savings.`
      : `Out of ${summary.totalBuildings} facility roof(s) evaluated across the full project portfolio, all locations satisfied the ${a.opex_min_kw} kW OPEX feasibility threshold. No facilities require separate CAPEX-only implementation.`;
  wsCapex.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF334155' } };
  wsCapex.getCell('A2').alignment = { wrapText: true, vertical: 'middle' };
  wsCapex.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT_GRAY } };
  wsCapex.getRow(2).height = 20;
  wsCapex.getRow(3).height = 20;

  wsCapex.getCell('A4').value = 'Total evaluated';
  wsCapex.getCell('B4').value = summary.totalBuildings;
  wsCapex.getCell('C4').value = 'OPEX feasible';
  wsCapex.getCell('D4').value = summary.opexFeasibleCount;
  wsCapex.getCell('E4').value = 'CAPEX recommended';
  wsCapex.getCell('F4').value = summary.capexRows.length;
  wsCapex.getCell('G4').value = 'CAPEX DC (kW)';
  wsCapex.getCell('H4').value = Math.round(summary.capexRows.reduce((s, x) => s + x.dcKw, 0) * 100) / 100;
  wsCapex.getCell('H4').numFmt = '#,##0.00';
  ['A4', 'C4', 'E4', 'G4'].forEach((k) => { wsCapex.getCell(k).font = { bold: true, size: 9 }; });
  ['B4', 'D4', 'F4', 'H4'].forEach((k) => { wsCapex.getCell(k).font = { bold: true, size: 10, color: { argb: 'FF9A3412' } }; });

  const capHdr = wsCapex.getRow(6);
  capHdr.values = [
    'Rank', 'Division', 'District', 'Site / Station / Office', 'Building',
    'Roof Area (sq ft)', 'DC (kW)', 'AC (kW)', 'Recommended Model',
    'Annual Gen. (MWh)', 'Monthly Gen. (MWh)', 'Monthly Bill Value (BDT)',
    'Bill Coverage %', 'Existing Solar?', 'Remarks',
  ];
  styleHeaderRow(capHdr, SLATE_HDR, 28);

  const cStart = 7;
  summary.capexRows.forEach((row, i) => {
    const rIdx = cStart + i;
    const r = wsCapex.getRow(rIdx);
    r.values = [
      i + 1,
      row.division,
      row.district,
      row.site_name,
      row.building_name,
      row.roof_area_sqft,
      { formula: `(F${rIdx}*Assumptions!$B$3)/Assumptions!$B$4`, result: row.dcKw },
      { formula: `G${rIdx}/Assumptions!$B$5`, result: row.acKw },
      'CAPEX Suggested',
      { formula: `(G${rIdx}*Assumptions!$B$6)/1000`, result: row.annualGenMwh },
      { formula: `J${rIdx}/12`, result: row.monthlyGenMwh },
      { formula: `K${rIdx}*1000*Assumptions!$B$10`, result: row.monthlyBillValueBdt },
      {
        formula: row.avg_monthly_bill_bdt
          ? `L${rIdx}/${row.avg_monthly_bill_bdt}`
          : `IF(Assumptions!$B$11>0,L${rIdx}/Assumptions!$B$11,"")`,
        result: row.billCoveragePct !== null ? row.billCoveragePct / 100 : '',
      },
      row.existingSolarBool ? 'Yes' : 'No',
      `CAPEX Recommended — compact capacity (<${a.opex_min_kw} kW); OPEX not commercially viable`,
    ];
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED_BG } };
      cell.border = THIN_BORDER;
      cell.font = { size: 8.5 };
      if (col === 6 || col === 12) cell.numFmt = '#,##0';
      if (col === 7 || col === 8 || col === 10 || col === 11) cell.numFmt = '#,##0.00';
      if (col === 13) cell.numFmt = '0.0%';
      if (col === 1 || col === 14) cell.alignment = { horizontal: 'center' };
      if (col === 15) cell.alignment = { wrapText: true, vertical: 'middle' };
    });
  });

  if (summary.capexRows.length > 0) {
    const cEnd = cStart + summary.capexRows.length - 1;
    const ctr = wsCapex.getRow(cEnd + 1);
    ctr.values = [
      '', '', '', '', 'TOTAL (CAPEX)',
      { formula: `SUM(F${cStart}:F${cEnd})`, result: summary.capexRows.reduce((s, x) => s + x.roof_area_sqft, 0) },
      { formula: `SUM(G${cStart}:G${cEnd})`, result: Math.round(summary.capexRows.reduce((s, x) => s + x.dcKw, 0) * 100) / 100 },
      { formula: `SUM(H${cStart}:H${cEnd})`, result: Math.round(summary.capexRows.reduce((s, x) => s + x.acKw, 0) * 100) / 100 },
      '',
      { formula: `SUM(J${cStart}:J${cEnd})`, result: Math.round(summary.capexRows.reduce((s, x) => s + x.annualGenMwh, 0) * 100) / 100 },
      { formula: `SUM(K${cStart}:K${cEnd})`, result: Math.round(summary.capexRows.reduce((s, x) => s + x.monthlyGenMwh, 0) * 100) / 100 },
      { formula: `SUM(L${cStart}:L${cEnd})`, result: Math.round(summary.capexRows.reduce((s, x) => s + x.monthlyBillValueBdt, 0)) },
      '',
      { formula: `COUNTIF(N${cStart}:N${cEnd},"Yes")`, result: summary.capexRows.filter((x) => x.existingSolarBool).length },
      '',
    ];
    ctr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { bold: true, size: 9 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_BG } };
      cell.border = THIN_BORDER;
      if (col === 6 || col === 12) cell.numFmt = '#,##0';
      if (col === 7 || col === 8 || col === 10 || col === 11) cell.numFmt = '#,##0.00';
    });
  }

  if (a.hq_combined_billing_below_kw && a.hq_combined_billing_below_kw > 0) {
    const hqKw = a.hq_combined_billing_below_kw;
    const hqMatchCount = summary.rows.filter((x) => x.dcKw > 0 && x.dcKw <= hqKw).length;
    const hqRowNum =
      summary.capexRows.length > 0 ? cStart + summary.capexRows.length + 2 : cStart + 1;
    wsCapex.mergeCells(`A${hqRowNum}:O${hqRowNum + 1}`);
    const hqCell = wsCapex.getCell(`A${hqRowNum}`);
    hqCell.value = `Portfolio Note — Centralized Head Office (HQ) Combined Billing (<= ${hqKw} kW): Smaller-capacity facilities below ${hqKw} kW (${hqMatchCount} evaluated facility(ies) in this study) listed under CAPEX / Special Consideration can also become commercially viable under the OPEX model if electricity billing and energy settlement across all project sites are consolidated under the client's Head Office (HQ) unified billing framework.`;
    hqCell.font = { bold: true, italic: true, size: 9.5, color: { argb: 'FF0F4C2F' } };
    hqCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN_BG } };
    hqCell.border = THIN_BORDER;
    hqCell.alignment = { wrapText: true, vertical: 'middle' };
    wsCapex.getRow(hqRowNum).height = 20;
    wsCapex.getRow(hqRowNum + 1).height = 20;
  }

  // -----------------------------------------------------------------------
  // SHEET 3: DIVISION SUMMARY (Live SUMIF / COUNTIFS!)
  // -----------------------------------------------------------------------
  wsDiv.columns = [
    { width: 17 }, { width: 10 }, { width: 13 }, { width: 13 }, { width: 12 }, { width: 12 },
    { width: 11 }, { width: 11 }, { width: 12 }, { width: 12 }, { width: 11 },
    { width: 12 }, { width: 12 }, { width: 13 }, { width: 13 }, { width: 16 }, { width: 11 }, { width: 11 },
  ];
  wsDiv.mergeCells('A1:R1');
  wsDiv.getCell('A1').value = 'Division-wise Scenario';
  wsDiv.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF0F2942' } };

  const divHdr = wsDiv.getRow(3);
  divHdr.values = [
    'Division', 'Buildings', 'Roof Area (sq ft)', 'Usable Area (sq ft)', 'DC Capacity (kW)', 'AC Capacity (kW)',
    `CAPEX (<${a.opex_min_kw})`, `OPEX (${a.opex_min_kw}-${a.opex_priority_kw})`, `OPEX Priority (>${a.opex_priority_kw})`,
    'OPEX Feasible Bldgs', `Special (${a.opex_min_kw}-${a.special_upper_kw})`, 'Feasible DC (kW)', 'Feasible AC (kW)',
    'Feasible Annual Gen (MWh)', 'Feasible Monthly Gen (MWh)', 'Feasible Monthly Bill (BDT)', 'Existing Solar', 'Share of Total DC %',
  ];
  styleHeaderRow(divHdr, NAVY, 32);

  const dStart = 4;
  summary.divisionSummary.forEach((d, i) => {
    const rIdx = dStart + i;
    const r = wsDiv.getRow(rIdx);
    const ab = `'All Buildings'`;
    r.values = [
      d.division,
      { formula: `COUNTIF(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx})`, result: d.buildings },
      { formula: `SUMIF(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$F$${allStart}:$F$${allEnd})`, result: d.roofAreaSqft },
      { formula: `SUMIF(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$G$${allStart}:$G$${allEnd})`, result: d.usableAreaSqft },
      { formula: `SUMIF(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$H$${allStart}:$H$${allEnd})`, result: d.dcKw },
      { formula: `SUMIF(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$I$${allStart}:$I$${allEnd})`, result: d.acKw },
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$L$${allStart}:$L$${allEnd},"CAPEX")`, result: d.capexCount },
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$L$${allStart}:$L$${allEnd},"OPEX")`, result: d.opexCount },
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$L$${allStart}:$L$${allEnd},"OPEX (Priority)")`, result: d.priorityCount },
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$S$${allStart}:$S$${allEnd},"Yes")`, result: d.opexFeasibleCount },
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$T$${allStart}:$T$${allEnd},"Yes")`, result: d.specialCount },
      { formula: `SUMIFS(${ab}!$H$${allStart}:$H$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$S$${allStart}:$S$${allEnd},"Yes")`, result: d.feasibleDcKw },
      { formula: `SUMIFS(${ab}!$I$${allStart}:$I$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$S$${allStart}:$S$${allEnd},"Yes")`, result: d.feasibleAcKw },
      { formula: `SUMIFS(${ab}!$K$${allStart}:$K$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$S$${allStart}:$S$${allEnd},"Yes")`, result: d.feasibleAnnualGenMwh },
      { formula: `N${rIdx}/12`, result: d.feasibleMonthlyGenMwh },
      { formula: `SUMIFS(${ab}!$Q$${allStart}:$Q$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$S$${allStart}:$S$${allEnd},"Yes")`, result: d.feasibleMonthlyBillBdt },
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$N$${allStart}:$N$${allEnd},"Yes")`, result: d.existingSolarCount },
      { formula: `IF(SUM($E$${dStart}:$E$${dStart + summary.divisionSummary.length - 1})>0,E${rIdx}/SUM($E$${dStart}:$E$${dStart + summary.divisionSummary.length - 1}),0)`, result: d.shareTotalDcPct / 100 },
    ];
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.border = THIN_BORDER;
      cell.font = { size: 8.5 };
      if (col === 7) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED_BG } };
      if (col === 9) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN_BG } };
      if (col === 11) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW_BG } };
      if ([3, 4, 16].includes(col)) cell.numFmt = '#,##0';
      if ([5, 6, 12, 13, 14, 15].includes(col)) cell.numFmt = '#,##0.0';
      if (col === 18) cell.numFmt = '0.0%';
    });
  });

  if (summary.divisionSummary.length > 0) {
    const dEnd = dStart + summary.divisionSummary.length - 1;
    const tr = wsDiv.getRow(dEnd + 1);
    tr.values = [
      'TOTAL',
      { formula: `SUM(B${dStart}:B${dEnd})`, result: summary.totalBuildings },
      { formula: `SUM(C${dStart}:C${dEnd})`, result: summary.totalRoofAreaSqft },
      { formula: `SUM(D${dStart}:D${dEnd})`, result: summary.totalUsableAreaSqft },
      { formula: `SUM(E${dStart}:E${dEnd})`, result: summary.totalDcKw },
      { formula: `SUM(F${dStart}:F${dEnd})`, result: summary.totalAcKw },
      { formula: `SUM(G${dStart}:G${dEnd})`, result: summary.capexCount },
      { formula: `SUM(H${dStart}:H${dEnd})`, result: summary.opexStandardCount },
      { formula: `SUM(I${dStart}:I${dEnd})`, result: summary.priorityCount },
      { formula: `SUM(J${dStart}:J${dEnd})`, result: summary.opexFeasibleCount },
      { formula: `SUM(K${dStart}:K${dEnd})`, result: summary.specialCount },
      { formula: `SUM(L${dStart}:L${dEnd})`, result: summary.opexFeasibleDcKw },
      { formula: `SUM(M${dStart}:M${dEnd})`, result: summary.opexFeasibleAcKw },
      { formula: `SUM(N${dStart}:N${dEnd})`, result: summary.feasibleAnnualGenMwh },
      { formula: `SUM(O${dStart}:O${dEnd})`, result: summary.feasibleMonthlyGenMwh },
      { formula: `SUM(P${dStart}:P${dEnd})`, result: summary.feasibleMonthlyBillBdt },
      { formula: `SUM(Q${dStart}:Q${dEnd})`, result: summary.existingSolarCount },
      1,
    ];
    tr.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { bold: true, size: 9 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_BG } };
      cell.border = THIN_BORDER;
      if ([3, 4, 16].includes(col)) cell.numFmt = '#,##0';
      if ([5, 6, 12, 13, 14, 15].includes(col)) cell.numFmt = '#,##0.0';
      if (col === 18) cell.numFmt = '0.0%';
    });
  }

  // -----------------------------------------------------------------------
  // SHEET 4: DISTRICT SUMMARY
  // -----------------------------------------------------------------------
  wsDist.columns = [
    { width: 15 }, { width: 16 }, { width: 9 }, { width: 12 }, { width: 12 }, { width: 11 },
    { width: 11 }, { width: 10 }, { width: 10 }, { width: 11 }, { width: 11 }, { width: 10 },
    { width: 12 }, { width: 13 }, { width: 15 }, { width: 13 }, { width: 10 }, { width: 9 }, { width: 24 },
  ];
  wsDist.mergeCells('A1:S1');
  wsDist.getCell('A1').value = 'District-wise Summary';
  wsDist.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF0F2942' } };

  const dsHdr = wsDist.getRow(3);
  dsHdr.values = [
    'Division', 'District', 'Buildings', 'Roof Area (sq ft)', 'DC (kW)', 'AC (kW)',
    'Avg DC/bldg', 'CAPEX', 'OPEX', 'Priority', 'OPEX Feasible', 'Special',
    'Feasible DC (kW)', 'Feasible Monthly Gen (MWh)', 'Feasible Monthly Bill (BDT)',
    'Feasible Annual Gen (MWh)', 'Existing Solar', 'DC Rank', 'Scenario',
  ];
  styleHeaderRow(dsHdr, NAVY, 28);

  const distStart = 4;
  summary.districtSummary.forEach((d, i) => {
    const rIdx = distStart + i;
    const r = wsDist.getRow(rIdx);
    const ab = `'All Buildings'`;
    r.values = [
      d.division, d.district,
      { formula: `COUNTIFS(${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$C$${allStart}:$C$${allEnd},B${rIdx})`, result: d.buildings },
      { formula: `SUMIFS(${ab}!$F$${allStart}:$F$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$C$${allStart}:$C$${allEnd},B${rIdx})`, result: d.roofAreaSqft },
      { formula: `SUMIFS(${ab}!$H$${allStart}:$H$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$C$${allStart}:$C$${allEnd},B${rIdx})`, result: d.dcKw },
      { formula: `SUMIFS(${ab}!$I$${allStart}:$I$${allEnd},${ab}!$B$${allStart}:$B$${allEnd},A${rIdx},${ab}!$C$${allStart}:$C$${allEnd},B${rIdx})`, result: d.acKw },
      { formula: `IF(C${rIdx}>0,E${rIdx}/C${rIdx},0)`, result: d.avgDcPerBldg },
      d.capexCount, d.opexCount, d.priorityCount, d.opexFeasibleCount, d.specialCount,
      d.feasibleDcKw, d.feasibleMonthlyGenMwh, d.feasibleMonthlyBillBdt, d.feasibleAnnualGenMwh,
      d.existingSolarCount, d.dcRank, d.scenario,
    ];
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.border = THIN_BORDER;
      cell.font = { size: 8.5 };
      if (col === 8 && d.capexCount > 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED_BG } };
      if (col === 10 && d.priorityCount > 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN_BG } };
      if (col === 12 && d.specialCount > 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW_BG } };
      if ([4, 15].includes(col)) cell.numFmt = '#,##0';
      if ([5, 6, 7, 13, 14, 16].includes(col)) cell.numFmt = '#,##0.0';
    });
  });

  // -----------------------------------------------------------------------
  // SHEET 6: CLEAN INPUT (Matches Pages 11-15)
  // -----------------------------------------------------------------------
  wsClean.columns = [
    { width: 6 }, { width: 15 }, { width: 15 }, { width: 30 }, { width: 24 },
    { width: 14 }, { width: 14 }, { width: 16 }, { width: 34 },
  ];
  wsClean.mergeCells('A1:I1');
  wsClean.getCell('A1').value = `${projectTitle} — Clean Input List (Google Earth / Desk Study)`;
  wsClean.getCell('A1').font = { bold: true, size: 11, color: { argb: 'FF0F2942' } };

  const cHdr = wsClean.getRow(2);
  cHdr.values = ['SL', 'Division', 'District', 'Site / Office', 'Building', 'Roof Area (sq ft)', 'DC Capacity (kW)', 'Recommended Model', 'Remarks'];
  styleHeaderRow(cHdr, NAVY, 24);
  summary.rows.forEach((row, i) => {
    const rIdx = 3 + i;
    const bg = modelRowColor(row.model, row.isSpecial17to20);
    const r = wsClean.getRow(rIdx);
    r.values = [
      i + 1, row.division, row.district, row.site_name, row.building_name,
      row.roof_area_sqft,
      { formula: `'All Buildings'!H${rIdx}`, result: row.dcKw },
      { formula: `'All Buildings'!L${rIdx}`, result: row.model },
      row.remarks || '',
    ];
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.font = { size: 8.5 };
      if (col === 6) cell.numFmt = '#,##0';
      if (col === 7) cell.numFmt = '#,##0.00';
    });
  });

  // -----------------------------------------------------------------------
  // SHEET 1: DASHBOARD (Executive KPIs + Model Breakdown + Top 15)
  // -----------------------------------------------------------------------
  wsDash.columns = [
    { width: 6 }, { width: 28 }, { width: 24 }, { width: 14 }, { width: 14 },
    { width: 13 }, { width: 13 }, { width: 14 }, { width: 13 }, { width: 13 },
  ];
  wsDash.mergeCells('A1:J1');
  wsDash.getCell('A1').value = title;
  wsDash.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FF0F2942' } };
  wsDash.getRow(1).height = 28;

  wsDash.mergeCells('A2:J2');
  wsDash.getCell('A2').value = `${summary.totalBuildings} evaluated (${summary.opexFeasibleCount} OPEX feasible incl. ${summary.specialCount} Special; ${summary.capexCount} CAPEX recommended) · ${summary.divisionSummary.length} divisions · ${summary.districtSummary.length} districts | DC:AC 1:${a.dc_ac_ratio}`;
  wsDash.getCell('A2').font = { size: 9.5, italic: true, color: { argb: 'FF475569' } };

  const drawKpiPair = (startRow: number, items: Array<[string, number | { formula: string; result: number }, string, string]>) => {
    items.forEach(([label, val, fmt, bg], idx) => {
      const c1 = idx * 2 + 1;
      const c2 = c1 + 1;
      wsDash.mergeCells(startRow, c1, startRow, c2);
      wsDash.mergeCells(startRow + 1, c1, startRow + 1, c2);
      const lCell = wsDash.getCell(startRow, c1);
      lCell.value = label;
      lCell.font = { bold: true, size: 8.5, color: { argb: 'FFFFFFFF' } };
      lCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      lCell.alignment = { horizontal: 'center', vertical: 'middle' };
      lCell.border = THIN_BORDER;

      const vCell = wsDash.getCell(startRow + 1, c1);
      vCell.value = val;
      vCell.font = { bold: true, size: 14, color: { argb: 'FF0F2942' } };
      vCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT_GRAY } };
      vCell.alignment = { horizontal: 'center', vertical: 'middle' };
      vCell.numFmt = fmt;
      vCell.border = THIN_BORDER;
    });
    wsDash.getRow(startRow).height = 20;
    wsDash.getRow(startRow + 1).height = 28;
  };

  drawKpiPair(4, [
    ['Buildings', summary.totalBuildings, '#,##0', SLATE_HDR],
    ['Roof Area (sq ft)', summary.totalRoofAreaSqft, '#,##0', SLATE_HDR],
    ['Total DC Capacity (MW)', summary.totalDcMw, '0.00', SLATE_HDR],
    ['Total AC Capacity (MW)', summary.totalAcMw, '0.00', SLATE_HDR],
    ['OPEX Feasible Buildings', summary.opexFeasibleCount, '#,##0', TEAL],
  ]);

  drawKpiPair(7, [
    ['OPEX Feasible DC (MW)', summary.opexFeasibleDcMw, '0.00', TEAL],
    ['Feasible Annual Gen (GWh)', summary.feasibleAnnualGenGwh, '0.00', SLATE_HDR],
    ['Feasible Monthly Bill (BDT)', summary.feasibleMonthlyBillBdt, '#,##0', SLATE_HDR],
    [`Special ${a.opex_min_kw}-${a.special_upper_kw} kW Bldgs`, summary.specialCount, '#,##0', 'FFB45309'],
    ['Tariff Used (BDT/kWh)', { formula: 'Assumptions!$B$10', result: a.tariff_bdt_per_kwh }, '0.00', SLATE_HDR],
  ]);

  // Recommended Model Table
  wsDash.getCell('A10').value = 'Recommended model by DC capacity';
  wsDash.getCell('A10').font = { bold: true, size: 10.5, color: { argb: 'FF0F2942' } };
  const mHdr = wsDash.getRow(11);
  mHdr.values = ['Model', 'Rule', '', 'Buildings', '% of Bldgs', 'DC (kW)', 'AC (kW)', 'Est. Annual Gen (MWh)', '', ''];
  wsDash.mergeCells('B11:C11');
  styleHeaderRow(mHdr, NAVY, 24);

  summary.modelBreakdown.forEach((m, idx) => {
    const rIdx = 12 + idx;
    const r = wsDash.getRow(rIdx);
    wsDash.mergeCells(`B${rIdx}:C${rIdx}`);
    r.values = [m.model, m.rule, '', m.buildings, m.pctBuildings / 100, m.dcKw, m.acKw, m.annualGenMwh];
    const bg =
      m.model === 'CAPEX' ? RED_BG :
      m.model === 'OPEX (Priority)' ? GREEN_BG :
      m.model === 'Total' || m.model === 'OPEX feasible total' ? TOTAL_BG : WHITE_BG;
    for (let c = 1; c <= 8; c++) {
      const cell = r.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.font = { bold: m.model.includes('Total') || m.model.includes('total'), size: 9 };
      if (c === 4) cell.numFmt = '#,##0';
      if (c === 5) cell.numFmt = '0.0%';
      if (c >= 6 && c <= 8) cell.numFmt = '#,##0.0';
    }
  });

  // Top 15 Buildings Table
  wsDash.getCell('A18').value = 'Top 15 buildings by DC capacity (best OPEX candidates)';
  wsDash.getCell('A18').font = { bold: true, size: 10.5, color: { argb: 'FF0F2942' } };
  const t15Hdr = wsDash.getRow(19);
  t15Hdr.values = ['Rank', 'Site / Station / Office', 'Building', 'District', 'Division', 'Roof Area', 'DC (kW)', 'AC (kW)'];
  styleHeaderRow(t15Hdr, TEAL, 24);

  summary.top15.forEach((row, i) => {
    const rIdx = 20 + i;
    const r = wsDash.getRow(rIdx);
    const bg = row.model === 'OPEX (Priority)' ? GREEN_BG : row.isSpecial17to20 ? YELLOW_BG : WHITE_BG;
    r.values = [i + 1, row.site_name, row.building_name, row.district, row.division, row.roof_area_sqft, row.dcKw, row.acKw];
    for (let c = 1; c <= 8; c++) {
      const cell = r.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      cell.border = THIN_BORDER;
      cell.font = { size: 8.5 };
      if (c === 6) cell.numFmt = '#,##0';
      if (c === 7 || c === 8) cell.numFmt = '#,##0.0';
    }
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

// =========================================================================
// MULTI-PAGE LANDSCAPE EXECUTIVE PDF (MATCHING Fire_all_785c2e69.pdf STYLE)
// =========================================================================
const safePdf = (s: unknown): string =>
  String(s ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export async function generateDeskDashboardPdf(
  projectTitle: string,
  rawRows: DeskFeasibilityRowRaw[],
  assumpInput?: Partial<DeskAssumptions> | null
): Promise<Buffer> {
  const a = normalizeDeskAssumptions(assumpInput || DEFAULT_DESK_ASSUMPTIONS);
  const summary = computeDeskFeasibility(rawRows, a);
  const doc = await PDFDocument.create();
  doc.setTitle(safePdf(`${projectTitle} — Rooftop Solar Feasibility Dashboard`));
  doc.setAuthor(FILE_AUTHOR_METADATA);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const LW = 841.89, LH = 595.28, M = 28; // A4 Landscape
  const NAVY_C = rgb(0.059, 0.161, 0.259);
  const TEAL_C = rgb(0.059, 0.463, 0.431);
  const RED_C = rgb(0.973, 0.796, 0.678);
  const YEL_C = rgb(1, 0.949, 0.8);
  const GRN_C = rgb(0.776, 0.937, 0.808);
  const GRAY_C = rgb(0.945, 0.961, 0.976);
  const BORDER_C = rgb(0.78, 0.82, 0.87);
  const DARK_C = rgb(0.09, 0.12, 0.16);
  const MUTED_C = rgb(0.38, 0.43, 0.5);

  const drawFooter = (page: PDFPage, pageLabel: string) => {
    page.drawText(safePdf(`${projectTitle} | Initial Study (Desk / Physical) | DC:AC 1:${a.dc_ac_ratio}`), {
      x: M, y: 12, size: 7, font, color: MUTED_C,
    });
    const r = safePdf(pageLabel);
    page.drawText(r, { x: LW - M - fontBold.widthOfTextAtSize(r, 7), y: 12, size: 7, font: fontBold, color: NAVY_C });
  };

  // PAGE 1: EXECUTIVE DASHBOARD
  const p1 = doc.addPage([LW, LH]);
  p1.drawRectangle({ x: 0, y: LH - 46, width: LW, height: 46, color: NAVY_C });
  p1.drawText(safePdf(a.title_override || `${projectTitle} — Rooftop Solar OPEX / CAPEX Feasibility Dashboard`), {
    x: M, y: LH - 24, size: 13.5, font: fontBold, color: rgb(1, 1, 1),
  });
  p1.drawText(
    safePdf(`${summary.totalBuildings} evaluated (${summary.opexFeasibleCount} OPEX feasible incl. ${summary.specialCount} Special; ${summary.capexCount} CAPEX recommended) | ${summary.divisionSummary.length} divisions · ${summary.districtSummary.length} districts | Usable ${a.usable_pct}% · DC:AC 1:${a.dc_ac_ratio}`),
    { x: M, y: LH - 38, size: 7.5, font, color: rgb(0.84, 0.88, 0.93) }
  );

  // KPI Strip (2 rows x 6 cards)
  const kW = (LW - M * 2 - 5 * 8) / 6;
  const drawKpiRow = (topY: number, cards: Array<[string, string, boolean?]>) => {
    cards.forEach(([lbl, val, teal], i) => {
      const x = M + i * (kW + 8);
      p1.drawRectangle({ x, y: topY - 16, width: kW, height: 16, color: teal ? TEAL_C : NAVY_C });
      p1.drawRectangle({ x, y: topY - 40, width: kW, height: 24, color: GRAY_C, borderColor: BORDER_C, borderWidth: 0.5 });
      p1.drawText(safePdf(lbl), { x: x + 6, y: topY - 11, size: 6.5, font: fontBold, color: rgb(1, 1, 1) });
      p1.drawText(safePdf(val), { x: x + 6, y: topY - 32, size: 11.5, font: fontBold, color: NAVY_C });
    });
  };
  drawKpiRow(LH - 58, [
    ['Buildings', fmtNum(summary.totalBuildings)],
    ['Roof Area (sq ft)', fmtNum(summary.totalRoofAreaSqft)],
    ['Total DC (MW)', fmtNum(summary.totalDcMw, 2)],
    ['Total AC (MW)', fmtNum(summary.totalAcMw, 2)],
    ['OPEX Feasible Bldgs', fmtNum(summary.opexFeasibleCount), true],
    ['OPEX Feasible DC (MW)', fmtNum(summary.opexFeasibleDcMw, 2), true],
  ]);
  drawKpiRow(LH - 106, [
    ['Feasible Annual Gen (GWh)', fmtNum(summary.feasibleAnnualGenGwh, 2)],
    ['Feasible Monthly Gen (MWh)', fmtNum(summary.feasibleMonthlyGenMwh, 1)],
    ['Monthly Bill Value (BDT)', fmtNum(summary.feasibleMonthlyBillBdt)],
    [`Special ${a.opex_min_kw}-${a.special_upper_kw} kW`, fmtNum(summary.specialCount)],
    ['Tariff (BDT/kWh)', fmtNum(a.tariff_bdt_per_kwh, 2)],
    ['Existing Solar Bldgs', fmtNum(summary.existingSolarCount)],
  ]);

  // Model Breakdown Table (left) + Bar Chart (right)
  let cy = LH - 162;
  p1.drawText('Recommended model by DC capacity', { x: M, y: cy, size: 9, font: fontBold, color: NAVY_C });
  cy -= 14;
  const mbCols = [86, 178, 48, 46, 52, 52, 56];
  const mbHdr = ['Model', 'Rule', 'Bldgs', '% Bldgs', 'DC (kW)', 'AC (kW)', 'Gen (MWh)'];
  let cx = M;
  mbHdr.forEach((h, i) => {
    p1.drawRectangle({ x: cx, y: cy - 14, width: mbCols[i], height: 14, color: NAVY_C });
    p1.drawText(h, { x: cx + 3, y: cy - 10, size: 6.5, font: fontBold, color: rgb(1, 1, 1) });
    cx += mbCols[i];
  });
  cy -= 14;
  summary.modelBreakdown.forEach((m) => {
    cx = M;
    const bg =
      m.model === 'CAPEX' ? RED_C : m.model === 'OPEX (Priority)' ? GRN_C : m.model.toLowerCase().includes('total') ? GRAY_C : rgb(1, 1, 1);
    const vals = [m.model, m.rule.slice(0, 44), fmtNum(m.buildings), `${fmtNum(m.pctBuildings, 1)}%`, fmtNum(m.dcKw, 0), fmtNum(m.acKw, 0), fmtNum(m.annualGenMwh, 0)];
    const isBold = m.model.toLowerCase().includes('total');
    vals.forEach((v, i) => {
      p1.drawRectangle({ x: cx, y: cy - 14, width: mbCols[i], height: 14, color: bg, borderColor: BORDER_C, borderWidth: 0.4 });
      p1.drawText(safePdf(v), { x: cx + 3, y: cy - 10, size: 6.2, font: isBold ? fontBold : font, color: DARK_C });
      cx += mbCols[i];
    });
    cy -= 14;
  });

  // Top 15 OPEX Candidates Table
  cy -= 14;
  p1.drawText('Top 15 buildings by DC capacity (best OPEX candidates)', { x: M, y: cy, size: 9, font: fontBold, color: NAVY_C });
  cy -= 13;
  const tCols = [26, 150, 118, 72, 68, 52, 42, 42];
  const tHdr = ['#', 'Site / Station / Office', 'Building', 'District', 'Division', 'Roof Area', 'DC kW', 'AC kW'];
  cx = M;
  tHdr.forEach((h, i) => {
    p1.drawRectangle({ x: cx, y: cy - 13, width: tCols[i], height: 13, color: TEAL_C });
    p1.drawText(h, { x: cx + 3, y: cy - 9.5, size: 6.2, font: fontBold, color: rgb(1, 1, 1) });
    cx += tCols[i];
  });
  cy -= 13;
  summary.top15.forEach((row, idx) => {
    if (cy < 36) return;
    cx = M;
    const bg = row.model === 'OPEX (Priority)' ? GRN_C : row.isSpecial17to20 ? YEL_C : rgb(1, 1, 1);
    const vals = [String(idx + 1), row.site_name.slice(0, 32), row.building_name.slice(0, 25), row.district.slice(0, 14), row.division.slice(0, 13), fmtNum(row.roof_area_sqft), fmtNum(row.dcKw, 1), fmtNum(row.acKw, 1)];
    vals.forEach((v, i) => {
      p1.drawRectangle({ x: cx, y: cy - 12.5, width: tCols[i], height: 12.5, color: bg, borderColor: BORDER_C, borderWidth: 0.35 });
      p1.drawText(safePdf(v), { x: cx + 3, y: cy - 9, size: 5.9, font, color: DARK_C });
      cx += tCols[i];
    });
    cy -= 12.5;
  });

  // Right-side Vector Chart: Feasible DC Capacity by Division (kW)
  const chartX = LW - 235;
  const chartYTop = LH - 162;
  const chartW = 207;
  p1.drawRectangle({ x: chartX, y: chartYTop - 195, width: chartW, height: 195, color: rgb(1, 1, 1), borderColor: BORDER_C, borderWidth: 0.6 });
  p1.drawText('Feasible DC by Division (kW)', { x: chartX + 8, y: chartYTop - 14, size: 8, font: fontBold, color: NAVY_C });
  const maxDivDc = Math.max(1, ...summary.divisionSummary.map((d) => d.feasibleDcKw));
  summary.divisionSummary.slice(0, 10).forEach((d, idx) => {
    const by = chartYTop - 32 - idx * 15.5;
    p1.drawText(safePdf(d.division).slice(0, 12), { x: chartX + 6, y: by + 2, size: 6.2, font, color: DARK_C });
    const barMaxW = 104;
    const bw = Math.max(2, (d.feasibleDcKw / maxDivDc) * barMaxW);
    p1.drawRectangle({ x: chartX + 62, y: by, width: bw, height: 9, color: TEAL_C });
    p1.drawText(`${fmtNum(d.feasibleDcKw, 0)}`, { x: chartX + 65 + bw, y: by + 2, size: 5.8, font: fontBold, color: NAVY_C });
  });

  // Right-side Model Distribution Horizontal Stacked Bar
  const box2Y = chartYTop - 210;
  p1.drawRectangle({ x: chartX, y: box2Y - 76, width: chartW, height: 76, color: rgb(1, 1, 1), borderColor: BORDER_C, borderWidth: 0.6 });
  p1.drawText('Buildings: CAPEX vs OPEX', { x: chartX + 8, y: box2Y - 14, size: 8, font: fontBold, color: NAVY_C });
  const totalB = Math.max(1, summary.totalBuildings);
  const sBarW = chartW - 18;
  const wCap = (summary.capexCount / totalB) * sBarW;
  const wOpx = (summary.opexStandardCount / totalB) * sBarW;
  const wPri = (summary.priorityCount / totalB) * sBarW;
  p1.drawRectangle({ x: chartX + 9, y: box2Y - 38, width: wCap, height: 16, color: rgb(0.84, 0.31, 0.25) });
  p1.drawRectangle({ x: chartX + 9 + wCap, y: box2Y - 38, width: wOpx, height: 16, color: rgb(0.55, 0.6, 0.66) });
  p1.drawRectangle({ x: chartX + 9 + wCap + wOpx, y: box2Y - 38, width: wPri, height: 16, color: TEAL_C });
  p1.drawText(`CAPEX: ${summary.capexCount} (${fmtNum((summary.capexCount / totalB) * 100, 1)}%)`, { x: chartX + 9, y: box2Y - 52, size: 6.3, font, color: DARK_C });
  p1.drawText(`OPEX: ${summary.opexStandardCount} (${fmtNum((summary.opexStandardCount / totalB) * 100, 1)}%)  |  Priority: ${summary.priorityCount}`, { x: chartX + 9, y: box2Y - 64, size: 6.3, font, color: DARK_C });

  drawFooter(p1, 'Page 1 — Dashboard');

  const wrapPdfWords = (txt: string, maxChars: number): string[] => {
    const words = safePdf(txt).split(' ').filter(Boolean);
    const out: string[] = [];
    let cur = '';
    for (const w of words) {
      if ((cur ? `${cur} ${w}` : w).length > maxChars && cur) {
        out.push(cur);
        cur = w;
      } else {
        cur = cur ? `${cur} ${w}` : w;
      }
    }
    if (cur) out.push(cur);
    return out;
  };

  // Helper for paginated landscape tables with optional executive intro box
  const drawTablePages = (
    sheetTitle: string,
    subtitle: string,
    headers: string[],
    widths: number[],
    dataRows: Array<{ cells: string[]; bg: ReturnType<typeof rgb>; bold?: boolean }>,
    introNote?: string
  ) => {
    const rows = dataRows.length > 0 ? dataRows : [{ cells: headers.map((_, i) => (i === 0 ? 'None' : '')), bg: rgb(1, 1, 1) }];
    let idx = 0;
    let pageIdx = 0;
    const introLines = introNote ? wrapPdfWords(introNote, 148) : [];

    // Estimate page count first cleanly via dry pass or label page # sequentially
    const renderedPages: Array<{ pg: PDFPage; title: string }> = [];
    while (idx < rows.length) {
      pageIdx += 1;
      const pg = doc.addPage([LW, LH]);
      renderedPages.push({ pg, title: sheetTitle });
      pg.drawRectangle({ x: 0, y: LH - 38, width: LW, height: 38, color: NAVY_C });
      pg.drawText(safePdf(sheetTitle), { x: M, y: LH - 20, size: 11.5, font: fontBold, color: rgb(1, 1, 1) });
      pg.drawText(safePdf(`${subtitle} — Part ${pageIdx}`), { x: M, y: LH - 32, size: 7.2, font, color: rgb(0.84, 0.88, 0.93) });

      let y = LH - 46;
      if (pageIdx === 1 && introLines.length > 0) {
        const boxH = introLines.length * 10 + 10;
        pg.drawRectangle({ x: M, y: y - boxH, width: LW - M * 2, height: boxH, color: GRAY_C, borderColor: BORDER_C, borderWidth: 0.5 });
        introLines.forEach((ln, li) => {
          pg.drawText(ln, { x: M + 8, y: y - 11 - li * 10, size: 7.1, font, color: DARK_C });
        });
        y -= boxH + 6;
      }

      let x = M;
      headers.forEach((h, i) => {
        pg.drawRectangle({ x, y: y - 16, width: widths[i], height: 16, color: TEAL_C, borderColor: BORDER_C, borderWidth: 0.35 });
        pg.drawText(safePdf(h), { x: x + 2.5, y: y - 11, size: 6, font: fontBold, color: rgb(1, 1, 1) });
        x += widths[i];
      });
      y -= 16;

      while (idx < rows.length && y - 14.5 >= 28) {
        const dr = rows[idx];
        x = M;
        dr.cells.forEach((c, i) => {
          pg.drawRectangle({ x, y: y - 14.5, width: widths[i], height: 14.5, color: dr.bg, borderColor: BORDER_C, borderWidth: 0.3 });
          const maxC = Math.max(6, Math.floor(widths[i] / 3.35));
          pg.drawText(safePdf(c).slice(0, maxC), {
            x: x + 2.5, y: y - 10, size: 5.7, font: dr.bold ? fontBold : font, color: DARK_C,
          });
          x += widths[i];
        });
        y -= 14.5;
        idx += 1;
      }
    }
    renderedPages.forEach(({ pg, title }, pi) => {
      drawFooter(pg, `${title} (${pi + 1}/${renderedPages.length})`);
    });
  };

  // FEASIBLE PLAN PAGES (OPEX)
  if (summary.feasibleRows.length > 0) {
    const feasIntro =
      summary.capexCount > 0
        ? `Portfolio Evaluation Overview: Out of ${summary.totalBuildings} facility roof(s) studied across the full project, ${summary.opexFeasibleCount} are OPEX feasible (including ${summary.specialCount} accepted under Special Consideration between ${a.opex_min_kw} and <${a.special_upper_kw} kW), while ${summary.capexCount} smaller-capacity facility(ies) are not commercially viable under OPEX and are recommended for direct CAPEX EPC (detailed in the next section).`
        : `Portfolio Evaluation Overview: All ${summary.totalBuildings} evaluated facility roof(s) met or exceeded the ${a.opex_min_kw} kW OPEX feasibility threshold (including ${summary.specialCount} under Special Consideration between ${a.opex_min_kw} and <${a.special_upper_kw} kW).`;
    drawTablePages(
      'Feasible Plan (OPEX)',
      `${summary.opexFeasibleCount} OPEX feasible incl. ${summary.specialCount} Special (${a.opex_min_kw}-${a.special_upper_kw} kW)`,
      ['Rank', 'Division', 'District', 'Site / Office', 'Building', 'Roof sqft', 'DC kW', 'AC kW', 'Model', 'Ann MWh', 'Mo MWh', 'Mo Bill BDT', 'Solar?', 'Remarks'],
      [24, 52, 52, 112, 90, 46, 40, 40, 58, 38, 38, 52, 28, 116],
      [
        ...summary.feasibleRows.map((r, i) => ({
          cells: [
            String(i + 1), r.division, r.district, r.site_name, r.building_name,
            fmtNum(r.roof_area_sqft), fmtNum(r.dcKw, 2), fmtNum(r.acKw, 2), r.model,
            fmtNum(r.annualGenMwh, 2), fmtNum(r.monthlyGenMwh, 2), fmtNum(r.monthlyBillValueBdt),
            r.existingSolarBool ? 'Yes' : 'No',
            r.isSpecial17to20 ? 'Special Consideration - strong yield' : '',
          ],
          bg: r.model === 'OPEX (Priority)' ? GRN_C : r.isSpecial17to20 ? YEL_C : rgb(1, 1, 1),
        })),
        {
          cells: [
            '', '', '', '', 'TOTAL (OPEX)',
            fmtNum(summary.feasibleRows.reduce((s, x) => s + x.roof_area_sqft, 0)),
            fmtNum(summary.opexFeasibleDcKw, 2), fmtNum(summary.opexFeasibleAcKw, 2), '',
            fmtNum(summary.feasibleAnnualGenMwh, 2), fmtNum(summary.feasibleMonthlyGenMwh, 2),
            fmtNum(summary.feasibleMonthlyBillBdt), String(summary.feasibleRows.filter((x) => x.existingSolarBool).length),
            '',
          ],
          bg: GRAY_C,
          bold: true,
        },
      ],
      feasIntro
    );
  }

  // CAPEX RECOMMENDED PAGES (Not OPEX Feasible)
  if (summary.capexRows.length > 0) {
    const capTotalDc = Math.round(summary.capexRows.reduce((s, x) => s + x.dcKw, 0) * 100) / 100;
    const capTotalAc = Math.round(summary.capexRows.reduce((s, x) => s + x.acKw, 0) * 100) / 100;
    const capTotalAnn = Math.round(summary.capexRows.reduce((s, x) => s + x.annualGenMwh, 0) * 100) / 100;
    const capTotalMo = Math.round(summary.capexRows.reduce((s, x) => s + x.monthlyGenMwh, 0) * 100) / 100;
    const capTotalBill = Math.round(summary.capexRows.reduce((s, x) => s + x.monthlyBillValueBdt, 0));
    const hqNoteSuffix =
      a.hq_combined_billing_below_kw && a.hq_combined_billing_below_kw > 0
        ? ` Centralized HQ Billing Viability: Smaller facilities below ${a.hq_combined_billing_below_kw} kW (${summary.rows.filter((x) => x.dcKw > 0 && x.dcKw <= a.hq_combined_billing_below_kw!).length} evaluated) can also become OPEX-feasible if electricity billing across all sites is consolidated under Head Office (HQ) centralized billing.`
        : '';
    const capIntro = `Why CAPEX Is Recommended: Out of ${summary.totalBuildings} evaluated facility roof(s), the ${summary.capexCount} facility(ies) listed below fall below the ${a.opex_min_kw} kW minimum threshold for third-party OPEX financing—where fixed mobilization, metering, and 25-year O&M overheads outweigh third-party investor returns. Their roofs remain technically viable for solar power; therefore, direct CAPEX (turnkey EPC) is recommended for immediate ownership and cost savings.${hqNoteSuffix}`;
    drawTablePages(
      'CAPEX Recommended (OPEX Not Feasible)',
      `${summary.capexCount} smaller-capacity facilities (<${a.opex_min_kw} kW DC) — CAPEX EPC suggested`,
      ['Rank', 'Division', 'District', 'Site / Office', 'Building', 'Roof sqft', 'DC kW', 'AC kW', 'Model', 'Ann MWh', 'Mo MWh', 'Mo Bill BDT', 'Solar?', 'Remarks'],
      [24, 52, 52, 112, 90, 46, 40, 40, 62, 38, 38, 52, 28, 112],
      [
        ...summary.capexRows.map((r, i) => ({
          cells: [
            String(i + 1), r.division, r.district, r.site_name, r.building_name,
            fmtNum(r.roof_area_sqft), fmtNum(r.dcKw, 2), fmtNum(r.acKw, 2), 'CAPEX Suggested',
            fmtNum(r.annualGenMwh, 2), fmtNum(r.monthlyGenMwh, 2), fmtNum(r.monthlyBillValueBdt),
            r.existingSolarBool ? 'Yes' : 'No',
            'CAPEX EPC recommended (not OPEX)',
          ],
          bg: RED_C,
        })),
        {
          cells: [
            '', '', '', '', 'TOTAL (CAPEX)',
            fmtNum(summary.capexRows.reduce((s, x) => s + x.roof_area_sqft, 0)),
            fmtNum(capTotalDc, 2), fmtNum(capTotalAc, 2), '',
            fmtNum(capTotalAnn, 2), fmtNum(capTotalMo, 2),
            fmtNum(capTotalBill), String(summary.capexRows.filter((x) => x.existingSolarBool).length),
            '',
          ],
          bg: GRAY_C,
          bold: true,
        },
      ],
      capIntro
    );
  }

  // DIVISION SUMMARY PAGE
  drawTablePages(
    'Division Summary',
    `${summary.divisionSummary.length} divisions`,
    ['Division', 'Bldgs', 'Roof sqft', 'Usable', 'DC kW', 'AC kW', 'CAPEX', 'OPEX', 'Priority', 'Feas.', 'Spec.', 'Feas DC', 'Feas Ann MWh', 'Feas Mo Bill', 'Share %'],
    [76, 36, 56, 56, 52, 52, 38, 38, 42, 38, 38, 52, 58, 66, 46],
    [
      ...summary.divisionSummary.map((d) => ({
        cells: [
          d.division, fmtNum(d.buildings), fmtNum(d.roofAreaSqft), fmtNum(d.usableAreaSqft),
          fmtNum(d.dcKw, 1), fmtNum(d.acKw, 1), fmtNum(d.capexCount), fmtNum(d.opexCount),
          fmtNum(d.priorityCount), fmtNum(d.opexFeasibleCount), fmtNum(d.specialCount),
          fmtNum(d.feasibleDcKw, 1), fmtNum(d.feasibleAnnualGenMwh, 1), fmtNum(d.feasibleMonthlyBillBdt),
          `${fmtNum(d.shareTotalDcPct, 1)}%`,
        ],
        bg: rgb(1, 1, 1),
      })),
      {
        cells: [
          'TOTAL', fmtNum(summary.totalBuildings), fmtNum(summary.totalRoofAreaSqft), fmtNum(summary.totalUsableAreaSqft),
          fmtNum(summary.totalDcKw, 1), fmtNum(summary.totalAcKw, 1), fmtNum(summary.capexCount), fmtNum(summary.opexStandardCount),
          fmtNum(summary.priorityCount), fmtNum(summary.opexFeasibleCount), fmtNum(summary.specialCount),
          fmtNum(summary.opexFeasibleDcKw, 1), fmtNum(summary.feasibleAnnualGenMwh, 1), fmtNum(summary.feasibleMonthlyBillBdt),
          '100.0%',
        ],
        bg: GRAY_C,
        bold: true,
      },
    ]
  );

  // DISTRICT SUMMARY PAGES
  drawTablePages(
    'District Summary',
    `${summary.districtSummary.length} districts`,
    ['Division', 'District', 'Bldgs', 'Roof sqft', 'DC kW', 'AC kW', 'Avg DC', 'CAPEX', 'OPEX', 'Prio', 'Feas.', 'Feas DC', 'Feas Mo Bill', 'Rank', 'Scenario'],
    [62, 68, 32, 52, 46, 46, 40, 36, 36, 32, 34, 48, 60, 32, 122],
    summary.districtSummary.map((d) => ({
      cells: [
        d.division, d.district, fmtNum(d.buildings), fmtNum(d.roofAreaSqft), fmtNum(d.dcKw, 1),
        fmtNum(d.acKw, 1), fmtNum(d.avgDcPerBldg, 1), fmtNum(d.capexCount), fmtNum(d.opexCount),
        fmtNum(d.priorityCount), fmtNum(d.opexFeasibleCount), fmtNum(d.feasibleDcKw, 1),
        fmtNum(d.feasibleMonthlyBillBdt), String(d.dcRank), d.scenario,
      ],
      bg: rgb(1, 1, 1),
    }))
  );

  // ASSUMPTIONS & COLOR LEGEND FINAL PAGE
  const pa = doc.addPage([LW, LH]);
  pa.drawRectangle({ x: 0, y: LH - 38, width: LW, height: 38, color: NAVY_C });
  pa.drawText('Assumptions & Colour Legend', { x: M, y: LH - 24, size: 12, font: fontBold, color: rgb(1, 1, 1) });
  let ay = LH - 64;
  const aItems: Array<[string, string, string]> = [
    ['Usable roof % of area', `${a.usable_pct}%`, `30% default obstacle deduction (${100 - a.usable_pct}% reserved)`],
    ['Roof area per 1 kW DC', `${a.sqft_per_kw_dc} sq ft`, 'DC kW = Usable / value'],
    ['DC : AC Ratio', `1 : ${a.dc_ac_ratio}`, `AC kW = DC / ${a.dc_ac_ratio}`],
    ['Generation per kW / year', `${fmtNum(a.gen_kwh_per_kw_yr)} kWh`, 'Annual generation assumption'],
    ['Panel wattage', `${a.panel_watt} W`, 'Used for approximate panel count'],
    ['OPEX feasible from DC', `${a.opex_min_kw} kW`, `Below ${a.opex_min_kw} kW = CAPEX suggested`],
    ['Special band upper limit', `${a.special_upper_kw} kW`, `${a.opex_min_kw}-${a.special_upper_kw} kW kept feasible (yellow)`],
    ['OPEX priority above DC', `${a.opex_priority_kw} kW`, `Above ${a.opex_priority_kw} kW = high priority (green)`],
    ['Tariff (BDT / kWh)', `BDT ${fmtNum(a.tariff_bdt_per_kwh, 2)}`, 'Used for estimated monthly bill value'],
    ...(a.hq_combined_billing_below_kw && a.hq_combined_billing_below_kw > 0
      ? ([
          [
            'HQ Combined Billing',
            `<= ${a.hq_combined_billing_below_kw} kW`,
            'Smaller sites also OPEX-feasible if billed centrally via Head Office (HQ)',
          ],
        ] as Array<[string, string, string]>)
      : []),
  ];
  aItems.forEach(([k, v, n]) => {
    pa.drawRectangle({ x: M, y: ay - 18, width: 220, height: 18, color: GRAY_C, borderColor: BORDER_C, borderWidth: 0.4 });
    pa.drawRectangle({ x: M + 220, y: ay - 18, width: 120, height: 18, color: YEL_C, borderColor: BORDER_C, borderWidth: 0.4 });
    pa.drawRectangle({ x: M + 340, y: ay - 18, width: 440, height: 18, color: rgb(1, 1, 1), borderColor: BORDER_C, borderWidth: 0.4 });
    pa.drawText(k, { x: M + 6, y: ay - 12, size: 8, font: fontBold, color: DARK_C });
    pa.drawText(v, { x: M + 226, y: ay - 12, size: 8, font: fontBold, color: NAVY_C });
    pa.drawText(safePdf(n), { x: M + 346, y: ay - 12, size: 7.5, font, color: MUTED_C });
    ay -= 18;
  });

  ay -= 20;
  pa.drawText('Colour Legend (all sheets)', { x: M, y: ay, size: 9.5, font: fontBold, color: NAVY_C });
  ay -= 18;
  [
    [`CAPEX suggested (DC below ${a.opex_min_kw} kW)`, RED_C],
    [`Special: feasible in OPEX (${a.opex_min_kw} to <${a.special_upper_kw} kW)`, YEL_C],
    [`OPEX feasible (${a.special_upper_kw} to ${a.opex_priority_kw} kW)`, rgb(1, 1, 1)],
    [`OPEX high priority (above ${a.opex_priority_kw} kW)`, GRN_C],
  ].forEach(([lbl, col]) => {
    pa.drawRectangle({ x: M, y: ay - 16, width: 340, height: 16, color: col as any, borderColor: BORDER_C, borderWidth: 0.5 });
    pa.drawText(safePdf(lbl), { x: M + 8, y: ay - 11, size: 8, font, color: DARK_C });
    ay -= 20;
  });
  drawFooter(pa, 'Assumptions & Legend');

  return Buffer.from(await doc.save());
}
