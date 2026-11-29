import { Background, BackgroundVariant, Controls, type Edge, type EdgeTypes, MiniMap, type Node, type NodeTypes, type OnNodesChange, Panel, ReactFlow, useNodesInitialized, useReactFlow, useViewportStore } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toPng, toSvg } from 'html-to-image';
import { ImageDown, Info, Maximize2, Minimize2, Pin, Search, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../ui';
import { nodeTypes as cardNodeTypes } from './card-node';

/** Fields every graph card carries, so search and focus work on any card type. */
export type Searchable = { title: string; subtitle?: string | undefined; method?: string | undefined; /** Extra text search matches, such as the full path behind a shortened title. */ search?: string | undefined };

/**
 * The shared graph view. Hovering a card (or selecting one with `focusId`)
 * lights up it and its direct neighbours and dims the rest; hovering a link
 * lights up the link and its two ends; the search box highlights matching cards.
 *
 * Nodes are kept in local state fed by React Flow's own changes, so the size
 * it measured stays on each node. Without that, every hover handed React Flow
 * new, unmeasured nodes, which it hides until measured again: the hidden card
 * fired "mouse leave", the hover cleared, the card came back, and the graph
 * blinked in a loop.
 */
export function GraphCanvas<N extends Node<Searchable>>({
  nodes,
  edges,
  onNodeClick,
  height = 620,
  label,
  title,
  legend,
  toolbar,
  footer,
  aside,
  focusId,
  nodeTypes = cardNodeTypes as NodeTypes,
  edgeTypes,
  searchable = true,
  minimap = true,
  onEdgeClick,
  onPaneClick,
  highlight,
  exportName,
  draggable = false,
  pinOnClick = true,
  hoverFocus = true,
  minFitZoom,
}: {
  nodes: N[];
  edges: Edge[];
  onNodeClick?: (node: N) => void;
  height?: number;
  label: string;
  title?: string;
  legend?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  aside?: ReactNode;
  focusId?: string | null;
  nodeTypes?: NodeTypes;
  edgeTypes?: EdgeTypes;
  searchable?: boolean;
  minimap?: boolean;
  onEdgeClick?: (edge: Edge) => void;
  onPaneClick?: () => void;
  /** A fixed set of cards and links to light up (a path, a selected link); wins over hover. */
  highlight?: { nodes: Set<string>; edges: Set<string> } | null;
  /** File name for the PNG/SVG export buttons; no buttons when absent. */
  exportName?: string;
  /** Cards can be dragged; moved cards keep their place until "Tidy up". */
  draggable?: boolean;
  /** Clicking a card pins it and dims the rest (off for boards whose cards hold their own buttons). */
  pinOnClick?: boolean;
  /** Hovering a card lights up its neighbours and dims the rest. */
  hoverFocus?: boolean;
  /** Never fit so far out that text gets smaller than this zoom; the rest is a pan away. */
  minFitZoom?: number;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<Edge | null>(null);
  const [query, setQuery] = useState('');
  // Which match the camera is on (Enter / Shift+Enter step through them); null = all matches in view.
  const [cursor, setCursor] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  // Pinned focus: a clicked card keeps its neighbourhood lit until Esc, a click on empty canvas, or ✕.
  const [pinned, setPinned] = useState<string | null>(null);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [isolate, setIsolate] = useState(false);
  // Zoomed far out, cards show only their title and links lose their labels.
  const [far, setFar] = useState(false);
  const focus = pinned ?? (hoveredEdge ? null : ((hoverFocus ? hovered : null) ?? focusId ?? null));

  // Local copy of the nodes that keeps React Flow's measurements across updates.
  const [rfNodes, setRfNodes] = useState<N[]>(nodes);
  // Where the person dragged cards to; kept across redraws until "Tidy up".
  const dragged = useRef(new Map<string, { x: number; y: number }>());
  const [movedCount, setMovedCount] = useState(0);
  useEffect(() => {
    setRfNodes((prev) => {
      const measured = new Map(prev.map((p) => [p.id, p.measured]));
      return nodes.map((n) => {
        const m = measured.get(n.id);
        const at = dragged.current.get(n.id);
        const withPos = at ? { ...n, position: at } : n;
        return m ? { ...withPos, measured: m } : withPos;
      });
    });
  }, [nodes, movedCount]);
  const onNodesChange: OnNodesChange<N> = useCallback((changes) => {
    for (const c of changes) {
      if (c.type === 'position' && c.position && c.dragging) dragged.current.set(c.id, c.position);
      if (c.type === 'position' && c.dragging === false) setMovedCount(dragged.current.size);
    }
    setRfNodes((ns) => changes.applyTo(ns));
  }, []);
  const tidy = () => {
    dragged.current.clear();
    setMovedCount(0);
    setRfNodes(nodes);
  };

  // Moving from one card to the next passes over empty canvas; a short delay
  // before clearing the hover keeps the graph from flashing back to normal.
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverNode = useCallback((id: string | null) => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    if (id) setHovered(id);
    else leaveTimer.current = setTimeout(() => setHovered(null), 120);
  }, []);
  const hoverEdge = useCallback((e: Edge | null) => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    if (e) setHoveredEdge(e);
    else leaveTimer.current = setTimeout(() => setHoveredEdge(null), 120);
  }, []);
  useEffect(() => () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
  }, []);

  useEffect(() => {
    if (!expanded && !pinned) return;
    // Esc unpins first, then leaves full screen.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pinned) setPinned(null);
      else setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded, pinned]);
  // A pinned card that is no longer in the graph (filter, other view) is let go.
  useEffect(() => {
    if (pinned && !nodes.some((n) => n.id === pinned)) setPinned(null);
  }, [nodes, pinned]);

  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of edges) {
      if (!m.has(e.source)) m.set(e.source, new Set());
      if (!m.has(e.target)) m.set(e.target, new Set());
      m.get(e.source)!.add(e.target);
      m.get(e.target)!.add(e.source);
    }
    return m;
  }, [edges]);

  // The focused card's neighbourhood, one or two links out (two only for a pinned card).
  const hood = useMemo(() => {
    if (!focus) return null;
    const seen = new Set([focus]);
    let ring = [focus];
    for (let d = 0; d < (pinned ? depth : 1); d++) {
      const next: string[] = [];
      for (const id of ring) for (const m of neighbours.get(id) ?? []) if (!seen.has(m)) { seen.add(m); next.push(m); }
      ring = next;
    }
    return seen;
  }, [focus, neighbours, depth, pinned]);
  const hideRest = Boolean(pinned && isolate && hood);

  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return null;
    return new Set(
      nodes
        .filter((n) => `${n.data.method ?? ''} ${n.data.title} ${n.data.subtitle ?? ''} ${n.data.search ?? ''}`.toLowerCase().includes(q))
        .map((n) => n.id),
    );
  }, [nodes, q]);

  // Matches in reading order (top to bottom, left to right), so Enter walks the graph predictably.
  const matchList = useMemo(() => {
    if (!matches) return [];
    return rfNodes
      .filter((n) => matches.has(n.id))
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
      .map((n) => n.id);
  }, [matches, rfNodes]);
  const current = cursor !== null && matchList.length ? matchList[cursor % matchList.length]! : null;
  useEffect(() => setCursor(null), [q]);

  const shownNodes = useMemo(
    () =>
      rfNodes.map((n) => {
        let className: string | undefined;
        if (highlight) {
          className = highlight.nodes.has(n.id) ? 'node-focus' : 'node-dimmed';
        } else if (hoveredEdge) {
          className = n.id === hoveredEdge.source || n.id === hoveredEdge.target ? 'node-focus' : 'node-dimmed';
        } else if (focus && hood) {
          className = n.id === focus ? 'node-focus' : hood.has(n.id) ? undefined : 'node-dimmed';
        } else if (matches) {
          className = n.id === current ? 'node-focus' : matches.has(n.id) ? 'node-match' : 'node-dimmed';
        }
        const hidden = hideRest && !hood!.has(n.id);
        return n.className === className && Boolean(n.hidden) === hidden ? n : { ...n, className, hidden };
      }),
    [rfNodes, focus, hood, hideRest, matches, hoveredEdge, highlight, current],
  );

  const shownEdges = useMemo(
    () =>
      edges.map((e) => {
        if (highlight) return { ...e, className: highlight.edges.has(e.id) ? 'edge-hot' : 'edge-dimmed' };
        if (hoveredEdge) return { ...e, className: e.id === hoveredEdge.id ? 'edge-hot' : 'edge-dimmed' };
        if (focus && hood) {
          const touches = e.source === focus || e.target === focus;
          const inside = hood.has(e.source) && hood.has(e.target);
          const { className: _drop, ...rest } = e;
          const hidden = hideRest && !inside;
          return touches ? { ...rest, className: 'edge-hot', hidden } : inside ? { ...rest, hidden } : { ...rest, className: 'edge-dimmed', hidden };
        }
        if (matches) {
          return matches.has(e.source) || matches.has(e.target) ? e : { ...e, className: 'edge-dimmed' };
        }
        return e;
      }),
    [edges, focus, hood, hideRest, matches, hoveredEdge, highlight],
  );

  const chip = 'rounded-md border border-line bg-panel';
  const moved = useRef(false);
  // The legend opens on demand; the choice is remembered on this browser.
  const [legendOpen, setLegendOpen] = useState(() => {
    try {
      return localStorage.getItem('scopelace.legend') === '1';
    } catch {
      return false;
    }
  });
  const toggleLegend = () => {
    const next = !legendOpen;
    setLegendOpen(next);
    try {
      localStorage.setItem('scopelace.legend', next ? '1' : '0');
    } catch {
      // Private window: the choice lasts for this page only.
    }
  };

  return (
    <div
      className={cn('hud flex flex-col overflow-hidden', expanded && 'fixed inset-3 z-50 !h-auto shadow-2xl')}
      // Page-size graphs grow into tall screens; embedded ones (under 600 px) keep their size.
      style={expanded ? undefined : { height: height >= 600 ? `max(${height}px, calc(100vh - 300px))` : height }}
      role="figure"
      aria-label={label}
      data-lod={far ? 'far' : 'near'}
      {...(exportName && { 'data-graph-export': exportName })}
    >
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2">{toolbar}</div>}
      <div className="flex min-h-0 flex-1">
      <div className="relative min-h-0 min-w-0 flex-1">
        <ReactFlow
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={nodeTypes}
          {...(edgeTypes && { edgeTypes })}
          fitView
          fitViewOptions={{ padding: '8%', maxZoom: 1, ...(minFitZoom && { minZoom: minFitZoom }) }}
          minZoom={0.15}
          nodesConnectable={false}
          nodesDraggable={draggable}
          proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ style: { stroke: 'var(--graph-edge)', strokeWidth: 1.25 }, interactionWidth: 18 }}
          onNodeClick={(_e, n) => {
            if (pinOnClick) setPinned((p) => (p === n.id ? null : n.id));
            onNodeClick?.(n);
          }}
          onEdgeClick={(_e, edge) => onEdgeClick?.(edge)}
          onPaneClick={() => {
            setPinned(null);
            onPaneClick?.();
          }}
          onMoveStart={(e) => {
            // A move with an input event is the person's own pan or zoom.
            if (e) moved.current = true;
          }}
          onNodesChange={onNodesChange}
          {...(hoverFocus && { onNodeMouseEnter: (_e: unknown, n: N) => hoverNode(n.id), onNodeMouseLeave: () => hoverNode(null) })}
          onEdgeMouseEnter={(_e, edge) => hoverEdge(edge)}
          onEdgeMouseLeave={() => hoverEdge(null)}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--graph-dot)" />
          <Panel position="top-left" className="!m-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn(chip, 'flex items-center gap-2.5 px-3 py-1.5 font-mono text-[11px]')}>
                {title && (
                  <>
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
                    <span className="eyebrow !text-ink">{title}</span>
                    <span className="text-line-hot">|</span>
                  </>
                )}
                <span className="text-dim">{nodes.length}N / {edges.length}L</span>
              </span>
              {searchable && (
                <label className={cn(chip, 'flex items-center gap-2 px-2.5 py-1.5 text-xs text-dim')}>
                  <Search className="h-3.5 w-3.5" aria-hidden />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setQuery('');
                      if (e.key !== 'Enter' || matchList.length === 0) return;
                      e.preventDefault();
                      const n = matchList.length;
                      setCursor((c) => (c === null ? (e.shiftKey ? n - 1 : 0) : (c + (e.shiftKey ? n - 1 : 1)) % n));
                    }}
                    placeholder="Find endpoint, host, method…"
                    aria-label={`Search ${label}`}
                    title="Matches are zoomed into view. Enter: next match · Shift+Enter: previous · Esc: clear"
                    className="w-52 bg-transparent font-mono text-ink outline-none placeholder:text-faint"
                  />
                  {matches && (
                    <span className={cn('font-mono', matches.size ? 'text-accent' : 'text-bad')} aria-live="polite">
                      {matches.size === 0 ? 'none' : cursor !== null ? `${(cursor % matchList.length) + 1}/${matchList.length}` : matches.size}
                    </span>
                  )}
                </label>
              )}
              {pinned && (
                <div className={cn(chip, 'flex items-center gap-2 px-2.5 py-1 text-xs')} role="group" aria-label="Pinned focus">
                  <Pin className="h-3.5 w-3.5 text-accent" aria-hidden />
                  <span className="max-w-48 truncate font-mono text-ink">{nodes.find((n) => n.id === pinned)?.data.title}</span>
                  <span className="flex overflow-hidden rounded border border-line">
                    {([1, 2] as const).map((d) => (
                      <button key={d} type="button" aria-pressed={depth === d} onClick={() => setDepth(d)} className={cn('px-1.5', depth === d ? 'bg-accent/15 text-ink' : 'text-faint hover:text-ink')}>
                        {d} hop{d === 2 ? 's' : ''}
                      </button>
                    ))}
                  </span>
                  <label className="flex items-center gap-1 text-dim">
                    <input type="checkbox" checked={isolate} onChange={(e) => setIsolate(e.target.checked)} />
                    Hide the rest
                  </label>
                  <span className="text-faint">{hood ? hood.size - 1 : 0} linked</span>
                  <button type="button" onClick={() => setPinned(null)} aria-label="Unpin (Esc)" title="Unpin (Esc)" className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-raised hover:text-ink"><X className="h-3.5 w-3.5" /></button>
                </div>
              )}
            </div>
          </Panel>
          <Panel position="top-right" className="!m-3 flex items-start gap-2">
            {legend && (
              <button type="button" onClick={toggleLegend} aria-expanded={legendOpen} className={cn(chip, 'flex h-8 items-center gap-1.5 px-2.5 text-xs', legendOpen ? 'text-ink' : 'text-dim hover:text-ink')} title="What the colours, lines and marks mean">
                <Info className="h-3.5 w-3.5" aria-hidden /> Legend
              </button>
            )}
            {draggable && movedCount > 0 && (
              <button type="button" onClick={tidy} className={cn(chip, 'flex h-8 items-center px-2.5 text-xs text-dim hover:text-ink')} title="Put every card you moved back in its place">Tidy up</button>
            )}
            {exportName && <ExportButtons name={exportName} className={chip} />}
            <button
              type="button"
              onClick={() => setExpanded(!expanded)}
              className={cn(chip, 'grid h-8 w-8 place-items-center text-dim hover:text-ink')}
              aria-label={expanded ? 'Exit full screen' : 'Full screen'}
              title={expanded ? 'Exit full screen (Esc)' : 'Full screen'}
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </Panel>
          <Controls showInteractive={false} position="bottom-left" />
          {minimap && !aside && nodes.length > 40 && <MiniMap pannable zoomable nodeStrokeWidth={0} />}
          <RefitWhen open={Boolean(aside)} minZoom={minFitZoom} />
          <FitOnResize moved={moved} minZoom={minFitZoom} />
          <ZoomLevel onChange={setFar} />
          {searchable && <SearchCamera ids={matchList} current={current} active={Boolean(q)} />}
        </ReactFlow>
      </div>
        {/* Details sit beside the graph, never over it. */}
        {aside && <aside className="w-80 shrink-0 overflow-y-auto border-l border-line bg-base/40 p-2" aria-label="Details">{aside}</aside>}
      </div>
      {(footer || (legend && legendOpen)) && (
        <div className="space-y-1.5 border-t border-line bg-panel px-4 py-2.5">
          {legend && legendOpen && (
            <div className="text-xs text-dim [&>div]:flex [&>div]:flex-wrap [&>div]:items-center [&>div]:gap-x-4 [&>div>.eyebrow]:mb-0">{legend}</div>
          )}
          {footer}
        </div>
      )}
    </div>
  );
}

/** A legend row: a swatch line (solid or dashed) and its meaning. */
export function LegendItem({ color, dash, label, arrow }: { color: string; dash?: string | undefined; label: string; arrow?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      <svg width="26" height="8" aria-hidden>
        <line x1="1" y1="4" x2={arrow ? 20 : 25} y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash} />
        {arrow && <path d="M19 0.5 L25 4 L19 7.5 Z" fill={color} />}
      </svg>
      <span>{label}</span>
    </div>
  );
}

/**
 * PNG and SVG export of the whole graph: zoom to fit, wait for the move to
 * settle, then draw the canvas without its controls. Labels come along
 * because the whole flow element is captured, not only the viewport.
 */
function ExportButtons({ name, className }: { name: string; className: string }) {
  const flow = useReactFlow();
  const [busy, setBusy] = useState(false);
  const run = async (kind: 'png' | 'svg') => {
    const el = document.querySelector<HTMLElement>(`[data-graph-export="${CSS.escape(name)}"] .react-flow`);
    if (!el) return;
    setBusy(true);
    try {
      await flow.fitView({ padding: '4%', duration: 0 });
      await new Promise((r) => setTimeout(r, 120));
      const bg = getComputedStyle(document.body).backgroundColor;
      const skip = (n: HTMLElement) => !(n.classList?.contains('react-flow__panel') || n.classList?.contains('react-flow__controls') || n.classList?.contains('react-flow__minimap'));
      const opts = { backgroundColor: bg, filter: skip, pixelRatio: 2, cacheBust: true };
      const url = kind === 'png' ? await toPng(el, opts) : await toSvg(el, opts);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}-${new Date().toISOString().slice(0, 10)}.${kind}`;
      a.click();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cn(className, 'flex h-8 items-center text-xs text-dim')} role="group" aria-label="Export graph">
      <ImageDown className="mx-2 h-4 w-4" aria-hidden />
      <button type="button" disabled={busy} onClick={() => void run('png')} className="h-full px-1.5 hover:text-ink disabled:opacity-50">PNG</button>
      <button type="button" disabled={busy} onClick={() => void run('svg')} className="h-full border-l border-line px-1.5 pr-2 hover:text-ink disabled:opacity-50">SVG</button>
    </div>
  );
}

/** Reports when the zoom crosses the far threshold; only that crossing re-renders the graph. */
export const FAR_ZOOM = 0.5;
function ZoomLevel({ onChange }: { onChange: (far: boolean) => void }) {
  const far = useViewportStore((s) => s.transform[2] < FAR_ZOOM);
  useEffect(() => onChange(far), [far, onChange]);
  return null;
}

/**
 * The canvas box settles after the first paint (side panels, scrollbars, a
 * window resize): fit the graph again each time it changes size, until the
 * person pans or zooms, so no card is left cut off at an edge.
 */
function FitOnResize({ moved, minZoom }: { moved: React.RefObject<boolean>; minZoom?: number | undefined }) {
  const flow = useReactFlow();
  const w = useViewportStore((s) => s.width);
  const h = useViewportStore((s) => s.height);
  // Cards are measured after the first paint; the first fit used guessed sizes.
  const measured = useNodesInitialized();
  useEffect(() => {
    if (moved.current || !w || !h || !measured) return;
    const t = setTimeout(() => void flow.fitView({ padding: '8%', maxZoom: 1, duration: 0, ...(minZoom && { minZoom }) }), 60);
    return () => clearTimeout(t);
  }, [w, h, measured, flow, moved, minZoom]);
  return null;
}

/** When the details panel opens or closes the canvas changes width: fit the graph to the new size. */
function RefitWhen({ open, minZoom }: { open: boolean; minZoom?: number | undefined }) {
  const flow = useReactFlow();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void flow.fitView({ padding: '8%', duration: 200, ...(minZoom && { minZoom }) }), 30);
    return () => clearTimeout(t);
  }, [open, flow, minZoom]);
  return null;
}

/**
 * Moves the camera with the search: all matches fitted into view while
 * typing, one match centred when stepping with Enter, the whole graph again
 * once the box is cleared. Waits a moment so typing does not shake the view.
 */
function SearchCamera({ ids, current, active }: { ids: string[]; current: string | null; active: boolean }) {
  const flow = useReactFlow();
  const wasActive = useRef(false);
  const key = ids.join('|');
  useEffect(() => {
    const t = setTimeout(() => {
      if (!active) {
        if (wasActive.current) void flow.fitView({ padding: '8%', duration: 300 });
        wasActive.current = false;
        return;
      }
      wasActive.current = true;
      if (current) {
        const n = flow.getInternalNode(current);
        if (!n) return;
        const w = n.measured?.width ?? 240;
        const h = n.measured?.height ?? 58;
        const p = n.internals.positionAbsolute;
        void flow.setCenter(p.x + w / 2, p.y + h / 2, { zoom: Math.max(flow.getZoom(), 1.1), duration: 350 });
      } else if (ids.length > 0) {
        void flow.fitView({ nodes: ids.map((id) => ({ id })), padding: '20%', maxZoom: 1.3, duration: 350 });
      }
    }, current ? 0 : 280);
    return () => clearTimeout(t);
    // The ids are compared by their joined key so a re-render with the same matches does not move the camera.
  }, [key, current, active, flow]);
  return null;
}
