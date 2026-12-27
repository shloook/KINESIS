import React from 'react';
import { Maximize2, Minimize2, RotateCw, X } from 'lucide-react';
import type { WhatsAppState } from '@shared/types';
import { WhatsAppIcon } from './MonoIcons';

interface WhatsAppHeaderProps {
  whatsapp: WhatsAppState;
  onToggleExpand: () => void;
  onReload: () => void;
  onClose: () => void;
}

/**
 * Fixed 34px OLED header bar rendered directly above the persistent WhatsApp
 * Embedded sidebar header for the isolated WhatsApp Web CEF view, providing a full-window expansion toggle, reload, and hide controls.
 */
export const WhatsAppHeader: React.FC<WhatsAppHeaderProps> = ({
  whatsapp,
  onToggleExpand,
  onReload,
  onClose,
}) => {
  return (
    <div
      className="kinesis-frosted absolute top-0 left-0 z-[35] flex h-[2.125rem] items-center justify-between border-b px-2.5 select-none"
      style={{
        width: whatsapp.expanded ? '100%' : `${Math.max(300, whatsapp.panelWidth || 356)}px`,
        borderColor: 'var(--glass-border-color)',
        borderRight: whatsapp.expanded ? 'none' : '1px solid var(--glass-border-color)',
        color: 'var(--text-primary)',
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <WhatsAppIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate text-[11px] font-semibold tracking-tight">WhatsApp</span>
        <span
          className="font-mono text-[9.5px] uppercase"
          style={{ color: 'var(--text-muted)' }}
        >
          {whatsapp.loading ? 'loading' : whatsapp.expanded ? 'full view' : 'sidebar'}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onToggleExpand}
          title={whatsapp.expanded ? 'Collapse to sidebar' : 'Expand to full window'}
          aria-label={whatsapp.expanded ? 'Collapse WhatsApp to sidebar' : 'Expand WhatsApp to full window'}
          data-active={whatsapp.expanded ? 'true' : 'false'}
          className="k-nav-btn"
        >
          {whatsapp.expanded ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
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
          title="Hide WhatsApp panel (keeps session alive)"
          aria-label="Hide WhatsApp panel"
          className="k-nav-btn"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
