import React, { useMemo, useState } from 'react';
import {
  Download,
  FileDown,
  FolderOpen,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { DownloadItem } from '@shared/types';
import {
  canRetryDownload,
  filterDownloads,
  formatDownloadDomain,
  formatDownloadTimestamp,
  getDownloadStatusMeta,
  type DownloadStatusFilter,
} from '@shared/downloads';
import { formatBytes } from '@renderer/lib/fuzzy';
import { kinesisService } from '@renderer/services/kinesisService';
import { GlassButton } from '@renderer/components/ui/GlassControls';

export interface DownloadsViewProps {
  downloads: DownloadItem[];
  onOpen?: (id: string) => void;
  onReveal?: (id: string) => void;
  onCancel?: (id: string) => void;
  onRetry?: (id: string) => void;
  onRemove?: (id: string) => void;
  onClearCompleted?: () => void;
  onClearAll?: () => void;
}

const STATUS_FILTERS: Array<{ value: DownloadStatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'completed', label: 'Completed' },
  { value: 'progressing', label: 'In Progress' },
  { value: 'interrupted', label: 'Failed' },
  { value: 'cancelled', label: 'Canceled' },
];

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  downloads,
  onOpen = (id) => void kinesisService.downloads.open(id),
  onReveal = (id) => void kinesisService.downloads.reveal(id),
  onCancel = (id) => void kinesisService.downloads.cancel(id),
  onRetry = (id) => void kinesisService.downloads.retry(id),
  onRemove = (id) => void kinesisService.downloads.remove(id),
  onClearCompleted = () => void kinesisService.downloads.clearCompleted(),
  onClearAll = () => void kinesisService.downloads.clearAll(),
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<DownloadStatusFilter>('all');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const safeDownloads = useMemo(() => (Array.isArray(downloads) ? downloads : []), [downloads]);

  const counts = useMemo(() => {
    const map: Record<DownloadStatusFilter, number> = {
      all: safeDownloads.length,
      completed: 0,
      progressing: 0,
      interrupted: 0,
      cancelled: 0,
    };
    for (const item of safeDownloads) {
      map[item.state] = (map[item.state] ?? 0) + 1;
    }
    return map;
  }, [safeDownloads]);

  const filtered = useMemo(
    () => filterDownloads(safeDownloads, query, statusFilter),
    [safeDownloads, query, statusFilter]
  );

  const hasFinished = safeDownloads.some((d) => d.state !== 'progressing');
  const isFiltered = query.trim().length > 0 || statusFilter !== 'all';

  return (
    <div
      className="kinesis-scroll h-full w-full overflow-y-auto px-8 py-8"
      style={{ backgroundColor: 'var(--k-bg-base)', color: 'var(--k-text-primary)' }}
    >
      <div className="mx-auto max-w-[clamp(44rem,72vw,68rem)]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1
              className="font-serif-editorial flex items-center gap-2 text-2xl font-normal"
              style={{ color: 'var(--text-primary)' }}
            >
              <Download className="h-5 w-5" style={{ color: 'var(--k-accent)' }} />
              Downloads
            </h1>
            <p className="mt-1 text-xs" style={{ color: 'var(--k-text-muted)' }}>
              Stored locally on this device · {safeDownloads.length}{' '}
              {safeDownloads.length === 1 ? 'item' : 'items'} · zero telemetry.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasFinished && !confirmClearAll && (
              <GlassButton size="sm" onClick={onClearCompleted}>
                Clear Finished
              </GlassButton>
            )}
            {safeDownloads.length > 0 && !confirmClearAll && (
              <GlassButton
                variant="danger"
                size="sm"
                onClick={() => setConfirmClearAll(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear All
              </GlassButton>
            )}
            {confirmClearAll && (
              <div
                className="flex items-center gap-2 rounded-full border px-3 py-1"
                style={{
                  borderColor: 'var(--k-danger)',
                  backgroundColor: 'var(--k-bg-elevated)',
                }}
              >
                <span className="text-[0.6875rem] font-medium" style={{ color: 'var(--k-text-primary)' }}>
                  Clear all download history?
                </span>
                <GlassButton
                  size="sm"
                  onClick={() => setConfirmClearAll(false)}
                  className="!h-6 !px-2.5"
                >
                  Cancel
                </GlassButton>
                <GlassButton
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setConfirmClearAll(false);
                    onClearAll();
                  }}
                  className="!h-6 !px-2.5"
                >
                  Confirm Clear
                </GlassButton>
              </div>
            )}
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="k-glass-input flex min-w-[14rem] flex-1 items-center gap-2 rounded-full px-3.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--k-text-muted)' }} />
            <input
              type="text"
              aria-label="Search downloads"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search file names or source domains…"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--k-text-primary)' }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="opacity-65 transition-opacity hover:opacity-100"
                style={{ color: 'var(--k-text-muted)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter downloads by status">
            {STATUS_FILTERS.map((f) => {
              const active = statusFilter === f.value;
              return (
                <GlassButton
                  key={f.value}
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  aria-pressed={active}
                  onClick={() => setStatusFilter(f.value)}
                >
                  <span>{f.label}</span>
                  <span className="font-mono text-[0.625rem] opacity-75">{counts[f.value]}</span>
                </GlassButton>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          {filtered.map((dl) => {
            const meta = getDownloadStatusMeta(dl.state);
            const pct =
              dl.totalBytes > 0
                ? Math.min(100, Math.round((dl.receivedBytes / dl.totalBytes) * 100))
                : 0;
            const badgeColor =
              meta.tone === 'success'
                ? 'var(--k-success-ink)'
                : meta.tone === 'accent'
                  ? 'var(--k-accent)'
                  : meta.tone === 'danger'
                    ? 'var(--k-danger-ink)'
                    : 'var(--k-text-muted)';
            const domain = formatDownloadDomain(dl.url);
            const sizeLabel =
              dl.state === 'progressing' && dl.totalBytes > 0
                ? `${formatBytes(dl.receivedBytes)} / ${formatBytes(dl.totalBytes)} (${pct}%)`
                : formatBytes(dl.receivedBytes || dl.totalBytes);

            return (
              <div
                key={dl.id}
                className="kinesis-card rounded-[var(--radius-card)] px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border"
                    style={{
                      borderColor: 'var(--k-border)',
                      backgroundColor: 'var(--k-bg-elevated)',
                      color: badgeColor,
                    }}
                  >
                    <FileDown className="h-4.5 w-4.5" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="truncate text-[0.8125rem] font-semibold"
                        style={{ color: 'var(--k-text-primary)' }}
                        title={dl.filename}
                      >
                        {dl.filename}
                      </span>
                      <span
                        className="rounded-full border px-2 py-0.5 font-mono text-[0.59375rem] font-semibold uppercase"
                        style={{
                          borderColor: 'var(--k-border)',
                          backgroundColor: 'var(--k-bg-elevated)',
                          color: badgeColor,
                        }}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <div
                      className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.6875rem]"
                      style={{ color: 'var(--k-text-muted)' }}
                    >
                      <span className="max-w-[20rem] truncate" title={dl.url}>
                        {domain}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{sizeLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{formatDownloadTimestamp(dl.startedAt)}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {dl.state === 'completed' && (
                      <>
                        <GlassButton
                          size="sm"
                          onClick={() => onOpen(dl.id)}
                          title="Open file"
                        >
                          Open
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          onClick={() => onReveal(dl.id)}
                          title="Show in Folder"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Show in Folder</span>
                        </GlassButton>
                      </>
                    )}
                    {dl.state === 'progressing' && (
                      <GlassButton
                        variant="danger"
                        size="sm"
                        onClick={() => onCancel(dl.id)}
                        title="Cancel download"
                      >
                        <X className="h-3.5 w-3.5" />
                        Cancel
                      </GlassButton>
                    )}
                    {canRetryDownload(dl) && (
                      <GlassButton
                        size="sm"
                        onClick={() => onRetry(dl.id)}
                        title="Retry download"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retry
                      </GlassButton>
                    )}
                    <GlassButton
                      variant="danger"
                      size="sm"
                      onClick={() => onRemove(dl.id)}
                      className="!h-7 !w-7 !rounded-full !p-0"
                      aria-label={`Remove ${dl.filename}`}
                      title="Remove from list"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </GlassButton>
                  </div>
                </div>

                {dl.state === 'progressing' && (
                  <div
                    className="mt-2.5 h-1.5 overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--border-subtle)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${pct}%`, backgroundColor: 'var(--k-accent)' }}
                    />
                  </div>
                )}
              </div>
            );
          })}

          {filtered.length === 0 && (
            <div
              className="kinesis-card flex flex-col items-center justify-center rounded-[var(--radius-panel)] px-6 py-14 text-center"
              style={{ color: 'var(--k-text-muted)' }}
            >
              <Download className="mb-3 h-7 w-7 opacity-60" style={{ color: 'var(--k-accent)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                {safeDownloads.length === 0 ? 'No downloads yet' : 'No matching downloads'}
              </div>
              <p className="mt-1 max-w-sm text-xs" style={{ color: 'var(--k-text-muted)' }}>
                {safeDownloads.length === 0
                  ? 'Files you download in Kinesis are recorded locally here with zero telemetry.'
                  : 'Try another file name, source domain, or status filter.'}
              </p>
              {isFiltered && safeDownloads.length > 0 && (
                <GlassButton
                  size="sm"
                  className="mt-4"
                  onClick={() => {
                    setQuery('');
                    setStatusFilter('all');
                  }}
                >
                  Clear Filters
                </GlassButton>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
