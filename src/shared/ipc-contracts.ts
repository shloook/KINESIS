import { z } from 'zod';
export { GRAPH_IPC_CHANNELS } from './graph-channels';

// ---------------------------------------------------------------------------
// Core Graph Types & Zod Schemas
// ---------------------------------------------------------------------------

export const NodeTypeSchema = z.enum(['page', 'entity', 'topic', 'domain']);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const EdgeTypeSchema = z.enum([
  'navigates_to',
  'backlink',
  'temporal_proximity',
  'mentions_entity',
  'belongs_to_topic',
]);
export type EdgeType = z.infer<typeof EdgeTypeSchema>;

export const TransitionTypeSchema = z.enum([
  'link',
  'typed',
  'reload',
  'bookmark',
  'back_forward',
  'redirect',
]);
export type TransitionType = z.infer<typeof TransitionTypeSchema>;

export interface NodeMetadata {
  visitCount: number;
  firstSeen: number;
  lastSeen: number;
  favicon?: string;
  faviconHash?: string;
  domain?: string;
  pinned?: boolean;
  embeddingRef?: string;
  tags?: string[];
  workspaceId?: string;
  score?: number;
}

export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  uri: string | null;
  snippet: string | null;
  metadata: NodeMetadata;
  weight: number;
  lastSeenAt: number;
  pinned: boolean;
}

export interface EdgeMetadata {
  transitionType?: TransitionType;
  dwellTimeMs?: number;
  coOccurrenceCount: number;
  gapMs?: number;
}

export interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: EdgeType;
  weight: number;
  createdAt: number;
  lastSeenAt: number;
  metadata: EdgeMetadata;
}

export interface VisitRecord {
  id: string;
  nodeId: string;
  url: string;
  title: string;
  transitionType: TransitionType;
  visitedAt: number;
  dwellTimeMs: number;
  workspaceId: string;
}

// ---------------------------------------------------------------------------
// IPC Request / Response Schemas (validated at main-process boundary)
// ---------------------------------------------------------------------------

export const QuerySubgraphParamsSchema = z
  .object({
    rootId: z.string().min(1).max(160).optional(),
    depth: z.number().int().min(1).max(5).optional(),
    nodeTypes: z.array(NodeTypeSchema).max(4).optional(),
    edgeTypes: z.array(EdgeTypeSchema).max(5).optional(),
    timeRange: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    limit: z.number().int().min(1).max(1500).optional(),
  })
  .strict();

export type QuerySubgraphParams = z.infer<typeof QuerySubgraphParamsSchema>;

export const SearchFiltersSchema = z
  .object({
    nodeTypes: z.array(NodeTypeSchema).max(4).optional(),
    timeRange: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    pinnedOnly: z.boolean().optional(),
  })
  .strict()
  .optional();

export type SearchFilters = z.infer<typeof SearchFiltersSchema>;

export const SearchNodesArgsSchema = z.object({
  query: z.string().max(240),
  filters: SearchFiltersSchema,
});

export const NodeIdArgSchema = z.string().min(1).max(160);

export const PinNodeArgsSchema = z.object({
  nodeId: NodeIdArgSchema,
  pinned: z.boolean(),
});

export const DeleteNodeArgsSchema = z.object({
  nodeId: NodeIdArgSchema,
  cascadeEdges: z.boolean().optional(),
});

export const GraphSettingsSchema = z
  .object({
    captureEnabled: z.boolean(),
    snippetCaptureEnabled: z.boolean(),
    maxSnippetChars: z.number().int().min(120).max(1000),
    ttlDays: z.number().int().min(1).max(365),
    memory_keep_all_time: z.boolean(),
    minWeightToRetain: z.number().min(0).max(10),
    customExclusions: z.array(z.string().min(1).max(200)).max(100),
    slidingWindowMs: z.number().int().min(30_000).max(30 * 60_000),
  })
  .strict();

export type GraphSettings = z.infer<typeof GraphSettingsSchema>;

export const UpdateGraphSettingsSchema = GraphSettingsSchema.partial().strict();

export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  captureEnabled: true,
  snippetCaptureEnabled: true,
  maxSnippetChars: 800,
  ttlDays: 30,
  memory_keep_all_time: false,
  minWeightToRetain: 0.35,
  customExclusions: [],
  slidingWindowMs: 5 * 60 * 1000,
};

export interface SubgraphPayload {
  nodes: GraphNode[];
  edges: GraphEdge[];
  totalNodeCount: number;
  truncated: boolean;
  rootId?: string;
}

export interface NodeDetailPayload {
  node: GraphNode;
  backlinks: Array<{ node: GraphNode; edge: GraphEdge }>;
  forwardLinks: Array<{ node: GraphNode; edge: GraphEdge }>;
  relatedEntities: Array<{ node: GraphNode; edge: GraphEdge }>;
  relatedTopics: Array<{ node: GraphNode; edge: GraphEdge }>;
  temporalNeighbors: Array<{ node: GraphNode; edge: GraphEdge }>;
  visits: VisitRecord[];
}

export interface GraphStatsPayload {
  nodeCount: number;
  edgeCount: number;
  visitCount: number;
  byNodeType: Record<NodeType, number>;
  byEdgeType: Record<EdgeType, number>;
  encrypted: boolean;
  keyBackend: string;
  schemaVersion: number;
  lastSavedAt: number | null;
  dbSizeBytes: number;
  excludedCount: number;
}

export interface GraphDelta {
  reason: 'capture' | 'pin' | 'delete' | 'prune' | 'import' | 'shred' | 'seed';
  upsertedNodes: GraphNode[];
  upsertedEdges: GraphEdge[];
  deletedNodeIds: string[];
  stats: GraphStatsPayload;
  timestamp: number;
}

export interface ExportResult {
  ok: boolean;
  cancelled?: boolean;
  path?: string;
  bytes?: number;
  error?: string;
}

export interface ImportResult {
  ok: boolean;
  cancelled?: boolean;
  nodesImported?: number;
  edgesImported?: number;
  error?: string;
}

export interface PruneResult {
  prunedNodes: number;
  prunedEdges: number;
}

export interface KinesisGraphAPI {
  querySubgraph(params?: QuerySubgraphParams): Promise<SubgraphPayload>;
  searchNodes(query: string, filters?: SearchFilters): Promise<GraphNode[]>;
  getNodeContext(nodeId: string): Promise<NodeDetailPayload | null>;
  pinNode(nodeId: string, pinned: boolean): Promise<void>;
  deleteNode(nodeId: string, cascadeEdges?: boolean): Promise<void>;
  getStats(): Promise<GraphStatsPayload>;
  getSettings(): Promise<GraphSettings>;
  updateSettings(patch: Partial<GraphSettings>): Promise<GraphSettings>;
  exportEncryptedSnapshot(): Promise<ExportResult>;
  importEncryptedSnapshot(): Promise<ImportResult>;
  pruneExpired(): Promise<PruneResult>;
  shredLocalMemory(): Promise<void>;
  seedSampleMemory(): Promise<GraphStatsPayload>;
  onGraphUpdated(callback: (delta: GraphDelta) => void): () => void;
}

declare global {
  interface Window {
    kinesisGraph: KinesisGraphAPI;
  }
}
