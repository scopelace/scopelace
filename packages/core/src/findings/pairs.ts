/**
 * Users compared: the same request target (method, path and query) captured
 * from two or more named test users. The first user seen on it is taken as
 * the owner; every other user's latest request on it is paired with the
 * owner's. Read-only: it only looks at what was captured.
 */

export interface PairInput {
  id: string;
  method: string;
  /** Path and query of the request, as stored (redacted). */
  target: string;
  identity: string;
  status: number;
  at: Date;
  body: string;
}

export type PairKind = 'same-response' | 'both-allowed' | 'other-denied' | 'owner-denied';

export interface UserPair {
  target: string;
  kind: PairKind;
  baseline: { id: string; identity: string; status: number; size: number };
  other: { id: string; identity: string; status: number; size: number };
}

const ok = (s: number) => s >= 200 && s < 300;
/** Bodies compared without whitespace and redaction fingerprints (those differ per credential). */
const norm = (b: string) => b.replace(/\[REDACTED:[a-z-]+:[0-9a-f]{8}\]/g, '[REDACTED]').replace(/\s+/g, '');

const RANK: Record<PairKind, number> = { 'same-response': 0, 'both-allowed': 1, 'owner-denied': 2, 'other-denied': 3 };

export function userPairs(rows: PairInput[], limit = 50): UserPair[] {
  const groups = new Map<string, PairInput[]>();
  for (const r of rows) {
    const k = `${r.method} ${r.target}`;
    const g = groups.get(k) ?? [];
    g.push(r);
    groups.set(k, g);
  }
  const out: UserPair[] = [];
  for (const g of groups.values()) {
    const byUser = new Map<string, PairInput[]>();
    for (const r of [...g].sort((a, b) => a.at.getTime() - b.at.getTime())) {
      const list = byUser.get(r.identity) ?? [];
      list.push(r);
      byUser.set(r.identity, list);
    }
    if (byUser.size < 2) continue;
    const [owner, ...others] = [...byUser.keys()];
    const ownerRows = byUser.get(owner!)!;
    const base = [...ownerRows].reverse().find((r) => ok(r.status)) ?? ownerRows[ownerRows.length - 1]!;
    for (const u of others) {
      const other = byUser.get(u)!.at(-1)!;
      const kind: PairKind = !ok(base.status) ? 'owner-denied' : !ok(other.status) ? 'other-denied' : norm(base.body) === norm(other.body) && base.body.length > 2 ? 'same-response' : 'both-allowed';
      out.push({
        target: `${g[0]!.method} ${g[0]!.target}`,
        kind,
        baseline: { id: base.id, identity: base.identity, status: base.status, size: base.body.length },
        other: { id: other.id, identity: other.identity, status: other.status, size: other.body.length },
      });
    }
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.target.localeCompare(b.target)).slice(0, limit);
}

export const PAIR_TEXT: Record<PairKind, string> = {
  'same-response': 'Both users got the same response for the same object. If it belongs to the first user, the second should not see it.',
  'both-allowed': 'Both users were allowed, with different responses. Check whether the second user saw anything of the first user’s.',
  'other-denied': 'The second user was refused: the expected result for someone else’s object.',
  'owner-denied': 'The first user was refused too; nothing to compare.',
};
