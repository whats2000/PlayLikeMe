import type { Locator, Page } from '@playwright/test'
import { cv, dragBy, emptyPoint, enter, insp, leave, open as openKit, settle, slider, stepTo, title } from './checklist-kit'
import { atRest, BASE, expect, test, token } from './helpers'
import { caretOf, caretTo, expectText, fieldIn, textOf } from './field'

// Feedback marks (plm2-feedback-marks), in the ticket's wording (zh-TW): 標記 in the composer turns
// marking on (標記中), a click marks a thing, each mark is a line "@圖片N note" in the composer with
// the caret after its chip, and the handoff carries the marks, where the agent's tools find each, and
// each mark's own picture (no picture of the whole panel). A handoff is only recorded by the e2e daemon; each
// test finds its own by unique words and takes it back.
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
interface Handoff {
  id: number
  note: string
  state: string
  shot: boolean
  pics: number[]
  prompt: string | null
  context: { marks?: { n: number; target: { kind: string; frame?: string; box?: unknown[]; ref?: unknown; level?: string }; text: string; address?: string | null }[] } | null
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
const badge = (p: Page, n: number) => p.locator(`[data-badge="${n}"]`)
const toggle = (p: Page) => box(p).locator('[data-a="mark"]')
/** 標記 pressed: 標記中, and the composer stays open */
const markOn = async (p: Page) => {
  await toggle(p).click()
  await expect(toggle(p)).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle(p)).toHaveText('標記中')
  await expect(box(p)).toBeVisible()
}
/** 標記中 pressed again: marking ends, the composer stays */
const markOff = async (p: Page) => {
  await toggle(p).click()
  await expect(toggle(p)).toHaveAttribute('aria-pressed', 'false')
}

test('pick a state node and the frame viewer, then send: the handoff carries 2 marks, their addresses and each one\'s own picture, no screenshot', async ({ page }) => {
  const words = `e2e marks ${Date.now()}`
  sent.push(words)
  await open(page)
  // a step whose frame is kept, shown in the inspector
  await stepTo(page, 2)
  const viewer = insp(page).locator('.fv')
  await expect(viewer.locator('> .fv-stage img')).toBeVisible()
  await icon(page).click()
  await page.keyboard.type(words)
  // 標記: marking on, the composer stays where it is
  await markOn(page)
  // hovering a node outlines it with its name
  const at = await title(page, 's:menu')
  await page.mouse.move(at.x, at.y)
  await expect(page.locator('.mk-hl .mk-name')).toHaveText('menu')
  // 1. the state node: its chip on its own line, the caret right after it, the note typed there
  const before = await cv(page).selected()
  await page.mouse.click(at.x, at.y)
  const ta = fieldIn(box(page))
  await expect(ta).toBeFocused()
  await expectText(ta, `${words}\n@圖片1 `)
  await page.keyboard.type('這個標錯了')
  // marking never selects
  expect(await cv(page).selected()).toEqual(before)
  // 2. the frame viewer
  const fb = (await viewer.boundingBox())!
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await expect(badge(page, 1)).toBeVisible()
  await expect(badge(page, 2)).toBeVisible()
  // Esc: marking ends, the composer stays with a line per mark
  await page.keyboard.press('Escape')
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
  await expectText(ta, `${words}\n@圖片1 這個標錯了\n@圖片2 `)
  // 預覽 says each mark in place: its kind and name, then where the agent's tools find it
  await box(page).getByRole('button', { name: '預覽' }).click()
  const pre = box(page).locator('pre')
  await expect(pre).toContainText('@圖片1（狀態「menu」 · get_handoff_image(<id>, "mark 1") · states.menu） 這個標錯了')
  await expect(pre).toContainText(/@圖片2（畫面 \S+ 上的(框|點)[^）]* · get_handoff_image\(<id>, "mark 2"\) · get_step\("toy-0001", \d+\)）/)
  // each mark names its picture in place; no screenshot, a thumbnail per mark, no 整頁
  await expect(pre).not.toContainText('螢幕截圖')
  await expect(box(page).locator('.pv-imgs figcaption')).toHaveText(['@圖片1', '@圖片2'])
  await expect(box(page).locator('.pv-imgs img')).toHaveCount(2)
  await box(page).locator('[data-a="send"]').click()
  await expect(box(page)).toHaveCount(0)
  await expect(page.locator('.p-toast-message')).toContainText('已交給 Agent')
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const ms = h.context?.marks ?? []
  expect(ms).toHaveLength(2)
  expect(ms[0]).toMatchObject({ n: 1, target: { kind: 'node', ref: { kind: 'state', id: 'menu' } }, text: '這個標錯了' })
  const fm = ms.find((m) => m.target.kind === 'frame')!
  expect(typeof fm.target.frame).toBe('string')
  expect(fm.target.box).toHaveLength(4)
  expect(fm.target.box!.every((v) => typeof v === 'number')).toBe(true)
  // where the agent's tools find each; each one's own picture, and no screenshot
  expect(ms[0].address).toBe('states.menu')
  expect(fm.address).toMatch(/^(get_frame\(".+", box=\[.+\]\)|.+ at \[\d+, \d+\]) · get_step\("toy-0001", \d+\)$/)
  expect(h.shot).toBe(false)
  expect(h.pics).toEqual([1, 2])
  expect(h.prompt).not.toContain('screenshot')
  // the marks went with it
  await expect(badge(page, 1)).toHaveCount(0)
})

test('a badge goes back: the level, the node selected, the composer beside it at its line', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await page.keyboard.type('look')
  await markOn(page)
  const at = await title(page, 's:list')
  await page.mouse.click(at.x, at.y)
  await page.keyboard.type('here')
  await page.keyboard.press('Escape')
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
  await expectText(fieldIn(box(page)), 'look\n@圖片1 here')
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
  // elsewhere: inside another state, where the mark is not on screen and its badge says why
  await enter(page, 'menu')
  await expect(badge(page, 1)).toHaveClass(/away/)
  await expect(badge(page, 1)).toContainText('在第 1 層 →')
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
  const ta = fieldIn(box(page))
  await expect(ta).toBeFocused()
  await expect.poll(() => caretOf(ta)).toBe('look\n@圖片1 here'.length)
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
    // marking stays off, the page did not move under the press, and the composer opened with the
    // caret after the new chip
    expect(await title(page, 's:result')).toEqual(at)
    const ta = fieldIn(box(page))
    await expect(ta).toBeFocused()
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.type('the end')
    await expectText(ta, '@圖片1 the end')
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
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
    await expectText(fieldIn(box(page)), '@圖片1 ')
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
  await expect(viewer.locator('> .fv-stage img')).toBeVisible()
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
  const tb = (await page.locator('.tl-track').boundingBox())!
  await altPress(page, tb.x + tb.width / 3, tb.y + 6)
  await expect(badge(page, 2)).toBeVisible()
  await page.keyboard.press('Escape')
  const tm = (await mine0(page))
  expect(tm.kind).toBe('step')
  for (const n of [1]) {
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
    await expect(viewer.locator('> .fv-stage img')).toBeVisible()
    await expect(badge(page, n)).not.toHaveClass(/away/)
    await page.keyboard.press('Escape')
  }
  // 2. the timeline step: on screen from any step, its badge on that step's x; goTo shows it
  await stepTo(page, 4)
  await expect(badge(page, 2)).not.toHaveClass(/away/)
  await badge(page, 2).click()
  await expect(slider(page)).toHaveAttribute('aria-valuetext', new RegExp(`^#${tm.seq} `))
})

/** the newest mark's kind, and for a step its seq */
async function mine0(page: Page): Promise<{ kind: string; seq: number }> {
  return page.evaluate(() => {
    const raw = sessionStorage.getItem('plm.compose') ?? ''
    const ms = (JSON.parse(raw) as { marks: { target: { kind: string; seq?: number } }[] }).marks
    const tg = ms[ms.length - 1].target
    return { kind: tg.kind, seq: tg.seq ?? -1 }
  })
}

test('a frame mark made on level 1 goes back there from inside a state: what was selected then is selected again', async ({ page }) => {
  await open(page)
  const lt = await title(page, 's:list')
  await page.mouse.click(lt.x, lt.y)
  await settle(page)
  await stepTo(page, 2)
  const selected = await cv(page).selected()
  const viewer = insp(page).locator('.fv')
  await expect(viewer.locator('> .fv-stage img')).toBeVisible()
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
  // marking v2: the words after a mark are typed in the prompt, where Enter is a new line (the
  // demo's), so it goes between the lines only
  for (const k of ['s:menu', 's:list']) {
    const at = await title(page, k)
    await altPress(page, at.x, at.y)
    await page.keyboard.type(`at ${k.slice(2)}`)
    if (k === 's:menu') await page.keyboard.press('Enter')
  }
  await expect(badge(page, 2)).toBeVisible()
  const ta = fieldIn(box(page))
  await expectText(ta, 'look\n@圖片1 at menu\n@圖片2 at list')
  // the caret right after @圖片1: one Backspace takes the token and its mark; the words stay
  await ta.focus()
  await caretTo(ta, 'look\n@圖片1'.length)
  await page.keyboard.press('Backspace')
  await expectText(ta, 'look\nat menu\n@圖片1 at list')
  await expect(badge(page, 2)).toHaveCount(0)
  await expect(badge(page, 1)).toBeVisible()
  // a chip is drawn over each token
  await expect(box(page).locator('.ag-chip[data-n="1"]')).toHaveText('@圖片1')
  await page.keyboard.press('Control+z')
  await expectText(ta, 'look\n@圖片1 at menu\n@圖片2 at list')
  await expect(badge(page, 2)).toBeVisible()
  await page.keyboard.press('Control+y')
  await expectText(ta, 'look\nat menu\n@圖片1 at list')
  await expect(badge(page, 2)).toHaveCount(0)
})

test('marks, their notes and the words survive F5', async ({ page }) => {
  await open(page)
  const at = await title(page, 's:menu')
  await altPress(page, at.x, at.y)
  // (marking v2: typed in the prompt after the chip; no note box for Enter to close)
  await page.keyboard.type('kept over a reload')
  await expect(badge(page, 1)).toBeVisible()
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible({ timeout: 30_000 })
  await settle(page)
  await expect(badge(page, 1)).toBeVisible()
  await expect(badge(page, 1)).not.toHaveClass(/away/)
  await icon(page).click()
  await expectText(fieldIn(box(page)), '@圖片1 kept over a reload')
  // and they go once the composer is emptied
  await fieldIn(box(page)).fill('')
  await expect(badge(page, 1)).toHaveCount(0)
})

test('a box drawn on the canvas stays on its area: the badge follows pans and zooms, it goes as graph units with its own picture, goTo pans back', async ({ page }) => {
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
  // what goes to the agent: the area in graph units (wherever the view is now) and its own picture,
  // cut from the canvas when it was drawn
  await icon(page).click()
  await page.keyboard.type(words)
  await box(page).locator('[data-a="send"]').click()
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const m = h.context!.marks![0]
  expect(m.target.kind).toBe('area')
  const gb = m.target.box as number[]
  for (const [a, b] of [[gb[0], gx0], [gb[1], gy0], [gb[0] + gb[2], gx1], [gb[1] + gb[3], gy1]]) expect(Math.abs(a - b)).toBeLessThanOrEqual(1)
  expect(h.pics).toEqual([1])
  expect(h.shot).toBe(false)
  // 復原 brings the mark back; panned far away, its badge waits at the canvas edge
  await page.locator('.p-toast-message').getByRole('button').first().click()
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

/** Points of a chip that lie outside the field's client box yet still hit the chip: a chip painted
 * outside the field. Hit-testing follows overflow clipping, so a clipped chip hits nothing there. */
async function paintedOutside(page: Page) {
  return fieldIn(box(page)).evaluate((f) => {
    const fr = f.getBoundingClientRect()
    const cx0 = fr.left + f.clientLeft
    const cy0 = fr.top + f.clientTop
    const cx1 = cx0 + f.clientWidth
    const cy1 = cy0 + f.clientHeight
    let bad = 0
    for (const c of f.querySelectorAll('.ag-chip')) {
      const r = c.getBoundingClientRect()
      for (let x = r.left + 1; x < r.right; x += 4)
        for (let y = r.top + 1; y < r.bottom; y += 3) {
          if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) continue
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
          const hit = document.elementFromPoint(x, y)
          if (hit && c.contains(hit)) bad++
        }
    }
    return bad
  })
}
/** every chip's rect, top to bottom */
const chipRects = (page: Page) =>
  fieldIn(box(page)).evaluate((f) => [...f.querySelectorAll('.ag-chip')].map((c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }))
/** the composer has finished growing out of its icon (it opens from 60 %): shown, unscaled, still */
const grown = (p: Page) =>
  expect
    .poll(() => box(p).evaluate((e) => getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).transform === 'none' && e.getAnimations().length === 0))
    .toBe(true)
/** the field's box: its height, whether it scrolls inside */
const fieldBox = (page: Page) =>
  fieldIn(box(page)).evaluate((f) => ({ h: f.getBoundingClientRect().height, scrolls: f.scrollHeight > f.clientHeight + 1, top: f.scrollTop }))
/** the composer's own box scrolls (it never should) */
const boxScrolls = (page: Page) => box(page).evaluate((b) => b.scrollHeight > b.clientHeight + 1 || b.scrollTop > 0)

test('chips are part of the text: never painted outside the field, through typing, undo, growth, scrolling, a box move and a window resize', async ({ page }) => {
  await open(page)
  await icon(page).click()
  const ta = fieldIn(box(page))
  // many lines, one long enough to wrap, then a mark far down
  const lines = Array.from({ length: 14 }, (_, i) => (i === 3 ? 'a long line that wraps around the field more than once, '.repeat(3) : `line ${i + 1}`))
  await page.keyboard.type(lines.join('\n'))
  for (const k of ['s:menu', 's:list']) {
    const at = await title(page, k)
    await altPress(page, at.x, at.y)
    await page.keyboard.type(`note ${k}`)
  }
  await expectText(ta, /@圖片2 note s:list$/)
  await expect.poll(() => paintedOutside(page)).toBe(0)
  // scrolled to the top: the chips at the bottom are clipped, not drawn below the field
  expect((await fieldBox(page)).scrolls).toBe(true)
  await ta.evaluate((e) => (e.scrollTop = 0))
  await expect.poll(() => paintedOutside(page)).toBe(0)
  await ta.evaluate((e) => (e.scrollTop = e.scrollHeight))
  await expect.poll(() => paintedOutside(page)).toBe(0)
  // a chip removed and brought back
  await caretTo(ta, (await textOf(ta)).indexOf('@圖片1') + '@圖片1'.length)
  await page.keyboard.press('Backspace')
  await expect(badge(page, 2)).toHaveCount(0)
  await expect.poll(() => paintedOutside(page)).toBe(0)
  await page.keyboard.press('Control+z')
  await expect(badge(page, 2)).toBeVisible()
  await expect.poll(() => paintedOutside(page)).toBe(0)
  // the field dragged taller by its handle, then shorter
  const fr = (await ta.boundingBox())!
  await page.mouse.move(fr.x + fr.width - 3, fr.y + fr.height - 3)
  await page.mouse.down()
  await page.mouse.move(fr.x + fr.width - 3, fr.y + fr.height + 60, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => paintedOutside(page)).toBe(0)
  // the composer moved by its title bar
  const h = (await box(page).locator('.ag-h').boundingBox())!
  await page.mouse.move(h.x + 40, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x - 160, h.y + h.height / 2 - 40, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => paintedOutside(page)).toBe(0)
  // a narrower window rewraps the lines
  await page.setViewportSize({ width: 900, height: 700 })
  await expect.poll(() => paintedOutside(page)).toBe(0)
  // late fonts: once every face is in, still inside
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => paintedOutside(page)).toBe(0)
})

test('five chips on five lines are disjoint, a gap of at least 1 px between them', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await markOn(page)
  // five things: a click inside a marked thing takes its mark back (marking v2), so each is another
  // thing - the three states, then two steps on the timeline
  for (const k of ['s:menu', 's:list', 's:result']) {
    const at = await title(page, k)
    await page.mouse.click(at.x, at.y)
  }
  const tr = (await slider(page).boundingBox())!
  for (const f of [0.1, 0.9]) await page.mouse.click(tr.x + tr.width * f, tr.y + tr.height / 2)
  await expect.poll(async () => (await chipRects(page)).length).toBe(5)
  const rs = (await chipRects(page)).sort((a, b) => a.y - b.y)
  for (let i = 1; i < rs.length; i++) expect(rs[i].y - (rs[i - 1].y + rs[i - 1].h)).toBeGreaterThanOrEqual(1)
})

/** the composer's lower edge; it glides to a new place, so it is waited for there */
const bottom = async (p: Page) => {
  const b = (await box(p).boundingBox())!
  return b.y + b.height
}
test('the field grows with its text up to 40vh, then scrolls inside; the composer never scrolls and stays in the window', async ({ page }) => {
  await open(page)
  await icon(page).click()
  const ta = fieldIn(box(page))
  const vh = page.viewportSize()!.height
  // measured once it has grown in (it opens at 60 % of its size)
  await grown(page)
  expect(Math.round((await fieldBox(page)).h)).toBeGreaterThanOrEqual(80)
  // six chips: taller than 80 px, nothing hidden inside
  await markOn(page)
  for (const k of ['s:menu', 's:list', 's:result']) {
    const at = await title(page, k)
    await page.mouse.click(at.x, at.y)
    await page.keyboard.type(`the ${k} one`)
    await page.keyboard.press('Enter')
    await page.keyboard.type('and more words on the next line')
  }
  await markOff(page)
  await page.keyboard.press('Enter')
  await page.keyboard.type('x\ny\nz')
  await expect.poll(async () => (await fieldBox(page)).h).toBeGreaterThan(80)
  expect((await fieldBox(page)).scrolls).toBe(false)
  // thirty lines: capped at 40vh, the rest scrolls inside
  await caretTo(ta, (await textOf(ta)).length)
  await page.keyboard.type(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'))
  await expect.poll(async () => Math.abs((await fieldBox(page)).h - vh * 0.4)).toBeLessThanOrEqual(2)
  expect((await fieldBox(page)).scrolls).toBe(true)
  expect(await boxScrolls(page)).toBe(false)
  await expect.poll(() => bottom(page)).toBeLessThanOrEqual(vh - 8 + 0.5)
  // 預覽 on: it gives the room, the composer still never scrolls
  await box(page).locator('[data-a="preview"]').click()
  await expect(box(page).locator('.ag-pv pre')).not.toBeEmpty()
  await page.keyboard.type('\nmore\nand more')
  await expect.poll(() => boxScrolls(page)).toBe(false)
  await expect.poll(() => bottom(page)).toBeLessThanOrEqual(vh - 8 + 0.5)
  // a field dragged taller never shrinks below that height when the words go
  // emptied, the field goes back to 80 px and the box to where it sits for that size: the handle
  // is pressed where it is then
  await ta.fill('')
  await expect.poll(async () => Math.round((await fieldBox(page)).h)).toBe(80)
  await atRest(box(page))
  const fr = (await ta.boundingBox())!
  await page.mouse.move(fr.x + fr.width - 3, fr.y + 77)
  await page.mouse.down()
  await page.mouse.move(fr.x + fr.width - 3, fr.y + 140, { steps: 4 })
  await page.mouse.up()
  const held = (await fieldBox(page)).h
  expect(held).toBeGreaterThan(100)
  await page.keyboard.type('a\nb')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  expect(Math.round((await fieldBox(page)).h)).toBeGreaterThanOrEqual(Math.round(held))
})

test('a chip is dragged to a new place in the text; a click beside a chip puts the caret there; a click on it goes to its mark', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await page.keyboard.type('start')
  for (const k of ['s:menu', 's:list']) {
    const at = await title(page, k)
    await altPress(page, at.x, at.y)
    await page.keyboard.type(`at ${k.slice(2)}`)
  }
  const ta = fieldIn(box(page))
  await expectText(ta, 'start\n@圖片1 at menu\n@圖片2 at list')
  // the second chip dragged before the first word: the token moves, the badge stays
  const c2 = (await box(page).locator('.ag-chip[data-n="2"]').boundingBox())!
  const fr = (await ta.boundingBox())!
  await page.mouse.move(c2.x + c2.width / 2, c2.y + c2.height / 2)
  await page.mouse.down()
  await page.mouse.move(fr.x + 8, fr.y + 12, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => textOf(ta)).toMatch(/^@圖片2/)
  await expect(badge(page, 2)).toBeVisible()
  // a click just after the first chip: the caret right after its token, the text unchanged
  const before = await textOf(ta)
  const c1 = (await box(page).locator('.ag-chip[data-n="1"]').boundingBox())!
  await page.mouse.click(c1.x + c1.width + 6, c1.y + c1.height / 2)
  await expect.poll(() => caretOf(ta)).toBeGreaterThan(before.indexOf('@圖片1') + '@圖片1'.length - 1)
  expect(await textOf(ta)).toBe(before)
})

test('a box drawn around the breadcrumb stays around it when the layout changes', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await markOn(page)
  const crumb = page.locator('[data-region="canvas"] .bc')
  const b0 = (await crumb.boundingBox())!
  // a drag from just outside its top left to just outside its bottom right
  await page.mouse.move(b0.x - 6, b0.y - 6)
  await page.mouse.down()
  await page.mouse.move(b0.x + b0.width + 6, b0.y + b0.height + 6, { steps: 5 })
  await page.mouse.up()
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  /** the box (outlined while its badge is hovered) against the breadcrumb: its edges' offsets */
  const offset = async () => {
    await badge(page, 1).hover()
    const [a, c] = [(await page.locator('.mk-peek').boundingBox())!, (await crumb.boundingBox())!]
    const q = (v: number) => Math.round(v)
    return { l: q(a.x - c.x), t: q(a.y - c.y), r: q(a.x + a.width - c.x - c.width), b: q(a.y + a.height - c.y - c.height), crumbY: q(c.y) }
  }
  const was = await offset()
  for (const [v, want] of [[was.l, -6], [was.t, -6], [was.r, 6], [was.b, 6]]) expect(Math.abs(v - want)).toBeLessThanOrEqual(1)
  await page.mouse.move(5, 300)
  // the review bar slides in above the work area (or the window narrows): the box stays around it
  await page.setViewportSize({ width: 900, height: 700 })
  await settle(page)
  await expect.poll(async () => ({ ...(await offset()), crumbY: 0 })).toEqual({ ...was, crumbY: 0 })
  // it says what it surrounds
  await expect(badge(page, 1)).toHaveAttribute('aria-label', /框 · /)
})

test('every part of the work area, the log and the timeline can be marked, each reaching the agent with its ref; of the title bar only the status and the version chip', async ({ page }) => {
  const words = `e2e parts ${Date.now()}`
  sent.push(words)
  await open(page)
  await stepTo(page, 2)
  await page.locator('[data-log-button]').click()
  await expect(page.locator('[data-region="log"] .evf')).toBeVisible()
  await icon(page).click()
  await page.keyboard.type(words)
  await markOn(page)
  const mid = async (sel: string) => {
    const l = page.locator(sel).first()
    // the inspector scrolls the deciding rule into view: on a slow machine that is while the log still
    // opens, and what is above the rule may then lie under the frame's sash
    await l.scrollIntoViewIfNeeded()
    const r = (await l.boundingBox())!
    return { x: r.x + Math.min(r.width / 2, 30), y: r.y + r.height / 2 }
  }
  /** hover names it, a click marks it */
  const mark = async (sel: string, n: number) => {
    let at = { x: 0, y: 0 }
    // (measured again while the layout is still moving, on a slow machine)
    await expect(async () => {
      at = await mid(sel)
      await page.mouse.move(at.x, at.y)
      await expect(page.locator('.mk-hl .mk-name')).not.toHaveText('', { timeout: 1000 })
    }).toPass({ timeout: 10_000 })
    await page.mouse.click(at.x, at.y)
    await expect(badge(page, n)).toBeVisible()
  }
  await mark('[data-region="canvas"] .bc', 1)
  await mark('[data-region="inspector"] .ih .ih-t', 2)
  await mark('[data-region="inspector"] .ib .sec', 3)
  // a rule row's button is marked, not opened or closed
  const rh = page.locator('[data-region="inspector"] .rh').first()
  const open0 = await rh.getAttribute('aria-expanded')
  await mark('[data-region="inspector"] .rh', 4)
  expect(await rh.getAttribute('aria-expanded')).toBe(open0)
  await mark('[data-region="inspector"] .rules .ru.open .cd', 5)
  await mark('[data-region="log"] .evf', 6)
  const tr = (await page.locator('.tl-track').boundingBox())!
  await page.mouse.click(tr.x + tr.width / 2, tr.y + tr.height / 2)
  await expect(badge(page, 7)).toBeVisible()
  // the frame viewer: the labelled box under the pointer, else a point in frame pixels
  const fv = (await page.locator('[data-region="inspector"] .fv').boundingBox())!
  await page.mouse.click(fv.x + fv.width / 2, fv.y + fv.height / 2)
  await expect(badge(page, 8)).toBeVisible()
  // of the title bar, the status and the version chip are marked (the chip's versions do not open)
  await mark('[data-region="titlebar"] .st', 9)
  await mark('[data-region="titlebar"] .vc', 10)
  await mark('.ov', 11)
  await expect(page.locator('.p-popover')).toHaveCount(0)
  // the rest of the title bar is not: the run picker stays a run picker
  const rp = await mid('[data-region="titlebar"] .scn')
  await page.mouse.move(rp.x, rp.y)
  await expect(page.locator('.mk-hl')).toHaveCount(0)
  await markOff(page)
  await box(page).locator('[data-a="send"]').click()
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const ts = (h.context?.marks ?? []).map((m) => m.target as { kind: string; ref?: string })
  expect(ts.map((t) => t.kind)).toEqual(['dom', 'dom', 'dom', 'dom', 'dom', 'dom', 'step', 'frame', 'dom', 'dom', 'dom'])
  expect(ts[10].ref).toBe('overview')
  expect(ts[8].ref).toBe('status')
  expect(ts[9].ref).toBe('versions')
  const fm = ts[7] as { label?: string; at?: number[] }
  expect(typeof fm.label === 'string' || fm.at?.length === 2).toBe(true)
  expect(ts[0].ref).toBe('breadcrumb')
  expect(ts[1].ref).toBe('inspector-header')
  expect(ts[2].ref).toMatch(/^section:/)
  expect(ts[3].ref).toMatch(/^rule:(states\.\w+\.events|global_events|on_unknown)\.\w+@\d+$/)
  expect(ts[4].ref).toMatch(/^cond:.+\.conditions\[\d+\]@\d+$/)
  expect(ts[5].ref).toBe('log-header')
  expect(ts[6].ref).toMatch(/^#\d+$/)
})

test('while marking, a mark stays outlined on its thing after the pointer leaves and through a pan; a click inside it takes it back', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await markOn(page)
  // a box drawn on empty canvas, then the pointer goes away
  const e = await emptyPoint(page)
  await page.mouse.move(e.x, e.y)
  await page.mouse.down()
  await page.mouse.move(e.x + 80, e.y + 50, { steps: 4 })
  await page.mouse.up()
  await expect(badge(page, 1)).toBeVisible()
  await page.mouse.move(5, 300)
  await expect(page.locator('.mk-hl')).toHaveCount(0)
  const outline = page.locator('.mk-o[data-mark-n="1"]')
  await expect(outline).toBeVisible()
  const o = (await outline.boundingBox())!
  expect(Math.abs(o.x - e.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(o.width - 80)).toBeLessThanOrEqual(3)
  // a wheel zoom: the outline goes with the box, its badge on its corner. The pointer is just below
  // and left of the box (the first empty canvas is in the canvas' top-left corner, so a zoom about
  // a point to its right would push the box out past the window's edge, where the badge is held in)
  await page.mouse.move(e.x - 10, e.y + 70)
  await page.mouse.wheel(0, -240)
  await settle(page)
  const z = (await outline.boundingBox())!
  const b = (await badge(page, 1).boundingBox())!
  expect(z.width).toBeGreaterThan(o.width + 10)
  expect(z.x).toBeGreaterThan(o.x + 1)
  expect(Math.abs(b.x + 10 - z.x)).toBeLessThanOrEqual(3)
  expect(Math.abs(b.y + 10 - z.y)).toBeLessThanOrEqual(3)
  // a click inside the box takes it back: outline and badge both go
  await page.mouse.click(z.x + z.width / 2, z.y + z.height / 2)
  await expect(badge(page, 1)).toHaveCount(0)
  await expect(outline).toHaveCount(0)
})

test('a mark whose chip is deleted leaves 預覽 and the handoff; Ctrl+Z brings it back to both', async ({ page }) => {
  const words = `e2e chip gone ${Date.now()}`
  sent.push(words)
  await open(page)
  await icon(page).click()
  const at = await title(page, 's:menu')
  await altPress(page, at.x, at.y)
  const ta = fieldIn(box(page))
  await expectText(ta, /@圖片1/)
  await box(page).locator('[data-a="preview"]').click()
  const caps = box(page).locator('.ag-pv .pv-imgs figcaption')
  await expect(caps).toHaveText(['@圖片1'])
  // the prompt cleared: the mark's picture leaves 預覽 at once
  await ta.focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await expectText(ta, '')
  await expect(badge(page, 1)).toHaveCount(0)
  await expect(caps).toHaveCount(0)
  // Ctrl+Z: the chip, the badge and the picture come back together
  await page.keyboard.press('Control+z')
  await expectText(ta, /@圖片1/)
  await expect(badge(page, 1)).toBeVisible()
  await expect(caps).toHaveText(['@圖片1'])
  // deleted again and words sent instead: the handoff has no mark
  await page.keyboard.press('Control+a')
  await page.keyboard.type(words)
  await box(page).locator('[data-a="send"]').click()
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  expect(h.context?.marks ?? []).toEqual([])
})

test('標記 is off at first and not remembered: on is 標記中 with the composer open; a second press, Esc, or closing the composer end it', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await expect(toggle(page)).toHaveText('標記')
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.mk-w, .mk-bar')).toHaveCount(0)
  await markOn(page)
  await markOff(page)
  await markOn(page)
  await fieldIn(box(page)).focus()
  await page.keyboard.press('Escape')
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(box(page)).toBeVisible()
  await markOn(page)
  await box(page).locator('[data-a="close"]').click()
  await expect(box(page)).toHaveCount(0)
  await icon(page).click()
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
  // Esc with marking off closes the composer
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
})

test('a box drag fades the composer out from 4 px and lets the pointer through; release brings it back, the caret after the new chip; Esc drops the box', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await markOn(page)
  const e = await emptyPoint(page)
  const ag = box(page)
  await page.mouse.move(e.x, e.y)
  await page.mouse.down()
  await page.mouse.move(e.x + 2, e.y + 2)
  await expect(ag).not.toHaveClass(/ghost/)
  await page.mouse.move(e.x + 90, e.y + 60, { steps: 5 })
  await expect(ag).toHaveClass(/ghost/)
  await expect.poll(() => ag.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.05)
  expect(await ag.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none')
  await page.mouse.up()
  await expect(ag).not.toHaveClass(/ghost/)
  const ta = fieldIn(ag)
  await expectText(ta, '@圖片1 ')
  await expect(ta).toBeFocused()
  await expect.poll(() => caretOf(ta)).toBe('@圖片1 '.length)
  // Esc mid-drag: the box goes, the composer comes back, marking stays, the release adds nothing
  await page.mouse.move(e.x + 10, e.y + 120)
  await page.mouse.down()
  await page.mouse.move(e.x + 90, e.y + 190, { steps: 5 })
  await expect(ag).toHaveClass(/ghost/)
  await page.keyboard.press('Escape')
  await expect(ag).not.toHaveClass(/ghost/)
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.up()
  await expect(badge(page, 2)).toHaveCount(0)
  // a single click mark never fades it
  const at = await title(page, 's:menu')
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await expect(ag).not.toHaveClass(/ghost/)
  await page.mouse.up()
  await expect(badge(page, 2)).toBeVisible()
  await expectText(ta, '@圖片1 \n@圖片2 ')
})

test('removing a mark: its chip deleted, clicked again while 標記中 (the tip says so), or Alt+clicked; Ctrl+Z brings mark and chip back, the rest renumbered', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await markOn(page)
  const a = await title(page, 's:menu')
  const b = await title(page, 's:list')
  await page.mouse.click(a.x, a.y)
  await page.keyboard.type('first')
  await page.mouse.click(b.x, b.y)
  const ta = fieldIn(box(page))
  await expectText(ta, '@圖片1 first\n@圖片2 ')
  // clicked again while 標記中
  await page.mouse.move(a.x + 2, a.y + 2)
  await expect(page.locator('.mk-hl .mk-name')).toHaveText('再點一下取消 @圖片1')
  await page.mouse.click(a.x + 2, a.y + 2)
  await expectText(ta, '@圖片1 ')
  await ta.focus()
  await page.keyboard.press('Control+z')
  await expectText(ta, '@圖片1 first\n@圖片2 ')
  await expect(badge(page, 2)).toBeVisible()
  // Alt+click with marking off
  await markOff(page)
  await altPress(page, b.x, b.y)
  await expect(badge(page, 2)).toHaveCount(0)
  await ta.focus()
  await page.keyboard.press('Control+z')
  await expect(badge(page, 2)).toBeVisible()
})

test('the composer moves by its title bar only, stays there for the session, is kept on screen, and a double-click gives it back', async ({ page }) => {
  await open(page)
  await icon(page).click()
  const ag = box(page)
  // where it is once it has grown in from its icon (it opens at 60 %)
  await grown(page)
  const b0 = (await ag.boundingBox())!
  const h = (await ag.locator('.ag-h').boundingBox())!
  // 250 px down, or up when it sits low (it opens where it covers no mark: at 1200 x 800, low on the
  // canvas), so the whole move stays in the window
  const dy = b0.y + b0.height + 250 <= 800 - 8 ? 250 : -250
  await page.mouse.move(h.x + 40, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + 40 - 300, h.y + h.height / 2 + dy, { steps: 8 })
  await page.mouse.up()
  const b1 = (await ag.boundingBox())!
  expect(Math.abs(b1.x - (b0.x - 300))).toBeLessThanOrEqual(2)
  expect(Math.abs(b1.y - (b0.y + dy))).toBeLessThanOrEqual(2)
  expect(await page.evaluate(() => sessionStorage.getItem('plm.composerAt'))).not.toBeNull()
  // the prompt is no handle
  const t = (await fieldIn(ag).boundingBox())!
  await page.mouse.move(t.x + 30, t.y + 20)
  await page.mouse.down()
  await page.mouse.move(t.x + 130, t.y + 120, { steps: 4 })
  await page.mouse.up()
  expect((await ag.boundingBox())!.x).toBeCloseTo(b1.x, 0)
  // a click on it while marking marks nothing
  await markOn(page)
  await page.mouse.click(t.x + 30, t.y + 20)
  await expect(badge(page, 1)).toHaveCount(0)
  await page.keyboard.press('Escape')
  // closed and opened: where it was put
  await ag.locator('[data-a="close"]').click()
  await icon(page).click()
  await grown(page)
  expect((await ag.boundingBox())!.x).toBeCloseTo(b1.x, 0)
  // a new mark does not move it
  const m = await title(page, 's:result')
  await altPress(page, m.x, m.y)
  await expect(badge(page, 1)).toBeVisible()
  expect((await ag.boundingBox())!.x).toBeCloseTo(b1.x, 0)
  // a small window keeps it on screen; it goes back when there is room
  await page.setViewportSize({ width: 700, height: 600 })
  await expect.poll(async () => { const r = (await ag.boundingBox())!; return r.x + r.width <= 700 - 7 && r.y + r.height <= 600 - 7 }).toBe(true)
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect.poll(async () => Math.round((await ag.boundingBox())!.x)).toBe(Math.round(b1.x))
  // a double-click on the title bar: back to its own place
  const h2 = (await ag.locator('.ag-h').boundingBox())!
  // once the canvas has refit to the window: its own place is worked out against where the marks are
  await settle(page)
  await page.mouse.dblclick(h2.x + 40, h2.y + h2.height / 2)
  await expect.poll(async () => Math.round((await ag.boundingBox())!.x)).toBe(Math.round(b0.x))
  expect(await page.evaluate(() => sessionStorage.getItem('plm.composerAt'))).toBeNull()
})

test('a chip click goes to its mark from level 2 and flashes it; a thing under a placed composer is panned out; a gone one says why', async ({ page }) => {
  await open(page)
  await icon(page).click()
  const at = await title(page, 's:list')
  await altPress(page, at.x, at.y)
  await expect(badge(page, 1)).toBeVisible()
  await enter(page, 'menu')
  await box(page).locator('.ag-chip[data-n="1"]').click()
  await expect.poll(() => cv(page).level()).toBe('states')
  await expect(page.locator('.mk-flash')).toHaveCount(1)
  await expect(badge(page, 1)).not.toHaveClass(/away/)
  // the composer dragged over the mark: a chip click pans the canvas, the composer stays
  const ag = box(page)
  // what is measured stands still first: the view, and the box gliding after its mark or its drag
  const rest = () => atRest(ag)
  await settle(page)
  await rest()
  const nr = (await cv(page).nodeRect('s:list'))!
  const h = (await ag.locator('.ag-h').boundingBox())!
  const b = (await ag.boundingBox())!
  await page.mouse.move(h.x + 40, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + 40 + (nr.x - b.x) - 20, h.y + h.height / 2 + (nr.y - b.y) - 20, { steps: 8 })
  await page.mouse.up()
  await rest()
  const placed = (await ag.boundingBox())!
  await ag.locator('.ag-chip[data-n="1"]').click()
  await settle(page)
  const after = (await cv(page).nodeRect('s:list'))!
  const meets = after.x < placed.x + placed.width && after.x + after.width > placed.x && after.y < placed.y + placed.height && after.y + after.height > placed.y
  expect(meets).toBe(false)
  // (a place between pixels is rounded once it is put down)
  expect(Math.abs((await ag.boundingBox())!.x - placed.x)).toBeLessThanOrEqual(1)
  // arrow keys pass over the chip without going anywhere
  const view = await cv(page).view()
  const ta = fieldIn(ag)
  await ta.focus()
  await caretTo(ta, 0)
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  expect(await cv(page).view()).toEqual(view)
  // hovering a chip peeks at its picture (the pointer is still where it clicked the chip, which put
  // the peek away: it comes onto the chip again)
  await page.mouse.move(0, 0)
  await ag.locator('.ag-chip[data-n="1"]').hover()
  await expect(page.locator('.ag-card')).toBeVisible()
})

test('預覽 opens at once with the text and each mark\'s picture, the composer never leaves; a picture opens at its own size, Esc closes only it', async ({ page }) => {
  await open(page)
  await icon(page).click()
  const at = await title(page, 's:menu')
  await altPress(page, at.x, at.y)
  const ag = box(page)
  await ag.evaluate((el) => {
    ;(window as unknown as { gone: number }).gone = 0
    new MutationObserver(() => {
      if (!el.isConnected || getComputedStyle(el).display === 'none') (window as unknown as { gone: number }).gone++
    }).observe(document.body, { childList: true, subtree: true, attributes: true })
  })
  await ag.locator('[data-a="preview"]').click()
  await expect(ag.locator('.ag-pv pre')).not.toBeEmpty()
  // one picture: the mark's own (no 整頁), there at once - nothing of the panel is drawn now
  await expect(ag.locator('.pv-imgs figure')).toHaveCount(1)
  await expect(ag.locator('.pv-imgs .pv-wait')).toHaveCount(0, { timeout: 2_000 })
  expect(await page.evaluate(() => (window as unknown as { gone: number }).gone)).toBe(0)
  const fig = ag.locator('.pv-imgs figure').first()
  // (PrimeVue Image: the thumbnail's button opens its preview)
  const thumb = fig.locator('button.p-image-preview-mask')
  await expect(thumb).toHaveAttribute('aria-label', /點一下看原尺寸 · Esc 關閉/)
  await fig.click()
  const z = page.locator('.pv-zoom .pv-zoom-img')
  await expect(z).toBeVisible()
  // stored at device px (the pixel ratio, at most 2), shown at its own css size (once its entry ends)
  const off = () => z.evaluate((el: HTMLImageElement) => Math.abs(el.naturalWidth / Math.min(2, Math.max(1, devicePixelRatio)) - el.getBoundingClientRect().width))
  await expect.poll(off).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.pv-zoom')).toHaveCount(0)
  await expect(ag).toBeVisible()
  await expect(thumb).toBeFocused()
  await page.keyboard.press('Enter')
  // the picture itself is up: PrimeVue's Image shows its mask 25 ms before its preview, and a click
  // in that gap is undone by its own timer
  await expect(z).toBeVisible()
  await page.mouse.click(10, 10)
  await expect(page.locator('.pv-zoom')).toHaveCount(0)
  await expect(thumb).toBeFocused()
  await page.keyboard.press(' ')
  await expect(page.locator('.pv-zoom')).toBeVisible()
  // a click on the picture itself closes it too, and marks nothing
  await z.click()
  await expect(page.locator('.pv-zoom')).toHaveCount(0)
  await expect(ag).toBeVisible()
  await expect(badge(page, 2)).toHaveCount(0)
  // 預覽 open: a new mark shows at once, its chip deleted takes its picture away
  const b = await title(page, 's:list')
  await altPress(page, b.x, b.y)
  await expect(ag.locator('.pv-imgs figcaption')).toHaveText(['@圖片1', '@圖片2'])
  await fieldIn(ag).focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(ag.locator('.pv-imgs figcaption')).toHaveText(['@圖片1'])
})

test.describe('on a 200% display', () => {
  test.use({ deviceScaleFactor: 2 })
  test('a mark\'s peek, its 預覽 picture and the zoom are stored at device px: never scaled up by the browser', async ({ page }) => {
    await open(page)
    await icon(page).click()
    const at = await title(page, 's:menu')
    await altPress(page, at.x, at.y)
    const ag = box(page)
    // the peek: at least as many px as it is shown in, times 2
    await ag.locator('.ag-chip[data-n="1"]').hover()
    const peek = page.locator('.ag-card img')
    await expect.poll(() => peek.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0)
    const [pn, pw, ph, pnh] = await peek.evaluate((e: HTMLImageElement) => {
      const r = e.getBoundingClientRect()
      return [e.naturalWidth, r.width, r.height, e.naturalHeight]
    })
    // object-fit: contain - the picture fills one side of the box
    expect(pn >= pw * 2 - 1 || pnh >= ph * 2 - 1).toBe(true)
    // 預覽: the mark's own picture is at least twice the node's css width, and there is no other
    const nr = (await cv(page).nodeRect('s:menu'))!
    await ag.locator('[data-a="preview"]').click()
    await expect(ag.locator('.pv-imgs .pv-wait')).toHaveCount(0, { timeout: 2_000 })
    await expect(ag.locator('.pv-imgs figure')).toHaveCount(1)
    const pic = ag.locator('.pv-imgs figure').first().locator('img')
    expect(await pic.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThanOrEqual(Math.floor(nr.width * 2))
  })
})

test('a mark on another level waits beside the breadcrumb on its centre line: 在第 1 層 →, crumb, badge and tag centres within 1 px', async ({ page }) => {
  await open(page)
  const at = await title(page, 's:list')
  await altPress(page, at.x, at.y)
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  await enter(page, 'menu')
  await expect(badge(page, 1)).toHaveClass(/away/)
  const tag = badge(page, 1).locator('.mk-why')
  await expect(tag).toHaveText('在第 1 層 →')
  const mid = async (l: import('@playwright/test').Locator) => { const r = (await l.boundingBox())!; return r.y + r.height / 2 }
  const crumb = await mid(page.locator('[data-region="canvas"] .bc'))
  const b = await mid(badge(page, 1))
  expect(Math.abs(crumb - b)).toBeLessThanOrEqual(1)
  expect(Math.abs(b - (await mid(tag)))).toBeLessThanOrEqual(1)
})

// plm2-handoff-noshot: the agent's tools take a scenario path, get_step or get_frame; a panel name
// such as 任何時候 means nothing to them, so each mention adds where they find the thing
test('each mention adds where the agent\'s tools find it: the Any time lane, an event in it, a level-2 node, a timeline step, a log line', async ({ page }) => {
  await open(page)
  await stepTo(page, 2)
  await page.locator('[data-log-button]').click()
  await expect(page.locator('[data-region="log"] .evf')).toBeVisible()
  await icon(page).click()
  // the Any time lane (opened first when folded), then an event in it
  let lane = (await cv(page).groupTitle('g:any'))!
  if (lane.folded) {
    await page.mouse.click(lane.x + 8, lane.y + lane.height / 2)
    await page.mouse.move(2, 2)
    await settle(page)
    lane = (await cv(page).groupTitle('g:any'))!
  }
  await altPress(page, lane.x + lane.width - 16, lane.y + lane.height / 2)
  await expect(badge(page, 1)).toBeVisible()
  const ev = (await cv(page).nodeRect('e:close_popup'))!
  await altPress(page, ev.x + ev.width / 2, ev.y + ev.height / 2)
  await expect(badge(page, 2)).toBeVisible()
  // a log line and a timeline step: get_step of the run
  const row = page.locator('[data-region="log"] [role="treeitem"][data-mark^="log:"]').last()
  const rb = (await row.boundingBox())!
  await altPress(page, rb.x + 40, rb.y + rb.height / 2)
  await expect(badge(page, 3)).toBeVisible()
  const tr = (await page.locator('.tl-track').boundingBox())!
  await altPress(page, tr.x + tr.width / 2, tr.y + tr.height / 2)
  await expect(badge(page, 4)).toBeVisible()
  // inside menu: a condition node
  await enter(page, 'menu')
  const n = (await cv(page).nodeRect('n:start:conditions:0'))!
  await altPress(page, n.x + n.width / 2, n.y + n.height / 2)
  await expect(badge(page, 5)).toBeVisible()
  await box(page).getByRole('button', { name: '預覽' }).click()
  const pre = box(page).locator('pre')
  await expect(pre).toContainText('@圖片1（群組「任何時候」 · get_handoff_image(<id>, "mark 1") · global_events, on_unknown）')
  await expect(pre).toContainText('@圖片2（任何時候的事件「close_popup」 · get_handoff_image(<id>, "mark 2") · global_events.close_popup）')
  await expect(pre).toContainText(/@圖片3（.+ · get_handoff_image\(<id>, "mark 3"\) · get_step\("toy-0001", \d+\)）/)
  await expect(pre).toContainText(/@圖片4（時間軸第 #\d+ 步 · get_handoff_image\(<id>, "mark 4"\) · get_step\("toy-0001", \d+\)）/)
  await expect(pre).toContainText('@圖片5（節點「start · conditions 1」 · get_handoff_image(<id>, "mark 5") · states.menu.events.start.conditions[0]）')
  // one picture per mark, no 整頁
  await expect(box(page).locator('.pv-imgs figcaption')).toHaveText(['@圖片1', '@圖片2', '@圖片3', '@圖片4', '@圖片5'])
})

// handoff v4 (plm2-handoff-noshot): a point on the frame viewer off the picture marks the whole
// frame; every frame mark says its step, the step it was shown at, and the zoom; the inspector's
// header says what it shows, the status what stopped the run; <rules> asks before guessing
test('handoff v4: the whole frame, a zoomed point, an earlier step\'s frame, the inspector header and the status say where they are', async ({ page }) => {
  const words = `e2e v4 ${Date.now()}`
  sent.push(words)
  await open(page)
  await stepTo(page, 2)
  const viewer = insp(page).locator('.fv')
  await expect(viewer.locator('> .fv-stage img')).toBeVisible()
  await icon(page).click()
  await page.keyboard.type(words)
  await markOn(page)
  // 1. the viewer's border, off the picture: 整張畫面 #2, outlined as the viewer
  let fb = (await viewer.boundingBox())!
  await page.mouse.move(fb.x + 1, fb.y + 1)
  await expect(page.locator('.mk-hl .mk-name')).toHaveText('整張畫面 #2')
  const hl = (await page.locator('.mk-hl').boundingBox())!
  expect(Math.abs(hl.width - fb.width)).toBeLessThan(3)
  await page.mouse.click(fb.x + 1, fb.y + 1)
  await expect(badge(page, 1)).toBeVisible()
  // inside the picture a click is still a point (the whole frame is not taken back)
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await expect(badge(page, 2)).toBeVisible()
  await expect(badge(page, 1)).toBeVisible()
  // 2. zoomed in: a point says the part of the frame shown
  await markOff(page)
  await page.mouse.move(fb.x + fb.width / 3, fb.y + fb.height / 3)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120)
  await page.waitForTimeout(400)
  await markOn(page)
  fb = (await viewer.boundingBox())!
  await page.mouse.click(fb.x + fb.width / 3 + 7, fb.y + fb.height / 3 + 5)
  await expect(badge(page, 3)).toBeVisible()
  // 3. the inspector header (it shows the step's state, result) and the title bar's status
  const ih = (await insp(page).locator('.ih .ih-t').boundingBox())!
  await page.mouse.click(ih.x + 10, ih.y + ih.height / 2)
  await expect(badge(page, 4)).toBeVisible()
  const st = (await page.locator('[data-region="titlebar"] .st').boundingBox())!
  await page.mouse.click(st.x + 10, st.y + st.height / 2)
  await expect(badge(page, 5)).toBeVisible()
  // 4. step #5 has no frame of its own: it shows #4's
  await markOff(page)
  await stepTo(page, 5)
  fb = (await viewer.boundingBox())!
  // fitted again first (the zoom is kept across steps)
  await page.mouse.dblclick(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await page.waitForTimeout(400)
  await markOn(page)
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2)
  await expect(badge(page, 6)).toBeVisible()
  await markOff(page)
  await box(page).getByRole('button', { name: '預覽' }).click()
  const pre = box(page).locator('pre')
  const F = /run\/toy-0001\/[0-9a-f]+/.source
  await expect(pre).toContainText(new RegExp(`@圖片1（整張畫面 #2 · get_handoff_image\\(<id>, "mark 1"\\) · get_step\\("toy-0001", 2\\)）`))
  await expect(pre).toContainText(new RegExp(`@圖片2（畫面 ${F} 上的(點|框)[^）]* · get_handoff_image\\(<id>, "mark 2"\\) · get_step\\("toy-0001", 2\\)）`))
  await expect(pre).toContainText(new RegExp(`@圖片3（[^）]* · get_handoff_image\\(<id>, "mark 3"\\) · get_step\\("toy-0001", 2\\) · 放大到 \\[\\d+, \\d+, \\d+, \\d+\\]）`))
  await expect(pre).toContainText(/@圖片4（[^）]*（inspector-header） · get_handoff_image\(<id>, "mark 4"\) · states\.result）/)
  await expect(pre).toContainText(/@圖片5（[^）]*（status） · get_handoff_image\(<id>, "mark 5"\) · get_status\(\); stopped: [^）]+）/)
  await expect(pre).toContainText(new RegExp(`@圖片6（[^）]* · get_handoff_image\\(<id>, "mark 6"\\) · get_step\\("toy-0001", 4\\) · 顯示於 #5，畫面來自 #4）`))
  // the rules ask before guessing
  await expect(pre).toContainText('不清楚作者指的是哪一個、或想怎麼改時，先在這個對話裡問作者，再提出草稿。')
  await box(page).locator('[data-a="send"]').click()
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const wm = h.context!.marks![0]
  expect(wm.target).toMatchObject({ kind: 'frame', whole: true, step: 2 })
  expect(h.pics).toContain(1)
})

test('a wire is a mark on both levels: outlined and named a ↔ b, its address the events it carries, its picture the canvas around it; a second click takes it back', async ({ page }) => {
  type C = { __plm: { canvas: {
    wires(): { obs: boolean; a: string; b: string }[]
    wires2(): { a: string; b: string }[]
    nodeRect(k: string): { hidden?: boolean } | null
    wirePoint(a: string, b: string, t?: number): [number, number] | null
  } } }
  const words = `e2e wire ${Date.now()}`
  sent.push(words)
  await open(page)
  await icon(page).click()
  await page.keyboard.type(words)
  await markOn(page)
  // level 1: a declared wire
  const w1 = (await page.evaluate(() => (window as unknown as C).__plm.canvas.wires())).find((w) => !w.obs)!
  const p1 = (await page.evaluate(([a, b]) => (window as unknown as C).__plm.canvas.wirePoint(a, b, 0.3), [w1.a, w1.b]))!
  await page.mouse.move(p1[0], p1[1])
  await expect(page.locator('.mk-hl .mk-name')).toHaveText(`${w1.a} ↔ ${w1.b}`)
  await page.mouse.click(p1[0], p1[1])
  await expect(badge(page, 1)).toBeVisible()
  // clicked again while marking: taken back; a third click marks it again
  await page.mouse.click(p1[0], p1[1])
  await expect(badge(page, 1)).toHaveCount(0)
  await page.mouse.click(p1[0], p1[1])
  await expect(badge(page, 1)).toBeVisible()
  // level 2: a wire between two nodes inside the state the level-1 wire starts from
  await markOff(page)
  await enter(page, w1.a)
  // a wire inside an unfolded event (a folded event's wires are not drawn)
  const w2 = (await page.evaluate(() => {
    const c = (window as unknown as C).__plm.canvas
    return c.wires2().find((w) => !c.nodeRect(w.a)?.hidden && !c.nodeRect(w.b)?.hidden)
  }))!
  expect(w2).toBeTruthy()
  const p2 = (await page.evaluate(([a, b]) => (window as unknown as C).__plm.canvas.wirePoint(a, b, 0.5), [w2.a, w2.b]))!
  await markOn(page)
  await page.mouse.move(p2[0], p2[1])
  await expect(page.locator('.mk-hl .mk-name')).toHaveText(/ ↔ /)
  await page.mouse.click(p2[0], p2[1])
  await expect(badge(page, 2)).toBeVisible()
  await markOff(page)
  await box(page).getByRole('button', { name: '預覽' }).click()
  const pre = box(page).locator('pre')
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await expect(pre).toContainText(new RegExp(`@圖片1（連線「${esc(w1.a)} ↔ ${esc(w1.b)}」 · get_handoff_image\\(<id>, "mark 1"\\) · (states|global_events|on_unknown)[^）]+）`))
  await expect(pre).toContainText(/@圖片2（連線「[^」]+ ↔ [^」]+」 · get_handoff_image\(<id>, "mark 2"\) · (states|global_events)[^）]+）/)
  await box(page).locator('[data-a="send"]').click()
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  expect(h.context!.marks!.map((m) => m.target.kind)).toEqual(['wire', 'wire'])
  expect(h.pics).toEqual([1, 2])
})

test('a box drawn around the open incident flyout\'s fields marks the flyout, and its picture is the fields, not the canvas under it', async ({ page }) => {
  const words = `e2e flyout mark ${Date.now()}`
  sent.push(words)
  await open(page, 1200)
  await stepTo(page, 6)
  await insp(page).locator('.alert .inc-rep').click()
  const fly = page.locator('#incident-flyout')
  await expect(fly).toHaveClass(/\bon\b/)
  // the slide has played: the flyout sits against the inspector
  const ib = (await insp(page).boundingBox())!
  await expect.poll(async () => Math.round((await fly.boundingBox())!.x + (await fly.boundingBox())!.width)).toBe(Math.round(ib.x))
  const kv = fly.locator('.kv')
  const k = (await kv.boundingBox())!
  await icon(page).click()
  await page.keyboard.type(words)
  await markOn(page)
  // the owner's case: a drag round the fields, over the canvas side of the window
  await page.mouse.move(k.x - 4, k.y - 4)
  await page.mouse.down()
  await page.mouse.move(k.x + k.width + 4, k.y + k.height + 4, { steps: 5 })
  await page.mouse.up()
  await expect(badge(page, 1)).toBeVisible()
  await page.keyboard.press('Escape')
  // 預覽: its words and its picture
  await box(page).getByRole('button', { name: '預覽' }).click()
  await expect(box(page).locator('pre')).toContainText('種類')
  await expect(box(page).locator('pre')).not.toContainText('畫布')
  const pic = box(page).locator('.pv-imgs img')
  await expect(pic).toHaveCount(1)
  // the picture has the fields' proportions (a strip of rows), not the canvas's or the whole flyout's
  const ratio = await pic.evaluate(async (i) => {
    const im = i as HTMLImageElement
    await im.decode()
    return im.naturalWidth / im.naturalHeight
  })
  const want = (k.width + 8) / (k.height + 8)
  expect(Math.abs(ratio - want) / want).toBeLessThan(0.08)
  await box(page).locator('[data-a="send"]').click()
  await expect(box(page)).toHaveCount(0)
  await expect.poll(async () => (await mine(page, words)).length, { timeout: 15_000 }).toBe(1)
  const [h] = await mine(page, words)
  const t = h.context!.marks![0].target as { kind: string; ref: string; name: string }
  expect(t.kind).toBe('around')
  expect(t.ref).toMatch(/^incident-kv:/)
  expect(t.name).toContain('種類')
  expect(h.pics).toEqual([1])
})

test('a click on a picture of the open incident report marks that step\'s whole frame, at its own size', async ({ page }) => {
  await open(page, 1200)
  await stepTo(page, 6)
  await insp(page).locator('.alert .inc-rep').click()
  const fly = page.locator('#incident-flyout')
  await expect(fly).toHaveClass(/\bon\b/)
  await icon(page).click()
  await markOn(page)
  const row = fly.locator('button.rep-t').first()
  await expect.poll(async () => (await row.boundingBox())!.x).toBeGreaterThan(0)
  const r = (await row.boundingBox())!
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
  await expect(page.locator('.mk-hl .mk-name')).toContainText('整張畫面 #3')
  // outlined on the picture itself
  const hl = (await page.locator('.mk-hl').boundingBox())!
  expect(Math.abs(hl.x - r.x)).toBeLessThan(4)
  expect(Math.abs(hl.width - r.width)).toBeLessThan(8)
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
  await expect(badge(page, 1)).toBeVisible()
  // marking picked nothing: the screen under it was not chosen, the flyout still out
  await expect(fly).toHaveClass(/\bon\b/)
  await expect(page.locator('#incident-flyout .rep-t[aria-selected="true"]')).toContainText('6')
  // its picture is the frame's own pixels, not the small one on the screen
  await markOff(page)
  await box(page).getByRole('button', { name: '預覽' }).click()
  const pic = box(page).locator('.pv-imgs img')
  await expect(pic).toHaveCount(1)
  await expect.poll(() => pic.evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight])).toEqual([640, 360])
  await expect(box(page).locator('pre')).toContainText('get_step("toy-0001", 3)')
})

// A mark's picture is the part of the panel redrawn from a copy of it, so it has to be held against
// the pixels the author saw: one with the right proportions can still show the wrong part.
for (const dock of ['right', 'left', 'bottom'] as const)
  for (const what of ['the inspector', 'the incident report'] as const)
    test(`docked ${dock}: a box round ${what} has the picture that is on the screen`, async ({ page }) => {
      await page.addInitScript((d) => {
        localStorage.setItem('plm.layout', JSON.stringify({ inspectorOpen: true, preferredDock: d, sizes: { inspectorSide: 380, inspectorBottom: 330, frame: 240, log: 156 } }))
      }, dock)
      await open(page, 1200)
      await stepTo(page, 6)
      const still = async (l: Locator) => {
        let was = ''
        await expect
          .poll(async () => {
            const b = JSON.stringify(await l.boundingBox())
            const same = b === was
            was = b
            return same
          })
          .toBe(true)
      }
      const fly = page.locator('#incident-flyout')
      const pane = what === 'the inspector' ? insp(page) : fly
      if (pane === fly) {
        await insp(page).locator('.alert .inc-rep').click()
        await expect(fly).toHaveClass(/\bon\b/)
        await expect(fly.locator('.kv')).toBeVisible()
      }
      await still(pane)
      await page.waitForFunction((sel) => [...document.querySelectorAll<HTMLImageElement>(`${sel} img`)].every((i) => i.complete), pane === fly ? '#incident-flyout' : '[data-region="inspector"]')
      // all of the pane but its outer few px, where its sash lights up under the pointer
      const b = (await pane.boundingBox())!
      const clip = { x: Math.round(b.x) + 8, y: Math.round(b.y) + 8, width: Math.round(b.width) - 16, height: Math.round(b.height) - 16 }
      await page.mouse.move(clip.x, clip.y)
      const real = `data:image/png;base64,${(await page.screenshot({ clip, animations: 'disabled' })).toString('base64')}`
      await icon(page).click()
      await markOn(page)
      await page.mouse.move(clip.x, clip.y)
      await page.mouse.down()
      await page.mouse.move(clip.x + clip.width, clip.y + clip.height, { steps: 6 })
      await page.mouse.up()
      await expect(badge(page, 1)).toBeVisible()
      await page.keyboard.press('Escape')
      await box(page).getByRole('button', { name: '預覽' }).click()
      const pic = box(page).locator('.pv-imgs img')
      await expect(pic).toHaveCount(1)
      const off = await pic.evaluate(async (img, real) => {
        const px = async (src: string) => {
          const i = new Image()
          i.src = src
          await i.decode()
          const c = document.createElement('canvas')
          c.width = c.height = 64
          const x = c.getContext('2d')!
          x.imageSmoothingQuality = 'high'
          x.drawImage(i, 0, 0, 64, 64)
          return x.getImageData(0, 0, 64, 64).data
        }
        const [a, b] = [await px((img as HTMLImageElement).src), await px(real)]
        let n = 0
        for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) n++
        return n / (64 * 64)
      }, real)
      expect(off, 'the part of the picture that differs from the screen').toBeLessThan(0.05)
    })
