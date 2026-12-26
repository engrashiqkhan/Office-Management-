import React, { useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface ProtectedOverrideInputProps {
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  autoHint?: string;
  placeholder?: string;
  inputType?: 'text' | 'date';
  onPasswordVerified: (password: string) => void;
  verifiedPassword?: string;
}

/**
 * Displays an auto-generated code or statutory due date with a "Manual Override 🔒" trigger.
 * Editing requires verifying the Master Password first, keeping defaults clean and safeguarded.
 */
export const ProtectedOverrideInput: React.FC<ProtectedOverrideInputProps> = ({
  label,
  value,
  onChange,
  autoHint,
  placeholder,
  inputType = 'text',
  onPasswordVerified,
  verifiedPassword = '',
}) => {
  const [unlocked, setUnlocked] = useState(Boolean(verifiedPassword));
  const [promptOpen, setPromptOpen] = useState(false);
  const [pwInput, setPwInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [err, setErr] = useState('');

  const handleVerify = async () => {
    if (!pwInput.trim()) {
      setErr('Enter Master Password.');
      return;
    }
    setVerifying(true);
    setErr('');
    try {
      await apiRequest('/api/auth/verify', {
        method: 'POST',
        body: { password: pwInput, remember10m: false },
      });
      onPasswordVerified(pwInput);
      setUnlocked(true);
      setPromptOpen(false);
      setPwInput('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Incorrect Master Password.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-slate-700">{label}</label>
        {!unlocked ? (
          <button
            type="button"
            onClick={() => {
              setPromptOpen((p) => !p);
              setErr('');
            }}
            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
          >
            <Lock className="h-2.5 w-2.5" /> Manual Override
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
            <Unlock className="h-2.5 w-2.5" /> Override Unlocked
          </span>
        )}
      </div>

      <input
        type={inputType}
        value={value}
        readOnly={!unlocked}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full rounded border px-3 py-1.5 text-sm ${
          unlocked
            ? 'border-amber-400 bg-white text-slate-900'
            : 'border-slate-200 bg-slate-100 text-slate-600 cursor-not-allowed'
        }`}
      />
      {autoHint && <p className="text-[10px] text-slate-500">{autoHint}</p>}

      {promptOpen && !unlocked && (
        <div className="rounded border border-amber-200 bg-amber-50 p-2.5 space-y-2">
          <div className="text-[11px] font-semibold text-amber-900">
            Enter Master Password to manually customize {label}:
          </div>
          <div className="flex items-center gap-2">
            <input
              type="password"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleVerify();
                }
              }}
              placeholder="Master Password"
              className="flex-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-xs"
            />
            <button
              type="button"
              disabled={verifying}
              onClick={handleVerify}
              className="rounded bg-amber-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
            >
              {verifying ? '...' : 'Unlock'}
            </button>
          </div>
          {err && <div className="text-[11px] text-red-700">{err}</div>}
        </div>
      )}
    </div>
  );
};
