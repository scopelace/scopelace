import { useQuery } from '@tanstack/react-query';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Cloud, LogOut, Menu, Monitor, Moon, Search, Sun, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { NavLink, Outlet, useLocation, useParams } from 'react-router';
import { aiApi, api, authApi, caidoApi, cloudApi, inboxApi, leadsApi, notificationsApi, rulesApi, testCasesApi, zapApi } from '../lib/api';
import { rememberPage, rememberProgram } from '../lib/last-program';
import { useLiveEvents } from '../lib/live';
import { useTheme } from '../lib/theme';
import { CommandPalette } from './command-palette';
import { NotificationBell } from './notification-bell';
import { Shortcuts } from './shortcuts';
import { ProgramSwitcher } from './program-switcher';
import { MORE_GROUP, NAV, type NavItem, navItem, QA_JOB, QA_LABEL, sidebarFor, stageOf, STAGES } from './nav';
import { MARK } from './mark-geometry';
import { cn } from './ui';
import { Tour } from './tour';
import { PageErrorBoundary } from './page-error';
import { CAPTURE_LABEL, CAPTURE_TONE, useCapture } from '../lib/capture';


const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const;

/**
 * The ScopeLace mark: a scope ring around two threads woven across, one over
 * the other, joining four endpoints (the lace). Ink is currentColor; the
 * point to look at is the accent.
 */
export function Mark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <defs>
        <mask id={`${id}-weave`}>
          <rect width="24" height="24" fill="white" />
          <path d={MARK.over} fill="none" stroke="black" strokeWidth={MARK.gap} strokeLinecap="round" />
        </mask>
      </defs>
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <circle cx={MARK.ring.cx} cy={MARK.ring.cy} r={MARK.ring.r} strokeWidth={MARK.ring.width} />
        <path d={MARK.ticks.d} strokeWidth={MARK.ticks.width} />
        <path d={MARK.under} strokeWidth={MARK.thread} mask={`url(#${id}-weave)`} />
        <path d={MARK.over} strokeWidth={MARK.thread} />
      </g>
      <g fill="currentColor">{MARK.nodes.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={MARK.node} />)}</g>
      <circle cx={MARK.accent.cx} cy={MARK.accent.cy} r={MARK.accent.r} fill="var(--color-accent)" />
    </svg>
  );
}

export function Layout() {
  const { programId } = useParams();
  const location = useLocation();
  const section = location.pathname.split('/')[3] ?? '';
  const shown = (i: NavItem) => !i.tabOf;
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  // Missions and the Scorecard belong to the demo labs.
  const isLab = Boolean(programs.data?.find((p) => p.id === programId)?.lab);
  // Signing in later brings you back here.
  const known = Boolean(programs.data?.some((p) => p.id === programId));
  // On a narrow screen the sidebar is a drawer, closed after each page change.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [location.pathname]);
  useEffect(() => {
    // Never remember a link to a program that is not here.
    if (programId && known) rememberProgram(programId);
  }, [programId, known]);
  // "Continue investigation" on the Overview reopens the last page you worked on.
  useEffect(() => {
    if (programId && section && !['overview', 'help', 'settings', 'notifications'].includes(section)) rememberPage(programId, location.pathname + location.search);
  }, [programId, section, location.pathname, location.search]);
  const live = useLiveEvents(programId);
  const theme = useTheme();
  const qc = useQueryClient();
  const auth = useQuery({ queryKey: ['auth'], queryFn: authApi.status, staleTime: 60_000 });
  const unread = useQuery({ queryKey: ['notifications', programId, 'unread'], queryFn: () => notificationsApi.unread(programId!), enabled: Boolean(programId) });
  const signOut = useMutation({ mutationFn: authApi.logout, onSettled: () => qc.invalidateQueries() });
  const current = programs.data?.find((p) => p.id === programId);
  // A link to a program that is not on this install (deleted, or from another install).
  const missing = Boolean(programId && programs.data && !current);
  const rules = useQuery({ queryKey: ['program', programId, 'rules'], queryFn: () => rulesApi.list(programId!), enabled: Boolean(programId), refetchInterval: 30_000 });
  const leads = useQuery({ queryKey: ['program', programId, 'leads', 'open'], queryFn: () => leadsApi.list(programId!), enabled: Boolean(programId) });
  const badges: Record<string, number> = {
    notifications: unread.data?.count ?? 0,
    rules: (rules.data ?? []).reduce((a, r) => a + r.matches.new, 0),
    leads: leads.data?.counts.open ?? 0,
    review: (rules.data ?? []).reduce((a, r) => a + r.matches.new, 0) + (leads.data?.counts.open ?? 0),
  };
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem('scopelace.nav.collapsed') ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  // "More tools" starts folded; opening it is remembered like any group.
  // Inside a stage, the other stages fold away; opening one is remembered like any group.
  const stage = stageOf(section);
  const foldsHere = (g: string) => g === MORE_GROUP || Boolean(stage && g !== stage && STAGES.some((s) => s.group === g));
  const isClosed = (g: string) => (foldsHere(g) ? !collapsed.has(`${g}:open`) : collapsed.has(g));
  const toggleGroup = (g: string) => {
    const next = new Set(collapsed);
    const k = foldsHere(g) ? `${g}:open` : g;
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setCollapsed(next);
    try {
      localStorage.setItem('scopelace.nav.collapsed', JSON.stringify([...next]));
    } catch {
      // Storage blocked: the choice lasts for this tab.
    }
  };
  const ThemeIcon = THEME_ICON[theme.pref];

  return (
    <div className="flex h-full">
      {navOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden print:hidden" onClick={() => setNavOpen(false)} aria-hidden />}
      <a href="#content" className="sr-only z-50 rounded-md bg-accent px-3 py-1.5 text-sm text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Skip to content</a>
      <aside
        id="sidebar"
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col overflow-y-auto border-r border-line bg-[var(--sidebar)] transition-transform md:static md:translate-x-0 print:hidden',
          navOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <button type="button" onClick={() => setNavOpen(false)} aria-label="Close the menu" className="absolute right-3 top-4 rounded-md p-1.5 text-dim hover:text-ink md:hidden"><X className="h-4 w-4" aria-hidden /></button>
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent/15 text-accent ring-1 ring-accent/30">
            <Mark className="h-6 w-6" />
          </span>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-[0.1em] text-ink">SCOPELACE</div>
            <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-faint">Research workbench</div>
          </div>
        </div>
        <ProgramSwitcher programs={programs.data ?? []} programId={programId} />
        <button
          type="button"
          data-tour="search"
          onClick={() => window.dispatchEvent(new Event('scopelace:palette'))}
          className="mx-4 mb-2 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-xs text-faint hover:border-line-hot hover:text-ink"
        >
          <Search className="h-3.5 w-3.5" aria-hidden />
          Search everything
          <kbd className="ml-auto rounded border border-line px-1 font-mono text-[10px]">⌘K</kbd>
        </button>
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-label="Workspaces">
          {(() => {
            const groups = sidebarFor(current?.scope.focus, isLab);
            // A page with its own entry (QA mode gives tabs one) lights only that entry, not the page it is a tab of.
            const direct = groups.some((g) => g.items.some((i) => i.to === section && !i.tabOf));
            const tabOfHere = (to: string) => !direct && NAV.some((g) => g.items.some((i) => i.tabOf === to && i.to === section));
            return groups.map(({ group, items }) => {
            // A folded group still opens when you are on one of its pages.
            const closed = isClosed(group) && !items.some((i) => i.to === section || tabOfHere(i.to));
            return (
              <div key={group} className="mt-4 first:mt-2">
                <button
                  type="button"
                  onClick={() => toggleGroup(group)}
                  aria-expanded={!closed}
                  className="group flex w-full items-center gap-1 px-3 pb-1.5 text-[10px] font-medium uppercase tracking-[0.16em] text-faint hover:text-dim"
                >
                  {group}
                  <ChevronRight className={cn('ml-auto h-3 w-3 opacity-0 transition group-hover:opacity-100', !closed && 'rotate-90', closed && 'opacity-100')} aria-hidden />
                </button>
                {!closed &&
                  items.filter(shown).map((item) => {
                    const { to, icon: Icon } = item;
                    // QA names a job the way QA teams do (App map), else the job, else the page.
                    const label = (current?.scope.focus === 'qa' ? QA_JOB[to] : undefined) ?? item.job ?? item.label;
                    const count = (item.badge ? badges[item.badge] : 0) ?? 0;
                    // A page folded into this one as a tab keeps this entry lit.
                    const tabActive = tabOfHere(to);
                    return (
                      <NavLink
                        key={to}
                        to={`/p/${programId}/${to}`}
                        className={({ isActive: navActive }) => {
                          const isActive = navActive || tabActive;
                          return cn(
                            'relative mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                            isActive
                              ? 'bg-raised font-medium text-ink before:absolute before:inset-y-2 before:-left-3 before:w-[3px] before:rounded-r-full before:bg-accent'
                              : 'text-dim hover:bg-raised/60 hover:text-ink',
                          );
                        }}
                      >
                        {({ isActive: navActive }) => { const isActive = navActive || tabActive; return (
                          <>
                            <Icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-accent' : 'text-faint')} aria-hidden />
                            {label}
                            {count > 0 && (
                              <span
                                className={cn('ml-auto rounded-full px-1.5 font-mono text-[10px] font-semibold', to === 'notifications' ? 'bg-accent text-on-accent' : 'bg-warn/15 text-warn')}
                                aria-label={`${count} new`}
                              >
                                {count > 99 ? '99+' : count}
                              </span>
                            )}
                          </>
                        ); }}
                      </NavLink>
                    );
                  })}
              </div>
            );
            });
          })()}
        </nav>
        <div className="space-y-2 px-4 pb-4">
          {current?.scope.killSwitch && (
            <div className="rounded-lg border border-bad/50 bg-bad/10 px-3 py-1.5 text-xs font-medium text-bad">Kill switch ON: nothing is stored</div>
          )}
          <div className="rounded-lg border border-good/25 bg-good/[0.07] px-3 py-1.5" title="Local workspace: evidence stays on this device, served on 127.0.0.1 only">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-good">
              <span className="h-1.5 w-1.5 rounded-full bg-good" aria-hidden />
              Local · 127.0.0.1
            </div>
            <StatusStrip programId={programId} />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-dim">
            <span className="flex items-center gap-2" title={live.connected ? 'Connected to ScopeLace' : 'Reconnecting to ScopeLace'}>
              <span className={cn('inline-block h-2 w-2 rounded-full', live.connected ? 'bg-good' : 'bg-warn')} aria-hidden />
              {live.connected ? 'Live' : 'Connecting…'}
            </span>
            <span className="flex items-center gap-1.5">
              {programId && <NotificationBell programId={programId} />}
              <button
                type="button"
                onClick={theme.cycle}
                className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-dim hover:border-line-hot hover:text-ink"
                title={`Theme: ${theme.pref} (click to change)`}
                aria-label={`Theme: ${theme.pref}. Change theme`}
              >
                <ThemeIcon className="h-3.5 w-3.5" aria-hidden />
                <span className="capitalize">{theme.pref}</span>
              </button>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-line pt-2 text-xs text-dim">
            <span className="flex min-w-0 items-center gap-2" title="Signed in">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet/20 font-mono text-[10px] font-semibold uppercase text-violet" aria-hidden>
                {(auth.data?.username ?? '?').slice(0, 2)}
              </span>
              <span className="truncate font-mono text-[11px]">{auth.data?.username ?? '…'}</span>
            </span>
            <button
              type="button"
              onClick={() => signOut.mutate()}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-dim hover:bg-raised hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden />
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main id="content" tabIndex={-1} className="ground min-w-0 flex-1 overflow-y-auto px-4 py-4 outline-none md:px-8 md:py-6 print:overflow-visible print:p-0">
        <div className="-mx-4 -mt-4 mb-3 flex items-center gap-2 border-b border-line bg-[var(--sidebar)] px-4 py-2 md:hidden print:hidden">
          <button type="button" onClick={() => setNavOpen(true)} aria-label="Open the menu" aria-controls="sidebar" aria-expanded={navOpen} className="rounded-md border border-line p-1.5 text-dim hover:text-ink"><Menu className="h-4 w-4" aria-hidden /></button>
          <span className="truncate text-sm font-semibold tracking-[0.1em] text-ink">SCOPELACE</span>
          {current && <span className="truncate text-xs text-dim">· {current.name}</span>}
        </div>
        {missing ? (
          <div role="alert" className="mx-auto mt-10 max-w-xl rounded-xl border border-line bg-panel p-5">
            <h1 className="text-lg font-semibold text-ink">This program does not exist</h1>
            <p className="mt-1 text-sm text-dim">
              There is no program <code className="font-mono">{programId}</code> on this install. It may have been deleted, or the link comes from another install.
            </p>
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              <NavLink to="/programs" className="text-accent hover:underline">See your programs</NavLink>
              <NavLink to="/new" className="text-accent hover:underline">Set up a program</NavLink>
            </div>
          </div>
        ) : (
          <>
            {programId && <StageBar programId={programId} section={section} />}
            {programId && <TopBar programId={programId} section={section} programName={current?.name} qa={current?.scope.focus === 'qa'} live={live} />}
            <PageErrorBoundary resetKey={location.pathname}>
              <Outlet context={live} />
            </PageErrorBoundary>
          </>
        )}
      </main>
      <CommandPalette programId={programId} />
      <Shortcuts programId={programId} />
      <Tour programId={programId} />
    </div>
  );
}

/** "1 request", "3 requests"; nothing while still loading. */
const counted = (n: number | undefined, one: string, many = `${one}s`) => (n === undefined ? '\u00a0' : `${n} ${n === 1 ? one : many}`);

/** Where the work is: capture, understand, test, report, each with where it stands. */
function StageBar({ programId, section }: { programId: string; section: string }) {
  const here = stageOf(section);
  const stats = useQuery({ queryKey: ['program', programId, 'stats'], queryFn: () => api.stats(programId) });
  const cases = useQuery({ queryKey: ['program', programId, 'test-cases'], queryFn: () => testCasesApi.list(programId) });
  const hyps = useQuery({ queryKey: ['program', programId, 'hypotheses'], queryFn: () => aiApi.hypotheses(programId) });
  const counts: Record<(typeof STAGES)[number]['to'], string> = {
    traffic: counted(stats.data?.exchanges, 'request'),
    map: counted(stats.data?.endpoints, 'operation'),
    cards: counted(cases.data?.filter((c) => c.endpoint && c.result === 'not-run').length, 'open card'),
    report: counted(hyps.data?.filter((h) => h.status === 'confirmed').length, 'finding'),
  };
  return (
    <nav aria-label="Stages" className="mb-3 grid grid-cols-4 gap-1.5 print:hidden sm:gap-3">
      {STAGES.map((s, i) => {
        const on = here === s.group;
        return (
          <NavLink
            key={s.to}
            to={`/p/${programId}/${s.to}`}
            aria-current={on ? 'step' : undefined}
            className={cn(
              'flex min-w-0 items-center justify-center gap-3 rounded-xl border px-1 py-2 transition sm:justify-start sm:px-4 sm:py-3',
              on ? 'border-accent/70 bg-accent/10 shadow-[inset_0_-3px_0_var(--color-accent)]' : 'border-line bg-panel hover:border-line-hot hover:bg-raised',
            )}
          >
            <span aria-hidden className={cn('hidden h-9 w-9 shrink-0 place-items-center rounded-full font-mono text-sm font-semibold sm:grid', on ? 'bg-accent text-on-accent' : 'border border-line-hot text-dim')}>{i + 1}</span>
            <span className="min-w-0 text-center leading-tight sm:text-left">
              <span className={cn('block truncate text-xs font-semibold sm:text-[15px]', on ? 'text-ink' : 'text-dim')}>{s.label}</span>
              <span className="hidden truncate text-xs text-faint sm:block">{counts[s.to]}</span>
            </span>
          </NavLink>
        );
      })}
    </nav>
  );
}

/** What is running in the background for this program: drop folder, Caido sync, AI queue. */
function StatusStrip({ programId }: { programId: string | undefined }) {
  const inbox = useQuery({ queryKey: ['program', programId, 'inbox'], queryFn: () => inboxApi.state(programId!), enabled: Boolean(programId), refetchInterval: 15_000 });
  const caido = useQuery({ queryKey: ['program', programId, 'caido'], queryFn: () => caidoApi.state(programId!), enabled: Boolean(programId), refetchInterval: 30_000 });
  const zap = useQuery({ queryKey: ['program', programId, 'zap'], queryFn: () => zapApi.state(programId!), enabled: Boolean(programId), refetchInterval: 30_000 });
  const ai = useQuery({ queryKey: ['ai', 'status'], queryFn: aiApi.status, refetchInterval: 30_000 });
  if (!programId) return null;
  const queued = Object.values(ai.data?.queue ?? {}).reduce((a, n) => a + n, 0) - (ai.data?.queue['done'] ?? 0) - (ai.data?.queue['failed'] ?? 0) - (ai.data?.queue['cancelled'] ?? 0);
  const Dot = ({ on, warn }: { on: boolean; warn?: boolean }) => <span className={cn('h-1.5 w-1.5 rounded-full', warn ? 'bg-warn' : on ? 'bg-good' : 'bg-faint/60')} aria-hidden />;
  const item = 'flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-raised hover:text-ink';
  return (
    <div className="-mx-1.5 mt-1.5 flex flex-wrap items-center gap-0.5 font-mono text-[10.5px] text-dim" aria-label="Background work">
      <NavLink to={`/p/${programId}/import`} className={item} title={inbox.data ? `Drop folder: ${inbox.data.folder}${inbox.data.lastError ? ` (${inbox.data.lastError})` : ''}` : 'Drop folder'}>
        <Dot on={inbox.data?.watch ?? true} warn={Boolean(inbox.data?.lastError)} />inbox
      </NavLink>
      <NavLink to={`/p/${programId}/import`} className={item} title={caido.data?.watch ? 'Caido live sync on' : 'Caido live sync off'}>
        <Dot on={Boolean(caido.data?.watch)} warn={Boolean(caido.data?.lastError)} />caido
      </NavLink>
      <NavLink to={`/p/${programId}/import`} className={item} title={zap.data?.watch ? 'ZAP live sync on' : 'ZAP live sync off'}>
        <Dot on={Boolean(zap.data?.watch)} warn={Boolean(zap.data?.lastError)} />zap
      </NavLink>
      <NavLink to={`/p/${programId}/ai`} className={item} title={`${ai.data?.ollama.api === 'openai' ? 'Local model server' : 'Ollama'} ${ai.data?.ollama.reachable ? `reachable · ${queued > 0 ? queued : 0} job(s) waiting` : 'not reachable'}`}>
        <Dot on={Boolean(ai.data?.ollama.reachable)} />ai{queued > 0 ? ` ${queued}` : ''}
      </NavLink>
    </div>
  );
}

/** Shown in the top bar when this program sends some jobs to a cloud model: where to, one click to change it. */
function CloudBadge({ programId }: { programId: string }) {
  const q = useQuery({ queryKey: ['program', programId, 'cloud'], queryFn: () => cloudApi.program(programId) });
  const c = q.data?.current;
  if (!c) return null;
  return (
    <NavLink to={`/p/${programId}/settings`} title={`${c.jobs.length} AI job${c.jobs.length === 1 ? '' : 's'} go to ${c.provider} (${c.model}). Click to change.`} className="hidden items-center gap-1.5 rounded-full border border-warn/50 bg-warn/10 px-3 py-1 font-medium text-warn hover:border-warn sm:inline-flex">
      <Cloud className="h-3.5 w-3.5" aria-hidden /> AI sends to {c.where}
    </NavLink>
  );
}

/** Where you are, and whether capture is live: the breadcrumb and the capture state on every program page. */
function TopBar({ programId, section, programName, qa, live }: { programId: string; section: string; programName: string | undefined; qa: boolean; live: ReturnType<typeof useLiveEvents> }) {
  // QA mode names some pages the way QA teams do (Requests, Defects); the breadcrumb follows the sidebar.
  const name = (i: NavItem) => (qa ? QA_LABEL[i.to] ?? i.label : i.label);
  const cap = useCapture(programId, live);
  const item = navItem(section);
  const parent = item?.tabOf ? navItem(item.tabOf) : undefined;
  // The job first (Capture, Test), then the page, when the two differ.
  const job = parent ? (qa && (QA_LABEL[parent.to] ?? QA_JOB[parent.to])) || parent.job || parent.label : (!qa || !QA_LABEL[section]) && item?.job && !item.label.startsWith(item.job) ? (qa && QA_JOB[section]) || item.job : undefined;
  const pulse = cap.state === 'recording';
  return (
    <div className="mb-5 flex items-center justify-between gap-3 border-b border-line pb-3 text-xs print:hidden">
      <div className="flex min-w-0 items-center gap-2 text-faint">
        <NavLink to={`/p/${programId}/overview`} className="truncate text-dim hover:text-ink">{programName ?? '…'}</NavLink>
        {job && <><span aria-hidden>/</span><span className="truncate text-dim">{job}</span></>}
        {item && item.to !== 'overview' && <><span aria-hidden>/</span><span className="truncate text-ink">{name(item)}</span></>}
      </div>
      <span className="flex shrink-0 items-center gap-2">
      <CloudBadge programId={programId} />
      <NavLink
        to={`/p/${programId}/overview#capture-health`}
        className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 font-medium uppercase tracking-[0.12em] hover:border-line-hot"
        title="Capture state: open capture health"
        aria-label={`Capture: ${CAPTURE_LABEL[cap.state]}`}
      >
        <span className="relative inline-flex h-2 w-2" aria-hidden>
          {pulse && <span className="absolute inset-0 animate-ping rounded-full bg-accent/60" />}
          <span className={cn('relative inline-block h-2 w-2 rounded-full bg-current', CAPTURE_TONE[cap.state])} />
        </span>
        <span className={CAPTURE_TONE[cap.state]}>{CAPTURE_LABEL[cap.state]}</span>
      </NavLink>
      </span>
    </div>
  );
}
