import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileSearch,
  FolderKanban,
  Loader2,
  Plus,
  Scale,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { todayYmd } from '../lib/dateUtils';
import {
  detectCompanyType,
  matchCaseIntelligently,
  matchCompanyIntelligently,
  matchProjectIntelligently,
  normalizeAsciiDigits,
  normalizeDigitsOnly,
  normalizeIdToken,
  type SmartMatchResult,
} from '../lib/docHelpers';
import type { Company, CourtCase, DocumentRecord, Project } from '../types/office';

type OwnershipType = 'own' | 'others';

interface BatchOcrItem {
  localId: string;
  file: File;
  status: 'pending' | 'scanning' | 'ready' | 'saving' | 'saved' | 'error';
  error?: string;
  ownership: OwnershipType;
  scope: 'company' | 'court_case' | 'project' | 'general';
  saveMode: 'new' | 'existing';
  matchedEntityId: number;
  detectedLanguage: 'en' | 'bn' | 'mixed';
  docNameEn: string;
  docNameBn: string;
  docCategory: string;
  docDate: string;
  validUntilYear: string;
  validUntilDate: string;
  // Company fields
  companyNameEn: string;
  companyNameBn: string;
  companyType: 'limited' | 'proprietorship';
  registrationNo: string;
  incorporationDate: string;
  etin: string;
  bin: string;
  tradeLicenseNo: string;
  // Court Case fields
  caseStage: 'upcoming' | 'in_progress';
  caseNo: string;
  courtNo: string;
  courtLevel: string;
  thanaName: string;
  thanaCaseNo: string;
  thanaCaseDate: string;
  caseName: string;
  badi: string;
  bibadi: string;
  counsel: string;
  sectionAct: string;
  sectionCode: string;
  nextHearingDate: string;
  // Project fields (used for Others / Client Compliance too!)
  projectTitleEn: string;
  clientNameEn: string;
  projectCategory: string;
  // Optional Fee capture
  recordFee: boolean;
  feeAmount: string;
  feeType: string;
  challanRef: string;
  paymentDate: string;
  summaryNotes: string;
  matchResult?: SmartMatchResult;
  matchConfirmed?: boolean;
  savedEntityId?: number;
  savedEntityType?: 'company' | 'court_case' | 'project' | 'general';
}

interface OcrBatchPanelProps {
  documents: DocumentRecord[];
  companies: Company[];
  courtCases: CourtCase[];
  projects: Project[];
  onSaved?: () => Promise<void> | void;
  onOpenCase?: (id: number) => void;
  onOpenProject?: (id: number) => void;
  onOpenCompany?: (id: number) => void;
  onCloseDrawer: () => void;
}

export const OcrBatchPanel: React.FC<OcrBatchPanelProps> = ({
  companies,
  courtCases,
  projects,
  onSaved,
  onOpenCase,
  onOpenProject,
  onOpenCompany,
  onCloseDrawer,
}) => {
  const [defaultOwnership, setDefaultOwnership] = useState<OwnershipType>('own');
  const [defaultScope, setDefaultScope] = useState<'company' | 'court_case' | 'project' | 'general'>('company');
  const [items, setItems] = useState<BatchOcrItem[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [batchSummary, setBatchSummary] = useState('');

  const evaluateMatch = (
    scope: 'company' | 'court_case' | 'project' | 'general',
    ex: {
      companyName?: string;
      companyNameBn?: string;
      etin?: string;
      bin?: string;
      tradeLicenseNo?: string;
      registrationNo?: string;
      caseNo?: string;
      thanaCaseNo?: string;
      caseName?: string;
      projectTitle?: string;
      clientName?: string;
    }
  ): SmartMatchResult | undefined => {
    if (scope === 'company') return matchCompanyIntelligently(ex, companies);
    if (scope === 'court_case') return matchCaseIntelligently(ex, courtCases);
    if (scope === 'project') return matchProjectIntelligently(ex, projects);
    return undefined;
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setGlobalError('');
    setBatchSummary('');
    const newItems: BatchOcrItem[] = Array.from(fileList).map((file, idx) => ({
      localId: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      file,
      status: 'pending',
      ownership: defaultOwnership,
      scope: defaultOwnership === 'others' && defaultScope === 'company' ? 'project' : defaultScope,
      saveMode: 'new',
      matchedEntityId: 0,
      detectedLanguage: 'en',
      docNameEn: file.name.replace(/\.[^.]+$/, ''),
      docNameBn: '',
      docCategory: defaultScope === 'company' ? 'Trade License' : 'General Document',
      docDate: todayYmd(),
      validUntilYear: '',
      validUntilDate: '',
      companyNameEn: '',
      companyNameBn: '',
      companyType: 'limited',
      registrationNo: '',
      incorporationDate: '',
      etin: '',
      bin: '',
      tradeLicenseNo: '',
      caseStage: 'upcoming',
      caseNo: '',
      courtNo: '',
      courtLevel: 'cmm',
      thanaName: '',
      thanaCaseNo: '',
      thanaCaseDate: '',
      caseName: '',
      badi: '',
      bibadi: '',
      counsel: '',
      sectionAct: 'Penal Code 1860',
      sectionCode: '',
      nextHearingDate: '',
      projectTitleEn: '',
      clientNameEn: '',
      projectCategory: defaultOwnership === 'others' ? 'Compliance (Client)' : 'General Project',
      recordFee: false,
      feeAmount: '',
      feeType: 'other',
      challanRef: '',
      paymentDate: '',
      summaryNotes: '',
    }));
    setItems((prev) => [...prev, ...newItems]);
  };

  const updateItem = (localId: string, patch: Partial<BatchOcrItem>) => {
    setItems((prev) => prev.map((it) => (it.localId === localId ? { ...it, ...patch } : it)));
  };

  const removeItem = (localId: string) => {
    setItems((prev) => prev.filter((it) => it.localId !== localId));
  };

  const handleScanAll = async () => {
    const toScan = items.filter((it) => it.status === 'pending' || it.status === 'error');
    if (toScan.length === 0) return;
    setBatchBusy(true);
    setGlobalError('');
    setBatchSummary('');

    for (const item of toScan) {
      updateItem(item.localId, { status: 'scanning', error: '' });
      try {
        const fd = new FormData();
        fd.append('file', item.file);
        fd.append(
          'target_scope',
          item.ownership === 'others' && item.scope === 'project' ? 'company' : item.scope
        );
        const res = await apiRequest<{ extracted: any }>('/api/ai/ocr-extract', {
          method: 'POST',
          formData: fd,
        });
        const ex = res.extracted || {};

        const isOthersCompanyDoc = item.ownership === 'others' && (item.scope === 'company' || item.scope === 'project');
        const effectiveScope = isOthersCompanyDoc ? 'project' : item.scope;

        const badi = Array.isArray(ex.badiNames) ? ex.badiNames.filter(Boolean).join(', ') : '';
        const bibadi = Array.isArray(ex.bibadiNames) ? ex.bibadiNames.filter(Boolean).join(', ') : '';
        const feeAmt = Number(ex.feeAmountBdt || 0);

        const matchResult = evaluateMatch(effectiveScope, ex);
        let saveMode: 'new' | 'existing' = 'new';
        let matchedEntityId = 0;
        let matchConfirmed = true;

        if (matchResult?.status === 'exact' && matchResult.bestId > 0) {
          saveMode = 'existing';
          matchedEntityId = matchResult.bestId;
          matchConfirmed = true;
        } else if (matchResult?.status === 'conflict' || matchResult?.status === 'ambiguous') {
          saveMode = 'existing';
          matchedEntityId = 0;
          matchConfirmed = false;
        }

        updateItem(item.localId, {
          status: 'ready',
          scope: effectiveScope,
          saveMode,
          matchedEntityId,
          matchResult,
          matchConfirmed,
          detectedLanguage: ex.detectedLanguage || 'en',
          docNameEn: ex.suggestedDocName || item.file.name.replace(/\.[^.]+$/, ''),
          docNameBn: ex.suggestedDocNameBn || '',
          docCategory: ex.suggestedCategory || item.docCategory,
          docDate: ex.docDate || todayYmd(),
          validUntilYear: ex.validUntilYear || '',
          validUntilDate: ex.validUntilDate || '',
          companyNameEn: ex.companyName || '',
          companyNameBn: ex.companyNameBn || '',
          companyType: detectCompanyType(ex.companyName, ex.companyNameBn, ex.registrationNo, ex.companyType),
          registrationNo: ex.registrationNo || '',
          incorporationDate: ex.incorporationDate || '',
          etin: ex.etin || '',
          bin: ex.bin || '',
          tradeLicenseNo: ex.tradeLicenseNo || '',
          caseNo: ex.caseNo || ex.thanaCaseNo || '',
          courtNo: ex.courtNo || (ex.thanaName ? `${ex.thanaName} Thana` : ''),
          courtLevel: ex.courtLevel || 'cmm',
          thanaName: ex.thanaName || '',
          thanaCaseNo: ex.thanaCaseNo || '',
          thanaCaseDate: ex.thanaCaseDate || '',
          badi,
          bibadi,
          caseName: badi && bibadi ? `${badi} vs ${bibadi}` : ex.suggestedDocName || '',
          nextHearingDate: ex.nextHearingDate || '',
          sectionAct: ex.legalSections?.[0]?.act || 'Penal Code 1860',
          sectionCode: ex.legalSections?.[0]?.section || '',
          caseStage: ex.caseNo || ex.thanaCaseNo ? 'in_progress' : 'upcoming',
          projectTitleEn:
            ex.projectTitle ||
            (isOthersCompanyDoc && ex.companyName
              ? `${ex.companyName} — Compliance`
              : ex.suggestedDocName || ''),
          clientNameEn: ex.clientName || ex.companyName || '',
          projectCategory: isOthersCompanyDoc ? 'Compliance (Client)' : 'General Project',
          recordFee: feeAmt > 0,
          feeAmount: feeAmt > 0 ? String(feeAmt) : '',
          feeType: ex.feeType || 'other',
          challanRef: ex.challanRef || '',
          paymentDate: ex.paymentDate || '',
          summaryNotes: ex.summaryNotes || '',
        });
      } catch (err) {
        updateItem(item.localId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Scan failed',
        });
      }
    }

    setBatchBusy(false);
  };

  const uploadBatchFile = async (
    item: BatchOcrItem,
    entityType: 'company' | 'court_case' | 'project' | 'general',
    entityId: number
  ) => {
    const fd = new FormData();
    fd.append('file', item.file);
    fd.append('entity_type', entityType);
    fd.append('entity_id', String(entityId));
    fd.append('doc_category', item.docCategory.trim() || 'General Document');
    fd.append('document_name', item.docNameEn.trim() || item.file.name.replace(/\.[^.]+$/, ''));
    if (item.docNameBn.trim()) fd.append('doc_name_bn', item.docNameBn.trim());
    if (item.validUntilYear.trim()) fd.append('valid_until_year', normalizeAsciiDigits(item.validUntilYear).replace(/[^\d]/g, '').slice(0, 4));
    if (item.validUntilDate) fd.append('valid_until_date', item.validUntilDate);
    fd.append('doc_date', item.docDate || todayYmd());
    fd.append('paper_target', 'A4');
    fd.append('optimization_mode', 'print_safe_crisp');
    fd.append('convert_image_to_pdf', String(item.file.type.startsWith('image/')));
    fd.append('notes', item.summaryNotes || '');
    return apiRequest<{ id: number; archivedOlderCount?: number }>('/api/documents/upload', {
      method: 'POST',
      formData: fd,
    });
  };

  const handleSaveAllReady = async () => {
    const readyItems = items.filter((it) => it.status === 'ready');
    if (readyItems.length === 0) return;
    setSavingAll(true);
    setGlobalError('');
    setBatchSummary('');

    // Group-cache newly created companies/projects inside THIS batch by ALL unique IDs (eTIN, BIN, Trade Lic, RJSC Reg, Name)
    const createdCompaniesList: Array<{
      id: number;
      etin: string;
      bin: string;
      tl: string;
      reg: string;
      name: string;
    }> = [];
    const createdProjectMap = new Map<string, number>();
    let savedDocs = 0;
    let createdCompanies = 0;
    let createdProjects = 0;
    let createdCases = 0;
    let archivedOlderTotal = 0;

    for (const item of readyItems) {
      updateItem(item.localId, { status: 'saving', error: '' });
      try {
        if (
          item.matchResult &&
          (item.matchResult.status === 'conflict' || item.matchResult.status === 'ambiguous') &&
          !item.matchConfirmed
        ) {
          throw new Error('Please confirm the match decision above (choose an existing record or click Create New).');
        }

        let targetEntityId = item.matchedEntityId;
        const effectiveScope: 'company' | 'court_case' | 'project' | 'general' =
          item.ownership === 'others' && item.scope === 'company' ? 'project' : item.scope;

        if (effectiveScope === 'general') {
          targetEntityId = 0;
        } else if (item.saveMode === 'existing') {
          if (!targetEntityId) throw new Error('Select an existing record or switch to Create New.');
        } else if (effectiveScope === 'company') {
          const coName = item.companyNameEn.trim();
          if (!coName) throw new Error('Company Name (English) is required.');
          const cEtin = normalizeDigitsOnly(item.etin);
          const cBin = normalizeDigitsOnly(item.bin);
          const cTl = normalizeIdToken(item.tradeLicenseNo);
          const cReg = normalizeIdToken(item.registrationNo);
          const cName = coName.toLowerCase();

          const batchMatch = createdCompaniesList.find(
            (x) =>
              (cEtin.length >= 6 && x.etin === cEtin) ||
              (cBin.length >= 6 && x.bin === cBin) ||
              (cTl.length >= 4 && x.tl === cTl) ||
              (cReg.length >= 4 && x.reg === cReg) ||
              (cName && x.name === cName)
          );
          if (batchMatch) {
            targetEntityId = batchMatch.id;
          } else {
            const created = await apiRequest<{ id: number }>('/api/companies', {
              method: 'POST',
              body: {
                name: coName,
                name_bn: item.companyNameBn.trim(),
                company_type: item.companyType,
                registration_no: normalizeAsciiDigits(item.registrationNo),
                incorporation_date: item.incorporationDate,
                etin: normalizeAsciiDigits(item.etin),
                bin: normalizeAsciiDigits(item.bin),
                trade_license_no: normalizeAsciiDigits(item.tradeLicenseNo),
                notes: item.summaryNotes,
              },
            });
            targetEntityId = created.id;
            createdCompaniesList.push({ id: targetEntityId, etin: cEtin, bin: cBin, tl: cTl, reg: cReg, name: cName });
            createdCompanies++;
          }
        } else if (effectiveScope === 'project') {
          const clientName = (item.clientNameEn || item.companyNameEn).trim();
          const projTitle = (item.projectTitleEn || `${clientName} — Compliance` || item.docNameEn).trim();
          if (!projTitle || !clientName) throw new Error('Project Title & Client Name (English) are required.');
          const idTag = [
            item.etin ? `eTIN: ${normalizeAsciiDigits(item.etin)}` : '',
            item.bin ? `BIN: ${normalizeAsciiDigits(item.bin)}` : '',
            item.tradeLicenseNo ? `TradeLic: ${normalizeAsciiDigits(item.tradeLicenseNo)}` : '',
            item.registrationNo ? `RegNo: ${normalizeAsciiDigits(item.registrationNo)}` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          const uniqueProjKey = normalizeIdToken(item.etin || item.bin || item.tradeLicenseNo || item.registrationNo || '');
          const cacheKey = uniqueProjKey || `${clientName.toLowerCase()}__${(item.projectCategory || 'Compliance (Client)').toLowerCase()}`;
          if (createdProjectMap.has(cacheKey)) {
            targetEntityId = createdProjectMap.get(cacheKey)!;
          } else {
            const created = await apiRequest<{ id: number }>('/api/projects', {
              method: 'POST',
              body: {
                title: projTitle,
                client_name: clientName,
                client_name_bn: item.companyNameBn.trim(),
                category: item.ownership === 'others' ? 'Compliance (Client)' : item.projectCategory || 'General Project',
                notes: [idTag, item.summaryNotes].filter(Boolean).join('\n'),
              },
            });
            targetEntityId = created.id;
            createdProjectMap.set(cacheKey, targetEntityId);
            createdProjects++;
          }
        } else if (effectiveScope === 'court_case') {
          const isUpcoming = item.caseStage === 'upcoming';
          if (!isUpcoming && (!item.caseNo.trim() || !item.courtNo.trim() || !item.counsel.trim() || !item.sectionCode.trim())) {
            throw new Error('In Progress case needs Case No, Court No, Advocate & Section (or switch to Upcoming Intake).');
          }
          const badiList = item.badi.split(',').map((s) => s.trim()).filter(Boolean);
          const bibadiList = item.bibadi.split(',').map((s) => s.trim()).filter(Boolean);
          const parties = [
            ...badiList.map((name, idx) => ({ role: 'badi' as const, party_name: name, is_our_client: idx === 0 })),
            ...bibadiList.map((name) => ({ role: 'bibadi' as const, party_name: name, is_our_client: false })),
          ];
          const created = await apiRequest<{ id: number }>('/api/court-cases', {
            method: 'POST',
            body: {
              lifecycle_stage: item.caseStage,
              case_no: isUpcoming ? '' : normalizeAsciiDigits(item.caseNo),
              court_level: item.courtLevel || 'cmm',
              court_no: isUpcoming ? '' : item.courtNo.trim(),
              thana_name: item.thanaName,
              thana_case_no: normalizeAsciiDigits(item.thanaCaseNo),
              thana_case_date: item.thanaCaseDate,
              case_name: item.caseName.trim() || item.caseNo.trim() || item.docNameEn.trim(),
              represented_side: 'badi',
              represented_party_names: badiList.join(', ') || item.caseName.trim() || 'Our Client',
              docs_receipt_date: todayYmd(),
              entry_date: isUpcoming ? '' : todayYmd(),
              next_hearing_date: item.nextHearingDate,
              assigned_person: item.counsel.trim(),
              legal_sections:
                !isUpcoming && item.sectionCode.trim()
                  ? [{ act: item.sectionAct.trim() || 'Penal Code 1860', section: normalizeAsciiDigits(item.sectionCode) }]
                  : [],
              parties: parties.length > 0 ? parties : [{ role: 'badi', party_name: item.caseName.trim() || 'Our Client', is_our_client: true }],
              notes: item.summaryNotes,
            },
          });
          targetEntityId = created.id;
          createdCases++;
        }

        const upRes = await uploadBatchFile(item, effectiveScope, targetEntityId);
        archivedOlderTotal += Number(upRes.archivedOlderCount || 0);
        savedDocs++;

        // Optional fee capture for Our Company compliance bills/challans
        if (effectiveScope === 'company' && item.recordFee && Number(item.feeAmount) > 0 && targetEntityId > 0) {
          await apiRequest(`/api/companies/${targetEntityId}/fees`, {
            method: 'POST',
            body: {
              fee_type: item.feeType || 'other',
              title: item.docNameEn.trim() || 'Compliance Fee (from OCR)',
              govt_fee_bdt: Number(item.feeAmount),
              paid_amount_bdt: Number(item.feeAmount),
              status: 'paid',
              paid_date: item.paymentDate || item.docDate || todayYmd(),
              challan_ref: normalizeAsciiDigits(item.challanRef),
              notes: item.summaryNotes,
            },
          });
        }

        updateItem(item.localId, {
          status: 'saved',
          savedEntityId: targetEntityId,
          savedEntityType: effectiveScope,
        });
      } catch (err) {
        updateItem(item.localId, {
          status: 'ready',
          error: err instanceof Error ? err.message : 'Save failed',
        });
      }
    }

    if (onSaved) await onSaved();
    setSavingAll(false);
    setBatchSummary(
      `Saved ${savedDocs} doc(s)` +
        (createdCompanies > 0 ? ` · ${createdCompanies} new company(s)` : '') +
        (createdProjects > 0 ? ` · ${createdProjects} client compliance project(s)` : '') +
        (createdCases > 0 ? ` · ${createdCases} new case(s)` : '') +
        (archivedOlderTotal > 0 ? ` · ${archivedOlderTotal} older doc(s) safely archived` : '')
    );
  };

  // Grouping summary preview for multiple docs belonging to same company
  const groupedCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      if (it.scope === 'company' || (it.ownership === 'others' && it.scope === 'project')) {
        const key = (it.companyNameEn || it.clientNameEn || 'Unidentified Company').trim();
        map.set(key, (map.get(key) || 0) + 1);
      }
    }
    return Array.from(map.entries());
  }, [items]);

  const pendingCount = items.filter((i) => i.status === 'pending' || i.status === 'error').length;
  const readyCount = items.filter((i) => i.status === 'ready').length;

  return (
    <div className="space-y-3 text-xs">
      {/* Step 1: Ownership Question (Our Company vs Others/Client) + Module */}
      <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-2.5">
        <div className="font-semibold text-indigo-950">
          1. These documents belong to: (এগুলো কার ডকুমেন্ট?)
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setDefaultOwnership('own');
              setDefaultScope('company');
            }}
            className={`rounded-md border px-3 py-2 text-left transition ${
              defaultOwnership === 'own'
                ? 'border-blue-700 bg-blue-700 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <div className="font-bold">Our Company (আমাদের)</div>
            <div className={`text-[10px] ${defaultOwnership === 'own' ? 'text-blue-100' : 'text-slate-500'}`}>
              Saves under Compliance + Fees
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              setDefaultOwnership('others');
              setDefaultScope('project');
            }}
            className={`rounded-md border px-3 py-2 text-left transition ${
              defaultOwnership === 'others'
                ? 'border-indigo-700 bg-indigo-700 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <div className="font-bold">Others / Client (অন্যের)</div>
            <div className={`text-[10px] ${defaultOwnership === 'others' ? 'text-indigo-100' : 'text-slate-500'}`}>
              Saves as Client Compliance Project
            </div>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-[11px] font-medium text-slate-700">Document Type:</span>
          <select
            value={defaultScope}
            onChange={(e) => setDefaultScope(e.target.value as any)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
          >
            {defaultOwnership === 'own' && <option value="company">Company / RJSC / Trade License / eTIN / Audit</option>}
            <option value="project">{defaultOwnership === 'others' ? 'Client Compliance / Tax / Project' : 'Project / Agreement'}</option>
            <option value="court_case">Court Case / Thana FIR / Order</option>
            <option value="general">General Office Document</option>
          </select>
        </div>
      </div>

      {/* Step 2: Multi-file Picker */}
      <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 p-4 cursor-pointer hover:bg-slate-100">
        <Upload className="h-5 w-5 text-blue-700 mb-1" />
        <span className="text-xs font-semibold text-slate-800">
          Select 1 or Multiple PDFs / Scans (একসাথে একাধিক ফাইল ও কোম্পানি দিন)
        </span>
        <span className="text-[10px] text-slate-500 mt-0.5">
          AI auto-groups same company docs, converts Bangla names to English (editable), and keeps old years archived.
        </span>
        <input
          type="file"
          multiple
          accept="application/pdf,image/*"
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
      </label>

      {/* Batch Action Bar */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-[11px] text-slate-700">
            <strong>{items.length}</strong> file(s) queued
            {pendingCount > 0 && ` · ${pendingCount} to scan`}
            {readyCount > 0 && ` · ${readyCount} ready to save`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingCount > 0 && (
              <button
                type="button"
                disabled={batchBusy || savingAll}
                onClick={handleScanAll}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {batchBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSearch className="h-3.5 w-3.5" />}
                {batchBusy ? 'Scanning...' : `Scan ${pendingCount} File(s) with AI`}
              </button>
            )}
            {readyCount > 0 && (
              <button
                type="button"
                disabled={batchBusy || savingAll}
                onClick={handleSaveAllReady}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                {savingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                {savingAll ? 'Saving All...' : `Save All (${readyCount}) to App`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Company Grouping Chip Bar */}
      {groupedCount.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="font-semibold text-slate-500">Detected Groups:</span>
          {groupedCount.map(([label, cnt]) => (
            <span key={label} className="rounded bg-blue-50 border border-blue-200 px-2 py-0.5 font-medium text-blue-800">
              {label} ({cnt})
            </span>
          ))}
        </div>
      )}

      {globalError && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{globalError}</span>
        </div>
      )}

      {batchSummary && (
        <div className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
          <span>{batchSummary}</span>
        </div>
      )}

      {/* Queue Cards */}
      <div className="space-y-3">
        {items.map((item) => (
          <div
            key={item.localId}
            className={`rounded-lg border p-3 space-y-2.5 ${
              item.status === 'saved'
                ? 'border-emerald-300 bg-emerald-50/40'
                : item.status === 'error'
                  ? 'border-red-300 bg-red-50/40'
                  : 'border-slate-200 bg-white'
            }`}
          >
            {/* File Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-900">{item.file.name}</div>
                <div className="text-[10px] text-slate-500 flex flex-wrap gap-2">
                  <span>{item.status.toUpperCase()}</span>
                  {item.detectedLanguage === 'bn' && (
                    <span className="font-semibold text-indigo-700">Bangla → EN Auto (Verify Spelling)</span>
                  )}
                  {item.validUntilYear && (
                    <span className="font-semibold text-emerald-700">Valid until {item.validUntilYear}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {item.status === 'saved' && item.savedEntityId && (
                  <button
                    type="button"
                    onClick={() => {
                      if (item.savedEntityType === 'company' && onOpenCompany) onOpenCompany(item.savedEntityId!);
                      if (item.savedEntityType === 'project' && onOpenProject) onOpenProject(item.savedEntityId!);
                      if (item.savedEntityType === 'court_case' && onOpenCase) onOpenCase(item.savedEntityId!);
                      onCloseDrawer();
                    }}
                    className="rounded bg-emerald-700 px-2.5 py-1 text-[10px] font-semibold text-white"
                  >
                    Open →
                  </button>
                )}
                {item.status === 'scanning' && <Loader2 className="h-4 w-4 animate-spin text-blue-700" />}
                {item.status !== 'saving' && (
                  <button
                    type="button"
                    onClick={() => removeItem(item.localId)}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    title="Remove from batch"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {item.error && <p className="text-[11px] font-medium text-red-700">{item.error}</p>}

            {/* Editable Fields once Ready */}
            {item.status === 'ready' && (
              <div className="space-y-2.5">
                {/* Smart Unique-ID Match Decision Banner */}
                {item.scope !== 'general' && item.matchResult && item.matchResult.status === 'exact' && (
                  <div className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                      <span>{item.matchResult.summary}</span>
                    </div>
                    {item.saveMode === 'new' ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateItem(item.localId, {
                            saveMode: 'existing',
                            matchedEntityId: item.matchResult!.bestId,
                            matchConfirmed: true,
                          })
                        }
                        className="rounded border border-emerald-600 bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        Use Matched Record
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => updateItem(item.localId, { saveMode: 'new', matchedEntityId: 0, matchConfirmed: true })}
                        className="text-[10px] font-semibold text-emerald-800 underline hover:text-emerald-950"
                      >
                        Not the same? Create New
                      </button>
                    )}
                  </div>
                )}

                {item.scope !== 'general' &&
                  item.matchResult &&
                  (item.matchResult.status === 'conflict' || item.matchResult.status === 'ambiguous') &&
                  !item.matchConfirmed && (
                    <div
                      className={`rounded-md border-2 p-2.5 text-[11px] space-y-2 ${
                        item.matchResult.status === 'conflict'
                          ? 'border-red-400 bg-red-50 text-red-950'
                          : 'border-amber-400 bg-amber-50 text-amber-950'
                      }`}
                    >
                      <div className="flex items-start gap-1.5 font-bold">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>
                          {item.matchResult.status === 'conflict' ? 'Needs Your Confirmation (Conflict): ' : 'Confirm Match: '}
                          {item.matchResult.summary}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {item.matchResult.candidates.slice(0, 4).map((cand) => (
                          <button
                            key={cand.id}
                            type="button"
                            onClick={() =>
                              updateItem(item.localId, {
                                saveMode: 'existing',
                                matchedEntityId: cand.id,
                                matchConfirmed: true,
                                error: '',
                              })
                            }
                            className="rounded border border-blue-400 bg-white px-2 py-1 text-[10px] font-semibold text-blue-900 hover:bg-blue-50"
                          >
                            Use {cand.label} ({cand.reasons.join(', ')})
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            updateItem(item.localId, {
                              saveMode: 'new',
                              matchedEntityId: 0,
                              matchConfirmed: true,
                              error: '',
                            })
                          }
                          className="rounded border border-slate-400 bg-white px-2 py-1 text-[10px] font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          + Create as New {item.scope === 'company' ? 'Company' : item.scope === 'project' ? 'Project' : 'Case'}
                        </button>
                      </div>
                    </div>
                  )}

                {/* Per-file Ownership & Mode */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500">Ownership</label>
                    <select
                      value={item.ownership}
                      onChange={(e) => {
                        const nextOwn = e.target.value as OwnershipType;
                        updateItem(item.localId, {
                          ownership: nextOwn,
                          scope: nextOwn === 'others' && item.scope === 'company' ? 'project' : nextOwn === 'own' && item.scope === 'project' && item.projectCategory === 'Compliance (Client)' ? 'company' : item.scope,
                          projectCategory: nextOwn === 'others' ? 'Compliance (Client)' : item.projectCategory,
                        });
                      }}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-[11px]"
                    >
                      <option value="own">Our Company</option>
                      <option value="others">Others (Client)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500">Destination</label>
                    <select
                      value={item.scope}
                      onChange={(e) =>
                        updateItem(item.localId, {
                          scope: e.target.value as any,
                          matchedEntityId: 0,
                          saveMode: 'new',
                        })
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-[11px]"
                    >
                      {item.ownership === 'own' && <option value="company">Compliance (Company)</option>}
                      <option value="project">{item.ownership === 'others' ? 'Client Compliance Project' : 'Project'}</option>
                      <option value="court_case">Court Case</option>
                      <option value="general">General Office</option>
                    </select>
                  </div>
                  {item.scope !== 'general' && (
                    <div className="col-span-2">
                      <label className="block text-[10px] font-semibold text-slate-500">Action</label>
                      <select
                        value={item.saveMode}
                        onChange={(e) => updateItem(item.localId, { saveMode: e.target.value as any })}
                        className="w-full rounded border border-slate-300 px-2 py-1 text-[11px]"
                      >
                        <option value="new">
                          + Create New {item.scope === 'company' ? 'Company' : item.scope === 'project' ? 'Project' : 'Case'}
                        </option>
                        <option value="existing">
                          Attach to Existing {item.scope === 'company' ? 'Company' : item.scope === 'project' ? 'Project' : 'Case'}
                        </option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Existing Record Selector */}
                {item.scope !== 'general' && item.saveMode === 'existing' && (
                  <select
                    value={item.matchedEntityId}
                    onChange={(e) => updateItem(item.localId, { matchedEntityId: Number(e.target.value) })}
                    className="w-full rounded border border-blue-300 bg-blue-50/40 px-2 py-1 text-[11px]"
                  >
                    <option value={0}>— Choose Existing Record —</option>
                    {item.scope === 'company' &&
                      companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          [{c.company_code}] {c.name}
                        </option>
                      ))}
                    {item.scope === 'project' &&
                      projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.project_code}] {p.title} — {p.client_name}
                        </option>
                      ))}
                    {item.scope === 'court_case' &&
                      courtCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.case_no || c.ref_no} — {c.case_name}
                        </option>
                      ))}
                  </select>
                )}

                {/* Document Bilingual Name + Validity Year */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-semibold text-slate-600">Doc Name (English Primary *)</label>
                    <input
                      type="text"
                      value={item.docNameEn}
                      onChange={(e) => updateItem(item.localId, { docNameEn: e.target.value })}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600">বাংলা নাম (Optional)</label>
                    <input
                      type="text"
                      value={item.docNameBn}
                      onChange={(e) => updateItem(item.localId, { docNameBn: e.target.value })}
                      placeholder="ঐচ্ছিক"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600">Valid Until Year</label>
                    <input
                      type="text"
                      maxLength={4}
                      value={item.validUntilYear}
                      onChange={(e) =>
                        updateItem(item.localId, {
                          validUntilYear: normalizeAsciiDigits(e.target.value).replace(/[^\d]/g, '').slice(0, 4),
                        })
                      }
                      placeholder="e.g. 2027"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                  </div>
                </div>

                {/* New Company Details */}
                {item.scope === 'company' && item.saveMode === 'new' && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded border border-blue-200 bg-blue-50/30 p-2">
                    <div className="col-span-2 flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                      <input
                        type="text"
                        value={item.companyNameEn}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          updateItem(item.localId, {
                            companyNameEn: nextName,
                            companyType: detectCompanyType(nextName, item.companyNameBn, item.registrationNo),
                          });
                        }}
                        placeholder="Company Name (English *)"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                      />
                    </div>
                    <select
                      value={item.companyType}
                      onChange={(e) =>
                        updateItem(item.localId, { companyType: e.target.value as 'limited' | 'proprietorship' })
                      }
                      title="Auto-detected from Ltd / Limited / RJSC Reg No (you can override anytime)"
                      className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                        item.companyType === 'limited'
                          ? 'border-blue-300 bg-blue-50 text-blue-900'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                      }`}
                    >
                      <option value="limited">Limited Company</option>
                      <option value="proprietorship">Proprietorship</option>
                    </select>
                    <input
                      type="text"
                      value={item.companyNameBn}
                      onChange={(e) => {
                        const nextBn = e.target.value;
                        updateItem(item.localId, {
                          companyNameBn: nextBn,
                          companyType: detectCompanyType(item.companyNameEn, nextBn, item.registrationNo),
                        });
                      }}
                      placeholder="কোম্পানির বাংলা নাম (ঐচ্ছিক)"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                    />
                    <input
                      type="text"
                      value={item.registrationNo}
                      onChange={(e) => {
                        const nextReg = normalizeAsciiDigits(e.target.value);
                        const matchResult = evaluateMatch('company', {
                          companyName: item.companyNameEn,
                          companyNameBn: item.companyNameBn,
                          etin: item.etin,
                          bin: item.bin,
                          tradeLicenseNo: item.tradeLicenseNo,
                          registrationNo: nextReg,
                        });
                        updateItem(item.localId, {
                          registrationNo: nextReg,
                          companyType: detectCompanyType(item.companyNameEn, item.companyNameBn, nextReg),
                          matchResult,
                          matchConfirmed: matchResult?.status === 'none' || matchResult?.status === 'exact',
                        });
                      }}
                      placeholder="RJSC Reg No"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                    <input
                      type="text"
                      value={item.etin}
                      onChange={(e) => {
                        const nextEtin = normalizeAsciiDigits(e.target.value);
                        const matchResult = evaluateMatch('company', {
                          companyName: item.companyNameEn,
                          companyNameBn: item.companyNameBn,
                          etin: nextEtin,
                          bin: item.bin,
                          tradeLicenseNo: item.tradeLicenseNo,
                          registrationNo: item.registrationNo,
                        });
                        updateItem(item.localId, {
                          etin: nextEtin,
                          matchResult,
                          matchConfirmed: matchResult?.status === 'none' || matchResult?.status === 'exact',
                        });
                      }}
                      placeholder="eTIN"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                    <input
                      type="text"
                      value={item.bin}
                      onChange={(e) => {
                        const nextBin = normalizeAsciiDigits(e.target.value);
                        const matchResult = evaluateMatch('company', {
                          companyName: item.companyNameEn,
                          companyNameBn: item.companyNameBn,
                          etin: item.etin,
                          bin: nextBin,
                          tradeLicenseNo: item.tradeLicenseNo,
                          registrationNo: item.registrationNo,
                        });
                        updateItem(item.localId, {
                          bin: nextBin,
                          matchResult,
                          matchConfirmed: matchResult?.status === 'none' || matchResult?.status === 'exact',
                        });
                      }}
                      placeholder="VAT BIN"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                    <input
                      type="text"
                      value={item.tradeLicenseNo}
                      onChange={(e) => {
                        const nextTl = normalizeAsciiDigits(e.target.value);
                        const matchResult = evaluateMatch('company', {
                          companyName: item.companyNameEn,
                          companyNameBn: item.companyNameBn,
                          etin: item.etin,
                          bin: item.bin,
                          tradeLicenseNo: nextTl,
                          registrationNo: item.registrationNo,
                        });
                        updateItem(item.localId, {
                          tradeLicenseNo: nextTl,
                          matchResult,
                          matchConfirmed: matchResult?.status === 'none' || matchResult?.status === 'exact',
                        });
                      }}
                      placeholder="Trade Lic No"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                  </div>
                )}

                {/* New Project / Client Compliance Project Details */}
                {item.scope === 'project' && item.saveMode === 'new' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded border border-indigo-200 bg-indigo-50/30 p-2">
                    <div className="sm:col-span-2 flex items-center gap-1.5">
                      <FolderKanban className="h-3.5 w-3.5 text-indigo-700 shrink-0" />
                      <input
                        type="text"
                        value={item.projectTitleEn}
                        onChange={(e) => updateItem(item.localId, { projectTitleEn: e.target.value })}
                        placeholder="Project Title (English *)"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                      />
                    </div>
                    <input
                      type="text"
                      value={item.clientNameEn}
                      onChange={(e) => updateItem(item.localId, { clientNameEn: e.target.value })}
                      placeholder="Client Name (English *)"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                    />
                  </div>
                )}

                {/* New Court Case Details */}
                {item.scope === 'court_case' && item.saveMode === 'new' && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded border border-blue-200 bg-blue-50/30 p-2">
                    <div className="col-span-2 flex items-center gap-1.5">
                      <Scale className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                      <input
                        type="text"
                        value={item.caseName}
                        onChange={(e) => updateItem(item.localId, { caseName: e.target.value })}
                        placeholder="Case Title"
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                      />
                    </div>
                    <select
                      value={item.caseStage}
                      onChange={(e) => updateItem(item.localId, { caseStage: e.target.value as any })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                    >
                      <option value="upcoming">Upcoming Intake</option>
                      <option value="in_progress">In Progress (Filed)</option>
                    </select>
                    <input
                      type="text"
                      value={item.caseNo}
                      onChange={(e) => updateItem(item.localId, { caseNo: normalizeAsciiDigits(e.target.value) })}
                      placeholder="Case No"
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                    {item.caseStage === 'in_progress' && (
                      <>
                        <input
                          type="text"
                          value={item.courtNo}
                          onChange={(e) => updateItem(item.localId, { courtNo: e.target.value })}
                          placeholder="Court No *"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        />
                        <input
                          type="text"
                          value={item.counsel}
                          onChange={(e) => updateItem(item.localId, { counsel: e.target.value })}
                          placeholder="Advocate *"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        />
                        <input
                          type="text"
                          value={item.sectionAct}
                          onChange={(e) => updateItem(item.localId, { sectionAct: e.target.value })}
                          placeholder="Law / Act"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        />
                        <input
                          type="text"
                          value={item.sectionCode}
                          onChange={(e) => updateItem(item.localId, { sectionCode: normalizeAsciiDigits(e.target.value) })}
                          placeholder="Section *"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                        />
                      </>
                    )}
                  </div>
                )}

                {/* Optional Fee Logging for Our Company */}
                {item.scope === 'company' && (
                  <div className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50/40 px-2.5 py-1.5 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 font-semibold text-amber-950 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.recordFee}
                        onChange={(e) => updateItem(item.localId, { recordFee: e.target.checked })}
                      />
                      <span>Log Fee (৳)</span>
                    </label>
                    {item.recordFee && (
                      <>
                        <input
                          type="number"
                          min={0}
                          value={item.feeAmount}
                          onChange={(e) => updateItem(item.localId, { feeAmount: e.target.value })}
                          placeholder="Amount"
                          className="w-24 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono-tabular"
                        />
                        <select
                          value={item.feeType}
                          onChange={(e) => updateItem(item.localId, { feeType: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5"
                        >
                          <option value="trade_license">Trade License</option>
                          <option value="rjsc_annual">RJSC Annual</option>
                          <option value="rjsc_filing">RJSC Filing</option>
                          <option value="audit_fee">Audit Fee</option>
                          <option value="tax_fee">Tax Fee</option>
                          <option value="vat_fee">VAT Fee</option>
                          <option value="license_renewal">Renewal</option>
                          <option value="other">Other</option>
                        </select>
                        <input
                          type="text"
                          value={item.challanRef}
                          onChange={(e) => updateItem(item.localId, { challanRef: normalizeAsciiDigits(e.target.value) })}
                          placeholder="Challan Ref"
                          className="w-28 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono-tabular"
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
