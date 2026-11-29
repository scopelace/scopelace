import { ExternalLink, Rows3, X } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import { useMapFocus } from '../lib/map-focus';
import { ReasonChip, useQaMode } from './reason-chip';
import { useGraphInsight } from './graph/insight';
import { cn, Method, PageHeader } from './ui';

/*
 * One Map, shown by resource as cards or as a folding list ("Show as"), and
 * the relationships between endpoints as the next tab (the page header's
 * tabs). The focused endpoint and the shared filter stay when you switch.
 */

export const LENSES = [
  { to: 'map', label: 'Endpoints by resource', text: 'The API grouped by resource: each endpoint with its requests, links and test state, the ones to look at first on top.' },
  { to: 'relations', label: 'Tokens & IDs', text: 'How endpoints connect: who issues a token, who shares an ID, the path between two endpoints.' },
  { to: 'surface', label: 'Endpoints by resource', text: 'Every host and path as a folding list, seen or only documented, with how much of each folder is tested.' },
  { to: 'flow', label: 'Endpoints by resource', text: 'One host as a flow, left to right: its resources and their endpoints, the ones not tested yet drawn bright with their score.' },
] as const;

/** How the map is shown: the same endpoints three ways. */
const LAYOUTS = [
  { id: 'map', label: 'Cards' },
  { id: 'flow', label: 'Flow' },
  { id: 'surface', label: 'Folder list' },
] as const;

export function MapHeader({ lens }: { lens: (typeof LENSES)[number]['to'] }) {
  const { programId = '' } = useParams();
  const { search } = useLocation();
  const current = LENSES.find((l) => l.to === lens) ?? LENSES[0];
  // Keep the focused endpoint (and any other address options) when switching.
  const keep = (() => {
    const p = new URLSearchParams(search);
    p.delete('view');
    const q = p.toString();
    return q ? `?${q}` : '';
  })();
  return (
    <>
      <PageHeader title={current.label} help={lens === 'map' || lens === 'flow' ? 'api-map' : lens} subtitle={current.text} />
      {lens !== 'relations' && (
        <nav aria-label="Map layout" className="mb-4 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 text-faint">Show as</span>
          {LAYOUTS.map((l) => (
            <Link
              key={l.id}
              to={`/p/${programId}/${l.id}${keep}`}
              aria-current={lens === l.id ? 'page' : undefined}
              className={cn('rounded-md border px-3 py-1', lens === l.id ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}
            >
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}

/** The focused endpoint, the same in every lens: what it is, what is known, where to go next. */
export function FocusPanel({ programId }: { programId: string }) {
  const [focus, setFocus] = useMapFocus();
  const qa = useQaMode();
  const g = useGraphInsight(programId);
  const e = focus ? g.byId.get(focus) : undefined;
  if (!focus || !e) return null;
  return (
    <section aria-label="Focused endpoint" className="space-y-2 p-2 text-sm">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="eyebrow !text-[10px]">Focused</div>
          <div className="flex items-center gap-1.5"><Method m={e.method} /><span className="truncate font-mono text-sm">{e.pathTemplate}</span></div>
          <div className="text-xs text-faint">{e.host}</div>
        </div>
        <button type="button" onClick={() => setFocus(null)} aria-label="Clear focus" className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-raised hover:text-ink"><X className="h-4 w-4" /></button>
      </div>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-0.5 text-xs">
        <dt className="text-dim">Requests</dt><dd>{e.hitCount}</dd>
        <dt className="text-dim">Findings</dt><dd>{e.confirmed} confirmed, {e.unverified} to verify</dd>
        <dt className="text-dim">Test state</dt><dd>{e.review}{e.reviewedBy && e.review !== 'untested' ? ` by ${e.reviewedBy}` : ''}{e.claimedBy ? ` · ${e.claimedBy} is testing` : ''}</dd>
        <dt className="text-dim">Leads</dt><dd>{e.leads ? <Link to={`/p/${programId}/leads?q=${encodeURIComponent(e.pathTemplate)}`} className="text-accent hover:underline">{e.leads} open</Link> : 'none'}</dd>
        <dt className="text-dim">Seen as</dt><dd>{e.roles.length ? e.roles.map((r) => g.identities.get(r.id)?.label ?? r.id).join(', ') : 'no named user'}</dd>
      </dl>
      {e.reasons.length > 0 && <div className="flex flex-wrap gap-1">{e.reasons.slice(0, 4).map((r) => <ReasonChip key={r} reason={r} qa={qa} />)}</div>}
      <div className="flex flex-wrap gap-2 pt-1">
        <Link to={`/p/${programId}/endpoints/${e.id}`} className="flex items-center gap-1 rounded-md border border-accent/60 bg-accent/10 px-2 py-1 text-xs text-ink hover:bg-accent/20"><ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open endpoint</Link>
        <Link to={`/p/${programId}/traffic?endpointId=${e.id}`} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-dim hover:text-ink"><Rows3 className="h-3.5 w-3.5" aria-hidden /> Its requests</Link>
      </div>
    </section>
  );
}
