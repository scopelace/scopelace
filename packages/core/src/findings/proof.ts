import type { HarEntry } from '../har/schema.ts';
import { compareEvidence, rawRequestOf, rawResponseOf, requestChanges, type RequestChange } from './poc.ts';

/**
 * The proof view: a finding's baseline and proof side by side, line by line,
 * with what differs marked, and the facts that follow from the two captures.
 * Built only from stored (redacted) exchanges, so masked values stay masked,
 * and it states what was captured, nothing more.
 */

export type DiffKind = 'same' | 'changed' | 'removed' | 'added' | 'skipped';

export interface DiffRow {
  kind: DiffKind;
  left: string | null;
  right: string | null;
  /** For 'skipped': how many identical lines were folded. */
  count?: number;
}

export interface ProofSide {
  identity: string | null;
  status: number;
  method: string;
  url: string;
  caption: string | null;
}

export interface ProofComparison {
  baseline: ProofSide;
  proof: ProofSide;
  request: DiffRow[];
  response: DiffRow[];
  /** What was changed in the request before it was sent as the proof. */
  changes: RequestChange[];
  /** Plain facts about the two answers (status, size, JSON fields). */
  facts: string[];
  /** One sentence for the top of the image and the report. */
  summary: string;
  /** Steps to reproduce, written from what was captured: who sent what, what changed, what came back. */
  steps: string[];
}

export interface ProofInput {
  identity: string | null;
  caption: string | null;
  entry: HarEntry;
}

const MAX_LINES = 400;
/** Identical runs longer than this are folded, keeping this many lines of context on each side. */
const CONTEXT = 2;

/** Line diff (longest common subsequence), removed/added runs paired as changed rows. */
export function diffLines(a: string[], b: string[]): DiffRow[] {
  const x = a.slice(0, MAX_LINES);
  const y = b.slice(0, MAX_LINES);
  const n = x.length;
  const m = y.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  const removed: string[] = [];
  const added: string[] = [];
  const flush = () => {
    const k = Math.max(removed.length, added.length);
    for (let t = 0; t < k; t++) {
      const l = removed[t] ?? null;
      const r = added[t] ?? null;
      rows.push({ kind: l !== null && r !== null ? 'changed' : l !== null ? 'removed' : 'added', left: l, right: r });
    }
    removed.length = 0;
    added.length = 0;
  };
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      flush();
      rows.push({ kind: 'same', left: x[i]!, right: y[j]! });
      i++;
      j++;
    } else if (j < m && (i >= n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) {
      added.push(y[j++]!);
    } else {
      removed.push(x[i++]!);
    }
  }
  flush();
  return rows;
}

/** Folds long identical runs so the differences stand out. */
export function foldSame(rows: DiffRow[]): DiffRow[] {
  const out: DiffRow[] = [];
  let k = 0;
  while (k < rows.length) {
    if (rows[k]!.kind !== 'same') {
      out.push(rows[k++]!);
      continue;
    }
    let end = k;
    while (end < rows.length && rows[end]!.kind === 'same') end++;
    const run = rows.slice(k, end);
    const keepHead = k === 0 ? 1 : CONTEXT; // the request or status line always shows
    const keepTail = end === rows.length ? 0 : CONTEXT;
    if (run.length > keepHead + keepTail + 1) {
      out.push(...run.slice(0, keepHead), { kind: 'skipped', left: null, right: null, count: run.length - keepHead - keepTail }, ...run.slice(run.length - keepTail));
    } else {
      out.push(...run);
    }
    k = end;
  }
  return out;
}

const parse = (t: string | undefined): unknown => {
  try {
    return t ? JSON.parse(t) : undefined;
  } catch {
    return undefined;
  }
};

/** Top-level JSON fields with the same (non-empty) value in both responses. */
export function sharedFields(a: HarEntry, b: HarEntry): string[] {
  const x = parse(a.response.content.text);
  const y = parse(b.response.content.text);
  if (!x || !y || typeof x !== 'object' || typeof y !== 'object' || Array.isArray(x) || Array.isArray(y)) return [];
  const yo = y as Record<string, unknown>;
  return Object.entries(x as Record<string, unknown>)
    .filter(([k, v]) => k in yo && v !== null && v !== '' && JSON.stringify(v) === JSON.stringify(yo[k]))
    .map(([k]) => k);
}

const side = (p: ProofInput): ProofSide => ({ identity: p.identity, status: p.entry.response.status, method: p.entry.request.method, url: p.entry.request.url, caption: p.caption });

/**
 * One sentence of what the two captures show, in the reader's terms. It says
 * what was sent and what came back; whether that is a vulnerability is the
 * researcher's call, stated in the finding.
 */
export function proofSummary(baseline: ProofInput, proof: ProofInput, shared: string[]): string {
  const b = baseline.identity;
  const p = proof.identity;
  const status = proof.entry.response.status;
  const who = p ? `${p}'s request` : 'The proof request';
  const fields = shared.slice(0, 5).join(', ') + (shared.length > 5 ? ' …' : '');
  if (b && p && b !== p) {
    if (shared.length) return `${who} got ${status} with the same ${fields} as ${b}'s.`;
    return `${who} got ${status}; ${b}'s baseline got ${baseline.entry.response.status}.`;
  }
  if (shared.length) return `${who} got ${status} with the same ${fields} as the baseline.`;
  return `${who} got ${status}; the baseline got ${baseline.entry.response.status}.`;
}

const target = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
};

/**
 * The test record as numbered steps. Only facts from the two captures: the
 * reader repeats them with their own test accounts.
 */
export function recordedSteps(baseline: ProofInput, proof: ProofInput, changes: RequestChange[], summary: string): string[] {
  const b = baseline.entry;
  const p = proof.entry;
  const as = (who: string | null) => (who ? `Signed in as ${who}, send` : 'Send');
  const steps = [
    `${as(baseline.identity)} ${b.request.method} ${target(b.request.url)}. The server answers ${b.response.status}${baseline.caption ? ` (${baseline.caption})` : ''}.`,
  ];
  const sameUser = baseline.identity !== null && baseline.identity === proof.identity;
  const lead = proof.identity && !sameUser ? `Signed in as ${proof.identity}, send` : 'Send';
  const what = changes.length ? `the same request with ${changes.length === 1 ? 'one change' : `${changes.length} changes`}: ${changes.map((c) => c.text).join('; ')}` : 'the same request';
  const differentTarget = target(b.request.url) !== target(p.request.url) || b.request.method !== p.request.method;
  steps.push(`${lead} ${what}${differentTarget && !changes.some((c) => c.kind === 'path' || c.kind === 'method' || c.kind === 'query') ? ` (${p.request.method} ${target(p.request.url)})` : ''}. The server answers ${p.response.status}${proof.caption ? ` (${proof.caption})` : ''}.`);
  steps.push(`Compare the two responses: ${summary}`);
  return steps;
}

export function proofComparison(baseline: ProofInput, proof: ProofInput): ProofComparison {
  const lines = (s: string) => s.split('\n');
  const shared = sharedFields(baseline.entry, proof.entry);
  const changes = requestChanges(baseline.entry, proof.entry);
  const summary = proofSummary(baseline, proof, shared);
  return {
    baseline: side(baseline),
    proof: side(proof),
    request: foldSame(diffLines(lines(rawRequestOf(baseline.entry)), lines(rawRequestOf(proof.entry)))),
    response: foldSame(diffLines(lines(rawResponseOf(baseline.entry)), lines(rawResponseOf(proof.entry)))),
    changes,
    facts: compareEvidence(baseline.entry, proof.entry),
    summary,
    steps: recordedSteps(baseline, proof, changes, summary),
  };
}

/* ---------- the image (SVG), for the report and for platform submissions ---------- */

/** Escapes text for SVG: captured content is untrusted and must stay text. */
export const xml = (s: string) =>
  // Control characters are invalid in XML: removing them is the point of this pattern.
  // eslint-disable-next-line no-control-regex
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

const W = 1200;
const PAD = 16;
const COL = (W - PAD * 3) / 2;
const LINE = 17;
const CHARS = Math.floor((COL - 12) / 7.2);
const MAX_ROWS = 60;
const COLORS = {
  bg: '#ffffff', ink: '#111827', dim: '#4b5563', faint: '#9ca3af', line: '#e5e7eb', head: '#f3f4f6',
  changed: '#fef3c7', removed: '#fee2e2', added: '#dcfce7', accent: '#2563eb', bad: '#b91c1c',
};
const cut = (s: string) => (s.length > CHARS ? `${s.slice(0, CHARS - 1)}…` : s);

function rowsSvg(rows: DiffRow[], y0: number): { svg: string; height: number } {
  const shown = rows.slice(0, MAX_ROWS);
  const parts: string[] = [];
  let y = y0;
  for (const r of shown) {
    if (r.kind === 'skipped') {
      parts.push(`<text x="${W / 2}" y="${y + 12}" text-anchor="middle" fill="${COLORS.faint}" font-size="11">⋯ ${r.count} identical line${r.count === 1 ? '' : 's'} ⋯</text>`);
      y += LINE;
      continue;
    }
    const lbg = r.kind === 'changed' ? COLORS.changed : r.kind === 'removed' ? COLORS.removed : null;
    const rbg = r.kind === 'changed' ? COLORS.changed : r.kind === 'added' ? COLORS.added : null;
    if (lbg && r.left !== null) parts.push(`<rect x="${PAD}" y="${y}" width="${COL}" height="${LINE}" fill="${lbg}"/>`);
    if (rbg && r.right !== null) parts.push(`<rect x="${PAD * 2 + COL}" y="${y}" width="${COL}" height="${LINE}" fill="${rbg}"/>`);
    if (r.left !== null) parts.push(`<text x="${PAD + 6}" y="${y + 12.5}" fill="${COLORS.ink}" xml:space="preserve">${xml(cut(r.left))}</text>`);
    if (r.right !== null) parts.push(`<text x="${PAD * 2 + COL + 6}" y="${y + 12.5}" fill="${COLORS.ink}" xml:space="preserve">${xml(cut(r.right))}</text>`);
    y += LINE;
  }
  if (rows.length > shown.length) {
    parts.push(`<text x="${W / 2}" y="${y + 12}" text-anchor="middle" fill="${COLORS.faint}" font-size="11">${rows.length - shown.length} more lines in the full report</text>`);
    y += LINE;
  }
  return { svg: parts.join(''), height: y - y0 };
}

const sideLabel = (role: string, s: ProofSide) => `${role}${s.identity ? ` · as ${s.identity}` : ''} · ${s.status}`;

/** A self-contained SVG of the comparison: no scripts, no external references, every captured string escaped. */
export function proofSvg(c: ProofComparison, title: string): string {
  const parts: string[] = [];
  let y = PAD;
  parts.push(`<text x="${PAD}" y="${y + 16}" font-family="system-ui, sans-serif" font-size="16" font-weight="600" fill="${COLORS.ink}">${xml(`Proof of concept: ${title}`.slice(0, 140))}</text>`);
  y += 26;
  parts.push(`<text x="${PAD}" y="${y + 14}" font-family="system-ui, sans-serif" font-size="13" fill="${COLORS.bad}">${xml(c.summary.slice(0, 160))}</text>`);
  y += 28;
  const header = (label: string) => {
    parts.push(`<rect x="${PAD}" y="${y}" width="${W - PAD * 2}" height="22" fill="${COLORS.head}"/>`);
    parts.push(`<text x="${PAD + 6}" y="${y + 15}" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="${COLORS.dim}">${xml(label)}</text>`);
    y += 26;
  };
  parts.push(`<text x="${PAD + 6}" y="${y + 13}" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="${COLORS.dim}">${xml(sideLabel('Baseline', c.baseline))}</text>`);
  parts.push(`<text x="${PAD * 2 + COL + 6}" y="${y + 13}" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="${COLORS.bad}">${xml(sideLabel('Proof', c.proof))}</text>`);
  y += 22;
  header('Request');
  const req = rowsSvg(c.request, y);
  parts.push(req.svg);
  y += req.height + 8;
  header('Response');
  const res = rowsSvg(c.response, y);
  parts.push(res.svg);
  y += res.height + 8;
  const facts = [...c.changes.map((x) => `Changed: ${x.text}`), ...c.facts].slice(0, 10);
  if (facts.length) {
    header('What differs');
    for (const f of facts) {
      parts.push(`<text x="${PAD + 6}" y="${y + 12.5}" font-family="system-ui, sans-serif" font-size="12" fill="${COLORS.ink}">${xml(`• ${f}`.slice(0, 170))}</text>`);
      y += LINE;
    }
    y += 6;
  }
  parts.push(`<line x1="${PAD}" x2="${W - PAD}" y1="${y}" y2="${y}" stroke="${COLORS.line}"/>`);
  y += 6;
  parts.push(`<text x="${PAD}" y="${y + 12}" font-family="system-ui, sans-serif" font-size="11" fill="${COLORS.faint}">Captured traffic, redacted before storage: values shown as [REDACTED:…] were masked. Generated by ScopeLace.</text>`);
  y += 22;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="12">`,
    `<rect width="${W}" height="${y}" fill="${COLORS.bg}"/>`,
    `<line x1="${W / 2}" x2="${W / 2}" y1="${PAD + 54}" y2="${y - 28}" stroke="${COLORS.line}"/>`,
    ...parts,
    '</svg>',
  ].join('');
}
