import { BookOpen, Bookmark, Play, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../lib/api';
import { cn } from './ui';

/*
 * The traffic query language, typed in one line: field op value, combined
 * with and / or / not and brackets. Saved queries are kept per program in
 * this browser; the running query is in the address, so it can be shared.
 */

export const QUERY_EXAMPLES: [string, string][] = [
  ['status:2xx and path:/api/ and resp.body:"email"', 'Successful API answers that mention an email'],
  ['method=POST not status>=400', 'Writes the server accepted'],
  ['user:alice status:2xx', "Everything alice's session got back"],
  ['not resp.header.x-frame-options:* type:html', 'Pages without a frame-options header'],
  ['host~"^api\\." size>5000', 'Large answers from API hosts'],
];

const FIELDS: [string, string][] = [
  ['method, host, path, url', 'text; method=POST, path:/api/'],
  ['status', 'number or class: status:2xx, status>=400'],
  ['type', 'response content type: type:json'],
  ['user', 'test user named on the Access Matrix'],
  ['size, time', 'response characters, milliseconds'],
  ['req.body, resp.body (body)', 'bodies: body:"error"'],
  ['req.header, resp.header', 'any header line; resp.header.<name> for one'],
];

const OPS: [string, string][] = [
  [':', 'contains (numbers: equals)'],
  ['=  !=', 'equals, differs'],
  ['~', 'regular expression'],
  ['>  >=  <  <=', 'compare numbers'],
  [':*', 'is present'],
  ['and  or  not  ( )', 'combine; a space means and'],
];

const key = (programId: string) => `scopelace.queries.${programId}`;
function readSaved(programId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key(programId)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 20) : [];
  } catch {
    return [];
  }
}
function writeSaved(programId: string, list: string[]) {
  try {
    localStorage.setItem(key(programId), JSON.stringify(list.slice(0, 20)));
  } catch {
    // per-browser convenience only
  }
}

export function QueryBar({ programId, value, onRun, error, summary }: { programId: string; value: string; onRun: (q: string) => void; error: unknown; summary: string | null }) {
  const [text, setText] = useState(value);
  const [help, setHelp] = useState(false);
  const [saved, setSaved] = useState(() => readSaved(programId));
  useEffect(() => setText(value), [value]);
  useEffect(() => setSaved(readSaved(programId)), [programId]);
  const at = error instanceof ApiError && error.status === 400 && typeof error.at === 'number' ? error.at : null;
  const message = error instanceof Error ? error.message : null;
  const save = () => {
    const q = text.trim();
    if (!q || saved.includes(q)) return;
    const next = [q, ...saved];
    setSaved(next);
    writeSaved(programId, next);
  };
  const unsave = (q: string) => {
    const next = saved.filter((x) => x !== q);
    setSaved(next);
    writeSaved(programId, next);
  };
  return (
    // Ligatures would draw != and >= as ≠ and ≥, which cannot be typed: off here.
    <div className="mb-3 rounded-xl border border-line bg-panel p-2.5 [font-variant-ligatures:none]" role="search" aria-label="Traffic query">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onRun(text.trim());
        }}
      >
        <span className="eyebrow !text-[10px]">Query</span>
        <div className="relative min-w-0 flex-1">
          <input
            aria-label="Query"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            placeholder='status:2xx and path:/api/ and resp.body:"email"   (press Enter)'
            className={cn('w-full rounded-md border bg-raised px-2.5 py-1.5 font-mono text-sm text-ink placeholder:text-faint', at !== null ? 'border-bad/60' : 'border-line')}
          />
        </div>
        <button type="submit" className="flex items-center gap-1 rounded-md border border-accent/60 bg-accent/10 px-2.5 py-1.5 text-sm text-ink hover:bg-accent/20"><Play className="h-3.5 w-3.5" aria-hidden /> Run</button>
        {value && <button type="button" onClick={() => onRun('')} className="flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-sm text-dim hover:text-ink"><X className="h-3.5 w-3.5" aria-hidden /> Clear</button>}
        <button type="button" onClick={save} disabled={!text.trim() || saved.includes(text.trim())} className="flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-sm text-dim hover:text-ink disabled:opacity-40"><Bookmark className="h-3.5 w-3.5" aria-hidden /> Save</button>
        <button type="button" aria-expanded={help} onClick={() => setHelp(!help)} className="flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-sm text-dim hover:text-ink"><BookOpen className="h-3.5 w-3.5" aria-hidden /> Fields</button>
      </form>
      {at !== null && (
        <pre aria-label="Where the query is wrong" className="mt-1.5 overflow-x-auto font-mono text-xs text-bad">{`${text}\n${' '.repeat(Math.min(at, text.length))}^ ${message}`}</pre>
      )}
      {at === null && message && <p role="alert" className="mt-1.5 text-xs text-bad">{message}</p>}
      {summary && <p className="mt-1.5 text-xs text-dim" aria-live="polite">{summary}</p>}
      {saved.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Saved queries">
          <span className="text-[11px] text-faint">Saved:</span>
          {saved.map((q) => (
            <span key={q} className="flex items-center rounded-full border border-line bg-raised text-[11px]">
              <button type="button" onClick={() => onRun(q)} className="max-w-72 truncate px-2 py-0.5 font-mono text-dim hover:text-ink" title={q}>{q}</button>
              <button type="button" onClick={() => unsave(q)} aria-label={`Forget ${q}`} className="pr-1.5 text-faint hover:text-bad"><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
      {help && (
        <div className="mt-3 grid gap-4 border-t border-line pt-3 text-xs md:grid-cols-3">
          <dl className="space-y-1">
            <div className="eyebrow mb-1">Fields</div>
            {FIELDS.map(([f, d]) => <div key={f}><dt className="inline font-mono text-ink">{f}</dt> <dd className="inline text-dim">{d}</dd></div>)}
          </dl>
          <dl className="space-y-1">
            <div className="eyebrow mb-1">Operators</div>
            {OPS.map(([o, d]) => <div key={o}><dt className="inline font-mono text-ink">{o}</dt> <dd className="inline text-dim">{d}</dd></div>)}
            <p className="pt-1 text-faint">Quote values with spaces or : = ~ ( ) in them. Masked values are searchable as [REDACTED:…].</p>
          </dl>
          <ul className="space-y-1">
            <li className="eyebrow mb-1">Examples</li>
            {QUERY_EXAMPLES.map(([q, d]) => (
              <li key={q}><button type="button" onClick={() => { setText(q); onRun(q); }} className="text-left font-mono text-accent hover:underline">{q}</button><div className="text-faint">{d}</div></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
