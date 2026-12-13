import { expect, type Page } from '@playwright/test'

export const PORT = 47690
export const BASE = `http://127.0.0.1:${PORT}`

export interface OpenOptions {
  width: number
  theme: 'light' | 'dark'
  scenario?: string
  run?: string
}

export function token(): string {
  const t = process.env.PLM_TOKEN
  if (!t) throw new Error('PLM_TOKEN is not set: global-setup did not run')
  return t
}

/** Fail the test on any console error or uncaught page error. */
export function guards(page: Page): void {
  page.on('console', (msg) => {
    if (msg.type() === 'error') throw new Error(`console error: ${msg.text()}`)
  })
  page.on('pageerror', (err) => {
    throw new Error(`page error: ${err.message}`)
  })
}

/** Open the panel at a viewport width (height 800) and colour scheme. The
 * `?token=` hand-off sets the session cookie. */
export async function openPanel(page: Page, opts: OpenOptions): Promise<void> {
  await page.setViewportSize({ width: opts.width, height: 800 })
  await page.emulateMedia({ colorScheme: opts.theme })
  const query = new URLSearchParams({ token: token() })
  if (opts.scenario) query.set('scenario', opts.scenario)
  if (opts.run) query.set('run', opts.run)
  await page.goto(`${BASE}/?${query}`)
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
}
