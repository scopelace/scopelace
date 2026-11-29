import { type ReactNode, useState } from 'react';
import type { Endpoint, EndpointInsight } from '../lib/api';
import { isDone } from './map-parts';

/*
 * The attack surface as a flow, left to right: one host, its resources,
 * their endpoints. Fixed columns drawn once, no zoom and no physics, so it
 * reads like a diagram and never moves. Endpoints not tested yet are drawn
 * bright, with their queue score; tested or skipped ones fade. Each resource
 * shows its first rows (the ones to look at first) and "+N more" opens the
 * rest.
 */

export interface FlowCard { name: string; rows: Endpoint[]; color: string }

/** How big the flow is drawn: a fixed scale (text at its usual size at Medium), or stretched to the width. */
export type FlowSize = 'small' | 'medium' | 'large' | 'fit';
export const FLOW_SIZES: [FlowSize, string][] = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['fit', 'Fit width']];
const SCALE: Record<Exclude<FlowSize, 'fit'>, number> = { small: 0.8, medium: 1, large: 1.25 };
const SIZE_KEY = 'scopelace.flow-size';
export function readFlowSize(): FlowSize {
  try {
    const v = localStorage.getItem(SIZE_KEY);
    return FLOW_SIZES.some(([k]) => k === v) ? (v as FlowSize) : 'medium';
  } catch {
    return 'medium';
  }
}
export function saveFlowSize(v: FlowSize) {
  try { localStorage.setItem(SIZE_KEY, v); } catch { /* private window: not remembered */ }
}
/** Rows a resource shows before "+N more". */
export const FLOW_ROWS = 6;

const W = 1000;
const ROW = 34;
const HOST = { x: 16, w: 210 };
const RES = { x: 300, w: 230 };
const EP = { x: 610, w: 374 };
const ROWS = FLOW_ROWS;
const METHOD_COLOR: Record<string, string> = { GET: 'var(--color-m-get)', POST: 'var(--color-m-post)', PUT: 'var(--color-m-put)', PATCH: 'var(--color-m-patch)', DELETE: 'var(--color-m-delete)' };
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const curve = (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;

/** A node that is also a button, by keyboard too. */
function Hit({ label, pressed, onClick, onHover, children }: { label: string; pressed?: boolean; onClick: () => void; onHover: (on: boolean) => void; children: ReactNode }) {
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={pressed}
      className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-[var(--color-accent)]"
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
    >
      {children}
    </g>
  );
}

export function FlowMap({ host, cards, insight, degree, selected, onSelect, open, onToggle, size = 'fit' }: {
  size?: FlowSize;
  host: string;
  cards: FlowCard[];
  insight: Map<string, EndpointInsight>;
  degree: Map<string, number>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  open: Set<string>;
  onToggle: (resource: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  // Lay out the endpoint rows top to bottom, resource by resource, with a gap between resources.
  let y = 30;
  const blocks = cards.map((c) => {
    const expanded = open.has(c.name) || Boolean(selected && c.rows.slice(ROWS).some((e) => e.id === selected));
    const shown = expanded ? c.rows : c.rows.slice(0, ROWS);
    const more = c.rows.length - shown.length;
    const top = y;
    const rows = shown.map((e, i) => ({ e, y: top + i * ROW + ROW / 2 }));
    const moreY = more > 0 || (expanded && c.rows.length > ROWS) ? top + shown.length * ROW + ROW / 2 : null;
    y = top + (shown.length + (moreY !== null ? 1 : 0)) * ROW + 12;
    const done = c.rows.filter((e) => isDone(insight.get(e.id))).length;
    return { c, rows, more, expanded, moreY, mid: (top + y - 12) / 2, done };
  });
  const H = Math.max(y + 10, 200);
  // Near the top on a long flow, so the host is in view where the reading starts.
  const hostY = Math.min(H / 2, 160);
  const total = cards.reduce((n, c) => n + c.rows.length, 0);
  const totalDone = blocks.reduce((n, b) => n + b.done, 0);
  // What the pointer is on lights its own branch; everything else fades.
  const lit = (keys: string[]) => !hover || keys.includes(hover);

  return (
     <svg viewBox={`0 0 ${W} ${H}`} className={size === 'fit' ? 'block w-full' : 'block'} {...(size !== 'fit' && { width: W * SCALE[size], height: H * SCALE[size] })} role="group" aria-label={`Flow of ${host}: ${cards.length} resources, ${total} endpoints, ${total - totalDone} not tested`}>
      {/* Host to resource: thicker for bigger resources. */}
      {blocks.map((b) => (
        <path key={`h-${b.c.name}`} d={curve(HOST.x + HOST.w, hostY, RES.x, b.mid)} fill="none" stroke={b.c.color} strokeWidth={Math.min(6, 1.2 + Math.log2(b.c.rows.length + 1))} opacity={lit([`r:${b.c.name}`]) ? 0.55 : 0.08} />
      ))}
      {/* Resource to endpoint: bright when not tested yet. */}
      {blocks.map((b) => b.rows.map(({ e, y: ey }) => {
        const done = isDone(insight.get(e.id));
        return <path key={`e-${e.id}`} d={curve(RES.x + RES.w, b.mid, EP.x, ey)} fill="none" stroke={b.c.color} strokeWidth={done ? 1 : 1.6} strokeDasharray={done ? '3 4' : undefined} opacity={lit([`r:${b.c.name}`, `e:${e.id}`]) ? (done ? 0.35 : 0.75) : 0.06} />;
      }))}

      <g>
        <rect x={HOST.x} y={hostY - 34} width={HOST.w} height={68} rx={10} fill="var(--color-raised)" stroke="var(--color-line-hot)" />
        <text x={HOST.x + 14} y={hostY - 10} fontSize={10} letterSpacing={1.2} fill="var(--color-faint)">HOST</text>
        <text x={HOST.x + 14} y={hostY + 8} fontSize={13} fontWeight={600} fontFamily="var(--font-mono, monospace)" fill="var(--color-ink)">{short(host, 24)}<title>{host}</title></text>
        <text x={HOST.x + 14} y={hostY + 24} fontSize={10} fill="var(--color-dim)">{cards.length} resources · {total} endpoints · {totalDone} tested</text>
      </g>

      {blocks.map((b) => {
        const pct = b.c.rows.length ? b.done / b.c.rows.length : 0;
        return (
          <Hit key={`r-${b.c.name}`} label={`Resource ${b.c.name}: ${b.c.rows.length} endpoints, ${b.done} tested${b.c.rows.length > ROWS ? `; ${b.expanded ? 'show fewer' : 'show all'}` : ''}`} onClick={() => b.c.rows.length > ROWS && onToggle(b.c.name)} onHover={(on) => setHover(on ? `r:${b.c.name}` : null)}>
            <rect x={RES.x} y={b.mid - 22} width={RES.w} height={44} rx={8} fill="var(--color-panel)" stroke={b.c.color} strokeOpacity={0.7} opacity={lit([`r:${b.c.name}`, ...b.rows.map(({ e }) => `e:${e.id}`)]) ? 1 : 0.4} />
            <circle cx={RES.x + 14} cy={b.mid - 6} r={4} fill={b.c.color} />
            <text x={RES.x + 26} y={b.mid - 2} fontSize={12} fontWeight={600} fontFamily="var(--font-mono, monospace)" fill="var(--color-ink)">{short(b.c.name, 20)}</text>
            <text x={RES.x + RES.w - 10} y={b.mid - 2} textAnchor="end" fontSize={10} fill="var(--color-dim)">{b.c.rows.length}</text>
            <rect x={RES.x + 14} y={b.mid + 9} width={RES.w - 28} height={4} rx={2} fill="var(--color-raised)" />
            <rect x={RES.x + 14} y={b.mid + 9} width={(RES.w - 28) * pct} height={4} rx={2} fill={pct === 1 ? 'var(--color-good)' : 'var(--color-accent)'} />
          </Hit>
        );
      })}

      {blocks.map((b) => b.rows.map(({ e, y: ey }) => {
        const ins = insight.get(e.id);
        const done = isDone(ins);
        const score = ins?.score ?? 0;
        const sel = selected === e.id;
        const links = degree.get(e.id) ?? 0;
        const path = e.pathTemplate;
        return (
          <Hit key={e.id} label={`Endpoint ${e.method} ${path}: ${done ? (ins?.review === 'skip' ? 'skipped' : 'tested') : `not tested yet, score ${score}`}${links ? `, ${links} links` : ''}`} pressed={sel} onClick={() => onSelect(sel ? null : e.id)} onHover={(on) => setHover(on ? `e:${e.id}` : null)}>
            <rect x={EP.x} y={ey - 13} width={EP.w} height={26} rx={6} fill={sel ? 'color-mix(in oklab, var(--color-accent) 14%, var(--color-panel))' : 'var(--color-raised)'} stroke={sel ? 'var(--color-accent)' : done ? 'var(--color-line)' : 'color-mix(in oklab, var(--color-accent) 45%, transparent)'} opacity={lit([`e:${e.id}`, `r:${b.c.name}`]) ? (done ? 0.55 : 1) : 0.3} />
            <text x={EP.x + 8} y={ey + 4} fontSize={10} fontWeight={700} fontFamily="var(--font-mono, monospace)" fill={METHOD_COLOR[e.method] ?? 'var(--color-dim)'} opacity={done ? 0.6 : 1}>{e.method}</text>
            <text x={EP.x + 62} y={ey + 4} fontSize={11} fontFamily="var(--font-mono, monospace)" fill={done ? 'var(--color-faint)' : 'var(--color-ink)'}>{short(path, 34)}<title>{`${e.method} ${e.host}${path}`}</title></text>
            {links > 0 && <text x={EP.x + EP.w - 64} y={ey + 4} textAnchor="end" fontSize={10} fontFamily="var(--font-mono, monospace)" fill="var(--color-dim)">{links}↔</text>}
            {done ? (
              <text x={EP.x + EP.w - 10} y={ey + 4} textAnchor="end" fontSize={10} fill="var(--color-good)">{ins?.review === 'skip' ? 'skipped' : '✓ tested'}</text>
            ) : score > 0 ? (
              <g>
                <rect x={EP.x + EP.w - 48} y={ey - 8} width={38} height={16} rx={8} fill="color-mix(in oklab, var(--color-accent) 18%, transparent)" />
                <text x={EP.x + EP.w - 29} y={ey + 4} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily="var(--font-mono, monospace)" fill="var(--color-accent)">{score}</text>
              </g>
            ) : (
              <text x={EP.x + EP.w - 10} y={ey + 4} textAnchor="end" fontSize={10} fill="var(--color-faint)">to test</text>
            )}
          </Hit>
        );
      }))}

      {blocks.filter((b) => b.moreY !== null).map((b) => (
        <Hit key={`m-${b.c.name}`} label={b.expanded ? `Show fewer in ${b.c.name}` : `Show ${b.more} more in ${b.c.name}`} onClick={() => onToggle(b.c.name)} onHover={() => undefined}>
          <rect x={EP.x} y={b.moreY! - 11} width={150} height={22} rx={6} fill="transparent" />
          <text x={EP.x + 8} y={b.moreY! + 4} fontSize={11} fill="var(--color-accent)">{b.expanded ? 'Show fewer' : `+${b.more} more`}</text>
        </Hit>
      ))}

      <text x={RES.x} y={16} fontSize={10} letterSpacing={1.2} fill="var(--color-faint)">RESOURCES</text>
      <text x={EP.x} y={16} fontSize={10} letterSpacing={1.2} fill="var(--color-faint)">ENDPOINTS · LOOK FIRST ON TOP</text>
    </svg>
  );
}
