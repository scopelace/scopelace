import type { HostRow } from './api';

/*
 * Hosts under their root domain, nested by subdomain: api.eu.shop.test sits
 * under eu.shop.test, which sits under shop.test. A level that is not a host
 * itself and leads to only one thing is folded into it, so a lone
 * a.b.c.shop.test reads as one row, not three empty steps.
 */

export interface HostNode {
  /** The full name this node stands for, e.g. eu.shop.test. */
  name: string;
  /** What to print: the part left of the parent, e.g. "api" or "a.b". */
  label: string;
  host?: HostRow | undefined;
  children: HostNode[];
  /** Hosts at this node and below. */
  count: number;
}

export interface DomainGroup {
  domain: string;
  hosts: HostRow[];
  root: HostNode;
}

export function buildHostTree(rows: HostRow[]): DomainGroup[] {
  const byDomain = new Map<string, HostRow[]>();
  for (const r of rows) byDomain.set(r.domain, [...(byDomain.get(r.domain) ?? []), r]);
  const groups: DomainGroup[] = [];
  for (const [domain, hosts] of byDomain) {
    const root: HostNode = { name: domain, label: domain, children: [], count: 0 };
    const index = new Map<string, HostNode>([[domain, root]]);
    for (const h of hosts) {
      const name = h.host.toLowerCase();
      if (name === domain) { root.host = h; continue; }
      // Labels left of the domain, outermost first: api.eu → eu, then api.
      const rest = name.endsWith(`.${domain}`) ? name.slice(0, -(domain.length + 1)) : name;
      const labels = rest.split('.').reverse();
      let parent = root;
      let suffix = name.endsWith(`.${domain}`) ? domain : '';
      for (const label of labels) {
        suffix = suffix ? `${label}.${suffix}` : label;
        let node = index.get(suffix);
        if (!node) {
          node = { name: suffix, label, children: [], count: 0 };
          index.set(suffix, node);
          parent.children.push(node);
        }
        parent = node;
      }
      parent.host = h;
    }
    groups.push({ domain, hosts, root: fold(root, true) });
  }
  return groups;
}

function fold(n: HostNode, isRoot = false): HostNode {
  let node: HostNode = { ...n, children: n.children.map((c) => fold(c)) };
  // An empty step with one child: merge the two labels.
  while (!isRoot && !node.host && node.children.length === 1) {
    const only = node.children[0]!;
    node = { ...only, label: `${only.label}.${node.label}` };
  }
  node.children.sort((a, b) => a.label.localeCompare(b.label));
  node.count = (node.host ? 1 : 0) + node.children.reduce((s, c) => s + c.count, 0);
  return node;
}

/** Every host at a node and below, for sums on a group's line. */
export function hostsUnder(n: HostNode): HostRow[] {
  return [...(n.host ? [n.host] : []), ...n.children.flatMap(hostsUnder)];
}
