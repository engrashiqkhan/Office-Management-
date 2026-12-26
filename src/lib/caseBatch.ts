/**
 * Utilities for incrementing and expanding batch court case numbers
 * when multiple cases share identical parties, court, sections, and counsel.
 * Strictly preserves ASCII digits and existing prefix/year formatting.
 */

const BANG_TO_ASCII: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

function toAsciiDigits(raw: string): string {
  return String(raw || '').replace(/[০-৯]/g, (d) => BANG_TO_ASCII[d] ?? d);
}

function padLike(nextNum: number, originalToken: string): string {
  const s = String(nextNum);
  if (originalToken.startsWith('0') && s.length < originalToken.length) {
    return s.padStart(originalToken.length, '0');
  }
  return s;
}

/**
 * Replaces the primary serial number inside a case number string while keeping
 * its prefix and `/YYYY` suffix intact (e.g., "CR 17/2025" + "18" -> "CR 18/2025").
 */
function replacePrimarySerial(template: string, serialToken: string): string {
  const cleanTemplate = template.trim();
  const cleanSerial = toAsciiDigits(serialToken).trim();
  if (!cleanTemplate) return cleanSerial;

  // Pattern 1: "... <digits>/<year>"
  const slashMatch = /^(.*?)(\d+)(\s*\/\s*\d{2,4}.*)$/.exec(cleanTemplate);
  if (slashMatch) {
    const padded = /^\d+$/.test(cleanSerial) ? padLike(Number(cleanSerial), slashMatch[2]) : cleanSerial;
    return `${slashMatch[1]}${padded}${slashMatch[3]}`;
  }

  // Pattern 2: replace the last digit group (e.g., "Mamla No 1" -> "Mamla No 2")
  const lastNumMatch = /^(.*?)(\d+)(\D*)$/.exec(cleanTemplate);
  if (lastNumMatch) {
    const padded = /^\d+$/.test(cleanSerial) ? padLike(Number(cleanSerial), lastNumMatch[2]) : cleanSerial;
    return `${lastNumMatch[1]}${padded}${lastNumMatch[3]}`;
  }

  return `${cleanTemplate} ${cleanSerial}`;
}

/**
 * Auto-increments a court case number or Thana FIR number by 1.
 * Examples:
 *  - "17/2025" -> "18/2025"
 *  - "CR 07/2026" -> "CR 08/2026"
 *  - "Metro Sessions (NI 138) 17/2025" -> "Metro Sessions (NI 138) 18/2025"
 *  - "Mamla No 1" -> "Mamla No 2"
 *  - "17" -> "18"
 */
export function incrementCaseNumber(raw?: string | null): string {
  const text = toAsciiDigits(String(raw || '')).trim();
  if (!text) return '';

  // Prefer incrementing the serial immediately before `/YYYY`
  const slashMatch = /^(.*?)(\d+)(\s*\/\s*\d{2,4}.*)$/.exec(text);
  if (slashMatch) {
    const current = Number(slashMatch[2]);
    if (Number.isFinite(current)) {
      return `${slashMatch[1]}${padLike(current + 1, slashMatch[2])}${slashMatch[3]}`;
    }
  }

  // Fallback: increment the last numeric token
  const lastNumMatch = /^(.*?)(\d+)(\D*)$/.exec(text);
  if (lastNumMatch) {
    const current = Number(lastNumMatch[2]);
    if (Number.isFinite(current)) {
      return `${lastNumMatch[1]}${padLike(current + 1, lastNumMatch[2])}${lastNumMatch[3]}`;
    }
  }

  return text;
}

/**
 * Expands a primary case number plus optional extra comma/semicolon/newline-separated
 * numbers or short numeric ranges (e.g. "18, 19" or "18-20" or "18/2025, 19/2025")
 * into a deduplicated ordered array of full case number inputs.
 */
export function expandBatchCaseNumbers(primaryRaw: string, extraRaw: string): string[] {
  const primary = toAsciiDigits(String(primaryRaw || '')).trim();
  const extra = toAsciiDigits(String(extraRaw || '')).trim();
  const out: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  if (primary) pushUnique(primary);
  if (!extra) return out;

  const tokens = extra
    .split(/[,;\n\r]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    // Support compact numeric ranges like "18-20" (guarded to max 50 items per range)
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 50) {
        for (let n = start; n <= end; n++) {
          const serialStr = padLike(n, rangeMatch[1]);
          pushUnique(primary ? replacePrimarySerial(primary, serialStr) : serialStr);
        }
        continue;
      }
    }

    // Digits-only token inherits prefix & `/YYYY` from primary case number
    if (/^\d+$/.test(token)) {
      pushUnique(primary ? replacePrimarySerial(primary, token) : token);
      continue;
    }

    // Token like "18/2025" inherits only the prefix before primary's serial if primary has a prefix
    if (/^\d+\s*\/\s*\d{2,4}$/.test(token) && primary) {
      const prefixMatch = /^(.*?)\d+\s*\/\s*\d{2,4}/.exec(primary);
      const prefix = prefixMatch ? prefixMatch[1].trim() : '';
      pushUnique(prefix ? `${prefix} ${token.replace(/\s+/g, '')}` : token.replace(/\s+/g, ''));
      continue;
    }

    // Otherwise use the entered string verbatim
    pushUnique(token);
  }

  return out;
}
