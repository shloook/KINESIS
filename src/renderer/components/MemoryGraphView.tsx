import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import {
  Download,
  ExternalLink,
  Flame,
  Lock,
  Maximize2,
  Network,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  EdgeType,
  GraphEdge,
  GraphNode,
  GraphSettings,
  GraphStatsPayload,
  NodeDetailPayload,
  NodeType,
} from '@shared/ipc-contracts';
import { graphService } from '@renderer/services/graphService';
import { GlassSwitch } from '@renderer/components/ui/GlassControls';
import { formatBytes, formatRelativeTime } from '@renderer/lib/fuzzy';

// Theme-aligned node palette (high contrast across dark & light presets, zero purple/violet)
const NODE_COLORS: Record<NodeType, string> = {
  page: '#E5A14B',
  entity: '#4DAE7E',
  topic: '#5A98C4',
  domain: '#94A3B8',
};

function colorWithAlpha(color: string, alpha: number): string {
  const c = color.trim();
  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    const full = raw.length === 3 ? raw.split('').map((ch) => ch + ch).join('') : raw;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const rgb = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) {
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`;
  }
  return c;
}

const NODE_LABELS: Record<NodeType, string> = {
  page: 'Pages',
  entity: 'Entities',
  topic: 'Topics',
  domain: 'Domains',
};

const EDGE_LABELS: Record<EdgeType, string> = {
  navigates_to: 'Navigates',
  backlink: 'Backlink',
  temporal_proximity: 'Temporal',
  mentions_entity: 'Entity',
  belongs_to_topic: 'Topic',
};

const ALL_NODE_TYPES: NodeType[] = ['page', 'entity', 'topic', 'domain'];
const ALL_EDGE_TYPES: EdgeType[] = [
  'navigates_to',
  'backlink',
  'temporal_proximity',
  'mentions_entity',
  'belongs_to_topic',
];

type TimePreset = 'today' | '7d' | '30d' | 'all';

const TIME_PRESET_LABELS: Record<TimePreset, string> = {
  today: '1 day',
  '7d': '7 days',
  '30d': '30 days',
  all: 'All',
};

interface SimNode extends SimulationNodeDatum {
  id: string;
  data: GraphNode;
  radius: number;
  x: number;
  y: number;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  id: string;
  data: GraphEdge;
  source: SimNode | string;
  target: SimNode | string;
}

interface MemoryGraphViewProps {
  onNavigate?: (url: string) => void;
}

function getNodeRadius(node: GraphNode): number {
  const base = node.type === 'topic' ? 8.5 : node.type === 'domain' ? 7 : node.type === 'entity' ? 5.8 : 6.2;
  const scaled = base + Math.sqrt(Math.max(0.5, node.weight)) * 2.4;
  return Math.min(18, Math.max(5, scaled));
}

function getTimeRange(preset: TimePreset): [number, number] | undefined {
  const now = Date.now();
  if (preset === 'today') return [now - 24 * 60 * 60 * 1000, now];
  if (preset === '7d') return [now - 7 * 24 * 60 * 60 * 1000, now];
  if (preset === '30d') return [now - 30 * 24 * 60 * 60 * 1000, now];
  return undefined;
}

export const MemoryGraphView: React.FC<MemoryGraphViewProps> = ({ onNavigate }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const simLinksRef = useRef<SimLink[]>([]);
  const rafRef = useRef<number | null>(null);

  // Camera state kept in ref for smooth 60fps pan/zoom/animation without React re-render overhead
  const cameraRef = useRef({ x: 0, y: 0, k: 1 });
  const cameraAnimRef = useRef<number | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const dragStateRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    node: SimNode | null;
    startX: number;
    startY: number;
    moved: boolean;
  }>({ mode: 'none', node: null, startX: 0, startY: 0, moved: false });
  const neighborMapRef = useRef<Map<string, Set<string>>>(new Map());

  // Reactive UI state
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [stats, setStats] = useState<GraphStatsPayload | null>(null);
  const [settings, setSettings] = useState<GraphSettings | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [totalNodeCount, setTotalNodeCount] = useState(0);
  const [limit, setLimit] = useState(250);

  const [enabledNodeTypes, setEnabledNodeTypes] = useState<NodeType[]>([...ALL_NODE_TYPES]);
  const [enabledEdgeTypes, setEnabledEdgeTypes] = useState<EdgeType[]>([...ALL_EDGE_TYPES]);
  const [timePreset, setTimePreset] = useState<TimePreset>('all');
  const [rootId, setRootId] = useState<string | undefined>(undefined);
  const [depth, setDepth] = useState(2);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GraphNode[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);

  const [selectedDetail, setSelectedDetail] = useState<NodeDetailPayload | null>(null);
  const [securityPanelOpen, setSecurityPanelOpen] = useState(false);
  const [newExclusion, setNewExclusion] = useState('');
  const [confirmShred, setConfirmShred] = useState(false);

  const loadGraph = useCallback(async () => {
    const [sub, st, cfg] = await Promise.all([
      graphService.querySubgraph({
        rootId,
        depth,
        nodeTypes: enabledNodeTypes,
        edgeTypes: enabledEdgeTypes,
        timeRange: getTimeRange(timePreset),
        limit,
      }),
      graphService.getStats(),
      graphService.getSettings(),
    ]);
    setNodes(sub.nodes);
    setEdges(sub.edges);
    setTruncated(sub.truncated);
    setTotalNodeCount(sub.totalNodeCount);
    setStats(st);
    setSettings(cfg);
  }, [depth, enabledEdgeTypes, enabledNodeTypes, limit, rootId, timePreset]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  // Subscribe to live background capture / pin / delete / shred updates
  useEffect(() => {
    let refreshTimer: number | null = null;
    const off = graphService.onGraphUpdated((delta) => {
      setStats(delta.stats);
      if (refreshTimer) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        void loadGraph();
        if (selectedIdRef.current) {
          void graphService.getNodeContext(selectedIdRef.current).then(setSelectedDetail);
        }
      }, 280);
    });
    return () => {
      off();
      if (refreshTimer) window.clearTimeout(refreshTimer);
    };
  }, [loadGraph]);

  // Instant FTS5 search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      void graphService
        .searchNodes(q, {
          nodeTypes: enabledNodeTypes,
          timeRange: getTimeRange(timePreset),
          limit: 12,
        })
        .then((res) => {
          if (!cancelled) setSearchResults(res);
        });
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [enabledNodeTypes, searchQuery, timePreset]);

  // Build adjacency map for instant O(1) 1-hop hover highlighting
  useEffect(() => {
    const adj = new Map<string, Set<string>>();
    for (const n of nodes) adj.set(n.id, new Set([n.id]));
    for (const e of edges) {
      adj.get(e.sourceId)?.add(e.targetId);
      adj.get(e.targetId)?.add(e.sourceId);
    }
    neighborMapRef.current = adj;
  }, [edges, nodes]);

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);

    const rootStyle = getComputedStyle(document.documentElement);
    const bgPrimary = rootStyle.getPropertyValue('--bg-primary').trim() || '#11151C';
    const bgElevated = rootStyle.getPropertyValue('--bg-elevated').trim() || '#181D26';
    const textPrimary = rootStyle.getPropertyValue('--text-primary').trim() || '#E8ECF2';
    const textSecondary = rootStyle.getPropertyValue('--text-secondary').trim() || '#94A3B8';
    const accentPrimary = rootStyle.getPropertyValue('--accent-primary').trim() || '#E5A14B';
    const wsAccent = rootStyle.getPropertyValue('--ws-accent').trim() || accentPrimary;
    const teal = rootStyle.getPropertyValue('--k-teal').trim() || '#4DAE7E';
    const warning = rootStyle.getPropertyValue('--k-warning').trim() || '#E5A14B';
    const fontSans = rootStyle.getPropertyValue('--k-font-sans').trim() || 'Inter, system-ui, sans-serif';

    ctx.fillStyle = bgPrimary;
    ctx.fillRect(0, 0, width, height);

    const cam = cameraRef.current;

    // Subtle technical dot-grid anchored in world coordinates
    const gridSpacing = 48 * cam.k;
    if (gridSpacing >= 18) {
      ctx.fillStyle = colorWithAlpha(textSecondary, 0.1);
      const ox = ((width / 2 + cam.x * cam.k) % gridSpacing + gridSpacing) % gridSpacing;
      const oy = ((height / 2 + cam.y * cam.k) % gridSpacing + gridSpacing) % gridSpacing;
      for (let gx = ox; gx < width; gx += gridSpacing) {
        for (let gy = oy; gy < height; gy += gridSpacing) {
          ctx.fillRect(gx, gy, 1.2, 1.2);
        }
      }
    }

    ctx.translate(width / 2 + cam.x * cam.k, height / 2 + cam.y * cam.k);
    ctx.scale(cam.k, cam.k);

    const focusId = hoveredIdRef.current ?? selectedIdRef.current;
    const activeNeighbors = focusId ? neighborMapRef.current.get(focusId) : null;

    // 1. Draw Edges
    for (const link of simLinksRef.current) {
      const s = link.source as SimNode;
      const t = link.target as SimNode;
      if (typeof s !== 'object' || typeof t !== 'object') continue;

      const isIncident = !focusId || s.id === focusId || t.id === focusId;
      const alpha = isIncident ? (focusId ? 0.92 : 0.42) : 0.08;
      const eType = link.data.type;

      ctx.save();
      ctx.beginPath();

      if (eType === 'temporal_proximity') {
        ctx.setLineDash([4 / cam.k, 4 / cam.k]);
        ctx.strokeStyle = colorWithAlpha(teal, alpha);
        ctx.lineWidth = Math.max(0.7, Math.min(2.2, link.data.weight * 0.7)) / Math.sqrt(cam.k);
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
      } else if (eType === 'backlink') {
        const mx = (s.x + t.x) / 2;
        const my = (s.y + t.y) / 2;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const len = Math.hypot(dx, dy) || 1;
        const cx = mx - (dy / len) * 26;
        const cy = my + (dx / len) * 26;
        ctx.strokeStyle = colorWithAlpha(warning, alpha);
        ctx.lineWidth = 1.2 / Math.sqrt(cam.k);
        ctx.moveTo(s.x, s.y);
        ctx.quadraticCurveTo(cx, cy, t.x, t.y);
      } else if (eType === 'navigates_to') {
        ctx.strokeStyle = colorWithAlpha(accentPrimary, Math.min(1, alpha + 0.15));
        ctx.lineWidth = Math.max(1.0, Math.min(2.8, link.data.weight * 0.85)) / Math.sqrt(cam.k);
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
      } else if (eType === 'mentions_entity') {
        ctx.strokeStyle = colorWithAlpha(teal, alpha * 0.8);
        ctx.lineWidth = 0.85 / Math.sqrt(cam.k);
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
      } else {
        ctx.strokeStyle = colorWithAlpha('#5A98C4', alpha * 0.78);
        ctx.lineWidth = 0.9 / Math.sqrt(cam.k);
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
      }

      ctx.stroke();

      // Solid directed arrowhead for navigates_to
      if (eType === 'navigates_to' && isIncident) {
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.hypot(dx, dy) || 1;
        const ux = dx / dist;
        const uy = dy / dist;
        const tipX = t.x - ux * (t.radius + 2.5);
        const tipY = t.y - uy * (t.radius + 2.5);
        const headLen = 5.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - ux * headLen - uy * 2.8, tipY - uy * headLen + ux * 2.8);
        ctx.lineTo(tipX - ux * headLen + uy * 2.8, tipY - uy * headLen - ux * 2.8);
        ctx.closePath();
        ctx.fillStyle = colorWithAlpha(accentPrimary, Math.min(1, alpha + 0.25));
        ctx.fill();
      }

      ctx.restore();
    }

    // 2. Draw Nodes
    const showAllLabels = cam.k > 1.15 || simNodesRef.current.length <= 65;
    for (const node of simNodesRef.current) {
      const isSelected = node.id === selectedIdRef.current;
      const isHovered = node.id === hoveredIdRef.current;
      const isNeighbor = !focusId || activeNeighbors?.has(node.id);
      const color =
        node.data.type === 'page'
          ? accentPrimary
          : node.data.type === 'entity'
            ? teal
            : node.data.type === 'topic'
              ? '#5A98C4'
              : textSecondary;

      ctx.save();
      ctx.globalAlpha = isNeighbor ? 1 : 0.16;

      // Halo glow for hovered, selected, or pinned anchor nodes
      if (isHovered || isSelected || node.data.pinned) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius + (isSelected ? 6 : 4), 0, Math.PI * 2);
        ctx.fillStyle = isSelected
          ? colorWithAlpha(wsAccent, 0.28)
          : isHovered
            ? colorWithAlpha(color, 0.26)
            : colorWithAlpha(warning, 0.18);
        ctx.fill();
      }

      // Main circle
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      ctx.fillStyle = bgElevated;
      ctx.fill();
      ctx.lineWidth = isSelected || isHovered ? 2.4 : node.data.pinned ? 2 : 1.5;
      ctx.strokeStyle = isSelected ? wsAccent : color;
      ctx.stroke();

      // Inner core dot
      ctx.beginPath();
      ctx.arc(node.x, node.y, Math.max(2, node.radius * 0.45), 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      // Crisp label for focused, pinned, large, or zoomed-in nodes
      if (isSelected || isHovered || node.data.pinned || showAllLabels || node.radius >= 10) {
        const label =
          node.data.label.length > 26 ? `${node.data.label.slice(0, 25)}…` : node.data.label;
        ctx.font = `${isSelected || isHovered ? '600' : '500'} ${isSelected || isHovered ? 11.5 : 10}px ${fontSans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = isSelected || isHovered ? textPrimary : colorWithAlpha(textPrimary, 0.82);
        ctx.fillText(label, node.x, node.y + node.radius + 4);
      }

      ctx.restore();
    }

    ctx.restore();
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawFrame();
    });
  }, [drawFrame]);

  // Redraw canvas automatically when theme preset or workspace accent changes
  useEffect(() => {
    const observer = new MutationObserver(() => scheduleDraw());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme-id', 'data-workspace'],
    });
    return () => observer.disconnect();
  }, [scheduleDraw]);

  // Smooth camera animation to jump to a node (from FTS5 search or focus)
  const animateCameraTo = useCallback(
    (targetX: number, targetY: number, targetK: number) => {
      if (cameraAnimRef.current) cancelAnimationFrame(cameraAnimRef.current);
      const start = { ...cameraRef.current };
      const startTime = performance.now();
      const duration = 420;

      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        cameraRef.current = {
          x: start.x + (-targetX - start.x) * eased,
          y: start.y + (-targetY - start.y) * eased,
          k: start.k + (targetK - start.k) * eased,
        };
        drawFrame();
        if (t < 1) {
          cameraAnimRef.current = requestAnimationFrame(step);
        } else {
          cameraAnimRef.current = null;
        }
      };
      cameraAnimRef.current = requestAnimationFrame(step);
    },
    [drawFrame]
  );

  const fitToScreen = useCallback(() => {
    const list = simNodesRef.current;
    const canvas = canvasRef.current;
    if (!canvas || list.length === 0) {
      animateCameraTo(0, 0, 1);
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of list) {
      minX = Math.min(minX, n.x - n.radius);
      maxX = Math.max(maxX, n.x + n.radius);
      minY = Math.min(minY, n.y - n.radius);
      maxY = Math.max(maxY, n.y + n.radius);
    }
    const spanW = Math.max(80, maxX - minX + 120);
    const spanH = Math.max(80, maxY - minY + 120);
    const k = Math.max(0.25, Math.min(2.2, Math.min(w / spanW, h / spanH)));
    animateCameraTo((minX + maxX) / 2, (minY + maxY) / 2, k);
  }, [animateCameraTo]);

  // Build / update d3-force simulation whenever nodes or edges change
  useEffect(() => {
    const prevPositions = new Map(simNodesRef.current.map((n) => [n.id, { x: n.x, y: n.y }]));
    const simNodes: SimNode[] = nodes.map((n, i) => {
      const prev = prevPositions.get(n.id);
      const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2;
      const spread = 60 + Math.sqrt(i + 1) * 26;
      return {
        id: n.id,
        data: n,
        radius: getNodeRadius(n),
        x: prev?.x ?? Math.cos(angle) * spread,
        y: prev?.y ?? Math.sin(angle) * spread,
      };
    });
    const nodeMap = new Map(simNodes.map((n) => [n.id, n]));
    const simLinks: SimLink[] = edges
      .filter((e) => nodeMap.has(e.sourceId) && nodeMap.has(e.targetId))
      .map((e) => ({
        id: e.id,
        data: e,
        source: e.sourceId,
        target: e.targetId,
      }));

    simNodesRef.current = simNodes;
    simLinksRef.current = simLinks;

    simRef.current?.stop();
    const sim = forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((l) =>
            l.data.type === 'navigates_to' ? 88 : l.data.type === 'temporal_proximity' ? 115 : 74
          )
          .strength((l) => (l.data.type === 'temporal_proximity' ? 0.25 : 0.55))
      )
      .force('charge', forceManyBody<SimNode>().strength(simNodes.length > 350 ? -90 : -210).distanceMax(420))
      .force('center', forceCenter(0, 0))
      .force('collide', forceCollide<SimNode>((d) => d.radius + 9).iterations(1))
      .alpha(0.85)
      .alphaDecay(0.032)
      .on('tick', scheduleDraw);

    simRef.current = sim;
    scheduleDraw();

    return () => {
      sim.stop();
    };
  }, [edges, nodes, scheduleDraw]);

  // Keep canvas sized crisply with container
  useEffect(() => {
    const resize = () => {
      const el = containerRef.current;
      const canvas = canvasRef.current;
      if (!el || !canvas) return;
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      scheduleDraw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [scheduleDraw]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    return {
      x: (sx - rect.width / 2) / cam.k - cam.x,
      y: (sy - rect.height / 2) / cam.k - cam.y,
    };
  };

  const hitTestNode = (wx: number, wy: number): SimNode | null => {
    const list = simNodesRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      if (Math.hypot(wx - n.x, wy - n.y) <= n.radius + 5) {
        return n;
      }
    }
    return null;
  };

  const selectNode = useCallback(
    async (nodeId: string, jumpCamera = false) => {
      selectedIdRef.current = nodeId;
      const detail = await graphService.getNodeContext(nodeId);
      setSelectedDetail(detail);
      if (jumpCamera) {
        const sn = simNodesRef.current.find((n) => n.id === nodeId);
        if (sn) animateCameraTo(sn.x, sn.y, Math.max(1.25, cameraRef.current.k));
      }
      scheduleDraw();
    },
    [animateCameraTo, scheduleDraw]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit) {
      hit.fx = hit.x;
      hit.fy = hit.y;
      dragStateRef.current = {
        mode: 'node',
        node: hit,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
      simRef.current?.alphaTarget(0.22).restart();
    } else {
      dragStateRef.current = {
        mode: 'pan',
        node: null,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.mode === 'node' && ds.node) {
      const world = screenToWorld(e.clientX, e.clientY);
      ds.node.fx = world.x;
      ds.node.fy = world.y;
      ds.moved = true;
      scheduleDraw();
      return;
    }
    if (ds.mode === 'pan') {
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      ds.startX = e.clientX;
      ds.startY = e.clientY;
      ds.moved = ds.moved || Math.hypot(dx, dy) > 2;
      cameraRef.current.x += dx / cameraRef.current.k;
      cameraRef.current.y += dy / cameraRef.current.k;
      scheduleDraw();
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    const nextHover = hit?.id ?? null;
    if (nextHover !== hoveredIdRef.current) {
      hoveredIdRef.current = nextHover;
      e.currentTarget.style.cursor = nextHover ? 'pointer' : 'grab';
      scheduleDraw();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.mode === 'node' && ds.node) {
      ds.node.fx = null;
      ds.node.fy = null;
      simRef.current?.alphaTarget(0);
      if (!ds.moved) {
        void selectNode(ds.node.id, false);
      }
    } else if (ds.mode === 'pan' && !ds.moved) {
      selectedIdRef.current = null;
      setSelectedDetail(null);
      scheduleDraw();
    }
    dragStateRef.current = { mode: 'none', node: null, startX: 0, startY: 0, moved: false };
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    if (hit) {
      setRootId(hit.id);
      void selectNode(hit.id, true);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextK = Math.max(0.22, Math.min(3.5, cameraRef.current.k * factor));
    cameraRef.current.k = nextK;
    scheduleDraw();
  };

  const toggleNodeType = (t: NodeType) => {
    setEnabledNodeTypes((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  };

  const toggleEdgeType = (t: EdgeType) => {
    setEnabledEdgeTypes((prev) =>
      prev.includes(t) ? (prev.length > 1 ? prev.filter((x) => x !== t) : prev) : [...prev, t]
    );
  };

  const nodeCountLabel = useMemo(
    () => `${nodes.length}${totalNodeCount > nodes.length ? ` / ${totalNodeCount}` : ''} nodes · ${edges.length} edges`,
    [edges.length, nodes.length, totalNodeCount]
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden" style={{ backgroundColor: 'var(--k-bg-base)' }}>
      {/* Top Search & Filter Toolbar */}
      <div
        className="z-20 flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2"
        style={{ backgroundColor: 'var(--k-bg-elevated)', borderColor: 'var(--k-border)' }}
      >
        <div className="flex items-center gap-1.5 pr-1">
          <Network className="h-4 w-4" style={{ color: 'var(--k-teal)' }} />
          <span className="text-xs font-semibold tracking-tight" style={{ color: 'var(--k-text-primary)' }}>
            Memory Graph
          </span>
        </div>

        {/* Instant FTS5 search */}
        <div className="relative min-w-[200px] flex-1 max-w-[300px]">
          <div
            className="k-glass-input flex h-7 items-center gap-1.5 px-2"
            style={{
              borderColor: searchFocused ? 'var(--k-accent)' : 'var(--glass-border-color)',
            }}
          >
            <Search className="h-3 w-3 shrink-0" style={{ color: 'var(--k-text-muted)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
              placeholder="FTS5 search nodes & snippets…"
              className="w-full bg-transparent text-[11px] outline-none"
              style={{ color: 'var(--k-text-primary)' }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="opacity-60 hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {searchFocused && searchResults.length > 0 && (
            <div className="k-glass-surface k-glass-surface--elevated kinesis-pop kinesis-scroll absolute top-[2rem] right-0 left-0 z-40 max-h-[16.25rem] overflow-y-auto">
              {searchResults.map((res) => (
                <button
                  key={res.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSearchFocused(false);
                    void selectNode(res.id, true);
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-[var(--k-accent-soft)]"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: NODE_COLORS[res.type] }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-medium" style={{ color: 'var(--k-text-primary)' }}>
                      {res.label}
                    </div>
                    <div className="truncate font-mono text-[9.5px]" style={{ color: 'var(--k-text-muted)' }}>
                      {res.uri ?? res.type}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Node type chips */}
        <div className="flex items-center gap-1">
          {ALL_NODE_TYPES.map((t) => {
            const active = enabledNodeTypes.includes(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggleNodeType(t)}
                className="flex h-6 items-center gap-1 rounded-full border px-2.5 text-[10px] font-medium transition-colors"
                style={{
                  borderColor: active ? `${NODE_COLORS[t]}88` : 'var(--k-border)',
                  backgroundColor: active ? `${NODE_COLORS[t]}1f` : 'transparent',
                  color: active ? 'var(--k-text-primary)' : 'var(--k-text-muted)',
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: NODE_COLORS[t] }} />
                {NODE_LABELS[t]}
              </button>
            );
          })}
        </div>

        {/* Time presets */}
        <div className="flex items-center rounded-full border p-0.5" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)' }}>
          {(['today', '7d', '30d', 'all'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setTimePreset(preset)}
              className="rounded-full px-2.5 py-0.5 font-mono text-[10px] transition-colors"
              style={{
                backgroundColor: timePreset === preset ? 'var(--k-bg-surface-hover)' : 'transparent',
                color: timePreset === preset ? 'var(--k-teal)' : 'var(--k-text-muted)',
              }}
            >
              {TIME_PRESET_LABELS[preset]}
            </button>
          ))}
        </div>

        {/* Ego-network depth slider when focused */}
        {rootId && (
          <div className="flex items-center gap-1.5 rounded-full border px-2.5 py-0.5" style={{ borderColor: 'var(--k-accent)', backgroundColor: 'var(--k-accent-soft)' }}>
            <span className="font-mono text-[10px]" style={{ color: 'var(--k-text-primary)' }}>
              Depth: {depth}
            </span>
            <input
              type="range"
              min={1}
              max={4}
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
              className="w-16 accent-amber-500"
            />
            <button
              type="button"
              onClick={() => setRootId(undefined)}
              title="Exit ego-network focus"
              className="rounded p-0.5 hover:bg-[var(--bg-surface-hover)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        <div className="ml-auto flex items-center gap-1">
          <span className="hidden font-mono text-[10px] lg:inline" style={{ color: 'var(--k-text-muted)' }}>
            {nodeCountLabel}
          </span>
          <button
            type="button"
            onClick={() => {
              cameraRef.current.k = Math.min(3.5, cameraRef.current.k * 1.2);
              scheduleDraw();
            }}
            title="Zoom in"
            className="flex h-6 w-6 items-center justify-center rounded border hover:bg-[var(--k-bg-surface-hover)]"
            style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
          >
            <ZoomIn className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              cameraRef.current.k = Math.max(0.22, cameraRef.current.k * 0.82);
              scheduleDraw();
            }}
            title="Zoom out"
            className="flex h-6 w-6 items-center justify-center rounded border hover:bg-[var(--k-bg-surface-hover)]"
            style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={fitToScreen}
            title="Fit to screen"
            className="flex h-6 w-6 items-center justify-center rounded border hover:bg-[var(--k-bg-surface-hover)]"
            style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
          >
            <Maximize2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setSecurityPanelOpen((v) => !v)}
            title="Encryption, Privacy Exclusions & Retention"
            className="flex h-6 items-center gap-1 rounded border px-2 text-[10px] font-medium"
            style={{
              borderColor: securityPanelOpen ? 'var(--k-teal)' : 'var(--k-border)',
              backgroundColor: securityPanelOpen ? 'var(--k-teal-soft)' : 'var(--k-bg-surface)',
              color: 'var(--k-teal)',
            }}
          >
            <Lock className="h-3 w-3" />
            <span className="hidden sm:inline">AES-256</span>
          </button>
        </div>
      </div>

      {/* Edge filter sub-bar */}
      <div
        className="z-10 flex shrink-0 items-center gap-1.5 border-b px-3 py-1"
        style={{ backgroundColor: 'var(--k-bg-base)', borderColor: 'var(--k-border)' }}
      >
        <span className="text-[9.5px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
          Edges:
        </span>
        {ALL_EDGE_TYPES.map((et) => {
          const active = enabledEdgeTypes.includes(et);
          return (
            <button
              key={et}
              type="button"
              onClick={() => toggleEdgeType(et)}
              className="rounded px-1.5 py-0.5 font-mono text-[9.5px] transition-colors"
              style={{
                backgroundColor: active ? 'var(--k-bg-surface-hover)' : 'transparent',
                color: active ? 'var(--k-text-primary)' : 'var(--k-text-muted)',
              }}
            >
              {EDGE_LABELS[et]}
            </button>
          );
        })}

        {truncated && (
          <button
            type="button"
            onClick={() => setLimit((l) => Math.min(1500, l + 250))}
            className="ml-auto rounded border px-2 py-0.5 font-mono text-[9.5px] font-medium"
            style={{
              borderColor: 'var(--k-accent)',
              backgroundColor: 'var(--k-accent-soft)',
              color: 'var(--k-accent)',
            }}
          >
            Load more neighbors ({nodes.length}/{totalNodeCount})
          </button>
        )}
      </div>

      {timePreset === 'all' && settings && !settings.memory_keep_all_time && (
        <div
          className="z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5"
          style={{
            backgroundColor: 'var(--k-bg-surface)',
            borderColor: 'var(--k-border)',
          }}
        >
          <span className="text-[10.5px]" style={{ color: 'var(--k-text-secondary)' }}>
            Showing up to {settings.ttlDays} days of retained Memory. Enable All-Time storage to keep older entries locally (disabling reverts to {settings.ttlDays}-day retention).
          </span>
          <GlassSwitch
            compact
            label="Allow local storage for All-Time Memory"
            checked={settings.memory_keep_all_time}
            onChange={(next) =>
              void graphService
                .updateSettings({ memory_keep_all_time: next })
                .then((updated) => {
                  setSettings(updated);
                  void loadGraph();
                })
            }
          />
        </div>
      )}

      {/* Main Canvas + Optional Drawers */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div ref={containerRef} className="relative min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              hoveredIdRef.current = null;
              scheduleDraw();
            }}
            onDoubleClick={handleDoubleClick}
            onWheel={handleWheel}
            className="block h-full w-full touch-none"
          />

          {/* Empty state overlay */}
          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
              <div className="k-glass-surface k-glass-surface--elevated pointer-events-auto max-w-md p-6">
                <Sparkles className="mx-auto mb-3 h-7 w-7" style={{ color: 'var(--k-teal)' }} />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                  Your Local Memory Graph Is Empty
                </h2>
                <p className="mt-1.5 text-[0.71875rem] leading-relaxed" style={{ color: 'var(--k-text-secondary)' }}>
                  Browse pages naturally to automatically build an AES-256-GCM encrypted semantic & temporal graph on-device — or seed a local sample dataset to explore right away.
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void graphService.seedSampleMemory().then(() => loadGraph())}
                    className="rounded-full px-3.5 py-1.5 text-xs font-semibold"
                    style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent)' }}
                  >
                    Seed Sample Neural Context
                  </button>
                  <button
                    type="button"
                    onClick={() => void graphService.importEncryptedSnapshot().then(() => loadGraph())}
                    className="k-btn px-3 py-1.5 text-xs"
                  >
                    Import Snapshot
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Legend badge */}
          <div
            className="k-glass-surface pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-full px-3 py-1.5 text-[0.59375rem]"
            style={{ color: 'var(--text-muted)' }}
          >
            <span><strong style={{ color: 'var(--accent-primary)' }}>━━▸</strong> navigates_to</span>
            <span><strong style={{ color: 'var(--k-teal)' }}>┄┄</strong> temporal</span>
            <span><strong style={{ color: 'var(--k-warning)' }}>╭─╮</strong> backlink</span>
            <span>Double-click node to expand ego-network</span>
          </div>
        </div>

        {/* Collapsible Right Detail Drawer */}
        {selectedDetail && (
          <aside
            className="kinesis-scroll flex w-[320px] shrink-0 flex-col overflow-y-auto border-l p-4"
            style={{ backgroundColor: 'var(--k-bg-elevated)', borderColor: 'var(--k-border)' }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[9.5px] uppercase"
                  style={{
                    backgroundColor: `${NODE_COLORS[selectedDetail.node.type]}22`,
                    color: NODE_COLORS[selectedDetail.node.type],
                  }}
                >
                  {selectedDetail.node.type}
                </span>
                <h2 className="mt-1.5 break-words text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                  {selectedDetail.node.label}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  selectedIdRef.current = null;
                  setSelectedDetail(null);
                  scheduleDraw();
                }}
                className="rounded p-1 hover:bg-[var(--k-bg-surface-hover)]"
                style={{ color: 'var(--k-text-muted)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {selectedDetail.node.uri && (
              <div className="mt-2 flex items-center gap-1.5">
                <code className="selectable min-w-0 flex-1 truncate rounded border px-2 py-1 text-[10px]" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)', color: 'var(--k-teal)' }}>
                  {selectedDetail.node.uri}
                </code>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate(selectedDetail.node.uri!)}
                    title="Open in tab"
                    className="rounded border p-1 hover:bg-[var(--k-bg-surface-hover)]"
                    style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            {/* Quick Node Actions */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void graphService.pinNode(selectedDetail.node.id, !selectedDetail.node.pinned)}
                className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium"
                style={{
                  borderColor: selectedDetail.node.pinned ? 'var(--k-warning)' : 'var(--k-border)',
                  backgroundColor: selectedDetail.node.pinned ? 'var(--k-accent-soft)' : 'var(--k-bg-surface)',
                  color: selectedDetail.node.pinned ? 'var(--k-warning)' : 'var(--k-text-secondary)',
                }}
              >
                <Pin className="h-3 w-3" />
                {selectedDetail.node.pinned ? 'Unpin' : 'Pin'}
              </button>
              <button
                type="button"
                onClick={() => setRootId(selectedDetail.node.id)}
                className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium"
                style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)', color: 'var(--k-text-secondary)' }}
              >
                <Network className="h-3 w-3" />
                Focus Ego
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = selectedDetail.node.id;
                  await graphService.deleteNode(id, true);
                  if (rootId === id) setRootId(undefined);
                  selectedIdRef.current = null;
                  setSelectedDetail(null);
                }}
                className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium hover:bg-red-500/15"
                style={{ borderColor: 'var(--k-border)', color: 'var(--k-danger)' }}
              >
                <Trash2 className="h-3 w-3" />
                Delete
              </button>
            </div>

            {/* Metrics */}
            <div className="mt-3 grid grid-cols-3 gap-1.5 font-mono text-[10px]">
              <div className="rounded-[var(--radius-card)] border p-2.5" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}>
                <div style={{ color: 'var(--k-text-muted)' }}>Weight</div>
                <div className="mt-0.5 font-semibold" style={{ color: 'var(--k-text-primary)' }}>{selectedDetail.node.weight.toFixed(2)}</div>
              </div>
              <div className="rounded-[var(--radius-card)] border p-2.5" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}>
                <div style={{ color: 'var(--k-text-muted)' }}>Visits</div>
                <div className="mt-0.5 font-semibold" style={{ color: 'var(--k-text-primary)' }}>{selectedDetail.node.metadata.visitCount}</div>
              </div>
              <div className="rounded-[var(--radius-card)] border p-2.5" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}>
                <div style={{ color: 'var(--k-text-muted)' }}>Last</div>
                <div className="mt-0.5 truncate font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                  {formatRelativeTime(selectedDetail.node.lastSeenAt)}
                </div>
              </div>
            </div>

            {selectedDetail.node.snippet && (
              <div className="mt-3">
                <div className="mb-1 text-[10px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
                  Sanitized Context Snippet
                </div>
                <p className="selectable rounded-[var(--radius-card)] border p-2.5 text-[11px] leading-relaxed" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)', color: 'var(--k-text-secondary)' }}>
                  {selectedDetail.node.snippet}
                </p>
              </div>
            )}

            <RelationList title="Related Topics" items={selectedDetail.relatedTopics} onPick={(id) => void selectNode(id, true)} />
            <RelationList title="Extracted Entities" items={selectedDetail.relatedEntities} onPick={(id) => void selectNode(id, true)} />
            <RelationList title="Forward Links" items={selectedDetail.forwardLinks} onPick={(id) => void selectNode(id, true)} />
            <RelationList title="Backlinks" items={selectedDetail.backlinks} onPick={(id) => void selectNode(id, true)} />
            <RelationList title="Temporal Neighbors" items={selectedDetail.temporalNeighbors} onPick={(id) => void selectNode(id, true)} />

            {selectedDetail.visits.length > 0 && (
              <div className="mt-4">
                <div className="mb-1.5 text-[10px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
                  Visit Timeline ({selectedDetail.visits.length})
                </div>
                <div className="space-y-1">
                  {selectedDetail.visits.slice(0, 8).map((v) => (
                    <div
                      key={v.id}
                      className="flex items-center justify-between rounded-[var(--radius-control)] border px-2.5 py-1 font-mono text-[9.5px]"
                      style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)', color: 'var(--k-text-secondary)' }}
                    >
                      <span>{v.transitionType}</span>
                      <span style={{ color: 'var(--k-text-muted)' }}>
                        {new Date(v.visitedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Encrypted Storage & Privacy Controls Drawer */}
        {securityPanelOpen && stats && settings && (
          <aside
            className="kinesis-scroll flex w-[300px] shrink-0 flex-col gap-3 overflow-y-auto border-l p-4"
            style={{ backgroundColor: 'var(--k-bg-elevated)', borderColor: 'var(--k-border)' }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--k-teal)' }}>
                <Lock className="h-3.5 w-3.5" />
                Encrypted Local Store
              </div>
              <button type="button" onClick={() => setSecurityPanelOpen(false)} className="rounded p-1 hover:bg-[var(--k-bg-surface-hover)]">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1 rounded-[var(--radius-card)] border p-3 font-mono text-[10px]" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)' }}>
              <div className="flex justify-between"><span style={{ color: 'var(--k-text-muted)' }}>Cipher</span><span style={{ color: 'var(--k-teal)' }}>AES-256-GCM</span></div>
              <div className="flex justify-between gap-2"><span style={{ color: 'var(--k-text-muted)' }}>Keystore</span><span className="truncate text-right" style={{ color: 'var(--k-text-primary)' }}>{stats.keyBackend}</span></div>
              <div className="flex justify-between"><span style={{ color: 'var(--k-text-muted)' }}>Schema</span><span>v{stats.schemaVersion} (SQLite+FTS5)</span></div>
              <div className="flex justify-between"><span style={{ color: 'var(--k-text-muted)' }}>Disk Size</span><span>{formatBytes(stats.dbSizeBytes)}</span></div>
              <div className="flex justify-between"><span style={{ color: 'var(--k-text-muted)' }}>Blocked URLs</span><span>{stats.excludedCount}</span></div>
            </div>

            <div className="space-y-2 text-[11px]">
              <GlassSwitch
                compact
                label="Background capture"
                checked={settings.captureEnabled}
                onChange={(next) =>
                  void graphService.updateSettings({ captureEnabled: next }).then(setSettings)
                }
              />
              <GlassSwitch
                compact
                label="Capture body snippets"
                checked={settings.snippetCaptureEnabled}
                onChange={(next) =>
                  void graphService
                    .updateSettings({ snippetCaptureEnabled: next })
                    .then(setSettings)
                }
              />
              <div className="space-y-1 rounded-[var(--radius-card)] border p-2.5" style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)' }}>
                <GlassSwitch
                  compact
                  label="Allow local storage for All-Time Memory"
                  checked={settings.memory_keep_all_time}
                  onChange={(next) =>
                    void graphService
                      .updateSettings({ memory_keep_all_time: next })
                      .then((updated) => {
                        setSettings(updated);
                        void loadGraph();
                      })
                  }
                />
                <div className="text-[9.5px] leading-snug" style={{ color: 'var(--k-text-muted)' }}>
                  {settings.memory_keep_all_time
                    ? 'All Memory entries stay stored locally until cleared. Disabling this reverts to 30-day retention.'
                    : `Entries older than ${settings.ttlDays} days are pruned automatically. Enable to keep All-Time Memory locally.`}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--k-text-secondary)' }}>TTL retention (days)</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  disabled={settings.memory_keep_all_time}
                  value={settings.ttlDays}
                  onChange={(e) =>
                    void graphService
                      .updateSettings({ ttlDays: Math.max(1, Math.min(365, Number(e.target.value) || 30)) })
                      .then(setSettings)
                  }
                  className="w-16 rounded border px-1.5 py-0.5 text-right font-mono text-[10.5px] disabled:opacity-50"
                  style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)', color: 'var(--k-text-primary)' }}
                />
              </div>
            </div>

            {/* Custom URL exclusions */}
            <div>
              <div className="mb-1 text-[10px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
                Custom Exclusions
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = newExclusion.trim();
                  if (!val) return;
                  const next = Array.from(new Set([...settings.customExclusions, val]));
                  void graphService.updateSettings({ customExclusions: next }).then(setSettings);
                  setNewExclusion('');
                }}
                className="flex gap-1"
              >
                <input
                  type="text"
                  value={newExclusion}
                  onChange={(e) => setNewExclusion(e.target.value)}
                  placeholder="internal.corp or /private"
                  className="min-w-0 flex-1 rounded border px-2 py-1 font-mono text-[10px] outline-none"
                  style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-input)', color: 'var(--k-text-primary)' }}
                />
                <button
                  type="submit"
                  className="rounded border px-2 py-1 hover:bg-[var(--k-bg-surface-hover)]"
                  style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
                >
                  <Plus className="h-3 w-3" />
                </button>
              </form>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {settings.customExclusions.map((ex) => (
                  <span
                    key={ex}
                    className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9.5px]"
                    style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
                  >
                    {ex}
                    <button
                      type="button"
                      onClick={() =>
                        void graphService
                          .updateSettings({ customExclusions: settings.customExclusions.filter((x) => x !== ex) })
                          .then(setSettings)
                      }
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            {/* Backup, Prune & Shred */}
            <div className="mt-auto space-y-1.5 border-t pt-3" style={{ borderColor: 'var(--k-border)' }}>
              <button
                type="button"
                onClick={() => void graphService.seedSampleMemory().then(() => loadGraph())}
                className="flex w-full items-center justify-center gap-1.5 rounded-full border py-1.5 text-[11px] hover:bg-[var(--k-bg-surface-hover)]"
                style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
              >
                <Sparkles className="h-3 w-3" style={{ color: 'var(--k-accent)' }} />
                Seed Sample Context
              </button>
              <button
                type="button"
                onClick={() => void graphService.exportEncryptedSnapshot()}
                className="flex w-full items-center justify-center gap-1.5 rounded-full border py-1.5 text-[11px] hover:bg-[var(--k-bg-surface-hover)]"
                style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-primary)' }}
              >
                <Download className="h-3 w-3" />
                Export Encrypted (.kngr)
              </button>
              <button
                type="button"
                onClick={() => void graphService.importEncryptedSnapshot().then(() => loadGraph())}
                className="flex w-full items-center justify-center gap-1.5 rounded-full border py-1.5 text-[11px] hover:bg-[var(--k-bg-surface-hover)]"
                style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-primary)' }}
              >
                <Upload className="h-3 w-3" />
                Import Encrypted Snapshot
              </button>
              <button
                type="button"
                onClick={() => void graphService.pruneExpired().then(() => loadGraph())}
                className="flex w-full items-center justify-center gap-1.5 rounded-full border py-1.5 text-[11px] hover:bg-[var(--k-bg-surface-hover)]"
                style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
              >
                <RefreshCw className="h-3 w-3" />
                Prune Expired Nodes
              </button>

              {!confirmShred ? (
                <button
                  type="button"
                  onClick={() => setConfirmShred(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full border py-1.5 text-[11px] font-semibold hover:bg-red-500/15"
                  style={{ borderColor: 'color-mix(in srgb, var(--k-danger) 45%, transparent)', color: 'var(--k-danger)' }}
                >
                  <Flame className="h-3.5 w-3.5" />
                  Shred Local Memory
                </button>
              ) : (
                <div className="rounded-[var(--radius-card)] border p-2.5 text-center" style={{ borderColor: 'var(--k-danger)', backgroundColor: 'color-mix(in srgb, var(--k-danger) 10%, transparent)' }}>
                  <div className="mb-1.5 text-[10.5px]" style={{ color: 'var(--k-danger)' }}>
                    Overwrite DB & rotate OS keychain key?
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmShred(false)}
                      className="flex-1 rounded-full border py-1 text-[10px]"
                      style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await graphService.shredLocalMemory();
                        setConfirmShred(false);
                        setSelectedDetail(null);
                        selectedIdRef.current = null;
                        setRootId(undefined);
                        await loadGraph();
                      }}
                      className="flex-1 rounded-full py-1 text-[10px] font-semibold"
                      style={{ backgroundColor: 'var(--k-danger)', color: 'var(--on-danger)' }}
                    >
                      Confirm Shred
                    </button>
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

function RelationList({
  title,
  items,
  onPick,
}: {
  title: string;
  items: Array<{ node: GraphNode }>;
  onPick: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4">
      <div className="mb-1.5 text-[10px] font-semibold tracking-wider uppercase" style={{ color: 'var(--k-text-muted)' }}>
        {title} ({items.length})
      </div>
      <div className="space-y-1">
        {items.slice(0, 8).map((item) => (
          <button
            key={item.node.id}
            type="button"
            onClick={() => onPick(item.node.id)}
            className="flex w-full items-center gap-2 rounded-[var(--radius-control)] border px-2.5 py-1.5 text-left transition-colors hover:border-[var(--k-border-strong)] hover:bg-[var(--k-bg-surface-hover)]"
            style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: NODE_COLORS[item.node.type] }}
            />
            <span className="min-w-0 flex-1 truncate text-[11px]" style={{ color: 'var(--k-text-primary)' }}>
              {item.node.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
