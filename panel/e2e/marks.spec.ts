import type { Page } from '@playwright/test'
import { cv, enter, insp, open as openKit, settle, stepTo, title } from './checklist-kit'
import { BASE, expect, test, token } from './helpers'

// Feedback marks (plm2-feedback-marks), in the ticket's wording (zh-TW): 📍 in the composer starts
// marking, a click marks a thing, each mark is a line "@圖片N note" in the composer, and the
// handoff carries the marks and a screenshot. A handoff is only recorded by the e2e daemon; each
// test finds its own by unique words and takes it back.
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
interface Handoff {
  id: number
  note: string
  state: string
  shot: boolean
  context: { marks?: { n: number; target: { kind: string; frame?: string; box?: unknown[]; ref?: unknown }; text: string; screen_box?: number[] }[] } | null
}
const handoffs = async (p: Page) => (await (await p.request.get(`${BASE}/api/handoffs`, auth())).json()) as Handoff[]
const mine = async (p: Page, words: string) => (await handoffs(p)).filter((h) => h.note.includes(words))

let sent: string[] = []
test.beforeEach(() => {
  sent = []
})
test.afterEach(async ({ page }) => {
  // every handoff this test sent is taken back, whatever happened
  for (const h of await handoffs(page)) if (sent.some((w) => h.note.includes(w)) && h.state !== 'withdrawn')
    await page.request.post(`${BASE}/api/handoffs/${h.id}/withdraw`, auth())
})

async function open(page: Page, width = 1200) {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await openKit(page, width, 'light', { run: 'toy-0001' })
}
const icon = (p: Page) => p.locator('[data-agent]')
const box = (p: Page) => p.locator('.ag')
const bar = (p: Page) => p.locator('.mk-w.on .mk-bar')
const badge = (p: Page, n: number) => p.locator(`[data-badge="${n}"]`)
/** the bar has slid in (the work area below it has moved down with it) */
const barIn = async (p: Page) => {
  await expect(bar(p)).toBeVisible()
  await expect.poll(() => p.locator('.mk-w').evaluate((e) => e.getBoundingClientRect().height)).toBe(34)
  await settle(p)
}

test('pick a state node and the frame viewer, then send: the handoff carries 2 marks and a screenshot', async ({ page }) => {
  const words = `e2e marks ${Date.now()}`
  sent.push(words)
  await open(page)
  // a step whose frame is kept, shown in the inspector
  await stepTo(page, 2)
  const viewer = insp(page).locator('.fv')
  await expect(viewer.locator('img')).toBeVisible()
  await icon(page).click()
  await page.keyboard.type(words)
  // 📍: the composer folds away, the bar says marking
  await box(page).locator('[data-a="pin"]').click()
  await barIn(page)
  await expect(box(page)).toHaveCount(0)
  await expect(bar(page)).toContainText('還沒有標記')
  // hovering a node outlines it with its name
  const at = await title(page, 's:menu')
  await page.mouse.move(at.x, at.y)
  await expect(page.locator('.mk-hl .mk-name')).toHaveText('menu')
  // 1. the state node, with a note typed in the box beside it
  const before = await cv(page).selected()
  await page.mouse.click(at.x, at.y)
  await expect(bar(page)).toContainText('已加 1 行到對話框')
  await expect(page.locator('.mk-note')).toBeFocused()
  await page.keyboard.type('這個標錯了')
  await page.keyboard.press('Enter')
  // marking never selects
  expect(await cv(page).selected()).toEqual(before)
  // 2. the frame viewer
  const fb = (await viewer.boundingBox())!
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await expect(bar(page)).toContainText('已加 2 行到對話框')
  await page.keyboard.press('Escape')
  await expect(badge(page, 1)).toBeVisible()
  await expect(badge(page, 2)).toBeVisible()
  // 完成: the composer grows back with a line per mark
  await bar(page).getByRole('button', { name: '完成' }).click()
  await expect(bar(page)).toHaveCount(0)
  const ta = box(page).locator('textarea')
  await expect(ta).toHaveValue(`${words}\n@圖片1 這個標錯了\n@圖片2 `)
  // 預覽 says each mark in place
  await box(page).getByRole('button', { name: '預覽' }).click()
  await expect(box(page).locator('pre')).toContainText('@圖片1（狀態「menu」） 這個標錯了')
  await box(page).locator('[data-a="send"]').click()
  await expect(box(page)).toHaveCount(0)
  await expect(page.locator('.gc-toast')).toContainText('已交給 Agent')
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const ms = h.context?.marks ?? []
  expect(ms).toHaveLength(2)
  expect(ms[0]).toMatchObject({ n: 1, target: { kind: 'node', ref: { kind: 'state', id: 'menu' } }, text: '這個標錯了' })
  const fm = ms.find((m) => m.target.kind === 'frame')!
  expect(typeof fm.target.frame).toBe('string')
  expect(fm.target.box).toHaveLength(4)
  expect(fm.target.box!.every((v) => typeof v === 'number')).toBe(true)
  // where each was in the screenshot, and the screenshot itself
  expect(ms.every((m) => m.screen_box?.length === 4)).toBe(true)
  expect(h.shot).toBe(true)
  // the marks went with it
  await expect(badge(page, 1)).toHaveCount(0)
})

test('a badge goes back: the level, the node selected, the composer beside it at its line', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await page.keyboard.type('look')
  await box(page).locator('[data-a="pin"]').click()
  await barIn(page)
  const at = await title(page, 's:list')
  await page.mouse.click(at.x, at.y)
  await page.keyboard.type('here')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await expect(box(page).locator('textarea')).toHaveValue('look\n@圖片1 here')
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
  // elsewhere: inside another state, where the mark is not on screen and its badge says why
  await enter(page, 'menu')
  await expect(badge(page, 1)).toHaveClass(/away/)
  await expect(badge(page, 1)).toContainText('第 1 層')
  // hovering moves nothing
  const view = await cv(page).view()
  await badge(page, 1).hover()
  expect(await cv(page).view()).toEqual(view)
  // a click goes back
  await badge(page, 1).click()
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  expect(await cv(page).selected()).toEqual(['state:list'])
  await expect(badge(page, 1)).not.toHaveClass(/away/)
  const ta = box(page).locator('textarea')
  await expect(ta).toBeFocused()
  expect(await ta.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe('look\n@圖片1 here'.length)
  // beside the mark, not over it
  const nr = (await cv(page).nodeRect('s:list'))!
  const bb = (await box(page).boundingBox())!
  const overlap = bb.x < nr.x + nr.width && bb.x + bb.width > nr.x && bb.y < nr.y + nr.height && bb.y + bb.height > nr.y
  expect(overlap).toBe(false)
  // Esc folds it; the keyboard is back on the badge
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
  await expect(badge(page, 1)).toBeFocused()
})

test('Alt+click marks from anywhere; a second click takes it back; a drag marks a box', async ({ page }) => {
  await open(page)
  const at = await title(page, 's:result')
  await page.keyboard.down('Alt')
  await page.mouse.click(at.x, at.y)
  await page.keyboard.up('Alt')
  await barIn(page)
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  // the same thing again (the work area has moved down under the bar): its mark goes
  const again = await title(page, 's:result')
  expect(again.y).toBeGreaterThan(at.y)
  await page.mouse.click(again.x, again.y)
  await expect(badge(page, 1)).toHaveCount(0)
  await expect(bar(page)).toContainText('還沒有標記')
  // a drag on empty canvas: a box, not a pan
  const view = await cv(page).view()
  const cb = (await page.locator('.gc-cv').boundingBox())!
  await page.mouse.move(cb.x + 20, cb.y + cb.height - 60)
  await page.mouse.down()
  await page.mouse.move(cb.x + 80, cb.y + cb.height - 30, { steps: 4 })
  await page.mouse.up()
  await expect(badge(page, 1)).toBeVisible()
  expect(await cv(page).view()).toEqual(view)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(bar(page)).toHaveCount(0)
  await expect(box(page).locator('textarea')).toHaveValue('@圖片1 ')
})
