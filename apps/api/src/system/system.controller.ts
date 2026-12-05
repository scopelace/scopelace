import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { arch, cpus, homedir, platform, release, totalmem, version as osVersion } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Controller, Get, Inject, Post, ServiceUnavailableException } from '@nestjs/common';
import { AiService } from '../ai/ai.service';
import { CaidoService } from '../caido/caido.service';
import { CloudModelsService } from '../ai/cloud/cloud.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { VERSION } from '../version';
import { recentErrors, scrub } from './recent-errors';
import { latestRelease } from './update-check';

/**
 * One view of everything running in the background and every place the app
 * can talk to. All of it works offline; only ntfy (opt-in) leaves the machine.
 */
@Controller('system')
export class SystemController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly ai: AiService,
    private readonly caido: CaidoService,
    private readonly notifications: NotificationsService,
    private readonly prisma: PrismaService,
    private readonly cloud: CloudModelsService,
  ) {}

  /**
   * Asks GitHub for the newest published release. Only when someone presses
   * the button: ScopeLace never checks by itself, and sends nothing about this
   * install.
   */
  @Post('check-update')
  async checkUpdate() {
    try {
      return await latestRelease(VERSION);
    } catch (e) {
      throw new ServiceUnavailableException(`Could not ask GitHub: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * How an AI client starts ScopeLace's read-only MCP server on this
   * computer: the installer's stable command when installed with it, else
   * this Node.js with the script from the bundle or the repository.
   */
  private mcpCommand(): { command: string; args: string[] } | null {
    const win = platform() === 'win32';
    const installed = join(homedir(), '.scopelace') + sep;
    const wrapper = win ? join(homedir(), '.scopelace', 'bin', 'scopelace-mcp.cmd') : join(homedir(), '.local', 'bin', 'scopelace-mcp');
    if (process.execPath.startsWith(installed) && existsSync(wrapper)) return { command: wrapper, args: [] };
    for (const script of [resolve(__dirname, '..', '..', '..', 'scopelace-mcp.mjs'), join(this.config.repoRoot, 'scripts', 'scopelace-mcp.mjs')]) {
      if (existsSync(script)) return { command: process.execPath, args: [script] };
    }
    return null;
  }

  /** The operating system by its everyday name: macOS 15, Ubuntu 24.04.1 LTS, Windows 11 Pro. */
  private osName(): string {
    const p = platform();
    if (p === 'darwin') {
      const major = Number(release().split('.')[0]);
      // Darwin 20–24 are macOS 11–15; Darwin 25 is macOS 26.
      const mac = major >= 25 ? major + 1 : major >= 20 ? major - 9 : null;
      return `macOS ${mac ?? '(older)'} (Darwin ${release()})`;
    }
    if (p === 'linux') {
      try {
        const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readFileSync('/etc/os-release', 'utf8'));
        if (m) return `${m[1]} (Linux ${release()})`;
      } catch {
        // not every Linux has it
      }
      return `Linux ${release()}`;
    }
    if (p === 'win32') return `${osVersion()} (${release()})`;
    return `${p} ${release()}`;
  }

  /** How ScopeLace was installed: the release bundle carries its own Node.js; from source it uses the system one. */
  private installKind(): string {
    const bundle = existsSync(resolve(__dirname, '..', '..', '..', 'runtime')) || process.execPath.startsWith(join(homedir(), '.scopelace') + sep);
    return bundle ? 'release bundle' : 'from source (pnpm start)';
  }

  /**
   * Plain text for a bug report: version, system, runtime, settings that were
   * changed (names only), background services and the last server errors,
   * cleaned. Never traffic, hosts, tokens or program names.
   */
  @Get('details')
  async details() {
    const s = await this.status();
    const [programs, exchanges] = await Promise.all([this.prisma.program.count(), this.prisma.exchange.count()]);
    const gb = (n: number) => `${Math.round(n / 1024 ** 3)} GB`;
    const mb = (n: number | null) => (n == null ? 'unknown' : `${(n / 1024 ** 2).toFixed(1)} MB`);
    const changed = Object.keys(process.env).filter((k) => /^SCOPELACE_/.test(k)).sort();
    const errors = recentErrors();
    const lines = [
      `ScopeLace ${VERSION}, ${this.installKind()}`,
      `System: ${this.osName()}, ${arch()}, ${cpus().length} CPUs, ${gb(totalmem())} memory`,
      `Node.js: ${process.versions.node}`,
      `Address: ${s.api.host}:${s.api.port}${s.api.port === 8765 ? '' : ' (not the default 8765)'}`,
      `Data folder: ${scrub(s.api.dataDir)}, database ${mb(s.api.dbBytes)}`,
      `Stored: ${programs} program${programs === 1 ? '' : 's'}, ${exchanges} request${exchanges === 1 ? '' : 's'}`,
      `Settings changed: ${changed.length ? changed.join(', ') : 'none (all defaults)'}`,
      'Background:',
      ...s.workers.map((w) => `- ${w.name}: ${w.enabled ? (w.healthy ? 'on, working' : 'on, NOT working') : 'off'}${w.detail ? `. ${scrub(w.detail)}` : ''}`),
      `Recent server errors and warnings (last ${errors.length}, addresses and tokens removed):`,
      ...(errors.length ? errors.map((e) => `- ${e.at.slice(0, 19).replace('T', ' ')} ${e.level.toUpperCase()}${e.context ? ` [${e.context}]` : ''} ${e.text}`) : ['- none since the last start']),
    ];
    return { text: lines.join('\n') };
  }

  /**
   * The automatic part of Help → Setup check: each line passes, fails or does
   * not apply, with what to do. Nothing in it names a path, host or program,
   * because a setup report may be pasted into a public issue.
   */
  @Get('checks')
  async checks() {
    const s = await this.status();
    const node = Number(process.versions.node.split('.')[0]);
    let privateData: boolean | null;
    if (platform() === 'win32') {
      // Who may read the folder: broad groups on its access list (Everyone, Users, Authenticated Users) mean other accounts can.
      try {
        const acl = execFileSync('icacls', [this.config.dataDir], { encoding: 'utf8', timeout: 5000, windowsHide: true });
        privateData = !/\b(Everyone|BUILTIN\\Users|NT AUTHORITY\\Authenticated Users)\b/i.test(acl);
      } catch {
        privateData = null;
      }
    } else {
      try {
        privateData = (statSync(this.config.dataDir).mode & 0o077) === 0;
      } catch {
        privateData = null;
      }
    }
    const reach = (prefix: string) => Boolean((s.connections.find((c) => c.name.startsWith(prefix)) as { reachable?: boolean } | undefined)?.reachable);
    const model = { reachable: reach('Ollama') };
    const caido = { reachable: reach('Caido') };
    const programs = await this.prisma.program.count();
    const out: { id: string; label: string; ok: boolean | null; detail: string }[] = [
      { id: 'version', label: 'ScopeLace runs', ok: true, detail: `${VERSION}, ${this.installKind()}, on ${this.osName()} ${arch()}` },
      { id: 'node', label: 'Node.js 22 or newer', ok: node >= 22, detail: node >= 22 ? `Node.js ${process.versions.node}` : `Node.js ${process.versions.node}: install Node.js 24 LTS` },
      { id: 'local-only', label: 'Only this computer can connect', ok: ['127.0.0.1', '::1', 'localhost'].includes(this.config.host), detail: `Listening on ${this.config.host}` },
      { id: 'data-private', label: 'The data folder is private', ok: privateData, detail: privateData === null ? 'Could not be checked' : privateData ? 'Only your account (and administrators) can read it' : platform() === 'win32' ? 'Other accounts on this computer can read it: a folder on another drive often allows Users; remove Users and Everyone from its Security tab, or use a folder under your own profile' : 'Other accounts on this computer can read it: restart ScopeLace (it tightens the folder) or run chmod 700 on it' },
      { id: 'drop-folder', label: 'The drop folder is ready', ok: existsSync(this.config.inboxDir) ? true : null, detail: existsSync(this.config.inboxDir) ? 'Tool result files are read from it' : 'Made when the first program is watched' },
      { id: 'program', label: 'A program exists', ok: programs > 0, detail: programs > 0 ? `${programs} program${programs === 1 ? '' : 's'}` : 'Create one, or load a lab from the welcome page' },
      { id: 'model', label: 'The local model answers (optional)', ok: model.reachable ? true : null, detail: model.reachable ? 'Reachable' : 'Not reachable: install Ollama and a model if you want AI analysis (everything else works without it)' },
      { id: 'caido', label: 'Caido answers (optional)', ok: caido.reachable ? true : null, detail: caido.reachable ? 'Reachable for live sync' : 'Not running: only needed for live sync from Caido' },
      { id: 'offline', label: 'Nothing leaves this computer on its own', ok: s.offline, detail: s.offline ? 'Phone push and cloud models are off' : 'Phone push or a cloud model is switched on (your choice, in Settings)' },
    ];
    return { checks: out };
  }

  @Get('status')
  async status() {
    const cloud = this.cloud.connections();
    const [ai, caido, notify, watched] = await Promise.all([
      this.ai.status(),
      this.caido.status(),
      this.notifications.settings(),
      this.prisma.caidoSync.findMany({ where: { watch: true }, select: { programId: true, lastSyncAt: true, lastError: true } }),
    ]);
    const dbFile = this.config.databaseUrl.startsWith('file:') ? this.config.databaseUrl.slice(5) : null;
    let dbBytes: number | null = null;
    try {
      if (dbFile) dbBytes = statSync(dbFile).size;
    } catch {
      dbBytes = null;
    }
    return {
      version: VERSION,
      mcp: this.mcpCommand(),
      runtime: { node: process.versions.node, platform: platform(), arch: arch() },
      api: { host: this.config.host, port: this.config.port, dataDir: this.config.dataDir, dbBytes },
      workers: [
        {
          id: 'ai',
          name: 'AI analysis worker',
          enabled: ai.worker,
          healthy: ai.worker ? ai.ollama.reachable : true,
          detail: ai.worker
            ? ai.ollama.reachable
              ? `Ollama reachable; queue ${JSON.stringify(ai.queue)}`
              : `Ollama not reachable: ${ai.ollama.error ?? 'unknown'}. Queued jobs wait until it is.`
            : 'Turned off (SCOPELACE_AI_WORKER=0)',
          resumesAfterRestart: true,
        },
        {
          id: 'caido',
          name: 'Caido watcher',
          enabled: watched.length > 0,
          healthy: watched.every((w) => !w.lastError),
          detail: watched.length
            ? `Watching ${watched.length} program${watched.length === 1 ? '' : 's'}${watched.some((w) => w.lastError) ? `; last error: ${watched.find((w) => w.lastError)!.lastError}` : ''}`
            : 'Not watching any program',
          resumesAfterRestart: true,
        },
        {
          id: 'notify',
          name: 'Notifier',
          enabled: true,
          healthy: !notify.ntfyEnabled || !notify.lastError,
          detail: notify.ntfyEnabled
            ? `In-app inbox, plus ntfy push (${notify.delivered} sent${notify.lastError ? `; last error: ${notify.lastError}` : ''})`
            : 'In-app inbox only; push is off',
          resumesAfterRestart: true,
        },
      ],
      connections: [
        { name: 'Dashboard and API', target: `http://${this.config.host}:${this.config.port}`, scope: 'loopback', enabled: true },
        { name: 'Ollama (local AI)', target: ai.ollama.url, scope: 'loopback', enabled: ai.worker, reachable: ai.ollama.reachable },
        { name: 'Caido (read-only)', target: String(caido['endpoint']), scope: 'loopback', enabled: true, reachable: Boolean(caido['reachable']) },
        { name: 'ntfy push', target: notify.ntfyUrl ? new URL(notify.ntfyUrl).origin : null, scope: 'internet', enabled: notify.ntfyEnabled },
        {
          name: 'Claude Code',
          target: ai.claude.version ? `claude ${ai.claude.version} at ${ai.claude.bin} (your sign-in)` : null,
          ...(ai.claude.warning ? { warning: ai.claude.warning } : {}),
          scope: 'internet',
          enabled: Boolean(ai.claude.version),
          onApproval: true,
        },
        ...cloud,
      ],
      // Nothing leaves the machine on its own; Claude Code sends only after a password confirmation,
      // and a cloud model only for the programs switched to it (with a password).
      offline: !notify.ntfyEnabled && !cloud.some((c) => c.enabled),
    };
  }
}
