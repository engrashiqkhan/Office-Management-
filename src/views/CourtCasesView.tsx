import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  FileUp,
  Gavel,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Scale,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  checkWorkingDay,
  extractThanaGrSuggestion,
  formatBytes,
  formatDateDMY,
  getBdCourtLimitationHint,
  getHearingAlertLevel,
  isNiActCase,
  parseCaseYearRule,
  parseNiActSteps,
  snapToNextWorkingDay,
  todayYmd,
} from '../lib/dateUtils';
import { buildCourtCaseWhatsAppMessage, openWhatsAppChat } from '../lib/whatsapp';
import {
  formatCourtForumLabel,
  parseLegalSectionsJson,
  resolveSectionMeanings,
} from '../data/bdLawsSections';
import { useT } from '../i18n/translations';
import type { AiDraftSeed } from '../components/AiAssistantDrawer';
import { CounselSupportEditor, parseCourtCaseSupport } from '../components/CounselSupportEditor';
import { CasePrefixSelector, CourtForumSelector, CourtNoInputWithMemory } from '../components/LawfulFieldSelectors';
import { LegalSectionPicker } from '../components/LegalSectionPicker';
import { NiActTrackerPanel } from '../components/NiActTrackerPanel';
import { ProtectedOverrideInput } from '../components/ProtectedOverrideInput';
import type {
  BootstrapPayload,
  CaseStatus,
  CompanyMatterSteps,
  CounselDesignation,
  CourtCase,
  CourtCaseAssistant,
  CourtCaseHigherRef,
  CourtCaseParty,
  CourtCaseTask,
  CourtLevel,
  DocumentRecord,
  Language,
  LegalSectionEntry,
  LifecycleStage,
} from '../types/office';

interface CourtCasesViewProps {
  lang: Language;
  data: BootstrapPayload;
  selectedCaseId: number | null;
  stageFilterFromNav?: 'all' | LifecycleStage;
  onChangeStageFilter?: (stage: 'all' | LifecycleStage) => void;
  onSelectCase: (id: number | null) => void;
  onOpenNewCase: () => void;
  onDuplicateCase?: (courtCase: CourtCase, parties: CourtCaseParty[]) => void;
  onOpenUpload: (entityType: 'court_case', entityId: number) => void;
  onOpenEmail?: (opts: {
    to?: string;
    subject: string;
    body: string;
    documents?: DocumentRecord[];
    reportUrl?: { url: string; filename: string; mimeType: string } | null;
  }) => void;
  onOpenAi?: (seed: AiDraftSeed) => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}


const DEFAULT_COMPANY_MATTER_STEPS: CompanyMatterSteps = {
  petition_filed: false,
  petition_filed_date: '',
  hcd_order_received: false,
  hcd_order_date: '',
  condoned_agm_date: '',
  agm_held: false,
  agm_held_date: '',
  rjsc_submitted: false,
  rjsc_submitted_date: '',
  rjsc_notes: '',
};

function parseCompanyMatterSteps(raw?: string): CompanyMatterSteps {
  if (!raw) return { ...DEFAULT_COMPANY_MATTER_STEPS };
  try {
    return { ...DEFAULT_COMPANY_MATTER_STEPS, ...(JSON.parse(raw) || {}) };
  } catch {
    return { ...DEFAULT_COMPANY_MATTER_STEPS };
  }
}

const PRESET_CASE_TASK_TYPES: Array<{ value: string; category: CourtCaseTask['category']; labelKey?: string; label: string }> = [
  { value: 'Certified Copy', category: 'certified_copy', label: 'Certified Copy (Apply / Collect)' },
  { value: 'Witness Notice', category: 'witness_notice', label: 'Witness Notice' },
  { value: 'Client Presence', category: 'client_presence', label: 'Client Presence' },
  { value: 'Court Documents', category: 'court_documents', label: 'Court Documents' },
  { value: 'Petition / Filing', category: 'emergent', label: 'Petition / Filing' },
  { value: 'Evidence / Exhibit', category: 'court_documents', label: 'Evidence / Exhibit' },
  { value: 'Advocate Coordination', category: 'emergent', label: 'Advocate Coordination' },
  { value: '__custom__', category: 'emergent', label: 'Custom Task Type...' },
];

export const CourtCasesView: React.FC<CourtCasesViewProps> = ({
  lang,
  data,
  selectedCaseId,
  stageFilterFromNav,
  onChangeStageFilter,
  onSelectCase,
  onOpenNewCase,
  onDuplicateCase,
  onOpenUpload,
  onOpenEmail,
  onOpenAi,
  onRequirePassword,
  onRefresh,
}) => {
  const t = useT(lang);
  const [filterText, setFilterText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CaseStatus>('all');
  const [localStageFilter, setLocalStageFilter] = useState<'all' | LifecycleStage>('all');
  const stageFilter = stageFilterFromNav ?? localStageFilter;
  const setStageFilter = (next: 'all' | LifecycleStage) => {
    setLocalStageFilter(next);
    if (onChangeStageFilter) onChangeStageFilter(next);
  };

  // Hearing form state
  const [hearingDate, setHearingDate] = useState(todayYmd());
  const [hearingUpdate, setHearingUpdate] = useState('');
  const [nextHearingDate, setNextHearingDate] = useState('');
  const [isBackfill, setIsBackfill] = useState(false);
  const [hearingMsg, setHearingMsg] = useState('');

  // Case operational task state
  const [taskCategory, setTaskCategory] = useState<CourtCaseTask['category']>('certified_copy');
  const [taskType, setTaskType] = useState('Certified Copy');
  const [customTaskType, setCustomTaskType] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState(
    snapToNextWorkingDay(todayYmd(), data.settings.excludeSaturday, data.holidays, false)
  );
  const [taskAssignee, setTaskAssignee] = useState('');
  const [taskPhone, setTaskPhone] = useState('');
  const [reassignTaskId, setReassignTaskId] = useState<number | null>(null);
  const [reassignTaskName, setReassignTaskName] = useState('');
  const [reassignTaskPhone, setReassignTaskPhone] = useState('');

  // Quick Counsel (Advocate / Barrister) & Support update state
  const [reassignCaseOpen, setReassignCaseOpen] = useState(false);
  const [reassignCounselType, setReassignCounselType] = useState<CounselDesignation>('Advocate');
  const [reassignCaseName, setReassignCaseName] = useState('');
  const [reassignCasePhone, setReassignCasePhone] = useState('');
  const [reassignAssistants, setReassignAssistants] = useState<CourtCaseAssistant[]>([]);

  // Quick Upcoming -> File & Move to In Progress state
  const [filingOpen, setFilingOpen] = useState(false);
  const [filingPrefix, setFilingPrefix] = useState('CR');
  const [filingCourtLevel, setFilingCourtLevel] = useState<CourtLevel>('cmm');
  const [filingCaseNo, setFilingCaseNo] = useState('');
  const [filingCourtNo, setFilingCourtNo] = useState('');
  const [filingThanaName, setFilingThanaName] = useState('');
  const [filingThanaCaseNo, setFilingThanaCaseNo] = useState('');
  const [filingThanaCaseDate, setFilingThanaCaseDate] = useState(todayYmd());
  const [filingEntryDate, setFilingEntryDate] = useState(todayYmd());
  const [filingCounselType, setFilingCounselType] = useState<CounselDesignation>('Advocate');
  const [filingCounselName, setFilingCounselName] = useState('');
  const [filingCounselContact, setFilingCounselContact] = useState('');
  const [filingAssistants, setFilingAssistants] = useState<CourtCaseAssistant[]>([]);
  const [filingSections, setFilingSections] = useState<LegalSectionEntry[]>([]);
  const [filingError, setFilingError] = useState('');

  // Applied Laws & Sections inline viewer/editor
  const [editingSections, setEditingSections] = useState(false);
  const [draftSections, setDraftSections] = useState<LegalSectionEntry[]>([]);
  const [sectionsMeaningMode, setSectionsMeaningMode] = useState<'both' | 'en' | 'bn'>('both');
  const [sectionsError, setSectionsError] = useState('');

  // Thana FIR -> GR Conversion state
  const [convertGrOpen, setConvertGrOpen] = useState(false);
  const [grKeepThanaNumber, setGrKeepThanaNumber] = useState(true);
  const [grCaseNoInput, setGrCaseNoInput] = useState('');
  const [grCourtNoInput, setGrCourtNoInput] = useState('');
  const [grTransferDate, setGrTransferDate] = useState(todayYmd());
  const [grNextHearingDate, setGrNextHearingDate] = useState('');
  const [grNotes, setGrNotes] = useState('');
  const [grError, setGrError] = useState('');

  // Court Transfer state
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferDate, setTransferDate] = useState(todayYmd());
  const [toCourtLevel, setToCourtLevel] = useState<CourtLevel>('cmm');
  const [toCourtNo, setToCourtNo] = useState('');
  const [toCaseNo, setToCaseNo] = useState('');
  const [transferReason, setTransferReason] = useState('Administrative / Court Order');
  const [transferNotes, setTransferNotes] = useState('');
  const [transferError, setTransferError] = useState('');

  // Appeals, Revisions & High Court Stay Reference state
  const [higherRefFormOpen, setHigherRefFormOpen] = useState(false);
  const [hrType, setHrType] = useState<CourtCaseHigherRef['ref_type']>('hc_stay_ref');
  const [hrCourtName, setHrCourtName] = useState('High Court Division');
  const [hrCaseNo, setHrCaseNo] = useState('');
  const [hrFiledDate, setHrFiledDate] = useState(todayYmd());
  const [hrStayStatus, setHrStayStatus] = useState<CourtCaseHigherRef['stay_status']>('none');
  const [hrNotes, setHrNotes] = useState('');
  const [hrError, setHrError] = useState('');

  // Quick 2-3 working days post-filing Next Hearing Date setter
  const [quickNextDate, setQuickNextDate] = useState('');
  const [quickNextError, setQuickNextError] = useState('');
  const [stageBusy, setStageBusy] = useState(false);
  const [stageError, setStageError] = useState('');

  // Inline edit state
  const [editingCase, setEditingCase] = useState(false);
  const [editForm, setEditForm] = useState<Partial<CourtCase>>({});
  const [editAssistants, setEditAssistants] = useState<CourtCaseAssistant[]>([]);
  const [editSections, setEditSections] = useState<LegalSectionEntry[]>([]);
  const [editParties, setEditParties] = useState<CourtCaseParty[]>([]);
  const [editError, setEditError] = useState('');
  const [editRefOverridePw, setEditRefOverridePw] = useState('');

  const filteredCases = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return data.courtCases.filter((c) => {
      const stage = c.lifecycle_stage || (c.status === 'disposed' ? 'completed' : 'in_progress');
      if (stageFilter !== 'all' && stage !== stageFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.case_no.toLowerCase().includes(q) ||
        c.ref_no.toLowerCase().includes(q) ||
        c.case_name.toLowerCase().includes(q) ||
        (c.thana_name || '').toLowerCase().includes(q) ||
        (c.thana_case_no || '').toLowerCase().includes(q) ||
        (c.short_details || '').toLowerCase().includes(q) ||
        (c.assigned_person || '').toLowerCase().includes(q) ||
        (c.assistant_name || '').toLowerCase().includes(q) ||
        (c.assistants_json || '').toLowerCase().includes(q) ||
        c.court_no.toLowerCase().includes(q)
      );
    });
  }, [data.courtCases, filterText, statusFilter, stageFilter]);

  const activeCase = selectedCaseId
    ? data.courtCases.find((c) => c.id === selectedCaseId) || null
    : null;

  const caseParties = activeCase
    ? data.courtCaseParties.filter((p) => p.case_id === activeCase.id)
    : [];
  const caseHearings = activeCase
    ? data.courtCaseHearings.filter((h) => h.case_id === activeCase.id)
    : [];
  const caseTasks = activeCase
    ? data.courtCaseTasks.filter((tk) => tk.case_id === activeCase.id)
    : [];
  const caseTransfers = activeCase
    ? (data.courtCaseTransfers || []).filter((tr) => tr.case_id === activeCase.id)
    : [];
  const caseHigherRefs = activeCase
    ? (data.courtCaseHigherRefs || []).filter((hr) => hr.case_id === activeCase.id)
    : [];
  const caseDocs = activeCase
    ? data.documents.filter((d) => d.entity_type === 'court_case' && d.entity_id === activeCase.id)
    : [];

  // Hearing-to-task follow-up suggestion
  const followUpSuggestions = useMemo(() => {
    const latest = caseHearings[0]?.task_update.toLowerCase() || '';
    const suggestions: Array<{ category: CourtCaseTask['category']; title: string }> = [];
    if (latest.includes('order') || latest.includes('certified') || latest.includes('copy')) {
      suggestions.push({ category: 'certified_copy', title: 'Apply & collect Certified Copy of Order' });
    }
    if (latest.includes('witness') || latest.includes('pw') || latest.includes('dw')) {
      suggestions.push({ category: 'witness_notice', title: 'Notify witnesses for next hearing date' });
    }
    if (latest.includes('hearing') || latest.includes('argument') || latest.includes('appearance')) {
      suggestions.push({ category: 'client_presence', title: 'Remind client to remain present at Court' });
    }
    if (latest.includes('document') || latest.includes('exhibit') || latest.includes('petition')) {
      suggestions.push({ category: 'court_documents', title: 'Arrange & verify required court documents' });
    }
    return suggestions;
  }, [caseHearings]);

  // Pre-hearing readiness check
  const readiness = useMemo(() => {
    if (!activeCase || activeCase.status !== 'ongoing') return { ready: true, pendingItems: [] as string[] };
    if (activeCase.lifecycle_stage === 'upcoming') {
      return {
        ready: false,
        pendingItems: [
          lang === 'bn'
            ? 'কাগজপত্র গৃহীত — আদালতে দাখিল অপেক্ষমাণ'
            : 'Documents Received — Pending Court Filing',
        ],
      };
    }
    const pendingItems: string[] = [];
    if (!(activeCase.assigned_person || '').trim()) pendingItems.push('Advocate / Barrister required');
    if (!activeCase.next_hearing_date) pendingItems.push('Next hearing date pending (2–3 working days)');
    const pendingCC = caseTasks.filter((tk) => tk.category === 'certified_copy' && tk.status !== 'collected' && tk.status !== 'done');
    if (pendingCC.length > 0) pendingItems.push(`${pendingCC.length} Certified Copy pending`);
    const pendingOther = caseTasks.filter((tk) => tk.category !== 'certified_copy' && tk.status !== 'done');
    if (pendingOther.length > 0) pendingItems.push(`${pendingOther.length} operational task(s) open`);
    return { ready: pendingItems.length === 0, pendingItems };
  }, [activeCase, caseTasks, lang]);

  const handleLogHearing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setHearingMsg('');
    try {
      await apiRequest(`/api/court-cases/${activeCase.id}/hearings`, {
        method: 'POST',
        body: {
          hearing_date: hearingDate,
          task_update: hearingUpdate,
          next_hearing_date: nextHearingDate,
          is_backfilled: isBackfill,
        },
      });
      setHearingUpdate('');
      setNextHearingDate('');
      setIsBackfill(false);
      await onRefresh();
      if (!nextHearingDate && !isBackfill) {
        setHearingMsg(t.courtCase.missingNextDateBanner);
      }
    } catch (err) {
      setHearingMsg(err instanceof Error ? err.message : 'Failed to log hearing');
    }
  };

  const handleAddCaseTask = async (
    category: CourtCaseTask['category'],
    title: string,
    due = '',
    assignee = '',
    phone = '',
    resolvedTaskType = ''
  ) => {
    if (!activeCase || !title.trim()) return;
    const effectiveDue =
      due ||
      activeCase.next_hearing_date ||
      snapToNextWorkingDay(todayYmd(), data.settings.excludeSaturday, data.holidays, false);
    const effectiveType =
      resolvedTaskType ||
      (taskType === '__custom__' ? customTaskType.trim() || 'Custom Task' : taskType);

    await apiRequest(`/api/court-cases/${activeCase.id}/tasks`, {
      method: 'POST',
      body: {
        category,
        task_type: effectiveType,
        title: title.trim(),
        status: 'pending',
        due_date: effectiveDue,
        assigned_to: assignee,
        contact_number: phone,
      },
    });
    setTaskTitle('');
    setCustomTaskType('');
    await onRefresh();
  };

  const handleTaskStatusStep = async (tk: CourtCaseTask, nextStatus: CourtCaseTask['status']) => {
    if (!activeCase) return;
    await apiRequest(`/api/court-cases/${activeCase.id}/tasks/${tk.id}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    await onRefresh();
  };

  const handleUpdateTaskDueDate = async (tk: CourtCaseTask, nextDue: string) => {
    if (!activeCase) return;
    await apiRequest(`/api/court-cases/${activeCase.id}/tasks/${tk.id}`, {
      method: 'PATCH',
      body: { due_date: nextDue },
    });
    await onRefresh();
  };

  const startEditCase = () => {
    if (!activeCase) return;
    const stage: LifecycleStage =
      activeCase.lifecycle_stage || (activeCase.status === 'disposed' ? 'completed' : 'in_progress');
    setEditForm({
      ...activeCase,
      case_prefix: activeCase.case_prefix ?? '',
      court_level: (activeCase.court_level as CourtLevel) || (stage === 'upcoming' ? '' : 'cmm'),
      thana_name: activeCase.thana_name || '',
      thana_case_no: activeCase.thana_case_no || '',
      thana_case_date: activeCase.thana_case_date || '',
      counsel_type: activeCase.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate',
      lifecycle_stage: stage,
    });
    setEditAssistants(parseCourtCaseSupport(activeCase));
    setEditSections(parseLegalSectionsJson(activeCase.legal_sections_json));
    setEditParties(caseParties.map((p) => ({ ...p })));
    setEditError('');
    setEditRefOverridePw('');
    setEditingCase(true);
  };

  // Single-side Our Client mutual exclusion in Edit Mode
  const toggleEditPartyClient = (targetIdx: number, checked: boolean) => {
    const targetRole = editParties[targetIdx]?.role;
    setEditParties((prev) =>
      prev.map((p, idx) => {
        if (idx === targetIdx) return { ...p, is_our_client: checked ? 1 : 0 };
        if (checked && p.role !== targetRole) return { ...p, is_our_client: 0 };
        return p;
      })
    );
  };

  const handleSaveEditCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setEditError('');
    const isUpcomingAfterEdit =
      (editForm.lifecycle_stage || activeCase.lifecycle_stage) === 'upcoming' && !(editForm.entry_date || '').trim();
    const isThana = (editForm.court_level || activeCase.court_level) === 'thana';
    if (!isUpcomingAfterEdit) {
      if (isThana) {
        if (!(editForm.thana_name || '').trim() || !(editForm.thana_case_no || '').trim()) {
          setEditError('Thana Name and Thana Mamla / FIR No are required for Thana cases.');
          return;
        }
      } else {
        if (!(editForm.case_no || '').trim() || !(editForm.court_no || '').trim()) {
          setEditError('Case No and Court No are required for active cases.');
          return;
        }
        const rule = parseCaseYearRule(editForm.case_no || activeCase.case_no, {
          courtLevel: editForm.court_level || activeCase.court_level,
          thanaCaseDate: editForm.thana_case_date || activeCase.thana_case_date,
        });
        if (!rule.valid) {
          setEditError(t.courtCase.invalidCaseFormat);
          return;
        }
      }
      if (activeCase.lifecycle_stage === 'upcoming' && editSections.length === 0) {
        setEditError(t.courtCase.sectionsRequiredHint);
        return;
      }
      if (!(editForm.assigned_person || '').trim()) {
        setEditError(t.courtCase.counselRequiredForInProgress);
        return;
      }
    } else if ((editForm.case_no || '').trim() && !isThana) {
      const rule = parseCaseYearRule(editForm.case_no || '', {
        courtLevel: editForm.court_level || activeCase.court_level,
        thanaCaseDate: editForm.thana_case_date || activeCase.thana_case_date,
      });
      if (!rule.valid) {
        setEditError(t.courtCase.invalidCaseFormat);
        return;
      }
    }
    const clientSide = editParties.some((p) => p.role === 'bibadi' && p.is_our_client === 1) ? 'bibadi' : 'badi';
    const clientNames = editParties
      .filter((p) => p.role === clientSide && p.is_our_client === 1 && p.party_name.trim())
      .map((p) => p.party_name.trim())
      .join(', ');
    onRequirePassword(
      'verify',
      `Save edits to Court Case ${activeCase.case_no || activeCase.ref_no}`,
      async (password) => {
        await apiRequest(`/api/court-cases/${activeCase.id}`, {
          method: 'PUT',
          body: {
            ...editForm,
            counsel_type: editForm.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate',
            assistants: editAssistants,
            legal_sections: editSections,
            represented_side: clientSide,
            represented_party_names: clientNames,
            parties: editParties,
            password,
          },
        });
        setEditingCase(false);
        await onRefresh();
      }
    );
  };

  const handleQuickStageChange = async (nextStage: LifecycleStage) => {
    if (!activeCase) return;
    setStageBusy(true);
    setStageError('');
    try {
      await apiRequest(`/api/court-cases/${activeCase.id}/stage`, {
        method: 'PATCH',
        body: { lifecycle_stage: nextStage },
      });
      await onRefresh();
    } catch (err) {
      setStageError(err instanceof Error ? err.message : 'Failed to update case stage');
    } finally {
      setStageBusy(false);
    }
  };

  const handleDeleteCase = () => {
    if (!activeCase) return;
    onRequirePassword(
      'delete',
      `Delete Court Case ${activeCase.case_no} (${activeCase.ref_no})`,
      async (password) => {
        await apiRequest(`/api/court-cases/${activeCase.id}`, {
          method: 'DELETE',
          body: { password },
        });
        onSelectCase(null);
        await onRefresh();
      }
    );
  };

  return (
    <div className="space-y-4">
      {!activeCase ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="font-display text-xl font-bold text-slate-900">{t.courtCase.title}</h1>
            <button
              type="button"
              onClick={onOpenNewCase}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              {t.quickActions.courtCaseEntry}
            </button>
          </div>

          {/* Lifecycle Stage Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2 text-xs">
            {(['all', 'upcoming', 'in_progress', 'completed', 'closed'] as const).map((st) => {
              const count =
                st === 'all'
                  ? data.courtCases.length
                  : data.courtCases.filter(
                      (c) => (c.lifecycle_stage || (c.status === 'disposed' ? 'completed' : 'in_progress')) === st
                    ).length;
              const label = st === 'all' ? t.common.all : t.lifecycle[st];
              const active = stageFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(st)}
                  className={`rounded-lg px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label} <span className="ml-1 font-mono-tabular opacity-75">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Full-Screen Court Cases Directory */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter Ref, Case No, Court, Name..."
                className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | CaseStatus)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="all">{t.common.all}</option>
                <option value="ongoing">Ongoing</option>
                <option value="stayed">Stayed</option>
                <option value="disposed">Disposed</option>
              </select>
            </div>

            {filteredCases.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">{t.common.noData}</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filteredCases.map((c) => {
                  const level = getHearingAlertLevel(c);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onSelectCase(c.id);
                        setEditingCase(false);
                      }}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/30"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-xs font-semibold text-blue-800">
                            {c.case_no || 'Pending Filing'} · {c.ref_no}
                          </span>
                          {level !== 'normal' && (
                            <span
                              className={`text-[11px] font-semibold ${
                                level === 'overdue' || level === 'today' || level === 'urgent_3d'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {level === 'urgent_3d'
                                ? '≤3d'
                                : level === 'soon_7d'
                                ? '≤7d'
                                : level === 'today'
                                ? 'Today'
                                : level === 'overdue'
                                ? 'Overdue'
                                : 'No Date'}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 line-clamp-2">{c.case_name}</div>
                      </div>
                      <div className="mt-2.5 pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                        <span className="truncate">
                          {c.lifecycle_stage === 'upcoming'
                            ? `Docs Receipt: ${formatDateDMY(c.docs_receipt_date)}`
                            : `${c.court_no || (c.thana_name ? `${c.thana_name} Thana` : '-')} · Next: ${c.next_hearing_date ? formatDateDMY(c.next_hearing_date) : '2–3d Pending'}`}
                        </span>
                        <span className="font-semibold text-blue-700 shrink-0">Open →</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-5">
          {/* Full-Screen Active Case Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onSelectCase(null);
                  setEditingCase(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {lang === 'bn' ? 'সকল মামলা' : 'All Court Cases'}
              </button>
              {data.courtCases.length > 1 && (
                <select
                  aria-label="Switch active court case"
                  value={activeCase.id}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (nextId > 0) {
                      onSelectCase(nextId);
                      setEditingCase(false);
                    }
                  }}
                  className="max-w-[320px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  {data.courtCases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.case_no || 'Pending Filing'} — {c.case_name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenNewCase}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.quickActions.courtCaseEntry}
            </button>
          </div>

          {/* Case Header Card (Prominent Full-Screen Title) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span>
                        {t.courtCase.refNo}:{' '}
                        <span className="font-mono-tabular font-semibold text-slate-800">{activeCase.ref_no}</span>
                      </span>
                      <span>·</span>
                      <span>
                        {t.courtCase.caseNo}:{' '}
                        <span className="font-mono-tabular font-semibold text-slate-800">
                          {activeCase.case_no || 'Pending Filing'}
                        </span>
                      </span>
                      {activeCase.court_level && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                          {formatCourtForumLabel(activeCase.court_level, lang)}
                        </span>
                      )}
                      {activeCase.court_no && (
                        <>
                          <span>·</span>
                          <span>{activeCase.court_no}</span>
                        </>
                      )}
                      <span>·</span>
                      <strong>
                        {t.lifecycle[activeCase.lifecycle_stage || (activeCase.status === 'disposed' ? 'completed' : 'in_progress')]}
                      </strong>
                    </div>
                    <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                      {activeCase.case_name}
                    </h1>
                    {activeCase.thana_case_no && (
                      <div className="mt-1 text-xs font-medium text-amber-900">
                        Thana FIR Origin: {activeCase.thana_case_no}
                        {activeCase.thana_case_date ? `, Dated ${formatDateDMY(activeCase.thana_case_date)}` : ''}
                        {activeCase.thana_name ? `, ${activeCase.thana_name}` : ''}
                      </div>
                    )}
                    {activeCase.short_details && (
                      <p className="mt-1 text-xs text-slate-600">{activeCase.short_details}</p>
                    )}
                    {activeCase.lifecycle_stage === 'closed' && activeCase.closed_reason && (
                      <div className="mt-0.5 text-xs text-amber-800">Closed Reason: {activeCase.closed_reason}</div>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      <span>
                        {t.courtCase.ourClient}:{' '}
                        <strong>
                          {activeCase.represented_side === 'bibadi' ? t.courtCase.bibadi : t.courtCase.badi}
                        </strong>
                        {activeCase.represented_party_names ? ` (${activeCase.represented_party_names})` : ''}
                      </span>
                      {activeCase.docs_receipt_date && (
                        <span>
                          <span className="mr-2 text-slate-300">·</span>
                          Docs Receipt: <span className="font-mono-tabular">{formatDateDMY(activeCase.docs_receipt_date)}</span>
                        </span>
                      )}
                      <span>
                        <span className="mr-2 text-slate-300">·</span>
                        1st Hearing / Entry:{' '}
                        <span className="font-mono-tabular">
                          {activeCase.entry_date
                            ? formatDateDMY(activeCase.entry_date)
                            : activeCase.lifecycle_stage === 'upcoming'
                              ? 'Pending Filing'
                              : 'Pre-2027 (Optional)'}
                        </span>
                      </span>
                      {activeCase.lifecycle_stage !== 'upcoming' && (
                        <span>
                          <span className="mr-2 text-slate-300">·</span>
                          Next Hearing:{' '}
                          <span className="font-mono-tabular font-semibold text-blue-800">
                            {activeCase.next_hearing_date
                              ? formatDateDMY(activeCase.next_hearing_date)
                              : 'Pending (2–3 working days)'}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`/api/reports/court-case/${activeCase.id}/pdf`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF
                    </a>
                    <a
                      href={`/api/reports/court-case/${activeCase.id}/docx`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Word (.docx)
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        const phone =
                          activeCase.assigned_contact ||
                          caseParties.find((p) => p.is_our_client === 1 && p.contact_number)?.contact_number ||
                          '';
                        openWhatsAppChat({
                          phone,
                          text: buildCourtCaseWhatsAppMessage(activeCase),
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                    </button>
                    {onOpenEmail && (
                      <button
                        type="button"
                        onClick={() => {
                          const identifier = (activeCase.case_no || activeCase.thana_case_no || activeCase.ref_no).replace(
                            /[^a-zA-Z0-9_-]/g,
                            '_'
                          );
                          onOpenEmail({
                            subject: `Court Case Update — ${activeCase.case_no || activeCase.thana_case_no || activeCase.ref_no}`,
                            body: buildCourtCaseWhatsAppMessage(activeCase),
                            documents: caseDocs,
                            reportUrl: {
                              url: `/api/reports/court-case/${activeCase.id}/pdf`,
                              filename: `Case_Report_${identifier}.pdf`,
                              mimeType: 'application/pdf',
                            },
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        <Mail className="h-3.5 w-3.5" /> Email
                      </button>
                    )}
                    {onOpenAi && (
                      <button
                        type="button"
                        onClick={() => {
                          const pref = (activeCase.case_prefix || '').toLowerCase();
                          const isNi = isNiActCase(activeCase);
                          const kind =
                            pref.includes('company') || activeCase.court_level === 'high_court'
                              ? 'agm_condonation_petition'
                              : isNi
                                ? 'ni_138_notice'
                                : 'time_petition';
                          const ni = isNi ? parseNiActSteps(activeCase.ni_act_steps_json) : null;
                          const secList = parseLegalSectionsJson(activeCase.legal_sections_json)
                            .map((s) => `${s.act} Sec. ${s.section}`)
                            .join(', ');
                          onOpenAi({
                            tab: 'draft',
                            kind,
                            recipientPhone:
                              activeCase.assigned_contact ||
                              caseParties.find((p) => p.is_our_client === 1 && p.contact_number)?.contact_number ||
                              '',
                            contextText: [
                              `Case No: ${activeCase.case_no || activeCase.thana_case_no || activeCase.ref_no}`,
                              `Title: ${activeCase.case_name}`,
                              `Court / Thana: ${activeCase.court_no || activeCase.thana_name || '-'}`,
                              `Our Client (${activeCase.represented_side.toUpperCase()}): ${activeCase.represented_party_names || '-'}`,
                              secList ? `Applied Laws/Sections: ${secList}` : '',
                              ni?.cheque_no ? `Cheque No: ${ni.cheque_no} (${ni.bank_name || '-'}${ni.branch_name ? `, ${ni.branch_name}` : ''})` : '',
                              ni?.cheque_amount_bdt ? `Cheque Amount (BDT): ${ni.cheque_amount_bdt}` : '',
                              ni?.dishonour_date ? `Bank Dishonour Date: ${formatDateDMY(ni.dishonour_date)} (${ni.dishonour_reason || '-'})` : '',
                              ni?.notice_mode ? `Notice Mode (Sec. 138(1A)): ${ni.notice_mode}` : '',
                              activeCase.next_hearing_date
                                ? `Next Hearing Date: ${formatDateDMY(activeCase.next_hearing_date)}`
                                : '',
                              activeCase.short_details ? `Facts: ${activeCase.short_details}` : '',
                            ]
                              .filter(Boolean)
                              .join('\n'),
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> AI Draft
                      </button>
                    )}
                    {activeCase.court_level === 'thana' && (
                      <button
                        type="button"
                        onClick={() => {
                          const suggested = extractThanaGrSuggestion(
                            activeCase.thana_case_no || activeCase.case_no,
                            activeCase.thana_case_date,
                            activeCase.case_year
                          );
                          setGrKeepThanaNumber(true);
                          setGrCaseNoInput(suggested);
                          setGrCourtNoInput('CMM Court Dhaka');
                          setGrTransferDate(todayYmd());
                          setGrNextHearingDate('');
                          setGrNotes('');
                          setGrError('');
                          setConvertGrOpen(!convertGrOpen);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <Gavel className="h-3.5 w-3.5" /> {t.courtCase.convertToGr}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setToCourtLevel((activeCase.court_level as CourtLevel) || 'cmm');
                        setToCourtNo(activeCase.court_no || '');
                        setToCaseNo('');
                        setTransferDate(todayYmd());
                        setTransferReason('Administrative / Court Order');
                        setTransferNotes('');
                        setTransferError('');
                        setTransferOpen(!transferOpen);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" /> {t.courtCase.transferCourt}
                    </button>
                    {(() => {
                      const activeStage: LifecycleStage =
                        activeCase.lifecycle_stage || (activeCase.status === 'disposed' ? 'completed' : 'in_progress');
                      if (activeStage === 'in_progress' || activeStage === 'upcoming') {
                        return (
                          <button
                            type="button"
                            disabled={stageBusy}
                            onClick={() => handleQuickStageChange('completed')}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {stageBusy ? '...' : lang === 'bn' ? 'সম্পন্ন (নিষ্পত্তি)' : 'Mark Completed'}
                          </button>
                        );
                      }
                      return (
                        <button
                          type="button"
                          disabled={stageBusy}
                          onClick={() => handleQuickStageChange('in_progress')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {stageBusy ? '...' : lang === 'bn' ? 'পুনরায় চালু' : 'Reopen Case'}
                        </button>
                      );
                    })()}
                    {onDuplicateCase && (
                      <button
                        type="button"
                        onClick={() => onDuplicateCase(activeCase, caseParties)}
                        title={
                          lang === 'bn'
                            ? 'একই বাদী-বিবাদী, আদালত, ধারা ও আইনজীবী রেখে নতুন মামলা নম্বর দিয়ে কপি করুন'
                            : 'Copy all parties, court, sections & advocate into a new case with the next Case No.'
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        <Copy className="h-3.5 w-3.5" /> {lang === 'bn' ? 'ডুপ্লিকেট / কপি' : 'Duplicate'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={startEditCase}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" /> {t.common.edit}
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteCase}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> {t.common.delete}
                    </button>
                  </div>
                </div>
                {stageError && <p className="text-xs font-medium text-red-600">{stageError}</p>}

                {/* Bangladesh Statutory Limitation & Procedure Hint */}
                {(() => {
                  const hint = getBdCourtLimitationHint(
                    activeCase.case_prefix,
                    activeCase.court_level,
                    activeCase.legal_sections_json
                  );
                  if (!hint) return null;
                  return (
                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-[11px] text-indigo-950 flex items-start gap-2">
                      <Scale className="h-3.5 w-3.5 text-indigo-700 shrink-0 mt-0.5" />
                      <span>
                        <strong>BD Statutory Timeline:</strong> {hint}
                      </span>
                    </div>
                  );
                })()}

                {/* Pre-Hearing Readiness Indicator & Missing Next Date Prompt */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    {readiness.ready ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-700" />
                    )}
                    <span className="font-semibold text-slate-800">{t.courtCase.readiness}:</span>
                    <span className={readiness.ready ? 'text-emerald-700 font-medium' : 'text-amber-800 font-medium'}>
                      {readiness.ready ? t.courtCase.ready : readiness.pendingItems.join(' · ')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-slate-600">
                      <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      {activeCase.assigned_person || activeCase.assigned_contact ? (
                        <span>
                          <strong>
                            {activeCase.counsel_type === 'Barrister' ? t.courtCase.barrister : t.courtCase.advocate}:
                          </strong>{' '}
                          {activeCase.assigned_person || '-'}
                          {activeCase.assigned_contact ? ` (${activeCase.assigned_contact})` : ''}
                        </span>
                      ) : activeCase.lifecycle_stage === 'upcoming' ? (
                        <span className="text-slate-500">
                          {t.courtCase.assignedPerson}: {t.common.optional}
                        </span>
                      ) : (
                        <span className="font-medium text-amber-800">{t.courtCase.missingCounselBanner}</span>
                      )}
                      {parseCourtCaseSupport(activeCase).map((sup, i) => (
                        <span key={i}>
                          <strong>{sup.role}:</strong> {sup.name || '-'}
                          {sup.contact ? ` (${sup.contact})` : ''}
                        </span>
                      ))}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setReassignCounselType(activeCase.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate');
                        setReassignCaseName(activeCase.assigned_person || '');
                        setReassignCasePhone(activeCase.assigned_contact || '');
                        setReassignAssistants(parseCourtCaseSupport(activeCase));
                        setReassignCaseOpen(!reassignCaseOpen);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <UserCheck className="h-3 w-3 text-emerald-700" />
                      {t.courtCase.advocateReassign}
                    </button>
                  </div>
                </div>

                {reassignCaseOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await apiRequest(`/api/court-cases/${activeCase.id}/assign`, {
                        method: 'PATCH',
                        body: {
                          counsel_type: reassignCounselType,
                          assigned_person: reassignCaseName,
                          assigned_contact: reassignCasePhone,
                          assistants: reassignAssistants,
                        },
                      });
                      setReassignCaseOpen(false);
                      await onRefresh();
                    }}
                    className="rounded-lg border border-emerald-200 bg-emerald-50/30 p-3 space-y-2.5"
                  >
                    <CounselSupportEditor
                      lang={lang}
                      compact
                      counselType={reassignCounselType}
                      counselName={reassignCaseName}
                      counselContact={reassignCasePhone}
                      assistants={reassignAssistants}
                      courtCases={data.courtCases}
                      counselRequired={activeCase.lifecycle_stage === 'in_progress'}
                      onChangeCounselType={setReassignCounselType}
                      onChangeCounselName={setReassignCaseName}
                      onChangeCounselContact={setReassignCasePhone}
                      onChangeAssistants={setReassignAssistants}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReassignCaseOpen(false)}
                        className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-emerald-700 px-3 py-1 text-xs font-semibold text-white">
                        {t.common.save}
                      </button>
                    </div>
                  </form>
                )}

                {/* Upcoming Case: File at Court & Move to In Progress */}
                {activeCase.lifecycle_stage === 'upcoming' && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-blue-950">{t.courtCase.upcomingDocsHint}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setFilingPrefix(activeCase.case_prefix || 'CR');
                          setFilingCourtLevel((activeCase.court_level as CourtLevel) || 'cmm');
                          setFilingCaseNo(activeCase.case_no || '');
                          setFilingCourtNo(activeCase.court_no || '');
                          setFilingThanaName(activeCase.thana_name || '');
                          setFilingThanaCaseNo(activeCase.thana_case_no || '');
                          setFilingThanaCaseDate(activeCase.thana_case_date || todayYmd());
                          setFilingEntryDate(activeCase.entry_date || todayYmd());
                          setFilingCounselType(activeCase.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate');
                          setFilingCounselName(activeCase.assigned_person || '');
                          setFilingCounselContact(activeCase.assigned_contact || '');
                          setFilingAssistants(parseCourtCaseSupport(activeCase));
                          setFilingSections(parseLegalSectionsJson(activeCase.legal_sections_json));
                          setFilingError('');
                          setFilingOpen(!filingOpen);
                        }}
                        className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                      >
                        {t.courtCase.moveToInProgress}
                      </button>
                    </div>

                    {filingOpen && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setFilingError('');
                          if (filingCourtLevel === 'thana') {
                            if (!filingThanaName.trim() || !filingThanaCaseNo.trim()) {
                              setFilingError('Thana Name and Thana Mamla / FIR No are required.');
                              return;
                            }
                          } else {
                            const fullNo =
                              filingPrefix && filingPrefix !== 'Thana FIR' && filingCaseNo.trim() && !filingCaseNo.trim().toLowerCase().startsWith(filingPrefix.toLowerCase())
                                ? `${filingPrefix} ${filingCaseNo.trim()}`
                                : filingCaseNo.trim();
                            const rule = parseCaseYearRule(fullNo, {
                              courtLevel: filingCourtLevel,
                              thanaCaseDate: filingThanaCaseDate,
                            });
                            if (!rule.valid) {
                              setFilingError(t.courtCase.invalidCaseFormat);
                              return;
                            }
                            if (!filingCourtNo.trim()) {
                              setFilingError('Court No / Bench is required when filing.');
                              return;
                            }
                          }
                          if (filingSections.length === 0) {
                            setFilingError(t.courtCase.sectionsRequiredHint);
                            return;
                          }
                          if (!filingCounselName.trim()) {
                            setFilingError(t.courtCase.counselRequiredForInProgress);
                            return;
                          }
                          try {
                            await apiRequest(`/api/court-cases/${activeCase.id}/file`, {
                              method: 'PATCH',
                              body: {
                                case_prefix: filingPrefix,
                                court_level: filingCourtLevel,
                                case_no: filingCaseNo,
                                court_no: filingCourtNo,
                                thana_name: filingThanaName,
                                thana_case_no: filingThanaCaseNo,
                                thana_case_date: filingThanaCaseDate,
                                entry_date: filingEntryDate,
                                legal_sections: filingSections,
                                counsel_type: filingCounselType,
                                assigned_person: filingCounselName,
                                assigned_contact: filingCounselContact,
                                assistants: filingAssistants,
                              },
                            });
                            setFilingOpen(false);
                            await onRefresh();
                          } catch (err) {
                            setFilingError(err instanceof Error ? err.message : 'Failed to file case');
                          }
                        }}
                        className="rounded border border-blue-200 bg-white p-3.5 space-y-3"
                      >
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.casePrefix}</label>
                            <CasePrefixSelector
                              lang={lang}
                              value={filingPrefix}
                              legalSuggestions={data.legalSuggestions || []}
                              onChange={(nextPrefix, suggestedForum) => {
                                setFilingPrefix(nextPrefix);
                                if (suggestedForum) setFilingCourtLevel(suggestedForum);
                              }}
                              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.courtForumLabel}</label>
                            <CourtForumSelector
                              lang={lang}
                              value={filingCourtLevel}
                              legalSuggestions={data.legalSuggestions || []}
                              onChange={(val) => setFilingCourtLevel(val as CourtLevel)}
                              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>

                        {filingCourtLevel === 'thana' ? (
                          <div className="grid grid-cols-1 gap-2.5 rounded border border-amber-200 bg-amber-50/60 p-2.5 sm:grid-cols-4">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.thanaName} *</label>
                              <input
                                type="text"
                                required
                                value={filingThanaName}
                                onChange={(e) => setFilingThanaName(e.target.value)}
                                placeholder="Uttara West Thana"
                                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.thanaCaseNo} *</label>
                              <input
                                type="text"
                                required
                                value={filingThanaCaseNo}
                                onChange={(e) => setFilingThanaCaseNo(e.target.value)}
                                placeholder="Mamla No 1"
                                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.thanaCaseDate}</label>
                              <input
                                type="date"
                                value={filingThanaCaseDate}
                                onChange={(e) => setFilingThanaCaseDate(e.target.value)}
                                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.entryDate} *</label>
                              <input
                                type="date"
                                required
                                value={filingEntryDate}
                                onChange={(e) => setFilingEntryDate(e.target.value)}
                                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">
                                {t.courtCase.caseNo} *{filingPrefix ? ` (${filingPrefix})` : ''}
                              </label>
                              <input
                                type="text"
                                required
                                value={filingCaseNo}
                                onChange={(e) => setFilingCaseNo(e.target.value)}
                                placeholder={filingPrefix ? `125/2027` : 'CR 125/2027'}
                                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.courtNo} *</label>
                              <CourtNoInputWithMemory
                                id="filing-court-no-suggestions"
                                value={filingCourtNo}
                                courtForum={filingCourtLevel}
                                legalSuggestions={data.legalSuggestions || []}
                                courtCases={data.courtCases}
                                required
                                onChange={setFilingCourtNo}
                                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.entryDate} *</label>
                              <input
                                type="date"
                                required
                                value={filingEntryDate}
                                onChange={(e) => setFilingEntryDate(e.target.value)}
                                className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                              />
                            </div>
                          </div>
                        )}

                        <LegalSectionPicker
                          lang={lang}
                          compact
                          selected={filingSections}
                          legalSuggestions={data.legalSuggestions || []}
                          required
                          onChange={setFilingSections}
                        />

                        <CounselSupportEditor
                          lang={lang}
                          compact
                          counselType={filingCounselType}
                          counselName={filingCounselName}
                          counselContact={filingCounselContact}
                          assistants={filingAssistants}
                          courtCases={data.courtCases}
                          counselRequired
                          onChangeCounselType={setFilingCounselType}
                          onChangeCounselName={setFilingCounselName}
                          onChangeCounselContact={setFilingCounselContact}
                          onChangeAssistants={setFilingAssistants}
                        />
                        {filingError && <p className="text-xs font-medium text-red-600">{filingError}</p>}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setFilingOpen(false)}
                            className="rounded border border-slate-300 px-3 py-1 text-xs"
                          >
                            {t.common.cancel}
                          </button>
                          <button type="submit" className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white">
                            {t.courtCase.moveToInProgress}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {/* In Progress missing next hearing date (updated 2-3 working days after filing/1st hearing) */}
                {activeCase.lifecycle_stage !== 'upcoming' && !activeCase.next_hearing_date && activeCase.status === 'ongoing' && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-amber-950">{t.courtCase.awaitingNextDate2to3Days}</span>
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setQuickNextError('');
                          if (!quickNextDate) return;
                          const wd = checkWorkingDay(quickNextDate, data.settings.excludeSaturday, data.holidays);
                          const finalDate = wd.working
                            ? quickNextDate
                            : snapToNextWorkingDay(quickNextDate, data.settings.excludeSaturday, data.holidays, true);
                          try {
                            await apiRequest(`/api/court-cases/${activeCase.id}/next-hearing`, {
                              method: 'PATCH',
                              body: { next_hearing_date: finalDate },
                            });
                            setQuickNextDate('');
                            await onRefresh();
                          } catch (err) {
                            setQuickNextError(err instanceof Error ? err.message : 'Failed to set date');
                          }
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input
                          type="date"
                          required
                          value={quickNextDate}
                          onChange={(e) => setQuickNextDate(e.target.value)}
                          className="rounded border border-amber-400 bg-white px-2.5 py-1 text-xs font-mono-tabular"
                        />
                        <button type="submit" className="rounded bg-amber-800 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-900">
                          {t.courtCase.setNextHearingDate}
                        </button>
                      </form>
                    </div>
                    {quickNextError && <p className="text-xs text-red-700">{quickNextError}</p>}
                  </div>
                )}

                {/* Thana FIR -> GR Conversion Inline Form */}
                {convertGrOpen && activeCase.court_level === 'thana' && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setGrError('');
                      try {
                        await apiRequest(`/api/court-cases/${activeCase.id}/convert-gr`, {
                          method: 'POST',
                          body: {
                            gr_case_no: grCaseNoInput,
                            keep_thana_number: grKeepThanaNumber,
                            court_no: grCourtNoInput,
                            transfer_date: grTransferDate,
                            next_hearing_date: grNextHearingDate,
                            notes: grNotes,
                          },
                        });
                        setConvertGrOpen(false);
                        await onRefresh();
                      } catch (err) {
                        setGrError(err instanceof Error ? err.message : 'Failed to convert to GR case');
                      }
                    }}
                    className="rounded-lg border border-amber-300 bg-amber-50/70 p-4 text-xs space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-amber-950">{t.courtCase.convertToGr}</div>
                      <label className="inline-flex items-center gap-2 text-[11px] font-medium text-amber-950">
                        <input
                          type="checkbox"
                          checked={grKeepThanaNumber}
                          onChange={(e) => {
                            const nextKeep = e.target.checked;
                            setGrKeepThanaNumber(nextKeep);
                            if (nextKeep) {
                              setGrCaseNoInput(
                                extractThanaGrSuggestion(
                                  activeCase.thana_case_no || activeCase.case_no,
                                  activeCase.thana_case_date,
                                  activeCase.case_year
                                )
                              );
                            }
                          }}
                        />
                        Keep Thana Mamla No &amp; Add GR Prefix automatically (e.g., Mamla No 1 → GR 01/{activeCase.case_year})
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">GR Case No *</label>
                        <input
                          type="text"
                          required
                          readOnly={grKeepThanaNumber}
                          value={grCaseNoInput}
                          onChange={(e) => setGrCaseNoInput(e.target.value)}
                          placeholder="GR 01/2026"
                          className={`w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular ${
                            grKeepThanaNumber ? 'bg-amber-100/60 text-amber-950 font-semibold' : 'bg-white'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Magistrate Court (CMM/CJM) *</label>
                        <input
                          type="text"
                          required
                          value={grCourtNoInput}
                          onChange={(e) => setGrCourtNoInput(e.target.value)}
                          placeholder="CMM Court Dhaka"
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Forwarding Date</label>
                        <input
                          type="date"
                          value={grTransferDate}
                          onChange={(e) => setGrTransferDate(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Next Hearing Date</label>
                        <input
                          type="date"
                          value={grNextHearingDate}
                          onChange={(e) => setGrNextHearingDate(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={grNotes}
                      onChange={(e) => setGrNotes(e.target.value)}
                      placeholder="GR forwarding notes (optional)"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    {grError && <p className="text-xs font-medium text-red-700">{grError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConvertGrOpen(false)}
                        className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-amber-800 px-3 py-1 text-xs font-semibold text-white">
                        Confirm GR Conversion
                      </button>
                    </div>
                  </form>
                )}

                {/* Court Transfer Inline Form */}
                {transferOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setTransferError('');
                      try {
                        await apiRequest(`/api/court-cases/${activeCase.id}/transfer`, {
                          method: 'POST',
                          body: {
                            transfer_date: transferDate,
                            to_court_level: toCourtLevel,
                            to_court_no: toCourtNo,
                            to_case_no: toCaseNo,
                            reason: transferReason,
                            notes: transferNotes,
                          },
                        });
                        setTransferOpen(false);
                        await onRefresh();
                      } catch (err) {
                        setTransferError(err instanceof Error ? err.message : 'Failed to record court transfer');
                      }
                    }}
                    className="rounded-lg border border-blue-200 bg-blue-50/50 p-4 text-xs space-y-3"
                  >
                    <div className="font-semibold text-blue-950">{t.courtCase.transferCourt}</div>
                    <p className="text-[11px] text-slate-600">
                      Intra-CMM/CJM Magistrate court changes keep the same Case No automatically if you leave New Case No blank. Cross-court transfers (e.g., to Sessions / District Judge) update the Case No when supplied.
                    </p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Transfer Date *</label>
                        <input
                          type="date"
                          required
                          value={transferDate}
                          onChange={(e) => setTransferDate(e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.courtForumLabel}</label>
                        <CourtForumSelector
                          lang={lang}
                          value={toCourtLevel}
                          legalSuggestions={data.legalSuggestions || []}
                          onChange={(val) => setToCourtLevel(val as CourtLevel)}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Destination Court No / Bench *</label>
                        <CourtNoInputWithMemory
                          id="transfer-court-no-suggestions"
                          value={toCourtNo}
                          courtForum={toCourtLevel}
                          legalSuggestions={data.legalSuggestions || []}
                          courtCases={data.courtCases}
                          required
                          placeholder="e.g., Metropolitan Sessions 3"
                          onChange={setToCourtNo}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">New Case No (if changed)</label>
                        <input
                          type="text"
                          value={toCaseNo}
                          onChange={(e) => setToCaseNo(e.target.value)}
                          placeholder={`Keep ${activeCase.case_no || 'current'}`}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <select
                        value={transferReason}
                        onChange={(e) => setTransferReason(e.target.value)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="Administrative / Court Order">Administrative / Court Order</option>
                        <option value="Sensitive / Speedy Trial Transfer">Sensitive / Speedy Trial Transfer</option>
                        <option value="Party No-Confidence Petition (Sec 526 CrPC)">Party No-Confidence Petition</option>
                        <option value="Jurisdiction / Trial Stage Transfer">Jurisdiction / Trial Stage Transfer</option>
                      </select>
                      <input
                        type="text"
                        value={transferNotes}
                        onChange={(e) => setTransferNotes(e.target.value)}
                        placeholder="Transfer order details / remarks (optional)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    {transferError && <p className="text-xs font-medium text-red-700">{transferError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setTransferOpen(false)}
                        className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white">
                        Save Transfer
                      </button>
                    </div>
                  </form>
                )}

                {editingCase && (
                  <form onSubmit={handleSaveEditCase} className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <ProtectedOverrideInput
                        label={t.courtCase.refNo}
                        value={editForm.ref_no || ''}
                        onChange={(val) => setEditForm({ ...editForm, ref_no: val })}
                        verifiedPassword={editRefOverridePw}
                        onPasswordVerified={(pw) => setEditRefOverridePw(pw)}
                        placeholder="CASE-YYYY-001"
                      />
                      <CasePrefixSelector
                        lang={lang}
                        value={editForm.case_prefix ?? ''}
                        legalSuggestions={data.legalSuggestions || []}
                        onChange={(nextPrefix, suggestedForum) =>
                          setEditForm({
                            ...editForm,
                            case_prefix: nextPrefix,
                            ...(suggestedForum ? { court_level: suggestedForum as CourtLevel } : {}),
                          })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <CourtForumSelector
                        lang={lang}
                        value={editForm.court_level || 'cmm'}
                        legalSuggestions={data.legalSuggestions || []}
                        onChange={(val) => setEditForm({ ...editForm, court_level: val as CourtLevel })}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <CourtNoInputWithMemory
                        id="edit-court-no-suggestions"
                        value={editForm.court_no || ''}
                        courtForum={editForm.court_level || ''}
                        legalSuggestions={data.legalSuggestions || []}
                        courtCases={data.courtCases}
                        placeholder="Court No"
                        onChange={(val) => setEditForm({ ...editForm, court_no: val })}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    {editForm.court_level === 'thana' ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <input
                          type="text"
                          value={editForm.thana_name || ''}
                          onChange={(e) => setEditForm({ ...editForm, thana_name: e.target.value })}
                          placeholder={t.courtCase.thanaName}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={editForm.thana_case_no || ''}
                          onChange={(e) => setEditForm({ ...editForm, thana_case_no: e.target.value })}
                          placeholder={t.courtCase.thanaCaseNo}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                        <input
                          type="date"
                          value={editForm.thana_case_date || ''}
                          onChange={(e) => setEditForm({ ...editForm, thana_case_date: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <input
                          type="text"
                          value={editForm.case_no || ''}
                          onChange={(e) => setEditForm({ ...editForm, case_no: e.target.value })}
                          placeholder="Case No (e.g., CR 125/2026)"
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                        <input
                          type="text"
                          value={editForm.case_name || ''}
                          onChange={(e) => setEditForm({ ...editForm, case_name: e.target.value })}
                          placeholder={`${t.courtCase.caseName} (${t.common.optional})`}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.docsReceiptDate}</label>
                        <input
                          type="date"
                          value={editForm.docs_receipt_date || ''}
                          onChange={(e) => setEditForm({ ...editForm, docs_receipt_date: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">{t.courtCase.entryDate}</label>
                        <input
                          type="date"
                          value={editForm.entry_date || ''}
                          onChange={(e) => setEditForm({ ...editForm, entry_date: e.target.value })}
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-700">
                        {t.courtCase.shortDetails} ({t.common.optional})
                      </label>
                      <textarea
                        rows={2}
                        value={editForm.short_details || ''}
                        onChange={(e) => setEditForm({ ...editForm, short_details: e.target.value })}
                        placeholder="Brief summary or issue of the case..."
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <input
                        type="date"
                        value={editForm.next_hearing_date || ''}
                        onChange={(e) => setEditForm({ ...editForm, next_hearing_date: e.target.value })}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      />
                      <select
                        value={editForm.status || 'ongoing'}
                        onChange={(e) => {
                          const nextStatus = e.target.value as CaseStatus;
                          const currentStage = editForm.lifecycle_stage || 'in_progress';
                          const syncedStage: LifecycleStage =
                            nextStatus === 'disposed'
                              ? currentStage === 'closed'
                                ? 'closed'
                                : 'completed'
                              : currentStage === 'completed' || currentStage === 'closed'
                                ? 'in_progress'
                                : currentStage;
                          setEditForm({ ...editForm, status: nextStatus, lifecycle_stage: syncedStage });
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="ongoing">Ongoing</option>
                        <option value="stayed">Stayed</option>
                        <option value="disposed">Disposed</option>
                      </select>
                      <select
                        value={editForm.lifecycle_stage || 'in_progress'}
                        onChange={(e) => {
                          const nextStage = e.target.value as LifecycleStage;
                          const syncedStatus: CaseStatus =
                            nextStage === 'completed' || nextStage === 'closed'
                              ? 'disposed'
                              : editForm.status === 'disposed'
                                ? 'ongoing'
                                : editForm.status || 'ongoing';
                          setEditForm({ ...editForm, lifecycle_stage: nextStage, status: syncedStatus });
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="upcoming">{t.lifecycle.upcoming}</option>
                        <option value="in_progress">{t.lifecycle.in_progress}</option>
                        <option value="completed">{t.lifecycle.completed}</option>
                        <option value="closed">{t.lifecycle.closed}</option>
                      </select>
                    </div>

                    <LegalSectionPicker
                      lang={lang}
                      compact
                      selected={editSections}
                      legalSuggestions={data.legalSuggestions || []}
                      required={(editForm.lifecycle_stage || activeCase.lifecycle_stage) === 'in_progress'}
                      onChange={setEditSections}
                    />

                    <CounselSupportEditor
                      lang={lang}
                      compact
                      counselType={editForm.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate'}
                      counselName={editForm.assigned_person || ''}
                      counselContact={editForm.assigned_contact || ''}
                      assistants={editAssistants}
                      courtCases={data.courtCases}
                      counselRequired={(editForm.lifecycle_stage || activeCase.lifecycle_stage) === 'in_progress'}
                      onChangeCounselType={(v) => setEditForm((prev) => ({ ...prev, counsel_type: v }))}
                      onChangeCounselName={(v) => setEditForm((prev) => ({ ...prev, assigned_person: v }))}
                      onChangeCounselContact={(v) => setEditForm((prev) => ({ ...prev, assigned_contact: v }))}
                      onChangeAssistants={setEditAssistants}
                    />

                    {/* Editable Single-Side Our Client Party Checkboxes */}
                    <div className="rounded border border-slate-200 bg-white p-3 space-y-2 text-xs">
                      <div className="text-[11px] font-medium text-slate-600">{t.courtCase.ourClientOnlyOneSideHint}</div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <div className="font-semibold text-slate-700">{t.courtCase.badiList}</div>
                          {editParties.map((p, idx) =>
                            p.role === 'badi' ? (
                              <div key={p.id || idx} className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={p.party_name}
                                  onChange={(e) =>
                                    setEditParties((prev) =>
                                      prev.map((x, i) => (i === idx ? { ...x, party_name: e.target.value } : x))
                                    )
                                  }
                                  className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                                />
                                <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 whitespace-nowrap">
                                  <input
                                    type="checkbox"
                                    checked={p.is_our_client === 1}
                                    onChange={(e) => toggleEditPartyClient(idx, e.target.checked)}
                                  />
                                  {t.courtCase.ourClient}
                                </label>
                              </div>
                            ) : null
                          )}
                        </div>
                        <div className="space-y-1.5">
                          <div className="font-semibold text-slate-700">{t.courtCase.bibadiList}</div>
                          {editParties.map((p, idx) =>
                            p.role === 'bibadi' ? (
                              <div key={p.id || idx} className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={p.party_name}
                                  onChange={(e) =>
                                    setEditParties((prev) =>
                                      prev.map((x, i) => (i === idx ? { ...x, party_name: e.target.value } : x))
                                    )
                                  }
                                  className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                                />
                                <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 whitespace-nowrap">
                                  <input
                                    type="checkbox"
                                    checked={p.is_our_client === 1}
                                    onChange={(e) => toggleEditPartyClient(idx, e.target.checked)}
                                  />
                                  {t.courtCase.ourClient}
                                </label>
                              </div>
                            ) : null
                          )}
                        </div>
                      </div>
                    </div>

                    {editForm.lifecycle_stage === 'closed' && (
                      <input
                        type="text"
                        value={editForm.closed_reason || ''}
                        onChange={(e) => setEditForm({ ...editForm, closed_reason: e.target.value })}
                        placeholder={t.lifecycle.closedReason}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    )}
                    {editError && <p className="text-xs font-medium text-red-700">{editError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingCase(false)}
                        className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white">
                        {t.common.save} (Password)
                      </button>
                    </div>
                  </form>
                )}

                {/* Applied Laws & Sections (Penal Code 1860 Bilingual & Custom BD Laws) */}
                {(activeCase.lifecycle_stage !== 'upcoming' || parseLegalSectionsJson(activeCase.legal_sections_json).length > 0) && (() => {
                  const appliedSections = parseLegalSectionsJson(activeCase.legal_sections_json);
                  const customSectionDefs = (data.legalSuggestions || [])
                    .filter((s) => s.kind === 'law_section')
                    .map((s) => ({ act_name: s.act_name, code: s.code, title_en: s.title_en, title_bn: s.title_bn }));
                  return (
                    <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                          <BookOpen className="h-3.5 w-3.5 text-blue-700" />
                          <span>{t.courtCase.lawsAndSections}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(['both', 'bn', 'en'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setSectionsMeaningMode(m)}
                              className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                                sectionsMeaningMode === m
                                  ? 'border-blue-700 bg-blue-50 text-blue-800'
                                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {m === 'both'
                                ? t.courtCase.meaningLangBoth
                                : m === 'bn'
                                  ? t.courtCase.meaningLangBn
                                  : t.courtCase.meaningLangEn}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              setDraftSections(appliedSections);
                              setSectionsError('');
                              setEditingSections(!editingSections);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3 w-3" /> {t.common.edit}
                          </button>
                        </div>
                      </div>

                      {editingSections ? (
                        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
                          <LegalSectionPicker
                            lang={lang}
                            compact
                            selected={draftSections}
                            legalSuggestions={data.legalSuggestions || []}
                            required={activeCase.lifecycle_stage === 'in_progress'}
                            onChange={setDraftSections}
                          />
                          {sectionsError && <p className="text-xs font-medium text-red-600">{sectionsError}</p>}
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSections(false)}
                              className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                setSectionsError('');
                                if (activeCase.lifecycle_stage === 'in_progress' && draftSections.length === 0) {
                                  setSectionsError(t.courtCase.sectionsRequiredHint);
                                  return;
                                }
                                try {
                                  await apiRequest(`/api/court-cases/${activeCase.id}/sections`, {
                                    method: 'PATCH',
                                    body: { legal_sections: draftSections },
                                  });
                                  setEditingSections(false);
                                  await onRefresh();
                                } catch (err) {
                                  setSectionsError(err instanceof Error ? err.message : 'Failed to update sections');
                                }
                              }}
                              className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white"
                            >
                              {t.common.save}
                            </button>
                          </div>
                        </div>
                      ) : appliedSections.length === 0 ? (
                        <p className="text-[11px] text-amber-800">{t.courtCase.sectionsRequiredHint}</p>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {appliedSections.map((sec, idx) => {
                            const info = resolveSectionMeanings(sec, customSectionDefs);
                            return (
                              <div
                                key={`${info.act}-${info.section}-${idx}`}
                                className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 space-y-0.5"
                              >
                                <div className="font-semibold text-slate-900">
                                  Sec. <span className="font-mono-tabular text-blue-800">{info.section}</span>
                                  <span className="mx-1.5 text-slate-300">·</span>
                                  <span className="text-slate-700">{info.act}</span>
                                </div>
                                {(sectionsMeaningMode === 'both' || sectionsMeaningMode === 'en') && info.titleEn && (
                                  <div className="text-[11px] text-slate-700">{info.titleEn}</div>
                                )}
                                {(sectionsMeaningMode === 'both' || sectionsMeaningMode === 'bn') && info.titleBn && (
                                  <div className="text-[11px] text-emerald-900">{info.titleBn}</div>
                                )}
                                {info.amendmentNote && (
                                  <div className="text-[10px] text-amber-800">Amendment: {info.amendmentNote}</div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Badi & Bibadi Party Directory */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-slate-100 pt-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-700 mb-1">{t.courtCase.badiList}</div>
                    {caseParties.filter((p) => p.role === 'badi').map((p) => (
                      <div key={p.id} className="text-slate-600">
                        • {p.party_name} {p.contact_number ? `(${p.contact_number})` : ''}
                        {p.is_our_client ? <strong className="ml-1.5 text-blue-700">· Our Client</strong> : null}
                      </div>
                    ))}
                  </div>
                  <div>
                    <div className="font-semibold text-slate-700 mb-1">{t.courtCase.bibadiList}</div>
                    {caseParties.filter((p) => p.role === 'bibadi').map((p) => (
                      <div key={p.id} className="text-slate-600">
                        • {p.party_name} {p.contact_number ? `(${p.contact_number})` : ''}
                        {p.is_our_client ? <strong className="ml-1.5 text-blue-700">· Our Client</strong> : null}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Court Transfer History */}
              {caseTransfers.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <ArrowRightLeft className="h-4 w-4 text-blue-700" />
                    {t.courtCase.transferHistory} ({caseTransfers.length})
                  </h3>
                  <div className="divide-y divide-slate-100 text-xs">
                    {caseTransfers.map((tr) => (
                      <div key={tr.id} className="py-2 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular font-semibold text-slate-800">
                            {formatDateDMY(tr.transfer_date)}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-700">
                            {tr.from_case_no || tr.from_court_level} ({tr.from_court_no || tr.from_court_level})
                            {' -> '}
                            <strong>{tr.to_case_no}</strong> ({tr.to_court_no})
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {tr.reason}
                          {tr.notes ? ` · ${tr.notes}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Appeals, Revisions & High Court Stay / Judge 2-Date Wait Tracker */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Gavel className="h-4 w-4 text-indigo-700" />
                    {t.courtCase.higherRefsTitle}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setHrError('');
                      setHigherRefFormOpen(!higherRefFormOpen);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> {t.courtCase.addHigherRef}
                  </button>
                </div>

                {higherRefFormOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setHrError('');
                      try {
                        await apiRequest(`/api/court-cases/${activeCase.id}/higher-refs`, {
                          method: 'POST',
                          body: {
                            ref_type: hrType,
                            higher_court_name: hrCourtName,
                            higher_case_no: hrCaseNo,
                            filed_date: hrFiledDate,
                            stay_status: hrStayStatus,
                            notes: hrNotes,
                          },
                        });
                        setHrCaseNo('');
                        setHrNotes('');
                        setHigherRefFormOpen(false);
                        await onRefresh();
                      } catch (err) {
                        setHrError(err instanceof Error ? err.message : 'Failed to add reference');
                      }
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2.5"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <select
                        value={hrType}
                        onChange={(e) => setHrType(e.target.value as CourtCaseHigherRef['ref_type'])}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="hc_stay_ref">HCD Parallel Stay Reference</option>
                        <option value="appeal">Higher Court Appeal</option>
                        <option value="revision">Criminal / Civil Revision</option>
                        <option value="writ">Writ Petition (HCD)</option>
                        <option value="transfer_petition">Transfer Petition (Sec 526)</option>
                      </select>
                      <input
                        type="text"
                        required
                        value={hrCourtName}
                        onChange={(e) => setHrCourtName(e.target.value)}
                        placeholder="Higher Court Name (e.g., High Court Division)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={hrCaseNo}
                        onChange={(e) => setHrCaseNo(e.target.value)}
                        placeholder="Ref / Appeal / Writ Case No"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        type="date"
                        value={hrFiledDate}
                        onChange={(e) => setHrFiledDate(e.target.value)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      />
                      <select
                        value={hrStayStatus}
                        onChange={(e) => setHrStayStatus(e.target.value as CourtCaseHigherRef['stay_status'])}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="none">Pending / No Stay Order Yet</option>
                        <option value="ad_interim_stay">Ad-Interim Stay Granted</option>
                        <option value="rule_nisi">Rule Nisi Issued</option>
                        <option value="vacated">Stay Vacated</option>
                        <option value="disposed">Disposed by Higher Court</option>
                      </select>
                      <input
                        type="text"
                        value={hrNotes}
                        onChange={(e) => setHrNotes(e.target.value)}
                        placeholder="Notes (optional)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    {hrError && <p className="text-xs font-medium text-red-700">{hrError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setHigherRefFormOpen(false)}
                        className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
                        {t.common.save}
                      </button>
                    </div>
                  </form>
                )}

                {caseHigherRefs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No Appeals, Revisions, or High Court Stay references linked to this case.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {caseHigherRefs.map((hr) => {
                      const waitReached = hr.judge_wait_dates >= 2 && (hr.stay_status === 'none' || hr.stay_status === 'rule_nisi');
                      return (
                        <div key={hr.id} className="py-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase text-indigo-800 mr-2">
                                {hr.ref_type.replace('_', ' ')}
                              </span>
                              <span className="font-mono-tabular font-semibold text-slate-900">{hr.higher_case_no}</span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="text-slate-700">{hr.higher_court_name}</span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="font-mono-tabular text-slate-500">Filed: {formatDateDMY(hr.filed_date)}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <select
                                value={hr.stay_status}
                                onChange={async (e) => {
                                  await apiRequest(`/api/court-cases/${activeCase.id}/higher-refs/${hr.id}`, {
                                    method: 'PATCH',
                                    body: { stay_status: e.target.value },
                                  });
                                  await onRefresh();
                                }}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium"
                              >
                                <option value="none">No Stay Order</option>
                                <option value="ad_interim_stay">Ad-Interim Stay</option>
                                <option value="rule_nisi">Rule Nisi</option>
                                <option value="vacated">Stay Vacated</option>
                                <option value="disposed">Disposed</option>
                                <option value="resumed_lower_court">Lower Court Resumed</option>
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  onRequirePassword('delete', `Delete higher court reference ${hr.higher_case_no}`, async (password) => {
                                    await apiRequest(`/api/court-cases/${activeCase.id}/higher-refs/${hr.id}`, {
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
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-700">{t.courtCase.judgeWaitDates}:</span>
                              <span
                                className={`font-mono-tabular font-bold ${
                                  hr.judge_wait_dates >= 2 ? 'text-amber-800' : 'text-slate-900'
                                }`}
                              >
                                {hr.judge_wait_dates} / 2
                              </span>
                              {hr.last_wait_date && (
                                <span className="text-[11px] text-slate-500">
                                  (Last wait: {formatDateDMY(hr.last_wait_date)})
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {hr.stay_status !== 'resumed_lower_court' && hr.stay_status !== 'disposed' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/api/court-cases/${activeCase.id}/higher-refs/${hr.id}`, {
                                      method: 'PATCH',
                                      body: { increment_wait: true, wait_date: todayYmd() },
                                    });
                                    await onRefresh();
                                  }}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  {t.courtCase.recordWaitDate}
                                </button>
                              )}
                              {hr.stay_status !== 'resumed_lower_court' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/api/court-cases/${activeCase.id}/higher-refs/${hr.id}`, {
                                      method: 'PATCH',
                                      body: { mark_resumed: true },
                                    });
                                    await onRefresh();
                                  }}
                                  className="rounded border border-emerald-700 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                >
                                  {t.courtCase.resumeLowerCourt}
                                </button>
                              )}
                            </div>
                          </div>

                          {waitReached && (
                            <div className="flex items-center gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-950">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                              {t.courtCase.waitLimitAlert}
                            </div>
                          )}
                          {hr.notes && <div className="text-[11px] text-slate-600">{hr.notes}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* NI Act, 1881 (Sec. 138 / 138A / 140 / 141) Cheque Dishonour Tracker */}
              {isNiActCase(activeCase) ? (
                <NiActTrackerPanel
                  lang={lang}
                  courtCase={activeCase}
                  clientPhone={
                    caseParties.find((p) => p.is_our_client === 1 && p.contact_number)?.contact_number ||
                    activeCase.assigned_contact
                  }
                  onOpenAi={onOpenAi}
                  onRefresh={onRefresh}
                />
              ) : (
                (activeCase.case_prefix === 'CR' ||
                  activeCase.court_level === 'cmm' ||
                  activeCase.court_level === 'sessions' ||
                  activeCase.court_level === 'metro_sessions') && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 px-4 py-2.5 text-xs text-amber-950">
                    <span>
                      {lang === 'bn'
                        ? 'এটি কি চেক ডিসঅনার (NI Act 138) মামলা?'
                        : 'Is this a cheque dishonour case under NI Act 1881 (Sec. 138)?'}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/court-cases/${activeCase.id}/ni-act`, {
                          method: 'PATCH',
                          body: { steps: { ...parseNiActSteps('{}'), dishonour_reason: 'Insufficient Funds' } },
                        });
                        await onRefresh();
                      }}
                      className="rounded-lg border border-amber-400 bg-white px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      {lang === 'bn' ? 'NI Act 138 ট্র্যাকার চালু করুন' : 'Enable NI Act 138 Tracker'}
                    </button>
                  </div>
                )
              )}

              {/* High Court Company Matter (AGM Condonation & RJSC Workflow) */}
              {(activeCase.case_prefix === 'Company Matter' || activeCase.court_level === 'high_court') && (() => {
                const steps = parseCompanyMatterSteps(activeCase.company_matter_steps_json);
                const saveCompanySteps = async (next: CompanyMatterSteps, syncAgm = false) => {
                  await apiRequest(`/api/court-cases/${activeCase.id}/company-matter`, {
                    method: 'PATCH',
                    body: { steps: next, sync_company_agm: syncAgm },
                  });
                  await onRefresh();
                };
                return (
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <Building2 className="h-4 w-4 text-blue-700" />
                        {t.courtCase.companyMatterTitle}
                      </h3>
                      {activeCase.company_id && steps.agm_held && steps.agm_held_date && (
                        <button
                          type="button"
                          onClick={() => saveCompanySteps(steps, true)}
                          className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                        >
                          Sync Held AGM ({formatDateDMY(steps.agm_held_date)}) to Company
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 p-2.5">
                        <span className="flex items-center gap-2 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={steps.petition_filed}
                            onChange={(e) => saveCompanySteps({ ...steps, petition_filed: e.target.checked })}
                          />
                          1. HCD Petition Filed
                        </span>
                        <input
                          type="date"
                          value={steps.petition_filed_date}
                          onChange={(e) => saveCompanySteps({ ...steps, petition_filed_date: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-mono-tabular"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 p-2.5">
                        <span className="flex items-center gap-2 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={steps.hcd_order_received}
                            onChange={(e) => saveCompanySteps({ ...steps, hcd_order_received: e.target.checked })}
                          />
                          2. HCD Condonation Order
                        </span>
                        <input
                          type="date"
                          value={steps.hcd_order_date}
                          onChange={(e) => saveCompanySteps({ ...steps, hcd_order_date: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-mono-tabular"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 p-2.5">
                        <span className="flex items-center gap-2 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={steps.agm_held}
                            onChange={(e) => saveCompanySteps({ ...steps, agm_held: e.target.checked }, e.target.checked)}
                          />
                          3. AGM Held per HCD Date
                        </span>
                        <input
                          type="date"
                          value={steps.agm_held_date}
                          onChange={(e) => saveCompanySteps({ ...steps, agm_held_date: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-mono-tabular"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 p-2.5">
                        <span className="flex items-center gap-2 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={steps.rjsc_submitted}
                            onChange={(e) => saveCompanySteps({ ...steps, rjsc_submitted: e.target.checked })}
                          />
                          4. RJSC Return Submitted
                        </span>
                        <input
                          type="date"
                          value={steps.rjsc_submitted_date}
                          onChange={(e) => saveCompanySteps({ ...steps, rjsc_submitted_date: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-mono-tabular"
                        />
                      </label>
                    </div>
                  </div>
                );
              })()}

              {/* Hearing Task Update & History */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <CalendarPlus className="h-4 w-4 text-blue-700" />
                    {t.courtCase.logHearing}
                  </h3>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={isBackfill}
                      onChange={(e) => setIsBackfill(e.target.checked)}
                    />
                    {t.courtCase.backfillHearing}
                  </label>
                </div>

                <form onSubmit={handleLogHearing} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Hearing Date *</label>
                    <input
                      type="date"
                      required
                      value={hearingDate}
                      onChange={(e) => setHearingDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      {t.courtCase.hearingUpdatePrompt} *
                    </label>
                    <input
                      type="text"
                      required
                      value={hearingUpdate}
                      onChange={(e) => setHearingUpdate(e.target.value)}
                      placeholder="e.g., Time petition allowed; order copy applied"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">Next Date (if known)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="date"
                        value={nextHearingDate}
                        onChange={(e) => setNextHearingDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-mono-tabular"
                      />
                      <button
                        type="submit"
                        className="shrink-0 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                      >
                        {t.common.save}
                      </button>
                    </div>
                  </div>
                </form>
                {hearingMsg && <p className="text-xs font-medium text-amber-800">{hearingMsg}</p>}

                {/* Hearing-to-Task Follow-up Suggestions */}
                {data.settings.showHearingSuggestions && followUpSuggestions.length > 0 && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-xs">
                    <div className="font-semibold text-blue-900 mb-1.5">{t.courtCase.followUpSuggestion}:</div>
                    <div className="flex flex-wrap gap-2">
                      {followUpSuggestions.map((sg, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => handleAddCaseTask(sg.category, sg.title, activeCase.next_hearing_date)}
                          className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-50"
                        >
                          + {sg.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-100 border-t border-slate-100">
                  {caseHearings.length === 0 ? (
                    <p className="py-3 text-xs text-slate-500">
                      {activeCase.case_year < 2027
                        ? 'No previous hearings recorded yet (Pre-2027 — add earlier dates anytime).'
                        : 'No hearings recorded yet.'}
                    </p>
                  ) : (
                    caseHearings.map((h) => (
                      <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                        <div>
                          <span className="font-mono-tabular font-semibold text-slate-900">
                            {formatDateDMY(h.hearing_date)}
                          </span>
                          <span className="mx-2 text-slate-300">·</span>
                          <span className="text-slate-800">{h.task_update}</span>
                          {h.is_backfilled ? <span className="ml-2 text-[11px] text-slate-400">(Backfilled)</span> : null}
                        </div>
                        <span className="font-mono-tabular text-slate-500">
                          Next: {h.next_hearing_date ? formatDateDMY(h.next_hearing_date) : 'Pending'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Ongoing Operational Case Tasks */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Scale className="h-4 w-4 text-emerald-700" />
                    {t.courtCase.ongoingTasks}
                  </h3>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddCaseTask(taskCategory, taskTitle, taskDue, taskAssignee, taskPhone);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-6">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        {t.courtCase.taskTypeLabel}
                      </label>
                      <select
                        value={taskType}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTaskType(val);
                          const matched = PRESET_CASE_TASK_TYPES.find((p) => p.value === val);
                          setTaskCategory(matched?.category || 'emergent');
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {PRESET_CASE_TASK_TYPES.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      {taskType === '__custom__' && (
                        <input
                          type="text"
                          required
                          value={customTaskType}
                          onChange={(e) => setCustomTaskType(e.target.value)}
                          placeholder="Type custom task type (e.g. Affidavit / Commission)"
                          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Task Details *
                      </label>
                      <input
                        type="text"
                        required
                        value={taskTitle}
                        onChange={(e) => setTaskTitle(e.target.value)}
                        placeholder="Action to complete..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        {t.courtCase.actionDeadline}
                      </label>
                      <input
                        type="date"
                        value={taskDue}
                        onChange={(e) => setTaskDue(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={taskAssignee}
                        onChange={(e) => setTaskAssignee(e.target.value)}
                        placeholder={t.common.responsiblePerson}
                        className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        value={taskPhone}
                        onChange={(e) => setTaskPhone(e.target.value)}
                        placeholder="Phone"
                        className="w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      />
                    </div>
                    <button
                      type="submit"
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      {t.courtCase.addCaseTask}
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-slate-100">
                  {caseTasks.length === 0 ? (
                    <p className="py-3 text-xs text-slate-500">No ongoing case tasks added yet.</p>
                  ) : (
                    caseTasks.map((tk) => (
                      <div key={tk.id} className="py-2.5 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                {tk.task_type || tk.category.replace('_', ' ')}
                              </span>
                              <span className="font-semibold text-slate-800">{tk.title}</span>
                              {tk.task_origin === 'urgent_order' && (
                                <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  {t.courtCase.urgentOrderBadge}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                              <span>
                                {t.common.responsiblePerson}:{' '}
                                <strong className="text-slate-700">{tk.assigned_to || 'Unassigned'}</strong>
                                {tk.contact_number ? ` (${tk.contact_number})` : ''}
                              </span>
                              <span className="text-slate-300">·</span>
                              <label className="inline-flex items-center gap-1">
                                <span>{t.courtCase.actionDeadline} ({formatDateDMY(tk.due_date)}):</span>
                                <input
                                  type="date"
                                  value={tk.due_date || ''}
                                  onChange={(e) => handleUpdateTaskDueDate(tk, e.target.value)}
                                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-mono-tabular text-slate-800"
                                />
                              </label>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (reassignTaskId === tk.id) {
                                  setReassignTaskId(null);
                                } else {
                                  setReassignTaskId(tk.id);
                                  setReassignTaskName(tk.assigned_to || '');
                                  setReassignTaskPhone(tk.contact_number || '');
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <UserCheck className="h-3 w-3 text-emerald-700" />
                              {t.common.handoverReassign}
                            </button>
                            {tk.category === 'certified_copy' ? (
                              <>
                                {(['pending', 'applied', 'collected'] as const).map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() => handleTaskStatusStep(tk, st)}
                                    className={`rounded border px-2 py-1 text-[11px] font-medium ${
                                      tk.status === st
                                        ? 'border-blue-700 bg-blue-50 text-blue-800'
                                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                    }`}
                                  >
                                    {st}
                                  </button>
                                ))}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  handleTaskStatusStep(tk, tk.status === 'done' ? 'pending' : 'done')
                                }
                                className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                                  tk.status === 'done'
                                    ? 'border-emerald-700 bg-emerald-50 text-emerald-800'
                                    : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {tk.status === 'done' ? 'Done' : 'Mark Done'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onRequirePassword('delete', `Delete case task "${tk.title}"`, async (password) => {
                                  await apiRequest(`/api/court-cases/${activeCase.id}/tasks/${tk.id}`, {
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
                        </div>
                        {reassignTaskId === tk.id && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              await apiRequest(`/api/court-cases/${activeCase.id}/tasks/${tk.id}`, {
                                method: 'PATCH',
                                body: { assigned_to: reassignTaskName, contact_number: reassignTaskPhone },
                              });
                              setReassignTaskId(null);
                              await onRefresh();
                            }}
                            className="flex flex-wrap items-center gap-2 rounded border border-emerald-200 bg-emerald-50/40 p-2 text-xs"
                          >
                            <span className="font-semibold text-slate-700">{t.common.handoverReassign}:</span>
                            <input
                              type="text"
                              required
                              value={reassignTaskName}
                              onChange={(e) => setReassignTaskName(e.target.value)}
                              placeholder="Person name"
                              className="flex-1 min-w-[130px] rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            />
                            <input
                              type="text"
                              value={reassignTaskPhone}
                              onChange={(e) => setReassignTaskPhone(e.target.value)}
                              placeholder="Phone"
                              className="w-32 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular"
                            />
                            <button type="submit" className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white">
                              {t.common.save}
                            </button>
                          </form>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Case Documents (Order, RG, Petition, Exhibits, Hearing Certified Copy) */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <FileText className="h-4 w-4 text-slate-600" />
                    Case Documents (Order, RG, Petitions, Exhibits, Certified Copies)
                  </h3>
                  <button
                    type="button"
                    onClick={() => onOpenUpload('court_case', activeCase.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileUp className="h-3.5 w-3.5" /> {t.documents.uploadDoc}
                  </button>
                </div>

                {caseDocs.length === 0 ? (
                  <p className="py-3 text-xs text-slate-500">No scanned documents uploaded for this case yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {caseDocs.map((d) => (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                        <div>
                          <div className="font-medium text-slate-900">{d.formatted_filename}</div>
                          <div className="text-[11px] text-slate-500">
                            {d.doc_category} · {d.paper_target} · {formatBytes(d.optimized_size_bytes)}
                            {d.fallback_used ? ' (Safe Fallback)' : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={`/api/documents/${d.id}/download`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-blue-700 hover:underline"
                          >
                            Open / Download
                          </a>
                          <button
                            type="button"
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
                      </div>
                    ))}
                  </div>
                )}
              </div>
        </div>
      )}
    </div>
  );
};
