import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export type ClaudeBinSource = 'setting' | 'path' | 'standard-location' | 'not-found';

export interface ClaudeBin {
  /** What will be spawned. Falls back to the bare name so the error says "not found". */
  bin: string;
  source: ClaudeBinSource;
  /** Set when the chosen binary is likely to break or be the wrong one. */
  warning?: string;
}

/** Copies bundled inside editor extensions move on every extension update. */
const EDITOR_COPY = /[\\/]\.(vscode|vscode-insiders|cursor|windsurf)(-server)?[\\/]extensions[\\/]/i;

function isExecutable(file: string, win: boolean): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (!win) accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the standalone Claude Code CLI. Order:
 * 1. SCOPELACE_CLAUDE_BIN, when set;
 * 2. `claude` on PATH;
 * 3. the standard install locations (native installer, Homebrew, npm global).
 * Copies inside editor extensions are never picked automatically, and a
 * setting that points at one gets a warning: they vanish when the extension updates.
 */
export function resolveClaudeBin(
  configured: string | null,
  opts: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string } = {},
): ClaudeBin {
  const env = opts.env ?? process.env;
  const win = (opts.platform ?? process.platform) === 'win32';
  const home = opts.home ?? homedir();
  const name = win ? 'claude.exe' : 'claude';

  if (configured) {
    return EDITOR_COPY.test(configured)
      ? {
          bin: configured,
          source: 'setting',
          warning: 'SCOPELACE_CLAUDE_BIN points at a copy inside an editor extension, which moves when the extension updates. Install the Claude Code CLI and unset it.',
        }
      : { bin: configured, source: 'setting' };
  }

  const pathDirs = (env['PATH'] ?? env['Path'] ?? '').split(delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const file = join(dir, name);
    if (!EDITOR_COPY.test(file) && isExecutable(file, win)) return { bin: file, source: 'path' };
  }

  const standard = win
    ? [join(home, '.local', 'bin', name), join(env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', name)]
    : [join(home, '.local', 'bin', name), join(home, '.claude', 'local', name), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  for (const file of standard) {
    if (isExecutable(file, win)) return { bin: file, source: 'standard-location' };
  }
  return { bin: name, source: 'not-found' };
}
