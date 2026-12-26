import React, { useRef, useState } from 'react';
import {
  Building2,
  Download,
  FileSpreadsheet,
  FileUp,
  Layers,
  Loader2,
  ScanText,
  X,
} from 'lucide-react';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { Project, ProjectSite } from '../types/office';
import type { SolarExcelPreviewPayload } from './SolarExcelImportWizardModal';

interface SolarEntryModeModalProps {
  project: Project;
  targetSite: ProjectSite | null;
  onClose: () => void;
  onChooseSingle: (siteId: number) => void;
  onPreviewReady: (preview: SolarExcelPreviewPayload, targetSiteId: number | null) => void;
}

export const SolarEntryModeModal: React.FC<SolarEntryModeModalProps> = ({
  project,
  targetSite,
  onClose,
  onChooseSingle,
  onPreviewReady,
}) => {
  const excelRef = useRef<HTMLInputElement | null>(null);
  const ocrRef = useRef<HTMLInputElement | null>(null);
  const [busyMode, setBusyMode] = useState<'excel' | 'ocr' | null>(null);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState('');

  const handleExcelPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyMode('excel');
    setStatusText(`AI verifying columns & electrical/area rules for "${file.name}"...`);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`/api/projects/${project.id}/solar/import-excel/preview`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not read Excel file.');
      onPreviewReady(json as SolarExcelPreviewPayload, targetSite ? targetSite.id : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel preview failed.');
    } finally {
      setBusyMode(null);
      setStatusText('');
    }
  };

  const handleHandwrittenPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setBusyMode('ocr');
    setStatusText(
      files.length === 1
        ? `AI extracting & verifying "${files[0].name}"...`
        : `AI extracting & verifying ${files.length} handwritten survey files...`
    );
    setError('');
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      if (targetSite) fd.append('targetSiteId', String(targetSite.id));
      const res = await fetch(`/api/projects/${project.id}/solar/import-handwritten/preview`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not read handwritten survey form.');
      onPreviewReady(json as SolarExcelPreviewPayload, targetSite ? targetSite.id : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Handwritten OCR failed.');
    } finally {
      setBusyMode(null);
      setStatusText('');
    }
  };

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      disabled={busyMode !== null}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              How do you want to add Solar Survey data?
            </h3>
            <p className="mt-0.5 text-[11.5px] text-slate-600">
              {targetSite ? (
                <>
                  Site: <strong className="text-slate-900">{targetSite.site_code} — {targetSite.site_name}</strong>
                </>
              ) : (
                <>
                  Project: <strong className="text-slate-900">{project.title}</strong> (Single or Multi-Site Bulk)
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={busyMode !== null}
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          )}

          {busyMode && (
            <div className="flex items-center gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs font-medium text-indigo-900">
              <Loader2 className="h-4 w-4 animate-spin shrink-0 text-indigo-700" />
              <span>{statusText || 'Processing...'}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Option 1: Single Entry */}
            <button
              type="button"
              disabled={busyMode !== null || !targetSite}
              onClick={() => targetSite && onChooseSingle(targetSite.id)}
              className="group flex flex-col items-start justify-between rounded-xl border-2 border-slate-200 bg-white p-4 text-left transition hover:border-emerald-600 hover:bg-emerald-50/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="space-y-2">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Site Survey Form (Single)</div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600">
                    Open the official 5-step Solar Site Survey Form for one entry. You can type manually or click <strong>Scan Photo / PDF (OCR)</strong> inside to auto-fill from a filled form.
                  </p>
                </div>
              </div>
              <div className="mt-4 inline-flex items-center rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white group-hover:bg-emerald-900">
                {targetSite ? 'Open Site Survey Form' : 'Select a site first'}
              </div>
            </button>

            {/* Option 2: Bulk Entry */}
            <div className="flex flex-col justify-between rounded-xl border-2 border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
              <div className="space-y-2">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-100 text-indigo-800">
                  <Layers className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">Bulk Excel / Multi-Form OCR</div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600">
                    Upload filled Excel/CSV <strong>OR</strong> upload single/multiple handwritten Survey Form photos &amp; multi-page PDFs — AI OCR detects every field automatically for review.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <a
                  href={`/api/reports/solar/${project.id}/template-xlsx`}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5 text-slate-600" />
                  Download Excel Template (.xlsx)
                </a>

                <input
                  ref={excelRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={handleExcelPicked}
                />
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={() => excelRef.current?.click()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {busyMode === 'excel' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                  )}
                  Upload Filled Excel / CSV
                </button>

                <input
                  ref={ocrRef}
                  type="file"
                  accept=".pdf,image/*"
                  multiple
                  className="hidden"
                  onChange={handleHandwrittenPicked}
                />
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={() => ocrRef.current?.click()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-400 bg-indigo-700 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-60"
                >
                  {busyMode === 'ocr' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ScanText className="h-3.5 w-3.5" />
                  )}
                  Upload Handwritten Form (PDF / Photo)
                </button>
                <p className="text-center text-[10px] text-slate-500">
                  Multi-page PDF &amp; multiple photos supported — opens review wizard before saving.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <FileUp className="h-3.5 w-3.5" />
              All bulk uploads open the Review &amp; Verify screen before anything is saved.
            </span>
            <button
              type="button"
              disabled={busyMode !== null}
              onClick={onClose}
              className="font-medium text-slate-700 hover:underline disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
