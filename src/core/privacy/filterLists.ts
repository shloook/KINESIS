import type { BlockCategory } from '@shared/types';

export interface DomainRuleSet {
  category: BlockCategory;
  domains: string[];
}

export const BUILTIN_DOMAIN_RULES: DomainRuleSet[] = [
  {
    category: 'ad',
    domains: [
      'doubleclick.net',
      'googlesyndication.com',
      'googleadservices.com',
      'adservice.google.com',
      'pagead2.googlesyndication.com',
      'adnxs.com',
      'advertising.com',
      'adsrvr.org',
      'rubiconproject.com',
      'pubmatic.com',
      'openx.net',
      'criteo.com',
      'criteo.net',
      'taboola.com',
      'outbrain.com',
      'casalemedia.com',
      'moatads.com',
      'amazon-adsystem.com',
      'media.net',
      'indexww.com',
      'bidswitch.net',
      'sharethrough.com',
      '33across.com',
      'triplelift.com',
      'lijit.com',
      'revcontent.com',
      'mgid.com',
      'zedo.com',
      'popads.net',
      'popcash.net',
      'propellerads.com',
      'adcolony.com',
      'unityads.unity3d.com',
      'applovin.com',
      'ads.twitter.com',
      'ads-twitter.com',
      'ads.linkedin.com',
      'ads.tiktok.com',
      'ads.yahoo.com',
      'an.facebook.com',
      '2mdn.net',
      's0.2mdn.net',
      'imasdk.googleapis.com',
      'googleads.g.doubleclick.net',
      'static.doubleclick.net',
      'ad.doubleclick.net',
      'tpc.googlesyndication.com',
      'googleads4.g.doubleclick.net',
      'pubads.g.doubleclick.net',
      'securepubads.g.doubleclick.net',
    ],
  },
  {
    category: 'tracker',
    domains: [
      'google-analytics.com',
      'analytics.google.com',
      'googletagmanager.com',
      'googletagservices.com',
      'connect.facebook.net',
      'pixel.facebook.com',
      'bat.bing.com',
      'scorecardresearch.com',
      'quantserve.com',
      'quantcount.com',
      'hotjar.com',
      'hotjar.io',
      'mixpanel.com',
      'segment.io',
      'segment.com',
      'cdn.segment.com',
      'amplitude.com',
      'heapanalytics.com',
      'fullstory.com',
      'mouseflow.com',
      'crazyegg.com',
      'clarity.ms',
      'snap.licdn.com',
      'px.ads.linkedin.com',
      'analytics.tiktok.com',
      'ct.pinterest.com',
      'tr.snapchat.com',
      'sc-static.net',
      'bluekai.com',
      'krxd.net',
      'demdex.net',
      'omtrdc.net',
      'exelator.com',
      'tapad.com',
      'agkn.com',
      'rlcdn.com',
      'lotame.com',
      'crwdcntrl.net',
    ],
  },
  {
    category: 'telemetry',
    domains: [
      'browser-intake-datadoghq.com',
      'telemetry.mozilla.org',
      'incoming.telemetry.mozilla.org',
      'vortex.data.microsoft.com',
      'settings-win.data.microsoft.com',
      'events.data.microsoft.com',
      'pipe.aria.microsoft.com',
      'dc.services.visualstudio.com',
      'in.appcenter.ms',
      'bam.nr-data.net',
      'js-agent.newrelic.com',
      'sentry.io',
      'ingest.sentry.io',
      'bugsnag.com',
      'notify.bugsnag.com',
      'sessions.bugsnag.com',
      'collector.newrelic.com',
      'telemetry.sdk.inmobi.com',
      'logs.datadoghq.com',
      'api.rollbar.com',
      'api.honeycomb.io',
      'vitals.vercel-insights.com',
      'plausible.io',
      'eu.posthog.com',
      'app.posthog.com',
      'i.posthog.com',
      'logx.optimizely.com',
      'cdn.logrocket.io',
      'r.lr-ingest.io',
      'events.launchdarkly.com',
      'clientstream.launchdarkly.com',
      'stats.g.doubleclick.net',
    ],
  },
  {
    category: 'fingerprint',
    domains: [
      'fpjs.io',
      'api.fpjs.io',
      'openfpcdn.io',
      'fingerprintjs.com',
      'h.online-metrix.net',
      'mpsnare.iesnare.com',
      'device.maxmind.com',
      's.pinimg.com',
      'static.cloudflareinsights.com',
      'beacon.krxd.net',
    ],
  },
];

export interface PathRule {
  category: BlockCategory;
  pattern: RegExp;
  label: string;
}

export const BUILTIN_PATH_RULES: PathRule[] = [
  {
    category: 'ad',
    pattern: /\/(pagead|adserver|adservice|doubleclick|prebid|gpt\.js|adsbygoogle\.js|adsystem|api\/stats\/ads|get_midroll_info|ptracking)\b/i,
    label: 'path:ad-script',
  },
  {
    category: 'tracker',
    pattern: /\/(gtag\/js|gtm\.js|analytics\.js|fbevents\.js|pixel\.(gif|png|js)|collect\?v=2|__utm\.gif)/i,
    label: 'path:tracker-beacon',
  },
  {
    category: 'telemetry',
    pattern: /\/(telemetry|rum\/v\d|beacon\/|metrics\/collect|events\/track|diagnostics\/ingest)/i,
    label: 'path:telemetry-endpoint',
  },
  {
    category: 'fingerprint',
    pattern: /\/(fingerprint2?\.min\.js|fp\.min\.js|canvas-fp|device-fingerprint|botd\.js)/i,
    label: 'path:fingerprint-script',
  },
];

export interface CompiledCustomRule {
  raw: string;
  hostSuffix?: string;
  substring?: string;
  isAllow: boolean;
}

export function compileCustomRule(rawRule: string): CompiledCustomRule | null {
  const trimmed = rawRule.trim();
  if (!trimmed || trimmed.startsWith('!') || trimmed.startsWith('#')) return null;

  const isAllow = trimmed.startsWith('@@');
  const body = isAllow ? trimmed.slice(2) : trimmed;

  // EasyList-style domain anchor: ||example.com^ or ||example.com
  const hostMatch = body.match(/^\|\|([a-z0-9.-]+)\^?$/i);
  if (hostMatch) {
    return {
      raw: trimmed,
      hostSuffix: hostMatch[1].toLowerCase().replace(/^www\./, ''),
      isAllow,
    };
  }

  // Plain hostname rule
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(body)) {
    return {
      raw: trimmed,
      hostSuffix: body.toLowerCase().replace(/^www\./, ''),
      isAllow,
    };
  }

  return {
    raw: trimmed,
    substring: body.replace(/\^/g, '').toLowerCase(),
    isAllow,
  };
}
