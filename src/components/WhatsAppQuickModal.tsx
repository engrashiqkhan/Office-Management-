import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, MessageCircle, X } from 'lucide-react';
import { formatDateDMY, todayYmd } from '../lib/dateUtils';
import {
  buildComplianceWhatsAppMessage,
  buildCourtCaseWhatsAppMessage,
  buildProjectWhatsAppMessage,
  normalizeBdWhatsAppPhone,
  openWhatsAppChat,
} from '../lib/whatsapp';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { BootstrapPayload, Language } from '../types/office';

interface WhatsAppQuickModalProps {
  open: boolean;
  lang: Language;
  data: BootstrapPayload;
  onClose: () => void;
  onOpenDayClose?: () => void;
}

type ContactOption = {
  id: string;
  group: string;
  label: string;
  phone: string;
  message: string;
};

export const WhatsAppQuickModal: React.FC<WhatsAppQuickModalProps> = ({
  open,
  lang,
  data,
  onClose,
  onOpenDayClose,
}) => {
  const [selectedId, setSelectedId] = useState('custom');
  const [phone, setPhone] = useState('');
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  const contacts = useMemo<ContactOption[]>(() => {
    const list: ContactOption[] = [];

    for (const c of data.courtCases) {
      const stage = c.lifecycle_stage || (c.status === 'disposed' ? 'completed' : 'in_progress');
      if (stage === 'closed') continue;
      list.push({
        id: `case-${c.id}`,
        group: 'Court Cases',
        label: `${c.case_no || c.thana_case_no || c.ref_no} — ${c.case_name || c.represented_party_names}`,
        phone: c.assigned_contact || '',
        message: buildCourtCaseWhatsAppMessage(c),
      });
    }

    for (const p of data.projects) {
      const stage = p.lifecycle_stage || (p.status === 'completed' ? 'completed' : 'in_progress');
      if (stage === 'closed') continue;
      const nextTask = data.projectTasks
        .filter((tk) => tk.project_id === p.id && tk.status !== 'completed')
        .sort((a, b) => a.sequence_order - b.sequence_order)[0];
      list.push({
        id: `proj-${p.id}`,
        group: 'Projects (Client / Internal)',
        label: `[${p.short_code || p.project_code}] ${p.title} (${p.client_name})`,
        phone: p.client_contact || nextTask?.assigned_contact || '',
        message: buildProjectWhatsAppMessage(p, nextTask?.title),
      });
    }

    for (const co of data.companies) {
      list.push({
        id: `comp-${co.id}`,
        group: 'Our Companies (Compliance)',
        label: `${co.company_short_code || co.company_code} — ${co.name}`,
        phone: co.contact_number || '',
        message: buildComplianceWhatsAppMessage(co),
      });
    }

    return list;
  }, [data.courtCases, data.projects, data.projectTasks, data.companies]);

  const buildTodaySummary = () => {
    const today = todayYmd();
    const openInstant = data.instantTasks.filter((it) => it.status !== 'completed');
    const urgentHearings = data.courtCases.filter((c) => {
      const stage = c.lifecycle_stage || (c.status === 'disposed' ? 'completed' : 'in_progress');
      return (stage === 'upcoming' || stage === 'in_progress') && c.next_hearing_date && c.next_hearing_date <= today;
    });
    const activeProjects = data.projects.filter((p) => {
      const stage = p.lifecycle_stage || (p.status === 'completed' ? 'completed' : 'in_progress');
      return stage === 'in_progress' || stage === 'upcoming';
    });

    const lines = [
      `*Office Update — ${formatDateDMY(today)}*`,
      urgentHearings.length ? `\n*Court Hearings (${urgentHearings.length}):*` : '',
      ...urgentHearings.map((c) => `• ${c.case_no || c.ref_no}: ${c.case_name} (${formatDateDMY(c.next_hearing_date)})`),
      openInstant.length ? `\n*Instant Tasks (${openInstant.length}):*` : '',
      ...openInstant.slice(0, 10).map((it) => `• ${it.title}${it.next_step ? ` — Next: ${it.next_step}` : ''}`),
      activeProjects.length ? `\n*Active Projects (${activeProjects.length}):*` : '',
      ...activeProjects.slice(0, 8).map((p) => {
        const nextTk = data.projectTasks
          .filter((tk) => tk.project_id === p.id && tk.status !== 'completed')
          .sort((a, b) => a.sequence_order - b.sequence_order)[0];
        return `• ${p.project_code} ${p.title}${nextTk ? ` — Next: ${nextTk.title}` : ''}`;
      }),
    ].filter(Boolean);

    return lines.length > 1 ? lines.join('\n') : `*Office Update — ${formatDateDMY(today)}*\nAll caught up.`;
  };

  useEffect(() => {
    if (open) {
      setSelectedId('custom');
      setCopied(false);
      if (!text.trim()) {
        setText(buildTodaySummary());
      }
    }
  }, [open]);

  if (!open) return null;

  const handleSelectContact = (val: string) => {
    setSelectedId(val);
    if (val === 'custom') {
      return;
    }
    if (val === 'today_summary') {
      setText(buildTodaySummary());
      return;
    }
    const found = contacts.find((c) => c.id === val);
    if (found) {
      setPhone(found.phone);
      setText(found.message);
    }
  };

  const normalized = normalizeBdWhatsAppPhone(phone);

  return (
    <SafeModalBackdrop
      open={open}
      onClose={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-emerald-200 bg-emerald-700 px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-4 w-4" />
            <div>
              <h3 className="text-sm font-bold">
                {lang === 'bn' ? 'হোয়াটসঅ্যাপ কুইক মেসেজ' : 'WhatsApp Quick Send (Desktop / Web)'}
              </h3>
              <p className="text-[11px] text-emerald-100">
                {lang === 'bn'
                  ? 'মামলা, প্রজেক্ট, কোম্পানি বা দৈনিক আপডেট সরাসরি হোয়াটসঅ্যাপে পাঠান'
                  : 'Send updates to clients, counsel, or team via WhatsApp Desktop or Web'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded p-1 text-emerald-100 hover:bg-emerald-600 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {lang === 'bn' ? 'কনট্যাক্ট / টেমপ্লেট বাছুন' : 'Choose Record / Template'}
            </label>
            <select
              value={selectedId}
              onChange={(e) => handleSelectContact(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="custom">— Custom Message —</option>
              <option value="today_summary">Today&apos;s Quick Summary (Hearings + Instant + Projects)</option>
              {(['Court Cases', 'Projects (Client / Internal)', 'Our Companies (Compliance)'] as const).map((grp) => {
                const items = contacts.filter((c) => c.group === grp);
                if (items.length === 0) return null;
                return (
                  <optgroup key={grp} label={grp}>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label} {item.phone ? `(${item.phone})` : ''}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {lang === 'bn' ? 'ফোন নম্বর (ঐচ্ছিক — খালি রাখলে হোয়াটসঅ্যাপে চ্যাট বাছতে পারবেন)' : 'Recipient Phone Number (Optional)'}
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g., 017XXXXXXXX (auto converts to +880)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
            />
            {phone.trim() && (
              <p className="mt-1 text-[11px] text-slate-500">
                Normalized: <span className="font-mono-tabular font-semibold text-emerald-700">+{normalized}</span>
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {lang === 'bn' ? 'মেসেজ টেক্সট' : 'Message Text'}
            </label>
            <textarea
              rows={7}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Write your WhatsApp message..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs font-mono-tabular leading-relaxed focus:bg-white focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(text);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              {onOpenDayClose && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDayClose();
                  }}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Full Day Close Report →
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                openWhatsAppChat({ phone, text });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              Open WhatsApp
              <ExternalLink className="h-3 w-3 opacity-80" />
            </button>
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
