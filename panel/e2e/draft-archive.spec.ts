import type { Page } from '@playwright/test'
import { BASE, expect, openPanel, test, token } from './helpers'

// Scenario `toy-archive` is this spec's own (e2e/fixture.py): draft 2 waits, draft 1 was replaced
// by it, draft 3 was sent back with "it waits too long". The tests send back, take back and delete
// for good, in order, on one daemon.
test.describe.configure({ mode: 'serial', timeout: 60_000 })

const SCN = 'toy-archive'
const API = `${BASE}/api/scenarios/${SCN}`
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
const drafts = async (p: Page) =>
  (await (await p.request.get(`${API}/drafts`, auth())).json()) as { n: number; state: string; archived: boolean; reject: { note: string } | null }[]

async function open(page: Page) {
  await openPanel(page, { width: 1200, theme: 'light', e2e: true, scenario: SCN })
  await expect(page.locator('.work.ready')).toBeVisible()
}
const chip = (p: Page) => p.locator('[data-version-chip]')
const list = async (p: Page) => {
  if (!(await p.locator('.vp').isVisible())) await chip(p).click()
  await expect(p.locator('.vp')).toBeVisible()
}
const box = (p: Page) => p.locator('.ag')
const field = (p: Page) => box(p).locator('[data-field]')
const toast = (p: Page, text: string) => p.locator('.p-toast-message').filter({ hasText: text })

test('the archive is one folded line; open, it says why each draft is there', async ({ page }) => {
  await open(page)
  // the chip counts the drafts to review only
  await expect(chip(page).locator('.vc-n')).toHaveText('1')
  await list(page)
  const head = page.locator('[data-a="archive"]')
  await expect(head).toHaveText('Archive 2')
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  expect((await page.locator('.vp-archw').boundingBox())?.height ?? 0).toBe(0)
  await head.click()
  await expect(page.locator('.vp-old')).toHaveCount(2)
  const three = page.locator('.vp-old[data-n="3"]')
  await expect(three).toContainText('sent back')
  await expect(three.locator('.vp-note')).toHaveText('“it waits too long”')
  await expect(page.locator('.vp-old[data-n="1"]')).toContainText('replaced by draft 2')
  await expect(three).toHaveCSS('border-top-style', 'dashed')
})

test('the trash opens the composer to ask why; Esc keeps the draft, Ctrl+Enter sends it back into the archive', async ({ page }) => {
  await open(page)
  await list(page)
  await page.locator('.vp-draft[data-n="2"] [data-a="reject"]').click()
  await expect(page.locator('.vp')).toBeHidden()   // one floating box at a time
  await expect(box(page).locator('[data-returning]')).toHaveText('Sending draft 2 back')
  await expect(field(page)).toBeFocused()
  await expect(field(page).locator('[data-placeholder]')).toHaveAttribute('data-placeholder', 'Why? (optional, the agent reads it)')
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
  await expect(chip(page)).toBeFocused()
  expect((await drafts(page)).find((d) => d.n === 2)?.state).toBe('pending')

  await list(page)
  await page.locator('.vp-draft[data-n="2"] [data-a="reject"]').click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('bar too')
  await page.keyboard.press('Enter')   // a line break, as in any handoff
  await page.keyboard.type('high')
  await page.keyboard.press('Control+Enter')
  await expect(toast(page, 'Draft 2 sent back · in the archive')).toBeVisible()
  await expect(box(page)).toHaveCount(0)
  await list(page)
  await expect(page.locator('.vp-draft')).toHaveCount(0)
  await expect(page.locator('.vp-empty').first()).toHaveText('No drafts waiting for you')
  await expect(page.locator('[data-a="archive"]')).toHaveText('Archive 3')
  await expect(chip(page).locator('.vc-n')).toHaveCount(0)
  const two = (await drafts(page)).find((d) => d.n === 2)!
  expect([two.state, two.archived, two.reject?.note]).toEqual(['rejected', true, 'bar too\nhigh'])
  // 復原 with the list open: the draft waits in it again, the words are there at the trash
  await toast(page, 'Draft 2 sent back · in the archive').getByRole('button', { name: 'Restore' }).click()
  const card = page.locator('.vp-draft[data-n="2"]')
  await expect(card).toBeVisible()
  await expect(box(page)).toHaveCount(0)
  await card.locator('[data-a="reject"]').click()
  await expect(field(page)).toContainText('bar too')
  await page.keyboard.press('Control+Enter')
  await expect(box(page)).toHaveCount(0)
})

test('take back puts a draft back to review', async ({ page }) => {
  await open(page)
  await list(page)
  await page.locator('[data-a="archive"]').click()
  await page.locator('.vp-old[data-n="2"] [data-a="unarchive"]').click()
  await expect(page.locator('.vp-draft[data-n="2"]')).toBeVisible()
  await expect(toast(page, 'Draft 2 is waiting again')).toBeVisible()
  expect((await drafts(page)).find((d) => d.n === 2)?.state).toBe('pending')
})

test('delete for good: undo keeps it; once the toast has gone it is deleted', async ({ page }) => {
  await open(page)
  await list(page)
  await page.locator('[data-a="archive"]').click()
  const one = page.locator('.vp-old[data-n="1"]')
  await one.locator('[data-a="delete-draft"]').click()
  await expect(one).toHaveCount(0)
  await toast(page, 'Draft 1 deleted for good').getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page, 'Draft 1 deleted for good')).toBeHidden()
  // the undo leaves the list and its archive open, the draft back in it
  await expect(page.locator('[data-a="archive"]')).toHaveAttribute('aria-expanded', 'true')
  await expect(one).toBeVisible()
  await page.waitForTimeout(7000)
  expect((await drafts(page)).map((d) => d.n)).toContain(1)
  // a click on the toast closed the list, as any click outside it does
  await list(page)
  if ((await page.locator('[data-a="archive"]').getAttribute('aria-expanded')) !== 'true') await page.locator('[data-a="archive"]').click()
  await expect(one).toBeVisible()

  await one.locator('[data-a="delete-draft"]').click()
  await expect(one).toHaveCount(0)
  expect((await drafts(page)).map((d) => d.n)).toContain(1)   // not yet: the toast can still undo it
  await expect(toast(page, 'Draft 1 deleted for good')).toBeHidden({ timeout: 10_000 })
  await expect.poll(async () => (await drafts(page)).map((d) => d.n), { timeout: 20_000 }).toEqual([2, 3])
})

test('the review bar asks in the composer too: the bar keeps its height, Esc goes back to the trash, a send ends the review', async ({ page }) => {
  await open(page)
  await list(page)
  await page.locator('.vp-draft[data-n="2"] [data-a="review"]').click()
  const bar = page.locator('.rvb-w')
  await expect(bar).toHaveClass(/\bon\b/)
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeCloseTo(36, 0)
  const trash = page.locator('.rvb [data-a="reject"]')
  await trash.click()
  await expect(field(page)).toBeFocused()
  await expect(box(page).locator('[data-returning]')).toHaveText('Sending draft 2 back')
  expect((await bar.boundingBox())!.height).toBeCloseTo(36, 0)
  // 退回's button stands whole inside the box, its word on one line
  const send = box(page).locator('[data-a="send"]')
  await expect.poll(async () => (await send.boundingBox())!.height).toBeCloseTo(26, 0)   // once the box has grown in
  const b = (await box(page).boundingBox())!
  const s = (await send.boundingBox())!
  expect(s.x + s.width).toBeLessThanOrEqual(b.x + b.width)
  await page.keyboard.press('Escape')
  await expect(trash).toBeFocused()
  await expect(bar).toHaveClass(/\bon\b/)
  // the trash again folds it
  await trash.click()
  await expect(field(page)).toBeFocused()
  await trash.click()
  await expect(box(page)).toHaveCount(0)
  await trash.click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Control+Enter')   // nothing said is allowed
  await expect(toast(page, 'Draft 2 sent back · in the archive')).toBeVisible()
  await expect(bar).not.toHaveClass(/\bon\b/)
  const two = (await drafts(page)).find((d) => d.n === 2)!
  expect([two.state, two.reject?.note]).toEqual(['rejected', ''])
})
