import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

const slider = (page: Page) => page.locator('[data-region="timeline"] [role="slider"]')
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
    // no count until filtering
    await expect(log(page).getByTestId('log-count')).toHaveCount(0)
    await input.fill('start')
    await expect(log(page).getByTestId('log-count')).toHaveText(/\d+ \/ \d+/)
    // the timeline raises what matches and dims the rest
    await expect(page.locator('.tl-band[data-hit]').first()).toBeAttached()
    await expect(page.locator('.tl-band[data-dim]').first()).toBeAttached()
    // F8: the next matching step (wrapping from the end of the run)
    const before = await now(page)
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).not.toBe(before)
    const first = await now(page)
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).not.toBe(first)
    await page.keyboard.press('Shift+F8')
    await expect.poll(() => now(page)).toBe(first)
    // Esc clears the words
    await input.press('Escape')
    await expect(input).toHaveValue('')
    await expect(log(page).getByTestId('log-count')).toHaveCount(0)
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
    await expect(log(page).locator('[role="treeitem"][data-step="2"]').first()).toHaveClass(/\bon\b/)
  })

  test('sections: a header per state entered, warnings tinted with their bar', async ({ page }) => {
    await openLog(page)
    const tree = log(page).getByRole('tree')
    await expect(tree.locator('[aria-level="1"]')).toHaveCount(5)
    await expect(tree.locator('[aria-level="1"]').first()).toContainText('menu')
    const err = tree.locator('.ll.err').first()
    await expect(err).toBeVisible()
    const bar = await err.locator('.m').evaluate((e) => getComputedStyle(e).boxShadow)
    expect(bar).toMatch(/inset/)
    // the badge on the button counts the warnings and errors
    await expect(page.locator('[data-log-button] .badge')).toHaveText('2')
  })

  test('at 400 px the step column is hidden', async ({ page }) => {
    await openLog(page, 400)
    const row = log(page).getByRole('treeitem').first()
    await expect(row.locator('.t')).toBeVisible()
    await expect(row.locator('.n')).toBeHidden()
  })
})
