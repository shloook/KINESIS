import React from 'react';
import { RotateCw, X } from 'lucide-react';
import type { WhatsAppState } from '@shared/types';
import { WhatsAppIcon } from './MonoIcons';

export const WHATSAPP_HEADER_HEIGHT = 34;

interface WhatsAppHeaderProps {
  whatsapp: WhatsAppState;
  onReload: () => void;
  onClose: () => void;
}

/**
 * Pinned 34px solid header bar for the full-width desktop WhatsApp Web CEF view.
 * Geometry matches `ComputeWhatsAppLayout()` in `native/kinesis-cef/kinesis_shared.h`
 * identically across macOS, Windows, and Linux so the conversation list and chat panes
 * fill the entire workspace side-by-side without horizontal scrollbars.
 */
export const WhatsAppHeader: React.FC<WhatsAppHeaderProps> = ({
  whatsapp,
  onReload,
  onClose,
}) => {
  return (
    <div
      aria-label="WhatsApp desktop workspace"
      className="absolute inset-0 z-[45] flex h-full w-full flex-col"
      style={{
        backgroundColor: 'var(--bg-primary)',
      }}
    >
      <header
        className="flex h-[34px] w-full shrink-0 items-center justify-between border-b px-3 select-none"
        style={{
          height: `${WHATSAPP_HEADER_HEIGHT}px`,
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <WhatsAppIcon className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate text-[0.6875rem] font-semibold tracking-tight">
            WhatsApp
          </span>
          {whatsapp.loading && (
            <span
              className="inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 font-mono text-[0.5625rem] uppercase"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--k-accent)',
              }}
              title="Loading WhatsApp Web"
            >
              loading
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={onReload}
            title="Reload WhatsApp Web"
            aria-label="Reload WhatsApp Web"
            className="k-nav-btn"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Hide WhatsApp (keeps session alive)"
            aria-label="Hide WhatsApp"
            className="k-nav-btn"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Native OS CEF WhatsApp child view occupies the full lower slot (top + 34px). */}
      <div className="min-h-0 w-full flex-1" aria-hidden="true" />
    </div>
  );
};
