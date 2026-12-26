import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  GitMerge,
  Globe,
  Loader2,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  computeDeskFeasibility,
  DEFAULT_DESK_ASSUMPTIONS,
  fmtNum,
  type DeskAssumptions,
  type DeskFeasibilityRowComputed,
  type DeskFeasibilityRowRaw,
  type DeskGateRecord,
  type SolarTrackKey,
} from '../lib/deskFeasibility';
import type { Project, ProjectSite, ProjectVisitForm } from '../types/office';
import {
  SolarDuplicateResolverModal,
  type DuplicateCandidateItem,
  type DuplicateDiffItem,
  type DuplicateResolutionAction,
} from './SolarDuplicateResolverModal';

interface DeskPreviewRow {
  rowKey: string;
  sourceRowNumber: number;
  include: boolean;
  division: string;
  district: string;
  site_name: string;
  building_name: string;
  roof_area_sqft: number;
  existing_solar: string;
  existing_solar_condition: string;
  avg_monthly_bill_bdt: number | null;
  remarks: string;
  warning?: string;
  duplicateType: 'none' | 'exact' | 'diff';
  duplicateSource: 'existing' | 'batch' | null;
  duplicateTargetId: number | null;
  duplicateTargetKey: string | null;
  duplicateDiffs: DuplicateDiffItem[];
  action: 'insert' | 'merge' | 'keep_separate' | 'remove';
}

interface DeskImportPreviewState {
  fileName: string;
  sheetName: string;
  mode: 'append' | 'replace';
  isDocument: boolean;
  detectedColumns: Array<{ field: string; headerLabel: string }>;
  warnings: string[];
  rejectedCellsCount: number;
  aiAudit: { usedAi: boolean; status: 'verified' | 'warnings' | 'fallback'; summary: string; warnings: string[] };
  rows: DeskPreviewRow[];
}

interface LinkedSurveyBuildingItem {
  id: number;
  site_id: number;
  site_name: string;
  building_code: string;
  building_name: string;
  roof_type: string;
  total_usable_area_sqft: number;
  data_status: string;
  revision_status: string;
  revision_note: string;
  updated_at: string;
}

const COMMON_AREA_PRESETS = [
  { label: 'Small Block (2,000)', sqft: 2000, desc: 'Small Guard / Annex Est.' },
  { label: 'Std Quarter (3,500)', sqft: 3500, desc: 'Standard Quarter / Barrack' },
  { label: 'Admin / Main (5,000)', sqft: 5000, desc: 'Main Office / Admin Roof' },
  { label: 'Large Complex (7,500)', sqft: 7500, desc: 'Large Building Est.' },
  { label: 'Warehouse (10,000)', sqft: 10000, desc: 'Warehouse / Shed Est.' },
] as const;

interface SolarDeskFeasibilityPanelProps {
  project: Project;
  activeTrack?: SolarTrackKey;
  isBothProject?: boolean;
  visitForms?: ProjectVisitForm[];
  projectSites?: ProjectSite[];
  onRefreshParent: () => Promise<void>;
  onPipelineChanged?: () => void;
  onJumpToVisitForm?: (siteName?: string) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
}

type DeskTab = 'sites' | 'dashboard' | 'feasible' | 'division' | 'district';

const modelBadgeCls = (model: string, isSpecial: boolean) => {
  if (model === 'OPEX (Priority)') return 'bg-emerald-50 text-emerald-900 border-emerald-300';
  if (isSpecial) return 'bg-amber-50 text-amber-900 border-amber-300';
  if (model === 'OPEX') return 'bg-white text-slate-800 border-slate-300';
  return 'bg-amber-50 text-amber-900 border-amber-300';
};

const modelRowBg = (model: string, isSpecial: boolean) => {
  if (model === 'OPEX (Priority)') return 'bg-emerald-50/40';
  if (isSpecial) return 'bg-amber-50/40';
  if (model === 'OPEX') return 'bg-white';
  return 'bg-amber-50/25';
};

const normSiteKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

interface SiteGroupItem {
  key: string;
  siteNameKey: string;
  site_name: string;
  division: string;
  district: string;
  rows: DeskFeasibilityRowComputed[];
  hasBuildings: boolean;
  buildingCount: number;
  feasibleCount: number;
  promotedCount: number;
  visitedCount: number;
  ppaSelectedCount: number;
  totalAreaSqft: number;
  totalDcKw: number;
  totalAcKw: number;
  isExcluded: boolean;
  excludedReason: string;
  track: SolarTrackKey;
}

export const SolarDeskFeasibilityPanel: React.FC<SolarDeskFeasibilityPanelProps> = ({
  project,
  activeTrack,
  isBothProject = false,
  visitForms = [],
  projectSites = [],
  onRefreshParent,
  onPipelineChanged,
  onJumpToVisitForm,
  onRequirePassword,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<DeskFeasibilityRowRaw[]>([]);
  const [assumptions, setAssumptions] = useState<DeskAssumptions>(DEFAULT_DESK_ASSUMPTIONS);
  const [initialStudyClosed, setInitialStudyClosed] = useState(false);
  const [initialClosedAt, setInitialClosedAt] = useState('');

  const [deskTab, setDeskTab] = useState<DeskTab>('sites');
  const [uploadMode, setUploadMode] = useState<'replace' | 'append'>('append');
  const [uploading, setUploading] = useState(false);
  const [savingAssump, setSavingAssump] = useState(false);
  const [closingStudy, setClosingStudy] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [showAssumpEditor, setShowAssumpEditor] = useState(false);
  const [showAddRow, setShowAddRow] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [updatingRowId, setUpdatingRowId] = useState<number | null>(null);
  const [expandedSiteKeys, setExpandedSiteKeys] = useState<Record<string, boolean>>({});
  const [surveyBuildingsBySite, setSurveyBuildingsBySite] = useState<Record<string, LinkedSurveyBuildingItem[]>>({});
  const [addBuildingForSite, setAddBuildingForSite] = useState<{
    site_name: string;
    division: string;
    district: string;
    building_name: string;
    area_mode: 'measured' | 'other_common';
    ns_ft: string;
    ew_ft: string;
    roof_area_sqft: string;
    common_preset_label: string;
    roof_type: 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other';
    remarks: string;
  } | null>(null);
  const [savingDirectSurveyBldg, setSavingDirectSurveyBldg] = useState(false);

  const [filterDiv, setFilterDiv] = useState('');
  const [siteFilterStatus, setSiteFilterStatus] = useState<'all' | 'feasible_ready' | 'visited' | 'has_survey_bldgs' | 'capex_suggested' | 'promoted'>('all');
  const [siteSearchQ, setSiteSearchQ] = useState('');
  const [selectedSiteKeys, setSelectedSiteKeys] = useState<string[]>([]);
  const [excludePrompt, setExcludePrompt] = useState<{
    mode: 'bulk' | 'single';
    siteNames: string[];
    reason: string;
  } | null>(null);
  const [savingExclusion, setSavingExclusion] = useState(false);

  const [deskImportPreview, setDeskImportPreview] = useState<DeskImportPreviewState | null>(null);
  const [committingImport, setCommittingImport] = useState(false);
  const [showImportDupModal, setShowImportDupModal] = useState(false);
  const [importDupDismissed, setImportDupDismissed] = useState(false);

  const [confirmDeleteSites, setConfirmDeleteSites] = useState<{ names: string[]; rowIds: number[] } | null>(null);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [showLiveDupModal, setShowLiveDupModal] = useState(false);
  const [resolvingLiveDups, setResolvingLiveDups] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState<'pdf' | 'xlsx' | null>(null);
  const [pendingReportExport, setPendingReportExport] = useState<{ format: 'pdf' | 'xlsx'; hqKwInput: string } | null>(null);

  const [newRow, setNewRow] = useState({
    division: '',
    district: '',
    site_name: '',
    building_name: '',
    roof_area_sqft: '',
    existing_solar: 'No',
    existing_solar_condition: '',
    remarks: '',
    physical_visit_done: false,
  });

  const effectiveTrack: SolarTrackKey =
    activeTrack || (String(project.solar_type || '').toUpperCase() === 'CAPEX' ? 'CAPEX' : 'OPEX');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{
        rows: DeskFeasibilityRowRaw[];
        assumptions: DeskAssumptions;
        gate: DeskGateRecord;
        surveyBuildingsBySite?: Record<string, LinkedSurveyBuildingItem[]>;
      }>(`/api/projects/${project.id}/desk`);
      setRows(Array.isArray(data.rows) ? data.rows : []);
      setAssumptions(data.assumptions || DEFAULT_DESK_ASSUMPTIONS);
      setInitialStudyClosed(Boolean(data.gate?.initial_study_closed));
      setInitialClosedAt(String(data.gate?.initial_closed_at || ''));
      setSurveyBuildingsBySite(data.surveyBuildingsBySite && typeof data.surveyBuildingsBySite === 'object' ? data.surveyBuildingsBySite : {});
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to load Initial Site Study data.' });
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Filter rows by active track when on a BOTH project (each track manages its own assigned sites)
  const trackRows = useMemo(() => {
    if (!isBothProject) return rows;
    return rows.filter((r) => {
      const t = String(r.track || 'OPEX').toUpperCase();
      return t === effectiveTrack;
    });
  }, [rows, isBothProject, effectiveTrack]);

  // Fallback synthesis if Survey-linked buildings exist without Initial Study rows
  const surveyFallbackRows = useMemo<DeskFeasibilityRowRaw[]>(() => {
    if (trackRows.length > 0) return [];
    if (isBothProject && effectiveTrack === 'CAPEX') return [];
    const usableFactor = Math.max(0.01, (assumptions.usable_pct || 70) / 100);
    const out: DeskFeasibilityRowRaw[] = [];
    let order = 1;
    for (const list of Object.values(surveyBuildingsBySite)) {
      for (const b of list) {
        const grossArea = Math.round((Number(b.total_usable_area_sqft || 0) / usableFactor) * 100) / 100;
        out.push({
          id: -Math.abs(Number(b.id) || order),
          project_id: project.id,
          division: '',
          district: '',
          site_name: b.site_name || `Site ${order}`,
          building_name: b.building_name || '',
          roof_area_sqft: grossArea,
          existing_solar: 'No',
          existing_solar_condition: '',
          avg_monthly_bill_bdt: null,
          remarks: b.data_status ? `Survey (${b.data_status})` : '',
          source_order: order,
          promoted_site_id: b.site_id,
          promoted_building_id: b.id,
          visit_mode: 'physical',
          physical_visit_done: 1,
          is_excluded: 0,
          ppa_selected: 1,
          track: effectiveTrack,
        });
        order += 1;
      }
    }
    return out;
  }, [trackRows.length, isBothProject, effectiveTrack, surveyBuildingsBySite, assumptions.usable_pct, project.id]);

  const usingSurveyFallback = trackRows.length === 0 && surveyFallbackRows.length > 0;
  const effectiveReportRows = trackRows.length > 0 ? trackRows : surveyFallbackRows;

  const summary = useMemo(() => computeDeskFeasibility(effectiveReportRows, assumptions), [effectiveReportRows, assumptions]);

  const divisions = useMemo(
    () => Array.from(new Set(trackRows.map((r) => r.division.trim()).filter(Boolean))).sort(),
    [trackRows]
  );

  // Group rows into Site-First expandable rows (include division + district + site_name so same site name in different districts stays separate)
  const siteGroups = useMemo<SiteGroupItem[]>(() => {
    const map = new Map<string, SiteGroupItem>();
    for (const r of summary.rows) {
      const sName = r.site_name?.trim() || 'Main Site';
      const sNameKey = normSiteKey(sName);
      const k = `${normSiteKey(r.division || '')}::${normSiteKey(r.district || '')}::${sNameKey}`;
      const isEx = Number(r.is_excluded) === 1;
      const reason = String(r.excluded_reason || '').trim();
      const isVisited = Number(r.physical_visit_done) === 1 || r.visit_mode === 'physical';
      const isPpa = r.ppa_selected === undefined || Number(r.ppa_selected) !== 0;
      const cur = map.get(k);
      if (!cur) {
        map.set(k, {
          key: k,
          siteNameKey: sNameKey,
          site_name: sName,
          division: r.division || '',
          district: r.district || '',
          rows: [r],
          hasBuildings: Boolean(r.building_name && r.building_name.trim()),
          buildingCount: 1,
          feasibleCount: r.opexFeasible ? 1 : 0,
          promotedCount: r.promoted_building_id ? 1 : 0,
          visitedCount: isVisited ? 1 : 0,
          ppaSelectedCount: isPpa ? 1 : 0,
          totalAreaSqft: r.roof_area_sqft,
          totalDcKw: r.dcKw,
          totalAcKw: r.acKw,
          isExcluded: isEx,
          excludedReason: reason,
          track: String(r.track || effectiveTrack).toUpperCase() === 'CAPEX' ? 'CAPEX' : 'OPEX',
        });
      } else {
        cur.rows.push(r);
        cur.buildingCount += 1;
        cur.hasBuildings = cur.rows.length > 1 || Boolean(r.building_name && r.building_name.trim());
        cur.feasibleCount += r.opexFeasible ? 1 : 0;
        cur.promotedCount += r.promoted_building_id ? 1 : 0;
        cur.visitedCount += isVisited ? 1 : 0;
        cur.ppaSelectedCount += isPpa ? 1 : 0;
        cur.totalAreaSqft += r.roof_area_sqft;
        cur.totalDcKw += r.dcKw;
        cur.totalAcKw += r.acKw;
        if (isEx) {
          cur.isExcluded = true;
          if (!cur.excludedReason && reason) cur.excludedReason = reason;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalDcKw - a.totalDcKw);
  }, [summary.rows, effectiveTrack]);

  const filteredSiteGroups = useMemo(() => {
    const q = siteSearchQ.trim().toLowerCase();
    return siteGroups.filter((g) => {
      if (filterDiv && g.division.trim() !== filterDiv) return false;
      if (siteFilterStatus === 'capex_suggested' && !g.isExcluded && g.feasibleCount > 0) return false;
      if (siteFilterStatus === 'visited' && g.visitedCount === 0) return false;
      if (siteFilterStatus === 'has_survey_bldgs' && (surveyBuildingsBySite[g.siteNameKey] || []).length === 0) return false;
      if (siteFilterStatus === 'promoted' && g.promotedCount === 0) return false;
      if (siteFilterStatus === 'feasible_ready' && (g.isExcluded || g.feasibleCount === 0 || g.promotedCount >= g.feasibleCount)) return false;
      if (q) {
        const bNames = g.rows.map((x) => x.building_name).join(' ');
        const hay = `${g.site_name} ${g.division} ${g.district} ${bNames} ${g.excludedReason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [siteGroups, siteSearchQ, filterDiv, siteFilterStatus, surveyBuildingsBySite]);

  const excludedSitesCount = useMemo(
    () => siteGroups.filter((g) => g.isExcluded || g.feasibleCount === 0).length,
    [siteGroups]
  );
  const visitedSitesCount = useMemo(() => siteGroups.filter((g) => g.visitedCount > 0).length, [siteGroups]);
  const readyFeasibleSitesCount = useMemo(
    () => siteGroups.filter((g) => !g.isExcluded && g.feasibleCount > 0 && g.promotedCount < g.feasibleCount).length,
    [siteGroups]
  );
  const surveyLinkedSitesCount = useMemo(
    () => siteGroups.filter((g) => (surveyBuildingsBySite[g.siteNameKey] || []).length > 0).length,
    [siteGroups, surveyBuildingsBySite]
  );
  const totalLinkedSurveyBuildingsCount = useMemo(
    () => Object.values(surveyBuildingsBySite).reduce((sum, list) => sum + list.length, 0),
    [surveyBuildingsBySite]
  );
  const totalLinkedSurveyAreaSqft = useMemo(
    () =>
      Object.values(surveyBuildingsBySite).reduce(
        (sum, list) => sum + list.reduce((s, b) => s + Number(b.total_usable_area_sqft || 0), 0),
        0
      ),
    [surveyBuildingsBySite]
  );

  const toggleExpandSite = (key: string) => {
    setExpandedSiteKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleSiteSelect = (key: string) => {
    setSelectedSiteKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const toggleSelectAllFilteredSites = () => {
    const visibleKeys = filteredSiteGroups.map((g) => g.key);
    const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedSiteKeys.includes(k));
    if (allSelected) {
      setSelectedSiteKeys((prev) => prev.filter((k) => !visibleKeys.includes(k)));
    } else {
      setSelectedSiteKeys((prev) => Array.from(new Set([...prev, ...visibleKeys])));
    }
  };

  const handleUploadExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mode', uploadMode);
      fd.append('track', effectiveTrack);
      const res = await fetch(`/api/projects/${project.id}/desk/import-preview`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not inspect uploaded file.');
      const nextPreview: DeskImportPreviewState = {
        fileName: json.fileName || file.name,
        sheetName: json.sheetName || 'Sheet1',
        mode: uploadMode,
        isDocument: Boolean(json.isDocument),
        detectedColumns: Array.isArray(json.detectedColumns) ? json.detectedColumns : [],
        warnings: Array.isArray(json.warnings) ? json.warnings : [],
        rejectedCellsCount: Number(json.rejectedCellsCount || 0),
        aiAudit: json.aiAudit || {
          usedAi: false,
          status: 'fallback',
          summary: 'Verified with deterministic rules.',
          warnings: [],
        },
        rows: Array.isArray(json.rows) ? json.rows : [],
      };
      setDeskImportPreview(nextPreview);
      setImportDupDismissed(false);
      const hasDups = nextPreview.rows.some((r) => r.duplicateType !== 'none');
      setShowImportDupModal(hasDups);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Upload preview failed.' });
    } finally {
      setUploading(false);
    }
  };

  const handleCommitDeskImport = async () => {
    if (!deskImportPreview) return;
    const selected = deskImportPreview.rows.filter((r) => r.include && r.action !== 'remove');
    if (selected.length === 0) {
      setNotice({ ok: false, text: 'Select at least 1 row to save.' });
      return;
    }
    setCommittingImport(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; inserted: number; merged: number; totalProcessed: number }>(
        `/api/projects/${project.id}/desk/import-commit`,
        {
          method: 'POST',
          body: {
            mode: deskImportPreview.mode,
            track: effectiveTrack,
            fileName: deskImportPreview.fileName,
            rows: selected,
          },
        }
      );
      setDeskImportPreview(null);
      setShowImportDupModal(false);
      await loadData();
      setNotice({
        ok: true,
        text: `Saved ${res.inserted} new & ${res.merged} merged site/building row(s) from "${deskImportPreview.fileName}".`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not save site list.' });
    } finally {
      setCommittingImport(false);
    }
  };

  const importDuplicateItems = useMemo<DuplicateCandidateItem[]>(() => {
    if (!deskImportPreview) return [];
    return deskImportPreview.rows
      .filter((r) => r.duplicateType !== 'none')
      .map((r) => ({
        id: r.rowKey,
        title: r.building_name ? `${r.site_name} — ${r.building_name}` : r.site_name,
        subtitle: `${r.division || '—'} / ${r.district || '—'} · ${fmtNum(r.roof_area_sqft)} sq ft`,
        sourceLabel:
          r.duplicateSource === 'existing'
            ? 'Matches Saved Entry in Initial Study'
            : 'Duplicate Entry in Same Uploaded File',
        duplicateType: r.duplicateType === 'exact' ? 'exact' : 'diff',
        diffs: r.duplicateDiffs || [],
        recommendedAction: r.duplicateType === 'exact' ? 'remove' : 'merge',
        initialAction:
          r.action === 'remove'
            ? 'remove'
            : r.action === 'merge'
            ? 'merge'
            : r.action === 'keep_separate'
            ? 'keep_separate'
            : r.duplicateType === 'exact'
            ? 'remove'
            : 'merge',
        allowKeepSeparate: true,
      }));
  }, [deskImportPreview]);

  const handleApplyImportDuplicateChoices = (choices: Record<string, DuplicateResolutionAction>) => {
    if (!deskImportPreview) return;
    setDeskImportPreview((prev) => {
      if (!prev) return null;
      const toRemove = new Set<string>();
      const batchMergeMap = new Map<string, DeskPreviewRow[]>();

      for (const r of prev.rows) {
        const act = choices[r.rowKey];
        if (!act) continue;
        if (act === 'remove') {
          toRemove.add(r.rowKey);
        } else if (act === 'merge' && r.duplicateSource === 'batch' && r.duplicateTargetKey) {
          const arr = batchMergeMap.get(r.duplicateTargetKey) || [];
          arr.push(r);
          batchMergeMap.set(r.duplicateTargetKey, arr);
          toRemove.add(r.rowKey);
        }
      }

      const nextRows = prev.rows
        .filter((r) => !toRemove.has(r.rowKey))
        .map((r) => {
          const act = choices[r.rowKey];
          let next = { ...r };
          const sources = batchMergeMap.get(r.rowKey);
          if (sources && sources.length > 0) {
            for (const src of sources) {
              next = {
                ...next,
                division: next.division || src.division,
                district: next.district || src.district,
                roof_area_sqft: next.roof_area_sqft > 0 ? next.roof_area_sqft : src.roof_area_sqft,
                avg_monthly_bill_bdt: next.avg_monthly_bill_bdt || src.avg_monthly_bill_bdt,
                remarks: [next.remarks, src.remarks].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' | '),
              };
            }
          }
          if (act === 'keep_separate') {
            next.action = 'keep_separate';
            next.include = true;
            next.duplicateType = 'none';
          } else if (act === 'merge') {
            next.action = r.duplicateSource === 'existing' ? 'merge' : 'insert';
            next.include = true;
          }
          return next;
        });

      return { ...prev, rows: nextRows };
    });
    setShowImportDupModal(false);
    setImportDupDismissed(true);
  };

  // Detect duplicate entries ONLY when Division + District + Site Name + Building Name all match
  const liveDuplicateGroups = useMemo(() => {
    const groups = new Map<string, DeskFeasibilityRowRaw[]>();
    for (const r of trackRows) {
      const k = `${normSiteKey(r.division || '')}::${normSiteKey(r.district || '')}::${normSiteKey(r.site_name)}::${normSiteKey(r.building_name || '')}`;
      const list = groups.get(k);
      if (list) list.push(r);
      else groups.set(k, [r]);
    }
    const items: DuplicateCandidateItem[] = [];
    const groupByDupId = new Map<string, { primary: DeskFeasibilityRowRaw; dup: DeskFeasibilityRowRaw }>();

    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const primary = list[0];
      for (let i = 1; i < list.length; i++) {
        const dup = list[i];
        const diffs: DuplicateDiffItem[] = [];
        if (Math.round(Number(primary.roof_area_sqft || 0) * 100) !== Math.round(Number(dup.roof_area_sqft || 0) * 100)) {
          diffs.push({
            field: 'roof_area_sqft',
            label: 'Roof Area (sq ft)',
            existingVal: fmtNum(primary.roof_area_sqft),
            incomingVal: fmtNum(dup.roof_area_sqft),
          });
        }
        if (normSiteKey(primary.existing_solar) !== normSiteKey(dup.existing_solar)) {
          diffs.push({ field: 'existing_solar', label: 'Existing Solar', existingVal: primary.existing_solar, incomingVal: dup.existing_solar });
        }
        if (normSiteKey(primary.existing_solar_condition || '') !== normSiteKey(dup.existing_solar_condition || '')) {
          diffs.push({
            field: 'existing_solar_condition',
            label: 'Solar Condition',
            existingVal: primary.existing_solar_condition || '—',
            incomingVal: dup.existing_solar_condition || '—',
          });
        }
        if (Number(primary.avg_monthly_bill_bdt || 0) !== Number(dup.avg_monthly_bill_bdt || 0)) {
          diffs.push({
            field: 'avg_monthly_bill_bdt',
            label: 'Avg Monthly Bill',
            existingVal: primary.avg_monthly_bill_bdt ? fmtNum(primary.avg_monthly_bill_bdt) : '—',
            incomingVal: dup.avg_monthly_bill_bdt ? fmtNum(dup.avg_monthly_bill_bdt) : '—',
          });
        }
        const pDc = primary.baseline_dc_kw != null ? Number(primary.baseline_dc_kw) : 0;
        const dDc = dup.baseline_dc_kw != null ? Number(dup.baseline_dc_kw) : 0;
        if (Math.round(pDc * 100) !== Math.round(dDc * 100)) {
          diffs.push({
            field: 'baseline_dc_kw',
            label: 'Baseline DC (kW)',
            existingVal: pDc > 0 ? fmtNum(pDc, 2) : 'Auto',
            incomingVal: dDc > 0 ? fmtNum(dDc, 2) : 'Auto',
          });
        }
        const pUsable = primary.baseline_usable_pct != null ? Number(primary.baseline_usable_pct) : 0;
        const dUsable = dup.baseline_usable_pct != null ? Number(dup.baseline_usable_pct) : 0;
        if (Math.round(pUsable * 10) !== Math.round(dUsable * 10)) {
          diffs.push({
            field: 'baseline_usable_pct',
            label: 'Usable Roof %',
            existingVal: pUsable > 0 ? `${pUsable}%` : 'Default',
            incomingVal: dUsable > 0 ? `${dUsable}%` : 'Default',
          });
        }
        const pVisit = Number(primary.physical_visit_done) === 1 || primary.visit_mode === 'physical' ? 'Physical Visit' : 'Desktop';
        const dVisit = Number(dup.physical_visit_done) === 1 || dup.visit_mode === 'physical' ? 'Physical Visit' : 'Desktop';
        if (pVisit !== dVisit) {
          diffs.push({ field: 'visit_mode', label: 'Visit Mode', existingVal: pVisit, incomingVal: dVisit });
        }
        if (normSiteKey(primary.remarks) !== normSiteKey(dup.remarks)) {
          diffs.push({ field: 'remarks', label: 'Remarks', existingVal: primary.remarks || '—', incomingVal: dup.remarks || '—' });
        }
        const id = `live_dup_${primary.id}_${dup.id}`;
        const dupType = diffs.length === 0 ? 'exact' : 'diff';
        groupByDupId.set(id, { primary, dup });
        items.push({
          id,
          title: dup.building_name ? `${dup.site_name} — ${dup.building_name}` : dup.site_name,
          subtitle: `${dup.division || '—'} / ${dup.district || '—'} · Site: ${dup.site_name} · #${primary.id} vs #${dup.id}`,
          sourceLabel: 'Same Division, District, Site & Building Name',
          duplicateType: dupType,
          diffs,
          recommendedAction: dupType === 'exact' ? 'remove' : 'merge',
          allowKeepSeparate: true,
        });
      }
    }
    return { items, groupByDupId };
  }, [trackRows]);

  const handleApplyLiveDuplicateChoices = async (choices: Record<string, DuplicateResolutionAction>) => {
    setResolvingLiveDups(true);
    setNotice(null);
    let totalRemoved = 0;
    try {
      for (const [id, action] of Object.entries(choices)) {
        if (action === 'keep_separate') continue;
        const pair = liveDuplicateGroups.groupByDupId.get(id);
        if (!pair) continue;
        const { primary, dup } = pair;
        const mergeFields =
          action === 'merge'
            ? {
                division: primary.division || dup.division,
                district: primary.district || dup.district,
                roof_area_sqft: Number(dup.roof_area_sqft) > 0 ? dup.roof_area_sqft : primary.roof_area_sqft,
                existing_solar: dup.existing_solar === 'Yes' || primary.existing_solar === 'Yes' ? 'Yes' : 'No',
                existing_solar_condition: dup.existing_solar_condition || primary.existing_solar_condition,
                avg_monthly_bill_bdt: dup.avg_monthly_bill_bdt || primary.avg_monthly_bill_bdt,
                remarks: [primary.remarks, dup.remarks].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' | '),
              }
            : null;
        await apiRequest(`/api/projects/${project.id}/desk/rows/resolve-duplicate`, {
          method: 'POST',
          body: { keepId: primary.id, removeIds: [dup.id], mergeFields },
        });
        totalRemoved++;
      }
      setShowLiveDupModal(false);
      await loadData();
      setNotice({
        ok: true,
        text:
          totalRemoved > 0
            ? `Resolved & removed ${totalRemoved} duplicate entry(ies) from Initial Study.`
            : 'Kept all duplicate entries as separate items.',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to resolve duplicates.' });
    } finally {
      setResolvingLiveDups(false);
    }
  };

  const handleBulkDeleteConfirmed = async () => {
    if (!confirmDeleteSites || confirmDeleteSites.rowIds.length === 0) return;
    setDeletingBulk(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; deleted: number }>(
        `/api/projects/${project.id}/desk/rows/bulk-delete`,
        {
          method: 'POST',
          body: { rowIds: confirmDeleteSites.rowIds, track: effectiveTrack },
        }
      );
      setConfirmDeleteSites(null);
      setSelectedSiteKeys([]);
      await loadData();
      setNotice({ ok: true, text: `Deleted ${res.deleted} row(s) across selected sites.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not delete selected sites.' });
    } finally {
      setDeletingBulk(false);
    }
  };

  const handleSaveAssumptions = async () => {
    setSavingAssump(true);
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${project.id}/desk/assumptions`, {
        method: 'PUT',
        body: { assumptions },
      });
      setNotice({ ok: true, text: 'Assumptions saved. Site summaries & Excel exports use these values.' });
      setShowAssumpEditor(false);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to save assumptions.' });
    } finally {
      setSavingAssump(false);
    }
  };

  const handleCloseInitialStudy = async () => {
    setClosingStudy(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        baselinesSnapshotted: number;
        sitesCreated: number;
        buildingsCreated: number;
      }>(`/api/projects/${project.id}/desk/close-initial-study`, {
        method: 'POST',
      });
      await loadData();
      await onRefreshParent();
      onPipelineChanged?.();
      setNotice({
        ok: true,
        text: `Baseline saved (${res.baselinesSnapshotted} snapshots, ${res.buildingsCreated} item(s) across ${res.sitesCreated} site(s) synced).`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not sync Initial Site Study.' });
    } finally {
      setClosingStudy(false);
    }
  };

  const siteFormStatusMap = useMemo(() => {
    const siteIdToName = new Map<number, string>();
    for (const s of projectSites) {
      siteIdToName.set(s.id, normSiteKey(s.site_name));
    }
    const map = new Map<string, 'complete' | 'draft'>();
    for (const vf of visitForms) {
      if (vf.form_type !== 'solar_site_visit') continue;
      const key =
        (vf.site_id ? siteIdToName.get(vf.site_id) : '') ||
        normSiteKey(String(vf.title || '').replace(/^site\s*visit\s*[-–:]\s*/i, ''));
      if (!key) continue;
      if (vf.status === 'completed' || vf.status === 'approved') {
        map.set(key, 'complete');
      } else if (!map.has(key)) {
        map.set(key, 'draft');
      }
    }
    return map;
  }, [visitForms, projectSites]);

  const getSiteSurveyFormStatus = useCallback(
    (siteName: string): 'complete' | 'draft' | 'missing' => {
      const st = siteFormStatusMap.get(normSiteKey(siteName));
      return st || 'missing';
    },
    [siteFormStatusMap]
  );

  const visitedMissingFormSites = useMemo(
    () => siteGroups.filter((g) => g.visitedCount > 0 && getSiteSurveyFormStatus(g.site_name) !== 'complete'),
    [siteGroups, getSiteSurveyFormStatus]
  );

  const handleToggleRowPhysicalVisit = async (row: DeskFeasibilityRowRaw) => {
    const nextDone = Number(row.physical_visit_done) === 1 ? 0 : 1;
    setUpdatingRowId(row.id);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; autoSynced?: boolean }>(`/api/projects/${project.id}/desk/rows/${row.id}`, {
        method: 'PUT',
        body: {
          visit_mode: nextDone === 1 ? 'physical' : 'desk',
          physical_visit_done: nextDone,
        },
      });
      await loadData();
      if (nextDone === 1) {
        await onRefreshParent();
        const fStatus = getSiteSurveyFormStatus(row.site_name);
        setNotice({
          ok: true,
          text:
            fStatus === 'complete'
              ? `"${row.site_name}${row.building_name ? ` — ${row.building_name}` : ''}" marked Physically Visited & synced (Survey Form complete).`
              : `"${row.site_name}${row.building_name ? ` — ${row.building_name}` : ''}" marked Physically Visited${res.autoSynced ? ' & synced to Survey' : ''}. Please complete the full mandatory Survey Form so all buildings & electrical data are recorded.`,
        });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not update visit status.' });
    } finally {
      setUpdatingRowId(null);
    }
  };

  const handleToggleSitePhysicalVisit = async (g: SiteGroupItem) => {
    const nextDone = g.visitedCount === g.rows.length ? 0 : 1;
    setUpdatingRowId(g.rows[0]?.id ?? null);
    setNotice(null);
    try {
      let anySynced = false;
      for (const r of g.rows) {
        const res = await apiRequest<{ ok: boolean; autoSynced?: boolean }>(`/api/projects/${project.id}/desk/rows/${r.id}`, {
          method: 'PUT',
          body: {
            visit_mode: nextDone === 1 ? 'physical' : 'desk',
            physical_visit_done: nextDone,
          },
        });
        if (res.autoSynced) anySynced = true;
      }
      await loadData();
      if (nextDone === 1) {
        await onRefreshParent();
        const fStatus = getSiteSurveyFormStatus(g.site_name);
        setNotice({
          ok: true,
          text:
            fStatus === 'complete'
              ? `"${g.site_name}" marked Physically Visited${anySynced ? ' & auto-synced to Survey' : ''} (Survey Form complete).`
              : `"${g.site_name}" marked Physically Visited${anySynced ? ' & auto-synced to Survey' : ''}. Next: fill out the full mandatory Survey Form for this site.`,
        });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not update site visit status.' });
    } finally {
      setUpdatingRowId(null);
    }
  };

  const handleToggleSitePpaSelected = async (g: SiteGroupItem) => {
    const nextVal = g.ppaSelectedCount === g.rows.length ? 0 : 1;
    setUpdatingRowId(g.rows[0]?.id ?? null);
    try {
      for (const r of g.rows) {
        await apiRequest(`/api/projects/${project.id}/desk/rows/${r.id}`, {
          method: 'PUT',
          body: { ppa_selected: nextVal },
        });
      }
      await loadData();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not update PPA selection.' });
    } finally {
      setUpdatingRowId(null);
    }
  };

  const handleMoveSiteTrack = async (siteName: string, targetTrack: SolarTrackKey) => {
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; moved: number }>(
        `/api/projects/${project.id}/desk/rows/move-track`,
        {
          method: 'POST',
          body: { track: targetTrack, site_name: siteName },
        }
      );
      await loadData();
      setNotice({
        ok: true,
        text: `Moved "${siteName}" (${res.moved} row(s)) to ${targetTrack} Track.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not move site track.' });
    }
  };

  const submitSiteExclusion = async (siteNames: string[], excluded: boolean, reason: string) => {
    if (siteNames.length === 0) return;
    if (excluded && !reason.trim()) {
      setNotice({ ok: false, text: 'Add a brief technical note explaining why these site(s) are routed to CAPEX Suggested.' });
      return;
    }
    setSavingExclusion(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; updatedSites: number; updatedRows: number }>(
        `/api/projects/${project.id}/desk/sites/exclude`,
        {
          method: 'POST',
          body: { siteNames, excluded, reason: reason.trim() },
        }
      );
      setExcludePrompt(null);
      setSelectedSiteKeys([]);
      await loadData();
      setNotice({
        ok: true,
        text: excluded
          ? `Marked ${res.updatedSites} site(s) as CAPEX Suggested (held cleanly from OPEX PPA queue).`
          : `Restored ${res.updatedSites} site(s) back to OPEX Rollout.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to update site scope.' });
    } finally {
      setSavingExclusion(false);
    }
  };

  const handlePromoteSelectedSites = async () => {
    const chosen = siteGroups.filter((g) => selectedSiteKeys.includes(g.key) && !g.isExcluded && g.feasibleCount > 0);
    if (chosen.length === 0) {
      setNotice({ ok: false, text: 'Select at least 1 feasible site to send to Survey.' });
      return;
    }
    setPromoting(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; sitesCreated: number; buildingsCreated: number; message?: string }>(
        `/api/projects/${project.id}/desk/promote-to-physical`,
        {
          method: 'POST',
          body: { scope: 'sites', siteNames: chosen.map((c) => c.site_name), includeCapex: effectiveTrack === 'CAPEX' },
        }
      );
      setSelectedSiteKeys([]);
      await loadData();
      await onRefreshParent();
      setNotice({
        ok: true,
        text:
          res.buildingsCreated > 0
            ? `Synced ${res.buildingsCreated} item(s) across ${res.sitesCreated} new site(s) to Survey.`
            : res.message || 'Selected sites are already synced to Survey.',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not sync selected sites.' });
    } finally {
      setPromoting(false);
    }
  };

  const handleAddRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRow.site_name.trim() || Number(newRow.roof_area_sqft) <= 0) {
      setNotice({ ok: false, text: 'Enter Site Name and a valid Total Area (sq ft).' });
      return;
    }
    try {
      const res = await apiRequest<{ ok: boolean; autoSynced?: boolean }>(`/api/projects/${project.id}/desk/rows`, {
        method: 'POST',
        body: {
          ...newRow,
          roof_area_sqft: Number(newRow.roof_area_sqft) || 0,
          visit_mode: newRow.physical_visit_done ? 'physical' : 'desk',
          physical_visit_done: newRow.physical_visit_done ? 1 : 0,
          track: effectiveTrack,
          ppa_selected: effectiveTrack === 'OPEX' ? 1 : 0,
        },
      });
      setNewRow({
        division: newRow.division,
        district: newRow.district,
        site_name: '',
        building_name: '',
        roof_area_sqft: '',
        existing_solar: 'No',
        existing_solar_condition: '',
        remarks: '',
        physical_visit_done: false,
      });
      setShowAddRow(false);
      await loadData();
      if (res.autoSynced) await onRefreshParent();
      setNotice({
        ok: true,
        text: res.autoSynced ? 'Site added, calculated & auto-synced to Survey.' : 'Site added & calculated.',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not add site.' });
    }
  };

  const handleAddNestedBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addBuildingForSite) return;
    const nsNum = Number(addBuildingForSite.ns_ft) || 0;
    const ewNum = Number(addBuildingForSite.ew_ft) || 0;
    const areaVal =
      addBuildingForSite.area_mode === 'measured' && nsNum > 0 && ewNum > 0
        ? Math.round(nsNum * ewNum * 100) / 100
        : Number(addBuildingForSite.roof_area_sqft) || 0;
    if (!addBuildingForSite.building_name.trim() || areaVal <= 0) {
      setNotice({
        ok: false,
        text: 'Enter Building Name and a valid Area (sq ft) or N-S × E-W dimensions (or choose a Common preset).',
      });
      return;
    }
    setSavingDirectSurveyBldg(true);
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${project.id}/desk/add-survey-building`, {
        method: 'POST',
        body: {
          division: addBuildingForSite.division,
          district: addBuildingForSite.district,
          site_name: addBuildingForSite.site_name,
          building_name: addBuildingForSite.building_name.trim(),
          area_mode: addBuildingForSite.area_mode,
          ns_ft: nsNum > 0 ? nsNum : null,
          ew_ft: ewNum > 0 ? ewNum : null,
          roof_area_sqft: areaVal,
          common_preset_label: addBuildingForSite.common_preset_label.trim(),
          roof_type: addBuildingForSite.roof_type,
          remarks: addBuildingForSite.remarks.trim(),
        },
      });
      const sk = normSiteKey(addBuildingForSite.site_name);
      const bName = addBuildingForSite.building_name.trim();
      const modeLabel =
        addBuildingForSite.area_mode === 'other_common'
          ? 'Other — Common Estimate (Approx)'
          : 'Measured';
      setExpandedSiteKeys((prev) => ({ ...prev, [sk]: true }));
      setAddBuildingForSite(null);
      await loadData();
      await onRefreshParent();
      setNotice({
        ok: true,
        text: `Building "${bName}" saved directly into Physical Survey (${modeLabel}) — Initial Study site list unchanged.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not save building to Survey.' });
    } finally {
      setSavingDirectSurveyBldg(false);
    }
  };

  const handleDeleteRow = async (id: number) => {
    try {
      await apiRequest(`/api/projects/${project.id}/desk/rows/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not remove row.' });
    }
  };

  const handleRequestDeskReport = (format: 'pdf' | 'xlsx') => {
    setPendingReportExport({
      format,
      hqKwInput:
        assumptions.hq_combined_billing_below_kw && assumptions.hq_combined_billing_below_kw > 0
          ? String(assumptions.hq_combined_billing_below_kw)
          : '',
    });
  };

  const handleDownloadDeskReport = async (format: 'pdf' | 'xlsx', explicitHqInput?: string) => {
    setDownloadingReport(format);
    setNotice(null);
    try {
      let hqVal: number | null = assumptions.hq_combined_billing_below_kw ?? null;
      if (explicitHqInput !== undefined) {
        const trimmed = explicitHqInput.trim();
        hqVal = trimmed !== '' && Number(trimmed) > 0 ? Math.round(Number(trimmed) * 100) / 100 : null;
        const nextAssumptions: DeskAssumptions = { ...assumptions, hq_combined_billing_below_kw: hqVal };
        setAssumptions(nextAssumptions);
        await apiRequest(`/api/projects/${project.id}/desk/assumptions`, {
          method: 'PUT',
          body: { assumptions: nextAssumptions },
        });
      }
      const endpoint = format === 'pdf' ? 'export-pdf' : 'export-xlsx';
      const params = new URLSearchParams();
      if (isBothProject) params.set('track', effectiveTrack);
      params.set('hqCombinedBelowKw', hqVal && hqVal > 0 ? String(hqVal) : 'none');
      const qs = `?${params.toString()}`;
      const res = await fetch(`/api/projects/${project.id}/desk/${endpoint}${qs}`);
      if (!res.ok) {
        let errMsg = `Could not generate Feasibility Study ${format.toUpperCase()} Report.`;
        try {
          const j = await res.json();
          if (j?.error) errMsg = j.error;
        } catch {
          // ignore non-json body
        }
        throw new Error(errMsg);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const match = cd.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
      const fallbackName = `${project.short_code || 'Project'}_Feasibility_Study_Report.${format}`;
      const filename = match?.[1]?.trim() || fallbackName;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setPendingReportExport(null);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : `Failed to download ${format.toUpperCase()} report.`,
      });
    } finally {
      setDownloadingReport(null);
    }
  };

  const handleClearAll = () => {
    onRequirePassword(
      'delete',
      `Clear all ${rows.length} Initial Site Study rows for "${project.title}"`,
      async (password) => {
        await apiRequest(`/api/projects/${project.id}/desk/clear`, {
          method: 'POST',
          body: { password },
        });
        await loadData();
        setNotice({ ok: true, text: 'Cleared Initial Site Study dataset.' });
      }
    );
  };

  // Donut SVG chart geometry
  const donutSegments = useMemo(() => {
    const total = Math.max(1, summary.totalBuildings);
    const items = [
      { label: 'CAPEX Suggested', count: summary.capexCount, color: '#d97706' },
      { label: 'OPEX (incl. special)', count: summary.opexStandardCount, color: '#64748b' },
      { label: 'OPEX (Priority)', count: summary.priorityCount, color: '#0f766e' },
    ];
    let offset = 0;
    const radius = 38;
    const circ = 2 * Math.PI * radius;
    return items.map((it) => {
      const pct = it.count / total;
      const len = pct * circ;
      const seg = { ...it, pct: pct * 100, dasharray: `${len} ${circ - len}`, dashoffset: -offset };
      offset += len;
      return seg;
    });
  }, [summary.totalBuildings, summary.capexCount, summary.opexStandardCount, summary.priorityCount]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white p-10 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading Initial Site Study...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Unified Site-First Toolbar: Bulk Upload Site List + Single + Add Site side-by-side */}
      <div className="space-y-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Globe className="h-4 w-4 text-teal-700 shrink-0" />
            <span className="font-semibold text-slate-900">
              Initial Site Study &amp; Feasibility{isBothProject ? ` (${effectiveTrack} Track)` : ''}
            </span>
            {initialStudyClosed && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Baseline Synced{initialClosedAt ? ` · ${initialClosedAt.slice(0, 10)}` : ''}
              </span>
            )}
          </div>
          <span className="text-[11px] text-slate-500">
            Site-first list (<strong>Division · District · Site Name</strong> · optional Building) — checking{' '}
            <strong>Physically Visited</strong> requires completing the full Survey Form to push all buildings &amp; load data to Survey.
          </span>
        </div>
        {visitedMissingFormSites.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-[11.5px] text-amber-950">
            <span>
              <strong>{visitedMissingFormSites.length} visited site(s)</strong> need a completed Survey Form:{' '}
              {visitedMissingFormSites
                .slice(0, 5)
                .map((s) => `${s.site_name}${getSiteSurveyFormStatus(s.site_name) === 'draft' ? ' (Draft)' : ''}`)
                .join(', ')}
              {visitedMissingFormSites.length > 5 ? ` +${visitedMissingFormSites.length - 5} more` : ''}
            </span>
            {onJumpToVisitForm && (
              <button
                type="button"
                onClick={() => onJumpToVisitForm(visitedMissingFormSites[0].site_name)}
                className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
              >
                Fill Full Survey Form ({visitedMissingFormSites[0].site_name})
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv,.pdf,image/*"
              className="hidden"
              onChange={handleUploadExcel}
            />
            <select
              value={uploadMode}
              onChange={(e) => setUploadMode(e.target.value as 'replace' | 'append')}
              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700"
              title="Append new sites or replace existing list"
            >
              <option value="append">Upload: Append</option>
              <option value="replace">Upload: Replace</option>
            </select>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {uploading ? 'AI Verifying Upload...' : 'Upload Site List (AI)'}
            </button>
            <button
              type="button"
              onClick={() => setShowAddRow((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" /> Add Site
            </button>
            <a
              href={`/api/projects/${project.id}/desk/template-xlsx`}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" /> Template
            </a>
            <button
              type="button"
              onClick={() => setShowAssumpEditor((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              Assumptions
            </button>
          </div>

          {effectiveReportRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {liveDuplicateGroups.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowLiveDupModal(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                >
                  <GitMerge className="h-3.5 w-3.5" /> Duplicates ({liveDuplicateGroups.items.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setDeskTab('dashboard')}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  deskTab === 'dashboard'
                    ? 'border-[#0f2942] bg-[#0f2942] text-white'
                    : 'border-teal-600 bg-teal-50 text-teal-900 hover:bg-teal-100'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" /> Initial Study Report
              </button>
              {trackRows.length > 0 && (
                <button
                  type="button"
                  disabled={closingStudy}
                  onClick={() => void handleCloseInitialStudy()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap"
                >
                  {closingStudy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {initialStudyClosed ? 'Re-Sync Baseline' : 'Save Baseline & Sync'}
                </button>
              )}
              <button
                type="button"
                disabled={downloadingReport !== null}
                onClick={() => handleRequestDeskReport('xlsx')}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                {downloadingReport === 'xlsx' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                )}
                Excel Report
              </button>
              <button
                type="button"
                disabled={downloadingReport !== null}
                onClick={() => handleRequestDeskReport('pdf')}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                {downloadingReport === 'pdf' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-blue-700" />
                )}
                PDF Report
              </button>
              {rows.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 whitespace-nowrap"
                >
                  <Trash2 className="h-3 w-3" /> Clear
                </button>
              )}
            </div>
          )}
        </div>

        {notice && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs font-medium ${
              notice.ok
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-rose-300 bg-rose-50 text-rose-900'
            }`}
          >
            <span>{notice.text}</span>
            {notice.ok && effectiveReportRows.length > 0 && deskTab !== 'dashboard' && (
              <button
                type="button"
                onClick={() => setDeskTab('dashboard')}
                className="inline-flex items-center gap-1 rounded border border-emerald-600 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
              >
                Open Initial Study Report <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        {/* Sizing Assumptions POPUP MODAL */}
        {showAssumpEditor && (
          <SafeModalBackdrop
            open
            onClose={() => setShowAssumpEditor(false)}
            disabled={savingAssump}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          >
            <div className="w-full max-w-2xl rounded-xl border border-slate-300 bg-white shadow-2xl overflow-hidden text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-amber-50/70 px-5 py-3.5">
                <div>
                  <div className="text-sm font-semibold text-amber-950">Initial Study Sizing Assumptions</div>
                  <div className="text-[11px] text-amber-900 font-mono-tabular">
                    Usable = Total × {assumptions.usable_pct}% · DC = Usable ÷ {assumptions.sqft_per_kw_dc} · AC = DC ÷ {assumptions.dc_ac_ratio}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAssumpEditor(false)}
                  className="rounded-md p-1 text-slate-500 hover:bg-amber-100 hover:text-slate-900"
                  aria-label="Close"
                  title="Close (Esc)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-3 md:grid-cols-5">
                {[
                  ['Usable Area %', 'usable_pct', '1'],
                  ['Sqft per 1 kW DC', 'sqft_per_kw_dc', '1'],
                  ['DC : AC Ratio', 'dc_ac_ratio', '0.05'],
                  ['Gen (kWh/kW/yr)', 'gen_kwh_per_kw_yr', '10'],
                  ['Panel Watt (W)', 'panel_watt', '10'],
                  ['OPEX Min (kW)', 'opex_min_kw', '0.5'],
                  ['Special Upper (kW)', 'special_upper_kw', '0.5'],
                  ['Priority Above (kW)', 'opex_priority_kw', '1'],
                  ['Tariff (BDT/kWh)', 'tariff_bdt_per_kwh', '0.1'],
                  ['Default Mo. Bill (BDT)', 'default_monthly_bill_bdt', '100'],
                  ['HQ Combined <= (kW) (Opt)', 'hq_combined_billing_below_kw', '1'],
                ].map(([lbl, key, step]) => (
                  <label key={key} className="space-y-1">
                    <span className="block text-[10.5px] font-medium text-slate-700">{lbl}</span>
                    <input
                      type="number"
                      step={step}
                      placeholder={key === 'hq_combined_billing_below_kw' || key === 'default_monthly_bill_bdt' ? 'Optional' : undefined}
                      value={(assumptions as Record<string, any>)[key] ?? ''}
                      onChange={(e) => {
                        const v = e.target.value;
                        setAssumptions((prev) => ({
                          ...prev,
                          [key]:
                            key === 'default_monthly_bill_bdt' || key === 'hq_combined_billing_below_kw'
                              ? v === '' ? null : Number(v)
                              : Number(v) || 0,
                        }));
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setShowAssumpEditor(false)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveAssumptions}
                  disabled={savingAssump}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {savingAssump && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Assumptions
                </button>
              </div>
            </div>
          </SafeModalBackdrop>
        )}

        {/* Single Site Entry POPUP MODAL (Building Name explicitly OPTIONAL) */}
        {showAddRow && (
          <SafeModalBackdrop
            open
            onClose={() => setShowAddRow(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          >
            <form
              onSubmit={handleAddRow}
              className="w-full max-w-xl rounded-xl border border-slate-300 bg-white shadow-2xl overflow-hidden text-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Add Site to Initial Study</h4>
                  <p className="text-[11px] text-slate-500">Building name is optional — multiple rows with the same Site Name auto-group together.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddRow(false)}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Close"
                  title="Close (Esc)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Division</span>
                  <input
                    type="text"
                    placeholder="e.g., Dhaka"
                    value={newRow.division}
                    onChange={(e) => setNewRow({ ...newRow, division: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">District</span>
                  <input
                    type="text"
                    placeholder="e.g., Gazipur"
                    value={newRow.district}
                    onChange={(e) => setNewRow({ ...newRow, district: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Site Name / Station / Office *</span>
                  <input
                    type="text"
                    required
                    placeholder="Site Name *"
                    value={newRow.site_name}
                    onChange={(e) => setNewRow({ ...newRow, site_name: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Building Name (Optional)</span>
                  <input
                    type="text"
                    placeholder="Leave blank if site total"
                    value={newRow.building_name}
                    onChange={(e) => setNewRow({ ...newRow, building_name: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Total Area (sq ft) *</span>
                  <input
                    type="number"
                    required
                    step="any"
                    placeholder="e.g., 12000"
                    value={newRow.roof_area_sqft}
                    onChange={(e) => setNewRow({ ...newRow, roof_area_sqft: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Existing Solar</span>
                  <select
                    value={newRow.existing_solar}
                    onChange={(e) => setNewRow({ ...newRow, existing_solar: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="block font-medium text-slate-700">Remarks</span>
                  <input
                    type="text"
                    placeholder="Optional notes"
                    value={newRow.remarks}
                    onChange={(e) => setNewRow({ ...newRow, remarks: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-700 cursor-pointer sm:col-span-2 pt-1">
                  <input
                    type="checkbox"
                    checked={newRow.physical_visit_done}
                    onChange={(e) => setNewRow({ ...newRow, physical_visit_done: e.target.checked })}
                  />
                  Already Physically Visited (auto-sync immediately to Survey)
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setShowAddRow(false)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-slate-900 px-4 py-1.5 font-semibold text-white hover:bg-slate-800"
                >
                  Save Site
                </button>
              </div>
            </form>
          </SafeModalBackdrop>
        )}
      </div>

      {/* Empty State */}
      {effectiveReportRows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 p-10 text-center space-y-3">
          <Globe className="mx-auto h-7 w-7 text-teal-700" />
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-slate-900">
              {isBothProject && effectiveTrack === 'CAPEX'
                ? 'No sites assigned to CAPEX Track yet'
                : 'Upload Site List Excel or Add a Single Site'}
            </h4>
            <p className="mx-auto max-w-lg text-xs text-slate-600">
              {isBothProject && effectiveTrack === 'CAPEX'
                ? 'Switch to the OPEX Track to move CAPEX Suggested sites here, or add/upload CAPEX sites directly.'
                : 'Use columns Division, District, Site Name / Fire Station / Office, optional Building, and Total Area (sq ft). Multiple rows sharing a Site Name automatically group under that Site.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" /> Upload Site List
            </button>
            <button
              type="button"
              onClick={() => setShowAddRow(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" /> Add Site
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Compact Underline Tabs — Site-First & Full Feasibility Study Report */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 text-xs">
            <div className="flex flex-wrap items-center gap-5">
              {([
                ['sites', `Sites (${siteGroups.length})`],
                ['dashboard', 'Initial Study Report'],
                ['feasible', `Feasible (${summary.opexFeasibleCount})`],
                ['division', `Division (${summary.divisionSummary.length})`],
                ['district', `District (${summary.districtSummary.length})`],
              ] as const).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDeskTab(id)}
                  className={`pb-2 font-semibold border-b-2 -mb-px whitespace-nowrap transition-colors ${
                    deskTab === id
                      ? 'border-slate-900 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="pb-1.5 text-[11px] font-mono-tabular text-slate-500">
              {siteGroups.length} sites · {summary.totalBuildings} entries · {fmtNum(summary.totalDcKw, 1)} kW DC · {visitedSitesCount} visited
            </div>
          </div>

          {/* PRIMARY VIEW: SITE-FIRST EXPANDABLE TABLE */}
          {deskTab === 'sites' && (
            <div className="space-y-3">
              {/* Smart Readiness Bar */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                <div className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <div className="text-[10.5px] font-medium text-slate-500">Feasible Sites</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold text-slate-900">
                    {siteGroups.length - excludedSitesCount} / {siteGroups.length}
                  </div>
                </div>
                <div className="rounded-md border border-teal-200 bg-teal-50/50 px-3 py-2">
                  <div className="text-[10.5px] font-medium text-teal-800">Survey Buildings Linked</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold text-teal-950">
                    {totalLinkedSurveyBuildingsCount} bldgs ({surveyLinkedSitesCount} sites)
                  </div>
                </div>
                <div className="rounded-md border border-emerald-200 bg-emerald-50/50 px-3 py-2">
                  <div className="text-[10.5px] font-medium text-emerald-800">Survey Roof Area</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold text-emerald-950">
                    {fmtNum(totalLinkedSurveyAreaSqft)} sq ft
                  </div>
                </div>
                <div className="rounded-md border border-amber-200 bg-amber-50/50 px-3 py-2">
                  <div className="text-[10.5px] font-medium text-amber-800">CAPEX Suggested</div>
                  <div className="mt-0.5 font-mono-tabular text-sm font-bold text-amber-950">
                    {excludedSitesCount} sites
                  </div>
                </div>
              </div>

              {/* Filter strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={siteSearchQ}
                      onChange={(e) => setSiteSearchQ(e.target.value)}
                      placeholder="Search site, district, building..."
                      className="rounded-md border border-slate-300 bg-white pl-8 pr-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <select
                    value={filterDiv}
                    onChange={(e) => setFilterDiv(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">All Divisions</option>
                    {divisions.map((dv) => (
                      <option key={dv} value={dv}>{dv}</option>
                    ))}
                  </select>
                  <select
                    value={siteFilterStatus}
                    onChange={(e) => setSiteFilterStatus(e.target.value as typeof siteFilterStatus)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All Sites ({siteGroups.length})</option>
                    <option value="feasible_ready">Ready for Survey ({readyFeasibleSitesCount})</option>
                    <option value="has_survey_bldgs">Has Survey Buildings ({surveyLinkedSitesCount})</option>
                    <option value="visited">Physically Visited ({visitedSitesCount})</option>
                    <option value="capex_suggested">CAPEX Suggested ({excludedSitesCount})</option>
                    <option value="promoted">Synced to Survey</option>
                  </select>
                </div>
              </div>

              {/* Bulk selection bar */}
              {selectedSiteKeys.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs">
                  <span className="font-semibold text-slate-900">{selectedSiteKeys.length} site(s) selected</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={savingExclusion}
                      onClick={() => {
                        const names = siteGroups.filter((g) => selectedSiteKeys.includes(g.key)).map((g) => g.site_name);
                        setExcludePrompt({ mode: 'bulk', siteNames: names, reason: '' });
                      }}
                      className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Mark CAPEX Suggested
                    </button>
                    <button
                      type="button"
                      disabled={savingExclusion}
                      onClick={() => {
                        const names = siteGroups.filter((g) => selectedSiteKeys.includes(g.key)).map((g) => g.site_name);
                        void submitSiteExclusion(names, false, '');
                      }}
                      className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      Restore OPEX
                    </button>
                    <button
                      type="button"
                      disabled={promoting}
                      onClick={() => void handlePromoteSelectedSites()}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                    >
                      <ArrowRight className="h-3.5 w-3.5" /> Sync Selected → Survey
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const chosenGroups = siteGroups.filter((g) => selectedSiteKeys.includes(g.key));
                        const names = chosenGroups.map((g) =>
                          g.district ? `${g.site_name} (${g.district})` : g.site_name
                        );
                        const rowIds = chosenGroups.flatMap((g) => g.rows.map((r) => r.id).filter((id) => id > 0));
                        setConfirmDeleteSites({ names, rowIds });
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedSiteKeys.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSiteKeys([])}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-slate-600"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {/* CAPEX Suggested POPUP MODAL */}
              {excludePrompt && (
                <SafeModalBackdrop
                  open
                  onClose={() => setExcludePrompt(null)}
                  disabled={savingExclusion}
                  className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
                >
                  <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs">
                    <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-5 py-3.5">
                      <h4 className="text-sm font-semibold text-amber-950">
                        {excludePrompt.mode === 'bulk'
                          ? `Mark ${excludePrompt.siteNames.length} Sites as CAPEX Suggested`
                          : `Mark "${excludePrompt.siteNames[0]}" as CAPEX Suggested`}
                      </h4>
                      <button
                        type="button"
                        onClick={() => setExcludePrompt(null)}
                        aria-label="Close"
                        title="Close (Esc)"
                        className="rounded p-1 text-slate-500 hover:bg-amber-100"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="p-5 space-y-3">
                      <p className="text-[11.5px] text-slate-600">
                        Provide a brief technical reason for holding these site(s) from the OPEX PPA batch:
                      </p>
                      <input
                        type="text"
                        autoFocus
                        value={excludePrompt.reason}
                        onChange={(e) => setExcludePrompt({ ...excludePrompt, reason: e.target.value })}
                        placeholder="e.g., Compact roof area / customized scope suitable for CAPEX..."
                        className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                    <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                      <button
                        type="button"
                        onClick={() => setExcludePrompt(null)}
                        className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-slate-700 hover:bg-slate-100"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingExclusion}
                        onClick={() => void submitSiteExclusion(excludePrompt.siteNames, true, excludePrompt.reason)}
                        className="rounded-md bg-amber-700 px-4 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                      >
                        {savingExclusion ? 'Saving...' : 'Confirm CAPEX Suggested'}
                      </button>
                    </div>
                  </div>
                </SafeModalBackdrop>
              )}

              {/* Expandable Site-First Table */}
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="w-8 px-2 py-2 text-center">
                        <input
                          type="checkbox"
                          checked={
                            filteredSiteGroups.length > 0 &&
                            filteredSiteGroups.every((g) => selectedSiteKeys.includes(g.key))
                          }
                          onChange={toggleSelectAllFilteredSites}
                        />
                      </th>
                      <th className="w-7 px-1 py-2" />
                      <th className="px-2 py-2">Division</th>
                      <th className="px-2 py-2">District</th>
                      <th className="px-2 py-2">Site Name</th>
                      <th className="px-2 py-2">Level</th>
                      <th className="px-2 py-2 text-right">Total Area (sq ft)</th>
                      <th className="px-2 py-2 text-right">DC (kW)</th>
                      <th className="px-2 py-2 text-right">AC (kW)</th>
                      <th className="px-2 py-2">Model</th>
                      <th className="px-2 py-2 text-center">Visited</th>
                      {effectiveTrack === 'OPEX' && <th className="px-2 py-2 text-center">PPA</th>}
                      <th className="px-2 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredSiteGroups.map((g) => {
                      const isExpanded = Boolean(expandedSiteKeys[g.key]);
                      const checked = selectedSiteKeys.includes(g.key);
                      const allVisited = g.visitedCount === g.rows.length;
                      const allPpa = g.ppaSelectedCount === g.rows.length;
                      const linkedSurvey = surveyBuildingsBySite[g.siteNameKey] || [];
                      const hasCapexModel = g.feasibleCount === 0 || g.isExcluded;
                      const modelLabel = g.isExcluded
                        ? 'CAPEX Suggested'
                        : g.feasibleCount === 0
                          ? 'CAPEX Suggested'
                          : g.rows.some((r) => r.model === 'OPEX (Priority)')
                            ? 'OPEX (Priority)'
                            : 'OPEX';

                      return (
                        <React.Fragment key={g.key}>
                          <tr className={g.isExcluded ? 'bg-amber-50/40' : 'bg-white hover:bg-slate-50/60'}>
                            <td className="px-2 py-2 text-center">
                              <input type="checkbox" checked={checked} onChange={() => toggleSiteSelect(g.key)} />
                            </td>
                            <td className="px-1 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => toggleExpandSite(g.key)}
                                className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                title={isExpanded ? 'Collapse site details' : 'Expand site / linked Survey buildings'}
                              >
                                {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                              </button>
                            </td>
                            <td className="px-2 py-2 text-slate-700 whitespace-nowrap">{g.division || '—'}</td>
                            <td className="px-2 py-2 text-slate-700 whitespace-nowrap">{g.district || '—'}</td>
                            <td className="px-2 py-2">
                              <div className="font-semibold text-slate-900">{g.site_name}</div>
                              {g.excludedReason && (
                                <div className="text-[10.5px] text-amber-800">{g.excludedReason}</div>
                              )}
                            </td>
                            <td className="px-2 py-2 text-slate-600 whitespace-nowrap">
                              <div>{g.hasBuildings ? `${g.buildingCount} Entry` : 'Site-only'}</div>
                              {linkedSurvey.length > 0 && (
                                <div className="text-[10px] font-semibold text-teal-700">
                                  Survey: {linkedSurvey.length} bldg{linkedSurvey.length > 1 ? 's' : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(g.totalAreaSqft)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular font-semibold">{fmtNum(g.totalDcKw, 1)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(g.totalAcKw, 1)}</td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                  hasCapexModel
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : modelLabel === 'OPEX (Priority)'
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                      : 'border-slate-300 bg-white text-slate-700'
                                }`}
                              >
                                {modelLabel}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={allVisited}
                                disabled={updatingRowId !== null}
                                onChange={() => void handleToggleSitePhysicalVisit(g)}
                                title="Mark site Physically Visited (auto-syncs to Survey)"
                              />
                            </td>
                            {effectiveTrack === 'OPEX' && (
                              <td className="px-2 py-2 text-center whitespace-nowrap">
                                <input
                                  type="checkbox"
                                  checked={allPpa}
                                  disabled={updatingRowId !== null || hasCapexModel}
                                  onChange={() => void handleToggleSitePpaSelected(g)}
                                  title="Include this site in Post-PPA Survey auto-sync"
                                />
                              </td>
                            )}
                            <td className="px-2 py-2 text-right whitespace-nowrap space-x-1">
                              {isBothProject && effectiveTrack === 'OPEX' && hasCapexModel && (
                                <button
                                  type="button"
                                  onClick={() => void handleMoveSiteTrack(g.site_name, 'CAPEX')}
                                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-800 hover:bg-slate-50"
                                >
                                  Move to CAPEX Track
                                </button>
                              )}
                              {isBothProject && effectiveTrack === 'CAPEX' && (
                                <button
                                  type="button"
                                  onClick={() => void handleMoveSiteTrack(g.site_name, 'OPEX')}
                                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-800 hover:bg-slate-50"
                                >
                                  Move to OPEX
                                </button>
                              )}
                              {g.visitedCount > 0 && onJumpToVisitForm && (() => {
                                const fSt = getSiteSurveyFormStatus(g.site_name);
                                return (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToVisitForm(g.site_name)}
                                    className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                                      fSt === 'complete'
                                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                        : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                    }`}
                                    title={
                                      fSt === 'complete'
                                        ? 'Full Survey Form completed & synced to Survey'
                                        : fSt === 'draft'
                                          ? 'Survey Form is saved as Draft — complete all mandatory fields to finalize'
                                          : 'Physically visited — fill full mandatory Survey Form now'
                                    }
                                  >
                                    <ClipboardCheck className="h-2.5 w-2.5" />
                                    {fSt === 'complete' ? 'Form Done' : fSt === 'draft' ? 'Finish Form' : 'Fill Survey Form'}
                                  </button>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() => {
                                  setExpandedSiteKeys((prev) => ({ ...prev, [g.key]: true }));
                                  setAddBuildingForSite({
                                    site_name: g.site_name,
                                    division: g.division,
                                    district: g.district,
                                    building_name: '',
                                    area_mode: 'measured',
                                    ns_ft: '',
                                    ew_ft: '',
                                    roof_area_sqft: '',
                                    common_preset_label: '',
                                    roof_type: 'RCC',
                                    remarks: '',
                                  });
                                }}
                                className="rounded border border-teal-300 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-900 hover:bg-teal-100"
                                title="Add building under this site directly into Physical Survey"
                              >
                                + Bldg → Survey
                              </button>
                            </td>
                          </tr>

                          {/* EXPANDED BREAKDOWN + DIRECT SURVEY BUILDINGS */}
                          {isExpanded && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={effectiveTrack === 'OPEX' ? 13 : 12} className="px-6 py-2.5">
                                <div className="space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-semibold text-slate-700">
                                      {g.site_name} — Initial Study Site Entries ({g.rows.length})
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAddBuildingForSite({
                                          site_name: g.site_name,
                                          division: g.division,
                                          district: g.district,
                                          building_name: '',
                                          area_mode: 'measured',
                                          ns_ft: '',
                                          ew_ft: '',
                                          roof_area_sqft: '',
                                          common_preset_label: '',
                                          roof_type: 'RCC',
                                          remarks: '',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded border border-teal-300 bg-teal-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-teal-900 hover:bg-teal-100"
                                    >
                                      <Plus className="h-3 w-3" /> Add Building Direct → Physical Survey
                                    </button>
                                  </div>

                                  <div className="divide-y divide-slate-200 rounded border border-slate-200 bg-white">
                                    {g.rows.map((r) => {
                                      const rVisited = Number(r.physical_visit_done) === 1 || r.visit_mode === 'physical';
                                      return (
                                        <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-1.5 text-[11px]">
                                          <div className="min-w-0 flex-1">
                                            <span className="font-medium text-slate-900">
                                              {r.building_name?.trim() || 'Site Total (no separate building)'}
                                            </span>
                                            {r.remarks && <span className="ml-2 text-slate-500">· {r.remarks}</span>}
                                          </div>
                                          <div className="flex items-center gap-4 font-mono-tabular text-slate-700 whitespace-nowrap">
                                            <span>{fmtNum(r.roof_area_sqft)} sq ft</span>
                                            <span className="font-semibold">{fmtNum(r.dcKw, 2)} kW DC</span>
                                            <span>{fmtNum(r.acKw, 2)} kW AC</span>
                                            <span className={`font-sans rounded border px-1.5 py-0.5 text-[10px] font-semibold ${modelBadgeCls(r.model, r.isSpecial17to20)}`}>
                                              {r.model === 'CAPEX' ? 'CAPEX Suggested' : r.model}
                                            </span>
                                            <label className="inline-flex items-center gap-1 font-sans text-[10.5px] text-slate-600 cursor-pointer">
                                              <input
                                                type="checkbox"
                                                checked={rVisited}
                                                disabled={updatingRowId === r.id}
                                                onChange={() => void handleToggleRowPhysicalVisit(r)}
                                              />
                                              Visited
                                            </label>
                                            <button
                                              type="button"
                                              onClick={() => void handleDeleteRow(r.id)}
                                              className="p-0.5 text-slate-400 hover:text-rose-600"
                                              title="Remove entry"
                                            >
                                              <Trash2 className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>

                                  {linkedSurvey.length > 0 && (
                                    <div className="space-y-1">
                                      <div className="text-[11px] font-semibold text-teal-900">
                                        Linked Buildings in Physical Survey ({linkedSurvey.length}) — Stored directly in Survey
                                      </div>
                                      <div className="divide-y divide-teal-100 rounded border border-teal-200 bg-teal-50/35">
                                        {linkedSurvey.map((sb) => {
                                          const isCommon = sb.data_status === 'Approx';
                                          return (
                                            <div key={sb.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-1.5 text-[11px]">
                                              <div className="min-w-0 flex-1">
                                                <span className="font-mono-tabular font-semibold text-teal-900 mr-1.5">{sb.building_code}</span>
                                                <span className="font-medium text-slate-900">{sb.building_name}</span>
                                                <span className="ml-2 text-slate-500">· {sb.roof_type}</span>
                                              </div>
                                              <div className="flex items-center gap-3 font-mono-tabular text-slate-700 whitespace-nowrap">
                                                <span>{fmtNum(sb.total_usable_area_sqft)} sq ft</span>
                                                <span
                                                  className={`font-sans rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                                    isCommon
                                                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                                                      : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                                  }`}
                                                >
                                                  {isCommon ? 'Other (Common Est.)' : 'Measured (Survey)'}
                                                </span>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {filteredSiteGroups.length === 0 && (
                      <tr>
                        <td colSpan={effectiveTrack === 'OPEX' ? 13 : 12} className="px-3 py-6 text-center text-slate-500">
                          No sites match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* FULL EXECUTIVE FEASIBILITY STUDY REPORT */}
          {deskTab === 'dashboard' && (() => {
            const totalMonthlySavingsBdt = summary.rows.reduce((s, r) => s + r.monthlyBillValueBdt, 0);
            const totalAnnualSavingsBdt = totalMonthlySavingsBdt * 12;
            const total20YrSavingsBdt = totalAnnualSavingsBdt * 20;
            const annualCo2Tons = summary.totalAnnualGenMwh * 0.62;
            const feasibleRoofSqft = summary.feasibleRows.reduce((s, r) => s + r.roof_area_sqft, 0);
            const feasibleUsableSqft = summary.feasibleRows.reduce((s, r) => s + r.usableAreaSqft, 0);
            const feasiblePanels = summary.feasibleRows.reduce((s, r) => s + r.approxPanels, 0);
            return (
              <div className="space-y-4">
                {/* Report Header Banner */}
                <div className="rounded-lg border border-slate-200 bg-[#0f2942] px-4 py-3 text-white flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold tracking-tight">
                      {assumptions.title_override || `${project.title}${isBothProject ? ` (${effectiveTrack} Track)` : ''} — Initial Study Report`}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-300 font-mono-tabular">
                      Usable: {assumptions.usable_pct}% · Density: {assumptions.sqft_per_kw_dc} sq ft/kW · DC:AC 1:{assumptions.dc_ac_ratio} · Gen: {fmtNum(assumptions.gen_kwh_per_kw_yr)} kWh/kW/yr · Module: {assumptions.panel_watt}W · Tariff: BDT {fmtNum(assumptions.tariff_bdt_per_kwh, 2)}/kWh
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 print:hidden">
                    <button
                      type="button"
                      disabled={downloadingReport !== null}
                      onClick={() => handleRequestDeskReport('pdf')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60"
                    >
                      {downloadingReport === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5 text-blue-700" />}
                      Download PDF Report
                    </button>
                    <button
                      type="button"
                      disabled={downloadingReport !== null}
                      onClick={() => handleRequestDeskReport('xlsx')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-500 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
                    >
                      {downloadingReport === 'xlsx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />}
                      Download Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-500 bg-transparent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      <Printer className="h-3.5 w-3.5" /> Print
                    </button>
                  </div>
                </div>

                {usingSurveyFallback && (
                  <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-900">
                    Compiled live from <strong>{surveyFallbackRows.length}</strong> Survey-linked building(s) recorded under this project.
                  </div>
                )}

                {/* 8 Engineering & Financial KPI Cards */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    ['Sites / Entries Evaluated', `${fmtNum(siteGroups.length)} sites (${fmtNum(summary.totalBuildings)} rows)`, false],
                    ['Gross / Usable Roof Area', `${fmtNum(summary.totalRoofAreaSqft)} / ${fmtNum(summary.totalUsableAreaSqft)} sq ft`, false],
                    ['Total Capacity (DC / AC)', `${fmtNum(summary.totalDcKw, 1)} kWp / ${fmtNum(summary.totalAcKw, 1)} kW`, false],
                    ['Est. Solar Modules', `${fmtNum(summary.totalPanels)} pcs (${assumptions.panel_watt}W)`, false],
                    ['OPEX Feasible Entries', `${fmtNum(summary.opexFeasibleCount)} (${fmtNum(summary.opexFeasibleDcKw, 1)} kWp)`, true],
                    ['Annual Generation (All)', `${fmtNum(summary.totalAnnualGenMwh, 1)} MWh/yr (${fmtNum(summary.totalAnnualGenMwh / 12, 1)} /mo)`, true],
                    ['Est. Annual Tariff Savings', `BDT ${fmtNum(totalAnnualSavingsBdt)}/yr`, true],
                    ['20-Yr Gross Savings & CO2', `BDT ${fmtNum(total20YrSavingsBdt)} · ${fmtNum(annualCo2Tons, 1)} t/yr`, false],
                  ].map(([lbl, val, teal]) => (
                    <div key={lbl as string} className="overflow-hidden rounded-md border border-slate-200 bg-white">
                      <div className={`px-2.5 py-1 text-[10px] font-semibold text-white truncate ${teal ? 'bg-teal-700' : 'bg-[#0f2942]'}`}>
                        {lbl}
                      </div>
                      <div className="px-2.5 py-2 font-mono-tabular text-xs sm:text-sm font-bold text-slate-900">
                        {val}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Model Breakdown + Donut Chart */}
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                  <div className="rounded-md border border-slate-200 bg-white overflow-hidden lg:col-span-2">
                    <div className="bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 border-b border-slate-200">
                      Recommended Implementation Model by DC Capacity
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#0f2942] text-white text-left">
                            <th className="px-2.5 py-2">Model</th>
                            <th className="px-2.5 py-2">Threshold Rule</th>
                            <th className="px-2.5 py-2 text-right">Entries</th>
                            <th className="px-2.5 py-2 text-right">%</th>
                            <th className="px-2.5 py-2 text-right">DC (kWp)</th>
                            <th className="px-2.5 py-2 text-right">AC (kW)</th>
                            <th className="px-2.5 py-2 text-right">Gen (MWh/yr)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {summary.modelBreakdown.map((m) => (
                            <tr key={m.model} className={m.model.toLowerCase().includes('total') ? 'bg-slate-100 font-bold' : 'bg-white'}>
                              <td className="px-2.5 py-1.5 font-semibold text-slate-900 whitespace-nowrap">
                                {m.model === 'CAPEX' ? 'CAPEX Suggested' : m.model}
                              </td>
                              <td className="px-2.5 py-1.5 text-slate-600">{m.rule}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular">{fmtNum(m.buildings)}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular">{fmtNum(m.pctBuildings, 1)}%</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular">{fmtNum(m.dcKw, 1)}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular">{fmtNum(m.acKw, 1)}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-tabular">{fmtNum(m.annualGenMwh, 1)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-white p-3 flex flex-col justify-between">
                    <div className="text-xs font-semibold text-slate-900">Portfolio Split: CAPEX Suggested vs OPEX</div>
                    <div className="flex items-center justify-center gap-4 py-2">
                      <svg viewBox="0 0 100 100" className="h-28 w-28 -rotate-90 shrink-0">
                        {donutSegments.map((seg) => (
                          <circle
                            key={seg.label}
                            cx="50"
                            cy="50"
                            r="38"
                            fill="transparent"
                            stroke={seg.color}
                            strokeWidth="18"
                            strokeDasharray={seg.dasharray}
                            strokeDashoffset={seg.dashoffset}
                          />
                        ))}
                      </svg>
                      <div className="space-y-1.5 text-[11px]">
                        {donutSegments.map((seg) => (
                          <div key={seg.label} className="text-slate-700">
                            {seg.label}: <strong className="font-mono-tabular">{fmtNum(seg.count)}</strong> ({fmtNum(seg.pct, 1)}%)
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Full-Project Feasibility Portfolio Summary */}
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800">
                  <div className="font-semibold text-slate-900">Portfolio Feasibility Evaluation Overview</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
                    Out of <strong>{fmtNum(summary.totalBuildings)}</strong> building roof(s) evaluated across <strong>{fmtNum(siteGroups.length)}</strong> site(s),{' '}
                    <strong className="text-teal-800">{fmtNum(summary.opexFeasibleCount)}</strong> facility(ies) are <strong>OPEX Feasible</strong>
                    {summary.specialCount > 0 ? (
                      <> (including <strong className="text-amber-800">{fmtNum(summary.specialCount)}</strong> under Special Consideration between {assumptions.opex_min_kw} and &lt;{assumptions.special_upper_kw} kWp)</>
                    ) : null}
                    , while <strong className="text-orange-900">{fmtNum(summary.capexCount)}</strong> smaller-capacity facility(ies) below {assumptions.opex_min_kw} kWp are <strong>not viable under OPEX</strong> and are recommended under the <strong>CAPEX (Turnkey EPC)</strong> model.
                  </p>
                </div>

                {/* Table 1: OPEX Feasible Schedule */}
                <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 border-b border-slate-200">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        1. OPEX Feasible Facilities ({summary.opexFeasibleCount} entries, ranked by DC kWp)
                      </div>
                      <div className="text-[10.5px] text-slate-500">
                        Qualifying rooftops (&ge; {assumptions.opex_min_kw} kWp, including Special Consideration {assumptions.opex_min_kw}–&lt;{assumptions.special_upper_kw} kWp) at BDT {fmtNum(assumptions.tariff_bdt_per_kwh, 2)}/kWh.
                      </div>
                    </div>
                  </div>
                  <div className="overflow-x-auto max-h-[460px]">
                    <table className="w-full text-[11px] border-collapse">
                      <thead className="sticky top-0 z-10">
                        <tr className="bg-[#0f2942] text-white text-left">
                          <th className="px-2 py-2">#</th>
                          <th className="px-2 py-2">Division / District</th>
                          <th className="px-2 py-2">Site / Station</th>
                          <th className="px-2 py-2">Building</th>
                          <th className="px-2 py-2 text-right">Gross (sq ft)</th>
                          <th className="px-2 py-2 text-right">Usable (sq ft)</th>
                          <th className="px-2 py-2 text-right">DC (kWp)</th>
                          <th className="px-2 py-2 text-right">AC (kW)</th>
                          <th className="px-2 py-2 text-right">Modules</th>
                          <th className="px-2 py-2 text-right">Ann. MWh</th>
                          <th className="px-2 py-2 text-right">Mo. Savings</th>
                          <th className="px-2 py-2">Model</th>
                          <th className="px-2 py-2">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {summary.feasibleRows.length === 0 ? (
                          <tr>
                            <td colSpan={13} className="px-3 py-6 text-center text-slate-500">
                              No entries currently meet the {assumptions.opex_min_kw} kWp OPEX feasibility threshold.
                            </td>
                          </tr>
                        ) : (
                          summary.feasibleRows.map((r, idx) => (
                            <tr key={`feas_${r.id}_${idx}`} className={modelRowBg(r.model, r.isSpecial17to20)}>
                              <td className="px-2 py-1.5 font-mono-tabular text-center text-slate-500">{idx + 1}</td>
                              <td className="px-2 py-1.5 text-slate-700 whitespace-nowrap">
                                {r.division || '—'}{r.district ? ` / ${r.district}` : ''}
                              </td>
                              <td className="px-2 py-1.5 font-medium text-slate-900">{r.site_name}</td>
                              <td className="px-2 py-1.5 text-slate-600">{r.building_name || 'Main Roof'}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.roof_area_sqft)}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular text-slate-700">{fmtNum(r.usableAreaSqft)}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular font-semibold text-slate-900">{fmtNum(r.dcKw, 2)}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.acKw, 2)}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.approxPanels)}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.annualGenMwh, 1)}</td>
                              <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.monthlyBillValueBdt)}</td>
                              <td className="px-2 py-1.5 whitespace-nowrap">
                                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${modelBadgeCls(r.model, r.isSpecial17to20)}`}>
                                  {r.model}{r.isSpecial17to20 ? ' *' : ''}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-[10.5px] text-amber-900">
                                {r.isSpecial17to20
                                  ? 'Included under Special Consideration — strategically viable rooftop with strong solar yield potential'
                                  : ''}
                              </td>
                            </tr>
                          ))
                        )}
                        {summary.feasibleRows.length > 0 && (
                          <tr className="bg-teal-50/90 font-semibold text-teal-950 border-t-2 border-teal-200">
                            <td colSpan={4} className="px-2 py-2">
                              OPEX Feasible Subtotal ({summary.opexFeasibleCount} entries)
                            </td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(feasibleRoofSqft)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(feasibleUsableSqft)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(summary.opexFeasibleDcKw, 2)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(summary.opexFeasibleAcKw, 2)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(feasiblePanels)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(summary.feasibleAnnualGenMwh, 1)}</td>
                            <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(summary.feasibleMonthlyBillBdt)}</td>
                            <td colSpan={2} className="px-2 py-2 text-[10px]">OPEX Feasible Queue</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Table 2: CAPEX Recommended Facilities (OPEX Model Not Feasible) */}
                {(() => {
                  const capRoof = summary.capexRows.reduce((s, r) => s + r.roof_area_sqft, 0);
                  const capUsable = summary.capexRows.reduce((s, r) => s + r.usableAreaSqft, 0);
                  const capDc = summary.capexRows.reduce((s, r) => s + r.dcKw, 0);
                  const capAc = summary.capexRows.reduce((s, r) => s + r.acKw, 0);
                  const capPanels = summary.capexRows.reduce((s, r) => s + r.approxPanels, 0);
                  const capAnnMwh = summary.capexRows.reduce((s, r) => s + r.annualGenMwh, 0);
                  const capMoBdt = summary.capexRows.reduce((s, r) => s + r.monthlyBillValueBdt, 0);
                  return (
                    <div className="rounded-md border border-orange-200 bg-white overflow-hidden">
                      <div className="bg-orange-50/70 px-3 py-2.5 border-b border-orange-200">
                        <div className="text-xs font-semibold text-slate-900">
                          2. CAPEX Recommended Facilities — Not Viable Under OPEX Model ({summary.capexRows.length} entries)
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-700">
                          {summary.capexRows.length > 0
                            ? `While these ${summary.capexRows.length} location(s) fall below the ${assumptions.opex_min_kw} kWp minimum threshold for third-party OPEX financing—where fixed mobilization, metering, and 25-year O&M overheads prevent attractive third-party investor returns—their rooftops remain technically viable for clean energy generation. Accordingly, direct CAPEX (client-funded turnkey EPC) implementation is positively recommended to capture long-term electricity savings with full asset ownership.`
                            : `All ${summary.totalBuildings} evaluated facility roof(s) qualified for OPEX implementation (${assumptions.opex_min_kw} kWp or above); no facilities require separate CAPEX-only implementation.`}
                        </p>
                      </div>
                      {summary.capexRows.length > 0 && (
                        <div className="overflow-x-auto max-h-[380px]">
                          <table className="w-full text-[11px] border-collapse">
                            <thead className="sticky top-0 z-10">
                              <tr className="bg-[#1e3a5f] text-white text-left">
                                <th className="px-2 py-2">#</th>
                                <th className="px-2 py-2">Division / District</th>
                                <th className="px-2 py-2">Site / Station</th>
                                <th className="px-2 py-2">Building</th>
                                <th className="px-2 py-2 text-right">Gross (sq ft)</th>
                                <th className="px-2 py-2 text-right">Usable (sq ft)</th>
                                <th className="px-2 py-2 text-right">DC (kWp)</th>
                                <th className="px-2 py-2 text-right">AC (kW)</th>
                                <th className="px-2 py-2 text-right">Modules</th>
                                <th className="px-2 py-2 text-right">Ann. MWh</th>
                                <th className="px-2 py-2 text-right">Mo. Savings</th>
                                <th className="px-2 py-2">Recommendation</th>
                                <th className="px-2 py-2">Remarks</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {summary.capexRows.map((r, idx) => (
                                <tr key={`capex_${r.id}_${idx}`} className={modelRowBg(r.model, r.isSpecial17to20)}>
                                  <td className="px-2 py-1.5 font-mono-tabular text-center text-slate-500">{idx + 1}</td>
                                  <td className="px-2 py-1.5 text-slate-700 whitespace-nowrap">
                                    {r.division || '—'}{r.district ? ` / ${r.district}` : ''}
                                  </td>
                                  <td className="px-2 py-1.5 font-medium text-slate-900">{r.site_name}</td>
                                  <td className="px-2 py-1.5 text-slate-600">{r.building_name || 'Main Roof'}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.roof_area_sqft)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular text-slate-700">{fmtNum(r.usableAreaSqft)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular font-semibold text-slate-900">{fmtNum(r.dcKw, 2)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.acKw, 2)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.approxPanels)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.annualGenMwh, 1)}</td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.monthlyBillValueBdt)}</td>
                                  <td className="px-2 py-1.5 whitespace-nowrap">
                                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${modelBadgeCls(r.model, r.isSpecial17to20)}`}>
                                      CAPEX Suggested
                                    </span>
                                  </td>
                                  <td className="px-2 py-1.5 text-[10.5px] text-orange-950">
                                    OPEX not viable (&lt;{assumptions.opex_min_kw} kWp); CAPEX turnkey EPC recommended
                                  </td>
                                </tr>
                              ))}
                              <tr className="bg-orange-100/80 font-semibold text-orange-950 border-t-2 border-orange-200">
                                <td colSpan={4} className="px-2 py-2">
                                  CAPEX Recommended Subtotal ({summary.capexRows.length} entries)
                                </td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capRoof)}</td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capUsable)}</td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capDc, 2)}</td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capAc, 2)}</td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capPanels)}</td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capAnnMwh, 1)}</td>
                                <td className="px-2 py-2 text-right font-mono-tabular">{fmtNum(capMoBdt)}</td>
                                <td colSpan={2} className="px-2 py-2 text-[10px]">Direct CAPEX EPC</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {assumptions.hq_combined_billing_below_kw && assumptions.hq_combined_billing_below_kw > 0 ? (
                  <div className="rounded-md border border-emerald-300 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-950">
                    <div className="font-semibold">
                      Portfolio Option — Centralized Head Office (HQ) Combined Billing (&le; {assumptions.hq_combined_billing_below_kw} kWp)
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-900">
                      Smaller-capacity facilities below <strong>{assumptions.hq_combined_billing_below_kw} kWp</strong> (
                      {fmtNum(summary.rows.filter((r) => r.dcKw > 0 && r.dcKw <= assumptions.hq_combined_billing_below_kw!).length)} evaluated entries)
                      listed under CAPEX / Special Consideration can also become commercially viable under the <strong>OPEX model</strong> if electricity billing and energy settlement across all project sites are consolidated through the client&apos;s Head Office (HQ) centralized billing framework.
                    </p>
                  </div>
                ) : null}

                {/* Grand Portfolio Total Strip */}
                <div className="rounded-md bg-slate-900 px-3 py-2 text-[11px] text-white flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span>Grand Portfolio Total ({summary.totalBuildings} entries across {siteGroups.length} sites)</span>
                  <div className="flex flex-wrap items-center gap-4 font-mono-tabular">
                    <span>Gross: {fmtNum(summary.totalRoofAreaSqft)} sq ft</span>
                    <span>Total DC: {fmtNum(summary.totalDcKw, 2)} kWp</span>
                    <span>Total AC: {fmtNum(summary.totalAcKw, 2)} kW</span>
                    <span>Ann. Gen: {fmtNum(summary.totalAnnualGenMwh, 1)} MWh</span>
                    <span>Est. Annual Savings: BDT {fmtNum(totalAnnualSavingsBdt)}</span>
                  </div>
                </div>

                {/* Legend & Formula Reference Strip */}
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span><strong className="text-emerald-900">OPEX (Priority):</strong> &gt; {assumptions.opex_priority_kw} kWp</span>
                    <span><strong className="text-slate-800">OPEX:</strong> {assumptions.special_upper_kw}–{assumptions.opex_priority_kw} kWp</span>
                    <span><strong className="text-amber-800">Special Band (*):</strong> {assumptions.opex_min_kw}–{assumptions.special_upper_kw} kWp</span>
                    <span><strong className="text-amber-900">CAPEX Suggested:</strong> &lt; {assumptions.opex_min_kw} kWp</span>
                  </div>
                  <span>Grid CO2 emission factor: 0.62 tCO2/MWh</span>
                </div>
              </div>
            );
          })()}

          {/* FEASIBLE PLAN (Full Project Breakdown: OPEX Feasible + CAPEX Recommended) */}
          {deskTab === 'feasible' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800">
                <div className="font-semibold text-slate-900">Full-Project Feasibility Classification Summary</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-700">
                  Total Studied: <strong>{fmtNum(summary.totalBuildings)}</strong> building(s) across <strong>{fmtNum(siteGroups.length)}</strong> site(s) —{' '}
                  <strong className="text-teal-800">{fmtNum(summary.opexFeasibleCount)} OPEX Feasible</strong>
                  {summary.specialCount > 0 ? (
                    <> (including <strong className="text-amber-800">{fmtNum(summary.specialCount)} under Special Consideration</strong> &lt;{assumptions.special_upper_kw} kWp)</>
                  ) : null}
                  {' '}and <strong className="text-orange-900">{fmtNum(summary.capexCount)} CAPEX Recommended</strong> (below {assumptions.opex_min_kw} kWp threshold where OPEX is not commercially viable).
                </p>
              </div>

              <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 text-xs font-semibold text-slate-900">
                  Table 1 — OPEX Feasible Sites &amp; Buildings ({summary.feasibleRows.length})
                </div>
                <div className="overflow-x-auto max-h-[440px]">
                  <table className="w-full text-[11px] border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#0f2942] text-white text-left">
                        <th className="px-2 py-2">Rank</th>
                        <th className="px-2 py-2">Division</th>
                        <th className="px-2 py-2">District</th>
                        <th className="px-2 py-2">Site Name</th>
                        <th className="px-2 py-2">Building</th>
                        <th className="px-2 py-2 text-right">Area (sq ft)</th>
                        <th className="px-2 py-2 text-right">DC (kW)</th>
                        <th className="px-2 py-2 text-right">AC (kW)</th>
                        <th className="px-2 py-2">Model</th>
                        <th className="px-2 py-2 text-right">Mo. Bill (BDT)</th>
                        <th className="px-2 py-2">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {summary.feasibleRows.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="px-3 py-5 text-center text-slate-500">
                            No entries meet the {assumptions.opex_min_kw} kWp OPEX feasibility threshold.
                          </td>
                        </tr>
                      ) : (
                        summary.feasibleRows.map((r, i) => (
                          <tr key={r.id} className={modelRowBg(r.model, r.isSpecial17to20)}>
                            <td className="px-2 py-1.5 font-mono-tabular text-center">{i + 1}</td>
                            <td className="px-2 py-1.5">{r.division}</td>
                            <td className="px-2 py-1.5">{r.district}</td>
                            <td className="px-2 py-1.5 font-medium text-slate-900">{r.site_name}</td>
                            <td className="px-2 py-1.5 text-slate-600">{r.building_name || '—'}</td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.roof_area_sqft)}</td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular font-semibold">{fmtNum(r.dcKw, 2)}</td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.acKw, 2)}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${modelBadgeCls(r.model, r.isSpecial17to20)}`}>
                                {r.model}{r.isSpecial17to20 ? ' *' : ''}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.monthlyBillValueBdt)}</td>
                            <td className="px-2 py-1.5 text-[10.5px] text-amber-900">
                              {r.isSpecial17to20
                                ? 'Included under Special Consideration — strategically viable rooftop with strong solar yield potential'
                                : ''}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-md border border-orange-200 bg-white overflow-hidden">
                <div className="bg-orange-50/70 px-3 py-2.5 border-b border-orange-200">
                  <div className="text-xs font-semibold text-slate-900">
                    Table 2 — CAPEX Recommended Facilities (Not Viable Under OPEX Model · {summary.capexRows.length})
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-700">
                    {summary.capexRows.length > 0
                      ? `Out of ${fmtNum(summary.totalBuildings)} evaluated buildings, the ${fmtNum(summary.capexRows.length)} facility(ies) listed below are below ${assumptions.opex_min_kw} kWp and are not commercially viable for third-party OPEX financing due to fixed project mobilization, net-metering, and long-term O&M overheads. Their rooftops remain technically suitable for solar generation and are recommended under a direct CAPEX (Turnkey EPC) scope for immediate energy cost savings and ownership.`
                      : `All ${fmtNum(summary.totalBuildings)} evaluated facility roof(s) qualified for OPEX feasibility; no CAPEX-only buildings are required.`}
                  </p>
                </div>
                {summary.capexRows.length > 0 && (
                  <div className="overflow-x-auto max-h-[380px]">
                    <table className="w-full text-[11px] border-collapse">
                      <thead className="sticky top-0 z-10">
                        <tr className="bg-[#1e3a5f] text-white text-left">
                          <th className="px-2 py-2">Rank</th>
                          <th className="px-2 py-2">Division</th>
                          <th className="px-2 py-2">District</th>
                          <th className="px-2 py-2">Site Name</th>
                          <th className="px-2 py-2">Building</th>
                          <th className="px-2 py-2 text-right">Area (sq ft)</th>
                          <th className="px-2 py-2 text-right">DC (kW)</th>
                          <th className="px-2 py-2 text-right">AC (kW)</th>
                          <th className="px-2 py-2">Model</th>
                          <th className="px-2 py-2 text-right">Mo. Bill (BDT)</th>
                          <th className="px-2 py-2">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {summary.capexRows.map((r, i) => (
                          <tr key={`cap_tab_${r.id}`} className={modelRowBg(r.model, r.isSpecial17to20)}>
                            <td className="px-2 py-1.5 font-mono-tabular text-center">{i + 1}</td>
                            <td className="px-2 py-1.5">{r.division}</td>
                            <td className="px-2 py-1.5">{r.district}</td>
                            <td className="px-2 py-1.5 font-medium text-slate-900">{r.site_name}</td>
                            <td className="px-2 py-1.5 text-slate-600">{r.building_name || '—'}</td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.roof_area_sqft)}</td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular font-semibold">{fmtNum(r.dcKw, 2)}</td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.acKw, 2)}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${modelBadgeCls(r.model, r.isSpecial17to20)}`}>
                                CAPEX Suggested
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(r.monthlyBillValueBdt)}</td>
                            <td className="px-2 py-1.5 text-[10.5px] text-orange-950">
                              CAPEX Recommended — OPEX not viable below {assumptions.opex_min_kw} kWp
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {assumptions.hq_combined_billing_below_kw && assumptions.hq_combined_billing_below_kw > 0 ? (
                <div className="rounded-md border border-emerald-300 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-950">
                  <div className="font-semibold">
                    Portfolio Option — Centralized Head Office (HQ) Combined Billing (&le; {assumptions.hq_combined_billing_below_kw} kWp)
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-900">
                    Smaller-capacity facilities below <strong>{assumptions.hq_combined_billing_below_kw} kWp</strong> (
                    {fmtNum(summary.rows.filter((r) => r.dcKw > 0 && r.dcKw <= assumptions.hq_combined_billing_below_kw!).length)} evaluated entries)
                    listed under CAPEX / Special Consideration can also become commercially viable under the <strong>OPEX model</strong> if electricity billing and energy settlement across all project sites are consolidated through the client&apos;s Head Office (HQ) centralized billing framework.
                  </p>
                </div>
              ) : null}
            </div>
          )}

          {/* DIVISION SUMMARY */}
          {deskTab === 'division' && (
            <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
              <table className="w-full text-[11px] border-collapse">
                <thead>
                  <tr className="bg-[#0f2942] text-white text-left">
                    <th className="px-2 py-2">Division</th>
                    <th className="px-2 py-2 text-right">Entries</th>
                    <th className="px-2 py-2 text-right">Total Area</th>
                    <th className="px-2 py-2 text-right">DC kW</th>
                    <th className="px-2 py-2 text-right">AC kW</th>
                    <th className="px-2 py-2 text-right">CAPEX Suggested</th>
                    <th className="px-2 py-2 text-right">OPEX</th>
                    <th className="px-2 py-2 text-right">Priority</th>
                    <th className="px-2 py-2 text-right">Feas. DC</th>
                    <th className="px-2 py-2 text-right">Share %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.divisionSummary.map((d) => (
                    <tr key={d.division} className="hover:bg-slate-50">
                      <td className="px-2 py-1.5 font-semibold text-slate-900">{d.division}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.buildings)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.roofAreaSqft)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.dcKw, 1)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.acKw, 1)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.capexCount)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.opexCount)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.priorityCount)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular font-semibold text-teal-800">{fmtNum(d.feasibleDcKw, 1)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.shareTotalDcPct, 1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* DISTRICT SUMMARY */}
          {deskTab === 'district' && (
            <div className="overflow-x-auto max-h-[520px] rounded-md border border-slate-200 bg-white">
              <table className="w-full text-[11px] border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#0f2942] text-white text-left">
                    <th className="px-2 py-2">Division</th>
                    <th className="px-2 py-2">District</th>
                    <th className="px-2 py-2 text-right">Entries</th>
                    <th className="px-2 py-2 text-right">Total Area</th>
                    <th className="px-2 py-2 text-right">DC kW</th>
                    <th className="px-2 py-2 text-right">AC kW</th>
                    <th className="px-2 py-2 text-right">CAPEX Suggested</th>
                    <th className="px-2 py-2 text-right">OPEX</th>
                    <th className="px-2 py-2 text-right">Feas. DC</th>
                    <th className="px-2 py-2">Scenario</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.districtSummary.map((d) => (
                    <tr key={`${d.division}_${d.district}`} className="hover:bg-slate-50">
                      <td className="px-2 py-1.5">{d.division}</td>
                      <td className="px-2 py-1.5 font-semibold text-slate-900">{d.district}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.buildings)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.roofAreaSqft)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.dcKw, 1)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.acKw, 1)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.capexCount)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular">{fmtNum(d.opexCount + d.priorityCount)}</td>
                      <td className="px-2 py-1.5 text-right font-mono-tabular font-semibold text-teal-800">{fmtNum(d.feasibleDcKw, 1)}</td>
                      <td className="px-2 py-1.5 text-slate-700">{d.scenario}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Add Building Under Site -> Direct to Physical Survey POPUP MODAL */}
      {addBuildingForSite && (
        <SafeModalBackdrop
          open
          onClose={() => setAddBuildingForSite(null)}
          disabled={savingDirectSurveyBldg}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
        >
          <form
            onSubmit={handleAddNestedBuilding}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
              <div>
                <h4 className="text-sm font-semibold">
                  Add Building → Physical Survey ({addBuildingForSite.site_name})
                </h4>
                <p className="text-[11px] text-slate-300">
                  {addBuildingForSite.division || '—'} · {addBuildingForSite.district || '—'} · Saves directly to Survey (keeps Initial Study site list clean)
                </p>
              </div>
              <button
                type="button"
                disabled={savingDirectSurveyBldg}
                onClick={() => setAddBuildingForSite(null)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="font-medium text-slate-700">Building Name *</span>
                  <input
                    type="text"
                    autoFocus
                    required
                    placeholder="e.g., Main Admin Building, Barracks-1"
                    value={addBuildingForSite.building_name}
                    onChange={(e) =>
                      setAddBuildingForSite({ ...addBuildingForSite, building_name: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Roof Type</span>
                  <select
                    value={addBuildingForSite.roof_type}
                    onChange={(e) =>
                      setAddBuildingForSite({
                        ...addBuildingForSite,
                        roof_type: e.target.value as 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other',
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    <option value="RCC">RCC</option>
                    <option value="Tin Shed">Tin Shed</option>
                    <option value="Concrete + Tin">Concrete + Tin</option>
                    <option value="Other">Other</option>
                  </select>
                </label>
              </div>

              {/* Mode Switch: Measured Roof vs Other (Common Measurement) */}
              <div className="space-y-1.5">
                <span className="block font-medium text-slate-700">Measurement Basis</span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() =>
                      setAddBuildingForSite({ ...addBuildingForSite, area_mode: 'measured' })
                    }
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      addBuildingForSite.area_mode === 'measured'
                        ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">Measured / Actual Roof</div>
                    <div className="text-[10.5px] text-slate-600">
                      Site visited or N-S × E-W / exact sq ft known
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setAddBuildingForSite({
                        ...addBuildingForSite,
                        area_mode: 'other_common',
                        ns_ft: '',
                        ew_ft: '',
                        roof_area_sqft: addBuildingForSite.roof_area_sqft || '3500',
                        common_preset_label:
                          addBuildingForSite.common_preset_label || 'Common Estimated Measurement',
                      })
                    }
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      addBuildingForSite.area_mode === 'other_common'
                        ? 'border-amber-500 bg-amber-50/80 text-amber-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">Other (Common Estimate)</div>
                    <div className="text-[10.5px] text-slate-600">
                      Unvisited / no actual data — use standard common sq ft
                    </div>
                  </button>
                </div>
              </div>

              {addBuildingForSite.area_mode === 'measured' ? (
                <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block space-y-1">
                      <span className="font-medium text-slate-700">N-S (ft) (Optional)</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="e.g., 80"
                        value={addBuildingForSite.ns_ft}
                        onChange={(e) => {
                          const ns = e.target.value;
                          const ewNum = Number(addBuildingForSite.ew_ft) || 0;
                          const nsNum = Number(ns) || 0;
                          setAddBuildingForSite({
                            ...addBuildingForSite,
                            ns_ft: ns,
                            roof_area_sqft:
                              nsNum > 0 && ewNum > 0
                                ? String(Math.round(nsNum * ewNum * 100) / 100)
                                : addBuildingForSite.roof_area_sqft,
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-slate-700">E-W (ft) (Optional)</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="e.g., 60"
                        value={addBuildingForSite.ew_ft}
                        onChange={(e) => {
                          const ew = e.target.value;
                          const nsNum = Number(addBuildingForSite.ns_ft) || 0;
                          const ewNum = Number(ew) || 0;
                          setAddBuildingForSite({
                            ...addBuildingForSite,
                            ew_ft: ew,
                            roof_area_sqft:
                              nsNum > 0 && ewNum > 0
                                ? String(Math.round(nsNum * ewNum * 100) / 100)
                                : addBuildingForSite.roof_area_sqft,
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="font-medium text-slate-700">Total Roof Area (sq ft) *</span>
                    <input
                      type="number"
                      required
                      step="any"
                      placeholder="Auto-calculated from N-S × E-W, or type total sq ft"
                      value={addBuildingForSite.roof_area_sqft}
                      onChange={(e) =>
                        setAddBuildingForSite({ ...addBuildingForSite, roof_area_sqft: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono-tabular"
                    />
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                  <div className="space-y-1">
                    <span className="block text-[11px] font-semibold text-amber-950">
                      Quick Common Area Presets (sq ft)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {COMMON_AREA_PRESETS.map((pr) => {
                        const selected = Number(addBuildingForSite.roof_area_sqft) === pr.sqft;
                        return (
                          <button
                            key={pr.sqft}
                            type="button"
                            onClick={() =>
                              setAddBuildingForSite({
                                ...addBuildingForSite,
                                roof_area_sqft: String(pr.sqft),
                                common_preset_label: pr.desc,
                              })
                            }
                            className={`rounded border px-2 py-1 text-[10.5px] font-medium ${
                              selected
                                ? 'border-amber-700 bg-amber-700 text-white'
                                : 'border-amber-300 bg-white text-amber-950 hover:bg-amber-100'
                            }`}
                          >
                            {pr.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="font-medium text-amber-950">Common Assumed Area (sq ft) *</span>
                      <input
                        type="number"
                        required
                        step="any"
                        placeholder="e.g., 3500"
                        value={addBuildingForSite.roof_area_sqft}
                        onChange={(e) =>
                          setAddBuildingForSite({ ...addBuildingForSite, roof_area_sqft: e.target.value })
                        }
                        className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-amber-950">Estimation Basis Label</span>
                      <input
                        type="text"
                        placeholder="e.g., Unvisited Std Quarter"
                        value={addBuildingForSite.common_preset_label}
                        onChange={(e) =>
                          setAddBuildingForSite({ ...addBuildingForSite, common_preset_label: e.target.value })
                        }
                        className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5"
                      />
                    </label>
                  </div>
                </div>
              )}

              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Remarks / Notes</span>
                <input
                  type="text"
                  placeholder="Optional survey note"
                  value={addBuildingForSite.remarks}
                  onChange={(e) => setAddBuildingForSite({ ...addBuildingForSite, remarks: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                disabled={savingDirectSurveyBldg}
                onClick={() => setAddBuildingForSite(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingDirectSurveyBldg}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {savingDirectSurveyBldg && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {savingDirectSurveyBldg ? 'Saving...' : 'Save Direct to Physical Survey'}
              </button>
            </div>
          </form>
        </SafeModalBackdrop>
      )}

      {/* Bulk Delete Confirmation POPUP MODAL */}
      {confirmDeleteSites && confirmDeleteSites.names.length > 0 && (
        <SafeModalBackdrop
          open
          onClose={() => setConfirmDeleteSites(null)}
          disabled={deletingBulk}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-xs">
            <div className="flex items-center justify-between border-b border-rose-200 bg-rose-50 px-5 py-3.5">
              <h4 className="text-sm font-semibold text-rose-900">
                Delete {confirmDeleteSites.names.length} Selected Site(s)?
              </h4>
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() => setConfirmDeleteSites(null)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded p-1 text-slate-500 hover:bg-rose-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-2.5">
              <p className="text-slate-700">
                This will permanently remove all Initial Study rows for the following site(s):
              </p>
              <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] font-medium text-slate-800">
                {confirmDeleteSites.names.join(', ')}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() => setConfirmDeleteSites(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBulk}
                onClick={() => void handleBulkDeleteConfirmed()}
                className="inline-flex items-center gap-1.5 rounded-md bg-rose-700 px-4 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
              >
                {deletingBulk ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {deletingBulk ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </SafeModalBackdrop>
      )}

      {/* AI Upload Preview & Bulk Edit / Remove POPUP MODAL */}
      {deskImportPreview && (
        <SafeModalBackdrop
          open
          onClose={() => setDeskImportPreview(null)}
          disabled={committingImport}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4 backdrop-blur-xs"
        >
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
              <div>
                <h3 className="text-sm font-semibold">
                  AI Verified Site List Import — {deskImportPreview.fileName}
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-300 font-mono-tabular">
                  {deskImportPreview.sheetName} · Mode: {deskImportPreview.mode.toUpperCase()} ·{' '}
                  {deskImportPreview.rows.filter((r) => r.include).length}/{deskImportPreview.rows.length} selected
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeskImportPreview(null)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 text-xs">
              {/* AI Audit & Guardrails Banner */}
              <div
                className={`rounded-lg border px-3.5 py-2.5 space-y-1 text-[11px] ${
                  deskImportPreview.warnings.length > 0 || deskImportPreview.rejectedCellsCount > 0
                    ? 'border-amber-300 bg-amber-50/75 text-amber-950'
                    : 'border-indigo-200 bg-indigo-50/60 text-indigo-950'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-700 shrink-0" />
                    {deskImportPreview.aiAudit.usedAi
                      ? 'Gemini AI Verified Site Columns & Unit Rules'
                      : 'Electrical & Unit Guardrails Active'}
                  </span>
                  {deskImportPreview.rejectedCellsCount > 0 && (
                    <span className="rounded bg-amber-200/80 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                      {deskImportPreview.rejectedCellsCount} invalid cell(s) blocked
                    </span>
                  )}
                </div>
                <div className="text-slate-700">{deskImportPreview.aiAudit.summary}</div>
                {deskImportPreview.warnings.length > 0 && (
                  <ul className="list-disc pl-4 text-amber-900 space-y-0.5 pt-0.5">
                    {deskImportPreview.warnings.slice(0, 6).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Duplicate Alert Banner */}
              {importDuplicateItems.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
                  <div className="flex items-center gap-2">
                    <GitMerge className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>
                      <strong>{importDuplicateItems.length} Duplicate Site/Building Name(s) Found</strong> — check field changes &amp; choose Merge, Keep Separate, or Remove.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowImportDupModal(true)}
                    className="rounded-md bg-amber-800 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-900"
                  >
                    Resolve Duplicates ({importDuplicateItems.length})
                  </button>
                </div>
              )}

              {/* Quick Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <span>Uncheck or click Trash to remove any incorrect row before saving.</span>
                <div className="flex items-center gap-1.5">
                  {deskImportPreview.rows.some((r) => !r.include) && (
                    <button
                      type="button"
                      onClick={() =>
                        setDeskImportPreview((prev) =>
                          prev ? { ...prev, rows: prev.rows.filter((r) => r.include) } : null
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3 w-3" /> Remove Unchecked (
                      {deskImportPreview.rows.filter((r) => !r.include).length})
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="px-2 py-2 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={deskImportPreview.rows.length > 0 && deskImportPreview.rows.every((r) => r.include)}
                          onChange={(e) =>
                            setDeskImportPreview((prev) =>
                              prev
                                ? { ...prev, rows: prev.rows.map((r) => ({ ...r, include: e.target.checked })) }
                                : null
                            )
                          }
                        />
                      </th>
                      <th className="px-2 py-2">Division</th>
                      <th className="px-2 py-2">District</th>
                      <th className="px-2 py-2">Site Name</th>
                      <th className="px-2 py-2">Building (Opt.)</th>
                      <th className="px-2 py-2 text-right">Area (sq ft)</th>
                      <th className="px-2 py-2">Status / Action</th>
                      <th className="px-2 py-2 w-10 text-center">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {deskImportPreview.rows.map((r) => (
                      <tr key={r.rowKey} className={r.include ? 'bg-white' : 'bg-slate-50 opacity-50'}>
                        <td className="px-2 py-1.5 text-center">
                          <input
                            type="checkbox"
                            checked={r.include}
                            onChange={(e) =>
                              setDeskImportPreview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      rows: prev.rows.map((x) =>
                                        x.rowKey === r.rowKey ? { ...x, include: e.target.checked } : x
                                      ),
                                    }
                                  : null
                              )
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5 text-slate-700">{r.division || '—'}</td>
                        <td className="px-2 py-1.5 text-slate-700">{r.district || '—'}</td>
                        <td className="px-2 py-1.5 font-semibold text-slate-900">
                          <div>{r.site_name}</div>
                          {r.warning && <div className="text-[10px] font-normal text-amber-800">{r.warning}</div>}
                        </td>
                        <td className="px-2 py-1.5 text-slate-600">{r.building_name || '—'}</td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            step="any"
                            value={r.roof_area_sqft}
                            onChange={(e) => {
                              const v = Number(e.target.value) || 0;
                              setDeskImportPreview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      rows: prev.rows.map((x) =>
                                        x.rowKey === r.rowKey ? { ...x, roof_area_sqft: v } : x
                                      ),
                                    }
                                  : null
                              );
                            }}
                            className={`w-24 rounded border px-1.5 py-0.5 text-right font-mono-tabular ${
                              r.roof_area_sqft <= 0 ? 'border-amber-400 bg-amber-50' : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          {r.duplicateType !== 'none' ? (
                            <button
                              type="button"
                              onClick={() => setShowImportDupModal(true)}
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                r.duplicateType === 'exact'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                  : 'border-amber-300 bg-amber-50 text-amber-950'
                              }`}
                            >
                              {r.action === 'merge'
                                ? 'Merge Existing'
                                : r.action === 'remove'
                                ? 'Duplicate (Remove)'
                                : 'Keep Separate'}
                            </button>
                          ) : r.action === 'keep_separate' ? (
                            <span className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                              Separate Copy
                            </span>
                          ) : (
                            <span className="text-[10.5px] font-medium text-emerald-700">New Entry</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setDeskImportPreview((prev) =>
                                prev ? { ...prev, rows: prev.rows.filter((x) => x.rowKey !== r.rowKey) } : null
                              )
                            }
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                            title="Delete row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs">
              <button
                type="button"
                disabled={committingImport}
                onClick={() => setDeskImportPreview(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <div className="flex items-center gap-2">
                {importDuplicateItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowImportDupModal(true)}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    Review {importDuplicateItems.length} Duplicate(s)
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    committingImport ||
                    deskImportPreview.rows.filter((r) => r.include && r.action !== 'remove').length === 0
                  }
                  onClick={() => void handleCommitDeskImport()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-1.5 font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {committingImport ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {committingImport
                    ? 'Saving...'
                    : `Confirm & Save ${deskImportPreview.rows.filter((r) => r.include && r.action !== 'remove').length} Row(s)`}
                </button>
              </div>
            </div>
          </div>
        </SafeModalBackdrop>
      )}

      {/* Duplicate Resolver Popup for Upload Preview */}
      {deskImportPreview &&
        (showImportDupModal || (!importDupDismissed && importDuplicateItems.length > 0)) && (
          <SolarDuplicateResolverModal
            title="Duplicate Site / Building Names Found"
            subtitle="Choose whether to Merge changes, Keep Separate, or Remove identical duplicate rows."
            items={importDuplicateItems}
            onApply={handleApplyImportDuplicateChoices}
            onClose={() => {
              setShowImportDupModal(false);
              setImportDupDismissed(true);
            }}
          />
        )}

      {/* Duplicate Resolver Popup for Saved Live Site List */}
      {showLiveDupModal && liveDuplicateGroups.items.length > 0 && (
        <SolarDuplicateResolverModal
          title="Saved Site List Duplicates"
          subtitle="Only entries matching all of Division, District, Site Name, and Building Name are treated as duplicates. Identical rows recommend Remove; changed rows show differences."
          items={liveDuplicateGroups.items}
          onApply={(choices) => {
            if (!resolvingLiveDups) void handleApplyLiveDuplicateChoices(choices);
          }}
          onClose={() => {
            if (!resolvingLiveDups) setShowLiveDupModal(false);
          }}
        />
      )}

      {/* Pre-Export Question Modal: Optional Centralized HQ Combined Billing Threshold */}
      {pendingReportExport && (
        <SafeModalBackdrop
          open
          onClose={() => setPendingReportExport(null)}
          disabled={downloadingReport !== null}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#0f2942] px-5 py-3.5 text-white">
              <div>
                <h4 className="text-sm font-semibold">
                  Prepare Initial Study {pendingReportExport.format.toUpperCase()} Report
                </h4>
                <p className="mt-0.5 text-[11px] text-slate-300">
                  Optional portfolio note before generating deliverable
                </p>
              </div>
              <button
                type="button"
                disabled={downloadingReport !== null}
                onClick={() => setPendingReportExport(null)}
                className="rounded-md p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                aria-label="Close"
                title="Close (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5">
              <div className="space-y-1.5">
                <label className="block font-semibold text-slate-900">
                  Centralized Head Office (HQ) Combined Billing Threshold (kW) — Optional
                </label>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  Enter a kW capacity limit (e.g., 50) if you want the report to note that smaller sites below that limit can also qualify as OPEX-feasible when electricity billing across all sites is consolidated through the client&apos;s Head Office (HQ). Leave blank to omit this note.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  step="1"
                  autoFocus
                  placeholder="Leave blank to omit (e.g., 50)"
                  value={pendingReportExport.hqKwInput}
                  onChange={(e) =>
                    setPendingReportExport((prev) =>
                      prev ? { ...prev, hqKwInput: e.target.value } : prev
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && downloadingReport === null) {
                      e.preventDefault();
                      void handleDownloadDeskReport(
                        pendingReportExport.format,
                        pendingReportExport.hqKwInput
                      );
                    }
                  }}
                  className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono-tabular text-xs font-semibold text-slate-900 focus:border-[#0f2942] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setPendingReportExport((prev) => (prev ? { ...prev, hqKwInput: '50' } : prev))
                  }
                  className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                >
                  50 kW
                </button>
                {pendingReportExport.hqKwInput.trim() !== '' && (
                  <button
                    type="button"
                    onClick={() =>
                      setPendingReportExport((prev) => (prev ? { ...prev, hqKwInput: '' } : prev))
                    }
                    className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                  >
                    Omit
                  </button>
                )}
              </div>
              {Number(pendingReportExport.hqKwInput) > 0 && (
                <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-950">
                  Will include Head Office (HQ) centralized billing viability note covering{' '}
                  <strong>
                    {fmtNum(
                      summary.rows.filter(
                        (r) => r.dcKw > 0 && r.dcKw <= Number(pendingReportExport.hqKwInput)
                      ).length
                    )}
                  </strong>{' '}
                  facility(ies) at or below {Number(pendingReportExport.hqKwInput)} kWp.
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                disabled={downloadingReport !== null}
                onClick={() => setPendingReportExport(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={downloadingReport !== null}
                onClick={() =>
                  void handleDownloadDeskReport(
                    pendingReportExport.format,
                    pendingReportExport.hqKwInput
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0f2942] px-4 py-1.5 font-semibold text-white hover:bg-[#16395c] disabled:opacity-60"
              >
                {downloadingReport ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {downloadingReport
                  ? `Generating ${pendingReportExport.format.toUpperCase()}...`
                  : `Generate & Download ${pendingReportExport.format.toUpperCase()}`}
              </button>
            </div>
          </div>
        </SafeModalBackdrop>
      )}
    </div>
  );
};
