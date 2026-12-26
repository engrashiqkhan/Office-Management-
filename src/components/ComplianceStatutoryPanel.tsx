import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  FileUp,
  Link2,
  Loader2,
  Plus,
  ScanText,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateDMY } from '../lib/dateUtils';
import { ComplianceSlotCard } from './ComplianceSlotCard';
import type {
  Company,
  ComplianceSectionGroup,
  ComplianceSlot,
  Language,
} from '../types/office';

type StatutoryTab =
  | 'all'
  | 'income_tax'
  | 'rjsc'
  | 'audit_finance'
  | 'trade_license'
  | 'vat_bin'
  | 'tin_linked';

interface TinLookupResult {
  tin: string;
  suggestedProprietor: string;
  matches: Array<{
    id: number;
    company_code: string;
    name: string;
    company_type: string;
    proprietor_name: string;
    etin: string;
    personal_tax_due_date?: string;
    trade_license_no?: string;
  }>;
  linkedDocs: Array<{
    id: number;
    entity_id: number;
    doc_category: string;
    raw_name: string;
    formatted_filename: string;
    valid_until_year?: string | number;
    uploaded_at: string;
  }>;
}

interface OcrResult {
  ok: boolean;
  detectedType: string;
  sectionGroup: string;
  tin: string;
  bin: string;
  fiscalYear: string;
  suggestedProprietor: string;
  matchedCompanies: Array<{ id: number; company_code: string; name: string; proprietor_name: string }>;
}

interface ComplianceStatutoryPanelProps {
  lang: Language;
  company: Company;
  slots: ComplianceSlot[];
  onOpenUpload: (entityType: 'company', entityId: number, defaultCategory?: string) => void;
  onRefresh: () => Promise<void>;
}

function resolveSlotSection(slot: ComplianceSlot): ComplianceSectionGroup {
  if (slot.section_group && slot.section_group !== 'other') {
    return slot.section_group;
  }
  const k = `${slot.slot_key || ''} ${slot.title || ''}`.toLowerCase();
  if (/trade.?licen/.test(k)) return 'trade_license';
  if (/rjsc|agm|schedule.?x|form.?xii|moa|aoa|incorporat/.test(k)) return 'rjsc';
  if (/audit|bank|financ/.test(k)) return 'audit_finance';
  if (/vat|mushak|\bbin\b/.test(k)) return 'vat_bin';
  if (/tax|etin|\btin\b|psr/.test(k)) return 'income_tax';
  return 'other';
}

export const ComplianceStatutoryPanel: React.FC<ComplianceStatutoryPanelProps> = ({
  lang,
  company,
  slots,
  onOpenUpload,
  onRefresh,
}) => {
  const isLimited = company.company_type === 'limited';
  const [activeTab, setActiveTab] = useState<StatutoryTab>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSection, setNewSection] = useState<ComplianceSectionGroup>(
    isLimited ? 'rjsc' : 'trade_license'
  );
  const [newSubYear, setNewSubYear] = useState('');
  const [newDue, setNewDue] = useState('');
  const [newAssigned, setNewAssigned] = useState('');
  const [newMobile, setNewMobile] = useState('');
  const [adding, setAdding] = useState(false);

  // TIN Auto-Link Lookup
  const [tinLookup, setTinLookup] = useState<TinLookupResult | null>(null);
  const [loadingTin, setLoadingTin] = useState(false);

  // OCR Auto-Detect
  const ocrFileRef = useRef<HTMLInputElement | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrResult, setOcrResult] = useState<OcrResult | null>(null);
  const [ocrError, setOcrError] = useState('');

  useEffect(() => {
    // Reset invalid tab if switching from limited to proprietorship
    if (!isLimited && (activeTab === 'rjsc' || activeTab === 'audit_finance')) {
      setActiveTab('all');
    }
    setOcrResult(null);
    setOcrError('');
  }, [company.id, isLimited, activeTab]);

  useEffect(() => {
    const cleanTin = String(company.etin || '').replace(/\D+/g, '');
    if (cleanTin.length < 6) {
      setTinLookup(null);
      return;
    }
    let cancelled = false;
    setLoadingTin(true);
    apiRequest<TinLookupResult>(`/api/compliance/tin-lookup?tin=${encodeURIComponent(cleanTin)}`)
      .then((res) => {
        if (!cancelled) setTinLookup(res);
      })
      .catch(() => {
        if (!cancelled) setTinLookup(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingTin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [company.id, company.etin]);

  const companySlots = useMemo(
    () => slots.filter((s) => s.company_id === company.id),
    [slots, company.id]
  );

  const groupedCounts = useMemo(() => {
    const c: Record<string, number> = {
      income_tax: 0,
      rjsc: 0,
      audit_finance: 0,
      trade_license: 0,
      vat_bin: 0,
    };
    for (const s of companySlots) {
      const g = resolveSlotSection(s);
      if (g in c) c[g] += 1;
    }
    return c;
  }, [companySlots]);

  const visibleSlots = useMemo(() => {
    if (activeTab === 'all' || activeTab === 'tin_linked') return companySlots;
    return companySlots.filter((s) => resolveSlotSection(s) === activeTab);
  }, [companySlots, activeTab]);

  const tabs: Array<{ id: StatutoryTab; label: string; count?: number }> = isLimited
    ? [
        { id: 'all', label: lang === 'bn' ? 'সব কার্যক্রম' : 'All Filings', count: companySlots.length },
        { id: 'income_tax', label: lang === 'bn' ? 'আয়কর (NBR)' : 'Income Tax (NBR)', count: groupedCounts.income_tax },
        { id: 'rjsc', label: 'RJSC Returns', count: groupedCounts.rjsc },
        { id: 'audit_finance', label: 'Audit & Finance', count: groupedCounts.audit_finance },
        { id: 'trade_license', label: 'Trade License (Jul–Sep)', count: groupedCounts.trade_license },
        { id: 'vat_bin', label: 'VAT / BIN', count: groupedCounts.vat_bin },
        { id: 'tin_linked', label: 'TIN-Linked Docs', count: tinLookup?.linkedDocs.length || 0 },
      ]
    : [
        { id: 'all', label: lang === 'bn' ? 'সব কার্যক্রম' : 'All Filings', count: companySlots.length },
        { id: 'trade_license', label: 'Trade License (Jul–Sep)', count: groupedCounts.trade_license },
        { id: 'income_tax', label: lang === 'bn' ? 'আয়কর (NBR)' : 'Income Tax (NBR)', count: groupedCounts.income_tax },
        { id: 'vat_bin', label: 'VAT / BIN', count: groupedCounts.vat_bin },
        { id: 'tin_linked', label: 'TIN-Linked Docs', count: tinLookup?.linkedDocs.length || 0 },
      ];

  const handleOcrFile = async (file: File | null) => {
    if (!file) return;
    setOcrBusy(true);
    setOcrError('');
    setOcrResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<OcrResult>('/api/compliance/ocr-autofill', {
        method: 'POST',
        formData: fd,
      });
      setOcrResult(res);
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'OCR detection failed');
    } finally {
      setOcrBusy(false);
      if (ocrFileRef.current) ocrFileRef.current.value = '';
    }
  };

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setAdding(true);
    try {
      await apiRequest(`/api/companies/${company.id}/slots`, {
        method: 'POST',
        body: {
          title: newTitle.trim(),
          section_group: newSection,
          cycle_type: newSection === 'trade_license' ? 'fiscal_renewal' : newSection === 'vat_bin' ? 'monthly_return' : 'annual_submission',
          submission_year: newSubYear.trim(),
          due_date: newDue,
          assigned_name: newAssigned.trim(),
          assigned_mobile: newMobile.trim(),
        },
      });
      setNewTitle('');
      setNewSubYear('');
      setNewDue('');
      setNewAssigned('');
      setNewMobile('');
      setShowAdd(false);
      await onRefresh();
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      {/* Header + OCR Auto-Detect + Add Item */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-indigo-700" />
            {lang === 'bn'
              ? isLimited
                ? 'বাংলাদেশ সংবিধিবদ্ধ কমপ্লায়েন্স ট্র্যাকার (লিমিটেড কোম্পানি)'
                : 'বাংলাদেশ কমপ্লায়েন্স ট্র্যাকার (প্রোপ্রাইটরশিপ)'
              : isLimited
              ? 'Bangladesh Statutory Compliance Tracker (Limited Co.)'
              : 'Bangladesh Statutory Compliance Tracker (Proprietorship)'}
          </h3>
          <p className="text-[11px] text-slate-500">
            {isLimited
              ? 'Track annual Last Date of Submission (not Validity) for NBR Income Tax, RJSC (Schedule X / Form XII / AGM), External Audit, & Trade License (Jul 1 – Sep 30).'
              : 'Track Trade License renewal window (Jul 1 – Sep 30), Personal Income Tax (IT-11GA), VAT/BIN, consultant feedback & TIN-linked documents.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={ocrFileRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            onChange={(e) => handleOcrFile(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            disabled={ocrBusy}
            onClick={() => ocrFileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
          >
            {ocrBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanText className="h-3.5 w-3.5" />}
            {ocrBusy ? 'Scanning OCR...' : 'OCR Auto-Detect Doc'}
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Item
          </button>
        </div>
      </div>

      {/* OCR Auto-Detect Result Card */}
      {ocrError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {ocrError}
        </div>
      )}
      {ocrResult && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-indigo-950">
              Detected Document: <span className="text-indigo-800">{ocrResult.detectedType}</span>
            </div>
            <button
              type="button"
              onClick={() => setOcrResult(null)}
              className="text-[11px] font-medium text-slate-500 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-700">
            {ocrResult.tin && (
              <span>
                e-TIN: <strong className="font-mono-tabular text-slate-900">{ocrResult.tin}</strong>
              </span>
            )}
            {ocrResult.bin && (
              <span>
                BIN: <strong className="font-mono-tabular text-slate-900">{ocrResult.bin}</strong>
              </span>
            )}
            {ocrResult.fiscalYear && (
              <span>
                FY / Year: <strong className="font-mono-tabular text-slate-900">{ocrResult.fiscalYear}</strong>
              </span>
            )}
            {ocrResult.suggestedProprietor && (
              <span>
                Matched Proprietor: <strong className="text-emerald-800">{ocrResult.suggestedProprietor}</strong>
              </span>
            )}
            {ocrResult.matchedCompanies.length > 0 && (
              <span>
                Linked Firm(s):{' '}
                <strong>{ocrResult.matchedCompanies.map((m) => m.name).join(', ')}</strong>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => onOpenUpload('company', company.id, ocrResult.detectedType)}
              className="inline-flex items-center gap-1 rounded bg-indigo-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-800"
            >
              <FileUp className="h-3.5 w-3.5" />
              Upload as &ldquo;{ocrResult.detectedType}&rdquo;
            </button>
          </div>
        </div>
      )}

      {/* Add Custom Statutory Item Form */}
      {showAdd && (
        <form
          onSubmit={handleAddSlot}
          className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-6"
        >
          <input
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Filing title (e.g., DCCI Renewal / IRC)"
            className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5"
          />
          <select
            value={newSection}
            onChange={(e) => setNewSection(e.target.value as ComplianceSectionGroup)}
            className="rounded border border-slate-300 bg-white px-2 py-1.5"
          >
            <option value="trade_license">Trade License</option>
            <option value="income_tax">Income Tax (NBR)</option>
            {isLimited && <option value="rjsc">RJSC Returns</option>}
            {isLimited && <option value="audit_finance">Audit & Finance</option>}
            <option value="vat_bin">VAT / BIN</option>
            <option value="other">Other</option>
          </select>
          <input
            type="text"
            value={newSubYear}
            onChange={(e) => setNewSubYear(e.target.value)}
            placeholder="FY (e.g., FY 2026-27)"
            className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
          />
          <input
            type="date"
            value={newDue}
            onChange={(e) => setNewDue(e.target.value)}
            title="Last Date of Submission"
            className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
          />
          <button
            type="submit"
            disabled={adding}
            className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
          >
            {adding ? 'Saving...' : 'Save Item'}
          </button>
          <input
            type="text"
            value={newAssigned}
            onChange={(e) => setNewAssigned(e.target.value)}
            placeholder="Lawyer / Consultant name (optional)"
            className="sm:col-span-3 rounded border border-slate-300 bg-white px-2.5 py-1.5"
          />
          <input
            type="text"
            value={newMobile}
            onChange={(e) => setNewMobile(e.target.value)}
            placeholder="Consultant mobile (optional)"
            className="sm:col-span-3 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
          />
        </form>
      )}

      {/* Entity-Aware Section Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
              {typeof tab.count === 'number' && (
                <span
                  className={`ml-1.5 font-mono-tabular text-[10px] ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  ({tab.count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TIN-Linked Documents Tab */}
      {activeTab === 'tin_linked' ? (
        <div className="space-y-3 text-xs">
          {!company.etin ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-slate-500">
              Add an e-TIN number to this company to automatically link TIN Certificate, Proprietor Tax Return/PSR, and shared-TIN firms.
            </div>
          ) : loadingTin ? (
            <div className="py-6 text-center text-slate-500">Checking TIN matches...</div>
          ) : !tinLookup ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-slate-500">
              No cross-linked records found yet for e-TIN <strong className="font-mono-tabular">{company.etin}</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 font-semibold text-indigo-950">
                  <Link2 className="h-4 w-4 text-indigo-700" />
                  e-TIN: <span className="font-mono-tabular">{tinLookup.tin}</span>
                  {tinLookup.suggestedProprietor && (
                    <span className="text-emerald-800">
                      · Proprietor: {tinLookup.suggestedProprietor}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-700">
                  Linked Entities ({tinLookup.matches.length}):{' '}
                  <strong>{tinLookup.matches.map((m) => `${m.name} [${m.company_code}]`).join(' · ')}</strong>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="font-semibold text-slate-800">
                  Auto-Linked TIN & Income Tax Documents ({tinLookup.linkedDocs.length})
                </div>
                {tinLookup.linkedDocs.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-slate-500">
                    No TIN Certificate or Income Tax Return PDFs uploaded yet for this TIN.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {tinLookup.linkedDocs.map((d) => (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-slate-900">
                              {d.raw_name || d.formatted_filename}
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono-tabular">
                              {d.doc_category} · {d.formatted_filename}
                              {d.valid_until_year ? ` · FY/Yr: ${d.valid_until_year}` : ''}
                              {d.uploaded_at ? ` · ${formatDateDMY(d.uploaded_at.slice(0, 10))}` : ''}
                            </div>
                          </div>
                        </div>
                        <a
                          href={`/api/documents/${d.id}/download`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          Open
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : visibleSlots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
          No filings in this section yet. Click &ldquo;Add Item&rdquo; above to add one.
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleSlots.map((slot) => (
            <ComplianceSlotCard
              key={slot.id}
              lang={lang}
              companyId={company.id}
              companyName={company.name}
              slot={slot}
              onRefresh={onRefresh}
            />
          ))}
        </div>
      )}
    </div>
  );
};
