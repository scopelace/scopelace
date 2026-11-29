import { useSyncExternalStore } from 'react';
import type { Endpoint, EndpointInsight } from './api';

/*
 * One filter per program, shared by Endpoints, the API Map, Next to test and the
 * treemap, plus named views to switch between. Kept in this browser only
 * (a per-viewer convenience); everything works without it.
 */

export type StatusClass = '2xx' | '3xx' | '4xx' | '5xx';
export interface WorkFilter { q: string; host: string | null; user: string | null; status: StatusClass | null; untested: boolean }
export interface SavedView { name: string; filter: WorkFilter }

export const EMPTY_FILTER: WorkFilter = { q: '', host: null, user: null, status: null, untested: false };

const listeners = new Set<() => void>();
const cache = new Map<string, unknown>();
const read = <T,>(key: string, fallback: T): T => {
  if (cache.has(key)) return cache.get(key) as T;
  let v = fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw) v = { ...(fallback as object), ...JSON.parse(raw) } as T;
    if (Array.isArray(fallback) && raw) v = JSON.parse(raw) as T;
  } catch {
    // private window or bad data: start empty
  }
  cache.set(key, v);
  return v;
};
const write = (key: string, v: unknown) => {
  cache.set(key, v);
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // not remembered; still applies for this visit
  }
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useWorkFilter(programId: string) {
  const fKey = `scopelace.filter.${programId}`;
  const vKey = `scopelace.views.${programId}`;
  const filter = useSyncExternalStore(subscribe, () => read<WorkFilter>(fKey, EMPTY_FILTER));
  const views = useSyncExternalStore(subscribe, () => read<SavedView[]>(vKey, []));
  return {
    filter,
    active: filter.q !== '' || filter.host !== null || filter.user !== null || filter.status !== null || filter.untested,
    set: (patch: Partial<WorkFilter>) => write(fKey, { ...filter, ...patch }),
    clear: () => write(fKey, EMPTY_FILTER),
    views,
    saveView: (name: string) => write(vKey, [...views.filter((v) => v.name !== name), { name, filter }]),
    removeView: (name: string) => write(vKey, views.filter((v) => v.name !== name)),
    applyView: (v: SavedView) => write(fKey, v.filter),
  };
}

/** Whether an endpoint passes the filter; insight (review status, who called it) is optional. */
export function matchesFilter(e: Pick<Endpoint, 'method' | 'host' | 'pathTemplate' | 'statuses'>, ins: Pick<EndpointInsight, 'review' | 'roles'> | undefined, f: WorkFilter): boolean {
  if (f.q && !`${e.method} ${e.host}${e.pathTemplate}`.toLowerCase().includes(f.q.toLowerCase())) return false;
  if (f.host && e.host !== f.host) return false;
  if (f.status && !(e.statuses as number[]).some((s) => `${Math.floor(s / 100)}xx` === f.status)) return false;
  if (f.untested && ins && ins.review !== 'untested') return false;
  if (f.user && ins && !ins.roles.some((r) => r.id === f.user)) return false;
  return true;
}
