import type { InternalRoute } from './types';

export const INTERNAL_SCHEME = 'kinesis://';

export const INTERNAL_ROUTES: Record<InternalRoute, { title: string; subtitle: string; url: string }> = {
  newtab: { title: 'New Tab', subtitle: 'Start page', url: 'kinesis://newtab' },
  docs: { title: 'Document Library', subtitle: 'Offline PDF & Excel viewers', url: 'kinesis://docs' },
  autofill: { title: 'Smart Autofill', subtitle: 'Encrypted local profiles', url: 'kinesis://autofill' },
  memory: { title: 'Memory Graph', subtitle: 'Local neural context & mind-map', url: 'kinesis://memory' },
  bookmarks: { title: 'Bookmarks', subtitle: 'Saved links & collections', url: 'kinesis://bookmarks' },
  history: { title: 'History', subtitle: 'Visited pages', url: 'kinesis://history' },
  downloads: { title: 'Downloads', subtitle: 'Local download history & files', url: 'kinesis://downloads' },
  plugins: { title: 'Plugins & Themes', subtitle: 'Developer & Community Hub', url: 'kinesis://plugins' },
  privacy: { title: 'Privacy Shield', subtitle: 'Blockers & anti-fingerprinting', url: 'kinesis://privacy' },
  settings: { title: 'Settings', subtitle: 'Preferences, search & workspaces', url: 'kinesis://settings' },
};

export const DISALLOWED_SCHEMES = [
  'javascript:',
  'vbscript:',
  'data:',
  'blob:',
  'chrome:',
  'chrome-extension:',
];

export function isInternalUrl(url: string): boolean {
  return url.toLowerCase().startsWith(INTERNAL_SCHEME);
}

export function getInternalRoute(url: string): InternalRoute | null {
  if (!isInternalUrl(url)) return null;
  const raw = url.slice(INTERNAL_SCHEME.length).split(/[/?#]/)[0]?.toLowerCase();
  if (raw && raw in INTERNAL_ROUTES) {
    return raw as InternalRoute;
  }
  return 'newtab';
}

export function getInternalTitle(url: string): string {
  const route = getInternalRoute(url);
  return route ? INTERNAL_ROUTES[route].title : 'New Tab';
}
