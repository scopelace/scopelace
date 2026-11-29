import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { findingsApi } from '../lib/api';
import { fmtTime } from '../lib/format';
import { RedactedText } from './redacted-text';
import { Button, ErrorNote } from './ui';

/** The team's discussion of one finding; travels with the team folder. Secrets typed here are masked. */
export function FindingComments({ programId, findingId }: { programId: string; findingId: string }) {
  const qc = useQueryClient();
  const key = ['program', programId, 'comments', findingId];
  const q = useQuery({ queryKey: key, queryFn: () => findingsApi.comments(programId, findingId) });
  const [text, setText] = useState('');
  const add = useMutation({ mutationFn: () => findingsApi.addComment(programId, findingId, text), onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: key }); } });
  const del = useMutation({ mutationFn: (id: string) => findingsApi.removeComment(programId, id), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  return (
    <section aria-label="Discussion" className="space-y-2">
      <div className="flex items-center gap-2">
        <MessageSquare className="h-3.5 w-3.5 text-dim" aria-hidden />
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Discussion</span>
        <span className="text-[11px] text-faint">{q.data?.length ? `${q.data.length} comment${q.data.length === 1 ? '' : 's'}` : 'shared with your team through the team folder'}</span>
      </div>
      <ul className="space-y-1.5">
        {q.data?.map((c) => (
          <li key={c.id} className="group rounded-md border border-line bg-raised/40 px-2.5 py-1.5 text-sm">
            <div className="flex items-center gap-2 text-[11px] text-faint">
              <span className="font-medium text-violet">{c.author ?? 'you'}</span>
              <span>{fmtTime(c.createdAt)}</span>
              <button type="button" onClick={() => del.mutate(c.id)} aria-label="Remove comment" className="ml-auto opacity-0 group-hover:opacity-100 hover:text-bad"><Trash2 className="h-3 w-3" /></button>
            </div>
            <p className="whitespace-pre-wrap"><RedactedText text={c.text} /></p>
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <input aria-label="Comment" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment for your team" className="min-w-0 flex-1 rounded border border-line bg-raised px-2 py-1 text-sm" />
        <Button type="submit" className="px-2 py-1 text-xs" disabled={!text.trim() || add.isPending}>Comment</Button>
      </form>
      <ErrorNote error={q.error ?? add.error ?? del.error} />
    </section>
  );
}
