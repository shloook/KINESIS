import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GRAPH_SETTINGS,
  type GraphDelta,
  type GraphEdge,
  type GraphNode,
  type GraphSettings,
  type GraphStatsPayload,
  type NodeDetailPayload,
  type PruneResult,
  type QuerySubgraphParams,
  type SearchFilters,
  type SubgraphPayload,
} from '@shared/ipc-contracts';
import {
  GraphRepository,
  hashNodeId,
  type SerializedGraphSnapshot,
} from './graph/repository';
import { LocalHeuristicExtractor, type ContextExtractor } from './nlp/extractor';
import {
  ContextPrivacyFilter,
  extractCanonicalDomain,
  hashFavicon,
  normalizeUrlForGraph,
  sanitizeSnippet,
} from './interceptor/privacy-filter';
import { TransitionTracker } from './interceptor/transition-tracker';
import { ContextInterceptor, type CapturedPageEvent } from './interceptor/context-interceptor';
import {
  CryptoStore,
  EphemeralKeyBackend,
  SafeStorageKeyBackend,
  type SafeStorageLike,
} from './storage/crypto-store';

interface PersistedEnvelope {
  snapshot: SerializedGraphSnapshot;
  settings: GraphSettings;
  excludedCount: number;
}

export interface MemoryGraphEngineOptions {
  storageDir: string;
  safeStorage?: SafeStorageLike;
  ephemeralForTests?: boolean;
  deferHydrate?: boolean;
  extractor?: ContextExtractor;
  onDelta?: (delta: GraphDelta) => void;
}

export class MemoryGraphEngine {
  private readonly repo: GraphRepository;
  private readonly cryptoStore: CryptoStore;
  private privacyFilter: ContextPrivacyFilter;
  private tracker: TransitionTracker;
  private readonly interceptor: ContextInterceptor;
  private readonly extractor: ContextExtractor;
  private readonly onDelta?: (delta: GraphDelta) => void;
  private settings: GraphSettings;
  private excludedCount = 0;
  private hydrated = false;
  private persistBlockedAfterCorruptRead = false;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(options: MemoryGraphEngineOptions) {
    fs.mkdirSync(options.storageDir, { recursive: true });
    const keyBackend = options.ephemeralForTests
      ? new EphemeralKeyBackend()
      : new SafeStorageKeyBackend(options.storageDir, options.safeStorage);

    this.cryptoStore = new CryptoStore(options.storageDir, keyBackend);
    this.repo = new GraphRepository(':memory:');
    this.extractor = options.extractor ?? new LocalHeuristicExtractor();
    this.onDelta = options.onDelta;
    this.settings = { ...DEFAULT_GRAPH_SETTINGS };
    this.privacyFilter = new ContextPrivacyFilter(this.settings.customExclusions);
    this.tracker = new TransitionTracker(this.settings.slidingWindowMs);
    this.interceptor = new ContextInterceptor((evt) => this.ingestCapturedEvent(evt), 450);

    if (!options.deferHydrate) {
      this.ensureHydrated();
    }
  }

  /**
   * Decrypts and hydrates the AES-256-GCM graph snapshot on demand so macOS Keychain
   * ACL prompts never block initial browser window creation/rendering.
   */
  ensureHydrated(): void {
    if (this.hydrated) return;
    this.hydrated = true;

    const loaded = this.cryptoStore.readEncryptedJson<PersistedEnvelope>();
    if (loaded.recoveredFromCorruption || (loaded.data !== null && !loaded.data.snapshot)) {
      // Never overwrite an unreadable/corrupt store on disk with an empty snapshot.
      this.persistBlockedAfterCorruptRead = true;
      return;
    }
    if (loaded.data?.snapshot) {
      try {
        this.repo.importSnapshot(loaded.data.snapshot, 'replace');
      } catch {
        this.repo.clearAll();
        this.persistBlockedAfterCorruptRead = true;
        return;
      }
    }
    if (loaded.data?.settings) {
      this.settings = { ...DEFAULT_GRAPH_SETTINGS, ...loaded.data.settings };
    }
    if (typeof loaded.data?.excludedCount === 'number') {
      this.excludedCount = loaded.data.excludedCount;
    }

    this.privacyFilter.setCustomExclusions(this.settings.customExclusions);
    this.tracker.setSlidingWindowMs(this.settings.slidingWindowMs);

    if (!this.settings.memory_keep_all_time) {
      const pruned = this.repo.pruneExpired(
        this.settings.ttlDays,
        this.settings.minWeightToRetain,
        Date.now(),
        true
      );
      if (pruned.prunedNodes > 0) {
        this.scheduleSave();
      }
    }
  }

  enqueueCapture(event: CapturedPageEvent): void {
    if (!this.settings.captureEnabled) return;
    this.interceptor.enqueue(event);
  }

  /**
   * Synchronously ingests a browsing event (used both by background interceptor
   * and directly in unit/integration tests).
   */
  ingestCapturedEvent(event: CapturedPageEvent): {
    ingested: boolean;
    reason?: string;
    pageNode?: GraphNode;
  } {
    this.ensureHydrated();
    if (!this.settings.captureEnabled) {
      return { ingested: false, reason: 'capture-disabled' };
    }

    const privacyCheck = this.privacyFilter.shouldCapture(event.url, {
      incognito: event.incognito,
      hasPasswordFieldFocused: event.hasPasswordFieldFocused,
    });
    if (!privacyCheck.allowed) {
      this.excludedCount += 1;
      return { ingested: false, reason: privacyCheck.reason };
    }

    const canonicalUrl = normalizeUrlForGraph(event.url);
    if (!canonicalUrl) return { ingested: false, reason: 'invalid-url' };

    const domain = extractCanonicalDomain(canonicalUrl);
    const pageId = hashNodeId('page', canonicalUrl);
    const now = event.timestamp || Date.now();
    const throttled = this.tracker.shouldThrottle(pageId, now);

    const snippet = this.settings.snippetCaptureEnabled
      ? sanitizeSnippet(event.snippet, this.settings.maxSnippetChars)
      : '';
    const title = event.title?.trim() || domain || canonicalUrl;
    const favHash = hashFavicon(event.favicon);

    const pageNode = this.repo.upsertNode({
      id: pageId,
      type: 'page',
      label: title.slice(0, 120),
      uri: canonicalUrl,
      snippet: snippet || undefined,
      timestamp: now,
      incrementVisit: !throttled,
      metadata: {
        domain,
        favicon: event.favicon,
        faviconHash: favHash,
        workspaceId: event.workspaceId,
      },
    });

    const upsertedNodes: GraphNode[] = [pageNode];
    const upsertedEdges: GraphEdge[] = [];

    // Domain node link
    if (domain) {
      const domainId = hashNodeId('domain', domain);
      const domainNode = this.repo.upsertNode({
        id: domainId,
        type: 'domain',
        label: domain,
        uri: `https://${domain}`,
        timestamp: now,
        incrementVisit: !throttled,
      });
      upsertedNodes.push(domainNode);
      const e = this.repo.upsertEdge({
        sourceId: pageId,
        targetId: domainId,
        type: 'belongs_to_topic',
        weightDelta: 0.35,
        timestamp: now,
        metadata: { transitionType: event.transitionType },
      });
      if (e) upsertedEdges.push(e);
    }

    if (!throttled) {
      // Transition & temporal proximity edges
      const transition = this.tracker.record({
        nodeId: pageId,
        url: canonicalUrl,
        timestamp: now,
        transitionType: event.transitionType,
        tabId: event.tabId,
        workspaceId: event.workspaceId,
      });

      this.repo.recordVisit({
        nodeId: pageId,
        url: canonicalUrl,
        title: title.slice(0, 160),
        transitionType: event.transitionType,
        visitedAt: now,
        dwellTimeMs: transition.dwellTimeMs,
        workspaceId: event.workspaceId,
      });

      for (const sig of transition.edges) {
        const edge = this.repo.upsertEdge({
          sourceId: sig.sourceId,
          targetId: sig.targetId,
          type: sig.type,
          weightDelta: sig.weightDelta,
          timestamp: now,
          metadata: {
            transitionType: sig.transitionType,
            gapMs: sig.gapMs,
            dwellTimeMs: transition.dwellTimeMs,
          },
        });
        if (edge) upsertedEdges.push(edge);
      }

      // Local entity & topic extraction
      const extracted = this.extractor.extract({ url: canonicalUrl, title, snippet, domain });
      for (const ent of extracted.entities) {
        const entId = hashNodeId('entity', ent.label);
        const entNode = this.repo.upsertNode({
          id: entId,
          type: 'entity',
          label: ent.label,
          timestamp: now,
          incrementVisit: true,
          metadata: { score: ent.score },
        });
        upsertedNodes.push(entNode);
        const edge = this.repo.upsertEdge({
          sourceId: pageId,
          targetId: entId,
          type: 'mentions_entity',
          weightDelta: Math.min(1.2, ent.score * 0.35),
          timestamp: now,
        });
        if (edge) upsertedEdges.push(edge);
      }

      for (const top of extracted.topics) {
        const topId = hashNodeId('topic', top.label);
        const topNode = this.repo.upsertNode({
          id: topId,
          type: 'topic',
          label: top.label,
          timestamp: now,
          incrementVisit: true,
          metadata: { score: top.score },
        });
        upsertedNodes.push(topNode);
        const edge = this.repo.upsertEdge({
          sourceId: pageId,
          targetId: topId,
          type: 'belongs_to_topic',
          weightDelta: Math.min(1.3, top.score * 0.45),
          timestamp: now,
        });
        if (edge) upsertedEdges.push(edge);
      }
    }

    this.scheduleSave();
    this.emitDelta('capture', upsertedNodes, upsertedEdges, []);
    return { ingested: true, pageNode };
  }

  querySubgraph(params?: QuerySubgraphParams): SubgraphPayload {
    this.ensureHydrated();
    return this.repo.querySubgraph(params);
  }

  searchNodes(query: string, filters?: SearchFilters): GraphNode[] {
    this.ensureHydrated();
    return this.repo.searchNodes(query, filters);
  }

  getNodeContext(nodeId: string): NodeDetailPayload | null {
    this.ensureHydrated();
    return this.repo.getNodeContext(nodeId);
  }

  pinNode(nodeId: string, pinned: boolean): void {
    this.ensureHydrated();
    const updated = this.repo.pinNode(nodeId, pinned);
    if (!updated) return;
    this.scheduleSave();
    this.emitDelta('pin', [updated], [], []);
  }

  deleteNode(nodeId: string, cascadeEdges: boolean = true): void {
    this.ensureHydrated();
    const deleted = this.repo.deleteNode(nodeId, cascadeEdges);
    if (!deleted) return;
    this.scheduleSave();
    this.emitDelta('delete', [], [], [nodeId]);
  }

  getSettings(): GraphSettings {
    this.ensureHydrated();
    return { ...this.settings, customExclusions: [...this.settings.customExclusions] };
  }

  updateSettings(patch: Partial<GraphSettings>): GraphSettings {
    this.ensureHydrated();
    const prevKeepAllTime = this.settings.memory_keep_all_time;
    this.settings = {
      ...this.settings,
      ...patch,
      customExclusions: patch.customExclusions ?? this.settings.customExclusions,
    };
    this.privacyFilter.setCustomExclusions(this.settings.customExclusions);
    this.tracker.setSlidingWindowMs(this.settings.slidingWindowMs);
    if (prevKeepAllTime && !this.settings.memory_keep_all_time) {
      const pruned = this.repo.pruneExpired(
        this.settings.ttlDays,
        this.settings.minWeightToRetain,
        Date.now(),
        true
      );
      if (pruned.prunedNodes > 0) {
        this.emitDelta('prune', [], [], []);
      }
    }
    this.scheduleSave();
    return this.getSettings();
  }

  /** Runs automatic retention pruning only when hydrated and All-Time Memory is disabled. */
  runAutomaticPrune(): PruneResult {
    if (!this.hydrated || this.settings.memory_keep_all_time) {
      return { prunedNodes: 0, prunedEdges: 0 };
    }
    return this.pruneExpired();
  }

  getStats(): GraphStatsPayload {
    this.ensureHydrated();
    const counts = this.repo.getCounts();
    return {
      ...counts,
      encrypted: true,
      keyBackend: this.cryptoStore.getKeyBackendName(),
      schemaVersion: this.repo.schemaVersion,
      lastSavedAt: this.cryptoStore.lastSavedAt,
      dbSizeBytes: this.cryptoStore.getFileSizeBytes(),
      excludedCount: this.excludedCount,
    };
  }

  pruneExpired(): PruneResult {
    this.ensureHydrated();
    if (this.settings.memory_keep_all_time) {
      return { prunedNodes: 0, prunedEdges: 0 };
    }
    const res = this.repo.pruneExpired(
      this.settings.ttlDays,
      this.settings.minWeightToRetain,
      Date.now(),
      true
    );
    if (res.prunedNodes > 0) {
      this.scheduleSave();
      this.emitDelta('prune', [], [], []);
    }
    return res;
  }

  exportEncryptedToFile(filePath: string): { bytes: number; path: string } {
    this.ensureHydrated();
    const payload: PersistedEnvelope = {
      snapshot: this.repo.exportSnapshot(),
      settings: this.settings,
      excludedCount: this.excludedCount,
    };
    const bytes = this.cryptoStore.writeEncryptedJson(payload, path.resolve(filePath));
    return { bytes, path: path.resolve(filePath) };
  }

  importEncryptedFromFile(filePath: string): { nodesImported: number; edgesImported: number } {
    this.ensureHydrated();
    const read = this.cryptoStore.readEncryptedJson<PersistedEnvelope>(path.resolve(filePath));
    if (!read.data?.snapshot) {
      throw new Error('Could not decrypt snapshot with this device master key (file corrupted or wrong key).');
    }
    const res = this.repo.importSnapshot(read.data.snapshot, 'merge');
    this.persistBlockedAfterCorruptRead = false;
    this.scheduleSave();
    this.emitDelta('import', [], [], []);
    return res;
  }

  shredLocalMemory(): void {
    this.hydrated = true;
    this.persistBlockedAfterCorruptRead = false;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.dirty = false;
    this.interceptor.dispose();
    this.tracker.reset();
    this.repo.clearAll();
    this.excludedCount = 0;
    this.cryptoStore.shredAndRotate();
    this.emitDelta('shred', [], [], []);
  }

  /**
   * Populates a realistic local-only neural browsing session so users can inspect
   * navigation chains, backlinks, entities, topics, and temporal proximity edges immediately.
   */
  seedSampleMemory(): GraphStatsPayload {
    this.ensureHydrated();
    const base = Date.now() - 1000 * 60 * 18;
    const samplePages: Array<{
      offsetMs: number;
      url: string;
      title: string;
      snippet: string;
      transition: CapturedPageEvent['transitionType'];
      tabId: string;
    }> = [
      {
        offsetMs: 0,
        url: 'https://www.electronjs.org/docs/latest/api/web-contents-view',
        title: 'WebContentsView API — Electron Documentation',
        snippet: 'WebContentsView embeds web contents inside a BaseWindow for modern modular browser architectures with strict contextIsolation and sandbox security.',
        transition: 'typed',
        tabId: 'seed-1',
      },
      {
        offsetMs: 90_000,
        url: 'https://www.electronjs.org/docs/latest/api/safe-storage',
        title: 'safeStorage — OS Keychain Encryption in Electron',
        snippet: 'Encrypt strings using macOS Keychain, Windows DPAPI, or Linux libsecret to protect AES-256-GCM master keys stored locally without cloud telemetry.',
        transition: 'link',
        tabId: 'seed-1',
      },
      {
        offsetMs: 180_000,
        url: 'https://www.sqlite.org/fts5.html',
        title: 'SQLite FTS5 Full-Text Search Extension',
        snippet: 'FTS5 is a SQLite virtual table module providing instant full-text search ranking with BM25 across local documents, labels, and sanitized page snippets.',
        transition: 'typed',
        tabId: 'seed-2',
      },
      {
        offsetMs: 260_000,
        url: 'https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API',
        title: 'Canvas API — High-Performance 2D Rendering | MDN',
        snippet: 'The Canvas API renders smooth 60fps force-directed graphs, neural visualizations, and interactive mind-maps with hardware-accelerated drawing primitives.',
        transition: 'link',
        tabId: 'seed-2',
      },
      {
        offsetMs: 360_000,
        url: 'https://d3js.org/d3-force',
        title: 'd3-force Simulation — Force-Directed Graph Layout',
        snippet: 'Velocity Verlet numerical integrator for simulating physical forces on particles, charge repulsion, link distance constraints, and collision detection.',
        transition: 'link',
        tabId: 'seed-2',
      },
      {
        offsetMs: 440_000,
        url: 'https://zod.dev/',
        title: 'Zod — TypeScript-First Schema Validation',
        snippet: 'Runtime argument validation across typed Electron IPC bridges preventing malformed renderer payloads from reaching database or filesystem layers.',
        transition: 'typed',
        tabId: 'seed-1',
      },
      {
        offsetMs: 520_000,
        url: 'https://www.electronjs.org/docs/latest/api/web-contents-view',
        title: 'WebContentsView API — Electron Documentation',
        snippet: 'Revisited documentation for docking Chromium DevTools WebContentsView alongside active workspace tabs.',
        transition: 'back_forward',
        tabId: 'seed-1',
      },
      {
        offsetMs: 610_000,
        url: 'https://react.dev/reference/react/useMemo',
        title: 'useMemo — React Reference Documentation',
        snippet: 'Cache graph filter results and node indexes between renders for responsive TypeScript React applications.',
        transition: 'link',
        tabId: 'seed-3',
      },
      {
        offsetMs: 700_000,
        url: 'https://tailwindcss.com/docs/theme',
        title: 'Tailwind CSS v4 Theme Design Tokens',
        snippet: 'Centralized dark-mode CSS custom properties with deep slate surfaces, indigo primary actions, and teal status indicators for crisp high-density UI.',
        transition: 'link',
        tabId: 'seed-3',
      },
      {
        offsetMs: 790_000,
        url: 'https://coveryourtracks.eff.org/',
        title: 'Cover Your Tracks — Browser Fingerprinting Defense',
        snippet: 'Evaluate tracker blocking, Canvas 2D noise injection, WebGL renderer masking, and third-party cookie isolation.',
        transition: 'bookmark',
        tabId: 'seed-4',
      },
    ];

    for (const p of samplePages) {
      this.ingestCapturedEvent({
        url: p.url,
        title: p.title,
        snippet: p.snippet,
        transitionType: p.transition,
        tabId: p.tabId,
        workspaceId: 'personal',
        timestamp: base + p.offsetMs,
      });
    }

    this.flushSync();
    const stats = this.getStats();
    this.emitDelta('seed', [], [], []);
    return stats;
  }

  /**
   * Non-destructively populates an empty graph from existing local browsing history.
   * Never overwrites an unreadable encrypted database file on disk.
   */
  backfillFromHistory(
    entries: Array<{
      url: string;
      title: string;
      favicon?: string;
      workspaceId: string;
      visitedAt: number;
    }>
  ): number {
    this.ensureHydrated();
    if (!this.settings.captureEnabled || this.repo.getCounts().nodeCount > 0 || entries.length === 0) {
      return 0;
    }

    const ordered = [...entries]
      .filter((e) => e && typeof e.url === 'string' && e.url.trim().length > 0)
      .sort((a, b) => a.visitedAt - b.visitedAt)
      .slice(-200);

    let ingested = 0;
    for (const entry of ordered) {
      const res = this.ingestCapturedEvent({
        url: entry.url,
        title: entry.title,
        favicon: entry.favicon,
        transitionType: 'typed',
        tabId: `backfill-${entry.workspaceId}`,
        workspaceId: entry.workspaceId,
        timestamp: entry.visitedAt,
      });
      if (res.ingested) ingested += 1;
    }

    if (ingested > 0) {
      if (!this.persistBlockedAfterCorruptRead) {
        this.flushSync();
      }
      this.emitDelta('capture', [], [], []);
    }
    return ingested;
  }

  private scheduleSave(delayMs: number = 900): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, delayMs);
  }

  flushSync(): void {
    this.interceptor.flush();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.persistBlockedAfterCorruptRead) return;
    if (!this.hydrated || (!this.dirty && fs.existsSync(this.cryptoStore.dbFilePath))) return;
    try {
      const payload: PersistedEnvelope = {
        snapshot: this.repo.exportSnapshot(),
        settings: this.settings,
        excludedCount: this.excludedCount,
      };
      this.cryptoStore.writeEncryptedJson(payload);
      this.dirty = false;
    } catch {
      // Never crash browser shutdown on disk write failure
    }
  }

  close(): void {
    this.flushSync();
    this.interceptor.dispose();
    this.repo.close();
  }

  private emitDelta(
    reason: GraphDelta['reason'],
    upsertedNodes: GraphNode[],
    upsertedEdges: GraphEdge[],
    deletedNodeIds: string[]
  ): void {
    if (!this.onDelta) return;
    this.onDelta({
      reason,
      upsertedNodes,
      upsertedEdges,
      deletedNodeIds,
      stats: this.getStats(),
      timestamp: Date.now(),
    });
  }
}
