import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { StorageEngine } from '@core/storage/StorageEngine';
import { SearchEngineRegistry } from '@core/search/SearchEngineRegistry';
import { PluginManager } from '@core/plugins/PluginManager';
import { COSMETIC_AD_HIDE_CSS, PrivacyEngine } from '@core/privacy/PrivacyEngine';
import { buildAdShieldScript } from '@core/privacy/adShieldScript';
import { buildFingerprintShieldScript } from '@core/privacy/fingerprintShield';
import { buildWhatsAppLayoutCss } from '@core/privacy/oledStylesheet';
import { getConsistentDesktopUserAgent } from '@core/privacy/userAgent';
import { TimeTravelEngine } from '@core/timetravel/TimeTravelEngine';
import { buildTimeTravelCaptureScript } from '@core/timetravel/tabCaptureScript';
import { VoiceEngine } from '@core/voice/VoiceEngine';
import { MemoryGraphEngine } from '@engine/index';
import { hashNodeId } from '@engine/graph/repository';
import { normalizeUrlForGraph } from '@engine/interceptor/privacy-filter';
import { PluginHost } from '@main/PluginHost';
import { BUILTIN_SDK_PLUGINS } from '@plugins/index';
import { DocumentLibraryStore } from '@main/library/DocumentLibraryStore';
import {
  AutofillEngine,
  buildAutofillInjectScript,
  buildUndoAutofillScript,
} from '@main/autofill/AutofillEngine';
import {
  OLED_READING_MODE_CSS,
  buildLinkHintsToggleScript,
  buildMinimapSnapshotScript,
} from '@plugins/page-navigation';
import { encryptBuffer, decryptBuffer, type SafeStorageLike } from '@engine/storage/crypto-store';
import { WallpaperStore } from '@main/wallpaper/WallpaperStore';
import { fileURLToPath } from 'node:url';
import { resolveOmniboxTarget } from '@shared/routing/omniboxRouter';
import { resolveQuery } from '@core/search/QueryResolver';
import { buildPrintCss, normalizePrintOptions } from '@shared/print';
import { INTERNAL_ROUTES, getInternalTitle, isInternalUrl, isPdfUrl } from '@shared/urls';
import {
  DeleteNodeArgsSchema,
  NodeIdArgSchema,
  PinNodeArgsSchema,
  QuerySubgraphParamsSchema,
  SearchNodesArgsSchema,
  UpdateGraphSettingsSchema,
} from '@shared/ipc-contracts';
import type {
  Bookmark,
  BrowserSettings,
  BrowserSnapshot,
  ConsoleLogEntry,
  DevToolsMode,
  DownloadItem,
  FindInPageState,
  LayoutInsets,
  ShieldStats,
  Tab,
  WhatsAppState,
  WindowState,
  Workspace,
} from '@shared/types';
import type { CustomSearchEngineInput } from '@shared/search';
import type { PrintJobOptions, ShortcutAction, StatePatch } from '@shared/ipc';
import type {
  TimeTravelBaselineSnapshot,
  TimeTravelCategory,
  TimeTravelEventInput,
} from '@shared/timeTravel';
import type { AutofillUndoEntry, MinimapSnapshot } from '@shared/features';

function resolveDefaultUserDataDir(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'Kinesis');
  }
  if (process.platform === 'linux') {
    const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return path.join(base, 'kinesis');
  }
  return path.join(os.homedir(), 'Library', 'Application Support', 'KinesisChromium');
}

/**
 * OS-vault-backed SafeStorageLike adapter. Receives a 32-byte key from the native
 * host (macOS Keychain, Windows DPAPI, or Linux libsecret) over stdin — never in
 * argv/env and never stored plaintext on disk. Falls back cleanly to ephemeral RAM
 * keys when the host does not supply a vault key (headless tests / smoke mode).
 */
class HostVaultSafeStorage implements SafeStorageLike {
  private masterKey: Buffer | null = null;

  setMasterKeyBase64(b64: string): boolean {
    try {
      const buf = Buffer.from(b64, 'base64');
      if (buf.length === 32) {
        this.masterKey = buf;
        return true;
      }
    } catch {
      // ignore invalid key material
    }
    return false;
  }

  isEncryptionAvailable(): boolean {
    return this.masterKey !== null;
  }

  encryptString(plainText: string): Buffer {
    if (!this.masterKey) {
      throw new Error('OS vault master key is unavailable.');
    }
    return encryptBuffer(Buffer.from(plainText, 'utf-8'), this.masterKey);
  }

  decryptString(encrypted: Buffer): string {
    if (!this.masterKey) {
      throw new Error('OS vault master key is unavailable.');
    }
    return decryptBuffer(encrypted, this.masterKey).toString('utf-8');
  }
}

const USER_DATA_DIR = process.env.KINESIS_USER_DATA_DIR || resolveDefaultUserDataDir();

const MEDIA_BASE_URL = process.env.KINESIS_MEDIA_BASE_URL || '';
if (process.env.KINESIS_RESOURCES_PATH) {
  (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath = process.env.KINESIS_RESOURCES_PATH;
}

function sendJson(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function emitToShell(event: string, payload: unknown): void {
  sendJson({ type: 'event', event, payload });
}

function sendHostCmd(cmd: string, payload: Record<string, unknown> = {}): void {
  sendJson({ type: 'cmd', cmd, payload });
}

function emitToast(message: string, tone: 'info' | 'success' | 'warning' | 'error' = 'info'): void {
  emitToShell('toast', {
    id: `toast-${crypto.randomUUID().slice(0, 8)}`,
    message,
    tone,
  });
}

function encodeBytes(buf: Uint8Array): { __kBytes: string } {
  return { __kBytes: Buffer.from(buf).toString('base64') };
}

function decodeBytes(val: unknown): Uint8Array | null {
  if (val instanceof Uint8Array) return val;
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.__kBytes === 'string') {
      return new Uint8Array(Buffer.from(obj.__kBytes, 'base64'));
    }
  }
  return null;
}

function remapMediaUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  if (url.startsWith('kinesis-media://') && MEDIA_BASE_URL) {
    const name = url.replace(/^kinesis-media:\/\/[^/]*\/?/, '').split('?')[0];
    return `${MEDIA_BASE_URL}${encodeURIComponent(name)}`;
  }
  return url;
}

function main(): void {
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  const storage = new StorageEngine(path.join(USER_DATA_DIR, 'storage'));
  const initial = storage.getState();

  const searchRegistry = new SearchEngineRegistry(
    initial.settings.customSearchEngines,
    initial.settings.searchEngine
  );

  let workspaces: Workspace[] = initial.workspaces.map((w) => ({
    ...w,
    pinnedTabIds: [...w.pinnedTabIds],
  }));
  let activeWorkspaceId = workspaces.some((w) => w.id === initial.activeWorkspaceId)
    ? initial.activeWorkspaceId
    : workspaces[0].id;

  const isWorkspaceShieldEnabled = (wsId: string) =>
    workspaces.find((w) => w.id === wsId)?.shieldEnabled ?? true;

  let tabs: Tab[] = (initial.tabs.length > 0 ? initial.tabs : []).map((t) => ({
    ...t,
    workspaceId: workspaces.some((w) => w.id === t.workspaceId) ? t.workspaceId : activeWorkspaceId,
    audible: false,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    blockedCount: 0,
  }));

  for (const ws of workspaces) {
    if (!tabs.some((t) => t.workspaceId === ws.id)) {
      const now = Date.now();
      tabs.push({
        id: `tab-${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: ws.id,
        url: INTERNAL_ROUTES.newtab.url,
        title: 'New Tab',
        favicon: '',
        pinned: false,
        muted: false,
        audible: false,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        zoomFactor: initial.settings.defaultZoom ?? 1,
        lastActiveAt: now,
        createdAt: now,
        error: null,
        blockedCount: 0,
      });
    }
  }

  let activeTabId: string | null =
    tabs.find((t) => t.id === initial.activeTabId && t.workspaceId === activeWorkspaceId)?.id ??
    tabs.find((t) => t.workspaceId === activeWorkspaceId)?.id ??
    tabs[0]?.id ??
    null;

  const hostEngine = process.env.KINESIS_HOST_ENGINE === 'cef' ? 'Chromium/CEF' : 'WebKit';
  const chromeVersion = process.env.KINESIS_CHROME_VERSION || (hostEngine === 'Chromium/CEF' ? 'Chromium' : 'WebKit');
  let windowState: WindowState = {
    isMaximized: false,
    isFullScreen: false,
    isFocused: true,
    platform: process.platform === 'win32' || process.platform === 'linux' ? process.platform : 'darwin',
    arch: process.arch,
    version: '2.0.0',
    electronVersion: `Custom Host (${hostEngine} + Node ${process.versions.node})`,
    chromeVersion,
    nodeVersion: process.versions.node,
  };

  let devToolsMode: DevToolsMode = 'closed';
  let consoleLogs: ConsoleLogEntry[] = [];
  let downloads: DownloadItem[] = [...storage.getDownloads()];
  let closedStack: Array<Pick<Tab, 'workspaceId' | 'url' | 'title' | 'pinned'>> = [];
  let findState: FindInPageState = { active: false, query: '', activeMatchOrdinal: 0, matches: 0 };
  let hostPrinters: string[] = [];
  const pendingDialogs = new Map<string, (paths: string[] | null) => void>();
  const pendingEvals = new Map<string, (res: { ok: boolean; value?: unknown; error?: string }) => void>();
  const evalTabScript = (
    tabId: string,
    code: string,
    timeoutMs = 4500
  ): Promise<{ ok: boolean; value?: unknown; error?: string }> =>
    new Promise((resolve) => {
      const id = `ev-${crypto.randomUUID().slice(0, 8)}`;
      const timer = setTimeout(() => {
        if (!pendingEvals.has(id)) return;
        pendingEvals.delete(id);
        resolve({ ok: false, error: 'Script evaluation timed out.' });
      }, timeoutMs);
      pendingEvals.set(id, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      sendHostCmd('shell.evalInTab', { id, tabId, code });
    });
  const pendingTranscriptions = new Map<string, (res: import('@shared/ipc').VoiceTranscribeResult) => void>();
  const requestNativeTranscription = (
    wavPath: string,
    locale: string
  ): Promise<import('@shared/ipc').VoiceTranscribeResult> =>
    new Promise((resolve) => {
      const id = `stt-${crypto.randomUUID().slice(0, 8)}`;
      const timer = setTimeout(() => {
        if (!pendingTranscriptions.has(id)) return;
        pendingTranscriptions.delete(id);
        resolve({
          ok: false,
          code: 'TIMEOUT',
          fallbackAllowed: true,
          error: 'In-process speech recognition timed out.',
        });
      }, 7500);
      pendingTranscriptions.set(id, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      sendHostCmd('shell.transcribeSpeech', { id, wavPath, locale });
    });
  const requestOpenDialog = (opts: {
    title: string;
    extensions?: string[];
    canChooseDirectories?: boolean;
    canChooseFiles?: boolean;
  }): Promise<string[] | null> =>
    new Promise((resolve) => {
      const id = `dlg-${crypto.randomUUID().slice(0, 8)}`;
      pendingDialogs.set(id, resolve);
      sendHostCmd('shell.openFileDialog', { id, ...opts });
    });
  const requestSaveDialog = (opts: { title: string; defaultName: string }): Promise<string | null> =>
    new Promise((resolve) => {
      const id = `dlg-${crypto.randomUUID().slice(0, 8)}`;
      pendingDialogs.set(id, (paths) => resolve(paths?.[0] ?? null));
      sendHostCmd('shell.saveFileDialog', { id, ...opts });
    });
  let whatsappState: WhatsAppState = {
    open: false,
    loading: false,
    unreadCount: 0,
    partition: 'persist:kinesis-whatsapp',
  };

  const osVault = new HostVaultSafeStorage();
  let memoryShreddedThisSession = false;
  let historyBackfillAttempted = false;
  const memoryEngine = new MemoryGraphEngine({
    storageDir: path.join(USER_DATA_DIR, 'memory-graph'),
    safeStorage: osVault,
    deferHydrate: true,
    onDelta: (delta) => emitToShell('graph-updated', delta),
  });
  const backfillMemoryIfEmpty = () => {
    if (memoryShreddedThisSession || historyBackfillAttempted) return;
    historyBackfillAttempted = true;
    memoryEngine.backfillFromHistory(storage.getHistory());
  };

  const timeTravelEngine = new TimeTravelEngine({
    resolveGraphNodeId: (url) => {
      const canonical = normalizeUrlForGraph(url);
      return canonical ? hashNodeId('page', canonical) : null;
    },
  });

  let shieldBroadcastTimer: NodeJS.Timeout | null = null;
  let tabsBroadcastTimer: NodeJS.Timeout | null = null;
  const emitPatch = (patch: StatePatch) => {
    if (patch.settings?.wallpaper?.customImageUrl) {
      patch = {
        ...patch,
        settings: {
          ...patch.settings,
          wallpaper: {
            ...patch.settings.wallpaper,
            customImageUrl: remapMediaUrl(patch.settings.wallpaper.customImageUrl),
          },
        },
      };
    }
    emitToShell('state-patch', patch);
  };

  const scheduleTabsSync = () => {
    if (tabsBroadcastTimer) return;
    tabsBroadcastTimer = setTimeout(() => {
      tabsBroadcastTimer = null;
      emitPatch({ tabs, activeTabId });
    }, 180);
  };

  const scheduleShieldSync = () => {
    if (shieldBroadcastTimer) return;
    shieldBroadcastTimer = setTimeout(() => {
      shieldBroadcastTimer = null;
      emitPatch({ shield: privacyEngine.getStats() });
      storage.setShieldSnapshot(privacyEngine.getPersistedSnapshot());
    }, 180);
  };

  const privacyEngine = new PrivacyEngine(initial.shield, {
    onBlocked: (evt) => {
      if (evt.tabId) {
        tabs = tabs.map((t) =>
          t.id === evt.tabId ? { ...t, blockedCount: t.blockedCount + 1 } : t
        );
        scheduleTabsSync();
        timeTravelEngine.appendEvent(evt.tabId, evt.workspaceId, {
          category: 'network',
          action: 'network.blocked',
          target: evt.url,
          summary: `Blocked (${evt.category}): ${evt.host} [${evt.rule}]`,
          payload: { blocked: true, category: evt.category, rule: evt.rule, host: evt.host },
          heapAllocBytes: 256,
        });
      }
      scheduleShieldSync();
    },
    isWorkspaceShieldEnabled,
    getUserAgentMode: () => storage.getState().settings.userAgentMode ?? 'default',
  });

  const pluginManager = new PluginManager(initial.plugins, (pluginTraces) => {
    emitPatch({ pluginTraces });
  });

  const pluginHost = new PluginHost(
    {
      storageDir: path.join(USER_DATA_DIR, 'plugins'),
      getActiveTab: () => {
        const t = tabs.find((x) => x.id === activeTabId);
        return t ? { id: t.id, url: t.url, title: t.title, workspaceId: t.workspaceId, pinned: t.pinned } : null;
      },
      listTabs: () =>
        tabs
          .filter((t) => t.workspaceId === activeWorkspaceId)
          .map((t) => ({ id: t.id, url: t.url, title: t.title, workspaceId: t.workspaceId, pinned: t.pinned })),
      openTab: (url) => {
        createTab(url);
      },
      insertCssIntoActive: (css) => {
        if (activeTabId) sendHostCmd('shell.injectCss', { tabId: activeTabId, css });
      },
      notify: (msg, tone) => emitToast(msg, tone),
    },
    BUILTIN_SDK_PLUGINS
  );

  const documentLibrary = new DocumentLibraryStore(path.join(USER_DATA_DIR, 'library'));
  const autofillEngine = new AutofillEngine(path.join(USER_DATA_DIR, 'autofill'), osVault, false, true);
  const wallpaperStore = new WallpaperStore(USER_DATA_DIR);
  const voiceEngine = new VoiceEngine({
    resourcesPath: process.env.KINESIS_RESOURCES_PATH,
    nativeMacTranscriber:
      process.platform === 'darwin' && hostEngine === 'Chromium/CEF'
        ? requestNativeTranscription
        : undefined,
    onLog: (evt) => {
      const entry: ConsoleLogEntry = {
        id: `voice-${crypto.randomUUID().slice(0, 8)}`,
        tabId: activeTabId ?? '__shell__',
        workspaceId: activeWorkspaceId,
        level: evt.level === 'error' ? 'error' : evt.level === 'warn' ? 'warn' : 'info',
        message: `[${evt.action}] ${evt.message}`,
        source: 'voice-engine',
        line: 0,
        timestamp: Date.now(),
      };
      consoleLogs = [entry, ...consoleLogs].slice(0, 250);
      emitPatch({ consoleLogs });
      if (activeTabId) {
        timeTravelEngine.appendEvent(activeTabId, activeWorkspaceId, {
          category: 'console',
          action: evt.action,
          target: 'voice:speech',
          summary: evt.message,
          payload: evt.meta ?? {},
          timestamp: entry.timestamp,
        });
      }
    },
  });

  const persistTabs = () => {
    storage.setTabsSnapshot(
      tabs.map((t) => ({
        id: t.id,
        workspaceId: t.workspaceId,
        url: t.url,
        title: t.title,
        favicon: t.favicon,
        pinned: t.pinned,
        muted: t.muted,
        zoomFactor: t.zoomFactor,
        lastActiveAt: t.lastActiveAt,
        createdAt: t.createdAt,
      })),
      activeTabId
    );
  };

  let lastSyncedEasylistVersion = 0;
  const syncHostShieldAll = () => {
    const shieldStats = privacyEngine.getStats();
    const policies = workspaces.map((ws) => ({
      workspaceId: ws.id,
      partition: ws.partition,
      ...privacyEngine.exportHostShieldPolicy(ws.id),
      matcher: privacyEngine.exportNativeBlockMatcher(ws.id),
    }));
    const currentEasylistVersion = privacyEngine.getEasylistVersion();
    const shouldSendEasylist = currentEasylistVersion !== lastSyncedEasylistVersion;
    const easylistDomains = shouldSendEasylist ? privacyEngine.exportEasylistDomains() : undefined;
    if (shouldSendEasylist) {
      lastSyncedEasylistVersion = currentEasylistVersion;
    }
    sendHostCmd('shell.syncShieldRules', {
      policies,
      ...(easylistDomains ? { easylistDomains } : {}),
      blockEasylist: shieldStats.enabled && (shieldStats.blockAds || shieldStats.blockTrackers),
      fpScript: privacyEngine.isFingerprintProtectionActive() ? buildFingerprintShieldScript(true) : '',
      adScript: buildAdShieldScript(
        shieldStats.enabled && shieldStats.blockAds,
        COSMETIC_AD_HIDE_CSS,
        shieldStats.allowlist
      ),
      shieldProbeScript: hostEngine === 'Chromium/CEF' ? '' : privacyEngine.exportSubresourceProbeScript(),
      ttScript: buildTimeTravelCaptureScript(),
      userAgent: getConsistentDesktopUserAgent(storage.getState().settings.userAgentMode),
    });
  };

  const syncHostActiveTab = () => {
    const active = tabs.find((t) => t.id === activeTabId) ?? null;
    if (!active) return;
    sendHostCmd('shell.activateTab', {
      tabId: active.id,
      workspaceId: active.workspaceId,
      url: active.url,
      isInternal: isInternalUrl(active.url),
      zoomFactor: active.zoomFactor,
      muted: active.muted,
    });
  };

  const resolveInput = (raw: string): string => {
    const target = resolveOmniboxTarget(raw, {
      providers: searchRegistry.getAll(),
      activeEngineId: searchRegistry.getDefaultId(),
      bookmarks: storage.getBookmarks(),
      history: storage.getHistory(),
      enableHistoryBookmarks: storage.getState().settings.omniboxHistoryBookmarksEnabled !== false,
    });
    console.log('[omnibox]', raw, '->', target);
    return target;
  };

  const maybeRouteLocalPdf = (rawUrl: string, allowLocalFile = true): string => {
    if (!allowLocalFile) return rawUrl;
    if (!rawUrl.toLowerCase().startsWith('file://') || !isPdfUrl(rawUrl)) return rawUrl;
    try {
      const localPath = fileURLToPath(rawUrl);
      if (fs.existsSync(localPath)) {
        const added = documentLibrary.registerFile(localPath);
        return `${INTERNAL_ROUTES.docs.url}?doc=${encodeURIComponent(added.doc.id)}`;
      }
    } catch {
      // fall through to normal navigation
    }
    return rawUrl;
  };

  const createTab = (
    rawUrl?: string,
    options?: { workspaceId?: string; pinned?: boolean; background?: boolean; fromRemoteTab?: boolean }
  ): Tab => {
    const wsId = options?.workspaceId && workspaces.some((w) => w.id === options.workspaceId)
      ? options.workspaceId
      : activeWorkspaceId;
    const allowLocalFile = !options?.fromRemoteTab;
    const resolved = rawUrl ? resolveInput(rawUrl) : INTERNAL_ROUTES.newtab.url;
    const safeUrl =
      !allowLocalFile && resolved.toLowerCase().startsWith('file:')
        ? INTERNAL_ROUTES.newtab.url
        : resolved;
    const url = rawUrl ? maybeRouteLocalPdf(safeUrl, allowLocalFile) : INTERNAL_ROUTES.newtab.url;
    const now = Date.now();
    const tab: Tab = {
      id: `tab-${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: wsId,
      url,
      title: isInternalUrl(url) ? getInternalTitle(url) : url,
      favicon: '',
      pinned: Boolean(options?.pinned),
      muted: false,
      audible: false,
      loading: !isInternalUrl(url),
      canGoBack: false,
      canGoForward: false,
      zoomFactor: storage.getState().settings.defaultZoom ?? 1,
      lastActiveAt: now,
      createdAt: now,
      error: null,
      blockedCount: 0,
    };
    tabs = [...tabs, tab];
    if (!options?.background) activeTabId = tab.id;
    persistTabs();
    emitPatch({ tabs, activeTabId, canReopenClosedTab: closedStack.length > 0 });
    if (!isInternalUrl(url)) {
      sendHostCmd('shell.navigateTab', { tabId: tab.id, workspaceId: wsId, url });
    }
    if (!options?.background) syncHostActiveTab();
    return tab;
  };

  const navigateTab = (tabId: string, rawInput: string): void => {
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const url = maybeRouteLocalPdf(resolveInput(rawInput));
    const cleaned = !isInternalUrl(url) ? privacyEngine.stripTrackingParams(url) : null;
    const finalUrl = cleaned ?? url;
    if (cleaned) {
      privacyEngine.recordExternalBlock({
        tabId,
        workspaceId: tabs[idx].workspaceId,
        url,
        resourceType: 'mainFrame',
        category: 'tracker',
        rule: 'strip:tracking-params',
      });
    }
    const next = [...tabs];
    next[idx] = {
      ...next[idx],
      url: finalUrl,
      title: isInternalUrl(finalUrl) ? getInternalTitle(finalUrl) : finalUrl,
      loading: !isInternalUrl(finalUrl),
      error: null,
      blockedCount: 0,
    };
    tabs = next;
    persistTabs();
    emitPatch({ tabs, activeTabId });
    if (!isInternalUrl(finalUrl)) {
      timeTravelEngine.initTabBaseline(tabId, tabs[idx].workspaceId, {
        url: finalUrl,
        title: tabs[idx].title,
        capturedAt: Date.now(),
        viewport: { width: 1280, height: 800 },
        scroll: { x: 0, y: 0 },
        domNodes: {},
        cssVars: {},
        stylesheets: [],
        storage: { localStorage: {}, sessionStorage: {}, cookies: [] },
      });
      sendHostCmd('shell.navigateTab', {
        tabId,
        workspaceId: tabs[idx].workspaceId,
        url: finalUrl,
      });
    }
    if (tabId === activeTabId) syncHostActiveTab();
  };

  const syncShield = (): ShieldStats => {
    const stats = privacyEngine.getStats();
    storage.setShieldSnapshot(privacyEngine.getPersistedSnapshot());
    emitPatch({ shield: stats });
    syncHostShieldAll();
    return stats;
  };

  const getSettings = (): BrowserSettings => {
    const s = storage.getState().settings;
    return {
      ...s,
      wallpaper: {
        ...s.wallpaper,
        customImageUrl: remapMediaUrl(s.wallpaper.customImageUrl),
      },
    };
  };

  const getSnapshot = (): BrowserSnapshot => ({
    window: windowState,
    settings: getSettings(),
    searchEngines: searchRegistry.getAll(),
    workspaces,
    activeWorkspaceId,
    tabs,
    activeTabId,
    bookmarks: storage.getBookmarks(),
    history: storage.getHistory(),
    shield: privacyEngine.getStats(),
    plugins: pluginManager.getAll(),
    sdkPlugins: pluginHost.list(),
    whatsapp: whatsappState,
    downloads,
    devToolsMode,
    consoleLogs,
    pluginTraces: pluginManager.getTraces(),
    canReopenClosedTab: closedStack.length > 0,
    findState,
    activeToast: null,
  });

  const VALID_TT_CATEGORIES = new Set<TimeTravelCategory>([
    'dom',
    'css',
    'network',
    'storage',
    'console',
    'input',
  ]);

  const handleHostEvent = (event: string, payload: Record<string, unknown>) => {
    if (event === 'host.ready') {
      if (typeof payload.vaultKeyB64 === 'string' && payload.vaultKeyB64.length > 0) {
        osVault.setMasterKeyBase64(payload.vaultKeyB64);
      }
      if (Array.isArray(payload.printers)) {
        hostPrinters = payload.printers.map(String).filter(Boolean);
      }
      if (typeof payload.micAuth === 'string' || typeof payload.speechAuth === 'string') {
        voiceEngine.setNativePermissionStatus({
          micAuth: typeof payload.micAuth === 'string' ? payload.micAuth : undefined,
          speechAuth: typeof payload.speechAuth === 'string' ? payload.speechAuth : undefined,
        });
      }
      void voiceEngine.probeStartupStatus();
      syncHostShieldAll();
      syncHostActiveTab();
      return;
    }
    if (event === 'host.evalResult') {
      const id = String(payload.id || '');
      const resolver = pendingEvals.get(id);
      if (resolver) {
        pendingEvals.delete(id);
        resolver({
          ok: Boolean(payload.ok),
          value: payload.value,
          error: typeof payload.error === 'string' ? payload.error : undefined,
        });
      }
      return;
    }
    if (event === 'host.downloadUpdated') {
      const dlId = String(payload.id || '');
      if (!dlId) return;
      const savePath = String(payload.savePath || '');
      const filename = String(payload.suggestedName || (savePath ? path.basename(savePath) : 'download'));
      const item: DownloadItem = {
        id: dlId,
        filename,
        url: String(payload.url || ''),
        savePath,
        totalBytes: Number(payload.totalBytes || 0),
        receivedBytes: Number(payload.receivedBytes || 0),
        state: (payload.state as DownloadItem['state']) || 'progressing',
        startedAt: downloads.find((d) => d.id === dlId)?.startedAt ?? Date.now(),
        workspaceId: String(payload.workspaceId || activeWorkspaceId),
      };
      downloads = storage.upsertDownload(item);
      emitPatch({ downloads });
      return;
    }
    if (event === 'host.pdfDownloaded') {
      const tabId = String(payload.tabId || activeTabId || '');
      const filePath = String(payload.filePath || '');
      if (!filePath || !fs.existsSync(filePath)) return;
      try {
        const added = documentLibrary.registerFile(filePath);
        const docsUrl = `${INTERNAL_ROUTES.docs.url}?doc=${encodeURIComponent(added.doc.id)}`;
        const idx = tabs.findIndex((t) => t.id === tabId);
        if (idx !== -1) {
          const next = [...tabs];
          next[idx] = {
            ...next[idx],
            url: docsUrl,
            title: added.doc.name,
            loading: false,
            error: null,
          };
          tabs = next;
          persistTabs();
          emitPatch({ tabs, activeTabId });
          if (tabId === activeTabId) syncHostActiveTab();
        } else {
          createTab(docsUrl);
        }
      } catch (err) {
        emitToast(err instanceof Error ? err.message : 'Could not open PDF.', 'error');
      }
      return;
    }
    if (event === 'host.dialogResult') {
      const id = String(payload.id || '');
      const resolver = pendingDialogs.get(id);
      if (resolver) {
        pendingDialogs.delete(id);
        const paths = Array.isArray(payload.paths) ? payload.paths.map(String) : null;
        resolver(paths && paths.length > 0 ? paths : null);
      }
      return;
    }
    if (event === 'host.voiceEvent') {
      emitToShell('voice-event', payload);
      return;
    }
    if (event === 'host.transcribeResult') {
      const id = String(payload.id || '');
      const resolver = pendingTranscriptions.get(id);
      if (resolver) {
        pendingTranscriptions.delete(id);
        resolver({
          ok: Boolean(payload.ok),
          text: typeof payload.text === 'string' ? payload.text : undefined,
          code: typeof payload.code === 'string'
            ? (payload.code as import('@shared/ipc').VoiceTranscribeResult['code'])
            : undefined,
          error: typeof payload.error === 'string' ? payload.error : undefined,
          fallbackAllowed: Boolean(payload.fallbackAllowed),
        });
      }
      return;
    }
    if (event === 'host.windowState') {
      windowState = { ...windowState, ...(payload as Partial<WindowState>) };
      emitPatch({ window: windowState });
      return;
    }
    if (event === 'host.shortcut') {
      emitToShell('shortcut', payload.action as ShortcutAction);
      return;
    }
    if (event === 'host.tabNavigated') {
      const tabId = String(payload.tabId || '');
      const url = String(payload.url || '');
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx === -1 || !url) return;
      const prevUrl = tabs[idx].url;
      const nextTitle = prevUrl === url ? tabs[idx].title : '';
      const next = [...tabs];
      next[idx] = {
        ...next[idx],
        url,
        canGoBack: Boolean(payload.canGoBack),
        canGoForward: Boolean(payload.canGoForward),
        error: null,
      };
      tabs = next;
      storage.recordHistory(url, nextTitle || url, next[idx].workspaceId, next[idx].favicon);
      memoryEngine.enqueueCapture({
        url,
        title: nextTitle,
        favicon: next[idx].favicon,
        transitionType: 'link',
        tabId,
        workspaceId: next[idx].workspaceId,
        timestamp: Date.now(),
      });
      persistTabs();
      emitPatch({ tabs, history: storage.getHistory() });
      return;
    }
    if (event === 'host.tabTitle') {
      const tabId = String(payload.tabId || '');
      const title = String(payload.title || '');
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx !== -1 && title) {
        tabs = tabs.map((t, i) => (i === idx ? { ...t, title } : t));
        const updatedTab = tabs[idx];
        if (!isInternalUrl(updatedTab.url)) {
          memoryEngine.enqueueCapture({
            url: updatedTab.url,
            title,
            favicon: updatedTab.favicon,
            transitionType: 'link',
            tabId,
            workspaceId: updatedTab.workspaceId,
            timestamp: Date.now(),
          });
        }
        persistTabs();
        emitPatch({ tabs });
      }
      return;
    }
    if (event === 'host.tabLoading') {
      const tabId = String(payload.tabId || '');
      const loading = Boolean(payload.loading);
      if (tabId === '__whatsapp__') {
        whatsappState = { ...whatsappState, loading };
        emitPatch({ whatsapp: whatsappState });
        if (!loading) {
          sendHostCmd('shell.injectCss', { tabId: '__whatsapp__', css: buildWhatsAppLayoutCss() });
        }
        return;
      }
      tabs = tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              loading,
              canGoBack: typeof payload.canGoBack === 'boolean' ? payload.canGoBack : t.canGoBack,
              canGoForward: typeof payload.canGoForward === 'boolean' ? payload.canGoForward : t.canGoForward,
            }
          : t
      );
      emitPatch({ tabs });
      if (!loading && tabId) {
        const loadedTab = tabs.find((t) => t.id === tabId);
        if (loadedTab && !isInternalUrl(loadedTab.url)) {
          const siteCss = privacyEngine.getCosmeticCssForUrl(loadedTab.url);
          if (siteCss) {
            sendHostCmd('shell.injectCss', { tabId, css: siteCss });
          }
        }
      }
      return;
    }
    if (event === 'host.tabConsole') {
      const tabId = String(payload.tabId || '');
      const tab = tabs.find((t) => t.id === tabId);
      const level = (payload.level as ConsoleLogEntry['level']) || 'log';
      const message = String(payload.message || '').slice(0, 1200);
      const entry: ConsoleLogEntry = {
        id: `log-${crypto.randomUUID().slice(0, 8)}`,
        tabId,
        workspaceId: tab?.workspaceId ?? activeWorkspaceId,
        level,
        message,
        source: String(payload.source || tab?.url || 'page'),
        line: Number(payload.line || 0),
        timestamp: Date.now(),
      };
      consoleLogs = [entry, ...consoleLogs].slice(0, 250);
      emitPatch({ consoleLogs });
      if (tabId && tab && !isInternalUrl(tab.url)) {
        timeTravelEngine.appendEvent(tabId, tab.workspaceId, {
          category: 'console',
          action: `console.${level}`,
          target: `console:${level}`,
          summary: message,
          payload: { level, source: entry.source, line: entry.line },
          timestamp: entry.timestamp,
        });
      }
      return;
    }
    if (event === 'host.blockedRequest') {
      const tabId = typeof payload.tabId === 'string' ? payload.tabId : null;
      const tab = tabId ? tabs.find((t) => t.id === tabId) : undefined;
      privacyEngine.recordExternalBlock({
        tabId,
        workspaceId: String(payload.workspaceId || tab?.workspaceId || activeWorkspaceId),
        url: String(payload.url || ''),
        resourceType: String(payload.resourceType || 'subresource'),
        category: (payload.category as 'ad' | 'tracker' | 'telemetry' | 'fingerprint' | 'custom') || 'tracker',
        rule: String(payload.rule || 'webkit:content-rule'),
      });
      return;
    }
    if (event === 'host.fingerprintEvent') {
      const tabId = typeof payload.tabId === 'string' ? payload.tabId : null;
      const tab = tabId ? tabs.find((t) => t.id === tabId) : undefined;
      privacyEngine.recordFingerprintAttempt(
        tabId,
        tab?.workspaceId ?? activeWorkspaceId,
        String(payload.api || 'probe').slice(0, 48),
        String(payload.host || 'unknown').slice(0, 128)
      );
      return;
    }
    if (event === 'host.ttBaseline') {
      const tabId = String(payload.tabId || '');
      const tab = tabs.find((t) => t.id === tabId);
      const b = payload.baseline as Partial<TimeTravelBaselineSnapshot> | undefined;
      if (!tabId || !tab || !b || typeof b.url !== 'string') return;
      timeTravelEngine.initTabBaseline(tabId, tab.workspaceId, {
        url: b.url.slice(0, 1024),
        title: typeof b.title === 'string' ? b.title.slice(0, 240) : b.url,
        capturedAt: typeof b.capturedAt === 'number' ? b.capturedAt : Date.now(),
        viewport: b.viewport ?? { width: 1280, height: 800 },
        scroll: b.scroll ?? { x: 0, y: 0 },
        domNodes: b.domNodes && typeof b.domNodes === 'object' ? b.domNodes : {},
        cssVars: b.cssVars && typeof b.cssVars === 'object' ? b.cssVars : {},
        stylesheets: Array.isArray(b.stylesheets) ? b.stylesheets.slice(0, 40).map(String) : [],
        storage: b.storage ?? { localStorage: {}, sessionStorage: {}, cookies: [] },
      });
      return;
    }
    if (event === 'host.ttBatch') {
      const tabId = String(payload.tabId || '');
      const tab = tabs.find((t) => t.id === tabId);
      const batch = payload.events;
      if (!tabId || !tab || !Array.isArray(batch)) return;
      for (const item of batch.slice(0, 80)) {
        if (!item || typeof item !== 'object') continue;
        const e = item as Partial<TimeTravelEventInput>;
        if (!e.category || !VALID_TT_CATEGORIES.has(e.category)) continue;
        if (typeof e.action !== 'string' || typeof e.target !== 'string') continue;
        timeTravelEngine.appendEvent(tabId, tab.workspaceId, {
          category: e.category,
          action: e.action.slice(0, 48),
          target: e.target.slice(0, 140),
          summary: typeof e.summary === 'string' ? e.summary.slice(0, 260) : e.action,
          payload: e.payload && typeof e.payload === 'object' ? e.payload : {},
          timestamp: typeof e.timestamp === 'number' ? e.timestamp : Date.now(),
        });
      }
      return;
    }
  };

  const handlers: Record<string, (...args: unknown[]) => unknown> = {
    getSnapshot: () => getSnapshot(),

    'window.minimize': () => sendHostCmd('shell.windowAction', { action: 'minimize' }),
    'window.toggleMaximize': () => sendHostCmd('shell.windowAction', { action: 'maximize' }),
    'window.close': () => sendHostCmd('shell.windowAction', { action: 'close' }),
    'window.setLayoutInsets': (insets) =>
      sendHostCmd('shell.setLayout', ((insets as LayoutInsets) ?? {}) as unknown as Record<string, unknown>),
    'window.setOverlayActive': (active) =>
      sendHostCmd('shell.setOverlay', { active: Boolean(active) }),

    'tabs.create': (url, options) =>
      createTab(
        typeof url === 'string' ? url : undefined,
        options as { workspaceId?: string; pinned?: boolean; background?: boolean; fromRemoteTab?: boolean }
      ),
    'tabs.activate': (tabId) => {
      const id = String(tabId);
      const target = tabs.find((t) => t.id === id);
      if (!target) return;
      activeTabId = id;
      tabs = tabs.map((t) => (t.id === id ? { ...t, lastActiveAt: Date.now() } : t));
      persistTabs();
      emitPatch({ tabs, activeTabId });
      syncHostActiveTab();
    },
    'tabs.close': (tabId) => {
      const id = String(tabId);
      const target = tabs.find((t) => t.id === id);
      if (!target) return;
      if (!isInternalUrl(target.url)) {
        closedStack = [{ workspaceId: target.workspaceId, url: target.url, title: target.title, pinned: target.pinned }, ...closedStack].slice(0, 20);
      }
      timeTravelEngine.deleteTab(id);
      sendHostCmd('shell.closeTab', { tabId: id });
      tabs = tabs.filter((t) => t.id !== id);
      const remaining = tabs.filter((t) => t.workspaceId === target.workspaceId);
      if (remaining.length === 0) {
        createTab(INTERNAL_ROUTES.newtab.url, { workspaceId: target.workspaceId });
        return;
      }
      if (activeTabId === id) activeTabId = remaining[remaining.length - 1].id;
      persistTabs();
      emitPatch({ tabs, activeTabId, canReopenClosedTab: closedStack.length > 0 });
      syncHostActiveTab();
    },
    'tabs.reopenClosed': () => {
      const last = closedStack.shift();
      if (!last) return null;
      return createTab(last.url, { workspaceId: last.workspaceId, pinned: last.pinned });
    },
    'tabs.navigate': (tabId, input) => navigateTab(String(tabId), String(input)),
    'tabs.back': (tabId) => sendHostCmd('shell.goBack', { tabId: String(tabId) }),
    'tabs.forward': (tabId) => sendHostCmd('shell.goForward', { tabId: String(tabId) }),
    'tabs.reload': (tabId, hard) => sendHostCmd('shell.reloadTab', { tabId: String(tabId), hard: Boolean(hard) }),
    'tabs.stop': (tabId) => sendHostCmd('shell.stopTab', { tabId: String(tabId) }),
    'tabs.togglePin': (tabId) => {
      tabs = tabs.map((t) => (t.id === tabId ? { ...t, pinned: !t.pinned } : t));
      persistTabs();
      emitPatch({ tabs });
    },
    'tabs.toggleMute': (tabId) => {
      const id = String(tabId);
      tabs = tabs.map((t) => (t.id === id ? { ...t, muted: !t.muted } : t));
      const updated = tabs.find((t) => t.id === id);
      if (updated) sendHostCmd('shell.setMuted', { tabId: id, muted: updated.muted });
      persistTabs();
      emitPatch({ tabs });
    },
    'tabs.duplicate': (tabId) => {
      const src = tabs.find((t) => t.id === tabId);
      if (!src) return null;
      return createTab(src.url, { workspaceId: src.workspaceId, pinned: src.pinned });
    },
    'tabs.reorder': (tabId, toIndex) => {
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      const next = [...tabs];
      const [item] = next.splice(idx, 1);
      next.splice(Math.max(0, Math.min(next.length, Number(toIndex))), 0, item);
      tabs = next;
      persistTabs();
      emitPatch({ tabs });
    },
    'tabs.moveToWorkspace': (tabId, workspaceId) => {
      const id = String(tabId);
      const wsId = String(workspaceId);
      if (!workspaces.some((w) => w.id === wsId)) return;
      tabs = tabs.map((t) => (t.id === id ? { ...t, workspaceId: wsId } : t));
      persistTabs();
      emitPatch({ tabs });
    },
    'tabs.setZoom': (tabId, factor) => {
      const id = String(tabId);
      const clamped = Math.max(0.5, Math.min(2.5, Number(factor) || 1));
      tabs = tabs.map((t) => (t.id === id ? { ...t, zoomFactor: clamped } : t));
      sendHostCmd('shell.setZoom', { tabId: id, factor: clamped });
      persistTabs();
      emitPatch({ tabs });
    },
    'tabs.find': (tabId, query) => {
      findState = { ...findState, active: true, query: String(query || '') };
      sendHostCmd('shell.find', { tabId: String(tabId), query: findState.query });
      emitPatch({ findState });
    },
    'tabs.stopFind': (tabId) => {
      findState = { active: false, query: '', activeMatchOrdinal: 0, matches: 0 };
      sendHostCmd('shell.stopFind', { tabId: String(tabId || activeTabId || '') });
      emitPatch({ findState });
    },
    'tabs.closeOthers': (tabId) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      const toClose = tabs.filter((t) => t.workspaceId === target.workspaceId && t.id !== target.id && !t.pinned);
      for (const c of toClose) {
        timeTravelEngine.deleteTab(c.id);
        sendHostCmd('shell.closeTab', { tabId: c.id });
      }
      tabs = tabs.filter((t) => !toClose.some((c) => c.id === t.id));
      activeTabId = target.id;
      persistTabs();
      emitPatch({ tabs, activeTabId });
      syncHostActiveTab();
    },
    'tabs.print': (tabId, options) => {
      const opts = normalizePrintOptions(options as Partial<PrintJobOptions> | undefined);
      sendHostCmd('shell.print', {
        tabId: String(tabId || activeTabId || ''),
        options: opts,
        css: buildPrintCss(opts),
      });
    },
    'tabs.printToPDF': async (tabId, options) => {
      const opts = normalizePrintOptions(options as Partial<PrintJobOptions> | undefined);
      const savePath = await requestSaveDialog({ title: 'Save Page as PDF', defaultName: 'Kinesis-Page.pdf' });
      if (!savePath) return { ok: false, cancelled: true };
      sendHostCmd('shell.printPdf', {
        tabId: String(tabId || activeTabId || ''),
        options: opts,
        css: buildPrintCss(opts),
        savePath,
      });
      return { ok: true, filePath: savePath };
    },

    'workspaces.create': (raw) => {
      const input = raw as { name: string; color: string; icon: string; description?: string };
      const cleanName = (input.name || 'Workspace').trim();
      const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18);
      const id = `${slug || 'ws'}-${crypto.randomUUID().slice(0, 6)}`;
      const ws: Workspace = {
        id,
        name: cleanName,
        color: input.color || '#38BDF8',
        icon: input.icon || 'layers',
        partition: `persist:kinesis-ws-${id}`,
        description: input.description?.trim() || 'Isolated WebKit workspace data store',
        createdAt: Date.now(),
        isolated: true,
        shieldEnabled: true,
        pinnedTabIds: [],
      };
      workspaces = [...workspaces, ws];
      storage.setWorkspaces(workspaces, activeWorkspaceId);
      syncHostShieldAll();
      emitPatch({ workspaces });
      emitToast(`Created isolated workspace "${ws.name}"`, 'success');
      return ws;
    },
    'workspaces.update': (id, patch) => {
      const wsId = String(id);
      const p = patch as Partial<Pick<Workspace, 'name' | 'color' | 'icon' | 'description' | 'shieldEnabled'>>;
      workspaces = workspaces.map((w) => (w.id === wsId ? { ...w, ...p } : w));
      storage.setWorkspaces(workspaces, activeWorkspaceId);
      if (p.shieldEnabled !== undefined) syncHostShieldAll();
      emitPatch({ workspaces });
      return workspaces.find((w) => w.id === wsId);
    },
    'workspaces.delete': (id) => {
      if (workspaces.length <= 1) throw new Error('Cannot delete the last remaining workspace.');
      const wsId = String(id);
      workspaces = workspaces.filter((w) => w.id !== wsId);
      if (activeWorkspaceId === wsId) activeWorkspaceId = workspaces[0].id;
      tabs = tabs.filter((t) => t.workspaceId !== wsId);
      if (!tabs.some((t) => t.id === activeTabId)) {
        activeTabId = tabs.find((t) => t.workspaceId === activeWorkspaceId)?.id ?? tabs[0]?.id ?? null;
      }
      storage.setWorkspaces(workspaces, activeWorkspaceId);
      persistTabs();
      emitPatch({ workspaces, activeWorkspaceId, tabs, activeTabId });
      syncHostActiveTab();
    },
    'workspaces.switch': (id) => {
      const wsId = String(id);
      if (!workspaces.some((w) => w.id === wsId)) return;
      activeWorkspaceId = wsId;
      activeTabId = tabs.find((t) => t.workspaceId === wsId)?.id ?? createTab(INTERNAL_ROUTES.newtab.url, { workspaceId: wsId }).id;
      storage.setWorkspaces(workspaces, activeWorkspaceId);
      persistTabs();
      emitPatch({ activeWorkspaceId, activeTabId });
      syncHostActiveTab();
    },
    'workspaces.getStorageInfo': (id) => {
      const ws = workspaces.find((w) => w.id === id);
      return {
        workspaceId: String(id),
        partition: ws?.partition ?? `persist:kinesis-ws-${String(id)}`,
        cookieCount: 0,
        origins: [],
        cacheSizeBytes: 0,
      };
    },
    'workspaces.clearStorage': (id) => {
      sendHostCmd('shell.clearWorkspaceData', { workspaceId: String(id) });
      emitToast('Requested workspace storage clear.', 'success');
    },

    'bookmarks.add': (input) => {
      const bm = storage.addBookmark(input as Omit<Bookmark, 'id' | 'createdAt' | 'order'>);
      emitPatch({ bookmarks: storage.getBookmarks() });
      return bm;
    },
    'bookmarks.update': (id, patch) => {
      const bm = storage.updateBookmark(String(id), patch as Partial<Pick<Bookmark, 'title' | 'url' | 'folder'>>);
      emitPatch({ bookmarks: storage.getBookmarks() });
      return bm;
    },
    'bookmarks.delete': (id) => {
      storage.deleteBookmark(String(id));
      emitPatch({ bookmarks: storage.getBookmarks() });
    },
    'bookmarks.exportJson': () => storage.exportBookmarksJson(),
    'bookmarks.importJson': (json) => {
      const res = storage.importBookmarksJson(String(json));
      emitPatch({ bookmarks: storage.getBookmarks() });
      return res;
    },

    'history.delete': (id) => {
      storage.deleteHistoryEntry(String(id));
      emitPatch({ history: storage.getHistory() });
    },
    'history.clear': (workspaceId) => {
      storage.clearHistory(typeof workspaceId === 'string' ? workspaceId : undefined);
      emitPatch({ history: storage.getHistory() });
    },

    'settings.update': (patch) => {
      const p = patch as Partial<BrowserSettings>;
      const updated = storage.updateSettings(p);
      if (p.userAgentMode !== undefined) syncHostShieldAll();
      emitPatch({ settings: getSettings() });
      return updated;
    },

    'search.setDefault': (id) => {
      const res = searchRegistry.setDefault(String(id));
      const settings = storage.setSearchState(searchRegistry.getDefaultId(), searchRegistry.getCustom());
      emitPatch({ settings, searchEngines: searchRegistry.getAll() });
      return res;
    },
    'search.addCustom': (input) => {
      const res = searchRegistry.addCustom(input as CustomSearchEngineInput);
      const settings = storage.setSearchState(searchRegistry.getDefaultId(), searchRegistry.getCustom());
      emitPatch({ settings, searchEngines: searchRegistry.getAll() });
      return res;
    },
    'search.updateCustom': (id, input) => {
      const res = searchRegistry.updateCustom(String(id), input as CustomSearchEngineInput);
      const settings = storage.setSearchState(searchRegistry.getDefaultId(), searchRegistry.getCustom());
      emitPatch({ settings, searchEngines: searchRegistry.getAll() });
      return res;
    },
    'search.deleteCustom': (id) => {
      const res = searchRegistry.deleteCustom(String(id));
      const settings = storage.setSearchState(searchRegistry.getDefaultId(), searchRegistry.getCustom());
      emitPatch({ settings, searchEngines: searchRegistry.getAll() });
      return res;
    },
    'search.resolveQuery': (input) =>
      resolveQuery(String(input), searchRegistry.getAll(), searchRegistry.getDefaultId()),

    'shield.updateConfig': (patch) => {
      privacyEngine.updateConfig(patch as Record<string, boolean>);
      return syncShield();
    },
    'shield.toggleDomainAllowlist': (domain) => {
      privacyEngine.toggleDomainAllowlist(String(domain));
      return syncShield();
    },
    'shield.addCustomRule': (rule) => {
      privacyEngine.addCustomRule(String(rule));
      return syncShield();
    },
    'shield.removeCustomRule': (rule) => {
      privacyEngine.removeCustomRule(String(rule));
      return syncShield();
    },
    'shield.testUrl': (url) => privacyEngine.evaluateRequest(String(url)),
    'shield.resetStats': () => {
      privacyEngine.resetStats();
      return syncShield();
    },

    'plugins.toggle': (id) => {
      const list = pluginManager.toggle(String(id));
      storage.setPlugins(list);
      emitPatch({ plugins: list });
      return list;
    },
    'plugins.installJson': (json) => {
      const res = pluginManager.installFromJson(String(json));
      if (res.ok) {
        storage.setPlugins(pluginManager.getAll());
        emitPatch({ plugins: pluginManager.getAll() });
      }
      return res;
    },
    'plugins.installFolder': async () => {
      const picked = await requestOpenDialog({
        title: 'Select Kinesis Plugin Folder',
        canChooseDirectories: true,
        canChooseFiles: false,
      });
      if (!picked?.[0]) return { ok: false, cancelled: true };
      const manifestPath = path.join(picked[0], 'manifest.json');
      if (!fs.existsSync(manifestPath)) {
        return { ok: false, error: 'Selected folder does not contain a manifest.json file.' };
      }
      const res = pluginManager.installFromJson(fs.readFileSync(manifestPath, 'utf-8'));
      if (res.ok) {
        storage.setPlugins(pluginManager.getAll());
        emitPatch({ plugins: pluginManager.getAll() });
      }
      return res;
    },
    'plugins.uninstall': (id) => {
      const list = pluginManager.uninstall(String(id));
      storage.setPlugins(list);
      emitPatch({ plugins: list });
      return list;
    },
    'plugins.runCommand': (pluginId, commandId) => {
      pluginManager.findCommand(String(pluginId), String(commandId));
    },
    'plugins.setTheme': (themeId) => {
      const settings = storage.updateSettings({ activeThemeId: String(themeId) });
      emitPatch({ settings });
    },
    'plugins.toggleSdk': (id) => {
      const list = pluginHost.toggle(String(id));
      emitPatch({ sdkPlugins: list });
      return list;
    },
    'plugins.runSdkCommand': (pluginId, commandId) =>
      pluginHost.runCommand(String(pluginId), String(commandId)),

    'wallpaper.pickImage': async () => {
      const picked = await requestOpenDialog({
        title: 'Choose Wallpaper Image',
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
        canChooseDirectories: false,
        canChooseFiles: true,
      });
      if (!picked?.[0]) return { ok: false, cancelled: true };
      try {
        const bytes = new Uint8Array(fs.readFileSync(picked[0]));
        const saved = wallpaperStore.importFromBytes(path.basename(picked[0]), bytes);
        const settings = storage.updateSettings({
          wallpaper: {
            ...storage.getState().settings.wallpaper,
            enabled: true,
            mode: 'image',
            customImageUrl: saved.url,
          },
        });
        emitPatch({ settings: { ...settings, wallpaper: { ...settings.wallpaper, customImageUrl: remapMediaUrl(saved.url) } } });
        return { ok: true, url: remapMediaUrl(saved.url) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    'wallpaper.saveBytes': (name, bytes) => {
      const decoded = decodeBytes(bytes);
      if (!decoded) return { ok: false, error: 'Invalid image payload.' };
      try {
        const saved = wallpaperStore.importFromBytes(String(name || 'wallpaper.png'), decoded);
        const settings = storage.updateSettings({
          wallpaper: {
            ...storage.getState().settings.wallpaper,
            enabled: true,
            mode: 'image',
            customImageUrl: saved.url,
          },
        });
        emitPatch({ settings: { ...settings, wallpaper: { ...settings.wallpaper, customImageUrl: remapMediaUrl(saved.url) } } });
        return { ok: true, url: remapMediaUrl(saved.url) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    'wallpaper.clear': () => {
      wallpaperStore.clear();
      const settings = storage.updateSettings({
        wallpaper: {
          ...storage.getState().settings.wallpaper,
          customImageUrl: undefined,
          mode: 'none',
          enabled: false,
        },
      });
      emitPatch({ settings });
    },

    'theme.broadcast': (payload) => {
      if (!payload || typeof payload !== 'object') return;
      sendHostCmd('shell.setTheme', payload as Record<string, unknown>);
    },

    'docs.list': () => documentLibrary.list(),
    'docs.pickAndAdd': async () => {
      const picked = await requestOpenDialog({
        title: 'Add Offline Document',
        extensions: ['pdf', 'xlsx', 'xls', 'csv', 'ods'],
        canChooseDirectories: false,
        canChooseFiles: true,
      });
      if (!picked?.[0]) return { ok: false, cancelled: true };
      try {
        const added = documentLibrary.registerFile(picked[0]);
        return {
          ok: true,
          doc: added.doc,
          ...(added.bytes ? { bytes: encodeBytes(added.bytes) } : {}),
        };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    'docs.readBuffer': (docId) => {
      try {
        const res = documentLibrary.readBuffer(String(docId));
        return { ok: true, doc: res.doc, bytes: encodeBytes(res.bytes) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    'docs.readChunk': (docId, begin, end) => {
      try {
        const res = documentLibrary.readChunk(String(docId), Number(begin), Number(end));
        return { ok: true, chunk: encodeBytes(res.chunk), totalBytes: res.totalBytes };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    'docs.updateTags': (docId, tags) => documentLibrary.updateTags(String(docId), tags as string[]),
    'docs.setLocked': (docId, locked) => documentLibrary.setLocked(String(docId), Boolean(locked)),
    'docs.remove': (docId) => documentLibrary.remove(String(docId)),

    'autofill.listProfiles': () => autofillEngine.listProfiles(),
    'autofill.saveProfile': (input) => autofillEngine.saveProfile(input as Parameters<AutofillEngine['saveProfile']>[0]),
    'autofill.deleteProfile': (id) => autofillEngine.deleteProfile(String(id)),
    'autofill.fillActivePage': async (profileId) => {
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || isInternalUrl(tab.url)) {
        return {
          ok: false,
          filledCount: 0,
          matchedFields: [],
          canUndo: autofillEngine.hasUndo(),
          message: 'Open a web page tab before running autofill.',
        };
      }
      const profile = autofillEngine.getProfileById(String(profileId));
      if (!profile) {
        return {
          ok: false,
          filledCount: 0,
          matchedFields: [],
          canUndo: autofillEngine.hasUndo(),
          message: 'Autofill profile not found.',
        };
      }
      const evalRes = await evalTabScript(tab.id, buildAutofillInjectScript(profile));
      if (!evalRes.ok || !evalRes.value || typeof evalRes.value !== 'object') {
        return {
          ok: false,
          filledCount: 0,
          matchedFields: [],
          canUndo: autofillEngine.hasUndo(),
          message: evalRes.error || 'Could not inspect active page inputs.',
        };
      }
      const data = evalRes.value as { undo?: AutofillUndoEntry[]; matched?: string[] };
      const undoEntries = Array.isArray(data.undo) ? data.undo : [];
      const matched = Array.isArray(data.matched) ? data.matched : [];
      if (undoEntries.length > 0) autofillEngine.recordUndo(tab.id, undoEntries);
      return {
        ok: true,
        filledCount: matched.length,
        matchedFields: matched,
        canUndo: autofillEngine.hasUndo(),
        message:
          matched.length > 0
            ? `Filled ${matched.length} field(s): ${matched.join(', ')}.`
            : 'No matching form inputs detected on the active page.',
      };
    },
    'autofill.undoLastFill': async () => {
      const snap = autofillEngine.consumeUndo();
      if (!snap) {
        return {
          ok: false,
          filledCount: 0,
          matchedFields: [],
          canUndo: false,
          message: 'Nothing to undo.',
        };
      }
      const evalRes = await evalTabScript(snap.tabId, buildUndoAutofillScript(snap.entries));
      const restored = typeof evalRes.value === 'number' ? evalRes.value : 0;
      return {
        ok: evalRes.ok,
        filledCount: restored,
        matchedFields: snap.entries.map((e) => e.fieldKey),
        canUndo: autofillEngine.hasUndo(),
        message: evalRes.ok
          ? `Restored ${restored} field(s) to previous values.`
          : evalRes.error || 'Undo failed on target tab.',
      };
    },
    'autofill.canUndo': () => autofillEngine.hasUndo(),
    'autofill.getKeyBackend': () => autofillEngine.getKeyBackendName(),

    'pageNav.toggleLinkHints': async () => {
      if (!activeTabId) return { ok: false, count: 0 };
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || isInternalUrl(tab.url)) return { ok: false, count: 0 };
      const res = await evalTabScript(tab.id, buildLinkHintsToggleScript());
      return { ok: res.ok, count: typeof res.value === 'number' ? res.value : 0 };
    },
    'pageNav.getMinimap': async (): Promise<MinimapSnapshot | null> => {
      if (!activeTabId) return null;
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || isInternalUrl(tab.url)) return null;
      const res = await evalTabScript(tab.id, buildMinimapSnapshotScript());
      if (!res.ok || !res.value || typeof res.value !== 'object') return null;
      return res.value as MinimapSnapshot;
    },
    'pageNav.scrollToRatio': async (ratio) => {
      if (!activeTabId) return;
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || isInternalUrl(tab.url)) return;
      const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
      await evalTabScript(
        tab.id,
        `window.scrollTo({ top: Math.max(0, (document.documentElement.scrollHeight - window.innerHeight) * ${clamped}), behavior: 'smooth' }); true;`
      );
    },
    'pageNav.toggleReadingMode': async () => {
      if (!activeTabId) return;
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || isInternalUrl(tab.url)) return;
      await evalTabScript(
        tab.id,
        `(() => { const id='__kinesis_reading_mode__'; const ex=document.getElementById(id); if (ex) { ex.remove(); return false; } const s=document.createElement('style'); s.id=id; s.textContent=${JSON.stringify(OLED_READING_MODE_CSS)}; document.head.appendChild(s); return true; })()`
      );
    },

    'whatsapp.toggle': () => {
      whatsappState = { ...whatsappState, open: !whatsappState.open };
      sendHostCmd('shell.setWhatsApp', whatsappState as unknown as Record<string, unknown>);
      emitPatch({ whatsapp: whatsappState });
      return whatsappState;
    },
    'whatsapp.reload': () => sendHostCmd('shell.reloadWhatsApp', {}),
    'whatsapp.getState': () => whatsappState,

    'voice.transcribe': async (wavBytes, locale) => {
      const decoded = decodeBytes(wavBytes);
      if (!decoded) return { ok: false, error: 'Missing audio buffer.' };
      return voiceEngine.transcribeWav(decoded, typeof locale === 'string' ? locale : 'en-US');
    },
    'voice.startLive': (locale) => {
      if (process.platform !== 'darwin' || hostEngine !== 'Chromium/CEF') {
        return { ok: false, unsupported: true };
      }
      const sessionId = `vlive-${crypto.randomUUID().slice(0, 8)}`;
      const safeLocale =
        typeof locale === 'string' && /^[a-z]{2,3}(-[A-Z0-9]{2,4})?$/.test(locale)
          ? locale
          : 'en-US';
      sendHostCmd('shell.voiceStart', { sessionId, locale: safeLocale });
      return { ok: true, sessionId };
    },
    'voice.stopLive': (sessionId) => {
      if (process.platform === 'darwin' && hostEngine === 'Chromium/CEF' && sessionId) {
        sendHostCmd('shell.voiceStop', { sessionId: String(sessionId) });
      }
    },
    'voice.cancelLive': (sessionId) => {
      if (process.platform === 'darwin' && hostEngine === 'Chromium/CEF' && sessionId) {
        sendHostCmd('shell.voiceCancel', { sessionId: String(sessionId) });
      }
    },

    'devtools.setMode': (mode) => {
      devToolsMode = mode as DevToolsMode;
      if (devToolsMode !== 'closed' && activeTabId) {
        sendHostCmd('shell.openDevTools', { tabId: activeTabId, mode: devToolsMode });
      }
      emitPatch({ devToolsMode });
      return devToolsMode;
    },
    'devtools.clearConsole': () => {
      consoleLogs = [];
      emitPatch({ consoleLogs });
    },
    'devtools.evalInTab': async (code) => {
      const expr = String(code ?? '');
      if (!activeTabId) return { ok: false, result: 'No active tab.' };
      const tab = tabs.find((t) => t.id === activeTabId);
      if (!tab || isInternalUrl(tab.url)) {
        return { ok: false, result: 'Switch to an http(s) tab to evaluate JS.' };
      }
      const res = await evalTabScript(activeTabId, expr);
      const formatted = res.ok
        ? typeof res.value === 'string'
          ? res.value
          : JSON.stringify(res.value)
        : res.error || 'Evaluation failed.';
      const entry: ConsoleLogEntry = {
        id: `eval-${crypto.randomUUID().slice(0, 8)}`,
        tabId: activeTabId,
        workspaceId: tab.workspaceId,
        level: res.ok ? 'info' : 'error',
        message: `> ${expr}\n${formatted ?? 'undefined'}`,
        source: 'devtools-eval',
        line: 0,
        timestamp: Date.now(),
      };
      consoleLogs = [entry, ...consoleLogs].slice(0, 250);
      emitPatch({ consoleLogs });
      return { ok: res.ok, result: String(formatted ?? 'undefined') };
    },

    'timeTravel.get': (tabId, options) => {
      const id = String(tabId);
      const wsId = tabs.find((t) => t.id === id)?.workspaceId ?? activeWorkspaceId;
      return timeTravelEngine.getSnapshot(id, wsId, options as { uptoSeq?: number; skippedSeqs?: number[] } | undefined);
    },
    'timeTravel.replay': (tabId, options) =>
      timeTravelEngine.replay(String(tabId), options as { uptoSeq?: number; skippedSeqs?: number[] } | undefined),
    'timeTravel.explainWhy': (tabId, targetOrSeq, skippedSeqs) =>
      timeTravelEngine.explainWhy(String(tabId), targetOrSeq as number | string, skippedSeqs as number[] | undefined),
    'timeTravel.clear': (tabId) => timeTravelEngine.clearTab(String(tabId)),

    'downloads.open': (id) => {
      const dl = downloads.find((d) => d.id === String(id));
      if (!dl || !dl.savePath) return;
      sendHostCmd('shell.downloadAction', { action: 'open', id: dl.id, savePath: dl.savePath });
    },
    'downloads.reveal': (id) => {
      const dl = downloads.find((d) => d.id === String(id));
      if (!dl || !dl.savePath) return;
      sendHostCmd('shell.downloadAction', { action: 'reveal', id: dl.id, savePath: dl.savePath });
    },
    'downloads.cancel': (id) => {
      const dlId = String(id);
      sendHostCmd('shell.downloadAction', { action: 'cancel', id: dlId });
      const existing = downloads.find((d) => d.id === dlId);
      if (existing) {
        downloads = storage.upsertDownload({ ...existing, state: 'cancelled' });
        emitPatch({ downloads });
      }
    },
    'downloads.retry': (id) => {
      const dl = downloads.find((d) => d.id === String(id));
      if (!dl || !/^https?:\/\//i.test(dl.url)) return;
      createTab(dl.url, { workspaceId: dl.workspaceId || activeWorkspaceId });
    },
    'downloads.remove': (id) => {
      downloads = storage.removeDownload(String(id));
      emitPatch({ downloads });
    },
    'downloads.clearCompleted': () => {
      downloads = storage.clearCompletedDownloads();
      emitPatch({ downloads });
    },
    'downloads.clearAll': () => {
      for (const dl of downloads) {
        if (dl.state === 'progressing') {
          sendHostCmd('shell.downloadAction', { action: 'cancel', id: dl.id });
        }
      }
      downloads = storage.clearAllDownloads();
      emitPatch({ downloads });
    },

    'print.getPrinters': () =>
      hostPrinters.map((name, i) => ({ name, displayName: name, description: '', isDefault: i === 0 })),
    'print.previewPdf': () => ({ ok: false, error: 'Native PDF preview runs via macOS Print panel.' }),
    'print.execute': (tabId, options) => {
      const opts = normalizePrintOptions(options as Partial<PrintJobOptions> | undefined);
      sendHostCmd('shell.print', {
        tabId: String(tabId || activeTabId || ''),
        options: opts,
        css: buildPrintCss(opts),
      });
      return { ok: true };
    },
    'print.openSystemPdf': (tabId, options) => {
      const opts = normalizePrintOptions(options as Partial<PrintJobOptions> | undefined);
      sendHostCmd('shell.printPdf', {
        tabId: String(tabId || activeTabId || ''),
        options: opts,
        css: buildPrintCss(opts),
      });
      return { ok: true };
    },

    'graph.querySubgraph': (params) => {
      backfillMemoryIfEmpty();
      return memoryEngine.querySubgraph(QuerySubgraphParamsSchema.parse(params ?? {}));
    },
    'graph.searchNodes': (query, filters) => {
      backfillMemoryIfEmpty();
      const parsed = SearchNodesArgsSchema.parse({ query, filters });
      return memoryEngine.searchNodes(parsed.query, parsed.filters);
    },
    'graph.getNodeContext': (nodeId) => memoryEngine.getNodeContext(NodeIdArgSchema.parse(nodeId)),
    'graph.pinNode': (nodeId, pinned) => {
      const parsed = PinNodeArgsSchema.parse({ nodeId, pinned });
      memoryEngine.pinNode(parsed.nodeId, parsed.pinned);
    },
    'graph.deleteNode': (nodeId, cascadeEdges) => {
      const parsed = DeleteNodeArgsSchema.parse({ nodeId, cascadeEdges });
      memoryEngine.deleteNode(parsed.nodeId, parsed.cascadeEdges ?? true);
    },
    'graph.getStats': () => {
      backfillMemoryIfEmpty();
      return memoryEngine.getStats();
    },
    'graph.getSettings': () => memoryEngine.getSettings(),
    'graph.updateSettings': (patch) => memoryEngine.updateSettings(UpdateGraphSettingsSchema.parse(patch ?? {})),
    'graph.pruneExpired': () => memoryEngine.pruneExpired(),
    'graph.exportEncrypted': async () => {
      const savePath = await requestSaveDialog({
        title: 'Export Encrypted Memory Graph',
        defaultName: 'kinesis-memory.kmem',
      });
      if (!savePath) return { ok: false, cancelled: true };
      const exported = memoryEngine.exportEncryptedToFile(savePath);
      return { ok: true, path: exported.path, bytes: exported.bytes };
    },
    'graph.importEncrypted': async () => {
      const picked = await requestOpenDialog({
        title: 'Import Encrypted Memory Graph',
        extensions: ['kmem'],
        canChooseDirectories: false,
        canChooseFiles: true,
      });
      if (!picked?.[0]) return { ok: false, cancelled: true };
      const imported = memoryEngine.importEncryptedFromFile(picked[0]);
      return { ok: true, ...imported };
    },
    'graph.shredLocalMemory': () => {
      memoryShreddedThisSession = true;
      return memoryEngine.shredLocalMemory();
    },
    'graph.seedSample': () => memoryEngine.seedSampleMemory(),
  };

  void privacyEngine.initAdblocker(path.join(USER_DATA_DIR, 'privacy')).then(() => {
    syncHostShieldAll();
    emitPatch({ shield: privacyEngine.getStats() });
  });

  if (process.env.KINESIS_HOST_SMOKE === '1') {
    const t0 = createTab('youtube');
    const t1 = createTab('localhost:3000');
    const t2 = createTab('example.com');
    const t3 = createTab('kinesis://settings');
    privacyEngine.recordExternalBlock({
      tabId: t0.id,
      workspaceId: activeWorkspaceId,
      url: 'https://trackersimulator.org/pixel.gif',
      category: 'tracker',
      rule: '||trackersimulator.org^',
    });
    timeTravelEngine.initTabBaseline(t2.id, activeWorkspaceId, {
      url: t2.url,
      title: 'Example',
      capturedAt: Date.now(),
      viewport: { width: 1280, height: 800 },
      scroll: { x: 0, y: 0 },
      domNodes: {},
      cssVars: {},
      stylesheets: [],
      storage: { localStorage: {}, sessionStorage: {}, cookies: [] },
    });
    timeTravelEngine.appendEvent(t2.id, activeWorkspaceId, {
      category: 'input',
      action: 'input.click',
      target: '#cta',
      summary: 'click #cta',
    });
    timeTravelEngine.appendEvent(t2.id, activeWorkspaceId, {
      category: 'css',
      action: 'css.class',
      target: '#card',
      summary: '+ active',
      payload: { className: 'active', op: 'add' },
    });
    const why = timeTravelEngine.explainWhy(t2.id, 2, [2]);
    const policy = privacyEngine.exportHostShieldPolicy(activeWorkspaceId);
    console.log(
      'KINESIS_NATIVE_DAEMON_OK',
      JSON.stringify({
        tabs: tabs.length,
        workspaces: workspaces.length,
        routes: [t0.url, t1.url, t2.url, t3.url],
        contentRuleCount: policy.contentRules.length,
        blockedTotal: privacyEngine.getStats().totalBlocked,
        whyChainLen: why.chain.length,
      })
    );
    process.exit(0);
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: { id?: number; method?: string; args?: unknown[]; event?: string; payload?: Record<string, unknown> };
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (msg.event) {
      handleHostEvent(msg.event, msg.payload ?? {});
      return;
    }

    if (typeof msg.id === 'number' && typeof msg.method === 'string') {
      const fn = handlers[msg.method];
      if (!fn) {
        sendJson({ type: 'res', id: msg.id, ok: false, error: `Unknown RPC method: ${msg.method}` });
        return;
      }
      try {
        const result = await fn(...(Array.isArray(msg.args) ? msg.args : []));
        sendJson({ type: 'res', id: msg.id, ok: true, result });
      } catch (err) {
        sendJson({
          type: 'res',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  // Periodically prune expired Memory entries when already hydrated and All-Time mode is off.
  const pruneTimer = setInterval(() => {
    memoryEngine.runAutomaticPrune();
  }, 6 * 60 * 60 * 1000);
  pruneTimer.unref?.();

  let shuttingDown = false;
  const shutdownCleanly = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(pruneTimer);
    storage.flushSync();
    memoryEngine.close();
  };
  process.on('SIGINT', () => {
    shutdownCleanly();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    shutdownCleanly();
    process.exit(0);
  });
  process.stdin.on('end', () => {
    shutdownCleanly();
  });
}

main();
