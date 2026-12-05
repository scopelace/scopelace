import { useQuery } from '@tanstack/react-query';
import { Download, PencilLine, Printer } from 'lucide-react';
import { ReportExport } from '../components/report-export';
import { StoryPanel } from '../components/story-panel';
import { SUBMISSION_PLATFORMS, SubmissionEditor } from '../components/submission-editor';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, cn, ErrorNote, PageHeader, Panel, Stat } from '../components/ui';
import { api, findingsApi, type Report, type RetestVerdict, type TestResult, type PocBlock } from '../lib/api';
import { RESULT, STATE } from '../lib/results';

const SEV = ['critical', 'high', 'medium', 'low', 'info'];
const SEV_TONE: Record<string, string> = { critical: 'text-bad font-bold', high: 'text-bad', medium: 'text-warn', low: 'text-accent', info: 'text-dim' };
const STATUS_LABEL: Record<string, string> = { todo: 'not done', doing: 'in progress', done: 'done', na: 'n/a' };
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '—');
const RETEST: Record<RetestVerdict, [string, string]> = {
  fixed: ['Fixed on retest', 'border-good/50 text-good'],
  open: ['Still open on retest', 'border-bad/50 text-bad'],
  changed: ['Changed: check by hand', 'border-warn/50 text-warn'],
  'not-retested': ['Not retested', 'border-line text-dim'],
  'no-proof': ['No proof to retest', 'border-line text-faint'],
};
const WORDS = {
  security: { title: 'Security assessment', findings: 'Findings', none: 'No confirmed findings.', confirmed: 'Confirmed findings' },
  qa: { title: 'QA test report', findings: 'Defects', none: 'No confirmed defects.', confirmed: 'Confirmed defects' },
  both: { title: 'Security and QA report', findings: 'Findings and defects', none: 'No confirmed findings or defects.', confirmed: 'Confirmed' },
};

function RetestBadge({ f }: { f: Report['findings'][number] }) {
  if (!f.retest || f.retest.verdict === 'no-proof') return null;
  const [label, tone] = RETEST[f.retest.verdict];
  return <span title={`${f.retest.reason}${f.retest.at ? ` (${day(f.retest.at)})` : ''}`} className={cn('rounded border px-1.5 py-0.5 text-[11px]', tone)}>{label}{f.retest.at ? ` · ${day(f.retest.at)}` : ''}</span>;
}

/** Every confirmed finding on one screen: severity, where, evidence and retest. Click to jump. */
function AtAGlance({ r, sev, setSev, title }: { r: Report; sev: string | null; setSev: (s: string | null) => void; title: string }) {
  const shown = r.findings.filter((f) => !sev || f.severity === sev);
  return (
    <Panel title={`${title} at a glance`} action={
      <div className="flex flex-wrap gap-1 print:hidden" role="group" aria-label="Filter by severity">
        {SEV.filter((x) => r.summary.bySeverity[x]).map((x) => (
          <button key={x} type="button" aria-pressed={sev === x} onClick={() => setSev(sev === x ? null : x)} className={cn('rounded-full border px-2.5 py-0.5 text-xs', sev === x ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
            <span className={SEV_TONE[x]}>{x}</span> {r.summary.bySeverity[x]}
          </button>
        ))}
      </div>
    }>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label={`${title} at a glance`}>
          <thead className="text-left text-xs text-dim"><tr><th className="pb-1 pr-2 font-normal">#</th><th className="pb-1 pr-2 font-normal">Severity</th><th className="pb-1 pr-2 font-normal">Title</th><th className="pb-1 pr-2 font-normal">Endpoint</th><th className="pb-1 pr-2 font-normal">Evidence</th><th className="pb-1 font-normal">Retest</th></tr></thead>
          <tbody>
            {shown.map((f) => (
              <tr key={f.id} className="border-t border-line align-top">
                <td className="py-1.5 pr-2 font-mono text-xs text-faint">{f.n}</td>
                <td className={cn('pr-2 text-xs uppercase', SEV_TONE[f.severity])}>{f.severity}{f.cvssScore != null && <span className="ml-1 normal-case text-faint">{f.cvssScore.toFixed(1)}</span>}</td>
                <td className="pr-2"><a href={`#finding-${f.n}`} className="text-ink hover:text-accent hover:underline">{f.title}</a></td>
                <td className="max-w-64 truncate pr-2 font-mono text-xs text-dim" title={f.endpoint}>{f.endpoint}</td>
                <td className={cn('pr-2 text-xs', f.evidenceLevel === 'demonstrated' ? 'text-good' : 'text-warn')}>{f.evidenceLevel === 'demonstrated' ? 'Demonstrated' : 'By hand'}</td>
                <td><RetestBadge f={f} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** QA: each endpoint's result. Passed means tested with no confirmed defect. */
function TestResults({ r, programId }: { r: Report; programId: string }) {
  const [only, setOnly] = useState<TestResult | null>(null);
  const [text, setText] = useState('');
  const n = (k: TestResult) => r.testResults.filter((t) => t.result === k).length;
  const total = r.testResults.length || 1;
  const needle = text.trim().toLowerCase();
  const rows = r.testResults.filter((t) => (only ? t.result === only : t.result !== 'not-run') && (!needle || `${t.endpoint} ${t.host} ${t.defects.join(' ')} ${t.tester ?? ''}`.toLowerCase().includes(needle)));
  const keys = Object.keys(RESULT) as TestResult[];
  return (
    <Panel title="Test results" action={<span className="flex gap-3 print:hidden"><Link to={`/p/${programId}/test-runs`} className="text-xs text-accent hover:underline">Save or compare runs</Link><a href={`/api/programs/${programId}/report/junit.xml`} download className="text-xs text-accent hover:underline">JUnit XML for CI</a></span>}>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-raised" aria-hidden>
        {keys.map((k) => n(k) > 0 && <span key={k} style={{ width: `${(n(k) / total) * 100}%`, background: RESULT[k][2] }} />)}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Filter by result">
        {keys.map((k) => (
          <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(only === k ? null : k)} className={cn('rounded-full border px-2.5 py-0.5', only === k ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
            <span className={RESULT[k][1]}>{RESULT[k][0]}</span> <span className="font-mono">{n(k)}</span>
          </button>
        ))}
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter" aria-label="Filter test results" className="ml-auto w-40 rounded-md border border-line bg-raised px-2 py-1 text-ink print:hidden" />
      </div>
      <p className="mt-1.5 text-[11px] text-faint">Passed: marked tested, no confirmed defect. Failed: a confirmed defect. Set the status on each endpoint or in Endpoint queue.{!only && n('not-run') > 0 && ` ${n('not-run')} not run are left out of the table; pick “Not run” to list them.`}</p>
      <div className="mt-2 max-h-[28rem] overflow-auto print:max-h-none">
        <table className="w-full text-sm" aria-label="Test results">
          <thead className="sticky top-0 bg-panel text-left text-xs text-dim"><tr><th className="pb-1 pr-2 font-normal">Endpoint</th><th className="pb-1 pr-2 font-normal">Host</th><th className="pb-1 pr-2 font-normal">Result</th><th className="pb-1 pr-2 font-normal">Defects</th><th className="pb-1 font-normal">Tester</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={`${t.host} ${t.endpoint}`} className="border-t border-line align-top">
                <td className="py-1 pr-2 font-mono text-xs text-ink">{t.endpoint}</td>
                <td className="pr-2 text-xs text-faint">{t.host}</td>
                <td className={cn('pr-2 text-xs', RESULT[t.result][1])}>{RESULT[t.result][0]}</td>
                <td className="pr-2 text-xs text-dim">{t.defects.join('; ')}</td>
                <td className="text-xs text-dim">{t.tester ?? ''}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-2 text-sm text-dim">Nothing matches.</td></tr>}
          </tbody>
        </table>
      </div>
      {r.testRuns && r.testRuns.length > 0 && (
        <div className="mt-4 min-w-0">
          <div className="text-xs font-medium text-ink">Test runs, oldest first <span className="font-normal text-faint">(endpoints and test cases together)</span></div>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full text-sm" aria-label="Test runs">
              <thead className="text-left text-xs text-dim"><tr><th className="pb-1 pr-2 font-normal">Run</th><th className="pb-1 pr-2 font-normal">Saved</th><th className="pb-1 pr-2 font-normal">Results</th>{keys.map((k) => <th key={k} className="pb-1 pr-2 text-right font-normal">{RESULT[k][0]}</th>)}<th className="pb-1 pr-2 font-normal">Gate</th><th className="pb-1 font-normal">Decision</th></tr></thead>
              <tbody>
                {r.testRuns.map((t) => {
                  const all = Object.fromEntries(keys.map((k) => [k, (t.counts[k] ?? 0) + (t.caseCounts?.[k] ?? 0)])) as Record<TestResult, number>;
                  const sum = Object.values(all).reduce((a, b) => a + b, 0) || 1;
                  return (
                    <tr key={`${t.name} ${t.at}`} className="border-t border-line">
                      <td className="py-1 pr-2 text-ink">{t.name}</td>
                      <td className="pr-2 text-xs text-faint">{day(t.at)}</td>
                      <td className="w-32 pr-2"><div className="flex h-2 overflow-hidden rounded-full bg-raised" aria-hidden>{keys.map((k) => all[k] > 0 && <span key={k} style={{ width: `${(all[k] / sum) * 100}%`, background: RESULT[k][2] }} />)}</div></td>
                      {keys.map((k) => { const v = (t.counts[k] ?? 0) + (t.caseCounts?.[k] ?? 0); return <td key={k} className={cn('pr-2 text-right font-mono text-xs', v ? RESULT[k][1] : 'text-faint')}>{v}</td>; })}
                      <td className={cn('pr-2 text-xs', t.gate === 'go' ? 'text-good' : t.gate === 'no-go' ? 'text-bad' : 'text-faint')}>{t.gate === 'go' ? 'met' : t.gate === 'no-go' ? 'not met' : '—'}</td>
                      <td className="text-xs text-dim">{t.decision ? `${t.decision === 'go' ? 'Go' : 'No-go'}${t.signedBy ? ` · ${t.signedBy}` : ''}` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Panel>
  );
}

/** The test case library with each case's latest result. */
function TestCasesPanel({ r, programId }: { r: Report; programId: string }) {
  const cases = r.testCases ?? [];
  const [only, setOnly] = useState<TestResult | null>(null);
  const keys = (Object.keys(RESULT) as TestResult[]).filter((k) => k !== 'in-progress');
  const n = (k: TestResult) => cases.filter((c) => c.result === k).length;
  const rows = cases.filter((c) => !only || c.result === only);
  return (
    <Panel title={`Test cases (${cases.length})`} action={<Link to={`/p/${programId}/test-cases`} className="text-xs text-accent hover:underline print:hidden">Open test cases</Link>}>
      <div className="flex flex-wrap gap-1.5 text-xs" role="group" aria-label="Filter test cases by result">
        {keys.map((k) => <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(only === k ? null : k)} className={cn('rounded-full border px-2.5 py-0.5', only === k ? 'border-accent bg-accent/10 text-ink' : 'border-line text-dim')}><span className={RESULT[k][1]}>{RESULT[k][0]}</span> <span className="font-mono">{n(k)}</span></button>)}
      </div>
      <div className="mt-2 max-h-[28rem] overflow-auto print:max-h-none">
        <table className="w-full text-sm" aria-label="Test cases">
          <thead className="sticky top-0 bg-panel text-left text-xs text-dim"><tr><th className="pb-1 pr-2 font-normal">Case</th><th className="pb-1 pr-2 font-normal">Title</th><th className="pb-1 pr-2 font-normal">Suites</th><th className="pb-1 pr-2 font-normal">Result</th><th className="pb-1 font-normal">Defect</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.ref} className="border-t border-line align-top">
                <td className="py-1 pr-2 font-mono text-xs text-faint">{c.ref}</td>
                <td className="pr-2"><div className="text-ink">{c.title}</div>{c.endpoint && <div className="font-mono text-[11px] text-faint">{c.endpoint}</div>}</td>
                <td className="pr-2 text-xs text-dim">{c.tags.join(', ')}</td>
                <td className={cn('pr-2 text-xs', RESULT[c.result][1])}>{RESULT[c.result][0]}{c.actual && <div className="text-dim">{c.actual}</div>}</td>
                <td className="text-xs text-dim">{c.defect ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** Who asked for what and what came back, one lane per captured request of the proof. */
function ProofSequence({ blocks }: { blocks: PocBlock[] }) {
  const box = 'rounded-md border border-line bg-raised px-2.5 py-1 text-xs';
  return (
    <ol aria-label="Sequence" className="space-y-1.5">
      {blocks.map((b, i) => {
        const [method = '', target = ''] = (b.request.split('\n', 1)[0] ?? '').split(' ');
        const bad = b.role === 'proof';
        return (
          <li key={i} className="flex break-inside-avoid flex-wrap items-center gap-2">
            <span className={box}>{b.identity ?? 'no named user'}</span>
            <span aria-hidden className={cn('h-0.5 w-6', bad ? 'bg-bad' : 'bg-info')} />
            <span className={cn(box, 'break-all font-mono')}>{method} {target.replace(/^https?:\/\/[^/]+/, '')}</span>
            <span aria-hidden className={cn('h-0.5 w-6', bad ? 'bg-bad' : 'bg-info')} />
            <span className={cn(box, 'font-mono', bad && 'border-bad/60')}>{b.status || 'no response'}</span>
            <span className="text-[11px] text-faint">{bad ? 'proof' : 'baseline'}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function ReportPage() {
  const { programId = '' } = useParams();
  const q = useQuery({ queryKey: ['program', programId, 'report'], queryFn: () => api.report(programId) });
  const r = q.data;
  // Which text is open in the editor: a finding id, or "report".
  const [editing, setEditing] = useState<string | null>(null);
  const [sev, setSev] = useState<string | null>(null);
  const w = WORDS[r?.focus ?? 'security'];
  const qa = r ? r.focus !== 'security' : false;

  const [exporting, setExporting] = useState(false);
  const draft = useQuery({ queryKey: ['program', programId, 'report-draft'], queryFn: () => api.draft(programId, 'report', 'report'), enabled: exporting });
  const print = () => {
    void api.reportExported(programId, 'print');
    window.print();
  };

  return (
    <div className="report">
      <PageHeader
        eyebrow="Analyse"
        title="Report"
        subtitle="Confirmed findings, scope and what was covered, ready to review and send. Write each finding as a submission for HackerOne, Bugcrowd, Intigriti or YesWeHack and edit it here with a live preview; edit the whole report the same way. Secrets are masked. Export makes a full, summary or retest version as HTML, Markdown or PDF."
        action={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button onClick={() => setEditing('report')} disabled={!r}><PencilLine className="h-4 w-4" aria-hidden /> Edit the report</Button>
            <Button onClick={() => setExporting((x) => !x)} disabled={!r} aria-expanded={exporting}><Download className="h-4 w-4" aria-hidden /> Export…</Button>
            <Button tone="primary" onClick={print} disabled={!r}><Printer className="h-4 w-4" aria-hidden /> Print / PDF</Button>
          </div>
        }
      />
      <ErrorNote error={q.error} />
      {exporting && r && <ReportExport programId={programId} r={r} edited={Boolean(draft.data?.edited)} onClose={() => setExporting(false)} />}
      {editing && <SubmissionEditor programId={programId} draftKey={editing} onClose={() => { setEditing(null); void q.refetch(); }} />}
      {r && (
        <article aria-label="Report" className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold text-ink">{w.title}: {r.program.name}</h2>
            <p className="text-xs text-faint">Generated by ScopeLace {r.version} on {day(r.generatedAt)} · traffic {day(r.period.from)} to {day(r.period.to)}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={w.confirmed} value={r.summary.confirmed} tone={r.summary.confirmed ? 'bad' : undefined} hint={SEV.filter((s) => r.summary.bySeverity[s]).map((s) => `${r.summary.bySeverity[s]} ${s}`).join(' · ') || 'none'} />
            <Stat label="Coverage" value={`${r.coverage.percent}%`} hint={`${r.coverage.done} of ${r.coverage.total} items`} tone="accent" />
            {qa ? (
              <Stat label="Endpoints tested" value={`${r.testing.tested}/${r.summary.endpoints}`} hint={[r.testing.testing && `${r.testing.testing} in progress`, r.testing.skipped && `${r.testing.skipped} skipped`].filter(Boolean).join(' · ') || undefined} />
            ) : (
              <Stat label="Leads reviewed" value={`${r.leads.done + r.leads.dismissed}/${r.leads.total}`} tone={r.leads.open ? 'warn' : undefined} />
            )}
            <Stat label="Traffic" value={r.summary.requests} hint={`${r.summary.endpoints} endpoints`} />
          </div>
          {(r.summary.unverified > 0 || r.leads.open > 0) && (
            <p role="note" className="rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-sm print:hidden">
              {r.summary.unverified} hypotheses still unverified and {r.leads.open} leads still open. They are not in the report; decide them first if they matter.
            </p>
          )}

          <nav aria-label="On this page" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-raised px-3 py-2 text-xs print:hidden">
            <span className="text-faint">On this page:</span>
            {[
              ['report-glance', 'At a glance', r.findings.length > 0],
              ['report-scope', 'Scope', true],
              ['report-findings', w.findings, true],
              ['report-tests', 'Test results', qa && r.testResults.length > 0],
              ['report-cases', 'Test cases', (r.testCases?.length ?? 0) > 0],
              ['report-plausible', 'Plausible risks', r.plausible.length > 0],
              ['report-log', 'Work log', r.journal.length > 0],
              ['report-coverage', 'Coverage', true],
            ].filter((x) => x[2]).map(([id, label]) => <a key={id as string} href={`#${id as string}`} className="text-accent hover:underline">{label}</a>)}
          </nav>

          {r.findings.length > 0 && <div id="report-glance" className="scroll-mt-4"><AtAGlance r={r} sev={sev} setSev={setSev} title={w.findings} /></div>}

          <div id="report-scope" className="scroll-mt-4">
          <Panel title="Scope and authorization">
            <p className="text-sm text-dim">
              {r.program.authorizationSource} · confirmed by {r.program.confirmedBy}
              {r.program.expiresAt && ` · valid until ${r.program.expiresAt}`}
            </p>
            <ul className="mt-2 space-y-0.5 text-sm">
              {r.program.rules.map((x, i) => (
                <li key={i}><span className={x.kind === 'include' ? 'text-good' : 'text-bad'}>{x.kind === 'include' ? 'In scope' : 'Out of scope'}</span> <code className="font-mono text-xs">{x.target}</code>{x.note && <span className="text-dim"> ({x.note})</span>}</li>
              ))}
            </ul>
          </Panel>
          </div>

          <div id="report-findings" className="scroll-mt-4">
          <Panel title={w.findings}>
            {r.findings.length === 0 && <p className="text-sm text-dim">{w.none}</p>}
            {sev && <p className="mb-2 text-xs text-dim print:hidden">Showing {sev} only. <button type="button" onClick={() => setSev(null)} className="text-accent hover:underline">Show all</button></p>}
            <ol className="space-y-5">
              {r.findings.filter((f) => !sev || f.severity === sev).map((f) => (
                <li key={f.n} id={`finding-${f.n}`} className="scroll-mt-4 break-inside-avoid">
                  <div className="flex flex-wrap items-start gap-2">
                    <h3 className="min-w-0 flex-1 text-base font-semibold text-ink">{f.n}. {f.title}</h3>
                    <Button tone="primary" className="px-2.5 py-1 text-xs print:hidden" onClick={() => setEditing(f.id)}><PencilLine className="h-3.5 w-3.5" aria-hidden /> Write the submission</Button>
                    <WriteUp programId={programId} findingId={f.id} />
                  </div>
                  <p className="mt-0.5 text-xs">
                    <span className={cn('uppercase', SEV_TONE[f.severity])}>{f.severity}</span>
                    <span className="text-dim"> · </span><code className="font-mono text-dim">{f.endpoint}</code>
                    <span className="text-faint"> · {f.origin}</span>
                    <span
                      className={cn('ml-2 rounded border px-1.5 py-0.5 text-[11px]', f.evidenceLevel === 'demonstrated' ? 'border-good/50 text-good' : 'border-warn/50 text-warn')}
                      title={f.evidenceLevel === 'demonstrated' ? 'A captured proof request is linked' : 'Confirmed by hand: no captured request is linked'}
                    >
                      {f.evidenceLevel === 'demonstrated' ? 'Demonstrated' : 'Confirmed by hand'}
                    </span>
                    <span className="ml-1.5"><RetestBadge f={f} /></span>
                    {f.state && f.state !== 'open' && <span className={cn('ml-1.5 rounded border px-1.5 text-[11px]', STATE[f.state][1])}>{STATE[f.state][0]}{f.state === 'fixed' && f.fixedIn ? ` in ${f.fixedIn}` : ''}{f.state === 'verified' && f.verifiedIn ? ` on ${f.verifiedIn}` : ''}{f.reopenCount ? ` · reopened ${f.reopenCount}×` : ''}</span>}
                  </p>
                  {f.background && (<><div className="mt-2 text-xs font-medium text-ink">Background</div><p className="text-sm text-dim">{f.background}</p></>)}
                  <div className="mt-2 text-xs font-medium text-ink">Detail{f.confidence && <span className="ml-2 font-normal text-faint" title="Certain: shown with captured requests. Firm: confirmed by hand.">Confidence: {f.confidence === 'certain' ? 'Certain' : 'Firm'}</span>}</div>
                  <p className="text-sm text-dim">{f.description}</p>
                  {(f.expected || f.actual) && (
                    <dl className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="rounded-md border border-good/30 bg-good/5 px-2.5 py-1.5"><dt className="text-xs font-medium text-good">Expected</dt><dd className="whitespace-pre-wrap text-sm text-ink">{f.expected || '—'}</dd></div>
                      <div className="rounded-md border border-bad/30 bg-bad/5 px-2.5 py-1.5"><dt className="text-xs font-medium text-bad">Actual</dt><dd className="whitespace-pre-wrap text-sm text-ink">{f.actual || '—'}</dd></div>
                    </dl>
                  )}
                  <div className="mt-2 text-xs font-medium text-ink">Steps to reproduce{f.stepsFrom === 'captures' && <span className="font-normal text-faint"> (as captured)</span>}</div>
                  <ol className="ml-5 list-decimal text-sm text-dim">{f.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                  <div className="mt-2 text-xs font-medium text-ink">Evidence</div>
                  <p className="whitespace-pre-wrap text-sm text-dim">{f.evidence || (f.poc.blocks.length ? 'See the proof of concept below.' : '(add the evidence in Findings)')}</p>
                  {f.fix && (<><div className="mt-2 text-xs font-medium text-ink">How to fix</div><p className="text-sm text-dim">{f.fix}</p></>)}
                  {f.poc.blocks.length > 0 && (
                    <div className="mt-2 space-y-2">
                      <ProofSequence blocks={f.poc.blocks} />
                      <div className="text-xs font-medium text-ink">Proof of concept</div>
                      {f.poc.blocks.map((b, i) => (
                        <div key={i} className="rounded-lg border border-line">
                          <div className="border-b border-line px-2 py-1 text-xs text-dim">
                            {i + 1}. <span className={b.role === 'proof' ? 'text-bad' : ''}>{b.role === 'proof' ? 'Proof' : 'Baseline'}</span>{b.identity ? ` as ${b.identity}` : ''}{b.caption ? `: ${b.caption}` : ''}
                            {b.note && <div className="mt-0.5 text-faint">Proxy note: <span className="text-dim">{b.note}</span></div>}
                          </div>
                          <div className="grid gap-px bg-line md:grid-cols-2">
                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all bg-panel p-2 font-mono text-[11px] text-dim">{b.request}</pre>
                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all bg-panel p-2 font-mono text-[11px] text-dim">{b.response}</pre>
                          </div>
                        </div>
                      ))}
                      {f.poc.comparison.length > 0 && <ul className="ml-5 list-disc text-xs text-dim">{f.poc.comparison.map((c, i) => <li key={i}>{c}</li>)}</ul>}
                    </div>
                  )}
                  {f.attachments.some((a) => a.mime.startsWith('image/')) && (
                    <div className="mt-2 space-y-2">
                      <div className="text-xs font-medium text-ink">Screenshots</div>
                      {f.attachments.filter((a) => a.mime.startsWith('image/')).map((a) => (
                        <figure key={a.id} className="break-inside-avoid">
                          <img src={findingsApi.url(programId, a.id)} alt={a.name} className="max-w-full rounded border border-line bg-white" />
                          <figcaption className="mt-0.5 text-[11px] text-faint">{a.name}</figcaption>
                        </figure>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </Panel>
          </div>

          {r?.focus !== 'qa' && <StoryPanel programId={programId} />}

          {qa && r.testResults.length > 0 && <div id="report-tests" className="scroll-mt-4"><TestResults r={r} programId={programId} /></div>}
          {(r.testCases?.length ?? 0) > 0 && <div id="report-cases" className="scroll-mt-4"><TestCasesPanel r={r} programId={programId} /></div>}

          {r.plausible.length > 0 && (
            <div id="report-plausible" className="scroll-mt-4">
            <Panel title="Plausible risks (not demonstrated)">
              <p className="mb-2 text-xs text-faint">Ideas not shown to work during this assessment, listed so they can be checked. They are not findings.</p>
              <ul className="space-y-1.5 text-sm">
                {r.plausible.map((x, i) => (
                  <li key={i}>
                    <span className="font-medium">{x.title}</span> <code className="font-mono text-xs text-dim">{x.endpoint}</code>
                    <p className="text-xs text-dim">{x.why}</p>
                  </li>
                ))}
              </ul>
            </Panel>
            </div>
          )}

          {r.journal.length > 0 && (
            <div id="report-log" className="scroll-mt-4">
            <Panel title="Work log">
              <ul className="space-y-1 text-sm">
                {r.journal.map((n, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="w-32 shrink-0 font-mono text-xs text-faint">{n.at.slice(0, 16).replace('T', ' ')}</span>
                    <span className="min-w-0 flex-1 text-dim">{n.endpoint && <code className="mr-1.5 font-mono text-xs">{n.endpoint}</code>}{n.text}</span>
                  </li>
                ))}
              </ul>
            </Panel>
            </div>
          )}

          <div id="report-coverage" className="scroll-mt-4">
          <Panel title="Coverage">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-dim"><tr><th className="pb-1 font-normal">Phase</th><th className="pb-1 font-normal">Item</th><th className="pb-1 font-normal">Status</th><th className="pb-1 font-normal">Note</th></tr></thead>
              <tbody>
                {r.coverage.items.map((i) => (
                  <tr key={`${i.phase}-${i.title}`} className="border-t border-line">
                    <td className="py-1 pr-2 text-xs text-faint">{i.phase}</td>
                    <td className="pr-2">{i.title}</td>
                    <td className={cn('pr-2 text-xs', i.status === 'done' ? 'text-good' : i.status === 'na' ? 'text-dim' : 'text-warn')}>{STATUS_LABEL[i.status] ?? i.status}</td>
                    <td className="text-xs text-dim">{i.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
          </div>
          <p className="text-xs text-faint">Sources: {r.sources.join(', ') || 'none'}.</p>
        </article>
      )}
    </div>
  );
}

/** Bug-bounty platforms and developer tickets, the same list as the submission editor. */
const PLATFORMS = SUBMISSION_PLATFORMS;

/** Copy one finding as a submission in a platform's section order, ready to paste into its form. */
function WriteUp({ programId, findingId }: { programId: string; findingId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'error'>('idle');
  return (
    <label className="flex items-center gap-1.5 text-xs text-dim print:hidden">
      {state === 'copied' ? <span className="text-good">Copied</span> : state === 'error' ? <span className="text-bad">Could not copy</span> : 'Copy as submission for'}
      <select
        aria-label="Copy as submission for"
        value=""
        onChange={async (e) => {
          const platform = e.target.value;
          if (!platform) return;
          try {
            const r = await api.submission(programId, findingId, platform);
            await navigator.clipboard.writeText(r.markdown);
            setState('copied');
          } catch {
            setState('error');
          }
          setTimeout(() => setState('idle'), 2000);
        }}
        className="rounded border border-line bg-raised px-1.5 py-0.5"
      >
        <option value="">platform…</option>
        {PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </label>
  );
}
