import { expect, openPanel, test } from './helpers'

// Hold every /ws connection open (proxied to the daemon) until `drop()` closes them and
// refuses new ones; `restore()` lets the next reconnect through.
async function controlSocket(page: import('@playwright/test').Page) {
  let blocked = false
  const open: { close(): void }[] = []
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (blocked) {
      void ws.close()
      return
    }
    ws.connectToServer()
    open.push(ws)
  })
  return {
    drop() {
      blocked = true
      for (const ws of open.splice(0)) void ws.close()
    },
    restore() {
      blocked = false
    },
  }
}

test('at rest the strip is a small dot box', async ({ page }) => {
  await openPanel(page, { width: 750, theme: 'light' })
  const strip = page.locator('[data-region="timeline"] .hs')
  await expect(strip).toBeVisible()
  const box = (await strip.boundingBox())!
  expect(box.width).toBeLessThan(200)
  await expect(page.locator('html')).not.toHaveClass(/is-offline/)
})

test('a dropped socket goes offline and a restored one comes back', async ({ page }) => {
  const sock = await controlSocket(page)
  await openPanel(page, { width: 750, theme: 'light' })
  await expect(page.locator('[data-region="timeline"] .hs')).toBeVisible()
  await expect(page.locator('html')).not.toHaveClass(/is-offline/)

  sock.drop()
  await expect(page.locator('html')).toHaveClass(/is-offline/, { timeout: 2000 })
  await expect(page.locator('[data-region="health"] .hs-ban')).toHaveText(/\d+ ?s/)

  sock.restore()
  await expect(page.locator('html')).not.toHaveClass(/is-offline/, { timeout: 8000 })
})

test('no licence notice is shown, and keyboard focus shows the versions', async ({ page }) => {
  await openPanel(page, { width: 750, theme: 'light' })
  await expect(page.locator('[data-region="timeline"] .hs')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByText(/licen[sc]e/i)).toHaveCount(0)
  // Tab forward to the strip (other parts of the panel come before it)
  const strip = page.locator('[data-region="timeline"] .hs')
  // (up to 40 stops: once the run's frame is in, the frame viewer and its rows add seven, and the
  // strip is then the 21st)
  for (let i = 0; i < 40 && !(await strip.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(strip).toBeFocused()
  const tip = page.getByRole('tooltip')
  // one tip: one that Tab passed by fades out (120 ms) as this one comes in
  await expect(tip).toHaveCount(1)
  await expect(tip).toBeVisible()
  await expect(tip).toContainText(/daemon v/)
})

// The demo's layout: at rest the dot sits at the far right of the timeline row and the timeline is
// the bottom row; a lost connection grows a 30 px row out of the dot and moves the timeline up
// smoothly, and a reconnect shrinks it back.
test('at rest the dot ends the timeline row; offline a 30 px row grows below it smoothly', async ({ page }) => {
  const sock = await controlSocket(page)
  await openPanel(page, { width: 750, theme: 'light' })
  const dot = page.locator('[data-region="timeline"] .hs')
  await expect(dot).toBeVisible()
  const tl = (await page.locator('[data-region="timeline"]').boundingBox())!
  const d = (await dot.boundingBox())!
  expect(tl.y + tl.height).toBeCloseTo(800, 0)
  expect(tl.x + tl.width - (d.x + d.width)).toBeLessThanOrEqual(8)

  const sample = () =>
    page.evaluate(
      () =>
        new Promise<{ top: number; ban: number }[]>((done) => {
          const tl = document.querySelector('[data-region="timeline"]')!
          const bw = document.querySelector('.banw')!
          const out: { top: number; ban: number }[] = []
          const t0 = performance.now()
          const tick = () => {
            out.push({ top: tl.getBoundingClientRect().top, ban: bw.getBoundingClientRect().height })
            if (performance.now() - t0 < 9000 && !(out.length > 1 && out.at(-1)!.ban !== out[0].ban && [0, 30].includes(Math.round(out.at(-1)!.ban)))) requestAnimationFrame(tick)
            else done(out)
          }
          requestAnimationFrame(tick)
        }),
    )
  const grow = sample()
  sock.drop()
  const g = await grow
  expect(Math.round(g.at(-1)!.ban)).toBe(30)
  expect(g.at(-1)!.top).toBeCloseTo(800 - 36 - 30, 0)
  // several in-between frames, the timeline only going up
  expect(g.filter((r) => r.ban > 1 && r.ban < 29).length).toBeGreaterThanOrEqual(3)
  // the demo's curve
  expect(await page.locator('.banw').evaluate((e) => getComputedStyle(e).transitionTimingFunction)).toBe('cubic-bezier(0.2, 0.7, 0.3, 1)')
  for (let i = 1; i < g.length; i++) expect(g[i].top).toBeLessThanOrEqual(g[i - 1].top + 0.5)
  // the dot is still the timeline's last item, in colour
  await expect(dot).toBeVisible()
  expect(await dot.evaluate((e) => { for (let n: Element | null = e; n; n = n.parentElement) if (getComputedStyle(n).filter !== 'none') return getComputedStyle(n).filter; return 'none' })).toBe('none')

  const shrink = sample()
  sock.restore()
  // the browser says it is back online: the panel retries at once instead of waiting out its backoff
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const s = await shrink
  expect(Math.round(s.at(-1)!.ban)).toBe(0)
  expect(s.filter((r) => r.ban > 1 && r.ban < 29).length).toBeGreaterThanOrEqual(3)
})
