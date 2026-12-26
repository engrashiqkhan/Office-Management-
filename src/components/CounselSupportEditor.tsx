import React, { useMemo, useState } from 'react';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { useT } from '../i18n/translations';
import type { CounselDesignation, CourtCase, CourtCaseAssistant, Language, SupportRole } from '../types/office';

export function parseCourtCaseSupport(
  c: Pick<CourtCase, 'assistants_json' | 'assistant_role' | 'assistant_name' | 'assistant_contact'>
): CourtCaseAssistant[] {
  if (c.assistants_json) {
    try {
      const parsed = JSON.parse(c.assistants_json);
      if (Array.isArray(parsed)) {
        const clean = parsed
          .filter((x) => x && (String(x.name || '').trim() || String(x.contact || '').trim()))
          .map((x) => ({
            role: String(x.role || 'Assistant').trim(),
            name: String(x.name || '').trim(),
            contact: String(x.contact || '').trim(),
          }));
        if (clean.length > 0) return clean;
      }
    } catch {
      // ignore invalid JSON
    }
  }
  if ((c.assistant_name || '').trim() || (c.assistant_contact || '').trim()) {
    return [
      {
        role: (c.assistant_role || 'Assistant').trim(),
        name: (c.assistant_name || '').trim(),
        contact: (c.assistant_contact || '').trim(),
      },
    ];
  }
  return [];
}

export interface AdvocateProfile {
  name: string;
  counselType: CounselDesignation;
  contact: string;
  assistants: CourtCaseAssistant[];
  caseCount: number;
}

export interface SupportMemberProfile {
  role: string;
  name: string;
  contact: string;
  count: number;
}

/**
 * Learns Advocate / Barrister profiles directly from saved court cases (most recent first):
 * selecting an Advocate auto-fills their designation, phone, and linked Juniors/Assistants/Mohuris.
 */
export function buildAdvocateProfiles(courtCases: CourtCase[] = []): AdvocateProfile[] {
  const sorted = [...courtCases].sort((a, b) => {
    const dt = String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    return dt !== 0 ? dt : (b.id || 0) - (a.id || 0);
  });

  const map = new Map<string, AdvocateProfile & { teamSeen: Set<string> }>();
  for (const c of sorted) {
    const cleanName = String(c.assigned_person || '').trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    const role: CounselDesignation = c.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate';
    const phone = String(c.assigned_contact || '').trim();
    const linked = parseCourtCaseSupport(c);

    let entry = map.get(key);
    if (!entry) {
      entry = {
        name: cleanName,
        counselType: role,
        contact: phone,
        assistants: [],
        caseCount: 0,
        teamSeen: new Set<string>(),
      };
      map.set(key, entry);
    }
    entry.caseCount++;
    if (!entry.contact && phone) entry.contact = phone;

    for (const member of linked) {
      const mName = String(member.name || '').trim();
      const mKey = `${String(member.role || 'Assistant').toLowerCase()}::${mName.toLowerCase()}`;
      if (!mName && !member.contact) continue;
      if (!entry.teamSeen.has(mKey)) {
        entry.teamSeen.add(mKey);
        entry.assistants.push({
          role: member.role || 'Assistant',
          name: mName,
          contact: String(member.contact || '').trim(),
        });
      }
    }
  }

  return Array.from(map.values())
    .map(({ teamSeen: _seen, ...rest }) => rest)
    .sort((a, b) => b.caseCount - a.caseCount || a.name.localeCompare(b.name));
}

export function buildSupportProfiles(courtCases: CourtCase[] = []): SupportMemberProfile[] {
  const sorted = [...courtCases].sort((a, b) => (b.id || 0) - (a.id || 0));
  const map = new Map<string, SupportMemberProfile>();
  for (const c of sorted) {
    for (const m of parseCourtCaseSupport(c)) {
      const cleanName = String(m.name || '').trim();
      if (!cleanName) continue;
      const key = `${String(m.role || 'Assistant').toLowerCase()}::${cleanName.toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        existing.count++;
        if (!existing.contact && m.contact) existing.contact = m.contact;
      } else {
        map.set(key, {
          role: m.role || 'Assistant',
          name: cleanName,
          contact: String(m.contact || '').trim(),
          count: 1,
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

interface CounselSupportEditorProps {
  lang: Language;
  counselType: CounselDesignation;
  counselName: string;
  counselContact: string;
  assistants: CourtCaseAssistant[];
  courtCases?: CourtCase[];
  onChangeCounselType: (val: CounselDesignation) => void;
  onChangeCounselName: (val: string) => void;
  onChangeCounselContact: (val: string) => void;
  onChangeAssistants: (next: CourtCaseAssistant[]) => void;
  compact?: boolean;
  counselRequired?: boolean;
}

export const CounselSupportEditor: React.FC<CounselSupportEditorProps> = ({
  lang,
  counselType,
  counselName,
  counselContact,
  assistants,
  courtCases = [],
  onChangeCounselType,
  onChangeCounselName,
  onChangeCounselContact,
  onChangeAssistants,
  compact = false,
  counselRequired = false,
}) => {
  const t = useT(lang);
  const [advMenuOpen, setAdvMenuOpen] = useState(false);
  const [activeSupportIdx, setActiveSupportIdx] = useState<number | null>(null);
  const [autoFillNote, setAutoFillNote] = useState('');

  const advocateProfiles = useMemo(() => buildAdvocateProfiles(courtCases), [courtCases]);
  const supportProfiles = useMemo(() => buildSupportProfiles(courtCases), [courtCases]);

  const filteredAdvocates = useMemo(() => {
    const q = counselName.trim().toLowerCase();
    if (!q) return advocateProfiles.slice(0, 12);
    return advocateProfiles.filter(
      (p) => p.name.toLowerCase().includes(q) || p.contact.toLowerCase().includes(q)
    ).slice(0, 12);
  }, [advocateProfiles, counselName]);

  const applyAdvocateProfile = (profile: AdvocateProfile) => {
    onChangeCounselType(profile.counselType);
    onChangeCounselName(profile.name);
    if (profile.contact) {
      onChangeCounselContact(profile.contact);
    }

    const filledParts: string[] = [];
    if (profile.contact) filledParts.push('phone');

    // Merge linked support members without duplicating any existing rows
    if (profile.assistants.length > 0) {
      const existingNonEmpty = assistants.filter((a) => (a.name || '').trim() || (a.contact || '').trim());
      const seenKeys = new Set(
        existingNonEmpty.map((a) => `${String(a.role || '').toLowerCase()}::${String(a.name || '').trim().toLowerCase()}`)
      );
      const merged = [...existingNonEmpty];
      let addedCount = 0;
      for (const linked of profile.assistants) {
        const key = `${String(linked.role || '').toLowerCase()}::${String(linked.name || '').trim().toLowerCase()}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          merged.push({ ...linked });
          addedCount++;
        }
      }
      onChangeAssistants(merged);
      if (addedCount > 0) {
        filledParts.push(`${addedCount} linked team member(s)`);
      }
    }

    setAdvMenuOpen(false);
    setAutoFillNote(
      filledParts.length > 0
        ? `Auto-filled ${filledParts.join(' + ')} for ${profile.counselType} ${profile.name}`
        : `Selected ${profile.counselType} ${profile.name}`
    );
    setTimeout(() => setAutoFillNote(''), 4000);
  };

  const counselLabel = counselType === 'Barrister' ? t.courtCase.barrister : t.courtCase.advocate;

  const roleLabelFor = (role: string) => {
    if (role === 'Junior Advocate') return t.courtCase.juniorAdvocate;
    if (role === 'Mohuri') return t.courtCase.mohuri;
    return t.courtCase.assistant;
  };

  const addSupportRow = (role: SupportRole) => {
    onChangeAssistants([...assistants, { role, name: '', contact: '' }]);
  };

  const inputCls = compact
    ? 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs'
    : 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-slate-800">{counselLabel}</span>
          <span className={`ml-2 text-[11px] ${counselRequired ? 'text-blue-700 font-medium' : 'text-slate-500'}`}>
            ({counselRequired
              ? lang === 'bn'
                ? 'চলমান মামলার জন্য আবশ্যক'
                : 'Required for In Progress'
              : lang === 'bn'
                ? 'আসন্ন পর্যায়ে ঐচ্ছিক'
                : 'Optional while Upcoming'})
          </span>
        </div>
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => onChangeCounselType('Advocate')}
            className={`rounded-md px-2.5 py-1 transition-colors ${
              counselType === 'Advocate' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.courtCase.advocate}
          </button>
          <button
            type="button"
            onClick={() => onChangeCounselType('Barrister')}
            className={`rounded-md px-2.5 py-1 transition-colors ${
              counselType === 'Barrister' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.courtCase.barrister}
          </button>
        </div>
      </div>

      {autoFillNote && (
        <div className="flex items-center gap-1.5 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-900">
          <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          <span>{autoFillNote}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="relative">
          <label className="mb-1 flex items-center justify-between text-xs font-medium text-slate-700">
            <span>
              {counselLabel} {lang === 'bn' ? 'নাম' : 'Name'} {counselRequired ? '*' : `(${t.common.optional})`}
            </span>
            {advocateProfiles.length > 0 && (
              <span className="text-[10px] font-semibold text-blue-700">
                {lang === 'bn' ? `${advocateProfiles.length} জন সেভ করা` : `${advocateProfiles.length} saved`}
              </span>
            )}
          </label>
          <div className="relative">
            <input
              type="text"
              autoComplete="off"
              required={counselRequired}
              value={counselName}
              onFocus={() => setAdvMenuOpen(true)}
              onBlur={() => setTimeout(() => setAdvMenuOpen(false), 160)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAdvMenuOpen(false);
              }}
              onChange={(e) => {
                onChangeCounselName(e.target.value);
                setAdvMenuOpen(true);
              }}
              placeholder={
                advocateProfiles.length > 0
                  ? `${counselLabel} Name (click to pick & auto-fill)`
                  : `${counselLabel} ${lang === 'bn' ? 'নাম লিখুন' : 'Name'}`
              }
              className={`${inputCls} ${advocateProfiles.length > 0 ? 'pr-7' : ''}`}
            />
            {advocateProfiles.length > 0 && (
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setAdvMenuOpen((v) => !v);
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-1 py-0.5 text-[10px] font-bold text-slate-400 hover:text-slate-700"
                title="Show saved Advocates & auto-fill linked team"
              >
                ▾
              </button>
            )}
          </div>

          {advMenuOpen && filteredAdvocates.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-60 overflow-y-auto rounded-lg border border-blue-200 bg-white shadow-xl">
              <div className="border-b border-slate-100 bg-blue-50/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-blue-900">
                {lang === 'bn'
                  ? 'সিলেক্ট করলে মোবাইল ও টিম অটো আসবে'
                  : 'Select to auto-fill phone & linked team'}
              </div>
              {filteredAdvocates.map((p) => (
                <button
                  key={`${p.counselType}_${p.name.toLowerCase()}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyAdvocateProfile(p);
                  }}
                  className="w-full border-b border-slate-100 px-2.5 py-2 text-left last:border-b-0 hover:bg-blue-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 text-xs">
                      <span className="mr-1 rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-700">
                        {p.counselType === 'Barrister' ? 'BAR' : 'ADV'}
                      </span>
                      {p.name}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono-tabular shrink-0">{p.caseCount}×</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-slate-600">
                    {p.contact && <span className="font-mono-tabular">{p.contact}</span>}
                    {p.assistants.length > 0 && (
                      <span className="text-emerald-700 font-medium">
                        + {p.assistants.map((a) => `${a.role === 'Junior Advocate' ? 'Jr.' : a.role} ${a.name}`).join(', ')}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            {counselLabel} {t.common.contactNumber} ({t.common.optional})
          </label>
          <input
            type="text"
            value={counselContact}
            onChange={(e) => onChangeCounselContact(e.target.value)}
            placeholder="01XXXXXXXXX"
            className={`${inputCls} font-mono-tabular`}
          />
        </div>
      </div>

      {/* Individual, designation-respectful optional support buttons */}
      <div className="border-t border-slate-200 pt-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700">{t.courtCase.supportSection}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => addSupportRow('Junior Advocate')}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3 w-3" /> {t.courtCase.juniorAdvocate}
            </button>
            <button
              type="button"
              onClick={() => addSupportRow('Assistant')}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3 w-3" /> {t.courtCase.assistant}
            </button>
            <button
              type="button"
              onClick={() => addSupportRow('Mohuri')}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3 w-3" /> {t.courtCase.mohuri}
            </button>
          </div>
        </div>

        {assistants.map((item, idx) => {
          const itemLabel = roleLabelFor(item.role);
          const matchingSupport = supportProfiles
            .filter((sp) => {
              const q = item.name.trim().toLowerCase();
              return !q || sp.name.toLowerCase().includes(q) || sp.contact.toLowerCase().includes(q);
            })
            .sort((a, b) => (a.role === item.role ? -1 : 0) - (b.role === item.role ? -1 : 0))
            .slice(0, 8);

          return (
            <div key={idx} className="rounded border border-slate-200 bg-white p-2.5 grid grid-cols-1 gap-2 sm:grid-cols-12 items-end">
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {lang === 'bn' ? 'পদবি' : 'Designation'}
                </label>
                <select
                  value={item.role}
                  onChange={(e) => {
                    const next = [...assistants];
                    next[idx] = { ...next[idx], role: e.target.value };
                    onChangeAssistants(next);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="Junior Advocate">{t.courtCase.juniorAdvocate}</option>
                  <option value="Assistant">{t.courtCase.assistant}</option>
                  <option value="Mohuri">{t.courtCase.mohuri}</option>
                </select>
              </div>
              <div className="sm:col-span-4 relative">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {itemLabel} {lang === 'bn' ? 'নাম' : 'Name'}
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  value={item.name}
                  onFocus={() => setActiveSupportIdx(idx)}
                  onBlur={() => setTimeout(() => setActiveSupportIdx((cur) => (cur === idx ? null : cur)), 160)}
                  onChange={(e) => {
                    const next = [...assistants];
                    next[idx] = { ...next[idx], name: e.target.value };
                    onChangeAssistants(next);
                    setActiveSupportIdx(idx);
                  }}
                  placeholder={`${itemLabel} ${lang === 'bn' ? 'নাম' : 'Name'}`}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                {activeSupportIdx === idx && matchingSupport.length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-40 overflow-y-auto rounded border border-slate-300 bg-white shadow-lg">
                    {matchingSupport.map((sp) => (
                      <button
                        key={`${sp.role}_${sp.name.toLowerCase()}`}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          const next = [...assistants];
                          next[idx] = {
                            role: sp.role,
                            name: sp.name,
                            contact: sp.contact || next[idx].contact,
                          };
                          onChangeAssistants(next);
                          setActiveSupportIdx(null);
                        }}
                        className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-2 py-1.5 text-left text-[11px] last:border-b-0 hover:bg-blue-50"
                      >
                        <span className="truncate font-medium text-slate-800">
                          {sp.name} <span className="text-[9px] text-slate-400">({sp.role})</span>
                        </span>
                        {sp.contact && <span className="font-mono-tabular text-[10px] text-slate-500 shrink-0">{sp.contact}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="sm:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  {itemLabel} {lang === 'bn' ? 'মোবাইল' : 'Contact'}
                </label>
                <input
                  type="text"
                  value={item.contact}
                  onChange={(e) => {
                    const next = [...assistants];
                    next[idx] = { ...next[idx], contact: e.target.value };
                    onChangeAssistants(next);
                  }}
                  placeholder="01XXXXXXXXX"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => onChangeAssistants(assistants.filter((_, i) => i !== idx))}
                  className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  title={t.common.delete}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
