import { ReportProblem } from '../components/report-problem';
import { UpdatePanel } from '../components/update-panel';
import { AppearancePanel } from '../components/appearance-panel';
import { BackupPanel } from '../components/backup-panel';
import { CliPanel } from '../components/cli-panel';
import { AnalysisPanel } from '../components/analysis-panel';
import { FocusPanel } from '../components/focus-panel';
import { ProgramCloudPanel } from '../components/program-cloud-panel';
import { TeamFolderPanel } from '../components/team-folder-panel';
import { TeamPanel } from '../components/team-panel';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleDashed, Globe, HardDrive, XCircle } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { Button, cn, ErrorNote, PageHeader, Panel, Segmented } from '../components/ui';
import { api, authApi, type NotificationLevel, notificationsApi, systemApi } from '../lib/api';
import { desktopEnabled, desktopSupported, setDesktopEnabled, showTestNotification } from '../lib/desktop';
import { fmtBytes, fmtTime } from '../lib/format';

const input = 'w-full rounded-md border border-line bg-raised px-3 py-1.5 font-mono text-sm text-ink';

type Tab = 'program' | 'connections' | 'appearance' | 'account';
const TABS: { value: Tab; label: string }[] = [
  { value: 'program', label: 'This program' },
  { value: 'connections', label: 'Connections' },
  { value: 'appearance', label: 'Appearance' },
  { value: 'account', label: 'Account and about' },
];

export function SettingsPage() {
  const { programId = '' } = useParams();
  const sys = useQuery({ queryKey: ['system'], queryFn: systemApi.status, refetchInterval: 15_000 });
  const s = sys.data;
  const programs = useQuery({ queryKey: ['programs'], queryFn: api.programs });
  const qa = programs.data?.find((p) => p.id === programId)?.scope.focus === 'qa';

  const technical = (
    <>
        <Panel title="Background workers">
          <ul className="space-y-3">
            {s?.workers.map((w) => (
              <li key={w.id} className="flex items-start gap-3">
                {!w.enabled ? (
                  <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-faint" aria-label="Off" />
                ) : w.healthy ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-label="Healthy" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-label="Needs attention" />
                )}
                <div className="min-w-0">
                  <div className="text-sm text-ink">{w.name}</div>
                  <div className="font-mono text-xs break-words text-dim">{w.detail}</div>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-faint">Work survives a restart: queued and interrupted AI jobs resume, and the Caido watcher continues from its last position.</p>
        </Panel>

        <Panel
          title="Connections"
          action={
            s && (
              <span className={cn('rounded-full border px-2 py-0.5 font-mono text-[11px]', s.offline ? 'border-accent/50 text-accent' : 'border-warn/50 text-warn')}>
                {s.offline ? 'fully offline' : 'push leaves this computer'}
              </span>
            )
          }
        >
          <table className="w-full text-sm">
            <tbody>
              {s?.connections.map((c) => (
                <tr key={c.name} className="border-t border-line first:border-0">
                  <td className="py-2 pr-2">
                    {c.scope === 'internet' ? <Globe className="h-4 w-4 text-warn" aria-label="Internet" /> : <HardDrive className="h-4 w-4 text-dim" aria-label="This computer" />}
                  </td>
                  <td className="py-2 pr-3 text-ink">{c.name}</td>
                  <td className="break-all py-2 pr-3 font-mono text-xs text-dim">
                    {c.target ?? '—'}
                    {c.warning && <span role="note" className="mt-1 block whitespace-normal font-sans text-warn">{c.warning}</span>}
                  </td>
                  <td className="py-2 text-right text-xs">
                    {!c.enabled ? <span className="text-faint">off</span> : c.onApproval ? <span className="text-warn">on approval</span> : c.reachable === false ? <span className="text-warn">not reachable</span> : <span className="text-accent">on</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-faint">Everything talks only to this computer (127.0.0.1) except ntfy push, which you turn on, and Claude Code, which sends only after you confirm your password for that endpoint. ScopeLace never sends traffic to targets.</p>
        </Panel>

    </>
  );
  const technicalEnd = <AboutPanel s={s} />;
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && TABS.some((t) => t.value === asked) ? asked : 'program';
  const setTab = (v: Tab) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', v); return n; }, { replace: true });

  return (
    <div>
      <PageHeader
        eyebrow="System"
        title="Settings & Logs"
        subtitle={qa ? 'This program, your account and how you are told about events.' : 'This program, what ScopeLace connects to, how it looks and your account.'}
      />
      <Segmented className="mb-4" label="Settings section" hideLabel value={tab} onChange={setTab} options={TABS} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {tab === 'program' && (<>
          {programId && <FocusPanel programId={programId} />}
          {programId && <AnalysisPanel programId={programId} />}
          {programId && <ProgramCloudPanel programId={programId} />}
          {programId ? <TeamFolderPanel programId={programId} /> : <TeamPanel />}
          <BackupPanel />
        </>)}
        {tab === 'connections' && (<>
          {technical}
          {programId && <CliPanel programId={programId} />}
          <NotificationSettings />
        </>)}
        {tab === 'appearance' && <AppearancePanel />}
        {tab === 'account' && (<>
          <AccountPanel />
          <UpdatePanel />
          {technicalEnd}
        </>)}
      </div>
    </div>
  );
}

function NotificationSettings() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['notify-settings'], queryFn: notificationsApi.settings });
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [desktop, setDesktop] = useState(desktopEnabled());
  const [desktopTest, setDesktopTest] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (settings.data) setUrl(settings.data.ntfyUrl ?? '');
  }, [settings.data]);
  const done = () => qc.invalidateQueries({ queryKey: ['notify-settings'] }).then(() => qc.invalidateQueries({ queryKey: ['system'] }));
  const update = useMutation({ mutationFn: notificationsApi.updateSettings, onSuccess: done });
  const test = useMutation({ mutationFn: notificationsApi.test, onSettled: done });
  const d = settings.data;

  const save = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({ ntfyUrl: url.trim() || null, ...(token && { token }) }, { onSuccess: () => setToken('') });
  };

  return (
    <Panel title="Notification delivery">
      <div className="space-y-5">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={desktop}
            disabled={!desktopSupported()}
            onChange={async (e) => setDesktop(await setDesktopEnabled(e.target.checked))}
          />
          <span>
            <span className="block text-sm text-ink">Desktop notifications in this browser</span>
            <span className="block text-xs text-dim">Shown by your operating system for warnings and errors, and for everything while the tab is in the background. Nothing leaves this computer.</span>
          </span>
        </label>
        {desktopSupported() && (
          <div className="ml-7 flex flex-wrap items-center gap-2">
            <Button className="px-2 py-1 text-xs" onClick={async () => setDesktopTest(await showTestNotification())}>Show a test notification</Button>
            {desktopTest && <span role="status" className={cn('text-xs', desktopTest.ok ? 'text-dim' : 'text-warn')}>{desktopTest.text}</span>}
          </div>
        )}

        <div className="border-t border-line pt-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm text-ink">Phone push with ntfy</div>
              <div className="text-xs text-dim">
                Off by default. When on, ScopeLace sends a short line such as <span className="font-mono text-ink">"Import finished: 6 requests kept"</span> to your ntfy topic: an event and its counts, never hosts, paths, file names or captured values.
              </div>
            </div>
            <label className="inline-flex shrink-0 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={d?.ntfyEnabled ?? false}
                disabled={!d?.ntfyUrl || update.isPending}
                onChange={(e) => update.mutate({ ntfyEnabled: e.target.checked })}
              />
              {d?.ntfyEnabled ? 'On' : 'Off'}
            </label>
          </div>
          <form onSubmit={save} className="mt-3 grid gap-2 sm:grid-cols-[1fr_12rem_auto]">
            <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://ntfy.sh/your-private-topic" aria-label="ntfy topic URL" />
            <input
              className={input}
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={d?.hasToken ? 'token saved' : 'access token (optional)'}
              aria-label="ntfy access token"
              autoComplete="off"
            />
            <Button type="submit" disabled={update.isPending}>Save</Button>
          </form>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <label className="inline-flex items-center gap-2 text-dim">
              Send
              <select
                className="rounded-md border border-line bg-raised px-2 py-1 text-ink"
                value={d?.minLevel ?? 'warning'}
                onChange={(e) => update.mutate({ minLevel: e.target.value as NotificationLevel })}
              >
                <option value="info">everything</option>
                <option value="success">results and problems</option>
                <option value="warning">warnings and errors</option>
                <option value="error">errors only</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-dim">
              <input type="checkbox" checked={d?.includeProgramName ?? false} onChange={(e) => update.mutate({ includeProgramName: e.target.checked })} />
              include program name
            </label>
            <Button onClick={() => test.mutate()} disabled={!d?.ntfyUrl || test.isPending}>Send test</Button>
            {d?.hasToken && (
              <button type="button" className="text-xs text-dim hover:text-bad" onClick={() => update.mutate({ token: null })}>
                Remove token
              </button>
            )}
          </div>
          <div className="mt-2 font-mono text-xs text-faint">
            {d && `${d.delivered} sent${d.lastDeliveryAt ? ` · last ${fmtTime(d.lastDeliveryAt)}` : ''}`}
            {d?.lastError && <span className="text-warn"> · last error: {d.lastError}</span>}
            {test.isSuccess && <span className="text-accent"> · test sent</span>}
          </div>
          <div className="mt-2">
            <ErrorNote error={update.error ?? test.error} />
          </div>
          <p className="mt-2 text-xs text-faint">Program names can reveal who you are testing; leave them out unless the topic is private. Use a long, random topic name, or your own ntfy server.</p>
        </div>
      </div>
    </Panel>
  );
}

function AccountPanel() {
  const auth = useQuery({ queryKey: ['auth'], queryFn: authApi.status });
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const change = useMutation({
    mutationFn: () => authApi.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
    },
  });
  return (
    <Panel title="Account">
      <div className="text-sm text-dim">
        Signed in as <span className="font-mono text-ink">{auth.data?.username}</span>. Sessions end after 12 hours without use, or 7 days at most.
      </div>
      <form
        className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate();
        }}
      >
        <input className={input} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="current password" aria-label="Current password" autoComplete="current-password" />
        <input className={input} type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="new password (12+ characters)" aria-label="New password" autoComplete="new-password" />
        <Button type="submit" disabled={!current || !next || change.isPending}>Change password</Button>
      </form>
      <div className="mt-2">
        <ErrorNote error={change.error} />
        {change.isSuccess && (
          <p className="text-sm text-accent">
            Password changed. {change.data.otherSessionsEnded > 0 && `${change.data.otherSessionsEnded} other session(s) signed out.`}
          </p>
        )}
      </div>
    </Panel>
  );
}

function AboutPanel({ s }: { s: Awaited<ReturnType<typeof systemApi.status>> | undefined }) {
  return (
    <Panel title="About this install">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-sm">
            <dt className="text-dim">Version</dt>
            <dd className="font-mono text-ink">{s?.version}</dd>
            <dt className="text-dim">Runtime</dt>
            <dd className="font-mono text-ink">{s && `Node ${s.runtime.node} · ${s.runtime.platform}/${s.runtime.arch}`}</dd>
            <dt className="text-dim">API</dt>
            <dd className="font-mono text-ink">{s && `http://${s.api.host}:${s.api.port}`}</dd>
            <dt className="text-dim">Data folder</dt>
            <dd className="font-mono break-all text-ink">{s?.api.dataDir}</dd>
            <dt className="text-dim">Database</dt>
            <dd className="font-mono text-ink">{s?.api.dbBytes != null ? fmtBytes(s.api.dbBytes) : '—'}</dd>
          </dl>
          <div className="mt-4 border-t border-line pt-3">
            <h3 className="mb-1.5 text-sm font-medium text-ink">Report a problem</h3>
            <ReportProblem />
          </div>
    </Panel>
  );
}
