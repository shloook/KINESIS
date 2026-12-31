import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  canRetryDownload,
  filterDownloads,
  formatDownloadDomain,
  getDownloadStatusMeta,
  sanitizeDownloadHistory,
} from '../../shared/downloads';
import type { DownloadItem } from '../../shared/types';
import {
  extractHost,
  getInternalRoute,
  isInternalUrl,
  isPdfUrl,
  isSafeNavigableUrl,
  resolveOmniboxInput,
} from '../../shared/urls';
import { PrivacyEngine, COSMETIC_AD_HIDE_CSS } from '../privacy/PrivacyEngine';
import { buildAdShieldScript } from '../privacy/adShieldScript';
import { buildSubresourceShieldProbeScript, buildWebKitContentRules } from '../../host/content-rules';
import { TimeTravelEngine } from '../timetravel/TimeTravelEngine';
import { buildTimeTravelCaptureScript } from '../timetravel/tabCaptureScript';
import { PluginHost } from '../../main/PluginHost';
import { BUILTIN_SDK_PLUGINS } from '../../plugins/index';
import { AutofillEngine, matchProfileFieldKey } from '../../main/autofill/AutofillEngine';
import { MemoryGraphEngine } from '../../engine/index';
import { DocumentLibraryStore, detectBufferLocked, detectDocumentKind } from '../../main/library/DocumentLibraryStore';
import { WallpaperStore } from '../../main/wallpaper/WallpaperStore';
import { encodeMonoWav16k } from '../../renderer/lib/wavEncoder';
import {
  NOISE_GATE_RMS_THRESHOLD,
  SILENT_EQ_LEVELS,
  computeEqualizerBands,
} from '../../renderer/lib/equalizer';
import { runWithSilentSpeechFallback } from '../../renderer/lib/speechFallback';
import {
  VoiceEngine,
  findLatestSpeechCrashReport,
  formatHelperFailure,
  parseIpsCrashSummary,
  resolveMacSpeechHelper,
  runHelperCommand,
} from '../voice/VoiceEngine';
import { OLED_READING_MODE_CSS, buildLinkHintsToggleScript, buildMinimapSnapshotScript } from '../../plugins/page-navigation';
import {
  UNIVERSAL_OLED_PAGE_CSS,
  WHATSAPP_OLED_CSS,
  buildInjectedThemeCss,
  buildWhatsAppLayoutCss,
  buildWhatsAppThemeCss,
} from '../privacy/oledStylesheet';
import { CENTRAL_THEME_PRESETS, WALLPAPER_THEME_PRESETS, WORKSPACE_ACCENT_MAP, toThemeBroadcast } from '../../shared/themes';
import { computeThemeContrastTokens, getContrastRatio, getContrastTextColor, isLightSurface } from '../../shared/contrast';
import { DEFAULT_SETTINGS, WALLPAPER_PRESETS } from '../../shared/defaults';
import {
  resolveThemeWithOverrides,
  resolveWallpaperFromConfig,
} from '../../shared/appearanceConfig';
import '../../renderer/polyfills/uint8ToHex';
import { compileCustomRule } from '../privacy/filterLists';
import { buildFingerprintShieldScript } from '../privacy/fingerprintShield';
import { StorageEngine } from '../storage/StorageEngine';
import { PluginManager, validatePluginManifest } from '../plugins/PluginManager';
import { fuzzyScore } from '../../renderer/lib/fuzzy';
import { BUILTIN_SEARCH_ENGINES, validateSearchEngineInput } from '../../shared/search';
import { classifyOmniboxInput, resolveOmniboxTarget } from '../../shared/routing/omniboxRouter';
import type { Bookmark, HistoryEntry } from '../../shared/types';
import {
  buildPrintCss,
  normalizePrintOptions,
  parsePageRangesForPrint,
} from '../../shared/print';
import { SearchEngineRegistry } from '../search/SearchEngineRegistry';
import { resolveQuery } from '../search/QueryResolver';

test('urls: resolves exact aliases, omnibox URLs, file://, local dev, search queries & internal routes', () => {
  assert.equal(resolveOmniboxTarget('instagram'), 'https://www.instagram.com');
  assert.equal(resolveOmniboxTarget('youtube'), 'https://www.youtube.com');
  assert.equal(resolveOmniboxTarget('whatsapp'), 'https://web.whatsapp.com');
  assert.equal(resolveOmniboxTarget('github'), 'https://github.com');
  assert.equal(resolveOmniboxTarget('instagram.com'), 'https://instagram.com');
  assert.equal(resolveOmniboxTarget('file:///tmp/index.html'), 'file:///tmp/index.html');
  assert.equal(isSafeNavigableUrl('file:///tmp/index.html'), true);
  assert.ok(resolveOmniboxTarget('instagram api docs').startsWith('https://www.google.com/search?q='));
  assert.equal(resolveOmniboxTarget('modern browser', undefined, 'brave'), 'https://search.brave.com/search?q=modern%20browser');
  assert.equal(resolveOmniboxInput('example.com'), 'https://example.com');
  assert.equal(resolveOmniboxInput('example.com.'), 'https://example.com');
  assert.equal(resolveOmniboxInput('bit.ly/3xYz'), 'https://bit.ly/3xYz');
  assert.equal(resolveOmniboxInput('kinesis.dev'), 'https://kinesis.dev');
  assert.equal(resolveOmniboxInput('my-app.local:8080/health'), 'http://my-app.local:8080/health');
  assert.equal(resolveOmniboxInput(':5173/settings'), 'http://localhost:5173/settings');
  assert.equal(resolveOmniboxInput('::1'), 'http://[::1]');
  assert.equal(resolveOmniboxInput('[::1]:4000/api'), 'http://[::1]:4000/api');
  assert.equal(resolveOmniboxInput('http://localhost:3000/api'), 'http://localhost:3000/api');
  assert.equal(resolveOmniboxInput('127.0.0.1:8080'), 'http://127.0.0.1:8080');
  assert.equal(resolveOmniboxInput('kinesis://plugins'), 'kinesis://plugins');
  assert.equal(resolveOmniboxInput('about://settings'), 'kinesis://settings');
  assert.equal(resolveOmniboxInput('chrome://history'), 'kinesis://history');
  assert.equal(resolveOmniboxInput('@bookmarks'), 'kinesis://bookmarks');
  assert.equal(resolveOmniboxInput('/privacy/'), 'kinesis://privacy');
  assert.equal(resolveOmniboxInput('app:memory-graph'), 'kinesis://memory');
  // Non-URI file names, emails & invalid IP octets fall back to search rather than fake domains
  assert.equal(classifyOmniboxInput('package.json').kind, 'search');
  assert.equal(classifyOmniboxInput('node.js').kind, 'search');
  assert.equal(classifyOmniboxInput('user@example.com').kind, 'search');
  assert.equal(classifyOmniboxInput('v1.2').kind, 'search');
  assert.equal(classifyOmniboxInput('256.999.1.1').kind, 'search');
  assert.equal(classifyOmniboxInput('docs.rs/tokio').kind, 'url');
  assert.equal(isPdfUrl('https://example.com/papers/report.pdf'), true);
  assert.equal(isPdfUrl('https://example.com/papers/report.pdf?download=1#page=2'), true);
  assert.equal(isPdfUrl('https://arxiv.org/pdf/2301.00001'), true);
  assert.equal(isPdfUrl('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html'), true);
  assert.equal(isPdfUrl('data:application/pdf;base64,JVBERi0='), true);
  assert.equal(isPdfUrl('https://example.com/article/index.html'), false);
  assert.equal(resolveOmniboxInput('kinesis://unknown-route'), 'kinesis://newtab');
  assert.equal(resolveOmniboxInput('!sp private search'), 'https://www.startpage.com/sp/search?query=private%20search');
  assert.equal(resolveOmniboxInput('!ec trees'), 'https://www.ecosia.org/search?q=trees');
  assert.equal(resolveOmniboxInput('modern modular browser', 'brave'), 'https://search.brave.com/search?q=modern%20modular%20browser');
  // Dangerous schemes must never navigate directly
  assert.ok(resolveOmniboxInput('javascript:alert(1)').startsWith('https://www.google.com/search?q='));
  assert.equal(isSafeNavigableUrl('javascript:alert(1)'), false);
  assert.equal(isSafeNavigableUrl('data:text/html,hi'), false);
  assert.equal(isSafeNavigableUrl('https://github.com'), true);
  assert.equal(isInternalUrl('kinesis://privacy'), true);
  assert.equal(getInternalRoute('kinesis://privacy?tab=1'), 'privacy');
  assert.equal(extractHost('https://www.sub.example.com/path'), 'sub.example.com');
});

test('omniboxRouter: 6-step precedence, host:port, DNS validation, and bookmark/history frecency', () => {
  const now = Date.now();
  const bookmarks: Bookmark[] = [
    {
      id: 'bm-figma',
      title: 'Figma Design',
      url: 'https://www.figma.com/files',
      folder: 'Design',
      order: 0,
      createdAt: now - 10_000,
    },
    {
      id: 'bm-vercel',
      title: 'Vercel Dashboard',
      url: 'https://vercel.com/dashboard',
      folder: 'Cloud',
      order: 1,
      createdAt: now - 15_000,
    },
    {
      id: 'bm-react',
      title: 'React Docs',
      url: 'https://react.dev/learn',
      folder: 'Dev',
      order: 2,
      createdAt: now - 20_000,
    },
  ];
  const history: HistoryEntry[] = [
    {
      id: 'h-serp',
      title: 'postgres - Google Search',
      url: 'https://www.google.com/search?q=postgres',
      workspaceId: 'ws-personal',
      visitedAt: now - 1000,
      visitCount: 25,
    },
    {
      id: 'h-vite-low',
      title: 'Vite Guide Old',
      url: 'https://vite-legacy.example.org/guide',
      workspaceId: 'ws-personal',
      visitedAt: now - 86_400_000 * 10,
      visitCount: 1,
    },
    {
      id: 'h-vite-high',
      title: 'Vite Docs',
      url: 'https://vitejs.dev/guide/',
      workspaceId: 'ws-personal',
      visitedAt: now - 2000,
      visitCount: 18,
    },
  ];

  // Step 1: Explicit schemes + case/whitespace normalization
  assert.equal(resolveOmniboxTarget('  HTTPS://Example.COM/Docs  '), 'https://example.com/Docs'.replace('example.com', 'Example.COM'.toLowerCase()));
  assert.equal(resolveOmniboxTarget('chrome://settings'), 'kinesis://settings');
  assert.equal(resolveOmniboxTarget('about://plugins'), 'kinesis://plugins');

  // Step 2: Local endpoints, IPs, and any host:port
  assert.equal(resolveOmniboxTarget('api:4000'), 'http://api:4000');
  assert.equal(resolveOmniboxTarget('staging-box:9090/metrics'), 'http://staging-box:9090/metrics');
  assert.ok(resolveOmniboxTarget('12:30').startsWith('https://www.google.com/search?q='));

  // Step 3: Predefined local/web app shortcuts (takes precedence over Step 4 bookmark URL)
  assert.equal(resolveOmniboxTarget('  InStAgRaM  '), 'https://www.instagram.com');
  assert.equal(resolveOmniboxTarget('@settings'), 'kinesis://settings');
  assert.equal(resolveOmniboxTarget('figma', { bookmarks, history }), 'https://www.figma.com');

  // Step 4: Bookmarks & browsing history (exact/prefix host + frecency; SERP excluded)
  assert.equal(
    resolveOmniboxTarget('vercel', { bookmarks, history }),
    'https://vercel.com/dashboard'
  );
  assert.equal(
    resolveOmniboxTarget('react', { bookmarks, history }),
    'https://react.dev/learn'
  );
  assert.equal(
    resolveOmniboxTarget('vite', { bookmarks, history }),
    'https://vitejs.dev/guide/'
  );
  // SERP history entry must not hijack query into navigating back to Google SERP URL directly as url kind
  assert.equal(
    classifyOmniboxInput('postgres', { bookmarks, history }).kind,
    'search'
  );
  // Respect toggle disable flag
  assert.equal(
    classifyOmniboxInput('vercel', { bookmarks, history, enableHistoryBookmarks: false }).kind,
    'search'
  );

  // Step 5: Bare domains with recognized TLDs + strict DNS label validation
  assert.equal(resolveOmniboxTarget('Linear.App'), 'https://linear.app');
  assert.equal(resolveOmniboxTarget('printer.local'), 'http://printer.local');
  assert.equal(classifyOmniboxInput('123456').kind, 'search');
  assert.equal(classifyOmniboxInput('foo..bar.com').kind, 'search');
  assert.equal(classifyOmniboxInput('-invalid.com').kind, 'search');
  assert.equal(classifyOmniboxInput('styles.css').kind, 'search');

  // Step 6: Search fallback
  assert.equal(
    resolveOmniboxTarget('best espresso grinder', { activeEngineId: 'duckduckgo' }),
    'https://duckduckgo.com/?q=best%20espresso%20grinder'
  );
});

test('privacy: blocks ads, trackers, telemetry, fingerprinting & obeys allowlists/custom rules', () => {
  const engine = new PrivacyEngine({ enabled: true });

  // Built-in categories
  assert.equal(engine.evaluateRequest('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js').category, 'ad');
  assert.equal(engine.evaluateRequest('https://www.google-analytics.com/analytics.js').category, 'tracker');
  assert.equal(engine.evaluateRequest('https://browser-intake-datadoghq.com/api/v2/rum').category, 'telemetry');
  assert.equal(engine.evaluateRequest('https://api.fpjs.io/v3/agent').category, 'fingerprint');
  assert.equal(engine.evaluateRequest('https://developer.mozilla.org/en-US/docs/Web').blocked, false);

  // Path-based blocking
  assert.equal(engine.evaluateRequest('https://news.example.org/assets/gtm.js').blocked, true);

  // Tracking query param stripping
  assert.equal(
    engine.stripTrackingParams('https://example.com/post?id=42&utm_source=x&fbclid=abc'),
    'https://example.com/post?id=42'
  );

  // Allowlist bypasses filtering for that page host
  engine.toggleDomainAllowlist('trusted.dev');
  assert.equal(engine.evaluateRequest('https://doubleclick.net/pixel.js', 'https://trusted.dev/app').blocked, false);

  // Custom EasyList rules & allow override
  engine.addCustomRule('||custom-tracker.net^');
  assert.equal(engine.evaluateRequest('https://sub.custom-tracker.net/ping').category, 'custom');
  engine.addCustomRule('@@||ok.custom-tracker.net^');
  assert.equal(engine.evaluateRequest('https://ok.custom-tracker.net/ping').blocked, false);

  // Fingerprint script generation
  const fpScript = buildFingerprintShieldScript(true);
  assert.ok(fpScript.includes('toDataURL'));
  assert.ok(fpScript.includes('getChannelData'));
  assert.ok(fpScript.includes('UNMASKED_VENDOR'));
  assert.equal(buildFingerprintShieldScript(false), '');

  // Compiler skips comments
  assert.equal(compileCustomRule('! comment'), null);
});

test('storage: persists bookmarks, history dedup, settings & recovers from corruption', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-test-'));
  try {
    const engine = new StorageEngine(tmpDir);
    const bm = engine.addBookmark({ title: 'Kinesis Repo', url: 'https://github.com/kinesis-browser/kinesis', folder: 'Dev' });
    assert.ok(bm.id.startsWith('bm-'));

    const exported = engine.exportBookmarksJson();
    engine.deleteBookmark(bm.id);
    assert.equal(engine.getBookmarks().some((b) => b.url === bm.url), false);
    const imp = engine.importBookmarksJson(exported);
    assert.equal(imp.imported, 1);

    // History deduplication within 30m window
    const h1 = engine.recordHistory('https://example.com', 'Example', 'personal');
    const h2 = engine.recordHistory('https://example.com', 'Example Updated', 'personal');
    assert.equal(h1?.id, h2?.id);
    assert.equal(h2?.visitCount, 2);

    engine.updateSettings({ tabLayout: 'vertical' });
    engine.flushSync();

    const reloaded = new StorageEngine(tmpDir);
    assert.equal(reloaded.getState().settings.tabLayout, 'vertical');
    assert.ok(reloaded.getBookmarks().some((b) => b.url === bm.url));

    // Corrupt file recovery
    fs.writeFileSync(path.join(tmpDir, 'kinesis-state.json'), '{not-valid-json', 'utf-8');
    const recovered = new StorageEngine(tmpDir);
    assert.ok(recovered.getState().workspaces.length >= 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('plugins: validates manifests, manages themes, commands & traces hooks', () => {
  const bad = validatePluginManifest({ kind: 'extension' });
  assert.equal(bad.ok, false);

  const badTheme = validatePluginManifest({ name: 'Broken', kind: 'theme' });
  assert.equal(badTheme.ok, false);

  const pm = new PluginManager([]);
  const res = pm.installFromJson(JSON.stringify({
    id: 'ext-sample',
    name: 'Sample Extension',
    kind: 'extension',
    permissions: ['css', 'commands'],
    hooks: ['onPageLoad', 'onCommandPalette'],
    urlMatches: ['example.com'],
    css: 'body { opacity: 0.99; }',
    commands: [{ id: 'say-hi', title: 'Say Hi', action: 'notify', payload: 'Hello' }],
  }));
  assert.equal(res.ok, true);
  assert.equal(pm.getInjectablesForUrl('https://example.com').length, 1);
  assert.equal(pm.getInjectablesForUrl('https://other.org').length, 0);
  assert.ok(pm.findCommand('ext-sample', 'say-hi'));
  assert.ok(pm.getTraces().length >= 2);
  pm.uninstall('ext-sample');
  assert.equal(pm.getAll().length, 0);
});

test('search: registry supports all 6 built-ins, custom CRUD, validation & query resolution', () => {
  const expectedIds = ['google', 'bing', 'duckduckgo', 'brave', 'ecosia', 'startpage'];
  assert.deepEqual(
    BUILTIN_SEARCH_ENGINES.map((e) => e.id),
    expectedIds
  );

  const registry = new SearchEngineRegistry([], 'google');
  assert.equal(registry.getActive().id, 'google');

  // Validation rejects missing %s, bad scheme, duplicate keyword
  assert.equal(
    validateSearchEngineInput({ name: 'Bad', keyword: 'bad', urlTemplate: 'https://example.com/search' }, registry.getAll()).valid,
    false
  );
  assert.equal(
    validateSearchEngineInput({ name: 'BadScheme', keyword: 'bs', urlTemplate: 'javascript:alert(%s)' }, registry.getAll()).valid,
    false
  );
  assert.equal(
    validateSearchEngineInput({ name: 'Dup', keyword: 'ddg', urlTemplate: 'https://example.com/?q=%s' }, registry.getAll()).valid,
    false
  );

  // Add, update, set default, delete custom provider
  const added = registry.addCustom({
    name: 'MDN Web Docs',
    keyword: '!mdn',
    urlTemplate: 'https://developer.mozilla.org/en-US/search?q=%s',
    suggestUrl: 'https://developer.mozilla.org/api/v1/search?q=%s',
  });
  assert.equal(added.ok, true);
  assert.ok(added.provider);
  assert.equal(added.provider.keyword, 'mdn');

  const resolvedCustom = resolveQuery('!mdn webcontentsview', registry.getAll(), registry.getDefaultId());
  assert.equal(resolvedCustom.kind, 'bang-search');
  assert.equal(resolvedCustom.resolvedUrl, 'https://developer.mozilla.org/en-US/search?q=webcontentsview');

  const resolvedDomain = resolveQuery('youtube.com', registry.getAll(), 'startpage');
  assert.equal(resolvedDomain.kind, 'url');
  assert.equal(resolvedDomain.resolvedUrl, 'https://youtube.com');

  const resolvedLocal = resolveQuery('localhost:3000', registry.getAll(), 'startpage');
  assert.equal(resolvedLocal.kind, 'url');
  assert.equal(resolvedLocal.resolvedUrl, 'http://localhost:3000');

  const resolvedInternal = resolveQuery('kinesis://plugins', registry.getAll(), 'startpage');
  assert.equal(resolvedInternal.kind, 'internal');
  assert.equal(resolvedInternal.resolvedUrl, 'kinesis://plugins');

  const resolvedDefault = resolveQuery('privacy browser', registry.getAll(), 'startpage');
  assert.equal(resolvedDefault.kind, 'search');
  assert.equal(resolvedDefault.resolvedUrl, 'https://www.startpage.com/sp/search?query=privacy%20browser');

  const setRes = registry.setDefault(added.provider.id);
  assert.equal(setRes.ok, true);
  assert.equal(registry.getActive().id, added.provider.id);

  const upd = registry.updateCustom(added.provider.id, {
    name: 'MDN Search',
    keyword: 'mdn',
    urlTemplate: 'https://developer.mozilla.org/search?q=%s',
  });
  assert.equal(upd.ok, true);
  assert.equal(registry.getActive().name, 'MDN Search');

  // Deleting the active custom provider safely resets default back to google
  const del = registry.deleteCustom(added.provider.id);
  assert.equal(del.ok, true);
  assert.equal(registry.getDefaultId(), 'google');
});

test('sdk-plugins & cosmetic-blocker: isolates errors, runs Session Snapshot & Reader Focus, hides ad slots', () => {
  const privacy = new PrivacyEngine({ enabled: true, blockAds: true });
  assert.equal(privacy.shouldInjectCosmeticCss('https://example.com'), true);
  privacy.toggleDomainAllowlist('example.com');
  assert.equal(privacy.shouldInjectCosmeticCss('https://example.com'), false);
  assert.ok(COSMETIC_AD_HIDE_CSS.includes('.adsbygoogle'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-sdk-'));
  const opened: string[] = [];
  const injected: string[] = [];
  try {
    const host = new PluginHost(
      {
        storageDir: tmpDir,
        getActiveTab: () => ({ id: 't1', url: 'https://developer.mozilla.org', title: 'MDN', workspaceId: 'personal', pinned: false }),
        listTabs: () => [
          { id: 't1', url: 'https://developer.mozilla.org', title: 'MDN', workspaceId: 'personal', pinned: false },
          { id: 't2', url: 'https://github.com', title: 'GitHub', workspaceId: 'personal', pinned: true },
        ],
        openTab: (url) => opened.push(url),
        insertCssIntoActive: (css) => injected.push(css),
        notify: () => {},
      },
      BUILTIN_SDK_PLUGINS
    );

    const list = host.list();
    assert.equal(list.length, 3);

    // Session Snapshot save & restore
    assert.equal(host.runCommand('sdk-session-snapshot', 'save-snapshot').ok, true);
    assert.equal(host.runCommand('sdk-session-snapshot', 'restore-latest').ok, true);
    assert.equal(opened.length, 2);

    // Reader Focus injects clean CSS
    assert.equal(host.runCommand('sdk-reader-focus', 'apply-reader-focus').ok, true);
    assert.ok(injected[0].includes('#0F172A'));

    // Faulty plugin must not crash the browser host
    host.register({
      id: 'bad-plugin',
      name: 'Faulty',
      version: '0.1.0',
      description: 'Throws on activate',
      permissions: [],
      onActivate() {
        throw new Error('boom');
      },
      onDeactivate() {},
    });
    assert.equal(host.list().find((p) => p.id === 'bad-plugin')?.lastError, 'boom');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('autofill, doc-library & page-navigation: encrypted profiles, heuristic matcher, undo, lock detection & scripts', () => {
  // Heuristic matcher skips passwords, CSRF, and hidden fields
  assert.equal(matchProfileFieldKey({ type: 'password', name: 'email' }), null);
  assert.equal(matchProfileFieldKey({ type: 'hidden', name: 'name' }), null);
  assert.equal(matchProfileFieldKey({ name: 'csrf_token' }), null);
  assert.equal(matchProfileFieldKey({ autocomplete: 'email' }), 'email');
  assert.equal(matchProfileFieldKey({ placeholder: 'Your first name' }), 'firstName');
  assert.equal(matchProfileFieldKey({ name: 'postal_code' }), 'postalCode');
  assert.equal(matchProfileFieldKey({ type: 'tel', name: 'contact' }), 'phone');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-oled-features-'));
  try {
    // Encrypted autofill profiles stored with AES-256-GCM + single-undo buffer
    const af = new AutofillEngine(tmpDir, undefined, true);
    const saved = af.saveProfile({
      label: 'Primary',
      fullName: 'Ada Lovelace',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.org',
      phone: '555-0100',
      company: 'Engine Labs',
      address: '101 Binary Way',
      city: 'London',
      state: 'LDN',
      postalCode: 'SW1A',
      country: 'UK',
      username: 'adal',
      website: 'https://example.org',
    });
    assert.equal(saved.length, 1);
    const rawAf = fs.readFileSync(path.join(tmpDir, 'autofill-profiles.enc'));
    assert.ok(!rawAf.toString('utf-8').includes('ada@example.org'));

    af.recordUndo('t1', [{ selector: '[data-kinesis-af-id="kinesis-af-1"]', previousValue: 'old@x.com', fieldKey: 'email' }]);
    assert.equal(af.hasUndo(), true);
    const popped = af.consumeUndo();
    assert.equal(popped?.entries[0].previousValue, 'old@x.com');
    assert.equal(af.hasUndo(), false);

    // Offline Document Library metadata & lock detection
    assert.equal(detectDocumentKind('/tmp/report.pdf'), 'pdf');
    assert.equal(detectDocumentKind('/tmp/budget.xlsx'), 'spreadsheet');
    assert.equal(detectDocumentKind('/tmp/notes.txt'), null);
    assert.equal(detectBufferLocked('pdf', Buffer.from('%PDF-1.7 /Encrypt 12 0 R')), true);
    assert.equal(detectBufferLocked('pdf', Buffer.from('%PDF-1.7 plain body')), false);
    assert.equal(detectBufferLocked('spreadsheet', Buffer.from('EncryptedPackage')), true);

    const fakePdf = path.join(tmpDir, 'sample.pdf');
    fs.writeFileSync(fakePdf, Buffer.from('%PDF-1.7 /Encrypt demo'));
    const lib = new DocumentLibraryStore(tmpDir);
    const reg = lib.registerFile(fakePdf);
    assert.equal(reg.doc.locked, true);
    assert.equal(reg.doc.kind, 'pdf');
    assert.equal(reg.bytes, undefined);

    const chunk1 = lib.readChunk(reg.doc.id, 0, 8);
    assert.equal(Buffer.from(chunk1.chunk).toString('utf8'), '%PDF-1.7');
    assert.equal(chunk1.totalBytes, Buffer.byteLength('%PDF-1.7 /Encrypt demo'));
    const chunk2 = lib.readChunk(reg.doc.id, 9, 999);
    assert.equal(Buffer.from(chunk2.chunk).toString('utf8'), '/Encrypt demo');
    lib.updateTags(reg.doc.id, ['Finance', 'Encrypted']);
    assert.ok(lib.list()[0].tags.includes('Finance'));
    const libJson = fs.readFileSync(path.join(tmpDir, 'doc-library.json'), 'utf-8');
    assert.ok(!libJson.includes('%PDF-1.7'));

    // Page Navigation Module scripts
    assert.ok(OLED_READING_MODE_CSS.includes('#000000'));
    assert.ok(buildLinkHintsToggleScript().includes('__kinesis_link_hints__'));
    assert.ok(buildMinimapSnapshotScript().includes('scrollHeight'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('polyfills & oled stylesheets: Uint8Array.toHex/toBase64, Map.getOrInsert, Math.sumPrecise & #000000 CSS', () => {
  const bytes = new Uint8Array([0x00, 0x0f, 0xab, 0xff]) as Uint8Array & {
    toHex: () => string;
    toBase64: () => string;
  };
  assert.equal(bytes.toHex(), '000fabff');
  assert.equal(bytes.toBase64(), 'AA+r/w==');

  const m = new Map<string, number>() as Map<string, number> & {
    getOrInsert: (k: string, d: number) => number;
    getOrInsertComputed: (k: string, fn: (k: string) => number) => number;
  };
  assert.equal(m.getOrInsert('a', 7), 7);
  assert.equal(m.getOrInsert('a', 99), 7);
  assert.equal(m.getOrInsertComputed('b', (k) => k.length + 10), 11);

  const wm = new WeakMap<object, number>() as WeakMap<object, number> & {
    getOrInsert: (k: object, d: number) => number;
    getOrInsertComputed: (k: object, fn: (k: object) => number) => number;
  };
  const keyA = {};
  const keyB = {};
  assert.equal(wm.getOrInsert(keyA, 5), 5);
  assert.equal(wm.getOrInsert(keyA, 99), 5);
  assert.equal(wm.getOrInsertComputed(keyB, () => 42), 42);

  const u8Ctor = Uint8Array as unknown as {
    fromBase64: (s: string) => Uint8Array;
    fromHex: (s: string) => Uint8Array;
  };
  assert.deepEqual(Array.from(u8Ctor.fromBase64('AA+r/w==')), [0x00, 0x0f, 0xab, 0xff]);
  assert.deepEqual(Array.from(u8Ctor.fromHex('000fabff')), [0x00, 0x0f, 0xab, 0xff]);

  const mathSum = (Math as unknown as { sumPrecise: (items: Iterable<number>) => number }).sumPrecise;
  assert.equal(mathSum([1, 2, 3, 4]), 10);

  assert.ok(UNIVERSAL_OLED_PAGE_CSS.includes('#000000'));
  assert.ok(WHATSAPP_OLED_CSS.includes('#000000'));

  const slate = CENTRAL_THEME_PRESETS.find((t) => t.id === 'deep-slate')!;
  const broadcast = toThemeBroadcast(slate);
  const injected = buildInjectedThemeCss(broadcast);
  assert.ok(injected.includes('--bg-primary: #12141a'));
  assert.ok(injected.includes('--text-primary: #f1f5f9'));
  assert.ok(buildWhatsAppThemeCss(broadcast).includes('#12141a'));
});

test('contrast engine: inverts text to #000000 on light surfaces and defines all 6 switchable themes + workspace accents', () => {
  assert.equal(isLightSurface('#FFFFFF'), true);
  assert.equal(isLightSurface('#FFFDD0'), true);
  assert.equal(isLightSurface('cream'), true);
  assert.equal(isLightSurface('#E4E4E7'), true);
  assert.equal(isLightSurface('rgb(250, 245, 230)'), true);
  assert.equal(isLightSurface('#000000'), false);
  assert.equal(isLightSurface('#121214'), false);
  assert.equal(isLightSurface('rgba(255, 255, 255, 0.12)', '#000000'), false);

  assert.equal(getContrastTextColor('#FFFFFF'), '#000000');
  assert.equal(getContrastTextColor('#FFFDD0'), '#000000');
  assert.equal(getContrastTextColor('#000000'), '#FFFFFF');
  assert.equal(getContrastTextColor('#18181B'), '#FFFFFF');

  assert.equal(DEFAULT_SETTINGS.activeThemeId, 'deep-slate');
  assert.deepEqual(
    CENTRAL_THEME_PRESETS.map((t) => t.id),
    ['deep-slate', 'calm-linen', 'obsidian', 'graphite-smoke', 'aurora-slate', 'terminal-phosphor']
  );

  const slate = CENTRAL_THEME_PRESETS.find((t) => t.id === 'deep-slate')!;
  assert.equal(slate.bgBase, '#12141a');
  assert.equal(slate.bgElevated, '#181b22');
  assert.equal(slate.bgSurface, '#181b22');
  assert.equal(slate.textPrimary, '#f1f5f9');
  assert.equal(slate.textSecondary, '#cbd5e1');
  assert.equal(slate.accent, '#E5A14B');
  const slateContrast = computeThemeContrastTokens(slate);
  assert.equal(slateContrast.onAccent, '#000000');
  assert.equal(slateContrast.onPrimary, '#FFFFFF');
  assert.equal(slateContrast.onSurface, '#FFFFFF');
  assert.equal(slateContrast.onSuccess, '#000000');

  const calm = CENTRAL_THEME_PRESETS.find((t) => t.id === 'calm-linen')!;
  assert.equal(calm.bgBase, '#F7F4EC');
  assert.equal(calm.bgSurface, '#FAF7F0');
  assert.equal(calm.textSecondary, '#544E44');
  assert.equal(calm.accent, '#7A8A7A');
  assert.equal(calm.warning, '#B87E50');
  assert.ok(getContrastRatio(calm.textPrimary, calm.bgBase) >= 7);
  assert.ok(getContrastRatio(calm.textSecondary, calm.bgBase) >= 4.5);

  const oled = CENTRAL_THEME_PRESETS.find((t) => t.id === 'obsidian')!;
  assert.equal(oled.bgBase, '#000000');
  assert.equal(oled.accent, '#E5A14B');

  const smoke = CENTRAL_THEME_PRESETS.find((t) => t.id === 'graphite-smoke')!;
  assert.equal(smoke.bgBase, '#161719');

  const indigo = CENTRAL_THEME_PRESETS.find((t) => t.id === 'aurora-slate')!;
  assert.equal(indigo.bgBase, '#0F1629');
  assert.equal(indigo.accent, '#2DD4BF');

  const phosphor = CENTRAL_THEME_PRESETS.find((t) => t.id === 'terminal-phosphor')!;
  assert.equal(phosphor.bgBase, '#0C120E');
  assert.equal(phosphor.accent, '#4DAE7E');

  assert.equal(WORKSPACE_ACCENT_MAP.personal, '#E8834A');
  assert.equal(WORKSPACE_ACCENT_MAP.work, '#4DAE7E');
  assert.equal(WORKSPACE_ACCENT_MAP.research, '#5A98C4');

  const waLayoutOnly = buildWhatsAppLayoutCss();
  assert.ok(waLayoutOnly.includes('overflow-x: hidden'));
  assert.equal(waLayoutOnly.includes('color-scheme'), false);
  assert.equal(waLayoutOnly.includes('background-color'), false);

  assert.equal(CENTRAL_THEME_PRESETS.some((t) => t.id === 'solaris-paper'), false);
});

test('wallpaper-store: imports bytes, migrates data URLs, blocks traversal & clears', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-wp-'));
  try {
    const store = new WallpaperStore(tmpDir);
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
    const saved = store.importFromBytes('desktop.png', new Uint8Array(pngBytes));
    assert.ok(saved.url.startsWith('kinesis-media://wallpaper/wp-'));
    const resolved = store.resolveFilePath(saved.url);
    assert.ok(resolved && fs.existsSync(resolved.filePath));
    assert.equal(resolved.mime, 'image/png');

    // Path traversal rejection
    assert.equal(store.resolveFilePath('kinesis-media://wallpaper/../secret.txt'), null);
    assert.equal(store.resolveFilePath('kinesis-media://other/wp-1.png'), null);

    // Base64 data URL migration replaces previous wallpaper cleanly
    const migrated = store.migrateDataUrlIfNeeded(`data:image/png;base64,${pngBytes.toString('base64')}`);
    assert.ok(migrated && migrated.url.startsWith('kinesis-media://wallpaper/wp-'));
    assert.equal(store.resolveFilePath(saved.url), null);

    store.clear();
    assert.equal(store.resolveFilePath(migrated.url), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('custom native host content-rules: compiles WebKit WKContentRuleList JSON with allowlists and custom rules', () => {
  const rules = buildWebKitContentRules({
    enabled: true,
    blockAds: true,
    blockTrackers: true,
    blockTelemetry: true,
    fingerprintProtection: true,
    allowlist: ['github.com'],
    customBlockRules: ['||evil-custom.test^', '@@||safe-override.test^'],
  });
  assert.ok(rules.length > 50);
  assert.ok(rules.some((r) => r.trigger['url-filter'].includes('trackersimulator\\.org')));
  assert.ok(rules.some((r) => r.trigger['url-filter'].includes('evil-custom\\.test')));
  assert.ok(rules.some((r) => r.action.type === 'block' && (r.trigger['unless-top-url']?.some((u) => u.includes('github\\.com')) ?? false)));
  assert.ok(rules.some((r) => r.action.type === 'ignore-previous-rules' && r.trigger['url-filter'].includes('safe-override\\.test')));
  // WebKit WKContentRuleList regex engine does not support disjunctions (|) or word boundaries (\b)
  for (const r of rules) {
    assert.equal(/(?<!\\)\|/.test(r.trigger['url-filter']), false, `Unexpected disjunction in ${r.trigger['url-filter']}`);
    assert.equal(/\\b/.test(r.trigger['url-filter']), false, `Unexpected \\b in ${r.trigger['url-filter']}`);
    for (const u of r.trigger['unless-top-url'] ?? []) {
      assert.equal(/(?<!\\)\|/.test(u), false, `Unexpected disjunction in unless-top-url ${u}`);
    }
  }
  assert.equal(
    buildWebKitContentRules({
      enabled: false,
      blockAds: true,
      blockTrackers: true,
      blockTelemetry: true,
      fingerprintProtection: true,
      allowlist: [],
      customBlockRules: [],
    }).length,
    0
  );
  const probe = buildSubresourceShieldProbeScript({
    enabled: true,
    blockAds: true,
    blockTrackers: true,
    blockTelemetry: true,
    fingerprintProtection: true,
    allowlist: ['github.com'],
    customBlockRules: ['||evil-custom.test^'],
  });
  assert.ok(probe.includes('trackersimulator.org'));
  assert.ok(probe.includes('evil-custom.test'));
  assert.ok(probe.includes('__kinesis_shield__'));
  assert.ok(probe.includes('github.com'));
  assert.equal(
    buildSubresourceShieldProbeScript({
      enabled: false,
      blockAds: true,
      blockTrackers: true,
      blockTelemetry: true,
      fingerprintProtection: true,
      allowlist: [],
      customBlockRules: [],
    }),
    ''
  );
});

test('wav-encoder: encodes valid 16kHz mono PCM RIFF/WAVE headers and resamples', () => {
  const oneSec48k = new Float32Array(48000);
  for (let i = 0; i < oneSec48k.length; i++) {
    oneSec48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const wav = encodeMonoWav16k([oneSec48k], 48000);
  const header = Buffer.from(wav.subarray(0, 44));
  assert.equal(header.toString('ascii', 0, 4), 'RIFF');
  assert.equal(header.toString('ascii', 8, 12), 'WAVE');
  assert.equal(header.toString('ascii', 12, 16), 'fmt ');
  assert.equal(header.readUInt16LE(22), 1); // mono
  assert.equal(header.readUInt32LE(24), 16000); // 16kHz
  assert.equal(header.readUInt16LE(34), 16); // 16-bit PCM
  assert.equal(header.toString('ascii', 36, 40), 'data');
  assert.equal(header.readUInt32LE(40), 16000 * 2); // 1 sec of 16-bit mono
  assert.equal(wav.byteLength, 44 + 16000 * 2);
});

test('voice-engine: surfaces ENOENT, EACCES, signal, stderr & exit code separately', async () => {
  const missing = await runHelperCommand('/nonexistent/kinesis-speech-missing', []);
  assert.equal(missing.errorCode, 'ENOENT');
  const missingFmt = formatHelperFailure('kinesis-speech', missing);
  assert.equal(missingFmt.code, 'ENOENT');
  assert.equal(missingFmt.fallbackAllowed, true);
  assert.ok(missingFmt.error?.includes('ENOENT'));

  const eaccesFmt = formatHelperFailure('kinesis-speech', {
    stdout: '',
    stderr: 'permission denied',
    exitCode: null,
    signal: null,
    killed: false,
    errorCode: 'EACCES',
  });
  assert.equal(eaccesFmt.code, 'EACCES');
  assert.ok(eaccesFmt.error?.includes('0755'));

  const sigFmt = formatHelperFailure('kinesis-speech', {
    stdout: '',
    stderr: 'TCC abort missing usage description',
    exitCode: null,
    signal: 'SIGABRT',
    killed: false,
  });
  assert.equal(sigFmt.code, 'SIGNAL');
  assert.equal(sigFmt.signal, 'SIGABRT');
  assert.ok(sigFmt.error?.includes('SIGABRT'));
  assert.ok(sigFmt.error?.includes('TCC abort'));

  const exitFmt = formatHelperFailure('kinesis-speech', {
    stdout: '',
    stderr: 'decoder error',
    exitCode: 2,
    signal: null,
    killed: false,
  });
  assert.equal(exitFmt.code, 'EXIT');
  assert.equal(exitFmt.exitCode, 2);
  assert.ok(exitFmt.error?.includes('decoder error'));

  // Helper path resolution: resourcesPath, ENOENT & EACCES detection
  const tmpRes = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-voice-res-'));
  try {
    const emptyRes = resolveMacSpeechHelper({ resourcesPath: tmpRes, baseDir: tmpRes, cwd: tmpRes });
    assert.equal(emptyRes.path, null);
    assert.equal(emptyRes.reason, 'ENOENT');
    assert.ok(emptyRes.searchedPaths.length >= 4);

    const nonExecBin = path.join(tmpRes, 'bin', 'kinesis-speech');
    fs.mkdirSync(path.dirname(nonExecBin), { recursive: true });
    fs.writeFileSync(nonExecBin, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
    // Windows NTFS does not enforce POSIX execute bits, so X_OK only checks existence there.
    if (process.platform !== 'win32') {
      const eaccesRes = resolveMacSpeechHelper({ resourcesPath: tmpRes, baseDir: tmpRes, cwd: tmpRes });
      assert.equal(eaccesRes.path, null);
      assert.equal(eaccesRes.reason, 'EACCES');
    }

    fs.chmodSync(nonExecBin, 0o755);
    const okRes = resolveMacSpeechHelper({ resourcesPath: tmpRes, baseDir: tmpRes, cwd: tmpRes });
    assert.equal(okRes.path, nonExecBin);

    const logs: string[] = [];
    const ve = new VoiceEngine({
      resourcesPath: tmpRes,
      onLog: (e) => logs.push(e.action),
    });
    await ve.transcribeWav(new Uint8Array(10));
    assert.ok(logs.includes('voice.error'));
  } finally {
    fs.rmSync(tmpRes, { recursive: true, force: true });
  }

  // CEF mic permissions, helper plists & useVoiceSearch lifecycle locks
  const cefMain = fs.readFileSync(path.resolve('native/kinesis-cef/main.mm'), 'utf8');
  const cefClient = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_client.mm'), 'utf8');
  const buildCef = fs.readFileSync(path.resolve('scripts/build-cef.mjs'), 'utf8');
  const voiceHook = fs.readFileSync(path.resolve('src/renderer/hooks/useVoiceSearch.ts'), 'utf8');
  assert.equal(cefMain.includes('enable-media-stream'), false);
  assert.ok(cefMain.includes('AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio'));
  assert.ok(cefClient.includes('OnRequestMediaAccessPermission'));
  assert.ok(cefClient.includes('OnShowPermissionPrompt'));
  assert.ok(buildCef.includes('entitlements.mac.plist'));
  assert.ok(buildCef.includes('NSMicrophoneUsageDescription'));
  assert.ok(buildCef.includes('NSSpeechRecognitionUsageDescription'));
  assert.ok(voiceHook.includes('webSpeechRef'));
  assert.ok(voiceHook.includes('track.onended'));
  assert.ok(voiceHook.includes('MIN_CAPTURE_BEFORE_AUTOSTOP_MS'));
  assert.ok(voiceHook.includes('processorRef.current.onaudioprocess = null'));
  assert.equal(fs.readFileSync(path.resolve('src/core/voice/VoiceEngine.ts'), 'utf8').includes('process.ppid !== 1'), false);

  // DiagnosticReports `.ips` parsing + latest crash lookup
  const tmpReports = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-ips-'));
  try {
    const sampleIps = [
      JSON.stringify({ app_name: 'kinesis-speech', bug_type: '309' }),
      JSON.stringify({
        termination: {
          namespace: 'TCC',
          details: ['Missing NSSpeechRecognitionUsageDescription'],
        },
      }),
    ].join('\n');
    const summary = parseIpsCrashSummary(sampleIps);
    assert.ok(summary?.includes('TCC: Missing NSSpeechRecognitionUsageDescription'));

    const oldPath = path.join(tmpReports, 'kinesis-speech-2026-01-01.ips');
    const newPath = path.join(tmpReports, 'kinesis-speech-2026-12-23.ips');
    fs.writeFileSync(oldPath, sampleIps, 'utf8');
    fs.writeFileSync(newPath, sampleIps, 'utf8');
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(oldPath, past, past);
    const found = findLatestSpeechCrashReport({ reportsDir: tmpReports });
    assert.equal(found?.path, newPath);
    assert.ok(found?.summary?.includes('TCC:'));

    const withCrash = formatHelperFailure(
      'kinesis-speech',
      { stdout: '', stderr: '', exitCode: null, signal: 'SIGABRT', killed: false },
      found
    );
    assert.equal(withCrash.crashLogPath, newPath);
    assert.ok(withCrash.stderr?.includes('TCC:'));
  } finally {
    fs.rmSync(tmpReports, { recursive: true, force: true });
  }
});

test('fuzzy: ranks exact/prefix/boundary matches highest', () => {
  const exact = fuzzyScore('privacy', 'privacy');
  const prefix = fuzzyScore('priv', 'Privacy Shield');
  const subseq = fuzzyScore('prv', 'Open Privacy Shield');
  const miss = fuzzyScore('zzz', 'Bookmarks');
  assert.ok(exact.score > prefix.score);
  assert.ok(prefix.score > subseq.score);
  assert.equal(miss.matched, false);
});

test('deep slate amber solid design system: zero glassmorphism, zero violet, typography, workspace tinting & focus-only caret', () => {
  const themeCss = fs.readFileSync(path.resolve('src/renderer/theme.css'), 'utf8');
  const indexCss = fs.readFileSync(path.resolve('src/renderer/index.css'), 'utf8');
  const searchTs = fs.readFileSync(path.resolve('src/shared/search.ts'), 'utf8');
  const omniboxTsx = fs.readFileSync(path.resolve('src/renderer/components/OmniboxBar.tsx'), 'utf8');
  const useThemeTs = fs.readFileSync(path.resolve('src/renderer/hooks/useTheme.ts'), 'utf8');
  const appTsx = fs.readFileSync(path.resolve('src/renderer/App.tsx'), 'utf8');

  // Strict non-glassmorphism: zero backdrop-filter, zero frosted translucent rgba(18,20,26), zero purple/violet
  assert.equal(/backdrop-filter/i.test(themeCss), false);
  assert.equal(/backdrop-filter/i.test(indexCss), false);
  assert.equal(themeCss.includes('rgba(18, 20, 26,'), false);
  assert.equal(themeCss.includes('rgba(255, 255, 255, 0.08)'), false);
  assert.equal(omniboxTsx.includes('backdropFilter:'), false);
  assert.equal(useThemeTs.includes("'--k-oled-bg', '#000000'"), false);
  assert.equal(/#A78BFA|#818CF8|#6366F1|#8B5CF6/i.test(themeCss), false);
  assert.equal(/#A78BFA|#818CF8|#6366F1|#8B5CF6/i.test(searchTs), false);
  assert.ok(themeCss.includes('--glass-blur: none;'));
  assert.ok(themeCss.includes('--shadow-soft: none;'));

  // Exact solid opaque tokens & high-DPI contrast (16px root baseline)
  assert.ok(themeCss.includes('--surface-base: #12141a;'));
  assert.ok(themeCss.includes('--surface-elevated: #181b22;'));
  assert.ok(themeCss.includes('--surface-hover: #222732;'));
  assert.ok(themeCss.includes('--border-subtle: #2a303d;'));
  assert.ok(themeCss.includes('--surface-base: #f8fafc;'));
  assert.ok(themeCss.includes('--surface-elevated: #ffffff;'));
  assert.ok(themeCss.includes('--surface-hover: #f1f5f9;'));
  assert.ok(themeCss.includes('--border-subtle: #e2e8f0;'));
  assert.ok(themeCss.includes('--font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;'));
  assert.ok(themeCss.includes('--font-mono: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;'));
  assert.ok(themeCss.includes('--text-xs: clamp('));
  assert.ok(themeCss.includes('--text-sm: clamp('));
  assert.ok(themeCss.includes('--text-base: clamp('));
  assert.ok(themeCss.includes('--text-lg: clamp('));
  assert.ok(themeCss.includes('--text-clock: clamp('));
  assert.ok(themeCss.includes('--fg-primary: #111827;'));
  assert.ok(themeCss.includes('--fg-primary: #f1f5f9;'));
  assert.ok(themeCss.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(themeCss.includes('[data-theme-mode="light"]'));
  assert.ok(themeCss.includes('[data-theme-mode="dark"]'));
  assert.ok(indexCss.includes('font-size: 16px;'));
  assert.ok(indexCss.includes('font-variant-numeric: tabular-nums;'));
  assert.ok(indexCss.includes('image-rendering: -webkit-optimize-contrast;'));

  assert.ok(themeCss.includes('#12141a'));
  assert.ok(themeCss.includes('#181b22'));
  assert.ok(themeCss.includes('#222732'));
  assert.ok(themeCss.includes('#2a303d'));
  assert.ok(themeCss.includes('#f1f5f9'));
  assert.ok(themeCss.includes('#cbd5e1'));
  assert.ok(themeCss.includes('#E5A14B'));
  assert.ok(themeCss.includes('--dur-theme: 280ms;'));
  assert.ok(themeCss.includes('--ease-kinesis: cubic-bezier(0.22, 1, 0.36, 1);'));
  assert.ok(themeCss.includes('--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);'));
  assert.ok(themeCss.includes('[data-workspace="personal"]'));
  assert.ok(themeCss.includes('[data-workspace="work"]'));
  assert.ok(themeCss.includes('[data-workspace="research"]'));
  assert.ok(themeCss.includes('caret-color: transparent;'));
  assert.ok(themeCss.includes('.kinesis-omnibox-input:focus'));
  assert.ok(omniboxTsx.includes('kinesis-omnibox-input'));
  assert.ok(appTsx.includes('data-workspace={activeWorkspace.id}'));
  assert.ok(appTsx.includes('--ws-accent'));
  assert.ok(appTsx.includes('var(--k-wallpaper-scrim)'));
  assert.ok(themeCss.includes('.k-glass-control'));
  assert.ok(themeCss.includes('.k-glass-switch'));
  assert.ok(themeCss.includes('.k-glass-segmented'));
  assert.ok(themeCss.includes('.k-glass-btn--primary'));

  // Ensure Settings wallpaper scrim, scrollbar, and MemoryGraph canvas follow centralized theme tokens
  const settingsTsx = fs.readFileSync(path.resolve('src/renderer/views/SettingsView.tsx'), 'utf8');
  const graphTsx = fs.readFileSync(path.resolve('src/renderer/components/MemoryGraphView.tsx'), 'utf8');
  assert.equal(settingsTsx.includes('rgba(247, 245, 240, 0.72)'), false);
  assert.ok(settingsTsx.includes('var(--k-wallpaper-scrim)'));
  assert.equal(settingsTsx.includes('accent-white'), false);
  assert.equal(graphTsx.includes('rgba(99, 102, 241'), false);
  assert.equal(graphTsx.includes('rgba(168, 85, 247'), false);
  assert.equal(graphTsx.includes('rgba(129, 140, 248'), false);
  assert.equal(graphTsx.includes("page: '#1C1D1C'"), false);
  assert.equal(indexCss.includes('rgba(43, 42, 39, 0.16)'), false);

  // Scoped hover: passive .kinesis-card containers never light up on hover
  assert.equal(/(^|\n)\.kinesis-card:hover\s*\{/.test(indexCss), false);
  assert.ok(indexCss.includes('button.kinesis-card:hover'));
  assert.ok(indexCss.includes('.kinesis-card--interactive:hover'));

  // Settings full-screen balanced grid & clean icon-driven 3-column search cards
  assert.equal(settingsTsx.includes('max-w-[clamp(44rem,70vw,64rem)]'), false);
  assert.ok(settingsTsx.includes('lg:grid-cols-12'));
  assert.ok(settingsTsx.includes('sm:grid-cols-3'));
  assert.equal(settingsTsx.includes('kinesis-tab-indicator'), false);
  assert.equal(settingsTsx.includes('{engine.description}'), false);
  assert.equal(settingsTsx.includes('!{engine.keyword}'), false);
  assert.ok(settingsTsx.includes("color: isSelected ? 'var(--accent-primary)' : 'var(--text-secondary)'"));
});

test('inline voice mic UI: borderless mic & provider selector exclusively inside NewTab search bar, animations & no modal', () => {
  const themeCss = fs.readFileSync(path.resolve('src/renderer/theme.css'), 'utf8');
  const appTsx = fs.readFileSync(path.resolve('src/renderer/App.tsx'), 'utf8');
  const omniboxTsx = fs.readFileSync(path.resolve('src/renderer/components/OmniboxBar.tsx'), 'utf8');
  const newTabTsx = fs.readFileSync(path.resolve('src/renderer/views/NewTabView.tsx'), 'utf8');
  const waveTsx = fs.readFileSync(
    path.resolve('src/renderer/components/VoiceWaveIndicator.tsx'),
    'utf8'
  );

  // 1. Borderless mic button (no outer circle border)
  const micBlockMatch = themeCss.match(/\.mic-btn\s*\{[\s\S]*?\}/);
  assert.ok(micBlockMatch, '.mic-btn rule should exist');
  assert.ok(micBlockMatch[0].includes('border: none;'));
  assert.equal(/border:\s*1px/i.test(micBlockMatch[0]), false);

  // 2. Top omnibox decluttered: mic & search-engine selector live exclusively inside NewTab search bar
  assert.equal(appTsx.includes('VoiceSearchModal'), false);
  assert.equal(omniboxTsx.includes('VoiceMicButton'), false);
  assert.equal(omniboxTsx.includes('SearchProviderDropdown'), false);
  assert.ok(omniboxTsx.includes('BookmarkStarIcon'));
  assert.ok(omniboxTsx.includes('Print…'));
  assert.ok(newTabTsx.includes('InlineVoiceStrip'));
  assert.ok(newTabTsx.includes('VoiceMicButton'));
  assert.ok(newTabTsx.includes('SearchProviderDropdown'));
  assert.ok(newTabTsx.includes('data-voice-phase={voice.phase}'));
  assert.ok(newTabTsx.includes('useQuickAccess'));

  // 3. Active click/capture color state + audio-driven equalizer bars (static when silent) & pulsing dots
  assert.ok(themeCss.includes('.mic-btn[data-mic-state="requesting"]'));
  assert.ok(themeCss.includes('.mic-btn[data-mic-state="listening"]'));
  assert.equal(themeCss.includes('@keyframes kinesis-audio-wave'), false);
  assert.ok(themeCss.includes('.kinesis-voice-wave[data-speaking="false"] .kinesis-voice-wave-bar'));
  assert.ok(themeCss.includes('@keyframes kinesis-voice-dot'));
  assert.ok(waveTsx.includes('kinesis-voice-wave-bar'));
  assert.ok(waveTsx.includes('data-speaking='));
  assert.ok(waveTsx.includes('eqLevels'));
  assert.ok(waveTsx.includes('kinesis-voice-dot'));
});

test('UI refinement: removes Live Activity Monitor, standardizes radii, sliding hub tabs, scoped glow, refined switches & high-DPI scaling', () => {
  const themeCss = fs.readFileSync(path.resolve('src/renderer/theme.css'), 'utf8');
  const indexCss = fs.readFileSync(path.resolve('src/renderer/index.css'), 'utf8');
  const newTabTsx = fs.readFileSync(path.resolve('src/renderer/views/NewTabView.tsx'), 'utf8');
  const controlsTsx = fs.readFileSync(
    path.resolve('src/renderer/components/ui/GlassControls.tsx'),
    'utf8'
  );

  // 1. Live Activity Monitor deleted & unused styles/imports removed
  assert.equal(fs.existsSync(path.resolve('src/renderer/components/LiveActivityPanel.tsx')), false);
  assert.equal(newTabTsx.includes('LiveActivityPanel'), false);
  assert.equal(themeCss.includes('.activity-monitor'), false);

  // 2. Standardized pill/button radii (pills: 9999px; buttons: 8px-10px --radius-control / --radius-input)
  const glassBtnBlock = themeCss.match(/\.k-glass-btn\s*\{[\s\S]*?\}/);
  assert.ok(glassBtnBlock?.[0].includes('border-radius: var(--radius-input);'));
  const kBtnBlock = themeCss.match(/\.k-btn,\s*button\.k-btn\s*\{[\s\S]*?\}/);
  assert.ok(kBtnBlock?.[0].includes('border-radius: var(--radius-control);'));
  assert.ok(kBtnBlock?.[0].includes('translateZ(0)'));
  assert.ok(themeCss.includes('translateY(-1px)'));
  assert.ok(themeCss.includes('scale(0.95)'));

  // 3. Smooth sliding active-pill indicator in segmented tabs
  assert.ok(controlsTsx.includes('k-glass-segmented-indicator'));
  assert.ok(controlsTsx.includes('translate3d('));
  assert.ok(themeCss.includes('.k-glass-segmented-indicator'));
  assert.ok(themeCss.includes('transition:'));

  // 4 & 5. Overshoot toggle switches with smooth track fade to active accent
  const switchCheckedBlock = themeCss.match(/\.k-glass-switch\[aria-checked="true"\]\s*\{[\s\S]*?\}/);
  assert.ok(switchCheckedBlock?.[0].includes('var(--accent-primary)'));
  assert.ok(switchCheckedBlock?.[0].includes('var(--k-accent-soft)'));
  assert.ok(themeCss.includes('transform 280ms var(--ease-spring)'));
  assert.ok(themeCss.includes('.k-glass-switch-row'));

  // 6. High-DPI / large monitor scaling & crisp text/SVG rendering
  assert.ok(themeCss.includes('clamp('));
  assert.ok(indexCss.includes('font-size: 16px;'));
  assert.ok(indexCss.includes('-webkit-font-smoothing: antialiased'));
  assert.ok(indexCss.includes('text-rendering: optimizeLegibility'));
  assert.ok(indexCss.includes('geometricPrecision'));
});

test('global design system: solid non-glass surfaces, no outer glow, sharp Quick Access logos, no stray popups, network Shield, print & FLIP tabs', () => {
  const themeCss = fs.readFileSync(path.resolve('src/renderer/theme.css'), 'utf8');
  const indexCss = fs.readFileSync(path.resolve('src/renderer/index.css'), 'utf8');
  const appTsx = fs.readFileSync(path.resolve('src/renderer/App.tsx'), 'utf8');
  const omniboxTsx = fs.readFileSync(path.resolve('src/renderer/components/OmniboxBar.tsx'), 'utf8');
  const wsRailTsx = fs.readFileSync(path.resolve('src/renderer/components/WorkspaceRail.tsx'), 'utf8');
  const newTabTsx = fs.readFileSync(path.resolve('src/renderer/views/NewTabView.tsx'), 'utf8');
  const titleBarTsx = fs.readFileSync(path.resolve('src/renderer/components/TitleBar.tsx'), 'utf8');
  const privacyTs = fs.readFileSync(path.resolve('src/core/privacy/PrivacyEngine.ts'), 'utf8');
  const daemonTs = fs.readFileSync(path.resolve('src/host/engine-daemon.ts'), 'utf8');
  const bridgeTs = fs.readFileSync(path.resolve('src/host/wk-bridge.ts'), 'utf8');
  const swiftHost = fs.readFileSync(path.resolve('native/kinesis-host/main.swift'), 'utf8');
  const paletteTsx = fs.readFileSync(path.resolve('src/renderer/components/CommandPalette.tsx'), 'utf8');
  const tabStripTsx = fs.readFileSync(path.resolve('src/renderer/components/TabStrip.tsx'), 'utf8');
  const pdfViewerTsx = fs.readFileSync(
    path.resolve('src/renderer/components/viewers/PdfViewer.tsx'),
    'utf8'
  );

  // Solid opaque surfaces, scoped non-bloom inner hover radial, 16px baseline & thick strokes
  assert.ok(themeCss.includes('.k-surface,'));
  assert.ok(themeCss.includes('.k-glass-surface'));
  assert.ok(themeCss.includes('.k-glass-input'));
  assert.ok(themeCss.includes('.k-hover-radial::before'));
  assert.ok(themeCss.includes('radial-gradient('));
  assert.ok(themeCss.includes('--shadow-soft: none;'));
  assert.ok(indexCss.includes('font-size: 16px;'));
  assert.ok(indexCss.includes('stroke-width: 1.85;'));

  // Quick Access tiles: transparent icon-only buttons, compact 8px padding, crisp 48px vectors, no Live badge
  assert.ok(newTabTsx.includes('w-[5rem]'));
  assert.ok(newTabTsx.includes('p-2'));
  assert.ok(newTabTsx.includes('size={48}'));
  assert.ok(newTabTsx.includes('h-12 w-12'));
  assert.ok(newTabTsx.includes('k-hover-radial'));
  assert.ok(newTabTsx.includes("shapeRendering: 'geometricPrecision'"));
  assert.ok(newTabTsx.includes('aria-label={item.title}'));
  assert.ok(newTabTsx.includes('title={item.title}'));
  assert.ok(newTabTsx.includes("style={{ backgroundColor: 'transparent' }}"));
  assert.equal(newTabTsx.includes("online ? 'Live' : 'Offline'"), false);
  assert.equal(/>\s*\{item\.title\}\s*</.test(newTabTsx), false);
  assert.equal(newTabTsx.includes('group-hover:scale-108'), false);
  assert.equal(newTabTsx.includes('const { online, shortcuts }'), false);
  assert.ok(newTabTsx.includes("backgroundColor: hasWallpaper ? 'var(--bg-elevated)' : 'transparent'"));

  // No stray Page Navigation popup/overlay or omnibox focus popup
  assert.equal(fs.existsSync(path.resolve('src/renderer/components/PageNavOverlay.tsx')), false);
  assert.equal(appTsx.includes('pageNavOpen'), false);
  assert.equal(appTsx.includes('PageNavOverlay'), false);
  assert.equal(omniboxTsx.includes('onTogglePageNavPopover'), false);
  assert.equal(titleBarTsx.includes('onTogglePageNavPopover'), false);
  assert.ok(omniboxTsx.includes('focused && hasTyped && suggestions.length > 0'));

  // Non-Electron custom host architecture: Chromium/CEF shell + isolated CefRequestContext + pure Node daemon
  assert.equal(/from 'electron'/.test(privacyTs), false);
  assert.equal(/from 'electron'/.test(daemonTs), false);
  assert.equal(/from 'electron'/.test(bridgeTs), false);
  const cefBridgeTs = fs.readFileSync(path.resolve('src/host/cef-bridge.ts'), 'utf8');
  const cefMainMm = fs.readFileSync(path.resolve('native/kinesis-cef/main.mm'), 'utf8');
  const cefClientMm = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_client.mm'), 'utf8');
  const cefHelperCc = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_helper.cc'), 'utf8');
  assert.equal(/from 'electron'/.test(cefBridgeTs), false);
  assert.ok(cefBridgeTs.includes('win.__kinesisCefSend'));
  assert.ok(cefMainMm.includes('CefRequestContext::CreateContext'));
  assert.ok(cefMainMm.includes('CEF_RUNTIME_STYLE_ALLOY'));
  assert.ok(cefClientMm.includes('OnBeforeResourceLoad'));
  assert.ok(cefClientMm.includes('RV_CANCEL'));
  assert.ok(cefClientMm.includes('OnBeforeDownload'));
  assert.ok(cefClientMm.includes('OnDownloadUpdated'));
  assert.ok(daemonTs.includes('ok: true, chunk: encodeBytes(res.chunk)'));
  assert.ok(daemonTs.includes('ok: true, doc: res.doc, bytes: encodeBytes(res.bytes)'));
  assert.ok(daemonTs.includes('host.pdfDownloaded'));
  assert.ok(cefHelperCc.includes('__kinesisCefSend'));
  assert.ok(cefHelperCc.includes('__kinesisTabSend'));
  assert.ok(privacyTs.includes('@cliqz/adblocker'));
  assert.ok(privacyTs.includes('buildWebKitContentRules'));
  assert.ok(daemonTs.includes('resolveOmniboxTarget'));
  assert.ok(daemonTs.includes('TimeTravelEngine'));
  assert.ok(daemonTs.includes('buildFingerprintShieldScript'));
  assert.ok(daemonTs.includes('buildTimeTravelCaptureScript'));
  assert.ok(bridgeTs.includes('win.webkit?.messageHandlers?.kinesisBridge'));
  assert.ok(swiftHost.includes('WKWebsiteDataStore(forIdentifier:'));
  assert.ok(swiftHost.includes('WKContentRuleListStore.default().compileContentRuleList'));
  assert.ok(swiftHost.includes('kinesisBridge'));
  assert.ok(swiftHost.includes('kinesisTab'));
  assert.ok(swiftHost.includes('host.blockedRequest'));
  assert.ok(swiftHost.includes('host.ttBatch'));

  // Anti-fingerprinting checks (no self-identifying vendor/renderer strings + header/cookie hardening)
  const fpTs = fs.readFileSync(path.resolve('src/core/privacy/fingerprintShield.ts'), 'utf8');
  assert.ok(fpTs.includes('OffscreenCanvas'));
  assert.ok(fpTs.includes('proto.readPixels'));
  assert.ok(fpTs.includes('AudioBuffer.prototype.copyFromChannel'));
  assert.ok(fpTs.includes('AnalyserNode.prototype.getFloatFrequencyData'));
  assert.ok(fpTs.includes("safeDefine(navigator, 'webdriver'"));
  assert.equal(fpTs.includes('Kinesis Privacy Engine'), false);
  assert.equal(fpTs.includes('Generic OpenGL Renderer'), false);
  assert.equal(fpTs.includes('Blocked by Kinesis Privacy Shield'), false);
  assert.ok(fpTs.includes('userAgentData'));
  // Ensure the generated MAIN-world fingerprint script parses cleanly as valid JavaScript
  new Function(buildFingerprintShieldScript(true));
  assert.ok(cefClientMm.includes('KinesisCookieAccessFilter'));
  assert.ok(cefClientMm.includes('"Sec-GPC"'));
  assert.ok(cefClientMm.includes('"Sec-CH-UA"'));
  assert.ok(cefMainMm.includes('platform::GetDefaultUserAgent()'));
  assert.ok(fs.readFileSync(path.resolve('native/kinesis-cef/platform_mac.mm'), 'utf8').includes('CHROME_VERSION_MAJOR'));
  assert.ok(fs.readFileSync(path.resolve('native/kinesis-cef/platform_win.cpp'), 'utf8').includes('CHROME_VERSION_MAJOR'));
  assert.ok(fs.readFileSync(path.resolve('native/kinesis-cef/platform_linux.cpp'), 'utf8').includes('CHROME_VERSION_MAJOR'));
  assert.ok(cefMainMm.includes('ShouldBlockThirdPartyCookie'));

  // Icon-only workspace tinting (no vertical sidebar bar)
  assert.equal(wsRailTsx.includes('w-[2px] rounded-r-full'), false);
  assert.ok(wsRailTsx.includes("isActive ? 'var(--ws-accent)' : 'var(--text-secondary)'"));

  // Native Print & injected print-color-adjust CSS fidelity
  const printTs = fs.readFileSync(path.resolve('src/shared/print.ts'), 'utf8');
  const monoIconsTsx = fs.readFileSync(path.resolve('src/renderer/components/MonoIcons.tsx'), 'utf8');
  const bookmarkBarTsx = fs.readFileSync(path.resolve('src/renderer/components/BookmarkBar.tsx'), 'utf8');
  assert.ok(swiftHost.includes('printOperation'));
  assert.ok(swiftHost.includes('createPDF'));
  assert.ok(paletteTsx.includes('Print…'));
  assert.ok(paletteTsx.includes('Save as PDF…'));
  assert.ok(printTs.includes('PRINT_COLOR_ADJUST_CSS'));
  assert.ok(fs.existsSync(path.resolve('src/renderer/components/PrintModal.tsx')));
  const printModalTsx = fs.readFileSync(path.resolve('src/renderer/components/PrintModal.tsx'), 'utf8');
  assert.ok(printModalTsx.includes('data-kinesis-no-print="true"'));
  assert.ok(printModalTsx.includes('Landscape'));
  assert.ok(printModalTsx.includes('Portrait'));
  assert.ok(printModalTsx.includes('Background graphics'));
  assert.ok(printModalTsx.includes('Open in System Preview…'));

  // Print option builders: orientation, page ranges, margins, scale, color & theme CSS
  const normLandscape = normalizePrintOptions({
    landscape: true,
    pageSize: 'Letter',
    marginPreset: 'none',
    scalePercent: 125,
    color: false,
    printBackground: true,
    pageRanges: '1-3, 5',
    copies: 2,
    deviceName: 'Office_Printer',
  });
  assert.deepEqual(parsePageRangesForPrint('1-3, 5'), [{ from: 0, to: 2 }, { from: 4, to: 4 }]);
  const css = buildPrintCss(normLandscape);
  assert.ok(css.includes('size: Letter landscape;'));
  assert.ok(css.includes('print-color-adjust: exact !important;'));
  assert.ok(css.includes('grayscale(100%)'));
  assert.ok(css.includes('[data-kinesis-no-print="true"]'));
  assert.ok(themeCss.includes('@media print'));
  assert.ok(themeCss.includes('print-color-adjust: exact !important;'));
  assert.ok(themeCss.includes('background-color: var(--bg-primary) !important;'));
  assert.ok(indexCss.includes('stroke-linecap: square;'));
  assert.ok(indexCss.includes('stroke-width: 1.85;'));

  // Full-color official brand logos & NavBrandIcon across bars/tiles (zero scrims)
  assert.ok(monoIconsTsx.includes('#FF0000'));
  assert.ok(monoIconsTsx.includes('#FF6600'));
  assert.ok(monoIconsTsx.includes('#2BC4E0'));
  assert.ok(monoIconsTsx.includes('#25D366'));
  assert.ok(monoIconsTsx.includes('#4285F4'));
  assert.ok(monoIconsTsx.includes('#10B981'));
  assert.ok(monoIconsTsx.includes('#E5A14B'));
  assert.ok(monoIconsTsx.includes('#38BDF8'));
  assert.ok(bookmarkBarTsx.includes('NavBrandIcon'));
  assert.ok(wsRailTsx.includes('NavBrandIcon'));

  // Smooth sliding active-tab pill + FLIP reorder + closing collapse
  assert.ok(themeCss.includes('.k-tab-active-pill'));
  assert.ok(themeCss.includes('@keyframes k-tab-enter'));
  assert.ok(themeCss.includes('prefers-reduced-motion: reduce'));
  assert.ok(tabStripTsx.includes('k-tab-active-pill'));
  assert.ok(tabStripTsx.includes('prevRectsRef'));
  assert.ok(tabStripTsx.includes('closingIds'));
  assert.ok(tabStripTsx.includes('ResizeObserver'));

  // Native PDF content isolation preserved
  assert.ok(pdfViewerTsx.includes('data-pdf-native="true"'));
});

test('startup isolation: deferred Autofill & MemoryGraph engines do not touch safeStorage until queried', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-defer-'));
  try {
    let keychainCalls = 0;
    const spySafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => {
        keychainCalls += 1;
        return Buffer.from(plain, 'utf8');
      },
      decryptString: (enc: Buffer) => {
        keychainCalls += 1;
        return enc.toString('utf8');
      },
    };

    const graphDir = path.join(tmpDir, 'graph');
    const afDir = path.join(tmpDir, 'af');
    const graph = new MemoryGraphEngine({ storageDir: graphDir, safeStorage: spySafeStorage, deferHydrate: true });
    const af = new AutofillEngine(afDir, spySafeStorage, false, true);
    assert.equal(keychainCalls, 0);

    // Listing empty stores still incurs zero Keychain work; saving/seeding hydrates on demand.
    assert.equal(af.listProfiles().length, 0);
    assert.equal(keychainCalls, 0);
    af.saveProfile({
      label: 'Test',
      fullName: 'Ada Lovelace',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.org',
      phone: '',
      company: '',
      address: '',
      city: '',
      state: '',
      postalCode: '',
      country: '',
      username: '',
      website: '',
    });
    assert.ok(keychainCalls >= 1);
    const beforeGraphCalls = keychainCalls;
    graph.seedSampleMemory();
    assert.ok(keychainCalls > beforeGraphCalls);
    graph.close();

    // Reopening existing encrypted stores with deferHydrate/deferLoad stays at 0 until read.
    keychainCalls = 0;
    const graph2 = new MemoryGraphEngine({ storageDir: graphDir, safeStorage: spySafeStorage, deferHydrate: true });
    const af2 = new AutofillEngine(afDir, spySafeStorage, false, true);
    assert.equal(keychainCalls, 0);
    assert.equal(af2.listProfiles().length, 1);
    assert.ok(keychainCalls >= 1);
    const beforeRead2 = keychainCalls;
    assert.ok(graph2.querySubgraph().nodes.length > 0);
    assert.ok(keychainCalls > beforeRead2);
    graph2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('time-travel engine: baseline snapshot, 6 streams, causal Why chain, What-If skip, Memory Graph link & ring-buffer cap', () => {
  const engine = new TimeTravelEngine({
    ringConfig: { maxEvents: 6, maxBytes: 16 * 1024 },
    resolveGraphNodeId: (url) => `graph:${url}`,
  });

  engine.initTabBaseline('tab-1', 'personal', {
    url: 'https://example.com',
    title: 'Example',
    capturedAt: 1000,
    viewport: { width: 1280, height: 800 },
    scroll: { x: 0, y: 0 },
    domNodes: {
      '#card': { tag: 'div', id: 'card', classes: ['idle'], text: 'Hello', attrs: { 'data-state': 'idle' } },
    },
    cssVars: { '--accent': '#E5A14B' },
    stylesheets: ['inline-sheet-0'],
    storage: { localStorage: { theme: 'dark' }, sessionStorage: {}, cookies: [] },
  });

  const e1 = engine.appendEvent('tab-1', 'personal', {
    category: 'input',
    action: 'input.click',
    target: '#btn',
    summary: 'click on #btn',
    timestamp: 1010,
  });
  const e2 = engine.appendEvent('tab-1', 'personal', {
    category: 'css',
    action: 'css.class',
    target: '#card',
    summary: '+ active',
    payload: { className: 'active', op: 'add' },
    timestamp: 1020,
  });
  const e3 = engine.appendEvent('tab-1', 'personal', {
    category: 'dom',
    action: 'dom.attr',
    target: '#card',
    summary: 'data-state=active',
    payload: { name: 'data-state', value: 'active' },
    parentSeq: e2.seq,
    timestamp: 1030,
  });
  const e4 = engine.appendEvent('tab-1', 'personal', {
    category: 'storage',
    action: 'storage.set',
    target: 'localStorage:theme',
    summary: 'localStorage.theme = light',
    payload: { scope: 'localStorage', key: 'theme', value: 'light' },
    timestamp: 1040,
  });
  const e5 = engine.appendEvent('tab-1', 'personal', {
    category: 'network',
    action: 'network.blocked',
    target: 'https://trackersimulator.org/pixel.gif',
    summary: 'Blocked tracker',
    payload: { blocked: true, rule: '||trackersimulator.org^' },
    timestamp: 1050,
  });
  engine.appendEvent('tab-1', 'personal', {
    category: 'console',
    action: 'console.warn',
    target: 'console:warn',
    summary: 'Test warning',
    payload: { level: 'warn' },
    timestamp: 1060,
  });

  assert.equal(e2.parentSeq, e1.seq);
  assert.equal(e3.parentSeq, e2.seq);

  // Full deterministic replay + scrub backward to #2
  const full = engine.replay('tab-1');
  assert.equal(full.domNodes['#card'].attrs['data-state'], 'active');
  assert.ok(full.domNodes['#card'].classes.includes('active'));
  assert.equal(full.storage.localStorage.theme, 'light');
  assert.equal(full.networkEntries.length, 1);
  assert.equal(full.networkEntries[0].blocked, true);
  assert.equal(full.consoleEntries.length, 1);
  assert.ok(full.memoryNodes.some((n) => n.graphNodeId === 'graph:https://example.com'));
  assert.ok(full.memoryNodes.some((n) => n.id === e5.memoryNodeId && n.retained === false));

  const scrubbed = engine.replay('tab-1', { uptoSeq: e2.seq });
  assert.equal(scrubbed.domNodes['#card'].attrs['data-state'], 'idle');
  assert.equal(scrubbed.storage.localStorage.theme, 'dark');

  // Non-destructive What-If skip: skipping e2 & e4 restores idle class and dark theme without mutating log
  const whatIf = engine.replay('tab-1', { skippedSeqs: [e2.seq, e4.seq] });
  assert.equal(whatIf.skippedCount, 2);
  assert.equal(whatIf.domNodes['#card'].classes.includes('active'), false);
  assert.equal(whatIf.storage.localStorage.theme, 'dark');
  assert.equal(engine.replay('tab-1').storage.localStorage.theme, 'light');

  // Causal 'Why' Inspector traces #3 -> #2 -> #1 and flags skipped ancestors
  const why = engine.explainWhy('tab-1', e3.seq, [e2.seq]);
  assert.deepEqual(why.chain.map((l) => l.seq), [e3.seq, e2.seq, e1.seq]);
  assert.equal(why.chain[1].skipped, true);
  assert.ok(why.explanation.includes('[SKIPPED]'));

  // Ring-buffer cap evicts oldest delta and rolls baseline forward deterministically
  engine.appendEvent('tab-1', 'personal', {
    category: 'css',
    action: 'css.var',
    target: '--accent',
    summary: '--accent: #4DAE7E',
    payload: { value: '#4DAE7E' },
    timestamp: 1070,
  });
  const snap = engine.getSnapshot('tab-1', 'personal');
  assert.equal(snap.events.length, 6);
  assert.equal(snap.evictedCount, 1);
  assert.equal(snap.derived.cssVars['--accent'], '#4DAE7E');

  // Solid non-glass UI + password redaction checks
  const panelTsx = fs.readFileSync(path.resolve('src/renderer/components/TimeTravelPanel.tsx'), 'utf8');
  assert.equal(/backdrop-filter/i.test(panelTsx), false);
  assert.ok(panelTsx.includes('var(--surface-base)'));
  assert.ok(panelTsx.includes('var(--surface-elevated)'));
  const capScript = buildTimeTravelCaptureScript();
  assert.ok(capScript.includes("type === 'password'"));
  assert.ok(capScript.includes('[redacted]'));
});

test('voice search in-process macOS transcriber & global soft rounded UI tokens', async () => {
  const wav = encodeMonoWav16k([new Float32Array(1600).fill(0.1)], 16000);
  let calledPath = '';
  let calledLocale = '';
  const engine = new VoiceEngine({
    nativeMacTranscriber: async (wavPath, locale) => {
      calledPath = wavPath;
      calledLocale = locale;
      assert.equal(fs.existsSync(wavPath), true);
      return { ok: true, text: 'open github' };
    },
  });
  const okRes = await engine.transcribeWav(wav, 'en-US');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.text, 'open github');
  assert.equal(calledLocale, 'en-US');
  assert.equal(fs.existsSync(calledPath), false);

  const deniedEngine = new VoiceEngine({
    nativeMacTranscriber: async () => ({
      ok: false,
      code: 'NOT_ALLOWED',
      error: 'Speech recognition denied for Kinesis.',
    }),
  });
  const deniedRes = await deniedEngine.transcribeWav(wav, 'en-US');
  assert.equal(deniedRes.ok, false);
  assert.equal(deniedRes.code, 'NOT_ALLOWED');
  assert.equal(deniedRes.fallbackAllowed, true);

  const cefMainMm = fs.readFileSync(path.resolve('native/kinesis-cef/main.mm'), 'utf8');
  assert.ok(cefMainMm.includes('shell.transcribeSpeech'));
  assert.ok(cefMainMm.includes('host.transcribeResult'));
  assert.ok(cefMainMm.includes('RunSpeechRecognitionAttempt(reqId, pcmBuffer, localeStr, NO, triedLocaleFallback, isProbeMode)'));

  const swiftHelper = fs.readFileSync(path.resolve('native/macos/kinesis-speech.swift'), 'utf8');
  assert.ok(swiftHelper.includes('startRecognition(preferOnDevice: false'));

  const themeCss = fs.readFileSync(path.resolve('src/renderer/theme.css'), 'utf8');
  assert.ok(themeCss.includes('--radius-card: 1.25rem;'));
  assert.ok(themeCss.includes('--radius-panel: 1.5rem;'));
  assert.ok(themeCss.includes('--radius-control: 0.9375rem;'));
  const bookmarksTsx = fs.readFileSync(path.resolve('src/renderer/views/BookmarksView.tsx'), 'utf8');
  assert.ok(bookmarksTsx.includes('rounded-[var(--radius-card)]'));
  assert.ok(bookmarksTsx.includes('!rounded-full'));
  assert.ok(bookmarksTsx.includes('box-border grid w-full grid-cols-1 gap-2.5 rounded-[var(--radius-card)] px-4 py-3'));
  assert.ok(bookmarksTsx.includes('box-border flex w-full items-center justify-between gap-3 rounded-[var(--radius-card)] px-4 py-3'));
  assert.equal(bookmarksTsx.includes('rounded-[var(--radius-panel)]'), false);

  // Clean speech fallback UI: 6.5s timeout, web speech fallback, no error banner or raw codes
  const newTabTsx = fs.readFileSync(path.resolve('src/renderer/views/NewTabView.tsx'), 'utf8');
  const voiceHookTs = fs.readFileSync(path.resolve('src/renderer/hooks/useVoiceSearch.ts'), 'utf8');
  assert.equal(newTabTsx.includes('detailText'), false);
  assert.equal(newTabTsx.includes('crashLogPath'), false);
  assert.equal(newTabTsx.includes('role="alert"'), false);
  assert.equal(voiceHookTs.includes('detailText'), false);
  assert.equal(voiceHookTs.includes('crashLogPath'), false);
  assert.ok(voiceHookTs.includes('LOCAL_TRANSCRIBE_TIMEOUT_MS = 6500'));
  assert.ok(voiceHookTs.includes('runWithSilentSpeechFallback'));
  assert.ok(voiceHookTs.includes('computeEqualizerBands'));
  assert.ok(voiceHookTs.includes('startLive'));
  assert.ok(voiceHookTs.includes('onVoiceEvent'));
  assert.equal(voiceHookTs.includes('Switching to web speech recognition…'), false);
  assert.ok(voiceHookTs.includes('rec.interimResults = true'));
  assert.ok(voiceHookTs.includes('createAnalyser()'));
  assert.ok(voiceHookTs.includes('getByteFrequencyData'));
  assert.ok(voiceHookTs.includes('getByteTimeDomainData'));
  assert.equal(voiceHookTs.includes('console.warn('), false);
  assert.equal(voiceHookTs.includes('console.error('), false);
  assert.ok(cefMainMm.includes('6500 * NSEC_PER_MSEC'));
  assert.ok(cefMainMm.includes('shell.voiceStart'));
  assert.ok(cefMainMm.includes('AVAudioEngine'));
  assert.ok(cefMainMm.includes('ComputeGoertzelBand'));

  // 1. Noise-gate equalizer verification: silent/ambient stays flat; voice modulates proportionally by pitch & volume
  const quietTime = new Uint8Array(128).fill(128);
  const ambientTime = new Uint8Array(128).fill(129); // ~0.0078 RMS (< 0.015 gate)
  const loudFreq = new Uint8Array(64).fill(200);
  assert.deepEqual(computeEqualizerBands(quietTime, loudFreq).bands, SILENT_EQ_LEVELS);
  assert.equal(computeEqualizerBands(quietTime, loudFreq).speaking, false);
  assert.equal(computeEqualizerBands(ambientTime, loudFreq, NOISE_GATE_RMS_THRESHOLD).speaking, false);
  assert.deepEqual(computeEqualizerBands(ambientTime, loudFreq, NOISE_GATE_RMS_THRESHOLD).bands, SILENT_EQ_LEVELS);

  const voiceTime = new Uint8Array(128).map((_, i) => (i % 2 === 0 ? 156 : 100)); // ~0.218 RMS
  const lowPitchFreq = new Uint8Array(64).fill(20);
  lowPitchFreq[1] = 220;
  lowPitchFreq[2] = 210;
  const lowFrame = computeEqualizerBands(voiceTime, lowPitchFreq);
  assert.equal(lowFrame.speaking, true);
  assert.ok(lowFrame.bands[0] > lowFrame.bands[4]);

  const highPitchFreq = new Uint8Array(64).fill(20);
  for (let b = 18; b < 28; b += 1) highPitchFreq[b] = 230;
  const highFrame = computeEqualizerBands(voiceTime, highPitchFreq);
  assert.equal(highFrame.speaking, true);
  assert.ok(highFrame.bands[4] > highFrame.bands[0]);

  // Immediately returns flat resting state when silence resumes
  assert.deepEqual(computeEqualizerBands(quietTime, highPitchFreq).bands, SILENT_EQ_LEVELS);

  // 2. Simulated primary-engine timeout switches silently to Web Speech API with debug-only logging
  let fallbackTriggered = 0;
  const debugMessages: Array<{ msg: string; detail?: Record<string, unknown> }> = [];
  const timeoutResult = await runWithSilentSpeechFallback({
    timeoutMs: 40,
    runPrimary: () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ ok: true, text: 'late primary' }), 180);
      }),
    runWebSpeechFallback: async () => ({ ok: true, text: 'open mdn docs' }),
    onFallbackStart: () => {
      fallbackTriggered += 1;
    },
    logDebug: (msg, detail) => {
      debugMessages.push({ msg, detail });
    },
  });
  assert.equal(fallbackTriggered, 1);
  assert.equal(timeoutResult.ok, true);
  assert.equal(timeoutResult.text, 'open mdn docs');
  assert.equal(debugMessages.length, 1);
  assert.equal(debugMessages[0].detail?.code, 'TIMEOUT');
});

test('cross-platform host, lazy bundle splitting, opt-in time-travel & completed daemon handlers', async () => {
  const viteConfig = fs.readFileSync(path.resolve('vite.config.ts'), 'utf8');
  const appTsx = fs.readFileSync(path.resolve('src/renderer/App.tsx'), 'utf8');
  const ttCapture = buildTimeTravelCaptureScript();
  const daemonTs = fs.readFileSync(path.resolve('src/host/engine-daemon.ts'), 'utf8');
  const cryptoStoreTs = fs.readFileSync(path.resolve('src/engine/storage/crypto-store.ts'), 'utf8');
  const cmakeTxt = fs.readFileSync(path.resolve('native/kinesis-cef/CMakeLists.txt'), 'utf8');
  const cefClient = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_client.mm'), 'utf8');
  const releaseYml = fs.readFileSync(path.resolve('.github/workflows/release.yml'), 'utf8');
  const settingsTsx = fs.readFileSync(path.resolve('src/renderer/views/SettingsView.tsx'), 'utf8');

  // Phase 1: bundle splitting, lazy-loaded views, dev-origin gated Time-Travel capture, clean labels
  assert.ok(viteConfig.includes('rolldownOptions'));
  assert.ok(viteConfig.includes('codeSplitting'));
  assert.ok(appTsx.includes('lazy(() =>'));
  assert.ok(appTsx.includes('<Suspense fallback={<ViewFallback />}>'));
  assert.ok(ttCapture.includes('__KINESIS_TT_ARM__'));
  assert.ok(ttCapture.includes('isDevOrigin()'));
  assert.ok(settingsTsx.includes('label="Host Runtime"'));

  // Phase 2: real handlers replacing stubs + delta IPC throttling
  assert.equal(daemonTs.includes('Dispatched to native WKWebView.'), false);
  assert.equal(daemonTs.includes('Autofill injection pending host tab.'), false);
  assert.equal(daemonTs.includes('ephemeralForTests: true'), false);
  assert.ok(daemonTs.includes('HostVaultSafeStorage'));
  assert.ok(daemonTs.includes('resolveDefaultUserDataDir'));
  assert.ok(daemonTs.includes('scheduleTabsSync'));
  assert.ok(daemonTs.includes('buildAutofillInjectScript'));
  assert.ok(daemonTs.includes('buildUndoAutofillScript'));
  assert.ok(daemonTs.includes('buildLinkHintsToggleScript'));
  assert.ok(daemonTs.includes('buildMinimapSnapshotScript'));
  assert.ok(daemonTs.includes('shell.downloadAction'));
  assert.ok(daemonTs.includes('host.evalResult'));
  assert.ok(daemonTs.includes('host.downloadUpdated'));
  assert.equal(cryptoStoreTs.includes('Electron safeStorage'), false);

  // Phase 3 & 4: cross-platform CEF host scaffolding, OS vault, CMake branches & CI pipeline
  for (const rel of [
    'native/kinesis-cef/kinesis_platform.h',
    'native/kinesis-cef/kinesis_loopback.h',
    'native/kinesis-cef/platform_mac.mm',
    'native/kinesis-cef/platform_win.cpp',
    'native/kinesis-cef/platform_linux.cpp',
    'native/kinesis-cef/kinesis_main_cross.cc',
    'scripts/stage-node.mjs',
    'scripts/build-cef-win.mjs',
    'scripts/build-cef-linux.mjs',
  ]) {
    assert.equal(fs.existsSync(path.resolve(rel)), true, `Missing ${rel}`);
  }
  assert.ok(cmakeTxt.includes('if(APPLE)'));
  assert.ok(cmakeTxt.includes('elseif(WIN32)'));
  assert.ok(cmakeTxt.includes('ADD_LOGICAL_TARGET("libcef_lib"'));
  assert.ok(cmakeTxt.includes('-framework Security'));
  assert.ok(cefClient.includes('kChUaPlatformHeader'));
  assert.ok(cefClient.includes('OnDownloadUpdatedEvent'));
  assert.ok(releaseYml.includes('build-cef-win.mjs'));
  assert.ok(releaseYml.includes('build-cef-linux.mjs'));
  assert.ok(releaseYml.includes('cef_platform: windows64'));
  assert.ok(releaseYml.includes('cef_platform: linux64'));

  // Regression lock: never emit empty privacy headers via SetHeaderByName("", true) (breaks CORS on FB/YT)
  assert.equal(cefClient.includes('SetHeaderByName("X-Client-Data", ""'), false);
  assert.equal(cefClient.includes('SetHeaderByName("Sec-CH-UA-Arch", ""'), false);
  assert.ok(cefClient.includes('headers.erase(it)'));
  assert.ok(cefClient.includes('RT_MAIN_FRAME || rtypeHdr == RT_SUB_FRAME'));
  // Regression lock: never use eval() inside shell.evalInTab (blocked by CSP/Trusted Types on FB/YT)
  const mainMm = fs.readFileSync(path.resolve('native/kinesis-cef/main.mm'), 'utf8');
  assert.equal(mainMm.includes('(0,eval)('), false);
  assert.equal(
    fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_main_cross.cc'), 'utf8').includes('(0,eval)('),
    false
  );
  // Regression lock: skip script injection into non-http(s) sandboxed frames (e.g. about:blank)
  assert.ok(
    fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_helper.cc'), 'utf8').includes('frameUrl.rfind("http://", 0)')
  );

  // YouTube & EasyList upgraded ad blocker checks
  assert.equal(buildAdShieldScript(false, '.ad{}', []), '');
  const adScript = buildAdShieldScript(true, 'ytd-ad-slot-renderer{display:none}', ['example.com']);
  new Function(adScript); // must parse cleanly as JS
  assert.ok(adScript.includes('ytp-ad-skip-button'));
  assert.ok(adScript.includes('ad-showing'));
  assert.ok(adScript.includes('savedMute'));
  assert.ok(adScript.includes('savedRate'));
  assert.equal(adScript.includes('innerHTML'), false);
  assert.equal(adScript.includes('eval('), false);
  const privacySrc = fs.readFileSync(path.resolve('src/core/privacy/PrivacyEngine.ts'), 'utf8');
  assert.ok(privacySrc.includes('extractSafeAdblockerDomains'));
  assert.ok(privacySrc.includes('getCosmeticCssForUrl'));
  assert.ok(privacySrc.includes("'googlevideo.com'"));
  assert.ok(privacySrc.includes("'fbcdn.net'"));
  assert.ok(privacySrc.includes('ytd-ad-slot-renderer'));
  const sharedH = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_shared.h'), 'utf8');
  assert.ok(sharedH.includes('std::unordered_map<std::string, std::string> domainMap'));
  assert.ok(sharedH.includes('sharedEasylist'));
  assert.ok(sharedH.includes('ParseEasylistSet'));
  assert.equal(adScript.includes('offsetParent'), false);
  assert.ok(adScript.includes('yt-navigate-finish'));
  assert.ok(adScript.includes('yt-navigate-start'));
  assert.ok(adScript.includes('popstate'));
  assert.ok(adScript.includes('timeupdate'));
  assert.ok(adScript.includes('ratechange'));
  assert.ok(adScript.includes('savedVolume'));
  assert.ok(adScript.includes('lastSeekedDuration'));
  assert.ok(adScript.includes("getElementById('movie_player')"));
  assert.ok(adScript.includes('ytInitialPlayerResponse'));
  assert.ok(adScript.includes('/youtubei/v1/player'));
  assert.ok(adScript.includes('adBreakParams'));
  assert.ok(adScript.includes('adsConfig'));
  assert.ok(adScript.includes('__KINESIS_YT_AD_DIAG__'));
  assert.equal(adScript.includes('setInterval('), false);
  // Regression lock: no visible fast-motion playbackRate speedup during ads; mask video instead
  assert.equal(adScript.includes('playbackRate = 16'), false);
  assert.equal(adScript.includes('yt-ad-speedup'), false);
  assert.ok(adScript.includes('__kinesis_ad_mask__'));
  assert.ok(adScript.includes('opacity:0 !important'));

  // Confirm C++ native block matcher includes YouTube mid-roll/ad-break/tracking endpoints
  const contentRulesSrc = fs.readFileSync(path.resolve('src/host/content-rules.ts'), 'utf8');
  for (const ep of ['/api/stats/ads', '/get_midroll_info', '/ptracking', '/youtubei/v1/player/ad_break']) {
    assert.ok(contentRulesSrc.includes(`'${ep}'`), `Missing ${ep} in content-rules.ts`);
  }

  // Runtime behavior verification of YouTube MAIN-world response sanitization in isolated sandbox
  const mockListeners = new Map<string, Array<() => void>>();
  class MockResponse extends Response {}
  const mockWin: Record<string, unknown> = {
    location: { protocol: 'https:', hostname: 'www.youtube.com', href: 'https://www.youtube.com/watch?v=abc' },
    postMessage: () => {},
    addEventListener: (ev: string, fn: () => void) => {
      const arr = mockListeners.get(ev) ?? [];
      arr.push(fn);
      mockListeners.set(ev, arr);
    },
    fetch: async (url: string) => {
      if (url.includes('bad=1')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: new Headers({ 'content-type': 'application/json' }),
          clone() {
            return { json: async () => { throw new SyntaxError('Unexpected token'); } };
          },
        };
      }
      if (url.includes('/youtubei/v1/player')) {
        return new MockResponse(
          JSON.stringify({
            adPlacements: [{ a: 1 }],
            playerAds: [{ b: 2 }],
            adSlots: [{ c: 3 }],
            adBreakParams: 'midroll=1',
            playerConfig: { adsConfig: { enable: true }, audioConfig: { loudnessDb: -3 } },
            playerResponse: { adPlacements: [{ nested: true }], videoDetails: { nested: 'ok' } },
            streamingData: { formats: ['vp9'] },
            videoDetails: { title: 'Keep Me' },
            captions: { lang: 'en' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new MockResponse('{"browse":true}', { status: 200 });
    },
  };
  const mockDoc = {
    documentElement: { appendChild: () => {} },
    head: { appendChild: () => {} },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ id: '', textContent: '' }),
    addEventListener: (ev: string, fn: () => void) => {
      const arr = mockListeners.get(ev) ?? [];
      arr.push(fn);
      mockListeners.set(ev, arr);
    },
  };
  const runner = new Function(
    'window',
    'document',
    'location',
    'console',
    'Response',
    'Headers',
    'XMLHttpRequest',
    'MutationObserver',
    'setTimeout',
    'clearTimeout',
    'performance',
    buildAdShieldScript(true, 'ytd-ad-slot-renderer{display:none}', [])
  );
  runner(
    mockWin,
    mockDoc,
    mockWin.location,
    { debug: () => {} },
    MockResponse,
    Headers,
    undefined,
    undefined,
    setTimeout,
    clearTimeout,
    performance
  );
  const fetchAfterFirst = mockWin.fetch;
  const jsonAfterFirst = MockResponse.prototype.json;
  // Calling twice must NOT double-wrap hooks
  runner(
    mockWin,
    mockDoc,
    mockWin.location,
    { debug: () => {} },
    MockResponse,
    Headers,
    undefined,
    undefined,
    setTimeout,
    clearTimeout,
    performance
  );
  assert.equal(mockWin.fetch, fetchAfterFirst);
  assert.equal(MockResponse.prototype.json, jsonAfterFirst);

  mockWin.ytInitialPlayerResponse = {
    adPlacements: [{ x: 1 }],
    playerAds: [{ y: 2 }],
    adSlots: [{ z: 3 }],
    adBreakParams: 'mid=1',
    playerConfig: { adsConfig: { active: true }, hlsManifestUrl: 'ok' },
    streamingData: { ok: true },
    videoDetails: { title: 'Demo' },
    captions: { tracks: [] },
  };
  const ytResp = mockWin.ytInitialPlayerResponse as Record<string, unknown>;
  assert.equal('adPlacements' in ytResp, false);
  assert.equal('playerAds' in ytResp, false);
  assert.equal('adSlots' in ytResp, false);
  assert.equal('adBreakParams' in ytResp, false);
  assert.equal('adsConfig' in (ytResp.playerConfig as Record<string, unknown>), false);
  assert.equal((ytResp.playerConfig as Record<string, unknown>).hlsManifestUrl, 'ok');
  assert.deepEqual(ytResp.streamingData, { ok: true });
  assert.deepEqual(ytResp.videoDetails, { title: 'Demo' });
  assert.deepEqual(ytResp.captions, { tracks: [] });

  const mockFetch = mockWin.fetch as (u: string) => Promise<Response>;
  const playerRes = await mockFetch('https://www.youtube.com/youtubei/v1/player?key=test');
  const playerJson = (await playerRes.json()) as Record<string, unknown>;
  assert.equal('adPlacements' in playerJson, false);
  assert.equal('playerAds' in playerJson, false);
  assert.equal('adSlots' in playerJson, false);
  assert.equal('adBreakParams' in playerJson, false);
  assert.equal('adsConfig' in (playerJson.playerConfig as Record<string, unknown>), false);
  assert.deepEqual((playerJson.playerConfig as Record<string, unknown>).audioConfig, { loudnessDb: -3 });
  assert.equal('adPlacements' in (playerJson.playerResponse as Record<string, unknown>), false);
  assert.equal((playerJson.playerResponse as Record<string, unknown>).videoDetails !== undefined, true);
  assert.deepEqual(playerJson.streamingData, { formats: ['vp9'] });
  assert.deepEqual(playerJson.videoDetails, { title: 'Keep Me' });
  assert.deepEqual(playerJson.captions, { lang: 'en' });

  // Response.prototype.json hook strips aliased/pre-captured player responses directly
  const aliasedResp = new MockResponse(
    JSON.stringify({ adPlacements: [{ direct: 1 }], videoDetails: { ok: true } }),
    { status: 200 }
  );
  Object.defineProperty(aliasedResp, 'url', { value: 'https://www.youtube.com/youtubei/v1/player?aliased=1' });
  const aliasedJson = (await aliasedResp.json()) as Record<string, unknown>;
  assert.equal('adPlacements' in aliasedJson, false);
  assert.deepEqual(aliasedJson.videoDetails, { ok: true });

  const diag = mockWin.__KINESIS_YT_AD_DIAG__ as {
    mainWorldAttached: boolean;
    strippedPayloads: number;
    hooks: Record<string, boolean>;
  };
  assert.equal(diag.mainWorldAttached, true);
  assert.equal(diag.hooks.initialPlayer, true);
  assert.equal(diag.hooks.fetch, true);
  assert.equal(diag.hooks.responseJson, true);
  assert.equal(diag.strippedPayloads, 3);

  // Malformed JSON must pass through untouched without throwing
  const badRes = await mockFetch('https://www.youtube.com/youtubei/v1/player?bad=1');
  assert.equal(badRes.ok, true);
  // Non-player endpoints pass through untouched
  const browseRes = await mockFetch('https://www.youtube.com/youtubei/v1/browse');
  assert.equal(await browseRes.text(), '{"browse":true}');
});

test('built-in theme-adaptive wallpapers: assets exist, map cleanly to dark/light themes, meet AA contrast & zero violet', () => {
  const expected = [
    { id: 'sage-hills', file: 'sage-hills.jpg', mode: 'dark' },
    { id: 'terracotta-dunes', file: 'terracotta-dunes.jpg', mode: 'dark' },
    { id: 'graphite-folds', file: 'graphite-folds.jpg', mode: 'dark' },
    { id: 'coastal-horizon', file: 'coastal-horizon.jpg', mode: 'dark' },
    { id: 'dusty-twilight', file: 'dusty-twilight.jpg', mode: 'dark' },
    { id: 'natural-linen', file: 'natural-linen.jpg', mode: 'light' },
  ] as const;

  for (const item of expected) {
    const assetPath = path.resolve('public/wallpapers', item.file);
    assert.equal(fs.existsSync(assetPath), true, `Missing wallpaper asset ${item.file}`);
    assert.ok(fs.statSync(assetPath).size > 10_000, `Wallpaper asset ${item.file} looks empty`);

    const preset = WALLPAPER_PRESETS.find((p) => p.id === item.id);
    assert.ok(preset, `Missing preset ${item.id}`);
    assert.equal(preset.imageUrl, `./wallpapers/${item.file}`);
    assert.equal(preset.mode, item.mode);
    assert.ok(preset.themeId, `Missing themeId on ${item.id}`);

    const theme = WALLPAPER_THEME_PRESETS.find((t) => t.id === preset.themeId);
    assert.ok(theme, `Missing derived theme ${preset.themeId}`);
    assert.equal(theme.mode, item.mode);
    assert.ok(getContrastRatio(theme.textPrimary, theme.bgBase) >= 7, `${item.id} primary/base contrast`);
    assert.ok(getContrastRatio(theme.textPrimary, theme.bgSurface) >= 7, `${item.id} primary/surface contrast`);
    assert.ok(getContrastRatio(theme.textSecondary, theme.bgBase) >= 4.5, `${item.id} secondary/base contrast`);
    assert.ok(getContrastRatio(theme.textSecondary, theme.bgSurface) >= 4.5, `${item.id} secondary/surface contrast`);
    assert.equal(/#A78BFA|#818CF8|#6366F1|#8B5CF6/i.test(JSON.stringify(theme)), false);
  }

  // Appearance config layer validates color overrides, clamps dim/blur, and resolves preset/source shorthand
  const baseLight = WALLPAPER_THEME_PRESETS.find((t) => t.id === 'wp-natural-linen')!;
  const overridden = resolveThemeWithOverrides(baseLight, {
    mode: 'light',
    accent: '#9A6E4E',
    bgBase: 'not-a-color',
    bgSurface: '#F5EFE4',
  });
  assert.equal(overridden.accent, '#9A6E4E');
  assert.equal(overridden.bgBase, baseLight.bgBase);
  assert.equal(overridden.bgSurface, '#F5EFE4');

  const resolvedWp = resolveWallpaperFromConfig(DEFAULT_SETTINGS.wallpaper, {
    source: 'sage-hills',
    dimOpacity: 2.5,
    blurPx: 99,
  });
  assert.equal(resolvedWp.enabled, true);
  assert.equal(resolvedWp.mode, 'gradient');
  assert.equal(resolvedWp.presetId, 'sage-hills');
  assert.equal(resolvedWp.dimOpacity, 0.92);
  assert.equal(resolvedWp.blurPx, 32);

  const customUrlWp = resolveWallpaperFromConfig(DEFAULT_SETTINGS.wallpaper, {
    source: 'kinesis-media://wallpaper/custom.jpg',
    dimOpacity: -1,
  });
  assert.equal(customUrlWp.mode, 'image');
  assert.equal(customUrlWp.customImageUrl, 'kinesis-media://wallpaper/custom.jpg');
  assert.equal(customUrlWp.dimOpacity, 0);
});

test('downloads page: routing, corrupt-state sanitization, filtering, local persistence & UI rendering', () => {
  // 1. Route & alias resolution
  assert.equal(resolveOmniboxInput('kinesis://downloads'), 'kinesis://downloads');
  assert.equal(resolveOmniboxInput('chrome://downloads'), 'kinesis://downloads');
  assert.equal(resolveOmniboxInput('about://downloads'), 'kinesis://downloads');
  assert.equal(resolveOmniboxInput('@downloads'), 'kinesis://downloads');
  assert.equal(resolveOmniboxInput('/downloads'), 'kinesis://downloads');
  assert.equal(getInternalRoute('kinesis://downloads'), 'downloads');

  // 2. Sanitization gracefully handles missing/corrupted values
  assert.deepEqual(sanitizeDownloadHistory(null), []);
  assert.deepEqual(sanitizeDownloadHistory('broken'), []);
  const sanitized = sanitizeDownloadHistory([
    null,
    { bad: true },
    {
      id: 'dl-corrupt',
      filename: '',
      url: 'https://example.org/file.zip',
      totalBytes: -5,
      receivedBytes: Number.NaN,
      state: 'mystery',
      startedAt: -10,
      workspaceId: '',
    },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].filename, 'download');
  assert.equal(sanitized[0].state, 'interrupted');
  assert.equal(sanitized[0].totalBytes, 0);
  assert.equal(sanitized[0].receivedBytes, 0);
  assert.equal(sanitized[0].workspaceId, 'personal');

  // 3. Filtering, domain formatting, status labels & retry eligibility
  const sample: DownloadItem[] = [
    {
      id: 'dl-1',
      filename: 'kinesis-report.pdf',
      url: 'https://www.docs.example.com/files/kinesis-report.pdf',
      savePath: '/tmp/kinesis-report.pdf',
      totalBytes: 2048,
      receivedBytes: 2048,
      state: 'completed',
      startedAt: 1700000000000,
      workspaceId: 'personal',
    },
    {
      id: 'dl-2',
      filename: 'bundle.tar.gz',
      url: 'https://releases.kinesis.dev/bundle.tar.gz',
      savePath: '/tmp/bundle.tar.gz',
      totalBytes: 1000,
      receivedBytes: 500,
      state: 'progressing',
      startedAt: 1700000100000,
      workspaceId: 'work',
    },
    {
      id: 'dl-3',
      filename: 'failed-archive.zip',
      url: 'https://cdn.example.net/failed-archive.zip',
      savePath: '',
      totalBytes: 4096,
      receivedBytes: 1024,
      state: 'interrupted',
      startedAt: 1700000200000,
      workspaceId: 'personal',
    },
    {
      id: 'dl-4',
      filename: 'canceled-image.png',
      url: 'javascript:alert(1)',
      savePath: '',
      totalBytes: 512,
      receivedBytes: 0,
      state: 'cancelled',
      startedAt: 1700000300000,
      workspaceId: 'research',
    },
  ];
  assert.equal(formatDownloadDomain(sample[0].url), 'docs.example.com');
  assert.equal(getDownloadStatusMeta('completed').label, 'Completed');
  assert.equal(getDownloadStatusMeta('progressing').label, 'In Progress');
  assert.equal(getDownloadStatusMeta('interrupted').label, 'Failed');
  assert.equal(getDownloadStatusMeta('cancelled').label, 'Canceled');
  assert.equal(canRetryDownload(sample[0]), false);
  assert.equal(canRetryDownload(sample[1]), false);
  assert.equal(canRetryDownload(sample[2]), true);
  assert.equal(canRetryDownload(sample[3]), false);

  assert.equal(filterDownloads(sample, '', 'all').length, 4);
  assert.equal(filterDownloads(sample, '', 'completed').length, 1);
  assert.equal(filterDownloads(sample, 'docs.example.com', 'all')[0].id, 'dl-1');
  assert.equal(filterDownloads(sample, 'archive', 'interrupted')[0].id, 'dl-3');
  assert.equal(filterDownloads(sample, 'missing', 'all').length, 0);

  // 4. Local-first StorageEngine persistence & corrupt downloads recovery
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-dl-'));
  try {
    const store = new StorageEngine(tmpDir);
    store.upsertDownload(sample[0]);
    store.upsertDownload(sample[1]);
    store.upsertDownload(sample[2]);
    store.flushSync();

    const reloaded = new StorageEngine(tmpDir);
    assert.equal(reloaded.getDownloads().length, 3);
    reloaded.removeDownload('dl-3');
    assert.equal(reloaded.getDownloads().some((d) => d.id === 'dl-3'), false);
    reloaded.clearCompletedDownloads();
    assert.deepEqual(reloaded.getDownloads().map((d) => d.id), ['dl-2']);
    reloaded.clearAllDownloads();
    assert.equal(reloaded.getDownloads().length, 0);
    reloaded.flushSync();

    fs.writeFileSync(
      path.join(tmpDir, 'kinesis-state.json'),
      JSON.stringify({ downloads: 'corrupted' }),
      'utf-8'
    );
    const recovered = new StorageEngine(tmpDir);
    assert.deepEqual(recovered.getDownloads(), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 5. Navigation wiring checks
  assert.ok(fs.readFileSync(path.resolve('src/renderer/App.tsx'), 'utf8').includes("internalRoute === 'downloads'"));
  assert.ok(fs.readFileSync(path.resolve('src/renderer/components/BookmarkBar.tsx'), 'utf8').includes('INTERNAL_ROUTES.downloads.url'));
  assert.ok(fs.readFileSync(path.resolve('src/renderer/components/OmniboxBar.tsx'), 'utf8').includes('INTERNAL_ROUTES.downloads.url'));
  assert.ok(fs.readFileSync(path.resolve('src/renderer/components/DownloadsPopover.tsx'), 'utf8').includes('Open Downloads Page'));
  assert.ok(fs.readFileSync(path.resolve('src/renderer/components/CommandPalette.tsx'), 'utf8').includes('INTERNAL_ROUTES.downloads.url'));
});

test('moon/sun theme icons & macOS Keychain safety guard', () => {
  const settings = fs.readFileSync(path.resolve('src/renderer/views/SettingsView.tsx'), 'utf8');
  const newTab = fs.readFileSync(path.resolve('src/renderer/views/NewTabView.tsx'), 'utf8');
  const plugins = fs.readFileSync(path.resolve('src/renderer/views/PluginsView.tsx'), 'utf8');
  const palette = fs.readFileSync(path.resolve('src/renderer/components/CommandPalette.tsx'), 'utf8');
  for (const [name, src] of [
    ['SettingsView', settings],
    ['NewTabView', newTab],
    ['PluginsView', plugins],
    ['CommandPalette', palette],
  ] as const) {
    assert.ok(src.includes('<Sun') && src.includes('<Moon'), `${name} should use Sun/Moon icons`);
    assert.equal(src.includes('{preset.mode}'), false, `${name} should not render raw mode text`);
    assert.equal(src.includes('mode.toUpperCase()'), false, `${name} should not render uppercase mode text`);
  }
  const macPlatform = fs.readFileSync(path.resolve('native/kinesis-cef/platform_mac.mm'), 'utf8');
  assert.ok(macPlatform.includes('st != errSecItemNotFound'));
  assert.equal(macPlatform.includes('SecItemUpdate('), false);
});

test('stability & teardown locks: autorelease pool, alive guards, loopback drain, SIGPIPE, daemon flush & GPU pass-through', () => {
  const sharedH = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_shared.h'), 'utf8');
  const loopbackH = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_loopback.h'), 'utf8');
  const browserH = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_browser.h'), 'utf8');
  const clientMm = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_client.mm'), 'utf8');
  const helperCc = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_helper.cc'), 'utf8');
  const mainMm = fs.readFileSync(path.resolve('native/kinesis-cef/main.mm'), 'utf8');
  const crossCc = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_main_cross.cc'), 'utf8');
  const daemonTs = fs.readFileSync(path.resolve('src/host/engine-daemon.ts'), 'utf8');
  const storageTs = fs.readFileSync(path.resolve('src/core/storage/StorageEngine.ts'), 'utf8');

  // P0: pure C++ JsonEncodeString, GPU env/settings helpers, no CEF JsonEncodeString in hosts
  assert.ok(sharedH.includes('inline std::string JsonEncodeString'));
  assert.ok(sharedH.includes('IsHardwareAccelerationDisabled'));
  assert.ok(sharedH.includes('ParseGpuSwitchesFromEnv'));
  assert.equal(mainMm.includes('static std::string JsonEncodeString'), false);
  assert.equal(crossCc.includes('std::string JsonEncodeString'), false);

  // P0: loopback SO_RCVTIMEO, MSG_NOSIGNAL / SO_NOSIGPIPE, worker drain in Stop()
  assert.ok(loopbackH.includes('SO_RCVTIMEO'));
  assert.ok(loopbackH.includes('SO_NOSIGPIPE'));
  assert.ok(loopbackH.includes('MSG_NOSIGNAL'));
  assert.ok(loopbackH.includes('activeWorkers_'));
  assert.ok(loopbackH.includes('workersCv_.wait'));

  // P0: shared atomic<bool> alive guards across client, macOS host, and Win/Linux host
  assert.ok(browserH.includes('std::shared_ptr<std::atomic<bool>> alive'));
  assert.ok(clientMm.includes('alive_->load()'));
  assert.ok(mainMm.includes('std::signal(SIGPIPE, SIG_IGN)'));
  assert.ok(crossCc.includes('std::signal(SIGPIPE, SIG_IGN)'));
  assert.ok(mainMm.includes('Inner autorelease pool drains'));
  assert.ok(mainMm.includes('alive->exchange(false)'));
  assert.ok(crossCc.includes('alive->exchange(false)'));

  // P0: V8 context null check in helper
  assert.ok(helperCc.includes('auto ctx = CefV8Context::GetCurrentContext();'));
  assert.ok(helperCc.includes('if (ctx)'));

  // P1: daemon flushes storage + memoryEngine, cross-platform host waits before TerminateProcess/SIGKILL, fsync + retry
  assert.ok(daemonTs.includes('storage.flushSync()'));
  assert.ok(crossCc.includes('WaitForSingleObject(childProcess, 1500)'));
  assert.ok(crossCc.includes('kill(childPid, SIGTERM)'));
  assert.ok(storageTs.includes('fs.fsyncSync(fd)'));
  assert.ok(storageTs.includes("code !== 'EPERM' && code !== 'EBUSY'"));

  // P2: GPU acceleration setting & KINESIS_GPU_FLAGS wired on all platforms
  assert.ok(mainMm.includes('IsHardwareAccelerationDisabled(userDataDir_)'));
  assert.ok(mainMm.includes('ParseGpuSwitchesFromEnv()'));
  assert.ok(crossCc.includes('IsHardwareAccelerationDisabled(userDataDir_)'));
  assert.ok(crossCc.includes('ParseGpuSwitchesFromEnv()'));
});

test('multiplatform CEF sync, ARM64 flag guards & CI vulnerability scan workflows', () => {
  const cmakeTxt = fs.readFileSync(path.resolve('native/kinesis-cef/CMakeLists.txt'), 'utf8');
  const ciYml = fs.readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8');
  const depCheckYml = fs.readFileSync(path.resolve('.github/workflows/dependency-check.yml'), 'utf8');
  const syncYml = fs.readFileSync(path.resolve('.github/workflows/cef-sync.yml'), 'utf8');
  const dependabotYml = fs.readFileSync(path.resolve('.github/dependabot.yml'), 'utf8');
  const syncScript = fs.readFileSync(path.resolve('scripts/sync-cef-version.mjs'), 'utf8');

  // CMake strips x86-64 flags across all CEF compiler/linker variables on non-x86_64
  assert.ok(cmakeTxt.includes('CEF_C_COMPILER_FLAGS'));
  assert.ok(cmakeTxt.includes('CEF_CXX_COMPILER_FLAGS'));
  assert.ok(cmakeTxt.includes('CEF_EXE_LINKER_FLAGS'));
  assert.ok(cmakeTxt.includes('list(REMOVE_ITEM ${_flag_var} -m64 -march=x86-64 -mtune=generic)'));

  // Zero unguarded -m64 flags inside build scripts
  for (const script of ['scripts/build-cef.mjs', 'scripts/build-cef-win.mjs', 'scripts/build-cef-linux.mjs']) {
    assert.equal(fs.readFileSync(path.resolve(script), 'utf8').includes('-m64'), false, `${script} must not pass -m64`);
  }

  // CI pins ubuntu-24.04 (x64) and macos-15 (arm64); weekly CEF sync covers Linux arm64, Windows arm64, and macOS Apple Silicon
  assert.ok(ciYml.includes('ubuntu-24.04'));
  assert.ok(ciYml.includes('macos-15'));
  assert.ok(ciYml.includes('actions/cache@v6'));
  assert.ok(ciYml.includes('third_party/cef'));
  assert.ok(ciYml.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
  assert.ok(syncYml.includes('ubuntu-24.04-arm'));
  assert.ok(syncYml.includes('macos-latest'));
  for (const yml of [ciYml, syncYml]) {
    assert.ok(yml.includes('windows-latest'));
    assert.ok(yml.includes('arch: arm64'));
  }
  assert.equal(ciYml.includes('dependency-audit'), false);
  assert.equal(ciYml.includes('schedule:'), false);
  assert.ok(depCheckYml.includes('cron:'));
  assert.ok(depCheckYml.includes('workflow_dispatch:'));
  assert.equal(depCheckYml.includes('push:'), false);
  assert.ok(depCheckYml.includes('npm audit --omit=dev --audit-level=critical'));
  assert.ok(syncYml.includes('scripts/sync-cef-version.mjs'));
  assert.ok(syncYml.includes('cron:'));
  assert.ok(dependabotYml.includes('package-ecosystem: "npm"'));
  assert.ok(dependabotYml.includes('package-ecosystem: "github-actions"'));
  assert.ok(syncScript.includes('macosarm64'));
  assert.ok(syncScript.includes('windowsarm64'));
  assert.ok(syncScript.includes('linuxarm64'));
  assert.ok(syncScript.includes('.gitmodules'));
});

test('WhatsApp full-width desktop multi-view layout across macOS, Windows, and Linux', () => {
  const sharedH = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_shared.h'), 'utf8');
  const mainMm = fs.readFileSync(path.resolve('native/kinesis-cef/main.mm'), 'utf8');
  const crossCc = fs.readFileSync(path.resolve('native/kinesis-cef/kinesis_main_cross.cc'), 'utf8');
  const waHeader = fs.readFileSync(path.resolve('src/renderer/components/WhatsAppHeader.tsx'), 'utf8');
  const daemonTs = fs.readFileSync(path.resolve('src/host/engine-daemon.ts'), 'utf8');
  const ipcTs = fs.readFileSync(path.resolve('src/shared/ipc.ts'), 'utf8');
  const typesTs = fs.readFileSync(path.resolve('src/shared/types.ts'), 'utf8');

  // Shared cross-platform geometry fills full width below the 34px pinned header
  assert.ok(sharedH.includes('kWhatsAppHeaderHeight = 34'));
  assert.equal(sharedH.includes('kWhatsAppSidebarWidth'), false);
  assert.equal(sharedH.includes('kWhatsAppExpandedMaxWidth'), false);
  assert.ok(sharedH.includes('ComputeWhatsAppLayout('));
  assert.ok(sharedH.includes('return {availLeft, availTop + headerH, safeW, bodyH, headerH};'));
  assert.ok(mainMm.includes('ComputeWhatsAppLayout('));
  assert.equal(mainMm.includes('whatsAppExpanded'), false);
  assert.equal(mainMm.includes('whatsAppWidth'), false);
  assert.ok(crossCc.includes('ComputeWhatsAppLayout('));
  assert.equal(crossCc.includes('whatsAppExpanded'), false);
  assert.equal(crossCc.includes('whatsAppWidth'), false);

  // Header & IPC strip mobile frame wrapper and toggle controls completely
  assert.ok(waHeader.includes('WHATSAPP_HEADER_HEIGHT = 34'));
  assert.ok(waHeader.includes('aria-label="WhatsApp desktop workspace"'));
  assert.equal(waHeader.includes('WHATSAPP_MOBILE_WIDTH'), false);
  assert.equal(waHeader.includes('WHATSAPP_EXPANDED_MAX_WIDTH'), false);
  assert.equal(waHeader.includes('onToggleExpand'), false);
  assert.equal(waHeader.includes('Smartphone'), false);
  assert.equal(waHeader.includes('mobile frame'), false);
  assert.equal(ipcTs.includes('WHATSAPP_TOGGLE_EXPAND'), false);
  assert.equal(ipcTs.includes('toggleExpand'), false);
  assert.equal(typesTs.includes('panelWidth'), false);

  // Full-width desktop layout CSS avoids horizontal scrollbars and keeps native colors
  const layoutCss = buildWhatsAppLayoutCss();
  assert.ok(layoutCss.includes('max-width: none !important'));
  assert.ok(layoutCss.includes('overflow-x: hidden !important'));
  assert.ok(layoutCss.includes('min-width: 0 !important'));
  assert.equal(layoutCss.includes('color-scheme'), false);
  assert.equal(layoutCss.includes('background-color'), false);

  assert.ok(daemonTs.includes("if (tabId === '__whatsapp__')"));
  assert.ok(daemonTs.includes('buildWhatsAppLayoutCss()'));
  assert.equal(daemonTs.includes('whatsapp.toggleExpand'), false);
});
