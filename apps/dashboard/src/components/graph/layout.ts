import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';

export const NODE_W = 240;
export const NODE_H = 58;

/** Places nodes left-to-right (or top-down) with dagre; React Flow does the drawing. */
export function layout<N extends Node>(nodes: N[], edges: Edge[], rankdir: 'LR' | 'TB' = 'LR', ranksep = 70, size: { w: number; h: number; gap?: number } = { w: NODE_W, h: NODE_H }): N[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir, nodesep: size.gap ?? 18, ranksep, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: size.w, height: size.h });
  for (const e of edges) if (g.hasNode(e.source) && g.hasNode(e.target)) g.setEdge(e.source, e.target);
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    return { ...n, position: { x: (p?.x ?? 0) - size.w / 2, y: (p?.y ?? 0) - size.h / 2 } };
  });
}

/**
 * Lays out each connected group of cards on its own, then packs the groups
 * into rows so the canvas fills a screen-shaped box instead of one long
 * strip. Bigger groups come first; single cards fill in at the end.
 */
export function packedLayout<N extends Node>(nodes: N[], edges: Edge[], gap = 70): N[] {
  const ids = new Set(nodes.map((n) => n.id));
  const parent = new Map(nodes.map((n) => [n.id, n.id]));
  const find = (x: string): string => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)!)!);
      x = parent.get(x)!;
    }
    return x;
  };
  for (const e of edges) if (ids.has(e.source) && ids.has(e.target)) parent.set(find(e.source), find(e.target));
  const groups = new Map<string, N[]>();
  for (const n of nodes) groups.set(find(n.id), [...(groups.get(find(n.id)) ?? []), n]);

  const boxes = [...groups.values()].map((members) => {
    const memberIds = new Set(members.map((m) => m.id));
    const inner = edges.filter((e) => memberIds.has(e.source) && memberIds.has(e.target));
    // Long chains read better top-down; wide fans left-to-right.
    const placed = layout(members, inner, members.length > 6 && inner.length < members.length * 1.3 ? 'TB' : 'LR', 170);
    const xs = placed.map((p) => p.position.x);
    const ys = placed.map((p) => p.position.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    return { placed: placed.map((p) => ({ ...p, position: { x: p.position.x - minX, y: p.position.y - minY } })), w: Math.max(...xs) - minX + NODE_W, h: Math.max(...ys) - minY + NODE_H };
  });
  boxes.sort((a, b) => b.w * b.h - a.w * a.h);
  const area = boxes.reduce((s, b) => s + (b.w + gap) * (b.h + gap), 0);
  const rowWidth = Math.max(boxes[0]?.w ?? 0, Math.sqrt(area) * 1.7);
  const out: N[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const b of boxes) {
    if (x > 0 && x + b.w > rowWidth) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    for (const p of b.placed) out.push({ ...p, position: { x: p.position.x + x, y: p.position.y + y } });
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}
