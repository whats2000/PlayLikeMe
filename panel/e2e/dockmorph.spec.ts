import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead } from './glide'

// Moving the inspector from the right to the bottom morphs it rect to rect: on the way its width
// and height pass through sizes between the old and the new, while the canvas beside it follows.
test('changing dock morphs the inspector: its size changes on the way', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light' })
  await expect(page.locator('.work.ready')).toBeVisible()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'right')
  const insp = page.locator('[data-region="inspector"]')
  const a = (await insp.boundingBox())!
  await page.locator('[data-region="inspector"]').getByRole('button', { name: 'Dock position (or drag the header)' }).click()
  const sizes = page.evaluate(
    () =>
      new Promise<{ s: { t: number; w: number; h: number }[]; began: number | null }>((done) => {
        const el = document.querySelector('[data-region="inspector"]')!
        const out: { t: number; w: number; h: number }[] = []
        // when the browser started the move (null: nothing animates the size)
        let began: number | null = null
        // 600 ms from its first change: the click may come late
        let t0: number | null = null
        const from = el.getBoundingClientRect().width
        const since = performance.now()
        const tick = (t: number) => {
          const r = el.getBoundingClientRect()
          out.push({ t, w: r.width, h: r.height })
          const morph = el.getAnimations().find((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'flexBasis' in k))
          if (typeof morph?.startTime === 'number') began = morph.startTime
          if (t0 === null && r.width !== from) t0 = performance.now()
          if (t0 === null ? performance.now() - since < 5000 : performance.now() - t0 < 600) requestAnimationFrame(tick)
          else done({ s: out, began })
        }
        requestAnimationFrame(tick)
      }),
  )
  await page.getByRole('menuitem', { name: 'Dock: bottom' }).click()
  const { s, began } = await sizes
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  const b = (await insp.boundingBox())!
  expect(Math.abs(s.at(-1)!.w - b.width)).toBeLessThanOrEqual(1)
  // no frame is wider than the time since the last still one allows: it grew on the way
  expect(Math.abs(b.width - a.width)).toBeGreaterThan(10)
  const said = `began ${began}: ${s.map((x) => `${Math.round(x.t)}:${Math.round(x.w)}`).join(' ')}`
  expect(ahead(s.map((x) => ({ t: x.t, v: x.w })), 180, undefined, began), said).toBeLessThan(AHEAD)
})

// The browser may date the start a hair after the frame it draws: that frame is before the move, and
// must show the old size, not flash the new one. Here the start stays ahead, so every frame is such a one.
test('until the browser starts the morph, the inspector keeps its old size', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light' })
  await expect(page.locator('.work.ready')).toBeVisible()
  const insp = page.locator('[data-region="inspector"]')
  const a = (await insp.boundingBox())!
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const made = animate.apply(this, args)
      if (this.matches('[data-region="inspector"]')) made.startTime = (document.timeline.currentTime as number) + 60_000
      return made
    }
  })
  await insp.getByRole('button', { name: 'Dock position (or drag the header)' }).click()
  await page.getByRole('menuitem', { name: 'Dock: bottom' }).click()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  const b = (await insp.boundingBox())!
  expect(Math.abs(b.width - a.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(b.x - a.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(b.y - a.y)).toBeLessThanOrEqual(1)
})
