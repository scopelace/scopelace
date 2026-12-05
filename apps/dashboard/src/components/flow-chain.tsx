import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { EndpointRef, Flow } from '../lib/api';
import { fmtClock } from '../lib/format';
import { isStaticPath } from '../lib/static-path';
import { cn, Method } from './ui';
import { readablePath } from '../lib/readable-path';

type Step = Flow['steps'][number];
type Item = { kind: 'step'; step: Step; at: number } | { kind: 'gap'; hidden: number };
const AROUND = 2;
const EDGE = 5;

/**
 * One credential's journey: the endpoints it was issued by and sent to, in
 * time order. Static files are left out and repeats merged unless asked for;
 * on an endpoint's page the steps around it are shown and the rest folded.
 */
/** Flows that walked the same endpoints in the same order (two cookies of one session), shown once. */
export function sameSteps(flows: Flow[]): { flow: Flow; also: Flow[] }[] {
  const out = new Map<string, { flow: Flow; also: Flow[] }>();
  for (const f of flows) {
    const key = f.steps.map((s) => `${s.endpointId}x${s.count}`).join(' ');
    const seen = out.get(key);
    if (seen) seen.also.push(f);
    else out.set(key, { flow: f, also: [] });
  }
  return [...out.values()];
}

export function FlowChain({ flow, endpoints, programId, current, action, also = [] }: { flow: Flow; endpoints: Record<string, EndpointRef>; programId: string; current?: string; action?: ReactNode; also?: Flow[] }) {
  const [withStatic, setWithStatic] = useState(false);
  const [whole, setWhole] = useState(false);
  const { steps, staticCount } = useMemo(() => {
    let staticCount = 0;
    const out: Step[] = [];
    for (const s of flow.steps) {
      if (!withStatic && isStaticPath(endpoints[s.endpointId])) { staticCount++; continue; }
      const last = out[out.length - 1];
      if (last && last.endpointId === s.endpointId) out[out.length - 1] = { ...last, count: last.count + s.count };
      else out.push(s);
    }
    return { steps: out, staticCount };
  }, [flow.steps, endpoints, withStatic]);

  const items = useMemo<Item[]>(() => {
    const all = steps.map((step, at) => ({ kind: 'step' as const, step, at }));
    if (whole || steps.length <= EDGE * 2 + 2) return all;
    const keep = new Set<number>();
    const marks = current ? steps.flatMap((s, i) => (s.endpointId === current ? [i] : [])) : [];
    if (marks.length) for (const m of marks) for (let i = m - AROUND; i <= m + AROUND; i++) keep.add(i);
    else for (let i = 0; i < EDGE; i++) { keep.add(i); keep.add(steps.length - 1 - i); }
    const out: Item[] = [];
    let gap = 0;
    for (const it of all) {
      if (keep.has(it.at)) {
        if (gap) out.push({ kind: 'gap', hidden: gap });
        gap = 0;
        out.push(it);
      } else gap++;
    }
    if (gap) out.push({ kind: 'gap', hidden: gap });
    return out;
  }, [steps, whole, current]);
  const folded = items.some((i) => i.kind === 'gap');

  return (
    <div className="rounded-lg border border-line bg-raised p-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dim">
        <span className="rounded border border-warn/40 bg-warn/10 px-1 font-mono text-warn">{flow.kind} {flow.fingerprint}</span>
        {also.map((f) => <span key={f.fingerprint} className="rounded border border-warn/40 bg-warn/10 px-1 font-mono text-warn">{f.kind} {f.fingerprint}</span>)}
        {also.length > 0 && <span className="text-faint">same steps</span>}
        <span>{flow.steps.length} steps · from {fmtClock(flow.steps[0]!.at)}</span>
        {current && <span className="text-faint">this endpoint is highlighted</span>}
        <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {(staticCount > 0 || withStatic) && (
            <button type="button" aria-pressed={withStatic} onClick={() => setWithStatic(!withStatic)} className="whitespace-nowrap text-accent hover:underline">
              {withStatic ? 'Hide static files' : `Show ${staticCount} static file step${staticCount === 1 ? '' : 's'}`}
            </button>
          )}
          {(folded || whole) && (
            <button type="button" aria-pressed={whole} onClick={() => setWhole(!whole)} className="whitespace-nowrap text-accent hover:underline">
              {whole ? 'Fold the flow' : `Show all ${steps.length} steps`}
            </button>
          )}
          {action}
        </span>
      </div>
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-2" aria-label={`Flow of ${flow.kind} ${flow.fingerprint}`}>
        {items.map((it, i) => {
          if (it.kind === 'gap') {
            return (
              <li key={`gap-${i}`} className="flex items-center gap-1.5">
                {i > 0 && <ArrowRight className="h-3 w-3 text-faint" aria-hidden />}
                <button type="button" onClick={() => setWhole(true)} className="rounded-md border border-dashed border-line px-2 py-1 text-[11px] text-faint hover:border-accent hover:text-accent">
                  {it.hidden} step{it.hidden === 1 ? '' : 's'}
                </button>
              </li>
            );
          }
          const s = it.step;
          const e = endpoints[s.endpointId];
          const here = s.endpointId === current;
          return (
            <li key={`${s.endpointId}-${it.at}`} className="flex items-center gap-1.5">
              {i > 0 && <ArrowRight className="h-3 w-3 text-faint" aria-hidden />}
              <Link
                to={`/p/${programId}/endpoints/${s.endpointId}`}
                aria-current={here ? 'page' : undefined}
                className={cn('flex items-center gap-1.5 rounded-md border px-1.5 py-0.5', here ? 'border-accent bg-accent/10 shadow-[0_0_18px_-6px_var(--color-accent)]' : 'border-line bg-panel hover:border-accent')}
              >
                <span className="font-mono text-[10px] text-faint">{it.at + 1}</span>
                {e && <Method m={e.method} />}
                <span className={cn('font-mono text-xs', here ? 'text-ink' : 'text-dim')}>{e ? readablePath(e.pathTemplate) : s.endpointId}</span>
                {s.count > 1 && <span className="text-[10px] text-dim">×{s.count}</span>}
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Every flow through an endpoint as one row each: the credential, when it
 * started, how many steps and endpoints, and where this endpoint sits. A row
 * opens its chain below it, so a page with many flows stays short.
 */
export function FlowTable({ flows, endpoints, programId, current }: { flows: Flow[]; endpoints: Record<string, EndpointRef>; programId: string; current: string }) {
  const [open, setOpen] = useState<string | null>(flows.length === 1 ? flows[0]!.fingerprint : null);
  if (!flows.length) return <p className="text-sm text-dim">No credential was seen moving through this endpoint.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-xs" aria-label="Flows through this endpoint">
        <thead className="bg-raised text-left text-[10px] uppercase tracking-[0.1em] text-faint">
          <tr><th className="px-3 py-2 font-medium">Credential</th><th className="px-3 py-2 font-medium">Started</th><th className="px-3 py-2 font-medium">First step</th><th className="px-3 py-2 text-right font-medium">Steps</th><th className="px-3 py-2 text-right font-medium">Endpoints</th><th className="px-3 py-2 font-medium">This endpoint</th><th className="px-3 py-2" /></tr>
        </thead>
        <tbody>
          {flows.map((f) => {
            const real = f.steps.filter((s) => !isStaticPath(endpoints[s.endpointId]));
            const distinct = new Set(real.map((s) => s.endpointId)).size;
            const at = real.flatMap((s, i) => (s.endpointId === current ? [i + 1] : []));
            const first = endpoints[real[0]?.endpointId ?? f.steps[0]!.endpointId];
            const isOpen = open === f.fingerprint;
            return [
              <tr key={f.fingerprint} className={cn('border-t border-line', isOpen && 'bg-raised')}>
                <td className="px-3 py-1.5"><span className="rounded border border-warn/40 bg-warn/10 px-1 font-mono text-warn">{f.kind} {f.fingerprint}</span></td>
                <td className="whitespace-nowrap px-3 py-1.5 text-dim">{fmtClock(f.steps[0]!.at)}</td>
                <td className="max-w-[16rem] px-3 py-1.5">{first && <span className="flex min-w-0 items-center gap-1.5"><Method m={first.method} /><span className="truncate font-mono text-dim">{readablePath(first.pathTemplate)}</span></span>}</td>
                <td className="px-3 py-1.5 text-right font-mono">{real.length}</td>
                <td className="px-3 py-1.5 text-right font-mono">{distinct}</td>
                <td className="px-3 py-1.5 text-dim">{at.length ? `step ${at.slice(0, 3).join(', ')}${at.length > 3 ? '…' : ''} of ${real.length}` : 'static only'}</td>
                <td className="px-3 py-1.5 text-right">
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.fingerprint)} className="text-accent hover:underline">{isOpen ? 'Hide' : 'Show'} steps</button>
                </td>
              </tr>,
              isOpen && (
                <tr key={`${f.fingerprint}-steps`} className="border-t border-line">
                  <td colSpan={7} className="p-2"><FlowChain flow={f} endpoints={endpoints} programId={programId} current={current} /></td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
