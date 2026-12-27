import type {
  Bookmark,
  BrowserSettings,
  PluginManifest,
  ShieldStats,
  ThemeTokens,
  WallpaperPreset,
  Workspace,
} from './types';
import { DEFAULT_SEARCH_ENGINE_ID } from './search';
import { CENTRAL_THEME_PRESETS } from './themes';

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'slate-horizon',
    name: 'Slate Horizon',
    css: 'radial-gradient(ellipse 75% 48% at 50% -10%, rgba(229, 161, 75, 0.14), transparent 62%), radial-gradient(ellipse 55% 42% at 85% 95%, rgba(90, 152, 196, 0.14), transparent 60%), #11151C',
  },
  {
    id: 'amber-dusk',
    name: 'Amber Dusk',
    css: 'radial-gradient(ellipse 72% 46% at 22% 18%, rgba(229, 161, 75, 0.16), transparent 60%), linear-gradient(160deg, #11151C 0%, #181D26 54%, #141922 100%)',
  },
  {
    id: 'emerald-mist',
    name: 'Emerald Mist',
    css: 'radial-gradient(ellipse 78% 52% at 80% 15%, rgba(77, 174, 126, 0.14), transparent 62%), #11151C',
  },
  {
    id: 'warm-cream',
    name: 'Warm Cream',
    css: 'radial-gradient(ellipse 75% 48% at 50% -10%, rgba(143, 158, 141, 0.18), transparent 62%), #F7F5F0',
  },
  {
    id: 'sand-horizon',
    name: 'Sand Horizon',
    css: 'linear-gradient(160deg, #F7F5F0 0%, #EDE9E0 55%, #E3DDD0 100%)',
  },
];

export const BUILTIN_THEMES: ThemeTokens[] = CENTRAL_THEME_PRESETS;

export const DEFAULT_WORKSPACES: Workspace[] = [
  {
    id: 'personal',
    name: 'Personal',
    color: '#E8834A',
    icon: 'globe',
    partition: 'persist:kinesis-ws-personal',
    description: 'Isolated everyday browsing session',
    createdAt: Date.now(),
    isolated: true,
    shieldEnabled: true,
    pinnedTabIds: [],
  },
  {
    id: 'work',
    name: 'Engineering',
    color: '#4DAE7E',
    icon: 'code',
    partition: 'persist:kinesis-ws-work',
    description: 'Separate cookies, GitHub & cloud logins',
    createdAt: Date.now(),
    isolated: true,
    shieldEnabled: true,
    pinnedTabIds: [],
  },
  {
    id: 'research',
    name: 'Research',
    color: '#5A98C4',
    icon: 'flask',
    partition: 'persist:kinesis-ws-research',
    description: 'Clean sandbox for docs, papers & testing',
    createdAt: Date.now(),
    isolated: true,
    shieldEnabled: true,
    pinnedTabIds: [],
  },
];

export const DEFAULT_BOOKMARKS: Bookmark[] = [
  {
    id: 'bm-github',
    title: 'GitHub',
    url: 'https://github.com',
    folder: 'Developer',
    createdAt: Date.now(),
    order: 0,
  },
  {
    id: 'bm-mdn',
    title: 'MDN Web Docs',
    url: 'https://developer.mozilla.org',
    folder: 'Developer',
    createdAt: Date.now(),
    order: 1,
  },
  {
    id: 'bm-electron',
    title: 'Electron Docs',
    url: 'https://www.electronjs.org/docs/latest',
    folder: 'Developer',
    createdAt: Date.now(),
    order: 2,
  },
  {
    id: 'bm-hn',
    title: 'Hacker News',
    url: 'https://news.ycombinator.com',
    folder: 'Reading',
    createdAt: Date.now(),
    order: 3,
  },
  {
    id: 'bm-wiki',
    title: 'Wikipedia',
    url: 'https://www.wikipedia.org',
    folder: 'Reading',
    createdAt: Date.now(),
    order: 4,
  },
  {
    id: 'bm-eff',
    title: 'Cover Your Tracks',
    url: 'https://coveryourtracks.eff.org',
    folder: 'Privacy',
    createdAt: Date.now(),
    order: 5,
  },
];

export const DEFAULT_SETTINGS: BrowserSettings = {
  searchEngine: DEFAULT_SEARCH_ENGINE_ID,
  customSearchEngines: [],
  tabLayout: 'horizontal',
  showBookmarksBar: true,
  showWorkspaceRail: true,
  omniboxHistoryBookmarksEnabled: true,
  activeThemeId: 'deep-slate',
  homepage: 'kinesis://newtab',
  restoreSession: true,
  hardwareAcceleration: true,
  compactMode: false,
  defaultZoom: 1,
  userAgentMode: 'default',
  wallpaper: {
    enabled: false,
    mode: 'none',
    presetId: 'slate-horizon',
    blurPx: 0,
    dimOpacity: 0,
  },
};

export const DEFAULT_SHIELD_STATS: ShieldStats = {
  totalBlocked: 0,
  byCategory: {
    ad: 0,
    tracker: 0,
    telemetry: 0,
    fingerprint: 0,
    custom: 0,
  },
  fingerprintAttemptsBlocked: 0,
  recentBlocked: [],
  topBlockedHosts: [],
  allowlist: [],
  customBlockRules: [],
  enabled: true,
  blockAds: true,
  blockTrackers: true,
  blockTelemetry: true,
  fingerprintProtection: true,
  httpsUpgrade: true,
  thirdPartyCookieBlocking: true,
};

export const DEFAULT_PLUGINS: PluginManifest[] = [
  ...BUILTIN_THEMES.map((theme) => ({
    id: `theme-${theme.id}`,
    name: theme.name,
    version: '1.0.0',
    description:
      theme.mode === 'light'
        ? 'Crisp daylight theme with neutral slate surfaces and precision borders.'
        : `Curated ${theme.name} dark palette for low-glare extended sessions.`,
    author: theme.author,
    kind: 'theme' as const,
    enabled: theme.id === 'deep-slate',
    builtin: true,
    permissions: ['theme' as const],
    hooks: ['onThemeApply' as const],
    theme,
    installedAt: 1700000000000,
  })),
  {
    id: 'ext-reader-focus',
    name: 'Focus Dimmer & Reader Polish',
    version: '1.2.0',
    description: 'Injects subtle scrollbar normalization, smooth typography, and a dim-distractions command.',
    author: 'Kinesis Core',
    kind: 'extension',
    enabled: true,
    builtin: true,
    permissions: ['css', 'commands'],
    hooks: ['onPageLoad', 'onCommandPalette'],
    css: '::-webkit-scrollbar { width: 9px; height: 9px; } ::-webkit-scrollbar-thumb { background: rgba(120,130,150,0.35); border-radius: 999px; }',
    commands: [
      {
        id: 'reader-mode',
        title: 'Toggle Reader Comfort Width',
        subtitle: 'Constrain page body to a comfortable 780px column',
        action: 'inject-css',
        payload:
          'html { background: #111622 !important; } body { max-width: 820px !important; margin: 0 auto !important; padding: 32px 24px !important; line-height: 1.7 !important; }',
      },
    ],
    installedAt: 1700000000000,
  },
  {
    id: 'ext-dev-shortcuts',
    name: 'Developer Quick Launch',
    version: '1.0.4',
    description: 'Adds instant Command Palette shortcuts for MDN, CanIUse, Electron APIs, and RegEx101.',
    author: 'Kinesis Community',
    kind: 'extension',
    enabled: true,
    builtin: true,
    permissions: ['commands', 'tabs'],
    hooks: ['onCommandPalette', 'onTabSwitch'],
    commands: [
      {
        id: 'open-mdn',
        title: 'Open MDN Web Docs',
        subtitle: 'developer.mozilla.org',
        action: 'open-url',
        payload: 'https://developer.mozilla.org',
      },
      {
        id: 'open-caniuse',
        title: 'Open Can I Use',
        subtitle: 'Browser compatibility tables',
        action: 'open-url',
        payload: 'https://caniuse.com',
      },
      {
        id: 'open-regex',
        title: 'Open Regex101',
        subtitle: 'Interactive regex debugger',
        action: 'open-url',
        payload: 'https://regex101.com',
      },
    ],
    installedAt: 1700000000000,
  },
  {
    id: 'ext-cookie-banner-calm',
    name: 'Minimalist Cookie Calm',
    version: '0.9.3',
    description: 'Hides common intrusive floating cookie/consent overlays cleanly via declarative CSS.',
    author: 'Kinesis Community',
    kind: 'extension',
    enabled: false,
    builtin: true,
    permissions: ['css', 'privacy'],
    hooks: ['onPageLoad', 'onRequestFilter'],
    css: '#onetrust-consent-sdk, .onetrust-pc-dark-filter, #usercentrics-root, .cc-window.cc-banner, .fc-consent-root { display: none !important; }',
    installedAt: 1700000000000,
  },
  {
    id: 'ext-high-contrast-boost',
    name: 'Midnight Invert Filter',
    version: '1.0.1',
    description: 'Adds a Command Palette action to apply a smart dark invert filter to bright legacy pages.',
    author: 'Kinesis Community',
    kind: 'extension',
    enabled: true,
    builtin: true,
    permissions: ['css', 'commands'],
    hooks: ['onCommandPalette'],
    commands: [
      {
        id: 'invert-page',
        title: 'Apply Midnight Invert to Current Page',
        subtitle: 'Soft dark invert for bright sites',
        action: 'inject-css',
        payload:
          'html { filter: invert(0.92) hue-rotate(180deg) !important; background: #111 !important; } img, video, picture, svg { filter: invert(1) hue-rotate(180deg) !important; }',
      },
    ],
    installedAt: 1700000000000,
  },
];

export const WORKSPACE_COLORS = [
  '#E8834A',
  '#4DAE7E',
  '#5A98C4',
  '#E5A14B',
  '#7A8A7A',
  '#B87E50',
  '#6E7C91',
  '#2DD4BF',
];
