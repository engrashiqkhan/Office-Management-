import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CalendarArrowUp,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  ExternalLink,
  FolderKanban,
  Mail,
  MessageCircle,
  Plus,
  Scale,
  Search,
  Sun,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  formatDateDMY,
  getCompanyComplianceAlerts,
  getHearingAlertLevel,
  getNiActUrgentAlert,
  snapToNextWorkingDay,
  todayYmd,
} from '../lib/dateUtils';
import {
  formatProjectCategoryLabel,
  isComplianceProjectCategory,
  isSolarCategory,
} from '../lib/projectCategories';
import {
  buildComplianceWhatsAppMessage,
  buildCourtCaseWhatsAppMessage,
  buildProjectWhatsAppMessage,
  openWhatsAppChat,
} from '../lib/whatsapp';
import { useT } from '../i18n/translations';
import type { BootstrapPayload, Company, CourtCase, DocumentRecord, InstantTask, Language, Project } from '../types/office';

type WorkTab = 'urgent' | 'all' | 'cases' | 'projects' | 'instant' | 'companies';

interface DashboardOverviewProps {
  lang: Language;
  data: BootstrapPayload;
  onQuickInstant: () => void;
  onQuickProject: () => void;
  onQuickClientComplianceProject?: () => void;
  onQuickCourtCase: () => void;
  onOpenCase: (caseId: number) => void;
  onOpenProject: (projectId: number) => void;
  onOpenCompany: (companyId: number) => void;
  onOpenDayClose: () => void;
  onOpenSolarDashboard?: () => void;
  onOpenWhatsApp?: () => void;
  onOpenEmail?: (opts: {
    to?: string;
    subject: string;
    body: string;
    documents?: DocumentRecord[];
    reportUrl?: { url: string; filename: string; mimeType: string } | null;
  }) => void;
  onRequirePassword?: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh?: () => Promise<void>;
}

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  lang,
  data,
  onQuickInstant,
  onQuickProject,
  onQuickClientComplianceProject,
  onQuickCourtCase,
  onOpenCase,
  onOpenProject,
  onOpenCompany,
  onOpenDayClose,
  onOpenSolarDashboard,
  onOpenWhatsApp,
  onOpenEmail,
  onRequirePassword,
  onRefresh,
}) => {
  const t = useT(lang);
  const today = todayYmd();
  const nextWorking = snapToNextWorkingDay(today, data.settings.excludeSaturday, data.holidays, false);

  const [tab, setTab] = useState<WorkTab>('urgent');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Inline Instant Task update state
  const [activeInstantId, setActiveInstantId] = useState<number | null>(null);
  const [instantOutcome, setInstantOutcome] = useState<'carried_forward' | 'in_progress' | 'completed'>('carried_forward');
  const [instantFindings, setInstantFindings] = useState('');
  const [instantNextStep, setInstantNextStep] = useState('');
  const [instantConcernDate, setInstantConcernDate] = useState(nextWorking);

  // Inline Project task progress state
  const [activeProjectTaskKey, setActiveProjectTaskKey] = useState<{ projectId: number; taskId: number } | null>(null);
  const [projLogNote, setProjLogNote] = useState('');
  const [projLogOutcome, setProjLogOutcome] = useState<'partial' | 'completed' | 'blocked'>('partial');
  const [projHandoverTo, setProjHandoverTo] = useState('');
  const [projHandoverContact, setProjHandoverContact] = useState('');
  const [projFollowupFeedback, setProjFollowupFeedback] = useState('');

  // Inline Court Case next hearing date state
  const [editingHearingCaseId, setEditingHearingCaseId] = useState<number | null>(null);
  const [hearingDateDraft, setHearingDateDraft] = useState('');

  const showNotice = (kind: 'ok' | 'err', text: string) => {
    setInlineNotice({ kind, text });
    setTimeout(() => setInlineNotice((prev) => (prev?.text === text ? null : prev)), 4000);
  };

  const [morningAlerts, setMorningAlerts] = useState<{
    pendingSolarSurveys: Array<{
      building_id: number;
      project_id: number;
      site_id: number;
      building_name: string;
      revision_note: string;
      project_title: string;
      site_name: string | null;
    }>;
    tinShedFlags: Array<{
      building_id: number;
      project_id: number;
      site_id: number;
      building_name: string;
      roof_type: string;
      project_title: string;
      site_name: string | null;
    }>;
    solarProjectsSummary: { pendingSurveyCount: number; tinShedCount: number };
  } | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<any>('/api/alerts/morning')
      .then((res) => {
        if (active && res && res.solarProjectsSummary) {
          setMorningAlerts(res);
        }
      })
      .catch(() => {
        // silent fallback if endpoint unreachable
      });
    return () => {
      active = false;
    };
  }, [data.projects.length, data.courtCases.length]);

  const activeCases = useMemo(
    () =>
      data.courtCases
        .filter((c) => {
          const stage = c.lifecycle_stage || (c.status === 'disposed' ? 'completed' : 'in_progress');
          return stage === 'upcoming' || stage === 'in_progress';
        })
        .map((c) => ({ c, level: getHearingAlertLevel(c), niAlert: getNiActUrgentAlert(c) }))
        .sort((a, b) => {
          const rank: Record<string, number> = {
            overdue: 0,
            today: 1,
            urgent_3d: 2,
            soon_7d: 3,
            missing_date: 4,
            normal: 5,
          };
          const aRank = a.niAlert?.severity === 'critical' ? -1 : (rank[a.level] ?? 9);
          const bRank = b.niAlert?.severity === 'critical' ? -1 : (rank[b.level] ?? 9);
          const diff = aRank - bRank;
          if (diff !== 0) return diff;
          return (a.c.next_hearing_date || '9999-12-31').localeCompare(b.c.next_hearing_date || '9999-12-31');
        }),
    [data.courtCases]
  );

  const urgentCases = useMemo(() => activeCases.filter((x) => x.level !== 'normal' || Boolean(x.niAlert)), [activeCases]);
  const complianceAlerts = useMemo(() => getCompanyComplianceAlerts(data.companies), [data.companies]);

  const activeProjects = useMemo(
    () =>
      data.projects
        .filter((p) => {
          const stage = p.lifecycle_stage || (p.status === 'completed' ? 'completed' : 'in_progress');
          return stage === 'upcoming' || stage === 'in_progress';
        })
        .sort((a, b) => {
          const pRank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
          const diff = (pRank[a.priority] ?? 3) - (pRank[b.priority] ?? 3);
          if (diff !== 0) return diff;
          return (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31');
        }),
    [data.projects]
  );

  const openInstant = useMemo(
    () =>
      data.instantTasks
        .filter((i) => i.status !== 'completed')
        .sort((a, b) => {
          const pRank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
          const diff = (pRank[a.priority] ?? 3) - (pRank[b.priority] ?? 3);
          if (diff !== 0) return diff;
          return (a.carry_forward_date || a.work_date || '').localeCompare(b.carry_forward_date || b.work_date || '');
        }),
    [data.instantTasks]
  );

  const q = search.trim().toLowerCase();

  const matchesCase = (c: CourtCase) =>
    !q ||
    [c.case_no, c.thana_case_no, c.ref_no, c.case_name, c.court_no, c.assigned_person, c.represented_party_names]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));

  const matchesProject = (p: Project) =>
    !q ||
    [p.project_code, p.short_code, p.title, p.client_name, p.category, p.solar_type]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));

  const matchesInstant = (it: InstantTask) => {
    if (!q) return true;
    const lc = it.linked_type === 'court_case' && it.linked_id ? data.courtCases.find((c) => c.id === it.linked_id) : null;
    const lp = it.linked_type === 'project' && it.linked_id ? data.projects.find((p) => p.id === it.linked_id) : null;
    return [it.title, it.findings, it.next_step, it.notes, lc?.case_no, lc?.case_name, lp?.project_code, lp?.title]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  };

  const matchesCompany = (co: Company) =>
    !q ||
    [co.company_code, co.name, co.proprietor_name, co.contact_person, co.registration_no]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));

  const filteredCases = useMemo(() => {
    const base = tab === 'urgent' ? urgentCases : activeCases;
    return base.filter(({ c }) => matchesCase(c));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, urgentCases, activeCases, q]);

  const filteredProjects = useMemo(() => {
    const base =
      tab === 'urgent'
        ? activeProjects.filter(
            (p) => p.priority === 'High' || (p.due_date && p.due_date <= nextWorking)
          )
        : activeProjects;
    return base.filter(matchesProject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, activeProjects, q, nextWorking]);

  const filteredInstant = useMemo(() => openInstant.filter(matchesInstant), [openInstant, q, data.courtCases, data.projects]);

  const filteredCompanies = useMemo(() => {
    if (tab === 'urgent') {
      const alertIds = new Set(complianceAlerts.map((a) => a.companyId));
      return data.companies.filter((co) => alertIds.has(co.id) && matchesCompany(co));
    }
    return data.companies.filter(matchesCompany);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, data.companies, complianceAlerts, q]);

  const allActiveTotal = activeCases.length + activeProjects.length + openInstant.length + data.companies.length;
  const urgentTotal =
    urgentCases.length +
    activeProjects.filter((p) => p.priority === 'High' || (p.due_date && p.due_date <= nextWorking)).length +
    openInstant.length +
    complianceAlerts.length;

  // --- Inline Actions ---
  const handleInstantQuickDone = async (item: InstantTask) => {
    setBusyKey(`it-done-${item.id}`);
    try {
      await apiRequest(`/api/instant-tasks/${item.id}`, {
        method: 'PATCH',
        body: { status: 'completed' },
      });
      await onRefresh?.();
      showNotice('ok', `Completed: ${item.title}`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Failed to complete task');
    } finally {
      setBusyKey(null);
    }
  };

  const handleInstantUpdateSubmit = async (e: React.FormEvent, item: InstantTask) => {
    e.preventDefault();
    setBusyKey(`it-upd-${item.id}`);
    try {
      await apiRequest(`/api/instant-tasks/${item.id}/update`, {
        method: 'POST',
        body: {
          log_date: today,
          findings: instantFindings,
          next_step: instantOutcome === 'completed' ? '' : instantNextStep,
          outcome: instantOutcome,
          next_concern_date: instantOutcome === 'completed' ? '' : instantConcernDate || nextWorking,
        },
      });
      setActiveInstantId(null);
      setInstantFindings('');
      setInstantNextStep('');
      await onRefresh?.();
      showNotice('ok', `Updated: ${item.title}`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Failed to save update');
    } finally {
      setBusyKey(null);
    }
  };

  const handleProjectProgressSubmit = async (e: React.FormEvent, projectId: number, taskId: number, taskTitle: string) => {
    e.preventDefault();
    setBusyKey(`pt-${taskId}`);
    const payload = {
      log_date: today,
      note: projLogNote,
      outcome: projLogOutcome,
      handover_to: projHandoverTo,
      handover_contact: projHandoverContact,
      followup_feedback: projFollowupFeedback,
    };
    try {
      await apiRequest(`/api/projects/${projectId}/tasks/${taskId}/progress`, {
        method: 'POST',
        body: payload,
      });
      setActiveProjectTaskKey(null);
      setProjLogNote('');
      setProjHandoverTo('');
      setProjHandoverContact('');
      setProjFollowupFeedback('');
      await onRefresh?.();
      showNotice('ok', `Progress logged: ${taskTitle}`);
    } catch (err: unknown) {
      const apiErr = err as { code?: string; message?: string };
      if (apiErr?.code === 'SEQUENCE_LOCKED' && onRequirePassword) {
        onRequirePassword('verify', `Override sequence lock to update "${taskTitle}"`, async (password) => {
          await apiRequest(`/api/projects/${projectId}/tasks/${taskId}/progress`, {
            method: 'POST',
            body: { ...payload, password },
          });
          setActiveProjectTaskKey(null);
          setProjLogNote('');
          await onRefresh?.();
          showNotice('ok', `Progress logged (override): ${taskTitle}`);
        });
      } else {
        showNotice('err', apiErr?.message || 'Failed to log progress');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCaseTaskDone = async (caseId: number, taskId: number, title: string) => {
    setBusyKey(`ct-${taskId}`);
    try {
      await apiRequest(`/api/court-cases/${caseId}/tasks/${taskId}`, {
        method: 'PATCH',
        body: { status: 'done' },
      });
      await onRefresh?.();
      showNotice('ok', `Court task completed: ${title}`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Failed to update court task');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveNextHearing = async (e: React.FormEvent, c: CourtCase) => {
    e.preventDefault();
    if (!hearingDateDraft) return;
    setBusyKey(`ch-${c.id}`);
    try {
      await apiRequest(`/api/court-cases/${c.id}/next-hearing`, {
        method: 'PATCH',
        body: { next_hearing_date: hearingDateDraft },
      });
      setEditingHearingCaseId(null);
      setHearingDateDraft('');
      await onRefresh?.();
      showNotice('ok', `Next hearing saved: ${c.case_no || c.ref_no}`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Failed to save hearing date');
    } finally {
      setBusyKey(null);
    }
  };

  const tabs: Array<{ id: WorkTab; label: string; count: number }> = [
    { id: 'urgent', label: lang === 'bn' ? 'আজ ও জরুরি' : 'Today & Urgent', count: urgentTotal },
    { id: 'all', label: lang === 'bn' ? 'সব সক্রিয় কাজ' : 'All Active Work', count: allActiveTotal },
    { id: 'cases', label: t.nav.courtCases, count: activeCases.length },
    { id: 'projects', label: t.nav.projects, count: activeProjects.length },
    { id: 'instant', label: t.nav.instantWork, count: openInstant.length },
    { id: 'companies', label: lang === 'bn' ? 'আমাদের কোম্পানি' : 'Our Companies', count: data.companies.length },
  ];

  const showCases = tab === 'urgent' || tab === 'all' || tab === 'cases';
  const showProjects = tab === 'urgent' || tab === 'all' || tab === 'projects';
  const showInstant = tab === 'urgent' || tab === 'all' || tab === 'instant';
  const showCompanies = tab === 'urgent' || tab === 'all' || tab === 'companies';

  return (
    <div className="space-y-5">
      {/* Top Daily Quick-Entry Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {lang === 'bn' ? 'দৈনিক কাজের ড্যাশবোর্ড ও সম্পূর্ণ তালিকা' : 'Daily Work Desk & Full Active List'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              {t.common.date}: <span className="font-mono-tabular font-medium text-slate-700">{formatDateDMY(today)}</span>
              <span className="mx-2 text-slate-300">·</span>
              {t.dayClose.nextWorkingDay}:{' '}
              <span className="font-mono-tabular font-medium text-slate-700">{formatDateDMY(nextWorking)}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenSolarDashboard && (
              <button
                type="button"
                onClick={onOpenSolarDashboard}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
              >
                <Sun className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                {lang === 'bn' ? 'সোলার ড্যাশবোর্ড' : 'Solar Dashboard'}
              </button>
            )}
            <button
              type="button"
              onClick={onQuickInstant}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              {t.quickActions.instantWork}
            </button>
            <button
              type="button"
              onClick={onQuickProject}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              {t.quickActions.projectEntry}
            </button>
            {onQuickClientComplianceProject && (
              <button
                type="button"
                onClick={onQuickClientComplianceProject}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 whitespace-nowrap"
              >
                <FolderKanban className="h-3.5 w-3.5 shrink-0" />
                {lang === 'bn' ? 'ক্লায়েন্ট কমপ্লায়েন্স প্রজেক্ট' : 'Client Compliance'}
              </button>
            )}
            <button
              type="button"
              onClick={onQuickCourtCase}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Scale className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              {t.quickActions.courtCaseEntry}
            </button>
            {onOpenWhatsApp && (
              <button
                type="button"
                onClick={onOpenWhatsApp}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 whitespace-nowrap"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                WhatsApp
              </button>
            )}
          </div>
        </div>

        {/* Clickable 4-column summary KPI strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => setTab('cases')}
            className={`rounded-lg border p-3 text-left transition-colors ${
              tab === 'cases' ? 'border-blue-400 bg-blue-50/70' : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-xs text-slate-500">{t.nav.courtCases}</div>
            <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{activeCases.length}</div>
            <div className="text-[11px] text-slate-500">{urgentCases.length} alerts</div>
          </button>
          <button
            type="button"
            onClick={() => setTab('projects')}
            className={`rounded-lg border p-3 text-left transition-colors ${
              tab === 'projects'
                ? 'border-emerald-400 bg-emerald-50/70'
                : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-xs text-slate-500">{t.nav.projects}</div>
            <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{activeProjects.length}</div>
            <div className="text-[11px] text-slate-500">
              {activeProjects.filter((p) => p.priority === 'High').length} High priority
            </div>
          </button>
          <button
            type="button"
            onClick={() => setTab('instant')}
            className={`rounded-lg border p-3 text-left transition-colors ${
              tab === 'instant'
                ? 'border-blue-400 bg-blue-50/70'
                : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-xs text-slate-500">{t.nav.instantWork}</div>
            <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{openInstant.length}</div>
            <div className="text-[11px] text-slate-500">Open daily items</div>
          </button>
          <button
            type="button"
            onClick={() => setTab('companies')}
            className={`rounded-lg border p-3 text-left transition-colors ${
              tab === 'companies'
                ? 'border-amber-400 bg-amber-50/70'
                : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-xs text-slate-500">{t.nav.compliance}</div>
            <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{data.companies.length}</div>
            <div className="text-[11px] text-slate-500">
              {complianceAlerts.length} reminders · {lang === 'bn' ? 'নিজস্ব' : 'Own only'}
            </div>
          </button>
        </div>

        {/* Unified Morning Alert & Solar Flags Strip */}
        {(() => {
          const pendingSurveys = morningAlerts?.pendingSolarSurveys || [];
          const tinCount = morningAlerts?.solarProjectsSummary?.tinShedCount || 0;
          const tinFlags = morningAlerts?.tinShedFlags || [];
          const urgentProjCount = activeProjects.filter(
            (p) => p.priority === 'High' || (p.due_date && p.due_date <= nextWorking)
          ).length;
          const hasAny =
            urgentCases.length > 0 ||
            complianceAlerts.length > 0 ||
            pendingSurveys.length > 0 ||
            tinCount > 0 ||
            urgentProjCount > 0;
          if (!hasAny) return null;

          const handleCopyBrief = async () => {
            const lines: string[] = [
              `*Office Management — Morning Brief (${formatDateDMY(today)})*`,
              '',
              `• Court Hearings / Urgent Cases: ${urgentCases.length}`,
            ];
            urgentCases.slice(0, 3).forEach(({ c }) => {
              lines.push(`  - ${c.case_no || c.ref_no}: ${c.case_name || c.short_details || '-'} (${formatDateDMY(c.next_hearing_date) || 'Pending'})`);
            });
            lines.push(`• Compliance Reminders: ${complianceAlerts.length}`);
            complianceAlerts.slice(0, 2).forEach((ca) => {
              lines.push(`  - ${ca.companyName}: ${ca.label}`);
            });
            lines.push(`• Pending Solar Surveys: ${pendingSurveys.length}`);
            pendingSurveys.slice(0, 3).forEach((ps) => {
              lines.push(`  - ${ps.project_title} / ${ps.building_name}`);
            });
            lines.push(`• Tin-Shed Structural Cert. Flags: ${tinCount}`);
            lines.push(`• High / Due Projects: ${urgentProjCount} | Open Instant Tasks: ${openInstant.length}`);
            lines.push('', '— Office Management');
            try {
              await navigator.clipboard.writeText(lines.join('\n'));
              setCopiedBrief(true);
              showNotice('ok', 'Morning WhatsApp brief copied to clipboard.');
              setTimeout(() => setCopiedBrief(false), 2500);
            } catch {
              showNotice('err', 'Clipboard access blocked by browser.');
            }
          };

          return (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700 mr-1">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    Morning Alerts:
                  </span>
                  {urgentCases.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTab('cases')}
                      className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-800 hover:bg-red-100"
                    >
                      <Scale className="h-3 w-3" /> {urgentCases.length} Hearings
                    </button>
                  )}
                  {complianceAlerts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTab('companies')}
                      className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100"
                    >
                      <Building2 className="h-3 w-3" /> {complianceAlerts.length} Compliance
                    </button>
                  )}
                  {pendingSurveys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenProject(pendingSurveys[0].project_id)}
                      className="inline-flex items-center gap-1 rounded border border-orange-200 bg-orange-50 px-2 py-0.5 font-medium text-orange-900 hover:bg-orange-100"
                      title={`Jump to ${pendingSurveys[0].project_title} (${pendingSurveys[0].building_name})`}
                    >
                      <Sun className="h-3 w-3" /> {pendingSurveys.length} Pending Surveys
                    </button>
                  )}
                  {tinCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (tinFlags[0]) onOpenProject(tinFlags[0].project_id);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2 py-0.5 font-medium text-teal-900 hover:bg-teal-100"
                      title="Tin Shed / Concrete + Tin buildings requiring structural certification"
                    >
                      <AlertTriangle className="h-3 w-3" /> {tinCount} Tin-Shed Cert.
                    </button>
                  )}
                  {urgentProjCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setTab('projects')}
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      <FolderKanban className="h-3 w-3" /> {urgentProjCount} Due/High Projects
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCopyBrief}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                >
                  {copiedBrief ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedBrief ? 'Copied!' : 'Copy WhatsApp Brief'}
                </button>
              </div>
            </div>
          );
        })()}
      </section>

      {inlineNotice && (
        <div
          className={`rounded-lg border px-4 py-2 text-xs font-medium ${
            inlineNotice.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {inlineNotice.text}
        </div>
      )}

      {/* Filter Tabs + Search Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 pb-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {tabs.map((tb) => (
              <button
                key={tb.id}
                type="button"
                onClick={() => setTab(tb.id)}
                className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  tab === tb.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tb.label} <span className="ml-1 font-mono-tabular opacity-75">({tb.count})</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 lg:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={lang === 'bn' ? 'কাজ, মামলা, প্রজেক্ট খুঁজুন...' : 'Search work, case no, client...'}
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-blue-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onOpenDayClose}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Calendar className="h-3.5 w-3.5 text-blue-700" />
              {t.nav.dayClose}
            </button>
          </div>
        </div>

        {/* 1. Open Instant Tasks — Full List + Inline Execution */}
        {showInstant && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Zap className="h-4 w-4 text-blue-700" />
                {t.instant.myTasksTitle} ({filteredInstant.length})
              </h2>
              <button type="button" onClick={onQuickInstant} className="text-xs font-semibold text-blue-700 hover:underline">
                + {t.quickActions.instantWork}
              </button>
            </div>

            {filteredInstant.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-xs text-slate-500">
                No matching open instant tasks.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {filteredInstant.map((it) => {
                  const linkedCase =
                    it.linked_type === 'court_case' && it.linked_id
                      ? data.courtCases.find((c) => c.id === it.linked_id)
                      : null;
                  const linkedProject =
                    it.linked_type === 'project' && it.linked_id
                      ? data.projects.find((p) => p.id === it.linked_id)
                      : null;
                  const isOpenForm = activeInstantId === it.id;
                  const contactPhone = linkedProject?.client_contact || linkedCase?.assigned_contact || '';
                  const waText = [
                    `*Task Update: ${it.title}*`,
                    linkedCase ? `Case: ${linkedCase.case_no || linkedCase.ref_no} (${linkedCase.case_name})` : '',
                    linkedProject ? `Project: [${linkedProject.short_code || linkedProject.project_code}] ${linkedProject.title}` : '',
                    it.findings ? `Findings: ${it.findings}` : '',
                    it.next_step ? `Next Step: ${it.next_step}` : '',
                    `Concern Date: ${formatDateDMY(it.carry_forward_date || it.work_date)}`,
                  ]
                    .filter(Boolean)
                    .join('\n');

                  return (
                    <div key={it.id} className="p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{it.title}</span>
                            <span
                              className={`text-[11px] font-semibold ${
                                it.priority === 'High'
                                  ? 'text-red-700'
                                  : it.priority === 'Medium'
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              · {it.priority}
                            </span>
                            {linkedCase && (
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-800">
                                Case {linkedCase.case_no || linkedCase.ref_no}
                              </span>
                            )}
                            {linkedProject && (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                                {linkedProject.short_code || linkedProject.project_code}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            Date:{' '}
                            <span className="font-mono-tabular font-medium text-slate-700">
                              {formatDateDMY(it.carry_forward_date || it.work_date)}
                            </span>
                            {it.next_step && <span className="ml-2 text-blue-800">· Next: {it.next_step}</span>}
                            {!it.next_step && it.findings && <span className="ml-2">· Output: {it.findings}</span>}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isOpenForm) {
                                setActiveInstantId(null);
                              } else {
                                setActiveInstantId(it.id);
                                setInstantOutcome('carried_forward');
                                setInstantFindings('');
                                setInstantNextStep(it.next_step || '');
                                setInstantConcernDate(it.carry_forward_date && it.carry_forward_date >= today ? it.carry_forward_date : nextWorking);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            <ClipboardList className="h-3.5 w-3.5" />
                            Update
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `it-done-${it.id}`}
                            onClick={() => handleInstantQuickDone(it)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Done
                          </button>
                          <button
                            type="button"
                            onClick={() => openWhatsAppChat({ phone: contactPhone, text: waText })}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                            title="Open WhatsApp"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            WA
                          </button>
                        </div>
                      </div>

                      {isOpenForm && (
                        <form
                          onSubmit={(e) => handleInstantUpdateSubmit(e, it)}
                          className="rounded-lg border border-blue-200 bg-slate-50 p-3 space-y-2.5"
                        >
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <select
                              value={instantOutcome}
                              onChange={(e) => setInstantOutcome(e.target.value as typeof instantOutcome)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="carried_forward">{t.instant.carriedForwardOutcome}</option>
                              <option value="in_progress">{t.instant.inProgressOutcome}</option>
                              <option value="completed">{t.instant.completedOutcome}</option>
                            </select>
                            <input
                              type="text"
                              required
                              value={instantFindings}
                              onChange={(e) => setInstantFindings(e.target.value)}
                              placeholder="Today's findings / output *"
                              className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          {instantOutcome !== 'completed' && (
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                              <input
                                type="text"
                                required
                                value={instantNextStep}
                                onChange={(e) => setInstantNextStep(e.target.value)}
                                placeholder="Next step *"
                                className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="date"
                                  value={instantConcernDate}
                                  onChange={(e) => setInstantConcernDate(e.target.value)}
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-tabular"
                                />
                                <button
                                  type="button"
                                  onClick={() => setInstantConcernDate(nextWorking)}
                                  title={t.instant.useNextWorkingDay}
                                  className="shrink-0 rounded border border-slate-300 bg-white p-1.5 text-blue-700 hover:bg-blue-50"
                                >
                                  <CalendarArrowUp className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveInstantId(null)}
                              className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="submit"
                              disabled={busyKey === `it-upd-${it.id}`}
                              className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800"
                            >
                              {busyKey === `it-upd-${it.id}` ? '...' : t.common.save}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 2. Court Cases — Full Active List + Inline Hearing Date & Next Task Execution */}
        {showCases && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Scale className="h-4 w-4 text-blue-700" />
                {tab === 'urgent' ? 'Urgent & Upcoming Hearings' : `All Active Court Cases`} ({filteredCases.length})
              </h2>
              <button type="button" onClick={onQuickCourtCase} className="text-xs font-semibold text-blue-700 hover:underline">
                + New Case
              </button>
            </div>

            {filteredCases.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-xs text-slate-500">
                {tab === 'urgent' ? 'No urgent hearings right now. Switch to "All Active Work" or "Court Cases" to view all cases.' : 'No matching court cases.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {filteredCases.map(({ c, level, niAlert }) => {
                  const nextTask = data.courtCaseTasks
                    .filter((tk) => tk.case_id === c.id && tk.status !== 'done' && tk.status !== 'collected')
                    .sort((a, b) => (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31'))[0];

                  const levelLabel =
                    level === 'overdue'
                      ? t.courtCase.alertOverdue
                      : level === 'today'
                        ? t.courtCase.alertToday
                        : level === 'urgent_3d'
                          ? t.courtCase.alert3Days
                          : level === 'soon_7d'
                            ? t.courtCase.alert7Days
                            : level === 'missing_date'
                              ? 'Set Date'
                              : 'Scheduled';
                  const colorClass =
                    level === 'overdue' || level === 'today' || level === 'urgent_3d'
                      ? 'text-red-700'
                      : level === 'soon_7d' || level === 'missing_date'
                        ? 'text-amber-700'
                        : 'text-slate-600';

                  const editingHearing = editingHearingCaseId === c.id;

                  return (
                    <div key={c.id} className="p-3.5 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular text-sm font-semibold text-slate-900">
                              {c.case_no || c.thana_case_no || c.ref_no}
                            </span>
                            <span className="text-sm font-medium text-slate-800">· {c.case_name}</span>
                            <span className={`text-xs font-semibold ${colorClass}`}>· {levelLabel}</span>
                            {niAlert && (
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                  niAlert.severity === 'critical'
                                    ? 'border-red-300 bg-red-50 text-red-800'
                                    : 'border-amber-300 bg-amber-50 text-amber-800'
                                }`}
                              >
                                {niAlert.label} ({niAlert.daysLeft < 0 ? `${Math.abs(niAlert.daysLeft)}d overdue` : `${niAlert.daysLeft}d left`})
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {c.ref_no} · {c.court_no || c.thana_name || '-'}
                            {c.assigned_person ? ` · ${c.assigned_person}` : ''}
                            <span className="mx-1.5 text-slate-300">·</span>
                            Next Hearing:{' '}
                            <span className="font-mono-tabular font-semibold text-slate-700">
                              {c.next_hearing_date ? formatDateDMY(c.next_hearing_date) : 'Pending'}
                            </span>
                          </div>
                          {nextTask && (
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-blue-900">
                              <span className="font-semibold">Next Task:</span> {nextTask.title}
                              <button
                                type="button"
                                disabled={busyKey === `ct-${nextTask.id}`}
                                onClick={() => handleCaseTaskDone(c.id, nextTask.id, nextTask.title)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <CheckCircle2 className="h-3 w-3" /> Done
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (editingHearing) {
                                setEditingHearingCaseId(null);
                              } else {
                                setEditingHearingCaseId(c.id);
                                setHearingDateDraft(c.next_hearing_date || nextWorking);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Calendar className="h-3.5 w-3.5 text-blue-700" />
                            Next Date
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppChat({
                                phone: c.assigned_contact,
                                text: buildCourtCaseWhatsAppMessage(c),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WA
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenCase(c.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Open
                          </button>
                        </div>
                      </div>

                      {editingHearing && (
                        <form
                          onSubmit={(e) => handleSaveNextHearing(e, c)}
                          className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-slate-50 p-2.5"
                        >
                          <span className="text-xs font-medium text-slate-700">Confirm Next Hearing Date:</span>
                          <input
                            type="date"
                            required
                            value={hearingDateDraft}
                            onChange={(e) => setHearingDateDraft(e.target.value)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono-tabular"
                          />
                          <button
                            type="submit"
                            disabled={busyKey === `ch-${c.id}`}
                            className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingHearingCaseId(null)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700"
                          >
                            Cancel
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 3. Projects (Including Client Compliance Projects) — Full List + Inline Progress Log */}
        {showProjects && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FolderKanban className="h-4 w-4 text-emerald-700" />
                {tab === 'urgent' ? 'High-Priority / Due Soon Projects' : 'All Active Projects (incl. Client Compliance)'} (
                {filteredProjects.length})
              </h2>
              <button type="button" onClick={onQuickProject} className="text-xs font-semibold text-blue-700 hover:underline">
                + New Project
              </button>
            </div>

            {filteredProjects.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-xs text-slate-500">
                No matching active projects.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {filteredProjects.map((p) => {
                  const nextTask = data.projectTasks
                    .filter((pt) => pt.project_id === p.id && pt.status !== 'completed')
                    .sort((a, b) => a.sequence_order - b.sequence_order)[0];
                  const isLogging =
                    activeProjectTaskKey?.projectId === p.id && activeProjectTaskKey?.taskId === nextTask?.id;
                  const isClientComp = isComplianceProjectCategory(p.category);
                  const isSolar = isSolarCategory(p.category);
                  const priorityColor =
                    p.priority === 'High' ? 'text-red-700' : p.priority === 'Medium' ? 'text-amber-700' : 'text-slate-600';

                  return (
                    <div key={p.id} className="p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular text-sm font-semibold text-slate-900">
                              {p.short_code ? `[${p.short_code}] ` : ''}
                              {p.project_code}
                            </span>
                            <span className="text-sm font-medium text-slate-800">· {p.title}</span>
                            {isSolar ? (
                              <span className="rounded bg-amber-50 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                {formatProjectCategoryLabel(p)}
                              </span>
                            ) : isClientComp ? (
                              <span className="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                {formatProjectCategoryLabel(p)}
                              </span>
                            ) : null}
                            <span className={`text-xs font-semibold ${priorityColor}`}>· {p.priority}</span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            Client: {p.client_name} · Due:{' '}
                            <span className="font-mono-tabular">{p.due_date ? formatDateDMY(p.due_date) : 'No due date'}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            {nextTask ? `Next #${nextTask.sequence_order}: ${nextTask.title}` : 'No pending tasks'}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {nextTask && (
                            <button
                              type="button"
                              onClick={() => {
                                if (isLogging) {
                                  setActiveProjectTaskKey(null);
                                } else {
                                  setActiveProjectTaskKey({ projectId: p.id, taskId: nextTask.id });
                                  setProjLogNote('');
                                  setProjLogOutcome('partial');
                                  setProjHandoverTo(nextTask.assigned_to || '');
                                  setProjHandoverContact(nextTask.assigned_contact || '');
                                  setProjFollowupFeedback('');
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                            >
                              <ClipboardList className="h-3.5 w-3.5" />
                              Log Step
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppChat({
                                phone: p.client_contact || nextTask?.assigned_contact,
                                text: buildProjectWhatsAppMessage(p, nextTask?.title),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WA
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenProject(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Open
                          </button>
                        </div>
                      </div>

                      {isLogging && nextTask && (
                        <form
                          onSubmit={(e) => handleProjectProgressSubmit(e, p.id, nextTask.id, nextTask.title)}
                          className="rounded-lg border border-blue-200 bg-slate-50 p-3 space-y-2.5"
                        >
                          <div className="text-[11px] font-semibold text-slate-700">
                            Logging Step #{nextTask.sequence_order}: {nextTask.title}
                          </div>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <select
                              value={projLogOutcome}
                              onChange={(e) => setProjLogOutcome(e.target.value as typeof projLogOutcome)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="partial">Partial / In Progress</option>
                              <option value="completed">Completed</option>
                              <option value="blocked">Blocked / Waiting</option>
                            </select>
                            <input
                              type="text"
                              required
                              value={projLogNote}
                              onChange={(e) => setProjLogNote(e.target.value)}
                              placeholder="What happened today? *"
                              className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <input
                              type="text"
                              value={projHandoverTo}
                              onChange={(e) => setProjHandoverTo(e.target.value)}
                              placeholder="Handover to (optional)"
                              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              value={projHandoverContact}
                              onChange={(e) => setProjHandoverContact(e.target.value)}
                              placeholder="Contact phone (optional)"
                              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                            />
                            <input
                              type="text"
                              value={projFollowupFeedback}
                              onChange={(e) => setProjFollowupFeedback(e.target.value)}
                              placeholder="Follow-up feedback (optional)"
                              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveProjectTaskKey(null)}
                              className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-700"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="submit"
                              disabled={busyKey === `pt-${nextTask.id}`}
                              className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800"
                            >
                              {busyKey === `pt-${nextTask.id}` ? '...' : t.common.save}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 4. Our Own Companies Compliance */}
        {showCompanies && (
          <div className="space-y-2 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Building2 className="h-4 w-4 text-amber-700" />
                {tab === 'urgent' ? 'Our Company Compliance Alerts (90-Day & 15th VAT)' : 'Our Registered Companies (Internal Only)'}{' '}
                ({filteredCompanies.length})
              </h2>
              {onQuickClientComplianceProject && (
                <button
                  type="button"
                  onClick={onQuickClientComplianceProject}
                  className="text-xs font-semibold text-indigo-700 hover:underline"
                >
                  Client Compliance? Create Project →
                </button>
              )}
            </div>

            {filteredCompanies.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-xs text-slate-500">
                {tab === 'urgent'
                  ? 'All our registered companies are clear for the next 90 days.'
                  : 'No matching internal companies.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {filteredCompanies.map((co) => {
                  const alerts = complianceAlerts.filter((a) => a.companyId === co.id);
                  const topAlert = alerts[0];
                  return (
                    <div key={co.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular text-sm font-semibold text-slate-900">{co.company_code}</span>
                          <span className="text-sm font-medium text-slate-800">· {co.name}</span>
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            {co.company_type === 'limited' ? 'Our Ltd Co' : 'Our Proprietorship'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {topAlert ? (
                            <span className={topAlert.severity === 'critical' ? 'font-medium text-red-700' : 'font-medium text-amber-700'}>
                              <AlertTriangle className="mr-1 inline h-3 w-3" />
                              {topAlert.label} ({formatDateDMY(topAlert.dueDate)})
                              {alerts.length > 1 ? ` +${alerts.length - 1} more` : ''}
                            </span>
                          ) : (
                            'All statutory compliance items on track'
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            openWhatsAppChat({
                              phone: co.contact_number,
                              text: buildComplianceWhatsAppMessage(co),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-3.5 w-3.5" /> WA
                        </button>
                        {onOpenEmail && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEmail({
                                to: co.email || '',
                                subject: `Compliance & Renewal Reminder — ${co.name}`,
                                body: buildComplianceWhatsAppMessage(co).replace(/\*/g, ''),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            <Mail className="h-3.5 w-3.5" /> Email
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenCompany(co.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> 360°
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
