/*
 * "Changed since you tested it": traffic that arrived after a verdict and
 * answered in a way not seen up to then. Only the arrival (import) time and
 * recorded statuses count; no new traffic says nothing, so it is not reported.
 */
export interface SeenRequest { status: number; importedAt: Date }
export interface ChangedSince { requests: number; newStatuses: number[] }

export function changedSince(requests: SeenRequest[], testedAt: Date): ChangedSince | null {
  const before = new Set(requests.filter((r) => r.importedAt <= testedAt).map((r) => r.status));
  const after = requests.filter((r) => r.importedAt > testedAt);
  const newStatuses = [...new Set(after.map((r) => r.status))].filter((s) => s > 0 && !before.has(s)).sort((a, b) => a - b);
  return newStatuses.length ? { requests: after.length, newStatuses } : null;
}
