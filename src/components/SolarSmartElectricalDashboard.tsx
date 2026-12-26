import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Search,
  ShieldAlert,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  computeDeskFeasibility,
  DEFAULT_DESK_ASSUMPTIONS,
  type DeskAssumptions,
  type DeskFeasibilityRowRaw,
} from '../lib/deskFeasibility';
import {
  formatBDNumber,
  parseElectricalInfo,
  type SolarProjectSummary,
  type SolarSiteComputed,
} from '../lib/solarCalculations';
import type { ProjectVisitForm, SolarPolicyRule } from '../types/office';

interface SolarSmartElectricalDashboardProps {
  summary: SolarProjectSummary;
  deskRows: DeskFeasibilityRowRaw[];
  deskAssumptions?: DeskAssumptions | null;
  visitForms: ProjectVisitForm[];
  solarPolicy: SolarPolicyRule | null;
  onJumpToSite?: (siteId: number) => void;
  onJumpToVisitForms?: () => void;
}

const COASTAL_PATTERN =
  /bhola|bagerhat|satkhira|khulna|chattogram|chittagong|chandpur|cox|noakhali|lakshmipur|feni|patuakhali|barguna|pirojpur|jhalokathi/i;

function numVal(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  const cleaned = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  if (!cleaned) return 0;
  const n = Number(cleaned[0]);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

interface SiteElectricalMetrics {
  siteId: number;
  siteName: string;
  division: string;
  district: string;
  buildingCount: number;
  actualAreaSqft: number;
  actualDcKwp: number;
  actualAcKw: number;
  actualPanels: number;
  initialDcKwp: number;
  initialAcKw: number;
  initialAreaSqft: number;
  deltaDcKwp: number;
  hasInitialRef: boolean;
  utility: string;
  sanctionedLoadKw: number;
  transformerKva: number;
  avgMonthlyKwh: number;
  avgMonthlyBillBdt: number;
  powerFactor: number;
  tariffCategory: string;
  phase: string;
  earthingOk: boolean;
  spareBreakerOk: boolean;
  roofStatus: 'Concrete (RCC)' | 'Tin Shed (Conditional)' | 'Mixed (RCC + Tin)' | 'Not Entered';
  isCoastal: boolean;
  visitFormComplete: boolean;
  visitFormDraftOnly: boolean;
  gridStatus: 'within_cap' | 'over_cap' | 'missing_load';
  capUtilizationPct: number | null;
  mccbAlerts: number;
  cableAlerts: number;
  feasibilityLabel: string;
}

export const SolarSmartElectricalDashboard: React.FC<SolarSmartElectricalDashboardProps> = ({
  summary,
  deskRows,
  deskAssumptions,
  visitForms,
  solarPolicy,
  onJumpToSite,
  onJumpToVisitForms,
}) => {
  const [search, setSearch] = useState('');
  const [gridFilter, setGridFilter] = useState<'all' | 'over_cap' | 'missing_load' | 'missing_bldgs' | 'coastal' | 'tin'>('all');

  const capPct = solarPolicy?.sanctioned_load_cap_pct ?? 100;
  const bercAvgTariff = solarPolicy?.berc_avg_retail_tariff_bdt ?? 10.63;

  // Map Initial Study estimates by normalized site name
  const initialBySite = useMemo(() => {
    const assump = deskAssumptions || DEFAULT_DESK_ASSUMPTIONS;
    const computed = computeDeskFeasibility(deskRows, assump).rows;
    const map = new Map<
      string,
      { siteName: string; division: string; district: string; areaSqft: number; dcKwp: number; acKw: number; feasible: boolean }
    >();
    for (const r of computed) {
      const k = normKey(r.site_name);
      if (!k) continue;
      const cur = map.get(k) || {
        siteName: r.site_name,
        division: r.division || 'Unassigned',
        district: r.district || '',
        areaSqft: 0,
        dcKwp: 0,
        acKw: 0,
        feasible: false,
      };
      cur.areaSqft += r.roof_area_sqft || 0;
      cur.dcKwp += r.dcKw || 0;
      cur.acKw += r.acKw || 0;
      if (r.opexFeasible) cur.feasible = true;
      map.set(k, cur);
    }
    return map;
  }, [deskRows, deskAssumptions]);

  // Map visit forms by site_id / site_name
  const visitFormBySite = useMemo(() => {
    const map = new Map<number, { complete: boolean; draftOnly: boolean }>();
    for (const vf of visitForms) {
      if (vf.form_type !== 'solar_site_visit' || !vf.site_id) continue;
      const cur = map.get(vf.site_id) || { complete: false, draftOnly: false };
      if (vf.status === 'completed' || vf.status === 'approved') {
        cur.complete = true;
        cur.draftOnly = false;
      } else if (!cur.complete) {
        cur.draftOnly = true;
      }
      map.set(vf.site_id, cur);
    }
    return map;
  }, [visitForms]);

  // Build site-by-site live electrical & actual vs initial dataset (excluding sites removed from Survey)
  const siteMetrics = useMemo<SiteElectricalMetrics[]>(() => {
    return summary.sites
      .filter((s: SolarSiteComputed) => !String(s.site.survey_removed_at || '').trim())
      .map((s: SolarSiteComputed) => {
      const init = initialBySite.get(normKey(s.site.site_name));
      let commonProf: Record<string, any> = {};
      try {
        commonProf = s.site.site_common_profile_json ? JSON.parse(s.site.site_common_profile_json) : {};
      } catch {
        commonProf = {};
      }

      // Extract electrical parameters preferring site common profile, falling back to max/sum across buildings
      let sanctionedLoadKw = numVal(commonProf.merged_sanctioned_load_kw || commonProf.sanctioned_load_kw);
      let transformerKva = numVal(commonProf.substation_kva || commonProf.transformer_kva);
      let avgMonthlyKwh = numVal(commonProf.avg_monthly_kwh);
      let avgMonthlyBillBdt = numVal(commonProf.avg_monthly_bill_bdt);
      let powerFactor = numVal(commonProf.pf || commonProf.power_factor);
      let utility = String(commonProf.utility || '').trim();
      let tariffCategory = String(commonProf.tariff_category || '').trim();
      let phase = String(commonProf.phase || '').trim();
      let earthingOk = String(commonProf.earthing || '').toLowerCase() === 'yes';
      let spareBreakerOk = String(commonProf.spare_breaker_space || '').toLowerCase() === 'yes';
      let mccbAlerts = 0;
      let cableAlerts = 0;

      for (const b of s.buildings) {
        const el = parseElectricalInfo(b.building.electrical_json);
        if (!utility && el.utility) utility = el.utility;
        if (!tariffCategory && el.tariff_category) tariffCategory = el.tariff_category;
        if (!phase && el.phase) phase = el.phase;
        if (el.earthing === 'Yes') earthingOk = true;
        if (el.spare_breaker_space === 'Yes') spareBreakerOk = true;
        sanctionedLoadKw = Math.max(sanctionedLoadKw, numVal(el.sanctioned_load_kw));
        transformerKva = Math.max(transformerKva, numVal(el.substation_kva));
        if (avgMonthlyKwh === 0) avgMonthlyKwh = numVal(el.avg_monthly_kwh);
        if (powerFactor === 0) powerFactor = numVal(el.pf);
        if (b.electricalCheck.mccbStatus === 'Update' || b.electricalCheck.mccbStatus === 'New' || b.electricalCheck.mccbStatus === 'Verify') {
          mccbAlerts += 1;
        }
        if (b.electricalCheck.cableStatus === 'Update' || b.electricalCheck.cableStatus === 'New' || b.electricalCheck.cableStatus === 'Verify') {
          cableAlerts += 1;
        }
      }

      // If no direct bill recorded, leave 0 (don't fake it — compute indicative offset separately)
      const actualDcKwp = s.effectiveDcKwp;
      const actualAcKw = s.effectiveAcKw;
      const capLimitKw = sanctionedLoadKw > 0 ? (sanctionedLoadKw * capPct) / 100 : 0;
      const capUtilizationPct = capLimitKw > 0 ? (actualAcKw / capLimitKw) * 100 : null;
      const gridStatus: SiteElectricalMetrics['gridStatus'] =
        sanctionedLoadKw <= 0 ? 'missing_load' : actualAcKw <= capLimitKw ? 'within_cap' : 'over_cap';

      const hasConcrete = s.buildings.some((b) => /rcc|concrete/i.test(b.building.roof_type || ''));
      const hasTin = s.hasTinShed;
      const roofStatus: SiteElectricalMetrics['roofStatus'] =
        s.buildings.length === 0
          ? 'Not Entered'
          : hasConcrete && hasTin
            ? 'Mixed (RCC + Tin)'
            : hasTin
              ? 'Tin Shed (Conditional)'
              : 'Concrete (RCC)';

      const district = String(s.site.location || init?.district || '').trim();
      const isCoastal = COASTAL_PATTERN.test(`${s.division} ${district} ${s.site.site_name}`);
      const vfInfo = visitFormBySite.get(s.site.id) || { complete: false, draftOnly: false };

      return {
        siteId: s.site.id,
        siteName: s.site.site_name,
        division: s.division || init?.division || 'Unassigned',
        district,
        buildingCount: s.buildings.length,
        actualAreaSqft: s.totalUsableAreaSqft,
        actualDcKwp,
        actualAcKw,
        actualPanels: s.totalPanels,
        initialDcKwp: init?.dcKwp || 0,
        initialAcKw: init?.acKw || 0,
        initialAreaSqft: init?.areaSqft || 0,
        deltaDcKwp: init ? actualDcKwp - init.dcKwp : 0,
        hasInitialRef: Boolean(init),
        utility,
        sanctionedLoadKw,
        transformerKva,
        avgMonthlyKwh,
        avgMonthlyBillBdt,
        powerFactor,
        tariffCategory,
        phase,
        earthingOk,
        spareBreakerOk,
        roofStatus,
        isCoastal,
        visitFormComplete: vfInfo.complete,
        visitFormDraftOnly: vfInfo.draftOnly,
        gridStatus,
        capUtilizationPct,
        mccbAlerts,
        cableAlerts,
        feasibilityLabel: s.siteFeasibilityLabel,
      };
    });
  }, [summary.sites, initialBySite, visitFormBySite, capPct]);

  // Portfolio Aggregates
  const totals = useMemo(() => {
    const initialDcTotal = Array.from(initialBySite.values()).reduce((a, b) => a + b.dcKwp, 0);
    const initialAcTotal = Array.from(initialBySite.values()).reduce((a, b) => a + b.acKw, 0);
    const initialAreaTotal = Array.from(initialBySite.values()).reduce((a, b) => a + b.areaSqft, 0);
    const sanctionedTotal = siteMetrics.reduce((a, s) => a + s.sanctionedLoadKw, 0);
    const transformerTotalKva = siteMetrics.reduce((a, s) => a + s.transformerKva, 0);
    const monthlyKwhTotal = siteMetrics.reduce((a, s) => a + s.avgMonthlyKwh, 0);
    const monthlyBillTotal = siteMetrics.reduce((a, s) => a + s.avgMonthlyBillBdt, 0);
    const overCapCount = siteMetrics.filter((s) => s.gridStatus === 'over_cap').length;
    const missingLoadCount = siteMetrics.filter((s) => s.gridStatus === 'missing_load').length;
    const sitesWithBldgs = siteMetrics.filter((s) => s.buildingCount > 0).length;
    const missingBldgSites = siteMetrics.filter((s) => s.buildingCount === 0);
    const coastalCount = siteMetrics.filter((s) => s.isCoastal).length;
    const tinCount = siteMetrics.filter((s) => s.roofStatus === 'Tin Shed (Conditional)' || s.roofStatus === 'Mixed (RCC + Tin)').length;
    const pfList = siteMetrics.map((s) => s.powerFactor).filter((v) => v > 0 && v <= 1);
    const avgPf = pfList.length > 0 ? pfList.reduce((a, b) => a + b, 0) / pfList.length : 0;
    const totalMccbAlerts = siteMetrics.reduce((a, s) => a + s.mccbAlerts, 0);
    const totalCableAlerts = siteMetrics.reduce((a, s) => a + s.cableAlerts, 0);
    const annualKwhDemand = monthlyKwhTotal * 12;
    const solarOffsetPct = annualKwhDemand > 0 ? Math.min(200, (summary.year1GenKwh / annualKwhDemand) * 100) : null;
    const indicativeGridValueYr1 = summary.year1GenKwh * bercAvgTariff;

    return {
      initialDcTotal,
      initialAcTotal,
      initialAreaTotal,
      deltaDcTotal: summary.totalDcKwp - initialDcTotal,
      sanctionedTotal,
      transformerTotalKva,
      monthlyKwhTotal,
      monthlyBillTotal,
      overCapCount,
      missingLoadCount,
      sitesWithBldgs,
      missingBldgSites,
      coastalCount,
      tinCount,
      avgPf,
      totalMccbAlerts,
      totalCableAlerts,
      solarOffsetPct,
      indicativeGridValueYr1,
    };
  }, [initialBySite, siteMetrics, summary.totalDcKwp, summary.year1GenKwh, bercAvgTariff]);

  // Division comparison chart data (Initial vs Actual DC kWp)
  const divisionBars = useMemo(() => {
    const map = new Map<string, { division: string; initialDc: number; actualDc: number; sites: number; bldgs: number }>();
    for (const r of initialBySite.values()) {
      const div = r.division || 'Unassigned';
      const cur = map.get(div) || { division: div, initialDc: 0, actualDc: 0, sites: 0, bldgs: 0 };
      cur.initialDc += r.dcKwp;
      map.set(div, cur);
    }
    for (const s of siteMetrics) {
      const div = s.division || 'Unassigned';
      const cur = map.get(div) || { division: div, initialDc: 0, actualDc: 0, sites: 0, bldgs: 0 };
      cur.actualDc += s.actualDcKwp;
      cur.sites += 1;
      cur.bldgs += s.buildingCount;
      map.set(div, cur);
    }
    return Array.from(map.values()).sort((a, b) => Math.max(b.actualDc, b.initialDc) - Math.max(a.actualDc, a.initialDc));
  }, [initialBySite, siteMetrics]);

  const maxDivKw = useMemo(
    () => Math.max(1, ...divisionBars.map((d) => Math.max(d.initialDc, d.actualDc))),
    [divisionBars]
  );

  // Roof type split by building DC kWp
  const roofSplit = useMemo(() => {
    let rccKw = 0;
    let tinKw = 0;
    let otherKw = 0;
    for (const b of summary.buildings) {
      const rt = (b.building.roof_type || '').toLowerCase();
      if (/tin|metal|corrugated|sheet/.test(rt)) tinKw += b.dcKwp;
      else if (/rcc|concrete|slab/.test(rt)) rccKw += b.dcKwp;
      else otherKw += b.dcKwp;
    }
    const tot = Math.max(0.01, rccKw + tinKw + otherKw);
    return {
      rccKw,
      tinKw,
      otherKw,
      rccPct: (rccKw / tot) * 100,
      tinPct: (tinKw / tot) * 100,
      otherPct: (otherKw / tot) * 100,
    };
  }, [summary.buildings]);

  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return siteMetrics.filter((s) => {
      if (gridFilter === 'over_cap' && s.gridStatus !== 'over_cap') return false;
      if (gridFilter === 'missing_load' && s.gridStatus !== 'missing_load') return false;
      if (gridFilter === 'missing_bldgs' && s.buildingCount > 0) return false;
      if (gridFilter === 'coastal' && !s.isCoastal) return false;
      if (gridFilter === 'tin' && s.roofStatus !== 'Tin Shed (Conditional)' && s.roofStatus !== 'Mixed (RCC + Tin)') {
        return false;
      }
      if (!q) return true;
      return `${s.siteName} ${s.division} ${s.district} ${s.utility}`.toLowerCase().includes(q);
    });
  }, [siteMetrics, search, gridFilter]);

  return (
    <div className="space-y-4 text-xs">
      {/* Completeness Alert: Feasible Sites Missing Building Entry */}
      {totals.missingBldgSites.length > 0 && (
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <div className="font-semibold">
                {totals.missingBldgSites.length} site(s) in Survey still have 0 buildings entered
              </div>
              <div className="mt-0.5 text-[11px] text-amber-900">
                Complete every building entry per Survey Form so actual solar capacity is accurate:{' '}
                <span className="font-medium">
                  {totals.missingBldgSites
                    .slice(0, 6)
                    .map((s) => s.siteName)
                    .join(', ')}
                  {totals.missingBldgSites.length > 6 ? ` +${totals.missingBldgSites.length - 6} more` : ''}
                </span>
              </div>
            </div>
          </div>
          {onJumpToVisitForms && (
            <button
              type="button"
              onClick={onJumpToVisitForms}
              className="rounded-md border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              Open Survey Forms
            </button>
          )}
        </div>
      )}

      {/* Row 1: Initial Study vs Actual Survey Capacity KPIs */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-md border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-700" />
            Actual vs Initial DC Capacity
          </div>
          <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">
            {formatBDNumber(summary.totalDcKwp, 1)} <span className="text-xs font-normal text-slate-500">kWp</span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono-tabular text-slate-600">
            Initial Est: {formatBDNumber(totals.initialDcTotal, 1)} kWp
            {totals.initialDcTotal > 0 && (
              <span className={totals.deltaDcTotal >= 0 ? 'ml-1.5 font-semibold text-emerald-700' : 'ml-1.5 font-semibold text-amber-700'}>
                ({totals.deltaDcTotal >= 0 ? '+' : ''}
                {formatBDNumber(totals.deltaDcTotal, 1)} kWp)
              </span>
            )}
          </div>
        </div>

        <div className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Zap className="h-3.5 w-3.5 text-blue-700" />
            Actual AC Inverter vs Load Cap
          </div>
          <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">
            {formatBDNumber(summary.totalAcKw, 0)} <span className="text-xs font-normal text-slate-500">kW AC</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600">
            Sanctioned Load:{' '}
            <span className="font-mono-tabular font-medium text-slate-900">
              {totals.sanctionedTotal > 0 ? `${formatBDNumber(totals.sanctionedTotal, 0)} kW` : 'Not entered'}
            </span>
            {totals.overCapCount > 0 && (
              <span className="ml-1 font-semibold text-rose-700">· {totals.overCapCount} over {capPct}% cap</span>
            )}
          </div>
        </div>

        <div className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <Building2 className="h-3.5 w-3.5 text-slate-600" />
            Building Entry Completeness
          </div>
          <div className="mt-1 font-mono-tabular text-lg font-semibold text-slate-900">
            {totals.sitesWithBldgs} / {summary.totalSites}{' '}
            <span className="text-xs font-normal text-slate-500">sites</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600">
            <span className="font-mono-tabular font-medium">{summary.totalBuildings}</span> buildings ·{' '}
            <span className="font-mono-tabular font-medium">{formatBDNumber(summary.totalUsableAreaSqft, 0)}</span> sq ft usable
          </div>
        </div>

        <div className="p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <ClipboardCheck className="h-3.5 w-3.5 text-emerald-700" />
            Annual Yield &amp; Grid Value
          </div>
          <div className="mt-1 font-mono-tabular text-lg font-semibold text-emerald-800">
            {(summary.year1GenKwh / 1_000_000).toFixed(2)} <span className="text-xs font-normal text-slate-500">GWh/yr</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600">
            ~BDT <span className="font-mono-tabular font-medium">{(totals.indicativeGridValueYr1 / 10_000_000).toFixed(2)} Cr</span>/yr @ {bercAvgTariff.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Row 2: Deep Electrical & Risk Metrics Strip */}
      <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-3 lg:grid-cols-6">
        <div>
          <div className="text-[10.5px] text-slate-500">Transformer Capacity</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">
            {totals.transformerTotalKva > 0 ? `${formatBDNumber(totals.transformerTotalKva, 0)} kVA` : '—'}
          </div>
          <div className="text-[10px] text-slate-500">Total site substations</div>
        </div>
        <div>
          <div className="text-[10.5px] text-slate-500">Monthly Demand</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">
            {totals.monthlyKwhTotal > 0 ? `${formatBDNumber(totals.monthlyKwhTotal, 0)} kWh` : '—'}
          </div>
          <div className="text-[10px] text-slate-500">
            {totals.solarOffsetPct !== null ? `Solar offsets ~${totals.solarOffsetPct.toFixed(0)}%` : 'Add kWh in Survey Form'}
          </div>
        </div>
        <div>
          <div className="text-[10.5px] text-slate-500">Monthly Electricity Bill</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">
            {totals.monthlyBillTotal > 0 ? `BDT ${formatBDNumber(totals.monthlyBillTotal, 0)}` : '—'}
          </div>
          <div className="text-[10px] text-slate-500">Verified bill total</div>
        </div>
        <div>
          <div className="text-[10.5px] text-slate-500">Avg. Power Factor</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">
            {totals.avgPf > 0 ? totals.avgPf.toFixed(2) : '—'}
          </div>
          <div className="text-[10px] text-slate-500">
            {totals.avgPf > 0 && totals.avgPf < 0.9 ? 'PFI improvement advised' : 'Recorded sites'}
          </div>
        </div>
        <div>
          <div className="text-[10.5px] text-slate-500">Electrical Protection Flags</div>
          <div className={`mt-0.5 font-mono-tabular text-sm font-semibold ${totals.totalMccbAlerts + totals.totalCableAlerts > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {totals.totalMccbAlerts} MCCB · {totals.totalCableAlerts} Cable
          </div>
          <div className="text-[10px] text-slate-500">Upgrade / review items</div>
        </div>
        <div>
          <div className="text-[10.5px] text-slate-500">Environmental Exposure</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">
            {totals.tinCount} Tin · {totals.coastalCount} Coastal
          </div>
          <div className="text-[10px] text-slate-500">Conditional / high-salinity</div>
        </div>
      </div>

      {/* Row 3: Division Actual vs Initial Chart + Roof Type Split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-md border border-slate-200 bg-white p-3.5 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <BarChart3 className="h-3.5 w-3.5 text-emerald-700" />
              Division-Wise: Actual Survey vs Initial Study (DC kWp)
            </div>
            <div className="flex items-center gap-3 text-[10.5px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-slate-300" /> Initial Est.
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-700" /> Actual Survey
              </span>
            </div>
          </div>

          {divisionBars.length === 0 ? (
            <div className="py-8 text-center text-slate-400">No division data available yet.</div>
          ) : (
            <div className="space-y-2.5">
              {divisionBars.map((d) => {
                const initW = Math.min(100, (d.initialDc / maxDivKw) * 100);
                const actW = Math.min(100, (d.actualDc / maxDivKw) * 100);
                return (
                  <div key={d.division} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-800">
                        {d.division} <span className="text-slate-400">({d.sites} sites · {d.bldgs} bldgs)</span>
                      </span>
                      <span className="font-mono-tabular text-slate-700">
                        <span className="text-slate-400">{formatBDNumber(d.initialDc, 1)}</span>
                        <span className="mx-1 text-slate-300">→</span>
                        <strong className="text-emerald-800">{formatBDNumber(d.actualDc, 1)} kWp</strong>
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      <svg className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-100" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                        <rect x="0" y="0" width={initW} height="4" rx="2" className="fill-slate-300" />
                      </svg>
                      <svg className="block h-2 w-full overflow-hidden rounded-full bg-slate-100" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                        <rect x="0" y="0" width={actW} height="4" rx="2" className="fill-emerald-700" />
                      </svg>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-3.5 space-y-3">
          <div className="font-semibold text-slate-900">Roof Type Capacity Mix (Actual DC)</div>
          <div className="space-y-2.5">
            <div>
              <div className="flex justify-between text-[11px]">
                <span className="font-medium text-slate-800">Concrete (RCC)</span>
                <span className="font-mono-tabular text-slate-700">
                  {formatBDNumber(roofSplit.rccKw, 1)} kWp ({roofSplit.rccPct.toFixed(0)}%)
                </span>
              </div>
              <svg className="mt-1 block h-2 w-full overflow-hidden rounded-full bg-slate-100" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width={roofSplit.rccPct} height="4" rx="2" className="fill-emerald-700" />
              </svg>
            </div>
            <div>
              <div className="flex justify-between text-[11px]">
                <span className="font-medium text-slate-800">Tin Shed (Conditional)</span>
                <span className="font-mono-tabular text-slate-700">
                  {formatBDNumber(roofSplit.tinKw, 1)} kWp ({roofSplit.tinPct.toFixed(0)}%)
                </span>
              </div>
              <svg className="mt-1 block h-2 w-full overflow-hidden rounded-full bg-slate-100" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width={roofSplit.tinPct} height="4" rx="2" className="fill-amber-500" />
              </svg>
            </div>
            {roofSplit.otherKw > 0.1 && (
              <div>
                <div className="flex justify-between text-[11px]">
                  <span className="font-medium text-slate-800">Other / Unspecified</span>
                  <span className="font-mono-tabular text-slate-700">
                    {formatBDNumber(roofSplit.otherKw, 1)} kWp ({roofSplit.otherPct.toFixed(0)}%)
                  </span>
                </div>
                <svg className="mt-1 block h-2 w-full overflow-hidden rounded-full bg-slate-100" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                  <rect x="0" y="0" width={roofSplit.otherPct} height="4" rx="2" className="fill-slate-400" />
                </svg>
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-2.5 text-[11px] leading-relaxed text-slate-600">
            <div className="font-semibold text-slate-800">Action Checklist</div>
            <ul className="mt-1 space-y-1">
              <li className="flex items-center gap-1.5">
                {totals.missingBldgSites.length === 0 ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                )}
                {totals.missingBldgSites.length === 0
                  ? 'All surveyed sites have building records.'
                  : `${totals.missingBldgSites.length} site(s) need building entry.`}
              </li>
              <li className="flex items-center gap-1.5">
                {totals.missingLoadCount === 0 ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                )}
                {totals.missingLoadCount === 0
                  ? 'Sanctioned load recorded for all sites.'
                  : `${totals.missingLoadCount} site(s) missing sanctioned load data.`}
              </li>
              <li className="flex items-center gap-1.5">
                {totals.overCapCount === 0 ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                )}
                {totals.overCapCount === 0
                  ? `All sites within ${capPct}% Net Metering cap.`
                  : `${totals.overCapCount} site(s) require load enhancement / special approval.`}
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Row 4: Site-by-Site Electrical & Actual Capacity Table */}
      <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
          <div className="font-semibold text-slate-900">
            Site-by-Site Electrical &amp; Actual Capacity Matrix ({filteredSites.length})
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search site, division, utility..."
                className="rounded-md border border-slate-300 bg-white pl-7 pr-2.5 py-1 text-[11px] focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <select
              value={gridFilter}
              onChange={(e) => setGridFilter(e.target.value as any)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800 focus:border-emerald-600 focus:outline-none"
            >
              <option value="all">All Sites ({siteMetrics.length})</option>
              <option value="missing_bldgs">Missing Buildings ({totals.missingBldgSites.length})</option>
              <option value="over_cap">Over {capPct}% Load Cap ({totals.overCapCount})</option>
              <option value="missing_load">Missing Load Data ({totals.missingLoadCount})</option>
              <option value="tin">Tin Shed / Mixed ({totals.tinCount})</option>
              <option value="coastal">Coastal / Salinity ({totals.coastalCount})</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[11.5px]">
            <thead className="border-b border-slate-200 bg-slate-50/60 text-[10.5px] font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-3 py-2">Site / Division</th>
                <th className="px-2 py-2 text-center">Bldgs</th>
                <th className="px-2 py-2 text-right">Initial DC</th>
                <th className="px-2 py-2 text-right">Actual DC / AC</th>
                <th className="px-2 py-2 text-right">Load / Tx</th>
                <th className="px-2 py-2 text-right">Monthly kWh</th>
                <th className="px-2 py-2">Grid Status</th>
                <th className="px-2 py-2">Roof / Risk</th>
                <th className="px-2 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredSites.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    No surveyed sites match this filter.
                  </td>
                </tr>
              ) : (
                filteredSites.map((s) => (
                  <tr key={s.siteId} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-900">{s.siteName}</div>
                      <div className="text-[10.5px] text-slate-500">
                        {s.division}
                        {s.district ? ` · ${s.district}` : ''}
                        {s.utility ? ` · ${s.utility}` : ''}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-center font-mono-tabular">
                      {s.buildingCount === 0 ? (
                        <span className="font-semibold text-amber-700">0 !</span>
                      ) : (
                        <span className="font-semibold text-slate-900">{s.buildingCount}</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-mono-tabular text-slate-500">
                      {s.hasInitialRef ? `${formatBDNumber(s.initialDcKwp, 1)} kWp` : '—'}
                    </td>
                    <td className="px-2 py-2 text-right font-mono-tabular">
                      <div className="font-semibold text-emerald-800">{formatBDNumber(s.actualDcKwp, 1)} kWp</div>
                      <div className="text-[10.5px] text-slate-500">{formatBDNumber(s.actualAcKw, 0)} kW AC</div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono-tabular">
                      <div className="text-slate-800">
                        {s.sanctionedLoadKw > 0 ? `${formatBDNumber(s.sanctionedLoadKw, 0)} kW` : '—'}
                      </div>
                      <div className="text-[10.5px] text-slate-500">
                        {s.transformerKva > 0 ? `${formatBDNumber(s.transformerKva, 0)} kVA` : 'Tx —'}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono-tabular text-slate-700">
                      {s.avgMonthlyKwh > 0 ? formatBDNumber(s.avgMonthlyKwh, 0) : '—'}
                    </td>
                    <td className="px-2 py-2 text-[11px]">
                      {s.gridStatus === 'within_cap' ? (
                        <span className="font-medium text-emerald-700">
                          OK ({s.capUtilizationPct?.toFixed(0)}%)
                        </span>
                      ) : s.gridStatus === 'over_cap' ? (
                        <span className="font-semibold text-rose-700">
                          Enhancement ({s.capUtilizationPct?.toFixed(0)}%)
                        </span>
                      ) : (
                        <span className="text-slate-400">Load missing</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-[10.5px]">
                      <div className={s.roofStatus.includes('Tin') ? 'font-medium text-amber-800' : 'text-slate-700'}>
                        {s.roofStatus}
                      </div>
                      {s.isCoastal && <div className="text-sky-700">Coastal grade</div>}
                    </td>
                    <td className="px-2 py-2">
                      {onJumpToSite ? (
                        <button
                          type="button"
                          onClick={() => onJumpToSite(s.siteId)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                        >
                          Open Site
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
