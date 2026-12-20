import type { Page } from '@playwright/test'
import { allowFailedLoad, BASE, expect, openPanel, test, token } from './helpers'

// The folder of scenarios from the run picker's list, on the real daemon. What is deleted here is
// brought back, so nothing reaches the recycle bin of the computer this runs on. (The names sort last:
// a panel opened without a scenario shows the first.)

// one after another: at the same time, one test deletes the row another one's keyboard is on
test.describe.configure({ mode: 'default' })

const picker = (p: Page) => p.locator('[data-region="titlebar"] button.scn')
const list = (p: Page) => p.locator('.rpk')
const row = (p: Page, s: string) => list(p).locator(`[data-scenario="${s}"]`)
const bin = (p: Page, s: string) => list(p).locator('.rpk-ln').filter({ has: p.locator(`[data-scenario="${s}"]`) }).locator('[data-a="delete"]')
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })

async function made(page: Page, name: string): Promise<void> {
  const r = await page.request.post(`${BASE}/api/scenarios`, { ...auth(), data: { name } })
  expect([200, 409]).toContain(r.status()) // 409: left by a run of this test before
}

for (const [width, theme] of [[1200, 'light'], [400, 'dark']] as const) {
  test(`a scenario is deleted and brought back, by mouse and by key (${width} px, ${theme})`, async ({ page }) => {
    const name = `zz-gone-${width}`
    await made(page, name)
    await openPanel(page, { width, theme, scenario: 'toy' })
    await picker(page).click()
    await expect(bin(page, name)).toHaveCSS('opacity', '0')
    await row(page, name).hover()
    await expect(bin(page, name)).toHaveCSS('opacity', '1')
    // the bin takes ✓'s place: the columns of both lists stay in line
    const at = async (q: string) => (await list(page).locator(q).first().boundingBox())!
    expect(Math.abs((await at('.rpk-ln .rpk-ck')).x - (await at('[data-run] .rpk-ck')).x)).toBeLessThan(1)
    await bin(page, name).click()
    await expect(row(page, name)).toHaveCount(0)
    await expect(list(page)).toBeVisible()
    await expect(picker(page)).toContainText('toy')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(list(page)).toBeVisible() // undoing leaves the list open
    await expect(row(page, name)).toBeVisible()
    await row(page, name).focus()
    await page.keyboard.press('Delete')
    await expect(row(page, name)).toHaveCount(0)
    await expect(list(page).locator('[data-scenario]:focus')).toHaveCount(1)
    await page.getByRole('button', { name: 'Undo' }).last().click()
    await expect.poll(async () => ((await (await page.request.get(`${BASE}/api/status`, auth())).json()) as { id: string }[]).some((s) => s.id === name)).toBe(true)
  })
}

test('the one on screen stays, and its bin says why', async ({ page }) => {
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  await picker(page).click()
  await row(page, 'toy').hover()
  await expect(bin(page, 'toy')).toHaveAttribute('aria-disabled', 'true')
  await bin(page, 'toy').hover()
  await expect(page.getByRole('tooltip')).toContainText('viewing')
  await bin(page, 'toy').click({ force: true })
  await row(page, 'toy').focus()
  await page.keyboard.press('Delete')
  await expect(row(page, 'toy')).toBeVisible()
})

test('the folder is shown, and read again when asked, when the list opens and when the window is back', async ({ page }) => {
  let opened = 0
  let read = 0
  await page.route('**/api/scenarios/open', (r) => (opened++, r.fulfill({ json: { ok: true } })))
  page.on('request', (r) => void (r.url().endsWith('/api/scenarios/reread') && read++))
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  await picker(page).click()
  await expect.poll(() => read).toBe(1)
  const again = list(page).locator('[data-a="reread"]')
  await expect(again).not.toHaveAttribute('aria-busy', 'true')
  await again.click()
  await expect.poll(() => read).toBe(2)
  await expect(again).not.toHaveAttribute('aria-busy', 'true')
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await expect.poll(() => read).toBe(3)
  await list(page).locator('[data-a="folder"]').click()
  await expect.poll(() => opened).toBe(1)
})

test('a failure to delete is said, and the scenario stays', async ({ page }) => {
  await made(page, 'zz-held')
  allowFailedLoad(page, /\/delete$/)
  await page.route('**/api/scenarios/zz-held/delete', (r) => r.fulfill({ status: 409, json: { error: 'x', code: 'inUse', scenario: 'zz-held' } }))
  await openPanel(page, { width: 1000, theme: 'light', scenario: 'toy' })
  await picker(page).click()
  await row(page, 'zz-held').hover()
  await bin(page, 'zz-held').click()
  await expect(page.getByText('A program is using the folder of zz-held')).toBeVisible()
  await expect(row(page, 'zz-held')).toBeVisible()
})
