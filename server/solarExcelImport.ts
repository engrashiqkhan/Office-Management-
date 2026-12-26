import ExcelJS from 'exceljs';
import { db } from './db.ts';
import { verifySolarSurveyExcelWithAi } from './aiService.ts';
import { calcSumArea } from '../src/lib/solarCalculations.ts';

export interface ParsedRoofBlock {
  id: string;
  label: string;
  ns_ft: number | null;
  ew_ft: number | null;
  area_sqft: number;
  manual_override: boolean;
}

export interface ParsedContact {
  id: string;
  name: string;
  designation: string;
  mobile: string;
  role: string;
}

export interface ParsedSolarImportRow {
  rowKey: string;
  sourceRowNumber: number;
  include: boolean;
  updateLater: boolean;
  siteName: string;
  division: string;
  siteMatchStatus: 'matched_existing' | 'will_create_new';
  matchedSiteId: number | null;
  matchedSiteCode: string;
  buildingName: string;
  buildingMatchStatus: 'matched_existing' | 'will_create_new';
  matchedBuildingId: number | null;
  surveyDate: string;
  gpsCoords: string;
  contacts: ParsedContact[];
  surveyorName: string;
  surveyorMobile: string;
  buildingHeightFt: string;
  numFloors: string;
  roofType: 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other';
  roofTypeExplicit: boolean;
  roofAccess: 'Stair' | 'Ladder' | 'None' | 'Other' | '';
  roofSurface: 'Flat' | 'Sloped' | '';
  roofCondition: 'Good' | 'Average' | 'Weak/Leakage' | '';
  waterproofing: 'Yes' | 'No' | 'Unsure' | '';
  obstacles: string[];
  obstaclesOther: string;
  obstaclesChecked: boolean;
  roofPhotos: string[];
  roofBlocks: ParsedRoofBlock[];
  totalUsableAreaSqft: number;
  dataStatus: 'Measured' | 'Approx' | 'Not suitable';
  utility: string;
  substationKva: string;
  voltageRatio: string;
  mdbBusbarA: string;
  mdbLocation: string;
  sanctionedLoadKw: string;
  avgMonthlyKwh: string;
  tariffCategory: string;
  earthing: 'Yes' | 'No' | '';
  phase: '1-phase' | '3-phase' | '';
  spareBreaker: 'Yes' | 'No' | '';
  substationToBuilding: 'Overhead' | 'Underground' | 'Both' | '';
  generatorKva: string;
  pf: string;
  atsAvailable: 'Yes' | 'No' | '';
  existingMccbText: string;
  existingCableText: string;
  electricalPhotos: string[];
  newLineNeeded: 'Yes' | 'No' | '';
  newLineMethod: 'Overhead' | 'Underground' | '';
  newLineLengthRm: string;
  newLineObstacles: string[];
  newLineRoute: string;
  remarks: string;
  missingFields: string[];
  mismatchWarnings?: string[];
  keepSeparate?: boolean;
  mergeTargetBuildingId?: number | null;
}

export interface SolarExcelAiAuditInfo {
  usedAi: boolean;
  status: 'verified' | 'warnings' | 'fallback';
  summary: string;
  warnings: string[];
  correctedColumns: string[];
}

export interface ExistingBuildingSnapshot {
  id: number;
  site_id: number;
  site_name: string;
  building_name: string;
  total_usable_area_sqft: number;
  roof_type: string;
  gps_coords: string;
  existing_mccb_text: string;
  existing_cable_text: string;
  remarks: string;
}

export interface SolarExcelPreviewResult {
  fileName: string;
  sheetName: string;
  headerRowNumber: number;
  headers: string[];
  detectedColumns: Array<{ field: string; columnIndex: number; headerLabel: string }>;
  defaultSiteSuggestion: string;
  hasSiteColumn: boolean;
  totalRows: number;
  rowsWithMissingCount: number;
  existingSites: Array<{ id: number; site_code: string; site_name: string; division: string }>;
  existingBuildingsSnapshot?: ExistingBuildingSnapshot[];
  rows: ParsedSolarImportRow[];
  warnings?: string[];
  aiAudit?: SolarExcelAiAuditInfo;
}

const normalizeDigits = (raw: string): string =>
  raw.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

const cleanStr = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const obj = v as any;
    if (obj instanceof Date && !Number.isNaN(obj.getTime())) {
      return obj.toISOString().slice(0, 10);
    }
    if (obj.text !== undefined) return String(obj.text).trim();
    if (obj.result !== undefined) return String(obj.result).trim();
    if (Array.isArray(obj.richText)) return obj.richText.map((t: any) => t.text || '').join('').trim();
  }
  return String(v).trim();
};

const cleanNum = (v: unknown): number | null => {
  const s = normalizeDigits(cleanStr(v)).replace(/,/g, '');
  if (!s) return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const ELECTRICAL_OR_NON_AREA_VALUE_RE =
  /(mccb|breaker|cable|busbar|tpn|spn|mdb|sdb|volt|kva|kwp|kw\b|amp|amps|earthing|phase|tariff|\b\d+(?:\.\d+)?\s*(?:a|v|kv|kva|kw|kwp|mw|rm|mm2?|sqmm|core|hz|pf|bdt|tk)\b|\b\d+\s*[x×c]\s*\d+(?:\.\d+)?\s*(?:rm|mm|sqmm)?\b)/i;

const BD_MOBILE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;

function cleanAreaOrDimNum(
  v: unknown,
  columnLabel: string
): { value: number | null; rejectedReason?: string } {
  const raw = cleanStr(v);
  if (!raw) return { value: null };
  const ascii = normalizeDigits(raw).replace(/,/g, '').trim();
  if (!ascii || /^[-–—]+$/.test(ascii) || /^(n\/?a|none|nil)$/i.test(ascii)) {
    return { value: null };
  }
  if (BD_MOBILE_RE.test(ascii.replace(/[\s\-]/g, ''))) {
    return { value: null, rejectedReason: `Ignored phone number "${raw}" in ${columnLabel}` };
  }
  if (ELECTRICAL_OR_NON_AREA_VALUE_RE.test(ascii)) {
    return {
      value: null,
      rejectedReason: `Blocked electrical/MCCB value "${raw}" from ${columnLabel}`,
    };
  }
  // Allow only plain numeric strings optionally ending in ft / sqft / sq ft / sft / ft2
  const stripped = ascii
    .replace(/\b(sq\.?\s*ft|sqft|sft|ft2|ft²|feet|foot|ft)\b\.?/gi, '')
    .replace(/['′]/g, '')
    .trim();
  if (!/^\d+(?:\.\d+)?$/.test(stripped)) {
    return {
      value: null,
      rejectedReason: `Ignored non-numeric "${raw}" in ${columnLabel}`,
    };
  }
  const n = Number(stripped);
  if (!Number.isFinite(n) || n < 0) return { value: null };
  return { value: n };
}

const normHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const splitList = (raw: string): string[] =>
  raw
    .split(/[,;/|]+/)
    .map((x) => x.trim())
    .filter(Boolean);

const mapRoofType = (raw: string): { value: ParsedSolarImportRow['roofType']; explicit: boolean } => {
  const low = raw.trim().toLowerCase();
  if (!low) return { value: 'RCC', explicit: false };
  if (low.includes('concrete') && low.includes('tin')) return { value: 'Concrete + Tin', explicit: true };
  if (low.includes('tin')) return { value: 'Tin Shed', explicit: true };
  if (low.includes('other')) return { value: 'Other', explicit: true };
  if (low.includes('rcc') || low.includes('concrete') || low.includes('slab')) return { value: 'RCC', explicit: true };
  return { value: 'Other', explicit: true };
};

const mapRoofAccess = (raw: string): ParsedSolarImportRow['roofAccess'] => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low.includes('stair')) return 'Stair';
  if (low.includes('ladder')) return 'Ladder';
  if (low.includes('none') || low === 'no') return 'None';
  return 'Other';
};

const mapRoofSurface = (raw: string): ParsedSolarImportRow['roofSurface'] => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low.includes('slope') || low.includes('pitch')) return 'Sloped';
  if (low.includes('flat')) return 'Flat';
  return '';
};

const mapRoofCondition = (raw: string): ParsedSolarImportRow['roofCondition'] => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low.includes('weak') || low.includes('leak') || low.includes('poor') || low.includes('bad')) return 'Weak/Leakage';
  if (low.includes('avg') || low.includes('average') || low.includes('fair') || low.includes('moderate')) return 'Average';
  if (low.includes('good') || low.includes('strong') || low.includes('ok')) return 'Good';
  return '';
};

const mapYesNoUnsure = (raw: string): ParsedSolarImportRow['waterproofing'] => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low === 'yes' || low === 'y' || low === 'true' || low.includes('done')) return 'Yes';
  if (low === 'no' || low === 'n' || low === 'false' || low.includes('none')) return 'No';
  if (low.includes('unsure') || low.includes('unknown') || low.includes('not sure')) return 'Unsure';
  return '';
};

const mapYesNo = (raw: string): 'Yes' | 'No' | '' => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low === 'yes' || low === 'y' || low === 'true' || low === 'ok' || low === '1') return 'Yes';
  if (low === 'no' || low === 'n' || low === 'false' || low === '0') return 'No';
  return '';
};

const mapPhase = (raw: string): '1-phase' | '3-phase' | '' => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low.includes('1') || low.includes('single')) return '1-phase';
  if (low.includes('3') || low.includes('three')) return '3-phase';
  return '';
};

const mapSubToBld = (raw: string): ParsedSolarImportRow['substationToBuilding'] => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low.includes('both')) return 'Both';
  if (low.includes('under')) return 'Underground';
  if (low.includes('over')) return 'Overhead';
  return '';
};

const mapLineMethod = (raw: string): ParsedSolarImportRow['newLineMethod'] => {
  const low = raw.trim().toLowerCase();
  if (!low) return '';
  if (low.includes('under')) return 'Underground';
  if (low.includes('over')) return 'Overhead';
  return '';
};

const mapDataStatus = (raw: string): ParsedSolarImportRow['dataStatus'] => {
  const low = raw.trim().toLowerCase();
  if (low.includes('not suitable') || low.includes('not feasible') || low === 'no') return 'Not suitable';
  if (low.includes('approx') || low.includes('ground')) return 'Approx';
  return 'Measured';
};

const parseMultiContacts = (rawName: string, rawMob: string): ParsedContact[] => {
  const names = rawName.split(';').map((s) => s.trim()).filter(Boolean);
  const mobs = rawMob.split(';').map((s) => s.trim()).filter(Boolean);
  const out: ParsedContact[] = [];
  if (names.length > 1 || rawName.includes(':')) {
    names.forEach((entry, idx) => {
      if (entry.includes(':')) {
        const [n, m] = entry.split(':').map((x) => x.trim());
        out.push({ id: `cnt_${idx + 1}`, name: n, designation: '', mobile: m || mobs[idx] || '', role: idx === 0 ? 'Primary Contact' : '' });
      } else {
        out.push({ id: `cnt_${idx + 1}`, name: entry, designation: '', mobile: mobs[idx] || '', role: idx === 0 ? 'Primary Contact' : '' });
      }
    });
  } else if (rawName || rawMob) {
    out.push({ id: 'cnt_1', name: rawName, designation: '', mobile: rawMob, role: 'Primary Contact' });
  }
  return out;
};

export function computeMissingSurveyFields(row: {
  gpsCoords?: string;
  surveyDate?: string;
  contacts?: ParsedContact[];
  roofTypeExplicit?: boolean;
  roofAccess?: string;
  roofSurface?: string;
  roofCondition?: string;
  waterproofing?: string;
  obstacles?: string[];
  obstaclesOther?: string;
  obstaclesChecked?: boolean;
  roofBlocks?: ParsedRoofBlock[];
  totalUsableAreaSqft?: number;
  phase?: string;
  earthing?: string;
  spareBreaker?: string;
  atsAvailable?: string;
  existingMccbText?: string;
  existingCableText?: string;
  newLineNeeded?: string;
  dataStatus?: string;
}): string[] {
  if (row.dataStatus === 'Not suitable') return [];
  const missing: string[] = [];
  const hasNsEw = (row.roofBlocks || []).some((b) => (b.ns_ft ?? 0) > 0 && (b.ew_ft ?? 0) > 0);
  if (!hasNsEw && (row.totalUsableAreaSqft ?? 0) <= 0) missing.push('N-S / E-W Measurement');
  if (!(row.gpsCoords || '').trim()) missing.push('GPS');
  const hasContact = (row.contacts || []).some((c) => (c.name || '').trim() || (c.mobile || '').trim());
  if (!hasContact) missing.push('Contact Person');
  if (!(row.surveyDate || '').trim()) missing.push('Survey Date');
  if (!row.roofAccess) missing.push('Roof Access');
  if (!row.roofSurface) missing.push('Roof Surface');
  if (!row.roofCondition) missing.push('Roof Condition');
  if (!row.waterproofing) missing.push('Waterproofing');
  if (!row.obstaclesChecked && (row.obstacles || []).length === 0 && !(row.obstaclesOther || '').trim()) {
    missing.push('Obstacles Tick');
  }
  if (!row.phase) missing.push('Phase');
  if (!row.earthing) missing.push('Earthing');
  if (!row.spareBreaker) missing.push('Spare Breaker');
  if (!(row.existingMccbText || '').trim()) missing.push('Existing MCCB');
  if (!(row.existingCableText || '').trim()) missing.push('Existing Cable');
  if (!row.newLineNeeded) missing.push('New Line Needed');
  return missing;
}

export function buildSolarOcrPreviewPayload(
  projectId: number,
  forms: Array<Record<string, any>>,
  sourceLabel: string,
  targetSiteId?: number | null
): SolarExcelPreviewResult {
  const existingSites = db
    .prepare('SELECT id, site_code, site_name, division FROM project_sites WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Array<{ id: number; site_code: string; site_name: string; division: string }>;
  const existingBuildings = db
    .prepare(
      'SELECT id, site_id, building_name, total_usable_area_sqft, roof_type, gps_coords, electrical_json, remarks FROM solar_buildings WHERE project_id = ?'
    )
    .all(projectId) as Array<{
      id: number;
      site_id: number;
      building_name: string;
      total_usable_area_sqft: number;
      roof_type: string;
      gps_coords: string;
      electrical_json?: string;
      remarks?: string;
    }>;
  const siteNameById = new Map(existingSites.map((s) => [s.id, s.site_name]));
  const existingBuildingsSnapshot: ExistingBuildingSnapshot[] = existingBuildings.map((b) => {
    let mccb = '';
    let cable = '';
    try {
      const el = JSON.parse(b.electrical_json || '{}');
      mccb = String(el?.existing_mccb_text || '').trim();
      cable = String(el?.existing_cable_text || '').trim();
    } catch {
      mccb = '';
      cable = '';
    }
    return {
      id: b.id,
      site_id: b.site_id,
      site_name: siteNameById.get(b.site_id) || '',
      building_name: b.building_name,
      total_usable_area_sqft: Number(b.total_usable_area_sqft || 0),
      roof_type: String(b.roof_type || ''),
      gps_coords: String(b.gps_coords || ''),
      existing_mccb_text: mccb,
      existing_cable_text: cable,
      remarks: String(b.remarks || ''),
    };
  });

  const lockedSite = targetSiteId ? existingSites.find((s) => s.id === targetSiteId) || null : null;
  const normKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

  const rows: ParsedSolarImportRow[] = forms.map((f, idx) => {
    const rawSiteName = String(f.site_name || '').trim() || lockedSite?.site_name || existingSites[0]?.site_name || 'Main Site';
    const matchedSite =
      lockedSite ||
      existingSites.find((s) => normKey(s.site_name) === normKey(rawSiteName)) ||
      existingSites.find((s) => normKey(s.site_code) === normKey(rawSiteName)) ||
      null;

    const buildingName = String(f.building_name || '').trim() || `Building ${idx + 1}`;
    const matchedBuilding = matchedSite
      ? existingBuildings.find(
          (b) => b.site_id === matchedSite.id && normKey(b.building_name) === normKey(buildingName)
        ) || null
      : null;

    const roofBlocks: ParsedRoofBlock[] = Array.isArray(f.roof_blocks)
      ? f.roof_blocks.map((rb: any, rbi: number) => {
          const ns = rb?.ns_ft != null && Number(rb.ns_ft) > 0 ? Number(rb.ns_ft) : null;
          const ew = rb?.ew_ft != null && Number(rb.ew_ft) > 0 ? Number(rb.ew_ft) : null;
          const area =
            rb?.area_sqft != null && Number(rb.area_sqft) > 0
              ? Number(rb.area_sqft)
              : ns && ew
              ? Math.round(ns * ew * 100) / 100
              : 0;
          return {
            id: `ocr_blk_${idx + 1}_${rbi + 1}`,
            label: String(rb?.label || `Zone ${rbi + 1}`).trim(),
            ns_ft: ns,
            ew_ft: ew,
            area_sqft: area,
            manual_override: !(ns && ew) && area > 0,
          };
        })
      : [];

    const totalUsableAreaSqft =
      f.total_usable_area_sqft != null && Number(f.total_usable_area_sqft) > 0
        ? Number(f.total_usable_area_sqft)
        : calcSumArea(roofBlocks as any);

    const contacts: ParsedContact[] = Array.isArray(f.contacts)
      ? f.contacts.map((c: any, ci: number) => ({
          id: `ocr_cnt_${idx + 1}_${ci + 1}`,
          name: String(c?.name || '').trim(),
          designation: String(c?.designation || '').trim(),
          mobile: String(c?.mobile || '').trim(),
          role: String(c?.role || (ci === 0 ? 'Primary Contact' : '')).trim(),
        }))
      : [];

    const el = f.electrical || {};
    const nl = f.new_power_line || {};
    const mccbRows = Array.isArray(f.mccb_rows) ? f.mccb_rows : [];
    const existingMccbText =
      String(el.existing_mccb_text || '').trim() ||
      (mccbRows[0]?.rating_a ? `${mccbRows[0].rating_a}A` : '');
    const existingCableText =
      String(el.existing_cable_text || '').trim() ||
      (mccbRows[0]?.cable_rm ? `${mccbRows[0].cable_rm} RM` : '');

    const obstacles = Array.isArray(f.obstacles) ? f.obstacles.map((x: any) => String(x).trim()).filter(Boolean) : [];
    const obstaclesOther = String(f.obstacles_other || '').trim();

    const row: ParsedSolarImportRow = {
      rowKey: `ocr_${Date.now()}_${idx + 1}`,
      sourceRowNumber: idx + 1,
      include: true,
      updateLater: false,
      siteName: matchedSite ? matchedSite.site_name : rawSiteName,
      division: String(f.division || matchedSite?.division || '').trim(),
      siteMatchStatus: matchedSite ? 'matched_existing' : 'will_create_new',
      matchedSiteId: matchedSite?.id ?? null,
      matchedSiteCode: matchedSite?.site_code || '',
      buildingName,
      buildingMatchStatus: matchedBuilding ? 'matched_existing' : 'will_create_new',
      matchedBuildingId: matchedBuilding?.id ?? null,
      surveyDate: String(f.survey_date || '').trim(),
      gpsCoords: String(f.gps_coords || '').trim(),
      contacts,
      surveyorName: String(f.surveyor_name || '').trim(),
      surveyorMobile: String(f.surveyor_mobile || '').trim(),
      buildingHeightFt: f.building_height_ft != null ? String(f.building_height_ft) : '',
      numFloors: f.num_floors != null ? String(f.num_floors) : '',
      roofType: (['RCC', 'Tin Shed', 'Concrete + Tin', 'Other'].includes(f.roof_type)
        ? f.roof_type
        : 'RCC') as ParsedSolarImportRow['roofType'],
      roofTypeExplicit: Boolean(f.roof_type),
      roofAccess: (['Stair', 'Ladder', 'None', 'Other'].includes(f.roof_access)
        ? f.roof_access
        : '') as ParsedSolarImportRow['roofAccess'],
      roofSurface: (['Flat', 'Sloped'].includes(f.roof_surface)
        ? f.roof_surface
        : '') as ParsedSolarImportRow['roofSurface'],
      roofCondition: (['Good', 'Average', 'Weak/Leakage'].includes(f.roof_condition)
        ? f.roof_condition
        : '') as ParsedSolarImportRow['roofCondition'],
      waterproofing: (['Yes', 'No', 'Unsure'].includes(f.waterproofing)
        ? f.waterproofing
        : '') as ParsedSolarImportRow['waterproofing'],
      obstacles,
      obstaclesOther,
      obstaclesChecked: obstacles.length > 0 || Boolean(obstaclesOther),
      roofPhotos: Array.isArray(f.roof_photos) ? f.roof_photos.map(String) : [],
      roofBlocks,
      totalUsableAreaSqft,
      dataStatus: totalUsableAreaSqft > 0 ? 'Measured' : 'Approx',
      utility: String(el.utility || '').trim(),
      substationKva: String(el.substation_kva || '').trim(),
      voltageRatio: String(el.voltage_ratio || '').trim(),
      mdbBusbarA: String(el.mdb_busbar_a || '').trim(),
      mdbLocation: String(el.mdb_location || '').trim(),
      sanctionedLoadKw: String(el.sanctioned_load_kw || '').trim(),
      avgMonthlyKwh: String(el.avg_monthly_kwh || '').trim(),
      tariffCategory: String(el.tariff_category || '').trim(),
      earthing: (['Yes', 'No'].includes(el.earthing) ? el.earthing : '') as ParsedSolarImportRow['earthing'],
      phase: (['1-phase', '3-phase'].includes(el.phase) ? el.phase : '') as ParsedSolarImportRow['phase'],
      spareBreaker: (['Yes', 'No'].includes(el.spare_breaker_space)
        ? el.spare_breaker_space
        : '') as ParsedSolarImportRow['spareBreaker'],
      substationToBuilding: (['Overhead', 'Underground', 'Both'].includes(el.substation_to_building)
        ? el.substation_to_building
        : '') as ParsedSolarImportRow['substationToBuilding'],
      generatorKva: String(el.generator_kva || '').trim(),
      pf: String(el.pf || '').trim(),
      atsAvailable: (['Yes', 'No'].includes(el.ats_available)
        ? el.ats_available
        : '') as ParsedSolarImportRow['atsAvailable'],
      existingMccbText,
      existingCableText,
      electricalPhotos: Array.isArray(el.electrical_photos) ? el.electrical_photos.map(String) : [],
      newLineNeeded: (['Yes', 'No'].includes(nl.needed) ? nl.needed : '') as ParsedSolarImportRow['newLineNeeded'],
      newLineMethod: (['Overhead', 'Underground'].includes(nl.method)
        ? nl.method
        : '') as ParsedSolarImportRow['newLineMethod'],
      newLineLengthRm: String(nl.approx_length_rm || '').trim(),
      newLineObstacles: Array.isArray(nl.obstacles) ? nl.obstacles.map(String) : [],
      newLineRoute: String(nl.route_description || '').trim(),
      remarks: [String(f.remarks || '').trim(), f.ocr_notes ? `OCR note: ${String(f.ocr_notes).trim()}` : '']
        .filter(Boolean)
        .join(' | '),
      missingFields: [],
    };
    row.missingFields = computeMissingSurveyFields(row);
    return row;
  });

  return {
    fileName: sourceLabel,
    sheetName: 'Handwritten OCR',
    headerRowNumber: 1,
    headers: ['Handwritten Survey OCR'],
    detectedColumns: [],
    defaultSiteSuggestion: lockedSite?.site_name || existingSites[0]?.site_name || '',
    hasSiteColumn: true,
    totalRows: rows.length,
    rowsWithMissingCount: rows.filter((r) => r.missingFields.length > 0).length,
    existingSites,
    existingBuildingsSnapshot,
    rows,
  };
}

export async function parseSolarExcelPreview(
  buffer: Buffer,
  originalname: string,
  projectId: number
): Promise<SolarExcelPreviewResult> {
  const lowerName = originalname.toLowerCase();
  let sheetName = 'CSV';
  const rawRows: string[][] = [];

  if (lowerName.endsWith('.csv')) {
    const text = buffer.toString('utf8');
    const splitCsv = (line: string): string[] => {
      const out: string[] = [];
      let cur = '';
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQ = !inQ;
        else if (ch === ',' && !inQ) {
          out.push(cur.trim());
          cur = '';
        } else cur += ch;
      }
      out.push(cur.trim());
      return out;
    };
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) rawRows.push(splitCsv(line));
    }
  } else if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    // Prefer "Solar Survey Data" or "Site Visit Report" sheet if present
    const preferred =
      wb.worksheets.find((w) => /survey|site\s*visit/i.test(w.name)) || wb.worksheets[0];
    if (!preferred) throw new Error('Workbook has no worksheet.');
    sheetName = preferred.name;
    preferred.eachRow({ includeEmpty: false }, (row) => {
      const arr: string[] = [];
      const maxCol = Math.min(Math.max(row.cellCount, preferred.columnCount || 0), 80);
      for (let c = 1; c <= maxCol; c++) {
        arr.push(cleanStr(row.getCell(c).value));
      }
      if (arr.some((x) => x !== '')) rawRows.push(arr);
    });
  } else {
    throw new Error('Unsupported file type. Upload .xlsx, .xls, or .csv.');
  }

  if (rawRows.length < 2) {
    throw new Error('Spreadsheet needs a header row and at least 1 data row.');
  }

  // Smart header row detection (handles title banners and grouped merged rows like row 1 of our Survey Template!)
  let headerRowIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(10, rawRows.length); i++) {
    const cells = rawRows[i].map(normHeader).filter(Boolean);
    const uniqueCells = new Set(cells);
    const joined = Array.from(uniqueCells).join(' | ');
    const looksLikeBanner = Array.from(uniqueCells).some((c) => /^\d+\s+(building|space|electrical|new power line)/.test(c));
    if (looksLikeBanner) continue;
    let score = 0;
    if (joined.includes('building name') || joined.includes('facility') || joined.includes('bhavan') || joined.includes('bhaban')) score += 4;
    else if (joined.includes('building')) score += 2;
    if (joined.includes('site name') || joined.includes('campus') || joined.includes('location')) score += 2;
    if (joined.includes('ns part 1') || joined.includes('ew part 1') || joined.includes('north south')) score += 3;
    if (joined.includes('total usable') || joined.includes('usable area') || joined.includes('roof size') || joined.includes('area')) score += 2;
    if (joined.includes('roof type') || joined.includes('data status') || joined.includes('mccb')) score += 2;
    // Reward higher distinct column count (merged banners have very few unique strings)
    score += Math.min(4, uniqueCells.size / 4);
    if (score > bestScore && score >= 4) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  const rawHeaders = rawRows[headerRowIdx];
  // Fill-forward parent banner row (if merged sections exist immediately above headerRowIdx)
  const parentBannerRow = headerRowIdx > 0 ? rawRows[headerRowIdx - 1] : [];
  const parentHeaders: string[] = [];
  let lastParent = '';
  for (let c = 0; c < rawHeaders.length; c++) {
    const p = String(parentBannerRow[c] || '').trim();
    if (p) lastParent = p;
    parentHeaders.push(lastParent);
  }
  const headers = rawHeaders.map(normHeader);
  const fullContextHeader = (idx: number) => normHeader(`${parentHeaders[idx] || ''} ${rawHeaders[idx] || ''}`);
  const NON_AREA_HEADER_RE =
    /\b(mccb|breaker|cable|amp|amps|volt|kv|kva|busbar|mdb|sdb|generator|transformer|tariff|earthing|phase|pf|power factor|ats|line length|new line|cost|price|bdt|bill|mobile|phone|kwh|watt|kwp|dc kw|ac kw)\b/;

  const findCol = (pred: (h: string, idx: number) => boolean) => headers.findIndex((h, idx) => pred(h, idx));

  let colDivision = findCol((h) => h.includes('division'));
  let colSite = findCol((h, idx) => (h === 'site' || h.includes('site name') || h.includes('campus') || h.includes('district location') || h === 'location') && !h.includes('mdb'));
  let colBuilding = findCol((h) => (h.includes('building') || h.includes('facility') || h.includes('bhavan') || h.includes('bhaban')) && !h.includes('sub station to building') && !h.includes('substation to building'));
  const colDate = findCol((h) => h.includes('survey date') || h === 'date');
  let colGps = findCol((h) => h.includes('gps') || h.includes('coord'));
  let colContact = findCol((h) => h.includes('contact person') || h === 'contact' || h.includes('representative'));
  let colMobile = findCol((h) => (h.includes('mobile') || h.includes('phone') || h.includes('contact no')) && !h.includes('surveyor'));
  const colSurveyor = findCol((h) => h.includes('surveyor name') || h === 'surveyor');
  const colSurveyorMob = findCol((h) => h.includes('surveyor mobile') || h.includes('surveyor phone'));
  const colHeight = findCol((h) => h.includes('building height') || h === 'height ft' || h === 'height');
  const colFloors = findCol((h) => h.includes('floor'));
  let colRoofType = findCol((h) => h.includes('roof type') || h === 'roof');
  const colRoofAccess = findCol((h) => h.includes('roof access') || h === 'access');
  const colRoofSurface = findCol((h) => h.includes('roof surface') || h === 'surface');
  const colRoofCondition = findCol((h) => h.includes('roof condition') || h === 'condition');
  const colWaterproof = findCol((h) => h.includes('waterproof'));
  const colObstacles = findCol((h) => (h.includes('obstacle') || h.includes('shading')) && !h.includes('line') && !h.includes('other'));
  const colObstaclesOther = findCol((h) => h.includes('obstacle other') || h.includes('shading other'));
  const colRoofPhotos = findCol((h) => h.includes('roof photo'));
  let colTotalArea = findCol(
    (h, idx) =>
      !NON_AREA_HEADER_RE.test(fullContextHeader(idx)) &&
      (h.includes('total usable') ||
        h.includes('usable area') ||
        h.includes('roof size') ||
        h.includes('roof area') ||
        h === 'area sq ft' ||
        h === 'area sqft' ||
        h === 'area')
  );
  const colDataStatus = findCol((h) => h.includes('data status') || h === 'status');
  const colUtility = findCol((h) => h.includes('utility'));
  let colSubKva = findCol((h) => h.includes('sub station capacity') || h.includes('substation kva') || h.includes('transformer kva'));
  const colVoltRatio = findCol((h) => h.includes('voltage ratio') || h.includes('volt ratio'));
  let colMdbBus = findCol((h) => h.includes('mdb busbar') || h.includes('busbar'));
  const colMdbLoc = findCol((h) => h.includes('mdb place') || h.includes('mdb location'));
  const colSancLoad = findCol((h) => h.includes('sanctioned load'));
  let colAvgKwh = findCol((h) => h.includes('avg monthly') || h.includes('monthly kwh') || h.includes('monthly unit'));
  const colTariff = findCol((h) => h.includes('tariff'));
  const colEarthing = findCol((h) => h.includes('earthing'));
  const colPhase = findCol((h) => h.includes('phase'));
  const colSpareBreaker = findCol((h) => h.includes('spare breaker'));
  const colSubToBld = findCol((h) => h.includes('sub station to building') || h.includes('substation to building'));
  const colGenKva = findCol((h) => h.includes('generator'));
  const colPf = findCol((h) => h === 'pf' || h.includes('power factor'));
  const colAts = findCol((h) => h === 'ats' || h.includes('ats available'));
  let colMccb = findCol((h, idx) => h.includes('existing mccb') || h.includes('mccb') || fullContextHeader(idx).includes('mccb'));
  let colCable = findCol((h, idx) => h.includes('existing cable') || h === 'cable' || (h.includes('cable') && !h.includes('sub station') && !h.includes('new line')));
  const colElecPhotos = findCol((h) => h.includes('electrical photo'));
  const colNewLine = findCol((h) => h.includes('new line needed') || h.includes('new power line'));
  const colNewLineMethod = findCol((h) => h.includes('new line method') || h.includes('how to draw'));
  const colNewLineLen = findCol((h) => h.includes('new line length') || h.includes('approx new length'));
  const colNewLineObs = findCol((h) => h.includes('new line obstacle'));
  const colNewLineRoute = findCol((h) => h.includes('route description') || h.includes('new line route'));
  let colRemarks = findCol((h) => h.includes('remark') || h.includes('note'));

  // Dynamic NS Part N / EW Part N detection (supports 1..12+)
  let partPairs: Array<{ part: number; nsIdx: number; ewIdx: number }> = [];
  for (let p = 1; p <= 12; p++) {
    const nsIdx = headers.findIndex(
      (h, idx) =>
        !NON_AREA_HEADER_RE.test(fullContextHeader(idx)) &&
        (new RegExp(`^ns\\s*(?:part\\s*|zone\\s*)?${p}(?:\\b|\\s)`).test(h) ||
          new RegExp(`north\\s*south\\s*(?:part\\s*|zone\\s*)?${p}`).test(h))
    );
    const ewIdx = headers.findIndex(
      (h, idx) =>
        !NON_AREA_HEADER_RE.test(fullContextHeader(idx)) &&
        (new RegExp(`^ew\\s*(?:part\\s*|zone\\s*)?${p}(?:\\b|\\s)`).test(h) ||
          new RegExp(`east\\s*west\\s*(?:part\\s*|zone\\s*)?${p}`).test(h))
    );
    if (nsIdx >= 0 || ewIdx >= 0) partPairs.push({ part: p, nsIdx, ewIdx });
  }
  if (partPairs.length === 0) {
    const nsIdx = headers.findIndex(
      (h, idx) => !NON_AREA_HEADER_RE.test(fullContextHeader(idx)) && (h === 'ns' || h === 'n s' || h.includes('north south'))
    );
    const ewIdx = headers.findIndex(
      (h, idx) => !NON_AREA_HEADER_RE.test(fullContextHeader(idx)) && (h === 'ew' || h === 'e w' || h.includes('east west'))
    );
    if (nsIdx >= 0 && ewIdx >= 0) partPairs.push({ part: 1, nsIdx, ewIdx });
  }

  // Gemini AI semantic column audit (runs before parsing rows so mismatched MCCB/cable/area columns are caught!)
  const sampleDataRows = rawRows.slice(headerRowIdx + 1, headerRowIdx + 7);
  const aiAudit: SolarExcelAiAuditInfo = {
    usedAi: false,
    status: 'fallback',
    summary: 'Verified with deterministic electrical & unit guardrails.',
    warnings: [],
    correctedColumns: [],
  };

  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const columnsPayload = rawHeaders.map((hdr, idx) => ({
        index: idx,
        header: hdr || `(Column ${idx + 1})`,
        ...(parentHeaders[idx] && parentHeaders[idx] !== hdr ? { parentHeader: parentHeaders[idx] } : {}),
        samples: sampleDataRows.map((row) => String(row[idx] || '').trim()).filter(Boolean).slice(0, 5),
      }));
      const aiRes = await verifySolarSurveyExcelWithAi({
        fileName: originalname,
        sheetName,
        columns: columnsPayload,
        heuristicMap: {
          division: colDivision,
          siteName: colSite,
          buildingName: colBuilding,
          totalUsableAreaSqft: colTotalArea,
          existingMccbText: colMccb,
          existingCableText: colCable,
          mdbBusbarA: colMdbBus,
          substationKva: colSubKva,
        },
      });
      aiAudit.usedAi = true;
      aiAudit.summary = aiRes.summary;
      aiAudit.warnings.push(...aiRes.warnings);

      const ci = aiRes.correctedIndices;
      const columnHasAreaNoise = (idx: number) => {
        if (idx < 0) return false;
        const ctxHdr = fullContextHeader(idx);
        if (NON_AREA_HEADER_RE.test(ctxHdr)) return true;
        const vals = sampleDataRows.map((r) => String(r[idx] || '').trim()).filter(Boolean);
        if (vals.length === 0) return false;
        const badCount = vals.filter((v) => ELECTRICAL_OR_NON_AREA_VALUE_RE.test(normalizeDigits(v))).length;
        const explicitGeomHdr = /(total usable|usable area|roof size|roof area|area sq|ns\b|ew\b|north south|east west)/.test(ctxHdr);
        return explicitGeomHdr ? badCount === vals.length : badCount > 0 && badCount / vals.length >= 0.8;
      };

      if (ci.division >= 0 && colDivision < 0) {
        colDivision = ci.division;
        aiAudit.correctedColumns.push('Division');
      }
      if (ci.siteName >= 0 && (colSite < 0 || colSite !== ci.siteName)) {
        if (colSite < 0) aiAudit.correctedColumns.push('Site Name');
        colSite = ci.siteName;
      }
      if (ci.buildingName >= 0 && (colBuilding < 0 || colBuilding !== ci.buildingName)) {
        if (colBuilding < 0) aiAudit.correctedColumns.push('Building Name');
        colBuilding = ci.buildingName;
      }
      if (ci.gpsCoords >= 0 && colGps < 0) colGps = ci.gpsCoords;
      if (ci.roofType >= 0 && colRoofType < 0) colRoofType = ci.roofType;
      if (ci.existingMccbText >= 0 && (colMccb < 0 || colMccb !== ci.existingMccbText)) {
        if (colMccb !== ci.existingMccbText) aiAudit.correctedColumns.push('Existing MCCB');
        colMccb = ci.existingMccbText;
      }
      if (ci.existingCableText >= 0 && (colCable < 0 || colCable !== ci.existingCableText)) {
        if (colCable !== ci.existingCableText) aiAudit.correctedColumns.push('Existing Cable');
        colCable = ci.existingCableText;
      }
      if (ci.mdbBusbarA >= 0 && colMdbBus < 0) colMdbBus = ci.mdbBusbarA;
      if (ci.substationKva >= 0 && colSubKva < 0) colSubKva = ci.substationKva;
      if (ci.avgMonthlyKwh >= 0 && colAvgKwh < 0) colAvgKwh = ci.avgMonthlyKwh;
      if (ci.contactPerson >= 0 && colContact < 0) colContact = ci.contactPerson;
      if (ci.contactMobile >= 0 && colMobile < 0) colMobile = ci.contactMobile;
      if (ci.remarks >= 0 && colRemarks < 0) colRemarks = ci.remarks;

      if (colTotalArea >= 0 && columnHasAreaNoise(colTotalArea)) {
        aiAudit.warnings.push(`Blocked heuristic Total Area column "${rawHeaders[colTotalArea]}" because it holds electrical/MCCB data.`);
        colTotalArea = -1;
      }
      if (ci.totalUsableAreaSqft >= 0 && !columnHasAreaNoise(ci.totalUsableAreaSqft)) {
        if (colTotalArea !== ci.totalUsableAreaSqft) aiAudit.correctedColumns.push('Total Area');
        colTotalArea = ci.totalUsableAreaSqft;
      }
      if (partPairs.length === 0 && aiRes.partPairs.length > 0) {
        const cleanPairs = aiRes.partPairs.filter(
          (p) => (p.nsIdx < 0 || !columnHasAreaNoise(p.nsIdx)) && (p.ewIdx < 0 || !columnHasAreaNoise(p.ewIdx))
        );
        if (cleanPairs.length > 0) {
          partPairs = cleanPairs;
          aiAudit.correctedColumns.push('N-S / E-W Dimensions');
        }
      }
      aiAudit.status = aiAudit.warnings.length > 0 ? 'warnings' : 'verified';
    } catch (aiErr: any) {
      aiAudit.warnings.push(`AI verification unavailable (${aiErr?.message || 'check API key'}) — strict unit & header rules applied.`);
    }
  }

  if (colBuilding < 0 && colSite < 0) {
    throw new Error('Could not find "Site Name" or "Building Name" column. Download the Survey Entry Template (.xlsx) for reference.');
  }

  const detectedColumns: Array<{ field: string; columnIndex: number; headerLabel: string }> = [];
  const track = (field: string, idx: number) => {
    if (idx >= 0) detectedColumns.push({ field, columnIndex: idx + 1, headerLabel: rawHeaders[idx] || headers[idx] });
  };
  track('Site Name', colSite);
  track('Division', colDivision);
  track('Building Name', colBuilding);
  track('GPS', colGps);
  track('Roof Type', colRoofType);
  track('Total Area', colTotalArea);
  partPairs.forEach((pp) => {
    if (pp.nsIdx >= 0) track(`NS Part ${pp.part}`, pp.nsIdx);
    if (pp.ewIdx >= 0) track(`EW Part ${pp.part}`, pp.ewIdx);
  });
  track('Existing MCCB', colMccb);
  track('Existing Cable', colCable);
  track('Data Status', colDataStatus);

  const existingSites =
    typeof projectId === 'number' && Number.isFinite(projectId)
      ? (db
          .prepare('SELECT id, site_code, site_name, division FROM project_sites WHERE project_id = ? ORDER BY id ASC')
          .all(projectId) as Array<{ id: number; site_code: string; site_name: string; division: string }>)
      : [];
  const siteByName = new Map(existingSites.map((s) => [s.site_name.trim().toLowerCase(), s]));

  const existingBuildings =
    typeof projectId === 'number' && Number.isFinite(projectId)
      ? (db
          .prepare(
            'SELECT id, site_id, building_name, total_usable_area_sqft, roof_type, gps_coords, electrical_json, remarks FROM solar_buildings WHERE project_id = ? ORDER BY id ASC'
          )
          .all(projectId) as Array<{
            id: number;
            site_id: number;
            building_name: string;
            total_usable_area_sqft: number;
            roof_type: string;
            gps_coords: string;
            electrical_json?: string;
            remarks?: string;
          }>)
      : [];
  const siteNameById = new Map(existingSites.map((s) => [s.id, s.site_name]));
  const existingBuildingsSnapshot: ExistingBuildingSnapshot[] = existingBuildings.map((b) => {
    let mccb = '';
    let cable = '';
    try {
      const el = JSON.parse(b.electrical_json || '{}');
      mccb = String(el?.existing_mccb_text || '').trim();
      cable = String(el?.existing_cable_text || '').trim();
    } catch {
      mccb = '';
      cable = '';
    }
    return {
      id: b.id,
      site_id: b.site_id,
      site_name: siteNameById.get(b.site_id) || '',
      building_name: b.building_name,
      total_usable_area_sqft: Number(b.total_usable_area_sqft || 0),
      roof_type: String(b.roof_type || ''),
      gps_coords: String(b.gps_coords || ''),
      existing_mccb_text: mccb,
      existing_cable_text: cable,
      remarks: String(b.remarks || ''),
    };
  });
  const bldBySiteAndName = new Map(
    existingBuildings.map((b) => [`${b.site_id}::${b.building_name.trim().toLowerCase()}`, b])
  );

  const defaultSiteSuggestion =
    existingSites.length === 1
      ? existingSites[0].site_name
      : originalname
          .replace(/\.(xlsx|xls|csv)$/i, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\b(site visit|solar|report|survey|template|feasibility)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim() || 'Main Site';

  const get = (row: string[], idx: number) => (idx >= 0 ? (row[idx] || '').trim() : '');
  const rows: ParsedSolarImportRow[] = [];
  const fileWarnings = new Set<string>(aiAudit.warnings);

  for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
    const raw = rawRows[r];
    const bName = get(raw, colBuilding);
    const rawSiteName = get(raw, colSite);
    if (!bName && !rawSiteName) continue;

    // Skip summary / total / example separator rows & long narrative legend paragraphs
    const checkLow = `${bName} ${rawSiteName}`.toLowerCase();
    if (
      checkLow.trim().startsWith('total') ||
      checkLow.includes('total (all buildings)') ||
      checkLow.includes('measured roofs') ||
      checkLow.includes('approx roofs') ||
      checkLow.includes('not suitable (no capacity)') ||
      (bName.length > 100 && !rawSiteName) ||
      (rawSiteName.length > 100 && !bName) ||
      /(?:each building has its own|checked building by building|verify on site)/i.test(checkLow)
    ) {
      continue;
    }

    const sName = rawSiteName || defaultSiteSuggestion;
    const division = get(raw, colDivision);
    const matchedSite = siteByName.get(sName.trim().toLowerCase()) || null;
    const matchedBld =
      matchedSite && bName
        ? bldBySiteAndName.get(`${matchedSite.id}::${bName.trim().toLowerCase()}`) || null
        : null;

    const rowMismatchWarnings: string[] = [];

    // Build dynamic roof blocks from NS Part 1..N / EW Part 1..N using strict unit validator
    const roofBlocks: ParsedRoofBlock[] = [];
    for (const pp of partPairs) {
      const nsCheck = pp.nsIdx >= 0 ? cleanAreaOrDimNum(raw[pp.nsIdx], `NS Part ${pp.part}`) : { value: null };
      const ewCheck = pp.ewIdx >= 0 ? cleanAreaOrDimNum(raw[pp.ewIdx], `EW Part ${pp.part}`) : { value: null };
      if (nsCheck.rejectedReason) {
        rowMismatchWarnings.push(nsCheck.rejectedReason);
        fileWarnings.add(`Row ${r + 1}: ${nsCheck.rejectedReason}`);
      }
      if (ewCheck.rejectedReason) {
        rowMismatchWarnings.push(ewCheck.rejectedReason);
        fileWarnings.add(`Row ${r + 1}: ${ewCheck.rejectedReason}`);
      }
      const ns = nsCheck.value;
      const ew = ewCheck.value;
      if ((ns !== null && ns > 0) || (ew !== null && ew > 0)) {
        const area = ns && ew ? Math.round(ns * ew * 100) / 100 : 0;
        roofBlocks.push({
          id: `rb_${r}_${pp.part}`,
          label: `Zone ${pp.part}`,
          ns_ft: ns,
          ew_ft: ew,
          area_sqft: area,
          manual_override: false,
        });
      }
    }
    const rawAreaCheck =
      colTotalArea >= 0 ? cleanAreaOrDimNum(raw[colTotalArea], rawHeaders[colTotalArea] || 'Total Area') : { value: null };
    if (rawAreaCheck.rejectedReason) {
      rowMismatchWarnings.push(rawAreaCheck.rejectedReason);
      fileWarnings.add(`Row ${r + 1}: ${rawAreaCheck.rejectedReason}`);
    }
    const rawAreaVal = rawAreaCheck.value;
    if (roofBlocks.length === 0 && rawAreaVal && rawAreaVal > 0) {
      roofBlocks.push({
        id: `rb_${r}_1`,
        label: 'Main Roof',
        ns_ft: null,
        ew_ft: null,
        area_sqft: rawAreaVal,
        manual_override: true,
      });
    }
    const totalUsableAreaSqft = calcSumArea(roofBlocks) || rawAreaVal || 0;

    const rt = mapRoofType(get(raw, colRoofType));
    const obstaclesRaw = get(raw, colObstacles);
    const parsedObs = splitList(obstaclesRaw);

    const parsedRow: ParsedSolarImportRow = {
      rowKey: `row_${r + 1}`,
      sourceRowNumber: r + 1,
      include: true,
      updateLater: false,
      siteName: sName,
      division: division || matchedSite?.division || '',
      siteMatchStatus: matchedSite ? 'matched_existing' : 'will_create_new',
      matchedSiteId: matchedSite ? matchedSite.id : null,
      matchedSiteCode: matchedSite ? matchedSite.site_code : '',
      buildingName: bName || sName,
      buildingMatchStatus: matchedBld ? 'matched_existing' : 'will_create_new',
      matchedBuildingId: matchedBld ? matchedBld.id : null,
      surveyDate: get(raw, colDate),
      gpsCoords: get(raw, colGps),
      contacts: parseMultiContacts(get(raw, colContact), get(raw, colMobile)),
      surveyorName: get(raw, colSurveyor),
      surveyorMobile: get(raw, colSurveyorMob),
      buildingHeightFt: get(raw, colHeight),
      numFloors: get(raw, colFloors),
      roofType: rt.value,
      roofTypeExplicit: rt.explicit,
      roofAccess: mapRoofAccess(get(raw, colRoofAccess)),
      roofSurface: mapRoofSurface(get(raw, colRoofSurface)),
      roofCondition: mapRoofCondition(get(raw, colRoofCondition)),
      waterproofing: mapYesNoUnsure(get(raw, colWaterproof)),
      obstacles: parsedObs,
      obstaclesOther: get(raw, colObstaclesOther),
      obstaclesChecked: parsedObs.length > 0 || Boolean(get(raw, colObstaclesOther)),
      roofPhotos: splitList(get(raw, colRoofPhotos)),
      roofBlocks,
      totalUsableAreaSqft: Math.round(totalUsableAreaSqft * 100) / 100,
      dataStatus: mapDataStatus(get(raw, colDataStatus)),
      utility: get(raw, colUtility),
      substationKva: get(raw, colSubKva),
      voltageRatio: get(raw, colVoltRatio),
      mdbBusbarA: get(raw, colMdbBus),
      mdbLocation: get(raw, colMdbLoc),
      sanctionedLoadKw: get(raw, colSancLoad),
      avgMonthlyKwh: get(raw, colAvgKwh),
      tariffCategory: get(raw, colTariff),
      earthing: mapYesNo(get(raw, colEarthing)),
      phase: mapPhase(get(raw, colPhase)),
      spareBreaker: mapYesNo(get(raw, colSpareBreaker)),
      substationToBuilding: mapSubToBld(get(raw, colSubToBld)),
      generatorKva: get(raw, colGenKva),
      pf: get(raw, colPf) || '0.95',
      atsAvailable: mapYesNo(get(raw, colAts)),
      existingMccbText: get(raw, colMccb),
      existingCableText: get(raw, colCable),
      electricalPhotos: splitList(get(raw, colElecPhotos)),
      newLineNeeded: mapYesNo(get(raw, colNewLine)),
      newLineMethod: mapLineMethod(get(raw, colNewLineMethod)),
      newLineLengthRm: get(raw, colNewLineLen),
      newLineObstacles: splitList(get(raw, colNewLineObs)),
      newLineRoute: get(raw, colNewLineRoute),
      remarks: get(raw, colRemarks),
      missingFields: [],
      ...(rowMismatchWarnings.length > 0 ? { mismatchWarnings: rowMismatchWarnings } : {}),
    };
    parsedRow.missingFields = computeMissingSurveyFields(parsedRow);
    rows.push(parsedRow);
  }

  const allWarnings = Array.from(fileWarnings);
  if (allWarnings.length > 0 && aiAudit.status === 'verified') {
    aiAudit.status = 'warnings';
  }
  aiAudit.warnings = allWarnings;

  return {
    fileName: originalname,
    sheetName,
    headerRowNumber: headerRowIdx + 1,
    headers: rawHeaders.filter(Boolean),
    detectedColumns,
    defaultSiteSuggestion,
    hasSiteColumn: colSite >= 0,
    totalRows: rows.length,
    rowsWithMissingCount: rows.filter((x) => x.missingFields.length > 0).length,
    existingSites,
    existingBuildingsSnapshot,
    rows,
    warnings: allWarnings,
    aiAudit,
  };
}

export interface CommitSolarImportPayload {
  rows: ParsedSolarImportRow[];
  targetMode?: 'auto_from_excel' | 'force_site';
  forcedSiteId?: number | null;
  forcedSiteName?: string;
  forcedDivision?: string;
  upsertMode?: 'update_existing' | 'create_new_only';
  fileName?: string;
}

export function commitSolarExcelRows(projectId: number, payload: CommitSolarImportPayload) {
  const rows = Array.isArray(payload.rows) ? payload.rows.filter((r) => r && r.include !== false) : [];
  if (rows.length === 0) throw new Error('No rows selected for import.');

  const targetMode = payload.targetMode === 'force_site' ? 'force_site' : 'auto_from_excel';
  const upsertMode = payload.upsertMode === 'create_new_only' ? 'create_new_only' : 'update_existing';
  const forcedSiteId = payload.forcedSiteId ? Number(payload.forcedSiteId) : null;
  const forcedSiteName = String(payload.forcedSiteName || '').trim();
  const forcedDivision = String(payload.forcedDivision || '').trim();

  const existingSites = db
    .prepare('SELECT id, site_code, site_name, division FROM project_sites WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Array<{ id: number; site_code: string; site_name: string; division: string }>;
  const siteMap = new Map<string, number>();
  for (const s of existingSites) siteMap.set(s.site_name.trim().toLowerCase(), s.id);
  let nextSiteSeq = existingSites.length + 1;

  const insertSiteStmt = db.prepare(
    'INSERT INTO project_sites (project_id, site_code, site_name, location, division, gps_coords, contact_person, contact_number, contacts_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const countBldStmt = db.prepare('SELECT COUNT(*) as cnt FROM solar_buildings WHERE site_id = ?');
  const findBldStmt = db.prepare(
    `SELECT * FROM solar_buildings
     WHERE project_id = ? AND site_id = ? AND LOWER(TRIM(building_name)) = LOWER(TRIM(?))
     LIMIT 1`
  );
  const findBldByIdStmt = db.prepare(
    `SELECT * FROM solar_buildings
     WHERE id = ? AND project_id = ?
     LIMIT 1`
  );

  const insertBldStmt = db.prepare(
    `INSERT INTO solar_buildings (
      project_id, site_id, building_code, building_name, survey_date, contact_person, contact_mobile, contacts_json, gps_coords,
      building_height_ft, num_floors, roof_type, roof_access, roof_surface, roof_condition, waterproofing,
      obstacles_json, obstacles_other, photos_json, roof_blocks_json, total_usable_area_sqft, data_status,
      electrical_json, mccb_rows_json, new_power_line_json, sketch_notes, surveyor_name, surveyor_mobile, surveyor_team_json,
      panel_config_json, row_gap_note, signature_note, remarks, revision_status, revision_note, revision_history_json,
      cluster_group, manual_opex_override, override_note, net_metering_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const updateBldStmt = db.prepare(
    `UPDATE solar_buildings SET
      survey_date = ?, contact_person = ?, contact_mobile = ?, contacts_json = ?, gps_coords = ?,
      building_height_ft = ?, num_floors = ?, roof_type = ?, roof_access = ?, roof_surface = ?, roof_condition = ?, waterproofing = ?,
      obstacles_json = ?, obstacles_other = ?, photos_json = ?, roof_blocks_json = ?, total_usable_area_sqft = ?, data_status = ?,
      electrical_json = ?, mccb_rows_json = ?, new_power_line_json = ?, surveyor_name = ?, surveyor_mobile = ?,
      remarks = ?, revision_note = ?, revision_history_json = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  );

  let sitesCreated = 0;
  const matchedSiteIds = new Set<number>();
  let buildingsCreated = 0;
  let buildingsUpdated = 0;
  let updateLaterCount = 0;
  const now = new Date().toISOString();

  // Resolve forced site once if needed
  let resolvedForcedSiteId: number | null = null;
  if (targetMode === 'force_site') {
    if (forcedSiteId && existingSites.some((s) => s.id === forcedSiteId)) {
      resolvedForcedSiteId = forcedSiteId;
      matchedSiteIds.add(forcedSiteId);
    } else if (forcedSiteName) {
      const k = forcedSiteName.toLowerCase();
      if (siteMap.has(k)) {
        resolvedForcedSiteId = siteMap.get(k)!;
        matchedSiteIds.add(resolvedForcedSiteId);
      } else {
        const sCode = `S${String(nextSiteSeq++).padStart(2, '0')}`;
        const info = insertSiteStmt.run(
          projectId, sCode, forcedSiteName, forcedSiteName, forcedDivision, '', '', '', '[]', now
        );
        resolvedForcedSiteId = Number(info.lastInsertRowid);
        siteMap.set(k, resolvedForcedSiteId);
        sitesCreated++;
      }
    } else {
      throw new Error('Please choose an existing site or type a new site name.');
    }
  }

  db.exec('BEGIN');
  try {
    for (const row of rows) {
      const bName = String(row.buildingName || row.siteName || 'Building').trim();
      if (!bName) continue;

      let siteId: number;
      if (targetMode === 'force_site' && resolvedForcedSiteId) {
        siteId = resolvedForcedSiteId;
      } else {
        const sName = String(row.siteName || 'Main Site').trim();
        const key = sName.toLowerCase();
        if (siteMap.has(key)) {
          siteId = siteMap.get(key)!;
          matchedSiteIds.add(siteId);
        } else {
          const sCode = `S${String(nextSiteSeq++).padStart(2, '0')}`;
          const contacts = Array.isArray(row.contacts) ? row.contacts : [];
          const info = insertSiteStmt.run(
            projectId,
            sCode,
            sName,
            sName,
            String(row.division || '').trim(),
            String(row.gpsCoords || '').trim(),
            contacts[0]?.name || '',
            contacts[0]?.mobile || '',
            JSON.stringify(contacts),
            now
          );
          siteId = Number(info.lastInsertRowid);
          siteMap.set(key, siteId);
          sitesCreated++;
        }
      }

      const roofBlocks = Array.isArray(row.roofBlocks) && row.roofBlocks.length > 0
        ? row.roofBlocks.map((blk, i) => {
            const ns = blk.ns_ft !== null && Number.isFinite(Number(blk.ns_ft)) && Number(blk.ns_ft) > 0 ? Number(blk.ns_ft) : null;
            const ew = blk.ew_ft !== null && Number.isFinite(Number(blk.ew_ft)) && Number(blk.ew_ft) > 0 ? Number(blk.ew_ft) : null;
            const area = ns && ew && !blk.manual_override ? Math.round(ns * ew * 100) / 100 : Number(blk.area_sqft || 0);
            return {
              id: blk.id || `rb_${Date.now()}_${i + 1}`,
              label: String(blk.label || `Zone ${i + 1}`).trim(),
              ns_ft: ns,
              ew_ft: ew,
              area_sqft: area,
              manual_override: Boolean(blk.manual_override),
            };
          })
        : [];
      const totalArea = calcSumArea(roofBlocks) || Number(row.totalUsableAreaSqft || 0);
      const contacts = (Array.isArray(row.contacts) ? row.contacts : []).filter(
        (c) => (c.name || '').trim() || (c.mobile || '').trim()
      );

      const missingAfter = computeMissingSurveyFields({
        ...row,
        contacts,
        roofBlocks,
        totalUsableAreaSqft: totalArea,
      });
      if (row.updateLater || missingAfter.length > 0) updateLaterCount++;

      const pendingNote =
        missingAfter.length > 0
          ? `Pending survey items: ${missingAfter.join(', ')}`
          : 'All key survey items completed';
      const revNote = `Excel Import (${payload.fileName || 'sheet'}) — ${pendingNote}`;

      const electrical = {
        utility: row.utility || '',
        substation_kva: row.substationKva || '',
        voltage_ratio: row.voltageRatio || '',
        mdb_busbar_a: row.mdbBusbarA || '',
        mdb_location: row.mdbLocation || '',
        sanctioned_load_kw: row.sanctionedLoadKw || '',
        avg_monthly_kwh: row.avgMonthlyKwh || '',
        tariff_category: row.tariffCategory || '',
        earthing: row.earthing || '',
        phase: row.phase || '3-phase',
        spare_breaker_space: row.spareBreaker || '',
        substation_to_building: row.substationToBuilding || '',
        generator_kva: row.generatorKva || '',
        pf: row.pf || '0.95',
        ats_available: row.atsAvailable || '',
        existing_mccb_text: row.existingMccbText || '',
        existing_cable_text: row.existingCableText || '',
        electrical_photos: Array.isArray(row.electricalPhotos) ? row.electricalPhotos : [],
      };

      const mccbRows =
        row.existingMccbText || row.existingCableText
          ? [{ id: 'm1', rating_a: row.existingMccbText || '', cable_rm: row.existingCableText || '', max_load_a: '' }]
          : [];

      const newPowerLine = {
        needed: row.newLineNeeded || 'No',
        method: row.newLineMethod || '',
        approx_length_rm: row.newLineLengthRm || '',
        obstacles: Array.isArray(row.newLineObstacles) ? row.newLineObstacles : [],
        route_description: row.newLineRoute || '',
        photos: [],
      };

      const heightNum = cleanNum(row.buildingHeightFt);
      const floorsNum = cleanNum(row.numFloors);
      const mergeTargetId = row.mergeTargetBuildingId ? Number(row.mergeTargetBuildingId) : null;
      const existingBld = row.keepSeparate
        ? undefined
        : mergeTargetId
        ? (findBldByIdStmt.get(mergeTargetId, projectId) as Record<string, any> | undefined)
        : upsertMode === 'update_existing'
        ? (findBldStmt.get(projectId, siteId, bName) as Record<string, any> | undefined)
        : undefined;

      if (existingBld) {
        let hist: any[] = [];
        try {
          const parsed = JSON.parse(existingBld.revision_history_json || '[]');
          if (Array.isArray(parsed)) hist = parsed;
        } catch {
          hist = [];
        }
        hist.unshift({ date: now.slice(0, 10), status: 'Survey Draft', note: revNote });
        let prevElec: Record<string, any> = {};
        try {
          prevElec = JSON.parse(existingBld.electrical_json || '{}') || {};
        } catch {
          prevElec = {};
        }
        const mergedElectrical: Record<string, any> = { ...prevElec };
        for (const [k, v] of Object.entries(electrical)) {
          if (Array.isArray(v)) {
            if (v.length > 0) mergedElectrical[k] = v;
          } else if (String(v ?? '').trim() !== '') {
            mergedElectrical[k] = v;
          }
        }
        let prevBlocks: any[] = [];
        try {
          const pb = JSON.parse(existingBld.roof_blocks_json || '[]');
          if (Array.isArray(pb)) prevBlocks = pb;
        } catch {
          prevBlocks = [];
        }
        const finalBlocks = roofBlocks.length > 0 ? roofBlocks : prevBlocks;
        const finalArea = totalArea > 0 ? totalArea : Number(existingBld.total_usable_area_sqft || 0);
        const finalMccbRows =
          mccbRows.length > 0
            ? mccbRows
            : (() => {
                try {
                  return JSON.parse(existingBld.mccb_rows_json || '[]');
                } catch {
                  return [];
                }
              })();
        const keepSurveyDate = (row.surveyDate || '').trim() || existingBld.survey_date || '';
        const keepGps = (row.gpsCoords || '').trim() || existingBld.gps_coords || '';
        const keepSurveyor = (row.surveyorName || '').trim() || existingBld.surveyor_name || '';
        const keepSurveyorMob = (row.surveyorMobile || '').trim() || existingBld.surveyor_mobile || '';
        const keepContactsJson =
          contacts.length > 0 ? JSON.stringify(contacts) : existingBld.contacts_json || '[]';
        const keepContactPerson = contacts[0]?.name || existingBld.contact_person || '';
        const keepContactMobile = contacts[0]?.mobile || existingBld.contact_mobile || '';
        updateBldStmt.run(
          keepSurveyDate,
          keepContactPerson,
          keepContactMobile,
          keepContactsJson,
          keepGps,
          heightNum ?? (existingBld.building_height_ft ?? null),
          floorsNum ?? (existingBld.num_floors ?? null),
          row.roofTypeExplicit ? row.roofType : existingBld.roof_type || row.roofType || 'RCC',
          row.roofAccess || existingBld.roof_access || '',
          row.roofSurface || existingBld.roof_surface || '',
          row.roofCondition || existingBld.roof_condition || '',
          row.waterproofing || existingBld.waterproofing || '',
          Array.isArray(row.obstacles) && row.obstacles.length > 0
            ? JSON.stringify(row.obstacles)
            : existingBld.obstacles_json || '[]',
          row.obstaclesOther || existingBld.obstacles_other || '',
          Array.isArray(row.roofPhotos) && row.roofPhotos.length > 0
            ? JSON.stringify(row.roofPhotos)
            : existingBld.photos_json || '[]',
          JSON.stringify(finalBlocks),
          finalArea,
          row.dataStatus || existingBld.data_status || 'Measured',
          JSON.stringify(mergedElectrical),
          JSON.stringify(finalMccbRows),
          JSON.stringify(newPowerLine),
          keepSurveyor,
          keepSurveyorMob,
          [existingBld.remarks || '', row.remarks || '']
            .filter(Boolean)
            .filter((v, i, a) => a.indexOf(v) === i)
            .join(' | '),
          revNote,
          JSON.stringify(hist.slice(0, 20)),
          now,
          existingBld.id,
          projectId
        );
        buildingsUpdated++;
      } else {
        const cntRow = countBldStmt.get(siteId) as { cnt: number };
        const bCode = `B${String((cntRow?.cnt || 0) + 1).padStart(2, '0')}`;
        insertBldStmt.run(
          projectId,
          siteId,
          bCode,
          bName,
          row.surveyDate || '',
          contacts[0]?.name || '',
          contacts[0]?.mobile || '',
          JSON.stringify(contacts),
          row.gpsCoords || '',
          heightNum,
          floorsNum,
          row.roofType || 'RCC',
          row.roofAccess || '',
          row.roofSurface || '',
          row.roofCondition || '',
          row.waterproofing || '',
          JSON.stringify(Array.isArray(row.obstacles) ? row.obstacles : []),
          row.obstaclesOther || '',
          JSON.stringify(Array.isArray(row.roofPhotos) ? row.roofPhotos : []),
          JSON.stringify(roofBlocks),
          totalArea,
          row.dataStatus || 'Measured',
          JSON.stringify(electrical),
          JSON.stringify(mccbRows),
          JSON.stringify(newPowerLine),
          '',
          row.surveyorName || '',
          row.surveyorMobile || '',
          '[]',
          '{}',
          '',
          '',
          row.remarks || '',
          'Survey Draft',
          revNote,
          JSON.stringify([{ date: now.slice(0, 10), status: 'Survey Draft', note: revNote }]),
          '',
          0,
          '',
          '{}',
          now,
          now
        );
        buildingsCreated++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    ok: true,
    sitesCreated,
    sitesMatched: matchedSiteIds.size,
    buildingsCreated,
    buildingsUpdated,
    updateLaterCount,
    totalProcessed: buildingsCreated + buildingsUpdated,
  };
}
