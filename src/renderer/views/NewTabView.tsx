import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  Command,
  Lock,
  Search,
  Terminal,
} from 'lucide-react';
import type { Bookmark, HistoryEntry, Workspace } from '@shared/types';
import type { SearchEngineProvider } from '@shared/search';
import { INTERNAL_ROUTES } from '@shared/urls';
import { classifyOmniboxInput, resolveOmniboxTarget } from '@shared/routing/omniboxRouter';
import type { VoiceSearchController } from '@renderer/hooks/useVoiceSearch';
import { ProviderLineIcon, SiteLineIcon } from '@renderer/components/MonoIcons';
import { SearchProviderDropdown } from '@renderer/components/SearchProviderDropdown';
import { InlineVoiceStrip, VoiceMicButton } from '@renderer/components/VoiceWaveIndicator';
import { useHoverGlow } from '@renderer/hooks/useHoverGlow';
import { useQuickAccess } from '@renderer/hooks/useQuickAccess';

interface NewTabViewProps {
  workspace: Workspace;
  bookmarks: Bookmark[];
  history: HistoryEntry[];
  omniboxHistoryBookmarksEnabled: boolean;
  searchEngines: SearchEngineProvider[];
  activeSearchEngine: SearchEngineProvider;
  hasWallpaper?: boolean;
  onNavigate: (url: string) => void;
  onOpenCommandPalette: () => void;
  voice: VoiceSearchController;
  onToggleConsole: () => void;
}

export const NewTabView: React.FC<NewTabViewProps> = ({
  workspace,
  bookmarks,
  history,
  omniboxHistoryBookmarksEnabled,
  searchEngines,
  activeSearchEngine,
  hasWallpaper = false,
  onNavigate,
  onOpenCommandPalette,
  voice,
  onToggleConsole,
}) => {
  const [query, setQuery] = useState('');
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const glow = useHoverGlow<HTMLButtonElement>();
  const { online, shortcuts } = useQuickAccess(bookmarks, 6);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (voice.phase === 'listening') {
      void voice.finish();
      return;
    }
    if (voice.isActive) return;
    const raw = query.trim();
    if (!raw) return;
    const target = resolveOmniboxTarget(raw, {
      providers: searchEngines,
      activeEngineId: activeSearchEngine.id,
      bookmarks,
      history,
      enableHistoryBookmarks: omniboxHistoryBookmarksEnabled,
    });
    console.log('[omnibox]', raw, '->', target);
    onNavigate(target);
  };

  const liveRoute = query.trim()
    ? classifyOmniboxInput(query, {
        providers: searchEngines,
        activeEngineId: activeSearchEngine.id,
        bookmarks,
        history,
        enableHistoryBookmarks: omniboxHistoryBookmarksEnabled,
      })
    : null;

  return (
    <div
      className="kinesis-scroll relative flex h-full w-full flex-col items-center overflow-y-auto px-8 py-12"
      style={{ backgroundColor: 'transparent', color: 'var(--text-primary)' }}
    >
      <div className="w-full max-w-[clamp(32rem,64vw,52rem)] flex-1 space-y-10">
        {/* Calm Editorial Header */}
        <div className="flex flex-col items-center text-center">
          <div
            className="mb-4 inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-[0.6875rem] font-medium"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
              boxShadow: 'var(--shadow-soft)',
            }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--sage)' }} />
            <span>{workspace.name}</span>
            <span style={{ opacity: 0.4 }}>·</span>
            <Lock className="h-2.5 w-2.5" style={{ color: 'var(--sage)' }} />
            <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>{workspace.partition}</span>
          </div>

          <h1
            className="font-serif-editorial font-normal tracking-tight tabular-nums"
            style={{ fontSize: 'var(--text-clock)', lineHeight: 1.04, color: 'var(--fg-primary)' }}
          >
            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </h1>
          <p className="mt-2 text-[0.71875rem] font-medium tracking-[0.14em] uppercase" style={{ color: 'var(--text-muted)' }}>
            {now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
        </div>

        {/* Split Search Bar Row: elevated z-50 stacking context so dropdown renders cleanly above tiles */}
        <form onSubmit={handleSearch} className="relative z-50 space-y-2">
          <div className="search-bar-row">
            <div className="relative z-50 shrink-0">
              <button
                type="button"
                onClick={() => setProviderMenuOpen((v) => !v)}
                title={`Switch search provider (${activeSearchEngine.name} !${activeSearchEngine.keyword})`}
                className="search-engine-pill"
              >
                <ProviderLineIcon id={activeSearchEngine.id} className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">{activeSearchEngine.name}</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-75" />
              </button>
              {providerMenuOpen && (
                <SearchProviderDropdown
                  engines={searchEngines}
                  activeEngineId={activeSearchEngine.id}
                  onClose={() => setProviderMenuOpen(false)}
                  onOpenSettings={() => onNavigate(INTERNAL_ROUTES.settings.url)}
                />
              )}
            </div>

            <div className="search-input-container" data-voice-phase={voice.phase}>
              {voice.phase !== 'idle' ? (
                <InlineVoiceStrip voice={voice} variant="hero" />
              ) : (
                <>
                  <Search className="h-4 w-4 shrink-0 opacity-75" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ${activeSearchEngine.name} or enter URL…`}
                    className="search-input"
                  />
                </>
              )}
              <VoiceMicButton
                phase={voice.phase}
                onClick={() => void voice.toggle('newtab')}
              />
              <button
                type="button"
                onClick={onOpenCommandPalette}
                title="Command Palette (⌘K)"
                className="flex h-[1.875rem] shrink-0 items-center gap-1 rounded-full px-2.5 font-mono text-[0.625rem] transition-colors hover:bg-[var(--bg-surface)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <Command className="h-3 w-3" />
                K
              </button>
            </div>
          </div>

          {voice.phase === 'idle' && liveRoute && liveRoute.kind !== 'search' && (
            <div className="flex justify-center">
              <span
                className="k-glass-control inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[0.65625rem]"
                style={{ color: 'var(--text-primary)' }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--sage)' }} />
                <span style={{ color: 'var(--text-muted)' }}>
                  {liveRoute.kind === 'internal'
                    ? 'Direct route'
                    : liveRoute.kind === 'bang-search'
                      ? liveRoute.label
                      : liveRoute.subKind === 'local-dev'
                        ? 'Local dev'
                        : 'Direct URL'}
                  :
                </span>
                <span className="max-w-[27.5rem] truncate">{liveRoute.resolvedUrl}</span>
              </span>
            </div>
          )}
        </form>

        {/* Dynamic Quick Access Grid (live shortcuts when online, contrast-adaptive over wallpaper) */}
        <div>
          <div className="mb-3 flex items-center justify-between px-0.5">
            <div className="flex items-center gap-2">
              <span
                className="text-[0.65625rem] font-semibold tracking-[0.12em] uppercase"
                style={{ color: hasWallpaper ? 'var(--text-primary)' : 'var(--text-muted)' }}
              >
                Quick Access
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[0.5625rem] font-semibold uppercase"
                style={{
                  borderColor: online ? 'var(--sage-border)' : 'var(--border-subtle)',
                  backgroundColor: hasWallpaper ? 'var(--bg-elevated)' : 'transparent',
                  color: online ? 'var(--k-success-ink)' : 'var(--text-muted)',
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: online ? 'var(--k-success)' : 'var(--text-muted)' }}
                />
                {online ? 'Live' : 'Offline'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate(INTERNAL_ROUTES.bookmarks.url)}
              className="flex items-center gap-0.5 rounded-full px-2.5 py-0.5 text-[0.65625rem] font-medium transition-colors hover:bg-[var(--bg-surface)]"
              style={{ color: hasWallpaper ? 'var(--text-primary)' : 'var(--text-secondary)' }}
            >
              Bookmarks
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>

          <div className="flex flex-wrap items-start justify-center gap-4 sm:grid sm:grid-cols-6 sm:justify-items-center">
            {shortcuts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.url)}
                onPointerMove={glow.onPointerMove}
                className="k-hover-radial group flex w-[5rem] flex-col items-center gap-1.5 rounded-[var(--radius-panel)] p-2 text-center transition-colors duration-[200ms] ease-[var(--ease-kinesis)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]"
                style={{
                  backgroundColor: hasWallpaper ? 'var(--surface-elevated)' : 'transparent',
                }}
              >
                <SiteLineIcon
                  url={item.url}
                  size={48}
                  className="h-12 w-12 shrink-0"
                  style={{ color: 'var(--fg-primary)', shapeRendering: 'geometricPrecision' }}
                />
                <div
                  className="w-full truncate font-medium"
                  style={{ fontSize: 'var(--text-xs)', color: 'var(--fg-primary)' }}
                >
                  {item.title}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      <footer className="mt-8 flex items-center gap-3 font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>
        <span>Kinesis · Local-First · Zero Telemetry</span>
        <button
          type="button"
          onClick={onToggleConsole}
          className="flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-colors hover:bg-[var(--bg-surface)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Terminal className="h-3 w-3" />
          Console
        </button>
      </footer>
    </div>
  );
};
