import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { SafeModalBackdrop } from './SafeModalBackdrop';

type ReportModelMode = 'OPEX_ONLY' | 'OPEX_CAPEX_COMPARISON' | 'CAPEX_ONLY' | 'HYBRID_BATTERY';

interface TechnicalReportConfig {
  reportModel: ReportModelMode;
  includeBattery: boolean;
  includeCapexComparison: boolean;
  includeTinShedPolicy: boolean;
  includeCoastalCorrosion: boolean;
  includeFinancial25Yr: boolean;
  includeAcceleratedSchedule: boolean;
  hqCombinedBillingThresholdKw: number | null;
  preparedFor: string;
  clientAddress: string;
  preparedBy: string;
  reportRef: string;
  issueDate: string;
  classification: string;
  basisOfEngagement: string;
  dataSourceNote: string;
  year1TariffBdt: number;
  tariffStepBdtPer3Yr: number;
  selfConsumptionPct: number;
  exportPct: number;
  exportIncentiveRateBdt: number;
  discountRatePct: number;
  targetCodDeadline: string;
  preparedByTitle: string;
  approvedByTitle: string;
  companyMode?: 'compliance' | 'external_jv';
  companyId?: number | null;
  companyName?: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyRegNo?: string;
  authorTeamName?: string;
  customInstructions: string;
}

interface ComplianceCompany {
  id: number;
  name: string;
  company_code?: string;
  company_type?: string;
  registration_no?: string;
  trade_license_no?: string;
  contact_person?: string;
  contact_number?: string;
  email?: string;
  address?: string;
}

interface TechnicalReportSections {
  subtitle: string;
  revisionStatus: string;
  executiveSummary: string;
  principalFindings: string[];
  recommendationBox: string;
  contractualBasis: string;
  scopeNarrative: string;
  basisOfInfo: string;
  methodologyOverview: string;
  packingDensityNote: string;
  tinShedPolicy: string;
  viabilityThresholdNote: string;
  hqCombinedBillingNote: string;
  dcAcCouplingNote: string;
  regulatoryNarrative: string;
  theoreticalLoadAssumptions: string;
  batteryIncentiveNarrative: string;
  structuralAssessmentNote: string;
  coastalCorrosionNote: string;
  yieldPerformanceNarrative: string;
  deemedGenerationNote: string;
  commercialBenchmarkNarrative: string;
  environmentalOutcomeNarrative: string;
  opexVsCapexNarrative: string;
  tenderPpaProvisions: string[];
  acceleratedProgramme: string;
  findingsVerification: string;
  conclusion: string;
  disclaimer: string;
}

interface StudioMetrics {
  totalSites: number;
  totalBuildings: number;
  divisionsCount: number;
  totalUsableAreaSqft: number;
  totalPanels: number;
  panelWatt: number;
  totalDcKwp: number;
  totalAcKw: number;
  dcAcRatio: number;
  specificYield: number;
  year1GenKwh: number;
  year25GenKwh: number;
  year1Co2Tonnes: number;
  tinShedBuildings: number;
  emsTotalUnits: number;
  emsTotalKw: number;
  emsTotalKwh: number;
  opexSitesCount: number;
  capexSitesCount: number;
  bercAvgTariffBdt: number;
}

interface LearnedReportStyleItem {
  id: number;
  rule_category: string;
  rule_title: string;
  rule_instruction: string;
  source_filename: string;
  source_project_title: string;
  confidence: number;
  created_at: string;
}

interface TechnicalReportAuditResult {
  verdict: 'verified' | 'warnings' | 'needs_revision';
  score: number;
  summary: string;
  metricsCheck: Array<{
    label: string;
    expectedValue: string;
    foundValue: string;
    status: 'match' | 'mismatch' | 'missing';
  }>;
  issues: string[];
  strengths: string[];
  learnedRulesExtractedCount: number;
}

interface ExtractedRule {
  ruleCategory: string;
  ruleTitle: string;
  ruleInstruction: string;
  confidence: number;
}

interface SolarFeasibilityExportModalProps {
  projectId: number;
  projectTitle: string;
  includeBattery?: boolean;
  includeCapex?: boolean;
  onToggleBattery?: () => void;
  onToggleCapex?: () => void;
  togglingFlag?: 'battery' | 'capex' | null;
  onClose: () => void;
}

type StudioTab = 'setup' | 'editor' | 'audit' | 'memory';

const MODEL_OPTIONS: Array<{
  value: ReportModelMode;
  label: string;
  desc: string;
  defaults: { includeBattery: boolean; includeCapexComparison: boolean };
}> = [
  {
    value: 'OPEX_ONLY',
    label: 'OPEX Only',
    desc: 'Zero upfront investor-funded PPA report. Excludes battery & CAPEX comparison.',
    defaults: { includeBattery: false, includeCapexComparison: false },
  },
  {
    value: 'OPEX_CAPEX_COMPARISON',
    label: 'OPEX + CAPEX Comparison',
    desc: 'OPEX recommendation with side-by-side CAPEX ownership & NPV comparison.',
    defaults: { includeBattery: false, includeCapexComparison: true },
  },
  {
    value: 'CAPEX_ONLY',
    label: 'CAPEX Only',
    desc: 'Direct EPC / client-owned procurement report with no OPEX PPA lock-in.',
    defaults: { includeBattery: false, includeCapexComparison: false },
  },
  {
    value: 'HYBRID_BATTERY',
    label: 'Hybrid w/ Battery & EMS',
    desc: 'Includes EMS/BESS sizing schedule & Tk 10.50/kWh export incentive analysis.',
    defaults: { includeBattery: true, includeCapexComparison: true },
  },
];

function formatNumber(n: number, decimals = 0): string {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function modelShortLabel(mode: ReportModelMode): string {
  switch (mode) {
    case 'OPEX_ONLY':
      return 'OPEX Only';
    case 'OPEX_CAPEX_COMPARISON':
      return 'OPEX + CAPEX';
    case 'CAPEX_ONLY':
      return 'CAPEX Only';
    case 'HYBRID_BATTERY':
      return 'Hybrid / Battery';
    default:
      return mode;
  }
}

export const SolarFeasibilityExportModal: React.FC<SolarFeasibilityExportModalProps> = ({
  projectId,
  projectTitle,
  onClose,
}) => {
  const [tab, setTab] = useState<StudioTab>('setup');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const [metrics, setMetrics] = useState<StudioMetrics | null>(null);
  const [companies, setCompanies] = useState<ComplianceCompany[]>([]);
  const [config, setConfig] = useState<TechnicalReportConfig | null>(null);
  const [sections, setSections] = useState<TechnicalReportSections | null>(null);
  const [hasSavedDraft, setHasSavedDraft] = useState(false);
  const [updatedAt, setUpdatedAt] = useState('');
  const [lastAiPrompt, setLastAiPrompt] = useState('');
  const [lastAudit, setLastAudit] = useState<TechnicalReportAuditResult | null>(null);
  const [learnedRules, setLearnedRules] = useState<LearnedReportStyleItem[]>([]);
  const [newlyExtractedRules, setNewlyExtractedRules] = useState<ExtractedRule[]>([]);

  const [generatingAi, setGeneratingAi] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [correctingAi, setCorrectingAi] = useState(false);
  const [correctionInput, setCorrectionInput] = useState('');
  const [downloadingFmt, setDownloadingFmt] = useState<'docx' | 'pdf' | 'xlsx' | null>(null);

  const [auditFile, setAuditFile] = useState<File | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [deletingRuleId, setDeletingRuleId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadStudio() {
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await fetch(`/api/reports/solar/${projectId}/studio`);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Failed to load Feasibility Report Studio.');
        }
        if (cancelled) return;
        setMetrics(data.metrics || null);
        setCompanies(Array.isArray(data.companies) ? data.companies : []);
        setConfig(data.config || null);
        setSections(data.sections || null);
        setHasSavedDraft(Boolean(data.hasSavedDraft));
        setUpdatedAt(data.updatedAt || '');
        setLastAiPrompt(data.lastAiPrompt || '');
        setLastAudit(data.lastAudit || null);
        setLearnedRules(Array.isArray(data.learnedRules) ? data.learnedRules : []);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load studio data.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadStudio();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const handleSelectCompany = (companyIdStr: string) => {
    if (companyIdStr === '__other__') {
      setConfig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          companyMode: 'external_jv',
          companyId: null,
          companyName: prev.companyMode === 'external_jv' ? prev.companyName || '' : '',
          companyAddress: prev.companyMode === 'external_jv' ? prev.companyAddress || '' : '',
          companyPhone: prev.companyMode === 'external_jv' ? prev.companyPhone || '' : '',
          companyEmail: prev.companyMode === 'external_jv' ? prev.companyEmail || '' : '',
          companyRegNo: prev.companyMode === 'external_jv' ? prev.companyRegNo || '' : '',
        };
      });
      setStatusMsg('Other / New company selected (treated internally as JV — report shows only this company name, never "JV").');
      return;
    }
    const cid = companyIdStr ? Number(companyIdStr) : null;
    const found = cid ? companies.find((c) => Number(c.id) === cid) : null;
    setConfig((prev) => {
      if (!prev) return prev;
      if (!found) {
        return {
          ...prev,
          companyMode: 'compliance',
          companyId: null,
        };
      }
      const regCombined = [found.registration_no || '', found.trade_license_no || ''].filter(Boolean).join(' / ');
      const addr = found.address || '';
      const prefix =
        (found.company_code || '')
          .replace(/[^A-Za-z0-9]/g, '')
          .toUpperCase() ||
        found.name
          .split(/\s+/)
          .map((w) => w[0] || '')
          .join('')
          .toUpperCase()
          .slice(0, 4) ||
        'TFR';
      const refTail = prev.reportRef.includes('/') ? prev.reportRef.slice(prev.reportRef.indexOf('/')) : `/SOLAR/TFR/${new Date().getFullYear()}/01 Rev 1`;
      return {
        ...prev,
        companyMode: 'compliance',
        companyId: found.id,
        companyName: found.name,
        companyAddress: addr,
        companyPhone: found.contact_number || '',
        companyEmail: found.email || '',
        companyRegNo: regCombined,
        preparedBy: [found.name, addr].filter(Boolean).join(', '),
        basisOfEngagement: `Engagement with ${found.name} — Technical Feasibility Study`,
        preparedByTitle: `General Manager (GM) · ${found.name}`,
        approvedByTitle: `Managing Director (MD) · ${found.name}`,
        reportRef: `${prefix}${refTail}`,
      };
    });
    if (found) {
      setStatusMsg(`Loaded company profile "${found.name}" from Company Compliance.`);
    }
  };

  const applyCustomCompanyMeta = (nextName: string, nextAddress: string) => {
    setConfig((prev) => {
      if (!prev) return prev;
      const cleanName = nextName.trim();
      const cleanAddr = nextAddress.trim();
      const orgLabel = cleanName || 'Engineering & Technical Advisory Team';
      const prefix =
        cleanName
          .split(/\s+/)
          .map((w) => w[0] || '')
          .join('')
          .replace(/[^A-Za-z0-9]/g, '')
          .toUpperCase()
          .slice(0, 4) || 'TFR';
      const refTail = prev.reportRef.includes('/') ? prev.reportRef.slice(prev.reportRef.indexOf('/')) : `/SOLAR/TFR/${new Date().getFullYear()}/01 Rev 1`;
      return {
        ...prev,
        companyMode: 'external_jv',
        companyId: null,
        companyName: nextName,
        companyAddress: nextAddress,
        preparedBy: [cleanName, cleanAddr].filter(Boolean).join(', ') || orgLabel,
        basisOfEngagement: `Engagement with ${orgLabel} — Technical Feasibility Study`,
        preparedByTitle: `General Manager (GM) · ${orgLabel}`,
        approvedByTitle: `Managing Director (MD) · ${orgLabel}`,
        reportRef: `${prefix}${refTail}`,
      };
    });
  };

  const updateConfig = <K extends keyof TechnicalReportConfig>(
    key: K,
    value: TechnicalReportConfig[K]
  ) => {
    setConfig((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [key]: value };
      if (key === 'selfConsumptionPct') {
        const sc = Math.min(100, Math.max(0, Number(value) || 0));
        next.selfConsumptionPct = sc;
        next.exportPct = Number((100 - sc).toFixed(1));
      }
      return next;
    });
  };

  const selectModelMode = (mode: ReportModelMode) => {
    const found = MODEL_OPTIONS.find((m) => m.value === mode);
    if (!found) return;
    setConfig((prev) =>
      prev
        ? {
            ...prev,
            reportModel: mode,
            includeBattery: found.defaults.includeBattery,
            includeCapexComparison: found.defaults.includeCapexComparison,
          }
        : prev
    );
  };

  const updateSectionText = (key: keyof TechnicalReportSections, value: string) => {
    setSections((prev) => {
      if (!prev) return prev;
      if (key === 'principalFindings' || key === 'tenderPpaProvisions') {
        return {
          ...prev,
          [key]: value
            .split('\n')
            .map((line) => line.replace(/^[-•*]\s*/, ''))
            .filter((line) => line.trim().length > 0),
        };
      }
      return { ...prev, [key]: value };
    });
  };

  const handleSaveDraft = async (quiet = false): Promise<boolean> => {
    if (!config || !sections) return false;
    setSavingDraft(true);
    setErrorMsg('');
    if (!quiet) setStatusMsg('');
    try {
      const res = await fetch(`/api/reports/solar/${projectId}/studio/save-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config, sections }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to save draft.');
      setConfig(data.config);
      setSections(data.sections);
      setHasSavedDraft(true);
      setUpdatedAt(data.updatedAt || new Date().toISOString());
      if (!quiet) setStatusMsg('Report draft and options saved. Word & PDF exports will use these settings.');
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save draft.');
      return false;
    } finally {
      setSavingDraft(false);
    }
  };

  const handleGenerateWithAi = async () => {
    if (!config) return;
    setGeneratingAi(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await fetch(`/api/reports/solar/${projectId}/studio/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'AI generation failed.');
      setConfig(data.config);
      setSections(data.sections);
      setHasSavedDraft(true);
      setUpdatedAt(data.updatedAt || new Date().toISOString());
      setLastAiPrompt(config.customInstructions || `Generated ${config.reportModel} report with AI`);
      setStatusMsg(
        `AI report generated for ${modelShortLabel(data.config.reportModel)}${
          data.learnedRulesUsed > 0 ? ` using ${data.learnedRulesUsed} learned style rule(s)` : ''
        }. Review, tweak, or download below.`
      );
      setTab('editor');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI generation failed.');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleApplyAiCorrection = async () => {
    const trimmed = correctionInput.trim();
    if (!trimmed || !config || !sections) return;
    setCorrectingAi(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await fetch(`/api/reports/solar/${projectId}/studio/correct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction: trimmed, config, sections }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to apply AI correction.');
      setConfig(data.config);
      setSections(data.sections);
      setHasSavedDraft(true);
      setUpdatedAt(data.updatedAt || new Date().toISOString());
      setLastAiPrompt(trimmed);
      setCorrectionInput('');
      setStatusMsg(data.changeSummary || 'Applied requested changes across the report.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply AI correction.');
    } finally {
      setCorrectingAi(false);
    }
  };

  const handleDownload = async (fmt: 'docx' | 'pdf' | 'xlsx') => {
    setDownloadingFmt(fmt);
    setErrorMsg('');
    try {
      if (config && sections) {
        const saved = await handleSaveDraft(true);
        if (!saved) {
          setDownloadingFmt(null);
          return;
        }
      }
      const res = await fetch(`/api/reports/solar/${projectId}/${fmt}`);
      if (!res.ok) {
        const text = await res.text();
        let errTxt = `Failed to export ${fmt.toUpperCase()} report.`;
        try {
          const parsed = JSON.parse(text);
          if (parsed?.error) errTxt = parsed.error;
        } catch {
          if (text) errTxt = text.slice(0, 200);
        }
        throw new Error(errTxt);
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const fnMatch = cd.match(/filename="([^"]+)"/i);
      const filename = fnMatch ? fnMatch[1] : `Feasibility_Report_${projectId}.${fmt}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMsg(`Downloaded ${filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to download ${fmt.toUpperCase()}.`);
    } finally {
      setDownloadingFmt(null);
    }
  };

  const handleAuditAndLearn = async () => {
    if (!auditFile) {
      setErrorMsg('Please select a final edited .docx or .pdf report file first.');
      return;
    }
    setAuditing(true);
    setErrorMsg('');
    setStatusMsg('');
    setNewlyExtractedRules([]);
    try {
      const formData = new FormData();
      formData.append('file', auditFile);
      const res = await fetch(`/api/reports/solar/${projectId}/studio/audit-learn`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to audit and learn from file.');
      setLastAudit(data.audit || null);
      setNewlyExtractedRules(Array.isArray(data.extractedRules) ? data.extractedRules : []);
      if (Array.isArray(data.learnedRules)) {
        setLearnedRules(data.learnedRules);
      }
      setStatusMsg(
        `Verified "${auditFile.name}" (${data.audit?.score ?? 0}/100) and saved ${
          Array.isArray(data.extractedRules) ? data.extractedRules.length : 0
        } reusable rule(s) to AI style memory.`
      );
      setAuditFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Audit & learn failed.');
    } finally {
      setAuditing(false);
    }
  };

  const handleDeleteLearnedRule = async (id: number) => {
    setDeletingRuleId(id);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/reports/solar/learning-memory/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to remove rule.');
      if (Array.isArray(data.learnedRules)) setLearnedRules(data.learnedRules);
      setStatusMsg('Removed style rule from AI memory.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete rule.');
    } finally {
      setDeletingRuleId(null);
    }
  };

  const editableFields = useMemo<
    Array<{
      key: keyof TechnicalReportSections;
      label: string;
      rows: number;
      hint?: string;
      visible: boolean;
    }>
  >(() => {
    if (!config) return [];
    return [
      { key: 'subtitle', label: 'Cover Subtitle', rows: 2, visible: true },
      { key: 'revisionStatus', label: 'Document Control — Revision Status', rows: 2, visible: true },
      { key: 'executiveSummary', label: '1. Executive Summary', rows: 5, visible: true },
      {
        key: 'principalFindings',
        label: '1.1 Principal Findings (one bullet per line)',
        rows: 5,
        visible: true,
      },
      { key: 'recommendationBox', label: '1.1 Recommendation Callout Box', rows: 3, visible: true },
      { key: 'contractualBasis', label: '2.1 Contractual Basis', rows: 4, visible: true },
      { key: 'scopeNarrative', label: '2.2 Scope of This Report', rows: 3, visible: true },
      { key: 'basisOfInfo', label: '2.3 Basis of Information', rows: 3, visible: true },
      { key: 'methodologyOverview', label: '3. Assessment Methodology Overview', rows: 3, visible: true },
      { key: 'packingDensityNote', label: '3.1 Packing Density', rows: 3, visible: true },
      {
        key: 'tinShedPolicy',
        label: '3.2 Conditional Treatment of Tin-Shed Roofing',
        rows: 4,
        visible: config.includeTinShedPolicy,
      },
      { key: 'viabilityThresholdNote', label: '3.3 Site Viability Threshold', rows: 3, visible: true },
      {
        key: 'hqCombinedBillingNote',
        label: '4.2.3 Centralized Head Office (HQ) Combined Billing Viability Note',
        rows: 3,
        visible: Boolean(config.hqCombinedBillingThresholdKw && config.hqCombinedBillingThresholdKw > 0),
      },
      { key: 'dcAcCouplingNote', label: '3.4 DC:AC Coupling', rows: 3, visible: true },
      { key: 'regulatoryNarrative', label: '5. Regulatory & Grid Interface (NEM 2025)', rows: 3, visible: true },
      { key: 'theoreticalLoadAssumptions', label: '5.2 Theoretical Load & Approval Assumptions', rows: 4, visible: true },
      {
        key: 'batteryIncentiveNarrative',
        label: '5.3 Battery-Backed Incentive & Sizing Narrative',
        rows: 4,
        visible: config.includeBattery,
      },
      { key: 'structuralAssessmentNote', label: '6.2 Structural Assessment', rows: 3, visible: true },
      {
        key: 'coastalCorrosionNote',
        label: '6.3 Coastal Corrosion & Environmental Exposure',
        rows: 3,
        visible: config.includeCoastalCorrosion,
      },
      { key: 'yieldPerformanceNarrative', label: '7.1 Specific Yield & Performance Basis', rows: 3, visible: true },
      { key: 'deemedGenerationNote', label: '7.3 Deemed-Generation Consistency & Qualification', rows: 3, visible: true },
      { key: 'commercialBenchmarkNarrative', label: '8.1 Benchmark Against Retail Tariff', rows: 4, visible: true },
      { key: 'environmentalOutcomeNarrative', label: '8.3 Environmental Outcome', rows: 3, visible: true },
      {
        key: 'opexVsCapexNarrative',
        label: '8.4 OPEX vs CAPEX Comparison Narrative',
        rows: 4,
        visible: config.includeCapexComparison || config.reportModel !== 'OPEX_ONLY',
      },
      {
        key: 'tenderPpaProvisions',
        label: '8.5 Recommended Tender & PPA Provisions (one bullet per line)',
        rows: 6,
        visible: true,
      },
      {
        key: 'acceleratedProgramme',
        label: '8.6 Accelerated Implementation Programme',
        rows: 3,
        visible: config.includeAcceleratedSchedule,
      },
      { key: 'findingsVerification', label: '9. Findings & Capacity Schedule Verification', rows: 4, visible: true },
      { key: 'conclusion', label: '10. Conclusion', rows: 4, visible: true },
      { key: 'disclaimer', label: 'Disclaimer', rows: 3, visible: true },
    ];
  }, [config]);

  const busyAny = generatingAi || savingDraft || correctingAi || auditing || downloadingFmt !== null;

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight">
                Technical Feasibility Report Studio
              </h3>
              {config && (
                <span className="border-l border-slate-600 pl-2 text-[11px] font-medium text-emerald-300">
                  {modelShortLabel(config.reportModel)}
                  {config.includeBattery ? ' · Battery/EMS' : ' · No Battery'}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-300">{projectTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Close Studio"
            title="Close (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'setup', label: '1. Setup & Questions', icon: SlidersHorizontal },
                { id: 'editor', label: '2. Preview & AI Corrections', icon: Wand2 },
                { id: 'audit', label: '3. Upload Final & Teach AI', icon: FileCheck2 },
                { id: 'memory', label: `4. Learned Style (${learnedRules.length})`, icon: BookOpen },
              ] as Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }> }>
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-emerald-700 text-slate-900'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
          {updatedAt && (
            <span className="py-1 text-[11px] text-slate-500">
              {hasSavedDraft ? `Saved ${new Date(updatedAt).toLocaleString()}` : 'Baseline draft'}
            </span>
          )}
        </div>

        {/* Feedback Banners */}
        {(errorMsg || statusMsg) && (
          <div className="space-y-1.5 border-b border-slate-200 bg-white px-5 py-2.5">
            {errorMsg && (
              <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
            {statusMsg && (
              <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex h-64 items-center justify-center gap-2 text-xs text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
              Loading Feasibility Report Studio...
            </div>
          ) : !config || !sections || !metrics ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
              Unable to initialize report studio for this project.
            </div>
          ) : (
            <>
              {/* TAB 1: SETUP & QUESTIONS */}
              {tab === 'setup' && (
                <div className="space-y-5 text-xs">
                  {/* Metrics strip */}
                  <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-md border border-slate-200 bg-slate-50/70 sm:grid-cols-6 sm:divide-x sm:divide-y-0">
                    {[
                      { label: 'DC Capacity', value: `${formatNumber(metrics.totalDcKwp, 1)} kWp` },
                      { label: 'AC Inverter', value: `${formatNumber(metrics.totalAcKw)} kW` },
                      { label: 'Sites / Bldgs', value: `${metrics.totalSites} / ${metrics.totalBuildings}` },
                      { label: 'Divisions', value: `${metrics.divisionsCount}` },
                      { label: 'Year-1 Gen', value: `${(metrics.year1GenKwh / 1_000_000).toFixed(2)} GWh` },
                      { label: 'Panels', value: `${formatNumber(metrics.totalPanels)}` },
                    ].map((k) => (
                      <div key={k.label} className="px-3 py-2">
                        <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          {k.label}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                          {k.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Step 0: Company Compliance Picker (Human Authorship) */}
                  <div className="space-y-2.5 rounded-md border border-emerald-200 bg-emerald-50/40 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">
                          Which company / team is preparing this Feasibility Report?
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Company address, phone, email, and license info pull directly from Company Compliance. The report is written strictly in your human engineering team&apos;s voice — never mentioning software or system branding.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="sm:col-span-2">
                        <span className="text-[11px] font-medium text-slate-700">
                          Select Company (Company Compliance or Other / New Company)
                        </span>
                        <select
                          value={config.companyMode === 'external_jv' ? '__other__' : config.companyId ?? ''}
                          onChange={(e) => handleSelectCompany(e.target.value)}
                          className="mt-0.5 w-full rounded-md border border-emerald-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-emerald-700 focus:outline-none"
                        >
                          <option value="">
                            {companies.length > 0 ? '— Choose a registered company —' : '— Choose an option —'}
                          </option>
                          {companies.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} {c.company_code ? `(${c.company_code})` : ''} {c.company_type ? `· ${c.company_type}` : ''}
                            </option>
                          ))}
                          <option value="__other__">+ Other / New Company (External / JV Partner)</option>
                        </select>
                      </label>
                      {config.companyMode === 'external_jv' && (
                        <>
                          <div className="sm:col-span-2 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900">
                            Tracked internally as a JV / external partner company. In the exported PDF, Word, and AI report, <strong>only this company&apos;s own name</strong> will appear — &quot;JV&quot; will never be written in the report.
                          </div>
                          <label className="sm:col-span-2">
                            <span className="text-[11px] font-medium text-slate-700">
                              New / Other Company Name <span className="text-rose-600">*</span>
                            </span>
                            <input
                              type="text"
                              value={config.companyName || ''}
                              onChange={(e) => applyCustomCompanyMeta(e.target.value, config.companyAddress || '')}
                              placeholder="Enter exact company name to print on the report"
                              className="mt-0.5 w-full rounded-md border border-emerald-400 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-emerald-700 focus:outline-none"
                            />
                          </label>
                          <label className="sm:col-span-2">
                            <span className="text-[11px] font-medium text-slate-700">Company Office Address</span>
                            <input
                              type="text"
                              value={config.companyAddress || ''}
                              onChange={(e) => applyCustomCompanyMeta(config.companyName || '', e.target.value)}
                              placeholder="Full office address for cover & Document Control"
                              className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                            />
                          </label>
                        </>
                      )}
                      <label>
                        <span className="text-[11px] font-medium text-slate-700">Author / Engineering Team Name</span>
                        <input
                          type="text"
                          value={config.authorTeamName || ''}
                          onChange={(e) => updateConfig('authorTeamName', e.target.value)}
                          placeholder="e.g. Solar Engineering & Advisory Team"
                          className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                      <label>
                        <span className="text-[11px] font-medium text-slate-700">Reg. / Trade License No.</span>
                        <input
                          type="text"
                          value={config.companyRegNo || ''}
                          onChange={(e) => updateConfig('companyRegNo', e.target.value)}
                          placeholder="Auto-filled or enter if required"
                          className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                      <label>
                        <span className="text-[11px] font-medium text-slate-700">Company Phone</span>
                        <input
                          type="text"
                          value={config.companyPhone || ''}
                          onChange={(e) => updateConfig('companyPhone', e.target.value)}
                          placeholder="Auto-filled from Compliance"
                          className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                      <label>
                        <span className="text-[11px] font-medium text-slate-700">Company Email</span>
                        <input
                          type="text"
                          value={config.companyEmail || ''}
                          onChange={(e) => updateConfig('companyEmail', e.target.value)}
                          placeholder="Auto-filled from Compliance"
                          className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Step 1: Report Model */}
                  <div className="space-y-2">
                    <div className="font-semibold text-slate-900">
                      Which commercial model should this Feasibility Report cover?
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {MODEL_OPTIONS.map((opt) => {
                        const selected = config.reportModel === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => selectModelMode(opt.value)}
                            className={`rounded-md border p-3 text-left transition-colors ${
                              selected
                                ? 'border-emerald-700 bg-emerald-50/70'
                                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">{opt.label}</span>
                              <span
                                className={`h-2.5 w-2.5 rounded-full border ${
                                  selected
                                    ? 'border-emerald-700 bg-emerald-700'
                                    : 'border-slate-300 bg-white'
                                }`}
                              />
                            </div>
                            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">{opt.desc}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Step 2: Optional Sections Checkboxes */}
                  <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/50 p-3.5">
                    <div className="font-semibold text-slate-900">
                      Include / Exclude Report Sections (strictly enforced in Word, PDF &amp; AI prose)
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={config.includeBattery}
                          onChange={(e) => updateConfig('includeBattery', e.target.checked)}
                        />
                        <div>
                          <div className="font-medium text-slate-900">
                            Battery / EMS Sizing &amp; Tk {config.exportIncentiveRateBdt.toFixed(2)}/kWh Incentive
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Uncheck to remove all battery, BESS/EMS tables, and storage incentive references.
                          </div>
                        </div>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={config.includeCapexComparison}
                          onChange={(e) => updateConfig('includeCapexComparison', e.target.checked)}
                        />
                        <div>
                          <div className="font-medium text-slate-900">
                            OPEX vs CAPEX Comparison Table (Section 8.4)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Side-by-side initial investment, O&amp;M, ownership, and 25-year NPV table.
                          </div>
                        </div>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={config.includeTinShedPolicy}
                          onChange={(e) => updateConfig('includeTinShedPolicy', e.target.checked)}
                        />
                        <div>
                          <div className="font-medium text-slate-900">
                            Conditional Tin-Shed Roofing Policy (Section 3.2)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {metrics.tinShedBuildings} tin-shed building(s) detected in survey data.
                          </div>
                        </div>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={config.includeCoastalCorrosion}
                          onChange={(e) => updateConfig('includeCoastalCorrosion', e.target.checked)}
                        />
                        <div>
                          <div className="font-medium text-slate-900">
                            Coastal Corrosion &amp; Environmental Exposure (Section 6.3)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Salinity galvanising grade and elevated-rainfall cleaning protocol.
                          </div>
                        </div>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={config.includeFinancial25Yr}
                          onChange={(e) => updateConfig('includeFinancial25Yr', e.target.checked)}
                        />
                        <div>
                          <div className="font-medium text-slate-900">
                            25-Year Generation &amp; Tariff Ladder Table (Section 7.5)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Includes escalating tariff, cumulative BDT crore, and {config.discountRatePct}% NPV.
                          </div>
                        </div>
                      </label>

                      <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={config.includeAcceleratedSchedule}
                          onChange={(e) => updateConfig('includeAcceleratedSchedule', e.target.checked)}
                        />
                        <div>
                          <div className="font-medium text-slate-900">
                            Accelerated Implementation Programme (Section 8.6)
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Phased tender, certification, award, and target COD timeline.
                          </div>
                        </div>
                      </label>

                      <div className="sm:col-span-2 rounded-md border border-slate-200 bg-white p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-slate-900">
                              Centralized Head Office (HQ) Combined Billing — Optional Threshold (kW)
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Optional: Enter a capacity limit (e.g., 50 kW) to note that smaller sites become OPEX-feasible when billed centrally via Head Office (HQ). Leave blank to omit completely.
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              step="1"
                              placeholder="Optional (e.g. 50)"
                              value={config.hqCombinedBillingThresholdKw ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                const nextVal = raw === '' ? null : Number(raw) > 0 ? Math.round(Number(raw) * 100) / 100 : null;
                                updateConfig('hqCombinedBillingThresholdKw', nextVal);
                                if (nextVal && nextVal > 0) {
                                  setSections((prev) =>
                                    prev && !prev.hqCombinedBillingNote?.trim()
                                      ? {
                                          ...prev,
                                          hqCombinedBillingNote: `Centralized Head Office (HQ) Billing Option: Facilities below ${nextVal} kWp classified under CAPEX or Special Consideration can also become commercially viable under the OPEX model if electricity billing and energy settlement across all project sites are consolidated through ${config.preparedFor}'s Head Office (HQ) centralized billing arrangement.`,
                                        }
                                      : prev
                                  );
                                }
                              }}
                              className="w-32 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                updateConfig('hqCombinedBillingThresholdKw', 50);
                                setSections((prev) =>
                                  prev && !prev.hqCombinedBillingNote?.trim()
                                    ? {
                                        ...prev,
                                        hqCombinedBillingNote: `Centralized Head Office (HQ) Billing Option: Facilities below 50 kWp classified under CAPEX or Special Consideration can also become commercially viable under the OPEX model if electricity billing and energy settlement across all project sites are consolidated through ${config.preparedFor}'s Head Office (HQ) centralized billing arrangement.`,
                                      }
                                    : prev
                                );
                              }}
                              className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                            >
                              50 kW
                            </button>
                            {config.hqCombinedBillingThresholdKw ? (
                              <button
                                type="button"
                                onClick={() => updateConfig('hqCombinedBillingThresholdKw', null)}
                                className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                              >
                                Clear
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Step 3: Document Control & Commercial Parameters */}
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="space-y-2.5 rounded-md border border-slate-200 p-3.5">
                      <div className="font-semibold text-slate-900">Client &amp; Document Control</div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <label className="sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600">Prepared For (Client)</span>
                          <input
                            type="text"
                            value={config.preparedFor}
                            onChange={(e) => updateConfig('preparedFor', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label className="sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600">Client Address</span>
                          <input
                            type="text"
                            value={config.clientAddress}
                            onChange={(e) => updateConfig('clientAddress', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Report Reference</span>
                          <input
                            type="text"
                            value={config.reportRef}
                            onChange={(e) => updateConfig('reportRef', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Issue Date</span>
                          <input
                            type="text"
                            value={config.issueDate}
                            onChange={(e) => updateConfig('issueDate', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label className="sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600">Prepared By</span>
                          <input
                            type="text"
                            value={config.preparedBy}
                            onChange={(e) => updateConfig('preparedBy', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Prepared By Signatory Title</span>
                          <input
                            type="text"
                            value={config.preparedByTitle}
                            onChange={(e) => updateConfig('preparedByTitle', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Approved By Signatory Title</span>
                          <input
                            type="text"
                            value={config.approvedByTitle}
                            onChange={(e) => updateConfig('approvedByTitle', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label className="sm:col-span-2">
                          <span className="text-[11px] font-medium text-slate-600">Data Source Note</span>
                          <input
                            type="text"
                            value={config.dataSourceNote}
                            onChange={(e) => updateConfig('dataSourceNote', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2.5 rounded-md border border-slate-200 p-3.5">
                      <div className="font-semibold text-slate-900">Tariff &amp; Financial Assumptions</div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Year-1 Tariff (BDT/kWh)</span>
                          <input
                            type="number"
                            step="0.05"
                            value={config.year1TariffBdt}
                            onChange={(e) => updateConfig('year1TariffBdt', Number(e.target.value))}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Step per 3 Yr (BDT)</span>
                          <input
                            type="number"
                            step="0.05"
                            value={config.tariffStepBdtPer3Yr}
                            onChange={(e) => updateConfig('tariffStepBdtPer3Yr', Number(e.target.value))}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Self-Consumption (%)</span>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="1"
                            value={config.selfConsumptionPct}
                            onChange={(e) => updateConfig('selfConsumptionPct', Number(e.target.value))}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label>
                          <span className="text-[11px] font-medium text-slate-600">Discount Rate for NPV (%)</span>
                          <input
                            type="number"
                            step="0.5"
                            value={config.discountRatePct}
                            onChange={(e) => updateConfig('discountRatePct', Number(e.target.value))}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        {config.includeBattery && (
                          <label>
                            <span className="text-[11px] font-medium text-slate-600">Export Incentive (BDT/kWh)</span>
                            <input
                              type="number"
                              step="0.1"
                              value={config.exportIncentiveRateBdt}
                              onChange={(e) => updateConfig('exportIncentiveRateBdt', Number(e.target.value))}
                              className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                            />
                          </label>
                        )}
                        <label className={config.includeBattery ? '' : 'col-span-2'}>
                          <span className="text-[11px] font-medium text-slate-600">Target COD Deadline</span>
                          <input
                            type="text"
                            value={config.targetCodDeadline}
                            onChange={(e) => updateConfig('targetCodDeadline', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label className="col-span-2">
                          <span className="text-[11px] font-medium text-slate-600">
                            Basis of Engagement
                          </span>
                          <input
                            type="text"
                            value={config.basisOfEngagement}
                            onChange={(e) => updateConfig('basisOfEngagement', e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Export share auto-computed at <span className="font-medium tabular-nums text-slate-700">{config.exportPct}%</span>. Active BERC weighted avg tariff: <span className="font-medium tabular-nums text-slate-700">BDT {metrics.bercAvgTariffBdt.toFixed(2)}/kWh</span>.
                      </p>
                    </div>
                  </div>

                  {/* Step 4: Custom Instructions */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-semibold text-slate-900">
                        Extra Instructions for AI (English or Banglish)
                      </label>
                      <span className="text-[11px] text-slate-500">
                        {learnedRules.length > 0
                          ? `AI will automatically apply ${learnedRules.length} learned style rule(s) from your past final reports.`
                          : 'Upload a final edited report in Tab 3 to teach AI your preferred style.'}
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      value={config.customInstructions}
                      onChange={(e) => updateConfig('customInstructions', e.target.value)}
                      placeholder='e.g. "Strict OPEX-only issue for Ministry review. Keep language crisp and highlight phased mobilization."'
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* TAB 2: PREVIEW & AI CORRECTIONS */}
              {tab === 'editor' && (
                <div className="space-y-4 text-xs">
                  {/* AI Correction Bar */}
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                        <Sparkles className="h-3.5 w-3.5 text-emerald-700" />
                        AI Report Correction (English / Banglish)
                      </div>
                      {lastAiPrompt && (
                        <span className="truncate max-w-[320px] text-[11px] text-slate-500">
                          Last: &ldquo;{lastAiPrompt}&rdquo;
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={correctionInput}
                        onChange={(e) => setCorrectionInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !correctingAi && correctionInput.trim()) {
                            e.preventDefault();
                            void handleApplyAiCorrection();
                          }
                        }}
                        placeholder='e.g., "Battery bad dao", "Only OPEX rakho", "Tariff 9.50 koro", "Make conclusion more formal"'
                        className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={correctingAi || !correctionInput.trim()}
                        onClick={() => void handleApplyAiCorrection()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {correctingAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                        Apply Correction
                      </button>
                    </div>
                  </div>

                  {/* Active Scope Summary */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 pb-2 text-[11px] text-slate-600">
                    <span>
                      <strong className="text-slate-900">Model:</strong> {modelShortLabel(config.reportModel)}
                    </span>
                    <span>
                      <strong className="text-slate-900">Battery/EMS:</strong> {config.includeBattery ? 'Included' : 'Excluded'}
                    </span>
                    <span>
                      <strong className="text-slate-900">CAPEX Comparison:</strong> {config.includeCapexComparison ? 'Included' : 'Excluded'}
                    </span>
                    <span>
                      <strong className="text-slate-900">Year-1 Tariff:</strong>{' '}
                      <span className="tabular-nums">BDT {Number(config.year1TariffBdt).toFixed(2)}/kWh</span>
                    </span>
                    <span>
                      <strong className="text-slate-900">HQ Combined Billing:</strong>{' '}
                      {config.hqCombinedBillingThresholdKw && config.hqCombinedBillingThresholdKw > 0
                        ? `<= ${config.hqCombinedBillingThresholdKw} kWp`
                        : 'Omitted'}
                    </span>
                    <span>
                      <strong className="text-slate-900">Locked Survey Totals:</strong>{' '}
                      <span className="tabular-nums">
                        {formatNumber(metrics.totalDcKwp, 1)} kWp DC / {formatNumber(metrics.totalAcKw)} kW AC ({metrics.totalSites} sites)
                      </span>
                    </span>
                  </div>

                  {/* Editable Report Sections */}
                  <div className="space-y-3">
                    {editableFields
                      .filter((f) => f.visible)
                      .map((f) => {
                        const val = sections[f.key];
                        const strVal = Array.isArray(val) ? val.join('\n') : String(val || '');
                        return (
                          <div key={f.key} className="space-y-1">
                            <label className="block text-[11px] font-semibold text-slate-800">
                              {f.label}
                            </label>
                            <textarea
                              rows={f.rows}
                              value={strVal}
                              onChange={(e) => updateSectionText(f.key, e.target.value)}
                              className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-800 focus:border-emerald-600 focus:outline-none"
                            />
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* TAB 3: UPLOAD FINAL REPORT (AUDIT & TEACH AI) */}
              {tab === 'audit' && (
                <div className="space-y-5 text-xs">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Upload Manually Edited Final Report (.docx or .pdf)
                      </h4>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        Download the Word report, edit it freely in Microsoft Word, then upload your finalized version here. The software checks numeric &amp; scope consistency against survey data and extracts reusable style/clause rules so future reports improve automatically.
                      </p>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        onChange={(e) => setAuditFile(e.target.files?.[0] || null)}
                        className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-800 hover:file:bg-slate-100"
                      />
                      <button
                        type="button"
                        disabled={auditing || !auditFile}
                        onClick={() => void handleAuditAndLearn()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {auditing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                        Verify &amp; Learn from Final Report
                      </button>
                    </div>
                  </div>

                  {newlyExtractedRules.length > 0 && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
                      <div className="font-semibold text-emerald-950">
                        New Style Rules Learned &amp; Saved ({newlyExtractedRules.length})
                      </div>
                      <div className="divide-y divide-emerald-200/70">
                        {newlyExtractedRules.map((r, i) => (
                          <div key={`${r.ruleTitle}-${i}`} className="py-2 first:pt-0 last:pb-0">
                            <div className="font-medium text-emerald-950">
                              [{r.ruleCategory}] {r.ruleTitle}
                            </div>
                            <div className="mt-0.5 text-[11px] text-emerald-900/90">{r.ruleInstruction}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {lastAudit ? (
                    <div className="space-y-4 rounded-md border border-slate-200 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                        <div>
                          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                            Latest Verification Verdict
                          </div>
                          <div
                            className={`mt-0.5 text-sm font-semibold ${
                              lastAudit.verdict === 'verified'
                                ? 'text-emerald-700'
                                : lastAudit.verdict === 'warnings'
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {lastAudit.verdict === 'verified'
                              ? 'Verified — Consistent with Survey & Scope'
                              : lastAudit.verdict === 'warnings'
                                ? 'Verified with Warnings'
                                : 'Needs Revision'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500">Consistency Score</div>
                          <div className="text-xl font-semibold tabular-nums text-slate-900">
                            {lastAudit.score}/100
                          </div>
                        </div>
                      </div>

                      <p className="text-xs leading-relaxed text-slate-700">{lastAudit.summary}</p>

                      {lastAudit.metricsCheck.length > 0 && (
                        <div className="overflow-x-auto rounded-md border border-slate-200">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                              <tr>
                                <th className="px-3 py-2">Metric</th>
                                <th className="px-3 py-2">Survey / Expected</th>
                                <th className="px-3 py-2">Found in Report</th>
                                <th className="px-3 py-2">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {lastAudit.metricsCheck.map((m, idx) => (
                                <tr key={`${m.label}-${idx}`}>
                                  <td className="px-3 py-2 font-medium text-slate-900">{m.label}</td>
                                  <td className="px-3 py-2 tabular-nums text-slate-700">{m.expectedValue}</td>
                                  <td className="px-3 py-2 tabular-nums text-slate-700">{m.foundValue}</td>
                                  <td
                                    className={`px-3 py-2 font-medium ${
                                      m.status === 'match'
                                        ? 'text-emerald-700'
                                        : m.status === 'mismatch'
                                          ? 'text-rose-700'
                                          : 'text-amber-700'
                                    }`}
                                  >
                                    {m.status === 'match' ? 'Match' : m.status === 'mismatch' ? 'Mismatch' : 'Missing'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="rounded-md border border-rose-200/80 bg-rose-50/50 p-3">
                          <div className="font-semibold text-rose-900">Issues / Corrections Needed</div>
                          {lastAudit.issues.length === 0 ? (
                            <p className="mt-1 text-[11px] text-rose-800/80">No discrepancies flagged.</p>
                          ) : (
                            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-rose-900">
                              {lastAudit.issues.map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div className="rounded-md border border-emerald-200/80 bg-emerald-50/50 p-3">
                          <div className="font-semibold text-emerald-900">Strengths Confirmed</div>
                          {lastAudit.strengths.length === 0 ? (
                            <p className="mt-1 text-[11px] text-emerald-800/80">No extra notes.</p>
                          ) : (
                            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-emerald-900">
                              {lastAudit.strengths.map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-md border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                      No final report has been audited for this project yet.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: LEARNED STYLE MEMORY */}
              {tab === 'memory' && (
                <div className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Learned Style &amp; Clause Memory
                      </h4>
                      <p className="text-[11px] text-slate-600">
                        These rules are automatically learned from your finalized Word/PDF reports and applied across all future AI-generated Feasibility Reports.
                      </p>
                    </div>
                  </div>

                  {learnedRules.length === 0 ? (
                    <div className="rounded-md border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                      No learned rules yet. Upload a final edited Feasibility Report in &ldquo;3. Upload Final &amp; Teach AI&rdquo; to train the software.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
                      {learnedRules.map((r) => (
                        <div key={r.id} className="flex items-start justify-between gap-3 p-3.5 hover:bg-slate-50/70">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                                {r.rule_category}
                              </span>
                              <span className="font-semibold text-slate-900">{r.rule_title}</span>
                              <span className="text-[11px] tabular-nums text-slate-500">
                                {r.confidence}% confidence
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed text-slate-700">{r.rule_instruction}</p>
                            {(r.source_filename || r.source_project_title) && (
                              <p className="text-[11px] text-slate-500">
                                Learned from {r.source_filename || 'final report'}
                                {r.source_project_title ? ` · ${r.source_project_title}` : ''}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={deletingRuleId === r.id}
                            onClick={() => void handleDeleteLearnedRule(r.id)}
                            className="shrink-0 rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                            title="Delete rule"
                          >
                            {deletingRuleId === r.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAny || loading || !config}
              onClick={() => void handleDownload('docx')}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
            >
              {downloadingFmt === 'docx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5 text-blue-700" />}
              Word (.docx)
            </button>
            <button
              type="button"
              disabled={busyAny || loading || !config}
              onClick={() => void handleDownload('pdf')}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap"
            >
              {downloadingFmt === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5 text-emerald-700" />}
              PDF (.pdf)
            </button>
            <button
              type="button"
              disabled={busyAny || loading || !config}
              onClick={() => void handleDownload('xlsx')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              {downloadingFmt === 'xlsx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />}
              Excel (.xlsx)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAny || loading || !config}
              onClick={() => void handleSaveDraft(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              {savingDraft ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save Draft
            </button>
            {tab === 'setup' && (
              <button
                type="button"
                disabled={busyAny || loading || !config}
                onClick={() => void handleGenerateWithAi()}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                {generatingAi ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-emerald-300" />}
                Generate Report with AI
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
