import type { AuthMatrix, MatrixCell } from './api';

/*
 * Roles side by side: the endpoints as a folder tree (host, then path
 * folders), and for each role what the captured traffic showed on each
 * endpoint: reached (a 2xx), refused (401, 403, 404 and nothing else),
 * other (only other statuses) or not tried. Read from stored traffic only;
 * a difference is a lead to check by hand, never a finding.
 */

export type Mark = 'reached' | 'refused' | 'other' | 'untried';
export type Diff = 'differs' | 'same' | 'guest' | 'gaps';

type Row = AuthMatrix['rows'][number];

export function markOf(c: MatrixCell | undefined): Mark {
  if (!c || c.count === 0) return 'untried';
  if (c.ok > 0) return 'reached';
  if (c.denied > 0) return 'refused';
  return 'other';
}

/** What makes a row worth a look, over the roles shown. */
export function diffsOf(row: Row, roles: string[]): Diff[] {
  const marks = roles.map((r) => markOf(row.cells[r]));
  const out: Diff[] = [];
  if (marks.includes('reached') && marks.includes('refused')) out.push('differs');
  // One concrete object (the same URL) answered for two or more of the roles shown.
  if (row.sameObject && row.sameObject.users.filter((u) => roles.includes(u)).length >= 2) out.push('same');
  if (roles.includes('anonymous') && markOf(row.cells.anonymous) === 'reached') out.push('guest');
  if (marks.includes('untried') && marks.some((m) => m !== 'untried')) out.push('gaps');
  return out;
}

export interface Folder {
  key: string;
  label: string;
  folders: Folder[];
  rows: Row[];
  /** Every endpoint row at this folder and below. */
  all: Row[];
}

/** One tree per host; a folder that only leads to one folder is merged into it (/api/v1 rather than /api then /v1). */
export function buildRoleTree(rows: Row[]): Folder[] {
  const hosts = new Map<string, Folder>();
  for (const row of rows) {
    const host = row.endpoint.host;
    let node: Folder = hosts.get(host) ?? { key: host, label: host, folders: [], rows: [], all: [] };
    hosts.set(host, node);
    const segs = row.endpoint.pathTemplate.split('/').filter(Boolean);
    for (const seg of segs.slice(0, -1)) {
      const key = `${node.key}/${seg}`;
      let next: Folder | undefined = node.folders.find((f) => f.key === key);
      if (!next) { next = { key, label: seg, folders: [], rows: [], all: [] }; node.folders.push(next); }
      node = next;
    }
    node.rows.push(row);
  }
  const finish = (f: Folder, top: boolean): Folder => {
    let n: Folder = { ...f, folders: f.folders.map((x) => finish(x, false)) };
    while (!top && n.rows.length === 0 && n.folders.length === 1) {
      const only = n.folders[0]!;
      n = { ...only, label: `${n.label}/${only.label}` };
    }
    n.folders.sort((a, b) => a.label.localeCompare(b.label));
    n.rows.sort((a, b) => a.endpoint.pathTemplate.localeCompare(b.endpoint.pathTemplate) || a.endpoint.method.localeCompare(b.endpoint.method));
    n.all = [...n.rows, ...n.folders.flatMap((x) => x.all)];
    return n;
  };
  return [...hosts.values()].map((h) => finish(h, true)).sort((a, b) => b.all.length - a.all.length || a.label.localeCompare(b.label));
}
