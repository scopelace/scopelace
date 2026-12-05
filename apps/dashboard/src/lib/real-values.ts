import { useQuery } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import { type Exchange, sessionValuesApi } from './api';

/*
 * Your own request views show the real values a program keeps; one switch hides
 * them (screenshots, screen sharing). Only the copy on screen changes: what is
 * stored, reported, exported or given to a model stays masked.
 */

const KEY = 'scopelace.hide-values';
const listeners = new Set<() => void>();
const hidden = () => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export function setValuesHidden(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* this tab only */
  }
  listeners.forEach((f) => f());
}

export function fill<T>(value: T, values: Record<string, string>): T {
  if (typeof value === 'string') return value.replace(/\[REDACTED:[a-z0-9-]+:[0-9a-f]{8}\]/g, (m) => values[m] ?? m) as T;
  if (Array.isArray(value)) return value.map((v) => fill(v as unknown, values)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v as unknown, values)])) as T;
  return value;
}

/** The request as it should be shown, and what can be said about its masked values. */
export function useRealValues(programId: string, exchange: Exchange | undefined) {
  const hide = useSyncExternalStore(subscribe, hidden);
  const q = useQuery({ queryKey: ['real-values', programId, exchange?.id], queryFn: () => sessionValuesApi.forRequest(programId, exchange!.id), enabled: !!exchange, gcTime: 0 });
  const values = q.data?.values;
  const found = Object.keys(values ?? {}).length;
  const shown = useMemo(() => {
    if (!exchange || hide || !found) return exchange;
    return { ...exchange, url: fill(exchange.url, values!), entry: { ...exchange.entry, request: fill(exchange.entry.request, values!) } };
  }, [exchange, hide, found, values]);
  return { shown, hide, found, stillMasked: q.data?.stillMasked ?? 0, real: !hide && found > 0 };
}
