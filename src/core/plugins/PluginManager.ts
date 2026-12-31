import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PluginCommandDef,
  PluginHookName,
  PluginHookTrace,
  PluginManifest,
  ThemeTokens,
} from '@shared/types';
import { BUILTIN_THEMES } from '@shared/defaults';

const MAX_TRACES = 80;
const ALLOWED_PERMISSIONS = new Set(['tabs', 'css', 'content-script', 'commands', 'theme', 'privacy']);
const ALLOWED_HOOKS = new Set<PluginHookName>([
  'onBeforeNavigate',
  'onPageLoad',
  'onTabSwitch',
  'onRequestFilter',
  'onThemeApply',
  'onCommandPalette',
]);
const ALLOWED_COMMAND_ACTIONS = new Set([
  'open-url',
  'inject-css',
  'run-script',
  'toggle-theme',
  'open-route',
  'notify',
]);

export function validatePluginManifest(raw: unknown): { ok: true; manifest: PluginManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Manifest must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    return { ok: false, error: 'Missing required string field: name' };
  }
  if (obj.kind !== 'extension' && obj.kind !== 'theme') {
    return { ok: false, error: 'Field "kind" must be "extension" or "theme".' };
  }

  const rawId =
    typeof obj.id === 'string' && /^[a-z0-9][a-z0-9-_]{1,48}$/i.test(obj.id.trim())
      ? obj.id.trim().toLowerCase()
      : `plugin-${crypto.randomUUID().slice(0, 8)}`;

  const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : '1.0.0';
  const description = typeof obj.description === 'string' ? obj.description.trim().slice(0, 280) : '';
  const author = typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim() : 'Community Author';

  const permissions = Array.isArray(obj.permissions)
    ? (obj.permissions.filter((p): p is PluginManifest['permissions'][number] =>
        typeof p === 'string' && ALLOWED_PERMISSIONS.has(p)
      ) as PluginManifest['permissions'])
    : obj.kind === 'theme'
      ? (['theme'] as PluginManifest['permissions'])
      : (['css'] as PluginManifest['permissions']);

  const hooks = Array.isArray(obj.hooks)
    ? obj.hooks.filter((h): h is PluginHookName => typeof h === 'string' && ALLOWED_HOOKS.has(h as PluginHookName))
    : obj.kind === 'theme'
      ? (['onThemeApply'] as PluginHookName[])
      : (['onPageLoad'] as PluginHookName[]);

  let theme: ThemeTokens | undefined;
  if (obj.kind === 'theme') {
    if (!obj.theme || typeof obj.theme !== 'object') {
      return { ok: false, error: 'Theme plugins must define a "theme" token object.' };
    }
    const base = BUILTIN_THEMES[0];
    const t = obj.theme as Record<string, unknown>;
    const pick = (k: keyof ThemeTokens, fallback: string) =>
      typeof t[k] === 'string' && (t[k] as string).trim() ? (t[k] as string).trim() : fallback;

    theme = {
      id: rawId.replace(/^theme-/, ''),
      name: pick('name', obj.name.trim()),
      author,
      mode: t.mode === 'light' ? 'light' : 'dark',
      bgBase: pick('bgBase', base.bgBase),
      bgElevated: pick('bgElevated', base.bgElevated),
      bgSurface: pick('bgSurface', base.bgSurface),
      bgSurfaceHover: pick('bgSurfaceHover', base.bgSurfaceHover),
      bgInput: pick('bgInput', base.bgInput),
      border: pick('border', base.border),
      borderStrong: pick('borderStrong', base.borderStrong),
      textPrimary: pick('textPrimary', base.textPrimary),
      textSecondary: pick('textSecondary', base.textSecondary),
      textMuted: pick('textMuted', base.textMuted),
      accent: pick('accent', base.accent),
      accentSoft: pick('accentSoft', base.accentSoft),
      accentGlow: pick('accentGlow', base.accentGlow),
      success: pick('success', base.success),
      warning: pick('warning', base.warning),
      danger: pick('danger', base.danger),
    };
  }

  let commands: PluginCommandDef[] | undefined;
  if (Array.isArray(obj.commands)) {
    commands = obj.commands
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c, idx) => {
        const action = typeof c.action === 'string' && ALLOWED_COMMAND_ACTIONS.has(c.action)
          ? (c.action as PluginCommandDef['action'])
          : 'notify';
        return {
          id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `cmd-${idx}`,
          title: typeof c.title === 'string' && c.title.trim() ? c.title.trim() : 'Plugin Command',
          subtitle: typeof c.subtitle === 'string' ? c.subtitle.trim() : undefined,
          shortcut: typeof c.shortcut === 'string' ? c.shortcut.trim() : undefined,
          action,
          payload: typeof c.payload === 'string' ? c.payload : '',
        };
      });
  }

  const urlMatches = Array.isArray(obj.urlMatches)
    ? obj.urlMatches.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    : undefined;

  return {
    ok: true,
    manifest: {
      id: rawId,
      name: obj.name.trim(),
      version,
      description,
      author,
      kind: obj.kind,
      enabled: obj.enabled !== false,
      builtin: false,
      homepage: typeof obj.homepage === 'string' ? obj.homepage : undefined,
      permissions,
      hooks,
      theme,
      css: typeof obj.css === 'string' ? obj.css : undefined,
      contentScript: typeof obj.contentScript === 'string' ? obj.contentScript : undefined,
      urlMatches,
      commands,
      installedAt: Date.now(),
    },
  };
}

export class PluginManager {
  private plugins: PluginManifest[];
  private traces: PluginHookTrace[] = [];
  private readonly onTrace?: (traces: PluginHookTrace[]) => void;

  constructor(initialPlugins: PluginManifest[], onTrace?: (traces: PluginHookTrace[]) => void) {
    this.plugins = initialPlugins.map((p) => ({ ...p }));
    this.onTrace = onTrace;
  }

  getAll(): PluginManifest[] {
    return this.plugins;
  }

  getById(id: string): PluginManifest | undefined {
    return this.plugins.find((p) => p.id === id);
  }

  getTraces(): PluginHookTrace[] {
    return this.traces;
  }

  getThemes(): ThemeTokens[] {
    return this.plugins
      .filter((p) => p.kind === 'theme' && p.theme)
      .map((p) => p.theme as ThemeTokens);
  }

  setActiveTheme(themeId: string): PluginManifest[] {
    const start = performance.now();
    let matched: PluginManifest | undefined;
    this.plugins = this.plugins.map((p) => {
      if (p.kind !== 'theme') return p;
      const active = p.theme?.id === themeId || p.id === themeId;
      if (active) matched = { ...p, enabled: true };
      return { ...p, enabled: active };
    });
    if (matched) {
      this.recordTrace(matched, 'onThemeApply', `Applied theme "${matched.name}"`, performance.now() - start);
    }
    return this.plugins;
  }

  toggle(id: string): PluginManifest[] {
    const target = this.getById(id);
    if (!target) return this.plugins;

    if (target.kind === 'theme' && target.theme) {
      return this.setActiveTheme(target.theme.id);
    }

    this.plugins = this.plugins.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p));
    return this.plugins;
  }

  installFromJson(json: string): { ok: true; plugin: PluginManifest } | { ok: false; error: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch (err) {
      return { ok: false, error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
    }
    const validated = validatePluginManifest(parsed);
    if (!validated.ok) return validated;

    const existingIdx = this.plugins.findIndex((p) => p.id === validated.manifest.id && !p.builtin);
    if (existingIdx !== -1) {
      const next = [...this.plugins];
      next[existingIdx] = validated.manifest;
      this.plugins = next;
    } else {
      const collision = this.plugins.some((p) => p.id === validated.manifest.id);
      const manifest = collision
        ? { ...validated.manifest, id: `${validated.manifest.id}-${crypto.randomUUID().slice(0, 4)}` }
        : validated.manifest;
      this.plugins = [...this.plugins, manifest];
      return { ok: true, plugin: manifest };
    }
    return { ok: true, plugin: validated.manifest };
  }

  installFromFolder(folderPath: string): { ok: true; plugin: PluginManifest } | { ok: false; error: string } {
    const manifestPath = path.join(folderPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, error: 'Selected folder does not contain a manifest.json file.' };
    }
    try {
      const rawText = fs.readFileSync(manifestPath, 'utf-8');
      const parsed = JSON.parse(rawText) as Record<string, unknown>;

      // Optional file-based CSS / script references inside the plugin folder
      const resolvedFolder = path.resolve(folderPath);
      const isInsideFolder = (target: string): boolean => {
        const rel = path.relative(resolvedFolder, target);
        return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
      };
      if (typeof parsed.cssFile === 'string') {
        const cssPath = path.resolve(resolvedFolder, parsed.cssFile);
        if (isInsideFolder(cssPath) && fs.existsSync(cssPath)) {
          parsed.css = fs.readFileSync(cssPath, 'utf-8');
        }
      }
      if (typeof parsed.scriptFile === 'string') {
        const scriptPath = path.resolve(resolvedFolder, parsed.scriptFile);
        if (isInsideFolder(scriptPath) && fs.existsSync(scriptPath)) {
          parsed.contentScript = fs.readFileSync(scriptPath, 'utf-8');
        }
      }

      const result = this.installFromJson(JSON.stringify(parsed));
      if (result.ok) {
        result.plugin.sourcePath = folderPath;
      }
      return result;
    } catch (err) {
      return { ok: false, error: `Failed to load plugin folder: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  uninstall(id: string): PluginManifest[] {
    this.plugins = this.plugins.filter((p) => p.builtin || p.id !== id);
    return this.plugins;
  }

  private matchesUrl(plugin: PluginManifest, url: string): boolean {
    if (!plugin.urlMatches || plugin.urlMatches.length === 0) return true;
    return plugin.urlMatches.some((pattern) => {
      if (pattern === '*' || pattern === '<all_urls>') return true;
      return url.toLowerCase().includes(pattern.toLowerCase());
    });
  }

  getInjectablesForUrl(url: string): Array<{ plugin: PluginManifest; css?: string; script?: string }> {
    const start = performance.now();
    const list: Array<{ plugin: PluginManifest; css?: string; script?: string }> = [];

    for (const plugin of this.plugins) {
      if (!plugin.enabled || plugin.kind !== 'extension') continue;
      if (!plugin.hooks.includes('onPageLoad')) continue;
      if (!this.matchesUrl(plugin, url)) continue;

      const css = plugin.permissions.includes('css') ? plugin.css : undefined;
      const script = plugin.permissions.includes('content-script') ? plugin.contentScript : undefined;
      if (css || script) {
        list.push({ plugin, css, script });
        this.recordTrace(
          plugin,
          'onPageLoad',
          `Injected ${[css ? 'CSS' : '', script ? 'JS' : ''].filter(Boolean).join('+')} on ${url.slice(0, 60)}`,
          performance.now() - start
        );
      }
    }

    return list;
  }

  notifyTabSwitch(url: string): void {
    for (const plugin of this.plugins) {
      if (plugin.enabled && plugin.kind === 'extension' && plugin.hooks.includes('onTabSwitch')) {
        this.recordTrace(plugin, 'onTabSwitch', `Active tab → ${url.slice(0, 64)}`, 0.05);
      }
    }
  }

  findCommand(pluginId: string, commandId: string): { plugin: PluginManifest; command: PluginCommandDef } | null {
    const plugin = this.getById(pluginId);
    if (!plugin || !plugin.enabled) return null;
    const command = plugin.commands?.find((c) => c.id === commandId);
    if (!command) return null;
    this.recordTrace(plugin, 'onCommandPalette', `Executed "${command.title}"`, 0.1);
    return { plugin, command };
  }

  private recordTrace(plugin: PluginManifest, hook: PluginHookName, detail: string, durationMs: number): void {
    this.traces.unshift({
      id: `tr-${crypto.randomUUID().slice(0, 8)}`,
      pluginId: plugin.id,
      pluginName: plugin.name,
      hook,
      detail,
      durationMs: Math.round(durationMs * 100) / 100,
      timestamp: Date.now(),
    });
    if (this.traces.length > MAX_TRACES) {
      this.traces.length = MAX_TRACES;
    }
    this.onTrace?.([...this.traces]);
  }
}
