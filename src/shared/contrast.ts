export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED_COLORS: Record<string, RgbaColor> = {
  black: { r: 0, g: 0, b: 0, a: 1 },
  white: { r: 255, g: 255, b: 255, a: 1 },
  cream: { r: 255, g: 253, b: 208, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
};

/**
 * Parses hex (#RGB, #RGBA, #RRGGBB, #RRGGBBAA), rgb()/rgba(), and basic named colors.
 */
export function parseColorToRgba(input: string): RgbaColor | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  if (NAMED_COLORS[raw]) return { ...NAMED_COLORS[raw] };

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (/^[0-9a-f]{4}$/.test(hex)) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: parseInt(hex[3] + hex[3], 16) / 255,
      };
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
    if (/^[0-9a-f]{8}$/.test(hex)) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: parseInt(hex.slice(6, 8), 16) / 255,
      };
    }
    return null;
  }

  const rgbMatch = raw.match(
    /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/
  );
  if (rgbMatch) {
    const alphaRaw = rgbMatch[4];
    const alpha =
      alphaRaw === undefined
        ? 1
        : alphaRaw.endsWith('%')
          ? parseFloat(alphaRaw) / 100
          : parseFloat(alphaRaw);
    return {
      r: Math.max(0, Math.min(255, Number(rgbMatch[1]))),
      g: Math.max(0, Math.min(255, Number(rgbMatch[2]))),
      b: Math.max(0, Math.min(255, Number(rgbMatch[3]))),
      a: Math.max(0, Math.min(1, alpha)),
    };
  }

  return null;
}

function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  const a = fg.a + bg.a * (1 - fg.a);
  if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
    a,
  };
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * WCAG 2.1 relative luminance in [0, 1].
 * Semi-transparent colors are composited over `backdrop`.
 */
export function getRelativeLuminance(color: string, backdrop = '#000000'): number {
  const parsed = parseColorToRgba(color);
  if (!parsed) return 0;
  const bg = parseColorToRgba(backdrop) ?? { r: 0, g: 0, b: 0, a: 1 };
  const effective = parsed.a < 1 ? compositeOver(parsed, bg) : parsed;
  return (
    0.2126 * srgbToLinear(effective.r) +
    0.7152 * srgbToLinear(effective.g) +
    0.0722 * srgbToLinear(effective.b)
  );
}

export function getContrastRatio(foreground: string, background: string, backdrop = '#000000'): number {
  const l1 = getRelativeLuminance(foreground, backdrop);
  const l2 = getRelativeLuminance(background, backdrop);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Returns true when a surface is perceptually light (cream, white, bright accent)
 * where dark text (#000000) achieves higher contrast than white text (#FFFFFF).
 */
export function isLightSurface(surfaceColor: string, backdrop = '#000000'): boolean {
  const darkRatio = getContrastRatio('#000000', surfaceColor, backdrop);
  const lightRatio = getContrastRatio('#FFFFFF', surfaceColor, backdrop);
  return darkRatio >= lightRatio;
}

/**
 * Automatically returns `#000000` on light/cream/white surfaces and `#FFFFFF` on dark surfaces.
 */
export function getContrastTextColor(
  surfaceColor: string,
  options?: { dark?: string; light?: string; backdrop?: string }
): string {
  const dark = options?.dark ?? '#000000';
  const light = options?.light ?? '#FFFFFF';
  const backdrop = options?.backdrop ?? '#000000';
  return isLightSurface(surfaceColor, backdrop) ? dark : light;
}

export interface ThemeContrastTokens {
  onPrimary: string;
  onElevated: string;
  onSurface: string;
  onSurfaceHover: string;
  onAccent: string;
  onAccentSoft: string;
  onTeal: string;
  onSuccess: string;
  onDanger: string;
}

export function computeThemeContrastTokens(theme: {
  bgBase: string;
  bgElevated: string;
  bgSurface: string;
  bgSurfaceHover: string;
  accent: string;
  accentSoft: string;
  teal?: string;
  textSecondary: string;
  success: string;
  danger: string;
}): ThemeContrastTokens {
  return {
    onPrimary: getContrastTextColor(theme.bgBase),
    onElevated: getContrastTextColor(theme.bgElevated, { backdrop: theme.bgBase }),
    onSurface: getContrastTextColor(theme.bgSurface, { backdrop: theme.bgBase }),
    onSurfaceHover: getContrastTextColor(theme.bgSurfaceHover, { backdrop: theme.bgBase }),
    onAccent: getContrastTextColor(theme.accent, { backdrop: theme.bgBase }),
    onAccentSoft: getContrastTextColor(theme.accentSoft, { backdrop: theme.bgSurface }),
    onTeal: getContrastTextColor(theme.teal ?? theme.textSecondary, { backdrop: theme.bgBase }),
    onSuccess: getContrastTextColor(theme.success, { backdrop: theme.bgBase }),
    onDanger: getContrastTextColor(theme.danger, { backdrop: theme.bgBase }),
  };
}
