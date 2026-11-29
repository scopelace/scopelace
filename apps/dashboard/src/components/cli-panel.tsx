import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Terminal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ingestApi, systemApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Button, CopyButton, ErrorNote, Panel } from './ui';

/*
 * Keys for the command-line tool (scripts and CI on this computer): import
 * files, query traffic, retest findings, write the report. A key belongs to
 * one program, is shown once, and can be revoked here.
 */

export function CliPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const key = ['program', programId, 'ingest-keys'];
  const keys = useQuery({ queryKey: key, queryFn: () => ingestApi.list(programId) });
  const [label, setLabel] = useState('CI');
  const [fresh, setFresh] = useState<string | null>(null);
  const create = useMutation({ mutationFn: () => ingestApi.create(programId, label, 'automation'), onSuccess: (r) => { setFresh(r.token); void qc.invalidateQueries({ queryKey: key }); } });
  const revoke = useMutation({ mutationFn: (id: string) => ingestApi.revoke(programId, id), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const mine = (keys.data ?? []).filter((k) => k.kind === 'automation');
  const k = fresh ?? 'slk_…';
  return (
    <Panel title="Command line" action={<Terminal className="h-4 w-4 text-accent" aria-hidden />}>
      <p className="text-sm text-dim">For scripts and CI on this computer: import tool results, query traffic, retest findings after a fix, write the report. A key works for this program only and cannot change scope or decide findings.</p>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <input aria-label="Key name" value={label} onChange={(e) => setLabel(e.target.value)} className="w-48 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
        <Button type="submit" disabled={create.isPending || !label.trim()}>Create key</Button>
        <span className="text-xs text-faint">Your password is asked first.</span>
      </form>
      {fresh && <p className="mt-2 rounded-md border border-warn/50 bg-warn/10 p-2 text-xs"><span className="text-warn">Copy it now, it is shown once:</span> <code className="break-all font-mono text-ink">{fresh}</code></p>}
      <pre aria-label="Command-line examples" className="mt-3 overflow-x-auto rounded-md border border-line bg-raised p-2.5 font-mono text-[11px] leading-5 text-dim [font-variant-ligatures:none]">{`export SCOPELACE_KEY=${k}
pnpm cli import nuclei.jsonl ffuf.json        # tool results, HAR, Burp XML
pnpm cli query 'status:2xx and resp.body:"email"'
pnpm cli retest --fail-on-open               # exit 1 while a finding is still open
pnpm cli results junit.xml                   # JUnit or Newman results as case results
pnpm cli gate --suite smoke --fail           # exit 1 while the release gate says no-go
pnpm cli report --out report.md`}</pre>
      <McpHelp k={k} />
      {mine.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-md border border-line text-sm">
          {mine.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-3 px-3 py-1.5">
              <span>{x.label}</span>
              <code className="font-mono text-xs text-faint">{x.prefix}…</code>
              <span className="text-xs text-dim">{x.uses} use{x.uses === 1 ? '' : 's'}{x.lastUsedAt ? `, last ${fmtTime(x.lastUsedAt)}` : ''}</span>
              <button type="button" onClick={() => revoke.mutate(x.id)} aria-label={`Revoke ${x.label}`} className="ml-auto inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2"><ErrorNote error={keys.error ?? create.error ?? revoke.error} /></div>
    </Panel>
  );
}

/** The same key lets an AI client you already use read this program through MCP: read-only, on this computer. */
function McpHelp({ k }: { k: string }) {
  const sys = useQuery({ queryKey: ['system'], queryFn: systemApi.status });
  const mcp = sys.data?.mcp;
  if (!mcp) return null;
  const config = JSON.stringify({ mcpServers: { scopelace: { command: mcp.command, args: mcp.args, env: { SCOPELACE_KEY: k } } } }, null, 2);
  return (
    <details className="mt-3 rounded-md border border-line bg-raised/40 p-2.5 text-sm">
      <summary className="cursor-pointer text-dim">Use it from your AI client (MCP)</summary>
      <p className="mt-2 text-xs text-dim">
        Claude Desktop or Claude Code, Cursor, LM Studio, Open WebUI or any MCP client, with your own or a local model, can read this program: the API map, findings, stored traffic (secrets already masked), the retest state and the report.
        It is <b>read-only</b>: no tool imports, changes scope, decides a finding or sends a request. Add this to the client&apos;s MCP settings:
      </p>
      <div className="mt-2 flex items-start gap-2">
        <pre aria-label="MCP client configuration" className="min-w-0 flex-1 overflow-x-auto rounded-md border border-line bg-raised p-2.5 font-mono text-[11px] leading-5 text-dim">{config}</pre>
        <CopyButton text={config} label="Copy" />
      </div>
      <p className="mt-1.5 text-xs text-faint">What the client&apos;s model reads leaves this computer only if that model is a cloud one. Captured traffic is marked as untrusted for it.</p>
    </details>
  );
}
