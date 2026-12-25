import type { Page } from '@playwright/test'
import { allowFailedLoad, BASE, expect, expectNoSidewaysScroll, openPanel, test, token } from './helpers'

// Run start against the fixture daemon, which has no debug Chrome (its --chrome-port 59997 has none):
// /api/targets answers 503, so the popover says so in one line and offers to open Chrome (which
// helpers.ts answers for the daemon: no e2e starts a real Chrome), and nothing can start. This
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
  allowFailedLoad(page, /\/api\/(targets|launch)$/)
})

for (const theme of ['light', 'dark'] as const) {
  for (const width of [400, 1200]) {
    test(`no debug tab: ▶ opens the box with one plain line, page / size / port and 啟動 Chrome; nothing starts (${width} px, ${theme})`, async ({ page }) => {
      const before = await toyRun(page)
      const posts: string[] = []
      const launches: string[] = []
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname
        if (r.method() === 'POST' && /\/api\/runs(\/|$)/.test(path)) posts.push(r.url())
        if (r.method() === 'POST' && path === '/api/launch') launches.push(r.postData() ?? '')
      })
      await openPanel(page, { width, theme, scenario: 'toy' })
      await expect(play(page)).toBeEnabled()
      await play(page).click()
      await expect(pop(page)).toBeVisible()
      await expect(pop(page).locator('[data-empty]')).toHaveText('No debug Chrome on port 59997')
      await expect(pop(page)).not.toContainText(/remote-debugging|playlikeme chrome/i)
      // the header ⟳ is hidden where no tab is found; the one by Port stays
      await expect(pop(page).locator('[data-a="refresh"]')).toBeHidden()
      await expect(pop(page).locator('[data-a="port-find"]')).toBeVisible()
      await expect(pop(page).locator('[data-plan="page"] input')).toHaveAttribute('placeholder', 'Blank tab')
      await expect(pop(page).locator('[data-plan="window"] input')).toHaveValue('640 × 360')
      await expect(go(page)).toHaveText('Open Chrome')
      await expect(go(page)).toBeEnabled()
      // the keyboard is inside: on the first mode, as no tab can take it
      await expect(pop(page).locator('[data-mode="observe"]')).toBeFocused()
      await pop(page).locator('[data-mode="safe"]').click()
      await expect(pop(page).locator('[data-mode="safe"]')).toHaveAttribute('aria-checked', 'true')
      // the box's start key opens Chrome (answered with "no Chrome" here), and says so above the button
      await page.keyboard.press('Control+Enter')
      await expect(pop(page).locator('.rsp-errw.on .rsp-err')).toHaveText('Chrome is not installed on this computer')
      await expect(go(page)).toBeFocused()
      expect(launches).toEqual([JSON.stringify({ scenario: 'toy', port: 59997 })])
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
