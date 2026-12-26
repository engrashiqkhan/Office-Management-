const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

// Keep user data strictly inside %APPDATA%\OfficeManagement (never touched by .exe updates or uninstall)
const CONFIG_DIR = path.join(app.getPath('appData'), 'OfficeManagement');
const DATA_DIR = path.join(CONFIG_DIR, 'data');
const CONFIG_FILE = path.join(CONFIG_DIR, 'desktop_config.json');
const USER_ENV_FILE = path.join(CONFIG_DIR, '.env');

const FUZZY_OFFICE_REGEX = /(?:^|[\s_\-.])(o+f+i*c+e+|ofice|offce|oficce|offiec|ofc)(?:$|[\s_\-.]|s\b|file|work|doc)/i;

let mainWindow = null;
let serverProc = null;
let serverPort = 3000;
let isQuitting = false;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function readDesktopConfig() {
  ensureDir(CONFIG_DIR);
  ensureDir(DATA_DIR);
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {};
    }
  } catch {
    // Ignore corrupt config and re-initialize safely
  }
  return {};
}

function saveDesktopConfig(next) {
  ensureDir(CONFIG_DIR);
  const current = readDesktopConfig();
  const merged = { ...current, ...next, updatedAt: new Date().toISOString() };
  const tmp = `${CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
  return merged;
}

function loadUserEnvFile() {
  const vars = {};
  if (!fs.existsSync(USER_ENV_FILE)) return vars;
  try {
    const lines = fs.readFileSync(USER_ENV_FILE, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      vars[key] = val;
    }
  } catch {
    // Ignore optional .env read errors
  }
  return vars;
}

const PREFERRED_DEFAULT_MANAGEMENT_DIR =
  'D:\\Official Data\\Software or Database\\Office Management\\Management';

function detectGoogleDriveManagementDir() {
  const candidates = [];
  const home = os.homedir();
  const seen = new Set();

  // Always check the user's primary configured path first
  try {
    if (fs.existsSync(PREFERRED_DEFAULT_MANAGEMENT_DIR)) {
      const hasSnapshot = fs.existsSync(
        path.join(PREFERRED_DEFAULT_MANAGEMENT_DIR, '06_DB_Snapshots', 'office_management_latest.sqlite')
      );
      seen.add(PREFERRED_DEFAULT_MANAGEMENT_DIR.toLowerCase());
      candidates.push({
        folder: path.dirname(PREFERRED_DEFAULT_MANAGEMENT_DIR),
        managementPath: PREFERRED_DEFAULT_MANAGEMENT_DIR,
        score: hasSnapshot ? 700 : 500,
        source: 'Primary Default Path (D:)',
        hasSnapshot,
      });
    }
  } catch {
    // Continue scanning other candidate locations
  }

  const roots = [
    { dir: 'D:\\', source: 'D: Drive', bonus: 50 },
    { dir: 'E:\\', source: 'E: Drive', bonus: 20 },
    { dir: 'G:\\My Drive', source: 'Google Drive (G:)', bonus: 35 },
    { dir: 'G:\\', source: 'G: Drive', bonus: 25 },
    { dir: path.join(home, 'Google Drive'), source: 'Google Drive Folder', bonus: 30 },
    { dir: path.join(home, 'My Drive'), source: 'My Drive Folder', bonus: 25 },
  ];

  for (const root of roots) {
    try {
      if (!fs.existsSync(root.dir)) continue;
      const entries = fs.readdirSync(root.dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        if (name.startsWith('.') || name.startsWith('$') || name === 'System Volume Information') continue;
        const fullDir = path.join(root.dir, name);
        if (seen.has(fullDir.toLowerCase())) continue;

        let score = 0;
        const lower = name.toLowerCase().trim();
        if (lower === 'office') score = 100 + root.bonus;
        else if (/^of+i?ce$/i.test(lower) || /^ofc$/i.test(lower)) score = 90 + root.bonus;
        else if (FUZZY_OFFICE_REGEX.test(lower)) score = 75 + root.bonus;
        else if (/off/i.test(lower) && /(ce|ic|ec|se)/i.test(lower)) score = 60 + root.bonus;

        if (score > 0) {
          seen.add(fullDir.toLowerCase());
          const mgmtPath = lower.endsWith('management') ? fullDir : path.join(fullDir, 'Management');
          if (seen.has(mgmtPath.toLowerCase())) continue;
          const hasSnapshot = fs.existsSync(
            path.join(mgmtPath, '06_DB_Snapshots', 'office_management_latest.sqlite')
          );
          if (hasSnapshot) score += 200;
          candidates.push({ folder: fullDir, managementPath: mgmtPath, score, source: root.source, hasSnapshot });
        }
      }
    } catch {
      // Skip unreadable directories
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.folder.localeCompare(b.folder));
  const best = candidates[0] || null;
  return {
    found: Boolean(best),
    suggestedPath: best ? best.managementPath : '',
    matchedFolder: best ? best.folder : '',
    candidates: candidates.slice(0, 8),
  };
}

function resolveInitialWorkspaceDir() {
  const cfg = readDesktopConfig();
  if (cfg.workspaceDir && String(cfg.workspaceDir).trim()) {
    return path.resolve(cfg.workspaceDir.trim());
  }
  const detected = detectGoogleDriveManagementDir();
  let chosen = '';
  if (detected.found && detected.suggestedPath) {
    chosen = detected.suggestedPath;
  } else if (fs.existsSync('D:\\')) {
    chosen = PREFERRED_DEFAULT_MANAGEMENT_DIR;
  } else {
    chosen = path.join(app.getPath('documents'), 'Office Management');
  }
  saveDesktopConfig({ workspaceDir: chosen });
  return chosen;
}

function checkPortFree(port) {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        tester.once('close', () => resolve(true)).close();
      })
      .listen(port, '127.0.0.1');
  });
}

async function pickServerPort() {
  if (await checkPortFree(3000)) return 3000;
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3000;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function httpGetJson(url, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body);
        } else {
          reject(new Error(`HTTP ${res.statusCode}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
  });
}

function postShutdownBackup(port) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/system/shutdown-backup',
        method: 'POST',
        timeout: 6000,
      },
      (res) => {
        res.resume();
        res.on('end', resolve);
      }
    );
    req.on('error', () => resolve());
    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
    req.end();
  });
}

async function waitForServer(port, maxWaitMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    try {
      await httpGetJson(`http://127.0.0.1:${port}/api/health`, 1500);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return false;
}

function getCleanChromeUserAgent() {
  const base = app.userAgentFallback || '';
  return base.replace(/\s*Electron\/[^\s]+/i, '').replace(/\s*office-management\/[^\s]+/i, '').trim();
}

function isOAuthPopupUrl(rawUrl, port) {
  if (!rawUrl || rawUrl === 'about:blank' || rawUrl.startsWith('about:blank#')) return true;
  if (rawUrl.startsWith(`http://localhost:${port}`) || rawUrl.startsWith(`http://127.0.0.1:${port}`)) return true;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      h === 'accounts.google.com' ||
      h.startsWith('accounts.google.') ||
      h === 'myaccount.google.com' ||
      h === 'consent.google.com' ||
      h === 'apis.google.com' ||
      h === 'oauth2.googleapis.com' ||
      h === 'www.googleapis.com' ||
      h === 'ssl.gstatic.com' ||
      h.endsWith('.firebaseapp.com') ||
      h.endsWith('.web.app')
    );
  } catch {
    return false;
  }
}

let lastServerStderr = '';

function resolvePackagedAssetRoot() {
  const appRoot = app.getAppPath();
  if (appRoot.toLowerCase().endsWith('app.asar')) {
    const unpackedRoot = `${appRoot}.unpacked`;
    if (fs.existsSync(path.join(unpackedRoot, 'dist-server', 'server.cjs'))) {
      return unpackedRoot;
    }
  }
  return appRoot;
}

function startEmbeddedServer(port, workspaceDir) {
  const assetRoot = resolvePackagedAssetRoot();
  const serverEntry = path.join(assetRoot, 'dist-server', 'server.cjs');
  const distDir = path.join(assetRoot, 'dist');
  const userEnv = loadUserEnvFile();
  lastServerStderr = '';

  if (!fs.existsSync(serverEntry)) {
    lastServerStderr = `Missing server bundle at: ${serverEntry}`;
    return;
  }

  ensureDir(DATA_DIR);
  ensureDir(workspaceDir);

  const childEnv = {
    ...process.env,
    ...userEnv,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    OFFICE_DATA_DIR: DATA_DIR,
    OFFICE_WORKSPACE_DIR: workspaceDir,
    OFFICE_DIST_DIR: distDir,
  };

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: CONFIG_DIR,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProc.stderr.on('data', (d) => {
    const text = d.toString();
    lastServerStderr = `${lastServerStderr}${text}`.slice(-2000);
    console.error('[OfficeServer]', text);
  });
  serverProc.stdout.on('data', (d) => {
    console.log('[OfficeServer]', d.toString());
  });
  serverProc.on('error', (err) => {
    lastServerStderr = `${lastServerStderr}\nSpawn error: ${err.message}`.slice(-2000);
  });
}

async function resolveAppUrl(port) {
  // Firebase Auth authorizes "localhost" by default (not "127.0.0.1").
  // Verify localhost resolves cleanly on this Windows machine first.
  try {
    await httpGetJson(`http://localhost:${port}/api/health`, 1200);
    return `http://localhost:${port}`;
  } catch {
    return `http://127.0.0.1:${port}`;
  }
}

function createWindow(port, appUrl) {
  const cleanUA = getCleanChromeUserAgent();
  if (cleanUA) {
    app.userAgentFallback = cleanUA;
  }

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    title: 'Office Management',
    autoHideMenuBar: true,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Allow Firebase / Google OAuth popup windows inside Electron so window.opener receives the token;
  // send all other external links (WhatsApp, Gmail Web, Drive, mailto) to the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isOAuthPopupUrl(url, port)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          parent: mainWindow,
          modal: false,
          title: 'Sign in with Google',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWin) => {
    if (cleanUA) {
      childWin.webContents.setUserAgent(cleanUA);
    }
    childWin.webContents.setWindowOpenHandler(({ url }) => {
      if (isOAuthPopupUrl(url, port)) return { action: 'allow' };
      shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith(`http://localhost:${port}`)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.loadURL(appUrl || `http://localhost:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC API for Settings -> Drive & PDF tab
ipcMain.handle('desktop:get-paths', async () => {
  const cfg = readDesktopConfig();
  return {
    isDesktop: true,
    dataDir: DATA_DIR,
    workspaceDir: cfg.workspaceDir || resolveInitialWorkspaceDir(),
    configPath: CONFIG_FILE,
    userEnvPath: USER_ENV_FILE,
    appVersion: app.getVersion(),
  };
});

ipcMain.handle('desktop:detect-drive', async () => {
  return detectGoogleDriveManagementDir();
});

ipcMain.handle('desktop:pick-management-folder', async () => {
  const cfg = readDesktopConfig();
  const defaultPath = cfg.workspaceDir || (fs.existsSync('D:\\') ? 'D:\\' : app.getPath('documents'));
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select your Google Drive synced Office folder (we will save inside Management)',
    defaultPath,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return { canceled: true, path: '' };
  }
  const picked = path.resolve(result.filePaths[0]);
  const base = path.basename(picked).toLowerCase();
  const finalPath = base === 'management' ? picked : path.join(picked, 'Management');
  ensureDir(finalPath);
  saveDesktopConfig({ workspaceDir: finalPath });
  return { canceled: false, path: finalPath, pickedFolder: picked };
});

ipcMain.handle('desktop:save-workspace-dir', async (_event, nextDir) => {
  const clean = String(nextDir || '').trim();
  if (!clean) return { ok: false };
  const resolved = path.resolve(clean);
  ensureDir(resolved);
  saveDesktopConfig({ workspaceDir: resolved });
  return { ok: true, workspaceDir: resolved };
});

ipcMain.handle('desktop:open-folder', async (_event, targetPath) => {
  const cfg = readDesktopConfig();
  const toOpen = path.resolve(targetPath || cfg.workspaceDir || DATA_DIR);
  ensureDir(toOpen);
  await shell.openPath(toOpen);
  return { ok: true, path: toOpen };
});

// Single instance lock so clicking the desktop icon twice focuses the existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      const workspaceDir = resolveInitialWorkspaceDir();
      serverPort = await pickServerPort();
      startEmbeddedServer(serverPort, workspaceDir);
      const ready = await waitForServer(serverPort, 20000);
      if (!ready) {
        const details = lastServerStderr.trim()
          ? `\n\nDetails:\n${lastServerStderr.trim().slice(-600)}`
          : '';
        dialog.showErrorBox(
          'Office Management Startup Error',
          `The local Office Management server could not start. Please restart the app.${details}`
        );
        app.quit();
        return;
      }
      const appUrl = await resolveAppUrl(serverPort);
      createWindow(serverPort, appUrl);
    } catch (err) {
      dialog.showErrorBox('Office Management Error', String(err && err.message ? err.message : err));
      app.quit();
    }
  });

  app.on('before-quit', async (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    try {
      await postShutdownBackup(serverPort);
    } catch {
      // Never block quitting forever
    }
    if (serverProc && !serverProc.killed) {
      try {
        serverProc.kill();
      } catch {
        // Ignore already-exited child
      }
    }
    app.quit();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
