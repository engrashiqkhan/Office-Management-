import type { DocumentRecord, Language } from '../types/office';
import { formatDateDMY } from './dateUtils';

/**
 * Bilingual display rule:
 * - Primary language is English (`en`).
 * - When Bengali (`bn`) is selected, show ONLY Bengali if saved; fall back to English if no Bengali name was provided.
 * - NEVER pass codes, IDs, or short forms through this helper (codes always stay English ASCII).
 */
export function getLocalizedText(lang: Language, enText?: string, bnText?: string): string {
  const en = (enText || '').trim();
  const bn = (bnText || '').trim();
  if (lang === 'bn') return bn || en;
  return en || bn;
}

export function getDocumentDisplayName(doc: DocumentRecord, lang: Language): string {
  return getLocalizedText(lang, doc.raw_name || doc.formatted_filename, doc.doc_name_bn);
}

export function normalizeAsciiDigits(input?: string): string {
  return String(input || '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
}

/**
 * Classifies a company as 'limited' or 'proprietorship'.
 * Rule: Limited companies carry Ltd / Limited / PLC / Pvt / লিমিটেড / লিঃ in their name
 * or an RJSC incorporation number (e.g., C-123456/2022). Otherwise defaults to Proprietorship.
 */
export function detectCompanyType(
  nameEn?: string,
  nameBn?: string,
  registrationNo?: string,
  aiHint?: string
): 'limited' | 'proprietorship' {
  const combinedName = `${nameEn || ''} ${nameBn || ''}`.trim();
  const hasLimitedWord =
    /\b(ltd\.?|limited|plc|pvt\.?|private\s+ltd\.?|public\s+ltd\.?|co\.\s*ltd\.?)\b/i.test(combinedName) ||
    /(লিমিটেড|লিঃ|প্রাইভেট\s*লি|পাবলিক\s*লি|পিএলসি)/.test(combinedName);
  if (hasLimitedWord) return 'limited';

  const regClean = normalizeAsciiDigits(registrationNo || '').trim().toUpperCase();
  if (/^[CS]-\d{2,}/.test(regClean)) return 'limited';

  const hasProprietorWord =
    /\b(proprietor|proprietorship|sole\s+proprietor)\b/i.test(combinedName) ||
    /(প্রোপ্রাইটর|প্রোপ্রাইটরশিপ|মেসার্স)/.test(combinedName);
  if (hasProprietorWord) return 'proprietorship';

  if (aiHint === 'proprietorship') return 'proprietorship';
  if (combinedName.length > 0) return 'proprietorship';
  return aiHint === 'limited' ? 'limited' : 'proprietorship';
}

export function normalizeIdToken(input?: string): string {
  return normalizeAsciiDigits(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function normalizeDigitsOnly(input?: string): string {
  return normalizeAsciiDigits(input || '').replace(/\D/g, '');
}

function normalizeCompanyNameForMatch(input?: string): string {
  return normalizeAsciiDigits(input || '')
    .toLowerCase()
    .replace(/\b(m\/s|ms|ltd\.?|limited|plc|pvt\.?|private|public|co\.?|company|and|the)\b/g, ' ')
    .replace(/(মেসার্স|লিমিটেড|লিঃ|প্রাইভেট|পাবলিক|পিএলসি|কোম্পানি)/g, ' ')
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameTokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if ((a.length >= 6 && b.includes(a)) || (b.length >= 6 && a.includes(b))) return 0.85;
  const tokA = new Set(a.split(' ').filter((w) => w.length >= 2));
  const tokB = new Set(b.split(' ').filter((w) => w.length >= 2));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokA) if (tokB.has(t)) overlap++;
  return overlap / Math.max(tokA.size, tokB.size);
}

export interface EntityMatchCandidate {
  id: number;
  label: string;
  reasons: string[];
  score: number;
  strongIdMatched: boolean;
}

export interface SmartMatchResult {
  status: 'exact' | 'conflict' | 'ambiguous' | 'none';
  bestId: number;
  summary: string;
  candidates: EntityMatchCandidate[];
}

export function matchCompanyIntelligently(
  ex: {
    companyName?: string;
    companyNameBn?: string;
    etin?: string;
    bin?: string;
    tradeLicenseNo?: string;
    registrationNo?: string;
  },
  companies: Array<{
    id: number;
    company_code?: string;
    name: string;
    name_bn?: string;
    etin?: string;
    bin?: string;
    trade_license_no?: string;
    registration_no?: string;
  }>
): SmartMatchResult {
  const exEtin = normalizeDigitsOnly(ex.etin);
  const exBin = normalizeDigitsOnly(ex.bin);
  const exTl = normalizeIdToken(ex.tradeLicenseNo);
  const exReg = normalizeIdToken(ex.registrationNo);
  const exNameEn = normalizeCompanyNameForMatch(ex.companyName);
  const exNameBn = normalizeCompanyNameForMatch(ex.companyNameBn);

  const candidates: EntityMatchCandidate[] = [];
  let hasIdMismatchAgainstNameMatch = false;
  let mismatchNote = '';

  for (const co of companies) {
    const coEtin = normalizeDigitsOnly(co.etin);
    const coBin = normalizeDigitsOnly(co.bin);
    const coTl = normalizeIdToken(co.trade_license_no);
    const coReg = normalizeIdToken(co.registration_no);
    const coNameEn = normalizeCompanyNameForMatch(co.name);
    const coNameBn = normalizeCompanyNameForMatch(co.name_bn);

    const reasons: string[] = [];
    let score = 0;
    let strongIdMatched = false;

    if (exEtin.length >= 6 && coEtin.length >= 6 && exEtin === coEtin) {
      reasons.push(`eTIN: ${normalizeAsciiDigits(ex.etin).trim()}`);
      score += 100;
      strongIdMatched = true;
    }
    if (exBin.length >= 6 && coBin.length >= 6 && exBin === coBin) {
      reasons.push(`BIN: ${normalizeAsciiDigits(ex.bin).trim()}`);
      score += 100;
      strongIdMatched = true;
    }
    if (exTl.length >= 4 && coTl.length >= 4 && exTl === coTl) {
      reasons.push(`Trade Lic: ${normalizeAsciiDigits(ex.tradeLicenseNo).trim()}`);
      score += 95;
      strongIdMatched = true;
    }
    if (exReg.length >= 4 && coReg.length >= 4 && exReg === coReg) {
      reasons.push(`RJSC Reg: ${normalizeAsciiDigits(ex.registrationNo).trim()}`);
      score += 95;
      strongIdMatched = true;
    }

    const simEn = Math.max(nameTokenSimilarity(exNameEn, coNameEn), nameTokenSimilarity(exNameBn, coNameBn));
    const exactName = (exNameEn && exNameEn === coNameEn) || (exNameBn && exNameBn === coNameBn);
    if (exactName) {
      reasons.push('Exact Name');
      score += 70;
    } else if (simEn >= 0.65) {
      reasons.push(`Similar Name (${Math.round(simEn * 100)}%)`);
      score += Math.round(simEn * 50);
    }

    if (reasons.length > 0) {
      // Check if a strong unique ID in the document CONTRADICTS what is saved for this company
      const conflicts: string[] = [];
      if (exEtin.length >= 6 && coEtin.length >= 6 && exEtin !== coEtin) conflicts.push('eTIN differs');
      if (exBin.length >= 6 && coBin.length >= 6 && exBin !== coBin) conflicts.push('BIN differs');
      if (exTl.length >= 4 && coTl.length >= 4 && exTl !== coTl) conflicts.push('Trade License differs');
      if (exReg.length >= 4 && coReg.length >= 4 && exReg !== coReg) conflicts.push('RJSC Reg differs');

      if (conflicts.length > 0) {
        hasIdMismatchAgainstNameMatch = true;
        mismatchNote = `${co.name}: ${conflicts.join(', ')}`;
        reasons.push(`Mismatch: ${conflicts.join(', ')}`);
      }

      candidates.push({
        id: co.id,
        label: co.company_code ? `[${co.company_code}] ${co.name}` : co.name,
        reasons,
        score,
        strongIdMatched,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  if (candidates.length === 0) {
    return { status: 'none', bestId: 0, summary: 'No matching existing company — will create new.', candidates: [] };
  }

  const strongMatches = candidates.filter((c) => c.strongIdMatched);

  // Conflict: multiple different companies matched by unique IDs, OR saved ID differs from scanned ID
  if (strongMatches.length > 1) {
    return {
      status: 'conflict',
      bestId: 0,
      summary: `Conflict: unique IDs point to ${strongMatches.length} different companies. Please choose.`,
      candidates,
    };
  }
  if (hasIdMismatchAgainstNameMatch) {
    return {
      status: 'conflict',
      bestId: 0,
      summary: `ID mismatch detected (${mismatchNote}). Please confirm which company.`,
      candidates,
    };
  }

  if (strongMatches.length === 1) {
    const top = strongMatches[0];
    return {
      status: 'exact',
      bestId: top.id,
      summary: `Auto-matched by ${top.reasons.filter((r) => !r.startsWith('Mismatch')).join(' · ')}`,
      candidates,
    };
  }

  // Name-only matches
  const top = candidates[0];
  if (candidates.length === 1 && top.reasons.includes('Exact Name')) {
    return {
      status: 'exact',
      bestId: top.id,
      summary: 'Matched by Exact Company Name (no unique ID stored yet to cross-check).',
      candidates,
    };
  }

  return {
    status: 'ambiguous',
    bestId: 0,
    summary: `Possible match (${top.reasons.join(', ')}) — confirm if this is an existing company or new.`,
    candidates,
  };
}

export function matchCaseIntelligently(
  ex: { caseNo?: string; thanaCaseNo?: string; caseName?: string },
  cases: Array<{ id: number; ref_no?: string; case_no: string; thana_case_no?: string; case_name: string }>
): SmartMatchResult {
  const exCase = normalizeIdToken(ex.caseNo);
  const exThana = normalizeIdToken(ex.thanaCaseNo);
  const candidates: EntityMatchCandidate[] = [];

  for (const c of cases) {
    const cCase = normalizeIdToken(c.case_no);
    const cThana = normalizeIdToken(c.thana_case_no);
    const reasons: string[] = [];
    let score = 0;
    let strongIdMatched = false;

    if (exCase.length >= 3 && cCase.length >= 3 && exCase === cCase) {
      reasons.push(`Case No: ${normalizeAsciiDigits(ex.caseNo).trim()}`);
      score += 100;
      strongIdMatched = true;
    }
    if (exThana.length >= 3 && cThana.length >= 3 && exThana === cThana) {
      reasons.push(`Thana Case: ${normalizeAsciiDigits(ex.thanaCaseNo).trim()}`);
      score += 95;
      strongIdMatched = true;
    }
    if (exCase.length >= 3 && cThana.length >= 3 && exCase === cThana && !strongIdMatched) {
      reasons.push(`FIR/Thana Ref: ${normalizeAsciiDigits(ex.caseNo).trim()}`);
      score += 90;
      strongIdMatched = true;
    }

    if (reasons.length > 0) {
      candidates.push({
        id: c.id,
        label: `${c.case_no || c.ref_no} — ${c.case_name}`,
        reasons,
        score,
        strongIdMatched,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) {
    return { status: 'none', bestId: 0, summary: 'No matching court case — will create new.', candidates: [] };
  }
  if (candidates.length > 1) {
    return {
      status: 'conflict',
      bestId: 0,
      summary: `Multiple cases match (${candidates.length}). Please choose the right case.`,
      candidates,
    };
  }
  return {
    status: 'exact',
    bestId: candidates[0].id,
    summary: `Auto-matched by ${candidates[0].reasons.join(' · ')}`,
    candidates,
  };
}

export function matchProjectIntelligently(
  ex: {
    projectTitle?: string;
    companyName?: string;
    companyNameBn?: string;
    clientName?: string;
    etin?: string;
    bin?: string;
    tradeLicenseNo?: string;
    registrationNo?: string;
  },
  projects: Array<{ id: number; project_code?: string; title: string; client_name: string; category?: string; notes?: string }>
): SmartMatchResult {
  const exEtin = normalizeDigitsOnly(ex.etin);
  const exBin = normalizeDigitsOnly(ex.bin);
  const exTl = normalizeIdToken(ex.tradeLicenseNo);
  const exReg = normalizeIdToken(ex.registrationNo);
  const exTitle = normalizeCompanyNameForMatch(ex.projectTitle);
  const exClient = normalizeCompanyNameForMatch(ex.companyName || ex.clientName);

  const candidates: EntityMatchCandidate[] = [];

  for (const p of projects) {
    const notesNorm = normalizeIdToken(p.notes);
    const notesDigits = normalizeDigitsOnly(p.notes);
    const pTitle = normalizeCompanyNameForMatch(p.title);
    const pClient = normalizeCompanyNameForMatch(p.client_name);

    const reasons: string[] = [];
    let score = 0;
    let strongIdMatched = false;

    if (exEtin.length >= 6 && notesDigits.includes(exEtin)) {
      reasons.push(`eTIN: ${normalizeAsciiDigits(ex.etin).trim()}`);
      score += 100;
      strongIdMatched = true;
    }
    if (exBin.length >= 6 && notesDigits.includes(exBin)) {
      reasons.push(`BIN: ${normalizeAsciiDigits(ex.bin).trim()}`);
      score += 100;
      strongIdMatched = true;
    }
    if (exTl.length >= 4 && notesNorm.includes(exTl)) {
      reasons.push(`Trade Lic: ${normalizeAsciiDigits(ex.tradeLicenseNo).trim()}`);
      score += 95;
      strongIdMatched = true;
    }
    if (exReg.length >= 4 && notesNorm.includes(exReg)) {
      reasons.push(`RJSC Reg: ${normalizeAsciiDigits(ex.registrationNo).trim()}`);
      score += 95;
      strongIdMatched = true;
    }

    if (exTitle && exTitle === pTitle) {
      reasons.push('Exact Title');
      score += 75;
    }
    if (exClient && pClient) {
      const sim = nameTokenSimilarity(exClient, pClient);
      if (exClient === pClient) {
        reasons.push('Exact Client');
        score += 70;
      } else if (sim >= 0.7) {
        reasons.push(`Similar Client (${Math.round(sim * 100)}%)`);
        score += Math.round(sim * 45);
      }
    }

    if (reasons.length > 0) {
      candidates.push({
        id: p.id,
        label: p.project_code ? `[${p.project_code}] ${p.title} — ${p.client_name}` : `${p.title} — ${p.client_name}`,
        reasons,
        score,
        strongIdMatched,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) {
    return { status: 'none', bestId: 0, summary: 'No matching project — will create new.', candidates: [] };
  }
  const strong = candidates.filter((c) => c.strongIdMatched);
  if (strong.length > 1) {
    return {
      status: 'conflict',
      bestId: 0,
      summary: `Conflict: unique IDs match ${strong.length} projects. Please choose.`,
      candidates,
    };
  }
  if (strong.length === 1) {
    return {
      status: 'exact',
      bestId: strong[0].id,
      summary: `Auto-matched by ${strong[0].reasons.join(' · ')}`,
      candidates,
    };
  }
  if (candidates.length === 1 && (candidates[0].reasons.includes('Exact Title') || candidates[0].reasons.includes('Exact Client'))) {
    return {
      status: 'exact',
      bestId: candidates[0].id,
      summary: `Matched by ${candidates[0].reasons.join(' · ')}`,
      candidates,
    };
  }
  return {
    status: 'ambiguous',
    bestId: 0,
    summary: `Possible match (${candidates[0].reasons.join(', ')}) — please confirm.`,
    candidates,
  };
}


export function buildMultiDocWhatsAppMessage(
  docs: DocumentRecord[],
  entityLabel?: string,
  lang: Language = 'en'
): string {
  if (docs.length === 0) return '';
  const header =
    docs.length === 1
      ? `*Document Share*${entityLabel ? ` — ${entityLabel}` : ''}`
      : `*Documents Shared (${docs.length} files)*${entityLabel ? ` — ${entityLabel}` : ''}`;

  const lines = docs.map((d, idx) => {
    const title = getDocumentDisplayName(d, lang);
    const validPart = d.valid_until_year
      ? ` (Valid until ${d.valid_until_year}${d.valid_until_date ? ` / ${formatDateDMY(d.valid_until_date)}` : ''})`
      : '';
    return `${idx + 1}. ${title}${validPart}\n   File: ${d.formatted_filename}`;
  });

  return `${header}\n\n${lines.join('\n')}\n\n(PDF file(s) attached / ready to attach)`;
}

/**
 * Triggers clean sequential downloads for 1 or more PDFs so the user can drop them into WhatsApp Desktop.
 */
export async function downloadDocumentsForShare(docs: DocumentRecord[]): Promise<number> {
  let count = 0;
  for (const d of docs) {
    const a = document.createElement('a');
    a.href = `/api/documents/${d.id}/download`;
    a.download = d.formatted_filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    count++;
    if (docs.length > 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return count;
}
