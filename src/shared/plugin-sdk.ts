export type PluginPermission =
  | 'tabs'
  | 'css'
  | 'content-script'
  | 'commands'
  | 'theme'
  | 'privacy'
  | 'storage'
  | 'network';

export interface PluginCommandContribution {
  id: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  run: (ctx: KinesisPluginContext) => void | Promise<void>;
}

export interface PluginToolbarButtonContribution {
  id: string;
  label: string;
  icon: 'camera' | 'book' | 'sparkles' | 'layers' | 'puzzle';
  commandId: string;
}

export interface PluginSidebarPanelContribution {
  id: string;
  title: string;
  description: string;
  route?: string;
}

export interface PluginShortcutContribution {
  accelerator: string;
  commandId: string;
}

export interface PluginTabSummary {
  id: string;
  url: string;
  title: string;
  workspaceId: string;
  pinned: boolean;
}

export interface KinesisPluginContext {
  pluginId: string;
  getActiveTab(): PluginTabSummary | null;
  listTabs(): PluginTabSummary[];
  openTab(url: string, options?: { workspaceId?: string; background?: boolean; pinned?: boolean }): void;
  insertCssIntoActive(css: string): void;
  removeCssFromActive(key: string): Promise<void>;
  notify(message: string, tone?: 'info' | 'success' | 'warning' | 'error'): void;
  storage: {
    get<T>(key: string, fallback: T): T;
    set<T>(key: string, value: T): void;
  };
  onBeforeRequest?(url: string): { cancel?: boolean } | void;
}

export interface KinesisPlugin {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly permissions: PluginPermission[];
  commands?: PluginCommandContribution[];
  toolbarButtons?: PluginToolbarButtonContribution[];
  sidebarPanels?: PluginSidebarPanelContribution[];
  shortcuts?: PluginShortcutContribution[];
  onActivate(ctx: KinesisPluginContext): void | Promise<void>;
  onDeactivate(): void | Promise<void>;
  onUrlNavigate?(url: string, ctx: KinesisPluginContext): void;
}

export interface SerializedSdkPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: PluginPermission[];
  enabled: boolean;
  commands: Array<{ id: string; title: string; subtitle?: string; shortcut?: string }>;
  toolbarButtons: PluginToolbarButtonContribution[];
  sidebarPanels: PluginSidebarPanelContribution[];
  lastError?: string;
}
