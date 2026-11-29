import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { prettyBody, RedactedText } from './redacted-text';
import { cn } from './ui';

export interface WsFrame { type: 'send' | 'receive'; time: number; opcode: number; data: string }

/** The frames of one WebSocket, in order, with a text filter and a direction switch. Values stay masked. */
export function WsFrames({ frames, dropped }: { frames: WsFrame[]; dropped?: number | undefined }) {
  const [q, setQ] = useState('');
  const [dir, setDir] = useState<'all' | 'send' | 'receive'>('all');
  const shown = useMemo(() => frames.filter((f) => (dir === 'all' || f.type === dir) && (!q || f.data.toLowerCase().includes(q.toLowerCase()))), [frames, q, dir]);
  const t0 = frames[0]?.time ?? 0;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter frames…" aria-label="Filter frames" className="w-48 rounded-md border border-line bg-raised px-2 py-1 text-xs outline-none focus:border-accent" />
        {(['all', 'send', 'receive'] as const).map((d) => (
          <button key={d} type="button" aria-pressed={dir === d} onClick={() => setDir(d)} className={cn('rounded-md border px-2 py-0.5', dir === d ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim')}>
            {d === 'all' ? 'Both ways' : d === 'send' ? 'Sent' : 'Received'}
          </button>
        ))}
        <span className="ml-auto text-faint">{shown.length} of {frames.length}{dropped ? ` (+${dropped} not stored)` : ''}</span>
      </div>
      <ol className="max-h-96 space-y-1 overflow-auto" aria-label="WebSocket frames">
        {shown.map((f, i) => (
          <li key={i} className={cn('rounded-md border px-2 py-1', f.type === 'send' ? 'border-accent/30 bg-accent/5' : 'border-line bg-raised/40')}>
            <div className="flex items-center gap-1.5 text-[10px] text-dim">
              {f.type === 'send' ? <ArrowUpRight className="h-3 w-3 text-accent" aria-label="sent" /> : <ArrowDownLeft className="h-3 w-3 text-good" aria-label="received" />}
              <span className="font-mono">+{(f.time - t0).toFixed(3)} s</span>
              {f.opcode === 2 && <span>binary</span>}
            </div>
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-ink"><RedactedText text={prettyBody(f.data, f.data.trimStart().startsWith('{') || f.data.trimStart().startsWith('[') ? 'application/json' : 'text/plain')} /></pre>
          </li>
        ))}
      </ol>
    </div>
  );
}
