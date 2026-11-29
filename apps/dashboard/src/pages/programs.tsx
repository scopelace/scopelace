import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, OctagonX, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { StartFrame } from '../components/start-frame';
import { Button, cn, ErrorNote, Panel } from '../components/ui';
import { Figure } from '../components/charts';
import { api, backupApi, bountyApi, moneyList, type Program, type ProgramCard } from '../lib/api';
import { fmtTime } from '../lib/format';
import { readLastProgram, rememberProgram } from '../lib/last-program';

/*
 * Every program on this computer: open one, start a new one, or remove one
 * you no longer need (its traffic, findings, notes and files are deleted;
 * typing the id and your password confirm it).
 */

const expired = (p: Program) => Boolean(p.scope.authorization.expiresAt && new Date().toISOString().slice(0, 10) > p.scope.authorization.expiresAt);

function Row({ p, card }: { p: Program; card?: ProgramCard | undefined }) {
  const qc = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const [confirm, setConfirm] = useState('');
  const remove = useMutation({
    mutationFn: () => backupApi.remove(p.id, confirm),
    onSuccess: () => {
      if (readLastProgram() === p.id) rememberProgram(null);
      qc.setQueryData<Program[]>(['programs'], (old) => old?.filter((x) => x.id !== p.id));
      void qc.invalidateQueries({ queryKey: ['programs'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
  const days = card?.daysLeft ?? null;
  const pct = card && card.endpoints ? Math.round((card.tested / card.endpoints) * 100) : 0;
  const open = `/p/${p.id}/${card?.discovery ? 'discovery' : 'overview'}`;
  return (
    <li className="flex min-w-0 flex-col rounded-xl border border-line bg-panel" aria-label={p.name}>
      <div className="flex items-start gap-2 px-4 pt-3">
        <div className="min-w-0 flex-1">
          <Link to={open} onClick={() => rememberProgram(p.id)} className="block truncate font-medium text-ink hover:text-accent">{p.name}</Link>
          <div className="font-mono text-[11px] text-faint">{p.id}</div>
        </div>
        <div className="flex flex-wrap justify-end gap-1 text-[11px]">
          {card?.discovery && <span className="rounded-full border border-accent/50 px-2 py-0.5 text-accent">Discovery</span>}
          {p.scope.killSwitch && <span className="inline-flex items-center gap-1 rounded-full border border-bad/50 px-2 py-0.5 text-bad"><OctagonX className="h-3 w-3" aria-hidden /> Kill switch</span>}
          {p.scope.authorization.expiresAt && (
            <span className={cn('rounded-full border px-2 py-0.5', expired(p) ? 'border-bad/50 text-bad' : days !== null && days <= 14 ? 'border-warn/50 text-warn' : 'border-line text-dim')} title={`Authorized until ${p.scope.authorization.expiresAt}`}>
              {expired(p) ? 'Authorization expired' : days !== null && days <= 60 ? `${days} day${days === 1 ? '' : 's'} left` : `until ${p.scope.authorization.expiresAt}`}
            </span>
          )}
        </div>
      </div>
      <div className="px-4 pt-3">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-dim">Endpoints tested</span>
          <span className="font-mono text-ink">{card ? `${card.tested} / ${card.endpoints}` : '…'}</span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-raised" role="progressbar" aria-label="Endpoints tested" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-good" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <dl className="grid grid-cols-4 gap-2 px-4 py-3 text-xs">
        {[
          { l: 'To verify', v: card?.unverified ?? 0, tone: card?.unverified ? 'text-warn' : 'text-faint' },
          { l: 'Confirmed', v: card?.confirmed ?? 0, tone: card?.confirmed ? 'text-ink' : 'text-faint' },
          { l: 'Reported, open', v: card?.waiting ?? 0, tone: card?.waiting ? 'text-accent' : 'text-faint' },
          card && Object.keys(card.paid).length
            ? { l: 'Paid', v: moneyList(card.paid), tone: 'text-good' }
            : { l: 'Reported', v: card?.submissions ?? 0, tone: card?.submissions ? 'text-ink' : 'text-faint' },
        ].map((x) => (
          <div key={x.l} className="min-w-0">
            <dt className="text-[11px] text-faint">{x.l}</dt>
            <dd className={cn('truncate font-mono text-base font-semibold', x.tone)}>{x.v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto flex items-center gap-2 border-t border-line px-4 py-2 text-[11px] text-faint">
        <span className="min-w-0 flex-1 truncate">{card?.lastTraffic ? `Traffic ${fmtTime(card.lastTraffic)}` : 'No traffic yet'}</span>
        <Link to={open} onClick={() => rememberProgram(p.id)} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-ink hover:border-accent"><ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open</Link>
        <Button className="px-2 py-1 text-xs" tone={removing ? 'default' : 'danger'} onClick={() => { setRemoving(!removing); setConfirm(''); }} aria-expanded={removing}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden /> {removing ? 'Keep it' : 'Remove'}
        </Button>
      </div>
      {removing && (
        <form className="mx-3 mb-3 rounded-md border border-bad/40 bg-bad/5 p-3" onSubmit={(e) => { e.preventDefault(); remove.mutate(); }}>
          <p className="text-xs text-dim">
            Deletes this program&apos;s traffic, findings, notes and attachments from this computer. It cannot be undone; keep a copy with an <Link className="text-accent hover:underline" to={`/p/${p.id}/settings`}>encrypted backup</Link> first. Your password is asked next.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label={`Type ${p.id} to confirm removal`} placeholder={`Type ${p.id} to confirm`} className="w-64 rounded-md border border-line bg-raised px-2 py-1 text-sm" />
            <Button type="submit" tone="danger" disabled={confirm !== p.id || remove.isPending}>Remove program</Button>
          </div>
          <div className="mt-2"><ErrorNote error={remove.error} /></div>
        </form>
      )}
    </li>
  );
}

export function ProgramsPage() {
  const navigate = useNavigate();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: bountyApi.dashboard });
  const list = programs.data ?? [];
  const cards = new Map((dash.data?.programs ?? []).map((c) => [c.id, c]));
  const b = dash.data?.bounties;
  const last = readLastProgram() ?? list[0]?.id;
  return (
    <StartFrame step={1} hasPrograms={false}>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="eyebrow">Programs</div>
            <h1 className="text-2xl font-semibold">Your programs</h1>
            <p className="mt-1 text-sm text-dim">Each program is one authorization: its scope, traffic, findings and report.</p>
          </div>
          <Button tone="primary" onClick={() => navigate('/new')}><Plus className="h-4 w-4" aria-hidden /> New program or lab</Button>
        </div>
        {b && b.count > 0 && (
          <section aria-label="Reported findings, all programs" className="hud mt-6 flex flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3">
            <Figure label="Reported, all programs" value={String(b.count)} />
            <Figure label="Accepted" value={b.acceptance === null ? '—' : `${Math.round(b.acceptance * 100)}%`} />
            {Object.keys(b.paid).length > 0 && <Figure label="Paid" value={moneyList(b.paid)} tone="good" />}
            {Object.keys(b.pending).length > 0 && <Figure label="Expected" value={moneyList(b.pending)} />}
            {last && <Link to={`/p/${last}/tracking`} className="ml-auto text-sm text-accent hover:underline">Tracking →</Link>}
          </section>
        )}
        {programs.data && list.length === 0 && <Panel className="mt-6"><p className="p-4 text-sm text-dim">No programs yet. <Link to="/new" className="text-accent hover:underline">Set up your first one</Link>.</p></Panel>}
        <ul className="mt-6 grid gap-4 md:grid-cols-2" aria-label="Programs">
          {list.map((p) => <Row key={p.id} p={p} card={cards.get(p.id)} />)}
        </ul>
        <div className="mt-3"><ErrorNote error={programs.error ?? dash.error} /></div>
      </div>
    </StartFrame>
  );
}
