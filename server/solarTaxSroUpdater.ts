import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import type { SolarTaxSroRule } from '../src/types/office.ts';

const SRO_KEY = 'bd_solar_tax_sro_active';
const GEMINI_MODEL_PRIMARY = 'gemini-helium';
const GEMINI_MODEL_FALLBACK = 'gemini-3.5-flash-lite';
const CHECK_TIMEOUT_MS = 45000;
const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface SroSource {
  title: string;
  url: string;
}

interface ParsedSroResponse {
  has_update?: boolean;
  amendment_summary?: string;
  sro_no?: string;
  title?: string;
  effective_date?: string;
  hs_codes?: string;
  govt_duty_exempted_pct?: number;
  commercial_duty_pct?: number;
  local_supply_vat_pct?: number;
  service_install_vat_pct?: number;
  ait_pct?: number;
  summary_points?: string[];
  sources?: SroSource[];
}

export function getActiveSolarTaxSro(): SolarTaxSroRule | null {
  try {
    const row = db
      .prepare('SELECT * FROM solar_tax_sro_rules WHERE sro_key = ?')
      .get(SRO_KEY) as SolarTaxSroRule | undefined;
    return row || null;
  } catch {
    return null;
  }
}

export function updateSolarTaxSroManual(patch: Partial<SolarTaxSroRule>): SolarTaxSroRule | null {
  const existing = getActiveSolarTaxSro();
  if (!existing) return null;
  const now = new Date().toISOString();

  const numOr = (val: unknown, fallback: number, min = 0, max = 300) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const strOr = (val: unknown, fallback: string) =>
    typeof val === 'string' && val.trim() ? val.trim() : fallback;

  const nextAutoCheck =
    patch.auto_check_enabled !== undefined ? (patch.auto_check_enabled ? 1 : 0) : existing.auto_check_enabled;

  db.prepare(`
    UPDATE solar_tax_sro_rules SET
      sro_no = ?,
      title = ?,
      effective_date = ?,
      hs_codes = ?,
      govt_duty_exempted_pct = ?,
      commercial_duty_pct = ?,
      local_supply_vat_pct = ?,
      service_install_vat_pct = ?,
      ait_pct = ?,
      summary_points_json = ?,
      sources_json = ?,
      auto_check_enabled = ?,
      last_amendment_note = ?,
      last_updated_at = ?
    WHERE sro_key = ?
  `).run(
    strOr(patch.sro_no, existing.sro_no),
    strOr(patch.title, existing.title),
    strOr(patch.effective_date, existing.effective_date),
    strOr(patch.hs_codes, existing.hs_codes),
    numOr(patch.govt_duty_exempted_pct, existing.govt_duty_exempted_pct),
    numOr(patch.commercial_duty_pct, existing.commercial_duty_pct),
    numOr(patch.local_supply_vat_pct, existing.local_supply_vat_pct, 0, 100),
    numOr(patch.service_install_vat_pct, existing.service_install_vat_pct, 0, 100),
    numOr(patch.ait_pct, existing.ait_pct, 0, 100),
    typeof patch.summary_points_json === 'string' ? patch.summary_points_json : existing.summary_points_json,
    typeof patch.sources_json === 'string' ? patch.sources_json : existing.sources_json,
    nextAutoCheck,
    typeof patch.last_amendment_note === 'string' ? patch.last_amendment_note.trim() : existing.last_amendment_note,
    now,
    SRO_KEY
  );

  return getActiveSolarTaxSro();
}

function extractJsonBlock(text: string): ParsedSroResponse | null {
  const cleaned = text.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as ParsedSroResponse;
  } catch {
    return null;
  }
}

let inFlightSroCheck: Promise<{
  updated: boolean;
  status: 'current' | 'updated' | 'error' | 'offline';
  sro: SolarTaxSroRule | null;
  message: string;
}> | null = null;

export async function checkAndUpdateSolarTaxSroOnline(opts?: { force?: boolean }) {
  if (inFlightSroCheck) return inFlightSroCheck;

  const task = (async () => {
    const current = getActiveSolarTaxSro();
    if (!current) {
      return {
        updated: false,
        status: 'error' as const,
        sro: null,
        message: 'Tax/VAT/Duty SRO baseline record not found.',
      };
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      db.prepare(`UPDATE solar_tax_sro_rules SET check_status = 'offline', last_checked_at = ? WHERE sro_key = ?`).run(
        new Date().toISOString(),
        SRO_KEY
      );
      return {
        updated: false,
        status: 'offline' as const,
        sro: getActiveSolarTaxSro(),
        message: 'Online SRO auto-check is unavailable because GEMINI_API_KEY is not configured. Rates can still be updated manually.',
      };
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: CHECK_TIMEOUT_MS,
      },
    });

    const todayStr = new Date().toISOString().slice(0, 10);
    const prompt = `Search official Bangladesh NBR (nbr.gov.bd), Bangladesh Customs, Finance Act, and SREDA sources as of ${todayStr} for the CURRENT import duty, VAT, and AIT rates applicable to Solar PV equipment in Bangladesh (HS codes: 8541.43 PV modules, 8504.40 solar inverters, 8507.60 lithium-ion battery storage / ESS).

Current stored baseline:
- SRO No: ${current.sro_no}
- Effective Date: ${current.effective_date}
- Govt/Project Duty-Exempted %: ${current.govt_duty_exempted_pct}%
- Regular Commercial Import Total Tax Incidence (TTI) / Duty %: ${current.commercial_duty_pct}%
- Local Supply VAT %: ${current.local_supply_vat_pct}%
- Installation/Service VAT %: ${current.service_install_vat_pct}%
- AIT %: ${current.ait_pct}%

Return ONLY valid JSON (no markdown commentary) with these exact keys:
{
  "has_update": true/false,
  "amendment_summary": "concise summary of latest confirmed SRO/Finance Act change or confirmation",
  "sro_no": "official SRO number or Finance Act reference",
  "title": "concise title",
  "effective_date": "YYYY-MM-DD",
  "hs_codes": "relevant HS codes",
  "govt_duty_exempted_pct": number,
  "commercial_duty_pct": number,
  "local_supply_vat_pct": number,
  "service_install_vat_pct": number,
  "ait_pct": number,
  "summary_points": ["point 1", "point 2", "point 3"],
  "sources": [{"title": "source title", "url": "https://..."}]
}`;

    let rawText = '';
    const models = [GEMINI_MODEL_PRIMARY, GEMINI_MODEL_FALLBACK];
    let lastErr: unknown = null;

    const requestOptions = { maxRetries: 0, timeout: CHECK_TIMEOUT_MS };

    for (const model of models) {
      try {
        const callParams: Record<string, unknown> = {
          model,
          input: prompt,
          tools: [{ type: 'google_search' }],
          store: false,
        };
        if (model === GEMINI_MODEL_PRIMARY) {
          callParams.generation_config = { thinking_level: 'low' };
        }
        const res = await (ai.interactions.create as any)(callParams, requestOptions);
        const text =
          typeof res?.output_text === 'string'
            ? res.output_text
            : Array.isArray(res?.outputs)
              ? res.outputs.map((o: any) => o?.text || '').join('\n')
              : '';
        if (text && text.trim()) {
          rawText = text;
          break;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    const now = new Date().toISOString();
    if (!rawText) {
      const errMsg = lastErr instanceof Error ? lastErr.message : 'Unable to reach online SRO search right now.';
      const isTimeoutOrAbort = /abort|timeout|timed out/i.test(errMsg);
      db.prepare(`UPDATE solar_tax_sro_rules SET check_status = ?, last_checked_at = ?, last_amendment_note = ? WHERE sro_key = ?`).run(
        isTimeoutOrAbort ? 'offline' : 'error',
        now,
        isTimeoutOrAbort
          ? `Online check timed out (${todayStr}); keeping stored baseline.`
          : `Check failed (${todayStr}): ${errMsg.slice(0, 180)}`,
        SRO_KEY
      );
      return {
        updated: false,
        status: (isTimeoutOrAbort ? 'offline' : 'error') as 'offline' | 'error',
        sro: getActiveSolarTaxSro(),
        message: isTimeoutOrAbort
          ? 'Online SRO search timed out — keeping stored baseline rates. Try again anytime from Solar Hub → Catalog & SRO.'
          : `Online SRO check failed: ${errMsg}`,
      };
    }

    const parsed = extractJsonBlock(rawText);
    if (!parsed) {
      db.prepare(`UPDATE solar_tax_sro_rules SET check_status = 'current', last_checked_at = ? WHERE sro_key = ?`).run(
        now,
        SRO_KEY
      );
      return {
        updated: false,
        status: 'current' as const,
        sro: getActiveSolarTaxSro(),
        message: `Checked online (${todayStr}), no structured SRO update parsed. Stored baseline kept intact.`,
      };
    }

    const cleanSources: SroSource[] = Array.isArray(parsed.sources)
      ? parsed.sources
          .filter((s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
          .slice(0, 8)
          .map((s) => ({ title: String(s.title || s.url).slice(0, 120), url: String(s.url) }))
      : [];

    const existingSources = (() => {
      try {
        return JSON.parse(current.sources_json || '[]') as SroSource[];
      } catch {
        return [];
      }
    })();
    const mergedSources = [...cleanSources];
    for (const old of existingSources) {
      if (old?.url && !mergedSources.some((s) => s.url === old.url)) mergedSources.push(old);
    }

    const validPct = (n: unknown, fallback: number, max = 300) => {
      const v = Number(n);
      return Number.isFinite(v) && v >= 0 && v <= max ? v : fallback;
    };

    if (parsed.has_update || opts?.force) {
      const nextPoints =
        Array.isArray(parsed.summary_points) && parsed.summary_points.length > 0
          ? JSON.stringify(parsed.summary_points.map((p) => String(p).trim()).filter(Boolean).slice(0, 8))
          : current.summary_points_json;
      const note =
        (typeof parsed.amendment_summary === 'string' && parsed.amendment_summary.trim()) ||
        `Checked online on ${todayStr}`;

      const changed = Boolean(
        parsed.has_update === true ||
          (typeof parsed.sro_no === 'string' && parsed.sro_no.trim() && parsed.sro_no.trim() !== current.sro_no)
      );

      db.prepare(`
        UPDATE solar_tax_sro_rules SET
          sro_no = ?,
          title = ?,
          effective_date = ?,
          hs_codes = ?,
          govt_duty_exempted_pct = ?,
          commercial_duty_pct = ?,
          local_supply_vat_pct = ?,
          service_install_vat_pct = ?,
          ait_pct = ?,
          summary_points_json = ?,
          sources_json = ?,
          last_checked_at = ?,
          last_updated_at = ?,
          check_status = ?,
          last_amendment_note = ?
        WHERE sro_key = ?
      `).run(
        typeof parsed.sro_no === 'string' && parsed.sro_no.trim() ? parsed.sro_no.trim().slice(0, 140) : current.sro_no,
        typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 180) : current.title,
        typeof parsed.effective_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.effective_date)
          ? parsed.effective_date
          : current.effective_date,
        typeof parsed.hs_codes === 'string' && parsed.hs_codes.trim() ? parsed.hs_codes.trim().slice(0, 220) : current.hs_codes,
        validPct(parsed.govt_duty_exempted_pct, current.govt_duty_exempted_pct),
        validPct(parsed.commercial_duty_pct, current.commercial_duty_pct),
        validPct(parsed.local_supply_vat_pct, current.local_supply_vat_pct, 100),
        validPct(parsed.service_install_vat_pct, current.service_install_vat_pct, 100),
        validPct(parsed.ait_pct, current.ait_pct, 100),
        nextPoints,
        JSON.stringify(mergedSources.slice(0, 10)),
        now,
        changed ? now : current.last_updated_at,
        changed ? 'updated' : 'current',
        note.slice(0, 400),
        SRO_KEY
      );

      return {
        updated: changed,
        status: (changed ? 'updated' : 'current') as 'updated' | 'current',
        sro: getActiveSolarTaxSro(),
        message: note,
      };
    }

    db.prepare(`UPDATE solar_tax_sro_rules SET sources_json = ?, last_checked_at = ?, check_status = 'current' WHERE sro_key = ?`).run(
      JSON.stringify(mergedSources.slice(0, 10)),
      now,
      SRO_KEY
    );

    return {
      updated: false,
      status: 'current' as const,
      sro: getActiveSolarTaxSro(),
      message: `Verified online (${todayStr}): Bangladesh Solar Tax/VAT/Duty SRO reference is up to date.`,
    };
  })();

  inFlightSroCheck = task.finally(() => {
    inFlightSroCheck = null;
  });
  return inFlightSroCheck;
}

export function scheduleDailyTaxSroAutoCheck() {
  setTimeout(async () => {
    try {
      const sro = getActiveSolarTaxSro();
      if (!sro || !sro.auto_check_enabled) return;
      if (!process.env.GEMINI_API_KEY?.trim()) return;
      const lastMs = sro.last_checked_at ? new Date(sro.last_checked_at).getTime() : 0;
      if (lastMs && Date.now() - lastMs < AUTO_CHECK_INTERVAL_MS) return;
      const result = await checkAndUpdateSolarTaxSroOnline({ force: false });
      console.info(`[TaxSroUpdater] Auto-check (${result.status}): ${result.message}`);
    } catch (err) {
      console.warn('[TaxSroUpdater] Auto-check skipped:', err instanceof Error ? err.message : err);
    }
  }, 22000);
}
