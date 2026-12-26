import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  FileText,
  FileUp,
  History,
  LayoutGrid,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { SolarLayout2DModal } from './SolarLayout2DModal';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  calcBlockPanels,
  calcSumArea,
  checkMccbAndCable,
  defaultElectricalInfo,
  defaultNetMeteringFlags,
  defaultNewPowerLineInfo,
  ELECTRICAL_PHOTO_CHECKLIST,
  findFreeSpaceMatch,
  hasPanelOverride,
  isTinShedRoof,
  parseContacts,
  parseElectricalInfo,
  parseGeneratorIds,
  parseMccbRows,
  parseNetMeteringFlags,
  parsePanelConfig,
  parsePowerLineInfo,
  parseRevisionHistory,
  parseRoofBlocks,
  parseSiteCommonProfile,
  parseSurveyorTeam,
  POWER_LINE_OBSTACLES,
  POWER_LINE_PHOTO_CHECKLIST,
  resolveEffectivePanelConfig,
  ROOF_OBSTACLE_OPTIONS,
  ROOF_PHOTO_CHECKLIST,
  round2,
  safeJsonParse,
  SOLAR_PANEL_PRESETS,
  TIN_SHED_WARNING,
} from '../lib/solarCalculations';
import { apiRequest } from '../lib/api';
import { todayYmd } from '../lib/dateUtils';
import type {
  MccbRow,
  ProjectSite,
  RoofBlockRow,
  SolarAssumptions,
  SolarBuilding,
  SolarContactPerson,
  SolarDataStatus,
  SolarElectricalInfo,
  SolarNetMeteringFlags,
  SolarNewPowerLineInfo,
  SolarPanelCatalogItem,
  SolarPanelConfig,
  SolarRevisionStatus,
  SolarRoofAccess,
  SolarRoofCondition,
  SolarRoofSurface,
  SolarRoofType,
  SolarTeamMember,
  SolarWaterproofing,
} from '../types/office';

interface SolarBuildingFormModalProps {
  projectId: number;
  sites: ProjectSite[];
  initialSiteId: number;
  initialSection?: 1 | 2 | 3 | 4 | 5;
  building: SolarBuilding | null;
  duplicateFrom?: SolarBuilding | null;
  allProjectBuildings?: SolarBuilding[];
  assumptions: SolarAssumptions;
  solarPanels?: SolarPanelCatalogItem[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onOpenUploadPhotos?: () => void;
  onRequirePassword?: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
}

const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export const SolarBuildingFormModal: React.FC<SolarBuildingFormModalProps> = ({
  projectId,
  sites,
  initialSiteId,
  initialSection = 1,
  building,
  duplicateFrom = null,
  allProjectBuildings = [],
  assumptions,
  solarPanels = [],
  onClose,
  onSaved,
  onOpenUploadPhotos,
  onRequirePassword,
}) => {
  const seedSource = building || duplicateFrom || null;
  const initialSiteObj = sites.find((s) => s.id === (seedSource?.site_id || initialSiteId || sites[0]?.id)) || sites[0];
  const initialSiteProfile = parseSiteCommonProfile(initialSiteObj?.site_common_profile_json, initialSiteObj);
  const [activeSec, setActiveSec] = useState<1 | 2 | 3 | 4 | 5>(initialSection);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  // OCR scan state
  const ocrInputRef = useRef<HTMLInputElement | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrBanner, setOcrBanner] = useState<{ confidence: string; notes: string; matchedCount: number } | null>(null);

  // Section 1: Building Info & Multiple Contacts (auto-inherits site common date & contacts for new buildings)
  const [siteId, setSiteId] = useState<number>(seedSource?.site_id || initialSiteId || sites[0]?.id || 0);
  const [buildingName, setBuildingName] = useState(building?.building_name || '');
  const [buildingCode, setBuildingCode] = useState(building?.building_code || '');
  const [surveyDate, setSurveyDate] = useState(
    building?.survey_date || initialSiteProfile.default_survey_date || todayYmd()
  );
  const [contacts, setContacts] = useState<SolarContactPerson[]>(() => {
    const parsed = parseContacts(seedSource?.contacts_json, seedSource?.contact_person, seedSource?.contact_mobile);
    if (parsed.length > 0) return parsed;
    if (initialSiteProfile.contacts.length > 0) return initialSiteProfile.contacts.map((c) => ({ ...c, id: uid('cnt') }));
    return [{ id: uid('cnt'), name: '', designation: '', mobile: '', role: 'Primary Contact' }];
  });
  const [gpsCoords, setGpsCoords] = useState(seedSource?.gps_coords || initialSiteObj?.gps_coords || '');
  const [heightFt, setHeightFt] = useState(seedSource?.building_height_ft != null ? String(seedSource.building_height_ft) : '');
  const [numFloors, setNumFloors] = useState(seedSource?.num_floors != null ? String(seedSource.num_floors) : '');
  const [roofType, setRoofType] = useState<SolarRoofType>(seedSource?.roof_type || 'RCC');
  const [roofAccess, setRoofAccess] = useState<SolarRoofAccess>(seedSource?.roof_access || 'Stair');
  const [roofSurface, setRoofSurface] = useState<SolarRoofSurface>(seedSource?.roof_surface || 'Flat');
  const [roofCondition, setRoofCondition] = useState<SolarRoofCondition>(seedSource?.roof_condition || 'Good');
  const [waterproofing, setWaterproofing] = useState<SolarWaterproofing>(seedSource?.waterproofing || 'Unsure');
  const [obstacles, setObstacles] = useState<string[]>(safeJsonParse<string[]>(seedSource?.obstacles_json, []));
  const [obstaclesOther, setObstaclesOther] = useState(seedSource?.obstacles_other || '');
  const [roofPhotos, setRoofPhotos] = useState<string[]>(building ? safeJsonParse<string[]>(building.photos_json, []) : []);
  const [dataStatus, setDataStatus] = useState<SolarDataStatus>(seedSource?.data_status || 'Measured');

  // Section 2: Dynamic Roof Blocks & Per-Building Panel Override
  const [roofBlocks, setRoofBlocks] = useState<RoofBlockRow[]>(() => {
    const parsed = parseRoofBlocks(seedSource?.roof_blocks_json);
    return parsed.length > 0
      ? parsed.map((b) => (building ? b : { ...b, id: uid('blk') }))
      : [{ id: uid('blk'), label: 'Part 1', ns_ft: null, ew_ft: null, area_sqft: 0, manual_override: false }];
  });
  const [panelConfig, setPanelConfig] = useState<SolarPanelConfig>(() => parsePanelConfig(seedSource?.panel_config_json));
  const [showPanelSpecs, setShowPanelSpecs] = useState<boolean>(() =>
    hasPanelOverride(parsePanelConfig(seedSource?.panel_config_json))
  );
  const [show2DPreview, setShow2DPreview] = useState<boolean>(false);

  // Smart Free-Space Match & Reference tracking
  const [sameDesignSourceId, setSameDesignSourceId] = useState<number | null>(
    building ? (building.same_design_source_id ?? null) : (duplicateFrom?.id ?? null)
  );
  const [sameDesignGroup, setSameDesignGroup] = useState<string>(
    building ? (building.same_design_group || '') : (duplicateFrom ? (duplicateFrom.same_design_group || duplicateFrom.building_name) : '')
  );
  const [dismissedMatchId, setDismissedMatchId] = useState<number | null>(null);
  const [showVerifyBox, setShowVerifyBox] = useState<boolean>(Boolean(duplicateFrom && !building));

  // Section 3: Electrical, Substation/Generator Link & Dynamic MCCB
  const [assignedSubstationId, setAssignedSubstationId] = useState<string>(seedSource?.assigned_substation_id || '');
  const [assignedGeneratorIds, setAssignedGeneratorIds] = useState<string[]>(() =>
    parseGeneratorIds(seedSource?.assigned_generator_ids_json)
  );
  const [electrical, setElectrical] = useState<SolarElectricalInfo>(() => {
    const base = seedSource ? parseElectricalInfo(seedSource.electrical_json) : defaultElectricalInfo();
    if (!seedSource) {
      return {
        ...base,
        utility: base.utility || initialSiteProfile.utility,
        tariff_category: base.tariff_category || initialSiteProfile.tariff_category,
        avg_monthly_kwh: base.avg_monthly_kwh || initialSiteProfile.avg_monthly_kwh,
        sanctioned_load_kw: base.sanctioned_load_kw || initialSiteProfile.merged_sanctioned_load_kw,
        pf: base.pf || initialSiteProfile.pf,
        phase: base.phase || initialSiteProfile.phase,
        earthing: base.earthing || initialSiteProfile.earthing,
      };
    }
    return base;
  });
  const [mccbRows, setMccbRows] = useState<MccbRow[]>(() => {
    const parsed = parseMccbRows(seedSource?.mccb_rows_json);
    return parsed.length > 0
      ? parsed.map((m) => (building ? m : { ...m, id: uid('mccb') }))
      : [1, 2, 3, 4].map((n) => ({ id: uid('mccb'), label: `MCCB ${n}`, rating_a: '', cable_rm: '', max_load_a: '' }));
  });

  // Section 4: New Power Line
  const [powerLine, setPowerLine] = useState<SolarNewPowerLineInfo>(() =>
    seedSource ? parsePowerLineInfo(seedSource.new_power_line_json) : defaultNewPowerLineInfo()
  );

  // Section 5: Sketch, Lead Surveyor + Team, Revision, Clustering & Net Metering
  const [sketchNotes, setSketchNotes] = useState(seedSource?.sketch_notes || '');
  const sketchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sketchDrawingRef = useRef(false);
  const [surveyorName, setSurveyorName] = useState(seedSource?.surveyor_name || '');
  const [surveyorMobile, setSurveyorMobile] = useState(seedSource?.surveyor_mobile || '');
  const [surveyorTeam, setSurveyorTeam] = useState<SolarTeamMember[]>(() =>
    parseSurveyorTeam(seedSource?.surveyor_team_json)
  );
  const [signatureNote, setSignatureNote] = useState(building?.signature_note || '');
  const [remarks, setRemarks] = useState(building?.remarks || '');
  const [revisionStatus, setRevisionStatus] = useState<SolarRevisionStatus>(
    building?.revision_status || 'Survey Draft'
  );
  const [revisionNote, setRevisionNote] = useState(building?.revision_note || '');
  const [manualOpexOverride, setManualOpexOverride] = useState(building?.manual_opex_override === 1);
  const [clusterGroup, setClusterGroup] = useState(seedSource?.cluster_group || '');
  const [overrideNote, setOverrideNote] = useState(building?.override_note || '');
  const [netMetering, setNetMetering] = useState<SolarNetMeteringFlags>(() =>
    seedSource ? parseNetMeteringFlags(seedSource.net_metering_json) : defaultNetMeteringFlags()
  );
  const [missingFields, setMissingFields] = useState<Array<{ sec: 1 | 2 | 3 | 4 | 5; label: string }>>([]);

  const activeSiteObj = useMemo(() => sites.find((s) => s.id === siteId) || sites[0], [sites, siteId]);
  const activeSiteProfile = useMemo(
    () => parseSiteCommonProfile(activeSiteObj?.site_common_profile_json, activeSiteObj),
    [activeSiteObj]
  );

  const freeSpaceMatch = useMemo(() => {
    if (building || duplicateFrom || allProjectBuildings.length === 0) return null;
    const total = calcSumArea(roofBlocks);
    const match = findFreeSpaceMatch(roofBlocks, total, allProjectBuildings, null);
    if (!match || match.building.id === dismissedMatchId || match.building.id === sameDesignSourceId) return null;
    return match;
  }, [building, duplicateFrom, allProjectBuildings, roofBlocks, dismissedMatchId, sameDesignSourceId]);

  const applyMatchedBuildingLayout = (src: SolarBuilding) => {
    setHeightFt(src.building_height_ft != null ? String(src.building_height_ft) : '');
    setNumFloors(src.num_floors != null ? String(src.num_floors) : '');
    setRoofType(src.roof_type || 'RCC');
    setRoofAccess(src.roof_access || 'Stair');
    setRoofSurface(src.roof_surface || 'Flat');
    setRoofCondition(src.roof_condition || 'Good');
    setWaterproofing(src.waterproofing || 'Unsure');
    setPanelConfig(parsePanelConfig(src.panel_config_json));
    setObstacles(safeJsonParse<string[]>(src.obstacles_json, []));
    setObstaclesOther(src.obstacles_other || '');
    const srcMccb = parseMccbRows(src.mccb_rows_json);
    if (srcMccb.length > 0) setMccbRows(srcMccb.map((m) => ({ ...m, id: uid('mccb') })));
    const srcElec = parseElectricalInfo(src.electrical_json);
    setElectrical((prev) => ({
      ...prev,
      existing_mccb_text: prev.existing_mccb_text || srcElec.existing_mccb_text,
      existing_cable_text: prev.existing_cable_text || srcElec.existing_cable_text,
      mdb_busbar_a: prev.mdb_busbar_a || srcElec.mdb_busbar_a,
    }));
    setSameDesignSourceId(src.id);
    setSameDesignGroup(src.same_design_group || src.building_name);
    setShowVerifyBox(true);
  };

  const effectiveAssumptions = useMemo(
    () => resolveEffectivePanelConfig(assumptions, panelConfig),
    [assumptions, panelConfig]
  );

  const revisionHistory = useMemo(
    () => parseRevisionHistory(building?.revision_history_json),
    [building]
  );

  const totalAreaSqft = useMemo(() => calcSumArea(roofBlocks), [roofBlocks]);

  const liveBlockCalcs = useMemo(
    () =>
      roofBlocks.map((blk) =>
        calcBlockPanels(blk, effectiveAssumptions, electrical.blockage_every_ft, electrical.blockage_width_ft)
      ),
    [roofBlocks, effectiveAssumptions, electrical.blockage_every_ft, electrical.blockage_width_ft]
  );

  const liveHasDimensions = useMemo(
    () => roofBlocks.some((blk) => Number(blk.ns_ft || 0) > 0 && Number(blk.ew_ft || 0) > 0),
    [roofBlocks]
  );

  const liveDesignPanels = useMemo(() => {
    if (dataStatus === 'Not suitable') return { panels: 0, watt: 0, optimizedCount: 0, utilPct: 0 };
    const panels = liveBlockCalcs.reduce((s, r) => s + r.panels, 0);
    const watt = liveBlockCalcs.reduce((s, r) => s + r.watt, 0);
    const optimizedCount = liveBlockCalcs.filter((r) => r.optimized).length;
    const panelArea = effectiveAssumptions.panel_length_ft * (effectiveAssumptions.panel_width_in / 12);
    const utilPct =
      totalAreaSqft > 0 && panels > 0 ? round2(Math.min(100, ((panels * panelArea) / totalAreaSqft) * 100)) : 0;
    return { panels, watt, optimizedCount, utilPct };
  }, [liveBlockCalcs, dataStatus, effectiveAssumptions, totalAreaSqft]);

  const liveCapacityBasis: 'panel_count' | 'area_fallback' = liveHasDimensions ? 'panel_count' : 'area_fallback';

  // SINGLE SOURCE OF TRUTH: Panels × Watt ÷ 1000 when N-S & E-W exist; area fallback only when dimensions absent
  const liveDcKwp = useMemo(() => {
    if (dataStatus === 'Not suitable' || totalAreaSqft <= 0) return 0;
    if (liveHasDimensions) return round2((liveDesignPanels.panels * effectiveAssumptions.panel_watt) / 1000);
    return round2(totalAreaSqft / (assumptions.packing_density_sqft || 100));
  }, [dataStatus, totalAreaSqft, liveHasDimensions, liveDesignPanels.panels, effectiveAssumptions.panel_watt, assumptions.packing_density_sqft]);

  const liveAcKw = useMemo(
    () => (liveDcKwp > 0 ? Math.round(liveDcKwp / (assumptions.dc_ac_ratio || 1.2)) : 0),
    [liveDcKwp, assumptions.dc_ac_ratio]
  );

  const liveElecCheck = useMemo(() => {
    const watt = liveDesignPanels.watt > 0 ? liveDesignPanels.watt : liveDcKwp * 1000;
    const mccbTxt =
      electrical.existing_mccb_text ||
      (mccbRows.length === 1 ? mccbRows[0].rating_a : mccbRows.map((m) => m.rating_a).filter(Boolean).join('+'));
    const cableTxt =
      electrical.existing_cable_text ||
      (mccbRows.length === 1 ? mccbRows[0].cable_rm : mccbRows.map((m) => m.cable_rm).filter(Boolean).join('+'));
    const parsedLen = Number(powerLine.approx_length_rm);
    return checkMccbAndCable(watt, mccbTxt, cableTxt, effectiveAssumptions, {
      acPowerKw: liveAcKw > 0 ? liveAcKw : undefined,
      phase: electrical.phase || '3-phase',
      routeLengthM: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined,
    });
  }, [liveDesignPanels.watt, liveDcKwp, liveAcKw, electrical.existing_mccb_text, electrical.existing_cable_text, electrical.phase, powerLine.approx_length_rm, mccbRows, effectiveAssumptions]);

  const handleOcrFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setOcrBanner(null);
    setOcrLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/api/projects/${projectId}/solar-buildings/ocr`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'OCR scan failed.');
      const ext = json.extracted || {};
      let matchedCount = 0;
      if (ext.building_name) { setBuildingName(ext.building_name); matchedCount++; }
      if (ext.survey_date) { setSurveyDate(ext.survey_date); matchedCount++; }
      if (ext.gps_coords) { setGpsCoords(ext.gps_coords); matchedCount++; }
      if (ext.building_height_ft != null) { setHeightFt(String(ext.building_height_ft)); matchedCount++; }
      if (ext.num_floors != null) { setNumFloors(String(ext.num_floors)); matchedCount++; }
      if (ext.roof_type) { setRoofType(ext.roof_type); matchedCount++; }
      if (ext.roof_access) { setRoofAccess(ext.roof_access); }
      if (ext.roof_surface) { setRoofSurface(ext.roof_surface); }
      if (ext.roof_condition) { setRoofCondition(ext.roof_condition); }
      if (ext.waterproofing) { setWaterproofing(ext.waterproofing); }
      if (Array.isArray(ext.obstacles) && ext.obstacles.length > 0) { setObstacles(ext.obstacles); matchedCount++; }
      if (ext.obstacles_other) { setObstaclesOther(ext.obstacles_other); }
      if (Array.isArray(ext.roof_photos) && ext.roof_photos.length > 0) { setRoofPhotos(ext.roof_photos); }
      if (Array.isArray(ext.contacts) && ext.contacts.length > 0) {
        setContacts(ext.contacts.map((c: any) => ({ id: uid('cnt'), name: c.name || '', designation: c.designation || '', mobile: c.mobile || '', role: c.role || '' })));
        matchedCount++;
      }
      if (Array.isArray(ext.roof_blocks) && ext.roof_blocks.length > 0) {
        setRoofBlocks(
          ext.roof_blocks.map((b: any, idx: number) => {
            const ns = b.ns_ft != null ? Number(b.ns_ft) : null;
            const ew = b.ew_ft != null ? Number(b.ew_ft) : null;
            const calcArea = ns && ew && ns > 0 && ew > 0 ? round2(ns * ew) : 0;
            const manual = !calcArea && b.area_sqft != null && Number(b.area_sqft) > 0;
            return {
              id: uid('blk'),
              label: b.label || `Part ${idx + 1}`,
              ns_ft: ns,
              ew_ft: ew,
              area_sqft: manual ? round2(Number(b.area_sqft)) : calcArea,
              manual_override: manual,
            };
          })
        );
        matchedCount++;
      } else if (ext.total_usable_area_sqft != null && Number(ext.total_usable_area_sqft) > 0) {
        setRoofBlocks([
          {
            id: uid('blk'),
            label: 'Total Usable Area',
            ns_ft: null,
            ew_ft: null,
            area_sqft: round2(Number(ext.total_usable_area_sqft)),
            manual_override: true,
          },
        ]);
        matchedCount++;
      }
      if (ext.electrical) {
        setElectrical((prev) => ({
          ...prev,
          utility: ext.electrical.utility || prev.utility,
          substation_kva: ext.electrical.substation_kva || prev.substation_kva,
          voltage_ratio: ext.electrical.voltage_ratio || prev.voltage_ratio,
          mdb_busbar_a: ext.electrical.mdb_busbar_a || prev.mdb_busbar_a,
          mdb_location: ext.electrical.mdb_location || prev.mdb_location,
          sanctioned_load_kw: ext.electrical.sanctioned_load_kw || prev.sanctioned_load_kw,
          avg_monthly_kwh: ext.electrical.avg_monthly_kwh || prev.avg_monthly_kwh,
          tariff_category: ext.electrical.tariff_category || prev.tariff_category,
          earthing: ext.electrical.earthing || prev.earthing,
          phase: ext.electrical.phase || prev.phase,
          spare_breaker_space: ext.electrical.spare_breaker_space || prev.spare_breaker_space,
          substation_to_building: ext.electrical.substation_to_building || prev.substation_to_building,
          generator_kva: ext.electrical.generator_kva || prev.generator_kva,
          pf: ext.electrical.pf || prev.pf,
          ats_available: ext.electrical.ats_available || prev.ats_available,
          existing_mccb_text: ext.electrical.existing_mccb_text || prev.existing_mccb_text,
          existing_cable_text: ext.electrical.existing_cable_text || prev.existing_cable_text,
          electrical_photos:
            Array.isArray(ext.electrical.electrical_photos) && ext.electrical.electrical_photos.length > 0
              ? ext.electrical.electrical_photos
              : prev.electrical_photos,
        }));
        matchedCount++;
      }
      if (Array.isArray(ext.mccb_rows) && ext.mccb_rows.length > 0) {
        setMccbRows(
          ext.mccb_rows.map((m: any, idx: number) => ({
            id: uid('mccb'),
            label: m.label || `MCCB ${idx + 1}`,
            rating_a: m.rating_a || '',
            cable_rm: m.cable_rm || '',
            max_load_a: m.max_load_a || '',
          }))
        );
        matchedCount++;
      }
      if (ext.new_power_line) {
        setPowerLine((prev) => ({
          ...prev,
          needed: ext.new_power_line.needed || prev.needed,
          method: ext.new_power_line.method || prev.method,
          approx_length_rm: ext.new_power_line.approx_length_rm || prev.approx_length_rm,
          obstacles:
            Array.isArray(ext.new_power_line.obstacles) && ext.new_power_line.obstacles.length > 0
              ? ext.new_power_line.obstacles
              : prev.obstacles,
          route_description: ext.new_power_line.route_description || prev.route_description,
          photos:
            Array.isArray(ext.new_power_line.photos) && ext.new_power_line.photos.length > 0
              ? ext.new_power_line.photos
              : prev.photos,
        }));
      }
      if (ext.sketch_notes) { setSketchNotes(ext.sketch_notes); }
      if (ext.surveyor_name) { setSurveyorName(ext.surveyor_name); matchedCount++; }
      if (ext.surveyor_mobile) { setSurveyorMobile(ext.surveyor_mobile); }
      if (Array.isArray(ext.surveyor_team) && ext.surveyor_team.length > 0) {
        setSurveyorTeam(ext.surveyor_team.map((t: any) => ({ id: uid('tm'), name: t.name || '', role: t.role || '', mobile: t.mobile || '' })));
      }
      if (ext.remarks) { setRemarks(ext.remarks); }
      setOcrBanner({
        confidence: ext.confidence || 'medium',
        notes: ext.ocr_notes || 'Fields auto-filled from scanned form. Please review each section before saving.',
        matchedCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to scan survey form photo.');
    } finally {
      setOcrLoading(false);
    }
  };

  const toggleArrItem = (arr: string[], item: string, setter: (next: string[]) => void) => {
    if (arr.includes(item)) setter(arr.filter((x) => x !== item));
    else setter([...arr, item]);
  };

  const updateBlock = (id: string, patch: Partial<RoofBlockRow>) => {
    setRoofBlocks((prev) =>
      prev.map((blk) => {
        if (blk.id !== id) return blk;
        const next = { ...blk, ...patch };
        if (!next.manual_override && (patch.ns_ft !== undefined || patch.ew_ft !== undefined || patch.manual_override === false)) {
          const ns = Number(next.ns_ft || 0);
          const ew = Number(next.ew_ft || 0);
          next.area_sqft = ns > 0 && ew > 0 ? round2(ns * ew) : 0;
        }
        return next;
      })
    );
  };

  const getMissingForSection = (sec: 1 | 2 | 3 | 4 | 5): Array<{ sec: 1 | 2 | 3 | 4 | 5; label: string }> => {
    const list: Array<{ sec: 1 | 2 | 3 | 4 | 5; label: string }> = [];
    if (sec === 1) {
      if (!siteId) list.push({ sec: 1, label: 'Site / Campus' });
      if (!buildingName.trim()) list.push({ sec: 1, label: 'Building Name' });
      if (!surveyDate.trim()) list.push({ sec: 1, label: 'Survey Date' });
      const hasPrimaryContact = contacts.some((c) => c.name.trim() && c.mobile.trim());
      if (!hasPrimaryContact) list.push({ sec: 1, label: 'Primary Contact Name & Mobile' });
      if (!roofType) list.push({ sec: 1, label: 'Roof Type' });
      if (!roofAccess) list.push({ sec: 1, label: 'Roof Access' });
      if (!roofSurface) list.push({ sec: 1, label: 'Roof Surface' });
      if (!roofCondition) list.push({ sec: 1, label: 'Roof Condition' });
      if (!waterproofing) list.push({ sec: 1, label: 'Waterproofing Status' });
    } else if (sec === 2) {
      const hasExactNsEwBlock = roofBlocks.some((blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0);
      if (dataStatus === 'Measured' && !hasExactNsEwBlock) {
        list.push({ sec: 2, label: 'Free Space N–S (ft) & E–W (ft) measurement (at least 1 zone required for panel design)' });
      } else if (dataStatus !== 'Not suitable' && !(totalAreaSqft > 0)) {
        list.push({ sec: 2, label: 'Roof Block Dimensions / Area (sq ft > 0)' });
      }
    } else if (sec === 5) {
      if (!surveyorName.trim()) list.push({ sec: 5, label: 'Lead Surveyor Name' });
      if (manualOpexOverride && !overrideNote.trim()) {
        list.push({ sec: 5, label: 'Manual Cluster / Special OPEX Override Note' });
      }
    }
    return list;
  };

  const allMissingMandatory = [1, 2, 3, 4, 5].flatMap((s) => getMissingForSection(s as 1 | 2 | 3 | 4 | 5));

  const handleNextStep = () => {
    setError('');
    const secMissing = getMissingForSection(activeSec);
    if (secMissing.length > 0) {
      setMissingFields(secMissing);
      setError(`Complete ${secMissing.length} required field(s) in Section ${activeSec} before going to the next step.`);
      return;
    }
    setMissingFields([]);
    if (activeSec < 5) {
      setActiveSec((activeSec + 1) as 1 | 2 | 3 | 4 | 5);
    }
  };

  const buildSurveyPayload = (statusOverride?: SolarRevisionStatus) => {
    const cleanContacts = contacts.filter((c) => c.name.trim() || c.mobile.trim());
    const cleanTeam = surveyorTeam.filter((t) => t.name.trim() || t.mobile.trim());
    return {
      site_id: siteId,
      building_code: buildingCode.trim(),
      building_name: buildingName.trim(),
      survey_date: surveyDate,
      contact_person: cleanContacts[0]?.name.trim() || '',
      contact_mobile: cleanContacts[0]?.mobile.trim() || '',
      contacts: cleanContacts,
      gps_coords: gpsCoords.trim(),
      building_height_ft: heightFt === '' ? null : Number(heightFt),
      num_floors: numFloors === '' ? null : Number(numFloors),
      roof_type: roofType,
      roof_access: roofAccess,
      roof_surface: roofSurface,
      roof_condition: roofCondition,
      waterproofing,
      obstacles,
      obstacles_other: obstaclesOther.trim(),
      photos: roofPhotos,
      roof_blocks: roofBlocks,
      total_usable_area_sqft: totalAreaSqft,
      data_status: dataStatus,
      electrical,
      mccb_rows: mccbRows,
      new_power_line: powerLine,
      sketch_notes: sketchNotes,
      surveyor_name: surveyorName.trim(),
      surveyor_mobile: surveyorMobile.trim(),
      surveyor_team: cleanTeam,
      panel_config: panelConfig,
      signature_note: signatureNote.trim(),
      remarks,
      revision_status: statusOverride ?? revisionStatus,
      revision_note: revisionNote.trim(),
      cluster_group: clusterGroup.trim(),
      manual_opex_override: manualOpexOverride ? 1 : 0,
      override_note: overrideNote.trim(),
      same_design_source_id: sameDesignSourceId,
      same_design_group: sameDesignGroup,
      assigned_substation_id: assignedSubstationId,
      assigned_generator_ids: assignedGeneratorIds,
      net_metering: netMetering,
    };
  };

  const handleSaveDraft = async () => {
    setError('');
    if (!siteId) {
      setError('Please select a Site before saving a draft.');
      return;
    }
    if (!buildingName.trim()) {
      setActiveSec(1);
      setError('Please enter Building Name before saving a draft.');
      return;
    }
    setSaving(true);
    try {
      const payload = buildSurveyPayload('Survey Draft');
      if (building) {
        if (onRequirePassword) {
          setSaving(false);
          onRequirePassword(
            'verify',
            `Save draft edits to building survey "${buildingName.trim()}"`,
            async (password) => {
              await apiRequest(`/api/projects/${projectId}/solar-buildings/${building.id}`, {
                method: 'PUT',
                body: { ...payload, password },
              });
              await onSaved();
              onClose();
            }
          );
          return;
        }
        await apiRequest(`/api/projects/${projectId}/solar-buildings/${building.id}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest(`/api/projects/${projectId}/solar-buildings`, {
          method: 'POST',
          body: payload,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeSec < 5) {
      handleNextStep();
      return;
    }
    setError('');
    const missing = allMissingMandatory;

    if (missing.length > 0) {
      setMissingFields(missing);
      setActiveSec(missing[0].sec);
      setError(`Cannot save yet — ${missing.length} mandatory survey field(s) missing. Click any item below to jump and complete it.`);
      return;
    }
    setMissingFields([]);
    setSaving(true);
    try {
      const payload = buildSurveyPayload();
      if (building) {
        if (onRequirePassword) {
          setSaving(false);
          onRequirePassword(
            'verify',
            `Save edits to saved building survey "${buildingName.trim()}"`,
            async (password) => {
              await apiRequest(`/api/projects/${projectId}/solar-buildings/${building.id}`, {
                method: 'PUT',
                body: { ...payload, password },
              });
              await onSaved();
              onClose();
            }
          );
          return;
        }
        await apiRequest(`/api/projects/${projectId}/solar-buildings/${building.id}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await apiRequest(`/api/projects/${projectId}/solar-buildings`, {
          method: 'POST',
          body: payload,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save building survey.');
    } finally {
      setSaving(false);
    }
  };

  const sectionTabs = [
    { id: 1 as const, label: '1. Building & Roof' },
    { id: 2 as const, label: `2. Space N–S × E–W (${roofBlocks.length})` },
    { id: 3 as const, label: '3. Electrical & MCCB 1–4' },
    { id: 4 as const, label: '4. New Power Line' },
    { id: 5 as const, label: '5. Sketch & Sign-off' },
  ];

  const isTin = isTinShedRoof(roofType);

  const pendingSurveyItems = useMemo(() => {
    if (!building || dataStatus === 'Not suitable') return [] as Array<{ label: string; sec: 1 | 2 | 3 | 4 }>;
    const list: Array<{ label: string; sec: 1 | 2 | 3 | 4 }> = [];
    if (!gpsCoords.trim()) list.push({ label: 'GPS', sec: 1 });
    if (!surveyDate.trim()) list.push({ label: 'Survey Date', sec: 1 });
    if (!contacts.some((c) => c.name.trim() || c.mobile.trim())) list.push({ label: 'Contact', sec: 1 });
    if (!building.roof_access) list.push({ label: 'Roof Access', sec: 1 });
    if (!building.roof_surface) list.push({ label: 'Roof Surface', sec: 1 });
    if (!building.roof_condition) list.push({ label: 'Condition', sec: 1 });
    if (!building.waterproofing) list.push({ label: 'Waterproofing', sec: 1 });
    if (obstacles.length === 0 && !obstaclesOther.trim()) list.push({ label: 'Obstacles', sec: 1 });
    if (!liveHasDimensions && totalAreaSqft <= 0) list.push({ label: 'N-S × E-W', sec: 2 });
    if (!electrical.earthing) list.push({ label: 'Earthing', sec: 3 });
    if (!electrical.phase) list.push({ label: 'Phase', sec: 3 });
    if (!electrical.spare_breaker_space) list.push({ label: 'Spare Breaker', sec: 3 });
    if (!electrical.existing_mccb_text.trim() && !mccbRows.some((m) => m.rating_a.trim())) {
      list.push({ label: 'Existing MCCB', sec: 3 });
    }
    if (!electrical.existing_cable_text.trim() && !mccbRows.some((m) => m.cable_rm.trim())) {
      list.push({ label: 'Existing Cable', sec: 3 });
    }
    if (!powerLine.needed) list.push({ label: 'New Line?', sec: 4 });
    return list;
  }, [building, dataStatus, gpsCoords, surveyDate, contacts, obstacles, obstaclesOther, liveHasDimensions, totalAreaSqft, electrical, mccbRows, powerLine.needed]);

  const zonePlusFormula = useMemo(() => {
    if (roofBlocks.length <= 1) return '';
    return roofBlocks
      .map((r, i) =>
        r.ns_ft != null && r.ew_ft != null
          ? `${r.label || `Z${i + 1}`}: ${r.ns_ft}×${r.ew_ft}`
          : `${r.label || `Z${i + 1}`}: ${r.area_sqft}`
      )
      .join(' + ');
  }, [roofBlocks]);

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      disabled={saving}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4 backdrop-blur-xs"
    >
      <form
        onSubmit={handleSave}
        noValidate
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        {/* Header matching official SOLAR SITE SURVEY PDF */}
        <div className="flex flex-wrap items-start justify-between gap-2 border-b-4 border-amber-500 bg-[#0F2942] px-4 py-3 text-white sm:px-5">
          <div>
            <h3 className="text-sm font-bold tracking-wide uppercase">
              SOLAR SITE SURVEY {building ? `— ${building.building_name}` : ''}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-200 font-mono-tabular">
              Tick the boxes and fill in the blanks · Usable:{' '}
              <strong className="text-amber-300">{totalAreaSqft.toLocaleString('en-IN', { maximumFractionDigits: 2 })} sq ft</strong>
              {' · '}DC: <strong className="text-emerald-300">{liveDcKwp.toFixed(2)} kWp</strong>
              {' · '}AC: <strong className="text-white">{liveAcKw} kW</strong>
              {liveDesignPanels.panels > 0 ? ` · ${liveDesignPanels.panels} panels (${effectiveAssumptions.panel_watt}W)` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {building?.id && (
              <a
                href={`/api/reports/solar/${projectId}/building/${building.id}/pdf`}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-900 hover:bg-blue-100"
                title="Download printable Solar Site Survey Form PDF (with embedded 2D sketch)"
              >
                <FileText className="h-3.5 w-3.5" /> Survey Form PDF
              </a>
            )}
            <input
              ref={ocrInputRef}
              type="file"
              accept="image/*,application/pdf"
              capture="environment"
              className="hidden"
              onChange={handleOcrFileChange}
            />
            <button
              type="button"
              disabled={ocrLoading}
              onClick={() => ocrInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60"
              title="Snap a photo or upload a filled Site Survey Form PDF/JPG/PNG to auto-fill all 5 steps with OCR"
            >
              {ocrLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              {ocrLoading ? 'Reading Form...' : 'Scan Photo / PDF (OCR)'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close (Esc)"
              className="rounded-lg p-1.5 text-slate-200 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Smart Stepper Section Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          {sectionTabs.map((st) => {
            const secMissCount = getMissingForSection(st.id).length;
            const isComplete = secMissCount === 0 && (st.id <= activeSec || Boolean(building));
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setError('');
                  setActiveSec(st.id);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  activeSec === st.id
                    ? 'bg-slate-900 text-white'
                    : secMissCount > 0 && st.id < activeSec
                      ? 'bg-amber-50 text-amber-900 border border-amber-300'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <span>{st.label}</span>
                {secMissCount > 0 ? (
                  <span
                    className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-bold ${
                      activeSec === st.id ? 'bg-amber-400 text-slate-950' : 'bg-amber-200 text-amber-950'
                    }`}
                    title={`${secMissCount} required field(s) left`}
                  >
                    {secMissCount}
                  </span>
                ) : isComplete ? (
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${activeSec === st.id ? 'text-emerald-300' : 'text-emerald-600'}`}
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-4 text-xs">
          {isTin && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span className="font-medium">{TIN_SHED_WARNING}</span>
            </div>
          )}

          {pendingSurveyItems.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50/70 px-3 py-2 space-y-1.5 text-amber-950">
              <div className="text-[11px] font-semibold">
                Pending Survey Items ({pendingSurveyItems.length}) — tap to jump &amp; complete:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pendingSurveyItems.map((it) => (
                  <button
                    key={it.label}
                    type="button"
                    onClick={() => setActiveSec(it.sec)}
                    className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-amber-900 hover:bg-amber-100"
                  >
                    {it.label} (Sec {it.sec})
                  </button>
                ))}
              </div>
            </div>
          )}

          {ocrBanner && (
            <div className="flex items-start justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-950">
              <div>
                <span className="font-semibold">
                  Form OCR complete ({ocrBanner.confidence} confidence · {ocrBanner.matchedCount} section(s) filled):
                </span>{' '}
                <span>{ocrBanner.notes}</span>
              </div>
              <button type="button" onClick={() => setOcrBanner(null)} className="text-emerald-700 hover:text-emerald-950">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 space-y-2 text-red-900">
              <div className="flex items-start gap-2 font-semibold">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                <span>{error}</span>
              </div>
              {missingFields.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {missingFields.map((it) => (
                    <button
                      key={`${it.sec}-${it.label}`}
                      type="button"
                      onClick={() => setActiveSec(it.sec)}
                      className="rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-medium text-red-900 hover:bg-red-100"
                    >
                      {it.label} (Sec {it.sec})
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Smart Free-Space Match Suggestion (ONLY shown when free space actually matches an existing building!) */}
          {freeSpaceMatch && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2.5 text-xs">
              <div>
                <span className="font-semibold text-blue-950">
                  Free space matches &ldquo;{freeSpaceMatch.building.building_name}&rdquo; ({freeSpaceMatch.label}).
                </span>{' '}
                <span className="text-blue-900">
                  Load same Height, Floors, Roof Type, Condition &amp; Waterproofing?
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyMatchedBuildingLayout(freeSpaceMatch.building)}
                  className="rounded-lg bg-blue-700 px-3 py-1 font-semibold text-white hover:bg-blue-800"
                >
                  Yes, Load Same
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedMatchId(freeSpaceMatch.building.id)}
                  className="rounded-lg border border-blue-200 bg-white px-2.5 py-1 font-medium text-blue-800 hover:bg-blue-100"
                >
                  Not Same
                </button>
              </div>
            </div>
          )}

          {/* Focused Verify Box for fields that can differ even on identical buildings (Obstacles, MCCB, Cable) */}
          {showVerifyBox && !building && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 px-3.5 py-2.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-amber-950">
                  {duplicateFrom
                    ? `Duplicated from "${duplicateFrom.building_name}" — check only what differs (or Save directly if same):`
                    : `Layout loaded from "${sameDesignGroup || 'Reference'}" — verify these items:`}
                </span>
                <button
                  type="button"
                  onClick={() => setShowVerifyBox(false)}
                  className="text-[11px] font-medium text-amber-800 hover:underline"
                >
                  Looks Good ✓
                </button>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setActiveSec(1)}
                  className="rounded border border-amber-300 bg-white px-2 py-0.5 font-medium text-slate-800 hover:bg-amber-100"
                >
                  Obstacles: <strong>{obstacles.length > 0 ? obstacles.join(', ') : 'None ticked'}</strong>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSec(3)}
                  className="rounded border border-amber-300 bg-white px-2 py-0.5 font-medium text-slate-800 hover:bg-amber-100"
                >
                  MCCB: <strong>{mccbRows.map((m) => m.rating_a).filter(Boolean).join('+') || electrical.existing_mccb_text || 'Not set'}</strong>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSec(3)}
                  className="rounded border border-amber-300 bg-white px-2 py-0.5 font-medium text-slate-800 hover:bg-amber-100"
                >
                  Cable: <strong>{mccbRows.map((m) => m.cable_rm).filter(Boolean).join('+') || electrical.existing_cable_text || 'Not set'}</strong>
                </button>
              </div>
            </div>
          )}

          {/* SECTION 1: BUILDING & ROOF INFO */}
          {activeSec === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Site / Campus *</label>
                  <select
                    value={siteId}
                    onChange={(e) => setSiteId(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.site_code} — {s.site_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Building Name *</label>
                  <input
                    type="text"
                    required
                    value={buildingName}
                    onChange={(e) => setBuildingName(e.target.value)}
                    placeholder="e.g., Barrack-01, Admin Building"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Survey Date</label>
                  <input
                    type="date"
                    value={surveyDate}
                    onChange={(e) => setSurveyDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Building Code (auto if blank)</label>
                  <input
                    type="text"
                    value={buildingCode}
                    onChange={(e) => setBuildingCode(e.target.value)}
                    placeholder="B01"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">GPS Coordinates</label>
                  <input
                    type="text"
                    value={gpsCoords}
                    onChange={(e) => setGpsCoords(e.target.value)}
                    placeholder="23.8103°N, 90.4125°E"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>

              {/* Dynamic Multiple Contact Persons */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                    <Users className="h-3.5 w-3.5 text-slate-500" />
                    Contact Persons ({contacts.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setContacts((prev) => [
                        ...prev,
                        { id: uid('cnt'), name: '', designation: '', mobile: '', role: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" /> Add Contact
                  </button>
                </div>
                <div className="space-y-1.5">
                  {contacts.map((cnt, idx) => (
                    <div key={cnt.id || idx} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        value={cnt.name}
                        onChange={(e) =>
                          setContacts((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                        }
                        placeholder={idx === 0 ? 'Primary Contact Name' : 'Contact Name'}
                        className="col-span-4 sm:col-span-3 rounded border border-slate-300 bg-white px-2 py-1"
                      />
                      <input
                        type="text"
                        value={cnt.designation || ''}
                        onChange={(e) =>
                          setContacts((prev) => prev.map((x, i) => (i === idx ? { ...x, designation: e.target.value } : x)))
                        }
                        placeholder="Designation"
                        className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1"
                      />
                      <input
                        type="text"
                        value={cnt.mobile}
                        onChange={(e) =>
                          setContacts((prev) => prev.map((x, i) => (i === idx ? { ...x, mobile: e.target.value } : x)))
                        }
                        placeholder="01XXXXXXXXX"
                        className="col-span-4 sm:col-span-3 rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                      />
                      <input
                        type="text"
                        value={cnt.role || ''}
                        onChange={(e) =>
                          setContacts((prev) => prev.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))
                        }
                        placeholder="Role (Keyholder / OC)"
                        className="hidden sm:block sm:col-span-2 rounded border border-slate-300 bg-white px-2 py-1"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setContacts((prev) =>
                            prev.length > 1 ? prev.filter((_, i) => i !== idx) : [{ id: uid('cnt'), name: '', designation: '', mobile: '', role: 'Primary Contact' }]
                          )
                        }
                        className="col-span-1 flex justify-center p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Roof Type</label>
                  <select
                    value={roofType}
                    onChange={(e) => setRoofType(e.target.value as SolarRoofType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="RCC">RCC</option>
                    <option value="Tin Shed">Tin Shed</option>
                    <option value="Concrete + Tin">Concrete + Tin</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Roof Access</label>
                  <select
                    value={roofAccess}
                    onChange={(e) => setRoofAccess(e.target.value as SolarRoofAccess)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="Stair">Stair</option>
                    <option value="Ladder">Ladder</option>
                    <option value="None">None</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Surface</label>
                  <select
                    value={roofSurface}
                    onChange={(e) => setRoofSurface(e.target.value as SolarRoofSurface)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="Flat">Flat</option>
                    <option value="Sloped">Sloped</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Condition</label>
                  <select
                    value={roofCondition}
                    onChange={(e) => setRoofCondition(e.target.value as SolarRoofCondition)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="Good">Good</option>
                    <option value="Average">Average</option>
                    <option value="Weak/Leakage">Weak/Leakage</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Waterproofing</label>
                  <select
                    value={waterproofing}
                    onChange={(e) => setWaterproofing(e.target.value as SolarWaterproofing)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                    <option value="Unsure">Unsure</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Building Height (ft)</label>
                  <input
                    type="number"
                    step="any"
                    value={heightFt}
                    onChange={(e) => setHeightFt(e.target.value)}
                    placeholder="e.g., 45"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Number of Floors</label>
                  <input
                    type="number"
                    value={numFloors}
                    onChange={(e) => setNumFloors(e.target.value)}
                    placeholder="e.g., 4"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Data Status</label>
                  <select
                    value={dataStatus}
                    onChange={(e) => setDataStatus(e.target.value as SolarDataStatus)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="Measured">Measured (On-Roof)</option>
                    <option value="Approx">Approx (Ground Estimate)</option>
                    <option value="Not suitable">CAPEX Suggested (Hold)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-slate-100 pt-3">
                <label className="block font-medium text-slate-700">Obstacles & Shading on Roof</label>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {ROOF_OBSTACLE_OPTIONS.map((opt) => (
                    <label key={opt} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={obstacles.includes(opt)}
                        onChange={() => toggleArrItem(obstacles, opt, setObstacles)}
                      />
                      {opt}
                    </label>
                  ))}
                </div>
                <input
                  type="text"
                  value={obstaclesOther}
                  onChange={(e) => setObstaclesOther(e.target.value)}
                  placeholder="Other shading / obstacle details (optional)"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-700">Roof Photo Checklist</label>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {ROOF_PHOTO_CHECKLIST.map((ph) => (
                      <label key={ph} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={roofPhotos.includes(ph)}
                          onChange={() => toggleArrItem(roofPhotos, ph, setRoofPhotos)}
                        />
                        {ph}
                      </label>
                    ))}
                  </div>
                </div>
                {onOpenUploadPhotos && (
                  <button
                    type="button"
                    onClick={onOpenUploadPhotos}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileUp className="h-3.5 w-3.5" /> Upload Photos
                  </button>
                )}
              </div>
            </div>
          )}

          {/* SECTION 2: DYNAMIC ROOF MEASUREMENTS & PANEL SPECS */}
          {activeSec === 2 && (
            <div className="space-y-3">
              {/* Editable Panel Size & Row-Gap Optimization (Per-Building Override) */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-800">
                      Panel Size &amp; Row-Gap Optimization{' '}
                      <span className="font-mono-tabular font-normal text-slate-500">
                        ({effectiveAssumptions.panel_watt}W · {effectiveAssumptions.panel_length_ft} ft × {effectiveAssumptions.panel_width_in} in · Gap {effectiveAssumptions.row_gap_ft} ft / {round2(effectiveAssumptions.row_gap_ft * 12)} in · Safe ≤2 in / Max {effectiveAssumptions.walkway_shrink_in} in)
                      </span>
                    </div>
                    {hasPanelOverride(panelConfig) && (
                      <div className="text-[11px] text-emerald-800 font-medium">
                        Custom panel override active for this building
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {hasPanelOverride(panelConfig) && (
                      <button
                        type="button"
                        onClick={() => setPanelConfig({})}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" /> Use Project Default
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowPanelSpecs((v) => !v)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {showPanelSpecs ? 'Hide Specs' : 'Edit Panel / Gap'}
                    </button>
                  </div>
                </div>

                {showPanelSpecs && (
                  <div className="space-y-2.5 border-t border-slate-200 pt-2.5">
                    {solarPanels.length > 0 && (
                      <label className="block space-y-0.5">
                        <span className="text-[11px] text-slate-600">Select Panel from Library (auto-fills datasheet size)</span>
                        <select
                          value={panelConfig.panel_code || ''}
                          onChange={(e) => {
                            const code = e.target.value;
                            if (!code) {
                              setPanelConfig({});
                              return;
                            }
                            const found = solarPanels.find((p) => p.code === code);
                            if (found) {
                              setPanelConfig({
                                ...panelConfig,
                                panel_code: found.code,
                                panel_brand: found.brand,
                                panel_model: found.model,
                                preset_label: found.label,
                                panel_watt: found.watt,
                                panel_length_ft: found.length_ft,
                                panel_width_in: found.width_in,
                                joint_gap_in: found.joint_gap_in,
                              });
                            }
                          }}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Use Project Default ({assumptions.panel_label || `${assumptions.panel_watt}W`})</option>
                          {solarPanels.map((p) => (
                            <option key={p.id} value={p.code}>
                              {p.brand} — {p.model} — {p.watt}W ({p.length_ft} ft × {p.width_in} in)
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 mr-1">Quick Preset:</span>
                      {SOLAR_PANEL_PRESETS.map((pr) => {
                        const active =
                          effectiveAssumptions.panel_watt === pr.panel_watt &&
                          effectiveAssumptions.panel_length_ft === pr.panel_length_ft &&
                          effectiveAssumptions.panel_width_in === pr.panel_width_in;
                        return (
                          <button
                            key={pr.id}
                            type="button"
                            onClick={() =>
                              setPanelConfig((prev) => ({
                                ...prev,
                                panel_code: pr.id,
                                panel_watt: pr.panel_watt,
                                panel_length_ft: pr.panel_length_ft,
                                panel_width_in: pr.panel_width_in,
                                joint_gap_in: pr.joint_gap_in,
                                preset_label: pr.label,
                              }))
                            }
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                              active
                                ? 'border-emerald-700 bg-emerald-800 text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {pr.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-600">Watt (W)</span>
                        <input
                          type="number"
                          step="any"
                          value={panelConfig.panel_watt ?? effectiveAssumptions.panel_watt}
                          onChange={(e) =>
                            setPanelConfig({ ...panelConfig, panel_watt: e.target.value === '' ? null : Number(e.target.value) })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-600">Length N-S (ft)</span>
                        <input
                          type="number"
                          step="any"
                          value={panelConfig.panel_length_ft ?? effectiveAssumptions.panel_length_ft}
                          onChange={(e) =>
                            setPanelConfig({ ...panelConfig, panel_length_ft: e.target.value === '' ? null : Number(e.target.value) })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-600">Width E-W (in)</span>
                        <input
                          type="number"
                          step="any"
                          value={panelConfig.panel_width_in ?? effectiveAssumptions.panel_width_in}
                          onChange={(e) =>
                            setPanelConfig({ ...panelConfig, panel_width_in: e.target.value === '' ? null : Number(e.target.value) })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-600">Joint Gap (in)</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={panelConfig.joint_gap_in ?? effectiveAssumptions.joint_gap_in ?? 0}
                          onChange={(e) =>
                            setPanelConfig({ ...panelConfig, joint_gap_in: e.target.value === '' ? null : Number(e.target.value) })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-600">Row Gap (in)</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={round2((panelConfig.row_gap_ft ?? effectiveAssumptions.row_gap_ft) * 12)}
                          onChange={(e) =>
                            setPanelConfig({
                              ...panelConfig,
                              row_gap_ft: e.target.value === '' ? null : round2(Number(e.target.value) / 12),
                            })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-600">Max Shrink (in) · Safe ≤2</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={panelConfig.walkway_shrink_in ?? effectiveAssumptions.walkway_shrink_in}
                          onChange={(e) =>
                            setPanelConfig({
                              ...panelConfig,
                              walkway_shrink_in: e.target.value === '' ? null : Number(e.target.value),
                            })
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-semibold text-slate-900">Dynamic Roof Blocks / Measurements</h4>
                  <p className="text-[11px] text-slate-500">
                    Add as many roof blocks as needed. Feasibility reports show only <strong>Total Usable Area (sq ft)</strong>; N-S &amp; E-W stay strictly in Detailed Design.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setRoofBlocks((prev) => [
                      ...prev,
                      {
                        id: uid('blk'),
                        label: `Part ${prev.length + 1}`,
                        ns_ft: null,
                        ew_ft: null,
                        area_sqft: 0,
                        manual_override: false,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Roof Block / Measurement
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[11px]">
                <span className="font-medium text-amber-950">
                  Other (Unvisited / Common Measurement):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: '2,500 sq ft', sqft: 2500 },
                    { label: '3,500 sq ft', sqft: 3500 },
                    { label: '5,000 sq ft', sqft: 5000 },
                    { label: '7,500 sq ft', sqft: 7500 },
                  ].map((cmn) => (
                    <button
                      key={cmn.sqft}
                      type="button"
                      onClick={() => {
                        setDataStatus('Approx');
                        setRevisionNote((prev) =>
                          prev && prev.includes('Common Estimated Measurement')
                            ? prev
                            : [prev, `Other (Common Estimated Measurement: ${cmn.sqft} sq ft) — pending physical visit.`]
                                .filter(Boolean)
                                .join(' | ')
                        );
                        setRoofBlocks([
                          {
                            id: uid('cmn'),
                            label: 'Other — Common Estimated Measurement',
                            ns_ft: null,
                            ew_ft: null,
                            area_sqft: cmn.sqft,
                            manual_override: true,
                          },
                        ]);
                      }}
                      className="rounded border border-amber-300 bg-white px-2 py-0.5 font-medium text-amber-950 hover:bg-amber-100"
                    >
                      {cmn.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-2.5 py-2">Label / Zone</th>
                      <th className="px-2 py-2 w-24">N-S (ft)</th>
                      <th className="px-2 py-2 w-24">E-W (ft)</th>
                      <th className="px-2 py-2 w-28">Area (sq ft)</th>
                      <th className="px-2 py-2 w-20">Manual?</th>
                      <th className="px-2 py-2 w-24">Panels / Util</th>
                      <th className="px-2 py-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {roofBlocks.map((blk, bi) => {
                      const calc = liveBlockCalcs[bi];
                      return (
                        <React.Fragment key={blk.id}>
                          <tr>
                            <td className="px-2 py-1.5">
                              <input
                                type="text"
                                value={blk.label}
                                onChange={(e) => updateBlock(blk.id, { label: e.target.value })}
                                placeholder="Part 1 / Main Slab"
                                className="w-full rounded border border-slate-300 px-2 py-1"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                step="any"
                                value={blk.ns_ft ?? ''}
                                onChange={(e) =>
                                  updateBlock(blk.id, {
                                    ns_ft: e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                                placeholder="ft"
                                className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                step="any"
                                value={blk.ew_ft ?? ''}
                                onChange={(e) =>
                                  updateBlock(blk.id, {
                                    ew_ft: e.target.value === '' ? null : Number(e.target.value),
                                  })
                                }
                                placeholder="ft"
                                className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                step="any"
                                value={blk.area_sqft || ''}
                                readOnly={!blk.manual_override}
                                onChange={(e) =>
                                  updateBlock(blk.id, {
                                    area_sqft: Number(e.target.value) || 0,
                                    manual_override: true,
                                  })
                                }
                                className={`w-full rounded border px-2 py-1 font-mono-tabular ${
                                  blk.manual_override
                                    ? 'border-amber-400 bg-amber-50/40'
                                    : 'border-slate-200 bg-slate-50 text-slate-800'
                                }`}
                              />
                            </td>
                            <td className="px-2 py-1.5 text-center">
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={blk.manual_override}
                                  onChange={(e) =>
                                    updateBlock(blk.id, { manual_override: e.target.checked })
                                  }
                                />
                                Override
                              </label>
                            </td>
                            <td className="px-2 py-1.5 font-mono-tabular text-slate-700">
                              {calc.panels > 0 ? (
                                <span>
                                  <strong>{calc.panels}</strong>
                                  <span className="text-[10px] text-slate-400"> ({calc.areaUtilizationPct}%)</span>
                                </span>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              {roofBlocks.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setRoofBlocks((prev) => prev.filter((x) => x.id !== blk.id))}
                                  className="p-1 text-slate-400 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                          {calc.optimized && calc.optimizationNote && (
                            <tr className={calc.requiresApproval ? 'bg-red-50/80' : 'bg-amber-50/70'}>
                              <td
                                colSpan={7}
                                className={`px-3 py-1 text-[11px] font-medium ${
                                  calc.requiresApproval ? 'text-red-800' : 'text-amber-900'
                                }`}
                              >
                                {calc.requiresApproval ? 'Approval Required' : 'Row-Gap Optimized'} ({blk.label}): {calc.optimizationNote}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                <div>
                  <div className="text-[11px] text-emerald-900">Total Usable Roof Area (Auto-Summed)</div>
                  <div className="font-mono-tabular text-xl font-semibold text-emerald-950">
                    {totalAreaSqft.toLocaleString('en-IN', { maximumFractionDigits: 2 })} sq ft
                  </div>
                  {zonePlusFormula && (
                    <div className="mt-0.5 font-mono-tabular text-[10.5px] text-emerald-800">
                      {zonePlusFormula}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-right font-mono-tabular">
                    <div className="text-xs font-semibold text-slate-900">
                      {liveCapacityBasis === 'panel_count'
                        ? `${liveDesignPanels.panels} pcs × ${effectiveAssumptions.panel_watt}W = ${liveDcKwp.toFixed(2)} kWp DC / ${liveAcKw} kW AC`
                        : `${liveDcKwp.toFixed(2)} kWp DC / ${liveAcKw} kW AC (Area fallback)`}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {liveCapacityBasis === 'panel_count'
                        ? `Single unified capacity · AC = ROUND(DC ÷ ${assumptions.dc_ac_ratio})`
                        : `Enter N-S & E-W ft above for exact panel-count sizing (${assumptions.packing_density_sqft} sq ft/kWp used)`}
                      {liveDesignPanels.utilPct > 0 ? ` · ${liveDesignPanels.utilPct}% area used` : ''}
                      {liveDesignPanels.optimizedCount > 0 ? ` · ${liveDesignPanels.optimizedCount} optimized` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShow2DPreview(true)}
                    disabled={liveDesignPanels.panels === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                    title="Open live 2D panel-wise preliminary layout"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" /> 2D Layout
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: ELECTRICAL & DYNAMIC MCCB */}
          {activeSec === 3 && (
            <div className="space-y-4">
              {/* Site-Level Multi-Substation & Shared Generator Assignment */}
              {(activeSiteProfile.substations.length > 0 || activeSiteProfile.generators.length > 0 || activeSiteProfile.merged_sanctioned_load_kw) && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-emerald-950">
                      Site Power Assignment ({activeSiteObj?.site_name})
                    </span>
                    {activeSiteProfile.merged_sanctioned_load_kw && (
                      <span className="rounded bg-white px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-emerald-800 border border-emerald-200">
                        Merged Sanctioned Load: {activeSiteProfile.merged_sanctioned_load_kw} kW
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {activeSiteProfile.substations.length > 0 && (
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">
                          Feeding Substation / Transformer
                        </label>
                        <select
                          value={assignedSubstationId}
                          onChange={(e) => {
                            const id = e.target.value;
                            setAssignedSubstationId(id);
                            const sub = activeSiteProfile.substations.find((x) => x.id === id);
                            if (sub) {
                              setElectrical((prev) => ({
                                ...prev,
                                substation_kva: sub.kva || prev.substation_kva,
                                voltage_ratio: sub.voltage_ratio || prev.voltage_ratio,
                              }));
                            }
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Select Substation...</option>
                          {activeSiteProfile.substations.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label} — {s.kva} kVA ({s.voltage_ratio})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {activeSiteProfile.generators.length > 0 && (
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">
                          Connected Generator(s)
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {activeSiteProfile.generators.map((g) => {
                            const checked = assignedGeneratorIds.includes(g.id);
                            return (
                              <label
                                key={g.id}
                                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                                  checked
                                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                                    : 'border-slate-300 bg-white text-slate-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const next = checked
                                      ? assignedGeneratorIds.filter((id) => id !== g.id)
                                      : [...assignedGeneratorIds, g.id];
                                    setAssignedGeneratorIds(next);
                                    const picked = activeSiteProfile.generators.filter((x) => next.includes(x.id));
                                    if (picked.length > 0) {
                                      setElectrical((prev) => ({
                                        ...prev,
                                        generator_kva: picked.map((p) => p.kva).filter(Boolean).join('+'),
                                        ats_available: picked.some((p) => p.ats_available === 'Yes') ? 'Yes' : prev.ats_available,
                                      }));
                                    }
                                  }}
                                />
                                {g.label} ({g.kva} kVA)
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Utility Name</label>
                  <input
                    type="text"
                    value={electrical.utility}
                    onChange={(e) => setElectrical({ ...electrical, utility: e.target.value })}
                    placeholder="DESCO / DPDC / BREB / BPDB"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Sub-station Capacity (kVA)</label>
                  <input
                    type="text"
                    value={electrical.substation_kva}
                    onChange={(e) => setElectrical({ ...electrical, substation_kva: e.target.value })}
                    placeholder="e.g., 400"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Voltage Ratio</label>
                  <input
                    type="text"
                    value={electrical.voltage_ratio}
                    onChange={(e) => setElectrical({ ...electrical, voltage_ratio: e.target.value })}
                    placeholder="11/0.4 kV"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">MDB Busbar (A)</label>
                  <input
                    type="text"
                    value={electrical.mdb_busbar_a}
                    onChange={(e) => setElectrical({ ...electrical, mdb_busbar_a: e.target.value })}
                    placeholder="A"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">MDB Location</label>
                  <input
                    type="text"
                    value={electrical.mdb_location}
                    onChange={(e) => setElectrical({ ...electrical, mdb_location: e.target.value })}
                    placeholder="Room / floor"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Sanctioned Load (kW)</label>
                  <input
                    type="text"
                    value={electrical.sanctioned_load_kw}
                    onChange={(e) => setElectrical({ ...electrical, sanctioned_load_kw: e.target.value })}
                    placeholder="kW"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Avg Monthly Units (kWh)</label>
                  <input
                    type="text"
                    value={electrical.avg_monthly_kwh}
                    onChange={(e) => setElectrical({ ...electrical, avg_monthly_kwh: e.target.value })}
                    placeholder="Last 12 months"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Tariff Category</label>
                  <input
                    type="text"
                    value={electrical.tariff_category}
                    onChange={(e) => setElectrical({ ...electrical, tariff_category: e.target.value })}
                    placeholder="LT-A / LT-C / MT"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Earthing</label>
                  <select
                    value={electrical.earthing}
                    onChange={(e) => setElectrical({ ...electrical, earthing: e.target.value as 'Yes' | 'No' | '' })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">--</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Phase</label>
                  <select
                    value={electrical.phase}
                    onChange={(e) => setElectrical({ ...electrical, phase: e.target.value as '1-phase' | '3-phase' | '' })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">--</option>
                    <option value="1-phase">1-phase</option>
                    <option value="3-phase">3-phase</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Spare Breaker</label>
                  <select
                    value={electrical.spare_breaker_space}
                    onChange={(e) => setElectrical({ ...electrical, spare_breaker_space: e.target.value as 'Yes' | 'No' | '' })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">--</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">ATS Available</label>
                  <select
                    value={electrical.ats_available}
                    onChange={(e) => setElectrical({ ...electrical, ats_available: e.target.value as 'Yes' | 'No' | '' })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">--</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Generator Rating (kVA)</label>
                  <input
                    type="text"
                    value={electrical.generator_kva}
                    onChange={(e) => setElectrical({ ...electrical, generator_kva: e.target.value })}
                    placeholder="e.g., 250"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Power Factor (PF)</label>
                  <input
                    type="text"
                    value={electrical.pf}
                    onChange={(e) => setElectrical({ ...electrical, pf: e.target.value })}
                    placeholder="0.8"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Sub-station to Building</label>
                  <select
                    value={electrical.substation_to_building}
                    onChange={(e) =>
                      setElectrical({
                        ...electrical,
                        substation_to_building: e.target.value as 'Overhead' | 'Underground' | 'Both' | '',
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">--</option>
                    <option value="Overhead">Overhead</option>
                    <option value="Underground">Underground</option>
                    <option value="Both">Both</option>
                  </select>
                </div>
              </div>

              {/* Dynamic MCCB Rows */}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">MCCB &amp; Cable Entries ({mccbRows.length})</span>
                  <button
                    type="button"
                    onClick={() =>
                      setMccbRows((prev) => [
                        ...prev,
                        { id: uid('mccb'), label: `MCCB ${prev.length + 1}`, rating_a: '', cable_rm: '', max_load_a: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add MCCB
                  </button>
                </div>
                <div className="space-y-1.5">
                  {mccbRows.map((m) => (
                    <div key={m.id} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        value={m.label}
                        onChange={(e) =>
                          setMccbRows((prev) => prev.map((x) => (x.id === m.id ? { ...x, label: e.target.value } : x)))
                        }
                        placeholder="MCCB 1"
                        className="col-span-3 rounded border border-slate-300 px-2 py-1"
                      />
                      <input
                        type="text"
                        value={m.rating_a}
                        onChange={(e) =>
                          setMccbRows((prev) => prev.map((x) => (x.id === m.id ? { ...x, rating_a: e.target.value } : x)))
                        }
                        placeholder="Rating (A)"
                        className="col-span-3 rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                      />
                      <input
                        type="text"
                        value={m.cable_rm}
                        onChange={(e) =>
                          setMccbRows((prev) => prev.map((x) => (x.id === m.id ? { ...x, cable_rm: e.target.value } : x)))
                        }
                        placeholder="Cable (RM)"
                        className="col-span-3 rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                      />
                      <input
                        type="text"
                        value={m.max_load_a}
                        onChange={(e) =>
                          setMccbRows((prev) => prev.map((x) => (x.id === m.id ? { ...x, max_load_a: e.target.value } : x)))
                        }
                        placeholder="Max Load (A)"
                        className="col-span-2 rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => setMccbRows((prev) => prev.filter((x) => x.id !== m.id))}
                        className="col-span-1 flex justify-center p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Automated IEC 60364-5-52 MCCB & Inverter Cable Sizing Preview */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800">
                    Automated Inverter AC Cable &amp; MCCB Sizing ({liveElecCheck.sizingStandardLabel})
                  </div>
                  <span className="font-mono-tabular text-[11px] text-slate-500">
                    {liveAcKw} kW AC · {electrical.phase || '3-phase'} · {liveElecCheck.systemVoltageV}V · PF {effectiveAssumptions.pf}
                  </span>
                </div>

                {/* Live Engineering Strip */}
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] sm:grid-cols-4 font-mono-tabular">
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Full Load (Ib) / Design (Id)</div>
                    <div className="font-semibold text-slate-900">
                      {liveElecCheck.fullLoadCurrentA.toFixed(1)} A / {liveElecCheck.designCurrentA.toFixed(1)} A
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Recommended MCCB</div>
                    <div className="font-semibold text-slate-900">
                      {liveElecCheck.recommendedMccbA ? `${liveElecCheck.recommendedMccbA} A` : `Req ${liveElecCheck.requiredMccbA.toFixed(1)} A`}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Recommended Cable (Iz)</div>
                    <div className="font-semibold text-emerald-800">
                      {liveElecCheck.recommendedCableLabel || `${liveElecCheck.requiredCableRm} RM`}
                      {liveElecCheck.cableDeratedAmpacityA ? ` · ${liveElecCheck.cableDeratedAmpacityA.toFixed(0)}A` : ''}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Load: {liveElecCheck.cableLoadUtilizationPct}% · k={liveElecCheck.combinedDeratingFactor}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Voltage Drop ({liveElecCheck.routeLengthM}m)</div>
                    <div
                      className={`font-semibold ${
                        liveElecCheck.voltageDropPct > (effectiveAssumptions.max_voltage_drop_pct ?? 1.5)
                          ? 'text-red-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {liveElecCheck.voltageDropV.toFixed(2)} V ({liveElecCheck.voltageDropPct.toFixed(2)}%)
                    </div>
                    {liveElecCheck.upsizedForVoltageDrop && (
                      <div className="font-sans text-[10px] font-medium text-amber-800">
                        Upsized for Vd ≤ {effectiveAssumptions.max_voltage_drop_pct ?? 1.5}%
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-600">Existing MCCB (for check, e.g. 100, TP 63, UC, 160+250)</label>
                    <input
                      type="text"
                      value={electrical.existing_mccb_text}
                      onChange={(e) => setElectrical({ ...electrical, existing_mccb_text: e.target.value })}
                      placeholder="Auto from MCCB rows if blank"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono-tabular"
                    />
                    <div className="mt-1 text-[11px] font-mono-tabular text-slate-700">
                      Req: <strong>{liveElecCheck.requiredMccbA.toFixed(2)} A</strong> · Status:{' '}
                      <strong className={liveElecCheck.mccbStatus === 'OK' ? 'text-emerald-700' : liveElecCheck.mccbStatus === 'Verify' ? 'text-amber-700' : 'text-red-700'}>
                        {liveElecCheck.mccbStatus}
                      </strong>
                      {liveElecCheck.recommendedMccbA ? ` (Rec: ${liveElecCheck.recommendedMccbA} A)` : ''}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-600">Existing Cable (RM/mm², for check)</label>
                    <input
                      type="text"
                      value={electrical.existing_cable_text}
                      onChange={(e) => setElectrical({ ...electrical, existing_cable_text: e.target.value })}
                      placeholder="Auto from MCCB rows if blank"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono-tabular"
                    />
                    <div className="mt-1 text-[11px] font-mono-tabular text-slate-700">
                      Req: <strong>{liveElecCheck.requiredCableRm.toFixed(2)} RM</strong>
                      {liveElecCheck.existingCableAmpacityA ? ` (Ext Iz ~${liveElecCheck.existingCableAmpacityA.toFixed(0)}A)` : ''}
                      {' · '}Status:{' '}
                      <strong className={liveElecCheck.cableStatus === 'OK' ? 'text-emerald-700' : liveElecCheck.cableStatus === 'Verify' ? 'text-amber-700' : 'text-red-700'}>
                        {liveElecCheck.cableStatus}
                      </strong>
                      {liveElecCheck.recommendedCableLabel ? ` (Rec: ${liveElecCheck.recommendedCableLabel})` : ''}
                    </div>
                  </div>
                </div>
                <div className="text-[10.5px] text-slate-500">
                  <strong>DC String Cable:</strong> {liveElecCheck.dcStringCableNote}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-medium text-slate-700">Electrical Photo Checklist</label>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {ELECTRICAL_PHOTO_CHECKLIST.map((ph) => (
                    <label key={ph} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={(electrical.electrical_photos || []).includes(ph)}
                        onChange={() =>
                          toggleArrItem(electrical.electrical_photos || [], ph, (next) =>
                            setElectrical({ ...electrical, electrical_photos: next })
                          )
                        }
                      />
                      {ph}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 4: NEW POWER LINE (OPTIONAL) */}
          {activeSec === 4 && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">New Power Line Needed?</label>
                  <select
                    value={powerLine.needed}
                    onChange={(e) => setPowerLine({ ...powerLine, needed: e.target.value as 'Yes' | 'No' | '' })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">How to Draw</label>
                  <select
                    value={powerLine.method}
                    onChange={(e) => setPowerLine({ ...powerLine, method: e.target.value as 'Overhead' | 'Underground' | '' })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">--</option>
                    <option value="Overhead">Overhead</option>
                    <option value="Underground">Underground</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Approx New Length (RM)</label>
                  <input
                    type="text"
                    value={powerLine.approx_length_rm}
                    onChange={(e) => setPowerLine({ ...powerLine, approx_length_rm: e.target.value })}
                    placeholder="e.g., 50"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-medium text-slate-700">Route Obstacles</label>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {POWER_LINE_OBSTACLES.map((obs) => (
                    <label key={obs} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={(powerLine.obstacles || []).includes(obs)}
                        onChange={() =>
                          toggleArrItem(powerLine.obstacles || [], obs, (next) =>
                            setPowerLine({ ...powerLine, obstacles: next })
                          )
                        }
                      />
                      {obs}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">Route Description (Sub-station to MDB)</label>
                <textarea
                  rows={3}
                  value={powerLine.route_description}
                  onChange={(e) => setPowerLine({ ...powerLine, route_description: e.target.value })}
                  placeholder="Describe cable tray / trenching / overhead pole path..."
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-medium text-slate-700">Power Line Photo Checklist</label>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {POWER_LINE_PHOTO_CHECKLIST.map((ph) => (
                    <label key={ph} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={(powerLine.photos || []).includes(ph)}
                        onChange={() =>
                          toggleArrItem(powerLine.photos || [], ph, (next) =>
                            setPowerLine({ ...powerLine, photos: next })
                          )
                        }
                      />
                      {ph}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 5: SKETCH, REVISION CONTROL, CLUSTERING & NET METERING */}
          {activeSec === 5 && (
            <div className="space-y-4">
              {/* Manual Cluster / Special OPEX Consideration */}
              <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={manualOpexOverride}
                    onChange={(e) => setManualOpexOverride(e.target.checked)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-semibold text-slate-900">
                      Manual Cluster / Special OPEX Consideration
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Use for roofs below {assumptions.opex_threshold_kwp} kWp DC that are clustered with nearby buildings on the same site to exceed {assumptions.opex_threshold_kwp} kWp combined.
                    </div>
                  </div>
                </label>
                {manualOpexOverride && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 pt-1">
                    <input
                      type="text"
                      value={clusterGroup}
                      onChange={(e) => setClusterGroup(e.target.value)}
                      placeholder="Cluster name (e.g., Barrack Cluster A)"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      required={manualOpexOverride}
                      value={overrideNote}
                      onChange={(e) => setOverrideNote(e.target.value)}
                      placeholder="Mandatory note (e.g., Clustered with Dining & Barrack-01)"
                      className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                  </div>
                )}
              </div>

              {/* Revision Control */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Revision Status</label>
                  <select
                    value={revisionStatus}
                    onChange={(e) => setRevisionStatus(e.target.value as SolarRevisionStatus)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                  >
                    <option value="Survey Draft">Survey Draft</option>
                    <option value="Design Verified">Design Verified</option>
                    <option value="Final As-Built">Final As-Built</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium text-slate-700">Revision Note</label>
                  <input
                    type="text"
                    value={revisionNote}
                    onChange={(e) => setRevisionNote(e.target.value)}
                    placeholder="e.g., Updated usable area after shading check"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
              </div>

              {revisionHistory.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowHistory(!showHistory)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 hover:underline"
                  >
                    <History className="h-3.5 w-3.5" />
                    {showHistory ? 'Hide' : 'Show'} Revision History ({revisionHistory.length})
                  </button>
                  {showHistory && (
                    <div className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px]">
                      {revisionHistory.map((h, i) => (
                        <div key={i} className="py-1 flex flex-wrap justify-between gap-2">
                          <span>
                            <strong className="font-mono-tabular">{h.date}</strong> · {h.status} — {h.note}
                          </span>
                          <span className="font-mono-tabular text-slate-500">
                            {Number(h.total_area_sqft || 0).toLocaleString('en-IN')} sq ft
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Net Metering 2025 Readiness */}
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <div className="font-semibold text-slate-800">Net Metering 2025 Readiness Flags</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={netMetering.single_phase_eligible}
                      onChange={(e) => setNetMetering({ ...netMetering, single_phase_eligible: e.target.checked })}
                    />
                    Single-phase eligibility checked
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={netMetering.sanctioned_load_matched}
                      onChange={(e) => setNetMetering({ ...netMetering, sanctioned_load_matched: e.target.checked })}
                    />
                    AC capacity matched to sanctioned load
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={netMetering.dues_cleared}
                      onChange={(e) => setNetMetering({ ...netMetering, dues_cleared: e.target.checked })}
                    />
                    Outstanding utility dues cleared
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={netMetering.sreda_approved_equipment}
                      onChange={(e) => setNetMetering({ ...netMetering, sreda_approved_equipment: e.target.checked })}
                    />
                    SREDA-approved modules &amp; inverters noted
                  </label>
                </div>
              </div>

              {/* Section 5: SKETCH (roof / open space, MDB position, new cable route) + Surveyor & Signature */}
              <div className="border-t border-slate-100 pt-3 space-y-3">
                <div className="rounded-lg border border-slate-300 bg-white p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold text-slate-950">5</span>
                        SKETCH — roof / open space, MDB position, new cable route
                      </span>
                      <p className="text-[10px] text-slate-500">Draw directly on the grid below (North ↑ points up) or describe the layout in notes.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const cv = sketchCanvasRef.current;
                        if (!cv) return;
                        const ctx = cv.getContext('2d');
                        if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <RotateCcw className="h-3 w-3" /> Clear Sketch
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="md:col-span-2 relative overflow-hidden rounded-md border border-slate-300 bg-[linear-gradient(to_right,#e2e8f0_1px,transparent_1px),linear-gradient(to_bottom,#e2e8f0_1px,transparent_1px)] bg-[size:20px_20px]">
                      <canvas
                        ref={sketchCanvasRef}
                        width={560}
                        height={210}
                        className="h-[190px] w-full cursor-crosshair touch-none"
                        onPointerDown={(e) => {
                          const cv = sketchCanvasRef.current;
                          if (!cv) return;
                          const rect = cv.getBoundingClientRect();
                          const ctx = cv.getContext('2d');
                          if (!ctx) return;
                          sketchDrawingRef.current = true;
                          ctx.strokeStyle = '#0F2942';
                          ctx.lineWidth = 2;
                          ctx.lineCap = 'round';
                          ctx.beginPath();
                          ctx.moveTo(((e.clientX - rect.left) / rect.width) * cv.width, ((e.clientY - rect.top) / rect.height) * cv.height);
                        }}
                        onPointerMove={(e) => {
                          if (!sketchDrawingRef.current) return;
                          const cv = sketchCanvasRef.current;
                          if (!cv) return;
                          const rect = cv.getBoundingClientRect();
                          const ctx = cv.getContext('2d');
                          if (!ctx) return;
                          ctx.lineTo(((e.clientX - rect.left) / rect.width) * cv.width, ((e.clientY - rect.top) / rect.height) * cv.height);
                          ctx.stroke();
                        }}
                        onPointerUp={() => { sketchDrawingRef.current = false; }}
                        onPointerLeave={() => { sketchDrawingRef.current = false; }}
                      />
                      <div className="pointer-events-none absolute right-2.5 top-2 flex flex-col items-center rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-bold text-[#0F2942] shadow-xs">
                        <span>▲</span>
                        <span>N</span>
                      </div>
                    </div>
                    <div className="space-y-2.5">
                      <div>
                        <label className="mb-1 block font-medium text-slate-700">Surveyor Name <span className="text-rose-600">*</span></label>
                        <input
                          type="text"
                          value={surveyorName}
                          onChange={(e) => setSurveyorName(e.target.value)}
                          placeholder="Main Engineer / Surveyor"
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-slate-700">Surveyor Mobile</label>
                        <input
                          type="text"
                          value={surveyorMobile}
                          onChange={(e) => setSurveyorMobile(e.target.value)}
                          placeholder="01XXXXXXXXX"
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-slate-700">Signature / Verified Ref</label>
                        <input
                          type="text"
                          value={signatureNote}
                          onChange={(e) => setSignatureNote(e.target.value)}
                          placeholder="Signed name / date"
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 italic"
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Sketch Notes (Roof, MDB Position, Cable Route)</label>
                  <textarea
                    rows={2}
                    value={sketchNotes}
                    onChange={(e) => setSketchNotes(e.target.value)}
                    placeholder="North orientation, stair room position, MDB direction, cable route notes..."
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>

                {/* Dynamic Surveyor Team Members */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      Survey Team Members ({surveyorTeam.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSurveyorTeam((prev) => [
                          ...prev,
                          { id: uid('tm'), name: '', role: 'Assistant', mobile: '' },
                        ])
                      }
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Plus className="h-3 w-3" /> Add Team Member
                    </button>
                  </div>
                  {surveyorTeam.length === 0 ? (
                    <p className="text-[11px] text-slate-500">Optional — add assistants or electrical engineers who joined the visit.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {surveyorTeam.map((tm, idx) => (
                        <div key={tm.id || idx} className="grid grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            value={tm.name}
                            onChange={(e) =>
                              setSurveyorTeam((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                            }
                            placeholder="Member Name"
                            className="col-span-5 rounded border border-slate-300 bg-white px-2 py-1"
                          />
                          <input
                            type="text"
                            value={tm.role || ''}
                            onChange={(e) =>
                              setSurveyorTeam((prev) => prev.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))
                            }
                            placeholder="Role (e.g., Electrical Asst.)"
                            className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1"
                          />
                          <input
                            type="text"
                            value={tm.mobile}
                            onChange={(e) =>
                              setSurveyorTeam((prev) => prev.map((x, i) => (i === idx ? { ...x, mobile: e.target.value } : x)))
                            }
                            placeholder="01XXXXXXXXX"
                            className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                          />
                          <button
                            type="button"
                            onClick={() => setSurveyorTeam((prev) => prev.filter((_, i) => i !== idx))}
                            className="col-span-1 flex justify-center p-1 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">General Remarks</label>
                  <textarea
                    rows={2}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Additional site observations, shading height, structural remarks..."
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Smart Wizard Footer — Next through Sections 1..4, Save ONLY on Section 5 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <div className="text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800">Step {activeSec} of 5</span>
            {' · '}
            {allMissingMandatory.length === 0 ? (
              <span className="font-medium text-emerald-700">All required survey fields complete</span>
            ) : (
              <span className="font-medium text-amber-700">
                {allMissingMandatory.length} required field(s) remaining
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            {activeSec > 1 && (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setActiveSec((activeSec - 1) as 1 | 2 | 3 | 4 | 5);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              Save as Draft
            </button>
            {activeSec < 5 ? (
              <button
                type="button"
                onClick={handleNextStep}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <span>
                  Next → {sectionTabs.find((st) => st.id === activeSec + 1)?.label.replace(/^\d+\.\s*/, '').replace(/\s*\(\d+\)$/, '')}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : building ? 'Save Revision (Password)' : 'Save Site Survey'}
              </button>
            )}
          </div>
        </div>
      </form>
      {show2DPreview && (
        <SolarLayout2DModal
          projectId={projectId}
          projectTitle="Solar Preliminary Layout"
          siteName={sites.find((s) => s.id === siteId)?.site_name}
          buildingName={buildingName.trim() || 'Building'}
          roofType={roofType}
          roofBlocks={roofBlocks}
          assumptions={effectiveAssumptions}
          blockageEveryFt={electrical.blockage_every_ft}
          blockageWidthFt={electrical.blockage_width_ft}
          onClose={() => setShow2DPreview(false)}
        />
      )}
    </SafeModalBackdrop>
  );
};
