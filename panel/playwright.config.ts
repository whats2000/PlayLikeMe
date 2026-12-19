import { defineConfig } from '@playwright/test'

// Two runs in one checkout need a port, a workspace and a build each: PLM_E2E_PORT, PLM_E2E_WS and
// PLM_E2E_DIST (folders, from panel/) set a second run's; runstart-port.spec's is PLM_PORT_WS.
const port = process.env.PLM_E2E_PORT ?? '47690'
const ws = process.env.PLM_E2E_WS ?? 'e2e/.ws'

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
  use: { baseURL: `http://127.0.0.1:${port}` },
  webServer: {
    command: `uv run python e2e/fixture.py --port ${port} --workspace ${ws}`,
    url: `http://127.0.0.1:${port}/api/ping`,
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
})
