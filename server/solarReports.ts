import ExcelJS from 'exceljs';
import { FILE_AUTHOR_FOOTER, FILE_AUTHOR_METADATA, FILE_AUTHOR_NAME } from './workspace.ts';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  aggregateSolarProject,
  calcBlockPanels,
  formatBDNumber,
  getSiteSubstationTotalKva,
  IEC_CABLE_TABLE,
  parseGeneratorIds,
  parseSiteCommonProfile,
  STANDARD_CABLE_SIZES,
  STANDARD_MCCB_RATINGS,
  TIN_SHED_WARNING,
  type SolarProjectSummary,
} from '../src/lib/solarCalculations.ts';
import type { Project, ProjectSite, SolarBuilding, SolarPolicyRule, SolarSiteProgress } from '../src/types/office.ts';
import type { TechnicalReportConfig, TechnicalReportSections } from './solarReportAi.ts';

export interface SolarReportInput {
  project: Project;
  sites: ProjectSite[];
  buildings: SolarBuilding[];
  progressRows: SolarSiteProgress[];
  policyRule?: SolarPolicyRule | null;
  reportDraft?: {
    config: TechnicalReportConfig;
    sections: TechnicalReportSections;
  } | null;
}

function buildCustom25YrLadder(
  year1GenKwh: number,
  degradationPct: number,
  emissionFactor: number,
  year1TariffBdt: number,
  tariffStepBdtPer3Yr: number,
  discountRatePct: number
) {
  const rows: Array<{
    year: number;
    generationKwh: number;
    tariffBdt: number;
    energyChargeBdt: number;
    cumulativeCroreBdt: number;
    co2Tonnes: number;
    pvBdt: number;
  }> = [];
  let cumBdt = 0;
  let totalPv = 0;
  let totalGen = 0;
  const r = Math.max(0, discountRatePct) / 100;
  for (let yr = 1; yr <= 25; yr++) {
    const gen = Math.round(year1GenKwh * Math.pow(1 - degradationPct / 100, yr - 1));
    const tariff = year1TariffBdt + Math.floor((yr - 1) / 3) * tariffStepBdtPer3Yr;
    const charge = Math.round(gen * tariff);
    cumBdt += charge;
    totalGen += gen;
    const pv = charge / Math.pow(1 + r, yr);
    totalPv += pv;
    rows.push({
      year: yr,
      generationKwh: gen,
      tariffBdt: tariff,
      energyChargeBdt: charge,
      cumulativeCroreBdt: cumBdt / 10_000_000,
      co2Tonnes: (gen * emissionFactor) / 1000,
      pvBdt: pv,
    });
  }
  const avgTariff = totalGen > 0 ? cumBdt / totalGen : year1TariffBdt;
  return {
    rows,
    totalGenKwh: totalGen,
    totalNominalBdt: cumBdt,
    totalNominalCr: cumBdt / 10_000_000,
    npvCr: totalPv / 10_000_000,
    avgTariff,
  };
}

function getEffectivePolicy(policyRule?: SolarPolicyRule | null) {
  return {
    title: policyRule?.title || 'Bangladesh Net Metering Guidelines 2025',
    version: policyRule?.version || 'NEM-2025.12 (Rev. Dec 2025)',
    effectiveDate: policyRule?.effective_date || '2025-12-31',
    capPct: policyRule?.sanctioned_load_cap_pct ?? 100,
    singlePhase: policyRule ? policyRule.single_phase_eligible === 1 : true,
    prepaid: policyRule ? policyRule.prepaid_meter_eligible === 1 : true,
    mandatoryRoofSqft: policyRule?.mandatory_roof_sqft ?? 1000,
    mandatoryYears: policyRule?.mandatory_min_years ?? 20,
    maintDeductPct: policyRule?.maintenance_deduction_pct ?? 10,
    settlementCycle: policyRule?.settlement_cycle || 'Quarterly (every 3 months)',
    batteryRate: policyRule?.battery_incentive_rate_bdt ?? 10.5,
    batteryCod: policyRule?.battery_incentive_cod_deadline || '2027-02-28',
    batteryValidUntil: policyRule?.battery_incentive_valid_until || '2030-02-28',
    bercTariff: policyRule?.berc_avg_retail_tariff_bdt ?? 10.63,
    equipmentStd: policyRule?.equipment_standard || 'SREDA & BSTI approved modules, inverters & batteries (IEC compliant)',
    lastChecked: policyRule?.last_checked_at ? policyRule.last_checked_at.slice(0, 10) : 'Seeded baseline',
    checkStatus: policyRule?.check_status || 'current',
  };
}

function safePdfText(input: unknown): string {
  const s = String(input ?? '');
  return s
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u2082/g, '2')
    .replace(/\u00b2/g, '2')
    .replace(/\u00b0/g, ' deg')
    .replace(/\u00d7/g, 'x')
    .replace(/\u00f7/g, '/')
    .replace(/\u2192/g, '->')
    .replace(/\u00b7/g, '|')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = safePdfText(text);
  if (!clean) return ['-'];
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) <= maxWidth) {
      line = test;
    } else {
      if (line) lines.push(line);
      if (font.widthOfTextAtSize(w, size) > maxWidth) {
        let chunk = '';
        for (const ch of w) {
          if (font.widthOfTextAtSize(chunk + ch, size) <= maxWidth) chunk += ch;
          else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        line = chunk;
      } else {
        line = w;
      }
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : ['-'];
}

function panelLabelOf(watt: number, brand?: string, model?: string, label?: string): string {
  if (label && label.trim()) return label.trim();
  const bm = [brand, model].filter(Boolean).join(' ').trim();
  return bm ? `${bm} (${watt}W)` : `${watt}W Solar Panel`;
}

// =========================================================================
// 1. EXCEL WORKBOOK (.xlsx) — Matches Excel_Preview.pdf + Feasibility PDF
// =========================================================================
export async function generateSolarExcelWorkbook(input: SolarReportInput): Promise<Buffer> {
  const { project, sites, buildings, progressRows, policyRule, reportDraft } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type);
  const a = summary.assumptions;
  const cfg = reportDraft?.config || null;
  const sec = reportDraft?.sections || null;
  const showBattery = cfg ? cfg.includeBattery : a.include_battery_in_report === true;
  const showCapex = cfg ? cfg.includeCapexComparison : a.include_capex_in_report === true;
  const hqRaw = cfg ? cfg.hqCombinedBillingThresholdKw : a.hq_combined_billing_below_kw;
  const hqThreshKw = hqRaw && Number(hqRaw) > 0 ? Math.round(Number(hqRaw) * 100) / 100 : null;
  const pol = getEffectivePolicy(policyRule);
  const defaultPanelName = panelLabelOf(a.panel_watt, a.panel_brand, a.panel_model, a.panel_label);
  const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  const wb = new ExcelJS.Workbook();
  wb.creator = FILE_AUTHOR_METADATA;
  wb.lastModifiedBy = FILE_AUTHOR_NAME;
  wb.created = new Date();

  const greenHeader: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C2F' } };
  const purpleHeader: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3B1F6E' } };
  const subFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F2EC' } };
  const totalFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
  const okFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } };
  const warnFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
  const alertFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4CCCC' } };
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  // Determine max NS/EW parts across all buildings (minimum 4 to match Excel_Preview.pdf)
  const maxParts = Math.max(4, ...summary.buildings.map((b) => b.roofBlocks.length));

  // ---------- SHEET 1: Site Visit Report (Matches Excel_Preview.pdf Page 1) ----------
  const ws1 = wb.addWorksheet('Site Visit Report', { views: [{ showGridLines: true }] });
  const ws1Headers: string[] = ['S/N', 'Site', 'Building Name'];
  for (let p = 1; p <= maxParts; p++) {
    ws1Headers.push(`NS Part ${p} (ft)`, `EW Part ${p} (ft)`);
  }
  ws1Headers.push(
    'Total Usable Area',
    'Panel Model',
    'Total Panels',
    'Total (kW)',
    'Total Watt (W)',
    'Full Load (A)',
    'Design (A)',
    'MCCB Required',
    'Existing MCCB',
    'Cable Required',
    'Existing Cable',
    'Data Status',
    'Remarks',
    'MCCB Status',
    'Recommended MCCB (A)',
    'Cable Status',
    'Recommended Cable',
    'Ampacity (Iz A)',
    'Vd %',
    'Equal-Gap Optimization Note'
  );
  const totalColsWs1 = ws1Headers.length;
  ws1.columns = ws1Headers.map((h) => ({
    width:
      h === 'S/N' ? 5
        : h === 'Building Name' || h === 'Site' ? 22
          : h === 'Panel Model' ? 24
            : h === 'Remarks' || h === 'Equal-Gap Optimization Note' ? 32
              : h.startsWith('NS ') || h.startsWith('EW ') ? 10
                : 13,
  }));

  ws1.mergeCells(1, 1, 1, totalColsWs1);
  const t1 = ws1.getCell(1, 1);
  t1.value = `Site Visit and Solar Assumption Report of ${project.title}`;
  t1.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  t1.fill = purpleHeader;
  t1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws1.getRow(1).height = 26;

  ws1.mergeCells(2, 1, 2, totalColsWs1);
  const t1Sub = ws1.getCell(2, 1);
  t1Sub.value = `Date: ${dateStr}  |  Ref: ${project.report_ref || project.project_code}  |  Default Panel: ${defaultPanelName} (${a.panel_watt}W, ${a.panel_length_ft} ft x ${a.panel_width_in} in)  |  Row Gap: ${a.row_gap_ft} ft (Safe <=2 in, Max ${a.walkway_shrink_in} in)  |  ${FILE_AUTHOR_FOOTER}`;
  t1Sub.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };
  t1Sub.fill = subFill;
  t1Sub.alignment = { horizontal: 'center', vertical: 'middle' };

  const hRow1 = ws1.addRow(ws1Headers);
  hRow1.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = purpleHeader;
    cell.border = thinBorder;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  hRow1.height = 30;

  const actionRows: Array<{ b: SolarProjectSummary['buildings'][number] }> = [];
  let mccbOk = 0, mccbUpd = 0, mccbNew = 0, mccbVer = 0;
  let cableOk = 0, cableUpd = 0, cableNew = 0, cableVer = 0;

  summary.buildings.forEach((b, idx) => {
    const rowVals: Array<string | number> = [idx + 1, b.siteName, b.building.building_name];
    for (let p = 0; p < maxParts; p++) {
      const blk = b.roofBlocks[p];
      rowVals.push(blk?.ns_ft ?? '', blk?.ew_ft ?? '');
    }
    const pName = b.hasCustomPanel
      ? panelLabelOf(b.effectiveAssumptions.panel_watt, b.effectiveAssumptions.panel_brand, b.effectiveAssumptions.panel_model, b.effectiveAssumptions.panel_label)
      : defaultPanelName;

    const ec = b.electricalCheck;
    if (b.building.data_status !== 'Not suitable') {
      if (ec.mccbStatus === 'OK') mccbOk++;
      else if (ec.mccbStatus === 'Update') mccbUpd++;
      else if (ec.mccbStatus === 'New') mccbNew++;
      else if (ec.mccbStatus === 'Verify') mccbVer++;

      if (ec.cableStatus === 'OK') cableOk++;
      else if (ec.cableStatus === 'Update') cableUpd++;
      else if (ec.cableStatus === 'New') cableNew++;
      else if (ec.cableStatus === 'Verify') cableVer++;

      if (ec.mccbStatus !== 'OK' || ec.cableStatus !== 'OK') actionRows.push({ b });
    }

    rowVals.push(
      b.totalUsableAreaSqft,
      pName,
      b.totalPanels,
      b.dcKwp,
      Math.round(b.dcKwp * 1000),
      ec.fullLoadCurrentA,
      ec.designCurrentA,
      ec.requiredMccbA,
      ec.existingMccbDisplay,
      ec.requiredCableRm,
      ec.existingCableDisplay,
      b.building.data_status,
      b.building.remarks || (b.capacityBasis === 'area_fallback' ? 'Area fallback (no N-S/E-W)' : ''),
      ec.mccbStatus,
      ec.recommendedMccbA ?? (ec.mccbStatus === 'OK' ? 'OK' : ''),
      ec.cableStatus,
      ec.recommendedCableLabel || (ec.recommendedCableRm ? `${ec.recommendedCableRm} RM` : (ec.cableStatus === 'OK' ? 'OK' : '')),
      ec.cableDeratedAmpacityA ?? '',
      ec.voltageDropPct ?? '',
      b.rowGapNotes.join(' | ')
    );

    const r = ws1.addRow(rowVals);
    const mccbStatusCol = totalColsWs1 - 6;
    const cableStatusCol = totalColsWs1 - 4;
    const vdCol = totalColsWs1 - 1;
    const gapNoteCol = totalColsWs1;
    r.eachCell((cell, col) => {
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 9 };
      cell.alignment = { vertical: 'middle', wrapText: col === gapNoteCol || col === totalColsWs1 - 7 };
      if (col === mccbStatusCol) {
        cell.fill = ec.mccbStatus === 'OK' ? okFill : ec.mccbStatus === 'Verify' ? warnFill : alertFill;
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
      if (col === cableStatusCol) {
        cell.fill = ec.cableStatus === 'OK' ? okFill : ec.cableStatus === 'Verify' ? warnFill : alertFill;
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      }
      if (col === vdCol && typeof ec.voltageDropPct === 'number' && ec.voltageDropPct > (a.max_voltage_drop_pct ?? 1.5)) {
        cell.fill = warnFill;
      }
      if (col === gapNoteCol && b.hasRowGapOptimization) {
        cell.fill = b.hasApprovalRequiredOptimization ? alertFill : warnFill;
      }
      if (typeof cell.value === 'number' && col > 3) {
        cell.numFmt = col === 3 + maxParts * 2 + 3 ? '#,##0' : Number.isInteger(cell.value) ? '#,##0' : '#,##0.00';
      }
    });
  });

  const totRowVals: Array<string | number> = ['', 'Total (all buildings)', ''];
  for (let p = 0; p < maxParts * 2; p++) totRowVals.push('');
  totRowVals.push(
    summary.totalUsableAreaSqft,
    '',
    summary.totalPanels,
    summary.totalDcKwp,
    Math.round(summary.totalDcKwp * 1000),
    '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''
  );
  const totRow = ws1.addRow(totRowVals);
  totRow.eachCell((cell, col) => {
    cell.fill = totalFill;
    cell.border = thinBorder;
    cell.font = { name: 'Calibri', size: 9.5, bold: true };
    if (typeof cell.value === 'number' && col > 3) cell.numFmt = '#,##0.00';
  });

  // Summary Block matching Excel_Preview.pdf Page 1
  ws1.addRow([]);
  const sumHead = ws1.addRow(['1. Solar Capacity', 'Buildings', 'Total DC (kWp)', 'Total AC (kW)', 'Total Panels', '', '2. Existing vs Required', 'MCCB', 'Cable']);
  sumHead.eachCell((cell, col) => {
    if (col <= 5 || (col >= 7 && col <= 9)) {
      cell.fill = greenHeader;
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.border = thinBorder;
    }
  });
  const measuredB = summary.buildings.filter((b) => b.building.data_status === 'Measured');
  const approxB = summary.buildings.filter((b) => b.building.data_status === 'Approx');
  const notSuitB = summary.buildings.filter((b) => b.building.data_status === 'Not suitable');
  const capSummaryRows: Array<Array<string | number>> = [
    ['Measured roofs', measuredB.length, measuredB.reduce((s, x) => s + x.dcKwp, 0), measuredB.reduce((s, x) => s + x.acKw, 0), measuredB.reduce((s, x) => s + x.totalPanels, 0), '', 'OK - existing is enough', mccbOk, cableOk],
    ['Approx roofs', approxB.length, approxB.reduce((s, x) => s + x.dcKwp, 0), approxB.reduce((s, x) => s + x.acKw, 0), approxB.reduce((s, x) => s + x.totalPanels, 0), '', 'Update - less than required', mccbUpd, cableUpd],
    ['CAPEX Suggested (Technical Review)', notSuitB.length, 0, 0, 0, '', 'Customized scope / review', mccbNew, cableNew],
    ['Total (all buildings)', summary.totalBuildings, summary.totalDcKwp, summary.totalAcKw, summary.totalPanels, '', 'Verify - unknown / two values', mccbVer, cableVer],
  ];
  for (const vals of capSummaryRows) {
    const r = ws1.addRow(vals);
    r.eachCell((cell, col) => {
      if (col <= 5 || (col >= 7 && col <= 9)) {
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 9, bold: vals[0] === 'Total (all buildings)' };
        if (vals[0] === 'Total (all buildings)' && col <= 5) cell.fill = totalFill;
      }
    });
  }

  // MCCB / Cable Action Sub-table
  if (actionRows.length > 0) {
    ws1.addRow([]);
    const actBanner = ws1.addRow(['MCCB / Cable Action Required (Update, New or Verify)']);
    actBanner.getCell(1).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    actBanner.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };
    const ah = ws1.addRow(['S/N', 'Site', 'Building', 'Total kWp', 'Req MCCB (A)', 'Existing MCCB', 'MCCB Status', 'Rec MCCB (A)', 'Req Cable (RM)', 'Existing Cable', 'Cable Status', 'Rec Cable (RM)']);
    ah.eachCell((cell) => {
      cell.fill = purpleHeader;
      cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.border = thinBorder;
    });
    actionRows.forEach(({ b }, i) => {
      const r = ws1.addRow([
        i + 1,
        b.siteName,
        b.building.building_name,
        b.dcKwp,
        b.electricalCheck.requiredMccbA,
        b.electricalCheck.existingMccbDisplay,
        b.electricalCheck.mccbStatus,
        b.electricalCheck.recommendedMccbA ?? '',
        b.electricalCheck.requiredCableRm,
        b.electricalCheck.existingCableDisplay,
        b.electricalCheck.cableStatus,
        b.electricalCheck.recommendedCableRm ?? '',
      ]);
      r.eachCell((cell, col) => {
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 9 };
        if (col === 7) cell.fill = b.electricalCheck.mccbStatus === 'OK' ? okFill : b.electricalCheck.mccbStatus === 'Verify' ? warnFill : alertFill;
        if (col === 11) cell.fill = b.electricalCheck.cableStatus === 'OK' ? okFill : b.electricalCheck.cableStatus === 'Verify' ? warnFill : alertFill;
      });
    });
  }

  // ---------- SHEET 2: Assumptions & Standards (Matches Excel_Preview.pdf Pages 2-3) ----------
  const ws2 = wb.addWorksheet('Assumptions & Standards');
  ws2.columns = [{ width: 28 }, { width: 26 }, { width: 14 }, { width: 52 }, { width: 4 }, { width: 18 }, { width: 18 }];
  ws2.mergeCells('A1:G1');
  const aTitle = ws2.getCell('A1');
  aTitle.value = `Parameters, Assumptions & Standard Equipment Ratings — ${project.title}`;
  aTitle.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  aTitle.fill = greenHeader;
  ws2.getRow(1).height = 24;

  const pHead = ws2.addRow(['Parameter', 'Value', 'Unit', 'Remark', '', 'Standard MCCB (A)', 'Standard Cable (RM)']);
  pHead.eachCell((cell, col) => {
    if (col !== 5) {
      cell.fill = greenHeader;
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.border = thinBorder;
    }
  });

  const paramRows: Array<[string, string | number, string, string]> = [
    ['Selected Solar Panel', defaultPanelName, 'model', 'Applied to all buildings unless overridden'],
    ['Solar Panel Rating', a.panel_watt, 'W', 'Per panel'],
    ['Panel Length (North-South)', a.panel_length_ft, 'ft', `${Math.round(a.panel_length_ft * 12 * 100) / 100} in`],
    ['Panel Width (East-West)', a.panel_width_in, 'in', `${Math.round((a.panel_width_in / 12) * 100) / 100} ft`],
    ['Joint Gap (East-West)', a.joint_gap_in ?? 0, 'in', 'Added between panels in a row'],
    ['Gap Between Rows', a.row_gap_ft, 'ft', `${Math.round(a.row_gap_ft * 12)} in equal walkway gap`],
    ['Safe Optimization Zone', '<= 2', 'in', 'Equal shrink up to 2 in total is Safe'],
    ['Max Walkway Shrink (Approval)', a.walkway_shrink_in, 'in', '>2 in up to max requires approval; divided equally across all gaps'],
    ['DC:AC Ratio', a.dc_ac_ratio, 'ratio', 'AC kW = ROUND(DC kWp / DC:AC)'],
    ['Packing Density (Fallback Only)', a.packing_density_sqft, 'sq ft/kWp', 'Used ONLY when N-S & E-W dimensions are absent'],
    ['OPEX Threshold', a.opex_threshold_kwp, 'kWp DC', 'Below threshold marked CAPEX / Manual Cluster eligible'],
    ['Specific Yield', a.specific_yield, 'kWh/kWp/yr', 'Conservative Bangladesh rooftop basis'],
    ['Annual Degradation', a.degradation_pct, '%/yr', 'Linear degradation over 25 years'],
    ['Grid Emission Factor', a.emission_factor, 'kg CO2/kWh', 'Bangladesh grid factor'],
    ['Power Factor (PF)', a.pf, '-', 'Used in IEC cable sizing formula'],
    ['Cable Sizing Standard', a.cable_sizing_mode === 'legacy_excel' ? 'Legacy Excel Ratio' : 'IEC 60364-5-52', '-', 'Switchable in Project Assumptions'],
    ['Conductor Insulation', a.cable_insulation || 'XLPE', '90°C / 70°C', 'XLPE (90°C) recommended for BD rooftops'],
    ['Installation Method', a.cable_install_method || 'E', 'C / E', 'E = Cable tray / free air; C = Clipped direct'],
    ['Ambient Temperature', a.ambient_temp_c ?? 40, '°C', 'Derating applied automatically per IEC 60364-5-52'],
    ['Grouping Factor (k2)', a.grouping_factor ?? 1.0, '-', 'Derating for adjacent cables in tray/conduit'],
    ['Default Route Length', a.default_cable_length_m ?? 30, 'm', 'Overridden by building New Power Line length if set'],
    ['Max Voltage Drop', a.max_voltage_drop_pct ?? 1.5, '%', 'AC inverter-to-MDB voltage drop ceiling'],
    ['Continuous Load Factor', a.continuous_factor ?? 1.25, '×', 'IEC continuous-duty factor for MCCB/cable design'],
    ['Cable Safety Margin (Legacy)', Math.round(a.cable_safety_margin * 100), '%', 'Used only in Legacy Excel Ratio mode'],
    ['Year-1 Tariff', a.tariff_year1_bdt, 'BDT/kWh', '+0.50 BDT escalation every 3 years'],
    ['Include Battery / EMS', showBattery ? 'Yes' : 'No', 'flag', 'Optional — hidden unless explicitly enabled'],
    ['Include CAPEX Comparison', showCapex ? 'Yes' : 'No', 'flag', 'Optional — hidden unless explicitly enabled'],
  ];
  const maxRefLen = Math.max(paramRows.length, STANDARD_MCCB_RATINGS.length, STANDARD_CABLE_SIZES.length);
  for (let i = 0; i < maxRefLen; i++) {
    const pr = paramRows[i];
    const r = ws2.addRow([
      pr ? pr[0] : '',
      pr ? pr[1] : '',
      pr ? pr[2] : '',
      pr ? pr[3] : '',
      '',
      STANDARD_MCCB_RATINGS[i] ?? '',
      STANDARD_CABLE_SIZES[i] ?? '',
    ]);
    r.eachCell((cell, col) => {
      if (col !== 5) {
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 9 };
      }
    });
  }

  // IEC 60364-5-52 Copper Cable Ampacity & Voltage Drop Reference Table
  ws2.addRow([]);
  const iecBanner = ws2.addRow(['IEC 60364-5-52 Copper Cable Reference Table (3-Core / 3-Phase, 30°C Base Ambient)']);
  ws2.mergeCells(iecBanner.number, 1, iecBanner.number, 7);
  iecBanner.getCell(1).fill = purpleHeader;
  iecBanner.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  const iecH = ws2.addRow(['Size (mm² / RM)', 'PVC Method C (A)', 'PVC Method E (A)', 'XLPE Method C (A)', 'XLPE Method E (A)', 'PVC mV/A/m', 'XLPE mV/A/m']);
  iecH.eachCell((cell) => {
    cell.fill = greenHeader;
    cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.border = thinBorder;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  for (const spec of IEC_CABLE_TABLE) {
    const r = ws2.addRow([
      spec.size_mm2,
      spec.pvc_method_c_a,
      spec.pvc_method_e_a,
      spec.xlpe_method_c_a,
      spec.xlpe_method_e_a,
      spec.mv_per_a_per_m_pvc,
      spec.mv_per_a_per_m_xlpe,
    ]);
    r.eachCell((cell) => {
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 9 };
      cell.alignment = { horizontal: 'center' };
    });
  }

  // Active Net Metering Policy Snapshot
  ws2.addRow([]);
  const polBanner = ws2.addRow([`Active Regulatory Policy: ${pol.title} (${pol.version})`]);
  ws2.mergeCells(polBanner.number, 1, polBanner.number, 7);
  polBanner.getCell(1).fill = greenHeader;
  polBanner.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  const polRows: Array<[string, string]> = [
    ['Effective Date / Last Online Check', `${pol.effectiveDate} / ${pol.lastChecked} (${pol.checkStatus})`],
    ['Sanctioned Load AC Cap', `${pol.capPct}% of sanctioned load`],
    ['Single-Phase / Prepaid Meter', `Single-phase: ${pol.singlePhase ? 'Eligible' : 'No'} | Prepaid/Smart: ${pol.prepaid ? 'Eligible' : 'No'}`],
    ['Mandatory Rooftop Solar Rule', `Usable roof >= ${pol.mandatoryRoofSqft} sq ft (min ${pol.mandatoryYears} yrs)`],
    ['Settlement & Maint. Deduction', `${pol.settlementCycle} (${pol.maintDeductPct}% deduction)`],
    ['BERC Weighted Avg Retail Tariff', `BDT ${pol.bercTariff.toFixed(2)}/kWh`],
    ['Equipment Standard', pol.equipmentStd],
  ];
  if (showBattery) {
    polRows.push(['Battery-Backed Export Incentive', `Tk ${pol.batteryRate.toFixed(2)}/kWh (COD by ${pol.batteryCod}, valid until ${pol.batteryValidUntil})`]);
  }
  for (const [k, v] of polRows) {
    const r = ws2.addRow([k, v, '', '', '', '', '']);
    ws2.mergeCells(r.number, 2, r.number, 7);
    r.eachCell((cell, col) => {
      if (col <= 2) {
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 9, bold: col === 1 };
      }
    });
  }

  // ---------- SHEET 3: Feasibility Schedule & Divisions ----------
  const ws3 = wb.addWorksheet('Feasibility Schedule');
  ws3.columns = [
    { width: 6 }, { width: 16 }, { width: 22 }, { width: 24 }, { width: 18 },
    { width: 14 }, { width: 20 }, { width: 11 }, { width: 13 }, { width: 12 },
    { width: 28 }, { width: 42 },
  ];
  ws3.mergeCells('A1:L1');
  const s3t = ws3.getCell('A1');
  s3t.value = `PORTFOLIO CAPACITY SCHEDULE (Unified Panel-Count Basis) — ${project.title}`;
  s3t.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  s3t.fill = greenHeader;
  ws3.getRow(1).height = 24;

  const opexBldgs = summary.buildings.filter((b) => b.feasibilityCategory === 'opex' || b.feasibilityCategory === 'opex_clustered');
  const capexBldgs = summary.buildings.filter((b) => b.feasibilityCategory === 'capex' || b.feasibilityCategory === 'not_suitable');
  const specialBldgCount = opexBldgs.filter((b) => b.feasibilityCategory === 'opex_clustered' || (b.dcKwp > 0 && b.dcKwp < a.opex_threshold_kwp)).length;

  ws3.mergeCells('A2:L2');
  const s3Overview = ws3.getCell('A2');
  s3Overview.value = `Portfolio Evaluation Overview: Out of ${summary.totalSites} evaluated site(s) (${summary.totalBuildings} building(s)), ${opexBldgs.length} building(s) are OPEX Feasible${specialBldgCount > 0 ? ` (including ${specialBldgCount} under Special Consideration <${a.opex_threshold_kwp} kWp)` : ''}, while ${capexBldgs.length} building(s) are not commercially viable under OPEX and are recommended under the CAPEX (Turnkey EPC) model.`;
  s3Overview.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF1E293B' } };
  s3Overview.fill = subFill;
  s3Overview.alignment = { wrapText: true, vertical: 'middle' };
  ws3.getRow(2).height = 26;

  const dh = ws3.addRow(['S/N', 'Division', 'Sites', 'Buildings', 'Usable Area (sq ft)', 'Total Panels', 'DC (kWp)', 'AC (kW)', 'Share %']);
  dh.eachCell((c) => {
    c.fill = greenHeader; c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder;
  });
  summary.divisions.forEach((d, idx) => {
    const r = ws3.addRow([idx + 1, d.division, d.sitesCount, d.buildingsCount, d.totalUsableAreaSqft, d.totalPanels, d.dcKwp, d.acKw, `${d.sharePct}%`]);
    r.eachCell((c) => { c.border = thinBorder; c.font = { name: 'Calibri', size: 9.5 }; });
  });

  ws3.addRow([]);
  const opexSecBanner = ws3.addRow([`1. OPEX Feasible Facilities (${opexBldgs.length} buildings)`]);
  ws3.mergeCells(opexSecBanner.number, 1, opexSecBanner.number, 12);
  opexSecBanner.getCell(1).fill = greenHeader;
  opexSecBanner.getCell(1).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };

  const bh = ws3.addRow([
    'S/N', 'Division', 'Site / Campus', 'Building / Facility', 'Roof Type',
    'Usable Area (sq ft)', 'Selected Panel', 'Panels', 'DC (kWp)', 'AC (kW)',
    'Feasibility Status', 'Remarks',
  ]);
  bh.eachCell((c) => {
    c.fill = purpleHeader; c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  opexBldgs.forEach((b, idx) => {
    const isSpecBldg = b.feasibilityCategory === 'opex_clustered' || (b.dcKwp > 0 && b.dcKwp < a.opex_threshold_kwp);
    const r = ws3.addRow([
      idx + 1,
      b.division,
      b.siteName,
      b.building.building_name,
      b.isTinShed ? `${b.building.roof_type} (conditional)` : b.building.roof_type,
      b.totalUsableAreaSqft,
      panelLabelOf(b.effectiveAssumptions.panel_watt, b.effectiveAssumptions.panel_brand, b.effectiveAssumptions.panel_model, b.effectiveAssumptions.panel_label),
      b.totalPanels,
      b.dcKwp,
      b.acKw,
      b.feasibilityLabel,
      isSpecBldg ? 'Included under Special Consideration — strategically viable rooftop with strong solar yield potential' : '',
    ]);
    r.eachCell((c, col) => {
      c.border = thinBorder;
      c.font = { name: 'Calibri', size: 9 };
      if (col === 5 && b.isTinShed) c.fill = warnFill;
      if (col === 12 && isSpecBldg) c.fill = warnFill;
    });
  });

  ws3.addRow([]);
  const capSecBanner = ws3.addRow([`2. CAPEX Recommended Facilities — Not Viable Under OPEX Model (${capexBldgs.length} buildings)`]);
  ws3.mergeCells(capSecBanner.number, 1, capSecBanner.number, 12);
  capSecBanner.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  capSecBanner.getCell(1).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };

  const capNoteRow = ws3.addRow([
    capexBldgs.length > 0
      ? `While the ${capexBldgs.length} facility(ies) below fall under the ${a.opex_threshold_kwp} kWp OPEX viability threshold—where fixed mobilization, metering, and 25-year O&M overheads prevent attractive third-party investor returns—these rooftops remain technically viable for clean energy generation and are recommended under direct CAPEX (Turnkey EPC).`
      : `All ${summary.totalBuildings} evaluated facility roof(s) qualified for OPEX feasibility; no CAPEX-only buildings were identified.`,
  ]);
  ws3.mergeCells(capNoteRow.number, 1, capNoteRow.number, 12);
  capNoteRow.getCell(1).font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };
  capNoteRow.getCell(1).fill = subFill;
  capNoteRow.getCell(1).alignment = { wrapText: true, vertical: 'middle' };
  capNoteRow.height = 28;

  if (capexBldgs.length > 0) {
    const ch = ws3.addRow([
      'S/N', 'Division', 'Site / Campus', 'Building / Facility', 'Roof Type',
      'Usable Area (sq ft)', 'Selected Panel', 'Panels', 'DC (kWp)', 'AC (kW)',
      'Recommendation', 'Remarks',
    ]);
    ch.eachCell((c) => {
      c.fill = purpleHeader; c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder;
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    capexBldgs.forEach((b, idx) => {
      const r = ws3.addRow([
        idx + 1,
        b.division,
        b.siteName,
        b.building.building_name,
        b.isTinShed ? `${b.building.roof_type} (conditional)` : b.building.roof_type,
        b.totalUsableAreaSqft,
        panelLabelOf(b.effectiveAssumptions.panel_watt, b.effectiveAssumptions.panel_brand, b.effectiveAssumptions.panel_model, b.effectiveAssumptions.panel_label),
        b.totalPanels,
        b.dcKwp,
        b.acKw,
        'CAPEX Suggested (OPEX Not Feasible)',
        b.building.data_status === 'Not suitable'
          ? 'Direct CAPEX EPC / roof remediation review recommended (OPEX not feasible)'
          : `CAPEX EPC recommended (<${a.opex_threshold_kwp} kWp; OPEX not commercially viable)`,
      ]);
      r.eachCell((c, col) => {
        c.border = thinBorder;
        c.font = { name: 'Calibri', size: 9 };
        if (col === 5 && b.isTinShed) c.fill = warnFill;
      });
    });
  }

  if (hqThreshKw && hqThreshKw > 0) {
    ws3.addRow([]);
    const hqBldgCount = summary.buildings.filter((b) => b.dcKwp > 0 && b.dcKwp <= hqThreshKw).length;
    const hqNoteText =
      (sec?.hqCombinedBillingNote || '').trim() ||
      `Centralized Head Office (HQ) Billing Note: Facilities below ${hqThreshKw} kWp (${hqBldgCount} evaluated building(s) in this schedule) can also be brought under commercial OPEX viability if electricity billing and energy settlement across all sites are consolidated through the client's Head Office (HQ) centralized billing framework.`;
    const hqRow = ws3.addRow([hqNoteText]);
    ws3.mergeCells(hqRow.number, 1, hqRow.number, 12);
    hqRow.getCell(1).font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF0F4C2F' } };
    hqRow.getCell(1).fill = totalFill;
    hqRow.getCell(1).border = thinBorder;
    hqRow.getCell(1).alignment = { wrapText: true, vertical: 'middle' };
    hqRow.height = 30;
  }

  // ---------- SHEET 4: 25-Year Generation & Commercial Ladder ----------
  const ws4 = wb.addWorksheet('25-Yr Yield & Commercial');
  ws4.columns = [{ width: 8 }, { width: 18 }, { width: 14 }, { width: 18 }, { width: 18 }, { width: 14 }];
  ws4.mergeCells('A1:F1');
  const s4t = ws4.getCell('A1');
  s4t.value = `25-YEAR GENERATION & TARIFF LADDER — ${project.title}`;
  s4t.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  s4t.fill = greenHeader;
  const yHead = ws4.addRow(['Year', 'Generation (kWh)', 'Tariff (BDT)', 'Energy Charge (BDT)', 'Cumulative (BDT Cr)', 'CO2 Offset (t)']);
  yHead.eachCell((c) => {
    c.fill = greenHeader; c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder;
  });
  for (const yr of summary.projection25Yr) {
    const r = ws4.addRow([yr.year, yr.generationKwh, yr.tariffBdt, yr.energyChargeBdt, yr.cumulativeCroreBdt, yr.co2Tonnes]);
    r.eachCell((c) => { c.border = thinBorder; c.font = { name: 'Calibri', size: 9.5 }; });
  }
  const yTot = ws4.addRow([
    'Total',
    summary.year25GenKwh,
    summary.projection25Yr.length ? Math.round((summary.projection25Yr.reduce((s, x) => s + x.tariffBdt, 0) / 25) * 100) / 100 : 0,
    summary.projection25Yr.reduce((s, x) => s + x.energyChargeBdt, 0),
    summary.projection25Yr[24]?.cumulativeCroreBdt ?? 0,
    summary.year25Co2Tonnes,
  ]);
  yTot.eachCell((c) => { c.fill = totalFill; c.font = { name: 'Calibri', size: 9.5, bold: true }; c.border = thinBorder; });

  if (showCapex) {
    ws4.addRow([]);
    const capBanner = ws4.addRow(['Indicative CAPEX vs OPEX Comparison (Enabled by User)']);
    ws4.mergeCells(capBanner.number, 1, capBanner.number, 6);
    capBanner.getCell(1).fill = purpleHeader;
    capBanner.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    const capexEstCrore = (summary.totalDcKwp * 45000) / 10_000_000;
    const ch = ws4.addRow(['Metric', 'CAPEX Model', 'OPEX Model', '', '', '']);
    ws4.mergeCells(ch.number, 3, ch.number, 6);
    ch.eachCell((c) => { c.fill = greenHeader; c.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder; });
    const cRows = [
      ['Approx. Initial Investment', `BDT ${capexEstCrore.toFixed(2)} Cr (client funded)`, 'Nil (investor funded)'],
      ['25-Year O&M & Insurance', 'Borne by client (~2.5% of CAPEX/yr)', 'Included in solar tariff'],
      ['Ownership', 'Immediate client ownership', 'Transfer at end of PPA term'],
    ];
    for (const [m, cVal, oVal] of cRows) {
      const r = ws4.addRow([m, cVal, oVal, '', '', '']);
      ws4.mergeCells(r.number, 3, r.number, 6);
      r.eachCell((c) => { c.border = thinBorder; c.font = { name: 'Calibri', size: 9 }; });
    }
  }

  // ---------- SHEET 5 (OPTIONAL): EMS & Battery Sizing — ONLY when explicitly enabled ----------
  if (showBattery) {
    const ws5 = wb.addWorksheet('EMS & Battery Sizing');
    ws5.columns = [{ width: 6 }, { width: 16 }, { width: 24 }, { width: 14 }, { width: 34 }, { width: 14 }, { width: 14 }];
    ws5.mergeCells('A1:G1');
    const s5t = ws5.getCell('A1');
    s5t.value = `RECOMMENDED EMS / BATTERY SIZING (Tk ${pol.batteryRate.toFixed(2)}/kWh Export Incentive) — ${project.title}`;
    s5t.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
    s5t.fill = greenHeader;
    const eHead = ws5.addRow(['SN', 'Division', 'Site / Location', 'AC Cap (kW)', 'Recommended EMS / Battery', 'Units', 'Storage (kWh)']);
    eHead.eachCell((c) => {
      c.fill = greenHeader; c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder;
    });
    summary.sites.forEach((s, i) => {
      const r = ws5.addRow([i + 1, s.division, s.site.site_name, s.acKw, s.emsSizing.label, s.emsSizing.units, s.emsSizing.totalKwh]);
      r.eachCell((c) => { c.border = thinBorder; c.font = { name: 'Calibri', size: 9.5 }; });
    });
    const eTot = ws5.addRow(['', 'Total', `${summary.totalSites} sites`, summary.totalAcKw, `${summary.emsTotalUnits} planning units (${summary.emsTotalKw} kW)`, summary.emsTotalUnits, summary.emsTotalKwh]);
    eTot.eachCell((c) => { c.fill = totalFill; c.font = { name: 'Calibri', size: 9.5, bold: true }; c.border = thinBorder; });
  }

  // ---------- SHEET 6: Site Progress Tracker ----------
  const ws6 = wb.addWorksheet('Site Progress Tracker');
  ws6.columns = [
    { width: 10 }, { width: 22 }, { width: 16 }, { width: 14 },
    { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 12 },
  ];
  ws6.mergeCells('A1:J1');
  const s6t = ws6.getCell('A1');
  s6t.value = `SITE PROGRESS TRACKER & MAINTENANCE LOG SUMMARY — ${project.title}`;
  s6t.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  s6t.fill = greenHeader;
  const finalStageCol =
    project.solar_type === 'CAPEX'
      ? '5. Handover'
      : project.solar_type === 'BOTH'
        ? '5. COD / Handover'
        : '5. COD';
  const spHead = ws6.addRow([
    'Site Code', 'Site Name', 'Division', 'DC / AC',
    '1. Physical Insp.', '2. Design & Drawing', '3. BOQ', '4. Execution', finalStageCol, 'O&M Logs',
  ]);
  spHead.eachCell((c) => {
    c.fill = greenHeader; c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } }; c.border = thinBorder;
  });
  for (const s of summary.sites) {
    const r = ws6.addRow([
      s.site.site_code,
      s.site.site_name,
      s.division,
      `${s.dcKwp.toFixed(1)} kWp / ${s.acKw} kW`,
      ...s.stages.map((st) => st.status),
      s.maintenanceLogs.length,
    ]);
    r.eachCell((c) => { c.border = thinBorder; c.font = { name: 'Calibri', size: 9 }; });
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

// =========================================================================
// 2. FIXED-FORMAT TECHNICAL FEASIBILITY REPORT (.pdf)
//    Matches Ansar_VDP_Corrected_Feasibility_Report_v4.pdf (Sections 1-10)
// =========================================================================
export async function generateSolarFeasibilityPdf(input: SolarReportInput): Promise<Buffer> {
  const { project, sites, buildings, progressRows, policyRule, reportDraft } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type);
  const a = summary.assumptions;
  const pol = getEffectivePolicy(policyRule);
  const cfg = reportDraft?.config || null;
  const sec = reportDraft?.sections || null;

  const reportModel = cfg?.reportModel || (a.include_battery_in_report ? 'HYBRID_BATTERY' : a.include_capex_in_report ? 'OPEX_CAPEX_COMPARISON' : String(project.solar_type || '').toUpperCase() === 'CAPEX' ? 'CAPEX_ONLY' : 'OPEX_ONLY');
  const showBattery = cfg ? cfg.includeBattery : a.include_battery_in_report === true;
  const showCapex = cfg ? cfg.includeCapexComparison : a.include_capex_in_report === true;
  const showTinShed = cfg ? cfg.includeTinShedPolicy : true;
  const showCoastal = cfg ? cfg.includeCoastalCorrosion : true;
  const showFin25 = cfg ? cfg.includeFinancial25Yr : true;
  const showSchedule = cfg ? cfg.includeAcceleratedSchedule : true;
  const hqRaw = cfg ? cfg.hqCombinedBillingThresholdKw : a.hq_combined_billing_below_kw;
  const hqThreshKw = hqRaw && Number(hqRaw) > 0 ? Math.round(Number(hqRaw) * 100) / 100 : null;

  const defaultPanelName = panelLabelOf(a.panel_watt, a.panel_brand, a.panel_model, a.panel_label);
  const refCode = safePdfText(cfg?.reportRef || project.report_ref || `${project.project_code}/TFR/${new Date().getFullYear()}`);
  const issueDate = safePdfText(cfg?.issueDate || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }));
  const preparedFor = safePdfText(cfg?.preparedFor || a.prepared_for || project.client_name || project.title);
  const preparedBy = safePdfText(cfg?.preparedBy || a.prepared_by || FILE_AUTHOR_METADATA);
  const y1Tariff = cfg?.year1TariffBdt ?? a.tariff_year1_bdt;
  const tariffStep = cfg?.tariffStepBdtPer3Yr ?? 0.5;
  const discountRate = cfg?.discountRatePct ?? 12;
  const selfPct = cfg?.selfConsumptionPct ?? 40;
  const expPct = cfg?.exportPct ?? 60;
  const expRate = cfg?.exportIncentiveRateBdt ?? pol.batteryRate;
  const ladder = buildCustom25YrLadder(summary.year1GenKwh, a.degradation_pct, a.emission_factor, y1Tariff, tariffStep, discountRate);

  const modelSubtitle =
    sec?.subtitle ||
    (reportModel === 'CAPEX_ONLY'
      ? 'Grid-Tied Rooftop Solar PV Programme under the CAPEX (EPC) Model'
      : reportModel === 'HYBRID_BATTERY'
        ? 'Grid-Tied Hybrid Rooftop Solar PV & Battery Energy Storage Programme'
        : reportModel === 'OPEX_CAPEX_COMPARISON'
          ? 'Grid-Tied Rooftop Solar PV Programme (OPEX vs CAPEX Evaluation)'
          : 'Grid-Tied Rooftop Solar PV Programme under the OPEX Model');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(safePdfText(`Technical Feasibility Report - ${project.title}`));
  pdfDoc.setAuthor(preparedBy);
  pdfDoc.setCreator(safePdfText(cfg?.companyName || preparedBy));
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const W = 595.28;
  const H = 841.89;
  const M = 42;
  const CW = W - M * 2;
  const C_GREEN = rgb(0.059, 0.298, 0.184);
  const C_GREEN_LIGHT = rgb(0.91, 0.95, 0.925);
  const C_GOLD = rgb(0.71, 0.45, 0.04);
  const C_DARK = rgb(0.09, 0.12, 0.15);
  const C_MUTED = rgb(0.35, 0.4, 0.46);
  const C_BORDER = rgb(0.76, 0.81, 0.78);
  const C_ROW_ALT = rgb(0.96, 0.98, 0.97);
  const C_WARN_BG = rgb(1, 0.96, 0.85);
  const C_ALERT_BG = rgb(0.99, 0.91, 0.91);

  const pages: PDFPage[] = [];
  let page: PDFPage = pdfDoc.addPage([W, H]);
  pages.push(page);
  let y = H - M;

  const newPage = (withHeader = true) => {
    page = pdfDoc.addPage([W, H]);
    pages.push(page);
    y = H - M;
    if (withHeader) {
      const hdrRight = safePdfText(`${project.title} - Technical Feasibility Report`);
      page.drawText(hdrRight, { x: W - M - font.widthOfTextAtSize(hdrRight, 7.6), y: H - 24, size: 7.6, font, color: C_MUTED });
      page.drawText(safePdfText(`Confidential | ${refCode}`), { x: M, y: H - 24, size: 7.6, font, color: C_MUTED });
      page.drawLine({ start: { x: M, y: H - 29 }, end: { x: W - M, y: H - 29 }, thickness: 0.6, color: C_BORDER });
      y = H - 46;
    }
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 50) newPage(true);
  };

  const drawHeading = (text: string) => {
    ensureSpace(34);
    page.drawText(safePdfText(text), { x: M, y: y - 13, size: 12.2, font: fontBold, color: C_GREEN });
    page.drawLine({ start: { x: M, y: y - 18 }, end: { x: W - M, y: y - 18 }, thickness: 1.2, color: C_GREEN });
    y -= 27;
  };

  const drawSubHeading = (text: string) => {
    ensureSpace(22);
    page.drawText(safePdfText(text), { x: M, y: y - 10, size: 9.8, font: fontBold, color: C_DARK });
    y -= 16;
  };

  const drawPara = (text: string, size = 9.0, leading = 12.8, color = C_DARK) => {
    if (!text || !text.trim()) return;
    const lines = wrapText(text, font, size, CW);
    for (const ln of lines) {
      ensureSpace(leading + 3);
      page.drawText(ln, { x: M, y: y - size, size, font, color });
      y -= leading;
    }
    y -= 4;
  };

  const drawBullet = (text: string, size = 8.8) => {
    if (!text || !text.trim()) return;
    const lines = wrapText(text, font, size, CW - 14);
    for (let i = 0; i < lines.length; i++) {
      ensureSpace(12.5);
      if (i === 0) page.drawText('-', { x: M + 4, y: y - size, size, font: fontBold, color: C_GREEN });
      page.drawText(lines[i], { x: M + 14, y: y - size, size, font, color: C_DARK });
      y -= 12.2;
    }
    y -= 2;
  };

  const drawTable = (
    headers: string[],
    colWidths: number[],
    rows: string[][],
    opts?: { fontSize?: number; rowHighlight?: (idx: number) => 'warn' | 'alert' | 'total' | null }
  ) => {
    const fSize = opts?.fontSize ?? 7.7;
    const lineH = fSize + 2.6;
    const padX = 4;
    const padY = 3.2;

    const drawHeaderRow = () => {
      let maxL = 1;
      const wrapped = headers.map((h, i) => {
        const ls = wrapText(h, fontBold, fSize, colWidths[i] - padX * 2);
        maxL = Math.max(maxL, ls.length);
        return ls;
      });
      const rh = maxL * lineH + padY * 2;
      ensureSpace(rh + 14);
      page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, color: C_GREEN });
      let x = M;
      for (let i = 0; i < headers.length; i++) {
        wrapped[i].forEach((ln, li) => {
          page.drawText(ln, { x: x + padX, y: y - padY - fSize - li * lineH, size: fSize, font: fontBold, color: rgb(1, 1, 1) });
        });
        x += colWidths[i];
      }
      y -= rh;
    };

    drawHeaderRow();
    rows.forEach((row, rIdx) => {
      let maxL = 1;
      const hl = opts?.rowHighlight?.(rIdx) || null;
      const f = hl === 'total' ? fontBold : font;
      const wrapped = row.map((val, i) => {
        const ls = wrapText(val, f, fSize, colWidths[i] - padX * 2);
        maxL = Math.max(maxL, ls.length);
        return ls;
      });
      const rh = maxL * lineH + padY * 2;
      if (y - rh < 48) {
        newPage(true);
        drawHeaderRow();
      }
      const bg = hl === 'total' ? C_GREEN_LIGHT : hl === 'alert' ? C_ALERT_BG : hl === 'warn' ? C_WARN_BG : rIdx % 2 === 1 ? C_ROW_ALT : rgb(1, 1, 1);
      page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, color: bg, borderColor: C_BORDER, borderWidth: 0.4 });
      let x = M;
      for (let i = 0; i < row.length; i++) {
        wrapped[i].forEach((ln, li) => {
          page.drawText(ln, { x: x + padX, y: y - padY - fSize - li * lineH, size: fSize, font: f, color: C_DARK });
        });
        if (i < row.length - 1) {
          page.drawLine({ start: { x: x + colWidths[i], y }, end: { x: x + colWidths[i], y: y - rh }, thickness: 0.35, color: C_BORDER });
        }
        x += colWidths[i];
      }
      y -= rh;
    });
    y -= 8;
  };

  // ==================== COVER PAGE ====================
  const brandHdr = safePdfText(cfg?.companyName || preparedBy.split(',')[0] || 'SOLAR ENGINEERING & ADVISORY TEAM');
  page.drawText(brandHdr, { x: (W - fontBold.widthOfTextAtSize(brandHdr, 13)) / 2, y: H - 62, size: 13, font: fontBold, color: C_GREEN });
  page.drawLine({ start: { x: M, y: H - 72 }, end: { x: W - M, y: H - 72 }, thickness: 2, color: C_GREEN });
  page.drawLine({ start: { x: M, y: H - 76 }, end: { x: W - M, y: H - 76 }, thickness: 0.8, color: C_GOLD });

  const titleTxt = 'TECHNICAL FEASIBILITY REPORT';
  page.drawText(titleTxt, { x: (W - fontBold.widthOfTextAtSize(titleTxt, 21)) / 2, y: H - 140, size: 21, font: fontBold, color: C_DARK });
  const subLines = wrapText(modelSubtitle, fontItalic, 10.2, CW - 20);
  subLines.forEach((ln, idx) => {
    page.drawText(ln, { x: (W - fontItalic.widthOfTextAtSize(ln, 10.2)) / 2, y: H - 164 - idx * 14, size: 10.2, font: fontItalic, color: C_MUTED });
  });

  const projLines = wrapText(project.title, fontBold, 15.5, CW);
  projLines.forEach((ln, idx) => {
    page.drawText(ln, { x: (W - fontBold.widthOfTextAtSize(ln, 15.5)) / 2, y: H - 200 - idx * 20, size: 15.5, font: fontBold, color: C_GREEN });
  });

  const scopeSub = `${summary.totalSites} Surveyed Location(s) | ${summary.totalBuildings} Building(s) across ${summary.divisions.length} Division(s)`;
  page.drawText(scopeSub, { x: (W - font.widthOfTextAtSize(scopeSub, 9.2)) / 2, y: H - 238, size: 9.2, font, color: C_MUTED });

  // Cover 6-KPI Green Strip matching Ansar & VDP reference PDF
  y = H - 266;
  const kpiCards = [
    [`${formatBDNumber(summary.totalDcKwp, 1)} kWp`, 'Cumulative DC'],
    [`${summary.totalSites}`, 'Surveyed Sites'],
    [`${formatBDNumber(summary.totalPanels)}`, 'Total Panels'],
    [`${formatBDNumber(summary.totalAcKw)} kW`, 'Indicative AC'],
    [`${(summary.year1GenKwh / 1_000_000).toFixed(2)} GWh`, 'Year-1 Gen.'],
    [`${summary.opexSitesCount + summary.clusteredSitesCount}/${summary.totalSites}`, 'Viable Sites'],
  ];
  const kw = CW / kpiCards.length;
  page.drawRectangle({ x: M, y: y - 48, width: CW, height: 48, color: C_GREEN_LIGHT, borderColor: C_GREEN, borderWidth: 1 });
  kpiCards.forEach(([val, lbl], i) => {
    const cx = M + i * kw;
    if (i > 0) page.drawLine({ start: { x: cx, y }, end: { x: cx, y: y - 48 }, thickness: 0.5, color: C_BORDER });
    const vw = fontBold.widthOfTextAtSize(val, 10.6);
    const lw = font.widthOfTextAtSize(lbl, 7.0);
    page.drawText(val, { x: cx + (kw - vw) / 2, y: y - 22, size: 10.6, font: fontBold, color: C_GREEN });
    page.drawText(lbl, { x: cx + (kw - lw) / 2, y: y - 37, size: 7.0, font, color: C_MUTED });
  });
  y -= 78;

  const pdfDocControlRows: string[][] = [
    ['Report title', `Technical Feasibility Report - ${project.title}`],
    ['Prepared for', `${preparedFor}${cfg?.clientAddress ? `, ${cfg.clientAddress}` : ''}`],
    ['Prepared by', preparedBy],
    ...(cfg?.authorTeamName ? [['Engineering team', cfg.authorTeamName]] : []),
    ...((cfg?.companyPhone || cfg?.companyEmail)
      ? [['Company contact', [cfg.companyPhone ? `Tel: ${cfg.companyPhone}` : '', cfg.companyEmail || ''].filter(Boolean).join(' | ')]]
      : []),
    ...(cfg?.companyRegNo ? [['Reg. / Trade License', cfg.companyRegNo]] : []),
    ['Basis of Engagement', cfg?.basisOfEngagement || `Engagement with ${cfg?.companyName || preparedBy.split(',')[0] || 'Engineering Team'} - Feasibility Study`],
    ['Data source', cfg?.dataSourceNote || `Survey Schedule (${summary.totalSites} site(s), ${summary.totalBuildings} bldg(s))`],
    ['Selected Solar Module', `${defaultPanelName} (${a.panel_watt}W | ${a.panel_length_ft} ft x ${a.panel_width_in} in)`],
    ['Report reference', refCode],
    ['Date of issue', issueDate],
    ['Classification', cfg?.classification || 'Confidential - addressee and its professional advisers only'],
    ['Revision status', sec?.revisionStatus || 'Technical planning issue based on physical survey & panel-count verification.'],
  ];
  drawTable(
    ['Document Control', 'Details'],
    [145, CW - 145],
    pdfDocControlRows,
    { fontSize: 8.3 }
  );

  // ==================== SECTION 1: EXECUTIVE SUMMARY ====================
  newPage(true);
  drawHeading('1. Executive Summary');
  drawPara(
    sec?.executiveSummary ||
      `This Technical Feasibility Report presents a consolidated rooftop solar PV assessment for ${project.title}, covering ${summary.totalSites} surveyed site(s) and ${summary.totalBuildings} building(s) across ${summary.divisions.length} division(s). All capacities derive from actual panel-wise count (${formatBDNumber(summary.totalPanels)} x ${a.panel_watt}W) totaling ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC (DC:AC ${a.dc_ac_ratio}).`
  );
  drawSubHeading('1.1 Principal Findings');
  const findingsList = sec?.principalFindings?.length
    ? sec.principalFindings
    : [
        `Total Usable Roof Area: ${formatBDNumber(summary.totalUsableAreaSqft, 2)} sq ft across ${summary.totalBuildings} building(s).`,
        `Installed PV Array: ${formatBDNumber(summary.totalPanels)} modules = ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC.`,
        `Expected Generation: ${formatBDNumber(summary.year1GenKwh)} kWh in Year-1 (${formatBDNumber(summary.year1Co2Tonnes, 1)} t CO2/yr).`,
        `25-Year Cumulative Output: ${formatBDNumber(summary.year25GenKwh)} kWh displacing ${formatBDNumber(summary.year25Co2Tonnes, 1)} t CO2.`,
      ];
  findingsList.forEach((f) => drawBullet(f, 8.6));

  ensureSpace(44);
  const recText = `Recommendation: ${sec?.recommendationBox || `Proceed to detailed engineering design and procurement for ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC (${formatBDNumber(summary.totalPanels)} panels).`}`;
  const recLines = wrapText(recText, font, 8.6, CW - 18);
  const recH = recLines.length * 12 + 14;
  page.drawRectangle({ x: M, y: y - recH, width: CW, height: recH, color: C_GREEN_LIGHT, borderColor: C_GREEN, borderWidth: 1.2 });
  recLines.forEach((ln, i) => {
    page.drawText(ln, { x: M + 9, y: y - 14 - i * 12, size: 8.6, font: i === 0 ? fontBold : font, color: C_DARK });
  });
  y -= recH + 12;

  // ==================== SECTION 2: BACKGROUND & SCOPE ====================
  drawHeading('2. Background and Scope of Work');
  if (sec?.contractualBasis) {
    drawSubHeading('2.1 Contractual Basis');
    drawPara(sec.contractualBasis, 8.6, 12);
  }
  drawSubHeading('2.2 Scope of This Report');
  if (sec?.scopeNarrative) drawPara(sec.scopeNarrative, 8.6, 12);
  drawTable(
    ['Included in this Feasibility Study', 'Addressed Separately (Detailed Design)'],
    [CW / 2, CW / 2],
    [
      ['Physical roof block survey & dynamic usable area', 'Licensed structural load certification per building'],
      ['Panel-wise auto count & preliminary 2D layout', 'Final IFC structural, mounting & civil drawings'],
      ['Unified DC (kWp), AC (kW) & MCCB/cable screening', 'Final electrical SLD, earthing & protection study'],
      ['Site viability screening & capacity schedule', 'Utility net-metering filing & financial close'],
      [showBattery ? '25-year energy yield & EMS/battery sizing' : '25-year energy yield & grid-tied solar generation', 'Site security & O&M execution SOP'],
    ],
    { fontSize: 7.8 }
  );
  if (sec?.basisOfInfo) {
    drawSubHeading('2.3 Basis of Information');
    drawPara(sec.basisOfInfo, 8.6, 12);
  }

  // ==================== SECTION 3: METHODOLOGY ====================
  drawHeading('3. Assessment Methodology');
  if (sec?.methodologyOverview) drawPara(sec.methodologyOverview, 8.6, 12);
  drawTable(
    ['S/N', 'Stage', 'Method Applied', 'Output'],
    [28, 86, CW - 230, 116],
    [
      ['1', 'Field survey', 'Physical measurement of each roof block, GPS fixing & electrical DB record', 'Roof register by block'],
      ['2', 'Structural screen', 'Concrete vs tin-shed/mixed classification; conditional tin-shed flagged', 'Qualified roof area'],
      ['3', 'Array capacity', `Exact layout with ${defaultPanelName} (${a.panel_length_ft} ft x ${a.panel_width_in} in, ${a.row_gap_ft} ft gap)`, 'Exact panels & DC kWp'],
      ['4', 'Site viability', `${a.opex_threshold_kwp} kWp economic benchmark with bundling/clustering`, 'Phase-1 site list'],
      ['5', 'Inverter coupling', `DC:AC ratio ${a.dc_ac_ratio}, rounded to nearest whole kW`, 'AC capacity per site'],
    ],
    { fontSize: 7.6 }
  );
  if (sec?.packingDensityNote) {
    drawSubHeading('3.1 Packing Density');
    drawPara(sec.packingDensityNote, 8.5, 11.8);
  }
  if (showTinShed) {
    drawSubHeading('3.2 Conditional Treatment of Tin-Shed Roofing');
    drawPara(sec?.tinShedPolicy || TIN_SHED_WARNING, 8.5, 11.8);
  }
  if (sec?.viabilityThresholdNote) {
    drawSubHeading('3.3 Site Viability Threshold');
    drawPara(sec.viabilityThresholdNote, 8.5, 11.8);
  }
  if (sec?.dcAcCouplingNote) {
    drawSubHeading('3.4 DC to AC Coupling');
    drawPara(sec.dcAcCouplingNote, 8.5, 11.8);
  }

  // ==================== SECTION 4: PORTFOLIO CAPACITY RESULTS ====================
  drawHeading('4. Portfolio Capacity Results');
  drawSubHeading('4.1 Distribution by Division');
  drawTable(
    ['Division', 'Sites', 'Buildings', 'Area (sq ft)', 'Panels', 'DC (kWp)', 'AC (kW)', 'Share %'],
    [110, 40, 52, 92, 54, 62, 52, CW - 462],
    [
      ...summary.divisions.map((d) => [d.division, String(d.sitesCount), String(d.buildingsCount), formatBDNumber(d.totalUsableAreaSqft, 0), formatBDNumber(d.totalPanels), formatBDNumber(d.dcKwp, 2), formatBDNumber(d.acKw), `${d.sharePct}%`]),
      ['Total', String(summary.totalSites), String(summary.totalBuildings), formatBDNumber(summary.totalUsableAreaSqft, 0), formatBDNumber(summary.totalPanels), formatBDNumber(summary.totalDcKwp, 2), formatBDNumber(summary.totalAcKw), '100%'],
    ],
    { fontSize: 7.7, rowHighlight: (idx) => (idx === summary.divisions.length ? 'total' : null) }
  );

  drawSubHeading('4.2 Capacity Schedule & Portfolio Feasibility Classification');
  {
    const opexSites = summary.sites.filter((s) => s.siteFeasibilityCategory === 'opex' || s.siteFeasibilityCategory === 'opex_clustered');
    const capexSites = summary.sites.filter((s) => s.siteFeasibilityCategory === 'capex' || s.siteFeasibilityCategory === 'not_suitable');
    const isSpecialSite = (s: (typeof summary.sites)[number]) =>
      s.siteFeasibilityCategory === 'opex_clustered' || (s.dcKwp > 0 && s.dcKwp < a.opex_threshold_kwp);
    const specialSiteCount = opexSites.filter(isSpecialSite).length;

    drawPara(
      `Portfolio Screening Outcome: Out of ${summary.totalSites} evaluated site(s) (${summary.totalBuildings} building(s)) across the full project portfolio, ${opexSites.length} site(s) are OPEX feasible${specialSiteCount > 0 ? ` (including ${specialSiteCount} accepted under Special Consideration below ${a.opex_threshold_kwp} kWp)` : ''}, while ${capexSites.length} smaller-capacity site(s) are not commercially viable under the OPEX model and are recommended for direct CAPEX implementation.`,
      8.4,
      11.6
    );

    drawSubHeading(`4.2.1 OPEX Feasible Sites & Facilities (${opexSites.length} site(s))`);
    const opexArea = opexSites.reduce((acc, s) => acc + s.totalUsableAreaSqft, 0);
    const opexPanels = opexSites.reduce((acc, s) => acc + s.totalPanels, 0);
    const opexDc = opexSites.reduce((acc, s) => acc + s.dcKwp, 0);
    const opexAc = opexSites.reduce((acc, s) => acc + s.acKw, 0);
    drawTable(
      ['SN', 'Division', 'Site Name', 'Bldgs', 'Panel', 'Area (ft2)', 'Panels', 'DC / AC', 'Model', 'Remarks'],
      [20, 48, 86, 36, 44, 48, 34, 52, 48, CW - 416],
      [
        ...(opexSites.length > 0
          ? opexSites.map((s, i) => {
              const spec = isSpecialSite(s);
              return [
                String(i + 1),
                s.division,
                s.site.site_name,
                `${s.buildings.length} (${s.feasibleCount}/${s.notFeasibleCount})`,
                `${s.effectiveAssumptions.panel_watt}W`,
                formatBDNumber(s.totalUsableAreaSqft, 0),
                s.totalPanels > 0 ? formatBDNumber(s.totalPanels) : 'Est.',
                `${formatBDNumber(s.dcKwp, 1)} / ${formatBDNumber(s.acKw)}`,
                spec ? 'OPEX (Special)' : 'OPEX',
                spec ? 'Included under Special Consideration — viable strategic rooftop' : '',
              ];
            })
          : [['-', '-', 'No OPEX-threshold sites in current portfolio', '-', '-', '-', '-', '-', '-', '']]),
        [
          '',
          'OPEX TOTAL',
          `${opexSites.length} site(s)`,
          String(opexSites.reduce((acc, s) => acc + s.buildings.length, 0)),
          `${a.panel_watt}W`,
          formatBDNumber(opexArea, 0),
          formatBDNumber(opexPanels),
          `${formatBDNumber(opexDc, 1)} / ${formatBDNumber(opexAc)}`,
          '',
          '',
        ],
      ],
      {
        fontSize: 6.7,
        rowHighlight: (idx) => {
          if (idx === (opexSites.length > 0 ? opexSites.length : 1)) return 'total';
          const s = opexSites[idx];
          return s && (s.hasTinShed || isSpecialSite(s)) ? 'warn' : null;
        },
      }
    );

    drawSubHeading(`4.2.2 CAPEX Recommended Sites — OPEX Model Not Feasible (${capexSites.length} site(s))`);
    if (capexSites.length > 0) {
      drawPara(
        `Why CAPEX Is Recommended: While the ${capexSites.length} facility(ies) listed below fall below the ${a.opex_threshold_kwp} kWp viability threshold (or require customized site scope) where fixed project mobilization, net-metering, and 25-year O&M overheads make third-party OPEX financing unviable, their rooftops remain technically suited for solar power. Direct CAPEX (client-funded turnkey EPC) procurement is positively recommended to secure immediate asset ownership and clean energy savings.`,
        8.4,
        11.6
      );
      const capArea = capexSites.reduce((acc, s) => acc + s.totalUsableAreaSqft, 0);
      const capPanels = capexSites.reduce((acc, s) => acc + s.totalPanels, 0);
      const capDc = capexSites.reduce((acc, s) => acc + s.dcKwp, 0);
      const capAc = capexSites.reduce((acc, s) => acc + s.acKw, 0);
      drawTable(
        ['SN', 'Division', 'Site Name', 'Bldgs', 'Panel', 'Area (ft2)', 'Panels', 'DC / AC', 'Model', 'Remarks'],
        [20, 48, 86, 36, 44, 48, 34, 52, 52, CW - 420],
        [
          ...capexSites.map((s, i) => [
            String(i + 1),
            s.division,
            s.site.site_name,
            `${s.buildings.length} (${s.feasibleCount}/${s.notFeasibleCount})`,
            `${s.effectiveAssumptions.panel_watt}W`,
            formatBDNumber(s.totalUsableAreaSqft, 0),
            s.totalPanels > 0 ? formatBDNumber(s.totalPanels) : 'Est.',
            `${formatBDNumber(s.dcKwp, 1)} / ${formatBDNumber(s.acKw)}`,
            'CAPEX Suggested',
            `CAPEX EPC recommended (OPEX not feasible)${s.notFeasibleReasonsSummary ? ` — ${s.notFeasibleReasonsSummary}` : ''}`,
          ]),
          [
            '',
            'CAPEX TOTAL',
            `${capexSites.length} site(s)`,
            String(capexSites.reduce((acc, s) => acc + s.buildings.length, 0)),
            `${a.panel_watt}W`,
            formatBDNumber(capArea, 0),
            formatBDNumber(capPanels),
            `${formatBDNumber(capDc, 1)} / ${formatBDNumber(capAc)}`,
            '',
            '',
          ],
          [
            '',
            'PORTFOLIO TOTAL',
            `${summary.totalSites} site(s)`,
            String(summary.totalBuildings),
            `${a.panel_watt}W`,
            formatBDNumber(summary.totalUsableAreaSqft, 0),
            formatBDNumber(summary.totalPanels),
            `${formatBDNumber(summary.totalDcKwp, 1)} / ${formatBDNumber(summary.totalAcKw)}`,
            '',
            'All Studied Facilities',
          ],
        ],
        {
          fontSize: 6.7,
          rowHighlight: (idx) => (idx >= capexSites.length ? 'total' : 'alert'),
        }
      );
    } else {
      drawPara(
        `All ${summary.totalSites} evaluated site(s) met or clustered into OPEX feasibility requirements; no sites require separate CAPEX-only implementation.`,
        8.4,
        11.6,
        C_MUTED
      );
    }
    if (hqThreshKw && hqThreshKw > 0) {
      const hqSiteCount = summary.sites.filter((s) => s.dcKwp > 0 && s.dcKwp <= hqThreshKw).length;
      const hqNoteText =
        (sec?.hqCombinedBillingNote || '').trim() ||
        `Centralized Head Office (HQ) Billing Viability: Facilities below ${hqThreshKw} kWp (${hqSiteCount} site(s) in this portfolio) classified under CAPEX or Special Consideration can also become commercially viable under the OPEX model if electricity billing and energy settlement across all sites are consolidated under ${preparedFor}'s Head Office (HQ) unified billing framework.`;
      drawSubHeading(`4.2.3 Centralized Head Office (HQ) Combined Billing Viability (<= ${hqThreshKw} kWp)`);
      drawPara(hqNoteText, 8.4, 11.6);
    }
  }

  // ==================== SECTION 5: REGULATORY & GRID INTERFACE ====================
  drawHeading(`5. Regulatory and Grid Interface (${pol.version})`);
  if (sec?.regulatoryNarrative) drawPara(sec.regulatoryNarrative, 8.6, 12);
  drawTable(
    ['Provision', 'Requirement / Effect on Project'],
    [145, CW - 145],
    [
      ['Capacity Cap', `Inverter AC rating up to ${pol.capPct}% of sanctioned load (higher via special-capacity approval)`],
      ['Single-Phase & Prepaid', `Single-phase: ${pol.singlePhase ? 'Eligible' : 'No'} | Prepaid/Smart meters: ${pol.prepaid ? 'Eligible' : 'No'}`],
      ['Mandatory Solar Circular', `New connections >= ${formatBDNumber(pol.mandatoryRoofSqft, 0)} sq ft usable roof (min. ${pol.mandatoryYears} years)`],
      ['Settlement & Deduction', `${pol.settlementCycle}; maintenance deduction: ${pol.maintDeductPct}%`],
      ['BERC Retail Benchmark', `Weighted average retail electricity tariff: BDT ${pol.bercTariff.toFixed(2)}/kWh`],
      ['Equipment Approval', pol.equipmentStd],
      ['Outstanding Dues', 'Zero unpaid utility bills at filing'],
    ],
    { fontSize: 7.6 }
  );
  if (sec?.theoreticalLoadAssumptions) {
    drawSubHeading('5.1 Theoretical Load and Approval Assumptions');
    drawPara(sec.theoreticalLoadAssumptions, 8.5, 11.8);
  }
  if (showBattery) {
    drawSubHeading(`5.2 Battery-Backed Export Incentive (Tk ${expRate.toFixed(2)}/kWh) & EMS Sizing`);
    drawPara(
      sec?.batteryIncentiveNarrative ||
        `Eligible surplus exported energy on qualifying battery-backed systems commissioned by ${cfg?.targetCodDeadline || pol.batteryCod}. Theoretical split: ${selfPct}% self-consumption / ${expPct}% export.`
    );
    drawTable(
      ['SN', 'Division', 'Site / Location', 'AC (kW)', 'Recommended EMS / Battery Units', 'Storage (kWh)'],
      [24, 80, 130, 48, CW - 344, 62],
      [
        ...summary.sites.map((s, i) => [String(i + 1), s.division, s.site.site_name, formatBDNumber(s.acKw), s.emsSizing.label, formatBDNumber(s.emsSizing.totalKwh)]),
        ['', 'Total', `${summary.totalSites} site(s)`, formatBDNumber(summary.totalAcKw), `${summary.emsTotalUnits} units (${summary.emsTotalKw} kW)`, formatBDNumber(summary.emsTotalKwh)],
      ],
      { fontSize: 7.3, rowHighlight: (idx) => (idx === summary.sites.length ? 'total' : null) }
    );
  }

  // ==================== SECTION 6: TECHNICAL DESIGN BASIS ====================
  drawHeading('6. Technical Design Basis');
  drawTable(
    ['Element', 'Specification'],
    [135, CW - 135],
    [
      ['PV Modules', `${defaultPanelName} | ${a.panel_watt} W (${a.panel_length_ft} ft x ${a.panel_width_in} in), Tier-1 SREDA-approved`],
      ['Inverters', `Grid-tied string inverters, total ${formatBDNumber(summary.totalAcKw)} kW AC (DC:AC ${a.dc_ac_ratio})`],
      ['AC Cable & MCCB Standard', `${a.cable_sizing_mode === 'legacy_excel' ? 'Legacy Excel Ratio' : 'IEC 60364-5-52'} | ${a.cable_insulation || 'XLPE'} Method ${a.cable_install_method || 'E'} @ ${a.ambient_temp_c ?? 40} deg C | Max Vd ${a.max_voltage_drop_pct ?? 1.5}% | PF ${a.pf}`],
      ['Mounting (RCC / Tin)', 'Hot-dip galvanized / anodized aluminum, 10-12 deg south tilt, BNBC wind load'],
      ['Protection & Metering', 'DC/AC SPD Type-2, isolators, earthing, bidirectional net meter + generation meter'],
      ['Row-Gap Standard', `${a.row_gap_ft} ft equal spacing; safe <=2 in shrink, max ${a.walkway_shrink_in} in`],
    ],
    { fontSize: 7.6 }
  );
  if (sec?.structuralAssessmentNote) {
    drawSubHeading('6.1 Structural Assessment');
    drawPara(sec.structuralAssessmentNote, 8.5, 11.8);
  }
  if (showCoastal && sec?.coastalCorrosionNote) {
    drawSubHeading('6.2 Corrosion and Environmental Exposure');
    drawPara(sec.coastalCorrosionNote, 8.5, 11.8);
  }

  // ==================== SECTION 7: ENERGY YIELD & 25-YR LADDER ====================
  drawHeading('7. Energy Yield and Performance Basis');
  if (sec?.yieldPerformanceNarrative) drawPara(sec.yieldPerformanceNarrative, 8.6, 12);
  if (sec?.deemedGenerationNote) drawPara(sec.deemedGenerationNote, 8.4, 11.6, C_MUTED);

  if (showFin25) {
    drawSubHeading(`7.1 Twenty-Five Year Generation & Tariff Ladder (NPV @ ${discountRate}%: BDT ${ladder.npvCr.toFixed(2)} Cr)`);
    drawTable(
      ['Year', 'Generation (kWh)', 'Tariff (BDT)', 'Energy Charge (BDT)', 'Cumul. (BDT Cr)', 'CO2 (t)'],
      [40, 98, 72, 115, 95, CW - 420],
      [
        ...ladder.rows.map((r) => [String(r.year), formatBDNumber(r.generationKwh), r.tariffBdt.toFixed(2), formatBDNumber(r.energyChargeBdt), r.cumulativeCroreBdt.toFixed(2), formatBDNumber(r.co2Tonnes, 1)]),
        ['Total', formatBDNumber(ladder.totalGenKwh), `${ladder.avgTariff.toFixed(2)} avg`, formatBDNumber(ladder.totalNominalBdt), ladder.totalNominalCr.toFixed(2), formatBDNumber(summary.year25Co2Tonnes, 1)],
      ],
      { fontSize: 7.0, rowHighlight: (idx) => (idx === ladder.rows.length ? 'total' : null) }
    );
  }

  // ==================== SECTION 8: COMMERCIAL OUTCOME ====================
  drawHeading(
    showCapex
      ? '8. Commercial Outcome & OPEX vs CAPEX Comparison'
      : reportModel === 'CAPEX_ONLY'
        ? '8. Commercial Outcome (CAPEX / EPC Basis)'
        : '8. Commercial Outcome (OPEX Basis)'
  );
  if (sec?.commercialBenchmarkNarrative) drawPara(sec.commercialBenchmarkNarrative, 8.6, 12);
  if (sec?.environmentalOutcomeNarrative) drawPara(sec.environmentalOutcomeNarrative, 8.5, 11.8);

  if (showCapex) {
    const capexEstCr = (summary.totalDcKwp * 45000) / 10_000_000;
    const annualOmCr = capexEstCr * 0.025;
    if (sec?.opexVsCapexNarrative) drawPara(sec.opexVsCapexNarrative, 8.5, 11.8);
    drawTable(
      ['Aspect', 'CAPEX Model (Indicative)', 'OPEX Model (Indicative)'],
      [125, (CW - 125) / 2, (CW - 125) / 2],
      [
        ['Initial Investment', `~BDT ${capexEstCr.toFixed(2)} Cr (client funded)`, 'Nil (funded by OPEX investor)'],
        ['25-Year O&M & Insurance', `~BDT ${annualOmCr.toFixed(2)} Cr/yr (~BDT ${(annualOmCr * 25).toFixed(2)} Cr)`, 'Included inside solar energy tariff'],
        ['25-Year Nominal Total', `~BDT ${(capexEstCr + annualOmCr * 25).toFixed(2)} Cr`, `BDT ${ladder.totalNominalCr.toFixed(2)} Cr gross energy charge`],
        [`25-Year NPV (${discountRate}%)`, `Base PV + O&M (excl. storage)`, `~BDT ${ladder.npvCr.toFixed(2)} Cr gross PV`],
        ['Ownership', 'Immediate client ownership', 'Transfer at end of contract term'],
      ],
      { fontSize: 7.7 }
    );
  } else if (reportModel === 'CAPEX_ONLY') {
    const capexEstCr = (summary.totalDcKwp * 45000) / 10_000_000;
    drawTable(
      ['Item', 'CAPEX / EPC Position'],
      [155, CW - 155],
      [
        ['Estimated Turnkey EPC Cost', `~BDT ${capexEstCr.toFixed(2)} Cr (~BDT 45,000/kWp indicative)`],
        ['Asset Ownership', 'Immediate 100% ownership by client from COD'],
        ['Year-1 Grid Savings Value', `~BDT ${formatBDNumber(Math.round(summary.year1GenKwh * pol.bercTariff))} (at avg BDT ${pol.bercTariff.toFixed(2)}/kWh)`],
        ['Simple Payback Estimate', `${((capexEstCr * 10_000_000) / Math.max(1, summary.year1GenKwh * pol.bercTariff)).toFixed(1)} years (indicative)`],
      ],
      { fontSize: 7.8 }
    );
  } else {
    drawTable(
      ['Item', 'OPEX Commercial Position'],
      [155, CW - 155],
      [
        ['Client Capital Investment', 'Nil - 100% financed, built, insured & maintained by OPEX service provider'],
        ['Year-1 Solar Tariff', `BDT ${y1Tariff.toFixed(2)}/kWh (+${tariffStep.toFixed(2)} BDT every 3 yrs, below BERC BDT ${pol.bercTariff.toFixed(2)}/kWh)`],
        ['Estimated Year-1 Energy Charge', `BDT ${formatBDNumber(ladder.rows[0]?.energyChargeBdt ?? 0)} (metered energy only)`],
        [`25-Yr Nominal / NPV (${discountRate}%)`, `BDT ${ladder.totalNominalCr.toFixed(2)} Cr nominal | BDT ${ladder.npvCr.toFixed(2)} Cr NPV`],
        ['Asset Transfer at End of Term', 'Recommended transfer to client at nil / nominal cost'],
      ],
      { fontSize: 7.8 }
    );
  }

  if (sec?.tenderPpaProvisions?.length) {
    drawSubHeading('8.1 Recommended Tender & Contract Provisions');
    sec.tenderPpaProvisions.forEach((p) => drawBullet(p, 8.4));
  }
  if (showSchedule && sec?.acceleratedProgramme) {
    drawSubHeading('8.2 Accelerated Implementation Programme');
    drawPara(sec.acceleratedProgramme, 8.5, 11.8);
  }

  // ==================== SECTION 9 & 10: FINDINGS, CONCLUSION & SIGN-OFF ====================
  drawHeading('9. Findings and Data Observations');
  drawPara(
    sec?.findingsVerification ||
      `The portfolio capacity schedule has been reconciled at exact panel level totaling ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC (${formatBDNumber(summary.totalPanels)} modules).`
  );

  drawHeading('10. Conclusion');
  drawPara(
    sec?.conclusion ||
      `Based on actual panel-wise count (${formatBDNumber(summary.totalPanels)} x ${a.panel_watt} W modules), the assessed portfolio delivers ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC. Final structural verification, utility interconnection studies and IFC drawings shall be executed prior to construction.`,
    8.8,
    12.5
  );

  ensureSpace(92);
  const half = CW / 2;
  page.drawRectangle({ x: M, y: y - 74, width: CW, height: 74, borderColor: C_GREEN, borderWidth: 0.9, color: C_ROW_ALT });
  page.drawLine({ start: { x: M + half, y }, end: { x: M + half, y: y - 74 }, thickness: 0.6, color: C_BORDER });
  page.drawText('Prepared by', { x: M + 12, y: y - 16, size: 8.8, font: fontBold, color: C_GREEN });
  page.drawText('Approved by', { x: M + half + 12, y: y - 16, size: 8.8, font: fontBold, color: C_GREEN });
  page.drawLine({ start: { x: M + 12, y: y - 42 }, end: { x: M + half - 18, y: y - 42 }, thickness: 0.6, color: C_MUTED });
  page.drawLine({ start: { x: M + half + 12, y: y - 42 }, end: { x: W - M - 18, y: y - 42 }, thickness: 0.6, color: C_MUTED });
  page.drawText(safePdfText(cfg?.preparedByTitle || 'General Manager (GM)'), { x: M + 12, y: y - 54, size: 7.4, font, color: C_DARK });
  page.drawText(safePdfText(cfg?.approvedByTitle || 'Managing Director (MD)'), { x: M + half + 12, y: y - 54, size: 7.4, font, color: C_DARK });
  page.drawText(`Date: ${issueDate}`, { x: M + 12, y: y - 66, size: 7.4, font, color: C_MUTED });
  page.drawText('Date: _______________', { x: M + half + 12, y: y - 66, size: 7.4, font, color: C_MUTED });
  y -= 86;

  drawSubHeading('Disclaimer');
  drawPara(
    sec?.disclaimer ||
      `This report has been prepared by ${preparedBy.split(',')[0]} for ${preparedFor}. Capacity figures represent engineering planning estimates based on field survey measurements. Final site design and commissioning remain subject to licensed structural certification, utility approval, and executed contract terms.`,
    7.8,
    10.8,
    C_MUTED
  );

  // Running Footer on every page
  pages.forEach((p, idx) => {
    p.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.5, color: C_BORDER });
    p.drawText(safePdfText(`${refCode} | ${FILE_AUTHOR_FOOTER}`), { x: M, y: 22, size: 7.2, font: fontBold, color: C_GREEN });
    const pgTxt = `Page ${idx + 1} of ${pages.length}`;
    p.drawText(pgTxt, { x: W - M - font.widthOfTextAtSize(pgTxt, 7.6), y: 22, size: 7.6, font, color: C_MUTED });
  });

  return Buffer.from(await pdfDoc.save());
}

// =========================================================================
// 3. WORD REPORT (.docx) — Full 10-Section Executive Format (Editable)
// =========================================================================
export async function generateSolarFeasibilityDocx(input: SolarReportInput): Promise<Buffer> {
  const { project, sites, buildings, progressRows, policyRule, reportDraft } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type);
  const a = summary.assumptions;
  const pol = getEffectivePolicy(policyRule);
  const cfg = reportDraft?.config || null;
  const sec = reportDraft?.sections || null;

  const reportModel = cfg?.reportModel || (a.include_battery_in_report ? 'HYBRID_BATTERY' : a.include_capex_in_report ? 'OPEX_CAPEX_COMPARISON' : String(project.solar_type || '').toUpperCase() === 'CAPEX' ? 'CAPEX_ONLY' : 'OPEX_ONLY');
  const showBattery = cfg ? cfg.includeBattery : a.include_battery_in_report === true;
  const showCapex = cfg ? cfg.includeCapexComparison : a.include_capex_in_report === true;
  const showTinShed = cfg ? cfg.includeTinShedPolicy : true;
  const showCoastal = cfg ? cfg.includeCoastalCorrosion : true;
  const showFin25 = cfg ? cfg.includeFinancial25Yr : true;
  const showSchedule = cfg ? cfg.includeAcceleratedSchedule : true;
  const hqRaw = cfg ? cfg.hqCombinedBillingThresholdKw : a.hq_combined_billing_below_kw;
  const hqThreshKw = hqRaw && Number(hqRaw) > 0 ? Math.round(Number(hqRaw) * 100) / 100 : null;

  const defaultPanelName = panelLabelOf(a.panel_watt, a.panel_brand, a.panel_model, a.panel_label);
  const refCode = cfg?.reportRef || project.report_ref || `${project.project_code}/TFR/${new Date().getFullYear()}`;
  const issueDate = cfg?.issueDate || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
  const preparedFor = cfg?.preparedFor || a.prepared_for || project.client_name || project.title;
  const preparedBy = cfg?.preparedBy || a.prepared_by || FILE_AUTHOR_METADATA;
  const y1Tariff = cfg?.year1TariffBdt ?? a.tariff_year1_bdt;
  const tariffStep = cfg?.tariffStepBdtPer3Yr ?? 0.5;
  const discountRate = cfg?.discountRatePct ?? 12;
  const expRate = cfg?.exportIncentiveRateBdt ?? pol.batteryRate;
  const ladder = buildCustom25YrLadder(summary.year1GenKwh, a.degradation_pct, a.emission_factor, y1Tariff, tariffStep, discountRate);

  const GREEN = '0F4C2F';
  const GREEN_LIGHT = 'E8F2EC';
  const BORDER = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
  const cellBorders = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };

  const mkP = (text: string, opts?: { bold?: boolean; italics?: boolean; size?: number; color?: string; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; after?: number; before?: number }) =>
    new Paragraph({
      alignment: opts?.align ?? AlignmentType.LEFT,
      spacing: { before: opts?.before ?? 0, after: opts?.after ?? 95 },
      children: [new TextRun({ text, font: 'Times New Roman', size: opts?.size ?? 21, bold: opts?.bold, italics: opts?.italics, color: opts?.color })],
    });

  const mkH = (text: string) =>
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 220, after: 90 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: GREEN, space: 3 } },
      children: [new TextRun({ text, font: 'Times New Roman', size: 26, bold: true, color: GREEN })],
    });

  const mkSub = (text: string) =>
    new Paragraph({
      spacing: { before: 140, after: 60 },
      children: [new TextRun({ text, font: 'Times New Roman', size: 22, bold: true, color: '0F172A' })],
    });

  const mkBullet = (text: string) =>
    new Paragraph({
      spacing: { after: 60 },
      indent: { left: 320, hanging: 180 },
      children: [new TextRun({ text: `•  ${text}`, font: 'Times New Roman', size: 20 })],
    });

  const mkTable = (headers: string[], rows: string[][]) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          tableHeader: true,
          children: headers.map(
            (h) =>
              new TableCell({
                shading: { type: ShadingType.CLEAR, fill: GREEN },
                borders: cellBorders,
                children: [new Paragraph({ spacing: { before: 40, after: 40 }, children: [new TextRun({ text: h, font: 'Times New Roman', size: 18, bold: true, color: 'FFFFFF' })] })],
              })
          ),
        }),
        ...rows.map(
          (r, rIdx) =>
            new TableRow({
              children: r.map(
                (val) =>
                  new TableCell({
                    shading: rIdx % 2 === 1 ? { type: ShadingType.CLEAR, fill: 'F8FAFC' } : undefined,
                    borders: cellBorders,
                    children: [new Paragraph({ spacing: { before: 35, after: 35 }, children: [new TextRun({ text: val, font: 'Times New Roman', size: 17 })] })],
                  })
              ),
            })
        ),
      ],
    });

  const kpiStripTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          [`${formatBDNumber(summary.totalDcKwp, 1)} kWp`, 'Cumulative DC'],
          [`${summary.totalSites}`, 'Surveyed Sites'],
          [`${formatBDNumber(summary.totalPanels)}`, 'Total Panels'],
          [`${formatBDNumber(summary.totalAcKw)} kW`, 'Indicative AC'],
          [`${(summary.year1GenKwh / 1_000_000).toFixed(2)} GWh`, 'Year-1 Gen.'],
          [`${summary.opexSitesCount + summary.clusteredSitesCount}/${summary.totalSites}`, 'Viable Sites'],
        ].map(
          ([v, l]) =>
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: GREEN_LIGHT },
              borders: cellBorders,
              children: [
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 15 }, children: [new TextRun({ text: v, font: 'Times New Roman', size: 22, bold: true, color: GREEN })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: l, font: 'Times New Roman', size: 15, color: '475569' })] }),
              ],
            })
        ),
      }),
    ],
  });

  const docxDocControlRows: string[][] = [
    ['Report title', `Technical Feasibility Report — ${project.title}`],
    ['Prepared for', `${preparedFor}${cfg?.clientAddress ? `, ${cfg.clientAddress}` : ''}`],
    ['Prepared by', preparedBy],
    ...(cfg?.authorTeamName ? [['Engineering team', cfg.authorTeamName]] : []),
    ...((cfg?.companyPhone || cfg?.companyEmail)
      ? [['Company contact', [cfg.companyPhone ? `Tel: ${cfg.companyPhone}` : '', cfg.companyEmail || ''].filter(Boolean).join(' · ')]]
      : []),
    ...(cfg?.companyRegNo ? [['Reg. / Trade License', cfg.companyRegNo]] : []),
    ['Basis of Engagement', cfg?.basisOfEngagement || `Engagement with ${cfg?.companyName || preparedBy.split(',')[0] || 'Engineering Team'} — Technical Feasibility Study`],
    ['Data source', cfg?.dataSourceNote || `Physical Survey & Panel-Count Schedule (${summary.totalSites} site(s), ${summary.totalBuildings} building(s))`],
    ['Selected Panel Module', `${defaultPanelName} (${a.panel_watt} W | ${a.panel_length_ft} ft × ${a.panel_width_in} in)`],
    ['Report reference', refCode],
    ['Date of issue', issueDate],
    ['Classification', cfg?.classification || 'Confidential — addressee and its professional advisers only'],
    ['Revision status', sec?.revisionStatus || 'Technical planning issue based on physical survey & exact panel-count verification.'],
  ];

  const bodyChildren: Array<Paragraph | Table> = [
    mkP(cfg?.companyName || preparedBy.split(',')[0] || 'SOLAR ENGINEERING & ADVISORY TEAM', { bold: true, size: 26, color: GREEN, align: AlignmentType.CENTER, after: 120 }),
    mkP('TECHNICAL FEASIBILITY REPORT', { bold: true, size: 42, color: '0F172A', align: AlignmentType.CENTER, after: 100 }),
    mkP(
      sec?.subtitle ||
        (reportModel === 'CAPEX_ONLY'
          ? 'Grid-Tied Rooftop Solar PV Programme under the CAPEX (EPC) Model'
          : reportModel === 'HYBRID_BATTERY'
            ? 'Grid-Tied Hybrid Rooftop Solar PV & Battery Energy Storage Programme'
            : reportModel === 'OPEX_CAPEX_COMPARISON'
              ? 'Grid-Tied Rooftop Solar PV Programme (OPEX vs CAPEX Evaluation)'
              : 'Grid-Tied Rooftop Solar PV Programme under the OPEX Model'),
      { italics: true, size: 22, color: '475569', align: AlignmentType.CENTER, after: 80 }
    ),
    mkP(project.title, { bold: true, size: 32, color: GREEN, align: AlignmentType.CENTER, after: 60 }),
    mkP(`${summary.totalSites} Surveyed Location(s) · ${summary.totalBuildings} Building(s) across ${summary.divisions.length} Division(s)`, { size: 20, color: '64748B', align: AlignmentType.CENTER, after: 160 }),
    kpiStripTable,
    mkP('', { after: 140 }),
    mkTable(['Document Control', 'Details'], docxDocControlRows),
    new Paragraph({ children: [new PageBreak()] }),

    // Section 1
    mkH('1. Executive Summary'),
    mkP(sec?.executiveSummary || `This feasibility study consolidates ${summary.totalSites} site(s) and ${summary.totalBuildings} building(s) totaling ${formatBDNumber(summary.totalUsableAreaSqft, 2)} sq ft of usable roof area. Based on ${formatBDNumber(summary.totalPanels)} modules (${defaultPanelName}), the unified system capacity is ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC, delivering ${formatBDNumber(summary.year1GenKwh)} kWh in Year 1 (${formatBDNumber(summary.year1Co2Tonnes, 1)} t CO2 offset).`),
    mkSub('1.1 Principal Findings'),
    ...(sec?.principalFindings?.length
      ? sec.principalFindings.map(mkBullet)
      : [
          mkBullet(`Total Usable Roof Area: ${formatBDNumber(summary.totalUsableAreaSqft, 2)} sq ft across ${summary.totalBuildings} building(s).`),
          mkBullet(`Unified Capacity: ${formatBDNumber(summary.totalPanels)} panels = ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC.`),
          mkBullet(`Year-1 Generation: ${formatBDNumber(summary.year1GenKwh)} kWh (${formatBDNumber(summary.year1Co2Tonnes, 1)} t CO2 offset).`),
        ]),
    mkTable(['Recommendation'], [[sec?.recommendationBox || `Proceed to detailed engineering design and procurement for ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC.`]]),

    // Section 2
    mkH('2. Background and Scope of Work'),
    ...(sec?.contractualBasis ? [mkSub('2.1 Contractual Basis'), mkP(sec.contractualBasis)] : []),
    mkSub('2.2 Scope of This Report'),
    ...(sec?.scopeNarrative ? [mkP(sec.scopeNarrative)] : []),
    mkTable(
      ['Included in This Feasibility Study', 'Addressed Separately (Detailed Design)'],
      [
        ['Physical roof block survey & usable area', 'Licensed structural load certification per building'],
        ['Panel-wise layout & unified DC/AC sizing', 'Final IFC structural & mounting drawings'],
        ['Site viability screening & capacity schedule', 'Utility interconnection & net metering approval'],
        [showBattery ? '25-yr yield & EMS/battery sizing' : '25-yr energy yield & grid-tied sizing', 'Final electrical SLD & protection study'],
      ]
    ),
    ...(sec?.basisOfInfo ? [mkSub('2.3 Basis of Information'), mkP(sec.basisOfInfo)] : []),

    // Section 3
    mkH('3. Assessment Methodology'),
    ...(sec?.methodologyOverview ? [mkP(sec.methodologyOverview)] : []),
    mkTable(
      ['S/N', 'Stage', 'Method Applied', 'Output'],
      [
        ['1', 'Field survey', 'Physical measurement of each roof block, GPS fixing & electrical DB record', 'Roof register by block'],
        ['2', 'Structural screen', 'Concrete vs tin-shed/mixed classification; conditional tin-shed flagged', 'Qualified roof area'],
        ['3', 'Array capacity', `Exact panel count (${defaultPanelName}, ${a.row_gap_ft} ft gap)`, 'Exact panels & DC kWp'],
        ['4', 'Site viability', `${a.opex_threshold_kwp} kWp benchmark with bundling/clustering`, 'Phase-1 site list'],
        ['5', 'Inverter coupling', `DC:AC ratio ${a.dc_ac_ratio}, rounded to nearest whole kW`, 'AC capacity per site'],
      ]
    ),
    ...(sec?.packingDensityNote ? [mkSub('3.1 Packing Density'), mkP(sec.packingDensityNote)] : []),
    ...(showTinShed ? [mkSub('3.2 Conditional Treatment of Tin-Shed Roofing'), mkP(sec?.tinShedPolicy || TIN_SHED_WARNING)] : []),
    ...(sec?.viabilityThresholdNote ? [mkSub('3.3 Site Viability Threshold'), mkP(sec.viabilityThresholdNote)] : []),
    ...(sec?.dcAcCouplingNote ? [mkSub('3.4 DC to AC Coupling'), mkP(sec.dcAcCouplingNote)] : []),

    // Section 4
    mkH('4. Portfolio Capacity Results'),
    mkSub('4.1 Distribution by Division'),
    mkTable(
      ['Division', 'Sites', 'Buildings', 'Area (sq ft)', 'Panels', 'DC (kWp)', 'AC (kW)', 'Share %'],
      [
        ...summary.divisions.map((d) => [d.division, String(d.sitesCount), String(d.buildingsCount), formatBDNumber(d.totalUsableAreaSqft, 0), formatBDNumber(d.totalPanels), formatBDNumber(d.dcKwp, 2), formatBDNumber(d.acKw), `${d.sharePct}%`]),
        ['Total', String(summary.totalSites), String(summary.totalBuildings), formatBDNumber(summary.totalUsableAreaSqft, 0), formatBDNumber(summary.totalPanels), formatBDNumber(summary.totalDcKwp, 2), formatBDNumber(summary.totalAcKw), '100%'],
      ]
    ),
    ...(() => {
      const opexSites = summary.sites.filter((s) => s.siteFeasibilityCategory === 'opex' || s.siteFeasibilityCategory === 'opex_clustered');
      const capexSites = summary.sites.filter((s) => s.siteFeasibilityCategory === 'capex' || s.siteFeasibilityCategory === 'not_suitable');
      const isSpecialSite = (s: (typeof summary.sites)[number]) =>
        s.siteFeasibilityCategory === 'opex_clustered' || (s.dcKwp > 0 && s.dcKwp < a.opex_threshold_kwp);
      const specialSiteCount = opexSites.filter(isSpecialSite).length;
      const opexArea = opexSites.reduce((acc, s) => acc + s.totalUsableAreaSqft, 0);
      const opexPanels = opexSites.reduce((acc, s) => acc + s.totalPanels, 0);
      const opexDc = opexSites.reduce((acc, s) => acc + s.dcKwp, 0);
      const opexAc = opexSites.reduce((acc, s) => acc + s.acKw, 0);

      const blocks: Array<Paragraph | Table> = [
        mkSub('4.2 Capacity Schedule & Portfolio Feasibility Classification'),
        mkP(
          `Portfolio Screening Outcome: Out of ${summary.totalSites} evaluated site(s) (${summary.totalBuildings} building(s)) across the full project portfolio, ${opexSites.length} site(s) are OPEX feasible${specialSiteCount > 0 ? ` (including ${specialSiteCount} accepted under Special Consideration below ${a.opex_threshold_kwp} kWp)` : ''}, while ${capexSites.length} smaller-capacity site(s) are not commercially viable under the OPEX model and are recommended for direct CAPEX implementation.`
        ),
        mkSub(`4.2.1 OPEX Feasible Sites & Facilities (${opexSites.length} site(s))`),
        mkTable(
          ['SN', 'Division', 'Site Name', 'Bldgs (F/NF)', 'Site Panel', 'Area (sq ft)', 'Panels', 'DC (kWp)', 'AC (kW)', 'Model', 'Remarks'],
          [
            ...(opexSites.length > 0
              ? opexSites.map((s, i) => {
                  const spec = isSpecialSite(s);
                  return [
                    String(i + 1),
                    s.division,
                    s.site.site_name,
                    `${s.buildings.length} (${s.feasibleCount}/${s.notFeasibleCount})`,
                    s.panelLabel,
                    formatBDNumber(s.totalUsableAreaSqft, 0),
                    formatBDNumber(s.totalPanels),
                    formatBDNumber(s.dcKwp, 2),
                    formatBDNumber(s.acKw),
                    spec ? 'OPEX (Special)' : 'OPEX',
                    spec ? 'Included under Special Consideration — strategically viable rooftop with strong solar potential' : '',
                  ];
                })
              : [['-', '-', 'No OPEX-threshold sites in current portfolio', '-', '-', '-', '-', '-', '-', '-', '']]),
            [
              '',
              'OPEX TOTAL',
              `${opexSites.length} site(s)`,
              String(opexSites.reduce((acc, s) => acc + s.buildings.length, 0)),
              `${defaultPanelName} (def.)`,
              formatBDNumber(opexArea, 0),
              formatBDNumber(opexPanels),
              formatBDNumber(opexDc, 2),
              formatBDNumber(opexAc),
              '',
              '',
            ],
          ]
        ),
        mkSub(`4.2.2 CAPEX Recommended Sites — OPEX Model Not Feasible (${capexSites.length} site(s))`),
      ];

      if (capexSites.length > 0) {
        const capArea = capexSites.reduce((acc, s) => acc + s.totalUsableAreaSqft, 0);
        const capPanels = capexSites.reduce((acc, s) => acc + s.totalPanels, 0);
        const capDc = capexSites.reduce((acc, s) => acc + s.dcKwp, 0);
        const capAc = capexSites.reduce((acc, s) => acc + s.acKw, 0);
        blocks.push(
          mkP(
            `Why CAPEX Is Recommended: While the ${capexSites.length} site(s) listed below fall under the ${a.opex_threshold_kwp} kWp viability threshold (or require customized engineering scope) where fixed mobilization, net-metering, and 25-year O&M overheads make third-party OPEX financing unviable, their rooftops remain technically suitable for solar power. Direct CAPEX (client-funded turnkey EPC) procurement is positively recommended to secure immediate ownership and clean energy savings.`
          ),
          mkTable(
            ['SN', 'Division', 'Site Name', 'Bldgs (F/NF)', 'Site Panel', 'Area (sq ft)', 'Panels', 'DC (kWp)', 'AC (kW)', 'Recommendation', 'Remarks'],
            [
              ...capexSites.map((s, i) => [
                String(i + 1),
                s.division,
                s.site.site_name,
                `${s.buildings.length} (${s.feasibleCount}/${s.notFeasibleCount})`,
                s.panelLabel,
                formatBDNumber(s.totalUsableAreaSqft, 0),
                formatBDNumber(s.totalPanels),
                formatBDNumber(s.dcKwp, 2),
                formatBDNumber(s.acKw),
                'CAPEX Suggested',
                `CAPEX EPC recommended (OPEX not feasible)${s.notFeasibleReasonsSummary ? ` — ${s.notFeasibleReasonsSummary}` : ''}`,
              ]),
              [
                '',
                'CAPEX TOTAL',
                `${capexSites.length} site(s)`,
                String(capexSites.reduce((acc, s) => acc + s.buildings.length, 0)),
                `${defaultPanelName} (def.)`,
                formatBDNumber(capArea, 0),
                formatBDNumber(capPanels),
                formatBDNumber(capDc, 2),
                formatBDNumber(capAc),
                '',
                '',
              ],
              [
                '',
                'PORTFOLIO TOTAL',
                `${summary.totalSites} site(s)`,
                String(summary.totalBuildings),
                `${defaultPanelName} (def.)`,
                formatBDNumber(summary.totalUsableAreaSqft, 0),
                formatBDNumber(summary.totalPanels),
                formatBDNumber(summary.totalDcKwp, 2),
                formatBDNumber(summary.totalAcKw),
                '',
                'All Evaluated Portfolio Sites',
              ],
            ]
          )
        );
      } else {
        blocks.push(
          mkP(
            `All ${summary.totalSites} evaluated site(s) qualified for OPEX implementation; no facilities require CAPEX-only implementation.`,
            { italics: true, color: '475569' }
          )
        );
      }

      if (hqThreshKw && hqThreshKw > 0) {
        const hqSiteCount = summary.sites.filter((s) => s.dcKwp > 0 && s.dcKwp <= hqThreshKw).length;
        const hqNoteText =
          (sec?.hqCombinedBillingNote || '').trim() ||
          `Centralized Head Office (HQ) Billing Viability: Facilities below ${hqThreshKw} kWp (${hqSiteCount} site(s) in this portfolio) classified under CAPEX or Special Consideration can also become commercially viable under the OPEX model if electricity billing and energy settlement across all sites are consolidated under ${preparedFor}'s Head Office (HQ) unified billing framework.`;
        blocks.push(
          mkSub(`4.2.3 Centralized Head Office (HQ) Combined Billing Viability (<= ${hqThreshKw} kWp)`),
          mkP(hqNoteText)
        );
      }

      return blocks;
    })(),

    // Section 5
    mkH(`5. Regulatory and Grid Interface (${pol.version})`),
    ...(sec?.regulatoryNarrative ? [mkP(sec.regulatoryNarrative)] : []),
    mkTable(
      ['Item', 'Active Standard / Provision'],
      [
        ['Governing Guidelines', `${pol.title} (${pol.version}, Effective: ${pol.effectiveDate})`],
        ['Sanctioned Load AC Cap', `${pol.capPct}% of sanctioned load (higher via special-capacity approval)`],
        ['Single-Phase / Prepaid', `Single-phase: ${pol.singlePhase ? 'Eligible' : 'No'} | Prepaid/Smart: ${pol.prepaid ? 'Eligible' : 'No'}`],
        ['Mandatory Solar Circular', `>= ${formatBDNumber(pol.mandatoryRoofSqft, 0)} sq ft usable roof area (min. ${pol.mandatoryYears} years)`],
        ['Settlement / Deduction', `${pol.settlementCycle} (${pol.maintDeductPct}% deduction)`],
        ['Equipment Standard', pol.equipmentStd],
        ['AC Cable & MCCB Standard', `${a.cable_sizing_mode === 'legacy_excel' ? 'Legacy Excel Ratio' : 'IEC 60364-5-52'} | ${a.cable_insulation || 'XLPE'} Method ${a.cable_install_method || 'E'} @ ${a.ambient_temp_c ?? 40}°C | Max Vd ${a.max_voltage_drop_pct ?? 1.5}%`],
      ]
    ),
    ...(sec?.theoreticalLoadAssumptions ? [mkSub('5.1 Theoretical Load & Approval Assumptions'), mkP(sec.theoreticalLoadAssumptions)] : []),
    ...(showBattery
      ? [
          mkSub(`5.2 Optional EMS / Battery Sizing (Tk ${expRate.toFixed(2)}/kWh Export Incentive)`),
          mkP(sec?.batteryIncentiveNarrative || `Qualifying COD deadline: ${cfg?.targetCodDeadline || pol.batteryCod}.`),
          mkTable(
            ['SN', 'Division', 'Site', 'AC (kW)', 'Recommended EMS / Battery', 'Storage (kWh)'],
            [
              ...summary.sites.map((s, i) => [String(i + 1), s.division, s.site.site_name, formatBDNumber(s.acKw), s.emsSizing.label, formatBDNumber(s.emsSizing.totalKwh)]),
              ['', 'Total', `${summary.totalSites} site(s)`, formatBDNumber(summary.totalAcKw), `${summary.emsTotalUnits} units (${summary.emsTotalKw} kW)`, formatBDNumber(summary.emsTotalKwh)],
            ]
          ),
        ]
      : []),

    // Section 6
    mkH('6. Technical Design Basis'),
    ...(sec?.structuralAssessmentNote ? [mkSub('6.1 Structural Assessment'), mkP(sec.structuralAssessmentNote)] : []),
    ...(showCoastal && sec?.coastalCorrosionNote ? [mkSub('6.2 Corrosion & Environmental Exposure'), mkP(sec.coastalCorrosionNote)] : []),

    // Section 7
    mkH('7. Energy Yield and Performance Basis'),
    ...(sec?.yieldPerformanceNarrative ? [mkP(sec.yieldPerformanceNarrative)] : []),
    ...(sec?.deemedGenerationNote ? [mkP(sec.deemedGenerationNote, { italics: true, color: '475569' })] : []),
    ...(showFin25
      ? [
          mkSub(`7.1 Twenty-Five Year Generation & Tariff Ladder (NPV @ ${discountRate}%: BDT ${ladder.npvCr.toFixed(2)} Cr)`),
          mkTable(
            ['Year', 'Generation (kWh)', 'Tariff (BDT)', 'Energy Charge (BDT)', 'Cumul. (BDT Cr)', 'CO2 (t)'],
            [
              ...ladder.rows.map((r) => [String(r.year), formatBDNumber(r.generationKwh), r.tariffBdt.toFixed(2), formatBDNumber(r.energyChargeBdt), r.cumulativeCroreBdt.toFixed(2), formatBDNumber(r.co2Tonnes, 1)]),
              ['Total', formatBDNumber(ladder.totalGenKwh), `${ladder.avgTariff.toFixed(2)} avg`, formatBDNumber(ladder.totalNominalBdt), ladder.totalNominalCr.toFixed(2), formatBDNumber(summary.year25Co2Tonnes, 1)],
            ]
          ),
        ]
      : []),

    // Section 8
    mkH(showCapex ? '8. Commercial Outcome & OPEX vs CAPEX Comparison' : reportModel === 'CAPEX_ONLY' ? '8. Commercial Outcome (CAPEX / EPC Basis)' : '8. Commercial Outcome (OPEX Basis)'),
    ...(sec?.commercialBenchmarkNarrative ? [mkP(sec.commercialBenchmarkNarrative)] : []),
    ...(sec?.environmentalOutcomeNarrative ? [mkP(sec.environmentalOutcomeNarrative)] : []),
    ...(showCapex
      ? [
          ...(sec?.opexVsCapexNarrative ? [mkP(sec.opexVsCapexNarrative)] : []),
          mkTable(
            ['Aspect', 'CAPEX Model (Indicative)', 'OPEX Model (Indicative)'],
            [
              ['Initial Investment', `~BDT ${((summary.totalDcKwp * 45000) / 10_000_000).toFixed(2)} Cr (client funded)`, 'Nil (investor funded)'],
              ['25-Year O&M & Insurance', 'Borne by facility owner', 'Included in solar tariff'],
              [`25-Year Nominal / NPV (${discountRate}%)`, `Base PV + O&M`, `BDT ${ladder.totalNominalCr.toFixed(2)} Cr nominal / BDT ${ladder.npvCr.toFixed(2)} Cr NPV`],
              ['Ownership', 'Immediate ownership', 'Transfer at end of PPA term'],
            ]
          ),
        ]
      : reportModel === 'CAPEX_ONLY'
        ? [
            mkTable(
              ['Item', 'CAPEX / EPC Position'],
              [
                ['Estimated Turnkey EPC Cost', `~BDT ${((summary.totalDcKwp * 45000) / 10_000_000).toFixed(2)} Cr`],
                ['Asset Ownership', 'Immediate 100% client ownership from COD'],
                ['Year-1 Grid Savings Value', `~BDT ${formatBDNumber(Math.round(summary.year1GenKwh * pol.bercTariff))}`],
              ]
            ),
          ]
        : [
            mkTable(
              ['Item', 'OPEX Commercial Position'],
              [
                ['Client Capital Investment', 'Nil — investor funded, built, insured & maintained'],
                ['Year-1 Solar Tariff', `BDT ${y1Tariff.toFixed(2)}/kWh (+${tariffStep.toFixed(2)} BDT every 3 years)`],
                [`25-Yr Nominal / NPV (${discountRate}%)`, `BDT ${ladder.totalNominalCr.toFixed(2)} Cr nominal | BDT ${ladder.npvCr.toFixed(2)} Cr NPV`],
                ['Asset Transfer at End of Term', 'Recommended transfer at nil / nominal cost'],
              ]
            ),
          ]),
    ...(sec?.tenderPpaProvisions?.length ? [mkSub('8.1 Recommended Tender & Contract Provisions'), ...sec.tenderPpaProvisions.map(mkBullet)] : []),
    ...(showSchedule && sec?.acceleratedProgramme ? [mkSub('8.2 Accelerated Implementation Programme'), mkP(sec.acceleratedProgramme)] : []),

    // Section 9 & 10
    mkH('9. Findings and Data Observations'),
    mkP(sec?.findingsVerification || `The portfolio capacity schedule is arithmetically closed at ${formatBDNumber(summary.totalDcKwp, 2)} kWp DC / ${formatBDNumber(summary.totalAcKw)} kW AC (${formatBDNumber(summary.totalPanels)} panels).`),
    mkH('10. Conclusion'),
    mkP(sec?.conclusion || 'Proceed to detailed engineering design, licensed structural certification, utility interconnection approval, and competitive procurement.'),
    mkP('', { after: 100 }),
    mkTable(
      ['Prepared by', 'Approved by'],
      [
        ['\n\n______________________________\n' + (cfg?.preparedByTitle || 'General Manager (GM)'), '\n\n______________________________\n' + (cfg?.approvedByTitle || 'Managing Director (MD)')],
        [`Date: ${issueDate}`, `Date: _______________`],
      ]
    ),
    mkSub('Disclaimer'),
    mkP(sec?.disclaimer || 'Preliminary feasibility and panel-count layout only. Final structural certification, electrical single-line diagrams, protection studies and IFC drawings must be completed prior to execution.', { size: 18, color: '475569' }),
  ];

  const doc = new Document({
    creator: cfg?.companyName || preparedBy,
    lastModifiedBy: FILE_AUTHOR_NAME,
    title: `Technical Feasibility Report — ${project.title}`,
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [new TextRun({ text: `${project.title} — Technical Feasibility Report`, font: 'Times New Roman', size: 17, color: '64748B' })],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: `${refCode}  |  ${FILE_AUTHOR_FOOTER}  |  Page `, font: 'Times New Roman', size: 16, color: '475569' }),
                  new TextRun({ children: [PageNumber.CURRENT], font: 'Times New Roman', size: 17 }),
                  new TextRun({ text: ' of ', font: 'Times New Roman', size: 17 }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], font: 'Times New Roman', size: 17 }),
                ],
              }),
            ],
          }),
        },
        children: bodyChildren,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

// =========================================================================
// 4. SITE PROGRESS & MAINTENANCE SHEET PDF (Matches Ansar_VDP_Site_Forms.pdf)
//    Pass siteId for single site, or omit for ALL sites batch book!
// =========================================================================
export async function generateSolarSiteFormPdf(input: SolarReportInput, siteId?: number): Promise<Buffer> {
  const { project, sites, buildings, progressRows } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type);
  const targets = siteId ? summary.sites.filter((s) => s.site.id === siteId) : summary.sites;
  if (targets.length === 0) throw new Error('No site found for PDF export.');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(safePdfText(`${project.title} - Site Progress & Maintenance Record`));
  pdfDoc.setAuthor(FILE_AUTHOR_METADATA);
  pdfDoc.setCreator(FILE_AUTHOR_NAME);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 32, CW = W - M * 2;
  const DARK = rgb(0.08, 0.1, 0.14);
  const MUTED = rgb(0.35, 0.4, 0.46);
  const LINE = rgb(0.18, 0.23, 0.3);
  const SOFT = rgb(0.95, 0.96, 0.97);

  targets.forEach((s) => {
    const siteIdx = summary.sites.findIndex((x) => x.site.id === s.site.id) + 1;
    const page = pdfDoc.addPage([W, H]);
    let y = H - M;

    // Header matching Ansar_VDP_Site_Forms.pdf
    page.drawText(safePdfText(`${project.title.toUpperCase()} - SOLAR PV SITE PROGRESS & MAINTENANCE RECORD`), {
      x: M, y: y - 9, size: 7.5, font: fontBold, color: MUTED,
    });
    const codeTxt = `SITE ${String(siteIdx).padStart(2, '0')} / ${String(summary.totalSites).padStart(2, '0')}`;
    page.drawText(codeTxt, { x: W - M - fontBold.widthOfTextAtSize(codeTxt, 9), y: y - 9, size: 9, font: fontBold, color: DARK });
    y -= 26;

    page.drawText(safePdfText(s.site.site_name), { x: M, y: y - 16, size: 19, font: fontBold, color: DARK });
    y -= 24;
    const contactLine = s.contacts
      .map((c) => [c.name, c.designation ? `(${c.designation})` : '', c.mobile].filter(Boolean).join(' '))
      .filter(Boolean)
      .join(' | ');
    if (contactLine) {
      page.drawText(safePdfText(`Site Contact(s): ${contactLine}`).slice(0, 108), {
        x: M, y: y - 8, size: 7.4, font, color: MUTED,
      });
      y -= 13;
    } else {
      y -= 4;
    }

    // 3-box summary bar (Division | Auto DC from Survey | AC Capacity Auto/Inverter Override)
    const boxW = CW / 3;
    const isAcOverride = s.capacitySource === 'manual_override';
    const acCapTag = isAcOverride ? 'INVERTER OVERRIDE' : 'AUTO FROM SURVEY';
    page.drawRectangle({ x: M, y: y - 34, width: CW, height: 34, borderColor: LINE, borderWidth: 1, color: SOFT });
    const kpis = [
      ['DIVISION', s.division],
      ['DC CAPACITY (AUTO FROM SURVEY)', `${formatBDNumber(s.effectiveDcKwp, 2)} kWp (${formatBDNumber(s.totalPanels)} pcs)`],
      [`AC CAPACITY (${acCapTag})`, `${formatBDNumber(s.effectiveAcKw)} kW${isAcOverride && s.acOverrideNote ? ` *` : ''}`],
    ];
    kpis.forEach(([lbl, val], i) => {
      const x = M + i * boxW;
      if (i > 0) page.drawLine({ start: { x, y }, end: { x, y: y - 34 }, thickness: 0.8, color: LINE });
      page.drawText(lbl, { x: x + 7, y: y - 11, size: 6.1, font: fontBold, color: MUTED });
      page.drawText(safePdfText(val), { x: x + 7, y: y - 26, size: 10.2, font: fontBold, color: DARK });
    });
    y -= 46;

    // Combined Building Feasibility Summary (NO individual building names — project-level summary form)
    page.drawText('Site Combined Building Summary (No Individual Building List)', { x: M, y: y - 10, size: 10.5, font: fontBold, color: DARK });
    y -= 16;
    const sCols = [72, 74, 72, 74, 108, CW - 400];
    const sHead = ['Total Bldgs', 'OPEX / Feasible', 'CAPEX Suggested', 'Tin-Shed (Cond.)', 'Site Panel Model', 'GPS / Roof Mix'];
    page.drawRectangle({ x: M, y: y - 18, width: CW, height: 18, color: SOFT, borderColor: LINE, borderWidth: 0.8 });
    let fx = M;
    sHead.forEach((h, i) => {
      page.drawText(h, { x: fx + 4, y: y - 12, size: 7.4, font: fontBold, color: DARK });
      fx += sCols[i];
    });
    y -= 18;
    const rhSum = 22;
    page.drawRectangle({ x: M, y: y - rhSum, width: CW, height: rhSum, borderColor: LINE, borderWidth: 0.6 });
    const sVals = [
      String(s.buildings.length),
      `${s.feasibleCount} (OPEX ${s.opexFeasibleCount})`,
      String(s.notFeasibleCount),
      String(s.conditionalCount),
      `${s.effectiveAssumptions.panel_watt}W${s.hasCustomPanel ? ' (Site)' : ''}`,
      `${s.mergedGps || '-'} / ${s.roofTypeSummary}`,
    ];
    let rx = M;
    sVals.forEach((v, i) => {
      page.drawText(safePdfText(v).slice(0, 26), { x: rx + 4, y: y - 14, size: 7.8, font: i <= 3 ? fontBold : font, color: i === 2 && s.notFeasibleCount > 0 ? rgb(0.55, 0.35, 0.05) : DARK });
      if (i < sVals.length - 1) page.drawLine({ start: { x: rx + sCols[i], y }, end: { x: rx + sCols[i], y: y - rhSum }, thickness: 0.5, color: LINE });
      rx += sCols[i];
    });
    y -= rhSum;

    // CAPEX & Technical Verdict Summary Row
    const rhWhy = 26;
    page.drawRectangle({ x: M, y: y - rhWhy, width: CW, height: rhWhy, borderColor: LINE, borderWidth: 0.6, color: rgb(0.99, 0.99, 0.97) });
    page.drawText('FEASIBILITY & CAPEX TECHNICAL NOTES:', { x: M + 5, y: y - 10, size: 6.8, font: fontBold, color: MUTED });
    const extraAcNote = isAcOverride && s.acOverrideNote ? `  |  *Inverter: ${s.acOverrideNote}` : '';
    page.drawText(safePdfText(`${s.siteFeasibilityLabel}  |  ${s.notFeasibleReasonsSummary}${extraAcNote}`).slice(0, 114), { x: M + 5, y: y - 21, size: 7.4, font, color: DARK });
    y -= rhWhy + 14;

    // Project Progress Tracker (5 exact stages)
    page.drawText('Project Progress Tracker', { x: M, y: y - 10, size: 10.5, font: fontBold, color: DARK });
    page.drawText('Blank = Not Started | Tick Doc when attached', { x: W - M - 180, y: y - 10, size: 7, font, color: MUTED });
    y -= 16;
    const pCols = [22, 130, 128, 62, 62, CW - 434, 30];
    const pHead = ['SI', 'Stage / Activity', 'Status (tick one)', 'Start Date', 'Completion', 'Responsible (Name/Mob)', 'Doc'];
    page.drawRectangle({ x: M, y: y - 20, width: CW, height: 20, color: SOFT, borderColor: LINE, borderWidth: 0.8 });
    let px = M;
    pHead.forEach((h, i) => {
      page.drawText(h, { x: px + 3, y: y - 13, size: 7.2, font: fontBold, color: DARK });
      px += pCols[i];
    });
    y -= 20;

    s.stages.forEach((st, idx) => {
      const rh = st.key === 'physical_inspection' ? 54 : 38;
      page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, borderColor: LINE, borderWidth: 0.6 });
      let x = M;
      page.drawText(String(idx + 1), { x: x + 8, y: y - rh / 2 - 3, size: 8.5, font: fontBold, color: DARK });
      x += pCols[0];
      page.drawLine({ start: { x, y }, end: { x, y: y - rh }, thickness: 0.5, color: LINE });
      page.drawText(safePdfText(st.label), { x: x + 4, y: y - 14, size: 8.2, font: fontBold, color: DARK });
      if (st.key === 'physical_inspection') {
        const acSuffix = isAcOverride ? ' (Inverter)' : ' (Auto)';
        page.drawText(safePdfText(`DC: ${formatBDNumber(s.effectiveDcKwp, 2)} kWp (Auto)`), { x: x + 4, y: y - 29, size: 6.9, font: fontBold, color: DARK });
        page.drawText(safePdfText(`AC: ${formatBDNumber(s.effectiveAcKw, 0)} kW${acSuffix}`), { x: x + 4, y: y - 42, size: 6.9, font: fontBold, color: DARK });
      }
      x += pCols[1];
      page.drawLine({ start: { x, y }, end: { x, y: y - rh }, thickness: 0.5, color: LINE });
      const mkChk = (t: string) => `${st.status === t ? '[X]' : '[ ]'} ${t}`;
      page.drawText(mkChk('In Progress'), { x: x + 4, y: y - 11, size: 6.8, font, color: DARK });
      page.drawText(mkChk('Submitted / Review'), { x: x + 4, y: y - 22, size: 6.8, font, color: DARK });
      page.drawText(mkChk('Completed & Approved'), { x: x + 4, y: y - 33, size: 6.8, font, color: DARK });
      x += pCols[2];
      page.drawLine({ start: { x, y }, end: { x, y: y - rh }, thickness: 0.5, color: LINE });
      page.drawText(st.start_date || '  /  /', { x: x + 6, y: y - rh / 2 - 2, size: 7.2, font, color: DARK });
      x += pCols[3];
      page.drawLine({ start: { x, y }, end: { x, y: y - rh }, thickness: 0.5, color: LINE });
      page.drawText(st.completion_date || '  /  /', { x: x + 6, y: y - rh / 2 - 2, size: 7.2, font, color: DARK });
      x += pCols[4];
      page.drawLine({ start: { x, y }, end: { x, y: y - rh }, thickness: 0.5, color: LINE });
      page.drawText(safePdfText([st.responsible_name, st.responsible_mobile].filter(Boolean).join(' / ')).slice(0, 22), { x: x + 4, y: y - rh / 2 - 2, size: 7, font, color: DARK });
      x += pCols[5];
      page.drawLine({ start: { x, y }, end: { x, y: y - rh }, thickness: 0.5, color: LINE });
      page.drawText(st.doc_attached ? '[X]' : '[ ]', { x: x + 8, y: y - rh / 2 - 2, size: 8, font: fontBold, color: DARK });
      y -= rh;
    });
    y -= 14;

    // Maintenance History Log
    page.drawText('Maintenance History Log', { x: M, y: y - 10, size: 10.5, font: fontBold, color: DARK });
    page.drawText('P = Preventive  C = Corrective  I = Inspection', { x: W - M - 180, y: y - 10, size: 7, font, color: MUTED });
    y -= 16;
    const mCols = [22, 58, 34, 155, 160, CW - 429];
    const mHead = ['SI', 'Date', 'Type', 'Work Done / Issue Found', 'Parts Used / Action Taken', 'Done By'];
    page.drawRectangle({ x: M, y: y - 18, width: CW, height: 18, color: SOFT, borderColor: LINE, borderWidth: 0.8 });
    let mx = M;
    mHead.forEach((h, i) => {
      page.drawText(h, { x: mx + 4, y: y - 12, size: 7.4, font: fontBold, color: DARK });
      mx += mCols[i];
    });
    y -= 18;
    const logRows = Math.min(12, Math.max(8, s.maintenanceLogs.length));
    for (let i = 0; i < logRows; i++) {
      const lg = s.maintenanceLogs[i];
      const rh = 20;
      if (y - rh < 40) break;
      page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, borderColor: LINE, borderWidth: 0.5 });
      const vals = [String(i + 1), lg?.date || '', lg?.type || '', lg?.work_done || '', lg?.parts_action || '', lg?.done_by || ''];
      let rx = M;
      vals.forEach((v, c) => {
        page.drawText(safePdfText(v).slice(0, 32), { x: rx + 3, y: y - 13, size: 7, font, color: DARK });
        if (c < vals.length - 1) page.drawLine({ start: { x: rx + mCols[c], y }, end: { x: rx + mCols[c], y: y - rh }, thickness: 0.4, color: LINE });
        rx += mCols[c];
      });
      y -= rh;
    }

    // Footer
    page.drawLine({ start: { x: M, y: 30 }, end: { x: W - M, y: 30 }, thickness: 0.5, color: LINE });
    page.drawText('Site Progress & Maintenance Record | Attach supporting documents behind this sheet', { x: M, y: 18, size: 7.5, font, color: MUTED });
    const credit = safePdfText(FILE_AUTHOR_FOOTER);
    page.drawText(credit, { x: W - M - fontBold.widthOfTextAtSize(credit, 7.2), y: 18, size: 7.2, font: fontBold, color: DARK });
  });

  return Buffer.from(await pdfDoc.save());
}

// =========================================================================
// 5. BUILDING SOLAR SITE SURVEY FORM PDF (Matches Solar Servey Form.pdf)
//    Includes Navy/Gold sections 1-5 + Embedded TO-SCALE 2D PANEL SKETCH!
// =========================================================================
async function drawBuildingSurveyPage(
  pdfDoc: PDFDocument,
  font: PDFFont,
  fontBold: PDFFont,
  project: Project,
  b: SolarProjectSummary['buildings'][number],
  siteRecord?: ProjectSite | null
): Promise<void> {
  const page = pdfDoc.addPage([595.28, 841.89]);
  const W = 595.28, H = 841.89, M = 26, CW = W - M * 2;
  const NAVY = rgb(0.059, 0.161, 0.259); // #0f2942
  const GOLD = rgb(0.851, 0.467, 0.024); // #d97706
  const LBL_BG = rgb(0.89, 0.92, 0.95);
  const BORDER = rgb(0.68, 0.74, 0.8);
  const DARK = rgb(0.09, 0.12, 0.15);
  const GREEN = rgb(0.06, 0.35, 0.22);

  const norm = (s: string | undefined | null) => String(s || '').trim().toLowerCase();
  const chkBox = (checked: boolean, label: string) => ({ checked, label });

  let y = H;
  // Navy & Gold Header Banner matching Solar Servey Form.pdf
  page.drawRectangle({ x: 0, y: H - 46, width: W, height: 46, color: NAVY });
  page.drawRectangle({ x: 0, y: H - 51, width: W, height: 5, color: GOLD });
  page.drawText('SOLAR SITE SURVEY', { x: M, y: H - 23, size: 16.5, font: fontBold, color: rgb(1, 1, 1) });
  page.drawText(safePdfText(`Tick the boxes & verify measurements  |  ${project.title}  |  ${b.siteName}`), {
    x: M, y: H - 37, size: 7.6, font, color: rgb(0.85, 0.89, 0.94),
  });
  const refBadge = `${b.siteCode}-${b.building.building_code}`;
  page.drawText(refBadge, { x: W - M - fontBold.widthOfTextAtSize(refBadge, 10), y: H - 25, size: 10, font: fontBold, color: GOLD });
  y = H - 58;

  const drawSecBar = (num: string, title: string, hint = '') => {
    page.drawRectangle({ x: M, y: y - 14.5, width: CW, height: 14.5, color: NAVY });
    page.drawRectangle({ x: M + 4, y: y - 12.2, width: 11, height: 10, color: GOLD });
    page.drawText(num, { x: M + 7, y: y - 10, size: 7.5, font: fontBold, color: NAVY });
    page.drawText(title, { x: M + 20, y: y - 10.5, size: 8.3, font: fontBold, color: rgb(1, 1, 1) });
    if (hint) {
      page.drawText(safePdfText(hint).slice(0, 75), {
        x: M + 20 + fontBold.widthOfTextAtSize(title, 8.3) + 8,
        y: y - 10,
        size: 6.7,
        font,
        color: rgb(0.82, 0.86, 0.91),
      });
    }
    y -= 16.5;
  };

  const drawFieldRow = (cells: Array<{ lbl: string; val: string; w: number; lw?: number }>, h = 16.5) => {
    let x = M;
    cells.forEach((c) => {
      const lw = c.lw ?? Math.min(78, c.w * 0.42);
      page.drawRectangle({ x, y: y - h, width: lw, height: h, color: LBL_BG, borderColor: BORDER, borderWidth: 0.45 });
      page.drawRectangle({ x: x + lw, y: y - h, width: c.w - lw, height: h, color: rgb(1, 1, 1), borderColor: BORDER, borderWidth: 0.45 });
      page.drawText(safePdfText(c.lbl), { x: x + 3, y: y - (h / 2) - 2.3, size: 6.5, font: fontBold, color: DARK });
      const maxChars = Math.max(8, Math.floor((c.w - lw - 6) / 3.65));
      page.drawText(safePdfText(c.val).slice(0, maxChars), { x: x + lw + 3, y: y - (h / 2) - 2.3, size: 7, font, color: DARK });
      x += c.w;
    });
    y -= h + 1.5;
  };

  const drawCheckCell = (
    x: number,
    topY: number,
    w: number,
    h: number,
    lbl: string,
    options: Array<{ checked: boolean; label: string }>,
    lw = 62
  ) => {
    page.drawRectangle({ x, y: topY - h, width: lw, height: h, color: LBL_BG, borderColor: BORDER, borderWidth: 0.45 });
    page.drawRectangle({ x: x + lw, y: topY - h, width: w - lw, height: h, color: rgb(1, 1, 1), borderColor: BORDER, borderWidth: 0.45 });
    page.drawText(safePdfText(lbl), { x: x + 3, y: topY - (h / 2) - 2.2, size: 6.4, font: fontBold, color: DARK });
    let ox = x + lw + 4;
    let oy = topY - (h / 2) - 2.3;
    const rightLimit = x + w - 4;
    const multiLine = options.reduce((acc, o) => acc + 10 + font.widthOfTextAtSize(o.label, 6.2) + 7, 0) > (w - lw - 6);
    if (multiLine) oy = topY - 7.8;

    options.forEach((opt) => {
      const textW = font.widthOfTextAtSize(safePdfText(opt.label), 6.2);
      const itemW = 9 + textW + 6.5;
      if (ox + itemW > rightLimit && ox > x + lw + 6) {
        ox = x + lw + 4;
        oy -= 8.8;
      }
      const bx = ox;
      const by = oy - 0.5;
      page.drawRectangle({
        x: bx,
        y: by,
        width: 6.2,
        height: 6.2,
        color: opt.checked ? GREEN : rgb(1, 1, 1),
        borderColor: opt.checked ? GREEN : NAVY,
        borderWidth: 0.6,
      });
      if (opt.checked) {
        page.drawLine({ start: { x: bx + 1.2, y: by + 3.0 }, end: { x: bx + 2.7, y: by + 1.4 }, thickness: 0.9, color: rgb(1, 1, 1) });
        page.drawLine({ start: { x: bx + 2.7, y: by + 1.4 }, end: { x: bx + 5.1, y: by + 4.9 }, thickness: 0.9, color: rgb(1, 1, 1) });
      }
      page.drawText(safePdfText(opt.label), {
        x: bx + 8.3,
        y: oy,
        size: 6.2,
        font: opt.checked ? fontBold : font,
        color: opt.checked ? NAVY : DARK,
      });
      ox += itemW;
    });
  };

  const drawCheckRow = (
    cells: Array<{ lbl: string; options: Array<{ checked: boolean; label: string }>; w: number; lw?: number }>,
    h = 16.5
  ) => {
    let x = M;
    cells.forEach((c) => {
      drawCheckCell(x, y, c.w, h, c.lbl, c.options, c.lw ?? Math.min(68, c.w * 0.34));
      x += c.w;
    });
    y -= h + 1.5;
  };

  // SECTION 1: BUILDING
  drawSecBar('1', 'BUILDING');
  drawFieldRow([
    { lbl: 'Site name', val: b.siteName, w: CW * 0.68 },
    { lbl: 'Survey Date', val: b.building.survey_date || '-', w: CW * 0.32, lw: 52 },
  ]);
  drawFieldRow([
    { lbl: 'Building name', val: b.building.building_name, w: CW * 0.60 },
    { lbl: 'GPS', val: b.building.gps_coords || '-', w: CW * 0.40, lw: 34 },
  ]);
  const contactsTxt = b.contacts.map((c) => `${c.name}${c.mobile ? ` (${c.mobile})` : ''}`).join('; ');
  drawFieldRow([{ lbl: 'Contact person(s)', val: contactsTxt || '-', w: CW, lw: 78 }]);

  // SECTION 2: SPACE AND ROOF (with + notation for multiple N-S x E-W zones + real checkboxes!)
  y -= 2;
  const pInfo = panelLabelOf(
    b.effectiveAssumptions.panel_watt,
    b.effectiveAssumptions.panel_brand,
    b.effectiveAssumptions.panel_model,
    b.effectiveAssumptions.panel_label
  );
  drawSecBar('2', 'SPACE AND ROOF', `Panel: ${pInfo}`);

  const activeBlocks = b.roofBlocks || [];
  const plusParts = activeBlocks.map((r, i) => {
    const lbl = (r.label || `Z${i + 1}`).replace(/^Zone\s*/i, 'Z');
    return r.ns_ft != null && r.ew_ft != null
      ? `${lbl}: ${r.ns_ft}x${r.ew_ft} (${formatBDNumber(r.area_sqft, 0)})`
      : `${lbl}: ${formatBDNumber(r.area_sqft, 0)} sq ft`;
  });
  const plusSummary = plusParts.length > 0 ? plusParts.join(' + ') : '-';
  const zoneLines: string[] = [];
  if (plusSummary.length <= 78) {
    zoneLines.push(plusSummary);
  } else {
    let cur = '';
    plusParts.forEach((p, idx) => {
      const piece = idx === 0 ? p : ` + ${p}`;
      if ((cur + piece).length > 82 && cur) {
        zoneLines.push(cur);
        cur = `+ ${p}`;
      } else {
        cur += piece;
      }
    });
    if (cur) zoneLines.push(cur);
  }
  const zoneRowH = Math.max(17, zoneLines.length * 9 + 6);
  const zLw = 82;
  const totalBoxW = 112;
  page.drawRectangle({ x: M, y: y - zoneRowH, width: zLw, height: zoneRowH, color: LBL_BG, borderColor: BORDER, borderWidth: 0.45 });
  page.drawRectangle({ x: M + zLw, y: y - zoneRowH, width: CW - zLw - totalBoxW, height: zoneRowH, color: rgb(1, 1, 1), borderColor: BORDER, borderWidth: 0.45 });
  page.drawRectangle({ x: M + CW - totalBoxW, y: y - zoneRowH, width: totalBoxW, height: zoneRowH, color: rgb(0.93, 0.98, 0.95), borderColor: BORDER, borderWidth: 0.45 });
  page.drawText(safePdfText(`N-S x E-W Zones (${activeBlocks.length})`), { x: M + 3, y: y - (zoneRowH / 2) - 2, size: 6.2, font: fontBold, color: DARK });
  zoneLines.slice(0, 3).forEach((ln, li) => {
    page.drawText(safePdfText(ln).slice(0, 88), { x: M + zLw + 4, y: y - 9.5 - li * 8.8, size: 6.5, font, color: DARK });
  });
  page.drawText('TOTAL USABLE AREA', { x: M + CW - totalBoxW + 5, y: y - 8, size: 5.5, font: fontBold, color: GREEN });
  page.drawText(`${formatBDNumber(b.totalUsableAreaSqft, 1)} sq ft`, {
    x: M + CW - totalBoxW + 5,
    y: y - zoneRowH + 5,
    size: 8.6,
    font: fontBold,
    color: NAVY,
  });
  y -= zoneRowH + 1.5;

  drawFieldRow([
    { lbl: 'Height (ft)', val: String(b.building.building_height_ft ?? '-'), w: CW * 0.22, lw: 44 },
    { lbl: 'Floors', val: String(b.building.num_floors ?? '-'), w: CW * 0.17, lw: 34 },
    { lbl: 'Panels', val: `${formatBDNumber(b.totalPanels)} pcs`, w: CW * 0.21, lw: 34 },
    { lbl: 'DC / AC', val: `${b.dcKwp.toFixed(2)} kWp / ${b.acKw} kW`, w: CW * 0.25, lw: 36 },
    { lbl: 'Status', val: b.building.data_status, w: CW * 0.15, lw: 30 },
  ], 16);

  const rt = norm(b.building.roof_type);
  const ra = norm(b.building.roof_access);
  const rs = norm(b.building.roof_surface);
  const rc = norm(b.building.roof_condition);
  const wp = norm(b.building.waterproofing);

  drawCheckRow([
    {
      lbl: 'Roof type',
      w: CW * 0.44,
      lw: 42,
      options: [
        chkBox(rt === 'rcc' || (rt.includes('concrete') && !rt.includes('tin')), 'RCC'),
        chkBox(rt === 'tin shed' || (rt.includes('tin') && !rt.includes('concrete')), 'Tin'),
        chkBox(rt.includes('concrete') && rt.includes('tin'), 'Conc+Tin'),
        chkBox(rt === 'other', 'Other'),
      ],
    },
    {
      lbl: 'Access',
      w: CW * 0.34,
      lw: 34,
      options: [
        chkBox(ra === 'stair', 'Stair'),
        chkBox(ra === 'ladder', 'Ladder'),
        chkBox(ra === 'none', 'None'),
        chkBox(ra === 'other', 'Other'),
      ],
    },
    {
      lbl: 'Surface',
      w: CW * 0.22,
      lw: 34,
      options: [
        chkBox(rs === 'flat', 'Flat'),
        chkBox(rs === 'sloped', 'Sloped'),
      ],
    },
  ], 16);

  drawCheckRow([
    {
      lbl: 'Condition',
      w: CW * 0.56,
      lw: 44,
      options: [
        chkBox(rc === 'good', 'Good'),
        chkBox(rc === 'average', 'Average'),
        chkBox(rc.includes('weak') || rc.includes('leak'), 'Weak / Leakage'),
      ],
    },
    {
      lbl: 'Waterproofing',
      w: CW * 0.44,
      lw: 58,
      options: [
        chkBox(wp === 'yes', 'Yes'),
        chkBox(wp === 'no', 'No'),
        chkBox(wp === 'unsure', 'Unsure'),
      ],
    },
  ], 16);

  const obsArr = (() => {
    try { return JSON.parse(b.building.obstacles_json || '[]') as string[]; } catch { return []; }
  })();
  const hasObs = (kw: string) => obsArr.some((x) => norm(x).includes(kw));
  drawCheckRow([
    {
      lbl: 'Obstacles & Shading',
      w: CW,
      lw: 78,
      options: [
        chkBox(hasObs('water'), 'Water tank'),
        chkBox(hasObs('lift'), 'Lift room'),
        chkBox(hasObs('stair'), 'Stair head'),
        chkBox(hasObs('dish') || hasObs('antenna'), 'Dish/antenna'),
        chkBox(hasObs('tree'), 'Tree shade'),
        chkBox(hasObs('building'), 'Bldg shade'),
        chkBox(hasObs('none'), 'None'),
        chkBox(Boolean(b.building.obstacles_other) || hasObs('other'), 'Other'),
      ],
    },
  ], 21);

  const rPhotos = (() => {
    try { return JSON.parse(b.building.photos_json || '[]') as string[]; } catch { return []; }
  })();
  const hasRP = (kw: string) => rPhotos.some((x) => norm(x).includes(kw));
  drawCheckRow([
    {
      lbl: 'ROOF PHOTOS',
      w: CW,
      lw: 62,
      options: [
        chkBox(hasRP('full'), 'Roof full view'),
        chkBox(hasRP('open') || hasRP('free'), 'Free / open space'),
        chkBox(hasRP('shad'), 'Shading objects'),
        chkBox(hasRP('access'), 'Roof access'),
      ],
    },
  ], 15.5);

  if (b.rowGapNotes.length > 0) {
    drawFieldRow([{ lbl: 'Gap opt.', val: b.rowGapNotes.join(' | '), w: CW, lw: 42 }], 15);
  }

  // SECTION 3: ELECTRICAL
  y -= 2;
  const el = b.electrical;
  const siteProfile = parseSiteCommonProfile(siteRecord?.site_common_profile_json, siteRecord);
  const assignedSub = b.building.assigned_substation_id
    ? siteProfile.substations.find((x) => x.id === b.building.assigned_substation_id)
    : undefined;
  const totalSiteSubKva = getSiteSubstationTotalKva(siteProfile);
  const substationDisplay = assignedSub
    ? `${assignedSub.label}${assignedSub.kva ? ` (${assignedSub.kva} kVA)` : ''}`
    : el.substation_kva || (totalSiteSubKva > 0 ? `${totalSiteSubKva} kVA (site total)` : '-');
  const assignedGenIds = parseGeneratorIds(b.building.assigned_generator_ids_json);
  const assignedGenLabels = assignedGenIds
    .map((id) => siteProfile.generators.find((g) => g.id === id))
    .filter((g): g is NonNullable<typeof g> => Boolean(g))
    .map((g) => `${g.label}${g.kva ? ` (${g.kva} kVA)` : ''}`);
  const genDisplay = assignedGenLabels.length > 0 ? assignedGenLabels.join(', ') : el.generator_kva || '-';
  const sanctionedDisplay = el.sanctioned_load_kw
    ? `${el.sanctioned_load_kw} kW`
    : siteProfile.merged_sanctioned_load_kw
    ? `${siteProfile.merged_sanctioned_load_kw} kW (site merged)`
    : '-';

  drawSecBar('3', 'ELECTRICAL', assignedSub || assignedGenLabels.length > 0 ? `Assigned: ${assignedSub ? assignedSub.label : 'Site Sub'}${assignedGenLabels.length > 0 ? ` | ${assignedGenLabels.length} Gen` : ''}` : '');
  drawFieldRow([
    { lbl: 'Utility', val: el.utility || siteProfile.utility || '-', w: CW * 0.34, lw: 34 },
    { lbl: 'Substation', val: substationDisplay, w: CW * 0.42, lw: 46 },
    { lbl: 'Volt ratio', val: assignedSub?.voltage_ratio || el.voltage_ratio || '-', w: CW * 0.24, lw: 42 },
  ], 15.5);
  drawFieldRow([
    { lbl: 'MDB busbar', val: el.mdb_busbar_a ? `${el.mdb_busbar_a} A` : '-', w: CW * 0.26, lw: 48 },
    { lbl: 'Sanctioned', val: sanctionedDisplay, w: CW * 0.36, lw: 48 },
    { lbl: 'MDB place', val: el.mdb_location || '-', w: CW * 0.38, lw: 44 },
  ], 15.5);
  drawFieldRow([
    { lbl: 'Avg kWh/mo', val: el.avg_monthly_kwh || siteProfile.avg_monthly_kwh || '-', w: CW * 0.28, lw: 48 },
    { lbl: 'Tariff', val: el.tariff_category || siteProfile.tariff_category || '-', w: CW * 0.26, lw: 30 },
    { lbl: 'Gen / PF', val: `${genDisplay} | PF ${el.pf || siteProfile.pf || '0.95'}`, w: CW * 0.46, lw: 38 },
  ], 15.5);

  const ph = norm(el.phase);
  const subB = norm(el.substation_to_building);
  drawCheckRow([
    {
      lbl: 'Earthing',
      w: CW * 0.26,
      lw: 38,
      options: [chkBox(norm(el.earthing) === 'yes', 'Yes'), chkBox(norm(el.earthing) === 'no', 'No')],
    },
    {
      lbl: 'Phase',
      w: CW * 0.36,
      lw: 32,
      options: [chkBox(ph.includes('1') || ph.includes('single'), '1-phase'), chkBox(ph.includes('3') || ph.includes('three'), '3-phase')],
    },
    {
      lbl: 'Spare breaker',
      w: CW * 0.38,
      lw: 56,
      options: [chkBox(norm(el.spare_breaker_space) === 'yes', 'Yes'), chkBox(norm(el.spare_breaker_space) === 'no', 'No')],
    },
  ], 15.5);

  drawCheckRow([
    {
      lbl: 'Sub-Stn to bldg',
      w: CW * 0.62,
      lw: 64,
      options: [
        chkBox(subB.includes('over'), 'Overhead'),
        chkBox(subB.includes('under'), 'Underground'),
        chkBox(subB.includes('both'), 'Both'),
      ],
    },
    {
      lbl: 'ATS',
      w: CW * 0.38,
      lw: 30,
      options: [chkBox(norm(el.ats_available) === 'yes', 'Yes'), chkBox(norm(el.ats_available) === 'no', 'No')],
    },
  ], 15.5);

  // MCCB Row
  const mCols = CW / 5;
  const mccbList = b.mccbRows.slice(0, 4);
  page.drawRectangle({ x: M, y: y - 13.5, width: CW, height: 13.5, color: NAVY });
  ['MCCB', 'MCCB 1', 'MCCB 2', 'MCCB 3', 'MCCB 4'].forEach((h, i) => {
    page.drawText(h, { x: M + i * mCols + 4, y: y - 9.8, size: 6.7, font: fontBold, color: rgb(1, 1, 1) });
  });
  y -= 13.5;
  ['Rating (A)', 'Cable (RM) / Load'].forEach((lbl, ri) => {
    page.drawRectangle({ x: M, y: y - 14, width: mCols, height: 14, color: LBL_BG, borderColor: BORDER, borderWidth: 0.45 });
    page.drawText(lbl, { x: M + 4, y: y - 9.8, size: 6.5, font: fontBold, color: DARK });
    for (let c = 0; c < 4; c++) {
      const m = mccbList[c];
      const val = ri === 0 ? (m?.rating_a ? `${m.rating_a} A` : '-') : (m ? `${m.cable_rm || '-'} RM / ${m.max_load_a || '-'} A` : '-');
      page.drawRectangle({ x: M + (c + 1) * mCols, y: y - 14, width: mCols, height: 14, borderColor: BORDER, borderWidth: 0.45 });
      page.drawText(safePdfText(val), { x: M + (c + 1) * mCols + 4, y: y - 9.8, size: 6.5, font, color: DARK });
    }
    y -= 14;
  });
  y -= 1.5;
  drawFieldRow([
    { lbl: 'IEC MCCB', val: `${b.electricalCheck.requiredMccbA} A (${b.electricalCheck.mccbStatus}${b.electricalCheck.recommendedMccbA ? ` -> ${b.electricalCheck.recommendedMccbA}A` : ''})`, w: CW * 0.44, lw: 44 },
    { lbl: 'IEC Cable', val: `${b.electricalCheck.recommendedCableLabel || `${b.electricalCheck.requiredCableRm} RM`} · Ib ${b.electricalCheck.fullLoadCurrentA}A · Iz ${b.electricalCheck.cableDeratedAmpacityA}A · Vd ${b.electricalCheck.voltageDropPct}%`, w: CW * 0.56, lw: 44 },
  ], 15.5);

  const ePhotos = el.electrical_photos || [];
  const hasEP = (kw: string) => ePhotos.some((x) => norm(x).includes(kw));
  drawCheckRow([
    {
      lbl: 'ELEC. PHOTOS',
      w: CW,
      lw: 62,
      options: [
        chkBox(hasEP('closed'), 'MDB panel (closed)'),
        chkBox(hasEP('inside') || hasEP('busbar'), 'MDB inside (busbar + breakers)'),
        chkBox(hasEP('rating') || hasEP('plate'), 'MCCB rating plates'),
      ],
    },
  ], 15.5);

  // SECTION 4: NEW POWER LINE
  y -= 2;
  const nl = b.powerLine;
  drawSecBar('4', 'NEW POWER LINE', 'only if needed');
  const nlObs = nl.obstacles || [];
  const hasNlO = (kw: string) => nlObs.some((x) => norm(x).includes(kw));
  drawCheckRow([
    {
      lbl: 'New line needed',
      w: CW * 0.38,
      lw: 64,
      options: [chkBox(norm(nl.needed) === 'yes', 'Yes'), chkBox(norm(nl.needed) === 'no', 'No')],
    },
    {
      lbl: 'How to draw',
      w: CW * 0.62,
      lw: 52,
      options: [chkBox(norm(nl.method).includes('over'), 'Overhead'), chkBox(norm(nl.method).includes('under'), 'Underground')],
    },
  ], 15.5);
  drawFieldRow([
    { lbl: 'Approx. length', val: nl.approx_length_rm ? `${nl.approx_length_rm} RM` : '-', w: CW * 0.32, lw: 62 },
    { lbl: 'Route desc.', val: nl.route_description || '-', w: CW * 0.68, lw: 52 },
  ], 15.5);
  drawCheckRow([
    {
      lbl: 'Line obstacles',
      w: CW,
      lw: 62,
      options: [
        chkBox(hasNlO('road'), 'Road'),
        chkBox(hasNlO('drain'), 'Drain'),
        chkBox(hasNlO('tree'), 'Tree'),
        chkBox(hasNlO('other'), 'Other'),
      ],
    },
  ], 15);

  // SECTION 5: SKETCH + LIVE SINGLE-PAGE MULTI-ZONE 2D AUTO LAYOUT (ALL ZONES + N/S/E/W SPACE!)
  y -= 2;
  const validZones = activeBlocks.filter((blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0);
  drawSecBar(
    '5',
    'SKETCH',
    `All Zones on Single Page (${validZones.length || 1} zone(s)) — N/S/E/W Space Markings (Final by Design Team)`
  );
  const sketchH = Math.max(122, y - 34);
  const sketchW = CW * 0.72;
  page.drawRectangle({ x: M, y: y - sketchH, width: sketchW, height: sketchH, color: rgb(0.99, 0.995, 1), borderColor: BORDER, borderWidth: 0.8 });

  if (validZones.length > 0) {
    const zCount = validZones.length;
    const cols = zCount === 1 ? 1 : zCount <= 4 ? 2 : 3;
    const rows = Math.ceil(zCount / cols);
    const pad = 4;
    const cellW = (sketchW - pad * (cols + 1)) / cols;
    const cellH = (sketchH - pad * (rows + 1)) / rows;
    const pLenIn = b.effectiveAssumptions.panel_length_ft * 12;
    const pWidIn = b.effectiveAssumptions.panel_width_in;
    const jGap = Number(b.effectiveAssumptions.joint_gap_in || 0);

    validZones.forEach((blk, zIdx) => {
      const col = zIdx % cols;
      const row = Math.floor(zIdx / cols);
      const cx = M + pad + col * (cellW + pad);
      const cyTop = y - pad - row * (cellH + pad);
      const calc = calcBlockPanels(blk, b.effectiveAssumptions, el.blockage_every_ft, el.blockage_width_ft);

      // Sub-box frame for this Zone
      page.drawRectangle({ x: cx, y: cyTop - cellH, width: cellW, height: cellH, color: rgb(1, 1, 1), borderColor: rgb(0.75, 0.81, 0.87), borderWidth: 0.55 });
      const titleTxt = safePdfText(`Z${zIdx + 1}: ${blk.ns_ft}x${blk.ew_ft}ft | ${calc.rows}x${calc.panelsPerRow}=${calc.panels}p | Gap ${calc.effectiveGapIn}"`);
      page.drawText(titleTxt.slice(0, zCount <= 2 ? 48 : 30), { x: cx + 3, y: cyTop - 9, size: zCount === 1 ? 6.6 : 5.4, font: fontBold, color: NAVY });

      // Inner drawing area reserving space for N/S/E/W margin labels
      const innerX = cx + 16;
      const innerYTop = cyTop - 19;
      const innerW = Math.max(12, cellW - 32);
      const innerH = Math.max(12, cellH - 31);

      const nsIn = Number(blk.ns_ft) * 12;
      const ewIn = Number(blk.ew_ft) * 12;
      const sc = Math.min(innerW / ewIn, innerH / nsIn);
      const rw = ewIn * sc;
      const rh = nsIn * sc;
      const rx = innerX + (innerW - rw) / 2;
      const ry = innerYTop - (innerH - rh) / 2;

      // Roof outline
      page.drawRectangle({ x: rx, y: ry - rh, width: rw, height: rh, borderColor: NAVY, borderWidth: 0.9, color: rgb(0.95, 0.975, 1) });

      const usedEwIn = calc.panelsPerRow > 0 ? calc.panelsPerRow * pWidIn + Math.max(0, calc.panelsPerRow - 1) * jGap : 0;
      const startNs = Math.max(0, (nsIn - calc.usedNsIn) / 2);
      const startEw = Math.max(0, (ewIn - usedEwIn) / 2);
      for (let r = 0; r < calc.rows; r++) {
        const pyIn = startNs + r * (pLenIn + calc.effectiveGapIn);
        const py = ry - pyIn * sc;
        const ph = pLenIn * sc;
        for (let c = 0; c < calc.panelsPerRow; c++) {
          const px = rx + (startEw + c * (pWidIn + jGap)) * sc;
          page.drawRectangle({
            x: px,
            y: py - ph,
            width: Math.max(0.8, pWidIn * sc),
            height: Math.max(0.8, ph),
            color: rgb(0.118, 0.227, 0.541),
            borderColor: rgb(0.58, 0.77, 0.99),
            borderWidth: 0.15,
          });
        }
      }

      // Explicit N / S / E / W edge free-space labels (ft)
      const nsEachFt = (startNs / 12).toFixed(1);
      const ewEachFt = (startEw / 12).toFixed(1);
      const dirSz = zCount === 1 ? 5.6 : 4.6;
      const nLbl = `N (${nsEachFt}ft)`;
      const sLbl = `S (${nsEachFt}ft)`;
      page.drawText(nLbl, { x: rx + Math.max(0, (rw - fontBold.widthOfTextAtSize(nLbl, dirSz)) / 2), y: ry + 2, size: dirSz, font: fontBold, color: NAVY });
      page.drawText(sLbl, { x: rx + Math.max(0, (rw - fontBold.widthOfTextAtSize(sLbl, dirSz)) / 2), y: ry - rh - 6.5, size: dirSz, font: fontBold, color: NAVY });
      page.drawText(`W`, { x: rx - 7, y: ry - rh / 2, size: dirSz, font: fontBold, color: NAVY });
      page.drawText(`${ewEachFt}'`, { x: rx - 12, y: ry - rh / 2 - 5, size: Math.max(3.8, dirSz - 0.8), font, color: rgb(0.25, 0.35, 0.45) });
      page.drawText(`E`, { x: rx + rw + 2, y: ry - rh / 2, size: dirSz, font: fontBold, color: NAVY });
      page.drawText(`${ewEachFt}'`, { x: rx + rw + 1.5, y: ry - rh / 2 - 5, size: Math.max(3.8, dirSz - 0.8), font, color: rgb(0.25, 0.35, 0.45) });
    });
  } else {
    page.drawText('No N-S / E-W zone measurements entered yet.', { x: M + 12, y: y - sketchH / 2, size: 8, font, color: rgb(0.45, 0.5, 0.55) });
  }

  // Right-side Surveyor & Team / Signature box
  const sx = M + sketchW + 6;
  const sw = CW - sketchW - 6;
  const halfH = (sketchH - 6) / 2;
  page.drawRectangle({ x: sx, y: y - halfH, width: sw, height: halfH, borderColor: BORDER, borderWidth: 0.6, color: rgb(1, 1, 1) });
  page.drawText('Surveyor & Team', { x: sx + 5, y: y - 11, size: 7.2, font: fontBold, color: NAVY });
  const leadTxt = [b.building.surveyor_name, b.building.surveyor_mobile].filter(Boolean).join(' / ') || '-';
  page.drawText(safePdfText(`Lead: ${leadTxt}`).slice(0, 26), { x: sx + 5, y: y - 24, size: 6.5, font, color: DARK });
  b.surveyorTeam.slice(0, 3).forEach((tm, i) => {
    page.drawText(safePdfText(`- ${tm.name}${tm.role ? ` (${tm.role})` : ''}`).slice(0, 26), { x: sx + 5, y: y - 35 - i * 9.5, size: 6.2, font, color: DARK });
  });
  if ((b.building as any).same_design_group) {
    page.drawText(safePdfText(`Same: ${(b.building as any).same_design_group}`).slice(0, 26), { x: sx + 5, y: y - halfH + 6, size: 5.8, font: fontBold, color: GREEN });
  }

  const sigY = y - halfH - 6;
  page.drawRectangle({ x: sx, y: sigY - halfH, width: sw, height: halfH, borderColor: BORDER, borderWidth: 0.6, color: rgb(1, 1, 1) });
  page.drawText('Signature & Remarks', { x: sx + 5, y: sigY - 11, size: 7.2, font: fontBold, color: NAVY });
  page.drawText(safePdfText(b.building.signature_note || '').slice(0, 26), { x: sx + 5, y: sigY - 24, size: 6.4, font, color: DARK });
  page.drawLine({ start: { x: sx + 8, y: sigY - halfH + 19 }, end: { x: sx + sw - 8, y: sigY - halfH + 19 }, thickness: 0.5, color: BORDER });
  page.drawText(`Revision: ${b.building.revision_status}`, { x: sx + 5, y: sigY - halfH + 6, size: 6.0, font, color: rgb(0.35, 0.4, 0.46) });

  // Footer
  page.drawText(`Preliminary 2D multi-zone layout (Panel: ${b.effectiveAssumptions.panel_watt}W) - Final design by Design Team`, { x: M, y: 15, size: 6.5, font, color: rgb(0.35, 0.4, 0.46) });
  const credit = safePdfText(FILE_AUTHOR_FOOTER);
  page.drawText(credit, { x: W - M - fontBold.widthOfTextAtSize(credit, 6.6), y: 15, size: 6.6, font: fontBold, color: NAVY });
}

export async function generateSolarBuildingSurveyPdf(input: SolarReportInput, buildingId: number): Promise<Buffer> {
  const { project, sites, buildings, progressRows } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type);
  const b = summary.buildings.find((x) => x.building.id === buildingId);
  if (!b) throw new Error('Building not found.');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(safePdfText(`Solar Site Survey - ${b.building.building_name}`));
  pdfDoc.setAuthor(FILE_AUTHOR_METADATA);
  pdfDoc.setCreator(FILE_AUTHOR_NAME);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const siteRecord = sites.find((s) => s.id === b.building.site_id) || null;
  await drawBuildingSurveyPage(pdfDoc, font, fontBold, project, b, siteRecord);
  return Buffer.from(await pdfDoc.save());
}

/**
 * 1-Click Combined PDF containing ALL Solar Site Survey Forms for a single Site (1 page per building).
 */
export async function generateSolarSiteAllSurveysPdf(input: SolarReportInput, siteId: number): Promise<Buffer> {
  const { project, sites, buildings, progressRows } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type);
  const siteSummary = summary.sites.find((s) => s.site.id === siteId);
  if (!siteSummary) throw new Error('Site not found.');
  if (siteSummary.buildings.length === 0) {
    throw new Error('No buildings found under this site to export survey forms.');
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(safePdfText(`All Solar Survey Forms - ${siteSummary.site.site_name}`));
  pdfDoc.setAuthor(FILE_AUTHOR_METADATA);
  pdfDoc.setCreator(FILE_AUTHOR_NAME);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  for (const b of siteSummary.buildings) {
    await drawBuildingSurveyPage(pdfDoc, font, fontBold, project, b, siteSummary.site);
  }
  return Buffer.from(await pdfDoc.save());
}

// =========================================================================
// 6. FIELD-READY EXCEL SURVEY ENTRY TEMPLATE (.xlsx) WITH DROPDOWNS & ROUND-TRIP
// =========================================================================
function colIndexToLetter(col1Based: number): string {
  let n = col1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export async function generateSolarImportTemplateExcel(
  projectTitle = 'Solar Project',
  existingData?: { sites: ProjectSite[]; buildings: SolarBuilding[] }
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = FILE_AUTHOR_METADATA;
  wb.lastModifiedBy = FILE_AUTHOR_NAME;

  const ws = wb.addWorksheet('Solar Survey Data');
  const listsWs = wb.addWorksheet('Dropdown Lists');

  const dropdowns: Record<string, string[]> = {
    roofType: ['RCC', 'Tin Shed', 'Concrete + Tin', 'Other'],
    roofAccess: ['Stair', 'Ladder', 'None', 'Other'],
    roofSurface: ['Flat', 'Sloped'],
    roofCondition: ['Good', 'Average', 'Weak/Leakage'],
    yesNoUnsure: ['Yes', 'No', 'Unsure'],
    yesNo: ['Yes', 'No'],
    dataStatus: ['Measured', 'Approx', 'Not suitable'],
    phase: ['3-phase', '1-phase'],
    subToBld: ['Overhead', 'Underground', 'Both'],
    lineMethod: ['Overhead', 'Underground'],
  };
  const ddKeys = Object.keys(dropdowns);
  ddKeys.forEach((k, ci) => {
    const col = ci + 1;
    listsWs.getCell(1, col).value = k;
    listsWs.getCell(1, col).font = { bold: true };
    dropdowns[k].forEach((val, vi) => {
      listsWs.getCell(vi + 2, col).value = val;
    });
    listsWs.getColumn(col).width = 18;
  });

  const colDefs: Array<{ group: string; header: string; width: number; dd?: keyof typeof dropdowns }> = [
    { group: '1. BUILDING & CONTACTS', header: 'Site Name', width: 22 },
    { group: '1. BUILDING & CONTACTS', header: 'Division', width: 14 },
    { group: '1. BUILDING & CONTACTS', header: 'Building Name', width: 22 },
    { group: '1. BUILDING & CONTACTS', header: 'Survey Date', width: 13 },
    { group: '1. BUILDING & CONTACTS', header: 'GPS Coordinates', width: 20 },
    { group: '1. BUILDING & CONTACTS', header: 'Contact Persons (Name:Mobile; ...)', width: 28 },
    { group: '1. BUILDING & CONTACTS', header: 'Surveyor Name', width: 18 },
    { group: '1. BUILDING & CONTACTS', header: 'Surveyor Mobile', width: 15 },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Height (ft)', width: 11 },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Floors', width: 9 },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Roof Type', width: 15, dd: 'roofType' },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Roof Access', width: 13, dd: 'roofAccess' },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Roof Surface', width: 13, dd: 'roofSurface' },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Roof Condition', width: 15, dd: 'roofCondition' },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Waterproofing', width: 13, dd: 'yesNoUnsure' },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Obstacles (comma separated)', width: 24 },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Obstacles Other', width: 18 },
    { group: '2. SPACE, ROOF & TICK-MARKS', header: 'Roof Photos', width: 22 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 1 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 1 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 2 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 2 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 3 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 3 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 4 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 4 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 5 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 5 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 6 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 6 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 7 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 7 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'NS Part 8 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'EW Part 8 (ft)', width: 12 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'Total Usable Area (sq ft)', width: 18 },
    { group: 'NS / EW MEASUREMENTS (PART 1..8)', header: 'Data Status', width: 13, dd: 'dataStatus' },
    { group: '3. ELECTRICAL & MCCB', header: 'Utility', width: 14 },
    { group: '3. ELECTRICAL & MCCB', header: 'Sub-station Capacity (kVA)', width: 17 },
    { group: '3. ELECTRICAL & MCCB', header: 'Voltage Ratio', width: 13 },
    { group: '3. ELECTRICAL & MCCB', header: 'MDB Busbar (A)', width: 13 },
    { group: '3. ELECTRICAL & MCCB', header: 'MDB Location', width: 16 },
    { group: '3. ELECTRICAL & MCCB', header: 'Sanctioned Load (kW)', width: 15 },
    { group: '3. ELECTRICAL & MCCB', header: 'Avg Monthly kWh', width: 14 },
    { group: '3. ELECTRICAL & MCCB', header: 'Tariff Category', width: 13 },
    { group: '3. ELECTRICAL & MCCB', header: 'Earthing', width: 10, dd: 'yesNo' },
    { group: '3. ELECTRICAL & MCCB', header: 'Phase', width: 11, dd: 'phase' },
    { group: '3. ELECTRICAL & MCCB', header: 'Spare Breaker', width: 12, dd: 'yesNo' },
    { group: '3. ELECTRICAL & MCCB', header: 'Sub-station to Building', width: 16, dd: 'subToBld' },
    { group: '3. ELECTRICAL & MCCB', header: 'Generator (kVA)', width: 13 },
    { group: '3. ELECTRICAL & MCCB', header: 'PF', width: 8 },
    { group: '3. ELECTRICAL & MCCB', header: 'ATS', width: 9, dd: 'yesNo' },
    { group: '3. ELECTRICAL & MCCB', header: 'Existing MCCB (A)', width: 14 },
    { group: '3. ELECTRICAL & MCCB', header: 'Existing Cable (RM)', width: 14 },
    { group: '3. ELECTRICAL & MCCB', header: 'Electrical Photos', width: 20 },
    { group: '4. NEW POWER LINE', header: 'New Line Needed', width: 13, dd: 'yesNo' },
    { group: '4. NEW POWER LINE', header: 'New Line Method', width: 14, dd: 'lineMethod' },
    { group: '4. NEW POWER LINE', header: 'New Line Length (RM)', width: 15 },
    { group: '4. NEW POWER LINE', header: 'New Line Obstacles', width: 16 },
    { group: '4. NEW POWER LINE', header: 'Route Description', width: 22 },
    { group: '4. NEW POWER LINE', header: 'Remarks', width: 24 },
  ];

  ws.columns = colDefs.map((c) => ({ width: c.width }));

  const groupColors: Record<string, string> = {
    '1. BUILDING & CONTACTS': 'FF0F2942',
    '2. SPACE, ROOF & TICK-MARKS': 'FF1E4D3B',
    'NS / EW MEASUREMENTS (PART 1..8)': 'FF92400E',
    '3. ELECTRICAL & MCCB': 'FF1E3A8A',
    '4. NEW POWER LINE': 'FF475569',
  };
  let gStart = 1;
  while (gStart <= colDefs.length) {
    const gName = colDefs[gStart - 1].group;
    let gEnd = gStart;
    while (gEnd < colDefs.length && colDefs[gEnd].group === gName) gEnd++;
    ws.mergeCells(1, gStart, 1, gEnd);
    const cell = ws.getCell(1, gStart);
    cell.value = gName;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: groupColors[gName] || 'FF0F4C2F' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    gStart = gEnd + 1;
  }
  ws.getRow(1).height = 22;

  const hr = ws.addRow(colDefs.map((c) => c.header));
  hr.eachCell((cell, colNum) => {
    const gName = colDefs[colNum - 1].group;
    cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: groupColors[gName] || 'FF0F4C2F' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };
  });
  hr.height = 30;
  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 2 }];

  const ns1Col = 19;
  const totalAreaCol = 35;
  const makeAreaFormula = (rowNum: number) => {
    const pairs: string[] = [];
    for (let p = 0; p < 8; p++) {
      const nsL = colIndexToLetter(ns1Col + p * 2);
      const ewL = colIndexToLetter(ns1Col + p * 2 + 1);
      pairs.push(`${nsL}${rowNum}*${ewL}${rowNum}`);
    }
    const firstL = colIndexToLetter(ns1Col);
    const lastL = colIndexToLetter(ns1Col + 15);
    return `IF(COUNTA(${firstL}${rowNum}:${lastL}${rowNum})>0,${pairs.join('+')},"")`;
  };

  const siteById = new Map((existingData?.sites || []).map((s) => [s.id, s]));
  const existingBuildings = existingData?.buildings || [];

  if (existingBuildings.length > 0) {
    existingBuildings.forEach((bld) => {
      const site = siteById.get(bld.site_id);
      const blocks = (() => {
        try { return JSON.parse(bld.roof_blocks_json || '[]') as Array<{ ns_ft: number | null; ew_ft: number | null; area_sqft: number }>; } catch { return []; }
      })();
      const contacts = (() => {
        try { return JSON.parse(bld.contacts_json || '[]') as Array<{ name: string; mobile: string }>; } catch { return []; }
      })();
      const obs = (() => {
        try { return JSON.parse(bld.obstacles_json || '[]') as string[]; } catch { return []; }
      })();
      const rPhotos = (() => {
        try { return JSON.parse(bld.photos_json || '[]') as string[]; } catch { return []; }
      })();
      const el = (() => {
        try { return JSON.parse(bld.electrical_json || '{}') as Record<string, any>; } catch { return {}; }
      })();
      const nl = (() => {
        try { return JSON.parse(bld.new_power_line_json || '{}') as Record<string, any>; } catch { return {}; }
      })();
      const nsEwVals: Array<number | string> = [];
      for (let p = 0; p < 8; p++) {
        nsEwVals.push(blocks[p]?.ns_ft ?? '');
        nsEwVals.push(blocks[p]?.ew_ft ?? '');
      }
      const contactStr = contacts.length > 0
        ? contacts.map((c) => `${c.name}${c.mobile ? `:${c.mobile}` : ''}`).join('; ')
        : [bld.contact_person, bld.contact_mobile].filter(Boolean).join(':');
      const hasDims = blocks.some((bl) => (bl.ns_ft ?? 0) > 0 && (bl.ew_ft ?? 0) > 0);
      const rowNum = ws.rowCount + 1;
      ws.addRow([
        site?.site_name || projectTitle,
        site?.division || '',
        bld.building_name,
        bld.survey_date || '',
        bld.gps_coords || site?.gps_coords || '',
        contactStr,
        bld.surveyor_name || '',
        bld.surveyor_mobile || '',
        bld.building_height_ft ?? '',
        bld.num_floors ?? '',
        bld.roof_type || 'RCC',
        bld.roof_access || '',
        bld.roof_surface || '',
        bld.roof_condition || '',
        bld.waterproofing || '',
        obs.join(', '),
        bld.obstacles_other || '',
        rPhotos.join(', '),
        ...nsEwVals,
        hasDims ? { formula: makeAreaFormula(rowNum), result: bld.total_usable_area_sqft || 0 } : (bld.total_usable_area_sqft || ''),
        bld.data_status || 'Measured',
        el.utility || '',
        el.substation_kva || '',
        el.voltage_ratio || '',
        el.mdb_busbar_a || '',
        el.mdb_location || '',
        el.sanctioned_load_kw || '',
        el.avg_monthly_kwh || '',
        el.tariff_category || '',
        el.earthing || '',
        el.phase || '',
        el.spare_breaker_space || '',
        el.substation_to_building || '',
        el.generator_kva || '',
        el.pf || '',
        el.ats_available || '',
        el.existing_mccb_text || '',
        el.existing_cable_text || '',
        Array.isArray(el.electrical_photos) ? el.electrical_photos.join(', ') : '',
        nl.needed || '',
        nl.method || '',
        nl.approx_length_rm || '',
        Array.isArray(nl.obstacles) ? nl.obstacles.join(', ') : '',
        nl.route_description || '',
        bld.remarks || '',
      ]);
    });
  } else {
    ws.addRow([
      projectTitle, 'Dhaka', 'Barrak 2', '2026-12-21', '23.8041, 90.3694',
      'Col. Rahman:01711-000001; Engr. Karim:01712-000002', 'Surveyor Name', '01700-000000',
      48, 4, 'RCC', 'Stair', 'Flat', 'Good', 'Yes', 'Water tank, Stair head room', '', 'Roof full view, Free / open space',
      46, 125, '', '', '', '', '', '', '', '', '', '', '', '', '', '',
      { formula: makeAreaFormula(3), result: 5750 }, 'Measured',
      'DESCO', '400', '11/0.4 kV', '630', 'Ground Floor', '200', '18500', 'LT-D1',
      'Yes', '3-phase', 'Yes', 'Underground', '250', '0.95', 'Yes', '100', '16', 'MDB panel (closed)',
      'No', '', '', '', '', 'Main south-facing roof',
    ]);
    ws.addRow([
      projectTitle, 'Dhaka', 'Admin Building', '2026-12-21', '23.8042, 90.3695',
      'Mr. Hasan:01811-000003', 'Surveyor Name', '01700-000000',
      36, 3, 'RCC', 'Stair', 'Flat', 'Good', 'Unsure', 'Water tank', '', 'Roof full view',
      19, 33, 18, 12, 25, 28, 38, 28, '', '', '', '', '', '', '', '',
      { formula: makeAreaFormula(4), result: 2607 }, 'Measured',
      'DESCO', '400', '11/0.4 kV', '400', 'Ground Floor', '120', '9800', 'LT-D1',
      'Yes', '3-phase', 'Yes', 'Overhead', '150', '0.95', 'No', '63', '34', 'MDB inside (busbar + breakers)',
      'No', '', '', '', '', '4 roof zones combined with +',
    ]);
  }

  for (let r = ws.rowCount + 1; r <= 102; r++) {
    ws.getCell(r, totalAreaCol).value = { formula: makeAreaFormula(r) };
  }
  colDefs.forEach((col, ci) => {
    if (!col.dd) return;
    const ddIdx = ddKeys.indexOf(col.dd);
    if (ddIdx < 0) return;
    const colL = colIndexToLetter(ddIdx + 1);
    const listLen = dropdowns[col.dd].length;
    const formulaRef = `'Dropdown Lists'!$${colL}$2:$${colL}$${listLen + 1}`;
    const targetColL = colIndexToLetter(ci + 1);
    (ws as any).dataValidations.add(`${targetColL}3:${targetColL}102`, {
      type: 'list',
      allowBlank: true,
      formulae: [formulaRef],
      showInputMessage: true,
      promptTitle: col.header,
      prompt: `Select from: ${dropdowns[col.dd].join(', ')}`,
    });
  });

  const guide = wb.addWorksheet('Instructions');
  guide.columns = [{ width: 32 }, { width: 78 }];
  const gr = guide.addRow(['Field / Feature', `How to Fill (${FILE_AUTHOR_FOOTER})`]);
  gr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  gr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
  const notes: Array<[string, string]> = [
    ['Round-Trip Safe', 'Existing sites & buildings in this project are pre-filled so you can update missing fields and re-upload cleanly.'],
    ['Site Name', 'Matches existing sites by name, or creates new ones. During Import Wizard you can also force ALL rows into 1 chosen/new Site!'],
    ['Multiple Zones (N-S / E-W)', 'Fill NS Part 1..8 and EW Part 1..8 in feet. Multiple zones automatically combine with + (Zone 1 + Zone 2 + ...).'],
    ['Total Usable Area (sq ft)', 'Auto-calculated by Excel formula when NS/EW values are entered. Manual value allowed only when NS/EW are blank.'],
    ['Tick-Mark Dropdowns', 'Columns like Roof Type, Access, Surface, Condition, Waterproofing, Phase, Earthing, Spare Breaker, ATS have Excel dropdowns!'],
    ['Obstacles (comma separated)', 'Type any combination: Water tank, Lift room, Stair head room, Dish/antenna, Tree shade, Building shade, None.'],
    ['Multiple Contacts', 'Separate multiple contact persons with semicolons: Name:Mobile; Name2:Mobile2.'],
    ['Missing Fields?', 'Leave unknown fields blank! The Smart Import Wizard will ask for missing fields & tick-marks or let you mark "Update Later".'],
    ['Capacity Rule (Single Source)', 'DC kWp = Total Panels × Selected Panel Watt ÷ 1,000. Area/100 used ONLY when N-S & E-W are blank.'],
  ];
  notes.forEach(([k, v]) => guide.addRow([k, v]));

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
