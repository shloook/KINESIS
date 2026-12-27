/**
 * Canonical `/src/main/memory-graph/` module entrypoint re-exporting the
 * local-first SQLite + FTS5 + AES-256-GCM Neural Context & Memory Graph Engine.
 */
export { MemoryGraphEngine, type MemoryGraphEngineOptions } from '@engine/index';
export { GraphRepository, hashNodeId, hashEdgeId, computeNodeWeight } from '@engine/graph/repository';
export { MIGRATIONS, LATEST_SCHEMA_VERSION, runMigrations } from '@engine/graph/schema';
export { LocalHeuristicExtractor, type ContextExtractor } from '@engine/nlp/extractor';
export {
  ContextPrivacyFilter,
  normalizeUrlForGraph,
  sanitizeSnippet,
  extractCanonicalDomain,
} from '@engine/interceptor/privacy-filter';
export { TransitionTracker } from '@engine/interceptor/transition-tracker';
export { CryptoStore, SafeStorageKeyBackend, EphemeralKeyBackend } from '@engine/storage/crypto-store';
