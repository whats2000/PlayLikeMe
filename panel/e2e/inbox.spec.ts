import type { Page } from '@playwright/test'
import { settle } from './checklist-kit'
import { BASE, expect, openPanel, test, token } from './helpers'
import { AHEAD, ahead } from './glide'

// The composer's inbox (plm2-inbox), in the ticket's wording (zh-TW), on scenario `toy-inbox`
// (fixture.py): #4 read, #5 drafted (draft 1), #6 ended, #7 withdrawn, #8 draft 2 sent back,
// #9 unread. The queue is the workspace's: other specs' handoffs show too, so each test looks
// only at its own rows. The tests change those items, so they run one after another, and each
// puts back what it changed.
test.describe.configure({ mode: 'serial' })

const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
interface Item {
  id: number
  kind: string
  state: string
  note: string
  replaces: number | null
  follows: number | null
  replaced_by: number | null
}
const items = async (p: Page) => ((await (await p.request.get(`${BASE}/api/inbox`, auth())).json()) as { items: Item[] }).items
const itemOf = async (p: Page, id: number) => (await items(p)).find((x) => x.id === id)!

async function open(page: Page, width = 1200, theme: 'light' | 'dark' = 'light') {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await openPanel(page, { width, theme, e2e: true, scenario: 'toy-inbox', run: 'toy-inbox-0001' })
  await expect(page.locator('.work.ready')).toBeVisible({ timeout: 30_000 })
  await settle(page)
}
const box = (p: Page) => p.locator('.ag')
const row = (p: Page, id: number) => box(p).locator(`.ib-list [data-item="${id}"]`)
const toast = (p: Page) => p.locator('.p-toast-message').last()
/** the composer open, on its inbox list */
async function inbox(page: Page) {
  await page.locator('[data-agent]').click()
  await expect(box(page)).toBeVisible()
  await box(page).locator('[data-a="inbox"]').click()
  await expect(box(page).locator('.ib-list')).toBeVisible()
  await still(page)
}
/** nothing in the box moving any more (the box going up, the list sliding in; a pulse that never
 * ends is not counted) */
const still = (page: Page) =>
  expect
    .poll(() => box(page).evaluate((e) => e.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations !== Infinity).length))
    .toBe(0)
async function openItem(page: Page, id: number) {
  await row(page, id).click()
  await expect(box(page).locator('.ag-h')).toContainText(`#${id} ·`)
}
/** the field holds the words: the end of them, then more typed */
async function typeMore(page: Page, words: string) {
  await expect(box(page).locator('[data-field]')).toBeFocused()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(words)
}

test('what waits is on top with how to get it taken; then the rest, newest first', async ({ page }) => {
  await open(page)
  await expect(box(page)).toHaveCount(0)
  await page.locator('[data-agent]').click()
  // the badge counts every waiting item of the workspace, as the engine says
  const waiting = (await items(page)).filter((x) => x.state === 'new' || x.state === 'read').length
  await expect(box(page).locator('[data-wait]')).toHaveText(String(waiting))
  await box(page).locator('[data-a="inbox"]').click()
  await expect(box(page).locator('.ag-h')).toContainText('Agent 收件匣')
  const groups = box(page).locator('[data-group]')
  await expect(groups.nth(0)).toHaveText(new RegExp(`還在等\\s*${waiting}`))
  await expect(groups.nth(1)).toContainText('處理過的')
  await expect(box(page).locator('[data-cmd="once"]')).toContainText('/plm-inbox')
  await expect(box(page).locator('[data-cmd="watch"]')).toContainText('/plm-inbox watch')
  const order = await box(page).locator('.ib-list [data-item]').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.item)))
  const mine = order.filter((id) => id >= 4 && id <= 9)
  expect(mine).toEqual([9, 8, 4, 7, 6, 5])
  await expect(row(page, 9)).toContainText('the start button is greyed')
  await expect(row(page, 9)).toContainText('未讀')
  await expect(row(page, 8)).toContainText('退回草稿 2：too slow')
  await expect(row(page, 4)).toContainText('已讀')
  await expect(row(page, 7)).toContainText('已撤回')
  await expect(row(page, 6)).toContainText('已結束')
  await expect(row(page, 5)).toContainText('草稿 1')
  await expect(row(page, 5)).toContainText('已提交')
})

test('withdraw, the toast undoes it; restore later from the item', async ({ page }) => {
  await open(page)
  await inbox(page)
  await openItem(page, 4)
  await box(page).locator('[data-a="withdraw-item"]').click()
  await expect(toast(page)).toContainText('#4 撤回了')
  await expect.poll(async () => (await itemOf(page, 4)).state).toBe('withdrawn')
  await expect(box(page).locator('[data-a="restore"]')).toBeVisible()
  await toast(page).getByRole('button', { name: '復原' }).click()
  await expect.poll(async () => (await itemOf(page, 4)).state).toBe('read')
  await expect(box(page).locator('[data-a="withdraw-item"]')).toBeVisible()
  // withdrawn again, then restored from the item itself
  await box(page).locator('[data-a="withdraw-item"]').click()
  await expect.poll(async () => (await itemOf(page, 4)).state).toBe('withdrawn')
  await box(page).locator('[data-a="restore"]').click()
  await expect.poll(async () => (await itemOf(page, 4)).state).toBe('read')
})

test('a rewrite of a waiting item replaces it, and the toast undoes both', async ({ page }) => {
  await open(page)
  await inbox(page)
  await openItem(page, 9)
  await box(page).locator('[data-a="rewrite"]').click()
  await expect(box(page).locator('[data-editing]')).toHaveText('重新編寫 #9')
  await typeMore(page, ' after the update')
  await box(page).locator('[data-a="send"]').click()
  await expect(toast(page)).toContainText('已交給 Agent，取代 #9')
  const made = (await items(page)).find((x) => x.note === 'the start button is greyed after the update')!
  expect(made.replaces).toBe(9)
  const was = await itemOf(page, 9)
  expect([was.state, was.replaced_by]).toEqual(['withdrawn', made.id])
  await toast(page).getByRole('button', { name: '復原' }).click()
  await expect.poll(async () => (await itemOf(page, 9)).state).toBe('new')
  expect((await itemOf(page, 9)).replaced_by).toBeNull()
  expect((await itemOf(page, made.id)).state).toBe('withdrawn')
})

test('a rewrite of an ended item follows it, sent the usual way', async ({ page }) => {
  await open(page)
  await inbox(page)
  await openItem(page, 6)
  await box(page).locator('[data-a="rewrite"]').click()
  await expect(box(page).locator('[data-editing]')).toHaveText('重新編寫 #6')
  await typeMore(page, ' once more')
  await box(page).locator('[data-a="send"]').click()
  await expect(toast(page)).toContainText('已交給 Agent')
  await expect(toast(page)).not.toContainText('取代')
  const made = (await items(page)).find((x) => x.note === 'the result screen looks off once more')!
  expect(made.follows).toBe(6)
  expect((await itemOf(page, 6)).state).toBe('ended')
  await toast(page).getByRole('button', { name: '復原' }).click()
  await expect.poll(async () => (await itemOf(page, made.id)).state).toBe('withdrawn')
})

test('審閱草稿 opens the draft in the review and folds the composer', async ({ page }) => {
  await open(page)
  await inbox(page)
  await openItem(page, 5)
  await box(page).locator('[data-a="review"]').click()
  await expect(box(page)).toHaveCount(0)
  await expect(page.locator('.rvb-w')).toHaveClass(/\bon\b/)
})

test('a host that keeps the clipboard: the toast says what to type', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } })
  })
  await open(page)
  await inbox(page)
  await box(page).locator('[data-cmd="watch"]').click()
  await expect(toast(page)).toContainText('沒能複製：請在 VS Code 的 Agent 對話輸入 /plm-inbox watch')
})

test('while a mailbox waits on the engine the hint row says the agent listens, and after it goes back', async ({ page }) => {
  await open(page)
  await inbox(page)
  await expect(box(page).locator('[data-cmd="once"]')).toBeVisible()
  // a mailbox's long-poll held 3 s (nothing new comes), then the engine's 5 s linger
  const held = page.request.get(`${BASE}/api/inbox/wait?after=100000&timeout=3`, auth())
  await expect(box(page).locator('[data-listen]')).toBeVisible()
  await expect(box(page).locator('[data-listen]')).toContainText('Agent 正在聽')
  expect((await held).status()).toBe(200)
  await expect(box(page).locator('[data-cmd="once"]')).toBeVisible({ timeout: 15_000 })
})

test('views slide 150 ms and a row moving between the groups glides 180 ms', async ({ page }) => {
  await open(page)
  await inbox(page)
  // each transform transition that starts in the box, with its element and its duration
  await box(page).evaluate((b) => {
    const w = window as unknown as { __runs: { el: string; ms: number }[] }
    w.__runs = []
    b.addEventListener('transitionrun', (e) => {
      if (e.propertyName !== 'transform') return
      const el = e.target as HTMLElement
      const a = el.getAnimations().find((x) => (x as CSSTransition).transitionProperty === 'transform')
      w.__runs.push({ el: el.dataset.item ? `row ${el.dataset.item}` : el.className.split(' ')[0], ms: Number(a?.effect?.getTiming().duration) })
    })
  })
  const runs = (el: string) => page.evaluate((el) => (window as unknown as { __runs: { el: string; ms: number }[] }).__runs.filter((r) => r.el === el).map((r) => r.ms), el)
  await row(page, 4).click()
  await expect.poll(() => runs('ib-item')).toContain(150)
  await page.keyboard.press('Escape')
  await expect(row(page, 4)).toBeFocused()
  await settle(page)
  // the engine says #4 changed while the list shows: its row moves to 處理過的
  const r = await page.request.post(`${BASE}/api/inbox/4/withdraw`, { ...auth(), data: {} })
  expect(r.status()).toBe(200)
  await expect.poll(() => runs('row 4')).toContain(180)
  await page.request.post(`${BASE}/api/inbox/4/unwithdraw`, { ...auth(), data: {} })
  await expect.poll(async () => (await itemOf(page, 4)).state).toBe('read')
})

test("in VS Code's built-in browser Esc still steps back one layer at a time", async ({ page }) => {
  await page.addInitScript(() => {
    const mark = Event.prototype.preventDefault
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'F8') mark.call(e)
    })
  })
  await open(page)
  await inbox(page)
  await openItem(page, 7)
  await page.keyboard.press('Escape')
  await expect(box(page).locator('.ag-h')).toContainText('Agent 收件匣')
  await expect(row(page, 7)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(box(page).locator('[data-field]')).toBeVisible()
  await expect(box(page).locator('.ib-list')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
})

test('like 預覽, a box low in the window goes up just as far as the list needs before it shows, and back after; where it fits it stays', async ({ page }) => {
  await open(page, 750)
  await page.locator('[data-agent]').click()
  await expect(box(page)).toBeVisible()
  await still(page)
  // where the list fits, the box does not move
  const own = (await box(page).boundingBox())!.y
  await box(page).locator('[data-a="inbox"]').click()
  await expect(box(page).locator('.ib-list')).toBeVisible()
  await still(page)
  expect(Math.abs((await box(page).boundingBox())!.y - own)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(box(page).locator('[data-field]')).toBeVisible()
  await still(page)
  // the author drags the box low in the window
  const head = box(page).locator('.ag-h')
  const h = await head.boundingBox()
  const vh = page.viewportSize()!.height
  await page.mouse.move(h!.x + 40, h!.y + h!.height / 2)
  await page.mouse.down()
  await page.mouse.move(h!.x + 40, vh - 120, { steps: 8 })
  await page.mouse.up()
  await still(page)
  const low = (await box(page).boundingBox())!.y
  // where the box stands at the moment the list is put in
  await box(page).evaluate((b) => {
    const w = window as unknown as { __at: number | null }
    w.__at = null
    new MutationObserver((_, o) => {
      if (!b.querySelector('.ib-list:not(.ag-ghost *)')) return // (not the unseen one its height is read from)
      w.__at = b.getBoundingClientRect().top
      o.disconnect()
    }).observe(b, { childList: true, subtree: true })
  })
  await box(page).locator('[data-a="inbox"]').click()
  await expect(box(page).locator('.ib-list')).toBeVisible()
  await still(page)
  const bar = (await page.locator('[data-region="titlebar"]').boundingBox())!
  const at = await page.evaluate(() => (window as unknown as { __at: number | null }).__at)
  expect(low).toBeGreaterThan(bar.y + bar.height + 100)
  expect(at).not.toBeNull()
  const r = (await box(page).boundingBox())!
  // the last few px of its ease may remain, as with 預覽 (it waits the same motion time)
  expect(Math.abs(at! - r.y)).toBeLessThanOrEqual(8)
  // just as far as it needs, as 預覽: not to the title bar, its bottom 8 px above the window's
  expect(r.y).toBeGreaterThan(bar.y + bar.height + 20)
  expect(Math.abs(r.y + r.height - (vh - 8))).toBeLessThanOrEqual(3)
  // back on the words, it stands where the author put it
  await page.keyboard.press('Escape')
  await expect(box(page).locator('[data-field]')).toBeVisible()
  await expect.poll(async () => Math.abs((await box(page).boundingBox())!.y - low)).toBeLessThanOrEqual(2)
})

test('closed, the inbox moves as 預覽 does: the height folds first, and only then the box goes back', async ({ page }) => {
  await open(page, 750)
  await page.locator('[data-agent]').click()
  await expect(box(page)).toBeVisible()
  await still(page)
  const h = (await box(page).locator('.ag-h').boundingBox())!
  await page.mouse.move(h.x + 40, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + 40, page.viewportSize()!.height - 120, { steps: 8 })
  await page.mouse.up()
  await still(page)
  const low = (await box(page).boundingBox())!.y
  for (const what of ['preview', 'inbox']) {
    const btn = box(page).locator(`[data-a="${what}"]`)
    await btn.click()
    await expect(what === 'inbox' ? box(page).locator('.ib-list') : box(page).locator('[data-preview]')).toBeVisible()
    await expect.poll(async () => (await box(page).boundingBox())!.y).toBeLessThan(low - 40)
    await page.waitForTimeout(500) // (its unfolding is over)
    const f = await box(page).evaluate(async (b, what) => {
      const at = () => { const r = b.getBoundingClientRect(); return { t: performance.now(), y: r.top, h: r.height } }
      const first = at()
      b.querySelector<HTMLElement>(`[data-a="${what}"]`)!.click()
      const all = [first]
      while (performance.now() - first.t < 900) {
        await new Promise((r) => requestAnimationFrame(r))
        all.push(at())
      }
      return all.map((x) => ({ ...x, t: x.t - first.t }))
    }, what)
    const [a, z] = [f[0], f[f.length - 1]]
    const moved = f.find((x) => Math.abs(x.y - a.y) > 2)!
    expect(Math.abs(z.y - low), what).toBeLessThanOrEqual(2)
    // the height is at its end when the box starts back, and it got there over the motion's time
    expect(Math.abs(moved.h - z.h), what).toBeLessThanOrEqual(3)
    expect(ahead(f.filter((x) => x.t <= moved.t).map((x) => ({ t: x.t, v: x.h })), 180), what).toBeLessThan(AHEAD)
  }
})

test('only this scenario: the list is filtered, what is hidden is said, the badge counts all, and it is remembered', async ({ page }) => {
  // an item of no scenario, which always shows
  const r = await page.request.post(`${BASE}/api/handoffs`, { ...auth(), data: { note: 'about no scenario', marks: [] } })
  expect(r.status()).toBe(200)
  const free = (await r.json()).id as number
  try {
    await open(page)
    const list = await items(page) as (Item & { scenario: string | null })[]
    const waits = (x: Item) => x.state === 'new' || x.state === 'read'
    const ownWaiting = list.filter((x) => waits(x) && (x.scenario === 'toy-inbox' || x.scenario === null)).length
    const otherWaiting = list.filter((x) => waits(x) && x.scenario !== 'toy-inbox' && x.scenario !== null).length
    const other = list.filter((x) => x.scenario !== 'toy-inbox' && x.scenario !== null).length
    expect(otherWaiting).toBeGreaterThan(0)
    await page.locator('[data-agent]').click()
    await expect(box(page)).toBeVisible()
    const toggle = box(page).locator('[data-a="inbox-here"]')
    await expect(toggle).toHaveCount(0)
    // the toggle fades in with the list: its opacity sampled each frame
    await page.evaluate(() => {
      const w = window as unknown as { __op: number[] }
      w.__op = []
      const t0 = performance.now()
      const tick = () => {
        const el = document.querySelector('[data-a="inbox-here"]')
        if (el) w.__op.push(Number(getComputedStyle(el).opacity))
        if (performance.now() - t0 < 800) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await box(page).locator('[data-a="inbox"]').click()
    await expect(box(page).locator('.ib-list')).toBeVisible()
    await still(page)
    const op = await page.evaluate(() => (window as unknown as { __op: number[] }).__op)
    // part-way at some frame (a PrimeVue button's own transition must not cut the fade short)
    expect(op.some((o) => o > 0.05 && o < 0.95)).toBe(true)
    expect(op[op.length - 1]).toBe(1)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    const order = ['inbox-here', 'inbox', 'close']
    expect((await box(page).locator('.ag-h [data-a]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.a))).slice(-3)).toEqual(order)
    await expect(row(page, free)).toBeVisible()
    await expect(box(page).locator('[data-a="elsewhere"]')).toHaveCount(0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await still(page)
    await expect(box(page).locator('[data-group="g-wait"]')).toHaveText(new RegExp(`還在等\\s*${ownWaiting}`))
    const shown = await box(page).locator('.ib-list [data-item]').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.item)))
    expect(shown.map((id) => list.find((x) => x.id === id)!.scenario).filter((s) => s !== null && s !== 'toy-inbox')).toEqual([])
    expect(shown).toContain(free)
    await expect(box(page).locator('[data-a="elsewhere"]')).toContainText(`其他情境還有 ${other} 個（${otherWaiting} 個在等）`)
    // remembered after a reload
    await page.reload()
    await expect(page.locator('.work.ready')).toBeVisible({ timeout: 30_000 })
    await settle(page)
    await page.locator('[data-agent]').click()
    await expect(box(page)).toBeVisible()
    // the badge still counts every scenario
    await expect(box(page).locator('[data-wait]')).toHaveText(String(ownWaiting + otherWaiting))
    await box(page).locator('[data-a="inbox"]').click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(box(page).locator('[data-a="elsewhere"]')).toBeVisible()
    // 顯示全部 turns it off; the focus is on the first row, so Esc still steps back
    await box(page).locator('[data-a="show-all"]').click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(box(page).locator('[data-group="g-wait"]')).toHaveText(new RegExp(`還在等\\s*${ownWaiting + otherWaiting}`))
    await expect(box(page).locator('.ib-list [data-item]').first()).toBeFocused()
    await expect(box(page).locator('[data-a="elsewhere"]')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('plm.inboxOnlyHere'))).toBe('false')
    await page.keyboard.press('Escape')
    await expect(box(page).locator('[data-field]')).toBeVisible()
    await expect(toggle).toHaveCount(0)
  } finally {
    await page.request.post(`${BASE}/api/inbox/${free}/withdraw`, { ...auth(), data: {} })
  }
})

test('the inbox button stays where it is as the filter comes in: pressed twice in one place it opens and goes back', async ({ page }) => {
  await open(page)
  await page.locator('[data-agent]').click()
  const b = box(page).locator('[data-a="inbox"]')
  await expect(b).toBeVisible()
  await page.waitForTimeout(400)   // the box has grown in
  const x = async () => (await b.boundingBox())!.x
  const was = await x()
  const at = (await b.boundingBox())!
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  await expect(box(page).locator('.ib-list')).toBeVisible()
  await page.waitForTimeout(400)
  expect(await x()).toBeCloseTo(was, 0)
  const now = (await b.boundingBox())!
  await page.mouse.click(at.x + at.width / 2, now.y + now.height / 2)
  await expect(box(page).locator('.ib-list')).toHaveCount(0)
  await expect(box(page).locator('[data-field]')).toBeFocused()
})
