import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// Same default as src/config.ts: <repo>/data/scopelace.db.
const dataDir = process.env['SCOPELACE_DATA_DIR'] ?? resolve(__dirname, '..', '..', 'data');
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env['DATABASE_URL'] ?? `file:${resolve(dataDir, 'scopelace.db')}`,
  },
});
