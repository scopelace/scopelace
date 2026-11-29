import { useEffect, useRef } from 'react';
import { MARK } from './mark-geometry';
import { cn } from './ui';

/*
 * The ScopeLace mark as a cloud of points on a canvas. The mark is drawn
 * off-screen, sampled into points, and the points fly in and settle into the
 * scope ring, the woven threads, the endpoints and the accent point. At rest they
 * twinkle faintly; while a password is checked a band scans down the mark; a
 * wrong one shakes the rows sideways in red, a right one flashes the accent.
 * Reduced motion draws the settled mark once. At most 30 frames a second.
 */

export type MarkState = 'idle' | 'working' | 'granted' | 'denied';

interface Points {
  n: number;
  tx: Float32Array;
  ty: Float32Array;
  sx: Float32Array;
  sy: Float32Array;
  delay: Float32Array;
  phase: Float32Array;
  tone: Float32Array;
  accent: Uint8Array;
}

const FRAME_MS = 1000 / 30;
const ASSEMBLE_MS = 1300;
const SPREAD_MS = 900;

/** Points blur a line, so the cloud is sampled from a finer drawing of the mark: thinner lines, smaller dots. */
const FINE = 0.62;

/** The mark (24×24 units), drawn into ctx at the given scale; the accent point apart so it can be sampled as accent. */
function drawMark(ctx: CanvasRenderingContext2D, s: number, part: 'body' | 'diamond') {
  ctx.save();
  ctx.scale(s, s);
  ctx.lineCap = 'round';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  if (part === 'diamond') {
    ctx.beginPath();
    ctx.arc(MARK.accent.cx, MARK.accent.cy, MARK.accent.r * 0.85, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.lineWidth = MARK.ring.width * FINE;
  ctx.beginPath();
  ctx.arc(MARK.ring.cx, MARK.ring.cy, MARK.ring.r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = MARK.ticks.width * FINE;
  ctx.stroke(new Path2D(MARK.ticks.d));
  ctx.lineWidth = MARK.thread * FINE;
  ctx.stroke(new Path2D(MARK.under));
  // The over thread cuts a gap in the under one, then is drawn on top.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineWidth = MARK.gap * 0.8;
  ctx.stroke(new Path2D(MARK.over));
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineWidth = MARK.thread * FINE;
  ctx.stroke(new Path2D(MARK.over));
  for (const [x, y] of MARK.nodes) {
    ctx.beginPath();
    ctx.arc(x, y, MARK.node * 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function sample(size: number): Points {
  const off = document.createElement('canvas');
  off.width = off.height = size;
  const ctx = off.getContext('2d', { willReadFrequently: true })!;
  const scale = size / 24;
  const read = (part: 'body' | 'diamond') => {
    ctx.clearRect(0, 0, size, size);
    drawMark(ctx, scale, part);
    return ctx.getImageData(0, 0, size, size).data;
  };
  const body = read('body');
  const diamond = read('diamond');
  const step = Math.max(2, Math.round(size / 175));
  const xs: number[] = [];
  const ys: number[] = [];
  const acc: number[] = [];
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const i = (y * size + x) * 4 + 3;
      if (diamond[i]! > 100 || body[i]! < 100 || Math.random() < 0.06) continue;
      xs.push(x + (Math.random() - 0.5) * step * 0.6);
      ys.push(y + (Math.random() - 0.5) * step * 0.6);
      acc.push(0);
    }
  }
  // The accent point is sampled a little more densely: it is the bright point the eye should land on.
  const fine = Math.max(1, Math.round(step * 0.75));
  for (let y = 0; y < size; y += fine) {
    for (let x = 0; x < size; x += fine) {
      if (diamond[(y * size + x) * 4 + 3]! < 100) continue;
      xs.push(x + (Math.random() - 0.5) * fine * 0.5);
      ys.push(y + (Math.random() - 0.5) * fine * 0.5);
      acc.push(1);
    }
  }
  const n = xs.length;
  const p: Points = {
    n,
    tx: Float32Array.from(xs),
    ty: Float32Array.from(ys),
    sx: new Float32Array(n),
    sy: new Float32Array(n),
    delay: new Float32Array(n),
    phase: new Float32Array(n),
    tone: new Float32Array(n),
    accent: Uint8Array.from(acc),
  };
  const c = size / 2;
  for (let i = 0; i < n; i++) {
    // Start scattered on a wide ring around the mark, drifting in from where each point is.
    const ang = Math.atan2(p.ty[i]! - c, p.tx[i]! - c) + (Math.random() - 0.5) * 1.2;
    const r = size * (0.55 + Math.random() * 0.35);
    p.sx[i] = c + Math.cos(ang) * r;
    p.sy[i] = c + Math.sin(ang) * r;
    // The diamond arrives last, as the finding at the top.
    p.delay[i] = p.accent[i] ? SPREAD_MS + 250 + Math.random() * 200 : Math.random() * SPREAD_MS;
    p.phase[i] = Math.random() * Math.PI * 2;
    p.tone[i] = p.accent[i] ? 1 : 0.75 + Math.random() * 0.25;
  }
  return p;
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

function colours(el: HTMLElement) {
  const s = getComputedStyle(el);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return { ink: v('--color-ink', '#e8edf7'), accent: v('--color-accent', '#5b78ff'), bad: v('--color-bad', '#e0483d') };
}

export function ParticleMark({ state, className, label = 'ScopeLace' }: { state: MarkState; className?: string; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<{ state: MarkState; since: number }>({ state, since: performance.now() });

  useEffect(() => {
    if (stateRef.current.state !== state) stateRef.current = { state, since: performance.now() };
  }, [state]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let pts: Points | null = null;
    let size = 0;
    let col = colours(el);
    let raf = 0;
    let last = 0;
    const start = performance.now();

    const setup = () => {
      size = Math.max(64, Math.round(el.clientWidth * dpr));
      el.width = el.height = size;
      pts = sample(size);
      col = colours(el);
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < FRAME_MS) return;
      last = now;
      if (!pts) return;
      const t = reduce ? 1e9 : now - start;
      const { state: st, since } = stateRef.current;
      const age = now - since;
      ctx.clearRect(0, 0, size, size);
      const dot = Math.max(1.6, size / 190);
      const bandY = st === 'working' ? ((age / 1100) % 1) * size : -1e6;
      const shake = st === 'denied' ? Math.max(0, 1 - age / 650) : 0;
      const flash = st === 'granted' ? Math.max(0, 1 - age / 900) : 0;
      for (let i = 0; i < pts.n; i++) {
        const k = Math.min(1, Math.max(0, (t - pts.delay[i]!) / ASSEMBLE_MS));
        if (k <= 0) continue;
        const e = easeOut(k);
        let x = pts.sx[i]! + (pts.tx[i]! - pts.sx[i]!) * e;
        const y = pts.sy[i]! + (pts.ty[i]! - pts.sy[i]!) * e;
        if (shake) x += Math.sin(y * 0.09 + now * 0.06) * size * 0.025 * shake;
        const twinkle = reduce ? 1 : 0.9 + 0.1 * Math.sin(pts.phase[i]! + now * 0.0016);
        const near = Math.abs(y - bandY) < size * 0.05;
        let alpha = pts.tone[i]! * twinkle * e;
        let fill = pts.accent[i] ? col.accent : col.ink;
        if (near) {
          alpha = Math.min(1, alpha + 0.45);
          fill = col.accent;
        }
        if (shake && !pts.accent[i]) fill = Math.random() < shake * 0.6 ? col.bad : fill;
        if (flash) {
          alpha = Math.min(1, alpha + flash * 0.5);
          if (Math.random() < flash) fill = col.accent;
        }
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fill;
        ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
      }
      ctx.globalAlpha = 1;
      // Settled and calm: draw rarely (twinkle only), to stay light on the CPU.
      if (reduce) cancelAnimationFrame(raf);
    };

    setup();
    raf = requestAnimationFrame(frame);
    const ro = new ResizeObserver(() => setup());
    ro.observe(el);
    const mo = new MutationObserver(() => (col = colours(el)));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  return <canvas ref={canvas} role="img" aria-label={label} className={cn('aspect-square', className)} />;
}
