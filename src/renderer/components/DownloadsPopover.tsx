import React from 'react';
import { FolderOpen, FileDown, X } from 'lucide-react';
import type { DownloadItem } from '@shared/types';
import { formatBytes } from '@renderer/lib/fuzzy';
import { kinesisService } from '@renderer/services/kinesisService';
import { GlassButton } from './ui/GlassControls';

interface DownloadsPopoverProps {
  downloads: DownloadItem[];
  onClose: () => void;
  onOpenDownloadsPage?: () => void;
}

export const DownloadsPopover: React.FC<DownloadsPopoverProps> = ({
  downloads,
  onClose,
  onOpenDownloadsPage,
}) => {
  return (
    <div
      className="fixed inset-0 z-50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="k-glass-surface k-glass-surface--elevated kinesis-pop absolute top-[5.5rem] right-14 w-[clamp(18rem,22vw,22rem)] p-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-semibold" style={{ color: 'var(--k-text-primary)' }}>
            Downloads ({downloads.length})
          </span>
          <GlassButton
            size="sm"
            onClick={() => void kinesisService.downloads.clearCompleted()}
          >
            Clear finished
          </GlassButton>
        </div>

        <div className="kinesis-scroll max-h-[260px] space-y-1.5 overflow-y-auto">
          {downloads.map((dl) => {
            const pct = dl.totalBytes > 0 ? Math.min(100, Math.round((dl.receivedBytes / dl.totalBytes) * 100)) : 0;
            return (
              <div
                key={dl.id}
                className="rounded-[var(--radius-card)] border p-3"
                style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}
              >
                <div className="flex items-center gap-2">
                  <FileDown className="h-4 w-4 shrink-0" style={{ color: 'var(--k-accent)' }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium" style={{ color: 'var(--k-text-primary)' }}>
                      {dl.filename}
                    </div>
                    <div className="text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
                      {dl.state === 'progressing'
                        ? `${formatBytes(dl.receivedBytes)} / ${formatBytes(dl.totalBytes)} (${pct}%)`
                        : `${dl.state} · ${formatBytes(dl.receivedBytes || dl.totalBytes)}`}
                    </div>
                  </div>
                  {dl.state === 'completed' ? (
                    <div className="flex items-center gap-1">
                      <GlassButton
                        size="sm"
                        onClick={() => void kinesisService.downloads.open(dl.id)}
                        className="!h-6.5 !px-2 text-[10px]"
                        title="Open file"
                      >
                        Open
                      </GlassButton>
                      <GlassButton
                        size="sm"
                        onClick={() => void kinesisService.downloads.reveal(dl.id)}
                        className="!h-6.5 !w-6.5 !p-0"
                        title="Show in folder"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </GlassButton>
                    </div>
                  ) : dl.state === 'progressing' ? (
                    <GlassButton
                      variant="danger"
                      size="sm"
                      onClick={() => void kinesisService.downloads.cancel(dl.id)}
                      className="!h-6.5 !w-6.5 !p-0"
                      title="Cancel"
                    >
                      <X className="h-3.5 w-3.5" />
                    </GlassButton>
                  ) : null}
                </div>
                {dl.state === 'progressing' && (
                  <div className="mt-2 h-1 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border-subtle)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${pct}%`, backgroundColor: 'var(--k-accent)' }}
                    />
                  </div>
                )}
              </div>
            );
          })}
          {downloads.length === 0 && (
            <div className="py-5 text-center text-[0.6875rem]" style={{ color: 'var(--k-text-muted)' }}>
              No downloads yet.
            </div>
          )}
        </div>

        {onOpenDownloadsPage && (
          <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--k-border)' }}>
            <GlassButton size="sm" className="w-full justify-center" onClick={onOpenDownloadsPage}>
              Open Downloads Page
            </GlassButton>
          </div>
        )}
      </div>
    </div>
  );
};
