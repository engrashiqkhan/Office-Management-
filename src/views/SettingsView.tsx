import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  DatabaseBackup,
  FileSpreadsheet,
  FolderOpen,
  FolderSearch,
  FolderSync,
  HardDriveDownload,
  Info,
  KeyRound,
  Laptop,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateDMY } from '../lib/dateUtils';
import { AppUpdatePanel } from '../components/AppUpdatePanel';
import {
  getGmailSessionState,
  signInWithGmailOAuth,
  signOutGmailOAuth,
  subscribeGmailSession,
  type GmailSessionState,
} from '../lib/googleAuth';
import { useT } from '../i18n/translations';
import type {
  AppSettings,
  BootstrapPayload,
  Language,
  LegalSuggestion,
  LegalSuggestionKind,
  OptimizationMode,
  PaperTarget,
  Priority,
} from '../types/office';

export type SettingsSubTab =
  | 'general'
  | 'reports'
  | 'drive_pdf'
  | 'mobile_security'
  | 'holidays'
  | 'legal_dictionary'
  | 'about';

interface NetworkInfo {
  port: number;
  laptopOnly?: boolean;
  settings: AppSettings;
}

interface SnapshotItem {
  filename: string;
  fullPath: string;
  sizeBytes: number;
  modifiedAt: string;
  kind: 'sqlite' | 'json' | 'manifest';
}

interface SnapshotsPayload {
  workspaceDir: string;
  snapshots: SnapshotItem[];
  documentHealth: {
    totalDocs: number;
    presentOnDisk: number;
    missingFiles: Array<{ id: number; formatted_filename: string; relative_path: string }>;
  };
  aiConfigured: boolean;
}

interface SettingsViewProps {
  lang: Language;
  data: BootstrapPayload;
  activeSubTab?: SettingsSubTab;
  onChangeSubTab?: (tab: SettingsSubTab) => void;
  initialGmailError?: string;
  onClearGmailError?: () => void;
  onRequirePassword: (
    mode: 'verify' | 'delete',
    description: string,
    action: (password: string) => Promise<void>
  ) => void;
  onOpenDocumentsAudit?: () => void;
  onRefresh: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  lang,
  data,
  activeSubTab,
  onChangeSubTab,
  initialGmailError,
  onClearGmailError,
  onRequirePassword,
  onOpenDocumentsAudit,
  onRefresh,
}) => {
  const t = useT(lang);
  const [localTab, setLocalTab] = useState<SettingsSubTab>('general');
  const currentTab = activeSubTab ?? localTab;
  const setTab = (tab: SettingsSubTab) => {
    setLocalTab(tab);
    if (onChangeSubTab) onChangeSubTab(tab);
  };

  // Smart Preferences & Settings state synced from bootstrap
  const [languageDefault, setLanguageDefault] = useState<Language>(data.settings.languageDefault || 'en');
  const [defaultPriority, setDefaultPriority] = useState<Priority>(data.settings.defaultPriority || 'Medium');
  const [showHearingSuggestions, setShowHearingSuggestions] = useState(
    data.settings.showHearingSuggestions ?? true
  );
  const [autoTransferOnHandover, setAutoTransferOnHandover] = useState(
    data.settings.autoTransferOnHandover ?? true
  );
  const [showContactsInReport, setShowContactsInReport] = useState(data.settings.showContactsInReport ?? true);
  const [autoCleanSpelling, setAutoCleanSpelling] = useState(data.settings.autoCleanSpelling ?? true);
  const [nbrPersonalTaxMonthDay, setNbrPersonalTaxMonthDay] = useState(
    data.settings.nbrPersonalTaxMonthDay || '11-30'
  );

  const [workspaceDir, setWorkspaceDir] = useState(data.settings.workspaceDir);
  const [excludeSaturday, setExcludeSaturday] = useState(data.settings.excludeSaturday);
  const [confirmPdfOpt, setConfirmPdfOpt] = useState(data.settings.confirmPdfOptimization);
  const [defaultPaper, setDefaultPaper] = useState<PaperTarget>(data.settings.defaultPaperTarget);
  const [defaultMode, setDefaultMode] = useState<Exclude<OptimizationMode, 'none_fallback'>>(
    data.settings.defaultOptimizationMode
  );

  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [snapshotsInfo, setSnapshotsInfo] = useState<SnapshotsPayload | null>(null);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [gmailSession, setGmailSession] = useState<GmailSessionState>(() => getGmailSessionState());
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailErr, setGmailErr] = useState('');

  useEffect(() => {
    if (initialGmailError) {
      setGmailErr(initialGmailError);
    }
  }, [initialGmailError]);
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [detectBusy, setDetectBusy] = useState(false);
  const [detectMsg, setDetectMsg] = useState('');
  const [detectCandidates, setDetectCandidates] = useState<
    Array<{ folder: string; managementPath: string; score: number; source: string }>
  >([]);
  const [desktopPaths, setDesktopPaths] = useState<{
    dataDir: string;
    workspaceDir: string;
    appVersion: string;
  } | null>(null);

  // Change password state
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [passMsg, setPassMsg] = useState('');

  // Add holiday state
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayTitle, setHolidayTitle] = useState('');
  const [holidayTitleBn, setHolidayTitleBn] = useState('');

  // Legal Dictionary & Self-Learning Memory state
  const [dictKindFilter, setDictKindFilter] = useState<'all' | LegalSuggestionKind>('all');
  const [dictSearch, setDictSearch] = useState('');
  const [dictAddOpen, setDictAddOpen] = useState(false);
  const [newDictKind, setNewDictKind] = useState<LegalSuggestionKind>('case_prefix');
  const [newDictCode, setNewDictCode] = useState('');
  const [newDictAct, setNewDictAct] = useState('');
  const [newDictEn, setNewDictEn] = useState('');
  const [newDictBn, setNewDictBn] = useState('');
  const [newDictForum, setNewDictForum] = useState('');
  const [editingSuggestionId, setEditingSuggestionId] = useState<number | null>(null);
  const [editSugCode, setEditSugCode] = useState('');
  const [editSugAct, setEditSugAct] = useState('');
  const [editSugEn, setEditSugEn] = useState('');
  const [editSugBn, setEditSugBn] = useState('');
  const [editSugForum, setEditSugForum] = useState('');
  const [dictMsg, setDictMsg] = useState('');

  const loadSnapshots = useCallback(async () => {
    setSnapshotsLoading(true);
    try {
      const res = await apiRequest<SnapshotsPayload>('/api/system/snapshots');
      setSnapshotsInfo(res);
    } catch {
      // ignore
    } finally {
      setSnapshotsLoading(false);
    }
  }, []);

  useEffect(() => {
    setLanguageDefault(data.settings.languageDefault || 'en');
    setDefaultPriority(data.settings.defaultPriority || 'Medium');
    setShowHearingSuggestions(data.settings.showHearingSuggestions ?? true);
    setAutoTransferOnHandover(data.settings.autoTransferOnHandover ?? true);
    setShowContactsInReport(data.settings.showContactsInReport ?? true);
    setAutoCleanSpelling(data.settings.autoCleanSpelling ?? true);
    setNbrPersonalTaxMonthDay(data.settings.nbrPersonalTaxMonthDay || '11-30');
    setWorkspaceDir(data.settings.workspaceDir);
    setExcludeSaturday(data.settings.excludeSaturday);
    setConfirmPdfOpt(data.settings.confirmPdfOptimization);
    setDefaultPaper(data.settings.defaultPaperTarget);
    setDefaultMode(data.settings.defaultOptimizationMode);
  }, [data.settings]);

  useEffect(() => {
    apiRequest<NetworkInfo>('/api/system/network-info')
      .then(setNetworkInfo)
      .catch(() => {});
    loadSnapshots();
    if (window.desktopAPI?.isDesktop) {
      window.desktopAPI
        .getPaths()
        .then((p) =>
          setDesktopPaths({
            dataDir: p.dataDir,
            workspaceDir: p.workspaceDir,
            appVersion: p.appVersion,
          })
        )
        .catch(() => {});
    }
    return subscribeGmailSession(() => {
      setGmailSession(getGmailSessionState());
    });
  }, [loadSnapshots]);

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    onRequirePassword('verify', 'Save Smart Preferences & Workspace Configuration', async (password) => {
      await apiRequest('/api/settings', {
        method: 'PUT',
        body: {
          workspaceDir,
          excludeSaturday,
          confirmPdfOptimization: confirmPdfOpt,
          defaultPaperTarget: defaultPaper,
          defaultOptimizationMode: defaultMode,
          languageDefault,
          defaultPriority,
          autoTransferOnHandover,
          showContactsInReport,
          showHearingSuggestions,
          autoCleanSpelling,
          nbrPersonalTaxMonthDay,
          password,
        },
      });
      if (window.desktopAPI?.isDesktop && workspaceDir.trim()) {
        await window.desktopAPI.saveWorkspaceDir(workspaceDir.trim());
      }
      setStatusMsg('Smart preferences saved and workspace structure verified.');
      await loadSnapshots();
      await onRefresh();
    });
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setStatusMsg('');
    try {
      await apiRequest('/api/system/snapshot', { method: 'POST' });
      setStatusMsg('Clean SQLite & JSON snapshot saved into 06_DB_Snapshots/ for Google Drive sync.');
      await loadSnapshots();
      await onRefresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Snapshot failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg('');
    try {
      await apiRequest('/api/auth/change', {
        method: 'POST',
        body: { currentPassword: curPass, newPassword: newPass },
      });
      setCurPass('');
      setNewPass('');
      setPassMsg('Master password updated successfully.');
      await onRefresh();
    } catch (err) {
      setPassMsg(err instanceof Error ? err.message : 'Password update failed');
    }
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!holidayDate || !holidayTitle.trim()) return;
    onRequirePassword('verify', `Add holiday ${holidayDate}: ${holidayTitle}`, async (password) => {
      await apiRequest('/api/holidays', {
        method: 'POST',
        body: {
          holiday_date: holidayDate,
          title: holidayTitle.trim(),
          title_bn: holidayTitleBn.trim(),
          type: 'custom',
          password,
        },
      });
      setHolidayDate('');
      setHolidayTitle('');
      setHolidayTitleBn('');
      await onRefresh();
    });
  };

  const subMenuTabs: Array<{
    id: SettingsSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'general', label: t.settings.subMenus.general, icon: SlidersHorizontal },
    { id: 'reports', label: t.settings.subMenus.reports, icon: FileSpreadsheet },
    { id: 'drive_pdf', label: t.settings.subMenus.drivePdf, icon: FolderSync },
    { id: 'mobile_security', label: t.settings.subMenus.mobileSecurity, icon: ShieldCheck },
    { id: 'holidays', label: t.settings.subMenus.holidays, icon: Calendar },
    { id: 'legal_dictionary', label: t.settings.subMenus.legalDictionary, icon: Scale },
    { id: 'about', label: lang === 'bn' ? 'আপডেট ও অ্যাবাউট' : 'Updates & About', icon: Info },
  ];

  const KIND_LABELS: Record<LegalSuggestionKind, string> = {
    case_prefix: lang === 'bn' ? 'মামলার ধরন / প্রিফিক্স' : 'Case Prefix',
    court_forum: lang === 'bn' ? 'আদালতের স্তর' : 'Court Forum',
    court_no: lang === 'bn' ? 'আদালত / বেঞ্চের নাম' : 'Court Name / Bench',
    law_section: lang === 'bn' ? 'আইন ও ধারা' : 'Law / Section',
  };

  const filteredSuggestions = (data.legalSuggestions || []).filter((s) => {
    if (dictKindFilter !== 'all' && s.kind !== dictKindFilter) return false;
    const q = dictSearch.trim().toLowerCase();
    if (!q) return true;
    return `${s.code} ${s.act_name} ${s.title_en} ${s.title_bn} ${s.court_forum}`.toLowerCase().includes(q);
  });

  const startEditSuggestion = (item: LegalSuggestion) => {
    setEditingSuggestionId(item.id);
    setEditSugCode(item.code);
    setEditSugAct(item.act_name || '');
    setEditSugEn(item.title_en || '');
    setEditSugBn(item.title_bn || '');
    setEditSugForum(item.court_forum || '');
    setDictMsg('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-900">{t.settings.title}</h1>
      </div>

      {/* Sub-Menu Tab Strip */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2 text-xs">
        {subMenuTabs.map((tab) => {
          const Icon = tab.icon;
          const active = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setTab(tab.id);
                setStatusMsg('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
          {statusMsg}
        </div>
      )}

      {/* 1. GENERAL PREFERENCES */}
      {currentTab === 'general' && (
        <form onSubmit={handleSaveSettings} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <SlidersHorizontal className="h-4 w-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">{t.settings.subMenus.general}</h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.settings.defaultLanguageLabel}
              </label>
              <select
                value={languageDefault}
                onChange={(e) => setLanguageDefault(e.target.value as Language)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="en">US English</option>
                <option value="bn">Pure Bangla (বাংলা)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.settings.defaultPriorityLabel}
              </label>
              <select
                value={defaultPriority}
                onChange={(e) => setDefaultPriority(e.target.value as Priority)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="High">{t.common.high}</option>
                <option value="Medium">{t.common.medium}</option>
                <option value="Low">{t.common.low}</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                NBR Individual / Proprietor Tax Day Rule (Bangladesh Auto-Deadline)
              </label>
              <select
                value={nbrPersonalTaxMonthDay}
                onChange={(e) => setNbrPersonalTaxMonthDay(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="11-30">30 November — Statutory NBR Tax Day (Income Tax Act 2023)</option>
                <option value="12-31">31 December — NBR Extended Standard Filing Window</option>
                <option value="01-31">31 January — Special NBR SRO Extension</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5 border-t border-slate-100 pt-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={showHearingSuggestions}
                onChange={(e) => setShowHearingSuggestions(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>{t.settings.showHearingSuggestionsLabel}</span>
            </label>
          </div>

          <div className="flex justify-end border-t border-slate-100 pt-3">
            <button
              type="submit"
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              {t.common.save} (Password)
            </button>
          </div>
        </form>
      )}

      {/* 2. REPORTS & HANDOVER PREFERENCES */}
      {currentTab === 'reports' && (
        <form onSubmit={handleSaveSettings} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <FileSpreadsheet className="h-4 w-4 text-blue-700" />
            <h2 className="text-sm font-semibold text-slate-900">{t.settings.subMenus.reports}</h2>
          </div>

          <div className="space-y-3 text-xs">
            <label className="flex cursor-pointer items-start gap-2.5 text-slate-700">
              <input
                type="checkbox"
                checked={autoTransferOnHandover}
                onChange={(e) => setAutoTransferOnHandover(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300"
              />
              <span>{t.settings.autoTransferLabel}</span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 text-slate-700">
              <input
                type="checkbox"
                checked={showContactsInReport}
                onChange={(e) => setShowContactsInReport(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300"
              />
              <span>{t.settings.showContactsInReportLabel}</span>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 text-slate-700">
              <input
                type="checkbox"
                checked={autoCleanSpelling}
                onChange={(e) => setAutoCleanSpelling(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300"
              />
              <span>{t.settings.autoCleanSpellingLabel}</span>
            </label>
          </div>

          <div className="flex justify-end border-t border-slate-100 pt-3">
            <button
              type="submit"
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              {t.common.save} (Password)
            </button>
          </div>
        </form>
      )}

      {/* 3. DRIVE SYNC, SNAPSHOT RECOVERY & PDF DEFAULTS */}
      {currentTab === 'drive_pdf' && (
        <div className="space-y-4">
          <form onSubmit={handleSaveSettings} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FolderSync className="h-4 w-4 text-blue-700" />
                {t.settings.workspaceTitle}
              </h2>
              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncNow}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-700 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {t.settings.snapshotNow}
              </button>
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700">
                  Google Drive Synced Folder Path (Default: <span className="font-mono-tabular">D:\Official Data\Software or Database\Office Management\Management</span>)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={detectBusy}
                    onClick={async () => {
                      setDetectBusy(true);
                      setDetectMsg('');
                      try {
                        const res = window.desktopAPI?.isDesktop
                          ? await window.desktopAPI.detectDrive()
                          : await apiRequest<{
                              found: boolean;
                              suggestedPath: string;
                              matchedFolder: string;
                              candidates: Array<{ folder: string; managementPath: string; score: number; source: string }>;
                            }>('/api/system/detect-drive-folder', { method: 'POST' });
                        setDetectCandidates(res.candidates || []);
                        if (res.found && res.suggestedPath) {
                          setWorkspaceDir(res.suggestedPath);
                          setDetectMsg(`Found "${res.matchedFolder}" → set to ${res.suggestedPath}. Click Save below to apply.`);
                        } else {
                          setDetectMsg(
                            'Default folder not detected in this environment. Inside your Windows .exe app, click Browse Folder or use D:\\Official Data\\Software or Database\\Office Management\\Management.'
                          );
                        }
                      } catch (err) {
                        setDetectMsg(err instanceof Error ? err.message : 'Detection failed');
                      } finally {
                        setDetectBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    <FolderSearch className="h-3.5 w-3.5" />
                    {detectBusy ? 'Scanning...' : 'Auto-Detect Default Folder'}
                  </button>
                  {window.desktopAPI?.isDesktop && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const picked = await window.desktopAPI!.pickManagementFolder();
                          if (!picked.canceled && picked.path) {
                            setWorkspaceDir(picked.path);
                            setDetectMsg(`Selected ${picked.path}. Click Save below to sync everything here.`);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Browse Folder...
                      </button>
                      <button
                        type="button"
                        onClick={() => window.desktopAPI!.openFolder(workspaceDir)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Open Folder
                      </button>
                    </>
                  )}
                </div>
              </div>
              <input
                type="text"
                value={workspaceDir}
                onChange={(e) => setWorkspaceDir(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-tabular"
              />
              {detectMsg && <p className="mt-1.5 text-[11px] font-medium text-amber-900">{detectMsg}</p>}
              {detectCandidates.length > 1 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detectCandidates.map((c) => (
                    <button
                      key={c.managementPath}
                      type="button"
                      onClick={() => setWorkspaceDir(c.managementPath)}
                      className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[10px] font-mono-tabular text-slate-700 hover:bg-blue-50 hover:border-blue-300"
                    >
                      {c.managementPath}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] text-emerald-950 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <HardDriveDownload className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  <span>
                    100% Software Data + Files Auto-Backed Up to Google Drive
                    {desktopPaths?.appVersion ? ` (Desktop v${desktopPaths.appVersion})` : ''}
                  </span>
                </div>
                <p>
                  <strong>Every save &amp; app close</strong> automatically backs up ALL software data (court cases,
                  projects, clients, compliance, instant tasks, audit logs &amp; Master Password) into{' '}
                  <span className="font-mono-tabular font-semibold">
                    Management\06_DB_Snapshots\office_management_latest.sqlite
                  </span>{' '}
                  alongside all PDFs, uploads &amp; reports. On a new laptop or reinstalled Windows, simply install the{' '}
                  <code>.exe</code> and point to your synced <strong>Management</strong> folder — the app automatically
                  detects &amp; loads everything back.
                </p>
                <p className="text-emerald-800/90">
                  The active open SQLite file runs safely inside{' '}
                  <span className="font-mono-tabular font-semibold">
                    {desktopPaths?.dataDir || '%APPDATA%\\OfficeManagement\\data\\'}
                  </span>{' '}
                  so Google Drive never corrupts it during live writes and <strong>.exe updates never lose data</strong>.
                </p>
              </div>
              {data.settings.lastSnapshotAt && (
                <p className="mt-1.5 font-mono-tabular text-[11px] text-emerald-700">
                  Last Snapshot: {formatDateDMY(data.settings.lastSnapshotAt)} {data.settings.lastSnapshotAt.slice(11, 19)}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-slate-100 pt-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Default Print Target</label>
                <select
                  value={defaultPaper}
                  onChange={(e) => setDefaultPaper(e.target.value as PaperTarget)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="A4">A4 (595 × 842 pt)</option>
                  <option value="Legal">Legal (612 × 1008 pt)</option>
                  <option value="Original">Original</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Default PDF Optimization</label>
                <select
                  value={defaultMode}
                  onChange={(e) => setDefaultMode(e.target.value as Exclude<OptimizationMode, 'none_fallback'>)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="print_safe_crisp">{t.documents.printSafeCrisp}</option>
                  <option value="balanced_compact">{t.documents.balancedCompact}</option>
                  <option value="high_compression">{t.documents.highCompression}</option>
                </select>
              </div>
            </div>

            <div className="text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={confirmPdfOpt}
                  onChange={(e) => setConfirmPdfOpt(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>{t.documents.confirmBeforeSave}</span>
              </label>
            </div>

            <div className="flex justify-end border-t border-slate-100 pt-3">
              <button
                type="submit"
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
              >
                {t.common.save} (Password)
              </button>
            </div>
          </form>

          {/* Drive Snapshots, Document Disk Health & Crash Recovery */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <DatabaseBackup className="h-4 w-4 text-emerald-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Google Drive Snapshots, Document Health &amp; Recovery
                </h3>
              </div>
              <button
                type="button"
                disabled={snapshotsLoading}
                onClick={loadSnapshots}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3 w-3 ${snapshotsLoading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>

            {snapshotsInfo && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div
                    className={`rounded-lg border px-3.5 py-2.5 flex items-center justify-between ${
                      snapshotsInfo.documentHealth.missingFiles.length === 0
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-300 bg-amber-50 text-amber-950'
                    }`}
                  >
                    <div>
                      <div className="font-semibold">Workspace Document Disk Health</div>
                      <div className="text-[11px]">
                        {snapshotsInfo.documentHealth.presentOnDisk} / {snapshotsInfo.documentHealth.totalDocs} files verified on disk
                      </div>
                    </div>
                    {snapshotsInfo.documentHealth.missingFiles.length === 0 ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                    )}
                  </div>

                  <div
                    className={`rounded-lg border px-3.5 py-2.5 flex items-center justify-between ${
                      snapshotsInfo.aiConfigured
                        ? 'border-blue-200 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div>
                      <div className="font-semibold flex items-center gap-1">
                        <Sparkles className="h-3.5 w-3.5" /> Gemini AI Automation Engine
                      </div>
                      <div className="text-[11px]">
                        {snapshotsInfo.aiConfigured
                          ? 'Active server-side (OCR, Legal Drafts, Briefs & Bilingual Law)'
                          : 'Waiting for server GEMINI_API_KEY configuration'}
                      </div>
                    </div>
                  </div>
                </div>

                {snapshotsInfo.documentHealth.missingFiles.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950 space-y-1">
                    <div className="font-semibold">
                      Missing files from Drive workspace ({snapshotsInfo.documentHealth.missingFiles.length}):
                    </div>
                    <ul className="list-disc pl-4 text-[11px] font-mono-tabular">
                      {snapshotsInfo.documentHealth.missingFiles.slice(0, 8).map((m) => (
                        <li key={m.id}>
                          {m.formatted_filename} ({m.relative_path})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Snapshots in <span className="font-mono-tabular">06_DB_Snapshots/</span> ({snapshotsInfo.snapshots.length})
                  </div>
                  {snapshotsInfo.snapshots.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No snapshots found yet. Click &quot;{t.settings.snapshotNow}&quot; above to create one.
                    </p>
                  ) : (
                    <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
                      {snapshotsInfo.snapshots.map((snap) => (
                        <div
                          key={snap.filename}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-mono-tabular font-semibold text-slate-900 truncate">
                              {snap.filename}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              {snap.kind.toUpperCase()} · {formatBytes(snap.sizeBytes)} ·{' '}
                              {formatDateDMY(snap.modifiedAt.slice(0, 10))} {snap.modifiedAt.slice(11, 19)}
                            </div>
                          </div>
                          {snap.kind === 'sqlite' && (
                            <button
                              type="button"
                              onClick={() =>
                                onRequirePassword(
                                  'delete',
                                  `Restore database from Drive snapshot "${snap.filename}"? Current state will be backed up first.`,
                                  async (password) => {
                                    await apiRequest('/api/system/restore-snapshot', {
                                      method: 'POST',
                                      body: { filename: snap.filename, password },
                                    });
                                    setStatusMsg(`Database restored cleanly from ${snap.filename}.`);
                                    await loadSnapshots();
                                    await onRefresh();
                                  }
                                )
                              }
                              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              <DatabaseBackup className="h-3 w-3" /> Restore (Password)
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 4. LAPTOP WORKSPACE, GMAIL OAUTH & MASTER PASSWORD SECURITY */}
      {currentTab === 'mobile_security' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Laptop className="h-4 w-4 text-emerald-700" />
            <h2 className="text-sm font-semibold text-slate-900">{t.settings.mobileLanTitle}</h2>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-xs text-slate-700">
            <div className="font-semibold text-slate-900">Dedicated Laptop Workspace (Port {networkInfo?.port || 3000})</div>
            <div className="rounded bg-white px-2.5 py-1.5 font-mono-tabular text-slate-900 border border-slate-200">
              {window.location.origin}
            </div>
            <p className="text-[11px] text-slate-500">
              Configured for laptop-only desktop productivity. Point your workspace folder to a Google Drive synced
              directory under <strong>Drive Sync &amp; PDF</strong> so your documents and DB snapshots stay backed up if
              you change laptops.
            </p>
          </div>

          {/* Gmail OAuth Integration */}
          <div className="border-t border-slate-100 pt-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <Mail className="h-4 w-4 text-blue-700" />
              Gmail Account Integration (Google OAuth)
            </div>
            {gmailSession.hasGmailToken ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs">
                <div>
                  <div className="font-semibold text-emerald-950">Connected: {gmailSession.email}</div>
                  <div className="text-[11px] text-emerald-800">
                    Token held in memory only for this session; emails always require confirmation before sending.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={gmailBusy}
                  onClick={async () => {
                    setGmailBusy(true);
                    setGmailErr('');
                    onClearGmailError?.();
                    try {
                      await signOutGmailOAuth();
                    } catch (err) {
                      setGmailErr(err instanceof Error ? err.message : 'Disconnect failed');
                    } finally {
                      setGmailBusy(false);
                    }
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Disconnect Gmail
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs">
                <p className="text-slate-600 max-w-lg">
                  Connect your Google account with <span className="font-mono-tabular">gmail.readonly</span> and{' '}
                  <span className="font-mono-tabular">gmail.send</span> permissions to view your inbox, reply, and send
                  court updates, compliance reminders, and Day Close reports directly from the app.
                </p>
                <button
                  type="button"
                  disabled={gmailBusy}
                  onClick={async () => {
                    setGmailBusy(true);
                    setGmailErr('');
                    onClearGmailError?.();
                    try {
                      await signInWithGmailOAuth();
                    } catch (err) {
                      setGmailErr(err instanceof Error ? err.message : 'Google Sign-In failed');
                    } finally {
                      setGmailBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-2.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-60"
                >
                  <svg className="h-4 w-4" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  {gmailBusy ? 'Connecting...' : 'Sign in with Google'}
                </button>
              </div>
            )}
            {gmailErr && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 space-y-2">
                <p className="font-medium break-words">{gmailErr}</p>
                {gmailErr.toLowerCase().includes('unauthorized-domain') && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        const h = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
                        void navigator.clipboard?.writeText(h);
                        setStatusMsg(`Copied domain "${h}" — paste it into Firebase Console → Authorized domains.`);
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
                      Open Firebase Authorized Domains ↗
                    </a>
                  </div>
                )}
                <p className="text-[11px] text-red-700">
                  Alternative: Click <strong>&ldquo;Open in Gmail Web&rdquo;</strong> inside any Email Draft dialog to send immediately without OAuth.
                </p>
              </div>
            )}
          </div>

          {/* Master Password Change */}
          <form onSubmit={handleChangePassword} className="border-t border-slate-100 pt-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <KeyRound className="h-4 w-4 text-slate-600" />
              Change Master Password
            </div>
            {data.auth.envManaged ? (
              <p className="text-xs text-slate-500">
                Master password is currently overridden by the{' '}
                <span className="font-mono-tabular">OFFICE_MASTER_PASSWORD</span> environment variable.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  required
                  value={curPass}
                  onChange={(e) => setCurPass(e.target.value)}
                  placeholder="Current password"
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <input
                  type="password"
                  required
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="New password (min 4 chars)"
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                  Update
                </button>
              </div>
            )}
            {passMsg && <p className="text-xs text-blue-700">{passMsg}</p>}
          </form>
        </div>
      )}

      {/* 5. HOLIDAYS & WORKING DAY RULES */}
      {currentTab === 'holidays' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-blue-700" />
              <h2 className="text-sm font-semibold text-slate-900">{t.settings.workingDayRules}</h2>
            </div>
          </div>

          <form onSubmit={handleSaveSettings} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={excludeSaturday}
                onChange={(e) => setExcludeSaturday(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>{t.settings.excludeSaturday}</span>
            </label>
            <button
              type="submit"
              className="rounded bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
            >
              {t.common.save} (Password)
            </button>
          </form>

          <form onSubmit={handleAddHoliday} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <input
              type="date"
              required
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono-tabular"
            />
            <input
              type="text"
              required
              value={holidayTitle}
              onChange={(e) => setHolidayTitle(e.target.value)}
              placeholder="Holiday title (EN)"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={holidayTitleBn}
              onChange={(e) => setHolidayTitleBn(e.target.value)}
              placeholder="ছুটির নাম (বাংলা)"
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add (Password)
            </button>
          </form>

          <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-xs">
            {data.holidays.map((h) => (
              <div key={h.id} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-mono-tabular font-semibold text-slate-900 mr-2">
                    {formatDateDMY(h.holiday_date)}
                  </span>
                  <span className="text-slate-800">{lang === 'bn' && h.title_bn ? h.title_bn : h.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onRequirePassword('delete', `Delete holiday ${h.holiday_date}: ${h.title}`, async (password) => {
                      await apiRequest(`/api/holidays/${h.id}`, {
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
            ))}
          </div>
        </div>
      )}

      {/* 6. LEGAL DICTIONARY & SELF-LEARNING MEMORY */}
      {currentTab === 'legal_dictionary' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <Scale className="h-4 w-4 text-blue-700" />
                <h2 className="text-sm font-semibold text-slate-900">{t.settings.subMenus.legalDictionary}</h2>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {lang === 'bn'
                  ? 'আপনার লেখা কাস্টম মামলার ধরন, আদালত ও ধারাগুলো এখানে স্বয়ংক্রিয়ভাবে সংরক্ষিত হয় — চাইলে পরে সংশোধন বা মুছে ফেলতে পারবেন।'
                  : 'Custom case prefixes, court forums, court benches, and law sections learned from your entries appear here so you can standardize, fix, or remove them anytime.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDictAddOpen(!dictAddOpen);
                setDictMsg('');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" /> {t.common.add} (Password)
            </button>
          </div>

          {dictMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
              {dictMsg}
            </div>
          )}

          {dictAddOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newDictCode.trim()) return;
                onRequirePassword('verify', `Add legal dictionary entry: ${newDictCode}`, async (password) => {
                  await apiRequest('/api/legal-suggestions', {
                    method: 'POST',
                    body: {
                      kind: newDictKind,
                      code: newDictCode.trim(),
                      act_name: newDictAct.trim(),
                      title_en: newDictEn.trim(),
                      title_bn: newDictBn.trim(),
                      court_forum: newDictForum.trim(),
                      password,
                    },
                  });
                  setNewDictCode('');
                  setNewDictAct('');
                  setNewDictEn('');
                  setNewDictBn('');
                  setNewDictForum('');
                  setDictAddOpen(false);
                  setDictMsg('Custom legal dictionary entry saved.');
                  await onRefresh();
                });
              }}
              className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5 text-xs"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">Category</label>
                  <select
                    value={newDictKind}
                    onChange={(e) => setNewDictKind(e.target.value as LegalSuggestionKind)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="case_prefix">{KIND_LABELS.case_prefix}</option>
                    <option value="court_forum">{KIND_LABELS.court_forum}</option>
                    <option value="court_no">{KIND_LABELS.court_no}</option>
                    <option value="law_section">{KIND_LABELS.law_section}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-700">
                    {newDictKind === 'law_section' ? 'Section / ধারা *' : 'Code / Label *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={newDictCode}
                    onChange={(e) => setNewDictCode(e.target.value)}
                    placeholder={
                      newDictKind === 'law_section'
                        ? 'e.g., 420 / 34'
                        : newDictKind === 'court_no'
                          ? 'e.g., CMM Court 4, Dhaka'
                          : 'e.g., VAT Appeal'
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                {newDictKind === 'law_section' ? (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Act / Law Name</label>
                    <input
                      type="text"
                      value={newDictAct}
                      onChange={(e) => setNewDictAct(e.target.value)}
                      placeholder="e.g., The Penal Code, 1860"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Default Forum (Optional)</label>
                    <input
                      type="text"
                      value={newDictForum}
                      onChange={(e) => setNewDictForum(e.target.value)}
                      placeholder="e.g., cmm, artha_rin, high_court"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={newDictEn}
                  onChange={(e) => setNewDictEn(e.target.value)}
                  placeholder="English Meaning / Title (Optional)"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newDictBn}
                  onChange={(e) => setNewDictBn(e.target.value)}
                  placeholder="বাংলা অর্থ / শিরোনাম (ঐচ্ছিক)"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDictAddOpen(false)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                >
                  {t.common.cancel}
                </button>
                <button type="submit" className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white">
                  {t.common.save}
                </button>
              </div>
            </form>
          )}

          {/* Filter pills & search */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(['all', 'case_prefix', 'court_forum', 'court_no', 'law_section'] as const).map((k) => {
                const count =
                  k === 'all'
                    ? (data.legalSuggestions || []).length
                    : (data.legalSuggestions || []).filter((s) => s.kind === k).length;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setDictKindFilter(k)}
                    className={`rounded-lg px-2.5 py-1 font-medium ${
                      dictKindFilter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {k === 'all' ? t.common.all : KIND_LABELS[k]}{' '}
                    <span className="font-mono-tabular opacity-75">({count})</span>
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={dictSearch}
              onChange={(e) => setDictSearch(e.target.value)}
              placeholder="Filter dictionary..."
              className="w-full sm:w-56 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>

          {/* Learned entries list */}
          {filteredSuggestions.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
              <BookOpen className="mx-auto mb-1.5 h-5 w-5 text-slate-400" />
              No custom learned entries match this filter yet. Built-in Penal Code, 1860 &amp; BD statutory courts remain available directly inside Court Cases.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {filteredSuggestions.map((item) =>
                editingSuggestionId === item.id ? (
                  <form
                    key={item.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      onRequirePassword('verify', `Update legal dictionary entry: ${editSugCode}`, async (password) => {
                        await apiRequest(`/api/legal-suggestions/${item.id}`, {
                          method: 'PATCH',
                          body: {
                            code: editSugCode,
                            act_name: editSugAct,
                            title_en: editSugEn,
                            title_bn: editSugBn,
                            court_forum: editSugForum,
                            password,
                          },
                        });
                        setEditingSuggestionId(null);
                        setDictMsg(`Updated "${editSugCode}".`);
                        await onRefresh();
                      });
                    }}
                    className="bg-blue-50/40 p-3 space-y-2 text-xs"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        type="text"
                        required
                        value={editSugCode}
                        onChange={(e) => setEditSugCode(e.target.value)}
                        placeholder="Code / Label"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                      />
                      <input
                        type="text"
                        value={editSugAct}
                        onChange={(e) => setEditSugAct(e.target.value)}
                        placeholder="Act Name (if section)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        value={editSugForum}
                        onChange={(e) => setEditSugForum(e.target.value)}
                        placeholder="Linked Forum (optional)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        value={editSugEn}
                        onChange={(e) => setEditSugEn(e.target.value)}
                        placeholder="English meaning"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        value={editSugBn}
                        onChange={(e) => setEditSugBn(e.target.value)}
                        placeholder="বাংলা অর্থ"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSuggestionId(null)}
                        className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                      >
                        {t.common.cancel}
                      </button>
                      <button type="submit" className="rounded bg-blue-700 px-3 py-1 text-xs font-semibold text-white">
                        {t.common.save}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                          {KIND_LABELS[item.kind]}
                        </span>
                        <span className="font-semibold text-slate-900">{item.code}</span>
                        {item.act_name && <span className="text-[11px] text-slate-600">· {item.act_name}</span>}
                        {item.court_forum && (
                          <span className="text-[11px] text-blue-700">· Forum: {item.court_forum}</span>
                        )}
                        <span className="font-mono-tabular text-[10px] text-slate-400">Used {item.usage_count}×</span>
                      </div>
                      {(item.title_en || item.title_bn) && (
                        <div className="text-[11px] text-slate-600">
                          {item.title_en}
                          {item.title_en && item.title_bn ? ' — ' : ''}
                          <span className="text-emerald-900">{item.title_bn}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEditSuggestion(item)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Pencil className="h-3 w-3" /> {t.common.edit}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onRequirePassword('delete', `Delete custom legal dictionary item "${item.code}"`, async (password) => {
                            await apiRequest(`/api/legal-suggestions/${item.id}`, {
                              method: 'DELETE',
                              body: { password },
                            });
                            setDictMsg(`Deleted "${item.code}".`);
                            await onRefresh();
                          })
                        }
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}

      {/* 7. UPDATES & ABOUT */}
      {currentTab === 'about' && (
        <div className="space-y-4">
          <AppUpdatePanel />
          {onOpenDocumentsAudit && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {lang === 'bn' ? 'ডকুমেন্টস ও অডিট লগ' : 'Documents & Audit Logs'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {lang === 'bn'
                    ? 'সকল ফাইল, সার্চ ও অ্যাক্টিভিটি অডিট লগ এখানে দেখুন।'
                    : 'Browse all archived files, document optimization records, and audit logs.'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenDocumentsAudit}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                {lang === 'bn' ? 'ডকুমেন্টস ও অডিট খুলুন' : 'Open Documents & Audit'}
              </button>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Info className="h-4 w-4 text-blue-700" />
              <h2 className="text-sm font-semibold text-slate-900">{t.settings.aboutTitle}</h2>
            </div>
            <div className="space-y-2 text-xs text-slate-700">
              <p className="text-base font-semibold text-slate-900">{t.appName}</p>
              <p className="font-semibold text-blue-800">{t.developerCredit}</p>
              <p className="leading-relaxed text-slate-600">
                Built as a dedicated laptop workspace for multi-disciplinary consultancy, engineering, tax/compliance, and
                legal execution teams in Bangladesh. Includes Solar Hub (OPEX/CAPEX projects, Price Quotations, Product
                Catalog &amp; Tax/VAT/Duty SRO registry), Court Cases, Projects, Instant Work, safe Google Drive snapshot
                synchronization, and GitHub auto-update support.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
