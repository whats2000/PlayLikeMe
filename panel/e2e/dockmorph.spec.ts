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
      new Promise<{ t: number; w: number; h: number }[]>((done) => {
        const el = document.querySelector('[data-region="inspector"]')!
        const out: { t: number; w: number; h: number }[] = []
        // 600 ms from its first change: the click may come late
        let t0: number | null = null
        const from = el.getBoundingClientRect().width
        const began = performance.now()
        const tick = (t: number) => {
          const r = el.getBoundingClientRect()
          out.push({ t, w: r.width, h: r.height })
          if (t0 === null && r.width !== from) t0 = performance.now()
          if (t0 === null ? performance.now() - began < 5000 : performance.now() - t0 < 600) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
  await page.getByRole('menuitem', { name: 'Dock: bottom' }).click()
  const s = await sizes
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  const b = (await insp.boundingBox())!
  expect(Math.abs(s.at(-1)!.w - b.width)).toBeLessThanOrEqual(1)
  // no frame is wider than the time since the last still one allows: it grew on the way
  expect(Math.abs(b.width - a.width)).toBeGreaterThan(10)
  expect(ahead(s.map((x) => ({ t: x.t, v: x.w })), 180)).toBeLessThan(AHEAD)
})
