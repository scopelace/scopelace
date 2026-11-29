import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { fmtTime } from '../lib/format';

export function AuditPage() {
  const audit = useQuery({ queryKey: ['audit'], queryFn: api.audit, refetchInterval: 5000 });
  return (
    <div>
      <PageHeader title="Audit Log" subtitle="Every change and import, newest first. Append-only." />
      <div className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full text-sm">
          <thead className="bg-raised text-left text-xs text-dim">
            <tr><th className="px-3 py-2 font-normal">When</th><th className="px-3 py-2 font-normal">Actor</th><th className="px-3 py-2 font-normal">Action</th><th className="px-3 py-2 font-normal">Target</th><th className="px-3 py-2 font-normal">Detail</th></tr>
          </thead>
          <tbody>
            {audit.data?.map((a) => (
              <tr key={a.id} className="border-t border-line align-top">
                <td className="whitespace-nowrap px-3 py-1.5 text-xs text-dim">{fmtTime(a.at)}</td>
                <td className="px-3 py-1.5 text-xs">{a.actor}</td>
                <td className="px-3 py-1.5 font-mono text-xs">{a.action}</td>
                <td className="px-3 py-1.5 font-mono text-xs text-dim">{a.targetType}{a.targetId && `:${a.targetId}`}</td>
                <td className="max-w-lg truncate px-3 py-1.5 font-mono text-[11px] text-faint" title={JSON.stringify(a.detail)}>{a.detail ? JSON.stringify(a.detail) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
