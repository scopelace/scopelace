import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Check, ClipboardCopy, Lightbulb } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { EndpointAi } from '../components/endpoint-ai';
import { EndpointStatus } from '../components/endpoint-status';
import { StatusTimeline } from '../components/status-timeline';
import { ProgramRules } from '../components/program-rules';
import { JournalPanel } from '../components/journal';
import { FlowTable } from '../components/flow-chain';
import { HttpView } from '../components/http-view';
import { RequestEditor } from '../components/request-editor';
import { RedactedText } from '../components/redacted-text';
import { FLAG_TEXT } from '../components/graph/insight';
import { Button, cn, ErrorNote, Method, Panel, Skeleton, StatusCode } from '../components/ui';
import { adviceApi, aiApi, api, type CaseFile, type EndpointInsight, type EvidenceRole, findingsApi, graphApi, type Hypothesis, insightApi, type RequestAdvice, type RuleMatchRow, rulesApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { curlCommand, hasMasked, rawRequest } from '../lib/http-text';
import { EDGE_STYLE } from './relations';
import { ConnectionBoard } from '../components/graph/connection-board';

type Tab = 'overview' | 'requests' | 'access' | 'ideas' | 'signals';
// Requests first: testing an endpoint starts from what was captured.
const TABS: { id: Tab; label: string }[] = [
  { id: 'requests', label: 'Requests' },
  { id: 'overview', label: 'Connections & notes' },
  { id: 'access', label: 'Who can call it' },
  { id: 'ideas', label: 'Ideas & findings' },
  { id: 'signals', label: 'Watch matches' },
];

/**
 * The endpoint page is where testing one endpoint happens: what is known,
 * the captured requests to copy into your proxy, which test users called it,
 * the AI's ideas and the findings, and the watch-rule matches.
 */
export function CaseFilePage() {
  const { programId = '', endpointId = '' } = useParams();
  return <CaseFileView programId={programId} endpointId={endpointId} />;
}

/** The endpoint page; embedded next to the endpoint list, it links to its own full page instead of back. */
export function CaseFileView({ programId, endpointId, embedded = false }: { programId: string; endpointId: string; embedded?: boolean }) {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'requests') as Tab;
  const q = useQuery({ queryKey: ['program', programId, 'case', endpointId], queryFn: () => graphApi.caseFile(programId, endpointId) });
  const insight = useQuery({ queryKey: ['program', programId, 'insight'], queryFn: () => insightApi.endpoints(programId) });
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const matches = useQuery({ queryKey: ['program', programId, 'rule-matches'], queryFn: () => rulesApi.matches(programId) });
  const c = q.data;
  if (!c) return <div className="space-y-4"><Skeleton lines={2} className="max-w-xl" /><Skeleton lines={6} /></div>;
  const e = c.endpoint;
  const me = insight.data?.find((x) => x.id === e.id);
  const mine = (hyps.data ?? []).filter((h) => h.endpointId === e.id);
  const myMatches = (matches.data ?? []).filter((m) => m.endpointId === e.id);
  const counts: Partial<Record<Tab, number>> = { requests: c.recent.length, ideas: mine.length, signals: myMatches.filter((m) => m.status === 'new').length };
  const go = (t: Tab) => setParams((p) => { p.set('tab', t); return p; }, { replace: true });

  return (
    <div>
      <div className="mb-4">
        {embedded ? (
          <Link to={`/p/${programId}/endpoints/${endpointId}${params.get('tab') ? `?tab=${params.get('tab')}` : ''}`} className="text-xs text-dim hover:text-accent">Open full page →</Link>
        ) : (
          <Link to={`/p/${programId}/endpoints`} className="text-xs text-dim hover:text-accent">← Endpoints</Link>
        )}
        <h1 className="mt-1 flex items-center gap-2 text-xl font-semibold">
          <Method m={e.method} /> <span className="break-all font-mono">{e.host}{e.pathTemplate}</span>
        </h1>
        <Link to={`/p/${programId}/analyze/${e.id}`} className="mt-2 inline-block rounded-lg border border-line px-2.5 py-1 text-xs text-dim hover:border-accent hover:text-ink">Send to Analysis</Link>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim" aria-label="About this endpoint">
          <span>{e.hitCount} request{e.hitCount === 1 ? '' : 's'}</span>
          <span aria-hidden className="text-faint">·</span>
          <span className="inline-flex gap-1">{(e.statuses as number[]).map((s) => <StatusCode key={s} s={s} />)}</span>
          <span aria-hidden className="text-faint">·</span>
          <span>first seen {fmtTime(e.firstSeenAt)}</span>
          <span aria-hidden className="text-faint">·</span>
          <span>{c.related.length} related endpoint{c.related.length === 1 ? '' : 's'}</span>
        </p>
      </div>
      <EndpointStatus programId={programId} endpointId={e.id} showClaim={!embedded}>
        <NextSteps programId={programId} insight={me} findings={mine.length} newMatches={counts.signals ?? 0} go={go} />
      </EndpointStatus>
      <div role="tablist" aria-label="Endpoint sections" className="mt-4 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => go(t.id)}
            className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm', tab === t.id ? 'border-accent text-ink' : 'border-transparent text-dim hover:text-ink')}
          >
            {t.label}
            {counts[t.id] ? <span className="ml-1.5 rounded-full border border-line px-1.5 font-mono text-[10px] text-dim">{counts[t.id]}</span> : null}
          </button>
        ))}
      </div>
      <div className="mt-4">
        {tab === 'overview' && <OverviewTab programId={programId} c={c} embedded={embedded} />}
        {tab === 'requests' && <RequestsTab programId={programId} c={c} />}
        {tab === 'access' && <AccessAndPairs programId={programId} endpointId={e.id} />}
        {tab === 'ideas' && <IdeasTab programId={programId} endpointId={e.id} findings={mine} />}
        {tab === 'signals' && <SignalsTab programId={programId} rows={myMatches} />}
      </div>
    </div>
  );
}

/** What to do next on this endpoint, worked out from what is known. Suggestions, not verdicts. */
function NextSteps({ programId, insight, findings, newMatches, go }: { programId: string; insight: EndpointInsight | undefined; findings: number; newMatches: number; go: (t: Tab) => void }) {
  const steps: { text: string; action?: () => void; to?: string; label: string }[] = [];
  if (insight) {
    const users = insight.roles.filter((r) => r.id !== 'anonymous').length;
    if (users < 2) steps.push({ text: 'Only one test user has called this. Repeat it as a second account you own to compare what each one gets back.', label: 'See who called it', action: () => go('access') });
    for (const f of insight.flags) if (f !== 'one-user-only') steps.push({ text: FLAG_TEXT[f] ?? f, label: 'See who called it', action: () => go('access') });
    if (insight.review === 'untested') steps.push({ text: 'Nobody has marked this endpoint as tested yet.', label: 'Open the requests', action: () => go('requests') });
  }
  if (findings === 0) steps.push({ text: 'No ideas or findings yet. Ask the local model what is worth checking here.', label: 'Get ideas', action: () => go('ideas') });
  if (newMatches) steps.push({ text: `${newMatches} new watch-rule match${newMatches === 1 ? '' : 'es'} to review.`, label: 'Review', action: () => go('signals') });
  // One suggestion at a time; the rest on request.
  const [all, setAll] = useState(false);
  if (steps.length === 0) return null;
  return (
    <section aria-label="Next steps" className="border-t border-line pt-2">
      <ul className="space-y-1 text-sm text-ink">
        {steps.slice(0, all ? 4 : 1).map((s, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <Lightbulb className={cn('h-3.5 w-3.5 shrink-0', i === 0 ? 'text-accent' : 'text-faint')} aria-hidden />
            <span className="min-w-[12rem] flex-1">{s.text}</span>
            {s.to ? <Link to={`/p/${programId}/${s.to}`} className="text-xs text-accent hover:underline">{s.label} →</Link> : <button type="button" onClick={s.action} className="text-xs text-accent hover:underline">{s.label} →</button>}
            {i === 0 && steps.length > 1 && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="text-xs text-faint hover:text-ink">{all ? 'fewer' : `+${Math.min(3, steps.length - 1)} more`}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Embedded in the three-pane layout, the program rules and the claim live in the context pane instead. */
function OverviewTab({ programId, c, embedded = false }: { programId: string; c: CaseFile; embedded?: boolean }) {
  const e = c.endpoint;
  const [sel, setSel] = useState<string | null>(null);
  const picked = useMemo(() => {
    const rels = c.related.filter((r) => r.endpoint.id === sel);
    return rels.length ? { ep: rels[0]!.endpoint, rels } : null;
  }, [c.related, sel]);
  const params = [...(e.queryParams as string[]).map((p) => `?${p}`), ...(e.bodyParams as string[])];
  return (
    <>
      {!embedded && <ProgramRules programId={programId} host={e.host} path={e.pathTemplate} />}
      {c.related.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-5 text-sm text-dim">No other endpoint is linked to this one yet: no shared token, credential or object ID was seen. Links appear as more traffic is captured.</p>
      ) : (
        <div className="mt-4 grid gap-4 2xl:grid-cols-[minmax(0,1fr)_20rem]">
          <section aria-label="Connections">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="text-base font-semibold text-ink">Connections</h2>
              <span className="text-xs text-faint">{new Set(c.related.map((r) => r.endpoint.id)).size} endpoints linked · grouped by how they are linked</span>
            </div>
            <ConnectionBoard center={e} related={c.related} selected={sel} onSelect={(id) => setSel(sel === id ? null : id)} params={params} />
          </section>
          <aside aria-label="Connection evidence" className="hud self-start px-4 py-4">
            {picked ? (
              <>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-violet">Observed association</div>
                <div className="mt-1.5 flex items-center gap-2"><Method m={picked.ep.method} /><span className="break-all font-mono text-xs text-ink">{picked.ep.pathTemplate}</span></div>
                <ul className="mt-3 space-y-3">
                  {picked.rels.map((r, i) => (
                    <li key={i} className="rounded-lg border border-line bg-raised p-2.5">
                      <div className="text-xs font-semibold" style={{ color: EDGE_STYLE[r.kind].color }}>{r.direction === 'issued-by' ? 'Its credential is used here' : EDGE_STYLE[r.kind].label}</div>
                      <p className="mt-0.5 text-[11px] text-dim">{EDGE_STYLE[r.kind].describe}</p>
                      {r.evidence.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{r.evidence.slice(0, 6).map((v) => <code key={v} className="rounded border border-line px-1 font-mono text-[11px] text-ink">{v}</code>)}</div>}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[11px] text-faint">A link is evidence that two endpoints touch the same value, not a confirmed issue.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link to={`/p/${programId}/endpoints/${picked.ep.id}`} className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-strong">Open endpoint</Link>
                  <button type="button" onClick={() => setSel(null)} className="rounded-lg border border-line px-3 py-1.5 text-xs text-dim hover:text-ink">Clear</button>
                </div>
              </>
            ) : (
              <>
                <div className="text-sm font-semibold text-ink">Connection evidence</div>
                <p className="mt-1 text-xs text-dim">Click an endpoint in a card to see what links it to this one.</p>
                <ul className="mt-3 space-y-2">
                  {(Object.keys(EDGE_STYLE) as (keyof typeof EDGE_STYLE)[]).map((k) => {
                    const count = c.related.filter((r) => r.kind === k).length;
                    return (
                      <li key={k} className="flex items-start gap-2 text-xs">
                        <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: EDGE_STYLE[k].color }} aria-hidden />
                        <span className="min-w-0 flex-1"><span className="text-ink">{EDGE_STYLE[k].label}</span> <span className="font-mono text-dim">{count}</span><br /><span className="text-faint">{EDGE_STYLE[k].describe}</span></span>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {params.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Parameters</div>
                <div className="mt-1.5 flex flex-wrap gap-1">{params.map((p) => <code key={p} className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-dim">{p}</code>)}</div>
              </div>
            )}
          </aside>
        </div>
      )}
      <div className="mt-4"><JournalPanel programId={programId} endpointId={e.id} /></div>
      <Panel title="Flows through this endpoint" className="mt-4">
        <FlowTable flows={c.flows} endpoints={c.endpoints} programId={programId} current={e.id} />
      </Panel>
    </>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check className="h-4 w-4" aria-hidden /> : <ClipboardCopy className="h-4 w-4" aria-hidden />} {done ? 'Copied' : label}
    </Button>
  );
}

/** Captured requests: read one, copy it into your proxy's editor (Caido Replay), or compare two. */
function RequestsTab({ programId, c }: { programId: string; c: CaseFile }) {
  const navigate = useNavigate();
  const [wanted] = useSearchParams();
  const [open, setOpen] = useState<string | null>(wanted.get('request') ?? c.recent[0]?.id ?? null);
  const [pick, setPick] = useState<string[]>([]);
  const x = useQuery({ queryKey: ['program', programId, 'exchange', open], queryFn: () => api.exchange(programId, open!), enabled: Boolean(open) });
  const togglePick = (id: string) => setPick((p) => (p.includes(id) ? p.filter((v) => v !== id) : [...p.slice(-1), id]));
  return (
    <div className="grid gap-4 lg:grid-cols-[22rem_1fr] lg:items-start">
      <Panel title={`Captured requests · ${c.recent.length}`} className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
        <ul className="space-y-0.5 text-sm">
          {c.recent.map((r) => (
            <li key={r.id} className={cn('flex items-center gap-2 rounded px-1', open === r.id && 'bg-raised')}>
              {c.recent.length > 1 && <input type="checkbox" aria-label={`Compare request ${r.id}`} checked={pick.includes(r.id)} onChange={() => togglePick(r.id)} />}
              <button type="button" onClick={() => setOpen(r.id)} className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left">
                <StatusCode s={r.status} />
                <span className="truncate font-mono text-xs"><RedactedText text={r.path} /></span>
                <span className="ml-auto shrink-0 text-[11px] text-dim">{fmtTime(r.startedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        {c.recent.length > 1 && (
          pick.length === 2 ? (
            <Button className="mt-3" onClick={() => navigate(`/p/${programId}/compare?a=${pick[0]}&b=${pick[1]}`)}>
              <ArrowLeftRight className="h-4 w-4" aria-hidden /> Compare the two
            </Button>
          ) : (
            <p className="mt-2 text-xs text-faint">{pick.length === 1 ? 'Tick one more to compare.' : 'Tick two to compare them, for example the same request as two test users.'}</p>
          )
        )}
      </Panel>
      <div className="min-w-0 space-y-4">
        <StatusTimeline programId={programId} endpointId={c.endpoint.id} />
        <SentAgain programId={programId} endpointId={c.endpoint.id} />
        {x.data && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton text={rawRequest(x.data)} label="Copy for Caido Replay" />
              <CopyButton text={curlCommand(x.data)} label="Copy as curl" />
              <Link to={`/p/${programId}/traffic?endpointId=${x.data.endpointId}&open=${x.data.id}`} className="text-xs text-dim hover:text-accent">Open in Traffic →</Link>
            </div>
            <AddEvidence programId={programId} endpointId={c.endpoint.id} exchangeId={x.data.id} />
            {hasMasked(rawRequest(x.data)) && (
              <p className="text-xs text-dim">
                Values shown as [REDACTED:…] were masked before storage, and Copy as curl copies them as they are, so that command answers 401. To send it as a user, use the editor below: it fills them in from Caido&apos;s own copy, or from your test accounts.
              </p>
            )}
            <Panel title="Request"><HttpView exchange={x.data} part="request" className="max-h-80" /></Panel>
            <Panel title="Edit a copy for your proxy"><RequestEditor key={x.data.id} initial={rawRequest(x.data).replace(/\r\n/g, '\n')} programId={programId} url={x.data.url} exchangeId={x.data.id} /></Panel>
            <Panel title={`Response · ${x.data.status}`}><HttpView exchange={x.data} part="response" className="max-h-[28rem]" /></Panel>
            <AskAboutRequest key={x.data.id} programId={programId} endpointId={c.endpoint.id} exchangeId={x.data.id} />
          </>
        )}
        {!open && <p className="text-sm text-dim">No requests captured for this endpoint.</p>}
      </div>
    </div>
  );
}

const PAIR_TONE: Record<string, string> = { 'same-response': 'border-bad/50 text-bad', 'both-allowed': 'border-warn/60 text-warn', 'other-denied': 'border-good/50 text-good', 'owner-denied': 'border-line text-faint' };
const PAIR_LABEL: Record<string, string> = { 'same-response': 'same response', 'both-allowed': 'both allowed', 'other-denied': 'refused (expected)', 'owner-denied': 'both refused' };

/** The same object requested by two test users, side by side, with one click to a finding to check. */
function UsersCompared({ programId, endpointId }: { programId: string; endpointId: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const pairs = useQuery({ queryKey: ['program', programId, 'user-pairs', endpointId], queryFn: () => findingsApi.userPairs(programId, endpointId) });
  const make = useMutation({
    mutationFn: (p: { baselineId: string; proofId: string }) => findingsApi.findingFromPair(programId, endpointId, p),
    onSuccess: (h) => {
      void qc.invalidateQueries({ queryKey: ['program', programId] });
      navigate(`/p/${programId}/findings?open=${h.id}`);
    },
  });
  return (
    <Panel title="Users compared" className="mt-4">
      <p className="mb-2 text-xs text-faint">The same request captured from different test users. The first user seen on it is taken as the owner. Read-only: from captured traffic.</p>
      {pairs.data?.length === 0 && <p className="text-sm text-dim">No request on this endpoint was captured from two named test users yet.</p>}
      <ul className="space-y-2 text-sm">
        {pairs.data?.map((p) => (
          <li key={`${p.baseline.id}-${p.other.id}`} className="rounded-lg border border-line p-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('rounded border px-1.5 text-[11px]', PAIR_TONE[p.kind])}>{PAIR_LABEL[p.kind]}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs"><RedactedText text={p.target} /></span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-dim">
              <span>{p.baseline.identity}: <StatusCode s={p.baseline.status} /> {p.baseline.size} ch</span>
              <span>{p.other.identity}: <StatusCode s={p.other.status} /> {p.other.size} ch</span>
              <Link className="hover:text-accent" to={`/p/${programId}/compare?a=${p.baseline.id}&b=${p.other.id}`}>Compare →</Link>
              {(p.kind === 'same-response' || p.kind === 'both-allowed') && (
                <button type="button" disabled={make.isPending} onClick={() => make.mutate({ baselineId: p.baseline.id, proofId: p.other.id })} className="text-accent hover:underline">
                  Make a finding to check
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-faint">{p.text}</p>
          </li>
        ))}
      </ul>
      <ErrorNote error={pairs.error ?? make.error} />
    </Panel>
  );
}

/** This endpoint's row of the access matrix: which test users called it and what they got. */
function AccessTab({ programId, endpointId }: { programId: string; endpointId: string }) {
  const m = useQuery({ queryKey: ['program', programId, 'auth-matrix'], queryFn: () => insightApi.matrix(programId) });
  if (!m.data) return null;
  const row = m.data.rows.find((r) => r.endpoint.id === endpointId);
  const cols = [...m.data.identities.map((i) => ({ id: i.id, label: i.label, color: i.color })), ...(m.data.columns.includes('anonymous') ? [{ id: 'anonymous', label: 'No credentials', color: 'var(--color-faint)' }] : [])];
  return (
    <Panel title="Who can call it">
      {m.data.identities.length === 0 && (
        <p className="mb-3 text-sm text-dim">
          No test users named yet. Name the accounts you created on the <Link className="text-accent" to={`/p/${programId}/access`}>Access Matrix</Link> page so their requests can be told apart.
        </p>
      )}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-dim"><tr><th className="pb-2 font-normal">Test user</th><th className="pb-2 font-normal">Requests</th><th className="pb-2 font-normal">Statuses</th><th className="pb-2 font-normal">Allowed / denied</th><th /></tr></thead>
        <tbody>
          {cols.map((col) => {
            const cell = row?.cells[col.id];
            return (
              <tr key={col.id} className="border-t border-line">
                <td className="py-2"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: col.color }} aria-hidden />{col.label}</td>
                <td className="font-mono text-xs">{cell?.count ?? 0}</td>
                <td className="space-x-1">{cell ? cell.statuses.map((s) => <StatusCode key={s} s={s} />) : <span className="text-xs text-faint">never called</span>}</td>
                <td className="font-mono text-xs">{cell ? `${cell.ok} / ${cell.denied}` : '·'}</td>
                <td className="text-right">{cell && <Link className="text-xs text-dim hover:text-accent" to={`/p/${programId}/traffic?endpointId=${endpointId}&open=${cell.lastExchangeId}`}>last request →</Link>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {row && row.flags.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-violet">
          {row.flags.map((f) => <li key={f}>{FLAG_TEXT[f] ?? f}</li>)}
        </ul>
      )}
    </Panel>
  );
}

function AccessAndPairs({ programId, endpointId }: { programId: string; endpointId: string }) {
  return (
    <>
      <AccessTab programId={programId} endpointId={endpointId} />
      <UsersCompared programId={programId} endpointId={endpointId} />
    </>
  );
}

function IdeasTab({ programId, endpointId, findings }: { programId: string; endpointId: string; findings: Hypothesis[] }) {
  return (
    <>
      <EndpointAi programId={programId} endpointId={endpointId} />
      <Panel title="Ideas and findings for this endpoint" className="mt-4">
        {findings.length === 0 && <p className="text-sm text-dim">None yet.</p>}
        <ul className="space-y-1 text-sm">
          {findings.map((h) => (
            <li key={h.id} className="flex items-center gap-2">
              <span className={cn('rounded border px-1.5 text-[11px]', h.status === 'confirmed' ? 'border-good/50 text-good' : h.status === 'refuted' ? 'border-line text-faint' : 'border-dashed border-violet/60 text-violet')}>
                {h.status === 'unverified' ? `${h.source === 'ai' ? 'AI idea' : h.source} · unverified` : h.status}
              </span>
              <Link className="min-w-0 flex-1 truncate hover:text-accent" to={`/p/${programId}/findings?open=${h.id}`}>{h.title}</Link>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

function SignalsTab({ programId, rows }: { programId: string; rows: RuleMatchRow[] }) {
  return (
    <Panel title="Watch-rule matches on this endpoint">
      {rows.length === 0 && <p className="text-sm text-dim">None. <Link className="text-accent" to={`/p/${programId}/rules`}>Watch rules</Link> check every import.</p>}
      <ul className="space-y-1.5 text-sm">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded border px-1.5 text-[11px]', m.status === 'new' ? 'border-warn/60 text-warn' : 'border-line text-dim')}>{m.status}</span>
            <span className="font-medium">{m.rule.name}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-dim">{m.reasons.join(' · ')}</span>
            {m.exchangeId && <Link className="text-xs text-dim hover:text-accent" to={`/p/${programId}/traffic?open=${m.exchangeId}`}>request →</Link>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Link this captured request to a finding as baseline or proof, for the report's proof of concept. */
function AddEvidence({ programId, endpointId, exchangeId }: { programId: string; endpointId: string; exchangeId: string }) {
  const qc = useQueryClient();
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const [finding, setFinding] = useState('');
  const [role, setRole] = useState<EvidenceRole>('proof');
  const [caption, setCaption] = useState('');
  const add = useMutation({
    mutationFn: () => findingsApi.addEvidence(programId, finding, { exchangeId, role, ...(caption.trim() && { caption: caption.trim() }) }),
    onSuccess: () => {
      setCaption('');
      void qc.invalidateQueries({ queryKey: ['program', programId, 'evidence', finding] });
    },
  });
  const list = (hyps.data ?? []).filter((h) => h.status !== 'refuted').sort((a, b) => Number(b.endpointId === endpointId) - Number(a.endpointId === endpointId));
  if (list.length === 0) return <p className="text-xs text-faint">Create a finding (Ideas &amp; findings) to attach this request to it as proof of concept.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel p-2 text-xs">
      <span className="text-dim">Add to finding</span>
      <select aria-label="Finding" value={finding} onChange={(e) => setFinding(e.target.value)} className="max-w-64 rounded border border-line bg-raised px-1.5 py-1">
        <option value="">Choose…</option>
        {list.map((h) => <option key={h.id} value={h.id}>{h.endpointId === endpointId ? '' : '(other endpoint) '}{h.title}</option>)}
      </select>
      <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as EvidenceRole)} className="rounded border border-line bg-raised px-1.5 py-1">
        <option value="baseline">as baseline (expected)</option>
        <option value="proof">as proof (the issue)</option>
      </select>
      <input aria-label="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="caption, e.g. user B reads user A's order" className="min-w-48 flex-1 rounded border border-line bg-raised px-1.5 py-1" />
      <Button disabled={!finding || add.isPending} onClick={() => add.mutate()}>Add</Button>
      {add.isSuccess && <span className="text-good">Added</span>}
      <ErrorNote error={add.error} />
    </div>
  );
}

/** Requests sent again to the same target (e.g. from Caido Replay), each compared with the first. */
function SentAgain({ programId, endpointId }: { programId: string; endpointId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'repeats', endpointId], queryFn: () => findingsApi.repeats(programId, endpointId) });
  if (!q.data || q.data.length === 0) return null;
  return (
    <Panel title="Sent again">
      <p className="mb-2 text-xs text-faint">The same request captured more than once, for example resent from Caido Replay and brought back by the sync. Each repeat is compared with the first.</p>
      <ul className="space-y-3 text-sm">
        {q.data.slice(0, 8).map((g) => (
          <li key={g.target}>
            <div className="truncate font-mono text-xs"><RedactedText text={g.target} /></div>
            <div className="mt-1 text-xs text-dim">first: <StatusCode s={g.first.status} /> {g.first.identity ?? 'unnamed user'} · {g.first.source} · {fmtTime(g.first.at)}</div>
            <ul className="mt-1 space-y-1 border-l border-line pl-3">
              {g.repeats.map((r) => (
                <li key={r.id} className="text-xs">
                  <span className="text-dim"><StatusCode s={r.status} /> {r.identity ?? 'unnamed user'} · {r.source} · {fmtTime(r.at)}</span>
                  <Link className="ml-2 text-accent hover:underline" to={`/p/${programId}/compare?a=${g.first.id}&b=${r.id}`}>compare</Link>
                  <div className="text-faint">{r.differs.join(' ')}</div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/**
 * Ask the local model about this one request: what it does, which parts
 * decide access or value, and what to check by hand, with what a secure app
 * should answer. Suggestions only; each check can become an idea on the board.
 */
function AskAboutRequest({ programId, endpointId, exchangeId }: { programId: string; endpointId: string; exchangeId: string }) {
  const qc = useQueryClient();
  const [question, setQuestion] = useState('');
  const [thread, setThread] = useState<{ question: string; reply: RequestAdvice }[]>([]);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const ask = useMutation({
    mutationFn: () => adviceApi.ask(programId, exchangeId, { question, history: thread.map((t) => ({ question: t.question || 'Overview', answer: [t.reply.summary, t.reply.answer].filter(Boolean).join(' ') })) }),
    onSuccess: (reply) => {
      setThread([...thread, { question, reply }]);
      setQuestion('');
    },
  });
  const idea = useMutation({
    mutationFn: (c: RequestAdvice['checks'][number]) => aiApi.createHypothesis(programId, { endpointId, title: c.check.slice(0, 200), rationale: `${c.why}${c.expect ? ` A secure app should: ${c.expect}` : ''} (Suggested by the local model from one captured request.)`, verify: [c.check, ...(c.expect ? [`Expected if secure: ${c.expect}`] : [])] }),
    onSuccess: (_h, c) => {
      setAdded(new Set([...added, c.check]));
      void qc.invalidateQueries({ queryKey: ['program', programId, 'hypotheses'] });
    },
  });
  return (
    <Panel title="Ask the local model about this request">
      <p className="mb-2 text-xs text-faint">It reads this captured (masked) request and response and suggests what to check. Nothing is sent anywhere; you test in your proxy, and the responses decide.</p>
      <div className="space-y-4">
        {thread.map((t, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-dashed border-violet/40 p-3 text-sm">
            <div className="text-xs text-dim">{t.question ? `You: ${t.question}` : 'Overview'} · {t.reply.model}{t.reply.sentTo ? ` · sent to ${t.reply.sentTo}` : ''}{t.reply.user ? ` · sent by ${t.reply.user}` : ''}{t.reply.otherUsers.length ? ` · also called by ${t.reply.otherUsers.join(', ')}` : ''}</div>
            {t.reply.evidence?.length > 0 && (
              <details className="text-xs text-dim">
                <summary className="cursor-pointer text-faint">What the model was told about this endpoint ({t.reply.evidence.length} lines)</summary>
                <ul className="ml-4 mt-1 list-disc">{t.reply.evidence.map((l, j) => <li key={j}><RedactedText text={l} /></li>)}</ul>
              </details>
            )}
            {t.reply.summary && <div><div className="text-xs font-medium text-ink">What it does</div><p><RedactedText text={t.reply.summary} /></p></div>}
            {t.reply.risk && (
              <div className="flex items-start gap-2">
                <span className={cn('mt-0.5 shrink-0 rounded px-1.5 text-[11px] font-semibold uppercase', { none: 'bg-raised text-faint', low: 'bg-info/15 text-info', medium: 'bg-warn/15 text-warn', high: 'bg-bad/15 text-bad', critical: 'bg-bad text-on-accent' }[t.reply.risk.level])}>Risk: {t.reply.risk.level}</span>
                <span className="text-xs text-dim"><RedactedText text={t.reply.risk.why} /></span>
              </div>
            )}
            {t.reply.answer && <div><div className="text-xs font-medium text-ink">Answer</div><p className="text-dim"><RedactedText text={t.reply.answer} /></p></div>}
            {t.reply.sensitive.length > 0 && (
              <div>
                <div className="text-xs font-medium text-ink">Parts that matter</div>
                <ul className="ml-4 list-disc text-xs text-dim">{t.reply.sensitive.map((p, j) => <li key={j}><span className="font-mono text-ink"><RedactedText text={p.part} /></span>: <RedactedText text={p.why} /></li>)}</ul>
              </div>
            )}
            {t.reply.checks.length > 0 && (
              <div>
                <div className="text-xs font-medium text-ink">Worth checking</div>
                <ul className="space-y-1.5">
                  {t.reply.checks.map((c, j) => (
                    <li key={j} className="flex flex-wrap items-start gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="text-ink"><RedactedText text={c.check} /></div>
                        <div className="text-dim"><RedactedText text={c.why} /></div>
                        {c.expect && <div className="text-good">Secure app: <RedactedText text={c.expect} /></div>}
                      </div>
                      <button type="button" disabled={added.has(c.check) || idea.isPending} onClick={() => idea.mutate(c)} className="shrink-0 rounded border border-line px-2 py-0.5 text-[11px] text-dim hover:text-ink disabled:opacity-50">
                        {added.has(c.check) ? 'Added to Ideas' : 'Add as idea'}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="Question about this request" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !ask.isPending && ask.mutate()} placeholder={thread.length ? 'Ask a follow-up, e.g. which ID decides whose order this is?' : 'Optional question; empty asks for an overview'} className="min-w-64 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
          <Button tone="primary" disabled={ask.isPending} onClick={() => ask.mutate()}>{ask.isPending ? 'Thinking…' : thread.length ? 'Ask' : 'Ask about this request'}</Button>
        </div>
        <ErrorNote error={ask.error ?? idea.error} />
      </div>
    </Panel>
  );
}
