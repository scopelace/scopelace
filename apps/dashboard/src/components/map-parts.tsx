import type { EndpointInsight, Identity } from '../lib/api';
import { GlanceView, glanceFor } from './graph/insight';
import { cn, Method } from './ui';
import { readablePath } from '../lib/readable-path';

/*
 * The pieces the Map's card and list views share: one readable row per
 * endpoint and a "tested" bar per group. Plain page layout, no canvas, so
 * nothing zooms, jumps or shrinks when the window changes size.
 */

/** Tested or skipped: done for coverage. */
export const isDone = (i: EndpointInsight | undefined) => i?.review === 'tested' || i?.review === 'skip';

export function TestedBar({ done, total, className, compact }: { done: number; total: number; className?: string | undefined; compact?: boolean }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className={cn('flex shrink-0 items-center gap-2 text-[11px] text-dim', className)} title={`${done} of ${total} tested or skipped`}>
      <span className={cn('h-1.5 overflow-hidden rounded-full bg-raised', compact ? 'w-10' : 'w-16')} aria-hidden>
        <span className={cn('block h-full rounded-full', pct === 100 ? 'bg-good' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </span>
      {compact
        ? <span className="whitespace-nowrap font-mono text-[10px]">{done}/{total}</span>
        : <span className="hidden whitespace-nowrap font-mono sm:inline">{done} of {total} tested</span>}
    </span>
  );
}

export function EndpointRow({ method, path, full, hits, links, insight, identities, selected, faded, note, onSelect }: {
  method: string;
  path: string;
  full: string;
  hits?: number | undefined;
  links?: number | undefined;
  insight?: EndpointInsight | undefined;
  identities: Map<string, Identity>;
  selected?: boolean;
  faded?: boolean;
  note?: string | undefined;
  onSelect?: (() => void) | undefined;
}) {
  const body = (
    <>
      <Method m={method} />
      <span className={cn('min-w-0 flex-1 truncate font-mono text-xs', faded ? 'text-faint' : 'text-ink')} title={`${method} ${full}`}>{readablePath(path)}</span>
      {note && <span className="hidden shrink-0 text-[10px] text-faint sm:inline">{note}</span>}
      {links ? <span className="shrink-0 font-mono text-[10px] text-dim" title={`${links} link${links === 1 ? '' : 's'} to other endpoints`}>{links}↔</span> : null}
      {hits !== undefined && <span className="hidden w-10 shrink-0 text-right font-mono text-[10px] text-faint sm:inline" title={`${hits} requests`}>{hits}</span>}
      <GlanceView glance={glanceFor(insight, identities)} />
    </>
  );
  const cls = cn('flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left', selected ? 'bg-accent/10 ring-1 ring-accent/50' : onSelect && 'hover:bg-raised');
  return onSelect ? (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={cls}>{body}</button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
