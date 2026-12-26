import React, { useEffect, useState } from 'react';
import { CalendarCheck, Check, Copy, Download, Image as ImageIcon, Loader2, Mail, MessageCircle, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { checkWorkingDay, formatDateDMY, snapToNextWorkingDay, todayYmd } from '../lib/dateUtils';
import { openWhatsAppChat } from '../lib/whatsapp';
import { useT } from '../i18n/translations';
import type { BootstrapPayload, DocumentRecord, Language } from '../types/office';

interface DayClosePreview {
  closeDate: string;
  nextWorkingDate: string;
  todaysLines: string[];
  tomorrowPlanLines: string[];
  formattedText: string;
}

interface DayCloseViewProps {
  lang: Language;
  data: BootstrapPayload;
  onOpenEmail?: (opts: {
    to?: string;
    subject: string;
    body: string;
    documents?: DocumentRecord[];
    reportUrl?: { url: string; filename: string; mimeType: string } | null;
  }) => void;
  onRefresh: () => Promise<void>;
}

export const DayCloseView: React.FC<DayCloseViewProps> = ({ lang, data, onOpenEmail, onRefresh }) => {
  const t = useT(lang);
  const [closeDate, setCloseDate] = useState(todayYmd());
  const [preview, setPreview] = useState<DayClosePreview | null>(null);
  const [editedText, setEditedText] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [polishingMode, setPolishingMode] = useState<'whatsapp' | 'executive_email' | 'bilingual' | null>(null);
  const [dayCloseTab, setDayCloseTab] = useState<'builder' | 'archive'>('builder');

  const loadPreview = async (dt: string) => {
    try {
      const res = await apiRequest<DayClosePreview>(`/api/day-close/preview?date=${encodeURIComponent(dt)}`);
      setPreview(res);
      setEditedText(res.formattedText);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadPreview(closeDate);
  }, [
    closeDate,
    data.projects.length,
    data.projectTasks.length,
    data.taskProgressLogs.length,
    data.instantTasks.length,
    data.courtCases.length,
    data.courtCaseTasks.length,
  ]);

  const workingCheck = checkWorkingDay(closeDate, data.settings.excludeSaturday, data.holidays);

  const renderReportCanvas = (): HTMLCanvasElement => {
    const lines = (editedText || '').split('\n');
    const width = 920;
    const padding = 44;
    const lineHeight = 28;

    // Word-wrap lines cleanly for crisp WhatsApp mobile viewing
    const tempCanvas = document.createElement('canvas');
    const tempCtx = tempCanvas.getContext('2d')!;
    tempCtx.font = '400 17px "DM Sans", sans-serif';

    const wrappedRows: Array<{ text: string; isHeader: boolean; isBlank: boolean }> = [];
    for (const raw of lines) {
      if (!raw.trim()) {
        wrappedRows.push({ text: '', isHeader: false, isBlank: true });
        continue;
      }
      const isHeader = raw.startsWith('Todays Task') || raw.startsWith('Tomorrows Plan');
      tempCtx.font = isHeader ? '700 19px "Plus Jakarta Sans", sans-serif' : '400 17px "DM Sans", sans-serif';
      const maxW = width - padding * 2;
      const words = raw.split(' ');
      let current = '';
      for (const w of words) {
        const candidate = current ? `${current} ${w}` : w;
        if (tempCtx.measureText(candidate).width > maxW) {
          if (current) wrappedRows.push({ text: current, isHeader, isBlank: false });
          current = w;
        } else {
          current = candidate;
        }
      }
      if (current) wrappedRows.push({ text: current, isHeader, isBlank: false });
    }

    const height = Math.max(420, 150 + wrappedRows.length * lineHeight + 56);
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(2, 2);

    // Background & card
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.fillRect(20, 20, width - 40, height - 40);
    ctx.strokeRect(20, 20, width - 40, height - 40);

    // Header band
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(20, 20, width - 40, 66);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 21px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('OFFICE MANAGEMENT', padding, 56);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 13px "DM Sans", sans-serif';
    ctx.fillText('Daily Work & Plan Report · Office Management', padding, 76);

    let y = 122;
    for (const row of wrappedRows) {
      if (row.isBlank) {
        y += 14;
        continue;
      }
      if (row.isHeader) {
        ctx.fillStyle = '#1D4ED8';
        ctx.font = '700 19px "Plus Jakarta Sans", sans-serif';
      } else {
        ctx.fillStyle = '#1E293B';
        ctx.font = '400 17px "DM Sans", sans-serif';
      }
      ctx.fillText(row.text, padding, y);
      y += lineHeight;
    }

    return canvas;
  };

  const handleCopyText = async () => {
    await navigator.clipboard.writeText(editedText);
    setFeedback(t.dayClose.copiedText);
    setTimeout(() => setFeedback(''), 3000);
  };

  const handleCopyImage = async () => {
    const canvas = renderReportCanvas();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setFeedback(t.dayClose.copiedImage);
    } catch {
      setFeedback('Clipboard image copy blocked by browser — use Download PNG/JPG instead.');
    }
    setTimeout(() => setFeedback(''), 3500);
  };

  const handleDownloadImage = (format: 'png' | 'jpeg') => {
    const canvas = renderReportCanvas();
    const dataUrl = canvas.toDataURL(`image/${format}`, 0.95);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `Office_Management_Daily_Report_${closeDate}.${format === 'jpeg' ? 'jpg' : 'png'}`;
    a.click();
  };

  const handlePolishWithAi = async (mode: 'whatsapp' | 'executive_email' | 'bilingual') => {
    if (!editedText.trim()) return;
    setPolishingMode(mode);
    setFeedback('');
    try {
      const res = await apiRequest<{ polishedText: string }>('/api/ai/polish-report', {
        method: 'POST',
        body: { raw_text: editedText, mode },
      });
      if (res.polishedText) {
        setEditedText(res.polishedText);
        setFeedback(`AI formatted report (${mode.replace('_', ' ')}) ready to copy or send.`);
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'AI polish failed.');
    } finally {
      setPolishingMode(null);
    }
  };

  const handleSubmitDayClose = async () => {
    setSaving(true);
    try {
      const canvas = renderReportCanvas();
      const imageBase64 = canvas.toDataURL('image/png');
      await apiRequest('/api/day-close/submit', {
        method: 'POST',
        body: {
          closeDate,
          customFormattedText: editedText,
          imageBase64,
        },
      });
      setFeedback('Day Close saved & archived to Google Drive synced folder (05_Daily_WhatsApp_Reports).');
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to save Day Close');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CalendarCheck className="h-5 w-5 text-blue-700" />
          <h1 className="text-lg font-semibold text-slate-900">{t.dayClose.title}</h1>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-slate-700">{t.dayClose.closeDate}:</label>
          <input
            type="date"
            value={closeDate}
            onChange={(e) => setCloseDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono-tabular"
          />
        </div>
      </div>

      {!workingCheck.working && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span>
            {workingCheck.reason === 'friday'
              ? t.common.fridayWarning
              : workingCheck.reason === 'saturday'
              ? t.common.saturdayWarning
              : `${t.common.holidayWarning}: ${workingCheck.holiday?.title}`}
          </span>
          <button
            type="button"
            onClick={() =>
              setCloseDate(snapToNextWorkingDay(closeDate, data.settings.excludeSaturday, data.holidays, false))
            }
            className="font-semibold text-blue-700 underline"
          >
            {t.common.snapNextWorking}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2 text-xs">
        <button
          type="button"
          onClick={() => setDayCloseTab('builder')}
          className={`rounded-lg px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
            dayCloseTab === 'builder' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Day Close Report Builder
        </button>
        <button
          type="button"
          onClick={() => setDayCloseTab('archive')}
          className={`rounded-lg px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
            dayCloseTab === 'archive' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Recent Day Close Archive <span className="ml-1 font-mono-tabular opacity-75">({data.dayCloseLogs.length})</span>
        </button>
      </div>

      {dayCloseTab === 'builder' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">WhatsApp Auto-Report (Clean Priority Format)</h2>
              <p className="text-xs text-slate-500">
                {t.dayClose.nextWorkingDay}:{' '}
                <span className="font-mono-tabular font-semibold text-slate-800">
                  {preview?.nextWorkingDate ? formatDateDMY(preview.nextWorkingDate) : '-'}
                </span>{' '}
                · Ordered High &gt; Medium &gt; Low · Immediate next task only
              </p>
            </div>
          </div>

          <textarea
            rows={14}
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3.5 font-mono-tabular text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
          />

          {/* AI Polish Strip */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs">
            <span className="inline-flex items-center gap-1 font-semibold text-amber-900">
              <Sparkles className="h-3.5 w-3.5 text-amber-700" /> AI Polish:
            </span>
            {(
              [
                { mode: 'whatsapp', label: 'WhatsApp Clean' },
                { mode: 'executive_email', label: 'Executive Email' },
                { mode: 'bilingual', label: 'Bilingual (EN + বাংলা)' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.mode}
                type="button"
                disabled={polishingMode !== null}
                onClick={() => handlePolishWithAi(btn.mode)}
                className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
              >
                {polishingMode === btn.mode && <Loader2 className="h-3 w-3 animate-spin" />}
                {btn.label}
              </button>
            ))}
            {preview?.formattedText && editedText !== preview.formattedText && (
              <button
                type="button"
                onClick={() => {
                  setEditedText(preview.formattedText);
                  setFeedback('Restored standard Day Close format.');
                }}
                className="ml-auto text-[11px] font-medium text-slate-600 underline hover:text-slate-900"
              >
                Reset Original
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openWhatsAppChat({ text: editedText })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <MessageCircle className="h-3.5 w-3.5" /> Send WhatsApp
            </button>
            {onOpenEmail && (
              <button
                type="button"
                onClick={() =>
                  onOpenEmail({
                    subject: `Daily Office Work Report — ${formatDateDMY(closeDate)}`,
                    body: editedText,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
              >
                <Mail className="h-3.5 w-3.5" /> Send Email
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyText}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Copy className="h-3.5 w-3.5" /> {t.dayClose.copyText}
            </button>
            <button
              type="button"
              onClick={handleCopyImage}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <ImageIcon className="h-3.5 w-3.5" /> {t.dayClose.copyImage}
            </button>
            <button
              type="button"
              onClick={() => handleDownloadImage('png')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> {t.dayClose.downloadPng}
            </button>
            <button
              type="button"
              onClick={() => handleDownloadImage('jpeg')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> {t.dayClose.downloadJpg}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmitDayClose}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" /> {saving ? '...' : t.dayClose.saveDayClose}
            </button>
          </div>

          {feedback && <p className="text-xs font-medium text-emerald-700">{feedback}</p>}
        </div>
      ) : (
        /* Recent Day Close History (Full Screen) */
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Recent Day Close Archive ({data.dayCloseLogs.length})</h2>
          {data.dayCloseLogs.length === 0 ? (
            <p className="py-8 text-xs text-slate-500">No Day Close reports saved yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {data.dayCloseLogs.map((log) => (
                <div key={log.id} className="rounded-lg border border-slate-200 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      Closed: {formatDateDMY(log.close_date)}
                    </span>
                    <span className="font-mono-tabular text-slate-500">
                      Next: {formatDateDMY(log.next_working_date)}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap rounded bg-slate-50 p-2.5 font-mono-tabular text-[11px] text-slate-700 max-h-72 overflow-y-auto">
                    {log.formatted_text}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
