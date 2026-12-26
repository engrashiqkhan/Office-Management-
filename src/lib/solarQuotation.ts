import type {
  Company,
  SolarProductCatalogItem,
  SolarQuotation,
  SolarQuotationCompanySnapshot,
  SolarQuotationLineItem,
  SolarQuotationMode,
  SolarQuotationOption,
  SolarQuotationOptionalItem,
  SolarQuotationPackage,
  SolarQuotationTerms,
  SolarQuotationWarning,
  SolarTaxSroRule,
} from '../types/office.ts';

// ---------- DEFAULT BANGLADESH SOLAR TAX / VAT / DUTY SRO BASELINE ----------

export const DEFAULT_SOLAR_TAX_SRO: Omit<SolarTaxSroRule, 'id'> = {
  sro_key: 'bd_solar_tax_sro_active',
  sro_no: 'NBR Renewable Energy Baseline (Update via Online Check)',
  title: 'Bangladesh Solar Equipment Import Duty, VAT & AIT Reference',
  effective_date: '2026-07-01',
  hs_codes: '8541.43 (PV Modules), 8504.40 (Solar Inverters), 8507.60 (Li-Ion Battery Storage)',
  govt_duty_exempted_pct: 2,
  commercial_duty_pct: 68,
  local_supply_vat_pct: 7.5,
  service_install_vat_pct: 15,
  ait_pct: 5,
  summary_points_json: JSON.stringify([
    'Customs duty on foreign imports applies ONLY to Dutiable Value (Equipment + Freight); Foreign Installation Service is excluded from customs duty.',
    'Govt./Project duty-exempted clearance vs regular commercial import clearance are shown side-by-side when Foreign Part is included.',
    'Verify the latest NBR Finance Act / SRO amendment before issuing binding quotations; every issued quotation locks its own rate snapshot.',
    'BDT equivalent of USD foreign items moves with the L/C opening / payment exchange rate; Local BDT items remain fixed.',
  ]),
  sources_json: JSON.stringify([
    { title: 'National Board of Revenue (NBR) — Customs & SRO', url: 'https://nbr.gov.bd' },
    { title: 'SREDA — Renewable Energy Policy', url: 'https://sreda.gov.bd' },
  ]),
  last_checked_at: null,
  last_updated_at: new Date().toISOString(),
  auto_check_enabled: 1,
  check_status: 'current',
  last_amendment_note: 'Baseline reference seeded. Click "Check Latest SRO Online" to refresh against current NBR Finance Act / SRO.',
};

// ---------- OPTIONAL / "IF REQUIRED" PRE-SITE-VISIT PRESETS ----------

export interface OptionalItemPreset {
  category: string;
  description: string;
  brand_origin: string;
  unit: string;
  remarks: string;
}

export const OPTIONAL_ITEM_PRESETS: OptionalItemPreset[] = [
  {
    category: 'Lightning Protection',
    description: 'Lightning Arrester (ESE / Conventional Air Terminal) with Mast, Down Conductor & Accessories',
    brand_origin: 'France / Turkey / Equivalent',
    unit: 'Set',
    remarks: 'If not already installed at site — subject to physical site visit verification.',
  },
  {
    category: 'Earthing & Grounding',
    description: 'Dedicated Solar Earthing Pit (Copper Rod / Chemical Backfill), Chamber & Copper Strip / Cable',
    brand_origin: 'Local / Copper',
    unit: 'Set',
    remarks: 'Separate earthing for DC, AC & Lightning Protection if existing earthing resistance > 2 Ohm.',
  },
  {
    category: 'Surge Protection (SPD)',
    description: 'AC / DC Surge Protection Device (Type 1+2) with Enclosure & Fuse/MCB',
    brand_origin: 'Germany / Europe / Equivalent',
    unit: 'Set',
    remarks: 'Recommended to keep inverter & battery warranty valid.',
  },
  {
    category: 'Roof Civil & Waterproofing',
    description: 'Roof Waterproofing / Chemical Treatment & Structural Reinforcement (if weak slab)',
    brand_origin: 'Local',
    unit: 'Sq.ft',
    remarks: 'Quoted at actual if required after structural site inspection.',
  },
  {
    category: 'Safety & O&M Access',
    description: 'Roof Perimeter Safety Lifeline, Walkway, Access Ladder / Cage & Fencing',
    brand_origin: 'Local (GI / MS)',
    unit: 'Lot',
    remarks: 'Optional safety compliance upgrade if site lacks safe roof access.',
  },
  {
    category: 'Module Cleaning System',
    description: 'Water Pipeline, Booster Pump & Hose Points for Solar Panel Cleaning',
    brand_origin: 'Local (uPVC / CPVC)',
    unit: 'Lot',
    remarks: 'If no rooftop water tap is available near the array.',
  },
  {
    category: 'Utility & Net Metering',
    description: 'Bi-Directional Net Meter, CT/PT, Utility Approval & Substation Modification Fee',
    brand_origin: 'Utility / Client Scope',
    unit: 'Lot',
    remarks: 'Utility statutory fees payable at actual by Client.',
  },
  {
    category: 'Substation / Transformer',
    description: 'Step-Up / Isolation Transformer or HT/LT Switchgear Upgradation (if required)',
    brand_origin: 'Local / Equivalent',
    unit: 'Set',
    remarks: 'Applicable only if existing substation capacity/voltage ratio requires upgrade.',
  },
];

// ---------- NUMBER FORMATTING (BD / INDIAN GROUPING) & AMOUNT IN WORDS ----------

export function formatBDNumber(value: number, decimals = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const fixed = abs.toFixed(decimals);
  const [intPart, decPart] = fixed.split('.');
  let formattedInt = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    formattedInt = `${rest},${last3}`;
  }
  return `${neg ? '-' : ''}${formattedInt}${decPart !== undefined ? `.${decPart}` : ''}`;
}

export function formatBDT(value: number, decimals = 0): string {
  return `BDT ${formatBDNumber(value, decimals)}`;
}

export function formatUSD(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `USD ${safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]}-${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  if (n === 0) return '';
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) parts.push(twoDigitsToWords(r));
  return parts.join(' ');
}

/**
 * Converts a BDT amount to Bangladeshi / South Asian wording:
 * e.g. 9085542 -> "Ninety Lac Eighty-Five Thousand Five Hundred Forty-Two Taka Only."
 */
export function amountToWordsBD(amount: number, currencySuffix = 'Taka Only.'): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  if (rounded <= 0) return `Zero ${currencySuffix}`;

  const crore = Math.floor(rounded / 10000000);
  const remAfterCrore = rounded % 10000000;
  const lac = Math.floor(remAfterCrore / 100000);
  const remAfterLac = remAfterCrore % 100000;
  const thousand = Math.floor(remAfterLac / 1000);
  const hundred = remAfterLac % 1000;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${crore >= 100 ? amountToWordsBD(crore, '').trim() : threeDigitsToWords(crore)} Crore`);
  if (lac > 0) parts.push(`${twoDigitsToWords(lac)} Lac`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(threeDigitsToWords(hundred));

  return `${parts.join(' ').replace(/\s+/g, ' ').trim()} ${currencySuffix}`.trim();
}

// ---------- SAFE JSON HELPERS ----------

export function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeProductKey(name: string, brandOrigin = ''): string {
  const cleanName = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const cleanBrand = String(brandOrigin || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${cleanName}||${cleanBrand}`;
}

export function companyToSnapshot(company: Company | null | undefined): SolarQuotationCompanySnapshot {
  if (!company) {
    return {
      company_id: null,
      name: '',
      company_type: '',
      address: '',
      phone: '',
      email: '',
      tin: '',
      bin: '',
      signatory_name: '',
      signatory_designation: 'Authorized Signatory',
      signatory_cell: '',
    };
  }
  return {
    company_id: company.id,
    name: company.name || '',
    company_type: company.company_type || '',
    address: company.address || '',
    phone: company.contact_number || '',
    email: company.email || '',
    tin: company.etin || '',
    bin: company.bin || '',
    signatory_name: company.contact_person || company.proprietor_name || '',
    signatory_designation: company.proprietor_name && company.proprietor_name === company.contact_person
      ? 'Proprietor / Managing Director'
      : 'Authorized Signatory',
    signatory_cell: company.contact_number || '',
  };
}

// ---------- DEFAULT 13-CLAUSE T&C BUILDER ----------

export function buildDefaultTermsAndConditions(
  mode: SolarQuotationMode,
  isGovt = true,
  opts?: {
    taxMode?: 'exclusive' | 'inclusive' | 'custom';
    equipmentVatPct?: number;
    serviceVatPct?: number;
    aitPct?: number;
    hasForeign?: boolean;
    hasBattery?: boolean;
    clientScopeItems?: string[];
  }
): SolarQuotationTerms {
  const taxMode = opts?.taxMode || 'exclusive';
  const hasForeign = opts?.hasForeign ?? mode !== 'local_packages';
  const hasBattery = opts?.hasBattery ?? mode !== 'local_packages';
  const clientScopeNote =
    opts?.clientScopeItems && opts.clientScopeItems.length > 0
      ? ` ${opts.clientScopeItems.join(', ')} ${opts.clientScopeItems.length > 1 ? 'are' : 'is'} in the Client's scope.`
      : '';

  let taxesClause =
    'The above prices are exclusive of VAT, Tax & AIT. VAT & Tax, as applicable under prevailing NBR SRO/Finance Act, shall be borne by the client / added extra at actual.';
  if (taxMode === 'inclusive') {
    taxesClause =
      'The above prices are inclusive of applicable VAT & AIT as per prevailing Bangladesh NBR rules. Any future statutory change in VAT/AIT/Duty rates shall be adjusted at actual.';
  } else if (taxMode === 'custom') {
    taxesClause = `Taxes are calculated separately in the summary: Equipment/Supply VAT @${opts?.equipmentVatPct ?? 7.5}%, Installation/Service VAT @${opts?.serviceVatPct ?? 15}%, and AIT @${opts?.aitPct ?? 5}%. Any future statutory revision shall be adjusted at actual.`;
  }

  return {
    validity_days: mode === 'foreign_local' ? 10 : 15,
    validity_note: hasForeign
      ? 'This validity applies to the quoted USD amount of the Foreign Part; its BDT equivalent and applicable import duty remain linked to the exchange rate and clearance mechanism prevailing on the date of L/C opening / payment.'
      : 'Prices are subject to revision upon expiry of the validity period.',
    work_duration_text:
      'Estimated work duration is 4 (Four) months from the date of commencement, subject to site readiness. Any delay arising from site conditions beyond our control shall extend the timeline accordingly.',
    delivery_foreign_text: hasForeign
      ? 'Foreign Part shall arrive in Bangladesh within 60–90 (sixty to ninety) days from the date of L/C opening. The Local Part shall be delivered to site in coordination with the Foreign Part arrival for synchronized installation.'
      : 'If any Foreign Part is required for this project, the delivery lead time shall be 90–120 (ninety to one hundred twenty) days from the date of confirmed Work Order.',
    delivery_local_text:
      mode === 'local_packages'
        ? 'Full delivery of materials shall be completed within 30–90 (Thirty to Ninety) days of a confirmed Work Order, keeping a safety margin for possible material shortage/lead-time in the local market.'
        : 'Full delivery of Local Part shall be completed within 15–30 (fifteen to thirty) days of a confirmed Work Order, keeping a safety margin for possible material shortage/lead-time in the local market.',
    delivery_force_note:
      'Any delay in shipment, freight, or customs clearance of imported components arising from causes beyond our reasonable control (manufacturer lead time, shipping schedule, port/customs delay) shall not be construed as a delay attributable to the Supplier, and no penalty or liability shall apply.',
    taxes_clause: taxesClause,
    currency_clause: hasForeign
      ? 'Local Part prices are in BDT (Bangladeshi Taka). Foreign Part prices are in USD; BDT equivalent shall be calculated at the exchange rate prevailing on the date of L/C opening / payment.'
      : 'All prices are quoted in BDT (Bangladeshi Taka).',
    scope_billing_clause:
      'This quotation covers only the items/works mentioned herein. Any additional work, optional items (if required after site visit), or items not specified shall be executed and billed separately upon mutual agreement. Variable items such as cable, pipe, etc., if required beyond quoted quantity, shall be billed at actual.',
    client_responsibility_clause:
      `The client shall ensure uninterrupted power and water supply, safe site access, and necessary safety clearance during installation.${clientScopeNote}`,
    force_majeure_clause:
      'Neither party shall be held liable for any delay or failure in performance resulting from causes beyond its reasonable control, including but not limited to natural disaster, strike, government restriction, import/shipping disruption, or similar events.',
    governing_law_type: isGovt ? 'govt_ppr' : 'private_commercial',
    governing_law_clause: isGovt
      ? 'This quotation and any resulting Work Order shall be governed by the Public Procurement Rules 2008 (PPR-2008) and the prevailing laws of Bangladesh. Any dispute shall first be settled amicably; failing which, through arbitration as per the Arbitration Act 2001.'
      : 'This quotation and any resulting Work Order shall be governed by the prevailing laws of Bangladesh. Any dispute shall first be settled amicably; failing which, through arbitration in Dhaka under the Arbitration Act 2001.',
    training_clause:
      'Free Operation & Maintenance (O&M) training shall be provided to the Purchaser’s technical staff upon successful completion of commissioning.',
    payment_foreign_text: hasForeign
      ? '100% of the Dutiable Value (Equipment + Freight) shall be paid via irrevocable L/C along with the Work Order. Installation Cost (Foreign Part, service) shall be paid in Cash USD or BDT equivalent via Pay Order / Bank Draft / Account Payee Cheque / Cash. Customs duty becomes payable immediately on arrival of goods at port, prior to clearance. Extra C&F, port demurrage, or storage rent beyond normal clearance period shall be borne by the client at actual.'
      : '',
    payment_local_milestones: [
      { label: 'Along with technically/commercially clear Work Order', pct: 60 },
      { label: 'After product delivery at site', pct: 30 },
      { label: 'After satisfactory installation & commissioning', pct: 10 },
    ],
    warranty_inverter_years: mode === 'local_packages' ? 5 : 3,
    warranty_battery_years: hasBattery ? 5 : 0,
    warranty_panel_years: 25,
    warranty_extra_text: '',
    warranty_void_conditions: [
      'Installation, relocation, repair, or servicing carried out by any personnel not authorized by the Supplier;',
      'Physical damage due to accident, fire, flood, lightning, or other natural calamity;',
      'Operation beyond the rated voltage/current/temperature or use of the equipment beyond its designed specification;',
      'Unauthorized modification, tampering, or opening of the Battery/BMS/Inverter enclosure;',
      'Damage caused by unstable or unearthed client-side power supply, poor grounding, or absence of surge/lightning protection;',
      'Failure to follow the maintenance schedule/guidelines provided by the manufacturer/Supplier;',
      'Consumable or wear-and-tear parts (fuses, connectors, seals, etc.) are not covered under warranty;',
      'Use of the system for any purpose other than that for which it was designed and supplied.',
    ],
    after_sales_clause:
      'Our maintenance team consists of experienced graduate electrical engineers and trained technicians, well equipped with the required tools and available even at short notice.',
    extra_notes: '',
  };
}

// ---------- CALCULATION ENGINE (ALL 3 MODES) ----------

export interface ComputedTaxBreakdown {
  equipmentVatBdt: number;
  serviceVatBdt: number;
  aitBdt: number;
  totalTaxBdt: number;
}

export interface ComputedOptionTotals {
  optionId: string;
  code: string;
  title: string;
  pvCapacityKwp: number;
  includeForeign: boolean;
  foreignDutiableUsd: number;
  foreignServiceUsd: number;
  foreignTotalUsd: number;
  foreignDutiableBdt: number;
  foreignServiceBdt: number;
  foreignTotalBdt: number;
  govtDutyBdt: number;
  commercialDutyBdt: number;
  localTotalBdt: number;
  baseGovtExclTaxBdt: number;
  baseCommercialExclTaxBdt: number;
  taxGovt: ComputedTaxBreakdown;
  taxCommercial: ComputedTaxBreakdown;
  grandTotalGovtBdt: number;
  grandTotalCommercialBdt: number;
  costPerKwGovtBdt: number;
  costPerWattGovtBdt: number;
  costPerKwCommercialBdt: number;
  costPerWattCommercialBdt: number;
  wordsGovt: string;
  wordsCommercial: string;
}

export interface ComputedPackageRow {
  packageId: string;
  code: string;
  name: string;
  rateBdtPerWp: number;
  capacityKwp: number;
  capacityWp: number;
  baseTotalBdt: number;
  tax: ComputedTaxBreakdown;
  grandTotalBdt: number;
  words: string;
}

export interface ComputedQuotationSummary {
  optionTotals: ComputedOptionTotals[];
  packageRows: ComputedPackageRow[];
  optionalSubtotalBdt: number;
  optionalCount: number;
  headlineTotalBdt: number;
  hasAnyForeign: boolean;
  hasAnyClientScope: boolean;
  clientScopeItems: string[];
  localPaymentTotalPct: number;
}

export function lineItemTotal(item: SolarQuotationLineItem): number {
  if (item.price_flag !== 'normal') return 0;
  const qty = Number(item.qty);
  const price = Number(item.unit_price);
  if (!Number.isFinite(qty) || !Number.isFinite(price)) return 0;
  return qty * price;
}

function calcTaxBreakdown(
  equipmentBaseBdt: number,
  serviceBaseBdt: number,
  taxMode: 'exclusive' | 'inclusive' | 'custom',
  eqVatPct: number,
  srvVatPct: number,
  aitPct: number
): ComputedTaxBreakdown {
  if (taxMode !== 'custom') {
    return { equipmentVatBdt: 0, serviceVatBdt: 0, aitBdt: 0, totalTaxBdt: 0 };
  }
  const equipmentVatBdt = Math.max(0, equipmentBaseBdt) * (Math.max(0, eqVatPct) / 100);
  const serviceVatBdt = Math.max(0, serviceBaseBdt) * (Math.max(0, srvVatPct) / 100);
  const aitBdt = Math.max(0, equipmentBaseBdt + serviceBaseBdt) * (Math.max(0, aitPct) / 100);
  return {
    equipmentVatBdt,
    serviceVatBdt,
    aitBdt,
    totalTaxBdt: equipmentVatBdt + serviceVatBdt + aitBdt,
  };
}

export function computeQuotationSummary(params: {
  mode: SolarQuotationMode;
  capacityKwp: number;
  fxRateUsdBdt: number;
  govtDutyPct: number;
  commercialDutyPct: number;
  taxMode: 'exclusive' | 'inclusive' | 'custom';
  equipmentVatPct: number;
  serviceVatPct: number;
  aitPct: number;
  options: SolarQuotationOption[];
  packages: SolarQuotationPackage[];
  optionalItems: SolarQuotationOptionalItem[];
  paymentLocalMilestones?: Array<{ label: string; pct: number }>;
}): ComputedQuotationSummary {
  const fx = Number.isFinite(params.fxRateUsdBdt) && params.fxRateUsdBdt > 0 ? params.fxRateUsdBdt : 125;
  const govtPct = Number.isFinite(params.govtDutyPct) ? Math.max(0, params.govtDutyPct) : 2;
  const commPct = Number.isFinite(params.commercialDutyPct) ? Math.max(0, params.commercialDutyPct) : 68;
  const globalCapKwp = Number.isFinite(params.capacityKwp) && params.capacityKwp > 0 ? params.capacityKwp : 0;

  let hasAnyForeign = false;
  const clientScopeSet = new Set<string>();

  const optionTotals: ComputedOptionTotals[] = (params.options || []).map((opt) => {
    let foreignDutiableUsd = 0;
    let foreignServiceUsd = 0;
    let localTotalBdt = 0;
    let localServiceBdt = 0;

    for (const item of opt.items || []) {
      if (item.price_flag === 'client_scope') {
        clientScopeSet.add(item.description.trim());
        continue;
      }
      const tot = lineItemTotal(item);
      if (item.part === 'foreign_dutiable') {
        foreignDutiableUsd += tot;
      } else if (item.part === 'foreign_service') {
        foreignServiceUsd += tot;
      } else {
        localTotalBdt += tot;
        const lower = `${item.description} ${item.unit}`.toLowerCase();
        if (item.unit.toLowerCase() === 'job' || /installation|commissioning|wiring|laying/.test(lower)) {
          localServiceBdt += tot;
        }
      }
    }

    const includeForeign = opt.include_foreign_part || foreignDutiableUsd > 0 || foreignServiceUsd > 0;
    if (includeForeign && (foreignDutiableUsd > 0 || foreignServiceUsd > 0)) hasAnyForeign = true;

    const foreignTotalUsd = foreignDutiableUsd + foreignServiceUsd;
    const foreignDutiableBdt = foreignDutiableUsd * fx;
    const foreignServiceBdt = foreignServiceUsd * fx;
    const foreignTotalBdt = foreignTotalUsd * fx;

    // Customs duty strictly levied ONLY on Dutiable Value (Equipment + Freight), NEVER on Service!
    const govtDutyBdt = foreignDutiableBdt * (govtPct / 100);
    const commercialDutyBdt = foreignDutiableBdt * (commPct / 100);

    const baseGovtExclTaxBdt = foreignTotalBdt + govtDutyBdt + localTotalBdt;
    const baseCommercialExclTaxBdt = foreignTotalBdt + commercialDutyBdt + localTotalBdt;

    const serviceBaseBdt = foreignServiceBdt + localServiceBdt;
    const equipBaseGovtBdt = Math.max(0, baseGovtExclTaxBdt - serviceBaseBdt);
    const equipBaseCommBdt = Math.max(0, baseCommercialExclTaxBdt - serviceBaseBdt);

    const taxGovt = calcTaxBreakdown(
      equipBaseGovtBdt,
      serviceBaseBdt,
      params.taxMode,
      params.equipmentVatPct,
      params.serviceVatPct,
      params.aitPct
    );
    const taxCommercial = calcTaxBreakdown(
      equipBaseCommBdt,
      serviceBaseBdt,
      params.taxMode,
      params.equipmentVatPct,
      params.serviceVatPct,
      params.aitPct
    );

    const grandTotalGovtBdt = Math.round(baseGovtExclTaxBdt + taxGovt.totalTaxBdt);
    const grandTotalCommercialBdt = Math.round(baseCommercialExclTaxBdt + taxCommercial.totalTaxBdt);
    const cap = opt.pv_capacity_kwp > 0 ? opt.pv_capacity_kwp : globalCapKwp;

    return {
      optionId: opt.id,
      code: opt.code,
      title: opt.title,
      pvCapacityKwp: cap,
      includeForeign,
      foreignDutiableUsd,
      foreignServiceUsd,
      foreignTotalUsd,
      foreignDutiableBdt,
      foreignServiceBdt,
      foreignTotalBdt,
      govtDutyBdt,
      commercialDutyBdt,
      localTotalBdt,
      baseGovtExclTaxBdt,
      baseCommercialExclTaxBdt,
      taxGovt,
      taxCommercial,
      grandTotalGovtBdt,
      grandTotalCommercialBdt,
      costPerKwGovtBdt: cap > 0 ? grandTotalGovtBdt / cap : 0,
      costPerWattGovtBdt: cap > 0 ? grandTotalGovtBdt / (cap * 1000) : 0,
      costPerKwCommercialBdt: cap > 0 ? grandTotalCommercialBdt / cap : 0,
      costPerWattCommercialBdt: cap > 0 ? grandTotalCommercialBdt / (cap * 1000) : 0,
      wordsGovt: amountToWordsBD(grandTotalGovtBdt),
      wordsCommercial: amountToWordsBD(grandTotalCommercialBdt),
    };
  });

  const capWp = globalCapKwp * 1000;
  const packageRows: ComputedPackageRow[] = (params.packages || []).map((pkg) => {
    const rate = Number.isFinite(pkg.rate_bdt_per_wp) ? Math.max(0, pkg.rate_bdt_per_wp) : 0;
    const baseTotalBdt = Math.round(rate * capWp);
    const tax = calcTaxBreakdown(
      baseTotalBdt,
      0,
      params.taxMode,
      params.equipmentVatPct,
      params.serviceVatPct,
      params.aitPct
    );
    const grandTotalBdt = Math.round(baseTotalBdt + tax.totalTaxBdt);
    return {
      packageId: pkg.id,
      code: pkg.code,
      name: pkg.name,
      rateBdtPerWp: rate,
      capacityKwp: globalCapKwp,
      capacityWp: capWp,
      baseTotalBdt,
      tax,
      grandTotalBdt,
      words: amountToWordsBD(grandTotalBdt),
    };
  });

  let optionalSubtotalBdt = 0;
  for (const optItem of params.optionalItems || []) {
    if (optItem.price_flag !== 'normal') continue;
    const qty = Number(optItem.qty);
    const price = Number(optItem.unit_price);
    if (!Number.isFinite(qty) || !Number.isFinite(price)) continue;
    optionalSubtotalBdt += optItem.currency === 'USD' ? qty * price * fx : qty * price;
  }

  let headlineTotalBdt = 0;
  if (params.mode === 'local_packages' && packageRows.length > 0) {
    headlineTotalBdt = packageRows[0].grandTotalBdt;
  } else if (optionTotals.length > 0) {
    headlineTotalBdt = optionTotals[0].grandTotalGovtBdt;
  }

  const localPaymentTotalPct = (params.paymentLocalMilestones || []).reduce(
    (sum, m) => sum + (Number.isFinite(Number(m.pct)) ? Number(m.pct) : 0),
    0
  );

  return {
    optionTotals,
    packageRows,
    optionalSubtotalBdt: Math.round(optionalSubtotalBdt),
    optionalCount: (params.optionalItems || []).length,
    headlineTotalBdt: Math.round(headlineTotalBdt),
    hasAnyForeign,
    hasAnyClientScope: clientScopeSet.size > 0,
    clientScopeItems: Array.from(clientScopeSet),
    localPaymentTotalPct,
  };
}

// ---------- 3-LEVEL SMART WARNING & CONSISTENCY GUARDRAIL ENGINE ----------

export function detectQuotationWarnings(params: {
  quotationId?: number | null;
  companyId: number | null;
  mode: SolarQuotationMode;
  options: SolarQuotationOption[];
  terms: SolarQuotationTerms;
  catalog: SolarProductCatalogItem[];
  recentQuotations?: Array<{
    id: number;
    ref_no: string;
    company_id: number | null;
    options_json: string;
  }>;
}): SolarQuotationWarning[] {
  const warnings: SolarQuotationWarning[] = [];

  // 1. INTRA-QUOTATION PRICE MISMATCH (same product + brand/origin + currency + unit with different unit prices)
  const seenMap = new Map<
    string,
    Array<{ optionId: string; optionCode: string; itemId: string; desc: string; brand: string; currency: 'BDT' | 'USD'; price: number; overridden: boolean }>
  >();

  for (const opt of params.options || []) {
    for (const item of opt.items || []) {
      if (item.price_flag !== 'normal') continue;
      if (!item.description.trim()) continue;
      const price = Number(item.unit_price);
      if (!Number.isFinite(price) || price <= 0) continue;

      const currency: 'BDT' | 'USD' = item.part === 'local' ? 'BDT' : 'USD';
      const key = `${normalizeProductKey(item.description, item.brand_origin)}||${currency}||${(item.unit || '').trim().toLowerCase()}`;
      const list = seenMap.get(key) || [];
      list.push({
        optionId: opt.id,
        optionCode: opt.code || opt.title,
        itemId: item.id,
        desc: item.description.trim(),
        brand: (item.brand_origin || '').trim(),
        currency,
        price,
        overridden: Boolean(item.override_warning_reason?.trim()),
      });
      seenMap.set(key, list);

      // 3a. Foreign installation / service accidentally flagged dutiable
      if (
        item.part === 'foreign_dutiable' &&
        /install|service|commission|supervision|training/i.test(item.description)
      ) {
        warnings.push({
          id: `dutiable_srv_${opt.id}_${item.id}`,
          level: 'warning',
          scope: 'consistency',
          title: 'Service marked as Dutiable',
          message: `"${item.description}" in ${opt.code} looks like a service/installation cost but is inside Foreign Dutiable Value. Move it to "Foreign Service (Non-Dutiable)" so customs duty isn't overcharged.`,
          item_key: key,
        });
      }

      // 3b. Table warranty vs T&C warranty mismatch
      const wText = (item.warranty || '').trim();
      const yMatch = wText.match(/(\d+)\s*(?:yr|year)/i);
      if (yMatch) {
        const tableYears = Number(yMatch[1]);
        const lowerDesc = item.description.toLowerCase();
        if (/inverter/.test(lowerDesc) && params.terms.warranty_inverter_years > 0 && tableYears !== params.terms.warranty_inverter_years) {
          warnings.push({
            id: `war_inv_${opt.id}_${item.id}`,
            level: 'warning',
            scope: 'consistency',
            title: 'Inverter warranty mismatch (Table vs T&C)',
            message: `"${item.description}" (${opt.code}) lists ${tableYears} yrs warranty in table, but T&C Clause 12 specifies ${params.terms.warranty_inverter_years} yrs for Inverter.`,
          });
        } else if (/battery|ess|ems/.test(lowerDesc) && !/inverter/.test(lowerDesc) && params.terms.warranty_battery_years > 0 && tableYears !== params.terms.warranty_battery_years) {
          warnings.push({
            id: `war_bat_${opt.id}_${item.id}`,
            level: 'warning',
            scope: 'consistency',
            title: 'Battery warranty mismatch (Table vs T&C)',
            message: `"${item.description}" (${opt.code}) lists ${tableYears} yrs warranty in table, but T&C Clause 12 specifies ${params.terms.warranty_battery_years} yrs for Battery.`,
          });
        } else if (/panel|pv module/.test(lowerDesc) && params.terms.warranty_panel_years > 0 && tableYears !== params.terms.warranty_panel_years) {
          warnings.push({
            id: `war_pv_${opt.id}_${item.id}`,
            level: 'warning',
            scope: 'consistency',
            title: 'Solar panel warranty mismatch (Table vs T&C)',
            message: `"${item.description}" (${opt.code}) lists ${tableYears} yrs warranty in table, but T&C Clause 12 specifies ${params.terms.warranty_panel_years} yrs for Solar Panel.`,
          });
        }
      }
    }
  }

  for (const [key, occurrences] of seenMap.entries()) {
    if (occurrences.length < 2) continue;
    const distinctPrices = Array.from(new Set(occurrences.map((o) => Number(o.price.toFixed(2)))));
    if (distinctPrices.length > 1) {
      const allOverridden = occurrences.every((o) => o.overridden);
      const first = occurrences[0];
      const details = occurrences
        .map((o) => `${o.optionCode}: ${o.currency} ${o.price.toLocaleString('en-US')}`)
        .join(' vs ');
      warnings.push({
        id: `intra_${key}`,
        level: allOverridden ? 'info' : 'error',
        scope: 'intra_quote',
        title: allOverridden
          ? `Approved price variance: ${first.desc}`
          : `Unit price mismatch inside quotation: ${first.desc}`,
        message: `Same product${first.brand ? ` (${first.brand})` : ''} has different unit prices in this quotation — ${details}.`,
        item_key: key,
        suggested_price: first.price,
        currency: first.currency,
        affected_refs: occurrences.map((o) => ({ optionId: o.optionId, itemId: o.itemId, price: o.price })),
      });
    }
  }

  // 2. CATALOG / CROSS-QUOTATION PRICE CHECK (same product + brand + same company)
  const catalogByKey = new Map<string, SolarProductCatalogItem>();
  for (const c of params.catalog || []) {
    const k = `${normalizeProductKey(c.name, c.brand_origin)}||${c.currency}`;
    if (!catalogByKey.has(k)) catalogByKey.set(k, c);
  }

  for (const [key, occurrences] of seenMap.entries()) {
    const first = occurrences[0];
    const catKey = `${normalizeProductKey(first.desc, first.brand)}||${first.currency}`;
    const cat = catalogByKey.get(catKey);
    if (cat && cat.last_unit_price > 0) {
      const sameCompany =
        !params.companyId || !cat.last_company_id || cat.last_company_id === params.companyId;
      const diffPct = Math.abs((first.price - cat.last_unit_price) / cat.last_unit_price) * 100;
      if (sameCompany && diffPct >= 0.5 && cat.last_quotation_ref) {
        warnings.push({
          id: `cat_${cat.id}_${first.itemId}`,
          level: diffPct >= 10 ? 'warning' : 'info',
          scope: 'catalog',
          title: `Differs from previous rate: ${first.desc}`,
          message: `Current: ${first.currency} ${first.price.toLocaleString('en-US')} vs saved catalog rate ${first.currency} ${cat.last_unit_price.toLocaleString('en-US')} (${diffPct.toFixed(1)}% diff${cat.last_quotation_ref ? `, Ref: ${cat.last_quotation_ref}` : ''}).`,
          item_key: key,
          suggested_price: cat.last_unit_price,
          currency: first.currency,
          source_ref: cat.last_quotation_ref,
          affected_refs: occurrences.map((o) => ({ optionId: o.optionId, itemId: o.itemId, price: o.price })),
        });
      }
    }
  }

  // 2b. Check against other recent quotations of the SAME issuing company
  if (params.companyId && params.recentQuotations && params.recentQuotations.length > 0) {
    const seenCross = new Set<string>();
    for (const rq of params.recentQuotations) {
      if (params.quotationId && rq.id === params.quotationId) continue;
      if (rq.company_id !== params.companyId) continue;
      const rqOpts = safeParseJson<SolarQuotationOption[]>(rq.options_json, []);
      for (const ro of rqOpts) {
        for (const ri of ro.items || []) {
          if (ri.price_flag !== 'normal' || !ri.unit_price || ri.unit_price <= 0) continue;
          const rCur: 'BDT' | 'USD' = ri.part === 'local' ? 'BDT' : 'USD';
          const k = `${normalizeProductKey(ri.description, ri.brand_origin)}||${rCur}||${(ri.unit || '').trim().toLowerCase()}`;
          const ours = seenMap.get(k);
          if (!ours || seenCross.has(`${rq.id}_${k}`)) continue;
          const diffPct = Math.abs((ours[0].price - ri.unit_price) / ri.unit_price) * 100;
          if (diffPct >= 0.5) {
            seenCross.add(`${rq.id}_${k}`);
            warnings.push({
              id: `cross_${rq.id}_${k}`,
              level: diffPct >= 10 ? 'warning' : 'info',
              scope: 'cross_quote',
              title: `Same company previous quote (${rq.ref_no}) differs`,
              message: `${ours[0].desc}: here ${rCur} ${ours[0].price.toLocaleString('en-US')} vs ${rq.ref_no} (${rCur} ${ri.unit_price.toLocaleString('en-US')}, ${diffPct.toFixed(1)}% diff).`,
              item_key: k,
              suggested_price: ri.unit_price,
              currency: rCur,
              source_ref: rq.ref_no,
            });
          }
        }
      }
    }
  }

  // 3c. Local payment milestone total check (must equal 100%)
  const pctSum = (params.terms.payment_local_milestones || []).reduce(
    (s, m) => s + (Number.isFinite(Number(m.pct)) ? Number(m.pct) : 0),
    0
  );
  if (Math.abs(pctSum - 100) > 0.01) {
    warnings.push({
      id: 'payment_sum_100',
      level: 'error',
      scope: 'consistency',
      title: `Local payment terms sum to ${pctSum}%`,
      message: 'Local payment milestones in T&C Clause 11 should add up to exactly 100%.',
    });
  }

  // 3d. Client Scope item mentioned in T&C Clause 7?
  const clientScopeItems: string[] = [];
  for (const opt of params.options || []) {
    for (const item of opt.items || []) {
      if (item.price_flag === 'client_scope' && item.description.trim()) {
        clientScopeItems.push(item.description.trim());
      }
    }
  }
  if (clientScopeItems.length > 0) {
    const resp = (params.terms.client_responsibility_clause || '').toLowerCase();
    const unmentioned = clientScopeItems.filter((d) => !resp.includes(d.toLowerCase().slice(0, Math.min(10, d.length))));
    if (unmentioned.length > 0) {
      warnings.push({
        id: 'client_scope_tc',
        level: 'info',
        scope: 'consistency',
        title: 'Client Scope item not noted in T&C',
        message: `Items marked "Client Scope" (${Array.from(new Set(unmentioned)).slice(0, 4).join(', ')}) are not explicitly mentioned in T&C Clause 7 (Client's Responsibility).`,
      });
    }
  }

  return warnings;
}

// ---------- REVISION DIFF HELPER ----------

export interface QuotationDiffEntry {
  field: string;
  before: string;
  after: string;
}

export function diffQuotationRevisions(
  prev: Partial<SolarQuotation> | null,
  curr: Partial<SolarQuotation>
): QuotationDiffEntry[] {
  if (!prev) return [{ field: 'Revision', before: '—', after: 'Initial quotation created' }];
  const diffs: QuotationDiffEntry[] = [];
  const compareNum = (label: string, a: number | undefined, b: number | undefined, fmt: (n: number) => string) => {
    if (Number(a ?? 0) !== Number(b ?? 0)) {
      diffs.push({ field: label, before: fmt(Number(a ?? 0)), after: fmt(Number(b ?? 0)) });
    }
  };
  const compareStr = (label: string, a: string | undefined, b: string | undefined) => {
    if (String(a ?? '').trim() !== String(b ?? '').trim()) {
      diffs.push({
        field: label,
        before: String(a ?? '').trim() || '—',
        after: String(b ?? '').trim() || '—',
      });
    }
  };

  compareStr('Status', prev.status, curr.status);
  compareStr('Subject', prev.subject, curr.subject);
  compareNum('Capacity (kWp)', prev.capacity_kwp, curr.capacity_kwp, (n) => `${n} kWp`);
  compareNum('USD/BDT FX Rate', prev.fx_rate_usd_bdt, curr.fx_rate_usd_bdt, (n) => `BDT ${n}`);
  compareNum('Govt. Duty %', prev.govt_duty_pct, curr.govt_duty_pct, (n) => `${n}%`);
  compareNum('Commercial Duty %', prev.commercial_duty_pct, curr.commercial_duty_pct, (n) => `${n}%`);
  compareStr('Tax Mode', prev.tax_mode, curr.tax_mode);
  compareNum('Headline Total (BDT)', prev.total_summary_bdt, curr.total_summary_bdt, (n) => formatBDT(n));

  // Compare line items across options
  const prevOpts = safeParseJson<SolarQuotationOption[]>(prev.options_json, []);
  const currOpts = safeParseJson<SolarQuotationOption[]>(curr.options_json, []);
  if (prevOpts.length !== currOpts.length) {
    diffs.push({
      field: 'Option Count',
      before: `${prevOpts.length} option(s)`,
      after: `${currOpts.length} option(s)`,
    });
  }
  const prevMap = new Map<string, number>();
  for (const o of prevOpts) {
    for (const i of o.items || []) {
      prevMap.set(`${o.code}: ${i.description}`, Number(i.unit_price ?? 0));
    }
  }
  const currMap = new Map<string, number>();
  for (const o of currOpts) {
    for (const i of o.items || []) {
      currMap.set(`${o.code}: ${i.description}`, Number(i.unit_price ?? 0));
    }
  }
  for (const [k, price] of currMap.entries()) {
    if (!prevMap.has(k)) {
      diffs.push({ field: `Added item (${k})`, before: '—', after: `${price}` });
    } else if (prevMap.get(k) !== price) {
      diffs.push({ field: `Price changed (${k})`, before: `${prevMap.get(k)}`, after: `${price}` });
    }
  }
  for (const [k, price] of prevMap.entries()) {
    if (!currMap.has(k)) {
      diffs.push({ field: `Removed item (${k})`, before: `${price}`, after: '—' });
    }
  }

  return diffs.slice(0, 40);
}

// ---------- NEW QUOTATION TEMPLATE FACTORY ----------

export function createStarterOptionsAndPackages(mode: SolarQuotationMode, capacityKwp: number): {
  options: SolarQuotationOption[];
  packages: SolarQuotationPackage[];
} {
  const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  if (mode === 'local_packages') {
    return {
      options: [
        {
          id: uid(),
          code: 'SCOPE OF SUPPLY',
          title: `Shared Scope of Supply — ${capacityKwp || 0} kWp Solar PV System`,
          subtitle: 'Rates are per Wp for the complete system; Structure type differs by package below.',
          pv_capacity_kwp: capacityKwp || 0,
          include_foreign_part: false,
          include_battery: false,
          items: [
            { id: uid(), part: 'local', description: 'Solar Panel', brand_origin: '', warranty: '25 Years', qty: capacityKwp || null, unit: 'kWp', unit_price: null, price_flag: 'as_required' },
            { id: uid(), part: 'local', description: 'Inverter', brand_origin: '', warranty: '5 Years', qty: null, unit: 'Pc', unit_price: null, price_flag: 'as_required' },
            { id: uid(), part: 'local', description: 'Structure + Civil Work', brand_origin: 'Local', warranty: '-', qty: 1, unit: 'Lot', unit_price: null, price_flag: 'per_package' },
            { id: uid(), part: 'local', description: 'DC Cable 6 RM', brand_origin: '', warranty: '-', qty: null, unit: 'M', unit_price: null, price_flag: 'as_required' },
            { id: uid(), part: 'local', description: 'AC Cable', brand_origin: 'BRB / Equivalent', warranty: '-', qty: null, unit: 'M', unit_price: null, price_flag: 'client_scope' },
            { id: uid(), part: 'local', description: 'Breaker MCCB AC/DC & MDB Box', brand_origin: '', warranty: '-', qty: null, unit: 'Lot', unit_price: null, price_flag: 'as_required' },
            { id: uid(), part: 'local', description: 'Cable wiring, laying, installation, testing & commissioning', brand_origin: 'Local', warranty: '-', qty: 1, unit: 'Job', unit_price: null, price_flag: 'as_required' },
          ],
        },
      ],
      packages: [
        { id: uid(), code: 'Package A', name: 'RCC Structure', rate_bdt_per_wp: 0 },
        { id: uid(), code: 'Package B', name: 'Steel Structure', rate_bdt_per_wp: 0 },
        { id: uid(), code: 'Package C', name: 'Ground Mounting', rate_bdt_per_wp: 0 },
      ],
    };
  }

  if (mode === 'multi_option') {
    return {
      options: [
        {
          id: uid(),
          code: 'OPTION A',
          title: 'Hybrid System (Inverter + Battery Bank)',
          subtitle: 'Foreign Part (USD) + Import Duty + Local Part (BDT).',
          pv_capacity_kwp: capacityKwp || 0,
          include_foreign_part: true,
          include_battery: true,
          items: [
            { id: uid(), part: 'foreign_dutiable', description: 'Hybrid Inverter + Battery Storage (EMS/ESS)', brand_origin: '', warranty: '5 Years', qty: 1, unit: 'Set', unit_price: 0, price_flag: 'normal' },
            { id: uid(), part: 'foreign_dutiable', description: 'Freight Cost (Approx)', brand_origin: '-', warranty: '-', qty: 1, unit: 'Lot', unit_price: 0, price_flag: 'normal' },
            { id: uid(), part: 'foreign_service', description: 'Installation Cost (Foreign Part)', brand_origin: 'Service', warranty: '-', qty: 1, unit: 'Job', unit_price: 0, price_flag: 'normal' },
            { id: uid(), part: 'local', description: 'Solar Panel', brand_origin: '', warranty: '25 Years', qty: (capacityKwp || 0) * 1000, unit: 'W', unit_price: 0, price_flag: 'normal' },
          ],
        },
        {
          id: uid(),
          code: 'OPTION B',
          title: 'On-Grid Solar System (No Battery Backup)',
          subtitle: 'Complete local turnkey supply & installation in BDT.',
          pv_capacity_kwp: capacityKwp || 0,
          include_foreign_part: false,
          include_battery: false,
          items: [
            { id: uid(), part: 'local', description: 'Solar Panel', brand_origin: '', warranty: '25 Years', qty: (capacityKwp || 0) * 1000, unit: 'W', unit_price: 0, price_flag: 'normal' },
            { id: uid(), part: 'local', description: 'On-Grid Inverter', brand_origin: '', warranty: '5 Years', qty: 1, unit: 'Pc', unit_price: 0, price_flag: 'normal' },
          ],
        },
      ],
      packages: [],
    };
  }

  // Default: 'foreign_local'
  return {
    options: [
      {
        id: uid(),
        code: 'MAIN SYSTEM',
        title: `Solar PV System`,
        subtitle: '',
        pv_capacity_kwp: capacityKwp || 0,
        include_foreign_part: true,
        include_battery: true,
        items: [
          { id: uid(), part: 'foreign_dutiable', description: 'Hybrid Inverter + Battery Storage (EMS/ESS)', brand_origin: '', warranty: '5 Years', qty: 1, unit: 'Set', unit_price: 0, price_flag: 'normal' },
          { id: uid(), part: 'foreign_dutiable', description: 'Freight Cost (Approx)', brand_origin: '-', warranty: '-', qty: 1, unit: 'Lot', unit_price: 0, price_flag: 'normal' },
          { id: uid(), part: 'foreign_service', description: 'Installation Cost (Foreign Part)', brand_origin: 'Service', warranty: '-', qty: 1, unit: 'Job', unit_price: 0, price_flag: 'normal' },
          { id: uid(), part: 'local', description: 'AC Cable', brand_origin: 'BRB / Equivalent', warranty: '-', qty: null, unit: 'M', unit_price: null, price_flag: 'client_scope' },
          { id: uid(), part: 'local', description: 'Cable wiring, laying, installation, testing & commissioning', brand_origin: 'Local', warranty: '-', qty: 1, unit: 'Job', unit_price: 0, price_flag: 'normal' },
        ],
      },
    ],
    packages: [],
  };
}

/**
 * Dynamically detects the quotation category/layout from what the user actually built,
 * so users never have to lock into a rigid format before starting.
 */
export function deriveQuotationMode(
  options: SolarQuotationOption[],
  packages: SolarQuotationPackage[]
): SolarQuotationMode {
  if (Array.isArray(packages) && packages.length > 0) return 'local_packages';
  if (Array.isArray(options) && options.length >= 2) return 'multi_option';
  return 'foreign_local';
}

export function getQuotationLayoutLabel(
  options: SolarQuotationOption[],
  packages: SolarQuotationPackage[]
): string {
  const hasForeign = (options || []).some(
    (o) => o.include_foreign_part || (o.items || []).some((i) => i.part !== 'local')
  );
  if (Array.isArray(packages) && packages.length > 0) {
    return `Local Turnkey Packages (${packages.length})`;
  }
  if (Array.isArray(options) && options.length >= 2) {
    return hasForeign
      ? `Multi-Option (${options.length} · incl. Foreign + Duty)`
      : `Multi-Option (${options.length} · Local BDT)`;
  }
  return hasForeign ? 'Foreign + Local (with Customs Duty)' : 'Local Items Only (BDT)';
}

export function createFlexibleStarter(capacityKwp: number): {
  options: SolarQuotationOption[];
  packages: SolarQuotationPackage[];
} {
  const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const cap = Number.isFinite(capacityKwp) && capacityKwp > 0 ? capacityKwp : 0;
  return {
    options: [
      {
        id: uid(),
        code: 'OPTION A',
        title: cap > 0 ? `${cap} kWp Solar PV System` : 'Solar PV System',
        subtitle: '',
        pv_capacity_kwp: cap,
        include_foreign_part: false,
        include_battery: false,
        items: [
          {
            id: uid(),
            part: 'local',
            description: 'Solar Panel',
            brand_origin: '',
            warranty: '25 Years',
            qty: cap > 0 ? cap * 1000 : 1,
            unit: cap > 0 ? 'W' : 'Set',
            unit_price: 0,
            price_flag: 'normal',
          },
          {
            id: uid(),
            part: 'local',
            description: 'Inverter',
            brand_origin: '',
            warranty: '5 Years',
            qty: 1,
            unit: 'Pc',
            unit_price: 0,
            price_flag: 'normal',
          },
          {
            id: uid(),
            part: 'local',
            description: 'Structure + Civil Work',
            brand_origin: 'Local',
            warranty: '-',
            qty: cap > 0 ? cap * 1000 : 1,
            unit: cap > 0 ? 'W' : 'Lot',
            unit_price: 0,
            price_flag: 'normal',
          },
          {
            id: uid(),
            part: 'local',
            description: 'Cable wiring, laying, installation, testing & commissioning',
            brand_origin: 'Local',
            warranty: '-',
            qty: 1,
            unit: 'Job',
            unit_price: 0,
            price_flag: 'normal',
          },
        ],
      },
    ],
    packages: [],
  };
}

