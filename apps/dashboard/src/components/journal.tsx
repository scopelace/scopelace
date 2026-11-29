import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NotebookPen, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, findingsApi } from '../lib/api';
import { RedactedText } from './redacted-text';
import { Button, ErrorNote, Panel } from './ui';

/**
 * Notes: what you tried, what you saw, what to do next. On an endpoint they
 * are about that endpoint; on the Journal page, about the whole program (or
 * any endpoint you pick). They go into the report's work log, masked.
 */
export function JournalPanel({ programId, endpointId, title = 'Notes' }: { programId: string; endpointId?: string; title?: string }) {
  const qc = useQueryClient();
  const key = ['program', programId, 'journal', endpointId ?? 'all'];
  const list = useQuery({ queryKey: key, queryFn: () => findingsApi.journal(programId, endpointId) });
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId), enabled: !endpointId });
  const [text, setText] = useState('');
  const [about, setAbout] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['program', programId, 'journal'] });
  const add = useMutation({
    mutationFn: () => findingsApi.addNote(programId, { text, ...((endpointId ?? about) && { endpointId: endpointId ?? about }) }),
    onSuccess: () => {
      setText('');
      refresh();
    },
  });
  const del = useMutation({ mutationFn: (id: string) => findingsApi.removeNote(programId, id), onSuccess: refresh });
  const label = new Map((eps.data ?? []).map((e) => [e.id, `${e.method} ${e.pathTemplate}`]));
  return (
    <Panel title={<span className="inline-flex items-center gap-2"><NotebookPen className="h-4 w-4" aria-hidden /> {title}</span>}>
      <div className="flex flex-wrap items-start gap-2">
        <textarea aria-label="Note" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="What you tried, what you saw, what to do next" className="min-w-64 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" />
        {!endpointId && (
          <select aria-label="About endpoint" value={about} onChange={(e) => setAbout(e.target.value)} className="max-w-64 rounded-lg border border-line bg-raised px-2 py-1.5 text-xs">
            <option value="">The whole program</option>
            {(eps.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.method} {e.pathTemplate}</option>)}
          </select>
        )}
        <Button tone="primary" disabled={!text.trim() || add.isPending} onClick={() => add.mutate()}>Add note</Button>
      </div>
      <ul className="mt-3 space-y-2">
        {list.data?.map((n) => (
          <li key={n.id} className="group flex items-start gap-2 text-sm">
            <span className="w-28 shrink-0 font-mono text-[11px] text-faint">{new Date(n.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            <div className="min-w-0 flex-1">
              {!endpointId && n.endpointId && <Link to={`/p/${programId}/endpoints/${n.endpointId}`} className="mr-2 font-mono text-[11px] text-dim hover:text-accent">{label.get(n.endpointId) ?? 'endpoint'}</Link>}
              <span className="whitespace-pre-wrap">{n.author && <span className="mr-1.5 rounded bg-violet/15 px-1 text-[10px] text-violet">{n.author}</span>}<RedactedText text={n.text} /></span>
            </div>
            <button type="button" onClick={() => del.mutate(n.id)} aria-label="Delete note" className="text-faint opacity-0 group-hover:opacity-100 hover:text-bad"><Trash2 className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
      {list.data?.length === 0 && <p className="mt-2 text-xs text-faint">No notes yet. They go into the report&apos;s work log.</p>}
      <ErrorNote error={list.error ?? add.error ?? del.error} />
    </Panel>
  );
}
