import { formatDateDMY } from './dateUtils';
import type { Company, CourtCase, Project } from '../types/office';

/**
 * Normalize Bangladesh & international numbers into pure digits for wa.me links.
 * Examples:
 *  "01711-001122" -> "8801711001122"
 *  "+880 1711 001122" -> "8801711001122"
 *  "1711001122" -> "8801711001122"
 */
export function normalizeBdWhatsAppPhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('880') && digits.length >= 13) return digits;
  if (digits.startsWith('01') && digits.length === 11) return `88${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `880${digits}`;
  return digits;
}

export function buildWhatsAppUrl(opts: { phone?: string | null; text: string }): string {
  const normalized = normalizeBdWhatsAppPhone(opts.phone);
  const encodedText = encodeURIComponent(opts.text || '');
  if (normalized) {
    return `https://wa.me/${normalized}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

/**
 * Opens pre-filled WhatsApp Desktop / WhatsApp Web message using an anchor element
 * without calling window.open or blocking app UX.
 */
export function openWhatsAppChat(opts: { phone?: string | null; text: string }): void {
  const url = buildWhatsAppUrl(opts);
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function buildCourtCaseWhatsAppMessage(c: CourtCase): string {
  const caseLabel = c.case_no || c.thana_case_no || c.ref_no;
  const nextDate = c.next_hearing_date ? formatDateDMY(c.next_hearing_date) : 'Pending confirmation';
  return [
    `*Case Update — ${caseLabel}*`,
    c.case_name ? `Title: ${c.case_name}` : '',
    `Court / Thana: ${c.court_no || c.thana_name || '-'}`,
    `Our Client (${c.represented_side.toUpperCase()}): ${c.represented_party_names || '-'}`,
    `Next Hearing Date: *${nextDate}*`,
    c.assigned_person ? `${c.counsel_type || 'Advocate'}: ${c.assigned_person}` : '',
    c.notes ? `Note: ${c.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildComplianceWhatsAppMessage(co: Company): string {
  const lines = [
    `*Compliance & Renewal Reminder — ${co.name}*`,
    co.registration_no ? `Reg / Inc No: ${co.registration_no}` : '',
    co.etin ? `eTIN: ${co.etin}` : '',
    co.trade_license_expiry ? `Trade License (30 June): ${formatDateDMY(co.trade_license_expiry)}` : '',
    co.company_type === 'limited'
      ? [
          co.next_agm_due_date ? `Next AGM Target: ${formatDateDMY(co.next_agm_due_date)}` : '',
          co.agm_outer_ceiling_date ? `Statutory 15m AGM Cap: ${formatDateDMY(co.agm_outer_ceiling_date)}` : '',
          co.schedule_x_due_date ? `RJSC Schedule X (AGM+21d): ${formatDateDMY(co.schedule_x_due_date)}` : '',
          co.rjsc_audit_filing_due_date ? `RJSC Audited Accounts (AGM+30d): ${formatDateDMY(co.rjsc_audit_filing_due_date)}` : '',
          co.corp_tax_due_date ? `Corporate Tax Return: ${formatDateDMY(co.corp_tax_due_date)}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : co.personal_tax_due_date
        ? `Proprietor Tax Return Due: ${formatDateDMY(co.personal_tax_due_date)}`
        : '',
    'Please share updated documents / challan at your earliest convenience.',
  ];
  return lines.filter(Boolean).join('\n');
}

export function buildProjectWhatsAppMessage(p: Project, activeTaskTitle?: string): string {
  return [
    `*Project Update — [${p.short_code || p.project_code}] ${p.title}*`,
    `Client: ${p.client_name}`,
    p.due_date ? `Target Date: ${formatDateDMY(p.due_date)}` : '',
    activeTaskTitle ? `Current Step: ${activeTaskTitle}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
