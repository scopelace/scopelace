import type { HarEntry } from '../har/schema.ts';
import { graphqlIdentifiers } from '../endpoints/graphql.ts';
import { templatePath } from '../endpoints/inventory.ts';

/**
 * Relationships between endpoints, found in REDACTED traffic only. Masked
 * credentials carry keyed fingerprints, so "the same token" can be followed
 * across requests without ever seeing the token.
 */

const MARKER = /\[REDACTED:([a-z-]+):([0-9a-f]{8})\]/g;
const CREDENTIAL_KINDS = new Set(['jwt', 'token', 'cookie', 'basic', 'header', 'param', 'field', 'api-key']);

export type CredentialUse = 'issued' | 'sent';

export interface Credential {
  kind: string;
  fingerprint: string;
  /** issued = appears in a response (Set-Cookie, token in body); sent = appears in the request. */
  use: CredentialUse;
}

function markers(text: string | undefined): { kind: string; fingerprint: string }[] {
  if (!text) return [];
  return [...text.matchAll(MARKER)]
    .filter((m) => CREDENTIAL_KINDS.has(m[1]!))
    .map((m) => ({ kind: m[1]!, fingerprint: m[2]! }));
}

export function credentialsOf(entry: HarEntry): Credential[] {
  const out = new Map<string, Credential>();
  const add = (list: { kind: string; fingerprint: string }[], use: CredentialUse) => {
    for (const c of list) {
      const key = `${use}:${c.fingerprint}`;
      if (!out.has(key)) out.set(key, { ...c, use });
    }
  };
  for (const h of entry.request.headers) {
    if (/^(authorization|cookie|x-api-key|api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token)$/i.test(h.name)) {
      add(markers(h.value), 'sent');
    }
  }
  add(markers(entry.request.url), 'sent');
  for (const h of entry.response.headers) {
    if (/^set-cookie$/i.test(h.name)) add(markers(h.value), 'issued');
  }
  // Tokens handed out in a response body (login, refresh).
  add(markers(entry.response.content.text).filter((m) => m.kind === 'jwt' || m.kind === 'field' || m.kind === 'token'), 'issued');
  return [...out.values()];
}

/** Values the path template replaced, e.g. /api/orders/1001 -> ["1001"]. */
export function pathIdentifiers(path: string): string[] {
  const concrete = path.split('/');
  const template = templatePath(path).split('/');
  const ids: string[] = [];
  template.forEach((seg, i) => {
    if (/^\{(id|uuid|hex|token)\}/.test(seg)) {
      const value = concrete[i]!.replace(/\.[a-z0-9]{1,5}$/i, '');
      if (value.length >= 3) ids.push(value);
    }
  });
  return ids;
}

export interface ExchangeForGraph {
  endpointId: string;
  startedAt: Date;
  path: string;
  entry: HarEntry;
}

export type EdgeKind = 'issues' | 'same-credential' | 'shares-id';

export interface RelationEdge {
  source: string;
  target: string;
  kind: EdgeKind;
  /** Fingerprints or identifiers that justify the edge (evidence). */
  evidence: string[];
}

export interface FlowStep {
  endpointId: string;
  at: string;
  count: number;
}

export interface Flow {
  fingerprint: string;
  kind: string;
  steps: FlowStep[];
}

/** A credential sent to so many endpoints (a session used everywhere) that pairwise links would say nothing. */
export interface WidelyShared {
  fingerprint: string;
  kind: string;
  endpoints: number;
}

/**
 * One way a credential travels: the endpoints that hand it out, the tokens
 * of that kind they handed out, and every endpoint those tokens were sent
 * to. A login seen ten times is one lane with ten tokens, not ten lanes.
 * No issuer means the token came from outside the capture (a pasted session,
 * an API key).
 */
export interface TokenFlow {
  kind: string;
  issuers: string[];
  /** Distinct tokens (fingerprints) in this lane. */
  tokens: number;
  fingerprints: string[];
  /** Test users whose tokens are in this lane (from the fingerprints named on the Access Matrix). */
  users: string[];
  usedBy: { endpointId: string; requests: number }[];
  first: string;
  last: string;
}

export interface Relations {
  edges: RelationEdge[];
  flows: Flow[];
  tokenFlows: TokenFlow[];
  /** Credentials past SAME_CREDENTIAL_MAX endpoints: summarised here instead of drawn as links. */
  widelyShared: WidelyShared[];
}

const MAX_EVIDENCE = 5;
/**
 * Most endpoints one credential links as "same credential". Past this it is a
 * session sent everywhere: n endpoints would make n(n-1)/2 links (80,000 for
 * 400) that carry no information and stall the browser.
 */
export const SAME_CREDENTIAL_MAX = 30;

/** owners: fingerprint to test user name, to say whose token each lane carries. */
export function computeRelations(exchanges: ExchangeForGraph[], owners: ReadonlyMap<string, string> = new Map()): Relations {
  const sorted = [...exchanges].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const issuedBy = new Map<string, Set<string>>();
  const sentBy = new Map<string, Set<string>>();
  const kindOf = new Map<string, string>();
  const timeline = new Map<string, { endpointId: string; at: Date }[]>();
  const sentCount = new Map<string, Map<string, number>>();

  for (const x of sorted) {
    for (const c of credentialsOf(x.entry)) {
      kindOf.set(c.fingerprint, c.kind);
      const map = c.use === 'issued' ? issuedBy : sentBy;
      if (!map.has(c.fingerprint)) map.set(c.fingerprint, new Set());
      map.get(c.fingerprint)!.add(x.endpointId);
      if (c.use === 'sent') {
        const m = sentCount.get(c.fingerprint) ?? new Map<string, number>();
        m.set(x.endpointId, (m.get(x.endpointId) ?? 0) + 1);
        sentCount.set(c.fingerprint, m);
      }
      if (!timeline.has(c.fingerprint)) timeline.set(c.fingerprint, []);
      timeline.get(c.fingerprint)!.push({ endpointId: x.endpointId, at: x.startedAt });
    }
  }

  const edges = new Map<string, RelationEdge>();
  const widelyShared: WidelyShared[] = [];
  const addEdge = (source: string, target: string, kind: EdgeKind, evidence: string) => {
    if (source === target) return;
    const [a, b] = kind === 'issues' ? [source, target] : [source, target].sort();
    const key = `${kind}:${a}->${b}`;
    const e = edges.get(key) ?? { source: a!, target: b!, kind, evidence: [] };
    if (!e.evidence.includes(evidence) && e.evidence.length < MAX_EVIDENCE) e.evidence.push(evidence);
    edges.set(key, e);
  };

  for (const [fp, senders] of sentBy) {
    for (const issuer of issuedBy.get(fp) ?? []) {
      for (const s of senders) addEdge(issuer, s, 'issues', fp);
    }
    const list = [...senders];
    if (list.length > SAME_CREDENTIAL_MAX) {
      widelyShared.push({ fingerprint: fp, kind: kindOf.get(fp) ?? 'credential', endpoints: list.length });
      continue;
    }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) addEdge(list[i]!, list[j]!, 'same-credential', fp);
  }

  // Object identifiers from one endpoint's path found in another endpoint's traffic.
  const idOwners = new Map<string, Set<string>>();
  for (const x of sorted) {
    for (const id of [...pathIdentifiers(x.path), ...graphqlIdentifiers(x.entry)]) {
      if (!idOwners.has(id)) idOwners.set(id, new Set());
      idOwners.get(id)!.add(x.endpointId);
    }
  }
  if (idOwners.size > 0) {
    for (const x of sorted) {
      const hay = [x.entry.request.url, x.entry.request.postData?.text ?? '', x.entry.response.content.text ?? ''].join('\n');
      for (const [id, owners] of idOwners) {
        if (owners.has(x.endpointId)) continue;
        if (new RegExp(`(^|[^0-9A-Za-z])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^0-9A-Za-z])`).test(hay)) {
          for (const o of owners) addEdge(o, x.endpointId, 'shares-id', id);
        }
      }
    }
  }

  const flows: Flow[] = [];
  for (const [fp, events] of timeline) {
    const steps: FlowStep[] = [];
    for (const ev of events) {
      const last = steps.at(-1);
      if (last && last.endpointId === ev.endpointId) last.count++;
      else steps.push({ endpointId: ev.endpointId, at: ev.at.toISOString(), count: 1 });
    }
    if (steps.length >= 2) flows.push({ fingerprint: fp, kind: kindOf.get(fp) ?? 'credential', steps });
  }
  flows.sort((a, b) => b.steps.length - a.steps.length);
  return { edges: [...edges.values()], flows, tokenFlows: tokenFlows(sentCount, issuedBy, kindOf, timeline, owners), widelyShared: widelyShared.sort((a, b) => b.endpoints - a.endpoints) };
}

const MAX_LANES = 40;

function tokenFlows(
  sentCount: Map<string, Map<string, number>>,
  issuedBy: Map<string, Set<string>>,
  kindOf: Map<string, string>,
  timeline: Map<string, { endpointId: string; at: Date }[]>,
  owners: ReadonlyMap<string, string>,
): TokenFlow[] {
  const lanes = new Map<string, { kind: string; issuers: string[]; fps: string[]; used: Map<string, number>; first: number; last: number }>();
  for (const [fp, used] of sentCount) {
    const kind = kindOf.get(fp) ?? 'credential';
    const issuers = [...(issuedBy.get(fp) ?? [])].sort();
    const key = `${kind}|${issuers.join('|')}`;
    const lane = lanes.get(key) ?? { kind, issuers, fps: [], used: new Map<string, number>(), first: Infinity, last: -Infinity };
    lane.fps.push(fp);
    for (const [ep, n] of used) lane.used.set(ep, (lane.used.get(ep) ?? 0) + n);
    for (const ev of timeline.get(fp) ?? []) {
      lane.first = Math.min(lane.first, ev.at.getTime());
      lane.last = Math.max(lane.last, ev.at.getTime());
    }
    lanes.set(key, lane);
  }
  return [...lanes.values()]
    .map((l) => ({
      kind: l.kind,
      issuers: l.issuers,
      tokens: l.fps.length,
      fingerprints: l.fps.slice(0, 5),
      users: [...new Set(l.fps.map((fp) => owners.get(fp)).filter((x): x is string => Boolean(x)))].sort((a, b) => a.localeCompare(b)),
      usedBy: [...l.used.entries()].map(([endpointId, requests]) => ({ endpointId, requests })).sort((a, b) => b.requests - a.requests || a.endpointId.localeCompare(b.endpointId)),
      first: new Date(l.first).toISOString(),
      last: new Date(l.last).toISOString(),
    }))
    // Lanes with a known issuer first (the login story), then by reach.
    .sort((a, b) => Number(b.issuers.length > 0) - Number(a.issuers.length > 0) || b.usedBy.length - a.usedBy.length || a.kind.localeCompare(b.kind))
    .slice(0, MAX_LANES);
}
