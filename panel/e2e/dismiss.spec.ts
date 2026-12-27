// Click outside dismisses the inspector (owner, 2026-12-14): a click (no drag) on empty canvas space
// closes it by the same path as its x and clears the selection; a pan drag, a wheel zoom or
// Space+drag never closes; a click on a node, a group title or the panel's other controls never
// does. Both levels. Real pointer throughout.
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Hook {
  view(): { s: number; tx: number; ty: number }
  level(): string
  nodeKeys(): string[]
  nodeRect(key: string): Rect | null
  groups(): { key: string }[]
  groupTitle(key: string): Rect | null
  enterPoint(sid: string): [number, number] | null
  busy(): boolean
  selected(): string[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  nodeKeys: () => p.evaluate(() => (window as unknown as W).__plm.canvas.nodeKeys()),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  groups: () => p.evaluate(() => (window as unknown as W).__plm.canvas.groups()),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const isOpen = (p: Page) => p.locator('.work').evaluate((e) => !e.classList.contains('closed'))
const slider = (p: Page) => p.locator('[data-region="timeline"] .tl-track')

async function open(page: Page, width = 1400) {
  await openPanel(page, { width, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}
async function enter(page: Page, sid: string) {
  const [x, y] = (await cv(page).enterPoint(sid))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe(`state:${sid}`)
  await settle(page)
}
/** a click on a node's title opens the inspector (the same way an author does) */
async function titleOf(page: Page, key: string) {
  const r = (await cv(page).nodeRect(key))!
  // clear of the title dot (it collapses the node), which reaches 30 px in at a zoom over 100 %
  return { x: r.x + r.width / 2, y: r.y + 8 }
}
async function openOn(page: Page, key: string) {
  const t = await titleOf(page, key)
  await page.mouse.click(t.x, t.y)
  await settle(page)
  await expect.poll(() => isOpen(page)).toBe(true)
  expect(await cv(page).selected()).toHaveLength(1)
}
/** a point on the canvas that is on nothing: clear of every node and group title, and the canvas
 * itself (not a control over it) is what is there */
async function thingRects(page: Page): Promise<Rect[]> {
  const keys = await cv(page).nodeKeys()
  const rects: Rect[] = []
  for (const k of keys) {
    const r = await cv(page).nodeRect(k)
    if (r) rects.push(r)
  }
  for (const gr of await cv(page).groups()) {
    const r = await cv(page).groupTitle(gr.key)
    if (r) rects.push(r)
  }
  return rects
}
async function emptyPoint(page: Page, fromFar = false): Promise<{ x: number; y: number }> {
  const box = (await page.locator('.gc-cv').boundingBox())!
  const rects = await thingRects(page)
  const pad = 40
  const ys: number[] = []
  const xs: number[] = []
  for (let y = box.y + 90; y < box.y + box.height - 90; y += 24) ys.push(y)
  for (let x = box.x + 40; x < box.x + box.width - 40; x += 24) xs.push(x)
  if (fromFar) {
    ys.reverse()
    xs.reverse()
  }
  for (const y of ys)
    for (const x of xs) {
      if (rects.some((r) => x > r.x - pad && x < r.x + r.width + pad && y > r.y - pad && y < r.y + r.height + pad)) continue
      const onCanvas = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('gc-cv') ?? false, [x, y])
      if (onCanvas) return { x, y }
    }
  throw new Error('no empty canvas space')
}
/** unfold a level-1 group by its arrow (the inspector stays as it is) */
async function unfold(page: Page, key: string) {
  const g0 = (await cv(page).groupTitle(key))!
  await page.mouse.click(g0.x + 8, g0.y + g0.height / 2)
  await settle(page)
  expect((await cv(page).groupTitle(key))!.folded).toBe(false)
  expect(await isOpen(page)).toBe(true)
}
/** a point on `key`'s title where the canvas itself is under the pointer (an open right-click menu
 * may cover part of the title): clear of the title dot at the left and the |→ at the right */
async function titleClear(page: Page, key: string): Promise<{ x: number; y: number }> {
  // the menu where it ends up: it grows in from the press
  await page.locator('.gc-menu').evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))))
  const r = (await cv(page).nodeRect(key))!
  const s = (await cv(page).view()).s
  for (let x = r.x + r.width / 2; x < r.x + r.width - 40 * s; x += 6) {
    const onCanvas = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('gc-cv') ?? false, [x, r.y + 8])
    if (onCanvas) return { x, y: r.y + 8 }
  }
  for (let x = r.x + r.width / 2; x > r.x + 36 * s; x -= 6) {
    const onCanvas = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('gc-cv') ?? false, [x, r.y + 8])
    if (onCanvas) return { x, y: r.y + 8 }
  }
  throw new Error(`the right-click menu covers all of ${key}'s title`)
}
async function dragFrom(page: Page, at: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + dx / 2, at.y + dy / 2, { steps: 5 })
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(80)
  await settle(page)
}

for (const level of [1, 2] as const) {
  const A = level === 1 ? 's:menu' : 'n:pick_row_2:conditions:0'
  const B = level === 1 ? 's:result' : 'n:pick_row_1:decide:0'
  const where = level === 1 ? 'level 1' : 'level 2'
  const prep = async (page: Page) => {
    await open(page)
    if (level === 2) await enter(page, 'list')
  }

  test.describe(where, () => {
    test('a click on empty space clears the selection and keeps the inspector, the next one closes it; focus to the canvas', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      const at = await emptyPoint(page)
      await page.mouse.click(at.x, at.y)
      await expect.poll(() => cv(page).selected()).toEqual([])
      await settle(page)
      expect(await isOpen(page)).toBe(true)
      const again = await emptyPoint(page)
      await page.mouse.click(again.x, again.y)
      await expect.poll(() => isOpen(page)).toBe(false)
      // nothing else happened: still the same level, no step or fold change
      expect(await cv(page).level()).toBe(level === 1 ? 'states' : 'state:list')
      await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('gc-cv') || document.activeElement?.closest('.gc-cv') !== null || document.activeElement?.tagName === 'CANVAS')).toBe(true)
    })

    test('a drag to pan, a wheel zoom and Space+drag never close it', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      const at = await emptyPoint(page)
      const v0 = await cv(page).view()
      await dragFrom(page, at, 60, 30)
      const v1 = await cv(page).view()
      expect(Math.abs(v1.tx - v0.tx) + Math.abs(v1.ty - v0.ty)).toBeGreaterThan(20)
      expect(await isOpen(page)).toBe(true)
      expect(await cv(page).selected()).toHaveLength(1)
      // wheel zoom
      const at2 = await emptyPoint(page)
      await page.mouse.move(at2.x, at2.y)
      await page.mouse.wheel(0, -200)
      await page.waitForTimeout(150)
      expect((await cv(page).view()).s).not.toBe(v1.s)
      expect(await isOpen(page)).toBe(true)
      // Space held while dragging
      const at3 = await emptyPoint(page)
      await page.locator('.gc-cv').focus()
      await page.keyboard.down('Space')
      await dragFrom(page, at3, -40, 20)
      await page.keyboard.up('Space')
      expect(await isOpen(page)).toBe(true)
      // Space held for a click without a drag does not close it either (empty space, found again)
      const at4 = await emptyPoint(page)
      await page.keyboard.down('Space')
      expect(await page.evaluate(() => (window as unknown as { __plm: { canvas: { spaceHeld(): boolean } } }).__plm.canvas.spaceHeld())).toBe(true)
      await page.mouse.click(at4.x, at4.y)
      await page.keyboard.up('Space')
      expect(await isOpen(page)).toBe(true)
    })

    test('a click on another node switches the inspector to it and keeps it open', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      const first = (await cv(page).selected())[0]
      await openOn(page, B)
      expect(await isOpen(page)).toBe(true)
      expect((await cv(page).selected())[0]).not.toBe(first)
      await expect(page.locator('.ih-t')).toBeVisible()
    })

    test('a click on a wire never closes it', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      // the middle of a wire (level 1 where its count sits, level 2 its dot)
      const mids = await page.evaluate((lv) => {
        const c = (window as unknown as { __plm: { canvas: { wires(): { mid: [number, number] }[]; wires2(): { p: [number, number]; q: [number, number] }[] } } }).__plm.canvas
        if (lv === 1) return c.wires().map((w) => w.mid)
        return c.wires2().map((w) => [(w.p[0] + w.q[0]) / 2, (w.p[1] + w.q[1]) / 2])
      }, level)
      // one whose middle is clear of every node and group title, and is the canvas itself
      const rects = await thingRects(page)
      const clear = (m: number[]) => !rects.some((r) => m[0] >= r.x && m[0] <= r.x + r.width && m[1] >= r.y && m[1] <= r.y + r.height)
      let pt: number[] | null = null
      for (const m of mids.filter(clear)) {
        if (await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('gc-cv') ?? false, m)) {
          pt = m
          break
        }
      }
      expect(pt, 'a wire with a clear middle').not.toBeNull()
      await page.mouse.click(pt![0], pt![1])
      await settle(page)
      expect(await isOpen(page)).toBe(true)
    })

    // level 1's fixture group is the Any time one (folded at rest); level 2's, an event group in view
    const GROUP = level === 1 ? 'g:any' : 'l2:list:pick_row_1'

    test('a click on a group title never closes it', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      // an unfolded group: a folded one's title press is the fold's own
      if (level === 1) await unfold(page, GROUP)
      const r = (await cv(page).groupTitle(GROUP))!
      expect(r, 'the group is there').not.toBeNull()
      const box = (await page.locator('.gc-cv').boundingBox())!
      expect(r.y).toBeGreaterThan(box.y)
      expect(r.y + r.height).toBeLessThan(box.y + box.height)
      // the middle of the bar, clear of the fold arrow at its left
      await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
      await settle(page)
      expect(await isOpen(page)).toBe(true)
      // it is on screen, and the inspector switches to it
      if (level === 2) expect(await cv(page).selected()).toEqual(['event:list:pick_row_1'])
    })

    test('a click on a group body (not its title) is empty canvas: it clears the selection, then closes the inspector', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      if (level === 1) await unfold(page, GROUP)
      const r = (await cv(page).groupTitle(GROUP))!
      expect(r.fullHeight).toBeGreaterThan(r.height + 40)
      // the frame's bottom edge, inside it, below what it holds
      const at = { x: r.x + r.width / 2, y: r.y + r.fullHeight - 4 }
      expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('gc-cv') ?? false, [at.x, at.y])).toBe(true)
      await page.mouse.click(at.x, at.y)
      await expect.poll(() => cv(page).selected()).toEqual([])
      expect(await isOpen(page)).toBe(true)
      await page.mouse.click(at.x, at.y)
      await expect.poll(() => isOpen(page)).toBe(false)
    })

    test('with the right-click menu open, a click on empty space only closes the menu', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      const first = await emptyPoint(page)
      await page.mouse.click(first.x, first.y, { button: 'right' })
      const menu = page.locator('.gc-menu')
      await expect(menu).toBeVisible()
      // somewhere else on the empty canvas, away from where the menu opened
      const away = await emptyPoint(page, true)
      expect(Math.hypot(away.x - first.x, away.y - first.y)).toBeGreaterThan(300)
      await page.mouse.click(away.x, away.y)
      await expect(menu).toBeHidden()
      expect(await isOpen(page)).toBe(true)
      // the menu is gone, so the next such clicks are ordinary ones: the selection, then the inspector
      await page.mouse.click(away.x, away.y)
      await expect.poll(() => cv(page).selected()).toEqual([])
      await page.mouse.click(away.x, away.y)
      await expect.poll(() => isOpen(page)).toBe(false)
    })

    test('the timeline, the zoom bar and the toolbar menu never close it', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      // the timeline
      const tb = (await slider(page).boundingBox())!
      await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2)
      expect(await isOpen(page)).toBe(true)
      // the zoom bar
      await page.getByRole('button', { name: /^Zoom in/ }).click()
      expect(await isOpen(page)).toBe(true)
      // the ⋯ menu opens, and a click on its item
      await page.getByRole('button', { name: /^More/ }).first().click()
      expect(await isOpen(page)).toBe(true)
      await page.keyboard.press('Escape')
      expect(await isOpen(page)).toBe(true)
    })

    for (const how of ['Esc', 'an item', 'a click on the canvas'] as const)
      test(`after the right-click menu closes by ${how}, the first drag of a node moves it`, async ({ page }) => {
        await prep(page)
        const first = await emptyPoint(page)
        await page.mouse.click(first.x, first.y, { button: 'right' })
        const menu = page.locator('.gc-menu')
        await expect(menu).toBeVisible()
        if (how === 'Esc') await page.keyboard.press('Escape')
        else if (how === 'an item') await menu.getByText('Show all').click()
        else {
          const away = await emptyPoint(page, true)
          await page.mouse.click(away.x, away.y)
        }
        await expect(menu).toBeHidden()
        await settle(page)
        const r0 = (await cv(page).nodeRect(A))!
        await dragFrom(page, await titleOf(page, A), 60, 40)
        const r1 = (await cv(page).nodeRect(A))!
        expect(r1.x - r0.x).toBeGreaterThan(40)
        expect(r1.y - r0.y).toBeGreaterThan(25)
      })

    test('with the right-click menu open, a drag closes the menu and still moves: a node, then the view', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      const menu = page.locator('.gc-menu')
      const first = await emptyPoint(page)
      await page.mouse.click(first.x, first.y, { button: 'right' })
      await expect(menu).toBeVisible()
      const r0 = (await cv(page).nodeRect(A))!
      // pressed on the node itself, not on the menu over part of it
      await dragFrom(page, await titleClear(page, A), 60, 40)
      await expect(menu).toBeHidden()
      const r1 = (await cv(page).nodeRect(A))!
      expect(r1.x - r0.x).toBeGreaterThan(40)
      expect(r1.y - r0.y).toBeGreaterThan(25)
      expect(await isOpen(page)).toBe(true)
      // a pan from empty space, the menu open again
      await page.mouse.click(first.x, first.y, { button: 'right' })
      await expect(menu).toBeVisible()
      const v0 = await cv(page).view()
      await dragFrom(page, await emptyPoint(page, true), -50, 30)
      await expect(menu).toBeHidden()
      const v1 = await cv(page).view()
      expect(v1.tx - v0.tx).toBeLessThan(-30)
      expect(v1.ty - v0.ty).toBeGreaterThan(15)
      expect(await isOpen(page)).toBe(true)
    })

    test('after a dismiss, the next click on a node opens it again', async ({ page }) => {
      await prep(page)
      await openOn(page, A)
      const at = await emptyPoint(page)
      await page.mouse.click(at.x, at.y)
      await expect.poll(() => isOpen(page)).toBe(false)
      await openOn(page, B)
      expect(await isOpen(page)).toBe(true)
    })
  })
}

test('maximised, nothing is outside to click: it stays as it is until its x or Esc', async ({ page }) => {
  await open(page, 1200)
  await openOn(page, 's:menu')
  await page.locator('button.ih-max').click()
  await expect(async () => expect((await page.locator('[data-region="inspector"]').boundingBox())!.width).toBeGreaterThan(1150)).toPass()
  const b = (await page.locator('[data-region="inspector"]').boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height - 30)
  expect(await isOpen(page)).toBe(true)
  await expect(page.locator('button.ih-max')).toHaveAttribute('aria-label', /Restore/)
  await page.keyboard.press('Escape')
  await expect(page.locator('button.ih-max')).toHaveAttribute('aria-label', /Maximi[sz]e/)
  expect(await isOpen(page)).toBe(true)
})
