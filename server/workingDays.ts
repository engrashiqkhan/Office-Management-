export interface HolidayRecord {
  id: number;
  holiday_date: string;
  title: string;
  title_bn: string;
  type: string;
}

const SPELLING_FIXES: Array<[RegExp, string]> = [
  [/\bsubmited\b/gi, 'submitted'],
  [/\bdocumnet(s)?\b/gi, 'document$1'],
  [/\bdocuemnt(s)?\b/gi, 'document$1'],
  [/\bcertifcate(s)?\b/gi, 'certificate$1'],
  [/\bcerificate(s)?\b/gi, 'certificate$1'],
  [/\bhearning(s)?\b/gi, 'hearing$1'],
  [/\brecieve(d)?\b/gi, 'receive$1'],
  [/\bseperate\b/gi, 'separate'],
  [/\bprogres\b/gi, 'progress'],
  [/\bcompeleted\b/gi, 'completed'],
  [/\bpendingg\b/gi, 'pending'],
  [/\bgoverment\b/gi, 'government'],
  [/\bagreemnt\b/gi, 'agreement'],
  [/\bclearence\b/gi, 'clearance'],
  [/\bapplicaton\b/gi, 'application'],
];

export function cleanReportText(input: string): string {
  let out = (input || '')
    .replace(/\[[^\]]+\]\s*/g, '') // Strip any bracketed tags like [Solar], [High], [Instant]
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\.{2,}/g, '.')
    .trim();

  for (const [pattern, replacement] of SPELLING_FIXES) {
    out = out.replace(pattern, replacement);
  }
  return out.trim();
}

export function formatDateDMY(input?: string | null): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  const datePart = raw.includes('T') ? raw.slice(0, 10) : raw;
  const parts = datePart.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return raw;
  return `${String(parts[2]).padStart(2, '0')}/${String(parts[1]).padStart(2, '0')}/${parts[0]}`;
}

export function formatHumanDate(ymd: string): string {
  return formatDateDMY(ymd);
}

export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function isWorkingDay(
  ymd: string,
  excludeSaturday: boolean,
  holidays: HolidayRecord[]
): { working: boolean; reason?: 'friday' | 'saturday' | 'holiday'; holidayTitle?: string } {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun ... 5=Fri, 6=Sat

  if (day === 5) {
    return { working: false, reason: 'friday' };
  }
  if (excludeSaturday && day === 6) {
    return { working: false, reason: 'saturday' };
  }
  const matched = holidays.find((h) => h.holiday_date === ymd);
  if (matched) {
    return { working: false, reason: 'holiday', holidayTitle: matched.title };
  }
  return { working: true };
}

export function getNextWorkingDay(
  fromYmd: string,
  excludeSaturday: boolean,
  holidays: HolidayRecord[],
  includeStart = false
): string {
  let cursor = includeStart ? fromYmd : addDaysYmd(fromYmd, 1);
  for (let i = 0; i < 60; i++) {
    if (isWorkingDay(cursor, excludeSaturday, holidays).working) {
      return cursor;
    }
    cursor = addDaysYmd(cursor, 1);
  }
  return cursor;
}
