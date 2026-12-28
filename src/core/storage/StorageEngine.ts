import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { SearchEngineProvider } from '@shared/search';
import {
  DEFAULT_BOOKMARKS,
  DEFAULT_PLUGINS,
  DEFAULT_SETTINGS,
  DEFAULT_SHIELD_STATS,
  DEFAULT_WORKSPACES,
} from '@shared/defaults';
import type {
  Bookmark,
  BrowserSettings,
  DownloadItem,
  HistoryEntry,
  PluginManifest,
  ShieldStats,
  Workspace,
} from '@shared/types';
import { MAX_DOWNLOAD_HISTORY, sanitizeDownloadHistory } from '@shared/downloads';
import { INTERNAL_ROUTES, isInternalUrl } from '@shared/urls';

export interface PersistedTab {
  id: string;
  workspaceId: string;
  url: string;
  title: string;
  favicon: string;
  pinned: boolean;
  muted: boolean;
  zoomFactor: number;
  lastActiveAt: number;
  createdAt: number;
}

export interface PersistedState {
  schemaVersion: number;
  settings: BrowserSettings;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabs: PersistedTab[];
  activeTabId: string | null;
  bookmarks: Bookmark[];
  history: HistoryEntry[];
  downloads: DownloadItem[];
  shield: Pick<
    ShieldStats,
    | 'totalBlocked'
    | 'byCategory'
    | 'fingerprintAttemptsBlocked'
    | 'allowlist'
    | 'customBlockRules'
    | 'enabled'
    | 'blockAds'
    | 'blockTrackers'
    | 'blockTelemetry'
    | 'fingerprintProtection'
    | 'httpsUpgrade'
    | 'thirdPartyCookieBlocking'
  >;
  plugins: PluginManifest[];
}

const SCHEMA_VERSION = 1;
const MAX_HISTORY_ENTRIES = 2500;

function createDefaultState(): PersistedState {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    workspaces: DEFAULT_WORKSPACES.map((w) => ({ ...w, pinnedTabIds: [...w.pinnedTabIds] })),
    activeWorkspaceId: DEFAULT_WORKSPACES[0].id,
    tabs: [
      {
        id: `tab-${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: DEFAULT_WORKSPACES[0].id,
        url: INTERNAL_ROUTES.newtab.url,
        title: 'New Tab',
        favicon: '',
        pinned: false,
        muted: false,
        zoomFactor: 1,
        lastActiveAt: Date.now(),
        createdAt: Date.now(),
      },
    ],
    activeTabId: null,
    bookmarks: DEFAULT_BOOKMARKS.map((b) => ({ ...b })),
    history: [],
    downloads: [],
    shield: {
      totalBlocked: DEFAULT_SHIELD_STATS.totalBlocked,
      byCategory: { ...DEFAULT_SHIELD_STATS.byCategory },
      fingerprintAttemptsBlocked: DEFAULT_SHIELD_STATS.fingerprintAttemptsBlocked,
      allowlist: [...DEFAULT_SHIELD_STATS.allowlist],
      customBlockRules: [...DEFAULT_SHIELD_STATS.customBlockRules],
      enabled: DEFAULT_SHIELD_STATS.enabled,
      blockAds: DEFAULT_SHIELD_STATS.blockAds,
      blockTrackers: DEFAULT_SHIELD_STATS.blockTrackers,
      blockTelemetry: DEFAULT_SHIELD_STATS.blockTelemetry,
      fingerprintProtection: DEFAULT_SHIELD_STATS.fingerprintProtection,
      httpsUpgrade: DEFAULT_SHIELD_STATS.httpsUpgrade,
      thirdPartyCookieBlocking: DEFAULT_SHIELD_STATS.thirdPartyCookieBlocking,
    },
    plugins: DEFAULT_PLUGINS.map((p) => ({ ...p })),
  };
}

export class StorageEngine {
  private readonly filePath: string;
  private state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(storageDir: string) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.filePath = path.join(storageDir, 'kinesis-state.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    const defaults = createDefaultState();
    defaults.activeTabId = defaults.tabs[0]?.id ?? null;

    if (!fs.existsSync(this.filePath)) {
      return defaults;
    }

    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const workspaces =
        Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0
          ? parsed.workspaces
          : defaults.workspaces;

      const activeWorkspaceId = workspaces.some((w) => w.id === parsed.activeWorkspaceId)
        ? (parsed.activeWorkspaceId as string)
        : workspaces[0].id;

      // Merge built-in plugins so upgrades bring new built-ins while preserving user toggles & custom plugins.
      const savedPlugins = Array.isArray(parsed.plugins) ? parsed.plugins : [];
      const savedMap = new Map(savedPlugins.map((p) => [p.id, p]));
      const mergedBuiltins = DEFAULT_PLUGINS.map((builtin) => {
        const existing = savedMap.get(builtin.id);
        return existing ? { ...builtin, enabled: existing.enabled } : { ...builtin };
      });
      const customPlugins = savedPlugins.filter((p) => !p.builtin && !DEFAULT_PLUGINS.some((b) => b.id === p.id));

      return {
        schemaVersion: SCHEMA_VERSION,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings ?? {}),
          activeThemeId:
            parsed.settings?.activeThemeId === 'solaris-paper' || !parsed.settings?.activeThemeId
              ? DEFAULT_SETTINGS.activeThemeId
              : parsed.settings.activeThemeId,
          customSearchEngines: Array.isArray(parsed.settings?.customSearchEngines)
            ? parsed.settings.customSearchEngines
            : [],
          wallpaper: {
            ...DEFAULT_SETTINGS.wallpaper,
            ...(parsed.settings?.wallpaper ?? {}),
          },
        },
        workspaces,
        activeWorkspaceId,
        tabs: Array.isArray(parsed.tabs) ? parsed.tabs : defaults.tabs,
        activeTabId: parsed.activeTabId ?? null,
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : defaults.bookmarks,
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY_ENTRIES) : [],
        downloads: sanitizeDownloadHistory(parsed.downloads),
        shield: {
          ...defaults.shield,
          ...(parsed.shield ?? {}),
          byCategory: {
            ...defaults.shield.byCategory,
            ...(parsed.shield?.byCategory ?? {}),
          },
          allowlist: Array.isArray(parsed.shield?.allowlist) ? parsed.shield.allowlist : [],
          customBlockRules: Array.isArray(parsed.shield?.customBlockRules)
            ? parsed.shield.customBlockRules
            : [],
        },
        plugins: [...mergedBuiltins, ...customPlugins],
      };
    } catch {
      // Recover cleanly by backing up the corrupt snapshot.
      const backupPath = `${this.filePath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(this.filePath, backupPath);
      } catch {
        // ignore backup error
      }
      return defaults;
    }
  }

  getState(): PersistedState {
    return this.state;
  }

  scheduleSave(delayMs = 350): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, delayMs);
  }

  flushSync(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty && fs.existsSync(this.filePath)) return;

    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    try {
      const payload = JSON.stringify(this.state, null, 2);
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeFileSync(fd, payload, 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      // Retry briefly on transient Windows NTFS locks (AV/indexer EPERM/EBUSY).
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          fs.renameSync(tmpPath, this.filePath);
          lastErr = null;
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err;
          lastErr = err;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
        }
      }
      if (lastErr) throw lastErr;
      this.dirty = false;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  updateSettings(patch: Partial<BrowserSettings>): BrowserSettings {
    this.state.settings = { ...this.state.settings, ...patch };
    this.scheduleSave();
    return this.state.settings;
  }

  setSearchState(defaultEngineId: string, customEngines: SearchEngineProvider[]): BrowserSettings {
    this.state.settings = {
      ...this.state.settings,
      searchEngine: defaultEngineId,
      customSearchEngines: customEngines,
    };
    this.scheduleSave();
    return this.state.settings;
  }

  setWorkspaces(workspaces: Workspace[], activeWorkspaceId: string): void {
    this.state.workspaces = workspaces;
    this.state.activeWorkspaceId = activeWorkspaceId;
    this.scheduleSave();
  }

  setTabsSnapshot(tabs: PersistedTab[], activeTabId: string | null): void {
    this.state.tabs = tabs;
    this.state.activeTabId = activeTabId;
    this.scheduleSave();
  }

  setPlugins(plugins: PluginManifest[]): void {
    this.state.plugins = plugins;
    this.scheduleSave();
  }

  setShieldSnapshot(shield: PersistedState['shield']): void {
    this.state.shield = shield;
    this.scheduleSave(800);
  }

  getBookmarks(): Bookmark[] {
    return this.state.bookmarks;
  }

  addBookmark(input: { title: string; url: string; folder?: string; favicon?: string }): Bookmark {
    const existing = this.state.bookmarks.find((b) => b.url === input.url);
    if (existing) {
      existing.title = input.title || existing.title;
      existing.folder = input.folder || existing.folder;
      if (input.favicon) existing.favicon = input.favicon;
      this.scheduleSave();
      return existing;
    }

    const bookmark: Bookmark = {
      id: `bm-${crypto.randomUUID().slice(0, 8)}`,
      title: input.title.trim() || input.url,
      url: input.url.trim(),
      folder: input.folder?.trim() || 'General',
      favicon: input.favicon,
      createdAt: Date.now(),
      order: this.state.bookmarks.length,
    };
    this.state.bookmarks = [...this.state.bookmarks, bookmark];
    this.scheduleSave();
    return bookmark;
  }

  updateBookmark(id: string, patch: Partial<Pick<Bookmark, 'title' | 'url' | 'folder'>>): Bookmark {
    const idx = this.state.bookmarks.findIndex((b) => b.id === id);
    if (idx === -1) throw new Error(`Bookmark not found: ${id}`);
    const updated: Bookmark = { ...this.state.bookmarks[idx], ...patch };
    const next = [...this.state.bookmarks];
    next[idx] = updated;
    this.state.bookmarks = next;
    this.scheduleSave();
    return updated;
  }

  deleteBookmark(id: string): void {
    this.state.bookmarks = this.state.bookmarks.filter((b) => b.id !== id);
    this.scheduleSave();
  }

  exportBookmarksJson(): string {
    return JSON.stringify(
      {
        format: 'kinesis-bookmarks',
        version: 1,
        exportedAt: new Date().toISOString(),
        bookmarks: this.state.bookmarks,
      },
      null,
      2
    );
  }

  importBookmarksJson(json: string): { imported: number } {
    const parsed = JSON.parse(json) as { bookmarks?: Array<Partial<Bookmark>> } | Array<Partial<Bookmark>>;
    const items = Array.isArray(parsed) ? parsed : parsed.bookmarks;
    if (!Array.isArray(items)) {
      throw new Error('Invalid bookmark JSON format');
    }
    let imported = 0;
    for (const item of items) {
      if (typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url)) continue;
      if (!this.state.bookmarks.some((b) => b.url === item.url)) {
        this.addBookmark({
          title: typeof item.title === 'string' && item.title.trim() ? item.title : item.url,
          url: item.url,
          folder: typeof item.folder === 'string' ? item.folder : 'Imported',
        });
        imported += 1;
      }
    }
    return { imported };
  }

  getHistory(): HistoryEntry[] {
    return this.state.history;
  }

  recordHistory(url: string, title: string, workspaceId: string, favicon?: string): HistoryEntry | null {
    if (!url || isInternalUrl(url) || url === 'about:blank') return null;

    const now = Date.now();
    const existingIdx = this.state.history.findIndex(
      (h) => h.url === url && h.workspaceId === workspaceId && now - h.visitedAt < 1000 * 60 * 30
    );

    if (existingIdx !== -1) {
      const existing = this.state.history[existingIdx];
      const updated: HistoryEntry = {
        ...existing,
        title: title || existing.title,
        favicon: favicon || existing.favicon,
        visitedAt: now,
        visitCount: existing.visitCount + 1,
      };
      const rest = this.state.history.filter((_, i) => i !== existingIdx);
      this.state.history = [updated, ...rest];
      this.scheduleSave();
      return updated;
    }

    const entry: HistoryEntry = {
      id: `hist-${crypto.randomUUID().slice(0, 8)}`,
      url,
      title: title || url,
      favicon,
      workspaceId,
      visitedAt: now,
      visitCount: 1,
    };
    this.state.history = [entry, ...this.state.history].slice(0, MAX_HISTORY_ENTRIES);
    this.scheduleSave();
    return entry;
  }

  deleteHistoryEntry(id: string): void {
    this.state.history = this.state.history.filter((h) => h.id !== id);
    this.scheduleSave();
  }

  clearHistory(workspaceId?: string): void {
    if (workspaceId) {
      this.state.history = this.state.history.filter((h) => h.workspaceId !== workspaceId);
    } else {
      this.state.history = [];
    }
    this.scheduleSave();
  }

  getDownloads(): DownloadItem[] {
    return this.state.downloads;
  }

  upsertDownload(item: DownloadItem): DownloadItem[] {
    const idx = this.state.downloads.findIndex((d) => d.id === item.id);
    if (idx >= 0) {
      this.state.downloads = this.state.downloads.map((d, i) => (i === idx ? item : d));
    } else {
      this.state.downloads = [item, ...this.state.downloads].slice(0, MAX_DOWNLOAD_HISTORY);
    }
    this.scheduleSave();
    return this.state.downloads;
  }

  removeDownload(id: string): DownloadItem[] {
    this.state.downloads = this.state.downloads.filter((d) => d.id !== id);
    this.scheduleSave();
    return this.state.downloads;
  }

  clearCompletedDownloads(): DownloadItem[] {
    this.state.downloads = this.state.downloads.filter((d) => d.state === 'progressing');
    this.scheduleSave();
    return this.state.downloads;
  }

  clearAllDownloads(): DownloadItem[] {
    this.state.downloads = [];
    this.scheduleSave();
    return this.state.downloads;
  }
}
