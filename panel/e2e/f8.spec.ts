import type { Page } from '@playwright/test'
import { expect, open, slider, test } from './checklist-kit'

// plm2-timeline: with the event log's filter on, F8 / Shift+F8 go to the next / previous matching
// step from anywhere but a text field, a menu or a dialog that has the focus: also while a box
// that floats beside the work (the agent's composer holding words) is open and the keyboard is
// on the canvas, the timeline, the inspector or the page.
test.describe('F8 with the log filter on', () => {
  const log = (page: Page) => page.locator('[data-region="log"]')
  const now = async (page: Page) => Number(await slider(page).getAttribute('aria-valuenow'))

  async function filtered(page: Page) {
    await page.route('**/api/ui/run*', async (route) => {
      const res = await route.fetch()
      const j = await res.json()
      if (j.run) for (const s of j.run.steps) if (s.state === 'menu') s.fired = ['start']
      await route.fulfill({ response: res, json: j })
    })
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', { timeout: 30_000 })
    await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
    await expect(log(page).getByRole('treeitem').first()).toBeVisible()
    await log(page).getByRole('textbox').fill('menu')
    await expect(page.locator('.tl-band[data-hit]').first()).toBeAttached()
  }

  const WHERE = {
    'the canvas': (page: Page) => page.locator('.gc-cv').focus(),
    'the timeline': (page: Page) => slider(page).focus(),
    'the inspector': async (page: Page) => {
      await page.locator('.ih-t').click()
    },
  }
  for (const [name, put] of Object.entries(WHERE))
    test(`F8 and Shift+F8 go between the matches from ${name}, with the agent's composer open and holding words`, async ({ page }) => {
      await filtered(page)
      // the composer stays open on a click outside while it holds words
      await page.locator('[data-agent]').click()
      await page.keyboard.type('some words')
      await expect(page.locator('.ag')).toBeVisible()
      await put(page)
      await expect(page.locator('.ag')).toBeVisible()
      const before = await now(page)
      await page.keyboard.press('F8')
      await expect.poll(() => now(page)).not.toBe(before)
      const at = await now(page)
      await page.keyboard.press('Shift+F8')
      await expect.poll(() => now(page)).not.toBe(at)
    })

  test('F8 stays with the composer while the keyboard is in it', async ({ page }) => {
    await filtered(page)
    await page.locator('[data-agent]').click()
    await page.keyboard.type('some words')
    const before = await now(page)
    await page.keyboard.press('F8')
    await page.waitForTimeout(300)
    expect(await now(page)).toBe(before)
  })
})

// The filter may be a level switch alone (the words box empty): that is a filter too.
test.describe('F8 with only a level switched off', () => {
  const log = (page: Page) => page.locator('[data-region="log"]')
  const now = async (page: Page) => Number(await slider(page).getAttribute('aria-valuenow'))

  async function opened(page: Page) {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', { timeout: 30_000 })
    await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
    await expect(log(page).getByRole('treeitem').first()).toBeVisible()
    await expect(log(page).getByRole('textbox')).toHaveValue('')
  }

  for (const [name, off] of [
    ['warnings hidden', ['warn']],
    ['info hidden', ['info']],
  ] as const)
    for (const from of ['the canvas', 'the filter box', 'the timeline'] as const)
      test(`${name}: F8 and Shift+F8 go between the steps that still have a line, from ${from}`, async ({ page }) => {
        await opened(page)
        for (const l of off) await log(page).locator(`.evf-level--${l}`).click()
        await expect(page.locator('.tl-band[data-hit]').first()).toBeAttached()
        if (from === 'the canvas') await page.locator('.gc-cv').focus()
        else if (from === 'the timeline') await slider(page).focus()
        else await log(page).getByRole('textbox').focus()
        for (let k = 0; k < 4; k++) {
          const before = await now(page)
          await page.keyboard.press('F8')
          await expect.poll(() => now(page), `F8 #${k + 1} from ${before}`).not.toBe(before)
        }
        const at = await now(page)
        await page.keyboard.press('Shift+F8')
        await expect.poll(() => now(page)).not.toBe(at)
      })

  // the toy run has one warning step (the unknown screen it paused on): F8 goes to it, then says it is the only one
  test('only warnings kept: F8 goes to the one step with a warning, then says it is the only one', async ({ page }) => {
    await opened(page)
    for (const l of ['error', 'info']) await log(page).locator(`.evf-level--${l}`).click()
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).toBe(4)
    await page.keyboard.press('F8')
    await expect(page.locator('.p-toast-message', { hasText: 'Only this step matches' })).toHaveCount(1)
    expect(await now(page)).toBe(4)
  })
})
