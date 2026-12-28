import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cpu,
  HardDrive,
  Image as ImageIcon,
  Moon,
  Palette,
  Pencil,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BrowserSettings,
  ThemeTokens,
  WallpaperSettings,
  WindowState,
  Workspace,
  WorkspaceStorageSummary,
} from '@shared/types';
import {
  ENGINE_BADGE_COLORS,
  previewSearchUrl,
  validateSearchEngineInput,
  type CustomSearchEngineInput,
  type SearchEngineProvider,
} from '@shared/search';
import { kinesisService } from '@renderer/services/kinesisService';
import { useSearchEngines } from '@renderer/hooks/useSearchEngines';
import { WALLPAPER_PRESETS } from '@shared/defaults';
import { ProviderLineIcon } from '@renderer/components/MonoIcons';
import {
  GlassButton,
  GlassSegmentedControl,
  GlassSwitch,
  GlassToggleChip,
} from '@renderer/components/ui/GlassControls';
import { useHoverGlow } from '@renderer/hooks/useHoverGlow';

import { formatBytes } from '@renderer/lib/fuzzy';

interface SettingsViewProps {
  settings: BrowserSettings;
  searchEngines: SearchEngineProvider[];
  windowState: WindowState;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  themes: ThemeTokens[];
  activeThemeId: string;
  onSelectTheme: (id: string) => void;
  wallpaper: WallpaperSettings;
  wallpaperImageSrc?: string;
  hasWallpaper: boolean;
  onUpdateWallpaper: (patch: Partial<WallpaperSettings>) => void;
  onSelectWallpaperPreset: (presetId: string) => void;
  onPickNativeWallpaper: () => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  onUploadWallpaperFile: (file: File) => Promise<{ ok: boolean; error?: string }>;
  onClearWallpaperImage: () => void;
  onOpenNewWorkspace: () => void;
}

const EMPTY_FORM: CustomSearchEngineInput = {
  name: '',
  keyword: '',
  urlTemplate: '',
  suggestUrl: '',
  description: '',
  badgeColor: '#4DAE7E',
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  searchEngines,
  windowState,
  workspaces,
  activeWorkspaceId,
  themes,
  activeThemeId,
  onSelectTheme,
  wallpaper,
  wallpaperImageSrc,
  hasWallpaper,
  onUpdateWallpaper,
  onSelectWallpaperPreset,
  onPickNativeWallpaper,
  onUploadWallpaperFile,
  onClearWallpaperImage,
  onOpenNewWorkspace,
}) => {
  const { engines, activeEngine, setDefault, addCustom, updateCustom, deleteCustom } =
    useSearchEngines(searchEngines, settings.searchEngine);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const glow = useHoverGlow<HTMLElement>();
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);

  const [storageSummaries, setStorageSummaries] = useState<Record<string, WorkspaceStorageSummary>>({});
  const [sampleQuery, setSampleQuery] = useState('chromium cef browser');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CustomSearchEngineInput>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'name' | 'keyword' | 'urlTemplate' | 'suggestUrl', string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all(
      workspaces.map(async (ws) => {
        const info = await kinesisService.workspaces.getStorageInfo(ws.id);
        return [ws.id, info] as const;
      })
    ).then((entries) => {
      if (active) setStorageSummaries(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [workspaces]);

  const handleClearWs = async (id: string) => {
    await kinesisService.workspaces.clearStorage(id);
    const updated = await kinesisService.workspaces.getStorageInfo(id);
    setStorageSummaries((prev) => ({ ...prev, [id]: updated }));
  };

  const openAddForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
    setShowCustomForm(true);
  };

  const openEditForm = (engine: SearchEngineProvider) => {
    setEditingId(engine.id);
    setForm({
      name: engine.name,
      keyword: engine.keyword,
      urlTemplate: engine.urlTemplate,
      suggestUrl: engine.suggestUrl ?? '',
      description: engine.description,
      badgeColor: engine.badgeColor,
    });
    setFieldErrors({});
    setFormError(null);
    setShowCustomForm(true);
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const validation = validateSearchEngineInput(form, engines, editingId ?? undefined);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    const res = editingId
      ? await updateCustom(editingId, form)
      : await addCustom(form);

    if (!res.ok) {
      setFieldErrors(res.fieldErrors ?? {});
      setFormError(res.error ?? 'Could not save search engine.');
      return;
    }

    setShowCustomForm(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const liveFormValidation =
    form.name || form.keyword || form.urlTemplate
      ? validateSearchEngineInput(form, engines, editingId ?? undefined)
      : null;

  return (
    <div
      className="kinesis-scroll h-full w-full overflow-y-auto px-[clamp(1.25rem,2.4vw,2.25rem)] py-[clamp(1.25rem,2vw,1.75rem)]"
      style={{
        backgroundColor: hasWallpaper ? 'var(--k-wallpaper-scrim)' : 'var(--bg-primary)',
        color: 'var(--text-primary)',
      }}
    >
      <div className="flex w-full flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b pb-3.5" style={{ borderColor: 'var(--k-border)' }}>
          <div>
            <h1
              className="flex items-center gap-2 text-lg font-semibold tracking-tight"
              style={{ color: 'var(--k-text-primary)' }}
            >
              <Settings className="h-4.5 w-4.5" style={{ color: 'var(--k-accent)' }} />
              Settings
            </h1>
            <p className="mt-0.5 text-[0.71875rem]" style={{ color: 'var(--k-text-muted)' }}>
              Search providers, theme presets, wallpaper, layout, isolated sessions, and runtime.
            </p>
          </div>
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[0.65625rem] font-medium"
            style={{
              borderColor: 'var(--k-border)',
              backgroundColor: 'var(--k-bg-elevated)',
              color: 'var(--k-text-secondary)',
            }}
          >
            <ProviderLineIcon id={activeEngine.id} className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
            <span>{activeEngine.name}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        {/* SEARCH ENGINES SECTION (clean 3-column icon-driven cards) */}
        <section className="kinesis-card flex flex-col rounded-[var(--radius-panel)] p-4 lg:col-span-7">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
            <h2
              className="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase"
              style={{ color: 'var(--k-text-muted)' }}
            >
              <Search className="h-3.5 w-3.5" style={{ color: 'var(--k-accent)' }} />
              Search Engines
            </h2>
            <GlassButton
              variant="primary"
              size="sm"
              onClick={openAddForm}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Custom Engine
            </GlassButton>
          </div>

          {/* Clean 3-column grid: icon, name, and active status only */}
          <div className="grid flex-1 grid-cols-1 content-start gap-2.5 sm:grid-cols-3">
            {engines.map((engine) => {
              const isSelected = engine.id === activeEngine.id;
              return (
                <div key={engine.id} className="group relative">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => void setDefault(engine.id)}
                    onPointerMove={glow.onPointerMove}
                    className="k-glow-surface flex h-full min-h-[4.5rem] w-full items-center gap-3 rounded-[var(--radius-card)] border px-3.5 py-3 text-left transition-all duration-[200ms] ease-[var(--ease-kinesis)] hover:-translate-y-px hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)] focus-visible:outline-none active:scale-[0.97]"
                    style={{
                      backgroundColor: isSelected ? 'var(--bg-elevated)' : 'var(--bg-input)',
                      borderColor: isSelected ? 'var(--border-strong)' : 'var(--border-subtle)',
                    }}
                  >
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center transition-transform duration-[200ms] ease-[var(--ease-spring)]"
                      style={{
                        color: isSelected ? 'var(--accent-primary)' : 'var(--text-secondary)',
                        transform: isSelected ? 'scale(1.08)' : 'scale(1)',
                      }}
                    >
                      <ProviderLineIcon id={engine.id} className="h-5 w-5" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-[0.8125rem] font-semibold"
                        style={{ color: 'var(--k-text-primary)' }}
                      >
                        {engine.name}
                      </div>
                      <div
                        className="mt-0.5 text-[0.65625rem] font-medium"
                        style={{ color: isSelected ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                      >
                        {isSelected ? 'Active' : 'Select'}
                      </div>
                    </div>

                    {isSelected && (
                      <Check
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--accent-primary)' }}
                        aria-hidden="true"
                      />
                    )}
                  </button>

                  {!engine.builtin && (
                    <div className="absolute top-2 right-2 z-10 flex items-center gap-1 opacity-0 transition-opacity duration-[200ms] group-focus-within:opacity-100 group-hover:opacity-100">
                      <GlassButton
                        size="sm"
                        onClick={() => openEditForm(engine)}
                        title="Edit custom engine"
                        className="!h-6 !w-6 !p-0"
                      >
                        <Pencil className="h-3 w-3" />
                      </GlassButton>
                      <GlassButton
                        variant="danger"
                        size="sm"
                        onClick={() => void deleteCustom(engine.id)}
                        title="Delete custom engine"
                        className="!h-6 !w-6 !p-0"
                      >
                        <Trash2 className="h-3 w-3" />
                      </GlassButton>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add / Edit Custom Search Engine Form */}
          {showCustomForm && (
            <form
              onSubmit={handleSaveCustom}
              className="kinesis-pop mt-4 rounded-[var(--radius-card)] border p-4"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--k-border-strong)',
              }}
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                  {editingId ? 'Edit Custom Search Engine' : 'Add Custom Search Engine'}
                </h3>
                <GlassButton
                  size="sm"
                  onClick={() => setShowCustomForm(false)}
                  aria-label="Close form"
                  className="!h-6 !w-6 !p-0"
                >
                  <X className="h-3.5 w-3.5" />
                </GlassButton>
              </div>

              {formError && (
                <div
                  className="mb-3 rounded-[var(--radius-control)] border px-3 py-1.5 text-[0.6875rem]"
                  style={{
                    borderColor: 'var(--k-danger)',
                    backgroundColor: 'color-mix(in srgb, var(--k-danger) 12%, transparent)',
                    color: 'var(--k-danger)',
                  }}
                >
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <label className="mb-1 block text-[0.65625rem] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
                    Provider Name *
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. MDN Web Docs, Kagi, GitHub"
                    className="w-full rounded-[var(--radius-control)] border px-3 py-1.5 text-xs outline-none focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                    style={{
                      backgroundColor: 'var(--k-bg-input)',
                      borderColor: fieldErrors.name ? 'var(--k-danger)' : 'var(--k-border)',
                      color: 'var(--k-text-primary)',
                    }}
                  />
                  {fieldErrors.name && (
                    <p className="mt-1 text-[0.625rem]" style={{ color: 'var(--k-danger)' }}>{fieldErrors.name}</p>
                  )}
                </div>

                <div className="sm:col-span-3">
                  <label className="mb-1 block text-[0.65625rem] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
                    Keyword / Bang *
                  </label>
                  <div className="relative">
                    <span
                      className="pointer-events-none absolute top-1.5 left-2 font-mono text-xs"
                      style={{ color: 'var(--k-text-muted)' }}
                    >
                      !
                    </span>
                    <input
                      type="text"
                      value={form.keyword}
                      onChange={(e) => setForm((f) => ({ ...f, keyword: e.target.value }))}
                      placeholder="mdn"
                      className="w-full rounded-[var(--radius-control)] border py-1.5 pr-3 pl-5 font-mono text-xs outline-none focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                      style={{
                        backgroundColor: 'var(--k-bg-input)',
                        borderColor: fieldErrors.keyword ? 'var(--k-danger)' : 'var(--k-border)',
                        color: 'var(--k-text-primary)',
                      }}
                    />
                  </div>
                  {fieldErrors.keyword && (
                    <p className="mt-1 text-[0.625rem]" style={{ color: 'var(--k-danger)' }}>{fieldErrors.keyword}</p>
                  )}
                </div>

                <div className="sm:col-span-4">
                  <label className="mb-1 block text-[0.65625rem] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
                    Badge Color
                  </label>
                  <div className="flex h-[1.875rem] items-center gap-1.5">
                    {ENGINE_BADGE_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, badgeColor: color }))}
                        className="h-5 w-5 rounded-full border transition-transform hover:scale-110 focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)] focus-visible:outline-none"
                        style={{
                          backgroundColor: color,
                          borderColor: form.badgeColor === color ? 'var(--text-primary)' : 'transparent',
                          transform: form.badgeColor === color ? 'scale(1.12)' : 'scale(1)',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="sm:col-span-7">
                  <label className="mb-1 block text-[0.65625rem] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
                    Search URL Template (must contain <code className="text-[0.625rem]">%s</code>) *
                  </label>
                  <input
                    type="text"
                    value={form.urlTemplate}
                    onChange={(e) => setForm((f) => ({ ...f, urlTemplate: e.target.value }))}
                    placeholder="https://developer.mozilla.org/en-US/search?q=%s"
                    className="w-full rounded-[var(--radius-control)] border px-3 py-1.5 font-mono text-[0.6875rem] outline-none focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                    style={{
                      backgroundColor: 'var(--k-bg-input)',
                      borderColor: fieldErrors.urlTemplate ? 'var(--k-danger)' : 'var(--k-border)',
                      color: 'var(--k-text-primary)',
                    }}
                  />
                  {fieldErrors.urlTemplate && (
                    <p className="mt-1 text-[0.625rem]" style={{ color: 'var(--k-danger)' }}>{fieldErrors.urlTemplate}</p>
                  )}
                </div>

                <div className="sm:col-span-5">
                  <label className="mb-1 block text-[0.65625rem] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
                    Suggest URL (optional, with <code className="text-[0.625rem]">%s</code>)
                  </label>
                  <input
                    type="text"
                    value={form.suggestUrl}
                    onChange={(e) => setForm((f) => ({ ...f, suggestUrl: e.target.value }))}
                    placeholder="https://api.example.com/suggest?q=%s"
                    className="w-full rounded-[var(--radius-control)] border px-3 py-1.5 font-mono text-[0.6875rem] outline-none focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                    style={{
                      backgroundColor: 'var(--k-bg-input)',
                      borderColor: fieldErrors.suggestUrl ? 'var(--k-danger)' : 'var(--k-border)',
                      color: 'var(--k-text-primary)',
                    }}
                  />
                  {fieldErrors.suggestUrl && (
                    <p className="mt-1 text-[0.625rem]" style={{ color: 'var(--k-danger)' }}>{fieldErrors.suggestUrl}</p>
                  )}
                </div>
              </div>

              {form.urlTemplate && (
                <div
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border px-3 py-1.5 font-mono text-[0.625rem]"
                  style={{
                    backgroundColor: 'var(--k-bg-input)',
                    borderColor: liveFormValidation?.valid ? 'var(--sage-border)' : 'var(--k-border)',
                    color: liveFormValidation?.valid ? 'var(--k-teal)' : 'var(--k-text-muted)',
                  }}
                >
                  <input
                    type="text"
                    value={sampleQuery}
                    onChange={(e) => setSampleQuery(e.target.value)}
                    aria-label="Sample preview query"
                    placeholder="Sample query…"
                    className="w-36 rounded bg-transparent font-mono text-[0.625rem] outline-none"
                    style={{ color: 'var(--k-text-primary)' }}
                  />
                  <span className="min-w-0 flex-1 truncate text-right">
                    {previewSearchUrl(form.urlTemplate, sampleQuery || 'kinesis')}
                  </span>
                  {liveFormValidation?.valid && (
                    <span className="shrink-0 font-semibold">valid</span>
                  )}
                </div>
              )}

              <div className="mt-3 flex justify-end gap-2">
                <GlassButton size="sm" onClick={() => setShowCustomForm(false)}>
                  Cancel
                </GlassButton>
                <GlassButton type="submit" variant="primary" size="sm">
                  {editingId ? 'Save Changes' : 'Add Provider'}
                </GlassButton>
              </div>
            </form>
          )}
        </section>

        {/* CENTRALIZED THEME PRESETS */}
        <section className="kinesis-card flex flex-col space-y-3 rounded-[var(--radius-panel)] p-4 lg:col-span-5">
          <div>
            <h2
              className="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Palette className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
              Theme Presets
            </h2>
            <p className="mt-0.5 text-[0.6875rem]" style={{ color: 'var(--text-muted)' }}>
              Updates all chrome, viewers, modals, and open tabs smoothly.
            </p>
          </div>
          <div className="grid flex-1 grid-cols-2 content-start gap-2.5 sm:grid-cols-3">
            {themes.map((preset) => {
              const active = preset.id === activeThemeId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectTheme(preset.id)}
                  onPointerMove={glow.onPointerMove}
                  className="k-glow-surface isolate overflow-hidden rounded-[var(--radius-card)] border text-left transition-all duration-[200ms] ease-[var(--ease-kinesis)] hover:-translate-y-px hover:border-[var(--border-strong)] focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)] focus-visible:outline-none active:scale-[0.97]"
                  style={{
                    borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                  }}
                >
                  <div
                    className="flex h-11 items-center justify-between px-2.5"
                    style={{ backgroundColor: preset.bgBase }}
                  >
                    <div className="flex items-center gap-1">
                      <span className="h-3 w-3 rounded-full border" style={{ backgroundColor: preset.bgSurface, borderColor: 'var(--border-strong)' }} />
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.accent }} />
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.textPrimary }} />
                    </div>
                    {active && <Check className="h-3.5 w-3.5" style={{ color: preset.accent }} />}
                  </div>
                  <div className="flex items-center justify-between gap-1.5 px-2.5 py-2">
                    <span className="truncate text-[0.6875rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {preset.name}
                    </span>
                    <span
                      className="shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label={preset.mode === 'light' ? 'Light theme' : 'Dark theme'}
                      title={preset.mode === 'light' ? 'Light theme' : 'Dark theme'}
                    >
                      {preset.mode === 'light' ? (
                        <Sun className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Moon className="h-3 w-3" aria-hidden="true" />
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* WALLPAPER LAYER */}
        <section className="kinesis-card flex flex-col space-y-3 rounded-[var(--radius-panel)] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2
                className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ImageIcon className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                Full-Bleed Wallpaper Layer
              </h2>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Pick or drop any local image (PNG, JPG, WEBP, GIF, BMP, AVIF, SVG, macOS HEIC/TIFF up to 50 MB). Stored on-device via <code>kinesis-media://</code>.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.heic,.heif,.tiff,.tif,.avif,.webp,.svg"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setWallpaperError(null);
                  const res = await onUploadWallpaperFile(file);
                  if (!res.ok) setWallpaperError(res.error ?? 'Failed to load wallpaper.');
                }}
              />
              <GlassButton
                variant="primary"
                size="sm"
                onClick={async () => {
                  setWallpaperError(null);
                  const res = await onPickNativeWallpaper();
                  if (!res.ok && !res.cancelled) {
                    setWallpaperError(res.error ?? 'Failed to load wallpaper.');
                  }
                }}
              >
                <ImageIcon className="h-3 w-3" />
                Choose Image
              </GlassButton>
              <GlassButton
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Browse File
              </GlassButton>
              {wallpaperImageSrc && (
                <GlassButton
                  variant="danger"
                  size="sm"
                  onClick={onClearWallpaperImage}
                >
                  Clear Image
                </GlassButton>
              )}
              <GlassToggleChip
                label={wallpaper.enabled ? 'Enabled' : 'Disabled'}
                checked={wallpaper.enabled}
                onChange={(next) => onUpdateWallpaper({ enabled: next })}
              />
            </div>
          </div>

          {/* Live Wallpaper Preview (supports drag & drop) */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={async (e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (!file) return;
              setWallpaperError(null);
              const res = await onUploadWallpaperFile(file);
              if (!res.ok) setWallpaperError(res.error ?? 'Failed to load dropped wallpaper.');
            }}
            className="relative h-28 w-full overflow-hidden rounded-[var(--radius-panel)] border border-dashed"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)' }}
          >
            {hasWallpaper && wallpaper.mode === 'image' && wallpaperImageSrc && (
              <img
                src={wallpaperImageSrc}
                alt="Wallpaper preview"
                className="absolute inset-0 h-full w-full object-cover"
                style={{
                  filter: wallpaper.blurPx > 0 ? `blur(${wallpaper.blurPx}px)` : 'none',
                  transform: wallpaper.blurPx > 0 ? 'scale(1.06)' : 'none',
                }}
                onError={() =>
                  setWallpaperError('Preview failed to decode image. Try PNG, JPG, or WEBP.')
                }
              />
            )}
            {hasWallpaper && wallpaper.mode === 'gradient' && (() => {
              const activePreset =
                WALLPAPER_PRESETS.find((p) => p.id === wallpaper.presetId) ?? WALLPAPER_PRESETS[0];
              if (activePreset.imageUrl) {
                return (
                  <img
                    src={activePreset.imageUrl}
                    alt={activePreset.name}
                    className="absolute inset-0 h-full w-full object-cover"
                    style={{
                      filter: wallpaper.blurPx > 0 ? `blur(${wallpaper.blurPx}px)` : 'none',
                      transform: wallpaper.blurPx > 0 ? 'scale(1.06)' : 'none',
                    }}
                  />
                );
              }
              return (
                <div
                  className="absolute inset-0"
                  style={{
                    backgroundImage: activePreset.css,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    filter: wallpaper.blurPx > 0 ? `blur(${wallpaper.blurPx}px)` : 'none',
                    transform: wallpaper.blurPx > 0 ? 'scale(1.06)' : 'none',
                  }}
                />
              );
            })()}
            {hasWallpaper && wallpaper.dimOpacity > 0 && (
              <div
                className="absolute inset-0"
                style={{ backgroundColor: 'var(--k-wallpaper-scrim)', opacity: Math.max(0, Math.min(0.9, wallpaper.dimOpacity)) }}
              />
            )}
            <div className="relative z-10 flex h-full items-end justify-between p-2.5">
              <span className="rounded-full px-2.5 py-0.5 font-mono text-[0.625rem]" style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}>
                {hasWallpaper
                  ? wallpaper.mode === 'image'
                    ? 'Active: Custom Image (drop another image here to replace)'
                    : `Active: ${(WALLPAPER_PRESETS.find((p) => p.id === wallpaper.presetId) ?? WALLPAPER_PRESETS[0]).name}`
                  : 'Wallpaper off — drop an image here or click Choose Image'}
              </span>
              {wallpaperImageSrc && wallpaper.mode !== 'image' && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => onUpdateWallpaper({ enabled: true, mode: 'image' })}
                >
                  Re-apply Image
                </GlassButton>
              )}
            </div>
          </div>

          {wallpaperError && (
            <div className="rounded-[var(--radius-control)] border px-3 py-1.5 text-[0.6875rem]" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}>
              {wallpaperError}
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[0.65625rem]">
              <span className="font-semibold tracking-wider uppercase" style={{ color: 'var(--text-secondary)' }}>
                Theme-Adaptive Wallpapers
              </span>
              <span style={{ color: 'var(--text-muted)' }}>
                Auto-matches surface tint, accent &amp; theme mode
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {WALLPAPER_PRESETS.filter((p) => Boolean(p.imageUrl)).map((preset) => {
                const active =
                  wallpaper.enabled &&
                  wallpaper.mode === 'gradient' &&
                  wallpaper.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectWallpaperPreset(preset.id)}
                    onPointerMove={glow.onPointerMove}
                    className="k-glow-surface isolate overflow-hidden rounded-[var(--radius-card)] border text-left transition-all duration-[200ms] ease-[var(--ease-kinesis)] hover:-translate-y-px hover:border-[var(--border-strong)] focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)] focus-visible:outline-none active:scale-[0.98]"
                    style={{
                      borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-elevated)',
                    }}
                  >
                    <div className="relative h-16 w-full overflow-hidden">
                      <img
                        src={preset.imageUrl}
                        alt={preset.description ?? preset.name}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                      {preset.mode && (
                        <span
                          className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full"
                          aria-label={preset.mode === 'light' ? 'Light theme' : 'Dark theme'}
                          title={preset.mode === 'light' ? 'Light theme' : 'Dark theme'}
                          style={{
                            backgroundColor: preset.mode === 'light' ? '#F4F0E8' : '#141719',
                            color: preset.mode === 'light' ? '#1E1D1A' : '#EEF0F2',
                          }}
                        >
                          {preset.mode === 'light' ? (
                            <Sun className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <Moon className="h-3 w-3" aria-hidden="true" />
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {preset.accentColor && (
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: preset.accentColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className="truncate text-[0.6875rem] font-semibold"
                          style={{ color: active ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                        >
                          {preset.name}
                        </span>
                      </div>
                      {active && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--accent-primary)' }}
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {WALLPAPER_PRESETS.filter((p) => !p.imageUrl).map((preset) => {
              const active =
                wallpaper.enabled &&
                wallpaper.mode === 'gradient' &&
                wallpaper.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectWallpaperPreset(preset.id)}
                  className="isolate overflow-hidden rounded-[var(--radius-card)] border text-left transition-all focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                  style={{ borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)' }}
                >
                  <div className="h-10 w-full" style={{ backgroundImage: preset.css }} />
                  <div
                    className="flex items-center justify-between px-2 py-1 text-[0.625rem] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    <span className="truncate">{preset.name}</span>
                    {active && <Check className="h-2.5 w-2.5 shrink-0" />}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span style={{ color: 'var(--text-secondary)' }}>Backdrop Blur</span>
                <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-primary)' }}>
                  {wallpaper.blurPx}px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={32}
                value={wallpaper.blurPx}
                onChange={(e) => onUpdateWallpaper({ blurPx: Number(e.target.value) })}
                className="w-full accent-[var(--accent-primary)]"
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span style={{ color: 'var(--text-secondary)' }}>Dim / Opacity</span>
                <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-primary)' }}>
                  {Math.round(wallpaper.dimOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={90}
                value={Math.round(wallpaper.dimOpacity * 100)}
                onChange={(e) => onUpdateWallpaper({ dimOpacity: Number(e.target.value) / 100 })}
                className="w-full accent-[var(--accent-primary)]"
              />
            </div>
          </div>
        </section>

        {/* NAVIGATION & LAYOUT */}
        <section className="kinesis-card flex flex-col space-y-3 rounded-[var(--radius-panel)] p-4 lg:col-span-5">
          <h2 className="text-[0.6875rem] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
            Layout & Session Behavior
          </h2>

          <div className="flex flex-1 flex-col gap-3">
            <div>
              <label className="mb-1.5 block text-[0.6875rem] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
                Tab Strip Layout
              </label>
              <GlassSegmentedControl
                ariaLabel="Tab Strip Layout"
                value={settings.tabLayout}
                options={[
                  { value: 'horizontal', label: 'Horizontal' },
                  { value: 'vertical', label: 'Vertical' },
                ]}
                onChange={(mode) => void kinesisService.settings.update({ tabLayout: mode })}
              />
            </div>

            <div className="grid grid-cols-1 gap-2">
              <GlassSwitch
                compact
                label="Show bookmarks bar"
                checked={settings.showBookmarksBar}
                onChange={(v) => void kinesisService.settings.update({ showBookmarksBar: v })}
              />
              <GlassSwitch
                compact
                label="Show workspace rail"
                checked={settings.showWorkspaceRail}
                onChange={(v) => void kinesisService.settings.update({ showWorkspaceRail: v })}
              />
              <GlassSwitch
                compact
                label="Restore open tabs on launch"
                checked={settings.restoreSession}
                onChange={(v) => void kinesisService.settings.update({ restoreSession: v })}
              />
              <GlassSwitch
                compact
                label="Match bookmarks & history in address bar"
                checked={settings.omniboxHistoryBookmarksEnabled !== false}
                onChange={(v) =>
                  void kinesisService.settings.update({ omniboxHistoryBookmarksEnabled: v })
                }
              />
            </div>
          </div>
        </section>

        {/* ISOLATED WORKSPACES */}
        <section className="kinesis-card flex flex-col rounded-[var(--radius-panel)] p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2
                className="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase"
                style={{ color: 'var(--k-text-muted)' }}
              >
                <HardDrive className="h-3.5 w-3.5" style={{ color: 'var(--k-teal)' }} />
                Isolated Workspace Sessions
              </h2>
              <p className="mt-0.5 text-[0.6875rem]" style={{ color: 'var(--k-text-secondary)' }}>
                Each workspace runs in a dedicated persistent Electron session partition.
              </p>
            </div>
            <GlassButton size="sm" onClick={onOpenNewWorkspace}>
              <Plus className="h-3 w-3" />
              New
            </GlassButton>
          </div>

          <div className="flex-1 space-y-2">
            {workspaces.map((ws) => {
              const info = storageSummaries[ws.id];
              const isActive = ws.id === activeWorkspaceId;
              return (
                <div
                  key={ws.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border px-3 py-2.5"
                  style={{
                    borderColor: isActive ? ws.color : 'var(--k-border)',
                    backgroundColor: 'var(--bg-elevated)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ws.color }} />
                      <span className="text-xs font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                        {ws.name}
                      </span>
                      {isActive && (
                        <span
                          className="rounded-full px-2 py-0.5 font-mono text-[0.5625rem] font-semibold uppercase"
                          style={{ backgroundColor: 'var(--ws-accent-soft)', color: 'var(--ws-accent)' }}
                        >
                          Active
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-[0.625rem]" style={{ color: 'var(--k-text-muted)' }}>
                      {ws.partition}
                      {info ? ` · ${info.cookieCount} cookies · ${formatBytes(info.cacheSizeBytes)} cache` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <GlassButton size="sm" onClick={() => void handleClearWs(ws.id)}>
                      Clear Data
                    </GlassButton>
                    {workspaces.length > 1 && (
                      <GlassButton
                        variant="danger"
                        size="sm"
                        onClick={() => void kinesisService.workspaces.delete(ws.id)}
                        title="Delete Workspace"
                        className="!w-7 !p-0"
                      >
                        <Trash2 className="h-3 w-3" />
                      </GlassButton>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* RUNTIME */}
        <section className="kinesis-card flex flex-col rounded-[var(--radius-panel)] p-4 lg:col-span-5">
          <h2
            className="mb-3 flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wider uppercase"
            style={{ color: 'var(--k-text-muted)' }}
          >
            <Cpu className="h-3.5 w-3.5" style={{ color: 'var(--k-accent)' }} />
            Runtime & Build Core
          </h2>
          <div className="grid flex-1 grid-cols-2 content-start gap-2.5 font-mono text-[0.6875rem]">
            <InfoPill label="Kinesis" value={`v${windowState.version}`} />
            <InfoPill label="Platform / Arch" value={`${windowState.platform} / ${windowState.arch}`} />
            <InfoPill label="Host Runtime" value={windowState.electronVersion} />
            <InfoPill label="Chromium" value={windowState.chromeVersion} />
          </div>
        </section>
        </div>
      </div>
    </div>
  );
};

function InfoPill({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="rounded-[var(--radius-card)] border px-3 py-2.5"
      style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}
    >
      <div className="text-[9.5px]" style={{ color: 'var(--k-text-muted)' }}>{label}</div>
      <div className="mt-0.5 font-semibold" style={{ color: 'var(--k-text-primary)' }}>{value}</div>
    </div>
  );
}
