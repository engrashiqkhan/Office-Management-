import type {
  DocumentRecord,
  Project,
  ProjectSite,
  ProjectVisitForm,
  SiteGeneratorEntry,
  SiteSubstationEntry,
  SolarAssumptions,
  SolarBuilding,
  VisitFormType,
} from '../types/office';
import { isComplianceProjectCategory, isSolarCategory } from './projectCategories';
import {
  DEFAULT_SOLAR_ASSUMPTIONS,
  parseRoofBlocks,
  parseSiteCommonProfile,
  parseSolarAssumptions,
  round2,
} from './solarCalculations';

export type VisitFieldKind = 'text' | 'number' | 'select' | 'textarea' | 'date' | 'checkbox';

export interface VisitFieldDef {
  key: string;
  label: string;
  labelBn: string;
  kind: VisitFieldKind;
  options?: string[];
  placeholder?: string;
  unit?: string;
  span?: 1 | 2;
  group: string;
  groupBn: string;
}

export interface VisitFormTemplate {
  type: VisitFormType;
  label: string;
  labelBn: string;
  shortLabel: string;
  description: string;
  descriptionBn: string;
  fields: VisitFieldDef[];
}

export const DEFAULT_OBSTACLE_PCT = 30;
export const DEFAULT_USABLE_SQFT_PER_KW = 70; // 70 sq ft usable = 1 kWp DC (matches Gross * 70% / 70 = Gross / 100)

export const VISIT_OBSTACLE_OPTIONS = [
  'Water Tank',
  'Stair Headroom',
  'Lift Machine Room',
  'Chiller / HVAC',
  'Exhaust / Vent Pipes',
  'High Parapet Wall',
  'Skylight',
  'Communication Tower',
  'Adjacent Building Shade',
  'Tree Shade',
  'Existing Solar',
] as const;

export const VISIT_FORM_TEMPLATES: Record<VisitFormType, VisitFormTemplate> = {
  solar_site_visit: {
    type: 'solar_site_visit',
    label: 'Solar Site Visit & Technical Survey',
    labelBn: 'সোলার সাইট ভিজিট ও টেকনিক্যাল সার্ভে',
    shortLabel: 'Solar Survey',
    description:
      'Single or Multiple Building rooftop solar survey with shared power profile, 30% obstacle & 1:1.2 DC:AC calculation, and auto-sync to Feasibility & Excel/BOQ.',
    descriptionBn:
      'সিঙ্গেল বা একাধিক ভবনের সোলার সার্ভে — কমন বিদ্যুৎ তথ্য, ৩০% অবস্ট্যাকল ও ১:১.২ DC:AC হিসাব এবং অটো ফিজিবিলিটি/এক্সেল সিঙ্ক।',
    fields: [
      {
        key: 'discom',
        label: 'Utility / DISCOM',
        labelBn: 'বিদ্যুৎ সরবরাহকারী সংস্থা',
        kind: 'select',
        options: ['DPDC', 'DESCO', 'BPDB', 'BREB (Palli Bidyut)', 'WZPDCL', 'NESCO', 'BEPZA / Captive', 'Other'],
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'connection_voltage',
        label: 'Supply Level & Phase',
        labelBn: 'লাইন ভোল্টেজ ও ফেজ',
        kind: 'select',
        options: ['LT - 3 Phase (400V)', 'LT - 1 Phase (230V)', 'HT - 11 kV', 'HT - 33 kV'],
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'sanctioned_load_kw',
        label: 'Sanctioned Load',
        labelBn: 'অনুমোদিত লোড',
        kind: 'number',
        unit: 'kW',
        placeholder: 'e.g., 500',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'peak_demand_kw',
        label: 'Observed Daytime Load',
        labelBn: 'দিনের বেলার লোড',
        kind: 'number',
        unit: 'kW',
        placeholder: 'e.g., 320',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'monthly_kwh',
        label: 'Avg Monthly Consumption',
        labelBn: 'গড় মাসিক ব্যবহার',
        kind: 'number',
        unit: 'kWh',
        placeholder: 'e.g., 45000',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'monthly_bill_bdt',
        label: 'Avg Monthly Bill',
        labelBn: 'গড় মাসিক বিল',
        kind: 'number',
        unit: 'BDT',
        placeholder: 'e.g., 450000',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'tariff_bdt',
        label: 'Unit Tariff Rate',
        labelBn: 'প্রতি ইউনিট দর',
        kind: 'number',
        unit: 'BDT/kWh',
        placeholder: 'e.g., 9.5',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'meter_account_no',
        label: 'Meter / Account No',
        labelBn: 'মিটার / একাউন্ট নং',
        kind: 'text',
        placeholder: 'From latest utility bill',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'net_metering_status',
        label: 'Net Metering Status',
        labelBn: 'নেট মিটারিং অবস্থা',
        kind: 'select',
        options: ['Eligible - Not Applied', 'Eligible - Ready to Apply', 'Application Submitted', 'Bi-directional Meter Installed', 'Not Applicable'],
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'backup_generator',
        label: 'Generator / Captive Sync',
        labelBn: 'জেনারেটর / ক্যাপটিভ তথ্য',
        kind: 'text',
        placeholder: 'e.g., 2 x 500 kVA Diesel Gen',
        group: 'Utility & Load Profile',
        groupBn: 'বিদ্যুৎ ও লোড তথ্য',
      },
      {
        key: 'roof_type',
        label: 'Roof / Mounting Type',
        labelBn: 'ছাদের ধরন',
        kind: 'select',
        options: ['RCC', 'Tin Shed', 'Concrete + Tin', 'Other'],
        group: 'Roof & Structural Details',
        groupBn: 'ছাদ ও স্ট্রাকচার তথ্য',
      },
      {
        key: 'usable_area_sqft',
        label: 'Usable Shadow-Free Area',
        labelBn: 'ব্যবহারযোগ্য ছাদের মাপ',
        kind: 'number',
        unit: 'sqft',
        placeholder: 'e.g., 2500',
        group: 'Roof & Structural Details',
        groupBn: 'ছাদ ও স্ট্রাকচার তথ্য',
      },
      {
        key: 'gps_coords',
        label: 'GPS Coordinates / Map Pin',
        labelBn: 'জিপিএস / ম্যাপ লোকেশন',
        kind: 'text',
        placeholder: 'e.g., 23.8103, 90.4125',
        group: 'Roof & Structural Details',
        groupBn: 'ছাদ ও স্ট্রাকচার তথ্য',
      },
      {
        key: 'solar_model',
        label: 'Commercial Model',
        labelBn: 'মডেল (CAPEX / OPEX)',
        kind: 'select',
        options: ['CAPEX (Client Owned)', 'OPEX / PPA (Lease)', 'Both (CAPEX + OPEX Hybrid)', 'Undecided'],
        group: 'Roof & Structural Details',
        groupBn: 'ছাদ ও স্ট্রাকচার তথ্য',
      },
      {
        key: 'transformer_kva',
        label: 'Substation / Transformer',
        labelBn: 'ট্রান্সফরমার ক্ষমতা',
        kind: 'text',
        placeholder: 'e.g., 1000 kVA',
        group: 'Electrical & Site Logistics',
        groupBn: 'ইলেকট্রিক্যাল ও লজিস্টিকস',
      },
      {
        key: 'photos_checklist',
        label: 'Photos / Docs Collected at Site',
        labelBn: 'সংগৃহীত ছবি / ডকুমেন্টস',
        kind: 'textarea',
        span: 2,
        placeholder: 'Roof photos, utility bill copy, MDB/breaker nameplate, transformer rating, SLD...',
        group: 'Electrical & Site Logistics',
        groupBn: 'ইলেকট্রিক্যাল ও লজিস্টিকস',
      },
    ],
  },

  compliance_inspection: {
    type: 'compliance_inspection',
    label: 'Compliance / Licensing Visit Form',
    labelBn: 'কমপ্লায়েন্স / লাইসেন্সিং ভিজিট ফর্ম',
    shortLabel: 'Compliance Visit',
    description: 'Authority desk visit, document verification, officer notes, and fee tracking.',
    descriptionBn: 'সরকারি অফিস ভিজিট, কাগজপত্র যাচাই, কর্মকর্তা নোট ও ফি হিসাব।',
    fields: [
      { key: 'authority_name', label: 'Authority / Office', labelBn: 'দপ্তর / সংস্থা', kind: 'select', options: ['RJSC', 'City Corporation / Municipality', 'Fire Service (FSCD)', 'DoE (Environment)', 'BIDA', 'ERC', 'SREDA', 'DIFE', 'Registrar / Other'], group: 'Authority & File', groupBn: 'দপ্তর ও ফাইল তথ্য' },
      { key: 'application_ref', label: 'Application / Tracking No', labelBn: 'আবেদন / ট্র্যাকিং নং', kind: 'text', placeholder: 'e.g., RJSC-2026-...', group: 'Authority & File', groupBn: 'দপ্তর ও ফাইল তথ্য' },
      { key: 'officer_name', label: 'Dealing Officer / Desk', labelBn: 'সংশ্লিষ্ট কর্মকর্তা / ডেস্ক', kind: 'text', group: 'Authority & File', groupBn: 'দপ্তর ও ফাইল তথ্য' },
      { key: 'officer_contact', label: 'Officer Phone / Ext', labelBn: 'কর্মকর্তার ফোন', kind: 'text', group: 'Authority & File', groupBn: 'দপ্তর ও ফাইল তথ্য' },
      { key: 'govt_fee_bdt', label: 'Govt Fee / Challan Est.', labelBn: 'সরকারি ফি (আনুমানিক)', kind: 'number', unit: 'BDT', group: 'Status & Fees', groupBn: 'অবস্থা ও ফি' },
      { key: 'expected_completion_date', label: 'Expected Delivery Date', labelBn: 'সম্ভাব্য প্রদানের তারিখ', kind: 'date', group: 'Status & Fees', groupBn: 'অবস্থা ও ফি' },
      { key: 'docs_submitted', label: 'Documents Submitted / Shown', labelBn: 'জমাকৃত ডকুমেন্টস', kind: 'textarea', span: 2, group: 'Status & Fees', groupBn: 'অবস্থা ও ফি' },
      { key: 'docs_missing', label: 'Objections / Missing Papers', labelBn: 'আপত্তি / বাকি কাগজপত্র', kind: 'textarea', span: 2, group: 'Status & Fees', groupBn: 'অবস্থা ও ফি' },
    ],
  },

  tax_vat_audit: {
    type: 'tax_vat_audit',
    label: 'Tax / VAT / Audit Field Visit',
    labelBn: 'ট্যাক্স / ভ্যাট / অডিট ভিজিট ফর্ম',
    shortLabel: 'Tax / VAT Visit',
    description: 'NBR circle/zone visit, Mushak/return check, assessment demand, and challan notes.',
    descriptionBn: 'এনবিআর সার্কেল/জোন ভিজিট, রিটার্ন যাচাই ও চালান তথ্য।',
    fields: [
      { key: 'work_stream', label: 'Work Stream', labelBn: 'কাজের ধরন', kind: 'select', options: ['Income Tax (NBR)', 'VAT / Mushak-9.1', 'External Audit', 'TDS / VDS / Withholding', 'Appeal / Tribunal'], group: 'Jurisdiction', groupBn: 'সার্কেল ও অর্থবছর' },
      { key: 'fiscal_year', label: 'Fiscal / Tax Year', labelBn: 'অর্থবছর / কর বর্ষ', kind: 'text', placeholder: 'e.g., 2025-2026', group: 'Jurisdiction', groupBn: 'সার্কেল ও অর্থবছর' },
      { key: 'circle_zone', label: 'Circle / Zone / Commissionerate', labelBn: 'সার্কেল / জোন', kind: 'text', group: 'Jurisdiction', groupBn: 'সার্কেল ও অর্থবছর' },
      { key: 'officer_name', label: 'DCT / Inspector / Auditor', labelBn: 'কর্মকর্তা / অডিটর', kind: 'text', group: 'Jurisdiction', groupBn: 'সার্কেল ও অর্থবছর' },
      { key: 'assessed_amount_bdt', label: 'Assessed / Demand Amount', labelBn: 'দাবিকৃত / নির্ধারিত টাকা', kind: 'number', unit: 'BDT', group: 'Filing & Books', groupBn: 'হিসাব ও কাগজপত্র' },
      { key: 'challan_ref', label: 'Challan / PSR Ref', labelBn: 'চালান / PSR রেফারেন্স', kind: 'text', group: 'Filing & Books', groupBn: 'হিসাব ও কাগজপত্র' },
      { key: 'books_collected', label: 'Statements / Vouchers Checked', labelBn: 'যাচাইকৃত হিসাব ও ভাউচার', kind: 'textarea', span: 2, group: 'Filing & Books', groupBn: 'হিসাব ও কাগজপত্র' },
      { key: 'remarks', label: 'Hearing / Officer Remarks', labelBn: 'মন্তব্য ও নির্দেশনা', kind: 'textarea', span: 2, group: 'Filing & Books', groupBn: 'হিসাব ও কাগজপত্র' },
    ],
  },

  epc_site_survey: {
    type: 'epc_site_survey',
    label: 'Engineering / EPC Site Survey',
    labelBn: 'ইঞ্জিনিয়ারিং / EPC সাইট সার্ভে',
    shortLabel: 'EPC Survey',
    description: 'General electrical, civil, mechanical, substation, or BESS site inspection form.',
    descriptionBn: 'ইলেকট্রিক্যাল, সিভিল, সাবস্টেশন বা EPC কাজের সাইট পরিদর্শন।',
    fields: [
      { key: 'discipline', label: 'Discipline', labelBn: 'কাজের শাখা', kind: 'select', options: ['Electrical / Substation', 'Civil / Structural', 'Mechanical / Piping', 'BESS / Battery', 'Switchgear / Protection', 'Multi-Discipline'], group: 'Inspection Scope', groupBn: 'পরিদর্শন পরিধি' },
      { key: 'site_readiness', label: 'Site Readiness', labelBn: 'সাইটের প্রস্তুতি', kind: 'select', options: ['Ready for Mobilization', 'Partially Ready', 'Pending Client Clearance', 'Hold / Safety Issue'], group: 'Inspection Scope', groupBn: 'পরিদর্শন পরিধি' },
      { key: 'measurements', label: 'Key Measurements / Specs', labelBn: 'মাপ ও টেকনিক্যাল তথ্য', kind: 'textarea', span: 2, placeholder: 'Dimensions, ratings, cable route length, foundation soil, clearance...', group: 'Technical Findings', groupBn: 'টেকনিক্যাল পর্যবেক্ষণ' },
      { key: 'boq_changes', label: 'BOQ / Material Variations', labelBn: 'BOQ / মালামাল পরিবর্তন', kind: 'textarea', span: 2, group: 'Technical Findings', groupBn: 'টেকনিক্যাল পর্যবেক্ষণ' },
      { key: 'safety_risks', label: 'Safety / Shutdown Requirements', labelBn: 'সেফটি / শাটডাউন প্রয়োজন', kind: 'textarea', span: 2, group: 'Technical Findings', groupBn: 'টেকনিক্যাল পর্যবেক্ষণ' },
    ],
  },

  meeting_note: {
    type: 'meeting_note',
    label: 'Client Meeting / Field Visit Note',
    labelBn: 'ক্লায়েন্ট মিটিং / ভিজিট নোট',
    shortLabel: 'Meeting Note',
    description: 'Structured minutes, attendees, key decisions, and follow-up commitments.',
    descriptionBn: 'মিটিংয়ের উপস্থিতি, সিদ্ধান্ত ও পরবর্তী করণীয় নোট।',
    fields: [
      { key: 'meeting_mode', label: 'Mode', labelBn: 'মাধ্যম', kind: 'select', options: ['In-Person Site Visit', 'Client Office Meeting', 'Our Office Meeting', 'Online / Zoom / Meet', 'Phone Briefing'], group: 'Meeting Info', groupBn: 'মিটিং তথ্য' },
      { key: 'next_followup_date', label: 'Next Follow-up Date', labelBn: 'পরবর্তী ফলো-আপ তারিখ', kind: 'date', group: 'Meeting Info', groupBn: 'মিটিং তথ্য' },
      { key: 'attendees', label: 'Attendees', labelBn: 'উপস্থিত ব্যক্তিবর্গ', kind: 'textarea', span: 2, placeholder: 'Names & designations...', group: 'Meeting Info', groupBn: 'মিটিং তথ্য' },
      { key: 'decisions', label: 'Key Decisions & Agreements', labelBn: 'মূল সিদ্ধান্তসমূহ', kind: 'textarea', span: 2, group: 'Minutes', groupBn: 'আলোচনা ও সিদ্ধান্ত' },
      { key: 'client_requests', label: 'Client Questions / Pending Inputs', labelBn: 'ক্লায়েন্টের চাহিদা / বাকি তথ্য', kind: 'textarea', span: 2, group: 'Minutes', groupBn: 'আলোচনা ও সিদ্ধান্ত' },
    ],
  },
};

export function getDefaultVisitFormType(project?: { category?: string | null }): VisitFormType {
  const cat = (project?.category || '').trim();
  if (isSolarCategory(cat)) return 'solar_site_visit';
  if (/tax|vat|audit/i.test(cat)) return 'tax_vat_audit';
  if (isComplianceProjectCategory(cat)) return 'compliance_inspection';
  if (/epc|engineering/i.test(cat)) return 'epc_site_survey';
  return 'meeting_note';
}

export type VisitBuildingMode = 'single' | 'multiple';

export interface VisitFormCommonProfile {
  discom: string;
  connection_voltage: string;
  sanctioned_load_kw: string;
  peak_demand_kw: string;
  monthly_kwh: string;
  monthly_bill_bdt: string;
  tariff_bdt: string;
  meter_account_no: string;
  net_metering_status: string;
  gps_coords: string;
  earthing_la: string;
  water_access: string;
  material_access: string;
  solar_model: string;
  tariff_category: string;
  pf: string;
  substations: SiteSubstationEntry[];
  generators: SiteGeneratorEntry[];
  photos_checklist: string;
}

export interface VisitNsEwBlock {
  label: string;
  ns_ft: string;
  ew_ft: string;
  area_sqft: number;
}

export interface VisitFormBuildingItem {
  id: string;
  linked_building_id?: number | null;
  building_code: string;
  building_name: string;
  roof_type: 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other';
  area_input_mode: 'gross' | 'usable';
  ns_ew_blocks?: VisitNsEwBlock[];
  gross_area_sqft: string;
  obstacle_pct: string;
  usable_area_sqft: string;
  proposed_kwp_override: string;
  data_status: 'Measured' | 'Approx' | 'Not suitable';
  building_floors: string;
  building_height_ft: string;
  roof_surface: 'Flat' | 'Sloped';
  roof_condition: 'Good' | 'Average' | 'Weak/Leakage';
  waterproofing: 'Yes' | 'No' | 'Unsure';
  roof_access: 'Stair' | 'Ladder' | 'None' | 'Other';
  roof_orientation: string;
  tilt_deg: string;
  shading_level: string;
  inverter_db_distance_m: string;
  inverter_room: string;
  assigned_substation_id: string;
  assigned_generator_ids: string[];
  obstacles: string[];
  obstacles_other: string;
  existing_mccb_text: string;
  existing_cable_text: string;
  safety_observations: string;
}

export interface VisitFormStructuredData {
  version: 2;
  building_mode: VisitBuildingMode;
  common: VisitFormCommonProfile;
  buildings: VisitFormBuildingItem[];
  sync_to_solar: boolean;
  last_synced_at?: string;
  linked_building_ids?: number[];
}

export function canonicalizeRoofType(val?: string | null): 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other' {
  const s = String(val || '').trim().toLowerCase();
  if (!s) return 'RCC';
  if (s.includes('concrete + tin') || (s.includes('rcc') && s.includes('tin'))) return 'Concrete + Tin';
  if (s.includes('tin') || s.includes('metal') || s.includes('steel shed') || s.includes('shed')) return 'Tin Shed';
  if (s.includes('rcc') || s.includes('concrete')) return 'RCC';
  if (s.includes('other') || s.includes('ground') || s.includes('carport')) return 'Other';
  return 'RCC';
}

export function canonicalizeRoofAccess(val?: string | null): 'Stair' | 'Ladder' | 'None' | 'Other' {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('ladder')) return 'Ladder';
  if (s.includes('none')) return 'None';
  if (s.includes('other') || s.includes('lift') || s.includes('crane')) return 'Other';
  return 'Stair';
}

export function canonicalizeRoofCondition(val?: string | null): 'Good' | 'Average' | 'Weak/Leakage' {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('weak') || s.includes('leak') || s.includes('check') || s.includes('repair')) return 'Weak/Leakage';
  if (s.includes('avg') || s.includes('average') || s.includes('minor')) return 'Average';
  return 'Good';
}

export function createDefaultCommonProfile(
  project?: Partial<Project> | null,
  site?: Partial<ProjectSite> | null
): VisitFormCommonProfile {
  const sp = site ? parseSiteCommonProfile((site as ProjectSite).site_common_profile_json, site as ProjectSite) : null;
  const voltage =
    sp?.phase === '1-phase'
      ? 'LT - 1 Phase (230V)'
      : 'LT - 3 Phase (400V)';
  return {
    discom: sp?.utility || '',
    connection_voltage: voltage,
    sanctioned_load_kw: sp?.merged_sanctioned_load_kw || '',
    peak_demand_kw: '',
    monthly_kwh: sp?.avg_monthly_kwh || '',
    monthly_bill_bdt: '',
    tariff_bdt: '',
    meter_account_no: '',
    net_metering_status: sp?.net_metering_notes ? 'Eligible - Ready to Apply' : 'Eligible - Not Applied',
    gps_coords: site?.gps_coords || '',
    earthing_la: sp?.earthing === 'Yes' ? 'Existing & Adequate' : sp?.earthing === 'No' ? 'Needs Separate Solar Earthing' : '',
    water_access: '',
    material_access: '',
    solar_model:
      project?.solar_type === 'OPEX'
        ? 'OPEX / PPA (Lease)'
        : project?.solar_type === 'CAPEX'
          ? 'CAPEX (Client Owned)'
          : project?.solar_type === 'BOTH'
            ? 'Both (CAPEX + OPEX Hybrid)'
            : '',
    tariff_category: sp?.tariff_category || '',
    pf: sp?.pf || '0.95',
    substations: sp?.substations ? sp.substations.map((s) => ({ ...s })) : [],
    generators: sp?.generators ? sp.generators.map((g) => ({ ...g })) : [],
    photos_checklist: '',
  };
}

export function createDefaultVisitBuilding(
  index: number,
  seed?: Partial<VisitFormBuildingItem>
): VisitFormBuildingItem {
  const num = index + 1;
  return {
    id: seed?.id || `vb_${Date.now().toString(36)}_${num}_${Math.random().toString(36).slice(2, 6)}`,
    linked_building_id: seed?.linked_building_id ?? null,
    building_code: seed?.building_code || `B${String(num).padStart(2, '0')}`,
    building_name: seed?.building_name || (num === 1 ? 'Main Building' : `Building ${num}`),
    roof_type: canonicalizeRoofType(seed?.roof_type),
    area_input_mode: seed?.area_input_mode === 'gross' ? 'gross' : 'usable',
    ns_ew_blocks:
      Array.isArray(seed?.ns_ew_blocks) && seed.ns_ew_blocks.length > 0
        ? seed.ns_ew_blocks.map((blk, i) => ({
            label: blk.label || `Zone ${i + 1}`,
            ns_ft: String(blk.ns_ft ?? ''),
            ew_ft: String(blk.ew_ft ?? ''),
            area_sqft: round2((Number(blk.ns_ft) || 0) * (Number(blk.ew_ft) || 0)),
          }))
        : [{ label: 'Zone 1', ns_ft: '', ew_ft: '', area_sqft: 0 }],
    gross_area_sqft: seed?.gross_area_sqft ?? '',
    obstacle_pct: seed?.obstacle_pct ?? String(DEFAULT_OBSTACLE_PCT),
    usable_area_sqft: seed?.usable_area_sqft ?? '',
    proposed_kwp_override: seed?.proposed_kwp_override ?? '',
    data_status:
      seed?.data_status === 'Approx' || seed?.data_status === 'Not suitable' ? seed.data_status : 'Measured',
    building_floors: seed?.building_floors ?? '',
    building_height_ft: seed?.building_height_ft ?? '',
    roof_surface: seed?.roof_surface === 'Sloped' ? 'Sloped' : 'Flat',
    roof_condition: canonicalizeRoofCondition(seed?.roof_condition),
    waterproofing:
      seed?.waterproofing === 'Yes' || seed?.waterproofing === 'No' ? seed.waterproofing : 'Unsure',
    roof_access: canonicalizeRoofAccess(seed?.roof_access),
    roof_orientation: seed?.roof_orientation ?? 'South Facing',
    tilt_deg: seed?.tilt_deg ?? '',
    shading_level: seed?.shading_level ?? 'None / Clear',
    inverter_db_distance_m: seed?.inverter_db_distance_m ?? '',
    inverter_room: seed?.inverter_room ?? '',
    assigned_substation_id: seed?.assigned_substation_id ?? '',
    assigned_generator_ids: Array.isArray(seed?.assigned_generator_ids) ? [...seed.assigned_generator_ids] : [],
    obstacles: Array.isArray(seed?.obstacles) ? [...seed.obstacles] : [],
    obstacles_other: seed?.obstacles_other ?? '',
    existing_mccb_text: seed?.existing_mccb_text ?? '',
    existing_cable_text: seed?.existing_cable_text ?? '',
    safety_observations: seed?.safety_observations ?? '',
  };
}

export function solarBuildingToVisitItem(
  b: SolarBuilding,
  index: number
): VisitFormBuildingItem {
  const blocks = parseRoofBlocks(b.roof_blocks_json);
  const sumBlocksArea = round2(blocks.reduce((s, blk) => s + (Number(blk.area_sqft) || 0), 0));
  const area = sumBlocksArea > 0 ? sumBlocksArea : Number(b.total_usable_area_sqft || 0);
  let elec: Record<string, any> = {};
  try {
    elec = JSON.parse(b.electrical_json || '{}') || {};
  } catch {
    elec = {};
  }
  let npl: Record<string, any> = {};
  try {
    npl = JSON.parse(b.new_power_line_json || '{}') || {};
  } catch {
    npl = {};
  }
  let obs: string[] = [];
  try {
    const parsedObs = JSON.parse(b.obstacles_json || '[]');
    if (Array.isArray(parsedObs)) obs = parsedObs.map((x) => String(x || '').trim()).filter(Boolean);
  } catch {
    obs = [];
  }
  let genIds: string[] = [];
  try {
    const parsedG = JSON.parse(b.assigned_generator_ids_json || '[]');
    if (Array.isArray(parsedG)) genIds = parsedG.map((x) => String(x || '').trim()).filter(Boolean);
  } catch {
    genIds = [];
  }
  const nsEwBlocks: VisitNsEwBlock[] = blocks
    .filter((blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0)
    .map((blk, i) => {
      const ns = Number(blk.ns_ft) || 0;
      const ew = Number(blk.ew_ft) || 0;
      return {
        label: blk.label || `Zone ${i + 1}`,
        ns_ft: String(ns),
        ew_ft: String(ew),
        area_sqft: round2(ns * ew),
      };
    });
  return createDefaultVisitBuilding(index, {
    id: `vb_sb_${b.id}`,
    linked_building_id: b.id,
    building_code: b.building_code || `B${String(index + 1).padStart(2, '0')}`,
    building_name: b.building_name || `Building ${index + 1}`,
    roof_type: canonicalizeRoofType(b.roof_type),
    area_input_mode: 'usable',
    ns_ew_blocks: nsEwBlocks.length > 0 ? nsEwBlocks : [{ label: 'Zone 1', ns_ft: '', ew_ft: '', area_sqft: 0 }],
    usable_area_sqft: area > 0 ? String(area) : '',
    gross_area_sqft: area > 0 ? String(Math.round(area / 0.7)) : '',
    obstacle_pct: String(DEFAULT_OBSTACLE_PCT),
    data_status: b.data_status || 'Measured',
    building_floors: b.num_floors != null ? String(b.num_floors) : '',
    building_height_ft: b.building_height_ft != null ? String(b.building_height_ft) : '',
    roof_surface: b.roof_surface === 'Sloped' ? 'Sloped' : 'Flat',
    roof_condition: canonicalizeRoofCondition(b.roof_condition),
    waterproofing: b.waterproofing || 'Unsure',
    roof_access: canonicalizeRoofAccess(b.roof_access),
    inverter_db_distance_m:
      npl.approx_length_rm != null
        ? String(npl.approx_length_rm)
        : elec.substation_to_building
          ? String(elec.substation_to_building).replace(/[^0-9.]/g, '')
          : '',
    inverter_room: String(elec.mdb_location || ''),
    assigned_substation_id: b.assigned_substation_id || '',
    assigned_generator_ids: genIds,
    obstacles: obs,
    obstacles_other: b.obstacles_other || '',
    existing_mccb_text: String(elec.existing_mccb_text || ''),
    existing_cable_text: String(elec.existing_cable_text || ''),
    safety_observations: b.remarks || b.sketch_notes || '',
  });
}

function normalizeCommonProfile(raw: any, base: VisitFormCommonProfile): VisitFormCommonProfile {
  if (!raw || typeof raw !== 'object') return base;
  const substations: SiteSubstationEntry[] = Array.isArray(raw.substations)
    ? raw.substations
        .filter((s: any) => s && (String(s.label || '').trim() || String(s.kva || '').trim()))
        .map((s: any, i: number) => ({
          id: String(s.id || `sub_${i + 1}`),
          label: String(s.label || `Substation ${i + 1}`).trim(),
          kva: String(s.kva || '').trim(),
          voltage_ratio: String(s.voltage_ratio || '11/0.4 kV').trim(),
          location_note: String(s.location_note || '').trim(),
        }))
    : base.substations;
  const generators: SiteGeneratorEntry[] = Array.isArray(raw.generators)
    ? raw.generators
        .filter((g: any) => g && (String(g.label || '').trim() || String(g.kva || '').trim()))
        .map((g: any, i: number) => ({
          id: String(g.id || `gen_${i + 1}`),
          label: String(g.label || `Generator ${i + 1}`).trim(),
          kva: String(g.kva || '').trim(),
          ats_available: g.ats_available === 'Yes' || g.ats_available === 'No' ? g.ats_available : '',
          location_note: String(g.location_note || '').trim(),
        }))
    : base.generators;
  return {
    discom: String(raw.discom ?? base.discom),
    connection_voltage: String(raw.connection_voltage ?? base.connection_voltage),
    sanctioned_load_kw: String(raw.sanctioned_load_kw ?? base.sanctioned_load_kw),
    peak_demand_kw: String(raw.peak_demand_kw ?? base.peak_demand_kw),
    monthly_kwh: String(raw.monthly_kwh ?? base.monthly_kwh),
    monthly_bill_bdt: String(raw.monthly_bill_bdt ?? base.monthly_bill_bdt),
    tariff_bdt: String(raw.tariff_bdt ?? base.tariff_bdt),
    meter_account_no: String(raw.meter_account_no ?? base.meter_account_no),
    net_metering_status: String(raw.net_metering_status ?? base.net_metering_status),
    gps_coords: String(raw.gps_coords ?? base.gps_coords),
    earthing_la: String(raw.earthing_la ?? base.earthing_la),
    water_access: String(raw.water_access ?? base.water_access),
    material_access: String(raw.material_access ?? base.material_access),
    solar_model: String(raw.solar_model ?? base.solar_model),
    tariff_category: String(raw.tariff_category ?? base.tariff_category),
    pf: String(raw.pf ?? base.pf),
    substations,
    generators,
    photos_checklist: String(raw.photos_checklist ?? base.photos_checklist),
  };
}

export function parseVisitFormStructured(
  rawJson?: string | Record<string, unknown> | null,
  project?: Partial<Project> | null,
  site?: Partial<ProjectSite> | null
): VisitFormStructuredData {
  const baseCommon = createDefaultCommonProfile(project, site);
  let obj: Record<string, any> = {};
  if (typeof rawJson === 'string') {
    try {
      const p = JSON.parse(rawJson);
      if (p && typeof p === 'object' && !Array.isArray(p)) obj = p;
    } catch {
      obj = {};
    }
  } else if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
    obj = rawJson as Record<string, any>;
  }

  // Case 1: v2 structured payload
  if (Number(obj.version) === 2 && Array.isArray(obj.buildings)) {
    const mode: VisitBuildingMode =
      obj.building_mode === 'multiple' || obj.buildings.length > 1 ? 'multiple' : 'single';
    const common = normalizeCommonProfile(obj.common, baseCommon);
    const buildings =
      obj.buildings.length > 0
        ? obj.buildings.map((b: any, idx: number) => createDefaultVisitBuilding(idx, b))
        : [createDefaultVisitBuilding(0)];
    return {
      version: 2,
      building_mode: mode,
      common,
      buildings,
      sync_to_solar: obj.sync_to_solar !== false,
      last_synced_at: typeof obj.last_synced_at === 'string' ? obj.last_synced_at : undefined,
      linked_building_ids: Array.isArray(obj.linked_building_ids)
        ? obj.linked_building_ids.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
        : undefined,
    };
  }

  // Case 2: Legacy flat solar visit JSON -> upgrade transparently to v2 Single Building
  const legacySub = String(obj.transformer_kva || '').trim();
  const legacyGen = String(obj.backup_generator || '').trim();
  const legacyCommon: VisitFormCommonProfile = {
    discom: String(obj.discom ?? baseCommon.discom),
    connection_voltage: String(obj.connection_voltage ?? baseCommon.connection_voltage),
    sanctioned_load_kw: String(obj.sanctioned_load_kw ?? baseCommon.sanctioned_load_kw),
    peak_demand_kw: String(obj.peak_demand_kw ?? baseCommon.peak_demand_kw),
    monthly_kwh: String(obj.monthly_kwh ?? baseCommon.monthly_kwh),
    monthly_bill_bdt: String(obj.monthly_bill_bdt ?? baseCommon.monthly_bill_bdt),
    tariff_bdt: String(obj.tariff_bdt ?? baseCommon.tariff_bdt),
    meter_account_no: String(obj.meter_account_no ?? baseCommon.meter_account_no),
    net_metering_status: String(obj.net_metering_status ?? baseCommon.net_metering_status),
    gps_coords: String(obj.gps_coords ?? baseCommon.gps_coords),
    earthing_la: String(obj.earthing_la ?? baseCommon.earthing_la),
    water_access: String(obj.water_access ?? baseCommon.water_access),
    material_access: String(obj.material_access ?? baseCommon.material_access),
    solar_model: String(obj.solar_model ?? baseCommon.solar_model),
    tariff_category: String(obj.tariff_category ?? baseCommon.tariff_category),
    pf: String(obj.pf ?? baseCommon.pf),
    substations:
      baseCommon.substations.length > 0
        ? baseCommon.substations
        : legacySub
          ? [{ id: 'sub_1', label: 'Substation 1', kva: legacySub, voltage_ratio: '11/0.4 kV', location_note: '' }]
          : [],
    generators:
      baseCommon.generators.length > 0
        ? baseCommon.generators
        : legacyGen
          ? [{ id: 'gen_1', label: 'Generator 1', kva: legacyGen, ats_available: '', location_note: '' }]
          : [],
    photos_checklist: String(obj.photos_checklist ?? baseCommon.photos_checklist),
  };

  const singleBldg = createDefaultVisitBuilding(0, {
    building_name: String(obj.building_name || site?.site_name || 'Main Building'),
    roof_type: canonicalizeRoofType(obj.roof_type),
    area_input_mode: obj.gross_area_sqft ? 'gross' : 'usable',
    gross_area_sqft: String(obj.gross_area_sqft || ''),
    obstacle_pct: String(obj.obstacle_pct || DEFAULT_OBSTACLE_PCT),
    usable_area_sqft: String(obj.usable_area_sqft || ''),
    proposed_kwp_override: String(obj.proposed_kwp_override || ''),
    building_floors: String(obj.building_floors || ''),
    roof_orientation: String(obj.roof_orientation || 'South Facing'),
    tilt_deg: String(obj.tilt_deg || ''),
    shading_level: String(obj.shading_level || 'None / Clear'),
    roof_condition: canonicalizeRoofCondition(obj.structural_condition || obj.roof_condition),
    waterproofing:
      String(obj.structural_condition || '').toLowerCase().includes('waterproof')
        ? 'No'
        : 'Unsure',
    roof_access: canonicalizeRoofAccess(obj.material_access || obj.roof_access),
    inverter_db_distance_m: String(obj.inverter_db_distance_m || ''),
    inverter_room: String(obj.inverter_room || ''),
    safety_observations: String(obj.safety_observations || ''),
  });

  return {
    version: 2,
    building_mode: 'single',
    common: legacyCommon,
    buildings: [singleBldg],
    sync_to_solar: obj.sync_to_solar !== false,
    last_synced_at: typeof obj.last_synced_at === 'string' ? obj.last_synced_at : undefined,
    linked_building_ids: Array.isArray(obj.linked_building_ids)
      ? obj.linked_building_ids.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
      : undefined,
  };
}

export interface VisitBuildingComputedMetrics {
  buildingId: string;
  grossAreaSqft: number;
  obstaclePct: number;
  usableAreaSqft: number;
  sqftPerKwUsed: number;
  dcKwp: number;
  acKw: number;
  panelsCount: number;
  annualGenKwh: number;
  monthlyGenKwh: number;
  monthlySavingBdt: number | null;
  feasibilityCategory: 'opex_priority' | 'opex' | 'opex_special' | 'capex' | 'not_suitable';
  feasibilityLabel: string;
  isTinShed: boolean;
  usedOverride: boolean;
}

export interface MultiBuildingVisitSummary {
  buildingMode: VisitBuildingMode;
  buildingCount: number;
  suitableCount: number;
  notSuitableCount: number;
  tinShedCount: number;
  totalGrossSqft: number;
  totalUsableSqft: number;
  totalDcKwp: number;
  totalAcKw: number;
  totalPanels: number;
  annualGenKwh: number;
  monthlyGenKwh: number;
  monthlyOffsetPct: number | null;
  monthlySavingBdt: number | null;
  effectiveTariffBdt: number | null;
  isClusterOpex: boolean;
  siteFeasibilityLabel: string;
  buildingMetrics: VisitBuildingComputedMetrics[];
}

export function getEffectiveUsableSqft(
  bldg: Pick<VisitFormBuildingItem, 'area_input_mode' | 'gross_area_sqft' | 'obstacle_pct' | 'usable_area_sqft' | 'ns_ew_blocks'>
): {
  grossAreaSqft: number;
  obstaclePct: number;
  usableAreaSqft: number;
} {
  const obsRaw = Number(bldg.obstacle_pct);
  const obstaclePct = Number.isFinite(obsRaw) && obsRaw >= 0 && obsRaw <= 95 ? obsRaw : DEFAULT_OBSTACLE_PCT;
  const nsEwSum = Array.isArray(bldg.ns_ew_blocks)
    ? round2(
        bldg.ns_ew_blocks.reduce((acc, blk) => {
          const ns = Number(blk?.ns_ft);
          const ew = Number(blk?.ew_ft);
          return acc + (Number.isFinite(ns) && Number.isFinite(ew) && ns > 0 && ew > 0 ? ns * ew : 0);
        }, 0)
      )
    : 0;
  if (nsEwSum > 0) {
    const grossEst = obstaclePct < 100 ? round2(nsEwSum / ((100 - obstaclePct) / 100)) : round2(nsEwSum);
    return { grossAreaSqft: grossEst, obstaclePct, usableAreaSqft: nsEwSum };
  }
  if (bldg.area_input_mode === 'gross') {
    const gross = Math.max(0, Number(bldg.gross_area_sqft) || 0);
    const usable = round2(gross * ((100 - obstaclePct) / 100));
    return { grossAreaSqft: round2(gross), obstaclePct, usableAreaSqft: usable };
  }
  const usable = Math.max(0, Number(bldg.usable_area_sqft) || 0);
  const grossEst = obstaclePct < 100 ? round2(usable / ((100 - obstaclePct) / 100)) : round2(usable);
  return { grossAreaSqft: grossEst, obstaclePct, usableAreaSqft: round2(usable) };
}

export function computeBuildingSolarMetrics(
  bldg: VisitFormBuildingItem,
  common: VisitFormCommonProfile,
  assumptions?: SolarAssumptions | null
): VisitBuildingComputedMetrics {
  const a = assumptions || DEFAULT_SOLAR_ASSUMPTIONS;
  const dcAcRatio = Number(a.dc_ac_ratio) > 0 ? Number(a.dc_ac_ratio) : 1.2;
  const specificYield = Number(a.specific_yield) > 0 ? Number(a.specific_yield) : 1100;
  const panelWatt = Number(a.panel_watt) > 0 ? Number(a.panel_watt) : 650;
  // User formula: Usable = Gross * 70%, DC = Usable / 70 (= Gross / 100). Respect custom packing_density_sqft if changed from 100.
  const packingGross = Number(a.packing_density_sqft) > 0 ? Number(a.packing_density_sqft) : 100;
  const sqftPerKwUsed =
    Math.abs(packingGross - 100) < 0.01 ? DEFAULT_USABLE_SQFT_PER_KW : round2(packingGross * 0.7);

  const { grossAreaSqft, obstaclePct, usableAreaSqft } = getEffectiveUsableSqft(bldg);
  const overrideKwp = Number(bldg.proposed_kwp_override || 0);
  const notSuitable = bldg.data_status === 'Not suitable';
  const isTinShed = bldg.roof_type === 'Tin Shed' || bldg.roof_type === 'Concrete + Tin';

  let dcKwp = 0;
  let usedOverride = false;
  if (!notSuitable) {
    if (overrideKwp > 0 && Number.isFinite(overrideKwp)) {
      dcKwp = round2(overrideKwp);
      usedOverride = true;
    } else if (usableAreaSqft > 0) {
      dcKwp = round2(usableAreaSqft / sqftPerKwUsed);
    }
  }

  const acKw = dcKwp > 0 ? round2(dcKwp / dcAcRatio) : 0;
  const panelsCount = dcKwp > 0 ? Math.ceil((dcKwp * 1000) / panelWatt) : 0;
  const annualGenKwh = Math.round(dcKwp * specificYield);
  const monthlyGenKwh = Math.round(annualGenKwh / 12);

  const monthlyKwh = Number(common.monthly_kwh || 0);
  const monthlyBill = Number(common.monthly_bill_bdt || 0);
  const tariffInput = Number(common.tariff_bdt || 0);
  const effectiveTariff =
    tariffInput > 0
      ? tariffInput
      : monthlyBill > 0 && monthlyKwh > 0
        ? monthlyBill / monthlyKwh
        : 0;
  const monthlySavingBdt = effectiveTariff > 0 && monthlyGenKwh > 0 ? Math.round(monthlyGenKwh * effectiveTariff) : null;

  let feasibilityCategory: VisitBuildingComputedMetrics['feasibilityCategory'] = 'capex';
  let feasibilityLabel = 'CAPEX (<17 kW)';
  if (notSuitable || dcKwp <= 0) {
    feasibilityCategory = 'not_suitable';
    feasibilityLabel = notSuitable ? 'CAPEX Suggested' : 'Pending Area';
  } else if (dcKwp > 50) {
    feasibilityCategory = 'opex_priority';
    feasibilityLabel = 'OPEX (Priority >50 kW)';
  } else if (dcKwp >= 20) {
    feasibilityCategory = 'opex';
    feasibilityLabel = 'OPEX Feasible';
  } else if (dcKwp >= 17) {
    feasibilityCategory = 'opex_special';
    feasibilityLabel = 'Special OPEX (17-20 kW)';
  } else {
    feasibilityCategory = 'capex';
    feasibilityLabel = 'CAPEX (<17 kW)';
  }

  return {
    buildingId: bldg.id,
    grossAreaSqft,
    obstaclePct,
    usableAreaSqft,
    sqftPerKwUsed,
    dcKwp,
    acKw,
    panelsCount,
    annualGenKwh,
    monthlyGenKwh,
    monthlySavingBdt,
    feasibilityCategory,
    feasibilityLabel,
    isTinShed,
    usedOverride,
  };
}

export function computeMultiBuildingVisitSummary(
  structured: VisitFormStructuredData,
  assumptions?: SolarAssumptions | null
): MultiBuildingVisitSummary {
  const a = assumptions || DEFAULT_SOLAR_ASSUMPTIONS;
  const threshold = Number(a.opex_threshold_kwp) > 0 ? Number(a.opex_threshold_kwp) : 20;
  const buildingMetrics = structured.buildings.map((b) =>
    computeBuildingSolarMetrics(b, structured.common, a)
  );
  const totalGrossSqft = round2(buildingMetrics.reduce((s, m) => s + m.grossAreaSqft, 0));
  const totalUsableSqft = round2(buildingMetrics.reduce((s, m) => s + m.usableAreaSqft, 0));
  const totalDcKwp = round2(buildingMetrics.reduce((s, m) => s + m.dcKwp, 0));
  const totalAcKw = round2(buildingMetrics.reduce((s, m) => s + m.acKw, 0));
  const totalPanels = buildingMetrics.reduce((s, m) => s + m.panelsCount, 0);
  const annualGenKwh = buildingMetrics.reduce((s, m) => s + m.annualGenKwh, 0);
  const monthlyGenKwh = buildingMetrics.reduce((s, m) => s + m.monthlyGenKwh, 0);
  const suitableCount = buildingMetrics.filter((m) => m.feasibilityCategory !== 'not_suitable' && m.dcKwp > 0).length;
  const notSuitableCount = structured.buildings.filter((b) => b.data_status === 'Not suitable').length;
  const tinShedCount = buildingMetrics.filter((m) => m.isTinShed && m.feasibilityCategory !== 'not_suitable').length;

  const monthlyKwh = Number(structured.common.monthly_kwh || 0);
  const monthlyBill = Number(structured.common.monthly_bill_bdt || 0);
  const tariffInput = Number(structured.common.tariff_bdt || 0);
  const effectiveTariff =
    tariffInput > 0
      ? round2(tariffInput)
      : monthlyBill > 0 && monthlyKwh > 0
        ? round2(monthlyBill / monthlyKwh)
        : null;
  const monthlySavingBdt =
    effectiveTariff && effectiveTariff > 0 && monthlyGenKwh > 0
      ? Math.round(monthlyGenKwh * effectiveTariff)
      : null;
  const monthlyOffsetPct =
    monthlyKwh > 0 && Number.isFinite(monthlyKwh) && monthlyGenKwh > 0
      ? Math.min(100, Math.round((monthlyGenKwh / monthlyKwh) * 100))
      : null;

  const anyIndividualOpex = buildingMetrics.some((m) => m.dcKwp >= threshold);
  const isClusterOpex =
    structured.buildings.length > 1 && !anyIndividualOpex && totalDcKwp >= 17;

  let siteFeasibilityLabel = 'Pending Roof Data';
  if (totalDcKwp <= 0) {
    siteFeasibilityLabel = notSuitableCount > 0 ? 'CAPEX Suggested' : 'Pending Roof Data';
  } else if (totalDcKwp > 50) {
    siteFeasibilityLabel = isClusterOpex ? 'Clustered OPEX (Priority >50 kW)' : 'OPEX Feasible (Priority)';
  } else if (isClusterOpex) {
    siteFeasibilityLabel = totalDcKwp >= threshold ? 'Clustered OPEX Feasible' : 'Clustered Special OPEX (17-20 kW)';
  } else if (totalDcKwp >= threshold) {
    siteFeasibilityLabel = 'OPEX Feasible';
  } else if (totalDcKwp >= 17) {
    siteFeasibilityLabel = 'Special OPEX (17-20 kW)';
  } else {
    siteFeasibilityLabel = `CAPEX Only (<17 kW)`;
  }

  return {
    buildingMode: structured.building_mode,
    buildingCount: structured.buildings.length,
    suitableCount,
    notSuitableCount,
    tinShedCount,
    totalGrossSqft,
    totalUsableSqft,
    totalDcKwp,
    totalAcKw,
    totalPanels,
    annualGenKwh,
    monthlyGenKwh,
    monthlyOffsetPct,
    monthlySavingBdt,
    effectiveTariffBdt: effectiveTariff,
    isClusterOpex,
    siteFeasibilityLabel,
    buildingMetrics,
  };
}

export function serializeVisitFormStructured(
  structured: VisitFormStructuredData,
  assumptions?: SolarAssumptions | null
): Record<string, unknown> {
  const summary = computeMultiBuildingVisitSummary(structured, assumptions);
  const firstBldg = structured.buildings[0];
  const subText = structured.common.substations
    .map((s) => `${s.label}${s.kva ? ` (${s.kva} kVA)` : ''}`)
    .join(', ');
  const genText = structured.common.generators
    .map((g) => `${g.label}${g.kva ? ` (${g.kva} kVA)` : ''}`)
    .join(', ');

  return {
    version: 2,
    building_mode: structured.building_mode,
    common: structured.common,
    buildings: structured.buildings,
    sync_to_solar: structured.sync_to_solar,
    last_synced_at: structured.last_synced_at || undefined,
    linked_building_ids: structured.linked_building_ids || undefined,
    // Flat mirror keys for backward compatibility & full-text display
    discom: structured.common.discom,
    connection_voltage: structured.common.connection_voltage,
    sanctioned_load_kw: structured.common.sanctioned_load_kw,
    peak_demand_kw: structured.common.peak_demand_kw,
    monthly_kwh: structured.common.monthly_kwh,
    monthly_bill_bdt: structured.common.monthly_bill_bdt,
    tariff_bdt: structured.common.tariff_bdt,
    meter_account_no: structured.common.meter_account_no,
    net_metering_status: structured.common.net_metering_status,
    gps_coords: structured.common.gps_coords,
    solar_model: structured.common.solar_model,
    transformer_kva: subText,
    backup_generator: genText,
    photos_checklist: structured.common.photos_checklist,
    building_count: summary.buildingCount,
    usable_area_sqft: summary.totalUsableSqft > 0 ? String(summary.totalUsableSqft) : '',
    gross_area_sqft: summary.totalGrossSqft > 0 ? String(summary.totalGrossSqft) : '',
    roof_type:
      structured.buildings.length > 1
        ? Array.from(new Set(structured.buildings.map((b) => b.roof_type))).join(' + ')
        : firstBldg?.roof_type || 'RCC',
    site_feasibility: summary.siteFeasibilityLabel,
  };
}

export interface SolarCalculation {
  estimatedKwp: number;
  usedOverride: boolean;
  sqftPerKwp: number;
  monthlyGenerationKwh: number;
  monthlyOffsetPct: number | null;
  estimatedMonthlySavingBdt: number | null;
  recommendedInverterKw: number;
  buildingCount?: number;
  buildingMode?: VisitBuildingMode;
  totalUsableSqft?: number;
  siteFeasibilityLabel?: string;
  isClusterOpex?: boolean;
}

/**
 * Supports both v2 Single/Multiple Building payloads and legacy flat visit maps.
 */
export function computeSolarEstimate(
  data: Record<string, any> | string,
  assumptionsJson?: string | SolarAssumptions | null
): SolarCalculation | null {
  const assumptions =
    typeof assumptionsJson === 'string'
      ? parseSolarAssumptions(assumptionsJson)
      : assumptionsJson || DEFAULT_SOLAR_ASSUMPTIONS;

  let obj: Record<string, any> = {};
  if (typeof data === 'string') {
    try {
      obj = JSON.parse(data) || {};
    } catch {
      obj = {};
    }
  } else {
    obj = data || {};
  }

  if (Number(obj.version) === 2 && Array.isArray(obj.buildings)) {
    const structured = parseVisitFormStructured(obj);
    const sum = computeMultiBuildingVisitSummary(structured, assumptions);
    if (sum.totalDcKwp <= 0) return null;
    const anyOverride = structured.buildings.some((b) => Number(b.proposed_kwp_override || 0) > 0);
    return {
      estimatedKwp: sum.totalDcKwp,
      usedOverride: anyOverride,
      sqftPerKwp: sum.buildingMetrics[0]?.sqftPerKwUsed || DEFAULT_USABLE_SQFT_PER_KW,
      monthlyGenerationKwh: sum.monthlyGenKwh,
      monthlyOffsetPct: sum.monthlyOffsetPct,
      estimatedMonthlySavingBdt: sum.monthlySavingBdt,
      recommendedInverterKw: round2(sum.totalAcKw),
      buildingCount: sum.buildingCount,
      buildingMode: sum.buildingMode,
      totalUsableSqft: sum.totalUsableSqft,
      siteFeasibilityLabel: sum.siteFeasibilityLabel,
      isClusterOpex: sum.isClusterOpex,
    };
  }

  const area = Number(obj.usable_area_sqft || 0);
  const overrideKwp = Number(obj.proposed_kwp_override || 0);
  const monthlyKwh = Number(obj.monthly_kwh || 0);
  const monthlyBill = Number(obj.monthly_bill_bdt || 0);
  const tariffInput = Number(obj.tariff_bdt || 0);
  const sqftPerKwp = DEFAULT_USABLE_SQFT_PER_KW;
  const dcAcRatio = Number(assumptions.dc_ac_ratio) > 0 ? Number(assumptions.dc_ac_ratio) : 1.2;
  const specificYield = Number(assumptions.specific_yield) > 0 ? Number(assumptions.specific_yield) : 1100;

  let estimatedKwp = 0;
  let usedOverride = false;
  if (overrideKwp > 0 && Number.isFinite(overrideKwp)) {
    estimatedKwp = round2(overrideKwp);
    usedOverride = true;
  } else if (area > 0 && Number.isFinite(area)) {
    estimatedKwp = round2(area / sqftPerKwp);
  }

  if (estimatedKwp <= 0) return null;

  const monthlyGenerationKwh = Math.round((estimatedKwp * specificYield) / 12);
  const monthlyOffsetPct =
    monthlyKwh > 0 && Number.isFinite(monthlyKwh)
      ? Math.min(100, Math.round((monthlyGenerationKwh / monthlyKwh) * 100))
      : null;

  const effectiveTariff =
    tariffInput > 0
      ? tariffInput
      : monthlyBill > 0 && monthlyKwh > 0
        ? monthlyBill / monthlyKwh
        : 0;

  const estimatedMonthlySavingBdt =
    effectiveTariff > 0 ? Math.round(monthlyGenerationKwh * effectiveTariff) : null;

  const recommendedInverterKw = round2(estimatedKwp / dcAcRatio);

  return {
    estimatedKwp,
    usedOverride,
    sqftPerKwp,
    monthlyGenerationKwh,
    monthlyOffsetPct,
    estimatedMonthlySavingBdt,
    recommendedInverterKw,
    buildingCount: 1,
    buildingMode: 'single',
    totalUsableSqft: area,
  };
}

export interface WorkflowTemplateDef {
  id: string;
  label: string;
  labelBn: string;
  description: string;
  tasks: Array<{ title: string; scope?: 'combined' | 'site' }>;
}

export const WORKFLOW_TEMPLATES: WorkflowTemplateDef[] = [
  {
    id: 'solar_capex',
    label: 'Solar Rooftop (CAPEX)',
    labelBn: 'সোলার রুফটপ (CAPEX)',
    description: '10-step turnkey rooftop solar execution from survey to net metering & handover.',
    tasks: [
      { title: 'Site Visit & Technical Roof Survey' },
      { title: 'Utility Bill & Daytime Load Analysis' },
      { title: 'Preliminary Layout, PVsyst & Commercial BOQ' },
      { title: 'Proposal Negotiation & Contract / PO Signing' },
      { title: 'Detailed Engineering, SLD & Structure Design' },
      { title: 'Module, Inverter, Structure & BOS Procurement' },
      { title: 'Mounting Structure & Solar Module Installation' },
      { title: 'Inverter, DC/AC Cabling, Earthing & LA Installation' },
      { title: 'Testing, Commissioning & Net Metering Approval' },
      { title: 'Client Training, As-Built Drawing & Warranty Handover' },
    ],
  },
  {
    id: 'solar_opex',
    label: 'Solar Rooftop (OPEX / PPA)',
    labelBn: 'সোলার রুফটপ (OPEX / PPA)',
    description: '10-step PPA/lease solar workflow from feasibility to COD and monthly billing.',
    tasks: [
      { title: 'Site Visit & Roof Feasibility Survey' },
      { title: 'Credit Check & 12-Month Electricity Bill Review' },
      { title: 'Indicative Tariff Offer & Financial Proposal' },
      { title: 'Term Sheet / Letter of Intent (LoI) Signing' },
      { title: 'Detailed Shadow Study & Structural Assessment' },
      { title: 'PPA / Roof Lease Agreement Finalization & Signing' },
      { title: 'Utility / Net-Metering & Regulatory NOC' },
      { title: 'EPC Construction, Protection & Safety Check' },
      { title: 'COD Commissioning & Metering Calibration' },
      { title: 'Monthly Generation Reporting, Invoicing & O&M Setup' },
    ],
  },
  {
    id: 'compliance_client',
    label: 'Compliance / Licensing (RJSC & NOC)',
    labelBn: 'কমপ্লায়েন্স ও লাইসেন্সিং',
    description: '6-step filing checklist for RJSC, Trade License, Fire, DoE, or ERC.',
    tasks: [
      { title: 'Client Document Collection & Gap Check' },
      { title: 'Drafting Application, Forms & Board Resolutions' },
      { title: 'Client Signatures, Seal & Verification' },
      { title: 'Govt Fee Challan Payment & Portal Submission' },
      { title: 'Authority Follow-up & Objection Resolution' },
      { title: 'Certified Copy / Renewed License Delivery' },
    ],
  },
  {
    id: 'tax_vat_audit',
    label: 'Tax / VAT / Audit Engagement',
    labelBn: 'ট্যাক্স / ভ্যাট / অডিট',
    description: '6-step annual/monthly filing and audit completion flow.',
    tasks: [
      { title: 'Collect Trial Balance, Bank Statements & Ledgers' },
      { title: 'Data Reconciliation & Tax / VAT Computation' },
      { title: 'Draft Financial Statements / Return Review with Client' },
      { title: 'Return / Mushak-9.1 Filing & Challan Deposit' },
      { title: 'NBR / Auditor Query & Assessment Follow-up' },
      { title: 'PSR / Signed Audit Report & Dossier Handover' },
    ],
  },
  {
    id: 'engineering_epc',
    label: 'Engineering / EPC Project',
    labelBn: 'ইঞ্জিনিয়ারিং / EPC',
    description: '7-step general electrical/civil/substation delivery workflow.',
    tasks: [
      { title: 'Site Survey & Technical Measurements' },
      { title: 'Design Drawings & BOQ Approval' },
      { title: 'Equipment & Material Procurement' },
      { title: 'Site Mobilization & Civil / Preparation Works' },
      { title: 'Mechanical / Electrical Installation' },
      { title: 'Testing, Inspection & Commissioning' },
      { title: 'Snag List Closure & Final Handover' },
    ],
  },
  {
    id: 'legal_advisory',
    label: 'Legal Advisory & Vetting',
    labelBn: 'আইনি পরামর্শ ও ভেটিং',
    description: '6-step contract drafting, vetting, or legal opinion flow.',
    tasks: [
      { title: 'Client Briefing & Background Document Receipt' },
      { title: 'Legal Research & Risk Review' },
      { title: 'Prepare First Draft / Legal Opinion' },
      { title: 'Client Review & Revision Round' },
      { title: 'Final Vetting & Execution / Signing' },
      { title: 'Stamped Copy Archive & Delivery' },
    ],
  },
];

export function getSuggestedWorkflowTemplate(project?: { category?: string | null; solar_type?: string | null }): WorkflowTemplateDef {
  const cat = (project?.category || '').trim();
  if (isSolarCategory(cat)) {
    return project?.solar_type === 'OPEX'
      ? WORKFLOW_TEMPLATES.find((t) => t.id === 'solar_opex')!
      : WORKFLOW_TEMPLATES.find((t) => t.id === 'solar_capex')!;
  }
  if (/tax|vat|audit/i.test(cat)) return WORKFLOW_TEMPLATES.find((t) => t.id === 'tax_vat_audit')!;
  if (isComplianceProjectCategory(cat)) return WORKFLOW_TEMPLATES.find((t) => t.id === 'compliance_client')!;
  if (/epc|engineering/i.test(cat)) return WORKFLOW_TEMPLATES.find((t) => t.id === 'engineering_epc')!;
  if (/legal/i.test(cat)) return WORKFLOW_TEMPLATES.find((t) => t.id === 'legal_advisory')!;
  return WORKFLOW_TEMPLATES[0];
}

export interface ProjectDocSlot {
  category: string;
  label: string;
  labelBn: string;
  pattern: RegExp;
  uploaded: boolean;
  count: number;
}

export function getProjectDocChecklist(
  project: Project,
  docs: DocumentRecord[]
): ProjectDocSlot[] {
  const cat = (project.category || '').trim();
  let defs: Array<{ category: string; label: string; labelBn: string; pattern: RegExp }>;

  if (isSolarCategory(cat)) {
    defs = [
      { category: 'MoU / Initial Agreement', label: 'Signed MoU', labelBn: 'স্বাক্ষরিত MoU', pattern: /\bmou\b|memorandum/i },
      { category: 'Feasibility Study', label: 'Feasibility Study Report', labelBn: 'ফিজিবিলিটি রিপোর্ট', pattern: /feasib|initial\s*study|desk\s*study|assessment/i },
      {
        category: 'Agreement / PPA',
        label:
          project.solar_type === 'CAPEX'
            ? 'Work Order / Contract / PO'
            : project.solar_type === 'BOTH'
              ? 'Signed PPA & Work Order (Both)'
              : 'Signed PPA / Work Order',
        labelBn: 'PPA / ওয়ার্ক অর্ডার / চুক্তিপত্র',
        pattern: /ppa|work\s*order|\bwo\b|agreement|contract|\bpo\b|loi/i,
      },
      { category: 'Electricity Bill', label: 'Electricity Bill (3-12 mo)', labelBn: 'বিদ্যুৎ বিল কপি', pattern: /bill|utility|meter|dpdc|desco|breb|bpdb/i },
      { category: 'Site Survey Report', label: 'Site Survey (Photos Optional)', labelBn: 'সাইট সার্ভে রিপোর্ট', pattern: /survey|visit|roof/i },
      { category: 'Roof Layout / CAD', label: 'Roof Layout / PVsyst', labelBn: 'রুফ লেআউট / PVsyst', pattern: /layout|cad|pvsyst|yield|shadow/i },
      { category: 'Proposal / BOQ', label: 'Proposal / BOQ / Tariff', labelBn: 'প্রপোজাল / BOQ', pattern: /boq|proposal|quote|tariff|offer/i },
      { category: 'Single Line Diagram', label: 'SLD / Technical Drawings', labelBn: 'SLD / টেকনিক্যাল ড্রয়িং', pattern: /sld|single\s*line|drawing|structural/i },
      { category: 'Net Metering Application', label: 'Net Metering & Clearances', labelBn: 'নেট মিটারিং ও ক্লিয়ারেন্স', pattern: /net\s*meter|noc|sreda|clearance|approval/i },
      {
        category: 'Handover / Warranty',
        label:
          project.solar_type === 'CAPEX'
            ? 'Commissioning & Handover'
            : project.solar_type === 'BOTH'
              ? 'COD, Commissioning & Handover Docs'
              : 'COD & Warranty Docs',
        labelBn: 'কমিশনিং / COD / হ্যান্ডওভার',
        pattern: /handover|warranty|cod|test|commission/i,
      },
    ];
  } else if (/tax|vat|audit/i.test(cat)) {
    defs = [
      { category: 'Bank Statement', label: 'Bank Statements', labelBn: 'ব্যাংক স্টেটমেন্ট', pattern: /bank|statement/i },
      { category: 'Trial Balance / Ledger', label: 'Trial Balance / Ledgers', labelBn: 'ট্রায়াল ব্যালেন্স / লেজার', pattern: /trial|ledger|books|voucher/i },
      { category: 'Return / Mushak', label: 'Return / Mushak Filing', labelBn: 'রিটার্ন / মূসক ফাইলিং', pattern: /return|mushak|vat|tax/i },
      { category: 'Challan / PSR', label: 'Challan / PSR Copy', labelBn: 'চালান / PSR কপি', pattern: /challan|psr|acknowledg|receipt/i },
      { category: 'Audit Report', label: 'Signed Audit Report', labelBn: 'অডিট রিপোর্ট', pattern: /audit|financial/i },
    ];
  } else if (isComplianceProjectCategory(cat)) {
    defs = [
      { category: 'Client KYC / Trade License', label: 'Trade License / TIN / NID', labelBn: 'ট্রেড লাইসেন্স / টিন / NID', pattern: /trade|tin|nid|kyc|incorporat/i },
      { category: 'Board Resolution', label: 'Board Resolution / Forms', labelBn: 'বোর্ড রেজোলিউশন / ফর্ম', pattern: /board|resolution|form|schedule|application/i },
      { category: 'Challan / Fee Receipt', label: 'Govt Fee Challan', labelBn: 'সরকারি ফি চালান', pattern: /challan|receipt|fee/i },
      { category: 'Certificate / NOC', label: 'Issued Certificate / NOC', labelBn: 'ইস্যুকৃত সার্টিফিকেট / NOC', pattern: /cert|license|noc|approval|rjsc/i },
    ];
  } else {
    defs = [
      { category: 'Proposal / Scope', label: 'Proposal / Scope / BOQ', labelBn: 'প্রপোজাল / স্কোপ', pattern: /proposal|scope|boq|tor/i },
      { category: 'Agreement / PO', label: 'Agreement / PO / MoU', labelBn: 'চুক্তিপত্র / PO', pattern: /agreement|contract|mou|\bpo\b/i },
      { category: 'Site Survey Report', label: 'Survey / Drawings / Specs', labelBn: 'সার্ভে / ড্রয়িং', pattern: /survey|drawing|spec|report|layout/i },
      { category: 'Handover / Report', label: 'Final Report / Handover', labelBn: 'ফাইনাল রিপোর্ট / হ্যান্ডওভার', pattern: /final|handover|deliver|completion/i },
    ];
  }

  return defs.map((d) => {
    const matches = docs.filter(
      (doc) =>
        (doc.doc_category || '').trim().toLowerCase() === d.category.toLowerCase() ||
        d.pattern.test(`${doc.doc_category || ''} ${doc.raw_name || ''} ${doc.formatted_filename || ''}`)
    );
    return { ...d, uploaded: matches.length > 0, count: matches.length };
  });
}

export function safeParseJsonObj(raw?: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        out[k] = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      }
      return out;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export function safeParseActionItems(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((x) => String(x || '').trim()).filter(Boolean);
    }
  } catch {
    // ignore
  }
  return [];
}

export function buildVisitFormWhatsAppText(
  form: ProjectVisitForm,
  project: Project,
  site?: ProjectSite | null
): string {
  const tpl = VISIT_FORM_TEMPLATES[form.form_type] || VISIT_FORM_TEMPLATES.meeting_note;
  const actions = safeParseActionItems(form.action_items_json);
  const lines: string[] = [
    `*${tpl.label}*`,
    `Project: ${project.title}${project.short_code ? ` [${project.short_code}]` : ''}`,
  ];
  if (site) lines.push(`Site: ${site.site_code} — ${site.site_name}`);
  if (form.visit_date) lines.push(`Date: ${form.visit_date}`);
  if (form.visited_by) lines.push(`Surveyed By: ${form.visited_by}`);
  if (form.location_summary) lines.push(`Location: ${form.location_summary}`);

  if (form.form_type === 'solar_site_visit') {
    const assumptions = parseSolarAssumptions(project.solar_assumptions_json);
    const structured = parseVisitFormStructured(form.data_json, project, site);
    const sum = computeMultiBuildingVisitSummary(structured, assumptions);

    lines.push('');
    lines.push(
      `*Mode:* ${structured.building_mode === 'multiple' ? `Multiple Buildings (${sum.buildingCount})` : 'Single Building'}`
    );
    if (structured.common.discom || structured.common.sanctioned_load_kw) {
      lines.push(
        `*Utility:* ${[structured.common.discom, structured.common.connection_voltage, structured.common.sanctioned_load_kw ? `Sanctioned ${structured.common.sanctioned_load_kw} kW` : ''].filter(Boolean).join(' · ')}`
      );
    }
    if (structured.common.substations.length > 0) {
      lines.push(
        `*Substations:* ${structured.common.substations.map((s) => `${s.label} ${s.kva ? `(${s.kva} kVA)` : ''}`).join(', ')}`
      );
    }
    if (structured.common.generators.length > 0) {
      lines.push(
        `*Generators:* ${structured.common.generators.map((g) => `${g.label} ${g.kva ? `(${g.kva} kVA)` : ''}`).join(', ')}`
      );
    }

    if (sum.totalDcKwp > 0) {
      lines.push('');
      lines.push(`*Combined Site Estimate:*`);
      lines.push(`- Usable Area: ${sum.totalUsableSqft.toLocaleString()} sq ft (Gross: ${sum.totalGrossSqft.toLocaleString()} sq ft)`);
      lines.push(`- Total Capacity: ${sum.totalDcKwp} kWp DC / ${sum.totalAcKw} kW AC (${sum.totalPanels} panels)`);
      lines.push(`- Est. Monthly Gen: ${sum.monthlyGenKwh.toLocaleString()} kWh/mo (${sum.annualGenKwh.toLocaleString()} kWh/yr)`);
      lines.push(`- Verdict: ${sum.siteFeasibilityLabel}`);
      if (sum.monthlySavingBdt !== null) {
        lines.push(`- Est. Monthly Saving: BDT ${sum.monthlySavingBdt.toLocaleString()}${sum.monthlyOffsetPct !== null ? ` (~${sum.monthlyOffsetPct}% offset)` : ''}`);
      }
    }

    lines.push('');
    lines.push(`*Building Breakdown:*`);
    structured.buildings.forEach((b, idx) => {
      const m = sum.buildingMetrics[idx];
      lines.push(
        `${idx + 1}. ${b.building_name} [${b.roof_type}] — Usable ${m.usableAreaSqft} sq ft → ${m.dcKwp} kWp DC / ${m.acKw} kW AC (${m.feasibilityLabel})`
      );
    });
  } else {
    const data = safeParseJsonObj(form.data_json);
    lines.push('');
    for (const field of tpl.fields) {
      const val = (data[field.key] || '').trim();
      if (!val) continue;
      lines.push(`${field.label}: ${val}${field.unit ? ` ${field.unit}` : ''}`);
    }
  }

  if (form.summary.trim()) {
    lines.push('');
    lines.push(`*Summary:* ${form.summary.trim()}`);
  }
  if (actions.length > 0) {
    lines.push('');
    lines.push('*Action Items:*');
    actions.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
  }
  return lines.join('\n');
}

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Opens an isolated hidden iframe with a clean print-ready A4 report and invokes browser print dialog.
 */
export function printVisitFormA4(
  form: ProjectVisitForm,
  project: Project,
  site?: ProjectSite | null
): void {
  const tpl = VISIT_FORM_TEMPLATES[form.form_type] || VISIT_FORM_TEMPLATES.meeting_note;
  const actions = safeParseActionItems(form.action_items_json);
  const assumptions = parseSolarAssumptions(project.solar_assumptions_json);

  let bodySectionsHtml = '';
  let solarHtml = '';

  if (form.form_type === 'solar_site_visit') {
    const structured = parseVisitFormStructured(form.data_json, project, site);
    const sum = computeMultiBuildingVisitSummary(structured, assumptions);

    solarHtml = `<section class="kpi-row">
      <div><span>Survey Mode / Buildings</span><strong>${structured.building_mode === 'multiple' ? `Multi (${sum.buildingCount} Bldgs)` : 'Single Building'}</strong></div>
      <div><span>Total DC / AC</span><strong>${sum.totalDcKwp} kWp / ${sum.totalAcKw} kW</strong></div>
      <div><span>Usable Roof Area</span><strong>${sum.totalUsableSqft.toLocaleString()} sq ft</strong></div>
      <div><span>Feasibility Verdict</span><strong>${escapeHtml(sum.siteFeasibilityLabel)}</strong></div>
    </section>`;

    const c = structured.common;
    const subRows = c.substations.length
      ? c.substations.map((s) => `${escapeHtml(s.label)} (${escapeHtml(s.kva || '—')} kVA, ${escapeHtml(s.voltage_ratio)})`).join('; ')
      : '—';
    const genRows = c.generators.length
      ? c.generators.map((g) => `${escapeHtml(g.label)} (${escapeHtml(g.kva || '—')} kVA${g.ats_available ? `, ATS: ${g.ats_available}` : ''})`).join('; ')
      : '—';

    const commonHtml = `<section class="group">
      <h3>Site-Common Utility, Power & Logistics Profile</h3>
      <div class="grid">
        <div class="cell"><div class="label">Utility / DISCOM</div><div class="val">${escapeHtml(c.discom || '—')}</div></div>
        <div class="cell"><div class="label">Supply Level & Phase</div><div class="val">${escapeHtml(c.connection_voltage || '—')}</div></div>
        <div class="cell"><div class="label">Sanctioned / Daytime Load</div><div class="val">${escapeHtml(c.sanctioned_load_kw ? `${c.sanctioned_load_kw} kW` : '—')} / ${escapeHtml(c.peak_demand_kw ? `${c.peak_demand_kw} kW` : '—')}</div></div>
        <div class="cell"><div class="label">Monthly kWh / Bill / Tariff</div><div class="val">${escapeHtml(c.monthly_kwh || '—')} kWh · BDT ${escapeHtml(c.monthly_bill_bdt || '—')} · ${escapeHtml(c.tariff_bdt || '—')}/kWh</div></div>
        <div class="cell"><div class="label">Net Metering & Meter No</div><div class="val">${escapeHtml(c.net_metering_status || '—')} ${c.meter_account_no ? `(${escapeHtml(c.meter_account_no)})` : ''}</div></div>
        <div class="cell"><div class="label">Commercial Model & GPS</div><div class="val">${escapeHtml(c.solar_model || '—')} · ${escapeHtml(c.gps_coords || '—')}</div></div>
        <div class="cell"><div class="label">Earthing / Water / Access</div><div class="val">${escapeHtml([c.earthing_la, c.water_access, c.material_access].filter(Boolean).join(' · ') || '—')}</div></div>
        <div class="cell"><div class="label">Power Factor / Tariff Category</div><div class="val">${escapeHtml(c.pf || '0.95')} · ${escapeHtml(c.tariff_category || '—')}</div></div>
        <div class="cell span2"><div class="label">Substations / Transformers</div><div class="val">${subRows}</div></div>
        <div class="cell span2"><div class="label">Generators / Backup Sync</div><div class="val">${genRows}</div></div>
        ${c.photos_checklist ? `<div class="cell span2"><div class="label">Photos / Docs Collected</div><div class="val">${escapeHtml(c.photos_checklist)}</div></div>` : ''}
      </div>
    </section>`;

    const bldgTableRows = structured.buildings
      .map((b, idx) => {
        const m = sum.buildingMetrics[idx];
        const subMatch = c.substations.find((s) => s.id === b.assigned_substation_id);
        const obsList = [...b.obstacles, b.obstacles_other].filter(Boolean).join(', ');
        return `<tr>
          <td>${idx + 1}</td>
          <td><strong>${escapeHtml(b.building_name)}</strong><br/><span class="muted">${escapeHtml(b.building_code)} · ${escapeHtml(b.data_status)}</span></td>
          <td>${escapeHtml(b.roof_type)}<br/><span class="muted">${escapeHtml(b.roof_surface)} · ${escapeHtml(b.roof_condition)}</span></td>
          <td class="num">${m.grossAreaSqft.toLocaleString()}<br/><span class="muted">${b.area_input_mode === 'gross' ? `${m.obstaclePct}% obs` : 'est'}</span></td>
          <td class="num"><strong>${m.usableAreaSqft.toLocaleString()}</strong></td>
          <td class="num"><strong>${m.dcKwp}</strong> / ${m.acKw}<br/><span class="muted">${m.panelsCount} panels</span></td>
          <td>${escapeHtml(m.feasibilityLabel)}</td>
          <td>${escapeHtml([subMatch ? `Sub: ${subMatch.label}` : '', b.inverter_db_distance_m ? `Run: ${b.inverter_db_distance_m}m` : '', obsList ? `Obs: ${obsList}` : '', b.safety_observations].filter(Boolean).join(' · ') || '—')}</td>
        </tr>`;
      })
      .join('');

    const bldgHtml = `<section class="group">
      <h3>${structured.building_mode === 'multiple' ? `Building-Wise Roof & Electrical Breakdown (${structured.buildings.length} Buildings)` : 'Building Roof & Electrical Specification'}</h3>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Building</th>
            <th>Roof & Condition</th>
            <th class="num">Gross (sqft)</th>
            <th class="num">Usable (sqft)</th>
            <th class="num">DC / AC (kW)</th>
            <th>Feasibility</th>
            <th>Tie-in & Observations</th>
          </tr>
        </thead>
        <tbody>${bldgTableRows}</tbody>
      </table>
    </section>`;

    bodySectionsHtml = commonHtml + bldgHtml;
  } else {
    const data = safeParseJsonObj(form.data_json);
    const grouped = new Map<string, VisitFieldDef[]>();
    for (const f of tpl.fields) {
      const arr = grouped.get(f.group) || [];
      arr.push(f);
      grouped.set(f.group, arr);
    }
    bodySectionsHtml = Array.from(grouped.entries())
      .map(([group, fields]) => {
        const rows = fields
          .map((f) => {
            const val = (data[f.key] || '').trim();
            const disp = val ? `${escapeHtml(val)}${f.unit ? ` ${escapeHtml(f.unit)}` : ''}` : '—';
            return `<div class="cell ${f.span === 2 ? 'span2' : ''}">
              <div class="label">${escapeHtml(f.label)}</div>
              <div class="val">${disp}</div>
            </div>`;
          })
          .join('');
        return `<section class="group">
          <h3>${escapeHtml(group)}</h3>
          <div class="grid">${rows}</div>
        </section>`;
      })
      .join('');
  }

  const actionsHtml =
    actions.length > 0
      ? `<section class="group"><h3>Next Action Items</h3><ol class="actions">${actions
          .map((a) => `<li>${escapeHtml(a)}</li>`)
          .join('')}</ol></section>`
      : '';

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(tpl.label)} - ${escapeHtml(project.short_code || project.project_code)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: Arial, "Segoe UI", sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.42; margin: 0; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; gap: 16px; }
  h1 { font-size: 16px; margin: 0 0 2px; }
  .sub { font-size: 10.5px; color: #475569; }
  .muted { font-size: 9px; color: #64748b; }
  .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 7px 10px; border-radius: 4px; margin-bottom: 10px; }
  .label { font-size: 9px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; font-weight: 600; }
  .val { font-size: 10.5px; color: #0f172a; font-weight: 500; white-space: pre-wrap; margin-top: 2px; }
  .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; border: 1px solid #0f172a; padding: 7px 10px; margin-bottom: 10px; background: #f1f5f9; }
  .kpi-row span { display: block; font-size: 8.5px; text-transform: uppercase; color: #475569; }
  .kpi-row strong { display: block; font-size: 13px; color: #0f172a; margin-top: 2px; }
  section.group { margin-bottom: 10px; page-break-inside: avoid; }
  section.group h3 { font-size: 11px; margin: 0 0 5px; padding-bottom: 3px; border-bottom: 1px solid #cbd5e1; color: #1e293b; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px 14px; }
  .cell { border-bottom: 1px dotted #e2e8f0; padding-bottom: 3px; }
  .cell.span2 { grid-column: span 2; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 9.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; color: #334155; }
  th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .actions { margin: 4px 0 0 18px; padding: 0; }
  .actions li { margin-bottom: 3px; }
  footer { margin-top: 20px; display: grid; grid-template-columns: 1fr 1fr; gap: 36px; font-size: 9.5px; color: #475569; }
  .sig { border-top: 1px solid #64748b; padding-top: 4px; margin-top: 26px; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>${escapeHtml(tpl.label)}</h1>
      <div class="sub">${escapeHtml(project.title)}${project.short_code ? ` [${escapeHtml(project.short_code)}]` : ''} · ${escapeHtml(project.client_name)}</div>
    </div>
    <div style="text-align:right">
      <div class="label">Status</div>
      <div class="val" style="text-transform:uppercase;font-weight:700">${escapeHtml(form.status)}</div>
    </div>
  </header>
  <div class="meta">
    <div><div class="label">Visit Date</div><div class="val">${escapeHtml(form.visit_date || '—')}</div></div>
    <div><div class="label">Surveyed By</div><div class="val">${escapeHtml(form.visited_by || '—')}</div></div>
    <div><div class="label">Site / Location</div><div class="val">${escapeHtml(site ? `${site.site_code} ${site.site_name}` : form.location_summary || '—')}</div></div>
    <div><div class="label">Site Contact</div><div class="val">${escapeHtml([form.contact_person, form.contact_number].filter(Boolean).join(' · ') || '—')}</div></div>
  </div>
  ${solarHtml}
  ${bodySectionsHtml}
  ${form.summary.trim() ? `<section class="group"><h3>Summary & Engineer Recommendation</h3><div class="val">${escapeHtml(form.summary)}</div></section>` : ''}
  ${actionsHtml}
  <footer>
    <div class="sig">Prepared By / Survey Engineer: ${escapeHtml(form.visited_by || '')}</div>
    <div class="sig">Client Representative Acknowledgment</div>
  </footer>
</body>
</html>`;

  const existing = document.getElementById('om-print-visit-iframe');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'om-print-visit-iframe';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    win.focus();
    win.print();
  }, 250);
}
