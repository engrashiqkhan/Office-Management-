import type { Project, SolarType } from '../types/office';

export const PROJECT_CATEGORIES = [
  'General Project',
  'Solar Project',
  'Compliance (Client)',
  'Tax / VAT / Audit (Client)',
  'Consultancy',
  'Engineering / EPC',
  'Legal Advisory',
] as const;

export const SOLAR_TYPES: Array<{ value: Exclude<SolarType, ''>; label: string; labelBn: string }> = [
  { value: 'CAPEX', label: 'CAPEX (Client Owned)', labelBn: 'CAPEX (ক্লায়েন্টের নিজস্ব বিনিয়োগ)' },
  { value: 'OPEX', label: 'OPEX (PPA / Lease)', labelBn: 'OPEX (পিপিএ / লিজ মডেল)' },
  { value: 'BOTH', label: 'CAPEX + OPEX (Both / Hybrid)', labelBn: 'CAPEX + OPEX (উভয় / হাইব্রিড — বিরল)' },
];

export function isSolarCategory(category?: string | null): boolean {
  return /solar|সোলার|সৌর/i.test(String(category || ''));
}

export function isComplianceProjectCategory(category?: string | null): boolean {
  return /(compliance|tax|vat|audit|rjsc)/i.test(String(category || ''));
}

export function formatProjectCategoryLabel(project: { category?: string | null; solar_type?: string | null }): string {
  const cat = (project.category || 'General Project').trim();
  if (isSolarCategory(cat) && project.solar_type) {
    return `${cat} · ${project.solar_type === 'BOTH' ? 'CAPEX+OPEX' : project.solar_type}`;
  }
  return cat;
}

export interface AutoCategoryResult {
  category: string;
  solarType: SolarType;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

export function detectProjectCategoryLocal(input: {
  title?: string;
  notes?: string;
  clientName?: string;
  existingProjects?: Project[];
}): AutoCategoryResult {
  const text = `${input.title || ''} ${input.notes || ''} ${input.clientName || ''}`.toLowerCase();

  const hasSolar =
    /\b(solar|pv|rooftop|inverter|kwp|mwp|kwh|ppa|opex|capex|net[\s-]?meter|net[\s-]?metering|sreda|photovoltaic|bipv)\b/i.test(
      text
    ) || /সোলার|সৌর|নেট\s*মিটার/.test(text);

  if (hasSolar) {
    const hasCapex = /\b(capex|turnkey|outright|own\s*invest|direct\s*purchase)\b/i.test(text) || /ক্যাপেক্স/.test(text);
    const hasOpex =
      /\b(opex|ppa|esco|lease|power\s*purchase|tariff|zero\s*invest|per\s*unit|per\s*kwh)\b/i.test(text) ||
      /ওপেক্স|পিপিএ/.test(text);
    const solarType: SolarType = hasOpex && !hasCapex ? 'OPEX' : hasCapex && !hasOpex ? 'CAPEX' : '';
    return {
      category: 'Solar Project',
      solarType,
      confidence: solarType ? 'high' : 'medium',
      reason: solarType
        ? `Detected Solar keywords + ${solarType} model`
        : 'Detected Solar keywords — please select CAPEX or OPEX',
    };
  }

  if (
    /\b(tax|nbr|tin|etin|e-tin|psr|vat|bin|mushak|audit|income\s*tax|withholding|tds|vds|return\s*filing)\b/i.test(
      text
    ) || /আয়কর|ভ্যাট|মূসক|ট্যাক্স|অডিট/.test(text)
  ) {
    return {
      category: 'Tax / VAT / Audit (Client)',
      solarType: '',
      confidence: 'high',
      reason: 'Detected Tax / VAT / Audit keywords',
    };
  }

  if (
    /\b(rjsc|agm|schedule\s*x|form\s*xii|incorporat|trade\s*license|bida|irc|erc|doe|environment|fire\s*license|compliance|annual\s*return|moa|aoa|company\s*formation)\b/i.test(
      text
    ) || /আরজেএসসি|ট্রেড\s*লাইসেন্স|কমপ্লায়েন্স|লাইসেন্স/.test(text)
  ) {
    return {
      category: 'Compliance (Client)',
      solarType: '',
      confidence: 'high',
      reason: 'Detected Client Compliance / Licensing keywords',
    };
  }

  if (
    /\b(legal|agreement|contract|vetting|deed|arbitration|notice|mou|nda|due\s*diligence|opinion)\b/i.test(text) ||
    /আইনি|চুক্তি|দলিল|নোটিশ/.test(text)
  ) {
    return {
      category: 'Legal Advisory',
      solarType: '',
      confidence: 'medium',
      reason: 'Detected Legal / Agreement keywords',
    };
  }

  if (
    /\b(epc|substation|transformer|switchgear|boiler|hv|lv|electrical|civil|construction|building|factory|generator|bess|battery)\b/i.test(
      text
    ) || /ইঞ্জিনিয়ারিং|নির্মাণ|সাবস্টেশন/.test(text)
  ) {
    return {
      category: 'Engineering / EPC',
      solarType: '',
      confidence: 'medium',
      reason: 'Detected Engineering / EPC keywords',
    };
  }

  if (/\b(consult|advis|feasibility|study|dpr|survey|assessment|design)\b/i.test(text) || /পরামর্শ|সার্ভে/.test(text)) {
    return {
      category: 'Consultancy',
      solarType: '',
      confidence: 'medium',
      reason: 'Detected Consultancy / Study keywords',
    };
  }

  return {
    category: 'General Project',
    solarType: '',
    confidence: 'low',
    reason: 'Defaulted to General Project',
  };
}

export function getProjectCategoryStats(projects: Project[]): Array<{ category: string; count: number; solarBreakdown?: Record<string, number> }> {
  const counts = new Map<string, number>();
  const solarBreakdown: Record<string, number> = { CAPEX: 0, OPEX: 0, BOTH: 0, Unspecified: 0 };

  for (const p of projects) {
    const cat = (p.category || 'General Project').trim();
    counts.set(cat, (counts.get(cat) || 0) + 1);
    if (isSolarCategory(cat)) {
      const st = p.solar_type || '';
      if (st === 'CAPEX' || st === 'OPEX' || st === 'BOTH') {
        solarBreakdown[st] = (solarBreakdown[st] || 0) + 1;
      } else {
        solarBreakdown.Unspecified = (solarBreakdown.Unspecified || 0) + 1;
      }
    }
  }

  return Array.from(counts.entries())
    .map(([category, count]) => ({
      category,
      count,
      solarBreakdown: isSolarCategory(category) ? solarBreakdown : undefined,
    }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}
