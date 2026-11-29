import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Dev: the dashboard runs on :5173 and forwards /api to the local API on :8765.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8765', changeOrigin: true } },
  },
  preview: { host: '127.0.0.1', port: 5173 },
  // Never inline assets as data: URLs; the CSP only allows files from this origin.
  build: {
    sourcemap: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      // React's compiler runtime starts with "use no memo", which the bundler reports on every build; it is harmless.
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use no memo')) return;
        warn(warning);
      },
    },
  },
  test: { environment: 'jsdom', setupFiles: ['./test/setup.ts'] },
});
