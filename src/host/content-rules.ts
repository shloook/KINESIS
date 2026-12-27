import type { BlockCategory } from '@shared/types';
import { BUILTIN_DOMAIN_RULES, compileCustomRule } from '@core/privacy/filterLists';

export interface WebKitContentRule {
  trigger: {
    'url-filter': string;
    'resource-type'?: string[];
    'unless-top-url'?: string[];
    'if-domain'?: string[];
  };
  action: {
    type: 'block' | 'ignore-previous-rules';
  };
}

export interface ContentRuleExportConfig {
  enabled: boolean;
  blockAds: boolean;
  blockTrackers: boolean;
  blockTelemetry: boolean;
  fingerprintProtection: boolean;
  allowlist: string[];
  customBlockRules: string[];
}

const TRACKER_EXTRAS = [
  'trackersimulator.org',
  'eviltracker.net',
  'do-not-tracker.org',
  'anon-stats.eff.org',
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isCategoryActive(cat: BlockCategory, cfg: ContentRuleExportConfig): boolean {
  if (cat === 'ad') return cfg.blockAds;
  if (cat === 'tracker') return cfg.blockTrackers;
  if (cat === 'telemetry') return cfg.blockTelemetry;
  if (cat === 'fingerprint') return cfg.fingerprintProtection;
  return true;
}

/**
 * Compiles Kinesis's active Shield filter policy into native Safari / WebKit
 * `WKContentRuleList` JSON rules executed inside WebKit's C++ network stack.
 */
export function buildWebKitContentRules(cfg: ContentRuleExportConfig): WebKitContentRule[] {
  if (!cfg.enabled) return [];

  const unlessTop = cfg.allowlist
    .map((d) => d.trim().toLowerCase().replace(/^www\./, ''))
    .filter(Boolean)
    .map((d) => `^https?://([^/]+\\.)?${escapeRegex(d)}[:/]`);

  const rules: WebKitContentRule[] = [];
  const seen = new Set<string>();

  const pushBlock = (urlFilter: string) => {
    if (seen.has(urlFilter)) return;
    seen.add(urlFilter);
    rules.push({
      trigger: {
        'url-filter': urlFilter,
        'resource-type': ['script', 'image', 'style-sheet', 'raw', 'font', 'svg-document', 'media', 'document'],
        ...(unlessTop.length > 0 ? { 'unless-top-url': unlessTop } : {}),
      },
      action: { type: 'block' },
    });
  };

  for (const set of BUILTIN_DOMAIN_RULES) {
    if (!isCategoryActive(set.category, cfg)) continue;
    for (const domain of set.domains) {
      pushBlock(`^https?://([^/]+\\.)?${escapeRegex(domain)}[:/]`);
    }
  }

  if (cfg.blockTrackers) {
    for (const domain of TRACKER_EXTRAS) {
      pushBlock(`^https?://([^/]+\\.)?${escapeRegex(domain)}[:/]`);
    }
    for (const pathRule of ['/gtag/js', '/gtm\\.js', '/analytics\\.js', '/fbevents\\.js', '/collect\\?v=2', '/__utm\\.gif']) {
      pushBlock(pathRule);
    }
  }

  if (cfg.blockAds) {
    for (const pathRule of [
      '/pagead',
      '/adserver',
      '/adservice',
      '/prebid',
      '/gpt\\.js',
      '/adsbygoogle\\.js',
      '/api/stats/ads',
      '/get_midroll_info',
      '/ptracking',
      '/youtubei/v1/player/ad_break',
    ]) {
      pushBlock(pathRule);
    }
  }

  if (cfg.blockTelemetry) {
    for (const pathRule of ['/telemetry', '/metrics/collect', '/events/track', '/diagnostics/ingest']) {
      pushBlock(pathRule);
    }
  }

  if (cfg.fingerprintProtection) {
    for (const pathRule of ['/fingerprint\\.min\\.js', '/fingerprint2\\.min\\.js', '/fp\\.min\\.js', '/canvas-fp', '/device-fingerprint', '/botd\\.js']) {
      pushBlock(pathRule);
    }
  }

  const allowRules: WebKitContentRule[] = [];
  for (const raw of cfg.customBlockRules) {
    const compiled = compileCustomRule(raw);
    if (!compiled) continue;
    const filter = compiled.hostSuffix
      ? `^https?://([^/]+\\.)?${escapeRegex(compiled.hostSuffix)}[:/]`
      : compiled.substring
        ? escapeRegex(compiled.substring)
        : null;
    if (!filter) continue;
    if (compiled.isAllow) {
      allowRules.push({
        trigger: { 'url-filter': filter },
        action: { type: 'ignore-previous-rules' },
      });
    } else {
      pushBlock(filter);
    }
  }

  // `ignore-previous-rules` overrides prior blocks in WebKit Content Rule Lists.
  return [...rules, ...allowRules];
}

export interface NativeBlockMatcher {
  enabled: boolean;
  allowlist: string[];
  domains: Array<{ host: string; category: BlockCategory }>;
  paths: Array<{ needle: string; category: BlockCategory }>;
  allowSubstrings: string[];
  blockSubstrings: string[];
}

export function buildNativeBlockMatcher(cfg: ContentRuleExportConfig): NativeBlockMatcher {
  if (!cfg.enabled) {
    return {
      enabled: false,
      allowlist: [],
      domains: [],
      paths: [],
      allowSubstrings: [],
      blockSubstrings: [],
    };
  }

  const domains: Array<{ host: string; category: BlockCategory }> = [];
  const seenHosts = new Set<string>();
  const addDomain = (host: string, category: BlockCategory) => {
    const h = host.trim().toLowerCase().replace(/^\.+/, '');
    if (!h || seenHosts.has(h)) return;
    seenHosts.add(h);
    domains.push({ host: h, category });
  };

  for (const set of BUILTIN_DOMAIN_RULES) {
    if (!isCategoryActive(set.category, cfg)) continue;
    for (const d of set.domains) addDomain(d, set.category);
  }
  if (cfg.blockTrackers) {
    for (const d of TRACKER_EXTRAS) addDomain(d, 'tracker');
  }

  const allowSubstrings: string[] = [];
  const blockSubstrings: string[] = [];
  for (const raw of cfg.customBlockRules) {
    const compiled = compileCustomRule(raw);
    if (!compiled) continue;
    if (compiled.isAllow) {
      if (compiled.hostSuffix) allowSubstrings.push(compiled.hostSuffix.toLowerCase());
      else if (compiled.substring) allowSubstrings.push(compiled.substring.toLowerCase());
    } else if (compiled.hostSuffix) {
      addDomain(compiled.hostSuffix, 'custom');
    } else if (compiled.substring) {
      blockSubstrings.push(compiled.substring.toLowerCase());
    }
  }

  const paths: Array<{ needle: string; category: BlockCategory }> = [];
  if (cfg.blockTrackers) {
    for (const needle of ['/gtag/js', '/gtm.js', '/analytics.js', '/fbevents.js', '/collect?v=2', '/__utm.gif']) {
      paths.push({ needle, category: 'tracker' });
    }
  }
  if (cfg.blockAds) {
    for (const needle of [
      '/pagead',
      '/adserver',
      '/adservice',
      '/prebid',
      '/gpt.js',
      '/adsbygoogle.js',
      '/api/stats/ads',
      '/get_midroll_info',
      '/ptracking',
      '/youtubei/v1/player/ad_break',
    ]) {
      paths.push({ needle, category: 'ad' });
    }
  }
  if (cfg.blockTelemetry) {
    for (const needle of ['/telemetry', '/metrics/collect', '/events/track', '/diagnostics/ingest']) {
      paths.push({ needle, category: 'telemetry' });
    }
  }
  if (cfg.fingerprintProtection) {
    for (const needle of ['/fingerprint.min.js', '/fingerprint2.min.js', '/fp.min.js', '/canvas-fp', '/device-fingerprint', '/botd.js']) {
      paths.push({ needle, category: 'fingerprint' });
    }
  }

  return {
    enabled: true,
    allowlist: cfg.allowlist.map((d) => d.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean),
    domains,
    paths,
    allowSubstrings,
    blockSubstrings,
  };
}

/**
 * Generates a lightweight MAIN-world subresource probe script injected alongside
 * `WKContentRuleList`. Because WebKit enforces content rules silently in C++ without
 * calling `WKNavigationDelegate` for subresources, this probe reports attempted
 * requests matching the active Shield policy back to the daemon so real blocked
 * counts and Time-Travel `network.blocked` events stay accurate.
 */
export function buildSubresourceShieldProbeScript(cfg: ContentRuleExportConfig): string {
  const matcher = buildNativeBlockMatcher(cfg);
  if (!matcher.enabled) return '';

  return `(() => {
  if (window.__KINESIS_SHIELD_PROBE__) return;
  window.__KINESIS_SHIELD_PROBE__ = true;
  const allowlist = ${JSON.stringify(matcher.allowlist)};
  const pageHost = String(location.hostname || '').toLowerCase();
  if (allowlist.some((d) => pageHost === d || pageHost.endsWith('.' + d))) return;

  const domains = ${JSON.stringify(matcher.domains)};
  const paths = ${JSON.stringify(matcher.paths)};
  const recent = new Map();

  const matchBlocked = (rawUrl) => {
    try {
      const u = new URL(String(rawUrl), location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      const h = u.hostname.toLowerCase();
      if (allowlist.some((d) => h === d || h.endsWith('.' + d))) return null;
      for (let i = 0; i < domains.length; i++) {
        const entry = domains[i];
        if (h === entry.host || h.endsWith('.' + entry.host)) {
          return { url: u.href, category: entry.category, rule: '||' + entry.host + '^' };
        }
      }
      const lower = (u.pathname + u.search).toLowerCase();
      for (let i = 0; i < paths.length; i++) {
        const p = paths[i];
        if (lower.includes(p.needle)) {
          return { url: u.href, category: p.category, rule: p.needle };
        }
      }
    } catch {}
    return null;
  };

  const report = (rawUrl, resourceType) => {
    const hit = matchBlocked(rawUrl);
    if (!hit) return;
    const now = Date.now();
    const prev = recent.get(hit.url) || 0;
    if (now - prev < 1000) return;
    if (recent.size > 200) recent.clear();
    recent.set(hit.url, now);
    try {
      window.postMessage({
        __kinesis_shield__: 'blocked',
        url: hit.url,
        resourceType: resourceType || 'subresource',
        category: hit.category,
        rule: hit.rule,
      }, '*');
    } catch {}
  };

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        const u = typeof input === 'string' ? input : (input && input.url) || '';
        if (u) report(u, 'fetch');
      } catch {}
      return origFetch.call(this, input, init);
    };
  }

  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype.open) {
    const origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try { if (url) report(url, 'xhr'); } catch {}
      return origOpen.apply(this, arguments);
    };
  }

  window.addEventListener('error', (ev) => {
    try {
      const el = ev && ev.target;
      if (!el || el === window) return;
      const raw = el.src || el.href;
      if (raw) {
        const tag = String(el.tagName || 'subresource').toLowerCase();
        report(raw, tag);
      }
    } catch {}
  }, true);
})();`;
}
