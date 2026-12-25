import type { Page } from '@playwright/test'
import { BASE, expect, openPanel, test, token } from './helpers'

// Settings > Advanced on the fixture daemon: a setting written there is read back after a reload.
// Clear now is answered here (the fixture's frames are every other spec's): it asks once, then the
// usage drops to the protected part.

const GB = 1e9
const gear = (p: Page) => p.locator('.tb button.tb-set')
const adv = (p: Page) => p.locator('.sm-adv [data-a="advanced"]')

async function openAdvanced(page: Page) {
  await gear(page).click()
  await page.locator('.sm-menu li[aria-haspopup="dialog"]').click()
  await expect(adv(page)).toBeVisible()
}

async function putSettings(page: Page, body: object) {
  const r = await page.request.put(`${BASE}/api/settings/frames`, { data: body, headers: { Authorization: `Bearer ${token()}` } })
  expect(r.ok()).toBe(true)
}

test.describe.configure({ mode: 'serial' })

test('a frame setting typed in Advanced is there after a reload', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light' })
  await expect(page.locator('.work.ready')).toBeVisible()
  try {
    await openAdvanced(page)
    await adv(page).locator('[data-a="unit-count"]').click()
    const box = adv(page).locator('.un input').first()
    await expect(box).toHaveValue('300')
    await box.fill('150')
    await box.press('Enter')
    await expect(box).toHaveValue('150')
    // written 300 ms after the last change
    await expect.poll(async () => (await (await page.request.get(`${BASE}/api/settings/frames`, { headers: { Authorization: `Bearer ${token()}` } })).json()).keep_count).toBe(150)
    await page.reload()
    await expect(page.locator('.work.ready')).toBeVisible()
    await openAdvanced(page)
    await expect(adv(page).locator('[data-a="unit-count"]')).toHaveAttribute('aria-checked', 'true')
    await expect(adv(page).locator('.un input').first()).toHaveValue('150')
    // Esc closes it, and the gear has the focus
    await page.keyboard.press('Escape')
    await expect(adv(page)).toBeHidden()
    await expect(gear(page)).toBeFocused()
  } finally {
    await putSettings(page, { keep_by: 'time', keep_count: 300 })
  }
})

test('Clear now asks on its line, then the usage drops to what is never cleared', async ({ page }) => {
  let cleared = false
  await page.route('**/api/frames/usage', (route) =>
    route.fulfill({ json: { used: (cleared ? 16.7 : 48.2) * GB, protected: 16.7 * GB, free: 300 * GB, total: 500 * GB, rate: 1 } }))
  await page.route('**/api/frames/clear', (route) => {
    cleared = true
    return route.fulfill({ json: { freed: 31.5 * GB } })
  })
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await openPanel(page, { width: 1200, theme: 'light' })
  await expect(page.locator('.work.ready')).toBeVisible()
  await openAdvanced(page)
  await expect(adv(page).locator('[data-a="used"]')).toHaveText('48.2 GB')
  await adv(page).locator('[data-a="clear-now"]').click()
  await expect(adv(page).locator('.adv-ask')).toHaveText('清除約 31.5 GB？無法復原')
  await adv(page).locator('[data-a="clear-yes"]').click()
  await expect(adv(page).locator('[data-a="used"]')).toHaveText('16.7 GB')
  await expect(page.locator('.toast-tx', { hasText: '已清除 31.5 GB' })).toBeVisible()
})

test('更多 has the inbox days under the runs kept, written at once and lined up with it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await openPanel(page, { width: 600, theme: 'dark' })
  await expect(page.locator('.work.ready')).toBeVisible()
  const get = async () => (await (await page.request.get(`${BASE}/api/settings/frames`, { headers: { Authorization: `Bearer ${token()}` } })).json()) as { inbox_keep_days: number }
  expect((await get()).inbox_keep_days).toBe(7)
  try {
    await openAdvanced(page)
    await adv(page).locator('[data-a="more"]').click()
    const fold = adv(page).locator('[data-a="more-fold"]')
    await expect(fold.locator('.adv-l').last()).toHaveText('Agent 收件匣處理完的留幾天')
    const days = fold.locator('.un input').last()
    await expect(days).toHaveValue('7')
    await expect(fold.locator('.un-u').last()).toHaveText('天')
    // the same columns as the runs row above it
    const vals = fold.locator('.adv-val')
    const xs = async (i: number) => vals.nth(i).evaluate((r) => [r.querySelector('.adv-sl')!, r.querySelector('.un')!].map((e) => Math.round(e.getBoundingClientRect().left)))
    expect(await xs(2)).toEqual(await xs(1))
    await days.fill('30')
    await days.press('Enter')
    await expect.poll(async () => (await get()).inbox_keep_days).toBe(30)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    // no Apply: it is written as typed
    await expect(adv(page).getByRole('button', { name: '套用' })).toHaveCount(0)
  } finally {
    await putSettings(page, { inbox_keep_days: 7 })
  }
})
