import { expect, openPanel, test } from './helpers'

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
      new Promise<{ w: number; h: number }[]>((done) => {
        const el = document.querySelector('[data-region="inspector"]')!
        const out: { w: number; h: number }[] = []
        // 600 ms from its first change: the click may come late
        let t0: number | null = null
        const from = el.getBoundingClientRect().width
        const began = performance.now()
        const tick = () => {
          const r = el.getBoundingClientRect()
          out.push({ w: r.width, h: r.height })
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
  // frames whose width lies strictly between the old width and the new one: it grew on the way
  expect(s.filter((x) => x.w > a.width + 5 && x.w < b.width - 5).length).toBeGreaterThanOrEqual(3)
})
