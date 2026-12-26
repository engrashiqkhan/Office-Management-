import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  Layers,
  Trash2,
  X,
} from 'lucide-react';
import { SafeModalBackdrop } from './SafeModalBackdrop';

export type DuplicateResolutionAction = 'remove' | 'merge' | 'keep_separate';

export interface DuplicateDiffItem {
  field: string;
  label: string;
  existingVal: string;
  incomingVal: string;
}

export interface DuplicateCandidateItem {
  id: string;
  title: string;
  subtitle: string;
  sourceLabel: string;
  duplicateType: 'exact' | 'diff';
  diffs: DuplicateDiffItem[];
  recommendedAction: DuplicateResolutionAction;
  initialAction?: DuplicateResolutionAction;
  allowKeepSeparate?: boolean;
}

interface SolarDuplicateResolverModalProps {
  title?: string;
  subtitle?: string;
  items: DuplicateCandidateItem[];
  onApply: (decisions: Record<string, DuplicateResolutionAction>) => void;
  onClose: () => void;
}

export const SolarDuplicateResolverModal: React.FC<SolarDuplicateResolverModalProps> = ({
  title = 'Duplicate Name Entries Detected',
  subtitle = 'Review each duplicate entry below. Exact matches recommend Remove; entries with changes show exact field differences.',
  items,
  onApply,
  onClose,
}) => {
  const [choices, setChoices] = useState<Record<string, DuplicateResolutionAction>>(() => {
    const init: Record<string, DuplicateResolutionAction> = {};
    for (const it of items) {
      init[it.id] = it.initialAction || it.recommendedAction;
    }
    return init;
  });

  const exactCount = useMemo(() => items.filter((i) => i.duplicateType === 'exact').length, [items]);
  const diffCount = useMemo(() => items.filter((i) => i.duplicateType === 'diff').length, [items]);

  const setChoice = (id: string, action: DuplicateResolutionAction) => {
    setChoices((prev) => ({ ...prev, [id]: action }));
  };

  const applyRecommendedAll = () => {
    const next: Record<string, DuplicateResolutionAction> = {};
    for (const it of items) {
      next[it.id] = it.recommendedAction;
    }
    setChoices(next);
  };

  const removeExactAll = () => {
    setChoices((prev) => {
      const next = { ...prev };
      for (const it of items) {
        if (it.duplicateType === 'exact') next[it.id] = 'remove';
      }
      return next;
    });
  };

  const countByAction = useMemo(() => {
    let remove = 0;
    let merge = 0;
    let separate = 0;
    for (const it of items) {
      const act = choices[it.id] || it.recommendedAction;
      if (act === 'remove') remove++;
      else if (act === 'merge') merge++;
      else separate++;
    }
    return { remove, merge, separate };
  }, [items, choices]);

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              {title} ({items.length})
            </div>
            <p className="text-[11px] text-slate-300">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Close"
            title="Close (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary & Quick Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {exactCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-900">
                {exactCount} Identical (Remove Suggested)
              </span>
            )}
            {diffCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-950">
                {diffCount} Changed Data (Review Diffs)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {exactCount > 0 && (
              <button
                type="button"
                onClick={removeExactAll}
                className="rounded-md border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-50"
              >
                Remove All Identical ({exactCount})
              </button>
            )}
            <button
              type="button"
              onClick={applyRecommendedAll}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-100"
            >
              Reset to Recommended
            </button>
          </div>
        </div>

        {/* Cards Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 text-xs">
          {items.map((item) => {
            const selected = choices[item.id] || item.recommendedAction;
            const allowSeparate = item.allowKeepSeparate !== false;
            return (
              <div
                key={item.id}
                className={`rounded-xl border p-3.5 space-y-2.5 ${
                  item.duplicateType === 'exact'
                    ? 'border-emerald-200 bg-emerald-50/20'
                    : 'border-amber-300 bg-amber-50/20'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-slate-900">{item.title}</span>
                      {item.duplicateType === 'exact' ? (
                        <span className="rounded border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                          All Data Same · Remove Suggested
                        </span>
                      ) : (
                        <span className="rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
                          {item.diffs.length} Field Change{item.diffs.length > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {item.subtitle} · <span className="text-slate-500">{item.sourceLabel}</span>
                    </div>
                  </div>

                  {/* Resolution Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setChoice(item.id, 'merge')}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                        selected === 'merge'
                          ? 'border-indigo-700 bg-indigo-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-indigo-50'
                      }`}
                    >
                      <GitMerge className="h-3 w-3" /> Merge
                    </button>
                    {allowSeparate && (
                      <button
                        type="button"
                        onClick={() => setChoice(item.id, 'keep_separate')}
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                          selected === 'keep_separate'
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Layers className="h-3 w-3" /> Keep Separate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setChoice(item.id, 'remove')}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
                        selected === 'remove'
                          ? 'border-rose-700 bg-rose-700 text-white'
                          : 'border-rose-300 bg-white text-rose-800 hover:bg-rose-50'
                      }`}
                    >
                      <Trash2 className="h-3 w-3" /> Remove
                    </button>
                  </div>
                </div>

                {item.duplicateType === 'exact' ? (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-[11px] text-emerald-900">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>
                      All compared values are 100% identical to the existing entry. Suggested action:{' '}
                      <strong>Remove</strong> duplicate.
                    </span>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-amber-200 bg-white">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead className="border-b border-amber-200 bg-amber-50/70 text-amber-950">
                        <tr>
                          <th className="px-2.5 py-1.5 w-40">Changed Field</th>
                          <th className="px-2.5 py-1.5">Existing / Original Value</th>
                          <th className="px-2.5 py-1.5">Duplicate / Incoming Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {item.diffs.map((d) => (
                          <tr key={d.field}>
                            <td className="px-2.5 py-1.5 font-semibold text-slate-800">{d.label}</td>
                            <td className="px-2.5 py-1.5 font-mono-tabular text-slate-600">{d.existingVal || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono-tabular font-semibold text-indigo-900 bg-indigo-50/35">
                              {d.incomingVal || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs">
          <span className="text-[11px] text-slate-600 font-mono-tabular">
            Summary: <strong>{countByAction.merge}</strong> Merge ·{' '}
            {items.some((i) => i.allowKeepSeparate !== false) && (
              <>
                <strong>{countByAction.separate}</strong> Separate ·{' '}
              </>
            )}
            <strong className="text-rose-700">{countByAction.remove}</strong> Remove
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onApply(choices)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 font-semibold text-white hover:bg-slate-800"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Apply Choices ({items.length})
            </button>
          </div>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
