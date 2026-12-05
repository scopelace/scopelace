import { useQuery } from '@tanstack/react-query';
import { Bookmark, Filter, X } from 'lucide-react';
import { useState } from 'react';
import { api, insightApi } from '../lib/api';
import { type StatusClass, useWorkFilter } from '../lib/work-filter';
import { cn } from './ui';

const SELECT = 'rounded-lg border border-line bg-panel px-2 py-1.5 text-xs text-ink';

/** The shared filter: text, host, test user, status, untested only, and saved views. */
export function FilterBar({ programId, className, hostChosenElsewhere }: { programId: string; className?: string; hostChosenElsewhere?: boolean }) {
  const w = useWorkFilter(programId);
  const eps = useQuery({ queryKey: ['program', programId, 'endpoints'], queryFn: () => api.endpoints(programId) });
  const ids = useQuery({ queryKey: ['program', programId, 'identities'], queryFn: () => insightApi.identities(programId) });
  const [naming, setNaming] = useState<string | null>(null);
  const hosts = [...new Set((eps.data ?? []).map((e) => e.host))].sort();
  const f = w.filter;
  return (
    <div className={cn('mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel/60 p-2', className)} role="search" aria-label="Filter">
      <Filter className={cn('ml-1 h-4 w-4', w.active ? 'text-accent' : 'text-faint')} aria-hidden />
      <input aria-label="Filter text" value={f.q} onChange={(e) => w.set({ q: e.target.value })} placeholder="Path, method, host…" className="w-48 rounded-lg border border-line bg-panel px-2 py-1.5 text-xs" />
      {/* A page with its own host choice shows this one only while a saved filter holds a host. */}
      {(!hostChosenElsewhere || f.host) && <select aria-label="Host" value={f.host ?? ''} onChange={(e) => w.set({ host: e.target.value || null })} className={SELECT}>
        <option value="">All hosts</option>
        {hosts.map((h) => <option key={h} value={h}>{h}</option>)}
      </select>}
      <select aria-label="Test user" value={f.user ?? ''} onChange={(e) => w.set({ user: e.target.value || null })} className={SELECT}>
        <option value="">Any test user</option>
        {(ids.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        <option value="anonymous">No credentials</option>
      </select>
      <select aria-label="Status" value={f.status ?? ''} onChange={(e) => w.set({ status: (e.target.value || null) as StatusClass | null })} className={SELECT}>
        <option value="">Any status</option>
        {(['2xx', '3xx', '4xx', '5xx'] as const).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <label className="flex items-center gap-1.5 text-xs text-dim">
        <input type="checkbox" checked={f.untested} onChange={(e) => w.set({ untested: e.target.checked })} /> Untested only
      </label>
      {w.active && <button type="button" onClick={w.clear} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-faint hover:text-ink"><X className="h-3.5 w-3.5" aria-hidden /> Clear</button>}
      <div className="ml-auto flex items-center gap-1.5">
        {w.views.length > 0 && (
          <select aria-label="Saved views" value="" onChange={(e) => { const v = w.views.find((x) => x.name === e.target.value); if (v) w.applyView(v); }} className={SELECT}>
            <option value="">Views…</option>
            {w.views.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
          </select>
        )}
        {naming === null ? (
          <button type="button" disabled={!w.active} onClick={() => setNaming('')} className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-dim hover:text-ink disabled:opacity-40" title="Save this filter as a view">
            <Bookmark className="h-3.5 w-3.5" aria-hidden /> Save view
          </button>
        ) : (
          <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); if (naming.trim()) w.saveView(naming.trim()); setNaming(null); }}>
            <input autoFocus aria-label="View name" value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="e.g. admin routes" className="w-36 rounded-lg border border-line bg-panel px-2 py-1 text-xs" />
            <button type="submit" className="rounded-md bg-accent px-2 py-1 text-xs text-on-accent">Save</button>
          </form>
        )}
      </div>
    </div>
  );
}
