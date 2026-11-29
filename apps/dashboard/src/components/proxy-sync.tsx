import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { caidoApi, zapApi } from '../lib/api';
import { BurpPanel } from './burp-panel';
import { CaidoPanel } from './caido-panel';
import { cn, Panel } from './ui';
import { ZapPanel } from './zap-panel';

type Tool = 'caido' | 'zap' | 'burp';

/**
 * Live sync from the proxy you test with. Caido and ZAP are read through
 * their local APIs (ScopeLace pulls); Burp pushes through its extension.
 * Whatever arrives passes the program's scope and redaction.
 */
export function ProxySync({ programId }: { programId: string }) {
  const [tool, setTool] = useState<Tool>(() => {
    try {
      return (localStorage.getItem('scopelace.proxy-tab') as Tool | null) ?? 'caido';
    } catch {
      return 'caido';
    }
  });
  const caido = useQuery({ queryKey: ['caido-status'], queryFn: caidoApi.status, refetchInterval: 30_000 });
  const zap = useQuery({ queryKey: ['zap-status'], queryFn: zapApi.status, refetchInterval: 30_000 });
  const dot: Record<Tool, boolean | undefined> = { caido: caido.data?.authorized, zap: zap.data?.authorized, burp: undefined };
  const pick = (t: Tool) => {
    setTool(t);
    try {
      localStorage.setItem('scopelace.proxy-tab', t);
    } catch {
      // per-browser convenience only
    }
  };
  const tabs: { id: Tool; label: string; how: string }[] = [
    { id: 'caido', label: 'Caido', how: 'ScopeLace reads Caido' },
    { id: 'zap', label: 'OWASP ZAP', how: 'ScopeLace reads ZAP' },
    { id: 'burp', label: 'Burp Suite', how: 'Burp extension pushes' },
  ];
  return (
    <Panel title="Live sync from your proxy" className="mt-6">
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Proxy">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tool === t.id}
            onClick={() => pick(t.id)}
            className={cn('flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm', tool === t.id ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}
          >
            {dot[t.id] !== undefined && <span className={cn('h-1.5 w-1.5 rounded-full', dot[t.id] ? 'bg-good' : 'bg-faint')} aria-hidden />}
            {t.label}
            <span className="text-[11px] text-faint">{t.how}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tool === 'caido' && <CaidoPanel programId={programId} bare />}
        {tool === 'zap' && <ZapPanel programId={programId} />}
        {tool === 'burp' && <BurpPanel programId={programId} />}
      </div>
    </Panel>
  );
}
