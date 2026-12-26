export type Language = 'en' | 'bn';
export type Priority = 'High' | 'Medium' | 'Low';
export type LifecycleStage = 'upcoming' | 'in_progress' | 'completed' | 'closed';
export type ProjectStatus = 'active' | 'on_hold' | 'completed';
export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export type TaskScope = 'combined' | 'site';
export type CaseStatus = 'ongoing' | 'stayed' | 'disposed';
export type RepresentedSide = 'badi' | 'bibadi' | 'both';
export type CompanyType = 'limited' | 'proprietorship';
export type PaperTarget = 'A4' | 'Legal' | 'Original';
export type OptimizationMode =
  | 'print_safe_crisp'
  | 'balanced_compact'
  | 'high_compression'
  | 'none_fallback';

export interface AppSettings {
  workspaceDir: string;
  excludeSaturday: boolean;
  confirmPdfOptimization: boolean;
  defaultPaperTarget: PaperTarget;
  defaultOptimizationMode: Exclude<OptimizationMode, 'none_fallback'>;
  languageDefault: Language;
  defaultPriority: Priority;
  autoTransferOnHandover: boolean;
  showContactsInReport: boolean;
  showHearingSuggestions: boolean;
  autoCleanSpelling: boolean;
  nbrPersonalTaxMonthDay?: string;
  lastSnapshotAt: string | null;
  lastSnapshotPath: string | null;
  lastSnapshotStatus: string | null;
}

export interface AuthStatus {
  configured: boolean;
  envManaged: boolean;
}

export interface Holiday {
  id: number;
  holiday_date: string;
  title: string;
  title_bn: string;
  type: 'govt' | 'custom';
  created_at: string;
}

export interface BankAccountEntry {
  bank_name: string;
  account_no: string;
  branch: string;
  account_type?: string;
  is_primary?: boolean;
}

export interface Company {
  id: number;
  company_code: string;
  name: string;
  name_bn?: string;
  company_type: CompanyType;
  proprietor_name?: string;
  registration_no: string;
  incorporation_date: string;
  etin: string;
  bin: string;
  bank_name: string;
  bank_account_no: string;
  bank_branch: string;
  bank_accounts_json?: string;
  contact_person: string;
  contact_number: string;
  email: string;
  address: string;
  last_agm_date: string;
  next_agm_due_date: string;
  audit_year_end: string;
  audit_report_due_date: string;
  corp_tax_due_date: string;
  aoa_tenure_years: number;
  form_xii_last_updated: string;
  form_xii_due_date: string;
  schedule_x_last_agm_date: string;
  vat_last_return_month: string;
  trade_license_no: string;
  trade_license_expiry: string;
  personal_tax_due_date: string;
  company_short_code?: string;
  schedule_x_due_date?: string;
  rjsc_audit_filing_due_date?: string;
  agm_outer_ceiling_date?: string;
  psr_verified_fy?: string;
  manual_overrides_json?: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export type ComplianceSectionGroup = 'income_tax' | 'rjsc' | 'audit_finance' | 'trade_license' | 'vat_bin' | 'other';
export type ComplianceCycleType = 'annual_submission' | 'fiscal_renewal' | 'monthly_return' | 'one_time';
export type ComplianceWorkflowStep =
  | 'Not Started'
  | 'Docs Collecting'
  | 'With Consultant/Lawyer'
  | 'Submitted / Pending Ack'
  | 'Completed';

export interface ComplianceHistoryEntry {
  date: string;
  step: string;
  note: string;
  by?: string;
}

export interface ComplianceSlot {
  id: number;
  company_id: number;
  slot_key: string;
  title: string;
  is_core: number;
  status: string;
  due_date: string;
  last_updated: string;
  reference_note: string;
  section_group?: ComplianceSectionGroup;
  cycle_type?: ComplianceCycleType;
  submission_year?: string;
  period_start_date?: string;
  submitted_date?: string;
  assigned_name?: string;
  assigned_role?: string;
  assigned_mobile?: string;
  last_feedback?: string;
  feedback_date?: string;
  next_followup_date?: string;
  workflow_step?: ComplianceWorkflowStep;
  history_json?: string;
  created_at: string;
}

export type ComplianceFeeType =
  | 'trade_license'
  | 'rjsc_annual'
  | 'rjsc_filing'
  | 'audit_fee'
  | 'tax_fee'
  | 'vat_fee'
  | 'license_renewal'
  | 'legal_court_fee'
  | 'other';

export type ComplianceFeeStatus = 'paid' | 'partial' | 'unpaid';

export interface ComplianceFee {
  id: number;
  company_id: number;
  fee_type: ComplianceFeeType | string;
  title: string;
  fiscal_year: string;
  govt_fee_bdt: number;
  professional_fee_bdt: number;
  penalty_bdt: number;
  total_bdt: number;
  paid_amount_bdt: number;
  status: ComplianceFeeStatus;
  due_date: string;
  paid_date: string;
  payment_method: string;
  challan_ref: string;
  receipt_no: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export type CounselDesignation = 'Advocate' | 'Barrister';
export type SupportRole = 'Junior Advocate' | 'Assistant' | 'Mohuri';
export type CourtLevel =
  | 'thana'
  | 'magistrate'
  | 'cmm'
  | 'mm'
  | 'cjm'
  | 'jm'
  | 'metro_sessions'
  | 'sessions'
  | 'addl_sessions'
  | 'civil_judge'
  | 'senior_civil_judge'
  | 'joint_district_judge'
  | 'addl_district_judge'
  | 'district_judge'
  | 'artha_rin'
  | 'special_judge'
  | 'nari_shishu'
  | 'cyber_tribunal'
  | 'labour_court'
  | 'family_court'
  | 'high_court'
  | 'appellate_division'
  | string;

export interface LegalSectionEntry {
  act: string;
  section: string;
  titleEn?: string;
  titleBn?: string;
}

export type LegalSuggestionKind = 'case_prefix' | 'court_forum' | 'court_no' | 'law_section';

export interface LegalSuggestion {
  id: number;
  kind: LegalSuggestionKind;
  code: string;
  title_en: string;
  title_bn: string;
  act_name: string;
  court_forum: string;
  is_system: number;
  usage_count: number;
  updated_at: string;
}

export interface CompanyMatterSteps {
  petition_filed: boolean;
  petition_filed_date: string;
  hcd_order_received: boolean;
  hcd_order_date: string;
  condoned_agm_date: string;
  agm_held: boolean;
  agm_held_date: string;
  rjsc_submitted: boolean;
  rjsc_submitted_date: string;
  rjsc_notes: string;
}

export interface NiActSteps {
  cheque_no: string;
  bank_name: string;
  branch_name: string;
  cheque_amount_bdt: string;
  cheque_date: string;
  presented_date: string;
  dishonour_date: string;
  dishonour_reason: string;
  notice_sent_date: string;
  notice_mode: 'registered_ad' | 'hand_delivery' | 'newspaper' | 'courier' | '';
  notice_received_date: string;
  case_filed_date: string;
  appeal_filed: boolean;
  appeal_deposit_paid: boolean;
  notes: string;
}

export interface CourtCaseAssistant {
  role: SupportRole | string;
  name: string;
  contact: string;
}

export interface CourtCase {
  id: number;
  ref_no: string;
  case_prefix?: string;
  case_no: string;
  case_year: number;
  court_level?: CourtLevel | string;
  court_no: string;
  thana_name?: string;
  thana_case_no?: string;
  thana_case_date?: string;
  case_name: string;
  short_details?: string;
  represented_side: RepresentedSide;
  represented_party_names: string;
  docs_receipt_date?: string;
  entry_date: string;
  next_hearing_date: string;
  counsel_type?: CounselDesignation | string;
  assigned_person: string;
  assigned_contact: string;
  assistant_role?: string;
  assistant_name?: string;
  assistant_contact?: string;
  assistants_json?: string;
  legal_sections_json?: string;
  company_matter_steps_json?: string;
  ni_act_steps_json?: string;
  company_id: number | null;
  status: CaseStatus;
  lifecycle_stage: LifecycleStage;
  closed_reason: string;
  manual_overrides_json?: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CourtCaseParty {
  id: number;
  case_id: number;
  role: 'badi' | 'bibadi';
  party_name: string;
  contact_number: string;
  is_our_client: number;
  notes: string;
}

export interface CourtCaseHearing {
  id: number;
  case_id: number;
  hearing_date: string;
  task_update: string;
  next_hearing_date: string;
  is_backfilled: number;
  created_at: string;
}

export interface CourtCaseTask {
  id: number;
  case_id: number;
  category: 'certified_copy' | 'witness_notice' | 'client_presence' | 'court_documents' | 'emergent';
  task_type?: string;
  title: string;
  status: 'pending' | 'applied' | 'collected' | 'done';
  due_date: string;
  assigned_to: string;
  contact_number: string;
  linked_instant_id?: number | null;
  task_origin?: 'normal' | 'urgent_order';
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CourtCaseTransfer {
  id: number;
  case_id: number;
  transfer_date: string;
  from_court_level: string;
  from_court_no: string;
  from_case_no: string;
  to_court_level: string;
  to_court_no: string;
  to_case_no: string;
  reason: string;
  notes: string;
  created_at: string;
}

export interface CourtCaseHigherRef {
  id: number;
  case_id: number;
  ref_type: 'appeal' | 'revision' | 'hc_stay_ref' | 'transfer_petition' | 'writ';
  higher_court_name: string;
  higher_case_no: string;
  filed_date: string;
  stay_status: 'none' | 'ad_interim_stay' | 'rule_nisi' | 'vacated' | 'disposed' | 'resumed_lower_court';
  stay_expiry_date: string;
  judge_wait_dates: number;
  last_wait_date: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface TeamRoleMember {
  role: string;
  name: string;
  contact: string;
}

export type SolarType = '' | 'CAPEX' | 'OPEX' | 'BOTH';

export interface Project {
  id: number;
  project_code: string;
  short_code?: string;
  title: string;
  title_bn?: string;
  category: string;
  solar_type?: SolarType;
  client_name: string;
  client_name_bn?: string;
  client_contact: string;
  company_id: number | null;
  priority: Priority;
  due_date: string;
  has_multiple_sites: number;
  site_count: number;
  structure_finalized: number;
  backfill_locked: number;
  status: ProjectStatus;
  lifecycle_stage: LifecycleStage;
  closed_reason: string;
  manual_overrides_json?: string;
  team_roles_json: string;
  notes: string;
  solar_assumptions_json?: string;
  report_ref?: string;
  solar_dc_kwp?: number;
  solar_ac_kw?: number;
  solar_panel_count?: number;
  solar_area_sqft?: number;
  solar_building_count?: number;
  created_at: string;
  updated_at: string;
}

export interface SiteSubstationEntry {
  id: string;
  label: string;
  kva: string;
  voltage_ratio: string;
  location_note?: string;
}

export interface SiteGeneratorEntry {
  id: string;
  label: string;
  kva: string;
  ats_available: 'Yes' | 'No' | '';
  location_note?: string;
}

export interface SiteCommonProfile {
  default_survey_date: string;
  contacts: SolarContactPerson[];
  utility: string;
  tariff_category: string;
  avg_monthly_kwh: string;
  merged_sanctioned_load_kw: string;
  pf: string;
  phase: '1-phase' | '3-phase' | '';
  earthing: 'Yes' | 'No' | '';
  substations: SiteSubstationEntry[];
  generators: SiteGeneratorEntry[];
  net_metering_notes?: string;
}

export interface ProjectSite {
  id: number;
  project_id: number;
  site_code: string;
  site_name: string;
  location: string;
  division?: string;
  district?: string;
  gps_coords?: string;
  contact_person: string;
  contact_number: string;
  contacts_json?: string;
  panel_config_json?: string;
  site_common_profile_json?: string;
  survey_removed_at?: string | null;
  survey_removed_reason?: string | null;
  created_at: string;
}

export interface SolarContactPerson {
  id?: string;
  name: string;
  designation?: string;
  mobile: string;
  role?: string;
}

export interface SolarTeamMember {
  id?: string;
  name: string;
  role?: string;
  mobile: string;
}

export interface SolarPanelCatalogItem {
  id: number;
  code: string;
  brand: string;
  model: string;
  label: string;
  technology?: string;
  watt: number;
  length_mm: number;
  width_mm: number;
  thickness_mm?: number;
  length_ft: number;
  width_in: number;
  joint_gap_in: number;
  efficiency_pct?: number | null;
  is_builtin: number;
  is_default: number;
  created_at: string;
}

export interface SolarPanelConfig {
  panel_code?: string;
  panel_brand?: string;
  panel_model?: string;
  panel_watt?: number | null;
  panel_length_ft?: number | null;
  panel_width_in?: number | null;
  joint_gap_in?: number | null;
  row_gap_ft?: number | null;
  walkway_shrink_in?: number | null;
  preset_label?: string;
}

export interface SolarAssumptions {
  packing_density_sqft: number;
  dc_ac_ratio: number;
  specific_yield: number;
  degradation_pct: number;
  emission_factor: number;
  panel_code?: string;
  panel_brand?: string;
  panel_model?: string;
  panel_label?: string;
  panel_watt: number;
  panel_length_ft: number;
  panel_width_in: number;
  joint_gap_in?: number;
  row_gap_ft: number;
  walkway_shrink_in: number;
  pf: number;
  cable_safety_margin: number;
  opex_threshold_kwp: number;
  tariff_year1_bdt: number;
  prepared_for?: string;
  prepared_by?: string;
  // Optional report sections (OFF by default — shown ONLY when explicitly enabled!)
  include_battery_in_report?: boolean;
  include_capex_in_report?: boolean;
  hq_combined_billing_below_kw?: number | null;
  // Advanced IEC 60364-5-52 Inverter AC Cable Sizing Parameters
  cable_sizing_mode?: 'iec' | 'legacy_excel';
  cable_insulation?: 'XLPE' | 'PVC';
  cable_install_method?: 'C' | 'E';
  ambient_temp_c?: number;
  grouping_factor?: number;
  default_cable_length_m?: number;
  max_voltage_drop_pct?: number;
  system_voltage?: number;
  continuous_factor?: number;
}

export interface SolarPolicyRule {
  id?: number;
  policy_key: string;
  title: string;
  version: string;
  effective_date: string;
  sanctioned_load_cap_pct: number;
  single_phase_eligible: number;
  prepaid_meter_eligible: number;
  mandatory_roof_sqft: number;
  mandatory_min_years: number;
  maintenance_deduction_pct: number;
  settlement_cycle: string;
  battery_incentive_rate_bdt: number;
  battery_incentive_cod_deadline: string;
  battery_incentive_valid_until: string;
  berc_avg_retail_tariff_bdt: number;
  equipment_standard: string;
  summary_points_json: string;
  sources_json: string;
  last_checked_at: string | null;
  last_updated_at: string;
  auto_check_enabled: number;
  check_status: 'current' | 'updated' | 'error' | 'offline';
  last_amendment_note: string;
}

export type SolarRoofType = 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other';
export type SolarRoofAccess = 'Stair' | 'Ladder' | 'None' | 'Other';
export type SolarRoofSurface = 'Flat' | 'Sloped';
export type SolarRoofCondition = 'Good' | 'Average' | 'Weak/Leakage';
export type SolarWaterproofing = 'Yes' | 'No' | 'Unsure';
export type SolarDataStatus = 'Measured' | 'Approx' | 'Not suitable';
export type SolarRevisionStatus = 'Survey Draft' | 'Design Verified' | 'Final As-Built';

export interface RoofBlockRow {
  id: string;
  label: string;
  ns_ft: number | null;
  ew_ft: number | null;
  area_sqft: number;
  manual_override: boolean;
}

export interface MccbRow {
  id: string;
  label: string;
  rating_a: string;
  cable_rm: string;
  max_load_a: string;
}

export interface SolarElectricalInfo {
  utility: string;
  substation_kva: string;
  voltage_ratio: string;
  mdb_busbar_a: string;
  mdb_location: string;
  sanctioned_load_kw: string;
  avg_monthly_kwh: string;
  tariff_category: string;
  earthing: 'Yes' | 'No' | '';
  phase: '1-phase' | '3-phase' | '';
  spare_breaker_space: 'Yes' | 'No' | '';
  substation_to_building: 'Overhead' | 'Underground' | 'Both' | '';
  generator_kva: string;
  pf: string;
  ats_available: 'Yes' | 'No' | '';
  existing_mccb_text: string;
  existing_cable_text: string;
  electrical_photos: string[];
  blockage_every_ft?: number | null;
  blockage_width_ft?: number | null;
  blockage_remark?: string;
}

export interface SolarNewPowerLineInfo {
  needed: 'Yes' | 'No' | '';
  method: 'Overhead' | 'Underground' | '';
  approx_length_rm: string;
  obstacles: string[];
  route_description: string;
  photos: string[];
}

export interface SolarNetMeteringFlags {
  single_phase_eligible: boolean;
  sanctioned_load_matched: boolean;
  dues_cleared: boolean;
  sreda_approved_equipment: boolean;
  notes: string;
}

export interface SolarRevisionEntry {
  date: string;
  status: SolarRevisionStatus;
  note: string;
  total_area_sqft: number;
}

export interface SolarBuilding {
  id: number;
  project_id: number;
  site_id: number;
  building_code: string;
  building_name: string;
  survey_date: string;
  contact_person: string;
  contact_mobile: string;
  contacts_json?: string;
  gps_coords: string;
  building_height_ft: number | null;
  num_floors: number | null;
  roof_type: SolarRoofType;
  roof_access: SolarRoofAccess;
  roof_surface: SolarRoofSurface;
  roof_condition: SolarRoofCondition;
  waterproofing: SolarWaterproofing;
  obstacles_json: string;
  obstacles_other: string;
  photos_json: string;
  roof_blocks_json: string;
  total_usable_area_sqft: number;
  data_status: SolarDataStatus;
  electrical_json: string;
  mccb_rows_json: string;
  new_power_line_json: string;
  sketch_notes: string;
  surveyor_name: string;
  surveyor_mobile?: string;
  surveyor_team_json?: string;
  panel_config_json?: string;
  row_gap_note?: string;
  same_design_group?: string;
  same_design_source_id?: number | null;
  assigned_substation_id?: string;
  assigned_generator_ids_json?: string;
  signature_note: string;
  remarks: string;
  revision_status: SolarRevisionStatus;
  revision_note: string;
  revision_history_json: string;
  cluster_group: string;
  manual_opex_override: number;
  override_note: string;
  net_metering_json: string;
  created_at: string;
  updated_at: string;
}

export type SolarStageStatus =
  | 'Not Started'
  | 'In Progress'
  | 'Submitted / Review'
  | 'Completed & Approved';

export interface SolarProgressStage {
  key: string;
  label: string;
  status: SolarStageStatus;
  start_date: string;
  completion_date: string;
  responsible_name: string;
  responsible_mobile: string;
  doc_attached: boolean;
}

export interface SolarMaintenanceLog {
  id: string;
  date: string;
  type: 'P' | 'C' | 'I';
  work_done: string;
  parts_action: string;
  done_by: string;
}

export interface SolarSiteProgress {
  id: number;
  project_id: number;
  site_id: number;
  stages_json: string;
  verified_dc_kwp: number | null;
  verified_ac_kw: number | null;
  capacity_manual_override?: number;
  ac_override_note?: string;
  maintenance_logs_json: string;
  updated_at: string;
}

export interface ProjectTask {
  id: number;
  project_id: number;
  site_id: number | null;
  task_scope: TaskScope;
  sequence_order: number;
  title: string;
  description: string;
  assigned_to: string;
  assigned_contact: string;
  scheduled_date: string;
  status: TaskStatus;
  task_origin?: 'normal' | 'urgent_order';
  created_at: string;
  updated_at: string;
}

export interface TaskProgressLog {
  id: number;
  task_id: number;
  project_id: number;
  site_id: number | null;
  log_date: string;
  note: string;
  outcome: 'partial' | 'completed' | 'blocked';
  logged_by: string;
  handover_to: string;
  handover_contact: string;
  followup_feedback: string;
  created_at: string;
}

export type VisitFormType =
  | 'solar_site_visit'
  | 'compliance_inspection'
  | 'tax_vat_audit'
  | 'epc_site_survey'
  | 'meeting_note';

export type VisitFormStatus = 'draft' | 'completed' | 'approved';

export interface ProjectVisitForm {
  id: number;
  project_id: number;
  site_id: number | null;
  form_type: VisitFormType;
  title: string;
  visit_date: string;
  visited_by: string;
  contact_person: string;
  contact_number: string;
  location_summary: string;
  status: VisitFormStatus;
  summary: string;
  data_json: string;
  action_items_json: string;
  created_at: string;
  updated_at: string;
}

export type InstantLinkType = 'general' | 'court_case' | 'project';

export interface InstantTask {
  id: number;
  title: string;
  category: 'office_demand' | 'bank_visit' | 'office_visit' | 'instant';
  requested_by: string;
  contact_number: string;
  assigned_to: string;
  assigned_contact: string;
  work_date: string;
  priority: Priority;
  status: TaskStatus;
  findings: string;
  next_step: string;
  carry_forward_date: string;
  linked_type?: InstantLinkType;
  linked_id?: number | null;
  linked_case_task_id?: number | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface InstantTaskLog {
  id: number;
  task_id: number;
  log_date: string;
  findings: string;
  next_step: string;
  outcome: 'in_progress' | 'carried_forward' | 'completed';
  next_concern_date: string;
  created_at: string;
}

export interface DocumentRecord {
  id: number;
  entity_type: 'project' | 'court_case' | 'company' | 'instant' | 'general';
  entity_id: number;
  site_id: number | null;
  doc_category: string;
  stage_key?: string;
  raw_name: string;
  doc_name_bn?: string;
  valid_until_year?: string;
  valid_until_date?: string;
  is_archived?: number;
  formatted_filename: string;
  relative_path: string;
  mime_type: string;
  original_size_bytes: number;
  optimized_size_bytes: number;
  paper_target: PaperTarget;
  optimization_mode: OptimizationMode;
  fallback_used: number;
  notes: string;
  uploaded_at: string;
}

export interface DocumentSuggestion {
  id: number;
  entity_scope: DocumentRecord['entity_type'];
  kind: 'doc_name' | 'doc_category';
  label: string;
  usage_count: number;
  last_used_at: string;
}

export interface DayCloseLog {
  id: number;
  close_date: string;
  next_working_date: string;
  completed_items_json: string;
  partial_items_json: string;
  tomorrow_plan_json: string;
  formatted_text: string;
  image_filename: string;
  created_at: string;
}

export interface AuditLog {
  id: number;
  created_at: string;
  module: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  details_json: string | null;
}

export interface BootstrapPayload {
  settings: AppSettings;
  auth: AuthStatus;
  holidays: Holiday[];
  companies: Company[];
  complianceSlots: ComplianceSlot[];
  complianceFees: ComplianceFee[];
  courtCases: CourtCase[];
  courtCaseParties: CourtCaseParty[];
  courtCaseHearings: CourtCaseHearing[];
  courtCaseTasks: CourtCaseTask[];
  courtCaseTransfers: CourtCaseTransfer[];
  courtCaseHigherRefs: CourtCaseHigherRef[];
  projects: Project[];
  projectSites: ProjectSite[];
  projectTasks: ProjectTask[];
  projectVisitForms?: ProjectVisitForm[];
  solarBuildings?: SolarBuilding[];
  solarSiteProgress?: SolarSiteProgress[];
  solarPanels?: SolarPanelCatalogItem[];
  solarPolicy?: SolarPolicyRule | null;
  solarTaxSro?: SolarTaxSroRule | null;
  taskProgressLogs: TaskProgressLog[];
  instantTasks: InstantTask[];
  instantTaskLogs: InstantTaskLog[];
  documents: DocumentRecord[];
  documentSuggestions: DocumentSuggestion[];
  legalSuggestions?: LegalSuggestion[];
  dayCloseLogs: DayCloseLog[];
  auditLogs: AuditLog[];
}

// ---------- SOLAR PRICE QUOTATIONS, CATALOG & TAX/VAT/DUTY SRO ----------

export type SolarQuotationMode = 'foreign_local' | 'local_packages' | 'multi_option';
export type SolarQuotationStatus =
  | 'Draft'
  | 'Sent'
  | 'Revised'
  | 'Under Negotiation'
  | 'Accepted'
  | 'Lost'
  | 'Expired';
export type SolarQuotationTaxMode = 'exclusive' | 'inclusive' | 'custom';
export type SolarQuotationPriceFlag = 'normal' | 'at_actual' | 'client_scope' | 'as_required' | 'per_package';
export type SolarQuotationPart = 'foreign_dutiable' | 'foreign_service' | 'local';

export interface SolarTaxSroRule {
  id?: number;
  sro_key: string;
  sro_no: string;
  title: string;
  effective_date: string;
  hs_codes: string;
  govt_duty_exempted_pct: number;
  commercial_duty_pct: number;
  local_supply_vat_pct: number;
  service_install_vat_pct: number;
  ait_pct: number;
  summary_points_json: string;
  sources_json: string;
  last_checked_at: string | null;
  last_updated_at: string;
  auto_check_enabled: number;
  check_status: 'current' | 'updated' | 'error' | 'offline';
  last_amendment_note: string;
}

export interface SolarProductCatalogItem {
  id: number;
  name: string;
  normalized_name: string;
  category: string;
  brand_origin: string;
  spec: string;
  unit: string;
  currency: 'BDT' | 'USD';
  default_part: SolarQuotationPart;
  last_unit_price: number;
  default_warranty: string;
  last_company_id: number | null;
  last_company_name: string;
  last_quotation_ref: string;
  price_history_json: string;
  usage_count: number;
  updated_at: string;
  created_at: string;
}

export interface SolarQuotationCompanySnapshot {
  company_id: number | null;
  name: string;
  company_type: string;
  address: string;
  phone: string;
  email: string;
  tin: string;
  bin: string;
  signatory_name: string;
  signatory_designation: string;
  signatory_cell: string;
}

export interface SolarQuotationLineItem {
  id: string;
  part: SolarQuotationPart;
  description: string;
  brand_origin: string;
  spec?: string;
  warranty: string;
  qty: number | null;
  unit: string;
  unit_price: number | null;
  price_flag: SolarQuotationPriceFlag;
  remarks?: string;
  catalog_id?: number | null;
  override_warning_reason?: string;
}

export interface SolarQuotationOption {
  id: string;
  code: string; // e.g., "OPTION A"
  title: string; // e.g., "Hybrid System (1 Set: 125 kW Inverter + 261 kWh Battery Bank)"
  subtitle: string;
  pv_capacity_kwp: number;
  include_foreign_part: boolean;
  include_battery: boolean;
  items: SolarQuotationLineItem[];
}

export interface SolarQuotationPackage {
  id: string;
  code: string; // e.g., "Package A"
  name: string; // e.g., "RCC Structure"
  rate_bdt_per_wp: number;
  notes?: string;
}

export interface SolarQuotationOptionalItem {
  id: string;
  category: string;
  description: string;
  brand_origin: string;
  qty: number | null;
  unit: string;
  unit_price: number | null;
  currency: 'BDT' | 'USD';
  price_flag: 'normal' | 'at_actual' | 'client_scope';
  remarks: string;
  selected_note?: string;
}

export interface SolarQuotationTerms {
  validity_days: number;
  validity_note: string;
  work_duration_text: string;
  delivery_foreign_text: string;
  delivery_local_text: string;
  delivery_force_note: string;
  taxes_clause: string;
  currency_clause: string;
  scope_billing_clause: string;
  client_responsibility_clause: string;
  force_majeure_clause: string;
  governing_law_type: 'govt_ppr' | 'private_commercial';
  governing_law_clause: string;
  training_clause: string;
  payment_foreign_text: string;
  payment_local_milestones: Array<{ label: string; pct: number }>;
  warranty_inverter_years: number;
  warranty_battery_years: number;
  warranty_panel_years: number;
  warranty_extra_text: string;
  warranty_void_conditions: string[];
  after_sales_clause: string;
  extra_notes: string;
}

export interface SolarQuotationWarning {
  id: string;
  level: 'error' | 'warning' | 'info';
  scope: 'intra_quote' | 'catalog' | 'cross_quote' | 'consistency';
  title: string;
  message: string;
  item_key?: string;
  suggested_price?: number;
  currency?: 'BDT' | 'USD';
  source_ref?: string;
  affected_refs?: Array<{ optionId: string; itemId: string; price: number }>;
}

export interface SolarQuotation {
  id: number;
  ref_no: string;
  quote_date: string;
  revision_no: number;
  status: SolarQuotationStatus;
  mode: SolarQuotationMode;
  project_id: number | null;
  project_title?: string;
  company_id: number | null;
  company_snapshot_json: string;
  client_name: string;
  client_designation: string;
  client_org: string;
  client_address: string;
  client_phone: string;
  client_email: string;
  project_address: string;
  subject: string;
  intro_text: string;
  capacity_kwp: number;
  fx_rate_usd_bdt: number;
  govt_duty_pct: number;
  commercial_duty_pct: number;
  show_dual_duty: number;
  tax_mode: SolarQuotationTaxMode;
  equipment_vat_pct: number;
  service_vat_pct: number;
  ait_pct: number;
  sro_ref_no: string;
  sro_snapshot_json: string;
  options_json: string;
  packages_json: string;
  optional_items_json: string;
  terms_json: string;
  warnings_json: string;
  export_show_company_header: number;
  export_top_margin_mm: number;
  export_bottom_margin_mm: number;
  export_footer_note: string;
  total_summary_bdt: number;
  notes: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SolarQuotationRevision {
  id: number;
  quotation_id: number;
  revision_no: number;
  revision_label: string;
  revision_reason: string;
  revised_by: string;
  total_summary_bdt: number;
  snapshot_json: string;
  diff_json: string;
  created_at: string;
}

