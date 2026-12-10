import { defineConfig, devices } from '@playwright/test';

// Gate G4: the nine acceptance steps of docs/SPEC.md against the real server stack (production build, wrangler pages dev,
// local D1 and R2), in a headless browser. `node scripts/server-e2e.mjs` builds and starts it on a fresh state.
const port = 8790;

export default defineConfig({
  testDir: './e2e-server',
  testMatch: /acceptance\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  timeout: 1_500_000,
  use: { baseURL: `http://localhost:${port}`, trace: 'off', actionTimeout: 30_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node scripts/server-e2e.mjs ${port}`,
    port,
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
