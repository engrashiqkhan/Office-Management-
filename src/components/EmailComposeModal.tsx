import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Mail,
  Paperclip,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  getGmailSessionState,
  sendEmailViaGmailApi,
  signInWithGmailOAuth,
  subscribeGmailSession,
  type EmailAttachmentPayload,
  type GmailSessionState,
} from '../lib/googleAuth';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { DocumentRecord } from '../types/office';

export interface EmailReplyContext {
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  originalFrom?: string;
  originalSubject?: string;
  originalBody?: string;
}

interface EmailComposeModalProps {
  open: boolean;
  onClose: () => void;
  defaultTo?: string;
  defaultCc?: string;
  defaultSubject?: string;
  defaultBody?: string;
  defaultAiPrompt?: string;
  replyContext?: EmailReplyContext | null;
  availableDocuments?: DocumentRecord[];
  defaultSelectedDocIds?: number[];
  defaultReportUrl?: { url: string; filename: string; mimeType: string } | null;
  onSent?: () => void;
}

export const EmailComposeModal: React.FC<EmailComposeModalProps> = ({
  open,
  onClose,
  defaultTo = '',
  defaultCc = '',
  defaultSubject = '',
  defaultBody = '',
  defaultAiPrompt = '',
  replyContext = null,
  availableDocuments = [],
  defaultSelectedDocIds = [],
  defaultReportUrl = null,
  onSent,
}) => {
  const [session, setSession] = useState<GmailSessionState>(() => getGmailSessionState());
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState(defaultCc);
  const [subject, setSubject] = useState(defaultSubject);
  const [bodyText, setBodyText] = useState(defaultBody);
  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [attachReport, setAttachReport] = useState(Boolean(defaultReportUrl));
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [confirmStep, setConfirmStep] = useState(false);
  const [sending, setSending] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');
  const [sentMessageId, setSentMessageId] = useState('');

  // AI Mail Writer state
  const [aiOpen, setAiOpen] = useState(true);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiTone, setAiTone] = useState<'formal' | 'concise' | 'friendly'>('formal');
  const [aiLang, setAiLang] = useState<'en' | 'bn' | 'bilingual'>('en');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState('');

  useEffect(() => {
    return subscribeGmailSession(() => {
      setSession(getGmailSessionState());
    });
  }, []);

  useEffect(() => {
    if (open) {
      setTo(defaultTo);
      setCc(defaultCc);
      setSubject(defaultSubject);
      setBodyText(defaultBody);
      setAiPrompt(defaultAiPrompt || '');
      setAiOpen(true);
      setAiNote('');
      setSelectedDocIds(defaultSelectedDocIds.length > 0 ? [...defaultSelectedDocIds] : []);
      setAttachReport(Boolean(defaultReportUrl));
      setLocalFiles([]);
      setConfirmStep(false);
      setError('');
      setSentMessageId('');
      setSession(getGmailSessionState());
    }
  }, [open, defaultTo, defaultCc, defaultSubject, defaultBody, defaultAiPrompt, defaultSelectedDocIds, defaultReportUrl]);

  if (!open) return null;

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError('');
    try {
      const next = await signInWithGmailOAuth();
      setSession(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleAiGenerate = async (mode: 'compose' | 'polish') => {
    const promptTrim = aiPrompt.trim();
    if (mode === 'compose' && !promptTrim && !replyContext) {
      setError('Type a short instruction (Bangla, Banglish, or English) for AI to write the email.');
      return;
    }
    if (mode === 'polish' && !bodyText.trim() && !promptTrim) {
      setError('Write some draft text or an instruction first so AI can polish it.');
      return;
    }
    setAiBusy(true);
    setError('');
    setAiNote('');
    try {
      const res = await apiRequest<{ ok: boolean; subject: string; bodyText: string }>('/api/ai/draft-email', {
        method: 'POST',
        body: {
          mode: mode === 'polish' ? 'polish' : replyContext ? 'reply' : 'compose',
          prompt: promptTrim || (mode === 'polish' ? 'Polish grammar, clarity and tone.' : 'Write a clear reply.'),
          language: aiLang,
          tone: aiTone,
          recipientNameOrEmail: to.trim() || undefined,
          currentSubject: subject.trim() || undefined,
          currentBody: mode === 'polish' ? bodyText : bodyText.trim() || undefined,
          replyTo: replyContext
            ? {
                from: replyContext.originalFrom,
                subject: replyContext.originalSubject,
                bodyExcerpt: replyContext.originalBody,
              }
            : undefined,
        },
      });
      if (res.subject && (!subject.trim() || mode === 'compose')) {
        setSubject(res.subject);
      }
      if (res.bodyText) {
        setBodyText(res.bodyText);
      }
      setAiNote('AI draft inserted below — review and edit freely before sending.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI email writer failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const toggleDoc = (id: number) => {
    setSelectedDocIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectedDocObjects = availableDocuments.filter((d) => selectedDocIds.includes(d.id));
  const attachmentNames: string[] = [
    ...(attachReport && defaultReportUrl ? [defaultReportUrl.filename] : []),
    ...selectedDocObjects.map((d) => d.formatted_filename),
    ...localFiles.map((f) => f.name),
  ];

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!to.trim()) {
      setError('Recipient email address (To) is required.');
      return;
    }
    if (!subject.trim()) {
      setError('Email subject is required.');
      return;
    }
    if (!session.hasGmailToken) {
      setError('Please sign in with Google below to authorize Gmail sending.');
      return;
    }
    setConfirmStep(true);
  };

  const handleConfirmedSend = async () => {
    setSending(true);
    setError('');
    try {
      const attachments: EmailAttachmentPayload[] = [];

      if (attachReport && defaultReportUrl) {
        const res = await fetch(defaultReportUrl.url);
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          attachments.push({
            filename: defaultReportUrl.filename,
            mimeType: defaultReportUrl.mimeType,
            bytes: buf,
          });
        }
      }

      for (const doc of selectedDocObjects) {
        const res = await fetch(`/api/documents/${doc.id}/download`);
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          attachments.push({
            filename: doc.formatted_filename,
            mimeType: doc.mime_type || 'application/octet-stream',
            bytes: buf,
          });
        }
      }

      for (const file of localFiles) {
        const buf = new Uint8Array(await file.arrayBuffer());
        attachments.push({
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          bytes: buf,
        });
      }

      const result = await sendEmailViaGmailApi({
        to,
        cc,
        subject,
        bodyText,
        attachments,
        threadId: replyContext?.threadId,
        inReplyTo: replyContext?.inReplyTo,
        references: replyContext?.references,
      });
      setSentMessageId(result.id || 'sent');
      setConfirmStep(false);
      onSent?.();
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Failed to send email.');
      setConfirmStep(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeModalBackdrop
      open={open}
      onClose={onClose}
      disabled={sending}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-blue-700" />
            <h3 className="text-sm font-bold text-slate-900">
              {replyContext ? 'Reply via Gmail' : 'Compose & Send via Gmail'}
            </h3>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Google OAuth Connection Status */}
          {!session.hasGmailToken ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-amber-900">Connect Your Gmail Account</div>
                <p className="text-xs text-amber-800 mt-0.5">
                  Sign in with Google to read and send Gmail directly from Office Management. Tokens stay in memory only.
                </p>
              </div>
              <button
                type="button"
                disabled={signingIn}
                onClick={handleGoogleSignIn}
                className="inline-flex items-center justify-center gap-2.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-60 shrink-0"
              >
                <svg className="h-4 w-4" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                {signingIn ? 'Connecting...' : 'Sign in with Google'}
              </button>
            </div>
          ) : (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center justify-between text-xs text-emerald-900">
              <span className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Gmail Ready: {session.email}
              </span>
              <span className="text-[11px] text-emerald-700">Explicit confirmation required before send</span>
            </div>
          )}

          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {sentMessageId ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-center space-y-3">
              <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-emerald-950">Email Sent Successfully via Gmail</div>
              <p className="text-xs text-emerald-800">
                Dispatched to <strong>{to}</strong> {attachmentNames.length > 0 ? `with ${attachmentNames.length} attachment(s)` : ''}.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Done
              </button>
            </div>
          ) : confirmStep ? (
            /* MANDATORY EXPLICIT USER CONFIRMATION STEP */
            <div className="rounded-lg border-2 border-blue-300 bg-blue-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-blue-950">
                <ShieldCheck className="h-4 w-4 text-blue-700" />
                Confirm Outgoing Email Details
              </div>
              <div className="rounded border border-blue-200 bg-white p-3 space-y-1.5 text-xs text-slate-800">
                <div><span className="font-semibold text-slate-500">From:</span> {session.email}</div>
                <div><span className="font-semibold text-slate-500">To:</span> {to}</div>
                {cc.trim() && <div><span className="font-semibold text-slate-500">CC:</span> {cc}</div>}
                <div><span className="font-semibold text-slate-500">Subject:</span> {subject}</div>
                <div>
                  <span className="font-semibold text-slate-500">Attachments ({attachmentNames.length}):</span>{' '}
                  {attachmentNames.length ? attachmentNames.join(', ') : 'None'}
                </div>
                <div className="pt-2 border-t border-slate-100 whitespace-pre-wrap font-sans text-slate-700 max-h-48 overflow-y-auto">
                  {bodyText}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => setConfirmStep(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Back to Edit
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={handleConfirmedSend}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  {sending ? 'Sending...' : 'Confirm & Send via Gmail'}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleRequestConfirm} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">To (Recipient Email) *</label>
                  <input
                    type="text"
                    required
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder="client@example.com, advocate@example.com"
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">CC (Optional)</label>
                  <input
                    type="text"
                    value={cc}
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="partner@example.com"
                    className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              </div>

              {/* Built-in AI Email Writer */}
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setAiOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-950"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-700" />
                    AI Mail Writer (English / বাংলা / Banglish)
                  </button>
                  <span className="text-[11px] text-amber-800">
                    {aiOpen ? 'Tell AI what to write' : 'Expand'}
                  </span>
                </div>
                {aiOpen && (
                  <div className="space-y-2">
                    <textarea
                      rows={2}
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder={
                        replyContext
                          ? 'e.g. client ke bolo report check kore feedback dite, amra friday er moddhe final korbo'
                          : 'e.g. FSCD solar feasibility report pathachhi, review kore MoU date fix korar jonno request koro'
                      }
                      className="w-full rounded border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <select
                          value={aiLang}
                          onChange={(e) => setAiLang(e.target.value as 'en' | 'bn' | 'bilingual')}
                          className="rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800"
                        >
                          <option value="en">English</option>
                          <option value="bn">বাংলা</option>
                          <option value="bilingual">EN + বাংলা</option>
                        </select>
                        <select
                          value={aiTone}
                          onChange={(e) => setAiTone(e.target.value as 'formal' | 'concise' | 'friendly')}
                          className="rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800"
                        >
                          <option value="formal">Formal</option>
                          <option value="concise">Concise</option>
                          <option value="friendly">Friendly</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-2">
                        {bodyText.trim().length > 0 && (
                          <button
                            type="button"
                            disabled={aiBusy}
                            onClick={() => handleAiGenerate('polish')}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                          >
                            <Wand2 className="h-3 w-3 text-blue-700" />
                            Polish Draft
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={aiBusy}
                          onClick={() => handleAiGenerate('compose')}
                          className="inline-flex items-center gap-1.5 rounded bg-amber-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                        >
                          {aiBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          {aiBusy ? 'Writing...' : replyContext ? 'Draft AI Reply' : 'Write Email with AI'}
                        </button>
                      </div>
                    </div>
                    {aiNote && <p className="text-[11px] font-medium text-emerald-800">{aiNote}</p>}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject *</label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Message Body</label>
                <textarea
                  rows={8}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-xs font-mono leading-relaxed"
                />
              </div>

              {/* Attachments section */}
              <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Paperclip className="h-3.5 w-3.5 text-slate-500" /> Attachments (PDF / DOCX / Workspace Docs)
                  </span>
                  <label className="cursor-pointer rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100">
                    + Attach Local File
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => setLocalFiles((prev) => [...prev, ...Array.from(e.target.files || [])])}
                    />
                  </label>
                </div>

                {defaultReportUrl && (
                  <label className="flex items-center gap-2 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={attachReport}
                      onChange={(e) => setAttachReport(e.target.checked)}
                    />
                    <FileText className="h-3.5 w-3.5 text-red-600" />
                    <span>Auto-attach generated report: <strong>{defaultReportUrl.filename}</strong></span>
                  </label>
                )}

                {availableDocuments.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1 pt-1 border-t border-slate-200">
                    {availableDocuments.map((d) => (
                      <label key={d.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={selectedDocIds.includes(d.id)}
                          onChange={() => toggleDoc(d.id)}
                        />
                        <span className="truncate">{d.formatted_filename}</span>
                      </label>
                    ))}
                  </div>
                )}

                {localFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {localFiles.map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px]"
                      >
                        {f.name}
                        <button
                          type="button"
                          onClick={() => setLocalFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-red-600"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <a
                  href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to.trim())}&cc=${encodeURIComponent(cc.trim())}&su=${encodeURIComponent(subject.trim())}&body=${encodeURIComponent(bodyText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                  title="Opens your already-logged-in Gmail in browser (attach downloaded PDFs there if needed)"
                >
                  <Mail className="h-3.5 w-3.5" /> Open in Gmail Web
                </a>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!session.hasGmailToken}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Mail className="h-3.5 w-3.5" /> Review & Confirm Send
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
