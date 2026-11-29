import { useCallback, useEffect, useState } from 'react';

/*
 * Appearance: accent colour, background tone, density and motion. Stored in
 * this browser only (a per-person preference) and applied as CSS variables
 * in a <style> element, so light and dark mode each get a readable variant.
 */

/** Three accents that stay clear of the status colours (green passed, amber pending, red failed); an older saved Mint or Cyan falls back to the default. */
export type AccentId = 'signal' | 'scope' | 'violet' | 'custom';
export type SurfaceId = 'ink' | 'graphite' | 'midnight' | 'carbon';
export interface Appearance {
  accent: AccentId;
  custom: string;
  surface: SurfaceId;
  density: 'comfortable' | 'compact';
  motion: 'full' | 'reduced';
  /** Status colours: green/amber/red, or a set colour-blind readers can tell apart (blue/orange/purple). */
  palette: 'standard' | 'cvd';
  /** Everything larger, for big screens or reading from a distance. */
  scale: 'normal' | 'large' | 'larger';
}

const KEY = 'scopelace.appearance';
export const DEFAULT_APPEARANCE: Appearance = { accent: 'signal', custom: '#ff7a59', surface: 'ink', density: 'comfortable', motion: 'full', palette: 'standard', scale: 'normal' };

type Variant = { accent: string; strong: string; deep: string; on: string };
export const ACCENTS: Record<Exclude<AccentId, 'custom'>, { label: string; dark: Variant; light: Variant }> = {
  signal: { label: 'Signal cyan (default)', dark: { accent: '#48d9f5', strong: '#8be8fa', deep: '#1aa6c4', on: '#04161d' }, light: { accent: '#0a7f99', strong: '#076a80', deep: '#076a80', on: '#ffffff' } },
  scope: { label: 'ScopeLace blue', dark: { accent: '#5b78ff', strong: '#93a6ff', deep: '#2547f5', on: '#060a1a' }, light: { accent: '#2547f5', strong: '#1c37c4', deep: '#1c37c4', on: '#ffffff' } },
  violet: { label: 'Violet', dark: { accent: '#a78bfa', strong: '#c4b5fd', deep: '#7c3aed', on: '#140c26' }, light: { accent: '#6d28d9', strong: '#5b21b6', deep: '#5b21b6', on: '#ffffff' } },
};

export const SURFACES: Record<SurfaceId, { label: string; base: string; panel: string; raised: string }> = {
  ink: { label: 'Deep ink (default)', base: '#0a101c', panel: '#111d2e', raised: '#17263b' },
  graphite: { label: 'Graphite', base: '#080a0e', panel: '#10141a', raised: '#171c24' },
  midnight: { label: 'Midnight', base: '#060a14', panel: '#0d1422', raised: '#141d30' },
  carbon: { label: 'Carbon', base: '#000000', panel: '#0b0b0c', raised: '#151517' },
};

/* ---------- colour maths for custom accents ---------- */

const hex = (h: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as [number, number, number];
};
const toHex = (c: number[]) => `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i]! - x) * t);
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const x = hex(a);
  const y = hex(b);
  if (!x || !y) return 1;
  const [l1, l2] = [lum(x), lum(y)].sort((p, q) => q - p) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
};

/** Variants for any colour: brightened until readable on dark, darkened until readable on white. */
export function variantsFor(color: string): { dark: Variant; light: Variant } {
  const c = hex(color) ?? hex(DEFAULT_APPEARANCE.custom)!;
  let d: number[] = c;
  for (let i = 0; i < 10 && contrast(toHex(d), '#10141a') < 4.5; i++) d = mix(d, [255, 255, 255], 0.15);
  let l: number[] = c;
  for (let i = 0; i < 12 && contrast(toHex(l), '#ffffff') < 4.6; i++) l = mix(l, [0, 0, 0], 0.12);
  const onFor = (x: number[]) => (contrast(toHex(x), '#0a0a0a') >= contrast(toHex(x), '#ffffff') ? '#0a0a0a' : '#ffffff');
  return {
    dark: { accent: toHex(d), strong: toHex(mix(d, [255, 255, 255], 0.35)), deep: toHex(mix(d, [0, 0, 0], 0.35)), on: onFor(d) },
    light: { accent: toHex(l), strong: toHex(mix(l, [0, 0, 0], 0.15)), deep: toHex(mix(l, [0, 0, 0], 0.15)), on: onFor(l) },
  };
}

export function readAppearance(): Appearance {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Appearance>;
    return {
      accent: v.accent && (v.accent === 'custom' || v.accent in ACCENTS) ? v.accent : DEFAULT_APPEARANCE.accent,
      custom: typeof v.custom === 'string' && hex(v.custom) ? v.custom : DEFAULT_APPEARANCE.custom,
      surface: v.surface && v.surface in SURFACES ? v.surface : DEFAULT_APPEARANCE.surface,
      density: v.density === 'compact' ? 'compact' : 'comfortable',
      motion: v.motion === 'reduced' ? 'reduced' : 'full',
      palette: v.palette === 'cvd' ? 'cvd' : 'standard',
      scale: v.scale === 'large' || v.scale === 'larger' ? v.scale : 'normal',
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function applyAppearance(a: Appearance): void {
  const v = a.accent === 'custom' ? variantsFor(a.custom) : ACCENTS[a.accent];
  const s = SURFACES[a.surface];
  const vars = (x: Variant) => `--color-accent:${x.accent};--color-accent-strong:${x.strong};--color-accent-deep:${x.deep};--color-on-accent:${x.on};`;
  const css = [
    `:root{${vars(v.dark)}--color-base:${s.base};--color-panel:${s.panel};--color-raised:${s.raised};}`,
    `:root.light{${vars(v.light)}}`,
    // Okabe–Ito based: success blue, warning orange, error reddish purple; checked for colour-blind separation and contrast.
    ...(a.palette === 'cvd' ? [':root{--color-good:#2f8fd6;--color-warn:#e09a1a;--color-bad:#d46fa8;}', ':root.light{--color-good:#0b6aa8;--color-warn:#9a6400;--color-bad:#a8397a;}'] : []),
    ...(a.scale !== 'normal' ? [`html{font-size:${a.scale === 'large' ? 112.5 : 125}%}`] : []),
  ].join('\n');
  let el = document.getElementById('fp-appearance') as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = 'fp-appearance';
    document.head.appendChild(el);
  }
  el.textContent = css;
  document.documentElement.dataset.density = a.density;
  document.documentElement.classList.toggle('reduce-motion', a.motion === 'reduced');
}

export function useAppearance() {
  const [a, setA] = useState<Appearance>(readAppearance);
  useEffect(() => applyAppearance(a), [a]);
  const update = useCallback((patch: Partial<Appearance>) => {
    setA((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Storage blocked: the choice lasts for this tab.
      }
      return next;
    });
  }, []);
  return { appearance: a, update, reset: () => update(DEFAULT_APPEARANCE) };
}

/** Hue in degrees, for warning when a custom accent looks like a status colour. */
export function hueOf(color: string): number | null {
  const c = hex(color);
  if (!c) return null;
  const [r, g, b] = c.map((x) => x / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 0.08) return null; // grey: no hue
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
/** The status colour a custom accent would be mistaken for, if any. */
export function looksLikeStatus(color: string): 'error' | 'warning' | 'success' | null {
  const h = hueOf(color);
  if (h === null) return null;
  if (h < 20 || h >= 340) return 'error';
  if (h >= 30 && h < 60) return 'warning';
  if (h >= 95 && h < 160) return 'success';
  return null;
}
