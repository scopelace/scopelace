import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCode2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { RedactedText } from '../components/redacted-text';
import { Button, cn, Empty, ErrorNote, Method, PageHeader, Panel } from '../components/ui';
import { GetStarted } from '../components/get-started';
import { jsApi } from '../lib/api';
import { fmtBytes } from '../lib/format';

/*
 * JavaScript files the app sent while you browsed, read for the API they
 * mention. Paths no request has reached yet come first: routes the UI did
 * not call, admin calls hidden behind a role, old versions left in a bundle.
 */
export function JsFilesPage() {
  const { programId = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'js-files'], queryFn: () => jsApi.files(programId) });
  const declare = useMutation({ mutationFn: () => jsApi.declare(programId), onSuccess: () => void qc.invalidateQueries({ queryKey: ['program', programId] }) });
  const [onlyUnseen, setOnlyUnseen] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const totals = useMemo(() => {
    const f = q.data ?? [];
    return { files: f.length, unseen: f.reduce((a, x) => a + x.unseen, 0), changed: f.reduce((a, x) => a + (x.changes?.added.length ?? 0), 0), secrets: f.reduce((a, x) => a + x.secrets.length, 0), maps: f.filter((x) => x.sourceMap).length };
  }, [q.data]);

  return (
    <div>
      <PageHeader
        eyebrow="Map"
        title="Routes in JavaScript"
        help="js-files"
        subtitle="The scripts the app sent you, read for the API they mention: paths, other hosts, masked secrets, source maps, and what changed between versions of the same bundle. New routes and paths nobody has called yet come first. Nothing is fetched or run; only stored responses are read."
        action={<Button tone="primary" disabled={!totals.unseen || declare.isPending} onClick={() => declare.mutate()}>Add unseen paths to the declared surface</Button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ['Scripts read', totals.files],
          ['Paths not called yet', totals.unseen],
          ['New in the latest versions', totals.changed],
          ['Masked secrets inside', totals.secrets],
          ['With a source map', totals.maps],
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-lg border border-line bg-panel p-3">
            <div className="text-xs text-dim">{k}</div>
            <div className="mt-1 font-mono text-2xl text-ink">{v}</div>
          </div>
        ))}
      </div>
      {declare.data && <p className="mb-3 text-sm text-good">Added {declare.data.kept} path{declare.data.kept === 1 ? '' : 's'} to the declared surface. <Link className="underline" to={`/p/${programId}/surface`}>Compare with traffic on Map → Tree →</Link></p>}
      <ErrorNote error={q.error ?? declare.error} />
      <label className="mb-3 inline-flex items-center gap-2 text-sm text-dim">
        <input type="checkbox" checked={onlyUnseen} onChange={(e) => setOnlyUnseen(e.target.checked)} /> Only paths no request has reached yet
      </label>
      {q.data?.length === 0 ? (
        <Empty title="No scripts captured yet" action={<GetStarted />}>Browse the app through your proxy (or the browser extension) so its .js files are recorded, then come back.</Empty>
      ) : (
        <div className="space-y-3">
          {q.data?.map((f) => {
            const eps = f.endpoints.filter((e) => !onlyUnseen || (!e.seen && e.inScope));
            const isOpen = open === f.url || (open === null && f === q.data![0]);
            return (
              <Panel
                key={f.url}
                title={
                  <button type="button" onClick={() => setOpen(isOpen ? '' : f.url)} className="flex min-w-0 items-center gap-2 text-left">
                    <FileCode2 className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                    <span className="truncate font-mono text-xs">{f.url}</span>
                  </button>
                }
                action={
                  <span className="flex shrink-0 items-center gap-2 text-xs text-dim">
                    {f.changes && f.changes.added.length > 0 && <span className="rounded bg-accent/15 px-1.5 py-0.5 text-accent">{f.changes.added.length} new in this version</span>}
                    {f.versions > 1 && <span className="text-faint">{f.versions} versions</span>}
                    {f.unseen > 0 && <span className="rounded bg-warn/15 px-1.5 py-0.5 text-warn">{f.unseen} not called</span>}
                    {f.secrets.length > 0 && <span className="rounded bg-bad/15 px-1.5 py-0.5 text-bad">{f.secrets.length} secret{f.secrets.length === 1 ? '' : 's'}</span>}
                    {f.sourceMap && <span className="rounded bg-violet/15 px-1.5 py-0.5 text-violet">source map</span>}
                    {fmtBytes(f.size)}
                  </span>
                }
              >
                {isOpen && f.changes && (f.changes.added.length > 0 || f.changes.removed.length > 0) && (
                  <div className="mb-4 rounded-md border border-accent/30 bg-accent/5 p-3 text-xs" aria-label="Changed since the previous version">
                    <div className="mb-1.5 text-ink">Changed since the previous version <span className="text-dim">({new Date(f.changes.since).toLocaleString()}, <span className="font-mono">{f.changes.previousUrl.split('/').pop()}</span>)</span></div>
                    <ul className="space-y-0.5">
                      {f.changes.added.map((e) => <li key={`+${e.method}${e.path}`} className="flex items-center gap-2"><span className="w-12 text-good">added</span><Method m={e.method} /><span className="font-mono text-ink">{e.host && <span className="text-dim">{e.host}</span>}{e.path}</span></li>)}
                      {f.changes.removed.map((e) => <li key={`-${e.method}${e.path}`} className="flex items-center gap-2"><span className="w-12 text-faint">removed</span><Method m={e.method} /><span className="font-mono text-faint line-through">{e.path}</span></li>)}
                    </ul>
                    <p className="mt-1.5 text-faint">New routes in a release are new code: worth a look first (security) and a check that they work (QA).</p>
                  </div>
                )}
                {isOpen && (
                  <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                    <div>
                      <div className="eyebrow mb-1.5 !text-[10px]">API paths ({eps.length}{onlyUnseen ? ' not called yet' : ''})</div>
                      {eps.length === 0 ? <p className="text-xs text-dim">Nothing {onlyUnseen ? 'new' : 'found'} in this file.</p> : (
                        <ul className="max-h-80 space-y-1 overflow-auto">
                          {eps.map((e) => (
                            <li key={`${e.host ?? ''}${e.method}${e.path}`} className="flex items-center gap-2 text-xs">
                              <Method m={e.method} />
                              <span className={cn('min-w-0 flex-1 truncate font-mono', e.inScope ? 'text-ink' : 'text-faint line-through')}>{e.host && <span className="text-dim">{e.host}</span>}{e.path}</span>
                              <span className={cn('shrink-0', e.seen ? 'text-good' : e.inScope ? 'text-warn' : 'text-faint')}>{e.seen ? 'seen' : e.inScope ? 'not called' : 'out of scope'}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="space-y-3 text-xs">
                      {f.secrets.length > 0 && (
                        <div>
                          <div className="eyebrow mb-1 !text-[10px]">Masked secrets</div>
                          <div className="flex flex-wrap gap-1">{f.secrets.map((s) => <RedactedText key={s} text={s} />)}</div>
                          <p className="mt-1 text-faint">Check whether each is a public client key or a real secret.</p>
                        </div>
                      )}
                      {f.sourceMap && <div><div className="eyebrow mb-1 !text-[10px]">Source map</div><code className="break-all font-mono text-ink">{f.sourceMap}</code><p className="mt-1 text-faint">Original source, comments, sometimes keys. Open it through your proxy if it is in scope.</p></div>}
                      {f.hosts.length > 0 && (
                        <div>
                          <div className="eyebrow mb-1 !text-[10px]">Hosts it talks to</div>
                          <ul className="space-y-0.5">{f.hosts.slice(0, 20).map((h) => <li key={h.host} className={cn('font-mono', h.inScope ? 'text-ink' : 'text-faint')}>{h.host}{!h.inScope && ' · out of scope'}</li>)}</ul>
                        </div>
                      )}
                      {f.keywords.length > 0 && <div><div className="eyebrow mb-1 !text-[10px]">Words worth a look</div><div className="flex flex-wrap gap-1">{f.keywords.map((k) => <span key={k} className="rounded border border-line px-1.5 font-mono text-dim">{k}</span>)}</div></div>}
                      <Link to={`/p/${programId}/traffic?open=${f.exchangeId}`} className="inline-block text-accent hover:underline">Open the response →</Link>
                    </div>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
}
