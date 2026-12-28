import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  ContextPrivacyFilter,
  normalizeUrlForGraph,
  sanitizeSnippet,
} from '../interceptor/privacy-filter';
import { TransitionTracker } from '../interceptor/transition-tracker';
import { LocalHeuristicExtractor } from '../nlp/extractor';
import { GraphRepository, hashNodeId } from '../graph/repository';
import {
  CryptoStore,
  EphemeralKeyBackend,
  decryptBuffer,
  encryptBuffer,
} from '../storage/crypto-store';
import { MemoryGraphEngine } from '../index';
import {
  DeleteNodeArgsSchema,
  QuerySubgraphParamsSchema,
  SearchNodesArgsSchema,
} from '../../shared/ipc-contracts';

test('privacy-filter: normalizes URLs, strips tracking params, redacts secrets & blocks sensitive pages', () => {
  assert.equal(
    normalizeUrlForGraph('https://Example.COM/docs/?b=2&utm_source=x&fbclid=123&a=1#section'),
    'https://example.com/docs?a=1&b=2'
  );
  assert.equal(normalizeUrlForGraph('javascript:alert(1)'), null);

  const filter = new ContextPrivacyFilter(['secret.internal']);
  assert.equal(filter.shouldCapture('https://developer.mozilla.org/en-US/docs/Web').allowed, true);
  assert.equal(filter.shouldCapture('chrome://settings').allowed, false);
  assert.equal(filter.shouldCapture('kinesis://memory').allowed, false);
  assert.equal(filter.shouldCapture('https://example.com/login').allowed, false);
  assert.equal(filter.shouldCapture('https://www.chase.com/account').allowed, false);
  assert.equal(filter.shouldCapture('https://secret.internal/roadmap').allowed, false);
  assert.equal(filter.shouldCapture('https://example.com', { incognito: true }).allowed, false);
  assert.equal(filter.shouldCapture('https://example.com', { hasPasswordFieldFocused: true }).allowed, false);

  const clean = sanitizeSnippet('Contact alice@example.com with token sk-1234567890abcdefghijklmnop   now', 200);
  assert.ok(!clean.includes('alice@example.com'));
  assert.ok(!clean.includes('sk-1234567890'));
  assert.ok(clean.includes('[email]'));
  assert.ok(clean.includes('[redacted]'));
});

test('transition-tracker & nlp: deduplicates bursts, emits navigation/backlink/temporal edges & extracts entities/topics', () => {
  const tracker = new TransitionTracker(5 * 60 * 1000, 1500);
  const t0 = 1_700_000_000_000;

  assert.equal(tracker.shouldThrottle('pa_1', t0), false);
  assert.equal(tracker.shouldThrottle('pa_1', t0 + 400), true);
  assert.equal(tracker.shouldThrottle('pa_1', t0 + 2500), false);

  const r1 = tracker.record({ nodeId: 'pa_1', url: 'https://a.dev', timestamp: t0, transitionType: 'typed', tabId: 'tab1', workspaceId: 'personal' });
  assert.equal(r1.edges.length, 0);

  const r2 = tracker.record({ nodeId: 'pa_2', url: 'https://b.dev', timestamp: t0 + 20_000, transitionType: 'link', tabId: 'tab1', workspaceId: 'personal' });
  assert.ok(r2.edges.some((e) => e.sourceId === 'pa_1' && e.targetId === 'pa_2' && e.type === 'navigates_to'));

  const r3 = tracker.record({ nodeId: 'pa_3', url: 'https://c.dev', timestamp: t0 + 45_000, transitionType: 'link', tabId: 'tab2', workspaceId: 'personal' });
  assert.ok(r3.edges.some((e) => e.type === 'temporal_proximity'));

  const r4 = tracker.record({ nodeId: 'pa_1', url: 'https://a.dev', timestamp: t0 + 60_000, transitionType: 'back_forward', tabId: 'tab1', workspaceId: 'personal' });
  assert.ok(r4.edges.some((e) => e.sourceId === 'pa_1' && e.targetId === 'pa_2' && e.type === 'backlink'));

  const extractor = new LocalHeuristicExtractor();
  const extracted = extractor.extract({
    url: 'https://www.sqlite.org/fts5.html',
    title: 'SQLite FTS5 Full-Text Search in TypeScript & Electron',
    snippet: 'Encrypted AES-256-GCM local neural context graph stored in SQLite with WebContentsView IPC.',
    domain: 'sqlite.org',
  });
  assert.ok(extracted.entities.some((e) => e.label === 'SQLite' || e.label === 'FTS5'));
  assert.ok(extracted.topics.length >= 1);
});

test('repository: migrations, FTS5 search, ego-network subgraph, pinning, cascade delete & TTL pruning', () => {
  const repo = new GraphRepository(':memory:');
  try {
    assert.equal(repo.schemaVersion, 2);

    const oldTime = Date.now() - 45 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    const p1 = repo.upsertNode({
      id: hashNodeId('page', 'https://sqlite.org/fts5.html'),
      type: 'page',
      label: 'SQLite FTS5 Guide',
      uri: 'https://sqlite.org/fts5.html',
      snippet: 'Full-text search ranking with BM25 inside SQLite virtual tables.',
      timestamp: now,
    });
    const p2 = repo.upsertNode({
      id: hashNodeId('page', 'https://electronjs.org/docs'),
      type: 'page',
      label: 'Electron WebContentsView Docs',
      uri: 'https://electronjs.org/docs',
      snippet: 'Modular browser windows with strict contextIsolation.',
      timestamp: now,
    });
    const stale = repo.upsertNode({
      id: hashNodeId('page', 'https://ephemeral.example/old'),
      type: 'page',
      label: 'Old Transient Page',
      uri: 'https://ephemeral.example/old',
      snippet: 'Should be pruned after TTL expires.',
      timestamp: oldTime,
    });
    const ent = repo.upsertNode({
      id: hashNodeId('entity', 'BM25'),
      type: 'entity',
      label: 'BM25',
      timestamp: now,
    });

    repo.upsertEdge({ sourceId: p1.id, targetId: p2.id, type: 'navigates_to', timestamp: now });
    repo.upsertEdge({ sourceId: p1.id, targetId: ent.id, type: 'mentions_entity', timestamp: now });
    repo.recordVisit({ nodeId: p1.id, url: p1.uri!, title: p1.label, transitionType: 'typed', visitedAt: now });

    // Instant FTS5 match on snippet term
    const ftsHits = repo.searchNodes('BM25');
    assert.ok(ftsHits.some((n) => n.id === p1.id));

    // Ego-network BFS depth 1 from p1 returns p1, p2, ent (excludes stale)
    const ego = repo.querySubgraph({ rootId: p1.id, depth: 1, limit: 20 });
    const egoIds = new Set(ego.nodes.map((n) => n.id));
    assert.ok(egoIds.has(p1.id) && egoIds.has(p2.id) && egoIds.has(ent.id));
    assert.equal(egoIds.has(stale.id), false);

    // Context detail includes forwardLinks, relatedEntities, visits
    const ctx = repo.getNodeContext(p1.id);
    assert.ok(ctx);
    assert.equal(ctx.forwardLinks.length, 1);
    assert.equal(ctx.relatedEntities.length, 1);
    assert.equal(ctx.visits.length, 1);

    // Pin increases weight and survives pruning
    const pinned = repo.pinNode(p1.id, true);
    assert.equal(pinned?.pinned, true);
    assert.ok((pinned?.weight ?? 0) > p1.weight);

    const pruneRes = repo.pruneExpired(30, 0.9, now);
    assert.equal(pruneRes.prunedNodes, 1);
    assert.equal(repo.getNodeById(stale.id), null);

    // Cascade delete
    repo.deleteNode(p1.id, true);
    assert.equal(repo.getNodeById(p1.id), null);
    assert.equal(repo.getNodeContext(p2.id)?.backlinks.length, 0);
  } finally {
    repo.close();
  }
});

test('crypto-store: AES-256-GCM round-trip, tamper rejection, corruption recovery & shred/rotate', () => {
  const key = crypto.randomBytes(32);
  const plain = Buffer.from('kinesis-secret-neural-graph-payload', 'utf-8');
  const envelope = encryptBuffer(plain, key);
  assert.ok(!envelope.includes(plain));
  assert.deepEqual(decryptBuffer(envelope, key), plain);

  // Wrong key must fail authentication tag verification
  assert.throws(() => decryptBuffer(envelope, crypto.randomBytes(32)));

  // Flipping a single byte in ciphertext must fail GCM auth
  const tampered = Buffer.from(envelope);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => decryptBuffer(tampered, key));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-crypto-'));
  try {
    const backend = new EphemeralKeyBackend();
    const store = new CryptoStore(tmpDir, backend);
    const oldKey = Buffer.from(backend.loadOrCreateKey());
    store.writeEncryptedJson({ hello: 'world', count: 42 });

    // Confirm file on disk is NOT plaintext JSON
    const rawOnDisk = fs.readFileSync(store.dbFilePath);
    assert.ok(!rawOnDisk.toString('utf-8').includes('hello'));
    assert.deepEqual(store.readEncryptedJson<{ hello: string; count: number }>().data, { hello: 'world', count: 42 });

    // Corruption recovery backs up file cleanly instead of crashing
    fs.writeFileSync(store.dbFilePath, Buffer.from('corrupt-bytes-not-gcm'));
    const rec = store.readEncryptedJson();
    assert.equal(rec.recoveredFromCorruption, true);
    assert.equal(rec.data, null);

    // Shred overwrites/deletes file and rotates master key
    store.shredAndRotate();
    assert.equal(fs.existsSync(store.dbFilePath), false);
    assert.ok(!backend.loadOrCreateKey().equals(oldKey));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('engine & ipc-contracts: end-to-end encrypted ingestion, seed, export/import & Zod guards', () => {
  assert.throws(() => QuerySubgraphParamsSchema.parse({ depth: 99 }));
  assert.throws(() => SearchNodesArgsSchema.parse({ query: 123 }));
  assert.throws(() => DeleteNodeArgsSchema.parse({ nodeId: '' }));
  assert.equal(QuerySubgraphParamsSchema.parse({ rootId: 'pa_1', depth: 2, limit: 150 }).depth, 2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-engine-'));
  try {
    const engine = new MemoryGraphEngine({ storageDir: tmpDir, ephemeralForTests: true });
    const stats = engine.seedSampleMemory();
    assert.ok(stats.nodeCount >= 10);
    assert.ok(stats.edgeCount >= 10);

    const search = engine.searchNodes('SQLite');
    assert.ok(search.length >= 1);

    const exportPath = path.join(tmpDir, 'backup.kngr');
    const exp = engine.exportEncryptedToFile(exportPath);
    assert.ok(exp.bytes > 0);
    assert.ok(fs.existsSync(exportPath));

    engine.deleteNode(search[0].id, true);
    const imp = engine.importEncryptedFromFile(exportPath);
    assert.ok(imp.nodesImported >= 10);

    engine.shredLocalMemory();
    assert.equal(engine.getStats().nodeCount, 0);
    engine.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('two-tier retention: 30-day default, opt-in All-Time persistence, non-destructive filters & corrupt-load guard', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-retention-'));
  const fixedKey = crypto.randomBytes(32);
  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', fixedKey, iv);
      const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]);
    },
    decryptString: (buf: Buffer) => {
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', fixedKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    },
  };

  try {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    // 1. Default setting is false; recent entries survive close/restart without wiping.
    const e1 = new MemoryGraphEngine({ storageDir: tmpDir, safeStorage: mockSafeStorage });
    assert.equal(e1.getSettings().memory_keep_all_time, false);
    assert.equal(e1.getSettings().ttlDays, 30);
    e1.ingestCapturedEvent({
      url: 'https://recent.example/page',
      title: 'Recent Entry',
      transitionType: 'typed',
      tabId: 't1',
      workspaceId: 'personal',
      timestamp: now - 2 * dayMs,
    });
    e1.updateSettings({ memory_keep_all_time: true });
    e1.ingestCapturedEvent({
      url: 'https://archive.example/old',
      title: 'Archived Old Entry',
      transitionType: 'typed',
      tabId: 't2',
      workspaceId: 'personal',
      timestamp: now - 45 * dayMs,
    });
    e1.close();

    // 2. Restart with memory_keep_all_time=true: 45-day-old entry is NOT pruned.
    const e2 = new MemoryGraphEngine({ storageDir: tmpDir, safeStorage: mockSafeStorage });
    assert.equal(e2.getSettings().memory_keep_all_time, true);
    const allPagesBefore = e2.querySubgraph({ nodeTypes: ['page'] }).nodes;
    assert.equal(allPagesBefore.length, 2);
    assert.equal(e2.pruneExpired().prunedNodes, 0);

    // 3. Time filters (1d, 7d, 30d, All) filter strictly without deleting records.
    assert.equal(e2.querySubgraph({ nodeTypes: ['page'], timeRange: [now - dayMs, now] }).nodes.length, 0);
    assert.equal(e2.querySubgraph({ nodeTypes: ['page'], timeRange: [now - 7 * dayMs, now] }).nodes.length, 1);
    assert.equal(e2.querySubgraph({ nodeTypes: ['page'], timeRange: [now - 30 * dayMs, now] }).nodes.length, 1);
    assert.equal(e2.querySubgraph({ nodeTypes: ['page'] }).nodes.length, 2);

    // 4. Disabling memory_keep_all_time reverts to 30-day retention and prunes stale entries only.
    e2.updateSettings({ memory_keep_all_time: false });
    const afterRevert = e2.querySubgraph({ nodeTypes: ['page'] }).nodes;
    assert.equal(afterRevert.length, 1);
    assert.equal(afterRevert[0].uri, 'https://recent.example/page');
    e2.close();

    // 5. Corrupt/empty store on disk must never be overwritten on close/flushSync.
    const dbPath = path.join(tmpDir, 'memory-graph.db.enc');
    const corruptPayload = Buffer.from('corrupt-saved-history-bytes');
    fs.writeFileSync(dbPath, corruptPayload);
    const e3 = new MemoryGraphEngine({ storageDir: tmpDir, safeStorage: mockSafeStorage });
    e3.ensureHydrated();
    e3.ingestCapturedEvent({
      url: 'https://after-corrupt.example/',
      title: 'Should Not Overwrite',
      transitionType: 'typed',
      tabId: 't3',
      workspaceId: 'personal',
      timestamp: now,
    });
    e3.close();
    assert.deepEqual(fs.readFileSync(dbPath), corruptPayload);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('vault safety & history backfill: preserves key/db on decrypt failure, dedups corrupt backups & backfills history', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinesis-backfill-'));
  const keyA = crypto.randomBytes(32);
  const keyB = crypto.randomBytes(32);
  const makeSafeStorage = (k: Buffer) => ({
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
      const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]);
    },
    decryptString: (buf: Buffer) => {
      const decipher = crypto.createDecipheriv('aes-256-gcm', k, buf.subarray(0, 12));
      decipher.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
    },
  });

  try {
    const now = Date.now();
    // 1. Seed & persist encrypted graph with Key A
    const e1 = new MemoryGraphEngine({ storageDir: tmpDir, safeStorage: makeSafeStorage(keyA) });
    e1.ingestCapturedEvent({
      url: 'https://github.com/shloook/KINESIS',
      title: 'Kinesis Repo',
      transitionType: 'typed',
      tabId: 't1',
      workspaceId: 'personal',
      timestamp: now,
    });
    e1.close();

    const keyPath = path.join(tmpDir, 'graph-master.key.enc');
    const dbPath = path.join(tmpDir, 'memory-graph.db.enc');
    const originalKeyFile = fs.readFileSync(keyPath);
    const originalDbFile = fs.readFileSync(dbPath);

    // 2. Reopen twice with mismatched Key B: NEVER overwrite key file or DB file, NEVER spam duplicate backups
    for (let i = 0; i < 2; i += 1) {
      const mismatch = new MemoryGraphEngine({ storageDir: tmpDir, safeStorage: makeSafeStorage(keyB) });
      const count = mismatch.backfillFromHistory([
        { url: 'https://react.dev/learn', title: 'React Docs', workspaceId: 'personal', visitedAt: now - 5000 },
        { url: 'https://developer.mozilla.org', title: 'MDN', workspaceId: 'work', visitedAt: now - 1000 },
      ]);
      assert.equal(count, 2);
      assert.equal(mismatch.querySubgraph({ nodeTypes: ['page'] }).nodes.length, 2);
      mismatch.close();
    }
    assert.deepEqual(fs.readFileSync(keyPath), originalKeyFile);
    assert.deepEqual(fs.readFileSync(dbPath), originalDbFile);
    const corruptBackups = fs.readdirSync(tmpDir).filter((f) => f.includes('.corrupt-'));
    assert.equal(corruptBackups.length, 1);

    // 3. Reopening with original Key A still decrypts intact saved graph cleanly!
    const recovered = new MemoryGraphEngine({ storageDir: tmpDir, safeStorage: makeSafeStorage(keyA) });
    const pages = recovered.querySubgraph({ nodeTypes: ['page'] }).nodes;
    assert.equal(pages.length, 1);
    assert.equal(pages[0].uri, 'https://github.com/shloook/KINESIS');
    recovered.close();

    // 4. Fresh profile backfills history and persists encrypted across restarts
    const freshDir = path.join(tmpDir, 'fresh');
    const f1 = new MemoryGraphEngine({ storageDir: freshDir, safeStorage: makeSafeStorage(keyA) });
    assert.equal(
      f1.backfillFromHistory([
        { url: 'https://news.ycombinator.com', title: 'Hacker News', workspaceId: 'personal', visitedAt: now - 3000 },
      ]),
      1
    );
    f1.close();
    const f2 = new MemoryGraphEngine({ storageDir: freshDir, safeStorage: makeSafeStorage(keyA) });
    assert.equal(f2.querySubgraph({ nodeTypes: ['page'] }).nodes.length, 1);
    f2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
