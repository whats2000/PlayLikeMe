import { expect, openPanel, test } from './helpers'

// Double-click on a sash glides the split back to its default over 180 ms (the demo's tween),
// so the size is seen moving rather than jumping.
test('a double-clicked sash glides back to the default size', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light' })
  await expect(page.locator('.work.ready')).toBeVisible()
  const insp = page.locator('[data-region="inspector"]')
  const sash = page.locator('.work [role="separator"]')
  const w0 = (await insp.boundingBox())!.width
  await sash.focus()
  for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowLeft')
  await expect.poll(async () => (await insp.boundingBox())!.width).toBeGreaterThan(w0 + 200)
  const far = (await insp.boundingBox())!.width
  // sample the width every frame from the double-click on
  const widths = page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const el = document.querySelector('[data-region="inspector"]')!
        const out: number[] = []
        const t0 = performance.now()
        const tick = () => {
          out.push(el.getBoundingClientRect().width)
          if (performance.now() - t0 < 400) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
  await sash.dblclick()
  const ws = await widths
  expect(Math.abs(ws.at(-1)! - w0)).toBeLessThanOrEqual(1)
  expect(ws.filter((w) => w < far - 5 && w > w0 + 5).length).toBeGreaterThanOrEqual(3)
})
