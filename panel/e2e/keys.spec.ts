import type { Page } from '@playwright/test'
import { cv, enter, expect, insp, isOpen, open, settle, test, title } from './checklist-kit'

// plm2-inspector-open: Enter (enter the selected state), Backspace (back up from level 2) and Esc
// (close the inspector) answer from anywhere in the canvas and the inspector, not only while the
// canvas itself has the focus: a click on the inspector's body or header must not switch them off.
// An input, an open menu or dialog, and a button that Enter presses keep their own keys.

/** select a state from its title bar and wait for the inspector to name it */
async function pick(page: Page, sid: string) {
  const p = await title(page, `s:${sid}`)
  await page.mouse.click(p.x, p.y)
  await expect.poll(() => cv(page).selected()).toEqual([`state:${sid}`])
  await settle(page)
}

/** where the inspector can be clicked without pressing anything: its header's empty stretch */
const headerSpot = (page: Page) => page.locator('.ih-t')
/** the inspector's body, below the header */
async function bodySpot(page: Page) {
  const b = (await insp(page).boundingBox())!
  return { x: b.x + b.width - 6, y: b.y + b.height - 6 }
}

const PLACES = ['the header', 'the body'] as const
async function clickInInspector(page: Page, where: (typeof PLACES)[number]) {
  if (where === 'the header') await headerSpot(page).click()
  else {
    const p = await bodySpot(page)
    await page.mouse.click(p.x, p.y)
  }
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-region="inspector"]') || document.activeElement === document.body)).toBe(true)
}

for (const where of PLACES)
  test.describe(`after a click on the inspector's ${where}`, () => {
    test('Enter enters the selected state', async ({ page }) => {
      await open(page, 1200)
      await pick(page, 'menu')
      await clickInInspector(page, where)
      await page.keyboard.press('Enter')
      await expect.poll(() => cv(page).level()).toBe('state:menu')
    })

    test('Backspace goes back up from level 2', async ({ page }) => {
      await open(page, 1200)
      await enter(page, 'menu')
      await clickInInspector(page, where)
      await page.keyboard.press('Backspace')
      await expect.poll(() => cv(page).level()).toBe('states')
    })

    test('Esc closes the inspector', async ({ page }) => {
      await open(page, 1200)
      await pick(page, 'menu')
      await clickInInspector(page, where)
      await page.keyboard.press('Escape')
      await expect.poll(() => isOpen(page)).toBe(false)
    })

    test('Esc restores a maximised inspector first, then closes it', async ({ page }) => {
      await open(page, 1200)
      await pick(page, 'menu')
      await page.locator('button.ih-max').click()
      await expect(page.locator('button.ih-max')).toHaveAttribute('aria-pressed', 'true')
      await clickInInspector(page, where)
      await page.keyboard.press('Escape')
      await expect(page.locator('button.ih-max')).toHaveAttribute('aria-pressed', 'false')
      expect(await isOpen(page)).toBe(true)
      await page.keyboard.press('Escape')
      await expect.poll(() => isOpen(page)).toBe(false)
    })
  })

// A click on the inspector often lands on something that takes the focus: the frame, a rule's row.
test.describe('with the focus on a tab stop in the inspector', () => {
  test('Backspace goes back up from level 2 from the frame and from a rule row', async ({ page }) => {
    for (const spot of ['.fv', '.ru-name']) {
      await open(page, 1200, 'light', { run: 'toy-0001' })
      await enter(page, 'menu')
      await page.locator(spot).first().click()
      await page.keyboard.press('Backspace')
      await expect.poll(() => cv(page).level(), spot).toBe('states')
    }
  })

  test('Enter enters the selected state from the frame, and a rule row keeps its Enter', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await pick(page, 'menu')
    await page.locator('.fv').first().click()
    await page.keyboard.press('Enter')
    await expect.poll(() => cv(page).level()).toBe('state:menu')
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('Backspace')
    await expect.poll(() => cv(page).level()).toBe('states')
    await settle(page)
    // a rule's row is a button: Enter presses it (opens the rule) and enters nothing
    await pick(page, 'menu')
    const row = page.locator('button.rh').first()
    await expect(row).toBeVisible()
    await row.focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(500)
    expect(await cv(page).level()).toBe('states')
  })

  test('Esc closes the inspector from the frame and from a rule row', async ({ page }) => {
    for (const spot of ['.fv', '.ru-name']) {
      await open(page, 1200, 'light', { run: 'toy-0001' })
      await pick(page, 'menu')
      await page.locator(spot).first().click()
      await page.keyboard.press('Escape')
      await expect.poll(() => isOpen(page), spot).toBe(false)
    }
  })

  test('Enter with two states selected says to pick one', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await pick(page, 'menu')
    const p = await title(page, 's:list')
    await page.keyboard.down('Shift')
    await page.mouse.click(p.x, p.y)
    await page.keyboard.up('Shift')
    await expect.poll(async () => (await cv(page).selected()).length).toBe(2)
    await page.locator('.ih-t').click()
    await page.keyboard.press('Enter')
    await expect(page.locator('.p-toast-message')).toContainText(/one state at a time/)
    expect(await cv(page).level()).toBe('states')
  })
})
