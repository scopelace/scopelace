import { ArrowDown, ArrowRight, KeyRound } from 'lucide-react';
import { useState } from 'react';
import type { Endpoint, EndpointInsight, Identity, TokenFlow } from '../lib/api';
import { EndpointRow, isDone, TestedBar } from './map-parts';
import { cn } from './ui';

/*
 * How tokens travel, as lanes in fixed columns: who hands a token out, the
 * token, and every endpoint it was sent to. Plain layout, no canvas and no
 * crossing lines: a lane reads left to right (top to bottom on a phone).
 * An endpoint that hands out another token links to that token's lane.
 */

export const TOKEN_KIND: Record<string, string> = {
  jwt: 'JWT',
  cookie: 'Cookie',
  token: 'Token',
  basic: 'Basic auth',
  header: 'Header token',
  param: 'Token in the URL',
  field: 'Token in a body field',
  'api-key': 'API key',
};
const kindLabel = (k: string) => TOKEN_KIND[k] ?? k;

const LANES = 6;
const ROWS = 6;

export const laneId = (f: TokenFlow) => `lane-${f.kind}-${f.issuers.join('-') || 'outside'}`.replace(/[^a-zA-Z0-9-]/g, '_');

export function TokenFlows({ flows, byId, insight, identities, selected, onSelect }: {
  flows: TokenFlow[];
  byId: Record<string, Endpoint>;
  insight: Map<string, EndpointInsight>;
  identities: Map<string, Identity>;
  selected: string | null;
  onSelect: (endpointId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const lanes = flows.filter((f) => f.usedBy.some((u) => byId[u.endpointId]));
  if (lanes.length === 0) return null;
  // Which lanes an endpoint hands out, to point "issues another token" at them.
  const issues = new Map<string, TokenFlow[]>();
  for (const f of lanes) for (const i of f.issuers) issues.set(i, [...(issues.get(i) ?? []), f]);
  const shown = all ? lanes : lanes.slice(0, LANES);
  const ep = (id: string) => byId[id];

  return (
    <section aria-label="How tokens flow" className="mb-5">
      <header className="mb-2 flex flex-wrap items-baseline gap-2">
        <KeyRound className="h-4 w-4 self-center text-accent" aria-hidden />
        <h2 className="text-sm font-semibold text-ink">How tokens flow</h2>
        <span className="text-xs text-dim">Who hands a token out, the token, and where it was sent. Tokens are masked; the fingerprint follows the same token across requests.</span>
      </header>
      <div className="mb-1 hidden grid-cols-[minmax(0,15rem)_1.5rem_minmax(0,12rem)_1.5rem_minmax(0,1fr)] gap-2 px-3 text-[11px] uppercase tracking-wide text-faint lg:grid">
        <span>Issued by</span><span /><span>Token</span><span /><span>Sent to</span>
      </div>
      <ol className="space-y-2">
        {shown.map((f) => {
          const id = laneId(f);
          const used = f.usedBy.filter((u) => ep(u.endpointId));
          const expanded = open.has(id);
          const rows = expanded ? used : used.slice(0, ROWS);
          const done = used.filter((u) => isDone(insight.get(u.endpointId))).length;
          const arrow = (
            <span className="flex items-center justify-center text-faint" aria-hidden>
              <ArrowDown className="h-4 w-4 lg:hidden" /><ArrowRight className="hidden h-4 w-4 lg:block" />
            </span>
          );
          return (
            <li key={id} id={id} aria-label={`${kindLabel(f.kind)} ${f.issuers.length ? `from ${f.issuers.map((i) => (ep(i) ? `${ep(i)!.method} ${ep(i)!.pathTemplate}` : i)).join(', ')}` : 'from outside the capture'}`} className="grid min-w-0 scroll-mt-4 items-start gap-2 rounded-xl border border-line bg-panel px-3 py-2.5 lg:grid-cols-[minmax(0,15rem)_1.5rem_minmax(0,12rem)_1.5rem_minmax(0,1fr)]">
              <div className="min-w-0">
                <span className="mb-1 block text-[11px] text-faint lg:hidden">Issued by</span>
                {f.issuers.length === 0 ? (
                  <p className="rounded-md border border-dashed border-line px-2 py-1.5 text-xs text-dim">Not handed out in this capture: a pasted session or an API key.</p>
                ) : (
                  <ul className="space-y-0.5">
                    {f.issuers.map((i) => (
                      <li key={i}>
                        {ep(i) ? (
                          <EndpointRow method={ep(i)!.method} path={ep(i)!.pathTemplate} full={ep(i)!.pathTemplate} insight={insight.get(i)} identities={identities} selected={selected === i} onSelect={() => onSelect(i)} />
                        ) : <span className="px-2 font-mono text-xs text-faint">{i}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {arrow}
              <div className="min-w-0 rounded-lg border border-accent/40 bg-accent/5 px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink"><KeyRound className="h-3.5 w-3.5 text-accent" aria-hidden />{kindLabel(f.kind)}</div>
                <div className="mt-0.5 text-[11px] text-dim">{f.tokens} token{f.tokens === 1 ? '' : 's'} seen · sent to {used.length} endpoint{used.length === 1 ? '' : 's'}</div>
                {(f.users?.length ?? 0) > 0 && (
                  <ul aria-label="Test users" className="mt-1 flex flex-wrap gap-1">
                    {f.users!.map((u) => {
                      const color = [...identities.values()].find((i) => i.label === u)?.color;
                      return <li key={u} className="inline-flex items-center gap-1 rounded-full border border-line px-1.5 text-[10px] text-ink"><span className="h-1.5 w-1.5 rounded-full" style={{ background: color ?? 'var(--color-dim)' }} aria-hidden />{u}</li>;
                    })}
                  </ul>
                )}
                <div className="mt-0.5 truncate font-mono text-[10px] text-faint" title={`Fingerprints of the masked tokens: ${f.fingerprints.join(', ')}${f.tokens > f.fingerprints.length ? '…' : ''}`}>
                  {f.fingerprints.slice(0, 2).join(' · ')}{f.tokens > 2 ? ' …' : ''}
                </div>
              </div>
              {arrow}
              <div className="min-w-0">
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-[11px] text-faint lg:hidden">Sent to</span>
                  <TestedBar className="ml-auto" done={done} total={used.length} />
                </div>
                <ul className="space-y-0.5">
                  {rows.map((u) => {
                    const e = ep(u.endpointId)!;
                    const next = (issues.get(u.endpointId) ?? []).filter((x) => x !== f);
                    return (
                      <li key={u.endpointId} className="flex min-w-0 flex-wrap items-center gap-1">
                        {/* The path keeps its room; a badge that no longer fits goes below instead of hiding it. */}
                        <div className="min-w-[16rem] max-w-full flex-1">
                          <EndpointRow method={e.method} path={e.pathTemplate} full={e.pathTemplate} hits={u.requests} insight={insight.get(u.endpointId)} identities={identities} selected={selected === u.endpointId} onSelect={() => onSelect(u.endpointId)} />
                        </div>
                        {next.slice(0, 1).map((x) => (
                          <a key={laneId(x)} href={`#${laneId(x)}`} className="shrink-0 rounded border border-accent/50 px-1.5 text-[10px] text-accent hover:bg-accent/10" title="This endpoint hands out another token: go to its lane">
                            issues {kindLabel(x.kind)} ↓
                          </a>
                        ))}
                      </li>
                    );
                  })}
                </ul>
                {used.length > ROWS && (
                  <button type="button" onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; })} className="mt-1 px-2 text-[11px] text-accent hover:underline">
                    {expanded ? 'Show fewer' : `Show ${used.length - ROWS} more`}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {lanes.length > LANES && (
        <button type="button" onClick={() => setAll(!all)} className={cn('mt-2 text-xs text-accent hover:underline')}>
          {all ? 'Show fewer tokens' : `Show ${lanes.length - LANES} more token${lanes.length - LANES === 1 ? '' : 's'}`}
        </button>
      )}
    </section>
  );
}
