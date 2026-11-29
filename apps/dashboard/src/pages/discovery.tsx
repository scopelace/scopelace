import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, EyeOff, History, Plus, Radio } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Heartbeat } from '../components/heartbeat';
import { Button, cn, Empty, ErrorNote, PageHeader } from '../components/ui';
import { api, caidoApi, type Program, type ScopeRule, type ScopeSuggestion } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Discovery: browse the target with your proxy before the scope is decided.
 * Traffic to hosts outside the scope is refused as always (nothing about it
 * is stored but the host name and a count), and this page lists those hosts
 * live, grouped by domain. Add the ones the program covers, ignore the rest;
 * from then on their traffic is kept. With Caido, the traffic you browsed
 * before can be read again from Caido's history.
 */

type Change = { kind: 'add' | 'ignore'; host: string };

const ruleFor = (c: Change, today: string): ScopeRule =>
  c.kind === 'add'
    ? { kind: 'include', host: c.host, schemes: ['https', 'http'], note: `Added in Discovery on ${today}` }
    : { kind: 'exclude', host: c.host, note: `Ignored in Discovery on ${today}` };

export function DiscoveryPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const program = programs.data?.find((p) => p.id === programId);
  // Live: what the proxy sync refuses shows up within seconds.
  const list = useQuery({ queryKey: ['program', programId, 'scope-suggestions'], queryFn: () => api.scopeSuggestions(programId), refetchInterval: 5000 });
  const caido = useQuery({ queryKey: ['caido', 'status'], queryFn: caidoApi.status, staleTime: 30_000 });
  const caidoState = useQuery({ queryKey: ['program', programId, 'caido'], queryFn: () => caidoApi.state(programId), refetchInterval: 10_000 });
  const [thirdParty, setThirdParty] = useState(false);
  const [confirm, setConfirm] = useState<Change | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['programs'] });
    void qc.invalidateQueries({ queryKey: ['program', programId] });
  };
  const change = useMutation({
    mutationFn: (c: Change) => {
      const scope = program!.scope;
      const rules = [...scope.rules.filter((r) => !(r.host.toLowerCase() === c.host && !r.paths && !r.ports)), ruleFor(c, new Date().toISOString().slice(0, 10))];
      return api.updateScope(programId, { ...scope, rules });
    },
    onSuccess: (_r, c) => {
      setConfirm(null);
      if (c.kind === 'add') setAdded((a) => [...a, c.host]);
      invalidate();
    },
  });
  const setDiscovery = useMutation({
    mutationFn: (on: boolean) => api.updateScope(programId, { ...program!.scope, discovery: on }),
    onSuccess: invalidate,
  });
  const watch = useMutation({ mutationFn: () => caidoApi.watch(programId, true), onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'caido'] }) });
  const rewind = useMutation({ mutationFn: () => caidoApi.rewind(programId), onSuccess: () => { setAdded([]); invalidate(); } });

  const groups = useMemo(() => {
    const m = new Map<string, { domain: string; hosts: ScopeSuggestion[]; total: number; thirdParty: boolean }>();
    for (const h of list.data ?? []) {
      if (h.thirdParty && !thirdParty) continue;
      const g = m.get(h.domain) ?? { domain: h.domain, hosts: [], total: 0, thirdParty: true };
      g.hosts.push(h);
      g.total += h.refused;
      g.thirdParty &&= h.thirdParty;
      m.set(h.domain, g);
    }
    return [...m.values()].sort((a, b) => Number(a.thirdParty) - Number(b.thirdParty) || b.total - a.total);
  }, [list.data, thirdParty]);
  const hiddenThird = (list.data ?? []).filter((h) => h.thirdParty).length;

  if (!program) return null;
  const scope = program.scope;
  const includes = scope.rules.filter((r) => r.kind === 'include');
  const caidoOn = caido.data?.tokenSet && caido.data.reachable;
  const live = caidoState.data?.watch;

  return (
    <div>
      <PageHeader
        title="Discovery"
        help="discovery"
        subtitle="Browse the target with your proxy. Hosts outside the scope show up here by name only, with how often they were seen; their traffic is not stored. Add the ones the program covers."
        action={
          scope.discovery ? (
            <Button onClick={() => setDiscovery.mutate(false)} disabled={!includes.length || setDiscovery.isPending} title={includes.length ? 'The scope is decided: Overview opens on your work again' : 'Add at least one host first'}>
              <Check className="h-4 w-4" aria-hidden /> Finish discovery
            </Button>
          ) : (
            <Button onClick={() => setDiscovery.mutate(true)} disabled={setDiscovery.isPending} title="Mark the scope as still being decided">Back to discovery</Button>
          )
        }
      />

      <section aria-label="Discovery status" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-panel px-3 py-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className={cn('h-2 w-2 rounded-full', includes.length ? 'bg-good' : 'bg-warn')} aria-hidden />
          {includes.length ? <span><span className="font-mono text-ink">{includes.length}</span> host{includes.length === 1 ? '' : 's'} in scope: their traffic is kept</span> : <span className="text-ink">Nothing in scope yet: no traffic is stored</span>}
        </span>
        <span className="inline-flex items-center gap-1.5 text-dim">
          <Radio className={cn('h-3.5 w-3.5', live ? 'text-good' : 'text-faint')} aria-hidden />
          {!caido.data ? 'Caido…' : !caidoOn ? <>Caido not connected · <Link to={`/p/${programId}/settings`} className="text-accent hover:underline">connect</Link></> : live ? 'Caido live sync on' : <>Caido connected, live sync off · <button type="button" onClick={() => watch.mutate()} className="text-accent hover:underline">turn on</button></>}
        </span>
        <span className="text-faint">Burp (ScopeLace extension) and ZAP sync feed this list too; so do imports and tool results.</span>
      </section>

      <Heartbeat programId={programId} className="mb-4" />
      {added.length > 0 && caidoOn && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-good/40 bg-good/10 px-3 py-2.5 text-sm" role="status">
          <span className="min-w-0 flex-1">Added {added.join(', ')}. What you already browsed there is still in Caido&apos;s history.</span>
          <Button tone="primary" disabled={rewind.isPending} onClick={() => rewind.mutate()}><History className="h-4 w-4" aria-hidden /> {rewind.isPending ? 'Reading Caido…' : 'Pull earlier traffic from Caido'}</Button>
        </div>
      )}
      {rewind.data && <p className="mb-3 text-xs text-good" role="status">Read {rewind.data.fetched} requests from Caido; {rewind.data.summary?.kept ?? 0} new ones kept.</p>}
      <ErrorNote error={rewind.error ?? change.error ?? setDiscovery.error ?? watch.error} />

      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-dim">
        <span><span className="font-mono text-ink">{(list.data ?? []).length - hiddenThird}</span> hosts seen outside the scope</span>
        {hiddenThird > 0 && (
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={thirdParty} onChange={(e) => setThirdParty(e.target.checked)} />
            Show {hiddenThird} third-party host{hiddenThird === 1 ? '' : 's'} (analytics, CDNs, fonts, payment…)
          </label>
        )}
      </div>

      {list.data && groups.length === 0 ? (
        <Empty title="Nothing seen yet">
          Turn on your proxy&apos;s sync (Caido live sync, the Burp extension or ZAP) and browse the target. Hosts appear here as soon as the sync sees them.
        </Empty>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <DomainCard key={g.domain} group={g} program={program} confirm={confirm} setConfirm={setConfirm} busy={change.isPending} apply={(c) => change.mutate(c)} />
          ))}
        </div>
      )}
    </div>
  );
}

function DomainCard({ group, program, confirm, setConfirm, busy, apply }: {
  group: { domain: string; hosts: ScopeSuggestion[]; total: number; thirdParty: boolean };
  program: Program;
  confirm: Change | null;
  setConfirm: (c: Change | null) => void;
  busy: boolean;
  apply: (c: Change) => void;
}) {
  const wildcard = `*.${group.domain}`;
  const covered = program.scope.rules.some((r) => r.kind === 'include' && r.host === wildcard);
  const actions = (host: string, label: string) =>
    confirm?.host === host ? (
      <span className="inline-flex flex-wrap items-center justify-end gap-1.5 text-[11px]" role="group" aria-label={`Confirm ${confirm.kind} ${host}`}>
        <span className="text-dim">{confirm.kind === 'add' ? 'The program covers it?' : 'Ignore it from now on?'}</span>
        <Button tone={confirm.kind === 'add' ? 'primary' : 'default'} className="px-2 py-0.5 text-[11px]" disabled={busy} onClick={() => apply(confirm)}>{confirm.kind === 'add' ? 'Yes, add' : 'Ignore'}</Button>
        <Button className="px-2 py-0.5 text-[11px]" onClick={() => setConfirm(null)}>Cancel</Button>
      </span>
    ) : (
      <span className="inline-flex items-center gap-1.5">
        <button type="button" onClick={() => setConfirm({ kind: 'add', host })} aria-label={`Add ${host} to scope`} className="inline-flex items-center gap-1 rounded border border-accent/50 px-2 py-0.5 text-[11px] text-accent hover:bg-accent/10"><Plus className="h-3 w-3" aria-hidden /> {label}</button>
        <button type="button" onClick={() => setConfirm({ kind: 'ignore', host })} aria-label={`Ignore ${host}`} title="Adds an exclusion: never listed or stored" className="rounded p-1 text-faint hover:text-ink"><EyeOff className="h-3.5 w-3.5" aria-hidden /></button>
      </span>
    );
  return (
    <section aria-label={group.domain} className={cn('overflow-hidden rounded-xl border border-line bg-panel', group.thirdParty && 'opacity-80')}>
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-raised/50 px-3 py-2">
        <span className="font-mono text-sm font-medium text-ink">{group.domain}</span>
        {group.thirdParty && <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-faint">third party</span>}
        <span className="text-xs text-dim">{group.hosts.length} host{group.hosts.length === 1 ? '' : 's'} · <span className="font-mono">{group.total}</span> request{group.total === 1 ? '' : 's'} seen</span>
        <span className="ml-auto">{!covered && group.hosts.length > 1 && actions(wildcard, `Add ${wildcard}`)}</span>
      </header>
      <ul className="divide-y divide-line">
        {group.hosts.map((h) => (
          <li key={h.host} className="flex flex-wrap items-center gap-3 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{h.host}</span>
            <span className="w-16 text-right font-mono text-xs text-dim" title="Requests seen and refused">{h.refused}</span>
            <span className="hidden w-32 truncate text-[11px] text-faint sm:block" title={h.sources.join(', ')}>{h.sources.join(', ')}</span>
            <span className="hidden w-36 text-[11px] text-faint md:block">{fmtTime(h.lastSeen)}</span>
            <span className="w-auto text-right">{actions(h.host, 'Add')}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
