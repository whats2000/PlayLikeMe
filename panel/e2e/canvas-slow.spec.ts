import type { Page } from '@playwright/test'
import { cv, expect, isOpen, open, settle, test, title } from './checklist-kit'

// A slow computer: the page learns of a new size late, or in the middle of something else. What is
// on screen in the end is the same as on a fast one.

/** The page is told of a size `first` ms late, and of the ones after it `rest` ms late. */
const lateSizes = (page: Page, first: number, rest = first) =>
  page.addInitScript(([a, b]) => {
    const RO = window.ResizeObserver
    window.ResizeObserver = class extends RO {
      constructor(told: ResizeObserverCallback) {
        let quietUntil = 0
        super((entries, o) => {
          const late = performance.now() < quietUntil ? b : a
          quietUntil = performance.now() + 1000
          setTimeout(() => told(entries, o), late)
        })
      }
    }
  }, [first, rest])

type View = { s: number; tx: number; ty: number }
const busy = (page: Page) => page.waitForFunction(() => (window as unknown as { __plm: { canvas: { busy(): boolean } } }).__plm.canvas.busy())
function same(a: View, b: View, what: string) {
  for (const k of ['s', 'tx', 'ty'] as const) expect(Math.abs(a[k] - b[k]), `${what}: ${k} is ${a[k]}, should be ${b[k]}`).toBeLessThan(k === 's' ? 0.005 : 2)
}
/** level 1's view is the one a fit of all of it gives now */
async function expectFitted(page: Page, what: string) {
  await settle(page)
  const was = await cv(page).view()
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Escape') // nothing selected: `.` fits it all
  await page.keyboard.press('.')
  await settle(page)
  same(was, await cv(page).view(), what)
}
async function enter(page: Page) {
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
}
async function leave(page: Page) {
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
}

test('the window resized while a state is being entered: it stands as when entered at that size', async ({ page }) => {
  await open(page, 1400)
  await enter(page)
  await busy(page)
  await page.setViewportSize({ width: 800, height: 800 })
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
  const was = await cv(page).view()
  await leave(page)
  await expect.poll(() => cv(page).level()).toBe('states')
  await expectFitted(page, 'level 1, left at the new size')
  await enter(page)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
  same(was, await cv(page).view(), 'level 2')
})

test('the window resized while a state is being left: level 1 fits the new size', async ({ page }) => {
  await open(page, 1400)
  await enter(page)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
  await leave(page)
  await busy(page)
  await page.setViewportSize({ width: 800, height: 800 })
  await expect.poll(() => cv(page).level()).toBe('states')
  await expectFitted(page, 'level 1')
})

test('the inspector moves below in a narrow window, its last sizes told late: the view still fits', async ({ page }) => {
  await lateSizes(page, 0, 900)
  await open(page, 1200)
  const at = await title(page, 's:menu')
  await page.mouse.click(at.x, at.y)
  await expect.poll(() => isOpen(page)).toBe(true)
  await settle(page)
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Escape')
  await page.keyboard.press('.') // the view the panel's own again
  await settle(page)
  await page.setViewportSize({ width: 750, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await expectFitted(page, 'narrow')
})
