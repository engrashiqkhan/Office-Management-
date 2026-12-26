import type {
  MccbRow,
  ProjectSite,
  RoofBlockRow,
  SiteCommonProfile,
  SiteGeneratorEntry,
  SiteSubstationEntry,
  SolarAssumptions,
  SolarBuilding,
  SolarContactPerson,
  SolarElectricalInfo,
  SolarNetMeteringFlags,
  SolarNewPowerLineInfo,
  SolarPanelConfig,
  SolarProgressStage,
  SolarRevisionEntry,
  SolarSiteProgress,
  SolarStageStatus,
  SolarMaintenanceLog,
  SolarTeamMember,
} from '../types/office.ts';

export interface SolarPanelPreset {
  id: string;
  label: string;
  panel_watt: number;
  panel_length_ft: number;
  panel_width_in: number;
  joint_gap_in: number;
}

export const SOLAR_PANEL_PRESETS: SolarPanelPreset[] = [
  { id: '550w', label: '550W Mono', panel_watt: 550, panel_length_ft: 7.48, panel_width_in: 44.6, joint_gap_in: 0 },
  { id: '585w', label: '585W Bifacial', panel_watt: 585, panel_length_ft: 7.48, panel_width_in: 44.6, joint_gap_in: 0 },
  { id: '650w', label: '650W PERC', panel_watt: 650, panel_length_ft: 8.0, panel_width_in: 46, joint_gap_in: 0 },
  { id: '720w', label: '720W TOPCon', panel_watt: 720, panel_length_ft: 7.82, panel_width_in: 51.3, joint_gap_in: 0 },
];

export const DEFAULT_SOLAR_ASSUMPTIONS: SolarAssumptions = {
  packing_density_sqft: 100,
  dc_ac_ratio: 1.2,
  specific_yield: 1100,
  degradation_pct: 0.5,
  emission_factor: 0.6743,
  panel_code: 'EXCEL-REF-650',
  panel_brand: 'Standard Reference',
  panel_model: 'Excel Sheet 650W (8 ft × 46 in)',
  panel_label: 'Standard 650W Reference (8 ft × 46 in)',
  panel_watt: 650,
  panel_length_ft: 8,
  panel_width_in: 46,
  joint_gap_in: 0,
  row_gap_ft: 3,
  walkway_shrink_in: 3,
  pf: 0.95,
  cable_safety_margin: 0.25,
  opex_threshold_kwp: 20,
  tariff_year1_bdt: 9.0,
  prepared_for: '',
  prepared_by: 'Office Management',
  // Optional report sections (OFF by default — only included when user turns ON!)
  include_battery_in_report: false,
  include_capex_in_report: false,
  hq_combined_billing_below_kw: null,
  // Real-world IEC 60364-5-52 Inverter AC Cable Sizing defaults (Bangladesh rooftops)
  cable_sizing_mode: 'iec',
  cable_insulation: 'XLPE',
  cable_install_method: 'E',
  ambient_temp_c: 40,
  grouping_factor: 1.0,
  default_cable_length_m: 30,
  max_voltage_drop_pct: 1.5,
  system_voltage: 400,
  continuous_factor: 1.25,
};

export const STANDARD_MCCB_RATINGS = [
  16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
];

export const STANDARD_CABLE_SIZES = [
  1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630,
];

export interface IecCableSpec {
  size_mm2: number;
  pvc_method_c_a: number;
  pvc_method_e_a: number;
  xlpe_method_c_a: number;
  xlpe_method_e_a: number;
  mv_per_a_per_m_pvc: number;
  mv_per_a_per_m_xlpe: number;
  typical_note: string;
}

/**
 * IEC 60364-5-52 Copper Cable Current-Carrying Capacity (3 loaded conductors, 30°C ambient)
 * and 3-phase Voltage Drop (mV/A/m) reference table for Solar Inverter AC feeders.
 */
export const IEC_CABLE_TABLE: IecCableSpec[] = [
  { size_mm2: 1.5, pvc_method_c_a: 17.5, pvc_method_e_a: 18.5, xlpe_method_c_a: 23, xlpe_method_e_a: 26, mv_per_a_per_m_pvc: 20.1, mv_per_a_per_m_xlpe: 21.5, typical_note: 'Control / micro-branch' },
  { size_mm2: 2.5, pvc_method_c_a: 24, pvc_method_e_a: 25, xlpe_method_c_a: 30, xlpe_method_e_a: 36, mv_per_a_per_m_pvc: 12.4, mv_per_a_per_m_xlpe: 13.2, typical_note: 'Small 1φ ≤ 5 kW' },
  { size_mm2: 4, pvc_method_c_a: 32, pvc_method_e_a: 34, xlpe_method_c_a: 40, xlpe_method_e_a: 49, mv_per_a_per_m_pvc: 7.73, mv_per_a_per_m_xlpe: 8.23, typical_note: 'DC String / 5–10 kW' },
  { size_mm2: 6, pvc_method_c_a: 41, pvc_method_e_a: 43, xlpe_method_c_a: 51, xlpe_method_e_a: 63, mv_per_a_per_m_pvc: 5.19, mv_per_a_per_m_xlpe: 5.52, typical_note: 'DC String / 10–15 kW' },
  { size_mm2: 10, pvc_method_c_a: 57, pvc_method_e_a: 60, xlpe_method_c_a: 70, xlpe_method_e_a: 86, mv_per_a_per_m_pvc: 3.12, mv_per_a_per_m_xlpe: 3.32, typical_note: '20–30 kW inverter' },
  { size_mm2: 16, pvc_method_c_a: 76, pvc_method_e_a: 82, xlpe_method_c_a: 96, xlpe_method_e_a: 115, mv_per_a_per_m_pvc: 1.99, mv_per_a_per_m_xlpe: 2.11, typical_note: '30–50 kW inverter' },
  { size_mm2: 25, pvc_method_c_a: 96, pvc_method_e_a: 105, xlpe_method_c_a: 119, xlpe_method_e_a: 149, mv_per_a_per_m_pvc: 1.29, mv_per_a_per_m_xlpe: 1.37, typical_note: '50–60 kW inverter (RM)' },
  { size_mm2: 35, pvc_method_c_a: 119, pvc_method_e_a: 132, xlpe_method_c_a: 147, xlpe_method_e_a: 185, mv_per_a_per_m_pvc: 0.95, mv_per_a_per_m_xlpe: 1.01, typical_note: '60–80 kW inverter (RM)' },
  { size_mm2: 50, pvc_method_c_a: 144, pvc_method_e_a: 161, xlpe_method_c_a: 179, xlpe_method_e_a: 225, mv_per_a_per_m_pvc: 0.725, mv_per_a_per_m_xlpe: 0.767, typical_note: '80–100 kW inverter (RM)' },
  { size_mm2: 70, pvc_method_c_a: 184, pvc_method_e_a: 207, xlpe_method_c_a: 229, xlpe_method_e_a: 289, mv_per_a_per_m_pvc: 0.527, mv_per_a_per_m_xlpe: 0.55, typical_note: '100–125 kW inverter (RM)' },
  { size_mm2: 95, pvc_method_c_a: 223, pvc_method_e_a: 252, xlpe_method_c_a: 276, xlpe_method_e_a: 352, mv_per_a_per_m_pvc: 0.4, mv_per_a_per_m_xlpe: 0.4, typical_note: '125–160 kW feeder (RM)' },
  { size_mm2: 120, pvc_method_c_a: 259, pvc_method_e_a: 292, xlpe_method_c_a: 322, xlpe_method_e_a: 410, mv_per_a_per_m_pvc: 0.31, mv_per_a_per_m_xlpe: 0.31, typical_note: '160–200 kW feeder (RM)' },
  { size_mm2: 150, pvc_method_c_a: 299, pvc_method_e_a: 335, xlpe_method_c_a: 371, xlpe_method_e_a: 473, mv_per_a_per_m_pvc: 0.25, mv_per_a_per_m_xlpe: 0.25, typical_note: '200–250 kW feeder (RM)' },
  { size_mm2: 185, pvc_method_c_a: 341, pvc_method_e_a: 382, xlpe_method_c_a: 424, xlpe_method_e_a: 542, mv_per_a_per_m_pvc: 0.21, mv_per_a_per_m_xlpe: 0.21, typical_note: '250–300 kW feeder (RM)' },
  { size_mm2: 240, pvc_method_c_a: 403, pvc_method_e_a: 453, xlpe_method_c_a: 500, xlpe_method_e_a: 641, mv_per_a_per_m_pvc: 0.16, mv_per_a_per_m_xlpe: 0.16, typical_note: '300–350 kW feeder (RM)' },
  { size_mm2: 300, pvc_method_c_a: 461, pvc_method_e_a: 520, xlpe_method_c_a: 576, xlpe_method_e_a: 741, mv_per_a_per_m_pvc: 0.14, mv_per_a_per_m_xlpe: 0.155, typical_note: '350–400 kW feeder (RM)' },
  { size_mm2: 400, pvc_method_c_a: 525, pvc_method_e_a: 590, xlpe_method_c_a: 656, xlpe_method_e_a: 845, mv_per_a_per_m_pvc: 0.115, mv_per_a_per_m_xlpe: 0.12, typical_note: 'Main LV bus / parallel alt' },
  { size_mm2: 500, pvc_method_c_a: 585, pvc_method_e_a: 660, xlpe_method_c_a: 735, xlpe_method_e_a: 950, mv_per_a_per_m_pvc: 0.095, mv_per_a_per_m_xlpe: 0.1, typical_note: 'Heavy substation feeder' },
  { size_mm2: 630, pvc_method_c_a: 655, pvc_method_e_a: 740, xlpe_method_c_a: 825, xlpe_method_e_a: 1065, mv_per_a_per_m_pvc: 0.075, mv_per_a_per_m_xlpe: 0.08, typical_note: 'Heavy substation feeder' },
];

export function getAmbientTempDerating(insulation: 'XLPE' | 'PVC', ambientTempC: number): number {
  const t = Number.isFinite(ambientTempC) ? ambientTempC : 40;
  if (insulation === 'PVC') {
    if (t <= 25) return 1.03;
    if (t <= 30) return 1.0;
    if (t <= 35) return 0.94;
    if (t <= 40) return 0.87;
    if (t <= 45) return 0.79;
    if (t <= 50) return 0.71;
    if (t <= 55) return 0.61;
    return 0.5;
  }
  // XLPE 90°C (IEC 60364-5-52 Table B.52.14)
  if (t <= 25) return 1.04;
  if (t <= 30) return 1.0;
  if (t <= 35) return 0.96;
  if (t <= 40) return 0.91;
  if (t <= 45) return 0.87;
  if (t <= 50) return 0.82;
  if (t <= 55) return 0.76;
  if (t <= 60) return 0.71;
  return 0.65;
}

export function getCableBaseAmpacity(
  spec: IecCableSpec,
  insulation: 'XLPE' | 'PVC',
  method: 'C' | 'E'
): number {
  if (insulation === 'PVC') return method === 'C' ? spec.pvc_method_c_a : spec.pvc_method_e_a;
  return method === 'C' ? spec.xlpe_method_c_a : spec.xlpe_method_e_a;
}

export function getCableMvPerAM(spec: IecCableSpec, insulation: 'XLPE' | 'PVC'): number {
  return insulation === 'PVC' ? spec.mv_per_a_per_m_pvc : spec.mv_per_a_per_m_xlpe;
}

export const TIN_SHED_WARNING =
  'Conditional: Structural certification/strengthening required before installation';

export const ROOF_OBSTACLE_OPTIONS = [
  'Water tank',
  'Lift room',
  'Stair head room',
  'Dish / antenna',
  'Tree shade',
  'Building shade',
  'Parapet / pipe',
  'None',
];

export const ROOF_PHOTO_CHECKLIST = [
  'Roof full view',
  'Free / open space',
  'Shading objects',
  'Roof access',
];

export const ELECTRICAL_PHOTO_CHECKLIST = [
  'MDB panel (closed)',
  'MDB inside (busbar + breakers)',
  'MCCB rating plates',
];

export const POWER_LINE_OBSTACLES = ['Road', 'Drain', 'Tree', 'Building wall', 'Other'];

export const POWER_LINE_PHOTO_CHECKLIST = ['Cable route / pole', 'Sub-station entry', 'Other'];

export function defaultSolarStages(solarType?: string | null): SolarProgressStage[] {
  const st = String(solarType || '').trim().toUpperCase();
  const finalLabel =
    st === 'CAPEX'
      ? 'Commissioning & Handover'
      : st === 'BOTH'
        ? 'COD / Commissioning & Handover'
        : 'COD (Commercial Operation Date)';
  return [
    {
      key: 'physical_inspection',
      label: 'Physical Inspection',
      status: 'Not Started',
      start_date: '',
      completion_date: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
    },
    {
      key: 'design_drawing',
      label: 'Design & Drawing',
      status: 'Not Started',
      start_date: '',
      completion_date: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
    },
    {
      key: 'boq',
      label: 'BOQ',
      status: 'Not Started',
      start_date: '',
      completion_date: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
    },
    {
      key: 'execution',
      label: 'Execution',
      status: 'Not Started',
      start_date: '',
      completion_date: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
    },
    {
      key: 'cod',
      label: finalLabel,
      status: 'Not Started',
      start_date: '',
      completion_date: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
    },
  ];
}

export function defaultElectricalInfo(): SolarElectricalInfo {
  return {
    utility: '',
    substation_kva: '',
    voltage_ratio: '11/0.4 kV',
    mdb_busbar_a: '',
    mdb_location: '',
    sanctioned_load_kw: '',
    avg_monthly_kwh: '',
    tariff_category: '',
    earthing: '',
    phase: '',
    spare_breaker_space: '',
    substation_to_building: '',
    generator_kva: '',
    pf: '0.8',
    ats_available: '',
    existing_mccb_text: '',
    existing_cable_text: '',
    electrical_photos: [],
    blockage_every_ft: null,
    blockage_width_ft: null,
    blockage_remark: '',
  };
}

export function defaultNewPowerLineInfo(): SolarNewPowerLineInfo {
  return {
    needed: 'No',
    method: '',
    approx_length_rm: '',
    obstacles: [],
    route_description: '',
    photos: [],
  };
}

export function defaultNetMeteringFlags(): SolarNetMeteringFlags {
  return {
    single_phase_eligible: false,
    sanctioned_load_matched: false,
    dues_cleared: false,
    sreda_approved_equipment: false,
    notes: '',
  };
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || !String(raw).trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseSolarAssumptions(raw?: string | null): SolarAssumptions {
  const parsed = safeJsonParse<Partial<SolarAssumptions>>(raw, {});
  const num = (val: unknown, def: number, min = 0) => {
    const n = Number(val);
    return Number.isFinite(n) && n > min ? n : def;
  };
  const numAllowZero = (val: unknown, def: number) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : def;
  };
  return {
    packing_density_sqft: num(parsed.packing_density_sqft, DEFAULT_SOLAR_ASSUMPTIONS.packing_density_sqft),
    dc_ac_ratio: num(parsed.dc_ac_ratio, DEFAULT_SOLAR_ASSUMPTIONS.dc_ac_ratio),
    specific_yield: num(parsed.specific_yield, DEFAULT_SOLAR_ASSUMPTIONS.specific_yield),
    degradation_pct: numAllowZero(parsed.degradation_pct, DEFAULT_SOLAR_ASSUMPTIONS.degradation_pct),
    emission_factor: numAllowZero(parsed.emission_factor, DEFAULT_SOLAR_ASSUMPTIONS.emission_factor),
    panel_code: typeof parsed.panel_code === 'string' && parsed.panel_code.trim() ? parsed.panel_code.trim() : DEFAULT_SOLAR_ASSUMPTIONS.panel_code,
    panel_brand: typeof parsed.panel_brand === 'string' ? parsed.panel_brand.trim() : DEFAULT_SOLAR_ASSUMPTIONS.panel_brand,
    panel_model: typeof parsed.panel_model === 'string' ? parsed.panel_model.trim() : DEFAULT_SOLAR_ASSUMPTIONS.panel_model,
    panel_label: typeof parsed.panel_label === 'string' && parsed.panel_label.trim() ? parsed.panel_label.trim() : `${num(parsed.panel_watt, DEFAULT_SOLAR_ASSUMPTIONS.panel_watt)}W Panel`,
    panel_watt: num(parsed.panel_watt, DEFAULT_SOLAR_ASSUMPTIONS.panel_watt),
    panel_length_ft: num(parsed.panel_length_ft, DEFAULT_SOLAR_ASSUMPTIONS.panel_length_ft),
    panel_width_in: num(parsed.panel_width_in, DEFAULT_SOLAR_ASSUMPTIONS.panel_width_in),
    joint_gap_in: numAllowZero(parsed.joint_gap_in, DEFAULT_SOLAR_ASSUMPTIONS.joint_gap_in ?? 0),
    row_gap_ft: numAllowZero(parsed.row_gap_ft, DEFAULT_SOLAR_ASSUMPTIONS.row_gap_ft),
    walkway_shrink_in: numAllowZero(parsed.walkway_shrink_in, DEFAULT_SOLAR_ASSUMPTIONS.walkway_shrink_in),
    pf: num(parsed.pf, DEFAULT_SOLAR_ASSUMPTIONS.pf),
    cable_safety_margin: numAllowZero(parsed.cable_safety_margin, DEFAULT_SOLAR_ASSUMPTIONS.cable_safety_margin),
    opex_threshold_kwp: num(parsed.opex_threshold_kwp, DEFAULT_SOLAR_ASSUMPTIONS.opex_threshold_kwp),
    tariff_year1_bdt: numAllowZero(parsed.tariff_year1_bdt, DEFAULT_SOLAR_ASSUMPTIONS.tariff_year1_bdt),
    prepared_for: typeof parsed.prepared_for === 'string' ? parsed.prepared_for : '',
    prepared_by:
      typeof parsed.prepared_by === 'string' && parsed.prepared_by.trim()
        ? parsed.prepared_by
        : DEFAULT_SOLAR_ASSUMPTIONS.prepared_by,
    include_battery_in_report: parsed.include_battery_in_report === true,
    include_capex_in_report: parsed.include_capex_in_report === true,
    hq_combined_billing_below_kw:
      parsed.hq_combined_billing_below_kw !== null &&
      parsed.hq_combined_billing_below_kw !== undefined &&
      String(parsed.hq_combined_billing_below_kw).trim() !== '' &&
      Number(parsed.hq_combined_billing_below_kw) > 0
        ? Math.round(Number(parsed.hq_combined_billing_below_kw) * 100) / 100
        : null,
    cable_sizing_mode: parsed.cable_sizing_mode === 'legacy_excel' ? 'legacy_excel' : 'iec',
    cable_insulation: parsed.cable_insulation === 'PVC' ? 'PVC' : 'XLPE',
    cable_install_method: parsed.cable_install_method === 'C' ? 'C' : 'E',
    ambient_temp_c: num(parsed.ambient_temp_c, DEFAULT_SOLAR_ASSUMPTIONS.ambient_temp_c ?? 40, 10),
    grouping_factor: Math.min(1, Math.max(0.35, num(parsed.grouping_factor, DEFAULT_SOLAR_ASSUMPTIONS.grouping_factor ?? 1.0, 0.2))),
    default_cable_length_m: num(parsed.default_cable_length_m, DEFAULT_SOLAR_ASSUMPTIONS.default_cable_length_m ?? 30, 0),
    max_voltage_drop_pct: num(parsed.max_voltage_drop_pct, DEFAULT_SOLAR_ASSUMPTIONS.max_voltage_drop_pct ?? 1.5, 0.1),
    system_voltage: num(parsed.system_voltage, DEFAULT_SOLAR_ASSUMPTIONS.system_voltage ?? 400, 100),
    continuous_factor: num(parsed.continuous_factor, DEFAULT_SOLAR_ASSUMPTIONS.continuous_factor ?? 1.25, 0.9),
  };
}

export function parseContacts(
  rawJson?: string | null,
  fallbackName?: string | null,
  fallbackMobile?: string | null
): SolarContactPerson[] {
  const arr = safeJsonParse<unknown[]>(rawJson, []);
  const out: SolarContactPerson[] = [];
  if (Array.isArray(arr)) {
    arr.forEach((item, idx) => {
      const r = (item || {}) as Partial<SolarContactPerson>;
      const name = String(r.name || '').trim();
      const mobile = String(r.mobile || '').trim();
      const designation = String(r.designation || '').trim();
      const role = String(r.role || '').trim();
      if (name || mobile) {
        out.push({
          id: typeof r.id === 'string' && r.id ? r.id : `cnt_${idx + 1}`,
          name,
          designation,
          mobile,
          role,
        });
      }
    });
  }
  if (out.length === 0) {
    const fn = String(fallbackName || '').trim();
    const fm = String(fallbackMobile || '').trim();
    if (fn || fm) {
      out.push({ id: 'cnt_1', name: fn, designation: '', mobile: fm, role: 'Primary Contact' });
    }
  }
  return out;
}

export function parseSurveyorTeam(rawJson?: string | null): SolarTeamMember[] {
  const arr = safeJsonParse<unknown[]>(rawJson, []);
  if (!Array.isArray(arr)) return [];
  const out: SolarTeamMember[] = [];
  arr.forEach((item, idx) => {
    const r = (item || {}) as Partial<SolarTeamMember>;
    const name = String(r.name || '').trim();
    const mobile = String(r.mobile || '').trim();
    const role = String(r.role || '').trim();
    if (name || mobile) {
      out.push({
        id: typeof r.id === 'string' && r.id ? r.id : `tm_${idx + 1}`,
        name,
        role,
        mobile,
      });
    }
  });
  return out;
}

export function parsePanelConfig(rawJson?: string | null): SolarPanelConfig {
  const parsed = safeJsonParse<Partial<SolarPanelConfig>>(rawJson, {});
  const optPos = (v: unknown) => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const optNonNeg = (v: unknown) => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    panel_code: typeof parsed.panel_code === 'string' ? parsed.panel_code.trim() : '',
    panel_brand: typeof parsed.panel_brand === 'string' ? parsed.panel_brand.trim() : '',
    panel_model: typeof parsed.panel_model === 'string' ? parsed.panel_model.trim() : '',
    panel_watt: optPos(parsed.panel_watt),
    panel_length_ft: optPos(parsed.panel_length_ft),
    panel_width_in: optPos(parsed.panel_width_in),
    joint_gap_in: optNonNeg(parsed.joint_gap_in),
    row_gap_ft: optNonNeg(parsed.row_gap_ft),
    walkway_shrink_in: optNonNeg(parsed.walkway_shrink_in),
    preset_label: typeof parsed.preset_label === 'string' ? parsed.preset_label : '',
  };
}

export function resolveEffectivePanelConfig(
  projectAssumptions: SolarAssumptions,
  buildingOverride?: SolarPanelConfig | string | null,
  siteOverride?: SolarPanelConfig | string | null
): SolarAssumptions {
  const sCfg =
    typeof siteOverride === 'string' ? parsePanelConfig(siteOverride) : siteOverride || {};
  const bCfg =
    typeof buildingOverride === 'string' ? parsePanelConfig(buildingOverride) : buildingOverride || {};
  const hasSiteSpec = hasPanelOverride(sCfg);
  const baseWithSite: SolarAssumptions = hasSiteSpec
    ? {
        ...projectAssumptions,
        panel_code: sCfg.panel_code || 'SITE-CUSTOM',
        panel_brand: sCfg.panel_brand || '',
        panel_model: sCfg.panel_model || '',
        panel_label: sCfg.preset_label || `${sCfg.panel_watt || projectAssumptions.panel_watt}W (Site)`,
        panel_watt: sCfg.panel_watt && sCfg.panel_watt > 0 ? sCfg.panel_watt : projectAssumptions.panel_watt,
        panel_length_ft:
          sCfg.panel_length_ft && sCfg.panel_length_ft > 0
            ? sCfg.panel_length_ft
            : projectAssumptions.panel_length_ft,
        panel_width_in:
          sCfg.panel_width_in && sCfg.panel_width_in > 0
            ? sCfg.panel_width_in
            : projectAssumptions.panel_width_in,
        joint_gap_in:
          sCfg.joint_gap_in !== null && sCfg.joint_gap_in !== undefined
            ? sCfg.joint_gap_in
            : (projectAssumptions.joint_gap_in ?? 0),
        row_gap_ft:
          sCfg.row_gap_ft !== null && sCfg.row_gap_ft !== undefined
            ? sCfg.row_gap_ft
            : projectAssumptions.row_gap_ft,
        walkway_shrink_in:
          sCfg.walkway_shrink_in !== null && sCfg.walkway_shrink_in !== undefined
            ? sCfg.walkway_shrink_in
            : projectAssumptions.walkway_shrink_in,
      }
    : projectAssumptions;

  const hasSpecOverride = hasPanelOverride(bCfg);
  return {
    ...baseWithSite,
    panel_code: bCfg.panel_code || (hasSpecOverride ? 'CUSTOM' : baseWithSite.panel_code),
    panel_brand: bCfg.panel_brand || (hasSpecOverride ? '' : baseWithSite.panel_brand),
    panel_model: bCfg.panel_model || (hasSpecOverride ? '' : baseWithSite.panel_model),
    panel_label: bCfg.preset_label || (hasSpecOverride ? `${bCfg.panel_watt || baseWithSite.panel_watt}W Custom` : baseWithSite.panel_label),
    panel_watt: bCfg.panel_watt && bCfg.panel_watt > 0 ? bCfg.panel_watt : baseWithSite.panel_watt,
    panel_length_ft:
      bCfg.panel_length_ft && bCfg.panel_length_ft > 0
        ? bCfg.panel_length_ft
        : baseWithSite.panel_length_ft,
    panel_width_in:
      bCfg.panel_width_in && bCfg.panel_width_in > 0
        ? bCfg.panel_width_in
        : baseWithSite.panel_width_in,
    joint_gap_in:
      bCfg.joint_gap_in !== null && bCfg.joint_gap_in !== undefined
        ? bCfg.joint_gap_in
        : (baseWithSite.joint_gap_in ?? 0),
    row_gap_ft:
      bCfg.row_gap_ft !== null && bCfg.row_gap_ft !== undefined
        ? bCfg.row_gap_ft
        : baseWithSite.row_gap_ft,
    walkway_shrink_in:
      bCfg.walkway_shrink_in !== null && bCfg.walkway_shrink_in !== undefined
        ? bCfg.walkway_shrink_in
        : baseWithSite.walkway_shrink_in,
  };
}

export function hasPanelOverride(cfg?: SolarPanelConfig | null): boolean {
  if (!cfg) return false;
  return Boolean(
    (cfg.panel_code && cfg.panel_code.trim()) ||
      (cfg.panel_watt && cfg.panel_watt > 0) ||
      (cfg.panel_length_ft && cfg.panel_length_ft > 0) ||
      (cfg.panel_width_in && cfg.panel_width_in > 0) ||
      (cfg.joint_gap_in !== null && cfg.joint_gap_in !== undefined) ||
      (cfg.row_gap_ft !== null && cfg.row_gap_ft !== undefined) ||
      (cfg.walkway_shrink_in !== null && cfg.walkway_shrink_in !== undefined)
  );
}

export function parseRoofBlocks(raw?: string | null): RoofBlockRow[] {
  const arr = safeJsonParse<unknown[]>(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr.map((item, idx) => {
    const r = (item || {}) as Partial<RoofBlockRow>;
    const ns = r.ns_ft === null || r.ns_ft === undefined || String(r.ns_ft) === '' ? null : Number(r.ns_ft);
    const ew = r.ew_ft === null || r.ew_ft === undefined || String(r.ew_ft) === '' ? null : Number(r.ew_ft);
    const manual = Boolean(r.manual_override);
    const rawArea = Number(r.area_sqft);
    const computed = ns && ew && ns > 0 && ew > 0 ? round2(ns * ew) : 0;
    const area = manual ? (Number.isFinite(rawArea) && rawArea >= 0 ? round2(rawArea) : computed) : computed || (Number.isFinite(rawArea) && rawArea >= 0 ? round2(rawArea) : 0);
    return {
      id: typeof r.id === 'string' && r.id ? r.id : `blk_${idx + 1}`,
      label: typeof r.label === 'string' && r.label.trim() ? r.label.trim() : `Block ${idx + 1}`,
      ns_ft: ns !== null && Number.isFinite(ns) && ns >= 0 ? ns : null,
      ew_ft: ew !== null && Number.isFinite(ew) && ew >= 0 ? ew : null,
      area_sqft: area,
      manual_override: manual,
    };
  });
}

export function parseMccbRows(raw?: string | null): MccbRow[] {
  const arr = safeJsonParse<unknown[]>(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr.map((item, idx) => {
    const r = (item || {}) as Partial<MccbRow>;
    return {
      id: typeof r.id === 'string' && r.id ? r.id : `mccb_${idx + 1}`,
      label: typeof r.label === 'string' && r.label.trim() ? r.label.trim() : `MCCB ${idx + 1}`,
      rating_a: String(r.rating_a ?? '').trim(),
      cable_rm: String(r.cable_rm ?? '').trim(),
      max_load_a: String(r.max_load_a ?? '').trim(),
    };
  });
}

export function parseElectricalInfo(raw?: string | null): SolarElectricalInfo {
  return { ...defaultElectricalInfo(), ...safeJsonParse<Partial<SolarElectricalInfo>>(raw, {}) };
}

export function parsePowerLineInfo(raw?: string | null): SolarNewPowerLineInfo {
  return { ...defaultNewPowerLineInfo(), ...safeJsonParse<Partial<SolarNewPowerLineInfo>>(raw, {}) };
}

export function parseNetMeteringFlags(raw?: string | null): SolarNetMeteringFlags {
  return { ...defaultNetMeteringFlags(), ...safeJsonParse<Partial<SolarNetMeteringFlags>>(raw, {}) };
}

export function parseRevisionHistory(raw?: string | null): SolarRevisionEntry[] {
  const arr = safeJsonParse<unknown[]>(raw, []);
  return Array.isArray(arr) ? (arr as SolarRevisionEntry[]) : [];
}

const VALID_STAGE_STATUSES = new Set<SolarStageStatus>([
  'Not Started',
  'In Progress',
  'Submitted / Review',
  'Completed & Approved',
]);

export function parseSolarStages(raw?: string | null, solarType?: string | null): SolarProgressStage[] {
  const defaults = defaultSolarStages(solarType);
  const stUpper = String(solarType || '').trim().toUpperCase();
  const isCapex = stUpper === 'CAPEX';
  const isBoth = stUpper === 'BOTH';
  const parsed = safeJsonParse<Partial<SolarProgressStage>[]>(raw, []);
  if (!Array.isArray(parsed) || parsed.length === 0) return defaults;
  const cleaned: SolarProgressStage[] = [];
  const seenKeys = new Set<string>();
  parsed.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const rawKey = typeof item.key === 'string' && item.key.trim() ? item.key.trim() : `stage_${idx + 1}`;
    const key = seenKeys.has(rawKey) ? `${rawKey}_${idx + 1}` : rawKey;
    seenKeys.add(key);
    let label = typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `Stage ${idx + 1}`;
    if (key === 'cod' && isBoth && (/^COD \(Commercial Operation Date\)$/i.test(label) || /^Commissioning & Handover$/i.test(label))) {
      label = 'COD / Commissioning & Handover';
    } else if (key === 'cod' && isCapex && (/^COD \(Commercial Operation Date\)$/i.test(label) || /^COD \/ Commissioning & Handover$/i.test(label))) {
      label = 'Commissioning & Handover';
    } else if (key === 'cod' && !isCapex && !isBoth && (/^Commissioning & Handover$/i.test(label) || /^COD \/ Commissioning & Handover$/i.test(label))) {
      label = 'COD (Commercial Operation Date)';
    }
    const statusCandidate = String(item.status || 'Not Started') as SolarStageStatus;
    const status: SolarStageStatus = VALID_STAGE_STATUSES.has(statusCandidate) ? statusCandidate : 'Not Started';
    cleaned.push({
      key,
      label,
      status,
      start_date: String(item.start_date || ''),
      completion_date: String(item.completion_date || ''),
      responsible_name: String(item.responsible_name || ''),
      responsible_mobile: String(item.responsible_mobile || ''),
      doc_attached: Boolean(item.doc_attached),
    });
  });
  return cleaned.length > 0 ? cleaned : defaults;
}

export function parseMaintenanceLogs(raw?: string | null): SolarMaintenanceLog[] {
  const arr = safeJsonParse<unknown[]>(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr.map((item, idx) => {
    const r = (item || {}) as Partial<SolarMaintenanceLog>;
    const t = r.type === 'C' || r.type === 'I' ? r.type : 'P';
    return {
      id: typeof r.id === 'string' && r.id ? r.id : `log_${idx + 1}`,
      date: String(r.date || ''),
      type: t,
      work_done: String(r.work_done || ''),
      parts_action: String(r.parts_action || ''),
      done_by: String(r.done_by || ''),
    };
  });
}

export function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function formatBDNumber(value: number, decimals = 0): string {
  const n = Number.isFinite(value) ? value : 0;
  return n.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function isTinShedRoof(roofType?: string | null): boolean {
  const rt = String(roofType || '').toLowerCase();
  return rt.includes('tin');
}

export const SAFE_ROW_GAP_SHRINK_IN = 2;

export type OptimizationLevel = 'none' | 'safe' | 'approval_required';

export interface BlockPanelCalcResult {
  rows: number;
  panelsPerRow: number;
  panels: number;
  watt: number;
  numGaps: number;
  optimized: boolean;
  optimizationLevel: OptimizationLevel;
  requiresApproval: boolean;
  optimizedTotalIn: number;
  optimizedPerGapIn: number;
  standardGapIn: number;
  effectiveGapIn: number;
  usedNsIn: number;
  slackNsIn: number;
  ewSlackIn: number;
  optimizationNote: string;
  areaUtilizationPct: number;
}

export function calcBlockPanels(
  block: RoofBlockRow,
  assumptions: SolarAssumptions,
  blockageEveryFt?: number | null,
  blockageWidthFt?: number | null
): BlockPanelCalcResult {
  const ns = Number(block.ns_ft || 0);
  const ew = Number(block.ew_ft || 0);
  const standardGapIn = round2((Number(assumptions.row_gap_ft) || 0) * 12);
  if (ns <= 0 || ew <= 0) {
    return {
      rows: 0,
      panelsPerRow: 0,
      panels: 0,
      watt: 0,
      numGaps: 0,
      optimized: false,
      optimizationLevel: 'none',
      requiresApproval: false,
      optimizedTotalIn: 0,
      optimizedPerGapIn: 0,
      standardGapIn,
      effectiveGapIn: standardGapIn,
      usedNsIn: 0,
      slackNsIn: 0,
      ewSlackIn: 0,
      optimizationNote: '',
      areaUtilizationPct: 0,
    };
  }
  const panelLenIn = assumptions.panel_length_ft * 12;
  const gapIn = standardGapIn;
  const maxShrinkIn = Math.max(0, Number(assumptions.walkway_shrink_in) || 0);
  const jointGapIn = Math.max(0, Number(assumptions.joint_gap_in) || 0);
  const pitchWidthIn = assumptions.panel_width_in + jointGapIn;

  const nsIn = ns * 12;
  const ewIn = ew * 12;
  let rows = 0;
  let optimized = false;
  let optimizationLevel: OptimizationLevel = 'none';
  let requiresApproval = false;
  let optimizedTotalIn = 0;
  let optimizedPerGapIn = 0;
  let effectiveGapIn = gapIn;
  let optimizationNote = '';

  if (nsIn >= panelLenIn) {
    const baseRows = 1 + Math.floor((nsIn - panelLenIn) / (panelLenIn + gapIn));
    const neededForNext = (baseRows + 1) * panelLenIn + baseRows * gapIn;
    const rawShortfallIn = neededForNext - nsIn;
    const shortfallIn = round2(rawShortfallIn);

    if (baseRows >= 1 && shortfallIn > 0 && shortfallIn <= maxShrinkIn) {
      rows = baseRows + 1;
      const equalGaps = baseRows; // rows - 1 inter-row gaps, all shrunk equally
      const exactPerGap = rawShortfallIn / equalGaps;
      optimized = true;
      optimizedTotalIn = shortfallIn;
      optimizedPerGapIn = round2(exactPerGap);
      effectiveGapIn = round2(Math.max(0, gapIn - exactPerGap));
      const gapWord = equalGaps === 1 ? 'gap' : 'gaps';
      if (shortfallIn > SAFE_ROW_GAP_SHRINK_IN) {
        optimizationLevel = 'approval_required';
        requiresApproval = true;
        optimizationNote = `+1 row optimized (Approval Required > ${SAFE_ROW_GAP_SHRINK_IN} in): ${shortfallIn} in ÷ ${equalGaps} equal ${gapWord} = ${optimizedPerGapIn} in/gap → each gap ${effectiveGapIn} in (std ${gapIn} in)`;
      } else {
        optimizationLevel = 'safe';
        requiresApproval = false;
        optimizationNote = `+1 row optimized (Safe Zone ≤ ${SAFE_ROW_GAP_SHRINK_IN} in): ${shortfallIn} in ÷ ${equalGaps} equal ${gapWord} = ${optimizedPerGapIn} in/gap → each gap ${effectiveGapIn} in (std ${gapIn} in)`;
      }
    } else {
      rows = baseRows;
    }
  }

  const numGaps = Math.max(0, rows - 1);
  const usedNsIn = rows > 0 ? round2(rows * panelLenIn + numGaps * effectiveGapIn) : 0;
  const slackNsIn = rows > 0 ? round2(Math.max(0, nsIn - usedNsIn)) : round2(nsIn);

  let panelsPerRow = 0;
  if (blockageEveryFt && blockageEveryFt > 0 && blockageWidthFt && blockageWidthFt > 0) {
    // Repeating roof blockage deduction along E-W direction
    const clearStretchFt = Math.max(0, blockageEveryFt - blockageWidthFt);
    const numStretches = Math.floor(ew / blockageEveryFt);
    const remainderFt = ew - numStretches * blockageEveryFt;
    const perStretch = Math.floor((clearStretchFt * 12) / pitchWidthIn);
    const remPanels = Math.floor((Math.max(0, remainderFt) * 12) / pitchWidthIn);
    panelsPerRow = numStretches * perStretch + remPanels;
  } else {
    panelsPerRow = Math.floor(ewIn / pitchWidthIn);
  }

  const usedEwIn =
    panelsPerRow > 0 ? panelsPerRow * assumptions.panel_width_in + Math.max(0, panelsPerRow - 1) * jointGapIn : 0;
  const ewSlackIn = round2(Math.max(0, ewIn - usedEwIn));

  const panels = Math.max(0, rows * panelsPerRow);
  const blockArea = Number(block.area_sqft) > 0 ? Number(block.area_sqft) : ns * ew;
  const panelAreaSqft = assumptions.panel_length_ft * (assumptions.panel_width_in / 12);
  const areaUtilizationPct =
    blockArea > 0 ? round2(Math.min(100, ((panels * panelAreaSqft) / blockArea) * 100)) : 0;

  return {
    rows,
    panelsPerRow,
    panels,
    watt: panels * assumptions.panel_watt,
    numGaps,
    optimized,
    optimizationLevel,
    requiresApproval,
    optimizedTotalIn,
    optimizedPerGapIn,
    standardGapIn,
    effectiveGapIn,
    usedNsIn,
    slackNsIn,
    ewSlackIn,
    optimizationNote,
    areaUtilizationPct,
  };
}

export interface PanelPresetComparisonRow {
  preset: SolarPanelPreset;
  panels: number;
  kwp: number;
  optimizedBlocks: number;
}

export function comparePanelPresets(
  blocks: RoofBlockRow[],
  baseAssumptions: SolarAssumptions,
  blockageEveryFt?: number | null,
  blockageWidthFt?: number | null
): PanelPresetComparisonRow[] {
  return SOLAR_PANEL_PRESETS.map((preset) => {
    const testAssumptions: SolarAssumptions = {
      ...baseAssumptions,
      panel_watt: preset.panel_watt,
      panel_length_ft: preset.panel_length_ft,
      panel_width_in: preset.panel_width_in,
      joint_gap_in: preset.joint_gap_in,
    };
    let panels = 0;
    let optimizedBlocks = 0;
    for (const blk of blocks) {
      const r = calcBlockPanels(blk, testAssumptions, blockageEveryFt, blockageWidthFt);
      panels += r.panels;
      if (r.optimized) optimizedBlocks += 1;
    }
    return {
      preset,
      panels,
      kwp: round2((panels * preset.panel_watt) / 1000),
      optimizedBlocks,
    };
  });
}

export type ElectricalCheckStatus = 'OK' | 'Update' | 'New' | 'Verify' | 'N/A';

export interface MccbCableCheckResult {
  requiredMccbA: number;
  existingMccbDisplay: string;
  mccbStatus: ElectricalCheckStatus;
  recommendedMccbA: number | null;
  requiredCableRm: number;
  existingCableDisplay: string;
  cableStatus: ElectricalCheckStatus;
  recommendedCableRm: number | null;
  // Advanced IEC 60364-5-52 electrical & ampacity breakdown
  sizingMode: 'iec' | 'legacy_excel';
  phaseLabel: '3-phase' | '1-phase';
  systemVoltageV: number;
  powerFactor: number;
  acPowerKw: number;
  fullLoadCurrentA: number;
  designCurrentA: number;
  tempDeratingFactor: number;
  groupingFactor: number;
  combinedDeratingFactor: number;
  routeLengthM: number;
  insulation: 'XLPE' | 'PVC';
  installMethod: 'C' | 'E';
  ambientTempC: number;
  recommendedCableRuns: number;
  recommendedCableLabel: string;
  cableBaseAmpacityA: number;
  cableDeratedAmpacityA: number;
  cableLoadUtilizationPct: number;
  voltageDropV: number;
  voltageDropPct: number;
  maxVoltageDropPct: number;
  upsizedForVoltageDrop: boolean;
  dcStringCableNote: string;
  sizingStandardLabel: string;
  existingCableAmpacityA: number | null;
}

function parseSingleNumericRating(raw: string): {
  kind: 'empty' | 'none' | 'verify' | 'number';
  value: number;
} {
  const s = String(raw || '').trim();
  if (!s) return { kind: 'empty', value: 0 };
  const low = s.toLowerCase();
  if (low === 'no' || low === 'none' || low === 'nil' || low === 'n/a' || low === '-') {
    return { kind: 'none', value: 0 };
  }
  if (low.includes('uc') || low.includes('unknown') || low.includes('verify') || s.includes('+') || s.includes('/')) {
    return { kind: 'verify', value: 0 };
  }
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return { kind: 'verify', value: 0 };
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return { kind: 'none', value: 0 };
  return { kind: 'number', value: val };
}

function nextStandard(list: number[], minVal: number): number | null {
  for (const item of list) {
    if (item >= minVal) return item;
  }
  return list[list.length - 1] ?? null;
}

function formatCableRunLabel(runs: number, sizeMm2: number): string {
  return runs > 1 ? `${runs}×${sizeMm2} RM` : `${sizeMm2} RM`;
}

export interface CableSelectionOpts {
  acPowerKw?: number;
  phase?: '1-phase' | '3-phase' | '';
  routeLengthM?: number;
}

export function checkMccbAndCable(
  totalWatt: number,
  existingMccbText: string,
  existingCableText: string,
  assumptions: SolarAssumptions,
  opts?: CableSelectionOpts
): MccbCableCheckResult {
  const sizingMode: 'iec' | 'legacy_excel' = assumptions.cable_sizing_mode === 'legacy_excel' ? 'legacy_excel' : 'iec';
  const insulation: 'XLPE' | 'PVC' = assumptions.cable_insulation === 'PVC' ? 'PVC' : 'XLPE';
  const installMethod: 'C' | 'E' = assumptions.cable_install_method === 'C' ? 'C' : 'E';
  const ambientTempC = Number.isFinite(Number(assumptions.ambient_temp_c)) ? Number(assumptions.ambient_temp_c) : 40;
  const groupingFactor =
    Number.isFinite(Number(assumptions.grouping_factor)) && Number(assumptions.grouping_factor) > 0
      ? Math.min(1, Number(assumptions.grouping_factor))
      : 1.0;
  const tempDeratingFactor = getAmbientTempDerating(insulation, ambientTempC);
  const combinedDeratingFactor = round2(tempDeratingFactor * groupingFactor);
  const maxVoltageDropPct = Number(assumptions.max_voltage_drop_pct) > 0 ? Number(assumptions.max_voltage_drop_pct) : 1.5;
  const continuousFactor = Number(assumptions.continuous_factor) > 0 ? Number(assumptions.continuous_factor) : 1.25;
  const routeLengthM =
    opts?.routeLengthM && opts.routeLengthM > 0
      ? opts.routeLengthM
      : Number(assumptions.default_cable_length_m) > 0
        ? Number(assumptions.default_cable_length_m)
        : 30;
  const pf = assumptions.pf > 0 ? Math.min(1, assumptions.pf) : 0.95;
  const dcAcRatio = assumptions.dc_ac_ratio > 0 ? assumptions.dc_ac_ratio : 1.2;
  const acPowerKw =
    opts?.acPowerKw && opts.acPowerKw > 0
      ? round2(opts.acPowerKw)
      : totalWatt > 0
        ? round2(totalWatt / 1000 / dcAcRatio)
        : 0;
  const phaseLabel: '3-phase' | '1-phase' =
    opts?.phase === '1-phase' || (opts?.phase !== '3-phase' && acPowerKw > 0 && acPowerKw <= 5 && totalWatt <= 6000)
      ? '1-phase'
      : '3-phase';
  const systemVoltageV = phaseLabel === '1-phase' ? 230 : Number(assumptions.system_voltage) > 0 ? Number(assumptions.system_voltage) : 400;
  const sizingStandardLabel =
    sizingMode === 'iec'
      ? `IEC 60364-5-52 · ${insulation} ${insulation === 'XLPE' ? '90°C' : '70°C'} · Method ${installMethod} · ${ambientTempC}°C (k=${combinedDeratingFactor.toFixed(2)})`
      : `Legacy Excel Ratio · PF ${pf} · Safety +${Math.round((assumptions.cable_safety_margin || 0.25) * 100)}%`;

  if (totalWatt <= 0) {
    return {
      requiredMccbA: 0,
      existingMccbDisplay: existingMccbText || '-',
      mccbStatus: 'N/A',
      recommendedMccbA: null,
      requiredCableRm: 0,
      existingCableDisplay: existingCableText || '-',
      cableStatus: 'N/A',
      recommendedCableRm: null,
      sizingMode,
      phaseLabel,
      systemVoltageV,
      powerFactor: pf,
      acPowerKw: 0,
      fullLoadCurrentA: 0,
      designCurrentA: 0,
      tempDeratingFactor,
      groupingFactor,
      combinedDeratingFactor,
      routeLengthM,
      insulation,
      installMethod,
      ambientTempC,
      recommendedCableRuns: 1,
      recommendedCableLabel: '-',
      cableBaseAmpacityA: 0,
      cableDeratedAmpacityA: 0,
      cableLoadUtilizationPct: 0,
      voltageDropV: 0,
      voltageDropPct: 0,
      maxVoltageDropPct,
      upsizedForVoltageDrop: false,
      dcStringCableNote: '4 mm² / 6 mm² PV1-F (1000–1500V DC, UV-resistant)',
      sizingStandardLabel,
      existingCableAmpacityA: null,
    };
  }

  // Real Inverter AC Full Load Current (Ib) & Continuous Design Current (Id = Ib × 1.25)
  const fullLoadCurrentA = round2(
    phaseLabel === '1-phase'
      ? (acPowerKw * 1000) / (systemVoltageV * pf)
      : (acPowerKw * 1000) / (Math.sqrt(3) * systemVoltageV * pf)
  );
  const designCurrentA = round2(fullLoadCurrentA * continuousFactor);

  // MCCB evaluation
  const requiredMccbA = sizingMode === 'iec' ? designCurrentA : round2(totalWatt / 700);
  const mccbStandardA = nextStandard(STANDARD_MCCB_RATINGS, requiredMccbA) ?? Math.ceil(requiredMccbA);
  const mccbParsed = parseSingleNumericRating(existingMccbText);
  let mccbStatus: ElectricalCheckStatus = 'New';
  let recommendedMccbA: number | null = null;
  if (mccbParsed.kind === 'number') {
    if (mccbParsed.value >= requiredMccbA) {
      mccbStatus = 'OK';
    } else {
      mccbStatus = 'Update';
      recommendedMccbA = mccbStandardA;
    }
  } else if (mccbParsed.kind === 'verify') {
    mccbStatus = 'Verify';
    recommendedMccbA = mccbStandardA;
  } else {
    mccbStatus = 'New';
    recommendedMccbA = mccbStandardA;
  }

  // Cable selection: Real IEC 60364-5-52 ampacity + temp/grouping derating + voltage drop + parallel runs
  const pickIecCable = (minDesignA: number) => {
    const vdMultiplier = phaseLabel === '1-phase' ? 2 / Math.sqrt(3) : 1.0; // approx single-phase loop factor
    let thermalChoice: { runs: number; spec: IecCableSpec; iz: number } | null = null;
    let finalChoice: { runs: number; spec: IecCableSpec; iz: number; vdV: number; vdPct: number } | null = null;

    // Prefer single cable up to 300 mm² first, then parallel runs of practical 95–240 mm² RM cables
    const runCandidates: Array<{ runs: number; sizes: IecCableSpec[] }> = [
      { runs: 1, sizes: IEC_CABLE_TABLE.filter((c) => c.size_mm2 <= 300) },
      { runs: 2, sizes: IEC_CABLE_TABLE.filter((c) => c.size_mm2 >= 70 && c.size_mm2 <= 240) },
      { runs: 3, sizes: IEC_CABLE_TABLE.filter((c) => c.size_mm2 >= 95 && c.size_mm2 <= 240) },
      { runs: 4, sizes: IEC_CABLE_TABLE.filter((c) => c.size_mm2 >= 120 && c.size_mm2 <= 240) },
      { runs: 5, sizes: IEC_CABLE_TABLE.filter((c) => c.size_mm2 >= 150 && c.size_mm2 <= 240) },
      { runs: 1, sizes: IEC_CABLE_TABLE.filter((c) => c.size_mm2 >= 400) },
    ];

    for (const group of runCandidates) {
      for (const spec of group.sizes) {
        const baseA = getCableBaseAmpacity(spec, insulation, installMethod);
        const iz = baseA * combinedDeratingFactor * group.runs;
        if (iz >= minDesignA) {
          if (!thermalChoice) thermalChoice = { runs: group.runs, spec, iz };
          const mv = getCableMvPerAM(spec, insulation) * vdMultiplier;
          const vdV = (mv * (fullLoadCurrentA / group.runs) * routeLengthM) / 1000;
          const vdPct = (vdV / systemVoltageV) * 100;
          if (vdPct <= maxVoltageDropPct) {
            finalChoice = { runs: group.runs, spec, iz, vdV, vdPct };
            break;
          }
        }
      }
      if (finalChoice) break;
    }

    if (!finalChoice) {
      const fb = thermalChoice || { runs: 6, spec: IEC_CABLE_TABLE.find((c) => c.size_mm2 === 240)!, iz: 6 * 500 * combinedDeratingFactor };
      const mv = getCableMvPerAM(fb.spec, insulation) * vdMultiplier;
      const vdV = (mv * (fullLoadCurrentA / fb.runs) * routeLengthM) / 1000;
      const vdPct = (vdV / systemVoltageV) * 100;
      finalChoice = { ...fb, vdV, vdPct };
    }

    const upsizedForVoltageDrop =
      thermalChoice !== null &&
      (finalChoice.spec.size_mm2 !== thermalChoice.spec.size_mm2 || finalChoice.runs !== thermalChoice.runs);

    return { ...finalChoice, upsizedForVoltageDrop };
  };

  // Evaluate required cable against continuous design current (Ib * 1.25 <= Iz)
  const iecPick = pickIecCable(Math.max(designCurrentA, 0.1));
  const legacyMargin = assumptions.cable_safety_margin >= 0 ? assumptions.cable_safety_margin : 0.25;
  const legacyRequiredRm = round2(((totalWatt / (400 * 1.732 * (assumptions.pf || 0.8))) * (1 + legacyMargin)) / (9 * 0.6));
  const legacyStrictThreshold = legacyRequiredRm / (1 + legacyMargin);

  const recommendedCableRuns = sizingMode === 'iec' ? iecPick.runs : 1;
  const baseRequiredSizeMm2 =
    sizingMode === 'iec'
      ? iecPick.spec.size_mm2
      : nextStandard(STANDARD_CABLE_SIZES, legacyRequiredRm) ?? legacyRequiredRm;
  const recommendedCableLabel =
    sizingMode === 'iec'
      ? formatCableRunLabel(iecPick.runs, iecPick.spec.size_mm2)
      : `${baseRequiredSizeMm2} RM`;
  const cableBaseAmpacityA = round2(getCableBaseAmpacity(iecPick.spec, insulation, installMethod) * iecPick.runs);
  const cableDeratedAmpacityA = round2(iecPick.iz);
  const cableLoadUtilizationPct = cableDeratedAmpacityA > 0 ? round2((fullLoadCurrentA / cableDeratedAmpacityA) * 100) : 0;
  const voltageDropV = round2(iecPick.vdV);
  const voltageDropPct = round2(iecPick.vdPct);

  // Check existing cable
  const cableParsed = parseSingleNumericRating(existingCableText);
  let cableStatus: ElectricalCheckStatus = 'New';
  let recommendedCableRm: number | null = null;
  let existingCableAmpacityA: number | null = null;

  if (cableParsed.kind === 'number') {
    if (sizingMode === 'iec') {
      // Find closest standard cable spec >= or closest to existing size
      const exSpec =
        IEC_CABLE_TABLE.find((c) => c.size_mm2 === cableParsed.value) ||
        [...IEC_CABLE_TABLE].reverse().find((c) => c.size_mm2 <= cableParsed.value) ||
        IEC_CABLE_TABLE[0];
      existingCableAmpacityA = round2(getCableBaseAmpacity(exSpec, insulation, installMethod) * combinedDeratingFactor);
      if (existingCableAmpacityA >= fullLoadCurrentA && cableParsed.value >= iecPick.spec.size_mm2 && iecPick.runs === 1) {
        cableStatus = 'OK';
      } else if (existingCableAmpacityA >= designCurrentA && voltageDropPct <= maxVoltageDropPct && iecPick.runs === 1) {
        cableStatus = 'OK';
      } else {
        cableStatus = 'Update';
        recommendedCableRm = baseRequiredSizeMm2;
      }
    } else {
      if (cableParsed.value >= legacyStrictThreshold) {
        cableStatus = 'OK';
      } else {
        cableStatus = 'Update';
        recommendedCableRm = nextStandard(STANDARD_CABLE_SIZES, legacyStrictThreshold);
      }
    }
  } else if (cableParsed.kind === 'verify') {
    cableStatus = 'Verify';
    recommendedCableRm = sizingMode === 'iec' ? baseRequiredSizeMm2 : nextStandard(STANDARD_CABLE_SIZES, legacyStrictThreshold);
  } else {
    cableStatus = 'New';
    recommendedCableRm = sizingMode === 'iec' ? baseRequiredSizeMm2 : nextStandard(STANDARD_CABLE_SIZES, legacyStrictThreshold);
  }

  const dcStringCableNote =
    acPowerKw >= 100
      ? '6 mm² PV1-F DC string (1500V DC, UV-resistant, ~55A max)'
      : '4 mm² / 6 mm² PV1-F DC string (1000–1500V DC, UV-resistant)';

  return {
    requiredMccbA,
    existingMccbDisplay: existingMccbText || 'No',
    mccbStatus,
    recommendedMccbA,
    requiredCableRm: sizingMode === 'iec' ? baseRequiredSizeMm2 : legacyRequiredRm,
    existingCableDisplay: existingCableText || 'No',
    cableStatus,
    recommendedCableRm,
    sizingMode,
    phaseLabel,
    systemVoltageV,
    powerFactor: pf,
    acPowerKw,
    fullLoadCurrentA,
    designCurrentA,
    tempDeratingFactor,
    groupingFactor,
    combinedDeratingFactor,
    routeLengthM,
    insulation,
    installMethod,
    ambientTempC,
    recommendedCableRuns,
    recommendedCableLabel,
    cableBaseAmpacityA,
    cableDeratedAmpacityA,
    cableLoadUtilizationPct,
    voltageDropV,
    voltageDropPct,
    maxVoltageDropPct,
    upsizedForVoltageDrop: sizingMode === 'iec' ? iecPick.upsizedForVoltageDrop : false,
    dcStringCableNote,
    sizingStandardLabel,
    existingCableAmpacityA,
  };
}

export type FeasibilityCategory = 'opex' | 'opex_clustered' | 'capex' | 'not_suitable';

export interface SolarBuildingComputed {
  building: SolarBuilding;
  siteId: number;
  siteCode: string;
  siteName: string;
  division: string;
  roofBlocks: RoofBlockRow[];
  mccbRows: MccbRow[];
  electrical: SolarElectricalInfo;
  powerLine: SolarNewPowerLineInfo;
  netMetering: SolarNetMeteringFlags;
  revisionHistory: SolarRevisionEntry[];
  contacts: SolarContactPerson[];
  surveyorTeam: SolarTeamMember[];
  panelConfig: SolarPanelConfig;
  hasCustomPanel: boolean;
  effectiveAssumptions: SolarAssumptions;
  rowGapNotes: string[];
  hasRowGapOptimization: boolean;
  hasApprovalRequiredOptimization: boolean;
  areaUtilizationPct: number;
  totalUsableAreaSqft: number;
  isTinShed: boolean;
  tinShedWarning: string;
  // Unified capacity (SINGLE SOURCE OF TRUTH: Panels × Selected Panel Watt; area fallback ONLY when N-S/E-W missing)
  capacityBasis: 'panel_count' | 'area_fallback' | 'not_suitable';
  dcKwp: number;
  acKw: number;
  year1GenKwh: number;
  year1Co2Tonnes: number;
  // Detailed design metrics (from N-S & E-W roof blocks)
  totalPanels: number;
  designTotalWatt: number;
  designDcKwp: number;
  blockBreakdowns: Array<{
    block: RoofBlockRow;
  } & BlockPanelCalcResult>;
  electricalCheck: MccbCableCheckResult;
  // Feasibility rule output
  feasibilityCategory: FeasibilityCategory;
  feasibilityLabel: string;
  clusterCombinedKwp: number;
}

export interface EmsBatterySizing {
  label: string;
  units: number;
  totalKw: number;
  totalKwh: number;
}

/**
 * Standardized EMS/Battery block sizing matching Technical Feasibility Report Section 5.3.1:
 *   - 200 kW / 261 kWh
 *   - 125 kW / 261 kWh
 *   - 45 kW / 96 kWh
 */
export function calcEmsBatterySizing(acKw: number): EmsBatterySizing {
  const target = Math.max(0, Math.round(Number(acKw) || 0));
  if (target <= 0) return { label: '-', units: 0, totalKw: 0, totalKwh: 0 };

  let rem = target;
  let u200 = 0;
  let u125 = 0;
  let u45 = 0;

  while (rem > 125) {
    u200 += 1;
    rem -= 200;
  }
  if (rem > 45) {
    u125 += 1;
  } else if (rem > 0) {
    u45 += 1;
  }

  const parts: string[] = [];
  if (u200 > 0) parts.push(`${u200} × 200 kW / 261 kWh`);
  if (u125 > 0) parts.push(`${u125} × 125 kW / 261 kWh`);
  if (u45 > 0) parts.push(`${u45} × 45 kW / 96 kWh`);

  return {
    label: parts.join(' + '),
    units: u200 + u125 + u45,
    totalKw: u200 * 200 + u125 * 125 + u45 * 45,
    totalKwh: u200 * 261 + u125 * 261 + u45 * 96,
  };
}

export interface SolarSiteComputed {
  site: ProjectSite;
  division: string;
  contacts: SolarContactPerson[];
  buildings: SolarBuildingComputed[];
  progress: SolarSiteProgress | null;
  stages: SolarProgressStage[];
  maintenanceLogs: SolarMaintenanceLog[];
  completedStagesCount: number;
  roofTypeSummary: string;
  hasTinShed: boolean;
  totalUsableAreaSqft: number;
  totalPanels: number;
  dcKwp: number;
  acKw: number;
  year1GenKwh: number;
  year1Co2Tonnes: number;
  emsSizing: EmsBatterySizing;
  panelConfig: SolarPanelConfig;
  hasCustomPanel: boolean;
  effectiveAssumptions: SolarAssumptions;
  panelLabel: string;
  feasibleCount: number;
  opexFeasibleCount: number;
  capexOnlyCount: number;
  notFeasibleCount: number;
  conditionalCount: number;
  notFeasibleReasonsSummary: string;
  siteFeasibilityCategory: FeasibilityCategory;
  siteFeasibilityLabel: string;
  // Auto-merged from building survey reports (single source of truth)
  mergedGps: string;
  effectiveDcKwp: number;
  effectiveAcKw: number;
  capacitySource: 'auto_survey' | 'manual_override';
  acOverrideNote: string;
  surveyStartDate: string;
  surveyLatestDate: string;
  primarySurveyorName: string;
  primarySurveyorMobile: string;
  surveyPendingCount: number;
  autoMergedStage1: boolean;
}

export interface SolarDivisionSummary {
  division: string;
  sitesCount: number;
  buildingsCount: number;
  totalUsableAreaSqft: number;
  totalPanels: number;
  dcKwp: number;
  acKw: number;
  sharePct: number;
}

export interface SolarYearProjectionRow {
  year: number;
  generationKwh: number;
  co2Tonnes: number;
  tariffBdt: number;
  energyChargeBdt: number;
  cumulativeCroreBdt: number;
}

export interface SolarProjectSummary {
  assumptions: SolarAssumptions;
  totalSites: number;
  totalBuildings: number;
  measuredBuildings: number;
  approxBuildings: number;
  notSuitableBuildings: number;
  areaFallbackBuildingsCount: number;
  tinShedBuildings: number;
  totalUsableAreaSqft: number;
  totalDcKwp: number;
  totalAcKw: number;
  totalPanels: number;
  emsTotalUnits: number;
  emsTotalKw: number;
  emsTotalKwh: number;
  year1GenKwh: number;
  year25GenKwh: number;
  dailyAvgKwh: number;
  year1Co2Tonnes: number;
  year25Co2Tonnes: number;
  opexSitesCount: number;
  clusteredSitesCount: number;
  capexSitesCount: number;
  opexBuildingsCount: number;
  clusteredBuildingsCount: number;
  capexBuildingsCount: number;
  sites: SolarSiteComputed[];
  buildings: SolarBuildingComputed[];
  divisions: SolarDivisionSummary[];
  projection25Yr: SolarYearProjectionRow[];
  mccbActionCount: number;
  cableActionCount: number;
}

export function calcSumArea(blocks: RoofBlockRow[]): number {
  return round2(blocks.reduce((sum, b) => sum + (Number(b.area_sqft) || 0), 0));
}

export function aggregateSolarProject(
  sites: ProjectSite[],
  buildings: SolarBuilding[],
  progressRows: SolarSiteProgress[],
  assumptionsInput?: SolarAssumptions | string | null,
  solarType?: string | null
): SolarProjectSummary {
  const assumptions =
    typeof assumptionsInput === 'string' || !assumptionsInput
      ? parseSolarAssumptions(typeof assumptionsInput === 'string' ? assumptionsInput : null)
      : assumptionsInput;

  const progressBySite = new Map<number, SolarSiteProgress>();
  for (const pr of progressRows) progressBySite.set(pr.site_id, pr);

  const threshold = assumptions.opex_threshold_kwp > 0 ? assumptions.opex_threshold_kwp : 20;
  const density = assumptions.packing_density_sqft > 0 ? assumptions.packing_density_sqft : 100;
  const ratio = assumptions.dc_ac_ratio > 0 ? assumptions.dc_ac_ratio : 1.2;

  const computedBuildings: SolarBuildingComputed[] = [];
  const siteComputeds: SolarSiteComputed[] = [];

  for (const site of sites) {
    const siteBuildingsRaw = buildings.filter((b) => b.site_id === site.id);
    const division = (site.division || '').trim() || 'General';

    const siteContacts = parseContacts(site.contacts_json, site.contact_person, site.contact_number);
    const sitePanelConfig = parsePanelConfig(site.panel_config_json);
    const hasSiteCustomPanel = hasPanelOverride(sitePanelConfig);
    const siteEffectiveAssumptions = resolveEffectivePanelConfig(assumptions, null, sitePanelConfig);
    const sitePanelLabel =
      siteEffectiveAssumptions.panel_label ||
      [siteEffectiveAssumptions.panel_brand, siteEffectiveAssumptions.panel_model].filter(Boolean).join(' ') ||
      `${siteEffectiveAssumptions.panel_watt}W`;

    // First pass: calculate area & raw DC kWp per building (Building override -> Site panel -> Project default)
    const intermediates = siteBuildingsRaw.map((b) => {
      const roofBlocks = parseRoofBlocks(b.roof_blocks_json);
      const mccbRows = parseMccbRows(b.mccb_rows_json);
      const electrical = parseElectricalInfo(b.electrical_json);
      const powerLine = parsePowerLineInfo(b.new_power_line_json);
      const netMetering = parseNetMeteringFlags(b.net_metering_json);
      const revisionHistory = parseRevisionHistory(b.revision_history_json);
      const contacts = parseContacts(b.contacts_json, b.contact_person, b.contact_mobile);
      const surveyorTeam = parseSurveyorTeam(b.surveyor_team_json);
      const panelConfig = parsePanelConfig(b.panel_config_json);
      const hasCustomPanel = hasPanelOverride(panelConfig);
      const effectiveAssumptions = resolveEffectivePanelConfig(assumptions, panelConfig, sitePanelConfig);

      const blocksArea = calcSumArea(roofBlocks);
      const totalUsableAreaSqft =
        blocksArea > 0 ? blocksArea : round2(Number(b.total_usable_area_sqft || 0));

      const isSuitable = b.data_status !== 'Not suitable';

      const blockBreakdowns = roofBlocks.map((block) => ({
        block,
        ...calcBlockPanels(
          block,
          effectiveAssumptions,
          electrical.blockage_every_ft,
          electrical.blockage_width_ft
        ),
      }));
      const hasBlockDimensions = roofBlocks.some(
        (blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0
      );
      const totalPanels = isSuitable
        ? blockBreakdowns.reduce((s, x) => s + x.panels, 0)
        : 0;
      const designTotalWatt = totalPanels * effectiveAssumptions.panel_watt;
      const designDcKwp = round2(designTotalWatt / 1000);

      // SINGLE SOURCE OF TRUTH for DC/AC capacity:
      // Always use (Total Panels × Selected Panel Watt) ÷ 1,000 whenever roof dimensions exist.
      // Fall back to Area ÷ Packing Density ONLY when no N-S/E-W dimensions were entered yet.
      let capacityBasis: 'panel_count' | 'area_fallback' | 'not_suitable' = 'not_suitable';
      let dcKwp = 0;
      let acKw = 0;
      if (!isSuitable) {
        capacityBasis = 'not_suitable';
      } else if (hasBlockDimensions) {
        capacityBasis = 'panel_count';
        dcKwp = designDcKwp;
        acKw = dcKwp > 0 ? Math.round(dcKwp / ratio) : 0;
      } else if (totalUsableAreaSqft > 0) {
        capacityBasis = 'area_fallback';
        dcKwp = round2(totalUsableAreaSqft / density);
        acKw = dcKwp > 0 ? Math.round(dcKwp / ratio) : 0;
      }

      const rowGapNotes = blockBreakdowns
        .filter((x) => x.optimized && x.optimizationNote)
        .map((x) => `${x.block.label}: ${x.optimizationNote}`);
      const hasApprovalRequiredOptimization = blockBreakdowns.some((x) => x.requiresApproval);
      const panelAreaSqft =
        effectiveAssumptions.panel_length_ft * (effectiveAssumptions.panel_width_in / 12);
      const areaUtilizationPct =
        totalUsableAreaSqft > 0 && totalPanels > 0
          ? round2(Math.min(100, ((totalPanels * panelAreaSqft) / totalUsableAreaSqft) * 100))
          : 0;

      // Prefer MCCB/Cable input from electrical_json, fallback to first dynamic MCCB row
      const existingMccbText =
        electrical.existing_mccb_text ||
        (mccbRows.length === 1 && mccbRows[0].rating_a
          ? mccbRows[0].rating_a
          : mccbRows.length > 1
            ? mccbRows.map((m) => m.rating_a).filter(Boolean).join('+')
            : '');
      const existingCableText =
        electrical.existing_cable_text ||
        (mccbRows.length === 1 && mccbRows[0].cable_rm
          ? mccbRows[0].cable_rm
          : mccbRows.length > 1
            ? mccbRows.map((m) => m.cable_rm).filter(Boolean).join('+')
            : '');

      // Electrical sizing uses the exact same unified DC Watt, AC kW, phase & route length
      const checkWatt = capacityBasis === 'panel_count' ? designTotalWatt : dcKwp * 1000;
      const routeLenRaw = Number(String(powerLine.approx_length_rm || '').replace(/[^\d.]/g, ''));
      const cableOpts: CableSelectionOpts = {
        acPowerKw: acKw,
        phase: electrical.phase === '1-phase' ? '1-phase' : electrical.phase === '3-phase' ? '3-phase' : '',
        routeLengthM: Number.isFinite(routeLenRaw) && routeLenRaw > 0 ? routeLenRaw : undefined,
      };
      const electricalCheck = isSuitable
        ? checkMccbAndCable(checkWatt, existingMccbText, existingCableText, effectiveAssumptions, cableOpts)
        : checkMccbAndCable(0, existingMccbText, existingCableText, effectiveAssumptions, cableOpts);

      return {
        b,
        roofBlocks,
        mccbRows,
        electrical,
        powerLine,
        netMetering,
        revisionHistory,
        contacts,
        surveyorTeam,
        panelConfig,
        hasCustomPanel,
        effectiveAssumptions,
        rowGapNotes,
        hasApprovalRequiredOptimization,
        areaUtilizationPct,
        totalUsableAreaSqft,
        capacityBasis,
        dcKwp,
        acKw,
        blockBreakdowns,
        totalPanels,
        designTotalWatt,
        designDcKwp,
        electricalCheck,
        isTinShed: isTinShedRoof(b.roof_type),
      };
    });

    // Compute manual cluster totals within this site
    const clusterTotals = new Map<string, number>();
    const siteTotalDc = round2(intermediates.reduce((s, x) => s + x.dcKwp, 0));
    for (const item of intermediates) {
      if (item.b.data_status === 'Not suitable') continue;
      if (item.b.manual_opex_override === 1) {
        const key = (item.b.cluster_group || '').trim().toLowerCase() || '__site__';
        clusterTotals.set(key, round2((clusterTotals.get(key) || 0) + item.dcKwp));
      }
    }

    const siteBuildingsComputed: SolarBuildingComputed[] = intermediates.map((item) => {
      let feasibilityCategory: FeasibilityCategory = 'capex';
      let feasibilityLabel = `CAPEX Feasible (Below ${threshold} kW OPEX threshold)`;
      let clusterCombinedKwp = 0;

      if (item.b.data_status === 'Not suitable') {
        feasibilityCategory = 'not_suitable';
        feasibilityLabel = 'CAPEX Suggested (Technical Review)';
      } else if (item.dcKwp >= threshold) {
        feasibilityCategory = 'opex';
        feasibilityLabel = 'OPEX Feasible';
      } else if (item.b.manual_opex_override === 1) {
        const key = (item.b.cluster_group || '').trim().toLowerCase() || '__site__';
        // Check named cluster sum, or entire site sum if grouped under default cluster
        const groupSum = Math.max(clusterTotals.get(key) || 0, key === '__site__' ? siteTotalDc : 0);
        clusterCombinedKwp = round2(groupSum);
        if (groupSum >= threshold || siteTotalDc >= threshold) {
          feasibilityCategory = 'opex_clustered';
          feasibilityLabel = 'OPEX Feasible (Special Consideration - Clustered)';
        } else {
          feasibilityCategory = 'capex';
          feasibilityLabel = `CAPEX Feasible (Below ${threshold} kW OPEX threshold)`;
        }
      }

      const year1GenKwh = Math.round(item.dcKwp * assumptions.specific_yield);
      const year1Co2Tonnes = round2((year1GenKwh * assumptions.emission_factor) / 1000);

      return {
        building: item.b,
        siteId: site.id,
        siteCode: site.site_code,
        siteName: site.site_name,
        division,
        roofBlocks: item.roofBlocks,
        mccbRows: item.mccbRows,
        electrical: item.electrical,
        powerLine: item.powerLine,
        netMetering: item.netMetering,
        revisionHistory: item.revisionHistory,
        contacts: item.contacts,
        surveyorTeam: item.surveyorTeam,
        panelConfig: item.panelConfig,
        hasCustomPanel: item.hasCustomPanel,
        effectiveAssumptions: item.effectiveAssumptions,
        rowGapNotes: item.rowGapNotes,
        hasRowGapOptimization: item.rowGapNotes.length > 0,
        hasApprovalRequiredOptimization: item.hasApprovalRequiredOptimization,
        areaUtilizationPct: item.areaUtilizationPct,
        totalUsableAreaSqft: item.totalUsableAreaSqft,
        isTinShed: item.isTinShed,
        tinShedWarning: item.isTinShed ? TIN_SHED_WARNING : '',
        capacityBasis: item.capacityBasis,
        dcKwp: item.dcKwp,
        acKw: item.acKw,
        year1GenKwh,
        year1Co2Tonnes,
        totalPanels: item.totalPanels,
        designTotalWatt: item.designTotalWatt,
        designDcKwp: item.designDcKwp,
        blockBreakdowns: item.blockBreakdowns,
        electricalCheck: item.electricalCheck,
        feasibilityCategory,
        feasibilityLabel,
        clusterCombinedKwp,
      };
    });

    computedBuildings.push(...siteBuildingsComputed);

    const siteArea = round2(siteBuildingsComputed.reduce((s, b) => s + b.totalUsableAreaSqft, 0));
    const sitePanels = siteBuildingsComputed.reduce((s, b) => s + b.totalPanels, 0);
    const siteDc = round2(siteBuildingsComputed.reduce((s, b) => s + b.dcKwp, 0));
    const siteAc = siteBuildingsComputed.reduce((s, b) => s + b.acKw, 0);
    const siteYear1Gen = siteBuildingsComputed.reduce((s, b) => s + b.year1GenKwh, 0);
    const siteYear1Co2 = round2((siteYear1Gen * assumptions.emission_factor) / 1000);
    const emsSizing = calcEmsBatterySizing(siteAc);

    const hasTinShed = siteBuildingsComputed.some((b) => b.isTinShed);
    const roofTypes = Array.from(
      new Set(siteBuildingsComputed.map((b) => b.building.roof_type).filter(Boolean))
    );
    const roofTypeSummary =
      roofTypes.length === 0
        ? '-'
        : roofTypes.includes('Concrete + Tin') || (roofTypes.includes('RCC') && roofTypes.includes('Tin Shed'))
          ? 'Concrete, Tin shed (conditional)'
          : roofTypes.includes('Tin Shed') && roofTypes.length === 1
            ? 'Tin shed (conditional)'
            : roofTypes.join(', ');

    const hasOpex = siteBuildingsComputed.some((b) => b.feasibilityCategory === 'opex');
    const hasClustered = siteBuildingsComputed.some((b) => b.feasibilityCategory === 'opex_clustered');
    const allNotSuitable =
      siteBuildingsComputed.length > 0 &&
      siteBuildingsComputed.every((b) => b.feasibilityCategory === 'not_suitable');

    let siteFeasibilityCategory: FeasibilityCategory = 'capex';
    let siteFeasibilityLabel = 'CAPEX Suggested (Customized Scope Recommended)';
    if (allNotSuitable) {
      siteFeasibilityCategory = 'not_suitable';
      siteFeasibilityLabel = 'CAPEX Suggested (Technical Review)';
    } else if (hasOpex) {
      siteFeasibilityCategory = 'opex';
      siteFeasibilityLabel = 'OPEX Feasible';
    } else if (hasClustered) {
      siteFeasibilityCategory = 'opex_clustered';
      siteFeasibilityLabel = 'OPEX Feasible (Special Consideration - Clustered)';
    } else if (siteDc >= threshold) {
      // Combined site capacity exceeds threshold even though individual roofs are < 20 kWp
      siteFeasibilityCategory = 'opex_clustered';
      siteFeasibilityLabel = 'OPEX Feasible (Special Consideration - Clustered)';
    } else if (siteBuildingsComputed.length === 0) {
      siteFeasibilityCategory = 'capex';
      siteFeasibilityLabel = 'Pending Building Survey';
    }

    // Auto-merge Site GPS & Contacts from building surveys when blank at site level
    const mergedGps =
      (site.gps_coords || '').trim() ||
      siteBuildingsComputed.map((b) => (b.building.gps_coords || '').trim()).find(Boolean) ||
      '';
    let mergedSiteContacts: SolarContactPerson[] = siteContacts;
    if (mergedSiteContacts.length === 0 && siteBuildingsComputed.length > 0) {
      const seen = new Set<string>();
      const collected: SolarContactPerson[] = [];
      for (const b of siteBuildingsComputed) {
        for (const c of b.contacts) {
          const key = `${(c.name || '').trim().toLowerCase()}|${(c.mobile || '').trim()}`;
          if (!key || key === '|' || seen.has(key)) continue;
          seen.add(key);
          collected.push(c);
          if (collected.length >= 6) break;
        }
        if (collected.length >= 6) break;
      }
      mergedSiteContacts = collected;
    }

    // Collect survey dates, primary surveyor & pending items across the site's buildings
    const validSurveyDates = siteBuildingsComputed
      .map((b) => (b.building.survey_date || '').trim())
      .filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d))
      .map((d) => d.slice(0, 10))
      .sort();
    const surveyStartDate = validSurveyDates[0] || '';
    const surveyLatestDate = validSurveyDates[validSurveyDates.length - 1] || '';
    const firstSurveyorBld = siteBuildingsComputed.find(
      (b) => (b.building.surveyor_name || '').trim() || (b.building.surveyor_mobile || '').trim()
    );
    const primarySurveyorName = (firstSurveyorBld?.building.surveyor_name || '').trim();
    const primarySurveyorMobile = (firstSurveyorBld?.building.surveyor_mobile || '').trim();
    const surveyPendingCount = siteBuildingsComputed.filter(
      (b) => (b.building.revision_note || '').includes('Pending survey items:') && !/All key survey items completed/i.test(b.building.revision_note || '')
    ).length;

    const pr = progressBySite.get(site.id) || null;
    const rawStages = parseSolarStages(pr?.stages_json, solarType);
    let autoMergedStage1 = false;
    const stages: SolarProgressStage[] = rawStages.map((st) => {
      if (st.key !== 'physical_inspection' || siteBuildingsComputed.length === 0) return st;
      const allApproved = siteBuildingsComputed.every(
        (b) => b.building.revision_status === 'Design Verified' || b.building.revision_status === 'Final As-Built'
      );
      let nextStatus = st.status;
      if (st.status === 'Not Started') {
        autoMergedStage1 = true;
        if (allApproved && surveyPendingCount === 0) {
          nextStatus = 'Completed & Approved';
        } else if (surveyPendingCount === 0) {
          nextStatus = 'Submitted / Review';
        } else {
          nextStatus = 'In Progress';
        }
      }
      const nextStart = st.start_date || surveyStartDate;
      const nextEnd =
        st.completion_date ||
        (nextStatus === 'Completed & Approved' || nextStatus === 'Submitted / Review'
          ? surveyLatestDate || surveyStartDate
          : '');
      const nextRespName = st.responsible_name || primarySurveyorName;
      const nextRespMobile = st.responsible_mobile || primarySurveyorMobile;
      const nextDoc = st.doc_attached || siteBuildingsComputed.length > 0;
      if (
        nextStatus !== st.status ||
        nextStart !== st.start_date ||
        nextEnd !== st.completion_date ||
        nextRespName !== st.responsible_name ||
        nextRespMobile !== st.responsible_mobile ||
        nextDoc !== st.doc_attached
      ) {
        autoMergedStage1 = true;
      }
      return {
        ...st,
        status: nextStatus,
        start_date: nextStart,
        completion_date: nextEnd,
        responsible_name: nextRespName,
        responsible_mobile: nextRespMobile,
        doc_attached: nextDoc,
      };
    });

    const maintenanceLogs = parseMaintenanceLogs(pr?.maintenance_logs_json);
    const completedStagesCount = stages.filter((st) => st.status === 'Completed & Approved').length;

    // DC capacity is ALWAYS live from survey reports (panels x selected watt / 1000).
    // AC capacity defaults to auto ROUND(DC / dc_ac_ratio), and may be overridden per inverter with Master Password.
    const isManualAcOverride = pr?.capacity_manual_override === 1 && pr.verified_ac_kw != null;
    const capacitySource: 'auto_survey' | 'manual_override' = isManualAcOverride ? 'manual_override' : 'auto_survey';
    const effectiveDcKwp = siteDc;
    const effectiveAcKw =
      isManualAcOverride && pr?.verified_ac_kw != null ? Math.round(Number(pr.verified_ac_kw)) : siteAc;
    const acOverrideNote = isManualAcOverride ? String(pr?.ac_override_note || '').trim() : '';

    const opexFeasibleCount = siteBuildingsComputed.filter(
      (b) => b.feasibilityCategory === 'opex' || b.feasibilityCategory === 'opex_clustered'
    ).length;
    const capexOnlyCount = siteBuildingsComputed.filter(
      (b) => b.feasibilityCategory === 'capex'
    ).length;
    const notFeasibleCount = siteBuildingsComputed.filter(
      (b) => b.feasibilityCategory === 'not_suitable' || b.dcKwp <= 0
    ).length;
    const feasibleCount = siteBuildingsComputed.length - notFeasibleCount;
    const conditionalCount = siteBuildingsComputed.filter(
      (b) => b.isTinShed && b.feasibilityCategory !== 'not_suitable'
    ).length;

    const reasonBuckets = new Map<string, number>();
    const addReason = (reason: string) => reasonBuckets.set(reason, (reasonBuckets.get(reason) || 0) + 1);
    for (const b of siteBuildingsComputed) {
      if (b.feasibilityCategory === 'not_suitable') {
        const weak = b.building.roof_condition === 'Weak/Leakage';
        const rem = (b.building.remarks || '').trim();
        addReason(
          weak
            ? 'Structural reinforcement / CAPEX suggested'
            : rem && rem.length <= 42
              ? rem
              : 'CAPEX Suggested (Technical review)'
        );
      } else if (b.dcKwp <= 0) {
        addReason('No roof dimension / zero capacity');
      } else if (b.feasibilityCategory === 'capex') {
        addReason(`Below ${threshold} kWp (CAPEX only)`);
      }
      if (b.isTinShed && b.feasibilityCategory !== 'not_suitable') {
        addReason('Tin-shed (structural cert. req.)');
      }
    }
    const notFeasibleReasonsSummary =
      reasonBuckets.size > 0
        ? Array.from(reasonBuckets.entries())
            .map(([r, cnt]) => `${cnt}x ${r}`)
            .join('; ')
        : siteBuildingsComputed.length === 0
          ? 'Pending building survey'
          : 'All feasible';

    siteComputeds.push({
      site,
      division,
      contacts: mergedSiteContacts,
      buildings: siteBuildingsComputed,
      progress: pr,
      stages,
      maintenanceLogs,
      completedStagesCount,
      roofTypeSummary,
      hasTinShed,
      totalUsableAreaSqft: siteArea,
      totalPanels: sitePanels,
      dcKwp: siteDc,
      acKw: siteAc,
      year1GenKwh: siteYear1Gen,
      year1Co2Tonnes: siteYear1Co2,
      emsSizing,
      panelConfig: sitePanelConfig,
      hasCustomPanel: hasSiteCustomPanel,
      effectiveAssumptions: siteEffectiveAssumptions,
      panelLabel: sitePanelLabel,
      feasibleCount,
      opexFeasibleCount,
      capexOnlyCount,
      notFeasibleCount,
      conditionalCount,
      notFeasibleReasonsSummary,
      siteFeasibilityCategory,
      siteFeasibilityLabel,
      mergedGps,
      effectiveDcKwp,
      effectiveAcKw,
      capacitySource,
      acOverrideNote,
      surveyStartDate,
      surveyLatestDate,
      primarySurveyorName,
      primarySurveyorMobile,
      surveyPendingCount,
      autoMergedStage1,
    });
  }

  // Division aggregation
  const divMap = new Map<string, SolarDivisionSummary>();
  for (const s of siteComputeds) {
    const existing = divMap.get(s.division) || {
      division: s.division,
      sitesCount: 0,
      buildingsCount: 0,
      totalUsableAreaSqft: 0,
      totalPanels: 0,
      dcKwp: 0,
      acKw: 0,
      sharePct: 0,
    };
    existing.sitesCount += 1;
    existing.buildingsCount += s.buildings.length;
    existing.totalUsableAreaSqft = round2(existing.totalUsableAreaSqft + s.totalUsableAreaSqft);
    existing.totalPanels += s.totalPanels;
    existing.dcKwp = round2(existing.dcKwp + s.dcKwp);
    existing.acKw += s.acKw;
    divMap.set(s.division, existing);
  }

  const totalDcKwp = round2(siteComputeds.reduce((s, x) => s + x.dcKwp, 0));
  const totalAcKw = siteComputeds.reduce((s, x) => s + x.acKw, 0);
  const totalUsableAreaSqft = round2(siteComputeds.reduce((s, x) => s + x.totalUsableAreaSqft, 0));
  const totalPanels = computedBuildings.reduce((s, x) => s + x.totalPanels, 0);
  const emsTotalUnits = siteComputeds.reduce((s, x) => s + x.emsSizing.units, 0);
  const emsTotalKw = siteComputeds.reduce((s, x) => s + x.emsSizing.totalKw, 0);
  const emsTotalKwh = siteComputeds.reduce((s, x) => s + x.emsSizing.totalKwh, 0);

  const divisions = Array.from(divMap.values()).map((d) => ({
    ...d,
    sharePct: totalDcKwp > 0 ? round2((d.dcKwp / totalDcKwp) * 100) : 0,
  }));

  // 25-year generation projection (0.50%/yr degradation, ladder +0.50 BDT every 3 years)
  const year1GenKwh = Math.round(totalDcKwp * assumptions.specific_yield);
  const deg = assumptions.degradation_pct / 100;
  const projection25Yr: SolarYearProjectionRow[] = [];
  let year25GenKwh = 0;
  let cumBdt = 0;
  for (let yr = 1; yr <= 25; yr++) {
    const gen = Math.round(year1GenKwh * Math.pow(1 - deg, yr - 1));
    const co2 = round2((gen * assumptions.emission_factor) / 1000);
    const step = Math.floor((yr - 1) / 3);
    const tariff = round2(assumptions.tariff_year1_bdt + step * 0.5);
    const charge = Math.round(gen * tariff);
    cumBdt += charge;
    year25GenKwh += gen;
    projection25Yr.push({
      year: yr,
      generationKwh: gen,
      co2Tonnes: co2,
      tariffBdt: tariff,
      energyChargeBdt: charge,
      cumulativeCroreBdt: round2(cumBdt / 10_000_000),
    });
  }

  const year1Co2Tonnes = round2((year1GenKwh * assumptions.emission_factor) / 1000);
  const year25Co2Tonnes = round2((year25GenKwh * assumptions.emission_factor) / 1000);

  return {
    assumptions,
    totalSites: siteComputeds.length,
    totalBuildings: computedBuildings.length,
    measuredBuildings: computedBuildings.filter((b) => b.building.data_status === 'Measured').length,
    approxBuildings: computedBuildings.filter((b) => b.building.data_status === 'Approx').length,
    notSuitableBuildings: computedBuildings.filter((b) => b.building.data_status === 'Not suitable').length,
    areaFallbackBuildingsCount: computedBuildings.filter((b) => b.capacityBasis === 'area_fallback').length,
    tinShedBuildings: computedBuildings.filter((b) => b.isTinShed).length,
    totalUsableAreaSqft,
    totalDcKwp,
    totalAcKw,
    totalPanels,
    emsTotalUnits,
    emsTotalKw,
    emsTotalKwh,
    year1GenKwh,
    year25GenKwh,
    dailyAvgKwh: Math.round(year1GenKwh / 365),
    year1Co2Tonnes,
    year25Co2Tonnes,
    opexSitesCount: siteComputeds.filter((s) => s.siteFeasibilityCategory === 'opex').length,
    clusteredSitesCount: siteComputeds.filter((s) => s.siteFeasibilityCategory === 'opex_clustered').length,
    capexSitesCount: siteComputeds.filter((s) => s.siteFeasibilityCategory === 'capex').length,
    opexBuildingsCount: computedBuildings.filter((b) => b.feasibilityCategory === 'opex').length,
    clusteredBuildingsCount: computedBuildings.filter((b) => b.feasibilityCategory === 'opex_clustered').length,
    capexBuildingsCount: computedBuildings.filter((b) => b.feasibilityCategory === 'capex').length,
    sites: siteComputeds,
    buildings: computedBuildings,
    divisions,
    projection25Yr,
    mccbActionCount: computedBuildings.filter(
      (b) => b.electricalCheck.mccbStatus === 'Update' || b.electricalCheck.mccbStatus === 'New' || b.electricalCheck.mccbStatus === 'Verify'
    ).length,
    cableActionCount: computedBuildings.filter(
      (b) => b.electricalCheck.cableStatus === 'Update' || b.electricalCheck.cableStatus === 'New' || b.electricalCheck.cableStatus === 'Verify'
    ).length,
  };
}

export function defaultSiteCommonProfile(site?: ProjectSite | null): SiteCommonProfile {
  return {
    default_survey_date: '',
    contacts: site ? parseContacts(site.contacts_json, site.contact_person, site.contact_number) : [],
    utility: '',
    tariff_category: '',
    avg_monthly_kwh: '',
    merged_sanctioned_load_kw: '',
    pf: '',
    phase: '3-phase',
    earthing: '',
    substations: [],
    generators: [],
    net_metering_notes: '',
  };
}

export function parseSiteCommonProfile(
  raw?: string | null,
  site?: ProjectSite | null
): SiteCommonProfile {
  const base = defaultSiteCommonProfile(site);
  if (!raw || typeof raw !== 'string') return base;
  const parsed = safeJsonParse<Partial<SiteCommonProfile>>(raw, {});
  const contacts = Array.isArray(parsed.contacts) && parsed.contacts.length > 0
    ? parsed.contacts.filter((c) => c && (String(c.name || '').trim() || String(c.mobile || '').trim()))
    : base.contacts;
  const substations: SiteSubstationEntry[] = Array.isArray(parsed.substations)
    ? parsed.substations
        .filter((s) => s && (String(s.label || '').trim() || String(s.kva || '').trim()))
        .map((s, idx) => ({
          id: String(s.id || `sub_${idx + 1}`),
          label: String(s.label || `Substation ${idx + 1}`).trim(),
          kva: String(s.kva || '').trim(),
          voltage_ratio: String(s.voltage_ratio || '11/0.4 kV').trim(),
          location_note: String(s.location_note || '').trim(),
        }))
    : [];
  const generators: SiteGeneratorEntry[] = Array.isArray(parsed.generators)
    ? parsed.generators
        .filter((g) => g && (String(g.label || '').trim() || String(g.kva || '').trim()))
        .map((g, idx) => ({
          id: String(g.id || `gen_${idx + 1}`),
          label: String(g.label || `Generator ${idx + 1}`).trim(),
          kva: String(g.kva || '').trim(),
          ats_available: g.ats_available === 'Yes' || g.ats_available === 'No' ? g.ats_available : '',
          location_note: String(g.location_note || '').trim(),
        }))
    : [];
  return {
    default_survey_date: String(parsed.default_survey_date || '').trim(),
    contacts,
    utility: String(parsed.utility || '').trim(),
    tariff_category: String(parsed.tariff_category || '').trim(),
    avg_monthly_kwh: String(parsed.avg_monthly_kwh || '').trim(),
    merged_sanctioned_load_kw: String(parsed.merged_sanctioned_load_kw || '').trim(),
    pf: String(parsed.pf || '').trim(),
    phase: parsed.phase === '1-phase' || parsed.phase === '3-phase' ? parsed.phase : base.phase,
    earthing: parsed.earthing === 'Yes' || parsed.earthing === 'No' ? parsed.earthing : '',
    substations,
    generators,
    net_metering_notes: String(parsed.net_metering_notes || '').trim(),
  };
}

export function getSiteSubstationTotalKva(profile: SiteCommonProfile): number {
  return round2(
    (profile.substations || []).reduce((sum, s) => {
      const n = Number(String(s.kva || '').replace(/[^0-9.]/g, ''));
      return Number.isFinite(n) && n > 0 ? sum + n : sum;
    }, 0)
  );
}

export function parseGeneratorIds(raw?: string | null): string[] {
  if (!raw) return [];
  const arr = safeJsonParse<unknown[]>(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr.map((x) => String(x || '').trim()).filter(Boolean);
}

export function computeFreeSpaceSignature(
  blocks: Array<{ ns_ft?: number | null; ew_ft?: number | null; area_sqft?: number | null }>,
  fallbackAreaSqft?: number
): { key: string; label: string } {
  const validDims = (blocks || [])
    .filter((b) => Number(b.ns_ft || 0) > 0 && Number(b.ew_ft || 0) > 0)
    .map((b) => {
      const a = Math.round(Number(b.ns_ft) * 10) / 10;
      const c = Math.round(Number(b.ew_ft) * 10) / 10;
      const [hi, lo] = a >= c ? [a, c] : [c, a];
      return { hi, lo, str: `${hi}x${lo}`, label: `${hi}×${lo} ft` };
    })
    .sort((x, y) => (y.hi * y.lo) - (x.hi * x.lo) || x.str.localeCompare(y.str));

  if (validDims.length > 0) {
    return {
      key: `dims:${validDims.map((d) => d.str).join('+')}`,
      label: validDims.map((d) => d.label).join(' + '),
    };
  }
  const totalArea = Number(fallbackAreaSqft || 0) || calcSumArea((blocks || []) as RoofBlockRow[]);
  if (totalArea > 0) {
    const rounded = Math.round(totalArea);
    return { key: `area:${rounded}`, label: `${formatBDNumber(rounded, 0)} sq ft` };
  }
  return { key: '', label: '' };
}

export function findFreeSpaceMatch(
  candidateBlocks: RoofBlockRow[],
  candidateAreaSqft: number,
  existingBuildings: SolarBuilding[],
  excludeBuildingId?: number | null
): { building: SolarBuilding; label: string; exactDims: boolean } | null {
  const sig = computeFreeSpaceSignature(candidateBlocks, candidateAreaSqft);
  if (!sig.key) return null;
  for (const b of existingBuildings) {
    if (excludeBuildingId && b.id === excludeBuildingId) continue;
    const bBlocks = parseRoofBlocks(b.roof_blocks_json);
    const bSig = computeFreeSpaceSignature(bBlocks, b.total_usable_area_sqft);
    if (bSig.key && bSig.key === sig.key) {
      return { building: b, label: sig.label, exactDims: sig.key.startsWith('dims:') };
    }
  }
  return null;
}
