import type { AuthMatrix } from './api';

/** Operations some named test user called and another never did, most uneven first. */
export function accessRows(m: AuthMatrix) {
  return m.rows
    .map((r) => ({
      endpoint: r.endpoint,
      used: m.identities.filter((i) => r.cells[i.id]).map((i) => i.label),
      never: m.identities.filter((i) => !r.cells[i.id]).map((i) => i.label),
    }))
    .filter((r) => r.used.length && r.never.length)
    .sort((a, b) => b.never.length - a.never.length || a.endpoint.pathTemplate.localeCompare(b.endpoint.pathTemplate));
}
