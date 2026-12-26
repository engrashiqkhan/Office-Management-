import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Forward,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  Paperclip,
  RefreshCw,
  Reply,
  Search,
  Send,
  Sparkles,
  Star,
} from 'lucide-react';
import {
  downloadGmailAttachment,
  getGmailMessageDetail,
  getGmailSessionState,
  listGmailMessages,
  signInWithGmailOAuth,
  signOutGmailOAuth,
  subscribeGmailSession,
  type GmailFolder,
  type GmailMessageDetail,
  type GmailMessageSummary,
  type GmailSessionState,
} from '../lib/googleAuth';
import type { EmailReplyContext } from '../components/EmailComposeModal';
import type { BootstrapPayload, DocumentRecord, Language } from '../types/office';

interface GmailWorkspaceViewProps {
  lang: Language;
  data: BootstrapPayload;
  onOpenCompose: (opts: {
    to?: string;
    cc?: string;
    subject: string;
    body: string;
    defaultAiPrompt?: string;
    replyContext?: EmailReplyContext | null;
    documents?: DocumentRecord[];
  }) => void;
}

function extractEmailAddress(headerVal: string): string {
  const match = headerVal.match(/<([^>]+)>/);
  return (match ? match[1] : headerVal).trim();
}

function formatSenderName(fromHeader: string): string {
  const clean = fromHeader.replace(/<[^>]+>/g, '').replace(/"/g, '').trim();
  return clean || fromHeader;
}

function formatShortEmailDate(internalMs: number, fallback: string): string {
  if (!internalMs) return fallback.slice(0, 16);
  const d = new Date(internalMs);
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

export const GmailWorkspaceView: React.FC<GmailWorkspaceViewProps> = ({
  lang,
  data,
  onOpenCompose,
}) => {
  const [session, setSession] = useState<GmailSessionState>(() => getGmailSessionState());
  const [signingIn, setSigningIn] = useState(false);
  const [folder, setFolder] = useState<GmailFolder>('INBOX');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [listLoading, setListLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string>('');
  const [selectedDetail, setSelectedDetail] = useState<GmailMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [downloadingAttId, setDownloadingAttId] = useState('');
  const [error, setError] = useState('');
  const [aiQuickInstruction, setAiQuickInstruction] = useState('');

  useEffect(() => {
    return subscribeGmailSession(() => {
      setSession(getGmailSessionState());
    });
  }, []);

  const loadFolder = useCallback(
    async (targetFolder: GmailFolder, query: string, appendPageToken?: string) => {
      if (!getGmailSessionState().hasGmailToken) return;
      if (appendPageToken) {
        setLoadingMore(true);
      } else {
        setListLoading(true);
        setError('');
      }
      try {
        const res = await listGmailMessages({
          folder: targetFolder,
          query,
          maxResults: 20,
          pageToken: appendPageToken,
        });
        if (appendPageToken) {
          setMessages((prev) => [...prev, ...res.messages]);
        } else {
          setMessages(res.messages);
          if (res.messages.length > 0) {
            setSelectedId((prev) =>
              res.messages.some((m) => m.id === prev) ? prev : res.messages[0].id
            );
          } else {
            setSelectedId('');
            setSelectedDetail(null);
          }
        }
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to fetch Gmail messages.');
      } finally {
        setListLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    if (session.hasGmailToken) {
      loadFolder(folder, activeQuery);
    } else {
      setMessages([]);
      setSelectedId('');
      setSelectedDetail(null);
      setNextPageToken(undefined);
    }
  }, [session.hasGmailToken, folder, activeQuery, loadFolder]);

  useEffect(() => {
    if (!session.hasGmailToken || !selectedId) {
      setSelectedDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    getGmailMessageDetail(selectedId)
      .then((detail) => {
        if (!cancelled) {
          setSelectedDetail(detail);
          setAiQuickInstruction('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load email content.');
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session.hasGmailToken, selectedId]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setError('');
    try {
      const next = await signInWithGmailOAuth();
      setSession(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const openNewComposeWithAi = (promptSeed = '') => {
    onOpenCompose({
      to: '',
      subject: '',
      body: '',
      defaultAiPrompt: promptSeed,
      replyContext: null,
      documents: data.documents,
    });
  };

  const openReplyCompose = (msg: GmailMessageDetail, aiPromptSeed = '') => {
    const replyToAddr = folder === 'SENT' ? extractEmailAddress(msg.to) : extractEmailAddress(msg.from);
    const subj = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
    const refs = [msg.referencesHeader, msg.messageIdHeader].filter(Boolean).join(' ').trim();
    onOpenCompose({
      to: replyToAddr,
      subject: subj,
      body: aiPromptSeed ? '' : `\n\n--- On ${msg.date}, ${msg.from} wrote ---\n${msg.bodyText.slice(0, 1200)}`,
      defaultAiPrompt: aiPromptSeed,
      replyContext: {
        threadId: msg.threadId,
        inReplyTo: msg.messageIdHeader,
        references: refs,
        originalFrom: msg.from,
        originalSubject: msg.subject,
        originalBody: msg.bodyText.slice(0, 3000),
      },
      documents: data.documents,
    });
  };

  const openForwardCompose = (msg: GmailMessageDetail) => {
    const subj = /^fwd:/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`;
    onOpenCompose({
      to: '',
      subject: subj,
      body: `\n\n---------- Forwarded message ----------\nFrom: ${msg.from}\nDate: ${msg.date}\nSubject: ${msg.subject}\nTo: ${msg.to}\n\n${msg.bodyText}`,
      replyContext: null,
      documents: data.documents,
    });
  };

  // Signed-out Connect Screen (Strictly real state — zero fake or seeded messages)
  if (!session.hasGmailToken) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-6 md:p-8 shadow-xs">
          <div className="max-w-2xl mx-auto text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 border border-blue-200 text-blue-700">
              <Mail className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                {lang === 'bn' ? 'অ্যাপের ভেতরেই জিমেইল (ইনবক্স ও এআই মেইল)' : 'Gmail Inbox & AI Email Workspace'}
              </h1>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                {lang === 'bn'
                  ? 'আপনার গুগল অ্যাকাউন্ট সংযুক্ত করলে অ্যাপ থেকেই ইনবক্স পড়া, অ্যাটাচমেন্ট ডাউনলোড, এবং এআই দিয়ে মেইল লিখে কনফার্ম করে পাঠানো যাবে।'
                  : 'Connect your Google account with permission to view your real Gmail Inbox, Sent & Starred emails, download attachments, draft replies with AI, and send emails directly from Office Management.'}
              </p>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-left text-xs text-red-800 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span className="break-words font-medium">{error}</span>
                </div>
                {error.toLowerCase().includes('unauthorized-domain') && (
                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <button
                      type="button"
                      onClick={() => {
                        const h = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
                        void navigator.clipboard?.writeText(h);
                      }}
                      className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100"
                    >
                      Copy Domain ({typeof window !== 'undefined' ? window.location.hostname : 'localhost'})
                    </button>
                    <a
                      href="https://console.firebase.google.com/project/gen-lang-client-0577902007/authentication/settings"
                      target="_blank"
                      rel="noreferrer"
                      className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100"
                    >
                      Open Firebase Authorized Domains
                    </a>
                  </div>
                )}
              </div>
            )}

            <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={signingIn}
                onClick={handleSignIn}
                className="inline-flex items-center gap-2.5 rounded-md border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-60"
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
            <p className="text-[11px] text-slate-500">
              Access token is held strictly in browser memory for your current session and is never stored on disk.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const folders: Array<{ id: GmailFolder; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'INBOX', label: 'Inbox', icon: Inbox },
    { id: 'SENT', label: 'Sent', icon: Send },
    { id: 'STARRED', label: 'Starred', icon: Star },
    { id: 'ALL', label: 'All Mail', icon: Mail },
  ];

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 border border-blue-200 text-blue-700 shrink-0">
            <Mail className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-slate-900 truncate">Gmail Workspace</h1>
            <p className="text-[11px] text-emerald-700 font-medium truncate">
              Connected: {session.email}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openNewComposeWithAi('')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Compose with AI
          </button>
          <button
            type="button"
            disabled={listLoading}
            onClick={() => loadFolder(folder, activeQuery)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${listLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => signOutGmailOAuth()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Disconnect
          </button>
        </div>
      </div>

      {/* Folder Tabs & Search */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {folders.map((f) => {
            const Icon = f.icon;
            const active = folder === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFolder(f.id);
                  setSelectedId('');
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active ? 'bg-white text-blue-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {f.label}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(searchInput.trim());
          }}
          className="flex flex-1 max-w-md items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search Gmail (sender, subject, keyword)..."
              className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Search
          </button>
          {activeQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setActiveQuery('');
              }}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              Clear
            </button>
          )}
        </form>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => loadFolder(folder, activeQuery)}
            className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      )}

      {/* Full-Screen Folder List OR Full-Screen Email Reader (No Column Squeeze) */}
      {!selectedId ? (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          <div className="border-b border-slate-100 px-4 py-2.5 text-[11px] font-semibold text-slate-500 flex items-center justify-between bg-slate-50">
            <span>{folders.find((f) => f.id === folder)?.label}</span>
            <span>{messages.length} loaded</span>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-100 max-h-[72vh]">
            {listLoading ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3, 4, 5].map((k) => (
                  <div key={k} className="animate-pulse space-y-1.5 border-b border-slate-100 pb-3">
                    <div className="h-3 w-1/2 rounded bg-slate-200" />
                    <div className="h-3 w-3/4 rounded bg-slate-100" />
                    <div className="h-2.5 w-full rounded bg-slate-100" />
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                No emails found in this view{activeQuery ? ` matching "${activeQuery}"` : ''}.
              </div>
            ) : (
              messages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedId(m.id)}
                  className="w-full text-left px-4 py-3 transition-colors hover:bg-slate-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs truncate flex items-center gap-1.5 ${
                        m.unread ? 'font-bold text-slate-900' : 'font-medium text-slate-700'
                      }`}
                    >
                      {m.unread && <span className="h-2 w-2 rounded-full bg-blue-600 shrink-0" />}
                      {folder === 'SENT' ? `To: ${formatSenderName(m.to || 'Recipient')}` : formatSenderName(m.from)}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0 font-mono-tabular">
                      {formatShortEmailDate(m.internalDateMs, m.date)}
                    </span>
                  </div>
                  <div className={`mt-0.5 text-xs truncate ${m.unread ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>
                    {m.subject}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 truncate">{m.snippet}</div>
                </button>
              ))
            )}
          </div>

          {nextPageToken && !listLoading && (
            <div className="border-t border-slate-100 p-2.5 bg-slate-50 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => loadFolder(folder, activeQuery, nextPageToken)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
                {loadingMore ? 'Loading...' : 'Load Older Emails'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
            <button
              type="button"
              onClick={() => {
                setSelectedId('');
                setSelectedDetail(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to {folders.find((f) => f.id === folder)?.label || 'Messages'}
            </button>
          </div>
          {detailLoading ? (
            <div className="flex flex-1 items-center justify-center p-12 text-xs text-slate-500 gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
              Loading email...
            </div>
          ) : !selectedDetail ? (
            <div className="flex flex-1 items-center justify-center p-12 text-center text-xs text-slate-500">
              Select an email from the list to read its full content, download attachments, or reply with AI.
            </div>
          ) : (
            <div className="flex flex-col flex-1 overflow-y-auto">
              {/* Message Header */}
              <div className="border-b border-slate-200 p-4 space-y-2.5 bg-slate-50/70">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 leading-snug">{selectedDetail.subject}</h2>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openReplyCompose(selectedDetail)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Reply className="h-3.5 w-3.5" />
                      Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => openForwardCompose(selectedDetail)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Forward className="h-3.5 w-3.5" />
                      Forward
                    </button>
                  </div>
                </div>

                <div className="text-xs text-slate-600 space-y-0.5">
                  <div>
                    <span className="font-semibold text-slate-700">From:</span> {selectedDetail.from}
                  </div>
                  {selectedDetail.to && (
                    <div>
                      <span className="font-semibold text-slate-700">To:</span> {selectedDetail.to}
                    </div>
                  )}
                  {selectedDetail.cc && (
                    <div>
                      <span className="font-semibold text-slate-700">CC:</span> {selectedDetail.cc}
                    </div>
                  )}
                  <div>
                    <span className="font-semibold text-slate-700">Date:</span> {selectedDetail.date}
                  </div>
                </div>

                {/* Attachments */}
                {selectedDetail.attachments.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-2">
                    {selectedDetail.attachments.map((att) => (
                      <button
                        key={att.attachmentId}
                        type="button"
                        disabled={downloadingAttId === att.attachmentId}
                        onClick={async () => {
                          setDownloadingAttId(att.attachmentId);
                          try {
                            await downloadGmailAttachment(
                              selectedDetail.id,
                              att.attachmentId,
                              att.filename,
                              att.mimeType
                            );
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Attachment download failed.');
                          } finally {
                            setDownloadingAttId('');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-blue-50 hover:border-blue-300"
                      >
                        <Paperclip className="h-3 w-3 text-slate-500" />
                        <span className="max-w-[180px] truncate">{att.filename}</span>
                        {downloadingAttId === att.attachmentId ? (
                          <Loader2 className="h-3 w-3 animate-spin text-blue-700" />
                        ) : (
                          <Download className="h-3 w-3 text-blue-700" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Quick AI Reply Bar */}
              <div className="border-b border-amber-200 bg-amber-50/70 px-4 py-2.5 flex flex-wrap items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                <input
                  type="text"
                  value={aiQuickInstruction}
                  onChange={(e) => setAiQuickInstruction(e.target.value)}
                  placeholder="Write AI reply instruction (e.g. dhonnobad janai bolo kal 10 tai report pathacchi)..."
                  className="flex-1 min-w-[200px] rounded border border-amber-300 bg-white px-2.5 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => openReplyCompose(selectedDetail, aiQuickInstruction.trim() || 'Write a polite professional reply addressing this email.')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 shrink-0"
                >
                  <Sparkles className="h-3 w-3" />
                  Draft Reply with AI
                </button>
              </div>

              {/* Body */}
              <div className="p-4 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed font-sans flex-1">
                {selectedDetail.bodyText || '(Empty message body)'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
