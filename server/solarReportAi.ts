import { GoogleGenAI } from '@google/genai';
import JSZip from 'jszip';
import { db } from './db.ts';
import { FILE_AUTHOR_METADATA } from './workspace.ts';
import { formatBDNumber, TIN_SHED_WARNING, type SolarProjectSummary } from '../src/lib/solarCalculations.ts';
import type { Project, SolarPolicyRule } from '../src/types/office.ts';

const GEMINI_MODEL_FAST = 'gemini-helium';
const GEMINI_MODEL_FALLBACK = 'gemini-3.5-flash-lite';
const AI_REPORT_TIMEOUT_MS = 45000;

export type ReportModelMode = 'OPEX_ONLY' | 'OPEX_CAPEX_COMPARISON' | 'CAPEX_ONLY' | 'HYBRID_BATTERY';

export interface CompanyComplianceProfile {
  id: number;
  name: string;
  company_code?: string;
  company_type?: string;
  registration_no?: string;
  trade_license_no?: string;
  contact_person?: string;
  contact_number?: string;
  email?: string;
  address?: string;
}

export interface TechnicalReportConfig {
  reportModel: ReportModelMode;
  companyMode?: 'compliance' | 'external_jv';
  companyId?: number | null;
  companyName?: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyRegNo?: string;
  authorTeamName?: string;
  includeBattery: boolean;
  includeCapexComparison: boolean;
  includeTinShedPolicy: boolean;
  includeCoastalCorrosion: boolean;
  includeFinancial25Yr: boolean;
  includeAcceleratedSchedule: boolean;
  hqCombinedBillingThresholdKw: number | null;
  preparedFor: string;
  clientAddress: string;
  preparedBy: string;
  reportRef: string;
  issueDate: string;
  classification: string;
  basisOfEngagement: string;
  dataSourceNote: string;
  year1TariffBdt: number;
  tariffStepBdtPer3Yr: number;
  selfConsumptionPct: number;
  exportPct: number;
  exportIncentiveRateBdt: number;
  discountRatePct: number;
  targetCodDeadline: string;
  preparedByTitle: string;
  approvedByTitle: string;
  customInstructions: string;
}

export interface TechnicalReportSections {
  subtitle: string;
  revisionStatus: string;
  executiveSummary: string;
  principalFindings: string[];
  recommendationBox: string;
  contractualBasis: string;
  scopeNarrative: string;
  basisOfInfo: string;
  methodologyOverview: string;
  packingDensityNote: string;
  tinShedPolicy: string;
  viabilityThresholdNote: string;
  hqCombinedBillingNote: string;
  dcAcCouplingNote: string;
  regulatoryNarrative: string;
  theoreticalLoadAssumptions: string;
  batteryIncentiveNarrative: string;
  structuralAssessmentNote: string;
  coastalCorrosionNote: string;
  yieldPerformanceNarrative: string;
  deemedGenerationNote: string;
  commercialBenchmarkNarrative: string;
  environmentalOutcomeNarrative: string;
  opexVsCapexNarrative: string;
  tenderPpaProvisions: string[];
  acceleratedProgramme: string;
  findingsVerification: string;
  conclusion: string;
  disclaimer: string;
}

export interface TechnicalReportDraftPayload {
  config: TechnicalReportConfig;
  sections: TechnicalReportSections;
  lastAiPrompt: string;
  updatedAt: string;
}

export interface LearnedReportStyleItem {
  id: number;
  rule_category: string;
  rule_title: string;
  rule_instruction: string;
  source_filename: string;
  source_project_title: string;
  confidence: number;
  is_active: number;
  created_at: string;
}

export interface TechnicalReportAuditResult {
  verdict: 'verified' | 'warnings' | 'needs_revision';
  score: number;
  summary: string;
  metricsCheck: Array<{
    label: string;
    expectedValue: string;
    foundValue: string;
    status: 'match' | 'mismatch' | 'missing';
  }>;
  issues: string[];
  strengths: string[];
  learnedRulesExtractedCount: number;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'AI key is not configured. Please add GEMINI_API_KEY in Secrets or run SETUP_AI_KEY.bat to use AI Feasibility Report generation, corrections, and learning.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function runReportInteraction(params: {
  input: any;
  system_instruction: string;
  response_format: any;
  label: string;
}): Promise<string> {
  const ai = getAiClient();
  try {
    const res = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL_FAST,
        input: params.input,
        system_instruction: params.system_instruction,
        response_format: params.response_format,
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      AI_REPORT_TIMEOUT_MS,
      params.label
    );
    return (res.output_text || '').trim();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Do not retry on invalid/missing API key errors
    if (/API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg)) {
      throw err;
    }
    const fallbackRes = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL_FALLBACK,
        input: params.input,
        system_instruction: params.system_instruction,
        response_format: params.response_format,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      AI_REPORT_TIMEOUT_MS,
      `${params.label} (fallback)`
    );
    return (fallbackRes.output_text || '').trim();
  }
}

export function defaultTechnicalReportConfig(
  project: Project,
  summary: SolarProjectSummary,
  policyRule?: SolarPolicyRule | null,
  company?: CompanyComplianceProfile | null
): TechnicalReportConfig {
  const a = summary.assumptions;
  const solarType = String(project.solar_type || 'OPEX').toUpperCase();
  const includeBattery = Boolean(a.include_battery_in_report);
  const includeCapex = Boolean(a.include_capex_in_report) || solarType === 'CAPEX' || solarType === 'BOTH';

  let reportModel: ReportModelMode = 'OPEX_ONLY';
  if (includeBattery) reportModel = 'HYBRID_BATTERY';
  else if (solarType === 'CAPEX') reportModel = 'CAPEX_ONLY';
  else if (includeCapex || solarType === 'BOTH') reportModel = 'OPEX_CAPEX_COMPARISON';

  const year = new Date().getFullYear();
  const issueDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  const compName = (company?.name || '').trim() || 'Engineering & Technical Advisory Team';
  const compAddr = (company?.address || '').trim();
  const compPhone = (company?.contact_number || '').trim();
  const compEmail = (company?.email || '').trim();
  const compReg = [(company?.registration_no || '').trim(), (company?.trade_license_no || '').trim()]
    .filter(Boolean)
    .join(' / ');
  const compPrefix =
    (company?.company_code || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase() ||
    compName
      .split(/\s+/)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase()
      .slice(0, 4) ||
    'TFR';
  const preparedByFormatted = [compName, compAddr].filter(Boolean).join(', ');

  return {
    reportModel,
    companyMode: company ? 'compliance' : 'external_jv',
    companyId: company?.id ?? null,
    companyName: company?.name || '',
    companyAddress: compAddr,
    companyPhone: compPhone,
    companyEmail: compEmail,
    companyRegNo: compReg,
    authorTeamName: 'Solar Engineering & Advisory Team',
    includeBattery,
    includeCapexComparison: reportModel === 'OPEX_CAPEX_COMPARISON' || (reportModel === 'HYBRID_BATTERY' && includeCapex),
    includeTinShedPolicy: true,
    includeCoastalCorrosion: true,
    includeFinancial25Yr: reportModel !== 'CAPEX_ONLY' || includeCapex,
    includeAcceleratedSchedule: true,
    hqCombinedBillingThresholdKw:
      a.hq_combined_billing_below_kw && Number(a.hq_combined_billing_below_kw) > 0
        ? Math.round(Number(a.hq_combined_billing_below_kw) * 100) / 100
        : null,
    preparedFor: a.prepared_for || project.client_name || project.title,
    clientAddress: 'Dhaka, Bangladesh',
    preparedBy: a.prepared_by || preparedByFormatted,
    reportRef: project.report_ref || `${compPrefix}/${project.project_code || 'SOLAR'}/TFR/${year}/01 Rev 1`,
    issueDate,
    classification: 'Confidential — addressee and its professional advisers only',
    basisOfEngagement: `Engagement with ${compName} — Technical Feasibility Study`,
    dataSourceNote: `Physical Survey & Panel-Count Schedule (${summary.totalSites} site(s), ${summary.totalBuildings} building(s)), dated ${issueDate}`,
    year1TariffBdt: Number(a.tariff_year1_bdt ?? 9.0),
    tariffStepBdtPer3Yr: 0.5,
    selfConsumptionPct: 40,
    exportPct: 60,
    exportIncentiveRateBdt: Number(policyRule?.battery_incentive_rate_bdt ?? 10.5),
    discountRatePct: 12,
    targetCodDeadline: policyRule?.battery_incentive_cod_deadline || '2027-02-28',
    preparedByTitle: `General Manager (GM) · ${compName}`,
    approvedByTitle: `Managing Director (MD) · ${compName}`,
    customInstructions: '',
  };
}

export function buildBaselineReportSections(
  project: Project,
  summary: SolarProjectSummary,
  cfg: TechnicalReportConfig,
  policyRule?: SolarPolicyRule | null
): TechnicalReportSections {
  const a = summary.assumptions;
  const dcStr = formatBDNumber(summary.totalDcKwp, 2);
  const acStr = formatBDNumber(summary.totalAcKw);
  const panelStr = formatBDNumber(summary.totalPanels);
  const y1Gwh = (summary.year1GenKwh / 1_000_000).toFixed(2);
  const y1Kwh = formatBDNumber(summary.year1GenKwh);
  const y25Kwh = formatBDNumber(summary.year25GenKwh);
  const y1Co2 = formatBDNumber(summary.year1Co2Tonnes, 1);
  const y25Co2 = formatBDNumber(summary.year25Co2Tonnes, 1);
  const bercRate = (policyRule?.berc_avg_retail_tariff_bdt ?? 10.63).toFixed(2);
  const sortedSites = [...summary.sites].sort((x, y) => y.dcKwp - x.dcKwp);
  const topSite = sortedSites[0];
  const topSharePct = topSite && summary.totalDcKwp > 0 ? ((topSite.dcKwp / summary.totalDcKwp) * 100).toFixed(1) : '0';

  const modelTitle =
    cfg.reportModel === 'CAPEX_ONLY'
      ? 'Grid-Tied Rooftop Solar PV Programme under the CAPEX (EPC) Model'
      : cfg.reportModel === 'HYBRID_BATTERY'
        ? 'Grid-Tied Hybrid Rooftop Solar PV & Battery Energy Storage Programme'
        : cfg.reportModel === 'OPEX_CAPEX_COMPARISON'
          ? 'Grid-Tied Rooftop Solar PV Programme (OPEX vs CAPEX Evaluation)'
          : 'Grid-Tied Rooftop Solar PV Programme under the OPEX Model';

  const topFindings: string[] = [
    `Capacity is arithmetically closed from exact panel-count layout: ${panelStr} modules delivering ${dcStr} kWp DC and ${acStr} kW AC across ${summary.totalSites} surveyed location(s) (${summary.totalBuildings} building(s)) in ${summary.divisions.length} division(s).`,
    topSite
      ? `Portfolio concentration: ${topSite.site.site_name} carries ${formatBDNumber(topSite.dcKwp, 1)} kWp (${topSharePct}% of portfolio capacity); remaining sites average ${summary.totalSites > 1 ? formatBDNumber((summary.totalDcKwp - topSite.dcKwp) / (summary.totalSites - 1), 1) : dcStr} kWp each.`
      : `All surveyed locations are mapped across ${summary.divisions.length} administrative division(s).`,
    summary.tinShedBuildings > 0
      ? `Tin-shed roofing is treated conditionally: ${summary.tinShedBuildings} building(s) have corrugated/mixed roofs and remain conditional planning capacity pending structural certification, strengthening, or replacement prior to installation.`
      : `Structural roof inventory covers reinforced concrete / certified planes ready for licensed load-bearing certification prior to installation.`,
    `The ${a.opex_threshold_kwp} kWp viability threshold serves as an economic screening indicator; smaller viable locations (${summary.clusteredSitesCount} clustered) may be bundled with nearby campuses for unified procurement, metering, and O&M efficiency.`,
    `Expected first-year generation is ${y1Gwh} GWh (${y1Kwh} kWh) at an adopted specific yield of ${formatBDNumber(a.specific_yield)} kWh/kWp/year, displacing an estimated ${y1Co2} tonnes of CO2 annually (${y25Co2} tonnes over 25 years).`,
  ];

  const recAuthor = cfg.companyName || cfg.preparedBy.split(',')[0] || cfg.authorTeamName || 'Our engineering team';
  const recText =
    cfg.reportModel === 'CAPEX_ONLY'
      ? `The portfolio is technically feasible and EPC-ready at an indicative ${dcStr} kWp DC / ${acStr} kW AC (${panelStr} panels). ${recAuthor} recommends proceeding to competitive EPC tender and detailed engineering design.`
      : `The portfolio is technically feasible and commercially structurable at an indicative ${dcStr} kWp DC / ${acStr} kW AC (${panelStr} panels). ${recAuthor} recommends immediate competitive procurement of an OPEX service provider for the feasible portfolio, subject to licensed structural certification and utility approval.`;

  const batteryNarrative = cfg.includeBattery
    ? `For sites adopting battery-backed hybrid operation commissioned within the qualifying window (${cfg.targetCodDeadline}), the Tk ${cfg.exportIncentiveRateBdt.toFixed(2)}/kWh export rate applies strictly to net surplus electricity exported after meeting (1) real-time building load and (2) battery charging up to rated capacity. On a theoretical ${cfg.selfConsumptionPct}% self-consumption / ${cfg.exportPct}% export split, annual export volume is approximately ${formatBDNumber(Math.round((summary.year1GenKwh * cfg.exportPct) / 100))} kWh. Note that imported hybrid inverters, battery cabinets, and EMS controllers carry foreign OEM commissioning lead times.`
    : '';

  const opexCapexNarrative = cfg.includeCapexComparison
    ? `Under the OPEX route, the selected investor finances 100% of engineering, procurement, installation, insurance, and 25-year O&M while ${cfg.preparedFor} pays only for verified metered solar energy at the awarded BDT ${cfg.year1TariffBdt.toFixed(2)}/kWh Year-1 tariff. Under the CAPEX route, ${cfg.preparedFor} funds upfront EPC capital (~BDT ${((summary.totalDcKwp * 45000) / 10_000_000).toFixed(2)} Cr indicative base PV excluding civil/battery additions) and bears ongoing O&M and performance risk while retaining immediate asset ownership.`
    : '';

  return {
    subtitle: modelTitle,
    revisionStatus:
      'Technical planning issue based on physical survey & exact panel-count verification; unverified utility sanctioned-load and historical interval demand figures are stated as planning assumptions pending detailed design.',
    executiveSummary: `${cfg.preparedBy.split(',')[0]} has carried out technical, structural and commercial feasibility assessment across ${summary.totalSites} designated location(s) (${summary.totalBuildings} building(s)) for ${cfg.preparedFor}. The assessed portfolio supports an aggregate installed capacity of ${dcStr} kWp DC (${panelStr} modules), coupled to ${acStr} kW AC of grid-tied inverter capacity at an indicative DC:AC ratio of ${a.dc_ac_ratio}.`,
    principalFindings: topFindings,
    recommendationBox: recText,
    contractualBasis: `${cfg.preparedBy.split(',')[0]} was appointed to conduct comprehensive technical, structural screening and financial feasibility studies across the surveyed facilities of ${cfg.preparedFor}. Selection of any investor, EPC contractor or OPEX service provider shall be undertaken separately through applicable public or competitive procurement rules. All sites, roofs, survey data and development rights remain under the exclusive control of ${cfg.preparedFor}.`,
    scopeNarrative: `This report establishes an indicative technical and commercial planning basis for ${cfg.reportModel === 'CAPEX_ONLY' ? 'an EPC-delivered rooftop solar programme' : 'a twenty-five year rooftop solar programme'}. It covers physical roof-block surveys, exact panel-count array capacity, inverter coupling, grid-interface compliance, yield projection and commercial benchmarking. Licensed structural certification, utility interconnection approval, protection studies, and IFC electrical single-line diagrams shall be completed during detailed design.`,
    basisOfInfo: `${cfg.dataSourceNote}. Existing utility sanctioned-load, transformer headroom, and 15-minute load profile records that were incomplete at survey stage are treated as administrative planning assumptions and shall be verified by the selected provider prior to design freeze without delaying procurement.`,
    methodologyOverview: `The assessment proceeded in five sequential engineering filters—field roof measurement & GPS fixing, structural construction screening, exact panel-wise layout count (${a.panel_length_ft} ft × ${a.panel_width_in} in at ${a.row_gap_ft} ft standard gap), site economic viability screening (${a.opex_threshold_kwp} kWp benchmark with bundling), and site-level inverter DC:AC coupling (${a.dc_ac_ratio}).`,
    packingDensityNote: `All buildings with N-S and E-W dimensions are sized using actual row-by-column panel placement (${a.panel_watt} W class; safe equal-gap shrink ≤ 2 in, max walkway ${a.walkway_shrink_in} in). For legacy blocks without directional lengths, a conservative 100 sq ft/kWp packing allowance is applied to reserve perimeter wind setbacks, fire access corridors, water tank exclusions, and maintenance walkways.`,
    tinShedPolicy: cfg.includeTinShedPolicy ? TIN_SHED_WARNING : '',
    viabilityThresholdNote: `Across ${summary.totalSites} evaluated site(s), ${summary.opexSitesCount + summary.clusteredSitesCount} site(s) are viable for OPEX implementation (including ${summary.clusteredSitesCount} accepted under Special Consideration below ${a.opex_threshold_kwp} kWp through clustering/strategic grouping), while ${summary.capexSitesCount} smaller-capacity site(s) are not commercially viable under third-party OPEX financing due to fixed mobilization and 25-year O&M overheads and are positively recommended for direct CAPEX (turnkey EPC) implementation.`,
    hqCombinedBillingNote:
      cfg.hqCombinedBillingThresholdKw && cfg.hqCombinedBillingThresholdKw > 0
        ? (() => {
            const hqKw = cfg.hqCombinedBillingThresholdKw;
            const underThreshold = summary.sites.filter((s) => s.dcKwp > 0 && s.dcKwp <= hqKw).length;
            return `Centralized Head Office (HQ) Billing Option: Facilities below ${hqKw} kWp (${underThreshold} evaluated site(s) within the portfolio) that are otherwise classified under Special Consideration or CAPEX EPC can also become commercially viable under the OPEX model if electricity billing, invoicing, and energy settlement across all project sites are consolidated through ${cfg.preparedFor}'s Head Office (HQ) centralized billing arrangement.`;
          })()
        : '',
    dcAcCouplingNote: `Grid-tied string inverters are coupled at a DC:AC ratio of ${a.dc_ac_ratio}, delivering ${acStr} kW AC against ${dcStr} kWp DC. Moderate oversizing lifts inverter efficiency across morning and late-afternoon irradiance hours in Bangladesh while keeping clipping losses within the conservative yield factor.`,
    regulatoryNarrative: `The programme conforms to the ${policyRule?.title || 'Bangladesh Net Metering Guidelines 2025'} (${policyRule?.version || 'NEM-2025.12'}). Inverter AC capacity is sized within 100% of sanctioned load (or enhanced/special-capacity approval), uses SREDA-listed Tier-1 modules and anti-islanding inverters, permits single-phase and prepaid/smart-meter integration, and requires clear utility billing accounts at filing.`,
    theoreticalLoadAssumptions: `Sanctioned load at each delivery point is assumed sufficient or eligible for parallel utility enhancement/special-capacity clearance during mobilization. Financial sensitivity adopts conservative P50 solar generation (${y1Kwh} kWh Year-1) benchmarked against BERC retail electricity tariffs (weighted average BDT ${bercRate}/kWh).`,
    batteryIncentiveNarrative: batteryNarrative,
    structuralAssessmentNote: `Every concrete slab shall undergo load-bearing certification by a licensed structural engineer before construction freeze (typical ballasted PV dead load is 12–18 kg/m2). Any roof waterproofing repair remains the facility owner's pre-installation scope to prevent costly post-commissioning array removal.`,
    coastalCorrosionNote: cfg.includeCoastalCorrosion
      ? `Sites situated in coastal or high-salinity zones (Chattogram, Cox's Bazar, Bhola, Bagerhat, Satkhira, Khulna, Chandpur, Patuakhali, Barguna) require higher hot-dip galvanisation thickness and marine-grade SS304/316 fasteners. High-rainfall / humid zones require cleaning frequency at the upper end of the twice-monthly O&M schedule.`
      : '',
    yieldPerformanceNarrative: `A conservative specific yield of ${formatBDNumber(a.specific_yield)} kWh/kWp/year (annual linear degradation ${a.degradation_pct}%/yr) is adopted to capture Bangladesh monsoon suppression (June–September), ambient temperature derating, soiling between wash cycles, and AC conversion losses. Cumulative 25-year output totals ${y25Kwh} kWh.`,
    deemedGenerationNote: `The adopted yield of ${formatBDNumber(a.specific_yield)} kWh/kWp/year (~3.01 kWh/kWp/day) aligns closely with standard draft PPA deemed-generation fallback formulas (3.0 kWh/kWp/day = 1,095 kWh/kWp/year), ensuring complete contractual coherence.`,
    commercialBenchmarkNarrative: `Against BERC's revised retail electricity rates (weighted average BDT ${bercRate}/kWh; commercial supply up to BDT 15.36/kWh; industrial ~BDT 12.75/kWh), the proposed Year-1 solar tariff of BDT ${cfg.year1TariffBdt.toFixed(2)}/kWh provides immediate operational tariff savings while locking long-term clean energy predictability.`,
    environmentalOutcomeNarrative: `Using Bangladesh's grid emission factor of ${a.emission_factor} kg CO2/kWh, the portfolio avoids ${y1Co2} tonnes of CO2 in Year-1 and ${y25Co2} tonnes over 25 years, supporting mandatory public-building rooftop solar circulars (>= 1,000 sq ft roof) and national NDC decarbonization targets.`,
    opexVsCapexNarrative: opexCapexNarrative,
    tenderPpaProvisions:
      cfg.reportModel === 'CAPEX_ONLY'
        ? [
            'Competitive EPC tender under applicable public/corporate procurement rules with SREDA-approved Tier-1 equipment.',
            'BDT-denominated turnkey lump-sum contract including 2-year DLP and optional 5-year O&M SLA.',
            'Minimum Performance Ratio (PR >= 78%) and availability guarantees verified at COD.',
            'Full contractor insurance and liability for installation-related roof waterproofing damage.',
            'Provision of complete as-built IFC drawings, SLD, protection coordination, and net-metering commissioning.',
          ]
        : [
            'Competitive OPEX service provider selection with BDT-denominated tariff and zero FX indexation.',
            'Contractually guaranteed tariff discount below applicable BERC utility retail tariff throughout tenure.',
            'Payment strictly for verified, metered, and delivered solar energy—no broad take-or-pay obligation.',
            'All net-metering credits and government clean-energy incentives credited to Client unless tender specifies sharing.',
            'Minimum Performance Ratio, plant availability, and 48-hour fault response SLA guarantees.',
            'Full investor responsibility for roof leakage/damage insurance and zero-cost asset transfer at term expiry.',
          ],
    acceleratedProgramme: cfg.includeAcceleratedSchedule
      ? `Target execution milestones prioritize parallel tender award, physical structural verification, utility load enhancement / net-metering applications, early Tier-1 long-lead procurement, and phased batch commissioning ahead of ${cfg.targetCodDeadline}. Delays attributable to the selected contractor beyond approved cure periods shall trigger liquidated damages.`
      : '',
    findingsVerification: `The full-project capacity schedule covers all ${summary.totalSites} evaluated site(s) and ${summary.totalBuildings} building(s) totaling ${dcStr} kWp DC / ${acStr} kW AC (${panelStr} panels), clearly distinguishing ${summary.opexSitesCount + summary.clusteredSitesCount} OPEX-feasible site(s) (with Special Consideration <${a.opex_threshold_kwp} kWp sites explicitly noted) from ${summary.capexSitesCount} CAPEX-recommended facility(ies) where OPEX financing is not commercially viable.`,
    conclusion: `All ${summary.totalSites} surveyed location(s) support an indicative unified portfolio capacity of ${dcStr} kWp DC / ${acStr} kW AC. Proceeding immediately to ${cfg.reportModel === 'CAPEX_ONLY' ? 'competitive EPC procurement' : 'competitive OPEX procurement'} and parallel structural/utility approvals is technically sound and commercially advantageous.`,
    disclaimer: `This report has been prepared and submitted by ${cfg.preparedBy.split(',')[0]} for ${cfg.preparedFor}. Capacity figures represent engineering planning estimates derived from field survey measurements and exact panel-count placement. Final site design, protection settings, structural certification, and commissioning remain subject to licensed structural sign-off, utility interconnection approval, and executed contract terms.`,
  };
}

export function normalizeReportConfig(raw: any, fallback: TechnicalReportConfig): TechnicalReportConfig {
  if (!raw || typeof raw !== 'object') return fallback;
  const rm = String(raw.reportModel || fallback.reportModel).toUpperCase();
  const reportModel: ReportModelMode =
    rm === 'OPEX_ONLY' || rm === 'OPEX_CAPEX_COMPARISON' || rm === 'CAPEX_ONLY' || rm === 'HYBRID_BATTERY'
      ? (rm as ReportModelMode)
      : fallback.reportModel;

  const num = (v: unknown, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  const str = (v: unknown, d: string) => (typeof v === 'string' ? v.trim() || d : d);

  const selfPct = Math.min(100, Math.max(0, num(raw.selfConsumptionPct, fallback.selfConsumptionPct)));
  return {
    reportModel,
    includeBattery: typeof raw.includeBattery === 'boolean' ? raw.includeBattery : fallback.includeBattery,
    includeCapexComparison:
      typeof raw.includeCapexComparison === 'boolean' ? raw.includeCapexComparison : fallback.includeCapexComparison,
    includeTinShedPolicy:
      typeof raw.includeTinShedPolicy === 'boolean' ? raw.includeTinShedPolicy : fallback.includeTinShedPolicy,
    includeCoastalCorrosion:
      typeof raw.includeCoastalCorrosion === 'boolean' ? raw.includeCoastalCorrosion : fallback.includeCoastalCorrosion,
    includeFinancial25Yr:
      typeof raw.includeFinancial25Yr === 'boolean' ? raw.includeFinancial25Yr : fallback.includeFinancial25Yr,
    includeAcceleratedSchedule:
      typeof raw.includeAcceleratedSchedule === 'boolean'
        ? raw.includeAcceleratedSchedule
        : fallback.includeAcceleratedSchedule,
    hqCombinedBillingThresholdKw: (() => {
      if (raw.hqCombinedBillingThresholdKw === null || raw.hqCombinedBillingThresholdKw === '') return null;
      if (raw.hqCombinedBillingThresholdKw === undefined) return fallback.hqCombinedBillingThresholdKw ?? null;
      const v = Number(raw.hqCombinedBillingThresholdKw);
      return Number.isFinite(v) && v > 0 ? Math.min(50000, Math.round(v * 100) / 100) : null;
    })(),
    preparedFor: str(raw.preparedFor, fallback.preparedFor),
    clientAddress: str(raw.clientAddress, fallback.clientAddress),
    preparedBy: str(raw.preparedBy, fallback.preparedBy),
    reportRef: str(raw.reportRef, fallback.reportRef),
    issueDate: str(raw.issueDate, fallback.issueDate),
    classification: str(raw.classification, fallback.classification),
    basisOfEngagement: str(raw.basisOfEngagement, fallback.basisOfEngagement),
    dataSourceNote: str(raw.dataSourceNote, fallback.dataSourceNote),
    year1TariffBdt: num(raw.year1TariffBdt, fallback.year1TariffBdt),
    tariffStepBdtPer3Yr: num(raw.tariffStepBdtPer3Yr, fallback.tariffStepBdtPer3Yr),
    selfConsumptionPct: selfPct,
    exportPct: 100 - selfPct,
    exportIncentiveRateBdt: num(raw.exportIncentiveRateBdt, fallback.exportIncentiveRateBdt),
    discountRatePct: num(raw.discountRatePct, fallback.discountRatePct),
    targetCodDeadline: str(raw.targetCodDeadline, fallback.targetCodDeadline),
    preparedByTitle: str(raw.preparedByTitle, fallback.preparedByTitle),
    approvedByTitle: str(raw.approvedByTitle, fallback.approvedByTitle),
    companyMode: raw.companyMode === 'external_jv' ? 'external_jv' : raw.companyMode === 'compliance' ? 'compliance' : fallback.companyMode,
    companyId: typeof raw.companyId === 'number' && Number.isFinite(raw.companyId) ? raw.companyId : raw.companyId === null ? null : fallback.companyId,
    companyName: typeof raw.companyName === 'string' ? raw.companyName.trim() : fallback.companyName,
    companyAddress: typeof raw.companyAddress === 'string' ? raw.companyAddress.trim() : fallback.companyAddress,
    companyPhone: typeof raw.companyPhone === 'string' ? raw.companyPhone.trim() : fallback.companyPhone,
    companyEmail: typeof raw.companyEmail === 'string' ? raw.companyEmail.trim() : fallback.companyEmail,
    companyRegNo: typeof raw.companyRegNo === 'string' ? raw.companyRegNo.trim() : fallback.companyRegNo,
    authorTeamName: str(raw.authorTeamName, fallback.authorTeamName || 'Solar Engineering & Advisory Team'),
    customInstructions: typeof raw.customInstructions === 'string' ? raw.customInstructions.trim() : fallback.customInstructions,
  };
}

export function normalizeReportSections(raw: any, fallback: TechnicalReportSections): TechnicalReportSections {
  if (!raw || typeof raw !== 'object') return fallback;
  const s = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim() : d);
  const allowEmptyStr = (v: unknown, d: string) => (typeof v === 'string' ? v.trim() : d);
  const arr = (v: unknown, d: string[]) =>
    Array.isArray(v)
      ? v.map((x) => String(x || '').trim()).filter(Boolean)
      : d;
  return {
    subtitle: s(raw.subtitle, fallback.subtitle),
    revisionStatus: s(raw.revisionStatus, fallback.revisionStatus),
    executiveSummary: s(raw.executiveSummary, fallback.executiveSummary),
    principalFindings: arr(raw.principalFindings, fallback.principalFindings),
    recommendationBox: s(raw.recommendationBox, fallback.recommendationBox),
    contractualBasis: s(raw.contractualBasis, fallback.contractualBasis),
    scopeNarrative: s(raw.scopeNarrative, fallback.scopeNarrative),
    basisOfInfo: s(raw.basisOfInfo, fallback.basisOfInfo),
    methodologyOverview: s(raw.methodologyOverview, fallback.methodologyOverview),
    packingDensityNote: s(raw.packingDensityNote, fallback.packingDensityNote),
    tinShedPolicy: allowEmptyStr(raw.tinShedPolicy, fallback.tinShedPolicy),
    viabilityThresholdNote: s(raw.viabilityThresholdNote, fallback.viabilityThresholdNote),
    hqCombinedBillingNote: allowEmptyStr(raw.hqCombinedBillingNote, fallback.hqCombinedBillingNote),
    dcAcCouplingNote: s(raw.dcAcCouplingNote, fallback.dcAcCouplingNote),
    regulatoryNarrative: s(raw.regulatoryNarrative, fallback.regulatoryNarrative),
    theoreticalLoadAssumptions: s(raw.theoreticalLoadAssumptions, fallback.theoreticalLoadAssumptions),
    batteryIncentiveNarrative: allowEmptyStr(raw.batteryIncentiveNarrative, fallback.batteryIncentiveNarrative),
    structuralAssessmentNote: s(raw.structuralAssessmentNote, fallback.structuralAssessmentNote),
    coastalCorrosionNote: allowEmptyStr(raw.coastalCorrosionNote, fallback.coastalCorrosionNote),
    yieldPerformanceNarrative: s(raw.yieldPerformanceNarrative, fallback.yieldPerformanceNarrative),
    deemedGenerationNote: s(raw.deemedGenerationNote, fallback.deemedGenerationNote),
    commercialBenchmarkNarrative: s(raw.commercialBenchmarkNarrative, fallback.commercialBenchmarkNarrative),
    environmentalOutcomeNarrative: s(raw.environmentalOutcomeNarrative, fallback.environmentalOutcomeNarrative),
    opexVsCapexNarrative: allowEmptyStr(raw.opexVsCapexNarrative, fallback.opexVsCapexNarrative),
    tenderPpaProvisions: arr(raw.tenderPpaProvisions, fallback.tenderPpaProvisions),
    acceleratedProgramme: allowEmptyStr(raw.acceleratedProgramme, fallback.acceleratedProgramme),
    findingsVerification: s(raw.findingsVerification, fallback.findingsVerification),
    conclusion: s(raw.conclusion, fallback.conclusion),
    disclaimer: s(raw.disclaimer, fallback.disclaimer),
  };
}

export function getReportLearningMemory(): LearnedReportStyleItem[] {
  return db
    .prepare('SELECT * FROM solar_report_learning_memory WHERE is_active = 1 ORDER BY id DESC LIMIT 40')
    .all() as unknown as LearnedReportStyleItem[];
}

export function addReportLearningMemoryItem(input: {
  ruleCategory: string;
  ruleTitle: string;
  ruleInstruction: string;
  sourceFilename?: string;
  sourceProjectTitle?: string;
  confidence?: number;
}): number {
  const now = new Date().toISOString();
  const title = input.ruleTitle.trim().slice(0, 140);
  const instruction = input.ruleInstruction.trim().slice(0, 900);
  if (!title || !instruction) return 0;

  // Avoid duplicate identical instructions
  const existing = db
    .prepare('SELECT id FROM solar_report_learning_memory WHERE LOWER(rule_title) = LOWER(?) AND is_active = 1 LIMIT 1')
    .get(title) as { id?: number } | undefined;
  if (existing?.id) {
    db.prepare(
      'UPDATE solar_report_learning_memory SET rule_instruction = ?, source_filename = ?, source_project_title = ?, confidence = ? WHERE id = ?'
    ).run(
      instruction,
      input.sourceFilename || '',
      input.sourceProjectTitle || '',
      Math.min(100, Math.max(50, Math.round(input.confidence ?? 95))),
      existing.id
    );
    return existing.id;
  }

  const info = db
    .prepare(
      `INSERT INTO solar_report_learning_memory
       (rule_category, rule_title, rule_instruction, source_filename, source_project_title, confidence, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      input.ruleCategory || 'style',
      title,
      instruction,
      input.sourceFilename || '',
      input.sourceProjectTitle || '',
      Math.min(100, Math.max(50, Math.round(input.confidence ?? 95))),
      now
    );
  return Number(info.lastInsertRowid || 0);
}

export function deleteReportLearningMemoryItem(id: number): boolean {
  const res = db.prepare('DELETE FROM solar_report_learning_memory WHERE id = ?').run(id);
  return res.changes > 0;
}

export function getSavedReportDraft(projectId: number): {
  config: any;
  sections: any;
  lastAiPrompt: string;
  lastAudit: TechnicalReportAuditResult | null;
  updatedAt: string;
} | null {
  const row = db
    .prepare('SELECT * FROM solar_feasibility_report_drafts WHERE project_id = ?')
    .get(projectId) as
    | {
        config_json?: string;
        sections_json?: string;
        last_ai_prompt?: string;
        last_audit_json?: string;
        updated_at?: string;
      }
    | undefined;
  if (!row) return null;
  try {
    const config = JSON.parse(row.config_json || '{}');
    const sections = JSON.parse(row.sections_json || '{}');
    const parsedAudit = row.last_audit_json ? JSON.parse(row.last_audit_json) : null;
    const lastAudit = parsedAudit && typeof parsedAudit === 'object' && parsedAudit.verdict ? parsedAudit : null;
    return {
      config,
      sections,
      lastAiPrompt: row.last_ai_prompt || '',
      lastAudit,
      updatedAt: row.updated_at || '',
    };
  } catch {
    return null;
  }
}

export function saveReportDraft(
  projectId: number,
  config: TechnicalReportConfig,
  sections: TechnicalReportSections,
  opts?: { lastAiPrompt?: string; lastAudit?: TechnicalReportAuditResult | null }
): string {
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT last_ai_prompt, last_audit_json FROM solar_feasibility_report_drafts WHERE project_id = ?')
    .get(projectId) as { last_ai_prompt?: string; last_audit_json?: string } | undefined;

  const nextPrompt = opts?.lastAiPrompt !== undefined ? opts.lastAiPrompt : existing?.last_ai_prompt || '';
  const nextAudit =
    opts?.lastAudit !== undefined ? JSON.stringify(opts.lastAudit || {}) : existing?.last_audit_json || '{}';

  db.prepare(
    `INSERT INTO solar_feasibility_report_drafts
     (project_id, config_json, sections_json, last_ai_prompt, last_audit_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       config_json = excluded.config_json,
       sections_json = excluded.sections_json,
       last_ai_prompt = excluded.last_ai_prompt,
       last_audit_json = excluded.last_audit_json,
       updated_at = excluded.updated_at`
  ).run(projectId, JSON.stringify(config), JSON.stringify(sections), nextPrompt, nextAudit, now);
  return now;
}

export async function extractTextFromDocxBuffer(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const xmlNames = Object.keys(zip.files)
    .filter((n) => /^word\/(document|header\d+|footer\d+)\.xml$/i.test(n))
    .sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)));

  if (xmlNames.length === 0) {
    throw new Error('Could not find Word document XML content inside the uploaded .docx file.');
  }

  const parts: string[] = [];
  for (const name of xmlNames) {
    const xml = await zip.files[name].async('string');
    const txt = xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<w:tc\b[^>]*>/g, ' | ')
      .replace(/<w:tab\b[^>]*\/>/g, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (txt) parts.push(`[${name}]\n${txt}`);
  }
  return parts.join('\n\n').slice(0, 85000);
}

const REPORT_SECTIONS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    subtitle: { type: 'string' },
    revisionStatus: { type: 'string' },
    executiveSummary: { type: 'string' },
    principalFindings: { type: 'array', items: { type: 'string' } },
    recommendationBox: { type: 'string' },
    contractualBasis: { type: 'string' },
    scopeNarrative: { type: 'string' },
    basisOfInfo: { type: 'string' },
    methodologyOverview: { type: 'string' },
    packingDensityNote: { type: 'string' },
    tinShedPolicy: { type: 'string' },
    viabilityThresholdNote: { type: 'string' },
    hqCombinedBillingNote: { type: 'string' },
    dcAcCouplingNote: { type: 'string' },
    regulatoryNarrative: { type: 'string' },
    theoreticalLoadAssumptions: { type: 'string' },
    batteryIncentiveNarrative: { type: 'string' },
    structuralAssessmentNote: { type: 'string' },
    coastalCorrosionNote: { type: 'string' },
    yieldPerformanceNarrative: { type: 'string' },
    deemedGenerationNote: { type: 'string' },
    commercialBenchmarkNarrative: { type: 'string' },
    environmentalOutcomeNarrative: { type: 'string' },
    opexVsCapexNarrative: { type: 'string' },
    tenderPpaProvisions: { type: 'array', items: { type: 'string' } },
    acceleratedProgramme: { type: 'string' },
    findingsVerification: { type: 'string' },
    conclusion: { type: 'string' },
    disclaimer: { type: 'string' },
  },
  required: [
    'subtitle',
    'revisionStatus',
    'executiveSummary',
    'principalFindings',
    'recommendationBox',
    'contractualBasis',
    'scopeNarrative',
    'basisOfInfo',
    'methodologyOverview',
    'packingDensityNote',
    'tinShedPolicy',
    'viabilityThresholdNote',
    'hqCombinedBillingNote',
    'dcAcCouplingNote',
    'regulatoryNarrative',
    'theoreticalLoadAssumptions',
    'batteryIncentiveNarrative',
    'structuralAssessmentNote',
    'coastalCorrosionNote',
    'yieldPerformanceNarrative',
    'deemedGenerationNote',
    'commercialBenchmarkNarrative',
    'environmentalOutcomeNarrative',
    'opexVsCapexNarrative',
    'tenderPpaProvisions',
    'acceleratedProgramme',
    'findingsVerification',
    'conclusion',
    'disclaimer',
  ],
};

function buildProjectEngineeringContext(project: Project, summary: SolarProjectSummary, cfg: TechnicalReportConfig, policyRule?: SolarPolicyRule | null) {
  const a = summary.assumptions;
  const siteTop = [...summary.sites]
    .sort((x, y) => y.dcKwp - x.dcKwp)
    .slice(0, 12)
    .map((s) => `${s.site.site_name} (${s.division}): ${s.dcKwp.toFixed(1)} kWp DC / ${s.acKw} kW AC, ${s.buildings.length} bldg(s), TinShed=${s.hasTinShed ? 'Yes' : 'No'}, Verdict=${s.siteFeasibilityLabel}`);

  return {
    projectTitle: project.title,
    projectCode: project.project_code,
    solarType: project.solar_type,
    reportModel: cfg.reportModel,
    strictFlags: {
      includeBattery: cfg.includeBattery,
      includeCapexComparison: cfg.includeCapexComparison,
      includeTinShedPolicy: cfg.includeTinShedPolicy,
      includeCoastalCorrosion: cfg.includeCoastalCorrosion,
      includeFinancial25Yr: cfg.includeFinancial25Yr,
      includeAcceleratedSchedule: cfg.includeAcceleratedSchedule,
      hqCombinedBillingThresholdKw: cfg.hqCombinedBillingThresholdKw,
    },
    lockedEngineeringNumbers: {
      totalSites: summary.totalSites,
      totalBuildings: summary.totalBuildings,
      divisionsCount: summary.divisions.length,
      divisionsList: summary.divisions.map((d) => `${d.division} (${d.sitesCount} sites, ${d.dcKwp.toFixed(1)} kWp, ${d.sharePct}%)`),
      totalUsableAreaSqft: Number(summary.totalUsableAreaSqft.toFixed(2)),
      totalPanels: summary.totalPanels,
      panelSpec: `${a.panel_brand || 'Tier-1'} ${a.panel_model || ''} ${a.panel_watt}Wp (${a.panel_length_ft}ft x ${a.panel_width_in}in)`.trim(),
      totalDcKwp: Number(summary.totalDcKwp.toFixed(2)),
      totalAcKw: summary.totalAcKw,
      dcAcRatio: a.dc_ac_ratio,
      specificYieldKwhPerKwpYr: a.specific_yield,
      degradationPctPerYr: a.degradation_pct,
      year1GenKwh: summary.year1GenKwh,
      year1GenGwh: Number((summary.year1GenKwh / 1_000_000).toFixed(2)),
      year25GenKwh: summary.year25GenKwh,
      year1Co2Tonnes: Number(summary.year1Co2Tonnes.toFixed(1)),
      year25Co2Tonnes: Number(summary.year25Co2Tonnes.toFixed(1)),
      opexSitesCount: summary.opexSitesCount,
      clusteredSitesCount: summary.clusteredSitesCount,
      capexSuggestedSitesCount: summary.capexSitesCount,
      tinShedBuildingsCount: summary.tinShedBuildings,
      emsTotalUnits: summary.emsTotalUnits,
      emsTotalKw: summary.emsTotalKw,
      emsTotalKwh: summary.emsTotalKwh,
    },
    commercialConfig: {
      preparedFor: cfg.preparedFor,
      clientAddress: cfg.clientAddress,
      preparedBy: cfg.preparedBy,
      reportRef: cfg.reportRef,
      issueDate: cfg.issueDate,
      year1TariffBdt: cfg.year1TariffBdt,
      tariffStepBdtPer3Yr: cfg.tariffStepBdtPer3Yr,
      selfConsumptionPct: cfg.selfConsumptionPct,
      exportPct: cfg.exportPct,
      exportIncentiveRateBdt: cfg.exportIncentiveRateBdt,
      discountRatePct: cfg.discountRatePct,
      targetCodDeadline: cfg.targetCodDeadline,
      bercWeightedAvgTariffBdt: policyRule?.berc_avg_retail_tariff_bdt ?? 10.63,
      policyVersion: policyRule?.version || 'NEM-2025.12',
    },
    sampleSitesTop: siteTop,
  };
}

export async function generateTechnicalReportWithAi(params: {
  project: Project;
  summary: SolarProjectSummary;
  config: TechnicalReportConfig;
  policyRule?: SolarPolicyRule | null;
  learnedRules: LearnedReportStyleItem[];
}): Promise<TechnicalReportSections> {
  const { project, summary, config, policyRule, learnedRules } = params;
  const baseline = buildBaselineReportSections(project, summary, config, policyRule);
  const ctx = buildProjectEngineeringContext(project, summary, config, policyRule);

  const learnedText =
    learnedRules.length > 0
      ? learnedRules
          .map((r, idx) => `${idx + 1}. [${r.rule_category}] ${r.rule_title}: ${r.rule_instruction}`)
          .join('\n')
      : 'None saved yet.';

  const authorOrg = config.companyName || config.preparedBy || FILE_AUTHOR_METADATA;
  const systemInstruction = `You are writing on behalf of the human engineering team (${config.authorTeamName || 'Solar Engineering & Advisory Team'}) at ${authorOrg}, preparing an executive, Ministry-grade Technical Feasibility Report in Bangladesh.
STRICT NON-NEGOTIABLE RULES:
1. HUMAN AUTHORSHIP ONLY: Write strictly in the authoritative voice of ${authorOrg}'s engineering consultants ("we", "our engineering team", "${authorOrg}"). NEVER mention "Office Management", "software", "app", "AI", "generated automatically", "language model", or any internal system name anywhere in the report text!
1b. STRICT COMPANY NAME ONLY: Even if ${authorOrg} is configured internally as an external or partner entity, NEVER write "JV", "Joint Venture", "partner company", or any internal relationship tag anywhere in the report. Present ${authorOrg} strictly under its own name!
2. NEVER alter or invent engineering numbers. Use the exact lockedEngineeringNumbers provided (sites=${summary.totalSites}, buildings=${summary.totalBuildings}, panels=${summary.totalPanels}, DC=${summary.totalDcKwp.toFixed(2)} kWp, AC=${summary.totalAcKw} kW, Year-1=${summary.year1GenKwh} kWh).
3. STRICT SCOPE ENFORCEMENT:
   - If strictFlags.includeBattery is FALSE: set "batteryIncentiveNarrative" to "" (empty string) AND DO NOT mention battery sizing, EMS cabinets, BESS, or the Tk ${config.exportIncentiveRateBdt.toFixed(2)}/kWh battery incentive in ANY field!
   - If strictFlags.includeCapexComparison is FALSE and reportModel === "OPEX_ONLY": set "opexVsCapexNarrative" to "" (empty string) AND DO NOT discuss CAPEX ownership or CAPEX upfront investment comparison anywhere!
   - If reportModel === "CAPEX_ONLY": write strictly for direct EPC / client-owned CAPEX procurement (no OPEX PPA lock-in, investor ownership, or lease obligations).
   - If strictFlags.includeTinShedPolicy is FALSE: set "tinShedPolicy" to "".
   - If strictFlags.includeCoastalCorrosion is FALSE: set "coastalCorrosionNote" to "".
   - If strictFlags.includeAcceleratedSchedule is FALSE: set "acceleratedProgramme" to "".
   - If strictFlags.hqCombinedBillingThresholdKw is NULL or <= 0: set "hqCombinedBillingNote" to "" (empty string) AND DO NOT mention Head Office / HQ combined billing anywhere!
   - If strictFlags.hqCombinedBillingThresholdKw is a positive number (say N kWp): write a crisp, authoritative "hqCombinedBillingNote" stating positively that facilities below N kWp can also become OPEX-feasible if electricity billing and settlement across all sites are consolidated through the client's Head Office (HQ) centralized billing framework.
3c. WHOLE-PROJECT FEASIBILITY CLASSIFICATION: Always account for the complete surveyed portfolio (${summary.totalSites} evaluated sites: ${summary.opexSitesCount + summary.clusteredSitesCount} OPEX feasible including ${summary.clusteredSitesCount} under Special Consideration <${summary.assumptions.opex_threshold_kwp} kWp, and ${summary.capexSitesCount} CAPEX recommended where OPEX is not commercially viable). Present Special Consideration and CAPEX recommendations constructively and positively for the client.
4. Apply ALL Learned Style & Clause Rules below if relevant:
${learnedText}
5. Write crisp, authoritative, boardroom/Ministry-ready English prose suitable for an official human-prepared consulting deliverable.`;

  const prompt = `Generate all structured sections for this Technical Feasibility Report.
PROJECT DATA & PARAMETERS:
${JSON.stringify(ctx, null, 2)}

USER CUSTOM INSTRUCTIONS FOR THIS REPORT:
${config.customInstructions || 'Standard professional technical feasibility issue.'}

BASELINE REFERENCE STRUCTURE (refine, elevate, and customize to project scope & learned rules without breaking numeric accuracy):
${JSON.stringify(baseline, null, 2)}`;

  const rawText = await runReportInteraction({
    input: prompt,
    system_instruction: systemInstruction,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: REPORT_SECTIONS_JSON_SCHEMA,
    },
    label: 'Generate Technical Feasibility Report',
  });

  const parsed = JSON.parse(rawText || '{}');
  const normalized = normalizeReportSections(parsed, baseline);

  // Enforce strict scope guards deterministically on output too
  if (!config.includeBattery) normalized.batteryIncentiveNarrative = '';
  if (!config.includeCapexComparison && config.reportModel === 'OPEX_ONLY') normalized.opexVsCapexNarrative = '';
  if (!config.includeTinShedPolicy) normalized.tinShedPolicy = '';
  if (!config.includeCoastalCorrosion) normalized.coastalCorrosionNote = '';
  if (!config.includeAcceleratedSchedule) normalized.acceleratedProgramme = '';
  if (!config.hqCombinedBillingThresholdKw || config.hqCombinedBillingThresholdKw <= 0) {
    normalized.hqCombinedBillingNote = '';
  }

  return normalized;
}

export async function applyAiReportCorrection(params: {
  project: Project;
  summary: SolarProjectSummary;
  currentConfig: TechnicalReportConfig;
  currentSections: TechnicalReportSections;
  instruction: string;
  policyRule?: SolarPolicyRule | null;
  learnedRules: LearnedReportStyleItem[];
}): Promise<{
  config: TechnicalReportConfig;
  sections: TechnicalReportSections;
  changeSummary: string;
}> {
  const { project, summary, currentConfig, currentSections, instruction, policyRule, learnedRules } = params;
  const ctx = buildProjectEngineeringContext(project, summary, currentConfig, policyRule);

  const schema = {
    type: 'object',
    properties: {
      changeSummary: { type: 'string' },
      configPatch: {
        type: 'object',
        properties: {
          reportModel: { type: 'string', enum: ['OPEX_ONLY', 'OPEX_CAPEX_COMPARISON', 'CAPEX_ONLY', 'HYBRID_BATTERY'] },
          includeBattery: { type: 'boolean' },
          includeCapexComparison: { type: 'boolean' },
          includeTinShedPolicy: { type: 'boolean' },
          includeCoastalCorrosion: { type: 'boolean' },
          includeFinancial25Yr: { type: 'boolean' },
          includeAcceleratedSchedule: { type: 'boolean' },
          hqCombinedBillingThresholdKw: { type: ['number', 'null'] },
          year1TariffBdt: { type: 'number' },
          selfConsumptionPct: { type: 'number' },
          exportIncentiveRateBdt: { type: 'number' },
          targetCodDeadline: { type: 'string' },
          reportRef: { type: 'string' },
        },
      },
      sections: REPORT_SECTIONS_JSON_SCHEMA,
    },
    required: ['changeSummary', 'configPatch', 'sections'],
  };

  const authorOrg = currentConfig.companyName || currentConfig.preparedBy.split(',')[0] || currentConfig.authorTeamName || 'our engineering team';
  const systemInstruction = `You are a Senior Solar Feasibility Report Editor working on behalf of ${authorOrg}.
The user may give instructions in English or Banglish/Bengali (for example: "Battery bad dao" = set includeBattery=false and remove ALL battery/EMS/10.50 mentions; "Only OPEX rakho" = set reportModel="OPEX_ONLY", includeBattery=false, includeCapexComparison=false and remove CAPEX comparison; "50 kw er niche HQ bill likho" = set hqCombinedBillingThresholdKw=50 and populate hqCombinedBillingNote cleanly; "HQ combined bill bad dao" = set hqCombinedBillingThresholdKw=null and clear hqCombinedBillingNote; "Tariff 9.50 koro" = update year1TariffBdt to 9.5 and update tariff mentions).
NEVER change locked survey engineering numbers (${summary.totalSites} sites, ${summary.totalDcKwp.toFixed(2)} kWp DC, ${summary.totalAcKw} kW AC, ${summary.totalPanels} panels).
Write strictly in a human engineering team voice for ${authorOrg}. NEVER mention "Office Management", "software", "app", "AI", "generated automatically", "JV", "Joint Venture", or any internal system name anywhere in the report text. Always use strictly ${authorOrg}'s own name.
Preserve unaffected sections cleanly while accurately executing the requested correction across ALL affected sections.
Active learned style rules: ${learnedRules.map((r) => `${r.rule_title}: ${r.rule_instruction}`).join(' | ') || 'None'}.`;

  const prompt = `USER CORRECTION REQUEST:
"${instruction}"

CURRENT CONFIG:
${JSON.stringify(currentConfig, null, 2)}

LOCKED ENGINEERING NUMBERS:
${JSON.stringify(ctx.lockedEngineeringNumbers, null, 2)}

CURRENT SECTIONS:
${JSON.stringify(currentSections, null, 2)}

Apply the correction and return updated configPatch, updated sections, and a concise 1-2 sentence changeSummary.`;

  const rawText = await runReportInteraction({
    input: prompt,
    system_instruction: systemInstruction,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
    label: 'Apply AI Report Correction',
  });

  const parsed = JSON.parse(rawText || '{}');
  const nextConfig = normalizeReportConfig({ ...currentConfig, ...(parsed.configPatch || {}) }, currentConfig);
  const nextSections = normalizeReportSections(parsed.sections, currentSections);

  if (!nextConfig.includeBattery) nextSections.batteryIncentiveNarrative = '';
  if (!nextConfig.includeCapexComparison && nextConfig.reportModel === 'OPEX_ONLY') nextSections.opexVsCapexNarrative = '';
  if (!nextConfig.includeTinShedPolicy) nextSections.tinShedPolicy = '';
  if (!nextConfig.includeCoastalCorrosion) nextSections.coastalCorrosionNote = '';
  if (!nextConfig.includeAcceleratedSchedule) nextSections.acceleratedProgramme = '';
  if (!nextConfig.hqCombinedBillingThresholdKw || nextConfig.hqCombinedBillingThresholdKw <= 0) {
    nextSections.hqCombinedBillingNote = '';
  }

  return {
    config: nextConfig,
    sections: nextSections,
    changeSummary: String(parsed.changeSummary || 'Applied requested report revisions.'),
  };
}

export async function auditAndLearnFromFinalReport(params: {
  project: Project;
  summary: SolarProjectSummary;
  currentConfig: TechnicalReportConfig;
  currentSections: TechnicalReportSections;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  existingRules: LearnedReportStyleItem[];
}): Promise<{
  audit: TechnicalReportAuditResult;
  extractedRules: Array<{
    ruleCategory: string;
    ruleTitle: string;
    ruleInstruction: string;
    confidence: number;
  }>;
}> {
  const { project, summary, currentConfig, currentSections, fileBuffer, fileName, mimeType, existingRules } = params;
  const isPdf = /\.pdf$/i.test(fileName) || mimeType.toLowerCase().includes('pdf');
  const isDocx = /\.docx$/i.test(fileName) || mimeType.toLowerCase().includes('wordprocessingml');

  let docxText = '';
  if (isDocx) {
    docxText = await extractTextFromDocxBuffer(fileBuffer);
  } else if (!isPdf) {
    throw new Error('Please upload a .docx (Microsoft Word) or .pdf final feasibility report.');
  }

  const schema = {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['verified', 'warnings', 'needs_revision'] },
      score: { type: 'number' },
      summary: { type: 'string' },
      metricsCheck: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            expectedValue: { type: 'string' },
            foundValue: { type: 'string' },
            status: { type: 'string', enum: ['match', 'mismatch', 'missing'] },
          },
          required: ['label', 'expectedValue', 'foundValue', 'status'],
        },
      },
      issues: { type: 'array', items: { type: 'string' } },
      strengths: { type: 'array', items: { type: 'string' } },
      extractedRules: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ruleCategory: {
              type: 'string',
              enum: ['structure', 'tone', 'commercial', 'technical', 'regulatory', 'disclaimer'],
            },
            ruleTitle: { type: 'string' },
            ruleInstruction: { type: 'string' },
            confidence: { type: 'number' },
          },
          required: ['ruleCategory', 'ruleTitle', 'ruleInstruction', 'confidence'],
        },
      },
    },
    required: ['verdict', 'score', 'summary', 'metricsCheck', 'issues', 'strengths', 'extractedRules'],
  };

  const systemInstruction = `You are a Principal Solar Technical Reviewer & Adaptive Report Style Learner.
Analyze the uploaded FINAL Technical Feasibility Report against the authoritative project numbers and scope configuration.
TASKS:
1. AUDIT:
   - Verify whether portfolio DC kWp (${summary.totalDcKwp.toFixed(2)}), AC kW (${summary.totalAcKw}), Sites (${summary.totalSites}), Panel Count (${summary.totalPanels}), and Year-1 Generation (${summary.year1GenKwh} kWh) match the uploaded report.
   - Check scope consistency: if includeBattery=false, flag any stray battery/EMS/Tk 10.50 sections; if reportModel=OPEX_ONLY and includeCapexComparison=false, flag stray CAPEX comparisons.
   - Check structural essentials: Document Control table, Executive Summary, Conditional Tin-Shed note, Net Metering 2025 compliance, Signature block, and Disclaimer.
2. LEARN FOR FUTURE REPORTS:
   - Compare how the user edited or formatted this Final Report vs our baseline draft.
   - Extract 2 to 5 concrete, reusable writing style rules, structural preferences, clause formulations, or tone improvements (ruleCategory, ruleTitle, ruleInstruction) so future engineering advisory drafts apply these standards without copying project-specific site names or client names.
   - Avoid duplicating rules already present in existingRules.`;

  const promptText = `FILE NAME: ${fileName}
PROJECT: ${project.title}
AUTHORITATIVE PROJECT METRICS:
- Sites: ${summary.totalSites}, Buildings: ${summary.totalBuildings}
- Total Panels: ${summary.totalPanels} (${summary.assumptions.panel_watt}W)
- Cumulative DC: ${summary.totalDcKwp.toFixed(2)} kWp
- Indicative AC: ${summary.totalAcKw} kW
- Year-1 Generation: ${summary.year1GenKwh} kWh (${(summary.year1GenKwh / 1_000_000).toFixed(2)} GWh)

EXPECTED REPORT CONFIG:
${JSON.stringify(
    {
      reportModel: currentConfig.reportModel,
      includeBattery: currentConfig.includeBattery,
      includeCapexComparison: currentConfig.includeCapexComparison,
      year1TariffBdt: currentConfig.year1TariffBdt,
      preparedFor: currentConfig.preparedFor,
      reportRef: currentConfig.reportRef,
    },
    null,
    2
  )}

OUR PREVIOUS DRAFT EXCERPT (for comparison to learn user's manual edits):
Executive Summary: ${currentSections.executiveSummary}
Conclusion: ${currentSections.conclusion}

EXISTING LEARNED RULES (avoid duplicates):
${existingRules.map((r) => `- ${r.rule_title}`).join('\n') || 'None'}

${docxText ? `UPLOADED DOCX FULL EXTRACTED TEXT:\n${docxText}` : 'See attached PDF document.'}`;

  const inputPayload = isPdf
    ? [
        {
          type: 'document',
          mime_type: 'application/pdf',
          data: fileBuffer.toString('base64'),
        },
        {
          type: 'text',
          text: promptText,
        },
      ]
    : promptText;

  const rawText = await runReportInteraction({
    input: inputPayload,
    system_instruction: systemInstruction,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
    label: 'Audit & Learn Final Feasibility Report',
  });

  const parsed = JSON.parse(rawText || '{}');
  const extractedRules = Array.isArray(parsed.extractedRules)
    ? parsed.extractedRules
        .map((r: any) => ({
          ruleCategory: String(r.ruleCategory || 'style'),
          ruleTitle: String(r.ruleTitle || '').trim(),
          ruleInstruction: String(r.ruleInstruction || '').trim(),
          confidence: Number(r.confidence || 90),
        }))
        .filter((r: any) => r.ruleTitle && r.ruleInstruction)
        .slice(0, 6)
    : [];

  const audit: TechnicalReportAuditResult = {
    verdict:
      parsed.verdict === 'verified' || parsed.verdict === 'warnings' || parsed.verdict === 'needs_revision'
        ? parsed.verdict
        : 'warnings',
    score: Math.min(100, Math.max(0, Math.round(Number(parsed.score ?? 85)))),
    summary: String(parsed.summary || 'Audit completed.'),
    metricsCheck: Array.isArray(parsed.metricsCheck) ? parsed.metricsCheck : [],
    issues: Array.isArray(parsed.issues) ? parsed.issues.map(String) : [],
    strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
    learnedRulesExtractedCount: extractedRules.length,
  };

  return { audit, extractedRules };
}
