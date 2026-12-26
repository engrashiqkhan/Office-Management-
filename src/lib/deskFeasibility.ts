export type DeskModelCode = 'CAPEX' | 'OPEX' | 'OPEX (Priority)';

export type DeskGateStage =
  | 'MoU Signed'
  | 'Initial Study'
  | 'Feasibility Submitted'
  | 'PPA / Work Order Signed'
  | 'Physical Survey'
  | 'Execution & COD'
  | 'Execution & Handover'
  | 'Desk Study'
  | 'PPA Signed'
  | 'Execution';

export const DESK_GATE_STAGES: DeskGateStage[] = [
  'MoU Signed',
  'Initial Study',
  'Feasibility Submitted',
  'PPA / Work Order Signed',
  'Physical Survey',
  'Execution & COD',
];

export interface DeskAssumptions {
  usable_pct: number; // Default 70 (30% obstacle deduction)
  sqft_per_kw_dc: number; // Default 70 (Usable / 70 => combined Roof/100)
  dc_ac_ratio: number; // Default 1.2 (user's 1:1.2 ratio; 1.25 = 80%)
  gen_kwh_per_kw_yr: number; // Default 1100
  panel_watt: number; // Default 650
  opex_min_kw: number; // Default 17 (17-20 special kept feasible)
  special_upper_kw: number; // Default 20
  opex_priority_kw: number; // Default 50 (>50 = OPEX Priority)
  tariff_bdt_per_kwh: number; // Default 9.5
  default_monthly_bill_bdt: number | null;
  hq_combined_billing_below_kw: number | null; // Optional threshold: sites <= N kW OPEX-feasible via HQ combined billing
  title_override: string;
  memo_note: string;
}

export const DEFAULT_DESK_ASSUMPTIONS: DeskAssumptions = {
  usable_pct: 70,
  sqft_per_kw_dc: 70,
  dc_ac_ratio: 1.2,
  gen_kwh_per_kw_yr: 1100,
  panel_watt: 650,
  opex_min_kw: 17,
  special_upper_kw: 20,
  opex_priority_kw: 50,
  tariff_bdt_per_kwh: 9.5,
  default_monthly_bill_bdt: null,
  hq_combined_billing_below_kw: null,
  title_override: '',
  memo_note: '',
};

export type DeskStageStatus =
  | 'Not Started'
  | 'In Progress'
  | 'Submitted / Review'
  | 'Completed & Approved'
  | 'Skipped';

export interface DeskStageActivityLog {
  id: string;
  date: string;
  note: string;
  author?: string;
}

export interface DeskProjectStage {
  key: string;
  label: string;
  status: DeskStageStatus;
  start_date: string;
  completion_date: string;
  stage_ref?: string;
  responsible_name: string;
  responsible_mobile: string;
  doc_attached: boolean;
  is_confidential?: boolean;
  is_optional?: boolean;
  skipped_reason?: string;
  feasibility_decision?: 'approved' | 'declined' | '';
  feasibility_decision_date?: string;
  feasibility_decision_note?: string;
  activity_logs?: DeskStageActivityLog[];
}

export type SolarTrackKey = 'OPEX' | 'CAPEX';

const DESK_VALID_STATUSES = new Set<DeskStageStatus>([
  'Not Started',
  'In Progress',
  'Submitted / Review',
  'Completed & Approved',
  'Skipped',
]);

export function getExecutionStageLabel(solarType?: string | null): string {
  const st = String(solarType || '').trim().toUpperCase();
  if (st === 'CAPEX') return 'Execution, Handover & Payment';
  if (st === 'BOTH') return 'Execution & COD / Handover';
  return 'Execution & COD';
}

export function getFinalCompletionNoun(solarType?: string | null): 'Handover' | 'COD' | 'COD / Handover' {
  const st = String(solarType || '').trim().toUpperCase();
  if (st === 'CAPEX') return 'Handover';
  if (st === 'BOTH') return 'COD / Handover';
  return 'COD';
}

export function defaultTrackStages(track: SolarTrackKey, capexIncludePresteps = false): DeskProjectStage[] {
  if (track === 'CAPEX') {
    const core: DeskProjectStage[] = [
      { key: 'survey_boq_quotation', label: 'Survey, BOQ & Quotation', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, activity_logs: [] },
      { key: 'work_order', label: 'Work Order', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_confidential: true, activity_logs: [] },
      { key: 'execution', label: 'Execution, Handover & Payment', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, activity_logs: [] },
    ];
    if (!capexIncludePresteps) return core;
    return [
      { key: 'mou_signed', label: 'MoU Signed (Optional)', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_confidential: true, is_optional: true, activity_logs: [] },
      { key: 'initial_study_feasibility', label: 'Initial Study (Optional)', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_optional: true, activity_logs: [] },
      { key: 'feasibility_report', label: 'Feasibility Report (Optional)', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_optional: true, feasibility_decision: '', feasibility_decision_date: '', feasibility_decision_note: '', activity_logs: [] },
      ...core,
    ];
  }
  return [
    { key: 'mou_signed', label: 'MoU Signed', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_confidential: true, activity_logs: [] },
    { key: 'initial_study_feasibility', label: 'Initial Study', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, activity_logs: [] },
    { key: 'feasibility_report', label: 'Feasibility Report', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, feasibility_decision: '', feasibility_decision_date: '', feasibility_decision_note: '', activity_logs: [] },
    { key: 'ppa_signed', label: 'PPA Signed', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_confidential: true, activity_logs: [] },
    { key: 'survey_boq_design', label: 'Survey, BOQ & Design', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, activity_logs: [] },
    { key: 'work_order', label: 'Work Order (Optional)', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, is_confidential: true, is_optional: true, activity_logs: [] },
    { key: 'execution', label: 'Execution & COD', status: 'Not Started', start_date: '', completion_date: '', stage_ref: '', responsible_name: '', responsible_mobile: '', doc_attached: false, activity_logs: [] },
  ];
}

export function defaultDeskProjectStages(solarType?: string | null, capexIncludePresteps = false): DeskProjectStage[] {
  const st = String(solarType || '').trim().toUpperCase();
  if (st === 'CAPEX') return defaultTrackStages('CAPEX', capexIncludePresteps);
  return defaultTrackStages('OPEX', false);
}

export const BUILTIN_SOLAR_STAGE_KEYS = new Set([
  'mou_signed',
  'initial_study_feasibility',
  'feasibility_report',
  'ppa_signed',
  'survey_boq_design',
  'survey_boq_quotation',
  'work_order',
  'execution',
]);

export function hasStageCompletionProof(
  st: DeskProjectStage,
  extra?: {
    refs?: Array<string | number | null | undefined>;
    dates?: Array<string | null | undefined>;
    docCount?: number;
    allowStageDates?: boolean;
  }
): boolean {
  if (String(st.stage_ref || '').trim()) return true;
  const allowDates = extra?.allowStageDates ?? !BUILTIN_SOLAR_STAGE_KEYS.has(st.key);
  if (allowDates && (String(st.start_date || '').trim() || String(st.completion_date || '').trim())) return true;
  if (Array.isArray(st.activity_logs) && st.activity_logs.some((l) => String(l.note || '').trim().length > 0)) return true;
  if (st.doc_attached) return true;
  if (extra?.docCount && extra.docCount > 0) return true;
  if (extra?.refs?.some((v) => v !== null && v !== undefined && String(v).trim().length > 0)) return true;
  if (extra?.dates?.some((v) => v !== null && v !== undefined && String(v).trim().length > 0)) return true;
  return false;
}

export function normalizeDeskStageActivityLogs(raw: unknown): DeskStageActivityLog[] {
  if (!Array.isArray(raw)) return [];
  const out: DeskStageActivityLog[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Partial<DeskStageActivityLog>;
    const note = String(r.note || '').trim();
    const date = String(r.date || '').trim();
    if (!note && !date) return;
    const author = String(r.author || '').trim();
    out.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `log_${idx + 1}`,
      date,
      note,
      ...(author ? { author } : {}),
    });
  });
  return out;
}

export function parseDeskProjectStages(
  raw?: string | null,
  activeStageLabel?: string | null,
  solarType?: string | null,
  capexIncludePresteps = false
): DeskProjectStage[] {
  const defaults = defaultDeskProjectStages(solarType, capexIncludePresteps);
  let parsed: unknown = null;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    if (activeStageLabel) {
      const idx = defaults.findIndex((d) => d.label.toLowerCase() === activeStageLabel.toLowerCase());
      if (idx >= 0) {
        return defaults.map((d, i) => ({
          ...d,
          status: i < idx ? 'Completed & Approved' : i === idx ? 'In Progress' : 'Not Started',
        }));
      }
    }
    return defaults;
  }
  const seen = new Set<string>();
  const cleaned: DeskProjectStage[] = [];
  parsed.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Partial<DeskProjectStage>;
    const rawKey = typeof r.key === 'string' && r.key.trim() ? r.key.trim() : `desk_stage_${idx + 1}`;
    const key = seen.has(rawKey) ? `${rawKey}_${idx + 1}` : rawKey;
    seen.add(key);
    let label = typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 80) : `Stage ${idx + 1}`;
    if (key === 'desk_study' && /^desk\s*study$/i.test(label)) {
      label = 'Initial Study';
    }
    if (key === 'initial_study_feasibility' && /^initial\s*study\s*&\s*feasibility/i.test(label)) {
      label = r.is_optional ? 'Initial Study (Optional)' : 'Initial Study';
    }
    if (key === 'execution' && /^execution$/i.test(label)) {
      label = getExecutionStageLabel(solarType);
    }
    const stCand = String(r.status || 'Not Started') as DeskStageStatus;
    const isConf = Boolean(r.is_confidential) || /\b(mou|ppa|work\s*order)\b/i.test(label);
    const rawDec = String((r as any).feasibility_decision || '').toLowerCase();
    const feasDec: 'approved' | 'declined' | '' =
      rawDec === 'approved' || rawDec === 'declined' ? rawDec : '';
    cleaned.push({
      key,
      label,
      status: DESK_VALID_STATUSES.has(stCand) ? stCand : 'Not Started',
      start_date: String(r.start_date || ''),
      completion_date: String(r.completion_date || ''),
      stage_ref: String(r.stage_ref || ''),
      responsible_name: String(r.responsible_name || ''),
      responsible_mobile: String(r.responsible_mobile || ''),
      doc_attached: Boolean(r.doc_attached),
      is_confidential: isConf,
      ...(r.is_optional ? { is_optional: true } : {}),
      skipped_reason: String(r.skipped_reason || ''),
      ...(key === 'feasibility_report' || feasDec
        ? {
            feasibility_decision: feasDec,
            feasibility_decision_date: String((r as any).feasibility_decision_date || ''),
            feasibility_decision_note: String((r as any).feasibility_decision_note || ''),
          }
        : {}),
      activity_logs: normalizeDeskStageActivityLogs(r.activity_logs),
    });
  });
  // Auto-migrate legacy saved tracks that have initial_study_feasibility without separate feasibility_report
  const initIdx = cleaned.findIndex((s) => s.key === 'initial_study_feasibility');
  const hasFeasReport = cleaned.some((s) => s.key === 'feasibility_report');
  if (initIdx >= 0 && !hasFeasReport) {
    const initStage = cleaned[initIdx];
    const ppaStage = cleaned.find((s) => s.key === 'ppa_signed');
    const ppaAlreadyDone = ppaStage?.status === 'Completed & Approved';
    cleaned.splice(initIdx + 1, 0, {
      key: 'feasibility_report',
      label: initStage.is_optional ? 'Feasibility Report (Optional)' : 'Feasibility Report',
      status: ppaAlreadyDone ? 'Completed & Approved' : 'Not Started',
      start_date: ppaAlreadyDone ? initStage.completion_date || '' : '',
      completion_date: ppaAlreadyDone ? ppaStage?.start_date || initStage.completion_date || '' : '',
      stage_ref: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
      ...(initStage.is_optional ? { is_optional: true } : {}),
      feasibility_decision: ppaAlreadyDone ? 'approved' : '',
      feasibility_decision_date: ppaAlreadyDone ? ppaStage?.start_date || initStage.completion_date || '' : '',
      feasibility_decision_note: ppaAlreadyDone ? 'Auto-approved (migrated from legacy signed PPA).' : '',
      activity_logs: [],
    });
  }
  return cleaned.length > 0 ? cleaned : defaults;
}

export type PpaSiteStatus = 'pending' | 'in_ppa' | 'hold_next_ppa' | 'dropped';

export interface PpaBatch {
  id: string;
  batch_name: string;
  ppa_ref: string;
  ppa_date: string;
  tenure_years: number | null;
  tariff_bdt: number | null;
  wo_together: boolean;
  wo_ref: string;
  wo_date: string;
  site_names: string[];
  notes: string;
  synced_at?: string;
}

export function parsePpaBatches(raw: unknown): PpaBatch[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return [];
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const out: PpaBatch[] = [];
  arr.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const b = item as Partial<PpaBatch>;
    const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `ppa_${idx + 1}`;
    const siteNames = Array.isArray(b.site_names)
      ? Array.from(new Set(b.site_names.map((s) => String(s || '').trim()).filter(Boolean)))
      : [];
    out.push({
      id,
      batch_name: typeof b.batch_name === 'string' && b.batch_name.trim() ? b.batch_name.trim() : `PPA-${String(idx + 1).padStart(2, '0')}`,
      ppa_ref: String(b.ppa_ref || '').trim(),
      ppa_date: String(b.ppa_date || '').trim(),
      tenure_years: b.tenure_years !== null && b.tenure_years !== undefined && Number.isFinite(Number(b.tenure_years)) ? Number(b.tenure_years) : 20,
      tariff_bdt: b.tariff_bdt !== null && b.tariff_bdt !== undefined && String(b.tariff_bdt).trim() !== '' && Number.isFinite(Number(b.tariff_bdt)) ? Number(b.tariff_bdt) : null,
      wo_together: Boolean(b.wo_together),
      wo_ref: String(b.wo_ref || '').trim(),
      wo_date: String(b.wo_date || '').trim(),
      site_names: siteNames,
      notes: String(b.notes || '').trim(),
      ...(b.synced_at ? { synced_at: String(b.synced_at) } : {}),
    });
  });
  return out;
}

export interface TrackGateState {
  stage: string;
  mou_date: string;
  mou_ref: string;
  ppa_date: string;
  ppa_ref: string;
  ppa_tenure_years: number | null;
  ppa_tariff_bdt: number | null;
  wo_together_with_ppa: number;
  work_order_ref: string;
  work_order_date: string;
  capex_include_presteps: number;
  quotation_ref: string;
  quotation_date: string;
  quotation_amount_bdt: number | null;
  cod_or_handover_date: string;
  payment_status: string;
  payment_received_date: string;
  payment_received_bdt: number | null;
  sample_mou_note: string;
  internal_notes: string;
  initial_study_closed: number;
  initial_closed_at: string;
  ppaVerified?: boolean;
  woVerified?: boolean;
  executionAllowed?: boolean;
  ppa_batches?: PpaBatch[];
  stages: DeskProjectStage[];
}

export interface DeskGateRecord {
  stage: string;
  mou_date: string;
  mou_ref: string;
  ppa_date: string;
  ppa_ref: string;
  internal_notes: string;
  is_confidential: number;
  sample_mou_note?: string;
  contract_type?: string;
  work_order_ref?: string;
  cod_or_handover_date?: string;
  initial_study_closed?: number;
  initial_closed_at?: string;
  calibration_snapshot_json?: string;
  ppa_tenure_years?: number | null;
  ppa_tariff_bdt?: number | null;
  wo_together_with_ppa?: number;
  capex_include_presteps?: number;
  quotation_ref?: string;
  quotation_date?: string;
  quotation_amount_bdt?: number | null;
  payment_status?: string;
  payment_received_date?: string;
  payment_received_bdt?: number | null;
  ppa_batches?: PpaBatch[];
  tracks?: Partial<Record<SolarTrackKey, TrackGateState>>;
  stages: DeskProjectStage[];
}

export interface DeskFeasibilityRowRaw {
  id: number;
  project_id: number;
  division: string;
  district: string;
  site_name: string;
  building_name: string;
  roof_area_sqft: number;
  existing_solar: string;
  existing_solar_condition: string;
  avg_monthly_bill_bdt: number | null;
  remarks: string;
  source_order: number;
  promoted_site_id: number | null;
  promoted_building_id: number | null;
  is_excluded?: number;
  excluded_reason?: string;
  visit_mode?: string;
  track?: string;
  ppa_selected?: number;
  ppa_status?: string;
  ppa_batch_id?: string;
  physical_visit_done?: number;
  baseline_dc_kw?: number | null;
  baseline_usable_pct?: number | null;
  linked_visit_form_id?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface DeskFeasibilityRowComputed extends DeskFeasibilityRowRaw {
  sl: number;
  usableAreaSqft: number;
  dcKw: number;
  acKw: number;
  approxPanels: number;
  annualGenMwh: number;
  monthlyGenKwh: number;
  monthlyGenMwh: number;
  monthlyBillValueBdt: number;
  billCoveragePct: number | null;
  model: DeskModelCode;
  opexFeasible: boolean;
  isSpecial17to20: boolean;
  rankByDc: number;
  feasibleRank: number | null;
  existingSolarBool: boolean;
}

export interface DeskModelSummaryRow {
  model: string;
  rule: string;
  buildings: number;
  pctBuildings: number;
  dcKw: number;
  acKw: number;
  annualGenMwh: number;
}

export interface DeskDivisionSummaryRow {
  division: string;
  buildings: number;
  roofAreaSqft: number;
  usableAreaSqft: number;
  dcKw: number;
  acKw: number;
  capexCount: number;
  opexCount: number; // includes special 17-20 kW
  priorityCount: number;
  opexFeasibleCount: number;
  specialCount: number;
  feasibleDcKw: number;
  feasibleAcKw: number;
  feasibleAnnualGenMwh: number;
  feasibleMonthlyGenMwh: number;
  feasibleMonthlyBillBdt: number;
  existingSolarCount: number;
  shareTotalDcPct: number;
}

export interface DeskDistrictSummaryRow {
  division: string;
  district: string;
  buildings: number;
  roofAreaSqft: number;
  dcKw: number;
  acKw: number;
  avgDcPerBldg: number;
  capexCount: number;
  opexCount: number;
  priorityCount: number;
  opexFeasibleCount: number;
  specialCount: number;
  feasibleDcKw: number;
  feasibleMonthlyGenMwh: number;
  feasibleMonthlyBillBdt: number;
  feasibleAnnualGenMwh: number;
  existingSolarCount: number;
  dcRank: number;
  scenario: string;
}

export interface DeskFeasibilitySummary {
  assumptions: DeskAssumptions;
  totalBuildings: number;
  totalRoofAreaSqft: number;
  totalUsableAreaSqft: number;
  totalDcKw: number;
  totalAcKw: number;
  totalDcMw: number;
  totalAcMw: number;
  totalPanels: number;
  totalAnnualGenMwh: number;
  opexFeasibleCount: number;
  opexFeasibleDcKw: number;
  opexFeasibleDcMw: number;
  opexFeasibleAcKw: number;
  opexFeasibleAcMw: number;
  feasibleAnnualGenMwh: number;
  feasibleAnnualGenGwh: number;
  feasibleMonthlyGenMwh: number;
  feasibleMonthlyBillBdt: number;
  specialCount: number;
  capexCount: number;
  opexStandardCount: number;
  priorityCount: number;
  existingSolarCount: number;
  modelBreakdown: DeskModelSummaryRow[];
  rows: DeskFeasibilityRowComputed[];
  feasibleRows: DeskFeasibilityRowComputed[];
  capexRows: DeskFeasibilityRowComputed[];
  top15: DeskFeasibilityRowComputed[];
  divisionSummary: DeskDivisionSummaryRow[];
  districtSummary: DeskDistrictSummaryRow[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function normalizeDeskAssumptions(input?: Partial<DeskAssumptions> | null): DeskAssumptions {
  const num = (v: unknown, def: number, min: number, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return def;
    return Math.min(max, Math.max(min, n));
  };
  const opexMin = num(input?.opex_min_kw, DEFAULT_DESK_ASSUMPTIONS.opex_min_kw, 0.1, 10000);
  const specialUpper = Math.max(opexMin, num(input?.special_upper_kw, DEFAULT_DESK_ASSUMPTIONS.special_upper_kw, 0.1, 10000));
  const priority = Math.max(specialUpper, num(input?.opex_priority_kw, DEFAULT_DESK_ASSUMPTIONS.opex_priority_kw, 0.1, 50000));
  const rawDefaultBill = input?.default_monthly_bill_bdt;
  const defaultBill =
    rawDefaultBill !== null && rawDefaultBill !== undefined && String(rawDefaultBill).trim() !== '' && Number(rawDefaultBill) > 0
      ? Number(rawDefaultBill)
      : null;
  const rawHqThresh = input?.hq_combined_billing_below_kw;
  const hqThresh =
    rawHqThresh !== null && rawHqThresh !== undefined && String(rawHqThresh).trim() !== '' && Number.isFinite(Number(rawHqThresh)) && Number(rawHqThresh) > 0
      ? Math.min(50000, Math.max(0.1, Math.round(Number(rawHqThresh) * 100) / 100))
      : null;

  return {
    usable_pct: num(input?.usable_pct, DEFAULT_DESK_ASSUMPTIONS.usable_pct, 1, 100),
    sqft_per_kw_dc: num(input?.sqft_per_kw_dc, DEFAULT_DESK_ASSUMPTIONS.sqft_per_kw_dc, 10, 500),
    dc_ac_ratio: num(input?.dc_ac_ratio, DEFAULT_DESK_ASSUMPTIONS.dc_ac_ratio, 0.8, 2.5),
    gen_kwh_per_kw_yr: num(input?.gen_kwh_per_kw_yr, DEFAULT_DESK_ASSUMPTIONS.gen_kwh_per_kw_yr, 100, 3000),
    panel_watt: num(input?.panel_watt, DEFAULT_DESK_ASSUMPTIONS.panel_watt, 100, 1500),
    opex_min_kw: opexMin,
    special_upper_kw: specialUpper,
    opex_priority_kw: priority,
    tariff_bdt_per_kwh: num(input?.tariff_bdt_per_kwh, DEFAULT_DESK_ASSUMPTIONS.tariff_bdt_per_kwh, 0.1, 100),
    default_monthly_bill_bdt: defaultBill,
    hq_combined_billing_below_kw: hqThresh,
    title_override: String(input?.title_override || '').trim(),
    memo_note: String(input?.memo_note || '').trim(),
  };
}

export function computeDeskFeasibility(
  rawRows: DeskFeasibilityRowRaw[],
  assumpInput?: Partial<DeskAssumptions> | null
): DeskFeasibilitySummary {
  const a = normalizeDeskAssumptions(assumpInput);
  const usableFactor = a.usable_pct / 100;

  const computed: DeskFeasibilityRowComputed[] = rawRows.map((row, idx) => {
    const roof = Math.max(0, Number(row.roof_area_sqft) || 0);
    const usable = roof * usableFactor;
    const dcKw = usable / a.sqft_per_kw_dc;
    const acKw = dcKw / a.dc_ac_ratio;
    const approxPanels = dcKw > 0 ? Math.round((dcKw * 1000) / a.panel_watt) : 0;
    const annualGenMwh = (dcKw * a.gen_kwh_per_kw_yr) / 1000;
    const monthlyGenKwh = (annualGenMwh * 1000) / 12;
    const monthlyGenMwh = annualGenMwh / 12;
    const monthlyBillValueBdt = monthlyGenKwh * a.tariff_bdt_per_kwh;
    const billRef =
      row.avg_monthly_bill_bdt && Number(row.avg_monthly_bill_bdt) > 0
        ? Number(row.avg_monthly_bill_bdt)
        : a.default_monthly_bill_bdt;
    const billCoveragePct = billRef && billRef > 0 ? (monthlyBillValueBdt / billRef) * 100 : null;

    let model: DeskModelCode = 'CAPEX';
    let opexFeasible = false;
    let isSpecial17to20 = false;

    if (dcKw > a.opex_priority_kw) {
      model = 'OPEX (Priority)';
      opexFeasible = true;
    } else if (dcKw >= a.opex_min_kw) {
      model = 'OPEX';
      opexFeasible = true;
      isSpecial17to20 = dcKw < a.special_upper_kw;
    }

    const exStr = String(row.existing_solar || '').trim().toLowerCase();
    const existingSolarBool = exStr === 'yes' || exStr === 'y' || exStr === 'true' || exStr === '1';

    return {
      ...row,
      sl: idx + 1,
      roof_area_sqft: r2(roof),
      usableAreaSqft: r2(usable),
      dcKw: r2(dcKw),
      acKw: r2(acKw),
      approxPanels,
      annualGenMwh: r2(annualGenMwh),
      monthlyGenKwh: r2(monthlyGenKwh),
      monthlyGenMwh: r2(monthlyGenMwh),
      monthlyBillValueBdt: Math.round(monthlyBillValueBdt),
      billCoveragePct: billCoveragePct !== null ? r2(billCoveragePct) : null,
      model,
      opexFeasible,
      isSpecial17to20,
      rankByDc: 0,
      feasibleRank: null,
      existingSolarBool,
    };
  });

  // Rank by DC descending (overall)
  const byDc = [...computed].sort((x, y) => y.dcKw - x.dcKw || x.sl - y.sl);
  byDc.forEach((item, i) => {
    item.rankByDc = i + 1;
  });

  // Feasible Plan (all OPEX incl. special 17-20 kW) sorted DC descending
  const feasibleRows = byDc.filter((r) => r.opexFeasible);
  feasibleRows.forEach((item, i) => {
    item.feasibleRank = i + 1;
  });

  const top15 = feasibleRows.slice(0, 15);

  // Totals
  const sum = <T>(arr: T[], fn: (x: T) => number) => arr.reduce((acc, x) => acc + fn(x), 0);
  const totalBuildings = computed.length;
  const totalRoofAreaSqft = r2(sum(computed, (r) => r.roof_area_sqft));
  const totalUsableAreaSqft = r2(sum(computed, (r) => r.usableAreaSqft));
  const totalDcKw = r2(sum(computed, (r) => r.dcKw));
  const totalAcKw = r2(sum(computed, (r) => r.acKw));
  const totalPanels = sum(computed, (r) => r.approxPanels);
  const totalAnnualGenMwh = r2(sum(computed, (r) => r.annualGenMwh));

  const capexRows = byDc.filter((r) => !r.opexFeasible);
  const opexRows = computed.filter((r) => r.model === 'OPEX');
  const priorityRows = computed.filter((r) => r.model === 'OPEX (Priority)');
  const specialRows = computed.filter((r) => r.isSpecial17to20);
  const existingSolarCount = computed.filter((r) => r.existingSolarBool).length;

  const opexFeasibleDcKw = r2(sum(feasibleRows, (r) => r.dcKw));
  const opexFeasibleAcKw = r2(sum(feasibleRows, (r) => r.acKw));
  const feasibleAnnualGenMwh = r2(sum(feasibleRows, (r) => r.annualGenMwh));
  const feasibleMonthlyGenMwh = r2(sum(feasibleRows, (r) => r.monthlyGenMwh));
  const feasibleMonthlyBillBdt = Math.round(sum(feasibleRows, (r) => r.monthlyBillValueBdt));

  const pct = (n: number) => (totalBuildings > 0 ? r2((n / totalBuildings) * 100) : 0);
  const modelBreakdown: DeskModelSummaryRow[] = [
    {
      model: 'CAPEX',
      rule: `DC below ${a.opex_min_kw} kW — CAPEX Suggested (customized scope)`,
      buildings: capexRows.length,
      pctBuildings: pct(capexRows.length),
      dcKw: r2(sum(capexRows, (r) => r.dcKw)),
      acKw: r2(sum(capexRows, (r) => r.acKw)),
      annualGenMwh: r2(sum(capexRows, (r) => r.annualGenMwh)),
    },
    {
      model: 'OPEX',
      rule: `${a.opex_min_kw} to ${a.opex_priority_kw} kW - OPEX feasible (incl. special ${a.opex_min_kw}-${a.special_upper_kw} kW)`,
      buildings: opexRows.length,
      pctBuildings: pct(opexRows.length),
      dcKw: r2(sum(opexRows, (r) => r.dcKw)),
      acKw: r2(sum(opexRows, (r) => r.acKw)),
      annualGenMwh: r2(sum(opexRows, (r) => r.annualGenMwh)),
    },
    {
      model: 'OPEX (Priority)',
      rule: `DC above ${a.opex_priority_kw} kW - OPEX, high priority`,
      buildings: priorityRows.length,
      pctBuildings: pct(priorityRows.length),
      dcKw: r2(sum(priorityRows, (r) => r.dcKw)),
      acKw: r2(sum(priorityRows, (r) => r.acKw)),
      annualGenMwh: r2(sum(priorityRows, (r) => r.annualGenMwh)),
    },
    {
      model: 'Total',
      rule: 'All buildings',
      buildings: totalBuildings,
      pctBuildings: totalBuildings > 0 ? 100 : 0,
      dcKw: totalDcKw,
      acKw: totalAcKw,
      annualGenMwh: totalAnnualGenMwh,
    },
    {
      model: 'OPEX feasible total',
      rule: `OPEX + OPEX (Priority) incl. special ${a.opex_min_kw}-${a.special_upper_kw} kW`,
      buildings: feasibleRows.length,
      pctBuildings: pct(feasibleRows.length),
      dcKw: opexFeasibleDcKw,
      acKw: opexFeasibleAcKw,
      annualGenMwh: feasibleAnnualGenMwh,
    },
  ];

  // Division Summary (preserve order of first appearance, or alphabetical fallback)
  const divMap = new Map<string, DeskFeasibilityRowComputed[]>();
  for (const r of computed) {
    const key = r.division.trim() || 'Unspecified';
    const arr = divMap.get(key);
    if (arr) arr.push(r);
    else divMap.set(key, [r]);
  }
  const divisionSummary: DeskDivisionSummaryRow[] = Array.from(divMap.entries()).map(([division, list]) => {
    const feas = list.filter((x) => x.opexFeasible);
    const dc = r2(sum(list, (x) => x.dcKw));
    return {
      division,
      buildings: list.length,
      roofAreaSqft: r2(sum(list, (x) => x.roof_area_sqft)),
      usableAreaSqft: r2(sum(list, (x) => x.usableAreaSqft)),
      dcKw: dc,
      acKw: r2(sum(list, (x) => x.acKw)),
      capexCount: list.filter((x) => x.model === 'CAPEX').length,
      opexCount: list.filter((x) => x.model === 'OPEX').length,
      priorityCount: list.filter((x) => x.model === 'OPEX (Priority)').length,
      opexFeasibleCount: feas.length,
      specialCount: list.filter((x) => x.isSpecial17to20).length,
      feasibleDcKw: r2(sum(feas, (x) => x.dcKw)),
      feasibleAcKw: r2(sum(feas, (x) => x.acKw)),
      feasibleAnnualGenMwh: r2(sum(feas, (x) => x.annualGenMwh)),
      feasibleMonthlyGenMwh: r2(sum(feas, (x) => x.monthlyGenMwh)),
      feasibleMonthlyBillBdt: Math.round(sum(feas, (x) => x.monthlyBillValueBdt)),
      existingSolarCount: list.filter((x) => x.existingSolarBool).length,
      shareTotalDcPct: totalDcKw > 0 ? r2((dc / totalDcKw) * 100) : 0,
    };
  });

  // District Summary
  const distMap = new Map<string, { division: string; district: string; list: DeskFeasibilityRowComputed[] }>();
  for (const r of computed) {
    const div = r.division.trim() || 'Unspecified';
    const dist = r.district.trim() || 'Unspecified';
    const key = `${div.toLowerCase()}||${dist.toLowerCase()}`;
    const existing = distMap.get(key);
    if (existing) existing.list.push(r);
    else distMap.set(key, { division: div, district: dist, list: [r] });
  }
  const districtSummary: DeskDistrictSummaryRow[] = Array.from(distMap.values()).map(({ division, district, list }) => {
    const feas = list.filter((x) => x.opexFeasible);
    const capex = list.filter((x) => x.model === 'CAPEX').length;
    const opexStd = list.filter((x) => x.model === 'OPEX').length;
    const prio = list.filter((x) => x.model === 'OPEX (Priority)').length;
    const dc = r2(sum(list, (x) => x.dcKw));
    const scenario =
      feas.length === 0
        ? 'CAPEX only'
        : capex === 0
        ? 'All OPEX'
        : `Mixed: ${feas.length} OPEX + ${capex} CAPEX`;
    return {
      division,
      district,
      buildings: list.length,
      roofAreaSqft: r2(sum(list, (x) => x.roof_area_sqft)),
      dcKw: dc,
      acKw: r2(sum(list, (x) => x.acKw)),
      avgDcPerBldg: list.length > 0 ? r2(dc / list.length) : 0,
      capexCount: capex,
      opexCount: opexStd,
      priorityCount: prio,
      opexFeasibleCount: feas.length,
      specialCount: list.filter((x) => x.isSpecial17to20).length,
      feasibleDcKw: r2(sum(feas, (x) => x.dcKw)),
      feasibleMonthlyGenMwh: r2(sum(feas, (x) => x.monthlyGenMwh)),
      feasibleMonthlyBillBdt: Math.round(sum(feas, (x) => x.monthlyBillValueBdt)),
      feasibleAnnualGenMwh: r2(sum(feas, (x) => x.annualGenMwh)),
      existingSolarCount: list.filter((x) => x.existingSolarBool).length,
      dcRank: 0,
      scenario,
    };
  });

  const distSorted = [...districtSummary].sort((x, y) => y.dcKw - x.dcKw);
  distSorted.forEach((d, i) => {
    d.dcRank = i + 1;
  });

  return {
    assumptions: a,
    totalBuildings,
    totalRoofAreaSqft,
    totalUsableAreaSqft,
    totalDcKw,
    totalAcKw,
    totalDcMw: r2(totalDcKw / 1000),
    totalAcMw: r2(totalAcKw / 1000),
    totalPanels,
    totalAnnualGenMwh,
    opexFeasibleCount: feasibleRows.length,
    opexFeasibleDcKw,
    opexFeasibleDcMw: r2(opexFeasibleDcKw / 1000),
    opexFeasibleAcKw,
    opexFeasibleAcMw: r2(opexFeasibleAcKw / 1000),
    feasibleAnnualGenMwh,
    feasibleAnnualGenGwh: r2(feasibleAnnualGenMwh / 1000),
    feasibleMonthlyGenMwh,
    feasibleMonthlyBillBdt,
    specialCount: specialRows.length,
    capexCount: capexRows.length,
    opexStandardCount: opexRows.length,
    priorityCount: priorityRows.length,
    existingSolarCount,
    modelBreakdown,
    rows: computed,
    feasibleRows,
    capexRows,
    top15,
    divisionSummary,
    districtSummary,
  };
}

export function fmtNum(n: number | null | undefined, dec = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}
