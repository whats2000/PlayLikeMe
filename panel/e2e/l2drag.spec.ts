// plm2-l2-drag (approved v2, 2026-12-14): level 2 lets nodes and event groups be dragged, as level
// 1 does; selection follows the press (the owner's ComfyUI ruling); positions are panel layout,
// kept per state as offsets from the automatic layout; a reorder (priority) is refused whole.
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead, CUBIC_OUT } from './glide'

interface Rect {
  x: number
  y: number
  width: number
  height: number
  hidden?: boolean
}
interface Hook {
  view(): { s: number; tx: number; ty: number }
  level(): string
  nodeRect(key: string): Rect | null
  groupTitle(key: string): (Rect & { folded: boolean; fullHeight: number }) | null
  preview(key: string): { m: number; evaluated: boolean; line: string } | null
  enterPoint(sid: string): [number, number] | null
  busy(): boolean
  selected(): string[]
  pos(key: string): [number, number] | null
  wires2(): { a: string; b: string; p: [number, number]; q: [number, number] }[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  preview: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.preview(key), k),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  pos: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.pos(key), k),
  wires2: () => p.evaluate(() => (window as unknown as W).__plm.canvas.wires2()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
})

const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const inspectorOpen = (p: Page) => p.locator('.work').evaluate((e) => !e.classList.contains('closed'))

async function open(page: Page, width = 1400, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme, e2e: true })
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
/** a node's title bar, a little in from its left */
async function titleOf(page: Page, key: string) {
  const r = (await cv(page).nodeRect(key))!
  // clear of the title dot (it collapses the node), which reaches 30 px in at a zoom over 100 %
  return { x: r.x + r.width / 2, y: r.y + 8 }
}
async function groupBar(page: Page, key: string) {
  const r = (await cv(page).groupTitle(key))!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
/** a real pointer drag, in steps, with keys held */
async function dragBy(page: Page, at: { x: number; y: number }, dx: number, dy: number, mods: ('Shift' | 'Control')[] = []) {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + dx / 2, at.y + dy / 2, { steps: 5 })
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 5 })
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await page.waitForTimeout(80)
  await settle(page)
}

const A = 'n:pick_row_2:conditions:0'
const B = 'n:pick_row_1:decide:0'

// A selected node opens its preview (the demo's watchSel, ported in "Level 2's previews follow the
// selection"): the press that selects A opens A's preview, though it never opens the inspector.
test('level 2 selection follows the press: only it, Shift adds, kept after the drag, opens its preview but never a closed inspector', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  if (await inspectorOpen(page)) {
    await page.getByRole('button', { name: /^Close/ }).click()
    await expect.poll(() => inspectorOpen(page)).toBe(false)
  }
  expect((await cv(page).preview(A))!.m).toBe(0)
  // pressing the unselected A and dragging selects only it; the inspector stays shut, and A's
  // preview opens because A is selected
  await dragBy(page, await titleOf(page, A), 40, 30)
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_2:conditions:0'])
  expect(await inspectorOpen(page)).toBe(false)
  await expect.poll(async () => (await cv(page).preview(A))!.m).toBe(1)
  expect(await cv(page).level()).toBe('state:list')
  // Shift+press-drag on B adds it
  await dragBy(page, await titleOf(page, B), 20, 0, ['Shift'])
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  // dragging the selected A keeps both selected
  await dragBy(page, await titleOf(page, A), 10, 10)
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  expect(await inspectorOpen(page)).toBe(false)
  // a plain click on one of the selection selects only it and opens the inspector
  const a = await titleOf(page, A)
  await page.mouse.click(a.x, a.y)
  await settle(page)
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_2:conditions:0'])
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  // Shift+click adds a node, a second Shift+click removes it again
  const b = await titleOf(page, B)
  await page.keyboard.down('Shift')
  await page.mouse.click(b.x, b.y)
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  await page.mouse.click(b.x, b.y)
  await page.keyboard.up('Shift')
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_2:conditions:0'])
  // with the inspector open, dragging an unselected group title selects only it; the inspector shows it
  await dragBy(page, await groupBar(page, 'l2:list:pick_row_2'), 30, 0)
  expect(await cv(page).selected()).toEqual(['event:list:pick_row_2'])
  expect(await inspectorOpen(page)).toBe(true)
  await expect(page.locator('.ih-t')).toContainText('pick_row_2')
  expect(await cv(page).level()).toBe('state:list')
})

test('a level-2 node drags 1:1, its wires follow, its frame grows and pushes the groups below; the place survives leave, enter and reload', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const K = 'n:pick_row_1:actions:0'
  const s = (await cv(page).view()).s
  const p0 = (await cv(page).pos(K))!
  const g1 = (await cv(page).groupTitle('l2:list:pick_row_1'))!
  const g2 = (await cv(page).groupTitle('l2:list:pick_row_2'))!
  const w0 = (await cv(page).wires2()).find((w) => w.b === K)!
  await dragBy(page, await titleOf(page, K), 37, 210)
  const p1 = (await cv(page).pos(K))!
  // 1:1 with the pointer, up to the snap near a grid line (at most a quarter cell)
  expect(Math.abs(p1[0] - p0[0] - 37 / s)).toBeLessThanOrEqual(5.01)
  expect(Math.abs(p1[1] - p0[1] - 210 / s)).toBeLessThanOrEqual(5.01)
  // the wire into it ends where it went
  const w1 = (await cv(page).wires2()).find((w) => w.b === K)!
  expect(w1.q[0] - w0.q[0]).toBeCloseTo((p1[0] - p0[0]) * s, 0)
  expect(w1.q[1] - w0.q[1]).toBeCloseTo((p1[1] - p0[1]) * s, 0)
  // its frame keeps its top and grows down; the next group is pushed down
  const g1b = (await cv(page).groupTitle('l2:list:pick_row_1'))!
  expect(g1b.y).toBeCloseTo(g1.y, 1)
  expect(g1b.fullHeight).toBeGreaterThan(g1.fullHeight)
  expect((await cv(page).groupTitle('l2:list:pick_row_2'))!.y).toBeGreaterThan(g2.y)
  // back up and in again: still there
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(p1)
  // a reload: still there
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(p1)
})

test('level 2: a drag on the empty space inside a group pans and moves nothing', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const g = (await cv(page).groupTitle('l2:list:pick_row_1'))!
  const K = 'n:pick_row_1:actions:0'
  const p0 = await cv(page).pos(K)
  const v0 = await cv(page).view()
  // the frame's bottom-right corner, inside it, below and right of its nodes
  await dragBy(page, { x: g.x + g.width - 8, y: g.y + g.fullHeight - 6 }, 50, 20)
  const v1 = await cv(page).view()
  expect(Math.round(v1.tx - v0.tx)).toBe(50)
  expect(Math.round(v1.ty - v0.ty)).toBe(20)
  expect(await cv(page).pos(K)).toEqual(p0)
})

test('a group title drag moves the group with its nodes; pulled over the group before it, the whole gesture is refused and slides back', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const G = 'l2:list:pick_row_2'
  const K = 'n:pick_row_2:conditions:0'
  const s = (await cv(page).view()).s
  const t0 = (await cv(page).groupTitle(G))!
  const n0 = (await cv(page).pos(K))!
  await dragBy(page, await groupBar(page, G), 40, 30)
  const t1 = (await cv(page).groupTitle(G))!
  const n1 = (await cv(page).pos(K))!
  expect(Math.abs(t1.x - t0.x - 40)).toBeLessThanOrEqual(5 * s + 0.5)
  expect(Math.abs(t1.y - t0.y - 30)).toBeLessThanOrEqual(5 * s + 0.5)
  // its nodes went with it
  expect((n1[0] - n0[0]) * s).toBeCloseTo(t1.x - t0.x, 0)
  expect((n1[1] - n0[1]) * s).toBeCloseTo(t1.y - t0.y, 0)
  expect(await cv(page).selected()).toEqual(['event:list:pick_row_2'])

  // now pull it up over pick_row_1, sideways too: it stops at its slot and the view-only note shows
  const at = await groupBar(page, G)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 30, at.y - 60, { steps: 6 })
  await page.mouse.move(at.x + 60, at.y - 160, { steps: 6 })
  // (the first move's layout-only note may still be up: the stack holds several at once)
  await expect(page.locator('.p-toast-message', { hasText: 'Editing comes in the next stage' })).toBeVisible()
  const held = (await cv(page).groupTitle(G))!
  expect(held.y).toBeCloseTo(t0.y, 0)
  // the release refuses the whole gesture: it slides back (sampled per frame) to where it was
  const frames = page.evaluate(
    () =>
      new Promise<{ t: number; v: number }[]>((done) => {
        const xs: { t: number; v: number }[] = []
        const began = performance.now()
        // 450 ms from its first change: the release may come late
        let t0: number | null = null
        const f = () => {
          xs.push({ v: (window as unknown as W).__plm.canvas.groupTitle('l2:list:pick_row_2')!.x, t: performance.now() })
          if (t0 === null && xs.at(-1)!.v !== xs[0].v) t0 = performance.now()
          if (t0 === null ? performance.now() - began < 5000 : performance.now() - t0 < 450) requestAnimationFrame(f)
          else done(xs)
        }
        requestAnimationFrame(f)
      }),
  )
  await page.mouse.up()
  const xs = await frames
  expect(ahead(xs, 200, CUBIC_OUT), `frames ${xs.map((x) => x.v.toFixed(0)).join(' ')}`).toBeLessThan(AHEAD)
  await settle(page)
  const back = (await cv(page).groupTitle(G))!
  expect(back.x).toBeCloseTo(t1.x, 0)
  expect(back.y).toBeCloseTo(t1.y, 0)
  expect(await cv(page).pos(K)).toEqual(n1)
  // and it is not kept: a reload has it where the first drag put it
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(n1)
})

test('the first move says it only changes the layout and offers Reset layout; ⋯ and the right-click menu reset this level, undoably', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const K = 'n:pick_row_1:actions:0'
  const p0 = (await cv(page).pos(K))!
  const more = page.getByRole('button', { name: 'More' })
  const resetItem = page.locator('.cc-menu .p-menu-item').filter({ hasText: 'Reset layout' })
  // nothing moved yet: ⋯ › Reset layout is greyed, with its reason
  await more.click()
  await expect(resetItem).toHaveAttribute('aria-disabled', 'true')
  await resetItem.hover()
  await expect(page.locator('.plm-tip, .p-tooltip').filter({ hasText: 'Nothing on this level has been moved' })).toBeVisible()
  await page.keyboard.press('Escape')

  // the first move: the one-time note, with Reset layout
  await dragBy(page, await titleOf(page, K), 60, 80)
  const p1 = (await cv(page).pos(K))!
  expect(p1).not.toEqual(p0)
  const toast = page.locator('.p-toast-message')
  await expect(toast).toContainText('Layout only: the script is unchanged')
  // its button resets this level: the node slides back (sampled per frame), and Undo puts it back
  const frames = page.evaluate(
    (k) =>
      new Promise<{ t: number; v: number }[]>((done) => {
        const ys: { t: number; v: number }[] = []
        const began = performance.now()
        // 450 ms from its first change: the click may come late
        let t0: number | null = null
        const f = () => {
          ys.push({ v: (window as unknown as W).__plm.canvas.pos(k)![1], t: performance.now() })
          if (t0 === null && ys.at(-1)!.v !== ys[0].v) t0 = performance.now()
          if (t0 === null ? performance.now() - began < 5000 : performance.now() - t0 < 450) requestAnimationFrame(f)
          else done(ys)
        }
        requestAnimationFrame(f)
      }),
    K,
  )
  await toast.getByRole('button', { name: 'Reset layout' }).click()
  const ys = await frames
  expect(ahead(ys, 200, CUBIC_OUT), ys.map((y) => y.v.toFixed(0)).join(' ')).toBeLessThan(AHEAD)
  await settle(page)
  expect(await cv(page).pos(K)).toEqual(p0)
  await expect(toast).toContainText('Layout reset')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await settle(page)
  expect(await cv(page).pos(K)).toEqual(p1)

  // a second move does not say it again
  await expect(toast).toHaveCount(0)
  await dragBy(page, await titleOf(page, K), -20, 0)
  await page.waitForTimeout(250)
  await expect(toast).toHaveCount(0)
  const p2 = (await cv(page).pos(K))!

  // the right-click menu on empty space: Reset layout, with its tip
  const box = (await page.locator('.gc-cv').boundingBox())!
  await page.mouse.click(box.x + box.width - 30, box.y + box.height - 20, { button: 'right' })
  const item = page.locator('.gc-menu .p-contextmenu-item').filter({ hasText: 'Reset layout' })
  await expect(item).toBeVisible()
  expect(await item.getAttribute('aria-disabled')).toBeNull()
  await item.hover()
  await expect(page.locator('.plm-tip, .p-tooltip').filter({ hasText: 'the script is unchanged' })).toBeVisible()
  await item.click()
  await settle(page)
  expect(await cv(page).pos(K)).toEqual(p0)
  expect(p2).not.toEqual(p0)
  // kept: a reload stands on the automatic layout
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(p0)
})

test('with the inspector open, pressing an unselected node selects only it and the inspector shows it', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const g = await groupBar(page, 'l2:list:pick_row_2')
  await page.mouse.click(g.x, g.y)
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  await expect(page.locator('.ih-t')).toContainText('pick_row_2')
  await dragBy(page, await titleOf(page, B), 25, 15)
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_1:decide:0'])
  await expect(page.locator('.ih-t')).not.toContainText('pick_row_2')
  expect(await inspectorOpen(page)).toBe(true)
  expect(await cv(page).level()).toBe('state:list')
})

test('leaving level 2 while an undone reset is still sliding keeps the undo', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const K = 'n:pick_row_1:actions:0'
  await dragBy(page, await titleOf(page, K), 60, 80)
  const p1 = (await cv(page).pos(K))!
  await page.getByRole('button', { name: 'More' }).click()
  await page.locator('.cc-menu .p-menu-item').filter({ hasText: 'Reset layout' }).click()
  await settle(page)
  const toast = page.locator('.p-toast-message')
  await toast.getByRole('button', { name: 'Undo' }).click()
  // straight away, mid-slide: back up a level
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(p1)
})

// Fix round 1 (the board): the Any time section's header is a move handle. Pressing it selects the
// section (its ring shows); dragging it moves the section with its groups, the groups below make
// room, and the place is kept like any level-2 move; the chevron still folds it.
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the Any time section's header selects it, and drags it with its groups`, async ({ page }) => {
    await open(page, 1400, theme)
    await enter(page, 'list')
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('.')
    await settle(page)
    const sel = () => page.evaluate(() => (window as unknown as { __plm: { canvas: { selectedGroups(): string[] } } }).__plm.canvas.selectedGroups())
    const S = 'l2:list:@any'
    const s0 = (await cv(page).groupTitle(S))!
    const below0 = (await cv(page).groupTitle('l2:list:pick_row_0'))!
    // a click on the header (not the chevron) selects the section and leaves its fold alone
    await page.mouse.click(s0.x + s0.width / 2, s0.y + s0.height / 2)
    await settle(page)
    expect(await sel()).toEqual([S])
    expect((await cv(page).groupTitle(S))!.folded).toBe(s0.folded)
    // its ring: the selection colour just outside its top edge
    const ring = await page.evaluate(([x, y]) => {
      const c = document.querySelector<HTMLCanvasElement>('canvas.gc-cv')!
      const b = c.getBoundingClientRect()
      const k = c.width / b.width
      const out: number[][] = []
      for (let d = 0; d <= 6; d++) out.push(Array.from(c.getContext('2d')!.getImageData(Math.round((x - b.left) * k), Math.round((y - d - b.top) * k), 1, 1).data.slice(0, 3)))
      return out
    }, [s0.x + s0.width / 2, s0.y])
    expect(ring.some((c) => c[2] > c[0] + 60 && c[2] > c[1] + 20), ring.join(' ')).toBe(true)
    // dragged by its header: it moves, and the groups below are pushed by the same
    await dragBy(page, { x: s0.x + s0.width / 2, y: s0.y + s0.height / 2 }, 40, 60)
    const s1 = (await cv(page).groupTitle(S))!
    const v = (await cv(page).view()).s
    expect(s1.x - s0.x).toBeCloseTo(40, 0)
    expect(s1.y - s0.y).toBeCloseTo(60, 0)
    expect((await cv(page).groupTitle('l2:list:pick_row_0'))!.y - below0.y).toBeCloseTo(60, 0)
    await expect(page.locator('.p-toast-message')).toContainText('Layout only')
    // kept across leaving and entering again
    await page.keyboard.press('Backspace')
    await expect.poll(() => cv(page).level()).toBe('states')
    await settle(page)
    await enter(page, 'list')
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('.')
    await settle(page)
    const sA = (await cv(page).groupTitle(S))!
    const bA = (await cv(page).groupTitle('l2:list:pick_row_0'))!
    // the section stands 40 px (at the old zoom) right of where it began, against the groups below
    expect((sA.x - bA.x) / (await cv(page).view()).s).toBeCloseTo((s0.x - below0.x + 40) / v, 0)
  })
