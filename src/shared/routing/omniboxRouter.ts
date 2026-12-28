import {
  BUILTIN_SEARCH_ENGINES,
  DEFAULT_SEARCH_ENGINE_ID,
  buildSearchUrl,
  findProviderById,
  findProviderByKeyword,
  type QueryClassification,
  type SearchEngineProvider,
} from '../search';
import { INTERNAL_ROUTES, INTERNAL_SCHEME, getInternalRoute, isInternalUrl } from '../routes';
import type { Bookmark, HistoryEntry, InternalRoute } from '../types';

export interface OmniboxResolveOptions {
  providers?: SearchEngineProvider[];
  activeEngineId?: string;
  bookmarks?: Bookmark[];
  history?: HistoryEntry[];
  enableHistoryBookmarks?: boolean;
  nowMs?: number;
}

export const LOCAL_DEV_TLDS = new Set([
  'local',
  'localhost',
  'internal',
  'test',
  'lan',
  'home',
  'arpa',
]);

export const RECOGNIZED_PUBLIC_TLDS = new Set([
  // Major generic & developer/tech TLDs
  'com', 'org', 'net', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'name', 'pro',
  'dev', 'app', 'io', 'ai', 'co', 'me', 'tv', 'gg', 'sh', 'fm', 'so', 'to', 'cc',
  'ly', 'is', 'gl', 'vc', 'fyi', 'lol', 'pub', 'guide', 'world', 'life', 'work',
  'domains', 'academy', 'bot', 'exchange',
  'xyz', 'tech', 'cloud', 'tools', 'codes', 'studio', 'design', 'page', 'site',
  'online', 'store', 'shop', 'blog', 'news', 'wiki', 'run', 'build', 'systems',
  'network', 'software', 'engineering', 'digital', 'security', 'space', 'zone',
  'live', 'media', 'health', 'care', 'finance', 'capital', 'ventures', 'agency',
  'works', 'team', 'club', 'social', 'chat', 'link', 'click', 'one', 'top',
  // Common ccTLDs
  'us', 'uk', 'ca', 'au', 'de', 'fr', 'nl', 'ch', 'se', 'no', 'dk', 'fi', 'es',
  'it', 'pt', 'pl', 'eu', 'in', 'jp', 'kr', 'sg', 'nz', 'br', 'mx', 'ar', 'za',
  'ae', 'hk', 'tw', 'id', 'vn', 'th', 'ph', 'my', 'ie', 'at', 'be', 'cz', 'gr',
  'tr', 'il', 'ua', 'ro', 'hu', 'cl', 'pe',
  // Explicitly supported tech TLD (e.g. docs.rs)
  'rs',
]);

/**
 * Code / config file extensions that commonly contain a single dot without whitespace
 * (e.g. `node.js`, `package.json`, `index.tsx`, `main.py`, `readme.md`).
 */
const FILE_EXTENSION_DENYLIST = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'yaml', 'yml', 'toml', 'md',
  'txt', 'csv', 'tsv', 'log', 'env', 'lock', 'css', 'scss', 'html', 'htm', 'xml',
  'svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'xlsx', 'xls', 'zip', 'tar',
  'gz', 'dmg', 'exe', 'py', 'rb', 'go', 'java', 'c', 'cpp', 'h', 'hpp', 'swift',
  'kt', 'sql', 'db', 'sqlite',
]);

export const INTERNAL_ALIAS_MAP: Record<string, InternalRoute> = {
  newtab: 'newtab',
  'new-tab': 'newtab',
  home: 'newtab',
  start: 'newtab',
  settings: 'settings',
  setting: 'settings',
  prefs: 'settings',
  preferences: 'settings',
  version: 'settings',
  bookmarks: 'bookmarks',
  bookmark: 'bookmarks',
  history: 'history',
  downloads: 'downloads',
  download: 'downloads',
  plugins: 'plugins',
  plugin: 'plugins',
  extensions: 'plugins',
  themes: 'plugins',
  privacy: 'privacy',
  'privacy-shield': 'privacy',
  shield: 'privacy',
  adblock: 'privacy',
  docs: 'docs',
  'doc-library': 'docs',
  'document-library': 'docs',
  library: 'docs',
  autofill: 'autofill',
  memory: 'memory',
  'memory-graph': 'memory',
  graph: 'memory',
};

export const EXACT_SITE_ALIASES: Record<string, string> = {
  instagram: 'https://www.instagram.com',
  youtube: 'https://www.youtube.com',
  whatsapp: 'https://web.whatsapp.com',
  github: 'https://github.com',
  gmail: 'https://mail.google.com',
  reddit: 'https://www.reddit.com',
  linkedin: 'https://www.linkedin.com',
  chatgpt: 'https://chatgpt.com',
  claude: 'https://claude.ai',
  netflix: 'https://www.netflix.com',
  spotify: 'https://open.spotify.com',
  discord: 'https://discord.com/app',
  wikipedia: 'https://www.wikipedia.org',
  notion: 'https://www.notion.so',
  figma: 'https://www.figma.com',
  linear: 'https://linear.app',
  twitter: 'https://x.com',
  x: 'https://x.com',
};

const HARD_DISALLOWED_PREFIXES = ['javascript:', 'vbscript:', 'data:', 'blob:'];
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function isValidPort(portStr?: string): boolean {
  if (!portStr) return true;
  if (!/^\d{1,5}$/.test(portStr)) return false;
  const port = Number(portStr);
  return port >= 1 && port <= 65535;
}

export function isValidIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const octet = Number(part);
    return octet >= 0 && octet <= 255;
  });
}

export function isValidDnsLabels(host: string): boolean {
  const labels = host.split('.');
  if (labels.length === 0) return false;
  if (labels.every((l) => /^\d+$/.test(l))) return false;
  return labels.every((l) => DNS_LABEL_RE.test(l));
}

function matchInternalAliasScheme(lowerInput: string): InternalRoute | null {
  for (const prefix of ['about://', 'about:', 'chrome://', 'edge://'] as const) {
    if (!lowerInput.startsWith(prefix)) continue;
    const slug = lowerInput.slice(prefix.length).split(/[/?#]/)[0] ?? '';
    if (!slug) return 'newtab';
    return INTERNAL_ALIAS_MAP[slug] ?? 'newtab';
  }
  return null;
}

function isSearchResultUrl(rawUrl: string, providers: SearchEngineProvider[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const candidateOriginPath = `${parsed.hostname.toLowerCase()}${parsed.pathname.toLowerCase()}`;
  for (const p of providers) {
    try {
      const tpl = new URL(p.urlTemplate.replaceAll('%s', 'test'));
      const tplOriginPath = `${tpl.hostname.toLowerCase()}${tpl.pathname.toLowerCase()}`;
      if (candidateOriginPath === tplOriginPath) {
        for (const [key] of tpl.searchParams) {
          if (parsed.searchParams.has(key)) return true;
        }
      }
    } catch {
      // ignore malformed custom URL template
    }
  }
  return false;
}

function computeHistoryFrecency(entry: HistoryEntry, nowMs: number): number {
  const visits = Math.max(1, entry.visitCount || 1);
  const frequencyBonus = Math.min(300, visits * 24);
  const ageHours = Math.max(0, (nowMs - entry.visitedAt) / 3_600_000);
  const recencyBonus =
    ageHours < 4 ? 260 : ageHours < 24 ? 190 : ageHours < 168 ? 130 : ageHours < 720 ? 70 : 25;
  return frequencyBonus + recencyBonus;
}

function matchBookmarkOrHistory(
  lowerInput: string,
  providers: SearchEngineProvider[],
  bookmarks: Bookmark[],
  history: HistoryEntry[],
  nowMs: number
): { url: string; label: string } | null {
  if (!lowerInput || lowerInput.startsWith('!')) return null;

  const isSingleToken = !/\s/.test(lowerInput);
  const slashIdx = lowerInput.indexOf('/');
  const queryHostPart = slashIdx === -1 ? lowerInput : lowerInput.slice(0, slashIdx);
  const querySuffix = slashIdx === -1 ? '' : lowerInput.slice(slashIdx);

  let bestScore = -1;
  let bestHit: { url: string; label: string } | null = null;

  const consider = (rawUrl: string, title: string, baseFrecency: number) => {
    if (!rawUrl || isInternalUrl(rawUrl) || isSearchResultUrl(rawUrl, providers)) return;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') {
      return;
    }

    const host = parsed.hostname.toLowerCase();
    const bareHost = host.replace(/^www\./, '');
    const pathLower = `${parsed.pathname.toLowerCase()}${parsed.search.toLowerCase()}`;
    const fullLower = `${bareHost}${pathLower === '/' ? '' : pathLower}`;
    const titleLower = title.trim().toLowerCase();

    let matchScore = 0;

    if (isSingleToken && bareHost) {
      if (querySuffix) {
        // Explicit path/query must match or prefix the stored full host+path
        if (fullLower === lowerInput) {
          matchScore = 1100;
        } else if (fullLower.startsWith(lowerInput) && queryHostPart === bareHost) {
          matchScore = 880;
        }
      } else {
        if (bareHost === lowerInput || host === lowerInput) {
          matchScore = 1000;
        } else if (
          lowerInput.length >= 3 &&
          (bareHost.startsWith(`${lowerInput}.`) || bareHost.startsWith(lowerInput))
        ) {
          matchScore = 760;
        }
      }
    } else if (lowerInput.length >= 3 && titleLower === lowerInput && baseFrecency >= 350) {
      matchScore = 720;
    }

    if (matchScore === 0) return;

    const totalScore = matchScore + baseFrecency;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestHit = { url: parsed.toString(), label: title.trim() || host };
    }
  };

  for (const bm of bookmarks) {
    consider(bm.url, bm.title, 420);
  }
  for (const h of history) {
    consider(h.url, h.title, computeHistoryFrecency(h, nowMs));
  }

  return bestHit;
}

function normalizeResolveArgs(
  optionsOrProviders?: SearchEngineProvider[] | OmniboxResolveOptions,
  activeEngineId?: string
): Required<OmniboxResolveOptions> {
  if (Array.isArray(optionsOrProviders)) {
    return {
      providers: optionsOrProviders,
      activeEngineId: activeEngineId ?? DEFAULT_SEARCH_ENGINE_ID,
      bookmarks: [],
      history: [],
      enableHistoryBookmarks: true,
      nowMs: Date.now(),
    };
  }
  return {
    providers: optionsOrProviders?.providers ?? BUILTIN_SEARCH_ENGINES,
    activeEngineId: optionsOrProviders?.activeEngineId ?? activeEngineId ?? DEFAULT_SEARCH_ENGINE_ID,
    bookmarks: optionsOrProviders?.bookmarks ?? [],
    history: optionsOrProviders?.history ?? [],
    enableHistoryBookmarks: optionsOrProviders?.enableHistoryBookmarks ?? true,
    nowMs: optionsOrProviders?.nowMs ?? Date.now(),
  };
}

/**
 * Canonical Omnibox Smart Routing & Direct Navigation classifier.
 * Input is trimmed & lowercased and evaluated strictly in order before falling back to search:
 *  1. Explicit schemes (`kinesis://`, `chrome://`, `about://`, `file://`, `http://`, `https://`)
 *  2. Local endpoints & IPs (`localhost`, `127.0.0.1`, IPv4, bracketed IPv6, `:port`, or any `host:port`) -> `http://`
 *  3. Predefined local app shortcuts & exact site aliases
 *  4. Bookmarks & browsing history (exact/prefix hostnames & top frecency hits, if enabled)
 *  5. Bare hostnames/domains with recognized TLDs (DNS label validation, exclude pure numbers, `.local` -> `http://`, else `https://`)
 *  6. Fallback -> `!bang` search shortcuts or default SearchEngineProvider
 */
export function classifyOmniboxInput(
  rawInput: string,
  optionsOrProviders: SearchEngineProvider[] | OmniboxResolveOptions = BUILTIN_SEARCH_ENGINES,
  activeEngineId: string = DEFAULT_SEARCH_ENGINE_ID
): QueryClassification {
  const opts = normalizeResolveArgs(optionsOrProviders, activeEngineId);
  const input = rawInput.trim();
  const activeProvider = findProviderById(opts.providers, opts.activeEngineId);

  if (!input) {
    return {
      kind: 'internal',
      subKind: 'kinesis',
      route: 'newtab',
      resolvedUrl: INTERNAL_ROUTES.newtab.url,
      label: INTERNAL_ROUTES.newtab.title,
    };
  }

  const lower = input.toLowerCase();

  // 1. Explicit schemes: kinesis://, chrome://, about://, file://, http://, https://
  if (lower.startsWith(INTERNAL_SCHEME)) {
    const route = getInternalRoute(lower) ?? 'newtab';
    return {
      kind: 'internal',
      subKind: 'kinesis',
      route,
      resolvedUrl: INTERNAL_ROUTES[route].url,
      label: INTERNAL_ROUTES[route].title,
    };
  }

  if (lower === 'about:blank') {
    return {
      kind: 'url',
      subKind: 'explicit-url',
      resolvedUrl: 'about:blank',
      label: 'Blank page',
    };
  }

  const schemeAliasRoute = matchInternalAliasScheme(lower);
  if (schemeAliasRoute) {
    return {
      kind: 'internal',
      subKind: 'alias',
      route: schemeAliasRoute,
      resolvedUrl: INTERNAL_ROUTES[schemeAliasRoute].url,
      label: `${INTERNAL_ROUTES[schemeAliasRoute].title} (${lower.split(':')[0]}://)`,
    };
  }

  // Reject dangerous active-content schemes early (never execute directly)
  if (HARD_DISALLOWED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return {
      kind: 'search',
      provider: activeProvider,
      query: input,
      resolvedUrl: buildSearchUrl(activeProvider, input),
      label: `Search ${activeProvider.name}`,
    };
  }

  if (/^(?:https?|file):\/\//i.test(lower)) {
    try {
      const parsed = new URL(input);
      if (
        parsed.protocol === 'file:' ||
        ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname))
      ) {
        return {
          kind: 'url',
          subKind: 'explicit-url',
          resolvedUrl: parsed.toString(),
          label:
            parsed.protocol === 'file:'
              ? 'Open local file'
              : `Navigate to ${parsed.hostname}`,
        };
      }
    } catch {
      // fall through
    }
  }

  // 2. Local endpoints & IPs (localhost, 127.0.0.1, IPv4, bracketed IPv6, :port, or any host:port)
  if (!/\s/.test(lower)) {
    if (lower === '::1') {
      return {
        kind: 'url',
        subKind: 'local-dev',
        resolvedUrl: 'http://[::1]',
        label: 'Local dev ([::1])',
      };
    }

    const portOnlyMatch = input.match(/^:(\d{1,5})([/?#].*)?$/);
    if (portOnlyMatch && isValidPort(portOnlyMatch[1])) {
      return {
        kind: 'url',
        subKind: 'local-dev',
        resolvedUrl: `http://localhost:${portOnlyMatch[1]}${portOnlyMatch[2] ?? ''}`,
        label: `Local dev :${portOnlyMatch[1]}`,
      };
    }

    const localCandidateMatch = input.match(/^(\[::1\]|[a-z0-9.-]+)(?::(\d{1,5}))?([/?#].*)?$/i);
    if (localCandidateMatch && isValidPort(localCandidateMatch[2])) {
      const rawHost = localCandidateMatch[1].toLowerCase();
      const host = rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
      const hasPort = Boolean(localCandidateMatch[2]);
      const port = hasPort ? `:${localCandidateMatch[2]}` : '';
      const suffix = localCandidateMatch[3] ?? '';

      const isBracketedV6 = host === '[::1]';
      const isIpv4 = isValidIpv4(host);
      const isLocalhost = host === 'localhost' || host.endsWith('.localhost');
      const isValidHostPort =
        hasPort && (isBracketedV6 || isIpv4 || isLocalhost || isValidDnsLabels(host));

      if (isBracketedV6 || isIpv4 || isLocalhost || isValidHostPort) {
        return {
          kind: 'url',
          subKind: 'local-dev',
          resolvedUrl: `http://${host}${port}${suffix}`,
          label: `Local endpoint (${host}${port})`,
        };
      }
    }
  }

  // 3. Predefined local app shortcuts & exact app aliases
  if (Object.prototype.hasOwnProperty.call(EXACT_SITE_ALIASES, lower)) {
    const aliasTarget = EXACT_SITE_ALIASES[lower];
    return {
      kind: 'url',
      subKind: 'exact-alias',
      resolvedUrl: aliasTarget,
      label: `Open ${lower} (${aliasTarget})`,
    };
  }

  const shortcutMatch = lower.match(/^(?:@|\/|app:|kinesis\/)([a-z0-9-]+)\/?$/);
  if (shortcutMatch && INTERNAL_ALIAS_MAP[shortcutMatch[1]]) {
    const route = INTERNAL_ALIAS_MAP[shortcutMatch[1]];
    return {
      kind: 'internal',
      subKind: 'shortcut',
      shortcut: input,
      route,
      resolvedUrl: INTERNAL_ROUTES[route].url,
      label: `Shortcut → ${INTERNAL_ROUTES[route].title}`,
    };
  }

  // 4. Bookmarks & browsing history (if enabled) -> exact/prefix hostnames & top frecency hits
  if (opts.enableHistoryBookmarks && (opts.bookmarks.length > 0 || opts.history.length > 0)) {
    const matched = matchBookmarkOrHistory(
      lower,
      opts.providers,
      opts.bookmarks,
      opts.history,
      opts.nowMs
    );
    if (matched) {
      return {
        kind: 'url',
        subKind: 'bookmark-history',
        resolvedUrl: matched.url,
        label: `Bookmark/History → ${matched.label}`,
      };
    }
  }

  // 5. Bare hostnames/domains with recognized TLDs (.com, .dev, .org, .local, etc.)
  if (!/\s/.test(lower)) {
    const domainMatch = input.match(/^([a-z0-9.-]+)([/?#].*)?$/i);
    if (domainMatch) {
      const rawHost = domainMatch[1].toLowerCase();
      const host = rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
      const suffix = domainMatch[2] ?? '';
      const labels = host.split('.');
      const lastLabel = labels[labels.length - 1] ?? '';

      if (labels.length >= 2 && isValidDnsLabels(host) && !/^\d+$/.test(lastLabel)) {
        if (LOCAL_DEV_TLDS.has(lastLabel)) {
          return {
            kind: 'url',
            subKind: 'local-dev',
            resolvedUrl: `http://${host}${suffix}`,
            label: `Local network (${host})`,
          };
        }

        const hasPath = Boolean(suffix);
        const isDeniedExtension = FILE_EXTENSION_DENYLIST.has(lastLabel) && !hasPath;
        if (!isDeniedExtension && RECOGNIZED_PUBLIC_TLDS.has(lastLabel)) {
          return {
            kind: 'url',
            subKind: 'recognized-domain',
            resolvedUrl: `https://${host}${suffix}`,
            label: `Navigate to ${host}`,
          };
        }
      }
    }
  }

  // 6. Keyword / !bang search shortcuts, then default SearchEngineProvider fallback
  const bangMatch = input.match(/^!([a-z0-9-_]+)\s+(.+)$/i);
  if (bangMatch) {
    const provider = findProviderByKeyword(opts.providers, bangMatch[1]);
    if (provider) {
      const query = bangMatch[2].trim();
      return {
        kind: 'bang-search',
        provider,
        query,
        resolvedUrl: buildSearchUrl(provider, query),
        label: `Search ${provider.name} (!${provider.keyword})`,
      };
    }
  }

  return {
    kind: 'search',
    provider: activeProvider,
    query: input,
    resolvedUrl: buildSearchUrl(activeProvider, input),
    label: `Search ${activeProvider.name}`,
  };
}

/**
 * Single canonical target resolver used across all Omnibox / address-bar / IPC
 * submission entry points before falling back to any search engine.
 */
export function resolveOmniboxTarget(
  rawInput: string,
  optionsOrProviders: SearchEngineProvider[] | OmniboxResolveOptions = BUILTIN_SEARCH_ENGINES,
  activeEngineId: string = DEFAULT_SEARCH_ENGINE_ID
): string {
  return classifyOmniboxInput(rawInput, optionsOrProviders, activeEngineId).resolvedUrl;
}
