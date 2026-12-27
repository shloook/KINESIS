import fs from 'node:fs';
import path from 'node:path';
import type {
  KinesisPlugin,
  KinesisPluginContext,
  PluginTabSummary,
  SerializedSdkPlugin,
} from '@shared/plugin-sdk';

export interface PluginHostDeps {
  storageDir: string;
  getActiveTab(): PluginTabSummary | null;
  listTabs(): PluginTabSummary[];
  openTab(url: string, options?: { workspaceId?: string; background?: boolean; pinned?: boolean }): void;
  insertCssIntoActive(css: string): void;
  notify(message: string, tone?: 'info' | 'success' | 'warning' | 'error'): void;
}

/**
 * Isolated Plugin Host running versioned KinesisPlugin SDK modules safely.
 * Errors thrown inside any plugin lifecycle hook or command are caught and
 * surfaced without crashing the core browser process.
 */
export class PluginHost {
  private readonly plugins = new Map<string, KinesisPlugin>();
  private readonly enabled = new Set<string>();
  private readonly errors = new Map<string, string>();
  private readonly storePath: string;
  private storeData: Record<string, Record<string, unknown>> = {};

  constructor(
    private readonly deps: PluginHostDeps,
    initialPlugins: KinesisPlugin[] = []
  ) {
    fs.mkdirSync(deps.storageDir, { recursive: true });
    this.storePath = path.join(deps.storageDir, 'sdk-plugins-store.json');
    this.loadStore();

    for (const plugin of initialPlugins) {
      this.register(plugin, true);
    }
  }

  private loadStore(): void {
    try {
      if (fs.existsSync(this.storePath)) {
        this.storeData = JSON.parse(fs.readFileSync(this.storePath, 'utf-8')) as typeof this.storeData;
      }
    } catch {
      this.storeData = {};
    }
  }

  private saveStore(): void {
    try {
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.storeData, null, 2), 'utf-8');
      fs.renameSync(tmp, this.storePath);
    } catch {
      // ignore persistence errors
    }
  }

  private makeContext(pluginId: string): KinesisPluginContext {
    return {
      pluginId,
      getActiveTab: () => this.deps.getActiveTab(),
      listTabs: () => this.deps.listTabs(),
      openTab: (url, options) => this.deps.openTab(url, options),
      insertCssIntoActive: (css) => this.deps.insertCssIntoActive(css),
      removeCssFromActive: async () => {},
      notify: (msg, tone) => this.deps.notify(msg, tone),
      storage: {
        get: <T,>(key: string, fallback: T): T => {
          const bucket = this.storeData[pluginId];
          if (!bucket || !(key in bucket)) return fallback;
          return bucket[key] as T;
        },
        set: <T,>(key: string, value: T): void => {
          if (!this.storeData[pluginId]) this.storeData[pluginId] = {};
          this.storeData[pluginId][key] = value;
          this.saveStore();
        },
      },
    };
  }

  register(plugin: KinesisPlugin, activateImmediately = true): boolean {
    if (!plugin.id || !plugin.name || typeof plugin.onActivate !== 'function' || typeof plugin.onDeactivate !== 'function') {
      this.errors.set(plugin.id || 'unknown', 'Invalid KinesisPlugin contract.');
      return false;
    }
    this.plugins.set(plugin.id, plugin);
    if (activateImmediately) {
      this.enable(plugin.id);
    }
    return true;
  }

  enable(pluginId: string): void {
    const plugin = this.plugins.get(pluginId);
    if (!plugin || this.enabled.has(pluginId)) return;
    try {
      void plugin.onActivate(this.makeContext(pluginId));
      this.enabled.add(pluginId);
      this.errors.delete(pluginId);
    } catch (err) {
      this.errors.set(pluginId, err instanceof Error ? err.message : String(err));
    }
  }

  disable(pluginId: string): void {
    const plugin = this.plugins.get(pluginId);
    if (!plugin || !this.enabled.has(pluginId)) return;
    try {
      void plugin.onDeactivate();
    } catch (err) {
      this.errors.set(pluginId, err instanceof Error ? err.message : String(err));
    }
    this.enabled.delete(pluginId);
  }

  toggle(pluginId: string): SerializedSdkPlugin[] {
    if (this.enabled.has(pluginId)) this.disable(pluginId);
    else this.enable(pluginId);
    return this.list();
  }

  runCommand(pluginId: string, commandId: string): { ok: boolean; error?: string } {
    const plugin = this.plugins.get(pluginId);
    if (!plugin || !this.enabled.has(pluginId)) {
      return { ok: false, error: 'Plugin is disabled or not registered.' };
    }
    const cmd = plugin.commands?.find((c) => c.id === commandId);
    if (!cmd) {
      return { ok: false, error: `Command "${commandId}" not found.` };
    }
    try {
      void cmd.run(this.makeContext(pluginId));
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.errors.set(pluginId, msg);
      this.deps.notify(`Plugin "${plugin.name}" error: ${msg}`, 'error');
      return { ok: false, error: msg };
    }
  }

  notifyNavigate(url: string): void {
    for (const [id, plugin] of this.plugins.entries()) {
      if (!this.enabled.has(id) || !plugin.onUrlNavigate) continue;
      try {
        plugin.onUrlNavigate(url, this.makeContext(id));
      } catch (err) {
        this.errors.set(id, err instanceof Error ? err.message : String(err));
      }
    }
  }

  list(): SerializedSdkPlugin[] {
    return Array.from(this.plugins.values()).map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      description: p.description,
      permissions: p.permissions,
      enabled: this.enabled.has(p.id),
      commands: (p.commands ?? []).map((c) => ({
        id: c.id,
        title: c.title,
        subtitle: c.subtitle,
        shortcut: c.shortcut,
      })),
      toolbarButtons: p.toolbarButtons ?? [],
      sidebarPanels: p.sidebarPanels ?? [],
      lastError: this.errors.get(p.id),
    }));
  }
}
