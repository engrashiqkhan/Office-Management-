import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowRightLeft,
  Copy,
  Download,
  FileText,
  FileUp,
  Mail,
  MessageCircle,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { SafeModalBackdrop } from '../components/SafeModalBackdrop';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateDMY } from '../lib/dateUtils';
import {
  buildMultiDocWhatsAppMessage,
  downloadDocumentsForShare,
  getDocumentDisplayName,
} from '../lib/docHelpers';
import { openWhatsAppChat } from '../lib/whatsapp';
import { useT } from '../i18n/translations';
import type { BootstrapPayload, DocumentRecord, Language } from '../types/office';

interface DocumentsAndAuditViewProps {
  lang: Language;
  data: BootstrapPayload;
  onOpenUpload: () => void;
  onOpenEmail?: (opts: {
    to?: string;
    subject: string;
    body: string;
    documents?: DocumentRecord[];
    selectedDocIds?: number[];
    reportUrl?: { url: string; filename: string; mimeType: string } | null;
  }) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

export const DocumentsAndAuditView: React.FC<DocumentsAndAuditViewProps> = ({
  lang,
  data,
  onOpenUpload,
  onOpenEmail,
  onRequirePassword,
  onRefresh,
}) => {
  const t = useT(lang);
  const [tab, setTab] = useState<'documents' | 'audit'>('documents');
  const [filterDoc, setFilterDoc] = useState('');
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'all' | 'archived'>('active');
  const [selectedDocIds, setSelectedDocIds] = useState<number[]>([]);
  const [moveDoc, setMoveDoc] = useState<DocumentRecord | null>(null);
  const [moveAction, setMoveAction] = useState<'move' | 'copy'>('copy');
  const [targetType, setTargetType] = useState<DocumentRecord['entity_type']>('project');
  const [targetId, setTargetId] = useState<number>(0);

  const activeCount = useMemo(() => data.documents.filter((d) => !d.is_archived).length, [data.documents]);
  const archivedCount = useMemo(() => data.documents.filter((d) => Boolean(d.is_archived)).length, [data.documents]);

  const docs = useMemo(() => {
    const q = filterDoc.trim().toLowerCase();
    return data.documents.filter((d) => {
      if (archiveFilter === 'active' && d.is_archived) return false;
      if (archiveFilter === 'archived' && !d.is_archived) return false;
      if (!q) return true;
      return (
        d.formatted_filename.toLowerCase().includes(q) ||
        d.raw_name.toLowerCase().includes(q) ||
        (d.doc_name_bn || '').toLowerCase().includes(q) ||
        (d.valid_until_year || '').includes(q) ||
        d.doc_category.toLowerCase().includes(q)
      );
    });
  }, [data.documents, filterDoc, archiveFilter]);

  const selectedDocObjects = useMemo(
    () => data.documents.filter((d) => selectedDocIds.includes(d.id)),
    [data.documents, selectedDocIds]
  );

  const toggleDocSelection = (id: number) => {
    setSelectedDocIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = docs.map((d) => d.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedDocIds.includes(id));
    if (allSelected) {
      setSelectedDocIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedDocIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleToggleArchive = async (doc: DocumentRecord) => {
    await apiRequest(`/api/documents/${doc.id}/archive`, {
      method: 'PATCH',
      body: { is_archived: !doc.is_archived },
    });
    await onRefresh();
  };

  const handleMoveCopySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveDoc) return;
    if (moveAction === 'move') {
      onRequirePassword('verify', `Move document ${moveDoc.formatted_filename}`, async (password) => {
        await apiRequest(`/api/documents/${moveDoc.id}/move-copy`, {
          method: 'POST',
          body: {
            action: 'move',
            target_entity_type: targetType,
            target_entity_id: targetId,
            password,
          },
        });
        setMoveDoc(null);
        await onRefresh();
      });
    } else {
      await apiRequest(`/api/documents/${moveDoc.id}/move-copy`, {
        method: 'POST',
        body: {
          action: 'copy',
          target_entity_type: targetType,
          target_entity_id: targetId,
        },
      });
      setMoveDoc(null);
      await onRefresh();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-900">{t.documents.title}</h1>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setTab('documents')}
              className={`rounded-md px-3 py-1.5 font-medium ${
                tab === 'documents' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Documents ({data.documents.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`rounded-md px-3 py-1.5 font-medium ${
                tab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.documents.auditLog} ({data.auditLogs.length})
            </button>
          </div>
          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
          >
            <FileUp className="h-4 w-4" /> {t.documents.uploadDoc}
          </button>
        </div>
      </div>

      {tab === 'documents' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={filterDoc}
              onChange={(e) => setFilterDoc(e.target.value)}
              placeholder="Filter by filename, name, year, or category..."
              className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <div className="flex rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setArchiveFilter('active')}
                className={`rounded-md px-3 py-1 font-medium ${
                  archiveFilter === 'active' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {lang === 'bn' ? `সচল (${activeCount})` : `Active (${activeCount})`}
              </button>
              <button
                type="button"
                onClick={() => setArchiveFilter('all')}
                className={`rounded-md px-3 py-1 font-medium ${
                  archiveFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {lang === 'bn' ? `সব (${data.documents.length})` : `All (${data.documents.length})`}
              </button>
              <button
                type="button"
                onClick={() => setArchiveFilter('archived')}
                className={`rounded-md px-3 py-1 font-medium ${
                  archiveFilter === 'archived' ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                {lang === 'bn' ? `আর্কাইভ (${archivedCount})` : `Archived (${archivedCount})`}
              </button>
            </div>
          </div>

          {selectedDocObjects.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs">
              <span className="font-semibold text-blue-900">
                {selectedDocObjects.length} {lang === 'bn' ? 'টি ডকুমেন্ট বাছাইকৃত' : 'document(s) selected'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenEmail && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenEmail({
                        subject: `Office Documents (${selectedDocObjects.length})`,
                        body: buildMultiDocWhatsAppMessage(selectedDocObjects, 'Office Management', lang).replace(/\*/g, ''),
                        documents: data.documents,
                        selectedDocIds: selectedDocObjects.map((d) => d.id),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-800"
                  >
                    <Mail className="h-3 w-3" /> Email ({selectedDocObjects.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await downloadDocumentsForShare(selectedDocObjects);
                    openWhatsAppChat({
                      text: buildMultiDocWhatsAppMessage(selectedDocObjects, 'Office Management', lang),
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                >
                  <MessageCircle className="h-3 w-3" /> WhatsApp ({selectedDocObjects.length})
                </button>
                <button
                  type="button"
                  onClick={() => downloadDocumentsForShare(selectedDocObjects)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3 w-3" /> Download
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDocIds([])}
                  className="text-[11px] font-medium text-slate-600 hover:underline"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {docs.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">{t.common.noData}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2 w-7">
                      <input
                        type="checkbox"
                        checked={docs.length > 0 && docs.every((d) => selectedDocIds.includes(d.id))}
                        onChange={toggleSelectAllVisible}
                        className="h-3.5 w-3.5 rounded border-slate-300"
                      />
                    </th>
                    <th className="py-2 pr-3 font-medium">Document / Filename</th>
                    <th className="py-2 pr-3 font-medium">Folder / Scope</th>
                    <th className="py-2 pr-3 font-medium">Validity & Size</th>
                    <th className="py-2 pr-3 font-medium">Uploaded</th>
                    <th className="py-2 text-right font-medium">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {docs.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={selectedDocIds.includes(d.id)}
                          onChange={() => toggleDocSelection(d.id)}
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                          <FileText className="h-4 w-4 shrink-0 text-blue-700" />
                          <span>{getDocumentDisplayName(d, lang)}</span>
                          {d.valid_until_year && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-emerald-800">
                              Valid: {d.valid_until_year}
                            </span>
                          )}
                          {Boolean(d.is_archived) && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Archived
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">{d.formatted_filename}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        {d.entity_type} · {d.doc_category}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-700">
                        {formatBytes(d.original_size_bytes)} → {formatBytes(d.optimized_size_bytes)} ({d.paper_target})
                        {d.fallback_used ? ' · Fallback' : ''}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-tabular text-slate-500">
                        {formatDateDMY(d.uploaded_at)}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={`/api/documents/${d.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 font-medium text-blue-700 hover:bg-blue-50"
                          >
                            <Download className="h-3 w-3" /> Open
                          </a>
                          {onOpenEmail && (
                            <button
                              type="button"
                              title="Email this PDF"
                              onClick={() =>
                                onOpenEmail({
                                  subject: d.raw_name || d.formatted_filename,
                                  body: buildMultiDocWhatsAppMessage([d], 'Office Management', lang).replace(/\*/g, ''),
                                  documents: data.documents,
                                  selectedDocIds: [d.id],
                                })
                              }
                              className="rounded border border-blue-200 p-1 text-blue-700 hover:bg-blue-50"
                            >
                              <Mail className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Download & share on WhatsApp"
                            onClick={async () => {
                              await downloadDocumentsForShare([d]);
                              openWhatsAppChat({
                                text: buildMultiDocWhatsAppMessage([d], 'Office Management', lang),
                              });
                            }}
                            className="rounded border border-emerald-200 p-1 text-emerald-700 hover:bg-emerald-50"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={d.is_archived ? 'Restore to Active' : 'Archive document'}
                            onClick={() => handleToggleArchive(d)}
                            className={`rounded border p-1 ${
                              d.is_archived
                                ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                : 'border-slate-200 text-slate-500 hover:bg-amber-50 hover:text-amber-700'
                            }`}
                          >
                            {d.is_archived ? (
                              <ArchiveRestore className="h-3.5 w-3.5" />
                            ) : (
                              <Archive className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            title="Move / Copy"
                            onClick={() => {
                              setMoveDoc(d);
                              setMoveAction('copy');
                              setTargetType(d.entity_type);
                              setTargetId(d.entity_id);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-100"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Delete"
                            onClick={() =>
                              onRequirePassword('delete', `Delete document ${d.formatted_filename}`, async (password) => {
                                await apiRequest(`/api/documents/${d.id}`, {
                                  method: 'DELETE',
                                  body: { password },
                                });
                                await onRefresh();
                              })
                            }
                            className="p-1 text-slate-400 hover:text-red-600"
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
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            Protected Changes, Sequence Overrides & PDF Optimization Log
          </div>
          {data.auditLogs.length === 0 ? (
            <p className="py-6 text-xs text-slate-500">{t.common.noData}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Timestamp</th>
                    <th className="py-2 pr-3 font-medium">Module</th>
                    <th className="py-2 pr-3 font-medium">Action</th>
                    <th className="py-2 pr-3 font-medium">Entity</th>
                    <th className="py-2 font-medium">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3 font-mono-tabular text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDateDMY(log.created_at)} {log.created_at.slice(11, 19)}
                      </td>
                      <td className="py-2 pr-3 font-medium text-slate-700">{log.module}</td>
                      <td className="py-2 pr-3 font-mono-tabular text-slate-700">{log.action}</td>
                      <td className="py-2 pr-3 font-mono-tabular text-slate-500">
                        {log.entity_type}#{log.entity_id}
                      </td>
                      <td className="py-2 text-slate-800">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Move / Copy Modal */}
      {moveDoc && (
        <SafeModalBackdrop open onClose={() => setMoveDoc(null)}>
          <form
            onSubmit={handleMoveCopySubmit}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="h-4 w-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-slate-900">Move or Copy Document</h3>
              </div>
              <button
                type="button"
                onClick={() => setMoveDoc(null)}
                aria-label="Close"
                title="Close (Esc)"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 font-mono-tabular">{moveDoc.formatted_filename}</p>

            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setMoveAction('copy')}
                className={`flex-1 rounded-lg border py-2 font-medium ${
                  moveAction === 'copy' ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300'
                }`}
              >
                Copy (Keep original)
              </button>
              <button
                type="button"
                onClick={() => setMoveAction('move')}
                className={`flex-1 rounded-lg border py-2 font-medium ${
                  moveAction === 'move' ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300'
                }`}
              >
                Move (Password required)
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block font-medium text-slate-700">Target Module</label>
              <select
                value={targetType}
                onChange={(e) => {
                  setTargetType(e.target.value as DocumentRecord['entity_type']);
                  setTargetId(0);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              >
                <option value="project">Project</option>
                <option value="court_case">Court Case</option>
                <option value="company">Company</option>
                <option value="general">General Office</option>
              </select>

              {targetType !== 'general' && (
                <select
                  value={targetId}
                  onChange={(e) => setTargetId(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                >
                  <option value={0}>-- Select Target Record --</option>
                  {targetType === 'project' &&
                    data.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_code} — {p.title}
                      </option>
                    ))}
                  {targetType === 'court_case' &&
                    data.courtCases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.ref_no} ({c.case_no}) — {c.case_name}
                      </option>
                    ))}
                  {targetType === 'company' &&
                    data.companies.map((co) => (
                      <option key={co.id} value={co.id}>
                        {co.company_code} — {co.name}
                      </option>
                    ))}
                </select>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMoveDoc(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs"
              >
                {t.common.cancel}
              </button>
              <button type="submit" className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white">
                Confirm
              </button>
            </div>
          </form>
        </SafeModalBackdrop>
      )}
    </div>
  );
};
