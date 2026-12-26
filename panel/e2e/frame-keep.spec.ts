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

test('更多 has the inbox days under the runs kept, saved on Enter and lined up with it', async ({ page }) => {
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
    const vals = fold.locator('.sa')
    const xs = async (i: number) => vals.nth(i).evaluate((r) => [r.querySelector('.sa-sl')!, r.querySelector('.un')!].map((e) => Math.round(e.getBoundingClientRect().left)))
    expect(await xs(2)).toEqual(await xs(1))
    // the 3 of a 30 is never saved, and Esc puts the 7 back with Advanced still open
    await days.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('3')
    await page.waitForTimeout(800)
    expect((await get()).inbox_keep_days).toBe(7)
    await page.keyboard.press('Escape')
    await expect(days).toHaveValue('7')
    await expect(adv(page)).toBeVisible()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('30')
    await page.keyboard.press('Enter')
    await expect(fold.locator('[data-row="inbox"]')).toContainText('已儲存')
    await expect.poll(async () => (await get()).inbox_keep_days).toBe(30)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    // no Apply
    await expect(adv(page).getByRole('button', { name: '套用' })).toHaveCount(0)
  } finally {
    await putSettings(page, { inbox_keep_days: 7 })
  }
})

test('a slider dragged through small numbers saves only where it is let go', async ({ page }) => {
  const sent: object[] = []
  await page.route('**/api/settings/frames', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    const c = route.request().postDataJSON()
    sent.push(c)
    await route.fulfill({ json: { keep_by: 'time', keep_minutes: 5, keep_count: 300, limit_gb: null, per_screen: 20, runs_keep: 3, inbox_keep_days: 7, ...c, inbox_cleared: 12 } })
  })
  for (const l of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko']) {
    sent.length = 0
    await page.addInitScript((id) => localStorage.setItem('plm.locale', JSON.stringify(id)), l)
    await openPanel(page, { width: 400, theme: 'light' })
    await expect(page.locator('.work.ready')).toBeVisible()
    await openAdvanced(page)
    await adv(page).locator('[data-a="more"]').click()
    const row = adv(page).locator('.adv-row', { has: page.locator('[data-row="inbox"]') })
    const sl = adv(page).locator('[data-a="more-fold"] .sa-sl').last()
    await page.waitForTimeout(300)
    const h = (await row.boundingBox())!.height
    const b = (await sl.boundingBox())!
    const k = (await sl.locator('[role="slider"]').boundingBox())!
    await page.mouse.move(k.x + k.width / 2, k.y + k.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x, k.y + k.height / 2, { steps: 3 })
    await page.waitForTimeout(400)
    expect(sent).toEqual([])
    await page.mouse.move(b.x + b.width / 2, k.y + k.height / 2, { steps: 5 })
    await page.mouse.up()
    // what it cleared fits on the row beside the name, in every language
    await expect(row.locator('[data-note="saved"]')).toContainText('12')
    expect(sent).toHaveLength(1)
    expect(Object.values(sent[0])[0]).toBeGreaterThan(30)
    expect((await row.boundingBox())!.height, l).toBe(h)
    expect(await row.evaluate((r) => r.scrollWidth <= r.clientWidth), l).toBe(true)
  }
})
