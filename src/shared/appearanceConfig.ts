import { parseColorToRgba } from './contrast';
import { WALLPAPER_PRESETS } from './defaults';
import type { ThemeTokens, WallpaperPreset, WallpaperSettings } from './types';

export interface AppearanceThemeOverrides {
  mode?: 'dark' | 'light';
  bgBase?: string;
  bgElevated?: string;
  bgSurface?: string;
  bgSurfaceHover?: string;
  bgInput?: string;
  border?: string;
  borderStrong?: string;
  textPrimary?: string;
  textSecondary?: string;
  textMuted?: string;
  accent?: string;
  accentSoft?: string;
  accentGlow?: string;
  teal?: string;
  tealSoft?: string;
  success?: string;
  warning?: string;
  danger?: string;
}

export interface AppearanceWallpaperConfig extends Partial<WallpaperSettings> {
  /** Optional shorthand for either a built-in preset ID or a custom image URL. */
  source?: string;
}

export interface AppearanceConfig {
  wallpaper?: AppearanceWallpaperConfig;
  themeId?: string;
  themeOverrides?: AppearanceThemeOverrides;
}

const COLOR_KEYS: ReadonlyArray<Exclude<keyof AppearanceThemeOverrides, 'mode'>> = [
  'bgBase',
  'bgElevated',
  'bgSurface',
  'bgSurfaceHover',
  'bgInput',
  'border',
  'borderStrong',
  'textPrimary',
  'textSecondary',
  'textMuted',
  'accent',
  'accentSoft',
  'accentGlow',
  'teal',
  'tealSoft',
  'success',
  'warning',
  'danger',
];

function validColor(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return parseColorToRgba(trimmed) ? trimmed : undefined;
}

export function clampDimOpacity(value: number | undefined, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(0.92, value));
}

export function clampBlurPx(value: number | undefined, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(32, Math.round(value)));
}

/**
 * Merges validated color and light/dark mode overrides onto a base theme palette.
 * Invalid CSS color strings are ignored so broken config values cannot ruin contrast.
 */
export function resolveThemeWithOverrides(
  baseTheme: ThemeTokens,
  overrides?: AppearanceThemeOverrides
): ThemeTokens {
  if (!overrides) return baseTheme;
  const next: ThemeTokens = { ...baseTheme };
  if (overrides.mode === 'light' || overrides.mode === 'dark') {
    next.mode = overrides.mode;
  }
  for (const key of COLOR_KEYS) {
    const valid = validColor(overrides[key]);
    if (valid) {
      next[key] = valid;
    }
  }
  return next;
}

/**
 * Normalizes wallpaper configuration from preset IDs, explicit image URLs,
 * and clamped overlay dimming / blur values.
 */
export function resolveWallpaperFromConfig(
  base: WallpaperSettings,
  config?: AppearanceWallpaperConfig,
  presets: WallpaperPreset[] = WALLPAPER_PRESETS
): WallpaperSettings {
  if (!config) {
    return {
      ...base,
      dimOpacity: clampDimOpacity(base.dimOpacity, 0),
      blurPx: clampBlurPx(base.blurPx, 0),
    };
  }

  const next: WallpaperSettings = {
    ...base,
    ...config,
    dimOpacity: clampDimOpacity(config.dimOpacity, clampDimOpacity(base.dimOpacity, 0)),
    blurPx: clampBlurPx(config.blurPx, clampBlurPx(base.blurPx, 0)),
  };

  if (typeof config.source === 'string' && config.source.trim()) {
    const src = config.source.trim();
    const matchedPreset = presets.find((p) => p.id === src || p.imageUrl === src);
    if (matchedPreset) {
      next.enabled = config.enabled ?? true;
      next.mode = 'gradient';
      next.presetId = matchedPreset.id;
      if (config.dimOpacity === undefined && matchedPreset.recommendedDimOpacity !== undefined) {
        next.dimOpacity = clampDimOpacity(matchedPreset.recommendedDimOpacity, next.dimOpacity);
      }
    } else if (/^(https?:|kinesis-media:|data:image\/|\.?\/)/i.test(src)) {
      next.enabled = config.enabled ?? true;
      next.mode = 'image';
      next.customImageUrl = src;
    }
  }

  if (next.enabled && next.mode === 'none') {
    next.mode = next.customImageUrl || next.customImageDataUrl ? 'image' : 'gradient';
  }

  return next;
}
