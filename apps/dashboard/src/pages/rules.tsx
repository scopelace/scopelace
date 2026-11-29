import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, FlaskConical, Play, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel, StatusCode } from '../components/ui';
import { type RuleCondition, type RuleDefinition, type RuleDraft, type RuleOp, rulesApi, type RuleTarget, type RuleTest } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Watch rules: checks that run over stored, redacted traffic on every import.
 * Describe one in plain words and the local model drafts it, or build it by
 * hand; either way it is tested on your traffic before it is saved.
 */

const TARGETS: { id: RuleTarget; label: string }[] = [
  { id: 'response.body', label: 'Response body' },
  { id: 'response.headers', label: 'Response headers' },
  { id: 'response.status', label: 'Response status' },
  { id: 'request.body', label: 'Request body' },
  { id: 'request.headers', label: 'Request headers' },
  { id: 'request.path', label: 'Request path' },
  { id: 'request.url', label: 'Request URL' },
  { id: 'request.method', label: 'Method' },
  { id: 'response.time', label: 'Response time (ms)' },
  { id: 'response.size', label: 'Response size (bytes)' },
];
const OPS: { id: RuleOp; label: string }[] = [
  { id: 'contains', label: 'contains' },
  { id: 'not-contains', label: 'does not contain' },
  { id: 'regex', label: 'matches pattern' },
  { id: 'equals', label: 'equals' },
  { id: 'not-equals', label: 'is not' },
  { id: 'exists', label: 'is present' },
  { id: 'missing', label: 'is missing' },
  { id: 'gt', label: 'greater than' },
  { id: 'lt', label: 'less than' },
];
const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
const SEV_TONE: Record<string, string> = { info: 'text-dim', low: 'text-accent', medium: 'text-warn', high: 'text-bad', critical: 'text-bad font-bold' };
const EXAMPLES = [
  'Responses that show a stack trace or SQL error',
  'Requests where the client sends a price, role or discount',
  'A 200 answer on any /admin path',
  'Responses with an email address but no Cache-Control: no-store',
];

const blank = (): RuleDraft => ({ name: '', severity: 'low', definition: { on: 'exchange', scope: {}, all: [{ target: 'response.body', op: 'contains', value: '' }], any: [] } });

/** One condition in words, for lists and the draft preview. */
export function conditionText(c: RuleCondition): string {
  const t = TARGETS.find((x) => x.id === c.target)?.label ?? c.target;
  const o = OPS.find((x) => x.id === c.op)?.label ?? c.op;
  return `${t}${c.header ? ` (${c.header})` : ''} ${o}${c.value !== undefined && c.value !== '' ? ` ${JSON.stringify(c.value)}` : ''}`;
}

function TestResults({ test, programId }: { test: RuleTest; programId: string }) {
  return (
    <div className="mt-3 rounded-md border border-line">
      <div className="border-b border-line px-3 py-1.5 text-xs text-dim">
        Tested on {test.scanned} stored {test.scanned === 1 ? 'item' : 'items'}: <span className={test.matched ? 'text-accent' : 'text-faint'}>{test.matched} {test.matched === 1 ? 'match' : 'matches'}</span>
        {test.matched > test.sample.length && <span className="text-faint"> (first {test.sample.length} shown)</span>}
      </div>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto">
        {test.sample.map((h, i) => (
          <li key={i} className="px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <Method m={h.method} />
              <span className="min-w-0 flex-1 truncate font-mono">{h.path}</span>
              {h.status !== null && <StatusCode s={h.status} />}
              {h.exchangeId ? <Link className="text-accent hover:underline" to={`/p/${programId}/traffic?open=${h.exchangeId}`}>open</Link> : <Link className="text-accent hover:underline" to={`/p/${programId}/endpoints/${h.endpointId}`}>endpoint</Link>}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-faint">{h.reasons.join(' · ')}</div>
          </li>
        ))}
        {test.matched === 0 && <li className="px-3 py-2 text-xs text-faint">Nothing in the stored traffic matches yet. It will still run on every new import.</li>}
      </ul>
    </div>
  );
}

function ConditionRow({ c, onChange, onRemove }: { c: RuleCondition; onChange: (c: RuleCondition) => void; onRemove: () => void }) {
  const headers = c.target === 'request.headers' || c.target === 'response.headers';
  const needsValue = c.op !== 'exists' && c.op !== 'missing';
  const field = 'rounded border border-line bg-raised px-2 py-1 text-xs';
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select aria-label="Where" value={c.target} onChange={(e) => onChange({ ...c, target: e.target.value as RuleTarget })} className={field}>
        {TARGETS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      {headers && <input aria-label="Header name" placeholder="header (optional)" value={c.header ?? ''} onChange={(e) => onChange({ ...c, header: e.target.value || undefined })} className={cn(field, 'w-32 font-mono')} />}
      <select aria-label="Test" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as RuleOp })} className={field}>
        {OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {needsValue && (
        <input
          aria-label="Value"
          value={c.value === undefined ? '' : String(c.value)}
          onChange={(e) => onChange({ ...c, value: c.op === 'gt' || c.op === 'lt' || c.target === 'response.status' || c.target === 'response.time' || c.target === 'response.size' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })}
          placeholder={c.op === 'regex' ? 'pattern, e.g. SQLSTATE|stack trace' : 'value'}
          className={cn(field, 'min-w-48 flex-1 font-mono')}
        />
      )}
      <button type="button" onClick={onRemove} aria-label="Remove condition" className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><X className="h-4 w-4" /></button>
    </div>
  );
}

function RuleEditor({ programId, initial, prompt, source, onDone }: { programId: string; initial: RuleDraft; prompt?: string | undefined; source: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [r, setR] = useState<RuleDraft>(initial);
  const [test, setTest] = useState<RuleTest | null>(null);
  const def = r.definition;
  const setDef = (d: Partial<RuleDefinition>) => setR({ ...r, definition: { ...def, ...d } });
  const tester = useMutation({ mutationFn: () => rulesApi.test(programId, def), onSuccess: setTest });
  const save = useMutation({
    mutationFn: () => rulesApi.create(programId, { ...r, source, ...(prompt && { prompt }) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['program', programId, 'rules'] });
      void qc.invalidateQueries({ queryKey: ['program', programId, 'rule-matches'] });
      onDone();
    },
  });
  const list = (key: 'all' | 'any') => (
    <div className="space-y-1.5">
      {def[key].map((c, i) => (
        <ConditionRow key={i} c={c} onChange={(n) => setDef({ [key]: def[key].map((x, j) => (j === i ? n : x)) })} onRemove={() => setDef({ [key]: def[key].filter((_, j) => j !== i) })} />
      ))}
      <button type="button" onClick={() => setDef({ [key]: [...def[key], { target: 'response.body', op: 'contains', value: '' }] })} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
        <Plus className="h-3.5 w-3.5" aria-hidden /> condition
      </button>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Rule name" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="Name, e.g. SQL errors in responses" className="min-w-64 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
        <select aria-label="Severity" value={r.severity} onChange={(e) => setR({ ...r, severity: e.target.value as RuleDraft['severity'] })} className="rounded-lg border border-line bg-raised px-2 py-1.5 text-sm">
          {SEVERITIES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Runs on" value={def.on} onChange={(e) => setDef({ on: e.target.value as RuleDefinition['on'] })} className="rounded-lg border border-line bg-raised px-2 py-1.5 text-sm">
          <option value="exchange">every request</option>
          <option value="new-endpoint">each new endpoint</option>
        </select>
      </div>
      {r.description && <p className="text-xs text-dim">{r.description}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-dim">
        Only for
        <input aria-label="Methods" value={(def.scope.methods ?? []).join(',')} onChange={(e) => setDef({ scope: { ...def.scope, methods: e.target.value ? e.target.value.toUpperCase().split(/[,\s]+/).filter(Boolean) : undefined } })} placeholder="methods (any)" className="w-32 rounded border border-line bg-raised px-2 py-1 font-mono" />
        on path
        <input aria-label="Path pattern" value={def.scope.path ?? ''} onChange={(e) => setDef({ scope: { ...def.scope, path: e.target.value || undefined } })} placeholder="/api/** (any)" className="w-48 rounded border border-line bg-raised px-2 py-1 font-mono" />
      </div>
      <div className="rounded-md border border-line p-3">
        <div className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">All of these</div>
        {list('all')}
        <div className="mt-3 mb-2 text-xs font-medium uppercase tracking-wider text-dim">…and at least one of these <span className="normal-case tracking-normal text-faint">(optional)</span></div>
        {list('any')}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={tester.isPending} onClick={() => tester.mutate()}><FlaskConical className="h-4 w-4" aria-hidden /> Test on stored traffic</Button>
        <Button tone="primary" disabled={save.isPending || r.name.trim().length < 3} onClick={() => save.mutate()}>Save and watch</Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
      <ErrorNote error={tester.error ?? save.error} />
      {test && <TestResults test={test} programId={programId} />}
    </div>
  );
}

function Drafter({ programId, onDraft, findingId }: { programId: string; onDraft: (d: { rule: RuleDraft; prompt: string; test: RuleTest; model: string }) => void; findingId?: string | null }) {
  const [prompt, setPrompt] = useState('');
  const draft = useMutation({ mutationFn: (body: { prompt?: string; hypothesisId?: string }) => rulesApi.draft(programId, body), onSuccess: onDraft });
  const started = useRef(false);
  useEffect(() => {
    if (findingId && !started.current) {
      started.current = true;
      draft.mutate({ hypothesisId: findingId });
    }
  }, [findingId]);
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="Describe a rule"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && prompt.trim().length >= 8 && draft.mutate({ prompt })}
          placeholder="Describe what to watch for, in plain words…"
          className="min-w-72 flex-1 rounded-lg border border-line bg-raised px-3 py-2 text-sm"
        />
        <Button tone="primary" disabled={draft.isPending || prompt.trim().length < 8} onClick={() => draft.mutate({ prompt })}>
          <Sparkles className="h-4 w-4" aria-hidden /> {draft.isPending ? 'Drafting…' : 'Draft with local AI'}
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((x) => (
          <button key={x} type="button" onClick={() => setPrompt(x)} className="rounded-full border border-line px-2.5 py-0.5 text-[11px] text-dim hover:border-accent hover:text-ink">{x}</button>
        ))}
      </div>
      {draft.isPending && <p className="mt-2 text-xs text-dim">{findingId ? 'Drafting a rule from the finding…' : 'The local model is writing the rule…'} It is tested on your traffic before you see it.</p>}
      <ErrorNote error={draft.error} />
      <p className="mt-2 text-[11px] text-faint">Runs on the local model on this computer. The draft is only a description of what to match: it cannot run code or send anything, and nothing is saved until you press Save.</p>
    </div>
  );
}

type PackView = 'all' | 'on' | 'hits';

/**
 * Ready-made packs: OWASP web and API, leaked secrets, stacks, cloud, auth,
 * uploads. Each pack switches on, off or out in one click; packs the traffic
 * points at (a cookie, header or path typical of a stack) are marked
 * suggested; hit counts show which packs earn their place.
 */
/** The local model reads what the app does and proposes rules for it; each is tested before it is listed. */
function Suggestions({ programId, onPick }: { programId: string; onPick: (r: RuleDraft, model: string) => void }) {
  const s = useMutation({ mutationFn: () => rulesApi.suggest(programId) });
  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => s.mutate()} disabled={s.isPending}><Sparkles className="h-4 w-4" aria-hidden /> {s.isPending ? 'Reading your traffic…' : 'Suggest rules for this app'}</Button>
        <span className="text-xs text-faint">The local model reads the endpoints, headers and field names (already redacted) and proposes rules for what is particular to this app.</span>
      </div>
      <ErrorNote error={s.error} />
      {s.data && (
        <ul className="mt-3 space-y-2" aria-label="Suggested rules">
          {s.data.rules.length === 0 && <li className="text-sm text-dim">No usable suggestions this time{s.data.dropped.length ? ` (${s.data.dropped.length} were not valid rules)` : ''}. Try again, or pick a pack above.</li>}
          {s.data.rules.map((x) => (
            <li key={x.rule.name} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-raised/40 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-ink">{x.rule.name}</span>
                {x.rule.description && <span className="block text-xs text-dim">{x.rule.description}</span>}
              </span>
              <span className="text-xs text-faint">{x.test.matched} match{x.test.matched === 1 ? '' : 'es'} in {x.test.scanned} requests</span>
              <Button className="px-2 py-1 text-xs" onClick={() => onPick(x.rule, s.data!.model)}>Review and add</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RulePacks({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const packs = useQuery({ queryKey: ['program', programId, 'rule-packs'], queryFn: () => rulesApi.packs(programId) });
  const [open, setOpen] = useState<string | null>(null);
  // Opens on the packs that are on, else all (suggested first). Chosen once, so a card does not vanish while you use it.
  const [chosen, setView] = useState<PackView | null>(null);
  const list = packs.data ?? [];
  const view: PackView = chosen ?? (list.some((p) => p.enabled > 0) ? 'on' : 'all');
  useEffect(() => {
    if (packs.data && chosen === null) setView(view);
  }, [packs.data, chosen, view]);
  const done = () => void qc.invalidateQueries({ queryKey: ['program', programId] });
  const install = useMutation({ mutationFn: (id: string) => rulesApi.installPack(programId, id), onSuccess: done });
  const toggle = useMutation({ mutationFn: ({ id, on }: { id: string; on: boolean }) => rulesApi.setPack(programId, id, on), onSuccess: done });
  const remove = useMutation({ mutationFn: (id: string) => rulesApi.removePack(programId, id), onSuccess: done });
  const busy = install.isPending || toggle.isPending || remove.isPending;
  const rows = (packs.data ?? [])
    .filter((p) => view === 'all' || (view === 'on' ? p.enabled > 0 : p.matches > 0))
    .sort((a, b) => (view === 'hits' ? b.matches - a.matches : Number(Boolean(b.suggested)) - Number(Boolean(a.suggested))));
  const suggestedOff = (packs.data ?? []).filter((p) => p.suggested && p.installed === 0);
  const count: Record<PackView, number> = { all: list.length, on: list.filter((p) => p.enabled > 0).length, hits: list.filter((p) => p.matches > 0).length };
  const views: [PackView, string][] = [['all', 'All'], ['on', 'On'], ['hits', 'With hits']];

  return (
    <Panel title="Rule packs" className="mb-4">
      <p className="mb-3 text-xs text-dim">Switch on a pack and its rules check every import (and what is already stored). A match is something to look at, not a finding. High matches also go to the local model for a closer look.</p>
      {suggestedOff.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent/5 px-3 py-2 text-xs">
          <span className="text-ink">Your traffic points at {suggestedOff.map((p) => p.name).join(', ')}.</span>
          <Button tone="primary" className="px-2 py-1 text-xs" disabled={busy} onClick={() => suggestedOff.forEach((p) => install.mutate(p.id))}>Switch on the suggested packs</Button>
        </div>
      )}
      <div className="mb-3 flex flex-wrap gap-1.5 text-xs" role="group" aria-label="Show packs">
        {views.map(([v, label]) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('rounded-full border px-3 py-1 text-xs transition', view === v ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:border-line-hot hover:text-ink')}>{label} <span className="font-mono text-faint">{count[v]}</span></button>
        ))}
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {rows.map((p) => {
          const all = p.installed === p.rules.length;
          const on = p.enabled > 0;
          return (
            <li key={p.id} className={cn('rounded-lg border p-3', p.suggested ? 'border-accent/40' : 'border-line')}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    {p.name}
                  </div>
                  <div className="text-xs text-faint">
                    {p.rules.length} rules{p.installed ? ` · ${p.enabled} of ${p.installed} on` : ''}
                    {p.installed > 0 && <span className={p.matches ? 'text-warn' : ''}> · {p.matches} hit{p.matches === 1 ? '' : 's'}</span>}
                  </div>
                  {p.suggested && <div className="mt-0.5 text-[11px] text-accent" title={p.suggested.reasons.join(' · ')}>Suggested: seen {p.suggested.reasons.slice(0, 3).join(', ')}</div>}
                </div>
                {/* One switch for every pack: switching on a pack not added yet adds it with every rule on. */}
                <Toggle
                  on={on}
                  disabled={busy}
                  onChange={(v) => (p.installed === 0 ? install.mutate(p.id) : toggle.mutate({ id: p.id, on: v }))}
                  label={`${p.name} on`}
                  title={p.installed === 0 ? 'Add this pack with every rule on' : on ? 'Switch every rule of this pack off' : 'Switch every rule of this pack back on'}
                />
              </div>
              <div className="mt-1 flex flex-wrap gap-3 text-[11px]">
                <button type="button" onClick={() => setOpen(open === p.id ? null : p.id)} className="text-dim hover:text-ink">{open === p.id ? 'Hide rules' : 'Show rules'}</button>
                {p.installed > 0 && !all && <button type="button" disabled={busy} onClick={() => install.mutate(p.id)} className="text-accent hover:underline">Add the {p.rules.length - p.installed} missing</button>}
                {p.installed > 0 && <button type="button" disabled={busy} onClick={() => remove.mutate(p.id)} className="text-faint hover:text-bad">Remove pack</button>}
              </div>
              {open === p.id && (
                <ul className="mt-2 space-y-1 text-xs">
                  {p.rules.map((r) => (
                    <li key={r.name} className="flex gap-2" title={r.description}>
                      <span className="w-16 shrink-0 font-mono text-faint">{r.ref}</span>
                      <span className={cn('min-w-0 flex-1', r.enabled ? 'text-ink' : r.installed ? 'text-dim line-through' : 'text-dim')}>{r.name} <span className="text-faint">· {r.severity}</span></span>
                      {r.installed && <span className={cn('shrink-0 font-mono', r.matches ? 'text-warn' : 'text-faint')}>{r.matches}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="text-xs text-dim">No pack in this view.</p>}
      {install.data && <p className="mt-2 text-xs text-good">Added {install.data.added} rule{install.data.added === 1 ? '' : 's'}.</p>}
      {remove.data && <p className="mt-2 text-xs text-dim">Removed {remove.data.removed} rule{remove.data.removed === 1 ? '' : 's'} and their matches.</p>}
      <ErrorNote error={packs.error ?? install.error ?? toggle.error ?? remove.error} />
    </Panel>
  );
}

export function RulesPage() {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const fromFinding = params.get('fromFinding');
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['program', programId, 'rules'], queryFn: () => rulesApi.list(programId) });
  const starters = useQuery({ queryKey: ['rule-starters'], queryFn: () => rulesApi.starters(programId) });
  const [status, setStatus] = useState<'new' | 'reviewed' | 'dismissed' | ''>('new');
  const matches = useQuery({ queryKey: ['program', programId, 'rule-matches', status], queryFn: () => rulesApi.matches(programId, status ? { status } : {}) });
  const [editing, setEditing] = useState<{ rule: RuleDraft; prompt?: string; source: string; test?: RuleTest; model?: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['program', programId] });
  // The switch moves at once; the list is fetched again afterwards (and put back if saving failed).
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => rulesApi.update(programId, id, { enabled }),
    onMutate: ({ id, enabled }) => {
      qc.setQueryData<NonNullable<typeof rules.data>>(['program', programId, 'rules'], (old) => old?.map((r) => (r.id === id ? { ...r, enabled } : r)));
    },
    onSettled: refresh,
  });
  const remove = useMutation({ mutationFn: (id: string) => rulesApi.remove(programId, id), onSuccess: refresh });
  const run = useMutation({ mutationFn: (id?: string) => rulesApi.run(programId, id), onSuccess: refresh });
  const enabledCount = (rules.data ?? []).filter((r) => r.enabled).length;
  const setMatch = useMutation({ mutationFn: ({ id, s }: { id: string; s: 'new' | 'reviewed' | 'dismissed' }) => rulesApi.setMatch(programId, id, s), onSuccess: refresh });
  const names = new Set((rules.data ?? []).map((r) => r.name));

  return (
    <div>
      <PageHeader
        eyebrow="Analyse"
        title="Watch rules"
        help="rules"
        subtitle="Checks that run over your stored traffic on every import and tell you when something matches. Describe one in plain words for the local AI to draft, start from a ready-made one, or build it by hand. Rules only read; they never send anything."
        action={
          <Button
            disabled={run.isPending || (rules.isSuccess && enabledCount === 0)}
            title={rules.isSuccess && enabledCount === 0 ? 'No rule is on yet: switch on a pack or a rule first' : `Run the ${enabledCount} rules that are on over all stored traffic`}
            onClick={() => run.mutate(undefined)}
          >
            <Play className="h-4 w-4" aria-hidden /> {run.isPending ? 'Running…' : 'Run all now'}
          </Button>
        }
      />
      {rules.isSuccess && enabledCount === 0 && !run.data && (
        <p className="mb-3 text-xs text-dim">No rule is on yet, so Run all now has nothing to run. Switch on a pack below (the suggested ones fit your traffic) or a single rule.</p>
      )}
      {run.data && !run.variables && (
        <p role="status" className="mb-3 rounded-lg border border-line bg-raised/50 px-3 py-2 text-sm text-ink">
          {run.data.rules === 0
            ? 'No rule is on yet: switch on a pack or a rule, then run again.'
            : `Ran ${run.data.rules} rule${run.data.rules === 1 ? '' : 's'} over all stored traffic: ${run.data.added ? `${run.data.added} new match${run.data.added === 1 ? '' : 'es'}, listed under each rule below.` : 'no new matches (matches found before are kept).'}`}
        </p>
      )}
      <ErrorNote error={run.error} />
      <RulePacks programId={programId} />
      <Panel title={<span className="inline-flex items-center gap-2"><Bot className="h-4 w-4 text-accent" aria-hidden />New rule</span>}>
        {editing ? (
          <>
            {editing.model && <p className="mb-3 text-xs text-dim">Drafted by <span className="font-mono">{editing.model}</span> from: “{editing.prompt?.split('\n')[0]}”. Check it, test it, adjust anything, then save.</p>}
            <RuleEditor key={JSON.stringify(editing.rule)} programId={programId} initial={editing.rule} prompt={editing.prompt} source={editing.source} onDone={() => { setEditing(null); if (fromFinding) setParams({}, { replace: true }); }} />
            {editing.test && <TestResults test={editing.test} programId={programId} />}
          </>
        ) : (
          <>
            <Drafter programId={programId} findingId={fromFinding} onDraft={(d) => setEditing({ rule: d.rule, prompt: d.prompt, source: fromFinding ? 'finding' : 'ai', test: d.test, model: d.model })} />
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <Button onClick={() => setEditing({ rule: blank(), source: 'manual' })}><Plus className="h-4 w-4" aria-hidden /> Build by hand</Button>
              <span className="text-xs text-faint">or start from a ready-made rule:</span>
              {starters.data?.filter((s) => !names.has(s.name)).map((s) => (
                <button key={s.name} type="button" title={s.description} onClick={() => setEditing({ rule: s, source: 'starter' })} className="rounded-full border border-line px-2.5 py-0.5 text-[11px] text-dim hover:border-accent hover:text-ink">{s.name}</button>
              ))}
            </div>
            <Suggestions programId={programId} onPick={(rule, model) => setEditing({ rule, source: 'ai', model, prompt: 'your traffic (suggested for this app)' })} />
          </>
        )}
      </Panel>

      <Panel title={`Rules (${rules.data?.length ?? 0})`} className="mt-4" action={<PackFile programId={programId} />}>
        {rules.data?.length === 0 && <Empty title="No rules yet">Draft one above, or add a ready-made rule.</Empty>}
        <ul className="divide-y divide-line">
          {rules.data?.map((r) => (
            <li key={r.id} className={cn('py-2.5', !r.enabled && 'opacity-60')}>
              <div className="flex flex-wrap items-center gap-2">
                <Toggle on={r.enabled} onChange={(v) => toggle.mutate({ id: r.id, enabled: v })} label={`Rule ${r.name} on`} title={r.enabled ? 'Switch this rule off' : 'Switch this rule on'} text={false} />
                <span className="text-sm font-medium text-ink">{r.name}</span>
                <span className={cn('text-xs', SEV_TONE[r.severity])}>{r.severity}</span>
                <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-faint">{r.source === 'ai' ? 'drafted by AI' : r.source === 'finding' ? 'from a finding' : r.source}</span>
                {r.programId === null && <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] text-faint">all programs</span>}
                {r.author && <span className="rounded bg-violet/15 px-1.5 py-0.5 text-[10px] text-violet" title="Came with a teammate's file">from {r.author}</span>}
                <span className="ml-auto text-xs text-dim">{r.matches.new} new · {r.matches.total} total</span>
                <button type="button" title="Run on all stored traffic" onClick={() => run.mutate(r.id)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-raised hover:text-ink" aria-label={`Run ${r.name}`}><Play className="h-4 w-4" /></button>
                <button type="button" onClick={() => remove.mutate(r.id)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad" aria-label={`Delete ${r.name}`}><Trash2 className="h-4 w-4" /></button>
              </div>
              <div className="mt-0.5 text-xs text-faint">
                {r.definition.on === 'new-endpoint' ? 'Each new endpoint' : 'Every request'}
                {r.definition.scope.methods?.length ? ` · ${r.definition.scope.methods.join(', ')}` : ''}
                {r.definition.scope.path ? ` · ${r.definition.scope.path}` : ''}
                {' · '}
                {[...r.definition.all.map(conditionText), ...(r.definition.any.length ? [`one of: ${r.definition.any.map(conditionText).join(' | ')}`] : [])].join(' and ')}
              </div>
            </li>
          ))}
        </ul>
        <ErrorNote error={toggle.error ?? remove.error ?? run.error} />
      </Panel>

      <Panel
        title="Matches"
        className="mt-4"
        action={
          <div className="flex gap-1 text-xs" role="group" aria-label="Show matches">
            {(['new', 'reviewed', 'dismissed', ''] as const).map((s) => (
              <button key={s || 'all'} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={cn('rounded px-2 py-0.5', status === s ? 'bg-raised text-ink ring-1 ring-line-hot' : 'text-faint hover:text-ink')}>{s || 'all'}</button>
            ))}
          </div>
        }
      >
        {matches.data?.length === 0 && <p className="text-sm text-dim">Nothing {status ? `marked ${status}` : 'yet'}.</p>}
        <ul className="divide-y divide-line">
          {matches.data?.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('text-xs', SEV_TONE[m.rule.severity])}>●</span>
                <span className="font-medium text-ink">{m.rule.name}</span>
                {m.endpoint && (
                  <Link to={`/p/${programId}/endpoints/${m.endpoint.id}`} className="flex items-center gap-1.5 hover:text-accent"><Method m={m.endpoint.method} /><span className="font-mono text-xs">{m.endpoint.pathTemplate}</span></Link>
                )}
                {m.exchangeId && <Link to={`/p/${programId}/traffic?open=${m.exchangeId}`} className="text-xs text-accent hover:underline">request</Link>}
                <span className="ml-auto text-xs text-faint">{fmtTime(m.createdAt)}</span>
                {m.status !== 'reviewed' && <button type="button" onClick={() => setMatch.mutate({ id: m.id, s: 'reviewed' })} className="rounded px-1.5 text-xs text-good hover:bg-good/10">Reviewed</button>}
                {m.status !== 'dismissed' && <button type="button" onClick={() => setMatch.mutate({ id: m.id, s: 'dismissed' })} className="rounded px-1.5 text-xs text-faint hover:text-ink">Dismiss</button>}
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-dim">{m.reasons.join(' · ')}</div>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/** An on/off switch, the same for packs and rules; it can be switched with the keyboard too. */
function Toggle({ on, onChange, label, title, disabled, text = true }: { on: boolean; onChange: (on: boolean) => void; label: string; title: string; disabled?: boolean; text?: boolean }) {
  return (
    <label className={cn('inline-flex shrink-0 items-center gap-2 text-xs text-dim', disabled ? 'cursor-wait' : 'cursor-pointer')} title={title}>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} className="peer sr-only" />
      <span className={cn('relative h-5 w-9 rounded-full border transition peer-focus-visible:ring-2 peer-focus-visible:ring-accent/60', on ? 'border-accent bg-accent/70' : 'border-line-hot bg-raised')} aria-hidden>
        <span className={cn('absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all', on ? 'left-[18px] bg-on-accent' : 'left-0.5 bg-dim')} />
      </span>
      {text && (on ? 'On' : 'Off')}
    </label>
  );
}

/** Share your own rules as a file, or bring in a pack someone shared (added switched off, checked first). */
function PackFile({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<{ added: string[]; skipped: string[]; invalid: { name: string; why: string }[] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const share = async () => {
    try {
      const pack = await rulesApi.exportPack(programId);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' }));
      a.download = `${programId}-rules.scopelace-pack.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError(e);
    }
  };
  const load = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      setResult(await rulesApi.importPack(programId, JSON.parse(await f.text())));
      await qc.invalidateQueries({ queryKey: ['program', programId] });
    } catch (e) {
      setError(e instanceof SyntaxError ? new Error('This file is not JSON') : e);
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
      <Button size="sm" tone="ghost" onClick={() => void share()} title="Your own rules (not the built-in packs) as a file to share">Share my rules</Button>
      <label className="inline-flex cursor-pointer items-center rounded-lg px-2.5 py-1 font-medium text-dim hover:bg-raised hover:text-ink" title="Rules arrive switched off and are checked first">
        Import a pack file
        <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void load(e.target.files?.[0])} />
      </label>
      {result && <span className="w-full text-right text-dim" role="status">{result.added.length} added (switched off){result.skipped.length ? `, ${result.skipped.length} you already have` : ''}{result.invalid.length ? `, ${result.invalid.length} refused: ${result.invalid.map((x) => x.name).join(', ')}` : ''}</span>}
      {error ? <span className="w-full"><ErrorNote error={error} /></span> : null}
    </div>
  );
}
