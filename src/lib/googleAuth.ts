import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

// Strictly in-memory Gmail OAuth access token (never stored in localStorage or sessionStorage)
let inMemoryGmailAccessToken: string | null = null;
let currentGoogleUser: User | null = auth.currentUser;

type Listener = () => void;
const listeners = new Set<Listener>();

function notifyListeners(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

onAuthStateChanged(auth, (user) => {
  currentGoogleUser = user;
  if (!user) {
    inMemoryGmailAccessToken = null;
  }
  notifyListeners();
});

export interface GmailSessionState {
  signedIn: boolean;
  hasGmailToken: boolean;
  email: string;
  displayName: string;
}

export function getGmailSessionState(): GmailSessionState {
  return {
    signedIn: Boolean(currentGoogleUser),
    hasGmailToken: Boolean(inMemoryGmailAccessToken),
    email: currentGoogleUser?.email || '',
    displayName: currentGoogleUser?.displayName || '',
  };
}

export function subscribeGmailSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearInMemoryGmailToken(): void {
  inMemoryGmailAccessToken = null;
  notifyListeners();
}

export async function signInWithGmailOAuth(): Promise<GmailSessionState> {
  const provider = new GoogleAuthProvider();
  for (const scope of GMAIL_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'consent select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    inMemoryGmailAccessToken = credential?.accessToken || null;
    currentGoogleUser = result.user;
    notifyListeners();
    if (!inMemoryGmailAccessToken) {
      throw new Error(
        'Google sign-in succeeded, but Gmail permission was not granted. Please retry and approve Gmail read & send permissions.'
      );
    }
    return getGmailSessionState();
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const codeSuffix = code ? ` [${code}]` : '';
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    const projectId = String((firebaseConfig as any)?.projectId || '');
    const consoleUrl = projectId
      ? `https://console.firebase.google.com/project/${projectId}/authentication/settings`
      : 'https://console.firebase.google.com/';
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        `Google Sign-In blocked because domain "${host || origin}" is not listed in Firebase Authorized domains${codeSuffix}. Open ${consoleUrl} → Authorized domains → Add domain "${host || origin}", wait 1 minute, and retry.`
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        `Sign-In popup was blocked${codeSuffix}. Allow popups for ${origin} or use "Open in Gmail Web" to access email immediately.`
      );
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error(`Google Sign-In window was closed before completing login${codeSuffix}. Please try again.`);
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        `Google Sign-In provider is disabled in Firebase Console${codeSuffix}. Enable Google under Authentication -> Sign-in method.`
      );
    }
    if (code === 'auth/network-request-failed') {
      throw new Error(`Network error while connecting to Google${codeSuffix}. Please check your internet connection and retry.`);
    }
    if (msg.toLowerCase().includes('disallowed_useragent')) {
      throw new Error(
        `Google blocked embedded sign-in${codeSuffix}. Open in your browser or use "Open in Gmail Web".`
      );
    }
    if (msg.toLowerCase().includes('access_denied') || code === 'auth/user-disabled') {
      throw new Error(
        `Google denied access for this account${codeSuffix}. If your OAuth app is in Testing mode, add your Gmail as a Test User in Google Cloud Console.`
      );
    }
    throw new Error(
      `${msg || 'Google Sign-In failed'}${codeSuffix}${origin ? ` (origin: ${origin})` : ''}.`
    );
  }
}

export async function signOutGmailOAuth(): Promise<void> {
  inMemoryGmailAccessToken = null;
  await signOut(auth);
  currentGoogleUser = null;
  notifyListeners();
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return uint8ToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8(b64url: string): Uint8Array {
  const norm = (b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const binary = atob(norm + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64UrlToUtf8(b64url: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(base64UrlToUint8(b64url));
  } catch {
    return '';
  }
}

function encodeMimeHeader(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  const b64 = uint8ToBase64(new TextEncoder().encode(value));
  return `=?UTF-8?B?${b64}?=`;
}

async function gmailFetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  if (!inMemoryGmailAccessToken) {
    const err = new Error('Please sign in with Google to access Gmail.') as Error & { needsAuth?: boolean };
    err.needsAuth = true;
    throw err;
  }
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${inMemoryGmailAccessToken}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401 || res.status === 403) {
    const detail = await res.text().catch(() => '');
    inMemoryGmailAccessToken = null;
    notifyListeners();
    const err = new Error(
      detail.toLowerCase().includes('insufficient')
        ? 'Gmail permissions updated to read & send emails. Please sign in with Google again to approve access.'
        : 'Gmail session expired or permission declined. Please sign in with Google again.'
    ) as Error & { needsAuth?: boolean };
    err.needsAuth = true;
    throw err;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gmail API error (${res.status}): ${errText}`);
  }
  return res.json() as Promise<T>;
}

export type GmailFolder = 'INBOX' | 'SENT' | 'STARRED' | 'ALL';

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  snippet: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  internalDateMs: number;
  hasAttachments?: boolean;
}

export interface GmailAttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  cc: string;
  messageIdHeader: string;
  referencesHeader: string;
  bodyText: string;
  attachments: GmailAttachmentMeta[];
}

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, key: string): string {
  if (!Array.isArray(headers)) return '';
  const target = key.toLowerCase();
  const found = headers.find((h) => String(h?.name || '').toLowerCase() === target);
  return String(found?.value || '').trim();
}

function htmlToReadablePlainText(html: string): string {
  if (!html) return '';
  try {
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style, noscript, head').forEach((el) => el.remove());
      doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
      doc.querySelectorAll('p, div, tr, li, h1, h2, h3, h4, blockquote').forEach((el) => {
        el.append('\n');
      });
      return (doc.body?.textContent || '')
        .replace(/\u00a0/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
  } catch {
    // fallback below
  }
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPartsRecursive(
  part: any,
  acc: { plainTexts: string[]; htmlTexts: string[]; attachments: GmailAttachmentMeta[] }
): void {
  if (!part) return;
  const mime = String(part.mimeType || '').toLowerCase();
  const filename = String(part.filename || '').trim();
  const bodyData = String(part.body?.data || '');
  const attachmentId = String(part.body?.attachmentId || '');

  if (filename && attachmentId) {
    acc.attachments.push({
      attachmentId,
      filename,
      mimeType: mime || 'application/octet-stream',
      size: Number(part.body?.size || 0),
    });
  } else if (mime === 'text/plain' && bodyData) {
    acc.plainTexts.push(base64UrlToUtf8(bodyData));
  } else if (mime === 'text/html' && bodyData) {
    acc.htmlTexts.push(base64UrlToUtf8(bodyData));
  }

  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      extractPartsRecursive(child, acc);
    }
  }
}

export async function listGmailMessages(opts?: {
  folder?: GmailFolder;
  query?: string;
  maxResults?: number;
  pageToken?: string;
}): Promise<{ messages: GmailMessageSummary[]; nextPageToken?: string; resultSizeEstimate?: number }> {
  const folder = opts?.folder || 'INBOX';
  const params = new URLSearchParams();
  params.set('maxResults', String(opts?.maxResults || 20));
  if (folder !== 'ALL') {
    params.set('labelIds', folder);
  }
  if (opts?.query && opts.query.trim()) {
    params.set('q', opts.query.trim());
  }
  if (opts?.pageToken) {
    params.set('pageToken', opts.pageToken);
  }

  const listRes = await gmailFetchJson<{
    messages?: Array<{ id: string; threadId: string }>;
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }>(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`);

  const refs = Array.isArray(listRes.messages) ? listRes.messages : [];
  if (refs.length === 0) {
    return { messages: [], nextPageToken: listRes.nextPageToken, resultSizeEstimate: 0 };
  }

  const summaries = await Promise.all(
    refs.map(async (ref) => {
      const metaUrl =
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}` +
        `?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`;
      const m = await gmailFetchJson<any>(metaUrl);
      const headers = m?.payload?.headers || [];
      const labels: string[] = Array.isArray(m?.labelIds) ? m.labelIds : [];
      return {
        id: String(m.id || ref.id),
        threadId: String(m.threadId || ref.threadId || ''),
        labelIds: labels,
        unread: labels.includes('UNREAD'),
        starred: labels.includes('STARRED'),
        snippet: String(m.snippet || ''),
        subject: getHeader(headers, 'Subject') || '(No Subject)',
        from: getHeader(headers, 'From') || 'Unknown Sender',
        to: getHeader(headers, 'To'),
        date: getHeader(headers, 'Date'),
        internalDateMs: Number(m.internalDate || 0),
      } satisfies GmailMessageSummary;
    })
  );

  return {
    messages: summaries,
    nextPageToken: listRes.nextPageToken,
    resultSizeEstimate: listRes.resultSizeEstimate,
  };
}

export async function getGmailMessageDetail(messageId: string): Promise<GmailMessageDetail> {
  const m = await gmailFetchJson<any>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`
  );
  const headers = m?.payload?.headers || [];
  const labels: string[] = Array.isArray(m?.labelIds) ? m.labelIds : [];
  const parsed = { plainTexts: [] as string[], htmlTexts: [] as string[], attachments: [] as GmailAttachmentMeta[] };
  extractPartsRecursive(m?.payload, parsed);

  const plainBody = parsed.plainTexts.join('\n\n').trim();
  const htmlFallback = parsed.htmlTexts.length > 0 ? htmlToReadablePlainText(parsed.htmlTexts.join('\n\n')) : '';

  return {
    id: String(m.id || messageId),
    threadId: String(m.threadId || ''),
    labelIds: labels,
    unread: labels.includes('UNREAD'),
    starred: labels.includes('STARRED'),
    snippet: String(m.snippet || ''),
    subject: getHeader(headers, 'Subject') || '(No Subject)',
    from: getHeader(headers, 'From') || 'Unknown Sender',
    to: getHeader(headers, 'To'),
    cc: getHeader(headers, 'Cc'),
    date: getHeader(headers, 'Date'),
    messageIdHeader: getHeader(headers, 'Message-ID'),
    referencesHeader: getHeader(headers, 'References'),
    internalDateMs: Number(m.internalDate || 0),
    bodyText: plainBody || htmlFallback || String(m.snippet || ''),
    attachments: parsed.attachments,
    hasAttachments: parsed.attachments.length > 0,
  };
}

export async function downloadGmailAttachment(
  messageId: string,
  attachmentId: string,
  filename: string,
  mimeType: string
): Promise<void> {
  const res = await gmailFetchJson<{ data?: string }>(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`
  );
  if (!res.data) {
    throw new Error('Attachment data is empty.');
  }
  const bytes = base64UrlToUint8(res.data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'attachment';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export interface EmailAttachmentPayload {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

export async function sendEmailViaGmailApi(opts: {
  to: string;
  cc?: string;
  subject: string;
  bodyText: string;
  attachments?: EmailAttachmentPayload[];
  threadId?: string;
  inReplyTo?: string;
  references?: string;
}): Promise<{ id: string; threadId?: string }> {
  if (!inMemoryGmailAccessToken) {
    const err = new Error('Please sign in with Google to authorize Gmail sending.') as Error & { needsAuth?: boolean };
    err.needsAuth = true;
    throw err;
  }

  const fromEmail = currentGoogleUser?.email || 'me';
  const attachments = opts.attachments || [];
  const boundary = `office_mgmt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const headers: string[] = [
    `From: ${fromEmail}`,
    `To: ${opts.to.trim()}`,
    ...(opts.cc && opts.cc.trim() ? [`Cc: ${opts.cc.trim()}`] : []),
    `Subject: ${encodeMimeHeader(opts.subject.trim())}`,
    ...(opts.inReplyTo && opts.inReplyTo.trim() ? [`In-Reply-To: ${opts.inReplyTo.trim()}`] : []),
    ...(opts.references && opts.references.trim() ? [`References: ${opts.references.trim()}`] : []),
    'MIME-Version: 1.0',
  ];

  let mimeMessage = '';
  if (attachments.length === 0) {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push('Content-Transfer-Encoding: base64');
    const bodyB64 = uint8ToBase64(new TextEncoder().encode(opts.bodyText));
    mimeMessage = `${headers.join('\r\n')}\r\n\r\n${bodyB64}`;
  } else {
    headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
    const parts: string[] = [
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      uint8ToBase64(new TextEncoder().encode(opts.bodyText)),
    ];
    for (const att of attachments) {
      const safeName = att.filename.replace(/"/g, '_');
      const b64 = uint8ToBase64(att.bytes);
      const wrapped = b64.match(/.{1,76}/g)?.join('\r\n') || b64;
      parts.push(
        `--${boundary}`,
        `Content-Type: ${att.mimeType || 'application/octet-stream'}; name="${safeName}"`,
        `Content-Disposition: attachment; filename="${safeName}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrapped
      );
    }
    parts.push(`--${boundary}--`);
    mimeMessage = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
  }

  const raw = utf8ToBase64Url(mimeMessage);
  return gmailFetchJson<{ id: string; threadId?: string }>(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        raw,
        ...(opts.threadId ? { threadId: opts.threadId } : {}),
      }),
    }
  );
}
