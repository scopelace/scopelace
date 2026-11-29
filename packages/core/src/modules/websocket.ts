import type { HarEntry } from '../har/schema.ts';

/*
 * WebSocket traffic as browsers export it in HAR (Chrome and Edge put the
 * frames on the upgrade request as _webSocketMessages) and as the Burp
 * extension sends it. Frames are capped before redaction so a chatty socket
 * cannot fill the database; binary frames are kept as a size only.
 */

export interface WsMessage {
  type: 'send' | 'receive';
  /** Seconds since the epoch (HAR convention), fractional. */
  time: number;
  /** 1 text, 2 binary. */
  opcode: number;
  data: string;
}

export const WS_MAX_MESSAGES = 1000;
export const WS_MAX_BYTES = 64 * 1024;

type WithWs = HarEntry & { _webSocketMessages?: unknown };

/** The entry's frames, normalised (direction, time, opcode, text), or [] when it is not a WebSocket. */
export function wsMessages(e: HarEntry): WsMessage[] {
  const raw = (e as WithWs)._webSocketMessages;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === 'object')
    .map((m) => ({
      type: m['type'] === 'send' ? 'send' : 'receive',
      time: Number(m['time']) || 0,
      opcode: Number(m['opcode']) || 1,
      data: typeof m['data'] === 'string' ? m['data'] : '',
    }));
}

/** Caps frames (count and size) and turns binary ones into a note, before the entry is redacted and stored. */
export function capWebSocket(e: HarEntry): HarEntry {
  const msgs = wsMessages(e);
  if (msgs.length === 0) return e;
  const kept = msgs.slice(0, WS_MAX_MESSAGES).map((m) => ({
    ...m,
    data: m.opcode === 2 ? `[binary frame, ${Math.floor((m.data.length * 3) / 4) - (m.data.match(/=+$/)?.[0].length ?? 0)} bytes]` : m.data.length > WS_MAX_BYTES ? `${m.data.slice(0, WS_MAX_BYTES)}…[truncated]` : m.data,
  }));
  return { ...e, _webSocketMessages: kept, ...(msgs.length > WS_MAX_MESSAGES && { _webSocketDropped: msgs.length - WS_MAX_MESSAGES }) } as HarEntry;
}

export const isWebSocket = (e: HarEntry) => /^wss?:/i.test(e.request.url) || e.response.status === 101 || wsMessages(e).length > 0;
