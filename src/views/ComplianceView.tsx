import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileText,
  FileUp,
  FolderOpen,
  Landmark,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  deriveCompanyInitials,
  extractTradeLicenseYear,
  formatBytes,
  formatDateDMY,
  getActiveBdFiscalEndYear,
  getCompanyComplianceAlerts,
  getNbrPersonalTaxDueDate,
  getNextNbrPersonalTaxDueAfterFiling,
  getRjscCompanyStatutoryDates,
  getUnifiedProprietorGroups,
  parseBankAccountsJson,
  todayYmd,
  tradeLicenseExpiryFromYear,
} from '../lib/dateUtils';
import {
  buildMultiDocWhatsAppMessage,
  downloadDocumentsForShare,
  getDocumentDisplayName,
  getLocalizedText,
} from '../lib/docHelpers';
import { buildComplianceWhatsAppMessage, openWhatsAppChat } from '../lib/whatsapp';
import { useT } from '../i18n/translations';
import type { AiDraftSeed } from '../components/AiAssistantDrawer';
import { ComplianceFeesCard, formatBdt } from '../components/ComplianceFeesCard';
import { ComplianceStatutoryPanel } from '../components/ComplianceStatutoryPanel';
import { ProtectedOverrideInput } from '../components/ProtectedOverrideInput';
import type { BankAccountEntry, BootstrapPayload, Company, CompanyType, DocumentRecord, Language } from '../types/office';

interface ComplianceViewProps {
  lang: Language;
  data: BootstrapPayload;
  onOpenClient360: (company: Company) => void;
  onOpenUpload: (entityType: 'company', entityId: number, defaultCategory?: string) => void;
  onOpenEmail?: (opts: {
    to?: string;
    subject: string;
    body: string;
    documents?: DocumentRecord[];
    selectedDocIds?: number[];
    reportUrl?: { url: string; filename: string; mimeType: string } | null;
  }) => void;
  onOpenAi?: (seed: AiDraftSeed) => void;
  onOpenNewClientComplianceProject?: () => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

const EMPTY_BANK_ROW: BankAccountEntry = {
  bank_name: '',
  account_no: '',
  branch: '',
  account_type: 'Current',
  is_primary: true,
};

export const ComplianceView: React.FC<ComplianceViewProps> = ({
  lang,
  data,
  onOpenClient360,
  onOpenUpload,
  onOpenEmail,
  onOpenAi,
  onOpenNewClientComplianceProject,
  onRequirePassword,
  onRefresh,
}) => {
  const t = useT(lang);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create Company form (company_code & company_short_code are auto-generated unless unlocked via Master Password)
  const [coName, setCoName] = useState('');
  const [coNameBn, setCoNameBn] = useState('');
  const [createCompanyCode, setCreateCompanyCode] = useState('');
  const [createShortCode, setCreateShortCode] = useState('');
  const [createOverridePw, setCreateOverridePw] = useState('');
  const [coType, setCoType] = useState<CompanyType>('limited');
  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [showArchivedDocs, setShowArchivedDocs] = useState(false);

  useEffect(() => {
    setSelectedDocIds([]);
    setShowArchivedDocs(false);
  }, [selectedId]);
  const [proprietorName, setProprietorName] = useState('');
  const [registrationNo, setRegistrationNo] = useState('');
  const [incorporationDate, setIncorporationDate] = useState('');
  const [etin, setEtin] = useState('');
  const [tinMatchHint, setTinMatchHint] = useState<{
    suggestedProprietor: string;
    matchCount: number;
    linkedDocCount: number;
  } | null>(null);
  const [bin, setBin] = useState('');

  useEffect(() => {
    const cleanTin = etin.replace(/\D+/g, '');
    if (cleanTin.length < 10) {
      setTinMatchHint(null);
      return;
    }
    let cancelled = false;
    apiRequest<{
      suggestedProprietor: string;
      matches: unknown[];
      linkedDocs: unknown[];
    }>(`/api/compliance/tin-lookup?tin=${encodeURIComponent(cleanTin)}`)
      .then((res) => {
        if (cancelled) return;
        if (res.matches.length > 0 || res.suggestedProprietor) {
          setTinMatchHint({
            suggestedProprietor: res.suggestedProprietor,
            matchCount: res.matches.length,
            linkedDocCount: res.linkedDocs.length,
          });
          if (coType === 'proprietorship' && !proprietorName.trim() && res.suggestedProprietor) {
            setProprietorName(res.suggestedProprietor);
          }
        } else {
          setTinMatchHint(null);
        }
      })
      .catch(() => {
        if (!cancelled) setTinMatchHint(null);
      });
    return () => {
      cancelled = true;
    };
  }, [etin, coType]);
  const [contactPerson, setContactPerson] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [psrVerifiedFy, setPsrVerifiedFy] = useState('');
  const [bankAccounts, setBankAccounts] = useState<BankAccountEntry[]>([{ ...EMPTY_BANK_ROW }]);
  const nbrMonthDay = data.settings.nbrPersonalTaxMonthDay || '11-30';
  const defaultFyEndYear = getActiveBdFiscalEndYear();

  const [tradeLicenseNo, setTradeLicenseNo] = useState('');
  const [tradeLicenseYear, setTradeLicenseYear] = useState(String(defaultFyEndYear));
  const [auditYearEnd, setAuditYearEnd] = useState(`${defaultFyEndYear - 1}-06-30`);
  const [lastAgmDate, setLastAgmDate] = useState('');
  const [aoaTenure, setAoaTenure] = useState(3);
  const [showSroOverrides, setShowSroOverrides] = useState(false);
  const [personalTaxDue, setPersonalTaxDue] = useState('');
  const [agmDue, setAgmDue] = useState('');
  const [auditDue, setAuditDue] = useState('');
  const [scheduleXDue, setScheduleXDue] = useState('');
  const [rjscAuditDue, setRjscAuditDue] = useState('');
  const [corpTaxDue, setCorpTaxDue] = useState('');
  const [formXiiDue, setFormXiiDue] = useState('');
  const [createError, setCreateError] = useState('');

  // Unified Proprietor Tax Update state (auto-computes Next NBR Tax Day from filing date)
  const [updatingTin, setUpdatingTin] = useState<string | null>(null);
  const [tinNextDueOverride, setTinNextDueOverride] = useState('');
  const [showTinSroOverride, setShowTinSroOverride] = useState(false);
  const [tinFiledDate, setTinFiledDate] = useState('');

  // Edit compliance dates & banks
  const [editing, setEditing] = useState(false);
  const [editShowSroOverrides, setEditShowSroOverrides] = useState(false);
  const [editOverridePw, setEditOverridePw] = useState('');
  const [editForm, setEditForm] = useState<Partial<Company>>({});
  const [editBanks, setEditBanks] = useState<BankAccountEntry[]>([]);
  const [editTradeYear, setEditTradeYear] = useState('');

  const autoLtdPreview = useMemo(
    () =>
      getRjscCompanyStatutoryDates({
        incorporationDate,
        lastAgmDate,
        auditYearEnd,
        aoaTenureYears: aoaTenure,
      }),
    [incorporationDate, lastAgmDate, auditYearEnd, aoaTenure]
  );
  const autoPersonalTaxDue = useMemo(
    () => getNbrPersonalTaxDueDate(undefined, nbrMonthDay),
    [nbrMonthDay]
  );

  const activeCompany = selectedId
    ? data.companies.find((c) => c.id === selectedId) || null
    : null;
  const allAlerts = getCompanyComplianceAlerts(data.companies);
  const companyAlerts = activeCompany ? allAlerts.filter((a) => a.companyId === activeCompany.id) : [];
  const unifiedTinGroups = useMemo(() => getUnifiedProprietorGroups(data.companies), [data.companies]);

  const docs = useMemo(
    () =>
      activeCompany
        ? data.documents.filter((d) => d.entity_type === 'company' && d.entity_id === activeCompany.id)
        : [],
    [activeCompany, data.documents]
  );

  const allComplianceFees = data.complianceFees || [];
  const activeCompanyFees = useMemo(
    () => (activeCompany ? allComplianceFees.filter((f) => f.company_id === activeCompany.id) : []),
    [activeCompany, allComplianceFees]
  );

  const globalFeeSummary = useMemo(() => {
    let total = 0;
    let paid = 0;
    let rjsc = 0;
    let audit = 0;
    let renewal = 0;
    let taxVat = 0;
    for (const f of allComplianceFees) {
      const amt = Number(f.total_bdt || 0);
      total += amt;
      paid += Number(f.paid_amount_bdt || 0);
      if (f.fee_type === 'rjsc_annual' || f.fee_type === 'rjsc_filing') rjsc += amt;
      else if (f.fee_type === 'audit_fee') audit += amt;
      else if (f.fee_type === 'trade_license' || f.fee_type === 'license_renewal') renewal += amt;
      else if (f.fee_type === 'tax_fee' || f.fee_type === 'vat_fee') taxVat += amt;
    }
    return { total, paid, due: Math.max(0, total - paid), rjsc, audit, renewal, taxVat };
  }, [allComplianceFees]);

  const activeDocs = useMemo(() => docs.filter((d) => !d.is_archived), [docs]);
  const archivedDocs = useMemo(() => docs.filter((d) => Boolean(d.is_archived)), [docs]);

  // Smart Company Documents: organize ONLY the actually uploaded ACTIVE documents cleanly by category
  const docsByCategory = useMemo(() => {
    const groups = new Map<string, DocumentRecord[]>();
    for (const d of activeDocs) {
      const key = (d.doc_category || 'General Document').trim();
      const arr = groups.get(key) || [];
      arr.push(d);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [activeDocs]);

  const complianceDocTracker = useMemo(() => {
    if (!activeCompany) return [];
    const hasVat =
      Boolean((activeCompany.bin || '').trim()) ||
      activeDocs.some((d) => /vat|mushak|bin|9\.1/i.test(`${d.doc_category} ${d.raw_name} ${d.formatted_filename}`));
    const baseSlots: Array<{ category: string; label: string; labelBn: string; pattern: RegExp }> = [
      { category: 'Trade License', label: 'Trade License', labelBn: 'ট্রেড লাইসেন্স', pattern: /trade\s*licen[cs]e|\btl\b/i },
      { category: 'TIN Certificate', label: 'TIN Certificate', labelBn: 'টিন সার্টিফিকেট', pattern: /\be[-\s]?tin\b|\btin\b/i },
      { category: 'Tax Return / Assessment', label: 'Tax Return / PSR', labelBn: 'ট্যাক্স রিটার্ন / PSR', pattern: /\bpsr\b|tax\s*return|assessment|acknowledg/i },
      ...(hasVat
        ? [{ category: 'Monthly VAT Return', label: 'Monthly VAT Return', labelBn: 'মাসিক ভ্যাট রিটার্ন', pattern: /\bvat\b|\bmushak\b|\bbin\b|9\.1/i }]
        : []),
      { category: 'Bank Statement / Solvency', label: 'Bank Statement / Solvency', labelBn: 'ব্যাংক স্টেটমেন্ট / সলভেন্সি', pattern: /bank\s*statement|solvency|account\s*cert/i },
    ];
    const limitedSlots: Array<{ category: string; label: string; labelBn: string; pattern: RegExp }> =
      activeCompany.company_type === 'limited'
        ? [
            { category: 'Audit Report', label: 'Audit Report', labelBn: 'অডিট রিপোর্ট', pattern: /\baudit\b|financial\s*statement|balance\s*sheet/i },
            { category: 'Form XII / Schedule X', label: 'Form XII / Schedule X', labelBn: 'ফর্ম XII / সিডিউল X', pattern: /form\s*xii|schedule\s*x|annual\s*return/i },
            { category: 'Board Notice / Resolution', label: 'Board Notice / Resolution', labelBn: 'বোর্ড নোটিশ / রেজোলিউশন', pattern: /board\s*(?:notice|minute|res)|resolution|\bagm\b|\begm\b/i },
            { category: 'RJSC Certified Copy', label: 'RJSC Certified Copy', labelBn: 'RJSC সার্টিফায়েড কপি', pattern: /\brjsc\b|certified\s*copy/i },
            { category: 'MOA / AOA / Incorporation', label: 'MOA / AOA / Incorporation', labelBn: 'MOA / AOA / ইনকর্পোরেশন', pattern: /\bmoa\b|\baoa\b|memorandum|articles|incorporat/i },
          ]
        : [];
    return [...baseSlots, ...limitedSlots].map((slot) => {
      const matched = activeDocs.filter(
        (d) =>
          (d.doc_category || '').trim().toLowerCase() === slot.category.toLowerCase() ||
          slot.pattern.test(`${d.doc_category || ''} ${d.raw_name || ''} ${d.formatted_filename || ''}`)
      );
      const latestYear = matched
        .map((d) => Number(d.valid_until_year || 0))
        .filter((y) => y > 1999)
        .sort((a, b) => b - a)[0];
      return {
        ...slot,
        count: matched.length,
        latestYear: latestYear || null,
        uploaded: matched.length > 0,
      };
    });
  }, [activeCompany, activeDocs]);

  const complianceFolderHint = useMemo(() => {
    if (!activeCompany) return '';
    const code = (activeCompany.company_code || `COMP${activeCompany.id}`)
      .trim()
      .replace(/[<>:"/\\|?*\s]+/g, '_')
      .slice(0, 16);
    const name = (activeCompany.name || `Company_${activeCompany.id}`)
      .trim()
      .replace(/[<>:"/\\|?*\s]+/g, '_')
      .slice(0, 32);
    return `03_Companies\\${code}_${name}`;
  }, [activeCompany]);

  const toggleDocSelection = (id: number) => {
    setSelectedDocIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllActiveDocs = () => {
    if (selectedDocIds.length === activeDocs.length && activeDocs.length > 0) {
      setSelectedDocIds([]);
    } else {
      setSelectedDocIds(activeDocs.map((d) => d.id));
    }
  };

  const handleToggleArchiveDoc = async (doc: DocumentRecord) => {
    await apiRequest(`/api/documents/${doc.id}/archive`, {
      method: 'PATCH',
      body: { is_archived: !doc.is_archived },
    });
    await onRefresh();
  };

  const selectedDocObjects = useMemo(
    () => docs.filter((d) => selectedDocIds.includes(d.id)),
    [docs, selectedDocIds]
  );

  const activeBanks = useMemo(
    () =>
      activeCompany
        ? parseBankAccountsJson(
            activeCompany.bank_accounts_json,
            activeCompany.bank_name,
            activeCompany.bank_account_no,
            activeCompany.bank_branch
          )
        : [],
    [activeCompany]
  );

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    const cleanBanks = bankAccounts.filter((b) => b.bank_name.trim() || b.account_no.trim());
    const primaryBank = cleanBanks.find((b) => b.is_primary) || cleanBanks[0];
    const resolvedTradeExp = tradeLicenseExpiryFromYear(tradeLicenseYear);
    const hasCodeOverride = Boolean(createCompanyCode.trim() || createShortCode.trim());
    const hasDateOverride = Boolean(
      showSroOverrides &&
        (personalTaxDue || agmDue || auditDue || scheduleXDue || rjscAuditDue || corpTaxDue || formXiiDue)
    );
    if ((hasCodeOverride || hasDateOverride) && !createOverridePw.trim()) {
      setCreateError('Please unlock Manual Override with Master Password before saving customized codes or statutory date overrides.');
      return;
    }

    try {
      const res = await apiRequest<{ id: number }>('/api/companies', {
        method: 'POST',
        body: {
          name: coName,
          name_bn: coNameBn.trim(),
          company_type: coType,
          ...(hasCodeOverride
            ? {
                override_auto_code: true,
                company_code: createCompanyCode.trim() || undefined,
                company_short_code: createShortCode.trim() || undefined,
              }
            : {}),
          proprietor_name: coType === 'proprietorship' ? proprietorName : '',
          registration_no: coType === 'limited' ? registrationNo : '',
          incorporation_date: coType === 'limited' ? incorporationDate : '',
          last_agm_date: coType === 'limited' ? lastAgmDate : '',
          audit_year_end: coType === 'limited' ? auditYearEnd : '',
          etin,
          bin,
          contact_person: contactPerson,
          contact_number: contactNumber,
          email: emailInput.trim(),
          psr_verified_fy: psrVerifiedFy.trim(),
          bank_name: primaryBank?.bank_name || '',
          bank_account_no: primaryBank?.account_no || '',
          bank_branch: primaryBank?.branch || '',
          bank_accounts: cleanBanks,
          trade_license_no: tradeLicenseNo,
          trade_license_year: tradeLicenseYear,
          trade_license_expiry: resolvedTradeExp,
          aoa_tenure_years: aoaTenure,
          ...(hasDateOverride
            ? {
                override_statutory_dates: true,
                personal_tax_due_date: coType === 'proprietorship' ? personalTaxDue || undefined : undefined,
                next_agm_due_date: agmDue || undefined,
                audit_report_due_date: auditDue || undefined,
                schedule_x_due_date: scheduleXDue || undefined,
                rjsc_audit_filing_due_date: rjscAuditDue || undefined,
                corp_tax_due_date: corpTaxDue || undefined,
                form_xii_due_date: formXiiDue || undefined,
              }
            : {}),
          ...(hasCodeOverride || hasDateOverride ? { password: createOverridePw } : {}),
        },
      });
      setCoName('');
      setCoNameBn('');
      setCreateCompanyCode('');
      setCreateShortCode('');
      setCreateOverridePw('');
      setProprietorName('');
      setRegistrationNo('');
      setIncorporationDate('');
      setLastAgmDate('');
      setEtin('');
      setBin('');
      setContactPerson('');
      setContactNumber('');
      setEmailInput('');
      setPsrVerifiedFy('');
      setBankAccounts([{ ...EMPTY_BANK_ROW }]);
      setTradeLicenseNo('');
      setTradeLicenseYear(String(defaultFyEndYear));
      setPersonalTaxDue('');
      setAgmDue('');
      setAuditDue('');
      setScheduleXDue('');
      setRjscAuditDue('');
      setCorpTaxDue('');
      setFormXiiDue('');
      setShowSroOverrides(false);
      setShowCreate(false);
      setSelectedId(res.id);
      await onRefresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create company');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-900">{t.compliance.title}</h1>
        <button
          type="button"
          onClick={() => setShowCreate(!showCreate)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
        >
          <Plus className="h-4 w-4" />
          {t.compliance.addCompany}
        </button>
      </div>

      {/* Clear separation banner: Our Own Companies vs External Client Compliance Projects */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950">
        <div>
          <span className="font-semibold">
            {lang === 'bn' ? 'শুধুমাত্র আমাদের নিজস্ব কোম্পানি:' : 'Our Own Companies Only:'}
          </span>{' '}
          {lang === 'bn'
            ? 'এই সেকশনে শুধু আমাদের নিজস্ব লিমিটেড বা প্রোপ্রাইটরশিপ কোম্পানি রাখুন। বাইরের ক্লায়েন্টের RJSC, Tax, VAT বা Trade License কাজ হলে তা প্রজেক্টে এন্ট্রি করুন।'
            : 'This section is ONLY for our own Limited Companies & Proprietorships. Doing RJSC, Tax, VAT, or Trade License work for an external client?'}
        </div>
        {onOpenNewClientComplianceProject && (
          <button
            type="button"
            onClick={onOpenNewClientComplianceProject}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {lang === 'bn' ? 'ক্লায়েন্ট কমপ্লায়েন্স প্রজেক্ট তৈরি →' : 'Create Client Compliance Project →'}
          </button>
        )}
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreateCompany}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Register Our Company (Internal Entity Only)</h2>
              <p className="text-[11px] text-slate-500">
                Auto Code + Initials (<span className="font-mono-tabular font-semibold">{coName ? deriveCompanyInitials(coName) : 'COMP'}</span>) used cleanly in Document Filenames.
              </p>
            </div>
            <div className="flex gap-2">
              {(['limited', 'proprietorship'] as CompanyType[]).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setCoType(tp)}
                  className={`rounded-lg border px-3 py-1 text-xs font-medium ${
                    coType === tp ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300 text-slate-600'
                  }`}
                >
                  {tp === 'limited' ? t.compliance.limited : t.compliance.proprietorship}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <input
              type="text"
              required
              value={coName}
              onChange={(e) => setCoName(e.target.value)}
              placeholder="Company Name (English Primary) *"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={coNameBn}
              onChange={(e) => setCoNameBn(e.target.value)}
              placeholder="কোম্পানির বাংলা নাম (Optional)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            {coType === 'proprietorship' ? (
              <input
                type="text"
                value={proprietorName}
                onChange={(e) => setProprietorName(e.target.value)}
                placeholder={t.compliance.proprietorName}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            ) : (
              <input
                type="text"
                value={registrationNo}
                onChange={(e) => setRegistrationNo(e.target.value)}
                placeholder="Incorporation / Reg No (RJSC)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
              />
            )}
            <div>
              <input
                type="text"
                value={etin}
                onChange={(e) => setEtin(e.target.value)}
                placeholder="eTIN Number (auto-matches proprietor)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
              />
              {tinMatchHint && (
                <div className="mt-0.5 text-[10px] font-medium text-emerald-700">
                  TIN Matched{tinMatchHint.suggestedProprietor ? `: ${tinMatchHint.suggestedProprietor}` : ''} ·{' '}
                  {tinMatchHint.matchCount} firm(s), {tinMatchHint.linkedDocCount} linked tax doc(s)
                </div>
              )}
            </div>
            <input
              type="text"
              value={bin}
              onChange={(e) => setBin(e.target.value)}
              placeholder="BIN (if VAT registered)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
            />
            <input
              type="text"
              value={contactPerson}
              onChange={(e) => setContactPerson(e.target.value)}
              placeholder="Contact Person"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="Contact Phone"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
            />
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="Client Email (for Gmail updates)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={tradeLicenseNo}
              onChange={(e) => setTradeLicenseNo(e.target.value)}
              placeholder="Trade License No"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
            />
            <div>
              <input
                type="number"
                min={2000}
                max={2099}
                value={tradeLicenseYear}
                onChange={(e) => setTradeLicenseYear(e.target.value)}
                placeholder={t.compliance.tradeLicenseYear}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
              />
              {tradeLicenseExpiryFromYear(tradeLicenseYear) && (
                <div className="mt-0.5 text-[10px] text-slate-500">
                  Expiry: {formatDateDMY(tradeLicenseExpiryFromYear(tradeLicenseYear))}
                </div>
              )}
            </div>
            <input
              type="text"
              value={psrVerifiedFy}
              onChange={(e) => setPsrVerifiedFy(e.target.value)}
              placeholder="PSR Verified FY (e.g., 2025-2026)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
            />
          </div>

          {/* Protected Auto-Code & Document Initials Overrides */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <ProtectedOverrideInput
              label="Company Code (Auto)"
              value={createCompanyCode}
              onChange={setCreateCompanyCode}
              verifiedPassword={createOverridePw}
              onPasswordVerified={setCreateOverridePw}
              placeholder="Auto-generated on save (CMP-###)"
            />
            <ProtectedOverrideInput
              label="Document Initials Short Code"
              value={createShortCode}
              onChange={setCreateShortCode}
              verifiedPassword={createOverridePw}
              onPasswordVerified={setCreateOverridePw}
              placeholder={`Auto: ${coName ? deriveCompanyInitials(coName) : 'COMP'}`}
            />
          </div>

          {/* Multiple Bank Accounts Manager */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                <Landmark className="h-3.5 w-3.5 text-blue-700" />
                {t.compliance.bankAccounts} ({bankAccounts.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setBankAccounts([...bankAccounts, { bank_name: '', account_no: '', branch: '', account_type: 'Current', is_primary: false }])
                }
                className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> {t.compliance.addBankAccount}
              </button>
            </div>
            {bankAccounts.map((bk, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-5 items-center">
                <input
                  type="text"
                  value={bk.bank_name}
                  onChange={(e) =>
                    setBankAccounts((prev) => prev.map((x, i) => (i === idx ? { ...x, bank_name: e.target.value } : x)))
                  }
                  placeholder="Bank Name"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={bk.account_no}
                  onChange={(e) =>
                    setBankAccounts((prev) => prev.map((x, i) => (i === idx ? { ...x, account_no: e.target.value } : x)))
                  }
                  placeholder="Account No"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                />
                <input
                  type="text"
                  value={bk.branch}
                  onChange={(e) =>
                    setBankAccounts((prev) => prev.map((x, i) => (i === idx ? { ...x, branch: e.target.value } : x)))
                  }
                  placeholder="Branch"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={bk.account_type || 'Current'}
                  onChange={(e) =>
                    setBankAccounts((prev) => prev.map((x, i) => (i === idx ? { ...x, account_type: e.target.value } : x)))
                  }
                  placeholder="Type (Current/CC/SOD)"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-700">
                    <input
                      type="radio"
                      name="newPrimaryBank"
                      checked={Boolean(bk.is_primary)}
                      onChange={() =>
                        setBankAccounts((prev) => prev.map((x, i) => ({ ...x, is_primary: i === idx })))
                      }
                    />
                    Primary
                  </label>
                  {bankAccounts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setBankAccounts(bankAccounts.filter((_, i) => i !== idx))}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {coType === 'limited' ? (
            <div className="space-y-3 rounded-lg bg-slate-50 p-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-slate-600">Incorporation Date</label>
                  <input
                    type="date"
                    value={incorporationDate}
                    onChange={(e) => setIncorporationDate(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-600">Last AGM Date (if existing)</label>
                  <input
                    type="date"
                    value={lastAgmDate}
                    onChange={(e) => setLastAgmDate(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-600">Income Year End (NBR)</label>
                  <select
                    value={auditYearEnd.slice(5)}
                    onChange={(e) => {
                      const md = e.target.value;
                      const yr = md === '06-30' ? defaultFyEndYear - 1 : defaultFyEndYear - 1;
                      setAuditYearEnd(`${yr}-${md}`);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                  >
                    <option value="06-30">30 June (Standard BD FY)</option>
                    <option value="12-31">31 December (Bank / NBFI / Insurer)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-600">AOA Director Tenure (Yrs)</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={aoaTenure}
                    onChange={(e) => setAoaTenure(Number(e.target.value))}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-white px-3 py-2 text-[11px] text-slate-700">
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    <strong className="text-slate-900">Auto Govt Deadlines (NBR / RJSC):</strong>
                  </span>
                  <span>
                    Corp Tax: <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoLtdPreview.corpTaxDue)}</strong>
                  </span>
                  <span>
                    Trade License: <strong className="font-mono-tabular text-blue-800">{formatDateDMY(tradeLicenseExpiryFromYear(tradeLicenseYear))}</strong>
                  </span>
                  {autoLtdPreview.nextAgmDue && (
                    <span>
                      Next AGM: <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoLtdPreview.nextAgmDue)}</strong>
                    </span>
                  )}
                  {autoLtdPreview.agmOuterCeiling && (
                    <span>
                      15m AGM Cap: <strong className="font-mono-tabular text-amber-800">{formatDateDMY(autoLtdPreview.agmOuterCeiling)}</strong>
                    </span>
                  )}
                  {autoLtdPreview.auditReportDue && (
                    <span>
                      Audit (-21d): <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoLtdPreview.auditReportDue)}</strong>
                    </span>
                  )}
                  {autoLtdPreview.scheduleXDue && (
                    <span>
                      Schedule X (+21d): <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoLtdPreview.scheduleXDue)}</strong>
                    </span>
                  )}
                  {autoLtdPreview.rjscAuditFilingDue && (
                    <span>
                      RJSC Accts (+30d): <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoLtdPreview.rjscAuditFilingDue)}</strong>
                    </span>
                  )}
                  {autoLtdPreview.formXiiDue && (
                    <span>
                      Form XII: <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoLtdPreview.formXiiDue)}</strong>
                    </span>
                  )}
                  {bin.trim() && <span>Monthly VAT: <strong>15th</strong></span>}
                </div>
                <button
                  type="button"
                  onClick={() => setShowSroOverrides(!showSroOverrides)}
                  className="font-medium text-blue-700 hover:underline"
                >
                  {showSroOverrides ? 'Hide Overrides' : 'SRO / Statutory Override 🔒'}
                </button>
              </div>

              {showSroOverrides && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 border-t border-slate-200 pt-2">
                  <ProtectedOverrideInput
                    label="Corp Tax Override"
                    inputType="date"
                    value={corpTaxDue}
                    onChange={setCorpTaxDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                  <ProtectedOverrideInput
                    label="Next AGM Override"
                    inputType="date"
                    value={agmDue}
                    onChange={setAgmDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                  <ProtectedOverrideInput
                    label="Audit Report Override"
                    inputType="date"
                    value={auditDue}
                    onChange={setAuditDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                  <ProtectedOverrideInput
                    label="Schedule X Override"
                    inputType="date"
                    value={scheduleXDue}
                    onChange={setScheduleXDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                  <ProtectedOverrideInput
                    label="RJSC Accounts Override"
                    inputType="date"
                    value={rjscAuditDue}
                    onChange={setRjscAuditDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                  <ProtectedOverrideInput
                    label="Form XII Override"
                    inputType="date"
                    value={formXiiDue}
                    onChange={setFormXiiDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    <strong className="text-slate-900">Auto Govt Deadlines (NBR / City Corp):</strong>
                  </span>
                  <span>
                    Personal Tax (NBR Tax Day):{' '}
                    <strong className="font-mono-tabular text-blue-800">{formatDateDMY(autoPersonalTaxDue)}</strong>
                  </span>
                  <span>
                    Trade License:{' '}
                    <strong className="font-mono-tabular text-blue-800">
                      {formatDateDMY(tradeLicenseExpiryFromYear(tradeLicenseYear))}
                    </strong>
                  </span>
                  {bin.trim() && <span>Monthly VAT: <strong>15th</strong></span>}
                </div>
                <button
                  type="button"
                  onClick={() => setShowSroOverrides(!showSroOverrides)}
                  className="font-medium text-blue-700 hover:underline"
                >
                  {showSroOverrides ? 'Hide SRO Override' : 'NBR SRO Override 🔒'}
                </button>
              </div>
              {showSroOverrides && (
                <div className="max-w-xs pt-1">
                  <ProtectedOverrideInput
                    label={`NBR SRO Extended Due Date (Statutory: ${formatDateDMY(autoPersonalTaxDue)})`}
                    inputType="date"
                    value={personalTaxDue}
                    onChange={setPersonalTaxDue}
                    verifiedPassword={createOverridePw}
                    onPasswordVerified={setCreateOverridePw}
                  />
                </div>
              )}
            </div>
          )}

          {createError && <p className="text-xs font-medium text-red-700">{createError}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs">
              {t.common.cancel}
            </button>
            <button type="submit" className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white">
              {t.common.save}
            </button>
          </div>
        </form>
      )}

      {/* Unified Proprietor Tax Returns (Merged by Shared eTIN) */}
      {unifiedTinGroups.length > 0 && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
            <Users className="h-4 w-4 text-indigo-700" />
            {t.compliance.mergedTinTitle} ({unifiedTinGroups.length})
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {unifiedTinGroups.map((grp) => (
              <div key={grp.normalizedTin} className="rounded-lg border border-indigo-200 bg-white p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      eTIN: <span className="font-mono-tabular">{grp.displayTin}</span>
                      {grp.proprietorNames.length > 0 ? ` — ${grp.proprietorNames.join(', ')}` : ''}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {grp.companies.length} Proprietorship firms: {grp.companies.map((c) => c.name).join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (updatingTin === grp.normalizedTin) {
                        setUpdatingTin(null);
                      } else {
                        setUpdatingTin(grp.normalizedTin);
                        setTinFiledDate(todayYmd());
                        setTinNextDueOverride('');
                        setShowTinSroOverride(false);
                      }
                    }}
                    className="rounded border border-indigo-700 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                  >
                    {t.compliance.updateMergedTin}
                  </button>
                </div>
                <div className="text-[11px] text-slate-600">
                  Merged Tax Return Due (NBR):{' '}
                  <strong className="font-mono-tabular text-slate-900">
                    {grp.dueDate ? formatDateDMY(grp.dueDate) : formatDateDMY(autoPersonalTaxDue)}
                  </strong>
                </div>
                {updatingTin === grp.normalizedTin && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const autoNext = getNextNbrPersonalTaxDueAfterFiling(tinFiledDate, nbrMonthDay);
                      onRequirePassword(
                        'verify',
                        `Mark Proprietor Tax Return filed for eTIN ${grp.displayTin} (Next NBR Due: ${formatDateDMY(tinNextDueOverride || autoNext)})`,
                        async (password) => {
                          await apiRequest('/api/companies/unified-tin-return', {
                            method: 'POST',
                            body: {
                              etin: grp.displayTin,
                              personal_tax_due_date: tinNextDueOverride || undefined,
                              last_filed_date: tinFiledDate,
                              password,
                            },
                          });
                          setUpdatingTin(null);
                          await onRefresh();
                        }
                      );
                    }}
                    className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2"
                  >
                    <div>
                      <label className="mb-0.5 block text-[10px] text-slate-600">Return Filed Date</label>
                      <input
                        type="date"
                        required
                        value={tinFiledDate}
                        onChange={(e) => setTinFiledDate(e.target.value)}
                        className="rounded border border-slate-300 px-2 py-1 text-[11px] font-mono-tabular"
                      />
                    </div>
                    <div className="text-[11px] text-slate-700 pb-1">
                      Next NBR Tax Day (Auto):{' '}
                      <strong className="font-mono-tabular text-indigo-800">
                        {formatDateDMY(tinNextDueOverride || getNextNbrPersonalTaxDueAfterFiling(tinFiledDate, nbrMonthDay))}
                      </strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTinSroOverride(!showTinSroOverride)}
                      className="pb-1 text-[10px] font-medium text-indigo-700 hover:underline"
                    >
                      {showTinSroOverride ? 'Use Auto NBR' : 'SRO Override'}
                    </button>
                    {showTinSroOverride && (
                      <div>
                        <label className="mb-0.5 block text-[10px] text-slate-600">SRO Due Override</label>
                        <input
                          type="date"
                          value={tinNextDueOverride}
                          onChange={(e) => setTinNextDueOverride(e.target.value)}
                          className="rounded border border-slate-300 px-2 py-1 text-[11px] font-mono-tabular"
                        />
                      </div>
                    )}
                    <button type="submit" className="ml-auto rounded bg-indigo-700 px-3 py-1 text-[11px] font-semibold text-white">
                      {t.common.save}
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Overall Compliance Fee Summary Strip (All Own Companies) */}
      {data.companies.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
          <div>
            <div className="text-[10px] font-medium text-slate-500">
              {lang === 'bn' ? 'মোট কমপ্লায়েন্স খরচ' : 'All-Company Total'}
            </div>
            <div className="mt-0.5 font-mono-tabular text-sm font-bold text-slate-900">
              {formatBdt(globalFeeSummary.total)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-emerald-700">
              {lang === 'bn' ? 'পরিশোধিত' : 'Total Paid'}
            </div>
            <div className="mt-0.5 font-mono-tabular text-sm font-bold text-emerald-700">
              {formatBdt(globalFeeSummary.paid)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-red-700">
              {lang === 'bn' ? 'মোট বাকি (Due)' : 'Total Due'}
            </div>
            <div className={`mt-0.5 font-mono-tabular text-sm font-bold ${globalFeeSummary.due > 0 ? 'text-red-700' : 'text-slate-600'}`}>
              {formatBdt(globalFeeSummary.due)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-slate-500">
              {lang === 'bn' ? 'লাইসেন্স নবায়ন' : 'Renewal Fees'}
            </div>
            <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-800">
              {formatBdt(globalFeeSummary.renewal)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-slate-500">
              {lang === 'bn' ? 'RJSC ফি' : 'RJSC Fees'}
            </div>
            <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-800">
              {formatBdt(globalFeeSummary.rjsc)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-medium text-slate-500">
              {lang === 'bn' ? 'অডিট ফি' : 'Audit Fees'}
            </div>
            <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-800">
              {formatBdt(globalFeeSummary.audit)}
            </div>
          </div>
        </div>
      )}

      {!activeCompany ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          {data.companies.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Add a Limited Company or Proprietorship to track AGM, Audit, Form XII, Schedule X, VAT (15th), Trade License renewals, and uploaded company documents.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.companies.map((c) => {
                const countAlerts = allAlerts.filter((a) => a.companyId === c.id).length;
                const docCount = data.documents.filter((d) => d.entity_type === 'company' && d.entity_id === c.id).length;
                const coFees = allComplianceFees.filter((f) => f.company_id === c.id);
                const coDue = coFees.reduce(
                  (acc, f) => acc + Math.max(0, Number(f.total_bdt || 0) - Number(f.paid_amount_bdt || 0)),
                  0
                );
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(c.id);
                      setEditing(false);
                    }}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/30 space-y-2"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono-tabular font-semibold text-blue-800">
                          {c.company_code}
                          {c.company_short_code ? ` [${c.company_short_code}]` : ''}
                        </span>
                        <span className={countAlerts > 0 ? 'font-semibold text-amber-700' : 'text-slate-500'}>
                          {countAlerts > 0 ? `${countAlerts} alert(s)` : `${docCount} doc(s)`}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 line-clamp-2">
                        {getLocalizedText(lang, c.name, c.name_bn)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.company_type === 'limited' ? t.compliance.limited : t.compliance.proprietorship}
                        {c.etin ? ` · TIN ${c.etin}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px]">
                      {coDue > 0 ? (
                        <span className="font-mono-tabular font-semibold text-red-700">
                          Due {formatBdt(coDue)}
                        </span>
                      ) : (
                        <span className="text-slate-500">{docCount} document(s)</span>
                      )}
                      <span className="font-semibold text-blue-700">Open Workspace →</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Full-Screen Company Context Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setEditing(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {lang === 'bn' ? 'সকল কোম্পানি' : 'All Companies'}
              </button>
              {data.companies.length > 1 && (
                <select
                  aria-label="Switch company"
                  value={activeCompany.id}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (nextId > 0) {
                      setSelectedId(nextId);
                      setEditing(false);
                    }
                  }}
                  className="max-w-[340px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  {data.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.company_code} — {getLocalizedText(lang, c.name, c.name_bn)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span className="font-mono-tabular font-semibold text-slate-800">{activeCompany.company_code}</span>
                      {activeCompany.company_short_code && (
                        <span className="font-mono-tabular text-[11px] font-bold text-blue-800">
                          · {activeCompany.company_short_code}
                        </span>
                      )}
                      <span>·</span>
                      <span>{activeCompany.company_type === 'limited' ? t.compliance.limited : t.compliance.proprietorship}</span>
                      {activeCompany.psr_verified_fy && (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                          <span>·</span>
                          <ShieldCheck className="h-3 w-3" /> PSR Verified ({activeCompany.psr_verified_fy})
                        </span>
                      )}
                    </div>
                    <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                      {getLocalizedText(lang, activeCompany.name, activeCompany.name_bn)}
                    </h1>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      {activeCompany.company_type === 'limited' ? (
                        <>
                          <span>
                            Inc / Reg No:{' '}
                            <span className="font-mono-tabular font-medium text-slate-800">
                              {activeCompany.registration_no || '-'}
                            </span>
                          </span>
                          <span className="text-slate-300">·</span>
                          <span>
                            Inc Date:{' '}
                            <span className="font-mono-tabular">
                              {activeCompany.incorporation_date ? formatDateDMY(activeCompany.incorporation_date) : '-'}
                            </span>
                          </span>
                        </>
                      ) : (
                        <span>
                          {t.compliance.proprietorName}:{' '}
                          <strong className="text-slate-800">{activeCompany.proprietor_name || activeCompany.contact_person || '-'}</strong>
                        </span>
                      )}
                      <span className="text-slate-300">·</span>
                      <span>
                        eTIN: <span className="font-mono-tabular">{activeCompany.etin || '-'}</span>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span>
                        BIN: <span className="font-mono-tabular">{activeCompany.bin || '-'}</span>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span>
                        Trade License: <span className="font-mono-tabular">{activeCompany.trade_license_no || '-'}</span>
                        {activeCompany.trade_license_expiry ? ` (Exp: ${formatDateDMY(activeCompany.trade_license_expiry)})` : ''}
                      </span>
                    </div>

                    {/* Multi-Bank Accounts Display */}
                    {activeBanks.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {activeBanks.map((bk, idx) => (
                          <div
                            key={idx}
                            className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700"
                          >
                            <Landmark className="h-3 w-3 text-blue-700 shrink-0" />
                            <span className="font-semibold text-slate-900">{bk.bank_name || 'Bank'}</span>
                            <span className="font-mono-tabular">{bk.account_no}</span>
                            {bk.branch && <span className="text-slate-500">({bk.branch})</span>}
                            {bk.is_primary && <span className="font-semibold text-emerald-700">· Primary</span>}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Bangladesh Statutory Timeline Summary */}
                    <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-700">
                      {activeCompany.company_type === 'limited' ? (
                        <>
                          <span>
                            Next AGM (Sec.81):{' '}
                            <strong className="font-mono-tabular text-slate-900">
                              {activeCompany.next_agm_due_date ? formatDateDMY(activeCompany.next_agm_due_date) : '-'}
                            </strong>
                          </span>
                          {activeCompany.agm_outer_ceiling_date && (
                            <span>
                              15m Cap:{' '}
                              <strong className="font-mono-tabular text-amber-800">
                                {formatDateDMY(activeCompany.agm_outer_ceiling_date)}
                              </strong>
                            </span>
                          )}
                          <span>
                            Audit (-21d):{' '}
                            <strong className="font-mono-tabular">
                              {activeCompany.audit_report_due_date ? formatDateDMY(activeCompany.audit_report_due_date) : '-'}
                            </strong>
                          </span>
                          <span>
                            Schedule X (+21d):{' '}
                            <strong className="font-mono-tabular">
                              {activeCompany.schedule_x_due_date ? formatDateDMY(activeCompany.schedule_x_due_date) : '-'}
                            </strong>
                          </span>
                          <span>
                            RJSC Accts (+30d):{' '}
                            <strong className="font-mono-tabular">
                              {activeCompany.rjsc_audit_filing_due_date
                                ? formatDateDMY(activeCompany.rjsc_audit_filing_due_date)
                                : '-'}
                            </strong>
                          </span>
                          <span>
                            Corp Tax:{' '}
                            <strong className="font-mono-tabular">
                              {activeCompany.corp_tax_due_date ? formatDateDMY(activeCompany.corp_tax_due_date) : '-'}
                            </strong>
                          </span>
                        </>
                      ) : (
                        <span>
                          Proprietor Tax Return (NBR):{' '}
                          <strong className="font-mono-tabular text-slate-900">
                            {activeCompany.personal_tax_due_date ? formatDateDMY(activeCompany.personal_tax_due_date) : '-'}
                          </strong>
                        </span>
                      )}
                      <span>
                        PSR (IT Act Sec.264):{' '}
                        <strong className={activeCompany.psr_verified_fy ? 'text-emerald-700' : 'text-amber-700'}>
                          {activeCompany.psr_verified_fy || 'Pending Verification'}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenClient360(activeCompany)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> {t.common.client360}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openWhatsAppChat({
                          phone: activeCompany.contact_number,
                          text: buildComplianceWhatsAppMessage(activeCompany),
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                    </button>
                    {onOpenEmail && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenEmail({
                            to: activeCompany.email || '',
                            subject: `Compliance & Renewal Reminder — ${activeCompany.name}`,
                            body: buildComplianceWhatsAppMessage(activeCompany),
                            documents: docs,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        <Mail className="h-3.5 w-3.5" /> Email
                      </button>
                    )}
                    {onOpenAi && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenAi({
                            tab: 'draft',
                            kind: 'rjsc_cover_letter',
                            recipientEmail: activeCompany.email || '',
                            recipientPhone: activeCompany.contact_number || '',
                            contextText: buildComplianceWhatsAppMessage(activeCompany),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> AI Letter
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditForm({ ...activeCompany });
                        const existingBanks = parseBankAccountsJson(
                          activeCompany.bank_accounts_json,
                          activeCompany.bank_name,
                          activeCompany.bank_account_no,
                          activeCompany.bank_branch
                        );
                        setEditBanks(existingBanks.length > 0 ? existingBanks : [{ ...EMPTY_BANK_ROW }]);
                        setEditTradeYear(extractTradeLicenseYear(activeCompany.trade_license_expiry));
                        setEditOverridePw('');
                        setEditing(!editing);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" /> {t.common.edit}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onRequirePassword(
                          'delete',
                          `Delete company ${activeCompany.company_code}: ${activeCompany.name}`,
                          async (password) => {
                            await apiRequest(`/api/companies/${activeCompany.id}`, {
                              method: 'DELETE',
                              body: { password },
                            });
                            setSelectedId(null);
                            await onRefresh();
                          }
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> {t.common.delete}
                    </button>
                  </div>
                </div>

                {/* Company Alerts (3-month advance & 15th VAT penalty) */}
                {companyAlerts.length > 0 && (
                  <div className="space-y-1.5">
                    {companyAlerts.map((al, i) => (
                      <div
                        key={i}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                          al.severity === 'critical'
                            ? 'border-red-200 bg-red-50 text-red-900'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {al.label}
                        </span>
                        <span className="font-mono-tabular font-semibold">
                          Due: {formatDateDMY(al.dueDate)} ({al.daysLeft !== null && al.daysLeft < 0 ? `${Math.abs(al.daysLeft)}d overdue` : `${al.daysLeft}d left`})
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Quick Log Monthly VAT Return (15th Rule) */}
                {activeCompany.bin && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                    <div>
                      <span className="font-semibold text-slate-800">Monthly VAT Return (Due 15th): </span>
                      <span className="font-mono-tabular text-slate-600">
                        Last Filed Month: {activeCompany.vat_last_return_month || 'Not logged yet'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const currentMonth = new Date().toISOString().slice(0, 7);
                        onRequirePassword(
                          'verify',
                          `Record VAT Return filed for ${currentMonth} (${activeCompany.company_code})`,
                          async (password) => {
                            await apiRequest(`/api/companies/${activeCompany.id}`, {
                              method: 'PUT',
                              body: { vat_last_return_month: currentMonth, password },
                            });
                            await onRefresh();
                          }
                        );
                      }}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Mark Current Month VAT Filed
                    </button>
                  </div>
                )}

                {editing && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleanBanks = editBanks.filter((b) => b.bank_name.trim() || b.account_no.trim());
                      const primaryBank = cleanBanks.find((b) => b.is_primary) || cleanBanks[0];
                      const nextTradeExpiry =
                        tradeLicenseExpiryFromYear(editTradeYear) || editForm.trade_license_expiry || '';
                      onRequirePassword('verify', `Update compliance dates for ${activeCompany.name}`, async (password) => {
                        await apiRequest(`/api/companies/${activeCompany.id}`, {
                          method: 'PUT',
                          body: {
                            ...editForm,
                            trade_license_year: editTradeYear,
                            trade_license_expiry: nextTradeExpiry,
                            bank_name: primaryBank?.bank_name || '',
                            bank_account_no: primaryBank?.account_no || '',
                            bank_branch: primaryBank?.branch || '',
                            bank_accounts: cleanBanks,
                            password,
                          },
                        });
                        setEditing(false);
                        await onRefresh();
                      });
                    }}
                    className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-3 text-xs"
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded border border-slate-200 bg-white p-3">
                      <ProtectedOverrideInput
                        label="Company Code"
                        value={editForm.company_code || ''}
                        onChange={(val) => setEditForm({ ...editForm, company_code: val })}
                        verifiedPassword={editOverridePw}
                        onPasswordVerified={setEditOverridePw}
                      />
                      <ProtectedOverrideInput
                        label="Document Initials Short Code"
                        value={editForm.company_short_code || ''}
                        onChange={(val) => setEditForm({ ...editForm, company_short_code: val })}
                        verifiedPassword={editOverridePw}
                        onPasswordVerified={setEditOverridePw}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-slate-600">Company Name (English Primary)</label>
                        <input
                          type="text"
                          value={editForm.name || ''}
                          onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-600">কোম্পানির বাংলা নাম (Optional)</label>
                        <input
                          type="text"
                          value={editForm.name_bn || ''}
                          onChange={(e) => setEditForm({ ...editForm, name_bn: e.target.value })}
                          placeholder="বাংলায় কোম্পানির নাম"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-slate-600">Contact Phone</label>
                        <input
                          type="text"
                          value={editForm.contact_number || ''}
                          onChange={(e) => setEditForm({ ...editForm, contact_number: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-600">Client Email</label>
                        <input
                          type="email"
                          value={editForm.email || ''}
                          onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-600">PSR Verified FY (IT Act Sec. 264)</label>
                        <input
                          type="text"
                          value={editForm.psr_verified_fy || ''}
                          onChange={(e) => setEditForm({ ...editForm, psr_verified_fy: e.target.value })}
                          placeholder="e.g., 2025-2026"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="mb-1 block text-slate-600">eTIN</label>
                        <input
                          type="text"
                          value={editForm.etin || ''}
                          onChange={(e) => setEditForm({ ...editForm, etin: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-600">BIN</label>
                        <input
                          type="text"
                          value={editForm.bin || ''}
                          onChange={(e) => setEditForm({ ...editForm, bin: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-600">Trade License No</label>
                        <input
                          type="text"
                          value={editForm.trade_license_no || ''}
                          onChange={(e) => setEditForm({ ...editForm, trade_license_no: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-slate-600">
                          {t.compliance.tradeLicenseYear} ({formatDateDMY(tradeLicenseExpiryFromYear(editTradeYear)) || '-'})
                        </label>
                        <input
                          type="number"
                          min={2000}
                          max={2099}
                          value={editTradeYear}
                          onChange={(e) => setEditTradeYear(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                        />
                      </div>
                    </div>

                    {activeCompany.company_type === 'limited' ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-slate-600">Incorporation / Reg No</label>
                            <input
                              type="text"
                              value={editForm.registration_no || ''}
                              onChange={(e) => setEditForm({ ...editForm, registration_no: e.target.value })}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-slate-600">Incorporation Date</label>
                            <input
                              type="date"
                              value={editForm.incorporation_date || ''}
                              onChange={(e) => setEditForm({ ...editForm, incorporation_date: e.target.value })}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-slate-600">Last AGM Date</label>
                            <input
                              type="date"
                              value={editForm.last_agm_date || ''}
                              onChange={(e) => setEditForm({ ...editForm, last_agm_date: e.target.value })}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-white px-3 py-2 text-[11px] text-slate-700">
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            <span>
                              Next AGM: <strong className="font-mono-tabular">{formatDateDMY(editForm.next_agm_due_date) || 'Auto'}</strong>
                            </span>
                            <span>
                              Schedule X: <strong className="font-mono-tabular">{formatDateDMY(editForm.schedule_x_due_date) || 'Auto'}</strong>
                            </span>
                            <span>
                              RJSC Accts: <strong className="font-mono-tabular">{formatDateDMY(editForm.rjsc_audit_filing_due_date) || 'Auto'}</strong>
                            </span>
                            <span>
                              Audit Due: <strong className="font-mono-tabular">{formatDateDMY(editForm.audit_report_due_date) || 'Auto'}</strong>
                            </span>
                            <span>
                              Corp Tax: <strong className="font-mono-tabular">{formatDateDMY(editForm.corp_tax_due_date) || 'Auto'}</strong>
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                const calc = getRjscCompanyStatutoryDates({
                                  incorporationDate: editForm.incorporation_date,
                                  lastAgmDate: editForm.last_agm_date,
                                  auditYearEnd: editForm.audit_year_end,
                                  aoaTenureYears: editForm.aoa_tenure_years,
                                  formXiiLastUpdated: editForm.form_xii_last_updated,
                                });
                                setEditForm({
                                  ...editForm,
                                  corp_tax_due_date: calc.corpTaxDue,
                                  next_agm_due_date: calc.nextAgmDue || editForm.next_agm_due_date,
                                  agm_outer_ceiling_date: calc.agmOuterCeiling || editForm.agm_outer_ceiling_date,
                                  audit_report_due_date: calc.auditReportDue || editForm.audit_report_due_date,
                                  schedule_x_due_date: calc.scheduleXDue || editForm.schedule_x_due_date,
                                  rjsc_audit_filing_due_date: calc.rjscAuditFilingDue || editForm.rjsc_audit_filing_due_date,
                                  form_xii_due_date: calc.formXiiDue || editForm.form_xii_due_date,
                                });
                              }}
                              className="font-semibold text-blue-700 hover:underline"
                            >
                              Recalculate from NBR / RJSC Rules
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditShowSroOverrides(!editShowSroOverrides)}
                              className="text-slate-600 hover:underline"
                            >
                              {editShowSroOverrides ? 'Hide Overrides' : 'SRO Override'}
                            </button>
                          </div>
                        </div>

                        {editShowSroOverrides && (
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <div>
                              <label className="mb-1 block text-slate-600">Next AGM Due</label>
                              <input
                                type="date"
                                value={editForm.next_agm_due_date || ''}
                                onChange={(e) => setEditForm({ ...editForm, next_agm_due_date: e.target.value })}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-slate-600">Schedule X Due (AGM+21d)</label>
                              <input
                                type="date"
                                value={editForm.schedule_x_due_date || ''}
                                onChange={(e) => setEditForm({ ...editForm, schedule_x_due_date: e.target.value })}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-slate-600">RJSC Audited Accts (AGM+30d)</label>
                              <input
                                type="date"
                                value={editForm.rjsc_audit_filing_due_date || ''}
                                onChange={(e) => setEditForm({ ...editForm, rjsc_audit_filing_due_date: e.target.value })}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-slate-600">Audit Report Due</label>
                              <input
                                type="date"
                                value={editForm.audit_report_due_date || ''}
                                onChange={(e) => setEditForm({ ...editForm, audit_report_due_date: e.target.value })}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-slate-600">Corp Tax Due</label>
                              <input
                                type="date"
                                value={editForm.corp_tax_due_date || ''}
                                onChange={(e) => setEditForm({ ...editForm, corp_tax_due_date: e.target.value })}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-slate-600">Form XII Due</label>
                              <input
                                type="date"
                                value={editForm.form_xii_due_date || ''}
                                onChange={(e) => setEditForm({ ...editForm, form_xii_due_date: e.target.value })}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-slate-600">{t.compliance.proprietorName}</label>
                            <input
                              type="text"
                              value={editForm.proprietor_name || ''}
                              onChange={(e) => setEditForm({ ...editForm, proprietor_name: e.target.value })}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                            />
                          </div>
                          <div className="flex flex-col justify-end rounded border border-blue-200 bg-white px-3 py-1.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-600">
                                NBR Personal Tax Due:{' '}
                                <strong className="font-mono-tabular text-blue-800">
                                  {formatDateDMY(editForm.personal_tax_due_date || autoPersonalTaxDue)}
                                </strong>
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditForm({ ...editForm, personal_tax_due_date: autoPersonalTaxDue })}
                                  className="font-semibold text-blue-700 hover:underline"
                                >
                                  Reset to NBR Rule
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditShowSroOverrides(!editShowSroOverrides)}
                                  className="text-slate-600 hover:underline"
                                >
                                  {editShowSroOverrides ? 'Hide' : 'SRO Override'}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                        {editShowSroOverrides && (
                          <div className="max-w-xs">
                            <label className="mb-1 block text-slate-600">NBR SRO Extension Override</label>
                            <input
                              type="date"
                              value={editForm.personal_tax_due_date || ''}
                              onChange={(e) => setEditForm({ ...editForm, personal_tax_due_date: e.target.value })}
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Multi-Bank Edit Section */}
                    <div className="rounded border border-slate-200 bg-white p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800">{t.compliance.bankAccounts}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditBanks([...editBanks, { bank_name: '', account_no: '', branch: '', account_type: 'Current', is_primary: false }])
                          }
                          className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                        >
                          <Plus className="h-3.5 w-3.5" /> {t.compliance.addBankAccount}
                        </button>
                      </div>
                      {editBanks.map((bk, idx) => (
                        <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-5 items-center">
                          <input
                            type="text"
                            value={bk.bank_name}
                            onChange={(e) =>
                              setEditBanks((prev) => prev.map((x, i) => (i === idx ? { ...x, bank_name: e.target.value } : x)))
                            }
                            placeholder="Bank Name"
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                          <input
                            type="text"
                            value={bk.account_no}
                            onChange={(e) =>
                              setEditBanks((prev) => prev.map((x, i) => (i === idx ? { ...x, account_no: e.target.value } : x)))
                            }
                            placeholder="Account No"
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                          />
                          <input
                            type="text"
                            value={bk.branch}
                            onChange={(e) =>
                              setEditBanks((prev) => prev.map((x, i) => (i === idx ? { ...x, branch: e.target.value } : x)))
                            }
                            placeholder="Branch"
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                          <input
                            type="text"
                            value={bk.account_type || 'Current'}
                            onChange={(e) =>
                              setEditBanks((prev) => prev.map((x, i) => (i === idx ? { ...x, account_type: e.target.value } : x)))
                            }
                            placeholder="Type"
                            className="rounded border border-slate-300 px-2 py-1 text-xs"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-700">
                              <input
                                type="radio"
                                name="editPrimaryBank"
                                checked={Boolean(bk.is_primary)}
                                onChange={() =>
                                  setEditBanks((prev) => prev.map((x, i) => ({ ...x, is_primary: i === idx })))
                                }
                              />
                              Primary
                            </label>
                            {editBanks.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setEditBanks(editBanks.filter((_, i) => i !== idx))}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditing(false)} className="rounded border border-slate-300 bg-white px-3 py-1.5">
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-blue-700 px-3 py-1.5 font-semibold text-white">
                        {t.common.save} (Password)
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Entity-Aware Bangladesh Statutory Compliance Tracker (Income Tax / RJSC / Audit / Trade License / VAT / TIN-Linked) */}
              <ComplianceStatutoryPanel
                lang={lang}
                company={activeCompany}
                slots={data.complianceSlots || []}
                onOpenUpload={onOpenUpload}
                onRefresh={onRefresh}
              />

              {/* Compliance Fees & Expenses ("Takar Hisab") */}
              <ComplianceFeesCard
                lang={lang}
                company={activeCompany}
                fees={activeCompanyFees}
                onRequirePassword={onRequirePassword}
                onRefresh={onRefresh}
              />

              {/* Smart Company Documents (Active vs Archived Previous Years + Multi-PDF Email/WhatsApp) */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Building2 className="h-4 w-4 text-blue-700" />
                      {lang === 'bn'
                        ? `কোম্পানির ডকুমেন্ট (${activeDocs.length} সচল${archivedDocs.length > 0 ? ` · ${archivedDocs.length} পুরাতন` : ''})`
                        : `Company Documents (${activeDocs.length} active${archivedDocs.length > 0 ? ` · ${archivedDocs.length} archived` : ''})`}
                    </h3>
                    {activeDocs.length > 0 && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600">
                        <input
                          type="checkbox"
                          checked={selectedDocIds.length > 0 && selectedDocIds.length === activeDocs.length}
                          onChange={toggleSelectAllActiveDocs}
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        {lang === 'bn' ? 'সব বাছাই করুন' : 'Select All'}
                      </label>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenUpload('company', activeCompany.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <FileUp className="h-3.5 w-3.5" /> {lang === 'bn' ? 'ফাইল আপলোড (একাধিক)' : 'Upload File(s)'}
                  </button>
                </div>

                {/* Compliance Document Status Tracker */}
                {complianceDocTracker.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-800">
                          {lang === 'bn' ? 'কমপ্লায়েন্স ডকুমেন্ট স্ট্যাটাস' : 'Compliance Document Status Tracker'}
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 font-mono-tabular">
                          {complianceDocTracker.filter((s) => s.uploaded).length}/{complianceDocTracker.length}{' '}
                          {lang === 'bn' ? 'আপলোড সম্পন্ন' : 'ready'}
                        </span>
                      </div>
                      <span
                        className="inline-flex items-center gap-1 text-[10px] text-slate-500 font-mono-tabular truncate max-w-full"
                        title={complianceFolderHint}
                      >
                        <FolderOpen className="h-3 w-3 shrink-0 text-slate-400" />
                        {complianceFolderHint}
                      </span>
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                      {complianceDocTracker.map((slot) => (
                        <div
                          key={slot.category}
                          className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                            slot.uploaded
                              ? 'border-emerald-200 bg-white'
                              : 'border-amber-200 bg-amber-50/60'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-medium text-slate-800 truncate">
                              {slot.uploaded ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              ) : (
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                              )}
                              <span className="truncate">{lang === 'bn' ? slot.labelBn : slot.label}</span>
                            </div>
                            <div className="pl-5 text-[10px] text-slate-500 font-mono-tabular">
                              {slot.uploaded
                                ? `${slot.count} ${slot.count === 1 ? 'file' : 'files'}${
                                    slot.latestYear ? ` · valid ${slot.latestYear}` : ''
                                  }`
                                : lang === 'bn'
                                ? 'বাকি আছে / আপলোড নেই'
                                : 'Missing'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenUpload('company', activeCompany.id, slot.category)}
                            className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                              slot.uploaded
                                ? 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                : 'bg-blue-700 text-white hover:bg-blue-800'
                            }`}
                          >
                            {slot.uploaded ? '+ Add' : 'Upload'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Multi-select Action Bar */}
                {selectedDocObjects.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs">
                    <span className="font-semibold text-blue-900">
                      {selectedDocObjects.length} {lang === 'bn' ? 'টি ডকুমেন্ট বাছাইকৃত' : 'document(s) selected'}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {onOpenEmail && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenEmail({
                              to: activeCompany.email || '',
                              subject: `${activeCompany.name} — Documents (${selectedDocObjects.length})`,
                              body: buildMultiDocWhatsAppMessage(selectedDocObjects, activeCompany.name, lang).replace(/\*/g, ''),
                              documents: docs,
                              selectedDocIds: selectedDocObjects.map((d) => d.id),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800"
                        >
                          <Mail className="h-3 w-3" /> Email ({selectedDocObjects.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await downloadDocumentsForShare(selectedDocObjects);
                          openWhatsAppChat({
                            phone: activeCompany.contact_number,
                            text: buildMultiDocWhatsAppMessage(selectedDocObjects, activeCompany.name, lang),
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                      >
                        <MessageCircle className="h-3 w-3" /> WhatsApp ({selectedDocObjects.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadDocumentsForShare(selectedDocObjects)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3 w-3" /> Download PDF(s)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedDocIds([])}
                        className="text-[11px] font-medium text-slate-600 hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}

                {docs.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                    No documents uploaded for {getLocalizedText(lang, activeCompany.name, activeCompany.name_bn)} yet. Click "{t.documents.uploadDoc}" to attach MOA, AOA, Trade License, eTIN, VAT Returns, or Audit Reports.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {activeDocs.length === 0 && (
                      <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                        {lang === 'bn' ? 'সচল কোনো ডকুমেন্ট নেই — পুরাতন সংস্করণ নিচে দেখুন।' : 'No active documents — expand Archived / Previous Years below.'}
                      </div>
                    )}

                    {docsByCategory.map(([categoryLabel, groupDocs]) => (
                      <div key={categoryLabel} className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 border-b border-slate-100 pb-1">
                          <FileText className="h-3.5 w-3.5 text-blue-700" />
                          <span>{categoryLabel}</span>
                          <span className="font-mono-tabular text-[11px] text-slate-400">({groupDocs.length})</span>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {groupDocs.map((d) => (
                            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                              <div className="flex min-w-0 items-start gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={selectedDocIds.includes(d.id)}
                                  onChange={() => toggleDocSelection(d.id)}
                                  className="mt-1 h-3.5 w-3.5 shrink-0 rounded border-slate-300"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate font-medium text-slate-900">
                                      {getDocumentDisplayName(d, lang)}
                                    </span>
                                    {d.valid_until_year && (
                                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-emerald-800">
                                        Valid: {d.valid_until_year}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono-tabular">
                                    {d.formatted_filename} · {d.paper_target} · {formatBytes(d.optimized_size_bytes)}
                                  </div>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <a
                                  href={`/api/documents/${d.id}/download`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                                >
                                  Open
                                </a>
                                {onOpenEmail && (
                                  <button
                                    type="button"
                                    title="Email this PDF"
                                    onClick={() =>
                                      onOpenEmail({
                                        to: activeCompany.email || '',
                                        subject: `${activeCompany.name} — ${d.raw_name || d.formatted_filename}`,
                                        body: buildMultiDocWhatsAppMessage([d], activeCompany.name, lang).replace(/\*/g, ''),
                                        documents: docs,
                                        selectedDocIds: [d.id],
                                      })
                                    }
                                    className="rounded border border-blue-200 p-1 text-blue-700 hover:bg-blue-50"
                                  >
                                    <Mail className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title="Download PDF & share on WhatsApp"
                                  onClick={async () => {
                                    await downloadDocumentsForShare([d]);
                                    openWhatsAppChat({
                                      phone: activeCompany.contact_number,
                                      text: buildMultiDocWhatsAppMessage([d], activeCompany.name, lang),
                                    });
                                  }}
                                  className="rounded border border-emerald-200 p-1 text-emerald-700 hover:bg-emerald-50"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Archive (keep safe in previous years)"
                                  onClick={() => handleToggleArchiveDoc(d)}
                                  className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete document"
                                  onClick={() =>
                                    onRequirePassword('delete', `Delete document ${d.formatted_filename}`, async (password) => {
                                      await apiRequest(`/api/documents/${d.id}`, {
                                        method: 'DELETE',
                                        body: { password },
                                      });
                                      await onRefresh();
                                    })
                                  }
                                  className="p-1 text-slate-400 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}

                    {/* Collapsible Archive / Previous Years Section */}
                    {archivedDocs.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2">
                        <button
                          type="button"
                          onClick={() => setShowArchivedDocs((prev) => !prev)}
                          className="flex w-full items-center justify-between text-xs font-semibold text-amber-900"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Archive className="h-3.5 w-3.5" />
                            {lang === 'bn'
                              ? `পুরাতন সংস্করণ / আর্কাইভ (${archivedDocs.length})`
                              : `Archived / Previous Years (${archivedDocs.length})`}
                          </span>
                          {showArchivedDocs ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>
                        {showArchivedDocs && (
                          <div className="divide-y divide-amber-200/60 border-t border-amber-200 pt-1">
                            {archivedDocs.map((d) => (
                              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                                <div className="flex min-w-0 items-start gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={selectedDocIds.includes(d.id)}
                                    onChange={() => toggleDocSelection(d.id)}
                                    className="mt-1 h-3.5 w-3.5 shrink-0 rounded border-slate-300"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="truncate font-medium text-slate-800">
                                        {getDocumentDisplayName(d, lang)}
                                      </span>
                                      {d.valid_until_year && (
                                        <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-slate-700">
                                          Valid: {d.valid_until_year}
                                        </span>
                                      )}
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                        Archived
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 font-mono-tabular">
                                      {d.doc_category} · {d.formatted_filename}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <a
                                    href={`/api/documents/${d.id}/download`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                                  >
                                    Open
                                  </a>
                                  <button
                                    type="button"
                                    title="Restore to Active"
                                    onClick={() => handleToggleArchiveDoc(d)}
                                    className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
                                  >
                                    <ArchiveRestore className="h-3 w-3" /> Restore
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
        </div>
      )}
    </div>
  );
};
