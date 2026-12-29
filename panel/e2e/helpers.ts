import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { mine, portOf } from './engines'

/** this worker's own engine (engines.ts) */
export const PORT = portOf(mine())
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
  const t = process.env.PLM_TOKENS?.split(',')[mine()]
  if (!t) throw new Error('PLM_TOKENS is not set: global-setup did not run')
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

/** Pages whose daemon is ending right now. */
const daemonEnding = new WeakSet<Page>()
/** From here until the returned function is called, the daemon is ending: a request it has not
 * answered when its time to close runs out is cut, which the browser logs as a 500. */
export function allowCutRequests(page: Page): () => void {
  daemonEnding.add(page)
  return () => void daemonEnding.delete(page)
}

/** Record every console error and uncaught page error on `page`. */
export function guards(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    if (daemonGoesAway.has(page) && msg.text().includes('ERR_CONNECTION_REFUSED')) return
    if (daemonEnding.has(page) && msg.text().includes('status of 500')) return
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

/** `l` stands still: nothing in it moves (a pulse that never ends is not counted) and its box has been
 * the same for 300 ms and 12 frames. No animation at one moment is not enough: a box that moves in two
 * goes has none between them, and on a slow machine that lasts. */
export async function atRest(l: Locator): Promise<void> {
  await l.evaluate(async (e) => {
    const at = () => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join() }
    const moves = () => e.getAnimations({ subtree: true }).some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
    const end = performance.now() + 10_000
    let was = at()
    let since = performance.now()
    let frames = 0
    while (performance.now() < end) {
      await new Promise((r) => requestAnimationFrame(r))
      const now = at()
      if (moves() || now !== was) {
        was = now
        since = performance.now()
        frames = 0
      } else if (++frames >= 12 && performance.now() - since >= 300) return
    }
    throw new Error('still moving after 10 s')
  })
}

/** Where `l` is, on screen and at rest: read this, not `boundingBox()`, before pointing at a place. A box
 * read at once may be of a thing still on its way, or one that is scrolled under something else a moment
 * later, and the press then lands beside it. */
export async function place(l: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  for (;;) {
    await atRest(l)
    const was = JSON.stringify(await l.boundingBox())
    await l.scrollIntoViewIfNeeded()
    const now = await l.boundingBox()
    if (now && JSON.stringify(now) === was) return now
  }
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
}
