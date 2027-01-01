import type { Locator, Page } from '@playwright/test'
import { allowFailedLoad, atRest, BASE, expect, expectNoSidewaysScroll, openPanel, place, test, token } from './helpers'

// Other run settings, the start box's last line, on the fixture engine (which keeps what is set in its
// own workspace). The tab list is answered here with one tab, so 開始 stands as it does for a start; the
// runs endpoint too, so a press on it is counted and no run exists.

const play = (p: Page) => p.locator('[data-region="titlebar"] .rc [data-a="start"]')
const pop = (p: Page) => p.locator('.rsp')
const go = (p: Page) => pop(p).locator('[data-a="go"]')
const head = (p: Page) => pop(p).locator('[data-a="more"]')
const row = (p: Page, x: string) => pop(p).locator(`[data-setting="${x}"]`)
const number = (p: Page, x: string) => row(p, x).locator('.un input')
const URL = `${BASE}/api/scenarios/toy/run-settings`
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
type Settings = Record<'resume_after_idle_ms' | 'frame_stall_ms' | 'unknown_grace_ms', number>
const kept = async (p: Page) => (await (await p.request.get(URL, auth())).json()) as Settings & { default: Settings }
const forget = (p: Page) => p.request.put(URL, { ...auth(), data: { resume_after_idle_ms: null, frame_stall_ms: null, unknown_grace_ms: null } })

async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light', height?: number): Promise<{ starts: number }> {
  const sim = { starts: 0 }
  await page.route('**/api/targets', (r) => r.fulfill({ json: [{ id: 'T1', title: 'Toy game', url: 'https://example.test/game', type: 'page' }] }))
  await page.route('**/api/runs', (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    sim.starts++
    return r.fulfill({ status: 500, json: { error: 'e2e: no run is started here' } })
  })
  allowFailedLoad(page, /\/api\/runs$/)
  await openPanel(page, { width, theme, scenario: 'toy' })
  if (height) await page.setViewportSize({ width, height })
  await expect(play(page)).toBeEnabled()
  await play(page).click()
  await expect(go(page)).toBeEnabled()
  await expect(head(page)).toBeEnabled()
  await atRest(pop(page))
  return sim
}
const inside = async (page: Page, l: Locator) => {
  const b = await place(l)
  const h = page.viewportSize()!.height
  return b.y >= 0 && b.y + b.height <= h
}

test.beforeEach(({ page }) => forget(page).then(() => {}))
test.afterEach(({ page }) => forget(page).then(() => {}))

for (const theme of ['light', 'dark'] as const) {
  for (const width of [400, 600, 750, 1200]) {
    test(`unfolding it moves neither the mode nor 開始, and nothing is cut (${width} px, ${theme})`, async ({ page }) => {
      await open(page, width, theme)
      const before = [await place(pop(page).locator('.rsp-seg')), await place(go(page))]
      await head(page).click()
      await expect(head(page)).toHaveAttribute('aria-expanded', 'true')
      await atRest(number(page, 'grace'))
      expect([await place(pop(page).locator('.rsp-seg')), await place(go(page))]).toEqual(before)
      expect(await inside(page, pop(page))).toBe(true)
      await expectNoSidewaysScroll(page)
      const cut = await pop(page).locator('.rsm-l').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent))
      expect(cut).toEqual([])
      // one left and one right edge with the rest of the box
      const [box, line, last] = [await place(go(page)), await place(head(page)), await place(row(page, 'grace').locator('.un'))]
      expect(Math.abs(last.x + last.width - (box.x + box.width))).toBeLessThanOrEqual(1)
      expect(Math.abs(line.x + line.width - (box.x + box.width))).toBeLessThanOrEqual(1)
      // folded again, the box is as it was
      await head(page).click()
      await expect(pop(page).locator('.rsm-all')).toHaveCSS('height', '0px')
      await atRest(pop(page))
      expect([await place(pop(page).locator('.rsp-seg')), await place(go(page))]).toEqual(before)
    })
  }
}

test('Tab goes from the mode to 開始, and only then to it', async ({ page }) => {
  await open(page, 750)
  await pop(page).locator('[data-mode="observe"]').focus()
  await page.keyboard.press('Tab')
  await expect(go(page)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(head(page)).toBeFocused()
})

test('a change is kept by the engine, counted while folded, and gone back from', async ({ page }) => {
  await open(page, 750)
  await expect(pop(page).locator('[data-more-changed]')).toHaveCount(0)
  await head(page).click()
  await number(page, 'stall').fill('20')
  await page.keyboard.press('Enter')
  await expect(row(page, 'stall').locator('[data-note="saved"]')).toBeVisible()
  await row(page, 'pause').locator('[data-a="setting-on"]').click()
  await expect(row(page, 'pause').locator('.rsm-fold')).toHaveCSS('height', '0px')
  await expect.poll(async () => { const k = await kept(page); return [k.resume_after_idle_ms, k.frame_stall_ms] }).toEqual([0, 20000])
  await head(page).click()
  await expect(pop(page).locator('[data-more-changed]')).toHaveText('2 changed')
  // opened again it is folded, and says it still
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  await play(page).click()
  await expect(pop(page).locator('[data-more-changed]')).toHaveText('2 changed')
  await expect(head(page)).toHaveAttribute('aria-expanded', 'false')
  await head(page).click()
  await row(page, 'stall').locator('[data-a="setting-reset"]').click()
  await expect(row(page, 'stall').locator('[data-a="setting-reset"]')).toHaveCount(0)
  await expect.poll(async () => { const k = await kept(page); return k.frame_stall_ms === k.default.frame_stall_ms }).toBe(true)
})

test('Esc in a field puts the value back and keeps the box; the next closes it', async ({ page }) => {
  await open(page, 750)
  await head(page).click()
  const own = await number(page, 'grace').inputValue()
  await number(page, 'grace').fill('44')
  await page.keyboard.press('Escape')
  await expect(number(page, 'grace')).toHaveValue(own)
  await expect(pop(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  expect((await kept(page)).unknown_grace_ms).toBe((await kept(page)).default.unknown_grace_ms)
})

test('typed and not yet saved, a start keeps it first', async ({ page }) => {
  const sim = await open(page, 750)
  await head(page).click()
  await number(page, 'grace').fill('12')
  await go(page).click()
  await expect.poll(() => sim.starts).toBe(1)
  expect((await kept(page)).unknown_grace_ms).toBe(12000)
})

test('not kept: said in the box, unfolded, and nothing starts', async ({ page }) => {
  const sim = await open(page, 750)
  await page.route('**/run-settings', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 400, json: { error: 'no', code: 'bad_run_setting' } }) : r.fallback()))
  allowFailedLoad(page, /run-settings$/)
  await head(page).click()
  const own = await number(page, 'grace').inputValue()
  await number(page, 'grace').fill('12')
  await page.keyboard.press('Control+Enter')
  await expect(pop(page).locator('.rsp-errw.on .rsp-err')).toHaveText('Could not save: no')
  await expect(number(page, 'grace')).toHaveValue(own)
  await expect(head(page)).toHaveAttribute('aria-expanded', 'true')
  expect(sim.starts).toBe(0)
})

test('a low window: the rows scroll inside the box, and the mode and 開始 stay in view', async ({ page }) => {
  await open(page, 600, 'light', 420)
  const before = await place(go(page))
  await head(page).click()
  await expect(row(page, 'pause').locator('.un')).toBeVisible()
  await atRest(pop(page))
  const fold = pop(page).locator('.rsm-all > .rsm-in')
  expect(await fold.evaluate((e) => e.scrollHeight > e.clientHeight + 1)).toBe(true)
  expect(await pop(page).evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true)
  expect(await inside(page, pop(page))).toBe(true)
  await fold.evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await expect(number(page, 'grace')).toBeInViewport({ ratio: 1 })
  expect(await place(go(page))).toEqual(before)
  await expect(pop(page).locator('.rsp-seg')).toBeInViewport({ ratio: 1 })
})

test('folding and unfolding goes frame by frame, one way', async ({ page }) => {
  await open(page, 750)
  for (const way of [1, -1]) {
    const heights = await pop(page).evaluate(async (box) => {
      const out: number[] = []
      box.querySelector<HTMLElement>('[data-a="more"]')!.click()
      const t0 = performance.now()
      while (performance.now() - t0 < 500) {
        await new Promise(requestAnimationFrame)
        out.push(box.getBoundingClientRect().height)
      }
      return out
    })
    const steps = heights.slice(1).map((h, i) => (h - heights[i]) * way)
    expect(Math.min(...steps)).toBeGreaterThan(-0.6) // never back the other way
    expect(new Set(heights.map(Math.round)).size).toBeGreaterThan(3) // and never in one jump
  }
})
