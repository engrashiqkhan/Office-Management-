import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Copy,
  Eye,
  FileDown,
  FileSearch,
  FileSignature,
  Loader2,
  Mail,
  MessageCircle,
  Pencil,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateDMY, parseBankAccountsJson } from '../lib/dateUtils';
import { openWhatsAppChat } from '../lib/whatsapp';
import {
  copyDraftRichForWord,
  downloadDraftAsWord,
  DRAFT_BASIC_FIELDS,
  extractMissingFields,
  stripMarkersForPlainText,
  type DraftTemplateKind,
} from '../lib/wordExport';
import { OcrBatchPanel } from './OcrBatchPanel';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { Company, CourtCase, DocumentRecord, Project } from '../types/office';

export interface AiDraftSeed {
  tab?: 'brief' | 'draft' | 'ocr';
  kind?: DraftTemplateKind;
  contextText?: string;
  recipientEmail?: string;
  recipientPhone?: string;
}

interface AiAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  seed?: AiDraftSeed | null;
  documents?: DocumentRecord[];
  companies?: Company[];
  courtCases?: CourtCase[];
  projects?: Project[];
  onSaved?: () => Promise<void> | void;
  onOpenCase?: (id: number) => void;
  onOpenProject?: (id: number) => void;
  onOpenCompany?: (id: number) => void;
  onOpenEmailCompose?: (payload: { to?: string; subject: string; body: string }) => void;
}

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  open,
  onClose,
  seed = null,
  documents = [],
  companies = [],
  courtCases = [],
  projects = [],
  onSaved,
  onOpenCase,
  onOpenProject,
  onOpenCompany,
  onOpenEmailCompose,
}) => {
  const [tab, setTab] = useState<'brief' | 'draft' | 'ocr'>(seed?.tab || 'brief');
  const [error, setError] = useState('');

  // Morning Brief state
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefResult, setBriefResult] = useState<{
    morningBrief: string;
    topPriorities: string[];
    caseAndComplianceActions: string[];
  } | null>(null);

  // Drafting state
  const [draftKind, setDraftKind] = useState<DraftTemplateKind>(seed?.kind || 'client_update_email');
  const [draftLang, setDraftLang] = useState<'en' | 'bn' | 'bilingual'>('en');
  const [draftPaperSize, setDraftPaperSize] = useState<'A4' | 'Legal'>('A4');
  const [draftFieldValues, setDraftFieldValues] = useState<Record<string, string>>({});
  const [showOptionalDraftFields, setShowOptionalDraftFields] = useState(false);
  const [draftContext, setDraftContext] = useState(seed?.contextText || '');
  const [draftInstructions, setDraftInstructions] = useState('');
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftOutput, setDraftOutput] = useState<{ title: string; draftText: string } | null>(null);
  const [draftViewMode, setDraftViewMode] = useState<'preview' | 'edit'>('preview');
  const [copyToast, setCopyToast] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      if (seed?.tab) setTab(seed.tab);
      if (seed?.kind) setDraftKind(seed.kind);
      if (seed?.contextText !== undefined) setDraftContext(seed.contextText);
    }
  }, [open, seed]);

  if (!open) return null;

  const handleGenerateBrief = async () => {
    setBriefLoading(true);
    setError('');
    try {
      const res = await apiRequest<{
        morningBrief: string;
        topPriorities: string[];
        caseAndComplianceActions: string[];
      }>('/api/ai/daily-brief', { method: 'POST', body: {} });
      setBriefResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate morning brief.');
    } finally {
      setBriefLoading(false);
    }
  };

  const currentDraftFields = DRAFT_BASIC_FIELDS[draftKind] || [];

  const handleGenerateDraft = async () => {
    setDraftLoading(true);
    setError('');
    setCopyToast('');
    try {
      const structuredFields = currentDraftFields.map((f) => {
        const raw = (draftFieldValues[f.key] || '').trim();
        const formatted = f.type === 'date' && raw ? formatDateDMY(raw) : raw;
        return {
          label: draftLang === 'bn' ? f.labelBn : f.label,
          value: formatted,
          optional: !f.core,
        };
      });
      const res = await apiRequest<{ title: string; draftText: string }>('/api/ai/draft', {
        method: 'POST',
        body: {
          kind: draftKind,
          language: draftLang,
          context_text: draftContext,
          instructions: draftInstructions,
          fields: structuredFields,
        },
      });
      setDraftOutput(res);
      setDraftViewMode('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate draft.');
    } finally {
      setDraftLoading(false);
    }
  };

  // Safe React JSX renderer for Smart Word Preview (red boxes for [[MISSING: ...]] markers, zero raw HTML injection)
  const renderSmartDraftPreview = (text: string) => {
    const markerRe = /(\[\[(?:MISSING|REQUIRED|FILL):\s*[^\]]+?\]\]|\[(?:MISSING|REQUIRED|FILL):\s*[^\]]+?\])/gi;
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    return lines.map((line, lineIdx) => {
      const trimmed = line.trim();
      if (!trimmed) return <div key={lineIdx} className="h-2.5" />;

      const isMarkdownHeading = /^#{1,3}\s+/.test(trimmed);
      const displayLine = isMarkdownHeading ? trimmed.replace(/^#{1,3}\s+/, '') : line;
      const isSubject = /^(subject|বিষয়|memo|ref|স্মারক)\s*:/i.test(trimmed);
      const isUpperHeading =
        /^[A-Z0-9\s/.,():\-&]{6,90}$/.test(trimmed) &&
        trimmed === trimmed.toUpperCase() &&
        !trimmed.includes('[[');

      const parts = displayLine.split(markerRe).map((part, pIdx) => {
        const m = part.match(/^\[\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]\]$|^\[(?:MISSING|REQUIRED|FILL):\s*([^\]]+?)\]$/i);
        if (m) {
          const label = (m[1] || m[2] || 'INSERT INFO').trim();
          return (
            <span
              key={pIdx}
              className="mx-0.5 inline-block rounded border-2 border-red-600 bg-red-50 px-1.5 py-0.5 text-[11px] font-bold text-red-700"
            >
              [ {label} ]
            </span>
          );
        }
        return <React.Fragment key={pIdx}>{part}</React.Fragment>;
      });

      if (isMarkdownHeading || isUpperHeading) {
        return (
          <div
            key={lineIdx}
            className="my-2 text-center text-[13px] font-bold text-slate-900 underline underline-offset-2"
          >
            {parts}
          </div>
        );
      }
      if (isSubject) {
        return (
          <p key={lineIdx} className="my-1.5 text-[12px] font-bold text-slate-900">
            {parts}
          </p>
        );
      }
      return (
        <p key={lineIdx} className="my-1 text-justify text-[12px] leading-relaxed text-slate-800">
          {parts}
        </p>
      );
    });
  };

  return (
    <SafeModalBackdrop
      open={open}
      onClose={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs"
    >
      <div className="h-full w-full max-w-2xl bg-white shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-300" />
            <div>
              <h3 className="text-sm font-bold">Legal & Compliance AI Studio</h3>
              <p className="text-[11px] text-slate-300">Morning Briefs, Draft Petitions/Notices & Scanned Document OCR</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex border-b border-slate-200 bg-slate-50 px-4 pt-2 gap-2">
          <button
            type="button"
            onClick={() => setTab('brief')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
              tab === 'brief'
                ? 'border-blue-700 text-blue-800 bg-white rounded-t'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sun className="h-3.5 w-3.5" /> Morning Brief
          </button>
          <button
            type="button"
            onClick={() => setTab('draft')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
              tab === 'draft'
                ? 'border-blue-700 text-blue-800 bg-white rounded-t'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSignature className="h-3.5 w-3.5" /> Legal & Compliance Drafts
          </button>
          <button
            type="button"
            onClick={() => setTab('ocr')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
              tab === 'ocr'
                ? 'border-blue-700 text-blue-800 bg-white rounded-t'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSearch className="h-3.5 w-3.5" /> Document OCR Scan
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {tab === 'brief' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-slate-900">Executive Daily Action Brief</div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Analyzes live upcoming hearings, RJSC/NBR statutory deadlines, and active projects to suggest today’s priority actions.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={briefLoading}
                  onClick={handleGenerateBrief}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 shrink-0"
                >
                  {briefLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {briefLoading ? 'Analyzing...' : 'Generate Brief'}
                </button>
              </div>

              {briefResult && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4">
                    <div className="text-xs font-bold uppercase tracking-wide text-blue-900 mb-1">Summary</div>
                    <p className="text-sm text-slate-800 leading-relaxed">{briefResult.morningBrief}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="text-xs font-bold text-slate-900 mb-2">Top Priorities Today</div>
                    <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                      {briefResult.topPriorities.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </div>
                  {briefResult.caseAndComplianceActions.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                      <div className="text-xs font-bold text-amber-900 mb-2">Recommended Next Steps</div>
                      <ul className="space-y-1.5 text-xs text-amber-950 list-disc pl-4">
                        {briefResult.caseAndComplianceActions.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'draft' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Draft Template</label>
                  <select
                    value={draftKind}
                    onChange={(e) => {
                      setDraftKind(e.target.value as DraftTemplateKind);
                      setDraftFieldValues({});
                    }}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="board_meeting_notice">Board Meeting Notice (Companies Act 1994)</option>
                    <option value="board_resolution_minutes">Board Minutes &amp; Certified Resolution</option>
                    <option value="bank_application">Application to Bank (Our Company)</option>
                    <option value="rjsc_cover_letter">RJSC / NBR Forwarding Letter</option>
                    <option value="ni_138_notice">NI Act Sec. 138 Legal Notice</option>
                    <option value="agm_condonation_petition">AGM Condonation Petition</option>
                    <option value="time_petition">Time Petition (সময়ের আবেদন)</option>
                    <option value="client_update_email">Client Status Briefing</option>
                    <option value="custom_legal">Custom Legal / Official Letter</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Language</label>
                  <select
                    value={draftLang}
                    onChange={(e) => setDraftLang(e.target.value as any)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="en">Formal Legal English</option>
                    <option value="bn">বাংলা (Bengali Formal)</option>
                    <option value="bilingual">English + বাংলা Summary</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Word Page Size</label>
                  <select
                    value={draftPaperSize}
                    onChange={(e) => setDraftPaperSize(e.target.value as 'A4' | 'Legal')}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="A4">A4 (Office / Corporate)</option>
                    <option value="Legal">Legal (Court Petition)</option>
                  </select>
                </div>
              </div>

              {/* Dynamic Basic Info Form — Lightweight: minimal key fields visible, rest collapsible */}
              {(() => {
                const coreFields = currentDraftFields.filter((f) => f.core);
                const optionalFields = currentDraftFields.filter((f) => !f.core);
                const filledOptionalCount = optionalFields.filter((f) => (draftFieldValues[f.key] || '').trim().length > 0).length;
                return (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-900">
                        Quick Info ({coreFields.length} key · all optional)
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {companies.length > 0 && (
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              const cid = Number(e.target.value);
                              if (!cid) return;
                              const co = companies.find((c) => c.id === cid);
                              if (!co) return;
                              const banks = parseBankAccountsJson(
                                co.bank_accounts_json,
                                co.bank_name,
                                co.bank_account_no,
                                co.bank_branch
                              );
                              const primary = banks.find((b) => b.is_primary) || banks[0];
                              const etinBin = [co.etin ? `eTIN: ${co.etin}` : '', co.bin ? `BIN: ${co.bin}` : '']
                                .filter(Boolean)
                                .join(', ');
                              const addrPhone = [co.address || '', co.contact_number || '', co.email || '']
                                .filter(Boolean)
                                .join(' · ');
                              setDraftFieldValues((prev) => ({
                                ...prev,
                                company_name: co.name || prev.company_name || '',
                                reg_no: co.registration_no || co.trade_license_no || prev.reg_no || '',
                                reg_or_tin: [co.registration_no, co.etin, co.bin].filter(Boolean).join(' / ') || prev.reg_or_tin || '',
                                etin_bin: etinBin || prev.etin_bin || '',
                                registered_office: addrPhone || prev.registered_office || '',
                                bank_name: primary?.bank_name || prev.bank_name || '',
                                bank_branch: primary?.branch || prev.bank_branch || '',
                                account_no: primary?.account_no
                                  ? `${primary.account_no}${primary.account_type ? ` (${primary.account_type})` : ''}`
                                  : prev.account_no || '',
                                bank_or_authority: primary?.bank_name
                                  ? `${primary.bank_name}${primary.branch ? `, ${primary.branch}` : ''}`
                                  : prev.bank_or_authority || '',
                                signatory_name: co.proprietor_name || co.contact_person || prev.signatory_name || '',
                                sender_name: co.name || prev.sender_name || '',
                              }));
                              e.target.value = '';
                            }}
                            className="rounded border border-blue-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-blue-800"
                          >
                            <option value="">⚡ Auto-fill from Our Company...</option>
                            {companies.map((c) => (
                              <option key={c.id} value={String(c.id)}>
                                {c.name} ({c.company_type === 'limited' ? 'Ltd' : 'Prop'})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Fill just what you have — nothing is mandatory. Optional skipped fields stay clean; only essential blank spots show a{' '}
                      <strong className="text-red-700">red box</strong> in Word.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {coreFields.map((field) => {
                        const val = draftFieldValues[field.key] || '';
                        return (
                          <div key={field.key}>
                            <label className="mb-0.5 flex items-center justify-between text-[11px] font-medium text-slate-700">
                              <span>{draftLang === 'bn' ? field.labelBn : field.label}</span>
                            </label>
                            <input
                              type={field.type === 'date' ? 'date' : 'text'}
                              value={val}
                              onChange={(e) =>
                                setDraftFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              placeholder={field.placeholder}
                              className={`w-full rounded border bg-white px-2.5 py-1.5 text-xs ${
                                val.trim() ? 'border-emerald-400' : 'border-slate-300'
                              }`}
                            />
                          </div>
                        );
                      })}
                    </div>

                    {optionalFields.length > 0 && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setShowOptionalDraftFields((v) => !v)}
                          className="text-[11px] font-semibold text-blue-800 hover:underline"
                        >
                          {showOptionalDraftFields
                            ? `▾ Hide optional details (${optionalFields.length})`
                            : `▸ + More optional details (${optionalFields.length}${filledOptionalCount > 0 ? `, ${filledOptionalCount} filled` : ''})`}
                        </button>
                        {showOptionalDraftFields && (
                          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-blue-200/70 pt-2">
                            {optionalFields.map((field) => {
                              const val = draftFieldValues[field.key] || '';
                              return (
                                <div key={field.key}>
                                  <label className="mb-0.5 flex items-center justify-between text-[11px] font-medium text-slate-600">
                                    <span>{draftLang === 'bn' ? field.labelBn : field.label}</span>
                                    <span className="text-[9px] text-slate-400">optional</span>
                                  </label>
                                  <input
                                    type={field.type === 'date' ? 'date' : 'text'}
                                    value={val}
                                    onChange={(e) =>
                                      setDraftFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                                    }
                                    placeholder={field.placeholder}
                                    className={`w-full rounded border bg-white px-2.5 py-1.5 text-xs ${
                                      val.trim() ? 'border-emerald-400' : 'border-slate-300'
                                    }`}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Additional Case / Company Facts (Optional)
                </label>
                <textarea
                  rows={2}
                  value={draftContext}
                  onChange={(e) => setDraftContext(e.target.value)}
                  placeholder="Paste any extra details, facts, sequence of events, or numbers..."
                  className="w-full rounded border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Specific Instructions (Optional)</label>
                <input
                  type="text"
                  value={draftInstructions}
                  onChange={(e) => setDraftInstructions(e.target.value)}
                  placeholder="e.g., Mention urgent compliance deadline and request confirmation within 7 days"
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={draftLoading}
                  onClick={handleGenerateDraft}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {draftLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {draftLoading ? 'Preparing Smart Letter...' : 'Generate Smart Letter (Word Ready)'}
                </button>
              </div>

              {draftOutput && (() => {
                const missingItems = extractMissingFields(draftOutput.draftText);
                return (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">{draftOutput.title}</div>
                        <div className="mt-0.5 text-[11px] text-slate-600">
                          {missingItems.length > 0 ? (
                            <span className="font-semibold text-red-700">
                              {missingItems.length} field(s) missing — highlighted in RED BOX below &amp; in Word
                            </span>
                          ) : (
                            <span className="font-semibold text-emerald-700">
                              All fields filled — ready for Word export &amp; printing
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => downloadDraftAsWord(draftOutput.title, draftOutput.draftText, draftPaperSize)}
                          className="inline-flex items-center gap-1 rounded bg-blue-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800"
                        >
                          <FileDown className="h-3.5 w-3.5" /> Download Word (.doc)
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const mode = await copyDraftRichForWord(draftOutput.title, draftOutput.draftText);
                            setCopyToast(
                              mode === 'rich'
                                ? 'Copied formatted letter with red boxes — paste directly into Word!'
                                : 'Copied text!'
                            );
                            setTimeout(() => setCopyToast(''), 3000);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Copy className="h-3 w-3" /> Copy for Word
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openWhatsAppChat({
                              phone: seed?.recipientPhone,
                              text: stripMarkersForPlainText(draftOutput.draftText),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-3 w-3" /> WhatsApp
                        </button>
                        {onOpenEmailCompose && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEmailCompose({
                                to: seed?.recipientEmail || '',
                                subject: draftOutput.title,
                                body: stripMarkersForPlainText(draftOutput.draftText),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            <Mail className="h-3 w-3" /> Gmail
                          </button>
                        )}
                      </div>
                    </div>

                    {copyToast && (
                      <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
                        {copyToast}
                      </div>
                    )}

                    {/* Missing Fields Summary Box */}
                    {missingItems.length > 0 && (
                      <div className="rounded-md border-2 border-red-500 bg-red-50 p-2.5 text-[11px] text-red-900">
                        <div className="font-bold">Missing Info Checklist (fill in Word or click Edit Text):</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {missingItems.map((m, i) => (
                            <span
                              key={i}
                              className="rounded border border-red-400 bg-white px-2 py-0.5 font-semibold text-red-700"
                            >
                              {i + 1}. {m}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Preview vs Edit Toggle */}
                    <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
                      <button
                        type="button"
                        onClick={() => setDraftViewMode('preview')}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold ${
                          draftViewMode === 'preview'
                            ? 'bg-slate-900 text-white'
                            : 'bg-white border border-slate-300 text-slate-700'
                        }`}
                      >
                        <Eye className="h-3 w-3" /> Smart Word Preview ({draftPaperSize})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraftViewMode('edit')}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold ${
                          draftViewMode === 'edit'
                            ? 'bg-slate-900 text-white'
                            : 'bg-white border border-slate-300 text-slate-700'
                        }`}
                      >
                        <Pencil className="h-3 w-3" /> Edit Text
                      </button>
                    </div>

                    {draftViewMode === 'preview' ? (
                      <div className="max-h-[460px] overflow-y-auto rounded border border-slate-300 bg-white p-6 shadow-inner">
                        <div className="mb-3 border-b-2 border-blue-900 pb-2 text-center text-sm font-bold text-slate-900">
                          {draftOutput.title}
                        </div>
                        {renderSmartDraftPreview(draftOutput.draftText)}
                      </div>
                    ) : (
                      <textarea
                        rows={13}
                        value={draftOutput.draftText}
                        onChange={(e) => setDraftOutput({ ...draftOutput, draftText: e.target.value })}
                        className="w-full rounded border border-slate-300 bg-white p-3 text-xs font-mono leading-relaxed"
                      />
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {tab === 'ocr' && (
            <OcrBatchPanel
              documents={documents}
              companies={companies}
              courtCases={courtCases}
              projects={projects}
              onSaved={onSaved}
              onOpenCase={onOpenCase}
              onOpenProject={onOpenProject}
              onOpenCompany={onOpenCompany}
              onCloseDrawer={onClose}
            />
          )}
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
