import {
  DEFAULT_TIME_TRAVEL_RING_CONFIG,
  type TimeTravelBaselineSnapshot,
  type TimeTravelDerivedState,
  type TimeTravelDomNode,
  type TimeTravelEvent,
  type TimeTravelEventInput,
  type TimeTravelMemoryNode,
  type TimeTravelRingConfig,
  type TimeTravelSnapshotPayload,
  type TimeTravelWhyLink,
  type TimeTravelWhyResult,
} from '@shared/timeTravel';

export interface TimeTravelEngineOptions {
  ringConfig?: Partial<TimeTravelRingConfig>;
  resolveGraphNodeId?: (url: string, category: TimeTravelEventInput['category'], target: string) => string | null;
}

interface TabTimeline {
  tabId: string;
  workspaceId: string;
  baseline: TimeTravelBaselineSnapshot;
  events: TimeTravelEvent[];
  memoryNodes: Map<string, TimeTravelMemoryNode>;
  nextSeq: number;
  totalRecorded: number;
  evictedCount: number;
  byteSize: number;
  lastInputSeq: number | null;
  lastInputAt: number;
}

const CAUSAL_INPUT_WINDOW_MS = 650;
const MAX_CONSOLE_DERIVED = 200;
const MAX_NETWORK_DERIVED = 250;

function makeEmptyBaseline(url = 'about:blank', title = ''): TimeTravelBaselineSnapshot {
  return {
    url,
    title,
    capturedAt: Date.now(),
    viewport: { width: 1280, height: 800 },
    scroll: { x: 0, y: 0 },
    domNodes: {},
    cssVars: {},
    stylesheets: [],
    storage: {
      localStorage: {},
      sessionStorage: {},
      cookies: [],
    },
  };
}

function cloneBaseline(b: TimeTravelBaselineSnapshot): TimeTravelBaselineSnapshot {
  const domNodes: Record<string, TimeTravelDomNode> = {};
  for (const [k, v] of Object.entries(b.domNodes)) {
    domNodes[k] = {
      tag: v.tag,
      id: v.id,
      classes: [...v.classes],
      text: v.text,
      attrs: { ...v.attrs },
      inlineStyle: v.inlineStyle ? { ...v.inlineStyle } : undefined,
    };
  }
  return {
    url: b.url,
    title: b.title,
    capturedAt: b.capturedAt,
    viewport: { ...b.viewport },
    scroll: { ...b.scroll },
    domNodes,
    cssVars: { ...b.cssVars },
    stylesheets: [...b.stylesheets],
    storage: {
      localStorage: { ...b.storage.localStorage },
      sessionStorage: { ...b.storage.sessionStorage },
      cookies: [...b.storage.cookies],
    },
  };
}

export function estimateEventBytes(event: Omit<TimeTravelEvent, 'approxBytes'>): number {
  try {
    return 128 + Buffer.byteLength(JSON.stringify(event), 'utf8');
  } catch {
    return 256;
  }
}

function ensureDomNode(nodes: Record<string, TimeTravelDomNode>, key: string): TimeTravelDomNode {
  const existing = nodes[key];
  if (existing) return existing;
  const created: TimeTravelDomNode = {
    tag: key.startsWith('#') ? 'element' : 'node',
    id: key.startsWith('#') ? key.slice(1) : undefined,
    classes: [],
    attrs: {},
  };
  nodes[key] = created;
  return created;
}

/**
 * Pure deterministic reducer applying one logged event to a reconstructed tab state.
 * Never mutates the original baseline or append-only event log.
 */
function applyEventToState(
  state: TimeTravelDerivedState,
  event: TimeTravelEvent,
  memoryMap: Map<string, TimeTravelMemoryNode>
): void {
  const p = event.payload;
  state.appliedCount += 1;

  if (event.category === 'dom') {
    if (event.action === 'dom.insert') {
      const tag = typeof p.tag === 'string' ? p.tag.toLowerCase() : 'div';
      const classes = Array.isArray(p.classes) ? p.classes.map(String) : [];
      const attrs = p.attrs && typeof p.attrs === 'object' ? (p.attrs as Record<string, string>) : {};
      state.domNodes[event.target] = {
        tag,
        id: typeof p.id === 'string' ? p.id : undefined,
        classes,
        text: typeof p.text === 'string' ? p.text : undefined,
        attrs: { ...attrs },
      };
    } else if (event.action === 'dom.remove') {
      delete state.domNodes[event.target];
    } else if (event.action === 'dom.attr') {
      const node = ensureDomNode(state.domNodes, event.target);
      const name = typeof p.name === 'string' ? p.name : '';
      const val = p.value === null || p.value === undefined ? null : String(p.value);
      if (name) {
        if (val === null) delete node.attrs[name];
        else node.attrs[name] = val;
        if (name === 'class') {
          node.classes = val ? val.split(/\s+/).filter(Boolean) : [];
        }
      }
    } else if (event.action === 'dom.text') {
      const node = ensureDomNode(state.domNodes, event.target);
      node.text = typeof p.text === 'string' ? p.text : '';
    }
  } else if (event.category === 'css') {
    if (event.action === 'css.var') {
      const val = p.value === null || p.value === undefined ? null : String(p.value);
      if (val === null) delete state.cssVars[event.target];
      else state.cssVars[event.target] = val;
    } else if (event.action === 'css.rule') {
      if (typeof p.rule === 'string' && p.rule) {
        state.stylesheets.push(p.rule);
        if (state.stylesheets.length > 200) state.stylesheets.shift();
      }
    } else if (event.action === 'css.class') {
      const node = ensureDomNode(state.domNodes, event.target);
      const cls = typeof p.className === 'string' ? p.className : '';
      const op = typeof p.op === 'string' ? p.op : 'add';
      if (cls) {
        if (op === 'remove') node.classes = node.classes.filter((c) => c !== cls);
        else if (!node.classes.includes(cls)) node.classes.push(cls);
      }
    } else if (event.action === 'css.style') {
      const node = ensureDomNode(state.domNodes, event.target);
      const prop = typeof p.property === 'string' ? p.property : '';
      const val = p.value === null || p.value === undefined ? null : String(p.value);
      if (prop) {
        node.inlineStyle = node.inlineStyle ?? {};
        if (val === null || val === '') delete node.inlineStyle[prop];
        else node.inlineStyle[prop] = val;
      }
    }
  } else if (event.category === 'storage') {
    const scope = p.scope === 'sessionStorage' ? 'sessionStorage' : p.scope === 'cookie' ? 'cookie' : 'localStorage';
    const key = typeof p.key === 'string' ? p.key : event.target;
    if (scope === 'cookie') {
      if (event.action === 'storage.remove') {
        state.storage.cookies = state.storage.cookies.filter((c) => !c.startsWith(`${key}=`));
      } else if (typeof p.value === 'string') {
        state.storage.cookies = state.storage.cookies.filter((c) => !c.startsWith(`${key}=`));
        state.storage.cookies.push(`${key}=${p.value}`);
      }
    } else {
      const bucket = state.storage[scope];
      if (event.action === 'storage.clear') {
        for (const k of Object.keys(bucket)) delete bucket[k];
      } else if (event.action === 'storage.remove') {
        delete bucket[key];
      } else {
        bucket[key] = p.value === undefined ? '' : String(p.value);
      }
    }
  } else if (event.category === 'console') {
    state.consoleEntries.push({
      seq: event.seq,
      level: typeof p.level === 'string' ? p.level : event.action.replace(/^console\./, ''),
      message: event.summary,
      timestamp: event.timestamp,
    });
    if (state.consoleEntries.length > MAX_CONSOLE_DERIVED) state.consoleEntries.shift();
  } else if (event.category === 'network') {
    state.networkEntries.push({
      seq: event.seq,
      action: event.action,
      url: event.target,
      status: typeof p.status === 'number' ? p.status : undefined,
      blocked: Boolean(p.blocked || event.action === 'network.blocked'),
      rule: typeof p.rule === 'string' ? p.rule : undefined,
      timestamp: event.timestamp,
    });
    if (state.networkEntries.length > MAX_NETWORK_DERIVED) state.networkEntries.shift();
  } else if (event.category === 'input' && event.action === 'input.scroll') {
    const x = typeof p.x === 'number' ? p.x : state.scroll.x;
    const y = typeof p.y === 'number' ? p.y : state.scroll.y;
    state.scroll = { x, y };
  }

  // Track memory node lifecycle as of this event sequence point
  if (event.memoryNodeId) {
    const freed =
      event.action === 'dom.remove' ||
      event.action === 'storage.remove' ||
      event.action === 'storage.clear' ||
      event.action === 'network.response' ||
      event.action === 'network.blocked';
    const existing = memoryMap.get(event.memoryNodeId);
    if (existing) {
      if (freed && existing.freedAtSeq === null) {
        existing.freedAtSeq = event.seq;
        existing.retained = false;
      }
    } else {
      const kind: TimeTravelMemoryNode['kind'] =
        event.category === 'dom'
          ? 'dom-node'
          : event.category === 'network'
            ? 'network-buffer'
            : event.category === 'storage'
              ? 'storage-entry'
              : event.category === 'input'
                ? 'listener'
                : 'closure';
      memoryMap.set(event.memoryNodeId, {
        id: event.memoryNodeId,
        kind,
        label: event.target,
        allocatedAtSeq: event.seq,
        freedAtSeq: freed ? event.seq : null,
        bytes: event.heapAllocBytes,
        retained: !freed,
        graphNodeId: null,
      });
    }
  }
}

/**
 * Built-from-scratch, deterministic, bounded ring-buffer Time-Travel Debugging Engine.
 * Each tab maintains an isolated baseline snapshot + strictly append-only event log.
 */
export class TimeTravelEngine {
  private readonly tabs = new Map<string, TabTimeline>();
  private readonly ringConfig: TimeTravelRingConfig;
  private readonly resolveGraphNodeId?: TimeTravelEngineOptions['resolveGraphNodeId'];

  constructor(options?: TimeTravelEngineOptions) {
    this.ringConfig = {
      maxEvents: options?.ringConfig?.maxEvents ?? DEFAULT_TIME_TRAVEL_RING_CONFIG.maxEvents,
      maxBytes: options?.ringConfig?.maxBytes ?? DEFAULT_TIME_TRAVEL_RING_CONFIG.maxBytes,
    };
    this.resolveGraphNodeId = options?.resolveGraphNodeId;
  }

  private ensureTab(tabId: string, workspaceId: string, url = 'about:blank'): TabTimeline {
    const existing = this.tabs.get(tabId);
    if (existing) {
      existing.workspaceId = workspaceId || existing.workspaceId;
      return existing;
    }
    const created: TabTimeline = {
      tabId,
      workspaceId,
      baseline: makeEmptyBaseline(url),
      events: [],
      memoryNodes: new Map(),
      nextSeq: 1,
      totalRecorded: 0,
      evictedCount: 0,
      byteSize: 0,
      lastInputSeq: null,
      lastInputAt: 0,
    };
    this.tabs.set(tabId, created);
    return created;
  }

  initTabBaseline(tabId: string, workspaceId: string, baseline: TimeTravelBaselineSnapshot): void {
    const timeline: TabTimeline = {
      tabId,
      workspaceId,
      baseline: cloneBaseline(baseline),
      events: [],
      memoryNodes: new Map(),
      nextSeq: 1,
      totalRecorded: 0,
      evictedCount: 0,
      byteSize: 0,
      lastInputSeq: null,
      lastInputAt: 0,
    };
    this.tabs.set(tabId, timeline);
  }

  appendEvent(tabId: string, workspaceId: string, input: TimeTravelEventInput): TimeTravelEvent {
    const tl = this.ensureTab(tabId, workspaceId);
    const seq = tl.nextSeq++;
    const ts = input.timestamp ?? Date.now();

    let parentSeq = input.parentSeq ?? null;
    if (
      parentSeq === null &&
      input.category !== 'input' &&
      tl.lastInputSeq !== null &&
      ts - tl.lastInputAt <= CAUSAL_INPUT_WINDOW_MS
    ) {
      parentSeq = tl.lastInputSeq;
    }

    const memoryNodeId =
      input.memoryNodeId !== undefined
        ? input.memoryNodeId
        : `mem:${input.category}:${input.target.slice(0, 64)}`;
    const heapAllocBytes =
      typeof input.heapAllocBytes === 'number' && input.heapAllocBytes >= 0
        ? input.heapAllocBytes
        : input.category === 'dom'
          ? 256
          : input.category === 'network'
            ? 1024
            : input.category === 'storage'
              ? 192
              : 128;

    const baseEvt: Omit<TimeTravelEvent, 'approxBytes'> = {
      seq,
      timestamp: ts,
      category: input.category,
      action: input.action,
      target: input.target,
      summary: input.summary.slice(0, 320),
      payload: input.payload ? { ...input.payload } : {},
      parentSeq,
      memoryNodeId,
      heapAllocBytes,
    };
    const event: TimeTravelEvent = {
      ...baseEvt,
      approxBytes: estimateEventBytes(baseEvt),
    };

    tl.events.push(event);
    tl.totalRecorded += 1;
    tl.byteSize += event.approxBytes;

    if (input.category === 'input' && input.action !== 'input.scroll') {
      tl.lastInputSeq = seq;
      tl.lastInputAt = ts;
    }

    // Track live memory allocation node & link to Memory Graph when available
    if (memoryNodeId) {
      const freed =
        event.action === 'dom.remove' ||
        event.action === 'storage.remove' ||
        event.action === 'storage.clear' ||
        event.action === 'network.response' ||
        event.action === 'network.blocked';
      const existingNode = tl.memoryNodes.get(memoryNodeId);
      if (existingNode) {
        if (freed && existingNode.freedAtSeq === null) {
          existingNode.freedAtSeq = seq;
          existingNode.retained = false;
        }
      } else {
        const graphNodeId = this.resolveGraphNodeId?.(tl.baseline.url, event.category, event.target) ?? null;
        tl.memoryNodes.set(memoryNodeId, {
          id: memoryNodeId,
          kind:
            event.category === 'dom'
              ? 'dom-node'
              : event.category === 'network'
                ? 'network-buffer'
                : event.category === 'storage'
                  ? 'storage-entry'
                  : event.category === 'input'
                    ? 'listener'
                    : 'closure',
          label: event.target,
          allocatedAtSeq: seq,
          freedAtSeq: freed ? seq : null,
          bytes: heapAllocBytes,
          retained: !freed,
          graphNodeId,
        });
      }
    }

    this.enforceRingCap(tl);
    return event;
  }

  /**
   * Evicts oldest delta events when exceeding event count or byte budget while
   * rolling forward the baseline snapshot so replay remains deterministic.
   */
  private enforceRingCap(tl: TabTimeline): void {
    while (
      tl.events.length > 0 &&
      (tl.events.length > this.ringConfig.maxEvents || tl.byteSize > this.ringConfig.maxBytes)
    ) {
      const evicted = tl.events.shift();
      if (!evicted) break;
      tl.byteSize = Math.max(0, tl.byteSize - evicted.approxBytes);
      tl.evictedCount += 1;

      const rolling: TimeTravelDerivedState = {
        uptoSeq: evicted.seq,
        appliedCount: 0,
        skippedCount: 0,
        domNodes: tl.baseline.domNodes,
        cssVars: tl.baseline.cssVars,
        stylesheets: tl.baseline.stylesheets,
        storage: tl.baseline.storage,
        scroll: tl.baseline.scroll,
        consoleEntries: [],
        networkEntries: [],
        memoryNodes: [],
        retainedBytes: 0,
      };
      applyEventToState(rolling, evicted, new Map());
      tl.baseline.scroll = rolling.scroll;

      if (tl.memoryNodes.size > this.ringConfig.maxEvents) {
        for (const [id, node] of tl.memoryNodes.entries()) {
          if (!node.retained && node.freedAtSeq !== null && node.freedAtSeq <= evicted.seq) {
            tl.memoryNodes.delete(id);
          }
          if (tl.memoryNodes.size <= this.ringConfig.maxEvents) break;
        }
      }
    }
  }

  /**
   * Deterministically re-derives tab state forward from baseline snapshot up to `uptoSeq`,
   * honoring non-destructive What-If `skippedSeqs` without modifying the append-only log.
   */
  replay(
    tabId: string,
    options?: { uptoSeq?: number; skippedSeqs?: number[] }
  ): TimeTravelDerivedState {
    const tl = this.tabs.get(tabId);
    const base = tl ? cloneBaseline(tl.baseline) : makeEmptyBaseline();
    const skipped = new Set(options?.skippedSeqs ?? []);
    const latestSeq = tl && tl.events.length > 0 ? tl.events[tl.events.length - 1].seq : 0;
    const uptoSeq =
      options?.uptoSeq !== undefined ? Math.max(0, Math.min(options.uptoSeq, latestSeq)) : latestSeq;

    const state: TimeTravelDerivedState = {
      uptoSeq,
      appliedCount: 0,
      skippedCount: 0,
      domNodes: base.domNodes,
      cssVars: base.cssVars,
      stylesheets: base.stylesheets,
      storage: base.storage,
      scroll: base.scroll,
      consoleEntries: [],
      networkEntries: [],
      memoryNodes: [],
      retainedBytes: 0,
    };

    if (!tl) return state;

    const replayMemory = new Map<string, TimeTravelMemoryNode>();
    for (const evt of tl.events) {
      if (evt.seq > uptoSeq) break;
      if (skipped.has(evt.seq)) {
        state.skippedCount += 1;
        continue;
      }
      applyEventToState(state, evt, replayMemory);
    }

    // Attach graph node links resolved from live timeline memory map
    const nodes: TimeTravelMemoryNode[] = [];
    let retainedBytes = 0;
    for (const node of replayMemory.values()) {
      const live = tl.memoryNodes.get(node.id);
      if (live?.graphNodeId) node.graphNodeId = live.graphNodeId;
      nodes.push(node);
      if (node.retained) retainedBytes += node.bytes;
    }
    state.memoryNodes = nodes;
    state.retainedBytes = retainedBytes;
    return state;
  }

  /**
   * Traces the causal `parentSeq` chain backward from a specific sequence ID or target selector.
   */
  explainWhy(
    tabId: string,
    targetOrSeq: number | string,
    skippedSeqs?: number[]
  ): TimeTravelWhyResult {
    const tl = this.tabs.get(tabId);
    const query = String(targetOrSeq);
    if (!tl || tl.events.length === 0) {
      return {
        query,
        targetSeq: null,
        explanation: 'No timeline events recorded for this tab yet.',
        chain: [],
      };
    }

    const bySeq = new Map<number, TimeTravelEvent>();
    for (const evt of tl.events) bySeq.set(evt.seq, evt);
    const skipped = new Set(skippedSeqs ?? []);

    let seed: TimeTravelEvent | undefined;
    if (typeof targetOrSeq === 'number') {
      seed = bySeq.get(targetOrSeq);
    } else {
      const needle = targetOrSeq.trim().toLowerCase();
      for (let i = tl.events.length - 1; i >= 0; i--) {
        const evt = tl.events[i];
        if (
          evt.target.toLowerCase() === needle ||
          evt.target.toLowerCase().includes(needle) ||
          evt.summary.toLowerCase().includes(needle)
        ) {
          seed = evt;
          break;
        }
      }
    }

    if (!seed) {
      return {
        query,
        targetSeq: null,
        explanation: `No logged event matched "${query}" inside the current ring buffer.`,
        chain: [],
      };
    }

    const chain: TimeTravelWhyLink[] = [];
    const visited = new Set<number>();
    let cursor: TimeTravelEvent | undefined = seed;
    while (cursor && !visited.has(cursor.seq) && chain.length < 24) {
      visited.add(cursor.seq);
      chain.push({
        seq: cursor.seq,
        category: cursor.category,
        action: cursor.action,
        target: cursor.target,
        summary: cursor.summary,
        timestamp: cursor.timestamp,
        parentSeq: cursor.parentSeq,
        skipped: skipped.has(cursor.seq),
        memoryNodeId: cursor.memoryNodeId,
      });
      cursor = cursor.parentSeq !== null ? bySeq.get(cursor.parentSeq) : undefined;
    }

    const explanation = chain
      .map((link, idx) => {
        const skipTag = link.skipped ? ' [SKIPPED]' : '';
        if (idx === 0) {
          return `${link.target} changed (${link.action}: ${link.summary}) at #${link.seq}${skipTag}`;
        }
        return `triggered by ${link.action} on ${link.target} at #${link.seq}${skipTag}`;
      })
      .join(' ← ');

    return {
      query,
      targetSeq: seed.seq,
      explanation,
      chain,
    };
  }

  getSnapshot(
    tabId: string,
    workspaceId: string,
    options?: { uptoSeq?: number; skippedSeqs?: number[] }
  ): TimeTravelSnapshotPayload {
    const tl = this.tabs.get(tabId);
    if (!tl) {
      return {
        tabId,
        workspaceId,
        url: 'about:blank',
        baseline: makeEmptyBaseline(),
        events: [],
        ringConfig: { ...this.ringConfig },
        totalRecorded: 0,
        evictedCount: 0,
        byteSize: 0,
        latestSeq: 0,
        derived: this.replay(tabId, options),
      };
    }
    return {
      tabId: tl.tabId,
      workspaceId: tl.workspaceId,
      url: tl.baseline.url,
      baseline: cloneBaseline(tl.baseline),
      events: tl.events.slice(-400),
      ringConfig: { ...this.ringConfig },
      totalRecorded: tl.totalRecorded,
      evictedCount: tl.evictedCount,
      byteSize: tl.byteSize,
      latestSeq: tl.events.length > 0 ? tl.events[tl.events.length - 1].seq : 0,
      derived: this.replay(tabId, options),
    };
  }

  clearTab(tabId: string): void {
    const tl = this.tabs.get(tabId);
    if (!tl) return;
    tl.events = [];
    tl.memoryNodes.clear();
    tl.byteSize = 0;
    tl.evictedCount = 0;
    tl.lastInputSeq = null;
    tl.lastInputAt = 0;
  }

  deleteTab(tabId: string): void {
    this.tabs.delete(tabId);
  }
}
