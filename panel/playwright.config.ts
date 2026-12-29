import { defineConfig } from '@playwright/test'
import { BLOCKS, ENGINES, portOf, workspaceOf, WORKERS } from './e2e/engines'

const files = (names: string[]) => names.map((n) => `**/${n}.spec.ts`)

export default defineConfig({
  testDir: 'e2e',
  // the engines' workspaces are in there too, and change while the specs are looked for
  respectGitIgnore: true,
  // the pictures of every view at every width (`pnpm e2e:evidence`) are taken when a ticket ships
  grepInvert: /@evidence/,
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  workers: WORKERS,
  reporter: 'list',
  // An engine that has just started, or a busy computer, now and then needs more than the default 5 s
  // (30 s for a whole test). A wait ends as soon as what it waits for is there: only a failure takes longer.
  expect: { timeout: 15_000 },
  timeout: 60_000,
  projects: [
    ...Object.entries(BLOCKS).map(([name, specs]) => ({ name, testMatch: files(specs) })),
    { name: 'shell', testMatch: '**/*.spec.ts', testIgnore: files(Object.values(BLOCKS).flat()) },
  ],
  webServer: {
    command: `uv run python e2e/fixture.py --port ${ENGINES.map(portOf).join(',')} --workspace ${workspaceOf(0)}`,
    url: `http://127.0.0.1:${portOf(WORKERS - 1)}/api/ping`,
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
})
