import { rawToHarEntry } from '../adapters/raw-http.ts';
import type { HarEntry } from '../har/schema.ts';
import { createRedactor } from './redact.ts';

/*
 * Putting real values back for a replay. ScopeLace stores only masked
 * values; the proxy (Caido) still holds the original requests. Redacting an
 * original again with this install's key tells which secret produced which
 * marker, so the markers in an edited request can be filled with the real
 * values, in memory, just before the request goes back to the proxy. Nothing
 * here is stored or logged.
 */

export interface OriginalRequest {
  raw: string;
  host: string;
  port: number;
  isTls: boolean;
}

const MARKER = /\[REDACTED:[a-z0-9-]+:[0-9a-f]{8}\]/g;

/** marker → real value, from original requests. */
export function collectSecrets(fingerprintKey: Uint8Array | string, originals: OriginalRequest[]): Map<string, string> {
  const found = new Map<string, string>();
  const r = createRedactor({ fingerprintKey, onMask: (marker, secret) => found.set(marker, secret) });
  for (const o of originals) {
    r.entry(rawToHarEntry({ request: o.raw, response: null, isTls: o.isTls, host: o.host, port: o.port, startedAt: new Date(0) }));
    r.text(o.raw);
  }
  return found;
}

/** The markers in a request, without repeats. */
export function markersIn(text: string): string[] {
  return [...new Set(text.match(MARKER) ?? [])];
}

/** Fills every marker it knows; the rest stay masked (the person pastes those in the proxy). */
export function restoreMarkers(text: string, secrets: Map<string, string>): { text: string; restored: number; missing: string[] } {
  let restored = 0;
  const missing = new Set<string>();
  const out = text.replace(MARKER, (m) => {
    const v = secrets.get(m);
    if (v === undefined) {
      missing.add(m);
      return m;
    }
    restored++;
    return v;
  });
  return { text: out, restored, missing: [...missing] };
}

/** marker → real value for what one captured request had masked. Responses are not looked at. */
export function requestSecrets(fingerprintKey: Uint8Array | string, entry: HarEntry): Map<string, string> {
  const found = new Map<string, string>();
  createRedactor({ fingerprintKey, onMask: (marker, secret) => found.set(marker, secret) }).entry({ ...entry, response: { status: 0, headers: [], content: {} } });
  return found;
}
