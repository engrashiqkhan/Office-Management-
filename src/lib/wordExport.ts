export type DraftTemplateKind =
  | 'board_meeting_notice'
  | 'board_resolution_minutes'
  | 'bank_application'
  | 'ni_138_notice'
  | 'agm_condonation_petition'
  | 'time_petition'
  | 'rjsc_cover_letter'
  | 'client_update_email'
  | 'custom_legal';

export interface DraftBasicFieldDef {
  key: string;
  label: string;
  labelBn: string;
  placeholder: string;
  type?: 'text' | 'date';
  core?: boolean;
}

export const DRAFT_BASIC_FIELDS: Record<DraftTemplateKind, DraftBasicFieldDef[]> = {
  board_meeting_notice: [
    { key: 'company_name', label: 'Company Name', labelBn: 'কোম্পানির নাম', placeholder: 'Our Company Limited', core: true },
    { key: 'meeting_date', label: 'Meeting Date', labelBn: 'সভার তারিখ', placeholder: 'DD/MM/YYYY', type: 'date', core: true },
    { key: 'agenda_items', label: 'Main Agenda / Purpose', labelBn: 'মূল আলোচ্যসূচি (Agenda)', placeholder: 'Bank account, signatory update, loan, etc.', core: true },
    { key: 'reg_no', label: 'RJSC Reg / Inc. No.', labelBn: 'RJSC রেজিস্ট্রেশন নম্বর', placeholder: 'e.g., C-123456/2022' },
    { key: 'registered_office', label: 'Registered Office Address', labelBn: 'নিবন্ধিত অফিসের ঠিকানা', placeholder: 'Full office address' },
    { key: 'notice_ref', label: 'Notice Ref No.', labelBn: 'নোটিশ স্মারক / রেফ নং', placeholder: 'e.g., BMN/2026/05' },
    { key: 'notice_date', label: 'Notice Issue Date', labelBn: 'নোটিশ ইস্যুর তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'meeting_no', label: 'Meeting Serial No.', labelBn: 'সভার ক্রমিক নম্বর', placeholder: 'e.g., 14th Board Meeting' },
    { key: 'meeting_time', label: 'Meeting Time', labelBn: 'সভার সময়', placeholder: 'e.g., 03:30 PM' },
    { key: 'meeting_venue', label: 'Meeting Venue', labelBn: 'সভার স্থান', placeholder: 'Registered Office Conference Room' },
    { key: 'signatory_name', label: 'Issued By (MD / Chairman / CS)', labelBn: 'স্বাক্ষরকারীর নাম ও পদবি', placeholder: 'Name, Designation' },
  ],
  board_resolution_minutes: [
    { key: 'company_name', label: 'Company Name', labelBn: 'কোম্পানির নাম', placeholder: 'Our Company Limited', core: true },
    { key: 'meeting_date', label: 'Meeting Date', labelBn: 'সভার তারিখ', placeholder: 'DD/MM/YYYY', type: 'date', core: true },
    { key: 'resolution_purpose', label: 'Main Resolution Purpose', labelBn: 'রেজ্যুলেশনের মূল বিষয়', placeholder: 'Bank A/C, Signatory change, RJSC filing, Loan, etc.', core: true },
    { key: 'authorized_signatories', label: 'Authorized Signatory(ies)', labelBn: 'অনুমোদিত স্বাক্ষরকারী ও ধরন', placeholder: 'e.g., MD & Director (Jointly / Singly)', core: true },
    { key: 'reg_no', label: 'RJSC Reg / Inc. No.', labelBn: 'RJSC রেজিস্ট্রেশন নম্বর', placeholder: 'e.g., C-123456/2022' },
    { key: 'registered_office', label: 'Registered Office Address', labelBn: 'নিবন্ধিত অফিসের ঠিকানা', placeholder: 'Full office address' },
    { key: 'meeting_no', label: 'Meeting Serial No.', labelBn: 'সভার ক্রমিক নম্বর', placeholder: 'e.g., 14th Board Meeting' },
    { key: 'meeting_time', label: 'Meeting Time', labelBn: 'সভার সময়', placeholder: 'e.g., 03:30 PM' },
    { key: 'meeting_venue', label: 'Meeting Venue', labelBn: 'সভার স্থান', placeholder: 'Registered Office' },
    { key: 'chairperson_name', label: 'Chairperson Name', labelBn: 'সভাপতির নাম', placeholder: 'Chairman / MD name' },
    { key: 'directors_present', label: 'Directors Present', labelBn: 'উপস্থিত পরিচালকবৃন্দ', placeholder: 'Names & designations' },
    { key: 'bank_or_authority', label: 'Bank / Authority Name', labelBn: 'ব্যাংক / কর্তৃপক্ষের নাম', placeholder: 'e.g., Dutch-Bangla Bank PLC, Gulshan Branch' },
  ],
  bank_application: [
    { key: 'company_name', label: 'Our Company Name', labelBn: 'আমাদের কোম্পানির নাম', placeholder: 'Company / Proprietorship Name', core: true },
    { key: 'bank_name', label: 'Bank Name', labelBn: 'ব্যাংকের নাম', placeholder: 'e.g., Prime Bank PLC / City Bank PLC', core: true },
    { key: 'subject_line', label: 'Request / Subject', labelBn: 'আবেদনের বিষয়', placeholder: 'Statement / Solvency / Signatory Change / Pay Order / Loan', core: true },
    { key: 'bank_branch', label: 'Branch Name & Address', labelBn: 'শাখার নাম ও ঠিকানা', placeholder: 'e.g., Banani Branch, Dhaka' },
    { key: 'account_no', label: 'Account No. & Type', labelBn: 'অ্যাকাউন্ট নম্বর ও ধরন', placeholder: 'e.g., 1234567890 (Current / CD)' },
    { key: 'reg_no', label: 'Reg No. / Trade License No.', labelBn: 'রেজি / ট্রেড লাইসেন্স নম্বর', placeholder: 'C-123456 / TL No.' },
    { key: 'etin_bin', label: 'eTIN / BIN', labelBn: 'eTIN / BIN', placeholder: 'ASCII digits' },
    { key: 'registered_office', label: 'Company Address & Phone', labelBn: 'কোম্পানির ঠিকানা ও ফোন', placeholder: 'Full address, phone, email' },
    { key: 'letter_date', label: 'Application Date', labelBn: 'আবেদনের তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'ref_no', label: 'Reference No.', labelBn: 'স্মারক / রেফ নং', placeholder: 'e.g., CO/BANK/2026/01' },
    { key: 'resolution_ref', label: 'Board Resolution Date / Ref', labelBn: 'বোর্ড রেজ্যুলেশন তারিখ / রেফ', placeholder: 'If Limited Company' },
    { key: 'signatory_name', label: 'Authorized Signatory & Title', labelBn: 'স্বাক্ষরকারীর নাম ও পদবি', placeholder: 'MD / Proprietor / Authorized Signatory' },
  ],
  ni_138_notice: [
    { key: 'sender_name', label: 'Client / Complainant Name', labelBn: 'প্রেরক / বাদীর নাম', placeholder: 'Full name / Company', core: true },
    { key: 'recipient_name', label: 'Recipient / Drawer Name', labelBn: 'প্রাপক / বিবাদীর নাম', placeholder: 'Full name & designation', core: true },
    { key: 'cheque_no', label: 'Cheque No.', labelBn: 'চেক নম্বর', placeholder: 'e.g., 1234567', core: true },
    { key: 'cheque_amount', label: 'Cheque Amount (BDT)', labelBn: 'চেকের টাকার পরিমাণ', placeholder: 'e.g., 5,00,000', core: true },
    { key: 'notice_date', label: 'Notice Date', labelBn: 'নোটিশের তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'sender_address', label: 'Client Address', labelBn: 'প্রেরকের ঠিকানা', placeholder: 'Holding, Road, Area, City' },
    { key: 'advocate_name', label: 'Advocate Name & Chamber', labelBn: 'আইনজীবীর নাম ও চেম্বার', placeholder: 'Advocate name, Bar / Chamber' },
    { key: 'recipient_address', label: 'Recipient Full Address', labelBn: 'প্রাপকের পূর্ণ ঠিকানা', placeholder: 'Address for Registered Post w/ AD' },
    { key: 'cheque_date', label: 'Cheque Date', labelBn: 'চেকের তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'bank_branch', label: 'Bank & Branch Name', labelBn: 'ব্যাংক ও শাখার নাম', placeholder: 'Bank name, Branch' },
    { key: 'dishonor_date', label: 'Dishonor Memo Date', labelBn: 'চেক ডিজঅনার তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
  ],
  agm_condonation_petition: [
    { key: 'company_name', label: 'Company Name', labelBn: 'কোম্পানির নাম', placeholder: 'XYZ Limited', core: true },
    { key: 'missed_fy', label: 'Pending AGM Year(s)', labelBn: 'বাকি AGM বছরসমূহ', placeholder: 'e.g., 2023, 2024', core: true },
    { key: 'reason_for_delay', label: 'Reason for Delay', labelBn: 'বিলম্বের কারণ', placeholder: 'Audit delay, unavoidable circumstances', core: true },
    { key: 'reg_no', label: 'RJSC Reg / Inc. No.', labelBn: 'RJSC রেজিস্ট্রেশন নম্বর', placeholder: 'e.g., C-123456/2020' },
    { key: 'inc_date', label: 'Incorporation Date', labelBn: 'নিবন্ধনের তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'last_agm_date', label: 'Last Held AGM Date', labelBn: 'সর্বশেষ AGM-এর তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'petitioner_name', label: 'Petitioner Name & Designation', labelBn: 'আবেদনকারীর নাম ও পদবি', placeholder: 'Managing Director / Shareholder' },
    { key: 'registered_office', label: 'Registered Office Address', labelBn: 'নিবন্ধিত অফিসের ঠিকানা', placeholder: 'Office address' },
    { key: 'advocate_name', label: 'Advocate on Record', labelBn: 'আইনজীবীর নাম', placeholder: 'Supreme Court Advocate' },
  ],
  time_petition: [
    { key: 'court_name', label: 'Court Name & No.', labelBn: 'আদালতের নাম ও নম্বর', placeholder: 'e.g., CMM Dhaka, Court-12', core: true },
    { key: 'case_no', label: 'Case Number', labelBn: 'মামলা নম্বর', placeholder: 'e.g., CR 125/2026', core: true },
    { key: 'reason', label: 'Reason for Adjournment', labelBn: 'সময় চাওয়ার কারণ', placeholder: 'Document collection / illness / etc.', core: true },
    { key: 'petition_date', label: 'Filing / Hearing Date', labelBn: 'শুনানির / দাখিলের তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'party_badi', label: 'Badi / Plaintiff', labelBn: 'বাদী', placeholder: 'Complainant / State' },
    { key: 'party_bibadi', label: 'Bibadi / Defendant', labelBn: 'বিবাদী', placeholder: 'Accused / Defendant' },
    { key: 'represented_side', label: 'On Behalf Of', labelBn: 'কার পক্ষে', placeholder: 'Badi / Bibadi name' },
    { key: 'advocate_name', label: 'Advocate Name', labelBn: 'আইনজীবীর নাম', placeholder: 'Advocate name & contact' },
  ],
  rjsc_cover_letter: [
    { key: 'company_name', label: 'Company Name', labelBn: 'কোম্পানির নাম', placeholder: 'Full company name', core: true },
    { key: 'recipient_office', label: 'Addressed To (RJSC / NBR Office)', labelBn: 'প্রাপক অফিস (RJSC / NBR)', placeholder: 'e.g., Registrar, RJSC, Dhaka', core: true },
    { key: 'subject_line', label: 'Filing Subject / Forms', labelBn: 'বিষয় / ফরমসমূহ', placeholder: 'e.g., Schedule X & Audited Accounts', core: true },
    { key: 'letter_date', label: 'Letter Date', labelBn: 'চিঠির তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'ref_no', label: 'Reference No.', labelBn: 'স্মারক / রেফারেন্স নম্বর', placeholder: 'e.g., OM/RJSC/2026/01' },
    { key: 'reg_or_tin', label: 'RJSC Reg No. / eTIN / BIN', labelBn: 'রেজি / eTIN / BIN', placeholder: 'ASCII code/number' },
    { key: 'fiscal_year', label: 'Fiscal / AGM Year', labelBn: 'অর্থবছর / AGM সাল', placeholder: 'e.g., FY 2025-2026' },
    { key: 'signatory_name', label: 'Authorized Signatory & Title', labelBn: 'স্বাক্ষরকারীর নাম ও পদবি', placeholder: 'Name, Designation' },
  ],
  client_update_email: [
    { key: 'client_name', label: 'Client / Recipient Name', labelBn: 'ক্লায়েন্টের নাম', placeholder: 'Full name / Company', core: true },
    { key: 'ref_or_case', label: 'Matter / Case / Company Ref', labelBn: 'বিষয় / মামলা / কোম্পানি রেফ', placeholder: 'Case no or Company code', core: true },
    { key: 'letter_date', label: 'Date', labelBn: 'তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'key_date', label: 'Next Hearing / Due Date', labelBn: 'পরবর্তী তারিখ / ডেডলাইন', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'sender_name', label: 'Sender Name & Title', labelBn: 'প্রেরকের নাম ও পদবি', placeholder: 'Your name & office' },
  ],
  custom_legal: [
    { key: 'sender_name', label: 'From (Sender / Company)', labelBn: 'প্রেরক / প্রতিষ্ঠান', placeholder: 'Name & address', core: true },
    { key: 'recipient_name', label: 'To (Recipient / Authority)', labelBn: 'প্রাপক / কর্তৃপক্ষ', placeholder: 'Name, Designation & address', core: true },
    { key: 'subject_line', label: 'Subject', labelBn: 'বিষয়', placeholder: 'Main subject of the letter/draft', core: true },
    { key: 'letter_date', label: 'Date', labelBn: 'তারিখ', placeholder: 'DD/MM/YYYY', type: 'date' },
    { key: 'ref_no', label: 'Reference No.', labelBn: 'রেফারেন্স নম্বর', placeholder: 'Optional ref no.' },
    { key: 'signatory_name', label: 'Authorized Signatory', labelBn: 'স্বাক্ষরকারীর নাম ও পদবি', placeholder: 'Name, Designation' },
  ],
};

// Matches [[MISSING: Field Name]] or accidental [MISSING: ...] / [FILL: ...]
const MISSING_MARKER_REGEX = /\[\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]\]|\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]/gi;

export function extractMissingFields(draftText: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const text = String(draftText || '');
  let match: RegExpExecArray | null;
  const re = new RegExp(MISSING_MARKER_REGEX.source, 'gi');
  while ((match = re.exec(text)) !== null) {
    const label = (match[1] || match[2] || '').trim();
    if (label && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      found.push(label);
    }
  }
  return found;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInlineToHtml(escapedLine: string, forWord: boolean): string {
  // Bold **text**
  let out = escapedLine.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // Red boxed missing placeholders
  const redBoxStyle = forWord
    ? 'border:1.5pt solid #dc2626;background-color:#fef2f2;color:#b91c1c;font-weight:bold;padding:1pt 5pt;font-size:10pt;'
    : 'display:inline-block;border:1.5px solid #dc2626;background-color:#fef2f2;color:#b91c1c;font-weight:700;padding:1px 6px;border-radius:3px;font-size:11px;margin:0 2px;';

  out = out.replace(
    /\[\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]\]|\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]/gi,
    (_m, g1, g2) => {
      const label = (g1 || g2 || 'INSERT INFO').trim();
      return `<span style="${redBoxStyle}">[ ${label} ]</span>`;
    }
  );
  return out;
}

/**
 * Generates clean HTML fragment for live Smart Letter Preview inside the drawer.
 */
export function buildDraftPreviewBodyHtml(draftText: string): string {
  const lines = String(draftText || '').replace(/\r\n/g, '\n').split('\n');
  return lines
    .map((rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return '<div style="height:8px;"></div>';
      const esc = escapeHtml(rawLine);
      const isHeading =
        /^#{1,3}\s+/.test(trimmed) ||
        (/^[A-Z0-9\s/.,():\-&]{6,90}$/.test(trimmed) && trimmed.length <= 80 && !trimmed.includes('[['));
      if (/^#{1,3}\s+/.test(trimmed)) {
        const clean = escapeHtml(trimmed.replace(/^#{1,3}\s+/, ''));
        return `<div style="font-weight:700;font-size:13px;color:#0f172a;margin:8px 0 4px 0;text-align:center;text-decoration:underline;">${formatInlineToHtml(clean, false)}</div>`;
      }
      if (/^(subject|বিষয়|memo|ref|স্মারক)\s*:/i.test(trimmed)) {
        return `<p style="font-weight:700;margin:6px 0;color:#0f172a;">${formatInlineToHtml(esc, false)}</p>`;
      }
      if (isHeading && trimmed === trimmed.toUpperCase()) {
        return `<div style="font-weight:700;font-size:12.5px;color:#0f172a;margin:8px 0 4px 0;text-align:center;">${formatInlineToHtml(esc, false)}</div>`;
      }
      return `<p style="margin:3px 0;line-height:1.65;text-align:justify;color:#1e293b;">${formatInlineToHtml(esc, false)}</p>`;
    })
    .join('');
}

/**
 * Builds a complete Microsoft Word-compatible (.doc) HTML document with A4/Legal page setup,
 * Nikosh/Calibri bilingual font stack, crisp letterhead, and true red-bordered fill-in boxes.
 */
export function buildWordDocumentHtml(title: string, draftText: string, paperSize: 'A4' | 'Legal' = 'A4'): string {
  const missingFields = extractMissingFields(draftText);
  const pageDims =
    paperSize === 'Legal' ? 'size: 8.5in 14.0in; margin: 0.9in 0.9in 0.9in 0.9in;' : 'size: 210mm 297mm; margin: 0.85in 0.85in 0.85in 0.85in;';

  const lines = String(draftText || '').replace(/\r\n/g, '\n').split('\n');
  const bodyHtml = lines
    .map((rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return '<p style="margin:0 0 6pt 0;font-size:6pt;">&nbsp;</p>';
      const esc = escapeHtml(rawLine);
      if (/^#{1,3}\s+/.test(trimmed)) {
        const clean = escapeHtml(trimmed.replace(/^#{1,3}\s+/, ''));
        return `<p style="margin:10pt 0 5pt 0;font-size:13pt;font-weight:bold;text-align:center;text-decoration:underline;color:#0f172a;">${formatInlineToHtml(clean, true)}</p>`;
      }
      if (/^(subject|বিষয়|memo|ref|স্মারক)\s*:/i.test(trimmed)) {
        return `<p style="margin:8pt 0 6pt 0;font-size:11pt;font-weight:bold;color:#0f172a;">${formatInlineToHtml(esc, true)}</p>`;
      }
      if (
        /^[A-Z0-9\s/.,():\-&]{6,90}$/.test(trimmed) &&
        trimmed === trimmed.toUpperCase() &&
        !trimmed.includes('[[')
      ) {
        return `<p style="margin:10pt 0 4pt 0;font-size:12pt;font-weight:bold;text-align:center;color:#0f172a;">${formatInlineToHtml(esc, true)}</p>`;
      }
      return `<p style="margin:0 0 5pt 0;font-size:11pt;line-height:1.45;text-align:justify;color:#111827;">${formatInlineToHtml(esc, true)}</p>`;
    })
    .join('\n');

  const checklistBanner =
    missingFields.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin-bottom:14pt;border:1.5pt solid #dc2626;background-color:#fef2f2;">
          <tr>
            <td style="padding:7pt 10pt;font-size:9.5pt;color:#991b1b;">
              <strong>ACTION REQUIRED BEFORE SIGN / PRINT:</strong> Please fill in the ${missingFields.length} red-boxed field(s) below:
              <br/>${missingFields.map((f, i) => `<strong>${i + 1}.</strong> ${escapeHtml(f)}`).join(' &nbsp;|&nbsp; ')}
              <br/><span style="font-size:8.5pt;color:#7f1d1d;">(Delete this notice box once all red boxes are replaced.)</span>
            </td>
          </tr>
        </table>`
      : '';

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word"
xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<!--[if gte mso 9]>
<xml>
  <w:WordDocument>
    <w:View>Print</w:View>
    <w:Zoom>100</w:Zoom>
    <w:DoNotOptimizeForBrowser/>
  </w:WordDocument>
</xml>
<![endif]-->
<style>
  @page WordSection1 {
    ${pageDims}
    mso-header-margin: 0.4in;
    mso-footer-margin: 0.4in;
  }
  div.WordSection1 {
    page: WordSection1;
  }
  body {
    font-family: 'Calibri', 'Nikosh', 'SolaimanLipi', 'Nirmala UI', Arial, sans-serif;
    font-size: 11pt;
    color: #111827;
  }
</style>
</head>
<body>
<div class="WordSection1">
  ${checklistBanner}
  <p style="margin:0 0 8pt 0;padding-bottom:4pt;border-bottom:1.5pt solid #1e3a8a;font-size:13.5pt;font-weight:bold;text-align:center;color:#0f172a;">
    ${escapeHtml(title)}
  </p>
  ${bodyHtml}
</div>
</body>
</html>`;
}

export function downloadDraftAsWord(title: string, draftText: string, paperSize: 'A4' | 'Legal' = 'A4'): void {
  const html = '\ufeff' + buildWordDocumentHtml(title, draftText, paperSize);
  const blob = new Blob([html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeBase =
    (title || 'Legal_Draft')
      .replace(/[^a-zA-Z0-9\u0980-\u09FF\s_-]+/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 60) || 'Legal_Draft';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyDraftRichForWord(title: string, draftText: string): Promise<'rich' | 'plain'> {
  const html = buildWordDocumentHtml(title, draftText, 'A4');
  const plain = stripMarkersForPlainText(draftText);
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ]);
      return 'rich';
    }
  } catch {
    // Fallback below
  }
  await navigator.clipboard.writeText(plain);
  return 'plain';
}

export function stripMarkersForPlainText(text: string): string {
  return String(text || '').replace(
    /\[\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]\]|\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]/gi,
    (_m, g1, g2) => `[FILL: ${(g1 || g2 || '').trim()}]`
  );
}
