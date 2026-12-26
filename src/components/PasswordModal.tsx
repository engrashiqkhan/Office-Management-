import React, { useState } from 'react';
import { Lock, ShieldAlert, X } from 'lucide-react';
import { apiRequest, setInMemoryUnlockToken } from '../lib/api';
import { useT } from '../i18n/translations';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import type { Language } from '../types/office';

interface PasswordModalProps {
  lang: Language;
  open: boolean;
  mode: 'verify' | 'delete';
  actionDescription?: string;
  onClose: () => void;
  onVerified: (password: string) => Promise<void> | void;
}

export const PasswordModal: React.FC<PasswordModalProps> = ({
  lang,
  open,
  mode,
  actionDescription,
  onClose,
  onVerified,
}) => {
  const t = useT(lang);
  const [password, setPassword] = useState('');
  const [rememberSession, setRememberSession] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError(t.auth.enterPassword);
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; token: string; expiresAt: number }>('/api/auth/verify', {
        method: 'POST',
        body: { password },
      });
      if (mode !== 'delete' && rememberSession && res.token) {
        setInMemoryUnlockToken(res.token, res.expiresAt);
      }
      await onVerified(password);
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeModalBackdrop
      open={open}
      onClose={onClose}
      disabled={loading}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-lg ${
                mode === 'delete' ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'
              }`}
            >
              {mode === 'delete' ? <ShieldAlert className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {mode === 'delete' ? t.auth.deleteVerifyTitle : t.auth.verifyTitle}
              </h3>
              {actionDescription && <p className="mt-0.5 text-xs text-slate-600">{actionDescription}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label={t.common.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === 'delete' && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            {t.auth.deleteVerifyWarning}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">{t.auth.enterPassword}</label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              placeholder="••••••••"
            />
          </div>

          {mode !== 'delete' && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={rememberSession}
                onChange={(e) => setRememberSession(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-700"
              />
              <span>{t.auth.remember10m}</span>
            </label>
          )}

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={loading}
              className={`rounded-lg px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-60 ${
                mode === 'delete' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {loading ? '...' : mode === 'delete' ? t.common.delete : t.auth.verifyContinue}
            </button>
          </div>
        </form>
      </div>
    </SafeModalBackdrop>
  );
};
