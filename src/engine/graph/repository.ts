import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  EdgeMetadata,
  EdgeType,
  GraphEdge,
  GraphNode,
  NodeDetailPayload,
  NodeMetadata,
  NodeType,
  PruneResult,
  QuerySubgraphParams,
  SearchFilters,
  SubgraphPayload,
  TransitionType,
  VisitRecord,
} from '@shared/ipc-contracts';
import { runMigrations } from './schema';

export interface SerializedGraphSnapshot {
  format: 'kinesis-memory-graph';
  schemaVersion: number;
  exportedAt: number;
  nodes: Array<{
    id: string;
    type: NodeType;
    label: string;
    uri: string | null;
    snippet: string | null;
    metadata_json: string;
    weight: number;
    last_seen_at: number;
    pinned: number;
  }>;
  edges: Array<{
    id: string;
    source_id: string;
    target_id: string;
    type: EdgeType;
    weight: number;
    created_at: number;
    last_seen_at: number;
    metadata_json: string;
  }>;
  visits: Array<{
    id: string;
    node_id: string;
    url: string;
    title: string;
    transition_type: TransitionType;
    visited_at: number;
    dwell_time_ms: number;
    workspace_id: string;
  }>;
}

interface RawNodeRow {
  id: string;
  type: NodeType;
  label: string;
  uri: string | null;
  snippet: string | null;
  metadata_json: string;
  weight: number;
  last_seen_at: number;
  pinned: number;
  rank?: number;
}

interface RawEdgeRow {
  id: string;
  source_id: string;
  target_id: string;
  type: EdgeType;
  weight: number;
  created_at: number;
  last_seen_at: number;
  metadata_json: string;
}

interface RawVisitRow {
  id: string;
  node_id: string;
  url: string;
  title: string;
  transition_type: TransitionType;
  visited_at: number;
  dwell_time_ms: number;
  workspace_id: string;
}

export function hashNodeId(type: NodeType, canonicalKey: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${type}:${canonicalKey.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 16);
  return `${type.slice(0, 2)}_${digest}`;
}

export function hashEdgeId(sourceId: string, targetId: string, type: EdgeType): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${sourceId}->${targetId}:${type}`)
    .digest('hex')
    .slice(0, 18);
  return `ed_${digest}`;
}

/**
 * Computes relevance / centrality weight using logarithmic visit frequency,
 * exponential recency decay (14-day half-life), and a pinned anchor boost.
 */
export function computeNodeWeight(
  visitCount: number,
  lastSeenAt: number,
  pinned: boolean,
  now: number = Date.now()
): number {
  const ageDays = Math.max(0, (now - lastSeenAt) / (1000 * 60 * 60 * 24));
  const recencyDecay = Math.exp(-ageDays / 14);
  const frequencyFactor = 1 + Math.log2(Math.max(1, visitCount)) * 0.85;
  const pinBoost = pinned ? 2.5 : 0;
  return Math.round((frequencyFactor * (0.45 + 0.55 * recencyDecay) + pinBoost) * 1000) / 1000;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapNodeRow(row: RawNodeRow): GraphNode {
  const metadata = safeParseJson<NodeMetadata>(row.metadata_json, {
    visitCount: 1,
    firstSeen: row.last_seen_at,
    lastSeen: row.last_seen_at,
  });
  return {
    id: row.id,
    type: row.type,
    label: row.label,
    uri: row.uri,
    snippet: row.snippet,
    metadata: {
      ...metadata,
      pinned: row.pinned === 1,
    },
    weight: row.weight,
    lastSeenAt: row.last_seen_at,
    pinned: row.pinned === 1,
  };
}

function mapEdgeRow(row: RawEdgeRow): GraphEdge {
  const metadata = safeParseJson<EdgeMetadata>(row.metadata_json, { coOccurrenceCount: 1 });
  return {
    id: row.id,
    sourceId: row.source_id,
    targetId: row.target_id,
    type: row.type,
    weight: row.weight,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    metadata,
  };
}

function mapVisitRow(row: RawVisitRow): VisitRecord {
  return {
    id: row.id,
    nodeId: row.node_id,
    url: row.url,
    title: row.title,
    transitionType: row.transition_type,
    visitedAt: row.visited_at,
    dwellTimeMs: row.dwell_time_ms,
    workspaceId: row.workspace_id,
  };
}

function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter((t) => t.length > 0)
    .slice(0, 12);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' AND ');
}

export class GraphRepository {
  private readonly db: DatabaseSync;
  public readonly schemaVersion: number;

  constructor(location: string = ':memory:') {
    const isFileBacked = location !== ':memory:';
    this.db = new DatabaseSync(location);
    this.schemaVersion = runMigrations(this.db, { enableWal: isFileBacked });
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore if already closed
    }
  }

  upsertNode(input: {
    id: string;
    type: NodeType;
    label: string;
    uri?: string | null;
    snippet?: string | null;
    metadata?: Partial<NodeMetadata>;
    timestamp?: number;
    incrementVisit?: boolean;
  }): GraphNode {
    const now = input.timestamp ?? Date.now();
    const existing = this.db
      .prepare('SELECT * FROM nodes WHERE id = ?')
      .get(input.id) as RawNodeRow | undefined;

    if (existing) {
      const prevMeta = safeParseJson<NodeMetadata>(existing.metadata_json, {
        visitCount: 1,
        firstSeen: existing.last_seen_at,
        lastSeen: existing.last_seen_at,
      });
      const visitCount = prevMeta.visitCount + (input.incrementVisit ? 1 : 0);
      const lastSeen = Math.max(prevMeta.lastSeen, now);
      const mergedTags = Array.from(
        new Set([...(prevMeta.tags ?? []), ...(input.metadata?.tags ?? [])])
      ).slice(0, 20);

      const nextMeta: NodeMetadata = {
        ...prevMeta,
        ...(input.metadata ?? {}),
        visitCount,
        firstSeen: Math.min(prevMeta.firstSeen, now),
        lastSeen,
        tags: mergedTags.length > 0 ? mergedTags : undefined,
      };
      const pinned = existing.pinned === 1;
      const weight = computeNodeWeight(visitCount, lastSeen, pinned, now);
      const nextLabel = input.label.trim() || existing.label;
      const nextUri = input.uri !== undefined ? input.uri : existing.uri;
      const nextSnippet =
        input.snippet && input.snippet.trim().length > 0 ? input.snippet.trim() : existing.snippet;

      this.db
        .prepare(
          `UPDATE nodes
           SET label = ?, uri = ?, snippet = ?, metadata_json = ?, weight = ?, last_seen_at = ?
           WHERE id = ?`
        )
        .run(
          nextLabel,
          nextUri ?? null,
          nextSnippet ?? null,
          JSON.stringify(nextMeta),
          weight,
          lastSeen,
          input.id
        );

      return mapNodeRow({
        id: input.id,
        type: existing.type,
        label: nextLabel,
        uri: nextUri ?? null,
        snippet: nextSnippet ?? null,
        metadata_json: JSON.stringify(nextMeta),
        weight,
        last_seen_at: lastSeen,
        pinned: existing.pinned,
      });
    }

    const meta: NodeMetadata = {
      ...(input.metadata ?? {}),
      visitCount: Math.max(1, input.metadata?.visitCount ?? 1),
      firstSeen: input.metadata?.firstSeen ?? now,
      lastSeen: now,
    };
    const pinned = Boolean(meta.pinned);
    const weight = computeNodeWeight(meta.visitCount, now, pinned, now);

    this.db
      .prepare(
        `INSERT INTO nodes (id, type, label, uri, snippet, metadata_json, weight, last_seen_at, pinned)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.type,
        input.label.trim() || input.id,
        input.uri ?? null,
        input.snippet ?? null,
        JSON.stringify(meta),
        weight,
        now,
        pinned ? 1 : 0
      );

    return mapNodeRow({
      id: input.id,
      type: input.type,
      label: input.label.trim() || input.id,
      uri: input.uri ?? null,
      snippet: input.snippet ?? null,
      metadata_json: JSON.stringify(meta),
      weight,
      last_seen_at: now,
      pinned: pinned ? 1 : 0,
    });
  }

  upsertEdge(input: {
    sourceId: string;
    targetId: string;
    type: EdgeType;
    weightDelta?: number;
    metadata?: Partial<EdgeMetadata>;
    timestamp?: number;
  }): GraphEdge | null {
    if (input.sourceId === input.targetId) return null;

    const now = input.timestamp ?? Date.now();
    const id = hashEdgeId(input.sourceId, input.targetId, input.type);
    const existing = this.db
      .prepare('SELECT * FROM edges WHERE id = ?')
      .get(id) as RawEdgeRow | undefined;

    if (existing) {
      const prevMeta = safeParseJson<EdgeMetadata>(existing.metadata_json, { coOccurrenceCount: 1 });
      const nextMeta: EdgeMetadata = {
        ...prevMeta,
        ...(input.metadata ?? {}),
        coOccurrenceCount: prevMeta.coOccurrenceCount + 1,
      };
      const boost = input.weightDelta ?? (input.type === 'temporal_proximity' ? 0.5 : 0.75);
      const nextWeight = Math.round(Math.min(20, existing.weight + boost) * 1000) / 1000;
      const lastSeen = Math.max(existing.last_seen_at, now);

      this.db
        .prepare(
          `UPDATE edges SET weight = ?, last_seen_at = ?, metadata_json = ? WHERE id = ?`
        )
        .run(nextWeight, lastSeen, JSON.stringify(nextMeta), id);

      return mapEdgeRow({
        id,
        source_id: existing.source_id,
        target_id: existing.target_id,
        type: existing.type,
        weight: nextWeight,
        created_at: existing.created_at,
        last_seen_at: lastSeen,
        metadata_json: JSON.stringify(nextMeta),
      });
    }

    const baseWeight =
      input.weightDelta ??
      (input.type === 'navigates_to'
        ? 1.2
        : input.type === 'belongs_to_topic'
          ? 1.0
          : input.type === 'mentions_entity'
            ? 0.9
            : input.type === 'backlink'
              ? 0.85
              : 0.7);

    const meta: EdgeMetadata = {
      ...(input.metadata ?? {}),
      coOccurrenceCount: input.metadata?.coOccurrenceCount ?? 1,
    };

    this.db
      .prepare(
        `INSERT INTO edges (id, source_id, target_id, type, weight, created_at, last_seen_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.sourceId, input.targetId, input.type, baseWeight, now, now, JSON.stringify(meta));

    return mapEdgeRow({
      id,
      source_id: input.sourceId,
      target_id: input.targetId,
      type: input.type,
      weight: baseWeight,
      created_at: now,
      last_seen_at: now,
      metadata_json: JSON.stringify(meta),
    });
  }

  recordVisit(input: {
    nodeId: string;
    url: string;
    title: string;
    transitionType: TransitionType;
    visitedAt: number;
    dwellTimeMs?: number;
    workspaceId?: string;
  }): VisitRecord {
    const id = `vis_${crypto.randomUUID().slice(0, 12)}`;
    const dwell = Math.max(0, Math.round(input.dwellTimeMs ?? 0));
    const ws = input.workspaceId ?? 'personal';
    this.db
      .prepare(
        `INSERT INTO visits (id, node_id, url, title, transition_type, visited_at, dwell_time_ms, workspace_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.nodeId, input.url, input.title, input.transitionType, input.visitedAt, dwell, ws);

    return {
      id,
      nodeId: input.nodeId,
      url: input.url,
      title: input.title,
      transitionType: input.transitionType,
      visitedAt: input.visitedAt,
      dwellTimeMs: dwell,
      workspaceId: ws,
    };
  }

  getNodeById(id: string): GraphNode | null {
    const row = this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as RawNodeRow | undefined;
    return row ? mapNodeRow(row) : null;
  }

  searchNodes(query: string, filters?: SearchFilters): GraphNode[] {
    const limit = Math.min(200, Math.max(1, filters?.limit ?? 40));
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.nodeTypes && filters.nodeTypes.length > 0) {
      clauses.push(`n.type IN (${filters.nodeTypes.map(() => '?').join(',')})`);
      params.push(...filters.nodeTypes);
    }
    if (filters?.timeRange) {
      clauses.push('n.last_seen_at BETWEEN ? AND ?');
      params.push(filters.timeRange[0], filters.timeRange[1]);
    }
    if (filters?.pinnedOnly) {
      clauses.push('n.pinned = 1');
    }

    const whereSuffix = clauses.length > 0 ? `AND ${clauses.join(' AND ')}` : '';
    const trimmed = query.trim();

    if (!trimmed) {
      const bareWhere = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = this.db
        .prepare(
          `SELECT * FROM nodes n ${bareWhere} ORDER BY n.pinned DESC, n.weight DESC, n.last_seen_at DESC LIMIT ?`
        )
        .all(...params, limit) as unknown as RawNodeRow[];
      return rows.map(mapNodeRow);
    }

    const ftsQuery = sanitizeFtsQuery(trimmed);
    if (ftsQuery) {
      try {
        const rows = this.db
          .prepare(
            `SELECT n.*, bm25(nodes_fts, 4.0, 1.5, 1.0) AS rank
             FROM nodes_fts
             JOIN nodes n ON n.rowid = nodes_fts.rowid
             WHERE nodes_fts MATCH ? ${whereSuffix}
             ORDER BY rank ASC, n.weight DESC
             LIMIT ?`
          )
          .all(ftsQuery, ...params, limit) as unknown as RawNodeRow[];
        if (rows.length > 0) return rows.map(mapNodeRow);
      } catch {
        // Fallback to LIKE match if query syntax contains unexpected tokens
      }
    }

    const like = `%${trimmed.toLowerCase()}%`;
    const rows = this.db
      .prepare(
        `SELECT * FROM nodes n
         WHERE (LOWER(n.label) LIKE ? OR LOWER(COALESCE(n.snippet, '')) LIKE ? OR LOWER(COALESCE(n.uri, '')) LIKE ?)
         ${whereSuffix}
         ORDER BY n.weight DESC, n.last_seen_at DESC
         LIMIT ?`
      )
      .all(like, like, like, ...params, limit) as unknown as RawNodeRow[];
    return rows.map(mapNodeRow);
  }

  querySubgraph(params: QuerySubgraphParams = {}): SubgraphPayload {
    const limit = Math.min(1500, Math.max(1, params.limit ?? 300));
    const depth = Math.min(5, Math.max(1, params.depth ?? 2));
    const totalRow = this.db.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count: number };
    const totalNodeCount = Number(totalRow?.count ?? 0);

    const allowedNodeTypes = params.nodeTypes && params.nodeTypes.length > 0 ? new Set(params.nodeTypes) : null;
    const allowedEdgeTypes = params.edgeTypes && params.edgeTypes.length > 0 ? new Set(params.edgeTypes) : null;
    const timeRange = params.timeRange ?? null;

    if (params.rootId) {
      const rootNode = this.getNodeById(params.rootId);
      if (!rootNode) {
        return { nodes: [], edges: [], totalNodeCount, truncated: false, rootId: params.rootId };
      }

      // BFS ego-network traversal up to `depth`, bounded cleanly by `limit`.
      const visitedNodeIds = new Set<string>([rootNode.id]);
      const collectedEdges = new Map<string, GraphEdge>();
      let frontier: string[] = [rootNode.id];
      let truncated = false;

      const edgeStmt = this.db.prepare(
        `SELECT * FROM edges WHERE source_id = ? OR target_id = ? ORDER BY weight DESC, last_seen_at DESC`
      );

      for (let d = 0; d < depth && frontier.length > 0; d++) {
        const nextFrontier: string[] = [];
        for (const id of frontier) {
          const edgeRows = edgeStmt.all(id, id) as unknown as RawEdgeRow[];
          for (const er of edgeRows) {
            if (allowedEdgeTypes && !allowedEdgeTypes.has(er.type)) continue;
            const neighborId = er.source_id === id ? er.target_id : er.source_id;
            if (!visitedNodeIds.has(neighborId)) {
              if (visitedNodeIds.size >= limit) {
                truncated = true;
                continue;
              }
              const neighbor = this.getNodeById(neighborId);
              if (!neighbor) continue;
              if (allowedNodeTypes && !allowedNodeTypes.has(neighbor.type)) continue;
              if (timeRange && !neighbor.pinned && (neighbor.lastSeenAt < timeRange[0] || neighbor.lastSeenAt > timeRange[1])) {
                continue;
              }
              visitedNodeIds.add(neighbor.id);
              nextFrontier.push(neighbor.id);
            }
            if (visitedNodeIds.has(er.source_id) && visitedNodeIds.has(er.target_id)) {
              collectedEdges.set(er.id, mapEdgeRow(er));
            }
          }
        }
        frontier = nextFrontier;
      }

      const nodes: GraphNode[] = [];
      for (const nid of visitedNodeIds) {
        const n = this.getNodeById(nid);
        if (n && (!allowedNodeTypes || allowedNodeTypes.has(n.type) || n.id === rootNode.id)) {
          nodes.push(n);
        }
      }

      return {
        nodes,
        edges: Array.from(collectedEdges.values()),
        totalNodeCount,
        truncated,
        rootId: rootNode.id,
      };
    }

    // Global high-weight + recent window query
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (params.nodeTypes && params.nodeTypes.length > 0) {
      where.push(`type IN (${params.nodeTypes.map(() => '?').join(',')})`);
      args.push(...params.nodeTypes);
    }
    if (timeRange) {
      where.push('(pinned = 1 OR last_seen_at BETWEEN ? AND ?)');
      args.push(timeRange[0], timeRange[1]);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const nodeRows = this.db
      .prepare(
        `SELECT * FROM nodes ${whereSql} ORDER BY pinned DESC, weight DESC, last_seen_at DESC LIMIT ?`
      )
      .all(...args, limit + 1) as unknown as RawNodeRow[];

    const truncated = nodeRows.length > limit;
    const slicedNodes = truncated ? nodeRows.slice(0, limit) : nodeRows;
    const nodes = slicedNodes.map(mapNodeRow);
    const idSet = new Set(nodes.map((n) => n.id));

    let edges: GraphEdge[] = [];
    if (nodes.length > 0) {
      const edgeWhere = allowedEdgeTypes
        ? `WHERE type IN (${Array.from(allowedEdgeTypes).map(() => '?').join(',')})`
        : '';
      const edgeArgs = allowedEdgeTypes ? Array.from(allowedEdgeTypes) : [];
      const allEdges = this.db
        .prepare(`SELECT * FROM edges ${edgeWhere} ORDER BY weight DESC, last_seen_at DESC`)
        .all(...edgeArgs) as unknown as RawEdgeRow[];
      edges = allEdges
        .filter((e) => idSet.has(e.source_id) && idSet.has(e.target_id))
        .map(mapEdgeRow);
    }

    return { nodes, edges, totalNodeCount, truncated };
  }

  getNodeContext(nodeId: string): NodeDetailPayload | null {
    const node = this.getNodeById(nodeId);
    if (!node) return null;

    const outgoingRows = this.db
      .prepare('SELECT * FROM edges WHERE source_id = ? ORDER BY weight DESC, last_seen_at DESC')
      .all(nodeId) as unknown as RawEdgeRow[];
    const incomingRows = this.db
      .prepare('SELECT * FROM edges WHERE target_id = ? ORDER BY weight DESC, last_seen_at DESC')
      .all(nodeId) as unknown as RawEdgeRow[];

    const backlinks: NodeDetailPayload['backlinks'] = [];
    const forwardLinks: NodeDetailPayload['forwardLinks'] = [];
    const relatedEntities: NodeDetailPayload['relatedEntities'] = [];
    const relatedTopics: NodeDetailPayload['relatedTopics'] = [];
    const temporalNeighbors: NodeDetailPayload['temporalNeighbors'] = [];

    for (const er of outgoingRows) {
      const target = this.getNodeById(er.target_id);
      if (!target) continue;
      const edge = mapEdgeRow(er);
      if (er.type === 'navigates_to') forwardLinks.push({ node: target, edge });
      else if (er.type === 'mentions_entity') relatedEntities.push({ node: target, edge });
      else if (er.type === 'belongs_to_topic') relatedTopics.push({ node: target, edge });
      else if (er.type === 'temporal_proximity') temporalNeighbors.push({ node: target, edge });
      else if (er.type === 'backlink') backlinks.push({ node: target, edge });
    }

    for (const er of incomingRows) {
      const source = this.getNodeById(er.source_id);
      if (!source) continue;
      const edge = mapEdgeRow(er);
      if (er.type === 'navigates_to') {
        if (!backlinks.some((b) => b.node.id === source.id)) {
          backlinks.push({ node: source, edge });
        }
      } else if (er.type === 'temporal_proximity') {
        if (!temporalNeighbors.some((t) => t.node.id === source.id)) {
          temporalNeighbors.push({ node: source, edge });
        }
      } else if (er.type === 'mentions_entity') {
        relatedEntities.push({ node: source, edge });
      } else if (er.type === 'belongs_to_topic') {
        relatedTopics.push({ node: source, edge });
      }
    }

    const visitRows = this.db
      .prepare('SELECT * FROM visits WHERE node_id = ? ORDER BY visited_at DESC LIMIT 30')
      .all(nodeId) as unknown as RawVisitRow[];

    return {
      node,
      backlinks,
      forwardLinks,
      relatedEntities,
      relatedTopics,
      temporalNeighbors,
      visits: visitRows.map(mapVisitRow),
    };
  }

  pinNode(nodeId: string, pinned: boolean): GraphNode | null {
    const existing = this.getNodeById(nodeId);
    if (!existing) return null;
    const nextMeta: NodeMetadata = { ...existing.metadata, pinned };
    const weight = computeNodeWeight(nextMeta.visitCount, existing.lastSeenAt, pinned);
    this.db
      .prepare('UPDATE nodes SET pinned = ?, weight = ?, metadata_json = ? WHERE id = ?')
      .run(pinned ? 1 : 0, weight, JSON.stringify(nextMeta), nodeId);
    return this.getNodeById(nodeId);
  }

  deleteNode(nodeId: string, cascadeEdges: boolean = true): boolean {
    const existing = this.getNodeById(nodeId);
    if (!existing) return false;
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      if (cascadeEdges) {
        this.db.prepare('DELETE FROM edges WHERE source_id = ? OR target_id = ?').run(nodeId, nodeId);
      }
      this.db.prepare('DELETE FROM visits WHERE node_id = ?').run(nodeId);
      this.db.prepare('DELETE FROM nodes WHERE id = ?').run(nodeId);
      this.db.exec('COMMIT;');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  pruneExpired(
    ttlDays: number,
    minWeightToRetain: number,
    now: number = Date.now(),
    enforceTtlStrictly: boolean = false
  ): PruneResult {
    const cutoff = now - ttlDays * 24 * 60 * 60 * 1000;
    const edgesBefore = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM edges').get() as { c: number }).c
    );
    // Re-evaluate time-decayed weight relative to `now`, or prune strictly by TTL timestamp.
    const oldRows = this.db
      .prepare('SELECT id, metadata_json, last_seen_at FROM nodes WHERE pinned = 0 AND last_seen_at < ?')
      .all(cutoff) as unknown as Array<{ id: string; metadata_json: string; last_seen_at: number }>;

    const candidates: string[] = [];
    for (const row of oldRows) {
      if (enforceTtlStrictly) {
        candidates.push(row.id);
        continue;
      }
      const meta = safeParseJson<NodeMetadata>(row.metadata_json, {
        visitCount: 1,
        firstSeen: row.last_seen_at,
        lastSeen: row.last_seen_at,
      });
      const decayedWeight = computeNodeWeight(meta.visitCount, row.last_seen_at, false, now);
      if (decayedWeight < minWeightToRetain) {
        candidates.push(row.id);
      }
    }

    if (candidates.length === 0) return { prunedNodes: 0, prunedEdges: 0 };

    const delNode = this.db.prepare('DELETE FROM nodes WHERE id = ?');
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      for (const id of candidates) {
        delNode.run(id);
      }
      // Also clean orphan entity/topic/domain nodes with zero incident edges and unpinned
      this.db.exec(
        `DELETE FROM nodes
         WHERE pinned = 0 AND type IN ('entity', 'topic', 'domain')
           AND id NOT IN (SELECT source_id FROM edges UNION SELECT target_id FROM edges)`
      );
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    const edgesAfter = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM edges').get() as { c: number }).c
    );
    return {
      prunedNodes: candidates.length,
      prunedEdges: Math.max(0, edgesBefore - edgesAfter),
    };
  }

  getCounts() {
    const nodeTotal = Number((this.db.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c);
    const edgeTotal = Number((this.db.prepare('SELECT COUNT(*) AS c FROM edges').get() as { c: number }).c);
    const visitTotal = Number((this.db.prepare('SELECT COUNT(*) AS c FROM visits').get() as { c: number }).c);

    const byNodeType: Record<NodeType, number> = { page: 0, entity: 0, topic: 0, domain: 0 };
    const ntRows = this.db
      .prepare('SELECT type, COUNT(*) AS c FROM nodes GROUP BY type')
      .all() as unknown as Array<{ type: NodeType; c: number }>;
    for (const r of ntRows) byNodeType[r.type] = Number(r.c);

    const byEdgeType: Record<EdgeType, number> = {
      navigates_to: 0,
      backlink: 0,
      temporal_proximity: 0,
      mentions_entity: 0,
      belongs_to_topic: 0,
    };
    const etRows = this.db
      .prepare('SELECT type, COUNT(*) AS c FROM edges GROUP BY type')
      .all() as unknown as Array<{ type: EdgeType; c: number }>;
    for (const r of etRows) byEdgeType[r.type] = Number(r.c);

    return { nodeCount: nodeTotal, edgeCount: edgeTotal, visitCount: visitTotal, byNodeType, byEdgeType };
  }

  exportSnapshot(): SerializedGraphSnapshot {
    return {
      format: 'kinesis-memory-graph',
      schemaVersion: this.schemaVersion,
      exportedAt: Date.now(),
      nodes: this.db.prepare('SELECT * FROM nodes').all() as unknown as SerializedGraphSnapshot['nodes'],
      edges: this.db.prepare('SELECT * FROM edges').all() as unknown as SerializedGraphSnapshot['edges'],
      visits: this.db.prepare('SELECT * FROM visits').all() as unknown as SerializedGraphSnapshot['visits'],
    };
  }

  importSnapshot(snapshot: SerializedGraphSnapshot, mode: 'replace' | 'merge' = 'replace'): {
    nodesImported: number;
    edgesImported: number;
  } {
    if (!snapshot || snapshot.format !== 'kinesis-memory-graph') {
      throw new Error('Invalid Kinesis memory graph snapshot format.');
    }

    const insNode = this.db.prepare(
      `INSERT INTO nodes (id, type, label, uri, snippet, metadata_json, weight, last_seen_at, pinned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         label = excluded.label,
         uri = COALESCE(excluded.uri, nodes.uri),
         snippet = COALESCE(excluded.snippet, nodes.snippet),
         metadata_json = excluded.metadata_json,
         weight = MAX(nodes.weight, excluded.weight),
         last_seen_at = MAX(nodes.last_seen_at, excluded.last_seen_at),
         pinned = MAX(nodes.pinned, excluded.pinned)`
    );
    const insEdge = this.db.prepare(
      `INSERT INTO edges (id, source_id, target_id, type, weight, created_at, last_seen_at, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         weight = MAX(edges.weight, excluded.weight),
         last_seen_at = MAX(edges.last_seen_at, excluded.last_seen_at),
         metadata_json = excluded.metadata_json`
    );
    const insVisit = this.db.prepare(
      `INSERT OR IGNORE INTO visits (id, node_id, url, title, transition_type, visited_at, dwell_time_ms, workspace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let nodesImported = 0;
    let edgesImported = 0;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      if (mode === 'replace') {
        this.db.exec('DELETE FROM visits; DELETE FROM edges; DELETE FROM nodes;');
      }
      for (const n of snapshot.nodes ?? []) {
        insNode.run(n.id, n.type, n.label, n.uri, n.snippet, n.metadata_json, n.weight, n.last_seen_at, n.pinned);
        nodesImported += 1;
      }
      for (const e of snapshot.edges ?? []) {
        insEdge.run(e.id, e.source_id, e.target_id, e.type, e.weight, e.created_at, e.last_seen_at, e.metadata_json);
        edgesImported += 1;
      }
      for (const v of snapshot.visits ?? []) {
        insVisit.run(v.id, v.node_id, v.url, v.title, v.transition_type, v.visited_at, v.dwell_time_ms, v.workspace_id);
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return { nodesImported, edgesImported };
  }

  clearAll(): void {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.exec('DELETE FROM visits; DELETE FROM edges; DELETE FROM nodes;');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }
}
