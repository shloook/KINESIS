import type {
  Bookmark,
  BrowserSettings,
  BrowserSnapshot,
  ConsoleLogEntry,
  DevToolsMode,
  DownloadItem,
  FindInPageState,
  HistoryEntry,
  LayoutInsets,
  PluginHookTrace,
  PluginManifest,
  ShieldStats,
  Tab,
  WindowState,
  Workspace,
  WorkspaceStorageSummary,
} from './types';

import type {
  CustomSearchEngineInput,
  QueryClassification,
  SearchEngineProvider,
} from './search';

export interface SearchMutationResponse {
  ok: boolean;
  error?: string;
  fieldErrors?: Partial<Record<'name' | 'keyword' | 'urlTemplate' | 'suggestUrl', string>>;
  provider?: SearchEngineProvider;
  providers: SearchEngineProvider[];
  defaultEngineId: string;
}

export const IPC_CHANNELS = {
  // Hydration & window
  GET_SNAPSHOT: 'kinesis:get-snapshot',
  WINDOW_MINIMIZE: 'kinesis:window:minimize',
  WINDOW_MAXIMIZE_TOGGLE: 'kinesis:window:maximize-toggle',
  WINDOW_CLOSE: 'kinesis:window:close',
  WINDOW_SET_LAYOUT: 'kinesis:window:set-layout',
  WINDOW_SET_OVERLAY: 'kinesis:window:set-overlay',

  // Tabs
  TAB_CREATE: 'kinesis:tab:create',
  TAB_CLOSE: 'kinesis:tab:close',
  TAB_REOPEN_CLOSED: 'kinesis:tab:reopen-closed',
  TAB_ACTIVATE: 'kinesis:tab:activate',
  TAB_NAVIGATE: 'kinesis:tab:navigate',
  TAB_BACK: 'kinesis:tab:back',
  TAB_FORWARD: 'kinesis:tab:forward',
  TAB_RELOAD: 'kinesis:tab:reload',
  TAB_STOP: 'kinesis:tab:stop',
  TAB_PIN: 'kinesis:tab:pin',
  TAB_MUTE: 'kinesis:tab:mute',
  TAB_DUPLICATE: 'kinesis:tab:duplicate',
  TAB_REORDER: 'kinesis:tab:reorder',
  TAB_MOVE_TO_WORKSPACE: 'kinesis:tab:move-to-workspace',
  TAB_SET_ZOOM: 'kinesis:tab:set-zoom',
  TAB_FIND: 'kinesis:tab:find',
  TAB_FIND_STOP: 'kinesis:tab:find-stop',
  TAB_CLOSE_OTHERS: 'kinesis:tab:close-others',
  TAB_PRINT: 'kinesis:tab:print',
  TAB_PRINT_PDF: 'kinesis:tab:print-pdf',
  PRINT_GET_PRINTERS: 'kinesis:print:get-printers',
  PRINT_PREVIEW_PDF: 'kinesis:print:preview-pdf',
  PRINT_EXECUTE: 'kinesis:print:execute',
  PRINT_OPEN_SYSTEM_PDF: 'kinesis:print:open-system-pdf',

  // Workspaces
  WORKSPACE_CREATE: 'kinesis:workspace:create',
  WORKSPACE_UPDATE: 'kinesis:workspace:update',
  WORKSPACE_DELETE: 'kinesis:workspace:delete',
  WORKSPACE_SWITCH: 'kinesis:workspace:switch',
  WORKSPACE_STORAGE_INFO: 'kinesis:workspace:storage-info',
  WORKSPACE_CLEAR_STORAGE: 'kinesis:workspace:clear-storage',

  // Storage: Bookmarks & History & Settings
  BOOKMARK_ADD: 'kinesis:bookmark:add',
  BOOKMARK_UPDATE: 'kinesis:bookmark:update',
  BOOKMARK_DELETE: 'kinesis:bookmark:delete',
  BOOKMARK_EXPORT: 'kinesis:bookmark:export',
  BOOKMARK_IMPORT: 'kinesis:bookmark:import',
  HISTORY_DELETE: 'kinesis:history:delete',
  HISTORY_CLEAR: 'kinesis:history:clear',
  SETTINGS_UPDATE: 'kinesis:settings:update',

  // Search Engine Registry & Query Resolver
  SEARCH_SET_DEFAULT: 'kinesis:search:set-default',
  SEARCH_ADD_CUSTOM: 'kinesis:search:add-custom',
  SEARCH_UPDATE_CUSTOM: 'kinesis:search:update-custom',
  SEARCH_DELETE_CUSTOM: 'kinesis:search:delete-custom',
  SEARCH_RESOLVE_QUERY: 'kinesis:search:resolve-query',

  // Privacy & Shield
  SHIELD_UPDATE_CONFIG: 'kinesis:shield:update-config',
  SHIELD_TOGGLE_DOMAIN: 'kinesis:shield:toggle-domain',
  SHIELD_ADD_CUSTOM_RULE: 'kinesis:shield:add-custom-rule',
  SHIELD_REMOVE_CUSTOM_RULE: 'kinesis:shield:remove-custom-rule',
  SHIELD_TEST_URL: 'kinesis:shield:test-url',
  SHIELD_RESET_STATS: 'kinesis:shield:reset-stats',

  // Plugins & Themes
  PLUGIN_TOGGLE: 'kinesis:plugin:toggle',
  PLUGIN_INSTALL_JSON: 'kinesis:plugin:install-json',
  PLUGIN_INSTALL_FOLDER: 'kinesis:plugin:install-folder',
  PLUGIN_UNINSTALL: 'kinesis:plugin:uninstall',
  PLUGIN_RUN_COMMAND: 'kinesis:plugin:run-command',
  PLUGIN_SET_THEME: 'kinesis:plugin:set-theme',
  PLUGIN_SDK_TOGGLE: 'kinesis:plugin-sdk:toggle',
  PLUGIN_SDK_RUN: 'kinesis:plugin-sdk:run',
  THEME_BROADCAST: 'kinesis:theme:broadcast',
  WALLPAPER_PICK_IMAGE: 'kinesis:wallpaper:pick-image',
  WALLPAPER_SAVE_BYTES: 'kinesis:wallpaper:save-bytes',
  WALLPAPER_CLEAR: 'kinesis:wallpaper:clear',

  // Offline Document Library (metadata-only persistence; bytes stay in RAM)
  DOCS_LIST: 'kinesis:docs:list',
  DOCS_PICK_AND_ADD: 'kinesis:docs:pick-and-add',
  DOCS_READ_BUFFER: 'kinesis:docs:read-buffer',
  DOCS_READ_CHUNK: 'kinesis:docs:read-chunk',
  DOCS_UPDATE_TAGS: 'kinesis:docs:update-tags',
  DOCS_SET_LOCKED: 'kinesis:docs:set-locked',
  DOCS_REMOVE: 'kinesis:docs:remove',

  // Encrypted Local Smart Autofill
  AUTOFILL_LIST: 'kinesis:autofill:list',
  AUTOFILL_SAVE: 'kinesis:autofill:save',
  AUTOFILL_DELETE: 'kinesis:autofill:delete',
  AUTOFILL_FILL_ACTIVE: 'kinesis:autofill:fill-active',
  AUTOFILL_UNDO: 'kinesis:autofill:undo',
  AUTOFILL_CAN_UNDO: 'kinesis:autofill:can-undo',
  AUTOFILL_KEY_BACKEND: 'kinesis:autofill:key-backend',

  // Built-in Page Navigation Module
  PAGENAV_TOGGLE_HINTS: 'kinesis:pagenav:toggle-hints',
  PAGENAV_GET_MINIMAP: 'kinesis:pagenav:get-minimap',
  PAGENAV_SCROLL_TO: 'kinesis:pagenav:scroll-to',
  PAGENAV_READING_MODE: 'kinesis:pagenav:reading-mode',

  // DevTools & Console
  DEVTOOLS_SET_MODE: 'kinesis:devtools:set-mode',
  DEVTOOLS_CLEAR_CONSOLE: 'kinesis:devtools:clear-console',
  DEVTOOLS_EVAL: 'kinesis:devtools:eval',

  // Built-From-Scratch Time-Travel Debugging Engine
  TIME_TRAVEL_GET: 'kinesis:timetravel:get',
  TIME_TRAVEL_REPLAY: 'kinesis:timetravel:replay',
  TIME_TRAVEL_WHY: 'kinesis:timetravel:why',
  TIME_TRAVEL_CLEAR: 'kinesis:timetravel:clear',

  // Downloads
  DOWNLOAD_OPEN: 'kinesis:download:open',
  DOWNLOAD_REVEAL: 'kinesis:download:reveal',
  DOWNLOAD_CANCEL: 'kinesis:download:cancel',
  DOWNLOAD_RETRY: 'kinesis:download:retry',
  DOWNLOAD_REMOVE: 'kinesis:download:remove',
  DOWNLOAD_CLEAR: 'kinesis:download:clear',
  DOWNLOAD_CLEAR_ALL: 'kinesis:download:clear-all',

  // Persistent Isolated WhatsApp Workspace
  WHATSAPP_TOGGLE: 'kinesis:whatsapp:toggle',
  WHATSAPP_RELOAD: 'kinesis:whatsapp:reload',
  WHATSAPP_GET_STATE: 'kinesis:whatsapp:get-state',

  // On-Device Cross-Platform Voice Search
  VOICE_TRANSCRIBE: 'kinesis:voice:transcribe',

  // Events pushed from Core -> Shell Renderer
  EVENT_STATE_PATCH: 'kinesis:event:state-patch',
  EVENT_SHORTCUT: 'kinesis:event:shortcut',
  EVENT_TOAST: 'kinesis:event:toast',
} as const;

export type ShortcutAction =
  | 'command-palette'
  | 'focus-omnibox'
  | 'new-tab'
  | 'close-tab'
  | 'reopen-tab'
  | 'find-in-page'
  | 'toggle-bookmark'
  | 'toggle-bookmarks-bar'
  | 'toggle-tab-layout'
  | 'toggle-devtools'
  | 'toggle-console'
  | 'open-history'
  | 'open-bookmarks'
  | 'open-plugins'
  | 'open-settings'
  | 'open-privacy'
  | 'next-tab'
  | 'print'
  | 'print-pdf'
  | 'escape';

export type StatePatch = Partial<{
  window: WindowState;
  settings: BrowserSettings;
  searchEngines: SearchEngineProvider[];
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabs: Tab[];
  activeTabId: string | null;
  bookmarks: Bookmark[];
  history: HistoryEntry[];
  shield: ShieldStats;
  plugins: PluginManifest[];
  sdkPlugins: import('./plugin-sdk').SerializedSdkPlugin[];
  whatsapp: import('./types').WhatsAppState;
  downloads: DownloadItem[];
  devToolsMode: DevToolsMode;
  consoleLogs: ConsoleLogEntry[];
  pluginTraces: PluginHookTrace[];
  canReopenClosedTab: boolean;
  findState: FindInPageState;
}>;

export interface ShieldTestResult {
  blocked: boolean;
  category?: 'ad' | 'tracker' | 'telemetry' | 'fingerprint' | 'custom';
  rule?: string;
}

export interface VoiceTranscribeResult {
  ok: boolean;
  text?: string;
  code?: 'ENOENT' | 'EACCES' | 'SIGNAL' | 'EXIT' | 'TIMEOUT' | 'NOT_ALLOWED' | 'UNSUPPORTED' | 'INVALID_AUDIO';
  exitCode?: number | null;
  signal?: string | null;
  stderr?: string;
  crashLogPath?: string;
  error?: string;
  fallbackAllowed?: boolean;
}

export type VoiceLiveEvent =
  | { sessionId: string; type: 'listening' }
  | {
      sessionId: string;
      type: 'level';
      speaking: boolean;
      rms: number;
      bands: [number, number, number, number, number];
    }
  | { sessionId: string; type: 'partial'; text: string }
  | { sessionId: string; type: 'done'; ok: boolean; text?: string; code?: string };

export interface VoiceStartLiveResult {
  ok: boolean;
  sessionId?: string;
  unsupported?: boolean;
  code?: string;
}

export type PrintPaperSize = 'A3' | 'A4' | 'A5' | 'Legal' | 'Letter' | 'Tabloid';
export type PrintMarginPreset = 'default' | 'none' | 'minimum' | 'custom';

export interface PrintJobOptions {
  landscape: boolean;
  pageSize: PrintPaperSize;
  marginPreset: PrintMarginPreset;
  customMarginInches: number;
  scalePercent: number;
  printBackground: boolean;
  displayHeaderFooter: boolean;
  color: boolean;
  pageRanges: string;
  copies: number;
  deviceName?: string;
}

export interface PrinterInfoLite {
  name: string;
  displayName: string;
  description: string;
  isDefault: boolean;
}

export interface KinesisAPI {
  getSnapshot(): Promise<BrowserSnapshot>;

  window: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<void>;
    close(): Promise<void>;
    setLayoutInsets(insets: LayoutInsets): Promise<void>;
    setOverlayActive(active: boolean): Promise<void>;
  };

  tabs: {
    create(url?: string, options?: { workspaceId?: string; background?: boolean; pinned?: boolean }): Promise<Tab>;
    close(tabId: string): Promise<void>;
    reopenClosed(): Promise<Tab | null>;
    activate(tabId: string): Promise<void>;
    navigate(tabId: string, input: string): Promise<void>;
    back(tabId: string): Promise<void>;
    forward(tabId: string): Promise<void>;
    reload(tabId: string, hard?: boolean): Promise<void>;
    stop(tabId: string): Promise<void>;
    togglePin(tabId: string): Promise<void>;
    toggleMute(tabId: string): Promise<void>;
    duplicate(tabId: string): Promise<Tab | null>;
    reorder(tabId: string, toIndex: number): Promise<void>;
    moveToWorkspace(tabId: string, workspaceId: string): Promise<void>;
    setZoom(tabId: string, factor: number): Promise<void>;
    find(tabId: string, query: string, options?: { forward?: boolean; findNext?: boolean }): Promise<void>;
    stopFind(tabId: string): Promise<void>;
    closeOthers(tabId: string): Promise<void>;
    print(tabId?: string, options?: Partial<PrintJobOptions>): Promise<void>;
    printToPDF(
      tabId?: string,
      options?: Partial<PrintJobOptions>
    ): Promise<{ ok: boolean; cancelled?: boolean; filePath?: string; error?: string }>;
  };

  workspaces: {
    create(input: { name: string; color: string; icon: string; description?: string }): Promise<Workspace>;
    update(id: string, patch: Partial<Pick<Workspace, 'name' | 'color' | 'icon' | 'description' | 'shieldEnabled'>>): Promise<Workspace>;
    delete(id: string): Promise<void>;
    switch(id: string): Promise<void>;
    getStorageInfo(id: string): Promise<WorkspaceStorageSummary>;
    clearStorage(id: string): Promise<void>;
  };

  bookmarks: {
    add(input: { title: string; url: string; folder?: string; favicon?: string }): Promise<Bookmark>;
    update(id: string, patch: Partial<Pick<Bookmark, 'title' | 'url' | 'folder'>>): Promise<Bookmark>;
    delete(id: string): Promise<void>;
    exportJson(): Promise<string>;
    importJson(json: string): Promise<{ imported: number }>;
  };

  history: {
    delete(id: string): Promise<void>;
    clear(workspaceId?: string): Promise<void>;
  };

  settings: {
    update(patch: Partial<BrowserSettings>): Promise<BrowserSettings>;
  };

  search: {
    setDefault(id: string): Promise<SearchMutationResponse>;
    addCustom(input: CustomSearchEngineInput): Promise<SearchMutationResponse>;
    updateCustom(id: string, input: CustomSearchEngineInput): Promise<SearchMutationResponse>;
    deleteCustom(id: string): Promise<SearchMutationResponse>;
    resolveQuery(input: string): Promise<QueryClassification>;
  };

  shield: {
    updateConfig(
      patch: Partial<
        Pick<
          ShieldStats,
          | 'enabled'
          | 'blockAds'
          | 'blockTrackers'
          | 'blockTelemetry'
          | 'fingerprintProtection'
          | 'httpsUpgrade'
          | 'thirdPartyCookieBlocking'
        >
      >
    ): Promise<ShieldStats>;
    toggleDomainAllowlist(domain: string): Promise<ShieldStats>;
    addCustomRule(rule: string): Promise<ShieldStats>;
    removeCustomRule(rule: string): Promise<ShieldStats>;
    testUrl(url: string): Promise<ShieldTestResult>;
    resetStats(): Promise<ShieldStats>;
  };

  plugins: {
    toggle(id: string): Promise<PluginManifest[]>;
    installJson(json: string): Promise<{ ok: boolean; plugin?: PluginManifest; error?: string }>;
    installFolder(): Promise<{ ok: boolean; plugin?: PluginManifest; error?: string; cancelled?: boolean }>;
    uninstall(id: string): Promise<PluginManifest[]>;
    runCommand(pluginId: string, commandId: string): Promise<void>;
    setTheme(themeId: string): Promise<void>;
    toggleSdk(id: string): Promise<import('./plugin-sdk').SerializedSdkPlugin[]>;
    runSdkCommand(pluginId: string, commandId: string): Promise<{ ok: boolean; error?: string }>;
  };

  wallpaper: {
    pickImage(): Promise<{ ok: boolean; url?: string; converted?: boolean; cancelled?: boolean; error?: string }>;
    saveBytes(name: string, bytes: Uint8Array): Promise<{ ok: boolean; url?: string; converted?: boolean; error?: string }>;
    clear(): Promise<void>;
  };

  theme: {
    broadcast(payload: import('./themes').ThemeBroadcastPayload): Promise<void>;
  };

  docs: import('./features').KinesisExtrasAPI['docs'];
  autofill: import('./features').KinesisExtrasAPI['autofill'];
  pageNav: import('./features').KinesisExtrasAPI['pageNav'];

  whatsapp: {
    toggle(): Promise<import('./types').WhatsAppState>;
    reload(): Promise<void>;
    getState(): Promise<import('./types').WhatsAppState>;
  };

  voice: {
    transcribe(
      wavBytes: Uint8Array,
      locale?: string
    ): Promise<VoiceTranscribeResult>;
    startLive(locale?: string): Promise<VoiceStartLiveResult>;
    stopLive(sessionId: string): Promise<void>;
    cancelLive(sessionId: string): Promise<void>;
  };

  devtools: {
    setMode(mode: DevToolsMode): Promise<DevToolsMode>;
    clearConsole(): Promise<void>;
    evalInTab(code: string): Promise<{ ok: boolean; result: string }>;
  };

  timeTravel: {
    get(
      tabId: string,
      options?: { uptoSeq?: number; skippedSeqs?: number[] }
    ): Promise<import('./timeTravel').TimeTravelSnapshotPayload>;
    replay(
      tabId: string,
      options?: { uptoSeq?: number; skippedSeqs?: number[] }
    ): Promise<import('./timeTravel').TimeTravelDerivedState>;
    explainWhy(
      tabId: string,
      targetOrSeq: number | string,
      skippedSeqs?: number[]
    ): Promise<import('./timeTravel').TimeTravelWhyResult>;
    clear(tabId: string): Promise<void>;
  };

  downloads: {
    open(id: string): Promise<void>;
    reveal(id: string): Promise<void>;
    cancel(id: string): Promise<void>;
    retry(id: string): Promise<void>;
    remove(id: string): Promise<void>;
    clearCompleted(): Promise<void>;
    clearAll(): Promise<void>;
  };

  print: {
    getPrinters(): Promise<PrinterInfoLite[]>;
    previewPdf(tabId?: string, options?: Partial<PrintJobOptions>): Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }>;
    execute(tabId?: string, options?: Partial<PrintJobOptions>): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
    openSystemPdf(tabId?: string, options?: Partial<PrintJobOptions>): Promise<{ ok: boolean; filePath?: string; error?: string }>;
  };

  events: {
    onStatePatch(listener: (patch: StatePatch) => void): () => void;
    onShortcut(listener: (action: ShortcutAction) => void): () => void;
    onToast(listener: (toast: { id: string; message: string; tone: 'info' | 'success' | 'warning' | 'error' }) => void): () => void;
    onVoiceEvent(listener: (event: VoiceLiveEvent) => void): () => void;
  };
}

declare global {
  interface Window {
    kinesis: KinesisAPI;
  }
}
