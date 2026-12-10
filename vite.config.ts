/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { engineDevPlugin, engineVersion } from './scripts/engine-dev.ts';

// probe.html is a test-only page (worker responsiveness e2e); it is built only when HRBASE_PROBE=1.
const input: Record<string, string> = { main: 'index.html' };
if (process.env['HRBASE_PROBE'] === '1') {
  input['probe'] = 'probe.html';
  input['probeDb'] = 'probe-db.html';
  input['probeReport'] = 'probe-report.html';
  input['spike'] = 'spike.html';
}

export default defineConfig({
  plugins: [react(), engineDevPlugin()],
  // __HRBASE_LOCAL__: the app runs without a server (defaults, no sign-in). Only test builds and unit tests; a production
  // build has it false, so it always asks the server who you are.
  define: {
    __DUCKDB_VERSION__: JSON.stringify(engineVersion()),
    __HRBASE_LOCAL__: JSON.stringify(process.env['HRBASE_PROBE'] === '1' || process.env['VITEST'] === 'true'),
  },
  build: { rollupOptions: { input } },
  worker: { format: 'es' },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'functions/**/*.test.ts', 'scripts/**/*.test.ts'],
    restoreMocks: true,
    setupFiles: ['src/test-setup.ts'],
  },
});
