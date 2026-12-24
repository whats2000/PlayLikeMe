import type { Page } from '@playwright/test'
import { expect, expectNoSidewaysScroll, openPanel, test } from './helpers'
import { AHEAD, ahead, type Sample } from './glide'

const canvas = (p: Page) => p.locator('[data-region="canvas"]')
const inspector = (p: Page) => p.locator('[data-region="inspector"]')
const sash = (p: Page) => p.locator('.work [role="separator"]')
const box = async (p: Page, which: (p: Page) => ReturnType<Page['locator']>) => (await which(p).boundingBox())!

async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme })
  await expect(page.locator('.work.ready')).toBeVisible()
}

test('at 1200 px the inspector is right of the canvas; at 750 px it is below', async ({ page }) => {
  await open(page, 1200)
  let c = await box(page, canvas)
  let i = await box(page, inspector)
  expect(i.x).toBeGreaterThanOrEqual(c.x + c.width - 1)
  expect(Math.abs(i.y - c.y)).toBeLessThan(1)

  await page.setViewportSize({ width: 750, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await expect(async () => {
    c = await box(page, canvas)
    i = await box(page, inspector)
    expect(i.y).toBeGreaterThanOrEqual(c.y + c.height - 1)
    expect(Math.abs(i.width - c.width)).toBeLessThan(1)
  }).toPass()
  await expectNoSidewaysScroll(page)
})

test('dragging the sash by 80 px changes the size by 80, and it survives a reload', async ({ page }) => {
  await open(page, 1200)
  const w0 = (await box(page, inspector)).width
  const s = await box(page, sash)
  const x = s.x + s.width / 2
  const y = s.y + s.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 40, y, { steps: 4 })
  await page.mouse.move(x - 80, y, { steps: 4 })
  await page.mouse.up()
  const w1 = (await box(page, inspector)).width
  expect(Math.abs(w1 - w0 - 80)).toBeLessThanOrEqual(2)

  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  expect(Math.abs((await box(page, inspector)).width - w1)).toBeLessThanOrEqual(1)

  // double-click restores the default, keyboard moves 10 / 50
  await sash(page).dblclick()
  await expect(async () => expect(Math.abs((await box(page, inspector)).width - w0)).toBeLessThanOrEqual(1)).toPass()
  await sash(page).focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await expect(async () => expect(Math.abs((await box(page, inspector)).width - (w0 + 60))).toBeLessThanOrEqual(1)).toPass()
})

test('the sash keeps the canvas and the inspector at their minimums', async ({ page }) => {
  await open(page, 1200)
  const s = await box(page, sash)
  const y = s.y + s.height / 2
  await page.mouse.move(s.x + s.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(0, y, { steps: 6 })
  await page.mouse.up()
  expect((await box(page, canvas)).width).toBeGreaterThanOrEqual(199)
  const s2 = await box(page, sash)
  await page.mouse.move(s2.x + s2.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(1199, y, { steps: 6 })
  await page.mouse.up()
  expect((await box(page, inspector)).width).toBeGreaterThanOrEqual(259)
})

test('Esc closes the inspector; the canvas takes the space; the button opens it again', async ({ page }) => {
  await open(page, 1200)
  await page.locator('.work').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Escape')
  await expect(async () => expect((await box(page, inspector)).width).toBeLessThan(1)).toPass()
  expect((await box(page, canvas)).width).toBeGreaterThan(1190)
  await expect(page.locator('button.tb-insp')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('button.tb-insp').click()
  await expect(async () => expect((await box(page, inspector)).width).toBeGreaterThan(300)).toPass()
})

test('opening slides the content in from the docked edge, not a fade', async ({ page }) => {
  await open(page, 1200)
  await page.locator('button.tb-insp').click()
  await expect(async () => expect((await box(page, inspector)).width).toBeLessThan(1)).toPass()
  // every frame from before the click: the panel's width, its content's width and opacity
  const rec = page.evaluate(
    () =>
      new Promise<{ w: number; cw: number; op: number }[]>((done) => {
        const out: { w: number; cw: number; op: number }[] = []
        const t0 = performance.now()
        const tick = () => {
          const p = document.querySelector('[data-region="inspector"]')!
          const c = p.querySelector('.ii')
          out.push({ w: p.getBoundingClientRect().width, cw: c ? c.getBoundingClientRect().width : 0, op: c ? +getComputedStyle(c).opacity : 0 })
          if (performance.now() - t0 < 1200) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
  await page.locator('button.tb-insp').click()
  const fr = await rec
  // mid-slide: the panel is partly out and its content is fully opaque, as wide as the open panel
  const mid = fr.filter((f) => f.w > 1 && f.w < 370)
  expect(mid.length).toBeGreaterThan(0)
  for (const f of mid) {
    expect(f.op).toBe(1)
    expect(f.cw).toBeGreaterThan(370)
  }
  expect(fr.at(-1)!.w).toBeGreaterThan(370)
})

test('dragging the header previews the dock and the choice is remembered', async ({ page }) => {
  await open(page, 1200)
  const h = page.locator('.ih-t')
  const hb = (await h.boundingBox())!
  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(150, 200, { steps: 8 })
  await expect(page.locator('.dock-drop.on')).toBeVisible()
  await expect(page.locator('.dock-ghost')).toBeVisible()
  // Esc cancels
  await page.keyboard.press('Escape')
  await expect(page.locator('.dock-drop')).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'right')
  await expect(inspector(page)).toBeVisible()
  expect((await box(page, inspector)).width).toBeGreaterThan(300) // Esc went to the drag, not to closing

  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(150, 200, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
  await expect(async () => {
    const c = await box(page, canvas)
    const i = await box(page, inspector)
    expect(i.x + i.width).toBeLessThanOrEqual(c.x + 1)
  }).toPass()

  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
})

async function dragHeaderTo(page: Page, x: number, y: number) {
  // let a side change or slide finish before aiming at the header
  await page.waitForFunction(() => document.getAnimations().length === 0)
  const hb = (await page.locator('.ih-t').boundingBox())!
  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
}

test('at 750 px a side drop docks; at 400 px it hints, keeps the side, and the side comes back', async ({ page }) => {
  await open(page, 750)
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await dragHeaderTo(page, 100, 120)
  await page.mouse.up()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')

  await page.setViewportSize({ width: 400, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await dragHeaderTo(page, 300, 120)
  await expect(page.locator('.dock-drop.on span')).not.toHaveText('')
  await page.mouse.up()
  await expect(page.locator('.dock-hint[role=status]')).toBeVisible()
  await expect(page.locator('.dock-hint')).toBeHidden({ timeout: 5000 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')

  await page.setViewportSize({ width: 750, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
})

test('dropping on the side it shows only as a narrow fallback is remembered', async ({ page }) => {
  await open(page, 1200)
  await dragHeaderTo(page, 1100, 200) // right, chosen explicitly
  await page.mouse.up()
  await page.setViewportSize({ width: 400, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await dragHeaderTo(page, 200, 700) // bottom, which it already shows
  await page.mouse.up()
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
})

test('the ⋯ menu changes sides from the keyboard; Esc closes the menu first', async ({ page }) => {
  await open(page, 1200)
  await page.locator('button.ih-more').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.p-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.p-menu')).toBeHidden()
  expect((await box(page, inspector)).width).toBeGreaterThan(300)

  await page.locator('button.ih-more').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.p-menu')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter') // first item: left
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
})

test('maximise grows toward the canvas over the motion time; Esc restores first', async ({ page }) => {
  await open(page, 1200)
  const w0 = (await box(page, inspector)).width
  await page.locator('button.ih-max').click()
  await expect(async () => {
    const w = (await box(page, inspector)).width
    expect(w).toBeGreaterThan(w0 + 5)
    expect(w).toBeLessThan(1190)
  }).toPass({ intervals: [10] })
  await expect(async () => expect((await box(page, inspector)).width).toBeGreaterThan(1195)).toPass()
  await expect(page.locator('.ih-t')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(async () => expect(Math.abs((await box(page, inspector)).width - w0)).toBeLessThanOrEqual(1)).toPass()
  expect((await box(page, canvas)).width).toBeGreaterThan(700)
})

/** Click `sel` in the page and record `measure`'s width on every frame for 300 ms. */
async function framesAfterClick(page: Page, sel: string, measure: string): Promise<Sample[]> {
  return page.evaluate(
    ([sel, measure]) =>
      new Promise<{ t: number; v: number }[]>((done) => {
        const el = document.querySelector(measure)!
        const out: { t: number; v: number }[] = []
        ;(document.querySelector(sel) as HTMLElement).click()
        const t0 = performance.now()
        const tick = (t: number) => {
          out.push({ t, v: Math.round(el.getBoundingClientRect().width) })
          if (performance.now() - t0 < 300) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
    [sel, measure] as const,
  )
}

test('maximise and restore move smoothly both ways, with no jump at the canvas minimum', async ({ page }) => {
  await open(page, 1200)
  const grow = await framesAfterClick(page, 'button.ih-max', '[data-region="inspector"]')
  const restore = await framesAfterClick(page, 'button.ih-max', '[data-region="canvas"]')
  // each way: over the motion's time, never going back
  for (const xs of [grow, restore]) {
    expect(ahead(xs, 180)).toBeLessThan(AHEAD)
    for (let i = 1; i < xs.length; i++) expect(xs[i].v).toBeGreaterThanOrEqual(xs[i - 1].v - 1)
  }
  // the canvas grows back out of nothing: its first frame is not snapped to its 200 px minimum
  expect(restore[0].v).toBeLessThan(150)
  expect(restore.at(-1)!.v).toBeGreaterThan(800)
})

test('under reduced motion maximise is immediate', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, 1200)
  await page.locator('button.ih-max').click()
  expect((await box(page, inspector)).width).toBeGreaterThan(1195)
})

test('motion follows --motion, and none under reduced motion', async ({ page }) => {
  await open(page, 1200)
  const dur = () => inspector(page).evaluate((e) => getComputedStyle(e).transitionDuration.split(', '))
  expect(await dur()).toContain('0.18s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  for (const d of await dur()) expect(d).toBe('0s')
})

for (const width of [400, 600, 750, 1000, 1200])
  for (const theme of ['light', 'dark'] as const)
    test(`layout at ${width} ${theme} has no sideways scroll`, async ({ page }) => {
      await open(page, width, theme)
      await expect(inspector(page)).toBeVisible()
      await expectNoSidewaysScroll(page)
    })

/** Click `sel` in the page and record the inspector's size along the dock axis on every frame for 400 ms. */
async function inspectorFrames(page: Page, sel: string, axis: 'width' | 'height'): Promise<Sample[]> {
  return page.evaluate(
    ([sel, axis]) =>
      new Promise<{ t: number; v: number }[]>((done) => {
        const el = document.querySelector('[data-region="inspector"]')!
        const out: { t: number; v: number }[] = []
        ;(document.querySelector(sel) as HTMLElement).click()
        const t0 = performance.now()
        const tick = (t: number) => {
          out.push({ t, v: Math.round(el.getBoundingClientRect()[axis]) })
          if (performance.now() - t0 < 400) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
    [sel, axis] as const,
  )
}

// The demo slides the inspector out of its docked edge from nothing: its first frames are below the
// inspector's minimum (240 px tall at the bottom, 260 px wide at a side), never a jump to it.
for (const [dock, width, height, axis, min] of [
  ['bottom', 800, 900, 'height', 240],
  ['right', 1200, 800, 'width', 260],
] as const) {
  test(`${dock} dock: opening slides out from nothing, closing slides back, frame by frame`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openPanel(page, { width, theme: 'light' })
    await page.setViewportSize({ width, height })
    await expect(page.locator('.work.ready')).toHaveAttribute('data-dock', dock)
    await expect(async () => expect((await box(page, inspector))[axis]).toBeGreaterThan(min)).toPass()
    const full = Math.round((await box(page, inspector))[axis])

    const close = await inspectorFrames(page, 'button.tb-insp', axis)
    expect(close.at(-1)!.v).toBeLessThanOrEqual(1)
    for (let i = 1; i < close.length; i++) expect(close[i].v).toBeLessThanOrEqual(close[i - 1].v + 1)
    expect(ahead(close, 180)).toBeLessThan(AHEAD)

    const open = await inspectorFrames(page, 'button.tb-insp', axis)
    for (let i = 1; i < open.length; i++) expect(open[i].v).toBeGreaterThanOrEqual(open[i - 1].v - 1)
    expect(Math.abs(open.at(-1)!.v - full)).toBeLessThanOrEqual(1)
    // from nothing, and no snap to the minimum on the way: that would be ahead of the time it takes
    expect(open[0].v).toBeLessThan(min)
    expect(ahead(open, 180)).toBeLessThan(AHEAD)
    // the demo's curve: quick off the mark, a long soft landing
    expect(await inspector(page).evaluate((e) => getComputedStyle(e).transitionTimingFunction)).toContain('cubic-bezier(0.2, 0.7, 0.3, 1)')
  })
}
