import { GoogleGenAI } from '@google/genai';
import ExcelJS from 'exceljs';
import type {
  SolarQuotationLineItem,
  SolarQuotationOption,
  SolarQuotationOptionalItem,
  SolarQuotationPackage,
  SolarQuotationPart,
  SolarQuotationPriceFlag,
  SolarQuotationTaxMode,
  SolarQuotationTerms,
  SolarQuotationWarning,
} from '../src/types/office.ts';

const GEMINI_MODEL_PRIMARY = 'gemini-helium';
const GEMINI_MODEL_FALLBACK = 'gemini-3.5-flash-lite';
const AI_TIMEOUT_MS = 45000;
const EXCEL_AI_TIMEOUT_MS = 75000;

export interface QuotationAiActionPatch {
  reply: string;
  subject?: string;
  intro_text?: string;
  tax_mode?: 'exclusive' | 'inclusive' | 'custom';
  equipment_vat_pct?: number;
  service_vat_pct?: number;
  ait_pct?: number;
  fx_rate_usd_bdt?: number;
  govt_duty_pct?: number;
  commercial_duty_pct?: number;
  terms_patch?: Partial<SolarQuotationTerms>;
  add_optional_items?: Array<Omit<SolarQuotationOptionalItem, 'id'>>;
  add_line_items?: Array<{ optionCode?: string; item: Omit<SolarQuotationLineItem, 'id'> }>;
  clone_option?: { sourceCode?: string; newCode: string; newTitle: string; removeBattery?: boolean; includeForeign?: boolean };
  audit_notes?: string[];
}

function extractJson(text: string): QuotationAiActionPatch | null {
  const cleaned = text.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as QuotationAiActionPatch;
  } catch {
    return null;
  }
}

export async function runQuotationAiAssistant(params: {
  instruction: string;
  quotationSummary: {
    ref_no: string;
    mode: string;
    client_org: string;
    capacity_kwp: number;
    subject: string;
    tax_mode: string;
    fx_rate_usd_bdt: number;
    govt_duty_pct: number;
    commercial_duty_pct: number;
    options: SolarQuotationOption[];
    optional_items: SolarQuotationOptionalItem[];
    terms: SolarQuotationTerms;
    warnings: SolarQuotationWarning[];
  };
}): Promise<{ ok: boolean; patch?: QuotationAiActionPatch; error?: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      error: 'GEMINI_API_KEY is not configured on the server. AI Assistant is unavailable.',
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: AI_TIMEOUT_MS,
    },
  });

  const compactOptions = params.quotationSummary.options.map((o) => ({
    code: o.code,
    title: o.title,
    pv_capacity_kwp: o.pv_capacity_kwp,
    include_foreign_part: o.include_foreign_part,
    include_battery: o.include_battery,
    itemCount: o.items.length,
    sampleItems: o.items.slice(0, 12).map((i) => ({
      part: i.part,
      description: i.description,
      brand_origin: i.brand_origin,
      qty: i.qty,
      unit: i.unit,
      unit_price: i.unit_price,
      price_flag: i.price_flag,
    })),
  }));

  const prompt = `You are a senior Solar EPC Commercial & Tender Quotation Engineer in Bangladesh.
The user may write in English, Bangla, or Banglish (e.g. "optional e lightning arrester add koro", "VAT inclusive kore dao", "subject & intro professional kor", "Option C clone kore on-grid banao", "audit kore dekho kono mismatch ase kina").

Current quotation context:
- Ref: ${params.quotationSummary.ref_no}
- Mode: ${params.quotationSummary.mode}
- Client: ${params.quotationSummary.client_org || 'Not specified'}
- Capacity: ${params.quotationSummary.capacity_kwp} kWp
- Subject: ${params.quotationSummary.subject}
- Tax Mode: ${params.quotationSummary.tax_mode}
- FX Rate: 1 USD = ${params.quotationSummary.fx_rate_usd_bdt} BDT
- Duties: Govt ${params.quotationSummary.govt_duty_pct}% / Commercial ${params.quotationSummary.commercial_duty_pct}%
- Options: ${JSON.stringify(compactOptions)}
- Existing Optional Items: ${params.quotationSummary.optional_items.length}
- Active Warnings (${params.quotationSummary.warnings.length}): ${JSON.stringify(
    params.quotationSummary.warnings.slice(0, 10).map((w) => ({ level: w.level, title: w.title, message: w.message }))
  )}
- T&C Warranties: Inverter ${params.quotationSummary.terms.warranty_inverter_years}y, Battery ${params.quotationSummary.terms.warranty_battery_years}y, Panel ${params.quotationSummary.terms.warranty_panel_years}y

User instruction:
"${params.instruction}"

Return ONLY a valid JSON object matching this schema (omit keys that should NOT change):
{
  "reply": "Clear, concise plain-language reply explaining what you prepared/changed (match user's language: Banglish/English).",
  "subject": "optional updated subject line",
  "intro_text": "optional polished introductory paragraph",
  "tax_mode": "exclusive" | "inclusive" | "custom",
  "equipment_vat_pct": number,
  "service_vat_pct": number,
  "ait_pct": number,
  "fx_rate_usd_bdt": number,
  "govt_duty_pct": number,
  "commercial_duty_pct": number,
  "terms_patch": { "taxes_clause": "...", "validity_days": number, "governing_law_type": "govt_ppr" | "private_commercial", "governing_law_clause": "...", "client_responsibility_clause": "...", "warranty_inverter_years": number, "warranty_battery_years": number, "warranty_panel_years": number, "extra_notes": "..." },
  "add_optional_items": [{ "category": "...", "description": "...", "brand_origin": "...", "qty": number|null, "unit": "Set|Lot|M|Pc", "unit_price": number|null, "currency": "BDT", "price_flag": "normal"|"at_actual"|"client_scope", "remarks": "If required after site visit" }],
  "add_line_items": [{ "optionCode": "OPTION A", "item": { "part": "local"|"foreign_dutiable"|"foreign_service", "description": "...", "brand_origin": "...", "warranty": "...", "qty": number|null, "unit": "...", "unit_price": number|null, "price_flag": "normal"|"at_actual"|"client_scope"|"as_required" } }],
  "clone_option": { "sourceCode": "OPTION A", "newCode": "OPTION C", "newTitle": "On-Grid System (No Battery)", "removeBattery": true, "includeForeign": false },
  "audit_notes": ["key consistency/pricing recommendation"]
}

Never invent fake binding prices when user didn't give a price — use null with "at_actual" or 0 for unit_price and ask user to fill the actual rate.`;

  const models = [GEMINI_MODEL_PRIMARY, GEMINI_MODEL_FALLBACK];
  const requestOptions = { maxRetries: 0, timeout: AI_TIMEOUT_MS };
  let lastErr: unknown = null;

  for (const model of models) {
    try {
      const callParams: Record<string, unknown> = {
        model,
        input: prompt,
        store: false,
      };
      if (model === GEMINI_MODEL_PRIMARY) {
        callParams.generation_config = { thinking_level: 'low' };
      }
      const res = await (ai.interactions.create as any)(callParams, requestOptions);
      const rawText =
        typeof res?.output_text === 'string'
          ? res.output_text
          : Array.isArray(res?.outputs)
            ? res.outputs.map((o: any) => o?.text || '').join('\n')
            : '';
      const parsed = extractJson(rawText);
      if (parsed && typeof parsed.reply === 'string') {
        return { ok: true, patch: parsed };
      }
      if (rawText.trim()) {
        return { ok: true, patch: { reply: rawText.trim().slice(0, 1200) } };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    ok: false,
    error: lastErr instanceof Error ? lastErr.message : 'AI Assistant failed to respond.',
  };
}

// ---------- EXCEL / CSV QUOTATION IMPORT & AI VERIFICATION ----------

export interface SolarQuotationExcelImportPreview {
  ref_no: string;
  quote_date: string;
  client_org: string;
  client_designation: string;
  client_name: string;
  client_address: string;
  project_address: string;
  subject: string;
  intro_text: string;
  capacity_kwp: number;
  fx_rate_usd_bdt: number;
  govt_duty_pct: number;
  commercial_duty_pct: number;
  tax_mode: SolarQuotationTaxMode;
  equipment_vat_pct: number;
  service_vat_pct: number;
  ait_pct: number;
  options: SolarQuotationOption[];
  packages: SolarQuotationPackage[];
  optional_items: SolarQuotationOptionalItem[];
  terms_hints: {
    validity_days?: number;
    governing_law_type?: 'govt_ppr' | 'private_commercial';
    warranty_inverter_years?: number;
    warranty_battery_years?: number;
    warranty_panel_years?: number;
    work_duration_text?: string;
    delivery_local_text?: string;
    delivery_foreign_text?: string;
    payment_foreign_text?: string;
    payment_local_milestones?: Array<{ label: string; pct: number }>;
    extra_notes?: string;
  };
  verification_notes: string[];
}

function makeUid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(4)));
  }
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return cellValueToString(val.result as ExcelJS.CellValue);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text || '').join('').trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return String(('text' in val && val.text) || val.hyperlink).trim();
    }
  }
  return String(val).trim();
}

function normalizePart(raw: unknown): SolarQuotationPart {
  const s = String(raw || '').toLowerCase();
  if (s.includes('service') || s.includes('non_dutiable') || s.includes('non-dutiable')) {
    return 'foreign_service';
  }
  if (s.includes('foreign') || s.includes('dutiable') || s.includes('usd')) {
    return 'foreign_dutiable';
  }
  return 'local';
}

function normalizePriceFlag(raw: unknown): SolarQuotationPriceFlag {
  const s = String(raw || '').toLowerCase();
  if (s.includes('client')) return 'client_scope';
  if (s.includes('actual')) return 'at_actual';
  if (s.includes('required')) return 'as_required';
  if (s.includes('package')) return 'per_package';
  return 'normal';
}

export async function readSpreadsheetToCompactText(
  buffer: Buffer,
  filename: string
): Promise<{ ok: boolean; text: string; sheetsSummary: Array<{ name: string; rows: number }>; error?: string }> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xls') && !lower.endsWith('.xlsx')) {
    return {
      ok: false,
      text: '',
      sheetsSummary: [],
      error: 'Legacy .xls format is not supported directly. Please save the Excel file as .xlsx or .csv and upload again.',
    };
  }

  const workbook = new ExcelJS.Workbook();
  try {
    if (lower.endsWith('.csv')) {
      const csvText = buffer.toString('utf8');
      const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const previewLines = lines.slice(0, 260).map((l, idx) => `R${idx + 1}: ${l}`);
      return {
        ok: true,
        text: `=== SHEET: CSV (${lines.length} rows) ===\n${previewLines.join('\n')}`,
        sheetsSummary: [{ name: 'CSV', rows: lines.length }],
      };
    }
    await workbook.xlsx.load(buffer as any);
  } catch (err) {
    return {
      ok: false,
      text: '',
      sheetsSummary: [],
      error: `Could not read spreadsheet file: ${err instanceof Error ? err.message : 'Invalid .xlsx/.csv file.'}`,
    };
  }

  const sheetsSummary: Array<{ name: string; rows: number }> = [];
  const sections: string[] = [];
  const MAX_ROWS_PER_SHEET = 220;
  const MAX_TOTAL_CHARS = 48000;
  let totalChars = 0;

  workbook.eachSheet((sheet) => {
    const rowLines: string[] = [];
    let nonEmptyRows = 0;
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (nonEmptyRows >= MAX_ROWS_PER_SHEET) return;
      const values: string[] = [];
      let hasAny = false;
      const maxCol = Math.min(row.cellCount || 0, 18);
      for (let c = 1; c <= maxCol; c++) {
        const s = cellValueToString(row.getCell(c).value);
        if (s) hasAny = true;
        values.push(s.replace(/\s+/g, ' ').slice(0, 120));
      }
      if (!hasAny) return;
      // Trim trailing empty cells
      while (values.length > 0 && !values[values.length - 1]) values.pop();
      rowLines.push(`R${rowNumber}: ${values.join(' | ')}`);
      nonEmptyRows++;
    });

    if (nonEmptyRows > 0) {
      sheetsSummary.push({ name: sheet.name, rows: nonEmptyRows });
      const block = `=== SHEET: ${sheet.name} (${nonEmptyRows} rows) ===\n${rowLines.join('\n')}`;
      if (totalChars < MAX_TOTAL_CHARS) {
        const clipped = block.slice(0, MAX_TOTAL_CHARS - totalChars);
        sections.push(clipped);
        totalChars += clipped.length;
      }
    }
  });

  if (sections.length === 0) {
    return {
      ok: false,
      text: '',
      sheetsSummary: [],
      error: 'The uploaded Excel file has no readable rows or sheets.',
    };
  }

  return { ok: true, text: sections.join('\n\n'), sheetsSummary };
}

function sanitizeExtractedPreview(
  raw: Record<string, any>,
  defaults: { fx: number; govtDuty: number; commDuty: number; eqVat: number; srvVat: number; ait: number }
): SolarQuotationExcelImportPreview {
  const rawOptions = Array.isArray(raw.options) ? raw.options : [];
  const options: SolarQuotationOption[] = rawOptions
    .map((o: any, idx: number): SolarQuotationOption => {
      const items: SolarQuotationLineItem[] = (Array.isArray(o?.items) ? o.items : [])
        .map((it: any): SolarQuotationLineItem => {
          const part = normalizePart(it?.part);
          const flag = normalizePriceFlag(it?.price_flag);
          const qtyNum = it?.qty === null || it?.qty === undefined || it?.qty === '' ? null : Number(it.qty);
          const priceNum =
            it?.unit_price === null || it?.unit_price === undefined || it?.unit_price === ''
              ? null
              : Number(it.unit_price);
          return {
            id: makeUid(),
            part,
            description: String(it?.description || '').trim(),
            brand_origin: String(it?.brand_origin || '').trim(),
            warranty: String(it?.warranty || '-').trim() || '-',
            qty: qtyNum !== null && Number.isFinite(qtyNum) ? qtyNum : flag === 'normal' ? 1 : null,
            unit: String(it?.unit || (part === 'local' ? 'Pc' : 'Set')).trim() || 'Pc',
            unit_price: priceNum !== null && Number.isFinite(priceNum) ? Math.max(0, priceNum) : flag === 'normal' ? 0 : null,
            price_flag: flag,
          };
        })
        .filter((it: SolarQuotationLineItem) => it.description.length > 0);

      const hasForeign =
        Boolean(o?.include_foreign_part) || items.some((it) => it.part === 'foreign_dutiable' || it.part === 'foreign_service');
      const hasBattery =
        Boolean(o?.include_battery) || items.some((it) => /battery|ess|ems|kwh|bess/i.test(it.description));
      const capNum = Number(o?.pv_capacity_kwp);

      return {
        id: makeUid(),
        code: String(o?.code || `OPTION ${String.fromCharCode(65 + idx)}`).trim().toUpperCase(),
        title: String(o?.title || `Solar System Option ${String.fromCharCode(65 + idx)}`).trim(),
        subtitle: String(o?.subtitle || '').trim(),
        pv_capacity_kwp: Number.isFinite(capNum) && capNum > 0 ? capNum : 0,
        include_foreign_part: hasForeign,
        include_battery: hasBattery,
        items,
      };
    })
    .filter((o) => o.items.length > 0 || o.title.length > 0);

  const packages: SolarQuotationPackage[] = (Array.isArray(raw.packages) ? raw.packages : [])
    .map((p: any, idx: number): SolarQuotationPackage => ({
      id: makeUid(),
      code: String(p?.code || `Package ${String.fromCharCode(65 + idx)}`).trim(),
      name: String(p?.name || 'Structure').trim(),
      rate_bdt_per_wp: Number.isFinite(Number(p?.rate_bdt_per_wp)) ? Math.max(0, Number(p.rate_bdt_per_wp)) : 0,
    }))
    .filter((p) => p.name.length > 0 && p.rate_bdt_per_wp >= 0);

  const optional_items: SolarQuotationOptionalItem[] = (Array.isArray(raw.optional_items) ? raw.optional_items : [])
    .map((it: any): SolarQuotationOptionalItem => {
      const flagRaw = String(it?.price_flag || 'at_actual').toLowerCase();
      const price_flag: 'normal' | 'at_actual' | 'client_scope' = flagRaw.includes('client')
        ? 'client_scope'
        : flagRaw.includes('normal') || (Number.isFinite(Number(it?.unit_price)) && Number(it?.unit_price) > 0)
          ? 'normal'
          : 'at_actual';
      const qtyNum = it?.qty === null || it?.qty === undefined || it?.qty === '' ? null : Number(it.qty);
      const priceNum =
        it?.unit_price === null || it?.unit_price === undefined || it?.unit_price === '' ? null : Number(it.unit_price);
      return {
        id: makeUid(),
        category: String(it?.category || 'Optional Item').trim(),
        description: String(it?.description || '').trim(),
        brand_origin: String(it?.brand_origin || '').trim(),
        qty: qtyNum !== null && Number.isFinite(qtyNum) ? qtyNum : 1,
        unit: String(it?.unit || 'Lot').trim() || 'Lot',
        unit_price: priceNum !== null && Number.isFinite(priceNum) ? Math.max(0, priceNum) : null,
        currency: String(it?.currency || '').toUpperCase() === 'USD' ? 'USD' : 'BDT',
        price_flag,
        remarks: String(it?.remarks || 'If required after physical site visit.').trim(),
      };
    })
    .filter((it) => it.description.length > 0);

  const taxModeRaw = String(raw.tax_mode || 'exclusive').toLowerCase();
  const tax_mode: SolarQuotationTaxMode =
    taxModeRaw === 'inclusive' ? 'inclusive' : taxModeRaw === 'custom' ? 'custom' : 'exclusive';

  const capGlobal = Number(raw.capacity_kwp);
  const fxVal = Number(raw.fx_rate_usd_bdt);
  const govtVal = Number(raw.govt_duty_pct);
  const commVal = Number(raw.commercial_duty_pct);
  const eqVatVal = Number(raw.equipment_vat_pct);
  const srvVatVal = Number(raw.service_vat_pct);
  const aitVal = Number(raw.ait_pct);

  const th = raw.terms_hints && typeof raw.terms_hints === 'object' ? raw.terms_hints : {};
  const validMilestones = Array.isArray(th.payment_local_milestones)
    ? th.payment_local_milestones
        .map((m: any) => ({ label: String(m?.label || '').trim(), pct: Number(m?.pct) || 0 }))
        .filter((m: { label: string; pct: number }) => m.label.length > 0 && m.pct > 0)
    : undefined;

  return {
    ref_no: String(raw.ref_no || '').trim(),
    quote_date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.quote_date || ''))
      ? String(raw.quote_date)
      : new Date().toISOString().slice(0, 10),
    client_org: String(raw.client_org || '').trim(),
    client_designation: String(raw.client_designation || '').trim(),
    client_name: String(raw.client_name || '').trim(),
    client_address: String(raw.client_address || '').trim(),
    project_address: String(raw.project_address || '').trim(),
    subject: String(raw.subject || '').trim(),
    intro_text: String(raw.intro_text || '').trim(),
    capacity_kwp:
      Number.isFinite(capGlobal) && capGlobal > 0
        ? capGlobal
        : options[0]?.pv_capacity_kwp || 0,
    fx_rate_usd_bdt: Number.isFinite(fxVal) && fxVal > 0 ? fxVal : defaults.fx,
    govt_duty_pct: Number.isFinite(govtVal) && govtVal >= 0 ? govtVal : defaults.govtDuty,
    commercial_duty_pct: Number.isFinite(commVal) && commVal >= 0 ? commVal : defaults.commDuty,
    tax_mode,
    equipment_vat_pct: Number.isFinite(eqVatVal) && eqVatVal >= 0 ? eqVatVal : defaults.eqVat,
    service_vat_pct: Number.isFinite(srvVatVal) && srvVatVal >= 0 ? srvVatVal : defaults.srvVat,
    ait_pct: Number.isFinite(aitVal) && aitVal >= 0 ? aitVal : defaults.ait,
    options,
    packages,
    optional_items,
    terms_hints: {
      validity_days: Number.isFinite(Number(th.validity_days)) && Number(th.validity_days) > 0 ? Number(th.validity_days) : undefined,
      governing_law_type:
        th.governing_law_type === 'govt_ppr' || th.governing_law_type === 'private_commercial'
          ? th.governing_law_type
          : undefined,
      warranty_inverter_years:
        Number.isFinite(Number(th.warranty_inverter_years)) && Number(th.warranty_inverter_years) >= 0
          ? Number(th.warranty_inverter_years)
          : undefined,
      warranty_battery_years:
        Number.isFinite(Number(th.warranty_battery_years)) && Number(th.warranty_battery_years) >= 0
          ? Number(th.warranty_battery_years)
          : undefined,
      warranty_panel_years:
        Number.isFinite(Number(th.warranty_panel_years)) && Number(th.warranty_panel_years) >= 0
          ? Number(th.warranty_panel_years)
          : undefined,
      work_duration_text: th.work_duration_text ? String(th.work_duration_text).trim() : undefined,
      delivery_local_text: th.delivery_local_text ? String(th.delivery_local_text).trim() : undefined,
      delivery_foreign_text: th.delivery_foreign_text ? String(th.delivery_foreign_text).trim() : undefined,
      payment_foreign_text: th.payment_foreign_text ? String(th.payment_foreign_text).trim() : undefined,
      payment_local_milestones: validMilestones && validMilestones.length > 0 ? validMilestones : undefined,
      extra_notes: th.extra_notes ? String(th.extra_notes).trim() : undefined,
    },
    verification_notes: Array.isArray(raw.verification_notes)
      ? raw.verification_notes.map((n: any) => String(n || '').trim()).filter(Boolean)
      : [],
  };
}

export async function parseQuotationSpreadsheetWithAi(params: {
  buffer: Buffer;
  filename: string;
  companyName?: string;
  defaults: { fx: number; govtDuty: number; commDuty: number; eqVat: number; srvVat: number; ait: number };
}): Promise<{
  ok: boolean;
  preview?: SolarQuotationExcelImportPreview;
  sheetsSummary?: Array<{ name: string; rows: number }>;
  error?: string;
}> {
  const sheetData = await readSpreadsheetToCompactText(params.buffer, params.filename);
  if (!sheetData.ok) {
    return { ok: false, error: sheetData.error };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      error: 'GEMINI_API_KEY is not configured on the server. AI Excel verification is unavailable.',
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: EXCEL_AI_TIMEOUT_MS,
    },
  });

  const prompt = `You are a senior Bangladesh Solar EPC Commercial & Tender Engineer verifying an uploaded Excel/CSV quotation.
Read EVERY sheet carefully and convert it into clean structured JSON for our Quotation Manager.

Rules:
1. Issuing company context: "${params.companyName || 'Not specified'}".
2. NEVER invent fake prices or quantities. Copy exact numbers from the sheet (use unit_price: null with price_flag: "client_scope" / "at_actual" / "as_required" / "per_package" when a row is marked Client Scope, At Actual, As Required, or Per Package).
3. Classify every line item's "part" accurately:
   - "foreign_dutiable": imported equipment/goods & international freight priced in USD (customs duty applies!).
   - "foreign_service": foreign installation, commissioning, supervision, or training priced in USD (NO customs duty!).
   - "local": local supply, civil/structure, cables, switchgear, transport, local installation priced in BDT.
4. Multiple sheets or distinct blocks labeled Option A / Option B / Option C / Hybrid / On-Grid must become separate entries in "options". Do NOT merge separate options together.
5. If there is a Turnkey Package rate table (e.g., Package A RCC 48 BDT/Wp, Package B Steel 52 BDT/Wp, Package C Ground 55 BDT/Wp), extract them into "packages".
6. Any items labeled "Optional", "If Required", "Site Visit Dependent", "Extra if needed" (like Lightning Arrester, Earthing, SPD, Waterproofing, Utility Meter) go into "optional_items", NOT into the main options total.
7. Skip pure subtotal/grand-total/header/amount-in-words rows from "items" so totals are never double-counted.
8. Carefully read FX rate (USD to BDT), Govt. Duty-Exempted %, Commercial Duty %, VAT/Tax mode ("exclusive", "inclusive", or "custom"), Equipment VAT %, Service VAT %, and AIT %. Defaults if absent: FX ${params.defaults.fx}, Govt Duty ${params.defaults.govtDuty}%, Commercial Duty ${params.defaults.commDuty}%.
9. Extract any T&C hints (validity days, govt_ppr vs private_commercial, inverter/battery/panel warranty years, payment milestones summing to 100%).
10. Add concise, helpful "verification_notes" pointing out:
    - What sheets/options/packages were mapped
    - Any row whose price/qty looked ambiguous, missing, or contradicted another row/total
    - Any foreign service/installation item you kept non-dutiable (or spotted as potentially misclassified)
    - Whether the sheet says VAT/Tax exclusive vs inclusive

Uploaded file: ${params.filename}
Spreadsheet content:
${sheetData.text}

Return ONLY a valid JSON object matching this exact structure:
{
  "ref_no": "",
  "quote_date": "YYYY-MM-DD",
  "client_org": "",
  "client_designation": "",
  "client_name": "",
  "client_address": "",
  "project_address": "",
  "subject": "",
  "intro_text": "",
  "capacity_kwp": 0,
  "fx_rate_usd_bdt": ${params.defaults.fx},
  "govt_duty_pct": ${params.defaults.govtDuty},
  "commercial_duty_pct": ${params.defaults.commDuty},
  "tax_mode": "exclusive",
  "equipment_vat_pct": ${params.defaults.eqVat},
  "service_vat_pct": ${params.defaults.srvVat},
  "ait_pct": ${params.defaults.ait},
  "options": [
    {
      "code": "OPTION A",
      "title": "...",
      "subtitle": "",
      "pv_capacity_kwp": 0,
      "include_foreign_part": false,
      "include_battery": false,
      "items": [
        {
          "part": "local",
          "description": "...",
          "brand_origin": "",
          "warranty": "-",
          "qty": 1,
          "unit": "Pc",
          "unit_price": 0,
          "price_flag": "normal"
        }
      ]
    }
  ],
  "packages": [
    { "code": "Package A", "name": "RCC Structure", "rate_bdt_per_wp": 48, "remarks": "" }
  ],
  "optional_items": [
    {
      "category": "Lightning Protection",
      "description": "...",
      "brand_origin": "",
      "qty": 1,
      "unit": "Set",
      "unit_price": null,
      "currency": "BDT",
      "price_flag": "at_actual",
      "remarks": "If required after physical site visit"
    }
  ],
  "terms_hints": {
    "validity_days": 15,
    "governing_law_type": "govt_ppr",
    "warranty_inverter_years": 5,
    "warranty_battery_years": 0,
    "warranty_panel_years": 25,
    "work_duration_text": "",
    "delivery_local_text": "",
    "delivery_foreign_text": "",
    "payment_foreign_text": "",
    "payment_local_milestones": [{ "label": "With Work Order", "pct": 60 }],
    "extra_notes": ""
  },
  "verification_notes": ["Short clear note about what was extracted or needs double-check"]
}`;

  const models = [GEMINI_MODEL_PRIMARY, GEMINI_MODEL_FALLBACK];
  const requestOptions = { maxRetries: 0, timeout: EXCEL_AI_TIMEOUT_MS };
  let lastErr: unknown = null;

  for (const model of models) {
    try {
      const callParams: Record<string, unknown> = {
        model,
        input: prompt,
        response_format: { type: 'text', mime_type: 'application/json' },
        store: false,
      };
      if (model === GEMINI_MODEL_PRIMARY) {
        callParams.generation_config = { thinking_level: 'low' };
      }
      const res = await (ai.interactions.create as any)(callParams, requestOptions);
      const rawText =
        typeof res?.output_text === 'string'
          ? res.output_text
          : Array.isArray(res?.outputs)
            ? res.outputs.map((o: any) => o?.text || '').join('\n')
            : '';
      const cleaned = rawText.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start !== -1 && end > start) {
        const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, any>;
        const preview = sanitizeExtractedPreview(parsed, params.defaults);
        if (preview.options.length === 0 && preview.packages.length === 0) {
          preview.verification_notes.unshift(
            'No priced line items or packages were clearly detected. Please double-check the sheet structure before importing.'
          );
        }
        return { ok: true, preview, sheetsSummary: sheetData.sheetsSummary };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    ok: false,
    error: lastErr instanceof Error ? lastErr.message : 'AI could not parse this Excel file.',
  };
}

export async function buildQuotationExcelTemplateBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Office Management';

  const info = wb.addWorksheet('Quotation_Info');
  info.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 52 },
  ];
  info.addRows([
    { field: 'Ref No', value: 'QT-2026-001' },
    { field: 'Date (YYYY-MM-DD)', value: new Date().toISOString().slice(0, 10) },
    { field: 'Client Organization', value: 'Example Client Ltd.' },
    { field: 'Client Designation', value: 'The Executive Engineer' },
    { field: 'Client Address', value: 'Dhaka, Bangladesh' },
    { field: 'Project Site Address', value: 'Gazipur, Bangladesh' },
    { field: 'Subject', value: 'Supply, Installation, Testing & Commissioning of 250 kWp Solar PV System' },
    { field: 'System Capacity (kWp)', value: 250 },
    { field: 'USD to BDT FX Rate', value: 125 },
    { field: 'Govt Duty %', value: 2 },
    { field: 'Commercial Duty %', value: 68 },
    { field: 'VAT & Tax Mode (exclusive/inclusive/custom)', value: 'exclusive' },
    { field: 'Validity (Days)', value: 15 },
    { field: 'Governing Law (govt_ppr/private_commercial)', value: 'govt_ppr' },
    { field: 'Warranty Inverter (Years)', value: 5 },
    { field: 'Warranty Battery (Years)', value: 5 },
    { field: 'Warranty Panel (Years)', value: 25 },
  ]);

  const items = wb.addWorksheet('Items');
  items.columns = [
    { header: 'Option Code', key: 'opt', width: 14 },
    { header: 'Option Title', key: 'title', width: 32 },
    { header: 'Part (local / foreign_dutiable / foreign_service)', key: 'part', width: 24 },
    { header: 'Description', key: 'desc', width: 36 },
    { header: 'Brand / Origin', key: 'brand', width: 22 },
    { header: 'Warranty', key: 'war', width: 12 },
    { header: 'Qty', key: 'qty', width: 12 },
    { header: 'Unit', key: 'unit', width: 10 },
    { header: 'Unit Price', key: 'price', width: 14 },
    { header: 'Price Flag (normal/client_scope/at_actual/as_required)', key: 'flag', width: 24 },
  ];
  items.addRows([
    { opt: 'OPTION A', title: '250 kWp Solar PV System', part: 'local', desc: 'Solar Panel', brand: 'Astroenergy / Equivalent', war: '25 Years', qty: 250000, unit: 'W', price: 26, flag: 'normal' },
    { opt: 'OPTION A', title: '250 kWp Solar PV System', part: 'local', desc: 'Inverter 100 kW', brand: 'Growatt / Equivalent', war: '5 Years', qty: 2, unit: 'Pc', price: 570000, flag: 'normal' },
    { opt: 'OPTION A', title: '250 kWp Solar PV System', part: 'local', desc: 'AC Cable', brand: 'BRB / Equivalent', war: '-', qty: '', unit: 'M', price: '', flag: 'client_scope' },
    { opt: 'OPTION A', title: '250 kWp Solar PV System', part: 'local', desc: 'Cable wiring, installation & commissioning', brand: 'Local', war: '-', qty: 1, unit: 'Job', price: 250000, flag: 'normal' },
  ]);

  const optSheet = wb.addWorksheet('Optional_If_Required');
  optSheet.columns = [
    { header: 'Category', key: 'cat', width: 22 },
    { header: 'Description', key: 'desc', width: 42 },
    { header: 'Qty', key: 'qty', width: 10 },
    { header: 'Unit', key: 'unit', width: 10 },
    { header: 'Est. Rate (BDT)', key: 'price', width: 16 },
    { header: 'Flag (at_actual/normal/client_scope)', key: 'flag', width: 22 },
    { header: 'Remarks', key: 'rem', width: 32 },
  ];
  optSheet.addRows([
    { cat: 'Lightning Protection', desc: 'Lightning Arrester with Mast & Down Conductor', qty: 1, unit: 'Set', price: '', flag: 'at_actual', rem: 'If required after site visit' },
    { cat: 'Earthing & Grounding', desc: 'Dedicated Solar Earthing Pit & Chamber', qty: 1, unit: 'Set', price: '', flag: 'at_actual', rem: 'If existing resistance > 2 Ohm' },
  ]);

  const pkgSheet = wb.addWorksheet('Packages_Optional');
  pkgSheet.columns = [
    { header: 'Package Code', key: 'code', width: 16 },
    { header: 'Structure / Type', key: 'name', width: 26 },
    { header: 'Rate (BDT/Wp)', key: 'rate', width: 16 },
    { header: 'Remarks', key: 'rem', width: 32 },
  ];
  pkgSheet.addRows([
    { code: 'Package A', name: 'RCC Structure', rate: 0, rem: 'Fill rate only if quoting per-Wp packages' },
  ]);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
