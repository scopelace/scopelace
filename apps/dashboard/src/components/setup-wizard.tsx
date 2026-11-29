import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type NoiseKind, type PlatformScope, type ProgramFocus, type ScopeDraft, scopeDraftApi, scopeImportApi, type ScopeRule } from '../lib/api';
import { Button, cn, ErrorNote } from './ui';

/*
 * Guided program setup: who authorized the testing, which targets, the
 * program's rules for research traffic, and what noise to skip. It writes the
 * same scope file the advanced path takes, and shows it before creating.
 */

const STEPS = ['Authorization', 'Targets', 'Rules', 'Review'] as const;
const INPUT = 'mt-1 block w-full rounded-lg border border-line bg-raised px-2.5 py-1.5 text-sm text-ink';

export const slug = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'program';

/**
 * One target line as a scope rule: "app.example.com", "*.example.com",
 * "127.0.0.1:3000", "https://shop.example.com/api/". Returns an error text
 * when the line cannot be a target.
 */
export function parseTarget(line: string, kind: 'include' | 'exclude'): ScopeRule | string {
  const raw = line.trim();
  if (!raw) return 'Empty line';
  // Browsers' URL parsers differ on odd input, so check the shape first.
  if (/\s/.test(raw) || !/^([a-z]+:\/\/)?(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?(\/\S*)?$/i.test(raw)) return `"${raw}" is not a host or URL`;
  const wildcard = raw.replace(/^[a-z]+:\/\//i, '').startsWith('*.');
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw.replace('*.', 'wildcard-placeholder.') : `http://${raw.replace('*.', 'wildcard-placeholder.')}`);
  } catch {
    return `"${raw}" is not a host or URL`;
  }
  const host = u.hostname.toLowerCase().replace('wildcard-placeholder.', wildcard ? '*.' : '');
  const rule: ScopeRule = { kind, host };
  if (u.pathname && u.pathname !== '/') rule.paths = [u.pathname];
  const explicitScheme = /^([a-z]+):\/\//i.exec(raw)?.[1]?.toLowerCase();
  if (explicitScheme === 'http' || explicitScheme === 'https') rule.schemes = [explicitScheme];
  if (u.port) {
    rule.ports = [Number(u.port)];
    if (!rule.schemes && kind === 'include') rule.schemes = ['http', 'https'];
  }
  return rule;
}

interface Draft {
  name: string;
  source: string;
  confirmedBy: string;
  expiresAt: string;
  allowsActiveTesting: boolean;
  include: string;
  exclude: string;
  headers: { name: string; value: string }[];
  rate: string;
  skip: Set<NoiseKind>;
  /** The targets are not known yet: start in Discovery. */
  discovery?: boolean;
  /** Who is testing: shapes the local model's suggestions and which rule packs come first. */
  focus?: ProgramFocus;
}

export const FOCUS_CHOICES: { id: ProgramFocus; label: string; hint: string }[] = [
  { id: 'security', label: 'Security research', hint: 'Access control, identity, input handling, business logic. Bug bounty or pentest.' },
  { id: 'qa', label: 'QA', hint: 'Functional checks: validation, status codes, error handling, contract changes, regressions.' },
  { id: 'both', label: 'Both', hint: 'A mixed team: security ideas first, then functional ones, each labelled.' },
];
const FOCUS_KEY = 'scopelace.focus';
const lastFocus = (): ProgramFocus => {
  try {
    const v = localStorage.getItem(FOCUS_KEY);
    return v === 'qa' || v === 'both' ? v : 'security';
  } catch {
    return 'security';
  }
};

export function buildScope(d: Draft, today: string) {
  const rules: (ScopeRule | string)[] = [
    ...d.exclude.split(/\n|,/).filter((l) => l.trim()).map((l) => parseTarget(l, 'exclude')),
    ...d.include.split(/\n|,/).filter((l) => l.trim()).map((l) => parseTarget(l, 'include')),
  ];
  const errors = rules.filter((r): r is string => typeof r === 'string');
  const headers = d.headers.filter((h) => h.name.trim() && h.value.trim()).map((h) => ({ name: h.name.trim(), value: h.value.trim() }));
  const rate = Number(d.rate);
  const scope = {
    schemaVersion: 1,
    id: slug(d.name),
    name: d.name.trim(),
    authorization: {
      source: d.source.trim(),
      confirmedBy: d.confirmedBy.trim(),
      confirmedAt: today,
      ...(d.expiresAt && { expiresAt: d.expiresAt }),
      allowsActiveTesting: d.allowsActiveTesting,
    },
    rules: rules.filter((r): r is ScopeRule => typeof r !== 'string'),
    killSwitch: false,
    ...(d.discovery && { discovery: true }),
    ...(d.focus && d.focus !== 'security' && { focus: d.focus }),
    ...((headers.length || rate > 0) && { testing: { requiredHeaders: headers, ...(rate > 0 && { maxRequestsPerSecond: rate }) } }),
    ...(d.skip.size && { capture: { skip: (['static', 'telemetry', 'preflight'] as NoiseKind[]).filter((k) => d.skip.has(k)) } }),
  };
  return { scope, errors };
}

export function SetupWizard() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>({
    name: '',
    source: '',
    confirmedBy: '',
    expiresAt: '',
    allowsActiveTesting: false,
    include: '',
    exclude: '',
    headers: [],
    rate: '',
    skip: new Set<NoiseKind>(['static', 'telemetry']),
    discovery: false,
    focus: lastFocus(),
  });
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const today = new Date().toISOString().slice(0, 10);
  const { scope, errors } = buildScope(d, today);
  const create = useMutation({
    mutationFn: () => api.createProgram(scope),
    onSuccess: async (p) => {
      try {
        localStorage.setItem(FOCUS_KEY, d.focus ?? 'security');
      } catch {
        /* remembered only as a convenience */
      }
      await qc.invalidateQueries({ queryKey: ['programs'] });
      navigate(`/p/${p.id}/${scope.discovery ? 'discovery' : 'import'}`);
    },
  });
  const ok = [
    d.name.trim().length > 0 && d.source.trim().length >= 3 && d.confirmedBy.trim().length > 0,
    (d.discovery || scope.rules.some((r) => r.kind === 'include')) && errors.length === 0,
    d.headers.every((h) => (h.name.trim() === '') === (h.value.trim() === '')),
    true,
  ];

  const [policy, setPolicy] = useState('');
  const [drafted, setDrafted] = useState<ScopeDraft | null>(null);
  const read = useMutation({
    mutationFn: () => scopeDraftApi.draft(policy),
    onSuccess: (r) => {
      setDrafted(r);
      setD({
        ...d,
        name: d.name || r.name,
        source: d.source || 'Program policy (pasted into the setup)',
        include: r.include.map((t) => t.target).join('\n'),
        exclude: r.exclude.map((t) => t.target).join('\n'),
        headers: r.requiredHeaders.length ? r.requiredHeaders : d.headers,
        rate: r.maxRequestsPerSecond ? String(r.maxRequestsPerSecond) : d.rate,
      });
    },
  });

  const [exported, setExported] = useState('');
  const [platform, setPlatform] = useState<PlatformScope | null>(null);
  const fromPlatform = useMutation({
    mutationFn: () => scopeImportApi.read(exported),
    onSuccess: (r) => {
      setPlatform(r);
      setD({
        ...d,
        name: d.name || r.name,
        source: d.source || r.url || `${r.platform} scope export`,
        include: r.include.join('\n'),
        exclude: r.exclude.join('\n'),
      });
    },
  });
  const loadFile = (f: File | undefined) => {
    if (f) void f.text().then(setExported);
  };

  return (
    <div>
      {step === 0 && (
        <fieldset className="mb-4">
          <legend className="mb-2 text-sm font-medium text-ink">Who is testing?</legend>
          <div role="radiogroup" aria-label="Who is testing" className="grid gap-2 sm:grid-cols-3">
            {FOCUS_CHOICES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={(d.focus ?? 'security') === c.id}
                onClick={() => set({ focus: c.id })}
                className={cn('rounded-lg border p-3 text-left', (d.focus ?? 'security') === c.id ? 'border-accent/60 bg-accent/10' : 'border-line hover:border-dim')}
              >
                <span className="block text-sm font-medium text-ink">{c.label}</span>
                <span className="mt-0.5 block text-xs text-dim">{c.hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-faint">It shapes what the local model suggests and which rule packs come first. You can change it later in Settings.</p>
        </fieldset>
      )}
      {step === 0 && d.focus !== 'qa' && (
        <details className="mb-2 rounded-lg border border-line bg-raised/40 p-3 text-sm" open>
          <summary className="cursor-pointer text-dim">Import the scope from the platform (HackerOne, Bugcrowd, Intigriti, YesWeHack)</summary>
          <p className="mt-2 text-xs text-faint">
            HackerOne: program page → <b>Scope</b> → <b>Download CSV</b>. Any platform: one program&apos;s entry from the community <i>bounty-targets-data</i> JSON, or HackerOne&apos;s API scope JSON. Read exactly, no model; mobile apps and source code are listed apart. Nothing is saved until you create the program.
          </p>
          <textarea aria-label="Platform scope export" className={`${INPUT} font-mono text-xs`} rows={4} value={exported} onChange={(e) => setExported(e.target.value)} placeholder={'identifier,asset_type,instruction,eligible_for_bounty,eligible_for_submission,…\n*.example.com,WILDCARD,…'} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button disabled={exported.trim().length < 10 || fromPlatform.isPending} onClick={() => fromPlatform.mutate()}>Read the export</Button>
            <label className="cursor-pointer rounded-md border border-line px-2.5 py-1.5 text-xs text-dim hover:text-ink">
              Choose a file…
              <input type="file" accept=".csv,.json,text/csv,application/json" className="sr-only" onChange={(e) => loadFile(e.target.files?.[0])} />
            </label>
            {platform && <span className="text-xs text-good">From {platform.platform}: {platform.include.length} in scope, {platform.exclude.length} out of scope{platform.skipped.length ? `, ${platform.skipped.length} non-web assets set aside` : ''}</span>}
          </div>
          {platform && platform.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-warn">{platform.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          {platform && platform.skipped.length > 0 && <p className="mt-2 text-xs text-dim"><b>Not web targets (test them with other tools):</b> {platform.skipped.slice(0, 12).map((s) => `${s.target} (${s.type})`).join(', ')}</p>}
          {platform && platform.notes.length > 0 && (
            <details className="mt-2 text-xs text-dim"><summary className="cursor-pointer">Program notes per target ({platform.notes.length})</summary><ul className="mt-1 list-disc pl-5">{platform.notes.slice(0, 40).map((n) => <li key={n}>{n}</li>)}</ul></details>
          )}
          <ErrorNote error={fromPlatform.error} />
        </details>
      )}
      {step === 0 && d.focus !== 'qa' && (
        <details className="mb-4 rounded-lg border border-line bg-raised/40 p-3 text-sm">
          <summary className="cursor-pointer text-dim">Fill it in from the program&apos;s policy (local model, optional)</summary>
          <p className="mt-2 text-xs text-faint">Paste the scope and rules from the program page. The local model proposes targets, exclusions, required headers and a rate limit; nothing is saved until you create the program. Check every line against the policy: models make mistakes.</p>
          <textarea aria-label="Program policy" className={`${INPUT} font-mono text-xs`} rows={6} value={policy} onChange={(e) => setPolicy(e.target.value)} placeholder="In scope: *.example.com, api.example.com … Out of scope: … Rules: include the header X-Bug-Bounty: <username> …" />
          <div className="mt-2 flex items-center gap-2">
            <Button disabled={policy.trim().length < 40 || read.isPending} onClick={() => read.mutate()}>{read.isPending ? 'Reading…' : 'Read with the local model'}</Button>
            {drafted && <span className="text-xs text-good">Filled in from {drafted.model}: {drafted.include.length} targets, {drafted.exclude.length} exclusions</span>}
          </div>
          {drafted && drafted.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-warn">{drafted.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          {drafted?.notes && <p className="mt-2 whitespace-pre-wrap text-xs text-dim"><b>Other rules from the policy:</b> {drafted.notes}</p>}
          <ErrorNote error={read.error} />
        </details>
      )}
      <ol className="mb-5 flex flex-wrap gap-2" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs', i === step ? 'border-accent/60 bg-accent/10 text-ink' : i < step ? 'border-line text-good' : 'border-line text-faint')}>
            {i < step ? <Check className="h-3 w-3" aria-hidden /> : <span className="font-mono">{i + 1}</span>} {s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="space-y-3">
          <p className="text-sm text-dim">ScopeLace only stores traffic for targets you are allowed to test. Write down where that permission comes from.</p>
          <label className="block text-sm text-dim">Program name<input className={INPUT} value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="My app (local)" /></label>
          {d.name && <p className="text-xs text-faint">Program id: <code className="font-mono">{slug(d.name)}</code></p>}
          <label className="block text-sm text-dim">Where the permission comes from<input className={INPUT} value={d.source} onChange={(e) => set({ source: e.target.value })} placeholder="Own app on this machine · or the program's policy URL" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-dim">Confirmed by<input className={INPUT} value={d.confirmedBy} onChange={(e) => set({ confirmedBy: e.target.value })} placeholder="your name or handle" /></label>
            <label className="block text-sm text-dim">Valid until (optional)<input type="date" className={INPUT} value={d.expiresAt} min={today} onChange={(e) => set({ expiresAt: e.target.value })} /></label>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={d.allowsActiveTesting} onChange={(e) => set({ allowsActiveTesting: e.target.checked })} />
            <span>The permission covers active testing (tools that send requests), not only browsing<span className="block text-xs text-faint">Leave it off if you are unsure. It is recorded with the program and shown on reports.</span></span>
          </label>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-3">
          <p className="text-sm text-dim">One target per line: a host, a host with port, a wildcard or a URL with a path. Anything else is refused before it is stored.</p>
          <label className="flex items-start gap-2 rounded-lg border border-line bg-raised/40 p-3 text-sm">
            <input type="checkbox" className="mt-1" checked={d.discovery} onChange={(e) => set({ discovery: e.target.checked })} />
            <span>
              Not sure yet: start in <b>Discovery</b>
              <span className="block text-xs text-faint">Browse the target with your proxy first. Hosts it sees are listed by name only, nothing is stored, and you add the ones the program covers. Targets you list here are in scope from the start.</span>
            </span>
          </label>
          <label className="block text-sm text-dim">
            In scope
            <textarea aria-label="In scope" className={`${INPUT} font-mono`} rows={4} value={d.include} onChange={(e) => set({ include: e.target.value })} placeholder={'127.0.0.1:3000\napp.example.com\n*.api.example.com\nhttps://shop.example.com/api/'} />
          </label>
          <label className="block text-sm text-dim">
            Never (exclusions win)
            <textarea className={`${INPUT} font-mono`} rows={2} value={d.exclude} onChange={(e) => set({ exclude: e.target.value })} placeholder={'accounts.example.com\nshop.example.com/payments/'} />
          </label>
          {errors.length > 0 && <ul className="text-xs text-bad">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          {scope.rules.length > 0 && (
            <ul className="space-y-0.5 text-xs">
              {scope.rules.map((r, i) => (
                <li key={i} className="font-mono">
                  <span className={r.kind === 'include' ? 'text-good' : 'text-bad'}>{r.kind}</span> {r.host}
                  <span className="text-faint">{r.ports ? `:${r.ports.join(',')}` : ''}{r.paths ? ` ${r.paths.join(', ')}` : ''}{r.schemes ? ` (${r.schemes.join('/')})` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div>
            <div className="text-sm text-dim">Headers the program asks for on every request (optional)</div>
            <p className="text-xs text-faint">For example <code className="font-mono">X-Bug-Bounty: yourhandle</code>. ScopeLace checks your captured traffic for them.</p>
            {d.headers.map((h, i) => (
              <div key={i} className="mt-2 flex gap-2">
                <input aria-label={`Header ${i + 1} name`} className="w-44 rounded-lg border border-line bg-raised px-2 py-1.5 font-mono text-sm" value={h.name} onChange={(e) => set({ headers: d.headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="X-Bug-Bounty" />
                <input aria-label={`Header ${i + 1} value`} className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 font-mono text-sm" value={h.value} onChange={(e) => set({ headers: d.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} placeholder="yourhandle" />
              </div>
            ))}
            <Button className="mt-2" onClick={() => set({ headers: [...d.headers, { name: '', value: '' }] })} disabled={d.headers.length >= 10}>Add header</Button>
          </div>
          <label className="block text-sm text-dim sm:w-64">Rate limit, requests per second (optional)<input type="number" min={0.1} step={0.1} className={INPUT} value={d.rate} onChange={(e) => set({ rate: e.target.value })} placeholder="none" /></label>
          <fieldset className="space-y-1.5 text-sm">
            <legend className="mb-1 text-dim">Skip noise on capture</legend>
            {([['static', 'Images, fonts, stylesheets and media'], ['telemetry', 'Analytics and monitoring beacons'], ['preflight', 'CORS preflight requests']] as [NoiseKind, string][]).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2">
                <input type="checkbox" checked={d.skip.has(k)} onChange={(e) => { const s = new Set(d.skip); if (e.target.checked) s.add(k); else s.delete(k); set({ skip: s }); }} />
                {label}
              </label>
            ))}
          </fieldset>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <p className="text-sm text-dim">This is the scope file that will be saved. You can change it later on Scope &amp; Targets (it asks for your password).</p>
          <pre className="max-h-72 overflow-auto rounded-lg border border-line bg-raised p-3 font-mono text-xs text-ink">{JSON.stringify(scope, null, 2)}</pre>
          <ErrorNote error={create.error} />
        </div>
      )}

      <div className="mt-5 flex items-center gap-2">
        {step > 0 && <Button onClick={() => setStep(step - 1)}><ChevronLeft className="h-4 w-4" aria-hidden /> Back</Button>}
        {step < STEPS.length - 1 ? (
          <Button tone="primary" disabled={!ok[step]} onClick={() => setStep(step + 1)}>Next <ChevronRight className="h-4 w-4" aria-hidden /></Button>
        ) : (
          <Button tone="primary" disabled={create.isPending} onClick={() => create.mutate()}>Create this program</Button>
        )}
      </div>
    </div>
  );
}
