import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config';
import { type ClaudeBin, resolveClaudeBin } from './claude-bin';

export const CLAUDE_CODE_MODEL = 'claude-code';

/** Environment variables that must never reach the Claude process. */
const WITHHELD_ENV = /^(SCOPELACE_.*TOKEN|SCOPELACE_NTFY_.*|DATABASE_URL)$/;

/**
 * Runs the Claude Code CLI (`claude -p`) with the user's own sign-in, so a
 * Claude subscription can be used for an escalation the user approved.
 *
 * Locked down because the prompt contains (redacted) target traffic, which is
 * untrusted and may try to instruct the model:
 * - `--tools ""`: no built-in tools at all (no shell, no file reads, no web);
 * - `--strict-mcp-config` with no servers, `--disable-slash-commands`;
 * - runs in an empty temporary folder, not the project;
 * - `--no-session-persistence`, a timeout, and a stripped environment.
 * The prompt goes in on stdin, never on the command line.
 */
@Injectable()
export class ClaudeCodeClient {
  private cache?: { at: number; version: string | null; error?: string; resolved: ClaudeBin };

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.resolved = resolveClaudeBin(config.claudeBin);
  }

  /** Resolved again with each availability check, so installing the CLI needs no restart. */
  private resolved: ClaudeBin;

  get bin(): string {
    return this.resolved.bin;
  }

  private env(): NodeJS.ProcessEnv {
    return Object.fromEntries(Object.entries(process.env).filter(([k]) => !WITHHELD_ENV.test(k)));
  }

  /**
   * Never through a shell: the system prompt and flags must reach Claude
   * exactly as written. On Windows that means the native claude.exe, not a
   * .cmd launcher (which only runs through cmd.exe).
   */
  private unsupportedBin(): string | undefined {
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(this.bin)) {
      return 'On Windows, point SCOPELACE_CLAUDE_BIN at claude.exe; .cmd launchers are not run';
    }
    return undefined;
  }

  /** The installed version, or null with a reason. Cached for a minute. */
  async available(): Promise<{ version: string | null; error?: string; bin: string; source: ClaudeBin['source']; warning?: string }> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return { ...this.cache, ...this.cache.resolved };
    this.resolved = resolveClaudeBin(this.config.claudeBin);
    const resolved = this.resolved;
    const unsupported = this.unsupportedBin();
    if (unsupported) return { version: null, error: unsupported, ...resolved };
    const res = await new Promise<{ version: string | null; error?: string }>((done) => {
      let out = '';
      let child;
      try {
        child = spawn(this.bin, ['--version'], { env: this.env(), shell: false, windowsHide: true });
      } catch (err) {
        return done({ version: null, error: (err as Error).message });
      }
      const timer = setTimeout(() => child.kill(), 10_000);
      child.stdout.on('data', (c: Buffer) => (out += c.toString()));
      child.on('error', (err) => {
        clearTimeout(timer);
        done({ version: null, error: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'Claude Code CLI not found on PATH or in its standard install folders' : err.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const v = out.trim().split(/\s/)[0] ?? '';
        done(code === 0 && v ? { version: v } : { version: null, error: `claude --version exited with ${code}` });
      });
    });
    this.cache = { at: Date.now(), ...res, resolved };
    return { ...res, ...resolved };
  }

  args(system: string): string[] {
    return [
      '-p',
      '--output-format', 'json',
      '--tools', '',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--system-prompt', system,
      ...(this.config.claudeModel ? ['--model', this.config.claudeModel] : []),
    ];
  }

  async run(system: string, prompt: string, signal?: AbortSignal): Promise<{ content: string; latencyMs: number }> {
    const unsupported = this.unsupportedBin();
    if (unsupported) throw new Error(unsupported);
    const started = Date.now();
    const cwd = mkdtempSync(join(tmpdir(), 'scopelace-claude-'));
    try {
      const stdout = await new Promise<string>((resolve, reject) => {
        const child = spawn(this.bin, this.args(system), { cwd, env: this.env(), shell: false, windowsHide: true });
        let out = '';
        let err = '';
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error(`Claude Code did not answer within ${Math.round(this.config.claudeTimeoutMs / 1000)} s`));
        }, this.config.claudeTimeoutMs);
        signal?.addEventListener('abort', () => child.kill(), { once: true });
        child.stdout.on('data', (c: Buffer) => {
          out += c.toString();
          if (out.length > 2_000_000) child.kill();
        });
        child.stderr.on('data', (c: Buffer) => (err += c.toString().slice(0, 2000)));
        child.on('error', (e) => {
          clearTimeout(timer);
          reject(e);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(out);
          else reject(new Error(`Claude Code exited with ${code}: ${err.trim().slice(0, 300) || out.trim().slice(0, 300)}`));
        });
        child.stdin.end(prompt);
      });
      let parsed: { result?: unknown; is_error?: unknown; subtype?: unknown };
      try {
        parsed = JSON.parse(stdout) as typeof parsed;
      } catch {
        throw new Error('Claude Code returned something that is not JSON');
      }
      if (parsed.is_error === true || typeof parsed.result !== 'string') {
        throw new Error(`Claude Code reported an error: ${String(parsed.result ?? parsed.subtype ?? 'unknown').slice(0, 300)}`);
      }
      return { content: parsed.result, latencyMs: Date.now() - started };
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
