import { TOOL_FORMATS } from '../lib/tools';
import { ImportHistory } from '../components/import-history';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router';
import { ProxySync } from '../components/proxy-sync';
import { ExtensionPanel } from '../components/extension-panel';
import { InboxPanel } from '../components/inbox-panel';
import { Button, ErrorNote, PageHeader, Panel, Stat } from '../components/ui';
import { api, type ImportSummary } from '../lib/api';
import { reasonLabel } from '../lib/format';
import type { useLiveEvents } from '../lib/live';

function Summary({ s }: { s: ImportSummary }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Requests in file" value={s.totalEntries} />
        <Stat label={s.dryRun ? 'Would be kept' : 'Kept'} value={s.kept} tone="good" />
        <Stat label="Refused (out of scope)" value={s.refused.total} tone={s.refused.total ? 'warn' : undefined} />
        <Stat label="Already stored" value={s.duplicates} />
      </div>
      <p className="text-sm text-dim">
        Endpoints: {s.endpoints.touched} touched, {s.endpoints.new} new.
        {s.filtered && s.filtered.total > 0 && <> Left out (counted, not stored): {Object.entries(s.filtered.byKind).map(([k, n]) => (k === 'proxy-error-page' ? `${n} error page${n === 1 ? '' : 's'} from your proxy, not the target's answer (the target was down or the wrong scheme was tried)` : `${n} ${k} (capture filters)`)).join(', ')}.</>}
        {s.findings && s.findings.total > 0 && <> Tool findings: {s.findings.added} {s.dryRun ? 'would be added' : 'added'} as unverified hypotheses{s.findings.outOfScope ? `, ${s.findings.outOfScope} out of scope` : ''}{s.findings.repeats ? `, ${s.findings.repeats} already known` : ''}.</>}
      </p>
      {s.leads && (
        <p className="text-sm text-dim">
          Leads: <span className="text-ink">{s.leads.added}</span> {s.dryRun ? 'would be added' : 'new'}
          {Object.keys(s.leads.byKind).length > 0 && ` (${Object.entries(s.leads.byKind).map(([k, n]) => `${n} ${k}`).join(', ')})`}
          {s.leads.repeats ? `, ${s.leads.repeats} already known` : ''}
          {s.leads.outOfScope ? <>, <span className="text-warn">{s.leads.outOfScope} out of scope (counted, not stored)</span></> : ''}.
        </p>
      )}
      {s.kept === 0 && s.duplicates === 0 && s.refused.total > 0 && (
        <div role="note" className="rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-sm text-ink">
          <span className="font-medium text-warn">Nothing in this file is in scope for this program.</span> Is the right program selected?
          Pick another in the sidebar, or{' '}
          <Link className="text-accent underline" to="/new">
            create a program
          </Link>{' '}
          whose scope covers {Object.keys(s.refused.byHost).slice(0, 3).join(', ')}
          {Object.keys(s.refused.byHost).length > 3 ? ' and others' : ''}. Only import traffic you are authorized to test.
        </div>
      )}
      {s.refused.total > 0 && (
        <div className="text-sm">
          <div className="mb-1 text-dim">Refused by host</div>
          <ul className="space-y-1">
            {Object.entries(s.refused.byHost).map(([h, n]) => (
              <li key={h} className="flex justify-between font-mono text-xs"><span>{h}</span><span className="text-warn">{n}</span></li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {Object.entries(s.refused.byReason).map(([r, n]) => (
              <span key={r} className="rounded border border-line px-2 py-0.5 text-dim">{reasonLabel[r] ?? r}: {n}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ImportPage() {
  const { programId = '' } = useParams();
  const live = useOutletContext<ReturnType<typeof useLiveEvents>>();
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<{ processed: number; total: number } | null>(null);
  const preview = useMutation({ mutationFn: (f: File) => api.importFile(programId, f, true) });
  const commit = useMutation({
    mutationFn: (f: File) => api.importFile(programId, f, false),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId] }),
    onSettled: () => setProgress(null),
  });

  useEffect(
    () =>
      live.subscribe((e) => {
        if (e.type === 'import.progress' && e.data) setProgress({ processed: Number(e.data.processed), total: Number(e.data.total) });
      }),
    [live],
  );

  const choose = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    commit.reset();
    preview.mutate(f);
  };

  return (
    <div className="max-w-4xl">
      <PageHeader title="Import" subtitle="Captured traffic, tool results or API documentation. You see a preview first; nothing is stored until you confirm." />
      <ol className="mb-4 grid gap-2 text-xs text-dim sm:grid-cols-3" aria-label="How testing works here">
        <li className="rounded-lg border border-line bg-panel p-3"><span className="font-medium text-ink">1. Capture.</span> The browser extension, your proxy or a file brings traffic in. Nothing is sent from here.</li>
        <li className="rounded-lg border border-line bg-panel p-3"><span className="font-medium text-ink">2. Test.</span> Copy a request into Caido, Burp, Postman or curl, change it and send it from there.</li>
        <li className="rounded-lg border border-line bg-panel p-3"><span className="font-medium text-ink">3. Read back.</span> What you sent comes back through <Link className="text-accent hover:underline" to={`/p/${programId}/returned`}>Back from Proxy</Link> or a results file, and is linked to the endpoint.</li>
      </ol>
      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          choose(e.dataTransfer.files[0]);
        }}
        className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-panel px-6 py-10 text-center hover:border-accent/60"
      >
        <FileUp className="h-8 w-8 text-accent" aria-hidden />
        <span className="mt-2 font-medium">{file ? file.name : 'Drop a file here, or click to choose'}</span>
        <span className="mt-1 text-xs text-dim">HAR, Burp, ZAP, OpenAPI, Postman, curl and {TOOL_FORMATS.length} tool result formats: <Link to="../readers" relative="path" className="text-accent hover:underline">Tool readers</Link> lists them with the command for each.</span>
        <input type="file" accept=".har,.json,.jsonl,.ndjson,.xml,.yaml,.yml,.txt,.csv,.jtl,.sarif,.nessus,.js" className="sr-only" aria-label="Traffic file" onChange={(e) => choose(e.target.files?.[0])} />
      </label>

      <div className="mt-4 space-y-4">
        <ErrorNote error={preview.error ?? commit.error} />
        {preview.isPending && <p className="text-sm text-dim">Reading the file…</p>}
        {preview.data && !commit.data && (
          <Panel
            title="Preview"
            action={
              <Button tone="primary" disabled={commit.isPending || (preview.data.kept === 0 && !preview.data.leads?.added && !preview.data.findings?.added && !preview.data.refused.total)} onClick={() => file && commit.mutate(file)}>
                {preview.data.kept === 0 && !preview.data.leads?.added && preview.data.refused.total ? `Only list the ${Object.keys(preview.data.refused.byHost).length} hosts for Discovery` : preview.data.leads && preview.data.kept === 0 ? `Import ${preview.data.leads.added} leads` : `Import ${preview.data.kept} ${preview.data.adapter === 'url-list' || ['openapi', 'postman', 'insomnia', 'bruno', 'curl'].includes(preview.data.adapter) ? 'declared endpoints' : 'requests'}`}
              </Button>
            }
          >
            <Summary s={preview.data} />
          </Panel>
        )}
        {commit.isPending && (
          <Panel title="Importing">
            <div className="h-2 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuemin={0} aria-valuemax={progress?.total ?? 1} aria-valuenow={progress?.processed ?? 0}>
              <div className="h-full bg-accent transition-all" style={{ width: progress ? `${(progress.processed / progress.total) * 100}%` : '15%' }} />
            </div>
          </Panel>
        )}
        {commit.data && (
          <Panel title="Imported" action={<Link className="text-sm text-accent underline" to={`/p/${programId}/traffic`}>Open Traffic</Link>}>
            <Summary s={commit.data} />
          </Panel>
        )}
      </div>
      {/* Target of "Connect your proxy" on empty pages. */}
      <div id="live" className="scroll-mt-4">
        <ProxySync programId={programId} />
      </div>
      <InboxPanel programId={programId} />
      <ExtensionPanel programId={programId} />
      <div className="mt-4"><ImportHistory programId={programId} /></div>
    </div>
  );
}
