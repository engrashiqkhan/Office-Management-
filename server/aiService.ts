import { GoogleGenAI } from '@google/genai';

const GEMINI_MODEL_FAST = 'gemini-helium';
const GEMINI_MODEL_FALLBACK = 'gemini-3.5-flash-lite';
const AI_TIMEOUT_MS = 22000;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'AI key is not set up on this computer yet. Double-click SETUP_AI_KEY.bat once, paste your free Gemini API key from Google AI Studio, then restart Office Management.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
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

async function runInteractionWithFallback(
  ai: GoogleGenAI,
  params: {
    input: any;
    system_instruction?: string;
    response_format?: any;
    thinkingLevel?: 'minimal' | 'low';
    label: string;
  }
): Promise<any> {
  const level = params.thinkingLevel || 'minimal';
  try {
    return await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL_FAST,
        input: params.input,
        ...(params.system_instruction ? { system_instruction: params.system_instruction } : {}),
        ...(params.response_format ? { response_format: params.response_format } : {}),
        generation_config: { thinking_level: level },
        store: false,
      }),
      AI_TIMEOUT_MS,
      params.label
    );
  } catch (primaryErr) {
    console.warn(
      `[AI] Primary model (${GEMINI_MODEL_FAST}) failed for ${params.label}, retrying with ${GEMINI_MODEL_FALLBACK}:`,
      primaryErr instanceof Error ? primaryErr.message : primaryErr
    );
    return await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL_FALLBACK,
        input: params.input,
        ...(params.system_instruction ? { system_instruction: params.system_instruction } : {}),
        ...(params.response_format ? { response_format: params.response_format } : {}),
        store: false,
      }),
      AI_TIMEOUT_MS,
      `${params.label} (fallback)`
    );
  }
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

function parseJsonObjectFromText<T>(raw: string): T {
  const cleaned = (raw || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('AI returned an invalid JSON response. Please try again.');
  }
}

export interface OcrExtractedFields {
  detectedLanguage?: 'en' | 'bn' | 'mixed';
  suggestedDocName: string;
  suggestedDocNameBn?: string;
  suggestedCategory: string;
  caseNo?: string;
  thanaName?: string;
  thanaCaseNo?: string;
  thanaCaseDate?: string;
  courtNo?: string;
  courtLevel?: string;
  badiNames?: string[];
  bibadiNames?: string[];
  legalSections?: Array<{ act: string; section: string; titleEn?: string; titleBn?: string }>;
  nextHearingDate?: string;
  companyName?: string;
  companyNameBn?: string;
  companyType?: 'limited' | 'proprietorship';
  registrationNo?: string;
  incorporationDate?: string;
  tin?: string;
  etin?: string;
  bin?: string;
  tradeLicenseNo?: string;
  docDate?: string;
  validUntilYear?: string;
  validUntilDate?: string;
  projectTitle?: string;
  clientName?: string;
  feeAmountBdt?: number;
  feeType?: string;
  challanRef?: string;
  paymentDate?: string;
  summaryNotes: string;
}

export async function extractDocumentMetadataWithAi(opts: {
  buffer: Buffer;
  mimeType: string;
  originalName: string;
  targetScope: 'court_case' | 'company' | 'project' | 'general';
}): Promise<OcrExtractedFields> {
  const ai = getAiClient();
  const base64Data = opts.buffer.toString('base64');
  const isPdf = opts.mimeType === 'application/pdf' || opts.originalName.toLowerCase().endsWith('.pdf');
  const isImage = opts.mimeType.startsWith('image/');

  if (!isPdf && !isImage) {
    return {
      suggestedDocName: opts.originalName.replace(/\.[^.]+$/, ''),
      suggestedCategory: 'General',
      summaryNotes: 'OCR supports PDF and scanned image files (PNG/JPG/WEBP).',
    };
  }

  const contentBlock = isPdf
    ? {
        type: 'document' as const,
        data: base64Data,
        mime_type: 'application/pdf' as const,
      }
    : {
        type: 'image' as const,
        data: base64Data,
        mime_type: opts.mimeType || 'image/jpeg',
      };

  const prompt = `You are a Bangladesh Legal & Corporate Compliance Document OCR assistant.
Analyze the attached ${opts.targetScope.replace('_', ' ')} document ("${opts.originalName}") and extract structured fields in strict JSON.
CRITICAL BILINGUAL & CODE RULES:
- Convert ALL dates to YYYY-MM-DD (convert Bengali numerals ০-৯ to English ASCII digits 0-9 everywhere).
- NEVER write codes, registration numbers, eTIN, BIN, trade license numbers, case numbers, or years in Bengali script/digits — ALWAYS use English ASCII characters/digits.
- "suggestedDocName" and "companyName" MUST ALWAYS be clean, accurate ENGLISH. If the document is written in Bengali (বাংলা), translate/transliterate accurately into proper English in "suggestedDocName" and "companyName", and ALSO store the exact Bengali text in "suggestedDocNameBn" and "companyNameBn".
- Be flexible with messy, rotated, photographed, or partially cut-off scans — extract everything you can read reliably and leave unreadable fields empty rather than failing.
- UNIQUE IDENTIFIER PRIORITY (CRITICAL FOR AUTO-MATCHING): Carefully check headers, footers, stamps, tables, seals, and Bengali/English labels for:
  * "etin": 12-digit eTIN / TIN (টিন নম্বর / টিআইএন). Strip spaces/labels like "TIN:". If digits are blurry/cut off, leave empty "" instead of guessing!
  * "bin": 9-digit or 13-digit VAT BIN (মূসক নিবন্ধন নম্বর / বিআইএন). Strip spaces/labels. Never guess blurry digits.
  * "tradeLicenseNo": Full Trade License number (e.g. TRAD/DSCC/001234/2025, লাইসেন্স নং, ট্রেড লাইসেন্স নং) in clean English ASCII without prefix words like "No:".
  * "registrationNo": RJSC Registration / Incorporation No (e.g. C-123456/2022, S-12345, নিবন্ধন নম্বর) in clean English ASCII.
- COMPANY TYPE RULE (CRITICAL): Set "companyType" to "limited" if the company name ends with/contains Ltd, Ltd., Limited, Pvt, PLC, লিমিটেড, or লিঃ, OR if it has an RJSC incorporation number starting with C- / S-, OR if it's an MOA/AOA/Schedule X/Form XII. Otherwise set "companyType" to "proprietorship" (e.g. M/s ... or any trading/enterprise name without Ltd/Limited).
- If the document is in English only, leave "suggestedDocNameBn" and "companyNameBn" as empty string "".
- For renewal/validity documents (e.g. Trade License FY 2026-2027, certificate valid up to 30 June 2027, Audit Report FY 2025-2026), extract "validUntilYear" as the ending 4-digit year (e.g. "2027") and "validUntilDate" as YYYY-MM-DD if visible.
Return ONLY valid JSON matching this schema (leave unknown strings empty):
{
  "detectedLanguage": "One of: en, bn, mixed",
  "suggestedDocName": "Clear short ENGLISH document title e.g. Trade License / Certificate of Incorporation / Certified Order",
  "suggestedDocNameBn": "Original Bengali document title if document is in Bengali, otherwise empty string",
  "suggestedCategory": "English Category e.g. Trade License / Audit Report / RJSC Filing / Board Resolution / Bank Letter / Order Copy / Petition / eTIN / VAT Return / Agreement",
  "caseNo": "Case number with English prefix/digits e.g. CR 125/2026 or GR 07/2026",
  "thanaName": "Police Station name in English if FIR/GD",
  "thanaCaseNo": "Thana Mamla No in English digits if FIR",
  "thanaCaseDate": "YYYY-MM-DD",
  "courtNo": "Court number / bench name",
  "courtLevel": "One of: thana, cmm, cjm, sessions_judge, metropolitan_sessions, district_judge, high_court, appellate_division, artha_rin, labour, tribunal",
  "badiNames": ["Plaintiff / Complainant names"],
  "bibadiNames": ["Defendant / Accused names"],
  "legalSections": [{ "act": "Penal Code 1860", "section": "420", "titleEn": "Cheating", "titleBn": "প্রতারণা" }],
  "nextHearingDate": "YYYY-MM-DD",
  "companyName": "Company or Proprietorship name in clean ENGLISH",
  "companyNameBn": "Original Bengali company name if printed in Bengali, otherwise empty string",
  "companyType": "One of: limited, proprietorship",
  "registrationNo": "RJSC Reg / Incorporation No in English ASCII (e.g. C-123456/2022) — empty if not clearly readable",
  "incorporationDate": "YYYY-MM-DD",
  "etin": "12-digit eTIN in English digits — empty if not clearly readable",
  "bin": "9 or 13-digit VAT BIN in English digits — empty if not clearly readable",
  "tradeLicenseNo": "Trade license number in English ASCII (keep slashes/hyphens) — empty if not clearly readable",
  "docDate": "YYYY-MM-DD main document issue/order date if visible",
  "validUntilYear": "4-digit expiry/validity year in English digits e.g. 2027 (empty if permanent doc like MOA/AOA/Inc Cert)",
  "validUntilDate": "YYYY-MM-DD exact expiry/valid-until date if printed",
  "projectTitle": "Project title in English if project agreement/PPA/MoU/BOQ",
  "clientName": "Client name in English if visible",
  "feeAmountBdt": 0,
  "feeType": "If bill/challan/receipt, one of: trade_license, rjsc_annual, rjsc_filing, audit_fee, tax_fee, vat_fee, license_renewal, legal_court_fee, other, or empty string",
  "challanRef": "Challan / pay-order / invoice / receipt reference number in English digits",
  "paymentDate": "YYYY-MM-DD payment date if visible",
  "summaryNotes": "2-sentence plain summary of the document contents, key IDs found, and any uncertainty or blurry digits."
}`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'OCR extraction',
    thinkingLevel: 'minimal',
    input: [contentBlock, { type: 'text', text: prompt }],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          detectedLanguage: { type: 'string', enum: ['en', 'bn', 'mixed'] },
          suggestedDocName: { type: 'string' },
          suggestedDocNameBn: { type: 'string' },
          suggestedCategory: { type: 'string' },
          caseNo: { type: 'string' },
          thanaName: { type: 'string' },
          thanaCaseNo: { type: 'string' },
          thanaCaseDate: { type: 'string' },
          courtNo: { type: 'string' },
          courtLevel: { type: 'string' },
          badiNames: { type: 'array', items: { type: 'string' } },
          bibadiNames: { type: 'array', items: { type: 'string' } },
          legalSections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                act: { type: 'string' },
                section: { type: 'string' },
                titleEn: { type: 'string' },
                titleBn: { type: 'string' },
              },
            },
          },
          nextHearingDate: { type: 'string' },
          companyName: { type: 'string' },
          companyNameBn: { type: 'string' },
          companyType: { type: 'string', enum: ['limited', 'proprietorship'] },
          registrationNo: { type: 'string' },
          incorporationDate: { type: 'string' },
          etin: { type: 'string' },
          bin: { type: 'string' },
          tradeLicenseNo: { type: 'string' },
          docDate: { type: 'string' },
          validUntilYear: { type: 'string' },
          validUntilDate: { type: 'string' },
          projectTitle: { type: 'string' },
          clientName: { type: 'string' },
          feeAmountBdt: { type: 'number' },
          feeType: { type: 'string' },
          challanRef: { type: 'string' },
          paymentDate: { type: 'string' },
          summaryNotes: { type: 'string' },
        },
        required: ['suggestedDocName', 'suggestedCategory', 'summaryNotes'],
      },
    },
  });

  const normalizeDigits = (v?: string) =>
    String(v || '')
      .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
      .trim();

  const text = extractInteractionText(interaction);
  const parsed = parseJsonObjectFromText<Partial<OcrExtractedFields>>(text);
  const validYear = normalizeDigits(parsed.validUntilYear).replace(/[^\d]/g, '').slice(0, 4);
  const regNoClean = normalizeDigits(parsed.registrationNo);
  const combinedCoName = `${parsed.companyName || ''} ${parsed.companyNameBn || ''}`.trim();
  const inferredCompanyType: 'limited' | 'proprietorship' =
    /\b(ltd\.?|limited|plc|pvt\.?|private\s+ltd\.?|public\s+ltd\.?|co\.\s*ltd\.?)\b/i.test(combinedCoName) ||
    /(লিমিটেড|লিঃ|প্রাইভেট\s*লি|পাবলিক\s*লি|পিএলসি)/.test(combinedCoName) ||
    /^[CS]-\d{2,}/i.test(regNoClean)
      ? 'limited'
      : /\b(proprietor|proprietorship|sole\s+proprietor)\b/i.test(combinedCoName) ||
          /(প্রোপ্রাইটর|প্রোপ্রাইটরশিপ|মেসার্স)/.test(combinedCoName) ||
          parsed.companyType === 'proprietorship'
        ? 'proprietorship'
        : combinedCoName.length > 0
          ? 'proprietorship'
          : parsed.companyType === 'limited'
            ? 'limited'
            : 'proprietorship';
  return {
    detectedLanguage: parsed.detectedLanguage === 'bn' || parsed.detectedLanguage === 'mixed' ? parsed.detectedLanguage : 'en',
    suggestedDocName: parsed.suggestedDocName || opts.originalName.replace(/\.[^.]+$/, ''),
    suggestedDocNameBn: parsed.suggestedDocNameBn || '',
    suggestedCategory: parsed.suggestedCategory || 'General',
    caseNo: normalizeDigits(parsed.caseNo),
    thanaName: parsed.thanaName || '',
    thanaCaseNo: normalizeDigits(parsed.thanaCaseNo),
    thanaCaseDate: normalizeDigits(parsed.thanaCaseDate),
    courtNo: parsed.courtNo || '',
    courtLevel: parsed.courtLevel || '',
    badiNames: Array.isArray(parsed.badiNames) ? parsed.badiNames : [],
    bibadiNames: Array.isArray(parsed.bibadiNames) ? parsed.bibadiNames : [],
    legalSections: Array.isArray(parsed.legalSections) ? parsed.legalSections : [],
    nextHearingDate: normalizeDigits(parsed.nextHearingDate),
    companyName: parsed.companyName || '',
    companyNameBn: parsed.companyNameBn || '',
    companyType: inferredCompanyType,
    registrationNo: regNoClean,
    incorporationDate: normalizeDigits(parsed.incorporationDate),
    etin: normalizeDigits(parsed.etin),
    bin: normalizeDigits(parsed.bin),
    tradeLicenseNo: normalizeDigits(parsed.tradeLicenseNo),
    docDate: normalizeDigits(parsed.docDate),
    validUntilYear: validYear.length === 4 ? validYear : '',
    validUntilDate: normalizeDigits(parsed.validUntilDate),
    projectTitle: parsed.projectTitle || '',
    clientName: parsed.clientName || '',
    feeAmountBdt: typeof parsed.feeAmountBdt === 'number' && Number.isFinite(parsed.feeAmountBdt) ? parsed.feeAmountBdt : 0,
    feeType: parsed.feeType || '',
    challanRef: normalizeDigits(parsed.challanRef),
    paymentDate: normalizeDigits(parsed.paymentDate),
    summaryNotes: parsed.summaryNotes || '',
  };
}

export async function draftLegalOrComplianceDocWithAi(opts: {
  kind:
    | 'board_meeting_notice'
    | 'board_resolution_minutes'
    | 'bank_application'
    | 'ni_138_notice'
    | 'agm_condonation_petition'
    | 'time_petition'
    | 'rjsc_cover_letter'
    | 'client_update_email'
    | 'custom_legal';
  language: 'en' | 'bn' | 'bilingual';
  contextText: string;
  instructions?: string;
  fields?: Array<{ label: string; value: string; optional?: boolean }>;
}): Promise<{ title: string; draftText: string }> {
  const ai = getAiClient();
  const kindLabels: Record<string, string> = {
    board_meeting_notice:
      'Formal Notice of Meeting of the Board of Directors (Bangladesh Companies Act, 1994 — complete with Ref No, Date, Meeting Serial No, Day/Date/Time/Venue, numbered Agenda items, Quorum & Notice note, By Order of the Board signature block, and Distribution list to all Directors)',
    board_resolution_minutes:
      'Board Meeting Minutes AND Certified True Copy Extract of Board Resolution (Bangladesh Companies Act, 1994 — including Meeting Serial No, Date/Time/Venue, Present Directors / Chairperson / Quorum verification, leave of absence if any, agenda-by-agenda discussion, formal "RESOLVED THAT..." clauses with signatory authorization for Bank/RJSC/Tender/Agreement/Project, and Certified True Copy attestation block with Company Seal)',
    bank_application:
      'Formal Corporate Application Letter to Bank Branch Manager on Company Letterhead (Bangladesh banking practice — supports Account Opening, Signatory/Mandate Change with Board Resolution, Bank Statement / Solvency Certificate, Pay Order / BG / LC / OD / Loan / FDR, Online Banking activation, Audit Balance Confirmation, with Company Name, Reg No, eTIN/BIN, Account No, Branch, Subject, clear numbered requests, Enclosures list, and Authorized Signatory block)',
    ni_138_notice:
      'Statutory Legal Notice under Section 138 of the Negotiable Instruments Act, 1881 (Bangladesh — 30-day payment demand)',
    agm_condonation_petition:
      'Application under Section 81(2) / 85(3) of the Companies Act, 1994 before the High Court Division (Company Bench) for condonation of AGM delay',
    time_petition:
      'Court Time / Adjournment Petition (সময়ের আবেদন) for Bangladesh Subordinate / Magistrate / Judge Court',
    rjsc_cover_letter:
      'RJSC / NBR Compliance Forwarding Letter (Schedule X, Form XII, Audited Accounts, or PSR)',
    client_update_email:
      'Professional Client Briefing & Next-Action Update Letter/Email',
    custom_legal:
      'Flexible Bangladesh Legal, Corporate Governance, Banking, Solar/Project, or Official Letter Draft',
  };

  const templateGuidance: Record<string, string> = {
    board_meeting_notice:
      'Draft strictly following Bangladesh Companies Act 1994 corporate secretarial standards. Include: (1) Company Letterhead block with Reg No & Registered Office, (2) Ref No & Date, (3) Title: "NOTICE OF THE [Serial] MEETING OF THE BOARD OF DIRECTORS", (4) Formal notice addressing all Directors with exact Day, Date, Time, and Venue, (5) Clear numbered Agenda items (opening with Chairman confirmation & previous minutes confirmation, main business item(s), and ending with "Any other business with the permission of the Chair"), (6) Note on quorum/attendance, (7) "By Order of the Board" signature block, (8) Copy/Distribution list.',
    board_resolution_minutes:
      'Draft BOTH a crisp Board Meeting Minutes section AND a standalone detachable "CERTIFIED EXTRACT OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS" section (ready to print separately for Banks or RJSC!). Include: quorum confirmation, formal "RESOLVED THAT..." and "FURTHER RESOLVED THAT..." operative clauses, clear signatory names/designations & operating instructions (Single/Joint), specimen signature reference note if relevant, and "Certified to be a True Copy" footer with Company Seal line.',
    bank_application:
      'Write as a polished, polite, bank-ready formal corporate letter on Company Letterhead. Include: Date & Ref No, "To: The Manager / Branch Manager" with Bank & Branch, sharp bold "Subject:", polite opening stating Company Account No & Registration/eTIN details, clear bulleted/numbered request paragraph(s), a neat "Enclosures:" list (e.g., Certified Copy of Board Resolution, NID copies, Trade License, eTIN if relevant), and Authorized Signatory block matching the company mandate.',
  };

  const langRule =
    opts.language === 'bn'
      ? 'Write the complete draft in formal Bangladesh legal/official Bengali (বাংলা). Keep codes, Reg No, eTIN, BIN, Account No, and DD/MM/YYYY dates in English ASCII digits.'
      : opts.language === 'bilingual'
        ? 'Write the formal draft in clear Bangladesh corporate/legal English, followed by a concise Bengali (বাংলা) summary. Keep codes, Reg No, eTIN, BIN, Account No, and DD/MM/YYYY dates in English ASCII digits.'
        : 'Write the complete formal draft in clear Bangladesh legal/corporate English using DD/MM/YYYY dates.';

  const structuredFields = Array.isArray(opts.fields) ? opts.fields : [];
  const providedLines = structuredFields
    .filter((f) => String(f.value || '').trim().length > 0)
    .map((f) => `- ${f.label}: ${String(f.value).trim()}`);
  const missingCoreLines = structuredFields
    .filter((f) => !f.optional && String(f.value || '').trim().length === 0)
    .map((f) => `- ${f.label} -> write [[MISSING: ${f.label}]]`);
  const skippedOptionalLines = structuredFields
    .filter((f) => f.optional && String(f.value || '').trim().length === 0)
    .map((f) => f.label);

  const prompt = `Draft Type: ${kindLabels[opts.kind] || opts.kind}
Language Instruction: ${langRule}
${templateGuidance[opts.kind] ? `\nExpert Drafting Structure:\n${templateGuidance[opts.kind]}\n` : ''}
Provided Information:
${providedLines.length > 0 ? providedLines.join('\n') : '(Minimal/none filled — draft cleanly using context/instructions below)'}

Key Blank Fields (use [[MISSING: ...]] red box ONLY for genuinely essential missing details):
${missingCoreLines.length > 0 ? missingCoreLines.join('\n') : '(None)'}

Optional Skipped Details (DO NOT clutter the letter with unnecessary red boxes for these — omit cleanly or leave a simple blank signature line only where needed!):
${skippedOptionalLines.length > 0 ? skippedOptionalLines.join(', ') : '(None)'}

Additional Context / Notes:
${opts.contextText || 'None'}

Additional User Instructions (Follow flexibly & adapt structure to match the user's exact need!):
${opts.instructions || 'Keep the letter practical, concise, polished, and ready to print.'}

CRITICAL FORMATTING & ANTI-HALLUCINATION RULES (FOR MICROSOFT WORD LETTER OUTPUT):
1. NEVER invent, guess, or fabricate ANY name, address, phone, email, date, case number, registration number, cheque number, account number, amount, bank/branch, or reference number!
2. Use [[MISSING: Clear Field Name]] ONLY for genuinely essential blank spots (like Company Name, Bank Name, Cheque No, Subject, or key Court/Meeting Date) — do NOT spam red boxes for skipped optional metadata like Ref No, Notice Serial, eTIN/BIN, Venue, Time, or Chairperson unless the user asked to include them!
3. Omit skipped optional lines cleanly (e.g. if Ref No was skipped, omit the Ref line or write a clean plain "Date: __________"). Keep the final Word document looking sharp, minimal, and ready for real office use.
4. Adapt flexibly to whatever tone, length, or extra clauses the user asks for in Additional Context or Instructions. Do NOT use Markdown code fences or unnecessary asterisks. Keep all codes, numbers, and DD/MM/YYYY dates in English ASCII digits.

Return ONLY valid JSON:
{
  "title": "Short clean document title",
  "draftText": "Complete ready-to-print formal draft text (minimal [[MISSING: ...]] boxes only where genuinely essential)"
}`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Legal draft generation',
    thinkingLevel: 'low',
    system_instruction:
      'You are an expert Bangladesh Company Secretary, Corporate Legal Counsel, Banking Correspondence Specialist, and Litigation Drafter. You have deep mastery of the Companies Act 1994 (especially Board Notices, Board Minutes, AGM/EGM, Certified Board Resolutions, Form XII, Schedule X), Bangladesh Bank / commercial bank correspondence norms, NI Act 1881, Penal Code 1860, CrPC 1898, Income Tax Act 2023, and VAT & SD Act 2012. Be helpful, adaptable, and flexible to user requests. Always use DD/MM/YYYY dates. NEVER fabricate missing facts — always mark omitted details strictly as [[MISSING: Field Label]].',
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          draftText: { type: 'string' },
        },
        required: ['title', 'draftText'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<{ title?: string; draftText?: string }>(extractInteractionText(interaction));
  return {
    title: parsed.title || 'Legal / Compliance Draft',
    draftText: parsed.draftText || '',
  };
}

export async function generateDailyBriefWithAi(contextSummary: string): Promise<{
  morningBrief: string;
  topPriorities: string[];
  caseAndComplianceActions: string[];
}> {
  const ai = getAiClient();
  const prompt = `Based on the live Bangladesh office snapshot below, generate an executive morning action brief for today.
Keep advice practical, concise, and grounded strictly in the provided data (never invent hearings or companies). Use DD/MM/YYYY date format.

Live Snapshot:
${contextSummary}

Return ONLY valid JSON:
{
  "morningBrief": "2-3 sentence overview of today's workload and critical deadlines",
  "topPriorities": ["Actionable item 1", "Actionable item 2", "Actionable item 3"],
  "caseAndComplianceActions": ["Suggested next step for court/compliance/project 1", "Suggested next step 2"]
}`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Daily brief',
    thinkingLevel: 'minimal',
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          morningBrief: { type: 'string' },
          topPriorities: { type: 'array', items: { type: 'string' } },
          caseAndComplianceActions: { type: 'array', items: { type: 'string' } },
        },
        required: ['morningBrief', 'topPriorities', 'caseAndComplianceActions'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<{
    morningBrief?: string;
    topPriorities?: string[];
    caseAndComplianceActions?: string[];
  }>(extractInteractionText(interaction));

  return {
    morningBrief: parsed.morningBrief || 'Review scheduled court hearings, compliance due dates, and today’s sequential project tasks.',
    topPriorities: Array.isArray(parsed.topPriorities) ? parsed.topPriorities : [],
    caseAndComplianceActions: Array.isArray(parsed.caseAndComplianceActions) ? parsed.caseAndComplianceActions : [],
  };
}

export async function polishReportWithAi(opts: {
  rawText: string;
  mode: 'whatsapp' | 'executive_email' | 'bilingual';
}): Promise<{ polishedText: string }> {
  const ai = getAiClient();
  const modeNote =
    opts.mode === 'whatsapp'
      ? 'Format cleanly for WhatsApp Desktop (concise bullets, bold *headers*, zero fluff, preserve all dates in DD/MM/YYYY, do NOT include internal app tags).'
      : opts.mode === 'bilingual'
        ? 'Provide a crisp English summary followed by a short Bengali (বাংলা) summary suitable for office leadership.'
        : 'Format as a polished executive summary email ready to send via Gmail, preserving all facts, case numbers, and DD/MM/YYYY dates accurately.';

  const prompt = `Polish and clarify the following Office Management report without removing or fabricating any numbers, case numbers, dates, or names.
Mode instruction: ${modeNote}

Raw Report:
${opts.rawText}`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Report polish',
    thinkingLevel: 'minimal',
    input: prompt,
  });

  return { polishedText: extractInteractionText(interaction) || opts.rawText };
}

export async function explainBdLawSectionWithAi(opts: {
  actName: string;
  sectionCode: string;
}): Promise<{
  act: string;
  section: string;
  titleEn: string;
  titleBn: string;
  bailableCognizable: string;
  courtJurisdiction: string;
  summaryEn: string;
  summaryBn: string;
}> {
  const ai = getAiClient();
  const prompt = `Explain the following Bangladesh statutory provision clearly for legal case tracking:
Act / Law: ${opts.actName || 'Penal Code 1860'}
Section / ধারা: ${opts.sectionCode}

Include latest Bangladesh statutory context (including CrPC / Penal Code amendments, Companies Act 1994, NI Act 1881, Income Tax Act 2023, Cyber Security Ordinance/Act if applicable).
Return ONLY valid JSON:
{
  "act": "Canonical Act name",
  "section": "Canonical section number/sub-section",
  "titleEn": "Concise English title",
  "titleBn": "সংক্ষিপ্ত বাংলা শিরোনাম",
  "bailableCognizable": "e.g., Non-bailable & Cognizable / Bailable & Non-cognizable / Civil/Statutory",
  "courtJurisdiction": "e.g., Magistrate Court (CMM/CJM) / Sessions Court / High Court Division",
  "summaryEn": "2-3 sentence practical explanation in English",
  "summaryBn": "২-৩ বাক্যে সহজ বাংলায় ব্যাখ্যা"
}`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Law explanation',
    thinkingLevel: 'minimal',
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          act: { type: 'string' },
          section: { type: 'string' },
          titleEn: { type: 'string' },
          titleBn: { type: 'string' },
          bailableCognizable: { type: 'string' },
          courtJurisdiction: { type: 'string' },
          summaryEn: { type: 'string' },
          summaryBn: { type: 'string' },
        },
        required: ['act', 'section', 'titleEn', 'titleBn', 'summaryEn', 'summaryBn'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<any>(extractInteractionText(interaction));
  return {
    act: parsed.act || opts.actName || 'Penal Code 1860',
    section: parsed.section || opts.sectionCode,
    titleEn: parsed.titleEn || `Section ${opts.sectionCode}`,
    titleBn: parsed.titleBn || `ধারা ${opts.sectionCode}`,
    bailableCognizable: parsed.bailableCognizable || '',
    courtJurisdiction: parsed.courtJurisdiction || '',
    summaryEn: parsed.summaryEn || '',
    summaryBn: parsed.summaryBn || '',
  };
}

export async function categorizeProjectWithAi(opts: {
  title: string;
  notes?: string;
  clientName?: string;
  categoryStats?: Array<{ category: string; count: number }>;
}): Promise<{
  category: string;
  solarType: '' | 'CAPEX' | 'OPEX' | 'BOTH';
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}> {
  const ai = getAiClient();
  const allowed = [
    'General Project',
    'Solar Project',
    'Compliance (Client)',
    'Tax / VAT / Audit (Client)',
    'Consultancy',
    'Engineering / EPC',
    'Legal Advisory',
  ];
  const statsSummary = (opts.categoryStats || [])
    .slice(0, 8)
    .map((s) => `${s.category}: ${s.count}`)
    .join(', ');

  const prompt = `Classify this Bangladesh office project into the single best category.
Project Title: ${opts.title}
Client: ${opts.clientName || '-'}
Notes / Description: ${opts.notes || '-'}
Most common existing project categories in this office: ${statsSummary || 'None yet'}

Allowed categories:
- "Solar Project" (also classify solarType: "CAPEX" for outright/turnkey/client-owned, "OPEX" for PPA/lease/ESCO/tariff per kWh, "BOTH" if explicitly hybrid CAPEX+OPEX on same project, or "" if unclear)
- "General Project"
- "Compliance (Client)" (RJSC, AGM, Schedule X, Form XII, trade license, BIDA, ERC, DoE, fire license for external clients)
- "Tax / VAT / Audit (Client)" (NBR income tax, TIN/PSR, Mushak-9.1 VAT, external audit)
- "Consultancy"
- "Engineering / EPC" (non-solar engineering, civil, electrical, substation, factory)
- "Legal Advisory" (agreements, vetting, deeds, arbitration, notices)

Return JSON only.`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Project categorization',
    thinkingLevel: 'minimal',
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          solarType: { type: 'string', enum: ['', 'CAPEX', 'OPEX', 'BOTH'] },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reason: { type: 'string' },
        },
        required: ['category', 'solarType', 'confidence', 'reason'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<any>(extractInteractionText(interaction));
  const category = allowed.includes(parsed.category) ? parsed.category : 'General Project';
  const rawSolar = String(parsed.solarType || '');
  const solarType: '' | 'CAPEX' | 'OPEX' | 'BOTH' =
    category === 'Solar Project' && (rawSolar === 'CAPEX' || rawSolar === 'OPEX' || rawSolar === 'BOTH') ? rawSolar : '';
  const conf: 'high' | 'medium' | 'low' =
    parsed.confidence === 'high' || parsed.confidence === 'medium' ? parsed.confidence : 'low';

  return {
    category,
    solarType,
    confidence: conf,
    reason: String(parsed.reason || `Classified as ${category}`),
  };
}

function normalizeBengaliDigits(input: unknown): string {
  const bn = '০১২৩৪৫৬৭৮৯';
  return String(input ?? '').replace(/[০-৯]/g, (ch) => {
    const idx = bn.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

function parseOptionalNumber(input: unknown): number | null {
  const clean = normalizeBengaliDigits(input).replace(/,/g, '').trim();
  if (!clean) return null;
  const m = clean.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export interface SolarSurveyOcrResult {
  site_name: string;
  division: string;
  building_name: string;
  survey_date: string;
  gps_coords: string;
  contacts: Array<{ name: string; designation: string; mobile: string; role: string }>;
  building_height_ft: number | null;
  num_floors: number | null;
  roof_blocks: Array<{ label: string; ns_ft: number | null; ew_ft: number | null; area_sqft: number | null }>;
  total_usable_area_sqft: number | null;
  roof_type: 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other';
  roof_access: 'Stair' | 'Ladder' | 'None' | 'Other';
  roof_surface: 'Flat' | 'Sloped';
  roof_condition: 'Good' | 'Average' | 'Weak/Leakage';
  waterproofing: 'Yes' | 'No' | 'Unsure';
  obstacles: string[];
  obstacles_other: string;
  roof_photos: string[];
  electrical: {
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
  };
  mccb_rows: Array<{ label: string; rating_a: string; cable_rm: string; max_load_a: string }>;
  new_power_line: {
    needed: 'Yes' | 'No' | '';
    method: 'Overhead' | 'Underground' | '';
    approx_length_rm: string;
    obstacles: string[];
    route_description: string;
    photos: string[];
  };
  sketch_notes: string;
  surveyor_name: string;
  surveyor_mobile: string;
  surveyor_team: Array<{ name: string; role: string; mobile: string }>;
  remarks: string;
  confidence: 'high' | 'medium' | 'low';
  ocr_notes: string;
}

export async function extractSolarSurveyFromImageWithAi(opts: {
  base64Data: string;
  mimeType: string;
  fileName?: string;
}): Promise<SolarSurveyOcrResult> {
  const ai = getAiClient();
  const safeMime =
    opts.mimeType && (opts.mimeType.startsWith('image/') || opts.mimeType === 'application/pdf')
      ? opts.mimeType
      : 'image/jpeg';

  const prompt = `You are a Solar PV Site Survey OCR specialist reading a filled-up "Solar Site Survey" field form (handwritten or printed, may contain English or Bengali text/numerals).
Extract EVERY visible filled field accurately into JSON matching the schema below.

Extraction rules:
1. Convert Bengali numerals (০-৯) to standard ASCII digits (0-9).
2. Read ticked checkboxes carefully:
   - roof_type: map RCC/Concrete -> "RCC", Tin -> "Tin Shed", Concrete+Tin/Both -> "Concrete + Tin", otherwise "Other".
   - roof_access: "Stair", "Ladder", "None", or "Other".
   - roof_surface: "Flat" or "Sloped".
   - roof_condition: "Good", "Average", or "Weak/Leakage".
   - waterproofing: "Yes", "No", or "Unsure".
   - obstacles: array of ticked items from ["Water tank", "Lift room", "Stair head room", "Dish / antenna", "Tree shade", "Building shade", "Parapet / pipe", "None"]. Put any extra text in obstacles_other.
   - roof_photos: ticked items from ["Roof full view", "Free / open space", "Shading objects", "Roof access"].
3. Space & Roof measurements:
   - If the form has one N-S & E-W pair, create 1 item in roof_blocks.
   - If multiple parts/blocks are written (e.g. "Part 1: 19x33", "Part 2: 18x12", or in sketch), extract ALL of them into roof_blocks.
   - Extract usable roof area into total_usable_area_sqft if written.
4. Contacts & Surveyor Team:
   - If one or more contact persons/phone numbers are written, extract all into contacts array.
   - Extract the main surveyor name into surveyor_name, mobile into surveyor_mobile, and any assistant/team members written anywhere into surveyor_team.
5. Electrical & MCCB:
   - Extract MCCB 1..4 (or more) into mccb_rows with rating_a, cable_rm, max_load_a.
   - Put primary existing MCCB rating / cable size summary into existing_mccb_text and existing_cable_text if clear.
   - Map earthing, spare_breaker_space, ats_available to "Yes"/"No"/"". Map phase to "1-phase"/"3-phase"/"".
6. New Power Line:
   - Map needed to "Yes"/"No"/"", method to "Overhead"/"Underground"/"", obstacles from ["Road", "Drain", "Tree", "Building wall", "Other"].
7. Convert survey_date to YYYY-MM-DD if legible (e.g., 17/11/2026 -> 2026-11-17), otherwise keep raw string or "".
8. Leave unreadable/blank fields as "" or null (never invent fake data). Summarize any unclear handwritten spots in ocr_notes.

Return JSON only.`;

  const inputParts: any[] = [
    { type: 'text', text: prompt },
    safeMime === 'application/pdf'
      ? { type: 'document', data: opts.base64Data, mime_type: safeMime }
      : { type: 'image', data: opts.base64Data, mime_type: safeMime },
  ];

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Solar survey form OCR',
    thinkingLevel: 'low',
    input: inputParts,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          site_name: { type: 'string' },
          division: { type: 'string' },
          building_name: { type: 'string' },
          survey_date: { type: 'string' },
          gps_coords: { type: 'string' },
          contacts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                designation: { type: 'string' },
                mobile: { type: 'string' },
                role: { type: 'string' },
              },
            },
          },
          building_height_ft: { type: 'string' },
          num_floors: { type: 'string' },
          roof_blocks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                ns_ft: { type: 'string' },
                ew_ft: { type: 'string' },
                area_sqft: { type: 'string' },
              },
            },
          },
          total_usable_area_sqft: { type: 'string' },
          roof_type: { type: 'string' },
          roof_access: { type: 'string' },
          roof_surface: { type: 'string' },
          roof_condition: { type: 'string' },
          waterproofing: { type: 'string' },
          obstacles: { type: 'array', items: { type: 'string' } },
          obstacles_other: { type: 'string' },
          roof_photos: { type: 'array', items: { type: 'string' } },
          electrical: {
            type: 'object',
            properties: {
              utility: { type: 'string' },
              substation_kva: { type: 'string' },
              voltage_ratio: { type: 'string' },
              mdb_busbar_a: { type: 'string' },
              mdb_location: { type: 'string' },
              sanctioned_load_kw: { type: 'string' },
              avg_monthly_kwh: { type: 'string' },
              tariff_category: { type: 'string' },
              earthing: { type: 'string' },
              phase: { type: 'string' },
              spare_breaker_space: { type: 'string' },
              substation_to_building: { type: 'string' },
              generator_kva: { type: 'string' },
              pf: { type: 'string' },
              ats_available: { type: 'string' },
              existing_mccb_text: { type: 'string' },
              existing_cable_text: { type: 'string' },
              electrical_photos: { type: 'array', items: { type: 'string' } },
            },
          },
          mccb_rows: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                rating_a: { type: 'string' },
                cable_rm: { type: 'string' },
                max_load_a: { type: 'string' },
              },
            },
          },
          new_power_line: {
            type: 'object',
            properties: {
              needed: { type: 'string' },
              method: { type: 'string' },
              approx_length_rm: { type: 'string' },
              obstacles: { type: 'array', items: { type: 'string' } },
              route_description: { type: 'string' },
              photos: { type: 'array', items: { type: 'string' } },
            },
          },
          sketch_notes: { type: 'string' },
          surveyor_name: { type: 'string' },
          surveyor_mobile: { type: 'string' },
          surveyor_team: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                role: { type: 'string' },
                mobile: { type: 'string' },
              },
            },
          },
          remarks: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          ocr_notes: { type: 'string' },
        },
      },
    },
  });

  const p = parseJsonObjectFromText<any>(extractInteractionText(interaction)) || {};
  return normalizeSolarSurveyOcrObject(p);
}

function normalizeSolarSurveyOcrObject(p: any): SolarSurveyOcrResult {
  const str = (v: unknown) => normalizeBengaliDigits(v).trim();
  const enumPick = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => {
    const s = String(v ?? '').trim().toLowerCase();
    for (const item of allowed) {
      if (item.toLowerCase() === s) return item;
    }
    return def;
  };

  // Normalize roof type flexibly
  const rtRaw = String(p.roof_type || '').toLowerCase();
  let roof_type: SolarSurveyOcrResult['roof_type'] = 'RCC';
  if (rtRaw.includes('concrete') && rtRaw.includes('tin')) roof_type = 'Concrete + Tin';
  else if (rtRaw.includes('both') && rtRaw.includes('tin')) roof_type = 'Concrete + Tin';
  else if (rtRaw.includes('tin')) roof_type = 'Tin Shed';
  else if (rtRaw.includes('other')) roof_type = 'Other';
  else roof_type = 'RCC';

  const roofBlocksRaw = Array.isArray(p.roof_blocks) ? p.roof_blocks : [];
  const roof_blocks = roofBlocksRaw
    .map((b: any, i: number) => ({
      label: String(b?.label || `Block ${i + 1}`).trim(),
      ns_ft: parseOptionalNumber(b?.ns_ft),
      ew_ft: parseOptionalNumber(b?.ew_ft),
      area_sqft: parseOptionalNumber(b?.area_sqft),
    }))
    .filter((b: any) => b.ns_ft !== null || b.ew_ft !== null || b.area_sqft !== null);

  const contactsRaw = Array.isArray(p.contacts) ? p.contacts : [];
  const contacts = contactsRaw
    .map((c: any) => ({
      name: String(c?.name || '').trim(),
      designation: String(c?.designation || '').trim(),
      mobile: str(c?.mobile),
      role: String(c?.role || '').trim(),
    }))
    .filter((c: any) => c.name || c.mobile);

  const mccbRaw = Array.isArray(p.mccb_rows) ? p.mccb_rows : [];
  const mccb_rows = mccbRaw
    .map((m: any, i: number) => ({
      label: String(m?.label || `MCCB ${i + 1}`).trim(),
      rating_a: str(m?.rating_a),
      cable_rm: str(m?.cable_rm),
      max_load_a: str(m?.max_load_a),
    }))
    .filter((m: any) => m.rating_a || m.cable_rm || m.max_load_a);

  const teamRaw = Array.isArray(p.surveyor_team) ? p.surveyor_team : [];
  const surveyor_team = teamRaw
    .map((t: any) => ({
      name: String(t?.name || '').trim(),
      role: String(t?.role || '').trim(),
      mobile: str(t?.mobile),
    }))
    .filter((t: any) => t.name || t.mobile);

  const el = p.electrical || {};
  const nl = p.new_power_line || {};

  // Normalize DD/MM/YYYY -> YYYY-MM-DD
  let surveyDate = str(p.survey_date);
  const dmyMatch = surveyDate.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmyMatch) {
    surveyDate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  return {
    site_name: String(p.site_name || '').trim(),
    division: String(p.division || '').trim(),
    building_name: String(p.building_name || '').trim(),
    survey_date: surveyDate,
    gps_coords: str(p.gps_coords),
    contacts,
    building_height_ft: parseOptionalNumber(p.building_height_ft),
    num_floors: parseOptionalNumber(p.num_floors),
    roof_blocks,
    total_usable_area_sqft: parseOptionalNumber(p.total_usable_area_sqft),
    roof_type,
    roof_access: enumPick(p.roof_access, ['Stair', 'Ladder', 'None', 'Other'] as const, 'Stair'),
    roof_surface: enumPick(p.roof_surface, ['Flat', 'Sloped'] as const, 'Flat'),
    roof_condition: enumPick(p.roof_condition, ['Good', 'Average', 'Weak/Leakage'] as const, 'Good'),
    waterproofing: enumPick(p.waterproofing, ['Yes', 'No', 'Unsure'] as const, 'Unsure'),
    obstacles: Array.isArray(p.obstacles) ? p.obstacles.map((x: any) => String(x).trim()).filter(Boolean) : [],
    obstacles_other: String(p.obstacles_other || '').trim(),
    roof_photos: Array.isArray(p.roof_photos) ? p.roof_photos.map((x: any) => String(x).trim()).filter(Boolean) : [],
    electrical: {
      utility: String(el.utility || '').trim(),
      substation_kva: str(el.substation_kva),
      voltage_ratio: str(el.voltage_ratio),
      mdb_busbar_a: str(el.mdb_busbar_a),
      mdb_location: String(el.mdb_location || '').trim(),
      sanctioned_load_kw: str(el.sanctioned_load_kw),
      avg_monthly_kwh: str(el.avg_monthly_kwh),
      tariff_category: String(el.tariff_category || '').trim(),
      earthing: enumPick(el.earthing, ['Yes', 'No', ''] as const, ''),
      phase: enumPick(el.phase, ['1-phase', '3-phase', ''] as const, ''),
      spare_breaker_space: enumPick(el.spare_breaker_space, ['Yes', 'No', ''] as const, ''),
      substation_to_building: enumPick(el.substation_to_building, ['Overhead', 'Underground', 'Both', ''] as const, ''),
      generator_kva: str(el.generator_kva),
      pf: str(el.pf),
      ats_available: enumPick(el.ats_available, ['Yes', 'No', ''] as const, ''),
      existing_mccb_text: str(el.existing_mccb_text),
      existing_cable_text: str(el.existing_cable_text),
      electrical_photos: Array.isArray(el.electrical_photos)
        ? el.electrical_photos.map((x: any) => String(x).trim()).filter(Boolean)
        : [],
    },
    mccb_rows,
    new_power_line: {
      needed: enumPick(nl.needed, ['Yes', 'No', ''] as const, ''),
      method: enumPick(nl.method, ['Overhead', 'Underground', ''] as const, ''),
      approx_length_rm: str(nl.approx_length_rm),
      obstacles: Array.isArray(nl.obstacles) ? nl.obstacles.map((x: any) => String(x).trim()).filter(Boolean) : [],
      route_description: String(nl.route_description || '').trim(),
      photos: Array.isArray(nl.photos) ? nl.photos.map((x: any) => String(x).trim()).filter(Boolean) : [],
    },
    sketch_notes: String(p.sketch_notes || '').trim(),
    surveyor_name: String(p.surveyor_name || '').trim(),
    surveyor_mobile: str(p.surveyor_mobile),
    surveyor_team,
    remarks: String(p.remarks || '').trim(),
    confidence: enumPick(p.confidence, ['high', 'medium', 'low'] as const, 'medium'),
    ocr_notes: String(p.ocr_notes || '').trim(),
  };
}

export async function extractSolarSurveysBatchWithAi(opts: {
  base64Data: string;
  mimeType: string;
  fileName?: string;
}): Promise<SolarSurveyOcrResult[]> {
  const ai = getAiClient();
  const safeMime =
    opts.mimeType && (opts.mimeType.startsWith('image/') || opts.mimeType === 'application/pdf')
      ? opts.mimeType
      : 'image/jpeg';

  const prompt = `You are a Solar PV Site Survey OCR specialist reading a handwritten or printed PDF/image containing ONE OR MORE filled-up "Solar Site Survey" field forms (English or Bengali text/numerals).
Detect EVERY distinct building survey form (e.g., if a PDF has 3 pages for 3 buildings, return 3 items in "forms").

Extraction rules per form:
1. Convert Bengali numerals (০-৯) to standard ASCII digits (0-9).
2. Read ticked checkboxes carefully:
   - roof_type: RCC / Concrete -> "RCC", Tin -> "Tin Shed", Concrete+Tin/Both -> "Concrete + Tin", else "Other".
   - roof_access: "Stair", "Ladder", "None", or "Other".
   - roof_surface: "Flat" or "Sloped".
   - roof_condition: "Good", "Average", or "Weak/Leakage".
   - waterproofing: "Yes", "No", or "Unsure".
   - obstacles: ticked items from ["Water tank", "Lift room", "Stair head room", "Dish / antenna", "Tree shade", "Building shade", "Parapet / pipe", "None"]. Extra text -> obstacles_other.
   - roof_photos: ticked items from ["Roof full view", "Free / open space", "Shading objects", "Roof access"].
3. Space & Roof measurements:
   - Extract ALL written zones/parts (e.g., "Zone 1: 60x40", "Part 2: 20x15") into roof_blocks with label, ns_ft, ew_ft, area_sqft.
4. Contacts & Surveyor Team: extract all visible contacts into contacts array.
5. Electrical & MCCB: extract MCCB rating & cable size into mccb_rows AND summarize into existing_mccb_text & existing_cable_text.
6. Convert survey_date to YYYY-MM-DD when legible.
7. Never invent fake numbers — leave blank/unreadable fields as "" or null. Put notes on unclear spots in ocr_notes.

Return JSON object with key "forms" (array).`;

  const inputParts: any[] = [
    { type: 'text', text: prompt },
    safeMime === 'application/pdf'
      ? { type: 'document', data: opts.base64Data, mime_type: safeMime }
      : { type: 'image', data: opts.base64Data, mime_type: safeMime },
  ];

  const formItemSchema = {
    type: 'object',
    properties: {
      site_name: { type: 'string' },
      division: { type: 'string' },
      building_name: { type: 'string' },
      survey_date: { type: 'string' },
      gps_coords: { type: 'string' },
      contacts: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            designation: { type: 'string' },
            mobile: { type: 'string' },
            role: { type: 'string' },
          },
        },
      },
      building_height_ft: { type: 'string' },
      num_floors: { type: 'string' },
      roof_blocks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            ns_ft: { type: 'string' },
            ew_ft: { type: 'string' },
            area_sqft: { type: 'string' },
          },
        },
      },
      total_usable_area_sqft: { type: 'string' },
      roof_type: { type: 'string' },
      roof_access: { type: 'string' },
      roof_surface: { type: 'string' },
      roof_condition: { type: 'string' },
      waterproofing: { type: 'string' },
      obstacles: { type: 'array', items: { type: 'string' } },
      obstacles_other: { type: 'string' },
      roof_photos: { type: 'array', items: { type: 'string' } },
      electrical: {
        type: 'object',
        properties: {
          utility: { type: 'string' },
          substation_kva: { type: 'string' },
          voltage_ratio: { type: 'string' },
          mdb_busbar_a: { type: 'string' },
          mdb_location: { type: 'string' },
          sanctioned_load_kw: { type: 'string' },
          avg_monthly_kwh: { type: 'string' },
          tariff_category: { type: 'string' },
          earthing: { type: 'string' },
          phase: { type: 'string' },
          spare_breaker_space: { type: 'string' },
          substation_to_building: { type: 'string' },
          generator_kva: { type: 'string' },
          pf: { type: 'string' },
          ats_available: { type: 'string' },
          existing_mccb_text: { type: 'string' },
          existing_cable_text: { type: 'string' },
          electrical_photos: { type: 'array', items: { type: 'string' } },
        },
      },
      mccb_rows: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            rating_a: { type: 'string' },
            cable_rm: { type: 'string' },
            max_load_a: { type: 'string' },
          },
        },
      },
      new_power_line: {
        type: 'object',
        properties: {
          needed: { type: 'string' },
          method: { type: 'string' },
          approx_length_rm: { type: 'string' },
          obstacles: { type: 'array', items: { type: 'string' } },
          route_description: { type: 'string' },
          photos: { type: 'array', items: { type: 'string' } },
        },
      },
      sketch_notes: { type: 'string' },
      surveyor_name: { type: 'string' },
      surveyor_mobile: { type: 'string' },
      surveyor_team: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            role: { type: 'string' },
            mobile: { type: 'string' },
          },
        },
      },
      remarks: { type: 'string' },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      ocr_notes: { type: 'string' },
    },
  };

  let interaction: any;
  try {
    interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL_FAST,
        input: inputParts,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              forms: {
                type: 'array',
                items: formItemSchema,
              },
            },
            required: ['forms'],
          },
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      45000,
      'Handwritten survey batch OCR'
    );
  } catch (primaryErr) {
    interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_MODEL_FALLBACK,
        input: inputParts,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              forms: {
                type: 'array',
                items: formItemSchema,
              },
            },
            required: ['forms'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      45000,
      'Handwritten survey batch OCR (fallback)'
    ).catch(() => {
      throw primaryErr;
    });
  }

  const parsed = parseJsonObjectFromText<{ forms?: any[] }>(extractInteractionText(interaction));
  const rawForms = Array.isArray(parsed?.forms) ? parsed.forms : [];
  if (rawForms.length === 0) {
    return [];
  }
  return rawForms.map((item) => normalizeSolarSurveyOcrObject(item));
}

export interface SolarLayoutAdviceInput {
  projectTitle: string;
  siteName?: string;
  buildingName: string;
  roofType: string;
  panelWatt: number;
  panelLengthFt: number;
  panelWidthIn: number;
  jointGapIn: number;
  rowGapFt: number;
  maxShrinkIn: number;
  dcAcRatio: number;
  totalAreaSqft: number;
  totalPanels: number;
  totalKwp: number;
  suggestedAcKw: number;
  blocks: Array<{
    label: string;
    nsFt: number;
    ewFt: number;
    rows: number;
    panelsPerRow: number;
    panels: number;
    numGaps: number;
    standardGapIn: number;
    effectiveGapIn: number;
    optimized: boolean;
    requiresApproval: boolean;
    optimizedTotalIn: number;
    optimizedPerGapIn: number;
    areaUtilizationPct: number;
  }>;
  presetComparisons: Array<{
    label: string;
    watt: number;
    panels: number;
    kwp: number;
  }>;
}

export interface SolarLayoutAdviceResult {
  summary: string;
  equalGapAdvice: string;
  stringingHint: string;
  inverterSuggestion: string;
  panelRecommendation: string;
  approvalNote: string;
  disclaimer: string;
  source: 'ai' | 'local';
}

export async function generateSolarLayoutAdviceWithAi(
  input: SolarLayoutAdviceInput
): Promise<SolarLayoutAdviceResult> {
  const ai = getAiClient();
  const responseFormat = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      equalGapAdvice: { type: 'string' },
      stringingHint: { type: 'string' },
      inverterSuggestion: { type: 'string' },
      panelRecommendation: { type: 'string' },
      approvalNote: { type: 'string' },
    },
    required: [
      'summary',
      'equalGapAdvice',
      'stringingHint',
      'inverterSuggestion',
      'panelRecommendation',
      'approvalNote',
    ],
  };

  const systemInstruction =
    'You are a Senior Solar PV Layout Engineer in Bangladesh (10-12 deg south tilt, BNBC wind load, SREDA Net Metering 2025). Give concise, practical preliminary 2D panel-wise layout advice. Remember: max walkway shrink is 3 inches total, safe zone is <= 2 inches, anything > 2 inches strictly requires management/design approval, and any shrink MUST be divided equally across all inter-row gaps. State clearly that final detailed drawings belong to the design team. Keep each field to 1-2 short sentences, plain English (no markdown).';

  const interaction = await runInteractionWithFallback(ai, {
    input: JSON.stringify(input),
    system_instruction: systemInstruction,
    response_format: responseFormat,
    thinkingLevel: 'low',
    label: 'Solar 2D layout advice',
  });

  const parsed = parseJsonObjectFromText<Partial<SolarLayoutAdviceResult>>(
    extractInteractionText(interaction)
  );

  return {
    summary: String(parsed.summary || '').trim(),
    equalGapAdvice: String(parsed.equalGapAdvice || '').trim(),
    stringingHint: String(parsed.stringingHint || '').trim(),
    inverterSuggestion: String(parsed.inverterSuggestion || '').trim(),
    panelRecommendation: String(parsed.panelRecommendation || '').trim(),
    approvalNote: String(parsed.approvalNote || '').trim(),
    disclaimer:
      'Preliminary 2D auto layout & AI notes only — final structural, electrical, and construction drawings must be completed by the Design Team.',
    source: 'ai',
  };
}

export interface EmailDraftAiInput {
  mode: 'compose' | 'reply' | 'polish';
  prompt: string;
  language: 'en' | 'bn' | 'bilingual';
  tone: 'formal' | 'concise' | 'friendly';
  recipientNameOrEmail?: string;
  currentSubject?: string;
  currentBody?: string;
  replyTo?: {
    from?: string;
    subject?: string;
    bodyExcerpt?: string;
  };
  officeContext?: string;
}

export async function draftEmailWithAi(
  input: EmailDraftAiInput
): Promise<{ subject: string; bodyText: string }> {
  const ai = getAiClient();
  const langRule =
    input.language === 'bn'
      ? 'Write both subject and email body in natural, polite, professional Bengali (বাংলা).'
      : input.language === 'bilingual'
        ? 'Write clear professional English followed by a concise Bengali (বাংলা) summary section.'
        : 'Write both subject and email body in crisp, natural, professional English.';

  const toneRule =
    input.tone === 'concise'
      ? 'Keep the email short, direct, and easy to scan (3-6 lines).'
      : input.tone === 'friendly'
        ? 'Use a warm, collaborative, courteous business tone.'
        : 'Use a respectful, formal corporate/consultancy business tone.';

  const systemInstruction = `You are an executive business & consultancy email writer for an Engineering, Solar & Corporate Compliance office in Bangladesh.
${langRule}
${toneRule}
Rules:
- Understand instructions written in English, Bengali, or Banglish (Romanized Bengali).
- Output plain email text ready to send (NO markdown **bold** or # headings, NO fabricated facts/numbers not given in the prompt).
- Do NOT include placeholder brackets like [Your Name] unless essential—end with a clean sign-off such as "Best regards," / "ধন্যবাদান্তে,".
- If replying to an incoming email, directly address the points raised in the original email and prefix Subject with "Re: " when appropriate.
- Return valid JSON strictly matching the schema.`;

  const userPayload = [
    `Mode: ${input.mode}`,
    `User Instruction / Request: ${input.prompt.trim() || 'Write a professional email based on the provided details.'}`,
    input.recipientNameOrEmail ? `Recipient: ${input.recipientNameOrEmail}` : '',
    input.currentSubject ? `Current Subject: ${input.currentSubject}` : '',
    input.currentBody ? `Current Draft Body:\n${input.currentBody.slice(0, 3000)}` : '',
    input.replyTo
      ? `Replying To Email:\nFrom: ${input.replyTo.from || ''}\nSubject: ${input.replyTo.subject || ''}\nContent Excerpt:\n${(input.replyTo.bodyExcerpt || '').slice(0, 3000)}`
      : '',
    input.officeContext ? `Office / Project Context:\n${input.officeContext.slice(0, 2000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const interaction = await runInteractionWithFallback(ai, {
    label: 'AI email writer',
    thinkingLevel: 'low',
    system_instruction: systemInstruction,
    input: userPayload,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Clean email subject line.' },
          bodyText: { type: 'string', description: 'Complete ready-to-send plain text email body.' },
        },
        required: ['subject', 'bodyText'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<{ subject?: string; bodyText?: string }>(
    extractInteractionText(interaction)
  );
  return {
    subject: String(parsed.subject || input.currentSubject || '').trim(),
    bodyText: String(parsed.bodyText || '').trim(),
  };
}

export interface SolarAiAuditInput {
  projectTitle: string;
  solarType: string;
  ppaVerified: boolean;
  initialStudyClosed: boolean;
  baselineTotalDcKw: number;
  actualTotalDcKw: number;
  actualTotalAcKw: number;
  variancePct: number;
  accuracyPct: number;
  assumptions: {
    usable_pct: number;
    sqft_per_kw_dc: number;
    dc_ac_ratio: number;
    specific_yield: number;
    panel_watt: number;
    opex_threshold_kwp: number;
  };
  calibratedSuggestion?: {
    usable_pct: number;
    sqft_per_kw_dc: number;
    sampleSize: number;
  } | null;
  topDeviations: Array<{
    siteName: string;
    buildingName: string;
    visitMode: string;
    baselineDcKw: number;
    actualDcKw: number;
    deltaPct: number;
    dataStatus: string;
  }>;
  pendingStages: string[];
  excludedCount: number;
}

export interface SolarAiAuditFinding {
  severity: 'info' | 'warning' | 'critical';
  category: 'Area & Sizing' | 'Electrical & Cable' | 'Commercial Gate' | 'Calibration';
  message: string;
  recommendation: string;
}

export interface SolarAiAuditResult {
  overallStatus: 'Verified Accurate' | 'Needs Calibration' | 'Review Findings';
  learningScorePct: number;
  summary: string;
  findings: SolarAiAuditFinding[];
  suggestedUsablePct?: number;
  suggestedSqftPerKwDc?: number;
}

export async function auditSolarFeasibilityWithAi(
  input: SolarAiAuditInput
): Promise<SolarAiAuditResult> {
  const ai = getAiClient();
  const systemInstruction = `You are a Principal Solar PV Engineering & Commercial Auditor in Bangladesh.
Review the deterministic comparison between Initial Study estimates and Live Physical Survey engineering data.
Rules:
- Ground every finding strictly in the supplied numbers — never invent figures.
- Check for: (a) Initial vs Physical DC sizing drift (>5% needs review, <=3% confirms 100% learning calibration), (b) DC:AC ratio outside 1.10-1.35 or panel wattage mismatch, (c) Missing PPA/Work Order before Execution, (d) CAPEX-suggested exclusions properly kept out of OPEX Physical Survey.
- Always use positive, client-ready phrasing ("CAPEX Suggested" instead of "Not Feasible").
- Return concise, practical engineering feedback in JSON strictly matching the schema.`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Solar Feasibility AI Audit',
    thinkingLevel: 'low',
    system_instruction: systemInstruction,
    input: JSON.stringify(input, null, 2),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          overallStatus: {
            type: 'string',
            enum: ['Verified Accurate', 'Needs Calibration', 'Review Findings'],
          },
          learningScorePct: { type: 'number' },
          summary: { type: 'string' },
          suggestedUsablePct: { type: 'number' },
          suggestedSqftPerKwDc: { type: 'number' },
          findings: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                severity: { type: 'string', enum: ['info', 'warning', 'critical'] },
                category: {
                  type: 'string',
                  enum: ['Area & Sizing', 'Electrical & Cable', 'Commercial Gate', 'Calibration'],
                },
                message: { type: 'string' },
                recommendation: { type: 'string' },
              },
              required: ['severity', 'category', 'message', 'recommendation'],
            },
          },
        },
        required: ['overallStatus', 'learningScorePct', 'summary', 'findings'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<Partial<SolarAiAuditResult>>(
    extractInteractionText(interaction)
  );

  const validStatuses = new Set(['Verified Accurate', 'Needs Calibration', 'Review Findings']);
  const status = validStatuses.has(String(parsed.overallStatus || ''))
    ? (parsed.overallStatus as SolarAiAuditResult['overallStatus'])
    : input.accuracyPct >= 97
      ? 'Verified Accurate'
      : 'Needs Calibration';

  const findings: SolarAiAuditFinding[] = Array.isArray(parsed.findings)
    ? parsed.findings.slice(0, 8).map((f) => ({
        severity: f.severity === 'critical' || f.severity === 'warning' ? f.severity : 'info',
        category:
          f.category === 'Electrical & Cable' ||
          f.category === 'Commercial Gate' ||
          f.category === 'Calibration'
            ? f.category
            : 'Area & Sizing',
        message: String(f.message || '').trim(),
        recommendation: String(f.recommendation || '').trim(),
      }))
    : [];

  return {
    overallStatus: status,
    learningScorePct: Number.isFinite(Number(parsed.learningScorePct))
      ? Math.max(0, Math.min(100, Math.round(Number(parsed.learningScorePct) * 10) / 10))
      : input.accuracyPct,
    summary: String(parsed.summary || '').trim() || 'Solar engineering audit completed.',
    findings,
    ...(Number.isFinite(Number(parsed.suggestedUsablePct)) && Number(parsed.suggestedUsablePct) > 0
      ? { suggestedUsablePct: Number(parsed.suggestedUsablePct) }
      : {}),
    ...(Number.isFinite(Number(parsed.suggestedSqftPerKwDc)) && Number(parsed.suggestedSqftPerKwDc) > 0
      ? { suggestedSqftPerKwDc: Number(parsed.suggestedSqftPerKwDc) }
      : {}),
  };
}

export interface SolarSurveyAiColumnAuditResult {
  correctedIndices: {
    division: number;
    siteName: number;
    buildingName: number;
    gpsCoords: number;
    roofType: number;
    totalUsableAreaSqft: number;
    existingMccbText: number;
    existingCableText: number;
    mdbBusbarA: number;
    substationKva: number;
    avgMonthlyKwh: number;
    contactPerson: number;
    contactMobile: number;
    remarks: number;
  };
  partPairs: Array<{ part: number; nsIdx: number; ewIdx: number }>;
  warnings: string[];
  summary: string;
}

export async function verifySolarSurveyExcelWithAi(opts: {
  fileName: string;
  sheetName: string;
  columns: Array<{ index: number; header: string; parentHeader?: string; samples: string[] }>;
  heuristicMap: Record<string, number>;
}): Promise<SolarSurveyAiColumnAuditResult> {
  const ai = getAiClient();
  const prompt = `You are a Solar PV Field Survey Spreadsheet Auditor in Bangladesh.
Inspect the spreadsheet columns AND sample values below, then return exact 0-based column indices (or -1 if not present) and mismatch warnings.

CRITICAL ANTI-MISMATCH RULES:
1. NEVER map electrical ratings ("100A", "160A", "250A", "TPN 125A"), cable sizes ("4x16rm", "3C 95mm2", "25 RM"), substation kVA ("500 kVA"), voltage ("11/0.4 kV"), busbar amps, phone numbers ("017..."), or cost/BDT columns into "totalUsableAreaSqft" or any "nsIdx"/"ewIdx" roof dimension!
2. Put MCCB ratings in "existingMccbText" and cable specs in "existingCableText".
3. Identify any North-South ("NS") and East-West ("EW") roof dimension column pairs (feet) into "partPairs".
4. If the heuristic map accidentally mapped electrical/MCCB/cable/phone values into an area or dimension column, fix the index to -1 or the real column AND explain it clearly in "warnings".

File: ${opts.fileName} (Sheet: ${opts.sheetName})
Heuristic column indices (0-based, -1 = unmapped): ${JSON.stringify(opts.heuristicMap)}
Columns with parent banner headers & sample cell values:
${JSON.stringify(opts.columns, null, 2)}

Return JSON only matching the schema.`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Solar survey Excel column AI audit',
    thinkingLevel: 'low',
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          correctedIndices: {
            type: 'object',
            properties: {
              division: { type: 'integer' },
              siteName: { type: 'integer' },
              buildingName: { type: 'integer' },
              gpsCoords: { type: 'integer' },
              roofType: { type: 'integer' },
              totalUsableAreaSqft: { type: 'integer' },
              existingMccbText: { type: 'integer' },
              existingCableText: { type: 'integer' },
              mdbBusbarA: { type: 'integer' },
              substationKva: { type: 'integer' },
              avgMonthlyKwh: { type: 'integer' },
              contactPerson: { type: 'integer' },
              contactMobile: { type: 'integer' },
              remarks: { type: 'integer' },
            },
            required: [
              'siteName',
              'buildingName',
              'totalUsableAreaSqft',
              'existingMccbText',
              'existingCableText',
            ],
          },
          partPairs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                part: { type: 'integer' },
                nsIdx: { type: 'integer' },
                ewIdx: { type: 'integer' },
              },
              required: ['part', 'nsIdx', 'ewIdx'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
        required: ['correctedIndices', 'warnings', 'summary'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<Partial<SolarSurveyAiColumnAuditResult>>(
    extractInteractionText(interaction)
  );
  const c = parsed.correctedIndices || ({} as any);
  const idx = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < opts.columns.length ? v : -1);

  return {
    correctedIndices: {
      division: idx(c.division),
      siteName: idx(c.siteName),
      buildingName: idx(c.buildingName),
      gpsCoords: idx(c.gpsCoords),
      roofType: idx(c.roofType),
      totalUsableAreaSqft: idx(c.totalUsableAreaSqft),
      existingMccbText: idx(c.existingMccbText),
      existingCableText: idx(c.existingCableText),
      mdbBusbarA: idx(c.mdbBusbarA),
      substationKva: idx(c.substationKva),
      avgMonthlyKwh: idx(c.avgMonthlyKwh),
      contactPerson: idx(c.contactPerson),
      contactMobile: idx(c.contactMobile),
      remarks: idx(c.remarks),
    },
    partPairs: Array.isArray(parsed.partPairs)
      ? parsed.partPairs
          .map((p, i) => ({
            part: Number(p?.part) > 0 ? Number(p.part) : i + 1,
            nsIdx: idx(p?.nsIdx),
            ewIdx: idx(p?.ewIdx),
          }))
          .filter((p) => p.nsIdx >= 0 || p.ewIdx >= 0)
      : [],
    warnings: Array.isArray(parsed.warnings)
      ? parsed.warnings.map((w) => String(w || '').trim()).filter(Boolean)
      : [],
    summary: String(parsed.summary || '').trim() || 'AI verified column mapping.',
  };
}

export interface DeskSiteListAiColumnAuditResult {
  columnIndices: {
    division: number;
    district: number;
    site_name: number;
    building_name: number;
    roof_area_sqft: number;
    existing_solar: number;
    existing_solar_condition: number;
    avg_monthly_bill_bdt: number;
    remarks: number;
  };
  warnings: string[];
  summary: string;
}

export async function verifyDeskSiteListExcelWithAi(opts: {
  fileName: string;
  sheetName: string;
  columns: Array<{ index: number; header: string; samples: string[] }>;
}): Promise<DeskSiteListAiColumnAuditResult> {
  const ai = getAiClient();
  const prompt = `You are a Bangladesh Solar Rooftop Initial Feasibility Data Auditor.
Inspect the spreadsheet columns AND sample values below and map each column to its exact 0-based index (-1 if absent).

CRITICAL ANTI-MISMATCH RULES:
1. "roof_area_sqft" MUST ONLY point to roof/space area in sq ft (e.g., 2500, 12000).
   NEVER map MCCB breaker ratings ("100A", "160A"), cable sizes ("4x16rm"), substation kVA, voltage, kW/kWp capacity, serial numbers (1, 2, 3), or mobile numbers into "roof_area_sqft"!
2. Support Bengali or English column headers (e.g., বিভাগ -> division, জেলা -> district, সাইট/স্টেশন -> site_name, ভবন -> building_name, ছাদের ক্ষেত্রফল -> roof_area_sqft).
3. If the spreadsheet looks corrupted, missing real area/site columns, or has electrical/MCCB data in place of roof area, list explicit warnings in "warnings".

File: ${opts.fileName} (Sheet: ${opts.sheetName})
Columns & Samples:
${JSON.stringify(opts.columns, null, 2)}

Return JSON only matching the schema.`;

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Initial study Excel column AI audit',
    thinkingLevel: 'low',
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          columnIndices: {
            type: 'object',
            properties: {
              division: { type: 'integer' },
              district: { type: 'integer' },
              site_name: { type: 'integer' },
              building_name: { type: 'integer' },
              roof_area_sqft: { type: 'integer' },
              existing_solar: { type: 'integer' },
              existing_solar_condition: { type: 'integer' },
              avg_monthly_bill_bdt: { type: 'integer' },
              remarks: { type: 'integer' },
            },
            required: ['site_name', 'roof_area_sqft'],
          },
          warnings: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
        required: ['columnIndices', 'warnings', 'summary'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<Partial<DeskSiteListAiColumnAuditResult>>(
    extractInteractionText(interaction)
  );
  const c = parsed.columnIndices || ({} as any);
  const idx = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < opts.columns.length ? v : -1);

  return {
    columnIndices: {
      division: idx(c.division),
      district: idx(c.district),
      site_name: idx(c.site_name),
      building_name: idx(c.building_name),
      roof_area_sqft: idx(c.roof_area_sqft),
      existing_solar: idx(c.existing_solar),
      existing_solar_condition: idx(c.existing_solar_condition),
      avg_monthly_bill_bdt: idx(c.avg_monthly_bill_bdt),
      remarks: idx(c.remarks),
    },
    warnings: Array.isArray(parsed.warnings)
      ? parsed.warnings.map((w) => String(w || '').trim()).filter(Boolean)
      : [],
    summary: String(parsed.summary || '').trim() || 'AI verified Initial Study site columns.',
  };
}

export interface DeskDocumentExtractedSite {
  division: string;
  district: string;
  site_name: string;
  building_name: string;
  roof_area_sqft: number;
  existing_solar: string;
  existing_solar_condition: string;
  avg_monthly_bill_bdt: number | null;
  remarks: string;
  warning?: string;
}

export async function extractDeskSitesFromDocumentWithAi(opts: {
  base64Data: string;
  mimeType: string;
  fileName: string;
}): Promise<{ summary: string; warnings: string[]; rows: DeskDocumentExtractedSite[] }> {
  const ai = getAiClient();
  const safeMime =
    opts.mimeType && (opts.mimeType.startsWith('image/') || opts.mimeType === 'application/pdf')
      ? opts.mimeType
      : 'image/jpeg';

  const prompt = `Extract the Solar Initial Site Study site/building list from this PDF or image ("${opts.fileName}").
Rules:
1. Convert Bengali numerals (০-৯) to English ASCII digits (0-9).
2. Extract Division, District, Site Name (Station/Office/Campus), Building Name (if any, else ""), Roof Area in sq ft, Existing Solar ("Yes" or "No"), Existing Solar Condition, Average Monthly Bill (BDT or null), and Remarks.
3. ANTI-MISMATCH RULE: NEVER put MCCB/Breaker ratings (like "100A", "160A"), Cable sizes ("4x16rm"), kVA, Volts, or serial numbers into "roof_area_sqft"! Put any electrical info in "remarks" if relevant, and set "roof_area_sqft" to 0 with a "warning" note if roof area is missing or unclear.
4. Skip summary "Total" rows.

Return JSON matching the schema.`;

  const inputParts: any[] = [
    { type: 'text', text: prompt },
    safeMime === 'application/pdf'
      ? { type: 'document', data: opts.base64Data, mime_type: safeMime }
      : { type: 'image', data: opts.base64Data, mime_type: safeMime },
  ];

  const interaction = await runInteractionWithFallback(ai, {
    label: 'Initial study PDF/image AI extraction',
    thinkingLevel: 'low',
    input: inputParts,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          warnings: { type: 'array', items: { type: 'string' } },
          rows: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                division: { type: 'string' },
                district: { type: 'string' },
                site_name: { type: 'string' },
                building_name: { type: 'string' },
                roof_area_sqft: { type: 'number' },
                existing_solar: { type: 'string' },
                existing_solar_condition: { type: 'string' },
                avg_monthly_bill_bdt: { type: 'number' },
                remarks: { type: 'string' },
                warning: { type: 'string' },
              },
              required: ['site_name', 'roof_area_sqft'],
            },
          },
        },
        required: ['summary', 'warnings', 'rows'],
      },
    },
  });

  const parsed = parseJsonObjectFromText<{
    summary?: string;
    warnings?: string[];
    rows?: Array<Partial<DeskDocumentExtractedSite>>;
  }>(extractInteractionText(interaction));

  const rows: DeskDocumentExtractedSite[] = (Array.isArray(parsed.rows) ? parsed.rows : [])
    .map((r) => {
      const siteName = normalizeBengaliDigits(r.site_name || '').trim();
      const areaRaw = Number(r.roof_area_sqft);
      const area = Number.isFinite(areaRaw) && areaRaw > 0 ? Math.round(areaRaw * 100) / 100 : 0;
      const billRaw = Number(r.avg_monthly_bill_bdt);
      const exLow = String(r.existing_solar || '').trim().toLowerCase();
      return {
        division: String(r.division || '').trim(),
        district: String(r.district || '').trim(),
        site_name: siteName,
        building_name: String(r.building_name || '').trim(),
        roof_area_sqft: area,
        existing_solar: exLow === 'yes' || exLow === 'y' || exLow === 'true' ? 'Yes' : 'No',
        existing_solar_condition: String(r.existing_solar_condition || '').trim(),
        avg_monthly_bill_bdt: Number.isFinite(billRaw) && billRaw > 0 ? billRaw : null,
        remarks: String(r.remarks || '').trim(),
        ...(r.warning ? { warning: String(r.warning).trim() } : {}),
      };
    })
    .filter((r) => r.site_name.length > 0);

  return {
    summary: String(parsed.summary || '').trim() || `AI extracted ${rows.length} site row(s).`,
    warnings: Array.isArray(parsed.warnings)
      ? parsed.warnings.map((w) => String(w || '').trim()).filter(Boolean)
      : [],
    rows,
  };
}




