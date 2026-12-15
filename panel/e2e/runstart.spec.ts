import type { Page } from '@playwright/test'
import { allowFailedLoad, BASE, expect, expectNoSidewaysScroll, openPanel, test, token } from './helpers'

// Run start against the fixture daemon, which has no debug Chrome (its --chrome-port 59997 has none):
// /api/targets answers 503, so the popover explains how to open one and nothing can start. This
// spec never starts a run; it checks that none started.

const bar = (p: Page) => p.locator('[data-region="titlebar"]')
const play = (p: Page) => bar(p).locator('.rc [data-a="start"]')
const pop = (p: Page) => p.locator('.rsp')
const go = (p: Page) => pop(p).locator('[data-a="go"]')
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
async function toyRun(p: Page): Promise<{ run: string | null; run_status: string | null }> {
  const all = (await (await p.request.get(`${BASE}/api/status`, auth())).json()) as { id: string; run: string | null; run_status: string | null }[]
  return all.find((s) => s.id === 'toy')!
}

test.beforeEach(async ({ page, request }) => {
  const r = await request.get(`${BASE}/api/targets`, auth())
  expect(r.status()).toBe(503)
  allowFailedLoad(page, /\/api\/targets$/)
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [400, 1200]) {
    test(`no debug tab: ▶ opens the popover with the how-to and ⟳, start stays disabled, nothing starts (${width} px, ${theme})`, async ({ page }) => {
      const before = await toyRun(page)
      const posts: string[] = []
      page.on('request', (r) => {
        if (r.method() === 'POST' && /\/api\/runs(\/|$)/.test(new URL(r.url()).pathname)) posts.push(r.url())
      })
      await openPanel(page, { width, theme, scenario: 'toy' })
      await expect(play(page)).toBeEnabled()
      await play(page).click()
      await expect(pop(page)).toBeVisible()
      await expect(pop(page).locator('[data-empty]')).toContainText('--remote-debugging-port')
      await expect(pop(page).locator('[data-a="refresh"]')).toBeVisible()
      await expect(go(page)).toBeDisabled()
      // the keyboard is inside: on the first mode, as no tab can take it
      await expect(pop(page).locator('[data-mode="observe"]')).toBeFocused()
      // a mode alone cannot start without a tab
      await pop(page).locator('[data-mode="safe"]').click()
      await expect(pop(page).locator('[data-mode="safe"]')).toHaveAttribute('aria-checked', 'true')
      await expect(go(page)).toBeDisabled()
      await page.keyboard.press('Control+Enter')
      // ⟳ asks again and still finds none
      await pop(page).locator('[data-a="refresh"]').click()
      await expect(pop(page).locator('[data-empty]')).toBeVisible()
      await expect(go(page)).toBeDisabled()
      await expectNoSidewaysScroll(page)
      const box = await pop(page).boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(width)

      // Tab stays inside
      for (let k = 0; k < 8; k++) {
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => !!document.activeElement?.closest('.rsp'))).toBe(true)
      }
      // Esc closes it and hands the keyboard back to ▶
      await page.keyboard.press('Escape')
      await expect(pop(page)).toHaveCount(0)
      await expect(play(page)).toBeFocused()

      expect(posts).toEqual([])
      expect(await toyRun(page)).toEqual(before)
    })
  }
}

test('a click outside closes it; reopened, live falls back to observe as nothing started', async ({ page }) => {
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  await play(page).click()
  await expect(pop(page)).toBeVisible()
  await pop(page).locator('[data-mode="live"]').click()
  await expect(pop(page).locator('.rsp-note.bad')).toBeVisible()
  await page.locator('[data-region="canvas"]').click({ position: { x: 40, y: 40 } })
  await expect(pop(page)).toHaveCount(0)
  await play(page).click()
  await expect(pop(page)).toBeVisible()
  // live is cleared on close and nothing was remembered: back to observe, which sends no input
  await expect(pop(page).locator('[data-mode][aria-checked="true"]')).toHaveAttribute('data-mode', 'observe')
})

test('the run picker lists the runs newest first and picking one loads it', async ({ page }) => {
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  const picker = bar(page).locator('button.scn')
  await expect(picker).toContainText('toy #')
  const viewed = (await picker.innerText()).trim()
  await picker.click()
  const rows = page.locator('.rpk [data-run]')
  await expect(rows.first()).toBeVisible()
  const ids = await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.run!))
  expect(ids.length).toBeGreaterThanOrEqual(2)
  expect([...ids].sort().reverse()).toEqual(ids)
  const other = page.locator('.rpk [data-run]:not([aria-current="true"])').first()
  const otherId = (await other.getAttribute('data-run'))!
  await other.click()
  await expect(page.locator('.rpk')).toHaveCount(0)
  await expect(picker).not.toHaveText(viewed)
  await expect(picker).toContainText(otherId.replace(/^toy-/, '#'))
})
