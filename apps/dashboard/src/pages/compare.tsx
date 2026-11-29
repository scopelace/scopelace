import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toPng } from 'html-to-image';
import { ArrowLeftRight } from 'lucide-react';
import { type RefObject, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Button, cn, ErrorNote, PageHeader, Panel } from '../components/ui';
import { aiApi, api, type Exchange, findingsApi } from '../lib/api';
import { diffLines } from '../lib/diff';
import { fmtTime } from '../lib/format';
import { curlCommand, exchangeText } from '../lib/http-text';

/*
 * Two requests next to each other, e.g. the same endpoint as User A and as
 * User B, with what differs highlighted. Everything shown is the redacted
 * copy; masked values compare by fingerprint, so "same token" is visible.
 */

const render = exchangeText;

function Picker({ programId, value, onChange, label }: { programId: string; value: string; onChange: (id: string) => void; label: string }) {
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const current = useQuery({ queryKey: ['program', programId, 'exchange', value], queryFn: () => api.exchange(programId, value), enabled: Boolean(value) });
  const [ep, setEp] = useState('');
  const endpointId = ep || current.data?.endpointId || '';
  const list = useQuery({ queryKey: ['program', programId, 'exchanges', { endpointId }], queryFn: () => api.exchanges(programId, { endpointId, take: 100 }), enabled: Boolean(endpointId) });
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="eyebrow">{label}</span>
      <select aria-label={`${label} endpoint`} value={endpointId} onChange={(e) => setEp(e.target.value)} className="max-w-xs rounded-lg border border-line bg-raised px-2 py-1 font-mono text-xs">
        <option value="">endpoint…</option>
        {eps.data?.map((e) => <option key={e.id} value={e.id}>{e.method} {e.host}{e.pathTemplate}</option>)}
      </select>
      <select aria-label={`${label} request`} value={value} onChange={(e) => onChange(e.target.value)} className="max-w-xs rounded-lg border border-line bg-raised px-2 py-1 font-mono text-xs" disabled={!endpointId}>
        <option value="">request…</option>
        {list.data?.map((x) => <option key={x.id} value={x.id}>{fmtTime(x.startedAt)} · {x.status} · {x.path}</option>)}
      </select>
    </div>
  );
}

function DiffView({ left, right }: { left: string; right: string }) {
  const lines = useMemo(() => diffLines(left, right), [left, right]);
  const changed = lines.filter((l) => l.kind !== 'same').length;
  return (
    <div>
      <div className="mb-1 text-xs text-dim">{changed === 0 ? 'Identical' : `${changed} line${changed === 1 ? '' : 's'} differ`}</div>
      <pre className="max-h-[32rem] overflow-auto rounded-lg border border-line bg-base/50 p-2 font-mono text-[11.5px] leading-5">
        {lines.map((l, i) => (
          <div key={i} className={cn('whitespace-pre-wrap break-all px-1', l.kind === 'left' && 'bg-bad/10 text-bad', l.kind === 'right' && 'bg-good/10 text-good')}>
            <span className="mr-2 select-none text-faint">{l.kind === 'left' ? 'A' : l.kind === 'right' ? 'B' : ' '}</span>
            {l.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  );
}

export function ComparePage() {
  const shot = useRef<HTMLDivElement>(null);
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const a = params.get('a') ?? '';
  const b = params.get('b') ?? '';
  const [hideVolatile, setHideVolatile] = useState(true);
  const set = (k: 'a' | 'b', v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const xa = useQuery({ queryKey: ['program', programId, 'exchange', a], queryFn: () => api.exchange(programId, a), enabled: Boolean(a) });
  const xb = useQuery({ queryKey: ['program', programId, 'exchange', b], queryFn: () => api.exchange(programId, b), enabled: Boolean(b) });

  return (
    <div>
      <PageHeader
        eyebrow="Analyse"
        title="Compare Requests"
        help="compare"
        subtitle="Two requests side by side, with the differences marked: A in red, B in green. Use it for the same endpoint as two users, before and after a change, or a success against a refusal."
        action={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-dim"><input type="checkbox" checked={hideVolatile} onChange={(e) => setHideVolatile(e.target.checked)} />Hide dates, IDs and lengths</label>
            <Button disabled={!a && !b} onClick={() => setParams(new URLSearchParams({ ...(b && { a: b }), ...(a && { b: a }) }), { replace: true })}><ArrowLeftRight className="h-4 w-4" aria-hidden /> Swap</Button>
          </div>
        }
      />
      <div className="mb-4 space-y-2">
        <Picker programId={programId} value={a} onChange={(v) => set('a', v)} label="A" />
        <Picker programId={programId} value={b} onChange={(v) => set('b', v)} label="B" />
      </div>
      <ErrorNote error={xa.error ?? xb.error} />
      {xa.data && xb.data ? (
        <>
          <CompareActions programId={programId} a={xa.data} b={xb.data} shot={shot} />
          <div ref={shot} className="space-y-4 bg-base">
            <Panel title="Request"><DiffView left={render(xa.data, 'request', hideVolatile)} right={render(xb.data, 'request', hideVolatile)} /></Panel>
            <Panel title={`Response · A ${xa.data.status} / B ${xb.data.status}`}><DiffView left={render(xa.data, 'response', hideVolatile)} right={render(xb.data, 'response', hideVolatile)} /></Panel>
          </div>
        </>
      ) : (
        <p className="text-sm text-dim">Pick a request for A and for B. From a graph link, "Compare requests" fills both; from Traffic, "Compare" fills A.</p>
      )}
    </div>
  );
}

/** What differs between A and B, in plain lines for a report. */
function differences(a: Exchange, b: Exchange): string[] {
  const out = [a.status === b.status ? `Both answered ${a.status}.` : `Status: ${a.status} for A, ${b.status} for B.`];
  const la = a.entry.response.content.text?.length ?? 0;
  const lb = b.entry.response.content.text?.length ?? 0;
  out.push(la === lb ? `Same body size (${la} characters).` : `Body size: ${la} → ${lb} characters.`);
  try {
    const ja = JSON.parse(a.entry.response.content.text ?? '') as Record<string, unknown>;
    const jb = JSON.parse(b.entry.response.content.text ?? '') as Record<string, unknown>;
    if (ja && jb && typeof ja === 'object' && typeof jb === 'object' && !Array.isArray(ja)) {
      const same = Object.keys(ja).filter((k) => k in jb && JSON.stringify(ja[k]) === JSON.stringify(jb[k]));
      const diff = Object.keys(ja).filter((k) => k in jb && JSON.stringify(ja[k]) !== JSON.stringify(jb[k]));
      if (same.length) out.push(`Same value in both: ${same.slice(0, 8).join(', ')}.`);
      if (diff.length) out.push(`Different value: ${diff.slice(0, 8).join(', ')}.`);
    }
  } catch {
    // not JSON: size and status say enough
  }
  return out;
}

/** Turn a comparison into evidence: attach both to a finding, copy it for the report, or save a picture of it. */
function CompareActions({ programId, a, b, shot }: { programId: string; a: Exchange; b: Exchange; shot: RefObject<HTMLDivElement | null> }) {
  const qc = useQueryClient();
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const [finding, setFinding] = useState('');
  const [note, setNote] = useState('');
  const link = useMutation({
    mutationFn: async () => {
      await findingsApi.addEvidence(programId, finding, { exchangeId: a.id, role: 'baseline', caption: 'A (compare)' });
      await findingsApi.addEvidence(programId, finding, { exchangeId: b.id, role: 'proof', caption: 'B (compare)' });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId, 'evidence', finding] }),
  });
  const copy = async () => {
    const md = ['**What differs (A = baseline, B = proof)**', '', ...differences(a, b).map((l) => `- ${l}`), '', '**Reproduce B**', '', '```sh', curlCommand(b), '```'].join('\n');
    await navigator.clipboard.writeText(md);
    setNote('Copied for the report');
  };
  const png = async () => {
    if (!shot.current) return;
    const url = await toPng(shot.current, { pixelRatio: 2, backgroundColor: getComputedStyle(document.body).backgroundColor });
    const el = document.createElement('a');
    el.href = url;
    el.download = `compare-${a.id.slice(-6)}-${b.id.slice(-6)}.png`;
    el.click();
    setNote('Picture saved: attach it to the finding if the program wants screenshots');
  };
  const list = (hyps.data ?? []).filter((h) => h.status !== 'refuted');
  return (
    <div className="mb-4 rounded-xl border border-line bg-panel p-3">
      <ul className="mb-2 list-disc pl-5 text-sm text-dim">{differences(a, b).map((l) => <li key={l}>{l}</li>)}</ul>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select aria-label="Finding for this comparison" value={finding} onChange={(e) => setFinding(e.target.value)} className="max-w-72 rounded-lg border border-line bg-raised px-2 py-1.5">
          <option value="">Choose a finding…</option>
          {list.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}
        </select>
        <Button tone="primary" disabled={!finding || link.isPending} onClick={() => link.mutate()}>Use as proof (A baseline, B proof)</Button>
        <Button onClick={() => void copy()}>Copy for the report</Button>
        <Button onClick={() => void png()}>Download PNG</Button>
        {link.isSuccess && <span className="text-good">Linked to the finding</span>}
        {note && <span className="text-good">{note}</span>}
      </div>
      <div className="mt-2"><ErrorNote error={link.error} /></div>
    </div>
  );
}
