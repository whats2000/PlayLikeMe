import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

const slider = (page: Page) => page.locator('[data-region="timeline"] .tl-track')
const now = async (page: Page) => Number(await slider(page).getAttribute('aria-valuenow'))
const log = (page: Page) => page.locator('[data-region="log"]')
const LOAD = { timeout: 30_000 }

/** Run 1 with the event `start` fired on both `menu` steps (the replay itself fires none). */
async function withFired(page: Page): Promise<void> {
  await page.route('**/api/ui/run*', async (route) => {
    const res = await route.fetch()
    const j = await res.json()
    if (j.run) for (const s of j.run.steps) if (s.state === 'menu') s.fired = ['start']
    await route.fulfill({ response: res, json: j })
  })
}

async function openLog(page: Page, width = 1200): Promise<void> {
  await withFired(page)
  await openPanel(page, { width, theme: 'light', scenario: 'toy', run: 'toy-0001' })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', LOAD)
  await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
  await expect(log(page)).toBeVisible()
  await expect(log(page).getByRole('treeitem').first()).toBeVisible()
}

test.describe('event log', () => {
  test('filter: the count, F8 between matches, Esc clears', async ({ page }) => {
    await openLog(page)
    const input = log(page).getByRole('textbox')
    await expect(input).toBeFocused()
    // the rows in view of all rows, and the lines
    const count = log(page).getByTestId('log-count')
    await expect(count).toHaveText(/^\d+–\d+ \/ \d+ rows · \d+ lines$/)
    await input.fill('start')
    // while filtering, the matching lines of all lines too
    await expect(count).toHaveText(/\d+ \/ \d+ rows · \d+ \/ \d+ lines$/)
    // the timeline raises what matches and dims the rest
    await expect(page.locator('.tl-band[data-hit]').first()).toBeAttached()
    await expect(page.locator('.tl-band[data-dim]').first()).toBeAttached()
    // F8: the next matching step. From the end of the run, following it, it goes round to the first
    // and says nothing (the approved design's jumpMatch: no note while following, going forward)
    const toast = page.locator('.p-toast-message')
    const before = await now(page)
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).not.toBe(before)
    const first = await now(page)
    await expect(toast).toHaveCount(0)
    // Shift+F8 before the first goes round to the last, and says so
    await page.keyboard.press('Shift+F8')
    await expect.poll(() => now(page)).not.toBe(first)
    await expect(toast.filter({ hasText: 'Before the first matching step: back to the last' })).toHaveCount(1)
    // no longer following, F8 past the last goes round to the first, and says so
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).toBe(first)
    await expect(toast.filter({ hasText: 'Past the last matching step: back to the first (#0)' })).toHaveCount(1)
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).not.toBe(first)
    await page.keyboard.press('Shift+F8')
    await expect.poll(() => now(page)).toBe(first)
    // Esc clears the words
    await input.press('Escape')
    await expect(input).toHaveValue('')
    await expect(count).toHaveText(/rows · \d+ lines$/)
    await expect(page.locator('.tl-band[data-dim]')).toHaveCount(0)
    await expect(log(page)).toBeVisible()
  })

  test('a click on a row moves the timeline to its step; a timeline step lights its row', async ({ page }) => {
    await openLog(page)
    const row = log(page).locator('[role="treeitem"][data-step="1"]').first()
    await row.click()
    await expect.poll(() => now(page)).toBe(1)
    await expect(row).toHaveAttribute('aria-selected', 'true')
    // the timeline: → to step 2, whose row lights
    await slider(page).focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => now(page)).toBe(2)
    await expect(log(page).locator('[role="treeitem"][data-step="2"]').first()).toHaveClass(/evl-row--now/)
    // an event's row opens that event's rule in the inspector
    await log(page).locator('[role="treeitem"][data-step="3"]', { hasText: 'start' }).click()
    await expect.poll(() => now(page)).toBe(3)
    await expect(page.locator('[data-region="inspector"] .rules .ru.open .ru-name')).toHaveText('start')
  })

  test('sections: a header per state entered, warnings tinted with their bar', async ({ page }) => {
    await openLog(page)
    const tree = log(page).getByRole('tree')
    // an unknown screen is a warning row inside the section it came from, not a section of its own
    // (the approved design, ported in "word its sections and end as the approved design does")
    await expect(tree.locator('[aria-level="1"]')).toHaveCount(4)
    await expect(tree.locator('[aria-level="1"]').first()).toContainText('menu')
    const err = tree.locator('.evl-row--error').first()
    await expect(err).toBeVisible()
    // a thick bar on its left, in the error colour, over a tint
    const look = await err.evaluate((e) => {
      const m = getComputedStyle(e.querySelector('.evl-main')!)
      return { bar: m.borderLeftWidth, bg: getComputedStyle(e).backgroundColor }
    })
    expect(look.bar).toBe('2px')
    expect(look.bg).not.toBe('rgba(0, 0, 0, 0)')
    // the badge on the button counts the warnings and errors
    await expect(page.locator('[data-log-button] .badge')).toHaveText('2')
  })

  test('at 400 px the step column is hidden', async ({ page }) => {
    await openLog(page, 400)
    const row = log(page).getByRole('treeitem').first()
    await expect(row.locator('.evl-time')).toBeVisible()
    await expect(row.locator('.evl-step')).toBeHidden()
  })

  test('the filter, words and levels, is kept across a reload', async ({ page }) => {
    await openLog(page)
    await log(page).getByRole('textbox').fill('start')
    await log(page).getByRole('button', { name: /^Info/ }).click()
    await page.reload()
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', LOAD)
    const btn = page.locator('[data-log-button]')
    // closed, the button still says the timeline is filtered
    await expect(btn).toHaveClass(/filtered/)
    await btn.click()
    await expect(log(page).getByRole('textbox')).toHaveValue('start')
    await expect(log(page).getByRole('button', { name: /^Info/ })).toHaveAttribute('aria-pressed', 'false')
  })

  test('a click on a row with the inspector closed opens the inspector', async ({ page }) => {
    await openLog(page)
    await page.locator('.tb-insp').click()
    await expect(page.locator('.work')).toHaveClass(/closed/)
    await log(page).locator('[role="treeitem"][data-step="2"]').first().click()
    await expect(page.locator('.work')).not.toHaveClass(/closed/)
    await expect(page.locator('[data-region="inspector"] .ih')).toHaveClass(/flash/)
  })

  for (const [width, dock] of [[800, 'bottom'], [1200, 'right']] as const) {
    test(`opening the log at ${width} px shrinks the canvas and the inspector together (${dock})`, async ({ page }) => {
      await withFired(page)
      await openPanel(page, { width, theme: 'light', scenario: 'toy', run: 'toy-0001' })
      await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', LOAD)
      await expect(page.locator('.work')).toHaveAttribute('data-dock', dock)
      await page.waitForTimeout(400)
      const h = async () => {
        const c = (await page.locator('[data-region="canvas"]').boundingBox())!.height
        const i = (await page.locator('[data-region="inspector"]').boundingBox())!.height
        return { c, i }
      }
      const a = await h()
      await page.locator('[data-log-button]').click()
      await expect(log(page)).toBeVisible()
      await page.waitForTimeout(500)
      const b = await h()
      expect(b.c).toBeLessThan(a.c)
      expect(b.i).toBeLessThan(a.i)
      if (dock === 'bottom') expect(Math.abs(b.i / (b.c + b.i) - a.i / (a.c + a.i))).toBeLessThan(0.03)
    })
  }
})
