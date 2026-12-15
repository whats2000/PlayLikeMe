// The approved-board behaviours from the parity audit (the ship compared, row by row, with the
// approved demo) that no other spec asserts as such, one test per row, titled "#row: what it promises".
// A row already asserted elsewhere is mapped to that test below, not repeated here. The spec's own
// expectations checklist is in checklist.spec.ts (one test per line, titled with the line) and its
// Motion line in checklist-motion.spec.ts.
//
// Row      Test ("here" = this file's #row test)
// #1       canvas.spec "the wheel zooms at the pointer: the point under it stays put"; checklist.spec wheel line
// #2       canvas.spec "one wheel notch zooms x1.16 at the pointer; a trackpad delta zooms a little"
// #3       canvas.spec "zoom buttons step and animate; the percentage returns to 100 %; the range is 25-250 %"
// #4       here
// #5       here
// #6       canvas.spec "dragging empty space pans without changing the selection"; checklist.spec wheel line (dx and dy 1:1)
// #7       dismiss.spec "level 1 › a click on empty space closes the inspector and clears the selection, focus to the canvas"
// #8       checklist.spec "wheel zoom at the pointer; pan by dragging empty space or Space + drag; `.` fits" (Space pressed on a node: pans, node still, no page scroll)
// #9       here
// #10      canvas.spec "1400 px: − and + stay in the bar, and ⋯ carries only what the bar lacks" (owner change: zoom items only when collapsed)
// #11      canvas.spec "400 px: − and + move into ⋯, which zooms in, out and to 100 %"
// #12      here
// #13      checklist.spec "hover a node: name and dwell; ..."
// #14      canvas.spec "wire tooltip lists event (from→to) ×n; node tooltip names the frame source"; checklist.spec hover line
// #15      here
// #16      level2.spec "double-clicking a node keeps level 1"
// #17      here
// #18      canvas.spec "a quick click on a node (no movement) still opens the inspector"
// #19      canvas.spec "dragging a node title moves it, does not open the inspector, ..."; canvas.spec "a slow 30 px drag ..."
// #20      skipped: ship-only (a held, jittered press is a drag: the owner's own fix; canvas.spec asserts it)
// #21      here
// #22      checklist.spec "click selects; Ctrl/Shift + click adds; Ctrl + drag box-selects; Esc clears"
// #23      here
// #24      selection.spec "{light,dark}: a selected state carries the blue selection ring ..." and "... a selected level-2 node carries the blue selection ring"
// #25      checklist.spec "drag a node by its title to move the selection; wires follow; positions are kept"; canvas.spec "dragging two selected nodes moves only them ..."
// #26      shiftsnap.spec "level 1: a plain drag lands off the grid with no guide; a Shift-drag snaps to the line and lights it" (owner change: Shift-only snap)
// #27      here (top-left and bottom-left; the top-right corner is the ⤵); checklist.spec "resize a node from its corner" (bottom-right, cursor)
// #28      canvas.spec "dragging two selected nodes moves only them; a reload puts every node where the drag left it"
// #29      canvas.spec "Reset layout puts a moved node back and Undo returns it"
// #30      selection.spec "{light,dark}: the current state carries the translucent green halo; the others do not"
// #31      selection.spec "{light,dark}: a state's footer carries the keep chip, green with the event that just fired"
// #32      canvas.spec "400 px {light,dark}: titles stay readable but never push out the dwell time"
// #33      checklist.spec "collapse to the title ..."; fold.spec "{light,dark}: level 1, a group's contents go before its box folds ..."; canvas.spec "the any-time group folds and opens by its title arrow, and the fold is remembered"; checklist-motion.spec "group collapse"
// #34      here
// #35      level2.spec "clicking ⤵ on menu enters it: ..."
// #36      level2.spec "Enter on a selected state enters it; ..." and "the inspector header Enter opens the selected state"
// #37      level2.spec "Backspace returns to level 1 with the previous zoom percentage"; checklist.spec ⤵ line (breadcrumb)
// #38      level2.spec "Backspace on level 2 leaves it also with a node or a group selected"
// #39      checklist.spec "⤵, Enter or the inspector's 進入 ... the view of each level is kept" (both views compared)
// #40      level2.spec "entering is one zoom into the node, then level 2 fades in place; leaving shrinks back in one move"; checklist-motion.spec "level enter and leave"
// #41      canvas.spec "entering a state and leaving it moves no node and no wire end on level 1"
// #42      canvas.spec "the wheel zooms the view, never where the wires meet the nodes"
// #43      here
// #44      level2.spec "level 2: a one-line node opens its preview on a click and closes on a second"
// #45      level2.spec "level 2: a one-line node opens its preview ..." (group title click, Ctrl+click several)
// #46      fold.spec "{light,dark}: level 2, an event group's contents go before its box folds, ..."
// #47      here
// #48, #49 level2.spec "{light,dark}: level-2 slots are coloured by type and every title has its status dot"
// #50      l2drag.spec "a level-2 node drags 1:1, ..." and "a group title drag moves the group with its nodes; ... refused and slides back" (approved l2-drag replaces the old pan-only row)
// #51      checklist.spec "docks bottom below 1000 px, right from 1000 px; close and maximise" x 5 widths x 2 themes; layout.spec "at 1200 px the inspector is right of the canvas; at 750 px it is below"
// #52      layout.spec "{bottom,right} dock: opening slides out from nothing, closing slides back, frame by frame"; checklist-motion.spec "inspector open and close"
// #53      checklist.spec docks line (× and the title-bar button); layout.spec "Esc closes the inspector; the canvas takes the space; the button opens it again"
// #54      here (double-click); layout.spec "maximise grows toward the canvas over the motion time; Esc restores first" (⤢)
// #55      here
// #56      here
// #57      layout.spec "dragging the header previews the dock and the choice is remembered"
// #58      skipped: ship-only (the ✓ in the dock menu)
// #59      checklist.spec "header icons are the same size and aligned on one baseline; every icon has a tooltip" (light, dark)
// #60      layout.spec "dragging the sash by 80 px changes the size by 80, and it survives a reload"; checklist.spec sash line
// #61      inspector.spec "after zooming the viewer twice, the box stays inside the image"; inspector.spec "the viewer pans by dragging, zooms with + - 0, and the wheel never moves the canvas"; checklist.spec frame viewer line
// #62      inspector.spec "the viewer pans by dragging, ..."; checklist.spec frame viewer line
// #63      here; inspector.spec "after zooming the viewer twice ..." (no maximise)
// #64      inspector.spec "the viewer pans by dragging, zooms with + - 0, ..."
// #65      inspector.spec "after zooming the viewer twice, the box stays inside the image"; checklist.spec frame viewer line (box position as a fraction of the image constant across zoom, pan, fit)
// #66      here; inspector.spec "{light,dark}: the viewer's zoom chip shows the fit icon before the percentage"
// #67      inspector.spec "the frame's lower edge is a sash; its height is remembered"
// #68      inspector.spec "one rule open at a time; the clicked row stays where it was"
// #69      here
// #70, #71 checklist.spec "drag and click scrub; arrow keys step; hover shows the time and state under the pointer"
// #72      here
// #73      here
// #74      inspector.spec "scrubbing to the first fired step shows an expanded rule containing start" (selection follows the step)
// #75      skipped: not comparable (the fixture run is stopped, so there is no last-frame age to show)
// #76      health.spec "at rest the dot ends the timeline row; offline a 30 px row grows below it smoothly"; checklist.spec health line
// #77      health.spec "a dropped socket goes offline and a restored one comes back"; health.spec 30 px row test (shrink)
// #78      status.spec "title bar never wraps and the status has a tooltip at {400,600,750} px, {light,dark}"; checklist.spec status line
// #79      checklist-motion.spec "status changes: the old words slide out and the new slide in, ..."
// #80      status.spec "title bar never wraps ..." (≤ 600 px: the reason gives way to the short form)
// #81, #82 level2.spec "right-click on empty canvas offers fold all and unfold all; locked items are aria-disabled"
// #83      here
// #84      skipped: ship-only (level 2's extra menu items)
// #85      level2.spec "{Delete,Backspace,Control+c,Control+x} alone with a state selected on level 1 says this version only views"; level2.spec "Delete and Ctrl+C with a node selected on level 2 ..."
// #86      locale.spec "the gear is the last thing in the title bar, ...", "picking a language switches the whole panel at once, ...", "keyboard: ↓ on the gear opens on the current option; ... focus returns to the gear"
// #87      locale.spec "the menu: header, each language in its own script, the current checked, focus on it; ..." (fixed since the audit)
// #88      theme.spec "the menu has a Theme group above Language: ..." and "picking Dark repaints the canvas dark at once, ..."
// #89      layout.spec "layout at {400..1200} {light,dark} has no sideways scroll"; every checklist-* test's sideways guard
// #90      helpers.ts pageGuard on every spec; every checklist-* test

import type { Page } from '@playwright/test'
import {
  changeOf,
  CUBIC_OUT,
  fitCurve,
  closeInspector,
  cv,
  dragBy,
  emptyPoint,
  enter,
  expect,
  framesOf,
  insp,
  isOpen,
  open,
  pct,
  settle,
  slider,
  stepTo,
  test,
  title,
} from './checklist-kit'

const now = async (p: Page) => Number(await slider(p).getAttribute('aria-valuenow'))

test.describe('Canvas', () => {
  test('#4: . fits everything with a 180 ms animation', async ({ page }) => {
    await open(page, 1400)
    const fit = (await pct(page).textContent())!
    await page.locator('.gc-cv').focus()
    const b = (await page.locator('.gc-cv').boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.wheel(0, -360)
    await settle(page)
    await expect(pct(page)).not.toHaveText(fit)
    const fr = await framesOf(page, { s: { view: 's' } }, () => page.keyboard.press('.'))
    const c = changeOf(fr, 's', 1e-4)!
    const f = fitCurve(c, CUBIC_OUT)
    expect(f.err).toBeLessThan(0.15)
    expect(f.ms).toBeGreaterThan(140)
    expect(f.ms).toBeLessThan(220)
    expect(c.between).toBeGreaterThanOrEqual(3)
    await expect(pct(page)).toHaveText(fit)
  })

  test('#5: a double-click on empty space fits', async ({ page }) => {
    await open(page, 1400)
    // (its first click closes the inspector, which widens the canvas: take the fit of that canvas)
    await closeInspector(page)
    await page.waitForFunction(() => document.getAnimations().length === 0)
    await settle(page)
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('.')
    await settle(page)
    const fit = (await pct(page).textContent())!
    const b = (await page.locator('.gc-cv').boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.wheel(0, 360)
    await settle(page)
    await expect(pct(page)).not.toHaveText(fit)
    const e = await emptyPoint(page)
    await page.mouse.dblclick(e.x, e.y)
    await settle(page)
    await expect(pct(page)).toHaveText(fit)
  })

  test('#9: − and + step x1.25 in about 180 ms; a second click goes on from the end; the % goes to 100 %', async ({ page }) => {
    await open(page, 1400)
    await pct(page).click()
    await settle(page)
    await expect(pct(page)).toHaveText('100%')
    const plus = page.getByRole('button', { name: /^Zoom in/ })
    const fr = await framesOf(page, { s: { view: 's' } }, () => plus.click())
    const c = changeOf(fr, 's', 1e-4)!
    expect(c.to / c.from).toBeCloseTo(1.25, 3)
    const f = fitCurve(c, CUBIC_OUT)
    expect(f.err).toBeLessThan(0.15)
    expect(f.ms).toBeGreaterThan(140)
    expect(f.ms).toBeLessThan(220)
    // two quick clicks: the second goes on from where the first was going
    await plus.click()
    await plus.click()
    await settle(page)
    expect((await cv(page).view()).s).toBeCloseTo(1.25 ** 3, 3)
    await page.getByRole('button', { name: /^Zoom out/ }).click()
    await settle(page)
    expect((await cv(page).view()).s).toBeCloseTo(1.25 ** 2, 3)
    await pct(page).click()
    await settle(page)
    await expect(pct(page)).toHaveText('100%')
  })

  test('#12: the minimap grows from its corner; dragging its frame pans and stops at its edge; it is kept after reload', async ({ page }) => {
    await open(page, 1400)
    const mini = page.locator('.gc-mini')
    await expect(mini).toBeHidden()
    await page.locator('.cc-more').click()
    const grow = framesOf(page, { k: { sel: '.gc-mini', style: 'scale' } }, () => page.getByRole('menuitem', { name: /Minimap/ }).click())
    const fr = await grow
    const c = changeOf(fr, 'k', 1e-3)!
    expect(c.from).toBeLessThan(0.5)
    expect(c.to).toBe(1)
    expect(c.between).toBeGreaterThanOrEqual(3)
    // from the bottom-right corner, where it sits in the canvas
    const m = (await mini.boundingBox())!
    expect(await mini.evaluate((e) => getComputedStyle(e).transformOrigin)).toBe(`${m.width}px ${m.height}px`)
    const cb = (await page.locator('.gc-cv').boundingBox())!
    expect(cb.x + cb.width - (m.x + m.width)).toBeLessThan(16)
    expect(cb.y + cb.height - (m.y + m.height)).toBeLessThan(16)
    expect([Math.round(m.width), Math.round(m.height)]).toEqual([180, 120])
    // dragging inside it pans the canvas the other way
    const v0 = await cv(page).view()
    const at = { x: m.x + m.width / 2, y: m.y + m.height / 2 }
    await dragBy(page, at, 10, 6)
    const v1 = await cv(page).view()
    expect(v1.tx).toBeLessThan(v0.tx - 5)
    expect(v1.ty).toBeLessThan(v0.ty - 3)
    // far past its edge: the frame stops at the edge, so going further changes nothing
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x - 300, at.y, { steps: 6 })
    const far = await cv(page).view()
    await page.mouse.move(at.x - 600, at.y, { steps: 6 })
    const farther = await cv(page).view()
    await page.mouse.up()
    expect(far.tx).toBeGreaterThan(v1.tx + 20)
    expect(farther.tx).toBeCloseTo(far.tx, 3)
    await page.reload()
    await expect(page.locator('.work.ready')).toBeVisible()
    await expect(mini).toBeVisible()
  })

  test('#15: ⤵ has a tooltip', async ({ page }) => {
    await open(page, 1400)
    const [x, y] = (await cv(page).enterPoint('list'))!
    await page.mouse.move(x, y, { steps: 3 })
    await expect(page.locator('.gc-tip')).toHaveText(/^Enter/)
  })

  test('#17: Tab reaches the zoom tools, then the nodes; Enter selects; a second Enter enters', async ({ page }) => {
    await open(page, 1400)
    await page.locator('button.tb-set').focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: /^Zoom out/ })).toBeFocused()
    // the rest of the zoom bar, then the canvas, then its nodes one by one
    for (let i = 0; i < 6 && !(await page.locator('.gc-cv').evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(page.locator('.gc-cv')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect.poll(() => cv(page).focused()).toBe('s:menu')
    // the next state in the layout's order (level 1 laid out for its canvas puts result's column
    // before list's at 1400 px)
    await page.keyboard.press('Tab')
    await expect.poll(() => cv(page).focused()).toBe('s:result')
    await page.keyboard.press('Enter')
    await expect.poll(() => cv(page).selected()).toEqual(['state:result'])
    expect(await cv(page).level()).toBe('states')
    await page.keyboard.press('Enter')
    await expect.poll(() => cv(page).level()).toBe('state:result')
  })

  test('#21: Ctrl+click adds, Shift+click adds, Ctrl+click again removes; the header shows "+N"', async ({ page }) => {
    await open(page, 1400)
    const click = async (k: string, mod?: string) => {
      const t = await title(page, k)
      if (mod) await page.keyboard.down(mod)
      await page.mouse.click(t.x, t.y)
      if (mod) await page.keyboard.up(mod)
      await settle(page)
    }
    const head = page.locator('.ih-t')
    await click('s:menu')
    await expect(head).toHaveText('menu')
    await click('s:list', 'Control')
    expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:menu'])
    await expect(head).toHaveText('list')
    await expect(page.locator('.ih-plus')).toHaveText('+1')
    await click('s:result', 'Shift')
    expect(await cv(page).selected()).toHaveLength(3)
    await expect(head).toHaveText('result')
    await expect(page.locator('.ih-plus')).toHaveText('+2')
    await click('s:result', 'Control')
    expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:menu'])
    await expect(page.locator('.ih-plus')).toHaveText('+1')
  })

  test('#23: Ctrl+A selects all nodes but no page text; Esc clears; a second Esc closes the inspector', async ({ page }) => {
    await open(page, 1400)
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('Control+a')
    await expect.poll(() => cv(page).selected()).toEqual(expect.arrayContaining(['state:menu', 'state:list', 'state:result']))
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('')
    expect(await isOpen(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => cv(page).selected()).toEqual([])
    expect(await isOpen(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => isOpen(page)).toBe(false)
  })

  test('#27: resize from any corner: the cursor only, no handle; the opposite corner stays still', async ({ page }) => {
    await open(page, 1400)
    const r0 = (await cv(page).nodeRect('s:list'))!
    const corner = { x: r0.x + 4, y: r0.y + 4 }
    await page.mouse.move(corner.x, corner.y)
    await expect.poll(() => page.locator('.gc-cv').evaluate((c) => getComputedStyle(c).cursor)).toMatch(/nwse-resize|nw-resize/)
    await dragBy(page, corner, -30, -20)
    const r1 = (await cv(page).nodeRect('s:list'))!
    expect(r1.x).toBeLessThan(r0.x - 20)
    expect(Math.abs(r1.x + r1.width - (r0.x + r0.width))).toBeLessThanOrEqual(1)
    expect(Math.abs(r1.y + r1.height - (r0.y + r0.height))).toBeLessThanOrEqual(1)
    // the bottom-left corner too (the top-right one is the ⤵)
    const bl = { x: r1.x + 4, y: r1.y + r1.height - 4 }
    await page.mouse.move(bl.x, bl.y)
    await expect.poll(() => page.locator('.gc-cv').evaluate((c) => getComputedStyle(c).cursor)).toMatch(/nesw-resize|sw-resize/)
    await dragBy(page, bl, -20, 10)
    const r2 = (await cv(page).nodeRect('s:list'))!
    expect(Math.abs(r2.x + r2.width - (r1.x + r1.width))).toBeLessThanOrEqual(1)
    expect(Math.abs(r2.y - r1.y)).toBeLessThanOrEqual(1)
    expect(r2.width).toBeGreaterThan(r1.width + 10)
  })

  test('#34: dragging a group title moves the group and its nodes (level 1)', async ({ page }) => {
    await open(page, 1400)
    const g0 = (await cv(page).groupTitle('g:any'))!
    if (g0.folded) {
      await page.mouse.click(g0.x + 8, g0.y + g0.height / 2)
      await settle(page)
    }
    const g1 = (await cv(page).groupTitle('g:any'))!
    expect(g1.folded).toBe(false)
    const m0 = (await cv(page).pos('e:close_popup'))!
    const s = (await cv(page).view()).s
    await dragBy(page, { x: g1.x + g1.width / 2, y: g1.y + g1.height / 2 }, 0, 50)
    const g2 = (await cv(page).groupTitle('g:any'))!
    const m1 = (await cv(page).pos('e:close_popup'))!
    expect(g2.y - g1.y).toBeGreaterThan(30)
    expect(Math.abs((m1[1] - m0[1]) * s - (g2.y - g1.y))).toBeLessThanOrEqual(1)
    expect(m1[0]).toBeCloseTo(m0[0], 3)
  })

  test('#83: right-click on a node selects it first; ↑ ↓ move; Esc or an outside click closes', async ({ page }) => {
    await open(page, 1400)
    const t = await title(page, 's:menu')
    await page.mouse.click(t.x, t.y)
    await settle(page)
    const r = (await cv(page).nodeRect('s:list'))!
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' })
    const menu = page.locator('.gc-menu')
    await expect(menu).toBeVisible()
    expect(await cv(page).selected()).toEqual(['state:list'])
    const focusedItem = () => menu.locator('ul').first().getAttribute('aria-activedescendant')
    // the menu takes the keyboard once it is up
    await expect(menu.locator('ul').first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const a = await focusedItem()
    await page.keyboard.press('ArrowDown')
    const b = await focusedItem()
    expect(a).not.toBeNull()
    expect(b).not.toBe(a)
    await page.keyboard.press('ArrowUp')
    expect(await focusedItem()).toBe(a)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    // again, and a click outside the canvas (on the timeline row) closes it
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' })
    await expect(menu.locator('ul').first()).toBeFocused()
    const tl = (await page.locator('.tl-pos').boundingBox())!
    await page.mouse.click(tl.x + 4, tl.y + tl.height / 2)
    await expect(menu).toBeHidden()
  })
})

test.describe('Level 2', () => {
  test('#43: one group per event with the verdict in its title; ☰ in the breadcrumb lists them and jumps to one', async ({ page }) => {
    await open(page, 1400)
    await enter(page, 'menu')
    const groups = (await cv(page).groups()).filter((g) => g.eid)
    expect(groups.map((g) => g.eid).sort()).toEqual(['close_popup', 'start'])
    for (const g of groups) expect(g.title).toMatch(new RegExp(`^\\d+ · ${g.eid} · (global · )?(fired|blocked|not reached|cooling down|disabled|error|not evaluated)`))
    const jump = page.locator('.bc-jump')
    await expect(jump).toHaveText(String(groups.length))
    // somewhere far off first
    const b = (await page.locator('.gc-cv').boundingBox())!
    await page.mouse.move(b.x + 20, b.y + 60)
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120)
    await settle(page)
    await jump.click()
    const items = page.locator('.bc-menu [role=menuitem]')
    await expect(items).toHaveCount(groups.length)
    await items.filter({ hasText: 'start' }).click()
    await settle(page)
    const gt = (await cv(page).groupTitle('l2:menu:start'))!
    expect(gt.x).toBeGreaterThanOrEqual(b.x - 1)
    expect(gt.y).toBeGreaterThanOrEqual(b.y - 1)
    expect(gt.x).toBeLessThan(b.x + b.width)
    expect(gt.y).toBeLessThan(b.y + b.height)
  })

  test('#47: a step in another state shows a "jump to next" chip under the canvas', async ({ page }) => {
    await open(page, 1400, 'light', { run: 'toy-0001' })
    await stepTo(page, 1)
    await enter(page, 'menu')
    const chip = page.locator('.gc-off')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText(/#\d+ is in list/)
    const btn = chip.getByRole('button', { name: /^Jump to #\d+$/ })
    const want = Number((await btn.textContent())!.replace(/\D+/g, ''))
    await btn.click()
    const steps = await page.evaluate(() => (window as unknown as { __plm: { canvas: { doc(): { run: { steps: { seq: number }[] } } } } }).__plm.canvas.doc().run.steps.map((s) => s.seq))
    await expect.poll(() => now(page)).toBe(steps.indexOf(want))
    await expect(chip).toBeHidden()
    expect(await cv(page).level()).toBe('state:menu')
  })
})

test.describe('Inspector', () => {
  test('#54: double-clicking the header maximises; Esc restores first', async ({ page }) => {
    await open(page, 1200)
    await page.locator('.ih-t').dblclick()
    await expect(page.locator('button.ih-max')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => (await page.locator('[data-region="canvas"]').boundingBox())!.width).toBeLessThan(2)
    await page.keyboard.press('Escape')
    await expect(page.locator('button.ih-max')).toHaveAttribute('aria-pressed', 'false')
    expect(await isOpen(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => isOpen(page)).toBe(false)
  })

  test('#55: Esc on level 2 restores a maximised inspector and does not leave the level', async ({ page }) => {
    await open(page, 1200)
    await enter(page, 'list')
    await page.locator('button.ih-max').click()
    await expect(page.locator('button.ih-max')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(page.locator('button.ih-max')).toHaveAttribute('aria-pressed', 'false')
    await settle(page)
    expect(await cv(page).level()).toBe('state:list')
    expect(await isOpen(page)).toBe(true)
  })

  test('#56: opening or closing the inspector does not move what is on the canvas', async ({ page }) => {
    for (const width of [1200, 750]) {
      await open(page, width)
      const at = async () => Object.values((await cv(page).nodeRect('s:menu'))!).slice(0, 2).map((v) => Math.round(v as number))
      const before = await at()
      await page.locator('button.tb-insp').click()
      await expect.poll(() => isOpen(page)).toBe(false)
      await page.waitForFunction(() => document.getAnimations().length === 0)
      await settle(page)
      expect(await at(), `${width} closed`).toEqual(before)
      await page.locator('button.tb-insp').click()
      await expect.poll(() => isOpen(page)).toBe(true)
      await page.waitForFunction(() => document.getAnimations().length === 0)
      await settle(page)
      expect(await at(), `${width} open`).toEqual(before)
    }
  })

  test('#63: a double-click on the frame fits it with a short animation; the panel does not maximise', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await stepTo(page, 0)
    const fv = insp(page).locator('.fv')
    await expect.poll(() => fv.locator('img').evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    const v = (await fv.boundingBox())!
    await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2)
    await page.mouse.wheel(0, -300)
    await page.waitForFunction(() => document.getAnimations().length === 0)
    const fr = await framesOf(page, { k: { sel: '.fv-stage', style: 'scale' } }, () => fv.dblclick())
    const c = changeOf(fr, 'k', 1e-4)!
    expect(c.to).toBeLessThan(c.from)
    expect(c.between).toBeGreaterThanOrEqual(2)
    expect(c.ms).toBeGreaterThan(60)
    expect(c.ms).toBeLessThan(260)
    await expect(page.locator('.work.max')).toHaveCount(0)
  })

  test('#66: the viewer zoom chip is hidden until hover or focus', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await stepTo(page, 0)
    const fv = insp(page).locator('.fv')
    const chip = fv.locator('.fv-zoom')
    await expect.poll(() => fv.locator('img').evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await page.mouse.move(5, 5)
    await expect(chip).toHaveCSS('opacity', '0')
    const v = (await fv.boundingBox())!
    await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2)
    await expect(chip).toHaveCSS('opacity', '1')
    await expect(chip.locator('svg')).toHaveCount(1)
    await expect(chip).toHaveText(/^\d+%$/)
    await page.mouse.move(5, 5)
    await expect(chip).toHaveCSS('opacity', '0')
    await fv.focus()
    await expect(chip).toHaveCSS('opacity', '1')
  })
})

test.describe('Timeline', () => {
  test('#69: a click scrubs; the canvas view does not move; ⏭ appears when reviewing', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    const live = page.locator('.tl-live')
    await slider(page).focus()
    await page.keyboard.press('End')
    await expect(live).toHaveClass(/ghost/)
    const v0 = await cv(page).view()
    const t = (await slider(page).boundingBox())!
    await page.mouse.click(t.x + t.width * 0.2, t.y + t.height / 2)
    await expect.poll(() => now(page)).toBeLessThan(Number(await slider(page).getAttribute('aria-valuemax')))
    await expect(live).not.toHaveClass(/ghost/)
    await settle(page)
    expect(await cv(page).view()).toEqual(v0)
  })

  test('#72: ← → step by one; Home first; End back to live; the keyboard tip follows', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    const max = Number(await slider(page).getAttribute('aria-valuemax'))
    const tip = page.locator('.tl-tip')
    await slider(page).focus()
    await page.keyboard.press('Home')
    await expect.poll(() => now(page)).toBe(0)
    await expect(tip).toContainText('←/→ steps')
    const t0 = await tip.textContent()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => now(page)).toBe(1)
    await expect(tip).not.toHaveText(t0!)
    await expect(tip).toContainText('←/→ steps')
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => now(page)).toBe(0)
    await page.keyboard.press('End')
    await expect.poll(() => now(page)).toBe(max)
    await expect(page.locator('.tl-live')).toHaveClass(/ghost/)
  })

  test('#73: ← → also step while the canvas has focus', async ({ page }) => {
    await open(page, 1200, 'light', { run: 'toy-0001' })
    await slider(page).focus()
    await page.keyboard.press('End')
    const at = await now(page)
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => now(page)).toBe(at - 1)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => now(page)).toBe(at)
  })
})
