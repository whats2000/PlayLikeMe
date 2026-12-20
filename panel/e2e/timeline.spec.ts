import type { Page } from '@playwright/test'
import { parseUiRun } from '../src/api/parse'
import { expect, openPanel, test } from './helpers'

const slider = (page: Page) => page.locator('[data-region="timeline"] .tl-track')
const now = async (page: Page) => Number(await slider(page).getAttribute('aria-valuenow'))
// The daemon answers /api/ui/run one at a time (about 0.3 s each for the toy run) and every
// page of the suite asks for one, so the first load can queue behind the other workers'.
const LOAD = { timeout: 30_000 }

test.describe('timeline on run 1', () => {
  test.beforeEach(async ({ page }) => {
    await openPanel(page, { width: 1200, theme: 'light', scenario: 'toy', run: 'toy-0001' })
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', LOAD)
  })

  test('clicking at 50% selects a step within one of the middle', async ({ page }) => {
    const box = (await slider(page).boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect.poll(() => now(page)).not.toBe(7)
    expect(Math.abs((await now(page)) - 7 / 2)).toBeLessThanOrEqual(1)
  })

  test('→ raises the index by one', async ({ page }) => {
    const box = (await slider(page).boundingBox())!
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height / 2)
    const before = await now(page)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => now(page)).toBe(before + 1)
  })

  test('the incident tick is visible', async ({ page }) => {
    await expect(page.locator('.tl-tick')).toHaveCount(1)
    await expect(page.locator('.tl-tick')).toBeVisible()
  })

  test('the incident\'s line sits on the band, a press beside it goes to its step, and the cursor is then at its middle', async ({ page }) => {
    const middle = async (q: string) => {
      const b = (await page.locator(q).boundingBox())!
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    const tick = await middle('.tl-tick')
    const track = await middle('[data-region="timeline"] .tl-track')
    expect(Math.abs(tick.y - track.y)).toBeLessThan(1)
    // beside the line, at its warning mark
    await page.mouse.click(tick.x - 4, tick.y - 10)
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    await expect.poll(async () => Math.abs((await middle('.tl-cur')).x - tick.x)).toBeLessThan(1)
  })

  test('with a log filter the tip has its funnel on the same line as the words', async ({ page }) => {
    await page.locator('[data-log-button]').first().click()
    await page.locator('.evf input').first().fill('menu')
    const b = (await slider(page).boundingBox())!
    for (const [f, kept] of [[0.05, 'true'], [0.4, 'false']] as const) {
      await page.mouse.move(b.x + b.width * f, b.y + b.height / 2)
      const icon = page.locator('.tl-tip .tl-match')
      await expect(icon).toHaveAttribute('data-match', kept)
      const i = (await icon.boundingBox())!
      const w = (await page.locator('.tl-tip span').boundingBox())!
      expect(i.x + i.width).toBeLessThanOrEqual(w.x)
      expect(Math.abs(i.y + i.height / 2 - (w.y + w.height / 2))).toBeLessThan(3)
    }
  })

  test('hovering shows the step', async ({ page }) => {
    const box = (await slider(page).boundingBox())!
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
    await expect(page.locator('.tl-tip')).toBeVisible()
    await expect(page.locator('.tl-tip')).toContainText('#')
  })
})

test('no frame is requested for a cleared or no-frame step', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/frames/')) asked.push(decodeURIComponent(path.slice('/frames/'.length)))
  })
  await openPanel(page, { width: 1200, theme: 'light', scenario: 'toy', run: 'toy-0002' })
  const run = parseUiRun(
    await page.evaluate(async () =>
      (await fetch('/api/ui/run?scenario=toy&run=toy-0002', { credentials: 'same-origin' })).json()),
  ).run!
  // the fixture ages run 2 so it shows all three frame states
  expect(run.frame_ranges).toEqual([[0, 0, null], [1, 1, false], [2, run.steps.length - 1, true]])
  await expect(slider(page)).toHaveAttribute('aria-valuemax', String(run.steps.length - 1), LOAD)
  for (const kind of ['none', 'cleared', 'kept'])
    await expect(page.locator(`.tl-band[data-frame="${kind}"]`).first()).toBeVisible()

  // walk every step, the thin and hollow ones included
  await slider(page).focus()
  await page.keyboard.press('Home')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '0')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /no frame$/)
  await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', /cleared$/)
  for (let i = 2; i < run.steps.length; i++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(run.steps.length - 1))

  const forbidden = new Set<string>()
  for (const [first, last, kept] of run.frame_ranges)
    if (kept !== true) for (let i = first; i <= last; i++) if (run.steps[i].frame) forbidden.add(run.steps[i].frame!)
  expect(forbidden.size).toBeGreaterThan(0)
  await page.waitForTimeout(300)
  expect(asked.filter((ref) => forbidden.has(ref))).toEqual([])
})
