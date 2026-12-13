import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  // The suite shares one fixture daemon. With more workers its /api/ui/run calls queue up (one
  // took 23 s under full load) and the reconnect test in health.spec waits past its 8 s; the
  // daemon's speed is a later task. Three workers keep every test inside its own timeouts.
  workers: 3,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:47690' },
  webServer: {
    command: 'uv run python e2e/fixture.py --port 47690 --workspace e2e/.ws',
    url: 'http://127.0.0.1:47690/api/ping',
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
})
