import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  version: number;
  description: string;
  sql: string;
}

export const LATEST_SCHEMA_VERSION = 2;

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description: 'Initial nodes, edges, visits tables, secondary indexes, and FTS5 index with sync triggers',
    sql: `
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('page', 'entity', 'topic', 'domain')),
        label TEXT NOT NULL,
        uri TEXT,
        snippet TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        weight REAL NOT NULL DEFAULT 1.0,
        last_seen_at INTEGER NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS edges (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK (
          type IN (
            'navigates_to',
            'backlink',
            'temporal_proximity',
            'mentions_entity',
            'belongs_to_topic'
          )
        ),
        weight REAL NOT NULL DEFAULT 1.0,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (source_id) REFERENCES nodes(id) ON DELETE CASCADE,
        FOREIGN KEY (target_id) REFERENCES nodes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS visits (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        transition_type TEXT NOT NULL,
        visited_at INTEGER NOT NULL,
        dwell_time_ms INTEGER NOT NULL DEFAULT 0,
        workspace_id TEXT NOT NULL DEFAULT 'personal',
        FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_nodes_type_label ON nodes(type, label);
      CREATE INDEX IF NOT EXISTS idx_nodes_last_seen_at ON nodes(last_seen_at);
      CREATE INDEX IF NOT EXISTS idx_edges_source_type ON edges(source_id, type);
      CREATE INDEX IF NOT EXISTS idx_edges_target_type ON edges(target_id, type);
      CREATE INDEX IF NOT EXISTS idx_visits_node_time ON visits(node_id, visited_at DESC);

      CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
        label,
        snippet,
        uri,
        content = 'nodes',
        content_rowid = 'rowid',
        tokenize = 'unicode61 remove_diacritics 2'
      );

      CREATE TRIGGER IF NOT EXISTS trg_nodes_ai AFTER INSERT ON nodes BEGIN
        INSERT INTO nodes_fts(rowid, label, snippet, uri)
        VALUES (new.rowid, new.label, COALESCE(new.snippet, ''), COALESCE(new.uri, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_nodes_ad AFTER DELETE ON nodes BEGIN
        INSERT INTO nodes_fts(nodes_fts, rowid, label, snippet, uri)
        VALUES ('delete', old.rowid, old.label, COALESCE(old.snippet, ''), COALESCE(old.uri, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_nodes_au AFTER UPDATE ON nodes BEGIN
        INSERT INTO nodes_fts(nodes_fts, rowid, label, snippet, uri)
        VALUES ('delete', old.rowid, old.label, COALESCE(old.snippet, ''), COALESCE(old.uri, ''));
        INSERT INTO nodes_fts(rowid, label, snippet, uri)
        VALUES (new.rowid, new.label, COALESCE(new.snippet, ''), COALESCE(new.uri, ''));
      END;
    `,
  },
  {
    version: 2,
    description: 'Add weight ranking index and edge recency index for fast subgraph window queries',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_nodes_weight_seen ON nodes(weight DESC, last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_edges_last_seen ON edges(last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_nodes_pinned ON nodes(pinned) WHERE pinned = 1;
    `,
  },
];

export function runMigrations(db: DatabaseSync, options?: { enableWal?: boolean }): number {
  db.exec('PRAGMA foreign_keys = ON;');
  if (options?.enableWal) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL,
      description TEXT NOT NULL
    );
  `);

  const currentRow = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
    .get() as { version: number };
  let currentVersion = Number(currentRow?.version ?? 0);

  const insertMigration = db.prepare(
    'INSERT INTO schema_migrations (version, applied_at, description) VALUES (?, ?, ?)'
  );

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(migration.sql);
      insertMigration.run(migration.version, Date.now(), migration.description);
      db.exec('COMMIT;');
      currentVersion = migration.version;
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  return currentVersion;
}
