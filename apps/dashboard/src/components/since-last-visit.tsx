import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { aiApi, api, rulesApi } from '../lib/api';

/*
 * What arrived since you last opened this program's Overview in this
 * browser: new endpoints, new findings and ideas, new watch-rule matches.
 * The visit time is kept in this browser only.
 */
export function SinceLastVisit({ programId }: { programId: string }) {
  const key = `scopelace.lastVisit.${programId}`;
  const [since] = useState<string | null>(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, new Date().toISOString());
    } catch {
      // private window: nothing remembered
    }
  }, [key]);
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const matches = useQuery({ queryKey: ['program', programId, 'rule-matches'], queryFn: () => rulesApi.matches(programId) });
  if (!since) return null;
  const after = (d: string) => d > since;
  const newEps = (eps.data ?? []).filter((e) => after(e.firstSeenAt));
  const newHyps = (hyps.data ?? []).filter((h) => after(h.createdAt));
  const newMatches = (matches.data ?? []).filter((m) => after(m.createdAt));
  if (newEps.length + newHyps.length + newMatches.length === 0) return null;
  return (
    <section aria-label="Since your last visit" className="mt-4 rounded-xl border border-accent/40 bg-accent/5 p-3 text-sm">
      <div className="mb-1 flex items-center gap-2 text-xs text-dim"><Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden /> Since your last visit ({new Date(since).toLocaleString()})</div>
      <ul className="flex flex-wrap gap-x-6 gap-y-1">
        {newEps.length > 0 && <li><Link className="hover:text-accent" to={`/p/${programId}/endpoints`}><b>{newEps.length}</b> new endpoint{newEps.length === 1 ? '' : 's'}</Link>: <span className="font-mono text-xs text-dim">{newEps.slice(0, 3).map((e) => `${e.method} ${e.pathTemplate}`).join(', ')}{newEps.length > 3 ? ' …' : ''}</span></li>}
        {newHyps.length > 0 && <li><Link className="hover:text-accent" to={`/p/${programId}/findings`}><b>{newHyps.length}</b> new finding{newHyps.length === 1 ? '' : 's'} or idea{newHyps.length === 1 ? '' : 's'}</Link></li>}
        {newMatches.length > 0 && <li><Link className="hover:text-accent" to={`/p/${programId}/review?kind=match`}><b>{newMatches.length}</b> new watch-rule match{newMatches.length === 1 ? '' : 'es'}</Link></li>}
      </ul>
    </section>
  );
}
