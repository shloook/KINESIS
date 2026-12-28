import { useCallback, useEffect, useMemo, useState } from 'react';
import { CENTRAL_THEME_PRESETS, WALLPAPER_THEME_PRESETS, toThemeBroadcast } from '@shared/themes';
import {
  resolveThemeWithOverrides,
  type AppearanceThemeOverrides,
} from '@shared/appearanceConfig';
import { computeThemeContrastTokens } from '@shared/contrast';
import type { PluginManifest, ThemeTokens } from '@shared/types';
import { kinesisService } from '@renderer/services/kinesisService';

const THEME_STORAGE_KEY = 'kinesis:theme-preset:v3';
const LEGACY_DEFAULT_IDS = new Set(['graphite-smoke', 'calm-linen', 'obsidian']);

function readStoredPresetId(): string | null {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function applyThemeToDocument(theme: ThemeTokens): void {
  const root = document.documentElement;
  const contrast = computeThemeContrastTokens(theme);
  const isLight = theme.mode === 'light';

  root.style.setProperty('--surface-base', theme.bgBase);
  root.style.setProperty('--surface-elevated', theme.bgElevated);
  root.style.setProperty('--surface-hover', theme.bgSurfaceHover);
  root.style.setProperty('--bg-primary', theme.bgBase);
  root.style.setProperty('--bg-elevated', theme.bgElevated);
  root.style.setProperty('--bg-surface', theme.bgSurface);
  root.style.setProperty('--bg-surface-hover', theme.bgSurfaceHover);
  root.style.setProperty('--bg-input', theme.bgInput);
  root.style.setProperty('--border-subtle', theme.border);
  root.style.setProperty('--border-strong', theme.borderStrong);
  root.style.setProperty('--text-primary', theme.textPrimary);
  root.style.setProperty('--text-secondary', theme.textSecondary);
  root.style.setProperty('--text-muted', theme.textMuted);
  root.style.setProperty('--accent-primary', theme.accent);

  // Dynamic luminance-based contrast tokens
  root.style.setProperty('--on-primary', contrast.onPrimary);
  root.style.setProperty('--on-elevated', contrast.onElevated);
  root.style.setProperty('--on-surface', contrast.onSurface);
  root.style.setProperty('--on-surface-hover', contrast.onSurfaceHover);
  root.style.setProperty('--on-accent', contrast.onAccent);
  root.style.setProperty('--on-accent-soft', contrast.onAccentSoft);
  root.style.setProperty('--on-teal', contrast.onTeal);
  root.style.setProperty('--on-success', contrast.onSuccess);
  root.style.setProperty('--on-danger', contrast.onDanger);
  root.style.setProperty('--k-on-accent', contrast.onAccent);
  root.style.setProperty('--k-on-primary', contrast.onPrimary);

  // Unified semantic aliases driven 100% by the active theme map
  root.style.setProperty('--k-oled-bg', theme.bgBase);
  root.style.setProperty('--k-bg-base', theme.bgBase);
  root.style.setProperty('--k-bg-elevated', theme.bgElevated);
  root.style.setProperty('--k-bg-surface', theme.bgSurface);
  root.style.setProperty('--k-bg-surface-hover', theme.bgSurfaceHover);
  root.style.setProperty('--k-bg-input', theme.bgInput);
  root.style.setProperty('--k-border', theme.border);
  root.style.setProperty('--k-border-strong', theme.borderStrong);
  root.style.setProperty('--k-text-primary', theme.textPrimary);
  root.style.setProperty('--k-text-secondary', theme.textSecondary);
  root.style.setProperty('--k-text-muted', theme.textMuted);
  root.style.setProperty('--k-accent', theme.accent);
  root.style.setProperty('--k-accent-light', theme.accent);
  root.style.setProperty('--k-accent-soft', theme.accentSoft);
  root.style.setProperty('--k-accent-glow', theme.accentGlow);
  root.style.setProperty('--k-teal', theme.teal ?? theme.success);
  root.style.setProperty('--k-teal-light', theme.teal ?? theme.success);
  root.style.setProperty('--k-teal-soft', theme.tealSoft ?? theme.accentSoft);
  root.style.setProperty('--k-success', theme.success);
  root.style.setProperty('--k-warning', theme.warning);
  root.style.setProperty('--k-danger', theme.danger);

  // Semantic accent variables referenced across chrome, popovers & dashboards
  root.style.setProperty('--sage', theme.success);
  root.style.setProperty('--sage-soft', theme.teal ?? theme.success);
  root.style.setProperty('--sage-tint', theme.tealSoft ?? theme.accentSoft);
  root.style.setProperty('--sage-border', isLight ? '#c2ccc2' : '#2c4f41');
  root.style.setProperty('--terracotta', theme.warning);
  root.style.setProperty('--terracotta-tint', theme.accentSoft);
  root.style.setProperty('--terracotta-border', isLight ? '#dcc1ab' : '#5c4324');

  // Clean high-contrast ink tokens for tinted badges (auto dark on light, crisp on dark)
  root.style.setProperty('--k-success-ink', isLight ? '#465446' : theme.success);
  root.style.setProperty('--k-warning-ink', isLight ? '#8C562E' : theme.warning);
  root.style.setProperty('--k-danger-ink', isLight ? '#7C4720' : theme.danger);

  // High-contrast foreground tokens synchronized with active theme palette
  root.style.setProperty('--fg-primary', theme.textPrimary);
  root.style.setProperty('--fg-secondary', theme.textSecondary);
  root.style.setProperty('--fg-muted', theme.textMuted);

  // Clean solid scrim tokens matched to the active theme surface (no blur, flat opaque elevation)
  root.style.setProperty('--k-wallpaper-scrim', theme.bgBase);
  root.style.setProperty('--k-modal-backdrop', isLight ? 'rgba(17, 24, 39, 0.28)' : 'rgba(8, 10, 14, 0.72)');

  root.style.setProperty('--shadow-soft', 'none');
  root.style.setProperty('--shadow-popover', 'none');

  root.dataset.themeMode = theme.mode;
  root.dataset.themeId = theme.id;
}

/**
 * Centralized Theme Preset state hook.
 * Updates document.documentElement CSS variables synchronously with smooth 280ms
 * cross-fade transitions, persists to localStorage & core settings, and broadcasts
 * into all live browser views.
 */
export function useTheme(
  activeThemeId: string | undefined,
  plugins: PluginManifest[] | undefined,
  themeOverrides?: AppearanceThemeOverrides
) {
  const [localOverrideId, setLocalOverrideId] = useState<string | null>(() => readStoredPresetId());

  const selectableThemes = useMemo(() => {
    const customPluginThemes = (plugins ?? [])
      .filter((p) => p.kind === 'theme' && p.theme && !CENTRAL_THEME_PRESETS.some((c) => c.id === p.theme!.id))
      .map((p) => p.theme as ThemeTokens);
    return [...CENTRAL_THEME_PRESETS, ...customPluginThemes];
  }, [plugins]);

  const resolvableThemes = useMemo(
    () => [...selectableThemes, ...WALLPAPER_THEME_PRESETS],
    [selectableThemes]
  );

  // Default strictly to Deep Slate + Warm Amber unless explicitly selected under v3.
  const effectiveId =
    localOverrideId ??
    (activeThemeId && !LEGACY_DEFAULT_IDS.has(activeThemeId) ? activeThemeId : 'deep-slate');

  const baseTheme = useMemo(
    () =>
      resolvableThemes.find((t) => t.id === effectiveId) ??
      CENTRAL_THEME_PRESETS.find((t) => t.id === 'deep-slate') ??
      CENTRAL_THEME_PRESETS[0],
    [resolvableThemes, effectiveId]
  );

  const theme = useMemo(
    () => resolveThemeWithOverrides(baseTheme, themeOverrides),
    [baseTheme, themeOverrides]
  );

  // Sync external preset updates when explicitly selected (ignore legacy default IDs on first v3 boot)
  useEffect(() => {
    if (activeThemeId && !LEGACY_DEFAULT_IDS.has(activeThemeId) && activeThemeId !== localOverrideId) {
      setLocalOverrideId(activeThemeId);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, activeThemeId);
      } catch {
        // ignore
      }
    }
  }, [activeThemeId, localOverrideId]);

  useEffect(() => {
    applyThemeToDocument(theme);
    void kinesisService.theme.broadcast(toThemeBroadcast(theme));
  }, [theme]);

  const selectThemePreset = useCallback(
    (presetId: string) => {
      const target = resolvableThemes.find((t) => t.id === presetId);
      if (!target) return;
      setLocalOverrideId(presetId);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, presetId);
      } catch {
        // ignore
      }
      const resolved = resolveThemeWithOverrides(target, themeOverrides);
      applyThemeToDocument(resolved);
      void kinesisService.theme.broadcast(toThemeBroadcast(resolved));
      void kinesisService.settings.update({ activeThemeId: presetId });
    },
    [resolvableThemes, themeOverrides]
  );

  return {
    theme,
    allThemes: selectableThemes,
    selectThemePreset,
  };
}
