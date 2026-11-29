import { useQuery } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { JournalPanel } from '../components/journal';
import { RedactedText } from '../components/redacted-text';
import { PageHeader, Panel } from '../components/ui';
import { findingsApi } from '../lib/api';
import { fmtTime } from '../lib/format';

/** Every note in one place: your work log (program and endpoints) and the team's discussion of findings. */
export function JournalPage() {
  const { programId = '' } = useParams();
  const comments = useQuery({ queryKey: ['program', programId, 'comments', 'all'], queryFn: () => findingsApi.allComments(programId) });
  return (
    <div className="max-w-4xl">
      <PageHeader title="Notes" help="journal" subtitle="What you tried, what you saw, what to do next, and the team's discussion of each finding. Endpoint notes show on the endpoint too. Everything is masked; your work log goes into the report." />
      <JournalPanel programId={programId} title="Work log" />
      <Panel title="Discussion on findings" className="mt-4">
        {comments.data?.length === 0 && <p className="text-sm text-dim">No comments yet. Open a finding's details to start one.</p>}
        <ul className="divide-y divide-line">
          {comments.data?.map((c) => (
            <li key={c.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-faint">
                <MessageSquare className="h-3 w-3" aria-hidden />
                <span className="font-medium text-violet">{c.author ?? 'you'}</span>
                <span>on</span>
                <Link to={`/p/${programId}/findings?open=${c.finding.id}`} className="text-accent hover:underline">{c.finding.title}</Link>
                <span>{fmtTime(c.createdAt)}</span>
              </div>
              <p className="mt-0.5 whitespace-pre-wrap"><RedactedText text={c.text} /></p>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
