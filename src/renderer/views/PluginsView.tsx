import React, { useState } from 'react';
import {
  Check,
  Code2,
  FolderOpen,
  Moon,
  Palette,
  Play,
  Plus,
  Puzzle,
  Sun,
  Trash2,
} from 'lucide-react';
import type { PluginManifest } from '@shared/types';
import type { SerializedSdkPlugin } from '@shared/plugin-sdk';
import { kinesisService } from '@renderer/services/kinesisService';
import {
  GlassButton,
  GlassSegmentedControl,
  GlassToggleChip,
} from '@renderer/components/ui/GlassControls';

const STARTER_MANIFEST = `{
  "id": "ext-hacker-news-zen",
  "name": "HN Zen Typography",
  "version": "1.0.0",
  "kind": "extension",
  "author": "You",
  "description": "Applies relaxed typography and a Command Palette shortcut for Hacker News.",
  "permissions": ["css", "commands"],
  "hooks": ["onPageLoad", "onCommandPalette"],
  "urlMatches": ["news.ycombinator.com"],
  "css": "body { font-family: Inter, system-ui, sans-serif !important; } .hnname { font-size: 15px !important; }",
  "commands": [
    {
      "id": "open-hn",
      "title": "Open Hacker News",
      "subtitle": "Launch news.ycombinator.com",
      "action": "open-url",
      "payload": "https://news.ycombinator.com"
    }
  ]
}`;

interface PluginsViewProps {
  plugins: PluginManifest[];
  sdkPlugins: SerializedSdkPlugin[];
  activeThemeId: string;
}

export const PluginsView: React.FC<PluginsViewProps> = ({ plugins, sdkPlugins, activeThemeId }) => {
  const [section, setSection] = useState<'extensions' | 'themes' | 'sdk'>('extensions');
  const [manifestJson, setManifestJson] = useState(STARTER_MANIFEST);
  const [installError, setInstallError] = useState<string | null>(null);
  const [showInstaller, setShowInstaller] = useState(false);

  const extensions = plugins.filter((p) => p.kind === 'extension');
  const themes = plugins.filter((p) => p.kind === 'theme' && p.theme);

  const handleInstallJson = async () => {
    setInstallError(null);
    const res = await kinesisService.plugins.installJson(manifestJson);
    if (!res.ok) {
      setInstallError(res.error ?? 'Failed to install manifest');
      return;
    }
    setShowInstaller(false);
  };

  const handleInstallFolder = async () => {
    setInstallError(null);
    const res = await kinesisService.plugins.installFolder();
    if (!res.ok && !res.cancelled) {
      setInstallError(res.error ?? 'Failed to load plugin folder');
    }
  };

  return (
    <div className="kinesis-scroll h-full w-full overflow-y-auto px-8 py-8" style={{ backgroundColor: 'var(--k-bg-base)' }}>
      <div className="mx-auto max-w-[clamp(44rem,72vw,68rem)]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-serif-editorial flex items-center gap-2 text-2xl font-normal" style={{ color: 'var(--text-primary)' }}>
              <Puzzle className="h-5 w-5" style={{ color: 'var(--sage)' }} />
              Developer & Community Hub
            </h1>
            <p className="mt-1 text-xs" style={{ color: 'var(--k-text-muted)' }}>
              Modular themes, sandboxed extension manifests, and typed API hooks.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <GlassButton size="sm" onClick={() => void handleInstallFolder()}>
              <FolderOpen className="h-3.5 w-3.5" />
              Load Local Folder
            </GlassButton>
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => setShowInstaller((v) => !v)}
            >
              <Plus className="h-3.5 w-3.5" />
              Install Manifest
            </GlassButton>
          </div>
        </div>

        {installError && (
          <div
            className="mb-4 rounded-[var(--radius-card)] border px-4 py-2.5 text-xs"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--k-danger) 12%, transparent)',
              borderColor: 'var(--k-danger)',
              color: 'var(--k-danger)',
            }}
          >
            {installError}
          </div>
        )}

        {showInstaller && (
          <div className="kinesis-card mb-6 rounded-[var(--radius-panel)] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                Install Plugin or Theme via JSON Manifest
              </span>
              <span className="font-mono text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
                Supports CSS, content-script, commands, theme tokens
              </span>
            </div>
            <textarea
              rows={11}
              value={manifestJson}
              onChange={(e) => setManifestJson(e.target.value)}
              className="w-full rounded-[var(--radius-card)] border p-3 font-mono text-[11px] outline-none"
              style={{
                backgroundColor: 'var(--k-bg-input)',
                borderColor: 'var(--k-border)',
                color: 'var(--k-text-primary)',
              }}
            />
            <div className="mt-3 flex justify-end gap-2">
              <GlassButton size="sm" onClick={() => setShowInstaller(false)}>
                Cancel
              </GlassButton>
              <GlassButton variant="primary" size="sm" onClick={() => void handleInstallJson()}>
                Validate & Install
              </GlassButton>
            </div>
          </div>
        )}

        {/* Section switcher */}
        <div className="mb-5 border-b pb-3" style={{ borderColor: 'var(--k-border)' }}>
          <GlassSegmentedControl
            ariaLabel="Plugin sections"
            value={section}
            onChange={setSection}
            className="max-w-[32.5rem]"
            options={[
              { value: 'extensions', label: `Extensions (${extensions.length})`, icon: <Puzzle className="h-3.5 w-3.5" /> },
              { value: 'themes', label: `Themes (${themes.length})`, icon: <Palette className="h-3.5 w-3.5" /> },
              { value: 'sdk', label: 'Plugin Hook API', icon: <Code2 className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>

        {section === 'extensions' && (
          <div className="space-y-5">
            {sdkPlugins.length > 0 && (
              <div>
                <h2 className="mb-2.5 text-[10.5px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-teal-light)' }}>
                  Built-In Kinesis SDK Plugins ({sdkPlugins.length})
                </h2>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {sdkPlugins.map((sdk) => (
                    <div
                      key={sdk.id}
                      className="kinesis-card flex flex-col justify-between rounded-[var(--radius-card)] p-4"
                      style={{ borderColor: sdk.enabled ? 'var(--sage-border)' : 'var(--k-border)' }}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                                {sdk.name}
                              </h3>
                              <span className="font-mono text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
                                v{sdk.version}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--k-teal-light)' }}>
                              KinesisPlugin SDK · isolated host
                            </div>
                          </div>
                          <GlassToggleChip
                            label={sdk.enabled ? 'Active' : 'Disabled'}
                            checked={sdk.enabled}
                            onChange={() => void kinesisService.plugins.toggleSdk(sdk.id)}
                          />
                        </div>
                        <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--k-text-secondary)' }}>
                          {sdk.description}
                        </p>
                        {sdk.lastError && (
                          <p className="mt-2 font-mono text-[10px]" style={{ color: 'var(--k-danger)' }}>
                            Error: {sdk.lastError}
                          </p>
                        )}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {sdk.permissions.map((perm) => (
                            <span
                              key={perm}
                              className="rounded px-1.5 py-0.5 font-mono text-[9.5px]"
                              style={{ backgroundColor: 'var(--k-bg-elevated)', color: 'var(--k-text-muted)' }}
                            >
                              perm:{perm}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t pt-3" style={{ borderColor: 'var(--k-border)' }}>
                        {sdk.commands.map((cmd) => (
                          <GlassButton
                            key={cmd.id}
                            size="sm"
                            disabled={!sdk.enabled}
                            onClick={() => void kinesisService.plugins.runSdkCommand(sdk.id, cmd.id)}
                          >
                            <Play className="h-2.5 w-2.5" />
                            {cmd.title.split(': ').slice(-1)[0]}
                          </GlassButton>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h2 className="mb-2.5 text-[10.5px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
                Declarative Manifest Extensions ({extensions.length})
              </h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {extensions.map((ext) => (
              <div key={ext.id} className="kinesis-card flex flex-col justify-between rounded-[var(--radius-card)] p-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                          {ext.name}
                        </h3>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
                          v{ext.version}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--k-text-muted)' }}>
                        by {ext.author} {ext.builtin ? '· built-in' : '· custom'}
                      </div>
                    </div>

                    <GlassToggleChip
                      label={ext.enabled ? 'Enabled' : 'Disabled'}
                      checked={ext.enabled}
                      onChange={() => void kinesisService.plugins.toggle(ext.id)}
                    />
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed" style={{ color: 'var(--k-text-secondary)' }}>
                    {ext.description}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {ext.hooks.map((h) => (
                      <span
                        key={h}
                        className="rounded px-1.5 py-0.5 font-mono text-[9.5px]"
                        style={{ backgroundColor: 'var(--k-bg-elevated)', color: 'var(--k-accent)' }}
                      >
                        {h}
                      </span>
                    ))}
                    {ext.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="rounded px-1.5 py-0.5 font-mono text-[9.5px]"
                        style={{ backgroundColor: 'var(--k-bg-elevated)', color: 'var(--k-text-muted)' }}
                      >
                        perm:{perm}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--k-border)' }}>
                  <div className="flex flex-wrap gap-1.5">
                    {ext.commands?.slice(0, 2).map((cmd) => (
                      <GlassButton
                        key={cmd.id}
                        size="sm"
                        disabled={!ext.enabled}
                        onClick={() => void kinesisService.plugins.runCommand(ext.id, cmd.id)}
                      >
                        <Play className="h-2.5 w-2.5" />
                        {cmd.title}
                      </GlassButton>
                    ))}
                  </div>

                  {!ext.builtin && (
                    <GlassButton
                      variant="danger"
                      size="sm"
                      onClick={() => void kinesisService.plugins.uninstall(ext.id)}
                      title="Uninstall"
                      className="!h-7 !w-7 !rounded-full !p-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </GlassButton>
                  )}
                </div>
              </div>
            ))}
              </div>
            </div>
          </div>
        )}

        {section === 'themes' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {themes.map((plugin) => {
              const theme = plugin.theme!;
              const active = theme.id === activeThemeId;
              return (
                <button
                  key={plugin.id}
                  type="button"
                  onClick={() => void kinesisService.plugins.setTheme(theme.id)}
                  className="kinesis-card isolate overflow-hidden rounded-[var(--radius-card)] text-left transition-all hover:-translate-y-0.5 focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                  style={{ borderColor: active ? theme.accent : 'var(--k-border)' }}
                >
                  <div className="flex h-20 items-center justify-between px-4" style={{ backgroundColor: theme.bgBase }}>
                    <div className="flex items-center gap-2">
                      <span className="h-6 w-6 rounded-full" style={{ backgroundColor: theme.bgSurface, border: `1px solid ${theme.borderStrong}` }} />
                      <span className="h-6 w-6 rounded-full" style={{ backgroundColor: theme.accent }} />
                      <span className="h-6 w-6 rounded-full" style={{ backgroundColor: theme.success }} />
                      <span className="h-6 w-6 rounded-full" style={{ backgroundColor: theme.warning }} />
                    </div>
                    {active && (
                      <span
                        className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{ backgroundColor: theme.accentSoft, color: theme.accent }}
                      >
                        <Check className="h-3 w-3" />
                        Active
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between p-4" style={{ backgroundColor: 'var(--k-bg-surface)' }}>
                    <div>
                      <div className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                        {theme.name}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
                        <span
                          className="inline-flex items-center"
                          aria-label={theme.mode === 'light' ? 'Light theme' : 'Dark theme'}
                          title={theme.mode === 'light' ? 'Light theme' : 'Dark theme'}
                        >
                          {theme.mode === 'light' ? (
                            <Sun className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Moon className="h-3 w-3" aria-hidden="true" />
                          )}
                        </span>
                        <span>by {theme.author}</span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {section === 'sdk' && (
          <div className="kinesis-card space-y-4 rounded-[var(--radius-panel)] p-5">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
              Kinesis Modular Plugin API Hooks
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--k-text-secondary)' }}>
              Plugins load declaratively via validated <code>manifest.json</code> files from disk or JSON paste. Permissions are strictly scoped and every hook execution is traced inside the Kinesis Dev Console.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {[
                ['onBeforeNavigate', 'Inspect or rewrite navigation targets before the browser tab loads.'],
                ['onPageLoad', 'Inject scoped CSS stylesheets or sandboxed content scripts at dom-ready.'],
                ['onTabSwitch', 'React to active tab or isolated workspace context transitions.'],
                ['onRequestFilter', 'Extend Kinesis Privacy Shield rules for ads/telemetry suppression.'],
                ['onThemeApply', 'Override CSS custom properties & native BaseWindow background hex.'],
                ['onCommandPalette', 'Register searchable actions directly in the ⌘K / Ctrl+K hub.'],
              ].map(([hook, desc]) => (
                <div
                  key={hook}
                  className="rounded-[var(--radius-card)] border p-3"
                  style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-elevated)' }}
                >
                  <div className="font-mono text-xs font-semibold" style={{ color: 'var(--k-accent)' }}>
                    {hook}()
                  </div>
                  <div className="mt-1 text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
                    {desc}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
