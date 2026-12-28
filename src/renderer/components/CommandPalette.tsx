import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Clock,
  Command,
  Copy,
  Crosshair,
  Download,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  MessageCircle,
  Moon,
  Network,
  Pin,
  Plus,
  Printer,
  Puzzle,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Sun,
  Terminal,
  Trash2,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import { ProviderLineIcon } from './MonoIcons';
import type { BrowserSnapshot, Tab } from '@shared/types';
import type { GraphNode } from '@shared/ipc-contracts';
import { INTERNAL_ROUTES } from '@shared/urls';
import { classifyOmniboxInput, resolveOmniboxTarget } from '@shared/routing/omniboxRouter';
import { kinesisService } from '@renderer/services/kinesisService';
import { graphService } from '@renderer/services/graphService';
import { fuzzyScore } from '@renderer/lib/fuzzy';

interface PaletteAction {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  snapshot: BrowserSnapshot;
  activeTab: Tab;
  onClose: () => void;
  onToggleConsole: () => void;
  onOpenNewWorkspace: () => void;
  onOpenPrint: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  snapshot,
  activeTab,
  onClose,
  onToggleConsole,
  onOpenNewWorkspace,
  onOpenPrint,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [memoryHits, setMemoryHits] = useState<GraphNode[]>([]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Live Neural Context & Memory Graph recall inside Ctrl-K / Cmd-K
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setMemoryHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void graphService
        .searchNodes(q, { limit: 6 })
        .then((res) => {
          if (!cancelled) setMemoryHits(res);
        })
        .catch(() => {
          if (!cancelled) setMemoryHits([]);
        });
    }, 110);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const allActions = useMemo<PaletteAction[]>(() => {
    const actions: PaletteAction[] = [
      {
        id: 'new-tab',
        group: 'Actions',
        title: 'New Tab',
        subtitle: 'Open a fresh Kinesis start page',
        shortcut: '⌘T',
        icon: <Plus className="h-4 w-4" />,
        run: () => void kinesisService.tabs.create(INTERNAL_ROUTES.newtab.url),
      },
      {
        id: 'close-tab',
        group: 'Actions',
        title: 'Close Active Tab',
        subtitle: activeTab.title,
        shortcut: '⌘W',
        icon: <X className="h-4 w-4" />,
        run: () => void kinesisService.tabs.close(activeTab.id),
      },
      {
        id: 'reopen-tab',
        group: 'Actions',
        title: 'Reopen Last Closed Tab',
        subtitle: snapshot.canReopenClosedTab ? 'Restore previously closed tab' : 'Nothing to restore',
        shortcut: '⌘⇧T',
        icon: <RotateCcw className="h-4 w-4" />,
        run: () => void kinesisService.tabs.reopenClosed(),
      },
      {
        id: 'print-page',
        group: 'Actions',
        title: 'Print…',
        subtitle: 'Open print preview with orientation, paper size, margins & color options',
        shortcut: '⌘P',
        icon: <Printer className="h-4 w-4" />,
        run: onOpenPrint,
      },
      {
        id: 'export-pdf',
        group: 'Actions',
        title: 'Save as PDF…',
        subtitle: 'Export active tab via printToPDF preserving dark/light theme',
        shortcut: '⌘⇧E',
        icon: <FileText className="h-4 w-4" />,
        run: () => void kinesisService.tabs.printToPDF(activeTab.id),
      },
      {
        id: 'pin-tab',
        group: 'Actions',
        title: activeTab.pinned ? 'Unpin Current Tab' : 'Pin Current Tab',
        subtitle: activeTab.title,
        icon: <Pin className="h-4 w-4" />,
        run: () => void kinesisService.tabs.togglePin(activeTab.id),
      },
      {
        id: 'duplicate-tab',
        group: 'Actions',
        title: 'Duplicate Current Tab',
        subtitle: activeTab.title,
        icon: <Copy className="h-4 w-4" />,
        run: () => void kinesisService.tabs.duplicate(activeTab.id),
      },
      {
        id: 'mute-tab',
        group: 'Actions',
        title: activeTab.muted ? 'Unmute Active Tab' : 'Mute Active Tab',
        subtitle: activeTab.title,
        icon: <Volume2 className="h-4 w-4" />,
        run: () => void kinesisService.tabs.toggleMute(activeTab.id),
      },
      {
        id: 'toggle-wallpaper',
        group: 'Layout',
        title: snapshot.settings.wallpaper.enabled ? 'Disable Wallpaper Backdrop' : 'Enable Wallpaper Backdrop',
        subtitle: 'Toggle atmospheric gradient / custom image behind frosted chrome',
        icon: <ImageIcon className="h-4 w-4" style={{ color: 'var(--k-teal-light)' }} />,
        run: () =>
          void kinesisService.settings.update({
            wallpaper: {
              ...snapshot.settings.wallpaper,
              enabled: !snapshot.settings.wallpaper.enabled,
            },
          }),
      },
      {
        id: 'toggle-layout',
        group: 'Layout',
        title: `Switch to ${snapshot.settings.tabLayout === 'horizontal' ? 'Vertical Sidebar' : 'Horizontal'} Tabs`,
        subtitle: 'Toggle Arc-style sidebar vs classic top tab strip',
        shortcut: '⌘⇧S',
        icon: <Layers className="h-4 w-4" />,
        run: () =>
          void kinesisService.settings.update({
            tabLayout: snapshot.settings.tabLayout === 'horizontal' ? 'vertical' : 'horizontal',
          }),
      },
      {
        id: 'toggle-bookmarks-bar',
        group: 'Layout',
        title: snapshot.settings.showBookmarksBar ? 'Hide Bookmarks Bar' : 'Show Bookmarks Bar',
        subtitle: 'Toggle quick bookmark bar under omnibox',
        shortcut: '⌘⇧B',
        icon: <Bookmark className="h-4 w-4" />,
        run: () =>
          void kinesisService.settings.update({
            showBookmarksBar: !snapshot.settings.showBookmarksBar,
          }),
      },
      {
        id: 'new-workspace',
        group: 'Workspaces',
        title: 'Create Isolated Workspace…',
        subtitle: 'New sandboxed cookie, cache & local storage partition',
        icon: <Plus className="h-4 w-4" />,
        run: onOpenNewWorkspace,
      },
      {
        id: 'toggle-console',
        group: 'Developer',
        title: 'Toggle Kinesis Dev Console',
        subtitle: 'Inspect console logs, blocked requests, eval & plugin hooks',
        icon: <Terminal className="h-4 w-4" />,
        run: onToggleConsole,
      },
      {
        id: 'devtools-bottom',
        group: 'Developer',
        title: 'Dock Chromium DevTools (Bottom)',
        subtitle: 'Open embedded Chromium DevTools panel',
        shortcut: 'F12',
        icon: <Terminal className="h-4 w-4" />,
        run: () => void kinesisService.devtools.setMode('bottom'),
      },
      {
        id: 'devtools-right',
        group: 'Developer',
        title: 'Dock Chromium DevTools (Right)',
        subtitle: 'Split native DevTools to the right of active page',
        icon: <Terminal className="h-4 w-4" />,
        run: () => void kinesisService.devtools.setMode('right'),
      },
      {
        id: 'devtools-detach',
        group: 'Developer',
        title: 'Detach Chromium DevTools Window',
        subtitle: 'Open DevTools in its own floating window',
        icon: <Terminal className="h-4 w-4" />,
        run: () => void kinesisService.devtools.setMode('detached'),
      },
      {
        id: 'toggle-whatsapp',
        group: 'Sidebar',
        title: snapshot.whatsapp.open ? 'Hide WhatsApp' : 'Open WhatsApp',
        subtitle: 'Persistent isolated desktop session (persist:kinesis-whatsapp)',
        icon: <MessageCircle className="h-4 w-4" style={{ color: 'var(--sage)' }} />,
        run: () => void kinesisService.whatsapp.toggle(),
      },
      {
        id: 'open-docs',
        group: 'Hub',
        title: 'Open Offline Document Library',
        subtitle: 'PDF.js & virtualized SheetJS Excel viewer with RAM unlock',
        icon: <FileText className="h-4 w-4" style={{ color: 'var(--text-primary)' }} />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.docs.url),
      },
      {
        id: 'open-autofill',
        group: 'Hub',
        title: 'Open Smart Form Autofill',
        subtitle: 'Encrypted profiles, heuristic completion & single-undo',
        icon: <UserCheck className="h-4 w-4" style={{ color: 'var(--sage)' }} />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.autofill.url),
      },
      {
        id: 'toggle-link-hints',
        group: 'Navigation',
        title: 'Toggle Keyboard Link Hints',
        subtitle: 'Overlay monochrome key badges on visible links/buttons',
        icon: <Crosshair className="h-4 w-4" style={{ color: 'var(--terracotta)' }} />,
        run: () => void kinesisService.pageNav.toggleLinkHints(),
      },
      {
        id: 'oled-reading-mode',
        group: 'Navigation',
        title: 'Apply OLED Reading Mode',
        subtitle: 'Pure #000000 / #FFFFFF / #C0C0C0 typography on active page',
        icon: <BookOpen className="h-4 w-4" style={{ color: 'var(--text-primary)' }} />,
        run: () => void kinesisService.pageNav.toggleReadingMode(),
      },
      {
        id: 'open-memory-graph',
        group: 'Hub',
        title: 'Open Neural Memory Graph',
        subtitle: 'Interactive local mind-map, FTS5 search & AES-256-GCM store',
        icon: <Network className="h-4 w-4" style={{ color: 'var(--k-teal)' }} />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.memory.url),
      },
      {
        id: 'open-plugins',
        group: 'Hub',
        title: 'Open Plugins & Themes Hub',
        subtitle: 'Manage extensions, themes & custom manifest hooks',
        shortcut: '⌘⇧P',
        icon: <Puzzle className="h-4 w-4" />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.plugins.url),
      },
      {
        id: 'open-privacy',
        group: 'Hub',
        title: 'Open Privacy Shield Dashboard',
        subtitle: `${snapshot.shield.totalBlocked} requests blocked · anti-fingerprinting ${snapshot.shield.fingerprintProtection ? 'ON' : 'OFF'}`,
        icon: <Shield className="h-4 w-4" />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.privacy.url),
      },
      {
        id: 'open-bookmarks',
        group: 'Hub',
        title: 'Open Bookmarks Manager',
        subtitle: `${snapshot.bookmarks.length} saved bookmarks`,
        shortcut: '⌘⇧O',
        icon: <Bookmark className="h-4 w-4" />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.bookmarks.url),
      },
      {
        id: 'open-history',
        group: 'Hub',
        title: 'Open Browsing History',
        subtitle: `${snapshot.history.length} entries recorded`,
        shortcut: '⌘H',
        icon: <Clock className="h-4 w-4" />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.history.url),
      },
      {
        id: 'open-downloads',
        group: 'Hub',
        title: 'Open Downloads',
        subtitle: `${snapshot.downloads.length} local download${snapshot.downloads.length === 1 ? '' : 's'}`,
        icon: <Download className="h-4 w-4" />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.downloads.url),
      },
      {
        id: 'open-settings',
        group: 'Hub',
        title: 'Open Settings',
        subtitle: 'Appearance, search engine, sessions & build details',
        shortcut: '⌘,',
        icon: <Settings className="h-4 w-4" />,
        run: () => void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.settings.url),
      },
      {
        id: 'toggle-shield',
        group: 'Privacy',
        title: snapshot.shield.enabled ? 'Disable Privacy Shield Globally' : 'Enable Privacy Shield Globally',
        subtitle: 'Toggle ad, tracker, telemetry & fingerprint blocking',
        icon: <Shield className="h-4 w-4" />,
        run: () => void kinesisService.shield.updateConfig({ enabled: !snapshot.shield.enabled }),
      },
      {
        id: 'clear-history',
        group: 'Privacy',
        title: 'Clear Current Workspace History',
        subtitle: 'Removes browsing history for the active workspace only',
        icon: <Trash2 className="h-4 w-4" />,
        run: () => void kinesisService.history.clear(snapshot.activeWorkspaceId),
      },
    ];

    // Switch search providers instantly from Command Palette
    for (const engine of snapshot.searchEngines) {
      actions.push({
        id: `search-${engine.id}`,
        group: 'Search',
        title: `Set Search Engine: ${engine.name}`,
        subtitle: `!${engine.keyword} · ${engine.urlTemplate}`,
        icon: (
          <span className="flex h-5 w-5 items-center justify-center rounded" style={{ color: 'var(--text-primary)' }}>
            <ProviderLineIcon id={engine.id} className="h-3.5 w-3.5" />
          </span>
        ),
        run: () => void kinesisService.search.setDefault(engine.id),
      });
    }

    // Switch isolated workspaces
    for (const ws of snapshot.workspaces) {
      actions.push({
        id: `ws-${ws.id}`,
        group: 'Workspaces',
        title: `Switch to Workspace: ${ws.name}`,
        subtitle: ws.partition,
        icon: (
          <span
            className="h-3 w-3 rounded-full"
            style={{ backgroundColor: ws.color }}
          />
        ),
        run: () => void kinesisService.workspaces.switch(ws.id),
      });
    }

    // Registered Kinesis SDK plugins (Session Snapshot, Reader Focus, etc.)
    for (const sdk of snapshot.sdkPlugins) {
      if (!sdk.enabled) continue;
      for (const cmd of sdk.commands) {
        actions.push({
          id: `sdkcmd-${sdk.id}-${cmd.id}`,
          group: `SDK · ${sdk.name}`,
          title: cmd.title,
          subtitle: cmd.subtitle || sdk.description,
          shortcut: cmd.shortcut,
          icon: <Puzzle className="h-4 w-4" style={{ color: 'var(--k-teal-light)' }} />,
          run: () => void kinesisService.plugins.runSdkCommand(sdk.id, cmd.id),
        });
      }
    }

    // Plugin themes
    for (const plugin of snapshot.plugins) {
      if (plugin.kind === 'theme' && plugin.theme) {
        actions.push({
          id: `theme-${plugin.theme.id}`,
          group: 'Themes',
          title: `Theme: ${plugin.theme.name}`,
          subtitle: `by ${plugin.author}`,
          icon:
            plugin.theme.mode === 'light' ? (
              <Sun
                className="h-4 w-4"
                style={{ color: plugin.theme.accent }}
                aria-label="Light theme"
              />
            ) : (
              <Moon
                className="h-4 w-4"
                style={{ color: plugin.theme.accent }}
                aria-label="Dark theme"
              />
            ),
          run: () => void kinesisService.plugins.setTheme(plugin.theme!.id),
        });
      }
      if (plugin.kind === 'extension' && plugin.enabled && plugin.commands) {
        for (const cmd of plugin.commands) {
          actions.push({
            id: `plugcmd-${plugin.id}-${cmd.id}`,
            group: `Plugin · ${plugin.name}`,
            title: cmd.title,
            subtitle: cmd.subtitle || plugin.name,
            shortcut: cmd.shortcut,
            icon: <Puzzle className="h-4 w-4" style={{ color: 'var(--k-accent)' }} />,
            run: () => void kinesisService.plugins.runCommand(plugin.id, cmd.id),
          });
        }
      }
    }

    // Open tabs
    for (const tab of snapshot.tabs) {
      actions.push({
        id: `tab-${tab.id}`,
        group: 'Open Tabs',
        title: tab.title || 'New Tab',
        subtitle: tab.url,
        icon: <Globe className="h-4 w-4" />,
        run: () => {
          void kinesisService.workspaces.switch(tab.workspaceId);
          void kinesisService.tabs.activate(tab.id);
        },
      });
    }

    // Bookmarks
    for (const bm of snapshot.bookmarks) {
      actions.push({
        id: `bm-${bm.id}`,
        group: 'Bookmarks',
        title: bm.title,
        subtitle: bm.url,
        icon: <Bookmark className="h-4 w-4" style={{ color: 'var(--k-warning)' }} />,
        run: () => void kinesisService.tabs.create(bm.url),
      });
    }

    return actions;
  }, [activeTab, onOpenNewWorkspace, onOpenPrint, onToggleConsole, snapshot]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return allActions.slice(0, 18);

    const scored = allActions
      .map((a) => {
        const res = fuzzyScore(q, `${a.title} ${a.group} ${a.subtitle}`);
        return { action: a, score: res.score, matched: res.matched };
      })
      .filter((x) => x.matched)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.action);

    // Always allow direct navigation / search fallback using shared canonical classifier
    const resolveOpts = {
      providers: snapshot.searchEngines,
      activeEngineId: snapshot.settings.searchEngine,
      bookmarks: snapshot.bookmarks,
      history: snapshot.history,
      enableHistoryBookmarks: snapshot.settings.omniboxHistoryBookmarksEnabled !== false,
    };
    const directClassified = classifyOmniboxInput(q, resolveOpts);
    scored.push({
      id: 'direct-nav',
      group: 'Web',
      title:
        directClassified.kind === 'search'
          ? `Search ${directClassified.provider.name} for "${q}"`
          : `${directClassified.label}`,
      subtitle: directClassified.resolvedUrl,
      icon: <Search className="h-4 w-4" style={{ color: 'var(--k-accent)' }} />,
      run: () => {
        const target = resolveOmniboxTarget(q, resolveOpts);
        console.log('[omnibox]', q, '->', target);
        void kinesisService.tabs.navigate(activeTab.id, target);
      },
    });

    // Neural Context & Memory Graph recall hits
    for (const node of memoryHits) {
      scored.unshift({
        id: `mem-${node.id}`,
        group: `Memory · ${node.type}`,
        title: node.label,
        subtitle: node.uri ?? node.snippet ?? 'Jump to remembered node in Memory Graph',
        icon: <Network className="h-4 w-4" style={{ color: 'var(--k-teal-light)' }} />,
        run: () => {
          if (node.uri && /^https?:\/\//i.test(node.uri)) {
            void kinesisService.tabs.create(node.uri);
          } else {
            void kinesisService.tabs.navigate(activeTab.id, INTERNAL_ROUTES.memory.url);
          }
        },
      });
    }

    return scored.slice(0, 18);
  }, [
    activeTab.id,
    allActions,
    memoryHits,
    query,
    snapshot.bookmarks,
    snapshot.history,
    snapshot.searchEngines,
    snapshot.settings.omniboxHistoryBookmarksEnabled,
    snapshot.settings.searchEngine,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const execute = (action: PaletteAction | undefined) => {
    if (!action) return;
    onClose();
    action.run();
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh]"
      style={{ backgroundColor: 'var(--k-modal-backdrop)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="k-glass-surface k-glass-surface--elevated kinesis-pop flex w-full max-w-[clamp(30rem,48vw,40rem)] flex-col overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        <div className="flex items-center gap-3 border-b px-4 py-3" style={{ borderColor: 'var(--k-border)' }}>
          <Command className="h-4 w-4 shrink-0" style={{ color: 'var(--k-accent)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="Run a command, jump to a tab, switch workspace, apply theme…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[selectedIdx]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            className="w-full bg-transparent text-sm outline-none placeholder:opacity-50"
            style={{ color: 'var(--k-text-primary)' }}
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border px-2 py-0.5 font-mono text-[10px]"
            style={{
              borderColor: 'var(--k-border)',
              color: 'var(--k-text-muted)',
            }}
          >
            ESC
          </button>
        </div>

        <div className="kinesis-scroll max-h-[380px] overflow-y-auto p-1.5">
          {filtered.map((action, idx) => {
            const active = idx === selectedIdx;
            return (
              <button
                key={action.id}
                type="button"
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => execute(action)}
                className="flex w-full items-center gap-3 rounded-[var(--radius-control)] px-3 py-2 text-left transition-colors"
                style={{
                  backgroundColor: active ? 'var(--k-accent-soft)' : 'transparent',
                }}
              >
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center"
                  style={{
                    color: active ? 'var(--accent-primary)' : 'var(--k-text-secondary)',
                  }}
                >
                  {action.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium" style={{ color: 'var(--k-text-primary)' }}>
                    {action.title}
                  </div>
                  <div className="truncate text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
                    {action.subtitle}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px]"
                    style={{
                      backgroundColor: 'var(--k-bg-surface)',
                      color: 'var(--k-text-muted)',
                    }}
                  >
                    {action.group}
                  </span>
                  {action.shortcut && (
                    <span
                      className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                      style={{
                        borderColor: 'var(--k-border)',
                        color: 'var(--k-text-secondary)',
                      }}
                    >
                      {action.shortcut}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div
          className="flex items-center justify-between border-t px-4 py-2 text-[10.5px]"
          style={{
            borderColor: 'var(--k-border)',
            color: 'var(--k-text-muted)',
            backgroundColor: 'var(--k-bg-base)',
          }}
        >
          <span>↑↓ navigate · ↵ run · esc close</span>
          <span>Kinesis Command Hub · {allActions.length} indexed actions</span>
        </div>
      </div>
    </div>
  );
};
