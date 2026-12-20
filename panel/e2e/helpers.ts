import { expect, test as base, type Page } from '@playwright/test'

/** PLM_E2E_PORT: a second run beside another in one checkout (see playwright.config.ts) */
export const PORT = Number(process.env.PLM_E2E_PORT ?? 47690)
export const BASE = `http://127.0.0.1:${PORT}`

export interface OpenOptions {
  width: number
  theme: 'light' | 'dark'
  scenario?: string
  run?: string
  /** expose the `window.__plm` test hooks */
  e2e?: boolean
}

export function token(): string {
  const t = process.env.PLM_TOKEN
  if (!t) throw new Error('PLM_TOKEN is not set: global-setup did not run')
  return t
}

/** Answers a test expects to fail (the browser logs every failed load as a console error). */
const expectedFailures = new WeakMap<Page, RegExp[]>()
/** The guard lets a failed load of a URL matching `url` pass on `page`: an answer the test
 * expects, such as /api/targets' 503 with no debug Chrome. Any other console error still fails. */
export function allowFailedLoad(page: Page, url: RegExp): void {
  expectedFailures.set(page, [...(expectedFailures.get(page) ?? []), url])
}

/** Pages whose daemon is meant to go away for a while (a restart). */
const daemonGoesAway = new WeakSet<Page>()
/** The test stops the daemon on purpose: while it is down the browser logs every refused socket and
 * request as a console error, and those (and only those) pass on `page`. */
export function allowRefusedConnections(page: Page): void {
  daemonGoesAway.add(page)
}

/** Record every console error and uncaught page error on `page`. */
export function guards(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    if (daemonGoesAway.has(page) && msg.text().includes('ERR_CONNECTION_REFUSED')) return
    const at = msg.location().url
    if (msg.text().startsWith('Failed to load resource') && (expectedFailures.get(page) ?? []).some((re) => re.test(at))) return
    errors.push(`console error: ${msg.text()}`)
  })
  page.on('pageerror', (err) => errors.push(`page error: ${err.message}`))
  return errors
}

/** `test` with the guard on every page: the test fails if any console error or
 * page error was recorded, checked after the page has settled. */
export const test = base.extend<{ pageGuard: void; noRealLaunch: void }>({
  // No e2e ever starts a real Chrome: the daemon's /api/launch is answered here unless a test
  // answers it itself (a route set later wins)
  noRealLaunch: [
    async ({ page }, use) => {
      // nor opens a folder on the screen of the computer it runs on
      await page.route('**/api/scenarios/open', (route) => route.fulfill({ json: { ok: true } }))
      await page.route('**/api/launch', (route) =>
        route.fulfill({ status: 503, json: { error: 'e2e: no Chrome is ever started here', code: 'no_chrome' } }),
      )
      await use()
    },
    { auto: true },
  ],
  pageGuard: [
    async ({ page }, use) => {
      const errors = guards(page)
      await use()
      // a route a test set (a rewritten /api/ui/run, say) may still be answering a late request as the
      // test ends; it is dropped here, or its "Test ended" error stops the worker's next tests
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.waitForLoadState('load')
      await page.waitForTimeout(100) // let a late error reach the listeners
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** Open the panel at a viewport width (height 800) and colour scheme. The
 * `?token=` hand-off sets the session cookie. */
export async function openPanel(page: Page, opts: OpenOptions): Promise<void> {
  await page.setViewportSize({ width: opts.width, height: 800 })
  await page.emulateMedia({ colorScheme: opts.theme })
  const query = new URLSearchParams({ token: token() })
  if (opts.scenario) query.set('scenario', opts.scenario)
  if (opts.run) query.set('run', opts.run)
  if (opts.e2e) query.set('e2e', '1')
  await page.goto(`${BASE}/?${query}`)
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
}
