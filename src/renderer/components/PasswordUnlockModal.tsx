import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, X } from 'lucide-react';
import { GlassSwitch } from './ui/GlassControls';

interface PasswordUnlockModalProps {
  fileName: string;
  fileKind: 'pdf' | 'spreadsheet';
  error?: string | null;
  onUnlock: (password: string, stripInMemory: boolean) => void;
  onCancel: () => void;
}

/**
 * In-Memory Password Unlock Modal.
 * Zero disk persistence: password stays solely inside a short-lived React input state
 * and is cleared immediately upon submit or close.
 */
export const PasswordUnlockModal: React.FC<PasswordUnlockModalProps> = ({
  fileName,
  fileKind,
  error,
  onUnlock,
  onCancel,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [stripInMemory, setStripInMemory] = useState(true);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      setPassword('');
    };
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pwd = password;
    setPassword('');
    onUnlock(pwd, stripInMemory);
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--k-modal-backdrop)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setPassword('');
          onCancel();
        }
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="k-glass-surface k-glass-surface--elevated kinesis-pop w-full max-w-[clamp(24rem,32vw,28rem)] p-5"
        style={{ color: 'var(--text-primary)' }}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center">
              <Lock className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif-editorial text-base font-semibold" style={{ color: 'var(--text-primary)' }}>Unlock Encrypted {fileKind === 'pdf' ? 'PDF' : 'Workbook'}</h2>
              <p className="truncate font-mono text-[10.5px]" style={{ color: 'var(--k-text-secondary)' }}>
                {fileName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setPassword('');
              onCancel();
            }}
            className="k-btn h-7 w-7 !p-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div
          className="mb-3.5 flex items-center gap-2 rounded-[var(--radius-card)] border px-3 py-2 text-[0.65625rem]"
          style={{ borderColor: 'var(--sage-border)', backgroundColor: 'var(--sage-tint)', color: 'var(--text-secondary)' }}
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--k-success-ink)' }} />
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>RAM-only decryption.</strong> Password and unlocked bytes are never written to disk.
          </span>
        </div>

        {error && (
          <div
            className="mb-3 rounded-[var(--radius-control)] border px-3 py-2 text-[0.6875rem] font-medium"
            style={{ borderColor: 'var(--terracotta-border)', backgroundColor: 'var(--terracotta-tint)', color: 'var(--k-danger-ink)' }}
          >
            {error}
          </div>
        )}

        <div className="relative mb-3">
          <input
            ref={inputRef}
            type={showPassword ? 'text' : 'password'}
            value={password}
            autoComplete="off"
            spellCheck={false}
            placeholder="Enter document password…"
            onChange={(e) => setPassword(e.target.value)}
            className="k-glass-input w-full py-2.5 pr-10 pl-3 font-mono text-xs"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute top-2 right-2 rounded-full p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{ color: 'var(--text-muted)' }}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        <GlassSwitch
          compact
          label="Remove password lock strictly in memory for this session"
          checked={stripInMemory}
          onChange={setStripInMemory}
          className="mb-4"
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              setPassword('');
              onCancel();
            }}
            className="k-btn px-3.5 py-2 text-xs"
          >
            Cancel
          </button>
          <button type="submit" disabled={!password} className="k-btn k-btn-primary px-4 py-2 text-xs">
            Decrypt in Memory
          </button>
        </div>
      </form>
    </div>
  );
};
