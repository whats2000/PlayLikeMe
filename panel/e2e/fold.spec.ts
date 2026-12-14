import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// A group folds in two steps: first what is inside it (pictures, boxes, wires) fades out while the
// box keeps its full size, then the empty box shrinks to its title. Opening is the reverse: the
// box grows, then its contents fade in. At no frame is anything left drawn outside the box.

interface G {
  key: string
  folded: boolean
}
interface T {
  x: number
  y: number
  width: number
  height: number
  fullHeight: number
  folded: boolean
  fade: number
  shrink: number
}
type W = {
  __plm: {
    canvas: {
      groups(): G[]
      groupTitle(key: string): T | null
      enterPoint(sid: string): [number, number] | null
      level(): string
      busy(): boolean
    }
  }
}
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const title = (p: Page, k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key)!, k)

interface Frame {
  t: number
  h: number
  fade: number
  shrink: number
  /** pixels below the box's current bottom (inside where it stood open) that differ from the clean background */
  stale: number
  /** pixels inside the box (below its title, off its edges) that stand out strongly from the background:
      what is drawn in it, which must fade with it */
  strong: number
}

/** click the group's arrow and record every frame until it settles: the box, its phases, and the
    pixels below the box compared with `clean` (a picture of the region with nothing there) */
async function record(page: Page, key: string, region: { x: number; y: number; w: number; h: number }, clean: 'before' | 'after') {
  const t = await title(page, key)
  await page.evaluate(
    ([key, r]) => {
      const c = document.querySelector('[data-region="canvas"] canvas') as HTMLCanvasElement
      const cr = c.getBoundingClientRect()
      const ctx = c.getContext('2d')!
      const k = c.width / cr.width
      const box = [Math.round((r.x - cr.x) * k), Math.round((r.y - cr.y) * k), Math.round(r.w * k), Math.round(r.h * k)] as const
      const snap = () => ctx.getImageData(box[0], box[1], box[2], box[3]).data
      const frames: { t: number; top: number; h: number; th: number; fade: number; shrink: number; px: Uint8ClampedArray }[] = []
      const before = snap()
      const t0 = performance.now()
      const hook = (window as unknown as W).__plm.canvas
      const tick = () => {
        const g = hook.groupTitle(key)!
        frames.push({ t: performance.now() - t0, top: (g.y - cr.y) * k, h: g.fullHeight * k, th: g.height * k, fade: g.fade, shrink: g.shrink, px: snap() })
        if (performance.now() - t0 < 900) requestAnimationFrame(tick)
        else (window as unknown as { __fold: unknown }).__fold = { frames, before, box }
      }
      ;(window as unknown as { __fold: unknown }).__fold = null
      requestAnimationFrame(tick)
    },
    [key, region] as const,
  )
  await page.mouse.click(t.x + 8, t.y + t.height / 2)
  await page.mouse.move(2, 2)
  await page.waitForFunction(() => !!(window as unknown as { __fold: unknown }).__fold, null, { timeout: 5000 })
  return page.evaluate((clean) => {
    const { frames, before, box } = (window as unknown as { __fold: { frames: { t: number; top: number; h: number; th: number; fade: number; shrink: number; px: Uint8ClampedArray }[]; before: Uint8ClampedArray; box: readonly number[] } }).__fold
    const ref = clean === 'before' ? before : frames.at(-1)!.px
    const [, by, bw, bh] = box
    const diff = (a: Uint8ClampedArray, i: number) => Math.max(Math.abs(a[i] - ref[i]), Math.abs(a[i + 1] - ref[i + 1]), Math.abs(a[i + 2] - ref[i + 2]))
    return frames.map((f) => {
      let strong = 0
      const inTop = Math.ceil(f.top + f.th + 3 - by)
      const inBottom = Math.floor(f.top + f.h - 3 - by)
      for (let y = Math.max(0, inTop); y < Math.min(bh, inBottom); y++)
        for (let x = 3; x < bw - 3; x++) if (diff(f.px, (y * bw + x) * 4) > 70) strong++
      // rows below the box's bottom edge (its 1 px stroke and antialiasing allowed)
      const from = Math.max(0, Math.ceil(f.top + f.h + 3 - by))
      let stale = 0
      for (let y = from; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          const i = (y * bw + x) * 4
          if (diff(f.px, i) > 10) stale++
        }
      return { t: f.t, h: f.h, fade: f.fade, shrink: f.shrink, stale, strong }
    })
  }, clean)
}

function expectFoldOrder(fr: Frame[], full: number, folding: boolean) {
  const moving = fr.filter((f) => f.fade > 0.001 && f.fade < 0.999)
  const shrinking = fr.filter((f) => f.shrink > 0.001 && f.shrink < 0.999)
  // both phases were seen
  expect(moving.length).toBeGreaterThan(0)
  expect(shrinking.length).toBeGreaterThan(0)
  // while the contents are (partly) drawn the box is at its full size; while it changes size nothing is drawn in it
  for (const f of moving) expect(Math.abs(f.h - full)).toBeLessThan(1)
  for (const f of shrinking) expect(f.fade).toBeGreaterThan(0.999)
  // and everything drawn inside fades with it: nearly gone means nothing stands out any more
  const late = fr.filter((f) => f.fade > 0.92)
  expect(late.filter((f) => f.strong > 0), 'frames where something inside did not fade').toEqual([])
  // (and it was there to begin with)
  expect(Math.max(...fr.map((f) => f.strong))).toBeGreaterThan(0)
  // folding: the fade comes first; opening: the box first
  const firstFade = fr.findIndex((f) => f.fade > 0.001 && f.fade < 0.999)
  const firstShrink = fr.findIndex((f) => f.shrink > 0.001 && f.shrink < 0.999)
  if (folding) expect(firstFade).toBeLessThan(firstShrink)
  else expect(firstShrink).toBeLessThan(firstFade)
}

async function foldAndOpen(page: Page, key: string) {
  let t = await title(page, key)
  if (t.folded) {
    await page.mouse.click(t.x + 8, t.y + t.height / 2)
    await page.mouse.move(2, 2)
    await settle(page)
    await page.waitForTimeout(100)
    t = await title(page, key)
  }
  const region = { x: t.x, y: t.y, w: t.width, h: t.fullHeight }
  const full = t.fullHeight
  // fold: everything below the shrinking box is already the empty background
  const fold = await record(page, key, region, 'after')
  const staleFold = fold.filter((f) => f.stale > 0)
  expect(staleFold, `frames with leftovers below the folding box: ${JSON.stringify(staleFold.slice(0, 3))}`).toEqual([])
  expectFoldOrder(fold, full, true)
  await settle(page)
  // open: below the growing box stays as it was while folded
  const open = await record(page, key, region, 'before')
  const staleOpen = open.filter((f) => f.stale > 0)
  expect(staleOpen, `frames with contents below the growing box: ${JSON.stringify(staleOpen.slice(0, 3))}`).toEqual([])
  expectFoldOrder(open, full, false)
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: level 1, a group's contents go before its box folds, and come after it opens`, async ({ page }) => {
    await openPanel(page, { width: 1400, theme, e2e: true })
    await expect(page.locator('.work.ready')).toBeVisible()
    await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.groupTitle('g:any'))
    await settle(page)
    await foldAndOpen(page, 'g:any')
  })

  test(`${theme}: level 2, an event group's contents go before its box folds, and come after it opens`, async ({ page }) => {
    await openPanel(page, { width: 1400, theme, e2e: true })
    await expect(page.locator('.work.ready')).toBeVisible()
    await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.enterPoint('menu'))
    await settle(page)
    const [x, y] = (await page.evaluate(() => (window as unknown as W).__plm.canvas.enterPoint('menu')))!
    await page.mouse.click(x, y)
    await page.waitForFunction(() => (window as unknown as W).__plm.canvas.level() === 'state:menu')
    await settle(page)
    // the last group: nothing below it moves into where it stood
    const gs = await page.evaluate(() => (window as unknown as W).__plm.canvas.groups())
    await foldAndOpen(page, gs.at(-1)!.key)
  })
}
