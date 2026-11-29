import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Monitor, Moon, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { authApi } from '../lib/api';
import { useTheme } from '../lib/theme';
import { cn } from './ui';
import { Mark } from './layout';

const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const;

/** Who is signed in, the theme and Sign out: there before the first program too. */
function AccountBar({ className }: { className?: string }) {
  const qc = useQueryClient();
  const theme = useTheme();
  const auth = useQuery({ queryKey: ['auth'], queryFn: authApi.status, staleTime: 60_000 });
  const signOut = useMutation({ mutationFn: authApi.logout, onSettled: () => qc.invalidateQueries() });
  const ThemeIcon = THEME_ICON[theme.pref];
  return (
    <div className={cn('flex items-center justify-between gap-2 text-xs text-dim', className)}>
      <span className="truncate font-mono text-[11px]" title="Signed in">{auth.data?.username ?? ''}</span>
      <span className="flex items-center gap-1">
        <button type="button" onClick={theme.cycle} aria-label={`Theme: ${theme.pref}. Change theme`} title={`Theme: ${theme.pref} (click to change)`} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 hover:border-line-hot hover:text-ink">
          <ThemeIcon className="h-3.5 w-3.5" aria-hidden />
          <span className="capitalize">{theme.pref}</span>
        </button>
        <button type="button" onClick={() => signOut.mutate()} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-raised hover:text-ink">
          <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
        </button>
      </span>
    </div>
  );
}

/*
 * The app's frame before a program exists: the same sidebar place and look,
 * with the workflow as a rail so the first step (scope) is plainly where you
 * are, and what comes after is visible but not yet open.
 */
const STEPS: { n: number; title: string; text: string }[] = [
  { n: 1, title: 'Scope', text: 'What you are authorized to test' },
  { n: 2, title: 'Capture', text: 'Your proxy, the extension or tool files' },
  { n: 3, title: 'Map', text: 'Endpoints, users and how they connect' },
  { n: 4, title: 'Test', text: 'In your proxy; ScopeLace keeps the evidence' },
  { n: 5, title: 'Report', text: 'Proof, steps and impact, ready to send' },
];

export function StartFrame({ children, step = 1, hasPrograms = false }: { children: ReactNode; step?: number; hasPrograms?: boolean }) {
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-panel md:flex" aria-label="Getting started">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <span className="grid h-8 w-8 place-items-center rounded-md border border-line-hot bg-raised text-ink"><Mark className="h-6 w-6" /></span>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-[0.08em]">SCOPE<span className="text-accent">LACE</span></div>
            <div className="eyebrow !text-[10px]">Research Workbench</div>
          </div>
        </div>
        <ol className="mt-2 space-y-1 px-3" aria-label="Workflow">
          {STEPS.map((s) => (
            <li key={s.n} aria-current={s.n === step ? 'step' : undefined} className={cn('rounded-md px-2 py-2', s.n === step ? 'border border-accent/50 bg-accent/10' : 'opacity-50')}>
              <div className="flex items-center gap-2 text-sm">
                <span className={cn('grid h-5 w-5 place-items-center rounded-full border font-mono text-[11px]', s.n === step ? 'border-accent text-accent' : 'border-line text-faint')}>{s.n}</span>
                <span className={s.n === step ? 'font-medium text-ink' : 'text-dim'}>{s.title}</span>
              </div>
              <p className="ml-7 text-[11px] text-faint">{s.text}</p>
            </li>
          ))}
        </ol>
        <div className="mt-auto space-y-3 border-t border-line px-4 py-3">
          {hasPrograms && <Link to="/programs" className="block text-xs text-accent hover:underline">← Your programs</Link>}
          <AccountBar />
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <AccountBar className="border-b border-line px-4 py-2 md:hidden" />
        {children}
      </main>
    </div>
  );
}
