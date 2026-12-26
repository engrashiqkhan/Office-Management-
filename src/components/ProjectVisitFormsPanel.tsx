import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Copy,
  FileSpreadsheet,
  ListPlus,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import { formatDateDMY, todayYmd } from '../lib/dateUtils';
import {
  DEFAULT_OBSTACLE_PCT,
  VISIT_FORM_TEMPLATES,
  VISIT_OBSTACLE_OPTIONS,
  buildVisitFormWhatsAppText,
  computeBuildingSolarMetrics,
  computeMultiBuildingVisitSummary,
  computeSolarEstimate,
  createDefaultCommonProfile,
  createDefaultVisitBuilding,
  getDefaultVisitFormType,
  parseVisitFormStructured,
  printVisitFormA4,
  safeParseActionItems,
  safeParseJsonObj,
  serializeVisitFormStructured,
  solarBuildingToVisitItem,
  type VisitBuildingMode,
  type VisitFormBuildingItem,
  type VisitFormStructuredData,
} from '../lib/projectForms';
import { parseSolarAssumptions } from '../lib/solarCalculations';
import { openWhatsAppChat } from '../lib/whatsapp';
import type {
  Language,
  Project,
  ProjectSite,
  ProjectVisitForm,
  SolarBuilding,
  VisitFormStatus,
  VisitFormType,
} from '../types/office';

interface ProjectVisitFormsPanelProps {
  lang: Language;
  project: Project;
  sites: ProjectSite[];
  forms: ProjectVisitForm[];
  solarBuildings?: SolarBuilding[];
  initialSiteId?: number | null;
  autoOpenNew?: boolean;
  ppaVerified?: boolean;
  onConsumedAutoOpen?: () => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
  onTasksCreated?: (count: number) => void;
  onOpenFeasibilityReports?: () => void;
  onOpenBulkImport?: (site: ProjectSite | null) => void;
}

const FORM_TYPE_LIST: VisitFormType[] = [
  'solar_site_visit',
  'compliance_inspection',
  'tax_vat_audit',
  'epc_site_survey',
  'meeting_note',
];

const UTILITY_OPTIONS = [
  'DPDC',
  'DESCO',
  'BPDB',
  'BREB (Palli Bidyut)',
  'WZPDCL',
  'NESCO',
  'BEPZA / Captive',
  'Other',
];

const VOLTAGE_OPTIONS = [
  'LT - 3 Phase (400V)',
  'LT - 1 Phase (230V)',
  'HT - 11 kV',
  'HT - 33 kV',
];

const NET_METERING_OPTIONS = [
  'Eligible - Not Applied',
  'Eligible - Ready to Apply',
  'Application Submitted',
  'Bi-directional Meter Installed',
  'Not Applicable',
];

const SOLAR_MODEL_OPTIONS = [
  'OPEX / PPA (Lease)',
  'CAPEX (Client Owned)',
  'Both (CAPEX + OPEX Hybrid)',
  'Undecided',
];

const EARTHING_OPTIONS = [
  'Existing & Adequate',
  'Needs Separate Solar Earthing',
  'Separate Earth Pit + LA Required',
];

const ACCESS_OPTIONS = [
  'Easy (Wide Stair / Hoist)',
  'Moderate (Ladder / Narrow Stair)',
  'Crane Required',
];

export const ProjectVisitFormsPanel: React.FC<ProjectVisitFormsPanelProps> = ({
  lang,
  project,
  sites,
  forms,
  solarBuildings = [],
  initialSiteId = null,
  autoOpenNew = false,
  ppaVerified,
  onConsumedAutoOpen,
  onRequirePassword,
  onRefresh,
  onTasksCreated,
  onOpenFeasibilityReports,
  onOpenBulkImport,
}) => {
  const [siteFilter, setSiteFilter] = useState<string>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncingFormId, setSyncingFormId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [missingFieldsModal, setMissingFieldsModal] = useState<Array<{ section: string; field: string }> | null>(null);

  // Common header fields
  const [formType, setFormType] = useState<VisitFormType>(() => getDefaultVisitFormType(project));
  const [title, setTitle] = useState('');
  const [siteId, setSiteId] = useState<string>('');
  const [visitDate, setVisitDate] = useState(todayYmd());
  const [visitedBy, setVisitedBy] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [locationSummary, setLocationSummary] = useState('');
  const [status, setStatus] = useState<VisitFormStatus>('draft');
  const [summary, setSummary] = useState('');
  const [actionDraft, setActionDraft] = useState('');
  const [actionItems, setActionItems] = useState<string[]>([]);

  // Non-solar dynamic flat form map
  const [dataMap, setDataMap] = useState<Record<string, string>>({});

  // Solar Single / Multiple Building structured state
  const [solarData, setSolarData] = useState<VisitFormStructuredData>(() =>
    parseVisitFormStructured(null, project, null)
  );
  const [expandedTechIds, setExpandedTechIds] = useState<Record<string, boolean>>({});
  const [showInfraEquip, setShowInfraEquip] = useState(true);

  const projectAssumptions = useMemo(
    () => parseSolarAssumptions(project.solar_assumptions_json),
    [project.solar_assumptions_json]
  );

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    setTimeout(() => setFeedback((prev) => (prev?.text === text ? null : prev)), 6000);
  };

  const resolveSiteByStr = (idStr: string): ProjectSite | null => {
    if (!idStr) return null;
    return sites.find((s) => String(s.id) === idStr) || null;
  };

  const resetForNew = (targetSiteId?: number | null, overrideType?: VisitFormType) => {
    const chosenType = overrideType || getDefaultVisitFormType(project);
    const tpl = VISIT_FORM_TEMPLATES[chosenType];
    const resolvedSiteId = targetSiteId ?? (sites.length === 1 ? sites[0].id : null);
    const matchedSite = resolvedSiteId ? sites.find((s) => s.id === resolvedSiteId) || null : null;

    setEditingId(null);
    setFormType(chosenType);
    setSiteId(matchedSite ? String(matchedSite.id) : '');
    setTitle(
      matchedSite
        ? `${tpl.shortLabel} — ${matchedSite.site_name}`
        : `${tpl.shortLabel} — ${project.short_code || project.title}`
    );
    setVisitDate(todayYmd());
    setVisitedBy('');
    setContactPerson(matchedSite?.contact_person || project.client_name || '');
    setContactNumber(matchedSite?.contact_number || project.client_contact || '');
    setLocationSummary(matchedSite?.location || '');
    setStatus('draft');
    setSummary('');
    setDataMap(
      chosenType === 'solar_site_visit' && project.solar_type
        ? {
            solar_model:
              project.solar_type === 'OPEX'
                ? 'OPEX / PPA (Lease)'
                : project.solar_type === 'BOTH'
                  ? 'Both (CAPEX + OPEX Hybrid)'
                  : 'CAPEX (Client Owned)',
          }
        : {}
    );

    const existingForSite = matchedSite
      ? solarBuildings.filter((b) => b.site_id === matchedSite.id)
      : [];
    const defaultCommon = createDefaultCommonProfile(project, matchedSite);
    const initBldgs =
      existingForSite.length > 0
        ? existingForSite.map((b, idx) => solarBuildingToVisitItem(b, idx))
        : [
            createDefaultVisitBuilding(0, {
              building_name: matchedSite ? `${matchedSite.site_name} Main Building` : 'Main Building',
            }),
          ];

    const initMode: VisitBuildingMode = initBldgs.length > 1 ? 'multiple' : 'single';
    setSolarData({
      version: 2,
      building_mode: initMode,
      common: defaultCommon,
      buildings: initBldgs,
      sync_to_solar: true,
    });
    setExpandedTechIds(initBldgs[0] ? { [initBldgs[0].id]: true } : {});
    setShowInfraEquip(true);
    setActionItems([]);
    setActionDraft('');
    setEditorOpen(true);
  };

  useEffect(() => {
    if (autoOpenNew) {
      resetForNew(initialSiteId);
      onConsumedAutoOpen?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenNew, initialSiteId, project.id]);

  const openEdit = (form: ProjectVisitForm) => {
    const matchedSite = form.site_id ? sites.find((s) => s.id === form.site_id) || null : null;
    setEditingId(form.id);
    setFormType(form.form_type);
    setSiteId(form.site_id ? String(form.site_id) : '');
    setTitle(form.title || '');
    setVisitDate(form.visit_date || todayYmd());
    setVisitedBy(form.visited_by || '');
    setContactPerson(form.contact_person || '');
    setContactNumber(form.contact_number || '');
    setLocationSummary(form.location_summary || '');
    setStatus(form.status || 'draft');
    setSummary(form.summary || '');
    setDataMap(safeParseJsonObj(form.data_json));
    if (form.form_type === 'solar_site_visit') {
      const parsed = parseVisitFormStructured(form.data_json, project, matchedSite);
      setSolarData(parsed);
      setExpandedTechIds(parsed.buildings[0] ? { [parsed.buildings[0].id]: true } : {});
    }
    setActionItems(safeParseActionItems(form.action_items_json));
    setActionDraft('');
    setEditorOpen(true);
  };

  const openDuplicate = (form: ProjectVisitForm) => {
    const tpl = VISIT_FORM_TEMPLATES[form.form_type] || VISIT_FORM_TEMPLATES.meeting_note;
    const matchedSite = form.site_id ? sites.find((s) => s.id === form.site_id) || null : null;
    setEditingId(null);
    setFormType(form.form_type);
    setSiteId(form.site_id ? String(form.site_id) : '');
    setTitle(`${form.title || tpl.shortLabel} (Copy)`);
    setVisitDate(todayYmd());
    setVisitedBy(form.visited_by || '');
    setContactPerson(form.contact_person || '');
    setContactNumber(form.contact_number || '');
    setLocationSummary(form.location_summary || '');
    setStatus('draft');
    setSummary(form.summary || '');
    setDataMap(safeParseJsonObj(form.data_json));
    if (form.form_type === 'solar_site_visit') {
      const parsed = parseVisitFormStructured(form.data_json, project, matchedSite);
      parsed.last_synced_at = undefined;
      parsed.linked_building_ids = undefined;
      parsed.buildings = parsed.buildings.map((b, idx) => ({
        ...b,
        id: `vb_dup_${Date.now().toString(36)}_${idx}`,
        linked_building_id: null,
      }));
      setSolarData(parsed);
      setExpandedTechIds(parsed.buildings[0] ? { [parsed.buildings[0].id]: true } : {});
    }
    setActionItems(safeParseActionItems(form.action_items_json));
    setActionDraft('');
    setEditorOpen(true);
  };

  const filteredForms = useMemo(() => {
    if (siteFilter === 'all') return forms;
    if (siteFilter === 'project_level') return forms.filter((f) => !f.site_id);
    return forms.filter((f) => String(f.site_id || '') === siteFilter);
  }, [forms, siteFilter]);

  const activeTemplate = VISIT_FORM_TEMPLATES[formType] || VISIT_FORM_TEMPLATES.solar_site_visit;

  const groupedFields = useMemo(() => {
    const groups = new Map<string, { labelBn: string; fields: typeof activeTemplate.fields }>();
    for (const f of activeTemplate.fields) {
      const existing = groups.get(f.group) || { labelBn: f.groupBn, fields: [] };
      existing.fields.push(f);
      groups.set(f.group, existing);
    }
    return Array.from(groups.entries());
  }, [activeTemplate]);

  const liveMultiSummary = useMemo(
    () => (formType === 'solar_site_visit' ? computeMultiBuildingVisitSummary(solarData, projectAssumptions) : null),
    [formType, solarData, projectAssumptions]
  );

  const selectedSiteObj = resolveSiteByStr(siteId);
  const existingSiteSolarBuildings = useMemo(() => {
    if (!selectedSiteObj) return [];
    return solarBuildings.filter((b) => b.site_id === selectedSiteObj.id);
  }, [selectedSiteObj, solarBuildings]);

  // Helpers to mutate Solar structured state cleanly
  const updateCommon = (patch: Partial<VisitFormStructuredData['common']>) => {
    setSolarData((prev) => ({
      ...prev,
      common: { ...prev.common, ...patch },
    }));
  };

  const handleModeSwitch = (mode: VisitBuildingMode) => {
    setSolarData((prev) => {
      if (mode === 'multiple' && prev.buildings.length < 2) {
        const b2 = createDefaultVisitBuilding(1);
        setExpandedTechIds((ex) => ({ ...ex, [b2.id]: false }));
        return {
          ...prev,
          building_mode: 'multiple',
          buildings: [...prev.buildings, b2],
        };
      }
      return {
        ...prev,
        building_mode: mode,
      };
    });
  };

  const addBuildings = (count: number) => {
    setSolarData((prev) => {
      const nextList = [...prev.buildings];
      for (let i = 0; i < count; i++) {
        nextList.push(createDefaultVisitBuilding(nextList.length));
      }
      return {
        ...prev,
        building_mode: nextList.length > 1 ? 'multiple' : prev.building_mode,
        buildings: nextList,
      };
    });
  };

  const updateBuilding = (idx: number, patch: Partial<VisitFormBuildingItem>) => {
    setSolarData((prev) => ({
      ...prev,
      buildings: prev.buildings.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    }));
  };

  const duplicateBuildingCard = (idx: number) => {
    setSolarData((prev) => {
      const src = prev.buildings[idx];
      if (!src) return prev;
      const clone = createDefaultVisitBuilding(prev.buildings.length, {
        ...src,
        id: undefined,
        linked_building_id: null,
        building_code: `B${String(prev.buildings.length + 1).padStart(2, '0')}`,
        building_name: `${src.building_name} (Copy)`,
      });
      const nextList = [...prev.buildings];
      nextList.splice(idx + 1, 0, clone);
      return {
        ...prev,
        building_mode: 'multiple',
        buildings: nextList,
      };
    });
  };

  const removeBuildingCard = (idx: number) => {
    setSolarData((prev) => {
      if (prev.buildings.length <= 1) return prev;
      const nextList = prev.buildings.filter((_, i) => i !== idx);
      return {
        ...prev,
        building_mode: nextList.length <= 1 ? 'single' : prev.building_mode,
        buildings: nextList,
      };
    });
  };

  const loadExistingBuildingsIntoForm = () => {
    if (existingSiteSolarBuildings.length === 0) return;
    setSolarData((prev) => {
      const existingLinkedIds = new Set(
        prev.buildings.map((b) => b.linked_building_id).filter((id): id is number => Boolean(id))
      );
      const existingNames = new Set(
        prev.buildings.map((b) => b.building_name.trim().toLowerCase())
      );
      const incoming = existingSiteSolarBuildings
        .filter(
          (sb) =>
            !existingLinkedIds.has(sb.id) &&
            !existingNames.has((sb.building_name || '').trim().toLowerCase())
        )
        .map((sb, i) => solarBuildingToVisitItem(sb, prev.buildings.length + i));
      if (incoming.length === 0) return prev;
      // Drop initial blank placeholder if user hasn't typed area yet
      const cleanedCurrent =
        prev.buildings.length === 1 &&
        !prev.buildings[0].usable_area_sqft &&
        !prev.buildings[0].gross_area_sqft &&
        prev.buildings[0].building_name.includes('Main Building')
          ? []
          : prev.buildings;
      const merged = [...cleanedCurrent, ...incoming].map((b, idx) => ({
        ...b,
        building_code: b.building_code || `B${String(idx + 1).padStart(2, '0')}`,
      }));
      return {
        ...prev,
        building_mode: merged.length > 1 ? 'multiple' : 'single',
        buildings: merged,
      };
    });
  };

  const addSubstation = () => {
    const nextIdx = solarData.common.substations.length + 1;
    updateCommon({
      substations: [
        ...solarData.common.substations,
        {
          id: `sub_${Date.now().toString(36)}_${nextIdx}`,
          label: `Substation ${nextIdx}`,
          kva: '',
          voltage_ratio: '11/0.4 kV',
          location_note: '',
        },
      ],
    });
  };

  const addGenerator = () => {
    const nextIdx = solarData.common.generators.length + 1;
    updateCommon({
      generators: [
        ...solarData.common.generators,
        {
          id: `gen_${Date.now().toString(36)}_${nextIdx}`,
          label: `Generator ${nextIdx}`,
          kva: '',
          ats_available: 'Yes',
          location_note: '',
        },
      ],
    });
  };

  const collectMissingVisitFormFields = (savingAsDraft: boolean): Array<{ section: string; field: string }> => {
    const missing: Array<{ section: string; field: string }> = [];
    if (!title.trim()) missing.push({ section: 'Visit Info', field: 'Form Title' });
    if (!visitDate.trim()) missing.push({ section: 'Visit Info', field: 'Visit Date' });
    if (savingAsDraft) return missing;

    if (!visitedBy.trim()) missing.push({ section: 'Visit Info', field: 'Surveyed / Visited By (Engineer Name)' });
    if (sites.length > 1 && !siteId) missing.push({ section: 'Visit Info', field: 'Linked Site' });
    if (!contactPerson.trim()) missing.push({ section: 'Visit Info', field: 'Site / Client Contact Name' });
    if (!contactNumber.trim()) missing.push({ section: 'Visit Info', field: 'Site / Client Contact Phone' });
    if (!locationSummary.trim()) missing.push({ section: 'Visit Info', field: 'Site Address / Location Summary' });

    if (formType === 'solar_site_visit') {
      if (!solarData.common.discom.trim()) missing.push({ section: 'Site Utility & Load', field: 'Utility / DISCOM' });
      const sancLoad = Number(solarData.common.sanctioned_load_kw || 0);
      if (!(sancLoad > 0)) missing.push({ section: 'Site Utility & Load', field: 'Sanctioned Load (kW)' });
      const moKwh = Number(solarData.common.monthly_kwh || 0);
      const moBill = Number(solarData.common.monthly_bill_bdt || 0);
      if (!(moKwh > 0) && !(moBill > 0)) {
        missing.push({ section: 'Site Utility & Load', field: 'Avg Monthly Usage (kWh) or Avg Monthly Bill (BDT)' });
      }
      if (!solarData.common.solar_model.trim()) missing.push({ section: 'Site Utility & Load', field: 'Commercial Model' });

      const activeBldgs =
        solarData.building_mode === 'single' && solarData.buildings.length > 1
          ? [solarData.buildings[0]]
          : solarData.buildings;
      if (activeBldgs.length === 0) {
        missing.push({ section: 'Buildings', field: 'At least 1 surveyed building is required' });
      } else {
        activeBldgs.forEach((b, i) => {
          const bLabel = b.building_name.trim() || `Building #${i + 1}`;
          if (!b.building_name.trim()) missing.push({ section: `Building #${i + 1}`, field: 'Building Name' });
          if (!b.roof_type) missing.push({ section: bLabel, field: 'Roof Type' });
          const validBlocks = Array.isArray(b.ns_ew_blocks)
            ? b.ns_ew_blocks.filter((blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0)
            : [];
          const areaVal =
            b.area_input_mode === 'usable'
              ? Number(b.usable_area_sqft || 0)
              : Number(b.gross_area_sqft || 0);
          if (b.data_status !== 'Not suitable' && validBlocks.length === 0) {
            missing.push({
              section: bLabel,
              field: 'Free Space N–S (ft) & E–W (ft) — at least 1 zone required for panel design',
            });
          } else if (b.data_status !== 'Not suitable' && !(areaVal > 0) && validBlocks.length === 0) {
            missing.push({
              section: bLabel,
              field: b.area_input_mode === 'usable' ? 'Usable Shadow-Free Area (sq ft)' : 'Gross Roof Area (sq ft)',
            });
          }
        });
      }
    }

    if ((status === 'completed' || status === 'approved') && !summary.trim()) {
      missing.push({ section: 'Summary', field: 'Summary & Recommendation' });
    }
    return missing;
  };

  const executeSave = async (saveAsDraftOverride = false) => {
    const missing = collectMissingVisitFormFields(saveAsDraftOverride);
    if (missing.length > 0) {
      setMissingFieldsModal(missing);
      showToast('err', `Please fill ${missing.length} mandatory field(s) before saving the survey form.`);
      return;
    }

    setSaving(true);
    try {
      const finalActions = actionDraft.trim()
        ? [...actionItems, actionDraft.trim()]
        : actionItems;

      let finalDataPayload: Record<string, unknown>;
      if (formType === 'solar_site_visit') {
        const cleanStructured: VisitFormStructuredData = {
          ...solarData,
          buildings:
            solarData.building_mode === 'single' && solarData.buildings.length > 1
              ? [solarData.buildings[0]]
              : solarData.buildings,
        };
        finalDataPayload = serializeVisitFormStructured(cleanStructured, projectAssumptions);
      } else {
        finalDataPayload = dataMap;
      }

      const payload = {
        site_id: siteId ? Number(siteId) : null,
        form_type: formType,
        title: title.trim() || activeTemplate.shortLabel,
        visit_date: visitDate || todayYmd(),
        visited_by: visitedBy.trim(),
        contact_person: contactPerson.trim(),
        contact_number: contactNumber.trim(),
        location_summary: locationSummary.trim(),
        status: saveAsDraftOverride ? 'draft' : status,
        summary: summary.trim(),
        data: finalDataPayload,
        sync_to_solar: saveAsDraftOverride ? false : formType === 'solar_site_visit' ? solarData.sync_to_solar : false,
        action_items: finalActions,
      };

      let savedRes: {
        _syncResult?: {
          synced: boolean;
          createdCount: number;
          updatedCount: number;
          warning?: string;
        };
      } | null = null;

      if (editingId) {
        savedRes = await apiRequest(`/api/projects/${project.id}/visit-forms/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        savedRes = await apiRequest(`/api/projects/${project.id}/visit-forms`, {
          method: 'POST',
          body: payload,
        });
      }

      const sr = savedRes?._syncResult;
      let msg = editingId
        ? lang === 'bn'
          ? 'ভিজিট ফর্ম আপডেট হয়েছে।'
          : 'Visit form updated.'
        : lang === 'bn'
          ? 'নতুন ভিজিট ফর্ম সেভ হয়েছে।'
          : 'Visit form saved.';
      if (sr?.synced) {
        msg += ` Synced to Feasibility (${sr.createdCount} added, ${sr.updatedCount} updated).`;
      } else if (sr?.warning) {
        msg += ` Note: ${sr.warning}`;
      }
      showToast('ok', msg);
      setEditorOpen(false);
      setActionDraft('');
      await onRefresh();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to save form');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSave(false);
  };

  const handleManualSyncForm = async (form: ProjectVisitForm, password?: string) => {
    setSyncingFormId(form.id);
    try {
      const res = await apiRequest<{
        ok: boolean;
        syncResult: {
          synced: boolean;
          createdCount: number;
          updatedCount: number;
          skippedVerifiedCount?: number;
          warning?: string;
        };
      }>(`/api/projects/${project.id}/visit-forms/${form.id}/sync-solar`, {
        method: 'POST',
        body: password ? { password } : {},
      });
      await onRefresh();
      const sr = res.syncResult;
      if (sr.synced) {
        showToast(
          'ok',
          `Synced "${form.title || 'Solar Survey'}" to Feasibility & Reports (${sr.createdCount} created, ${sr.updatedCount} updated).${sr.warning ? ` ${sr.warning}` : ''}`
        );
      } else if (sr.warning && sr.warning.toLowerCase().includes('master password')) {
        onRequirePassword(
          'verify',
          `Authorize creating protected Site & syncing "${form.title || 'Solar Survey'}" to Feasibility`,
          async (pw) => {
            await handleManualSyncForm(form, pw);
          }
        );
      } else {
        showToast('err', sr.warning || 'Enter roof measurements (sq ft) on at least one building before syncing.');
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncingFormId(null);
    }
  };

  const handleConvertActionsToTasks = async (form: ProjectVisitForm) => {
    try {
      const res = await apiRequest<{ ok: boolean; inserted: number }>(
        `/api/projects/${project.id}/visit-forms/${form.id}/to-tasks`,
        { method: 'POST' }
      );
      await onRefresh();
      onTasksCreated?.(res.inserted);
      showToast(
        'ok',
        res.inserted > 0
          ? `${res.inserted} action item(s) added to Workflow Tasks.`
          : 'All action items already exist in Workflow Tasks.'
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Conversion failed');
    }
  };

  const feasibilityColorClass = (cat: string) => {
    if (cat === 'opex_priority' || cat === 'opex') return 'text-emerald-700 font-semibold';
    if (cat === 'opex_special') return 'text-blue-700 font-semibold';
    if (cat === 'capex') return 'text-amber-700 font-medium';
    return 'text-red-700 font-medium';
  };

  const displayedBuildings =
    solarData.building_mode === 'single' ? solarData.buildings.slice(0, 1) : solarData.buildings;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ClipboardCheck className="h-4 w-4 text-blue-700" />
            {lang === 'bn' ? 'সাইট ভিজিট ও সার্ভে ফর্ম' : 'Site Visit & Field Forms'}
            <span className="font-mono-tabular text-xs font-normal text-slate-500">({forms.length})</span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {lang === 'bn'
              ? 'সিঙ্গেল বা একাধিক ভবনের সোলার সার্ভে (৩০% অবস্ট্যাকল, /৭০ ও ১:১.২ হিসাব) — সেভ করলেই ফিজিবিলিটি, এক্সেল ও BOQ-তে সিঙ্ক হয়।'
              : 'Single Building & Multiple Buildings field surveys with shared power profile, 30% obstacle & 1:1.2 calculations, A4 PDF, and auto-sync to Feasibility & Excel/BOQ.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sites.length > 0 && (
            <select
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">{lang === 'bn' ? 'সব সাইট' : 'All Sites'}</option>
              <option value="project_level">{lang === 'bn' ? 'প্রজেক্ট লেভেল' : 'Project-Level'}</option>
              {sites.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.site_code} — {s.site_name}
                </option>
              ))}
            </select>
          )}
          {onOpenBulkImport && (
            <button
              type="button"
              onClick={() =>
                onOpenBulkImport(
                  siteFilter !== 'all' && siteFilter !== 'project_level'
                    ? sites.find((s) => String(s.id) === siteFilter) || null
                    : sites.length === 1
                      ? sites[0]
                      : null
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              title="Import roof/building measurements onto existing sites from Excel survey or handwritten PDF/photo forms (photos remain optional)"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-700" />
              Roof / Photo OCR
            </button>
          )}
          {onOpenFeasibilityReports && (
            <button
              type="button"
              onClick={onOpenFeasibilityReports}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Feasibility &amp; Design
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              resetForNew(siteFilter !== 'all' && siteFilter !== 'project_level' ? Number(siteFilter) : null)
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {lang === 'bn' ? 'নতুন ভিজিট ফর্ম' : 'New Visit Form'}
          </button>
        </div>
      </div>

      {ppaVerified === false && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          Physical Survey is open before PPA / Work Order signing — save drafts and roof data freely (site photos are optional). PPA / Work Order is required before Execution.
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            feedback.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Popup Survey / Visit Form Modal */}
      {editorOpen && (
        <SafeModalBackdrop
          open
          onClose={() => setEditorOpen(false)}
          disabled={saving}
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-3 sm:p-6 backdrop-blur-xs"
        >
        <form onSubmit={handleSave} noValidate className="my-2 w-full max-w-5xl rounded-xl border border-slate-300 bg-slate-50 p-4 sm:p-5 shadow-2xl space-y-4">
          <div className="sticky top-0 z-10 -mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-slate-200 bg-white px-4 py-3 sm:-mx-5 sm:-mt-5 sm:px-5">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Edit Solar Site Survey / Visit Form' : 'Solar Site Survey / Field Visit Form'}
              </h4>
              <p className="text-[11px] text-slate-500">
                {lang === 'bn' ? activeTemplate.descriptionBn : activeTemplate.description}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
              aria-label="Close survey form"
              title="Close (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Form Type Selector */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            {FORM_TYPE_LIST.map((ft) => {
              const tpl = VISIT_FORM_TEMPLATES[ft];
              const active = formType === ft;
              return (
                <button
                  key={ft}
                  type="button"
                  onClick={() => {
                    setFormType(ft);
                    if (!editingId && !title.trim()) {
                      setTitle(`${tpl.shortLabel} — ${project.short_code || project.title}`);
                    }
                  }}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tpl.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Header Metadata */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <label className="space-y-1 sm:col-span-2 lg:col-span-1">
              <span className="font-medium text-slate-700">Form Title <span className="text-rose-600">*</span></span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Campus Roof Survey — Gazipur"
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Visit Date <span className="text-rose-600">*</span></span>
              <input
                type="date"
                value={visitDate}
                onChange={(e) => setVisitDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Form Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as VisitFormStatus)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="draft">Draft</option>
                <option value="completed">Completed</option>
                <option value="approved">Approved</option>
              </select>
            </label>
            {sites.length > 0 && (
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Linked Site</span>
                <select
                  value={siteId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSiteId(nextId);
                    const matched = sites.find((s) => String(s.id) === nextId) || null;
                    if (matched) {
                      if (!locationSummary) setLocationSummary(matched.location || '');
                      if (!contactPerson) setContactPerson(matched.contact_person || '');
                      if (!contactNumber) setContactNumber(matched.contact_number || '');
                      if (formType === 'solar_site_visit') {
                        const siteCommon = createDefaultCommonProfile(project, matched);
                        setSolarData((prev) => ({
                          ...prev,
                          common: {
                            ...prev.common,
                            discom: prev.common.discom || siteCommon.discom,
                            sanctioned_load_kw: prev.common.sanctioned_load_kw || siteCommon.sanctioned_load_kw,
                            monthly_kwh: prev.common.monthly_kwh || siteCommon.monthly_kwh,
                            gps_coords: prev.common.gps_coords || siteCommon.gps_coords,
                            tariff_category: prev.common.tariff_category || siteCommon.tariff_category,
                            substations:
                              prev.common.substations.length > 0
                                ? prev.common.substations
                                : siteCommon.substations,
                            generators:
                              prev.common.generators.length > 0
                                ? prev.common.generators
                                : siteCommon.generators,
                          },
                        }));
                      }
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Project-Level (No specific site)</option>
                  {sites.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.site_code} — {s.site_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Surveyed / Visited By <span className="text-rose-600">*</span></span>
              <input
                type="text"
                value={visitedBy}
                onChange={(e) => setVisitedBy(e.target.value)}
                placeholder="Engineer / Officer name"
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Site / Client Contact <span className="text-rose-600">*</span></span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="Name *"
                  className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={contactNumber}
                  onChange={(e) => setContactNumber(e.target.value)}
                  placeholder="Phone *"
                  className="w-1/2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            </label>
            <label className={`space-y-1 ${sites.length > 0 ? 'lg:col-span-3 sm:col-span-2' : ''}`}>
              <span className="font-medium text-slate-700">Site Address / Location Summary <span className="text-rose-600">*</span></span>
              <input
                type="text"
                value={locationSummary}
                onChange={(e) => setLocationSummary(e.target.value)}
                placeholder="Factory / station address, area, landmark..."
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
          </div>

          {/* SOLAR SITE VISIT: SINGLE VS MULTIPLE BUILDING ARCHITECTURE */}
          {formType === 'solar_site_visit' && liveMultiSummary && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              {/* Mode Switcher & Multi-Building Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-800">Survey Mode:</span>
                  <div className="inline-flex rounded-lg bg-slate-200/80 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('single')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition-colors whitespace-nowrap ${
                        solarData.building_mode === 'single'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Single Building
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModeSwitch('multiple')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition-colors whitespace-nowrap ${
                        solarData.building_mode === 'multiple'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Multiple Buildings ({solarData.buildings.length})
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {existingSiteSolarBuildings.length > 0 && (
                    <button
                      type="button"
                      onClick={loadExistingBuildingsIntoForm}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 font-medium text-indigo-900 hover:bg-indigo-100 whitespace-nowrap"
                      title="Pull recorded buildings from this Site into this visit form"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Load Site Buildings ({existingSiteSolarBuildings.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => addBuildings(1)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Building
                  </button>
                  <button
                    type="button"
                    onClick={() => addBuildings(3)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    +3 Buildings
                  </button>
                </div>
              </div>

              {/* Live Combined Solar KPI Strip */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 sm:grid-cols-5">
                <div>
                  <div className="text-[11px] text-slate-500">Scope &amp; Feasibility</div>
                  <div className={`text-sm font-semibold ${liveMultiSummary.isClusterOpex ? 'text-blue-700' : 'text-slate-900'}`}>
                    {liveMultiSummary.siteFeasibilityLabel}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono-tabular">
                    {solarData.building_mode === 'multiple'
                      ? `${liveMultiSummary.buildingCount} Bldgs (${liveMultiSummary.suitableCount} suitable)`
                      : 'Single Building'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Usable Roof Area</div>
                  <div className="font-mono-tabular text-base font-semibold text-slate-900">
                    {liveMultiSummary.totalUsableSqft > 0
                      ? `${liveMultiSummary.totalUsableSqft.toLocaleString()} sq ft`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-tabular">
                    {liveMultiSummary.totalGrossSqft > 0
                      ? `Gross ~${liveMultiSummary.totalGrossSqft.toLocaleString()} sq ft`
                      : '70 sq ft/kWp usable'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Total DC / AC Capacity</div>
                  <div className="font-mono-tabular text-base font-semibold text-emerald-800">
                    {liveMultiSummary.totalDcKwp > 0
                      ? `${liveMultiSummary.totalDcKwp} kWp / ${liveMultiSummary.totalAcKw} kW`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-tabular">
                    {liveMultiSummary.totalPanels > 0
                      ? `${liveMultiSummary.totalPanels} × ${projectAssumptions.panel_watt}W · 1:${projectAssumptions.dc_ac_ratio}`
                      : `Ratio 1:${projectAssumptions.dc_ac_ratio}`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Est. Generation</div>
                  <div className="font-mono-tabular text-base font-semibold text-slate-900">
                    {liveMultiSummary.monthlyGenKwh > 0
                      ? `${liveMultiSummary.monthlyGenKwh.toLocaleString()} kWh/mo`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-tabular">
                    {liveMultiSummary.annualGenKwh > 0
                      ? `${(liveMultiSummary.annualGenKwh / 1000).toFixed(1)} MWh/yr (${projectAssumptions.specific_yield})`
                      : `${projectAssumptions.specific_yield} kWh/kWp/yr`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Est. Monthly Saving</div>
                  <div className="font-mono-tabular text-base font-semibold text-emerald-700">
                    {liveMultiSummary.monthlySavingBdt != null
                      ? `BDT ${liveMultiSummary.monthlySavingBdt.toLocaleString()}`
                      : liveMultiSummary.monthlyOffsetPct != null
                        ? `${liveMultiSummary.monthlyOffsetPct}% offset`
                        : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-tabular">
                    {liveMultiSummary.monthlyOffsetPct != null
                      ? `~${liveMultiSummary.monthlyOffsetPct}% of usage`
                      : 'Enter monthly kWh / tariff'}
                  </div>
                </div>
              </div>

              {/* Section 1: Shared Site-Common Utility, Power & Substations */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <h5 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Zap className="h-3.5 w-3.5 text-indigo-700" />
                      Site-Common Utility, Load &amp; Power Infrastructure
                    </h5>
                    <p className="text-[11px] text-slate-500">
                      Shared once across the whole site (applies to {solarData.building_mode === 'multiple' ? 'all buildings below' : 'this building'}).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowInfraEquip((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline"
                  >
                    {showInfraEquip ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    Substations ({solarData.common.substations.length}) &amp; Generators ({solarData.common.generators.length})
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Utility / DISCOM</span>
                    <select
                      value={solarData.common.discom}
                      onChange={(e) => updateCommon({ discom: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select utility...</option>
                      {UTILITY_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Supply Voltage &amp; Phase</span>
                    <select
                      value={solarData.common.connection_voltage}
                      onChange={(e) => updateCommon({ connection_voltage: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {VOLTAGE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Sanctioned Load (kW)</span>
                    <input
                      type="number"
                      step="any"
                      value={solarData.common.sanctioned_load_kw}
                      onChange={(e) => updateCommon({ sanctioned_load_kw: e.target.value })}
                      placeholder="e.g., 500"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Daytime Load (kW)</span>
                    <input
                      type="number"
                      step="any"
                      value={solarData.common.peak_demand_kw}
                      onChange={(e) => updateCommon({ peak_demand_kw: e.target.value })}
                      placeholder="e.g., 320"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Avg Monthly Usage (kWh)</span>
                    <input
                      type="number"
                      step="any"
                      value={solarData.common.monthly_kwh}
                      onChange={(e) => updateCommon({ monthly_kwh: e.target.value })}
                      placeholder="e.g., 45000"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Avg Monthly Bill (BDT)</span>
                    <input
                      type="number"
                      step="any"
                      value={solarData.common.monthly_bill_bdt}
                      onChange={(e) => updateCommon({ monthly_bill_bdt: e.target.value })}
                      placeholder="e.g., 450000"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Unit Tariff (BDT/kWh)</span>
                    <input
                      type="number"
                      step="any"
                      value={solarData.common.tariff_bdt}
                      onChange={(e) => updateCommon({ tariff_bdt: e.target.value })}
                      placeholder="e.g., 9.50"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Commercial Model</span>
                    <select
                      value={solarData.common.solar_model}
                      onChange={(e) => updateCommon({ solar_model: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select model...</option>
                      {SOLAR_MODEL_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Net Metering Status</span>
                    <select
                      value={solarData.common.net_metering_status}
                      onChange={(e) => updateCommon({ net_metering_status: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {NET_METERING_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Meter / Account No</span>
                    <input
                      type="text"
                      value={solarData.common.meter_account_no}
                      onChange={(e) => updateCommon({ meter_account_no: e.target.value })}
                      placeholder="From utility bill"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Earthing &amp; LA Status</span>
                    <select
                      value={solarData.common.earthing_la}
                      onChange={(e) => updateCommon({ earthing_la: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select...</option>
                      {EARTHING_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">GPS Coordinates</span>
                    <input
                      type="text"
                      value={solarData.common.gps_coords}
                      onChange={(e) => updateCommon({ gps_coords: e.target.value })}
                      placeholder="e.g., 23.8103, 90.4125"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Material Lift / Crane Access</span>
                    <select
                      value={solarData.common.material_access}
                      onChange={(e) => updateCommon({ material_access: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select...</option>
                      {ACCESS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Water Point on Roof</span>
                    <select
                      value={solarData.common.water_access}
                      onChange={(e) => updateCommon({ water_access: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select...</option>
                      <option value="Available on Roof">Available on Roof</option>
                      <option value="Tap Below / Hose Needed">Tap Below / Hose Needed</option>
                      <option value="No Water Source Nearby">No Water Source Nearby</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Tariff Category</span>
                    <input
                      type="text"
                      value={solarData.common.tariff_category}
                      onChange={(e) => updateCommon({ tariff_category: e.target.value })}
                      placeholder="e.g., LT-C1 / MT-2"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Power Factor (PF)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={solarData.common.pf}
                      onChange={(e) => updateCommon({ pf: e.target.value })}
                      placeholder="0.95"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                </div>

                {/* Substations & Generators Editor */}
                {showInfraEquip && (
                  <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 lg:grid-cols-2 text-xs">
                    {/* Substations */}
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">Substations / Transformers</span>
                        <button
                          type="button"
                          onClick={addSubstation}
                          className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50"
                        >
                          <Plus className="h-3 w-3" /> Add Substation
                        </button>
                      </div>
                      {solarData.common.substations.length === 0 ? (
                        <p className="text-[11px] text-slate-500">No transformer added yet (optional for LT direct sites).</p>
                      ) : (
                        <div className="space-y-1.5">
                          {solarData.common.substations.map((sub, idx) => (
                            <div key={sub.id} className="grid grid-cols-12 gap-1.5 items-center">
                              <input
                                type="text"
                                value={sub.label}
                                onChange={(e) => {
                                  const next = [...solarData.common.substations];
                                  next[idx] = { ...sub, label: e.target.value };
                                  updateCommon({ substations: next });
                                }}
                                placeholder="Label"
                                className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                value={sub.kva}
                                onChange={(e) => {
                                  const next = [...solarData.common.substations];
                                  next[idx] = { ...sub, kva: e.target.value };
                                  updateCommon({ substations: next });
                                }}
                                placeholder="kVA"
                                className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                              />
                              <input
                                type="text"
                                value={sub.voltage_ratio}
                                onChange={(e) => {
                                  const next = [...solarData.common.substations];
                                  next[idx] = { ...sub, voltage_ratio: e.target.value };
                                  updateCommon({ substations: next });
                                }}
                                placeholder="11/0.4 kV"
                                className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  updateCommon({
                                    substations: solarData.common.substations.filter((_, i) => i !== idx),
                                  })
                                }
                                className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Generators */}
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">Generators / Backup Sync</span>
                        <button
                          type="button"
                          onClick={addGenerator}
                          className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50"
                        >
                          <Plus className="h-3 w-3" /> Add Generator
                        </button>
                      </div>
                      {solarData.common.generators.length === 0 ? (
                        <p className="text-[11px] text-slate-500">No standby generator recorded yet.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {solarData.common.generators.map((gen, idx) => (
                            <div key={gen.id} className="grid grid-cols-12 gap-1.5 items-center">
                              <input
                                type="text"
                                value={gen.label}
                                onChange={(e) => {
                                  const next = [...solarData.common.generators];
                                  next[idx] = { ...gen, label: e.target.value };
                                  updateCommon({ generators: next });
                                }}
                                placeholder="Label"
                                className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                              />
                              <input
                                type="text"
                                value={gen.kva}
                                onChange={(e) => {
                                  const next = [...solarData.common.generators];
                                  next[idx] = { ...gen, kva: e.target.value };
                                  updateCommon({ generators: next });
                                }}
                                placeholder="kVA"
                                className="col-span-4 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                              />
                              <select
                                value={gen.ats_available}
                                onChange={(e) => {
                                  const next = [...solarData.common.generators];
                                  next[idx] = { ...gen, ats_available: e.target.value as '' | 'Yes' | 'No' };
                                  updateCommon({ generators: next });
                                }}
                                className="col-span-3 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px]"
                              >
                                <option value="">ATS?</option>
                                <option value="Yes">ATS Yes</option>
                                <option value="No">ATS No</option>
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  updateCommon({
                                    generators: solarData.common.generators.filter((_, i) => i !== idx),
                                  })
                                }
                                className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-slate-700">Photos / Docs Collected at Site</span>
                  <input
                    type="text"
                    value={solarData.common.photos_checklist}
                    onChange={(e) => updateCommon({ photos_checklist: e.target.value })}
                    placeholder="Roof photos, utility bill copy, MDB nameplate, transformer nameplate, SLD..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
              </div>

              {/* Section 2: Per-Building Repeater Cards */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="text-xs font-semibold text-slate-900">
                    {solarData.building_mode === 'multiple'
                      ? `Buildings Surveyed at This Site (${displayedBuildings.length})`
                      : 'Building Roof & Electrical Specification'}
                  </h5>
                  {liveMultiSummary.isClusterOpex && (
                    <span className="text-[11px] font-semibold text-blue-700">
                      Clustered OPEX Activated: combined {liveMultiSummary.totalDcKwp} kWp qualifies across {displayedBuildings.length} buildings
                    </span>
                  )}
                </div>

                {displayedBuildings.map((b, idx) => {
                  const m =
                    liveMultiSummary.buildingMetrics[idx] ||
                    computeBuildingSolarMetrics(b, solarData.common, projectAssumptions);
                  const techExpanded = expandedTechIds[b.id] ?? idx === 0;
                  return (
                    <div
                      key={b.id}
                      className="rounded-xl border border-slate-300 bg-white p-3.5 space-y-3"
                    >
                      {/* Building Card Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-mono-tabular text-xs font-semibold text-slate-400">
                            #{idx + 1}
                          </span>
                          <input
                            type="text"
                            value={b.building_code}
                            onChange={(e) => updateBuilding(idx, { building_code: e.target.value })}
                            placeholder="B01"
                            className="w-16 rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular font-semibold"
                          />
                          <input
                            type="text"
                            required
                            value={b.building_name}
                            onChange={(e) => updateBuilding(idx, { building_name: e.target.value })}
                            placeholder="Building name (e.g., Barrack / Office)"
                            className="min-w-[180px] flex-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-900"
                          />
                          <select
                            value={b.roof_type}
                            onChange={(e) =>
                              updateBuilding(idx, {
                                roof_type: e.target.value as VisitFormBuildingItem['roof_type'],
                              })
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
                          >
                            <option value="RCC">RCC</option>
                            <option value="Tin Shed">Tin Shed</option>
                            <option value="Concrete + Tin">Concrete + Tin</option>
                            <option value="Other">Other</option>
                          </select>
                          <select
                            value={b.data_status}
                            onChange={(e) =>
                              updateBuilding(idx, {
                                data_status: e.target.value as VisitFormBuildingItem['data_status'],
                              })
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            <option value="Measured">Measured</option>
                            <option value="Approx">Approx</option>
                            <option value="Not suitable">CAPEX Suggested</option>
                          </select>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <div className="font-mono-tabular text-xs text-slate-700">
                            <strong>{m.usableAreaSqft.toLocaleString()}</strong> sqft
                            {' · '}
                            <strong className="text-emerald-800">{m.dcKwp} kWp</strong>
                            {' / '}
                            <span>{m.acKw} kW AC</span>
                            {' · '}
                            <span className="text-slate-500">{m.panelsCount} pcs</span>
                            {' · '}
                            <span className={`font-sans ${feasibilityColorClass(m.feasibilityCategory)}`}>
                              {m.feasibilityLabel}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => duplicateBuildingCard(idx)}
                            className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-700"
                            title="Duplicate this building as a starting point"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          {solarData.buildings.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeBuildingCard(idx)}
                              className="rounded border border-slate-200 p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              title="Remove building"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Official Solar Site Survey PDF Section 2: Free Space N-S (ft) x E-W (ft) Multi-Zone Measurements */}
                      <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-semibold text-amber-950">
                              Free Space Measurements — North–South (N–S ft) × East–West (E–W ft) <span className="text-rose-600">*</span>
                            </div>
                            <p className="text-[10px] text-amber-800">
                              Every roof zone&apos;s exact N–S and E–W length is required for row-by-column panel design.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const cur = Array.isArray(b.ns_ew_blocks) && b.ns_ew_blocks.length > 0 ? b.ns_ew_blocks : [{ label: 'Zone 1', ns_ft: '', ew_ft: '', area_sqft: 0 }];
                              updateBuilding(idx, {
                                ns_ew_blocks: [...cur, { label: `Zone ${cur.length + 1}`, ns_ft: '', ew_ft: '', area_sqft: 0 }],
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-white px-2 py-1 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            <Plus className="h-3 w-3" /> Add Zone
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {(Array.isArray(b.ns_ew_blocks) && b.ns_ew_blocks.length > 0
                            ? b.ns_ew_blocks
                            : [{ label: 'Zone 1', ns_ft: '', ew_ft: '', area_sqft: 0 }]
                          ).map((blk, bi, arr) => {
                            const nsNum = Number(blk.ns_ft) || 0;
                            const ewNum = Number(blk.ew_ft) || 0;
                            const zoneArea = Math.round(nsNum * ewNum * 100) / 100;
                            const syncBlocks = (nextBlocks: typeof arr) => {
                              const total = Math.round(
                                nextBlocks.reduce((s, x) => s + (Number(x.ns_ft) || 0) * (Number(x.ew_ft) || 0), 0) * 100
                              ) / 100;
                              updateBuilding(idx, {
                                ns_ew_blocks: nextBlocks,
                                ...(total > 0 ? { area_input_mode: 'usable' as const, usable_area_sqft: String(total) } : {}),
                              });
                            };
                            return (
                              <div key={bi} className="grid grid-cols-12 gap-1.5 items-center text-[11px]">
                                <input
                                  type="text"
                                  value={blk.label}
                                  onChange={(e) => {
                                    const next = arr.map((x, xi) => (xi === bi ? { ...x, label: e.target.value } : x));
                                    syncBlocks(next);
                                  }}
                                  placeholder={`Zone ${bi + 1}`}
                                  className="col-span-3 rounded border border-amber-300 bg-white px-2 py-1 text-[11px]"
                                />
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={blk.ns_ft}
                                  onChange={(e) => {
                                    const nsVal = e.target.value;
                                    const next = arr.map((x, xi) =>
                                      xi === bi ? { ...x, ns_ft: nsVal, area_sqft: (Number(nsVal) || 0) * (Number(x.ew_ft) || 0) } : x
                                    );
                                    syncBlocks(next);
                                  }}
                                  placeholder="N–S (ft)"
                                  className="col-span-3 rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                                />
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={blk.ew_ft}
                                  onChange={(e) => {
                                    const ewVal = e.target.value;
                                    const next = arr.map((x, xi) =>
                                      xi === bi ? { ...x, ew_ft: ewVal, area_sqft: (Number(x.ns_ft) || 0) * (Number(ewVal) || 0) } : x
                                    );
                                    syncBlocks(next);
                                  }}
                                  placeholder="E–W (ft)"
                                  className="col-span-3 rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                                />
                                <div className="col-span-2 text-right font-mono-tabular font-semibold text-amber-950">
                                  {zoneArea > 0 ? `${zoneArea.toLocaleString('en-IN')} sf` : '—'}
                                </div>
                                <div className="col-span-1 flex justify-end">
                                  {arr.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => syncBlocks(arr.filter((_, xi) => xi !== bi))}
                                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                      title="Remove zone"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Roof Area Calculation Row (Gross - Obstacle % OR Direct Usable) */}
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6 text-xs items-end">
                        <div className="space-y-1 lg:col-span-2">
                          <span className="font-medium text-slate-700 block">Roof Measurement Mode</span>
                          <div className="grid grid-cols-2 rounded-lg border border-slate-300 bg-slate-100 p-0.5">
                            <button
                              type="button"
                              onClick={() => updateBuilding(idx, { area_input_mode: 'gross' })}
                              className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                                b.area_input_mode === 'gross'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              Gross - Obstacle %
                            </button>
                            <button
                              type="button"
                              onClick={() => updateBuilding(idx, { area_input_mode: 'usable' })}
                              className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                                b.area_input_mode === 'usable'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              Direct Usable Area
                            </button>
                          </div>
                        </div>

                        {b.area_input_mode === 'gross' ? (
                          <>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Gross Roof (sq ft)</span>
                              <input
                                type="number"
                                step="any"
                                value={b.gross_area_sqft}
                                onChange={(e) => updateBuilding(idx, { gross_area_sqft: e.target.value })}
                                placeholder="e.g., 3500"
                                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">
                                Obstacle % (def {DEFAULT_OBSTACLE_PCT}%)
                              </span>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                max="95"
                                value={b.obstacle_pct}
                                onChange={(e) => updateBuilding(idx, { obstacle_pct: e.target.value })}
                                placeholder="30"
                                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </label>
                          </>
                        ) : (
                          <label className="space-y-1 lg:col-span-2">
                            <span className="font-medium text-slate-700">Usable Shadow-Free Area (sq ft)</span>
                            <input
                              type="number"
                              step="any"
                              value={b.usable_area_sqft}
                              onChange={(e) => updateBuilding(idx, { usable_area_sqft: e.target.value })}
                              placeholder="e.g., 2450"
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                            />
                          </label>
                        )}

                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Override kWp (opt)</span>
                          <input
                            type="number"
                            step="any"
                            value={b.proposed_kwp_override}
                            onChange={(e) => updateBuilding(idx, { proposed_kwp_override: e.target.value })}
                            placeholder="Auto /70"
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                          />
                        </label>

                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="space-y-1">
                            <span className="font-medium text-slate-700">Floors</span>
                            <input
                              type="text"
                              value={b.building_floors}
                              onChange={(e) => updateBuilding(idx, { building_floors: e.target.value })}
                              placeholder="4"
                              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono-tabular"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="font-medium text-slate-700">Height (ft)</span>
                            <input
                              type="number"
                              step="any"
                              value={b.building_height_ft}
                              onChange={(e) => updateBuilding(idx, { building_height_ft: e.target.value })}
                              placeholder="45"
                              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono-tabular"
                            />
                          </label>
                        </div>
                      </div>

                      {/* Toggle for Structural, Obstacles & Electrical Tie-in Details */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTechIds((prev) => ({ ...prev, [b.id]: !techExpanded }))
                          }
                          className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
                        >
                          {techExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          Structural, Obstacles &amp; Electrical Tie-in
                          {!techExpanded && (
                            <span className="ml-1.5 font-normal text-slate-400">
                              ({b.roof_condition} · {b.roof_access}
                              {b.obstacles.length > 0 ? ` · ${b.obstacles.length} obstacle(s)` : ''}
                              {b.inverter_db_distance_m ? ` · Run ${b.inverter_db_distance_m}m` : ''})
                            </span>
                          )}
                        </button>
                      </div>

                      {techExpanded && (
                        <div className="space-y-2.5 border-t border-slate-100 pt-2.5 text-xs">
                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Roof Surface</span>
                              <select
                                value={b.roof_surface}
                                onChange={(e) =>
                                  updateBuilding(idx, {
                                    roof_surface: e.target.value as 'Flat' | 'Sloped',
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="Flat">Flat</option>
                                <option value="Sloped">Sloped / Pitched</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Structural Condition</span>
                              <select
                                value={b.roof_condition}
                                onChange={(e) =>
                                  updateBuilding(idx, {
                                    roof_condition: e.target.value as VisitFormBuildingItem['roof_condition'],
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="Good">Good</option>
                                <option value="Average">Average</option>
                                <option value="Weak/Leakage">Weak / Leakage</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Waterproofing</span>
                              <select
                                value={b.waterproofing}
                                onChange={(e) =>
                                  updateBuilding(idx, {
                                    waterproofing: e.target.value as VisitFormBuildingItem['waterproofing'],
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="Yes">Yes</option>
                                <option value="No">No</option>
                                <option value="Unsure">Unsure</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Roof Access</span>
                              <select
                                value={b.roof_access}
                                onChange={(e) =>
                                  updateBuilding(idx, {
                                    roof_access: e.target.value as VisitFormBuildingItem['roof_access'],
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="Stair">Stair</option>
                                <option value="Ladder">Ladder</option>
                                <option value="None">None</option>
                                <option value="Other">Other</option>
                              </select>
                            </label>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Orientation</span>
                              <select
                                value={b.roof_orientation}
                                onChange={(e) => updateBuilding(idx, { roof_orientation: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="South Facing">South Facing</option>
                                <option value="East-West Shed">East-West Shed</option>
                                <option value="North-South Shed">North-South Shed</option>
                                <option value="Flat RCC (Any Azimuth)">Flat RCC (Any Azimuth)</option>
                                <option value="Mixed / Multiple Bays">Mixed / Multiple Bays</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Shading Level</span>
                              <select
                                value={b.shading_level}
                                onChange={(e) => updateBuilding(idx, { shading_level: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              >
                                <option value="None / Clear">None / Clear</option>
                                <option value="Morning / Evening Edge Shade">Morning / Evening Edge Shade</option>
                                <option value="Parapet / Water Tank / Stairhead">Parapet / Water Tank / Stairhead</option>
                                <option value="Adjacent Building / Trees">Adjacent Building / Trees</option>
                                <option value="Heavy Shading (Needs Layout)">Heavy Shading (Needs Layout)</option>
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Cable Run to DB (m)</span>
                              <input
                                type="number"
                                step="any"
                                value={b.inverter_db_distance_m}
                                onChange={(e) => updateBuilding(idx, { inverter_db_distance_m: e.target.value })}
                                placeholder="e.g., 30"
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Inverter Room / MDB</span>
                              <input
                                type="text"
                                value={b.inverter_room}
                                onChange={(e) => updateBuilding(idx, { inverter_room: e.target.value })}
                                placeholder="Ground floor LT room"
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Existing MCCB / Cable</span>
                              <input
                                type="text"
                                value={b.existing_mccb_text}
                                onChange={(e) => updateBuilding(idx, { existing_mccb_text: e.target.value })}
                                placeholder="e.g., 100A / 4x25 RM"
                                className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                              />
                            </label>
                          </div>

                          {(solarData.common.substations.length > 0 || solarData.common.generators.length > 0) && (
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                              {solarData.common.substations.length > 0 && (
                                <label className="space-y-1">
                                  <span className="font-medium text-slate-700">Connected Substation</span>
                                  <select
                                    value={b.assigned_substation_id}
                                    onChange={(e) => updateBuilding(idx, { assigned_substation_id: e.target.value })}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                                  >
                                    <option value="">Auto / Main Substation</option>
                                    {solarData.common.substations.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.label} {s.kva ? `(${s.kva} kVA)` : ''}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              {solarData.common.generators.length > 0 && (
                                <div className="space-y-1">
                                  <span className="font-medium text-slate-700 block">Backup Generators Tied</span>
                                  <div className="flex flex-wrap gap-2.5 pt-0.5">
                                    {solarData.common.generators.map((g) => {
                                      const checked = b.assigned_generator_ids.includes(g.id);
                                      return (
                                        <label key={g.id} className="inline-flex items-center gap-1 cursor-pointer text-[11px]">
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={(e) => {
                                              const nextIds = e.target.checked
                                                ? [...b.assigned_generator_ids, g.id]
                                                : b.assigned_generator_ids.filter((id) => id !== g.id);
                                              updateBuilding(idx, { assigned_generator_ids: nextIds });
                                            }}
                                          />
                                          <span>{g.label}{g.kva ? ` (${g.kva} kVA)` : ''}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          <div className="space-y-1">
                            <span className="font-medium text-slate-700 block">Roof Obstacles</span>
                            <div className="flex flex-wrap gap-x-3 gap-y-1">
                              {VISIT_OBSTACLE_OPTIONS.map((obs) => {
                                const checked = b.obstacles.includes(obs);
                                return (
                                  <label key={obs} className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-slate-700">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        const nextObs = e.target.checked
                                          ? [...b.obstacles, obs]
                                          : b.obstacles.filter((x) => x !== obs);
                                        updateBuilding(idx, { obstacles: nextObs });
                                      }}
                                    />
                                    <span>{obs}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Other Obstacles / Existing Cable Note</span>
                              <input
                                type="text"
                                value={b.obstacles_other}
                                onChange={(e) => updateBuilding(idx, { obstacles_other: e.target.value })}
                                placeholder="Other obstructions on this roof..."
                                className="w-full rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="font-medium text-slate-700">Building Remarks / Structural Notes</span>
                              <input
                                type="text"
                                value={b.safety_observations}
                                onChange={(e) => updateBuilding(idx, { safety_observations: e.target.value })}
                                placeholder="Leakage risk, skylight clearances, truss condition..."
                                className="w-full rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Sync on Save Control */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-emerald-950">
                  <input
                    type="checkbox"
                    checked={solarData.sync_to_solar}
                    onChange={(e) =>
                      setSolarData((prev) => ({ ...prev, sync_to_solar: e.target.checked }))
                    }
                  />
                  <span>
                    Sync building measurements &amp; power profile into Feasibility, Excel (.xlsx) &amp; BOQ on Save
                  </span>
                </label>
                <span className="text-[11px] text-emerald-800">
                  {selectedSiteObj
                    ? `Target Site: ${selectedSiteObj.site_code} — ${selectedSiteObj.site_name}`
                    : sites.length === 1
                      ? `Auto-links to: ${sites[0].site_code} — ${sites[0].site_name}`
                      : sites.length === 0
                        ? 'Auto-creates S01 Site if unlocked'
                        : 'Select Linked Site above to sync'}
                </span>
              </div>
            </div>
          )}

          {/* NON-SOLAR DYNAMIC GROUPED FIELDS */}
          {formType !== 'solar_site_visit' &&
            groupedFields.map(([groupName, groupInfo]) => (
              <div key={groupName} className="space-y-2.5 border-t border-slate-200 pt-3">
                <h5 className="text-xs font-semibold text-slate-800">
                  {lang === 'bn' ? groupInfo.labelBn : groupName}
                </h5>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  {groupInfo.fields.map((field) => {
                    const val = dataMap[field.key] ?? '';
                    const updateField = (next: string) =>
                      setDataMap((prev) => ({ ...prev, [field.key]: next }));
                    return (
                      <label
                        key={field.key}
                        className={`space-y-1 ${field.span === 2 ? 'sm:col-span-2' : ''}`}
                      >
                        <span className="flex items-center justify-between gap-2 font-medium text-slate-700">
                          <span>{lang === 'bn' ? field.labelBn : field.label}</span>
                          {field.unit && (
                            <span className="font-mono-tabular text-[10px] font-normal text-slate-400">
                              {field.unit}
                            </span>
                          )}
                        </span>
                        {field.kind === 'select' ? (
                          <select
                            value={val}
                            onChange={(e) => updateField(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="">Select...</option>
                            {(field.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.kind === 'textarea' ? (
                          <textarea
                            rows={2}
                            value={val}
                            onChange={(e) => updateField(e.target.value)}
                            placeholder={field.placeholder}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        ) : (
                          <input
                            type={field.kind === 'number' ? 'number' : field.kind === 'date' ? 'date' : 'text'}
                            step={field.kind === 'number' ? 'any' : undefined}
                            value={val}
                            onChange={(e) => updateField(e.target.value)}
                            placeholder={field.placeholder}
                            className={`w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs ${
                              field.kind === 'number' || field.kind === 'date' ? 'font-mono-tabular' : ''
                            }`}
                          />
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}

          {/* Summary & Action Items */}
          <div className="space-y-3 border-t border-slate-200 pt-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-800">
                {lang === 'bn' ? 'সারসংক্ষেপ ও পরামর্শ' : 'Summary & Recommendation'}
              </span>
              <textarea
                rows={2}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Key findings, feasibility conclusion, next steps..."
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>

            <div className="space-y-2">
              <div className="font-semibold text-slate-800">
                {lang === 'bn' ? 'পরবর্তী করণীয় (1-Click এ টাস্ক হবে)' : 'Follow-Up Action Items (convertible to Workflow Tasks)'}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={actionDraft}
                  onChange={(e) => setActionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (actionDraft.trim()) {
                        setActionItems((prev) => [...prev, actionDraft.trim()]);
                        setActionDraft('');
                      }
                    }
                  }}
                  placeholder="e.g., Collect last 12 months electricity bills"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (actionDraft.trim()) {
                      setActionItems((prev) => [...prev, actionDraft.trim()]);
                      setActionDraft('');
                    }
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Add Item
                </button>
              </div>
              {actionItems.length > 0 && (
                <ul className="divide-y divide-slate-200 border-y border-slate-200 bg-white rounded-lg">
                  {actionItems.map((item, idx) => (
                    <li key={`${item}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-1.5">
                      <span className="text-slate-800">
                        <span className="mr-1.5 font-mono-tabular text-slate-400">{idx + 1}.</span>
                        {item}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActionItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <span className="text-[11px] text-slate-500">
              Fields marked <span className="font-semibold text-rose-600">*</span> are mandatory before full save.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void executeSave(true)}
                className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-60"
              >
                Save as Draft
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Visit Form'}
              </button>
            </div>
          </div>
        </form>
        </SafeModalBackdrop>
      )}

      {/* Saved Forms List */}
      {filteredForms.length === 0 ? (
        !editorOpen && (
          <div className="rounded-lg border border-dashed border-slate-300 px-5 py-8 text-center space-y-2.5">
            <p className="text-xs text-slate-600">
              {lang === 'bn'
                ? 'এখনো কোনো সাইট ভিজিট বা সার্ভে ফর্ম যোগ করা হয়নি।'
                : 'No field visit or technical survey forms recorded yet.'}
            </p>
            <button
              type="button"
              onClick={() => resetForNew(null)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {`Create First ${VISIT_FORM_TEMPLATES[getDefaultVisitFormType(project)].shortLabel}`}
            </button>
          </div>
        )
      ) : (
        <div className="divide-y divide-slate-200 border-t border-slate-200">
          {filteredForms.map((form) => {
            const tpl = VISIT_FORM_TEMPLATES[form.form_type] || VISIT_FORM_TEMPLATES.meeting_note;
            const site = form.site_id ? sites.find((s) => s.id === form.site_id) || null : null;
            const actions = safeParseActionItems(form.action_items_json);
            const isSolarForm = form.form_type === 'solar_site_visit';
            const structured = isSolarForm ? parseVisitFormStructured(form.data_json, project, site) : null;
            const solarSum = structured ? computeMultiBuildingVisitSummary(structured, projectAssumptions) : null;
            const solarEst = isSolarForm ? computeSolarEstimate(form.data_json, projectAssumptions) : null;

            const statusText =
              form.status === 'approved'
                ? 'Approved'
                : form.status === 'completed'
                  ? 'Completed'
                  : 'Draft';
            const statusColor =
              form.status === 'approved'
                ? 'text-emerald-700'
                : form.status === 'completed'
                  ? 'text-blue-700'
                  : 'text-amber-700';

            return (
              <div key={form.id} className="py-3.5 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="font-medium text-slate-700">{tpl.shortLabel}</span>
                      {isSolarForm && structured && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-indigo-700">
                            {structured.building_mode === 'multiple'
                              ? `Multiple Buildings (${structured.buildings.length})`
                              : 'Single Building'}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatDateDMY(form.visit_date)}</span>
                      {site && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {site.site_code} {site.site_name}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                      {structured?.last_synced_at && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700">
                            Synced {formatDateDMY(structured.last_synced_at.slice(0, 10))}
                          </span>
                        </>
                      )}
                    </div>
                    <h4 className="mt-0.5 text-sm font-semibold text-slate-900">
                      {form.title || tpl.label}
                    </h4>
                    {(form.visited_by || form.location_summary || form.contact_person) && (
                      <div className="mt-0.5 text-xs text-slate-600">
                        {[
                          form.visited_by ? `By ${form.visited_by}` : '',
                          form.location_summary || '',
                          [form.contact_person, form.contact_number].filter(Boolean).join(' '),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {isSolarForm && (
                      <button
                        type="button"
                        disabled={syncingFormId === form.id}
                        onClick={() => handleManualSyncForm(form)}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap disabled:opacity-60"
                        title="Sync buildings & shared power profile to Feasibility, Excel & BOQ"
                      >
                        <RefreshCw className={`h-3 w-3 ${syncingFormId === form.id ? 'animate-spin' : ''}`} />
                        {syncingFormId === form.id ? 'Syncing...' : 'Sync Feasibility'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => printVisitFormA4(form, project, site)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      title="Print / Save A4 PDF"
                    >
                      <Printer className="h-3 w-3" /> Print PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openWhatsAppChat({
                          phone: form.contact_number || project.client_contact,
                          text: buildVisitFormWhatsAppText(form, project, site),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                    >
                      <MessageCircle className="h-3 w-3" /> WhatsApp
                    </button>
                    {actions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleConvertActionsToTasks(form)}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                        title="Add all action items into Project Workflow Tasks"
                      >
                        <ListPlus className="h-3 w-3" /> To Tasks ({actions.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(form)}
                      className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-700"
                      title="Edit form"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openDuplicate(form)}
                      className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      title="Duplicate form"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onRequirePassword(
                          'delete',
                          `Delete visit form "${form.title || tpl.shortLabel}"`,
                          async (password) => {
                            await apiRequest(`/api/projects/${project.id}/visit-forms/${form.id}`, {
                              method: 'DELETE',
                              body: { password },
                            });
                            await onRefresh();
                          }
                        )
                      }
                      className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      title="Delete form"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Key Highlights Line */}
                {solarEst && solarSum && structured && (
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700 font-mono-tabular">
                      <span>
                        <span className="font-sans text-slate-500">Total: </span>
                        <strong>{solarEst.estimatedKwp} kWp DC / {solarEst.recommendedInverterKw} kW AC</strong>
                      </span>
                      <span>{solarSum.totalUsableSqft.toLocaleString()} sq ft usable</span>
                      <span>{solarEst.monthlyGenerationKwh.toLocaleString()} kWh/mo</span>
                      <span className={`font-sans font-semibold ${solarSum.isClusterOpex ? 'text-blue-700' : 'text-emerald-800'}`}>
                        {solarSum.siteFeasibilityLabel}
                      </span>
                      {solarEst.estimatedMonthlySavingBdt !== null && (
                        <span className="text-emerald-700">
                          ~BDT {solarEst.estimatedMonthlySavingBdt.toLocaleString()}/mo
                        </span>
                      )}
                      {structured.common.discom && (
                        <span className="font-sans text-slate-500">{structured.common.discom}</span>
                      )}
                    </div>
                    {structured.buildings.length > 1 && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                        {structured.buildings.map((b, i) => {
                          const bm = solarSum.buildingMetrics[i];
                          return (
                            <span key={b.id} className="font-mono-tabular">
                              <span className="font-sans font-medium text-slate-700">{b.building_name}:</span>{' '}
                              {bm.usableAreaSqft} sqft ({bm.dcKwp} kWp)
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {form.summary && <p className="text-xs text-slate-600">{form.summary}</p>}

                {actions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                      <CheckCircle2 className="h-3 w-3 text-slate-400" />
                      Action Items:
                    </span>
                    {actions.slice(0, 3).map((a, i) => (
                      <span key={`${a}-${i}`} className="truncate max-w-[260px]">
                        {i + 1}. {a}
                      </span>
                    ))}
                    {actions.length > 3 && <span className="text-slate-400">+{actions.length - 3} more</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {missingFieldsModal && (
        <SafeModalBackdrop
          open
          onClose={() => setMissingFieldsModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl text-xs">
            <div className="flex items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-4 py-3">
              <div className="flex items-center gap-2 text-rose-900 font-semibold text-sm">
                <AlertTriangle className="h-4 w-4 text-rose-700" />
                Mandatory Survey Data Missing ({missingFieldsModal.length})
              </div>
              <button
                type="button"
                onClick={() => setMissingFieldsModal(null)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded p-1 text-rose-700 hover:bg-rose-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 max-h-[60vh] overflow-y-auto">
              <p className="text-slate-600">
                Please complete these required fields before saving the survey form (or use &ldquo;Save as Draft&rdquo; to save partially):
              </p>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/70">
                {missingFieldsModal.map((it, i) => (
                  <li key={`${it.section}-${it.field}-${i}`} className="flex items-start justify-between gap-2 px-3 py-2">
                    <span className="font-medium text-slate-900">{it.field}</span>
                    <span className="text-[11px] text-slate-500 shrink-0">{it.section}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
              <button
                type="button"
                onClick={() => {
                  setMissingFieldsModal(null);
                  void executeSave(true);
                }}
                className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100"
              >
                Save as Draft Instead
              </button>
              <button
                type="button"
                onClick={() => setMissingFieldsModal(null)}
                className="rounded-md bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800"
              >
                Fill Missing Data
              </button>
            </div>
          </div>
        </SafeModalBackdrop>
      )}
    </div>
  );
};
