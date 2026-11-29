import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { inboxApi } from '../lib/api';
import { GETTING_FILES_IN, TOOL_CATEGORIES, TOOL_FORMATS, type ToolAudience } from '../lib/tools';
import { CopyButton, Panel, Segmented } from './ui';

/*
 * What ScopeLace reads, grouped by kind, with the command that writes each
 * tool's file straight into this program's drop folder. The folder is filled
 * in, so a command can be copied and run as it is (with the target URL set).
 */

const AUDIENCE: { value: 'all' | ToolAudience; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'security', label: 'Security' },
  { value: 'qa', label: 'QA' },
  { value: 'cloud', label: 'Cloud' },
];

export function ReaderCatalog({ programId }: { programId: string | undefined }) {
  const [who, setWho] = useState<'all' | ToolAudience>('all');
  const [q, setQ] = useState('');
  const inbox = useQuery({ queryKey: ['program', programId, 'inbox'], queryFn: () => inboxApi.state(programId!), enabled: Boolean(programId) });
  const folder = inbox.data?.folder;
  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return TOOL_FORMATS.filter((t) => (who === 'all' || t.for.includes(who)) && (!ql || `${t.tool} ${t.category} ${t.gives} ${t.output}`.toLowerCase().includes(ql)));
  }, [who, q]);
  // Commands are written with $P (the drop folder) and $U (the target); this program's folder is filled in.
  const ready = (cmd: string) => (folder ? `P=${shellQuote(forShell(folder))}; U=https://target.example\n${cmd}` : cmd);

  return (
    <div className="space-y-4">
      <Panel title="Getting a result file here">
        <ul className="grid gap-3 text-sm md:grid-cols-2">
          {GETTING_FILES_IN.map((g) => (
            <li key={g.where} className="min-w-0 break-words"><div className="font-medium text-ink">{g.where}</div><div className="text-xs text-dim">{g.how}</div></li>
          ))}
        </ul>
        {folder && <p className="mt-3 text-xs text-faint">This program&apos;s drop folder: <code className="break-all font-mono text-dim">{folder}</code> (the commands below use it as P; set U to your in-scope target).</p>}
      </Panel>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Show tools for" value={who} onChange={setWho} options={AUDIENCE} />
        <input aria-label="Find a tool" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tool…" className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent sm:max-w-xs" />
        <span className="text-xs text-faint">{shown.length} of {TOOL_FORMATS.length}</span>
      </div>

      {TOOL_CATEGORIES.map((cat) => {
        const tools = shown.filter((t) => t.category === cat);
        if (!tools.length) return null;
        return (
          <Panel key={cat} title={`${cat} (${tools.length})`}>
            <ul className="divide-y divide-line">
              {tools.map((t) => (
                <li key={t.tool} className="min-w-0 py-2.5">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-medium text-ink">{t.tool}</span>
                    <span className="text-xs text-dim">→ {t.gives}</span>
                    {t.tested && <span className="ml-auto text-[11px] text-faint">tested with {t.tested}</span>}
                  </div>
                  <div className="mt-1 break-words text-xs text-dim">Save as: <code className="break-all font-mono">{t.output}</code></div>
                  {t.command && (
                    <div className="mt-1.5 flex items-start gap-2">
                      <pre className="min-w-0 flex-1 overflow-x-auto rounded-md border border-line bg-raised px-2 py-1.5 font-mono text-[11px] text-ink">{t.command}</pre>
                      <CopyButton text={ready(t.command)} label="Copy" />
                    </div>
                  )}
                  {t.note && <div className="mt-1 text-xs text-faint">{t.note}</div>}
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
      {!shown.length && <p className="text-sm text-dim">No tool matches. A tool that is not listed can still be read: make a reader for it above.</p>}
    </div>
  );
}

/** A Windows folder (C:\\Users\\…) as WSL sees it (/mnt/c/Users/…); the commands run in a Linux shell. */
function forShell(folder: string): string {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(folder);
  return m ? `/mnt/${m[1]!.toLowerCase()}/${m[2]!.replace(/\\/g, '/')}` : folder;
}

/** Single-quotes a path for a POSIX shell. */
function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
