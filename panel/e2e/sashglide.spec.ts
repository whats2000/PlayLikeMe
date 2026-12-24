import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead, CUBIC_OUT } from './glide'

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
  // the keys' own slide is over, or the start is read on the way
  await page.waitForFunction(() => document.getAnimations().length === 0)
  const far = (await insp.boundingBox())!.width
  // sample the width every frame from the double-click on
  const widths = page.evaluate(
    () =>
      new Promise<{ t: number; n: number; v: number }[]>((done) => {
        const el = document.querySelector('[data-region="inspector"]')!
        const out: { t: number; n: number; v: number }[] = []
        const began = performance.now()
        // 400 ms from its first change: the double-click may come late
        let t0: number | null = null
        const tick = (t: number) => {
          out.push({ t, n: performance.now(), v: el.getBoundingClientRect().width })
          if (t0 === null && out.at(-1)!.v !== out[0].v) t0 = performance.now()
          if (t0 === null ? performance.now() - began < 5000 : performance.now() - t0 < 400) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
  await sash.dblclick()
  const ws = await widths
  expect(Math.abs(ws.at(-1)!.v - w0)).toBeLessThanOrEqual(1)
  expect(Math.abs(ws[0].v - far)).toBeLessThanOrEqual(1)
  expect(ahead(ws, 180, CUBIC_OUT)).toBeLessThan(AHEAD)
})
