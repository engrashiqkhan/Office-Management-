import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FolderPlus,
  GitBranch,
  History,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  buildDefaultTermsAndConditions,
  companyToSnapshot,
  computeQuotationSummary,
  deriveQuotationMode,
  detectQuotationWarnings,
  formatBDNumber,
  formatBDT,
  formatUSD,
  getQuotationLayoutLabel,
  OPTIONAL_ITEM_PRESETS,
  safeParseJson,
} from '../lib/solarQuotation';
import { AddOptionChoiceModal, ExportLetterheadModal, RevisionSaveModal } from './SolarQuotationModals';
import type {
  Company,
  SolarProductCatalogItem,
  SolarQuotation,
  SolarQuotationCompanySnapshot,
  SolarQuotationLineItem,
  SolarQuotationOption,
  SolarQuotationOptionalItem,
  SolarQuotationPackage,
  SolarQuotationPart,
  SolarQuotationPriceFlag,
  SolarQuotationRevision,
  SolarQuotationStatus,
  SolarQuotationTaxMode,
  SolarQuotationTerms,
  SolarTaxSroRule,
} from '../types/office';

interface SolarQuotationEditorProps {
  quotation: SolarQuotation;
  revisions: SolarQuotationRevision[];
  companies: Company[];
  catalog: SolarProductCatalogItem[];
  allQuotations: SolarQuotation[];
  activeSro: SolarTaxSroRule | null;
  onBack: () => void;
  onSaved: (updated: SolarQuotation, revisions: SolarQuotationRevision[]) => void;
  onConvertedToProject: (projectId: number) => void;
}

type EditorTab = 'overview' | 'items' | 'optional' | 'tax' | 'terms' | 'audit_ai' | 'revisions';

const EDITOR_STEPS: Array<{ id: EditorTab; stepNo: number; label: string }> = [
  { id: 'overview', stepNo: 1, label: 'Company & Client' },
  { id: 'items', stepNo: 2, label: 'Items & Options' },
  { id: 'optional', stepNo: 3, label: 'Optional Box' },
  { id: 'tax', stepNo: 4, label: 'Tax / Duty / FX' },
  { id: 'terms', stepNo: 5, label: 'Terms (13 Clauses)' },
  { id: 'audit_ai', stepNo: 6, label: 'Audit & AI' },
  { id: 'revisions', stepNo: 7, label: 'Revisions' },
];

const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export const SolarQuotationEditor: React.FC<SolarQuotationEditorProps> = ({
  quotation,
  revisions,
  companies,
  catalog,
  allQuotations,
  activeSro,
  onBack,
  onSaved,
  onConvertedToProject,
}) => {
  const [tab, setTab] = useState<EditorTab>('items');
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);
  const [notice, setNotice] = useState('');
  const [showRevModal, setShowRevModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [addOptionSource, setAddOptionSource] = useState<SolarQuotationOption | null>(null);

  // Editable draft state
  const [refNo, setRefNo] = useState(quotation.ref_no);
  const [quoteDate, setQuoteDate] = useState(quotation.quote_date);
  const [status, setStatus] = useState<SolarQuotationStatus>(quotation.status);
  const [companyId, setCompanyId] = useState<number | null>(quotation.company_id);
  const [companySnap, setCompanySnap] = useState<SolarQuotationCompanySnapshot>(() =>
    safeParseJson<SolarQuotationCompanySnapshot>(quotation.company_snapshot_json, companyToSnapshot(null))
  );
  const [clientName, setClientName] = useState(quotation.client_name);
  const [clientDesignation, setClientDesignation] = useState(quotation.client_designation);
  const [clientOrg, setClientOrg] = useState(quotation.client_org);
  const [clientAddress, setClientAddress] = useState(quotation.client_address);
  const [projectAddress, setProjectAddress] = useState(quotation.project_address);
  const [subject, setSubject] = useState(quotation.subject);
  const [introText, setIntroText] = useState(quotation.intro_text);
  const [capacityKwp, setCapacityKwp] = useState(quotation.capacity_kwp);
  const [fxRate, setFxRate] = useState(quotation.fx_rate_usd_bdt);
  const [govtDutyPct, setGovtDutyPct] = useState(quotation.govt_duty_pct);
  const [commercialDutyPct, setCommercialDutyPct] = useState(quotation.commercial_duty_pct);
  const [taxMode, setTaxMode] = useState<SolarQuotationTaxMode>(quotation.tax_mode);
  const [eqVatPct, setEqVatPct] = useState(quotation.equipment_vat_pct);
  const [srvVatPct, setSrvVatPct] = useState(quotation.service_vat_pct);
  const [aitPct, setAitPct] = useState(quotation.ait_pct);
  const [sroRefNo, setSroRefNo] = useState(quotation.sro_ref_no);

  const [options, setOptions] = useState<SolarQuotationOption[]>(() =>
    safeParseJson<SolarQuotationOption[]>(quotation.options_json, [])
  );
  const [packages, setPackages] = useState<SolarQuotationPackage[]>(() =>
    safeParseJson<SolarQuotationPackage[]>(quotation.packages_json, [])
  );
  const [optionalItems, setOptionalItems] = useState<SolarQuotationOptionalItem[]>(() =>
    safeParseJson<SolarQuotationOptionalItem[]>(quotation.optional_items_json, [])
  );
  const [terms, setTerms] = useState<SolarQuotationTerms>(() =>
    safeParseJson<SolarQuotationTerms>(quotation.terms_json, buildDefaultTermsAndConditions(quotation.mode))
  );
  const [exportShowHeader, setExportShowHeader] = useState(Boolean(quotation.export_show_company_header));
  const [exportTopMm, setExportTopMm] = useState(quotation.export_top_margin_mm || 38);
  const [exportBottomMm, setExportBottomMm] = useState(quotation.export_bottom_margin_mm || 24);
  const [exportFooterNote, setExportFooterNote] = useState(quotation.export_footer_note || '');

  // AI Assistant state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);

  const derivedMode = useMemo(() => deriveQuotationMode(options, packages), [options, packages]);
  const layoutLabel = useMemo(() => getQuotationLayoutLabel(options, packages), [options, packages]);

  const summary = useMemo(
    () =>
      computeQuotationSummary({
        mode: derivedMode,
        capacityKwp,
        fxRateUsdBdt: fxRate,
        govtDutyPct,
        commercialDutyPct,
        taxMode,
        equipmentVatPct: eqVatPct,
        serviceVatPct: srvVatPct,
        aitPct,
        options,
        packages,
        optionalItems,
        paymentLocalMilestones: terms.payment_local_milestones,
      }),
    [derivedMode, capacityKwp, fxRate, govtDutyPct, commercialDutyPct, taxMode, eqVatPct, srvVatPct, aitPct, options, packages, optionalItems, terms.payment_local_milestones]
  );

  const warnings = useMemo(
    () =>
      detectQuotationWarnings({
        quotationId: quotation.id,
        companyId,
        mode: derivedMode,
        options,
        terms,
        catalog,
        recentQuotations: allQuotations,
      }),
    [quotation.id, derivedMode, companyId, options, terms, catalog, allQuotations]
  );

  const errorCount = warnings.filter((w) => w.level === 'error').length;
  const warnCount = warnings.filter((w) => w.level === 'warning').length;
  const currentStepIdx = Math.max(0, EDITOR_STEPS.findIndex((s) => s.id === tab));

  const persist = async (extra?: Record<string, unknown>) => {
    setSaving(true);
    setNotice('');
    try {
      const payload = {
        ref_no: refNo,
        quote_date: quoteDate,
        status,
        mode: derivedMode,
        company_id: companyId,
        company_snapshot: companySnap,
        client_name: clientName,
        client_designation: clientDesignation,
        client_org: clientOrg,
        client_address: clientAddress,
        project_address: projectAddress,
        subject,
        intro_text: introText,
        capacity_kwp: capacityKwp,
        fx_rate_usd_bdt: fxRate,
        govt_duty_pct: govtDutyPct,
        commercial_duty_pct: commercialDutyPct,
        tax_mode: taxMode,
        equipment_vat_pct: eqVatPct,
        service_vat_pct: srvVatPct,
        ait_pct: aitPct,
        sro_ref_no: sroRefNo,
        options,
        packages,
        optional_items: optionalItems,
        terms,
        export_show_company_header: exportShowHeader ? 1 : 0,
        export_top_margin_mm: exportTopMm,
        export_bottom_margin_mm: exportBottomMm,
        export_footer_note: exportFooterNote,
        ...extra,
      };
      const res = await apiRequest<{ quotation: SolarQuotation; revisions: SolarQuotationRevision[] }>(
        `/api/solar-quotations/${quotation.id}`,
        { method: 'PUT', body: payload }
      );
      onSaved(res.quotation, res.revisions || revisions);
      setNotice(extra?.save_as_revision ? `Saved Revision R${res.quotation.revision_no}.` : 'Quotation saved & catalog synced.');
      return res;
    } finally {
      setSaving(false);
    }
  };

  const handleConvertProject = async () => {
    setConverting(true);
    try {
      await persist();
      const res = await apiRequest<{ project_id: number }>(`/api/solar-quotations/${quotation.id}/convert-to-project`, {
        method: 'POST',
      });
      onConvertedToProject(res.project_id);
    } finally {
      setConverting(false);
    }
  };

  const handleCompanySelect = (val: string) => {
    if (val === 'manual') {
      setCompanyId(null);
      return;
    }
    const found = companies.find((c) => String(c.id) === val);
    if (found) {
      setCompanyId(found.id);
      setCompanySnap(companyToSnapshot(found));
    }
  };

  const updateItem = (optionId: string, itemId: string, patch: Partial<SolarQuotationLineItem>) => {
    setOptions((prev) =>
      prev.map((opt) =>
        opt.id === optionId
          ? { ...opt, items: opt.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) }
          : opt
      )
    );
  };

  const applyCatalogAutofill = (optionId: string, itemId: string, name: string) => {
    const match = catalog.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    if (match) {
      updateItem(optionId, itemId, {
        description: match.name,
        brand_origin: match.brand_origin || undefined,
        unit: match.unit || 'Pc',
        warranty: match.default_warranty || '-',
        unit_price: match.last_unit_price > 0 ? match.last_unit_price : 0,
        part: match.default_part,
        catalog_id: match.id,
      });
    } else {
      updateItem(optionId, itemId, { description: name });
    }
  };

  const addItem = (optionId: string, part: SolarQuotationPart, defaultDesc = '') => {
    setOptions((prev) =>
      prev.map((opt) =>
        opt.id === optionId
          ? {
              ...opt,
              include_foreign_part: part !== 'local' ? true : opt.include_foreign_part,
              items: [
                ...opt.items,
                {
                  id: uid(),
                  part,
                  description: defaultDesc,
                  brand_origin: part === 'foreign_service' ? 'Service' : '',
                  warranty: '-',
                  qty: 1,
                  unit: part === 'local' ? 'Pc' : part === 'foreign_service' ? 'Job' : 'Set',
                  unit_price: 0,
                  price_flag: 'normal',
                },
              ],
            }
          : opt
      )
    );
  };

  const removeItem = (optionId: string, itemId: string) => {
    setOptions((prev) =>
      prev.map((opt) => {
        if (opt.id !== optionId) return opt;
        const nextItems = opt.items.filter((i) => i.id !== itemId);
        return {
          ...opt,
          include_foreign_part: nextItems.some((i) => i.part !== 'local'),
          items: nextItems,
        };
      })
    );
  };

  const cloneOption = (sourceOpt: SolarQuotationOption) => {
    const nextLetter = String.fromCharCode(65 + options.length);
    setOptions((prev) => [
      ...prev,
      {
        ...sourceOpt,
        id: uid(),
        code: `OPTION ${nextLetter}`,
        title: `${sourceOpt.title} (Variant)`,
        items: sourceOpt.items.map((it) => ({ ...it, id: uid() })),
      },
    ]);
    setNotice(`Duplicated ${sourceOpt.code} into OPTION ${nextLetter} with identical unit prices.`);
  };

  const addBlankOption = () => {
    const nextLetter = String.fromCharCode(65 + options.length);
    setOptions((prev) => [
      ...prev,
      {
        id: uid(),
        code: `OPTION ${nextLetter}`,
        title: capacityKwp > 0 ? `${capacityKwp} kWp Solar Option ${nextLetter}` : `Solar Option ${nextLetter}`,
        subtitle: '',
        pv_capacity_kwp: capacityKwp || 0,
        include_foreign_part: false,
        include_battery: false,
        items: [
          {
            id: uid(),
            part: 'local',
            description: '',
            brand_origin: '',
            warranty: '-',
            qty: 1,
            unit: 'Pc',
            unit_price: 0,
            price_flag: 'normal',
          },
        ],
      },
    ]);
    setNotice(`Added blank OPTION ${nextLetter} (starts with Local items).`);
  };

  const syncWarningPrice = (affected: Array<{ optionId: string; itemId: string }>, targetPrice: number) => {
    setOptions((prev) =>
      prev.map((opt) => ({
        ...opt,
        items: opt.items.map((it) =>
          affected.some((a) => a.optionId === opt.id && a.itemId === it.id)
            ? { ...it, unit_price: targetPrice, override_warning_reason: '' }
            : it
        ),
      }))
    );
    setNotice(`Synced price to ${targetPrice.toLocaleString('en-US')}.`);
  };

  const applyLatestSro = () => {
    if (!activeSro) return;
    setGovtDutyPct(activeSro.govt_duty_exempted_pct);
    setCommercialDutyPct(activeSro.commercial_duty_pct);
    setEqVatPct(activeSro.local_supply_vat_pct);
    setSrvVatPct(activeSro.service_install_vat_pct);
    setAitPct(activeSro.ait_pct);
    setSroRefNo(activeSro.sro_no);
    setNotice(`Applied latest SRO rates: ${activeSro.sro_no}`);
  };

  const runAiCommand = async () => {
    const q = aiPrompt.trim();
    if (!q) return;
    setAiBusy(true);
    setAiMessages((m) => [...m, { role: 'user', text: q }]);
    setAiPrompt('');
    try {
      const res = await apiRequest<{
        ok: boolean;
        error?: string;
        patch?: {
          reply: string;
          subject?: string;
          intro_text?: string;
          tax_mode?: SolarQuotationTaxMode;
          equipment_vat_pct?: number;
          service_vat_pct?: number;
          ait_pct?: number;
          fx_rate_usd_bdt?: number;
          govt_duty_pct?: number;
          commercial_duty_pct?: number;
          terms_patch?: Partial<SolarQuotationTerms>;
          add_optional_items?: Array<Omit<SolarQuotationOptionalItem, 'id'>>;
          add_line_items?: Array<{ optionCode?: string; item: Omit<SolarQuotationLineItem, 'id'> }>;
          clone_option?: { sourceCode?: string; newCode: string; newTitle: string; removeBattery?: boolean; includeForeign?: boolean };
        };
      }>('/api/solar-quotations/ai-assist', {
        method: 'POST',
        body: {
          instruction: q,
          quotationSummary: {
            ref_no: refNo,
            mode: derivedMode,
            client_org: clientOrg,
            capacity_kwp: capacityKwp,
            subject,
            tax_mode: taxMode,
            fx_rate_usd_bdt: fxRate,
            govt_duty_pct: govtDutyPct,
            commercial_duty_pct: commercialDutyPct,
            options,
            optional_items: optionalItems,
            terms,
            warnings,
          },
        },
      });
      if (!res.ok || !res.patch) {
        setAiMessages((m) => [...m, { role: 'assistant', text: res.error || 'Could not apply AI command.' }]);
        return;
      }
      const p = res.patch;
      if (p.subject) setSubject(p.subject);
      if (p.intro_text) setIntroText(p.intro_text);
      if (p.tax_mode) setTaxMode(p.tax_mode);
      if (typeof p.equipment_vat_pct === 'number') setEqVatPct(p.equipment_vat_pct);
      if (typeof p.service_vat_pct === 'number') setSrvVatPct(p.service_vat_pct);
      if (typeof p.ait_pct === 'number') setAitPct(p.ait_pct);
      if (typeof p.fx_rate_usd_bdt === 'number' && p.fx_rate_usd_bdt > 0) setFxRate(p.fx_rate_usd_bdt);
      if (typeof p.govt_duty_pct === 'number') setGovtDutyPct(p.govt_duty_pct);
      if (typeof p.commercial_duty_pct === 'number') setCommercialDutyPct(p.commercial_duty_pct);
      if (p.terms_patch) setTerms((t) => ({ ...t, ...p.terms_patch }));
      if (Array.isArray(p.add_optional_items) && p.add_optional_items.length > 0) {
        setOptionalItems((prev) => [
          ...prev,
          ...p.add_optional_items!.map((it) => ({
            ...it,
            id: uid(),
            currency: it.currency === 'USD' ? 'USD' as const : 'BDT' as const,
            price_flag: it.price_flag || 'at_actual',
          })),
        ]);
      }
      if (Array.isArray(p.add_line_items) && p.add_line_items.length > 0) {
        setOptions((prev) =>
          prev.map((opt, idx) => {
            const matched = p.add_line_items!.filter((a) => !a.optionCode ? idx === 0 : opt.code.toLowerCase() === a.optionCode.toLowerCase());
            if (matched.length === 0) return opt;
            return { ...opt, items: [...opt.items, ...matched.map((m) => ({ ...m.item, id: uid() }))] };
          })
        );
      }
      if (p.clone_option) {
        setOptions((prev) => {
          const src = prev.find((o) => !p.clone_option?.sourceCode || o.code.toLowerCase() === p.clone_option.sourceCode.toLowerCase()) || prev[0];
          if (!src) return prev;
          const items = src.items
            .filter((it) => !(p.clone_option?.removeBattery && /battery|ess|ems/i.test(it.description)))
            .filter((it) => !(p.clone_option?.includeForeign === false && it.part !== 'local'))
            .map((it) => ({ ...it, id: uid() }));
          return [
            ...prev,
            {
              id: uid(),
              code: p.clone_option!.newCode,
              title: p.clone_option!.newTitle,
              subtitle: src.subtitle,
              pv_capacity_kwp: src.pv_capacity_kwp,
              include_foreign_part: p.clone_option!.includeForeign ?? src.include_foreign_part,
              include_battery: p.clone_option!.removeBattery ? false : src.include_battery,
              items,
            },
          ];
        });
      }
      setAiMessages((m) => [...m, { role: 'assistant', text: p.reply }]);
    } catch (err) {
      setAiMessages((m) => [...m, { role: 'assistant', text: err instanceof Error ? err.message : 'AI request failed.' }]);
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <datalist id="solar-catalog-suggestions">
        {catalog.map((c) => (
          <option key={c.id} value={c.name}>
            {c.brand_origin} · {c.currency} {c.last_unit_price}
          </option>
        ))}
      </datalist>

      {/* Top Sticky Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Quotations
          </button>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900">
              {refNo} · R{quotation.revision_no} · {companySnap.name || 'No company selected'}
            </div>
            <div className="truncate text-xs text-slate-500">
              {clientOrg || 'Client not set'} · {layoutLabel} · Headline: <span className="font-mono font-medium text-slate-700 tabular-nums">{formatBDT(summary.headlineTotalBdt)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!quotation.project_id && (
            <button
              type="button"
              onClick={handleConvertProject}
              disabled={converting}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              {converting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
              Convert to Solar Project
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export DOCX / PDF
          </button>
          <button
            type="button"
            onClick={() => setShowRevModal(true)}
            disabled={saving}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <GitBranch className="h-3.5 w-3.5" />
            Save as R{quotation.revision_no + 1}
          </button>
          <button
            type="button"
            onClick={() => persist()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Draft
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5" /> {notice}
          </span>
          <button type="button" onClick={() => setNotice('')} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}

      {/* Numbered 7-Step Navigation Bar */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1">
        {EDITOR_STEPS.map((t) => {
          const extraCount =
            t.id === 'optional'
              ? ` (${optionalItems.length})`
              : t.id === 'audit_ai'
                ? ` (${errorCount + warnCount})`
                : t.id === 'revisions'
                  ? ` (${revisions.length})`
                  : '';
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.id === 'audit_ai' && errorCount > 0 ? <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-rose-500" /> : null}
              {t.id === 'audit_ai' ? <Sparkles className="mr-1 inline h-3 w-3" /> : null}
              {t.stepNo}. {t.label}
              {extraCount}
            </button>
          );
        })}
      </div>

      {/* STEP 1: COMPANY & CLIENT */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-5 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Issuing Company * (Letterhead Later)</h4>
              <p className="text-[11px] text-slate-400">Fields marked * are related mandatory details.</p>
            </div>
            <select
              value={companyId ? String(companyId) : 'manual'}
              onChange={(e) => handleCompanySelect(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {companies.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
              <option value="manual">Manual / Custom Company Details</option>
            </select>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Company Name *</label>
                <input value={companySnap.name} onChange={(e) => setCompanySnap({ ...companySnap, name: e.target.value })} placeholder="Company Name" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              </div>
              <input value={companySnap.signatory_name} onChange={(e) => setCompanySnap({ ...companySnap, signatory_name: e.target.value })} placeholder="Signatory Name" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={companySnap.signatory_designation} onChange={(e) => setCompanySnap({ ...companySnap, signatory_designation: e.target.value })} placeholder="Designation" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={companySnap.phone} onChange={(e) => setCompanySnap({ ...companySnap, phone: e.target.value })} placeholder="Phone / Cell" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={companySnap.email} onChange={(e) => setCompanySnap({ ...companySnap, email: e.target.value })} placeholder="Email" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={companySnap.address} onChange={(e) => setCompanySnap({ ...companySnap, address: e.target.value })} placeholder="Office Address" className="col-span-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Quotation &amp; Client Info</h4>
            <div className="grid grid-cols-3 gap-2.5">
              <input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="Ref No *" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input type="date" value={quoteDate} onChange={(e) => setQuoteDate(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <select value={status} onChange={(e) => setStatus(e.target.value as SolarQuotationStatus)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm">
                {(['Draft', 'Sent', 'Revised', 'Under Negotiation', 'Accepted', 'Lost', 'Expired'] as const).map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Client Organization *</label>
                <input value={clientOrg} onChange={(e) => setClientOrg(e.target.value)} placeholder="Organization Name" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">System Capacity (kWp) *</label>
                <input type="number" step="0.1" value={capacityKwp} onChange={(e) => setCapacityKwp(Number(e.target.value) || 0)} placeholder="e.g. 250" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
              </div>
              <input value={clientDesignation} onChange={(e) => setClientDesignation(e.target.value)} placeholder="To Designation (e.g. Executive Engineer)" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Attention / Contact Person" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={clientAddress} onChange={(e) => setClientAddress(e.target.value)} placeholder="Client Address" className="col-span-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input value={projectAddress} onChange={(e) => setProjectAddress(e.target.value)} placeholder="Project Site Address" className="col-span-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium" />
            <textarea rows={3} value={introText} onChange={(e) => setIntroText(e.target.value)} placeholder="Intro paragraph" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
          </div>
        </div>
      )}

      {/* STEP 2: ITEMS & OPTIONS (Flexible Progressive Disclosure) */}
      {tab === 'items' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
            <div>
              <span className="font-semibold text-slate-900">Auto-detected Layout:</span>{' '}
              <span className="text-slate-700">{layoutLabel}</span>
              <span className="ml-2 text-slate-400">· Start with Local items, add Foreign Part / Duty / Packages anytime.</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {packages.length === 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    setPackages([
                      { id: uid(), code: 'Package A', name: 'RCC Structure', rate_bdt_per_wp: 0 },
                      { id: uid(), code: 'Package B', name: 'Steel Structure', rate_bdt_per_wp: 0 },
                      { id: uid(), code: 'Package C', name: 'Ground Mounting', rate_bdt_per_wp: 0 },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Turnkey Packages (BDT/Wp)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPackages([])}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                >
                  Remove Packages Matrix
                </button>
              )}
              <button
                type="button"
                onClick={() => setAddOptionSource(options[options.length - 1] || null)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" /> Add Another Option
              </button>
            </div>
          </div>

          {packages.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Turnkey Package Comparison (BDT/Wp)</h4>
                  <p className="text-xs text-slate-500">Capacity: {capacityKwp} kWp ({formatBDNumber(capacityKwp * 1000)} Wp)</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPackages((p) => [
                      ...p,
                      { id: uid(), code: `Package ${String.fromCharCode(65 + p.length)}`, name: 'New Structure', rate_bdt_per_wp: 0 },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Package
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-y border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-2">Package</th>
                      <th className="px-2.5 py-2">Structure / Civil Work</th>
                      <th className="px-2.5 py-2 text-right">Rate (BDT/Wp)</th>
                      <th className="px-2.5 py-2 text-right">Total Price (BDT)</th>
                      <th className="px-2.5 py-2">Amount in Words</th>
                      <th className="w-8 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {packages.map((pkg, idx) => {
                      const calc = summary.packageRows[idx];
                      return (
                        <tr key={pkg.id}>
                          <td className="px-2 py-2">
                            <input
                              value={pkg.code}
                              onChange={(e) => setPackages((p) => p.map((x) => (x.id === pkg.id ? { ...x, code: e.target.value } : x)))}
                              className="w-28 rounded border border-slate-200 px-2 py-1 text-xs font-medium"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              value={pkg.name}
                              onChange={(e) => setPackages((p) => p.map((x) => (x.id === pkg.id ? { ...x, name: e.target.value } : x)))}
                              className="w-48 rounded border border-slate-200 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              step="0.5"
                              value={pkg.rate_bdt_per_wp}
                              onChange={(e) =>
                                setPackages((p) =>
                                  p.map((x) => (x.id === pkg.id ? { ...x, rate_bdt_per_wp: Number(e.target.value) || 0 } : x))
                                )
                              }
                              className="w-24 rounded border border-slate-200 px-2 py-1 text-right text-xs tabular-nums"
                            />
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {formatBDT(calc?.grandTotalBdt || 0)}
                          </td>
                          <td className="px-2.5 py-2 text-[11px] italic text-slate-500">{calc?.words}</td>
                          <td className="px-1 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => setPackages((p) => p.filter((x) => x.id !== pkg.id))}
                              className="text-slate-400 hover:text-rose-600"
                              title="Remove package"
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

          {options.map((opt, optIdx) => {
            const calc = summary.optionTotals[optIdx];
            const hasForeignRows = opt.include_foreign_part || opt.items.some((i) => i.part !== 'local');
            const hasForeignServiceRow = opt.items.some((i) => i.part === 'foreign_service');
            const mismatchedItemIds = new Set(
              warnings
                .filter((w) => w.scope === 'intra_quote' && w.level === 'error')
                .flatMap((w) => (w.affected_refs || []).map((a) => `${a.optionId}_${a.itemId}`))
            );

            return (
              <div key={opt.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-4 py-2.5 text-white">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={opt.code}
                      onChange={(e) => setOptions((prev) => prev.map((o) => (o.id === opt.id ? { ...o, code: e.target.value } : o)))}
                      className="w-28 rounded bg-slate-800 px-2 py-0.5 text-xs font-bold uppercase text-white focus:outline-none"
                    />
                    <input
                      value={opt.title}
                      onChange={(e) => setOptions((prev) => prev.map((o) => (o.id === opt.id ? { ...o, title: e.target.value } : o)))}
                      className="min-w-[220px] rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-100 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <label className="flex items-center gap-1 text-slate-200">
                      kWp:
                      <input
                        type="number"
                        step="0.1"
                        value={opt.pv_capacity_kwp}
                        onChange={(e) =>
                          setOptions((prev) =>
                            prev.map((o) => (o.id === opt.id ? { ...o, pv_capacity_kwp: Number(e.target.value) || 0 } : o))
                          )
                        }
                        className="w-16 rounded bg-slate-800 px-1.5 py-0.5 text-right tabular-nums text-white"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setAddOptionSource(opt)}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] hover:bg-slate-700"
                    >
                      <Plus className="h-3 w-3" /> Add Option
                    </button>
                    {options.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setOptions((prev) => prev.filter((o) => o.id !== opt.id))}
                        className="rounded p-1 text-slate-300 hover:bg-rose-600 hover:text-white"
                        title="Delete option"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Related Foreign Duty & FX Strip — appears automatically when Foreign Part is added! */}
                {hasForeignRows && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-semibold text-amber-950">Foreign Import Duty &amp; FX *</span>
                      <label className="flex items-center gap-1 text-amber-900">
                        FX (1 USD = BDT):
                        <input
                          type="number"
                          step="0.1"
                          value={fxRate}
                          onChange={(e) => setFxRate(Number(e.target.value) || 125)}
                          className="w-16 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-right tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-amber-900">
                        Govt Duty %:
                        <input
                          type="number"
                          step="0.1"
                          value={govtDutyPct}
                          onChange={(e) => setGovtDutyPct(Number(e.target.value) || 0)}
                          className="w-14 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-right tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-amber-900">
                        Business Duty %:
                        <input
                          type="number"
                          step="0.1"
                          value={commercialDutyPct}
                          onChange={(e) => setCommercialDutyPct(Number(e.target.value) || 0)}
                          className="w-14 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-right tabular-nums"
                        />
                      </label>
                    </div>
                    {!hasForeignServiceRow && (
                      <button
                        type="button"
                        onClick={() => addItem(opt.id, 'foreign_service', 'Installation Cost (Foreign Part)')}
                        className="rounded-md border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        Any Foreign Service / Install Charge? + Add (Non-Dutiable)
                      </button>
                    )}
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="w-32 px-2 py-2">Part</th>
                        <th className="min-w-[200px] px-2 py-2">Description (auto-fill)</th>
                        <th className="w-32 px-2 py-2">Brand / Origin</th>
                        <th className="w-20 px-2 py-2">Warranty</th>
                        <th className="w-24 px-2 py-2">Flag</th>
                        <th className="w-20 px-2 py-2 text-right">Qty</th>
                        <th className="w-16 px-2 py-2">Unit</th>
                        <th className="w-28 px-2 py-2 text-right">Unit Price</th>
                        <th className="w-28 px-2 py-2 text-right">Total</th>
                        <th className="w-8 px-1 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {opt.items.map((it) => {
                        const isMismatch = mismatchedItemIds.has(`${opt.id}_${it.id}`);
                        const lineTot = it.price_flag === 'normal' ? (Number(it.qty) || 0) * (Number(it.unit_price) || 0) : 0;
                        return (
                          <tr key={it.id} className={isMismatch ? 'bg-rose-50/70' : ''}>
                            <td className="px-2 py-1.5">
                              <select
                                value={it.part}
                                onChange={(e) => updateItem(opt.id, it.id, { part: e.target.value as SolarQuotationPart })}
                                className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px]"
                              >
                                <option value="foreign_dutiable">Foreign (Dutiable)</option>
                                <option value="foreign_service">Foreign (Service)</option>
                                <option value="local">Local (BDT)</option>
                              </select>
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                list="solar-catalog-suggestions"
                                value={it.description}
                                onChange={(e) => updateItem(opt.id, it.id, { description: e.target.value })}
                                onBlur={(e) => applyCatalogAutofill(opt.id, it.id, e.target.value)}
                                placeholder="Item name..."
                                className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input value={it.brand_origin} onChange={(e) => updateItem(opt.id, it.id, { brand_origin: e.target.value })} className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs" />
                            </td>
                            <td className="px-2 py-1.5">
                              <input value={it.warranty} onChange={(e) => updateItem(opt.id, it.id, { warranty: e.target.value })} className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs" />
                            </td>
                            <td className="px-2 py-1.5">
                              <select
                                value={it.price_flag}
                                onChange={(e) => updateItem(opt.id, it.id, { price_flag: e.target.value as SolarQuotationPriceFlag })}
                                className="w-full rounded border border-slate-200 bg-white px-1 py-1 text-[11px]"
                              >
                                <option value="normal">Priced</option>
                                <option value="client_scope">Client Scope</option>
                                <option value="at_actual">At Actual</option>
                                <option value="as_required">As required</option>
                                <option value="per_package">Per package</option>
                              </select>
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                step="any"
                                disabled={it.price_flag !== 'normal' && it.price_flag !== 'per_package'}
                                value={it.qty ?? ''}
                                onChange={(e) => updateItem(opt.id, it.id, { qty: e.target.value === '' ? null : Number(e.target.value) })}
                                className="w-full rounded border border-slate-200 px-1.5 py-1 text-right text-xs tabular-nums disabled:bg-slate-50"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input value={it.unit} onChange={(e) => updateItem(opt.id, it.id, { unit: e.target.value })} className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs" />
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                step="0.01"
                                disabled={it.price_flag !== 'normal'}
                                value={it.unit_price ?? ''}
                                onChange={(e) => updateItem(opt.id, it.id, { unit_price: e.target.value === '' ? null : Number(e.target.value) })}
                                className={`w-full rounded border px-1.5 py-1 text-right text-xs tabular-nums disabled:bg-slate-50 ${
                                  isMismatch ? 'border-rose-400 bg-rose-50 font-semibold text-rose-700' : 'border-slate-200'
                                }`}
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-xs font-medium text-slate-800 tabular-nums">
                              {it.price_flag === 'normal'
                                ? it.part === 'local'
                                  ? formatBDNumber(Math.round(lineTot), 0)
                                  : lineTot.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                                : it.price_flag === 'client_scope'
                                  ? 'Client'
                                  : it.price_flag === 'at_actual'
                                    ? 'Actual'
                                    : '-'}
                            </td>
                            <td className="px-1 py-1.5 text-center">
                              <button type="button" onClick={() => removeItem(opt.id, it.id)} className="text-slate-400 hover:text-rose-600" title="Remove row">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" onClick={() => addItem(opt.id, 'local')} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100">
                      + Local Item (BDT)
                    </button>
                    <button type="button" onClick={() => addItem(opt.id, 'foreign_dutiable')} className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100">
                      + Add Foreign Part (USD)
                    </button>
                    {hasForeignRows && (
                      <button type="button" onClick={() => addItem(opt.id, 'foreign_service', 'Installation Cost (Foreign Part)')} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100">
                        + Foreign Service (Non-Dutiable)
                      </button>
                    )}
                  </div>

                  {calc && (
                    <div className="text-right text-xs text-slate-700 tabular-nums">
                      {calc.includeForeign ? (
                        <div>
                          Dutiable: <strong>{formatUSD(calc.foreignDutiableUsd)}</strong> · Service: <strong>{formatUSD(calc.foreignServiceUsd)}</strong> · Local: <strong>{formatBDT(calc.localTotalBdt)}</strong>
                          <br />
                          Govt @{govtDutyPct}%: <strong className="text-slate-900">{formatBDT(calc.grandTotalGovtBdt)}</strong> · Business @{commercialDutyPct}%: <strong className="text-slate-900">{formatBDT(calc.grandTotalCommercialBdt)}</strong>
                          {calc.pvCapacityKwp > 0 && (
                            <span className="ml-2 text-slate-500">({formatBDT(Math.round(calc.costPerKwGovtBdt))}/kW · BDT {calc.costPerWattGovtBdt.toFixed(2)}/W)</span>
                          )}
                        </div>
                      ) : (
                        <div>
                          Total (BDT): <strong className="text-slate-900">{formatBDT(calc.grandTotalGovtBdt)}</strong>
                          {calc.pvCapacityKwp > 0 && (
                            <span className="ml-2 text-slate-500">({formatBDT(Math.round(calc.costPerKwGovtBdt))}/kW · BDT {calc.costPerWattGovtBdt.toFixed(2)}/W)</span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB: OPTIONAL / IF REQUIRED BOX */}
      {tab === 'optional' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Optional / If Required Items (Pre-Site-Visit Box)</h4>
            <p className="text-xs text-slate-500">
              Excluded from Base Grand Total — clearly marked &quot;subject to verification during physical site visit&quot; in exports.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {OPTIONAL_ITEM_PRESETS.map((preset) => (
              <button
                key={preset.category}
                type="button"
                onClick={() =>
                  setOptionalItems((prev) => [
                    ...prev,
                    {
                      id: uid(),
                      category: preset.category,
                      description: preset.description,
                      brand_origin: preset.brand_origin,
                      qty: 1,
                      unit: preset.unit,
                      unit_price: null,
                      currency: 'BDT',
                      price_flag: 'at_actual',
                      remarks: preset.remarks,
                    },
                  ])
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-400 hover:bg-white"
              >
                + {preset.category}
              </button>
            ))}
          </div>

          {optionalItems.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
              No optional items added yet. Click any preset above (e.g. Lightning Protection, Earthing &amp; Grounding, SPD).
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-2">Category</th>
                    <th className="min-w-[200px] px-2 py-2">Description</th>
                    <th className="px-2 py-2">Qty</th>
                    <th className="px-2 py-2">Unit</th>
                    <th className="px-2 py-2">Flag</th>
                    <th className="px-2 py-2 text-right">Est. Rate (BDT)</th>
                    <th className="px-2 py-2">Remarks</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {optionalItems.map((it) => (
                    <tr key={it.id}>
                      <td className="px-2 py-1.5"><input value={it.category} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, category: e.target.value } : x)))} className="w-28 rounded border border-slate-200 px-1.5 py-1 text-xs" /></td>
                      <td className="px-2 py-1.5"><input value={it.description} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, description: e.target.value } : x)))} className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs" /></td>
                      <td className="px-2 py-1.5"><input type="number" value={it.qty ?? ''} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, qty: e.target.value === '' ? null : Number(e.target.value) } : x)))} className="w-16 rounded border border-slate-200 px-1.5 py-1 text-right text-xs tabular-nums" /></td>
                      <td className="px-2 py-1.5"><input value={it.unit} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, unit: e.target.value } : x)))} className="w-16 rounded border border-slate-200 px-1.5 py-1 text-xs" /></td>
                      <td className="px-2 py-1.5">
                        <select value={it.price_flag} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, price_flag: e.target.value as 'normal' | 'at_actual' | 'client_scope' } : x)))} className="rounded border border-slate-200 bg-white px-1 py-1 text-[11px]">
                          <option value="at_actual">At Actual</option>
                          <option value="normal">Estimated</option>
                          <option value="client_scope">Client Scope</option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5"><input type="number" disabled={it.price_flag !== 'normal'} value={it.unit_price ?? ''} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, unit_price: e.target.value === '' ? null : Number(e.target.value) } : x)))} className="w-24 rounded border border-slate-200 px-1.5 py-1 text-right text-xs tabular-nums disabled:bg-slate-50" /></td>
                      <td className="px-2 py-1.5"><input value={it.remarks} onChange={(e) => setOptionalItems((p) => p.map((x) => (x.id === it.id ? { ...x, remarks: e.target.value } : x)))} className="w-44 rounded border border-slate-200 px-1.5 py-1 text-xs" /></td>
                      <td><button type="button" onClick={() => setOptionalItems((p) => p.filter((x) => x.id !== it.id))} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="text-right text-xs text-slate-600 tabular-nums">
            Optional Subtotal (priced items only, excluded from Base Total): <strong>{formatBDT(summary.optionalSubtotalBdt)}</strong>
          </div>
        </div>
      )}

      {/* TAB: TAX / DUTY / FX */}
      {tab === 'tax' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Locked Tax / Duty / FX Snapshot for This Quotation</h4>
              <p className="text-xs text-slate-500">Policy updates never alter historical quotations — rates stay locked here unless you explicitly apply latest SRO.</p>
            </div>
            {activeSro && (
              <button
                type="button"
                onClick={applyLatestSro}
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Apply Latest SRO ({activeSro.govt_duty_exempted_pct}% / {activeSro.commercial_duty_pct}%)
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">USD → BDT FX Rate</label>
              <input type="number" step="0.1" value={fxRate} onChange={(e) => setFxRate(Number(e.target.value) || 125)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Govt. Duty-Exempted %</label>
              <input type="number" step="0.1" value={govtDutyPct} onChange={(e) => setGovtDutyPct(Number(e.target.value) || 0)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Commercial Import Duty %</label>
              <input type="number" step="0.1" value={commercialDutyPct} onChange={(e) => setCommercialDutyPct(Number(e.target.value) || 0)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">VAT & Tax Mode</label>
              <select value={taxMode} onChange={(e) => setTaxMode(e.target.value as SolarQuotationTaxMode)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm">
                <option value="exclusive">Exclusive of VAT, Tax & AIT</option>
                <option value="inclusive">Inclusive of VAT & AIT</option>
                <option value="custom">Custom VAT & AIT Breakdown</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Equipment VAT %</label>
              <input type="number" step="0.1" value={eqVatPct} onChange={(e) => setEqVatPct(Number(e.target.value) || 0)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Service/Install VAT %</label>
              <input type="number" step="0.1" value={srvVatPct} onChange={(e) => setSrvVatPct(Number(e.target.value) || 0)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">AIT %</label>
              <input type="number" step="0.1" value={aitPct} onChange={(e) => setAitPct(Number(e.target.value) || 0)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">SRO Reference Snapshot</label>
              <input value={sroRefNo} onChange={(e) => setSroRefNo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
          </div>
        </div>
      )}

      {/* TAB: TERMS & CONDITIONS */}
      {tab === 'terms' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900">Structured 13-Clause Terms & Conditions</h4>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setTerms(
                    buildDefaultTermsAndConditions(derivedMode, true, {
                      taxMode,
                      equipmentVatPct: eqVatPct,
                      serviceVatPct: srvVatPct,
                      aitPct,
                      hasForeign: summary.hasAnyForeign,
                      clientScopeItems: summary.clientScopeItems,
                    })
                  )
                }
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Load Govt. PPR-2008 Preset
              </button>
              <button
                type="button"
                onClick={() =>
                  setTerms(
                    buildDefaultTermsAndConditions(derivedMode, false, {
                      taxMode,
                      equipmentVatPct: eqVatPct,
                      serviceVatPct: srvVatPct,
                      aitPct,
                      hasForeign: summary.hasAnyForeign,
                      clientScopeItems: summary.clientScopeItems,
                    })
                  )
                }
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Load Private Preset
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">1. Validity (Days)</label>
              <input type="number" value={terms.validity_days} onChange={(e) => setTerms({ ...terms, validity_days: Number(e.target.value) || 15 })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">12a. Inverter Warranty (Yrs)</label>
              <input type="number" value={terms.warranty_inverter_years} onChange={(e) => setTerms({ ...terms, warranty_inverter_years: Number(e.target.value) || 0 })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">12b. Battery / Panel (Yrs)</label>
              <div className="flex gap-2">
                <input type="number" value={terms.warranty_battery_years} onChange={(e) => setTerms({ ...terms, warranty_battery_years: Number(e.target.value) || 0 })} placeholder="Bat" className="w-1/2 rounded-lg border border-slate-300 px-2 py-1.5 text-sm tabular-nums" />
                <input type="number" value={terms.warranty_panel_years} onChange={(e) => setTerms({ ...terms, warranty_panel_years: Number(e.target.value) || 25 })} placeholder="PV" className="w-1/2 rounded-lg border border-slate-300 px-2 py-1.5 text-sm tabular-nums" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                ['work_duration_text', '2. Work Duration'],
                ['delivery_local_text', '3. Local Delivery Lead Time'],
                ['taxes_clause', '4. Taxes / VAT / AIT Clause'],
                ['currency_clause', '5. Currency Clause'],
                ['scope_billing_clause', '6. Scope & Billing'],
                ['client_responsibility_clause', '7. Client Responsibility'],
                ['governing_law_clause', '9. Governing Law & Dispute Resolution'],
                ['payment_foreign_text', '11a. Foreign Payment (L/C & Service)'],
                ['after_sales_clause', '13. After-Sales Service'],
                ['extra_notes', 'Extra Notes'],
              ] as Array<[keyof SolarQuotationTerms, string]>
            ).map(([field, label]) => (
              <div key={field}>
                <label className="mb-1 block text-xs font-medium text-slate-700">{label}</label>
                <textarea
                  rows={2}
                  value={String(terms[field] || '')}
                  onChange={(e) => setTerms({ ...terms, [field]: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                11b. Local Payment Milestones (Total: <span className={summary.localPaymentTotalPct === 100 ? 'text-emerald-700' : 'text-rose-700'}>{summary.localPaymentTotalPct}%</span>)
              </span>
              <button
                type="button"
                onClick={() => setTerms({ ...terms, payment_local_milestones: [...terms.payment_local_milestones, { label: 'Milestone', pct: 0 }] })}
                className="text-xs font-medium text-slate-700 hover:underline"
              >
                + Add Step
              </button>
            </div>
            <div className="space-y-1.5">
              {terms.payment_local_milestones.map((m, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="number"
                    value={m.pct}
                    onChange={(e) =>
                      setTerms({
                        ...terms,
                        payment_local_milestones: terms.payment_local_milestones.map((x, i) =>
                          i === idx ? { ...x, pct: Number(e.target.value) || 0 } : x
                        ),
                      })
                    }
                    className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-right text-xs tabular-nums"
                  />
                  <span className="text-xs text-slate-500">%</span>
                  <input
                    value={m.label}
                    onChange={(e) =>
                      setTerms({
                        ...terms,
                        payment_local_milestones: terms.payment_local_milestones.map((x, i) =>
                          i === idx ? { ...x, label: e.target.value } : x
                        ),
                      })
                    }
                    className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setTerms({
                        ...terms,
                        payment_local_milestones: terms.payment_local_milestones.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* STEP 6: AUDIT & AI ASSISTANT */}
      {tab === 'audit_ai' && (
        <div className="space-y-4">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Smart Price &amp; Consistency Audit</h4>
              <p className="text-xs text-slate-500">
                Checks duplicate product unit prices inside this quotation, against Product Catalog &amp; same-company past quotes, plus T&amp;C warranty / duty / payment consistency.
              </p>
            </div>
            {warnings.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
                <CheckCircle2 className="h-4 w-4" />
                No price mismatches or T&amp;C inconsistencies detected. Ready to export!
              </div>
            ) : (
              warnings.map((w) => (
                <div
                  key={w.id}
                  className={`rounded-lg border p-3.5 text-xs ${
                    w.level === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-900'
                      : w.level === 'warning'
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {w.title}
                      </div>
                      <p className="mt-1 opacity-90">{w.message}</p>
                    </div>
                    {w.affected_refs && w.affected_refs.length >= 2 && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => syncWarningPrice(w.affected_refs!, w.affected_refs![0].price)}
                          className="rounded border border-slate-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          Sync to First ({w.currency} {w.affected_refs[0].price})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            syncWarningPrice(
                              w.affected_refs!,
                              Math.min(...w.affected_refs!.map((a) => a.price))
                            )
                          }
                          className="rounded border border-slate-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          Sync to Lowest
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Sparkles className="h-4 w-4 text-amber-600" /> AI Quotation Assistant
              </h4>
              <p className="text-xs text-slate-500">
                Give commands in English or Banglish (e.g. &quot;optional e lightning arrester ar earthing add koro&quot;, &quot;VAT inclusive kore dao&quot;, &quot;Option C clone kore on-grid banao&quot;, &quot;subject professional koro&quot;).
              </p>
            </div>
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
              {aiMessages.length === 0 ? (
                <p className="text-xs text-slate-400">Ready — type any instruction below to update or audit this quotation automatically.</p>
              ) : (
                aiMessages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg px-3 py-2 text-xs ${
                      m.role === 'user' ? 'ml-10 bg-slate-900 text-white' : 'mr-10 border border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    {m.text}
                  </div>
                ))
              )}
            </div>
            <div className="flex gap-2">
              <input
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    runAiCommand();
                  }
                }}
                placeholder="Write command in Banglish or English..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={aiBusy || !aiPrompt.trim()}
                onClick={runAiCommand}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {aiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: REVISIONS */}
      {tab === 'revisions' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <History className="h-4 w-4" /> Immutable Revision History
            </h4>
            <button
              type="button"
              onClick={() => setShowRevModal(true)}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              + Save as R{quotation.revision_no + 1}
            </button>
          </div>
          {revisions.length === 0 ? (
            <p className="text-xs text-slate-400">No revisions saved yet.</p>
          ) : (
            <div className="space-y-2.5">
              {revisions.map((rev) => {
                const diffs = safeParseJson<Array<{ field: string; before: string; after: string }>>(rev.diff_json, []);
                return (
                  <div key={rev.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">{rev.revision_label}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="text-slate-600">{rev.revision_reason}</span>
                      </div>
                      <div className="font-mono text-slate-600 tabular-nums">
                        {formatBDT(rev.total_summary_bdt)} · {rev.created_at.slice(0, 10)}
                      </div>
                    </div>
                    {diffs.length > 0 && (
                      <div className="mt-2 divide-y divide-slate-100 rounded border border-slate-100 bg-slate-50 px-2.5 py-1">
                        {diffs.slice(0, 8).map((d, i) => (
                          <div key={i} className="flex flex-wrap items-center justify-between gap-2 py-1 text-[11px]">
                            <span className="font-medium text-slate-700">{d.field}</span>
                            <span className="text-slate-500">
                              <span className="line-through">{d.before}</span> → <span className="font-semibold text-slate-900">{d.after}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sticky Bottom Wizard Footer (Every Step 1–7) */}
      <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-slate-900">
            Step {currentStepIdx + 1} of {EDITOR_STEPS.length}
          </span>
          <span className="mx-1.5 text-slate-300">·</span>
          <span>{layoutLabel}</span>
          {errorCount > 0 && (
            <span className="ml-2 font-medium text-rose-600">({errorCount} mismatch{errorCount > 1 ? 'es' : ''})</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {currentStepIdx > 0 && (
            <button
              type="button"
              onClick={() => setTab(EDITOR_STEPS[currentStepIdx - 1].id)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Previous
            </button>
          )}
          <button
            type="button"
            onClick={() => persist({ status: status === 'Draft' ? 'Draft' : status })}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save as Draft
          </button>
          {currentStepIdx < EDITOR_STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => setTab(EDITOR_STEPS[currentStepIdx + 1].id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Next: {EDITOR_STEPS[currentStepIdx + 1].label}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowRevModal(true)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <GitBranch className="h-3.5 w-3.5" />
                Save as R{quotation.revision_no + 1}
              </button>
              <button
                type="button"
                onClick={() => setShowExportModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
              >
                <Download className="h-3.5 w-3.5" />
                Export DOCX / PDF
              </button>
            </>
          )}
        </div>
      </div>

      {addOptionSource && (
        <AddOptionChoiceModal
          sourceCode={addOptionSource.code}
          sourceTitle={addOptionSource.title}
          nextCode={`OPTION ${String.fromCharCode(65 + options.length)}`}
          onClose={() => setAddOptionSource(null)}
          onDuplicate={() => cloneOption(addOptionSource)}
          onBlank={addBlankOption}
        />
      )}

      {showRevModal && (
        <RevisionSaveModal
          currentRevNo={quotation.revision_no}
          onClose={() => setShowRevModal(false)}
          onSave={async (reason) => {
            await persist({ save_as_revision: true, revision_reason: reason });
          }}
        />
      )}

      {showExportModal && (
        <ExportLetterheadModal
          quotationId={quotation.id}
          refNo={refNo}
          showHeader={exportShowHeader}
          topMarginMm={exportTopMm}
          bottomMarginMm={exportBottomMm}
          footerNote={exportFooterNote}
          onUpdateSettings={async (next) => {
            setExportShowHeader(Boolean(next.export_show_company_header));
            setExportTopMm(next.export_top_margin_mm);
            setExportBottomMm(next.export_bottom_margin_mm);
            setExportFooterNote(next.export_footer_note);
            await persist(next);
          }}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </div>
  );
};
