import { Activity, FileCheck2, Bell, Binary, Radio, FileCode2, FileJson, Undo2, Bot, Briefcase, CircleHelp, ClipboardCheck, ClipboardList, Crosshair, FileText, FileUp, Flag, Gauge, Columns3, GitCompareArrows, GitFork, Globe, Grid3x3, History, Inbox, Lightbulb, ListChecks, ListTree, Milestone, Network, NotebookPen, Radar, RefreshCw, ScrollText, Settings, ShieldCheck, Telescope, Trophy, UsersRound, Waypoints, Workflow, type LucideIcon, SquareCheckBig } from 'lucide-react';

/**
 * The sidebar names jobs, not pages, under the four stages of the work:
 * Capture, Understand (Attack surface, Access & roles), Test (Test cards,
 * Results, Test queue) and Report (Findings, Report). Every other
 * page is a tab of one of them (`tabOf`), in the order listed here, so a page
 * has one name in the sidebar, its tabs, the breadcrumb and the command
 * palette. `job` is the sidebar's name for an entry when it differs from the
 * page's own name. The Lab group appears only in a demo lab program. `badge`
 * names a live count shown next to the entry.
 */
export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** The sidebar's name for this entry (the job), when it is not the page's name. */
  job?: string;
  badge?: 'review' | 'rules' | 'leads' | 'notifications';
  tabOf?: string;
  /** Only for security research: hidden in programs set up for QA alone. */
  securityOnly?: boolean;
  /** Another way to draw its parent page, picked on that page ("Show as"), not a tab of its own. */
  inPage?: boolean;
}

/** The group shown only when the program is a demo lab (it has an answer key). */
export const LAB_GROUP = 'Lab';

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Start',
    items: [
      { to: 'overview', label: 'Overview', icon: Gauge },
    ],
  },
  {
    group: '1 Capture',
    items: [
      { to: 'traffic', label: 'Traffic', job: 'Capture', icon: Activity },
      { to: 'endpoints', label: 'Endpoints', icon: ListTree, tabOf: 'traffic' },
      { to: 'import', label: 'Import', icon: FileUp, tabOf: 'traffic' },
      { to: 'readers', label: 'Tool readers', icon: FileJson, tabOf: 'traffic' },
      { to: 'scope', label: 'Scope & Targets', icon: ShieldCheck, tabOf: 'traffic' },
      { to: 'discovery', label: 'Discovery', icon: Telescope, tabOf: 'traffic' },
    ],
  },
  {
    group: '2 Understand',
    items: [
      { to: 'map', label: 'Endpoints by resource', job: 'Attack surface', icon: Network },
      { to: 'relations', label: 'Tokens & IDs', icon: Waypoints, tabOf: 'map' },
      { to: 'hosts', label: 'Hosts & subdomains', icon: Globe, tabOf: 'map' },
      { to: 'flow', label: 'Flow', icon: Workflow, tabOf: 'map', inPage: true },
      { to: 'surface', label: 'Folder list', icon: GitFork, tabOf: 'map', inPage: true },
      { to: 'js', label: 'Routes in JavaScript', icon: FileCode2, tabOf: 'map' },
      { to: 'contract', label: 'Spec vs traffic', icon: FileCheck2, tabOf: 'map' },
      { to: 'changes', label: 'New since last import', icon: History, tabOf: 'map' },
      { to: 'access', label: 'Access Matrix', job: 'Access & roles', icon: Grid3x3 },
      { to: 'roles', label: 'Roles side by side', icon: Columns3, tabOf: 'access' },
      { to: 'role-coverage', label: 'Coverage by role', icon: UsersRound, tabOf: 'access' },
      { to: 'compare', label: 'Compare Requests', icon: GitCompareArrows, tabOf: 'access' },
    ],
  },
  {
    group: '3 Test',
    items: [
      { to: 'cards', label: 'Test cards', icon: SquareCheckBig },
      { to: 'workflows', label: 'Workflows', icon: Workflow },
      { to: 'test-cases', label: 'Test cases', icon: ClipboardList, tabOf: 'cards' },
      { to: 'test-runs', label: 'Test runs', icon: Milestone, tabOf: 'cards' },
      { to: 'returned', label: 'Back from Proxy', job: 'Results', icon: Undo2 },
      { to: 'runs', label: 'Run results', icon: ListTree, tabOf: 'returned' },
      { to: 'review', label: 'Next to test', job: 'Test queue', icon: Inbox, badge: 'review' },
      { to: 'test-next', label: 'Endpoint queue', icon: Crosshair, tabOf: 'review' },
      { to: 'checks', label: 'Checks', icon: ListChecks, tabOf: 'review' },
    ],
  },
  {
    group: '4 Report',
    items: [
      { to: 'findings', label: 'Findings', icon: ClipboardCheck },
      { to: 'leads', label: 'Leads', icon: Lightbulb, tabOf: 'findings', securityOnly: true },
      { to: 'retest', label: 'Retest queue', icon: RefreshCw, tabOf: 'findings' },
      { to: 'goals', label: 'Goal map', icon: Flag, tabOf: 'findings' },
      { to: 'report', label: 'Report', icon: FileText },
      { to: 'coverage', label: 'Coverage', icon: ListChecks, tabOf: 'report' },
      { to: 'journal', label: 'Notes', icon: NotebookPen, tabOf: 'report' },
      { to: 'tracking', label: 'Tracking', icon: Trophy, tabOf: 'report' },
    ],
  },
  {
    group: LAB_GROUP,
    items: [
      { to: 'missions', label: 'Missions', icon: Flag },
      { to: 'scorecard', label: 'Scorecard', icon: Trophy },
    ],
  },
  {
    group: 'System',
    items: [
      { to: 'rules', label: 'Watch rules', job: 'Rules & tools', icon: Radar, badge: 'rules' },
      { to: 'operations', label: 'Operations', icon: Briefcase, tabOf: 'rules' },
      { to: 'ai', label: 'AI models', icon: Bot, tabOf: 'rules' },
      { to: 'decoder', label: 'Decoder', icon: Binary, tabOf: 'rules' },
      { to: 'callbacks', label: 'Callbacks (OAST)', icon: Radio, tabOf: 'rules', securityOnly: true },
      { to: 'settings', label: 'Settings & Logs', job: 'Settings', icon: Settings },
      { to: 'notifications', label: 'Notifications', icon: Bell, badge: 'notifications', tabOf: 'settings' },
      { to: 'audit', label: 'Audit Log', icon: ScrollText, tabOf: 'settings' },
      { to: 'help', label: 'Help', icon: CircleHelp },
    ],
  },
];

const ALL_ITEMS = NAV.flatMap((g) => g.items);

/** Pages shown as tabs of one another, built from `tabOf` (the first is the one in the sidebar). */
export const TAB_GROUPS: { to: string; label: string }[][] = ALL_ITEMS.filter((i) => !i.tabOf)
  .map((top) => [top, ...ALL_ITEMS.filter((i) => i.tabOf === top.to && !i.inPage)].map(({ to, label }) => ({ to, label })))
  .filter((g) => g.length > 1);

/** A page's entry, wherever it sits. */
export const navItem = (to: string) => ALL_ITEMS.find((i) => i.to === to);

/*
 * QA mode: a program whose focus is QA gets a short sidebar that follows a
 * QA day (bring traffic in, test the endpoints and cases, log and retest
 * defects, report), with every other page one click away under "More tools".
 * Security and mixed programs keep the full sidebar.
 */
export const MORE_GROUP = 'More tools';
const QA_PATH = ['overview', 'import', 'traffic', 'test-next', 'test-cases', 'role-coverage', 'findings', 'report'] as const;
/** Names QA teams use. */
export const QA_LABEL: Record<string, string> = { 'test-next': 'Endpoints to test', findings: 'Defects', traffic: 'Requests', relations: 'Data flow', hosts: 'Environments & hosts', changes: 'Changed since last build' };

/** QA's name for a sidebar job (a group of tabs), where it differs: the same pages read as the app, not an attack surface. */
export const QA_JOB: Record<string, string> = { map: 'App map' };

/** The name an entry shows in the sidebar: QA's name, else the job, else the page. */
export const sidebarLabel = (i: NavItem, qa: boolean) => (qa ? QA_LABEL[i.to] ?? QA_JOB[i.to] : undefined) ?? i.job ?? i.label;

export type Focus = 'security' | 'qa' | 'both';

export function sidebarFor(focus: Focus | undefined, isLab: boolean): { group: string; items: NavItem[] }[] {
  const groups = NAV.filter((g) => g.group !== LAB_GROUP || isLab).map((g) => ({ group: g.group, items: [...g.items] as NavItem[] }));
  if (focus !== 'qa') return groups;
  // Rules & tools sits with the system pages, but a QA day keeps it folded away.
  const rules = (i: NavItem) => i.to === 'rules';
  const all = [...groups.filter((g) => g.group !== 'System' && g.group !== LAB_GROUP).flatMap((g) => g.items), ...groups.flatMap((g) => g.items).filter(rules)];
  const path = QA_PATH.map((to) => all.find((i) => i.to === to)!).map(({ tabOf: _tab, job: _job, ...i }) => ({ ...i, label: QA_LABEL[i.to] ?? i.label }));
  const more = all.filter((i) => !i.tabOf && !i.securityOnly && !(QA_PATH as readonly string[]).includes(i.to));
  return [
    { group: 'QA', items: path },
    { group: MORE_GROUP, items: more },
    ...groups.filter((g) => g.group === LAB_GROUP || g.group === 'System').map((g) => ({ ...g, items: g.items.filter((i) => !rules(i)) })),
  ];
}

/** The four stages of the work, in order. Each opens its first page; every page belongs to at most one. */
export const STAGES = [
  { group: '1 Capture', label: 'Capture', to: 'traffic' },
  { group: '2 Understand', label: 'Understand', to: 'map' },
  { group: '3 Test', label: 'Test', to: 'cards' },
  { group: '4 Report', label: 'Report', to: 'report' },
] as const;

/** The stage a page belongs to, if any (Overview and the system pages belong to none). */
export const stageOf = (page: string): string | undefined => {
  const to = page === 'card' ? 'cards' : page === 'analyze' ? 'map' : page;
  return STAGES.find((s) => NAV.some((g) => g.group === s.group && g.items.some((i) => i.to === to)))?.group;
};
