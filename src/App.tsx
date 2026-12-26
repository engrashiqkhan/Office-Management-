import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarCheck,
  FileText,
  FolderKanban,
  Languages,
  LayoutDashboard,
  Lock,
  Mail,
  MessageCircle,
  Scale,
  Search,
  Settings,
  Sparkles,
  Sun,
  Unlock,
  Zap,
} from 'lucide-react';
import { AiAssistantDrawer, type AiDraftSeed } from './components/AiAssistantDrawer';
import { Client360Drawer } from './components/Client360Drawer';
import { DocumentUploadModal } from './components/DocumentUploadModal';
import { EmailComposeModal, type EmailReplyContext } from './components/EmailComposeModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { PasswordModal } from './components/PasswordModal';
import { CourtCaseEntryModal, InstantWorkModal, ProjectEntryModal } from './components/QuickEntryModals';
import { WhatsAppQuickModal } from './components/WhatsAppQuickModal';
import { useT } from './i18n/translations';
import { apiRequest, clearInMemoryUnlockToken, hasActiveUnlockToken } from './lib/api';
import {
  getGmailSessionState,
  signInWithGmailOAuth,
  subscribeGmailSession,
  type GmailSessionState,
} from './lib/googleAuth';
import { isSolarCategory } from './lib/projectCategories';
import type {
  BootstrapPayload,
  Company,
  CourtCase,
  CourtCaseParty,
  DocumentRecord,
  InstantLinkType,
  Language,
  LifecycleStage,
} from './types/office';
import { ComplianceView } from './views/ComplianceView';
import { CourtCasesView } from './views/CourtCasesView';
import { DashboardOverview } from './views/DashboardOverview';
import { DayCloseView } from './views/DayCloseView';
import { DocumentsAndAuditView } from './views/DocumentsAndAuditView';
import { GmailWorkspaceView } from './views/GmailWorkspaceView';
import { InstantWorkView } from './views/InstantWorkView';
import { ProjectsView } from './views/ProjectsView';
import { SettingsView, type SettingsSubTab } from './views/SettingsView';
import { SolarDashboardView } from './views/SolarDashboardView';

type NavSection =
  | 'overview'
  | 'solar'
  | 'court_cases'
  | 'projects'
  | 'instant_work'
  | 'compliance'
  | 'gmail'
  | 'day_close'
  | 'documents'
  | 'settings';

export default function App() {
  const [lang, setLang] = useState<Language>('en');
  const t = useT(lang);

  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [section, setSection] = useState<NavSection>('overview');
  const [unlocked, setUnlocked] = useState(false);

  // Selection & Sub-Menu states
  const [selectedCaseId, setSelectedCaseId] = useState<number | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [caseStageSubFilter, setCaseStageSubFilter] = useState<'all' | LifecycleStage>('all');
  const [projectStageSubFilter, setProjectStageSubFilter] = useState<'all' | LifecycleStage>('all');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('general');
  const [client360Company, setClient360Company] = useState<Company | null>(null);
  const appliedDefaultLangRef = useRef(false);

  // Modals
  const [searchOpen, setSearchOpen] = useState(false);
  const [instantModalOpen, setInstantModalOpen] = useState(false);
  const [instantDefaultLink, setInstantDefaultLink] = useState<{ type: InstantLinkType; id: number | null }>({
    type: 'general',
    id: null,
  });
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectDefaultCategory, setProjectDefaultCategory] = useState<string>('General Project');
  const [caseModalOpen, setCaseModalOpen] = useState(false);
  const [caseCloneSeed, setCaseCloneSeed] = useState<{
    courtCase: CourtCase;
    parties: CourtCaseParty[];
  } | null>(null);
  const [whatsAppModalOpen, setWhatsAppModalOpen] = useState(false);
  const [uploadConfig, setUploadConfig] = useState<{
    open: boolean;
    entityType: DocumentRecord['entity_type'];
    entityId: number;
    defaultCategory?: string;
  }>({ open: false, entityType: 'general', entityId: 0 });
  const [gmailInitErr, setGmailInitErr] = useState('');
  const [gmailSession, setGmailSession] = useState<GmailSessionState>(() => getGmailSessionState());
  const [emailModal, setEmailModal] = useState<{
    open: boolean;
    to: string;
    cc: string;
    subject: string;
    body: string;
    defaultAiPrompt: string;
    replyContext: EmailReplyContext | null;
    documents: DocumentRecord[];
    selectedDocIds?: number[];
    reportUrl: { url: string; filename: string; mimeType: string } | null;
  }>({
    open: false,
    to: '',
    cc: '',
    subject: '',
    body: '',
    defaultAiPrompt: '',
    replyContext: null,
    documents: [],
    selectedDocIds: [],
    reportUrl: null,
  });
  const [aiDrawer, setAiDrawer] = useState<{ open: boolean; seed: AiDraftSeed | null }>({
    open: false,
    seed: null,
  });

  const [passwordModal, setPasswordModal] = useState<{
    open: boolean;
    mode: 'verify' | 'delete';
    description: string;
    onVerified: (password: string) => Promise<void>;
  }>({
    open: false,
    mode: 'verify',
    description: '',
    onVerified: async () => {},
  });

  // First-run Master Password Setup & Auto-Restore state
  const [setupPass1, setSetupPass1] = useState('');
  const [setupPass2, setSetupPass2] = useState('');
  const [setupErr, setSetupErr] = useState('');
  const [restoreFolderInput, setRestoreFolderInput] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState('');
  const [restoreErr, setRestoreErr] = useState('');

  const refreshData = useCallback(async () => {
    try {
      const payload = await apiRequest<BootstrapPayload>('/api/bootstrap');
      setData(payload);
      if (!appliedDefaultLangRef.current && payload.settings?.languageDefault) {
        setLang(payload.settings.languageDefault);
        appliedDefaultLangRef.current = true;
      }
      setUnlocked(hasActiveUnlockToken());
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to connect to Office Management server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshData();
    return subscribeGmailSession(() => {
      setGmailSession(getGmailSessionState());
    });
  }, [refreshData]);

  // Ctrl+K shortcut for Global Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Update HTML title cleanly per language
  useEffect(() => {
    document.title = t.appName;
  }, [t.appName]);

  const openEmailModal = useCallback(
    (opts: {
      to?: string;
      cc?: string;
      subject: string;
      body: string;
      defaultAiPrompt?: string;
      replyContext?: EmailReplyContext | null;
      documents?: DocumentRecord[];
      selectedDocIds?: number[];
      reportUrl?: { url: string; filename: string; mimeType: string } | null;
    }) => {
      setEmailModal({
        open: true,
        to: opts.to || '',
        cc: opts.cc || '',
        subject: opts.subject,
        body: opts.body,
        defaultAiPrompt: opts.defaultAiPrompt || '',
        replyContext: opts.replyContext || null,
        documents: opts.documents || [],
        selectedDocIds: opts.selectedDocIds,
        reportUrl: opts.reportUrl || null,
      });
    },
    []
  );

  const openAiDrawer = useCallback((seed: AiDraftSeed) => {
    setAiDrawer({ open: true, seed });
  }, []);

  const requirePassword = (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => {
    setPasswordModal({
      open: true,
      mode,
      description,
      onVerified: async (password) => {
        await action(password);
        setUnlocked(hasActiveUnlockToken());
      },
    });
  };

  const handleInitialPasswordSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupErr('');
    if (setupPass1.trim().length < 4) {
      setSetupErr(t.auth.passwordTooShort);
      return;
    }
    if (setupPass1 !== setupPass2) {
      setSetupErr(t.auth.passwordMismatch);
      return;
    }
    try {
      await apiRequest('/api/auth/setup', {
        method: 'POST',
        body: { password: setupPass1 },
      });
      setSetupPass1('');
      setSetupPass2('');
      await refreshData();
    } catch (err) {
      setSetupErr(err instanceof Error ? err.message : 'Setup failed');
    }
  };

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    subItems?: Array<{ key: string; label: string; active: boolean; onSelect: () => void }>;
  }> = [
    { id: 'overview', label: t.nav.overview, icon: LayoutDashboard },
    { id: 'solar', label: lang === 'bn' ? 'সোলার ড্যাশবোর্ড' : 'Solar Dashboard', icon: Sun },
    {
      id: 'court_cases',
      label: t.nav.courtCases,
      icon: Scale,
      subItems: [
        {
          key: 'all',
          label: t.common.all,
          active: section === 'court_cases' && caseStageSubFilter === 'all',
          onSelect: () => {
            setCaseStageSubFilter('all');
            setSection('court_cases');
          },
        },
        {
          key: 'upcoming',
          label: t.lifecycle.upcoming,
          active: section === 'court_cases' && caseStageSubFilter === 'upcoming',
          onSelect: () => {
            setCaseStageSubFilter('upcoming');
            setSection('court_cases');
          },
        },
        {
          key: 'in_progress',
          label: t.lifecycle.in_progress,
          active: section === 'court_cases' && caseStageSubFilter === 'in_progress',
          onSelect: () => {
            setCaseStageSubFilter('in_progress');
            setSection('court_cases');
          },
        },
        {
          key: 'completed',
          label: t.lifecycle.completed,
          active: section === 'court_cases' && caseStageSubFilter === 'completed',
          onSelect: () => {
            setCaseStageSubFilter('completed');
            setSection('court_cases');
          },
        },
        {
          key: 'closed',
          label: t.lifecycle.closed,
          active: section === 'court_cases' && caseStageSubFilter === 'closed',
          onSelect: () => {
            setCaseStageSubFilter('closed');
            setSection('court_cases');
          },
        },
      ],
    },
    {
      id: 'projects',
      label: t.nav.projects,
      icon: FolderKanban,
      subItems: [
        {
          key: 'all',
          label: t.common.all,
          active: section === 'projects' && projectStageSubFilter === 'all',
          onSelect: () => {
            setProjectStageSubFilter('all');
            setSection('projects');
          },
        },
        {
          key: 'upcoming',
          label: t.lifecycle.upcoming,
          active: section === 'projects' && projectStageSubFilter === 'upcoming',
          onSelect: () => {
            setProjectStageSubFilter('upcoming');
            setSection('projects');
          },
        },
        {
          key: 'in_progress',
          label: t.lifecycle.in_progress,
          active: section === 'projects' && projectStageSubFilter === 'in_progress',
          onSelect: () => {
            setProjectStageSubFilter('in_progress');
            setSection('projects');
          },
        },
        {
          key: 'completed',
          label: t.lifecycle.completed,
          active: section === 'projects' && projectStageSubFilter === 'completed',
          onSelect: () => {
            setProjectStageSubFilter('completed');
            setSection('projects');
          },
        },
        {
          key: 'closed',
          label: t.lifecycle.closed,
          active: section === 'projects' && projectStageSubFilter === 'closed',
          onSelect: () => {
            setProjectStageSubFilter('closed');
            setSection('projects');
          },
        },
      ],
    },
    { id: 'instant_work', label: t.nav.instantWork, icon: Zap },
    { id: 'compliance', label: t.nav.compliance, icon: Building2 },
    { id: 'gmail', label: t.nav.gmail, icon: Mail },
    { id: 'day_close', label: t.nav.dayClose, icon: CalendarCheck },
    { id: 'documents', label: t.nav.documents, icon: FileText },
    {
      id: 'settings',
      label: t.nav.settings,
      icon: Settings,
      subItems: [
        {
          key: 'general',
          label: t.settings.subMenus.general,
          active: section === 'settings' && settingsSubTab === 'general',
          onSelect: () => {
            setSettingsSubTab('general');
            setSection('settings');
          },
        },
        {
          key: 'reports',
          label: t.settings.subMenus.reports,
          active: section === 'settings' && settingsSubTab === 'reports',
          onSelect: () => {
            setSettingsSubTab('reports');
            setSection('settings');
          },
        },
        {
          key: 'drive_pdf',
          label: t.settings.subMenus.drivePdf,
          active: section === 'settings' && settingsSubTab === 'drive_pdf',
          onSelect: () => {
            setSettingsSubTab('drive_pdf');
            setSection('settings');
          },
        },
        {
          key: 'mobile_security',
          label: t.settings.subMenus.mobileSecurity,
          active: section === 'settings' && settingsSubTab === 'mobile_security',
          onSelect: () => {
            setSettingsSubTab('mobile_security');
            setSection('settings');
          },
        },
        {
          key: 'holidays',
          label: t.settings.subMenus.holidays,
          active: section === 'settings' && settingsSubTab === 'holidays',
          onSelect: () => {
            setSettingsSubTab('holidays');
            setSection('settings');
          },
        },
        {
          key: 'legal_dictionary',
          label: t.settings.subMenus.legalDictionary,
          active: section === 'settings' && settingsSubTab === 'legal_dictionary',
          onSelect: () => {
            setSettingsSubTab('legal_dictionary');
            setSection('settings');
          },
        },
        {
          key: 'about',
          label: t.settings.subMenus.about,
          active: section === 'settings' && settingsSubTab === 'about',
          onSelect: () => {
            setSettingsSubTab('about');
            setSection('settings');
          },
        },
      ],
    },
  ];

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading Office Management...
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 text-center">
          <h2 className="text-base font-semibold text-red-700">Connection Error</h2>
          <p className="mt-2 text-xs text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={refreshData}
            className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // First-Run Master Password Setup Gate
  if (!data.auth.configured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-lg font-semibold text-slate-900">{t.appName}</h1>
            </div>
            <button
              type="button"
              onClick={() => setLang(lang === 'en' ? 'bn' : 'en')}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              {lang === 'en' ? 'বাংলা' : 'EN'}
            </button>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h2 className="text-sm font-semibold text-slate-900">{t.auth.setupTitle}</h2>
            <p className="mt-1 text-xs text-slate-600">{t.auth.setupSubtitle}</p>
          </div>

          <form onSubmit={handleInitialPasswordSetup} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.auth.newPassword}</label>
              <input
                type="password"
                required
                value={setupPass1}
                onChange={(e) => setSetupPass1(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">{t.auth.confirmPassword}</label>
              <input
                type="password"
                required
                value={setupPass2}
                onChange={(e) => setSetupPass2(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {setupErr && <p className="text-xs font-medium text-red-600">{setupErr}</p>}
            <button
              type="submit"
              className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800"
            >
              {t.auth.savePassword}
            </button>
          </form>

          <div className="border-t border-slate-200 pt-4 space-y-2.5">
            <div>
              <h3 className="text-xs font-semibold text-emerald-900">
                {lang === 'bn'
                  ? 'আগের ডাটা আছে? Google Drive Management ফোল্ডার থেকে লোড করুন'
                  : 'Returning / New PC? Restore from Google Drive Management Folder'}
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-600">
                {lang === 'bn'
                  ? 'উইন্ডোজ রিইনস্টল বা নতুন ল্যাপটপে শুধু আপনার সিঙ্ক করা Management ফোল্ডার দেখিয়ে দিন — সব মামলা, প্রজেক্ট, ফাইল ও পুরাতন পাসওয়ার্ড অটো চলে আসবে।'
                  : 'Point to your synced D:\\...\\Management folder and every case, project, client, document & your existing Master Password will load automatically.'}
              </p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={restoreFolderInput}
                onChange={(e) => setRestoreFolderInput(e.target.value)}
                placeholder="D:\Office\Management"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
              />
              {window.desktopAPI?.isDesktop && (
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.desktopAPI!.pickManagementFolder();
                    if (!picked.canceled && picked.path) {
                      setRestoreFolderInput(picked.path);
                      setRestoreErr('');
                    }
                  }}
                  className="shrink-0 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Browse
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={restoreBusy || !restoreFolderInput.trim()}
              onClick={async () => {
                setRestoreBusy(true);
                setRestoreErr('');
                setRestoreMsg('');
                try {
                  const res = await apiRequest<{
                    ok: boolean;
                    workspaceDir: string;
                    counts: { companies: number; courtCases: number; projects: number; documents: number };
                  }>('/api/system/auto-restore-from-folder', {
                    method: 'POST',
                    body: { folderPath: restoreFolderInput.trim() },
                  });
                  if (window.desktopAPI?.isDesktop && res.workspaceDir) {
                    await window.desktopAPI.saveWorkspaceDir(res.workspaceDir);
                  }
                  setRestoreMsg(
                    `Loaded ${res.counts.courtCases} cases, ${res.counts.projects} projects, ${res.counts.companies} companies.`
                  );
                  await refreshData();
                } catch (err) {
                  setRestoreErr(err instanceof Error ? err.message : 'Restore failed');
                } finally {
                  setRestoreBusy(false);
                }
              }}
              className="w-full rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              {restoreBusy
                ? 'Loading backup...'
                : lang === 'bn'
                  ? 'সব ডাটা অটো লোড করুন'
                  : 'Load All Data from Backup Folder'}
            </button>
            {restoreMsg && <p className="text-xs font-medium text-emerald-700">{restoreMsg}</p>}
            {restoreErr && <p className="text-xs font-medium text-red-600">{restoreErr}</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {/* Top Bar + Horizontal Navigation Bar (No Left Sidebar Squeeze) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-[1720px] items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
          <button
            type="button"
            onClick={() => setSection('overview')}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {t.appName}
          </button>

          <div className="flex flex-1 items-center justify-center max-w-lg">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs text-slate-500 hover:border-slate-300"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{t.searchPlaceholder}</span>
              </span>
              <kbd className="hidden sm:inline-block rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono-tabular text-[10px] text-slate-400 shrink-0">
                Ctrl+K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAiDrawer({ open: true, seed: { tab: 'brief' } })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-700" />
              <span className="hidden md:inline">AI Studio</span>
            </button>

            <button
              type="button"
              onClick={() => setWhatsAppModalOpen(true)}
              title="Open Quick WhatsApp Message Hub"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5 text-emerald-700" />
              <span className="hidden sm:inline">WhatsApp</span>
            </button>

            {gmailSession.hasGmailToken ? (
              <button
                type="button"
                onClick={() => setSection('gmail')}
                title={`Open Gmail Inbox (${gmailSession.email})`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap max-w-[190px]"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate hidden sm:inline">{gmailSession.email || 'Gmail Inbox'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setGmailInitErr('');
                  signInWithGmailOAuth()
                    .then(() => setSection('gmail'))
                    .catch((err) => {
                      setGmailInitErr(err instanceof Error ? err.message : 'Google Sign-In failed');
                      setSettingsSubTab('mobile_security');
                      setSection('settings');
                    });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Mail className="h-3.5 w-3.5 text-blue-700" />
                <span className="hidden sm:inline">Connect Gmail</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setLang(lang === 'en' ? 'bn' : 'en')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Languages className="h-3.5 w-3.5 text-blue-700" />
              {lang === 'en' ? 'বাংলা' : 'EN'}
            </button>

            {unlocked ? (
              <button
                type="button"
                onClick={() => {
                  clearInMemoryUnlockToken();
                  setUnlocked(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 whitespace-nowrap"
              >
                <Unlock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.unlockedSession}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  requirePassword('verify', 'Unlock protected edits for 10 minutes', async () => {
                    setUnlocked(true);
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t.unlockSession}</span>
              </button>
            )}
          </div>
        </div>

        {/* Horizontal Top Menu Bar */}
        <nav
          aria-label="Primary Navigation"
          className="border-t border-slate-100 bg-slate-50/70"
        >
          <div className="mx-auto flex w-full max-w-[1720px] items-center gap-1 overflow-x-auto px-4 lg:px-6">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (active) {
                      if (item.id === 'court_cases') setSelectedCaseId(null);
                      if (item.id === 'projects' || item.id === 'solar') setSelectedProjectId(null);
                    }
                    setSection(item.id);
                  }}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-blue-700 bg-white font-semibold text-blue-800'
                      : 'border-transparent font-medium text-slate-600 hover:bg-white/70 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      <div className="flex flex-1 flex-col">
        {/* Main Full-Width Content Viewport */}
        <main className="flex-1 px-4 py-4 pb-24 lg:px-6 lg:py-5 lg:pb-8">
          <div className="mx-auto w-full max-w-[1720px]">
            <ErrorBoundary
              key={section}
              scopeLabel={navItems.find((n) => n.id === section)?.label || 'Workspace View'}
              onReset={() => setSection('overview')}
            >
            {section === 'overview' && (
              <DashboardOverview
                lang={lang}
                data={data}
                onQuickInstant={() => {
                  setInstantDefaultLink({ type: 'general', id: null });
                  setInstantModalOpen(true);
                }}
                onQuickProject={() => {
                  setProjectDefaultCategory('General Project');
                  setProjectModalOpen(true);
                }}
                onQuickClientComplianceProject={() => {
                  setProjectDefaultCategory('Compliance (Client)');
                  setProjectModalOpen(true);
                }}
                onQuickCourtCase={() => {
                  setCaseCloneSeed(null);
                  setCaseModalOpen(true);
                }}
                onOpenCase={(id) => {
                  setSelectedCaseId(id);
                  setSection('court_cases');
                }}
                onOpenProject={(id) => {
                  const found = data.projects.find((p) => p.id === id);
                  setSelectedProjectId(id);
                  if (found && isSolarCategory(found.category)) {
                    setSection('solar');
                  } else {
                    setSection('projects');
                  }
                }}
                onOpenCompany={(id) => {
                  const found = data.companies.find((c) => c.id === id) || null;
                  if (found) setClient360Company(found);
                }}
                onOpenDayClose={() => setSection('day_close')}
                onOpenSolarDashboard={() => setSection('solar')}
                onOpenWhatsApp={() => setWhatsAppModalOpen(true)}
                onOpenEmail={openEmailModal}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'solar' && (
              <SolarDashboardView
                lang={lang}
                data={data}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onOpenNewSolarProject={() => {
                  setProjectDefaultCategory('Solar Project');
                  setProjectModalOpen(true);
                }}
                onOpenProjectInProjects={(id) => {
                  setSelectedProjectId(id);
                  setSection('projects');
                }}
                onOpenUpload={(entityType, entityId, defaultCategory) =>
                  setUploadConfig({ open: true, entityType, entityId, defaultCategory })
                }
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'court_cases' && (
              <CourtCasesView
                lang={lang}
                data={data}
                selectedCaseId={selectedCaseId}
                stageFilterFromNav={caseStageSubFilter}
                onChangeStageFilter={setCaseStageSubFilter}
                onSelectCase={setSelectedCaseId}
                onOpenNewCase={() => {
                  setCaseCloneSeed(null);
                  setCaseModalOpen(true);
                }}
                onDuplicateCase={(courtCase, parties) => {
                  setCaseCloneSeed({ courtCase, parties });
                  setCaseModalOpen(true);
                }}
                onOpenUpload={(entityType, entityId) => setUploadConfig({ open: true, entityType, entityId })}
                onOpenEmail={openEmailModal}
                onOpenAi={openAiDrawer}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'projects' && (
              <ProjectsView
                lang={lang}
                data={data}
                selectedProjectId={selectedProjectId}
                stageFilterFromNav={projectStageSubFilter}
                onChangeStageFilter={setProjectStageSubFilter}
                onSelectProject={setSelectedProjectId}
                onOpenNewProject={() => {
                  setProjectDefaultCategory('General Project');
                  setProjectModalOpen(true);
                }}
                onOpenUpload={(entityType, entityId, defaultCategory) =>
                  setUploadConfig({ open: true, entityType, entityId, defaultCategory })
                }
                onOpenEmail={openEmailModal}
                onOpenAi={openAiDrawer}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'instant_work' && (
              <InstantWorkView
                lang={lang}
                data={data}
                onOpenNewInstant={() => {
                  setInstantDefaultLink({ type: 'general', id: null });
                  setInstantModalOpen(true);
                }}
                onOpenCase={(id) => {
                  setSelectedCaseId(id);
                  setSection('court_cases');
                }}
                onOpenProject={(id) => {
                  setSelectedProjectId(id);
                  setSection('projects');
                }}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'compliance' && (
              <ComplianceView
                lang={lang}
                data={data}
                onOpenClient360={setClient360Company}
                onOpenUpload={(entityType, entityId, defaultCategory) =>
                  setUploadConfig({ open: true, entityType, entityId, defaultCategory })
                }
                onOpenEmail={openEmailModal}
                onOpenAi={openAiDrawer}
                onOpenNewClientComplianceProject={() => {
                  setProjectDefaultCategory('Compliance (Client)');
                  setProjectModalOpen(true);
                }}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'gmail' && (
              <GmailWorkspaceView lang={lang} data={data} onOpenCompose={openEmailModal} />
            )}

            {section === 'day_close' && (
              <DayCloseView lang={lang} data={data} onOpenEmail={openEmailModal} onRefresh={refreshData} />
            )}

            {section === 'documents' && (
              <DocumentsAndAuditView
                lang={lang}
                data={data}
                onOpenUpload={() => setUploadConfig({ open: true, entityType: 'general', entityId: 0 })}
                onOpenEmail={openEmailModal}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}

            {section === 'settings' && (
              <SettingsView
                lang={lang}
                data={data}
                activeSubTab={settingsSubTab}
                onChangeSubTab={setSettingsSubTab}
                initialGmailError={gmailInitErr}
                onClearGmailError={() => setGmailInitErr('')}
                onRequirePassword={requirePassword}
                onRefresh={refreshData}
              />
            )}
            </ErrorBoundary>
          </div>

          {/* Clean Footer */}
          <footer className="mx-auto mt-10 w-full max-w-[1720px] border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
            <span>{t.appName}</span>
          </footer>
        </main>
      </div>

      {/* Mobile Compact Bottom Navigation (<=15% sticky height cap) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white px-1 py-1 lg:hidden">
        {navItems.slice(0, 5).map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[10px] font-medium ${
                active ? 'text-blue-700 font-semibold' : 'text-slate-600'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-[64px]">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() =>
            setSection(
              section === 'gmail'
                ? 'day_close'
                : section === 'day_close'
                  ? 'documents'
                  : section === 'documents'
                    ? 'settings'
                    : 'gmail'
            )
          }
          className={`flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[10px] font-medium ${
            section === 'gmail' || section === 'day_close' || section === 'documents' || section === 'settings'
              ? 'text-blue-700 font-semibold'
              : 'text-slate-600'
          }`}
        >
          <Settings className="h-4 w-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Modals & Drawers */}
      <GlobalSearchModal
        lang={lang}
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectCase={(id) => {
          setSelectedCaseId(id);
          setSection('court_cases');
        }}
        onSelectProject={(id) => {
          setSelectedProjectId(id);
          setSection('projects');
        }}
        onSelectCompany={(id) => {
          const co = data.companies.find((c) => c.id === id) || null;
          if (co) setClient360Company(co);
        }}
        onOpenDocuments={() => setSection('documents')}
        onOpenInstant={() => setSection('instant_work')}
      />

      <InstantWorkModal
        lang={lang}
        open={instantModalOpen}
        defaultPriority={data.settings.defaultPriority}
        defaultLink={instantDefaultLink}
        courtCases={data.courtCases}
        projects={data.projects}
        projectSites={data.projectSites}
        excludeSaturday={data.settings.excludeSaturday}
        holidays={data.holidays}
        onClose={() => setInstantModalOpen(false)}
        onSaved={refreshData}
      />

      <ProjectEntryModal
        lang={lang}
        open={projectModalOpen}
        defaultPriority={data.settings.defaultPriority}
        defaultCategory={projectDefaultCategory}
        companies={data.companies}
        existingProjects={data.projects}
        excludeSaturday={data.settings.excludeSaturday}
        holidays={data.holidays}
        onClose={() => setProjectModalOpen(false)}
        onSaved={refreshData}
      />

      <CourtCaseEntryModal
        lang={lang}
        open={caseModalOpen}
        companies={data.companies}
        courtCases={data.courtCases}
        legalSuggestions={data.legalSuggestions || []}
        cloneFrom={caseCloneSeed}
        excludeSaturday={data.settings.excludeSaturday}
        holidays={data.holidays}
        onClose={() => {
          setCaseModalOpen(false);
          setCaseCloneSeed(null);
        }}
        onSaved={refreshData}
      />

      <DocumentUploadModal
        lang={lang}
        open={uploadConfig.open}
        settings={data.settings}
        defaultEntityType={uploadConfig.entityType}
        defaultEntityId={uploadConfig.entityId}
        defaultCategory={uploadConfig.defaultCategory}
        projects={data.projects}
        sites={data.projectSites}
        courtCases={data.courtCases}
        companies={data.companies}
        existingDocuments={data.documents}
        documentSuggestions={data.documentSuggestions}
        onClose={() => setUploadConfig((prev) => ({ ...prev, open: false }))}
        onUploaded={refreshData}
      />

      <Client360Drawer
        lang={lang}
        company={client360Company}
        projects={data.projects}
        courtCases={data.courtCases}
        documents={data.documents}
        onClose={() => setClient360Company(null)}
        onOpenProject={(id) => {
          setSelectedProjectId(id);
          setSection('projects');
        }}
        onOpenCase={(id) => {
          setSelectedCaseId(id);
          setSection('court_cases');
        }}
      />

      <EmailComposeModal
        open={emailModal.open}
        onClose={() => setEmailModal((prev) => ({ ...prev, open: false }))}
        defaultTo={emailModal.to}
        defaultCc={emailModal.cc}
        defaultSubject={emailModal.subject}
        defaultBody={emailModal.body}
        defaultAiPrompt={emailModal.defaultAiPrompt}
        replyContext={emailModal.replyContext}
        availableDocuments={emailModal.documents}
        defaultSelectedDocIds={emailModal.selectedDocIds}
        defaultReportUrl={emailModal.reportUrl}
      />

      <AiAssistantDrawer
        open={aiDrawer.open}
        onClose={() => setAiDrawer((prev) => ({ ...prev, open: false }))}
        seed={aiDrawer.seed}
        documents={data.documents}
        companies={data.companies}
        courtCases={data.courtCases}
        projects={data.projects}
        onSaved={refreshData}
        onOpenCase={(id) => {
          setSelectedCaseId(id);
          setSection('court_cases');
        }}
        onOpenProject={(id) => {
          setSelectedProjectId(id);
          setSection('projects');
        }}
        onOpenCompany={(id) => {
          const found = data.companies.find((c) => c.id === id) || null;
          if (found) setClient360Company(found);
        }}
        onOpenEmailCompose={(payload) => {
          setAiDrawer((prev) => ({ ...prev, open: false }));
          openEmailModal(payload);
        }}
      />

      <WhatsAppQuickModal
        open={whatsAppModalOpen}
        lang={lang}
        data={data}
        onClose={() => setWhatsAppModalOpen(false)}
        onOpenDayClose={() => setSection('day_close')}
      />

      <PasswordModal
        lang={lang}
        open={passwordModal.open}
        mode={passwordModal.mode}
        actionDescription={passwordModal.description}
        onClose={() => setPasswordModal((prev) => ({ ...prev, open: false }))}
        onVerified={passwordModal.onVerified}
      />
    </div>
  );
}
