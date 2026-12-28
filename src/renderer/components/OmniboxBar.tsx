import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Download,
  FileDown,
  Globe,
  History,
  Home,
  Lock,
  MoreVertical,
  Printer,
  RotateCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Terminal,
  Unlock,
  X,
} from 'lucide-react';
import { BookmarkStarIcon, NavBrandIcon, ProviderLineIcon } from './MonoIcons';
import type {
  Bookmark as BookmarkItem,
  DevToolsMode,
  HistoryEntry,
  OmniboxSuggestion,
  ShieldStats,
  Tab,
} from '@shared/types';
import type { SearchEngineProvider } from '@shared/search';
import { findProviderByKeyword } from '@shared/search';
import {
  INTERNAL_ROUTES,
  formatDisplayUrl,
  isInternalUrl,
  isSecureUrl,
} from '@shared/urls';
import { classifyOmniboxInput, resolveOmniboxTarget } from '@shared/routing/omniboxRouter';
import { fuzzyScore } from '@renderer/lib/fuzzy';

interface OmniboxBarProps {
  activeTab: Tab;
  allTabs: Tab[];
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  omniboxHistoryBookmarksEnabled: boolean;
  shield: ShieldStats;
  searchEngines: SearchEngineProvider[];
  activeSearchEngine: SearchEngineProvider;
  devToolsMode: DevToolsMode;
  consoleOpen: boolean;
  downloadsCount: number;
  isBookmarked: boolean;
  focusToken: number;
  onOverlayChange: (open: boolean) => void;
  onNavigate: (input: string) => void;
  onActivateTab: (tabId: string) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: (hard?: boolean) => void;
  onStop: () => void;
  onHome: () => void;
  onToggleBookmark: () => void;
  onToggleShieldPopover: (anchorEl: HTMLElement) => void;
  onToggleDownloadsPopover: () => void;
  onOpenRoute: (url: string) => void;
  onPrint: () => void;
  onPrintToPdf: () => void;
  onToggleConsole: () => void;
  onCycleDevTools: () => void;
  onResetZoom: () => void;
}

export const OmniboxBar: React.FC<OmniboxBarProps> = ({
  activeTab,
  allTabs,
  bookmarks,
  history,
  omniboxHistoryBookmarksEnabled,
  shield,
  searchEngines,
  activeSearchEngine,
  devToolsMode,
  consoleOpen,
  downloadsCount,
  isBookmarked,
  focusToken,
  onOverlayChange,
  onNavigate,
  onActivateTab,
  onBack,
  onForward,
  onReload,
  onStop,
  onHome,
  onToggleBookmark,
  onToggleShieldPopover,
  onToggleDownloadsPopover,
  onOpenRoute,
  onPrint,
  onPrintToPdf,
  onToggleConsole,
  onCycleDevTools,
  onResetZoom,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [hasTyped, setHasTyped] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [value, setValue] = useState(formatDisplayUrl(activeTab.url));
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [userPickedSuggestion, setUserPickedSuggestion] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!focused) {
      setValue(formatDisplayUrl(activeTab.url));
    }
  }, [activeTab.id, activeTab.url, focused]);

  useEffect(() => {
    if (focusToken > 0) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [focusToken]);

  const security = isSecureUrl(activeTab.url);

  // Live bang detection for instant visual badge feedback
  const matchedBangProvider = useMemo(() => {
    const m = value.trim().match(/^!([a-z0-9-_]+)\s+(.+)$/i);
    if (!m) return null;
    return findProviderByKeyword(searchEngines, m[1]) ?? null;
  }, [searchEngines, value]);

  const bangPreviewText = useMemo(() => {
    const hints = searchEngines.slice(0, 4).map((p) => `!${p.keyword}`).join(', ');
    return hints;
  }, [searchEngines]);

  const suggestions = useMemo<OmniboxSuggestion[]>(() => {
    if (!focused || !hasTyped) return [];
    const q = value.trim();
    if (!q) return [];
    const list: Array<OmniboxSuggestion & { score: number }> = [];

    if (q) {
      const classified = classifyOmniboxInput(q, {
        providers: searchEngines,
        activeEngineId: activeSearchEngine.id,
        bookmarks,
        history,
        enableHistoryBookmarks: omniboxHistoryBookmarksEnabled,
      });

      if (classified.kind === 'bang-search') {
        list.push({
          id: 'bang-search',
          kind: 'search',
          title: classified.query,
          subtitle: `Search ${classified.provider.name} via !${classified.provider.keyword}`,
          url: q,
          score: 1350,
        });
      } else if (classified.kind === 'internal') {
        list.push({
          id: 'resolved-internal',
          kind: 'internal',
          title: classified.label,
          subtitle: classified.resolvedUrl,
          url: q,
          score: 1350,
        });
      } else if (classified.kind === 'url') {
        list.push({
          id: 'direct-url',
          kind: 'url',
          title: classified.resolvedUrl,
          subtitle:
            classified.subKind === 'exact-alias'
              ? 'Direct app alias (bypasses search)'
              : classified.subKind === 'local-dev'
                ? 'Local development endpoint (bypasses search)'
                : classified.subKind === 'bookmark-history'
                  ? 'Bookmark / history match (bypasses search)'
                  : 'Navigate directly (bypasses search)',
          url: q,
          score: 2000,
        });
        // Explicit secondary option if the user actually meant to search this literal term/host
        list.push({
          id: 'search-query',
          kind: 'search',
          title: q,
          subtitle: `Search ${activeSearchEngine.name} for "${q}"`,
          url: `!${activeSearchEngine.keyword} ${q}`,
          score: 880,
        });
      } else {
        list.push({
          id: 'search-query',
          kind: 'search',
          title: q,
          subtitle: `Search ${activeSearchEngine.name} · bangs: ${bangPreviewText}`,
          url: q,
          score: 1200,
        });
      }
    }

    for (const [key, route] of Object.entries(INTERNAL_ROUTES)) {
      const res = fuzzyScore(q, `${route.title} ${route.url} ${route.subtitle}`);
      if (res.matched) {
        list.push({
          id: `int-${key}`,
          kind: 'internal',
          title: route.title,
          subtitle: route.url,
          url: route.url,
          score: q ? res.score + 80 : 300,
        });
      }
    }

    for (const tab of allTabs) {
      if (tab.id === activeTab.id || isInternalUrl(tab.url)) continue;
      const res = fuzzyScore(q, `${tab.title} ${tab.url}`);
      if (res.matched) {
        list.push({
          id: `tab-${tab.id}`,
          kind: 'tab',
          title: tab.title,
          subtitle: `Switch to open tab · ${tab.url}`,
          tabId: tab.id,
          score: res.score + 160,
        });
      }
    }

    for (const bm of bookmarks) {
      const res = fuzzyScore(q, `${bm.title} ${bm.url} ${bm.folder}`);
      if (res.matched) {
        list.push({
          id: `bm-${bm.id}`,
          kind: 'bookmark',
          title: bm.title,
          subtitle: bm.url,
          url: bm.url,
          score: res.score + 120,
        });
      }
    }

    for (const h of history.slice(0, 120)) {
      const res = fuzzyScore(q, `${h.title} ${h.url}`);
      if (res.matched) {
        list.push({
          id: `hist-${h.id}`,
          kind: 'history',
          title: h.title,
          subtitle: h.url,
          url: h.url,
          score: res.score + 40,
        });
      }
    }

    const seen = new Set<string>();
    return list
      .sort((a, b) => b.score - a.score)
      .filter((item) => {
        const key =
          item.kind === 'search'
            ? item.id
            : item.tabId
              ? `tab:${item.tabId}`
              : item.url ?? item.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 8);
  }, [activeSearchEngine.id, activeSearchEngine.name, activeTab.id, allTabs, bangPreviewText, bookmarks, focused, hasTyped, history, omniboxHistoryBookmarksEnabled, searchEngines, value]);

  useEffect(() => {
    onOverlayChange((focused && hasTyped && suggestions.length > 0) || menuOpen);
  }, [focused, hasTyped, menuOpen, onOverlayChange, suggestions.length]);

  useEffect(() => {
    setSelectedIdx(0);
    setUserPickedSuggestion(false);
  }, [value, focused]);

  const closeOmnibox = () => {
    setFocused(false);
    setHasTyped(false);
    setUserPickedSuggestion(false);
    onOverlayChange(false);
    inputRef.current?.blur();
  };

  const submitRawInput = (rawInput: string) => {
    const target = resolveOmniboxTarget(rawInput, {
      providers: searchEngines,
      activeEngineId: activeSearchEngine.id,
      bookmarks,
      history,
      enableHistoryBookmarks: omniboxHistoryBookmarksEnabled,
    });
    console.log('[omnibox]', rawInput, '->', target);
    onNavigate(target);
    closeOmnibox();
  };

  const commitSuggestion = (item: OmniboxSuggestion) => {
    if (item.kind === 'tab' && item.tabId) {
      onActivateTab(item.tabId);
      closeOmnibox();
    } else if (item.url) {
      submitRawInput(item.url);
    } else {
      submitRawInput(value);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = userPickedSuggestion ? suggestions[selectedIdx] : undefined;
    if (chosen && value.trim()) {
      commitSuggestion(chosen);
    } else {
      submitRawInput(value);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setUserPickedSuggestion(true);
      setSelectedIdx((i) => (suggestions.length ? (i + 1) % suggestions.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setUserPickedSuggestion(true);
      setSelectedIdx((i) => (suggestions.length ? (i - 1 + suggestions.length) % suggestions.length : 0));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setValue(formatDisplayUrl(activeTab.url));
      closeOmnibox();
    }
  };

  return (
    <div
      className="kinesis-frosted relative z-40 flex h-[44px] w-full shrink-0 items-center gap-1.5 border-b px-2.5"
      style={{
        borderColor: 'var(--k-glass-border)',
      }}
    >
      {/* Navigation buttons */}
      <div className="flex shrink-0 items-center gap-0.5">
        <NavIconBtn
          label="Back (⌘[)"
          disabled={!activeTab.canGoBack}
          onClick={onBack}
          icon={<ArrowLeft className="h-3.5 w-3.5" />}
        />
        <NavIconBtn
          label="Forward (⌘])"
          disabled={!activeTab.canGoForward}
          onClick={onForward}
          icon={<ArrowRight className="h-3.5 w-3.5" />}
        />
        <NavIconBtn
          label={activeTab.loading ? 'Stop loading' : 'Reload (⌘R)'}
          onClick={() => (activeTab.loading ? onStop() : onReload(false))}
          icon={activeTab.loading ? <X className="h-3.5 w-3.5" /> : <RotateCw className="h-3.5 w-3.5" />}
        />
        <NavIconBtn label="Home" onClick={onHome} icon={<Home className="h-3.5 w-3.5" />} />
      </div>

      {/* Omnibox input */}
      <div className="relative flex min-w-0 flex-1 items-center">
        <form
          onSubmit={handleSubmit}
          className="kinesis-omnibox-pill relative flex h-[30px] w-full items-center gap-2 rounded-full border px-3.5 transition-all duration-[200ms] ease-[var(--ease-kinesis)]"
          style={{
            background: 'var(--bg-input)',
            borderColor: focused ? 'var(--ws-accent)' : 'var(--border-subtle)',
          }}
        >
          {matchedBangProvider ? (
            <span
              className="flex h-4 shrink-0 items-center gap-1 rounded-full border px-1.5 font-mono text-[0.59375rem] font-semibold"
              style={{ borderColor: 'var(--terracotta-border)', backgroundColor: 'var(--terracotta-tint)', color: 'var(--text-primary)' }}
            >
              <ProviderLineIcon id={matchedBangProvider.id} className="h-2.5 w-2.5" />
              !{matchedBangProvider.keyword}
            </span>
          ) : (
            <span className="shrink-0" title={`Connection: ${security}`}>
              {security === 'secure' && <Lock className="h-3.5 w-3.5" style={{ color: 'var(--k-teal)' }} />}
              {security === 'insecure' && <Unlock className="h-3.5 w-3.5" style={{ color: 'var(--k-warning)' }} />}
              {security === 'internal' && <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--k-accent)' }} />}
              {security === 'neutral' && <Search className="h-3.5 w-3.5" style={{ color: 'var(--k-text-muted)' }} />}
            </span>
          )}

          <input
            ref={inputRef}
            type="text"
            value={value}
            spellCheck={false}
            placeholder="Enter URL or search…"
            onChange={(e) => {
              setUserPickedSuggestion(false);
              setHasTyped(e.target.value.trim().length > 0);
              setValue(e.target.value);
            }}
            onFocus={(e) => {
              setFocused(true);
              setHasTyped(false);
              e.currentTarget.select();
            }}
            onBlur={() => {
              window.setTimeout(() => {
                setFocused(false);
                setHasTyped(false);
              }, 140);
            }}
            onKeyDown={handleKeyDown}
            className="kinesis-omnibox-input w-full min-w-0 bg-transparent text-[0.75rem] outline-none placeholder:font-sans placeholder:opacity-60"
            style={{ color: 'var(--k-text-primary)' }}
          />

          {activeTab.zoomFactor !== 1 && (
            <button
              type="button"
              onClick={onResetZoom}
              title="Reset zoom (⌘0)"
              className="shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[0.625rem]"
              style={{
                borderColor: 'var(--k-border)',
                backgroundColor: 'var(--k-bg-surface)',
                color: 'var(--k-text-secondary)',
              }}
            >
              {Math.round(activeTab.zoomFactor * 100)}%
            </button>
          )}

          {!isInternalUrl(activeTab.url) && (
            <button
              type="button"
              onClick={onToggleBookmark}
              title={isBookmarked ? 'Remove bookmark (⌘D)' : 'Bookmark page (⌘D)'}
              aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark page'}
              aria-pressed={isBookmarked}
              className="shrink-0 rounded-full p-0.5 transition-all duration-[200ms] ease-[var(--ease-kinesis)] hover:-translate-y-px active:scale-[0.95]"
              style={{ color: isBookmarked ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
            >
              <BookmarkStarIcon filled={isBookmarked} className="h-4 w-4" />
            </button>
          )}
        </form>

        {focused && hasTyped && suggestions.length > 0 && (
          <div
            className="k-glass-surface k-glass-surface--elevated kinesis-pop absolute top-[2.375rem] right-0 left-0 z-50 overflow-hidden rounded-[var(--radius-card)] p-2"
          >
            {suggestions.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitSuggestion(item);
                  }}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className="flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  }}
                >
                  <SuggestionIcon kind={item.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[0.75rem] font-medium" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </div>
                    <div className="truncate font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>
                      {item.subtitle}
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-full border px-2 py-0.5 font-mono text-[0.5625rem] uppercase"
                    style={{
                      borderColor: active ? 'var(--sage-border)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--sage-tint)' : 'var(--bg-surface)',
                      color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {item.kind}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={(e) => onToggleShieldPopover(e.currentTarget)}
          title={shield.enabled ? 'Kinesis Privacy Shield (Protected)' : 'Kinesis Privacy Shield (Paused)'}
          className="flex h-[1.75rem] items-center gap-1 rounded-full border px-2.5 text-[0.65625rem] font-semibold transition-colors"
          style={{
            backgroundColor: shield.enabled ? 'var(--sage-tint)' : 'var(--terracotta-tint)',
            borderColor: shield.enabled ? 'var(--sage-border)' : 'var(--terracotta-border)',
            color: shield.enabled ? 'var(--k-success-ink)' : 'var(--k-warning-ink)',
          }}
        >
          {shield.enabled ? <NavBrandIcon kind="shield" className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
          <span className="font-mono text-[10px] tabular-nums">
            {activeTab.blockedCount > 0 ? activeTab.blockedCount : shield.totalBlocked}
          </span>
        </button>

        {downloadsCount > 0 && (
          <NavIconBtn
            label="Downloads"
            onClick={onToggleDownloadsPopover}
            icon={<Download className="h-3.5 w-3.5" />}
            active
          />
        )}

        <NavIconBtn
          label="Offline Document Library (PDF & Excel)"
          onClick={() => onOpenRoute(INTERNAL_ROUTES.docs.url)}
          icon={<NavBrandIcon kind="docs" className="h-4 w-4" />}
          active={activeTab.url === INTERNAL_ROUTES.docs.url}
        />

        <NavIconBtn
          label="Smart Form Autofill (AES-256)"
          onClick={() => onOpenRoute(INTERNAL_ROUTES.autofill.url)}
          icon={<NavBrandIcon kind="autofill" className="h-4 w-4" />}
          active={activeTab.url === INTERNAL_ROUTES.autofill.url}
        />

        <NavIconBtn
          label="Memory Graph (kinesis://memory)"
          onClick={() => onOpenRoute(INTERNAL_ROUTES.memory.url)}
          icon={<NavBrandIcon kind="memory" className="h-4 w-4" />}
          active={activeTab.url === INTERNAL_ROUTES.memory.url}
        />

        <NavIconBtn
          label="Plugins & Themes Hub (⌘⇧P)"
          onClick={() => onOpenRoute(INTERNAL_ROUTES.plugins.url)}
          icon={<NavBrandIcon kind="hub" className="h-4 w-4" />}
          active={activeTab.url === INTERNAL_ROUTES.plugins.url}
        />

        <NavIconBtn
          label={`Kinesis Dev Console (${consoleOpen ? 'Open' : 'Closed'})`}
          onClick={onToggleConsole}
          icon={<Terminal className="h-3.5 w-3.5" />}
          active={consoleOpen}
        />

        <button
          type="button"
          onClick={onCycleDevTools}
          title={`Chromium DevTools: ${devToolsMode} (click to cycle)`}
          className="k-nav-btn font-mono text-[10px] font-semibold"
          data-active={devToolsMode !== 'closed'}
        >
          <span>DT</span>
        </button>

        <NavIconBtn
          label="Settings (⌘,)"
          onClick={() => onOpenRoute(INTERNAL_ROUTES.settings.url)}
          icon={<Settings className="h-3.5 w-3.5" />}
          active={activeTab.url === INTERNAL_ROUTES.settings.url}
        />

        {/* Chrome-style Browser Menu with Native Print... */}
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            title="Browser menu"
            aria-label="Browser menu"
            aria-expanded={menuOpen}
            data-active={menuOpen ? 'true' : 'false'}
            onClick={() => setMenuOpen((v) => !v)}
            className="k-nav-btn"
          >
            <MoreVertical className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div
              className="search-provider-dropdown kinesis-pop absolute top-[calc(100%+0.5rem)] right-0 z-[90] w-[14.5rem]"
              role="menu"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onPrint();
                }}
                className="provider-item text-[0.75rem] font-medium"
              >
                <span className="flex items-center gap-2">
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print…</span>
                </span>
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>⌘P</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onPrintToPdf();
                }}
                className="provider-item text-[0.75rem] font-medium"
              >
                <span className="flex items-center gap-2">
                  <FileDown className="h-3.5 w-3.5" />
                  <span>Save as PDF…</span>
                </span>
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>⌘⇧E</span>
              </button>
              <div className="dropdown-divider" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoute(INTERNAL_ROUTES.bookmarks.url);
                }}
                className="provider-item text-[0.75rem]"
              >
                <span className="flex items-center gap-2">
                  <NavBrandIcon kind="saved" className="h-3.5 w-3.5" />
                  <span>Bookmarks</span>
                </span>
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>⌘⇧O</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoute(INTERNAL_ROUTES.history.url);
                }}
                className="provider-item text-[0.75rem]"
              >
                <span className="flex items-center gap-2">
                  <NavBrandIcon kind="history" className="h-3.5 w-3.5" />
                  <span>History</span>
                </span>
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>⌘H</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoute(INTERNAL_ROUTES.downloads.url);
                }}
                className="provider-item text-[0.75rem]"
              >
                <span className="flex items-center gap-2">
                  <NavBrandIcon kind="downloads" className="h-3.5 w-3.5" />
                  <span>Downloads</span>
                </span>
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>{downloadsCount > 0 ? downloadsCount : ''}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoute(INTERNAL_ROUTES.privacy.url);
                }}
                className="provider-item text-[0.75rem]"
              >
                <span className="flex items-center gap-2">
                  <NavBrandIcon kind="shield" className="h-3.5 w-3.5" />
                  <span>Privacy Shield</span>
                </span>
              </button>
              <div className="dropdown-divider" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoute(INTERNAL_ROUTES.settings.url);
                }}
                className="provider-item text-[0.75rem]"
              >
                <span className="flex items-center gap-2">
                  <Settings className="h-3.5 w-3.5" />
                  <span>Settings</span>
                </span>
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>⌘,</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Loading hairline indicator */}
      {activeTab.loading && (
        <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] overflow-hidden">
          <div
            className="kinesis-loading-bar h-full w-1/3 rounded-full"
            style={{
              background: 'linear-gradient(90deg, transparent, var(--k-accent), var(--k-teal), transparent)',
            }}
          />
        </div>
      )}
    </div>
  );
};

function NavIconBtn({
  icon,
  label,
  disabled,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-active={active ? 'true' : 'false'}
      className="k-nav-btn"
    >
      {icon}
    </button>
  );
}

function SuggestionIcon({ kind }: { kind: OmniboxSuggestion['kind'] }) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  if (kind === 'search') return <Search className={cls} style={{ color: 'var(--k-accent)' }} />;
  if (kind === 'bookmark') return <Bookmark className={cls} style={{ color: 'var(--k-warning)' }} />;
  if (kind === 'history') return <History className={cls} style={{ color: 'var(--k-text-muted)' }} />;
  if (kind === 'internal') return <Sparkles className={cls} style={{ color: 'var(--k-teal)' }} />;
  if (kind === 'tab') return <Globe className={cls} style={{ color: 'var(--k-teal)' }} />;
  return <Globe className={cls} style={{ color: 'var(--k-text-secondary)' }} />;
}
