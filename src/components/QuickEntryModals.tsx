import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, FileSearch, Loader2, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { parseLegalSectionsJson } from '../data/bdLawsSections';
import { expandBatchCaseNumbers, incrementCaseNumber } from '../lib/caseBatch';
import {
  PROJECT_CATEGORIES,
  SOLAR_TYPES,
  detectProjectCategoryLocal,
  isSolarCategory,
} from '../lib/projectCategories';
import {
  checkWorkingDay,
  deriveProjectShortCode,
  formatDateDMY,
  parseCaseYearRule,
  snapToNextWorkingDay,
  todayYmd,
} from '../lib/dateUtils';
import { useT } from '../i18n/translations';
import { CounselSupportEditor, parseCourtCaseSupport } from './CounselSupportEditor';
import { CasePrefixSelector, CourtForumSelector, CourtNoInputWithMemory } from './LawfulFieldSelectors';
import { LegalSectionPicker } from './LegalSectionPicker';
import { ProtectedOverrideInput } from './ProtectedOverrideInput';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type {
  Company,
  CounselDesignation,
  CourtCase,
  CourtCaseAssistant,
  CourtCaseParty,
  CourtLevel,
  Holiday,
  InstantLinkType,
  Language,
  LegalSectionEntry,
  LegalSuggestion,
  LifecycleStage,
  Priority,
  Project,
  ProjectSite,
  SolarType,
} from '../types/office';

function WorkingDayAlert({
  lang,
  date,
  excludeSaturday,
  holidays,
  onSnap,
}: {
  lang: Language;
  date: string;
  excludeSaturday: boolean;
  holidays: Holiday[];
  onSnap: (nextDate: string) => void;
}) {
  const t = useT(lang);
  if (!date) return null;
  const check = checkWorkingDay(date, excludeSaturday, holidays);
  if (check.working) return null;

  const nextWorking = snapToNextWorkingDay(date, excludeSaturday, holidays, false);
  const msg =
    check.reason === 'friday'
      ? t.common.fridayWarning
      : check.reason === 'saturday'
      ? t.common.saturdayWarning
      : `${t.common.holidayWarning}: ${lang === 'bn' && check.holiday?.title_bn ? check.holiday.title_bn : check.holiday?.title}`;

  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
      <span className="inline-flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
        {msg}
      </span>
      <button
        type="button"
        onClick={() => onSnap(nextWorking)}
        className="font-semibold text-blue-700 underline hover:text-blue-900"
      >
        {t.common.snapNextWorking} ({formatDateDMY(nextWorking)})
      </button>
    </div>
  );
}

/* -------------------- 1. INSTANT TASK ENTRY MODAL -------------------- */
export const InstantWorkModal: React.FC<{
  lang: Language;
  open: boolean;
  defaultPriority?: Priority;
  defaultLink?: { type: InstantLinkType; id: number | null };
  courtCases: CourtCase[];
  projects: Project[];
  projectSites?: ProjectSite[];
  excludeSaturday: boolean;
  holidays: Holiday[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}> = ({
  lang,
  open,
  defaultPriority = 'Medium',
  defaultLink,
  courtCases,
  projects,
  projectSites = [],
  excludeSaturday,
  holidays,
  onClose,
  onSaved,
}) => {
  const t = useT(lang);
  const [title, setTitle] = useState('');
  const [linkType, setLinkType] = useState<InstantLinkType>(defaultLink?.type || 'general');
  const [linkId, setLinkId] = useState<string>(defaultLink?.id ? String(defaultLink.id) : '');
  const [siteId, setSiteId] = useState<string>('');
  const [workDate, setWorkDate] = useState(todayYmd());
  const [priority, setPriority] = useState<Priority>(defaultPriority);
  const [status, setStatus] = useState<'pending' | 'in_progress' | 'completed'>('pending');
  const [findings, setFindings] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [carryForwardDate, setCarryForwardDate] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setPriority(defaultPriority);
      setLinkType(defaultLink?.type || 'general');
      setLinkId(defaultLink?.id ? String(defaultLink.id) : '');
      setSiteId('');
      setError('');
    }
  }, [open, defaultPriority, defaultLink]);

  if (!open) return null;

  const selectedProject = linkType === 'project' && linkId ? projects.find((p) => p.id === Number(linkId)) : null;
  const availableSites = selectedProject?.has_multiple_sites
    ? projectSites.filter((s) => s.project_id === selectedProject.id)
    : [];
  const nextWorkingDefault = snapToNextWorkingDay(workDate || todayYmd(), excludeSaturday, holidays, false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((linkType === 'court_case' || linkType === 'project') && !linkId) {
      setError(linkType === 'court_case' ? 'Please select a Court Case to link.' : 'Please select a Project to link.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/instant-tasks', {
        method: 'POST',
        body: {
          title,
          category: 'instant',
          linked_type: linkType,
          linked_id: linkType === 'general' ? null : Number(linkId),
          site_id: linkType === 'project' && siteId ? Number(siteId) : null,
          work_date: workDate,
          priority,
          status,
          findings,
          next_step: status === 'completed' ? '' : nextStep,
          carry_forward_date: status === 'completed' ? '' : carryForwardDate,
          notes,
        },
      });
      setTitle('');
      setLinkType('general');
      setLinkId('');
      setSiteId('');
      setStatus('pending');
      setFindings('');
      setNextStep('');
      setCarryForwardDate('');
      setNotes('');
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save instant task');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop open={open} onClose={onClose} disabled={saving}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <h3 className="text-base font-semibold text-slate-900">{t.quickActions.instantWork}</h3>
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

        <form onSubmit={handleSubmit} className="space-y-3.5 p-6 pt-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Task Title *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Check RJSC file status, follow up court filing, collect pay-order"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.instant.linkToLabel}</label>
              <select
                value={linkType}
                onChange={(e) => {
                  const next = e.target.value as InstantLinkType;
                  setLinkType(next);
                  setLinkId('');
                  setSiteId('');
                }}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="general">{t.instant.linkGeneral}</option>
                <option value="court_case">{t.instant.linkCourtCase}</option>
                <option value="project">{t.instant.linkProject}</option>
              </select>
            </div>
            {linkType === 'court_case' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">{t.instant.linkCourtCase} *</label>
                <select
                  required
                  value={linkId}
                  onChange={(e) => setLinkId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                >
                  <option value="">-- Select Case --</option>
                  {courtCases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.case_no || c.thana_case_no || c.ref_no} — {c.represented_party_names || c.case_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {linkType === 'project' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">{t.instant.linkProject} *</label>
                <select
                  required
                  value={linkId}
                  onChange={(e) => {
                    setLinkId(e.target.value);
                    setSiteId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                >
                  <option value="">-- Select Project --</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_code} — {p.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {linkType === 'project' && availableSites.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Project Scope (Optional)</label>
              <select
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="">Combined Project Work (All Sites)</option>
                {availableSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.site_code}: {s.site_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {linkType !== 'general' && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-900">
              {lang === 'bn'
                ? 'মামলা বা প্রকল্পের সাথে যুক্ত করলে এটি সরাসরি ওই প্রকল্প/মামলার মূল কাজের তালিকায় তারিখ অনুযায়ী যুক্ত হবে।'
                : 'Linked tasks route directly into that Project or Court Case task list in chronological date order.'}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.date}</label>
              <input
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.priority}</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="High">{t.common.high}</option>
                <option value="Medium">{t.common.medium}</option>
                <option value="Low">{t.common.low}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.status}</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="pending">{t.common.pending}</option>
                <option value="in_progress">{t.common.inProgress}</option>
                <option value="completed">{t.common.completed}</option>
              </select>
            </div>
          </div>

          <WorkingDayAlert
            lang={lang}
            date={workDate}
            excludeSaturday={excludeSaturday}
            holidays={holidays}
            onSnap={setWorkDate}
          />

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {t.instant.findingsLabel} ({t.common.optional})
            </label>
            <textarea
              rows={2}
              value={findings}
              onChange={(e) => setFindings(e.target.value)}
              placeholder="What was done or found so far?"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          {status !== 'completed' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-700">
                  {t.instant.nextStepLabel}
                </label>
                <input
                  type="text"
                  value={nextStep}
                  onChange={(e) => setNextStep(e.target.value)}
                  placeholder="Next action if undone..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-slate-700">
                    {t.instant.carryForwardDateLabel}
                  </label>
                  <button
                    type="button"
                    onClick={() => setCarryForwardDate(nextWorkingDefault)}
                    className="text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    {t.instant.useNextWorkingDay}
                  </button>
                </div>
                <input
                  type="date"
                  value={carryForwardDate}
                  onChange={(e) => setCarryForwardDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {t.common.notes} ({t.common.optional})
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any extra context..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700">
              {t.common.cancel}
            </button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800">
              {saving ? '...' : t.common.save}
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};

/* -------------------- 2. PROJECT ENTRY MODAL -------------------- */
export const ProjectEntryModal: React.FC<{
  lang: Language;
  open: boolean;
  defaultPriority?: Priority;
  defaultCategory?: string;
  companies: Company[];
  existingProjects?: Project[];
  excludeSaturday: boolean;
  holidays: Holiday[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}> = ({
  lang,
  open,
  defaultPriority = 'Medium',
  defaultCategory = 'General Project',
  companies,
  existingProjects = [],
  excludeSaturday,
  holidays,
  onClose,
  onSaved,
}) => {
  const t = useT(lang);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(defaultCategory);
  const [solarType, setSolarType] = useState<SolarType>('');
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [autoHint, setAutoHint] = useState('');
  const [aiCategorizing, setAiCategorizing] = useState(false);
  const [aiErr, setAiErr] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [shortCodeTouched, setShortCodeTouched] = useState(false);
  const [customProjectCode, setCustomProjectCode] = useState('');
  const [overridePassword, setOverridePassword] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientContact, setClientContact] = useState('');
  const [companyId, setCompanyId] = useState<string>('');
  const [priority, setPriority] = useState<Priority>(defaultPriority);
  const [lifecycleStage, setLifecycleStage] = useState<LifecycleStage>('upcoming');
  const [dueDate, setDueDate] = useState('');
  const [hasMultipleSites, setHasMultipleSites] = useState(false);
  const [plannedSiteCount, setPlannedSiteCount] = useState<number>(1);
  const [editSitesNow, setEditSitesNow] = useState(false);
  const [sites, setSites] = useState<Array<{ site_code: string; site_name: string; location: string; contact_person: string; contact_number: string }>>([
    { site_code: 'S01', site_name: '', location: '', contact_person: '', contact_number: '' },
  ]);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const initialCat = defaultCategory || 'General Project';
      setPriority(defaultPriority);
      setCategory(initialCat);
      setSolarType('');
      setCategoryTouched(initialCat !== 'General Project');
      setAutoHint('');
      setAiErr('');
      setShortCode('');
      setShortCodeTouched(false);
      setCustomProjectCode('');
      setOverridePassword('');
      setCompanyId('');
    }
  }, [open, defaultPriority, defaultCategory]);

  const applyLocalCategoryHint = (nextTitle: string, nextNotes: string, nextClient: string) => {
    if (categoryTouched) return;
    if (!nextTitle.trim() && !nextNotes.trim()) {
      setAutoHint('');
      return;
    }
    const detected = detectProjectCategoryLocal({
      title: nextTitle,
      notes: nextNotes,
      clientName: nextClient,
      existingProjects,
    });
    setCategory(detected.category);
    if (isSolarCategory(detected.category)) {
      if (detected.solarType) setSolarType(detected.solarType);
    } else {
      setSolarType('');
    }
    setAutoHint(detected.confidence !== 'low' ? `Auto: ${detected.reason}` : '');
  };

  const handleAiCategorize = async () => {
    if (!title.trim() && !notes.trim()) {
      setAiErr('Enter project name or notes first.');
      return;
    }
    setAiCategorizing(true);
    setAiErr('');
    try {
      const res = await apiRequest<{
        ok: boolean;
        category: string;
        solarType?: SolarType;
        confidence?: string;
        reason?: string;
      }>('/api/ai/categorize-project', {
        method: 'POST',
        body: {
          title: title.trim(),
          notes: notes.trim(),
          client_name: clientName.trim(),
        },
      });
      if (res.category) {
        setCategory(res.category);
        setSolarType(isSolarCategory(res.category) ? res.solarType || '' : '');
        setCategoryTouched(true);
        setAutoHint(res.reason ? `AI: ${res.reason}` : `AI selected ${res.category}`);
      }
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : 'AI categorization failed');
    } finally {
      setAiCategorizing(false);
    }
  };

  if (!open) return null;

  const updateSiteCount = (rawCount: number) => {
    const safeCount = Math.max(1, rawCount || 1);
    setPlannedSiteCount(safeCount);
    if (editSitesNow) {
      const previewLimit = Math.min(safeCount, 200);
      setSites((prev) => {
        const next = [...prev];
        while (next.length < previewLimit) {
          next.push({
            site_code: `S${String(next.length + 1).padStart(2, '0')}`,
            site_name: '',
            location: '',
            contact_person: '',
            contact_number: '',
          });
        }
        return next.slice(0, previewLimit);
      });
    }
  };

  const effectiveShortCode = (shortCodeTouched ? shortCode : deriveProjectShortCode(title, 'PRJ')).toUpperCase();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/api/projects', {
        method: 'POST',
        body: {
          project_code: customProjectCode.trim() || undefined,
          override_auto_code: Boolean(customProjectCode.trim()),
          password: overridePassword || undefined,
          short_code: effectiveShortCode,
          title,
          category,
          solar_type: isSolarCategory(category) ? solarType : '',
          client_name: clientName,
          client_contact: clientContact,
          company_id: companyId ? Number(companyId) : null,
          priority,
          lifecycle_stage: lifecycleStage,
          due_date: dueDate,
          has_multiple_sites: hasMultipleSites,
          planned_site_count: hasMultipleSites ? plannedSiteCount : 0,
          sites: hasMultipleSites && editSitesNow ? sites : [],
          team_roles: [],
          notes,
        },
      });
      setTitle('');
      setSolarType('');
      setAutoHint('');
      setAiErr('');
      setCategoryTouched(false);
      setShortCode('');
      setShortCodeTouched(false);
      setCustomProjectCode('');
      setOverridePassword('');
      setClientName('');
      setPlannedSiteCount(1);
      setEditSitesNow(false);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop open={open} onClose={onClose} disabled={saving}>
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{t.quickActions.projectEntry}</h3>
            <p className="text-[11px] text-slate-500">{t.project.code}: {t.common.autoGeneratedOnSave}</p>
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

        <form onSubmit={handleSubmit} className="space-y-4 p-6 pt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.project.name} *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => {
                  const val = e.target.value;
                  setTitle(val);
                  if (!shortCodeTouched) {
                    setShortCode(deriveProjectShortCode(val, ''));
                  }
                  applyLocalCategoryHint(val, notes, clientName);
                }}
                placeholder="e.g., Rooftop Solar PPA OPEX & Implementation"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Short Code (for Docs)
              </label>
              <input
                type="text"
                maxLength={20}
                value={effectiveShortCode}
                onChange={(e) => {
                  setShortCodeTouched(true);
                  setShortCode(e.target.value.toUpperCase());
                }}
                placeholder="e.g., SOLAR26"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular uppercase"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.lifecycle.stage}</label>
              <select
                value={lifecycleStage}
                onChange={(e) => setLifecycleStage(e.target.value as LifecycleStage)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="upcoming">{t.lifecycle.upcoming}</option>
                <option value="in_progress">{t.lifecycle.in_progress}</option>
              </select>
            </div>
          </div>

          <ProtectedOverrideInput
            label="Project Code (Auto-generated PRJ-YYMM-XXX)"
            value={customProjectCode}
            onChange={setCustomProjectCode}
            placeholder="Auto-generated on save (unlock to enter custom code)"
            autoHint="Leave blank for automatic PRJ-YYMM-XXX sequencing. Short Code above is used in uploaded document filenames."
            verifiedPassword={overridePassword}
            onPasswordVerified={setOverridePassword}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700">Project Category</label>
                <button
                  type="button"
                  disabled={aiCategorizing}
                  onClick={handleAiCategorize}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                >
                  {aiCategorizing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  AI Auto
                </button>
              </div>
              <select
                value={category}
                onChange={(e) => {
                  const val = e.target.value;
                  setCategory(val);
                  setCategoryTouched(true);
                  setAutoHint('');
                  if (!isSolarCategory(val)) setSolarType('');
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {PROJECT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              {autoHint && <p className="mt-1 text-[10px] font-medium text-emerald-700">{autoHint}</p>}
              {aiErr && <p className="mt-1 text-[10px] font-medium text-red-600">{aiErr}</p>}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.priority}</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="High">{t.common.high}</option>
                <option value="Medium">{t.common.medium}</option>
                <option value="Low">{t.common.low}</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.project.dueDate} ({t.common.optional})
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
          </div>

          {isSolarCategory(category) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2">
              <div className="text-xs font-semibold text-amber-950">
                Solar Project Type (CAPEX / OPEX)
              </div>
              <div className="flex flex-wrap gap-2">
                {SOLAR_TYPES.map((st) => {
                  const selected = solarType === st.value;
                  return (
                    <button
                      key={st.value}
                      type="button"
                      onClick={() => setSolarType(st.value)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        selected
                          ? 'border-amber-600 bg-amber-600 text-white shadow-xs'
                          : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {lang === 'bn' ? st.labelBn : st.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {dueDate && (
            <WorkingDayAlert
              lang={lang}
              date={dueDate}
              excludeSaturday={excludeSaturday}
              holidays={holidays}
              onSnap={setDueDate}
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.project.clientName} *</label>
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Client {t.common.contactNumber}</label>
              <input
                type="text"
                value={clientContact}
                onChange={(e) => setClientContact(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Our Company / Internal Entity ({t.common.optional})
              </label>
              <select
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">-- External Client (None) --</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_code} — {c.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[10px] text-slate-500">
                Leave blank for external client work. Our Compliance module stores only our own companies.
              </p>
            </div>
          </div>

          {/* Unlimited Multi-Site Rule with Optional Naming Later */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
            <label className="block text-xs font-semibold text-slate-800">{t.project.multiSiteQuestion}</label>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setHasMultipleSites(false)}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  !hasMultipleSites ? 'border-blue-700 bg-white text-blue-800 shadow-xs' : 'border-slate-300 text-slate-600'
                }`}
              >
                {t.project.noMultiSite}
              </button>
              <button
                type="button"
                onClick={() => setHasMultipleSites(true)}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  hasMultipleSites ? 'border-blue-700 bg-white text-blue-800 shadow-xs' : 'border-slate-300 text-slate-600'
                }`}
              >
                {t.project.yesMultiSite}
              </button>
            </div>

            {hasMultipleSites && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <label className="text-xs font-medium text-slate-700">{t.project.siteCount}:</label>
                    <input
                      type="number"
                      min={1}
                      value={plannedSiteCount}
                      onChange={(e) => updateSiteCount(Number(e.target.value))}
                      className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono-tabular"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={editSitesNow}
                      onChange={(e) => {
                        setEditSitesNow(e.target.checked);
                        if (e.target.checked) updateSiteCount(plannedSiteCount);
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>Name sites now (optional — you can add or import real sites later)</span>
                  </label>
                </div>

                <p className="text-[11px] text-slate-500">{t.project.siteCountLaterHint}</p>

                {editSitesNow && (
                  <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {sites.map((s, idx) => (
                      <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-5">
                        <input
                          type="text"
                          placeholder={`S${String(idx + 1).padStart(2, '0')}`}
                          value={s.site_code}
                          onChange={(e) => {
                            const next = [...sites];
                            next[idx].site_code = e.target.value;
                            setSites(next);
                          }}
                          className="rounded border border-slate-300 px-2 py-1.5 text-xs font-mono-tabular"
                        />
                        <input
                          type="text"
                          placeholder={`Site ${idx + 1} Name`}
                          value={s.site_name}
                          onChange={(e) => {
                            const next = [...sites];
                            next[idx].site_name = e.target.value;
                            setSites(next);
                          }}
                          className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Location"
                          value={s.location}
                          onChange={(e) => {
                            const next = [...sites];
                            next[idx].location = e.target.value;
                            setSites(next);
                          }}
                          className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Contact Person"
                          value={s.contact_person}
                          onChange={(e) => {
                            const next = [...sites];
                            next[idx].contact_person = e.target.value;
                            setSites(next);
                          }}
                          className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Phone"
                          value={s.contact_number}
                          onChange={(e) => {
                            const next = [...sites];
                            next[idx].contact_number = e.target.value;
                            setSites(next);
                          }}
                          className="rounded border border-slate-300 px-2 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.notes}</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => {
                const val = e.target.value;
                setNotes(val);
                applyLocalCategoryHint(title, val, clientName);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700">
              {t.common.cancel}
            </button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800">
              {saving ? '...' : t.common.save}
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};

/* -------------------- 3. COURT CASE ENTRY MODAL -------------------- */
export const CourtCaseEntryModal: React.FC<{
  lang: Language;
  open: boolean;
  companies: Company[];
  courtCases?: CourtCase[];
  legalSuggestions?: LegalSuggestion[];
  cloneFrom?: { courtCase: CourtCase; parties: CourtCaseParty[] } | null;
  excludeSaturday: boolean;
  holidays: Holiday[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}> = ({
  lang,
  open,
  companies,
  courtCases = [],
  legalSuggestions = [],
  cloneFrom = null,
  excludeSaturday,
  holidays,
  onClose,
  onSaved,
}) => {
  const t = useT(lang);
  const [customRefNo, setCustomRefNo] = useState('');
  const [overridePassword, setOverridePassword] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrNotice, setOcrNotice] = useState('');
  const [cloneBanner, setCloneBanner] = useState('');
  const [batchSavedMsg, setBatchSavedMsg] = useState('');
  const [casePrefix, setCasePrefix] = useState('CR');
  const [courtLevel, setCourtLevel] = useState<CourtLevel>('cmm');
  const [caseNo, setCaseNo] = useState('');
  const [multiCaseOpen, setMultiCaseOpen] = useState(false);
  const [extraCaseNos, setExtraCaseNos] = useState('');
  const [courtNo, setCourtNo] = useState('');
  const [thanaName, setThanaName] = useState('');
  const [thanaCaseNo, setThanaCaseNo] = useState('');
  const [thanaCaseDate, setThanaCaseDate] = useState(todayYmd());
  const [shortDetails, setShortDetails] = useState('');
  const [lifecycleStage, setLifecycleStage] = useState<LifecycleStage>('in_progress');
  const [docsReceiptDate, setDocsReceiptDate] = useState(todayYmd());
  const [entryDate, setEntryDate] = useState(todayYmd());
  const [nextHearingDate, setNextHearingDate] = useState('');
  const [initialHearingUpdate, setInitialHearingUpdate] = useState('');
  const [counselType, setCounselType] = useState<CounselDesignation>('Advocate');
  const [assignedPerson, setAssignedPerson] = useState('');
  const [assignedContact, setAssignedContact] = useState('');
  const [assistants, setAssistants] = useState<CourtCaseAssistant[]>([]);
  const [legalSections, setLegalSections] = useState<LegalSectionEntry[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [notes, setNotes] = useState('');
  const [badis, setBadis] = useState([{ party_name: '', contact_number: '', is_our_client: true }]);
  const [bibadis, setBibadis] = useState([{ party_name: '', contact_number: '', is_our_client: false }]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const keepOpenAfterSaveRef = useRef(false);
  const hadCloneRef = useRef(false);
  const caseNoInputRef = useRef<HTMLInputElement | null>(null);

  const resetCaseForm = () => {
    setCustomRefNo('');
    setOverridePassword('');
    setOcrNotice('');
    setCloneBanner('');
    setBatchSavedMsg('');
    setCasePrefix('CR');
    setCourtLevel('cmm');
    setCaseNo('');
    setMultiCaseOpen(false);
    setExtraCaseNos('');
    setCourtNo('');
    setThanaName('');
    setThanaCaseNo('');
    setThanaCaseDate(todayYmd());
    setLegalSections([]);
    setShortDetails('');
    setLifecycleStage('in_progress');
    setDocsReceiptDate(todayYmd());
    setEntryDate(todayYmd());
    setNextHearingDate('');
    setInitialHearingUpdate('');
    setCounselType('Advocate');
    setAssignedPerson('');
    setAssignedContact('');
    setAssistants([]);
    setCompanyId('');
    setNotes('');
    setBadis([{ party_name: '', contact_number: '', is_our_client: true }]);
    setBibadis([{ party_name: '', contact_number: '', is_our_client: false }]);
    setError('');
  };

  useEffect(() => {
    if (!open) return;
    if (cloneFrom?.courtCase) {
      const src = cloneFrom.courtCase;
      const srcParties = cloneFrom.parties || [];
      const srcStage: LifecycleStage =
        src.lifecycle_stage === 'upcoming' ? 'upcoming' : 'in_progress';
      const isThana = src.court_level === 'thana';
      const nextCaseNo = isThana ? '' : incrementCaseNumber(src.case_no || '');
      const nextThanaNo = isThana ? incrementCaseNumber(src.thana_case_no || src.case_no || '') : '';

      setCustomRefNo('');
      setOverridePassword('');
      setOcrNotice('');
      setBatchSavedMsg('');
      setError('');
      setMultiCaseOpen(false);
      setExtraCaseNos('');
      setCasePrefix(src.case_prefix || 'CR');
      setCourtLevel(((src.court_level as CourtLevel) || 'cmm'));
      setCaseNo(nextCaseNo);
      setCourtNo(src.court_no || '');
      setThanaName(src.thana_name || '');
      setThanaCaseNo(nextThanaNo);
      setThanaCaseDate(src.thana_case_date || todayYmd());
      setLegalSections(parseLegalSectionsJson(src.legal_sections_json));
      setShortDetails(src.short_details || '');
      setLifecycleStage(srcStage);
      setDocsReceiptDate(src.docs_receipt_date || todayYmd());
      setEntryDate(srcStage === 'upcoming' ? '' : src.entry_date || todayYmd());
      setNextHearingDate(src.next_hearing_date || '');
      setInitialHearingUpdate('');
      setCounselType(src.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate');
      setAssignedPerson(src.assigned_person || '');
      setAssignedContact(src.assigned_contact || '');
      setAssistants(parseCourtCaseSupport(src));
      setCompanyId(src.company_id ? String(src.company_id) : '');
      setNotes(src.notes || '');

      const srcBadis = srcParties
        .filter((p) => p.role === 'badi' && p.party_name.trim())
        .map((p) => ({
          party_name: p.party_name,
          contact_number: p.contact_number || '',
          is_our_client: p.is_our_client === 1,
        }));
      const srcBibadis = srcParties
        .filter((p) => p.role === 'bibadi' && p.party_name.trim())
        .map((p) => ({
          party_name: p.party_name,
          contact_number: p.contact_number || '',
          is_our_client: p.is_our_client === 1,
        }));
      setBadis(
        srcBadis.length > 0
          ? srcBadis
          : [{ party_name: '', contact_number: '', is_our_client: src.represented_side !== 'bibadi' }]
      );
      setBibadis(
        srcBibadis.length > 0
          ? srcBibadis
          : [{ party_name: '', contact_number: '', is_our_client: src.represented_side === 'bibadi' }]
      );

      const srcLabel = src.case_no || src.thana_case_no || src.ref_no;
      setCloneBanner(
        lang === 'bn'
          ? `${srcLabel} থেকে সব বাদী, বিবাদী, আদালত, ধারা ও আইনজীবী কপি হয়েছে। শুধু নতুন মামলা নম্বর পরিবর্তন করুন বা নিচে "+ একাধিক নম্বর" দিন।`
          : `Copied all parties, court, sections & advocate from ${srcLabel}. Update Case No. (or add multiple numbers) and save.`
      );
      hadCloneRef.current = true;
      setTimeout(() => {
        caseNoInputRef.current?.focus();
        caseNoInputRef.current?.select();
      }, 60);
    } else if (hadCloneRef.current) {
      resetCaseForm();
      hadCloneRef.current = false;
    }
  }, [open, cloneFrom, lang]);

  const formatWithPrefix = (raw: string) => {
    const clean = raw.trim();
    if (
      casePrefix &&
      casePrefix !== 'Custom' &&
      casePrefix !== 'Numeric' &&
      casePrefix !== 'Thana FIR' &&
      clean &&
      !clean.toLowerCase().startsWith(casePrefix.toLowerCase())
    ) {
      return `${casePrefix} ${clean}`;
    }
    return clean;
  };

  const batchCaseList = useMemo(() => {
    if (courtLevel === 'thana') {
      return expandBatchCaseNumbers(thanaCaseNo, multiCaseOpen ? extraCaseNos : '');
    }
    return expandBatchCaseNumbers(caseNo, multiCaseOpen ? extraCaseNos : '');
  }, [courtLevel, caseNo, thanaCaseNo, multiCaseOpen, extraCaseNos]);

  if (!open) return null;

  const handleOcrFileUpload = async (selectedFile: File | null) => {
    if (!selectedFile) return;
    setOcrLoading(true);
    setOcrNotice('');
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('target_scope', 'court_case');
      const res = await apiRequest<{ extracted: any }>('/api/ai/ocr-extract', {
        method: 'POST',
        formData: fd,
      });
      const ex = res.extracted || {};
      if (ex.caseNo) setCaseNo(ex.caseNo);
      if (ex.courtLevel) setCourtLevel(ex.courtLevel as CourtLevel);
      if (ex.courtNo) setCourtNo(ex.courtNo);
      if (ex.thanaName) setThanaName(ex.thanaName);
      if (ex.thanaCaseNo) setThanaCaseNo(ex.thanaCaseNo);
      if (ex.thanaCaseDate) setThanaCaseDate(ex.thanaCaseDate);
      if (ex.nextHearingDate) setNextHearingDate(ex.nextHearingDate);
      if (ex.summaryNotes) setShortDetails(ex.summaryNotes);
      if (Array.isArray(ex.badiNames) && ex.badiNames.length > 0) {
        setBadis(ex.badiNames.map((n: string, i: number) => ({ party_name: n, contact_number: '', is_our_client: i === 0 })));
      }
      if (Array.isArray(ex.bibadiNames) && ex.bibadiNames.length > 0) {
        setBibadis(ex.bibadiNames.map((n: string) => ({ party_name: n, contact_number: '', is_our_client: false })));
      }
      if (Array.isArray(ex.legalSections) && ex.legalSections.length > 0) {
        setLegalSections(ex.legalSections);
      }
      setOcrNotice(`AI extracted fields from "${selectedFile.name}". Review and complete required items below.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI OCR failed.');
    } finally {
      setOcrLoading(false);
    }
  };

  const effectiveStage: LifecycleStage =
    lifecycleStage === 'upcoming' && entryDate.trim() ? 'in_progress' : lifecycleStage;
  const fullCaseNoPreview =
    casePrefix && casePrefix !== 'Thana FIR' && caseNo.trim() && !caseNo.trim().toLowerCase().startsWith(casePrefix.toLowerCase())
      ? `${casePrefix} ${caseNo.trim()}`
      : caseNo.trim();
  const caseRule = parseCaseYearRule(fullCaseNoPreview, {
    courtLevel,
    thanaCaseDate,
    allowEmpty: effectiveStage === 'upcoming',
  });
  const isPre2027Case = effectiveStage === 'in_progress' && caseRule.valid && !caseRule.isMandatory2027Plus;

  // Only Badi OR Bibadi can be Our Client (multiple within the same side allowed, never both sides combined)
  // Bibadi enters an existing case -> auto-default stage to in_progress
  const toggleBadiClient = (idx: number, checked: boolean) => {
    setBadis((prev) => prev.map((item, i) => (i === idx ? { ...item, is_our_client: checked } : item)));
    if (checked) {
      setBibadis((prev) => prev.map((item) => ({ ...item, is_our_client: false })));
    }
  };

  const toggleBibadiClient = (idx: number, checked: boolean) => {
    setBibadis((prev) => prev.map((item, i) => (i === idx ? { ...item, is_our_client: checked } : item)));
    if (checked) {
      setBadis((prev) => prev.map((item) => ({ ...item, is_our_client: false })));
      if (lifecycleStage === 'upcoming') {
        setLifecycleStage('in_progress');
        if (!entryDate) setEntryDate(todayYmd());
      }
    }
  };

  const selectedBadiClients = badis.filter((b) => b.is_our_client);
  const selectedBibadiClients = bibadis.filter((b) => b.is_our_client);
  const derivedSide: 'badi' | 'bibadi' = selectedBibadiClients.length > 0 ? 'bibadi' : 'badi';
  const derivedClientNames = (derivedSide === 'bibadi' ? selectedBibadiClients : selectedBadiClients)
    .map((x) => x.party_name.trim())
    .filter(Boolean)
    .join(', ');

  const handleStageChange = (next: LifecycleStage) => {
    setLifecycleStage(next);
    if (next === 'upcoming') {
      setEntryDate('');
      if (!docsReceiptDate) setDocsReceiptDate(todayYmd());
    } else if (next === 'in_progress' && !entryDate) {
      setEntryDate(todayYmd());
    }
  };

  const handlePrefixChange = (nextPrefix: string, suggestedForum?: string) => {
    setCasePrefix(nextPrefix);
    if (suggestedForum) setCourtLevel(suggestedForum);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const keepOpen = keepOpenAfterSaveRef.current;
    keepOpenAfterSaveRef.current = false;
    setError('');
    setBatchSavedMsg('');

    const parties = [
      ...badis
        .filter((b) => b.party_name.trim())
        .map((b) => ({
          role: 'badi' as const,
          ...b,
          is_our_client: derivedSide === 'badi' ? b.is_our_client : false,
        })),
      ...bibadis
        .filter((b) => b.party_name.trim())
        .map((b) => ({
          role: 'bibadi' as const,
          ...b,
          is_our_client: derivedSide === 'bibadi' ? b.is_our_client : false,
        })),
    ];

    const isThana = courtLevel === 'thana';
    const caseNumbersToCreate =
      effectiveStage === 'upcoming' ? [''] : batchCaseList.length > 0 ? batchCaseList : [isThana ? thanaCaseNo.trim() : caseNo.trim()];

    if (effectiveStage === 'upcoming') {
      if (parties.length === 0) {
        setError(
          lang === 'bn'
            ? 'ডকুমেন্ট গ্রহণ (Upcoming) পর্যায়ে অন্তত বাদী বা মক্কেলের নাম লিখুন।'
            : 'For Upcoming (Documents Receipt), please enter Our Client / Party Name.'
        );
        return;
      }
    } else if (effectiveStage === 'in_progress') {
      if (isThana) {
        if (!thanaName.trim() || caseNumbersToCreate.every((n) => !n.trim())) {
          setError('Thana Name and Thana Mamla No are required for a Thana FIR case.');
          return;
        }
      } else {
        if (caseNumbersToCreate.every((n) => !n.trim()) || !courtNo.trim()) {
          setError('Case No and Court No are required for an In Progress case.');
          return;
        }
        // Validate every single case number in the batch before creating any record
        for (const rawItem of caseNumbersToCreate) {
          const itemRule = parseCaseYearRule(formatWithPrefix(rawItem), {
            courtLevel,
            thanaCaseDate,
            allowEmpty: false,
          });
          if (!itemRule.valid) {
            setError(`${t.courtCase.invalidCaseFormat} (${rawItem})`);
            return;
          }
          if (itemRule.isMandatory2027Plus && !entryDate.trim()) {
            setError(t.courtCase.rule2027Plus);
            return;
          }
        }
      }
      if (legalSections.length === 0) {
        setError(t.courtCase.sectionsRequiredHint);
        return;
      }
      if (!assignedPerson.trim()) {
        setError(t.courtCase.counselRequiredForInProgress);
        return;
      }
    }

    const isBatch = effectiveStage !== 'upcoming' && caseNumbersToCreate.length > 1;
    setSaving(true);
    const savedLabels: string[] = [];
    const failedItems: string[] = [];
    let lastError = '';

    try {
      for (let i = 0; i < caseNumbersToCreate.length; i++) {
        const rawNo = caseNumbersToCreate[i];
        try {
          await apiRequest('/api/court-cases', {
            method: 'POST',
            body: {
              ref_no: !isBatch && customRefNo.trim() ? customRefNo.trim() : undefined,
              password: !isBatch && overridePassword ? overridePassword : undefined,
              case_prefix: effectiveStage === 'upcoming' ? '' : casePrefix,
              case_no: effectiveStage === 'upcoming' ? '' : isThana ? '' : rawNo,
              court_level: effectiveStage === 'upcoming' ? '' : courtLevel,
              court_no: effectiveStage === 'upcoming' ? '' : courtNo,
              thana_name: effectiveStage === 'upcoming' ? '' : thanaName,
              thana_case_no: effectiveStage === 'upcoming' ? '' : isThana ? rawNo : '',
              thana_case_date: effectiveStage === 'upcoming' ? '' : thanaCaseDate,
              legal_sections: effectiveStage === 'upcoming' ? [] : legalSections,
              short_details: shortDetails,
              lifecycle_stage: effectiveStage,
              represented_side: derivedSide,
              represented_party_names: derivedClientNames,
              docs_receipt_date: docsReceiptDate,
              entry_date: entryDate,
              next_hearing_date: effectiveStage === 'upcoming' ? '' : nextHearingDate,
              initial_hearing_update: effectiveStage === 'upcoming' ? '' : initialHearingUpdate,
              counsel_type: counselType,
              assigned_person: assignedPerson,
              assigned_contact: assignedContact,
              assistants,
              company_id: companyId ? Number(companyId) : null,
              notes,
              parties,
            },
          });
          savedLabels.push(isThana ? rawNo : formatWithPrefix(rawNo));
        } catch (itemErr) {
          failedItems.push(rawNo);
          lastError = itemErr instanceof Error ? itemErr.message : 'Failed to register court case';
        }
      }

      if (savedLabels.length > 0) {
        await onSaved();
      }

      if (failedItems.length > 0) {
        // Keep failed items so the user can fix & retry without re-typing anything
        if (isThana) {
          setThanaCaseNo(failedItems[0]);
        } else {
          setCaseNo(failedItems[0]);
        }
        if (failedItems.length > 1) {
          setMultiCaseOpen(true);
          setExtraCaseNos(failedItems.slice(1).join(', '));
        } else {
          setExtraCaseNos('');
        }
        setError(
          savedLabels.length > 0
            ? `Saved ${savedLabels.length} case(s) (${savedLabels.join(', ')}), but failed on ${failedItems.join(', ')}: ${lastError}`
            : lastError
        );
        return;
      }

      if (keepOpen) {
        const lastRaw = caseNumbersToCreate[caseNumbersToCreate.length - 1] || '';
        const suggestedNext = incrementCaseNumber(lastRaw);
        setCustomRefNo('');
        setOverridePassword('');
        setCloneBanner('');
        setExtraCaseNos('');
        setMultiCaseOpen(false);
        if (isThana) {
          setThanaCaseNo(suggestedNext);
        } else {
          setCaseNo(suggestedNext);
        }
        const savedSummary =
          savedLabels.length > 1
            ? `${savedLabels.length} cases (${savedLabels.join(', ')})`
            : savedLabels[0] || 'Case';
        setBatchSavedMsg(
          lang === 'bn'
            ? `সেভ হয়েছে: ${savedSummary}! একই বাদী-বিবাদী ও আদালত রেখে পরের নম্বর (${suggestedNext || 'নতুন নম্বর'}) প্রস্তুত করা হয়েছে।`
            : `Saved ${savedSummary}! Same parties, court, sections & advocate kept — ready for next case (${suggestedNext || 'enter next no.'}).`
        );
        setTimeout(() => {
          caseNoInputRef.current?.focus();
          caseNoInputRef.current?.select();
        }, 50);
        return;
      }

      resetCaseForm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register court case');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop open={open} onClose={onClose} disabled={saving}>
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{t.quickActions.courtCaseEntry}</h3>
            <p className="text-[11px] text-slate-500">{t.courtCase.refNo}: {t.common.autoGeneratedOnSave}</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100">
              {ocrLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSearch className="h-3.5 w-3.5" />}
              {ocrLoading ? 'Scanning...' : 'AI Auto-Fill from FIR/Order'}
              <input
                type="file"
                accept="application/pdf,image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  void handleOcrFileUpload(f);
                  e.target.value = '';
                }}
              />
            </label>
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
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6 pt-4">
          {cloneBanner && (
            <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              <Copy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700" />
              <span>{cloneBanner}</span>
            </div>
          )}
          {batchSavedMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
              <span>{batchSavedMsg}</span>
            </div>
          )}
          {ocrNotice && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
              {ocrNotice}
            </div>
          )}
          <ProtectedOverrideInput
            label="Internal Case Ref No (Auto REF-YYMM-XXX)"
            value={customRefNo}
            onChange={setCustomRefNo}
            placeholder="Auto-generated on save (unlock to customize)"
            verifiedPassword={overridePassword}
            onPasswordVerified={setOverridePassword}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.lifecycle.stage}</label>
              <select
                value={effectiveStage}
                onChange={(e) => handleStageChange(e.target.value as LifecycleStage)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium"
              >
                {derivedSide !== 'bibadi' && (
                  <option value="upcoming">{t.lifecycle.upcoming} ({t.courtCase.docsReceiptDate})</option>
                )}
                <option value="in_progress">{t.lifecycle.in_progress}</option>
              </select>
            </div>
            {effectiveStage === 'in_progress' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">{t.courtCase.casePrefix}</label>
                  <CasePrefixSelector
                    lang={lang}
                    value={casePrefix}
                    legalSuggestions={legalSuggestions}
                    onChange={handlePrefixChange}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">{t.courtCase.courtForumLabel}</label>
                  <CourtForumSelector
                    lang={lang}
                    value={courtLevel}
                    legalSuggestions={legalSuggestions}
                    onChange={(val) => setCourtLevel(val as CourtLevel)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}
          </div>

          {effectiveStage === 'upcoming' ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              {t.courtCase.upcomingNoCaseNoBanner}
            </div>
          ) : (
            <>
              {courtLevel === 'thana' ? (
                <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">{t.courtCase.thanaName} *</label>
                      <input
                        type="text"
                        required
                        value={thanaName}
                        onChange={(e) => setThanaName(e.target.value)}
                        placeholder="e.g., Uttara West Thana"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-slate-700">{t.courtCase.thanaCaseNo} *</label>
                        <button
                          type="button"
                          onClick={() => setMultiCaseOpen((prev) => !prev)}
                          className="text-[11px] font-semibold text-blue-700 hover:underline whitespace-nowrap"
                        >
                          {multiCaseOpen
                            ? lang === 'bn'
                              ? 'একটি নম্বর'
                              : 'Single'
                            : lang === 'bn'
                              ? '+ একাধিক নম্বর'
                              : '+ Multiple Nos.'}
                        </button>
                      </div>
                      <input
                        ref={caseNoInputRef}
                        type="text"
                        required
                        value={thanaCaseNo}
                        onChange={(e) => setThanaCaseNo(e.target.value)}
                        placeholder="e.g., Mamla No 1"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {t.courtCase.thanaCaseDate} ({formatDateDMY(thanaCaseDate)})
                      </label>
                      <input
                        type="date"
                        value={thanaCaseDate}
                        onChange={(e) => setThanaCaseDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular"
                      />
                    </div>
                  </div>
                  {multiCaseOpen && (
                    <div className="rounded-lg border border-blue-200 bg-white p-2.5 space-y-1.5">
                      <label className="block text-[11px] font-semibold text-slate-700">
                        {lang === 'bn'
                          ? 'একই বাদী-বিবাদী ও থানার আরও মামলার নম্বর (কমা দিয়ে লিখুন, যেমন: 2, 3 বা 2-4)'
                          : 'Additional Thana Mamla Nos. (same parties & details — e.g., 2, 3 or 2-4)'}
                      </label>
                      <input
                        type="text"
                        value={extraCaseNos}
                        onChange={(e) => setExtraCaseNos(e.target.value)}
                        placeholder="e.g., 2, 3  or  2-4"
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono-tabular"
                      />
                      {batchCaseList.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-blue-900">
                          <span className="font-semibold">
                            {lang === 'bn'
                              ? `মোট ${batchCaseList.length}টি আলাদা মামলা তৈরি হবে:`
                              : `Will create ${batchCaseList.length} separate cases:`}
                          </span>
                          {batchCaseList.map((n) => (
                            <span
                              key={n}
                              className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono-tabular font-semibold"
                            >
                              {n}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-slate-700">
                          {t.courtCase.caseNo} *
                          {casePrefix ? ` (Prefix: ${casePrefix})` : ''}
                        </label>
                        <button
                          type="button"
                          onClick={() => setMultiCaseOpen((prev) => !prev)}
                          className="text-[11px] font-semibold text-blue-700 hover:underline whitespace-nowrap"
                        >
                          {multiCaseOpen
                            ? lang === 'bn'
                              ? 'একটি নম্বর'
                              : 'Single'
                            : lang === 'bn'
                              ? '+ একাধিক নম্বর'
                              : '+ Multiple (e.g. 18, 19)'}
                        </button>
                      </div>
                      <input
                        ref={caseNoInputRef}
                        type="text"
                        required
                        value={caseNo}
                        onChange={(e) => setCaseNo(e.target.value)}
                        placeholder={casePrefix ? `17/2026 -> ${casePrefix} 17/2026` : 'CR 17/2026 or 17/2027'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        {t.courtCase.courtNo} *
                      </label>
                      <CourtNoInputWithMemory
                        id="entry-court-no-suggestions"
                        value={courtNo}
                        courtForum={courtLevel}
                        legalSuggestions={legalSuggestions}
                        courtCases={courtCases}
                        required
                        onChange={setCourtNo}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  {multiCaseOpen && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-1.5">
                      <label className="block text-xs font-semibold text-blue-950">
                        {lang === 'bn'
                          ? 'একই বাদী-বিবাদী, আদালত, ধারা ও আইনজীবীতে আরও মামলা নম্বর (কমা দিয়ে লিখুন)'
                          : 'Additional Case Numbers (same parties, court, sections & advocate)'}
                      </label>
                      <input
                        type="text"
                        value={extraCaseNos}
                        onChange={(e) => setExtraCaseNos(e.target.value)}
                        placeholder="e.g., 18, 19, 20  or  18-20  or  18/2026, 19/2026"
                        className="w-full rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-mono-tabular"
                      />
                      <p className="text-[11px] text-slate-600">
                        {lang === 'bn'
                          ? 'শুধু সংখ্যা (যেমন 18, 19) লিখলেই প্রথম মামলার Prefix ও সাল অটো বসে যাবে।'
                          : 'Type just serial numbers (e.g. 18, 19) and the prefix & year from your first Case No. apply automatically.'}
                      </p>
                      {batchCaseList.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-blue-900">
                          <span className="font-semibold">
                            {lang === 'bn'
                              ? `মোট ${batchCaseList.length}টি আলাদা মামলা তৈরি হবে:`
                              : `Will create ${batchCaseList.length} separate cases:`}
                          </span>
                          {batchCaseList.map((n) => (
                            <span
                              key={n}
                              className="rounded border border-blue-300 bg-white px-2 py-0.5 font-mono-tabular font-semibold"
                            >
                              {formatWithPrefix(n)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <LegalSectionPicker
                lang={lang}
                selected={legalSections}
                legalSuggestions={legalSuggestions}
                required
                onChange={setLegalSections}
              />

              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  caseNo.trim() && !caseRule.valid
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : isPre2027Case
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : 'border-blue-200 bg-blue-50 text-blue-900'
                }`}
              >
                {caseNo.trim() && !caseRule.valid
                  ? t.courtCase.invalidCaseFormat
                  : isPre2027Case
                    ? t.courtCase.pre2027HearingHint
                    : t.courtCase.inProgressFirstHearingHint}
              </div>
            </>
          )}

          {/* Multiple Badi & Bibadi rows with single-side Our Client mutual exclusion */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">{t.courtCase.ourClientOnlyOneSideHint}</span>
              <span className="font-semibold text-blue-800">
                {t.courtCase.ourClient}:{' '}
                {selectedBadiClients.length === 0 && selectedBibadiClients.length === 0
                  ? 'Not marked yet'
                  : `${derivedSide === 'badi' ? t.courtCase.badi : t.courtCase.bibadi}${derivedClientNames ? ` (${derivedClientNames})` : ''}`}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">{t.courtCase.badiList}</span>
                  <button
                    type="button"
                    onClick={() => setBadis([...badis, { party_name: '', contact_number: '', is_our_client: false }])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> {t.courtCase.addBadi}
                  </button>
                </div>
                {badis.map((b, idx) => (
                  <div key={idx} className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        placeholder={`Badi #${idx + 1} Name`}
                        value={b.party_name}
                        onChange={(e) => {
                          const next = [...badis];
                          next[idx].party_name = e.target.value;
                          setBadis(next);
                        }}
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      {badis.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setBadis(badis.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        placeholder="Phone"
                        value={b.contact_number}
                        onChange={(e) => {
                          const next = [...badis];
                          next[idx].contact_number = e.target.value;
                          setBadis(next);
                        }}
                        className="w-1/2 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                      />
                      <label className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={b.is_our_client}
                          onChange={(e) => toggleBadiClient(idx, e.target.checked)}
                        />
                        {t.courtCase.ourClient}
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">{t.courtCase.bibadiList}</span>
                  <button
                    type="button"
                    onClick={() => setBibadis([...bibadis, { party_name: '', contact_number: '', is_our_client: false }])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> {t.courtCase.addBibadi}
                  </button>
                </div>
                {bibadis.map((b, idx) => (
                  <div key={idx} className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        placeholder={`Bibadi #${idx + 1} Name`}
                        value={b.party_name}
                        onChange={(e) => {
                          const next = [...bibadis];
                          next[idx].party_name = e.target.value;
                          setBibadis(next);
                        }}
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      {bibadis.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setBibadis(bibadis.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        placeholder="Phone"
                        value={b.contact_number}
                        onChange={(e) => {
                          const next = [...bibadis];
                          next[idx].contact_number = e.target.value;
                          setBibadis(next);
                        }}
                        className="w-1/2 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                      />
                      <label className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={b.is_our_client}
                          onChange={(e) => toggleBibadiClient(idx, e.target.checked)}
                        />
                        {t.courtCase.ourClient}
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Optional Short Details about Case + Link Company */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-800">
                  {t.courtCase.shortDetails} ({t.common.optional})
                </label>
                <textarea
                  rows={2}
                  value={shortDetails}
                  onChange={(e) => setShortDetails(e.target.value)}
                  placeholder="Brief summary of the dispute, section, property, or claim..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Our Company (Only if our own entity)
                </label>
                <select
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">-- External Client (None) --</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.company_code} — {c.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10px] text-slate-500">
                  Leave blank for external client cases.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.courtCase.docsReceiptDate} ({t.common.optional})
              </label>
              <input
                type="date"
                value={docsReceiptDate}
                onChange={(e) => setDocsReceiptDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.courtCase.entryDate}{' '}
                {effectiveStage === 'in_progress' && !isPre2027Case ? '*' : `(${t.common.optional})`}
              </label>
              <input
                type="date"
                required={effectiveStage === 'in_progress' && !isPre2027Case}
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
              />
              {lifecycleStage === 'upcoming' && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Leave empty while receiving documents; setting this date switches status to In Progress.
                </p>
              )}
            </div>
          </div>

          {effectiveStage === 'in_progress' && isPre2027Case && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.courtCase.nextHearingDate} ({t.common.optional})
                  </label>
                  <input
                    type="date"
                    value={nextHearingDate}
                    onChange={(e) => setNextHearingDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Latest Hearing Note ({t.common.optional})
                  </label>
                  <input
                    type="text"
                    value={initialHearingUpdate}
                    onChange={(e) => setInitialHearingUpdate(e.target.value)}
                    placeholder="Optional note on current stage"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              {nextHearingDate && (
                <WorkingDayAlert
                  lang={lang}
                  date={nextHearingDate}
                  excludeSaturday={excludeSaturday}
                  holidays={holidays}
                  onSnap={setNextHearingDate}
                />
              )}
            </div>
          )}

          {effectiveStage === 'in_progress' && !isPre2027Case && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                1st Hearing / Filing Note ({t.common.optional})
              </label>
              <input
                type="text"
                value={initialHearingUpdate}
                onChange={(e) => setInitialHearingUpdate(e.target.value)}
                placeholder="Optional note — 1st hearing is auto-recorded for Case Entry Date; Next Hearing Date updated 2–3 working days later"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          )}

          <CounselSupportEditor
            lang={lang}
            counselType={counselType}
            counselName={assignedPerson}
            counselContact={assignedContact}
            assistants={assistants}
            courtCases={courtCases}
            counselRequired={effectiveStage === 'in_progress'}
            onChangeCounselType={setCounselType}
            onChangeCounselName={setAssignedPerson}
            onChangeCounselContact={setAssignedContact}
            onChangeAssistants={setAssistants}
          />

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.notes}</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {t.common.cancel}
            </button>
            {effectiveStage !== 'upcoming' && (
              <button
                type="submit"
                disabled={saving}
                onClick={() => {
                  keepOpenAfterSaveRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
              >
                <Copy className="h-3.5 w-3.5" />
                {saving
                  ? '...'
                  : lang === 'bn'
                    ? 'সেভ করে পরেরটি লিখুন'
                    : 'Save & Add Same-Party Case'}
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              onClick={() => {
                keepOpenAfterSaveRef.current = false;
              }}
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {saving
                ? '...'
                : effectiveStage !== 'upcoming' && batchCaseList.length > 1
                  ? lang === 'bn'
                    ? `সবগুলো সেভ করুন (${batchCaseList.length}টি)`
                    : `Save All (${batchCaseList.length} Cases)`
                  : t.common.save}
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};
