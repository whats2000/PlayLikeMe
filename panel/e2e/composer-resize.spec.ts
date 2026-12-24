import type { Page } from '@playwright/test'
import { open as openKit, settle, title } from './checklist-kit'
import { expect, test } from './helpers'
import { fieldIn } from './field'

// The demo moves the marks and the composer together on a window resize (panel.js: resize ->
// dockSet + placePop; graph.js: resize lays the canvas out in the same call). The panel refits an
// untouched view 260 ms after a resize, so a composer the author has not dragged waits for that
// refit and moves once, with the marks, never at the resize and again after it. Typing goes on.
// One exception: a resize that leaves part of it outside the window keeps it inside at once (no
// motion), and it holds there until the refit's one move.

interface Sample {
  t: number
  vw: number
  box: [number, number, number, number]
  mark: [number, number, number, number] | null
}
type Probe = { __rs?: { on: boolean; out: Sample[] } }

const box = (p: Page) => p.locator('.ag')

/** every animation frame from now: the composer's rect and the marked node's */
function sample(p: Page, key: string) {
  return p.evaluate((k) => {
    const w = window as unknown as Probe & { __plm: { canvas: { nodeRect(k: string): { x: number; y: number; width: number; height: number } | null } } }
    const rs = { on: true, out: [] as Sample[] }
    w.__rs = rs
    const t0 = performance.now()
    const tick = () => {
      if (!rs.on) return
      const b = document.querySelector('.ag')!.getBoundingClientRect()
      const m = w.__plm.canvas.nodeRect(k)
      rs.out.push({ t: Math.round(performance.now() - t0), vw: window.innerWidth, box: [b.x, b.y, b.width, b.height], mark: m ? [m.x, m.y, m.width, m.height] : null })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, key)
}
const samples = (p: Page) =>
  p.evaluate(() => {
    const w = window as unknown as Probe
    w.__rs!.on = false
    return w.__rs!.out
  })

/** the frames where the box moved, grouped into moves (a move: frames changing with at most 3 still
 * frames inside it, as a transition eases out) */
function movesOf(s: Sample[]): number[][] {
  const moves: number[][] = []
  let last = -10
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1].box
    const b = s[i].box
    if (Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5) continue
    if (i - last > 4) moves.push([])
    moves.at(-1)!.push(i)
    last = i
  }
  return moves
}
const overlaps = (a: number[], b: number[]) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

for (const [w0, to, how] of [
  [1200, 'past', 'narrowed past its right side: kept inside at once, then'],
  [1200, 'inside', 'narrowed, it still inside:'],
  [900, 1300, 'widened:'],
  [1200, 'late', 'narrowed on a slow computer (the canvas told 400 ms late):'],
] as const) {
  test(`a window resize (${w0} -> ${to}), ${how} the composer moves once, with the refit marks, clear of the mark, typing kept`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
    if (to === 'late')
      await page.addInitScript(() => {
        const RO = window.ResizeObserver
        window.ResizeObserver = class extends RO {
          constructor(told: ResizeObserverCallback) {
            super((entries, o) => (entries.some((x) => (x.target as Element).querySelector('.gc-cv')) ? setTimeout(() => told(entries, o), 400) : told(entries, o)))
          }
        }
      })
    await openKit(page, w0, 'light', { run: 'toy-0001' })
    // the composer open, a node marked (Alt+click, no marking mode), words typed after it
    await page.locator('[data-agent]').click()
    await expect(box(page)).toBeVisible()
    const at = await title(page, 's:menu')
    await page.keyboard.down('Alt')
    await page.mouse.click(at.x, at.y)
    await page.keyboard.up('Alt')
    const ta = fieldIn(box(page))
    await expect(ta).toBeFocused()
    await page.keyboard.type('在打字')
    await page.waitForTimeout(500)
    await settle(page)
    // an IME composition open through the move
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.imeSetComposition', { text: 'ㄓ', selectionStart: 1, selectionEnd: 1 })

    const b0 = (await box(page).boundingBox())!
    // narrowed to 40 px short of its right side, or to where the window still holds it all
    const w1 = to === 'past' ? Math.floor(b0.x + b0.width) - 40 : to === 'inside' || to === 'late' ? Math.ceil(b0.x + b0.width) + 24 : to
    if (to !== 1300) expect(w1).toBeLessThan(w0)
    await sample(page, 's:menu')
    await page.waitForTimeout(100)
    await page.setViewportSize({ width: w1, height: 800 })
    await page.waitForTimeout(to === 'late' ? 2200 : 1600)
    const s = await samples(page)
    await settle(page)
    const moves = movesOf(s)
    // the per-frame samples, for the report
    console.log(`[${w0}->${w1}] frames ${s.length}; moves ${moves.length}: ${JSON.stringify(moves.map((m) => [s[m[0]].t, s[m.at(-1)!].t]))}`)
    const markMoved = (i: number) => i > 0 && JSON.stringify(s[i].mark?.map(Math.round)) !== JSON.stringify(s[i - 1].mark?.map(Math.round))
    for (const [i, x] of s.entries()) if (i === 0 || moves.some((m) => m.includes(i)) || markMoved(i) || i === s.length - 1)
      console.log(`  ${x.t}ms box ${x.box.map((v) => Math.round(v)).join(',')} mark ${x.mark?.map((v) => Math.round(v)).join(',')}`)

    // in the narrower window it is never outside it, from the first frame
    for (const x of s) if (x.vw === w1) {
      expect(x.box[0]).toBeGreaterThanOrEqual(0)
      expect(x.box[0] + x.box[2]).toBeLessThanOrEqual(w1)
    }
    if (to === 'past') {
      // kept inside at once: one frame, at the first frame of the narrow window, then one move
      const narrow = s.findIndex((x) => x.vw === w1)
      expect(moves).toHaveLength(2)
      expect(moves[0]).toEqual([narrow])
      expect(Math.abs(s[narrow].box[1] - s[narrow - 1].box[1])).toBeLessThan(1)
    } else expect(moves).toHaveLength(1)
    // it moves once the marks have stopped: the mark is where it ends up before the box sets off
    const end = s.at(-1)!
    const first = moves.at(-1)![0]
    const markAt = s[first - 1].mark!
    expect(end.mark).not.toBeNull()
    expect(Math.abs(markAt[0] - end.mark![0]) + Math.abs(markAt[1] - end.mark![1])).toBeLessThan(1)
    // its final box covers no mark
    expect(overlaps(end.box, end.mark!)).toBe(false)
    // typing never interrupted: the focus, the words and the open composition stay
    await expect(ta).toBeFocused()
    await cdp.send('Input.insertText', { text: '字' })
    await expect(ta).toContainText('在打字字')
  })
}

test('a composer the author dragged stays where they put it through a window resize, only kept in the window', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await openKit(page, 1200, 'light', { run: 'toy-0001' })
  await page.locator('[data-agent]').click()
  await expect(box(page)).toBeVisible()
  await page.waitForTimeout(400)
  // dragged by its title bar to the right edge of the window
  const h = (await box(page).locator('.ag-h').boundingBox())!
  await page.mouse.move(h.x + 40, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + 200, h.y + h.height / 2 + 120, { steps: 8 })
  await page.mouse.move(h.x + 1000, h.y + h.height / 2 + 120, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  const put = (await box(page).boundingBox())!
  await sample(page, 's:menu')
  await page.waitForTimeout(100)
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.waitForTimeout(1200)
  const s = await samples(page)
  const end = s.at(-1)!.box
  // the same height on screen; across, kept 8 px inside the narrower window
  expect(Math.abs(end[1] - put.y)).toBeLessThan(1)
  expect(Math.abs(end[0] + end[2] - (1000 - 8))).toBeLessThan(1)
})
