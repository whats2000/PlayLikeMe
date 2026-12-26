import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead } from './glide'

/** the row's height over time */
const rowOver = (fr: { t: number; ban: number }[]) => fr.map((r) => ({ t: r.t, v: r.ban }))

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
  await expect(tip).toContainText(/engine v/)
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
        new Promise<{ t: number; top: number; ban: number }[]>((done) => {
          const tl = document.querySelector('[data-region="timeline"]')!
          const bw = document.querySelector('.banw')!
          const out: { t: number; top: number; ban: number }[] = []
          const t0 = performance.now()
          const tick = (t: number) => {
            out.push({ t, top: tl.getBoundingClientRect().top, ban: bw.getBoundingClientRect().height })
            if (performance.now() - t0 < 9000 && !(out.length > 1 && out.at(-1)!.ban !== out[0].ban && [0, 30].includes(out.at(-1)!.ban))) requestAnimationFrame(tick)
            else done(out)
          }
          requestAnimationFrame(tick)
        }),
    )
  const grow = sample()
  sock.drop()
  const g = await grow
  expect(Math.round(g.at(-1)!.ban)).toBe(30)
  expect(g.at(-1)!.top).toBeCloseTo(800 - 46 - 30, 0)
  // the row grows over the motion's time, the timeline only going up
  expect(ahead(rowOver(g), 180)).toBeLessThan(AHEAD)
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
  expect(ahead(rowOver(s), 180)).toBeLessThan(AHEAD)
})

// ---- the row says what to do (and a finished or local old run needs none) ----------------------
// The e2e daemon holds only finished replays, so the run document is served patched: its steps ran
// on version 0, the scenario's live one is 1. `elsewhere`: the log shows no stop, so the daemon
// answers `not running in this daemon` (another daemon's run); `finished`: a stopped replay;
// `here`: a run this daemon hosts.
type Hosting = 'elsewhere' | 'finished' | 'here'
async function serveRun(page: Page, hosting: Hosting, id = 'toy-0001'): Promise<void> {
  await page.route('**/api/ui/run*', async (route) => {
    const j = JSON.parse(readFileSync(new URL('../src/api/__fixtures__/toy-run.json', import.meta.url), 'utf-8'))
    for (const st of j.run.steps) st.version = 0
    j.run.id = id
    if (hosting === 'elsewhere') Object.assign(j.run, { status: null, kind: null, reason: 'not running in this daemon' })
    else if (hosting === 'here') Object.assign(j.run, { status: 'running', kind: 'live', reason: null })
    await route.fulfill({ json: j })
  })
}

const rowHeight = (page: Page) => page.locator('.banw').evaluate((e) => e.getBoundingClientRect().height)
const dotOf = (page: Page) => page.locator('[data-region="timeline"] .hs')
const rowOf = (page: Page) => page.locator('[data-region="health"] .hs-ban')

/** the row's height and the timeline's top, every frame until `done` says the motion is over */
function frames(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ t: number; top: number; ban: number; opacity: number }[]>((done) => {
        const tl = document.querySelector('[data-region="timeline"]')!
        const bw = document.querySelector('.banw')!
        const ban = document.querySelector('.hs-ban')!
        const out: { t: number; top: number; ban: number; opacity: number }[] = []
        const t0 = performance.now()
        const tick = (t: number) => {
          out.push({ t, top: tl.getBoundingClientRect().top, ban: bw.getBoundingClientRect().height, opacity: +getComputedStyle(ban).opacity })
          const settled = out.length > 12 && out.at(-1)!.ban !== out[0].ban && out.slice(-6).every((r) => r.ban === out.at(-1)!.ban)
          if (performance.now() - t0 < 4000 && !settled) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
}

test('a finished run on an older version: no row, a calm dot, and its tip says what ▶ will use', async ({ page }) => {
  await serveRun(page, 'finished')
  await openPanel(page, { width: 750, theme: 'light', scenario: 'toy' })
  await expect(dotOf(page)).toBeVisible()
  await expect(dotOf(page)).toHaveAttribute('data-tone', 'ok')
  expect(await rowHeight(page)).toBe(0)
  await dotOf(page).hover()
  await expect(page.getByRole('tooltip')).toContainText('This run used v0. ▶ starts the live v1')
  await expect(page.getByText(/mismatch/i)).toHaveCount(0)
})

test('a run this daemon still runs on an older version: no row, no yellow', async ({ page }) => {
  await serveRun(page, 'here')
  await openPanel(page, { width: 750, theme: 'light', scenario: 'toy' })
  await expect(dotOf(page)).toBeVisible()
  await page.waitForTimeout(600)
  await expect(dotOf(page)).toHaveAttribute('data-tone', 'ok')
  expect(await rowHeight(page)).toBe(0)
})

// two widths by default (a narrow and a wide panel: the short and the full wording); the shared daemon
// is slow under load, so `PLM_E2E_WIDTHS=400,600,750,1200` asks for the rest when it is wanted
const WIDTHS = (process.env.PLM_E2E_WIDTHS ?? '400,750').split(',').map(Number)
for (const theme of ['light', 'dark'] as const) {
  for (const width of WIDTHS) {
    test(`another daemon's old run: the row says what to do, folds into the yellow dot and grows again at ${width} px, ${theme}`, async ({ page }) => {
      await serveRun(page, 'elsewhere')
      await openPanel(page, { width, theme, scenario: 'toy' })
      const row = rowOf(page)
      const fold = row.locator('.hs-fold')
      await expect(row).toHaveClass(/\bon\b/)
      await expect(dotOf(page)).toHaveAttribute('data-tone', 'warn')
      // the sentence: the full one on a wide panel, the short one (full in the tip) on a narrow one
      const said = row.locator(width <= 480 ? '.hs-s' : '.hs-l')
      await expect(said).toBeVisible()
      await expect(said).toContainText(width <= 480 ? 'On another engine, still on v0' : 'This run is on another engine, still using v0. Stop it, then press ▶ to start again on v1')
      await expect(row.locator(width <= 480 ? '.hs-l' : '.hs-s')).toBeHidden()
      // the text is not cut and the × is whole, inside the row
      await page.waitForTimeout(400)
      const m = await page.evaluate(() => {
        const r = document.querySelector('.hs-ban')!.getBoundingClientRect()
        const x = document.querySelector('.hs-fold')!.getBoundingClientRect()
        const t = document.querySelector('.hs-more')!
        const s = [...t.children].find((e) => getComputedStyle(e).display !== 'none') as HTMLElement
        return { rowR: r.right, rowL: r.left, rowH: r.height, xL: x.left, xR: x.right, xW: x.width, xH: x.height, textCut: t.scrollWidth > t.clientWidth, shown: !!s, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }
      })
      expect(m.xR).toBeLessThanOrEqual(m.rowR)
      expect(m.xL).toBeGreaterThanOrEqual(m.rowL)
      expect(m.xW).toBeGreaterThanOrEqual(24)
      expect(m.xH).toBeGreaterThanOrEqual(24)
      expect(m.textCut).toBe(false)
      expect(m.sw).toBeLessThanOrEqual(m.cw)
      expect(Math.round(m.rowH)).toBe(30)
      // no Restart for this one: the daemon's program is not what is old
      await expect(row.locator('[data-a="restart"]')).toHaveCount(0)
      if (width <= 480) {
        await row.locator('.hs-more').hover()
        await expect(page.getByRole('tooltip')).toContainText('This run is on another engine, still using v0. Stop it, then press ▶ to start again on v1')
        await page.mouse.move(0, 0)
      }

      // fold: the row goes back into the dot, which stays yellow and has the focus; every frame moves one way
      const away = frames(page)
      await fold.click()
      const f = await away
      expect(Math.round(f.at(-1)!.ban)).toBe(0)
      expect(ahead(rowOver(f), 180)).toBeLessThan(AHEAD)
      for (let i = 1; i < f.length; i++) {
        expect(f[i].ban).toBeLessThanOrEqual(f[i - 1].ban + 0.5)
        expect(f[i].top).toBeGreaterThanOrEqual(f[i - 1].top - 0.5)
        expect(f[i].opacity).toBeLessThanOrEqual(f[i - 1].opacity + 0.01)
      }
      await expect(dotOf(page)).toHaveAttribute('data-tone', 'warn')
      await expect(dotOf(page)).toHaveAttribute('role', 'button')
      await expect(dotOf(page)).toHaveAttribute('aria-expanded', 'false')
      await expect(dotOf(page)).toBeFocused()
      // the dot's tip holds the sentence and the way back (the focus was moved by a click: hover shows it)
      await dotOf(page).hover()
      const tip = page.getByRole('tooltip')
      await expect(tip).toContainText('This run is on another engine, still using v0')
      await expect(tip).toContainText('Click the yellow dot to open the row again')
      const tb = (await tip.boundingBox())!
      expect(tb.x).toBeGreaterThanOrEqual(0)
      expect(tb.x + tb.width).toBeLessThanOrEqual(width)
      await page.keyboard.press('Escape')
      expect(await rowHeight(page)).toBe(0) // Esc never opens or folds
      await page.mouse.move(0, 0)

      // the dot opens it again
      const back = frames(page)
      await dotOf(page).click()
      const g = await back
      expect(Math.round(g.at(-1)!.ban)).toBe(30)
      expect(ahead(rowOver(g), 180)).toBeLessThan(AHEAD)
      for (let i = 1; i < g.length; i++) {
        expect(g[i].ban).toBeGreaterThanOrEqual(g[i - 1].ban - 0.5)
        expect(g[i].top).toBeLessThanOrEqual(g[i - 1].top + 0.5)
        expect(g[i].opacity).toBeGreaterThanOrEqual(g[i - 1].opacity - 0.01)
      }
      await expect(dotOf(page)).not.toHaveAttribute('role', 'button')
    })
  }
}

test('the × and the yellow dot work from the keyboard: Enter or Space folds and opens', async ({ page }) => {
  await serveRun(page, 'elsewhere')
  await openPanel(page, { width: 750, theme: 'light', scenario: 'toy' })
  const fold = rowOf(page).locator('.hs-fold')
  await expect(rowOf(page)).toHaveClass(/\bon\b/)
  await fold.focus()
  await page.keyboard.press('Enter')
  await expect(rowOf(page)).not.toHaveClass(/\bon\b/)
  await expect(dotOf(page)).toBeFocused()
  // keyboard focus shows the tip at once, with the sentence in it
  await expect(page.getByRole('tooltip')).toContainText('Click the yellow dot to open the row again')
  await page.keyboard.press('Space')
  await expect(rowOf(page)).toHaveClass(/\bon\b/)
  await fold.focus()
  await page.keyboard.press('Space')
  await expect(rowOf(page)).not.toHaveClass(/\bon\b/)
  await dotOf(page).focus()
  await page.keyboard.press('Enter')
  await expect(rowOf(page)).toHaveClass(/\bon\b/)
})

test('a fold lives in memory: after a reload a case still true shows its row again', async ({ page }) => {
  await serveRun(page, 'elsewhere')
  await openPanel(page, { width: 750, theme: 'light', scenario: 'toy' })
  await rowOf(page).locator('.hs-fold').click()
  await expect(rowOf(page)).not.toHaveClass(/\bon\b/)
  // nothing is kept for the next load
  const keys = await page.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)])
  expect(keys.filter((k) => /fold|health|dismiss/i.test(k))).toEqual([])
  await page.reload()
  await expect(rowOf(page)).toHaveClass(/\bon\b/)
})
