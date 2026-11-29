import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Panel } from './ui';

/** Every import of this program, newest first: what was kept, refused as out of scope, or already there. */
export function ImportHistory({ programId }: { programId: string }) {
  const runs = useQuery({ queryKey: ['program', programId, 'imports'], queryFn: () => api.imports(programId) });
  if (!runs.data?.length) return null;
  return (
    <Panel title="Recent imports">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-dim">
          <tr><th className="pb-2 font-normal">File</th><th className="pb-2 font-normal">Kept</th><th className="pb-2 font-normal">Refused</th><th className="pb-2 font-normal">Already there</th><th className="pb-2 font-normal">When</th></tr>
        </thead>
        <tbody>
          {runs.data.slice(0, 20).map((r) => (
            <tr key={r.id} className="border-t border-line">
              <td className="py-1.5 pr-2 font-mono text-xs">{r.fileName}{r.status === 'failed' && <span className="ml-2 text-bad">failed</span>}</td>
              <td className="tabular-nums">{r.keptEntries}</td>
              <td className={r.refusedEntries ? 'tabular-nums text-warn' : 'tabular-nums text-dim'}>{r.refusedEntries}</td>
              <td className="tabular-nums text-dim">{r.duplicateEntries}</td>
              <td className="text-xs text-dim">{fmtTime(r.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
