import type { Page } from '@playwright/test'
import { allowFailedLoad, BASE, expect, openPanel, test, token } from './helpers'

// A scenario made and one refused from the run picker's list, on the real daemon. No install here
// reaches another machine: what a clone does is tested in tests/test_add_scenario.py, and the panel's
// side of one is answered by routes. The daemon is shared: a panel opened without a scenario shows the
// first by name, so what is made here sorts last.

const picker = (p: Page) => p.locator('[data-region="titlebar"] button.scn')
const list = (p: Page) => p.locator('.rpk')
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })

test('a new scenario opens empty, can only observe, and is handed to the agent', async ({ page }, info) => {
  const name = `zz-made-${info.workerIndex}-${info.repeatEachIndex}`
  await openPanel(page, { width: 1200, theme: 'light', scenario: 'toy' })
  await picker(page).click()
  await list(page).locator('[data-add="new"]').click()
  const field = list(page).locator('[data-form="new"] input')
  await expect(field).toBeFocused()
  const add = list(page).locator('[data-form="new"] button[type="submit"]')
  await field.fill('two words')
  await expect(add).toBeDisabled()
  await expect(list(page).locator('#ads-err')).toBeVisible()
  await field.fill(name)
  await field.press('Enter')
  await expect(list(page)).toHaveCount(0)
  await expect(picker(page)).toContainText(name)
  await expect(page.locator('[data-testid="canvas-empty"]')).toBeVisible()
  // with no states it can still observe, to record the real app for its first template
  const play = page.locator('.rc [data-a="start"]')
  await expect(play).not.toHaveAttribute('aria-disabled', 'true')
  await play.click()
  const box = page.locator('.rsp')
  await expect(box.locator('[data-mode="observe"]')).toHaveAttribute('aria-checked', 'true')
  for (const m of ['safe', 'live']) {
    const mode = box.locator(`[data-mode="${m}"]`)
    await expect(mode).toHaveAttribute('aria-disabled', 'true')
    await expect(mode).toHaveAttribute('aria-description', 'No states yet: it can only observe')
  }
  await page.keyboard.press('Escape')
  await expect(box).toBeHidden()
  const all = (await (await page.request.get(`${BASE}/api/status`, auth())).json()) as { id: string; source: string | null; trusted: boolean }[]
  expect(all.find((s) => s.id === name)).toMatchObject({ source: null, trusted: true })
  await page.locator('[data-a="build"]').click()
  await expect(page.locator('.ag-ed').filter({ visible: true }).first()).toContainText(name)
})

test('Esc gives the row back, then closes the list; ↑ ↓ reach the two rows', async ({ page }) => {
  await openPanel(page, { width: 400, theme: 'dark', scenario: 'toy' })
  await expect(picker(page)).toContainText('#')
  await picker(page).click()
  const row = list(page).locator('[data-add="install"]')
  await expect(list(page).locator('[data-run]').first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(row).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list(page).locator('[data-form="install"] input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(list(page)).toHaveCount(0)
})

test('an address the daemon refuses is said under the field, and the text stays', async ({ page }) => {
  allowFailedLoad(page, /\/api\/scenarios\/install$/)
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  await picker(page).click()
  await list(page).locator('[data-add="install"]').click()
  const field = list(page).locator('[data-form="install"] input')
  await field.fill('file:///nowhere')
  await field.press('Enter')
  await expect(list(page).locator('#ads-err')).toBeVisible()
  await expect(field).toHaveValue('file:///nowhere')
  await expect(field).toBeFocused()
})

test('an install under way can be cancelled, and goes on with the list closed', async ({ page }) => {
  allowFailedLoad(page, /\/api\/scenarios\/install$/)
  let end: (() => void) | null = null
  await page.route('**/api/scenarios/install', async (route) => {
    await new Promise<void>((done) => (end = done))
    await route.fulfill({ status: 409, json: { error: 'cancelled', code: 'cancelled' } })
  })
  await page.route('**/api/scenarios/install/cancel', async (route) => {
    await route.fulfill({ json: { ok: true } })
    end?.()
  })
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  await picker(page).click()
  await list(page).locator('[data-add="install"]').click()
  const form = list(page).locator('[data-form="install"]')
  await form.locator('input').fill('https://example.test/a.git')
  await form.locator('input').press('Enter')
  await expect(form.locator('[data-a="cancel"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list(page)).toHaveCount(0)
  await picker(page).click()
  await expect(form).toHaveAttribute('aria-busy', 'true')
  await form.locator('[data-a="cancel"]').click()
  await expect(form).not.toHaveAttribute('aria-busy', 'true')
  await expect(list(page).locator('.ads-errw')).not.toHaveClass(/on/)
})
