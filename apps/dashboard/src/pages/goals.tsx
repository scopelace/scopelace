import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Edge, NodeTypes } from '@xyflow/react';
import { Trash2, X } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { GraphCanvas } from '../components/graph/canvas';
import { STORY_H, STORY_KIND, STORY_W, type StoryData, type StoryKind, type StoryNode, storyNodeTypes } from '../components/graph/story-node';
import { useQaMode } from '../components/reason-chip';
import { layout } from '../components/graph/layout';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Segmented } from '../components/ui';
import { aiApi, api, type Goal, type GoalStatus, goalsApi } from '../lib/api';

/*
 * The goal map: what you set out to show or check, and the endpoints and
 * ideas/findings you linked to each goal, with where each one stands. It
 * draws your own records: nothing is generated, suggested or chained.
 */

const STATUS: { id: GoalStatus; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'met', label: 'Met' },
  { id: 'dropped', label: 'Dropped' },
];
const REVIEW_LABEL: Record<string, string> = { untested: 'not tested', testing: 'testing', tested: 'tested', skip: 'skipped' };
const FINDING_LABEL: Record<string, string> = { unverified: 'idea to check', confirmed: 'confirmed', refuted: 'ruled out' };
const INPUT = 'w-full rounded-md border border-line bg-raised px-2.5 py-1.5 text-sm text-ink';

const SEV_TONE: Record<string, 'bad' | 'warn' | 'dim'> = { critical: 'bad', high: 'bad', medium: 'warn', low: 'dim', info: 'dim' };
/** The lines between cards, named like the legend. */
const REL = {
  checks: { label: 'checks', color: 'var(--color-info)' },
  found: { label: 'found', color: 'var(--color-violet)' },
  proves: { label: 'proves', color: 'var(--color-bad)' },
  ruled: { label: 'ruled out', color: 'var(--color-faint)' },
} as const;

function buildMap(goals: Goal[], qa: boolean) {
  const nodes = new Map<string, StoryNode>();
  const edges: Edge[] = [];
  const edge = (source: string, target: string, rel: keyof typeof REL, faint = false) => {
    const r = REL[rel];
    edges.push({
      id: `${source}>${target}`, source, target, label: r.label,
      style: { stroke: r.color, strokeWidth: 1.5, opacity: faint ? 0.55 : 1, ...(rel === 'ruled' && { strokeDasharray: '5 4' }) },
      labelStyle: { fill: 'var(--color-dim)', fontSize: 10 },
      labelBgStyle: { fill: 'var(--color-panel)' },
      labelBgPadding: [4, 2],
      labelBgBorderRadius: 3,
    });
  };
  const add = (id: string, data: StoryData) => nodes.set(id, { id, type: 'story', position: { x: 0, y: 0 }, data });
  goals.forEach((g, gi) => {
    const gid = `g:${g.id}`;
    const p = g.progress;
    add(gid, {
      kind: g.status === 'met' ? 'met' : g.status === 'dropped' ? 'dropped' : 'goal',
      title: g.title,
      ref: `G${gi + 1}`,
      detail: g.why ?? undefined,
      chip: g.status === 'met' ? { text: 'Met', tone: 'good' } : g.status === 'dropped' ? { text: 'Dropped', tone: 'dim' } : { text: `${p.tested}/${p.endpoints} tested · ${p.confirmed} confirmed`, tone: 'accent' },
      progress: p.endpoints ? p.tested / p.endpoints : 0,
    });
    const linkedEndpoints = new Set(g.endpoints.map((e) => e.id));
    for (const e of g.endpoints) {
      const id = `e:${e.id}`;
      add(id, {
        kind: 'endpoint', method: e.method, title: e.pathTemplate, detail: e.host,
        chip: { text: REVIEW_LABEL[e.review] ?? e.review, tone: e.review === 'tested' ? 'good' : e.review === 'testing' ? 'warn' : 'dim' },
      });
      edge(gid, id, 'checks', e.review === 'skip');
    }
    for (const f of g.findings) {
      const id = `f:${f.id}`;
      const kind = f.status === 'confirmed' ? 'confirmed' : f.status === 'refuted' ? 'ruled-out' : 'idea';
      add(id, {
        kind,
        ...(qa && kind === 'confirmed' && { label: 'Defect' }),
        title: f.title,
        chip: kind === 'idea' ? { text: 'unverified', tone: 'warn' } : f.severity ? { text: f.severity, tone: SEV_TONE[f.severity] ?? 'dim' } : { text: FINDING_LABEL[f.status] ?? f.status, tone: 'dim' },
        detail: f.reported ? (qa ? 'filed' : 'reported') : kind === 'idea' ? (f.severity ? `${f.severity} if confirmed` : 'not reproduced yet') : undefined,
      });
      // Under its endpoint when that is on the same goal, else straight under the goal.
      const from = linkedEndpoints.has(f.endpointId) ? `e:${f.endpointId}` : gid;
      edge(from, id, f.status === 'confirmed' ? 'proves' : f.status === 'refuted' ? 'ruled' : 'found');
    }
  });
  return { nodes: layout([...nodes.values()], edges, 'LR', 110, { w: STORY_W, h: STORY_H, gap: 22 }), edges };
}

/** The legend as a strip of chips over the map: kinds of card, then kinds of line. */
function MapLegend({ qa }: { qa: boolean }) {
  const kinds: StoryKind[] = ['goal', 'endpoint', 'idea', 'confirmed', 'ruled-out'];
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line bg-panel px-3 py-2 text-xs" aria-label="Legend">
      {kinds.map((k) => {
        const K = STORY_KIND[k];
        return (
          <span key={k} className="inline-flex items-center gap-1.5 text-dim">
            <span className="grid h-4 w-4 place-items-center rounded" style={{ color: K.color, background: `color-mix(in oklab, ${K.color} 14%, transparent)` }}><K.icon className="h-2.5 w-2.5" aria-hidden /></span>
            {qa && k === 'confirmed' ? 'Defect' : K.label}
          </span>
        );
      })}
      <span className="mx-1 h-4 w-px bg-line" aria-hidden />
      {Object.values(REL).map((r) => (
        <span key={r.label} className="inline-flex items-center gap-1.5 text-dim">
          <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke={r.color} strokeWidth="2" strokeDasharray={r.label === 'ruled out' ? '4 3' : undefined} /></svg>
          {r.label}
        </span>
      ))}
    </div>
  );
}

export function GoalsPage() {
  const { programId = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const key = ['program', programId, 'goals'];
  const goals = useQuery({ queryKey: key, queryFn: () => goalsApi.list(programId) });
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: key });
  const create = useMutation({ mutationFn: () => goalsApi.create(programId, title, why), onSuccess: (g) => { setTitle(''); setWhy(''); setPicked(g.id); void done(); } });
  const qa = useQaMode();
  const map = useMemo(() => buildMap(goals.data ?? [], qa), [goals.data, qa]);
  const list = goals.data ?? [];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length >= 3) create.mutate();
  };

  return (
    <div>
      <PageHeader
        eyebrow="Findings & report"
        title="Goal map"
        help="goals"
        subtitle="What you set out to show or check, and how far each goal got: the endpoints you linked, the ideas and findings, and where each stands. Your own record: nothing here is generated or suggested."
      />
      <form onSubmit={submit} className="hud mb-4 grid gap-2 px-4 py-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <label className="block text-xs text-dim">New goal<input aria-label="New goal" className={`${INPUT} mt-1`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Read another workspace's tasks · Checkout works for guest users" /></label>
        <label className="block text-xs text-dim">Why it matters (optional)<input aria-label="Why it matters" className={`${INPUT} mt-1`} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Workspaces are the tenant boundary" /></label>
        <Button type="submit" tone="primary" disabled={title.trim().length < 3 || create.isPending}>Add goal</Button>
      </form>
      <ErrorNote error={goals.error ?? create.error} />

      {list.length === 0 ? (
        <Empty title="No goals yet">Write what you want to show (security) or check (QA), then link the endpoints you test for it and the findings you reach. The map shows how far each goal got.</Empty>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[24rem_minmax(0,1fr)]">
          <ul className="space-y-3" aria-label="Goals">
            {list.map((g) => <GoalCard key={g.id} programId={programId} goal={g} open={picked === g.id} onOpen={() => setPicked(picked === g.id ? null : g.id)} onChanged={done} />)}
          </ul>
          <div className="min-w-0">
            <MapLegend qa={qa} />
            <GraphCanvas
              label="Goal map"
              title={qa ? 'Goals → endpoints → ideas and defects' : 'Goals → endpoints → ideas and findings'}
              nodes={map.nodes}
              edges={map.edges}
              nodeTypes={storyNodeTypes as NodeTypes}
              height={660}
              minimap={map.nodes.length > 12}
              exportName="goal-map"
              onNodeClick={(n) => {
                if (n.id.startsWith('g:')) setPicked(n.id.slice(2));
                else if (n.id.startsWith('e:')) navigate(`/p/${programId}/endpoints/${n.id.slice(2)}`);
                else if (n.id.startsWith('f:')) navigate(`/p/${programId}/findings?view=list&open=${n.id.slice(2)}`);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function GoalCard({ programId, goal: g, open, onOpen, onChanged }: { programId: string; goal: Goal; open: boolean; onOpen: () => void; onChanged: () => void }) {
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId), enabled: open });
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId), enabled: open });
  const update = useMutation({ mutationFn: (status: GoalStatus) => goalsApi.update(programId, g.id, { status }), onSuccess: onChanged });
  const link = useMutation({ mutationFn: (body: { endpointId: string } | { hypothesisId: string }) => goalsApi.link(programId, g.id, body), onSuccess: onChanged });
  const unlink = useMutation({ mutationFn: (linkId: string) => goalsApi.unlink(programId, g.id, linkId), onSuccess: onChanged });
  const remove = useMutation({ mutationFn: () => goalsApi.remove(programId, g.id), onSuccess: onChanged });
  const p = g.progress;
  const pct = p.endpoints ? Math.round((p.tested / p.endpoints) * 100) : 0;
  const linkedEp = new Set(g.endpoints.map((e) => e.id));
  const linkedF = new Set(g.findings.map((f) => f.id));

  return (
    <li className={cn('hud px-4 py-3', open && 'ring-1 ring-accent/50')}>
      <button type="button" onClick={onOpen} aria-expanded={open} className="block w-full text-left">
        <span className={cn('block text-sm font-medium', g.status === 'dropped' ? 'text-faint line-through' : 'text-ink')}>{g.title}</span>
        {g.why && <span className="mt-0.5 block text-xs text-dim">{g.why}</span>}
        <span className="mt-2 flex items-center gap-2">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised" aria-hidden><span className="block h-full rounded-full bg-good" style={{ width: `${pct}%` }} /></span>
          <span className="font-mono text-[11px] text-dim">{p.tested}/{p.endpoints} tested · {p.confirmed} confirmed · {p.ruledOut} ruled out{g.author ? ` · ${g.author}` : ''}</span>
        </span>
      </button>
      <Segmented className="mt-2" label={`Status of ${g.title}`} hideLabel value={g.status} onChange={(v) => update.mutate(v)} options={STATUS.map((x) => ({ value: x.id, label: x.label }))} />
      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <div>
            <div className="eyebrow mb-1">Endpoints</div>
            <ul className="space-y-1">
              {g.endpoints.map((e) => (
                <li key={e.linkId} className="flex items-center gap-2 text-xs">
                  <Method m={e.method} />
                  <Link to={`/p/${programId}/endpoints/${e.id}`} className="min-w-0 flex-1 truncate font-mono text-ink hover:text-accent">{e.pathTemplate}</Link>
                  <span className={e.review === 'tested' ? 'text-good' : 'text-faint'}>{REVIEW_LABEL[e.review] ?? e.review}</span>
                  <button type="button" aria-label={`Unlink ${e.pathTemplate}`} onClick={() => unlink.mutate(e.linkId)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><X className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
            <select aria-label="Link an endpoint" className={`${INPUT} mt-1.5 text-xs`} value="" onChange={(e) => e.target.value && link.mutate({ endpointId: e.target.value })}>
              <option value="">+ Link an endpoint…</option>
              {(eps.data ?? []).filter((e) => !linkedEp.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.method} {e.host}{e.pathTemplate}</option>)}
            </select>
          </div>
          <div>
            <div className="eyebrow mb-1">Ideas and findings</div>
            <ul className="space-y-1">
              {g.findings.map((f) => (
                <li key={f.linkId} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate text-ink">{f.title}</span>
                  <span className={f.status === 'confirmed' ? 'text-bad' : f.status === 'refuted' ? 'text-faint' : 'text-violet'}>{FINDING_LABEL[f.status] ?? f.status}</span>
                  <button type="button" aria-label={`Unlink ${f.title}`} onClick={() => unlink.mutate(f.linkId)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><X className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
            <select aria-label="Link an idea or finding" className={`${INPUT} mt-1.5 text-xs`} value="" onChange={(e) => e.target.value && link.mutate({ hypothesisId: e.target.value })}>
              <option value="">+ Link an idea or finding…</option>
              {(hyps.data ?? []).filter((h) => !linkedF.has(h.id)).map((h) => <option key={h.id} value={h.id}>{FINDING_LABEL[h.status] ?? h.status}: {h.title}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => window.confirm(`Delete the goal "${g.title}"? Its links go too; the endpoints and findings stay.`) && remove.mutate()} className="inline-flex items-center gap-1 text-xs text-faint hover:text-bad"><Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete goal</button>
          <ErrorNote error={update.error ?? link.error ?? unlink.error ?? remove.error} />
        </div>
      )}
    </li>
  );
}
