import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Filter, OctagonX, Plus, Tag, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { RemoveProgram } from '../components/remove-program';
import { Button, ErrorNote, PageHeader, Panel } from '../components/ui';
import { api, type NoiseKind, type Program, type TestingRules } from '../lib/api';

export function ScopePage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const program = programs.data?.find((p) => p.id === programId);
  const toggle = useMutation({
    mutationFn: (on: boolean) => api.setKillSwitch(programId, on),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['programs'] }),
  });
  if (!program) return null;
  const { scope } = program;
  const on = scope.killSwitch;

  return (
    <div className="max-w-5xl">
      <PageHeader title="Scope & Targets" subtitle={`${scope.name} · ${scope.id}`} action={<ReplaceScope programId={programId} />} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Authorization" className="lg:col-span-2">
          <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
            <dt className="text-dim">Source</dt><dd>{scope.authorization.source}</dd>
            <dt className="text-dim">Confirmed by</dt><dd>{scope.authorization.confirmedBy} on {scope.authorization.confirmedAt}</dd>
            <dt className="text-dim">Expires</dt><dd>{scope.authorization.expiresAt ?? 'No end date'}</dd>
            <dt className="text-dim">Active testing</dt>
            <dd className={scope.authorization.allowsActiveTesting ? 'text-warn' : 'text-good'}>
              {scope.authorization.allowsActiveTesting ? 'Allowed by this authorization (still needs approval per job)' : 'Not allowed: passive analysis only'}
            </dd>
          </dl>
        </Panel>
        <Panel title="Kill switch">
          <p className="text-sm text-dim">
            When on, nothing for this program is imported, processed or sent. Every change is audited.
          </p>
          <div className={`mt-3 flex items-center gap-2 font-semibold ${on ? 'text-bad' : 'text-good'}`}>
            <OctagonX className="h-4 w-4" aria-hidden /> {on ? 'ON: everything stopped' : 'Off'}
          </div>
          <Button
            className="mt-3"
            tone={on ? 'default' : 'danger'}
            disabled={toggle.isPending}
            onClick={() => {
              if (on && !window.confirm('Turn the kill switch off and allow processing again?')) return;
              toggle.mutate(!on);
            }}
          >
            {on ? 'Turn off' : 'Stop everything'}
          </Button>
          <div className="mt-2"><ErrorNote error={toggle.error} /></div>
        </Panel>
      </div>
      <Panel title="Rules (exclusions are checked first)" className="mt-4">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-dim">
            <tr><th className="pb-2 font-normal">Kind</th><th className="pb-2 font-normal">Host</th><th className="pb-2 font-normal">Paths</th><th className="pb-2 font-normal">Schemes / ports</th><th className="pb-2 font-normal">Note</th></tr>
          </thead>
          <tbody>
            {scope.rules.length === 0 && <tr><td colSpan={5} className="py-2 text-sm text-dim">No rules yet: the program is in Discovery. <Link to={`/p/${programId}/discovery`} className="text-accent hover:underline">Pick hosts from what your proxy sees →</Link></td></tr>}
            {[...scope.rules].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'exclude' ? -1 : 1)).map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className={`py-2 font-semibold ${r.kind === 'exclude' ? 'text-bad' : 'text-good'}`}>{r.kind}</td>
                <td className="font-mono text-xs">{r.host}</td>
                <td className="font-mono text-xs">{r.paths?.join(', ') ?? 'all'}</td>
                <td className="text-xs text-dim">{r.schemes?.join('/') ?? 'http/https'} · {r.ports?.join(',') ?? (r.kind === 'include' ? 'default port' : 'all ports')}</td>
                <td className="text-xs text-dim">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <TestingRulesPanel program={program} />
      <CaptureFiltersPanel program={program} />
      <DiscoveryLink program={program} />
      <RemoveProgram programId={program.id} name={scope.name} />
    </div>
  );
}

/** Upload an edited scope file for this program (same id). Asks for the password. */
function ReplaceScope({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (file: File) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      } catch (e) {
        throw new Error('The scope file is not valid JSON', { cause: e });
      }
      return api.updateScope(programId, parsed);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['programs'] }),
  });
  return (
    <div className="flex flex-col items-end gap-1">
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:border-line-hot hover:text-ink">
        <Upload className="h-4 w-4" aria-hidden /> Replace scope file
        <input type="file" accept=".json" className="sr-only" aria-label="Scope file" onChange={(e) => e.target.files?.[0] && save.mutate(e.target.files[0])} />
      </label>
      {save.isSuccess && <span className="text-xs text-good">Scope saved</span>}
      <ErrorNote error={save.error} />
    </div>
  );
}

/** Hosts seen outside the scope: listed on Discovery, where you add or ignore them. */
function DiscoveryLink({ program }: { program: Program }) {
  const list = useQuery({ queryKey: ['program', program.id, 'scope-suggestions'], queryFn: () => api.scopeSuggestions(program.id) });
  const n = (list.data ?? []).filter((h) => !h.thirdParty).length;
  return (
    <Panel title="Hosts seen outside the scope" className="mt-4">
      <p className="text-sm text-dim">
        {n ? `${n} host${n === 1 ? '' : 's'} showed up in your proxy, imports or tool results but are outside this scope.` : 'No host outside the scope has shown up yet.'} Only the name and a count are kept. Add one only after the program confirms it is in scope.
      </p>
      <Link to={`/p/${program.id}/discovery`} className="mt-2 inline-block text-sm text-accent hover:underline">Open Discovery →</Link>
    </Panel>
  );
}

const INPUT = 'rounded-lg border border-line bg-raised px-2 py-1.5 text-sm';
const EMPTY_RULES: TestingRules = { requiredHeaders: [] };

/**
 * The program's rules for research traffic (from its policy page): headers
 * every request must carry, a User-Agent and a rate limit. ScopeLace checks
 * captured traffic against them and adds them to anything it builds or sends.
 */
function TestingRulesPanel({ program }: { program: Program }) {
  const qc = useQueryClient();
  const saved = program.scope.testing ?? EMPTY_RULES;
  const [draft, setDraft] = useState<TestingRules | null>(null);
  const r = draft ?? saved;
  const check = useQuery({ queryKey: ['program', program.id, 'testing-check'], queryFn: () => api.testingCheck(program.id) });
  const save = useMutation({
    mutationFn: (t: TestingRules) => {
      const clean: TestingRules = {
        requiredHeaders: t.requiredHeaders.map((h) => ({ name: h.name.trim(), value: h.value.trim() })).filter((h) => h.name || h.value),
        ...(t.userAgent?.trim() && { userAgent: t.userAgent.trim() }),
        ...(t.maxRequestsPerSecond && { maxRequestsPerSecond: t.maxRequestsPerSecond }),
        ...(t.notes?.trim() && { notes: t.notes.trim() }),
      };
      const empty = clean.requiredHeaders.length === 0 && !clean.userAgent && !clean.maxRequestsPerSecond && !clean.notes;
      const { testing: _old, ...rest } = program.scope;
      return api.updateScope(program.id, empty ? rest : { ...rest, testing: clean });
    },
    onSuccess: () => {
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ['programs'] });
      void qc.invalidateQueries({ queryKey: ['program', program.id, 'testing-check'] });
    },
  });
  const set = (patch: { [K in keyof TestingRules]?: TestingRules[K] | undefined }) => setDraft({ ...r, ...patch } as TestingRules);
  const setHeader = (i: number, patch: Partial<{ name: string; value: string }>) => set({ requiredHeaders: r.requiredHeaders.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  const c = check.data;

  return (
    <Panel title={<span className="inline-flex items-center gap-2"><Tag className="h-4 w-4" aria-hidden /> Testing rules</span>} className="mt-4">
      <p className="mb-3 text-sm text-dim">
        Copy these from the program&apos;s policy. Many programs ask for a header such as <code className="font-mono text-ink">X-Bug-Bounty: yourhandle</code> on every request so they can tell your traffic from an attacker&apos;s.
        ScopeLace checks captured traffic against them and adds them to every request it builds. Set them in your proxy too (Caido: <em>Match &amp; Replace</em>, add a request header).
      </p>
      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <div className="space-y-3">
          <div>
            <div className="mb-1 text-xs text-dim">Required headers</div>
            {r.requiredHeaders.length === 0 && <p className="mb-2 text-sm text-faint">None.</p>}
            {r.requiredHeaders.map((h, i) => (
              <div key={i} className="mb-2 flex gap-2">
                <input aria-label={`Header ${i + 1} name`} value={h.name} onChange={(e) => setHeader(i, { name: e.target.value })} placeholder="X-Bug-Bounty" className={`${INPUT} w-48 font-mono`} />
                <input aria-label={`Header ${i + 1} value`} value={h.value} onChange={(e) => setHeader(i, { value: e.target.value })} placeholder="your handle" className={`${INPUT} min-w-0 flex-1 font-mono`} />
                <Button aria-label={`Remove header ${i + 1}`} onClick={() => set({ requiredHeaders: r.requiredHeaders.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
              </div>
            ))}
            <Button onClick={() => set({ requiredHeaders: [...r.requiredHeaders, { name: '', value: '' }] })} disabled={r.requiredHeaders.length >= 10}>
              <Plus className="h-4 w-4" aria-hidden /> Add header
            </Button>
          </div>
          <label className="block text-xs text-dim">
            User-Agent (only if the program asks for one)
            <input value={r.userAgent ?? ''} onChange={(e) => set({ userAgent: e.target.value })} placeholder="e.g. Mozilla/5.0 … yourhandle@program" className={`${INPUT} mt-1 block w-full font-mono`} />
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="text-xs text-dim">
              Rate limit (requests per second)
              <input type="number" min={0.1} max={100} step={0.1} value={r.maxRequestsPerSecond ?? ''} onChange={(e) => set({ maxRequestsPerSecond: e.target.value ? Number(e.target.value) : undefined })} placeholder="none set" className={`${INPUT} mt-1 block w-40 font-mono`} />
            </label>
          </div>
          <label className="block text-xs text-dim">
            Other rules to remember
            <textarea value={r.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} rows={2} placeholder="e.g. no automated scanners on /checkout; use only accounts you created" className={`${INPUT} mt-1 block w-full`} />
          </label>
          <div className="flex items-center gap-2">
            <Button tone="primary" disabled={!draft || save.isPending} onClick={() => save.mutate(r)}>Save rules</Button>
            {draft && <Button onClick={() => setDraft(null)}>Discard changes</Button>}
            {save.isSuccess && !draft && <span className="text-xs text-good">Saved</span>}
          </div>
          <ErrorNote error={save.error} />
        </div>
        <div className="rounded-lg border border-line bg-raised p-3 text-sm">
          <div className="eyebrow mb-2 !text-[10px]">Captured traffic</div>
          {!c || c.headers.length === 0 ? (
            <p className="text-faint">Add a required header or User-Agent to check your traffic against it.</p>
          ) : c.checked === 0 ? (
            <p className="text-faint">No traffic captured yet.</p>
          ) : (
            <>
              <p className={c.failing ? 'text-warn' : 'text-good'}>
                {c.failing ? `${c.failing} of ${c.checked} requests break these rules` : `All ${c.checked} requests follow these rules`}
              </p>
              <ul className="mt-2 space-y-1 text-xs">
                {c.headers.map((h) => (
                  <li key={h.name} className="flex justify-between gap-2">
                    <span className="truncate font-mono text-ink">{h.name}</span>
                    <span className={h.missing + h.wrongValue ? 'text-warn' : 'text-dim'}>
                      {h.missing + h.wrongValue === 0 ? 'ok' : [h.missing && `${h.missing} missing`, h.wrongValue && `${h.wrongValue} other value`].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
              {c.failing > 0 && <p className="mt-2 text-xs text-dim">Requests captured before you set the header stay as they were. Set it in your proxy and new traffic will pass.</p>}
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}

const NOISE: { kind: NoiseKind; label: string; hint: string }[] = [
  { kind: 'static', label: 'Images, fonts, stylesheets and media', hint: 'JavaScript and HTML are always kept: they map the surface and can hold secrets.' },
  { kind: 'telemetry', label: 'Analytics, tag managers and monitoring beacons', hint: 'Google Analytics, Segment, Hotjar, Datadog RUM and similar, plus /collect and /beacon paths.' },
  { kind: 'preflight', label: 'CORS preflight (OPTIONS) requests', hint: 'Keep these when you are testing CORS.' },
];

/** In-scope noise to skip on every import: files, Caido sync, drop folder and the browser extension. */
function CaptureFiltersPanel({ program }: { program: Program }) {
  const qc = useQueryClient();
  const skip = new Set(program.scope.capture?.skip ?? []);
  const save = useMutation({
    mutationFn: (next: Set<NoiseKind>) => {
      const { capture: _old, ...rest } = program.scope;
      return api.updateScope(program.id, next.size ? { ...rest, capture: { skip: NOISE.map((n) => n.kind).filter((k) => next.has(k)) } } : rest);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['programs'] }),
  });
  return (
    <Panel title={<span className="inline-flex items-center gap-2"><Filter className="h-4 w-4" aria-hidden /> Capture filters</span>} className="mt-4">
      <p className="mb-3 text-sm text-dim">
        Out-of-scope traffic is always refused. These filters also skip in-scope noise, so the inventory stays about the application. Skipped requests are counted on each import, never stored. They apply to every source: files, Caido, the drop folder and the browser extension (<em>Load program scope</em> copies them there).
      </p>
      <div className="space-y-2">
        {NOISE.map((n) => (
          <label key={n.kind} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={skip.has(n.kind)}
              disabled={save.isPending}
              onChange={(e) => {
                const next = new Set(skip);
                if (e.target.checked) next.add(n.kind);
                else next.delete(n.kind);
                save.mutate(next);
              }}
            />
            <span>
              Skip {n.label.toLowerCase()}
              <span className="block text-xs text-faint">{n.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <ErrorNote error={save.error} />
    </Panel>
  );
}
