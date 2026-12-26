import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileWarning, MessageCircle, Save, Scale, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  computeNiActDeadlines,
  diffDaysFromToday,
  formatDateDMY,
  parseNiActSteps,
} from '../lib/dateUtils';
import { openWhatsAppChat } from '../lib/whatsapp';
import type { AiDraftSeed } from './AiAssistantDrawer';
import type { CourtCase, Language, NiActSteps } from '../types/office';

interface NiActTrackerPanelProps {
  lang: Language;
  courtCase: CourtCase;
  clientPhone?: string;
  onOpenAi?: (seed: AiDraftSeed) => void;
  onRefresh: () => Promise<void>;
}

const DISHONOUR_REASONS = [
  'Insufficient Funds',
  'Exceeds Arrangement',
  'Account Closed',
  'Payment Stopped by Drawer',
  'Signature Differs / Mismatch',
  'Refer to Drawer',
  'Other',
];

function deadlineChip(ymd: string, done: boolean, labelDone: string) {
  if (!ymd) return { text: 'Set date above', cls: 'text-slate-400' };
  if (done) return { text: `${formatDateDMY(ymd)} · ${labelDone}`, cls: 'text-emerald-700 font-semibold' };
  const left = diffDaysFromToday(ymd);
  if (left === null) return { text: formatDateDMY(ymd), cls: 'text-slate-600' };
  if (left < 0) return { text: `${formatDateDMY(ymd)} · ${Math.abs(left)}d OVERDUE`, cls: 'text-red-700 font-bold' };
  if (left <= 7) return { text: `${formatDateDMY(ymd)} · ${left}d left`, cls: 'text-red-700 font-semibold' };
  if (left <= 15) return { text: `${formatDateDMY(ymd)} · ${left}d left`, cls: 'text-amber-700 font-semibold' };
  return { text: `${formatDateDMY(ymd)} · ${left}d left`, cls: 'text-slate-700 font-medium' };
}

export const NiActTrackerPanel: React.FC<NiActTrackerPanelProps> = ({
  lang,
  courtCase,
  clientPhone,
  onOpenAi,
  onRefresh,
}) => {
  const [form, setForm] = useState<NiActSteps>(() => parseNiActSteps(courtCase.ni_act_steps_json));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setForm(parseNiActSteps(courtCase.ni_act_steps_json));
    setMsg(null);
  }, [courtCase.id, courtCase.ni_act_steps_json]);

  const calc = useMemo(() => computeNiActDeadlines(form), [form]);

  const handleSave = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await apiRequest(`/api/court-cases/${courtCase.id}/ni-act`, {
        method: 'PATCH',
        body: { steps: form },
      });
      await onRefresh();
      setMsg({
        kind: 'ok',
        text: lang === 'bn' ? 'এনআই অ্যাক্ট ১৩৮ টাইমলাইন সেভ হয়েছে।' : 'NI Act 138 timeline saved.',
      });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save NI Act tracker.' });
    } finally {
      setSaving(false);
    }
  };

  const buildSummaryText = () =>
    [
      `*NI Act 1881 (Sec. 138) Cheque Dishonour Status*`,
      `Case: ${courtCase.case_no || courtCase.ref_no} — ${courtCase.case_name}`,
      form.cheque_no ? `Cheque No: ${form.cheque_no} (${form.bank_name || '-'}${form.branch_name ? `, ${form.branch_name}` : ''})` : '',
      form.cheque_amount_bdt ? `Amount: BDT ${Number(String(form.cheque_amount_bdt).replace(/[^\d.]/g, '') || 0).toLocaleString('en-BD')}` : '',
      form.cheque_date ? `Cheque Date: ${formatDateDMY(form.cheque_date)} (6m limit: ${formatDateDMY(calc.presentationDeadline)})` : '',
      form.dishonour_date ? `Dishonour Date: ${formatDateDMY(form.dishonour_date)} (${form.dishonour_reason || '-'})` : '',
      calc.noticeDeadline ? `Demand Notice Deadline (30d): ${formatDateDMY(calc.noticeDeadline)}` : '',
      form.notice_sent_date ? `Notice Sent: ${formatDateDMY(form.notice_sent_date)} (${form.notice_mode || 'mode not set'})` : '',
      calc.paymentWaitEnd ? `30d Payment Wait Ends: ${formatDateDMY(calc.paymentWaitEnd)}` : '',
      calc.filingDeadline ? `CR Filing Deadline (Sec. 141): ${formatDateDMY(calc.filingDeadline)}` : '',
      calc.appealDepositBdt ? `Sec. 138A Appeal 50% Deposit: BDT ${calc.appealDepositBdt.toLocaleString('en-BD')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

  const pChip = deadlineChip(calc.presentationDeadline, Boolean(form.presented_date || form.dishonour_date), 'Presented');
  const nChip = deadlineChip(calc.noticeDeadline, Boolean(form.notice_sent_date), 'Notice Sent');
  const wChip = deadlineChip(calc.paymentWaitEnd, Boolean(form.case_filed_date), 'Wait Passed');
  const fChip = deadlineChip(calc.filingDeadline, Boolean(form.case_filed_date), 'Case Filed');

  return (
    <div className="rounded-xl border border-amber-200 bg-white p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-100 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Scale className="h-4 w-4 text-amber-700" />
            {lang === 'bn'
              ? 'এনআই অ্যাক্ট, ১৮৮১ (ধারা ১৩৮ / ১৩৮ক / ১৪০ / ১৪১) — চেক ডিসঅনার ট্র্যাকার'
              : 'NI Act, 1881 (Sec. 138 / 138A / 140 / 141) — Cheque Dishonour Tracker'}
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {lang === 'bn'
              ? '৬ মাস উপস্থাপন → ৩০ দিনে ডিমান্ড নোটিশ (ধারা ১৩৮(১ক)) → ৩০ দিন অপেক্ষা → ৩০ দিনে সিআর মামলা (ধারা ১৪১) → আপিলে ৫০% জমা (ধারা ১৩৮ক)।'
              : '6m presentment → 30d demand notice (Sec. 138(1A)) → 30d payment wait → 30d CR case filing (Sec. 141) → 50% deposit for appeal (Sec. 138A).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenAi && (
            <button
              type="button"
              onClick={() =>
                onOpenAi({
                  tab: 'draft',
                  kind: 'ni_138_notice',
                  recipientPhone: clientPhone || courtCase.assigned_contact || '',
                  contextText: buildSummaryText().replace(/\*/g, ''),
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {lang === 'bn' ? 'ডিমান্ড নোটিশ ড্রাফট (AI)' : 'AI 138 Notice'}
            </button>
          )}
          <button
            type="button"
            onClick={() => openWhatsAppChat({ phone: clientPhone || courtCase.assigned_contact, text: buildSummaryText() })}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <MessageCircle className="h-3.5 w-3.5" /> WA
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? '...' : lang === 'bn' ? 'সেভ করুন' : 'Save Tracker'}
          </button>
        </div>
      </div>

      {/* Auto-computed 4-Stage Statutory Deadline Strip */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">1. Present Cheque (6m)</div>
          <div className={`mt-1 font-mono-tabular text-[11px] ${pChip.cls}`}>{pChip.text}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">2. Demand Notice (30d)</div>
          <div className={`mt-1 font-mono-tabular text-[11px] ${nChip.cls}`}>{nChip.text}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">3. Payment Wait Ends (30d)</div>
          <div className={`mt-1 font-mono-tabular text-[11px] ${wChip.cls}`}>{wChip.text}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">4. CR Case Filing (Sec. 141)</div>
          <div className={`mt-1 font-mono-tabular text-[11px] ${fChip.cls}`}>{fChip.text}</div>
        </div>
      </div>

      {/* Cheque & Bank Details */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Cheque No</label>
          <input
            type="text"
            value={form.cheque_no}
            onChange={(e) => setForm({ ...form, cheque_no: e.target.value })}
            placeholder="e.g., 7845123"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Bank Name</label>
          <input
            type="text"
            value={form.bank_name}
            onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
            placeholder="e.g., Dutch-Bangla Bank"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Branch</label>
          <input
            type="text"
            value={form.branch_name}
            onChange={(e) => setForm({ ...form, branch_name: e.target.value })}
            placeholder="e.g., Motijheel"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Cheque Amount (BDT)</label>
          <input
            type="text"
            value={form.cheque_amount_bdt}
            onChange={(e) => setForm({ ...form, cheque_amount_bdt: e.target.value })}
            placeholder="e.g., 500000"
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
      </div>

      {/* Statutory Dates */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Cheque Date</label>
          <input
            type="date"
            value={form.cheque_date}
            onChange={(e) => setForm({ ...form, cheque_date: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Bank Presented Date</label>
          <input
            type="date"
            value={form.presented_date}
            onChange={(e) => setForm({ ...form, presented_date: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Dishonour / Return Memo Date</label>
          <input
            type="date"
            value={form.dishonour_date}
            onChange={(e) => setForm({ ...form, dishonour_date: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Dishonour Reason</label>
          <select
            value={form.dishonour_reason}
            onChange={(e) => setForm({ ...form, dishonour_reason: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          >
            {DISHONOUR_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Notice Service (Sec. 138(1A)) & CR Filing Date */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Demand Notice Sent Date</label>
          <input
            type="date"
            value={form.notice_sent_date}
            onChange={(e) => setForm({ ...form, notice_sent_date: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Notice Mode (Sec. 138(1A))</label>
          <select
            value={form.notice_mode}
            onChange={(e) => setForm({ ...form, notice_mode: e.target.value as NiActSteps['notice_mode'] })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          >
            <option value="">-- Select Mode --</option>
            <option value="registered_ad">Registered Post with AD</option>
            <option value="hand_delivery">Hand Delivery (with Receipt)</option>
            <option value="newspaper">Bengali Daily Newspaper Notice</option>
            <option value="courier">Courier Service</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">Notice Received / Served Date</label>
          <input
            type="date"
            value={form.notice_received_date}
            onChange={(e) => setForm({ ...form, notice_received_date: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-600">CR Case Filed Date (Sec. 141)</label>
          <input
            type="date"
            value={form.case_filed_date}
            onChange={(e) => setForm({ ...form, case_filed_date: e.target.value })}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
          />
        </div>
      </div>

      {/* Sec. 138A Appeal 50% Deposit Box */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs text-slate-800">
          <FileWarning className="h-4 w-4 text-amber-700 shrink-0" />
          <span>
            <strong>Sec. 138A Appeal Requirement:</strong>{' '}
            {calc.appealDepositBdt !== null ? (
              <>
                Mandatory 50% deposit ={' '}
                <strong className="font-mono-tabular text-blue-900">
                  BDT {calc.appealDepositBdt.toLocaleString('en-BD')}
                </strong>
              </>
            ) : (
              'Enter cheque amount above to calculate mandatory 50% appeal deposit.'
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={form.appeal_filed}
              onChange={(e) => setForm({ ...form, appeal_filed: e.target.checked })}
            />
            Appeal Filed
          </label>
          <label className="flex items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={form.appeal_deposit_paid}
              onChange={(e) => setForm({ ...form, appeal_deposit_paid: e.target.checked })}
            />
            50% Deposit Paid
          </label>
        </div>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-1.5 text-xs font-medium ${
            msg.kind === 'ok' ? 'text-emerald-700' : 'text-red-700'
          }`}
        >
          {msg.kind === 'ok' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          {msg.text}
        </div>
      )}
    </div>
  );
};
