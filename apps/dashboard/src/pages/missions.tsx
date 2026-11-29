import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle, Eye, Flag, Lightbulb, Target } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { cn, Empty, PageHeader } from '../components/ui';
import { scoreApi, type Scorecard } from '../lib/api';

/*
 * Missions for the demo labs: each planted bug becomes a goal without the
 * spoiler. Hints open one at a time (where to look, a nudge, the answer), and
 * progress comes from your own findings: an idea on the right endpoint that
 * names the problem counts as found, a confirmed one as solved. The hints you
 * opened are remembered in this browser only.
 */

const CLASS_GOAL: Record<string, string> = {
  'access-control': 'Find where one user can reach what belongs to another, or do what their role should not allow',
  auth: 'Find a weakness in sign-in, sessions or password reset',
  injection: 'Find where input reaches a query or command unescaped',
  xss: 'Find where input comes back as script in a page',
  ssrf: 'Find where the server can be made to fetch a URL you choose',
  'business-logic': 'Find a rule of the business the server does not enforce',
  exposure: 'Find a response that tells more than it should',
  config: 'Find a missing protection or a risky setting',
  csrf: 'Find a state-changing request another site could make on your behalf',
  file: 'Find a weakness in how files are uploaded, stored or downloaded',
};

type Bug = Scorecard['bugs'][number];
const LEVELS = ['Where to look', 'A nudge', 'The answer'] as const;

function useOpened(programId: string) {
  const key = `scopelace.missions.${programId}`;
  const [opened, setOpened] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  });
  const open = (id: string, level: number) => {
    const next = { ...opened, [id]: Math.max(opened[id] ?? 0, level) };
    setOpened(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // private window: hints are just not remembered
    }
  };
  return { opened, open, reset: () => { setOpened({}); try { localStorage.removeItem(key); } catch { /* ignore */ } } };
}

function Mission({ b, n, programId, level, onOpen }: { b: Bug; n: number; programId: string; level: number; onOpen: (l: number) => void }) {
  const state = b.confirmed ? 'solved' : b.detected ? 'found' : 'open';
  const [method, path] = b.endpoint.split(' ');
  return (
    <li className={cn('rounded-xl border bg-panel p-4', state === 'solved' ? 'border-good/50' : state === 'found' ? 'border-warn/50' : 'border-line')}>
      <div className="flex flex-wrap items-start gap-3">
        {state === 'solved' ? <CheckCircle2 className="mt-0.5 h-5 w-5 text-good" aria-label="Solved" /> : state === 'found' ? <Target className="mt-0.5 h-5 w-5 text-warn" aria-label="Found, not confirmed yet" /> : <Circle className="mt-0.5 h-5 w-5 text-faint" aria-label="Open" />}
        <div className="min-w-0 flex-1">
          <div className="text-xs text-dim">Mission {n} · {b.severity}{state === 'found' && ' · found: confirm it to solve'}{state === 'solved' && ' · solved'}</div>
          <div className="mt-0.5 font-medium">{CLASS_GOAL[b.class] ?? `Find a ${b.class} issue`}</div>
          {level >= 1 && <div className="mt-2 text-sm"><span className="text-dim">Where to look: </span><span className="font-mono">{method} {path}</span>{!b.endpointSeen && <span className="ml-2 text-xs text-warn">(not captured yet: use the lab until it appears)</span>}</div>}
          {level >= 2 && <div className="mt-1 text-sm"><span className="text-dim">Nudge: </span>{b.hint ?? 'Compare what different users get back here.'}</div>}
          {level >= 3 && <div className="mt-1 text-sm"><span className="text-dim">Answer: </span>{b.title}</div>}
        </div>
        {state !== 'solved' && level < 3 && (
          <button type="button" onClick={() => onOpen(level + 1)} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-dim hover:text-ink">
            {level === 2 ? <Eye className="h-3.5 w-3.5" aria-hidden /> : <Lightbulb className="h-3.5 w-3.5" aria-hidden />} {LEVELS[level]}
          </button>
        )}
      </div>
      {state === 'open' && level >= 1 && b.endpointSeen && (
        <Link to={`/p/${programId}/endpoints?q=${encodeURIComponent(path ?? '')}`} className="mt-2 inline-block text-xs text-accent hover:underline">Find this endpoint →</Link>
      )}
    </li>
  );
}

export function MissionsPage() {
  const { programId = '' } = useParams();
  const card = useQuery({ queryKey: ['program', programId, 'scorecard'], queryFn: () => scoreApi.card(programId), retry: false });
  const { opened, open, reset } = useOpened(programId);
  if (card.isError) {
    return (
      <div className="max-w-3xl">
        <PageHeader title="Missions" help="missions" />
        <Empty title="Missions are for the demo labs">Load a lab (+ New program or lab → Load), or add its answer key on the Scorecard page.</Empty>
      </div>
    );
  }
  if (!card.data) return null;
  const bugs = card.data.bugs;
  const solved = bugs.filter((b) => b.confirmed).length;
  const found = bugs.filter((b) => b.detected && !b.confirmed).length;
  const hints = Object.values(opened).reduce((a, n) => a + n, 0);
  return (
    <div>
      <PageHeader
        title="Missions"
        help="missions"
        subtitle={`${card.data.lab}: find each planted bug. Write it up as a finding on the right endpoint (an AI idea counts as found); confirm it to solve the mission. Hints open one at a time.`}
      />
      <div className="mb-4 flex flex-wrap items-center gap-4 text-sm">
        <span className="flex items-center gap-1.5"><Flag className="h-4 w-4 text-good" aria-hidden /> <b>{solved}</b> of {bugs.length} solved</span>
        <span className="text-dim">{found} found, not confirmed</span>
        <span className="text-dim">{hints} hint{hints === 1 ? '' : 's'} used</span>
        <div className="h-2 min-w-32 flex-1 overflow-hidden rounded-full bg-raised" aria-hidden><div className="h-full bg-good" style={{ width: `${bugs.length ? (solved / bugs.length) * 100 : 0}%` }} /></div>
        {hints > 0 && <button type="button" onClick={reset} className="text-xs text-faint hover:text-ink">Hide hints again</button>}
      </div>
      <ol className="space-y-3">
        {bugs.map((b, i) => <Mission key={b.id} b={b} n={i + 1} programId={programId} level={opened[b.id] ?? 0} onOpen={(l) => open(b.id, l)} />)}
      </ol>
    </div>
  );
}
