import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Lock,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import { formatDateDMY, todayYmd } from '../lib/dateUtils';
import {
  DEFAULT_DESK_ASSUMPTIONS,
  computeDeskFeasibility,
  defaultTrackStages,
  fmtNum,
  hasStageCompletionProof,
  normalizeDeskAssumptions,
  parsePpaBatches,
  type DeskAssumptions,
  type DeskFeasibilityRowRaw,
  type DeskGateRecord,
  type DeskProjectStage,
  type DeskStageActivityLog,
  type PpaBatch,
  type SolarTrackKey,
  type TrackGateState,
} from '../lib/deskFeasibility';
import {
  aggregateSolarProject,
  parseElectricalInfo,
  parseMccbRows,
  parseRoofBlocks,
} from '../lib/solarCalculations';
import { ProjectVisitFormsPanel } from './ProjectVisitFormsPanel';
import { SolarBuildingFormModal } from './SolarBuildingFormModal';
import { SolarDeskFeasibilityPanel } from './SolarDeskFeasibilityPanel';
import { SolarFeasibilityExportModal } from './SolarFeasibilityExportModal';
import { SolarProjectPanel } from './SolarProjectPanel';
import { SolarSmartElectricalDashboard } from './SolarSmartElectricalDashboard';
import type {
  DocumentRecord,
  Language,
  Project,
  ProjectSite,
  ProjectVisitForm,
  SolarBuilding,
  SolarPanelCatalogItem,
  SolarPolicyRule,
  SolarSiteProgress,
} from '../types/office';

interface SolarUnifiedWorkspaceProps {
  lang: Language;
  project: Project;
  sites: ProjectSite[];
  buildings: SolarBuilding[];
  progressRows: SolarSiteProgress[];
  visitForms: ProjectVisitForm[];
  documents: DocumentRecord[];
  solarPanels: SolarPanelCatalogItem[];
  solarPolicy: SolarPolicyRule | null;
  onGateChanged?: (gate: DeskGateRecord | null) => void;
  onOpenBulkImport: (site: ProjectSite | null) => void;
  onOpenTasksTab: () => void;
  onOpenDocsTab: () => void;
  onOpenUpload: (entityType: 'project', entityId: number, category?: string) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
  refreshToken?: number;
}

const TENURE_OPTIONS = [15, 20, 25, 30] as const;

const PAYMENT_STATUS_OPTIONS = ['Pending', 'Partial', 'Received'] as const;

function nextActionHintForStage(key: string, track: SolarTrackKey): string {
  switch (key) {
    case 'mou_signed':
      return 'Add MoU Ref / Signed Date or upload signed MoU PDF to unlock the next step.';
    case 'initial_study_feasibility':
      return 'Upload Site List Excel or add sites (Division · District · Site Name), mark any physically visited sites & complete their Survey Forms, then proceed to Feasibility Report.';
    case 'feasibility_report':
      return 'Generate/review the AI Technical Feasibility Report (Word/PDF). Approve to unlock PPA Signed, or Decline to return to Initial Study.';
    case 'ppa_signed':
      return 'Select tenure (15/20/25/30 yrs), tariff, PPA Ref/Date or signed PPA PDF. Completing auto-syncs selected sites to Survey.';
    case 'survey_boq_quotation':
      return 'Enter Price Quotation Ref/Date/Amount, complete any site visit forms & BOQ, then unlock Work Order.';
    case 'survey_boq_design':
      return 'Complete field visit forms, enter all buildings per Survey Form, check Smart Electrical Dashboard & finalize BOQ/SLD design.';
    case 'work_order':
      return 'Enter Work Order / PO Ref & Date or upload signed WO copy to unlock execution.';
    case 'execution':
      return track === 'CAPEX'
        ? 'Update site execution progress, handover date, and payment received status.'
        : 'Update site execution progress forms and record final COD date.';
    default:
      return 'Add Reference No., Date, uploaded document, or Activity Log note to complete this step.';
  }
}

function docCategoryForStage(stepKey: string, track: SolarTrackKey): string {
  switch (stepKey) {
    case 'mou_signed':
      return 'MoU & Agreements';
    case 'initial_study_feasibility':
      return 'Initial Study & Feasibility';
    case 'feasibility_report':
      return 'Feasibility Report';
    case 'ppa_signed':
      return 'PPA & Commercial';
    case 'survey_boq_design':
    case 'survey_boq_quotation':
      return track === 'CAPEX' ? 'Quotation, BOQ & Design' : 'Engineering & Survey';
    case 'work_order':
      return 'Work Order & PO';
    case 'execution':
      return track === 'CAPEX' ? 'Handover & Payment' : 'COD & Execution';
    default:
      return 'Workflow Document';
  }
}

function docMatchesStage(doc: DocumentRecord, stage: DeskProjectStage): boolean {
  const sk = String(doc.stage_key || '').trim();
  if (sk && sk === stage.key) return true;
  if (sk && sk !== stage.key) return false;
  const hay = `${doc.doc_category || ''} ${doc.formatted_filename || ''} ${doc.notes || ''}`.toLowerCase();
  switch (stage.key) {
    case 'mou_signed':
      return /\bmou\b|memorandum/.test(hay);
    case 'initial_study_feasibility':
      return /initial|desk|feasib/.test(hay);
    case 'ppa_signed':
      return /\bppa\b|power\s*purchase/.test(hay);
    case 'work_order':
      return /work\s*order|\bwo\b|\bpo\b|purchase\s*order/.test(hay);
    case 'survey_boq_quotation':
      return /quot|boq|survey|design|sld|draw/.test(hay);
    case 'survey_boq_design':
      return /boq|survey|design|sld|draw|visit/.test(hay);
    case 'execution':
      return /\bcod\b|handover|commission|warranty|payment|invoice|bill|completion/.test(hay);
    default: {
      const lbl = stage.label.trim().toLowerCase();
      return lbl.length >= 4 && hay.includes(lbl);
    }
  }
}

function formatBytesShort(n?: number): string {
  const bytes = Number(n || 0);
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function slugKeyFromLabel(label: string, existingKeys: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'custom_step';
  let candidate = base;
  let i = 2;
  while (existingKeys.has(candidate)) {
    candidate = `${base}_${i}`;
    i += 1;
  }
  return candidate;
}

export const SolarUnifiedWorkspace: React.FC<SolarUnifiedWorkspaceProps> = ({
  lang,
  project,
  sites,
  buildings,
  progressRows,
  visitForms,
  documents,
  solarPanels,
  solarPolicy,
  onGateChanged,
  onOpenBulkImport,
  onOpenTasksTab,
  onOpenDocsTab,
  onOpenUpload,
  onRequirePassword,
  onRefresh,
  refreshToken = 0,
}) => {
  const solarType = String(project.solar_type || '').trim().toUpperCase();
  const isBoth = solarType === 'BOTH';
  const defaultTrack: SolarTrackKey = solarType === 'CAPEX' ? 'CAPEX' : 'OPEX';

  const [activeTrack, setActiveTrack] = useState<SolarTrackKey>(defaultTrack);
  const [gate, setGate] = useState<DeskGateRecord | null>(null);
  const [deskRows, setDeskRows] = useState<DeskFeasibilityRowRaw[]>([]);
  const [deskAssumptions, setDeskAssumptions] = useState<DeskAssumptions>(DEFAULT_DESK_ASSUMPTIONS);
  const [loadingGate, setLoadingGate] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncingBatch, setSyncingBatch] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [gateRevision, setGateRevision] = useState(0);

  // Multi-batch PPA editor state
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [batchDraft, setBatchDraft] = useState<PpaBatch>({
    id: 'ppa_batch_1',
    batch_name: 'PPA-01',
    ppa_ref: '',
    ppa_date: '',
    tenure_years: 20,
    tariff_bdt: null,
    wo_together: false,
    wo_ref: '',
    wo_date: '',
    site_names: [],
    notes: '',
  });
  const [dropPromptSite, setDropPromptSite] = useState<{ siteName: string; reason: string } | null>(null);
  const [ppaSiteSearch, setPpaSiteSearch] = useState('');
  const [ppaDivFilter, setPpaDivFilter] = useState<string>('ALL');
  const [ppaStatusFilter, setPpaStatusFilter] = useState<'all' | 'available' | 'selected' | 'hold' | 'dropped'>('all');
  const [ppaGroupByDivision, setPpaGroupByDivision] = useState<boolean>(true);
  const [collapsedPpaDivs, setCollapsedPpaDivs] = useState<Record<string, boolean>>({});

  // Keep latest callback ref so loadGate never enters an infinite re-render loop
  const onGateChangedRef = useRef(onGateChanged);
  useEffect(() => {
    onGateChangedRef.current = onGateChanged;
  }, [onGateChanged]);
  const lastDraftSyncKeyRef = useRef<string>('');

  const [viewingKey, setViewingKey] = useState<string>('');
  const [unlockedKeys, setUnlockedKeys] = useState<Record<string, string>>({});
  const [surveySubView, setSurveySubView] = useState<'visits' | 'boq' | 'dashboard'>('boq');
  const [showFeasibilityStudio, setShowFeasibilityStudio] = useState(false);
  const [feasDecisionDate, setFeasDecisionDate] = useState(() => todayYmd());
  const [feasDecisionNote, setFeasDecisionNote] = useState('');
  const [allowSurveyFormJump, setAllowSurveyFormJump] = useState(false);
  const [visitTargetSiteId, setVisitTargetSiteId] = useState<number | null>(null);
  const [autoOpenVisitForm, setAutoOpenVisitForm] = useState(false);
  const [exactSurveyModal, setExactSurveyModal] = useState<{
    siteId: number;
    building: SolarBuilding | null;
    initialSection?: 1 | 2 | 3 | 4 | 5;
  } | null>(null);
  const [removeSurveyTarget, setRemoveSurveyTarget] = useState<{ site: ProjectSite; reason: string } | null>(null);
  const [removingSurveyBusy, setRemovingSurveyBusy] = useState(false);
  const [restoringSurveyId, setRestoringSurveyId] = useState<number | null>(null);
  const [showRemovedSurveyList, setShowRemovedSurveyList] = useState(false);

  // Manage Workflow drawer
  const [showManageDrawer, setShowManageDrawer] = useState(false);
  const [draftStages, setDraftStages] = useState<DeskProjectStage[]>([]);
  const [newStepLabel, setNewStepLabel] = useState('');
  const [insertAnchor, setInsertAnchor] = useState<{ idx: number; where: 'before' | 'after' } | null>(null);
  const [skipReasonTarget, setSkipReasonTarget] = useState<{ key: string; reason: string } | null>(null);

  // Quick Add Log note
  const [logDate, setLogDate] = useState(todayYmd());
  const [logNote, setLogNote] = useState('');

  // Quick Inline Document Upload
  const stepUploadRef = useRef<HTMLInputElement | null>(null);
  const [uploadingStepKey, setUploadingStepKey] = useState<string>('');
  const [stepUploading, setStepUploading] = useState(false);

  // Local editable draft of current track commercial fields
  const [draftFields, setDraftFields] = useState<{
    mou_ref: string;
    mou_date: string;
    sample_mou_note: string;
    ppa_ref: string;
    ppa_date: string;
    ppa_tenure_years: string;
    ppa_tariff_bdt: string;
    wo_together_with_ppa: boolean;
    work_order_ref: string;
    work_order_date: string;
    quotation_ref: string;
    quotation_date: string;
    quotation_amount_bdt: string;
    cod_or_handover_date: string;
    payment_status: string;
    payment_received_date: string;
    payment_received_bdt: string;
    internal_notes: string;
  }>({
    mou_ref: '',
    mou_date: '',
    sample_mou_note: '',
    ppa_ref: '',
    ppa_date: '',
    ppa_tenure_years: '20',
    ppa_tariff_bdt: '',
    wo_together_with_ppa: false,
    work_order_ref: '',
    work_order_date: '',
    quotation_ref: '',
    quotation_date: '',
    quotation_amount_bdt: '',
    cod_or_handover_date: '',
    payment_status: 'Pending',
    payment_received_date: '',
    payment_received_bdt: '',
    internal_notes: '',
  });

  // Local editable stage metadata for currently viewed stage
  const [stageEdit, setStageEdit] = useState<{
    stage_ref: string;
    start_date: string;
    completion_date: string;
    responsible_name: string;
    responsible_mobile: string;
  }>({
    stage_ref: '',
    start_date: '',
    completion_date: '',
    responsible_name: '',
    responsible_mobile: '',
  });

  // Reset track when project changes
  useEffect(() => {
    setActiveTrack(defaultTrack);
    setUnlockedKeys({});
    setViewingKey('');
    setNotice(null);
    setShowManageDrawer(false);
    setDropPromptSite(null);
    lastDraftSyncKeyRef.current = '';
  }, [project.id, defaultTrack]);

  const loadGate = useCallback(async () => {
    setLoadingGate(true);
    try {
      const data = await apiRequest<{
        gate: DeskGateRecord;
        rows?: DeskFeasibilityRowRaw[];
        assumptions?: DeskAssumptions;
      }>(`/api/projects/${project.id}/desk`);
      const nextGate = data?.gate || null;
      setGate(nextGate);
      if (Array.isArray(data?.rows)) setDeskRows(data.rows);
      if (data?.assumptions) setDeskAssumptions(normalizeDeskAssumptions(data.assumptions));
      setGateRevision((r) => r + 1);
      onGateChangedRef.current?.(nextGate);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not load project workflow.' });
    } finally {
      setLoadingGate(false);
    }
  }, [project.id]);

  useEffect(() => {
    void loadGate();
  }, [loadGate, refreshToken]);

  const currentTrack: TrackGateState | null = useMemo(() => {
    if (!gate) return null;
    if (gate.tracks?.[activeTrack]) return gate.tracks[activeTrack] as TrackGateState;
    return {
      stage: gate.stage,
      mou_date: gate.mou_date || '',
      mou_ref: gate.mou_ref || '',
      ppa_date: gate.ppa_date || '',
      ppa_ref: gate.ppa_ref || '',
      ppa_tenure_years: gate.ppa_tenure_years ?? 20,
      ppa_tariff_bdt: gate.ppa_tariff_bdt ?? null,
      wo_together_with_ppa: Number(gate.wo_together_with_ppa || 0),
      work_order_ref: gate.work_order_ref || '',
      work_order_date: '',
      capex_include_presteps: Number(gate.capex_include_presteps || 0),
      quotation_ref: gate.quotation_ref || '',
      quotation_date: gate.quotation_date || '',
      quotation_amount_bdt: gate.quotation_amount_bdt ?? null,
      cod_or_handover_date: gate.cod_or_handover_date || '',
      payment_status: gate.payment_status || 'Pending',
      payment_received_date: gate.payment_received_date || '',
      payment_received_bdt: gate.payment_received_bdt ?? null,
      sample_mou_note: gate.sample_mou_note || '',
      internal_notes: gate.internal_notes || '',
      initial_study_closed: Number(gate.initial_study_closed || 0),
      initial_closed_at: gate.initial_closed_at || '',
      ppaVerified: Boolean(gate.ppa_ref || gate.ppa_date),
      woVerified: Boolean(gate.work_order_ref || gate.wo_together_with_ppa),
      executionAllowed: activeTrack === 'CAPEX'
        ? Boolean(gate.work_order_ref)
        : Boolean(gate.ppa_ref || gate.ppa_date || (gate.ppa_batches && gate.ppa_batches.length > 0)),
      stages: gate.stages || [],
    };
  }, [gate, activeTrack]);

  const stages = useMemo(() => {
    const raw = currentTrack?.stages || [];
    return raw.length > 0 ? raw : defaultTrackStages(activeTrack, false);
  }, [currentTrack?.stages, activeTrack]);

  // Sync draft commercial fields ONLY when project/track changes or server data explicitly reloads/saves
  useEffect(() => {
    if (!currentTrack) return;
    const syncKey = `${project.id}:${activeTrack}:${gateRevision}`;
    if (lastDraftSyncKeyRef.current === syncKey) return;
    lastDraftSyncKeyRef.current = syncKey;
    setDraftFields({
      mou_ref: currentTrack.mou_ref || '',
      mou_date: currentTrack.mou_date || '',
      sample_mou_note: currentTrack.sample_mou_note || '',
      ppa_ref: currentTrack.ppa_ref || '',
      ppa_date: currentTrack.ppa_date || '',
      ppa_tenure_years: currentTrack.ppa_tenure_years ? String(currentTrack.ppa_tenure_years) : '20',
      ppa_tariff_bdt: currentTrack.ppa_tariff_bdt !== null && currentTrack.ppa_tariff_bdt !== undefined ? String(currentTrack.ppa_tariff_bdt) : '',
      wo_together_with_ppa: Number(currentTrack.wo_together_with_ppa) === 1,
      work_order_ref: currentTrack.work_order_ref || '',
      work_order_date: currentTrack.work_order_date || '',
      quotation_ref: currentTrack.quotation_ref || '',
      quotation_date: currentTrack.quotation_date || '',
      quotation_amount_bdt:
        currentTrack.quotation_amount_bdt !== null && currentTrack.quotation_amount_bdt !== undefined
          ? String(currentTrack.quotation_amount_bdt)
          : '',
      cod_or_handover_date: currentTrack.cod_or_handover_date || '',
      payment_status: currentTrack.payment_status || 'Pending',
      payment_received_date: currentTrack.payment_received_date || '',
      payment_received_bdt:
        currentTrack.payment_received_bdt !== null && currentTrack.payment_received_bdt !== undefined
          ? String(currentTrack.payment_received_bdt)
          : '',
      internal_notes: currentTrack.internal_notes || '',
    });
  }, [currentTrack, project.id, activeTrack, gateRevision]);

  // Saved PPA batches + Feasible Site Rollup from Initial Study
  const savedPpaBatches: PpaBatch[] = useMemo(() => {
    const fromTrack = gate?.tracks?.OPEX?.ppa_batches;
    if (Array.isArray(fromTrack)) return parsePpaBatches(fromTrack);
    return parsePpaBatches(gate?.ppa_batches || []);
  }, [gate]);

  useEffect(() => {
    if (savedPpaBatches.length > 0) {
      const existing = savedPpaBatches.find((b) => b.id === selectedBatchId);
      const target = existing || savedPpaBatches[0];
      if (!existing) setSelectedBatchId(target.id);
      setBatchDraft({ ...target, site_names: [...target.site_names] });
    } else if (!selectedBatchId) {
      const initId = `ppa_batch_${Date.now()}`;
      setSelectedBatchId(initId);
      setBatchDraft({
        id: initId,
        batch_name: 'PPA-01',
        ppa_ref: currentTrack?.ppa_ref || '',
        ppa_date: currentTrack?.ppa_date || '',
        tenure_years: currentTrack?.ppa_tenure_years ?? 20,
        tariff_bdt: currentTrack?.ppa_tariff_bdt ?? null,
        wo_together: Number(currentTrack?.wo_together_with_ppa) === 1,
        wo_ref: currentTrack?.work_order_ref || '',
        wo_date: currentTrack?.work_order_date || '',
        site_names: [],
        notes: '',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gateRevision, project.id]);

  const feasibleSitesForPpa = useMemo(() => {
    const opexRows = deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() !== 'CAPEX');
    const calc = computeDeskFeasibility(opexRows, deskAssumptions);
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
    const siteMap = new Map<
      string,
      {
        normKey: string;
        siteName: string;
        division: string;
        district: string;
        buildingCount: number;
        totalAreaSqft: number;
        totalDcKw: number;
        opexFeasible: boolean;
        physicalDone: boolean;
        ppaStatus: 'pending' | 'in_ppa' | 'hold_next_ppa' | 'dropped';
        ppaBatchId: string;
        excludedReason: string;
      }
    >();
    calc.rows.forEach((cr) => {
      const key = norm(cr.site_name || 'Unnamed Site');
      const existing = siteMap.get(key);
      const isExcluded = Number(cr.is_excluded) === 1;
      const rawStatus = String(cr.ppa_status || 'pending');
      const normalizedStatus: 'pending' | 'in_ppa' | 'hold_next_ppa' | 'dropped' =
        rawStatus === 'in_ppa' || rawStatus === 'hold_next_ppa' || rawStatus === 'dropped'
          ? rawStatus
          : isExcluded
            ? 'dropped'
            : 'pending';
      const isFeas = Boolean(cr.opexFeasible || cr.isSpecial17to20 || Number(cr.physical_visit_done) === 1);
      if (!existing) {
        siteMap.set(key, {
          normKey: key,
          siteName: cr.site_name,
          division: cr.division || '',
          district: cr.district || '',
          buildingCount: 1,
          totalAreaSqft: Number(cr.roof_area_sqft || 0),
          totalDcKw: Number(cr.dcKw || 0),
          opexFeasible: isFeas,
          physicalDone: Number(cr.physical_visit_done) === 1 || cr.visit_mode === 'physical',
          ppaStatus: normalizedStatus,
          ppaBatchId: String(cr.ppa_batch_id || ''),
          excludedReason: String(cr.excluded_reason || ''),
        });
      } else {
        existing.buildingCount += 1;
        existing.totalAreaSqft += Number(cr.roof_area_sqft || 0);
        existing.totalDcKw += Number(cr.dcKw || 0);
        existing.opexFeasible = existing.opexFeasible || isFeas;
        existing.physicalDone = existing.physicalDone || Number(cr.physical_visit_done) === 1 || cr.visit_mode === 'physical';
        if (normalizedStatus === 'in_ppa') {
          existing.ppaStatus = 'in_ppa';
          existing.ppaBatchId = String(cr.ppa_batch_id || existing.ppaBatchId);
        } else if (existing.ppaStatus !== 'in_ppa' && normalizedStatus !== 'pending') {
          existing.ppaStatus = normalizedStatus;
          if (cr.excluded_reason) existing.excludedReason = String(cr.excluded_reason);
        }
      }
    });
    return Array.from(siteMap.values()).filter((s) => s.opexFeasible || s.ppaStatus === 'in_ppa' || s.ppaStatus === 'hold_next_ppa' || s.ppaStatus === 'dropped');
  }, [deskRows, deskAssumptions]);

  const handleSelectBatch = (bt: PpaBatch) => {
    setSelectedBatchId(bt.id);
    setBatchDraft({ ...bt, site_names: [...bt.site_names] });
    setDropPromptSite(null);
  };

  const handleCreateNewBatch = () => {
    const nextNum = savedPpaBatches.length + 1;
    const newId = `ppa_batch_${Date.now()}`;
    const newBatch: PpaBatch = {
      id: newId,
      batch_name: `PPA-${String(nextNum).padStart(2, '0')}`,
      ppa_ref: '',
      ppa_date: '',
      tenure_years: 20,
      tariff_bdt: null,
      wo_together: false,
      wo_ref: '',
      wo_date: '',
      site_names: [],
      notes: '',
    };
    setSelectedBatchId(newId);
    setBatchDraft(newBatch);
    setDropPromptSite(null);
  };

  const handleToggleSiteInBatch = (siteName: string) => {
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
    const target = norm(siteName);
    setBatchDraft((prev) => {
      const exists = prev.site_names.some((nm) => norm(nm) === target);
      return {
        ...prev,
        site_names: exists
          ? prev.site_names.filter((nm) => norm(nm) !== target)
          : [...prev.site_names, siteName],
      };
    });
  };

  const handleBulkSelectPpaSites = (siteNames: string[], mode: 'select' | 'deselect') => {
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
    const targetKeys = new Set(siteNames.map(norm));
    setBatchDraft((prev) => {
      if (mode === 'deselect') {
        return {
          ...prev,
          site_names: prev.site_names.filter((nm) => !targetKeys.has(norm(nm))),
        };
      }
      const existingKeys = new Set(prev.site_names.map(norm));
      const additions = siteNames.filter((nm) => !existingKeys.has(norm(nm)));
      return {
        ...prev,
        site_names: [...prev.site_names, ...additions],
      };
    });
  };

  const handleSaveAndSyncBatch = async () => {
    setSyncingBatch(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        gate: DeskGateRecord;
        rows: DeskFeasibilityRowRaw[];
        batchId: string;
        syncedCount: number;
        totalInBatch: number;
      }>(`/api/projects/${project.id}/desk/ppa-batches/sync`, {
        method: 'POST',
        body: { batch: batchDraft },
      });
      setGate(res.gate);
      setDeskRows(res.rows || []);
      setGateRevision((r) => r + 1);
      setSelectedBatchId(res.batchId);
      onGateChangedRef.current?.(res.gate);
      setNotice({
        ok: true,
        text: `Saved "${batchDraft.batch_name}" (${res.totalInBatch} site${res.totalInBatch === 1 ? '' : 's'}). Auto-synced ${res.syncedCount} row(s) directly to Physical Survey!`,
      });
      await onRefresh();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to save & sync PPA batch.' });
    } finally {
      setSyncingBatch(false);
    }
  };

  const handleUpdatePpaSiteStatus = async (
    siteName: string,
    status: 'pending' | 'hold_next_ppa' | 'dropped',
    reason?: string
  ) => {
    setSyncingBatch(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; gate: DeskGateRecord; rows: DeskFeasibilityRowRaw[] }>(
        `/api/projects/${project.id}/desk/ppa-site-status`,
        {
          method: 'POST',
          body: { site_name: siteName, ppa_status: status, reason: reason || '' },
        }
      );
      setGate(res.gate);
      setDeskRows(res.rows || []);
      setGateRevision((r) => r + 1);
      setDropPromptSite(null);
      // Remove from current draft if held/dropped
      if (status !== 'pending') {
        const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
        setBatchDraft((prev) => ({
          ...prev,
          site_names: prev.site_names.filter((nm) => norm(nm) !== norm(siteName)),
        }));
      }
      onGateChangedRef.current?.(res.gate);
      setNotice({
        ok: true,
        text:
          status === 'hold_next_ppa'
            ? `"${siteName}" marked Hold for Next PPA.`
            : status === 'dropped'
              ? `"${siteName}" marked Dropped (won't sync to Survey).`
              : `"${siteName}" restored to Pending for PPA selection.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to update site status.' });
    } finally {
      setSyncingBatch(false);
    }
  };

  const handleMoveSiteToCapex = async (siteName: string) => {
    setSyncingBatch(true);
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${project.id}/desk/rows/move-track`, {
        method: 'POST',
        body: { site_name: siteName, track: 'CAPEX' },
      });
      await loadGate();
      await onRefresh();
      setNotice({ ok: true, text: `Moved "${siteName}" to CAPEX Track.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to move site to CAPEX.' });
    } finally {
      setSyncingBatch(false);
    }
  };

  // Determine sequential active step index (first step not Completed & not Skipped)
  const activeStepIndex = useMemo(() => {
    if (stages.length === 0) return 0;
    const idx = stages.findIndex((s) => s.status !== 'Completed & Approved' && s.status !== 'Skipped');
    return idx === -1 ? stages.length - 1 : idx;
  }, [stages]);

  // Default viewingKey to active step whenever switching track or loading
  useEffect(() => {
    if (stages.length === 0) return;
    if (!viewingKey || !stages.some((s) => s.key === viewingKey)) {
      setViewingKey(stages[activeStepIndex]?.key || stages[0].key);
    }
  }, [stages, activeStepIndex, viewingKey]);

  const viewingIndex = Math.max(0, stages.findIndex((s) => s.key === viewingKey));
  const viewingStage = stages[viewingIndex] || null;
  const activeStage = stages[activeStepIndex] || null;

  // Sync stageEdit when switching viewed stage
  useEffect(() => {
    if (!viewingStage) return;
    setStageEdit({
      stage_ref: viewingStage.stage_ref || '',
      start_date: viewingStage.start_date || '',
      completion_date: viewingStage.completion_date || '',
      responsible_name: viewingStage.responsible_name || '',
      responsible_mobile: viewingStage.responsible_mobile || '',
    });
  }, [viewingStage?.key, viewingStage?.stage_ref, viewingStage?.start_date, viewingStage?.completion_date, viewingStage?.responsible_name, viewingStage?.responsible_mobile]);

  const isOpexOptionalWo = (st: DeskProjectStage | null | undefined) =>
    Boolean(st && activeTrack === 'OPEX' && st.key === 'work_order');
  const trackDeskRowsCount = useMemo(
    () =>
      isBoth
        ? deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() === activeTrack).length
        : deskRows.length,
    [deskRows, isBoth, activeTrack]
  );
  const activeSurveySites = useMemo(
    () => sites.filter((s) => !String(s.survey_removed_at || '').trim()),
    [sites]
  );
  const removedSurveySites = useMemo(
    () => sites.filter((s) => Boolean(String(s.survey_removed_at || '').trim())),
    [sites]
  );
  const visitedDeskSiteNormSet = useMemo(() => {
    const set = new Set<string>();
    const scopedRows = isBoth
      ? deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() === activeTrack)
      : deskRows;
    scopedRows.forEach((r) => {
      if (Number(r.physical_visit_done) === 1 || r.visit_mode === 'physical') {
        const k = String(r.site_name || '').trim().toLowerCase();
        if (k) set.add(k);
      }
    });
    return set;
  }, [deskRows, isBoth, activeTrack]);
  const surveyStageSummary = useMemo(
    () =>
      aggregateSolarProject(
        activeSurveySites,
        buildings,
        progressRows,
        project.solar_assumptions_json,
        project.solar_type
      ),
    [activeSurveySites, buildings, progressRows, project.solar_assumptions_json, project.solar_type]
  );
  const handleConfirmSurveyRemove = () => {
    if (!removeSurveyTarget) return;
    const reason = removeSurveyTarget.reason.trim();
    if (!reason) {
      setNotice({ ok: false, text: 'Please write a reason before removing this site from Survey.' });
      return;
    }
    const targetSite = removeSurveyTarget.site;
    onRequirePassword(
      'delete',
      `Remove "${targetSite.site_name}" from Survey (kept safe in Initial Study)`,
      async (password) => {
        setRemovingSurveyBusy(true);
        try {
          await apiRequest(`/api/projects/${project.id}/sites/${targetSite.id}/survey-remove`, {
            method: 'POST',
            body: { reason, password },
          });
          setRemoveSurveyTarget(null);
          setNotice({ ok: true, text: `Removed "${targetSite.site_name}" from Survey (still kept safely in Initial Study).` });
          onRefresh();
        } finally {
          setRemovingSurveyBusy(false);
        }
      }
    );
  };
  const handleSurveyRestore = async (site: ProjectSite) => {
    setRestoringSurveyId(site.id);
    try {
      await apiRequest(`/api/projects/${project.id}/sites/${site.id}/survey-restore`, {
        method: 'POST',
      });
      setNotice({ ok: true, text: `Re-added "${site.site_name}" back into Survey.` });
      onRefresh();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to restore site to Survey.' });
    } finally {
      setRestoringSurveyId(null);
    }
  };
  const feasReportStage = useMemo(
    () => stages.find((s) => s.key === 'feasibility_report') || null,
    [stages]
  );
  const feasReportApproved = Boolean(
    feasReportStage &&
      feasReportStage.status === 'Completed & Approved' &&
      feasReportStage.feasibility_decision !== 'declined'
  );
  const isOpexParallelUnlocked = (st: DeskProjectStage | null | undefined) => {
    if (!st || activeTrack !== 'OPEX') return false;
    if (st.key === 'mou_signed' || st.key === 'initial_study_feasibility') return true;
    // Allow Feasibility Report to open once Initial Study has site data or is complete
    if (st.key === 'feasibility_report') {
      const initSt = stages.find((s) => s.key === 'initial_study_feasibility');
      return initSt?.status === 'Completed & Approved' || trackDeskRowsCount > 0;
    }
    return false;
  };
  const isSurveyQuickFormUnlocked = Boolean(
    allowSurveyFormJump &&
      viewingStage &&
      (viewingStage.key === 'survey_boq_design' || viewingStage.key === 'survey_boq_quotation') &&
      surveySubView === 'visits'
  );

  const isCompletedView = viewingStage?.status === 'Completed & Approved';
  const isSkippedView = viewingStage?.status === 'Skipped';
  // If viewing Execution on OPEX and the only incomplete step before it is optional Work Order, Execution is NOT locked!
  const onlyOptionalWoBlocking =
    viewingStage !== null &&
    activeTrack === 'OPEX' &&
    viewingIndex > activeStepIndex &&
    stages.slice(activeStepIndex, viewingIndex).every((st) => isOpexOptionalWo(st));
  // Hard gate: on OPEX track, PPA Signed CANNOT open normally unless Feasibility Report is explicitly Approved
  const isPpaBlockedByFeasibility = Boolean(
    activeTrack === 'OPEX' &&
      viewingStage?.key === 'ppa_signed' &&
      feasReportStage &&
      !feasReportApproved &&
      !unlockedKeys[`${activeTrack}:ppa_signed`]
  );
  const isFutureLocked =
    viewingStage !== null &&
    (isPpaBlockedByFeasibility ||
      (!isOpexOptionalWo(viewingStage) &&
        !isOpexParallelUnlocked(viewingStage) &&
        !isSurveyQuickFormUnlocked &&
        !onlyOptionalWoBlocking &&
        viewingIndex > activeStepIndex &&
        !unlockedKeys[`${activeTrack}:${viewingStage.key}`]));
  const isUnlockedForEdit = Boolean(viewingStage && unlockedKeys[`${activeTrack}:${viewingStage.key}`]);
  const isReadOnlyView = (isCompletedView || isSkippedView) && !isUnlockedForEdit;

  const docsForStage = useCallback(
    (st: DeskProjectStage | null) => {
      if (!st) return [];
      return documents.filter((d) => docMatchesStage(d, st));
    },
    [documents]
  );

  const viewedDocs = useMemo(() => docsForStage(viewingStage), [docsForStage, viewingStage]);

  const saveGatePayload = async (
    payload: Record<string, any>,
    successMsg?: string
  ): Promise<{ ok: boolean; autoSyncedCount?: number }> => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; gate: DeskGateRecord; autoSyncedCount?: number }>(
        `/api/projects/${project.id}/desk/gate`,
        {
          method: 'PUT',
          body: { track: activeTrack, ...payload },
        }
      );
      setGate(res.gate);
      setGateRevision((r) => r + 1);
      onGateChangedRef.current?.(res.gate);
      if (successMsg) {
        const syncNote =
          res.autoSyncedCount && res.autoSyncedCount > 0
            ? ` Auto-synced ${res.autoSyncedCount} PPA-selected site(s) into Survey & BOQ.`
            : '';
        setNotice({ ok: true, text: `${successMsg}${syncNote}` });
      }
      if (res.autoSyncedCount && res.autoSyncedCount > 0) {
        await onRefresh();
      }
      return { ok: true, autoSyncedCount: res.autoSyncedCount };
    } catch (err: any) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to save step.' });
      return { ok: false };
    } finally {
      setSaving(false);
    }
  };

  const buildMergedCommercialPayload = () => ({
    mou_ref: draftFields.mou_ref.trim(),
    mou_date: draftFields.mou_date,
    sample_mou_note: draftFields.sample_mou_note.trim(),
    ppa_ref: draftFields.ppa_ref.trim(),
    ppa_date: draftFields.ppa_date,
    ppa_tenure_years: draftFields.ppa_tenure_years ? Number(draftFields.ppa_tenure_years) : null,
    ppa_tariff_bdt: draftFields.ppa_tariff_bdt ? Number(draftFields.ppa_tariff_bdt) : null,
    wo_together_with_ppa: draftFields.wo_together_with_ppa ? 1 : 0,
    work_order_ref: draftFields.work_order_ref.trim(),
    work_order_date: draftFields.work_order_date || (draftFields.wo_together_with_ppa ? draftFields.ppa_date : ''),
    quotation_ref: draftFields.quotation_ref.trim(),
    quotation_date: draftFields.quotation_date,
    quotation_amount_bdt: draftFields.quotation_amount_bdt ? Number(draftFields.quotation_amount_bdt) : null,
    cod_or_handover_date: draftFields.cod_or_handover_date,
    payment_status: draftFields.payment_status,
    payment_received_date: draftFields.payment_received_date,
    payment_received_bdt: draftFields.payment_received_bdt ? Number(draftFields.payment_received_bdt) : null,
    internal_notes: draftFields.internal_notes.trim(),
  });

  const handleSaveCurrentStage = async (extraLogs?: DeskStageActivityLog[]) => {
    if (!viewingStage) return;
    const overridePw = unlockedKeys[`${activeTrack}:${viewingStage.key}`];
    const nextStages = stages.map((st) =>
      st.key === viewingStage.key
        ? {
            ...st,
            status: st.status === 'Not Started' ? ('In Progress' as const) : st.status,
            stage_ref: stageEdit.stage_ref.trim(),
            start_date: stageEdit.start_date,
            completion_date: stageEdit.completion_date,
            responsible_name: stageEdit.responsible_name.trim(),
            responsible_mobile: stageEdit.responsible_mobile.trim(),
            activity_logs: extraLogs ?? st.activity_logs ?? [],
          }
        : st
    );
    await saveGatePayload(
      {
        ...buildMergedCommercialPayload(),
        stages: nextStages,
        ...(overridePw ? { override_password: overridePw } : {}),
      },
      `Saved "${viewingStage.label}".`
    );
  };

  const handleAddLogNote = async () => {
    if (!viewingStage || !logNote.trim()) return;
    const entry: DeskStageActivityLog = {
      id: `log_${Date.now()}`,
      date: logDate || todayYmd(),
      note: logNote.trim(),
    };
    const nextLogs = [...(viewingStage.activity_logs || []), entry];
    setLogNote('');
    await handleSaveCurrentStage(nextLogs);
  };

  const handleCompleteStage = async () => {
    if (!viewingStage) return;
    const overridePw = unlockedKeys[`${activeTrack}:${viewingStage.key}`];

    // Validate proof BEFORE auto-stamping completion_date so zero-input stages cannot pass
    const proofCheckStage: DeskProjectStage = {
      ...viewingStage,
      stage_ref: stageEdit.stage_ref.trim(),
      start_date: stageEdit.start_date,
      completion_date: stageEdit.completion_date,
      responsible_name: stageEdit.responsible_name.trim(),
      responsible_mobile: stageEdit.responsible_mobile.trim(),
      status: 'Completed & Approved',
    };

    const extraRefs: Array<string | number | null | undefined> = [];
    const extraDates: Array<string | null | undefined> = [];
    if (viewingStage.key === 'mou_signed') {
      extraRefs.push(draftFields.mou_ref, draftFields.sample_mou_note);
      extraDates.push(draftFields.mou_date);
    } else if (viewingStage.key === 'initial_study_feasibility') {
      const trackDeskRows = isBoth
        ? deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() === activeTrack)
        : deskRows;
      if (trackDeskRows.length > 0) extraRefs.push('DESK_ROWS');
    } else if (viewingStage.key === 'ppa_signed') {
      extraRefs.push(draftFields.ppa_ref, batchDraft.ppa_ref, ...savedPpaBatches.map((bt) => bt.ppa_ref));
      extraDates.push(draftFields.ppa_date, batchDraft.ppa_date, ...savedPpaBatches.map((bt) => bt.ppa_date));
      if (savedPpaBatches.some((bt) => bt.site_names.length > 0) || batchDraft.site_names.length > 0) {
        extraRefs.push('PPA_BATCH');
      }
    } else if (viewingStage.key === 'survey_boq_design') {
      if (buildings.length > 0 || visitForms.length > 0) extraRefs.push('SURVEY_DATA');
    } else if (viewingStage.key === 'work_order') {
      extraRefs.push(draftFields.work_order_ref, draftFields.wo_together_with_ppa ? draftFields.ppa_ref : '');
      extraDates.push(draftFields.work_order_date, draftFields.wo_together_with_ppa ? draftFields.ppa_date : '');
    } else if (viewingStage.key === 'survey_boq_quotation') {
      extraRefs.push(
        draftFields.quotation_ref,
        Number(draftFields.quotation_amount_bdt) > 0 ? draftFields.quotation_amount_bdt : '',
        buildings.length > 0 || visitForms.length > 0 ? 'SURVEY_DATA' : ''
      );
      extraDates.push(draftFields.quotation_date);
    } else if (viewingStage.key === 'execution') {
      extraDates.push(draftFields.cod_or_handover_date, draftFields.payment_received_date);
      extraRefs.push(
        draftFields.payment_status && draftFields.payment_status !== 'Pending' ? draftFields.payment_status : '',
        Number(draftFields.payment_received_bdt) > 0 ? draftFields.payment_received_bdt : '',
        progressRows.some((p) => {
          try {
            const arr = JSON.parse(String(p.stages_json || '[]'));
            return (
              Array.isArray(arr) &&
              arr.some(
                (st: any) =>
                  st &&
                  st.key !== 'survey' &&
                  ((st.status && st.status !== 'Not Started') || Boolean(String(st.completion_date || '').trim()))
              )
            );
          } catch {
            return false;
          }
        })
          ? 'EXEC_PROGRESS'
          : ''
      );
    }

    const isOptionalOpexWo = activeTrack === 'OPEX' && viewingStage.key === 'work_order';
    if (
      !overridePw &&
      !hasStageCompletionProof(proofCheckStage, {
        refs: extraRefs,
        dates: extraDates,
        docCount: viewedDocs.length,
      })
    ) {
      let msg = `Please enter a Reference No., Date, uploaded document, or Activity Log note before completing "${viewingStage.label}".`;
      if (isOptionalOpexWo) {
        msg =
          'Work Order is optional for OPEX — enter WO Ref/Date (or upload WO doc) to mark it Complete, or use "Go to Execution & COD" to proceed without a Work Order.';
      } else if (viewingStage.key === 'initial_study_feasibility') {
        msg =
          'Upload a Site List or add at least 1 site (or upload a study doc / log note) before completing Initial Study.';
      } else if (viewingStage.key === 'ppa_signed') {
        msg =
          'Enter PPA Reference No., PPA Date, select & save at least 1 site in a PPA batch, or upload a signed PPA copy first.';
      } else if (viewingStage.key === 'survey_boq_design') {
        msg =
          'Add at least 1 Physical Survey / Visit Form (or upload a survey/BOQ document or log note) before completing Survey, BOQ & Design.';
      } else if (viewingStage.key === 'execution') {
        msg =
          activeTrack === 'CAPEX'
            ? 'Enter Handover Date, Payment status/amount, site progress (>0%), or upload a handover document before marking complete.'
            : 'Enter COD Date, site execution progress (>0%), or upload a COD/commissioning document before marking complete.';
      }
      setNotice({ ok: false, text: msg });
      return;
    }

    const updatedStage: DeskProjectStage = {
      ...proofCheckStage,
      completion_date: stageEdit.completion_date || todayYmd(),
    };

    const nextStages = stages.map((st) => {
      if (st.key === viewingStage.key) return updatedStage;
      // If OPEX PPA was completed with "Work Order signed together with PPA", auto-complete Work Order cleanly
      if (
        activeTrack === 'OPEX' &&
        viewingStage.key === 'ppa_signed' &&
        draftFields.wo_together_with_ppa &&
        st.key === 'work_order' &&
        st.status === 'Not Started'
      ) {
        return {
          ...st,
          status: 'Completed & Approved' as const,
          stage_ref: draftFields.work_order_ref.trim() || draftFields.ppa_ref.trim(),
          completion_date: draftFields.work_order_date || draftFields.ppa_date || todayYmd(),
        };
      }
      return st;
    });

    const nextIncomplete = nextStages.find((s) => s.status !== 'Completed & Approved' && s.status !== 'Skipped');
    const res = await saveGatePayload(
      {
        ...buildMergedCommercialPayload(),
        stages: nextStages,
        ...(overridePw ? { override_password: overridePw } : {}),
      },
      nextIncomplete
        ? `Completed "${viewingStage.label}". Unlocked "${nextIncomplete.label}".`
        : `Completed "${viewingStage.label}". All steps on ${activeTrack} Track are complete!`
    );
    if (res.ok && nextIncomplete) {
      setViewingKey(nextIncomplete.key);
    }
  };

  const handleToggleCapexPresteps = async (checked: boolean) => {
    await saveGatePayload(
      {
        capex_include_presteps: checked ? 1 : 0,
      },
      checked
        ? 'Added optional MoU & Initial Study steps before Quotation.'
        : 'Simplified CAPEX track to Quotation → Work Order → Handover & Payment.'
    );
  };

  const handleInlineUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !uploadingStepKey) return;
    setStepUploading(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('entity_type', 'project');
      fd.append('entity_id', String(project.id));
      fd.append('doc_category', docCategoryForStage(uploadingStepKey, activeTrack));
      fd.append('stage_key', uploadingStepKey);
      fd.append('document_name', file.name.replace(/\.[^.]+$/, ''));
      const res = await fetch('/api/documents/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Upload failed.');
      await onRefresh();
      await loadGate();
      setNotice({ ok: true, text: `Linked "${json?.document?.formatted_filename || file.name}" to this step.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Document upload failed.' });
    } finally {
      setStepUploading(false);
      setUploadingStepKey('');
    }
  };

  const openManageDrawer = (anchor?: { idx: number; where: 'before' | 'after' }) => {
    setDraftStages(stages.map((s) => ({ ...s })));
    setInsertAnchor(anchor || null);
    setNewStepLabel('');
    setSkipReasonTarget(null);
    setShowManageDrawer(true);
  };

  const handleInsertDraftStep = () => {
    const label = newStepLabel.trim();
    if (!label) return;
    const keys = new Set(draftStages.map((s) => s.key));
    const newStage: DeskProjectStage = {
      key: slugKeyFromLabel(label, keys),
      label,
      status: 'Not Started',
      start_date: '',
      completion_date: '',
      stage_ref: '',
      responsible_name: '',
      responsible_mobile: '',
      doc_attached: false,
      activity_logs: [],
    };
    const next = [...draftStages];
    if (insertAnchor) {
      const pos = insertAnchor.where === 'before' ? insertAnchor.idx : insertAnchor.idx + 1;
      next.splice(Math.max(0, Math.min(next.length, pos)), 0, newStage);
    } else {
      next.push(newStage);
    }
    setDraftStages(next);
    setNewStepLabel('');
    setInsertAnchor(null);
  };

  const handleMoveDraftStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= draftStages.length) return;
    const next = [...draftStages];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    setDraftStages(next);
  };

  const handleSaveWorkflowStructure = () => {
    onRequirePassword(
      'verify',
      `Save workflow structure changes on ${activeTrack} Track for "${project.title}"`,
      async (password) => {
        const res = await saveGatePayload(
          {
            stages: draftStages,
            stage_structure_password: password,
          },
          `Updated ${activeTrack} Track workflow stages.`
        );
        if (res.ok) {
          setShowManageDrawer(false);
        }
      }
    );
  };

  const requestMasterUnlock = (stage: DeskProjectStage, reason: string) => {
    onRequirePassword('verify', reason, async (password) => {
      setUnlockedKeys((prev) => ({ ...prev, [`${activeTrack}:${stage.key}`]: password }));
      setViewingKey(stage.key);
      setNotice({ ok: true, text: `Unlocked "${stage.label}" for editing / override.` });
    });
  };

  const handleFeasibilityDecision = async (decision: 'approved' | 'declined') => {
    const fStage = stages.find((s) => s.key === 'feasibility_report');
    if (!fStage) return;
    const note = feasDecisionNote.trim();
    const dateVal = feasDecisionDate || todayYmd();
    if (decision === 'declined' && !note) {
      setNotice({
        ok: false,
        text: 'Please enter a short reason/note before declining so the team knows what to revise in Initial Study.',
      });
      return;
    }

    const logEntry: DeskStageActivityLog = {
      id: `log_${Date.now()}`,
      date: dateVal,
      note:
        decision === 'approved'
          ? `Feasibility Report APPROVED${note ? `: ${note}` : ''}`
          : `Feasibility Report DECLINED — returned to Initial Study: ${note}`,
    };

    const nextStages = stages.map((st) => {
      if (st.key === 'feasibility_report') {
        return {
          ...st,
          status: decision === 'approved' ? ('Completed & Approved' as const) : ('Not Started' as const),
          stage_ref: stageEdit.stage_ref.trim() || st.stage_ref || '',
          completion_date: decision === 'approved' ? dateVal : '',
          start_date: st.start_date || dateVal,
          feasibility_decision: decision,
          feasibility_decision_date: dateVal,
          feasibility_decision_note: note,
          activity_logs: [...(st.activity_logs || []), logEntry],
        };
      }
      if (decision === 'declined' && st.key === 'initial_study_feasibility') {
        return {
          ...st,
          status: 'In Progress' as const,
          activity_logs: [
            ...(st.activity_logs || []),
            {
              id: `log_${Date.now()}_ret`,
              date: dateVal,
              note: `Returned from Feasibility Report (Declined): ${note}`,
            },
          ],
        };
      }
      return st;
    });

    const msg =
      decision === 'approved'
        ? 'Feasibility Report Approved! PPA Signed is now unlocked.'
        : 'Feasibility Report Declined. Returned to Initial Study for revision.';
    const res = await saveGatePayload(
      { ...buildMergedCommercialPayload(), stages: nextStages },
      msg
    );
    if (res.ok) {
      setFeasDecisionNote('');
      if (decision === 'approved') {
        const ppaSt = nextStages.find((s) => s.key === 'ppa_signed');
        if (ppaSt) setViewingKey(ppaSt.key);
      } else {
        const initSt = nextStages.find((s) => s.key === 'initial_study_feasibility');
        if (initSt) setViewingKey(initSt.key);
      }
    }
  };

  const handleJumpToVisitForm = (siteName?: string) => {
    const matched = sites.find(
      (s) => s.site_name.trim().toLowerCase() === String(siteName || '').trim().toLowerCase()
    );
    const targetSiteId = matched?.id ?? activeSurveySites[0]?.id ?? sites[0]?.id ?? 0;
    setAllowSurveyFormJump(true);
    setSurveySubView('boq');
    const surveyStage = stages.find((s) => s.key === 'survey_boq_design' || s.key === 'survey_boq_quotation');
    if (surveyStage) {
      setViewingKey(surveyStage.key);
    }
    if (targetSiteId > 0) {
      setExactSurveyModal({ siteId: targetSiteId, building: null });
    }
  };

  if (loadingGate && !gate) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white p-8 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading project workflow...
      </div>
    );
  }

  const ppaOk = Boolean(
    currentTrack?.ppaVerified ||
      draftFields.ppa_ref.trim() ||
      draftFields.ppa_date ||
      savedPpaBatches.some((bt) => Boolean(bt.ppa_ref || bt.ppa_date || bt.site_names.length > 0)) ||
      docsForStage(stages.find((s) => s.key === 'ppa_signed') || null).length > 0
  );
  const woOk = Boolean(
    currentTrack?.woVerified ||
      draftFields.work_order_ref.trim() ||
      draftFields.work_order_date ||
      (draftFields.wo_together_with_ppa && ppaOk) ||
      docsForStage(stages.find((s) => s.key === 'work_order') || null).length > 0
  );
  const execAllowed = activeTrack === 'CAPEX' ? woOk : ppaOk;

  const capexHasPresteps = Number(currentTrack?.capex_include_presteps || 0) === 1;

  return (
    <div className="space-y-4">
      <input
        ref={stepUploadRef}
        type="file"
        className="hidden"
        onChange={handleInlineUpload}
      />

      {/* Track Switcher (ONLY for BOTH projects) + CAPEX optional pre-step toggle */}
      {(isBoth || activeTrack === 'CAPEX') && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          {isBoth ? (
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              {(['OPEX', 'CAPEX'] as const).map((tk) => {
                const selected = activeTrack === tk;
                return (
                  <button
                    key={tk}
                    type="button"
                    onClick={() => {
                      setActiveTrack(tk);
                      setViewingKey('');
                      setNotice(null);
                    }}
                    className={`rounded-md px-3.5 py-1.5 font-semibold whitespace-nowrap transition-colors ${
                      selected
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tk === 'OPEX' ? 'OPEX Track (15–30 yr PPA)' : 'CAPEX Track (Quotation → WO)'}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="text-xs font-semibold text-slate-700">
              CAPEX Fast Flow — Quotation → Work Order → Handover &amp; Payment
            </span>
          )}

          {activeTrack === 'CAPEX' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={capexHasPresteps}
                disabled={saving}
                onChange={(e) => void handleToggleCapexPresteps(e.target.checked)}
              />
              <span>Include optional MoU &amp; Initial Study pre-steps</span>
            </label>
          )}
        </div>
      )}

      {/* Smart Color-Coded Workflow Roadmap (Every Item Always Visible) */}
      {(() => {
        const completedCount = stages.filter((s) => s.status === 'Completed & Approved').length;
        const skippedCount = stages.filter((s) => s.status === 'Skipped').length;
        const pendingCount = stages.filter((s, idx) => idx > activeStepIndex && s.status !== 'Completed & Approved' && s.status !== 'Skipped').length;
        const inProgressCount = stages.some((s) => s.status !== 'Completed & Approved' && s.status !== 'Skipped') ? 1 : 0;
        const activeCount = Math.max(1, stages.length - skippedCount);
        const pctDone = Math.round((completedCount / activeCount) * 100);
        const currentFocusStage = stages[activeStepIndex];
        const allDone = inProgressCount === 0;

        return (
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
            {/* Top Status Summary + Color Legend + Manage Workflow */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    {activeTrack} Workflow Roadmap
                  </span>
                  <span className="font-mono-tabular text-slate-500">
                    · {completedCount}/{activeCount} completed ({pctDone}%)
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  {allDone ? (
                    <span className="font-medium text-emerald-700">
                      All workflow steps are completed on {activeTrack} Track.
                    </span>
                  ) : (
                    <>
                      <span className="font-semibold text-blue-800">
                        Current pending: {currentFocusStage?.label}
                      </span>
                      <span className="text-slate-500">
                        {' '}— {nextActionHintForStage(currentFocusStage?.key || '', activeTrack)}
                      </span>
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                    Completed ({completedCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" />
                    In Progress ({inProgressCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                    Pending ({pendingCount})
                  </span>
                  {skippedCount > 0 && (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="h-2.5 w-2.5 rounded-sm bg-amber-300" />
                      Skipped ({skippedCount})
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => openManageDrawer()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Manage Workflow
                </button>
              </div>
            </div>

            {/* Segmented Smart Progress Bar */}
            <div className="flex gap-1">
              {stages.map((st, idx) => {
                const done = st.status === 'Completed & Approved';
                const skipped = st.status === 'Skipped';
                const isActive = idx === activeStepIndex && !done && !skipped;
                return (
                  <div
                    key={st.key}
                    className={`h-1.5 flex-1 rounded-full transition-colors ${
                      done
                        ? 'bg-emerald-500'
                        : isActive
                          ? 'bg-blue-600'
                          : skipped
                            ? 'bg-amber-300'
                            : 'bg-slate-200'
                    }`}
                  />
                );
              })}
            </div>

            {/* All Workflow Items Grid (Color-Coded Completed / In Progress / Pending / Skipped / Declined) */}
            <div className={`grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 ${stages.length >= 7 ? 'xl:grid-cols-7' : 'xl:grid-cols-6'}`}>
              {stages.map((st, idx) => {
                const done = st.status === 'Completed & Approved';
                const skipped = st.status === 'Skipped';
                const isDeclined = st.key === 'feasibility_report' && st.feasibility_decision === 'declined' && !done;
                const isActive = idx === activeStepIndex && !done && !skipped;
                const isViewing = viewingStage?.key === st.key;
                const isOptWo = activeTrack === 'OPEX' && st.key === 'work_order';
                const isParallelOpen = isOpexParallelUnlocked(st);
                const onlyOptWoBefore =
                  activeTrack === 'OPEX' &&
                  idx > activeStepIndex &&
                  stages.slice(activeStepIndex, idx).every((x) => x.key === 'work_order');
                const ppaBlockedCard =
                  activeTrack === 'OPEX' &&
                  st.key === 'ppa_signed' &&
                  Boolean(feasReportStage) &&
                  !feasReportApproved &&
                  !unlockedKeys[`${activeTrack}:ppa_signed`];
                const locked =
                  ppaBlockedCard ||
                  (idx > activeStepIndex &&
                    !isOptWo &&
                    !isParallelOpen &&
                    !onlyOptWoBefore &&
                    !unlockedKeys[`${activeTrack}:${st.key}`]);
                const docCount = docsForStage(st).length;

                const cardCls = done
                  ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950 hover:bg-emerald-50'
                  : isDeclined
                    ? 'border-rose-300 bg-rose-50/70 text-rose-950 hover:bg-rose-50'
                    : isActive
                      ? 'border-blue-500 bg-blue-50/80 text-blue-950 hover:bg-blue-50'
                      : isParallelOpen && !skipped
                        ? 'border-blue-200 bg-blue-50/35 text-slate-800 hover:bg-blue-50/60'
                        : skipped
                          ? 'border-dashed border-amber-300 bg-amber-50/40 text-amber-800 hover:bg-amber-50/70'
                          : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:bg-slate-100/70';

                const numCls = done
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : isDeclined
                    ? 'bg-rose-600 text-white border-rose-600'
                    : isActive
                      ? 'bg-blue-600 text-white border-blue-600'
                      : isParallelOpen && !skipped
                        ? 'bg-blue-50 text-blue-700 border-blue-300'
                        : skipped
                          ? 'bg-amber-200 text-amber-900 border-amber-300'
                          : 'bg-white text-slate-400 border-slate-300';

                const statusText = done
                  ? st.key === 'feasibility_report'
                    ? 'Approved'
                    : 'Completed'
                  : isDeclined
                    ? 'Declined'
                    : isOptWo && !skipped
                      ? 'Optional'
                      : isActive
                        ? 'In Progress'
                        : isParallelOpen && !skipped
                          ? 'Unlocked'
                          : skipped
                            ? 'Skipped (N/A)'
                            : locked
                              ? 'Pending (Locked)'
                              : 'Unlocked';

                const statusTextCls = done
                  ? 'text-emerald-700'
                  : isDeclined
                    ? 'text-rose-700'
                    : isActive || (isParallelOpen && !skipped)
                      ? 'text-blue-700'
                      : skipped
                        ? 'text-amber-700'
                        : 'text-slate-400';

                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => {
                      setViewingKey(st.key);
                      setNotice(null);
                    }}
                    className={`flex flex-col items-start justify-between rounded-lg border p-2.5 text-left transition-all ${cardCls} ${
                      isViewing ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-mono-tabular font-semibold ${numCls}`}
                      >
                        {done ? <Check className="h-3 w-3" /> : locked ? <Lock className="h-2.5 w-2.5" /> : idx + 1}
                      </span>
                      <span className={`text-[10.5px] font-semibold whitespace-nowrap ${statusTextCls}`}>
                        {statusText}
                      </span>
                    </div>

                    <div className={`mt-2 text-xs font-semibold leading-snug ${skipped ? 'line-through' : ''}`}>
                      {st.label}
                    </div>

                    <div className="mt-1.5 flex w-full items-center justify-between gap-1 text-[10.5px] font-mono-tabular text-slate-500">
                      <span>{docCount > 0 ? `${docCount} doc${docCount === 1 ? '' : 's'}` : '0 docs'}</span>
                      {done && st.completion_date && <span>{formatDateDMY(st.completion_date)}</span>}
                      {isViewing && !done && <span className="font-sans font-semibold text-slate-900">Open</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Inline Status Notice */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
            notice.ok
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-rose-300 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-slate-500 hover:text-slate-800">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Manage Workflow POPUP MODAL (Master Password — NO Delete) */}
      {showManageDrawer && (
        <SafeModalBackdrop
          open
          onClose={() => setShowManageDrawer(false)}
          disabled={saving}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
        <div className="w-full max-w-2xl max-h-[85vh] overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 shrink-0">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Manage {activeTrack} Track Workflow Steps
              </h4>
              <p className="text-[11px] text-slate-500">
                Add, rename, reorder, or mark stages as Skipped (N/A). Stages are never deleted to preserve audit history.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowManageDrawer(false)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close"
              title="Close (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
          <div className="divide-y divide-slate-100">
            {draftStages.map((st, idx) => (
              <div key={st.key} className="flex flex-wrap items-center gap-2 py-2 text-xs">
                <span className="w-5 font-mono-tabular text-slate-400">{idx + 1}.</span>
                <input
                  type="text"
                  value={st.label}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraftStages((prev) => prev.map((x, i) => (i === idx ? { ...x, label: val } : x)));
                  }}
                  className="min-w-[180px] flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                />
                <span className="w-24 text-[11px] text-slate-500 whitespace-nowrap">
                  {st.status === 'Skipped' ? 'Skipped (N/A)' : st.status === 'Completed & Approved' ? 'Completed' : 'Active'}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMoveDraftStep(idx, -1)}
                    className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                    title="Move up"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === draftStages.length - 1}
                    onClick={() => handleMoveDraftStep(idx, 1)}
                    className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                    title="Move down"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setInsertAnchor({ idx, where: 'before' })}
                    className="rounded border border-slate-200 px-1.5 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    + Before
                  </button>
                  <button
                    type="button"
                    onClick={() => setInsertAnchor({ idx, where: 'after' })}
                    className="rounded border border-slate-200 px-1.5 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    + After
                  </button>
                  {st.status === 'Skipped' ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftStages((prev) =>
                          prev.map((x) => (x.key === st.key ? { ...x, status: 'Not Started', skipped_reason: '' } : x))
                        )
                      }
                      className="rounded border border-emerald-300 px-2 py-1 text-[10.5px] font-medium text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                    >
                      Restore
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSkipReasonTarget({ key: st.key, reason: st.skipped_reason || '' })}
                      className="rounded border border-amber-300 px-2 py-1 text-[10.5px] font-medium text-amber-800 hover:bg-amber-50 whitespace-nowrap"
                    >
                      Skip (N/A)
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {skipReasonTarget && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs">
              <span className="font-medium text-amber-900">Reason to mark Skipped (N/A):</span>
              <input
                type="text"
                value={skipReasonTarget.reason}
                onChange={(e) => setSkipReasonTarget({ ...skipReasonTarget, reason: e.target.value })}
                placeholder="e.g., Not required by client..."
                className="flex-1 min-w-[180px] rounded border border-amber-300 bg-white px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  setDraftStages((prev) =>
                    prev.map((x) =>
                      x.key === skipReasonTarget.key
                        ? { ...x, status: 'Skipped', skipped_reason: skipReasonTarget.reason.trim() || 'Marked N/A' }
                        : x
                    )
                  );
                  setSkipReasonTarget(null);
                }}
                className="rounded bg-amber-700 px-2.5 py-1 font-semibold text-white hover:bg-amber-800"
              >
                Apply Skip
              </button>
              <button
                type="button"
                onClick={() => setSkipReasonTarget(null)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-600"
              >
                Cancel
              </button>
            </div>
          )}

          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 shrink-0 text-xs">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <input
                type="text"
                value={newStepLabel}
                onChange={(e) => setNewStepLabel(e.target.value)}
                placeholder={
                  insertAnchor
                    ? `New step name (${insertAnchor.where} #${insertAnchor.idx + 1}, e.g. SB Clearance)...`
                    : 'New step name (e.g., SB Clearance)...'
                }
                className="flex-1 min-w-[180px] rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleInsertDraftStep}
                disabled={!newStepLabel.trim()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" /> Add Step
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowManageDrawer(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveWorkflowStructure}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Lock className="h-3 w-3" /> Save Workflow (Password)
              </button>
            </div>
          </div>
        </div>
        </SafeModalBackdrop>
      )}

      {/* Active / Selected Stage Panel */}
      {viewingStage && (
        <div className="rounded-lg border border-slate-200 bg-white">
          {/* Stage Header Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono-tabular">
                <span>
                  {activeTrack} Track · Step {viewingIndex + 1} of {stages.length}
                </span>
                {viewingStage.is_optional && <span>· Optional</span>}
                {viewingStage.status === 'Completed & Approved' && (
                  <span className="font-sans font-medium text-emerald-700">
                    · Completed {viewingStage.completion_date ? formatDateDMY(viewingStage.completion_date) : ''}
                  </span>
                )}
                {viewingStage.status === 'Skipped' && (
                  <span className="font-sans font-medium text-amber-700">
                    · Skipped (N/A){viewingStage.skipped_reason ? ` — ${viewingStage.skipped_reason}` : ''}
                  </span>
                )}
              </div>
              <h3 className="text-base font-semibold text-slate-900 mt-0.5">{viewingStage.label}</h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isReadOnlyView && !isFutureLocked && (
                <button
                  type="button"
                  onClick={() =>
                    requestMasterUnlock(
                      viewingStage,
                      `Unlock "${viewingStage.label}" for editing on "${project.title}"`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Unlock to Edit (Password)
                </button>
              )}
              {isSkippedView && (
                <button
                  type="button"
                  onClick={() =>
                    onRequirePassword(
                      'verify',
                      `Restore "${viewingStage.label}" on "${project.title}"`,
                      async (password) => {
                        const next = stages.map((s) =>
                          s.key === viewingStage.key ? { ...s, status: 'Not Started' as const, skipped_reason: '' } : s
                        );
                        await saveGatePayload(
                          { stages: next, stage_structure_password: password },
                          `Restored "${viewingStage.label}".`
                        );
                      }
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Restore Step
                </button>
              )}
              {!isFutureLocked && (
                <button
                  type="button"
                  onClick={() => openManageDrawer({ idx: viewingIndex, where: 'before' })}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" /> Insert Step Before
                </button>
              )}
            </div>
          </div>

          {/* FUTURE LOCKED STEP — ZERO FORM FIELDS */}
          {isFutureLocked ? (
            <div className="px-6 py-12 text-center space-y-4">
              <Lock className="mx-auto h-6 w-6 text-slate-400" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900">
                  {isPpaBlockedByFeasibility
                    ? 'Approve "Feasibility Report" first to unlock "PPA Signed".'
                    : `Complete "${activeStage?.label || 'previous step'}" first to unlock "${viewingStage.label}".`}
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {isPpaBlockedByFeasibility
                    ? 'PPA Signed cannot proceed until the Feasibility Report is generated, reviewed, and explicitly Approved. If declined, the project returns to Initial Study.'
                    : 'This workflow follows strict sequential order so no document or engineering step is skipped accidentally.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {isPpaBlockedByFeasibility && feasReportStage ? (
                  <button
                    type="button"
                    onClick={() => setViewingKey(feasReportStage.key)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    Go to Feasibility Report
                  </button>
                ) : activeStage ? (
                  <button
                    type="button"
                    onClick={() => setViewingKey(activeStage.key)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    Go to {activeStage.label}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => openManageDrawer({ idx: viewingIndex, where: 'before' })}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" /> Insert New Step Before
                </button>
                <button
                  type="button"
                  onClick={() =>
                    requestMasterUnlock(
                      viewingStage,
                      `Override sequential lock and open "${viewingStage.label}" early on "${project.title}"`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Unlock className="h-3.5 w-3.5" /> Unlock Early (Override)
                </button>
              </div>
            </div>
          ) : (
            <div className="p-5 space-y-5">
              {/* STEP 1: MoU Signed */}
              {viewingStage.key === 'mou_signed' && (
                <div className="space-y-3 text-xs">
                  {activeTrack === 'OPEX' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50/60 px-3 py-2 text-[11.5px] text-blue-950">
                      <span>
                        Initial Study &amp; Feasibility is unlocked in parallel so your team can analyze sites while MoU discussions are ongoing.
                      </span>
                      <button
                        type="button"
                        onClick={() => setViewingKey('initial_study_feasibility')}
                        className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 whitespace-nowrap"
                      >
                        Open Initial Study <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="space-y-1">
                      <span className="block font-medium text-slate-700">MoU Reference No.</span>
                      <input
                        type="text"
                        disabled={isReadOnlyView}
                        value={draftFields.mou_ref}
                        onChange={(e) => setDraftFields({ ...draftFields, mou_ref: e.target.value })}
                        placeholder="e.g., MOU-2026-014"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50 disabled:text-slate-600"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block font-medium text-slate-700">MoU Signed Date</span>
                      <input
                        type="date"
                        disabled={isReadOnlyView}
                        value={draftFields.mou_date}
                        onChange={(e) => setDraftFields({ ...draftFields, mou_date: e.target.value })}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50 disabled:text-slate-600"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block font-medium text-slate-700">Sample-Site / Scope Note</span>
                      <input
                        type="text"
                        disabled={isReadOnlyView}
                        value={draftFields.sample_mou_note}
                        onChange={(e) => setDraftFields({ ...draftFields, sample_mou_note: e.target.value })}
                        placeholder="Optional site list / MoU note"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-50 disabled:text-slate-600"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* STEP: Initial Study (Site-First!) */}
              {viewingStage.key === 'initial_study_feasibility' && (
                <div className="space-y-4">
                  <SolarDeskFeasibilityPanel
                    project={project}
                    activeTrack={activeTrack}
                    isBothProject={isBoth}
                    visitForms={visitForms}
                    projectSites={sites}
                    onRefreshParent={async () => {
                      await onRefresh();
                      await loadGate();
                    }}
                    onPipelineChanged={() => void loadGate()}
                    onJumpToVisitForm={handleJumpToVisitForm}
                    onRequirePassword={onRequirePassword}
                  />
                  {stages.some((s) => s.key === 'feasibility_report') && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                      <span className="text-slate-600">
                        Finished adding/reviewing Initial Study sites? Proceed to generate &amp; approve the{' '}
                        <strong className="text-slate-900">Feasibility Report</strong> before PPA Signed unlocks.
                      </span>
                      <button
                        type="button"
                        onClick={() => setViewingKey('feasibility_report')}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        Go to Feasibility Report <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* STEP: Feasibility Report (Dedicated Gate BEFORE PPA Signed!) */}
              {viewingStage.key === 'feasibility_report' && (() => {
                const trackRows = isBoth
                  ? deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() === activeTrack)
                  : deskRows;
                const deskCalc = computeDeskFeasibility(trackRows, deskAssumptions);
                const feasCount = deskCalc.opexFeasibleCount;
                const tinRows = deskCalc.rows.filter((r) => /tin|metal|sheet/i.test(String(r.remarks || r.building_name || ''))).length;
                const yr1Gwh =
                  (deskCalc.totalDcKw * (deskAssumptions.gen_kwh_per_kw_yr || 1100)) / 1_000_000;
                const wasDeclined = viewingStage.feasibility_decision === 'declined';
                const isApproved = viewingStage.status === 'Completed & Approved' && !wasDeclined;

                return (
                  <div className="space-y-4 text-xs">
                    {wasDeclined && (
                      <div className="rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-900">
                        <div className="font-semibold">
                          Previously Declined{viewingStage.feasibility_decision_date ? ` (${formatDateDMY(viewingStage.feasibility_decision_date)})` : ''} — Revise Initial Study before re-submitting
                        </div>
                        {viewingStage.feasibility_decision_note && (
                          <div className="mt-0.5 text-[11.5px]">{viewingStage.feasibility_decision_note}</div>
                        )}
                      </div>
                    )}

                    {isApproved && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-950">
                        <div>
                          <div className="font-semibold">
                            Feasibility Report Approved
                            {viewingStage.feasibility_decision_date ? ` on ${formatDateDMY(viewingStage.feasibility_decision_date)}` : ''}
                          </div>
                          {viewingStage.feasibility_decision_note && (
                            <div className="mt-0.5 text-[11.5px]">{viewingStage.feasibility_decision_note}</div>
                          )}
                        </div>
                        {activeTrack === 'OPEX' && (
                          <button
                            type="button"
                            onClick={() => setViewingKey('ppa_signed')}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
                          >
                            Open PPA Signed <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {/* Live Initial Study Baseline KPIs */}
                    <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-md border border-slate-200 bg-slate-50/70 sm:grid-cols-6 sm:divide-x sm:divide-y-0">
                      {[
                        { label: 'Study Entries', value: `${deskCalc.totalBuildings}` },
                        { label: 'Feasible Entries', value: `${feasCount}` },
                        { label: 'Total Roof Area', value: `${fmtNum(deskCalc.totalRoofAreaSqft, 0)} sq ft` },
                        { label: 'Est. DC Capacity', value: `${fmtNum(deskCalc.totalDcKw, 1)} kWp` },
                        { label: 'Est. AC Capacity', value: `${fmtNum(deskCalc.totalAcKw, 0)} kW` },
                        { label: 'Est. Year-1 Gen', value: `${yr1Gwh.toFixed(2)} GWh` },
                      ].map((k) => (
                        <div key={k.label} className="px-3 py-2.5">
                          <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">{k.label}</div>
                          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">{k.value}</div>
                        </div>
                      ))}
                    </div>

                    {/* AI Technical Feasibility Report Studio Launch Card */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-4">
                      <div className="space-y-1 max-w-xl">
                        <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                          <Sparkles className="h-4 w-4 text-emerald-700" />
                          AI Technical Feasibility Report Studio (Word / PDF / Excel)
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-slate-600">
                          Configure OPEX / CAPEX / Hybrid scope, Battery &amp; EMS inclusion, run Banglish/English AI corrections, download editable Word (.docx) or PDF (.pdf), or upload your finalized report to verify &amp; teach the AI.
                          {tinRows > 0 ? ` (${tinRows} tin-shed row(s) detected for conditional policy.)` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowFeasibilityStudio(true)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        <FileText className="h-3.5 w-3.5 text-emerald-300" />
                        Open Feasibility Report Studio
                      </button>
                    </div>

                    {/* Approval / Decline Gate Card */}
                    <div className="rounded-md border border-slate-200 bg-white p-4 space-y-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900">
                          Feasibility Report Approval Gate {activeTrack === 'OPEX' ? '(Required before PPA Signed)' : ''}
                        </h4>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Approve to unlock <strong>PPA Signed</strong>, or Decline to return this project back to <strong>Initial Study</strong> with your revision note.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <label className="space-y-1">
                          <span className="block font-medium text-slate-700">Report Reference No.</span>
                          <input
                            type="text"
                            disabled={isReadOnlyView}
                            value={stageEdit.stage_ref}
                            onChange={(e) => setStageEdit({ ...stageEdit, stage_ref: e.target.value })}
                            placeholder="e.g., EBL/TFR/2026/01"
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block font-medium text-slate-700">Decision Date</span>
                          <input
                            type="date"
                            disabled={isReadOnlyView}
                            value={feasDecisionDate}
                            onChange={(e) => setFeasDecisionDate(e.target.value)}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block font-medium text-slate-700">
                            Approval Note / Decline Reason <span className="text-rose-600">* (if declining)</span>
                          </span>
                          <input
                            type="text"
                            disabled={isReadOnlyView}
                            value={feasDecisionNote}
                            onChange={(e) => setFeasDecisionNote(e.target.value)}
                            placeholder="e.g., Approved by Ministry / Revise tin-shed area"
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-50"
                          />
                        </label>
                      </div>

                      {!isReadOnlyView && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleFeasibilityDecision('declined')}
                            className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 disabled:opacity-50 whitespace-nowrap"
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                            Decline → Return to Initial Study
                          </button>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleSaveCurrentStage()}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                            >
                              <Save className="h-3.5 w-3.5" />
                              Save Progress
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleFeasibilityDecision('approved')}
                              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                            >
                              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ThumbsUp className="h-3.5 w-3.5" />}
                              Approve Feasibility Report → Unlock PPA Signed
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* STEP: PPA Signed — Multi-Batch PPA + Feasible Site Sync / Hold / Drop (OPEX ONLY) */}
              {viewingStage.key === 'ppa_signed' && (() => {
                const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
                const batchLabelById = new Map(savedPpaBatches.map((bt) => [bt.id, bt.batch_name]));
                const otherSignedMap = new Map<string, string>();
                savedPpaBatches.forEach((bt) => {
                  if (bt.id === batchDraft.id) return;
                  bt.site_names.forEach((nm) => otherSignedMap.set(norm(nm), bt.batch_name));
                });
                const selectedNormSet = new Set(batchDraft.site_names.map(norm));
                const signedCount = feasibleSitesForPpa.filter((s) => s.ppaStatus === 'in_ppa').length;
                const holdPendingCount = feasibleSitesForPpa.filter(
                  (s) => s.ppaStatus === 'pending' || s.ppaStatus === 'hold_next_ppa'
                ).length;
                const droppedCount = feasibleSitesForPpa.filter((s) => s.ppaStatus === 'dropped').length;
                const selectedKw = feasibleSitesForPpa
                  .filter((s) => selectedNormSet.has(s.normKey))
                  .reduce((sum, s) => sum + s.totalDcKw, 0);

                return (
                  <div className="space-y-4 text-xs">
                    {/* Site Sync Summary Strip */}
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="text-[11px] text-slate-500">Feasible Sites</div>
                        <div className="font-mono-tabular text-base font-bold text-slate-900">
                          {feasibleSitesForPpa.length}
                        </div>
                      </div>
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                        <div className="text-[11px] text-emerald-800">Signed in PPA (Synced)</div>
                        <div className="font-mono-tabular text-base font-bold text-emerald-900">
                          {signedCount}
                        </div>
                      </div>
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
                        <div className="text-[11px] text-amber-800">Pending / Hold Next PPA</div>
                        <div className="font-mono-tabular text-base font-bold text-amber-900">
                          {holdPendingCount}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <div className="text-[11px] text-slate-500">Dropped (Won&apos;t Do)</div>
                        <div className="font-mono-tabular text-base font-bold text-slate-700">
                          {droppedCount}
                        </div>
                      </div>
                    </div>

                    {/* Multi-Batch PPA Switcher */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {savedPpaBatches.length === 0 ? (
                          <span className="rounded-md border border-slate-900 bg-slate-900 px-3 py-1 font-semibold text-white">
                            {batchDraft.batch_name || 'PPA-01'} (New)
                          </span>
                        ) : (
                          <>
                            {savedPpaBatches.map((bt) => {
                              const active = bt.id === batchDraft.id;
                              return (
                                <button
                                  key={bt.id}
                                  type="button"
                                  onClick={() => handleSelectBatch(bt)}
                                  className={`rounded-md border px-3 py-1 font-semibold whitespace-nowrap ${
                                    active
                                      ? 'border-slate-900 bg-slate-900 text-white'
                                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  {bt.batch_name} ({bt.site_names.length})
                                </button>
                              );
                            })}
                            {!savedPpaBatches.some((bt) => bt.id === batchDraft.id) && (
                              <span className="rounded-md border border-blue-600 bg-blue-600 px-3 py-1 font-semibold text-white">
                                {batchDraft.batch_name} (Unsaved)
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      {!isReadOnlyView && (
                        <button
                          type="button"
                          onClick={handleCreateNewBatch}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add PPA Batch
                        </button>
                      )}
                    </div>

                    {/* Batch Commercial Details */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Batch Name</span>
                        <input
                          type="text"
                          disabled={isReadOnlyView}
                          value={batchDraft.batch_name}
                          onChange={(e) => setBatchDraft({ ...batchDraft, batch_name: e.target.value })}
                          placeholder="e.g., PPA-01"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-semibold disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">PPA Reference No.</span>
                        <input
                          type="text"
                          disabled={isReadOnlyView}
                          value={batchDraft.ppa_ref}
                          onChange={(e) => {
                            const v = e.target.value;
                            setBatchDraft({ ...batchDraft, ppa_ref: v });
                            if (!draftFields.ppa_ref) setDraftFields({ ...draftFields, ppa_ref: v });
                          }}
                          placeholder="e.g., PPA-2026-009"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">PPA Signed Date</span>
                        <input
                          type="date"
                          disabled={isReadOnlyView}
                          value={batchDraft.ppa_date}
                          onChange={(e) => {
                            const v = e.target.value;
                            setBatchDraft({ ...batchDraft, ppa_date: v });
                            if (!draftFields.ppa_date) setDraftFields({ ...draftFields, ppa_date: v });
                          }}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Agreed Tariff (BDT / kWh)</span>
                        <input
                          type="number"
                          step="0.01"
                          disabled={isReadOnlyView}
                          value={batchDraft.tariff_bdt ?? ''}
                          onChange={(e) => {
                            const v = e.target.value;
                            setBatchDraft({ ...batchDraft, tariff_bdt: v === '' ? null : Number(v) });
                            setDraftFields({ ...draftFields, ppa_tariff_bdt: v });
                          }}
                          placeholder="e.g., 9.50"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <span className="block font-medium text-slate-700">Contract Tenure</span>
                        <div className="inline-flex flex-wrap gap-1.5">
                          {TENURE_OPTIONS.map((yr) => {
                            const selected = Number(batchDraft.tenure_years || 20) === yr;
                            return (
                              <button
                                key={yr}
                                type="button"
                                disabled={isReadOnlyView}
                                onClick={() => {
                                  setBatchDraft({ ...batchDraft, tenure_years: yr });
                                  setDraftFields({ ...draftFields, ppa_tenure_years: String(yr) });
                                }}
                                className={`rounded-md border px-2.5 py-1 font-mono-tabular font-semibold whitespace-nowrap ${
                                  selected
                                    ? 'border-slate-900 bg-slate-900 text-white'
                                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                } disabled:opacity-60`}
                              >
                                {yr} Yrs
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer pt-4">
                        <input
                          type="checkbox"
                          disabled={isReadOnlyView}
                          checked={batchDraft.wo_together}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setBatchDraft({
                              ...batchDraft,
                              wo_together: checked,
                              wo_date: checked && !batchDraft.wo_date ? batchDraft.ppa_date : batchDraft.wo_date,
                            });
                            setDraftFields({
                              ...draftFields,
                              wo_together_with_ppa: checked,
                              work_order_date: checked && !draftFields.work_order_date ? (batchDraft.ppa_date || draftFields.ppa_date) : draftFields.work_order_date,
                            });
                          }}
                        />
                        <span>Work Order signed together with this PPA</span>
                      </label>
                    </div>

                    {batchDraft.wo_together && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className="block font-medium text-slate-700">Work Order Ref No.</span>
                          <input
                            type="text"
                            disabled={isReadOnlyView}
                            value={batchDraft.wo_ref}
                            onChange={(e) => {
                              const v = e.target.value;
                              setBatchDraft({ ...batchDraft, wo_ref: v });
                              setDraftFields({ ...draftFields, work_order_ref: v });
                            }}
                            placeholder="Same as PPA if blank"
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block font-medium text-slate-700">Work Order Date</span>
                          <input
                            type="date"
                            disabled={isReadOnlyView}
                            value={batchDraft.wo_date || batchDraft.ppa_date}
                            onChange={(e) => {
                              const v = e.target.value;
                              setBatchDraft({ ...batchDraft, wo_date: v });
                              setDraftFields({ ...draftFields, work_order_date: v });
                            }}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                          />
                        </label>
                      </div>
                    )}

                    {/* Feasible Sites Checklist pulled live from Initial Study */}
                    {(() => {
                      const q = ppaSiteSearch.trim().toLowerCase();
                      const divGroupsMap = new Map<string, typeof feasibleSitesForPpa>();
                      feasibleSitesForPpa.forEach((s) => {
                        const divLabel = (s.division || '').trim() || 'Unspecified Division';
                        const list = divGroupsMap.get(divLabel) || [];
                        list.push(s);
                        divGroupsMap.set(divLabel, list);
                      });
                      const divisionEntries = Array.from(divGroupsMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));

                      const isSiteEligible = (s: (typeof feasibleSitesForPpa)[number]) => {
                        const signedInOther = otherSignedMap.get(s.normKey);
                        const isSavedInThis = s.ppaStatus === 'in_ppa' && s.ppaBatchId === batchDraft.id;
                        const otherLabel = signedInOther || (s.ppaStatus === 'in_ppa' && !isSavedInThis ? batchLabelById.get(s.ppaBatchId) || 'Another PPA' : '');
                        return !otherLabel && s.ppaStatus !== 'dropped';
                      };

                      const filteredSites = feasibleSitesForPpa.filter((s) => {
                        const divLabel = (s.division || '').trim() || 'Unspecified Division';
                        if (ppaDivFilter !== 'ALL' && divLabel !== ppaDivFilter) return false;
                        const isChecked = selectedNormSet.has(s.normKey);
                        const eligible = isSiteEligible(s);
                        if (ppaStatusFilter === 'available' && !eligible) return false;
                        if (ppaStatusFilter === 'selected' && !isChecked) return false;
                        if (ppaStatusFilter === 'hold' && s.ppaStatus !== 'hold_next_ppa') return false;
                        if (ppaStatusFilter === 'dropped' && s.ppaStatus !== 'dropped') return false;
                        if (q) {
                          const hay = `${s.siteName} ${s.division} ${s.district}`.toLowerCase();
                          if (!hay.includes(q)) return false;
                        }
                        return true;
                      });

                      const filteredEligibleNames = filteredSites.filter(isSiteEligible).map((s) => s.siteName);
                      const filteredCheckedNames = filteredSites.filter((s) => selectedNormSet.has(s.normKey) && isSiteEligible(s)).map((s) => s.siteName);
                      const allFilteredEligibleSelected =
                        filteredEligibleNames.length > 0 && filteredCheckedNames.length === filteredEligibleNames.length;

                      const renderSiteRow = (s: (typeof feasibleSitesForPpa)[number]) => {
                        const signedInOther = otherSignedMap.get(s.normKey);
                        const isChecked = selectedNormSet.has(s.normKey);
                        const isDropped = s.ppaStatus === 'dropped';
                        const isHeld = s.ppaStatus === 'hold_next_ppa';
                        const isSavedInThis = s.ppaStatus === 'in_ppa' && s.ppaBatchId === batchDraft.id;
                        const otherLabel = signedInOther || (s.ppaStatus === 'in_ppa' && !isSavedInThis ? batchLabelById.get(s.ppaBatchId) || 'Another PPA' : '');

                        return (
                          <div
                            key={s.normKey}
                            className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 ${
                              isDropped ? 'bg-slate-50/80 text-slate-400' : isChecked ? 'bg-emerald-50/40' : ''
                            }`}
                          >
                            <label className="flex items-start gap-2.5 min-w-[220px] flex-1 cursor-pointer">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                disabled={isReadOnlyView || Boolean(otherLabel) || isDropped}
                                checked={isChecked}
                                onChange={() => handleToggleSiteInBatch(s.siteName)}
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={`font-semibold ${isDropped ? 'line-through text-slate-500' : 'text-slate-900'}`}>
                                    {s.siteName}
                                  </span>
                                  {isSavedInThis && (
                                    <span className="text-[10.5px] font-semibold text-emerald-700">· Synced in {batchDraft.batch_name}</span>
                                  )}
                                  {otherLabel && (
                                    <span className="text-[10.5px] font-semibold text-blue-700">· Signed in {otherLabel}</span>
                                  )}
                                  {isHeld && !isChecked && (
                                    <span className="text-[10.5px] font-semibold text-amber-700">· Held for next PPA</span>
                                  )}
                                  {isDropped && (
                                    <span className="text-[10.5px] font-medium text-rose-700">
                                      · Dropped{s.excludedReason ? ` (${s.excludedReason})` : ''}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono-tabular">
                                  {[s.division, s.district].filter(Boolean).join(' / ') || 'Location N/A'}
                                  {s.buildingCount > 1 ? ` · ${s.buildingCount} buildings` : ''}
                                  {` · ${fmtNum(s.totalAreaSqft, 0)} sq ft · ${fmtNum(s.totalDcKw, 1)} kWp DC`}
                                </div>
                              </div>
                            </label>

                            {!isReadOnlyView && !otherLabel && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isDropped || isHeld ? (
                                  <button
                                    type="button"
                                    disabled={syncingBatch}
                                    onClick={() => void handleUpdatePpaSiteStatus(s.siteName, 'pending')}
                                    className="rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50"
                                  >
                                    Restore
                                  </button>
                                ) : !isChecked ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={syncingBatch}
                                      onClick={() => void handleUpdatePpaSiteStatus(s.siteName, 'hold_next_ppa')}
                                      className="rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-50 whitespace-nowrap"
                                    >
                                      Hold Next PPA
                                    </button>
                                    <button
                                      type="button"
                                      disabled={syncingBatch}
                                      onClick={() => setDropPromptSite({ siteName: s.siteName, reason: '' })}
                                      className="rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 whitespace-nowrap"
                                    >
                                      Drop
                                    </button>
                                    {isBoth && (
                                      <button
                                        type="button"
                                        disabled={syncingBatch}
                                        onClick={() => void handleMoveSiteToCapex(s.siteName)}
                                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                      >
                                        Move to CAPEX
                                      </button>
                                    )}
                                  </>
                                ) : null}
                              </div>
                            )}
                          </div>
                        );
                      };

                      const groupedFilteredDivs = Array.from(
                        filteredSites.reduce((map, s) => {
                          const divLabel = (s.division || '').trim() || 'Unspecified Division';
                          const list = map.get(divLabel) || [];
                          list.push(s);
                          map.set(divLabel, list);
                          return map;
                        }, new Map<string, typeof feasibleSitesForPpa>()).entries()
                      ).sort((a, b) => a[0].localeCompare(b[0]));

                      return (
                        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
                            <div>
                              <div className="font-semibold text-slate-900">
                                Feasible Sites from Initial Study ({feasibleSitesForPpa.length})
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Check sites included in <strong>{batchDraft.batch_name}</strong> ({batchDraft.site_names.length} selected · {fmtNum(selectedKw, 1)} kWp). Unselected sites can be held for next PPA or dropped.
                              </div>
                            </div>
                            {!isReadOnlyView && (
                              <button
                                type="button"
                                disabled={syncingBatch}
                                onClick={() => void handleSaveAndSyncBatch()}
                                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                              >
                                {syncingBatch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                                Save {batchDraft.batch_name} &amp; Sync → Survey
                              </button>
                            )}
                          </div>

                          {feasibleSitesForPpa.length > 0 && (
                            <div className="border-b border-slate-200 bg-white px-3.5 py-2.5 space-y-2">
                              {/* Smart & Fast Controls Row */}
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                                    <input
                                      type="text"
                                      value={ppaSiteSearch}
                                      onChange={(e) => setPpaSiteSearch(e.target.value)}
                                      placeholder="Search site, district, division..."
                                      className="w-full rounded-md border border-slate-300 bg-white pl-8 pr-2.5 py-1 text-xs focus:border-slate-900 focus:outline-none"
                                    />
                                  </div>
                                  <select
                                    value={ppaStatusFilter}
                                    onChange={(e) => setPpaStatusFilter(e.target.value as any)}
                                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                                  >
                                    <option value="all">All Status ({feasibleSitesForPpa.length})</option>
                                    <option value="available">Available / Eligible ({feasibleSitesForPpa.filter(isSiteEligible).length})</option>
                                    <option value="selected">Selected ({batchDraft.site_names.length})</option>
                                    <option value="hold">Held Next PPA ({feasibleSitesForPpa.filter((s) => s.ppaStatus === 'hold_next_ppa').length})</option>
                                    <option value="dropped">Dropped ({droppedCount})</option>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => setPpaGroupByDivision((v) => !v)}
                                    className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                                      ppaGroupByDivision
                                        ? 'border-slate-900 bg-slate-900 text-white'
                                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    {ppaGroupByDivision ? 'Grouped by Division' : 'Flat List'}
                                  </button>
                                </div>

                                {!isReadOnlyView && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={filteredEligibleNames.length === 0}
                                      onClick={() =>
                                        handleBulkSelectPpaSites(
                                          filteredEligibleNames,
                                          allFilteredEligibleSelected ? 'deselect' : 'select'
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap disabled:opacity-45 ${
                                        allFilteredEligibleSelected
                                          ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                                          : 'border-emerald-600 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      }`}
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      {allFilteredEligibleSelected
                                        ? `All Selected (${filteredEligibleNames.length}) — Uncheck`
                                        : `Select All ${ppaDivFilter === 'ALL' && !q && ppaStatusFilter === 'all' ? '' : 'Filtered '}(${filteredEligibleNames.length})`}
                                    </button>
                                    {batchDraft.site_names.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleBulkSelectPpaSites(
                                            ppaDivFilter === 'ALL' && !q && ppaStatusFilter === 'all'
                                              ? batchDraft.site_names
                                              : filteredCheckedNames,
                                            'deselect'
                                          )
                                        }
                                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                      >
                                        Clear Selection
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>

                              {/* Division Quick-Switch Tabs */}
                              {divisionEntries.length > 1 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => setPpaDivFilter('ALL')}
                                    className={`rounded border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                                      ppaDivFilter === 'ALL'
                                        ? 'border-slate-900 bg-slate-900 text-white'
                                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    All Divisions ({feasibleSitesForPpa.length})
                                  </button>
                                  {divisionEntries.map(([divName, divSites]) => {
                                    const divSel = divSites.filter((s) => selectedNormSet.has(s.normKey)).length;
                                    const divKw = divSites.reduce((sum, s) => sum + s.totalDcKw, 0);
                                    const active = ppaDivFilter === divName;
                                    return (
                                      <button
                                        key={divName}
                                        type="button"
                                        onClick={() => setPpaDivFilter(active ? 'ALL' : divName)}
                                        className={`rounded border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap font-mono-tabular ${
                                          active
                                            ? 'border-teal-700 bg-teal-700 text-white'
                                            : divSel > 0
                                              ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/70'
                                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                        }`}
                                      >
                                        {divName} ({divSel > 0 ? `${divSel}/` : ''}{divSites.length} · {fmtNum(divKw, 0)} kWp)
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {feasibleSitesForPpa.length === 0 ? (
                            <div className="px-4 py-6 text-center space-y-2">
                              <p className="text-xs text-slate-500">
                                No feasible OPEX sites found in Initial Study yet. Upload your Site List Excel or add sites in Step 2 first.
                              </p>
                              <button
                                type="button"
                                onClick={() => setViewingKey('initial_study_feasibility')}
                                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                              >
                                Go to Initial Study &amp; Feasibility
                              </button>
                            </div>
                          ) : filteredSites.length === 0 ? (
                            <div className="px-4 py-5 text-center text-xs text-slate-500">
                              No sites match the current search/division filter.
                            </div>
                          ) : ppaGroupByDivision ? (
                            <div className="divide-y divide-slate-200">
                              {groupedFilteredDivs.map(([divName, divSites]) => {
                                const divEligibleNames = divSites.filter(isSiteEligible).map((s) => s.siteName);
                                const divCheckedCount = divSites.filter((s) => selectedNormSet.has(s.normKey)).length;
                                const divAllSelected =
                                  divEligibleNames.length > 0 &&
                                  divEligibleNames.every((nm) => selectedNormSet.has(norm(nm)));
                                const divKw = divSites.reduce((sum, s) => sum + s.totalDcKw, 0);
                                const isCollapsed = Boolean(collapsedPpaDivs[divName]);

                                return (
                                  <div key={divName} className="bg-white">
                                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/90 px-3.5 py-2 border-b border-slate-100">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCollapsedPpaDivs((prev) => ({ ...prev, [divName]: !prev[divName] }))
                                        }
                                        className="flex items-center gap-2 text-left font-semibold text-slate-900 hover:text-slate-700"
                                      >
                                        {isCollapsed ? (
                                          <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                                        ) : (
                                          <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                                        )}
                                        <span>{divName}</span>
                                        <span className="text-[11px] font-normal text-slate-500 font-mono-tabular">
                                          · {divSites.length} site{divSites.length === 1 ? '' : 's'} · {fmtNum(divKw, 1)} kWp ·{' '}
                                          <strong className={divCheckedCount > 0 ? 'text-emerald-700' : 'text-slate-600'}>
                                            {divCheckedCount} selected
                                          </strong>
                                        </span>
                                      </button>
                                      {!isReadOnlyView && divEligibleNames.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleBulkSelectPpaSites(
                                              divEligibleNames,
                                              divAllSelected ? 'deselect' : 'select'
                                            )
                                          }
                                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                                            divAllSelected
                                              ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                                              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                                          }`}
                                        >
                                          {divAllSelected
                                            ? `Deselect ${divName} (${divEligibleNames.length})`
                                            : `Select All ${divName} (${divEligibleNames.length})`}
                                        </button>
                                      )}
                                    </div>
                                    {!isCollapsed && (
                                      <div className="divide-y divide-slate-100">
                                        {divSites.map(renderSiteRow)}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="divide-y divide-slate-100">
                              {filteredSites.map(renderSiteRow)}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <p className="text-[11px] text-slate-500">
                      Only sites saved inside a PPA batch auto-sync to Physical Survey, BOQ &amp; Design. Missed or delayed sites stay available under &ldquo;Hold Next PPA&rdquo; for PPA-02, PPA-03, etc.
                    </p>

                    {/* Drop Site Reason Popup Modal */}
                    {dropPromptSite && (
                      <SafeModalBackdrop
                        open
                        onClose={() => setDropPromptSite(null)}
                        disabled={syncingBatch}
                        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
                      >
                        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold text-slate-900">Drop Site from PPA</h4>
                            <button
                              type="button"
                              onClick={() => setDropPromptSite(null)}
                              aria-label="Close"
                              title="Close (Esc)"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                          <p className="text-slate-600">
                            Mark <strong>{dropPromptSite.siteName}</strong> as Dropped (won&apos;t sync to Physical Survey). You can restore it anytime.
                          </p>
                          <label className="block space-y-1">
                            <span className="font-medium text-slate-700">Reason (optional)</span>
                            <input
                              type="text"
                              autoFocus
                              value={dropPromptSite.reason}
                              onChange={(e) => setDropPromptSite({ ...dropPromptSite, reason: e.target.value })}
                              placeholder="e.g., Client excluded roof, structural issue..."
                              className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
                            />
                          </label>
                          <div className="flex justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setDropPromptSite(null)}
                              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={syncingBatch}
                              onClick={() =>
                                void handleUpdatePpaSiteStatus(dropPromptSite.siteName, 'dropped', dropPromptSite.reason)
                              }
                              className="rounded-md bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                            >
                              Confirm Drop
                            </button>
                          </div>
                        </div>
                      </SafeModalBackdrop>
                    )}
                  </div>
                );
              })()}

              {/* STEP: Survey, BOQ & Design (OPEX) OR Survey, BOQ & Quotation (CAPEX) */}
              {(viewingStage.key === 'survey_boq_design' || viewingStage.key === 'survey_boq_quotation') && (
                <div className="space-y-4">
                  {/* Price Quotation Strip — STRICTLY CAPEX ONLY */}
                  {activeTrack === 'CAPEX' && (
                    <div className="grid grid-cols-1 gap-3 border-b border-slate-200 pb-4 sm:grid-cols-3 text-xs">
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Quotation Ref No.</span>
                        <input
                          type="text"
                          disabled={isReadOnlyView}
                          value={draftFields.quotation_ref}
                          onChange={(e) => setDraftFields({ ...draftFields, quotation_ref: e.target.value })}
                          placeholder="e.g., QTN-2026-041"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Quotation Date</span>
                        <input
                          type="date"
                          disabled={isReadOnlyView}
                          value={draftFields.quotation_date}
                          onChange={(e) => setDraftFields({ ...draftFields, quotation_date: e.target.value })}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Quoted Price (BDT)</span>
                        <input
                          type="number"
                          disabled={isReadOnlyView}
                          value={draftFields.quotation_amount_bdt}
                          onChange={(e) => setDraftFields({ ...draftFields, quotation_amount_bdt: e.target.value })}
                          placeholder="e.g., 4500000"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                  )}

                  {/* Survey Sites Status & Quick Actions (PPA Signed + Initial Study Physically Visited) */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">
                          Survey &amp; Design Sites ({activeSurveySites.length})
                          {removedSurveySites.length > 0 && (
                            <span className="ml-2 font-normal text-slate-500">
                              · {removedSurveySites.length} removed (kept in Initial Study)
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Sites physically visited in Initial Study are highlighted automatically. Use the official 5-step <strong>Site Survey Form</strong> (manual or Photo/PDF OCR), or <strong>Bulk / OCR Upload</strong> for Excel, CSV, photos, or multi-page PDFs.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenBulkImport(activeSurveySites[0] || null)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100"
                        title="Upload Excel/CSV OR scan handwritten survey Photos / multi-page PDFs with OCR"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Bulk / OCR Upload (Excel · Photo · PDF)
                      </button>
                    </div>

                    {activeSurveySites.length === 0 ? (
                      <div className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-3 text-[11px] text-slate-600">
                        No active Survey sites yet. Promote feasible sites from Initial Study / PPA Signed, or re-add a removed site below.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                        {activeSurveySites.map((s) => {
                          const sNorm = String(s.site_name || '').trim().toLowerCase();
                          const isVisitedInInitial = visitedDeskSiteNormSet.has(sNorm);
                          const scopedDeskRows = (isBoth
                            ? deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() === activeTrack)
                            : deskRows
                          ).filter((r) => String(r.site_name || '').trim().toLowerCase() === sNorm);
                          const initBldgCount = scopedDeskRows.length;
                          const siteBldgs = buildings.filter((b) => b.site_id === s.id);
                          const bldCount = siteBldgs.length;
                          const isMultiple = initBldgCount > 1 || bldCount > 1;
                          const remainingBldgs = Math.max(0, initBldgCount - bldCount);

                          // Smart missing-data audit across entered buildings for this site
                          const missingChips: Array<{ label: string; bldg: SolarBuilding | null; sec: 1 | 2 | 3 | 4 | 5 }> = [];
                          if (bldCount === 0) {
                            missingChips.push({
                              label: isMultiple ? `Upload ${initBldgCount} buildings` : 'Survey Form pending',
                              bldg: null,
                              sec: 1,
                            });
                          } else {
                            let firstNoContact: SolarBuilding | null = null;
                            let firstNoNsEw: SolarBuilding | null = null;
                            let firstNoElec: SolarBuilding | null = null;
                            let firstNoMccb: SolarBuilding | null = null;
                            let firstNoSurveyor: SolarBuilding | null = null;
                            siteBldgs.forEach((b) => {
                              if (!firstNoContact && (!String(b.contact_person || '').trim() || !String(b.contact_mobile || '').trim())) {
                                firstNoContact = b;
                              }
                              const blks = parseRoofBlocks(b.roof_blocks_json);
                              if (
                                !firstNoNsEw &&
                                b.data_status !== 'Not suitable' &&
                                !blks.some((blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0)
                              ) {
                                firstNoNsEw = b;
                              }
                              const el = parseElectricalInfo(b.electrical_json);
                              if (!firstNoElec && (!String(el.utility || '').trim() || !String(el.sanctioned_load_kw || '').trim())) {
                                firstNoElec = b;
                              }
                              const mccbs = parseMccbRows(b.mccb_rows_json);
                              if (
                                !firstNoMccb &&
                                !mccbs.some((m) => String(m.rating_a || '').trim()) &&
                                !String(el.existing_mccb_text || '').trim()
                              ) {
                                firstNoMccb = b;
                              }
                              if (!firstNoSurveyor && !String(b.surveyor_name || '').trim()) {
                                firstNoSurveyor = b;
                              }
                            });
                            if (firstNoContact) missingChips.push({ label: 'Contact', bldg: firstNoContact, sec: 1 });
                            if (firstNoNsEw) missingChips.push({ label: 'N–S × E–W', bldg: firstNoNsEw, sec: 2 });
                            if (firstNoElec) missingChips.push({ label: 'Utility / Load', bldg: firstNoElec, sec: 3 });
                            if (firstNoMccb) missingChips.push({ label: 'MCCB', bldg: firstNoMccb, sec: 3 });
                            if (firstNoSurveyor) missingChips.push({ label: 'Surveyor', bldg: firstNoSurveyor, sec: 5 });
                            if (remainingBldgs > 0) {
                              missingChips.push({ label: `+${remainingBldgs} more bldg(s)`, bldg: null, sec: 1 });
                            }
                          }
                          const isFullyReady = bldCount > 0 && missingChips.length === 0;

                          return (
                            <div
                              key={s.id}
                              className="flex flex-col gap-2 rounded-md border border-slate-200 bg-white px-3 py-2.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-slate-900 truncate">{s.site_name}</span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                        isMultiple ? 'bg-indigo-100 text-indigo-900' : 'bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {isMultiple ? `Multiple (${Math.max(initBldgCount, bldCount)} bldgs)` : 'Single Building'}
                                    </span>
                                    {isVisitedInInitial && (
                                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                                        Visited
                                      </span>
                                    )}
                                    {isFullyReady && (
                                      <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900">
                                        Survey Complete
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {s.division ? `${s.division} · ` : ''}
                                    {bldCount}
                                    {initBldgCount > 0 ? ` / ${initBldgCount}` : ''} building(s) surveyed
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExactSurveyModal({
                                        siteId: s.id,
                                        building: isMultiple ? null : siteBldgs[0] || null,
                                        initialSection: isMultiple ? 1 : missingChips[0]?.sec || 1,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-slate-900 bg-slate-900 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-slate-800"
                                    title="Open official 5-step Site Survey Form (manual entry or Photo/PDF OCR auto-fill)"
                                  >
                                    <ClipboardCheck className="h-3 w-3" />
                                    {isMultiple
                                      ? '+ New Site Survey'
                                      : siteBldgs[0]
                                        ? isFullyReady
                                          ? 'View / Edit Survey'
                                          : 'Complete Survey'
                                        : 'Site Survey Form'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onOpenBulkImport(s)}
                                    className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[10px] font-semibold text-indigo-900 hover:bg-indigo-100"
                                    title="Bulk upload via Excel/CSV OR scan single/multiple handwritten Photo / PDF forms with AI OCR"
                                  >
                                    <Upload className="h-3 w-3" />
                                    Bulk / OCR{isMultiple && initBldgCount > 0 ? ` (${initBldgCount})` : ''}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRemoveSurveyTarget({ site: s, reason: '' })}
                                    className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[10px] font-semibold text-rose-700 hover:bg-rose-50"
                                    title="Remove from Survey (reason & Master Password required — stays safely in Initial Study)"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Remove
                                  </button>
                                </div>
                              </div>
                              {missingChips.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 pt-1.5">
                                  <span className="text-[10px] font-semibold text-amber-800">Remaining:</span>
                                  {missingChips.map((chip) => (
                                    <button
                                      key={`${s.id}_${chip.label}`}
                                      type="button"
                                      onClick={() =>
                                        setExactSurveyModal({
                                          siteId: s.id,
                                          building: chip.bldg,
                                          initialSection: chip.sec,
                                        })
                                      }
                                      className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
                                      title="Click to jump directly and complete this missing data (or use Bulk Upload above)"
                                    >
                                      {chip.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {removedSurveySites.length > 0 && (
                      <div className="pt-1 border-t border-slate-200">
                        <button
                          type="button"
                          onClick={() => setShowRemovedSurveyList((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-slate-900"
                        >
                          {showRemovedSurveyList ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          Removed from Survey ({removedSurveySites.length}) — still safe in Initial Study
                        </button>
                        {showRemovedSurveyList && (
                          <div className="mt-2 space-y-1.5">
                            {removedSurveySites.map((s) => (
                              <div
                                key={s.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px]"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="font-semibold text-slate-800">{s.site_name}</span>
                                  {s.survey_removed_reason && (
                                    <span className="ml-2 text-slate-500">Reason: {s.survey_removed_reason}</span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  disabled={restoringSurveyId === s.id}
                                  onClick={() => void handleSurveyRestore(s)}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  {restoringSurveyId === s.id ? 'Restoring...' : 'Re-add to Survey'}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Clean underline sub-switch inside step */}
                  <div className="flex flex-wrap items-center gap-5 border-b border-slate-200 text-xs">
                    <button
                      type="button"
                      onClick={() => setSurveySubView('boq')}
                      className={`pb-2 font-semibold border-b-2 -mb-px whitespace-nowrap ${
                        surveySubView === 'boq'
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <ClipboardCheck className="inline h-3.5 w-3.5 mr-1 -mt-0.5" />
                      Survey Forms &amp; Design ({buildings.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSurveySubView('dashboard')}
                      className={`pb-2 font-semibold border-b-2 -mb-px whitespace-nowrap ${
                        surveySubView === 'dashboard'
                          ? 'border-emerald-700 text-emerald-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <BarChart3 className="inline h-3.5 w-3.5 mr-1 -mt-0.5" />
                      Smart Electrical Dashboard
                    </button>
                    <button
                      type="button"
                      onClick={() => setSurveySubView('visits')}
                      className={`pb-2 font-semibold border-b-2 -mb-px whitespace-nowrap ${
                        surveySubView === 'visits'
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Extra Field Visit Notes ({visitForms.length})
                    </button>
                  </div>

                  {surveySubView === 'visits' ? (
                    <ProjectVisitFormsPanel
                      lang={lang}
                      project={project}
                      sites={activeSurveySites}
                      forms={visitForms}
                      solarBuildings={buildings}
                      initialSiteId={visitTargetSiteId}
                      autoOpenNew={autoOpenVisitForm}
                      ppaVerified={ppaOk}
                      onConsumedAutoOpen={() => setAutoOpenVisitForm(false)}
                      onRequirePassword={onRequirePassword}
                      onRefresh={onRefresh}
                      onTasksCreated={onOpenTasksTab}
                      onOpenFeasibilityReports={() => setSurveySubView('boq')}
                      onOpenBulkImport={onOpenBulkImport}
                    />
                  ) : surveySubView === 'dashboard' ? (
                    <SolarSmartElectricalDashboard
                      summary={surveyStageSummary}
                      deskRows={
                        isBoth
                          ? deskRows.filter((r) => String(r.track || 'OPEX').toUpperCase() === activeTrack)
                          : deskRows
                      }
                      deskAssumptions={deskAssumptions}
                      visitForms={visitForms}
                      solarPolicy={solarPolicy}
                      onJumpToSite={() => setSurveySubView('boq')}
                      onJumpToVisitForms={() => setSurveySubView('visits')}
                    />
                  ) : (
                    <SolarProjectPanel
                      project={project}
                      sites={activeSurveySites}
                      buildings={buildings}
                      progressRows={progressRows}
                      solarPanels={solarPanels}
                      solarPolicy={solarPolicy}
                      forcedSubView="feasibility"
                      ppaVerified={ppaOk}
                      onPipelineChanged={() => void loadGate()}
                      onOpenVisitForms={() => setSurveySubView('visits')}
                      onOpenDeskFeasibility={() => {
                        const deskSt = stages.find((s) => s.key === 'initial_study_feasibility');
                        if (deskSt) setViewingKey(deskSt.key);
                      }}
                      onOpenUpload={() => onOpenUpload('project', project.id, docCategoryForStage(viewingStage.key, activeTrack))}
                      onRequirePassword={onRequirePassword}
                      onRefresh={onRefresh}
                    />
                  )}
                </div>
              )}

              {/* STEP: Work Order */}
              {viewingStage.key === 'work_order' && (
                <div className="space-y-3 text-xs">
                  {activeTrack === 'OPEX' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
                      <span>
                        <strong>Optional for OPEX</strong> — Work Order is not mandatory or locked. Add details if issued, or continue straight to Execution &amp; COD.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const execSt = stages.find((s) => s.key === 'execution');
                          if (execSt) setViewingKey(execSt.key);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap"
                      >
                        Go to Execution &amp; COD <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                  {activeTrack === 'OPEX' && draftFields.wo_together_with_ppa && (
                    <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                      <span>Recorded together with PPA Signed ({draftFields.work_order_ref || draftFields.ppa_ref || 'Linked'}).</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="block font-medium text-slate-700">
                        Work Order / PO Reference No.{activeTrack === 'OPEX' ? ' (Optional)' : ''}
                      </span>
                      <input
                        type="text"
                        disabled={isReadOnlyView}
                        value={draftFields.work_order_ref}
                        onChange={(e) => setDraftFields({ ...draftFields, work_order_ref: e.target.value })}
                        placeholder="e.g., WO-2026-102"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block font-medium text-slate-700">
                        Work Order / PO Date{activeTrack === 'OPEX' ? ' (Optional)' : ''}
                      </span>
                      <input
                        type="date"
                        disabled={isReadOnlyView}
                        value={draftFields.work_order_date}
                        onChange={(e) => setDraftFields({ ...draftFields, work_order_date: e.target.value })}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* STEP: Execution & COD (OPEX) OR Execution, Handover & Payment (CAPEX) */}
              {viewingStage.key === 'execution' && (
                <div className="space-y-4">
                  {!execAllowed && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                      <span>
                        {activeTrack === 'CAPEX'
                          ? 'Work Order Ref/Date is required before completing Handover.'
                          : 'PPA must be signed & recorded before OPEX Execution & COD (Work Order is optional).'}
                      </span>
                    </div>
                  )}

                  {activeTrack === 'CAPEX' ? (
                    <div className="grid grid-cols-1 gap-3 border-b border-slate-200 pb-4 sm:grid-cols-4 text-xs">
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Handover Date</span>
                        <input
                          type="date"
                          disabled={isReadOnlyView}
                          value={draftFields.cod_or_handover_date}
                          onChange={(e) => setDraftFields({ ...draftFields, cod_or_handover_date: e.target.value })}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Payment Status</span>
                        <select
                          disabled={isReadOnlyView}
                          value={draftFields.payment_status}
                          onChange={(e) => setDraftFields({ ...draftFields, payment_status: e.target.value })}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-50"
                        >
                          {PAYMENT_STATUS_OPTIONS.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Payment Received Date</span>
                        <input
                          type="date"
                          disabled={isReadOnlyView}
                          value={draftFields.payment_received_date}
                          onChange={(e) => setDraftFields({ ...draftFields, payment_received_date: e.target.value })}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">Received Amount (BDT)</span>
                        <input
                          type="number"
                          disabled={isReadOnlyView}
                          value={draftFields.payment_received_bdt}
                          onChange={(e) => setDraftFields({ ...draftFields, payment_received_bdt: e.target.value })}
                          placeholder="0"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 border-b border-slate-200 pb-4 sm:grid-cols-3 text-xs">
                      <label className="space-y-1">
                        <span className="block font-medium text-slate-700">COD Date</span>
                        <input
                          type="date"
                          disabled={isReadOnlyView}
                          value={draftFields.cod_or_handover_date}
                          onChange={(e) => setDraftFields({ ...draftFields, cod_or_handover_date: e.target.value })}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                        />
                      </label>
                      <div className="sm:col-span-2 flex items-end text-[11px] text-slate-500 pb-1.5">
                        Commercial terms: {draftFields.ppa_tenure_years || '—'} yr PPA
                        {draftFields.ppa_tariff_bdt ? ` · ${draftFields.ppa_tariff_bdt} BDT/kWh` : ''}
                        {draftFields.work_order_ref ? ` · WO ${draftFields.work_order_ref}` : ''}
                      </div>
                    </div>
                  )}

                  <SolarProjectPanel
                    project={project}
                    sites={sites}
                    buildings={buildings}
                    progressRows={progressRows}
                    solarPanels={solarPanels}
                    solarPolicy={solarPolicy}
                    forcedSubView="progress"
                    ppaVerified={execAllowed}
                    onPipelineChanged={() => void loadGate()}
                    onOpenUpload={() => onOpenUpload('project', project.id, docCategoryForStage('execution', activeTrack))}
                    onRequirePassword={onRequirePassword}
                    onRefresh={onRefresh}
                  />
                </div>
              )}

              {/* CUSTOM INSERTED STEP (e.g., SB Clearance) */}
              {![
                'mou_signed',
                'initial_study_feasibility',
                'ppa_signed',
                'survey_boq_design',
                'survey_boq_quotation',
                'work_order',
                'execution',
              ].includes(viewingStage.key) && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Reference / Clearance No.</span>
                    <input
                      type="text"
                      disabled={isReadOnlyView}
                      value={stageEdit.stage_ref}
                      onChange={(e) => setStageEdit({ ...stageEdit, stage_ref: e.target.value })}
                      placeholder="e.g., REF-2026-07"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Date</span>
                    <input
                      type="date"
                      disabled={isReadOnlyView}
                      value={stageEdit.completion_date}
                      onChange={(e) => setStageEdit({ ...stageEdit, completion_date: e.target.value })}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Responsible Person</span>
                    <input
                      type="text"
                      disabled={isReadOnlyView}
                      value={stageEdit.responsible_name}
                      onChange={(e) => setStageEdit({ ...stageEdit, responsible_name: e.target.value })}
                      placeholder="Owner name"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 disabled:bg-slate-50"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Mobile</span>
                    <input
                      type="text"
                      disabled={isReadOnlyView}
                      value={stageEdit.responsible_mobile}
                      onChange={(e) => setStageEdit({ ...stageEdit, responsible_mobile: e.target.value })}
                      placeholder="01XXXXXXXXX"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular disabled:bg-slate-50"
                    />
                  </label>
                </div>
              )}

              {/* LINKED DOCUMENTS INSIDE THIS STEP (Actual filenames, clickable) */}
              <div className="border-t border-slate-200 pt-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <FileText className="h-3.5 w-3.5 text-slate-500" />
                    <span>Linked Documents ({viewedDocs.length})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={stepUploading}
                      onClick={() => {
                        setUploadingStepKey(viewingStage.key);
                        stepUploadRef.current?.click();
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      {stepUploading && uploadingStepKey === viewingStage.key ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Upload className="h-3 w-3" />
                      )}
                      + Upload to this step
                    </button>
                    <button
                      type="button"
                      onClick={onOpenDocsTab}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline whitespace-nowrap"
                    >
                      All Docs ({documents.length})
                    </button>
                  </div>
                </div>

                {viewedDocs.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    No files linked to this step yet. Upload signed copies, Excel sheets, or reports directly here.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                    {viewedDocs.map((doc) => (
                      <a
                        key={doc.id}
                        href={`/api/documents/${doc.id}/download`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-blue-800 hover:underline truncate">
                            {doc.formatted_filename}
                          </div>
                          <div className="text-[10.5px] text-slate-500">
                            {doc.doc_category}
                            {doc.optimized_size_bytes ? ` · ${formatBytesShort(doc.optimized_size_bytes)}` : ''}
                          </div>
                        </div>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* DATE-WISE ACTIVITY LOG */}
              <div className="border-t border-slate-200 pt-4 space-y-2.5 text-xs">
                <span className="block font-semibold text-slate-800">
                  Date-Wise Activity Log ({(viewingStage.activity_logs || []).length})
                </span>
                {(viewingStage.activity_logs || []).length > 0 && (
                  <div className="divide-y divide-slate-100">
                    {(viewingStage.activity_logs || []).map((lg) => (
                      <div key={lg.id} className="flex gap-3 py-1.5">
                        <span className="shrink-0 font-mono-tabular text-slate-500">
                          {lg.date ? formatDateDMY(lg.date) : '—'}
                        </span>
                        <span className="text-slate-800">{lg.note}</span>
                      </div>
                    ))}
                  </div>
                )}
                {!isReadOnlyView && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="date"
                      value={logDate}
                      onChange={(e) => setLogDate(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-xs"
                    />
                    <input
                      type="text"
                      value={logNote}
                      onChange={(e) => setLogNote(e.target.value)}
                      placeholder="Add progress note / call summary / submission update..."
                      className="flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddLogNote();
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={saving || !logNote.trim()}
                      onClick={() => void handleAddLogNote()}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                    >
                      + Log
                    </button>
                  </div>
                )}
              </div>

              {/* BOTTOM ACTION BAR */}
              {!isReadOnlyView && viewingStage.key !== 'feasibility_report' && (() => {
                const nextPendingStage = stages
                  .slice(viewingIndex + 1)
                  .find((s) => s.status !== 'Completed & Approved' && s.status !== 'Skipped');
                const execStage = stages.find((s) => s.key === 'execution');
                return (
                  <div className="space-y-2.5 border-t border-slate-200 pt-4">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-600">All {activeTrack} Steps:</span>
                      {stages.map((st, idx) => {
                        const isDone = st.status === 'Completed & Approved';
                        const isSkipped = st.status === 'Skipped';
                        const isCurr = st.key === viewingStage.key;
                        return (
                          <React.Fragment key={st.key}>
                            {idx > 0 && <span className="text-slate-300">→</span>}
                            <button
                              type="button"
                              onClick={() => setViewingKey(st.key)}
                              className={`transition-colors hover:underline ${
                                isCurr
                                  ? 'font-semibold text-slate-900 underline decoration-slate-400 underline-offset-2'
                                  : isDone
                                    ? 'font-medium text-emerald-700'
                                    : isSkipped
                                      ? 'text-amber-700 line-through'
                                      : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {idx + 1}. {st.label}
                            </button>
                          </React.Fragment>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[11px] text-slate-500">
                        {activeTrack === 'OPEX' && viewingStage.key === 'work_order'
                          ? `Optional step: add WO Ref/Date or skip straight to ${execStage?.label || 'Execution & COD'}.`
                          : 'Input required to complete: Ref/Date, site data, uploaded document, or Activity Log note.'}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveCurrentStage()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                          Save {viewingStage.label}
                        </button>
                        {activeTrack === 'OPEX' && viewingStage.key === 'work_order' && execStage && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => setViewingKey(execStage.key)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                          >
                            <span>Skip {viewingStage.label} → {execStage.label}</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleCompleteStage()}
                          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <span>
                            {nextPendingStage
                              ? `Complete ${viewingStage.label} → ${nextPendingStage.label}`
                              : `Complete ${viewingStage.label}`}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {showFeasibilityStudio && (
        <SolarFeasibilityExportModal
          projectId={project.id}
          projectTitle={project.title}
          onClose={() => setShowFeasibilityStudio(false)}
        />
      )}

      {removeSurveyTarget && (
        <SafeModalBackdrop
          open
          onClose={() => setRemoveSurveyTarget(null)}
          disabled={removingSurveyBusy}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">Remove Site from Survey</h4>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  <strong>{removeSurveyTarget.site.site_name}</strong> will be removed from Survey &amp; Design only. It will remain completely safe inside <strong>Initial Study</strong> so you can re-add it anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRemoveSurveyTarget(null)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">
                Reason for removing <span className="text-rose-600">*</span>
              </span>
              <textarea
                rows={3}
                value={removeSurveyTarget.reason}
                onChange={(e) =>
                  setRemoveSurveyTarget((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
                }
                placeholder="e.g., Access deferred, roof under repair, hold for Phase-2..."
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
            </label>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRemoveSurveyTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removingSurveyBusy || !removeSurveyTarget.reason.trim()}
                onClick={handleConfirmSurveyRemove}
                className="rounded-md bg-rose-600 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {removingSurveyBusy ? 'Removing...' : 'Continue (Password Required)'}
              </button>
            </div>
          </div>
        </SafeModalBackdrop>
      )}
      {exactSurveyModal && (
        <SolarBuildingFormModal
          projectId={project.id}
          sites={activeSurveySites.length > 0 ? activeSurveySites : sites}
          initialSiteId={exactSurveyModal.siteId}
          initialSection={exactSurveyModal.initialSection || 1}
          building={exactSurveyModal.building}
          allProjectBuildings={buildings}
          assumptions={surveyStageSummary.assumptions}
          solarPanels={solarPanels}
          onClose={() => setExactSurveyModal(null)}
          onSaved={async () => {
            setExactSurveyModal(null);
            await onRefresh();
          }}
          onRequirePassword={onRequirePassword}
        />
      )}
    </div>
  );
};
