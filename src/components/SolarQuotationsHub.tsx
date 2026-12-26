import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBDT, getQuotationLayoutLabel, safeParseJson } from '../lib/solarQuotation';
import { SolarQuotationEditor } from './SolarQuotationEditor';
import {
  CatalogItemModal,
  ExcelImportQuotationModal,
  NewQuotationModal,
  SroEditorModal,
} from './SolarQuotationModals';
import type {
  Company,
  Project,
  SolarProductCatalogItem,
  SolarQuotation,
  SolarQuotationCompanySnapshot,
  SolarQuotationOption,
  SolarQuotationPackage,
  SolarQuotationRevision,
  SolarQuotationWarning,
  SolarTaxSroRule,
} from '../types/office';

interface SolarQuotationsHubProps {
  companies: Company[];
  solarProjects: Project[];
  initialTab?: 'quotations' | 'catalog';
  onOpenProject: (projectId: number) => void;
  onRefreshBootstrap: () => Promise<void>;
}

export const SolarQuotationsHub: React.FC<SolarQuotationsHubProps> = ({
  companies,
  solarProjects,
  initialTab = 'quotations',
  onOpenProject,
  onRefreshBootstrap,
}) => {
  const [subTab, setSubTab] = useState<'quotations' | 'catalog'>(initialTab);
  const [quotations, setQuotations] = useState<SolarQuotation[]>([]);
  const [catalog, setCatalog] = useState<SolarProductCatalogItem[]>([]);
  const [activeSro, setActiveSro] = useState<SolarTaxSroRule | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [activeQuotation, setActiveQuotation] = useState<SolarQuotation | null>(null);
  const [activeRevisions, setActiveRevisions] = useState<SolarQuotationRevision[]>([]);

  const [showNewModal, setShowNewModal] = useState(false);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [editingCatalog, setEditingCatalog] = useState<SolarProductCatalogItem | null>(null);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [showSroModal, setShowSroModal] = useState(false);
  const [checkingSro, setCheckingSro] = useState(false);
  const [sroMessage, setSroMessage] = useState('');

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);

  const loadAll = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [qRes, cRes] = await Promise.all([
        apiRequest<{ quotations: SolarQuotation[]; sro: SolarTaxSroRule | null }>('/api/solar-quotations'),
        apiRequest<{ items: SolarProductCatalogItem[] }>('/api/solar-product-catalog'),
      ]);
      setQuotations(qRes.quotations || []);
      setActiveSro(qRes.sro || null);
      setCatalog(cRes.items || []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load quotations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const openQuotation = async (id: number) => {
    const res = await apiRequest<{ quotation: SolarQuotation; revisions: SolarQuotationRevision[] }>(
      `/api/solar-quotations/${id}`
    );
    setActiveQuotation(res.quotation);
    setActiveRevisions(res.revisions || []);
  };

  const filteredQuotations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quotations.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      const comp = safeParseJson<SolarQuotationCompanySnapshot>(item.company_snapshot_json, {
        company_id: null, name: '', company_type: '', address: '', phone: '', email: '', tin: '', bin: '',
        signatory_name: '', signatory_designation: '', signatory_cell: '',
      });
      return (
        item.ref_no.toLowerCase().includes(q) ||
        item.client_org.toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q) ||
        comp.name.toLowerCase().includes(q)
      );
    });
  }, [quotations, search, statusFilter]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.brand_origin.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    );
  }, [catalog, search]);

  const handleCheckSroOnline = async () => {
    setCheckingSro(true);
    setSroMessage('');
    try {
      const res = await apiRequest<{ message: string; sro: SolarTaxSroRule | null }>('/api/solar-tax-sro/check-online', {
        method: 'POST',
        body: { force: true },
      });
      if (res.sro) setActiveSro(res.sro);
      setSroMessage(res.message || 'Checked.');
    } catch (err) {
      setSroMessage(err instanceof Error ? err.message : 'Check failed.');
    } finally {
      setCheckingSro(false);
    }
  };

  const deleteQuotation = async (id: number) => {
    await apiRequest(`/api/solar-quotations/${id}`, { method: 'DELETE' });
    setQuotations((prev) => prev.filter((x) => x.id !== id));
  };

  const deleteCatalogItem = async (id: number) => {
    await apiRequest(`/api/solar-product-catalog/${id}`, { method: 'DELETE' });
    setCatalog((prev) => prev.filter((x) => x.id !== id));
  };

  if (activeQuotation) {
    return (
      <SolarQuotationEditor
        quotation={activeQuotation}
        revisions={activeRevisions}
        companies={companies}
        catalog={catalog}
        allQuotations={quotations}
        activeSro={activeSro}
        onBack={() => {
          setActiveQuotation(null);
          loadAll();
        }}
        onSaved={(updated, revs) => {
          setActiveQuotation(updated);
          setActiveRevisions(revs);
          setQuotations((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          apiRequest<{ items: SolarProductCatalogItem[] }>('/api/solar-product-catalog')
            .then((r) => setCatalog(r.items || []))
            .catch(() => {});
        }}
        onConvertedToProject={async (projectId) => {
          await onRefreshBootstrap();
          setActiveQuotation(null);
          await loadAll();
          onOpenProject(projectId);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('quotations')}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${
              subTab === 'quotations' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Price Quotations ({quotations.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${
              subTab === 'catalog' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Product Catalog &amp; SRO ({catalog.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={subTab === 'quotations' ? 'Search ref, client, company...' : 'Search product, brand...'}
              className="w-56 rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>
          {subTab === 'quotations' ? (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="Draft">Draft</option>
                <option value="Sent">Sent</option>
                <option value="Revised">Revised</option>
                <option value="Under Negotiation">Under Negotiation</option>
                <option value="Accepted">Accepted</option>
                <option value="Lost">Lost</option>
                <option value="Expired">Expired</option>
              </select>
              <button
                type="button"
                onClick={() => setShowExcelModal(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Import Excel (AI)
              </button>
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                New Quotation
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingCatalog(null);
                setShowCatalogModal(true);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Product
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {loadError}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-xs text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading quotations...
        </div>
      ) : subTab === 'quotations' ? (
        filteredQuotations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
            <FileText className="mx-auto mb-2.5 h-9 w-9 text-slate-300" />
            <div className="text-sm font-semibold text-slate-800">No solar price quotations yet</div>
            <p className="mx-auto mt-1 max-w-xl text-xs text-slate-500">
              Start cleanly without locking into any rigid format — start with Local items, then add Foreign Part (USD + Duty + Foreign Service), Turnkey Packages, or Multiple Options whenever needed. Or upload an existing Excel quotation for AI verification.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                New Quotation
              </button>
              <button
                type="button"
                onClick={() => setShowExcelModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Import from Excel (.xlsx / .csv) with AI
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Ref / Date</th>
                    <th className="px-3 py-2.5">Issuing Company</th>
                    <th className="px-3 py-2.5">Client / Scope</th>
                    <th className="px-3 py-2.5">Format</th>
                    <th className="px-3 py-2.5 text-right">Headline Total</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredQuotations.map((q) => {
                    const comp = safeParseJson<SolarQuotationCompanySnapshot>(q.company_snapshot_json, {
                      company_id: null, name: '', company_type: '', address: '', phone: '', email: '', tin: '', bin: '',
                      signatory_name: '', signatory_designation: '', signatory_cell: '',
                    });
                    const warns = safeParseJson<SolarQuotationWarning[]>(q.warnings_json, []);
                    const errCount = warns.filter((w) => w.level === 'error').length;
                    return (
                      <tr key={q.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <button type="button" onClick={() => openQuotation(q.id)} className="font-semibold text-slate-900 hover:underline">
                            {q.ref_no} · R{q.revision_no}
                          </button>
                          <div className="text-[11px] text-slate-500">{q.quote_date}</div>
                        </td>
                        <td className="px-3 py-3 text-slate-700">{comp.name || '—'}</td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">{q.client_org || q.client_name || 'Standalone Quote'}</div>
                          <div className="text-[11px] text-slate-500">
                            {q.capacity_kwp ? `${q.capacity_kwp} kWp · ` : ''}
                            {q.project_title ? `Project: ${q.project_title}` : 'Individual (no project)'}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-slate-600">
                          {getQuotationLayoutLabel(
                            safeParseJson<SolarQuotationOption[]>(q.options_json, []),
                            safeParseJson<SolarQuotationPackage[]>(q.packages_json, [])
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatBDT(q.total_summary_bdt)}
                        </td>
                        <td className="px-3 py-3">
                          <div className="text-slate-700">
                            {q.status}
                            {errCount > 0 && (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 text-rose-600" title={`${errCount} price mismatch(es)`}>
                                <AlertTriangle className="h-3 w-3" /> {errCount}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openQuotation(q.id)}
                              className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteQuotation(q.id)}
                              className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Delete quotation"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <div className="space-y-4">
          {/* Bangladesh Solar Tax / VAT / Duty SRO Card */}
          {activeSro && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Bangladesh Solar Tax / VAT / Import Duty SRO Registry</h4>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {activeSro.sro_no} · Effective: {activeSro.effective_date} · Last checked: {activeSro.last_checked_at ? activeSro.last_checked_at.slice(0, 10) : 'Not checked yet'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSroModal(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit Rates
                  </button>
                  <button
                    type="button"
                    disabled={checkingSro}
                    onClick={handleCheckSroOnline}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {checkingSro ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    Check Latest SRO Online
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs sm:grid-cols-5">
                <div>
                  <div className="text-slate-500">Govt. Duty-Exempted</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">{activeSro.govt_duty_exempted_pct}%</div>
                </div>
                <div>
                  <div className="text-slate-500">Commercial Duty</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">{activeSro.commercial_duty_pct}%</div>
                </div>
                <div>
                  <div className="text-slate-500">Local Supply VAT</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">{activeSro.local_supply_vat_pct}%</div>
                </div>
                <div>
                  <div className="text-slate-500">Service / Install VAT</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">{activeSro.service_install_vat_pct}%</div>
                </div>
                <div>
                  <div className="text-slate-500">AIT</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">{activeSro.ait_pct}%</div>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>HS Codes: {activeSro.hs_codes}</span>
                <span className="flex gap-3">
                  {safeParseJson<Array<{ title: string; url: string }>>(activeSro.sources_json, []).slice(0, 2).map((s) => (
                    <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-slate-700 hover:underline">
                      {s.title} <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </span>
              </div>
              {sroMessage && <p className="mt-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">{sroMessage}</p>}
            </div>
          )}

          {/* Reusable Product Catalog Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700">
              Reusable Solar Product Catalog (auto-populated &amp; updated whenever quotations are saved)
            </div>
            {filteredCatalog.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-400">
                Catalog is empty. Products are added automatically as you save quotations, or click &quot;Add Product&quot;.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-2">Product</th>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Brand / Origin</th>
                      <th className="px-3 py-2">Unit</th>
                      <th className="px-3 py-2 text-right">Last Rate</th>
                      <th className="px-3 py-2">Warranty</th>
                      <th className="px-3 py-2">Last Company / Ref</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCatalog.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-medium text-slate-900">{item.name}</td>
                        <td className="px-3 py-2.5 text-slate-600">{item.category}</td>
                        <td className="px-3 py-2.5 text-slate-600">{item.brand_origin || '—'}</td>
                        <td className="px-3 py-2.5 text-slate-600">{item.unit}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {item.currency} {item.last_unit_price.toLocaleString('en-US')}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{item.default_warranty || '—'}</td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-500">
                          {item.last_company_name || '—'} {item.last_quotation_ref ? `· ${item.last_quotation_ref}` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatalog(item);
                                setShowCatalogModal(true);
                              }}
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteCatalogItem(item.id)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {showNewModal && (
        <NewQuotationModal
          companies={companies}
          solarProjects={solarProjects}
          onClose={() => setShowNewModal(false)}
          onCreate={async (payload) => {
            const res = await apiRequest<{ quotation: SolarQuotation }>('/api/solar-quotations', {
              method: 'POST',
              body: payload,
            });
            await loadAll();
            await openQuotation(res.quotation.id);
          }}
        />
      )}

      {showExcelModal && (
        <ExcelImportQuotationModal
          companies={companies}
          solarProjects={solarProjects}
          onClose={() => setShowExcelModal(false)}
          onImported={async (quotationId) => {
            await loadAll();
            await openQuotation(quotationId);
          }}
        />
      )}

      {showCatalogModal && (
        <CatalogItemModal
          initial={editingCatalog}
          onClose={() => setShowCatalogModal(false)}
          onSave={async (payload) => {
            if (editingCatalog) {
              await apiRequest(`/api/solar-product-catalog/${editingCatalog.id}`, {
                method: 'PUT',
                body: payload,
              });
            } else {
              await apiRequest('/api/solar-product-catalog', {
                method: 'POST',
                body: payload,
              });
            }
            const r = await apiRequest<{ items: SolarProductCatalogItem[] }>('/api/solar-product-catalog');
            setCatalog(r.items || []);
          }}
        />
      )}

      {showSroModal && activeSro && (
        <SroEditorModal
          sro={activeSro}
          onClose={() => setShowSroModal(false)}
          onSave={async (patch) => {
            const res = await apiRequest<{ sro: SolarTaxSroRule }>('/api/solar-tax-sro', {
              method: 'PUT',
              body: patch,
            });
            setActiveSro(res.sro);
          }}
        />
      )}
    </div>
  );
};
