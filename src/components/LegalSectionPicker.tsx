import React, { useMemo, useState } from 'react';
import { BookOpen, Loader2, Plus, Search, Sparkles, X } from 'lucide-react';
import {
  resolveSectionMeanings,
  searchStatutorySections,
} from '../data/bdLawsSections';
import { apiRequest } from '../lib/api';
import { useT } from '../i18n/translations';
import type { Language, LegalSectionEntry, LegalSuggestion } from '../types/office';

interface LegalSectionPickerProps {
  lang: Language;
  selected: LegalSectionEntry[];
  legalSuggestions?: LegalSuggestion[];
  required?: boolean;
  compact?: boolean;
  onChange: (next: LegalSectionEntry[]) => void;
}

export const LegalSectionPicker: React.FC<LegalSectionPickerProps> = ({
  lang,
  selected,
  legalSuggestions = [],
  required = false,
  compact = false,
  onChange,
}) => {
  const t = useT(lang);
  const [query, setQuery] = useState('');
  const [meaningMode, setMeaningMode] = useState<'both' | 'en' | 'bn'>('both');
  const [customOpen, setCustomOpen] = useState(false);
  const [customAct, setCustomAct] = useState('The Penal Code, 1860');
  const [customSec, setCustomSec] = useState('');
  const [customEn, setCustomEn] = useState('');
  const [customBn, setCustomBn] = useState('');
  const [aiExplaining, setAiExplaining] = useState(false);
  const [aiExplainResult, setAiExplainResult] = useState<{
    act: string;
    section: string;
    titleEn: string;
    titleBn: string;
    bailableCognizable: string;
    courtJurisdiction: string;
    summaryEn: string;
    summaryBn: string;
  } | null>(null);
  const [aiError, setAiError] = useState('');

  const customDbSections = useMemo(
    () =>
      legalSuggestions
        .filter((s) => s.kind === 'law_section')
        .map((s) => ({
          act_name: s.act_name,
          code: s.code,
          title_en: s.title_en,
          title_bn: s.title_bn,
        })),
    [legalSuggestions]
  );

  const searchResults = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return searchStatutorySections(q, customDbSections).filter(
      (cand) =>
        !selected.some(
          (sel) =>
            sel.section.toLowerCase() === cand.section.toLowerCase() &&
            sel.act.toLowerCase() === cand.act.toLowerCase()
        )
    );
  }, [query, customDbSections, selected]);

  const quickCommon = useMemo(
    () =>
      searchStatutorySections('', customDbSections)
        .filter((s) => ['420', '406', '323', '379', '506', '138', '138A', '141', 'Art. 102'].includes(s.section))
        .filter(
          (cand) =>
            !selected.some(
              (sel) =>
                sel.section.toLowerCase() === cand.section.toLowerCase() &&
                sel.act.toLowerCase() === cand.act.toLowerCase()
            )
        ),
    [customDbSections, selected]
  );

  const addSection = (item: LegalSectionEntry) => {
    const resolved = resolveSectionMeanings(item, customDbSections);
    const exists = selected.some(
      (s) =>
        s.section.toLowerCase() === resolved.section.toLowerCase() &&
        s.act.toLowerCase() === resolved.act.toLowerCase()
    );
    if (exists) return;
    onChange([
      ...selected,
      {
        act: resolved.act,
        section: resolved.section,
        titleEn: resolved.titleEn,
        titleBn: resolved.titleBn,
      },
    ]);
    setQuery('');
  };

  const removeSection = (idx: number) => {
    onChange(selected.filter((_, i) => i !== idx));
  };

  const handleAddCustom = () => {
    const cleanSec = customSec.trim();
    if (!cleanSec) return;
    addSection({
      act: customAct.trim() || 'Custom Law / Act',
      section: cleanSec,
      titleEn: customEn.trim(),
      titleBn: customBn.trim(),
    });
    setCustomSec('');
    setCustomEn('');
    setCustomBn('');
    setCustomOpen(false);
  };

  const handleAskAiExplain = async (actOverride?: string, secOverride?: string) => {
    const targetSec = (secOverride ?? (customSec || query)).trim();
    const targetAct = (actOverride ?? customAct).trim() || 'The Penal Code, 1860';
    if (!targetSec) return;
    setAiExplaining(true);
    setAiError('');
    setAiExplainResult(null);
    try {
      const res = await apiRequest<{ explanation: any }>('/api/ai/explain-law', {
        method: 'POST',
        body: { act_name: targetAct, section_code: targetSec },
      });
      const exp = res.explanation;
      setAiExplainResult(exp);
      setCustomOpen(true);
      setCustomAct(exp.act || targetAct);
      setCustomSec(exp.section || targetSec);
      setCustomEn(exp.titleEn || '');
      setCustomBn(exp.titleBn || '');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI explanation failed.');
    } finally {
      setAiExplaining(false);
    }
  };

  return (
    <div className={`rounded-lg border border-slate-200 bg-slate-50/70 ${compact ? 'p-3' : 'p-3.5'} space-y-2.5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <BookOpen className="h-3.5 w-3.5 text-blue-700" />
            <span>
              {t.courtCase.lawsAndSections} {required ? '*' : `(${t.common.optional})`}
            </span>
          </label>
          <p className="text-[11px] text-slate-500">{t.courtCase.sectionsRequiredHint}</p>
        </div>

        <div className="flex items-center gap-1 text-[11px]">
          {(['both', 'bn', 'en'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMeaningMode(m)}
              className={`rounded border px-2 py-0.5 font-medium ${
                meaningMode === m
                  ? 'border-blue-700 bg-blue-50 text-blue-800'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {m === 'both'
                ? t.courtCase.meaningLangBoth
                : m === 'bn'
                  ? t.courtCase.meaningLangBn
                  : t.courtCase.meaningLangEn}
            </button>
          ))}
        </div>
      </div>

      {/* Search Penal Code 1860 & BD Laws */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Penal Code 1860 (e.g. 420, 406, 302, cheating, প্রতারণা) or NI Act 138..."
            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
        <button
          type="button"
          disabled={aiExplaining || !(query.trim() || customSec.trim())}
          onClick={() => {
            const raw = (query.trim() || customSec.trim()).toLowerCase();
            const inferredAct =
              customSec.trim()
                ? customAct
                : raw.includes('138') || raw.includes('140') || raw.includes('141') || raw.includes('ni')
                  ? 'Negotiable Instruments Act, 1881'
                  : raw.includes('artha')
                    ? 'Artha Rin Adalat Ain, 2003'
                    : raw.includes('65b') || raw.includes('evidence')
                      ? 'Evidence Act, 1872'
                      : raw.includes('vat') || raw.includes('mushak')
                        ? 'VAT & SD Act, 2012'
                        : raw.includes('tax') || raw.includes('psr')
                          ? 'Income Tax Act, 2023'
                          : 'The Penal Code, 1860';
            handleAskAiExplain(inferredAct, query.trim() || customSec.trim());
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
        >
          {aiExplaining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          AI Explain (EN+বাংলা)
        </button>
        <button
          type="button"
          onClick={() => setCustomOpen(!customOpen)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <Plus className="h-3.5 w-3.5 text-blue-700" />
          {t.courtCase.customInputLabel}
        </button>
      </div>

      {aiError && <p className="text-[11px] text-red-600">{aiError}</p>}

      {aiExplainResult && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/80 p-3 text-xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-indigo-950">
              {aiExplainResult.act} — Sec. {aiExplainResult.section}
            </span>
            <div className="flex items-center gap-2">
              {aiExplainResult.bailableCognizable && (
                <span className="rounded border border-indigo-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-900">
                  {aiExplainResult.bailableCognizable}
                </span>
              )}
              <button
                type="button"
                onClick={() => setAiExplainResult(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {aiExplainResult.summaryEn && <p className="text-slate-800">{aiExplainResult.summaryEn}</p>}
          {aiExplainResult.summaryBn && <p className="text-emerald-950">{aiExplainResult.summaryBn}</p>}
          {aiExplainResult.courtJurisdiction && (
            <p className="text-[10px] text-slate-600">Court Jurisdiction: {aiExplainResult.courtJurisdiction}</p>
          )}
        </div>
      )}

      {/* Live Search Dropdown */}
      {searchResults.length > 0 && (
        <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-blue-200 bg-white shadow-sm">
          {searchResults.map((item, idx) => (
            <button
              key={`${item.act}-${item.section}-${idx}`}
              type="button"
              onClick={() => addSection(item)}
              className="w-full px-3 py-2 text-left hover:bg-blue-50 transition-colors space-y-0.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-blue-900">
                  Sec. {item.section} — {item.act}
                </span>
                <span className="text-[11px] font-medium text-blue-700">+ {t.common.add}</span>
              </div>
              {(meaningMode === 'both' || meaningMode === 'en') && item.titleEn && (
                <div className="text-[11px] text-slate-700">{item.titleEn}</div>
              )}
              {(meaningMode === 'both' || meaningMode === 'bn') && item.titleBn && (
                <div className="text-[11px] text-emerald-900">{item.titleBn}</div>
              )}
              {item.amendmentNote && (
                <div className="text-[10px] text-amber-800">Note: {item.amendmentNote}</div>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Custom Section Entry Box */}
      {customOpen && (
        <div className="rounded-lg border border-slate-300 bg-white p-3 space-y-2 text-xs">
          <div className="font-semibold text-slate-800">
            Add Custom Law / Section (System automatically remembers &amp; learns for future)
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Law / Act Name</label>
              <input
                type="text"
                value={customAct}
                onChange={(e) => setCustomAct(e.target.value)}
                list="bd-act-names-list"
                placeholder="e.g., The Penal Code, 1860"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <datalist id="bd-act-names-list">
                <option value="The Penal Code, 1860" />
                <option value="Negotiable Instruments Act, 1881" />
                <option value="Code of Criminal Procedure, 1898" />
                <option value="Code of Civil Procedure, 1908" />
                <option value="Evidence Act, 1872" />
                <option value="Limitation Act, 1908" />
                <option value="Artha Rin Adalat Ain, 2003" />
                <option value="Specific Relief Act, 1877" />
                <option value="Companies Act, 1994" />
                <option value="Income Tax Act, 2023" />
                <option value="VAT & SD Act, 2012" />
                <option value="Nari O Shishu Nirjatan Daman Ain, 2000" />
                <option value="Anti-Corruption Commission Act, 2004" />
                <option value="Bangladesh Labour Act, 2006" />
                <option value="Arbitration Act, 2001" />
                <option value="Transfer of Property Act, 1882" />
                <option value="Registration Act, 1908" />
                <option value="Contract Act, 1872" />
                <option value="Family Courts Act, 2023" />
                <option value="Constitution of Bangladesh" />
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Section / ধারা *</label>
              <input
                type="text"
                value={customSec}
                onChange={(e) => setCustomSec(e.target.value)}
                placeholder="e.g., 420 / 34 or 138"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={customEn}
              onChange={(e) => setCustomEn(e.target.value)}
              placeholder="English Meaning (optional)"
              className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={customBn}
              onChange={(e) => setCustomBn(e.target.value)}
              placeholder="বাংলা অর্থ (ঐচ্ছিক)"
              className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCustomOpen(false)}
              className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700"
            >
              {t.common.cancel}
            </button>
            <button
              type="button"
              onClick={handleAddCustom}
              className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800"
            >
              {t.courtCase.addSectionBtn}
            </button>
          </div>
        </div>
      )}

      {/* Quick Common BD Sections when search box is empty */}
      {!query.trim() && quickCommon.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-500">Quick BD Sections:</span>
          {quickCommon.map((item) => (
            <button
              key={`${item.act}-${item.section}`}
              type="button"
              onClick={() => addSection(item)}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:border-blue-400 hover:text-blue-800"
            >
              + {item.section} ({item.act.includes('Penal') ? 'PC' : item.act.split(' ')[0]})
            </button>
          ))}
        </div>
      )}

      {/* Selected Sections List with Bilingual Meaning */}
      {selected.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {selected.map((sec, idx) => {
            const info = resolveSectionMeanings(sec, customDbSections);
            return (
              <div
                key={`${info.act}-${info.section}-${idx}`}
                className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-slate-900">
                    Sec. <span className="font-mono-tabular text-blue-800">{info.section}</span>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span className="text-slate-700">{info.act}</span>
                  </div>
                  {(meaningMode === 'both' || meaningMode === 'en') && info.titleEn && (
                    <div className="text-[11px] text-slate-700">EN: {info.titleEn}</div>
                  )}
                  {(meaningMode === 'both' || meaningMode === 'bn') && info.titleBn && (
                    <div className="text-[11px] text-emerald-900">বাংলা: {info.titleBn}</div>
                  )}
                  {info.amendmentNote && (
                    <div className="text-[10px] text-amber-800">BD Amendment: {info.amendmentNote}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => removeSection(idx)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 shrink-0"
                  title="Remove section"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
