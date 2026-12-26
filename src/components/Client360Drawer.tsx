import React from 'react';
import { Building2, FileText, FolderKanban, Phone, Scale, X } from 'lucide-react';
import { formatBytes, formatDateDMY, parseBankAccountsJson } from '../lib/dateUtils';
import { useT } from '../i18n/translations';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { Company, CourtCase, DocumentRecord, Language, Project } from '../types/office';

interface Client360DrawerProps {
  lang: Language;
  company: Company | null;
  projects: Project[];
  courtCases: CourtCase[];
  documents: DocumentRecord[];
  onClose: () => void;
  onOpenProject: (projectId: number) => void;
  onOpenCase: (caseId: number) => void;
}

export const Client360Drawer: React.FC<Client360DrawerProps> = ({
  lang,
  company,
  projects,
  courtCases,
  documents,
  onClose,
  onOpenProject,
  onOpenCase,
}) => {
  const t = useT(lang);
  if (!company) return null;

  const linkedProjects = projects.filter(
    (p) => p.company_id === company.id || p.client_name.toLowerCase().includes(company.name.toLowerCase())
  );
  const linkedCases = courtCases.filter(
    (c) => c.company_id === company.id || c.case_name.toLowerCase().includes(company.name.toLowerCase())
  );
  const linkedDocs = documents.filter((d) => d.entity_type === 'company' && d.entity_id === company.id);
  const banks = parseBankAccountsJson(company.bank_accounts_json, company.bank_name, company.bank_account_no, company.bank_branch);

  return (
    <SafeModalBackdrop
      open={Boolean(company)}
      onClose={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-xs"
    >
      <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">{company.name}</h3>
              <p className="text-xs text-slate-500">
                {t.common.client360} · <span className="font-mono-tabular">{company.company_code}</span> ·{' '}
                {company.company_type === 'limited' ? t.compliance.limited : t.compliance.proprietorship}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-700">
                {company.company_type === 'proprietorship' && company.proprietor_name
                  ? `Proprietor: ${company.proprietor_name}`
                  : `Contact: ${company.contact_person || '-'}`}
              </span>
              {company.contact_number && (
                <span className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-slate-900">
                  <Phone className="h-3.5 w-3.5 text-blue-700" /> {company.contact_number}
                </span>
              )}
            </div>
            <div className="text-slate-600">
              eTIN: <span className="font-mono-tabular">{company.etin || '-'}</span> · BIN:{' '}
              <span className="font-mono-tabular">{company.bin || '-'}</span>
              {company.company_type === 'limited' && company.registration_no && (
                <>
                  {' '}
                  · Inc No: <span className="font-mono-tabular">{company.registration_no}</span>
                </>
              )}
            </div>
            <div className="text-slate-600">
              {banks.length > 0
                ? banks.map((b) => `${b.bank_name || 'Bank'} (${b.account_no}${b.branch ? `, ${b.branch}` : ''})`).join(' · ')
                : `Bank: ${company.bank_name || '-'} · A/C: ${company.bank_account_no || '-'}`}
            </div>
            {company.company_type === 'limited' ? (
              <div className="text-slate-600">
                Next AGM: <span className="font-mono-tabular">{formatDateDMY(company.next_agm_due_date) || '-'}</span> · Audit Due:{' '}
                <span className="font-mono-tabular">{formatDateDMY(company.audit_report_due_date) || '-'}</span> · Corp Tax:{' '}
                <span className="font-mono-tabular">{formatDateDMY(company.corp_tax_due_date) || '-'}</span> · Trade Exp:{' '}
                <span className="font-mono-tabular">{formatDateDMY(company.trade_license_expiry) || '-'}</span>
              </div>
            ) : (
              <div className="text-slate-600">
                Trade License: <span className="font-mono-tabular">{company.trade_license_no || '-'}</span> (Exp:{' '}
                <span className="font-mono-tabular">{formatDateDMY(company.trade_license_expiry) || '-'}</span>) · Tax Due:{' '}
                <span className="font-mono-tabular">{formatDateDMY(company.personal_tax_due_date) || '-'}</span>
              </div>
            )}
          </div>

          <div>
            <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
              <FolderKanban className="h-4 w-4 text-emerald-700" />
              Our Company&apos;s Projects ({linkedProjects.length})
            </h4>
            {linkedProjects.length === 0 ? (
              <p className="text-xs text-slate-500">No internal projects linked to this company.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {linkedProjects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onOpenProject(p.id);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between px-3 py-2.5 text-left text-xs hover:bg-slate-50"
                  >
                    <div>
                      <span className="font-mono-tabular font-semibold text-slate-900">{p.project_code}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-medium text-slate-800">{p.title}</span>
                    </div>
                    <span className="text-slate-500">{p.priority} · {p.status}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Scale className="h-4 w-4 text-blue-700" />
              Our Company&apos;s Court Cases ({linkedCases.length})
            </h4>
            {linkedCases.length === 0 ? (
              <p className="text-xs text-slate-500">No court cases linked to this company.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {linkedCases.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onOpenCase(c.id);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between px-3 py-2.5 text-left text-xs hover:bg-slate-50"
                  >
                    <div>
                      <span className="font-mono-tabular font-semibold text-slate-900">{c.case_no}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-medium text-slate-800">{c.case_name}</span>
                    </div>
                    <span className="font-mono-tabular text-slate-500">
                      Next: {c.next_hearing_date ? formatDateDMY(c.next_hearing_date) : 'Pending'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
              <FileText className="h-4 w-4 text-slate-600" />
              Our Company Documents ({linkedDocs.length})
            </h4>
            {linkedDocs.length === 0 ? (
              <p className="text-xs text-slate-500">No documents uploaded for our company yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {linkedDocs.map((d) => (
                  <div key={d.id} className="flex items-center justify-between px-3 py-2 text-xs">
                    <span className="truncate font-medium text-slate-800">{d.formatted_filename}</span>
                    <a
                      href={`/api/documents/${d.id}/download`}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 font-semibold text-blue-700 hover:underline"
                    >
                      {formatBytes(d.optimized_size_bytes)} · Open
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
