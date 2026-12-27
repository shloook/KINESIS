import type { EdgeType, TransitionType } from '@shared/ipc-contracts';

export interface SessionVisitEvent {
  nodeId: string;
  url: string;
  timestamp: number;
  transitionType: TransitionType;
  tabId: string;
  workspaceId: string;
}

export interface EmittedEdgeSignal {
  sourceId: string;
  targetId: string;
  type: EdgeType;
  weightDelta: number;
  gapMs: number;
  transitionType: TransitionType;
}

/**
 * Maintains a sliding session buffer (default 5 minutes) and deduplicates rapid
 * SPA/history bursts while emitting directed navigation, backlink, and temporal
 * proximity edge signals.
 */
export class TransitionTracker {
  private buffer: SessionVisitEvent[] = [];
  private readonly lastByTab = new Map<string, SessionVisitEvent>();
  private readonly lastEmitByNode = new Map<string, number>();

  constructor(
    private slidingWindowMs: number = 5 * 60 * 1000,
    private readonly dedupThrottleMs: number = 1500
  ) {}

  setSlidingWindowMs(ms: number): void {
    this.slidingWindowMs = Math.max(30_000, ms);
  }

  /**
   * Returns true if this event is a duplicate rapid SPA burst for the same node
   * that should be throttled (still counted as merged metadata upstream if desired).
   */
  shouldThrottle(nodeId: string, now: number): boolean {
    const prev = this.lastEmitByNode.get(nodeId);
    if (prev !== undefined && now - prev < this.dedupThrottleMs) {
      return true;
    }
    this.lastEmitByNode.set(nodeId, now);
    return false;
  }

  record(event: SessionVisitEvent): {
    edges: EmittedEdgeSignal[];
    previousTabEvent: SessionVisitEvent | null;
    dwellTimeMs: number;
  } {
    const cutoff = event.timestamp - this.slidingWindowMs;
    this.buffer = this.buffer.filter((e) => e.timestamp >= cutoff);

    const edges: EmittedEdgeSignal[] = [];
    const prevTab = this.lastByTab.get(event.tabId) ?? null;
    let dwellTimeMs = 0;

    if (prevTab && prevTab.nodeId !== event.nodeId) {
      const gapMs = Math.max(0, event.timestamp - prevTab.timestamp);
      dwellTimeMs = Math.min(gapMs, 30 * 60 * 1000);

      if (event.transitionType === 'back_forward') {
        edges.push({
          sourceId: event.nodeId,
          targetId: prevTab.nodeId,
          type: 'backlink',
          weightDelta: 0.9,
          gapMs,
          transitionType: event.transitionType,
        });
      } else {
        edges.push({
          sourceId: prevTab.nodeId,
          targetId: event.nodeId,
          type: 'navigates_to',
          weightDelta: 1.0,
          gapMs,
          transitionType: event.transitionType,
        });
      }
    }

    // Temporal proximity links to recent distinct nodes inside the sliding window (same workspace)
    const seenProximity = new Set<string>();
    if (prevTab) seenProximity.add(prevTab.nodeId);

    for (let i = this.buffer.length - 1; i >= 0 && seenProximity.size < 5; i--) {
      const prior = this.buffer[i];
      if (prior.workspaceId !== event.workspaceId) continue;
      if (prior.nodeId === event.nodeId || seenProximity.has(prior.nodeId)) continue;
      seenProximity.add(prior.nodeId);

      const gapMs = Math.max(0, event.timestamp - prior.timestamp);
      // Closer in time => stronger proximity edge weight
      const closeness = Math.max(0.2, 1 - gapMs / this.slidingWindowMs);
      edges.push({
        sourceId: prior.nodeId,
        targetId: event.nodeId,
        type: 'temporal_proximity',
        weightDelta: Math.round(closeness * 0.85 * 100) / 100,
        gapMs,
        transitionType: event.transitionType,
      });
    }

    this.buffer.push(event);
    if (this.buffer.length > 60) {
      this.buffer.splice(0, this.buffer.length - 60);
    }
    this.lastByTab.set(event.tabId, event);

    return { edges, previousTabEvent: prevTab, dwellTimeMs };
  }

  reset(): void {
    this.buffer = [];
    this.lastByTab.clear();
    this.lastEmitByNode.clear();
  }
}
