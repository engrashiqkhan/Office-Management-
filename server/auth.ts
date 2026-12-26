import crypto from 'crypto';
import type { Request } from 'express';
import { db } from './db.ts';

const MASTER_HASH_KEY = 'master_password_hash';
const UNLOCK_TTL_MS = 10 * 60 * 1000; // 10 minutes in-memory unlock session
const unlockTokens = new Map<string, number>();

export function isEnvMasterPasswordConfigured(): boolean {
  return Boolean(process.env.OFFICE_MASTER_PASSWORD && process.env.OFFICE_MASTER_PASSWORD.trim().length > 0);
}

export function isMasterPasswordConfigured(): boolean {
  if (isEnvMasterPasswordConfigured()) return true;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(MASTER_HASH_KEY) as
    | { value: string }
    | undefined;
  return Boolean(row && row.value);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyMasterPassword(password: string): boolean {
  if (!password || typeof password !== 'string') return false;

  const envPassword = process.env.OFFICE_MASTER_PASSWORD?.trim();
  if (envPassword) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPassword, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(MASTER_HASH_KEY) as
    | { value: string }
    | undefined;
  if (!row || !row.value || !row.value.includes(':')) return false;

  const [salt, storedHex] = row.value.split(':');
  const storedBuf = Buffer.from(storedHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (storedBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(storedBuf, derivedBuf);
}

export function setupInitialMasterPassword(password: string): { ok: boolean; error?: string } {
  if (isMasterPasswordConfigured()) {
    return { ok: false, error: 'Master password is already configured.' };
  }
  if (!password || password.trim().length < 4) {
    return { ok: false, error: 'Password must be at least 4 characters.' };
  }
  const hashed = hashPassword(password);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(MASTER_HASH_KEY, hashed);
  logAudit('security', 'setup_master_password', 'settings', 'master_password', 'Initial master password configured');
  return { ok: true };
}

export function changeMasterPassword(currentPassword: string, newPassword: string): { ok: boolean; error?: string } {
  if (isEnvMasterPasswordConfigured()) {
    return { ok: false, error: 'Master password is managed by OFFICE_MASTER_PASSWORD environment variable.' };
  }
  if (!verifyMasterPassword(currentPassword)) {
    return { ok: false, error: 'Current master password is incorrect.' };
  }
  if (!newPassword || newPassword.trim().length < 4) {
    return { ok: false, error: 'New password must be at least 4 characters.' };
  }
  const hashed = hashPassword(newPassword);
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(MASTER_HASH_KEY, hashed);
  unlockTokens.clear();
  logAudit('security', 'change_master_password', 'settings', 'master_password', 'Master password updated');
  return { ok: true };
}

export function issueUnlockToken(): { token: string; expiresAt: number } {
  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = Date.now() + UNLOCK_TTL_MS;
  unlockTokens.set(token, expiresAt);
  return { token, expiresAt };
}

export function isUnlockTokenValid(token: string | undefined): boolean {
  if (!token) return false;
  const expiresAt = unlockTokens.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    unlockTokens.delete(token);
    return false;
  }
  return true;
}

export function verifyProtectedRequest(
  req: Request,
  options: { requireFreshPassword?: boolean } = {}
): { authorized: boolean; error?: string } {
  if (!isMasterPasswordConfigured()) {
    return { authorized: false, error: 'Master password must be set up first.' };
  }

  const bodyPassword = typeof req.body?.password === 'string' ? req.body.password : '';
  if (bodyPassword && verifyMasterPassword(bodyPassword)) {
    return { authorized: true };
  }

  if (options.requireFreshPassword) {
    return {
      authorized: false,
      error: 'Retyping your Master Password is strictly required for deletion.',
    };
  }

  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const headerToken = typeof req.headers['x-unlock-token'] === 'string' ? req.headers['x-unlock-token'] : undefined;
  if (isUnlockTokenValid(bearerToken || headerToken)) {
    return { authorized: true };
  }

  return { authorized: false, error: 'Master password verification required.' };
}

export function logAudit(
  moduleName: string,
  action: string,
  entityType: string,
  entityId: string | number,
  summary: string,
  details?: Record<string, unknown>
): void {
  db.prepare(
    `INSERT INTO audit_logs (created_at, module, action, entity_type, entity_id, summary, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    new Date().toISOString(),
    moduleName,
    action,
    entityType,
    String(entityId),
    summary,
    details ? JSON.stringify(details) : null
  );
}
