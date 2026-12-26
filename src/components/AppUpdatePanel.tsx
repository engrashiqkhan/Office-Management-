import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, GitBranch, Loader2, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface AppUpdateStatus {
  mode: 'git' | 'non_git';
  currentVersion: string;
  currentBranch: string;
  currentCommit: string;
  remoteUrl: string;
  repoSlug: string;
  remoteCommit: string;
  remoteMessage: string;
  behindCount: number;
  updateAvailable: boolean;
  dirtyWorkingTree: boolean;
  lastCheckedAt: string;
  statusMessage: string;
  canAutoApply: boolean;
}

export const AppUpdatePanel: React.FC = () => {
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [repoUrlInput, setRepoUrlInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [feedback, setFeedback] = useState('');

  const loadStatus = async () => {
    try {
      const res = await apiRequest<AppUpdateStatus>('/api/system/update-status');
      setStatus(res);
      if (res.remoteUrl && !repoUrlInput) setRepoUrlInput(res.remoteUrl);
    } catch {
      // Ignore offline/initial errors
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleCheckNow = async () => {
    setChecking(true);
    setFeedback('');
    try {
      const res = await apiRequest<AppUpdateStatus>('/api/system/check-update', {
        method: 'POST',
        body: { repoUrl: repoUrlInput.trim() },
      });
      setStatus(res);
      setFeedback(res.statusMessage);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to check updates.');
    } finally {
      setChecking(false);
    }
  };

  const handleApplyUpdate = async () => {
    setApplying(true);
    setFeedback('');
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/system/apply-update', {
        method: 'POST',
      });
      setFeedback(res.message);
      await loadStatus();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <GitBranch className="h-4 w-4 text-slate-700" />
            GitHub Sync &amp; Auto-Update
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Version {status?.currentVersion || '2.0.0'}
            {status?.currentCommit ? ` · Commit ${status.currentCommit} (${status.currentBranch})` : ''}
            {status?.repoSlug ? ` · ${status.repoSlug}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={checking}
            onClick={handleCheckNow}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Check for Updates
          </button>
          {status?.canAutoApply && (
            <button
              type="button"
              disabled={applying}
              onClick={handleApplyUpdate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Update Now ({status.behindCount})
            </button>
          )}
        </div>
      </div>

      {status?.mode === 'non_git' && (
        <div className="flex flex-wrap gap-2">
          <input
            value={repoUrlInput}
            onChange={(e) => setRepoUrlInput(e.target.value)}
            placeholder="https://github.com/engrashiqkhan/Office-Management-.git"
            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
        </div>
      )}

      {status?.updateAvailable && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Update available on GitHub: <strong>{status.remoteCommit}</strong> — {status.remoteMessage}
        </div>
      )}

      {!status?.updateAvailable && status?.mode === 'git' && (
        <div className="flex items-center gap-1.5 text-xs text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" /> Up to date with GitHub.
        </div>
      )}

      {feedback && (
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
          {feedback}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-slate-500">
        On your Windows PC: once cloned from GitHub, just double-click <strong>UPDATE_FROM_GITHUB.bat</strong> to pull only changed files &amp; rebuild automatically without downloading the whole project or losing any data in <span className="font-mono">%APPDATA%\OfficeManagement</span>.
      </p>
    </div>
  );
};
