import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowDown, Check, ClipboardCopy, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel } from '../components/ui';
import { decodeApi, type DecodeResult, type Encoding } from '../lib/api';

/*
 * Decoder: paste a value, see every layer peeled off (URL, base64, hex,
 * JWT…), what the plain value looks like, and, when it is an ID, the
 * neighbouring IDs encoded the same way, ready to copy into your proxy.
 * Below, the encoded IDs already seen in this program's traffic.
 */

const ENC_TEXT: Record<Encoding, string> = {
  url: 'URL (percent) encoding',
  base64: 'Base64',
  base64url: 'Base64url',
  hex: 'Hex',
  jwt: 'JWT (header . payload; the signature is not checked)',
  html: 'HTML entities',
  unicode: '\\u escapes',
};

const HINT_TEXT = {
  number: 'A plain number: try the neighbours as another user.',
  'prefixed-number': 'A typed number (like user:1002): try the neighbours as another user.',
  uuid: 'A UUID: not guessable, but check whether IDs leak elsewhere (lists, exports, other users’ responses).',
  'json-id': 'A JSON object carrying an ID: change the ID, keep the rest, and encode it the same way.',
  email: 'An email address: try another test user’s address.',
} as const;

function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-dim hover:border-accent hover:text-ink"
      aria-label={`${label}: ${text.slice(0, 40)}`}
    >
      {done ? <Check className="h-3 w-3 text-good" aria-hidden /> : <ClipboardCopy className="h-3 w-3" aria-hidden />}
      {done ? 'Copied' : label}
    </button>
  );
}

function Result({ r }: { r: DecodeResult }) {
  if (r.steps.length === 0) return <p className="text-sm text-dim">No encoding recognised: this looks like plain text already.</p>;
  return (
    <div className="space-y-3">
      <ol className="space-y-2" aria-label="Decoding steps">
        {r.steps.map((s, i) => (
          <li key={i}>
            <div className="mb-1 flex items-center gap-2 text-xs text-dim">
              <ArrowDown className="h-3.5 w-3.5 text-accent" aria-hidden />
              <span className="font-mono text-accent">{i + 1}</span> {ENC_TEXT[s.encoding]}
            </div>
            <div className="flex items-start gap-2">
              <pre className="min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-raised p-2.5 font-mono text-xs text-ink">{s.output}</pre>
              <Copy text={s.output} />
            </div>
          </li>
        ))}
      </ol>
      {r.hint && (
        <div className="rounded-lg border border-violet/40 bg-violet/5 p-3">
          <div className="text-sm font-medium text-ink">Looks like an ID: <span className="font-mono">{r.hint.value}</span></div>
          <p className="mt-0.5 text-xs text-dim">{HINT_TEXT[r.hint.kind]} Only on accounts you own or were given, within the program&apos;s rules.</p>
          {r.reencoded.length > 0 && (
            <table className="mt-2 w-full text-xs">
              <thead className="text-left text-dim"><tr><th className="pb-1 font-normal">Plain</th><th className="pb-1 font-normal">Encoded the same way ({r.steps.map((s) => s.encoding).join(' → ')})</th><th /></tr></thead>
              <tbody>
                {r.reencoded.map((n) => (
                  <tr key={n.plain} className="border-t border-line">
                    <td className="py-1 pr-3 font-mono text-ink">{n.plain}</td>
                    <td className="break-all py-1 pr-2 font-mono text-accent">{n.encoded}</td>
                    <td className="py-1 text-right"><Copy text={n.encoded} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

export function DecoderPage() {
  const { programId = '' } = useParams();
  const [params] = useSearchParams();
  const [text, setText] = useState(params.get('text') ?? '');
  const run = useMutation({ mutationFn: (t: string) => decodeApi.decode(t) });
  const found = useQuery({ queryKey: ['program', programId, 'encoded-ids'], queryFn: () => decodeApi.encodedIds(programId) });
  const go = (t: string) => {
    setText(t);
    if (t.trim()) run.mutate(t.trim());
  };
  useEffect(() => {
    const t = params.get('text');
    if (t) go(t);
    // Run once for a value handed over in the link.
  }, []);

  return (
    <div>
      <PageHeader
        eyebrow="Test"
        title="Decoder"
        help="decoder"
        subtitle="Peel URL, base64, hex, JWT and other layers off a value. When the plain value is an ID, the neighbouring IDs come back encoded the same way, ready to paste into Caido, Burp or ZAP. Decoding happens on this machine; nothing is stored or sent."
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Value to decode">
          <textarea
            aria-label="Value to decode"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') go(text); }}
            rows={5}
            spellCheck={false}
            placeholder="dXNlcjoxMDAy, a JWT, %7B%22id%22%3A7%7D…"
            className="w-full rounded-lg border border-line bg-raised p-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
          />
          <div className="mt-2 flex items-center gap-2">
            <Button tone="primary" disabled={!text.trim() || run.isPending} onClick={() => go(text)}><Wand2 className="h-4 w-4" aria-hidden /> Decode</Button>
            <span className="text-xs text-faint">⌘/Ctrl + Enter</span>
          </div>
          <div className="mt-2"><ErrorNote error={run.error} /></div>
        </Panel>
        <Panel title="Layers">
          {run.data ? <Result r={run.data} /> : <p className="text-sm text-dim">Paste a value and press Decode, or pick one found in your traffic below.</p>}
        </Panel>
      </div>
      <Panel title={`Encoded IDs in this program's traffic${found.data ? ` (${found.data.length})` : ''}`} className="mt-4">
        <ErrorNote error={found.error} />
        {found.data?.length === 0 ? (
          <Empty title="None found">No path segment, query value or JSON value in the last 600 requests decodes to something ID-like. Masked secrets are never decoded.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-dim">
                <tr><th className="pb-2 font-normal">Endpoint</th><th className="pb-2 font-normal">Where</th><th className="pb-2 font-normal">Value</th><th className="pb-2 font-normal">Decodes to</th><th className="pb-2 font-normal">Seen</th><th /></tr>
              </thead>
              <tbody>
                {found.data?.map((f) => (
                  <tr key={`${f.endpointId}-${f.side}-${f.where}-${f.raw}`} className="border-t border-line align-top">
                    <td className="py-1.5 pr-3">
                      <Link to={`/p/${programId}/endpoints/${f.endpointId}`} className="flex items-center gap-1.5 hover:text-accent"><Method m={f.method} /><span className="max-w-72 truncate font-mono text-xs">{f.endpoint}</span></Link>
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-dim">{f.side} {f.where}</td>
                    <td className="max-w-56 break-all py-1.5 pr-3 font-mono text-xs">{f.raw}</td>
                    <td className="py-1.5 pr-3 font-mono text-xs"><span className="text-ink">{f.decoded}</span><div className="text-[10px] text-faint">{f.chain.join(' → ')}</div></td>
                    <td className="py-1.5 pr-3 text-xs text-dim">{f.count}×</td>
                    <td className="py-1.5 text-right">
                      <button type="button" onClick={() => { go(f.raw); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className={cn('rounded border border-line px-2 py-0.5 text-[11px] text-dim hover:border-accent hover:text-ink')}>Decode</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-faint">An ID that is only encoded, not signed or random, is a classic access-control lead: decode it, change the number, encode it back and replay as another test user in your proxy. Record what you try on the endpoint&apos;s journal.</p>
      </Panel>
    </div>
  );
}
