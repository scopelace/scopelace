import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, caidoApi, inboxApi, zapApi } from './api';
import type { useLiveEvents } from './live';

/*
 * Capture state, told truthfully. Transport (is the dashboard connected to
 * ScopeLace?) is separate from traffic (did requests arrive?):
 *  - Disconnected / Reconnecting: the live stream is down; nothing below is current.
 *  - Paused: the kill switch is on, so nothing is stored.
 *  - Recording: requests were stored in the last minute.
 *  - Idle: connected, nothing new stored in the last minute.
 * Ages come from real timestamps: the stream's 15 s keep-alive and the
 * time the newest request was stored. Unknown stays unknown, never zero.
 */

export type CaptureState = 'recording' | 'idle' | 'paused' | 'reconnecting' | 'disconnected';

export const CAPTURE_LABEL: Record<CaptureState, string> = {
  recording: 'Recording',
  idle: 'Idle',
  paused: 'Paused',
  reconnecting: 'Reconnecting',
  disconnected: 'Disconnected',
};

/** Token class per state: teal = live, cyan = capturing, amber = paused/retrying, coral = down. */
export const CAPTURE_TONE: Record<CaptureState, string> = {
  recording: 'text-accent',
  idle: 'text-good',
  paused: 'text-warn',
  reconnecting: 'text-warn',
  disconnected: 'text-bad',
};

/** Re-renders every `ms` so ages ("8 s ago") stay current. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function ago(from: number | null, now: number): string {
  if (from === null) return 'not yet';
  const s = Math.max(0, Math.round((now - from) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

export function useCapture(programId: string | undefined, live: ReturnType<typeof useLiveEvents> | undefined) {
  const enabled = Boolean(programId);
  const pulse = useQuery({ queryKey: ['program', programId, 'pulse', '5m'], queryFn: () => api.pulse(programId!, '5m'), enabled, refetchInterval: 10_000 });
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs, enabled });
  const inbox = useQuery({ queryKey: ['program', programId, 'inbox'], queryFn: () => inboxApi.state(programId!), enabled, refetchInterval: 15_000 });
  const caido = useQuery({ queryKey: ['program', programId, 'caido'], queryFn: () => caidoApi.state(programId!), enabled, refetchInterval: 30_000 });
  const zap = useQuery({ queryKey: ['program', programId, 'zap'], queryFn: () => zapApi.state(programId!), enabled, refetchInterval: 30_000 });
  const killSwitch = Boolean(programs.data?.find((p) => p.id === programId)?.scope.killSwitch);

  const points = pulse.data?.points ?? [];
  const bucketMs = pulse.data?.bucketMs ?? 5000;
  const perMinute = Math.ceil(60_000 / bucketMs);
  const lastMinute = points.slice(-perMinute).reduce((n, p) => n + p.requests, 0);
  const lastMinuteErrors = points.slice(-perMinute).reduce((n, p) => n + p.errors, 0);
  const lastWithTraffic = [...points].reverse().find((p) => p.requests > 0);
  const lastStoredAt = lastWithTraffic ? new Date(lastWithTraffic.at).getTime() + bucketMs : null;

  const transport = live?.transport ?? 'reconnecting';
  const state: CaptureState =
    transport === 'disconnected' ? 'disconnected' : transport === 'reconnecting' ? 'reconnecting' : killSwitch ? 'paused' : lastMinute > 0 ? 'recording' : 'idle';

  const sources = [
    { id: 'inbox', label: 'Drop folder', on: inbox.data?.watch ?? false, error: inbox.data?.lastError ?? null, last: inbox.data?.lastScanAt ?? null },
    { id: 'caido', label: 'Caido sync', on: Boolean(caido.data?.watch), error: caido.data?.lastError ?? null, last: caido.data?.lastSyncAt ?? null },
    { id: 'zap', label: 'ZAP sync', on: Boolean(zap.data?.watch), error: zap.data?.lastError ?? null, last: zap.data?.lastSyncAt ?? null },
  ];

  return {
    state,
    transport,
    lastBeat: live?.lastBeat ?? null,
    lastStoredAt,
    lastMinute,
    lastMinuteErrors,
    points,
    bucketMs,
    sources,
    killSwitch,
    loaded: pulse.isSuccess,
  };
}
