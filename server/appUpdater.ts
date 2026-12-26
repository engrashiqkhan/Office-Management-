import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface AppUpdateStatus {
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

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return String(pkg?.version || '2.0.0');
  } catch {
    return '2.0.0';
  }
}

function parseGithubSlug(remoteUrl: string): string {
  if (!remoteUrl) return '';
  const m = remoteUrl.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
  return m ? m[1] : '';
}

async function runGit(args: string[], timeoutMs = 15000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd: process.cwd(),
    timeout: timeoutMs,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return String(stdout || '').trim();
}

export const DEFAULT_GITHUB_REPO_URL = 'https://github.com/engrashiqkhan/Office-Management-.git';

export async function checkAppUpdateStatus(opts?: { configuredRepoUrl?: string; fetchRemote?: boolean }): Promise<AppUpdateStatus> {
  const currentVersion = readPackageVersion();
  const now = new Date().toISOString();
  const hasGitDir = fs.existsSync(path.resolve(process.cwd(), '.git'));

  if (!hasGitDir) {
    const repoUrl = String(opts?.configuredRepoUrl || '').trim() || DEFAULT_GITHUB_REPO_URL;
    const repoSlug = parseGithubSlug(repoUrl);
    let remoteCommit = '';
    let remoteMessage = '';
    let statusMessage = 'Running as packaged/hosted build. Monitoring your GitHub repository for new commits & releases.';

    if (repoSlug) {
      try {
        const resp = await fetch(`https://api.github.com/repos/${repoSlug}/commits?per_page=1`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'office-management-updater' },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const commits = (await resp.json()) as Array<{ sha?: string; commit?: { message?: string } }>;
          const latest = commits?.[0];
          if (latest?.sha) {
            remoteCommit = latest.sha.slice(0, 7);
            remoteMessage = String(latest.commit?.message || '').split('\n')[0].slice(0, 120);
            statusMessage = `Connected to ${repoSlug}. Latest commit on GitHub: ${remoteCommit} — run UPDATE_FROM_GITHUB.bat on your PC to pull & rebuild without reinstalling manually.`;
          }
        } else {
          statusMessage = `Could not query GitHub (${resp.status}). Private repos require git credentials via local clone.`;
        }
      } catch {
        statusMessage = 'Unable to reach GitHub right now (offline or network restricted).';
      }
    }

    return {
      mode: 'non_git',
      currentVersion,
      currentBranch: '',
      currentCommit: '',
      remoteUrl: repoUrl,
      repoSlug,
      remoteCommit,
      remoteMessage,
      behindCount: 0,
      updateAvailable: false,
      dirtyWorkingTree: false,
      lastCheckedAt: now,
      statusMessage,
      canAutoApply: false,
    };
  }

  try {
    const currentBranch = await runGit(['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'main');
    const currentCommit = await runGit(['rev-parse', '--short', 'HEAD']).catch(() => '');
    const remoteUrl = await runGit(['remote', 'get-url', 'origin']).catch(() => '');
    const repoSlug = parseGithubSlug(remoteUrl);
    const porcelain = await runGit(['status', '--porcelain']).catch(() => '');
    const dirtyWorkingTree = porcelain.length > 0;

    if (opts?.fetchRemote && remoteUrl) {
      await runGit(['fetch', 'origin', currentBranch, '--quiet'], 25000);
    }

    const remoteCommit = await runGit(['rev-parse', '--short', `origin/${currentBranch}`]).catch(() => '');
    const remoteMessage = await runGit(['log', '-1', '--pretty=%s', `origin/${currentBranch}`]).catch(() => '');
    const behindRaw = await runGit(['rev-list', '--count', `HEAD..origin/${currentBranch}`]).catch(() => '0');
    const behindCount = Number.parseInt(behindRaw, 10) || 0;
    const updateAvailable = behindCount > 0;

    return {
      mode: 'git',
      currentVersion,
      currentBranch,
      currentCommit,
      remoteUrl,
      repoSlug,
      remoteCommit,
      remoteMessage,
      behindCount,
      updateAvailable,
      dirtyWorkingTree,
      lastCheckedAt: now,
      statusMessage: updateAvailable
        ? `${behindCount} new update(s) found on GitHub (${remoteCommit}: ${remoteMessage}). Ready to update safely.`
        : `You are up to date (${currentCommit || currentVersion}).`,
      canAutoApply: Boolean(remoteUrl) && updateAvailable && !dirtyWorkingTree,
    };
  } catch (err) {
    return {
      mode: 'git',
      currentVersion,
      currentBranch: '',
      currentCommit: '',
      remoteUrl: '',
      repoSlug: '',
      remoteCommit: '',
      remoteMessage: '',
      behindCount: 0,
      updateAvailable: false,
      dirtyWorkingTree: false,
      lastCheckedAt: now,
      statusMessage: `Git check failed: ${err instanceof Error ? err.message : String(err)}`,
      canAutoApply: false,
    };
  }
}

export async function applyGitFastForwardUpdate(): Promise<{
  ok: boolean;
  message: string;
  needsRebuild?: boolean;
  updatedCommit?: string;
}> {
  const hasGitDir = fs.existsSync(path.resolve(process.cwd(), '.git'));
  if (!hasGitDir) {
    return {
      ok: false,
      message: 'This instance is not running from a Git checkout. Use UPDATE_FROM_GITHUB.bat on your local PC folder.',
    };
  }

  try {
    const porcelain = await runGit(['status', '--porcelain']);
    if (porcelain.length > 0) {
      return {
        ok: false,
        message: 'Local code files have unsaved changes. Commit or revert them before running auto-update.',
      };
    }

    const branch = await runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!/^[a-zA-Z0-9._\-/]+$/.test(branch)) {
      return { ok: false, message: 'Invalid git branch name.' };
    }

    await runGit(['fetch', 'origin', branch], 30000);
    await runGit(['pull', '--ff-only', 'origin', branch], 45000);
    const updatedCommit = await runGit(['rev-parse', '--short', 'HEAD']);

    return {
      ok: true,
      needsRebuild: true,
      updatedCommit,
      message: `Pulled latest code from GitHub (${updatedCommit}). Run rebuild/restart (or UPDATE_FROM_GITHUB.bat) to activate the update. Your live database in %APPDATA% / data/ was NOT touched.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Update failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
