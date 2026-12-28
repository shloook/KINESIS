import type { ThemeBroadcastPayload } from '@shared/themes';

export const DEFAULT_THEME_BROADCAST: ThemeBroadcastPayload = {
  id: 'obsidian',
  mode: 'dark',
  bgPrimary: '#000000',
  bgElevated: '#000000',
  bgSurface: '#0A0A0A',
  textPrimary: '#FFFFFF',
  textSecondary: '#E5E5E5',
  borderSubtle: 'rgba(255, 255, 255, 0.18)',
  accent: '#FFFFFF',
};

/**
 * Generates a dynamic WebContentsView user stylesheet driven directly by the
 * centralized Kinesis theme variables (`--bg-primary`, `--text-primary`, etc.)
 * so every open web page reflects theme preset switches immediately.
 */
export function buildInjectedThemeCss(theme: ThemeBroadcastPayload = DEFAULT_THEME_BROADCAST): string {
  const isLight = theme.mode === 'light';
  return `
    :root, html, body {
      --bg-primary: ${theme.bgPrimary} !important;
      --bg-elevated: ${theme.bgElevated} !important;
      --bg-surface: ${theme.bgSurface} !important;
      --text-primary: ${theme.textPrimary} !important;
      --text-secondary: ${theme.textSecondary} !important;
      --border-subtle: ${theme.borderSubtle} !important;
      --accent-primary: ${theme.accent} !important;
      color-scheme: ${isLight ? 'light' : 'dark'} !important;
      background-color: var(--bg-primary) !important;
      color: var(--text-primary) !important;
    }
    main, article, section, header, footer, nav, aside,
    [role="main"], [role="dialog"], [role="navigation"] {
      background-color: var(--bg-primary) !important;
    }
    input, textarea, select {
      background-color: var(--bg-surface) !important;
      color: var(--text-primary) !important;
      border-color: var(--border-subtle) !important;
    }
    ::-webkit-scrollbar { width: 7px !important; height: 7px !important; background: var(--bg-primary) !important; }
    ::-webkit-scrollbar-thumb { background: ${isLight ? 'rgba(15,23,42,0.22)' : 'rgba(255,255,255,0.22)'} !important; border-radius: 999px !important; }
  `;
}

export const UNIVERSAL_OLED_PAGE_CSS = buildInjectedThemeCss(DEFAULT_THEME_BROADCAST);

export function buildWhatsAppThemeCss(theme: ThemeBroadcastPayload = DEFAULT_THEME_BROADCAST): string {
  const isLight = theme.mode === 'light';
  return `
    :root, html, body, #app, .app-wrapper-web {
      --bg-primary: ${theme.bgPrimary} !important;
      --text-primary: ${theme.textPrimary} !important;
      color-scheme: ${isLight ? 'light' : 'dark'} !important;
      background-color: ${theme.bgPrimary} !important;
      min-width: 0 !important;
      max-width: 100% !important;
      overflow-x: hidden !important;
      --background-default: ${theme.bgPrimary} !important;
      --background-default-active: ${theme.bgSurface} !important;
      --background-default-hover: ${theme.bgSurface} !important;
      --panel-background: ${theme.bgPrimary} !important;
      --panel-background-colored: ${theme.bgPrimary} !important;
      --panel-background-deeper: ${theme.bgPrimary} !important;
      --panel-header-background: ${theme.bgElevated} !important;
      --compose-panel-background: ${theme.bgElevated} !important;
      --conversation-panel-background: ${theme.bgPrimary} !important;
      --drawer-background: ${theme.bgPrimary} !important;
      --dropdown-background: ${theme.bgSurface} !important;
      --modal-background: ${theme.bgSurface} !important;
      --intro-background: ${theme.bgPrimary} !important;
      --search-container-background: ${theme.bgPrimary} !important;
      --search-input-background: ${theme.bgSurface} !important;
      --rich-text-panel-background: ${theme.bgElevated} !important;
      --incoming-background: ${theme.bgSurface} !important;
      --outgoing-background: ${isLight ? '#E2E8F0' : '#171717'} !important;
      --border-default: ${theme.borderSubtle} !important;
      --border-list: ${theme.borderSubtle} !important;
      --primary: ${theme.textPrimary} !important;
      --primary-strong: ${theme.textPrimary} !important;
      --secondary: ${theme.textSecondary} !important;
    }
    [data-asset-chat-background-dark], [data-asset-chat-background-light] {
      opacity: ${isLight ? '0.08' : '0.04'} !important;
    }
  `;
}

/**
 * Pure non-visual full-width desktop layout containment for the embedded WhatsApp Web view.
 * Keeps the conversation list and active chat pane side-by-side without horizontal scrollbars,
 * and does NOT force dark mode, invert colors, or override WhatsApp Web's native theme.
 */
export function buildWhatsAppLayoutCss(): string {
  return `
    html, body, #app, .app-wrapper-web {
      width: 100% !important;
      height: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      margin: 0 !important;
      overflow-x: hidden !important;
      box-sizing: border-box !important;
    }
    .app-wrapper-web .two, .app-wrapper-web .three {
      width: 100% !important;
      height: 100% !important;
      min-width: 0 !important;
      max-width: none !important;
      margin: 0 !important;
      top: 0 !important;
      box-sizing: border-box !important;
    }
    .app-wrapper-web .two > *, .app-wrapper-web .three > * {
      min-width: 0 !important;
      box-sizing: border-box !important;
    }
  `;
}

export const WHATSAPP_OLED_CSS = buildWhatsAppThemeCss(DEFAULT_THEME_BROADCAST);
