/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// probe.html is a test-only page (worker responsiveness e2e); it is built only when HRBASE_PROBE=1.
const input: Record<string, string> = { main: 'index.html' };
if (process.env['HRBASE_PROBE'] === '1') input['probe'] = 'probe.html';

export default defineConfig({
  plugins: [react()],
  build: { rollupOptions: { input } },
  worker: { format: 'es' },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'functions/**/*.test.ts', 'scripts/**/*.test.ts'],
    restoreMocks: true,
    setupFiles: ['src/test-setup.ts'],
  },
});
