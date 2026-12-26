import React, { useEffect, useState } from 'react';
import { Building2, FileText, FolderKanban, Scale, Search, X, Zap } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateDMY } from '../lib/dateUtils';
import { useT } from '../i18n/translations';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { Company, CourtCase, DocumentRecord, InstantTask, Language, Project } from '../types/office';

interface GlobalSearchModalProps {
  lang: Language;
  open: boolean;
  onClose: () => void;
  onSelectCase: (caseId: number) => void;
  onSelectProject: (projectId: number) => void;
  onSelectCompany: (companyId: number) => void;
  onOpenDocuments: () => void;
  onOpenInstant: () => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  lang,
  open,
  onClose,
  onSelectCase,
  onSelectProject,
  onSelectCompany,
  onOpenDocuments,
  onOpenInstant,
}) => {
  const t = useT(lang);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{
    cases: CourtCase[];
    projects: Project[];
    companies: Company[];
    documents: DocumentRecord[];
    instantTasks: InstantTask[];
  }>({ cases: [], projects: [], companies: [], documents: [], instantTasks: [] });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (!query.trim()) {
      setResults({ cases: [], projects: [], companies: [], documents: [], instantTasks: [] });
      return;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await apiRequest<typeof results>(`/api/search?q=${encodeURIComponent(query.trim())}`);
        setResults(data);
      } catch {
        // ignore transient search errors
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  const totalCount =
    results.cases.length +
    results.projects.length +
    results.companies.length +
    results.documents.length +
    results.instantTasks.length;

  return (
    <SafeModalBackdrop
      open={open}
      onClose={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 px-4 pt-16 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-3">
          {!query.trim() && (
            <p className="px-2 py-6 text-center text-xs text-slate-500">
              {lang === 'bn'
                ? 'মামলা নং, রেফারেন্স, বাদী/বিবাদী, প্রকল্প কোড, কোম্পানি, ফোন নম্বর বা নথির নাম লিখে খুঁজুন।'
                : 'Type a Case No, Ref, Badi/Bibadi, Project Code, Company, phone number, or Document name.'}
            </p>
          )}
          {loading && <p className="px-2 py-4 text-center text-xs text-slate-500">Searching...</p>}
          {query.trim() && !loading && totalCount === 0 && (
            <p className="px-2 py-6 text-center text-xs text-slate-500">{t.common.noData}</p>
          )}

          {results.cases.length > 0 && (
            <div className="mb-3">
              <div className="px-2 py-1 text-xs font-semibold text-slate-500">{t.nav.courtCases}</div>
              {results.cases.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectCase(c.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Scale className="h-4 w-4 shrink-0 text-blue-700" />
                    <div className="truncate">
                      <span className="font-mono-tabular text-xs font-semibold text-slate-900">{c.case_no}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="text-sm text-slate-800">{c.case_name}</span>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">
                    {c.ref_no} · {c.court_no}
                  </span>
                </button>
              ))}
            </div>
          )}

          {results.projects.length > 0 && (
            <div className="mb-3">
              <div className="px-2 py-1 text-xs font-semibold text-slate-500">{t.nav.projects}</div>
              {results.projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(p.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderKanban className="h-4 w-4 shrink-0 text-emerald-700" />
                    <div className="truncate">
                      <span className="font-mono-tabular text-xs font-semibold text-slate-900">{p.project_code}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="text-sm text-slate-800">{p.title}</span>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">{p.client_name}</span>
                </button>
              ))}
            </div>
          )}

          {results.companies.length > 0 && (
            <div className="mb-3">
              <div className="px-2 py-1 text-xs font-semibold text-slate-500">{t.nav.compliance}</div>
              {results.companies.map((co) => (
                <button
                  key={co.id}
                  type="button"
                  onClick={() => {
                    onSelectCompany(co.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Building2 className="h-4 w-4 shrink-0 text-amber-700" />
                    <div className="truncate">
                      <span className="font-mono-tabular text-xs font-semibold text-slate-900">{co.company_code}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="text-sm text-slate-800">{co.name}</span>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">{co.company_type}</span>
                </button>
              ))}
            </div>
          )}

          {results.documents.length > 0 && (
            <div className="mb-3">
              <div className="px-2 py-1 text-xs font-semibold text-slate-500">{t.nav.documents}</div>
              {results.documents.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    onOpenDocuments();
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="h-4 w-4 shrink-0 text-slate-600" />
                    <span className="truncate text-sm text-slate-800">{d.formatted_filename}</span>
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">{d.paper_target}</span>
                </button>
              ))}
            </div>
          )}

          {results.instantTasks.length > 0 && (
            <div>
              <div className="px-2 py-1 text-xs font-semibold text-slate-500">{t.nav.instantWork}</div>
              {results.instantTasks.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => {
                    onOpenInstant();
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Zap className="h-4 w-4 shrink-0 text-blue-600" />
                    <span className="truncate text-sm text-slate-800">{it.title}</span>
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">{formatDateDMY(it.work_date)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
