import {
  BUILTIN_SEARCH_ENGINES,
  DEFAULT_SEARCH_ENGINE_ID,
  type SearchEngineProvider,
} from './search';
import {
  DISALLOWED_SCHEMES,
  INTERNAL_ROUTES,
  INTERNAL_SCHEME,
  getInternalRoute,
  getInternalTitle,
  isInternalUrl,
} from './routes';
import { resolveOmniboxTarget, type OmniboxResolveOptions } from './routing/omniboxRouter';

export {
  DISALLOWED_SCHEMES,
  INTERNAL_ROUTES,
  INTERNAL_SCHEME,
  getInternalRoute,
  getInternalTitle,
  isInternalUrl,
};

const CHROMIUM_PDF_VIEWER_PREFIX = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai';

/**
 * Detects PDF document URLs and Chromium's built-in PDF viewer extension so
 * custom stylesheets, dark overrides, and plugin scripts are bypassed cleanly.
 */
export function isPdfUrl(url: string): boolean {
  const raw = url.trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith(CHROMIUM_PDF_VIEWER_PREFIX)) return true;
  if (raw.startsWith('data:application/pdf')) return true;
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    if (pathname.endsWith('.pdf')) return true;
    if (/\/pdf\/[^/]+$/i.test(pathname)) return true;
    if (parsed.search.toLowerCase().includes('.pdf')) return true;
  } catch {
    const base = raw.split(/[?#]/)[0] ?? '';
    if (base.endsWith('.pdf')) return true;
  }
  return false;
}

export function isSafeNavigableUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed === 'about:blank') return true;
  if (isInternalUrl(trimmed)) return true;
  if (DISALLOWED_SCHEMES.some((s) => trimmed.startsWith(s))) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

export function resolveOmniboxInput(
  rawInput: string,
  searchEngineId: string = DEFAULT_SEARCH_ENGINE_ID,
  providers: SearchEngineProvider[] = BUILTIN_SEARCH_ENGINES,
  extra?: Omit<OmniboxResolveOptions, 'providers' | 'activeEngineId'>
): string {
  return resolveOmniboxTarget(rawInput, {
    providers,
    activeEngineId: searchEngineId,
    ...extra,
  });
}

export function extractHost(url: string): string {
  if (isInternalUrl(url)) return 'kinesis';
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function formatDisplayUrl(url: string): string {
  if (!url || url === INTERNAL_ROUTES.newtab.url) return '';
  if (isInternalUrl(url)) return url;
  return url;
}

export function isSecureUrl(url: string): 'internal' | 'secure' | 'insecure' | 'neutral' {
  if (isInternalUrl(url)) return 'internal';
  if (url.startsWith('https://')) return 'secure';
  if (url.startsWith('http://')) {
    const host = extractHost(url);
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '[::1]' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local')
    ) {
      return 'secure';
    }
    return 'insecure';
  }
  return 'neutral';
}
