// The approved-board behaviours from the parity audit (.superpowers/sdd/2026-12-14-ship-author-panel/
// parity-audit.md) that no other spec asserts as such, one test per row, titled "#row: what it promises".
// Rows already asserted elsewhere are listed in the checklist report (row -> spec:test) and not
// repeated here. Skipped rows:
// #20 ship-only (a held, jittered press is a drag: the owner's own fix; canvas.spec asserts it)
// #58 ship-only (the ✓ in the dock menu)
// #75 not comparable (the fixture run is stopped, so there is no last-frame age to show)
// #84 ship-only (level 2's extra menu items)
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
    await page.keyboard.press('Tab')
    await expect.poll(() => cv(page).focused()).toBe('s:list')
    await page.keyboard.press('Enter')
    await expect.poll(() => cv(page).selected()).toEqual(['state:list'])
    expect(await cv(page).level()).toBe('states')
    await page.keyboard.press('Enter')
    await expect.poll(() => cv(page).level()).toBe('state:list')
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
    await expect(head).toHaveText('list +1')
    await click('s:result', 'Shift')
    expect(await cv(page).selected()).toHaveLength(3)
    await expect(head).toHaveText('result +2')
    await click('s:result', 'Control')
    expect((await cv(page).selected()).sort()).toEqual(['state:list', 'state:menu'])
    await expect(head).toHaveText(/ \+1$/)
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
