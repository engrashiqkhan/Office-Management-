import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  FileSearch,
  FileUp,
  Layers,
  Loader2,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  deriveCompanyInitials,
  deriveProjectShortCode,
  formatBytes,
  formatDocDateDMY,
  formatDocFilenameSegment,
  todayYmd,
} from '../lib/dateUtils';
import { useT } from '../i18n/translations';
import type {
  AppSettings,
  Company,
  CourtCase,
  DocumentRecord,
  DocumentSuggestion,
  Language,
  OptimizationMode,
  PaperTarget,
  Project,
  ProjectSite,
} from '../types/office';

interface AnalysisResponse {
  isPdf: boolean;
  isImage: boolean;
  pageCount: number;
  originalSizeBytes: number;
  estimatedSizes: {
    print_safe_crisp: number;
    balanced_compact: number;
    high_compression: number;
  };
  canOptimize: boolean;
  engine?: 'ghostscript' | 'pdf-lib';
  warning?: string;
}

interface QueuedFileItem {
  id: string;
  file: File;
  docName: string;
  docNameBn: string;
  docCategory: string;
  docDate: string;
  validUntilYear: string;
  validUntilDate: string;
  notes: string;
  status: 'ready' | 'ocr_busy' | 'ocr_done' | 'uploading' | 'saved' | 'error';
  errorMsg?: string;
}

interface SmartComboboxProps {
  label: string;
  value: string;
  onChange: (val: string) => void;
  suggestions: string[];
  placeholder?: string;
  required?: boolean;
}

const SmartSuggestionInput: React.FC<SmartComboboxProps> = ({
  label,
  value,
  onChange,
  suggestions,
  placeholder,
  required,
}) => {
  const [open, setOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    const unique = Array.from(new Set(suggestions.filter(Boolean)));
    if (!q) return unique.slice(0, 14);
    return unique.filter((s) => s.toLowerCase().includes(q)).slice(0, 14);
  }, [suggestions, value]);

  return (
    <div className="relative">
      <label className="mb-1 block text-xs font-medium text-slate-700">{label}</label>
      <div className="relative">
        <input
          type="text"
          required={required}
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 160)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-8 text-sm"
        />
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute z-30 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {filtered.map((item) => (
            <button
              key={item}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(item);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-blue-50 hover:text-blue-800"
            >
              <span>{item}</span>
              {item.toLowerCase() === value.trim().toLowerCase() && (
                <CheckCircle2 className="h-3.5 w-3.5 text-blue-700" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

interface DocumentUploadModalProps {
  lang: Language;
  open: boolean;
  settings: AppSettings;
  defaultEntityType?: DocumentRecord['entity_type'];
  defaultEntityId?: number;
  defaultCategory?: string;
  projects: Project[];
  sites: ProjectSite[];
  courtCases: CourtCase[];
  companies: Company[];
  existingDocuments: DocumentRecord[];
  documentSuggestions?: DocumentSuggestion[];
  onClose: () => void;
  onUploaded: () => Promise<void> | void;
}

const SCOPED_DEFAULT_CATEGORIES: Record<DocumentRecord['entity_type'], string[]> = {
  court_case: [
    'Order Copy',
    'RG Copy',
    'Plaint / Arzi',
    'Written Statement (WS)',
    'Petition',
    'Exhibit / Evidence',
    'Certified Copy',
    'Vakalatnama',
    'Legal Notice',
    'FIR / Charge Sheet',
  ],
  project: [
    'PPA Agreement',
    'MoU Agreement',
    'Security Clearance',
    'Site Survey Report',
    'Technical Drawing',
    'BOQ & Cost Estimate',
    'Work Order',
    'Completion Certificate',
    'Invoice / Bill',
  ],
  company: [
    'Trade License',
    'TIN Certificate',
    'Tax Return / Assessment',
    'Monthly VAT Return',
    'Audit Report',
    'Form XII / Schedule X',
    'Board Notice / Resolution',
    'Bank Statement / Solvency',
    'RJSC Certified Copy',
    'MOA / AOA / Incorporation',
  ],
  instant: ['Challan / Receipt', 'Inquiry Note', 'Supporting Copy', 'Bank Pay-Order'],
  general: ['Official Letter / Memo', 'Office Notice', 'Vendor Quotation', 'Invoice / Bill', 'General Document'],
};

const SCOPED_DEFAULT_NAMES: Record<DocumentRecord['entity_type'], string[]> = {
  court_case: ['Order Sheet Copy', 'RG Certified Copy', 'Bail / Time Petition', 'Written Statement', 'Vakalatnama'],
  project: ['Signed PPA Agreement', 'Land / Roof MoU', 'Site Survey Layout', 'Security Clearance Approval', 'BOQ Sheet'],
  company: ['Renewed Trade License', 'Monthly VAT Challan', 'Audited Financial Statement', 'Schedule X Return', 'Tax Assessment Order'],
  instant: ['Desk Inquiry Receipt', 'Pay Order Copy', 'Office Verification Memo'],
  general: ['Office Memo', 'Signed Letter', 'Purchase Invoice'],
};

/**
 * Offline smart filename analyzer: guesses clean English name, compliance/case/project
 * category, and 4-digit validity year straight from the raw filename before AI OCR.
 */
function smartGuessFromFilename(
  rawFilename: string,
  entityType: DocumentRecord['entity_type'],
  fallbackCategory: string
): { docName: string; docCategory: string; validUntilYear: string } {
  const base = rawFilename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const lower = base.toLowerCase();

  let cat = fallbackCategory || SCOPED_DEFAULT_CATEGORIES[entityType]?.[0] || 'General Document';
  const rules: Array<[RegExp, DocumentRecord['entity_type'] | 'any', string]> = [
    [/trade\s*licen[cs]e|\btl\b/, 'company', 'Trade License'],
    [/\be[-\s]?tin\b|\btin\b/, 'company', 'TIN Certificate'],
    [/\bpsr\b|tax\s*return|assessment|acknowledg|return\s*slip/, 'company', 'Tax Return / Assessment'],
    [/\bvat\b|\bmushak\b|\bbin\b|9\.1/, 'company', 'Monthly VAT Return'],
    [/\baudit\b|financial\s*statement|balance\s*sheet/, 'company', 'Audit Report'],
    [/form\s*xii|schedule\s*x|annual\s*return|return\s*of\s*allotment/, 'company', 'Form XII / Schedule X'],
    [/board\s*(?:notice|minute|res)|resolution|\bagm\b|\begm\b/, 'company', 'Board Notice / Resolution'],
    [/solvency|bank\s*statement|account\s*cert/, 'company', 'Bank Statement / Solvency'],
    [/\bmoa\b|\baoa\b|memorandum|articles|incorporat|cert.*inc/, 'company', 'MOA / AOA / Incorporation'],
    [/\brjsc\b|certified\s*copy/, 'company', 'RJSC Certified Copy'],
    [/order\s*sheet|\border\b/, 'court_case', 'Order Copy'],
    [/\brg\b|general\s*register/, 'court_case', 'RG Copy'],
    [/plaint|arzi|ejahar|complaint/, 'court_case', 'Plaint / Arzi'],
    [/written\s*statement|\bws\b/, 'court_case', 'Written Statement (WS)'],
    [/petition|bail|time\s*pet/, 'court_case', 'Petition'],
    [/exhibit|evidence|cheque|dishonour|dishonor/, 'court_case', 'Exhibit / Evidence'],
    [/vakalat|power\s*of\s*attorney/, 'court_case', 'Vakalatnama'],
    [/legal\s*notice|138\s*notice/, 'court_case', 'Legal Notice'],
    [/\bfir\b|charge\s*sheet|final\s*report/, 'court_case', 'FIR / Charge Sheet'],
    [/\bppa\b|power\s*purchase/, 'project', 'PPA Agreement'],
    [/\bmou\b|agreement|contract/, 'project', 'MoU Agreement'],
    [/security\s*clearance|approval|noc/, 'project', 'Security Clearance'],
    [/survey|layout|site\s*report/, 'project', 'Site Survey Report'],
    [/drawing|sld|cad|diagram|design/, 'project', 'Technical Drawing'],
    [/\bboq\b|estimate|costing|budget/, 'project', 'BOQ & Cost Estimate'],
    [/work\s*order|\bwo\b|\bpo\b|purchase\s*order/, 'project', 'Work Order'],
    [/completion|handover|commission/, 'project', 'Completion Certificate'],
    [/invoice|bill|quotation/, 'any', 'Invoice / Bill'],
    [/challan|receipt|pay\s*order/, 'instant', 'Challan / Receipt'],
  ];
  for (const [re, scope, label] of rules) {
    if ((scope === 'any' || scope === entityType) && re.test(lower)) {
      cat = label;
      break;
    }
  }

  // Extract likely validity/fiscal year (e.g., 2025-2026 -> 2026, or standalone 2027)
  let validYear = '';
  const fyMatch = /\b(20[2-3]\d)\s*[-–\/]\s*(20[2-3]\d|\d{2})\b/.exec(base);
  if (fyMatch) {
    validYear = fyMatch[2].length === 2 ? `20${fyMatch[2]}` : fyMatch[2];
  } else {
    const yrMatch = /\b(20[2-3]\d)\b/.exec(base);
    if (yrMatch) validYear = yrMatch[1];
  }

  return {
    docName: base || 'Document',
    docCategory: cat,
    validUntilYear: validYear,
  };
}

function isImageFile(f: File): boolean {
  return f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name);
}

export const DocumentUploadModal: React.FC<DocumentUploadModalProps> = ({
  lang,
  open,
  settings,
  defaultEntityType = 'general',
  defaultEntityId = 0,
  defaultCategory = 'General Document',
  projects,
  sites,
  courtCases,
  companies,
  existingDocuments,
  documentSuggestions = [],
  onClose,
  onUploaded,
}) => {
  const t = useT(lang);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [queue, setQueue] = useState<QueuedFileItem[]>([]);
  const [entityType, setEntityType] = useState<DocumentRecord['entity_type']>(defaultEntityType);
  const [entityId, setEntityId] = useState<number>(defaultEntityId);
  const [siteId, setSiteId] = useState<string>('');
  const [docCategory, setDocCategory] = useState(defaultCategory);
  const [docName, setDocName] = useState('');
  const [docNameBn, setDocNameBn] = useState('');
  const [validUntilYear, setValidUntilYear] = useState('');
  const [validUntilDate, setValidUntilDate] = useState('');
  const [docDate, setDocDate] = useState(todayYmd());
  const [paperTarget, setPaperTarget] = useState<PaperTarget>(settings.defaultPaperTarget);
  const [optMode, setOptMode] = useState<Exclude<OptimizationMode, 'none_fallback'>>(
    settings.defaultOptimizationMode
  );
  const [colorMode, setColorMode] = useState<'original' | 'clean_gray' | 'ink_only_bw'>('original');
  const [confirmOpt, setConfirmOpt] = useState<boolean>(settings.confirmPdfOptimization);
  const [convertScanToPdf, setConvertScanToPdf] = useState<boolean>(true);
  const [replaceDuplicate, setReplaceDuplicate] = useState<boolean>(false);
  const [replacePassword, setReplacePassword] = useState('');
  const [notes, setNotes] = useState('');

  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [ocrScanning, setOcrScanning] = useState(false);
  const [ocrProgressText, setOcrProgressText] = useState('');
  const [ocrPreview, setOcrPreview] = useState<Record<string, any> | null>(null);
  const [ocrMatchedHint, setOcrMatchedHint] = useState<{
    type: DocumentRecord['entity_type'];
    id: number;
    label: string;
  } | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (open) {
      setEntityType(defaultEntityType);
      setEntityId(defaultEntityId);
      const scopedFirst = SCOPED_DEFAULT_CATEGORIES[defaultEntityType]?.[0] || 'General Document';
      setDocCategory(
        defaultCategory && defaultCategory !== 'General Document'
          ? defaultCategory
          : scopedFirst
      );
      setPaperTarget(settings.defaultPaperTarget);
      setOptMode(settings.defaultOptimizationMode);
      setConfirmOpt(settings.confirmPdfOptimization);
      setDocDate(todayYmd());
      setQueue([]);
      setDocName('');
      setDocNameBn('');
      setValidUntilYear('');
      setValidUntilDate('');
      setNotes('');
      setAnalysis(null);
      setOcrPreview(null);
      setOcrMatchedHint(null);
      setOcrProgressText('');
      setUploadProgressText('');
      setError('');
      setSuccessMsg('');
      setReplaceDuplicate(false);
      setReplacePassword('');
    }
  }, [open, defaultEntityType, defaultEntityId, defaultCategory, settings]);

  const docNameSuggestions = useMemo(() => {
    const saved = documentSuggestions
      .filter((s) => s.entity_scope === entityType && s.kind === 'doc_name')
      .map((s) => s.label);
    const pastRaw = existingDocuments
      .filter((d) => d.entity_type === entityType)
      .map((d) => d.raw_name)
      .filter(Boolean);
    const defaults = SCOPED_DEFAULT_NAMES[entityType] || [];
    return Array.from(new Set([...saved, ...pastRaw, ...defaults]));
  }, [documentSuggestions, existingDocuments, entityType]);

  const docCategorySuggestions = useMemo(() => {
    const saved = documentSuggestions
      .filter((s) => s.entity_scope === entityType && s.kind === 'doc_category')
      .map((s) => s.label);
    const pastCats = existingDocuments
      .filter((d) => d.entity_type === entityType)
      .map((d) => d.doc_category)
      .filter(Boolean);
    const defaults = SCOPED_DEFAULT_CATEGORIES[entityType] || [];
    return Array.from(new Set([...saved, ...pastCats, ...defaults]));
  }, [documentSuggestions, existingDocuments, entityType]);

  if (!open) return null;

  const isMultiMode = queue.length > 1;
  const singleFile = queue.length === 1 ? queue[0].file : null;
  const hasAnyImage = queue.some((q) => isImageFile(q.file));

  const getEntityIdentifier = (): string => {
    if (entityType === 'project') {
      const p = projects.find((x) => x.id === entityId);
      if (!p) return 'PRJ';
      // Always use clean Project Short Code (never long PRJ-YYMM-XXX unless title is blank)
      return (p.short_code || '').trim() || deriveProjectShortCode(p.title, p.project_code);
    }
    if (entityType === 'court_case') {
      const c = courtCases.find((x) => x.id === entityId);
      if (!c) return 'CASE';
      return c.case_no || c.thana_case_no || c.ref_no || 'CASE';
    }
    if (entityType === 'company') {
      const co = companies.find((x) => x.id === entityId);
      if (!co) return 'COMP';
      return (co.company_short_code || '').trim() || deriveCompanyInitials(co.name);
    }
    return entityType === 'instant' ? 'INST' : 'GEN';
  };

  const sanitizedIdentifier = formatDocFilenameSegment(getEntityIdentifier(), 32);

  const buildPreviewFilename = (item: {
    file?: File | null;
    docName: string;
    docDate: string;
    validUntilYear: string;
    isImg?: boolean;
  }): string => {
    const rawTitle = item.docName || item.file?.name.replace(/\.[^.]+$/, '') || 'Document';
    const safeName = formatDocFilenameSegment(rawTitle, 60);
    const img = item.isImg ?? (item.file ? isImageFile(item.file) : false);
    const ext =
      item.file && ((img && convertScanToPdf) || item.file.name.toLowerCase().endsWith('.pdf'))
        ? '.pdf'
        : item.file?.name.match(/\.[a-zA-Z0-9]+$/)?.[0] || '.pdf';
    const cleanYr = item.validUntilYear.replace(/[^\d]/g, '');
    const yrSeg = cleanYr.length === 4 ? `_${cleanYr}` : '';
    return `${safeName}_${sanitizedIdentifier}${yrSeg}_${formatDocDateDMY(item.docDate || todayYmd())}${ext}`;
  };

  const singlePreviewFilename = buildPreviewFilename({
    file: singleFile,
    docName: docName || queue[0]?.docName || '',
    docDate,
    validUntilYear,
    isImg: analysis?.isImage,
  });

  const isDuplicate =
    !isMultiMode &&
    singleFile !== null &&
    existingDocuments.some(
      (d) =>
        d.entity_type === entityType &&
        d.entity_id === entityId &&
        d.formatted_filename.toLowerCase() === singlePreviewFilename.toLowerCase()
    );

  const runAnalyze = async (selected: File, targetColorMode: 'original' | 'clean_gray' | 'ink_only_bw') => {
    setAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append('file', selected);
      fd.append('color_mode', targetColorMode);
      const res = await apiRequest<AnalysisResponse>('/api/documents/analyze', {
        method: 'POST',
        formData: fd,
      });
      setAnalysis(res);
    } catch {
      // ignore non-blocking preview error
    } finally {
      setAnalyzing(false);
    }
  };

  const addFilesToQueue = (filesList: FileList | File[]) => {
    const incoming = Array.from(filesList || []);
    if (incoming.length === 0) return;

    setError('');
    setSuccessMsg('');
    const fallbackCat = docCategory.trim() || SCOPED_DEFAULT_CATEGORIES[entityType]?.[0] || 'General Document';
    const today = docDate || todayYmd();

    const newItems: QueuedFileItem[] = incoming.map((f, idx) => {
      const guessed = smartGuessFromFilename(f.name, entityType, fallbackCat);
      return {
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        docName: guessed.docName,
        docNameBn: '',
        docCategory: guessed.docCategory,
        docDate: today,
        validUntilYear: guessed.validUntilYear,
        validUntilDate: '',
        notes: '',
        status: 'ready',
      };
    });

    const combined = [...queue, ...newItems];
    setQueue(combined);

    // Sync single-file form inputs cleanly when 1st file is selected
    if (queue.length === 0 && newItems.length === 1) {
      const first = newItems[0];
      if (!docName.trim()) setDocName(first.docName);
      if (first.docCategory && (!defaultCategory || defaultCategory === 'General Document')) {
        setDocCategory(first.docCategory);
      }
      if (first.validUntilYear && !validUntilYear) setValidUntilYear(first.validUntilYear);
      void runAnalyze(first.file, colorMode);
    } else if (combined.length > 1) {
      // Multi-file mode uses shared batch settings cleanly
      setAnalysis(null);
    }
  };

  const removeQueueItem = (id: string) => {
    const next = queue.filter((q) => q.id !== id);
    setQueue(next);
    if (next.length === 1) {
      setDocName(next[0].docName);
      setDocCategory(next[0].docCategory);
      setValidUntilYear(next[0].validUntilYear);
      void runAnalyze(next[0].file, colorMode);
    } else if (next.length === 0) {
      setAnalysis(null);
      setOcrPreview(null);
      setOcrMatchedHint(null);
    }
  };

  const updateQueueItem = (id: string, patch: Partial<QueuedFileItem>) => {
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const handleColorModeChange = (next: 'original' | 'clean_gray' | 'ink_only_bw') => {
    setColorMode(next);
    if (singleFile) {
      void runAnalyze(singleFile, next);
    }
  };

  const handleAiOcrPrefill = async () => {
    if (queue.length === 0) {
      setError('Select one or more PDF/image files first to run AI Scan.');
      return;
    }
    setOcrScanning(true);
    setError('');
    setOcrProgressText('');

    const scope =
      entityType === 'court_case' || entityType === 'company' || entityType === 'project' ? entityType : 'general';

    try {
      if (queue.length === 1) {
        const target = queue[0];
        const fd = new FormData();
        fd.append('file', target.file);
        fd.append('target_scope', scope);
        const res = await apiRequest<{ extracted: Record<string, any> }>('/api/ai/ocr-extract', {
          method: 'POST',
          formData: fd,
        });
        const ex = res.extracted || {};
        setOcrPreview(ex);
        if (ex.suggestedDocName) setDocName(ex.suggestedDocName);
        if (ex.suggestedDocNameBn) setDocNameBn(ex.suggestedDocNameBn);
        if (ex.suggestedCategory) setDocCategory(ex.suggestedCategory);
        if (ex.docDate) setDocDate(ex.docDate);
        if (ex.validUntilYear) setValidUntilYear(String(ex.validUntilYear));
        if (ex.validUntilDate) setValidUntilDate(String(ex.validUntilDate));
        if (ex.summaryNotes) setNotes(ex.summaryNotes);

        let match: { type: DocumentRecord['entity_type']; id: number; label: string } | null = null;
        if (ex.caseNo || ex.thanaCaseNo) {
          const needle = String(ex.caseNo || ex.thanaCaseNo).toLowerCase().replace(/\s+/g, '');
          const c = courtCases.find(
            (item) =>
              item.case_no.toLowerCase().replace(/\s+/g, '') === needle ||
              (item.thana_case_no && item.thana_case_no.toLowerCase().replace(/\s+/g, '') === needle)
          );
          if (c) match = { type: 'court_case', id: c.id, label: `${c.case_no || c.ref_no} — ${c.case_name}` };
        }
        if (!match && (ex.etin || ex.bin || ex.registrationNo || ex.companyName)) {
          const co = companies.find(
            (item) =>
              (ex.etin && item.etin && item.etin.replace(/\D/g, '') === String(ex.etin).replace(/\D/g, '')) ||
              (ex.bin && item.bin && item.bin.replace(/\D/g, '') === String(ex.bin).replace(/\D/g, '')) ||
              (ex.registrationNo && item.registration_no && item.registration_no.toLowerCase() === String(ex.registrationNo).toLowerCase()) ||
              (ex.companyName && item.name.toLowerCase() === String(ex.companyName).toLowerCase())
          );
          if (co) match = { type: 'company', id: co.id, label: `[${co.company_short_code || co.company_code}] ${co.name}` };
        }
        setOcrMatchedHint(match);
      } else {
        // Batch AI auto-classify every queued PDF/image sequentially
        for (let i = 0; i < queue.length; i++) {
          const item = queue[i];
          const isReadable = item.file.name.toLowerCase().endsWith('.pdf') || isImageFile(item.file);
          if (!isReadable) continue;
          setOcrProgressText(`AI reading ${i + 1} of ${queue.length}: ${item.file.name}`);
          updateQueueItem(item.id, { status: 'ocr_busy', errorMsg: undefined });
          try {
            const fd = new FormData();
            fd.append('file', item.file);
            fd.append('target_scope', scope);
            const res = await apiRequest<{ extracted: Record<string, any> }>('/api/ai/ocr-extract', {
              method: 'POST',
              formData: fd,
            });
            const ex = res.extracted || {};
            updateQueueItem(item.id, {
              status: 'ocr_done',
              docName: ex.suggestedDocName || item.docName,
              docNameBn: ex.suggestedDocNameBn || item.docNameBn,
              docCategory: ex.suggestedCategory || item.docCategory,
              docDate: ex.docDate || item.docDate,
              validUntilYear: ex.validUntilYear ? String(ex.validUntilYear) : item.validUntilYear,
              validUntilDate: ex.validUntilDate ? String(ex.validUntilDate) : item.validUntilDate,
              notes: ex.summaryNotes || item.notes,
            });
          } catch (ocrErr) {
            updateQueueItem(item.id, {
              status: 'ready',
              errorMsg: ocrErr instanceof Error ? ocrErr.message : 'AI read skipped',
            });
          }
        }
        setOcrProgressText('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI OCR scan failed.');
    } finally {
      setOcrScanning(false);
      setOcrProgressText('');
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (queue.length === 0) {
      setError('Please choose at least one file to upload.');
      return;
    }

    if (!isMultiMode) {
      if (!docName.trim()) {
        setError('Document Name is required.');
        return;
      }
      if (isDuplicate && replaceDuplicate && !replacePassword.trim()) {
        setError('Master Password is required to overwrite the duplicate file.');
        return;
      }
    }

    setUploading(true);
    setError('');
    setSuccessMsg('');
    let uploadedCount = 0;
    const remaining: QueuedFileItem[] = [];

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      const itemName = isMultiMode ? item.docName.trim() || item.file.name.replace(/\.[^.]+$/, '') : docName.trim();
      const itemCategory = isMultiMode ? item.docCategory.trim() || docCategory.trim() || 'General Document' : docCategory.trim() || 'General Document';
      const itemDate = isMultiMode ? item.docDate || docDate : docDate;
      const itemYear = (isMultiMode ? item.validUntilYear : validUntilYear).replace(/[^\d]/g, '').slice(0, 4);
      const itemExpDate = isMultiMode ? item.validUntilDate : validUntilDate;
      const itemNotes = isMultiMode ? item.notes.trim() : notes.trim();
      const itemBn = isMultiMode ? item.docNameBn.trim() : docNameBn.trim();

      setUploadProgressText(
        queue.length > 1 ? `Uploading ${i + 1} of ${queue.length}: ${item.file.name}` : 'Optimizing & saving...'
      );
      updateQueueItem(item.id, { status: 'uploading', errorMsg: undefined });

      try {
        const fd = new FormData();
        fd.append('file', item.file);
        fd.append('entity_type', entityType);
        fd.append('entity_id', String(entityId));
        if (siteId) fd.append('site_id', siteId);
        fd.append('doc_category', itemCategory);
        fd.append('document_name', itemName);
        if (itemBn) fd.append('doc_name_bn', itemBn);
        if (itemYear) fd.append('valid_until_year', itemYear);
        if (itemExpDate) fd.append('valid_until_date', itemExpDate);
        fd.append('doc_date', itemDate);
        fd.append('paper_target', paperTarget);
        fd.append('optimization_mode', optMode);
        fd.append('color_mode', colorMode);
        fd.append('convert_image_to_pdf', String(Boolean(isImageFile(item.file) && convertScanToPdf)));
        fd.append('replace_duplicate', String(!isMultiMode && isDuplicate && replaceDuplicate));
        if (!isMultiMode && replacePassword) fd.append('password', replacePassword);
        fd.append('notes', itemNotes);

        await apiRequest('/api/documents/upload', { method: 'POST', formData: fd });
        uploadedCount += 1;
        updateQueueItem(item.id, { status: 'saved' });
      } catch (err) {
        remaining.push({
          ...item,
          status: 'error',
          errorMsg: err instanceof Error ? err.message : 'Upload failed',
        });
      }
    }

    setUploading(false);
    setUploadProgressText('');

    if (uploadedCount > 0) {
      await onUploaded();
    }

    if (remaining.length === 0) {
      onClose();
    } else {
      setQueue(remaining);
      setError(
        uploadedCount > 0
          ? `Uploaded ${uploadedCount} file(s). ${remaining.length} failed — please review and retry.`
          : remaining[0].errorMsg || 'Upload failed'
      );
    }
  };

  const projectSites = entityType === 'project' ? sites.filter((s) => s.project_id === entityId) : [];

  return (
    <SafeModalBackdrop open={open} onClose={onClose} disabled={uploading}>
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileUp className="h-5 w-5 text-blue-700" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">{t.documents.uploadDoc}</h3>
              <p className="text-[11px] text-slate-500">
                {lang === 'bn'
                  ? 'একসাথে ১টি বা একাধিক ফাইল সিলেক্ট / ড্র্যাগ করে আপলোড করুন (প্রজেক্ট, মামলা ও কোম্পানি কমপ্লায়েন্স)'
                  : 'Select or drag-and-drop 1 or multiple files at once for Projects, Court Cases & Company Compliance'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleUpload} className="space-y-4 p-6 pt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Module / Folder</label>
              <select
                value={entityType}
                onChange={(e) => {
                  const nextType = e.target.value as DocumentRecord['entity_type'];
                  setEntityType(nextType);
                  setEntityId(0);
                  setSiteId('');
                  const nextCat = SCOPED_DEFAULT_CATEGORIES[nextType]?.[0] || 'General Document';
                  setDocCategory(nextCat);
                  setQueue((prev) =>
                    prev.map((q) => {
                      const g = smartGuessFromFilename(q.file.name, nextType, nextCat);
                      return { ...q, docCategory: g.docCategory };
                    })
                  );
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="project">Project</option>
                <option value="court_case">Court Case</option>
                <option value="company">Our Company Compliance</option>
                <option value="instant">Instant Task</option>
                <option value="general">General Office</option>
              </select>
            </div>

            {entityType !== 'general' && entityType !== 'instant' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Select Record</label>
                <select
                  value={entityId}
                  onChange={(e) => {
                    setEntityId(Number(e.target.value));
                    setSiteId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value={0}>-- Choose --</option>
                  {entityType === 'project' &&
                    projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{(p.short_code || '').trim() || deriveProjectShortCode(p.title, p.project_code)}] {p.title}
                      </option>
                    ))}
                  {entityType === 'court_case' &&
                    courtCases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.case_no || c.thana_case_no || c.ref_no} ({c.ref_no}) — {c.case_name}
                      </option>
                    ))}
                  {entityType === 'company' &&
                    companies.map((co) => (
                      <option key={co.id} value={co.id}>
                        [{(co.company_short_code || '').trim() || deriveCompanyInitials(co.name)}] {co.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          {projectSites.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Site Scope (Master PPA/MoU stay at Project Level)
              </label>
              <select
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Project Level (Shared: PPA / MoU / Master Agreement)</option>
                {projectSites.map((s) => (
                  <option key={s.id} value={s.id}>
                    Site: {s.site_code} — {s.site_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Multi-file Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files?.length) {
                addFilesToQueue(e.dataTransfer.files);
              }
            }}
            className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
              dragActive ? 'border-blue-600 bg-blue-50' : 'border-slate-300 bg-slate-50/70 hover:border-blue-400'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx"
              onChange={(e) => {
                if (e.target.files?.length) {
                  addFilesToQueue(e.target.files);
                }
                e.target.value = '';
              }}
              className="hidden"
            />
            <div className="flex flex-wrap items-center justify-center gap-3">
              <UploadCloud className="h-6 w-6 text-blue-700 shrink-0" />
              <div className="text-left">
                <div className="text-xs font-semibold text-slate-900">
                  {queue.length === 0
                    ? lang === 'bn'
                      ? 'এখানে একাধিক ফাইল ড্র্যাগ করে ছেড়ে দিন অথবা ব্রাউজ করুন'
                      : 'Drag & drop 1 or multiple files here, or browse'
                    : lang === 'bn'
                      ? `${queue.length}টি ফাইল বাছাইকৃত — আরও যোগ করতে ক্লিক করুন`
                      : `${queue.length} file(s) queued — add more or drop here`}
                </div>
                <div className="text-[11px] text-slate-500">
                  PDF, JPG, PNG, WebP, DOCX, XLSX · Filename auto-detects Category &amp; Year
                </div>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
              >
                {queue.length === 0 ? 'Choose File(s)' : '+ Add More Files'}
              </button>
              {queue.length > 0 && (
                <button
                  type="button"
                  disabled={ocrScanning}
                  onClick={handleAiOcrPrefill}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
                >
                  {ocrScanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSearch className="h-3.5 w-3.5" />}
                  {ocrScanning
                    ? ocrProgressText || 'Scanning...'
                    : queue.length > 1
                      ? `AI Auto-Read All (${queue.length})`
                      : 'AI Scan Name & Notes'}
                </button>
              )}
            </div>
          </div>

          {/* Single-File Detail Form (keeps exact rich preview + OCR match hint) */}
          {!isMultiMode && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <SmartSuggestionInput
                    label={`${t.documents.docName} — Primary English *`}
                    value={docName}
                    onChange={setDocName}
                    suggestions={docNameSuggestions}
                    placeholder="English name (auto-translated if scanned doc is Bangla)"
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">{t.common.date}</label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <SmartSuggestionInput
                  label="Category"
                  value={docCategory}
                  onChange={setDocCategory}
                  suggestions={docCategorySuggestions}
                  placeholder="e.g., Trade License"
                />
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Valid Until Year (Optional)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={validUntilYear}
                    onChange={(e) =>
                      setValidUntilYear(
                        e.target.value
                          .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
                          .replace(/[^\d]/g, '')
                          .slice(0, 4)
                      )
                    }
                    placeholder="e.g. 2027"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Expiry Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={validUntilDate}
                    onChange={(e) => {
                      setValidUntilDate(e.target.value);
                      if (e.target.value && !validUntilYear) {
                        setValidUntilYear(e.target.value.slice(0, 4));
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">বাংলা নাম (Optional)</label>
                  <input
                    type="text"
                    value={docNameBn}
                    onChange={(e) => setDocNameBn(e.target.value)}
                    placeholder="ঐচ্ছিক — বাংলায় নাম"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Notes (Optional)</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Any remarks, challan no., or reference..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {ocrPreview && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-indigo-950">AI Scan Extracted &amp; Prefilled</span>
                    {ocrMatchedHint && (entityType !== ocrMatchedHint.type || entityId !== ocrMatchedHint.id) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEntityType(ocrMatchedHint.type);
                          setEntityId(ocrMatchedHint.id);
                        }}
                        className="rounded bg-indigo-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-800"
                      >
                        Link to Match: {ocrMatchedHint.label}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-indigo-900">
                    {ocrPreview.validUntilYear && <span>Valid Until: <strong>{ocrPreview.validUntilYear}</strong></span>}
                    {ocrPreview.caseNo && <span>Case: <strong>{ocrPreview.caseNo}</strong></span>}
                    {ocrPreview.companyName && <span>Company: <strong>{ocrPreview.companyName}</strong></span>}
                    {ocrPreview.etin && <span>eTIN: <strong>{ocrPreview.etin}</strong></span>}
                    {ocrPreview.bin && <span>BIN: <strong>{ocrPreview.bin}</strong></span>}
                    {ocrPreview.tradeLicenseNo && <span>Trade Lic: <strong>{ocrPreview.tradeLicenseNo}</strong></span>}
                  </div>
                </div>
              )}

              {singleFile && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-700">Auto-Formatted Filename:</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular font-semibold text-slate-900">{singlePreviewFilename}</span>
                      <button
                        type="button"
                        onClick={() => removeQueueItem(queue[0].id)}
                        className="text-slate-400 hover:text-red-600"
                        title="Remove file"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {isDuplicate && (
                    <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-amber-900">
                      <p className="font-medium">Duplicate filename detected in this folder.</p>
                      <label className="mt-1.5 flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={replaceDuplicate}
                          onChange={(e) => setReplaceDuplicate(e.target.checked)}
                          className="h-4 w-4"
                        />
                        <span>Replace existing file (requires Master Password). Leave unchecked to save as new version.</span>
                      </label>
                      {replaceDuplicate && (
                        <input
                          type="password"
                          value={replacePassword}
                          onChange={(e) => setReplacePassword(e.target.value)}
                          placeholder="Enter Master Password to overwrite"
                          className="mt-2 w-full rounded border border-amber-400 bg-white px-2.5 py-1.5 text-xs"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Multi-File Queue Editor */}
          {isMultiMode && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
                <span className="font-semibold text-slate-800">
                  {lang === 'bn'
                    ? `আপলোড কিউ (${queue.length}টি ফাইল) — নাম/ক্যাটাগরি মিলিয়ে নিন`
                    : `Batch Queue (${queue.length} files) — auto-named with ${sanitizedIdentifier}`}
                </span>
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="text-[11px] font-medium text-red-600 hover:underline"
                >
                  Clear All
                </button>
              </div>
              <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                {queue.map((item, idx) => {
                  const preview = buildPreviewFilename({
                    file: item.file,
                    docName: item.docName,
                    docDate: item.docDate,
                    validUntilYear: item.validUntilYear,
                  });
                  return (
                    <div key={item.id} className="p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono-tabular text-[11px] font-semibold text-slate-400">#{idx + 1}</span>
                          <span className="truncate font-medium text-slate-800 max-w-[260px]" title={item.file.name}>
                            {item.file.name}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-slate-500">
                            {formatBytes(item.file.size)}
                          </span>
                          {item.status === 'ocr_busy' && (
                            <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              <Loader2 className="h-3 w-3 animate-spin" /> AI Reading...
                            </span>
                          )}
                          {item.status === 'ocr_done' && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              AI Filled ✓
                            </span>
                          )}
                          {item.status === 'uploading' && (
                            <span className="inline-flex items-center gap-1 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                              <Loader2 className="h-3 w-3 animate-spin" /> Saving...
                            </span>
                          )}
                          {item.status === 'saved' && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Saved ✓
                            </span>
                          )}
                          {item.status === 'error' && (
                            <span className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                              <AlertCircle className="h-3 w-3" /> {item.errorMsg || 'Failed'}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => removeQueueItem(item.id)}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Remove from queue"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <input
                          type="text"
                          value={item.docName}
                          onChange={(e) => updateQueueItem(item.id, { docName: e.target.value })}
                          placeholder="Document Name (EN) *"
                          className="sm:col-span-5 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                        <select
                          value={docCategorySuggestions.includes(item.docCategory) ? item.docCategory : '__custom__'}
                          onChange={(e) => {
                            if (e.target.value !== '__custom__') {
                              updateQueueItem(item.id, { docCategory: e.target.value });
                            }
                          }}
                          className="sm:col-span-3 rounded border border-slate-300 px-2 py-1 text-xs"
                        >
                          {docCategorySuggestions.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                          {!docCategorySuggestions.includes(item.docCategory) && (
                            <option value="__custom__">{item.docCategory}</option>
                          )}
                        </select>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          value={item.validUntilYear}
                          onChange={(e) =>
                            updateQueueItem(item.id, {
                              validUntilYear: e.target.value
                                .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
                                .replace(/[^\d]/g, '')
                                .slice(0, 4),
                            })
                          }
                          placeholder="Year"
                          className="sm:col-span-2 rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                        />
                        <input
                          type="date"
                          value={item.docDate}
                          onChange={(e) => updateQueueItem(item.id, { docDate: e.target.value })}
                          className="sm:col-span-2 rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                        />
                      </div>
                      <div className="truncate font-mono-tabular text-[10px] text-slate-500">
                        → {preview}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Smart PDF Size Optimizer & Print-Clarity Engine (Shared for Single & Batch) */}
          <div className="rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-blue-700" />
                <span className="text-sm font-semibold text-slate-900">
                  Smart PDF Size Optimizer (A4 &amp; Legal Ready)
                  {isMultiMode ? ` — Applied to all ${queue.length} files` : ''}
                </span>
              </div>
              {!isMultiMode && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={confirmOpt}
                    onChange={(e) => setConfirmOpt(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>{t.documents.confirmBeforeSave}</span>
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">{t.documents.paperTarget}</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['A4', 'Legal', 'Original'] as PaperTarget[]).map((pt) => (
                    <button
                      key={pt}
                      type="button"
                      onClick={() => setPaperTarget(pt)}
                      className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                        paperTarget === pt
                          ? 'border-blue-700 bg-blue-50 text-blue-800'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {pt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">{t.documents.optMode}</label>
                <select
                  value={optMode}
                  onChange={(e) => setOptMode(e.target.value as Exclude<OptimizationMode, 'none_fallback'>)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="print_safe_crisp">{t.documents.printSafeCrisp}</option>
                  <option value="balanced_compact">{t.documents.balancedCompact}</option>
                  <option value="high_compression">{t.documents.highCompression}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {lang === 'bn'
                  ? 'পেজ ব্যাকগ্রাউন্ড ও কালি মোড (সাদা কাগজে প্রিন্টের জন্য)'
                  : 'Background / Ink Mode (for White Paper Print)'}
              </label>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {(
                  [
                    {
                      key: 'original',
                      label: lang === 'bn' ? 'রঙিন রাখুন' : 'Keep Color',
                      sub: lang === 'bn' ? 'NID, স্ট্যাম্প, ছবি' : 'NID, seals, photos',
                    },
                    {
                      key: 'clean_gray',
                      label: lang === 'bn' ? 'সাদা ব্যাকগ্রাউন্ড (Gray)' : 'Clean White BG',
                      sub: lang === 'bn' ? 'ধূসর দাগ বাদ, লেখা ক্লিয়ার' : 'Removes gray shadows',
                    },
                    {
                      key: 'ink_only_bw',
                      label: lang === 'bn' ? 'শুধু লেখা / B&W (সবচেয়ে ছোট)' : 'Ink-Only B&W',
                      sub: lang === 'bn' ? '০% ব্যাকগ্রাউন্ড ডেটা, ~10-40KB' : '0% BG data, tiny size',
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => handleColorModeChange(opt.key)}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      colorMode === opt.key
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[10px] opacity-75">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            {hasAnyImage && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={convertScanToPdf}
                  onChange={(e) => setConvertScanToPdf(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>{t.documents.convertScanToPdf}</span>
              </label>
            )}

            {analyzing && <p className="text-xs text-slate-500">Analyzing file size and print clarity...</p>}

            {!isMultiMode && analysis && confirmOpt && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-800">
                  <span>
                    Original: <span className="font-mono-tabular">{formatBytes(analysis.originalSizeBytes)}</span>
                    {analysis.pageCount > 0 && ` · ${analysis.pageCount} page(s)`}
                  </span>
                  <span className="text-blue-800">
                    Target: {paperTarget} ·{' '}
                    {analysis.engine === 'ghostscript'
                      ? 'Ghostscript High-Clarity Engine (Offline)'
                      : 'Basic pdf-lib Engine'}
                  </span>
                </div>
                {analysis.warning && <p className="mt-1.5 text-amber-800">{analysis.warning}</p>}
                {analysis.canOptimize && (
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(
                      [
                        ['print_safe_crisp', t.documents.printSafeCrisp, analysis.estimatedSizes.print_safe_crisp],
                        ['balanced_compact', t.documents.balancedCompact, analysis.estimatedSizes.balanced_compact],
                        ['high_compression', t.documents.highCompression, analysis.estimatedSizes.high_compression],
                      ] as const
                    ).map(([key, label, estBytes]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setOptMode(key)}
                        className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          optMode === key
                            ? 'border-blue-700 bg-white text-blue-900 shadow-xs'
                            : 'border-blue-200 bg-blue-50/30 text-slate-700 hover:bg-white'
                        }`}
                      >
                        <div className="text-[11px] font-semibold">{label}</div>
                        <div className="font-mono-tabular text-xs font-bold text-emerald-700">
                          ~{formatBytes(estBytes)}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {uploadProgressText && (
            <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>{uploadProgressText}</span>
            </div>
          )}
          {successMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
              {successMsg}
            </div>
          )}
          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              disabled={uploading}
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={uploading || queue.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {uploading
                ? 'Saving...'
                : queue.length > 1
                  ? lang === 'bn'
                    ? `সবগুলো আপলোড করুন (${queue.length}টি)`
                    : `Upload All (${queue.length} Files)`
                  : t.common.save}
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};
