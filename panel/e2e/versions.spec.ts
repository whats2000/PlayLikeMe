import type { Page } from '@playwright/test'
import { BASE, expect, openPanel, test } from './helpers'

// The fixture's pending draft raises the `menu` identify bar to 0.9 (e2e/fixture.py). The last test
// takes it live and withdraws it again; the fixture is built afresh for every run.
test.describe.configure({ mode: 'serial' })

interface Hook {
  level(): string
  enterPoint(sid: string): [number, number] | null
  busy(): boolean
  selected(): string[]
  marks(): { ref: string; mark: string; now: boolean }[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  marks: () => p.evaluate(() => (window as unknown as W).__plm.canvas.marks()),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())

async function open(page: Page, width = 1200) {
  await openPanel(page, { width, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.enterPoint('menu'))
  await settle(page)
}
const chip = (p: Page) => p.locator('[data-version-chip]')
const bar = (p: Page) => p.locator('.rvb')
const pos = (p: Page) => p.locator('.rvb [data-a="pos"]')

async function startReview(page: Page) {
  await chip(page).click()
  const draft = page.locator('.vp-draft').first()
  await expect(draft).toBeVisible()
  await draft.locator('[data-a="review"]').click()
  await expect(page.locator('.vp')).toBeHidden()
  await expect(bar(page)).toBeVisible()
}

test('the chip shows the pending draft; review marks it, F7 selects it, Esc puts everything back', async ({ page }) => {
  await open(page)
  await expect(chip(page).locator('.vc-v')).toHaveText('v1')
  await expect(chip(page).locator('.vc-n')).toHaveText('1')
  // the list: the draft first, what it changes, then the versions
  await chip(page).click()
  const draft = page.locator('.vp-draft').first()
  await expect(draft.locator('.vp-title')).toHaveText('raise the menu identify bar to 0.9')
  await expect(draft.locator('.vp-places')).toHaveText('1 changes: menu')
  await expect(page.locator('.vp-ver')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.vp')).toBeHidden()
  await expect(chip(page)).toBeFocused()

  // what to come back to: level 1, nothing selected, the inspector closed
  await page.locator('.tb-insp').click()
  await expect(page.locator('.work.closed')).toHaveCount(1)
  expect(await cv(page).selected()).toEqual([])

  await startReview(page)
  // entering marks the change and opens the inspector on the review
  await expect(pos(page)).toHaveText('1 changes')
  await expect(page.locator('.work.closed')).toHaveCount(0)
  await expect.poll(() => cv(page).marks()).toEqual([{ ref: 'state:menu', mark: 'changed', now: false }])

  await page.keyboard.press('F7')
  await expect(pos(page)).toHaveText('1/1')
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
  await expect(page.locator('.ic-card .ic-ba ins')).toHaveText('0.9')
  await expect(page.locator('.rvb-cell.on')).toHaveCount(1)
  await expect(page.locator('.rvb [data-a="go-live"]')).toHaveClass(/rvb-accent/)
  await expect.poll(() => cv(page).marks()).toEqual([{ ref: 'state:menu', mark: 'changed', now: true }])

  await page.keyboard.press('Escape')
  await expect(page.locator('.rvb-w.on')).toHaveCount(0)
  await settle(page)
  expect(await cv(page).level()).toBe('states')
  await expect.poll(() => cv(page).selected()).toEqual([])
  await expect(page.locator('.work.closed')).toHaveCount(1)
  await expect.poll(() => cv(page).marks()).toEqual([])
})

test('from inside a state, the change takes the canvas out to it and Esc brings the canvas back in', async ({ page }) => {
  await open(page)
  const [x, y] = (await cv(page).enterPoint('list'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  await startReview(page)
  await page.keyboard.press('F7')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
  await page.keyboard.press('Escape')
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  await expect.poll(() => cv(page).selected()).toEqual(['state:list'])
})

test('going live shows the toast; its withdraw puts the live script and the draft back', async ({ page }) => {
  await open(page)
  const live = async () => (await (await page.request.get(`${BASE}/api/scenarios/toy`)).json()).yaml as string
  const drafts = async () => ((await (await page.request.get(`${BASE}/api/scenarios/toy/drafts`)).json()) as { n: number; state: string }[])
  const before = await live()
  expect(before).not.toContain('0.9')

  await startReview(page)
  await page.keyboard.press('F7')
  await page.locator('.rvb [data-a="go-live"]').click()
  // the review ends; the toast says what happened and can withdraw it
  await expect(page.locator('.rvb-w.on')).toHaveCount(0)
  const toast = page.locator('.gc-toast')
  await expect(toast.locator('.gt-text')).toHaveText('v2 is going live')
  await expect.poll(live).toContain('0.9')
  await expect(chip(page).locator('.vc-n')).toHaveCount(0)

  await toast.getByRole('button', { name: 'Withdraw' }).click()
  await expect(toast.locator('.gt-text')).toHaveText('Withdrawn · v1 is live again')
  await expect.poll(live).toBe(before)
  await expect.poll(async () => (await drafts()).find((d) => d.n === 1)?.state).toBe('pending')
  await expect(chip(page).locator('.vc-n')).toHaveText('1')
})
