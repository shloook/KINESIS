import React, { useMemo, useState } from 'react';
import { Clock, ExternalLink, Search, Trash2 } from 'lucide-react';
import type { HistoryEntry, Workspace } from '@shared/types';
import { formatRelativeTime } from '@renderer/lib/fuzzy';
import { kinesisService } from '@renderer/services/kinesisService';
import { GlassButton } from '@renderer/components/ui/GlassControls';

interface HistoryViewProps {
  history: HistoryEntry[];
  workspaces: Workspace[];
  onNavigate: (url: string) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ history, workspaces, onNavigate }) => {
  const [query, setQuery] = useState('');
  const [wsFilter, setWsFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((h) => {
      if (wsFilter !== 'all' && h.workspaceId !== wsFilter) return false;
      if (!q) return true;
      return h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q);
    });
  }, [history, query, wsFilter]);

  const wsMap = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);

  return (
    <div className="kinesis-scroll h-full w-full overflow-y-auto px-8 py-8" style={{ backgroundColor: 'var(--k-bg-base)' }}>
      <div className="mx-auto max-w-[clamp(44rem,70vw,64rem)]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-serif-editorial flex items-center gap-2 text-2xl font-normal" style={{ color: 'var(--text-primary)' }}>
              <Clock className="h-5 w-5" style={{ color: 'var(--sage)' }} />
              Browsing History
            </h1>
            <p className="mt-1 text-xs" style={{ color: 'var(--k-text-muted)' }}>
              Stored strictly locally · filterable by isolated workspace.
            </p>
          </div>
          <GlassButton
            variant="danger"
            size="sm"
            onClick={() => void kinesisService.history.clear(wsFilter === 'all' ? undefined : wsFilter)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {wsFilter === 'all' ? 'Clear All History' : 'Clear Filtered Workspace'}
          </GlassButton>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="k-glass-input flex min-w-[13.75rem] flex-1 items-center gap-2 rounded-full px-3.5 py-2">
            <Search className="h-3.5 w-3.5" style={{ color: 'var(--k-text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles or URLs…"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--k-text-primary)' }}
            />
          </div>
          <GlassButton
            size="sm"
            variant={wsFilter === 'all' ? 'primary' : 'secondary'}
            onClick={() => setWsFilter('all')}
          >
            All Workspaces
          </GlassButton>
          {workspaces.map((ws) => (
            <GlassButton
              key={ws.id}
              size="sm"
              variant={wsFilter === ws.id ? 'primary' : 'secondary'}
              onClick={() => setWsFilter(ws.id)}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ws.color }} />
              {ws.name}
            </GlassButton>
          ))}
        </div>

        <div className="space-y-1.5">
          {filtered.map((entry) => {
            const ws = wsMap.get(entry.workspaceId);
            return (
              <div
                key={entry.id}
                className="kinesis-card flex items-center justify-between gap-3 rounded-[var(--radius-card)] px-4 py-2.5"
              >
                <button
                  type="button"
                  onClick={() => onNavigate(entry.url)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate text-xs font-medium" style={{ color: 'var(--k-text-primary)' }}>
                    {entry.title}
                  </div>
                  <div className="truncate text-[10.5px]" style={{ color: 'var(--k-text-muted)' }}>
                    {entry.url}
                  </div>
                </button>
                {ws && (
                  <span
                    className="hidden items-center gap-1 rounded-full px-2 py-0.5 text-[0.625rem] sm:inline-flex"
                    style={{ backgroundColor: `${ws.color}18`, color: ws.color }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ws.color }} />
                    {ws.name}
                  </span>
                )}
                <span className="shrink-0 font-mono text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
                  {formatRelativeTime(entry.visitedAt)}
                </span>
                <GlassButton
                  size="sm"
                  onClick={() => onNavigate(entry.url)}
                  className="!h-7 !w-7 !rounded-full !p-0"
                  title="Open"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </GlassButton>
                <GlassButton
                  variant="danger"
                  size="sm"
                  onClick={() => void kinesisService.history.delete(entry.id)}
                  className="!h-7 !w-7 !rounded-full !p-0"
                  title="Delete"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </GlassButton>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-12 text-center text-xs" style={{ color: 'var(--k-text-muted)' }}>
              No history entries recorded yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
