import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateDMY, getActiveBdFiscalEndYear, todayYmd } from '../lib/dateUtils';
import type { Company, ComplianceFee, ComplianceFeeStatus, ComplianceFeeType, Language } from '../types/office';

export const COMPLIANCE_FEE_LABELS: Record<ComplianceFeeType, { en: string; bn: string; presetTitle: string }> = {
  trade_license: { en: 'Trade License Renewal', bn: 'ট্রেড লাইসেন্স নবায়ন', presetTitle: 'Trade License Renewal Fee' },
  rjsc_annual: { en: 'RJSC Annual / Schedule X', bn: 'RJSC বার্ষিক / শিডিউল X', presetTitle: 'RJSC Annual Filing / Schedule X Fee' },
  rjsc_filing: { en: 'RJSC Form XII / Filing', bn: 'RJSC ফর্ম XII / ফাইলিং', presetTitle: 'RJSC Form XII / Statutory Filing Fee' },
  audit_fee: { en: 'Audit Fee', bn: 'অডিট ফি', presetTitle: 'Annual External Audit Fee' },
  tax_fee: { en: 'Income Tax Fee', bn: 'আয়কর / ট্যাক্স ফি', presetTitle: 'Corporate / Income Tax Filing Fee' },
  vat_fee: { en: 'Monthly VAT / Mushak', bn: 'মাসিক ভ্যাট / মূসক', presetTitle: 'Monthly VAT / Mushak-9.1 Fee' },
  license_renewal: { en: 'Other License Renewal', bn: 'অন্যান্য নবায়ন ফি', presetTitle: 'IRC / ERC / Chamber Renewal Fee' },
  legal_court_fee: { en: 'Court / AGM Condonation', bn: 'কোর্ট / AGM কনডোনেশন', presetTitle: 'High Court / Legal Compliance Fee' },
  other: { en: 'Other Expense', bn: 'অন্যান্য খরচ', presetTitle: 'Compliance Expense' },
};

export const formatBdt = (amount: number): string => {
  const num = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return `৳${num.toLocaleString('en-BD', { maximumFractionDigits: 0 })}`;
};

interface ComplianceFeesCardProps {
  lang: Language;
  company: Company;
  fees: ComplianceFee[];
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

const FEE_TYPE_KEYS: ComplianceFeeType[] = [
  'trade_license',
  'rjsc_annual',
  'rjsc_filing',
  'audit_fee',
  'tax_fee',
  'vat_fee',
  'license_renewal',
  'legal_court_fee',
  'other',
];

export const ComplianceFeesCard: React.FC<ComplianceFeesCardProps> = ({
  lang,
  company,
  fees,
  onRequirePassword,
  onRefresh,
}) => {
  const fyEnd = getActiveBdFiscalEndYear();
  const defaultFy = `${fyEnd - 1}-${fyEnd}`;

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [filterType, setFilterType] = useState<'all' | string>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Form fields
  const [feeType, setFeeType] = useState<ComplianceFeeType>('trade_license');
  const [title, setTitle] = useState('');
  const [fiscalYear, setFiscalYear] = useState(defaultFy);
  const [govtFee, setGovtFee] = useState('');
  const [profFee, setProfFee] = useState('');
  const [penaltyFee, setPenaltyFee] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [status, setStatus] = useState<ComplianceFeeStatus>('paid');
  const [paidDate, setPaidDate] = useState(todayYmd());
  const [dueDate, setDueDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Bank / Pay Order');
  const [challanRef, setChallanRef] = useState('');
  const [receiptNo, setReceiptNo] = useState('');
  const [notes, setNotes] = useState('');

  const computedTotal = useMemo(() => {
    return (Number(govtFee) || 0) + (Number(profFee) || 0) + (Number(penaltyFee) || 0);
  }, [govtFee, profFee, penaltyFee]);

  const companyTotals = useMemo(() => {
    let govt = 0;
    let prof = 0;
    let penalty = 0;
    let total = 0;
    let paid = 0;
    for (const f of fees) {
      govt += Number(f.govt_fee_bdt || 0);
      prof += Number(f.professional_fee_bdt || 0);
      penalty += Number(f.penalty_bdt || 0);
      total += Number(f.total_bdt || 0);
      paid += Number(f.paid_amount_bdt || 0);
    }
    return { govt, prof, penalty, total, paid, due: Math.max(0, total - paid) };
  }, [fees]);

  const filteredFees = useMemo(() => {
    if (filterType === 'all') return fees;
    return fees.filter((f) => f.fee_type === filterType);
  }, [fees, filterType]);

  const resetForm = () => {
    setEditingId(null);
    setFeeType('trade_license');
    setTitle('');
    setFiscalYear(defaultFy);
    setGovtFee('');
    setProfFee('');
    setPenaltyFee('');
    setPaidAmount('');
    setStatus('paid');
    setPaidDate(todayYmd());
    setDueDate('');
    setPaymentMethod('Bank / Pay Order');
    setChallanRef('');
    setReceiptNo('');
    setNotes('');
    setError('');
  };

  const applyPreset = (typeKey: ComplianceFeeType) => {
    setFeeType(typeKey);
    const meta = COMPLIANCE_FEE_LABELS[typeKey];
    if (!editingId && (!title.trim() || Object.values(COMPLIANCE_FEE_LABELS).some((m) => m.presetTitle === title))) {
      setTitle(meta.presetTitle);
    }
    setShowForm(true);
  };

  const startEdit = (f: ComplianceFee) => {
    setEditingId(f.id);
    setFeeType((FEE_TYPE_KEYS.includes(f.fee_type as ComplianceFeeType) ? f.fee_type : 'other') as ComplianceFeeType);
    setTitle(f.title);
    setFiscalYear(f.fiscal_year || defaultFy);
    setGovtFee(f.govt_fee_bdt ? String(f.govt_fee_bdt) : '');
    setProfFee(f.professional_fee_bdt ? String(f.professional_fee_bdt) : '');
    setPenaltyFee(f.penalty_bdt ? String(f.penalty_bdt) : '');
    setPaidAmount(f.paid_amount_bdt ? String(f.paid_amount_bdt) : '');
    setStatus(f.status);
    setPaidDate(f.paid_date || '');
    setDueDate(f.due_date || '');
    setPaymentMethod(f.payment_method || 'Bank / Pay Order');
    setChallanRef(f.challan_ref || '');
    setReceiptNo(f.receipt_no || '');
    setNotes(f.notes || '');
    setError('');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError(lang === 'bn' ? 'খরচের শিরোনাম লিখুন।' : 'Fee title is required.');
      return;
    }
    if (computedTotal <= 0) {
      setError(lang === 'bn' ? 'অন্তত একটি ফি-এর পরিমাণ (৳) লিখুন।' : 'Enter at least one fee amount (৳).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const resolvedPaid =
        paidAmount.trim() !== ''
          ? Number(paidAmount) || 0
          : status === 'paid'
            ? computedTotal
            : 0;
      const body = {
        fee_type: feeType,
        title: title.trim(),
        fiscal_year: fiscalYear.trim(),
        govt_fee_bdt: Number(govtFee) || 0,
        professional_fee_bdt: Number(profFee) || 0,
        penalty_bdt: Number(penaltyFee) || 0,
        paid_amount_bdt: resolvedPaid,
        status,
        paid_date: paidDate,
        due_date: dueDate,
        payment_method: paymentMethod.trim(),
        challan_ref: challanRef.trim(),
        receipt_no: receiptNo.trim(),
        notes: notes.trim(),
      };
      if (editingId) {
        await apiRequest(`/api/companies/${company.id}/fees/${editingId}`, { method: 'PUT', body });
      } else {
        await apiRequest(`/api/companies/${company.id}/fees`, { method: 'POST', body });
      }
      resetForm();
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save fee entry.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async (f: ComplianceFee) => {
    try {
      await apiRequest(`/api/companies/${company.id}/fees/${f.id}`, {
        method: 'PUT',
        body: {
          status: 'paid',
          paid_amount_bdt: f.total_bdt,
          paid_date: todayYmd(),
        },
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update payment status.');
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Banknote className="h-4 w-4 text-emerald-700" />
            {lang === 'bn'
              ? `কমপ্লায়েন্স টাকার হিসাব (${fees.length})`
              : `Compliance Fees & Expenses (${fees.length})`}
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {lang === 'bn'
              ? 'ট্রেড লাইসেন্স নবায়ন, RJSC ফি, অডিট ফি, ট্যাক্স/ভ্যাট ও জরিমানার পূর্ণ হিসাব।'
              : 'Track renewal fees, RJSC filing fees, audit fees, tax/VAT payments, challan numbers, and dues.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (showForm && !editingId) {
              setShowForm(false);
            } else {
              resetForm();
              setShowForm(true);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
        >
          <Plus className="h-3.5 w-3.5" />
          {lang === 'bn' ? 'ফি / খরচ যোগ করুন' : 'Add Fee / Expense'}
        </button>
      </div>

      {/* Company Fee Summary Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-xs">
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">{lang === 'bn' ? 'মোট খরচ' : 'Total Cost'}</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-bold text-slate-900">{formatBdt(companyTotals.total)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">{lang === 'bn' ? 'সরকারি ফি' : 'Govt / Challan'}</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-800">{formatBdt(companyTotals.govt)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">{lang === 'bn' ? 'অডিট / সার্ভিস' : 'Audit / Service'}</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-800">{formatBdt(companyTotals.prof)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-[10px] font-medium text-slate-500">{lang === 'bn' ? 'জরিমানা' : 'Penalty / Late'}</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-semibold text-amber-800">{formatBdt(companyTotals.penalty)}</div>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
          <div className="text-[10px] font-medium text-emerald-800">{lang === 'bn' ? 'পরিশোধিত' : 'Paid'}</div>
          <div className="mt-0.5 font-mono-tabular text-sm font-bold text-emerald-800">{formatBdt(companyTotals.paid)}</div>
        </div>
        <div
          className={`rounded-lg border px-3 py-2 ${
            companyTotals.due > 0 ? 'border-red-200 bg-red-50/70' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className={`text-[10px] font-medium ${companyTotals.due > 0 ? 'text-red-800' : 'text-slate-500'}`}>
            {lang === 'bn' ? 'বাকি (Due)' : 'Due / Pending'}
          </div>
          <div
            className={`mt-0.5 font-mono-tabular text-sm font-bold ${
              companyTotals.due > 0 ? 'text-red-700' : 'text-slate-600'
            }`}
          >
            {formatBdt(companyTotals.due)}
          </div>
        </div>
      </div>

      {/* Add / Edit Fee Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-lg border border-emerald-200 bg-emerald-50/30 p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-emerald-200/70 pb-2">
            <span className="font-semibold text-slate-900">
              {editingId
                ? lang === 'bn'
                  ? 'ফি এন্ট্রি এডিট করুন'
                  : 'Edit Fee Entry'
                : lang === 'bn'
                  ? 'নতুন কমপ্লায়েন্স ফি / খরচ যোগ করুন'
                  : 'Log Compliance Fee / Expense'}
            </span>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="rounded p-1 text-slate-500 hover:bg-white hover:text-slate-800"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Quick Category Presets */}
          {!editingId && (
            <div className="flex flex-wrap gap-1.5">
              {FEE_TYPE_KEYS.map((key) => {
                const active = feeType === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyPreset(key)}
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {lang === 'bn' ? COMPLIANCE_FEE_LABELS[key].bn : COMPLIANCE_FEE_LABELS[key].en}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'খরচের শিরোনাম *' : 'Title / Description *'}
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Trade License Renewal FY 2026-27"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'ধরন' : 'Category'}
              </label>
              <select
                value={feeType}
                onChange={(e) => setFeeType(e.target.value as ComplianceFeeType)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                {FEE_TYPE_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {lang === 'bn' ? COMPLIANCE_FEE_LABELS[key].bn : COMPLIANCE_FEE_LABELS[key].en}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'অর্থবছর (FY)' : 'Fiscal Year'}
              </label>
              <input
                type="text"
                value={fiscalYear}
                onChange={(e) => setFiscalYear(e.target.value)}
                placeholder="2025-2026"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'সরকারি ফি / চালান (৳)' : 'Govt Fee / Challan (৳)'}
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={govtFee}
                onChange={(e) => setGovtFee(e.target.value)}
                placeholder="0"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'অডিট / সার্ভিস ফি (৳)' : 'Audit / Service Fee (৳)'}
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={profFee}
                onChange={(e) => setProfFee(e.target.value)}
                placeholder="0"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'জরিমানা / লেট ফি (৳)' : 'Late Fee / Penalty (৳)'}
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={penaltyFee}
                onChange={(e) => setPenaltyFee(e.target.value)}
                placeholder="0"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1">
              <div className="text-[10px] font-medium text-slate-500">{lang === 'bn' ? 'মোট (Auto)' : 'Total (Auto)'}</div>
              <div className="font-mono-tabular text-sm font-bold text-slate-900">{formatBdt(computedTotal)}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'পেমেন্ট অবস্থা' : 'Payment Status'}
              </label>
              <select
                value={status}
                onChange={(e) => {
                  const next = e.target.value as ComplianceFeeStatus;
                  setStatus(next);
                  if (next === 'paid' && computedTotal > 0) setPaidAmount(String(computedTotal));
                  if (next === 'unpaid') setPaidAmount('0');
                }}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="paid">{lang === 'bn' ? 'পরিশোধিত (Paid)' : 'Paid'}</option>
                <option value="partial">{lang === 'bn' ? 'আংশিক (Partial)' : 'Partial'}</option>
                <option value="unpaid">{lang === 'bn' ? 'বাকি (Unpaid)' : 'Unpaid'}</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'পরিশোধিত টাকা (৳)' : 'Paid Amount (৳)'}
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={paidAmount}
                onChange={(e) => setPaidAmount(e.target.value)}
                placeholder={status === 'paid' ? String(computedTotal) : '0'}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'পরিশোধের তারিখ' : 'Paid Date'}
              </label>
              <input
                type="date"
                value={paidDate}
                onChange={(e) => setPaidDate(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'শেষ তারিখ (Due)' : 'Due Date (Optional)'}
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'মাধ্যম' : 'Payment Method'}
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="Bank / Pay Order">Bank / Pay Order</option>
                <option value="Sonali e-Pay / A-Challan">Sonali e-Pay / A-Challan</option>
                <option value="Cash">Cash</option>
                <option value="Cheque">Cheque</option>
                <option value="bKash / Nagad">bKash / Nagad</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'চালান / রেফারেন্স নং' : 'Challan / Pay-Order Ref'}
              </label>
              <input
                type="text"
                value={challanRef}
                onChange={(e) => setChallanRef(e.target.value)}
                placeholder="e.g., A-Challan 2600..."
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] font-medium text-slate-700">
                {lang === 'bn' ? 'মানি রিসিট নং' : 'Receipt / Voucher No'}
              </label>
              <input
                type="text"
                value={receiptNo}
                onChange={(e) => setReceiptNo(e.target.value)}
                placeholder="Optional"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={lang === 'bn' ? 'অতিরিক্ত নোট (ঐচ্ছিক)...' : 'Optional note (bank branch, vendor, audit firm name)...'}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-700">{error}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              {lang === 'bn' ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {busy ? 'Saving...' : editingId ? (lang === 'bn' ? 'আপডেট করুন' : 'Update Fee') : lang === 'bn' ? 'হিসাবে যোগ করুন' : 'Save Fee'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      {fees.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterType('all')}
              className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                filterType === 'all' ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 text-slate-600'
              }`}
            >
              {lang === 'bn' ? 'সব' : 'All'} ({fees.length})
            </button>
            {Array.from(new Set(fees.map((f) => f.fee_type))).map((typeKey) => {
              const meta = COMPLIANCE_FEE_LABELS[typeKey as ComplianceFeeType];
              const count = fees.filter((f) => f.fee_type === typeKey).length;
              return (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => setFilterType(typeKey)}
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    filterType === typeKey ? 'border-emerald-700 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'
                  }`}
                >
                  {meta ? (lang === 'bn' ? meta.bn : meta.en) : typeKey} ({count})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Fee Ledger List */}
      {fees.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
          {lang === 'bn'
            ? `${company.name}-এর কোনো ফি বা খরচের হিসাব এখনো যোগ করা হয়নি। "ফি / খরচ যোগ করুন" বাটনে ক্লিক করে ট্রেড লাইসেন্স, RJSC বা অডিট ফি লিখুন।`
            : `No fee or expense records logged for ${company.name} yet. Click "Add Fee / Expense" to track Trade License renewal, RJSC filing fees, or Audit fees.`}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2 pr-3">{lang === 'bn' ? 'খাত / বিবরণ' : 'Fee Item'}</th>
                <th className="py-2 px-2 text-right">{lang === 'bn' ? 'সরকারি' : 'Govt'}</th>
                <th className="py-2 px-2 text-right">{lang === 'bn' ? 'সার্ভিস' : 'Service'}</th>
                <th className="py-2 px-2 text-right">{lang === 'bn' ? 'জরিমানা' : 'Penalty'}</th>
                <th className="py-2 px-2 text-right">{lang === 'bn' ? 'মোট' : 'Total'}</th>
                <th className="py-2 px-2 text-center">{lang === 'bn' ? 'অবস্থা' : 'Status'}</th>
                <th className="py-2 pl-2 text-right">{lang === 'bn' ? 'অ্যাকশন' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFees.map((f) => {
                const meta = COMPLIANCE_FEE_LABELS[f.fee_type as ComplianceFeeType];
                const dueAmt = Math.max(0, Number(f.total_bdt || 0) - Number(f.paid_amount_bdt || 0));
                return (
                  <tr key={f.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{f.title}</div>
                      <div className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-slate-500">
                        <span>{meta ? (lang === 'bn' ? meta.bn : meta.en) : f.fee_type}</span>
                        {f.fiscal_year && <span className="font-mono-tabular">FY {f.fiscal_year}</span>}
                        {f.paid_date && <span className="font-mono-tabular">Paid: {formatDateDMY(f.paid_date)}</span>}
                        {!f.paid_date && f.due_date && (
                          <span className="font-mono-tabular text-amber-700">Due: {formatDateDMY(f.due_date)}</span>
                        )}
                        {f.challan_ref && <span className="font-mono-tabular">Ref: {f.challan_ref}</span>}
                        {f.payment_method && <span>· {f.payment_method}</span>}
                      </div>
                      {f.notes && <div className="mt-0.5 text-[10px] text-slate-500">{f.notes}</div>}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-700">{formatBdt(f.govt_fee_bdt)}</td>
                    <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-700">{formatBdt(f.professional_fee_bdt)}</td>
                    <td className="py-2.5 px-2 text-right font-mono-tabular text-amber-800">
                      {f.penalty_bdt > 0 ? formatBdt(f.penalty_bdt) : '-'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-tabular font-semibold text-slate-900">
                      <div>{formatBdt(f.total_bdt)}</div>
                      {dueAmt > 0 && (
                        <div className="text-[10px] font-medium text-red-600">Due {formatBdt(dueAmt)}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${
                          f.status === 'paid'
                            ? 'bg-emerald-50 text-emerald-800'
                            : f.status === 'partial'
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {f.status === 'paid'
                          ? lang === 'bn'
                            ? 'পরিশোধিত'
                            : 'Paid'
                          : f.status === 'partial'
                            ? lang === 'bn'
                              ? 'আংশিক'
                              : 'Partial'
                            : lang === 'bn'
                              ? 'বাকি'
                              : 'Unpaid'}
                      </span>
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {f.status !== 'paid' && (
                          <button
                            type="button"
                            onClick={() => handleMarkPaid(f)}
                            title={lang === 'bn' ? 'পরিশোধিত মার্ক করুন' : 'Mark Paid'}
                            className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {lang === 'bn' ? 'পেইড' : 'Pay'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEdit(f)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          title="Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onRequirePassword(
                              'delete',
                              `Delete compliance fee "${f.title}" (${formatBdt(f.total_bdt)})`,
                              async (password) => {
                                await apiRequest(`/api/companies/${company.id}/fees/${f.id}`, {
                                  method: 'DELETE',
                                  body: { password },
                                });
                                await onRefresh();
                              }
                            )
                          }
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Delete"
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
      )}
    </div>
  );
};
