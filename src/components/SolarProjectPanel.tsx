import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Cable,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  GitMerge,
  Globe,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import { getFinalCompletionNoun } from '../lib/deskFeasibility';
import {
  aggregateSolarProject,
  comparePanelPresets,
  formatBDNumber,
  getAmbientTempDerating,
  getCableBaseAmpacity,
  getCableMvPerAM,
  getSiteSubstationTotalKva,
  IEC_CABLE_TABLE,
  parseGeneratorIds,
  parseSiteCommonProfile,
  parseSolarAssumptions,
  round2,
  SOLAR_PANEL_PRESETS,
  type SolarBuildingComputed,
  type SolarSiteComputed,
} from '../lib/solarCalculations';
import { SiteCommonProfileModal } from './SiteCommonProfileModal';
import { SolarBuildingFormModal } from './SolarBuildingFormModal';
import { SolarDeskFeasibilityPanel } from './SolarDeskFeasibilityPanel';
import { SolarEntryModeModal } from './SolarEntryModeModal';
import {
  SolarExcelImportWizardModal,
  type SolarExcelPreviewPayload,
} from './SolarExcelImportWizardModal';
import { SolarFeasibilityExportModal } from './SolarFeasibilityExportModal';
import { SolarLayout2DModal } from './SolarLayout2DModal';
import {
  SolarDuplicateResolverModal,
  type DuplicateCandidateItem,
  type DuplicateDiffItem,
  type DuplicateResolutionAction,
} from './SolarDuplicateResolverModal';
import {
  printSolarSiteFormA4,
  SolarSiteProgressDrawer,
} from './SolarSiteProgressDrawer';
import type {
  Project,
  ProjectSite,
  SolarAssumptions,
  SolarBuilding,
  SolarPanelCatalogItem,
  SolarPolicyRule,
  SolarSiteProgress,
} from '../types/office';

interface SolarProjectPanelProps {
  project: Project;
  sites: ProjectSite[];
  buildings: SolarBuilding[];
  progressRows: SolarSiteProgress[];
  solarPanels?: SolarPanelCatalogItem[];
  solarPolicy?: SolarPolicyRule | null;
  forcedSubView?: 'desk' | 'feasibility' | 'progress';
  ppaVerified?: boolean;
  onPipelineChanged?: () => void;
  onJumpToVisitForm?: (siteName?: string) => void;
  onOpenOverview?: () => void;
  onOpenVisitForms?: () => void;
  onOpenDeskFeasibility?: () => void;
  onOpenUpload?: () => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

export const SolarProjectPanel: React.FC<SolarProjectPanelProps> = ({
  project,
  sites,
  buildings,
  progressRows,
  solarPanels = [],
  solarPolicy = null,
  forcedSubView,
  ppaVerified,
  onPipelineChanged,
  onJumpToVisitForm,
  onOpenOverview,
  onOpenVisitForms,
  onOpenDeskFeasibility,
  onOpenUpload,
  onRequirePassword,
  onRefresh,
}) => {
  const completionNoun = getFinalCompletionNoun(project.solar_type);
  const [subView, setSubView] = useState<'desk' | 'feasibility' | 'design' | 'progress'>(
    () => forcedSubView ?? (project.lifecycle_stage === 'upcoming' ? 'desk' : 'feasibility')
  );

  useEffect(() => {
    if (forcedSubView) {
      setSubView(forcedSubView);
    }
  }, [forcedSubView]);
  const [showAssumptions, setShowAssumptions] = useState(false);
  const [assumpForm, setAssumpForm] = useState<SolarAssumptions>(() =>
    parseSolarAssumptions(project.solar_assumptions_json)
  );
  const [reportRef, setReportRef] = useState(project.report_ref || '');
  const [savingAssump, setSavingAssump] = useState(false);
  const [togglingFlag, setTogglingFlag] = useState<'battery' | 'capex' | null>(null);

  // Net Metering 2025/2026 Policy & IEC Cable Table modals
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [showCableTableModal, setShowCableTableModal] = useState(false);
  const [checkingPolicy, setCheckingPolicy] = useState(false);
  const [policyNotice, setPolicyNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingAutoCheck, setSavingAutoCheck] = useState(false);

  // Custom Panel Library quick-add state
  const [showAddPanel, setShowAddPanel] = useState(false);
  const [customPanelForm, setCustomPanelForm] = useState({
    brand: '',
    model: '',
    watt: '',
    length_mm: '',
    width_mm: '',
    joint_gap_in: '0.79',
  });
  const [addingPanel, setAddingPanel] = useState(false);
  const [panelMsg, setPanelMsg] = useState('');

  // Single-source site lock metadata + Initial-vs-Actual Variance / AI Audit state
  const [siteLock, setSiteLock] = useState<{
    lifecycleStage: string;
    deskRowCount: number;
    sitesCount: number;
    sitesLocked: boolean;
    deskMandatory: boolean;
    requiresPasswordForSiteEdit: boolean;
    lockReason: 'upcoming_desk_mandatory' | 'desk_linked' | 'site_list_fixed' | 'open';
  }>({
    lifecycleStage: project.lifecycle_stage || 'in_progress',
    deskRowCount: 0,
    sitesCount: sites.length,
    sitesLocked: false,
    deskMandatory: project.lifecycle_stage === 'upcoming',
    requiresPasswordForSiteEdit: project.lifecycle_stage === 'upcoming',
    lockReason: project.lifecycle_stage === 'upcoming' ? 'upcoming_desk_mandatory' : 'open',
  });

  type SolarVariancePayload = {
    projectId: number;
    solarType: string;
    initialStudyClosed: boolean;
    initialClosedAt: string;
    ppaVerified: boolean;
    excludedCount: number;
    physicalFirstCount: number;
    activeRowsCount: number;
    matchedCount: number;
    baselineTotalDcKw: number;
    actualMatchedDcKw: number;
    overallActualDcKw: number;
    overallActualAcKw: number;
    varianceKw: number;
    variancePct: number;
    accuracyPct: number;
    is100PctVerified: boolean;
    calibratedSuggestion: { usable_pct: number; sqft_per_kw_dc: number } | null;
    comparisons: Array<{
      siteName: string;
      buildingName: string;
      visitMode: string;
      baselineDcKw: number;
      actualDcKw: number | null;
      deltaPct: number | null;
      dataStatus: string;
    }>;
  };
  type SolarAiAuditResult = {
    overallStatus: 'Verified Accurate' | 'Needs Calibration' | 'Review Findings';
    learningScorePct: number;
    summary: string;
    findings: Array<{
      severity: 'info' | 'warning' | 'critical';
      title: string;
      detail: string;
      action?: string;
    }>;
    suggestedUsablePct?: number;
    suggestedSqftPerKwDc?: number;
  };

  const [variance, setVariance] = useState<SolarVariancePayload | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [runningAiAudit, setRunningAiAudit] = useState(false);
  const [aiAudit, setAiAudit] = useState<SolarAiAuditResult | null>(null);
  const [auditNotice, setAuditNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ siteLock?: typeof siteLock; rows?: unknown[] }>(`/api/projects/${project.id}/desk`)
      .then((res) => {
        if (!active) return;
        if (res?.siteLock) {
          setSiteLock(res.siteLock);
        } else {
          const rc = Array.isArray(res?.rows) ? res.rows.length : 0;
          setSiteLock((prev) => ({ ...prev, deskRowCount: rc, requiresPasswordForSiteEdit: prev.deskMandatory || rc > 0 || prev.sitesLocked }));
        }
      })
      .catch(() => {
        // keep defaults
      });
    return () => {
      active = false;
    };
  }, [project.id, project.lifecycle_stage, sites.length]);

  useEffect(() => {
    if (subView !== 'feasibility' && subView !== 'design') return;
    let active = true;
    apiRequest<SolarVariancePayload>(`/api/projects/${project.id}/solar/variance`)
      .then((res) => {
        if (active && res) setVariance(res);
      })
      .catch(() => {
        if (active) setVariance(null);
      });
    return () => {
      active = false;
    };
  }, [project.id, subView, sites.length, buildings.length]);

  // Excel import wizard state
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importPreview, setImportPreview] = useState<SolarExcelPreviewPayload | null>(null);
  const [importNotice, setImportNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pendingImportSiteId, setPendingImportSiteId] = useState<number | null>(null);

  // Site panel selector & Site Power / Common Profile state
  const [savingSitePanelId, setSavingSitePanelId] = useState<number | null>(null);
  const [profileSite, setProfileSite] = useState<ProjectSite | null>(null);
  const [entryModeModal, setEntryModeModal] = useState<{ site: ProjectSite | null } | null>(null);

  // Feasibility Report Word/PDF chooser modal
  const [showExportModal, setShowExportModal] = useState(false);
  const [clusteringSiteId, setClusteringSiteId] = useState<number | null>(null);

  // Modals / drawers
  const [editingBuilding, setEditingBuilding] = useState<{
    siteId: number;
    building: SolarBuilding | null;
    duplicateFrom?: SolarBuilding | null;
  } | null>(null);
  const [progressSite, setProgressSite] = useState<SolarSiteComputed | null>(null);
  const [layoutBuilding, setLayoutBuilding] = useState<SolarBuildingComputed | null>(null);
  const [selectedBuildingIds, setSelectedBuildingIds] = useState<number[]>([]);
  const [showBuildingDupModal, setShowBuildingDupModal] = useState(false);
  const [resolvingBuildingDups, setResolvingBuildingDups] = useState(false);

  const summary = useMemo(
    () =>
      aggregateSolarProject(
        sites,
        buildings,
        progressRows,
        project.solar_assumptions_json,
        project.solar_type
      ),
    [sites, buildings, progressRows, project.solar_assumptions_json, project.solar_type]
  );

  // Detect duplicate building names within the same site across saved Physical Survey buildings
  const liveBuildingDuplicates = useMemo(() => {
    const norm = (s: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const siteById = new Map(sites.map((s) => [s.id, s]));
    const groups = new Map<string, SolarBuilding[]>();
    for (const b of buildings) {
      const k = `${b.site_id}::${norm(b.building_name)}`;
      const list = groups.get(k);
      if (list) list.push(b);
      else groups.set(k, [b]);
    }
    const items: DuplicateCandidateItem[] = [];
    const pairById = new Map<string, { primary: SolarBuilding; dup: SolarBuilding }>();
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const primary = list[0];
      const siteObj = siteById.get(primary.site_id);
      const sName = siteObj?.site_name || `Site #${primary.site_id}`;
      const locLabel = [siteObj?.division, siteObj?.district].filter(Boolean).join(' / ');
      let pElec: Record<string, any> = {};
      try {
        pElec = JSON.parse(primary.electrical_json || '{}') || {};
      } catch {
        pElec = {};
      }
      for (let i = 1; i < list.length; i++) {
        const dup = list[i];
        let dElec: Record<string, any> = {};
        try {
          dElec = JSON.parse(dup.electrical_json || '{}') || {};
        } catch {
          dElec = {};
        }
        const diffs: DuplicateDiffItem[] = [];
        if (Math.round(Number(primary.total_usable_area_sqft || 0) * 100) !== Math.round(Number(dup.total_usable_area_sqft || 0) * 100)) {
          diffs.push({
            field: 'area',
            label: 'Usable Area (sq ft)',
            existingVal: formatBDNumber(Number(primary.total_usable_area_sqft || 0), 2),
            incomingVal: formatBDNumber(Number(dup.total_usable_area_sqft || 0), 2),
          });
        }
        if (String(primary.roof_blocks_json || '') !== String(dup.roof_blocks_json || '')) {
          diffs.push({
            field: 'roof_blocks',
            label: 'Roof Layout (N–S × E–W)',
            existingVal: `${primary.roof_blocks_json ? 'Configured' : 'Empty'}`,
            incomingVal: `${dup.roof_blocks_json ? 'Different dimensions' : 'Empty'}`,
          });
        }
        if (norm(primary.roof_type) !== norm(dup.roof_type)) {
          diffs.push({ field: 'roof_type', label: 'Roof Type', existingVal: primary.roof_type || '—', incomingVal: dup.roof_type || '—' });
        }
        if (norm(primary.gps_coords) !== norm(dup.gps_coords)) {
          diffs.push({ field: 'gps', label: 'GPS Coords', existingVal: primary.gps_coords || '—', incomingVal: dup.gps_coords || '—' });
        }
        if (norm(String(pElec.existing_mccb_text || '')) !== norm(String(dElec.existing_mccb_text || ''))) {
          diffs.push({
            field: 'mccb',
            label: 'Existing MCCB',
            existingVal: String(pElec.existing_mccb_text || '—'),
            incomingVal: String(dElec.existing_mccb_text || '—'),
          });
        }
        if (norm(String(pElec.existing_cable_text || '')) !== norm(String(dElec.existing_cable_text || ''))) {
          diffs.push({
            field: 'cable',
            label: 'Existing Cable',
            existingVal: String(pElec.existing_cable_text || '—'),
            incomingVal: String(dElec.existing_cable_text || '—'),
          });
        }
        if (norm(primary.remarks) !== norm(dup.remarks)) {
          diffs.push({ field: 'remarks', label: 'Remarks', existingVal: primary.remarks || '—', incomingVal: dup.remarks || '—' });
        }
        const id = `bld_dup_${primary.id}_${dup.id}`;
        const dupType = diffs.length === 0 ? 'exact' : 'diff';
        pairById.set(id, { primary, dup });
        items.push({
          id,
          title: dup.building_name,
          subtitle: `${locLabel ? `${locLabel} · ` : ''}Site: ${sName} · ${primary.building_code} vs ${dup.building_code}`,
          sourceLabel: 'Duplicate Building Name in Same Site',
          duplicateType: dupType,
          diffs,
          recommendedAction: dupType === 'exact' ? 'remove' : 'merge',
          allowKeepSeparate: true,
        });
      }
    }
    return { items, pairById };
  }, [buildings, sites]);

  const handleApplyBuildingDuplicateChoices = async (choices: Record<string, DuplicateResolutionAction>) => {
    setResolvingBuildingDups(true);
    setImportNotice(null);
    let resolvedCount = 0;
    try {
      for (const [id, act] of Object.entries(choices)) {
        if (act === 'keep_separate') continue;
        const pair = liveBuildingDuplicates.pairById.get(id);
        if (!pair) continue;
        await apiRequest(`/api/projects/${project.id}/solar-buildings/resolve-duplicate`, {
          method: 'POST',
          body: {
            keepId: pair.primary.id,
            removeIds: [pair.dup.id],
            mergeFromIds: act === 'merge' ? [pair.dup.id] : [],
          },
        });
        resolvedCount++;
      }
      setShowBuildingDupModal(false);
      await onRefresh();
      setImportNotice({
        ok: true,
        text:
          resolvedCount > 0
            ? `Resolved & cleaned ${resolvedCount} duplicate building entry(ies).`
            : 'Kept all building entries separate.',
      });
    } catch (err) {
      setImportNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to resolve duplicate buildings.',
      });
    } finally {
      setResolvingBuildingDups(false);
    }
  };

  const presetComparisons = useMemo(() => {
    const allBlocks = summary.buildings.flatMap((b) => b.roofBlocks);
    return comparePanelPresets(allBlocks, summary.assumptions);
  }, [summary.buildings, summary.assumptions]);

  const handleUpdateSitePanel = async (siteId: number, panelCode: string) => {
    setSavingSitePanelId(siteId);
    setImportNotice(null);
    try {
      const selected = panelCode ? solarPanels.find((p) => p.code === panelCode) : null;
      const panel_config = selected
        ? {
            panel_code: selected.code,
            panel_brand: selected.brand,
            panel_model: selected.model,
            panel_label: selected.label,
            panel_watt: selected.watt,
            panel_length_ft: selected.length_ft,
            panel_width_in: selected.width_in,
            joint_gap_in: selected.joint_gap_in,
          }
        : {};
      await apiRequest(`/api/projects/${project.id}/sites/${siteId}`, {
        method: 'PUT',
        body: { panel_config },
      });
      await onRefresh();
      setImportNotice({
        ok: true,
        text: selected
          ? `Site panel updated to ${selected.brand} ${selected.model} (${selected.watt}W). All buildings in this site recalculated.`
          : `Site reset to use Project default panel (${summary.assumptions.panel_watt}W).`,
      });
    } catch (err) {
      setImportNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update site panel.',
      });
    } finally {
      setSavingSitePanelId(null);
    }
  };

  // Pre-entry duplicate handler replaces the old post-save "Copy Design" popup

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingExcel(true);
    setImportNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/api/projects/${project.id}/solar/import-excel/preview`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not read Excel file.');
      setImportPreview(json as SolarExcelPreviewPayload);
    } catch (err) {
      setImportNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Excel preview failed.',
      });
    } finally {
      setImportingExcel(false);
    }
  };

  const handleSaveAssumptions = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAssump(true);
    try {
      await apiRequest(`/api/projects/${project.id}/solar-assumptions`, {
        method: 'PUT',
        body: { assumptions: assumpForm, report_ref: reportRef },
      });
      await onRefresh();
      setShowAssumptions(false);
    } finally {
      setSavingAssump(false);
    }
  };

  const handleQuickToggleReportFlag = async (flag: 'battery' | 'capex') => {
    setTogglingFlag(flag);
    try {
      const current = parseSolarAssumptions(project.solar_assumptions_json);
      const next: SolarAssumptions = {
        ...current,
        include_battery_in_report:
          flag === 'battery' ? !(current.include_battery_in_report === true) : current.include_battery_in_report === true,
        include_capex_in_report:
          flag === 'capex' ? !(current.include_capex_in_report === true) : current.include_capex_in_report === true,
      };
      await apiRequest(`/api/projects/${project.id}/solar-assumptions`, {
        method: 'PUT',
        body: { assumptions: next, report_ref: project.report_ref || '' },
      });
      setAssumpForm(next);
      await onRefresh();
    } finally {
      setTogglingFlag(null);
    }
  };

  const handleCheckPolicyOnline = async () => {
    setCheckingPolicy(true);
    setPolicyNotice(null);
    try {
      const res = await apiRequest<{
        updated: boolean;
        status: string;
        message: string;
      }>('/api/solar-policy/check-online', { method: 'POST' });
      await onRefresh();
      setPolicyNotice({
        ok: res.status !== 'error',
        text: res.message || (res.updated ? 'Policy updated from online sources.' : 'Policy is up to date.'),
      });
    } catch (err) {
      setPolicyNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Online policy check failed.',
      });
    } finally {
      setCheckingPolicy(false);
    }
  };

  const handleToggleAutoCheck = async (enabled: boolean) => {
    setSavingAutoCheck(true);
    try {
      await apiRequest('/api/solar-policy', {
        method: 'PUT',
        body: { auto_check_enabled: enabled ? 1 : 0 },
      });
      await onRefresh();
    } finally {
      setSavingAutoCheck(false);
    }
  };

  const policyPoints = useMemo<string[]>(() => {
    try {
      const arr = JSON.parse(solarPolicy?.summary_points_json || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }, [solarPolicy?.summary_points_json]);

  const policySources = useMemo<Array<{ title: string; url: string }>>(() => {
    try {
      const arr = JSON.parse(solarPolicy?.sources_json || '[]');
      return Array.isArray(arr) ? arr.filter((s) => s && typeof s.url === 'string') : [];
    } catch {
      return [];
    }
  }, [solarPolicy?.sources_json]);

  const applyCatalogPanelToAssumptions = (code: string) => {
    const p = solarPanels.find((x) => x.code === code);
    if (!p) return;
    setAssumpForm((prev) => ({
      ...prev,
      panel_code: p.code,
      panel_brand: p.brand,
      panel_model: p.model,
      panel_label: p.label,
      panel_watt: p.watt,
      panel_length_ft: p.length_ft,
      panel_width_in: p.width_in,
      joint_gap_in: p.joint_gap_in,
    }));
  };

  const handleAddCustomPanel = async () => {
    setPanelMsg('');
    const brand = customPanelForm.brand.trim();
    const model = customPanelForm.model.trim();
    const watt = Number(customPanelForm.watt);
    const length_mm = Number(customPanelForm.length_mm);
    const width_mm = Number(customPanelForm.width_mm);
    if (!brand || !model || !(watt > 0) || !(length_mm > 0) || !(width_mm > 0)) {
      setPanelMsg('Enter brand, model, watt, length (mm) and width (mm).');
      return;
    }
    setAddingPanel(true);
    try {
      const res = await apiRequest<{ ok: boolean; panel: SolarPanelCatalogItem }>('/api/solar-panels', {
        method: 'POST',
        body: {
          brand,
          model,
          watt,
          length_mm,
          width_mm,
          joint_gap_in: Number(customPanelForm.joint_gap_in) || 0,
        },
      });
      if (res?.panel) {
        setAssumpForm((prev) => ({
          ...prev,
          panel_code: res.panel.code,
          panel_brand: res.panel.brand,
          panel_model: res.panel.model,
          panel_label: res.panel.label,
          panel_watt: res.panel.watt,
          panel_length_ft: res.panel.length_ft,
          panel_width_in: res.panel.width_in,
          joint_gap_in: res.panel.joint_gap_in,
        }));
      }
      setCustomPanelForm({ brand: '', model: '', watt: '', length_mm: '', width_mm: '', joint_gap_in: '0.79' });
      setShowAddPanel(false);
      await onRefresh();
    } catch (err) {
      setPanelMsg(err instanceof Error ? err.message : 'Failed to save custom panel.');
    } finally {
      setAddingPanel(false);
    }
  };

  const handleCalibrateModel = async (usable_pct?: number, sqft_per_kw_dc?: number) => {
    setCalibrating(true);
    setAuditNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; snapshot?: { usable_pct: number; packing_density_sqft: number } }>(
        `/api/projects/${project.id}/solar/calibrate`,
        {
          method: 'POST',
          body: { usable_pct, sqft_per_kw_dc },
        }
      );
      setAuditNotice({
        ok: true,
        text: res.snapshot
          ? `Assumptions calibrated to ${res.snapshot.usable_pct}% usable roof (${res.snapshot.packing_density_sqft} sq ft/kWp gross).`
          : 'Sizing assumptions calibrated from live survey data.',
      });
      await onRefresh();
      const refreshedVar = await apiRequest<SolarVariancePayload>(`/api/projects/${project.id}/solar/variance`);
      setVariance(refreshedVar);
    } catch (err) {
      setAuditNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to calibrate sizing assumptions.',
      });
    } finally {
      setCalibrating(false);
    }
  };

  const handleRunAiAudit = async () => {
    setRunningAiAudit(true);
    setAuditNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; audit: SolarAiAuditResult }>(
        `/api/projects/${project.id}/solar/ai-audit`,
        { method: 'POST' }
      );
      if (res?.audit) {
        setAiAudit(res.audit);
      }
      const refreshedVar = await apiRequest<SolarVariancePayload>(`/api/projects/${project.id}/solar/variance`);
      setVariance(refreshedVar);
    } catch (err) {
      setAuditNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'AI engineering audit failed.',
      });
    } finally {
      setRunningAiAudit(false);
    }
  };

  const feasibilityTone = (cat: string) => {
    if (cat === 'opex') return 'text-emerald-800';
    if (cat === 'opex_clustered') return 'text-blue-800';
    if (cat === 'capex') return 'text-amber-800';
    return 'text-slate-500';
  };

  const elecTone = (status: string) => {
    if (status === 'OK') return 'text-emerald-700 font-semibold';
    if (status === 'Verify') return 'text-amber-700 font-semibold';
    if (status === 'Update' || status === 'New') return 'text-red-700 font-semibold';
    return 'text-slate-400';
  };

  return (
    <div className="space-y-4">
      {/* Feasibility & Engineering Header + Exports + KPI Strip */}
      {(subView === 'feasibility' || subView === 'design') && (
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {forcedSubView ? 'Physical Survey, BOQ & Design' : 'Solar Feasibility & Engineering'} — {project.title}
            </h3>
            <p className="text-[11px] text-slate-500 font-mono-tabular">
              Panel: <strong className="text-slate-700">{summary.assumptions.panel_label || `${summary.assumptions.panel_watt}W`}</strong>
              {' · '}DC:AC {summary.assumptions.dc_ac_ratio}
              {' · '}{formatBDNumber(summary.assumptions.specific_yield)} kWh/kWp/yr
              {' · '}OPEX ≥ {summary.assumptions.opex_threshold_kwp} kWp
              {summary.areaFallbackBuildingsCount > 0 && (
                <span className="text-amber-700"> · {summary.areaFallbackBuildingsCount} area-fallback</span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={handleImportExcelFile}
            />
            <button
              type="button"
              disabled={importingExcel}
              onClick={() => setEntryModeModal({ site: null })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              title="Bulk survey entry: download Excel template, upload filled Excel/CSV, or upload handwritten form PDF/photo"
            >
              {importingExcel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {importingExcel ? 'Processing...' : 'Bulk Survey Entry'}
            </button>
            <a
              href={`/api/reports/solar/${project.id}/template-xlsx`}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              title="Download sample Excel import template"
            >
              Template
            </a>
            <a
              href={`/api/reports/solar/${project.id}/xlsx`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel (.xlsx)
            </a>
            <a
              href={`/api/reports/solar/${project.id}/boq-xlsx`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100"
              title="Download Auto-Generated Solar PV BOQ Excel with live =QTY*RATE formulas"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> BOQ (.xlsx)
            </a>
            <button
              type="button"
              onClick={() => setShowExportModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
              title={forcedSubView ? 'Export Design & Technical Report (Word / PDF)' : 'Export Feasibility Report — choose Word (.docx) or PDF (.pdf)'}
            >
              <Download className="h-3.5 w-3.5" /> {forcedSubView ? 'Design / Technical Report (Word / PDF)' : 'Feasibility Report (Word / PDF)'}
            </button>
            <a
              href={`/api/reports/solar/${project.id}/bundle-zip`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
              title="Download 1-Click ZIP bundle: Feasibility (PDF+Word+Excel), Auto BOQ, Survey Template, Site & Building PDFs + Linked Docs"
            >
              <FolderArchive className="h-3.5 w-3.5" /> ZIP Bundle
            </a>
            {summary.sites.length > 0 && (
              <a
                href={`/api/reports/solar/${project.id}/sites-all/pdf`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                title="Download all Site Progress & Maintenance sheets as one PDF book"
              >
                <Printer className="h-3.5 w-3.5" /> All Site Forms PDF
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setAssumpForm(parseSolarAssumptions(project.solar_assumptions_json));
                setReportRef(project.report_ref || '');
                setShowAssumptions(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              title="Configure physical survey assumptions, panel library & report reference"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Survey Assumptions</span>
            </button>
          </div>
        </div>

        {/* Report Section Toggles + Net Metering 2025 Status Bar + IEC Cable Table */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="font-semibold text-slate-600">Feasibility Report Sections:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 select-none">
              <input
                type="checkbox"
                checked={summary.assumptions.include_battery_in_report === true}
                disabled={togglingFlag !== null}
                onChange={() => handleQuickToggleReportFlag('battery')}
              />
              <span>
                Include Battery / EMS{' '}
                <span className="text-slate-400">
                  ({summary.assumptions.include_battery_in_report === true ? 'Shown' : 'Hidden'})
                </span>
              </span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 select-none">
              <input
                type="checkbox"
                checked={summary.assumptions.include_capex_in_report === true}
                disabled={togglingFlag !== null}
                onChange={() => handleQuickToggleReportFlag('capex')}
              />
              <span>
                Include CAPEX{' '}
                <span className="text-slate-400">
                  ({summary.assumptions.include_capex_in_report === true ? 'Shown' : 'Hidden'})
                </span>
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowCableTableModal(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
              title="View IEC 60364-5-52 Copper Cable Ampacity & Voltage Drop Reference Table"
            >
              <Cable className="h-3.5 w-3.5 text-slate-500" />
              IEC Cable Table
            </button>
            <button
              type="button"
              onClick={() => setShowPolicyModal(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50/70 px-2.5 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
              title="View Bangladesh Net Metering Guidelines & amendment history"
            >
              <Globe className="h-3.5 w-3.5 text-emerald-700" />
              {solarPolicy?.version || 'NEM-2025.12'} · {solarPolicy?.sanctioned_load_cap_pct ?? 100}% Cap
            </button>
            <button
              type="button"
              disabled={checkingPolicy}
              onClick={handleCheckPolicyOnline}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              title="Search online for Bangladesh Net Metering amendments and auto-update"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingPolicy ? 'animate-spin text-emerald-700' : 'text-slate-500'}`} />
              {checkingPolicy ? 'Checking...' : 'Check Updates'}
            </button>
          </div>
        </div>

        {policyNotice && (
          <div
            className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              policyNotice.ok
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            <span className="font-medium">{policyNotice.text}</span>
            <button type="button" onClick={() => setPolicyNotice(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {importNotice && (
          <div
            className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
              importNotice.ok
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            <span className="font-medium">{importNotice.text}</span>
            <button type="button" onClick={() => setImportNotice(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Clean Tabular KPI Metrics (Zero pill clutter) */}
        <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-4 lg:grid-cols-6 text-xs">
          <div>
            <div className="text-[11px] text-slate-500">Sites / Buildings</div>
            <div className="font-mono-tabular text-base font-semibold text-slate-900">
              {summary.totalSites} / {summary.totalBuildings}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Total Usable Area</div>
            <div className="font-mono-tabular text-base font-semibold text-slate-900">
              {formatBDNumber(summary.totalUsableAreaSqft, 0)} <span className="text-[10px] font-normal text-slate-500">sq ft</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Total DC / AC (Unified)</div>
            <div className="font-mono-tabular text-base font-semibold text-emerald-800">
              {formatBDNumber(summary.totalDcKwp, 1)} <span className="text-[11px] font-normal text-slate-600">/ {formatBDNumber(summary.totalAcKw, 0)}</span>
            </div>
            <div className="text-[10px] text-slate-400">
              kWp / kW · {formatBDNumber(summary.totalPanels)} pcs
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Year-1 Generation</div>
            <div className="font-mono-tabular text-base font-semibold text-slate-900">
              {formatBDNumber(summary.year1GenKwh / 1000, 1)} <span className="text-[10px] font-normal text-slate-500">MWh</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">CO₂ Offset (Yr-1)</div>
            <div className="font-mono-tabular text-base font-semibold text-slate-900">
              {formatBDNumber(summary.year1Co2Tonnes, 1)} <span className="text-[10px] font-normal text-slate-500">t</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">OPEX / Cluster / CAPEX</div>
            <div className="font-mono-tabular text-base font-semibold text-slate-900">
              <span className="text-emerald-700">{summary.opexSitesCount}</span>
              <span className="text-slate-300 mx-1">/</span>
              <span className="text-blue-700">{summary.clusteredSitesCount}</span>
              <span className="text-slate-300 mx-1">/</span>
              <span className="text-amber-700">{summary.capexSitesCount}</span>
            </div>
            <div className="text-[10px] text-slate-400">by site</div>
          </div>
        </div>

        {/* Physical Survey Engineering Assumptions POPUP MODAL */}
        {showAssumptions && (
          <SafeModalBackdrop
            open
            onClose={() => setShowAssumptions(false)}
            disabled={savingAssump}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          >
          <form
            onSubmit={handleSaveAssumptions}
            className="w-full max-w-3xl max-h-[88vh] overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl flex flex-col text-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 shrink-0">
              <div className="font-semibold text-sm text-slate-900">Physical Survey Engineering Assumptions &amp; Report Control</div>
              <button
                type="button"
                onClick={() => setShowAssumptions(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close"
                title="Close (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">Packing Density (sq ft/kWp)</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.packing_density_sqft}
                  onChange={(e) => setAssumpForm({ ...assumpForm, packing_density_sqft: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">DC:AC Ratio</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.dc_ac_ratio}
                  onChange={(e) => setAssumpForm({ ...assumpForm, dc_ac_ratio: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">Specific Yield (kWh/kWp/yr)</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.specific_yield}
                  onChange={(e) => setAssumpForm({ ...assumpForm, specific_yield: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">OPEX Threshold (kWp)</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.opex_threshold_kwp}
                  onChange={(e) => setAssumpForm({ ...assumpForm, opex_threshold_kwp: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">Degradation (%/yr)</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.degradation_pct}
                  onChange={(e) => setAssumpForm({ ...assumpForm, degradation_pct: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">Emission Factor (kg CO₂/kWh)</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.emission_factor}
                  onChange={(e) => setAssumpForm({ ...assumpForm, emission_factor: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">Panel Rating (W)</span>
                <input
                  type="number"
                  step="any"
                  value={assumpForm.panel_watt}
                  onChange={(e) => setAssumpForm({ ...assumpForm, panel_watt: Number(e.target.value) })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600">Report Ref.</span>
                <input
                  type="text"
                  value={reportRef}
                  onChange={(e) => setReportRef(e.target.value)}
                  placeholder="OM/PROJ/TFR/2026/01"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
            </div>

            {/* Selectable Solar Panel Library & Row-Gap Optimization */}
            <div className="border-t border-slate-200 pt-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">Project Solar Panel Library &amp; Row-Gap Optimization</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddPanel((v) => !v);
                    setPanelMsg('');
                  }}
                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                >
                  <Plus className="h-3 w-3" /> {showAddPanel ? 'Close Custom Panel' : 'Add Custom Panel'}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Select Datasheet Panel (Single Source for All Buildings)</span>
                  <select
                    value={assumpForm.panel_code || ''}
                    onChange={(e) => applyCatalogPanelToAssumptions(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="">-- Choose from Tier-1 Library / Custom --</option>
                    {solarPanels.map((p) => (
                      <option key={p.id} value={p.code}>
                        {p.brand} — {p.model} — {p.watt}W ({p.length_ft} ft × {p.width_in} in{p.is_default ? ' · Default' : ''})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap items-end gap-1 pb-0.5">
                  {SOLAR_PANEL_PRESETS.map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      onClick={() =>
                        setAssumpForm({
                          ...assumpForm,
                          panel_code: pr.id,
                          panel_label: pr.label,
                          panel_watt: pr.panel_watt,
                          panel_length_ft: pr.panel_length_ft,
                          panel_width_in: pr.panel_width_in,
                          joint_gap_in: pr.joint_gap_in,
                        })
                      }
                      className={`rounded border px-2 py-1 text-[11px] font-medium ${
                        assumpForm.panel_watt === pr.panel_watt &&
                        assumpForm.panel_length_ft === pr.panel_length_ft
                          ? 'border-emerald-700 bg-emerald-800 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
              </div>

              {showAddPanel && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-2">
                  <div className="text-[11px] font-semibold text-emerald-950">Add Custom Solar Panel to Library</div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                    <input
                      type="text"
                      placeholder="Brand (e.g., LONGi)"
                      value={customPanelForm.brand}
                      onChange={(e) => setCustomPanelForm({ ...customPanelForm, brand: e.target.value })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Model (e.g., Hi-MO 9)"
                      value={customPanelForm.model}
                      onChange={(e) => setCustomPanelForm({ ...customPanelForm, model: e.target.value })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    />
                    <input
                      type="number"
                      step="any"
                      placeholder="Watt (W)"
                      value={customPanelForm.watt}
                      onChange={(e) => setCustomPanelForm({ ...customPanelForm, watt: e.target.value })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                    />
                    <input
                      type="number"
                      step="any"
                      placeholder="Length (mm)"
                      value={customPanelForm.length_mm}
                      onChange={(e) => setCustomPanelForm({ ...customPanelForm, length_mm: e.target.value })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                    />
                    <input
                      type="number"
                      step="any"
                      placeholder="Width (mm)"
                      value={customPanelForm.width_mm}
                      onChange={(e) => setCustomPanelForm({ ...customPanelForm, width_mm: e.target.value })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                    />
                    <button
                      type="button"
                      disabled={addingPanel}
                      onClick={handleAddCustomPanel}
                      className="rounded bg-emerald-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                    >
                      {addingPanel ? 'Saving...' : 'Save Panel'}
                    </button>
                  </div>
                  {panelMsg && <div className="text-[11px] font-medium text-red-700">{panelMsg}</div>}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Length N-S (ft)</span>
                  <input
                    type="number"
                    step="any"
                    value={assumpForm.panel_length_ft}
                    onChange={(e) => setAssumpForm({ ...assumpForm, panel_length_ft: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Width E-W (in)</span>
                  <input
                    type="number"
                    step="any"
                    value={assumpForm.panel_width_in}
                    onChange={(e) => setAssumpForm({ ...assumpForm, panel_width_in: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Joint Gap (in)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={assumpForm.joint_gap_in ?? 0}
                    onChange={(e) => setAssumpForm({ ...assumpForm, joint_gap_in: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Row Gap (ft)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={assumpForm.row_gap_ft}
                    onChange={(e) => setAssumpForm({ ...assumpForm, row_gap_ft: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Row Gap (in)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={round2(assumpForm.row_gap_ft * 12)}
                    onChange={(e) => setAssumpForm({ ...assumpForm, row_gap_ft: round2(Number(e.target.value) / 12) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Max Shrink (in) · Safe ≤2</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={assumpForm.walkway_shrink_in}
                    onChange={(e) => setAssumpForm({ ...assumpForm, walkway_shrink_in: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
              </div>
            </div>

            {/* Inverter AC Cable Sizing (IEC 60364-5-52) Controls */}
            <div className="border-t border-slate-200 pt-2.5 space-y-2">
              <div className="font-semibold text-slate-700">Inverter AC Cable Sizing Standard (IEC 60364-5-52)</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Mode</span>
                  <select
                    value={assumpForm.cable_sizing_mode || 'iec'}
                    onChange={(e) => setAssumpForm({ ...assumpForm, cable_sizing_mode: e.target.value as 'iec' | 'legacy_excel' })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value="iec">IEC 60364-5-52</option>
                    <option value="legacy_excel">Legacy Excel</option>
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Insulation</span>
                  <select
                    value={assumpForm.cable_insulation || 'XLPE'}
                    onChange={(e) => setAssumpForm({ ...assumpForm, cable_insulation: e.target.value as 'XLPE' | 'PVC' })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value="XLPE">XLPE (90°C)</option>
                    <option value="PVC">PVC (70°C)</option>
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Install Method</span>
                  <select
                    value={assumpForm.cable_install_method || 'E'}
                    onChange={(e) => setAssumpForm({ ...assumpForm, cable_install_method: e.target.value as 'C' | 'E' })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value="E">Method E (Tray)</option>
                    <option value="C">Method C (Clip)</option>
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Ambient (°C)</span>
                  <input
                    type="number"
                    min="20"
                    max="60"
                    value={assumpForm.ambient_temp_c ?? 40}
                    onChange={(e) => setAssumpForm({ ...assumpForm, ambient_temp_c: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Grouping (k2)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.3"
                    max="1"
                    value={assumpForm.grouping_factor ?? 1.0}
                    onChange={(e) => setAssumpForm({ ...assumpForm, grouping_factor: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Route Len (m)</span>
                  <input
                    type="number"
                    min="1"
                    value={assumpForm.default_cable_length_m ?? 30}
                    onChange={(e) => setAssumpForm({ ...assumpForm, default_cable_length_m: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Max Vd (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="5"
                    value={assumpForm.max_voltage_drop_pct ?? 1.5}
                    onChange={(e) => setAssumpForm({ ...assumpForm, max_voltage_drop_pct: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-slate-600">Power Factor</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.7"
                    max="1"
                    value={assumpForm.pf}
                    onChange={(e) => setAssumpForm({ ...assumpForm, pf: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={assumpForm.include_battery_in_report === true}
                    onChange={(e) => setAssumpForm({ ...assumpForm, include_battery_in_report: e.target.checked })}
                  />
                  <span>Include Battery / EMS Sizing &amp; Incentive in reports (default OFF)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={assumpForm.include_capex_in_report === true}
                    onChange={(e) => setAssumpForm({ ...assumpForm, include_capex_in_report: e.target.checked })}
                  />
                  <span>Include CAPEX Comparison in reports (default OFF)</span>
                </label>
              </div>
            </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowAssumptions(false)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAssump}
                className="rounded-md bg-emerald-800 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                {savingAssump ? 'Saving...' : 'Save Assumptions'}
              </button>
            </div>
          </form>
          </SafeModalBackdrop>
        )}

        {/* Sub-view Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
            {(forcedSubView
              ? ([
                  { id: 'feasibility', label: `Buildings, BOQ & Design (${summary.totalBuildings})` },
                  { id: 'design', label: `Detailed Design & MCCB` },
                ] as const)
              : ([
                  { id: 'desk', label: 'Initial Study' },
                  { id: 'feasibility', label: `Physical Survey & BOQ (${summary.totalBuildings})` },
                  { id: 'design', label: `Detailed Design & MCCB` },
                  { id: 'progress', label: `Site Progress & O&M (${summary.totalSites})` },
                ] as const)
            ).map((tb) => (
              <button
                key={tb.id}
                type="button"
                onClick={() => setSubView(tb.id)}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                  subView === tb.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {summary.tinShedBuildings > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5" />
                {summary.tinShedBuildings} Tin-Shed conditional roof(s)
              </span>
            )}
            {onOpenVisitForms && (
              <button
                type="button"
                onClick={onOpenVisitForms}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100"
              >
                <ClipboardList className="h-3.5 w-3.5" /> Site Visit &amp; Field Forms
              </button>
            )}
          </div>
        </div>
      </div>
      )}

      {/* VIEW 0: INITIAL STUDY (GOOGLE EARTH OR PHYSICAL-FIRST VISIT) */}
      {subView === 'desk' && (
        <SolarDeskFeasibilityPanel
          project={project}
          onRefreshParent={onRefresh}
          onPipelineChanged={onPipelineChanged}
          onJumpToVisitForm={onJumpToVisitForm}
          onRequirePassword={onRequirePassword}
        />
      )}

      {/* VIEW 1: BUILDINGS & FEASIBILITY (Site → Building Hierarchy, NO N-S / E-W) */}
      {subView === 'feasibility' && (
        <div className="space-y-3">
          {/* Single-Source Site Management Notice (no redundant upload forms here) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-700">
            <div className="flex items-center gap-2">
              {siteLock.lockReason === 'upcoming_desk_mandatory' || siteLock.lockReason === 'site_list_fixed' ? (
                <Lock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              )}
              <span>
                {siteLock.lockReason === 'upcoming_desk_mandatory' ? (
                  <>Sites for upcoming projects are uploaded once in <strong>Initial Study</strong>. CAPEX Suggested rows stay out of the OPEX survey queue.</>
                ) : siteLock.lockReason === 'desk_linked' ? (
                  <>Sites are synced directly from <strong>Initial Study</strong>. Record building roof measurements below or via <strong>Site Visit &amp; Forms</strong>.</>
                ) : (
                  <>Ongoing project site list is managed once in <strong>Overview &amp; Sites</strong>. Record building roof data below.</>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {liveBuildingDuplicates.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowBuildingDupModal(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 font-semibold text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                >
                  <GitMerge className="h-3.5 w-3.5" /> Duplicates ({liveBuildingDuplicates.items.length})
                </button>
              )}
              {selectedBuildingIds.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onRequirePassword(
                        'delete',
                        `Bulk delete ${selectedBuildingIds.length} selected building(s)`,
                        async (password) => {
                          await apiRequest(`/api/projects/${project.id}/solar-buildings/bulk-delete`, {
                            method: 'POST',
                            body: { password, buildingIds: selectedBuildingIds },
                          });
                          setSelectedBuildingIds([]);
                          await onRefresh();
                        }
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedBuildingIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedBuildingIds([])}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-600 hover:bg-slate-100"
                  >
                    Clear
                  </button>
                </>
              )}
              {(siteLock.lockReason === 'upcoming_desk_mandatory' || siteLock.lockReason === 'desk_linked') && (
                <button
                  type="button"
                  onClick={() => (onOpenDeskFeasibility ? onOpenDeskFeasibility() : setSubView('desk'))}
                  className="rounded-lg border border-blue-300 bg-white px-2.5 py-1 font-semibold text-blue-900 hover:bg-blue-50 whitespace-nowrap"
                >
                  Open Initial Study
                </button>
              )}
              {siteLock.lockReason !== 'upcoming_desk_mandatory' && siteLock.lockReason !== 'desk_linked' && onOpenOverview && (
                <button
                  type="button"
                  onClick={onOpenOverview}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  Manage Sites in Overview
                </button>
              )}
            </div>
          </div>

          {/* Initial-vs-Actual Variance, 100% Calibration & Gemini AI Engineering Audit */}
          {variance && (variance.activeRowsCount > 0 || variance.overallActualDcKw > 0) && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">
                    Initial Study vs. Actual Survey Variance &amp; AI Engineering Audit
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Tracks estimation learning accuracy, calibrates roof sizing assumptions, and detects deviations or compliance gaps.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {variance.calibratedSuggestion && !variance.is100PctVerified && (
                    <button
                      type="button"
                      disabled={calibrating}
                      onClick={() =>
                        handleCalibrateModel(
                          variance.calibratedSuggestion?.usable_pct,
                          variance.calibratedSuggestion?.sqft_per_kw_dc
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60 whitespace-nowrap"
                    >
                      {calibrating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      Apply Calibrated Assumptions
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={runningAiAudit}
                    onClick={handleRunAiAudit}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    {runningAiAudit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    Run Gemini AI Audit
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 border-t border-slate-100 pt-3 font-mono-tabular">
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500">Initial Baseline</div>
                  <div className="text-sm font-semibold text-slate-900">
                    {formatBDNumber(variance.baselineTotalDcKw, 1)} kWp
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500">Live Survey DC</div>
                  <div className="text-sm font-semibold text-emerald-800">
                    {formatBDNumber(variance.overallActualDcKw, 1)} kWp
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500">Variance</div>
                  <div
                    className={`text-sm font-semibold ${
                      Math.abs(variance.variancePct) <= 5
                        ? 'text-emerald-700'
                        : Math.abs(variance.variancePct) <= 15
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }`}
                  >
                    {variance.variancePct > 0 ? '+' : ''}
                    {variance.variancePct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500">Model Accuracy</div>
                  <div
                    className={`text-sm font-semibold ${
                      variance.is100PctVerified ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {variance.accuracyPct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500">Matched / CAPEX Hold</div>
                  <div className="text-sm font-semibold text-slate-900">
                    {variance.matchedCount}/{variance.activeRowsCount} · {variance.excludedCount}
                  </div>
                </div>
              </div>

              {variance.is100PctVerified && (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  100% Model Accuracy Verified — Initial Study assumptions align accurately with live physical survey data.
                </div>
              )}

              {auditNotice && (
                <div
                  className={`rounded-lg border px-3 py-1.5 text-xs ${
                    auditNotice.ok
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-rose-300 bg-rose-50 text-rose-900'
                  }`}
                >
                  {auditNotice.text}
                </div>
              )}

              {aiAudit && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      AI Audit Status: {aiAudit.overallStatus}
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-700">
                      Learning Score: {aiAudit.learningScorePct}%
                    </span>
                  </div>
                  <p className="text-slate-700">{aiAudit.summary}</p>
                  {aiAudit.findings.length > 0 && (
                    <div className="divide-y divide-slate-200 border-t border-slate-200 pt-1">
                      {aiAudit.findings.map((f, idx) => (
                        <div key={idx} className="py-1.5 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <span
                              className={`font-semibold mr-1.5 ${
                                f.severity === 'critical'
                                  ? 'text-rose-800'
                                  : f.severity === 'warning'
                                    ? 'text-amber-800'
                                    : 'text-blue-800'
                              }`}
                            >
                              [{f.severity.toUpperCase()}]
                            </span>
                            <span className="font-semibold text-slate-900">{f.title}:</span>{' '}
                            <span className="text-slate-700">{f.detail}</span>
                            {f.action && (
                              <span className="ml-1 text-slate-500">Action: {f.action}</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {(aiAudit.suggestedUsablePct || aiAudit.suggestedSqftPerKwDc) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
                      <span className="font-mono-tabular text-[11px] text-slate-600">
                        AI Suggestion: {aiAudit.suggestedUsablePct ?? variance.calibratedSuggestion?.usable_pct ?? '—'}% usable
                        {' · '}
                        {aiAudit.suggestedSqftPerKwDc ?? variance.calibratedSuggestion?.sqft_per_kw_dc ?? '—'} sq ft/kW DC
                      </span>
                      <button
                        type="button"
                        disabled={calibrating}
                        onClick={() =>
                          handleCalibrateModel(aiAudit.suggestedUsablePct, aiAudit.suggestedSqftPerKwDc)
                        }
                        className="rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-50"
                      >
                        Apply AI Calibration
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {summary.sites.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              {siteLock.lockReason === 'upcoming_desk_mandatory' || siteLock.lockReason === 'desk_linked'
                ? 'No promoted sites yet. Complete and close Initial Study to sync feasible sites here.'
                : 'No sites uploaded yet. Upload your site list once in Overview & Sites to begin building-level survey.'}
            </div>
          ) : (
            summary.sites.map((s) => (
              <div key={s.site.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-mono-tabular text-xs font-semibold text-slate-500">
                        {s.site.site_code}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">{s.site.site_name}</span>
                      <span className="text-[11px] text-slate-500">{s.division}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 font-mono-tabular">
                      Total Usable: <strong className="text-slate-900">{formatBDNumber(s.totalUsableAreaSqft, 2)} sq ft</strong>
                      {' · '}Panels: <strong className="text-slate-900">{formatBDNumber(s.totalPanels)}</strong>
                      {' · '}DC: <strong className="text-emerald-800">{formatBDNumber(s.dcKwp, 2)} kWp</strong>
                      {' · '}AC: <strong className="text-slate-900">{formatBDNumber(s.acKw, 0)} kW</strong>
                      {' · '}
                      <span className={`font-sans font-semibold ${feasibilityTone(s.siteFeasibilityCategory)}`}>
                        {s.siteFeasibilityLabel}
                      </span>
                      {summary.assumptions.include_battery_in_report === true && s.emsSizing.units > 0 && (
                        <span className="font-sans text-slate-500"> · EMS: {s.emsSizing.label}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                      <span className="font-mono-tabular">
                        Bldgs: <strong className="text-slate-900">{s.buildings.length}</strong>
                        {' · '}Feasible: <strong className="text-emerald-700">{s.feasibleCount}</strong>
                        {' · '}CAPEX Suggested: <strong className={s.notFeasibleCount > 0 ? 'text-amber-700' : 'text-slate-700'}>{s.notFeasibleCount}</strong>
                        {s.conditionalCount > 0 && (
                          <>
                            {' · '}Tin-Shed: <strong className="text-amber-700">{s.conditionalCount}</strong>
                          </>
                        )}
                      </span>
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                        <span>Panel:</span>
                        <select
                          value={s.panelConfig?.panel_code || ''}
                          disabled={savingSitePanelId === s.site.id}
                          onChange={(e) => handleUpdateSitePanel(s.site.id, e.target.value)}
                          className="max-w-[210px] rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-800 disabled:opacity-60"
                          title="Override solar panel model specifically for this site"
                        >
                          <option value="">
                            Project Default ({summary.assumptions.panel_watt}W)
                          </option>
                          {solarPanels.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.brand} {p.model} ({p.watt}W)
                            </option>
                          ))}
                        </select>
                        {s.hasCustomPanel && (
                          <span className="text-[10px] font-semibold text-emerald-700">Site Override</span>
                        )}
                      </label>
                    </div>
                    {(s.notFeasibleCount > 0 || s.conditionalCount > 0) && s.notFeasibleReasonsSummary && (
                      <div className="text-[10.5px] text-amber-800">
                        Summary: {s.notFeasibleReasonsSummary}
                      </div>
                    )}
                    {(() => {
                      const sp = parseSiteCommonProfile(s.site.site_common_profile_json, s.site);
                      const subKva = getSiteSubstationTotalKva(sp);
                      const parts: string[] = [];
                      if (sp.substations.length > 0) {
                        parts.push(`${sp.substations.length} Sub${subKva > 0 ? ` (${formatBDNumber(subKva, 0)} kVA)` : ''}`);
                      }
                      if (sp.generators.length > 0) {
                        parts.push(`${sp.generators.length} Gen`);
                      }
                      if (sp.merged_sanctioned_load_kw) {
                        parts.push(`Sanctioned: ${sp.merged_sanctioned_load_kw} kW`);
                      }
                      if (sp.contacts.length > 0) {
                        parts.push(`${sp.contacts.length} Contact${sp.contacts.length > 1 ? 's' : ''}`);
                      }
                      if (parts.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-indigo-800">
                          <Zap className="h-3 w-3 shrink-0 text-indigo-600" />
                          <span>{parts.join(' · ')}</span>
                        </div>
                      );
                    })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setProfileSite(s.site)}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100"
                      title="Configure Site Common Info (Date, Multiple Contacts, Merged Sanctioned Load, Substations & Shared Generators)"
                    >
                      <Zap className="h-3 w-3" /> Power &amp; Common
                    </button>
                    <a
                      href={`/api/reports/solar/${project.id}/site/${s.site.id}/pdf`}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                      title="Download combined Site Summary & Progress PDF (counts only, no individual building names)"
                    >
                      <Printer className="h-3.5 w-3.5" /> Site PDF
                    </a>
                    {s.buildings.length > 0 && (
                      <a
                        href={`/api/reports/solar/${project.id}/site/${s.site.id}/survey-forms-pdf`}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100"
                        title={`1-Click download ALL ${s.buildings.length} building Solar Survey Forms for this site in one PDF (each building separate page)`}
                      >
                        <FileText className="h-3.5 w-3.5" /> All Surveys PDF
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setProgressSite(s)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ClipboardList className="h-3.5 w-3.5" />
                      Progress ({s.completedStagesCount}/5)
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryModeModal({ site: s.site })}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-900"
                      title="Choose Single Site Survey Form (manual or Photo/PDF OCR) or Bulk Excel / Multi-Form Photo & PDF OCR"
                    >
                      <Plus className="h-3.5 w-3.5" /> Survey Entry
                    </button>
                  </div>
                </div>

                {(() => {
                  const opexThresh = summary.assumptions.opex_threshold_kwp || 20;
                  const smallUnclustered = s.buildings.filter(
                    (b) =>
                      b.dcKwp > 0 &&
                      b.dcKwp < opexThresh &&
                      !b.building.manual_opex_override &&
                      !(b.building.cluster_group || '').trim()
                  );
                  const combinedSmallDc = round2(smallUnclustered.reduce((sum, b) => sum + b.dcKwp, 0));
                  if (smallUnclustered.length < 2 || combinedSmallDc < opexThresh) return null;
                  const isBusy = clusteringSiteId === s.site.id;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/80 px-4 py-2 text-[11px] text-amber-950">
                      <div className="flex items-center gap-1.5">
                        <Layers className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>
                          <strong>Auto-Cluster Suggestion:</strong> {smallUnclustered.length} small buildings (&lt;{opexThresh} kWp each) combine to{' '}
                          <strong className="font-mono-tabular">{formatBDNumber(combinedSmallDc, 2)} kWp DC</strong> — eligible for{' '}
                          <strong>OPEX (Clustered)</strong>.
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setClusteringSiteId(s.site.id);
                          try {
                            const res = await apiRequest<{ ok: boolean; updatedCount: number; combinedDcKwp: number; clusterName: string }>(
                              `/api/projects/${project.id}/sites/${s.site.id}/apply-cluster`,
                              {
                                method: 'POST',
                                body: {
                                  buildingIds: smallUnclustered.map((b) => b.building.id),
                                  clusterName: `${s.site.site_code || s.site.site_name} Cluster`,
                                },
                              }
                            );
                            await onRefresh();
                            setImportNotice({
                              ok: true,
                              text: `Clustered ${res.updatedCount} buildings (${formatBDNumber(res.combinedDcKwp, 2)} kWp DC) into "${res.clusterName}" as OPEX Feasible.`,
                            });
                          } catch (err) {
                            setImportNotice({
                              ok: false,
                              text: err instanceof Error ? err.message : 'Failed to apply cluster.',
                            });
                          } finally {
                            setClusteringSiteId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Layers className="h-3 w-3" />}
                        Cluster &amp; Mark OPEX
                      </button>
                    </div>
                  );
                })()}

                {s.buildings.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-slate-500">
                    No buildings surveyed under this site yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {s.buildings.map((b) => (
                      <div
                        key={b.building.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs hover:bg-slate-50/50"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <input
                              type="checkbox"
                              checked={selectedBuildingIds.includes(b.building.id)}
                              onChange={() =>
                                setSelectedBuildingIds((prev) =>
                                  prev.includes(b.building.id)
                                    ? prev.filter((id) => id !== b.building.id)
                                    : [...prev, b.building.id]
                                )
                              }
                              title="Select building for bulk delete"
                              className="cursor-pointer shrink-0"
                            />
                            <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            <span className="font-semibold text-slate-900">{b.building.building_name}</span>
                            <span className="text-[11px] text-slate-500">
                              {b.building.roof_type} · {b.roofBlocks.length} block(s) · {b.building.revision_status}
                            </span>
                            {b.building.same_design_group && (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800 border border-indigo-200">
                                Ref: {b.building.same_design_group}
                              </span>
                            )}
                            {(() => {
                              const sp = parseSiteCommonProfile(s.site.site_common_profile_json, s.site);
                              const sub = b.building.assigned_substation_id
                                ? sp.substations.find((x) => x.id === b.building.assigned_substation_id)
                                : undefined;
                              const genCount = parseGeneratorIds(b.building.assigned_generator_ids_json).filter((id) =>
                                sp.generators.some((g) => g.id === id)
                              ).length;
                              if (!sub && genCount === 0) return null;
                              return (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 border border-slate-200">
                                  {[sub ? `${sub.label}${sub.kva ? ` (${sub.kva}kVA)` : ''}` : '', genCount > 0 ? `${genCount} Gen` : '']
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              );
                            })()}
                            {b.building.data_status !== 'Measured' && (
                              <span className="text-[10px] font-medium text-slate-500">
                                ({b.building.data_status})
                              </span>
                            )}
                          </div>
                          <div className="pl-5 text-[11px] text-slate-600">
                            <span className="font-mono-tabular font-semibold text-slate-900">
                              {formatBDNumber(b.totalUsableAreaSqft, 2)} sq ft
                            </span>
                            {b.totalPanels > 0 && (
                              <>
                                {' · '}
                                <span className="font-mono-tabular text-slate-800 font-medium">
                                  {formatBDNumber(b.totalPanels)} × {b.effectiveAssumptions.panel_watt}W
                                </span>
                              </>
                            )}
                            {' · '}
                            <span className="font-mono-tabular text-emerald-800 font-semibold">
                              {b.dcKwp.toFixed(2)} kWp DC
                            </span>
                            {' / '}
                            <span className="font-mono-tabular">{b.acKw} kW AC</span>
                            {b.capacityBasis === 'area_fallback' && b.dcKwp > 0 && (
                              <span className="ml-1 text-[10px] text-amber-700">(Area fallback)</span>
                            )}
                            {' · '}
                            <span className={`font-medium ${feasibilityTone(b.feasibilityCategory)}`}>
                              {b.feasibilityLabel}
                            </span>
                          </div>
                          {b.isTinShed && (
                            <div className="pl-5 flex items-center gap-1 text-[11px] font-medium text-amber-800">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              {b.tinShedWarning}
                            </div>
                          )}
                          {b.building.override_note && (
                            <div className="pl-5 text-[11px] text-blue-800">
                              Cluster note: {b.building.override_note}
                            </div>
                          )}
                          {b.building.revision_note && b.building.revision_note.includes('Pending survey items:') && (
                            <div className="pl-5 flex items-center gap-1 text-[11px] font-medium text-amber-800">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              {b.building.revision_note.split('Pending survey items:')[1]?.trim()
                                ? `Pending survey: ${b.building.revision_note.split('Pending survey items:')[1].trim()}`
                                : 'Pending survey items — open Edit / Revise to complete'}
                            </div>
                          )}
                          {(b.contacts.length > 0 || b.building.surveyor_name || b.hasCustomPanel || b.hasRowGapOptimization) && (
                            <div className="pl-5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                              {b.contacts.length > 0 && (
                                <span>
                                  Contact: {b.contacts[0].name || b.contacts[0].mobile}
                                  {b.contacts.length > 1 ? ` (+${b.contacts.length - 1})` : ''}
                                </span>
                              )}
                              {b.building.surveyor_name && (
                                <span>
                                  Surveyor: {b.building.surveyor_name}
                                  {b.surveyorTeam.length > 0 ? ` (+${b.surveyorTeam.length} team)` : ''}
                                </span>
                              )}
                              {b.hasCustomPanel && (
                                <span className="font-mono-tabular text-emerald-700">
                                  Custom panel: {b.effectiveAssumptions.panel_watt}W
                                </span>
                              )}
                              {b.hasRowGapOptimization && (
                                <span
                                  className={`font-medium ${
                                    b.hasApprovalRequiredOptimization ? 'text-red-700' : 'text-amber-800'
                                  }`}
                                >
                                  {b.hasApprovalRequiredOptimization
                                    ? `Approval req. (>2 in) · ${b.rowGapNotes.length}`
                                    : `Row-gap optimized (≤2 in safe) · ${b.rowGapNotes.length}`}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <a
                            href={`/api/reports/solar/${project.id}/building/${b.building.id}/pdf`}
                            className="inline-flex items-center gap-1 rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-900 hover:bg-blue-100"
                            title="Print Building Solar Survey Form PDF (with 2D panel sketch)"
                          >
                            <FileText className="h-3 w-3" /> Form PDF
                          </a>
                          <button
                            type="button"
                            onClick={() => setLayoutBuilding(b)}
                            disabled={b.totalPanels === 0}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            title="Open preliminary 2D panel-wise layout"
                          >
                            <LayoutGrid className="h-3 w-3" /> 2D
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingBuilding({
                                siteId: s.site.id,
                                building: null,
                                duplicateFrom: b.building,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-900 hover:bg-indigo-100"
                            title="Open a new building form pre-filled from this building — edit only what differs (MCCB/Cable/Obstacles) and save"
                          >
                            <Copy className="h-3 w-3" /> Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingBuilding({ siteId: s.site.id, building: b.building, duplicateFrom: null })
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3 w-3" /> Edit / Revise
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onRequirePassword(
                                'delete',
                                `Delete building "${b.building.building_name}"`,
                                async (password) => {
                                  await apiRequest(
                                    `/api/projects/${project.id}/solar-buildings/${b.building.id}`,
                                    { method: 'DELETE', body: { password } }
                                  );
                                  await onRefresh();
                                }
                              )
                            }
                            className="p-1.5 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* VIEW 2: DETAILED DESIGN & MCCB / CABLE CHECK (Shows N-S / E-W Blocks) */}
      {subView === 'design' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs">
            <span className="font-semibold text-slate-800">
              Detailed Design — Roof Dimensions, Panels, MCCB &amp; Cable Check
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-500">
              Default {summary.assumptions.panel_watt}W (Gap {summary.assumptions.row_gap_ft}ft, Safe ≤2in / Max {summary.assumptions.walkway_shrink_in}in) · Panels: {formatBDNumber(summary.totalPanels)}
              {' · '}Action MCCB: {summary.mccbActionCount} · Cable: {summary.cableActionCount}
            </span>
          </div>

          {summary.buildings.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-slate-100 bg-emerald-50/40 px-4 py-2 text-[11px]">
              <span className="font-semibold text-slate-700">Panel Comparison (all blocks):</span>
              {presetComparisons.map((c) => (
                <span key={c.preset.id} className="font-mono-tabular text-slate-700">
                  <strong className={c.preset.panel_watt === summary.assumptions.panel_watt ? 'text-emerald-800' : 'text-slate-900'}>
                    {c.preset.panel_watt}W:
                  </strong>{' '}
                  {formatBDNumber(c.panels)} pcs ({c.kwp.toFixed(1)} kWp)
                </span>
              ))}
            </div>
          )}

          {summary.buildings.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">No buildings recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2">Site / Building</th>
                    <th className="px-3 py-2">Roof Blocks (N-S × E-W ft) &amp; Optimization</th>
                    <th className="px-2 py-2 text-right">Area (sq ft)</th>
                    <th className="px-2 py-2 text-right">Panels / Util</th>
                    <th className="px-2 py-2 text-right">Ib / Id (A)</th>
                    <th className="px-2 py-2">MCCB</th>
                    <th className="px-2 py-2">Inverter Cable (Iz · Load · Vd%)</th>
                    <th className="px-2 py-2 text-right">2D</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {summary.buildings.map((b) => (
                    <tr key={b.building.id} className="hover:bg-slate-50/60 align-top">
                      <td className="px-3 py-2 font-sans">
                        <div className="font-semibold text-slate-900">{b.building.building_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {b.siteCode} · {b.siteName}
                          {b.hasCustomPanel ? ` · ${b.effectiveAssumptions.panel_watt}W custom` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-700 space-y-0.5">
                        {b.blockBreakdowns.map((bb, i) => (
                          <div key={bb.block.id || i}>
                            <span>
                              {bb.block.label}: {bb.block.ns_ft ?? '-'}×{bb.block.ew_ft ?? '-'} ft ({formatBDNumber(bb.block.area_sqft, 0)})
                            </span>
                            {bb.optimized && bb.optimizationNote && (
                              <div
                                className={`font-sans text-[10.5px] font-medium ${
                                  bb.requiresApproval ? 'text-red-700' : 'text-amber-800'
                                }`}
                              >
                                {bb.optimizationNote}
                              </div>
                            )}
                          </div>
                        ))}
                      </td>
                      <td className="px-2 py-2 text-right font-semibold">{formatBDNumber(b.totalUsableAreaSqft, 2)}</td>
                      <td className="px-2 py-2 text-right">
                        {b.totalPanels > 0 ? (
                          <div>
                            <strong>{formatBDNumber(b.totalPanels)}</strong>
                            <div className="text-[10px] text-slate-400">
                              {b.effectiveAssumptions.panel_watt}W · {b.areaUtilizationPct}%
                            </div>
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-2 py-2 text-right text-[11px]">
                        <div className="font-semibold text-slate-900">{b.electricalCheck.fullLoadCurrentA.toFixed(1)}</div>
                        <div className="text-[10px] text-slate-500">Id {b.electricalCheck.designCurrentA.toFixed(1)}</div>
                      </td>
                      <td className="px-2 py-2 font-sans text-[11px]">
                        <span className={elecTone(b.electricalCheck.mccbStatus)}>{b.electricalCheck.mccbStatus}</span>
                        <span className="text-slate-500">
                          {' '}({b.electricalCheck.existingMccbDisplay}
                          {b.electricalCheck.recommendedMccbA ? ` → ${b.electricalCheck.recommendedMccbA}A` : ''})
                        </span>
                      </td>
                      <td className="px-2 py-2 font-sans text-[11px] space-y-0.5">
                        <div>
                          <span className={elecTone(b.electricalCheck.cableStatus)}>{b.electricalCheck.cableStatus}</span>
                          <span className="font-mono-tabular font-semibold text-slate-900 ml-1">
                            {b.electricalCheck.recommendedCableLabel || `${b.electricalCheck.requiredCableRm} RM`}
                          </span>
                          <span className="text-slate-500"> (ext: {b.electricalCheck.existingCableDisplay})</span>
                        </div>
                        <div className="font-mono-tabular text-[10px] text-slate-500">
                          Iz {b.electricalCheck.cableDeratedAmpacityA.toFixed(0)}A · Load {b.electricalCheck.cableLoadUtilizationPct}% ·{' '}
                          <span className={b.electricalCheck.voltageDropPct > (summary.assumptions.max_voltage_drop_pct ?? 1.5) ? 'text-red-700 font-semibold' : 'text-emerald-700'}>
                            Vd {b.electricalCheck.voltageDropPct.toFixed(2)}%
                          </span>
                          {b.electricalCheck.upsizedForVoltageDrop && (
                            <span className="ml-1 text-amber-700 font-sans font-medium">(Vd upsized)</span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => setLayoutBuilding(b)}
                          disabled={b.totalPanels === 0}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
                          title="Open preliminary 2D panel-wise layout"
                        >
                          <LayoutGrid className="h-3 w-3" /> 2D
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-700 font-mono-tabular">
                {summary.assumptions.include_battery_in_report === true && summary.emsTotalUnits > 0 ? (
                  <span>
                    <strong>EMS / Battery Planning Envelope:</strong> {summary.emsTotalUnits} unit(s) · ~{formatBDNumber(summary.emsTotalKw)} kW PCS / {formatBDNumber(summary.emsTotalKwh)} kWh
                  </span>
                ) : (
                  <span className="font-sans text-slate-500">
                    Cable sizing: {summary.assumptions.cable_sizing_mode === 'legacy_excel' ? 'Legacy Excel Ratio' : `IEC 60364-5-52 (${summary.assumptions.cable_insulation || 'XLPE'}, Method ${summary.assumptions.cable_install_method || 'E'}, ${summary.assumptions.ambient_temp_c ?? 40}°C)`}
                  </span>
                )}
                <span className="font-sans text-slate-500">
                  Unified DC = Panels × Selected Watt ÷ 1,000 · AC = ROUND(DC ÷ {summary.assumptions.dc_ac_ratio})
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: SITE PROGRESS TRACKER & MAINTENANCE O&M */}
      {subView === 'progress' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Site Execution Progress &amp; Maintenance O&amp;M — {project.title}
              </h3>
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                Sites: <strong className="text-slate-800">{summary.totalSites}</strong>
                {' · '}Total Capacity: <strong className="text-emerald-800">{formatBDNumber(summary.totalDcKwp, 1)} kWp / {formatBDNumber(summary.totalAcKw, 0)} kW AC</strong>
                {' · '}Final Target: <strong className="text-slate-800">{completionNoun}</strong>
                {' · '}O&amp;M Logs: <strong className="text-slate-800">{summary.sites.reduce((acc, st) => acc + st.maintenanceLogs.length, 0)}</strong>
              </p>
            </div>
            {summary.sites.length > 0 && (
              <a
                href={`/api/reports/solar/${project.id}/sites-all/pdf`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <Printer className="h-3.5 w-3.5" /> All Site Forms PDF
              </a>
            )}
          </div>
          {ppaVerified === false && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950">
              <Lock className="h-3.5 w-3.5 text-amber-800 shrink-0" />
              <span>
                <strong>PPA / Work Order Required Before Execution:</strong> You may track survey and design progress here, but advancing to Installation or {completionNoun} requires verified PPA / Work Order reference in the top pipeline bar (or Master Password override).
              </span>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {summary.sites.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">Add a site first to track progress &amp; maintenance logs.</p>
          ) : (
            summary.sites.map((s) => (
              <div key={s.site.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    <span className="font-mono-tabular text-slate-500 mr-1.5">{s.site.site_code}</span>
                    {s.site.site_name}
                    <span className="ml-2 font-normal text-slate-500">{s.division}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 font-mono-tabular">
                    Stages Completed: <strong>{s.completedStagesCount}/{s.stages.length}</strong>
                    {' · '}Survey: <strong className="text-slate-900">{s.buildings.length} bldg(s)</strong> ({s.stages[0]?.status || 'Not Started'})
                    {' · '}
                    {s.capacitySource === 'manual_override' ? (
                      <>Manual Final: <strong className="text-amber-800">{s.effectiveDcKwp.toFixed(2)} kWp / {s.effectiveAcKw} kW</strong></>
                    ) : (
                      <>Auto DC/AC: <strong className="text-emerald-800">{s.effectiveDcKwp.toFixed(2)} kWp / {s.effectiveAcKw} kW</strong></>
                    )}
                    {' · '}O&amp;M Logs: <strong>{s.maintenanceLogs.length}</strong>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <a
                    href={`/api/reports/solar/${project.id}/site/${s.site.id}/pdf`}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                    title="Download exact-format Site Progress & Maintenance PDF"
                  >
                    <Download className="h-3.5 w-3.5" /> Site PDF
                  </a>
                  <button
                    type="button"
                    onClick={() => printSolarSiteFormA4(project.title, s)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" /> Print Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => setProgressSite(s)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    <ClipboardList className="h-3.5 w-3.5" /> Open Tracker
                  </button>
                </div>
              </div>
            ))
          )}
          </div>
        </div>
      )}

      {/* Single vs Bulk Survey Entry Chooser */}
      {entryModeModal && (
        <SolarEntryModeModal
          project={project}
          targetSite={entryModeModal.site}
          onClose={() => setEntryModeModal(null)}
          onChooseSingle={(siteId) => {
            setEntryModeModal(null);
            setEditingBuilding({ siteId, building: null, duplicateFrom: null });
          }}
          onPreviewReady={(preview, targetSiteId) => {
            setEntryModeModal(null);
            setPendingImportSiteId(targetSiteId);
            setImportPreview(preview);
          }}
        />
      )}

      {/* Building Survey Modal */}
      {editingBuilding && (
        <SolarBuildingFormModal
          projectId={project.id}
          sites={sites}
          initialSiteId={editingBuilding.siteId}
          building={editingBuilding.building}
          duplicateFrom={editingBuilding.duplicateFrom || null}
          allProjectBuildings={buildings}
          assumptions={summary.assumptions}
          solarPanels={solarPanels}
          onClose={() => setEditingBuilding(null)}
          onSaved={onRefresh}
          onOpenUploadPhotos={onOpenUpload}
          onRequirePassword={onRequirePassword}
        />
      )}

      {/* Site Progress & O&M Drawer */}
      {progressSite && (
        <SolarSiteProgressDrawer
          projectId={project.id}
          projectTitle={project.title}
          solarType={project.solar_type}
          siteData={progressSite}
          onClose={() => setProgressSite(null)}
          onSaved={onRefresh}
        />
      )}

      {/* 2D Preliminary Auto Layout Modal */}
      {layoutBuilding && (
        <SolarLayout2DModal
          projectId={project.id}
          projectTitle={project.title}
          siteName={layoutBuilding.siteName}
          buildingName={layoutBuilding.building.building_name}
          roofType={layoutBuilding.building.roof_type}
          roofBlocks={layoutBuilding.roofBlocks}
          assumptions={layoutBuilding.effectiveAssumptions}
          blockageEveryFt={layoutBuilding.electrical.blockage_every_ft}
          blockageWidthFt={layoutBuilding.electrical.blockage_width_ft}
          onClose={() => setLayoutBuilding(null)}
        />
      )}

      {/* Smart Excel Survey Import Wizard */}
      {importPreview && (
        <SolarExcelImportWizardModal
          project={project}
          preview={importPreview}
          initialTargetSiteId={pendingImportSiteId}
          onClose={() => {
            setImportPreview(null);
            setPendingImportSiteId(null);
          }}
          onCommitted={async (res) => {
            await onRefresh();
            setImportNotice({
              ok: true,
              text: `Imported ${res.buildingsCreated} new & ${res.buildingsUpdated} updated building(s) (${res.sitesCreated} new site(s), ${res.sitesMatched} matched${res.updateLaterCount > 0 ? `, ${res.updateLaterCount} pending survey item(s)` : ''}).`,
            });
          }}
        />
      )}

      {/* Feasibility Report Word or PDF Chooser Modal */}
      {showExportModal && (
        <SolarFeasibilityExportModal
          projectId={project.id}
          projectTitle={project.title}
          includeBattery={summary.assumptions.include_battery_in_report === true}
          includeCapex={summary.assumptions.include_capex_in_report === true}
          onToggleBattery={() => handleQuickToggleReportFlag('battery')}
          onToggleCapex={() => handleQuickToggleReportFlag('capex')}
          togglingFlag={togglingFlag}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {/* IEC 60364-5-52 Copper Cable Ampacity & Voltage Drop Reference Modal */}
      {showCableTableModal && (() => {
        const ins = summary.assumptions.cable_insulation || 'XLPE';
        const meth = summary.assumptions.cable_install_method || 'E';
        const amb = summary.assumptions.ambient_temp_c ?? 40;
        const grp = summary.assumptions.grouping_factor ?? 1.0;
        const kTemp = getAmbientTempDerating(ins, amb);
        const kTot = round2(kTemp * grp);
        return (
          <SafeModalBackdrop
            open
            onClose={() => setShowCableTableModal(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs"
          >
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    IEC 60364-5-52 Copper Cable Ampacity &amp; Voltage Drop Reference
                  </h3>
                  <p className="text-[11px] text-slate-500 font-mono-tabular">
                    Active settings: {ins} ({ins === 'XLPE' ? '90°C' : '70°C'}) · Method {meth} · Ambient {amb}°C (k₁={kTemp}) · Grouping k₂={grp} · Combined k={kTot}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCableTableModal(false)}
                  aria-label="Close"
                  title="Close (Esc)"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-auto p-4 space-y-3 text-xs">
                <table className="w-full border-collapse text-center font-mono-tabular text-[11px]">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="border border-slate-200 px-2 py-1.5">Size (mm²/RM)</th>
                      <th className="border border-slate-200 px-2 py-1.5">PVC C (30°C)</th>
                      <th className="border border-slate-200 px-2 py-1.5">PVC E (30°C)</th>
                      <th className="border border-slate-200 px-2 py-1.5">XLPE C (30°C)</th>
                      <th className="border border-slate-200 px-2 py-1.5">XLPE E (30°C)</th>
                      <th className="border border-slate-200 bg-emerald-50 px-2 py-1.5 text-emerald-900">
                        Active Iz ({amb}°C)
                      </th>
                      <th className="border border-slate-200 px-2 py-1.5">mV/A/m ({ins})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {IEC_CABLE_TABLE.map((spec) => {
                      const base = getCableBaseAmpacity(spec, ins, meth);
                      const derated = round2(base * kTemp * grp);
                      const mv = getCableMvPerAM(spec, ins);
                      return (
                        <tr key={spec.size_mm2} className="hover:bg-slate-50">
                          <td className="border border-slate-200 px-2 py-1 font-semibold text-slate-900">{spec.size_mm2}</td>
                          <td className="border border-slate-200 px-2 py-1">{spec.pvc_method_c_a} A</td>
                          <td className="border border-slate-200 px-2 py-1">{spec.pvc_method_e_a} A</td>
                          <td className="border border-slate-200 px-2 py-1">{spec.xlpe_method_c_a} A</td>
                          <td className="border border-slate-200 px-2 py-1">{spec.xlpe_method_e_a} A</td>
                          <td className="border border-slate-200 bg-emerald-50/60 px-2 py-1 font-semibold text-emerald-900">
                            {derated.toFixed(1)} A
                          </td>
                          <td className="border border-slate-200 px-2 py-1">{mv}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600 space-y-1">
                  <div><strong>3-Phase Current Formula:</strong> Ib = P(AC) ÷ (√3 × 400V × PF) · Design Id = Ib × {summary.assumptions.continuous_factor ?? 1.25} (continuous duty)</div>
                  <div><strong>Voltage Drop Formula:</strong> Vd = (mV/A/m × Ib × L) ÷ 1000 · Auto-upsizes cable or adds parallel runs if Vd &gt; {summary.assumptions.max_voltage_drop_pct ?? 1.5}%</div>
                  <div><strong>DC String Cable Note:</strong> Use 4 mm² or 6 mm² XLPO Solar Cable (1.5 kV DC, TUV EN 50618, UV resistant) for string-to-inverter runs.</div>
                </div>
              </div>
            </div>
          </SafeModalBackdrop>
        );
      })()}

      {/* Net Metering Guidelines 2025/2026 Policy & Auto-Amendment Modal */}
      {showPolicyModal && (
        <SafeModalBackdrop
          open
          onClose={() => setShowPolicyModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {solarPolicy?.title || 'Bangladesh Net Metering Guidelines 2025'}
                </h3>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  Version: {solarPolicy?.version || 'NEM-2025.12'} · Effective: {solarPolicy?.effective_date || '2025-12-31'} · Status: {solarPolicy?.check_status || 'current'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPolicyModal(false)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono-tabular">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="font-sans text-[10px] text-slate-500">AC Load Cap</div>
                  <div className="text-sm font-semibold text-emerald-800">{solarPolicy?.sanctioned_load_cap_pct ?? 100}%</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="font-sans text-[10px] text-slate-500">Mandatory Roof</div>
                  <div className="text-sm font-semibold text-slate-900">≥ {formatBDNumber(solarPolicy?.mandatory_roof_sqft ?? 1000)} ft²</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="font-sans text-[10px] text-slate-500">Maint. Deduction</div>
                  <div className="text-sm font-semibold text-slate-900">{solarPolicy?.maintenance_deduction_pct ?? 10}%</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="font-sans text-[10px] text-slate-500">BERC Avg Tariff</div>
                  <div className="text-sm font-semibold text-slate-900">Tk {(solarPolicy?.berc_avg_retail_tariff_bdt ?? 10.63).toFixed(2)}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2">
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800">
                  <input
                    type="checkbox"
                    checked={(solarPolicy?.auto_check_enabled ?? 1) === 1}
                    disabled={savingAutoCheck}
                    onChange={(e) => handleToggleAutoCheck(e.target.checked)}
                  />
                  <span>Auto-check online daily for new government amendments</span>
                </label>
                <button
                  type="button"
                  disabled={checkingPolicy}
                  onClick={handleCheckPolicyOnline}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-800 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${checkingPolicy ? 'animate-spin' : ''}`} />
                  {checkingPolicy ? 'Checking...' : 'Check Online Now'}
                </button>
              </div>

              {solarPolicy?.last_amendment_note && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                  <strong>Latest Update Note:</strong> {solarPolicy.last_amendment_note}
                  {solarPolicy.last_checked_at && (
                    <span className="ml-2 text-slate-400">(Checked: {solarPolicy.last_checked_at.slice(0, 10)})</span>
                  )}
                </div>
              )}

              {policyPoints.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold text-slate-800">Key Active Provisions</div>
                  <ul className="list-disc pl-5 space-y-1 text-[11.5px] text-slate-700">
                    {policyPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {policySources.length > 0 && (
                <div className="space-y-1 border-t border-slate-100 pt-2">
                  <div className="font-semibold text-slate-700 text-[11px]">Verified Online Sources</div>
                  <div className="flex flex-wrap gap-2">
                    {policySources.map((src, i) => (
                      <a
                        key={i}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-blue-800 hover:bg-blue-50"
                      >
                        <ExternalLink className="h-3 w-3" /> {src.title}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </SafeModalBackdrop>
      )}

      {/* Site Power & Common Profile Modal */}
      {profileSite && (
        <SiteCommonProfileModal
          projectId={project.id}
          site={profileSite}
          onClose={() => setProfileSite(null)}
          onSaved={onRefresh}
        />
      )}

      {/* Duplicate Survey Buildings Resolver Popup */}
      {showBuildingDupModal && liveBuildingDuplicates.items.length > 0 && (
        <SolarDuplicateResolverModal
          title="Duplicate Buildings Found in Survey"
          subtitle="Multiple buildings share the same name under a site. Choose Merge, Keep Separate, or Remove identical copies."
          items={liveBuildingDuplicates.items}
          onApply={(choices) => {
            if (!resolvingBuildingDups) void handleApplyBuildingDuplicateChoices(choices);
          }}
          onClose={() => {
            if (!resolvingBuildingDups) setShowBuildingDupModal(false);
          }}
        />
      )}
    </div>
  );
};
