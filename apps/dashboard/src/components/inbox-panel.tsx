import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, FolderInput, RefreshCw } from 'lucide-react';
import { TOOL_FORMATS } from '../lib/tools';
import { inboxApi } from '../lib/api';
import { fmtBytes, fmtTime } from '../lib/format';
import { Button, cn, ErrorNote, Panel } from './ui';

/** Formats the drop folder recognises, and the output setting each tool needs. */

const STATUS_TONE: Record<string, string> = { imported: 'text-good', nothing: 'text-dim', duplicate: 'text-dim', failed: 'text-bad', rejected: 'text-bad' };
const STATUS_LABEL: Record<string, string> = { nothing: 'nothing found' };

/** One line on what a file gave, or why it failed. */
function outcome(f: { status: string; detail: Record<string, unknown> | null }): string {
  const d = f.detail ?? {};
  const n = (k: string) => (typeof d[k] === 'number' ? (d[k] as number) : 0);
  const again = n('seenAgain') ? ` · the same file came again${n('seenAgain') > 1 ? ` ${n('seenAgain')} times` : ''}, not imported twice` : '';
  if (f.status === 'failed' || f.status === 'rejected') return String(d['error'] ?? 'Could not be read');
  if (f.status === 'nothing') return String(d['note'] ?? 'The tool found nothing');
  if ('results' in d) return `${n('results')} test results · ${n('updated')} cases updated, ${n('created')} new${again}`;
  const parts = [`${n('kept')} kept`, n('refused') ? `${n('refused')} out of scope` : '', n('duplicates') ? `${n('duplicates')} already here` : '', n('findings') ? `${n('findings')} findings` : ''].filter(Boolean);
  return parts.join(' · ') + again;
}

export function InboxPanel({ programId }: { programId: string }) {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ['program', programId, 'inbox'], queryFn: () => inboxApi.state(programId), refetchInterval: 10_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ['program', programId] });
  const watch = useMutation({ mutationFn: (on: boolean) => inboxApi.watch(programId, on), onSuccess: refresh });
  const scan = useMutation({ mutationFn: () => inboxApi.scan(programId), onSuccess: refresh });
  const s = state.data;

  return (
    <Panel
      title="Drop folder (tool results)"
      className="mt-4"
      action={
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s?.watch ?? true} disabled={watch.isPending} onChange={(e) => watch.mutate(e.target.checked)} />
          {s?.watch ?? true ? 'Watching (on by default)' : 'Off: files wait'}
        </label>
      }
    >
      <p className="text-sm text-dim">
        Tools you run (for example in a VM) save their results into this folder, and ScopeLace imports each new file automatically: scope check, redaction, then
        Traffic, the API Map and Findings. Files move to <span className="font-mono">done/</span> or <span className="font-mono">failed/</span> afterwards.
      </p>
      <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-2">
        <FolderInput className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" title={s?.folder}>{s?.folder ?? '…'}</code>
        <button type="button" className="text-dim hover:text-ink" aria-label="Copy folder path" onClick={() => s && void navigator.clipboard.writeText(s.folder)}>
          <Copy className="h-4 w-4" />
        </button>
        <Button onClick={() => scan.mutate()} disabled={scan.isPending}>
          <RefreshCw className={cn('h-3.5 w-3.5', scan.isPending && 'animate-spin')} aria-hidden /> Scan now
        </Button>
      </div>
      <div className="mt-2 font-mono text-xs text-faint">
        {s && `${s.imported} imported · ${s.failed} failed${s.lastScanAt ? ` · last scan ${fmtTime(s.lastScanAt)}` : ''}`}
        {s?.lastError && <span className="text-warn"> · {s.lastError}</span>}
      </div>
      <ErrorNote error={watch.error ?? scan.error} />

      <div className="mt-4">
        <div className="eyebrow mb-2">Recent files</div>
          <ul className="space-y-1 text-xs">
            {s?.recent.length === 0 && <li className="text-dim">Nothing yet.</li>}
            {s?.recent.map((f) => (
              <li key={f.id}>
                <div className="flex items-center gap-2">
                  <span className={cn('w-24 shrink-0', STATUS_TONE[f.status] ?? 'text-dim')}>{STATUS_LABEL[f.status] ?? f.status}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-ink" title={f.name}>{f.name}</span>
                  <span className="shrink-0 font-mono text-faint">{f.adapter ?? ''} {fmtBytes(f.bytes)}</span>
                </div>
                <div className="ml-[6.5rem] truncate text-faint" title={outcome(f)}>{outcome(f)}</div>
              </li>
            ))}
          </ul>
          {!!s?.notRead?.length && (
            <div className="mt-3 rounded-md border border-warn/40 bg-warn/5 px-3 py-2">
              <div className="eyebrow mb-1 text-warn">Not read ({s.notRead.length})</div>
              <ul className="space-y-1 text-xs">
                {s.notRead.map((f) => (
                  <li key={f.name}><span className="font-mono text-ink">{f.name}</span> <span className="text-faint">· {f.reason}</span></li>
                ))}
              </ul>
            </div>
          )}
      </div>
      <details id="formats" className="mt-4 rounded-md border border-line bg-raised/40 px-3 py-2">
        <summary className="cursor-pointer text-sm text-dim">Recognised formats ({TOOL_FORMATS.length}): what to run, and what each gives. Commands for each: Capture → Tool readers</summary>
        <div className="mt-2">
          <table className="w-full text-xs">
            <tbody>
              {TOOL_FORMATS.map((f) => (
                <tr key={f.tool} className="border-t border-line first:border-0">
                  <td className="py-1.5 pr-2 text-ink">{f.tool}</td>
                  <td className="py-1.5 pr-2 font-mono text-dim">{f.output}</td>
                  <td className="py-1.5 text-faint">{f.gives}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="mt-4 text-xs text-faint">
        Share only this folder with a VM, never ScopeLace's data folder. Links inside it are refused, and nothing is read while the kill switch is on.
      </p>
    </Panel>
  );
}
