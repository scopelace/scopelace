import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// A throwaway data directory per run; the real data/ is never touched.
const dataDir = process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'scopelace-e2e-'));
process.env.E2E_DATA_DIR = dataDir;
const port = 8799;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
    // Screenshots show the finished picture, not a fade in progress.
    reducedMotion: 'reduce',
  },
  // One project per browser. Only Chromium knows the clipboard permissions; Firefox and WebKit run without them.
  // pnpm test:e2e runs Chromium; pnpm test:e2e:all runs all three.
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', permissions: ['clipboard-read', 'clipboard-write'] } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: [
    { command: 'node labs/shoplab/server.mjs', url: 'http://127.0.0.1:4199/', reuseExistingServer: false, env: { SHOPLAB_PORT: '4199' } },
    { command: 'node labs/teamboard/server.mjs', url: 'http://127.0.0.1:4299/', reuseExistingServer: false, env: { TEAMBOARD_PORT: '4299' } },
    { command: 'node labs/graphlab/server.mjs', url: 'http://127.0.0.1:4399/', reuseExistingServer: false, env: { GRAPHLAB_PORT: '4399' } },
    { command: 'node labs/walletlab/server.mjs', url: 'http://127.0.0.1:4499/', reuseExistingServer: false, env: { WALLETLAB_PORT: '4499' } },
    { command: 'node labs/filehub/server.mjs', url: 'http://127.0.0.1:4599/', reuseExistingServer: false, env: { FILEHUB_PORT: '4599' } },
    { command: 'node tests/e2e/mock-ollama.mjs', url: 'http://127.0.0.1:11499/api/tags', reuseExistingServer: false, env: { PORT: '11499' } },
    {
    command: 'pnpm exec prisma migrate deploy && node dist/main.js',
    cwd: 'apps/api',
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      SCOPELACE_DATA_DIR: dataDir,
      // Never the user's real drop folder.
      SCOPELACE_INBOX_DIR: join(dataDir, 'inbox'),
      SCOPELACE_PORT: String(port),
      DATABASE_URL: `file:${join(dataDir, 'e2e.db')}`,
      PRISMA_HIDE_UPDATE_MESSAGE: '1',
      SCOPELACE_OLLAMA_URL: 'http://127.0.0.1:11499',
      SCOPELACE_AUTO_ANALYSIS: '0',
    },
  },
  ],
});
