import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Ban,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { todayYmd } from '../lib/dateUtils';
import {
  defaultDeskProjectStages,
  getFinalCompletionNoun,
  parseDeskProjectStages,
  type DeskGateRecord,
  type DeskProjectStage,
  type DeskStageActivityLog,
  type DeskStageStatus,
} from '../lib/deskFeasibility';
import type { Project } from '../types/office';

export interface SolarGatePayload extends DeskGateRecord {
  ppaVerified?: boolean;
  docFlags?: {
    hasMouDoc: boolean;
    hasPpaDoc: boolean;
    hasFeasibilityDoc: boolean;
  };
}

interface SolarProjectPipelineBarProps {
  project: Project;
  refreshToken?: number;
  onGateChanged?: (gate: SolarGatePayload) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
}

const logUid = () => `slog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export const SolarProjectPipelineBar: React.FC<SolarProjectPipelineBarProps> = ({
  project,
  refreshToken = 0,
  onGateChanged,
  onRequirePassword,
}) => {
  const solarTypeUpper = String(project.solar_type || '').trim().toUpperCase();
  const isCapex = solarTypeUpper === 'CAPEX';
  const isBoth = solarTypeUpper === 'BOTH';
  const completionNoun = getFinalCompletionNoun(project.solar_type);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [gate, setGate] = useState<SolarGatePayload>(() => ({
    stage: 'MoU Signed',
    mou_date: '',
    mou_ref: '',
    ppa_date: '',
    ppa_ref: '',
    internal_notes: '',
    is_confidential: 1,
    sample_mou_note: '',
    contract_type: isBoth ? 'PPA + Work Order' : isCapex ? 'Work Order' : 'PPA',
    work_order_ref: '',
    cod_or_handover_date: '',
    initial_study_closed: 0,
    initial_closed_at: '',
    ppaVerified: false,
    stages: defaultDeskProjectStages(project.solar_type),
  }));

  const [stageEditPrompt, setStageEditPrompt] = useState<
    | { mode: 'add_before' | 'add_after' | 'rename'; index: number; label: string; isConfidential: boolean }
    | null
  >(null);
  const [skipPrompt, setSkipPrompt] = useState<{ index: number; reason: string } | null>(null);
  const [openLogStageKey, setOpenLogStageKey] = useState<string | null>(null);
  const [newLogDraft, setNewLogDraft] = useState<Record<string, { date: string; note: string }>>({});

  const loadGate = useCallback(async () => {
    try {
      const res = await apiRequest<{ gate?: SolarGatePayload }>(`/api/projects/${project.id}/desk`);
      if (res?.gate) {
        const parsedStages =
          Array.isArray(res.gate.stages) && res.gate.stages.length > 0
            ? res.gate.stages
            : parseDeskProjectStages(null, res.gate.stage, project.solar_type);
        const normalized: SolarGatePayload = {
          ...res.gate,
          contract_type:
            res.gate.contract_type ||
            (isBoth ? 'PPA + Work Order' : isCapex ? 'Work Order' : 'PPA'),
          stages: parsedStages,
        };
        setGate(normalized);
        onGateChanged?.(normalized);
      }
    } catch {
      // ignore initial load error quietly
    } finally {
      setLoading(false);
    }
  }, [project.id, project.solar_type, isCapex, isBoth, onGateChanged]);

  useEffect(() => {
    void loadGate();
  }, [loadGate, refreshToken]);

  const persistGate = async (
    nextGate: SolarGatePayload,
    opts?: { structurePassword?: string; ppaOverridePassword?: string; successMsg?: string }
  ) => {
    setSaving(true);
    setNotice(null);
    const activeLabel =
      nextGate.stages.some((st) => st.label === nextGate.stage && st.status !== 'Skipped')
        ? nextGate.stage
        : nextGate.stages.find((st) => st.status === 'In Progress' || st.status === 'Submitted / Review')?.label ||
          nextGate.stages.find((st) => st.status !== 'Skipped')?.label ||
          nextGate.stages[0]?.label ||
          'MoU Signed';
    const payload = {
      ...nextGate,
      stage: activeLabel,
      ...(opts?.structurePassword ? { stage_structure_password: opts.structurePassword } : {}),
      ...(opts?.ppaOverridePassword ? { ppa_override_password: opts.ppaOverridePassword } : {}),
    };
    try {
      const res = await apiRequest<{ ok: boolean; gate: SolarGatePayload }>(`/api/projects/${project.id}/desk/gate`, {
        method: 'PUT',
        body: payload,
      });
      if (res.gate) {
        const updated: SolarGatePayload = {
          ...res.gate,
          stages:
            Array.isArray(res.gate.stages) && res.gate.stages.length > 0
              ? res.gate.stages
              : nextGate.stages,
        };
        setGate(updated);
        onGateChanged?.(updated);
      }
      setNotice({
        ok: true,
        text: opts?.successMsg || `Pipeline updated (Active stage: ${activeLabel}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update project pipeline.';
      setNotice({ ok: false, text: msg });
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const updateStageLocal = (key: string, patch: Partial<DeskProjectStage>) => {
    setGate((prev) => ({
      ...prev,
      stages: prev.stages.map((st) => (st.key === key ? { ...st, ...patch } : st)),
    }));
  };

  const handleClickStageButton = (st: DeskProjectStage) => {
    if (st.status === 'Skipped') {
      setExpanded(true);
      setNotice({ ok: false, text: `"${st.label}" is marked Skipped (${st.skipped_reason || 'N/A'}). Restore it below with Master Password if needed.` });
      return;
    }
    const idx = gate.stages.findIndex((x) => x.key === st.key);
    const updatedStages = gate.stages.map((item, i) => {
      if (item.status === 'Skipped') return item;
      if (i < idx) {
        return item.status === 'Not Started' ? { ...item, status: 'Completed & Approved' as const } : item;
      }
      if (i === idx) {
        return item.status === 'Completed & Approved' ? item : { ...item, status: 'In Progress' as const };
      }
      return item;
    });

    const isExecutionTarget = st.key === 'execution' || /^execution/i.test(st.label);
    const ppaReady =
      Boolean(gate.ppaVerified) ||
      Boolean(gate.ppa_ref.trim()) ||
      Boolean(gate.work_order_ref?.trim()) ||
      Boolean(gate.ppa_date.trim());

    if (isExecutionTarget && !ppaReady) {
      onRequirePassword(
        'verify',
        `Enter Execution ("${st.label}") before PPA / Work Order Ref is recorded`,
        async (password) => {
          await persistGate(
            { ...gate, stage: st.label, stages: updatedStages },
            { ppaOverridePassword: password, successMsg: `Activated "${st.label}" with Master Password override.` }
          );
        }
      );
      return;
    }

    void persistGate({ ...gate, stage: st.label, stages: updatedStages }).catch((err) => {
      const msg = err instanceof Error ? err.message : '';
      if (/ppa|work order|override/i.test(msg)) {
        setExpanded(true);
      }
    });
  };

  const handleSubmitStageStructureEdit = () => {
    if (!stageEditPrompt) return;
    const trimmed = stageEditPrompt.label.trim();
    if (!trimmed) {
      setNotice({ ok: false, text: 'Stage name cannot be empty.' });
      return;
    }
    const { mode, index, isConfidential } = stageEditPrompt;
    let nextStages: DeskProjectStage[];
    let nextActive = gate.stage;
    let desc = '';

    if (mode === 'rename') {
      const oldLabel = gate.stages[index]?.label || '';
      nextStages = gate.stages.map((st, i) =>
        i === index ? { ...st, label: trimmed, is_confidential: isConfidential } : st
      );
      if (gate.stage === oldLabel) nextActive = trimmed;
      desc = `Rename workflow stage "${oldLabel}" to "${trimmed}"`;
    } else {
      const insertAt = mode === 'add_before' ? index : index + 1;
      const refLabel = gate.stages[index]?.label || 'stage';
      const newStage: DeskProjectStage = {
        key: `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        label: trimmed,
        status: 'Not Started',
        start_date: '',
        completion_date: '',
        responsible_name: '',
        responsible_mobile: '',
        doc_attached: false,
        is_confidential: isConfidential,
        skipped_reason: '',
        activity_logs: [],
      };
      nextStages = [...gate.stages];
      nextStages.splice(insertAt, 0, newStage);
      desc = `Add custom workflow stage "${trimmed}" ${mode === 'add_before' ? 'before' : 'after'} "${refLabel}"`;
    }

    onRequirePassword('verify', desc, async (password) => {
      await persistGate(
        { ...gate, stage: nextActive, stages: nextStages },
        { structurePassword: password, successMsg: `Workflow updated (${nextStages.length} stages).` }
      );
      setStageEditPrompt(null);
      setOpenLogStageKey(
        mode === 'rename'
          ? gate.stages[index]?.key || null
          : nextStages[mode === 'add_before' ? index : index + 1]?.key || null
      );
    });
  };

  const handleMoveStage = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= gate.stages.length) return;
    const moved = gate.stages[index];
    const nextStages = [...gate.stages];
    const [item] = nextStages.splice(index, 1);
    nextStages.splice(targetIdx, 0, item);
    onRequirePassword(
      'verify',
      `Move stage "${moved.label}" ${direction === -1 ? 'earlier' : 'later'} in workflow order`,
      async (password) => {
        await persistGate(
          { ...gate, stages: nextStages },
          { structurePassword: password, successMsg: `Moved "${moved.label}" ${direction === -1 ? 'earlier' : 'later'}.` }
        );
      }
    );
  };

  const handleConfirmSkipStage = () => {
    if (!skipPrompt) return;
    const target = gate.stages[skipPrompt.index];
    if (!target) return;
    const reason = skipPrompt.reason.trim();
    if (!reason) {
      setNotice({ ok: false, text: 'Write a short reason explaining why this stage is marked N/A (Skipped).' });
      return;
    }
    const nextStages = gate.stages.map((st, i) =>
      i === skipPrompt.index ? { ...st, status: 'Skipped' as const, skipped_reason: reason } : st
    );
    const nextActive =
      gate.stage === target.label
        ? nextStages.find((st) => st.status !== 'Skipped')?.label || gate.stage
        : gate.stage;
    onRequirePassword(
      'verify',
      `Skip workflow stage "${target.label}" (Reason: ${reason})`,
      async (password) => {
        await persistGate(
          { ...gate, stage: nextActive, stages: nextStages },
          { structurePassword: password, successMsg: `Marked "${target.label}" as Skipped (N/A).` }
        );
        setSkipPrompt(null);
      }
    );
  };

  const handleRestoreSkippedStage = (index: number) => {
    const target = gate.stages[index];
    if (!target) return;
    const nextStages = gate.stages.map((st, i) =>
      i === index ? { ...st, status: 'Not Started' as const, skipped_reason: '' } : st
    );
    onRequirePassword(
      'verify',
      `Restore skipped stage "${target.label}" back into active workflow`,
      async (password) => {
        await persistGate(
          { ...gate, stages: nextStages },
          { structurePassword: password, successMsg: `Restored "${target.label}" to active workflow.` }
        );
      }
    );
  };

  const handleAddActivityLog = async (stageKey: string) => {
    const draft = newLogDraft[stageKey] || { date: todayYmd(), note: '' };
    const note = draft.note.trim();
    const date = draft.date.trim() || todayYmd();
    if (!note) {
      setNotice({ ok: false, text: 'Enter what was completed or followed up in the date-wise log note.' });
      return;
    }
    const newEntry: DeskStageActivityLog = { id: logUid(), date, note };
    const nextStages = gate.stages.map((st) =>
      st.key === stageKey
        ? {
            ...st,
            activity_logs: [newEntry, ...(st.activity_logs || [])].sort((a, b) =>
              b.date.localeCompare(a.date)
            ),
          }
        : st
    );
    await persistGate(
      { ...gate, stages: nextStages },
      { successMsg: `Logged follow-up note (${date}).` }
    );
    setNewLogDraft((prev) => ({ ...prev, [stageKey]: { date: todayYmd(), note: '' } }));
  };

  const handleSaveDetails = async () => {
    const hasExecActive = gate.stages.some(
      (st) => (st.key === 'execution' || /^execution/i.test(st.label)) && st.status !== 'Not Started' && st.status !== 'Skipped'
    );
    const ppaReady =
      Boolean(gate.ppaVerified) ||
      Boolean(gate.ppa_ref.trim()) ||
      Boolean(gate.work_order_ref?.trim()) ||
      Boolean(gate.ppa_date.trim());

    try {
      await persistGate(gate, { successMsg: 'Commercial gate, stage dates & activity logs saved.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (hasExecActive && !ppaReady && /ppa|work order|override/i.test(msg)) {
        onRequirePassword(
          'verify',
          'Save Execution progress while PPA / Work Order Ref is pending',
          async (password) => {
            await persistGate(gate, { ppaOverridePassword: password, successMsg: 'Saved with Master Password override.' });
          }
        );
      }
    }
  };

  const activeStages = gate.stages.filter((s) => s.status !== 'Skipped');
  const completedCount = activeStages.filter((s) => s.status === 'Completed & Approved').length;
  const ppaReady =
    Boolean(gate.ppaVerified) ||
    Boolean(gate.ppa_ref.trim()) ||
    Boolean(gate.work_order_ref?.trim()) ||
    Boolean(gate.ppa_date.trim());

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading project workflow pipeline...
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-semibold text-slate-900">
            Commercial &amp; Engineering Pipeline
          </span>
          <span className="font-mono-tabular text-[11px] text-slate-500">
            {completedCount}/{activeStages.length} done
          </span>
          <span className="text-[11px] text-slate-400">·</span>
          <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${ppaReady ? 'text-emerald-700' : 'text-amber-700'}`}>
            <ShieldCheck className="h-3.5 w-3.5" />
            {ppaReady
              ? `${gate.contract_type || (isCapex ? 'Work Order' : 'PPA')} Verified${gate.ppa_ref || gate.work_order_ref ? ` (${gate.ppa_ref || gate.work_order_ref})` : ''}`
              : 'PPA / Work Order Required Before Execution'}
          </span>
          {gate.mou_ref && (
            <>
              <span className="text-[11px] text-slate-400">·</span>
              <span className="font-mono-tabular text-[11px] text-slate-600">MoU: {gate.mou_ref}</span>
            </>
          )}
          {gate.cod_or_handover_date && (
            <>
              <span className="text-[11px] text-slate-400">·</span>
              <span className="font-mono-tabular text-[11px] text-emerald-700">
                {completionNoun}: {gate.cod_or_handover_date}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-indigo-700 hover:underline"
        >
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {expanded ? 'Hide Pipeline Manager' : 'Manage Stages, Logs & MoU/PPA'}
        </button>
      </div>

      {/* Horizontal Milestone Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {gate.stages.map((st, idx) => {
          const isSkipped = st.status === 'Skipped';
          const isActive = !isSkipped && gate.stage === st.label;
          const isDone = st.status === 'Completed & Approved';
          const logCount = (st.activity_logs || []).length;
          return (
            <button
              key={st.key}
              type="button"
              disabled={saving}
              onClick={() => handleClickStageButton(st)}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold border transition ${
                isSkipped
                  ? 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                  : isActive
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : isDone
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
              title={
                isSkipped
                  ? `Skipped (N/A): ${st.skipped_reason || 'No reason noted'}`
                  : `${st.status}${st.doc_attached ? ' · Doc attached' : ''}${logCount > 0 ? ` · ${logCount} log note(s)` : ''}`
              }
            >
              {st.is_confidential && !isSkipped && <Lock className="h-2.5 w-2.5 opacity-75" />}
              {isDone && !isActive && <CheckCircle2 className="h-3 w-3 text-emerald-700" />}
              <span className="font-mono-tabular">{idx + 1}.</span>
              <span>{st.label}</span>
              {logCount > 0 && !isSkipped && (
                <span className={`font-mono-tabular text-[10px] ${isActive ? 'text-slate-300' : 'text-slate-500'}`}>
                  ({logCount})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
            notice.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Expanded Stage Structure, Date-Wise Progress Log & Commercial Gate Manager */}
      {expanded && (
        <div className="space-y-3 border-t border-slate-200 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-800">
              Workflow Governance ({gate.stages.length} stages) — Additions mandatory, deletion disabled to preserve audit history
            </span>
            <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
              <Lock className="h-3 w-3" /> Add / Reorder / Rename / Skip requires Master Password
            </span>
          </div>

          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
            {gate.stages.map((st, idx) => {
              const isSkipped = st.status === 'Skipped';
              const logs = st.activity_logs || [];
              const logsOpen = openLogStageKey === st.key;
              const draft = newLogDraft[st.key] || { date: todayYmd(), note: '' };

              return (
                <div key={st.key} className={`p-3 space-y-2 text-xs ${isSkipped ? 'bg-slate-50/70' : 'bg-white'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                      <span className="font-mono-tabular text-slate-500">{idx + 1}.</span>
                      <span className={isSkipped ? 'line-through text-slate-400' : ''}>{st.label}</span>
                      {st.is_confidential && (
                        <span className="text-[10px] font-medium text-amber-800">
                          · Confidential
                        </span>
                      )}
                      {isSkipped && (
                        <span className="text-[10px] font-medium text-slate-500">
                          · Skipped ({st.skipped_reason || 'N/A'})
                        </span>
                      )}
                      <div className="ml-1 inline-flex flex-wrap items-center gap-1 text-[10px] font-medium">
                        <button
                          type="button"
                          onClick={() =>
                            setStageEditPrompt({ mode: 'add_before', index: idx, label: '', isConfidential: false })
                          }
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                          title={`Insert new stage before "${st.label}" (Master Password)`}
                        >
                          + Before
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStageEditPrompt({ mode: 'add_after', index: idx, label: '', isConfidential: false })
                          }
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                          title={`Insert custom stage like SB Clearance after "${st.label}" (Master Password)`}
                        >
                          + After
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0 || saving}
                          onClick={() => handleMoveStage(idx, -1)}
                          className="rounded border border-slate-300 bg-white p-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                          title="Move earlier (Master Password)"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === gate.stages.length - 1 || saving}
                          onClick={() => handleMoveStage(idx, 1)}
                          className="rounded border border-slate-300 bg-white p-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                          title="Move later (Master Password)"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStageEditPrompt({
                              mode: 'rename',
                              index: idx,
                              label: st.label,
                              isConfidential: Boolean(st.is_confidential),
                            })
                          }
                          className="rounded border border-slate-300 bg-white p-0.5 text-slate-600 hover:bg-slate-100"
                          title="Rename stage (Master Password)"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        {!isSkipped ? (
                          <button
                            type="button"
                            onClick={() => setSkipPrompt({ index: idx, reason: st.skipped_reason || '' })}
                            className="inline-flex items-center gap-0.5 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900 hover:bg-amber-100"
                            title="Mark stage N/A (Skipped) — requires Master Password"
                          >
                            <Ban className="h-2.5 w-2.5" /> Skip
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRestoreSkippedStage(idx)}
                            className="inline-flex items-center gap-0.5 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-emerald-900 hover:bg-emerald-100"
                            title="Restore skipped stage (Master Password)"
                          >
                            <RotateCcw className="h-2.5 w-2.5" /> Restore
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setOpenLogStageKey(logsOpen ? null : st.key)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <CalendarClock className="h-3 w-3 text-slate-500" />
                        Date Log ({logs.length})
                      </button>
                      <select
                        disabled={isSkipped}
                        value={st.status}
                        onChange={(e) =>
                          updateStageLocal(st.key, { status: e.target.value as DeskStageStatus })
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium disabled:opacity-50"
                      >
                        <option value="Not Started">Not Started</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Submitted / Review">Submitted / Review</option>
                        <option value="Completed & Approved">Completed &amp; Approved</option>
                        {isSkipped && <option value="Skipped">Skipped (N/A)</option>}
                      </select>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={st.doc_attached}
                          onChange={(e) => updateStageLocal(st.key, { doc_attached: e.target.checked })}
                        />
                        Doc Attached
                      </label>
                    </div>
                  </div>

                  {/* Add / Rename Prompt */}
                  {stageEditPrompt && stageEditPrompt.index === idx && (
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px]">
                      <span className="font-semibold text-amber-950">
                        {stageEditPrompt.mode === 'rename'
                          ? `Rename "${st.label}":`
                          : stageEditPrompt.mode === 'add_before'
                            ? `New stage BEFORE "${st.label}":`
                            : `New stage AFTER "${st.label}":`}
                      </span>
                      <input
                        type="text"
                        autoFocus
                        value={stageEditPrompt.label}
                        onChange={(e) => setStageEditPrompt({ ...stageEditPrompt, label: e.target.value })}
                        placeholder="e.g., SB Clearance, Utility NOC, Fire Clearance..."
                        className="flex-1 min-w-[200px] rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <label className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={stageEditPrompt.isConfidential}
                          onChange={(e) =>
                            setStageEditPrompt({ ...stageEditPrompt, isConfidential: e.target.checked })
                          }
                        />
                        Confidential
                      </label>
                      <button
                        type="button"
                        onClick={handleSubmitStageStructureEdit}
                        className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 font-semibold text-white hover:bg-slate-800"
                      >
                        <Lock className="h-3 w-3" /> Confirm (Password)
                      </button>
                      <button
                        type="button"
                        onClick={() => setStageEditPrompt(null)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {/* Skip Prompt (Master Password) */}
                  {skipPrompt && skipPrompt.index === idx && (
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px]">
                      <span className="font-semibold text-amber-950">Skip Reason (preserved in audit history):</span>
                      <input
                        type="text"
                        autoFocus
                        value={skipPrompt.reason}
                        onChange={(e) => setSkipPrompt({ ...skipPrompt, reason: e.target.value })}
                        placeholder="e.g., Direct PPA signed without preliminary MoU"
                        className="flex-1 min-w-[220px] rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleConfirmSkipStage}
                        className="inline-flex items-center gap-1 rounded bg-amber-900 px-2.5 py-1 font-semibold text-white hover:bg-amber-950"
                      >
                        <Lock className="h-3 w-3" /> Skip Stage (Password)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSkipPrompt(null)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {!isSkipped && (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div>
                        <label className="text-[10px] text-slate-500">Start Date</label>
                        <input
                          type="date"
                          value={st.start_date}
                          onChange={(e) => updateStageLocal(st.key, { start_date: e.target.value })}
                          className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">
                          {st.key === 'execution' ? `${completionNoun} / Completion Date` : 'Completion Date'}
                        </label>
                        <input
                          type="date"
                          value={st.completion_date}
                          onChange={(e) => updateStageLocal(st.key, { completion_date: e.target.value })}
                          className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">Responsible Name</label>
                        <input
                          type="text"
                          value={st.responsible_name}
                          onChange={(e) => updateStageLocal(st.key, { responsible_name: e.target.value })}
                          placeholder="Lead person"
                          className="w-full rounded border border-slate-300 px-2 py-1"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-500">Mobile No.</label>
                        <input
                          type="text"
                          value={st.responsible_mobile}
                          onChange={(e) => updateStageLocal(st.key, { responsible_mobile: e.target.value })}
                          placeholder="01XXXXXXXXX"
                          className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                        />
                      </div>
                    </div>
                  )}

                  {/* Per-Stage Date-Wise Progress Activity Log */}
                  {logsOpen && (
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                      <div className="text-[11px] font-semibold text-slate-800">
                        Date-Wise Progress Log — {st.label}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="date"
                          value={draft.date}
                          onChange={(e) =>
                            setNewLogDraft((prev) => ({
                              ...prev,
                              [st.key]: { ...draft, date: e.target.value },
                            }))
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-xs"
                        />
                        <input
                          type="text"
                          value={draft.note}
                          onChange={(e) =>
                            setNewLogDraft((prev) => ({
                              ...prev,
                              [st.key]: { ...draft, note: e.target.value },
                            }))
                          }
                          placeholder={`What was done on ${st.label}? (e.g., Submitted papers to authority, pending signature...)`}
                          className="flex-1 min-w-[220px] rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleAddActivityLog(st.key)}
                          className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                        >
                          <Plus className="h-3 w-3" /> Add Log
                        </button>
                      </div>
                      {logs.length === 0 ? (
                        <div className="text-[11px] text-slate-500">
                          No dated updates logged for this stage yet.
                        </div>
                      ) : (
                        <ul className="space-y-1 text-[11px]">
                          {logs.map((entry) => (
                            <li key={entry.id} className="flex items-start gap-2 rounded bg-white px-2 py-1 border border-slate-200">
                              <span className="font-mono-tabular font-semibold text-slate-700 shrink-0">
                                {entry.date || '—'}
                              </span>
                              <span className="text-slate-800 flex-1">{entry.note}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Commercial Contract & COD/Handover Details */}
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">MoU Reference</span>
              <input
                type="text"
                value={gate.mou_ref}
                onChange={(e) => setGate({ ...gate, mou_ref: e.target.value })}
                placeholder="e.g., MOU-2026-01"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">MoU Signing Date</span>
              <input
                type="date"
                value={gate.mou_date}
                onChange={(e) => setGate({ ...gate, mou_date: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">Contract Type</span>
              <select
                value={gate.contract_type || (isBoth ? 'PPA + Work Order' : isCapex ? 'Work Order' : 'PPA')}
                onChange={(e) => setGate({ ...gate, contract_type: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              >
                <option value="PPA">PPA (OPEX Power Purchase Agreement)</option>
                <option value="Work Order">Work Order (EPC / CAPEX)</option>
                <option value="PPA + Work Order">PPA + Work Order (Both / Hybrid)</option>
                <option value="LOI">Letter of Intent / PO</option>
              </select>
            </label>
            {gate.contract_type === 'PPA + Work Order' ? (
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-slate-700">PPA Ref &amp; Work Order Ref (Both)</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={gate.ppa_ref}
                    onChange={(e) => setGate({ ...gate, ppa_ref: e.target.value })}
                    placeholder="PPA-2026-04"
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={gate.work_order_ref || ''}
                    onChange={(e) => setGate({ ...gate, work_order_ref: e.target.value })}
                    placeholder="WO-102"
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                  />
                </div>
              </div>
            ) : (
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-700">
                  {gate.contract_type === 'Work Order' ? 'Work Order Ref (Required for Execution)' : 'PPA / Work Order Ref'}
                </span>
                <input
                  type="text"
                  value={gate.contract_type === 'Work Order' ? gate.work_order_ref || gate.ppa_ref : gate.ppa_ref || gate.work_order_ref || ''}
                  onChange={(e) =>
                    setGate({
                      ...gate,
                      ...(gate.contract_type === 'Work Order'
                        ? { work_order_ref: e.target.value }
                        : { ppa_ref: e.target.value }),
                    })
                  }
                  placeholder="e.g., PPA-2026-04 / WO-102"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
                />
              </label>
            )}
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">PPA / Contract Date</span>
              <input
                type="date"
                value={gate.ppa_date}
                onChange={(e) => setGate({ ...gate, ppa_date: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">
                {isBoth ? 'Project COD / Handover Date' : isCapex ? 'Project Handover Date' : 'Project COD Date'}
              </span>
              <input
                type="date"
                value={gate.cod_or_handover_date || ''}
                onChange={(e) => setGate({ ...gate, cod_or_handover_date: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[11px] font-medium text-slate-700">
                Sample-Site MoU Scope Note (for large portfolios)
              </span>
              <input
                type="text"
                value={gate.sample_mou_note || ''}
                onChange={(e) => setGate({ ...gate, sample_mou_note: e.target.value })}
                placeholder="e.g., MoU signed after 2 sample reports out of 40 sites; full Initial Study underway"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              />
            </label>
            <label className="space-y-1 sm:col-span-2 lg:col-span-3">
              <span className="text-[11px] font-medium text-slate-700">
                Internal Notes (never exported to client PDF/Excel)
              </span>
              <input
                type="text"
                value={gate.internal_notes}
                onChange={(e) => setGate({ ...gate, internal_notes: e.target.value })}
                placeholder="Tariff negotiation notes, SB/utility clearance contacts, or special conditions..."
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveDetails()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" /> Save Pipeline &amp; Details
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
