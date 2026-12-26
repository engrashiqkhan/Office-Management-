import React, { useMemo, useState } from 'react';
import {
  LAWFUL_CASE_PREFIXES,
  LAWFUL_COURT_FORUMS,
} from '../data/bdLawsSections';
import type { Language, LegalSuggestion } from '../types/office';

const CUSTOM_SENTINEL = '__custom__';

export const CasePrefixSelector: React.FC<{
  lang: Language;
  value: string;
  legalSuggestions?: LegalSuggestion[];
  onChange: (nextPrefix: string, suggestedForum?: string) => void;
  className?: string;
}> = ({ lang, value, legalSuggestions = [], onChange, className = '' }) => {
  const customLearned = useMemo(
    () => legalSuggestions.filter((s) => s.kind === 'case_prefix'),
    [legalSuggestions]
  );

  const isKnownPreset = useMemo(() => {
    if (!value) return true;
    if (LAWFUL_CASE_PREFIXES.some((p) => p.value === value)) return true;
    if (customLearned.some((c) => c.code === value)) return true;
    return false;
  }, [value, customLearned]);

  const [manualMode, setManualMode] = useState(!isKnownPreset);

  const groups = useMemo(() => {
    const map = new Map<string, typeof LAWFUL_CASE_PREFIXES>();
    for (const item of LAWFUL_CASE_PREFIXES) {
      const grp = lang === 'bn' ? item.groupBn : item.groupEn;
      const arr = map.get(grp) || [];
      arr.push(item);
      map.set(grp, arr);
    }
    return Array.from(map.entries());
  }, [lang]);

  const selectVal = manualMode || !isKnownPreset ? CUSTOM_SENTINEL : value;

  return (
    <div className="space-y-1.5">
      <select
        value={selectVal}
        onChange={(e) => {
          const val = e.target.value;
          if (val === CUSTOM_SENTINEL) {
            setManualMode(true);
            if (isKnownPreset) onChange('');
            return;
          }
          setManualMode(false);
          const preset = LAWFUL_CASE_PREFIXES.find((p) => p.value === val);
          const learned = customLearned.find((c) => c.code === val);
          onChange(val, preset?.defaultForum || learned?.court_forum || undefined);
        }}
        className={className || 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs'}
      >
        {groups.map(([groupLabel, items]) => (
          <optgroup key={groupLabel} label={groupLabel}>
            {items.map((p) => (
              <option key={p.value} value={p.value}>
                {lang === 'bn' ? p.labelBn : p.labelEn}
              </option>
            ))}
          </optgroup>
        ))}
        {customLearned.length > 0 && (
          <optgroup label={lang === 'bn' ? 'সংরক্ষিত কাস্টম ধরন' : 'Saved Custom Types'}>
            {customLearned.map((c) => (
              <option key={c.id} value={c.code}>
                {c.code}
                {c.title_en ? ` (${c.title_en})` : ''}
              </option>
            ))}
          </optgroup>
        )}
        <option value="">{lang === 'bn' ? 'শুধু নম্বর / প্রিফিক্স ছাড়া' : 'Numeric Only / No Prefix'}</option>
        <option value={CUSTOM_SENTINEL}>
          {lang === 'bn' ? '+ কাস্টম / অন্য ধরন লিখুন...' : '+ Custom / Type Other...'}
        </option>
      </select>

      {(manualMode || !isKnownPreset) && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={lang === 'bn' ? 'কাস্টম মামলার ধরন লিখুন (যেমন: Special Misc)...' : 'Type custom case prefix (e.g., Special Misc, VAT Appeal)...'}
          className="w-full rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs"
        />
      )}
    </div>
  );
};

export const CourtForumSelector: React.FC<{
  lang: Language;
  value: string;
  legalSuggestions?: LegalSuggestion[];
  onChange: (nextForum: string) => void;
  className?: string;
}> = ({ lang, value, legalSuggestions = [], onChange, className = '' }) => {
  const customLearned = useMemo(
    () => legalSuggestions.filter((s) => s.kind === 'court_forum'),
    [legalSuggestions]
  );

  const isKnown = useMemo(() => {
    if (!value || value === 'magistrate') return true;
    if (LAWFUL_COURT_FORUMS.some((f) => f.value === value)) return true;
    if (customLearned.some((c) => c.code === value)) return true;
    return false;
  }, [value, customLearned]);

  const [manualMode, setManualMode] = useState(!isKnown);

  const groups = useMemo(() => {
    const map = new Map<string, typeof LAWFUL_COURT_FORUMS>();
    for (const item of LAWFUL_COURT_FORUMS) {
      const grp = lang === 'bn' ? item.groupBn : item.groupEn;
      const arr = map.get(grp) || [];
      arr.push(item);
      map.set(grp, arr);
    }
    return Array.from(map.entries());
  }, [lang]);

  const normalizedVal = value === 'magistrate' ? 'cmm' : value;
  const selectVal = manualMode || !isKnown ? CUSTOM_SENTINEL : normalizedVal;

  return (
    <div className="space-y-1.5">
      <select
        value={selectVal}
        onChange={(e) => {
          const val = e.target.value;
          if (val === CUSTOM_SENTINEL) {
            setManualMode(true);
            if (isKnown) onChange('');
            return;
          }
          setManualMode(false);
          onChange(val);
        }}
        className={className || 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs'}
      >
        {groups.map(([groupLabel, items]) => (
          <optgroup key={groupLabel} label={groupLabel}>
            {items.map((f) => (
              <option key={f.value} value={f.value}>
                {lang === 'bn' ? f.labelBn : f.labelEn}
              </option>
            ))}
          </optgroup>
        ))}
        {customLearned.length > 0 && (
          <optgroup label={lang === 'bn' ? 'সংরক্ষিত কাস্টম আদালত স্তর' : 'Saved Custom Forums'}>
            {customLearned.map((c) => (
              <option key={c.id} value={c.code}>
                {lang === 'bn' && c.title_bn ? c.title_bn : c.title_en || c.code}
              </option>
            ))}
          </optgroup>
        )}
        <option value={CUSTOM_SENTINEL}>
          {lang === 'bn' ? '+ কাস্টম আদালতের স্তর লিখুন...' : '+ Custom / Type Other Forum...'}
        </option>
      </select>

      {(manualMode || !isKnown) && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={lang === 'bn' ? 'কাস্টম আদালতের স্তর লিখুন (যেমন: VAT Appellate Tribunal)...' : 'Type custom Court Forum (e.g., VAT Appellate Tribunal, Administrative Tribunal)...'}
          className="w-full rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs"
        />
      )}
    </div>
  );
};

export interface CourtNoOption {
  value: string;
  courtForum: string;
  count: number;
  matchesForum: boolean;
}

export const CourtNoInputWithMemory: React.FC<{
  id?: string;
  value: string;
  courtForum?: string;
  legalSuggestions?: LegalSuggestion[];
  courtCases?: Array<{ court_no?: string; court_level?: string }>;
  required?: boolean;
  placeholder?: string;
  onChange: (nextVal: string) => void;
  className?: string;
}> = ({
  id = 'bd-learned-court-no-list',
  value,
  courtForum = '',
  legalSuggestions = [],
  courtCases = [],
  required = false,
  placeholder = 'e.g., 5th Joint Metropolitan Sessions Judge Court, Dhaka',
  onChange,
  className = '',
}) => {
  const [open, setOpen] = useState(false);

  const allOptions = useMemo<CourtNoOption[]>(() => {
    const map = new Map<string, CourtNoOption>();

    const add = (rawName: string, forum: string, weight: number) => {
      const clean = String(rawName || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += weight;
        if (!existing.courtForum && forum) existing.courtForum = forum;
        if (courtForum && forum === courtForum) existing.matchesForum = true;
      } else {
        map.set(key, {
          value: clean,
          courtForum: forum,
          count: weight,
          matchesForum: Boolean(courtForum && forum === courtForum),
        });
      }
    };

    for (const s of legalSuggestions) {
      if (s.kind === 'court_no') {
        add(s.code, s.court_forum || '', Math.max(1, Number(s.usage_count || 1)));
      }
    }
    for (const c of courtCases) {
      if (c.court_no) {
        add(c.court_no, c.court_level || '', 1);
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.matchesForum !== b.matchesForum) return a.matchesForum ? -1 : 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.value.localeCompare(b.value);
    });
  }, [legalSuggestions, courtCases, courtForum]);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return allOptions.slice(0, 15);
    return allOptions.filter((o) => o.value.toLowerCase().includes(q)).slice(0, 15);
  }, [allOptions, value]);

  return (
    <div className="relative">
      <div className="relative">
        <input
          id={id}
          type="text"
          autoComplete="off"
          required={required}
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className={`${className || 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs'} ${allOptions.length > 0 ? 'pr-7' : ''}`}
        />
        {allOptions.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen((v) => !v);
            }}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-1 py-0.5 text-[10px] font-bold text-slate-400 hover:text-slate-700"
            title="Show saved courts"
          >
            ▾
          </button>
        )}
      </div>

      {open && filtered.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-52 overflow-y-auto rounded-lg border border-slate-300 bg-white shadow-lg">
          <div className="border-b border-slate-100 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Saved Courts ({filtered.length})
          </div>
          {filtered.map((opt) => (
            <button
              key={opt.value.toLowerCase()}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(opt.value);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5 text-left text-xs text-slate-800 last:border-b-0 hover:bg-blue-50"
            >
              <span className="truncate font-medium">{opt.value}</span>
              <span className="shrink-0 flex items-center gap-1 text-[10px]">
                {opt.matchesForum && (
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                    Same Court
                  </span>
                )}
                <span className="text-slate-400 font-mono-tabular">{opt.count}×</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
