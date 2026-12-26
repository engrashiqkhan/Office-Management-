import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  GitMerge,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  computeFreeSpaceSignature,
  ELECTRICAL_PHOTO_CHECKLIST,
  POWER_LINE_OBSTACLES,
  ROOF_OBSTACLE_OPTIONS,
  ROOF_PHOTO_CHECKLIST,
  round2,
} from '../lib/solarCalculations';
import type { Project } from '../types/office';
import {
  SolarDuplicateResolverModal,
  type DuplicateCandidateItem,
  type DuplicateDiffItem,
  type DuplicateResolutionAction,
} from './SolarDuplicateResolverModal';

export interface ImportRoofBlock {
  id: string;
  label: string;
  ns_ft: number | null;
  ew_ft: number | null;
  area_sqft: number;
  manual_override: boolean;
}

export interface ImportContact {
  id: string;
  name: string;
  designation: string;
  mobile: string;
  role: string;
}

export interface ImportPreviewRow {
  rowKey: string;
  sourceRowNumber: number;
  include: boolean;
  updateLater: boolean;
  siteName: string;
  division: string;
  siteMatchStatus: 'matched_existing' | 'will_create_new';
  matchedSiteId: number | null;
  matchedSiteCode: string;
  buildingName: string;
  buildingMatchStatus: 'matched_existing' | 'will_create_new';
  matchedBuildingId: number | null;
  surveyDate: string;
  gpsCoords: string;
  contacts: ImportContact[];
  surveyorName: string;
  surveyorMobile: string;
  buildingHeightFt: string;
  numFloors: string;
  roofType: 'RCC' | 'Tin Shed' | 'Concrete + Tin' | 'Other';
  roofTypeExplicit: boolean;
  roofAccess: 'Stair' | 'Ladder' | 'None' | 'Other' | '';
  roofSurface: 'Flat' | 'Sloped' | '';
  roofCondition: 'Good' | 'Average' | 'Weak/Leakage' | '';
  waterproofing: 'Yes' | 'No' | 'Unsure' | '';
  obstacles: string[];
  obstaclesOther: string;
  obstaclesChecked: boolean;
  roofPhotos: string[];
  roofBlocks: ImportRoofBlock[];
  totalUsableAreaSqft: number;
  dataStatus: 'Measured' | 'Approx' | 'Not suitable';
  utility: string;
  substationKva: string;
  voltageRatio: string;
  mdbBusbarA: string;
  mdbLocation: string;
  sanctionedLoadKw: string;
  avgMonthlyKwh: string;
  tariffCategory: string;
  earthing: 'Yes' | 'No' | '';
  phase: '1-phase' | '3-phase' | '';
  spareBreaker: 'Yes' | 'No' | '';
  substationToBuilding: 'Overhead' | 'Underground' | 'Both' | '';
  generatorKva: string;
  pf: string;
  atsAvailable: 'Yes' | 'No' | '';
  existingMccbText: string;
  existingCableText: string;
  electricalPhotos: string[];
  newLineNeeded: 'Yes' | 'No' | '';
  newLineMethod: 'Overhead' | 'Underground' | '';
  newLineLengthRm: string;
  newLineObstacles: string[];
  newLineRoute: string;
  remarks: string;
  missingFields: string[];
  mismatchWarnings?: string[];
  keepSeparate?: boolean;
  mergeTargetBuildingId?: number | null;
}

export interface ExistingBuildingSnapshot {
  id: number;
  site_id: number;
  site_name: string;
  building_name: string;
  total_usable_area_sqft: number;
  roof_type: string;
  gps_coords: string;
  existing_mccb_text: string;
  existing_cable_text: string;
  remarks: string;
}

export interface SolarExcelAiAuditInfo {
  usedAi: boolean;
  status: 'verified' | 'warnings' | 'fallback';
  summary: string;
  warnings: string[];
  correctedColumns: string[];
}

export interface SolarExcelPreviewPayload {
  fileName: string;
  sheetName: string;
  headerRowNumber: number;
  headers: string[];
  detectedColumns: Array<{ field: string; columnIndex: number; headerLabel: string }>;
  defaultSiteSuggestion: string;
  hasSiteColumn: boolean;
  totalRows: number;
  rowsWithMissingCount: number;
  existingSites: Array<{ id: number; site_code: string; site_name: string; division: string }>;
  existingBuildingsSnapshot?: ExistingBuildingSnapshot[];
  rows: ImportPreviewRow[];
  warnings?: string[];
  aiAudit?: SolarExcelAiAuditInfo;
}

interface CommitResult {
  ok: boolean;
  sitesCreated: number;
  sitesMatched: number;
  buildingsCreated: number;
  buildingsUpdated: number;
  updateLaterCount: number;
  totalProcessed: number;
}

interface Props {
  project: Project;
  preview: SolarExcelPreviewPayload;
  initialTargetSiteId?: number | null;
  onClose: () => void;
  onCommitted: (result: CommitResult) => Promise<void>;
}

const calcRowArea = (blocks: ImportRoofBlock[], fallback: number): number => {
  const sum = blocks.reduce((acc, b) => acc + (Number(b.area_sqft) || 0), 0);
  return round2(sum > 0 ? sum : fallback || 0);
};

const computeClientMissing = (r: ImportPreviewRow): string[] => {
  if (r.dataStatus === 'Not suitable') return [];
  const miss: string[] = [];
  const hasNsEw = r.roofBlocks.some((b) => (b.ns_ft ?? 0) > 0 && (b.ew_ft ?? 0) > 0);
  if (!hasNsEw && r.totalUsableAreaSqft <= 0) miss.push('N-S / E-W Measurement');
  if (!r.gpsCoords.trim()) miss.push('GPS');
  if (!r.contacts.some((c) => c.name.trim() || c.mobile.trim())) miss.push('Contact Person');
  if (!r.surveyDate.trim()) miss.push('Survey Date');
  if (!r.roofAccess) miss.push('Roof Access');
  if (!r.roofSurface) miss.push('Roof Surface');
  if (!r.roofCondition) miss.push('Roof Condition');
  if (!r.waterproofing) miss.push('Waterproofing');
  if (!r.obstaclesChecked && r.obstacles.length === 0 && !r.obstaclesOther.trim()) miss.push('Obstacles Tick');
  if (!r.phase) miss.push('Phase');
  if (!r.earthing) miss.push('Earthing');
  if (!r.spareBreaker) miss.push('Spare Breaker');
  if (!r.existingMccbText.trim()) miss.push('Existing MCCB');
  if (!r.existingCableText.trim()) miss.push('Existing Cable');
  if (!r.newLineNeeded) miss.push('New Line Needed');
  return miss;
};

const formatZonePlus = (blocks: ImportRoofBlock[]): string => {
  if (!blocks.length) return 'No zone';
  return blocks
    .map((b, i) => {
      const lbl = b.label || `Z${i + 1}`;
      return b.ns_ft != null && b.ew_ft != null
        ? `${lbl}: ${b.ns_ft}×${b.ew_ft}`
        : `${lbl}: ${b.area_sqft} ft²`;
    })
    .join(' + ');
};

export const SolarExcelImportWizardModal: React.FC<Props> = ({
  project,
  preview,
  initialTargetSiteId = null,
  onClose,
  onCommitted,
}) => {
  const lockedExistingSite =
    initialTargetSiteId != null
      ? preview.existingSites.find((x) => x.id === initialTargetSiteId) || null
      : null;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [rows, setRows] = useState<ImportPreviewRow[]>(() => preview.rows);
  const [targetMode, setTargetMode] = useState<'auto_from_excel' | 'force_site'>(
    lockedExistingSite ? 'force_site' : preview.hasSiteColumn ? 'auto_from_excel' : 'force_site'
  );
  const [forcedSiteChoice, setForcedSiteChoice] = useState<string>(() =>
    lockedExistingSite
      ? String(lockedExistingSite.id)
      : preview.existingSites.length > 0
      ? String(preview.existingSites[0].id)
      : '__new__'
  );
  const [newForcedSiteName, setNewForcedSiteName] = useState(preview.defaultSiteSuggestion || '');
  const [newForcedDivision, setNewForcedDivision] = useState('');
  const [upsertMode, setUpsertMode] = useState<'update_existing' | 'create_new_only'>('update_existing');
  const [rowFilter, setRowFilter] = useState<'missing' | 'all'>('missing');
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CommitResult | null>(null);
  const [resolvedDupKeys, setResolvedDupKeys] = useState<Record<string, DuplicateResolutionAction>>({});
  const [dupModalDismissed, setDupModalDismissed] = useState(false);
  const [showDupModal, setShowDupModal] = useState(false);

  // Bulk apply tick-marks bar state
  const [bulk, setBulk] = useState({
    surveyDate: '',
    roofType: '' as '' | ImportPreviewRow['roofType'],
    roofAccess: '' as ImportPreviewRow['roofAccess'],
    roofSurface: '' as ImportPreviewRow['roofSurface'],
    roofCondition: '' as ImportPreviewRow['roofCondition'],
    waterproofing: '' as ImportPreviewRow['waterproofing'],
    phase: '' as ImportPreviewRow['phase'],
    earthing: '' as ImportPreviewRow['earthing'],
    spareBreaker: '' as ImportPreviewRow['spareBreaker'],
    atsAvailable: '' as ImportPreviewRow['atsAvailable'],
    newLineNeeded: '' as ImportPreviewRow['newLineNeeded'],
  });

  const updateRow = (key: string, fn: (r: ImportPreviewRow) => ImportPreviewRow) => {
    setRows((prev) =>
      prev.map((item) => {
        if (item.rowKey !== key) return item;
        const next = fn(item);
        next.totalUsableAreaSqft = calcRowArea(next.roofBlocks, next.totalUsableAreaSqft);
        next.missingFields = computeClientMissing(next);
        return next;
      })
    );
  };

  const deleteRow = (key: string) => {
    setRows((prev) => prev.filter((item) => item.rowKey !== key));
  };

  const removeUncheckedRows = () => {
    setRows((prev) => prev.filter((item) => item.include));
  };

  const toggleArr = (arr: string[], val: string) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const includedRows = useMemo(() => rows.filter((r) => r.include), [rows]);
  const uncheckedCount = useMemo(() => rows.filter((r) => !r.include).length, [rows]);

  // Duplicate Name Detection across existing DB buildings AND intra-batch rows
  const duplicateAnalysis = useMemo(() => {
    const norm = (s: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const snapList = preview.existingBuildingsSnapshot || [];
    const snapByKey = new Map<string, ExistingBuildingSnapshot>();
    const forcedSiteObj =
      targetMode === 'force_site' && forcedSiteChoice !== '__new__'
        ? preview.existingSites.find((s) => String(s.id) === forcedSiteChoice) || null
        : null;
    for (const b of snapList) {
      snapByKey.set(`${norm(b.site_name)}::${norm(b.building_name)}`, b);
    }

    const cmpFieldDiffs = (
      base: { area: number; roofType: string; gps: string; mccb: string; cable: string; remarks: string },
      inc: { area: number; roofType: string; gps: string; mccb: string; cable: string; remarks: string }
    ): DuplicateDiffItem[] => {
      const diffs: DuplicateDiffItem[] = [];
      if (Math.round(base.area * 100) / 100 !== Math.round(inc.area * 100) / 100) {
        diffs.push({
          field: 'area',
          label: 'Total Area (sq ft)',
          existingVal: String(round2(base.area)),
          incomingVal: String(round2(inc.area)),
        });
      }
      if (norm(base.roofType) !== norm(inc.roofType)) {
        diffs.push({ field: 'roofType', label: 'Roof Type', existingVal: base.roofType || '—', incomingVal: inc.roofType || '—' });
      }
      if (norm(base.gps) !== norm(inc.gps)) {
        diffs.push({ field: 'gps', label: 'GPS Coords', existingVal: base.gps || '—', incomingVal: inc.gps || '—' });
      }
      if (norm(base.mccb) !== norm(inc.mccb)) {
        diffs.push({ field: 'mccb', label: 'Existing MCCB', existingVal: base.mccb || '—', incomingVal: inc.mccb || '—' });
      }
      if (norm(base.cable) !== norm(inc.cable)) {
        diffs.push({ field: 'cable', label: 'Existing Cable', existingVal: base.cable || '—', incomingVal: inc.cable || '—' });
      }
      if (norm(base.remarks) !== norm(inc.remarks)) {
        diffs.push({ field: 'remarks', label: 'Remarks', existingVal: base.remarks || '—', incomingVal: inc.remarks || '—' });
      }
      return diffs;
    };

    const items: DuplicateCandidateItem[] = [];
    const metaByRowKey = new Map<
      string,
      { source: 'existing' | 'batch'; targetBuildingId?: number | null; targetRowKey?: string | null; duplicateType: 'exact' | 'diff' }
    >();
    const seenBatch = new Map<string, ImportPreviewRow>();

    for (const r of rows) {
      if (r.keepSeparate) continue;
      const effectiveSite =
        targetMode === 'force_site'
          ? forcedSiteObj
            ? forcedSiteObj.site_name
            : newForcedSiteName.trim() || preview.defaultSiteSuggestion
          : r.siteName;
      const key = `${norm(effectiveSite)}::${norm(r.buildingName)}`;
      const existingMatch =
        snapByKey.get(key) ||
        (forcedSiteObj ? snapList.find((b) => b.site_id === forcedSiteObj.id && norm(b.building_name) === norm(r.buildingName)) : undefined);
      const batchMatch = seenBatch.get(key);
      const incVals = {
        area: Number(r.totalUsableAreaSqft || 0),
        roofType: r.roofType || 'RCC',
        gps: r.gpsCoords || '',
        mccb: r.existingMccbText || '',
        cable: r.existingCableText || '',
        remarks: r.remarks || '',
      };

      if (existingMatch) {
        const diffs = cmpFieldDiffs(
          {
            area: Number(existingMatch.total_usable_area_sqft || 0),
            roofType: existingMatch.roof_type || 'RCC',
            gps: existingMatch.gps_coords || '',
            mccb: existingMatch.existing_mccb_text || '',
            cable: existingMatch.existing_cable_text || '',
            remarks: existingMatch.remarks || '',
          },
          incVals
        );
        const dupType = diffs.length === 0 ? 'exact' : 'diff';
        metaByRowKey.set(r.rowKey, { source: 'existing', targetBuildingId: existingMatch.id, duplicateType: dupType });
        items.push({
          id: r.rowKey,
          title: r.buildingName,
          subtitle: `Site: ${effectiveSite}`,
          sourceLabel: 'Matches Saved Building in Project',
          duplicateType: dupType,
          diffs,
          recommendedAction: dupType === 'exact' ? 'remove' : 'merge',
          initialAction: resolvedDupKeys[r.rowKey] || (dupType === 'exact' ? 'remove' : 'merge'),
          allowKeepSeparate: true,
        });
      } else if (batchMatch) {
        const diffs = cmpFieldDiffs(
          {
            area: Number(batchMatch.totalUsableAreaSqft || 0),
            roofType: batchMatch.roofType || 'RCC',
            gps: batchMatch.gpsCoords || '',
            mccb: batchMatch.existingMccbText || '',
            cable: batchMatch.existingCableText || '',
            remarks: batchMatch.remarks || '',
          },
          incVals
        );
        const dupType = diffs.length === 0 ? 'exact' : 'diff';
        metaByRowKey.set(r.rowKey, { source: 'batch', targetRowKey: batchMatch.rowKey, duplicateType: dupType });
        items.push({
          id: r.rowKey,
          title: r.buildingName,
          subtitle: `Site: ${effectiveSite}`,
          sourceLabel: `Duplicate of Row #${batchMatch.sourceRowNumber} in Same File`,
          duplicateType: dupType,
          diffs,
          recommendedAction: dupType === 'exact' ? 'remove' : 'merge',
          initialAction: resolvedDupKeys[r.rowKey] || (dupType === 'exact' ? 'remove' : 'merge'),
          allowKeepSeparate: true,
        });
      } else {
        seenBatch.set(key, r);
      }
    }

    return { items, metaByRowKey };
  }, [rows, targetMode, forcedSiteChoice, newForcedSiteName, preview.existingBuildingsSnapshot, preview.existingSites, preview.defaultSiteSuggestion, resolvedDupKeys]);

  const unresolvedDupCount = useMemo(
    () => duplicateAnalysis.items.filter((it) => !resolvedDupKeys[it.id]).length,
    [duplicateAnalysis.items, resolvedDupKeys]
  );

  const handleApplyDuplicateChoices = (choices: Record<string, DuplicateResolutionAction>) => {
    const nextResolved: Record<string, DuplicateResolutionAction> = { ...resolvedDupKeys, ...choices };
    setRows((prev) => {
      const toDelete = new Set<string>();
      const mergeIntoBatch = new Map<string, ImportPreviewRow[]>();

      for (const r of prev) {
        const act = choices[r.rowKey];
        if (!act) continue;
        const meta = duplicateAnalysis.metaByRowKey.get(r.rowKey);
        if (act === 'remove') {
          toDelete.add(r.rowKey);
        } else if (act === 'merge' && meta?.source === 'batch' && meta.targetRowKey) {
          const list = mergeIntoBatch.get(meta.targetRowKey) || [];
          list.push(r);
          mergeIntoBatch.set(meta.targetRowKey, list);
          toDelete.add(r.rowKey);
        }
      }

      return prev
        .filter((r) => !toDelete.has(r.rowKey))
        .map((r) => {
          const act = choices[r.rowKey];
          const meta = duplicateAnalysis.metaByRowKey.get(r.rowKey);
          let updated = { ...r };

          const batchSources = mergeIntoBatch.get(r.rowKey);
          if (batchSources && batchSources.length > 0) {
            for (const src of batchSources) {
              updated = {
                ...updated,
                gpsCoords: updated.gpsCoords || src.gpsCoords,
                surveyDate: updated.surveyDate || src.surveyDate,
                existingMccbText: updated.existingMccbText || src.existingMccbText,
                existingCableText: updated.existingCableText || src.existingCableText,
                roofBlocks: updated.roofBlocks.length > 0 ? updated.roofBlocks : src.roofBlocks,
                totalUsableAreaSqft: updated.totalUsableAreaSqft > 0 ? updated.totalUsableAreaSqft : src.totalUsableAreaSqft,
                remarks: [updated.remarks, src.remarks].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' | '),
              };
            }
            updated.missingFields = computeClientMissing(updated);
          }

          if (act === 'keep_separate') {
            updated.keepSeparate = true;
            updated.mergeTargetBuildingId = null;
          } else if (act === 'merge' && meta?.source === 'existing' && meta.targetBuildingId) {
            updated.keepSeparate = false;
            updated.mergeTargetBuildingId = meta.targetBuildingId;
          }
          return updated;
        });
    });

    setResolvedDupKeys(nextResolved);
    setShowDupModal(false);
    setDupModalDismissed(true);
  };
  const missingIncludedCount = useMemo(
    () => includedRows.filter((r) => r.missingFields.length > 0 && !r.updateLater).length,
    [includedRows]
  );

  const step2VisibleRows = useMemo(
    () =>
      rowFilter === 'missing'
        ? includedRows.filter((r) => r.missingFields.length > 0)
        : includedRows,
    [includedRows, rowFilter]
  );

  const handleBulkApply = () => {
    setRows((prev) =>
      prev.map((r) => {
        if (!r.include) return r;
        const next: ImportPreviewRow = {
          ...r,
          surveyDate: bulk.surveyDate || r.surveyDate,
          roofType: bulk.roofType || r.roofType,
          roofTypeExplicit: bulk.roofType ? true : r.roofTypeExplicit,
          roofAccess: bulk.roofAccess || r.roofAccess,
          roofSurface: bulk.roofSurface || r.roofSurface,
          roofCondition: bulk.roofCondition || r.roofCondition,
          waterproofing: bulk.waterproofing || r.waterproofing,
          phase: bulk.phase || r.phase,
          earthing: bulk.earthing || r.earthing,
          spareBreaker: bulk.spareBreaker || r.spareBreaker,
          atsAvailable: bulk.atsAvailable || r.atsAvailable,
          newLineNeeded: bulk.newLineNeeded || r.newLineNeeded,
        };
        next.missingFields = computeClientMissing(next);
        return next;
      })
    );
  };

  const handleMarkAllLater = () => {
    setRows((prev) =>
      prev.map((r) => (r.include && r.missingFields.length > 0 ? { ...r, updateLater: true } : r))
    );
  };

  // Cross-site Free-Space Auto-Grouping across ALL selected buildings (even across different sites)
  type GroupDefaults = {
    buildingHeightFt: string;
    numFloors: string;
    roofType: '' | ImportPreviewRow['roofType'];
    roofAccess: ImportPreviewRow['roofAccess'];
    roofSurface: ImportPreviewRow['roofSurface'];
    roofCondition: ImportPreviewRow['roofCondition'];
    waterproofing: ImportPreviewRow['waterproofing'];
  };
  const [groupDefaults, setGroupDefaults] = useState<Record<string, GroupDefaults>>({});
  const [appliedGroupKeys, setAppliedGroupKeys] = useState<Record<string, boolean>>({});
  const [verifiedVerifyRows, setVerifiedVerifyRows] = useState<Record<string, boolean>>({});

  const freeSpaceGroups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; exactDims: boolean; rows: ImportPreviewRow[] }>();
    for (const r of includedRows) {
      const sig = computeFreeSpaceSignature(r.roofBlocks, r.totalUsableAreaSqft);
      if (!sig.key) continue;
      const existing = map.get(sig.key);
      if (existing) {
        existing.rows.push(r);
      } else {
        map.set(sig.key, {
          key: sig.key,
          label: sig.label,
          exactDims: sig.key.startsWith('dims:'),
          rows: [r],
        });
      }
    }
    return Array.from(map.values()).filter((g) => g.rows.length >= 2);
  }, [includedRows]);

  const getGroupDefault = (g: { key: string; rows: ImportPreviewRow[] }): GroupDefaults => {
    const existing = groupDefaults[g.key];
    if (existing) return existing;
    const seed = g.rows.find((r) => r.buildingHeightFt || r.numFloors || r.roofAccess) || g.rows[0];
    return {
      buildingHeightFt: seed?.buildingHeightFt || '',
      numFloors: seed?.numFloors || '',
      roofType: seed?.roofTypeExplicit ? seed.roofType : '',
      roofAccess: seed?.roofAccess || '',
      roofSurface: seed?.roofSurface || '',
      roofCondition: seed?.roofCondition || '',
      waterproofing: seed?.waterproofing || '',
    };
  };

  const updateGroupDefault = (
    g: { key: string; rows: ImportPreviewRow[] },
    patch: Partial<GroupDefaults>
  ) => {
    setGroupDefaults((prev) => ({
      ...prev,
      [g.key]: { ...getGroupDefault(g), ...patch },
    }));
  };

  const applyGroupToPending = (g: { key: string; rows: ImportPreviewRow[] }) => {
    const def = getGroupDefault(g);
    const keySet = new Set(g.rows.map((r) => r.rowKey));
    setRows((prev) =>
      prev.map((r) => {
        if (!keySet.has(r.rowKey)) return r;
        const next: ImportPreviewRow = {
          ...r,
          buildingHeightFt: def.buildingHeightFt || r.buildingHeightFt,
          numFloors: def.numFloors || r.numFloors,
          roofType: def.roofType || r.roofType,
          roofTypeExplicit: def.roofType ? true : r.roofTypeExplicit,
          roofAccess: def.roofAccess || r.roofAccess,
          roofSurface: def.roofSurface || r.roofSurface,
          roofCondition: def.roofCondition || r.roofCondition,
          waterproofing: def.waterproofing || r.waterproofing,
        };
        next.missingFields = computeClientMissing(next);
        return next;
      })
    );
    setAppliedGroupKeys((prev) => ({ ...prev, [g.key]: true }));
  };

  const resolvedForcedLabel = useMemo(() => {
    if (targetMode !== 'force_site') return '';
    if (forcedSiteChoice !== '__new__') {
      const s = preview.existingSites.find((x) => String(x.id) === forcedSiteChoice);
      return s ? `${s.site_code} — ${s.site_name} (Existing)` : '';
    }
    return newForcedSiteName.trim() ? `${newForcedSiteName.trim()} (New Site)` : '';
  }, [targetMode, forcedSiteChoice, preview.existingSites, newForcedSiteName]);

  const handleCommit = async () => {
    setError('');
    if (includedRows.length === 0) {
      setError('Select at least 1 building row to import.');
      return;
    }
    if (targetMode === 'force_site' && forcedSiteChoice === '__new__' && !newForcedSiteName.trim()) {
      setError('Enter a name for the new target site.');
      setStep(1);
      return;
    }
    setCommitting(true);
    try {
      const payload = {
        rows: includedRows,
        targetMode,
        forcedSiteId:
          targetMode === 'force_site' && forcedSiteChoice !== '__new__' ? Number(forcedSiteChoice) : null,
        forcedSiteName:
          targetMode === 'force_site' && forcedSiteChoice === '__new__' ? newForcedSiteName.trim() : '',
        forcedDivision:
          targetMode === 'force_site' && forcedSiteChoice === '__new__' ? newForcedDivision.trim() : '',
        upsertMode,
        fileName: preview.fileName,
      };
      const res = await apiRequest<CommitResult>(`/api/projects/${project.id}/solar/import-excel/commit`, {
        method: 'POST',
        body: payload,
      });
      setResult(res);
      setStep(3);
      await onCommitted(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import Excel rows.');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      disabled={committing}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-2 sm:p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 bg-slate-900 px-4 py-3 text-white sm:px-5">
          <div>
            <h3 className="text-sm font-semibold">
              Smart Excel Survey Import — {project.short_code || project.project_code} · {project.title}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-300 font-mono-tabular">
              File: {preview.fileName} ({preview.sheetName}) · {includedRows.length}/{rows.length} selected ·{' '}
              {missingIncludedCount > 0 ? `${missingIncludedCount} with missing survey items` : 'Ready'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs">
          {[
            { id: 1, label: '1. Target Site & Preview' },
            { id: 2, label: `2. Missing Data & Tick-Marks (${includedRows.filter((r) => r.missingFields.length > 0).length})` },
            { id: 3, label: '3. Saved Summary' },
          ].map((st) => (
            <div
              key={st.id}
              className={`rounded-lg px-2.5 py-1 font-medium ${
                step === st.id
                  ? 'bg-emerald-800 text-white'
                  : step > st.id
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'text-slate-500'
              }`}
            >
              {st.label}
            </div>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700">
              {error}
            </div>
          )}

          {/* AI Verification & Unit Guardrail Banner */}
          {step < 3 && (preview.aiAudit || (preview.warnings && preview.warnings.length > 0)) && (
            <div
              className={`rounded-lg border px-3 py-2.5 space-y-1 text-[11px] ${
                preview.aiAudit?.status === 'warnings' || (preview.warnings && preview.warnings.length > 0)
                  ? 'border-amber-300 bg-amber-50/70 text-amber-950'
                  : 'border-indigo-200 bg-indigo-50/60 text-indigo-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-700 shrink-0" />
                  {preview.aiAudit?.usedAi ? 'AI Verified Column Mapping & Rules' : 'Unit & Electrical Rules Active'}
                </span>
                {preview.aiAudit?.correctedColumns && preview.aiAudit.correctedColumns.length > 0 && (
                  <span className="text-[10.5px] font-medium text-indigo-800">
                    Fixed: {preview.aiAudit.correctedColumns.join(', ')}
                  </span>
                )}
              </div>
              {preview.aiAudit?.summary && <div className="text-slate-700">{preview.aiAudit.summary}</div>}
              {preview.warnings && preview.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-amber-900 space-y-0.5 pt-0.5">
                  {preview.warnings.slice(0, 6).map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                  {preview.warnings.length > 6 && (
                    <li>+{preview.warnings.length - 6} more blocked cell(s)</li>
                  )}
                </ul>
              )}
            </div>
          )}

          {/* Duplicate Name Entry Alert Banner */}
          {step < 3 && duplicateAnalysis.items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-amber-700 shrink-0" />
                <span>
                  <strong>{duplicateAnalysis.items.length} Duplicate Name Entr{duplicateAnalysis.items.length === 1 ? 'y' : 'ies'} Found</strong>
                  {' · '}Review changes &amp; choose <strong>Merge</strong>, <strong>Keep Separate</strong>, or <strong>Remove</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowDupModal(true)}
                className="rounded-md bg-amber-800 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-900"
              >
                Resolve Duplicates ({duplicateAnalysis.items.length})
              </button>
            </div>
          )}

          {/* STEP 1: TARGET CONFIRMATION & PREVIEW */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-3">
                <div className="font-semibold text-emerald-950">
                  Where should these imported rows go? (Target Confirmation)
                </div>
                {lockedExistingSite && (
                  <div className="rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] text-emerald-900">
                    Site-wise Import pre-selected: <strong>{lockedExistingSite.site_code} — {lockedExistingSite.site_name}</strong>. You can keep it locked here or switch target below.
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer bg-white ${targetMode === 'auto_from_excel' ? 'border-emerald-700 ring-1 ring-emerald-700' : 'border-slate-200'}`}>
                    <input
                      type="radio"
                      checked={targetMode === 'auto_from_excel'}
                      onChange={() => setTargetMode('auto_from_excel')}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-slate-900">Use Excel &quot;Site Name&quot; column</div>
                      <div className="text-[11px] text-slate-500">
                        {preview.hasSiteColumn
                          ? 'Matches existing sites by name, or creates new site(s) automatically.'
                          : 'No Site Name column detected — fallback uses filename suggestion.'}
                      </div>
                    </div>
                  </label>
                  <label className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer bg-white ${targetMode === 'force_site' ? 'border-emerald-700 ring-1 ring-emerald-700' : 'border-slate-200'}`}>
                    <input
                      type="radio"
                      checked={targetMode === 'force_site'}
                      onChange={() => setTargetMode('force_site')}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-slate-900">Assign ALL rows to one specific Site</div>
                      <div className="text-[11px] text-slate-500">
                        Clear &amp; exact — ideal when uploading 1 campus Excel sheet.
                      </div>
                    </div>
                  </label>
                </div>

                {targetMode === 'force_site' && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 pt-1">
                    <select
                      value={forcedSiteChoice}
                      onChange={(e) => setForcedSiteChoice(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      {preview.existingSites.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.site_code} — {s.site_name} (Existing)
                        </option>
                      ))}
                      <option value="__new__">+ Create New Site...</option>
                    </select>
                    {forcedSiteChoice === '__new__' && (
                      <>
                        <input
                          type="text"
                          value={newForcedSiteName}
                          onChange={(e) => setNewForcedSiteName(e.target.value)}
                          placeholder="New Site / Campus Name *"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          value={newForcedDivision}
                          onChange={(e) => setNewForcedDivision(e.target.value)}
                          placeholder="Division (optional)"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                        />
                      </>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4 border-t border-emerald-200/60 pt-2 text-[11px]">
                  <span className="font-medium text-slate-700">If building name already exists:</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={upsertMode === 'update_existing'}
                      onChange={() => setUpsertMode('update_existing')}
                    />
                    Update existing building (recommended)
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={upsertMode === 'create_new_only'}
                      onChange={() => setUpsertMode('create_new_only')}
                    />
                    Always create new copy
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <div>
                  <strong className="text-slate-700">Detected Columns ({preview.detectedColumns.length}):</strong>{' '}
                  {preview.detectedColumns.map((c) => c.field).join(', ')}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {duplicateAnalysis.items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowDupModal(true)}
                      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      <GitMerge className="h-3 w-3" /> Duplicates ({duplicateAnalysis.items.length})
                    </button>
                  )}
                  {uncheckedCount > 0 && (
                    <button
                      type="button"
                      onClick={removeUncheckedRows}
                      className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 font-semibold text-rose-800 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3 w-3" /> Remove Unchecked ({uncheckedCount})
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left border-collapse text-[11.5px]">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-2 py-2 w-9 text-center">
                        <input
                          type="checkbox"
                          checked={rows.length > 0 && rows.every((r) => r.include)}
                          onChange={(e) =>
                            setRows((prev) => prev.map((r) => ({ ...r, include: e.target.checked })))
                          }
                        />
                      </th>
                      <th className="px-2 py-2">Target Site</th>
                      <th className="px-2 py-2">Building</th>
                      <th className="px-2 py-2">Zones (N-S × E-W)</th>
                      <th className="px-2 py-2 text-right">Area (ft²)</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2 w-10 text-center">Del</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => {
                      const targetSiteText =
                        targetMode === 'force_site'
                          ? resolvedForcedLabel || 'Choose site above'
                          : `${r.siteName} (${r.siteMatchStatus === 'matched_existing' ? `MATCH ${r.matchedSiteCode}` : 'NEW SITE'})`;
                      const dupMeta = duplicateAnalysis.metaByRowKey.get(r.rowKey);
                      return (
                        <tr key={r.rowKey} className={r.include ? 'bg-white' : 'bg-slate-50 opacity-55'}>
                          <td className="px-2 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={r.include}
                              onChange={(e) =>
                                updateRow(r.rowKey, (x) => ({ ...x, include: e.target.checked }))
                              }
                            />
                          </td>
                          <td className="px-2 py-2 font-medium text-slate-700">{targetSiteText}</td>
                          <td className="px-2 py-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{r.buildingName}</span>
                              {dupMeta && (
                                <button
                                  type="button"
                                  onClick={() => setShowDupModal(true)}
                                  className={`rounded border px-1 py-0.5 text-[9.5px] font-semibold ${
                                    dupMeta.duplicateType === 'exact'
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                      : 'border-amber-300 bg-amber-50 text-amber-950'
                                  }`}
                                >
                                  {dupMeta.duplicateType === 'exact' ? 'Duplicate (Same)' : 'Duplicate (Changed)'}
                                </button>
                              )}
                              {r.keepSeparate && (
                                <span className="rounded border border-slate-300 bg-slate-100 px-1 py-0.5 text-[9.5px] font-medium text-slate-700">
                                  Separate Copy
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {r.keepSeparate
                                ? 'CREATE separate entry'
                                : r.buildingMatchStatus === 'matched_existing' && upsertMode === 'update_existing'
                                ? 'MERGE / UPDATE existing'
                                : 'CREATE new'}
                              {r.dataStatus === 'Not suitable' ? ' · CAPEX Suggested' : ''}
                            </div>
                            {r.mismatchWarnings && r.mismatchWarnings.length > 0 && (
                              <div className="mt-0.5 text-[10px] text-amber-800">
                                Guardrail: {r.mismatchWarnings[0]}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2 font-mono-tabular text-[11px] text-slate-700">
                            {formatZonePlus(r.roofBlocks)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono-tabular font-semibold">
                            {r.totalUsableAreaSqft.toLocaleString('en-IN')}
                          </td>
                          <td className="px-2 py-2">
                            {r.missingFields.length === 0 ? (
                              <span className="font-medium text-emerald-700">Complete</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                                <AlertTriangle className="h-3 w-3" /> {r.missingFields.length} missing
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => deleteRow(r.rowKey)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                              title="Remove row from import"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 2: MISSING DATA, DYNAMIC ZONES & PER-BUILDING TICK-MARKS */}
          {step === 2 && (
            <div className="space-y-4">
              {/* Bulk Apply Tick-Marks Bar */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    Bulk Apply Defaults / Tick-Marks (applies to all {includedRows.length} selected buildings)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleBulkApply}
                      className="rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                    >
                      Apply to All
                    </button>
                    <button
                      type="button"
                      onClick={handleMarkAllLater}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Mark Missing as Update Later
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-6 text-[11px]">
                  <input
                    type="date"
                    value={bulk.surveyDate}
                    onChange={(e) => setBulk({ ...bulk, surveyDate: e.target.value })}
                    title="Survey Date"
                    className="rounded border border-slate-300 bg-white px-2 py-1"
                  />
                  <select value={bulk.roofType} onChange={(e) => setBulk({ ...bulk, roofType: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Roof Type...</option>
                    <option value="RCC">RCC</option>
                    <option value="Tin Shed">Tin Shed</option>
                    <option value="Concrete + Tin">Concrete + Tin</option>
                    <option value="Other">Other</option>
                  </select>
                  <select value={bulk.roofAccess} onChange={(e) => setBulk({ ...bulk, roofAccess: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Access...</option>
                    <option value="Stair">Stair</option>
                    <option value="Ladder">Ladder</option>
                    <option value="None">None</option>
                    <option value="Other">Other</option>
                  </select>
                  <select value={bulk.roofSurface} onChange={(e) => setBulk({ ...bulk, roofSurface: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Surface...</option>
                    <option value="Flat">Flat</option>
                    <option value="Sloped">Sloped</option>
                  </select>
                  <select value={bulk.roofCondition} onChange={(e) => setBulk({ ...bulk, roofCondition: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Condition...</option>
                    <option value="Good">Good</option>
                    <option value="Average">Average</option>
                    <option value="Weak/Leakage">Weak/Leakage</option>
                  </select>
                  <select value={bulk.waterproofing} onChange={(e) => setBulk({ ...bulk, waterproofing: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Waterproof...</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Unsure">Unsure</option>
                  </select>
                  <select value={bulk.phase} onChange={(e) => setBulk({ ...bulk, phase: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Phase...</option>
                    <option value="3-phase">3-phase</option>
                    <option value="1-phase">1-phase</option>
                  </select>
                  <select value={bulk.earthing} onChange={(e) => setBulk({ ...bulk, earthing: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Earthing...</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                  <select value={bulk.spareBreaker} onChange={(e) => setBulk({ ...bulk, spareBreaker: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">Spare Breaker...</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                  <select value={bulk.atsAvailable} onChange={(e) => setBulk({ ...bulk, atsAvailable: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">ATS...</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                  <select value={bulk.newLineNeeded} onChange={(e) => setBulk({ ...bulk, newLineNeeded: e.target.value as any })} className="rounded border border-slate-300 bg-white px-2 py-1">
                    <option value="">New Line?...</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
              </div>

              {/* Cross-Site Smart Free-Space Auto-Groups */}
              {freeSpaceGroups.length > 0 && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-950">
                      <Layers className="h-4 w-4 text-indigo-700" />
                      Smart Free-Space Groups ({freeSpaceGroups.length} matched across all sites)
                    </div>
                    <span className="text-[10.5px] text-indigo-800">
                      Enter common layout specs once &amp; apply to the group — then verify only Obstacles, MCCB &amp; Cable below.
                    </span>
                  </div>

                  {freeSpaceGroups.map((g, gIdx) => {
                    const def = getGroupDefault(g);
                    const applied = Boolean(appliedGroupKeys[g.key]);
                    const distinctSites = new Set(
                      g.rows.map((x) => (targetMode === 'force_site' ? resolvedForcedLabel : x.siteName))
                    );
                    return (
                      <div key={g.key} className="rounded-lg border border-indigo-200 bg-white p-2.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-[11.5px]">
                            <span className="font-semibold text-slate-900">
                              Group {gIdx + 1}: {g.label}
                            </span>{' '}
                            <span className="text-slate-500">
                              ({g.rows.length} buildings{distinctSites.size > 1 ? ` across ${distinctSites.size} sites` : ''})
                            </span>
                            {g.exactDims && (
                              <span className="ml-1.5 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                Exact Dims
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => applyGroupToPending(g)}
                            className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-800"
                          >
                            {applied && <Check className="h-3 w-3" />}
                            {applied ? 'Applied to Group' : 'Apply Same Specs to Group'}
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7 text-[11px]">
                          <input
                            type="text"
                            value={def.buildingHeightFt}
                            onChange={(e) => updateGroupDefault(g, { buildingHeightFt: e.target.value })}
                            placeholder="Height (ft)"
                            className="rounded border border-slate-300 px-2 py-1"
                          />
                          <input
                            type="text"
                            value={def.numFloors}
                            onChange={(e) => updateGroupDefault(g, { numFloors: e.target.value })}
                            placeholder="Floors"
                            className="rounded border border-slate-300 px-2 py-1"
                          />
                          <select
                            value={def.roofType}
                            onChange={(e) => updateGroupDefault(g, { roofType: e.target.value as any })}
                            className="rounded border border-slate-300 bg-white px-1.5 py-1"
                          >
                            <option value="">Roof Type...</option>
                            <option value="RCC">RCC</option>
                            <option value="Tin Shed">Tin Shed</option>
                            <option value="Concrete + Tin">Concrete + Tin</option>
                            <option value="Other">Other</option>
                          </select>
                          <select
                            value={def.roofAccess}
                            onChange={(e) => updateGroupDefault(g, { roofAccess: e.target.value as any })}
                            className="rounded border border-slate-300 bg-white px-1.5 py-1"
                          >
                            <option value="">Access...</option>
                            <option value="Stair">Stair</option>
                            <option value="Ladder">Ladder</option>
                            <option value="None">None</option>
                          </select>
                          <select
                            value={def.roofSurface}
                            onChange={(e) => updateGroupDefault(g, { roofSurface: e.target.value as any })}
                            className="rounded border border-slate-300 bg-white px-1.5 py-1"
                          >
                            <option value="">Surface...</option>
                            <option value="Flat">Flat</option>
                            <option value="Sloped">Sloped</option>
                          </select>
                          <select
                            value={def.roofCondition}
                            onChange={(e) => updateGroupDefault(g, { roofCondition: e.target.value as any })}
                            className="rounded border border-slate-300 bg-white px-1.5 py-1"
                          >
                            <option value="">Condition...</option>
                            <option value="Good">Good</option>
                            <option value="Average">Average</option>
                            <option value="Weak/Leakage">Weak/Leakage</option>
                          </select>
                          <select
                            value={def.waterproofing}
                            onChange={(e) => updateGroupDefault(g, { waterproofing: e.target.value as any })}
                            className="rounded border border-slate-300 bg-white px-1.5 py-1"
                          >
                            <option value="">Waterproof...</option>
                            <option value="Yes">Yes</option>
                            <option value="No">No</option>
                            <option value="Unsure">Unsure</option>
                          </select>
                        </div>

                        {/* Focused Verify Box: ONLY Obstacles, MCCB Rating, Cable Rating */}
                        <div className="rounded-md border border-amber-200 bg-amber-50/50 p-2">
                          <div className="mb-1.5 text-[10.5px] font-semibold text-amber-900">
                            Verify Box — Confirm only what can differ per building (Obstacles, MCCB &amp; Cable):
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-[11px] border-collapse">
                              <thead>
                                <tr className="text-left text-[10px] uppercase tracking-wide text-amber-900/80 border-b border-amber-200">
                                  <th className="py-1 pr-2">Building (Site)</th>
                                  <th className="py-1 pr-2">Obstacles</th>
                                  <th className="py-1 pr-2">MCCB Rating</th>
                                  <th className="py-1 pr-2">Cable Rating</th>
                                  <th className="py-1 text-right">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-amber-100">
                                {g.rows.map((gr) => {
                                  const isVerified = Boolean(verifiedVerifyRows[gr.rowKey]);
                                  return (
                                    <tr key={gr.rowKey} className="align-middle">
                                      <td className="py-1.5 pr-2 font-medium text-slate-800 whitespace-nowrap">
                                        {gr.buildingName}{' '}
                                        <span className="text-[10px] font-normal text-slate-500">
                                          ({targetMode === 'force_site' ? resolvedForcedLabel : gr.siteName})
                                        </span>
                                      </td>
                                      <td className="py-1.5 pr-2">
                                        <input
                                          type="text"
                                          value={gr.obstaclesOther || gr.obstacles.join(', ')}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            updateRow(gr.rowKey, (x) => ({
                                              ...x,
                                              obstaclesChecked: Boolean(val.trim()),
                                              obstaclesOther: val,
                                              obstacles: val
                                                .split(',')
                                                .map((s) => s.trim())
                                                .filter(Boolean),
                                            }));
                                          }}
                                          placeholder="e.g., Water tank, None"
                                          className="w-36 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[11px]"
                                        />
                                      </td>
                                      <td className="py-1.5 pr-2">
                                        <input
                                          type="text"
                                          value={gr.existingMccbText}
                                          onChange={(e) =>
                                            updateRow(gr.rowKey, (x) => ({ ...x, existingMccbText: e.target.value }))
                                          }
                                          placeholder="e.g., 100A"
                                          className="w-24 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[11px]"
                                        />
                                      </td>
                                      <td className="py-1.5 pr-2">
                                        <input
                                          type="text"
                                          value={gr.existingCableText}
                                          onChange={(e) =>
                                            updateRow(gr.rowKey, (x) => ({ ...x, existingCableText: e.target.value }))
                                          }
                                          placeholder="e.g., 25 RM"
                                          className="w-24 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[11px]"
                                        />
                                      </td>
                                      <td className="py-1.5 text-right whitespace-nowrap">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setVerifiedVerifyRows((prev) => ({
                                              ...prev,
                                              [gr.rowKey]: !prev[gr.rowKey],
                                            }))
                                          }
                                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] font-semibold border ${
                                            isVerified
                                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                              : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                                          }`}
                                        >
                                          <Check className="h-3 w-3" />
                                          {isVerified ? 'Same ✓' : 'Verify'}
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setRowFilter('missing')}
                    className={`rounded-md px-2.5 py-1 font-medium ${rowFilter === 'missing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  >
                    Missing Only ({includedRows.filter((r) => r.missingFields.length > 0).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowFilter('all')}
                    className={`rounded-md px-2.5 py-1 font-medium ${rowFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  >
                    All Selected ({includedRows.length})
                  </button>
                </div>
                <span className="text-[11px] text-slate-500">
                  Leave blank &amp; tick &quot;Update Later&quot; if you will fill it during site visit.
                </span>
              </div>

              {step2VisibleRows.length === 0 ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-center text-emerald-900">
                  <CheckCircle2 className="mx-auto mb-1 h-5 w-5 text-emerald-700" />
                  <div className="font-semibold">All selected buildings have their survey fields completed!</div>
                </div>
              ) : (
                <div className="space-y-3">
                  {step2VisibleRows.map((r) => (
                    <div
                      key={r.rowKey}
                      className={`rounded-xl border p-3 space-y-3 ${
                        r.missingFields.length > 0 && !r.updateLater
                          ? 'border-amber-300 bg-amber-50/20'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2">
                        <div>
                          <div className="font-semibold text-slate-900">
                            {r.buildingName}{' '}
                            <span className="font-normal text-slate-500">
                              → {targetMode === 'force_site' ? resolvedForcedLabel : r.siteName}
                            </span>
                          </div>
                          {r.missingFields.length > 0 && (
                            <div className="mt-0.5 text-[11px] text-amber-800">
                              Missing: {r.missingFields.join(', ')}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.updateLater}
                              onChange={(e) =>
                                updateRow(r.rowKey, (x) => ({ ...x, updateLater: e.target.checked }))
                              }
                            />
                            Update Later
                          </label>
                          <button
                            type="button"
                            onClick={() => deleteRow(r.rowKey)}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                            title="Remove this building from import"
                          >
                            <Trash2 className="h-3 w-3" /> Remove
                          </button>
                        </div>
                      </div>

                      {/* Key Missing Text Fields */}
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6 text-[11px]">
                        <input
                          type="date"
                          value={r.surveyDate}
                          onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, surveyDate: e.target.value }))}
                          title="Survey Date"
                          className={`rounded border px-2 py-1 ${!r.surveyDate ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}
                        />
                        <input
                          type="text"
                          value={r.gpsCoords}
                          onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, gpsCoords: e.target.value }))}
                          placeholder="GPS coords"
                          className={`rounded border px-2 py-1 font-mono-tabular ${!r.gpsCoords ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}
                        />
                        <input
                          type="text"
                          value={r.contacts[0]?.name || ''}
                          onChange={(e) =>
                            updateRow(r.rowKey, (x) => {
                              const next = [...x.contacts];
                              if (!next[0]) next[0] = { id: 'cnt_1', name: '', designation: '', mobile: '', role: 'Primary Contact' };
                              next[0] = { ...next[0], name: e.target.value };
                              return { ...x, contacts: next };
                            })
                          }
                          placeholder="Contact name"
                          className={`rounded border px-2 py-1 ${!r.contacts[0]?.name ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}
                        />
                        <input
                          type="text"
                          value={r.contacts[0]?.mobile || ''}
                          onChange={(e) =>
                            updateRow(r.rowKey, (x) => {
                              const next = [...x.contacts];
                              if (!next[0]) next[0] = { id: 'cnt_1', name: '', designation: '', mobile: '', role: 'Primary Contact' };
                              next[0] = { ...next[0], mobile: e.target.value };
                              return { ...x, contacts: next };
                            })
                          }
                          placeholder="Mobile"
                          className="rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                        <input
                          type="text"
                          value={r.existingMccbText}
                          onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, existingMccbText: e.target.value }))}
                          placeholder="Existing MCCB (A)"
                          className={`rounded border px-2 py-1 font-mono-tabular ${!r.existingMccbText ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}
                        />
                        <input
                          type="text"
                          value={r.existingCableText}
                          onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, existingCableText: e.target.value }))}
                          placeholder="Existing Cable (RM)"
                          className={`rounded border px-2 py-1 font-mono-tabular ${!r.existingCableText ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}
                        />
                      </div>

                      {/* Dynamic + Zone Measurements */}
                      <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-slate-700">
                            N-S × E-W Zones: <span className="font-mono-tabular font-normal">{formatZonePlus(r.roofBlocks)} = <strong>{r.totalUsableAreaSqft.toLocaleString('en-IN')} sq ft</strong></span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateRow(r.rowKey, (x) => ({
                                ...x,
                                roofBlocks: [
                                  ...x.roofBlocks,
                                  {
                                    id: `rb_${Date.now()}_${x.roofBlocks.length + 1}`,
                                    label: `Zone ${x.roofBlocks.length + 1}`,
                                    ns_ft: null,
                                    ew_ft: null,
                                    area_sqft: 0,
                                    manual_override: false,
                                  },
                                ],
                              }))
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Plus className="h-3 w-3" /> Add Zone
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {r.roofBlocks.map((blk, bi) => (
                            <div key={blk.id || bi} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] font-mono-tabular">
                              <span className="text-slate-500">{blk.label}:</span>
                              <input
                                type="number"
                                step="any"
                                value={blk.ns_ft ?? ''}
                                placeholder="N-S"
                                onChange={(e) =>
                                  updateRow(r.rowKey, (x) => {
                                    const next = [...x.roofBlocks];
                                    const ns = e.target.value === '' ? null : Number(e.target.value);
                                    const ew = next[bi].ew_ft;
                                    next[bi] = { ...next[bi], ns_ft: ns, area_sqft: ns && ew ? round2(ns * ew) : next[bi].area_sqft, manual_override: !(ns && ew) };
                                    return { ...x, roofBlocks: next };
                                  })
                                }
                                className="w-12 rounded border border-slate-300 px-1 py-0.5"
                              />
                              <span>×</span>
                              <input
                                type="number"
                                step="any"
                                value={blk.ew_ft ?? ''}
                                placeholder="E-W"
                                onChange={(e) =>
                                  updateRow(r.rowKey, (x) => {
                                    const next = [...x.roofBlocks];
                                    const ew = e.target.value === '' ? null : Number(e.target.value);
                                    const ns = next[bi].ns_ft;
                                    next[bi] = { ...next[bi], ew_ft: ew, area_sqft: ns && ew ? round2(ns * ew) : next[bi].area_sqft, manual_override: !(ns && ew) };
                                    return { ...x, roofBlocks: next };
                                  })
                                }
                                className="w-12 rounded border border-slate-300 px-1 py-0.5"
                              />
                              <span className="text-slate-400">={blk.area_sqft}</span>
                              {r.roofBlocks.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRow(r.rowKey, (x) => ({
                                      ...x,
                                      roofBlocks: x.roofBlocks.filter((_, idx) => idx !== bi),
                                    }))
                                  }
                                  className="text-slate-400 hover:text-red-600"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Exact Survey Form Tick-Marks */}
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 text-[11px]">
                        <select value={r.roofType} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, roofType: e.target.value as any, roofTypeExplicit: true }))} className="rounded border border-slate-300 bg-white px-2 py-1">
                          <option value="RCC">Roof: RCC</option>
                          <option value="Tin Shed">Roof: Tin Shed</option>
                          <option value="Concrete + Tin">Roof: Concrete + Tin</option>
                          <option value="Other">Roof: Other</option>
                        </select>
                        <select value={r.roofAccess} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, roofAccess: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.roofAccess ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Access *</option>
                          <option value="Stair">Access: Stair</option>
                          <option value="Ladder">Access: Ladder</option>
                          <option value="None">Access: None</option>
                          <option value="Other">Access: Other</option>
                        </select>
                        <select value={r.roofSurface} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, roofSurface: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.roofSurface ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Surface *</option>
                          <option value="Flat">Surface: Flat</option>
                          <option value="Sloped">Surface: Sloped</option>
                        </select>
                        <select value={r.roofCondition} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, roofCondition: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.roofCondition ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Condition *</option>
                          <option value="Good">Condition: Good</option>
                          <option value="Average">Condition: Average</option>
                          <option value="Weak/Leakage">Weak/Leakage</option>
                        </select>
                        <select value={r.waterproofing} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, waterproofing: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.waterproofing ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Waterproof *</option>
                          <option value="Yes">WP: Yes</option>
                          <option value="No">WP: No</option>
                          <option value="Unsure">WP: Unsure</option>
                        </select>
                        <select value={r.phase} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, phase: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.phase ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Phase *</option>
                          <option value="3-phase">3-phase</option>
                          <option value="1-phase">1-phase</option>
                        </select>
                        <select value={r.earthing} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, earthing: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.earthing ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Earthing *</option>
                          <option value="Yes">Earthing: Yes</option>
                          <option value="No">Earthing: No</option>
                        </select>
                        <select value={r.spareBreaker} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, spareBreaker: e.target.value as any }))} className={`rounded border px-2 py-1 ${!r.spareBreaker ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}>
                          <option value="">Spare Breaker *</option>
                          <option value="Yes">Spare: Yes</option>
                          <option value="No">Spare: No</option>
                        </select>
                        <select value={r.substationToBuilding} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, substationToBuilding: e.target.value as any }))} className="rounded border border-slate-300 bg-white px-2 py-1">
                          <option value="">Sub-Stn → Bldg</option>
                          <option value="Overhead">Overhead</option>
                          <option value="Underground">Underground</option>
                          <option value="Both">Both</option>
                        </select>
                        <select value={r.atsAvailable} onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, atsAvailable: e.target.value as any }))} className="rounded border border-slate-300 bg-white px-2 py-1">
                          <option value="">ATS...</option>
                          <option value="Yes">ATS: Yes</option>
                          <option value="No">ATS: No</option>
                        </select>
                      </div>

                      {/* Obstacles Checkboxes */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-700">
                        <span className="font-semibold text-slate-600">Obstacles:</span>
                        {ROOF_OBSTACLE_OPTIONS.map((opt) => (
                          <label key={opt} className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.obstacles.includes(opt)}
                              onChange={() =>
                                updateRow(r.rowKey, (x) => ({
                                  ...x,
                                  obstacles: toggleArr(x.obstacles, opt),
                                  obstaclesChecked: true,
                                }))
                              }
                            />
                            {opt}
                          </label>
                        ))}
                      </div>

                      {/* New Power Line & Photo Checklist */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-2 text-[10.5px] text-slate-700">
                        <span className="font-semibold text-slate-600">New Line:</span>
                        <select
                          value={r.newLineNeeded}
                          onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, newLineNeeded: e.target.value as any }))}
                          className={`rounded border px-2 py-0.5 ${!r.newLineNeeded ? 'border-amber-400 bg-amber-50/50' : 'border-slate-300 bg-white'}`}
                        >
                          <option value="">Needed? *</option>
                          <option value="No">No</option>
                          <option value="Yes">Yes</option>
                        </select>
                        {r.newLineNeeded === 'Yes' && (
                          <>
                            <select
                              value={r.newLineMethod}
                              onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, newLineMethod: e.target.value as any }))}
                              className="rounded border border-slate-300 bg-white px-2 py-0.5"
                            >
                              <option value="">Method...</option>
                              <option value="Overhead">Overhead</option>
                              <option value="Underground">Underground</option>
                            </select>
                            <input
                              type="text"
                              value={r.newLineLengthRm}
                              onChange={(e) => updateRow(r.rowKey, (x) => ({ ...x, newLineLengthRm: e.target.value }))}
                              placeholder="Length (RM)"
                              className="w-24 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono-tabular"
                            />
                            {POWER_LINE_OBSTACLES.map((o) => (
                              <label key={o} className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={r.newLineObstacles.includes(o)}
                                  onChange={() =>
                                    updateRow(r.rowKey, (x) => ({
                                      ...x,
                                      newLineObstacles: toggleArr(x.newLineObstacles, o),
                                    }))
                                  }
                                />
                                {o}
                              </label>
                            ))}
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-600">
                        <span className="font-semibold">Roof Photos:</span>
                        {ROOF_PHOTO_CHECKLIST.map((ph) => (
                          <label key={ph} className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.roofPhotos.includes(ph)}
                              onChange={() =>
                                updateRow(r.rowKey, (x) => ({ ...x, roofPhotos: toggleArr(x.roofPhotos, ph) }))
                              }
                            />
                            {ph}
                          </label>
                        ))}
                        <span className="font-semibold ml-2">Elec. Photos:</span>
                        {ELECTRICAL_PHOTO_CHECKLIST.map((ph) => (
                          <label key={ph} className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.electricalPhotos.includes(ph)}
                              onChange={() =>
                                updateRow(r.rowKey, (x) => ({ ...x, electricalPhotos: toggleArr(x.electricalPhotos, ph) }))
                              }
                            />
                            {ph}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 3: DONE SUMMARY */}
          {step === 3 && result && (
            <div className="py-6 text-center space-y-4">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" />
              <div className="text-base font-semibold text-slate-900">
                Survey Data Imported into {project.title}
              </div>
              <div className="mx-auto grid max-w-xl grid-cols-2 gap-3 sm:grid-cols-4 font-mono-tabular">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="font-sans text-[10px] text-slate-500">Sites Created</div>
                  <div className="text-lg font-bold text-slate-900">{result.sitesCreated}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="font-sans text-[10px] text-slate-500">Sites Matched</div>
                  <div className="text-lg font-bold text-slate-900">{result.sitesMatched}</div>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <div className="font-sans text-[10px] text-emerald-800">Buildings Created</div>
                  <div className="text-lg font-bold text-emerald-900">{result.buildingsCreated}</div>
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                  <div className="font-sans text-[10px] text-blue-800">Buildings Updated</div>
                  <div className="text-lg font-bold text-blue-900">{result.buildingsUpdated}</div>
                </div>
              </div>
              {result.updateLaterCount > 0 && (
                <p className="text-xs text-amber-800">
                  {result.updateLaterCount} building(s) still have pending survey items — they are flagged so you can complete them anytime inside &quot;Edit / Revise&quot;.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          {step === 1 && (
            <>
              <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
                Cancel
              </button>
              <button
                type="button"
                disabled={includedRows.length === 0}
                onClick={() => {
                  if (unresolvedDupCount > 0 && !dupModalDismissed) {
                    setShowDupModal(true);
                  } else {
                    setStep(2);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {unresolvedDupCount > 0 && !dupModalDismissed
                  ? `Review ${unresolvedDupCount} Duplicate(s) & Next`
                  : 'Next: Missing Data & Tick-Marks'}{' '}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {step === 2 && (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
              <button
                type="button"
                disabled={committing || includedRows.length === 0}
                onClick={handleCommit}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {committing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {committing ? 'Importing...' : `Confirm & Import ${includedRows.length} Building(s)`}
              </button>
            </>
          )}
          {step === 3 && (
            <button
              type="button"
              onClick={onClose}
              className="ml-auto rounded-lg bg-slate-900 px-5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Done
            </button>
          )}
        </div>
      </div>

      {/* Duplicate Building Resolver Popup */}
      {(showDupModal || (!dupModalDismissed && duplicateAnalysis.items.length > 0 && step === 1)) && (
        <SolarDuplicateResolverModal
          title="Duplicate Building Entries Detected"
          subtitle="Same building name found in existing project or inside your uploaded sheet. Choose Merge, Keep Separate, or Remove."
          items={duplicateAnalysis.items}
          onApply={handleApplyDuplicateChoices}
          onClose={() => {
            setShowDupModal(false);
            setDupModalDismissed(true);
          }}
        />
      )}
    </SafeModalBackdrop>
  );
};
