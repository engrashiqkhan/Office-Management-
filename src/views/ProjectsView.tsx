import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderKanban,
  Layers,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateDMY, todayYmd } from '../lib/dateUtils';
import {
  PROJECT_CATEGORIES,
  SOLAR_TYPES,
  formatProjectCategoryLabel,
  getProjectCategoryStats,
  isComplianceProjectCategory,
  isSolarCategory,
} from '../lib/projectCategories';
import { buildProjectWhatsAppMessage, openWhatsAppChat } from '../lib/whatsapp';
import {
  WORKFLOW_TEMPLATES,
  getProjectDocChecklist,
  getSuggestedWorkflowTemplate,
} from '../lib/projectForms';
import { useT } from '../i18n/translations';
import type { AiDraftSeed } from '../components/AiAssistantDrawer';
import { ProjectVisitFormsPanel } from '../components/ProjectVisitFormsPanel';
import { SolarProjectPanel } from '../components/SolarProjectPanel';
import { SolarUnifiedWorkspace } from '../components/SolarUnifiedWorkspace';
import { type SolarGatePayload } from '../components/SolarProjectPipelineBar';
import { SolarEntryModeModal } from '../components/SolarEntryModeModal';
import {
  SolarExcelImportWizardModal,
  type SolarExcelPreviewPayload,
} from '../components/SolarExcelImportWizardModal';
import { SolarFeasibilityExportModal } from '../components/SolarFeasibilityExportModal';
import { ProtectedOverrideInput } from '../components/ProtectedOverrideInput';
import type {
  BootstrapPayload,
  DocumentRecord,
  Language,
  LifecycleStage,
  Priority,
  Project,
  ProjectSite,
  ProjectTask,
  SolarType,
} from '../types/office';

interface ProjectsViewProps {
  lang: Language;
  data: BootstrapPayload;
  selectedProjectId: number | null;
  stageFilterFromNav?: 'all' | LifecycleStage;
  onChangeStageFilter?: (stage: 'all' | LifecycleStage) => void;
  onSelectProject: (id: number | null) => void;
  onOpenNewProject: () => void;
  onOpenUpload: (entityType: 'project', entityId: number, defaultCategory?: string) => void;
  onOpenEmail?: (opts: {
    to?: string;
    subject: string;
    body: string;
    documents?: DocumentRecord[];
    reportUrl?: { url: string; filename: string; mimeType: string } | null;
  }) => void;
  onOpenAi?: (seed: AiDraftSeed) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  lang,
  data,
  selectedProjectId,
  stageFilterFromNav,
  onChangeStageFilter,
  onSelectProject,
  onOpenNewProject,
  onOpenUpload,
  onOpenEmail,
  onOpenAi,
  onRequirePassword,
  onRefresh,
}) => {
  const t = useT(lang);
  const [filterText, setFilterText] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | Priority>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [solarTypeFilter, setSolarTypeFilter] = useState<'all' | 'CAPEX' | 'OPEX' | 'BOTH'>('all');
  const [localStageFilter, setLocalStageFilter] = useState<'all' | LifecycleStage>('all');
  const stageFilter = stageFilterFromNav ?? localStageFilter;
  const setStageFilter = (next: 'all' | LifecycleStage) => {
    setLocalStageFilter(next);
    if (onChangeStageFilter) onChangeStageFilter(next);
  };

  // Add Task form
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskScopeChoice, setNewTaskScopeChoice] = useState<string>('COMBINED');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskPhone, setNewTaskPhone] = useState('');
  const [newTaskDate, setNewTaskDate] = useState('');

  // Incremental Progress Log inline state (NO Logged By clutter; uses handover + follow-up feedback)
  const [activeLogTaskId, setActiveLogTaskId] = useState<number | null>(null);
  const [logDate, setLogDate] = useState(todayYmd());
  const [logNote, setLogNote] = useState('');
  const [logOutcome, setLogOutcome] = useState<'partial' | 'completed' | 'blocked'>('partial');
  const [handoverTo, setHandoverTo] = useState('');
  const [handoverContact, setHandoverContact] = useState('');
  const [followupFeedback, setFollowupFeedback] = useState('');
  const [logError, setLogError] = useState('');

  // Quick Task Handover / Reassign state
  const [assigningTaskId, setAssigningTaskId] = useState<number | null>(null);
  const [assignPerson, setAssignPerson] = useState('');
  const [assignContact, setAssignContact] = useState('');

  // Sites management (unlimited sites, inline edit, Excel/CSV import)
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteLocation, setNewSiteLocation] = useState('');
  const [siteSearch, setSiteSearch] = useState('');
  const [editingSiteId, setEditingSiteId] = useState<number | null>(null);
  const [editSiteForm, setEditSiteForm] = useState<Partial<ProjectSite>>({});
  const [siteImportMsg, setSiteImportMsg] = useState('');
  const [importingSites, setImportingSites] = useState(false);
  const siteFileRef = useRef<HTMLInputElement | null>(null);

  // Edit project inline
  const [editingProj, setEditingProj] = useState(false);
  const [editProjForm, setEditProjForm] = useState<Partial<Project>>({});
  const [editAiBusy, setEditAiBusy] = useState(false);
  const [editAiMsg, setEditAiMsg] = useState('');
  const [overridePw, setOverridePw] = useState('');

  // Smart workspace sub-tabs & workflow template runner
  const [workspaceTab, setWorkspaceTab] = useState<
    'overview' | 'desk' | 'visits' | 'feasibility' | 'progress' | 'tasks' | 'docs'
  >('overview');
  const [visitFormTargetSiteId, setVisitFormTargetSiteId] = useState<number | null>(null);
  const [autoOpenVisitForm, setAutoOpenVisitForm] = useState(false);
  const [visitBulkModal, setVisitBulkModal] = useState<{ site: ProjectSite | null } | null>(null);
  const [visitExcelPreview, setVisitExcelPreview] = useState<SolarExcelPreviewPayload | null>(null);
  const [visitPendingSiteId, setVisitPendingSiteId] = useState<number | null>(null);
  const [visitBulkNotice, setVisitBulkNotice] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateMsg, setTemplateMsg] = useState('');
  const [showSolarExportModal, setShowSolarExportModal] = useState(false);
  const [solarPipelineRefresh, setSolarPipelineRefresh] = useState(0);
  const [solarGate, setSolarGate] = useState<SolarGatePayload | null>(null);
  const [deskRowCount, setDeskRowCount] = useState(0);

  const categoryStats = useMemo(() => getProjectCategoryStats(data.projects), [data.projects]);

  const filteredProjects = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return data.projects.filter((p) => {
      const stage = p.lifecycle_stage || (p.status === 'completed' ? 'completed' : 'in_progress');
      const cat = (p.category || 'General Project').trim();
      if (stageFilter !== 'all' && stage !== stageFilter) return false;
      if (priorityFilter !== 'all' && p.priority !== priorityFilter) return false;
      if (categoryFilter !== 'all' && cat !== categoryFilter) return false;
      if (solarTypeFilter !== 'all' && isSolarCategory(cat) && (p.solar_type || '') !== solarTypeFilter) return false;
      if (!q) return true;
      return (
        p.project_code.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.client_name.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        (p.solar_type || '').toLowerCase().includes(q)
      );
    });
  }, [data.projects, filterText, priorityFilter, categoryFilter, solarTypeFilter, stageFilter]);

  const activeProject = selectedProjectId
    ? data.projects.find((p) => p.id === selectedProjectId) || null
    : null;

  useEffect(() => {
    if (!activeProject) return;
    if (
      !isSolarCategory(activeProject.category) &&
      (workspaceTab === 'desk' || workspaceTab === 'feasibility' || workspaceTab === 'progress')
    ) {
      setWorkspaceTab('overview');
    }
  }, [activeProject?.id, activeProject?.category, workspaceTab]);

  useEffect(() => {
    if (!activeProject || !isSolarCategory(activeProject.category)) {
      setSolarGate(null);
      setDeskRowCount(0);
      return;
    }
    let active = true;
    apiRequest<{ gate?: SolarGatePayload; rows?: unknown[]; siteLock?: { deskRowCount?: number } }>(
      `/api/projects/${activeProject.id}/desk`
    )
      .then((res) => {
        if (!active) return;
        if (res?.gate) setSolarGate(res.gate);
        const rc =
          typeof res?.siteLock?.deskRowCount === 'number'
            ? res.siteLock.deskRowCount
            : Array.isArray(res?.rows)
              ? res.rows.length
              : 0;
        setDeskRowCount(rc);
      })
      .catch(() => {
        if (active) setDeskRowCount(0);
      });
    return () => {
      active = false;
    };
  }, [activeProject?.id, activeProject?.category, solarPipelineRefresh]);

  const solarPpaVerified = Boolean(
    solarGate?.ppaVerified ||
      solarGate?.ppa_ref?.trim() ||
      solarGate?.work_order_ref?.trim() ||
      solarGate?.ppa_date?.trim()
  );
  const overviewDelegatesUploadToInitialStudy = Boolean(
    activeProject &&
      isSolarCategory(activeProject.category) &&
      (activeProject.lifecycle_stage === 'upcoming' || deskRowCount > 0)
  );

  const projectSites = useMemo(
    () => (activeProject ? data.projectSites.filter((s) => s.project_id === activeProject.id) : []),
    [activeProject, data.projectSites]
  );

  const visibleSites = useMemo(() => {
    const q = siteSearch.trim().toLowerCase();
    if (!q) return projectSites;
    return projectSites.filter(
      (s) =>
        s.site_code.toLowerCase().includes(q) ||
        s.site_name.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.contact_person.toLowerCase().includes(q)
    );
  }, [projectSites, siteSearch]);

  const projectTasks = useMemo(
    () =>
      activeProject
        ? data.projectTasks
            .filter((tk) => tk.project_id === activeProject.id)
            .sort((a, b) => a.sequence_order - b.sequence_order || a.id - b.id)
        : [],
    [activeProject, data.projectTasks]
  );

  const combinedTasks = useMemo(
    () => projectTasks.filter((tk) => tk.task_scope !== 'site' && !tk.site_id),
    [projectTasks]
  );

  const siteSpecificTasks = useMemo(
    () => projectTasks.filter((tk) => tk.task_scope === 'site' || Boolean(tk.site_id)),
    [projectTasks]
  );

  const projectLogs = useMemo(
    () =>
      activeProject
        ? data.taskProgressLogs
            .filter((l) => l.project_id === activeProject.id)
            .sort((a, b) => a.log_date.localeCompare(b.log_date) || a.id - b.id)
        : [],
    [activeProject, data.taskProgressLogs]
  );

  const projectDocs = useMemo(
    () =>
      activeProject
        ? data.documents.filter((d) => d.entity_type === 'project' && d.entity_id === activeProject.id)
        : [],
    [activeProject, data.documents]
  );

  const projectVisitForms = useMemo(
    () =>
      activeProject
        ? (data.projectVisitForms || []).filter((f) => f.project_id === activeProject.id)
        : [],
    [activeProject, data.projectVisitForms]
  );

  const projectSolarBuildings = useMemo(
    () =>
      activeProject
        ? (data.solarBuildings || []).filter((b) => b.project_id === activeProject.id)
        : [],
    [activeProject, data.solarBuildings]
  );

  const projectSolarProgress = useMemo(
    () =>
      activeProject
        ? (data.solarSiteProgress || []).filter((sp) => sp.project_id === activeProject.id)
        : [],
    [activeProject, data.solarSiteProgress]
  );

  const taskStats = useMemo(() => {
    const total = projectTasks.length;
    const done = projectTasks.filter((tk) => tk.status === 'completed').length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, pct };
  }, [projectTasks]);

  const docChecklist = useMemo(
    () => (activeProject ? getProjectDocChecklist(activeProject, projectDocs) : []),
    [activeProject, projectDocs]
  );
  const docReadyCount = useMemo(
    () => docChecklist.filter((d) => d.uploaded).length,
    [docChecklist]
  );

  const suggestedTemplate = useMemo(
    () => getSuggestedWorkflowTemplate(activeProject || undefined),
    [activeProject]
  );

  const handleApplyWorkflowTemplate = async () => {
    if (!activeProject) return;
    const tplId = selectedTemplateId || suggestedTemplate.id;
    const tpl = WORKFLOW_TEMPLATES.find((x) => x.id === tplId) || suggestedTemplate;
    setTemplateBusy(true);
    setTemplateMsg('');
    try {
      const res = await apiRequest<{ ok: boolean; inserted: number; skipped: number }>(
        `/api/projects/${activeProject.id}/tasks/apply-template`,
        {
          method: 'POST',
          body: {
            templateLabel: tpl.label,
            tasks: tpl.tasks,
            siteId:
              activeProject.has_multiple_sites === 1 &&
              newTaskScopeChoice !== 'COMBINED' &&
              newTaskScopeChoice !== 'ALL_SITES'
                ? Number(newTaskScopeChoice)
                : null,
          },
        }
      );
      await onRefresh();
      setTemplateMsg(
        res.inserted > 0
          ? `Added ${res.inserted} step(s) from "${tpl.label}"${res.skipped ? ` (${res.skipped} already existed)` : ''}.`
          : `All steps from "${tpl.label}" are already in this project.`
      );
    } catch (err) {
      setTemplateMsg(err instanceof Error ? err.message : 'Failed to apply template');
    } finally {
      setTemplateBusy(false);
    }
  };

  // Project-level completion % computed ONLY when structure_finalized === 1
  const finalizedPercentage = useMemo(() => {
    if (!activeProject || !activeProject.structure_finalized || projectTasks.length === 0) return null;
    const done = projectTasks.filter((tk) => tk.status === 'completed').length;
    return Math.round((done / projectTasks.length) * 100);
  }, [activeProject, projectTasks]);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newTaskTitle.trim()) return;
    const isCombined = !activeProject.has_multiple_sites || newTaskScopeChoice === 'COMBINED';
    const isAllSites = activeProject.has_multiple_sites === 1 && newTaskScopeChoice === 'ALL_SITES';
    await apiRequest(`/api/projects/${activeProject.id}/tasks`, {
      method: 'POST',
      body: {
        title: newTaskTitle.trim(),
        task_scope: isCombined ? 'combined' : 'site',
        site_mode: isAllSites ? 'ALL_SITES' : 'SINGLE',
        site_id: !isCombined && !isAllSites ? Number(newTaskScopeChoice) : null,
        assigned_to: newTaskAssignee,
        assigned_contact: newTaskPhone,
        scheduled_date: newTaskDate,
      },
    });
    setNewTaskTitle('');
    await onRefresh();
  };

  const handleSubmitProgress = async (e: React.FormEvent, task: ProjectTask) => {
    e.preventDefault();
    if (!activeProject) return;
    setLogError('');
    try {
      await apiRequest(`/api/projects/${activeProject.id}/tasks/${task.id}/progress`, {
        method: 'POST',
        body: {
          log_date: logDate,
          note: logNote,
          outcome: logOutcome,
          handover_to: handoverTo,
          handover_contact: handoverContact,
          followup_feedback: followupFeedback,
        },
      });
      setLogNote('');
      setHandoverTo('');
      setHandoverContact('');
      setFollowupFeedback('');
      setActiveLogTaskId(null);
      await onRefresh();
    } catch (err: any) {
      if (err?.code === 'SEQUENCE_LOCKED') {
        onRequirePassword(
          'verify',
          `Override sequence lock to log progress on "${task.title}"`,
          async (password) => {
            await apiRequest(`/api/projects/${activeProject.id}/tasks/${task.id}/progress`, {
              method: 'POST',
              body: {
                log_date: logDate,
                note: logNote,
                outcome: logOutcome,
                handover_to: handoverTo,
                handover_contact: handoverContact,
                followup_feedback: followupFeedback,
                password,
              },
            });
            setLogNote('');
            setHandoverTo('');
            setHandoverContact('');
            setFollowupFeedback('');
            setActiveLogTaskId(null);
            await onRefresh();
          }
        );
      } else {
        setLogError(err instanceof Error ? err.message : 'Failed to log progress');
      }
    }
  };

  // Independent upward reordering within a scoped list (Combined vs per-Site)
  const handleMoveScopedTaskUp = (scopedList: ProjectTask[], taskIndex: number) => {
    if (!activeProject || taskIndex <= 0) return;
    const task = scopedList[taskIndex];
    onRequirePassword(
      'verify',
      `Urgent sequence override: move "${task.title}" upward in ${activeProject.project_code}`,
      async (password) => {
        const reordered = [...scopedList];
        const [moved] = reordered.splice(taskIndex, 1);
        reordered.splice(taskIndex - 1, 0, moved);
        await apiRequest(`/api/projects/${activeProject.id}/tasks/reorder`, {
          method: 'POST',
          body: {
            orderedTaskIds: reordered.map((x) => x.id),
            reason: `Moved "${moved.title}" upward`,
            password,
          },
        });
        await onRefresh();
      }
    );
  };

  const executeImportSitesFile = async (file: File, password?: string) => {
    if (!activeProject) return;
    setImportingSites(true);
    setSiteImportMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (password) fd.append('password', password);
      const res = await apiRequest<{ importedCount: number; skippedDuplicates?: number }>(
        `/api/projects/${activeProject.id}/sites/import`,
        {
          method: 'POST',
          formData: fd,
        }
      );
      const dupNote = res.skippedDuplicates ? ` (${res.skippedDuplicates} duplicate skipped)` : '';
      setSiteImportMsg(`Imported ${res.importedCount} sites successfully${dupNote}.`);
      await onRefresh();
    } catch (err: any) {
      if (err?.status === 403 && !password) {
        onRequirePassword(
          'verify',
          `Sites are protected on ${activeProject.project_code}. Enter Master Password to import "${file.name}".`,
          async (pw) => {
            await executeImportSitesFile(file, pw);
          }
        );
      } else {
        setSiteImportMsg(err instanceof Error ? err.message : 'Site import failed');
      }
    } finally {
      setImportingSites(false);
      if (siteFileRef.current) siteFileRef.current.value = '';
    }
  };

  const handleImportSitesFile = async (file: File | null) => {
    if (!file || !activeProject) return;
    await executeImportSitesFile(file);
  };

  const toggleProjectFlag = (field: 'structure_finalized' | 'backfill_locked', current: number) => {
    if (!activeProject) return;
    const nextVal = current === 0;
    onRequirePassword(
      'verify',
      `Update ${field === 'structure_finalized' ? 'Structure Finalized' : 'Historical Backfill Lock'} on ${activeProject.project_code}`,
      async (password) => {
        await apiRequest(`/api/projects/${activeProject.id}`, {
          method: 'PUT',
          body: { [field]: nextVal, password },
        });
        await onRefresh();
      }
    );
  };

  const renderTaskRow = (tk: ProjectTask, scopedList: ProjectTask[], idx: number) => {
    if (!activeProject) return null;
    const site = projectSites.find((s) => s.id === tk.site_id);
    const taskLogs = projectLogs.filter((l) => l.task_id === tk.id);
    const statusColor =
      tk.status === 'completed'
        ? 'text-emerald-700'
        : tk.status === 'in_progress'
        ? 'text-blue-700'
        : 'text-slate-600';

    return (
      <div key={tk.id} className="py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium text-slate-900">
              <span className="font-mono-tabular text-xs font-semibold text-slate-500 mr-2">
                #{tk.sequence_order}
              </span>
              {site && (
                <span className="font-mono-tabular text-xs font-semibold text-blue-800 mr-2">
                  {site.site_code} · {site.site_name} —
                </span>
              )}
              {tk.title}
              {tk.task_origin === 'urgent_order' && (
                <span className="ml-2 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                  {t.courtCase.urgentOrderBadge}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">
              <span className={`font-semibold ${statusColor}`}>{tk.status}</span>
              <span className="mx-1.5 text-slate-300">·</span>
              <span>
                {t.common.responsiblePerson}:{' '}
                <strong className={tk.assigned_to ? 'text-slate-800' : 'text-amber-700'}>
                  {tk.assigned_to || 'Unassigned'}
                </strong>
                {tk.assigned_contact ? ` (${tk.assigned_contact})` : ''}
              </span>
              {tk.scheduled_date ? ` · ${formatDateDMY(tk.scheduled_date)}` : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {idx > 0 && tk.status !== 'completed' && (
              <button
                type="button"
                onClick={() => handleMoveScopedTaskUp(scopedList, idx)}
                title={t.project.moveUpUrgent}
                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowUp className="h-3 w-3" /> Prioritize
              </button>
            )}
            {tk.assigned_contact && (
              <button
                type="button"
                onClick={() =>
                  openWhatsAppChat({
                    phone: tk.assigned_contact,
                    text: buildProjectWhatsAppMessage(activeProject, tk.title),
                  })
                }
                title={`WhatsApp ${tk.assigned_to || tk.assigned_contact}`}
                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
              >
                <MessageCircle className="h-3 w-3" /> WA
              </button>
            )}
            {tk.status !== 'completed' && (
              <button
                type="button"
                onClick={() => {
                  if (assigningTaskId === tk.id) {
                    setAssigningTaskId(null);
                  } else {
                    setAssigningTaskId(tk.id);
                    setAssignPerson(tk.assigned_to || '');
                    setAssignContact(tk.assigned_contact || '');
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <UserCheck className="h-3 w-3 text-emerald-700" />
                {t.common.handoverReassign}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveLogTaskId(activeLogTaskId === tk.id ? null : tk.id);
                setLogOutcome('partial');
                setLogError('');
              }}
              className="rounded border border-blue-700 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
            >
              {t.project.logProgress}
            </button>
            <button
              type="button"
              onClick={() =>
                onRequirePassword('delete', `Delete task "${tk.title}"`, async (password) => {
                  await apiRequest(`/api/projects/${activeProject.id}/tasks/${tk.id}`, {
                    method: 'DELETE',
                    body: { password },
                  });
                  await onRefresh();
                })
              }
              className="p-1 text-slate-400 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Quick Handover / Reassign Form */}
        {assigningTaskId === tk.id && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest(`/api/projects/${activeProject.id}/tasks/${tk.id}/assign`, {
                method: 'PATCH',
                body: { assigned_to: assignPerson, assigned_contact: assignContact },
              });
              setAssigningTaskId(null);
              await onRefresh();
            }}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5 text-xs"
          >
            <span className="font-semibold text-slate-700">{t.common.handoverReassign}:</span>
            <input
              type="text"
              required
              value={assignPerson}
              onChange={(e) => setAssignPerson(e.target.value)}
              placeholder="New responsible person name"
              className="flex-1 min-w-[140px] rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            <input
              type="text"
              value={assignContact}
              onChange={(e) => setAssignContact(e.target.value)}
              placeholder="Contact number"
              className="w-36 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono-tabular"
            />
            <button
              type="submit"
              className="rounded bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {t.common.save}
            </button>
            <button
              type="button"
              onClick={() => setAssigningTaskId(null)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600"
            >
              {t.common.cancel}
            </button>
          </form>
        )}

        {/* Incremental Progress Form with Handover & Follow-up Notes (NO Logged By clutter) */}
        {activeLogTaskId === tk.id && (
          <form
            onSubmit={(e) => handleSubmitProgress(e, tk)}
            className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] text-slate-600">{t.project.logDate}</label>
                <input
                  type="date"
                  value={logDate}
                  onChange={(e) => setLogDate(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-600">Outcome</label>
                <select
                  value={logOutcome}
                  onChange={(e) => setLogOutcome(e.target.value as typeof logOutcome)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="partial">{t.project.partialOutcome}</option>
                  <option value="completed">{t.project.completedOutcome}</option>
                  <option value="blocked">{t.project.blockedOutcome}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-600">
                  {t.project.handoverTo}
                </label>
                <input
                  type="text"
                  value={handoverTo}
                  onChange={(e) => setHandoverTo(e.target.value)}
                  placeholder="Updates Tomorrow's Plan person"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-600">{t.project.handoverContact}</label>
                <input
                  type="text"
                  value={handoverContact}
                  onChange={(e) => setHandoverContact(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                required
                value={logNote}
                onChange={(e) => setLogNote(e.target.value)}
                placeholder="What progress was done on this date?"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={followupFeedback}
                  onChange={(e) => setFollowupFeedback(e.target.value)}
                  placeholder={t.project.followupFeedback}
                  className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Save Update
                </button>
              </div>
            </div>
            {logError && <p className="text-xs font-medium text-red-600">{logError}</p>}
          </form>
        )}

        {/* Task Progress History */}
        {taskLogs.length > 0 && (
          <div className="pl-6 space-y-1 text-xs text-slate-600">
            {taskLogs.map((l) => (
              <div key={l.id}>
                <span className="font-mono-tabular text-[11px] text-slate-500">{formatDateDMY(l.log_date)}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span className="font-medium text-slate-800">{l.outcome}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>{l.note}</span>
                {l.handover_to && (
                  <span className="text-slate-500">
                    {' '}
                    · Given to: {l.handover_to}
                    {l.handover_contact ? ` (${l.handover_contact})` : ''}
                  </span>
                )}
                {l.followup_feedback && (
                  <span className="text-slate-500"> · Feedback: {l.followup_feedback}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  // Group site-specific tasks by site so each site's sequence order is clear & independent
  const siteTasksGrouped = useMemo(() => {
    const groups = new Map<number, ProjectTask[]>();
    for (const tk of siteSpecificTasks) {
      const sid = tk.site_id || 0;
      const arr = groups.get(sid) || [];
      arr.push(tk);
      groups.set(sid, arr);
    }
    return Array.from(groups.entries()).map(([sid, list]) => ({
      site: projectSites.find((s) => s.id === sid),
      tasks: [...list].sort((a, b) => a.sequence_order - b.sequence_order || a.id - b.id),
    }));
  }, [siteSpecificTasks, projectSites]);

  const activeStage: LifecycleStage = activeProject
    ? activeProject.lifecycle_stage || (activeProject.status === 'completed' ? 'completed' : 'in_progress')
    : 'upcoming';

  return (
    <div className="space-y-4">
      {!activeProject ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">{t.project.title}</h1>
              <p className="text-xs text-slate-500">
                {lang === 'bn'
                  ? 'সোলার, কমপ্লায়েন্স, ট্যাক্স/ভ্যাট ও EPC প্রজেক্ট — সাইট ভিজিট ফর্ম, টেমপ্লেট ও ডকুমেন্টস এক জায়গায়।'
                  : 'Manage projects, workflow templates, site visit forms, and document readiness in one workspace.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenNewProject}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              {t.quickActions.projectEntry}
            </button>
          </div>

          {/* Lifecycle Stage Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2 text-xs">
            {(['all', 'upcoming', 'in_progress', 'completed', 'closed'] as const).map((st) => {
              const count =
                st === 'all'
                  ? data.projects.length
                  : data.projects.filter(
                      (p) => (p.lifecycle_stage || (p.status === 'completed' ? 'completed' : 'in_progress')) === st
                    ).length;
              const label = st === 'all' ? t.common.all : t.lifecycle[st];
              const active = stageFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(st)}
                  className={`rounded-lg px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label} <span className="ml-1 font-mono-tabular opacity-75">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Category Breakdown Bar (Sorted by Most Used) */}
          {categoryStats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setSolarTypeFilter('all');
                }}
                className={`rounded-lg border px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  categoryFilter === 'all'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                All <span className="ml-0.5 font-mono-tabular opacity-75">({data.projects.length})</span>
              </button>
              {categoryStats.map((stat) => {
                const active = categoryFilter === stat.category;
                const solar = isSolarCategory(stat.category);
                const comp = isComplianceProjectCategory(stat.category);
                const sb = stat.solarBreakdown;
                const solarSummary =
                  solar && sb
                    ? [
                        sb.CAPEX ? `${sb.CAPEX} CAPEX` : '',
                        sb.OPEX ? `${sb.OPEX} OPEX` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : '';
                return (
                  <button
                    key={stat.category}
                    type="button"
                    onClick={() => {
                      setCategoryFilter(active ? 'all' : stat.category);
                      setSolarTypeFilter('all');
                    }}
                    className={`rounded-lg border px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                      active
                        ? solar
                          ? 'border-amber-600 bg-amber-600 text-white'
                          : comp
                            ? 'border-indigo-700 bg-indigo-700 text-white'
                            : 'border-blue-700 bg-blue-700 text-white'
                        : solar
                          ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                          : comp
                            ? 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {stat.category} <span className="font-mono-tabular opacity-80">({stat.count})</span>
                    {solarSummary && <span className="ml-1 text-[10px] opacity-85">[{solarSummary}]</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Full-Screen Projects Directory */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Search project code, title, client..."
                className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as 'all' | Priority)}
                aria-label="Priority filter"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="all">All Priorities</option>
                <option value="High">{t.common.high}</option>
                <option value="Medium">{t.common.medium}</option>
                <option value="Low">{t.common.low}</option>
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  if (!isSolarCategory(e.target.value)) setSolarTypeFilter('all');
                }}
                aria-label="Category filter"
                className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-700"
              >
                <option value="all">All Categories</option>
                {PROJECT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              {isSolarCategory(categoryFilter) && (
                <select
                  value={solarTypeFilter}
                  onChange={(e) => setSolarTypeFilter(e.target.value as 'all' | 'CAPEX' | 'OPEX' | 'BOTH')}
                  aria-label="Solar model filter"
                  className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-medium text-amber-900"
                >
                  <option value="all">All Models</option>
                  {SOLAR_TYPES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.value === 'BOTH' ? 'CAPEX+OPEX' : st.value}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {filteredProjects.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">{t.common.noData}</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filteredProjects.map((p) => {
                  const pColor =
                    p.priority === 'High' ? 'text-red-700' : p.priority === 'Medium' ? 'text-amber-700' : 'text-slate-600';
                  const pStage = p.lifecycle_stage || (p.status === 'completed' ? 'completed' : 'in_progress');
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectProject(p.id);
                        setEditingProj(false);
                        setNewTaskScopeChoice('COMBINED');
                      }}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/30"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-xs font-semibold text-blue-800">
                            {p.short_code || p.project_code}
                            {p.short_code && (
                              <span className="ml-1.5 font-normal text-[10px] text-slate-400">
                                {p.project_code}
                              </span>
                            )}
                          </span>
                          <span className={`text-[11px] font-semibold ${pColor}`}>{p.priority}</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 line-clamp-2">{p.title}</div>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
                          <span className="truncate max-w-[180px]">{p.client_name}</span>
                          <span aria-hidden="true">·</span>
                          <span>{t.lifecycle[pStage]}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              isSolarCategory(p.category)
                                ? 'font-medium text-amber-800'
                                : isComplianceProjectCategory(p.category)
                                  ? 'font-medium text-indigo-800'
                                  : 'text-slate-600'
                            }
                          >
                            {formatProjectCategoryLabel(p)}
                          </span>
                          {p.has_multiple_sites ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">{p.site_count} Sites</span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                        {isSolarCategory(p.category) && ((p.solar_building_count || 0) > 0 || (p.solar_dc_kwp || 0) > 0) ? (
                          <div className="flex flex-wrap items-center gap-x-1.5 font-mono-tabular font-medium text-emerald-800">
                            <span>{Number(p.solar_dc_kwp || 0).toFixed(1)} kWp DC</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-700">{Math.round(Number(p.solar_ac_kw || 0))} kW AC</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">{p.solar_building_count || 0} bldgs</span>
                          </div>
                        ) : (
                          <span className="text-slate-500">{p.due_date ? `Due: ${formatDateDMY(p.due_date)}` : 'Open Project'}</span>
                        )}
                        <span className="font-semibold text-blue-700 shrink-0">Open →</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-5">
          {/* Full-Screen Active Project Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onSelectProject(null);
                  setEditingProj(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {lang === 'bn' ? 'সকল প্রজেক্ট' : 'All Projects'}
              </button>
              {data.projects.length > 1 && (
                <select
                  aria-label="Switch active project"
                  value={activeProject.id}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (nextId > 0) {
                      onSelectProject(nextId);
                      setEditingProj(false);
                      setNewTaskScopeChoice('COMBINED');
                    }
                  }}
                  className="max-w-[340px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.short_code || p.project_code} — {p.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenNewProject}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.quickActions.projectEntry}
            </button>
          </div>

          {/* Project Overview Card (Prominent Full-Screen Title) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-mono-tabular font-semibold text-slate-800">
                        {activeProject.short_code || activeProject.project_code}
                      </span>
                      {activeProject.short_code && (
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          ({activeProject.project_code})
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{activeProject.priority} Priority</span>
                      <span aria-hidden="true">·</span>
                      <span>{t.lifecycle[activeStage]}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isSolarCategory(activeProject.category)
                            ? 'font-semibold text-amber-800'
                            : isComplianceProjectCategory(activeProject.category)
                              ? 'font-semibold text-indigo-800'
                              : 'font-medium text-slate-700'
                        }
                      >
                        {formatProjectCategoryLabel(activeProject)}
                      </span>
                    </div>
                    <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                      {activeProject.title}
                    </h1>
                    <div className="mt-1 text-xs text-slate-600">
                      Client: {activeProject.client_name}{' '}
                      {activeProject.client_contact ? `(${activeProject.client_contact})` : ''}
                      {activeProject.due_date ? ` · Due: ${formatDateDMY(activeProject.due_date)}` : ''}
                      {finalizedPercentage !== null && (
                        <>
                          <span className="mx-2 text-slate-300">·</span>
                          <span className="font-mono-tabular font-semibold text-emerald-700">
                            Project Completion: {finalizedPercentage}%
                          </span>
                        </>
                      )}
                    </div>
                    {activeStage === 'closed' && activeProject.closed_reason && (
                      <div className="mt-1 text-xs text-amber-800">
                        Closed Reason: {activeProject.closed_reason}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const nextPending = projectTasks.find((tk) => tk.status !== 'completed');
                        openWhatsAppChat({
                          phone: activeProject.client_contact || nextPending?.assigned_contact,
                          text: buildProjectWhatsAppMessage(activeProject, nextPending?.title),
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                    </button>
                    {onOpenEmail && (
                      <button
                        type="button"
                        onClick={() => {
                          const linkedCompany = data.companies.find((c) => c.id === activeProject.company_id);
                          const nextPending = projectTasks.find((tk) => tk.status !== 'completed');
                          onOpenEmail({
                            to: linkedCompany?.email || '',
                            subject: `Project Status Update — [${activeProject.short_code || activeProject.project_code}] ${activeProject.title}`,
                            body: buildProjectWhatsAppMessage(activeProject, nextPending?.title).replace(/\*/g, ''),
                            documents: projectDocs,
                            reportUrl: {
                              url: `/api/reports/project/${activeProject.id}/pdf`,
                              filename: `${activeProject.short_code || activeProject.project_code}_Project_Report.pdf`,
                              mimeType: 'application/pdf',
                            },
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        <Mail className="h-3.5 w-3.5" /> Email
                      </button>
                    )}
                    {onOpenAi && (
                      <button
                        type="button"
                        onClick={() => {
                          const linkedCompany = data.companies.find((c) => c.id === activeProject.company_id);
                          const nextPending = projectTasks.find((tk) => tk.status !== 'completed');
                          onOpenAi({
                            tab: 'draft',
                            kind: 'client_update_email',
                            recipientEmail: linkedCompany?.email || '',
                            recipientPhone: activeProject.client_contact || '',
                            contextText: `Project: [${activeProject.short_code || activeProject.project_code}] ${activeProject.title}\nClient: ${activeProject.client_name}\nDue Date: ${activeProject.due_date ? formatDateDMY(activeProject.due_date) : 'N/A'}\nCurrent Task: ${nextPending?.title || 'Completed'}\nNotes: ${activeProject.notes || ''}`,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> AI Draft
                      </button>
                    )}
                    <a
                      href={`/api/reports/project/${activeProject.id}/pdf`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF
                    </a>
                    <a
                      href={`/api/reports/project/${activeProject.id}/docx`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Word (.docx)
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setEditProjForm({
                          ...activeProject,
                          category: activeProject.category || 'General Project',
                          solar_type: activeProject.solar_type || '',
                          lifecycle_stage: activeStage,
                        });
                        setEditAiMsg('');
                        setOverridePw('');
                        setEditingProj(!editingProj);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" /> {t.common.edit}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onRequirePassword(
                          'delete',
                          `Delete Project ${activeProject.project_code}: ${activeProject.title}`,
                          async (password) => {
                            await apiRequest(`/api/projects/${activeProject.id}`, {
                              method: 'DELETE',
                              body: { password },
                            });
                            onSelectProject(null);
                            await onRefresh();
                          }
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> {t.common.delete}
                    </button>
                  </div>
                </div>

                {/* Unified Header Strip: Non-solar keeps existing summary + tabs; Solar uses one calm Process / All Docs / Tasks strip */}
                {!isSolarCategory(activeProject.category) && (
                  <div className="grid grid-cols-2 gap-4 border-y border-slate-100 py-3 sm:grid-cols-4">
                    <div className="space-y-1">
                      <div className="text-[11px] text-slate-500">Task Progress</div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-mono-tabular text-base font-semibold text-slate-900">
                          {taskStats.pct}%
                        </span>
                        <span className="font-mono-tabular text-[11px] text-slate-500">
                          ({taskStats.done}/{taskStats.total})
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-blue-700 transition-all"
                          style={{ width: `${taskStats.pct}%` }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWorkspaceTab('visits')}
                      className="text-left group"
                    >
                      <div className="text-[11px] text-slate-500 group-hover:text-blue-700">Site Visit Forms</div>
                      <div className="font-mono-tabular text-base font-semibold text-slate-900">
                        {projectVisitForms.length}
                      </div>
                      <div className="text-[10px] text-blue-700 group-hover:underline">Open Visit Forms</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkspaceTab('docs')}
                      className="text-left group"
                    >
                      <div className="text-[11px] text-slate-500 group-hover:text-blue-700">Document Checklist</div>
                      <div className="font-mono-tabular text-base font-semibold text-slate-900">
                        {docReadyCount}/{docChecklist.length}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {projectDocs.length} uploaded file{projectDocs.length === 1 ? '' : 's'}
                      </div>
                    </button>
                    <div>
                      <div className="text-[11px] text-slate-500">Sites</div>
                      <div className="font-mono-tabular text-base font-semibold text-slate-900">
                        {activeProject.has_multiple_sites ? projectSites.length : 1}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {activeProject.has_multiple_sites ? 'Multi-site project' : 'Single site'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Quiet Utility Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-2.5">
                  {isSolarCategory(activeProject.category) ? (
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('overview')}
                        className={`pb-1 font-semibold border-b-2 transition-colors whitespace-nowrap ${
                          workspaceTab !== 'docs' && workspaceTab !== 'tasks'
                            ? 'border-slate-900 text-slate-900'
                            : 'border-transparent text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        Process Workspace
                      </button>
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('docs')}
                        className={`pb-1 font-medium border-b-2 transition-colors whitespace-nowrap ${
                          workspaceTab === 'docs'
                            ? 'border-slate-900 text-slate-900 font-semibold'
                            : 'border-transparent text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        All Docs ({projectDocs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setWorkspaceTab('tasks')}
                        className={`pb-1 font-medium border-b-2 transition-colors whitespace-nowrap ${
                          workspaceTab === 'tasks'
                            ? 'border-slate-900 text-slate-900 font-semibold'
                            : 'border-transparent text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        Tasks ({taskStats.total})
                      </button>
                      {(workspaceTab === 'docs' || workspaceTab === 'tasks') && (
                        <button
                          type="button"
                          onClick={() => setWorkspaceTab('overview')}
                          className="pb-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                        >
                          ← Back to Process
                        </button>
                      )}
                      <span className="pb-1 text-[11px] font-mono-tabular text-slate-400">
                        {(() => {
                          const shownSites = activeProject.has_multiple_sites ? projectSites.length : projectSites.length || 1;
                          return `· ${shownSites} site${shownSites === 1 ? '' : 's'} · `;
                        })()}
                        {Number(activeProject.solar_dc_kwp || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })} kWp /{' '}
                        {Math.round(Number(activeProject.solar_ac_kw || 0)).toLocaleString('en-IN')} kW
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
                      {([
                        { id: 'overview', label: lang === 'bn' ? 'ওভারভিউ ও সাইট' : 'Overview & Sites' },
                        { id: 'tasks', label: lang === 'bn' ? `টাস্ক (${taskStats.total})` : `Tasks (${taskStats.total})` },
                        { id: 'visits', label: lang === 'bn' ? `ভিজিট ফর্ম (${projectVisitForms.length})` : `Visit Forms (${projectVisitForms.length})` },
                        { id: 'docs', label: lang === 'bn' ? `ডকুমেন্ট (${projectDocs.length})` : `Documents (${projectDocs.length})` },
                      ] as const).map((tb) => {
                        const active = workspaceTab === tb.id;
                        return (
                          <button
                            key={tb.id}
                            type="button"
                            onClick={() => setWorkspaceTab(tb.id)}
                            className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                              active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {tb.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => toggleProjectFlag('structure_finalized', activeProject.structure_finalized)}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-blue-700 whitespace-nowrap"
                    >
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${activeProject.structure_finalized ? 'text-emerald-700' : 'text-slate-400'}`}
                      />
                      <span>{activeProject.structure_finalized ? 'Finalized' : 'Draft Structure'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleProjectFlag('backfill_locked', activeProject.backfill_locked)}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-blue-700 whitespace-nowrap"
                    >
                      {activeProject.backfill_locked ? (
                        <Lock className="h-3.5 w-3.5 text-amber-700" />
                      ) : (
                        <Unlock className="h-3.5 w-3.5 text-slate-400" />
                      )}
                      <span>{activeProject.backfill_locked ? 'Backfill Locked' : 'Backfill Open'}</span>
                    </button>
                  </div>
                </div>

                {editingProj && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (overridePw) {
                        await apiRequest(`/api/projects/${activeProject.id}`, {
                          method: 'PUT',
                          body: { ...editProjForm, password: overridePw },
                        });
                        setEditingProj(false);
                        setOverridePw('');
                        await onRefresh();
                        return;
                      }
                      onRequirePassword('verify', `Update Project ${activeProject.project_code}`, async (password) => {
                        await apiRequest(`/api/projects/${activeProject.id}`, {
                          method: 'PUT',
                          body: { ...editProjForm, password },
                        });
                        setEditingProj(false);
                        await onRefresh();
                      });
                    }}
                    className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <ProtectedOverrideInput
                        label="Project Code"
                        value={editProjForm.project_code || ''}
                        onChange={(val) => setEditProjForm({ ...editProjForm, project_code: val.toUpperCase() })}
                        autoHint="Auto-assigned sequential code (Master Password required to alter)"
                        verifiedPassword={overridePw}
                        onPasswordVerified={(pw) => setOverridePw(pw)}
                      />
                      <ProtectedOverrideInput
                        label="Document Short Code"
                        value={editProjForm.short_code || ''}
                        onChange={(val) => setEditProjForm({ ...editProjForm, short_code: val.toUpperCase() })}
                        autoHint="Used in document filenames (<DocName>_<ShortCode>_<DD-MM-YYYY>.ext)"
                        verifiedPassword={overridePw}
                        onPasswordVerified={(pw) => setOverridePw(pw)}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <input
                        type="text"
                        value={editProjForm.title || ''}
                        onChange={(e) => setEditProjForm({ ...editProjForm, title: e.target.value })}
                        className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={editProjForm.priority || 'Medium'}
                        onChange={(e) => setEditProjForm({ ...editProjForm, priority: e.target.value as Priority })}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="High">High</option>
                        <option value="Medium">Medium</option>
                        <option value="Low">Low</option>
                      </select>
                      <select
                        value={editProjForm.lifecycle_stage || 'in_progress'}
                        onChange={(e) =>
                          setEditProjForm({ ...editProjForm, lifecycle_stage: e.target.value as LifecycleStage })
                        }
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="upcoming">{t.lifecycle.upcoming}</option>
                        <option value="in_progress">{t.lifecycle.in_progress}</option>
                        <option value="completed">{t.lifecycle.completed}</option>
                        <option value="closed">{t.lifecycle.closed}</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label className="text-[11px] font-medium text-slate-700">Category</label>
                          <button
                            type="button"
                            disabled={editAiBusy}
                            onClick={async () => {
                              setEditAiBusy(true);
                              setEditAiMsg('');
                              try {
                                const res = await apiRequest<{
                                  category: string;
                                  solarType?: SolarType;
                                  reason?: string;
                                }>('/api/ai/categorize-project', {
                                  method: 'POST',
                                  body: {
                                    title: editProjForm.title || activeProject.title,
                                    notes: editProjForm.notes || activeProject.notes || '',
                                    client_name: editProjForm.client_name || activeProject.client_name || '',
                                  },
                                });
                                if (res.category) {
                                  setEditProjForm((prev) => ({
                                    ...prev,
                                    category: res.category,
                                    solar_type: isSolarCategory(res.category) ? res.solarType || '' : '',
                                  }));
                                  setEditAiMsg(res.reason ? `AI: ${res.reason}` : `AI selected ${res.category}`);
                                }
                              } catch (err) {
                                setEditAiMsg(err instanceof Error ? err.message : 'AI categorize failed');
                              } finally {
                                setEditAiBusy(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                          >
                            {editAiBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                            AI Auto
                          </button>
                        </div>
                        <select
                          value={editProjForm.category || 'General Project'}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditProjForm({
                              ...editProjForm,
                              category: val,
                              solar_type: isSolarCategory(val) ? editProjForm.solar_type || '' : '',
                            });
                          }}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {PROJECT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      {isSolarCategory(editProjForm.category) && (
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-amber-900">Solar Type</label>
                          <select
                            value={editProjForm.solar_type || ''}
                            onChange={(e) =>
                              setEditProjForm({ ...editProjForm, solar_type: e.target.value as SolarType })
                            }
                            className="w-full rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950"
                          >
                            <option value="">-- Select Type --</option>
                            {SOLAR_TYPES.map((st) => (
                              <option key={st.value} value={st.value}>
                                {st.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {editAiMsg && (
                        <div className="sm:col-span-3 text-[11px] font-medium text-emerald-700">{editAiMsg}</div>
                      )}
                    </div>
                    {editProjForm.lifecycle_stage === 'closed' && (
                      <input
                        type="text"
                        value={editProjForm.closed_reason || ''}
                        onChange={(e) => setEditProjForm({ ...editProjForm, closed_reason: e.target.value })}
                        placeholder={t.lifecycle.closedReason}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProj(false);
                          setOverridePw('');
                        }}
                        className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white">
                        {overridePw ? t.common.save : `${t.common.save} (Password)`}
                      </button>
                    </div>
                  </form>
                )}

                {/* Notes summary when on Overview tab (non-solar) */}
                {!isSolarCategory(activeProject.category) && workspaceTab === 'overview' && activeProject.notes && (
                  <div className="border-t border-slate-100 pt-3 text-xs text-slate-600 whitespace-pre-wrap">
                    <span className="font-semibold text-slate-800">Project Notes: </span>
                    {activeProject.notes}
                  </div>
                )}

                {/* Quick next-action launcher on Overview tab (non-solar only; Solar uses Unified Stepper) */}
                {!isSolarCategory(activeProject.category) && workspaceTab === 'overview' && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setVisitFormTargetSiteId(null);
                        setAutoOpenVisitForm(true);
                        setWorkspaceTab('visits');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                    >
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      + New Visit Form
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkspaceTab('tasks')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Apply Workflow Template
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenUpload('project', activeProject.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <FileUp className="h-3.5 w-3.5" />
                      Upload File(s)
                    </button>
                  </div>
                )}

                {/* Unlimited Multi-Site Directory + Excel/CSV Import + Inline Naming Later (non-solar only) */}
                {!isSolarCategory(activeProject.category) && workspaceTab === 'overview' && activeProject.has_multiple_sites === 1 && (
                  <div className="border-t border-slate-100 pt-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        {t.project.sites} ({projectSites.length})
                      </span>
                      {overviewDelegatesUploadToInitialStudy ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-600">
                            Sites are managed in <strong>Initial Study</strong>.
                          </span>
                          <button
                            type="button"
                            onClick={() => setWorkspaceTab('desk')}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 font-semibold text-blue-900 hover:bg-blue-100 whitespace-nowrap"
                          >
                            Open Initial Study
                          </button>
                        </div>
                      ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={`/api/projects/${activeProject.id}/sites/template-xlsx`}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Template (.xlsx)
                        </a>
                        <input
                          ref={siteFileRef}
                          type="file"
                          accept=".xlsx,.csv"
                          onChange={(e) => handleImportSitesFile(e.target.files?.[0] || null)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={importingSites}
                          onClick={() => siteFileRef.current?.click()}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                          {importingSites ? 'Importing...' : t.project.importSites}
                        </button>
                        <input
                          type="text"
                          value={newSiteName}
                          onChange={(e) => setNewSiteName(e.target.value)}
                          placeholder="New site name"
                          className="w-32 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <input
                          type="text"
                          value={newSiteLocation}
                          onChange={(e) => setNewSiteLocation(e.target.value)}
                          placeholder="Location"
                          className="w-28 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const payload = {
                              site_name: newSiteName.trim() || `Site ${projectSites.length + 1}`,
                              location: newSiteLocation.trim(),
                            };
                            try {
                              await apiRequest(`/api/projects/${activeProject.id}/sites`, {
                                method: 'POST',
                                body: payload,
                              });
                              setNewSiteName('');
                              setNewSiteLocation('');
                              setSiteImportMsg('');
                              await onRefresh();
                            } catch (err: any) {
                              if (err?.status === 403) {
                                onRequirePassword(
                                  'verify',
                                  `Site addition is protected on ${activeProject.project_code}. Enter Master Password to add "${payload.site_name}".`,
                                  async (password) => {
                                    await apiRequest(`/api/projects/${activeProject.id}/sites`, {
                                      method: 'POST',
                                      body: { ...payload, password },
                                    });
                                    setNewSiteName('');
                                    setNewSiteLocation('');
                                    setSiteImportMsg('');
                                    await onRefresh();
                                  }
                                );
                              } else {
                                setSiteImportMsg(err instanceof Error ? err.message : 'Failed to add site');
                              }
                            }
                          }}
                          className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white"
                        >
                          {t.project.addSite}
                        </button>
                      </div>
                      )}
                    </div>

                    {siteImportMsg && (
                      <p className="text-xs font-medium text-blue-800">{siteImportMsg}</p>
                    )}

                    {projectSites.length > 8 && (
                      <input
                        type="text"
                        value={siteSearch}
                        onChange={(e) => setSiteSearch(e.target.value)}
                        placeholder={`Search among ${projectSites.length} sites by code, name, or location...`}
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                    )}

                    <div className="max-h-72 overflow-y-auto grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs pr-1">
                      {visibleSites.map((s) => (
                        <div key={s.id} className="rounded-lg border border-slate-200 px-3 py-2 space-y-1.5">
                          {editingSiteId === s.id ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                await apiRequest(`/api/projects/${activeProject.id}/sites/${s.id}`, {
                                  method: 'PUT',
                                  body: editSiteForm,
                                });
                                setEditingSiteId(null);
                                await onRefresh();
                              }}
                              className="space-y-1.5"
                            >
                              <div className="grid grid-cols-3 gap-1.5">
                                <input
                                  type="text"
                                  value={editSiteForm.site_code || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, site_code: e.target.value })}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                                />
                                <input
                                  type="text"
                                  value={editSiteForm.site_name || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, site_name: e.target.value })}
                                  className="col-span-2 rounded border border-slate-300 px-2 py-1 text-xs"
                                />
                              </div>
                              <div className="grid grid-cols-3 gap-1.5">
                                <input
                                  type="text"
                                  placeholder="Location"
                                  value={editSiteForm.location || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, location: e.target.value })}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="Contact"
                                  value={editSiteForm.contact_person || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, contact_person: e.target.value })}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="Phone"
                                  value={editSiteForm.contact_number || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, contact_number: e.target.value })}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                                />
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="text"
                                  placeholder="Division (e.g., Dhaka)"
                                  value={editSiteForm.division || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, division: e.target.value })}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                                />
                                <input
                                  type="text"
                                  placeholder="GPS coordinates"
                                  value={editSiteForm.gps_coords || ''}
                                  onChange={(e) => setEditSiteForm({ ...editSiteForm, gps_coords: e.target.value })}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                                />
                              </div>
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingSiteId(null)}
                                  className="rounded border border-slate-300 px-2 py-0.5 text-[11px]"
                                >
                                  {t.common.cancel}
                                </button>
                                <button
                                  type="submit"
                                  className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-semibold text-white"
                                >
                                  {t.common.save}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  <span className="font-mono-tabular text-slate-500 mr-1.5">{s.site_code}</span>
                                  {s.site_name}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {s.location || 'Location pending'} · {s.contact_person || '-'}{' '}
                                  {s.contact_number ? `(${s.contact_number})` : ''}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVisitFormTargetSiteId(s.id);
                                    setAutoOpenVisitForm(true);
                                    setWorkspaceTab('visits');
                                  }}
                                  className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 hover:bg-blue-100"
                                  title="Open / create site visit survey form for this site"
                                >
                                  Survey ({projectVisitForms.filter((f) => f.site_id === s.id).length})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSiteId(s.id);
                                    setEditSiteForm({ ...s });
                                  }}
                                  className="p-1 text-slate-400 hover:text-blue-700"
                                  title="Rename / edit site"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRequirePassword('delete', `Delete site ${s.site_code} ${s.site_name}`, async (password) => {
                                      await apiRequest(`/api/projects/${activeProject.id}/sites/${s.id}`, {
                                        method: 'DELETE',
                                        body: { password },
                                      });
                                      await onRefresh();
                                    })
                                  }
                                  className="p-1 text-slate-400 hover:text-red-600"
                                  title="Delete site (Master Password required)"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Unified Process-Wise Solar Workspace (single horizontal stepper, zero duplicate bars/tabs) */}
              {isSolarCategory(activeProject.category) && workspaceTab !== 'docs' && workspaceTab !== 'tasks' && (
                <div className="space-y-3">
                  {visitBulkNotice && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                      <span className="font-medium">{visitBulkNotice}</span>
                      <button
                        type="button"
                        onClick={() => setVisitBulkNotice('')}
                        className="text-emerald-700 hover:underline font-semibold"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  <SolarUnifiedWorkspace
                    lang={lang}
                    project={activeProject}
                    sites={projectSites}
                    buildings={projectSolarBuildings}
                    progressRows={projectSolarProgress}
                    visitForms={projectVisitForms}
                    documents={projectDocs}
                    solarPanels={data.solarPanels || []}
                    solarPolicy={data.solarPolicy || null}
                    refreshToken={solarPipelineRefresh}
                    onGateChanged={(g) => setSolarGate(g as SolarGatePayload | null)}
                    onOpenBulkImport={(site) => {
                      setVisitBulkNotice('');
                      setVisitBulkModal({ site });
                    }}
                    onOpenTasksTab={() => setWorkspaceTab('tasks')}
                    onOpenDocsTab={() => setWorkspaceTab('docs')}
                    onOpenUpload={(entityType, entityId, category) => onOpenUpload(entityType, entityId, category)}
                    onRequirePassword={onRequirePassword}
                    onRefresh={onRefresh}
                  />
                </div>
              )}

              {/* Non-Solar Site Visit Forms */}
              {!isSolarCategory(activeProject.category) && workspaceTab === 'visits' && (
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <ProjectVisitFormsPanel
                    lang={lang}
                    project={activeProject}
                    sites={projectSites}
                    forms={projectVisitForms}
                    solarBuildings={projectSolarBuildings}
                    initialSiteId={visitFormTargetSiteId}
                    autoOpenNew={autoOpenVisitForm}
                    onConsumedAutoOpen={() => setAutoOpenVisitForm(false)}
                    onRequirePassword={onRequirePassword}
                    onRefresh={onRefresh}
                    onTasksCreated={() => setWorkspaceTab('tasks')}
                    onOpenFeasibilityReports={() => setWorkspaceTab('overview')}
                    onOpenBulkImport={(site) => {
                      setVisitBulkNotice('');
                      setVisitBulkModal({ site });
                    }}
                  />
                </div>
              )}

              {/* Combined vs. Site-Specific Sequential Tasks */}
              {workspaceTab === 'tasks' && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <FolderKanban className="h-4 w-4 text-blue-700" />
                    Sequential Workflow Tasks
                  </h3>
                  <span className="text-[11px] text-slate-500">{t.project.sequenceLockHint}</span>
                </div>

                {/* 1-Click Smart Workflow Template Bar */}
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-800 whitespace-nowrap">
                    <Layers className="h-3.5 w-3.5 text-blue-700" />
                    Template:
                  </span>
                  <select
                    value={selectedTemplateId || suggestedTemplate.id}
                    onChange={(e) => setSelectedTemplateId(e.target.value)}
                    className="flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
                  >
                    {WORKFLOW_TEMPLATES.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.label} ({tpl.tasks.length} steps)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={templateBusy}
                    onClick={handleApplyWorkflowTemplate}
                    className="rounded-md bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    {templateBusy ? 'Adding...' : 'Apply Steps'}
                  </button>
                  {templateMsg && (
                    <span className="w-full text-[11px] font-medium text-emerald-700">{templateMsg}</span>
                  )}
                </div>

                <form onSubmit={handleAddTask} className="grid grid-cols-1 gap-2 sm:grid-cols-6">
                  <input
                    type="text"
                    required
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder="Next sequential task title..."
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs sm:col-span-2"
                  />
                  {activeProject.has_multiple_sites === 1 && (
                    <select
                      value={newTaskScopeChoice}
                      onChange={(e) => setNewTaskScopeChoice(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                    >
                      <option value="COMBINED">Combined Work (Shared across project)</option>
                      <option value="ALL_SITES">{t.project.allSitesOption}</option>
                      {projectSites.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.site_code} — {s.site_name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    value={newTaskAssignee}
                    onChange={(e) => setNewTaskAssignee(e.target.value)}
                    placeholder="Assignee"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newTaskPhone}
                    onChange={(e) => setNewTaskPhone(e.target.value)}
                    placeholder="Phone"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                  <div className="flex gap-1">
                    <input
                      type="date"
                      value={newTaskDate}
                      onChange={(e) => setNewTaskDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono-tabular"
                    />
                    <button
                      type="submit"
                      className="shrink-0 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                    >
                      {t.common.add}
                    </button>
                  </div>
                </form>

                {/* Combined Project Tasks (Independent Sequence) */}
                <div className="space-y-1">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {t.project.combinedTasks} ({combinedTasks.length})
                  </div>
                  <div className="divide-y divide-slate-100">
                    {combinedTasks.length === 0 ? (
                      <p className="py-3 text-xs text-slate-500">No combined project tasks added yet.</p>
                    ) : (
                      combinedTasks.map((tk, idx) => renderTaskRow(tk, combinedTasks, idx))
                    )}
                  </div>
                </div>

                {/* Site-Specific Tasks (Independent Sequence per Site) */}
                {(activeProject.has_multiple_sites === 1 || siteSpecificTasks.length > 0) && (
                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      {t.project.siteTasks} ({siteSpecificTasks.length})
                    </div>
                    {siteTasksGrouped.length === 0 ? (
                      <p className="py-2 text-xs text-slate-500">No site-specific tasks added yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {siteTasksGrouped.map((grp, gIdx) => (
                          <div key={grp.site?.id || gIdx} className="rounded-lg border border-slate-200 px-3.5 py-2">
                            <div className="border-b border-slate-100 pb-1.5 text-xs font-semibold text-slate-800">
                              {grp.site ? `${grp.site.site_code} — ${grp.site.site_name}` : 'Site Tasks'}
                            </div>
                            <div className="divide-y divide-slate-100">
                              {grp.tasks.map((tk, idx) => renderTaskRow(tk, grp.tasks, idx))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}

              {/* Date-Wise Chronological Work Log */}
              {workspaceTab === 'tasks' && projectLogs.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Date-Wise Chronological Work Log ({projectLogs.length})
                  </h3>
                  <div className="divide-y divide-slate-100 text-xs">
                    {projectLogs.map((l) => {
                      const tk = projectTasks.find((tItem) => tItem.id === l.task_id);
                      const site = projectSites.find((s) => s.id === l.site_id);
                      return (
                        <div key={l.id} className="py-2">
                          <span className="font-mono-tabular font-semibold text-slate-700">{formatDateDMY(l.log_date)}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="font-medium text-slate-900">
                            {site ? `${site.site_name}: ` : ''}
                            {tk?.title || 'Task'}
                          </span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="text-slate-700">{l.note}</span>
                          {l.handover_to && (
                            <span className="text-slate-500">
                              {' '}
                              · Given to: {l.handover_to}
                              {l.handover_contact ? ` (${l.handover_contact})` : ''}
                            </span>
                          )}
                          {l.followup_feedback && (
                            <span className="text-slate-500"> · Feedback: {l.followup_feedback}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Project Documents + Smart Category Readiness Checklist */}
              {workspaceTab === 'docs' && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <FileText className="h-4 w-4 text-slate-600" />
                    Project & Master Documents ({projectDocs.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => onOpenUpload('project', activeProject.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <FileUp className="h-3.5 w-3.5" /> {lang === 'bn' ? 'ফাইল আপলোড (একাধিক)' : 'Upload File(s)'}
                  </button>
                </div>

                {/* Smart Category Document Readiness Checklist */}
                {docChecklist.length > 0 && (
                  <div className="space-y-2 border-y border-slate-200 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-800">
                        {lang === 'bn' ? 'প্রয়োজনীয় ডকুমেন্ট চেকলিস্ট' : 'Document Readiness Checklist'}
                      </span>
                      <span className="font-mono-tabular text-slate-600">
                        {docReadyCount}/{docChecklist.length} ready
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {docChecklist.map((slot) => (
                        <div
                          key={slot.category}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-medium text-slate-800 truncate">
                              {slot.uploaded ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              ) : (
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                              )}
                              <span className="truncate">{lang === 'bn' ? slot.labelBn : slot.label}</span>
                            </div>
                            <div className="pl-5 text-[10px] font-mono-tabular text-slate-500">
                              {slot.uploaded ? `${slot.count} uploaded` : 'Missing'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenUpload('project', activeProject.id, slot.category)}
                            className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                              slot.uploaded
                                ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                : 'bg-blue-700 text-white hover:bg-blue-800'
                            }`}
                          >
                            {slot.uploaded ? '+ Add' : 'Upload'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {projectDocs.length === 0 ? (
                  <p className="py-3 text-xs text-slate-500">No project documents uploaded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {projectDocs.map((d) => {
                      const docSite = projectSites.find((s) => s.id === d.site_id);
                      return (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                          <div>
                            <div className="font-medium text-slate-900">{d.formatted_filename}</div>
                            <div className="text-[11px] text-slate-500">
                              {docSite ? `Site: ${docSite.site_name}` : 'Project-Level Shared'} · {d.doc_category} · {d.paper_target} ·{' '}
                              {formatBytes(d.optimized_size_bytes)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <a
                              href={`/api/documents/${d.id}/download`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-blue-700 hover:underline"
                            >
                              Open / Download
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                onRequirePassword('delete', `Delete document ${d.formatted_filename}`, async (password) => {
                                  await apiRequest(`/api/documents/${d.id}`, {
                                    method: 'DELETE',
                                    body: { password },
                                  });
                                  await onRefresh();
                                })
                              }
                              className="p-1 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              )}
        </div>
      )}
      {showSolarExportModal && activeProject && (
        <SolarFeasibilityExportModal
          projectId={activeProject.id}
          projectTitle={activeProject.title}
          onClose={() => setShowSolarExportModal(false)}
        />
      )}
      {visitBulkModal && activeProject && (
        <SolarEntryModeModal
          project={activeProject}
          targetSite={visitBulkModal.site}
          onClose={() => setVisitBulkModal(null)}
          onChooseSingle={(siteId) => {
            setVisitBulkModal(null);
            setVisitFormTargetSiteId(siteId);
            setAutoOpenVisitForm(true);
            setWorkspaceTab('visits');
          }}
          onPreviewReady={(preview, targetSiteId) => {
            setVisitBulkModal(null);
            setVisitPendingSiteId(targetSiteId);
            setVisitExcelPreview(preview);
          }}
        />
      )}
      {visitExcelPreview && activeProject && (
        <SolarExcelImportWizardModal
          project={activeProject}
          preview={visitExcelPreview}
          initialTargetSiteId={visitPendingSiteId}
          onClose={() => {
            setVisitExcelPreview(null);
            setVisitPendingSiteId(null);
          }}
          onCommitted={async (res) => {
            await onRefresh();
            setVisitBulkNotice(
              `Imported ${res.buildingsCreated} new & ${res.buildingsUpdated} updated building(s) (${res.sitesCreated} new site(s), ${res.sitesMatched} matched). Ready in Feasibility & Design.`
            );
          }}
        />
      )}
    </div>
  );
};
