import type { InternalRoute } from './types';

export interface SearchEngineProvider {
  id: string;
  name: string;
  keyword: string; // normalized bang/keyword without leading "!" (e.g. "g", "ddg", "sp")
  urlTemplate: string; // must contain %s placeholder
  suggestUrl?: string;
  description: string;
  badgeColor: string;
  shortCode: string;
  builtin: boolean;
}

export interface CustomSearchEngineInput {
  name: string;
  keyword: string;
  urlTemplate: string;
  suggestUrl?: string;
  description?: string;
  badgeColor?: string;
}

export interface SearchEngineValidationResult {
  valid: boolean;
  errors: Partial<Record<'name' | 'keyword' | 'urlTemplate' | 'suggestUrl', string>>;
  normalized?: Omit<SearchEngineProvider, 'id' | 'builtin'>;
}

export const BUILTIN_SEARCH_ENGINES: SearchEngineProvider[] = [
  {
    id: 'google',
    name: 'Google',
    keyword: 'g',
    urlTemplate: 'https://www.google.com/search?q=%s',
    suggestUrl: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s',
    description: 'Comprehensive web indexing and technical documentation results.',
    badgeColor: '#e5a14b',
    shortCode: 'G',
    builtin: true,
  },
  {
    id: 'bing',
    name: 'Bing',
    keyword: 'b',
    urlTemplate: 'https://www.bing.com/search?q=%s',
    suggestUrl: 'https://api.bing.com/osjson.aspx?query=%s',
    description: 'Microsoft web search with developer & visual previews.',
    badgeColor: '#0ea5e9',
    shortCode: 'B',
    builtin: true,
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    keyword: 'ddg',
    urlTemplate: 'https://duckduckgo.com/?q=%s',
    suggestUrl: 'https://duckduckgo.com/ac/?q=%s&type=list',
    description: 'Privacy-first search with no profiling or tracking history.',
    badgeColor: '#f97316',
    shortCode: 'D',
    builtin: true,
  },
  {
    id: 'brave',
    name: 'Brave Search',
    keyword: 'brave',
    urlTemplate: 'https://search.brave.com/search?q=%s',
    suggestUrl: 'https://search.brave.com/api/suggest?q=%s',
    description: 'Independent search index built for transparency and speed.',
    badgeColor: '#fb7185',
    shortCode: 'BR',
    builtin: true,
  },
  {
    id: 'ecosia',
    name: 'Ecosia',
    keyword: 'ec',
    urlTemplate: 'https://www.ecosia.org/search?q=%s',
    description: 'Privacy-respecting search funding reforestation initiatives.',
    badgeColor: '#14b8a6',
    shortCode: 'EC',
    builtin: true,
  },
  {
    id: 'startpage',
    name: 'Startpage',
    keyword: 'sp',
    urlTemplate: 'https://www.startpage.com/sp/search?query=%s',
    description: 'Private proxy search delivering unprofiled web results.',
    badgeColor: '#38bdf8',
    shortCode: 'SP',
    builtin: true,
  },
];

export const DEFAULT_SEARCH_ENGINE_ID = 'google';

export const ENGINE_BADGE_COLORS = [
  '#e5a14b',
  '#14b8a6',
  '#0ea5e9',
  '#38bdf8',
  '#f97316',
  '#fb7185',
  '#eab308',
  '#22c55e',
];

export function normalizeKeyword(raw: string): string {
  return raw.trim().replace(/^!+/, '').toLowerCase().replace(/[^a-z0-9-_]/g, '');
}

export function isValidHttpTemplate(template: string): boolean {
  const trimmed = template.trim();
  if (!trimmed.includes('%s')) return false;
  try {
    const sample = trimmed.replaceAll('%s', 'kinesis');
    const parsed = new URL(sample);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateSearchEngineInput(
  input: CustomSearchEngineInput,
  existingProviders: SearchEngineProvider[],
  ignoreId?: string
): SearchEngineValidationResult {
  const errors: SearchEngineValidationResult['errors'] = {};

  const name = input.name.trim();
  if (!name) {
    errors.name = 'Provider name is required.';
  } else if (name.length > 40) {
    errors.name = 'Name must be 40 characters or fewer.';
  }

  const keyword = normalizeKeyword(input.keyword);
  if (!keyword) {
    errors.keyword = 'Keyword shortcut is required (letters, numbers, -, _).';
  } else if (keyword.length > 16) {
    errors.keyword = 'Keyword must be 16 characters or fewer.';
  } else if (
    existingProviders.some(
      (p) => p.id !== ignoreId && normalizeKeyword(p.keyword) === keyword
    )
  ) {
    errors.keyword = `Shortcut "!${keyword}" is already used by another provider.`;
  }

  const urlTemplate = input.urlTemplate.trim();
  if (!urlTemplate) {
    errors.urlTemplate = 'Search URL template is required.';
  } else if (!urlTemplate.includes('%s')) {
    errors.urlTemplate = 'URL template must include the %s query placeholder.';
  } else if (!isValidHttpTemplate(urlTemplate)) {
    errors.urlTemplate = 'Enter a valid http:// or https:// URL template.';
  }

  const suggestUrl = input.suggestUrl?.trim() || undefined;
  if (suggestUrl && !isValidHttpTemplate(suggestUrl)) {
    errors.suggestUrl = 'Suggest URL must be a valid http(s) URL containing %s.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  const shortCode = name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || keyword.slice(0, 2).toUpperCase();

  return {
    valid: true,
    errors: {},
    normalized: {
      name,
      keyword,
      urlTemplate,
      suggestUrl,
      description: input.description?.trim() || `Custom search provider (!${keyword}).`,
      badgeColor: input.badgeColor || '#14b8a6',
      shortCode,
    },
  };
}

export function buildSearchUrl(provider: SearchEngineProvider, query: string): string {
  return provider.urlTemplate.replaceAll('%s', encodeURIComponent(query));
}

export function previewSearchUrl(urlTemplate: string, sampleQuery = 'chromium cef browser'): string {
  if (!urlTemplate.includes('%s')) return urlTemplate;
  return urlTemplate.replaceAll('%s', encodeURIComponent(sampleQuery));
}

export type UrlRouteSubKind =
  | 'explicit-url'
  | 'local-dev'
  | 'recognized-domain'
  | 'exact-alias'
  | 'bookmark-history';
export type InternalRouteSubKind = 'kinesis' | 'alias' | 'shortcut';

export type QueryClassification =
  | {
      kind: 'internal';
      route: InternalRoute;
      resolvedUrl: string;
      label: string;
      subKind?: InternalRouteSubKind;
      shortcut?: string;
    }
  | {
      kind: 'url';
      resolvedUrl: string;
      label: string;
      subKind?: UrlRouteSubKind;
    }
  | { kind: 'bang-search'; provider: SearchEngineProvider; query: string; resolvedUrl: string; label: string }
  | { kind: 'search'; provider: SearchEngineProvider; query: string; resolvedUrl: string; label: string };

export function findProviderById(
  providers: SearchEngineProvider[],
  id: string | undefined
): SearchEngineProvider {
  return (
    providers.find((p) => p.id === id) ??
    providers.find((p) => p.id === DEFAULT_SEARCH_ENGINE_ID) ??
    providers[0] ??
    BUILTIN_SEARCH_ENGINES[0]
  );
}

export function findProviderByKeyword(
  providers: SearchEngineProvider[],
  keyword: string
): SearchEngineProvider | undefined {
  const norm = normalizeKeyword(keyword);
  if (!norm) return undefined;
  return providers.find((p) => normalizeKeyword(p.keyword) === norm);
}
