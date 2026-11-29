import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCopy, Radio } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { RedactedText } from '../components/redacted-text';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel } from '../components/ui';
import { api, leadsApi, oastApi } from '../lib/api';
import { fmtTime } from '../lib/format';

/*
 * Out-of-band callbacks. Blind bugs (SSRF, XXE, some injections) only show
 * when the target calls a server you control. Put a tagged host into a
 * request, let interactsh record the calls, drop its log here: each callback
 * points back to the endpoint and parameter it was tagged for.
 */

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })} className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-dim hover:border-accent hover:text-ink" aria-label={`Copy ${text}`}>
      {done ? <Check className="h-3 w-3 text-good" aria-hidden /> : <ClipboardCopy className="h-3 w-3" aria-hidden />}{done ? 'Copied' : 'Copy'}
    </button>
  );
}

export function CallbacksPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const key = `scopelace.oast-domain.${programId}`;
  const [domain, setDomain] = useState(() => {
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, domain);
    } catch {
      // per-browser convenience only
    }
  }, [key, domain]);
  const [endpointId, setEndpointId] = useState('');
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const validDomain = /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/i.test(domain.trim());
  const pay = useQuery({ queryKey: ['program', programId, 'oast', endpointId, domain], queryFn: () => oastApi.payloads(programId, endpointId, domain.trim()), enabled: Boolean(endpointId) && validDomain });
  const cbs = useQuery({ queryKey: ['program', programId, 'callbacks'], queryFn: () => oastApi.callbacks(programId), refetchInterval: 20_000 });
  const finding = useMutation({ mutationFn: (id: string) => oastApi.finding(programId, id), onSuccess: () => navigate(`/p/${programId}/findings`) });
  const dismiss = useMutation({ mutationFn: (id: string) => leadsApi.update(programId, id, { status: 'dismissed' }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId, 'callbacks'] }) });

  return (
    <div>
      <PageHeader
        eyebrow="Test"
        title="Callbacks (OAST)"
        help="callbacks"
        subtitle="Blind SSRF, XXE and injection show only when the target calls a server you control. Copy a tagged callback host into a request (in your proxy), let interactsh record what calls it, and drop its log here: every callback points back to the endpoint and parameter it was tagged for. Use only where the program allows out-of-band testing."
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_1.2fr]">
        <Panel title="1. Your callback server">
          <label className="block text-sm text-dim">Your interactsh (or Collaborator) domain
            <input aria-label="Callback domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="c58bduhe008dovpvhvug.oast.fun" className="mt-1 w-full rounded-lg border border-line bg-raised px-2.5 py-1.5 font-mono text-sm text-ink outline-none focus:border-accent" />
          </label>
          {domain && !validDomain && <p className="mt-1 text-xs text-bad">That is not a domain name.</p>}
          <ol className="mt-3 ml-5 list-decimal space-y-1 text-xs text-dim">
            <li>On your tools machine: <code className="font-mono text-ink">interactsh-client -json -o callbacks.json</code>; it prints your domain. Paste it above.</li>
            <li>Copy a tagged payload (right) into the request in your proxy and send it.</li>
            <li>Drop <code className="font-mono text-ink">callbacks.json</code> in this program&apos;s folder (it is read on its own) or on <Link className="text-accent hover:underline" to={`/p/${programId}/import`}>Import</Link>.</li>
          </ol>
        </Panel>
        <Panel title="2. Tagged payloads for an endpoint">
          <select aria-label="Endpoint for payloads" value={endpointId} onChange={(e) => setEndpointId(e.target.value)} className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm">
            <option value="">Pick an endpoint…</option>
            {eps.data?.map((e) => <option key={e.id} value={e.id}>{e.method} {e.host}{e.pathTemplate}</option>)}
          </select>
          {!validDomain && endpointId && <p className="mt-2 text-xs text-warn">Enter your callback domain first.</p>}
          <ErrorNote error={pay.error} />
          {pay.data && (
            <table className="mt-3 w-full text-xs">
              <thead className="text-left text-dim"><tr><th className="pb-1 font-normal">Where to put it</th><th className="pb-1 font-normal">Payload</th><th /></tr></thead>
              <tbody>
                {pay.data.params.map((p) => (
                  <tr key={p.param} className="border-t border-line align-top">
                    <td className="py-1.5 pr-2 font-mono text-ink">{p.param}<div className="text-[10px] text-faint">tag {p.tag}</div></td>
                    <td className="py-1.5 pr-2">
                      {p.payloads.map((x) => <div key={x.label} className="flex items-center gap-2"><span className="w-20 shrink-0 text-faint">{x.label}</span><code className="min-w-0 truncate font-mono text-accent">{x.value}</code><Copy text={x.value} /></div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
      <Panel title={`3. Callbacks received${cbs.data ? ` (${cbs.data.length})` : ''}`} className="mt-4">
        <ErrorNote error={cbs.error ?? finding.error ?? dismiss.error} />
        {cbs.data?.length === 0 ? (
          <Empty title="No callbacks yet">When interactsh records a call to one of your payloads, drop its log in the program folder; callbacks appear here, linked to their endpoint.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {cbs.data?.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start gap-3 py-2.5">
                <span className={cn('mt-0.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] uppercase', c.protocol === 'dns' ? 'bg-warn/15 text-warn' : 'bg-bad/15 text-bad')}><Radio className="h-3 w-3" aria-hidden />{c.protocol}</span>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="text-ink"><RedactedText text={c.title} /></div>
                  <div className="text-xs text-dim">{fmtTime(c.at)}{c.seen > 1 ? ` · seen ${c.seen}×` : ''} · <code className="font-mono">{c.fullId}</code></div>
                  {c.endpoint ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-good">Points back to</span>
                      <Link to={`/p/${programId}/endpoints/${c.endpoint.id}`} className="inline-flex items-center gap-1 hover:text-accent"><Method m={c.endpoint.method} /><span className="font-mono">{c.endpoint.pathTemplate}</span></Link>
                      {c.param && <span className="text-dim">· {c.param}</span>}
                      {c.exchange && <Link to={`/p/${programId}/traffic?open=${c.exchange.id}`} className="text-accent hover:underline">carrying request</Link>}
                    </div>
                  ) : (
                    <div className="mt-1 text-xs text-faint">Not linked yet: the request that carried it is not stored, and the identifier has no ScopeLace tag.</div>
                  )}
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button tone="primary" className="px-2 py-1 text-xs" disabled={!c.endpoint || finding.isPending} onClick={() => finding.mutate(c.id)}>Make it a finding</Button>
                  <Button className="px-2 py-1 text-xs" onClick={() => dismiss.mutate(c.id)}>Dismiss</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
