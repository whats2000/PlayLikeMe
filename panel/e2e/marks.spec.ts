import type { Page } from '@playwright/test'
import { cv, dragBy, emptyPoint, enter, insp, leave, open as openKit, settle, slider, stepTo, title } from './checklist-kit'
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
  context: { marks?: { n: number; target: { kind: string; frame?: string; box?: unknown[]; ref?: unknown; level?: string }; text: string; screen_box?: number[] }[] } | null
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

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`Alt+press marks once without marking mode: a held press, nothing moves (${motion} motion)`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion })
    await open(page)
    const at = await title(page, 's:result')
    // a press as a hand makes it: held, then released
    await page.keyboard.down('Alt')
    await page.mouse.move(at.x, at.y)
    // Alt held: the outline names the thing; litegraph's own tip stays away
    await expect(page.locator('.mk-hl .mk-name')).toHaveText('result')
    await expect(page.locator('.gc-tip')).toHaveCount(0)
    await page.mouse.down()
    await page.waitForTimeout(120)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await expect(badge(page, 1)).toBeVisible()
    // no marking bar, and the page did not move under the press
    await expect(page.locator('.mk-w.on')).toHaveCount(0)
    expect(await title(page, 's:result')).toEqual(at)
    // the note box beside it takes the keys
    await expect(page.locator('.mk-note')).toBeFocused()
    await page.keyboard.type('the end')
    await page.keyboard.press('Enter')
    await expect(page.locator('.mk-note')).toHaveCount(0)
    // the same thing again, held: its mark goes
    await page.keyboard.down('Alt')
    await page.mouse.down()
    await page.waitForTimeout(120)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await expect(badge(page, 1)).toHaveCount(0)
    // an Alt+drag on empty canvas: a box, not a pan
    const view = await cv(page).view()
    const e = await emptyPoint(page)
    await page.keyboard.down('Alt')
    await page.mouse.move(e.x, e.y)
    await page.mouse.down()
    await page.waitForTimeout(60)
    await page.mouse.move(e.x + 60, e.y + 30, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await expect(badge(page, 1)).toBeVisible()
    expect(await cv(page).view()).toEqual(view)
    await expect(page.locator('.mk-w.on')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await icon(page).click()
    await expect(box(page).locator('textarea')).toHaveValue('@圖片1 ')
  })
}

/** Alt+press at the middle of a locator, held as a hand holds it */
async function altPress(page: Page, x: number, y: number) {
  await page.keyboard.down('Alt')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForTimeout(110)
  await page.mouse.up()
  await page.keyboard.up('Alt')
}

test('a frame mark and a timeline mark made inside a state go back there from level 1, the selection and the shown step with them', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  // a node selected, then a scrub: the step is shown while the node keeps its ring
  const n = (await cv(page).nodeRect('n:pick_row_0:conditions:2'))!
  await page.mouse.click(n.x + n.width / 2, n.y + n.height - 6)
  await settle(page)
  await stepTo(page, 2)
  const viewer = insp(page).locator('.fv')
  await expect(viewer.locator('img')).toBeVisible()
  const selected = await cv(page).selected()
  // a thing on level 2 (not the state itself), which the canvas rings
  expect(selected).toHaveLength(1)
  expect(selected[0]).toMatch(/^node:list:/)
  expect(await cv(page).canvasSelected()).toEqual(selected)
  // 1. the frame viewer, 2. the timeline
  const fb = (await viewer.boundingBox())!
  await altPress(page, fb.x + fb.width / 2, fb.y + fb.height / 2)
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  const tb = (await page.locator('[data-region="timeline"]').boundingBox())!
  await altPress(page, tb.x + tb.width / 3, tb.y + 6)
  await expect(badge(page, 2)).toBeVisible()
  await page.keyboard.press('Escape')
  for (const n of [1, 2]) {
    // elsewhere: level 1, another state selected, another step
    await leave(page)
    const mt = await title(page, 's:menu')
    await page.mouse.click(mt.x, mt.y)
    await settle(page)
    await stepTo(page, 4)
    await expect(badge(page, n)).toHaveClass(/away/)
    await badge(page, n).click()
    await expect.poll(() => cv(page).level()).toBe('state:list')
    await settle(page)
    // once the level has changed: what was selected, and the step shown, as when it was marked
    await expect.poll(() => cv(page).selected()).toEqual(selected)
    // and drawn: the canvas rings the same things
    await expect.poll(() => cv(page).canvasSelected()).toEqual(selected)
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '2')
    await expect(viewer.locator('img')).toBeVisible()
    await expect(badge(page, n)).not.toHaveClass(/away/)
    await page.keyboard.press('Escape')
  }
})

test('a frame mark made on level 1 goes back there from inside a state: what was selected then is selected again', async ({ page }) => {
  await open(page)
  const lt = await title(page, 's:list')
  await page.mouse.click(lt.x, lt.y)
  await settle(page)
  await stepTo(page, 2)
  const selected = await cv(page).selected()
  const viewer = insp(page).locator('.fv')
  await expect(viewer.locator('img')).toBeVisible()
  const fb = (await viewer.boundingBox())!
  await altPress(page, fb.x + fb.width / 2, fb.y + fb.height / 2)
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  // inside another state, another step
  await enter(page, 'menu')
  await stepTo(page, 4)
  await badge(page, 1).click()
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  // leaving selects the state left; the mark's place wins once the level has changed
  await page.waitForTimeout(400)
  expect(await cv(page).selected()).toEqual(selected)
  expect(await cv(page).canvasSelected()).toEqual(selected)
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '2')
})

test('the token is one block: Backspace takes it and its mark whole; Ctrl+Z and Ctrl+Y step through', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await page.keyboard.type('look')
  for (const k of ['s:menu', 's:list']) {
    const at = await title(page, k)
    await altPress(page, at.x, at.y)
    await page.keyboard.type(`at ${k.slice(2)}`)
    await page.keyboard.press('Enter')
  }
  await expect(badge(page, 2)).toBeVisible()
  const ta = box(page).locator('textarea')
  await expect(ta).toHaveValue('look\n@圖片1 at menu\n@圖片2 at list')
  // the caret right after @圖片1: one Backspace takes the token and its mark; the words stay
  await ta.focus()
  await ta.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange('look\n@圖片1'.length, 'look\n@圖片1'.length))
  await page.keyboard.press('Backspace')
  await expect(ta).toHaveValue('look\nat menu\n@圖片1 at list')
  await expect(badge(page, 2)).toHaveCount(0)
  await expect(badge(page, 1)).toBeVisible()
  // a chip is drawn over each token
  await expect(box(page).locator('.ag-chip[data-n="1"]')).toHaveText('@圖片1')
  await page.keyboard.press('Control+z')
  await expect(ta).toHaveValue('look\n@圖片1 at menu\n@圖片2 at list')
  await expect(badge(page, 2)).toBeVisible()
  await page.keyboard.press('Control+y')
  await expect(ta).toHaveValue('look\nat menu\n@圖片1 at list')
  await expect(badge(page, 2)).toHaveCount(0)
})

test('marks, their notes and the words survive F5', async ({ page }) => {
  await open(page)
  const at = await title(page, 's:menu')
  await altPress(page, at.x, at.y)
  await page.keyboard.type('kept over a reload')
  await page.keyboard.press('Enter')
  await expect(badge(page, 1)).toBeVisible()
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible({ timeout: 30_000 })
  await settle(page)
  await expect(badge(page, 1)).toBeVisible()
  await expect(badge(page, 1)).not.toHaveClass(/away/)
  await icon(page).click()
  await expect(box(page).locator('textarea')).toHaveValue('@圖片1 kept over a reload')
  // and they go once the composer is emptied
  await box(page).locator('textarea').fill('')
  await expect(badge(page, 1)).toHaveCount(0)
})

test('a box drawn on the canvas stays on its area: the badge follows pans and zooms, the crop is of it, goTo pans back', async ({ page }) => {
  const words = `e2e area ${Date.now()}`
  sent.push(words)
  await open(page)
  // an Alt+drag on empty canvas: an area kept in graph units
  const e = await emptyPoint(page)
  const [gx0, gy0] = await cv(page).toGraph(e.x, e.y)
  const [gx1, gy1] = await cv(page).toGraph(e.x + 60, e.y + 40)
  await page.keyboard.down('Alt')
  await page.mouse.move(e.x, e.y)
  await page.mouse.down()
  await page.mouse.move(e.x + 60, e.y + 40, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  /** where the badge should be: on the area's top left corner, as the view puts it now */
  const expected = async () => {
    const [x, y] = await cv(page).toClient(gx0, gy0)
    return { x: Math.round(x - 10), y: Math.round(y - 10) }
  }
  const at = async () => {
    const b = (await badge(page, 1).boundingBox())!
    return { x: Math.round(b.x), y: Math.round(b.y) }
  }
  const near = async () => {
    const [a, b] = [await at(), await expected()]
    return Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2
  }
  expect(await near()).toBe(true)
  // a pan (a drag on empty canvas) and a wheel zoom: the badge goes with the area
  await dragBy(page, await emptyPoint(page, true), 50, 30)
  await expect.poll(near).toBe(true)
  await page.mouse.move(e.x + 100, e.y + 20)
  await page.mouse.wheel(0, -240)
  await settle(page)
  await expect.poll(near).toBe(true)
  // what goes to the agent: the area where it is now on the screen
  await icon(page).click()
  await page.keyboard.type(words)
  const [cx0, cy0] = await cv(page).toClient(gx0, gy0)
  const [cx1, cy1] = await cv(page).toClient(gx1, gy1)
  await box(page).locator('[data-a="send"]').click()
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const m = h.context!.marks![0]
  expect(m.target.kind).toBe('area')
  const sb = m.screen_box!
  for (const [a, b] of [[sb[0], cx0], [sb[1], cy0], [sb[0] + sb[2], cx1], [sb[1] + sb[3], cy1]]) expect(Math.abs(a - b)).toBeLessThanOrEqual(2)
  // 復原 brings the mark back; panned far away, its badge waits at the canvas edge
  await page.locator('.gc-toast').getByRole('button').first().click()
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  await dragBy(page, await emptyPoint(page), 0, 600)
  await dragBy(page, await emptyPoint(page), 0, 600)
  await expect(badge(page, 1)).toHaveClass(/edge/)
  // goTo: the canvas pans back to the area
  await badge(page, 1).click()
  await settle(page)
  await expect(badge(page, 1)).not.toHaveClass(/edge/)
  const cb = (await page.locator('.gc-cv').boundingBox())!
  const [ax, ay] = await cv(page).toClient(gx0, gy0)
  const [bx, by] = await cv(page).toClient(gx1, gy1)
  expect(ax).toBeGreaterThanOrEqual(cb.x)
  expect(ay).toBeGreaterThanOrEqual(cb.y)
  expect(bx).toBeLessThanOrEqual(cb.x + cb.width)
  expect(by).toBeLessThanOrEqual(cb.y + cb.height)
  await expect.poll(near).toBe(true)
})

/** Where a token really is in the composer's field: a hidden copy of the field (every computed
 * property, its text up to the token, then the token) laid over it, scrolled as it is. */
async function tokenRect(page: Page, token: string) {
  return page.locator('.ag textarea').evaluate((ta: HTMLTextAreaElement, tok) => {
    const cs = getComputedStyle(ta)
    const d = document.createElement('div')
    for (const p of cs) d.style.setProperty(p, cs.getPropertyValue(p))
    const r = ta.getBoundingClientRect()
    Object.assign(d.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, margin: '0', visibility: 'hidden', pointerEvents: 'none', overflow: 'scroll', overflowX: 'hidden' })
    if (ta.scrollHeight <= ta.clientHeight) d.style.overflowY = 'hidden'
    const at = ta.value.indexOf(tok)
    d.append(document.createTextNode(ta.value.slice(0, at)))
    const s = document.createElement('span')
    s.textContent = tok
    d.append(s, document.createTextNode(ta.value.slice(at + tok.length)))
    document.body.append(d)
    d.scrollTop = ta.scrollTop
    const b = s.getBoundingClientRect()
    d.remove()
    return { x: b.x, y: b.y, width: b.width, height: b.height }
  }, token)
}

test('each chip lies on its token, on a lower line, unscrolled and scrolled; words beside it still take the caret', async ({ page }) => {
  await open(page)
  await icon(page).click()
  // many lines, one of them long enough to wrap, then a mark: its token is far down
  const lines = Array.from({ length: 14 }, (_, i) => (i === 3 ? 'a long line that wraps around the field more than once, '.repeat(3) : `line ${i + 1}`))
  await page.keyboard.type(lines.join('\n'))
  const at = await title(page, 's:menu')
  await altPress(page, at.x, at.y)
  await page.keyboard.type('the note after it')
  await page.keyboard.press('Enter')
  const ta = box(page).locator('textarea')
  await expect(ta).toHaveValue(/@圖片1 the note after it$/)
  const chip = box(page).locator('.ag-chip[data-n="1"]')
  const close = async () => {
    const c = (await chip.boundingBox())!
    const t = await tokenRect(page, '@圖片1')
    return Math.abs(c.x - t.x) <= 2 && Math.abs(c.y - t.y) <= 2 && Math.abs(c.width - t.width) <= 2
  }
  // unscrolled
  await ta.evaluate((e: HTMLTextAreaElement) => (e.scrollTop = 0))
  await expect.poll(close).toBe(true)
  // scrolled to the bottom, where the token is in view
  await ta.evaluate((e: HTMLTextAreaElement) => (e.scrollTop = e.scrollHeight))
  expect(await ta.evaluate((e: HTMLTextAreaElement) => e.scrollTop)).toBeGreaterThan(0)
  await expect.poll(close).toBe(true)
  // a click on the words after the chip, and on the line above it: the caret goes there, the
  // token stays where it was
  const c = (await chip.boundingBox())!
  const start = (await ta.inputValue()).indexOf('@圖片1')
  await page.mouse.click(c.x + c.width + 30, c.y + c.height / 2)
  expect(await ta.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBeGreaterThan(start + '@圖片1'.length)
  await page.mouse.click(c.x + c.width / 2, c.y - c.height / 2 - 4)
  expect(await ta.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBeLessThan(start)
  await expect(ta).toHaveValue(/@圖片1 the note after it$/)
})
