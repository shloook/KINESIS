import type { KinesisGraphAPI } from '@shared/ipc-contracts';

function getGraphBridge(): KinesisGraphAPI {
  if (!window.kinesisGraph) {
    throw new Error('Kinesis Memory Graph bridge (window.kinesisGraph) is unavailable.');
  }
  return window.kinesisGraph;
}

export const graphService: KinesisGraphAPI = {
  querySubgraph: (params) => getGraphBridge().querySubgraph(params),
  searchNodes: (query, filters) => getGraphBridge().searchNodes(query, filters),
  getNodeContext: (nodeId) => getGraphBridge().getNodeContext(nodeId),
  pinNode: (nodeId, pinned) => getGraphBridge().pinNode(nodeId, pinned),
  deleteNode: (nodeId, cascadeEdges) => getGraphBridge().deleteNode(nodeId, cascadeEdges),
  getStats: () => getGraphBridge().getStats(),
  getSettings: () => getGraphBridge().getSettings(),
  updateSettings: (patch) => getGraphBridge().updateSettings(patch),
  exportEncryptedSnapshot: () => getGraphBridge().exportEncryptedSnapshot(),
  importEncryptedSnapshot: () => getGraphBridge().importEncryptedSnapshot(),
  pruneExpired: () => getGraphBridge().pruneExpired(),
  shredLocalMemory: () => getGraphBridge().shredLocalMemory(),
  seedSampleMemory: () => getGraphBridge().seedSampleMemory(),
  onGraphUpdated: (callback) => getGraphBridge().onGraphUpdated(callback),
};
