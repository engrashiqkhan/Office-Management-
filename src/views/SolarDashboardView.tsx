import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  FileText,
  FileUp,
  FolderKanban,
  Loader2,
  Plus,
  Sun,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateDMY } from '../lib/dateUtils';
import type { DeskGateRecord } from '../lib/deskFeasibility';
import { isSolarCategory } from '../lib/projectCategories';
import { SolarEntryModeModal } from '../components/SolarEntryModeModal';
import {
  SolarExcelImportWizardModal,
  type SolarExcelPreviewPayload,
} from '../components/SolarExcelImportWizardModal';
import { SolarUnifiedWorkspace } from '../components/SolarUnifiedWorkspace';
import { SolarQuotationsHub } from '../components/SolarQuotationsHub';
import type {
  BootstrapPayload,
  Language,
  Project,
  ProjectSite,
} from '../types/office';

interface SolarDashboardViewProps {
  lang: Language;
  data: BootstrapPayload;
  selectedProjectId: number | null;
  onSelectProject: (id: number | null) => void;
  onOpenNewSolarProject: () => void;
  onOpenProjectInProjects: (id: number) => void;
  onOpenUpload: (entityType: 'project', entityId: number, defaultCategory?: string) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

interface ProjectGateSummary {
  stageLabel: string;
  stepIndex: number;
  totalSteps: number;
  completedSteps: number;
  pct: number;
  opexStage?: string;
  capexStage?: string;
}

function summarizeGateForCard(project: Project, gate: DeskGateRecord | null | undefined): ProjectGateSummary {
  const sType = String(project.solar_type || '').toUpperCase();
  if (!gate) {
    return {
      stageLabel: sType === 'CAPEX' ? 'Survey, BOQ & Quotation' : 'MoU Signed',
      stepIndex: 1,
      totalSteps: sType === 'CAPEX' ? 3 : 6,
      completedSteps: 0,
      pct: 0,
    };
  }
  const primaryTrack = sType === 'CAPEX' ? gate.tracks?.CAPEX : gate.tracks?.OPEX;
  const stages = primaryTrack?.stages?.length ? primaryTrack.stages : gate.stages || [];
  const activeStages = stages.filter((s) => s.status !== 'Skipped');
  const completedCount = activeStages.filter((s) => s.status === 'Completed & Approved').length;
  const firstPendingIdx = activeStages.findIndex((s) => s.status !== 'Completed & Approved');
  const total = Math.max(1, activeStages.length);
  const currentIdx = firstPendingIdx === -1 ? total - 1 : firstPendingIdx;
  const currentLabel = activeStages[currentIdx]?.label || gate.stage || 'MoU Signed';
  const pct = Math.round((completedCount / total) * 100);

  return {
    stageLabel: firstPendingIdx === -1 ? `All done (${currentLabel})` : currentLabel,
    stepIndex: currentIdx + 1,
    totalSteps: total,
    completedSteps: completedCount,
    pct,
    opexStage: sType === 'BOTH' ? gate.tracks?.OPEX?.stage : undefined,
    capexStage: sType === 'BOTH' ? gate.tracks?.CAPEX?.stage : undefined,
  };
}

export const SolarDashboardView: React.FC<SolarDashboardViewProps> = ({
  lang,
  data,
  selectedProjectId,
  onSelectProject,
  onOpenNewSolarProject,
  onOpenProjectInProjects,
  onOpenUpload,
  onRequirePassword,
  onRefresh,
}) => {
  const [modelFilter, setModelFilter] = useState<'ALL' | 'OPEX' | 'CAPEX' | 'BOTH'>('ALL');
  const [hubMode, setHubMode] = useState<'projects' | 'quotations' | 'catalog'>('projects');
  const [subMode, setSubMode] = useState<'process' | 'docs' | 'tasks'>('process');
  const [gateMap, setGateMap] = useState<Record<number, DeskGateRecord>>({});
  const [loadingGates, setLoadingGates] = useState(false);

  const [visitBulkModal, setVisitBulkModal] = useState<{ site: ProjectSite | null } | null>(null);
  const [visitExcelPreview, setVisitExcelPreview] = useState<SolarExcelPreviewPayload | null>(null);
  const [visitPendingSiteId, setVisitPendingSiteId] = useState<number | null>(null);
  const [visitBulkNotice, setVisitBulkNotice] = useState('');

  const solarProjects = useMemo(
    () =>
      data.projects
        .filter((p) => isSolarCategory(p.category))
        .sort((a, b) => b.id - a.id),
    [data.projects]
  );

  const filteredProjects = useMemo(() => {
    if (modelFilter === 'ALL') return solarProjects;
    return solarProjects.filter((p) => String(p.solar_type || '').toUpperCase() === modelFilter);
  }, [solarProjects, modelFilter]);

  const activeProject = useMemo(() => {
    if (!selectedProjectId) return null;
    return solarProjects.find((p) => p.id === selectedProjectId) || null;
  }, [solarProjects, selectedProjectId]);

  // Fetch live gate states for all Solar projects so dashboard cards show exact step progress
  useEffect(() => {
    if (solarProjects.length === 0) {
      setGateMap({});
      return;
    }
    let alive = true;
    setLoadingGates(true);
    Promise.all(
      solarProjects.map(async (p) => {
        try {
          const res = await apiRequest<{ gate?: DeskGateRecord }>(`/api/projects/${p.id}/desk`);
          return [p.id, res?.gate] as const;
        } catch {
          return [p.id, undefined] as const;
        }
      })
    )
      .then((entries) => {
        if (!alive) return;
        const next: Record<number, DeskGateRecord> = {};
        for (const [id, g] of entries) {
          if (g) next[id] = g;
        }
        setGateMap(next);
      })
      .finally(() => {
        if (alive) setLoadingGates(false);
      });
    return () => {
      alive = false;
    };
  }, [solarProjects.map((p) => p.id).join(',')]);

  // Portfolio-wide KPI aggregates
  const portfolio = useMemo(() => {
    const projectIds = new Set(solarProjects.map((p) => p.id));
    const opex = solarProjects.filter((p) => String(p.solar_type || '').toUpperCase() === 'OPEX').length;
    const capex = solarProjects.filter((p) => String(p.solar_type || '').toUpperCase() === 'CAPEX').length;
    const both = solarProjects.filter((p) => String(p.solar_type || '').toUpperCase() === 'BOTH').length;
    const dcKwp = solarProjects.reduce((acc, p) => acc + Number(p.solar_dc_kwp || 0), 0);
    const acKw = solarProjects.reduce((acc, p) => acc + Number(p.solar_ac_kw || 0), 0);
    const sitesCount = data.projectSites.filter((s) => projectIds.has(s.project_id)).length;
    const buildingsCount = (data.solarBuildings || []).filter((b) => projectIds.has(b.project_id)).length;
    const docsCount = data.documents.filter((d) => d.entity_type === 'project' && projectIds.has(d.entity_id) && !d.is_archived).length;
    return { opex, capex, both, dcKwp, acKw, sitesCount, buildingsCount, docsCount };
  }, [solarProjects, data.projectSites, data.solarBuildings, data.documents]);

  // Active project scoped arrays
  const projectSites = useMemo(
    () => (activeProject ? data.projectSites.filter((s) => s.project_id === activeProject.id) : []),
    [activeProject, data.projectSites]
  );
  const projectBuildings = useMemo(
    () => (activeProject ? (data.solarBuildings || []).filter((b) => b.project_id === activeProject.id) : []),
    [activeProject, data.solarBuildings]
  );
  const projectProgress = useMemo(
    () => (activeProject ? (data.solarSiteProgress || []).filter((r) => r.project_id === activeProject.id) : []),
    [activeProject, data.solarSiteProgress]
  );
  const projectVisitForms = useMemo(
    () => (activeProject ? (data.projectVisitForms || []).filter((f) => f.project_id === activeProject.id) : []),
    [activeProject, data.projectVisitForms]
  );
  const projectDocs = useMemo(
    () => (activeProject ? data.documents.filter((d) => d.entity_type === 'project' && d.entity_id === activeProject.id && !d.is_archived) : []),
    [activeProject, data.documents]
  );
  const projectTasks = useMemo(
    () => (activeProject ? data.projectTasks.filter((t) => t.project_id === activeProject.id) : []),
    [activeProject, data.projectTasks]
  );

  return (
    <div className="space-y-5">
      {!activeProject ? (
        <>
          {/* Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="flex items-center gap-2 font-display text-xl font-bold text-slate-900">
                <Sun className="h-5 w-5 text-amber-600" />
                {lang === 'bn' ? 'সোলার হাব ও কোটেশন' : 'Solar Hub'}
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                {lang === 'bn'
                  ? 'সোলার প্রজেক্ট (OPEX/CAPEX/BOTH), প্রাইস কোটেশন, প্রোডাক্ট ক্যাটালগ ও ট্যাক্স/ভ্যাট SRO।'
                  : 'Manage Solar Projects (OPEX/CAPEX/BOTH), Price Quotations, Product Catalog & Tax/VAT SRO.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                {(
                  [
                    { id: 'projects', label: lang === 'bn' ? 'সোলার প্রজেক্ট' : 'Solar Projects' },
                    { id: 'quotations', label: lang === 'bn' ? 'প্রাইস কোটেশন' : 'Price Quotations' },
                    { id: 'catalog', label: lang === 'bn' ? 'ক্যাটালগ ও SRO' : 'Catalog & SRO' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setHubMode(t.id)}
                    className={`rounded-md px-3 py-1.5 font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      hubMode === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {hubMode === 'projects' && (
                <>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                    {(['ALL', 'OPEX', 'CAPEX', 'BOTH'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setModelFilter(m)}
                        className={`rounded-md px-2.5 py-1 font-semibold whitespace-nowrap transition-colors ${
                          modelFilter === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m === 'ALL' ? 'All' : m}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={onOpenNewSolarProject}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {lang === 'bn' ? 'নতুন সোলার প্রজেক্ট' : 'New Solar Project'}
                  </button>
                </>
              )}
            </div>
          </div>

          {hubMode !== 'projects' ? (
            <SolarQuotationsHub
              companies={data.companies}
              solarProjects={solarProjects}
              initialTab={hubMode === 'catalog' ? 'catalog' : 'quotations'}
              onOpenProject={(pid) => {
                setHubMode('projects');
                onSelectProject(pid);
              }}
              onRefreshBootstrap={onRefresh}
            />
          ) : (
            <>
          {/* Portfolio Summary KPI Strip (single flat hairline container) */}
          <div className="grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 sm:grid-cols-4 rounded-xl border border-slate-200 bg-white">
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">Solar Projects</div>
              <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{solarProjects.length}</div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
                {portfolio.opex} OPEX · {portfolio.capex} CAPEX · {portfolio.both} BOTH
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">Total Capacity</div>
              <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">
                {portfolio.dcKwp.toLocaleString('en-IN', { maximumFractionDigits: 1 })} <span className="text-xs font-normal text-slate-500">kWp</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
                {Math.round(portfolio.acKw).toLocaleString('en-IN')} kW AC inverter
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">Sites &amp; Buildings</div>
              <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{portfolio.sitesCount}</div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono-tabular">
                {portfolio.buildingsCount} building{portfolio.buildingsCount === 1 ? '' : 's'} tracked
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">Linked Documents</div>
              <div className="mt-0.5 font-mono-tabular text-xl font-semibold text-slate-900">{portfolio.docsCount}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {loadingGates ? 'Syncing stages...' : 'All stages synced'}
              </div>
            </div>
          </div>

          {/* Empty State or Full-Screen Solar Projects Grid */}
          {solarProjects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center space-y-3">
              <Sun className="mx-auto h-9 w-9 text-amber-500" />
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-slate-900">No Solar Projects Yet</h3>
                <p className="mx-auto max-w-md text-xs text-slate-500">
                  Create your first OPEX, CAPEX, or BOTH Solar project to unlock the step-by-step workflow, Initial Site Study, linked documents, BOQ &amp; COD tracking.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenNewSolarProject}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" /> Create First Solar Project
              </button>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              No {modelFilter} Solar projects yet. Click <strong>New Solar Project</strong> to add one.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filteredProjects.map((p) => {
                const summary = summarizeGateForCard(p, gateMap[p.id]);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectProject(p.id);
                      setSubMode('process');
                    }}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-amber-400 hover:bg-amber-50/25 space-y-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular">
                        <span className="font-semibold text-slate-800">{p.short_code || p.project_code}</span>
                        <span className="font-semibold text-amber-800">{String(p.solar_type || 'OPEX').toUpperCase()}</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 line-clamp-2">{p.title}</div>
                      {p.client_name && <div className="text-xs text-slate-500 truncate">{p.client_name}</div>}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span className="truncate font-medium">
                          Step {summary.stepIndex}/{summary.totalSteps}: {summary.stageLabel}
                        </span>
                        <span className="font-mono-tabular font-semibold text-slate-900">{summary.pct}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-amber-500" style={{ width: `${summary.pct}%` }} />
                      </div>
                      <div className="flex items-center justify-between pt-1 text-[11px] font-mono-tabular text-slate-500">
                        <span>
                          {Number(p.solar_dc_kwp || 0).toFixed(1)} kWp DC · {Math.round(Number(p.solar_ac_kw || 0))} kW AC
                        </span>
                        <span className="font-sans font-semibold text-blue-700">Open Workspace →</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
            </>
          )}
        </>
      ) : (
        <>
          {/* Full-Screen Active Solar Project Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectProject(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {lang === 'bn' ? 'সকল সোলার প্রজেক্ট' : 'All Solar Projects'}
              </button>
              {solarProjects.length > 1 && (
                <select
                  value={activeProject.id}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (nextId > 0) {
                      onSelectProject(nextId);
                      setSubMode('process');
                    }
                  }}
                  aria-label="Switch Solar Project"
                  className="max-w-[340px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
                >
                  {solarProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_code} — {p.title} ({String(p.solar_type || 'OPEX').toUpperCase()})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenNewSolarProject}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {lang === 'bn' ? 'নতুন সোলার প্রজেক্ট' : 'New Solar Project'}
            </button>
          </div>

          {/* ACTIVE PROJECT WORKSPACE — Full-Screen Prominent Title */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-slate-500">
                  <span className="font-semibold text-slate-700">{activeProject.short_code || activeProject.project_code}</span>
                  <span>·</span>
                  <span className="font-semibold text-amber-800">{activeProject.solar_type || 'OPEX'}</span>
                  {activeProject.client_name && (
                    <>
                      <span>·</span>
                      <span className="font-sans text-slate-600">{activeProject.client_name}</span>
                    </>
                  )}
                  {(activeProject.solar_dc_kwp || 0) > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-emerald-800 font-semibold">
                        {Number(activeProject.solar_dc_kwp || 0).toFixed(1)} kWp DC / {Math.round(Number(activeProject.solar_ac_kw || 0))} kW AC
                      </span>
                    </>
                  )}
                </div>
                <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  {activeProject.title}
                </h1>
              </div>

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <button
                    type="button"
                    onClick={() => setSubMode('process')}
                    className={`pb-1 font-semibold border-b-2 whitespace-nowrap ${
                      subMode === 'process'
                        ? 'border-slate-900 text-slate-900'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    Workflow Steps
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubMode('docs')}
                    className={`pb-1 font-medium border-b-2 whitespace-nowrap ${
                      subMode === 'docs'
                        ? 'border-slate-900 text-slate-900 font-semibold'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    All Docs ({projectDocs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubMode('tasks')}
                    className={`pb-1 font-medium border-b-2 whitespace-nowrap ${
                      subMode === 'tasks'
                        ? 'border-slate-900 text-slate-900 font-semibold'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    Tasks ({projectTasks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProjectInProjects(activeProject.id)}
                    className="inline-flex items-center gap-1 pb-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                  >
                    <FolderKanban className="h-3.5 w-3.5" /> Full Project View
                  </button>
                </div>
              </div>

              {visitBulkNotice && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  <span className="font-medium">{visitBulkNotice}</span>
                  <button type="button" onClick={() => setVisitBulkNotice('')} className="font-semibold text-emerald-700 hover:underline">
                    Dismiss
                  </button>
                </div>
              )}

              {subMode === 'process' && (
                <SolarUnifiedWorkspace
                  lang={lang}
                  project={activeProject}
                  sites={projectSites}
                  buildings={projectBuildings}
                  progressRows={projectProgress}
                  visitForms={projectVisitForms}
                  documents={projectDocs}
                  solarPanels={data.solarPanels || []}
                  solarPolicy={data.solarPolicy || null}
                  onGateChanged={(g) => {
                    if (g) {
                      setGateMap((prev) => ({ ...prev, [activeProject.id]: g }));
                    }
                  }}
                  onOpenBulkImport={(site) => {
                    setVisitBulkNotice('');
                    setVisitBulkModal({ site });
                  }}
                  onOpenTasksTab={() => setSubMode('tasks')}
                  onOpenDocsTab={() => setSubMode('docs')}
                  onOpenUpload={(entityType, entityId, category) => onOpenUpload(entityType, entityId, category)}
                  onRequirePassword={onRequirePassword}
                  onRefresh={onRefresh}
                />
              )}

              {subMode === 'docs' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <FileText className="h-4 w-4 text-slate-500" />
                      All Project Documents ({projectDocs.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => onOpenUpload('project', activeProject.id)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <FileUp className="h-3.5 w-3.5" /> Upload File
                    </button>
                  </div>
                  {projectDocs.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No documents uploaded yet. Upload files inside any workflow step or click Upload File above.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                      {projectDocs.map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                          <div className="min-w-0">
                            <a
                              href={`/api/documents/${d.id}/download`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-blue-800 hover:underline truncate block"
                            >
                              {d.formatted_filename}
                            </a>
                            <div className="text-[11px] text-slate-500">
                              {d.doc_category} · {formatBytes(d.optimized_size_bytes)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <a
                              href={`/api/documents/${d.id}/download`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                            >
                              Open <ExternalLink className="h-3 w-3" />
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
                              className="p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {subMode === 'tasks' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Project Tasks ({projectTasks.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => onOpenProjectInProjects(activeProject.id)}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Manage full task list in Projects →
                    </button>
                  </div>
                  {projectTasks.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">No tasks added yet for this Solar project.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                      {projectTasks.map((tk) => (
                        <div key={tk.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                          <div>
                            <div className={`font-medium ${tk.status === 'completed' ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                              {tk.title}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {tk.assigned_to || 'Unassigned'}
                              {tk.scheduled_date ? ` · Due ${formatDateDMY(tk.scheduled_date)}` : ''}
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-slate-600 capitalize">
                            {String(tk.status || 'pending').replace(/_/g, ' ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
          </div>
        </>
      )}

      {loadingGates && solarProjects.length > 0 && (
        <div className="sr-only">
          <Loader2 className="h-3 w-3 animate-spin" />
        </div>
      )}

      {visitBulkModal && activeProject && (
        <SolarEntryModeModal
          project={activeProject}
          targetSite={visitBulkModal.site}
          onClose={() => setVisitBulkModal(null)}
          onChooseSingle={() => {
            setVisitBulkModal(null);
            setSubMode('process');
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
              `Imported ${res.buildingsCreated} new & ${res.buildingsUpdated} updated building(s) (${res.sitesCreated} new site(s), ${res.sitesMatched} matched).`
            );
          }}
        />
      )}
    </div>
  );
};
