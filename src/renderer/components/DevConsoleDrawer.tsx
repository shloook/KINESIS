import React, { useState } from 'react';
import {
  ChevronRight,
  Clock,
  PanelBottom,
  PanelRight,
  ExternalLink,
  Puzzle,
  Shield,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConsoleLogEntry,
  DevToolsMode,
  PluginHookTrace,
  ShieldStats,
} from '@shared/types';
import { cn } from '@renderer/lib/cn';
import { kinesisService } from '@renderer/services/kinesisService';
import { TimeTravelPanel } from './TimeTravelPanel';

interface DevConsoleDrawerProps {
  activeTabId: string;
  logs: ConsoleLogEntry[];
  shield: ShieldStats;
  pluginTraces: PluginHookTrace[];
  devToolsMode: DevToolsMode;
  onClose: () => void;
}

type DrawerTab = 'console' | 'timetravel' | 'shield' | 'plugins';

export const DevConsoleDrawer: React.FC<DevConsoleDrawerProps> = ({
  activeTabId,
  logs,
  shield,
  pluginTraces,
  devToolsMode,
  onClose,
}) => {
  const [tab, setTab] = useState<DrawerTab>('console');
  const [expr, setExpr] = useState('');
  const [history, setHistory] = useState<string[]>([]);

  const handleEval = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = expr.trim();
    if (!code) return;
    setHistory((prev) => [code, ...prev.slice(0, 19)]);
    setExpr('');
    await kinesisService.devtools.evalInTab(code);
  };

  return (
    <section
      className="kinesis-frosted flex h-[clamp(13rem,24vh,17rem)] w-full shrink-0 flex-col border-t"
      style={{
        borderColor: 'var(--glass-border-color)',
      }}
    >
      {/* Toolbar */}
      <div
        className="flex h-[2.125rem] shrink-0 items-center justify-between border-b px-3"
        style={{ borderColor: 'var(--glass-border-color)' }}
      >
        <div className="flex items-center gap-1">
          <TabBtn
            active={tab === 'console'}
            onClick={() => setTab('console')}
            icon={<Terminal className="h-3 w-3" />}
            label={`Console (${logs.length})`}
          />
          <TabBtn
            active={tab === 'timetravel'}
            onClick={() => setTab('timetravel')}
            icon={<Clock className="h-3 w-3" />}
            label="Time Travel"
          />
          <TabBtn
            active={tab === 'shield'}
            onClick={() => setTab('shield')}
            icon={<Shield className="h-3 w-3" />}
            label={`Blocked (${shield.recentBlocked.length})`}
          />
          <TabBtn
            active={tab === 'plugins'}
            onClick={() => setTab('plugins')}
            icon={<Puzzle className="h-3 w-3" />}
            label={`Plugin Hooks (${pluginTraces.length})`}
          />
        </div>

        <div className="flex items-center gap-1">
          <span className="mr-1 hidden text-[10px] sm:inline" style={{ color: 'var(--k-text-muted)' }}>
            Chromium DevTools:
          </span>
          <button
            type="button"
            title="Dock DevTools Bottom"
            onClick={() => void kinesisService.devtools.setMode(devToolsMode === 'bottom' ? 'closed' : 'bottom')}
            className="rounded-full p-1 hover:bg-[var(--bg-surface-hover)]"
            style={{ color: devToolsMode === 'bottom' ? 'var(--sage)' : 'var(--text-secondary)' }}
          >
            <PanelBottom className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Dock DevTools Right"
            onClick={() => void kinesisService.devtools.setMode(devToolsMode === 'right' ? 'closed' : 'right')}
            className="rounded-full p-1 hover:bg-[var(--bg-surface-hover)]"
            style={{ color: devToolsMode === 'right' ? 'var(--sage)' : 'var(--text-secondary)' }}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Detach DevTools Window"
            onClick={() => void kinesisService.devtools.setMode(devToolsMode === 'detached' ? 'closed' : 'detached')}
            className="rounded-full p-1 hover:bg-[var(--bg-surface-hover)]"
            style={{ color: devToolsMode === 'detached' ? 'var(--sage)' : 'var(--text-secondary)' }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1 h-3.5 w-[1px]" style={{ backgroundColor: 'var(--k-border)' }} />

          {tab === 'console' && (
            <button
              type="button"
              title="Clear console"
              onClick={() => void kinesisService.devtools.clearConsole()}
              className="rounded-full p-1 hover:bg-[var(--bg-surface-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Close drawer"
            onClick={onClose}
            className="rounded-full p-1 hover:bg-[var(--bg-surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      {tab === 'timetravel' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <TimeTravelPanel activeTabId={activeTabId} />
        </div>
      ) : (
      <div className="kinesis-scroll selectable flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px]">
        {tab === 'console' && (
          <div className="space-y-1">
            {logs.length === 0 ? (
              <div className="py-6 text-center opacity-50">
                No console messages yet. Evaluate JavaScript below or browse a page.
              </div>
            ) : (
              logs.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start gap-2 rounded-[var(--radius-control)] px-2.5 py-1 hover:bg-[var(--bg-surface)]"
                  style={{
                    color:
                      entry.level === 'error'
                        ? 'var(--k-danger)'
                        : entry.level === 'warn'
                          ? 'var(--k-warning)'
                          : entry.level === 'ipc'
                            ? 'var(--k-accent)'
                            : 'var(--k-text-primary)',
                  }}
                >
                  <span className="shrink-0 opacity-45">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span className="shrink-0 rounded-full px-1.5 text-[0.5625rem] uppercase opacity-80" style={{ backgroundColor: 'var(--bg-surface)' }}>
                    {entry.level}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{entry.message}</span>
                  <span className="hidden shrink-0 max-w-[180px] truncate text-[10px] opacity-40 md:inline">
                    {entry.source}
                    {entry.line ? `:${entry.line}` : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'shield' && (
          <div className="space-y-1">
            {shield.recentBlocked.length === 0 ? (
              <div className="py-6 text-center opacity-50">
                No blocked requests yet. Visit a site with ads/trackers or test a rule in kinesis://privacy.
              </div>
            ) : (
              shield.recentBlocked.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-1 hover:bg-[var(--bg-surface)]"
                >
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                    style={{
                      backgroundColor: 'var(--k-bg-surface)',
                      color:
                        ev.category === 'ad'
                          ? 'var(--k-danger)'
                          : ev.category === 'tracker'
                            ? 'var(--k-warning)'
                            : ev.category === 'fingerprint'
                              ? 'var(--k-warning)'
                              : 'var(--k-accent)',
                    }}
                  >
                    {ev.category}
                  </span>
                  <span className="shrink-0 font-medium" style={{ color: 'var(--k-text-primary)' }}>
                    {ev.host}
                  </span>
                  <span className="min-w-0 flex-1 truncate opacity-55">{ev.url}</span>
                  <span className="shrink-0 text-[10px] opacity-45">{ev.rule}</span>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'plugins' && (
          <div className="space-y-1">
            {pluginTraces.length === 0 ? (
              <div className="py-6 text-center opacity-50">
                No plugin hook invocations recorded yet. Switch tabs, apply themes, or run plugin commands.
              </div>
            ) : (
              pluginTraces.map((tr) => (
                <div
                  key={tr.id}
                  className="flex items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-1 hover:bg-[var(--bg-surface)]"
                >
                  <span className="shrink-0 opacity-45">
                    {new Date(tr.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[9px]"
                    style={{ backgroundColor: 'var(--k-accent-soft)', color: 'var(--k-accent)' }}
                  >
                    {tr.hook}
                  </span>
                  <span className="shrink-0 font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                    {tr.pluginName}
                  </span>
                  <span className="min-w-0 flex-1 truncate opacity-70">{tr.detail}</span>
                  <span className="shrink-0 opacity-45">{tr.durationMs}ms</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      )}

      {/* Eval input bar (console tab) */}
      {tab === 'console' && (
        <form
          onSubmit={handleEval}
          className="flex h-[32px] shrink-0 items-center gap-2 border-t px-3 font-mono text-xs"
          style={{
            borderColor: 'var(--k-border)',
            backgroundColor: 'var(--k-bg-input)',
          }}
        >
          <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--k-accent)' }} />
          <input
            type="text"
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && history.length > 0 && !expr) {
                setExpr(history[0]);
              }
            }}
            placeholder="Evaluate JS in active tab (e.g. document.title, navigator.doNotTrack)…"
            className="w-full bg-transparent text-[11.5px] outline-none placeholder:opacity-45"
            style={{ color: 'var(--k-text-primary)' }}
          />
        </form>
      )}
    </section>
  );
};

function TabBtn({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors')}
      style={{
        backgroundColor: active ? 'var(--k-accent-soft)' : 'transparent',
        color: active ? 'var(--k-accent)' : 'var(--k-text-secondary)',
      }}
    >
      {icon}
      {label}
    </button>
  );
}
