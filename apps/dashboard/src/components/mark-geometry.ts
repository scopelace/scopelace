/*
 * The ScopeLace mark on its 24-unit grid, in one place for every drawing of
 * it (sidebar, start screen, favicon, extension icons): a scope ring with
 * four sight marks, and inside it two threads woven across, one passing over
 * the other, joining four endpoints. The accent point is the one to look at.
 */
export const MARK = {
  ring: { cx: 12, cy: 12, r: 9, width: 1.7 },
  ticks: { d: 'M12 .9V3.5M12 20.5V23.1M.9 12H3.5M20.5 12H23.1', width: 1.8 },
  /** Drawn first; the over thread cuts a gap in it. */
  under: 'M7.6 9C11 9 13 15 16.4 15',
  over: 'M7.6 15C11 15 13 9 16.4 9',
  thread: 1.45,
  /** Width of the gap the over thread cuts in the under thread. */
  gap: 3.6,
  nodes: [[7.6, 9], [7.6, 15], [16.4, 15]] as [number, number][],
  node: 1.6,
  accent: { cx: 16.4, cy: 9, r: 2.05 },
} as const;
