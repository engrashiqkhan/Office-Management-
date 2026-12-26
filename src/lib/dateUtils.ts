import type { BankAccountEntry, Company, CourtCase, Holiday } from '../types/office';

export function todayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateDMY(input?: string | null): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  const datePart = raw.includes('T') ? raw.slice(0, 10) : raw;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(datePart);
  if (!m) return raw;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function parseDMYToYmd(input: string): string {
  const raw = (input || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(raw);
  if (!m) return raw;
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  return `${m[3]}-${mm}-${dd}`;
}

export function tradeLicenseExpiryFromYear(yearStr: string): string {
  const yr = String(yearStr || '').replace(/[^\d]/g, '').slice(0, 4);
  if (yr.length !== 4) return '';
  return `${yr}-06-30`;
}

export function extractTradeLicenseYear(ymd?: string): string {
  if (!ymd) return '';
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(ymd.trim());
  return m ? m[1] : '';
}

export function getActiveBdFiscalEndYear(refYmd?: string): number {
  const base = refYmd && /^\d{4}-\d{2}-\d{2}$/.test(refYmd) ? refYmd : todayYmd();
  const [y, m] = base.split('-').map(Number);
  return m >= 7 ? y + 1 : y;
}

export function getNbrPersonalTaxDueDate(refYmd?: string, monthDay = '11-30'): string {
  const base = refYmd && /^\d{4}-\d{2}-\d{2}$/.test(refYmd) ? refYmd : todayYmd();
  const [y] = base.split('-').map(Number);
  const safeMd = /^\d{2}-\d{2}$/.test(monthDay) ? monthDay : '11-30';
  return `${y}-${safeMd}`;
}

export function getNextNbrPersonalTaxDueAfterFiling(filedYmd?: string, monthDay = '11-30'): string {
  const base = filedYmd && /^\d{4}-\d{2}-\d{2}$/.test(filedYmd) ? filedYmd : todayYmd();
  const [y, m] = base.split('-').map(Number);
  const safeMd = /^\d{2}-\d{2}$/.test(monthDay) ? monthDay : '11-30';
  // Bangladesh Assessment Year runs 1 July - 30 June: filing Jul-Dec covers current year Tax Day -> next is (y+1); filing Jan-Jun covers prior year delayed -> next is (y).
  const nextYear = m >= 7 ? y + 1 : y;
  return `${nextYear}-${safeMd}`;
}

export function getNbrCorpTaxDueDate(auditYearEndYmd?: string, refYmd?: string): string {
  const activeFyEnd = getActiveBdFiscalEndYear(refYmd);
  const baseEnd =
    auditYearEndYmd && /^\d{4}-\d{2}-\d{2}$/.test(auditYearEndYmd)
      ? auditYearEndYmd
      : `${activeFyEnd - 1}-06-30`;
  const [y, m] = baseEnd.split('-').map(Number);
  // Income Tax Act 2023: 15th day of the 9th month following the end of the income year
  const totalMonths = y * 12 + (m - 1) + 9;
  const dueY = Math.floor(totalMonths / 12);
  const dueM = (totalMonths % 12) + 1;
  return `${dueY}-${String(dueM).padStart(2, '0')}-15`;
}

function addMonthsClamped(ymd: string, months: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const maxDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, maxDay);
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

export function deriveCompanyInitials(companyName: string): string {
  const cleaned = (companyName || '').trim();
  if (!cleaned) return 'COMP';
  const stopWords = new Set(['of', 'the', 'and', 'for', 'in', 'to', 'a', 'an', 'at', 'by', '&']);
  const tokens = cleaned
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !stopWords.has(t.toLowerCase()));
  if (tokens.length === 0) return 'COMP';
  if (tokens.length === 1) {
    return tokens[0].slice(0, 4).toUpperCase();
  }
  return tokens
    .map((t) => t[0].toUpperCase())
    .join('')
    .slice(0, 8);
}

export function deriveProjectShortCode(title: string, fallbackCode = 'PRJ'): string {
  const cleaned = (title || '').trim();
  if (!cleaned) return fallbackCode;
  const stopWords = new Set(['of', 'the', 'and', 'for', 'in', 'to', 'a', 'an', 'with', 'on', '&']);
  const tokens = cleaned
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && !stopWords.has(t.toLowerCase()));
  if (tokens.length === 0) return fallbackCode;
  if (tokens.length === 1) return tokens[0].slice(0, 6).toUpperCase();
  return tokens
    .slice(0, 4)
    .map((t) => t[0].toUpperCase())
    .join('');
}

export function extractThanaGrSuggestion(
  thanaCaseNo?: string | null,
  thanaCaseDate?: string | null,
  fallbackYear?: number | null
): string {
  const raw = (thanaCaseNo || '').trim();
  const dt = (thanaCaseDate || '').trim();
  const dateYearMatch = /^(\d{4})-\d{2}-\d{2}$/.exec(dt);
  const year = dateYearMatch ? Number(dateYearMatch[1]) : fallbackYear || new Date().getFullYear();

  if (!raw) return `GR /${year}`;

  // If already contains <number>/<year>, keep exact serial and prefix with GR
  const slashMatch = /(?:mamla\s*no\.?\s*|fir\s*no\.?\s*|case\s*no\.?\s*|gr\s*)?(\d+)\s*\/\s*(\d{4}|\d{2})/i.exec(raw);
  if (slashMatch) {
    const num = slashMatch[1];
    const yr = slashMatch[2].length === 2 ? `20${slashMatch[2]}` : slashMatch[2];
    return `GR ${num}/${yr}`;
  }

  // Extract the primary case number (e.g., "Mamla No 1" -> "01" or "1", "FIR 07" -> "07")
  const numMatch = /(\d+)/.exec(raw);
  if (numMatch) {
    const rawNum = numMatch[1];
    const formattedNum = rawNum.length === 1 ? `0${rawNum}` : rawNum;
    return `GR ${formattedNum}/${year}`;
  }

  return `GR ${raw}/${year}`;
}

export function formatDocFilenameSegment(input: string, maxLen = 40): string {
  const cleaned = (input || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return (cleaned || 'Item').slice(0, maxLen);
}

export function formatDocDateDMY(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!m) return formatDocFilenameSegment(ymd || todayYmd(), 12);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function getRjscCompanyStatutoryDates(opts: {
  incorporationDate?: string;
  lastAgmDate?: string;
  auditYearEnd?: string;
  aoaTenureYears?: number;
  formXiiLastUpdated?: string;
}): {
  corpTaxDue: string;
  nextAgmDue: string;
  agmOuterCeiling: string;
  auditReportDue: string;
  scheduleXDue: string;
  rjscAuditFilingDue: string;
  formXiiDue: string;
} {
  const corpTaxDue = getNbrCorpTaxDueDate(opts.auditYearEnd);
  let nextAgmDue = '';
  let agmOuterCeiling = '';
  if (opts.lastAgmDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.lastAgmDate)) {
    nextAgmDue = addMonthsClamped(opts.lastAgmDate, 12);
    // Companies Act 1994 Sec. 81: max 15 months between AGMs AND once in each calendar year
    const fifteenMonths = addMonthsClamped(opts.lastAgmDate, 15);
    const nextCalYearEnd = `${Number(opts.lastAgmDate.slice(0, 4)) + 1}-12-31`;
    agmOuterCeiling = fifteenMonths < nextCalYearEnd ? fifteenMonths : nextCalYearEnd;
  } else if (opts.incorporationDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.incorporationDate)) {
    nextAgmDue = addMonthsClamped(opts.incorporationDate, 18);
    agmOuterCeiling = nextAgmDue;
  }
  const auditReportDue = nextAgmDue ? addDaysYmd(nextAgmDue, -21) : '';
  const scheduleXDue = nextAgmDue ? addDaysYmd(nextAgmDue, 21) : '';
  const rjscAuditFilingDue = nextAgmDue ? addDaysYmd(nextAgmDue, 30) : '';
  const tenure = Math.max(1, Number(opts.aoaTenureYears || 3));
  const formBase =
    (opts.formXiiLastUpdated && /^\d{4}-\d{2}-\d{2}$/.test(opts.formXiiLastUpdated) && opts.formXiiLastUpdated) ||
    (opts.incorporationDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.incorporationDate) && opts.incorporationDate) ||
    '';
  const formXiiDue = formBase ? addMonthsClamped(formBase, tenure * 12) : '';
  return {
    corpTaxDue,
    nextAgmDue,
    agmOuterCeiling,
    auditReportDue,
    scheduleXDue,
    rjscAuditFilingDue,
    formXiiDue,
  };
}

export function parseBankAccountsJson(
  jsonStr?: string,
  fallbackBank = '',
  fallbackAccountNo = '',
  fallbackBranch = ''
): BankAccountEntry[] {
  if (jsonStr && jsonStr.trim() && jsonStr.trim() !== '[]') {
    try {
      const parsed = JSON.parse(jsonStr);
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .filter((item) => item && (item.bank_name || item.account_no || item.branch))
          .map((item, idx) => ({
            bank_name: String(item.bank_name || '').trim(),
            account_no: String(item.account_no || '').trim(),
            branch: String(item.branch || '').trim(),
            account_type: String(item.account_type || 'Current').trim(),
            is_primary: item.is_primary !== undefined ? Boolean(item.is_primary) : idx === 0,
          }));
        if (cleaned.length > 0) return cleaned;
      }
    } catch {
      // fall back to legacy columns
    }
  }
  if (fallbackBank || fallbackAccountNo || fallbackBranch) {
    return [
      {
        bank_name: fallbackBank || '',
        account_no: fallbackAccountNo || '',
        branch: fallbackBranch || '',
        account_type: 'Current',
        is_primary: true,
      },
    ];
  }
  return [];
}

export interface UnifiedProprietorGroup {
  normalizedTin: string;
  displayTin: string;
  proprietorNames: string[];
  companies: Company[];
  dueDate: string;
}

export function getUnifiedProprietorGroups(companies: Company[]): UnifiedProprietorGroup[] {
  const groups = new Map<string, Company[]>();
  for (const co of companies) {
    if (co.company_type !== 'proprietorship') continue;
    const rawTin = (co.etin || '').trim();
    if (!rawTin) continue;
    const norm = rawTin.replace(/[\s\-]/g, '').toUpperCase();
    if (!norm) continue;
    const arr = groups.get(norm) || [];
    arr.push(co);
    groups.set(norm, arr);
  }
  const out: UnifiedProprietorGroup[] = [];
  for (const [norm, list] of groups.entries()) {
    if (list.length < 2) continue;
    const proprietorNames = Array.from(
      new Set(list.map((c) => (c.proprietor_name || c.contact_person || '').trim()).filter(Boolean))
    );
    const dueDates = list.map((c) => c.personal_tax_due_date).filter(Boolean).sort();
    out.push({
      normalizedTin: norm,
      displayTin: list[0].etin.trim(),
      proprietorNames,
      companies: list,
      dueDate: dueDates[0] || '',
    });
  }
  return out;
}

export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysFromToday(targetYmd: string): number | null {
  if (!targetYmd || !/^\d{4}-\d{2}-\d{2}$/.test(targetYmd)) return null;
  const today = todayYmd();
  const [ty, tm, td] = today.split('-').map(Number);
  const [y, m, d] = targetYmd.split('-').map(Number);
  const tUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - tUtc) / (24 * 60 * 60 * 1000));
}

export function checkWorkingDay(
  ymd: string,
  excludeSaturday: boolean,
  holidays: Holiday[]
): { working: boolean; reason?: 'friday' | 'saturday' | 'holiday'; holiday?: Holiday } {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return { working: true };
  const [y, m, d] = ymd.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (day === 5) return { working: false, reason: 'friday' };
  if (excludeSaturday && day === 6) return { working: false, reason: 'saturday' };
  const holiday = holidays.find((h) => h.holiday_date === ymd);
  if (holiday) return { working: false, reason: 'holiday', holiday };
  return { working: true };
}

export function snapToNextWorkingDay(
  ymd: string,
  excludeSaturday: boolean,
  holidays: Holiday[],
  includeStart = false
): string {
  let cursor = includeStart ? ymd : addDaysYmd(ymd, 1);
  for (let i = 0; i < 60; i++) {
    if (checkWorkingDay(cursor, excludeSaturday, holidays).working) return cursor;
    cursor = addDaysYmd(cursor, 1);
  }
  return cursor;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getHearingAlertLevel(c: CourtCase): 'overdue' | 'today' | 'urgent_3d' | 'soon_7d' | 'missing_date' | 'normal' {
  if (c.lifecycle_stage === 'upcoming' || c.lifecycle_stage === 'closed' || c.lifecycle_stage === 'completed' || c.status !== 'ongoing') {
    return 'normal';
  }
  if (!c.next_hearing_date) return 'missing_date';
  const diff = diffDaysFromToday(c.next_hearing_date);
  if (diff === null) return 'missing_date';
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  if (diff <= 3) return 'urgent_3d';
  if (diff <= 7) return 'soon_7d';
  return 'normal';
}

export interface ComplianceAlertItem {
  companyId: number;
  companyName: string;
  companyCode: string;
  label: string;
  dueDate: string;
  daysLeft: number | null;
  severity: 'critical' | 'warning' | 'info';
  kind:
    | 'agm'
    | 'agm_ceiling'
    | 'audit'
    | 'schedule_x'
    | 'rjsc_accounts'
    | 'corp_tax'
    | 'form_xii'
    | 'trade_license'
    | 'personal_tax'
    | 'vat_15th';
}

export function getCompanyComplianceAlerts(companies: Company[]): ComplianceAlertItem[] {
  const alerts: ComplianceAlertItem[] = [];
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const dayOfMonth = now.getDate();
  const seenProprietorTins = new Set<string>();
  const tinGroupCounts = new Map<string, number>();
  for (const co of companies) {
    if (co.company_type === 'proprietorship' && co.etin && co.etin.trim()) {
      const norm = co.etin.trim().replace(/[\s\-]/g, '').toUpperCase();
      tinGroupCounts.set(norm, (tinGroupCounts.get(norm) || 0) + 1);
    }
  }

  for (const co of companies) {
    const checkDate = (
      dueDate: string | undefined,
      label: string,
      kind: ComplianceAlertItem['kind']
    ) => {
      if (!dueDate) return;
      const diff = diffDaysFromToday(dueDate);
      if (diff === null) return;
      // Trigger advance reminders at least 3 months (90 days) before due dates
      if (diff <= 90) {
        alerts.push({
          companyId: co.id,
          companyName: co.name,
          companyCode: co.company_short_code || co.company_code,
          label,
          dueDate,
          daysLeft: diff,
          severity: diff <= 0 ? 'critical' : diff <= 30 ? 'critical' : 'warning',
          kind,
        });
      }
    };

    // Trade License applies to BOTH Limited Companies and Proprietorships in Bangladesh (June 30 cycle + Sec. 264 PSR prerequisite)
    const psrTag = co.psr_verified_fy ? '' : ' [PSR Required under IT Act Sec. 264]';
    checkDate(co.trade_license_expiry, `Trade License Renewal (30 June)${psrTag}`, 'trade_license');

    if (co.company_type === 'limited') {
      checkDate(co.next_agm_due_date, 'AGM Target Due (Sec. 81)', 'agm');
      if (co.agm_outer_ceiling_date && co.agm_outer_ceiling_date !== co.next_agm_due_date) {
        checkDate(co.agm_outer_ceiling_date, 'AGM 15-Month / Year-End Outer Limit (Sec. 81)', 'agm_ceiling');
      }
      checkDate(co.audit_report_due_date, 'Audit Report Circulation (21d Pre-AGM, Sec. 183)', 'audit');
      checkDate(co.schedule_x_due_date, 'RJSC Schedule X Annual Return (AGM + 21d, Sec. 36)', 'schedule_x');
      checkDate(co.rjsc_audit_filing_due_date, 'RJSC Audited Financials Filing (AGM + 30d, Sec. 190)', 'rjsc_accounts');
      checkDate(co.corp_tax_due_date, 'Corporate Tax Return (IT Act Sec. 166)', 'corp_tax');
      checkDate(co.form_xii_due_date, 'Form XII Directors Tenure / Filing (Sec. 115)', 'form_xii');
    } else {
      const normTin = (co.etin || '').trim().replace(/[\s\-]/g, '').toUpperCase();
      if (normTin && (tinGroupCounts.get(normTin) || 0) > 1) {
        if (!seenProprietorTins.has(normTin)) {
          seenProprietorTins.add(normTin);
          const owner = co.proprietor_name || co.contact_person || co.name;
          checkDate(
            co.personal_tax_due_date,
            `Merged Proprietor Tax Return (TIN ${co.etin.trim()} — ${owner})`,
            'personal_tax'
          );
        }
      } else {
        checkDate(co.personal_tax_due_date, 'Proprietor Tax Return (NBR Tax Day)', 'personal_tax');
      }
    }

    // Monthly VAT Return (Mushak-9.1) due on the 15th if BIN is registered (VAT & SD Act 2012 Sec. 64 / 85)
    if (co.bin && co.bin.trim()) {
      const filedCurrentMonth = co.vat_last_return_month === currentMonth;
      if (!filedCurrentMonth) {
        const due15 = `${currentMonth}-15`;
        const diff15 = diffDaysFromToday(due15);
        if (dayOfMonth > 15) {
          alerts.push({
            companyId: co.id,
            companyName: co.name,
            companyCode: co.company_short_code || co.company_code,
            label: 'Mushak-9.1 VAT Return Overdue (Sec. 85: BDT 10,000 Fine + 1%/mo Interest Risk)',
            dueDate: due15,
            daysLeft: diff15,
            severity: 'critical',
            kind: 'vat_15th',
          });
        } else {
          alerts.push({
            companyId: co.id,
            companyName: co.name,
            companyCode: co.company_short_code || co.company_code,
            label: 'Monthly Mushak-9.1 VAT Return Due on 15th (Sec. 64)',
            dueDate: due15,
            daysLeft: diff15,
            severity: dayOfMonth >= 10 ? 'warning' : 'info',
            kind: 'vat_15th',
          });
        }
      }
    }
  }

  return alerts.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
}

export const DEFAULT_NI_ACT_STEPS = {
  cheque_no: '',
  bank_name: '',
  branch_name: '',
  cheque_amount_bdt: '',
  cheque_date: '',
  presented_date: '',
  dishonour_date: '',
  dishonour_reason: 'Insufficient Funds',
  notice_sent_date: '',
  notice_mode: '' as '' | 'registered_ad' | 'hand_delivery' | 'newspaper' | 'courier',
  notice_received_date: '',
  case_filed_date: '',
  appeal_filed: false,
  appeal_deposit_paid: false,
  notes: '',
};

export function parseNiActSteps(raw?: string | null) {
  if (!raw || !raw.trim() || raw.trim() === '{}') return { ...DEFAULT_NI_ACT_STEPS };
  try {
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_NI_ACT_STEPS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_NI_ACT_STEPS };
  }
}

export function isNiActCase(c: {
  case_prefix?: string | null;
  case_no?: string | null;
  case_name?: string | null;
  legal_sections_json?: string | null;
  ni_act_steps_json?: string | null;
}): boolean {
  const hay = `${c.case_prefix || ''} ${c.case_no || ''} ${c.case_name || ''}`.toLowerCase();
  if (hay.includes('ni act') || hay.includes('ni 138') || hay.includes('138') || hay.includes('cheque dishonour') || hay.includes('চেক')) {
    return true;
  }
  const secRaw = (c.legal_sections_json || '').toLowerCase();
  if (secRaw.includes('negotiable') || secRaw.includes('"138"') || secRaw.includes('"141"') || secRaw.includes('"138a"')) {
    return true;
  }
  const niRaw = (c.ni_act_steps_json || '').trim();
  if (niRaw && niRaw !== '{}') return true;
  return false;
}

export interface NiActComputedDeadlines {
  presentationDeadline: string; // Cheque date + 6 months (Sec. 138(a))
  noticeDeadline: string;       // Dishonour date + 30 days (Sec. 138(b))
  paymentWaitEnd: string;       // Notice served/received date + 30 days (Sec. 138(c))
  filingDeadline: string;       // Payment wait end + 30 days (Sec. 141(b))
  appealDepositBdt: number | null; // 50% of cheque amount (Sec. 138A)
}

export function computeNiActDeadlines(steps: typeof DEFAULT_NI_ACT_STEPS): NiActComputedDeadlines {
  const addMonthsYmd = (ymd: string, months: number): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
    if (!m) return '';
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + months, Number(m[3])));
    return d.toISOString().slice(0, 10);
  };
  const presentationDeadline = steps.cheque_date ? addMonthsYmd(steps.cheque_date, 6) : '';
  const noticeDeadline = steps.dishonour_date ? addDaysYmd(steps.dishonour_date, 30) : '';
  const noticeBase = steps.notice_received_date || steps.notice_sent_date || '';
  const paymentWaitEnd = noticeBase ? addDaysYmd(noticeBase, 30) : '';
  const filingDeadline = paymentWaitEnd ? addDaysYmd(paymentWaitEnd, 30) : '';
  const cleanedAmt = Number(String(steps.cheque_amount_bdt || '').replace(/[^\d.]/g, ''));
  const appealDepositBdt = Number.isFinite(cleanedAmt) && cleanedAmt > 0 ? Math.round(cleanedAmt * 0.5) : null;
  return {
    presentationDeadline,
    noticeDeadline,
    paymentWaitEnd,
    filingDeadline,
    appealDepositBdt,
  };
}

export function getNiActUrgentAlert(c: {
  case_prefix?: string | null;
  case_no?: string | null;
  case_name?: string | null;
  legal_sections_json?: string | null;
  ni_act_steps_json?: string | null;
}): { label: string; dueDate: string; daysLeft: number; severity: 'critical' | 'warning' } | null {
  if (!isNiActCase(c)) return null;
  const steps = parseNiActSteps(c.ni_act_steps_json);
  const calc = computeNiActDeadlines(steps);

  // Priority 1: Dishonoured but Demand Notice not sent yet (30d statutory limit!)
  if (steps.dishonour_date && !steps.notice_sent_date && calc.noticeDeadline) {
    const left = diffDaysFromToday(calc.noticeDeadline) ?? 0;
    if (left <= 15) {
      return {
        label: left < 0 ? 'NI 138 Demand Notice OVERDUE' : 'NI 138 Demand Notice Due (30d)',
        dueDate: calc.noticeDeadline,
        daysLeft: left,
        severity: left <= 5 ? 'critical' : 'warning',
      };
    }
  }
  // Priority 2: Notice served, payment wait ending / CR case filing window (30d under Sec. 141!)
  if ((steps.notice_received_date || steps.notice_sent_date) && !steps.case_filed_date && calc.filingDeadline) {
    const left = diffDaysFromToday(calc.filingDeadline) ?? 0;
    if (left <= 20) {
      return {
        label: left < 0 ? 'NI 141 Filing Window EXPIRED' : 'NI 141 CR Case Filing Due (30d)',
        dueDate: calc.filingDeadline,
        daysLeft: left,
        severity: left <= 7 ? 'critical' : 'warning',
      };
    }
  }
  // Priority 3: Cheque not presented yet, 6-month validity approaching
  if (steps.cheque_date && !steps.presented_date && !steps.dishonour_date && calc.presentationDeadline) {
    const left = diffDaysFromToday(calc.presentationDeadline) ?? 0;
    if (left <= 30) {
      return {
        label: left < 0 ? 'NI 138 Cheque 6-Month Expired' : 'NI 138 Present Cheque (6m Limit)',
        dueDate: calc.presentationDeadline,
        daysLeft: left,
        severity: left <= 10 ? 'critical' : 'warning',
      };
    }
  }
  return null;
}

export function getBdCourtLimitationHint(
  casePrefix?: string | null,
  courtLevel?: string | null,
  legalSectionsJson?: string | null
): string | null {
  const pref = (casePrefix || '').toLowerCase();
  const lvl = (courtLevel || '').toLowerCase();
  const sec = (legalSectionsJson || '').toLowerCase();
  if (pref.includes('ni') || pref.includes('138') || sec.includes('negotiable') || sec.includes('"138"')) {
    return 'NI Act 1881 Sec. 138/138A/141: Present cheque within 6 months → Demand Notice within 30d of dishonour (Regd AD / Hand / Newspaper) → Wait 30d → File CR Case within 30d (Sessions trial) → Appeal requires 50% cheque deposit.';
  }
  if (pref.includes('artha') || lvl === 'artha_rin') {
    return 'Artha Rin Adalat Ain 2003: Written statement within 30d (max 60d); Mediation (ADR Sec. 22) mandatory before trial; Appeal within 60d on 50% decree deposit (Sec. 41).';
  }
  if (pref.includes('company') || pref.includes('228')) {
    return 'Companies Act 1994 Sec. 81(2)/85: Condone missed AGM at High Court Company Bench → Hold AGM → File Schedule X within 21d & Audited Accounts within 30d at RJSC.';
  }
  if (pref.includes('labour') || lvl === 'labour_court') {
    return 'Bangladesh Labour Act 2006: Grievance notice within 30d of cause of action; employer reply within 15d; file at Labour Court within 30d thereafter (Sec. 33); Appeal within 60d.';
  }
  if (pref.includes('arbitration')) {
    return 'Arbitration Act 2001: Interim relief under Sec. 7A; application to set aside arbitral award within 60 days of receipt (Sec. 42).';
  }
  if (pref.includes('execution') || pref.includes('jari')) {
    return 'CPC Order XXI / Artha Rin Sec. 28–34: Execute decree within limitation (3 yrs first application / 12 yrs outer cap under Limitation Act Art. 182–183 & CPC Sec. 48).';
  }
  if (pref.includes('family') || lvl === 'family_court') {
    return 'Family Courts Act 2023: Pre-trial & post-evidence compromise attempts mandatory; Appeal within 30 days to District Judge.';
  }
  if (pref.includes('appeal') || pref.includes('revision')) {
    return 'Limitation Act 1908: Check statutory appeal/revision filing period (30d District/Sessions criminal appeal; 60d–90d Civil/High Court appeal; exclude certified copy time under Sec. 12).';
  }
  return null;
}

export function parseCaseYearRule(
  caseNo: string,
  opts?: { courtLevel?: string; thanaCaseDate?: string; allowEmpty?: boolean }
): { valid: boolean; year: number | null; isMandatory2027Plus: boolean } {
  const trimmed = (caseNo || '').trim();
  if (!trimmed) {
    if (opts?.courtLevel === 'thana' || opts?.allowEmpty) {
      const d = opts?.thanaCaseDate || '';
      const ym = /^(\d{4})-\d{2}-\d{2}$/.exec(d);
      const yr = ym ? Number(ym[1]) : new Date().getFullYear();
      return { valid: true, year: yr, isMandatory2027Plus: yr >= 2027 };
    }
    return { valid: false, year: null, isMandatory2027Plus: false };
  }
  // Supports "125/2026", "CR 125/2026", "Artha Rin 45/2026", "Dudok GR 12/2026", "Company Matter 14/2026", "Writ 880/26"
  const m = /^([A-Za-z0-9][A-Za-z0-9\s.\-&()]*?)\/(\d{2}|\d{4})$/.exec(trimmed);
  if (m) {
    const yr = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    return { valid: true, year: yr, isMandatory2027Plus: yr >= 2027 };
  }
  // Also allow Thana FIR style like "Mamla No 1" when courtLevel === 'thana'
  if (opts?.courtLevel === 'thana') {
    const d = opts?.thanaCaseDate || '';
    const ym = /^(\d{4})-\d{2}-\d{2}$/.exec(d);
    const yr = ym ? Number(ym[1]) : new Date().getFullYear();
    return { valid: true, year: yr, isMandatory2027Plus: yr >= 2027 };
  }
  return { valid: false, year: null, isMandatory2027Plus: false };
}
