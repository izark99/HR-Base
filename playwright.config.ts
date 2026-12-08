import { defineConfig, devices } from '@playwright/test';

const port = 4173;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `HRBASE_PROBE=1 npm run build && npx vite preview --port ${port} --strictPort`,
    port,
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
