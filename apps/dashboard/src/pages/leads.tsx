import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, Code2, Globe, KeyRound, Lock, Radio, Route, Server, SlidersHorizontal, Cloud } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, PageHeader } from '../components/ui';
import { type Lead, type LeadKind, type LeadStatus, leadsApi } from '../lib/api';
import { fmtTime } from '../lib/format';

export const KIND: Record<LeadKind, { label: string; icon: typeof Globe; color: string }> = {
  host: { label: 'Hosts', icon: Globe, color: 'var(--color-steel)' },
  service: { label: 'Services', icon: Server, color: 'var(--color-info)' },
  tls: { label: 'TLS', icon: Lock, color: 'var(--color-warn)' },
  parameter: { label: 'Parameters', icon: SlidersHorizontal, color: 'var(--color-accent)' },
  route: { label: 'GraphQL', icon: Route, color: 'var(--color-violet)' },
  code: { label: 'Code', icon: Code2, color: 'var(--color-rose)' },
  secret: { label: 'Secrets', icon: KeyRound, color: 'var(--color-bad)' },
  callback: { label: 'Callbacks', icon: Radio, color: 'var(--color-warn)' },
  cloud: { label: 'Cloud accounts', icon: Cloud, color: 'var(--color-info)' },
};

const SEV_TONE: Record<Lead['severity'], string> = {
  info: 'border-line text-dim',
  low: 'border-accent/40 text-accent',
  medium: 'border-warn/50 text-warn',
  high: 'border-bad/50 text-bad',
  critical: 'border-bad bg-bad/15 text-bad font-semibold',
};

const STATUS_FILTERS: { id: string; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'reviewing', label: 'Reviewing' },
  { id: 'done', label: 'Done' },
  { id: 'dismissed', label: 'Dismissed' },
  { id: '', label: 'All' },
];

function LeadRow({ lead, programId }: { lead: Lead; programId: string }) {
  const qc = useQueryClient();
  const [note, setNote] = useState(lead.note ?? '');
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: (body: { status?: LeadStatus; note?: string | null }) => leadsApi.update(programId, lead.id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
  });
  // A kind this page does not know yet still shows, as a plain lead.
  const k = KIND[lead.kind] ?? { label: lead.kind, icon: CircleDot, color: 'var(--color-dim)' };
  const Icon = k.icon;
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-4.5 w-4.5 shrink-0" style={{ color: k.color }} aria-label={k.label} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded border px-1.5 py-px font-mono text-[10px] uppercase', SEV_TONE[lead.severity])}>{lead.severity}</span>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-left text-sm font-medium text-ink hover:text-accent">
              {lead.title}
            </button>
            {lead.status !== 'open' && <span className="rounded-full border border-line px-2 text-[11px] text-dim">{lead.status}</span>}
          </div>
          <div className="mt-0.5 truncate font-mono text-xs text-dim">{lead.location}</div>
          <div className="mt-0.5 text-[11px] text-faint">
            {lead.source ? `${lead.source} via ${lead.tool}` : lead.tool} · {fmtTime(lead.createdAt)}
            {lead.seen > 1 && ` · seen in ${lead.seen} imports`}
          </div>
          {open && (
            <div className="mt-2 space-y-2 text-sm">
              {lead.detail && <p className="text-dim">{lead.detail}</p>}
              {lead.evidence.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Evidence">
                  {lead.evidence.map((e) => (
                    <li key={e} className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-dim">{e}</li>
                  ))}
                </ul>
              )}
              <label className="block">
                <span className="text-xs text-dim">Note</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => save.mutate({ status: 'reviewing', note: note || null })} disabled={save.isPending}>Reviewing</Button>
                <Button tone="primary" onClick={() => save.mutate({ status: 'done', note: note || null })} disabled={save.isPending}>Done</Button>
                <Button onClick={() => save.mutate({ status: 'dismissed', note: note || null })} disabled={save.isPending}>Dismiss</Button>
                {lead.status !== 'open' && <Button onClick={() => save.mutate({ status: 'open' })} disabled={save.isPending}>Reopen</Button>}
              </div>
              <ErrorNote error={save.error} />
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

export function LeadsPage() {
  const { programId = '' } = useParams();
  const [kind, setKind] = useState<LeadKind | ''>('');
  const [status, setStatus] = useState('open');
  const list = useQuery({ queryKey: ['program', programId, 'leads', kind, status], queryFn: () => leadsApi.list(programId, { kind, status }) });
  const counts = list.data?.counts;

  return (
    <div>
      <PageHeader
        eyebrow="Analyse"
        title="Leads"
        help="leads"
        subtitle="Everything tools reported that is not an HTTP exchange: hosts, open services, TLS issues, hidden parameters, GraphQL operations, code findings and secrets. A lead is a place to look, not a finding. Mark each one done or dismissed so nothing is left unlooked at."
      />
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Kind">
        <button type="button" aria-pressed={kind === ''} onClick={() => setKind('')} className={cn('rounded-full border px-3 py-1 text-xs', kind === '' ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}>
          All <span className="text-faint">{counts ? `${counts.open}/${counts.total}` : ''}</span>
        </button>
        {(Object.keys(KIND) as LeadKind[]).map((k) => {
          const c = counts?.byKind[k];
          const Icon = KIND[k].icon;
          return (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs', kind === k ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink', !c && 'opacity-50')}>
              <Icon className="h-3.5 w-3.5" style={{ color: KIND[k].color }} aria-hidden /> {KIND[k].label} <span className="text-faint">{c ? `${c.open}/${c.total}` : '0'}</span>
            </button>
          );
        })}
      </div>
      <div className="mb-4 flex gap-1.5" role="group" aria-label="Status">
        {STATUS_FILTERS.map((s) => (
          <button key={s.id} type="button" aria-pressed={status === s.id} onClick={() => setStatus(s.id)} className={cn('rounded-md px-2.5 py-1 text-xs', status === s.id ? 'bg-raised text-ink' : 'text-dim hover:text-ink')}>
            {s.label}
          </button>
        ))}
      </div>
      <ErrorNote error={list.error} />
      {list.data && list.data.leads.length === 0 ? (
        <Empty title={counts?.total ? 'Nothing here with these filters' : 'No leads yet'}>
          Import results from subfinder, dnsx, nmap, testssl.sh, Arjun, x8, a GraphQL schema, SARIF, trufflehog or gitleaks (Import page or the drop folder).
        </Empty>
      ) : (
        <ol className="hud divide-y divide-line" aria-label="Leads">
          {list.data?.leads.map((l) => <LeadRow key={l.id} lead={l} programId={programId} />)}
        </ol>
      )}
    </div>
  );
}
