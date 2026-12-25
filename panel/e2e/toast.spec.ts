import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

interface Hook {
  nodeRect(key: string): { x: number; y: number; width: number; height: number } | null
  busy(): boolean
}
type W = { __plm: { canvas: Hook } }

async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await page.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
}

for (const theme of ['light', 'dark'] as const)
  test(`400 px ${theme}: a toast's action is an outlined button and its × dismisses it at once`, async ({ page }) => {
    await open(page, 400, theme)
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Reset layout' }).click()
    const toast = page.locator('.p-toast-message')
    await expect(toast).toContainText('Layout reset')
    // the action reads as a button: an outline all round, not a coloured word
    const undo = toast.getByRole('button', { name: 'Undo' })
    const border = await undo.evaluate((b) => {
      const s = getComputedStyle(b)
      return { style: s.borderTopStyle, w: parseFloat(s.borderTopWidth), wl: parseFloat(s.borderLeftWidth) }
    })
    expect(border.style).toBe('solid')
    expect(border.w).toBeGreaterThanOrEqual(1)
    expect(border.wl).toBeGreaterThanOrEqual(1)
    // × closes it straight away, without undoing anything
    const x = toast.getByRole('button', { name: 'Close' })
    await expect(x).toBeVisible()
    // the × is a button of the same kind, outlined beside the action (the board's toast)
    expect(await x.evaluate((b) => getComputedStyle(b).borderTopStyle)).toBe('solid')
    await x.click()
    await expect(toast).toBeHidden({ timeout: 500 })
  })

test('a toast with nothing to act on leaves by itself after about 6 s (the panel\'s one stack)', async ({ page }) => {
  await open(page, 1400)
  const r = (await page.evaluate(() => (window as unknown as W).__plm.canvas.nodeRect('s:menu')))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await page.keyboard.press('Delete')
  const toast = page.locator('.p-toast-message')
  await expect(toast).toContainText('view only')
  const t0 = Date.now()
  await expect(toast).toBeHidden({ timeout: 10000 })
  const ms = Date.now() - t0
  expect(ms).toBeGreaterThan(5400)
  expect(ms).toBeLessThan(7400)
})
