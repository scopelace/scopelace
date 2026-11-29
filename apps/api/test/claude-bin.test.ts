import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveClaudeBin } from '../src/ai/claude-bin';

const root = mkdtempSync(join(tmpdir(), 'tl-claude-bin-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function fakeBin(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'claude');
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o755);
  return file;
}

describe.skipIf(process.platform === 'win32')('resolveClaudeBin', () => {
  const home = join(root, 'home');
  const editor = join(home, '.vscode', 'extensions', 'anthropic.claude-code-9.9.9', 'resources', 'native-binary');
  const onPath = join(root, 'usr-bin');

  it('uses the setting when given, warning about editor copies', () => {
    expect(resolveClaudeBin('/opt/claude', { home, env: {} })).toEqual({ bin: '/opt/claude', source: 'setting' });
    const r = resolveClaudeBin(join(editor, 'claude'), { home, env: {} });
    expect(r.source).toBe('setting');
    expect(r.warning).toMatch(/editor extension/);
  });

  it('never picks an editor extension copy from PATH', () => {
    fakeBin(editor);
    expect(resolveClaudeBin(null, { home, env: { PATH: editor } }).source).toBe('not-found');
  });

  it('finds the native install in ~/.local/bin when PATH lacks it', () => {
    const native = fakeBin(join(home, '.local', 'bin'));
    expect(resolveClaudeBin(null, { home, env: { PATH: editor } })).toEqual({ bin: native, source: 'standard-location' });
  });

  it('prefers claude on PATH', () => {
    const file = fakeBin(onPath);
    expect(resolveClaudeBin(null, { home, env: { PATH: [editor, onPath].join(delimiter) } })).toEqual({ bin: file, source: 'path' });
  });
});
