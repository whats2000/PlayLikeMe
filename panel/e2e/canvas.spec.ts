import type { Page } from '@playwright/test'
import { expect, expectNoSidewaysScroll, openPanel, test } from './helpers'

interface Rect {
  x: number
  y: number
  width: number
  height: number
  hidden?: boolean
}
interface Hook {
  view(): { s: number; tx: number; ty: number }
  toGraph(x: number, y: number): [number, number]
  toClient(x: number, y: number): [number, number]
  nodeRect(key: string): Rect | null
  groupTitle(key: string): (Rect & { folded: boolean; k: number; fullHeight: number }) | null
  busy(): boolean
  selected(): string[]
  pos(key: string): [number, number] | null
  size(key: string): [number, number] | null
  /** the title text as last drawn, in screen px; the group arrow's width in screen px */
  titlePx(key: string): number
  arrowPx(key: string): number
  dwellDrawn(key: string): string | null
  /** what litegraph itself has selected */
  canvasSelected(): string[]
  wires(): { a: string; b: string; count: number; sa: string; sb: string; ends: [number, number][]; mid: [number, number] }[]
  level(): string
  enterPoint(sid: string): [number, number] | null
}
type W = { __plm: { canvas: Hook } }

/** the canvas test hook, called in the page */
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  toGraph: (x: number, y: number) => p.evaluate(([a, b]) => (window as unknown as W).__plm.canvas.toGraph(a, b), [x, y]),
  toClient: (x: number, y: number) => p.evaluate(([a, b]) => (window as unknown as W).__plm.canvas.toClient(a, b), [x, y]),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  pos: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.pos(key), k),
  titlePx: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.titlePx(key), k),
  arrowPx: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.arrowPx(key), k),
  dwellDrawn: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.dwellDrawn(key), k),
  canvasSelected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.canvasSelected()),
  wires: () => p.evaluate(() => (window as unknown as W).__plm.canvas.wires()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
})

async function open(page: Page, width = 1200, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const pct = (p: Page) => p.locator('.cc-pct')
const inspectorOpen = (p: Page) => p.locator('.work').evaluate((e) => !e.classList.contains('closed'))
const title = async (p: Page, key: string) => {
  const r = (await cv(p).nodeRect(key))!
  return { x: r.x + 40, y: r.y + 12 }
}
/** a spot on the canvas with nothing on it */
async function empty(p: Page) {
  const box = (await p.locator('.gc-cv').boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height - 30 }
}

test('the wheel zooms at the pointer: the point under it stays put', async ({ page }) => {
  await open(page)
  const m = await title(page, 's:list')
  const x = m.x + 30
  const y = m.y + 50
  const g = await cv(page).toGraph(x, y)
  const s0 = (await cv(page).view()).s
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -120)
  await expect.poll(async () => (await cv(page).view()).s).not.toBe(s0)
  const back = await cv(page).toClient(g[0], g[1])
  expect(Math.abs(back[0] - x)).toBeLessThanOrEqual(2)
  expect(Math.abs(back[1] - y)).toBeLessThanOrEqual(2)
  // the readout follows
  const s1 = (await cv(page).view()).s
  await expect(pct(page)).toHaveText(`${Math.round(s1 * 100)}%`)
})

test('. fits: after zooming away the percentage comes back to the fit', async ({ page }) => {
  await open(page)
  const fit = await pct(page).textContent()
  const e = await empty(page)
  // focus the canvas without clicking it: a click on empty space now closes the inspector, which resizes the canvas and so the fit
  await page.locator('.gc-cv').focus()
  await page.mouse.move(e.x, e.y)
  await page.mouse.wheel(0, -300)
  await expect(pct(page)).not.toHaveText(fit!)
  await page.keyboard.press('.')
  await settle(page)
  await expect(pct(page)).toHaveText(fit!)
})

test('zoom buttons step and animate; the percentage returns to 100 %; the range is 25-250 %', async ({ page }) => {
  await open(page)
  await page.locator('.cc-pct').click()
  await settle(page)
  await expect(pct(page)).toHaveText('100%')
  const plus = page.getByRole('button', { name: /Zoom in/ })
  // clicks during the animation go on from its end: 5 quick clicks = 1.25^5, capped at 250 %
  for (let i = 0; i < 5; i++) await plus.click()
  await settle(page)
  await expect(pct(page)).toHaveText('250%')
  const minus = page.getByRole('button', { name: /Zoom out/ })
  for (let i = 0; i < 12; i++) await minus.click()
  await settle(page)
  await expect(pct(page)).toHaveText('25%')
})

test('dragging a node title moves it, does not open the inspector, and the place survives a reload', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await settle(page)
  const before = (await cv(page).pos('s:list'))!
  const s = (await cv(page).view()).s
  const t = await title(page, 's:list')
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  await page.mouse.move(t.x + 50, t.y, { steps: 5 })
  await page.mouse.move(t.x + 100, t.y, { steps: 5 })
  await page.mouse.up()
  const after = (await cv(page).pos('s:list'))!
  // snapping may pull it at most 8 screen px towards a grid line
  expect(Math.abs((after[0] - before[0]) * s - 100)).toBeLessThanOrEqual(8)
  expect(Math.abs(after[1] - before[1]) * s).toBeLessThanOrEqual(8)
  await page.waitForTimeout(100)
  expect(await inspectorOpen(page)).toBe(false)
  // the drag selected it
  expect(await cv(page).selected()).toEqual(['state:list'])

  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  expect(await cv(page).pos('s:list')).toEqual([Math.round(after[0]), Math.round(after[1])])
})

test('dragging two selected nodes moves only them; a reload puts every node where the drag left it', async ({ page }) => {
  await open(page)
  const keys = ['s:menu', 's:list', 's:result', 'e:close_popup']
  const all = async () => Object.fromEntries(await Promise.all(keys.map(async (k) => [k, (await cv(page).pos(k))!] as const)))
  const before = await all()
  const s = (await cv(page).view()).s
  // menu, then Ctrl+click result; drag result's title 70 px down: both move
  const m = await title(page, 's:menu')
  await page.mouse.click(m.x, m.y)
  await page.keyboard.down('Control')
  const r = await title(page, 's:result')
  await page.mouse.click(r.x, r.y)
  await page.keyboard.up('Control')
  expect((await cv(page).selected()).sort()).toEqual(['state:menu', 'state:result'])
  await page.mouse.move(r.x, r.y)
  await page.mouse.down()
  await page.mouse.move(r.x, r.y + 35, { steps: 5 })
  await page.mouse.move(r.x, r.y + 70, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(100)
  await settle(page)
  const after = await all()
  const dy = after['s:result'][1] - before['s:result'][1]
  // snapping may pull it at most 8 screen px towards a grid line
  expect(Math.abs(dy * s - 70)).toBeLessThanOrEqual(8)
  for (const k of ['s:menu', 's:result']) expect(after[k], k).toEqual([before[k][0], before[k][1] + dy])
  // the nodes not dragged stay exactly where they were
  for (const k of ['s:list', 'e:close_popup']) expect(after[k], k).toEqual(before[k])

  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  const back = await all()
  for (const k of keys) expect(back[k], k).toEqual([Math.round(after[k][0]), Math.round(after[k][1])])
})

// a live run stands the canvas on a new step many times a second, a drag or not
for (const held of [false, true])
  test(`a node dragged while the run steps on stays under the pointer${held ? ', also let go without another move' : ''}`, async ({ page }) => {
    await open(page)
    const step = async (key: string) => {
      const track = page.locator('[data-region="timeline"] .tl-track')
      const was = await track.getAttribute('aria-valuenow')
      await track.dispatchEvent('keydown', { key, bubbles: true })
      await expect(track).not.toHaveAttribute('aria-valuenow', was!)
    }
    const before = (await cv(page).pos('s:list'))!
    const others = async () => Promise.all(['s:menu', 's:result', 'e:close_popup'].map((k) => cv(page).pos(k)))
    const rest = await others()
    const t = await title(page, 's:list')
    await page.mouse.move(t.x, t.y)
    await page.mouse.down()
    await page.mouse.move(t.x + 40, t.y + 45, { steps: 5 })
    await page.mouse.move(t.x + 80, t.y + 90, { steps: 5 })
    const at = (await cv(page).pos('s:list'))!
    expect(at).not.toEqual(before)
    await step('ArrowLeft')
    expect(await cv(page).pos('s:list')).toEqual(at)
    await step('ArrowRight')
    expect(await cv(page).pos('s:list')).toEqual(at)
    expect(await others()).toEqual(rest)
    if (!held) await page.mouse.move(t.x + 80, t.y + 91)
    const drop = (await cv(page).pos('s:list'))!
    await page.mouse.up()
    await page.waitForTimeout(100)
    expect(await cv(page).pos('s:list')).toEqual(drop)
    // and the next step leaves it there
    await step('ArrowLeft')
    expect(await cv(page).pos('s:list')).toEqual(drop)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('plm.canvas.layout') ?? '{}').toy['s:list'])
    expect(saved).toEqual(drop.map(Math.round))
  })

test('a drag pressed right after a click is still kept: every dragged node is saved where it was dropped', async ({ page }) => {
  await open(page)
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('plm.canvas.layout') ?? '{}').toy ?? {})
  // quick hands: Ctrl+click adds result, and the drag starts with no pause after that click
  for (let i = 0; i < 8; i++) {
    const m = await title(page, 's:menu')
    await page.mouse.click(m.x, m.y)
    await page.keyboard.down('Control')
    const r = await title(page, 's:result')
    await page.mouse.click(r.x, r.y)
    await page.keyboard.up('Control')
    await page.mouse.down()
    const dy = i % 2 ? -60 : 60
    await page.mouse.move(r.x, r.y + dy / 2, { steps: 3 })
    await page.mouse.move(r.x, r.y + dy, { steps: 3 })
    await page.mouse.up()
    await page.waitForTimeout(50)
    const at = await saved()
    for (const k of ['s:menu', 's:result']) {
      const p = (await cv(page).pos(k))!
      expect(at[k], `round ${i}: ${k}`).toEqual([Math.round(p[0]), Math.round(p[1])])
    }
  }
})

// litegraph calls a press a drag once it is held past 150 ms with any move, or drifts over 6 px;
// the inspector must agree with it, or a held press with a little jitter opens it
test('a held press with a few px of jitter is a drag: the inspector stays closed', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await settle(page)
  const before = (await cv(page).pos('s:list'))!
  const s = (await cv(page).view()).s
  const t = await title(page, 's:list')
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  await page.waitForTimeout(300)
  await page.mouse.move(t.x + 1, t.y, { steps: 1 })
  await page.mouse.move(t.x + 2, t.y, { steps: 1 })
  await page.mouse.up()
  await page.waitForTimeout(150)
  expect(await inspectorOpen(page)).toBe(false)
  const after = (await cv(page).pos('s:list'))!
  // snapping may pull it at most 8 screen px towards a grid line
  expect(Math.abs(after[0] - before[0]) * s).toBeLessThanOrEqual(8)
  expect(Math.abs(after[1] - before[1]) * s).toBeLessThanOrEqual(8)
})

test('a slow 30 px drag of a node does not open the inspector', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await settle(page)
  const t = await title(page, 's:list')
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(t.x + i * 3, t.y)
    await page.waitForTimeout(40)
  }
  await page.mouse.up()
  await page.waitForTimeout(150)
  expect(await inspectorOpen(page)).toBe(false)
})

test('a quick click on a node (no movement) still opens the inspector', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await settle(page)
  const t = await title(page, 's:list')
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  await page.waitForTimeout(50)
  await page.mouse.up()
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  expect(await cv(page).selected()).toEqual(['state:list'])
})

test('a click selects and opens the inspector; Ctrl+click adds; Esc clears; Ctrl+A selects all', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  const a = await title(page, 's:menu')
  await page.mouse.click(a.x, a.y)
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  expect(await cv(page).selected()).toEqual(['state:menu'])
  await expect(page.locator('.ih-t')).toHaveText('menu')
  const b = await title(page, 's:result')
  await page.keyboard.down('Control')
  await page.mouse.click(b.x, b.y)
  await page.keyboard.up('Control')
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu', 'state:result'])
  await expect(page.locator('.ih-t')).toHaveText('result')
  await expect(page.locator('.ih-plus')).toHaveText('+1')
  await page.keyboard.press('Escape')
  await expect.poll(() => cv(page).selected()).toEqual([])
  // Esc cleared the selection first; the inspector is still open
  expect(await inspectorOpen(page)).toBe(true)
  await page.keyboard.press('Control+a')
  await expect.poll(async () => (await cv(page).selected()).length).toBeGreaterThanOrEqual(3)
})

test('dragging empty space pans without changing the selection', async ({ page }) => {
  await open(page)
  const a = await title(page, 's:menu')
  await page.mouse.click(a.x, a.y)
  const v0 = await cv(page).view()
  const e = await empty(page)
  await page.mouse.move(e.x, e.y)
  await page.mouse.down()
  await page.mouse.move(e.x - 60, e.y - 20, { steps: 6 })
  await page.mouse.up()
  const v1 = await cv(page).view()
  expect(Math.round(v1.tx - v0.tx)).toBe(-60)
  expect(await cv(page).selected()).toEqual(['state:menu'])
})

test('the any-time group folds and opens by its title arrow, and the fold is remembered', async ({ page }) => {
  await open(page)
  const g0 = (await cv(page).groupTitle('g:any'))!
  // no any-time event fired on this step: the group starts folded to its title
  expect(g0.folded).toBe(true)
  expect((await cv(page).nodeRect('e:close_popup'))!.hidden).toBe(true)
  await page.mouse.click(g0.x + 8, g0.y + g0.height / 2)
  await settle(page)
  const g1 = (await cv(page).groupTitle('g:any'))!
  expect(g1.folded).toBe(false)
  expect(g1.fullHeight).toBeGreaterThan(g0.fullHeight + 20)
  expect((await cv(page).nodeRect('e:close_popup'))!.hidden).toBe(false)
  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  expect((await cv(page).groupTitle('g:any'))!.folded).toBe(false)
})

test('Reset layout puts a moved node back and Undo returns it', async ({ page }) => {
  await open(page)
  const auto = (await cv(page).pos('s:result'))!
  const t = await title(page, 's:result')
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  await page.mouse.move(t.x + 30, t.y + 120, { steps: 8 })
  await page.mouse.up()
  const moved = (await cv(page).pos('s:result'))!
  expect(moved[1]).toBeGreaterThan(auto[1] + 50)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Reset layout' }).click()
  await settle(page)
  expect(await cv(page).pos('s:result')).toEqual(auto)
  await page.locator('.p-toast-message').getByRole('button', { name: 'Undo' }).click()
  await settle(page)
  await expect.poll(() => cv(page).pos('s:result')).toEqual(moved)
})

test('wire tooltip lists event (from→to) ×n; node tooltip names the frame source', async ({ page }) => {
  await open(page)
  const b = (await cv(page).nodeRect('s:list'))!
  // the menu-list wire runs between the two nodes' facing sides: hover its middle, beside the count
  const w = (await cv(page).wires()).find((x) => [x.a, x.b].sort().join() === 'list,menu')!
  await page.mouse.move(w.mid[0], w.mid[1] + 3)
  await expect(page.locator('.gc-tip')).toHaveText('start (menu→list) ×2')
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await expect(page.locator('.gc-tip')).toContainText('list')
  await expect(page.locator('.gc-tip')).toContainText('Frame: from the last run')
})

for (const theme of ['light', 'dark'] as const)
  test(`400 px ${theme}: the canvas fits without sideways scroll`, async ({ page }) => {
    await open(page, 400, theme)
    await expectNoSidewaysScroll(page)
    const cc = (await page.locator('.cc').boundingBox())!
    const bc = (await page.locator('.bc').boundingBox())!
    expect(bc.x + bc.width).toBeLessThanOrEqual(cc.x)
    expect(cc.x + cc.width).toBeLessThanOrEqual(400)
    // zoomed out to fit, titles grow to stay readable, the group arrow with them
    expect((await cv(page).view()).s).toBeLessThan(0.5)
    for (const k of ['s:menu', 's:list', 's:result']) expect(await cv(page).titlePx(k)).toBeGreaterThanOrEqual(10)
    expect(await cv(page).arrowPx('g:any')).toBeGreaterThanOrEqual(7)
    await page.screenshot({ path: `test-results/canvas-400-${theme}.png` })
  })

test('at 100 % and up titles are their own size again', async ({ page }) => {
  await open(page, 400)
  await page.locator('.cc-pct').click()
  await settle(page)
  await expect.poll(() => cv(page).titlePx('s:menu')).toBe(13)
})

test('members of a folded group are never selected or moved, by Ctrl+A or a box', async ({ page }) => {
  await open(page)
  expect((await cv(page).nodeRect('e:close_popup'))!.hidden).toBe(true)
  const hiddenAt = await cv(page).pos('e:close_popup')
  // a box over where the folded members are
  const r = (await cv(page).nodeRect('e:close_popup'))!
  await page.keyboard.down('Control')
  await page.mouse.move(r.x - 6, r.y + 2)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width + 6, r.y + r.height + 40, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Control')
  expect(await cv(page).canvasSelected()).toEqual([])
  expect(await cv(page).selected()).toEqual([])
  // Ctrl+A, then drag everything selected
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Control+a')
  await expect.poll(async () => (await cv(page).selected()).length).toBeGreaterThanOrEqual(3)
  for (const k of [...(await cv(page).selected()), ...(await cv(page).canvasSelected())]) expect(k).not.toContain('close_popup')
  const t = await title(page, 's:list')
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  await page.mouse.move(t.x + 60, t.y + 40, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await cv(page).pos('e:close_popup')).toEqual(hiddenAt)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('plm.canvas.layout') ?? '{}'))
  expect(Object.keys(saved.toy ?? {})).toContain('s:list')
  expect(Object.keys(saved.toy ?? {}).filter((k) => k.startsWith('e:'))).toEqual([])
})

test('while the ⋯ menu is open a click on the canvas only closes it', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await page.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('menuitem', { name: 'Reset layout' })).toBeVisible()
  const a = await title(page, 's:menu')
  await page.mouse.click(a.x, a.y)
  await expect(page.getByRole('menuitem', { name: 'Reset layout' })).toBeHidden()
  await page.waitForTimeout(100)
  expect(await cv(page).selected()).toEqual([])
  expect(await cv(page).canvasSelected()).toEqual([])
  expect(await inspectorOpen(page)).toBe(false)
})

test('Esc outside the canvas leaves its selection; inside it clears the canvas too', async ({ page }) => {
  await open(page)
  const a = await title(page, 's:menu')
  await page.mouse.click(a.x, a.y)
  await expect.poll(() => cv(page).canvasSelected()).toEqual(['state:menu'])
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  // focus outside the canvas region: Esc goes to the inspector, the selection stays
  await page.getByRole('button', { name: /^Close/ }).focus()
  await page.keyboard.press('Escape')
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  expect(await cv(page).selected()).toEqual(['state:menu'])
  expect(await cv(page).canvasSelected()).toEqual(['state:menu'])
  // from the canvas Esc clears the selection, in the store and on the canvas
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Escape')
  await expect.poll(() => cv(page).selected()).toEqual([])
  expect(await cv(page).canvasSelected()).toEqual([])
})

// The demo's wires leave and enter a state beside its title, on the first slot line (14 px under
// the title bar), so the count between two neighbours sits at title height, not halfway down.
test('wires between neighbours run at the title line; the count sits on it, above the nodes', async ({ page }) => {
  await open(page)
  const w = (await cv(page).wires()).find((x) => [x.a, x.b].sort().join() === 'list,menu')!
  expect(w).toBeTruthy()
  expect([w.sa, w.sb].sort().join()).toBe('l,r')
  const s = (await cv(page).view()).s
  const [, menuBody] = await cv(page).toClient(...((await cv(page).pos('s:menu'))!))
  const [, listBody] = await cv(page).toClient(...((await cv(page).pos('s:list'))!))
  const port = 14 * s
  expect(Math.abs(w.ends[0][1] - (w.a === 'menu' ? menuBody : listBody) - port)).toBeLessThan(1)
  expect(Math.abs(w.ends[1][1] - (w.b === 'menu' ? menuBody : listBody) - port)).toBeLessThan(1)
  expect(Math.abs(w.mid[1] - menuBody - port)).toBeLessThan(1)
  // in the top third of the node, not halfway down
  const r = (await cv(page).nodeRect('s:menu'))!
  expect(w.mid[1] - r.y).toBeLessThan(r.height / 3)
})

/** each wire's sides and its two ends, in graph px from the top-left corner of its node */
async function wireEnds(page: Page) {
  const s = (await cv(page).view()).s
  const out: Record<string, unknown> = {}
  for (const w of await cv(page).wires()) {
    const ra = (await cv(page).nodeRect(`s:${w.a}`))!
    const rb = (await cv(page).nodeRect(`s:${w.b}`))!
    const rel = (p: [number, number], r: Rect) => [Math.round((p[0] - r.x) / s), Math.round((p[1] - r.y) / s)]
    out[`${w.a}-${w.b}`] = { sides: w.sa + w.sb, a: rel(w.ends[0], ra), b: rel(w.ends[1], rb) }
  }
  return out
}

// As in the demo, a zoom only changes the view: the title bars and the layout stay as the fit made
// them, so a wire keeps its sides and its ends keep their place on each node, at every zoom.
test('the wheel zooms the view, never where the wires meet the nodes', async ({ page }) => {
  await open(page, 1400)
  const ends = () => wireEnds(page)
  const at = await ends()
  expect(Object.keys(at).length).toBe(3)
  const box = (await page.locator('.gc-cv').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // out past the zoom where titles would grow (titleScale > 1 below ~81 %), then in past 100 %
  const seen: number[] = []
  for (const dy of [...Array(5).fill(120), ...Array(9).fill(-120)]) {
    await page.mouse.wheel(0, dy)
    await settle(page)
    await page.waitForTimeout(80)
    seen.push((await cv(page).view()).s)
    expect({ s: seen.at(-1), ends: await ends() }).toEqual({ s: seen.at(-1), ends: at })
  }
  expect(Math.min(...seen)).toBeLessThan(0.6)
  expect(Math.max(...seen)).toBeGreaterThan(1.2)
})

/** level 1 as laid out on screen: every wire's sides and ends on its nodes, every node's rect */
const layoutShot = async (page: Page) => ({
  ends: await wireEnds(page),
  rects: await Promise.all(['s:menu', 's:list', 's:result'].map(async (k) => Object.values((await cv(page).nodeRect(k))!).map((v) => (typeof v === 'number' ? Math.round(v) : v)))),
})
/** enter `sid` by its |→, note level 2's zoom, and leave with Backspace */
async function enterAndLeave(page: Page, sid: string): Promise<number> {
  const [x, y] = (await cv(page).enterPoint(sid))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe(`state:${sid}`)
  await settle(page)
  const s2 = (await cv(page).view()).s
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  return s2
}

// Leaving a state brings level 1 back as it was entered, at the title size it had then (the
// demo's), even when the zoom it was left at would fit other titles: nothing moves on the way back.
test('entering a state and leaving it moves no node and no wire end on level 1', async ({ page }) => {
  await open(page, 1400)
  const box = (await page.locator('.gc-cv').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // out to where a fit would grow the titles (below ~81 %); the bars keep the fit's size
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 120)
    await settle(page)
  }
  await expect.poll(async () => (await cv(page).view()).s).toBeLessThan(0.75)
  const before = await layoutShot(page)
  await enterAndLeave(page, 'menu')
  expect(await layoutShot(page)).toEqual(before)
})

// The title size level 1 is left with is its own, taken before level 2 sizes its titles for its
// own zoom: a narrow fit's large titles come back as they were. (Level 1 laid out for a 400 px
// canvas has the demo's 80 px pictures, so it fits at about 41 %, no longer 28 %: still far under
// the ~81 % below which titles grow.)
test('a narrow level 1 comes back from its first state as it was', async ({ page }) => {
  await open(page, 400)
  expect((await cv(page).view()).s).toBeLessThan(0.5)
  const before = await layoutShot(page)
  // level 2's own zoom fits other titles than level 1's
  expect(await enterAndLeave(page, 'list')).toBeGreaterThan(0.6)
  expect(await layoutShot(page)).toEqual(before)
})

// ...and a level 1 fitted wide (titles at their own size) keeps that size, though its first state
// opens zoomed out far enough to grow level 2's titles.
test('a wide level 1 comes back from a zoomed-out first state at its own title size', async ({ page }) => {
  await open(page, 1400)
  expect((await cv(page).view()).s).toBeGreaterThan(0.82)
  // a narrow window from now on: level 1, untouched, refits to it once the size settles (and lays
  // itself out for it); level 2 opens zoomed out to fit it
  await page.setViewportSize({ width: 750, height: 800 })
  await settle(page)
  const before = await layoutShot(page)
  // a state whose |→ is still on the canvas
  const cb = (await page.locator('.gc-cv').boundingBox())!
  let sid = ''
  for (const s of ['menu', 'list', 'result']) {
    const [x, y] = (await cv(page).enterPoint(s))!
    if (!sid && x > cb.x + 10 && x < cb.x + cb.width - 10 && y > cb.y + 40 && y < cb.y + cb.height - 10) sid = s
  }
  expect(sid).not.toBe('')
  expect(await enterAndLeave(page, sid)).toBeLessThan(0.82)
  expect(await layoutShot(page)).toEqual(before)
})

// A level keeps its view only if the author moved it (the demo's fitted flag): level 1 left fitted
// comes back fitted to the canvas as it is now; one the author zoomed comes back as they left it.
test('a level left fitted fits again on the way back; one the author moved comes back as it was', async ({ page }) => {
  await open(page, 1400)
  const fit1 = await cv(page).view()
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
  await page.setViewportSize({ width: 800, height: 800 })
  await settle(page)
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  // fitted to the narrower canvas, not the view it was left at
  expect((await cv(page).view()).s).toBeLessThan(fit1.s - 0.01)
  // zoomed by the author: kept through a visit to level 2
  const box = (await page.locator('.gc-cv').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -120)
  await settle(page)
  const moved = await cv(page).view()
  await enterAndLeave(page, 'menu')
  const back = await cv(page).view()
  expect(Math.abs(back.s - moved.s)).toBeLessThan(0.005)
  expect(Math.abs(back.tx - moved.tx)).toBeLessThan(1.5)
})

// A wire's end ring is drawn above the nodes, as in the demo: zoomed in on the ring at a node's
// edge, its stroke shows the same on the node's side as on the outside (under the node, the
// node's side would be the node's own colour).
test('a wire end ring is drawn above the node it touches', async ({ page }) => {
  await open(page)
  let w = (await cv(page).wires()).find((x) => [x.a, x.b].sort().join() === 'list,menu')!
  // zoom in about the ring on the left node's right edge
  const end = w.sa === 'r' ? w.ends[0] : w.ends[1]
  await page.mouse.move(end[0], end[1])
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -120)
  await settle(page)
  await page.waitForTimeout(300)
  w = (await cv(page).wires()).find((x) => [x.a, x.b].sort().join() === 'list,menu')!
  const [x, y] = w.sa === 'r' ? w.ends[0] : w.ends[1]
  const s = (await cv(page).view()).s
  expect(s).toBeGreaterThan(2)
  const left = (await cv(page).nodeRect(`s:${w.sa === 'r' ? w.a : w.b}`))!
  const px = await page.evaluate(
    ([x, y, r, lx]) => {
      const c = document.querySelector<HTMLCanvasElement>('.gc-cv')!
      const b = c.getBoundingClientRect()
      const k = c.width / b.width
      const ctx = c.getContext('2d')!
      const at = (cx: number, cy: number) => Array.from(ctx.getImageData(Math.round((cx - b.left) * k), Math.round((cy - b.top) * k), 1, 1).data)
      // the stroke, just above the wire, on the node's side (left) and on the outside (right)
      const dy = r * 0.7
      const dx = Math.sqrt(r * r - dy * dy)
      // and beside the ring inside the node: the node's own padding (as the ring's fill), never its picture
      // (the body colour, read 3 px under the title bar, above any picture)
      return { inside: at(x - dx, y - dy), outside: at(x + dx, y - dy), body: at(x - r - 6, y - 11 * (r / 3.6)), beside: at(x - 16 * (r / 3.6), y) }
    },
    [x, y, 3.6 * s, left.x] as const,
  )
  for (let i = 0; i < 3; i++) expect(Math.abs(px.inside[i] - px.outside[i])).toBeLessThan(40)
  for (let i = 0; i < 3; i++) expect(Math.abs(px.beside[i] - px.body[i])).toBeLessThan(12)
})

// B5: narrow widths and zoom, as the demo. At 400 px the − and + move into ⋯ (which then carries
// zoom in, zoom out and 100 %); a title grows only into the room its dwell leaves; one wheel notch
// zooms x1.16 (the demo's exp(0.0015 per deltaY)), a trackpad's small delta a little.
test('400 px: − and + move into ⋯, which zooms in, out and to 100 %', async ({ page }) => {
  await open(page, 400)
  await expect(page.getByRole('button', { name: /^Zoom out/ })).toBeHidden()
  await expect(page.getByRole('button', { name: /^Zoom in/ })).toBeHidden()
  await expect(pct(page)).toBeVisible()
  await expect(page.locator('.cc-fit')).toBeVisible()
  await expectNoSidewaysScroll(page)
  const more = page.locator('.cc-more')
  await more.click()
  const items = page.locator('.cc-menu [role=menuitem]')
  await expect(items).toHaveText([/Zoom in/, /Zoom out/, /100\s?%/, /Minimap/, /Reset layout/])
  const s0 = (await cv(page).view()).s
  await page.getByRole('menuitem', { name: /Zoom in/ }).click()
  await settle(page)
  expect((await cv(page).view()).s / s0).toBeCloseTo(1.25, 2)
  await more.click()
  await page.getByRole('menuitem', { name: /Zoom out/ }).click()
  await settle(page)
  expect((await cv(page).view()).s / s0).toBeCloseTo(1, 2)
  await more.click()
  await page.getByRole('menuitem', { name: /100\s?%/ }).click()
  await settle(page)
  await expect(pct(page)).toHaveText('100%')
})

// owner, 2026-12-14: while the bar shows − and +, ⋯ does not repeat them; it keeps what the bar lacks
test('1400 px: − and + stay in the bar, and ⋯ carries only what the bar lacks', async ({ page }) => {
  await open(page, 1400)
  await expect(page.getByRole('button', { name: /^Zoom out/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Zoom in/ })).toBeVisible()
  await page.locator('.cc-more').click()
  await expect(page.locator('.cc-menu [role=menuitem]')).toHaveText([/Minimap/, /Reset layout/])
})

for (const theme of ['light', 'dark'] as const)
  test(`400 px ${theme}: titles stay readable but never push out the dwell time`, async ({ page }) => {
    await open(page, 400, theme)
    expect((await cv(page).view()).s).toBeLessThan(0.5)
    for (const k of ['s:menu', 's:list', 's:result']) {
      expect(await cv(page).dwellDrawn(k), k).toMatch(/s$/)
      expect(await cv(page).titlePx(k), k).toBeGreaterThanOrEqual(9.5)
    }
  })

test('one wheel notch zooms x1.16 at the pointer; a trackpad delta zooms a little', async ({ page }) => {
  await open(page, 1400)
  await page.locator('.cc-pct').click()
  await settle(page)
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const s0 = (await cv(page).view()).s
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await cv(page).view()).s).not.toBe(s0)
  const s1 = (await cv(page).view()).s
  expect(s1 / s0).toBeCloseTo(Math.exp(0.15), 2)
  await page.mouse.wheel(0, 100)
  await expect.poll(async () => (await cv(page).view()).s).not.toBe(s1)
  expect((await cv(page).view()).s / s0).toBeCloseTo(1, 2)
  const s2 = (await cv(page).view()).s
  await page.mouse.wheel(0, -10)
  await expect.poll(async () => (await cv(page).view()).s).not.toBe(s2)
  expect((await cv(page).view()).s / s2).toBeCloseTo(Math.exp(0.015), 3)
})

// B6: selection on level 1 follows the owner's ComfyUI ruling (2026-12-14) and plm2-node-move:
// pressing an unselected node selects only it (Shift/Ctrl adds), dragging a selected node moves the
// whole selection, the selection stays after the drag, and a drag never enters a state nor opens a
// closed inspector (an open one shows the node the drag selected).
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
test('level 1 drag-select: a press selects only it, a drag moves the selection and keeps it, never opens or enters', async ({ page }) => {
  await open(page, 1400)
  const head = page.locator('.ih-t')
  // a click on menu selects it and opens the inspector; close it
  const m = await title(page, 's:menu')
  await page.mouse.click(m.x, m.y)
  expect(await cv(page).selected()).toEqual(['state:menu'])
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await settle(page)

  // dragging the unselected list selects only it (menu is dropped), moves only it, stays closed
  const p0 = await Promise.all(['s:menu', 's:list', 's:result'].map((k) => cv(page).pos(k)))
  await dragBy(page, await title(page, 's:list'), 0, 60)
  expect(await cv(page).selected()).toEqual(['state:list'])
  expect(await cv(page).canvasSelected()).toEqual(['state:list'])
  const p1 = await Promise.all(['s:menu', 's:list', 's:result'].map((k) => cv(page).pos(k)))
  expect(p1[0]).toEqual(p0[0])
  expect(p1[1]![1]).toBeGreaterThan(p0[1]![1])
  expect(p1[2]).toEqual(p0[2])
  expect(await inspectorOpen(page)).toBe(false)
  expect(await cv(page).level()).toBe('states')

  // Shift+press-and-drag on the unselected result adds it, and the whole selection moves
  await dragBy(page, await title(page, 's:result'), 0, 40, ['Shift'])
  expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:result'])
  const p2 = await Promise.all(['s:menu', 's:list', 's:result'].map((k) => cv(page).pos(k)))
  expect(p2[0]).toEqual(p1[0])
  expect(p2[1]![1] - p1[1]![1]).toBeCloseTo(p2[2]![1] - p1[2]![1], 5)
  expect(p2[1]![1]).toBeGreaterThan(p1[1]![1])

  // dragging a selected one (no keys) moves both and keeps both selected
  await dragBy(page, await title(page, 's:list'), 0, -50)
  expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:result'])
  expect(await cv(page).canvasSelected().then((x) => x.sort())).toEqual(['state:list', 'state:result'])
  const p3 = await Promise.all(['s:menu', 's:list', 's:result'].map((k) => cv(page).pos(k)))
  expect(p3[1]![1]).toBeLessThan(p2[1]![1])
  expect(p3[1]![1] - p2[1]![1]).toBeCloseTo(p3[2]![1] - p2[2]![1], 5)
  expect(p3[0]).toEqual(p2[0])
  expect(await inspectorOpen(page)).toBe(false)
  expect(await cv(page).level()).toBe('states')

  // with the inspector open, dragging the unselected menu selects only it and the inspector shows it
  await page.mouse.click((await title(page, 's:list')).x, (await title(page, 's:list')).y)
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  await expect(head).toHaveText('list')
  await dragBy(page, await title(page, 's:menu'), 30, 0)
  expect(await cv(page).selected()).toEqual(['state:menu'])
  await expect(head).toHaveText('menu')
  expect(await cv(page).level()).toBe('states')
})

// C5: a state's title starts with the quiet status dot, as level 2's titles do (the demo's).
const DOT = { light: [0xa3, 0xa3, 0xaa], dark: [0x6e, 0x76, 0x81] }
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: every state title starts with the grey status dot`, async ({ page }) => {
    await open(page, 1400, theme)
    const s = (await cv(page).view()).s
    const th = (await cv(page).groupTitle('g:any'))!.height
    for (const k of ['s:menu', 's:list', 's:result']) {
      const r = (await cv(page).nodeRect(k))!
      const px = await page.evaluate(
        ([x, y]) => {
          const c = document.querySelector<HTMLCanvasElement>('canvas.gc-cv')!
          const b = c.getBoundingClientRect()
          const q = c.width / b.width
          return Array.from(c.getContext('2d')!.getImageData(Math.round((x - b.left) * q), Math.round((y - b.top) * q), 1, 1).data.slice(0, 3))
        },
        [r.x + 15 * s, r.y + th / 2],
      )
      expect(px.every((v, i) => Math.abs(v - DOT[theme][i]) <= 28), `${k} dot ${px}`).toBe(true)
    }
  })

// The demo's keyboard entry (graph.js:229, 748-750): Tab into the canvas lands on the first node
// (Shift+Tab on the last), and the canvas, focused from the keyboard, says its keys.
test('Tab into the canvas lands on the first node and the canvas says its keys', async ({ page }) => {
  await open(page)
  const keys = 'Tab to pick a node · Enter selects, Enter again enters · ← → change step · . fits'
  await expect(page.locator('.gc-cv')).toHaveAttribute('aria-label', keys)
  const focused = () => page.evaluate(() => (window as unknown as { __plm: { canvas: { focused(): string | null } } }).__plm.canvas.focused())
  const onCanvas = () => page.evaluate(() => document.activeElement?.classList.contains('gc-cv') ?? false)
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  for (let i = 0; i < 40 && !(await onCanvas()); i++) await page.keyboard.press('Tab')
  expect(await onCanvas()).toBe(true)
  await expect.poll(focused).toBe('s:menu')
  await expect(page.locator('.gc-tip')).toHaveText(keys)
  // past its last item Tab leaves the canvas; Shift+Tab back in lands on that last item
  let last: string | null = null
  for (let i = 0; i < 20 && (await onCanvas()); i++) {
    last = (await focused()) ?? last
    await page.keyboard.press('Tab')
  }
  expect(await onCanvas()).toBe(false)
  await page.keyboard.press('Shift+Tab')
  expect(await onCanvas()).toBe(true)
  await expect.poll(focused).toBe(last)
})

// The demo's `.` works anywhere in the canvas area (graph.js:731-732): after a click on a zoom
// button or a crumb, `.` still fits.
test('`.` fits from the canvas buttons too, not only from the canvas', async ({ page }) => {
  await open(page)
  const fit = await page.locator('.cc-pct').textContent()
  await page.getByRole('button', { name: /Zoom in/ }).click()
  await settle(page)
  await expect(page.locator('.cc-pct')).not.toHaveText(fit!)
  await page.keyboard.press('.')
  await settle(page)
  await expect(page.locator('.cc-pct')).toHaveText(fit!)
})

// The demo pans a node the inspector now covers back into view once the inspector is out
// (panel.js:444, 490): the node clicked at the right edge is not left under the panel.
test('opening the inspector on a node at the right edge brings that node back into view', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect.poll(() => inspectorOpen(page)).toBe(false)
  await settle(page)
  const box = (await page.locator('.gc-cv').boundingBox())!
  // pan so the rightmost state sits at the canvas' right edge
  const r0 = (await cv(page).nodeRect('s:result'))!
  await page.keyboard.down(' ')
  await page.mouse.move(box.x + 40, box.y + box.height - 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 40 + (box.x + box.width - 20 - (r0.x + r0.width)), box.y + box.height - 40, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up(' ')
  await settle(page)
  const t = await title(page, 's:result')
  await page.mouse.click(t.x, t.y)
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  await page.waitForTimeout(600)
  await settle(page)
  const nb = (await page.locator('.gc-cv').boundingBox())!
  const r = (await cv(page).nodeRect('s:result'))!
  expect(r.x + r.width).toBeLessThanOrEqual(nb.x + nb.width)
  expect(r.x).toBeGreaterThanOrEqual(nb.x)
})

// The demo says the view-only note when a wire end's ring (level 1) or a node's slot (level 2) is
// pressed (graph.js:753-756): that is where wiring will be edited.
test('pressing a wire end says editing comes later, on both levels', async ({ page }) => {
  await open(page)
  const toast = page.locator('.p-toast-message')
  const w = (await cv(page).wires())[0]
  await page.mouse.click(w.ends[1][0], w.ends[1][1])
  await expect(toast).toContainText('Editing comes in the next stage')
  const said = Date.now()
  const [x, y] = (await page.evaluate(() => (window as unknown as { __plm: { canvas: { enterPoint(s: string): [number, number] } } }).__plm.canvas.enterPoint('menu')))
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __plm: { canvas: { level(): string } } }).__plm.canvas.level())).toBe('state:menu')
  await settle(page)
  // the first note is closed and gone, so the next one is the level-2 press's own
  await page.locator('.p-toast-message').getByRole('button', { name: /close|×/i }).click()
  await expect(toast).toHaveCount(0)
  type K = { __plm: { canvas: { wires2(): { q: [number, number]; b: string }[]; nodeRect(k: string): { hidden?: boolean } | null } } }
  const ends = await page.evaluate(() => (window as unknown as K).__plm.canvas.wires2())
  let at: [number, number] | null = null
  for (const e of ends) if (!(await cv(page).nodeRect(e.b))?.hidden) at ??= e.q
  // the note is said at most once in 1.5 s (the demo's refuseEdit)
  await page.waitForTimeout(Math.max(0, 1600 - (Date.now() - said)))
  await page.mouse.click(at![0], at![1])
  await expect(toast).toContainText('Editing comes in the next stage')
})

// The demo draws a change the run made between two states no declared edge joins as a dashed wire,
// with "a → b: happened n times, not declared (steps …)" (graph.js:450-455, 823). The toy declares
// every change it makes, so the wire list has no observed one; the unit tests cover the drawing data.
test('level 1 lists no observed wire when every change is declared', async ({ page }) => {
  await open(page)
  const ws = (await cv(page).wires()) as unknown as { obs: boolean }[]
  expect(ws.every((w) => !w.obs)).toBe(true)
})

// The demo's any-time event says its verdict at the step on level 1 (graph.js:147, 581-582, 820):
// a chip on the node and a line in its tooltip.
test('an any-time event says its verdict at the step in its tooltip', async ({ page }) => {
  await open(page)
  const t = (await page.evaluate(() => (window as unknown as { __plm: { canvas: { groupTitle(k: string): { x: number; y: number; width: number; height: number; folded: boolean } } } }).__plm.canvas.groupTitle('g:any')))!
  if (t.folded) {
    await page.mouse.click(t.x + t.width / 2, t.y + t.height / 2, { button: 'right' })
    await page.getByRole('menuitem', { name: 'Unfold' }).click()
    await settle(page)
  }
  const r = (await cv(page).nodeRect('e:close_popup'))!
  await page.mouse.move(r.x + r.width / 2, r.y + r.height - 8)
  await expect(page.locator('.gc-tip')).toContainText('blocked')
})

// The demo keeps an untouched view fitted (graph.js:243-253, 349): a resize fits it again; once the
// author zooms or pans, a resize leaves the view alone.
test('a resize fits an untouched view again, and keeps one the author moved', async ({ page }) => {
  await open(page)
  const pct = page.locator('.cc-pct')
  const p0 = await pct.textContent()
  await page.setViewportSize({ width: 800, height: 800 })
  await settle(page)
  await expect(pct).not.toHaveText(p0!)
  await page.getByRole('button', { name: /Zoom in/ }).click()
  await settle(page)
  const p1 = await pct.textContent()
  await page.setViewportSize({ width: 1200, height: 800 })
  await settle(page)
  await expect(pct).toHaveText(p1!)
})

// The demo keeps an overlap the author made (graph.js:693-701): a node dropped onto another stays
// there, and the other is not moved away, also after a reload.
test('a node dropped onto another keeps the overlap; the other is not moved away', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await settle(page)
  const before = (await cv(page).pos('s:list'))!
  const t = await title(page, 's:result')
  const l = (await cv(page).nodeRect('s:list'))!
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  await page.mouse.move(l.x + 50, l.y + 20, { steps: 10 })
  await page.mouse.up()
  await settle(page)
  expect(await cv(page).pos('s:list')).toEqual(before)
  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  expect(await cv(page).pos('s:list')).toEqual(before)
})
