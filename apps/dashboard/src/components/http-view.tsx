import { type ReactNode, useState } from 'react';
import type { Exchange } from '../lib/api';
import { exchangeText } from '../lib/http-text';
import { cn } from './ui';

/*
 * A captured request or response, readable: method and status, header
 * names, JSON keys, strings and numbers each in their own colour, and masked
 * values ([REDACTED:kind:fingerprint]) marked. Pretty formats JSON bodies;
 * Raw shows them as captured.
 */

const MARKER = /(\[REDACTED:[a-z-]+(?::[0-9a-f]{8})?\])/g;
const masked = (t: string, key: string): ReactNode[] =>
  t.split(MARKER).map((part, i) => (MARKER.test(part) ? <span key={`${key}-${i}`} className="http-masked" title="Masked before storage; the fingerprint links equal values">{part}</span> : part));

const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g;

function body(t: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of t.matchAll(JSON_TOKEN)) {
    if (m.index > last) out.push(...masked(t.slice(last, m.index), `${key}-t${n}`));
    const k = `${key}-${n++}`;
    if (m[1]) out.push(<span key={k} className={m[2] ? 'http-key' : 'http-str'}>{masked(m[1], k)}</span>, m[2] ?? '');
    else if (m[3]) out.push(<span key={k} className="http-num">{m[3]}</span>);
    else out.push(<span key={k} className="http-lit">{m[4]}</span>);
    last = m.index + m[0].length;
  }
  if (last < t.length) out.push(...masked(t.slice(last), `${key}-end`));
  return out;
}

export function highlightHttp(text: string): ReactNode {
  const lines = text.split('\n');
  const blank = lines.findIndex((l, i) => i > 0 && l === '');
  const head = blank === -1 ? lines : lines.slice(0, blank);
  const rest = blank === -1 ? '' : lines.slice(blank + 1).join('\n');
  const [start = '', ...headers] = head;
  const status = /^HTTP\S*\s+(\d{3})/.exec(start);
  const code = status ? Number(status[1]) : 0;
  const startNode = status ? (
    <span className={code >= 500 ? 'http-status-bad' : code >= 400 ? 'http-status-warn' : 'http-status-ok'}>{start}</span>
  ) : (
    <>
      <span className="http-method">{start.split(' ')[0]}</span> {masked(start.split(' ').slice(1).join(' '), 'url')}
    </>
  );
  return (
    <>
      {startNode}
      {headers.map((h, i) => {
        const c = h.indexOf(':');
        return (
          <span key={i}>
            {'\n'}
            {c > 0 ? <><span className="http-hname">{h.slice(0, c)}</span>{masked(h.slice(c), `h${i}`)}</> : masked(h, `h${i}`)}
          </span>
        );
      })}
      {rest && <>{'\n\n'}{body(rest, 'b')}</>}
    </>
  );
}

export function HttpView({ exchange, part, className }: { exchange: Exchange; part: 'request' | 'response'; className?: string }) {
  const [raw, setRaw] = useState(false);
  const text = exchangeText(exchange, part, false, !raw);
  return (
    <div className="relative">
      <div className="absolute top-0 right-0 flex overflow-hidden rounded-md border border-line text-[11px]" role="group" aria-label={`${part} view`}>
        {(['Pretty', 'Raw'] as const).map((v) => (
          <button key={v} type="button" aria-pressed={raw === (v === 'Raw')} onClick={() => setRaw(v === 'Raw')} className={cn('px-2 py-0.5', raw === (v === 'Raw') ? 'bg-raised text-ink' : 'text-faint hover:text-ink')}>{v}</button>
        ))}
      </div>
      <pre className={cn('overflow-auto whitespace-pre-wrap break-all pt-6 font-mono text-xs leading-relaxed text-dim', className)}>{raw ? masked(text, 'raw') : highlightHttp(text)}</pre>
    </div>
  );
}
