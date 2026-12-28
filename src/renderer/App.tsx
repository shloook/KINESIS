import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, RotateCw, TriangleAlert, X } from 'lucide-react';
import type { ShortcutAction } from '@shared/ipc';
import { INTERNAL_ROUTES, getInternalRoute, isInternalUrl } from '@shared/urls';
import { resolveOmniboxTarget } from '@shared/routing/omniboxRouter';
import { WALLPAPER_PRESETS } from '@shared/defaults';
import { WORKSPACE_ACCENT_MAP } from '@shared/themes';
import { kinesisService } from './services/kinesisService';
import { useKinesisState } from './hooks/useKinesisState';
import { useSearchEngines } from './hooks/useSearchEngines';
import { useTheme } from './hooks/useTheme';
import { useWallpaper } from './hooks/useWallpaper';
import { TitleBar } from './components/TitleBar';
import { TabStrip } from './components/TabStrip';
import { OmniboxBar } from './components/OmniboxBar';
import { BookmarkBar } from './components/BookmarkBar';
import { WorkspaceRail } from './components/WorkspaceRail';
import { FindBar } from './components/FindBar';
import { CommandPalette } from './components/CommandPalette';
import { ShieldPopover, type ShieldPopoverPlacement } from './components/ShieldPopover';
import { DownloadsPopover } from './components/DownloadsPopover';
import { DevConsoleDrawer } from './components/DevConsoleDrawer';
import { WorkspaceModal } from './components/WorkspaceModal';
import { PrintModal } from './components/PrintModal';
import { WhatsAppHeader } from './components/WhatsAppHeader';
import { useVoiceSearch } from './hooks/useVoiceSearch';
import { NewTabView } from './views/NewTabView';

const MemoryGraphView = lazy(() =>
  import('./components/MemoryGraphView').then((m) => ({ default: m.MemoryGraphView }))
);
const DocsView = lazy(() => import('./views/DocsView').then((m) => ({ default: m.DocsView })));
const AutofillView = lazy(() =>
  import('./views/AutofillView').then((m) => ({ default: m.AutofillView }))
);
const BookmarksView = lazy(() =>
  import('./views/BookmarksView').then((m) => ({ default: m.BookmarksView }))
);
const HistoryView = lazy(() =>
  import('./views/HistoryView').then((m) => ({ default: m.HistoryView }))
);
const DownloadsView = lazy(() =>
  import('./views/DownloadsView').then((m) => ({ default: m.DownloadsView }))
);
const PluginsView = lazy(() =>
  import('./views/PluginsView').then((m) => ({ default: m.PluginsView }))
);
const PrivacyView = lazy(() =>
  import('./views/PrivacyView').then((m) => ({ default: m.PrivacyView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView }))
);

const ViewFallback: React.FC = () => (
  <div
    className="flex h-full w-full items-center justify-center text-xs font-medium"
    style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--k-text-muted)' }}
  >
    <span
      className="mr-2 h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent"
      style={{ borderColor: 'var(--k-accent)', borderTopColor: 'transparent' }}
    />
    Loading view…
  </div>
);

export const App: React.FC = () => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shieldOpen, setShieldOpen] = useState(false);
  const [shieldAnchor, setShieldAnchor] = useState<{
    el: HTMLElement;
    placement: ShieldPopoverPlacement;
  } | null>(null);
  const toggleShieldPopover = useCallback(
    (anchorEl: HTMLElement, placement: ShieldPopoverPlacement) => {
      setDownloadsOpen(false);
      if (shieldOpen && shieldAnchor?.el === anchorEl) {
        setShieldOpen(false);
        setShieldAnchor(null);
      } else {
        setShieldAnchor({ el: anchorEl, placement });
        setShieldOpen(true);
      }
    },
    [shieldOpen, shieldAnchor]
  );
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [omniboxOverlayOpen, setOmniboxOverlayOpen] = useState(false);
  const [focusOmniboxToken, setFocusOmniboxToken] = useState(0);

  const slotRef = useRef<HTMLDivElement>(null);
  const activeTabIdRef = useRef<string | null>(null);
  const snapshotRef = useRef<ReturnType<typeof useKinesisState>['snapshot']>(null);
  const voiceCancelRef = useRef<() => void>(() => {});

  const handleShortcut = useCallback(
    (action: ShortcutAction) => {
      const snap = snapshotRef.current;
      const currentTabId = activeTabIdRef.current;
      switch (action) {
        case 'command-palette':
          setShieldOpen(false);
          setDownloadsOpen(false);
          setPaletteOpen((v) => !v);
          break;
        case 'focus-omnibox':
          setFocusOmniboxToken((n) => n + 1);
          break;
        case 'new-tab':
          void kinesisService.tabs.create(INTERNAL_ROUTES.newtab.url);
          break;
        case 'close-tab':
          if (currentTabId) void kinesisService.tabs.close(currentTabId);
          break;
        case 'reopen-tab':
          void kinesisService.tabs.reopenClosed();
          break;
        case 'find-in-page':
          setFindOpen(true);
          break;
        case 'toggle-bookmark': {
          if (!snap || !currentTabId) return;
          const tab = snap.tabs.find((t) => t.id === currentTabId);
          if (!tab || isInternalUrl(tab.url)) return;
          const existing = snap.bookmarks.find((b) => b.url === tab.url);
          if (existing) void kinesisService.bookmarks.delete(existing.id);
          else void kinesisService.bookmarks.add({ title: tab.title, url: tab.url, favicon: tab.favicon });
          break;
        }
        case 'toggle-bookmarks-bar':
          if (snap) void kinesisService.settings.update({ showBookmarksBar: !snap.settings.showBookmarksBar });
          break;
        case 'toggle-tab-layout':
          if (snap) {
            void kinesisService.settings.update({
              tabLayout: snap.settings.tabLayout === 'horizontal' ? 'vertical' : 'horizontal',
            });
          }
          break;
        case 'toggle-devtools': {
          if (!snap) return;
          const nextMode = snap.devToolsMode === 'closed' ? 'bottom' : 'closed';
          void kinesisService.devtools.setMode(nextMode);
          break;
        }
        case 'toggle-console':
          setConsoleOpen((v) => !v);
          break;
        case 'open-history':
          if (currentTabId) void kinesisService.tabs.navigate(currentTabId, INTERNAL_ROUTES.history.url);
          break;
        case 'open-bookmarks':
          if (currentTabId) void kinesisService.tabs.navigate(currentTabId, INTERNAL_ROUTES.bookmarks.url);
          break;
        case 'open-plugins':
          if (currentTabId) void kinesisService.tabs.navigate(currentTabId, INTERNAL_ROUTES.plugins.url);
          break;
        case 'open-settings':
          if (currentTabId) void kinesisService.tabs.navigate(currentTabId, INTERNAL_ROUTES.settings.url);
          break;
        case 'open-privacy':
          if (currentTabId) void kinesisService.tabs.navigate(currentTabId, INTERNAL_ROUTES.privacy.url);
          break;
        case 'print': {
          if (!currentTabId) return;
          setPaletteOpen(false);
          setShieldOpen(false);
          setDownloadsOpen(false);
          setPrintOpen(true);
          break;
        }
        case 'print-pdf': {
          if (!currentTabId) return;
          void kinesisService.tabs.printToPDF(currentTabId);
          break;
        }
        case 'next-tab': {
          if (!snap || !currentTabId) return;
          const wsTabs = snap.tabs.filter((t) => t.workspaceId === snap.activeWorkspaceId);
          if (wsTabs.length <= 1) return;
          const idx = wsTabs.findIndex((t) => t.id === currentTabId);
          const nextTab = wsTabs[(idx + 1) % wsTabs.length];
          if (nextTab) void kinesisService.tabs.activate(nextTab.id);
          break;
        }
        case 'escape':
          setPaletteOpen(false);
          setShieldOpen(false);
          setDownloadsOpen(false);
          setPrintOpen(false);
          voiceCancelRef.current();
          setWorkspaceModalOpen(false);
          if (findOpen && currentTabId) {
            void kinesisService.tabs.stopFind(currentTabId);
            setFindOpen(false);
          }
          break;
      }
    },
    [findOpen]
  );

  const { snapshot, toasts, dismissToast } = useKinesisState(handleShortcut);
  snapshotRef.current = snapshot;
  activeTabIdRef.current = snapshot?.activeTabId ?? null;

  const { theme: activeTheme, allThemes, selectThemePreset } = useTheme(
    snapshot?.settings.activeThemeId,
    snapshot?.plugins,
    snapshot?.settings.themeOverrides
  );
  const wallpaperState = useWallpaper(snapshot?.settings.wallpaper);
  const handleSelectWallpaperPreset = useCallback(
    (presetId: string) => {
      const preset = WALLPAPER_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      wallpaperState.update({
        source: preset.id,
        enabled: true,
        mode: 'gradient',
        presetId: preset.id,
        ...(preset.recommendedDimOpacity !== undefined
          ? { dimOpacity: preset.recommendedDimOpacity }
          : {}),
      });
      if (preset.themeId) {
        selectThemePreset(preset.themeId);
      }
    },
    [wallpaperState.update, selectThemePreset]
  );
  const { engines: searchEngines, activeEngine: activeSearchEngine } = useSearchEngines(
    snapshot?.searchEngines,
    snapshot?.settings.searchEngine
  );
  const searchEnginesRef = useRef(searchEngines);
  searchEnginesRef.current = searchEngines;
  const activeSearchEngineRef = useRef(activeSearchEngine);
  activeSearchEngineRef.current = activeSearchEngine;

  const handleVoiceResult = useCallback((transcript: string) => {
    const snap = snapshotRef.current;
    const currentTabId = activeTabIdRef.current;
    if (!snap || !currentTabId) return;
    const target = resolveOmniboxTarget(transcript, {
      providers: searchEnginesRef.current,
      activeEngineId: activeSearchEngineRef.current.id,
      bookmarks: snap.bookmarks,
      history: snap.history,
      enableHistoryBookmarks: snap.settings.omniboxHistoryBookmarksEnabled !== false,
    });
    console.log('[omnibox]', transcript, '->', target);
    void kinesisService.tabs.navigate(currentTabId, target);
  }, []);

  const voice = useVoiceSearch({
    platform: snapshot?.window.platform ?? 'darwin',
    engineName: activeSearchEngine.name,
    onResult: handleVoiceResult,
  });
  voiceCancelRef.current = voice.cancel;

  const anyOverlayOpen =
    paletteOpen ||
    shieldOpen ||
    downloadsOpen ||
    workspaceModalOpen ||
    printOpen ||
    omniboxOverlayOpen ||
    findOpen;

  useEffect(() => {
    void kinesisService.window.setOverlayActive(anyOverlayOpen);
  }, [anyOverlayOpen]);

  // Measure the exact viewport content slot and report pixel insets to Electron core.
  useEffect(() => {
    const syncInsets = () => {
      const el = slotRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      void kinesisService.window.setLayoutInsets({
        top: rect.top,
        left: rect.left,
        right: Math.max(0, window.innerWidth - rect.right),
        bottom: Math.max(0, window.innerHeight - rect.bottom),
      });
    };

    syncInsets();
    const ro = new ResizeObserver(syncInsets);
    if (slotRef.current) ro.observe(slotRef.current);
    window.addEventListener('resize', syncInsets);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncInsets);
    };
  }, [
    snapshot?.settings.tabLayout,
    snapshot?.settings.showBookmarksBar,
    snapshot?.settings.showWorkspaceRail,
    consoleOpen,
    snapshot !== null,
  ]);

  const activeWorkspace = useMemo(() => {
    if (!snapshot) return null;
    return snapshot.workspaces.find((w) => w.id === snapshot.activeWorkspaceId) ?? snapshot.workspaces[0];
  }, [snapshot]);

  // Sync dynamic workspace signature tint (--ws-accent) across document root and chrome.
  useEffect(() => {
    if (!activeWorkspace) return;
    const root = document.documentElement;
    const wsAccent = WORKSPACE_ACCENT_MAP[activeWorkspace.id] ?? activeWorkspace.color;
    root.dataset.workspace = activeWorkspace.id;
    root.style.setProperty('--ws-accent', wsAccent);
    root.style.setProperty('--ws-accent-soft', `color-mix(in srgb, ${wsAccent} 16%, transparent)`);
  }, [activeWorkspace]);

  const workspaceTabs = useMemo(() => {
    if (!snapshot || !activeWorkspace) return [];
    return snapshot.tabs.filter((t) => t.workspaceId === activeWorkspace.id);
  }, [snapshot, activeWorkspace]);

  const activeTab = useMemo(() => {
    if (!snapshot) return null;
    return (
      snapshot.tabs.find((t) => t.id === snapshot.activeTabId) ??
      workspaceTabs[0] ??
      snapshot.tabs[0] ??
      null
    );
  }, [snapshot, workspaceTabs]);

  if (!snapshot || !activeWorkspace || !activeTab) {
    return (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ backgroundColor: 'var(--k-bg-base)', color: 'var(--k-text-muted)' }}
      >
        <div className="flex items-center gap-2.5 text-xs font-medium">
          <span
            className="h-4 w-4 animate-spin rounded-full border-2 border-t-transparent"
            style={{ borderColor: 'var(--k-accent)', borderTopColor: 'transparent' }}
          />
          Booting Kinesis Core…
        </div>
      </div>
    );
  }

  const isInternal = isInternalUrl(activeTab.url);
  const internalRoute = isInternal ? getInternalRoute(activeTab.url) : null;
  const isBookmarked = snapshot.bookmarks.some((b) => b.url === activeTab.url);

  const navigateActive = (url: string) => void kinesisService.tabs.navigate(activeTab.id, url);
  const cycleDevTools = () => {
    const order = ['closed', 'bottom', 'right', 'detached'] as const;
    const next = order[(order.indexOf(snapshot.devToolsMode) + 1) % order.length];
    void kinesisService.devtools.setMode(next);
  };

  const tabStripProps = {
    tabs: workspaceTabs,
    activeTabId: activeTab.id,
    workspace: activeWorkspace,
    onActivate: (id: string) => void kinesisService.tabs.activate(id),
    onClose: (id: string) => void kinesisService.tabs.close(id),
    onCreate: () => void kinesisService.tabs.create(INTERNAL_ROUTES.newtab.url),
    onTogglePin: (id: string) => void kinesisService.tabs.togglePin(id),
    onToggleMute: (id: string) => void kinesisService.tabs.toggleMute(id),
    onReorder: (id: string, toIdx: number) => void kinesisService.tabs.reorder(id, toIdx),
  };

  const wp = wallpaperState.wallpaper;
  const wpImageSrc = wallpaperState.imageSrc;
  const wpPreset = WALLPAPER_PRESETS.find((p) => p.id === wp.presetId) ?? WALLPAPER_PRESETS[0];
  const hasWallpaper =
    wp.enabled &&
    wp.mode !== 'none' &&
    (wp.mode !== 'image' || Boolean(wpImageSrc));
  const showWallpaperBehindRoute =
    hasWallpaper &&
    isInternal &&
    !snapshot.whatsapp.open &&
    internalRoute !== 'docs';

  return (
    <div
      data-workspace={activeWorkspace.id}
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{
        backgroundColor: anyOverlayOpen && !isInternal ? 'transparent' : 'var(--bg-primary)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Full-Bleed Persistent Wallpaper Layer (kinesis-media:// disk-backed native <img>) */}
      {hasWallpaper && wp.mode === 'image' && wpImageSrc && (
        <img
          src={wpImageSrc}
          alt=""
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 h-full w-full object-cover select-none"
          style={{
            filter: wp.blurPx > 0 ? `blur(${wp.blurPx}px)` : 'none',
            transform: wp.blurPx > 0 ? 'scale(1.06)' : 'none',
          }}
        />
      )}
      {hasWallpaper && wp.mode === 'gradient' && wpPreset.imageUrl && (
        <img
          src={wpPreset.imageUrl}
          alt=""
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 h-full w-full object-cover select-none"
          style={{
            filter: wp.blurPx > 0 ? `blur(${wp.blurPx}px)` : 'none',
            transform: wp.blurPx > 0 ? 'scale(1.06)' : 'none',
          }}
        />
      )}
      {hasWallpaper && wp.mode === 'gradient' && !wpPreset.imageUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0"
          style={{
            backgroundImage: wpPreset.css,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            filter: wp.blurPx > 0 ? `blur(${wp.blurPx}px)` : 'none',
            transform: wp.blurPx > 0 ? 'scale(1.06)' : 'none',
          }}
        />
      )}
      {hasWallpaper && wp.dimOpacity > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0"
          style={{
            backgroundColor: 'var(--k-wallpaper-scrim)',
            opacity: Math.max(0, Math.min(0.92, wp.dimOpacity)),
          }}
        />
      )}

      <div className="relative z-10 flex h-full w-full flex-col overflow-hidden">
      <TitleBar
        windowState={snapshot.window}
        tabLayout={snapshot.settings.tabLayout}
        activeWorkspace={activeWorkspace}
        showWorkspaceRail={snapshot.settings.showWorkspaceRail}
        onToggleWorkspaceRail={() =>
          void kinesisService.settings.update({
            showWorkspaceRail: !snapshot.settings.showWorkspaceRail,
          })
        }
        onToggleTabLayout={() =>
          void kinesisService.settings.update({
            tabLayout: snapshot.settings.tabLayout === 'horizontal' ? 'vertical' : 'horizontal',
          })
        }
        onOpenCommandPalette={() => setPaletteOpen(true)}
      >
        {snapshot.settings.tabLayout === 'horizontal' ? <TabStrip mode="horizontal" {...tabStripProps} /> : null}
      </TitleBar>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {snapshot.settings.showWorkspaceRail && (
          <WorkspaceRail
            workspaces={snapshot.workspaces}
            activeWorkspaceId={activeWorkspace.id}
            tabs={snapshot.tabs}
            whatsapp={snapshot.whatsapp}
            onSwitch={(id) => void kinesisService.workspaces.switch(id)}
            onCreateClick={() => setWorkspaceModalOpen(true)}
            onToggleWhatsApp={() => void kinesisService.whatsapp.toggle()}
            onOpenSettings={navigateActive}
            onToggleShieldPopover={(el) => toggleShieldPopover(el, 'sidebar-right')}
          />
        )}

        {snapshot.settings.tabLayout === 'vertical' && <TabStrip mode="vertical" {...tabStripProps} />}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <OmniboxBar
            activeTab={activeTab}
            allTabs={snapshot.tabs}
            bookmarks={snapshot.bookmarks}
            history={snapshot.history}
            omniboxHistoryBookmarksEnabled={snapshot.settings.omniboxHistoryBookmarksEnabled !== false}
            shield={snapshot.shield}
            searchEngines={searchEngines}
            activeSearchEngine={activeSearchEngine}
            devToolsMode={snapshot.devToolsMode}
            consoleOpen={consoleOpen}
            downloadsCount={snapshot.downloads.length}
            isBookmarked={isBookmarked}
            focusToken={focusOmniboxToken}
            onOverlayChange={setOmniboxOverlayOpen}
            onNavigate={navigateActive}
            onActivateTab={(tabId) => {
              const target = snapshot.tabs.find((t) => t.id === tabId);
              if (target && target.workspaceId !== activeWorkspace.id) {
                void kinesisService.workspaces.switch(target.workspaceId);
              }
              void kinesisService.tabs.activate(tabId);
            }}
            onBack={() => void kinesisService.tabs.back(activeTab.id)}
            onForward={() => void kinesisService.tabs.forward(activeTab.id)}
            onReload={(hard) => void kinesisService.tabs.reload(activeTab.id, hard)}
            onStop={() => void kinesisService.tabs.stop(activeTab.id)}
            onHome={() => navigateActive(snapshot.settings.homepage || INTERNAL_ROUTES.newtab.url)}
            onToggleBookmark={() => {
              const existing = snapshot.bookmarks.find((b) => b.url === activeTab.url);
              if (existing) void kinesisService.bookmarks.delete(existing.id);
              else
                void kinesisService.bookmarks.add({
                  title: activeTab.title,
                  url: activeTab.url,
                  favicon: activeTab.favicon,
                });
            }}
            onToggleShieldPopover={(el) => toggleShieldPopover(el, 'below-end')}
            onToggleDownloadsPopover={() => {
              setShieldOpen(false);
              setDownloadsOpen((v) => !v);
            }}
            onOpenRoute={navigateActive}
            onPrint={() => {
              setShieldOpen(false);
              setDownloadsOpen(false);
              setPrintOpen(true);
            }}
            onPrintToPdf={() => void kinesisService.tabs.printToPDF(activeTab.id)}
            onToggleConsole={() => setConsoleOpen((v) => !v)}
            onCycleDevTools={cycleDevTools}
            onResetZoom={() => void kinesisService.tabs.setZoom(activeTab.id, 1)}
          />

          {snapshot.settings.showBookmarksBar && (
            <BookmarkBar
              bookmarks={snapshot.bookmarks}
              onNavigate={navigateActive}
              onOpenRoute={navigateActive}
            />
          )}

          <main
            ref={slotRef}
            className="relative min-h-0 flex-1 overflow-hidden"
            style={{
              backgroundColor: showWallpaperBehindRoute
                ? 'transparent'
                : isInternal || snapshot.whatsapp.open
                  ? 'var(--bg-primary)'
                  : 'transparent',
            }}
          >
            {snapshot.whatsapp.open && (
              <WhatsAppHeader
                whatsapp={snapshot.whatsapp}
                onReload={() => void kinesisService.whatsapp.reload()}
                onClose={() => void kinesisService.whatsapp.toggle()}
              />
            )}
            {isInternal ? (
              <Suspense fallback={<ViewFallback />}>
                {internalRoute === 'newtab' && (
                  <NewTabView
                    workspace={activeWorkspace}
                    bookmarks={snapshot.bookmarks}
                    history={snapshot.history}
                    omniboxHistoryBookmarksEnabled={
                      snapshot.settings.omniboxHistoryBookmarksEnabled !== false
                    }
                    searchEngines={searchEngines}
                    activeSearchEngine={activeSearchEngine}
                    hasWallpaper={hasWallpaper}
                    wallpaper={wallpaperState.wallpaper}
                    onSelectWallpaperPreset={handleSelectWallpaperPreset}
                    onUpdateWallpaper={wallpaperState.update}
                    onNavigate={navigateActive}
                    onOpenCommandPalette={() => setPaletteOpen(true)}
                    voice={voice}
                    onToggleConsole={() => setConsoleOpen((v) => !v)}
                  />
                )}
                {internalRoute === 'docs' && (
                  <DocsView
                    initialDocId={
                      activeTab.url.includes('?doc=')
                        ? new URLSearchParams(activeTab.url.split('?')[1] ?? '').get('doc') ?? undefined
                        : undefined
                    }
                  />
                )}
                {internalRoute === 'autofill' && <AutofillView />}
                {internalRoute === 'memory' && (
                  <MemoryGraphView
                    onNavigate={(url) => void kinesisService.tabs.create(url)}
                  />
                )}
                {internalRoute === 'bookmarks' && (
                  <BookmarksView bookmarks={snapshot.bookmarks} onNavigate={navigateActive} />
                )}
                {internalRoute === 'history' && (
                  <HistoryView
                    history={snapshot.history}
                    workspaces={snapshot.workspaces}
                    onNavigate={navigateActive}
                  />
                )}
                {internalRoute === 'downloads' && (
                  <DownloadsView downloads={snapshot.downloads} />
                )}
                {internalRoute === 'plugins' && (
                  <PluginsView
                    plugins={snapshot.plugins}
                    sdkPlugins={snapshot.sdkPlugins}
                    activeThemeId={snapshot.settings.activeThemeId}
                  />
                )}
                {internalRoute === 'privacy' && <PrivacyView shield={snapshot.shield} />}
                {internalRoute === 'settings' && (
                  <SettingsView
                    settings={snapshot.settings}
                    searchEngines={searchEngines}
                    windowState={snapshot.window}
                    workspaces={snapshot.workspaces}
                    activeWorkspaceId={activeWorkspace.id}
                    themes={allThemes}
                    activeThemeId={activeTheme.id}
                    onSelectTheme={selectThemePreset}
                    wallpaper={wallpaperState.wallpaper}
                    wallpaperImageSrc={wpImageSrc}
                    hasWallpaper={hasWallpaper}
                    onUpdateWallpaper={wallpaperState.update}
                    onSelectWallpaperPreset={handleSelectWallpaperPreset}
                    onPickNativeWallpaper={wallpaperState.pickNativeImage}
                    onUploadWallpaperFile={wallpaperState.uploadFile}
                    onClearWallpaperImage={wallpaperState.clearCustomImage}
                    onOpenNewWorkspace={() => setWorkspaceModalOpen(true)}
                  />
                )}
              </Suspense>
            ) : activeTab.error ? (
              <div
                className="flex h-full w-full flex-col items-center justify-center p-8 text-center"
                style={{ backgroundColor: 'var(--k-bg-base)' }}
              >
                <AlertCircle className="mb-3 h-9 w-9" style={{ color: 'var(--k-warning)' }} />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                  Unable to reach page
                </h2>
                <p className="mt-1 max-w-md font-mono text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
                  {activeTab.error.description} ({activeTab.error.code}) · {activeTab.error.url}
                </p>
                <button
                  type="button"
                  onClick={() => void kinesisService.tabs.reload(activeTab.id, true)}
                  className="mt-4 flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
                  style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent)' }}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Try Again
                </button>
              </div>
            ) : null}

            {findOpen && (
              <FindBar
                findState={snapshot.findState}
                onFind={(q, opts) => void kinesisService.tabs.find(activeTab.id, q, opts)}
                onClose={() => {
                  void kinesisService.tabs.stopFind(activeTab.id);
                  setFindOpen(false);
                }}
              />
            )}
          </main>

          {consoleOpen && (
            <DevConsoleDrawer
              activeTabId={activeTab.id}
              logs={snapshot.consoleLogs}
              shield={snapshot.shield}
              pluginTraces={snapshot.pluginTraces}
              devToolsMode={snapshot.devToolsMode}
              onClose={() => setConsoleOpen(false)}
            />
          )}
        </div>
      </div>

      {paletteOpen && (
        <CommandPalette
          snapshot={snapshot}
          activeTab={activeTab}
          onClose={() => setPaletteOpen(false)}
          onToggleConsole={() => setConsoleOpen((v) => !v)}
          onOpenNewWorkspace={() => setWorkspaceModalOpen(true)}
          onOpenPrint={() => setPrintOpen(true)}
        />
      )}

      {shieldOpen && (
        <ShieldPopover
          shield={snapshot.shield}
          activeTab={activeTab}
          anchorEl={shieldAnchor?.el ?? null}
          placement={shieldAnchor?.placement ?? 'sidebar-right'}
          layoutKey={`${snapshot.settings.showWorkspaceRail}-${snapshot.settings.tabLayout}-${snapshot.whatsapp.open}`}
          onClose={() => {
            setShieldOpen(false);
            setShieldAnchor(null);
          }}
          onOpenDashboard={navigateActive}
        />
      )}

      {downloadsOpen && (
        <DownloadsPopover
          downloads={snapshot.downloads}
          onClose={() => setDownloadsOpen(false)}
          onOpenDownloadsPage={() => {
            setDownloadsOpen(false);
            navigateActive(INTERNAL_ROUTES.downloads.url);
          }}
        />
      )}

      {workspaceModalOpen && <WorkspaceModal onClose={() => setWorkspaceModalOpen(false)} />}

      {printOpen && (
        <PrintModal
          tabId={activeTab.id}
          pageTitle={activeTab.title}
          onClose={() => setPrintOpen(false)}
        />
      )}

      <div className="pointer-events-none fixed right-4 bottom-4 z-[120] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="k-glass-surface k-glass-surface--elevated kinesis-slide-up pointer-events-auto flex items-center gap-2 rounded-full px-3.5 py-2 text-[0.71875rem]"
            style={{
              borderColor:
                t.tone === 'success'
                  ? 'var(--k-teal)'
                  : t.tone === 'error'
                    ? 'var(--k-danger)'
                    : t.tone === 'warning'
                      ? 'var(--k-warning)'
                      : 'var(--glass-border-color)',
              color: 'var(--k-text-primary)',
            }}
          >
            {t.tone === 'success' && <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--k-teal)' }} />}
            {t.tone === 'warning' && <TriangleAlert className="h-3.5 w-3.5" style={{ color: 'var(--k-warning)' }} />}
            {t.tone === 'error' && <AlertCircle className="h-3.5 w-3.5" style={{ color: 'var(--k-danger)' }} />}
            {t.tone === 'info' && <Info className="h-3.5 w-3.5" style={{ color: 'var(--k-accent)' }} />}
            <span>{t.message}</span>
            <button type="button" onClick={() => dismissToast(t.id)} className="ml-1 opacity-50 hover:opacity-100">
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>
      </div>
    </div>
  );
};
