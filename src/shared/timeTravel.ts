/**
 * Shared strict-TypeScript contracts for Kinesis's built-from-scratch
 * deterministic Time-Travel Debugging Engine.
 */
export type TimeTravelCategory = 'dom' | 'css' | 'network' | 'storage' | 'console' | 'input';

export const TIME_TRAVEL_CATEGORIES: readonly TimeTravelCategory[] = [
  'dom',
  'css',
  'network',
  'storage',
  'console',
  'input',
] as const;

export interface TimeTravelDomNode {
  tag: string;
  id?: string;
  classes: string[];
  text?: string;
  attrs: Record<string, string>;
  inlineStyle?: Record<string, string>;
}

export interface TimeTravelStorageState {
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
  cookies: string[];
}

export interface TimeTravelBaselineSnapshot {
  url: string;
  title: string;
  capturedAt: number;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
  domNodes: Record<string, TimeTravelDomNode>;
  cssVars: Record<string, string>;
  stylesheets: string[];
  storage: TimeTravelStorageState;
}

export interface TimeTravelEventInput {
  category: TimeTravelCategory;
  action: string;
  target: string;
  summary: string;
  payload?: Record<string, unknown>;
  timestamp?: number;
  parentSeq?: number | null;
  memoryNodeId?: string | null;
  heapAllocBytes?: number;
}

export interface TimeTravelEvent {
  seq: number;
  timestamp: number;
  category: TimeTravelCategory;
  action: string;
  target: string;
  summary: string;
  payload: Record<string, unknown>;
  parentSeq: number | null;
  memoryNodeId: string | null;
  heapAllocBytes: number;
  approxBytes: number;
}

export interface TimeTravelMemoryNode {
  id: string;
  kind: 'dom-node' | 'closure' | 'listener' | 'network-buffer' | 'storage-entry';
  label: string;
  allocatedAtSeq: number;
  freedAtSeq: number | null;
  bytes: number;
  retained: boolean;
  graphNodeId: string | null;
}

export interface TimeTravelConsoleRecord {
  seq: number;
  level: string;
  message: string;
  timestamp: number;
}

export interface TimeTravelNetworkRecord {
  seq: number;
  action: string;
  url: string;
  status?: number;
  blocked?: boolean;
  rule?: string;
  timestamp: number;
}

export interface TimeTravelDerivedState {
  uptoSeq: number;
  appliedCount: number;
  skippedCount: number;
  domNodes: Record<string, TimeTravelDomNode>;
  cssVars: Record<string, string>;
  stylesheets: string[];
  storage: TimeTravelStorageState;
  scroll: { x: number; y: number };
  consoleEntries: TimeTravelConsoleRecord[];
  networkEntries: TimeTravelNetworkRecord[];
  memoryNodes: TimeTravelMemoryNode[];
  retainedBytes: number;
}

export interface TimeTravelWhyLink {
  seq: number;
  category: TimeTravelCategory;
  action: string;
  target: string;
  summary: string;
  timestamp: number;
  parentSeq: number | null;
  skipped: boolean;
  memoryNodeId: string | null;
}

export interface TimeTravelWhyResult {
  query: string;
  targetSeq: number | null;
  explanation: string;
  chain: TimeTravelWhyLink[];
}

export interface TimeTravelRingConfig {
  maxEvents: number;
  maxBytes: number;
}

export const DEFAULT_TIME_TRAVEL_RING_CONFIG: TimeTravelRingConfig = {
  maxEvents: 10_000,
  maxBytes: 64 * 1024 * 1024, // 64 MB per tab
};

export interface TimeTravelSnapshotPayload {
  tabId: string;
  workspaceId: string;
  url: string;
  baseline: TimeTravelBaselineSnapshot;
  events: TimeTravelEvent[];
  ringConfig: TimeTravelRingConfig;
  totalRecorded: number;
  evictedCount: number;
  byteSize: number;
  latestSeq: number;
  derived: TimeTravelDerivedState;
}
