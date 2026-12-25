import type { Page } from '@playwright/test'
import { cv, expect, isOpen, open, settle, slider, test, title } from './checklist-kit'

// The panel runs in VS Code's built-in browser, which marks the keys VS Code binds (Esc, F8)
// handled from outside the page before the panel's window handlers see them. The panel must still
// answer them. Stand-in for VS Code: a window listener added before the page's code that marks
// them with the browser's own preventDefault, which the page never sees being called.
async function likeVsCode(page: Page) {
  await page.addInitScript(() => {
    const mark = Event.prototype.preventDefault
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'F8') mark.call(e)
    })
  })
}

const now = async (page: Page) => Number(await slider(page).getAttribute('aria-valuenow'))

test.describe("in VS Code's built-in browser", () => {
  test('Esc closes the inspector from its frame, and clears a selection then closes from the canvas', async ({ page }) => {
    await likeVsCode(page)
    await open(page, 1200, 'light', { run: 'toy-0001' })
    const pick = async () => {
      const p = await title(page, 's:menu')
      await page.mouse.click(p.x, p.y)
      await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
      await settle(page)
    }
    await pick()
    await page.locator('.fv').first().click()
    await page.keyboard.press('Escape')
    await expect.poll(() => isOpen(page)).toBe(false)

    await pick()
    await expect.poll(() => isOpen(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => cv(page).selected()).toEqual([])
    await page.keyboard.press('Escape')
    await expect.poll(() => isOpen(page)).toBe(false)
  })

  test('F8 and Shift+F8 go between the matches of the log filter', async ({ page }) => {
    await likeVsCode(page)
    await page.route('**/api/ui/run*', async (route) => {
      const res = await route.fetch()
      const j = await res.json()
      if (j.run) for (const s of j.run.steps) if (s.state === 'menu') s.fired = ['start']
      await route.fulfill({ response: res, json: j })
    })
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', { timeout: 30_000 })
    const log = page.locator('[data-region="log"]')
    await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
    await expect(log.getByRole('treeitem').first()).toBeVisible()
    await log.getByRole('textbox').fill('menu')
    await expect(page.locator('.tl-band[data-hit]').first()).toBeAttached()
    await slider(page).focus()
    const before = await now(page)
    await page.keyboard.press('F8')
    await expect.poll(() => now(page)).not.toBe(before)
    const at = await now(page)
    await page.keyboard.press('Shift+F8')
    await expect.poll(() => now(page)).not.toBe(at)
  })
})
