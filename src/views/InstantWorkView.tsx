import React, { useMemo, useState } from 'react';
import { AlertTriangle, CalendarArrowUp, CheckCircle2, ClipboardList, FolderKanban, MessageCircle, Plus, Scale, Trash2, Zap } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { checkWorkingDay, formatDateDMY, snapToNextWorkingDay, todayYmd } from '../lib/dateUtils';
import { openWhatsAppChat } from '../lib/whatsapp';
import { useT } from '../i18n/translations';
import type { BootstrapPayload, InstantLinkType, InstantTask, Language, Priority } from '../types/office';

interface InstantWorkViewProps {
  lang: Language;
  data: BootstrapPayload;
  onOpenNewInstant: () => void;
  onOpenCase?: (id: number) => void;
  onOpenProject?: (id: number) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

export const InstantWorkView: React.FC<InstantWorkViewProps> = ({
  lang,
  data,
  onOpenNewInstant,
  onOpenCase,
  onOpenProject,
  onRequirePassword,
  onRefresh,
}) => {
  const t = useT(lang);
  const [filterStatus, setFilterStatus] = useState<'pending' | 'all' | 'completed'>('pending');
  const [linkFilter, setLinkFilter] = useState<'all' | InstantLinkType>('all');

  // Inline Findings & Carry-Forward update state
  const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);
  const [logDate, setLogDate] = useState(todayYmd());
  const [outcome, setOutcome] = useState<'carried_forward' | 'in_progress' | 'completed'>('carried_forward');
  const [findings, setFindings] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [nextConcernDate, setNextConcernDate] = useState('');
  const [updateError, setUpdateError] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);

  const nextWorkingDefault = snapToNextWorkingDay(logDate || todayYmd(), data.settings.excludeSaturday, data.holidays, false);

  const items = useMemo(() => {
    return data.instantTasks.filter((it) => {
      if (filterStatus === 'pending' && it.status === 'completed') return false;
      if (filterStatus === 'completed' && it.status !== 'completed') return false;
      const scope = it.linked_type || 'general';
      if (linkFilter !== 'all' && scope !== linkFilter) return false;
      return true;
    });
  }, [data.instantTasks, filterStatus, linkFilter]);

  const openCount = data.instantTasks.filter((it) => it.status !== 'completed').length;
  const completedCount = data.instantTasks.filter((it) => it.status === 'completed').length;

  const openUpdateDrawer = (item: InstantTask) => {
    if (updatingTaskId === item.id) {
      setUpdatingTaskId(null);
      return;
    }
    const today = todayYmd();
    const defaultNext = snapToNextWorkingDay(today, data.settings.excludeSaturday, data.holidays, false);
    setUpdatingTaskId(item.id);
    setLogDate(today);
    setOutcome('carried_forward');
    setFindings('');
    setNextStep(item.next_step || '');
    setNextConcernDate(
      item.carry_forward_date && item.carry_forward_date >= today ? item.carry_forward_date : defaultNext
    );
    setUpdateError('');
  };

  const handleSaveFindingsUpdate = async (e: React.FormEvent, item: InstantTask) => {
    e.preventDefault();
    setSavingUpdate(true);
    setUpdateError('');
    try {
      await apiRequest(`/api/instant-tasks/${item.id}/update`, {
        method: 'POST',
        body: {
          log_date: logDate,
          findings,
          next_step: outcome === 'completed' ? '' : nextStep,
          outcome,
          next_concern_date: outcome === 'completed' ? '' : nextConcernDate || nextWorkingDefault,
        },
      });
      setUpdatingTaskId(null);
      setFindings('');
      setNextStep('');
      await onRefresh();
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Failed to save task update');
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleQuickComplete = async (item: InstantTask) => {
    if (item.status === 'completed') {
      onRequirePassword('verify', `Reopen instant task "${item.title}"`, async (password) => {
        await apiRequest(`/api/instant-tasks/${item.id}`, {
          method: 'PATCH',
          body: { status: 'in_progress', password },
        });
        await onRefresh();
      });
    } else {
      await apiRequest(`/api/instant-tasks/${item.id}`, {
        method: 'PATCH',
        body: { status: 'completed' },
      });
      await onRefresh();
    }
  };

  const handleChangePriority = (item: InstantTask, priority: Priority) => {
    onRequirePassword('verify', `Change priority of "${item.title}" to ${priority}`, async (password) => {
      await apiRequest(`/api/instant-tasks/${item.id}`, {
        method: 'PATCH',
        body: { priority, password },
      });
      await onRefresh();
    });
  };

  const concernCheck = nextConcernDate
    ? checkWorkingDay(nextConcernDate, data.settings.excludeSaturday, data.holidays)
    : { working: true as const };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Zap className="h-5 w-5 text-blue-700" />
          <h1 className="text-lg font-semibold text-slate-900">{t.instant.myTasksTitle}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setFilterStatus('pending')}
              className={`rounded-md px-3 py-1 font-medium ${
                filterStatus === 'pending' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.instant.openCarriedForward} ({openCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterStatus('all')}
              className={`rounded-md px-3 py-1 font-medium ${
                filterStatus === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.common.all} ({data.instantTasks.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterStatus('completed')}
              className={`rounded-md px-3 py-1 font-medium ${
                filterStatus === 'completed' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.common.completed} ({completedCount})
            </button>
          </div>
          <button
            type="button"
            onClick={onOpenNewInstant}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            {t.quickActions.instantWork}
          </button>
        </div>
      </div>

      {/* Module Link Scope Filter */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {(
          [
            ['all', t.common.all],
            ['general', t.instant.linkGeneral],
            ['court_case', t.instant.linkCourtCase],
            ['project', t.instant.linkProject],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setLinkFilter(val)}
            className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
              linkFilter === val ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white">
        {items.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">{t.common.noData}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((item) => {
              const logs = (data.instantTaskLogs || []).filter((l) => l.task_id === item.id);
              const isOpenForm = updatingTaskId === item.id;
              const isCarried = item.status !== 'completed' && Boolean(item.carry_forward_date);
              const linkedCase =
                item.linked_type === 'court_case' && item.linked_id
                  ? data.courtCases.find((c) => c.id === item.linked_id)
                  : null;
              const linkedProject =
                item.linked_type === 'project' && item.linked_id
                  ? data.projects.find((p) => p.id === item.linked_id)
                  : null;

              return (
                <div key={item.id} className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-semibold ${
                            item.status === 'completed' ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            item.status === 'completed'
                              ? 'text-emerald-700'
                              : isCarried
                                ? 'text-amber-700'
                                : 'text-blue-700'
                          }`}
                        >
                          ·{' '}
                          {item.status === 'completed'
                            ? t.common.completed
                            : isCarried
                              ? `Carried Forward (${formatDateDMY(item.carry_forward_date)})`
                              : item.status === 'in_progress'
                                ? t.common.inProgress
                                : t.common.pending}
                        </span>
                        {linkedCase && (
                          <button
                            type="button"
                            onClick={() => onOpenCase?.(linkedCase.id)}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-800 hover:bg-blue-100"
                          >
                            <Scale className="h-3 w-3" />
                            Case {linkedCase.case_no || linkedCase.ref_no}
                            {linkedCase.represented_party_names ? ` (${linkedCase.represented_party_names})` : ''}
                          </button>
                        )}
                        {linkedProject && (
                          <button
                            type="button"
                            onClick={() => onOpenProject?.(linkedProject.id)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            <FolderKanban className="h-3 w-3" />
                            {linkedProject.project_code} — {linkedProject.title}
                          </button>
                        )}
                      </div>

                      <div className="mt-0.5 text-xs text-slate-500">
                        Start Date: <span className="font-mono-tabular">{formatDateDMY(item.work_date)}</span>
                        {item.carry_forward_date && item.status !== 'completed' && (
                          <>
                            <span className="mx-1.5 text-slate-300">·</span>
                            Concern Day:{' '}
                            <span className="font-mono-tabular font-semibold text-blue-800">
                              {formatDateDMY(item.carry_forward_date)}
                            </span>
                          </>
                        )}
                      </div>

                      {item.findings && (
                        <div className="mt-1.5 text-xs text-slate-700">
                          <span className="font-semibold text-slate-800">{t.instant.findingsLabel}: </span>
                          {item.findings}
                        </div>
                      )}
                      {item.status !== 'completed' && item.next_step && (
                        <div className="mt-1 text-xs text-blue-800">
                          <span className="font-semibold">Next Action: </span>
                          {item.next_step}
                        </div>
                      )}
                      {item.notes && <div className="mt-1 text-xs text-slate-500">{item.notes}</div>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={item.priority}
                        onChange={(e) => handleChangePriority(item, e.target.value as Priority)}
                        className="rounded border border-slate-300 px-2 py-1 text-xs"
                      >
                        <option value="High">{t.common.high}</option>
                        <option value="Medium">{t.common.medium}</option>
                        <option value="Low">{t.common.low}</option>
                      </select>

                      {item.status !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => openUpdateDrawer(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-700 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          <ClipboardList className="h-3.5 w-3.5" />
                          {t.instant.updateFindingsBtn}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          openWhatsAppChat({
                            phone: linkedProject?.client_contact || linkedCase?.assigned_contact || '',
                            text: [
                              `*Task Update: ${item.title}*`,
                              linkedCase ? `Case: ${linkedCase.case_no || linkedCase.ref_no} (${linkedCase.case_name})` : '',
                              linkedProject
                                ? `Project: [${linkedProject.short_code || linkedProject.project_code}] ${linkedProject.title}`
                                : '',
                              `Status: ${item.status}`,
                              item.findings ? `Findings: ${item.findings}` : '',
                              item.next_step ? `Next Step: ${item.next_step}` : '',
                              `Concern Date: ${formatDateDMY(item.carry_forward_date || item.work_date)}`,
                            ]
                              .filter(Boolean)
                              .join('\n'),
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        title="Send update via WhatsApp"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp
                      </button>

                      <button
                        type="button"
                        onClick={() => handleQuickComplete(item)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          item.status === 'completed'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {item.status === 'completed' ? t.common.completed : 'Mark Done'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onRequirePassword('delete', `Delete instant task "${item.title}"`, async (password) => {
                            await apiRequest(`/api/instant-tasks/${item.id}`, {
                              method: 'DELETE',
                              body: { password },
                            });
                            await onRefresh();
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Inline Findings / Next Step / Carry-Forward Update Form */}
                  {isOpenForm && (
                    <form
                      onSubmit={(e) => handleSaveFindingsUpdate(e, item)}
                      className="rounded-lg border border-blue-200 bg-slate-50 p-3.5 space-y-3"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            {t.common.date}
                          </label>
                          <input
                            type="date"
                            required
                            value={logDate}
                            onChange={(e) => setLogDate(e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            {t.common.status}
                          </label>
                          <select
                            value={outcome}
                            onChange={(e) => setOutcome(e.target.value as typeof outcome)}
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="carried_forward">{t.instant.carriedForwardOutcome}</option>
                            <option value="in_progress">{t.instant.inProgressOutcome}</option>
                            <option value="completed">{t.instant.completedOutcome}</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">
                          {t.instant.findingsLabel} *
                        </label>
                        <textarea
                          rows={2}
                          required
                          value={findings}
                          onChange={(e) => setFindings(e.target.value)}
                          placeholder="What did you find or achieve from this work today?"
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      {outcome !== 'completed' && (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">
                              {t.instant.nextStepLabel} *
                            </label>
                            <input
                              type="text"
                              required
                              value={nextStep}
                              onChange={(e) => setNextStep(e.target.value)}
                              placeholder="e.g., Collect attested copy from desk #4 & verify signature"
                              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <div className="mb-1 flex items-center justify-between">
                              <label className="text-[11px] font-medium text-slate-700">
                                {t.instant.carryForwardDateLabel}
                              </label>
                              <button
                                type="button"
                                onClick={() => setNextConcernDate(nextWorkingDefault)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                              >
                                <CalendarArrowUp className="h-3 w-3" />
                                {t.instant.useNextWorkingDay} ({formatDateDMY(nextWorkingDefault)})
                              </button>
                            </div>
                            <input
                              type="date"
                              value={nextConcernDate}
                              onChange={(e) => setNextConcernDate(e.target.value)}
                              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                            />
                            {!concernCheck.working && (
                              <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-800">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                Off-day/holiday selected — click Next Working Day above if needed.
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      {updateError && <p className="text-xs font-medium text-red-600">{updateError}</p>}

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setUpdatingTaskId(null)}
                          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                        >
                          {t.common.cancel}
                        </button>
                        <button
                          type="submit"
                          disabled={savingUpdate}
                          className="rounded bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                        >
                          {savingUpdate ? '...' : t.common.save}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Daily Output & Carry-Forward Log Timeline */}
                  {logs.length > 0 && (
                    <div className="border-t border-slate-100 pt-2 pl-3 space-y-1 text-xs text-slate-600">
                      {logs.map((lg) => (
                        <div key={lg.id}>
                          <span className="font-mono-tabular text-[11px] font-semibold text-slate-700">
                            {formatDateDMY(lg.log_date)}
                          </span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="font-medium text-slate-800">
                            {lg.outcome === 'completed'
                              ? 'Completed'
                              : lg.outcome === 'carried_forward'
                                ? `Carried Forward -> ${lg.next_concern_date ? formatDateDMY(lg.next_concern_date) : 'Next Working Day'}`
                                : 'In Progress'}
                          </span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span>{lg.findings}</span>
                          {lg.next_step && (
                            <span className="text-blue-800"> · Next: {lg.next_step}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
