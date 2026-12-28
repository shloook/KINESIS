export type InternalRoute =
  | 'newtab'
  | 'docs'
  | 'autofill'
  | 'memory'
  | 'bookmarks'
  | 'history'
  | 'downloads'
  | 'plugins'
  | 'privacy'
  | 'settings';

export type SearchEngineId = string;

export type TabLayoutMode = 'horizontal' | 'vertical';

export type DevToolsMode = 'closed' | 'bottom' | 'right' | 'detached';

export interface Workspace {
  id: string;
  name: string;
  color: string;
  icon: string;
  partition: string;
  description: string;
  createdAt: number;
  isolated: boolean;
  shieldEnabled: boolean;
  pinnedTabIds: string[];
}

export interface Tab {
  id: string;
  workspaceId: string;
  url: string;
  title: string;
  favicon: string;
  pinned: boolean;
  muted: boolean;
  audible: boolean;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor: number;
  lastActiveAt: number;
  createdAt: number;
  error?: {
    code: number;
    description: string;
    url: string;
  } | null;
  blockedCount: number;
}

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  folder: string;
  favicon?: string;
  createdAt: number;
  order: number;
}

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  workspaceId: string;
  visitedAt: number;
  visitCount: number;
}

export type BlockCategory = 'ad' | 'tracker' | 'telemetry' | 'fingerprint' | 'custom';

export interface BlockedRequestEvent {
  id: string;
  tabId: string | null;
  workspaceId: string;
  url: string;
  host: string;
  resourceType: string;
  category: BlockCategory;
  rule: string;
  timestamp: number;
}

export interface ShieldStats {
  totalBlocked: number;
  byCategory: Record<BlockCategory, number>;
  fingerprintAttemptsBlocked: number;
  recentBlocked: BlockedRequestEvent[];
  topBlockedHosts: Array<{ host: string; count: number; category: BlockCategory }>;
  allowlist: string[];
  customBlockRules: string[];
  enabled: boolean;
  blockAds: boolean;
  blockTrackers: boolean;
  blockTelemetry: boolean;
  fingerprintProtection: boolean;
  httpsUpgrade: boolean;
  thirdPartyCookieBlocking: boolean;
}

export interface ConsoleLogEntry {
  id: string;
  tabId: string;
  workspaceId: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'ipc' | 'plugin' | 'shield';
  message: string;
  source: string;
  line: number;
  timestamp: number;
}

export interface DownloadItem {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  startedAt: number;
  workspaceId: string;
}

export interface ThemeTokens {
  id: string;
  name: string;
  author: string;
  mode: 'dark' | 'light';
  bgBase: string;
  bgElevated: string;
  bgSurface: string;
  bgSurfaceHover: string;
  bgInput: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentGlow: string;
  teal?: string;
  tealSoft?: string;
  success: string;
  warning: string;
  danger: string;
}

export interface PluginCommandDef {
  id: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  action: 'open-url' | 'inject-css' | 'run-script' | 'toggle-theme' | 'open-route' | 'notify';
  payload: string;
}

export type PluginHookName =
  | 'onBeforeNavigate'
  | 'onPageLoad'
  | 'onTabSwitch'
  | 'onRequestFilter'
  | 'onThemeApply'
  | 'onCommandPalette';

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  kind: 'extension' | 'theme';
  enabled: boolean;
  builtin: boolean;
  homepage?: string;
  permissions: Array<'tabs' | 'css' | 'content-script' | 'commands' | 'theme' | 'privacy'>;
  hooks: PluginHookName[];
  theme?: ThemeTokens;
  css?: string;
  contentScript?: string;
  urlMatches?: string[];
  commands?: PluginCommandDef[];
  installedAt: number;
  sourcePath?: string;
}

export interface PluginHookTrace {
  id: string;
  pluginId: string;
  pluginName: string;
  hook: PluginHookName;
  detail: string;
  durationMs: number;
  timestamp: number;
}

export interface WallpaperPreset {
  id: string;
  name: string;
  css: string;
  /** Optional relative path to a bundled photo under public/wallpapers/. */
  imageUrl?: string;
  description?: string;
  /** Derived adaptive theme applied automatically when this preset is selected. */
  themeId?: string;
  mode?: 'dark' | 'light';
  accentColor?: string;
  recommendedDimOpacity?: number;
}

export interface WallpaperSettings {
  enabled: boolean;
  mode: 'gradient' | 'image' | 'none';
  presetId: string;
  customImageUrl?: string;
  customImageDataUrl?: string;
  blurPx: number;
  dimOpacity: number;
}

export interface BrowserSettings {
  searchEngine: SearchEngineId;
  customSearchEngines: import('./search').SearchEngineProvider[];
  tabLayout: TabLayoutMode;
  showBookmarksBar: boolean;
  showWorkspaceRail: boolean;
  omniboxHistoryBookmarksEnabled: boolean;
  activeThemeId: string;
  themeOverrides?: import('./appearanceConfig').AppearanceThemeOverrides;
  homepage: string;
  restoreSession: boolean;
  hardwareAcceleration: boolean;
  compactMode: boolean;
  defaultZoom: number;
  userAgentMode: 'default' | 'minimal' | 'firefox-like';
  wallpaper: WallpaperSettings;
}

export interface WindowState {
  isMaximized: boolean;
  isFullScreen: boolean;
  isFocused: boolean;
  platform: 'darwin' | 'win32' | 'linux';
  arch: string;
  version: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
}

export interface LayoutInsets {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface FindInPageState {
  active: boolean;
  query: string;
  activeMatchOrdinal: number;
  matches: number;
}

export interface WhatsAppState {
  open: boolean;
  loading: boolean;
  unreadCount: number;
  partition: string;
}

export interface BrowserSnapshot {
  window: WindowState;
  settings: BrowserSettings;
  searchEngines: import('./search').SearchEngineProvider[];
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabs: Tab[];
  activeTabId: string | null;
  bookmarks: Bookmark[];
  history: HistoryEntry[];
  shield: ShieldStats;
  plugins: PluginManifest[];
  sdkPlugins: import('./plugin-sdk').SerializedSdkPlugin[];
  whatsapp: WhatsAppState;
  downloads: DownloadItem[];
  devToolsMode: DevToolsMode;
  consoleLogs: ConsoleLogEntry[];
  pluginTraces: PluginHookTrace[];
  canReopenClosedTab: boolean;
  findState: FindInPageState;
  activeToast: { id: string; message: string; tone: 'info' | 'success' | 'warning' | 'error' } | null;
}

export interface WorkspaceStorageSummary {
  workspaceId: string;
  partition: string;
  cookieCount: number;
  origins: string[];
  cacheSizeBytes: number;
}

export interface OmniboxSuggestion {
  id: string;
  kind: 'url' | 'search' | 'history' | 'bookmark' | 'tab' | 'internal' | 'command';
  title: string;
  subtitle: string;
  url?: string;
  tabId?: string;
  favicon?: string;
}
