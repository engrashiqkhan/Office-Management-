import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import type { SolarPolicyRule } from '../src/types/office.ts';

const POLICY_KEY = 'bd_nem_active';
const GEMINI_MODEL_PRIMARY = 'gemini-helium';
const GEMINI_MODEL_FALLBACK = 'gemini-3.5-flash-lite';
const POLICY_CHECK_TIMEOUT_MS = 32000;
const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface PolicySource {
  title: string;
  url: string;
}

interface ParsedAmendmentResponse {
  has_amendment?: boolean;
  amendment_summary?: string;
  title?: string;
  version?: string;
  effective_date?: string;
  sanctioned_load_cap_pct?: number;
  single_phase_eligible?: boolean;
  prepaid_meter_eligible?: boolean;
  mandatory_roof_sqft?: number;
  mandatory_min_years?: number;
  maintenance_deduction_pct?: number;
  settlement_cycle?: string;
  battery_incentive_rate_bdt?: number;
  battery_incentive_cod_deadline?: string;
  battery_incentive_valid_until?: string;
  berc_avg_retail_tariff_bdt?: number;
  equipment_standard?: string;
  summary_points?: string[];
}

export function getActiveSolarPolicy(): SolarPolicyRule | null {
  try {
    const row = db
      .prepare('SELECT * FROM solar_policy_rules WHERE policy_key = ?')
      .get(POLICY_KEY) as SolarPolicyRule | undefined;
    return row || null;
  } catch {
    return null;
  }
}

export function updateSolarPolicyManual(patch: Partial<SolarPolicyRule>): SolarPolicyRule | null {
  const existing = getActiveSolarPolicy();
  if (!existing) return null;
  const now = new Date().toISOString();

  const nextAutoCheck =
    patch.auto_check_enabled !== undefined
      ? patch.auto_check_enabled ? 1 : 0
      : existing.auto_check_enabled;
  const nextTitle = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : existing.title;
  const nextVersion = typeof patch.version === 'string' && patch.version.trim() ? patch.version.trim() : existing.version;
  const nextEffectiveDate =
    typeof patch.effective_date === 'string' && patch.effective_date.trim()
      ? patch.effective_date.trim()
      : existing.effective_date;
  const nextCap = Number.isFinite(Number(patch.sanctioned_load_cap_pct))
    ? Number(patch.sanctioned_load_cap_pct)
    : existing.sanctioned_load_cap_pct;
  const nextSinglePhase =
    patch.single_phase_eligible !== undefined
      ? patch.single_phase_eligible ? 1 : 0
      : existing.single_phase_eligible;
  const nextPrepaid =
    patch.prepaid_meter_eligible !== undefined
      ? patch.prepaid_meter_eligible ? 1 : 0
      : existing.prepaid_meter_eligible;
  const nextRoofSqft = Number.isFinite(Number(patch.mandatory_roof_sqft))
    ? Number(patch.mandatory_roof_sqft)
    : existing.mandatory_roof_sqft;
  const nextMinYears = Number.isFinite(Number(patch.mandatory_min_years))
    ? Number(patch.mandatory_min_years)
    : existing.mandatory_min_years;
  const nextMaintDeduct = Number.isFinite(Number(patch.maintenance_deduction_pct))
    ? Number(patch.maintenance_deduction_pct)
    : existing.maintenance_deduction_pct;
  const nextSettlement =
    typeof patch.settlement_cycle === 'string' && patch.settlement_cycle.trim()
      ? patch.settlement_cycle.trim()
      : existing.settlement_cycle;
  const nextBatRate = Number.isFinite(Number(patch.battery_incentive_rate_bdt))
    ? Number(patch.battery_incentive_rate_bdt)
    : existing.battery_incentive_rate_bdt;
  const nextBatCod =
    typeof patch.battery_incentive_cod_deadline === 'string' && patch.battery_incentive_cod_deadline.trim()
      ? patch.battery_incentive_cod_deadline.trim()
      : existing.battery_incentive_cod_deadline;
  const nextBatValid =
    typeof patch.battery_incentive_valid_until === 'string' && patch.battery_incentive_valid_until.trim()
      ? patch.battery_incentive_valid_until.trim()
      : existing.battery_incentive_valid_until;
  const nextBercTariff = Number.isFinite(Number(patch.berc_avg_retail_tariff_bdt))
    ? Number(patch.berc_avg_retail_tariff_bdt)
    : existing.berc_avg_retail_tariff_bdt;
  const nextEquipStd =
    typeof patch.equipment_standard === 'string' && patch.equipment_standard.trim()
      ? patch.equipment_standard.trim()
      : existing.equipment_standard;
  const nextNote =
    typeof patch.last_amendment_note === 'string'
      ? patch.last_amendment_note.trim()
      : existing.last_amendment_note;

  db.prepare(`
    UPDATE solar_policy_rules SET
      title = ?,
      version = ?,
      effective_date = ?,
      sanctioned_load_cap_pct = ?,
      single_phase_eligible = ?,
      prepaid_meter_eligible = ?,
      mandatory_roof_sqft = ?,
      mandatory_min_years = ?,
      maintenance_deduction_pct = ?,
      settlement_cycle = ?,
      battery_incentive_rate_bdt = ?,
      battery_incentive_cod_deadline = ?,
      battery_incentive_valid_until = ?,
      berc_avg_retail_tariff_bdt = ?,
      equipment_standard = ?,
      auto_check_enabled = ?,
      last_amendment_note = ?,
      last_updated_at = ?
    WHERE policy_key = ?
  `).run(
    nextTitle,
    nextVersion,
    nextEffectiveDate,
    nextCap,
    nextSinglePhase,
    nextPrepaid,
    nextRoofSqft,
    nextMinYears,
    nextMaintDeduct,
    nextSettlement,
    nextBatRate,
    nextBatCod,
    nextBatValid,
    nextBercTariff,
    nextEquipStd,
    nextAutoCheck,
    nextNote,
    now,
    POLICY_KEY
  );

  return getActiveSolarPolicy();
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

function isQuotaOrRateLimitError(err: unknown): boolean {
  const anyErr = err as { status?: number; code?: number; message?: string } | null;
  if (anyErr?.status === 429 || anyErr?.code === 429) return true;
  const msg = String(anyErr?.message || err || '');
  return /\b429\b|RESOURCE_EXHAUSTED|exceeded your current quota|rate[\s-]*limit/i.test(msg);
}

function isAuthError(err: unknown): boolean {
  const anyErr = err as { status?: number; code?: number; message?: string } | null;
  if (anyErr?.status === 401 || anyErr?.status === 403 || anyErr?.code === 401 || anyErr?.code === 403) return true;
  const msg = String(anyErr?.message || err || '');
  return /\b401\b|\b403\b|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg);
}

function extractInteractionText(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  const textParts: string[] = [];
  for (const out of outputs) {
    if (out && out.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
      textParts.push(out.text);
    }
  }
  if (textParts.length > 0) return textParts.join('\n').trim();

  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (const step of steps) {
    if (step && step.type === 'model_output' && Array.isArray(step.content)) {
      for (const c of step.content) {
        if (c && c.type === 'text' && typeof c.text === 'string' && c.text.trim()) {
          textParts.push(c.text);
        }
      }
    }
  }
  return textParts.join('\n').trim();
}

function extractGroundingSources(interaction: any): PolicySource[] {
  const seen = new Set<string>();
  const sources: PolicySource[] = [];
  const pushSource = (url?: string, title?: string) => {
    if (!url || typeof url !== 'string') return;
    const cleanUrl = url.trim();
    if (!cleanUrl.startsWith('http')) return;
    if (seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    sources.push({
      title: (title || '').trim() || cleanUrl.replace(/^https?:\/\/(www\.)?/, '').split('/')[0],
      url: cleanUrl,
    });
  };

  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (const step of steps) {
    if (step && step.type === 'model_output' && Array.isArray(step.content)) {
      for (const c of step.content) {
        if (c && c.type === 'text' && Array.isArray(c.annotations)) {
          for (const ann of c.annotations) {
            if (ann && ann.type === 'url_citation') {
              pushSource(ann.url, ann.title);
            }
          }
        }
      }
    }
    if (step && step.grounding_metadata?.grounding_chunks) {
      for (const chunk of step.grounding_metadata.grounding_chunks) {
        pushSource(chunk?.web?.uri, chunk?.web?.title);
      }
    }
  }

  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  for (const out of outputs) {
    if (Array.isArray(out?.annotations)) {
      for (const ann of out.annotations) {
        if (ann && ann.type === 'url_citation') {
          pushSource(ann.url, ann.title);
        }
      }
    }
  }

  return sources.slice(0, 12);
}

function parseJsonSafely<T>(raw: string): T | null {
  const cleaned = (raw || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(cleaned.slice(first, last + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function mergeSources(existingJson: string, foundSources: PolicySource[]): PolicySource[] {
  let existing: PolicySource[] = [];
  try {
    const parsed = JSON.parse(existingJson || '[]');
    if (Array.isArray(parsed)) existing = parsed.filter((s) => s && typeof s.url === 'string');
  } catch {
    existing = [];
  }
  const seen = new Set<string>();
  const merged: PolicySource[] = [];
  for (const s of [...foundSources, ...existing]) {
    const u = String(s.url || '').trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    merged.push({ title: String(s.title || u).trim(), url: u });
  }
  return merged.slice(0, 12);
}

let inFlightPolicyCheck: Promise<any> | null = null;

export async function checkAndUpdateSolarPolicyOnline(opts?: {
  force?: boolean;
}): Promise<{
  updated: boolean;
  status: 'current' | 'updated' | 'error' | 'offline';
  policy: SolarPolicyRule | null;
  message: string;
  newAmendments: string[];
}> {
  if (inFlightPolicyCheck) return inFlightPolicyCheck;

  const task = (async () => {
    const current = getActiveSolarPolicy();
    if (!current) {
      return {
        updated: false,
        status: 'error' as const,
        policy: null,
        message: 'Active Net Metering policy record not found in database.',
        newAmendments: [],
      };
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const now = new Date().toISOString();

    if (!apiKey) {
      db.prepare('UPDATE solar_policy_rules SET check_status = ? WHERE policy_key = ?').run('offline', POLICY_KEY);
      return {
        updated: false,
        status: 'offline' as const,
        policy: getActiveSolarPolicy(),
        message: 'Online auto-check skipped: GEMINI_API_KEY is not configured on this server. Showing last verified Net Metering Guidelines 2025/2026.',
        newAmendments: [],
      };
    }

    const todayStr = now.slice(0, 10);
    const prompt = `Search official Bangladesh government & energy sources (Power Division powerdivision.gov.bd, SREDA sreda.gov.bd, BERC berc.org.bd, and reputable Bangladesh energy news) as of ${todayStr} for the LATEST Bangladesh Net Metering Guidelines, amendments, mandatory rooftop solar circulars, battery-backed solar export incentives, and BERC average retail electricity tariff.

Currently stored policy in our system:
- Title: ${current.title}
- Version: ${current.version}
- Effective Date: ${current.effective_date}
- Sanctioned Load Cap (%): ${current.sanctioned_load_cap_pct}
- Single-phase eligible: ${current.single_phase_eligible ? 'yes' : 'no'}
- Prepaid/smart meter eligible: ${current.prepaid_meter_eligible ? 'yes' : 'no'}
- Mandatory rooftop solar min roof area (sq ft): ${current.mandatory_roof_sqft}
- Mandatory min tenure (years): ${current.mandatory_min_years}
- Maintenance / distribution deduction (%): ${current.maintenance_deduction_pct}
- Settlement cycle: ${current.settlement_cycle}
- Battery-backed export incentive (BDT/kWh): ${current.battery_incentive_rate_bdt}
- Battery incentive COD deadline: ${current.battery_incentive_cod_deadline}
- Battery incentive valid until: ${current.battery_incentive_valid_until}
- BERC weighted avg retail tariff (BDT/kWh): ${current.berc_avg_retail_tariff_bdt}
- Equipment standard: ${current.equipment_standard}

Task:
1. Check if ANY newer amendment, circular, tariff revision, or guideline change has been officially issued AFTER ${current.effective_date} (or if any stored numeric value above is now outdated).
2. Be strictly factual. Do NOT invent amendments or change values without official source backing.
3. Return ONLY a valid JSON object (no markdown commentary outside JSON) with these exact keys:
{
  "has_amendment": boolean,
  "amendment_summary": string,
  "title": string,
  "version": string,
  "effective_date": "YYYY-MM-DD",
  "sanctioned_load_cap_pct": number,
  "single_phase_eligible": boolean,
  "prepaid_meter_eligible": boolean,
  "mandatory_roof_sqft": number,
  "mandatory_min_years": number,
  "maintenance_deduction_pct": number,
  "settlement_cycle": string,
  "battery_incentive_rate_bdt": number,
  "battery_incentive_cod_deadline": "YYYY-MM-DD",
  "battery_incentive_valid_until": "YYYY-MM-DD",
  "berc_avg_retail_tariff_bdt": number,
  "equipment_standard": string,
  "summary_points": string[]
}`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
        timeout: POLICY_CHECK_TIMEOUT_MS,
      },
    });

    const requestOptions = { maxRetries: 0, timeout: POLICY_CHECK_TIMEOUT_MS };

    let interaction: any = null;
    try {
      try {
        interaction = await withTimeout(
          ai.interactions.create(
            {
              model: GEMINI_MODEL_PRIMARY,
              input: prompt,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'low' },
              store: false,
            },
            requestOptions
          ),
          POLICY_CHECK_TIMEOUT_MS,
          'Net Metering Online Policy Check'
        );
      } catch (primaryErr) {
        if (isQuotaOrRateLimitError(primaryErr) || isAuthError(primaryErr)) {
          throw primaryErr;
        }
        console.warn(
          `[PolicyUpdater] Primary model (${GEMINI_MODEL_PRIMARY}) failed, retrying with ${GEMINI_MODEL_FALLBACK}:`,
          primaryErr instanceof Error ? primaryErr.message : primaryErr
        );
        interaction = await withTimeout(
          ai.interactions.create(
            {
              model: GEMINI_MODEL_FALLBACK,
              input: prompt,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'minimal' },
              store: false,
            },
            requestOptions
          ),
          POLICY_CHECK_TIMEOUT_MS,
          'Net Metering Online Policy Check (fallback)'
        );
      }
    } catch (netErr) {
      if (isQuotaOrRateLimitError(netErr)) {
        db.prepare('UPDATE solar_policy_rules SET check_status = ?, last_checked_at = ? WHERE policy_key = ?').run(
          'offline',
          now,
          POLICY_KEY
        );
        return {
          updated: false,
          status: 'offline' as const,
          policy: getActiveSolarPolicy(),
          message: `Live web search quota limit reached (429) — using last verified ${current.version}. Attach a billing-enabled API key in Settings > Secrets for live search updates, or edit rules manually.`,
          newAmendments: [],
        };
      }
      if (isAuthError(netErr)) {
        db.prepare('UPDATE solar_policy_rules SET check_status = ?, last_checked_at = ? WHERE policy_key = ?').run(
          'error',
          now,
          POLICY_KEY
        );
        return {
          updated: false,
          status: 'error' as const,
          policy: getActiveSolarPolicy(),
          message: 'Online check paused: please check your Gemini API key in Settings > Secrets.',
          newAmendments: [],
        };
      }
      const msg = netErr instanceof Error ? netErr.message : 'Unable to reach online sources.';
      db.prepare('UPDATE solar_policy_rules SET check_status = ?, last_checked_at = ? WHERE policy_key = ?').run(
        'error',
        now,
        POLICY_KEY
      );
      return {
        updated: false,
        status: 'error' as const,
        policy: getActiveSolarPolicy(),
        message: `Online check could not complete: ${msg}`,
        newAmendments: [],
      };
    }

    const rawText = extractInteractionText(interaction);
    const parsed = parseJsonSafely<ParsedAmendmentResponse>(rawText);
    const webSources = extractGroundingSources(interaction);
    const mergedSources = mergeSources(current.sources_json, webSources);

    if (!parsed) {
      db.prepare('UPDATE solar_policy_rules SET check_status = ?, last_checked_at = ?, sources_json = ? WHERE policy_key = ?').run(
        'current',
        now,
        JSON.stringify(mergedSources),
        POLICY_KEY
      );
      return {
        updated: false,
        status: 'current' as const,
        policy: getActiveSolarPolicy(),
        message: 'Checked online sources — no structured amendment changes parsed. Existing policy remains active.',
        newAmendments: [],
      };
    }

    const newAmendments: string[] = [];
    const safeNum = (val: unknown, fallback: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
    };
    const safeStr = (val: unknown, fallback: string) =>
      typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;

    const nextCap = safeNum(parsed.sanctioned_load_cap_pct, current.sanctioned_load_cap_pct, 10, 500);
    if (nextCap !== current.sanctioned_load_cap_pct) {
      newAmendments.push(`Sanctioned load cap: ${current.sanctioned_load_cap_pct}% → ${nextCap}%`);
    }
    const nextSingle =
      typeof parsed.single_phase_eligible === 'boolean'
        ? parsed.single_phase_eligible ? 1 : 0
        : current.single_phase_eligible;
    if (nextSingle !== current.single_phase_eligible) {
      newAmendments.push(`Single-phase eligibility: ${current.single_phase_eligible ? 'Yes' : 'No'} → ${nextSingle ? 'Yes' : 'No'}`);
    }
    const nextPrepaid =
      typeof parsed.prepaid_meter_eligible === 'boolean'
        ? parsed.prepaid_meter_eligible ? 1 : 0
        : current.prepaid_meter_eligible;
    if (nextPrepaid !== current.prepaid_meter_eligible) {
      newAmendments.push(`Prepaid/smart meter eligibility: ${current.prepaid_meter_eligible ? 'Yes' : 'No'} → ${nextPrepaid ? 'Yes' : 'No'}`);
    }
    const nextRoof = safeNum(parsed.mandatory_roof_sqft, current.mandatory_roof_sqft, 100, 100000);
    if (nextRoof !== current.mandatory_roof_sqft) {
      newAmendments.push(`Mandatory roof threshold: ${current.mandatory_roof_sqft} → ${nextRoof} sq ft`);
    }
    const nextYears = safeNum(parsed.mandatory_min_years, current.mandatory_min_years, 5, 50);
    if (nextYears !== current.mandatory_min_years) {
      newAmendments.push(`Mandatory solar tenure: ${current.mandatory_min_years} → ${nextYears} yrs`);
    }
    const nextMaint = safeNum(parsed.maintenance_deduction_pct, current.maintenance_deduction_pct, 0, 50);
    if (nextMaint !== current.maintenance_deduction_pct) {
      newAmendments.push(`Maintenance deduction: ${current.maintenance_deduction_pct}% → ${nextMaint}%`);
    }
    const nextBatRate = safeNum(parsed.battery_incentive_rate_bdt, current.battery_incentive_rate_bdt, 0, 100);
    if (Math.abs(nextBatRate - current.battery_incentive_rate_bdt) > 0.01) {
      newAmendments.push(`Battery export incentive: Tk ${current.battery_incentive_rate_bdt} → Tk ${nextBatRate}/kWh`);
    }
    const nextBerc = safeNum(parsed.berc_avg_retail_tariff_bdt, current.berc_avg_retail_tariff_bdt, 2, 100);
    if (Math.abs(nextBerc - current.berc_avg_retail_tariff_bdt) > 0.01) {
      newAmendments.push(`BERC avg retail tariff: Tk ${current.berc_avg_retail_tariff_bdt} → Tk ${nextBerc}/kWh`);
    }
    const nextBatCod = safeStr(parsed.battery_incentive_cod_deadline, current.battery_incentive_cod_deadline);
    if (nextBatCod !== current.battery_incentive_cod_deadline) {
      newAmendments.push(`Battery incentive COD deadline: ${current.battery_incentive_cod_deadline} → ${nextBatCod}`);
    }
    const nextBatValid = safeStr(parsed.battery_incentive_valid_until, current.battery_incentive_valid_until);
    if (nextBatValid !== current.battery_incentive_valid_until) {
      newAmendments.push(`Battery incentive valid until: ${current.battery_incentive_valid_until} → ${nextBatValid}`);
    }
    const nextVersion = safeStr(parsed.version, current.version);
    const nextEffective = safeStr(parsed.effective_date, current.effective_date);
    if (nextVersion !== current.version) {
      newAmendments.push(`Policy version: ${current.version} → ${nextVersion}`);
    }
    const nextTitle = safeStr(parsed.title, current.title);
    const nextSettlement = safeStr(parsed.settlement_cycle, current.settlement_cycle);
    const nextEquip = safeStr(parsed.equipment_standard, current.equipment_standard);
    const nextPoints =
      Array.isArray(parsed.summary_points) && parsed.summary_points.length >= 3
        ? parsed.summary_points.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 12)
        : null;

    const didChange = newAmendments.length > 0 || (parsed.has_amendment === true && nextEffective > current.effective_date);

    if (didChange) {
      const note =
        safeStr(parsed.amendment_summary, '') ||
        (newAmendments.length > 0
          ? `Auto-updated from online sources: ${newAmendments.join('; ')}.`
          : `Auto-updated to ${nextVersion} (${nextEffective}).`);
      db.prepare(`
        UPDATE solar_policy_rules SET
          title = ?,
          version = ?,
          effective_date = ?,
          sanctioned_load_cap_pct = ?,
          single_phase_eligible = ?,
          prepaid_meter_eligible = ?,
          mandatory_roof_sqft = ?,
          mandatory_min_years = ?,
          maintenance_deduction_pct = ?,
          settlement_cycle = ?,
          battery_incentive_rate_bdt = ?,
          battery_incentive_cod_deadline = ?,
          battery_incentive_valid_until = ?,
          berc_avg_retail_tariff_bdt = ?,
          equipment_standard = ?,
          summary_points_json = ?,
          sources_json = ?,
          last_checked_at = ?,
          last_updated_at = ?,
          check_status = 'updated',
          last_amendment_note = ?
        WHERE policy_key = ?
      `).run(
        nextTitle,
        nextVersion,
        nextEffective,
        nextCap,
        nextSingle,
        nextPrepaid,
        nextRoof,
        nextYears,
        nextMaint,
        nextSettlement,
        nextBatRate,
        nextBatCod,
        nextBatValid,
        nextBerc,
        nextEquip,
        nextPoints ? JSON.stringify(nextPoints) : current.summary_points_json,
        JSON.stringify(mergedSources),
        now,
        now,
        note,
        POLICY_KEY
      );
      return {
        updated: true,
        status: 'updated' as const,
        policy: getActiveSolarPolicy(),
        message: note,
        newAmendments,
      };
    }

    const noChangeNote =
      safeStr(parsed.amendment_summary, '') ||
      current.last_amendment_note ||
      'Verified online — no newer amendment found.';
    db.prepare(`
      UPDATE solar_policy_rules SET
        sources_json = ?,
        last_checked_at = ?,
        check_status = 'current',
        last_amendment_note = ?
      WHERE policy_key = ?
    `).run(JSON.stringify(mergedSources), now, opts?.force ? noChangeNote : current.last_amendment_note, POLICY_KEY);

    return {
      updated: false,
      status: 'current' as const,
      policy: getActiveSolarPolicy(),
      message: `Verified online (${todayStr}): Bangladesh Net Metering Guidelines are up to date (${current.version}).`,
      newAmendments: [],
    };
  })();

  inFlightPolicyCheck = task.finally(() => {
    inFlightPolicyCheck = null;
  });
  return inFlightPolicyCheck;
}

export function scheduleDailyPolicyAutoCheck() {
  setTimeout(async () => {
    try {
      const policy = getActiveSolarPolicy();
      if (!policy || !policy.auto_check_enabled) return;
      if (!process.env.GEMINI_API_KEY?.trim()) return;
      const lastCheckedMs = policy.last_checked_at ? new Date(policy.last_checked_at).getTime() : 0;
      if (lastCheckedMs && Date.now() - lastCheckedMs < AUTO_CHECK_INTERVAL_MS) return;
      const result = await checkAndUpdateSolarPolicyOnline({ force: false });
      console.info(`[PolicyUpdater] Auto-check (${result.status}): ${result.message}`);
    } catch (err) {
      console.warn('[PolicyUpdater] Safe auto-check skipped:', err instanceof Error ? err.message : err);
    }
  }, 8000);
}
