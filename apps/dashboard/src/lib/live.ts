import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { showDesktopNotification } from './desktop';

export interface LiveEvent {
  type: string;
  programId?: string;
  at: string;
  data?: Record<string, unknown>;
}

/**
 * Subscribes to the API's server-sent events. Refreshes cached queries when
 * something changes, and keeps the last events for the activity log.
 */
export function useLiveEvents(programId: string | undefined, keep = 30) {
  const qc = useQueryClient();
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [connected, setConnected] = useState(false);
  // Transport, separate from traffic: keep-alives prove the stream is up;
  // events say something happened. EventSource retries by itself after an
  // error (readyState CONNECTING); CLOSED means it gave up.
  const [transport, setTransport] = useState<'live' | 'reconnecting' | 'disconnected'>('reconnecting');
  const [lastBeat, setLastBeat] = useState<number | null>(null);
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const listeners = useRef(new Set<(e: LiveEvent) => void>());

  useEffect(() => {
    if (!programId) return;
    const source = new EventSource(`/api/events?programId=${encodeURIComponent(programId)}`);
    source.onopen = () => {
      setConnected(true);
      setTransport('live');
      setLastBeat(Date.now());
    };
    source.onerror = () => {
      setConnected(false);
      setTransport(source.readyState === EventSource.CLOSED ? 'disconnected' : 'reconnecting');
    };
    source.addEventListener('heartbeat', () => setLastBeat(Date.now()));
    source.addEventListener('app', (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as LiveEvent;
      setEvents((prev) => [...prev.slice(-(keep - 1)), e]);
      setLastEventAt(Date.now());
      setLastBeat(Date.now());
      listeners.current.forEach((fn) => fn(e));
      if (e.type === 'notification.created') {
        void qc.invalidateQueries({ queryKey: ['notifications'] });
        showDesktopNotification(e);
      }
      if (['import.completed', 'import.failed', 'program.updated', 'ai.queued', 'ai.updated', 'hypothesis.updated'].includes(e.type)) {
        void qc.invalidateQueries({ queryKey: ['program', programId] });
        void qc.invalidateQueries({ queryKey: ['programs'] });
      }
    });
    return () => {
      source.close();
      setConnected(false);
      setTransport('reconnecting');
    };
  }, [programId, qc, keep]);

  const subscribe = (fn: (e: LiveEvent) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  };
  return { events, connected, subscribe, transport, lastBeat, lastEventAt };
}
