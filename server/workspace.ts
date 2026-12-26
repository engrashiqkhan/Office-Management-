import fs from 'fs';
import os from 'os';
import path from 'path';

export const FILE_AUTHOR_NAME = 'Engineering Team';
export const FILE_AUTHOR_MOBILE = '';
export const FILE_AUTHOR_METADATA = 'Engineering & Technical Advisory Team';
export const FILE_AUTHOR_FOOTER = 'Engineering Team';

const DEFAULT_WORKSPACE = path.resolve(
  process.cwd(),
  process.env.OFFICE_WORKSPACE_DIR || 'Office Management'
);

export const WORKSPACE_SUBDIRS = {
  projects: '01_Projects',
  courtCases: '02_Court_Cases',
  companies: '03_Companies',
  reports: '04_Generated_Reports',
  dailyReports: '05_Daily_WhatsApp_Reports',
  snapshots: '06_DB_Snapshots',
  instant: '07_Instant_Work',
} as const;

export function sanitizeFolderSegment(input: string, maxLen = 48): string {
  const cleaned = input
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return (cleaned || 'Item').slice(0, maxLen);
}

export function resolveSafeWorkspacePath(workspaceDir: string, relativePath: string): string {
  const baseDir = path.resolve(workspaceDir || DEFAULT_WORKSPACE);
  const resolved = path.resolve(baseDir, relativePath);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid workspace path outside configured directory');
  }
  return resolved;
}

export function ensureWorkspaceStructure(customDir?: string): string {
  const baseDir = path.resolve(customDir && customDir.trim() ? customDir.trim() : DEFAULT_WORKSPACE);
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  for (const sub of Object.values(WORKSPACE_SUBDIRS)) {
    const subPath = path.join(baseDir, sub);
    if (!fs.existsSync(subPath)) {
      fs.mkdirSync(subPath, { recursive: true });
    }
  }
  const readmePath = path.join(baseDir, 'README_GOOGLE_DRIVE_SYNC.txt');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      [
        'Office Management — Google Drive Synced Workspace',
        `Author: ${FILE_AUTHOR_METADATA}`,
        '',
        'Folder Structure:',
        '  01_Projects/               - Project & Site documents (PPA, MoU, submissions)',
        '  02_Court_Cases/            - Scanned Orders, RG, Petitions, Exhibits, Certified Copies',
        '  03_Companies/              - Limited & Proprietorship compliance documents',
        '  04_Generated_Reports/      - Auto-generated PDF and Word (.docx) reports',
        '  05_Daily_WhatsApp_Reports/ - Archived Day Close text & image reports',
        '  06_DB_Snapshots/           - Clean atomic SQLite (.sqlite) & JSON snapshots',
        '  07_Instant_Work/           - Attachments for ad-hoc/instant tasks',
        '',
        'NOTE: Active SQLite writes run on local app data and export clean atomic snapshots',
        'to 06_DB_Snapshots/ so Google Drive sync never locks or corrupts live database files.',
      ].join('\n'),
      'utf8'
    );
  }
  return baseDir;
}

export function atomicWriteFile(targetPath: string, data: Buffer | string): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, targetPath);
}

export function deriveCompanyInitials(companyName: string): string {
  const cleaned = (companyName || '').trim();
  if (!cleaned) return 'COMP';
  const stopWords = new Set(['of', 'the', 'and', 'for', 'in', 'to', 'a', 'an', 'at', 'by', '&']);
  const tokens = cleaned
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !stopWords.has(t.toLowerCase()));
  if (tokens.length === 0) return 'COMP';
  if (tokens.length === 1) return tokens[0].slice(0, 4).toUpperCase();
  return tokens
    .map((t) => t[0].toUpperCase())
    .join('')
    .slice(0, 8);
}

export function deriveProjectShortCode(title: string, fallbackCode = 'PRJ'): string {
  const cleaned = (title || '').trim();
  if (!cleaned) return fallbackCode;
  const stopWords = new Set(['of', 'the', 'and', 'for', 'in', 'to', 'a', 'an', 'with', 'on', '&']);
  const tokens = cleaned
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && !stopWords.has(t.toLowerCase()));
  if (tokens.length === 0) return fallbackCode;
  if (tokens.length === 1) return tokens[0].slice(0, 6).toUpperCase();
  return tokens
    .slice(0, 4)
    .map((t) => t[0].toUpperCase())
    .join('');
}

export function extractThanaGrSuggestion(
  thanaCaseNo?: string | null,
  thanaCaseDate?: string | null,
  fallbackYear?: number | null
): string {
  const raw = (thanaCaseNo || '').trim();
  const dt = (thanaCaseDate || '').trim();
  const dateYearMatch = /^(\d{4})-\d{2}-\d{2}$/.exec(dt);
  const year = dateYearMatch ? Number(dateYearMatch[1]) : fallbackYear || new Date().getFullYear();
  if (!raw) return `GR /${year}`;

  const slashMatch = /(?:mamla\s*no\.?\s*|fir\s*no\.?\s*|case\s*no\.?\s*|gr\s*)?(\d+)\s*\/\s*(\d{4}|\d{2})/i.exec(raw);
  if (slashMatch) {
    const num = slashMatch[1];
    const yr = slashMatch[2].length === 2 ? `20${slashMatch[2]}` : slashMatch[2];
    return `GR ${num}/${yr}`;
  }

  const numMatch = /(\d+)/.exec(raw);
  if (numMatch) {
    const rawNum = numMatch[1];
    const formattedNum = rawNum.length === 1 ? `0${rawNum}` : rawNum;
    return `GR ${formattedNum}/${year}`;
  }
  return `GR ${raw}/${year}`;
}

export function listDriveSnapshots(workspaceDir: string): Array<{
  filename: string;
  fullPath: string;
  sizeBytes: number;
  modifiedAt: string;
  kind: 'sqlite' | 'json' | 'manifest';
}> {
  const baseDir = ensureWorkspaceStructure(workspaceDir);
  const snapDir = path.join(baseDir, WORKSPACE_SUBDIRS.snapshots);
  if (!fs.existsSync(snapDir)) return [];
  const entries = fs.readdirSync(snapDir);
  const items: Array<{
    filename: string;
    fullPath: string;
    sizeBytes: number;
    modifiedAt: string;
    kind: 'sqlite' | 'json' | 'manifest';
  }> = [];
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const fullPath = path.join(snapDir, name);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) continue;
    const kind = name.endsWith('.sqlite')
      ? 'sqlite'
      : name === 'workspace_manifest.json'
        ? 'manifest'
        : name.endsWith('.json')
          ? 'json'
          : null;
    if (!kind) continue;
    items.push({
      filename: name,
      fullPath,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      kind,
    });
  }
  return items.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export function getLanAccessUrls(port: number): Array<{ interfaceName: string; ip: string; url: string }> {
  const nets = os.networkInterfaces();
  const results: Array<{ interfaceName: string; ip: string; url: string }> = [];
  for (const [name, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        results.push({
          interfaceName: name,
          ip: net.address,
          url: `http://${net.address}:${port}`,
        });
      }
    }
  }
  return results;
}

const FUZZY_OFFICE_REGEX = /(?:^|[\s_\-.])(o+f+i*c+e+|ofice|offce|oficce|offiec|ofc)(?:$|[\s_\-.]|s\b|file|work|doc)/i;

const PREFERRED_DEFAULT_MANAGEMENT_DIR =
  'D:\\Official Data\\Software or Database\\Office Management\\Management';

export function detectGoogleDriveManagementDir(): {
  found: boolean;
  suggestedPath: string;
  matchedFolder: string;
  candidates: Array<{ folder: string; managementPath: string; score: number; source: string; hasSnapshot: boolean }>;
} {
  const candidates: Array<{ folder: string; managementPath: string; score: number; source: string; hasSnapshot: boolean }> = [];
  const home = os.homedir();
  const seen = new Set<string>();

  try {
    if (fs.existsSync(PREFERRED_DEFAULT_MANAGEMENT_DIR)) {
      const hasSnapshot = fs.existsSync(
        path.join(PREFERRED_DEFAULT_MANAGEMENT_DIR, WORKSPACE_SUBDIRS.snapshots, 'office_management_latest.sqlite')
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
    // Continue scanning fallback locations
  }

  const roots: Array<{ dir: string; source: string; bonus: number }> = [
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
          const hasSnapshot = fs.existsSync(path.join(mgmtPath, WORKSPACE_SUBDIRS.snapshots, 'office_management_latest.sqlite'));
          if (hasSnapshot) score += 200; // Always prioritize a folder that actually contains an existing backup!
          candidates.push({
            folder: fullDir,
            managementPath: mgmtPath,
            score,
            source: root.source,
            hasSnapshot,
          });
        }
      }
    } catch {
      // Skip unreadable drives/folders safely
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
