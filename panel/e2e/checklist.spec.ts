// The spec's expectations checklist (docs/superpowers/specs/2026-12-08-author-panel-redesign.md,
// "Expectations checklist"), one test per line, titled with the line's own words so that a miss
// names the behaviour. Real pointer and keyboard input; read-outs through window.__plm.canvas and
// the DOM. Where the ship lacks a behaviour the test is marked test.fail() with a `// GAP:` note.
// The motion line is in checklist-motion.spec.ts; the approved-board rows in checklist-parity.spec.ts.
import type { Page } from '@playwright/test'
import {
  box,
  cv,
  dragBy,
  emptyPoint,
  enter,
  expect,
  insp,
  isOpen,
  leave,
  open,
  pct,
  settle,
  slider,
  stepTo,
  test,
  title,
  type W,
} from './checklist-kit'

const toast = (p: Page) => p.locator('.p-toast-message')
const menu = (p: Page) => p.locator('.gc-menu')

/** press `key` until the view-only note shows (it says so at most once per 1.5 s) */
async function expectViewOnly(page: Page, key: string) {
  await expect(async () => {
    await page.keyboard.press(key)
    await expect(toast(page)).toContainText('view only', { timeout: 300 })
  }).toPass({ timeout: 6000 })
  await toast(page).getByRole('button', { name: 'Close' }).click()
  await expect(toast(page)).toBeHidden()
}

test.describe('Canvas', () => {
  test('wheel zoom at the pointer; pan by dragging empty space or Space + drag; `.` fits', async ({ page }) => {
    await open(page)
    const fit = (await pct(page).textContent())!
    // the wheel: the graph point under the pointer stays under it
    const t = await title(page, 's:list')
    const g = await cv(page).toGraph(t.x, t.y + 40)
    const s0 = (await cv(page).view()).s
    await page.mouse.move(t.x, t.y + 40)
    await page.mouse.wheel(0, -120)
    await expect.poll(async () => (await cv(page).view()).s).toBeGreaterThan(s0)
    const back = await cv(page).toClient(g[0], g[1])
    expect(Math.abs(back[0] - t.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(back[1] - (t.y + 40))).toBeLessThanOrEqual(2)
    // empty space dragged: the view follows the pointer 1:1
    const e = await emptyPoint(page)
    const v0 = await cv(page).view()
    await dragBy(page, e, -60, -30)
    const v1 = await cv(page).view()
    expect(Math.round(v1.tx - v0.tx)).toBe(-60)
    expect(Math.round(v1.ty - v0.ty)).toBe(-30)
    // Space + drag pans even when pressed on a node; the node stays where it is, the page does not scroll
    const at = await title(page, 's:menu')
    const p0 = await cv(page).pos('s:menu')
    await page.locator('.gc-cv').focus()
    await page.keyboard.down('Space')
    await dragBy(page, at, 50, 40)
    await page.keyboard.up('Space')
    const v2 = await cv(page).view()
    expect(Math.round(v2.tx - v1.tx)).toBe(50)
    expect(Math.round(v2.ty - v1.ty)).toBe(40)
    expect(await cv(page).pos('s:menu')).toEqual(p0)
    expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0])
    // `.` fits everything again
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('.')
    await settle(page)
    await expect(pct(page)).toHaveText(fit)
  })

  test('zoom controls with the current percentage; fit; minimap toggle', async ({ page }) => {
    await open(page, 1400)
    const fit = (await pct(page).textContent())!
    // the percentage is the view's
    const now = async () => `${Math.round((await cv(page).view()).s * 100)}%`
    await expect(pct(page)).toHaveText(await now())
    await page.getByRole('button', { name: /^Zoom in/ }).click()
    await settle(page)
    await expect(pct(page)).not.toHaveText(fit)
    await expect(pct(page)).toHaveText(await now())
    await page.getByRole('button', { name: /^Zoom out/ }).click()
    await page.getByRole('button', { name: /^Zoom out/ }).click()
    await settle(page)
    await expect(pct(page)).toHaveText(await now())
    // fit
    await page.locator('.cc-fit').click()
    await settle(page)
    await expect(pct(page)).toHaveText(fit)
    // the minimap toggles from ⋯, and says so with a check
    const mini = page.locator('.gc-mini')
    const was = await mini.isVisible()
    await page.locator('.cc-more').click()
    await page.getByRole('menuitem', { name: /Minimap/ }).click()
    if (was) await expect(mini).toBeHidden()
    else await expect(mini).toBeVisible()
    await page.locator('.cc-more').click()
    await expect(page.getByRole('menuitem', { name: /Minimap/ }).locator('.cm-check')).toHaveCount(was ? 0 : 1)
    await page.getByRole('menuitem', { name: /Minimap/ }).click()
    if (was) await expect(mini).toBeVisible()
    else await expect(mini).toBeHidden()
  })

  test('click selects; Ctrl/Shift + click adds; Ctrl + drag box-selects; Esc clears', async ({ page }) => {
    await open(page, 1400)
    const click = async (key: string, mod?: string) => {
      const t = await title(page, key)
      if (mod) await page.keyboard.down(mod)
      await page.mouse.click(t.x, t.y)
      if (mod) await page.keyboard.up(mod)
      await settle(page)
    }
    await click('s:menu')
    expect(await cv(page).selected()).toEqual(['state:menu'])
    await click('s:list', 'Shift')
    expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:menu'])
    await click('s:result', 'Control')
    expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:menu', 'state:result'])
    await page.keyboard.press('Escape')
    await expect.poll(() => cv(page).selected()).toEqual([])
    expect(await cv(page).canvasSelected()).toEqual([])
    // Ctrl + drag from empty space draws a box: what it touches is selected
    const a = (await cv(page).nodeRect('s:menu'))!
    const b = (await cv(page).nodeRect('s:list'))!
    const x0 = Math.min(a.x, b.x) - 14
    const y0 = Math.min(a.y, b.y) - 14
    const x1 = Math.max(a.x + a.width, b.x + b.width) + 6
    const y1 = Math.max(a.y + a.height, b.y + b.height) + 6
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.classList.contains('gc-cv'), [x0, y0])).toBe(true)
    await dragBy(page, { x: x0, y: y0 }, x1 - x0, y1 - y0, ['Control'])
    const boxed = await cv(page).selected()
    expect(boxed).toContain('state:menu')
    expect(boxed).toContain('state:list')
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('Escape')
    await expect.poll(() => cv(page).selected()).toEqual([])
  })

  test('drag a node by its title to move the selection; wires follow; positions are kept', async ({ page }) => {
    await open(page, 1400)
    const keys = ['s:menu', 's:list', 's:result']
    const all = async () => Object.fromEntries(await Promise.all(keys.map(async (k) => [k, (await cv(page).pos(k))!] as const)))
    // every wire's two ends (screen px), with the sides they leave and enter by, and every node's box
    const ends = async () => Object.fromEntries((await cv(page).wires()).map((w) => [`${w.a}-${w.b}`, w] as const))
    const rects = async () => Object.fromEntries(await Promise.all(keys.map(async (k) => [k, (await cv(page).nodeRect(k))!] as const)))
    const before = await all()
    const e0 = await ends()
    const r0 = await rects()
    const m = await title(page, 's:menu')
    await page.mouse.click(m.x, m.y)
    const r = await title(page, 's:result')
    await page.keyboard.down('Control')
    await page.mouse.click(r.x, r.y)
    await page.keyboard.up('Control')
    await dragBy(page, r, 0, 50)
    const after = await all()
    const dy = after['s:result'][1] - before['s:result'][1]
    expect(dy).toBeGreaterThan(20)
    // the whole selection moved by as much; the other node did not
    expect(after['s:menu']).toEqual([before['s:menu'][0], before['s:menu'][1] + dy])
    expect(after['s:list']).toEqual(before['s:list'])
    // the wires followed: an end at a node moved with that node, by the node's own move (within 3 px);
    // an end that changed the side it meets its node by is only checked to lie on the node's edge
    const e1 = await ends()
    const r1 = await rects()
    expect(Object.keys(e1).sort()).toEqual(Object.keys(e0).sort())
    let followed = 0
    for (const [k, w] of Object.entries(e1)) {
      const was = e0[k]
      for (const [i, sid, sideNow, sideWas] of [[0, w.a, w.sa, was.sa], [1, w.b, w.sb, was.sb]] as const) {
        if (sideNow !== sideWas) continue
        const dx = r1[`s:${sid}`].x - r0[`s:${sid}`].x
        const dy = r1[`s:${sid}`].y - r0[`s:${sid}`].y
        expect(Math.abs(w.ends[i][0] - was.ends[i][0] - dx), `${k} end at ${sid}: x`).toBeLessThanOrEqual(3)
        expect(Math.abs(w.ends[i][1] - was.ends[i][1] - dy), `${k} end at ${sid}: y`).toBeLessThanOrEqual(3)
        if (Math.hypot(dx, dy) > 20) followed++
      }
    }
    // at least one end sat on a dragged node and was checked to move with it
    expect(followed).toBeGreaterThan(0)
    for (const w of await cv(page).wires()) {
      const ra = (await cv(page).nodeRect(`s:${w.a}`))!
      const rb = (await cv(page).nodeRect(`s:${w.b}`))!
      // every end lies on the edge of the node it belongs to
      for (const [p, rr] of [[w.ends[0], ra], [w.ends[1], rb]] as const) {
        expect(p[0]).toBeGreaterThanOrEqual(rr.x - 2)
        expect(p[0]).toBeLessThanOrEqual(rr.x + rr.width + 2)
        expect(p[1]).toBeGreaterThanOrEqual(rr.y - 40)
        expect(p[1]).toBeLessThanOrEqual(rr.y + rr.height + 2)
      }
    }
    // kept across a reload
    await page.reload()
    await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
    await settle(page)
    const back = await all()
    for (const k of keys) expect(back[k], k).toEqual([Math.round(after[k][0]), Math.round(after[k][1])])
  })

  // The approved ticket for this line is a group collapse, the same on level 1 and level 2: the title
  // arrow folds a group to its title bar and opens it again, and the wires of what it holds end on that bar.
  test('collapse to the title: a group folds and opens by its title arrow; its wires end on the title bar', async ({ page }) => {
    await open(page, 1400)
    const arrow = async (key: string) => {
      const t = (await cv(page).groupTitle(key))!
      await page.mouse.click(t.x + 8, t.y + t.height / 2)
      await page.mouse.move(2, 2)
      await settle(page)
    }
    // level 1: the Any time group starts folded on this step (no any-time event fired)
    const g0 = (await cv(page).groupTitle('g:any'))!
    expect(g0.folded).toBe(true)
    expect(g0.fullHeight).toBeLessThanOrEqual(g0.height + 1)
    expect((await cv(page).nodeRect('e:close_popup'))!.hidden).toBe(true)
    await arrow('g:any')
    const g1 = (await cv(page).groupTitle('g:any'))!
    expect(g1.folded).toBe(false)
    expect(g1.fullHeight).toBeGreaterThan(g1.height + 20)
    expect((await cv(page).nodeRect('e:close_popup'))!.hidden).toBe(false)
    await arrow('g:any')
    const g2 = (await cv(page).groupTitle('g:any'))!
    expect(g2.folded).toBe(true)
    expect(g2.fullHeight).toBeLessThanOrEqual(g2.height + 1)
    expect((await cv(page).nodeRect('e:close_popup'))!.hidden).toBe(true)
    // (no level-1 wire reaches into the group: every one joins two states)
    for (const w of await cv(page).wires()) for (const sid of [w.a, w.b]) expect((await cv(page).nodeRect(`s:${sid}`))).not.toBeNull()
    // level 2: an open event group folds the same way, and each of its wires then ends on its title bar
    await enter(page, 'list')
    const key = 'l2:list:pick_row_1'
    const mine = async () => (await cv(page).wires2()).filter((w) => w.a.startsWith('n:pick_row_1:') && w.b.startsWith('n:pick_row_1:'))
    expect((await cv(page).groupTitle(key))!.folded).toBe(false)
    expect((await mine()).length).toBeGreaterThan(2)
    await arrow(key)
    const t = (await cv(page).groupTitle(key))!
    expect(t.folded).toBe(true)
    expect(t.fullHeight).toBeLessThanOrEqual(t.height + 1)
    for (const w of await mine())
      for (const p of [w.p, w.q]) {
        expect(Math.abs(p[1] - (t.y + t.height / 2)), `${w.a} → ${w.b}: on the bar`).toBeLessThanOrEqual(2)
        expect(p[0]).toBeGreaterThanOrEqual(t.x - 1)
        expect(p[0]).toBeLessThanOrEqual(t.x + t.width + 1)
      }
    // and opens again, the wires back at their nodes
    await arrow(key)
    expect((await cv(page).groupTitle(key))!.folded).toBe(false)
    const back = (await cv(page).groupTitle(key))!
    expect((await mine()).some((w) => Math.abs(w.p[1] - (back.y + back.height / 2)) > 10)).toBe(true)
  })

  test('resize a node from its corner', async ({ page }) => {
    await open(page, 1400)
    const s = (await cv(page).view()).s
    const r0 = (await cv(page).nodeRect('s:list'))!
    const size0 = (await cv(page).size('s:list'))!
    // the corner shows the resize cursor and no handle; dragging it grows the node by the pointer's move
    const corner = { x: r0.x + r0.width - 4, y: r0.y + r0.height - 4 }
    await page.mouse.move(corner.x, corner.y)
    await expect.poll(() => page.locator('.gc-cv').evaluate((c) => getComputedStyle(c).cursor)).toMatch(/nwse-resize|se-resize/)
    await dragBy(page, corner, 40, 30)
    const size1 = (await cv(page).size('s:list'))!
    expect(Math.abs(size1[0] - size0[0] - 40 / s)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(size1[1] - size0[1] - 30 / s)).toBeLessThanOrEqual(1.5)
    // the top-left corner stays put
    const r1 = (await cv(page).nodeRect('s:list'))!
    expect(Math.abs(r1.x - r0.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(r1.y - r0.y)).toBeLessThanOrEqual(1)
  })

  test('hover a node: name and dwell; hover a wire: event and count', async ({ page }) => {
    await open(page)
    const tip = page.locator('.gc-tip')
    const r = (await cv(page).nodeRect('s:list'))!
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 3 })
    await expect(tip).toContainText('list')
    await expect(tip).toContainText(/\S+ here · \d+% of the run so far/)
    const w = (await cv(page).wires()).find((x) => [x.a, x.b].sort().join() === 'list,menu')!
    await page.mouse.move(w.mid[0], w.mid[1] + 3, { steps: 3 })
    await expect(tip).toHaveText(/^\S+ \((menu→list|list→menu)\) ×\d+/)
    await expect(tip).toContainText(`×${w.count}`)
  })

  test("|→, Enter or the inspector's 進入 enters a state; a click acts at once; a drag is never a click; breadcrumb and Backspace go back; the view of each level is kept", async ({ page }) => {
    await open(page, 1400)
    // |→: a click acts at once (no double-click wait): the change starts within a few frames of the
    // release. Counted in animation frames, not milliseconds, so a loaded machine (slow frames) does
    // not fail it: a double-click wait (>= 250 ms) is 15 frames at 60 Hz, and still 5 at 20 Hz.
    const [x, y] = (await cv(page).enterPoint('menu'))!
    await page.evaluate(() => {
      const w = window as unknown as W & { __upAt: number; __frames: number; __acted: boolean }
      w.__upAt = 0
      w.__frames = 0
      w.__acted = false
      window.addEventListener('pointerup', () => (w.__upAt = performance.now()), { once: true, capture: true })
      const tick = () => {
        if (w.__upAt) w.__frames++
        if (w.__upAt && (w.__plm.canvas.busy() || w.__plm.canvas.level() !== 'states')) w.__acted = true
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await page.mouse.click(x, y)
    await page.waitForFunction(() => (window as unknown as { __acted: boolean }).__acted)
    expect(await page.evaluate(() => (window as unknown as { __frames: number }).__frames)).toBeLessThanOrEqual(4)
    await expect.poll(() => cv(page).level()).toBe('state:menu')
    await settle(page)
    // the breadcrumb goes back
    await page.locator('.bc-up').click()
    await expect.poll(() => cv(page).level()).toBe('states')
    await settle(page)
    // a drag of a state is a drag: it moves the state, never enters it (nor opens the closed inspector)
    await page.locator('button.ih-close').click()
    await expect.poll(() => isOpen(page)).toBe(false)
    await settle(page)
    const p0 = (await cv(page).pos('s:result'))!
    await dragBy(page, await title(page, 's:result'), 0, 40)
    expect((await cv(page).pos('s:result'))![1]).toBeGreaterThan(p0[1] + 20)
    expect(await cv(page).level()).toBe('states')
    expect(await isOpen(page)).toBe(false)
    // Enter on the selected state enters it
    const t = await title(page, 's:list')
    await page.mouse.click(t.x, t.y)
    await settle(page)
    const l1 = await cv(page).view()
    await page.keyboard.press('Enter')
    await expect.poll(() => cv(page).level()).toBe('state:list')
    await settle(page)
    // zoom level 2 away from its fit, then Backspace goes back to level 1 as it was
    const b = (await page.locator('.gc-cv').boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.wheel(0, -120)
    await settle(page)
    await expect.poll(async () => (await cv(page).view()).s).not.toBe(l1.s)
    const l2 = await cv(page).view()
    await leave(page)
    const l1b = await cv(page).view()
    expect(l1b.s).toBeCloseTo(l1.s, 5)
    expect(l1b.tx).toBeCloseTo(l1.tx, 1)
    expect(l1b.ty).toBeCloseTo(l1.ty, 1)
    // the inspector's 進入 enters it again, and level 2 comes back at its own view
    await expect(page.locator('button.ih-enter')).toBeVisible()
    await page.locator('button.ih-enter').click()
    await expect.poll(() => cv(page).level()).toBe('state:list')
    await settle(page)
    const l2b = await cv(page).view()
    expect(l2b.s).toBeCloseTo(l2.s, 5)
    expect(l2b.tx).toBeCloseTo(l2.tx, 1)
    expect(l2b.ty).toBeCloseTo(l2.ty, 1)
  })

  test('a drag is never a click: a drag that starts on |→ moves the state and does not enter it', async ({ page }) => {
    await open(page, 1400)
    const p0 = (await cv(page).pos('s:result'))!
    const [x, y] = (await cv(page).enterPoint('result'))!
    await dragBy(page, { x, y }, 0, 40)
    expect(await cv(page).level()).toBe('states')
    expect((await cv(page).pos('s:result'))![1]).toBeGreaterThan(p0[1] + 20)
  })

  test('a click on |→ with Ctrl, Shift or Space held does not enter (Ctrl/Shift only add to or take from the selection)', async ({ page }) => {
    await open(page, 1400)
    for (const key of ['Control', 'Shift', 'Space']) {
      const [x, y] = (await cv(page).enterPoint('result'))!
      await page.locator('.gc-cv').focus()
      await page.keyboard.down(key)
      await page.mouse.click(x, y)
      await page.keyboard.up(key)
      await page.waitForTimeout(150)
      await settle(page)
      expect(await cv(page).level(), `${key} + click on |→`).toBe('states')
      // past litegraph's double-click window, so the next press is a click of its own
      await page.waitForTimeout(450)
    }
    // and a plain click still enters
    await enter(page, 'result')
  })

  test('the |→ wins over the resize corner it overlaps: a drag from its top-right edge moves the state, a click there enters', async ({ page }) => {
    await open(page, 1400)
    const r = (await cv(page).nodeRect('s:result'))!
    const size0 = (await cv(page).size('s:result'))!
    const p0 = (await cv(page).pos('s:result'))!
    // 2 px inside the node's top-right corner: litegraph's NE resize corner, and inside the |→
    const at = { x: r.x + r.width - 2, y: r.y + 2 }
    const [ex] = (await cv(page).enterPoint('result'))!
    expect(Math.abs(at.x - ex)).toBeLessThan(20)
    // no resize cursor there
    await page.mouse.move(at.x, at.y)
    await expect.poll(() => page.locator('.gc-cv').evaluate((c) => getComputedStyle(c).cursor)).not.toMatch(/resize/)
    await dragBy(page, at, 0, 40)
    expect(await cv(page).size('s:result'), 'not resized').toEqual(size0)
    expect((await cv(page).pos('s:result'))![1]).toBeGreaterThan(p0[1] + 20)
    expect(await cv(page).level()).toBe('states')
    await page.waitForTimeout(450)
    const r1 = (await cv(page).nodeRect('s:result'))!
    await page.mouse.click(r1.x + r1.width - 2, r1.y + 2)
    await expect.poll(() => cv(page).level()).toBe('state:result')
  })

  test('right-click: node menu or canvas menu; keyboard Delete, Ctrl+Z, Ctrl+Y (editing phase)', async ({ page }) => {
    await open(page, 1400)
    // on a node: its own menu (Enter first), editing items locked
    const r = (await cv(page).nodeRect('s:list'))!
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' })
    await expect(menu(page)).toBeVisible()
    await expect(menu(page).locator('[role=menuitem]').first()).toHaveText(/Enter/)
    await expect(menu(page).locator('[role=menuitem]', { hasText: 'Delete' })).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')
    await expect(menu(page)).toBeHidden()
    // on empty canvas: the canvas menu
    const e = await emptyPoint(page)
    await page.mouse.click(e.x, e.y, { button: 'right' })
    await expect(menu(page)).toBeVisible()
    await expect(menu(page).getByRole('menuitem', { name: 'Fold all', exact: true })).toBeVisible()
    await expect(menu(page).locator('[role=menuitem]', { hasText: 'Paste' })).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')
    await expect(menu(page)).toBeHidden()
    // editing keys: this version only views; nothing is deleted or undone
    const t = await title(page, 's:list')
    await page.mouse.click(t.x, t.y)
    await settle(page)
    for (const key of ['Delete', 'Control+z', 'Control+y']) await expectViewOnly(page, key)
    expect(await cv(page).selected()).toEqual(['state:list'])
    for (const k of ['s:menu', 's:list', 's:result']) expect(await cv(page).nodeRect(k), k).not.toBeNull()
  })
})

test.describe('Inspector and split', () => {
  test('the sash resizes; double-click restores; the size is kept; arrow keys move a focused sash', async ({ page }) => {
    await open(page, 1200)
    const sash = page.locator('.work [role="separator"]').first()
    const w0 = (await box(page, '[data-region="inspector"]')).width
    const rest = (await sash.getAttribute('aria-valuenow'))!
    const s = await box(page, '.work [role="separator"]')
    await dragBy(page, { x: s.x + s.width / 2, y: s.y + s.height / 2 }, -80, 0)
    const w1 = (await box(page, '[data-region="inspector"]')).width
    expect(Math.abs(w1 - w0 - 80)).toBeLessThanOrEqual(2)
    await page.reload()
    await expect(page.locator('.work.ready')).toBeVisible()
    await expect.poll(async () => Math.round((await box(page, '[data-region="inspector"]')).width)).toBe(Math.round(w1))
    await sash.dblclick()
    await expect.poll(async () => Math.abs((await box(page, '[data-region="inspector"]')).width - w0)).toBeLessThanOrEqual(1)
    // the glide back is over: a key pressed in its last pixel stops it there, and moves on from there
    await expect(sash).toHaveAttribute('aria-valuenow', rest)
    await sash.focus()
    await page.keyboard.press('ArrowLeft')
    await expect.poll(async () => Math.round((await box(page, '[data-region="inspector"]')).width - w0)).toBe(10)
    await page.keyboard.press('Shift+ArrowLeft')
    await expect.poll(async () => Math.round((await box(page, '[data-region="inspector"]')).width - w0)).toBe(60)
    await page.keyboard.press('ArrowRight')
    await expect.poll(async () => Math.round((await box(page, '[data-region="inspector"]')).width - w0)).toBe(50)
  })

  for (const width of [400, 600, 750, 1000, 1200])
    for (const theme of ['light', 'dark'] as const)
      test(`docks bottom below 1000 px, right from 1000 px; close and maximise (${width} px, ${theme})`, async ({ page }) => {
        await open(page, width, theme)
        const want = width >= 1000 ? 'right' : 'bottom'
        await expect(page.locator('.work')).toHaveAttribute('data-dock', want)
        await expect.poll(async () => (await box(page, '[data-region="inspector"]'))[want === 'right' ? 'width' : 'height']).toBeGreaterThan(200)
        const c = await box(page, '[data-region="canvas"]')
        const i = await box(page, '[data-region="inspector"]')
        if (want === 'right') {
          expect(i.x).toBeGreaterThanOrEqual(c.x + c.width - 1)
          expect(Math.abs(i.y - c.y)).toBeLessThan(1)
        } else {
          expect(i.y).toBeGreaterThanOrEqual(c.y + c.height - 1)
          expect(Math.abs(i.width - c.width)).toBeLessThan(1)
        }
        // close: the canvas takes the space; the title-bar button opens it again
        await page.locator('button.ih-close').click()
        await expect.poll(async () => (await box(page, '[data-region="inspector"]'))[want === 'right' ? 'width' : 'height']).toBeLessThan(1)
        const cc = await box(page, '[data-region="canvas"]')
        expect(want === 'right' ? cc.width : cc.height).toBeGreaterThan(want === 'right' ? c.width + 200 : c.height + 200)
        await page.locator('button.tb-insp').click()
        await expect.poll(async () => isOpen(page)).toBe(true)
        // maximise: it takes the canvas' place; Esc restores it
        await page.waitForFunction(() => document.getAnimations().length === 0)
        const before = await box(page, '[data-region="inspector"]')
        await page.locator('button.ih-max').click()
        await expect.poll(async () => (await box(page, '[data-region="canvas"]'))[want === 'right' ? 'width' : 'height']).toBeLessThan(2)
        await page.keyboard.press('Escape')
        await expect
          .poll(async () => Math.abs((await box(page, '[data-region="inspector"]'))[want === 'right' ? 'width' : 'height'] - before[want === 'right' ? 'width' : 'height']))
          .toBeLessThanOrEqual(1)
        expect(await isOpen(page)).toBe(true)
      })

  for (const theme of ['light', 'dark'] as const)
    test(`header icons are the same size and aligned on one baseline; every icon has a tooltip (${theme})`, async ({ page }) => {
      await open(page, 1400, theme)
      // a state selected: the header carries 進入 beside the icons
      const t = await title(page, 's:list')
      await page.mouse.click(t.x, t.y)
      await expect(page.locator('button.ih-enter')).toBeVisible()
      const icons = page.locator('[data-region="inspector"] .ih-btns button')
      await expect(icons).toHaveCount(3)
      const boxes = await icons.evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().toJSON() as DOMRect))
      const glyphs = await icons.evaluateAll((bs) => bs.map((b) => b.querySelector('svg')!.getBoundingClientRect().toJSON() as DOMRect))
      for (const b of boxes) {
        expect(Math.abs(b.width - boxes[0].width)).toBeLessThan(0.5)
        expect(Math.abs(b.height - boxes[0].height)).toBeLessThan(0.5)
      }
      for (const g of glyphs) {
        expect(Math.abs(g.width - glyphs[0].width)).toBeLessThan(0.5)
        expect(Math.abs(g.height - glyphs[0].height)).toBeLessThan(0.5)
      }
      const enterBox = (await box(page, 'button.ih-enter'))
      const cy = (r: { y: number; height: number }) => r.y + r.height / 2
      for (const b of [...boxes, enterBox]) expect(Math.abs(cy(b) - cy(boxes[0]))).toBeLessThan(1)
      // every one has its tooltip
      for (const sel of ['button.ih-enter', 'button.ih-more', 'button.ih-max', 'button.ih-close']) {
        const b = await box(page, sel)
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 2 })
        const tip = page.locator('#plm-vtip')
        await expect(tip, sel).toBeVisible()
        expect((await tip.innerText()).trim().length, sel).toBeGreaterThan(2)
        await page.mouse.move(b.x - 200, b.y + 300, { steps: 2 })
        await expect(tip).toBeHidden()
      }
    })

  test('frame viewer: wheel zoom, drag pan, fit; boxes stay aligned with the image at any zoom', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await stepTo(page, 0)
    const fv = insp(page).locator('.fv')
    const img = fv.locator('> .fv-stage img')
    const bx = fv.locator('rect.bx').first()
    await expect(bx).toBeVisible()
    await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    const scale = () => fv.locator('> .fv-stage').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)
    // where the box sits on the image, as a fraction of the image
    const rel = async () => {
      const i = (await img.boundingBox())!
      const b = (await bx.boundingBox())!
      return [(b.x - i.x) / i.width, (b.y - i.y) / i.height, b.width / i.width, b.height / i.height]
    }
    const r0 = await rel()
    const s0 = await scale()
    // the wheel zooms at the pointer: the box corner under it stays
    const b = (await bx.boundingBox())!
    await page.mouse.move(b.x, b.y)
    await page.mouse.wheel(0, -240)
    await expect.poll(scale).toBeGreaterThan(s0 * 1.2)
    const b1 = (await bx.boundingBox())!
    expect(Math.abs(b1.x - b.x)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(b1.y - b.y)).toBeLessThanOrEqual(1.5)
    for (const [k, v] of (await rel()).entries()) expect(Math.abs(v - r0[k])).toBeLessThan(0.005)
    // a drag pans the image and the box with it
    const v = (await fv.boundingBox())!
    const i0 = (await img.boundingBox())!
    await dragBy(page, { x: v.x + v.width / 2, y: v.y + v.height / 2 }, 30, 12)
    const i1 = (await img.boundingBox())!
    expect(i1.x - i0.x).toBeCloseTo(30, 0)
    expect(i1.y - i0.y).toBeCloseTo(12, 0)
    for (const [k, x] of (await rel()).entries()) expect(Math.abs(x - r0[k])).toBeLessThan(0.005)
    // a double-click fits again, and the box is still where it was on the image
    await fv.dblclick()
    await expect.poll(scale).toBeCloseTo(s0, 3)
    await page.waitForFunction(() => document.getAnimations().length === 0)
    for (const [k, x] of (await rel()).entries()) expect(Math.abs(x - r0[k])).toBeLessThan(0.005)
  })
})

test.describe('Timeline and log', () => {
  test('drag and click scrub; arrow keys step; hover shows the time and state under the pointer', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    const now = async () => Number(await slider(page).getAttribute('aria-valuenow'))
    const max = Number(await slider(page).getAttribute('aria-valuemax'))
    const t = (await slider(page).boundingBox())!
    const y = t.y + t.height / 2
    // a click
    await page.mouse.click(t.x + t.width * 0.1, y)
    await expect.poll(now).toBeLessThan(max / 2)
    // a drag: the step follows the pointer through the run
    const seen = new Set<number>()
    await page.mouse.move(t.x + t.width * 0.05, y)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(t.x + t.width * (0.05 + i * 0.1), y)
      seen.add(await now())
    }
    await page.mouse.up()
    expect(seen.size).toBeGreaterThanOrEqual(4)
    // the arrow keys step by one
    await page.mouse.click(t.x + t.width * 0.3, y)
    const at = await now()
    await page.keyboard.press('ArrowRight')
    await expect.poll(now).toBe(at + 1)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(now).toBe(at)
    // hover: a thin line and "#step · time · state" for the step under the pointer
    await page.mouse.move(t.x + t.width * 0.5, y + 1, { steps: 2 })
    await expect(page.locator('.tl-hov')).toBeVisible()
    await expect(page.locator('.tl-tip')).toHaveText(/^#\d+ · [\d.:]+\S* · (menu|list|result|unknown screen)/)
  })

  // The hooks: a button named /log/i in the timeline region opens
  // [data-region="log"] above the timeline; its rows scroll in its [role="tree"]; it reads the run
  // document (__plm.canvas.doc), so steps added with __plm.canvas.setDoc arrive as a live run's would.
  test('the event log opens above the timeline and follows the run unless scrolled', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    /** the run grows by `n` steps, each a copy of its last one firing an event of its own, as a
     * live run's next steps arrive (a step that does nothing writes no log line; equal lines merge) */
    const grow = (n: number) =>
      page.evaluate((n) => {
        const c = (window as unknown as W).__plm.canvas
        // the run document is { scenario, run: { steps, ... }, runs }
        const d = structuredClone(c.doc()) as { run: { steps: { seq: number; fired: string[] }[] } }
        const steps = d.run.steps
        const last = steps[steps.length - 1]
        for (let k = 1; k <= n; k++) steps.push({ ...structuredClone(last), seq: last.seq + k, fired: [`tick${last.seq + k}`] })
        c.setDoc(d)
      }, n)
    // the run grows first: the log opens on a run already long enough to scroll
    await grow(200)
    expect(((await page.evaluate(() => (window as unknown as W).__plm.canvas.doc())) as { run: { steps: unknown[] } }).run.steps.length).toBeGreaterThan(200)
    const btn = page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i })
    await expect(btn).toBeVisible({ timeout: 2000 })
    await btn.click()
    const log = page.locator('[data-region="log"]')
    await expect(log).toBeVisible()
    // above the timeline: its bottom at or above the timeline's top, over the same width
    const lb = (await log.boundingBox())!
    const tb = (await page.locator('[data-region="timeline"]').boundingBox())!
    expect(lb.y + lb.height).toBeLessThanOrEqual(tb.y + 1)
    expect(lb.x).toBeLessThan(tb.x + tb.width / 2)
    expect(lb.x + lb.width).toBeGreaterThan(tb.x + tb.width / 2)
    // it follows the run: at the bottom, and still at the bottom when new steps arrive
    const tree = log.locator('[role="tree"]')
    const scroll = () => tree.evaluate((e) => ({ top: e.scrollTop, max: e.scrollHeight - e.clientHeight }))
    await expect.poll(async () => { const x = await scroll(); return x.max > 0 && x.max - x.top <= 2 }).toBe(true)
    const max0 = (await scroll()).max
    await grow(20)
    await expect.poll(async () => (await scroll()).max).toBeGreaterThan(max0)
    await expect.poll(async () => { const x = await scroll(); return x.max - x.top <= 2 }).toBe(true)
    // unless scrolled: scrolled up, new steps leave the view where the author put it
    await tree.hover()
    await page.mouse.wheel(0, -600)
    await expect.poll(async () => { const x = await scroll(); return x.max - x.top }).toBeGreaterThan(100)
    const held = (await scroll()).top
    const max1 = (await scroll()).max
    await grow(20)
    await expect.poll(async () => (await scroll()).max).toBeGreaterThan(max1)
    expect((await scroll()).top).toBe(held)
  })
})

test.describe('Live and honest', () => {
  /** a hosted run waiting for `list` (patched in: the e2e daemon holds only finished replays) */
  /** `stuck`: the run's pause (the incident's step) follows the waiting step, as a live run logs it */
  async function waiting(page: Page, limitMs: number, stuck = false) {
    await page.route('**/api/ui/run*', async (route) => {
      const res = await route.fetch()
      const j = await res.json()
      if (j.run) {
        Object.assign(j.run, { status: 'running', kind: 'live', reason: null })
        const pause = j.run.steps.find((x: { pause: unknown }) => x.pause)
        j.run.steps = j.run.steps.slice(0, 4)
        Object.assign(j.run.steps[3], { status: 'expecting', fired: ['start'] })
        if (stuck) j.run.steps.push(pause)
        j.run.frame_ranges = [[0, j.run.steps.length - 1, true]]
        for (const st of j.scenario.states) for (const e of st.events) if (e.expect) Object.assign(e.expect, { timeout_ms: limitMs, on_timeout: 'pause' })
      }
      await route.fulfill({ response: res, json: j })
    })
  }
  const st = (p: Page) => p.locator('[data-region="titlebar"] .st')

  test('status sentence always has its reason; Waiting shows target, elapsed and limit', async ({ page }) => {
    // a stopped run: the kind and why
    await open(page, 1200)
    await expect(st(page).locator('.st-tx').last()).toHaveText('Stopped')
    await expect(st(page).locator('.st-why').last()).toHaveText(/^· \S/)
    await st(page).focus()
    await expect(page.locator('#status-tip')).toHaveText(/^Stopped · \S/)
    // a waiting run: what it waits for, how long so far, and the limit; the seconds tick
    await waiting(page, 600_000)
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await expect(st(page).locator('.st-tx').last()).toHaveText(/^Waiting for \S+/)
    const why = st(page).locator('.st-why').last()
    await expect(why).toHaveText(/^· [\d.]+s \/ 600s$/)
    const first = await why.textContent()
    await expect(why).not.toHaveText(first!, { timeout: 3000 })
    await st(page).hover()
    await expect(page.locator('#status-tip')).toHaveText(/^Waiting for \S+: [\d.]+s elapsed, limit 600s$/)
  })

  test('the health strip is always visible; a disconnect greys the panel with the last update time', async ({ page }) => {
    let blocked = false
    const socks: { close(): Promise<void> }[] = []
    await page.routeWebSocket(/\/ws$/, (ws) => {
      if (blocked) return void ws.close()
      ws.connectToServer()
      socks.push(ws)
    })
    await open(page, 1200)
    const dot = page.locator('[data-region="timeline"] .hs')
    for (const w of [400, 600, 750, 1000, 1200]) {
      await page.setViewportSize({ width: w, height: 800 })
      await expect(dot, `${w} px`).toBeInViewport()
    }
    // the first snapshot has come (it sets the last update): a busy engine may still be sending it
    await expect(page.locator('[data-region="health"]')).not.toHaveAttribute('data-tone', 'wait', { timeout: 10_000 })
    blocked = true
    for (const s of socks.splice(0)) void s.close()
    await expect(page.locator('html')).toHaveClass(/is-offline/, { timeout: 4000 })
    // the panel greys out; the strip stays and says when the last update was
    await expect.poll(() => page.locator('.shell > .work').evaluate((e) => getComputedStyle(e).filter)).toContain('grayscale(1)')
    await expect(page.locator('[data-region="health"] .hs-ban')).toHaveText(/last update \d{1,2}:\d{2}(:\d{2})?.*\(\d+ ?s ago\)/)
    await expect(dot).toBeInViewport()
    for (const w of [400, 750]) {
      await page.setViewportSize({ width: w, height: 800 })
      await expect(page.locator('[data-region="health"] .hs-ban'), `${w} px`).toBeInViewport()
    }
  })

  for (const theme of ['light', 'dark'] as const)
  test(`a stuck run turns the status red with its reason (${theme})`, async ({ page }) => {
    await waiting(page, 1500)
    await open(page, 1200, theme, { run: 'toy-0001' })
    await expect(st(page)).toHaveAttribute('data-k', 'failed', { timeout: 8000 })
    await expect(st(page).locator('.st-why').last()).toHaveText('· wait ran past its limit')
    // red: the danger colour (polled: the colour has its own short transition)
    const colours = () =>
      page.evaluate(() => {
        const e = document.querySelector('[data-region="titlebar"] .st')!
        const probe = document.createElement('i')
        probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--danger')
        document.body.append(probe)
        const d = getComputedStyle(probe).color
        probe.remove()
        return getComputedStyle(e).color === d
      })
    await expect.poll(colours).toBe(true)
  })

  test('a stuck run offers Debug (the agent)', async ({ page }) => {
    await waiting(page, 1500, true)
    await open(page, 1200, 'light', { run: 'toy-0001' })
    // the run's incident, listed in the inspector, takes the timeline to its step; Debug sits
    // in that step's alert and opens the composer with the incident attached
    await page.locator('[data-region="inspector"] button.row', { hasText: 'unknown_state' }).click()
    const debug = page.getByRole('button', { name: 'Debug', exact: true })
    await expect(debug).toBeVisible({ timeout: 4000 })
    await debug.click()
    await expect(page.locator('.ag [data-field]')).toBeFocused()
    await expect(page.locator('.ag .ag-where')).toContainText('unknown_state')
  })
})

// The spec's Verification line: one walk of the checklist at 750 px (the width the author works at),
// where the inspector docks below the canvas. The lines above run mostly at 1200 px and wider.
test.describe('The walk at 750 px', () => {
  test('drag, zoom, sash, collapse, enter and leave a level, scrub, disconnect', async ({ page }) => {
    let blocked = false
    const socks: { close(): Promise<void> }[] = []
    await page.routeWebSocket(/\/ws$/, (ws) => {
      if (blocked) return void ws.close()
      ws.connectToServer()
      socks.push(ws)
    })
    await open(page, 750, 'light', { run: 'toy-0001' })
    await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
    // drag: a state moves by its title
    const p0 = (await cv(page).pos('s:result'))!
    await dragBy(page, await title(page, 's:result'), 0, 30)
    expect((await cv(page).pos('s:result'))![1]).toBeGreaterThan(p0[1] + 10)
    // zoom: the wheel zooms at the pointer; `.` fits again
    const fit = (await pct(page).textContent())!
    const t = await title(page, 's:list')
    const s0 = (await cv(page).view()).s
    await page.mouse.move(t.x, t.y + 20)
    await page.mouse.wheel(0, -120)
    await expect.poll(async () => (await cv(page).view()).s).toBeGreaterThan(s0)
    await settle(page)
    // (`.` fits the selection when there is one: Esc clears the dragged state first)
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('Escape')
    await page.keyboard.press('.')
    await settle(page)
    await expect(pct(page)).toHaveText(fit)
    // sash: the inspector below grows by the drag
    const h0 = (await box(page, '[data-region="inspector"]')).height
    const s = await box(page, '.work [role="separator"]')
    await dragBy(page, { x: s.x + s.width / 2, y: s.y + s.height / 2 }, 0, -40)
    await expect.poll(async () => Math.round((await box(page, '[data-region="inspector"]')).height - h0)).toBe(40)
    // collapse: the Any time group opens and folds by its title arrow
    const arrow = async () => {
      const g = (await cv(page).groupTitle('g:any'))!
      await page.mouse.click(g.x + 8, g.y + g.height / 2)
      await page.mouse.move(2, 2)
      await settle(page)
      return (await cv(page).groupTitle('g:any'))!.folded
    }
    const folded = (await cv(page).groupTitle('g:any'))!.folded
    expect(await arrow()).toBe(!folded)
    expect(await arrow()).toBe(folded)
    // enter and leave a level
    await enter(page, 'list')
    expect((await cv(page).nodeKeys()).some((k) => k.startsWith('n:'))).toBe(true)
    await leave(page)
    // scrub: a click on the timeline moves the step, the arrows step by one
    const now = async () => Number(await slider(page).getAttribute('aria-valuenow'))
    const tl = (await slider(page).boundingBox())!
    await page.mouse.click(tl.x + tl.width * 0.5, tl.y + tl.height / 2)
    const at = await now()
    expect(at).toBeGreaterThan(0)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(now).toBe(at - 1)
    // disconnect: the panel greys, the strip says when the last update was, all inside the viewport
    blocked = true
    for (const w of socks.splice(0)) void w.close()
    await expect(page.locator('html')).toHaveClass(/is-offline/, { timeout: 4000 })
    await expect(page.locator('[data-region="health"] .hs-ban')).toBeInViewport()
    await expect(page.locator('[data-region="timeline"] .hs')).toBeInViewport()
  })
})
