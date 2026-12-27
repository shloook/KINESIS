import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FiltersEngine } from '@cliqz/adblocker';
import type { BlockCategory, BlockedRequestEvent, ShieldStats } from '@shared/types';
import type { ShieldTestResult } from '@shared/ipc';
import { extractHost, isInternalUrl } from '@shared/urls';
import {
  buildNativeBlockMatcher,
  buildSubresourceShieldProbeScript,
  buildWebKitContentRules,
  type NativeBlockMatcher,
  type WebKitContentRule,
} from '@host/content-rules';
import {
  BUILTIN_DOMAIN_RULES,
  BUILTIN_PATH_RULES,
  compileCustomRule,
  type CompiledCustomRule,
} from './filterLists';
import { getConsistentDesktopUserAgent, type UserAgentMode } from './userAgent';

const MAX_RECENT_BLOCKED = 120;
const ADBLOCKER_CACHE_FILE = 'adblocker-ads-tracking.bin';
const ADBLOCKER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export const COSMETIC_AD_HIDE_CSS = `
  .adsbygoogle,
  ins.adsbygoogle,
  [id^="google_ads_"],
  [id^="div-gpt-ad"],
  [data-ad-slot],
  [data-google-query-id],
  .ad-slot,
  .ad-banner,
  .ad-container,
  .sponsored-ad,
  .taboola-container,
  #taboola-below-article-thumbnails,
  .OUTBRAIN,
  iframe[src*="doubleclick.net"],
  iframe[src*="googlesyndication.com"],
  ytd-ad-slot-renderer,
  ytd-in-feed-ad-layout-renderer,
  ytd-banner-promo-renderer,
  ytd-statement-banner-renderer,
  ytd-promoted-sparkles-web-renderer,
  ytd-promoted-sparkles-text-search-renderer,
  ytd-display-ad-renderer,
  ytd-companion-slot-renderer,
  ytd-action-companion-ad-renderer,
  ytd-player-legacy-desktop-watch-ads-renderer,
  ytd-video-masthead-ad-v3-renderer,
  ytd-search-pyv-renderer,
  ytd-merch-shelf-renderer,
  #masthead-ad,
  #player-ads,
  .video-ads.ytp-ad-module,
  .ytp-ad-overlay-container,
  .ytp-ad-text-overlay,
  .ytp-ad-image-overlay,
  .ytd-mealbar-promo-renderer,
  yt-mealbar-promo-renderer {
    display: none !important;
    visibility: hidden !important;
    height: 0 !important;
    min-height: 0 !important;
  }
`;

// Critical first-party/media CDN domains that must never be blocked by broad EasyList hostname entries
const PROTECTED_CDN_DOMAINS = new Set([
  'youtube.com',
  'googlevideo.com',
  'ytimg.com',
  'gstatic.com',
  'fonts.gstatic.com',
  'fonts.googleapis.com',
  'googleapis.com',
  'google.com',
  'accounts.google.com',
  'facebook.com',
  'fbcdn.net',
  'fbsbx.com',
  'instagram.com',
  'cdninstagram.com',
  'github.com',
  'githubassets.com',
  'githubusercontent.com',
  'whatsapp.com',
  'whatsapp.net',
  'wikipedia.org',
  'mozilla.org',
]);

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'msclkid',
  'mc_eid',
  'yclid',
  '_hsenc',
  '_hsmi',
]);

export interface PrivacyConfig {
  enabled: boolean;
  blockAds: boolean;
  blockTrackers: boolean;
  blockTelemetry: boolean;
  fingerprintProtection: boolean;
  httpsUpgrade: boolean;
  thirdPartyCookieBlocking: boolean;
  allowlist: string[];
  customBlockRules: string[];
}

export interface ShieldPolicyPayload {
  enabled: boolean;
  httpsUpgrade: boolean;
  fingerprintProtection: boolean;
  thirdPartyCookieBlocking: boolean;
  allowlist: string[];
  userAgent: string;
  contentRules: WebKitContentRule[];
}

/**
 * Host-agnostic, Electron-free Privacy & Ad/Tracker Shield Engine.
 * Supports pure rule matching, `@cliqz/adblocker` EasyList/EasyPrivacy binary filtering,
 * tracking query-param stripping, per-site allowlisting, and native WebKit Content Rule export.
 */
export class PrivacyEngine {
  private readonly domainMap = new Map<string, BlockCategory>();
  private compiledCustomRules: CompiledCustomRule[] = [];
  private readonly hostCounts = new Map<string, { count: number; category: BlockCategory }>();
  private readonly recentBlocked: BlockedRequestEvent[] = [];
  private totalBlocked = 0;
  private fingerprintAttemptsBlocked = 0;
  private byCategory: Record<BlockCategory, number> = {
    ad: 0,
    tracker: 0,
    telemetry: 0,
    fingerprint: 0,
    custom: 0,
  };
  private config: PrivacyConfig;
  private adblocker: FiltersEngine | null = null;
  private cachedEasylistDomains: string[] = [];
  private easylistVersion = 0;
  private readonly cosmeticCssCache = new Map<string, string>();
  private adblockerInitPromise: Promise<boolean> | null = null;
  private readonly onBlockedCallback?: (event: BlockedRequestEvent) => void;
  private readonly isWorkspaceShieldEnabled?: (workspaceId: string) => boolean;
  private readonly getUserAgentMode?: () => UserAgentMode;

  constructor(
    initial: Partial<ShieldStats>,
    options?: {
      onBlocked?: (event: BlockedRequestEvent) => void;
      isWorkspaceShieldEnabled?: (workspaceId: string) => boolean;
      getUserAgentMode?: () => UserAgentMode;
    }
  ) {
    for (const set of BUILTIN_DOMAIN_RULES) {
      for (const domain of set.domains) {
        this.domainMap.set(domain.toLowerCase(), set.category);
      }
    }

    this.totalBlocked = initial.totalBlocked ?? 0;
    this.fingerprintAttemptsBlocked = initial.fingerprintAttemptsBlocked ?? 0;
    this.byCategory = {
      ad: initial.byCategory?.ad ?? 0,
      tracker: initial.byCategory?.tracker ?? 0,
      telemetry: initial.byCategory?.telemetry ?? 0,
      fingerprint: initial.byCategory?.fingerprint ?? 0,
      custom: initial.byCategory?.custom ?? 0,
    };

    this.config = {
      enabled: initial.enabled ?? true,
      blockAds: initial.blockAds ?? true,
      blockTrackers: initial.blockTrackers ?? true,
      blockTelemetry: initial.blockTelemetry ?? true,
      fingerprintProtection: initial.fingerprintProtection ?? true,
      httpsUpgrade: initial.httpsUpgrade ?? true,
      thirdPartyCookieBlocking: initial.thirdPartyCookieBlocking ?? true,
      allowlist: [...(initial.allowlist ?? [])].map((d) => d.toLowerCase()),
      customBlockRules: [...(initial.customBlockRules ?? [])],
    };

    this.rebuildCustomRules();
    this.onBlockedCallback = options?.onBlocked;
    this.isWorkspaceShieldEnabled = options?.isWorkspaceShieldEnabled;
    this.getUserAgentMode = options?.getUserAgentMode;
  }

  private rebuildCustomRules(): void {
    this.compiledCustomRules = this.config.customBlockRules
      .map(compileCustomRule)
      .filter((r): r is CompiledCustomRule => r !== null);
  }

  isHostAllowlisted(host: string): boolean {
    if (!host) return false;
    const normalized = host.toLowerCase();
    return this.config.allowlist.some((allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`));
  }

  private matchesHostSuffix(host: string, suffix: string): boolean {
    return host === suffix || host.endsWith(`.${suffix}`);
  }

  async initAdblocker(cacheDir: string): Promise<boolean> {
    if (this.adblocker) return true;
    if (this.adblockerInitPromise) return this.adblockerInitPromise;

    this.adblockerInitPromise = (async () => {
      try {
        const mod = await import('@cliqz/adblocker');
        const { FiltersEngine: PureFiltersEngine } = mod;

        fs.mkdirSync(cacheDir, { recursive: true });
        const cachePath = path.join(cacheDir, ADBLOCKER_CACHE_FILE);
        let engine: FiltersEngine | null = null;
        let cacheFresh = false;

        if (fs.existsSync(cachePath)) {
          try {
            const stat = fs.statSync(cachePath);
            engine = PureFiltersEngine.deserialize(fs.readFileSync(cachePath));
            cacheFresh = Date.now() - stat.mtimeMs < ADBLOCKER_CACHE_TTL_MS;
          } catch {
            engine = null;
          }
        }

        if (!engine || !cacheFresh) {
          try {
            const fresh = await PureFiltersEngine.fromPrebuiltAdsAndTracking(fetch);
            engine = fresh;
            const tmpPath = `${cachePath}.tmp`;
            fs.writeFileSync(tmpPath, Buffer.from(fresh.serialize()));
            fs.renameSync(tmpPath, cachePath);
          } catch (err) {
            console.warn('[PrivacyEngine] Using cached/built-in rules; prebuilt fetch failed:', err);
          }
        }

        if (!engine) return false;
        this.adblocker = engine;
        this.cachedEasylistDomains = this.extractSafeAdblockerDomains(engine);
        this.easylistVersion += 1;
        this.cosmeticCssCache.clear();
        console.log(
          `[PrivacyEngine] @cliqz/adblocker FiltersEngine ready (${this.cachedEasylistDomains.length} pure domain rules exported)`
        );
        return true;
      } catch (err) {
        console.warn('[PrivacyEngine] Failed to initialize @cliqz/adblocker:', err);
        return false;
      } finally {
        this.adblockerInitPromise = null;
      }
    })();

    return this.adblockerInitPromise;
  }

  isSessionShieldActive(workspaceId: string): boolean {
    if (!this.config.enabled) return false;
    if (workspaceId === 'default') return true;
    return !this.isWorkspaceShieldEnabled || this.isWorkspaceShieldEnabled(workspaceId);
  }

  evaluateRequest(url: string, pageUrl = ''): ShieldTestResult {
    if (!this.config.enabled || !url || isInternalUrl(url) || url.startsWith('data:') || url.startsWith('blob:')) {
      return { blocked: false };
    }

    const host = extractHost(url);
    const pageHost = pageUrl ? extractHost(pageUrl) : '';
    if (pageHost && this.isHostAllowlisted(pageHost)) {
      return { blocked: false };
    }

    const lowerUrl = url.toLowerCase();

    for (const rule of this.compiledCustomRules) {
      if (!rule.isAllow) continue;
      if (rule.hostSuffix && host && this.matchesHostSuffix(host, rule.hostSuffix)) {
        return { blocked: false };
      }
      if (rule.substring && lowerUrl.includes(rule.substring)) {
        return { blocked: false };
      }
    }

    for (const rule of this.compiledCustomRules) {
      if (rule.isAllow) continue;
      if (rule.hostSuffix && host && this.matchesHostSuffix(host, rule.hostSuffix)) {
        return { blocked: true, category: 'custom', rule: rule.raw };
      }
      if (rule.substring && lowerUrl.includes(rule.substring)) {
        return { blocked: true, category: 'custom', rule: rule.raw };
      }
    }

    if (host) {
      const parts = host.split('.');
      for (let i = 0; i < parts.length - 1; i += 1) {
        const candidate = parts.slice(i).join('.');
        const category = this.domainMap.get(candidate);
        if (category && this.isCategoryEnabled(category)) {
          return { blocked: true, category, rule: `||${candidate}^` };
        }
      }
    }

    for (const pathRule of BUILTIN_PATH_RULES) {
      if (!this.isCategoryEnabled(pathRule.category)) continue;
      if (pathRule.pattern.test(url)) {
        return { blocked: true, category: pathRule.category, rule: pathRule.label };
      }
    }

    return { blocked: false };
  }

  private isCategoryEnabled(category: BlockCategory): boolean {
    if (category === 'ad') return this.config.blockAds;
    if (category === 'tracker') return this.config.blockTrackers;
    if (category === 'telemetry') return this.config.blockTelemetry;
    if (category === 'fingerprint') return this.config.fingerprintProtection;
    return true;
  }

  stripTrackingParams(url: string): string | null {
    if (!this.config.enabled || !this.config.blockTrackers) return null;
    if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
    const host = extractHost(url);
    if (host && this.isHostAllowlisted(host)) return null;
    try {
      const parsed = new URL(url);
      let modified = false;
      for (const key of Array.from(parsed.searchParams.keys())) {
        if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
          parsed.searchParams.delete(key);
          modified = true;
        }
      }
      return modified ? parsed.toString() : null;
    } catch {
      return null;
    }
  }

  exportHostShieldPolicy(workspaceId = 'default'): ShieldPolicyPayload {
    const active = this.isSessionShieldActive(workspaceId);
    return {
      enabled: active,
      httpsUpgrade: active && this.config.httpsUpgrade,
      fingerprintProtection: active && this.config.fingerprintProtection,
      thirdPartyCookieBlocking: active && this.config.thirdPartyCookieBlocking,
      allowlist: [...this.config.allowlist],
      userAgent: getConsistentDesktopUserAgent(this.getUserAgentMode?.() ?? 'default'),
      contentRules: active ? buildWebKitContentRules(this.config) : [],
    };
  }

  recordExternalBlock(input: {
    tabId: string | null;
    workspaceId: string;
    url: string;
    resourceType?: string;
    category?: BlockCategory;
    rule?: string;
  }): void {
    const category = input.category ?? 'tracker';
    this.recordBlocked({
      id: `blk-${crypto.randomUUID().slice(0, 8)}`,
      tabId: input.tabId,
      workspaceId: input.workspaceId,
      url: input.url,
      host: extractHost(input.url) || input.url.slice(0, 40),
      resourceType: input.resourceType ?? 'subresource',
      category,
      rule: input.rule ?? 'shield:content-rule',
      timestamp: Date.now(),
    });
  }

  recordFingerprintAttempt(tabId: string | null, workspaceId: string, api: string, host: string): void {
    if (!this.config.enabled || !this.config.fingerprintProtection) return;
    if (host && this.isHostAllowlisted(host)) return;

    this.fingerprintAttemptsBlocked += 1;
    this.recordBlocked({
      id: `fp-${crypto.randomUUID().slice(0, 8)}`,
      tabId,
      workspaceId,
      url: `fingerprint://${host}/${api}`,
      host: host || 'unknown',
      resourceType: 'script-api',
      category: 'fingerprint',
      rule: `shield:${api}`,
      timestamp: Date.now(),
    });
  }

  private recordBlocked(event: BlockedRequestEvent): void {
    this.totalBlocked += 1;
    this.byCategory[event.category] = (this.byCategory[event.category] ?? 0) + 1;

    this.recentBlocked.unshift(event);
    if (this.recentBlocked.length > MAX_RECENT_BLOCKED) {
      this.recentBlocked.length = MAX_RECENT_BLOCKED;
    }

    const existing = this.hostCounts.get(event.host);
    if (existing) {
      existing.count += 1;
    } else {
      this.hostCounts.set(event.host, { count: 1, category: event.category });
    }

    this.onBlockedCallback?.(event);
  }

  updateConfig(
    patch: Partial<
      Pick<
        PrivacyConfig,
        | 'enabled'
        | 'blockAds'
        | 'blockTrackers'
        | 'blockTelemetry'
        | 'fingerprintProtection'
        | 'httpsUpgrade'
        | 'thirdPartyCookieBlocking'
      >
    >
  ): ShieldStats {
    this.config = { ...this.config, ...patch };
    return this.getStats();
  }

  toggleDomainAllowlist(domain: string): ShieldStats {
    const normalized = domain.trim().toLowerCase().replace(/^www\./, '');
    if (!normalized) return this.getStats();
    if (this.config.allowlist.includes(normalized)) {
      this.config.allowlist = this.config.allowlist.filter((d) => d !== normalized);
    } else {
      this.config.allowlist = [...this.config.allowlist, normalized];
    }
    return this.getStats();
  }

  addCustomRule(rule: string): ShieldStats {
    const trimmed = rule.trim();
    if (!trimmed || this.config.customBlockRules.includes(trimmed)) {
      return this.getStats();
    }
    this.config.customBlockRules = [...this.config.customBlockRules, trimmed];
    this.rebuildCustomRules();
    return this.getStats();
  }

  removeCustomRule(rule: string): ShieldStats {
    this.config.customBlockRules = this.config.customBlockRules.filter((r) => r !== rule);
    this.rebuildCustomRules();
    return this.getStats();
  }

  resetStats(): ShieldStats {
    this.totalBlocked = 0;
    this.fingerprintAttemptsBlocked = 0;
    this.byCategory = { ad: 0, tracker: 0, telemetry: 0, fingerprint: 0, custom: 0 };
    this.recentBlocked.length = 0;
    this.hostCounts.clear();
    return this.getStats();
  }

  getStats(): ShieldStats {
    const topBlockedHosts = Array.from(this.hostCounts.entries())
      .map(([host, info]) => ({ host, count: info.count, category: info.category }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    return {
      totalBlocked: this.totalBlocked,
      byCategory: { ...this.byCategory },
      fingerprintAttemptsBlocked: this.fingerprintAttemptsBlocked,
      recentBlocked: this.recentBlocked.slice(0, 50),
      topBlockedHosts,
      allowlist: [...this.config.allowlist],
      customBlockRules: [...this.config.customBlockRules],
      enabled: this.config.enabled,
      blockAds: this.config.blockAds,
      blockTrackers: this.config.blockTrackers,
      blockTelemetry: this.config.blockTelemetry,
      fingerprintProtection: this.config.fingerprintProtection,
      httpsUpgrade: this.config.httpsUpgrade,
      thirdPartyCookieBlocking: this.config.thirdPartyCookieBlocking,
    };
  }

  getPersistedSnapshot() {
    return {
      totalBlocked: this.totalBlocked,
      byCategory: { ...this.byCategory },
      fingerprintAttemptsBlocked: this.fingerprintAttemptsBlocked,
      allowlist: [...this.config.allowlist],
      customBlockRules: [...this.config.customBlockRules],
      enabled: this.config.enabled,
      blockAds: this.config.blockAds,
      blockTrackers: this.config.blockTrackers,
      blockTelemetry: this.config.blockTelemetry,
      fingerprintProtection: this.config.fingerprintProtection,
      httpsUpgrade: this.config.httpsUpgrade,
      thirdPartyCookieBlocking: this.config.thirdPartyCookieBlocking,
    };
  }

  private extractSafeAdblockerDomains(engine: FiltersEngine): string[] {
    const out = new Set<string>();
    try {
      const { networkFilters } = engine.getFilters();
      for (const f of networkFilters) {
        if (f.isException() || f.isBadFilter() || !f.isHostnameAnchor() || f.hasFilter()) continue;
        // Skip rules constrained to specific origins or regexes so we never over-block CDNs
        if (f.hasDomains() || f.isRegex() || f.isFullRegex()) continue;
        // Skip 1p-only filters; keep global & 3p ad/tracker domains
        if (f.firstParty() && !f.thirdParty()) continue;
        const h = (f.hostname || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
        if (!h || !h.includes('.') || h.includes('*') || h.includes('/')) continue;
        if (PROTECTED_CDN_DOMAINS.has(h)) continue;
        let protectedSuffix = false;
        for (const p of PROTECTED_CDN_DOMAINS) {
          if (h.endsWith(`.${p}`)) {
            protectedSuffix = true;
            break;
          }
        }
        if (protectedSuffix) continue;
        out.add(h);
        if (out.size >= 45000) break;
      }
    } catch (err) {
      console.warn('[PrivacyEngine] Could not export EasyList domains:', err);
    }
    return Array.from(out);
  }

  getEasylistVersion(): number {
    return this.easylistVersion;
  }

  exportEasylistDomains(): string[] {
    if (!this.config.enabled || (!this.config.blockAds && !this.config.blockTrackers)) {
      return [];
    }
    return this.cachedEasylistDomains;
  }

  getCosmeticCssForUrl(pageUrl: string): string {
    if (!this.shouldInjectCosmeticCss(pageUrl) || !this.adblocker) return '';
    try {
      const host = extractHost(pageUrl);
      if (!host) return '';
      const cached = this.cosmeticCssCache.get(host);
      if (cached !== undefined) return cached;
      const parts = host.split('.');
      const domain = parts.length > 2 ? parts.slice(-2).join('.') : host;
      const res = this.adblocker.getCosmeticsFilters({
        url: pageUrl,
        hostname: host,
        domain,
        getBaseRules: false,
        getInjectionRules: false,
        getExtendedRules: false,
        getRulesFromHostname: true,
        getRulesFromDOM: false,
      });
      const css = res.styles || '';
      if (this.cosmeticCssCache.size >= 200) {
        const firstKey = this.cosmeticCssCache.keys().next().value;
        if (firstKey !== undefined) this.cosmeticCssCache.delete(firstKey);
      }
      this.cosmeticCssCache.set(host, css);
      return css;
    } catch {
      return '';
    }
  }

  isFingerprintProtectionActive(): boolean {
    return this.config.enabled && this.config.fingerprintProtection;
  }

  exportSubresourceProbeScript(): string {
    return this.config.enabled ? buildSubresourceShieldProbeScript(this.config) : '';
  }

  exportNativeBlockMatcher(workspaceId?: string): NativeBlockMatcher {
    const wsEnabled = workspaceId && this.isWorkspaceShieldEnabled ? this.isWorkspaceShieldEnabled(workspaceId) : true;
    if (!this.config.enabled || !wsEnabled) {
      return buildNativeBlockMatcher({ ...this.config, enabled: false });
    }
    return buildNativeBlockMatcher(this.config);
  }

  shouldInjectCosmeticCss(pageUrl: string): boolean {
    if (!this.config.enabled || !this.config.blockAds) return false;
    const host = extractHost(pageUrl);
    if (host && this.isHostAllowlisted(host)) return false;
    return true;
  }
}
