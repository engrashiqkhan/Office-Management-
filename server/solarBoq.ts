import ExcelJS from 'exceljs';
import { aggregateSolarProject, formatBDNumber, round2 } from '../src/lib/solarCalculations.ts';
import type { Project, ProjectSite, SolarBuilding, SolarPolicyRule, SolarSiteProgress } from '../src/types/office.ts';
import { FILE_AUTHOR_FOOTER, FILE_AUTHOR_METADATA, FILE_AUTHOR_NAME } from './workspace.ts';

export interface SolarBoqInput {
  project: Project;
  sites: ProjectSite[];
  buildings: SolarBuilding[];
  progressRows: SolarSiteProgress[];
  policyRule?: SolarPolicyRule | null;
}

const STANDARD_INVERTER_KW = [125, 100, 60, 50, 40, 30, 20, 15, 10, 5];

function breakdownInverters(acKw: number): Map<number, number> {
  const counts = new Map<number, number>();
  let rem = Math.max(0, Math.round(acKw));
  if (rem === 0) return counts;
  if (rem <= 5) {
    counts.set(5, 1);
    return counts;
  }
  for (const sz of STANDARD_INVERTER_KW) {
    if (rem >= sz) {
      const q = Math.floor(rem / sz);
      counts.set(sz, (counts.get(sz) || 0) + q);
      rem -= q * sz;
    }
  }
  if (rem > 0) {
    // Round small remainder up to closest standard small inverter
    const pick = rem <= 5 ? 5 : rem <= 10 ? 10 : 15;
    counts.set(pick, (counts.get(pick) || 0) + 1);
  }
  return counts;
}

function estimateInverterRateBdt(kw: number): number {
  if (kw >= 100) return 520000;
  if (kw >= 60) return 380000;
  if (kw >= 50) return 325000;
  if (kw >= 30) return 225000;
  if (kw >= 20) return 165000;
  if (kw >= 15) return 135000;
  if (kw >= 10) return 95000;
  return 62000;
}

function estimateCableRatePerMeterBdt(label: string): number {
  const numMatch = label.match(/(\d+(?:\.\d+)?)\s*RM/i);
  const runsMatch = label.match(/(\d+)\s*[x×]/i);
  const size = numMatch ? Number(numMatch[1]) : 25;
  const runs = runsMatch ? Number(runsMatch[1]) : 1;
  // Indicative 4-core/3.5-core copper XLPE/PVC market rate in BDT/m
  const table: Array<[number, number]> = [
    [6, 480], [10, 760], [16, 1180], [25, 1820], [35, 2450], [50, 3400],
    [70, 4850], [95, 6500], [120, 8200], [150, 10200], [185, 12600],
    [240, 16200], [300, 20500], [400, 27000],
  ];
  let unit = 1820;
  for (const [sz, rate] of table) {
    if (size <= sz) {
      unit = rate;
      break;
    }
    unit = rate;
  }
  return unit * runs;
}

function estimateMccbRateBdt(amp: number): number {
  if (amp >= 1000) return 98000;
  if (amp >= 630) return 54000;
  if (amp >= 400) return 32000;
  if (amp >= 250) return 18500;
  if (amp >= 160) return 12500;
  if (amp >= 100) return 8200;
  if (amp >= 63) return 5400;
  return 3800;
}

export async function generateSolarBoqExcel(input: SolarBoqInput): Promise<Buffer> {
  const { project, sites, buildings, progressRows, policyRule } = input;
  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json);
  const a = summary.assumptions;
  const includeBattery = a.include_battery_in_report === true;

  const wb = new ExcelJS.Workbook();
  wb.creator = FILE_AUTHOR_METADATA;
  wb.lastModifiedBy = FILE_AUTHOR_NAME;
  wb.created = new Date();

  const NAVY = 'FF0F2942';
  const GREEN = 'FF0F4C2F';
  const LIGHT = 'FFF1F5F9';
  const SOFT_GREEN = 'FFECFDF5';
  const BLUE_TXT = 'FF1D4ED8';
  const BORDER = {
    top: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
  };

  // --- Aggregate quantities from live project data ---
  let rccDcKwp = 0;
  let tinDcKwp = 0;
  const totalInverters = new Map<number, number>();
  const cableMap = new Map<string, { label: string; meters: number }>();
  const mccbMap = new Map<number, number>();
  const siteBreakdownRows: Array<any[]> = [];

  for (const s of summary.sites) {
    if (s.dcKwp <= 0) continue;
    const invs = breakdownInverters(s.acKw);
    invs.forEach((cnt, kw) => totalInverters.set(kw, (totalInverters.get(kw) || 0) + cnt));
    const invTxt = Array.from(invs.entries())
      .sort((x, y) => y[0] - x[0])
      .map(([kw, cnt]) => `${cnt}×${kw}kW`)
      .join(' + ');

    const sBlds = summary.buildings.filter((b) => b.building.site_id === s.site.id && b.dcKwp > 0);
    let sRcc = 0;
    let sTin = 0;
    const sCableParts: string[] = [];

    for (const b of sBlds) {
      if (b.isTinShed) {
        tinDcKwp += b.dcKwp;
        sTin += b.dcKwp;
      } else {
        rccDcKwp += b.dcKwp;
        sRcc += b.dcKwp;
      }
      const cLabel = b.electricalCheck.recommendedCableLabel || `${b.electricalCheck.requiredCableRm} RM`;
      const routeLen = Number(b.powerLine.approx_length_rm) > 0
        ? Number(b.powerLine.approx_length_rm)
        : (a.default_cable_length_m || 30);
      const prevC = cableMap.get(cLabel) || { label: cLabel, meters: 0 };
      prevC.meters += Math.round(routeLen);
      cableMap.set(cLabel, prevC);
      sCableParts.push(`${cLabel} (${Math.round(routeLen)}m)`);

      const recMccb = b.electricalCheck.recommendedMccbA || b.electricalCheck.requiredMccbA || 63;
      mccbMap.set(recMccb, (mccbMap.get(recMccb) || 0) + 1);
    }

    siteBreakdownRows.push([
      s.site.site_code,
      s.site.site_name,
      s.division || '-',
      sBlds.length,
      s.totalPanels,
      round2(s.dcKwp),
      s.acKw,
      round2(sRcc),
      round2(sTin),
      invTxt,
      sCableParts.join('; '),
    ]);
  }

  // Fallback if project has DC capacity but 0 categorized buildings
  const totalDc = round2(summary.totalDcKwp);
  const totalAc = Math.round(summary.totalAcKw);
  const activeSites = Math.max(1, summary.sites.filter((s) => s.dcKwp > 0).length);
  const activeBuildings = Math.max(1, summary.buildings.filter((b) => b.dcKwp > 0).length);
  const estPanels = summary.totalPanels > 0
    ? summary.totalPanels
    : totalDc > 0 ? Math.ceil((totalDc * 1000) / (a.panel_watt || 650)) : 0;

  // --- SHEET 1: PROJECT BOQ ---
  const ws = wb.addWorksheet('Project BOQ');
  ws.columns = [
    { width: 6 },
    { width: 18 },
    { width: 42 },
    { width: 28 },
    { width: 9 },
    { width: 13 },
    { width: 15 },
    { width: 18 },
  ];

  ws.mergeCells('A1:H1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `AUTO-GENERATED SOLAR PV BILL OF QUANTITIES (BOQ) — ${project.title}`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:H2');
  const subCell = ws.getCell('A2');
  subCell.value = `DC: ${formatBDNumber(totalDc, 2)} kWp  |  AC: ${formatBDNumber(totalAc)} kW  |  Panel: ${a.panel_label || `${a.panel_watt}W`}  |  Sites: ${summary.totalSites}  |  Generated: ${new Date().toISOString().slice(0, 10)}  |  Policy: ${policyRule?.version || 'NEM-2025.12'}  |  Author: ${FILE_AUTHOR_METADATA}`;
  subCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF0F2942' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT_GREEN } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 20;

  ws.addRow([]);
  const hdr = ws.addRow(['SL', 'Category', 'Item Description', 'Specification / Basis', 'Unit', 'Qty', 'Unit Rate (BDT)', 'Total (BDT)']);
  hdr.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BORDER;
  });
  hdr.height = 26;

  interface BoqLine {
    cat: string;
    desc: string;
    spec: string;
    unit: string;
    qty: number;
    rate: number;
  }

  const lines: BoqLine[] = [];

  // 1. PV Modules
  if (estPanels > 0) {
    lines.push({
      cat: '1. PV Array',
      desc: `Tier-1 Solar PV Module (${a.panel_watt} Wp)`,
      spec: `${a.panel_brand || 'Tier-1'} ${a.panel_model || ''} (SREDA/IEC approved)`.trim(),
      unit: 'Nos',
      qty: estPanels,
      rate: Math.round(a.panel_watt * 19.5), // ~19.5 BDT/Wp indicative
    });
  }

  // 2. Inverters
  Array.from(totalInverters.entries())
    .sort((x, y) => y[0] - x[0])
    .forEach(([kw, cnt]) => {
      lines.push({
        cat: '2. Inverters',
        desc: `Grid-Tied String Inverter — ${kw} kW AC`,
        spec: '3-phase, 400V, SREDA-approved, IP65, anti-islanding, Type-II SPD',
        unit: 'Nos',
        qty: cnt,
        rate: estimateInverterRateBdt(kw),
      });
    });

  // 3. Mounting Structure (split RCC vs Tin Shed)
  if (rccDcKwp > 0) {
    lines.push({
      cat: '3. Structure',
      desc: 'Hot-Dip Galvanized / Aluminum Mounting Structure (RCC Roof)',
      spec: '10–12° south-facing tilt, BNBC wind load, ballast / chem-anchor',
      unit: 'kWp',
      qty: round2(rccDcKwp),
      rate: 7200,
    });
  }
  if (tinDcKwp > 0) {
    lines.push({
      cat: '3. Structure',
      desc: 'Rail-on-Purlin Mounting Structure (Tin Shed — Conditional)',
      spec: 'Sheet-following aluminum rail, EPDM fasteners (structural cert. req.)',
      unit: 'kWp',
      qty: round2(tinDcKwp),
      rate: 4800,
    });
  }

  // 4. IEC Inverter AC Power Cables
  Array.from(cableMap.values())
    .sort((x, y) => y.meters - x.meters)
    .forEach((c) => {
      lines.push({
        cat: '4. AC Cabling',
        desc: `Inverter AC Feeder Cable — ${c.label}`,
        spec: `IEC 60364-5-52 (${a.cable_insulation || 'XLPE'}, Method ${a.cable_install_method || 'E'}, ${a.ambient_temp_c ?? 40}°C)`,
        unit: 'Meter',
        qty: c.meters,
        rate: estimateCableRatePerMeterBdt(c.label),
      });
    });

  // 5. DC String Solar Cable
  if (totalDc > 0) {
    lines.push({
      cat: '5. DC Cabling',
      desc: 'Solar DC String Cable (4/6 mm² Cu XLPO, 1.5 kV DC)',
      spec: 'TUV EN 50618 UV-resistant + MC4 connectors (est. 14 m/kWp)',
      unit: 'Meter',
      qty: Math.round(totalDc * 14),
      rate: 165,
    });
  }

  // 6. AC MCCBs & Switchgear
  Array.from(mccbMap.entries())
    .sort((x, y) => y[0] - x[0])
    .forEach(([amp, cnt]) => {
      lines.push({
        cat: '6. Protection',
        desc: `ACDB MCCB Breaker — ${amp} A (TP/TPN, 36 kA)`,
        spec: 'IEC 60947-2, thermal-magnetic / electronic trip',
        unit: 'Nos',
        qty: cnt,
        rate: estimateMccbRateBdt(amp),
      });
    });

  if (totalDc > 0) {
    lines.push(
      {
        cat: '6. Protection',
        desc: 'ACDB / Combiner Panel with Type-2 SPD & Busbar',
        spec: 'IP65 outdoor enclosure, Schneider/ABB/equivalent',
        unit: 'Set',
        qty: activeBuildings,
        rate: 28000,
      },
      {
        cat: '7. Earthing & LA',
        desc: 'Earthing Pit (Array DC, Inverter AC & LA Earth) + Copper Strip',
        spec: 'R < 2 Ohm, GI/Copper rod with inspection chamber',
        unit: 'Lot',
        qty: activeSites,
        rate: 45000,
      },
      {
        cat: '7. Earthing & LA',
        desc: 'Lightning Protection / Arrestor System (Conventional / ESE)',
        spec: 'Roof coverage per building height & IEC 62305',
        unit: 'Set',
        qty: activeSites,
        rate: 55000,
      },
      {
        cat: '8. Metering & I&C',
        desc: 'Bidirectional Utility Net Meter + Revenue Meter + Data Logger',
        spec: `SREDA/Utility approved (${policyRule?.version || 'NEM-2025.12'}) + online portal`,
        unit: 'Set',
        qty: activeSites,
        rate: 48000,
      },
      {
        cat: '8. Metering & I&C',
        desc: 'Cable Tray, uPVC/GI Conduit, Civil Pads & Misc. Accessories',
        spec: 'Lump sum proportional to DC capacity',
        unit: 'kWp',
        qty: round2(totalDc),
        rate: 2200,
      },
      {
        cat: '9. Services',
        desc: 'Engineering Design, Transport, Installation, Testing & Commissioning',
        spec: 'Includes SLD, net-metering dossier & safety testing',
        unit: 'kWp',
        qty: round2(totalDc),
        rate: 4200,
      }
    );
  }

  // Optional Battery / EMS when user explicitly toggles ON
  if (includeBattery && summary.emsTotalUnits > 0) {
    lines.push({
      cat: '10. Battery/EMS',
      desc: 'Hybrid PCS + LFP Battery Cabinet + EMS Controller (Optional)',
      spec: `Imported (~${summary.emsTotalKw} kW PCS / ${summary.emsTotalKwh} kWh planning envelope)`,
      unit: 'Unit',
      qty: summary.emsTotalUnits,
      rate: Math.round((summary.emsTotalKwh / Math.max(1, summary.emsTotalUnits)) * 34000),
    });
  }

  const firstDataRow = ws.rowCount + 1;
  lines.forEach((ln, idx) => {
    const rNum = ws.rowCount + 1;
    const row = ws.addRow([
      idx + 1,
      ln.cat,
      ln.desc,
      ln.spec,
      ln.unit,
      ln.qty,
      ln.rate,
      { formula: `F${rNum}*G${rNum}`, result: Math.round(ln.qty * ln.rate) },
    ]);
    row.eachCell((cell, col) => {
      cell.border = BORDER;
      cell.alignment = { vertical: 'middle', wrapText: col === 3 || col === 4, horizontal: col === 1 || col === 5 ? 'center' : col >= 6 ? 'right' : 'left' };
      if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT } };
      if (col === 6) cell.numFmt = ln.unit === 'kWp' ? '#,##0.00' : '#,##0';
      if (col === 7) {
        cell.numFmt = '#,##0';
        cell.font = { name: 'Calibri', size: 10, color: { argb: BLUE_TXT } }; // editable blue market rate
      }
      if (col === 8) cell.numFmt = '#,##0';
    });
    row.height = 20;
  });

  const lastDataRow = Math.max(firstDataRow, ws.rowCount);
  const subRow = ws.rowCount + 1;
  const rSub = ws.addRow(['', '', '', '', '', '', 'Sub-Total (BDT)', { formula: `SUM(H${firstDataRow}:H${lastDataRow})` }]);
  rSub.eachCell((c, col) => {
    c.border = BORDER;
    if (col >= 7) {
      c.font = { bold: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      c.alignment = { horizontal: 'right', vertical: 'middle' };
      if (col === 8) c.numFmt = '#,##0';
    }
  });

  const contRow = ws.rowCount + 1;
  const rCont = ws.addRow(['', '', '', 'Editable % in blue if needed', '%', 0.05, 'Contingency (5%)', { formula: `H${subRow}*F${contRow}` }]);
  rCont.eachCell((c, col) => {
    c.border = BORDER;
    if (col === 6) {
      c.numFmt = '0.0%';
      c.font = { color: { argb: BLUE_TXT } };
      c.alignment = { horizontal: 'right', vertical: 'middle' };
    }
    if (col >= 7) {
      c.alignment = { horizontal: 'right', vertical: 'middle' };
      if (col === 8) c.numFmt = '#,##0';
    }
  });

  const grandRow = ws.rowCount + 1;
  const rGrand = ws.addRow(['', '', '', '', '', '', 'GRAND TOTAL (BDT)', { formula: `H${subRow}+H${contRow}` }]);
  rGrand.eachCell((c, col) => {
    c.border = BORDER;
    if (col >= 7) {
      c.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
      c.alignment = { horizontal: 'right', vertical: 'middle' };
      if (col === 8) c.numFmt = '#,##0';
    }
  });
  rGrand.height = 24;

  const rWp = ws.addRow([
    '', '', '',
    totalDc > 0 ? `Indicative EPC Rate per Wp (based on ${formatBDNumber(totalDc, 2)} kWp DC)` : '',
    '', '', 'BDT / Wp',
    totalDc > 0 ? { formula: `H${grandRow}/(${totalDc}*1000)` } : 0,
  ]);
  rWp.eachCell((c, col) => {
    c.border = BORDER;
    if (col === 8) {
      c.numFmt = '#,##0.00';
      c.font = { bold: true, color: { argb: GREEN } };
      c.alignment = { horizontal: 'right', vertical: 'middle' };
    }
  });

  ws.addRow([]);
  const foot = ws.addRow(['', 'Note:', `Blue numbers (Unit Rate & Contingency %) are editable — totals recalculate automatically in Excel. Indicative planning BOQ only; confirm vendor quotes before procurement. ${FILE_AUTHOR_FOOTER}.`]);
  foot.font = { size: 9, italic: true, color: { argb: 'FF475569' } };
  ws.views = [{ state: 'frozen', ySplit: 4 }];

  // --- SHEET 2: SITE-WISE BREAKDOWN ---
  const ws2 = wb.addWorksheet('Site Breakdown');
  ws2.columns = [
    { width: 10 }, { width: 24 }, { width: 14 }, { width: 10 },
    { width: 12 }, { width: 13 }, { width: 12 }, { width: 13 },
    { width: 13 }, { width: 22 }, { width: 34 },
  ];
  const h2 = ws2.addRow([
    'Site Code', 'Site Name', 'Division', 'Bldgs', 'Panels',
    'DC (kWp)', 'AC (kW)', 'RCC kWp', 'Tin kWp', 'Suggested Inverters', 'IEC AC Cable Runs',
  ]);
  h2.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.border = BORDER;
  });
  h2.height = 24;
  siteBreakdownRows.forEach((arr) => {
    const rr = ws2.addRow(arr);
    rr.eachCell((c, col) => {
      c.border = BORDER;
      c.alignment = { vertical: 'middle', wrapText: col >= 10, horizontal: col >= 4 && col <= 9 ? 'right' : 'left' };
    });
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
