import { defineConfig, devices } from '@playwright/test';

// Tests that need the real server (sign-in, versions, users): `node scripts/server-e2e.mjs` builds and starts it.
const port = 8789;

export default defineConfig({
  testDir: './e2e-server',
  testIgnore: /acceptance\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://localhost:${port}`, trace: 'off' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node scripts/server-e2e.mjs ${port}`,
    port,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
