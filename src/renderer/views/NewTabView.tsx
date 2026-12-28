import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Command,
  Image as ImageIcon,
  Lock,
  Moon,
  Search,
  Sun,
  Terminal,
} from 'lucide-react';
import type { Bookmark, HistoryEntry, WallpaperSettings, Workspace } from '@shared/types';
import type { SearchEngineProvider } from '@shared/search';
import { WALLPAPER_PRESETS } from '@shared/defaults';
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
  wallpaper?: WallpaperSettings;
  onSelectWallpaperPreset?: (presetId: string) => void;
  onUpdateWallpaper?: (patch: Partial<WallpaperSettings>) => void;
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
  wallpaper,
  onSelectWallpaperPreset,
  onUpdateWallpaper,
  onNavigate,
  onOpenCommandPalette,
  voice,
  onToggleConsole,
}) => {
  const [query, setQuery] = useState('');
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [wallpaperMenuOpen, setWallpaperMenuOpen] = useState(false);
  const wallpaperMenuRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const glow = useHoverGlow<HTMLButtonElement>();
  const { shortcuts } = useQuickAccess(bookmarks, 6);
  const photoPresets = WALLPAPER_PRESETS.filter((p) => Boolean(p.imageUrl));

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!wallpaperMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wallpaperMenuRef.current && !wallpaperMenuRef.current.contains(e.target as Node)) {
        setWallpaperMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWallpaperMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [wallpaperMenuOpen]);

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

        {/* Quick Access Grid (transparent icon-only shortcuts over wallpaper) */}
        <div>
          <div className="mb-3 flex items-center justify-between px-0.5">
            <span
              className="text-[0.65625rem] font-semibold tracking-[0.12em] uppercase"
              style={{ color: hasWallpaper ? 'var(--fg-primary)' : 'var(--text-muted)' }}
            >
              Quick Access
            </span>
            <button
              type="button"
              onClick={() => onNavigate(INTERNAL_ROUTES.bookmarks.url)}
              className="flex items-center gap-0.5 rounded-full px-2.5 py-0.5 text-[0.65625rem] font-medium transition-colors hover:bg-[var(--bg-surface)]"
              style={{
                color: hasWallpaper ? 'var(--fg-primary)' : 'var(--text-secondary)',
                backgroundColor: hasWallpaper ? 'var(--bg-elevated)' : 'transparent',
              }}
            >
              Bookmarks
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 sm:grid sm:grid-cols-6 sm:justify-items-center">
            {shortcuts.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-label={item.title}
                title={item.title}
                onClick={() => onNavigate(item.url)}
                onPointerMove={glow.onPointerMove}
                className="k-hover-radial group flex w-[5rem] items-center justify-center rounded-[var(--radius-panel)] p-2 transition-colors duration-[200ms] ease-[var(--ease-kinesis)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]"
                style={{ backgroundColor: 'transparent' }}
              >
                <SiteLineIcon
                  url={item.url}
                  size={48}
                  className="h-12 w-12 shrink-0"
                  style={{ color: 'var(--fg-primary)', shapeRendering: 'geometricPrecision' }}
                />
              </button>
            ))}
          </div>
        </div>
      </div>

      <footer
        className="mt-8 flex items-center gap-3 rounded-full px-3 py-1 font-mono text-[0.625rem]"
        style={{
          color: hasWallpaper ? 'var(--text-secondary)' : 'var(--text-muted)',
          backgroundColor: hasWallpaper ? 'var(--bg-elevated)' : 'transparent',
          border: hasWallpaper ? '1px solid var(--border-subtle)' : '1px solid transparent',
        }}
      >
        <span>Kinesis · Local-First · Zero Telemetry</span>
        {onSelectWallpaperPreset && (
          <div ref={wallpaperMenuRef} className="relative">
            <button
              type="button"
              aria-expanded={wallpaperMenuOpen}
              onClick={() => setWallpaperMenuOpen((v) => !v)}
              className="flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-sans text-[0.65625rem] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                borderColor: wallpaperMenuOpen ? 'var(--accent-primary)' : 'var(--border-strong)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
              }}
            >
              <ImageIcon className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} />
              Wallpaper
            </button>

            {wallpaperMenuOpen && (
              <div
                className="kinesis-pop absolute right-0 bottom-8 z-50 w-[20rem] rounded-[var(--radius-panel)] border p-3 font-sans"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-popover)',
                }}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span
                    className="text-[0.65625rem] font-semibold tracking-wider uppercase"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Appearance &amp; Wallpaper
                  </span>
                  <div className="flex items-center gap-1.5">
                    {hasWallpaper && onUpdateWallpaper && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateWallpaper({ enabled: false });
                          setWallpaperMenuOpen(false);
                        }}
                        className="rounded-full px-2 py-0.5 text-[0.625rem] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Off
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setWallpaperMenuOpen(false);
                        onNavigate(INTERNAL_ROUTES.settings.url);
                      }}
                      className="rounded-full px-2 py-0.5 text-[0.625rem] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      Settings
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {photoPresets.map((preset) => {
                    const active =
                      Boolean(wallpaper?.enabled) &&
                      wallpaper?.mode === 'gradient' &&
                      wallpaper?.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSelectWallpaperPreset(preset.id)}
                        className="isolate overflow-hidden rounded-[var(--radius-card)] border text-left transition-colors hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]"
                        style={{
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: 'var(--bg-surface)',
                        }}
                      >
                        <div className="relative h-12 w-full overflow-hidden">
                          <img
                            src={preset.imageUrl}
                            alt={preset.description ?? preset.name}
                            className="h-full w-full object-cover"
                          />
                          {preset.mode && (
                            <span
                              className="absolute top-1 right-1 flex h-4.5 w-4.5 items-center justify-center rounded-full"
                              aria-label={preset.mode === 'light' ? 'Light theme' : 'Dark theme'}
                              title={preset.mode === 'light' ? 'Light theme' : 'Dark theme'}
                              style={{
                                backgroundColor: preset.mode === 'light' ? '#F4F0E8' : '#141719',
                                color: preset.mode === 'light' ? '#1E1D1A' : '#EEF0F2',
                              }}
                            >
                              {preset.mode === 'light' ? (
                                <Sun className="h-2.5 w-2.5" aria-hidden="true" />
                              ) : (
                                <Moon className="h-2.5 w-2.5" aria-hidden="true" />
                              )}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {preset.accentColor && (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: preset.accentColor }}
                                aria-hidden="true"
                              />
                            )}
                            <span
                              className="truncate text-[0.65625rem] font-medium"
                              style={{ color: active ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                            >
                              {preset.name}
                            </span>
                          </div>
                          {active && (
                            <Check
                              className="h-3 w-3 shrink-0"
                              style={{ color: 'var(--accent-primary)' }}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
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
