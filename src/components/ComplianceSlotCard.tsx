import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FastForward,
  History,
  MessageCircle,
  Phone,
  Save,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDateDMY, todayYmd } from '../lib/dateUtils';
import { openWhatsAppChat } from '../lib/whatsapp';
import type {
  ComplianceHistoryEntry,
  ComplianceSlot,
  ComplianceWorkflowStep,
  Language,
} from '../types/office';

const WORKFLOW_STEPS: ComplianceWorkflowStep[] = [
  'Not Started',
  'Docs Collecting',
  'With Consultant/Lawyer',
  'Submitted / Pending Ack',
  'Completed',
];

const ROLE_OPTIONS = [
  'Tax Lawyer / ITP',
  'CA / Audit Firm',
  'RJSC Consultant',
  'VAT Consultant',
  'Trade License Agent',
  'Internal Staff',
];

interface ComplianceSlotCardProps {
  lang: Language;
  companyId: number;
  companyName: string;
  slot: ComplianceSlot;
  onRefresh: () => Promise<void>;
}

function parseHistory(raw?: string): ComplianceHistoryEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const ComplianceSlotCard: React.FC<ComplianceSlotCardProps> = ({
  lang,
  companyId,
  companyName,
  slot,
  onRefresh,
}) => {
  const cycleType = slot.cycle_type || 'annual_submission';
  const isOneTime = cycleType === 'one_time';
  const isTradeLicense = slot.slot_key === 'trade_license' || cycleType === 'fiscal_renewal';
  const isMonthly = cycleType === 'monthly_return';

  const [step, setStep] = useState<ComplianceWorkflowStep>(slot.workflow_step || 'Not Started');
  const [submissionYear, setSubmissionYear] = useState(slot.submission_year || '');
  const [periodStart, setPeriodStart] = useState(slot.period_start_date || '');
  const [dueDate, setDueDate] = useState(slot.due_date || '');
  const [submittedDate, setSubmittedDate] = useState(slot.submitted_date || '');
  const [assignedName, setAssignedName] = useState(slot.assigned_name || '');
  const [assignedRole, setAssignedRole] = useState(slot.assigned_role || '');
  const [assignedMobile, setAssignedMobile] = useState(slot.assigned_mobile || '');
  const [lastFeedback, setLastFeedback] = useState(slot.last_feedback || '');
  const [feedbackDate, setFeedbackDate] = useState(slot.feedback_date || '');
  const [nextFollowup, setNextFollowup] = useState(slot.next_followup_date || '');
  const [refNote, setRefNote] = useState(slot.reference_note || '');
  const [expanded, setExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [msg, setMsg] = useState('');

  const history = useMemo(() => parseHistory(slot.history_json), [slot.history_json]);

  const today = todayYmd();
  const isOverdue = !isOneTime && step !== 'Completed' && dueDate && dueDate < today;
  const daysLeft = useMemo(() => {
    if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
    const diff = Math.round((new Date(dueDate).getTime() - new Date(today).getTime()) / 86400000);
    return Number.isFinite(diff) ? diff : null;
  }, [dueDate, today]);
  const isFollowupDue = Boolean(nextFollowup && step !== 'Completed' && nextFollowup <= today);

  const stepTone =
    step === 'Completed'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : step === 'Submitted / Pending Ack'
      ? 'bg-blue-50 text-blue-800 border-blue-200'
      : step === 'With Consultant/Lawyer'
      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
      : step === 'Docs Collecting'
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  const handleSave = async () => {
    setSaving(true);
    setMsg('');
    try {
      await apiRequest(`/api/companies/${companyId}/slots/${slot.id}`, {
        method: 'PUT',
        body: {
          workflow_step: step,
          submission_year: submissionYear,
          period_start_date: periodStart,
          due_date: dueDate,
          submitted_date: submittedDate,
          assigned_name: assignedName,
          assigned_role: assignedRole,
          assigned_mobile: assignedMobile,
          last_feedback: lastFeedback,
          feedback_date: feedbackDate || today,
          next_followup_date: nextFollowup,
          reference_note: refNote,
        },
      });
      setMsg(lang === 'bn' ? 'সেভ হয়েছে' : 'Saved');
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceYear = async () => {
    setRolling(true);
    setMsg('');
    try {
      const res = await apiRequest<{
        submission_year: string;
        period_start_date: string;
        due_date: string;
      }>(`/api/companies/${companyId}/slots/${slot.id}/advance-year`, { method: 'POST' });
      setStep('Not Started');
      setSubmissionYear(res.submission_year);
      setPeriodStart(res.period_start_date);
      setDueDate(res.due_date);
      setSubmittedDate('');
      setLastFeedback('');
      setNextFollowup('');
      setMsg(
        lang === 'bn'
          ? `${res.submission_year} চালু হয়েছে (শেষ তারিখ: ${formatDateDMY(res.due_date)})`
          : `Rolled to ${res.submission_year} (Last date: ${formatDateDMY(res.due_date)})`
      );
      await onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Rollover failed');
    } finally {
      setRolling(false);
    }
  };

  const dueLabel = isTradeLicense
    ? lang === 'bn'
      ? 'সার্চার্জ-ফ্রি শেষ তারিখ (৩০ সেপ্টেম্বর)'
      : 'Last Date (Surcharge-Free Sep 30)'
    : isMonthly
    ? lang === 'bn'
      ? 'মাসিক জমার শেষ তারিখ (১৫ তারিখ)'
      : 'Last Date of Submission (15th)'
    : lang === 'bn'
    ? 'জমার শেষ তারিখ'
    : 'Last Date of Submission';

  return (
    <div
      className={`rounded-lg border bg-white text-xs transition-colors ${
        isOverdue
          ? 'border-red-300'
          : step === 'Completed'
          ? 'border-emerald-200'
          : 'border-slate-200'
      }`}
    >
      {/* Compact Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2 px-3.5 py-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {step === 'Completed' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
            <span className="font-semibold text-slate-900">{slot.title}</span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stepTone}`}>
              {step}
            </span>
            {isOneTime ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                Permanent Record
              </span>
            ) : submissionYear ? (
              <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-blue-800">
                {submissionYear}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
            {isTradeLicense && periodStart && (
              <span>
                Window:{' '}
                <strong className="font-mono-tabular text-slate-800">
                  {formatDateDMY(periodStart)} → {dueDate ? formatDateDMY(dueDate) : 'Sep 30'}
                </strong>
              </span>
            )}
            {!isOneTime && !isTradeLicense && (
              <span>
                {dueLabel}:{' '}
                <strong
                  className={`font-mono-tabular ${
                    isOverdue ? 'text-red-700' : 'text-slate-900'
                  }`}
                >
                  {dueDate ? formatDateDMY(dueDate) : 'Set date'}
                </strong>
                {daysLeft !== null && step !== 'Completed' && (
                  <span
                    className={`ml-1 font-mono-tabular text-[10px] font-semibold ${
                      daysLeft < 0 ? 'text-red-700' : daysLeft <= 30 ? 'text-amber-700' : 'text-slate-500'
                    }`}
                  >
                    ({daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`})
                  </span>
                )}
              </span>
            )}
            {isTradeLicense && daysLeft !== null && step !== 'Completed' && (
              <span
                className={`font-mono-tabular text-[10px] font-semibold ${
                  daysLeft < 0 ? 'text-red-700' : daysLeft <= 30 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`}
              </span>
            )}
            {submittedDate && (
              <span className="text-emerald-700">
                Submitted: <strong className="font-mono-tabular">{formatDateDMY(submittedDate)}</strong>
              </span>
            )}
            {assignedName && (
              <span className="inline-flex items-center gap-1 text-slate-700">
                <UserCheck className="h-3 w-3 text-indigo-600" />
                <strong>{assignedName}</strong>
                {assignedRole ? ` (${assignedRole})` : ''}
              </span>
            )}
            {nextFollowup && step !== 'Completed' && (
              <span
                className={`inline-flex items-center gap-1 font-mono-tabular ${
                  isFollowupDue ? 'font-semibold text-amber-800' : 'text-slate-600'
                }`}
              >
                <CalendarClock className="h-3 w-3" />
                Follow-up: {formatDateDMY(nextFollowup)}
              </span>
            )}
          </div>

          {lastFeedback && (
            <div className="rounded border border-slate-100 bg-slate-50 px-2 py-1 text-[11px] text-slate-700">
              <strong className="text-slate-900">Last Feedback</strong>
              {feedbackDate ? ` (${formatDateDMY(feedbackDate)})` : ''}: {lastFeedback}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {assignedMobile && (
            <>
              <a
                href={`tel:${assignedMobile}`}
                title="Call consultant/lawyer"
                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <Phone className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                title="WhatsApp follow-up"
                onClick={() =>
                  openWhatsAppChat({
                    phone: assignedMobile,
                    text: `Hello ${assignedName || ''}, update needed for ${companyName} — ${slot.title} (${submissionYear || 'Current Cycle'}). Last Date: ${dueDate ? formatDateDMY(dueDate) : 'TBD'}.`,
                  })
                }
                className="rounded border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100"
              >
                <MessageCircle className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {expanded ? (
              <>
                Close <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Track / Feedback <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expanded Tracking, Consultant, Feedback & Year Rollover Editor */}
      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-3 space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                Workflow Step
              </label>
              <select
                value={step}
                onChange={(e) => setStep(e.target.value as ComplianceWorkflowStep)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                {WORKFLOW_STEPS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            {!isOneTime && (
              <div>
                <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                  {isMonthly ? 'Return Month (YYYY-MM)' : 'Submission Year / FY'}
                </label>
                <input
                  type="text"
                  value={submissionYear}
                  onChange={(e) => setSubmissionYear(e.target.value)}
                  placeholder={isMonthly ? '2026-12' : 'FY 2026-27'}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular text-xs"
                />
              </div>
            )}
            {!isOneTime && (
              <div>
                <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                  {dueLabel}
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular text-xs"
                />
              </div>
            )}
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                {isOneTime ? 'Issue / Record Date' : 'Actual Submitted Date'}
              </label>
              <input
                type="date"
                value={submittedDate}
                onChange={(e) => setSubmittedDate(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular text-xs"
              />
            </div>
            {isTradeLicense && (
              <div>
                <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                  Renewal Start Date (Jul 1)
                </label>
                <input
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular text-xs"
                />
              </div>
            )}
          </div>

          {/* Assigned Lawyer / CA / Consultant */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 rounded border border-indigo-100 bg-white p-2.5">
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                Lawyer / CA / Consultant Name
              </label>
              <input
                type="text"
                value={assignedName}
                onChange={(e) => setAssignedName(e.target.value)}
                placeholder="e.g., Adv. Karim / ABC CA Firm"
                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">Role</label>
              <input
                type="text"
                list={`comp-roles-${slot.id}`}
                value={assignedRole}
                onChange={(e) => setAssignedRole(e.target.value)}
                placeholder="Tax Lawyer / CA Firm"
                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
              />
              <datalist id={`comp-roles-${slot.id}`}>
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                Mobile Number
              </label>
              <input
                type="text"
                value={assignedMobile}
                onChange={(e) => setAssignedMobile(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono-tabular text-xs"
              />
            </div>
          </div>

          {/* Last Feedback + Follow-up */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                Last Feedback / Progress Update
              </label>
              <input
                type="text"
                value={lastFeedback}
                onChange={(e) => setLastFeedback(e.target.value)}
                placeholder="e.g., Papers handed over; awaiting challan & acknowledgement"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                Feedback Date
              </label>
              <input
                type="date"
                value={feedbackDate}
                onChange={(e) => setFeedbackDate(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular text-xs"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
                Next Follow-up Date
              </label>
              <input
                type="date"
                value={nextFollowup}
                onChange={(e) => setNextFollowup(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono-tabular text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-0.5 block text-[10px] font-medium text-slate-600">
              Reference / Challan / RJSC Tracking Note
            </label>
            <input
              type="text"
              value={refNote}
              onChange={(e) => setRefNote(e.target.value)}
              placeholder="Optional ack no, challan ref, token no..."
              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
          </div>

          {/* Actions Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <History className="h-3.5 w-3.5" />
                  History ({history.length})
                </button>
              )}
              {!isOneTime && (
                <button
                  type="button"
                  disabled={rolling}
                  onClick={handleAdvanceYear}
                  className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  <FastForward className="h-3.5 w-3.5" />
                  {rolling
                    ? 'Rolling...'
                    : isTradeLicense
                    ? 'Advance to Next FY (Jul 1 → Sep 30)'
                    : 'Advance to Next Year'}
                </button>
              )}
              {msg && <span className="text-[11px] font-semibold text-emerald-700">{msg}</span>}
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1 rounded bg-blue-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : lang === 'bn' ? 'সেভ করুন' : 'Save Update'}
            </button>
          </div>

          {showHistory && history.length > 0 && (
            <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1.5 max-h-48 overflow-y-auto">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Feedback & Cycle Log
              </div>
              {history.map((h, i) => (
                <div key={i} className="border-t border-slate-100 pt-1 text-[11px] text-slate-700">
                  <span className="font-mono-tabular font-semibold text-slate-900">
                    {formatDateDMY(h.date)}
                  </span>{' '}
                  <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-medium text-slate-700">
                    {h.step}
                  </span>
                  {h.by ? <span className="text-slate-500"> · {h.by}</span> : null}
                  <div className="text-slate-600">{h.note}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
