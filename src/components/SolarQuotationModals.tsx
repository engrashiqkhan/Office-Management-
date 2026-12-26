import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  companyToSnapshot,
  formatBDT,
  formatUSD,
  getQuotationLayoutLabel,
} from '../lib/solarQuotation';
import type {
  Company,
  Project,
  SolarProductCatalogItem,
  SolarQuotationCompanySnapshot,
  SolarQuotationOption,
  SolarQuotationOptionalItem,
  SolarQuotationPackage,
  SolarQuotationPart,
  SolarQuotationTaxMode,
  SolarQuotationTerms,
  SolarQuotationWarning,
  SolarTaxSroRule,
} from '../types/office';

interface NewQuotationModalProps {
  companies: Company[];
  solarProjects: Project[];
  defaultProjectId?: number | null;
  onClose: () => void;
  onCreate: (payload: {
    company_id: number | null;
    company_snapshot: SolarQuotationCompanySnapshot;
    project_id: number | null;
    client_org: string;
    client_designation: string;
    client_address: string;
    project_address: string;
    capacity_kwp: number;
    tax_mode: SolarQuotationTaxMode;
    is_govt: boolean;
  }) => Promise<void>;
}

export const NewQuotationModal: React.FC<NewQuotationModalProps> = ({
  companies,
  solarProjects,
  defaultProjectId,
  onClose,
  onCreate,
}) => {
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    companies[0] ? String(companies[0].id) : 'manual'
  );
  const [manualName, setManualName] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualSignatory, setManualSignatory] = useState('');

  const [projectId, setProjectId] = useState<string>(defaultProjectId ? String(defaultProjectId) : '');
  const [clientOrg, setClientOrg] = useState('');
  const [clientDesignation, setClientDesignation] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [projectAddress, setProjectAddress] = useState('');
  const [capacityKwp, setCapacityKwp] = useState('');
  const [taxMode, setTaxMode] = useState<SolarQuotationTaxMode>('exclusive');
  const [isGovt, setIsGovt] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const chosenCompany =
    selectedCompanyId !== 'manual' ? companies.find((c) => String(c.id) === selectedCompanyId) || null : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (selectedCompanyId === 'manual' && !manualName.trim()) {
      setError('Please select a Company or enter the issuing company name.');
      return;
    }
    if (!clientOrg.trim()) {
      setError('Please enter Client Organization.');
      return;
    }
    const companySnapshot: SolarQuotationCompanySnapshot = chosenCompany
      ? companyToSnapshot(chosenCompany)
      : {
          company_id: null,
          name: manualName.trim(),
          company_type: '',
          address: manualAddress.trim(),
          phone: manualPhone.trim(),
          email: manualEmail.trim(),
          tin: '',
          bin: '',
          signatory_name: manualSignatory.trim(),
          signatory_designation: 'Authorized Signatory',
          signatory_cell: manualPhone.trim(),
        };

    setSaving(true);
    try {
      await onCreate({
        company_id: chosenCompany ? chosenCompany.id : null,
        company_snapshot: companySnapshot,
        project_id: projectId ? Number(projectId) : null,
        client_org: clientOrg.trim(),
        client_designation: clientDesignation.trim(),
        client_address: clientAddress.trim(),
        project_address: projectAddress.trim(),
        capacity_kwp: Math.max(0, Number(capacityKwp) || 0),
        tax_mode: taxMode,
        is_govt: isGovt,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create quotation.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">New Solar Price Quotation</h3>
            <p className="text-xs text-slate-500">Choose issuing company first — letterhead image can be attached later.</p>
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

        <form onSubmit={handleSubmit} className="max-h-[78vh] space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              1. Which Company will issue this quotation? *
            </label>
            <select
              value={selectedCompanyId}
              onChange={(e) => setSelectedCompanyId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {companies.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name} {c.company_type ? `— ${c.company_type}` : ''}
                </option>
              ))}
              <option value="manual">+ Enter another company manually</option>
            </select>
            {chosenCompany ? (
              <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <span className="font-medium text-slate-800">{chosenCompany.name}</span>
                {chosenCompany.address ? ` · ${chosenCompany.address}` : ''}
                {chosenCompany.contact_number ? ` · ${chosenCompany.contact_number}` : ''}
                {chosenCompany.email ? ` · ${chosenCompany.email}` : ''}
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                <input
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Company Name *"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
                <input
                  value={manualSignatory}
                  onChange={(e) => setManualSignatory(e.target.value)}
                  placeholder="Authorized Signatory"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
                <input
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  placeholder="Phone / Cell"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
                <input
                  value={manualEmail}
                  onChange={(e) => setManualEmail(e.target.value)}
                  placeholder="Email"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
                <input
                  value={manualAddress}
                  onChange={(e) => setManualAddress(e.target.value)}
                  placeholder="Office Address"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm sm:col-span-2"
                />
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">No upfront format lock:</span> start with Local items (BDT) inside the editor. You can add <span className="font-medium text-slate-800">Foreign Part (USD + Customs Duty + Foreign Service)</span>, <span className="font-medium text-slate-800">Turnkey Packages (BDT/Wp)</span>, or <span className="font-medium text-slate-800">Multiple Options</span> anytime — layout auto-detects automatically.
          </div>

          <div className="rounded-lg border border-slate-200 p-3.5">
            <div className="mb-2.5 text-xs font-semibold text-slate-800">
              2. Client &amp; System Details <span className="font-normal text-slate-500">(fields marked * are required)</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Client Organization *</label>
                <input
                  value={clientOrg}
                  onChange={(e) => setClientOrg(e.target.value)}
                  placeholder="e.g. Bangladesh Ansar & VDP / BGB"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">System Capacity (kWp)</label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={capacityKwp}
                  onChange={(e) => setCapacityKwp(e.target.value)}
                  placeholder="e.g. 250"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Client Designation</label>
                <input
                  value={clientDesignation}
                  onChange={(e) => setClientDesignation(e.target.value)}
                  placeholder="e.g. The Executive Engineer"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Link to Solar Project (Optional)</label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">Standalone (No Project — Individual Record)</option>
                  {solarProjects.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.project_code} — {p.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Client Address</label>
                <input
                  value={clientAddress}
                  onChange={(e) => setClientAddress(e.target.value)}
                  placeholder="Headquarters / Office Address"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Project Site Address</label>
                <input
                  value={projectAddress}
                  onChange={(e) => setProjectAddress(e.target.value)}
                  placeholder="Installation location"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">VAT & Tax Mode</label>
              <select
                value={taxMode}
                onChange={(e) => setTaxMode(e.target.value as SolarQuotationTaxMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="exclusive">Exclusive of VAT, Tax & AIT</option>
                <option value="inclusive">Inclusive of VAT & AIT</option>
                <option value="custom">Custom VAT / AIT Breakdown</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Governing Law Preset</label>
              <select
                value={isGovt ? 'govt' : 'private'}
                onChange={(e) => setIsGovt(e.target.value === 'govt')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="govt">Govt / Tender (PPR-2008 + Arbitration Act 2001)</option>
                <option value="private">Private Commercial (Bangladesh Law)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Quotation
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};

interface RevisionSaveModalProps {
  currentRevNo: number;
  onClose: () => void;
  onSave: (reason: string) => Promise<void>;
}

export const RevisionSaveModal: React.FC<RevisionSaveModalProps> = ({ currentRevNo, onClose, onSave }) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(reason.trim() || `Revised from R${currentRevNo} to R${currentRevNo + 1}`);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Save New Revision (R{currentRevNo} → R{currentRevNo + 1})
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 p-5">
          <p className="text-xs text-slate-600">
            The previous revision (R{currentRevNo}) stays locked in Revision History so you can always compare prices and diffs later.
          </p>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for revision (e.g. Updated USD rate, client requested Option C, added Lightning Arrester)..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save R{currentRevNo + 1}
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};

interface ExportLetterheadModalProps {
  quotationId: number;
  refNo: string;
  showHeader: boolean;
  topMarginMm: number;
  bottomMarginMm: number;
  footerNote: string;
  onUpdateSettings: (next: {
    export_show_company_header: number;
    export_top_margin_mm: number;
    export_bottom_margin_mm: number;
    export_footer_note: string;
  }) => Promise<void>;
  onClose: () => void;
}

export const ExportLetterheadModal: React.FC<ExportLetterheadModalProps> = ({
  quotationId,
  refNo,
  showHeader: initShow,
  topMarginMm: initTop,
  bottomMarginMm: initBottom,
  footerNote: initFooter,
  onUpdateSettings,
  onClose,
}) => {
  const [showHeader, setShowHeader] = useState(initShow);
  const [topMm, setTopMm] = useState(initTop || 38);
  const [bottomMm, setBottomMm] = useState(initBottom || 24);
  const [footerNote, setFooterNote] = useState(initFooter || '');
  const [downloading, setDownloading] = useState<'docx' | 'pdf' | null>(null);

  const handleDownload = async (format: 'docx' | 'pdf') => {
    setDownloading(format);
    try {
      await onUpdateSettings({
        export_show_company_header: showHeader ? 1 : 0,
        export_top_margin_mm: topMm,
        export_bottom_margin_mm: bottomMm,
        export_footer_note: footerNote,
      });
      const resp = await fetch(`/api/solar-quotations/${quotationId}/export/${format}`);
      if (!resp.ok) throw new Error('Export failed.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${refNo.replace(/[^a-zA-Z0-9._-]+/g, '_')}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-900">Export Quotation (Letterhead Margin Ready)</h3>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 p-5">
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={showHeader}
              onChange={(e) => setShowHeader(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              <span className="font-semibold text-slate-900">Show company text header on page 1</span>
              <br />
              Turn OFF when printing onto your pre-printed letterhead pad or attaching letterhead later.
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Top Letterhead Margin (mm)</label>
              <input
                type="number"
                min={10}
                max={80}
                value={topMm}
                onChange={(e) => setTopMm(Number(e.target.value) || 38)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Bottom Footer Margin (mm)</label>
              <input
                type="number"
                min={10}
                max={60}
                value={bottomMm}
                onChange={(e) => setBottomMm(Number(e.target.value) || 24)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Footer Label (optional)</label>
            <input
              value={footerNote}
              onChange={(e) => setFooterNote(e.target.value)}
              placeholder={refNo}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('docx')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {downloading === 'docx' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              Download Word (.docx)
            </button>
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {downloading === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Download PDF
            </button>
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};

interface CatalogItemModalProps {
  initial?: SolarProductCatalogItem | null;
  onClose: () => void;
  onSave: (payload: Partial<SolarProductCatalogItem>) => Promise<void>;
}

export const CatalogItemModal: React.FC<CatalogItemModalProps> = ({ initial, onClose, onSave }) => {
  const [name, setName] = useState(initial?.name || '');
  const [category, setCategory] = useState(initial?.category || 'Solar Panel');
  const [brandOrigin, setBrandOrigin] = useState(initial?.brand_origin || '');
  const [spec, setSpec] = useState(initial?.spec || '');
  const [unit, setUnit] = useState(initial?.unit || 'Pc');
  const [currency, setCurrency] = useState<'BDT' | 'USD'>(initial?.currency || 'BDT');
  const [defaultPart, setDefaultPart] = useState<SolarQuotationPart>(initial?.default_part || 'local');
  const [lastPrice, setLastPrice] = useState(String(initial?.last_unit_price ?? ''));
  const [warranty, setWarranty] = useState(initial?.default_warranty || '');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        category,
        brand_origin: brandOrigin.trim(),
        spec: spec.trim(),
        unit: unit.trim() || 'Pc',
        currency,
        default_part: defaultPart,
        last_unit_price: Math.max(0, Number(lastPrice) || 0),
        default_warranty: warranty.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-900">{initial ? 'Edit Product' : 'Add Product to Catalog'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Product Name *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm">
                <option>Solar Panel</option>
                <option>Inverter</option>
                <option>Battery / ESS</option>
                <option>Cable</option>
                <option>Switchgear / Protection</option>
                <option>Structure / Civil</option>
                <option>Service / Logistics</option>
                <option>Accessories</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Brand / Origin</label>
              <input value={brandOrigin} onChange={(e) => setBrandOrigin(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Default Part</label>
              <select
                value={defaultPart}
                onChange={(e) => {
                  const v = e.target.value as SolarQuotationPart;
                  setDefaultPart(v);
                  setCurrency(v === 'local' ? 'BDT' : 'USD');
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="local">Local Part (BDT)</option>
                <option value="foreign_dutiable">Foreign Dutiable (USD)</option>
                <option value="foreign_service">Foreign Service Non-Dutiable (USD)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Unit</label>
              <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Pc / Set / W / M / Job" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Unit Price ({currency})</label>
              <input type="number" min="0" step="0.01" value={lastPrice} onChange={(e) => setLastPrice(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Default Warranty</label>
              <input value={warranty} onChange={(e) => setWarranty(e.target.value)} placeholder="e.g. 5 Years" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Short Spec (optional)</label>
              <input value={spec} onChange={(e) => setSpec(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Product
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};

interface SroEditorModalProps {
  sro: SolarTaxSroRule;
  onClose: () => void;
  onSave: (patch: Partial<SolarTaxSroRule>) => Promise<void>;
}

export const SroEditorModal: React.FC<SroEditorModalProps> = ({ sro, onClose, onSave }) => {
  const [sroNo, setSroNo] = useState(sro.sro_no);
  const [effectiveDate, setEffectiveDate] = useState(sro.effective_date);
  const [hsCodes, setHsCodes] = useState(sro.hs_codes);
  const [govtDuty, setGovtDuty] = useState(String(sro.govt_duty_exempted_pct));
  const [commDuty, setCommDuty] = useState(String(sro.commercial_duty_pct));
  const [eqVat, setEqVat] = useState(String(sro.local_supply_vat_pct));
  const [srvVat, setSrvVat] = useState(String(sro.service_install_vat_pct));
  const [ait, setAit] = useState(String(sro.ait_pct));
  const [autoCheck, setAutoCheck] = useState(Boolean(sro.auto_check_enabled));
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        sro_no: sroNo.trim(),
        effective_date: effectiveDate.trim(),
        hs_codes: hsCodes.trim(),
        govt_duty_exempted_pct: Number(govtDuty) || 0,
        commercial_duty_pct: Number(commDuty) || 0,
        local_supply_vat_pct: Number(eqVat) || 0,
        service_install_vat_pct: Number(srvVat) || 0,
        ait_pct: Number(ait) || 0,
        auto_check_enabled: autoCheck ? 1 : 0,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-900">Edit Bangladesh Solar Tax / VAT / Duty SRO</h3>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">SRO No. / Reference</label>
              <input value={sroNo} onChange={(e) => setSroNo(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Effective Date</label>
              <input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Govt. Duty-Exempted %</label>
              <input type="number" step="0.1" value={govtDuty} onChange={(e) => setGovtDuty(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Commercial Import Duty %</label>
              <input type="number" step="0.1" value={commDuty} onChange={(e) => setCommDuty(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Local Supply VAT %</label>
              <input type="number" step="0.1" value={eqVat} onChange={(e) => setEqVat(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Service / Install VAT %</label>
              <input type="number" step="0.1" value={srvVat} onChange={(e) => setSrvVat(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">AIT %</label>
              <input type="number" step="0.1" value={ait} onChange={(e) => setAit(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums" />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">HS Codes</label>
              <input value={hsCodes} onChange={(e) => setHsCodes(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={autoCheck} onChange={(e) => setAutoCheck(e.target.checked)} />
            Enable daily online SRO auto-check
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Update SRO
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};

// ---------- SMART "ADD ANOTHER OPTION" CHOICE MODAL ----------

interface AddOptionChoiceModalProps {
  sourceCode: string;
  sourceTitle: string;
  nextCode: string;
  onClose: () => void;
  onDuplicate: () => void;
  onBlank: () => void;
}

export const AddOptionChoiceModal: React.FC<AddOptionChoiceModalProps> = ({
  sourceCode,
  sourceTitle,
  nextCode,
  onClose,
  onDuplicate,
  onBlank,
}) => {
  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Add {nextCode}</h3>
            <p className="text-xs text-slate-500">How should we create this option?</p>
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

        <div className="space-y-3 p-5">
          <button
            type="button"
            onClick={() => {
              onDuplicate();
              onClose();
            }}
            className="w-full rounded-xl border border-slate-900 bg-slate-900 p-4 text-left text-white transition hover:bg-slate-800"
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Copy className="h-4 w-4" />
              Duplicate {sourceCode} &amp; Edit
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
              Copies all items from &quot;{sourceTitle}&quot; keeping exact same unit prices so identical products never trigger price mismatches. Just edit or remove what changes.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              onBlank();
              onClose();
            }}
            className="w-full rounded-xl border border-slate-200 bg-white p-4 text-left text-slate-900 transition hover:border-slate-400 hover:bg-slate-50"
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Plus className="h-4 w-4" />
              Start a Blank New Option
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              Starts clean with Local items (BDT) only. Add Foreign Part (USD) &amp; Customs Duty anytime if needed.
            </p>
          </button>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};

// ---------- SMART EXCEL / CSV IMPORT & AI VERIFICATION MODAL ----------

interface ExcelPreviewPayload {
  ref_no: string;
  quote_date: string;
  client_org: string;
  client_designation: string;
  client_name: string;
  client_address: string;
  project_address: string;
  subject: string;
  intro_text: string;
  capacity_kwp: number;
  fx_rate_usd_bdt: number;
  govt_duty_pct: number;
  commercial_duty_pct: number;
  tax_mode: SolarQuotationTaxMode;
  equipment_vat_pct: number;
  service_vat_pct: number;
  ait_pct: number;
  options: SolarQuotationOption[];
  packages: SolarQuotationPackage[];
  optional_items: SolarQuotationOptionalItem[];
  terms: SolarQuotationTerms;
  verification_notes: string[];
}

interface ExcelImportQuotationModalProps {
  companies: Company[];
  solarProjects: Project[];
  onClose: () => void;
  onImported: (quotationId: number) => Promise<void>;
}

export const ExcelImportQuotationModal: React.FC<ExcelImportQuotationModalProps> = ({
  companies,
  solarProjects,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    companies[0] ? String(companies[0].id) : 'manual'
  );
  const [manualCompanyName, setManualCompanyName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [sheetsSummary, setSheetsSummary] = useState<Array<{ name: string; rows: number }>>([]);
  const [preview, setPreview] = useState<ExcelPreviewPayload | null>(null);
  const [headlineTotalBdt, setHeadlineTotalBdt] = useState(0);
  const [warnings, setWarnings] = useState<SolarQuotationWarning[]>([]);

  const chosenCompany =
    selectedCompanyId !== 'manual' ? companies.find((c) => String(c.id) === selectedCompanyId) || null : null;

  const handleParseExcel = async () => {
    setError('');
    if (selectedCompanyId === 'manual' && !manualCompanyName.trim()) {
      setError('Please select or enter the issuing Company first.');
      return;
    }
    if (!selectedFile) {
      setError('Please choose an .xlsx or .csv file.');
      return;
    }

    setParsing(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      if (chosenCompany) {
        fd.append('company_id', String(chosenCompany.id));
        fd.append('company_name', chosenCompany.name);
      } else {
        fd.append('company_name', manualCompanyName.trim());
      }
      const res = await apiRequest<{
        ok: boolean;
        error?: string;
        sheetsSummary: Array<{ name: string; rows: number }>;
        preview: ExcelPreviewPayload;
        headlineTotalBdt: number;
        warnings: SolarQuotationWarning[];
      }>('/api/solar-quotations/import-excel', {
        method: 'POST',
        formData: fd,
      });
      if (!res.ok || !res.preview) {
        setError(res.error || 'AI could not parse this Excel file.');
        return;
      }
      setSheetsSummary(res.sheetsSummary || []);
      setPreview(res.preview);
      setHeadlineTotalBdt(res.headlineTotalBdt || 0);
      setWarnings(res.warnings || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel upload & AI verification failed.');
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmCreate = async () => {
    if (!preview) return;
    setError('');
    setSaving(true);
    try {
      const companySnapshot: SolarQuotationCompanySnapshot = chosenCompany
        ? companyToSnapshot(chosenCompany)
        : {
            company_id: null,
            name: manualCompanyName.trim(),
            company_type: '',
            address: '',
            phone: '',
            email: '',
            tin: '',
            bin: '',
            signatory_name: '',
            signatory_designation: 'Authorized Signatory',
            signatory_cell: '',
          };

      const res = await apiRequest<{ quotation: { id: number } }>('/api/solar-quotations', {
        method: 'POST',
        body: {
          company_id: chosenCompany ? chosenCompany.id : null,
          company_snapshot: companySnapshot,
          project_id: projectId ? Number(projectId) : null,
          ref_no: preview.ref_no,
          quote_date: preview.quote_date,
          client_org: preview.client_org,
          client_designation: preview.client_designation,
          client_name: preview.client_name,
          client_address: preview.client_address,
          project_address: preview.project_address,
          subject: preview.subject,
          intro_text: preview.intro_text,
          capacity_kwp: preview.capacity_kwp,
          fx_rate_usd_bdt: preview.fx_rate_usd_bdt,
          govt_duty_pct: preview.govt_duty_pct,
          commercial_duty_pct: preview.commercial_duty_pct,
          tax_mode: preview.tax_mode,
          equipment_vat_pct: preview.equipment_vat_pct,
          service_vat_pct: preview.service_vat_pct,
          ait_pct: preview.ait_pct,
          options: preview.options,
          packages: preview.packages,
          optional_items: preview.optional_items,
          terms: preview.terms,
          notes: `Imported from Excel (${selectedFile?.name || 'spreadsheet'}) & AI verified.`,
        },
      });
      await onImported(res.quotation.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create quotation from preview.');
    } finally {
      setSaving(false);
    }
  };

  const updatePreviewItemPart = (optId: string, itemId: string, part: SolarQuotationPart) => {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            options: prev.options.map((o) =>
              o.id === optId
                ? {
                    ...o,
                    include_foreign_part: part !== 'local' ? true : o.items.some((i) => i.id !== itemId && i.part !== 'local'),
                    items: o.items.map((it) => (it.id === itemId ? { ...it, part } : it)),
                  }
                : o
            ),
          }
        : prev
    );
  };

  const removePreviewItem = (optId: string, itemId: string) => {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            options: prev.options.map((o) =>
              o.id === optId ? { ...o, items: o.items.filter((it) => it.id !== itemId) } : o
            ),
          }
        : prev
    );
  };

  return (
    <SafeModalBackdrop onClose={onClose}>
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
              Import Excel Quotation (AI Verify &amp; Auto-Map)
            </h3>
            <p className="text-xs text-slate-500">
              Upload any .xlsx or .csv quotation — AI reads all sheets, separates Foreign Dutiable / Service / Local / Optional items, and checks mismatches before saving.
            </p>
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

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}

          {!preview ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">1. Issuing Company *</label>
                  <select
                    value={selectedCompanyId}
                    onChange={(e) => setSelectedCompanyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                    <option value="manual">+ Enter company manually</option>
                  </select>
                  {selectedCompanyId === 'manual' && (
                    <input
                      value={manualCompanyName}
                      onChange={(e) => setManualCompanyName(e.target.value)}
                      placeholder="Issuing Company Name *"
                      className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Link to Solar Project (Optional)</label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Standalone (No Project)</option>
                    {solarProjects.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.project_code} — {p.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div
                onClick={() => fileRef.current?.click()}
                className="cursor-pointer rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center transition hover:border-slate-900 hover:bg-white"
              >
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    setError('');
                  }}
                />
                <Upload className="mx-auto mb-2 h-8 w-8 text-slate-400" />
                <div className="text-sm font-semibold text-slate-800">
                  {selectedFile ? selectedFile.name : 'Click to select your Excel (.xlsx) or CSV file'}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {selectedFile
                    ? `${(selectedFile.size / 1024).toFixed(1)} KB ready for AI verification`
                    : 'Supports single or multi-sheet quotations (Option A/B/C, Foreign USD + Duty + Local BDT, Turnkey Packages, Optional Box).'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                <span>Want a clean starting Excel format?</span>
                <a
                  href="/api/solar-quotations/excel-template"
                  className="inline-flex items-center gap-1.5 font-semibold text-slate-900 hover:underline"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Sample Template (.xlsx)
                </a>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs">
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4" />
                    AI Extracted &amp; Ready for Your Verification
                  </div>
                  <div className="mt-0.5 text-emerald-800">
                    Layout: <strong>{getQuotationLayoutLabel(preview.options, preview.packages)}</strong>
                    {sheetsSummary.length > 0 && ` · Sheets read: ${sheetsSummary.map((s) => `${s.name} (${s.rows}r)`).join(', ')}`}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums text-emerald-900">
                  <div className="text-[11px] text-emerald-700">Estimated Headline Total</div>
                  <div className="text-sm font-bold">{formatBDT(headlineTotalBdt)}</div>
                </div>
              </div>

              {/* Editable Key Metadata */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Client Organization</label>
                  <input
                    value={preview.client_org}
                    onChange={(e) => setPreview({ ...preview, client_org: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Ref No</label>
                  <input
                    value={preview.ref_no}
                    onChange={(e) => setPreview({ ...preview, ref_no: e.target.value })}
                    placeholder="Auto"
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Capacity (kWp)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={preview.capacity_kwp}
                    onChange={(e) => setPreview({ ...preview, capacity_kwp: Number(e.target.value) || 0 })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">FX (1 USD = BDT)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={preview.fx_rate_usd_bdt}
                    onChange={(e) => setPreview({ ...preview, fx_rate_usd_bdt: Number(e.target.value) || 125 })}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
              </div>

              {/* AI Notes + Warnings */}
              {(preview.verification_notes.length > 0 || warnings.length > 0) && (
                <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Sparkles className="h-3.5 w-3.5 text-amber-700" />
                    AI Verification Notes &amp; Checks ({preview.verification_notes.length + warnings.length})
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
                    {preview.verification_notes.map((n, i) => (
                      <li key={`n_${i}`}>{n}</li>
                    ))}
                    {warnings.map((w) => (
                      <li key={w.id} className="font-medium text-rose-800">
                        <AlertTriangle className="mr-1 inline h-3 w-3" />
                        {w.title}: {w.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Extracted Options & Items Preview */}
              <div className="space-y-3">
                {preview.options.map((opt) => (
                  <div key={opt.id} className="overflow-hidden rounded-lg border border-slate-200">
                    <div className="flex items-center justify-between bg-slate-900 px-3 py-2 text-xs text-white">
                      <span className="font-semibold">
                        {opt.code} — {opt.title}
                      </span>
                      <span className="text-[11px] text-slate-300">{opt.items.length} item(s)</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="w-36 px-2 py-1.5">Part (Verify)</th>
                            <th className="px-2 py-1.5">Description</th>
                            <th className="px-2 py-1.5">Brand</th>
                            <th className="px-2 py-1.5 text-right">Qty</th>
                            <th className="px-2 py-1.5">Unit</th>
                            <th className="px-2 py-1.5 text-right">Unit Price</th>
                            <th className="w-8 px-1 py-1.5" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {opt.items.map((it) => (
                            <tr key={it.id}>
                              <td className="px-2 py-1">
                                <select
                                  value={it.part}
                                  onChange={(e) => updatePreviewItemPart(opt.id, it.id, e.target.value as SolarQuotationPart)}
                                  className="w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-[11px]"
                                >
                                  <option value="local">Local (BDT)</option>
                                  <option value="foreign_dutiable">Foreign (Dutiable USD)</option>
                                  <option value="foreign_service">Foreign (Service USD)</option>
                                </select>
                              </td>
                              <td className="px-2 py-1 font-medium text-slate-800">{it.description}</td>
                              <td className="px-2 py-1 text-slate-500">{it.brand_origin || '—'}</td>
                              <td className="px-2 py-1 text-right tabular-nums">{it.qty ?? '—'}</td>
                              <td className="px-2 py-1 text-slate-500">{it.unit}</td>
                              <td className="px-2 py-1 text-right font-mono tabular-nums">
                                {it.price_flag === 'normal'
                                  ? it.part === 'local'
                                    ? formatBDT(it.unit_price || 0)
                                    : formatUSD(it.unit_price || 0)
                                  : it.price_flag.replace('_', ' ')}
                              </td>
                              <td className="px-1 py-1 text-center">
                                <button
                                  type="button"
                                  onClick={() => removePreviewItem(opt.id, it.id)}
                                  className="text-slate-400 hover:text-rose-600"
                                  title="Remove row"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}

                {preview.packages.length > 0 && (
                  <div className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="mb-1.5 font-semibold text-slate-800">Extracted Turnkey Packages ({preview.packages.length})</div>
                    <div className="flex flex-wrap gap-3 text-slate-700">
                      {preview.packages.map((p) => (
                        <div key={p.id} className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1">
                          <strong>{p.code}</strong>: {p.name} — <span className="font-mono tabular-nums">BDT {p.rate_bdt_per_wp}/Wp</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {preview.optional_items.length > 0 && (
                  <div className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="mb-1.5 font-semibold text-slate-800">
                      Extracted Optional / If Required Box ({preview.optional_items.length})
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                      {preview.optional_items.map((o) => (
                        <li key={o.id}>
                          <strong>{o.category}:</strong> {o.description} ({o.price_flag.replace('_', ' ')})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div>
            {preview && (
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setWarnings([]);
                  setSheetsSummary([]);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                ← Choose Different File
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            {!preview ? (
              <button
                type="button"
                disabled={parsing || !selectedFile}
                onClick={handleParseExcel}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {parsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {parsing ? 'AI Reading & Verifying...' : 'Upload & Verify with AI'}
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmCreate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Confirm &amp; Open in Editor
              </button>
            )}
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
