import { expect, test as base, type Page } from '@playwright/test'

export const PORT = 47690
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

/** Record every console error and uncaught page error on `page`. */
export function guards(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console error: ${msg.text()}`)
  })
  page.on('pageerror', (err) => errors.push(`page error: ${err.message}`))
  return errors
}

/** `test` with the guard on every page: the test fails if any console error or
 * page error was recorded, checked after the page has settled. */
export const test = base.extend<{ pageGuard: void }>({
  pageGuard: [
    async ({ page }, use) => {
      const errors = guards(page)
      await use()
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
