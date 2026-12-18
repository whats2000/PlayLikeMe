import type { Locator, Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// A step with an incident has its details beside the inspector: the alert's left part is a toggle, the
// details slide out to the inspector's open side (over the canvas) and, where the canvas has no room,
// over the inspector below its frame viewer. The toy run's incident (#6, an unknown screen) follows
// `menu`; step 6 is its pause, step 7 the run's stop marker.

const LOAD = { timeout: 30_000 }
const slider = (p: Page) => p.locator('[data-region="timeline"] [role="slider"]')
const insp = (p: Page) => p.locator('[data-region="inspector"]')
const fly = (p: Page) => p.locator('#incident-flyout')
const toggle = (p: Page) => insp(p).locator('.alert .inc-tg')
const viewer = (p: Page) => insp(p).locator('.fvw')
const note = (p: Page) => insp(p).locator('.fv-note')
const rows = (p: Page) => fly(p).locator('button.kf')
type W = { __plm: { canvas: { nodeRect(k: string): Rect | null; busy(): boolean } } }
interface Rect { x: number; y: number; width: number; height: number }

async function open(page: Page, opts: { width?: number; theme?: 'light' | 'dark'; locale?: string; reduced?: boolean } = {}) {
  if (opts.locale) await page.addInitScript((l) => localStorage.setItem('plm.locale', JSON.stringify(l)), opts.locale)
  if (opts.reduced) await page.emulateMedia({ reducedMotion: 'reduce' })
  await openPanel(page, { width: opts.width ?? 1000, theme: opts.theme ?? 'light', scenario: 'toy', run: 'toy-0001', e2e: true })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
  await expect(page.locator('.work.ready')).toBeVisible()
  if (opts.reduced) await page.emulateMedia({ reducedMotion: 'reduce' })
}
async function goTo(page: Page, i: number) {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}
const box = async (l: Locator) => (await l.boundingBox())!
const out = (page: Page) => expect(fly(page)).toHaveClass(/\bon\b/)
const shut = (page: Page) => expect(fly(page)).not.toHaveClass(/\bon\b/)
/** the viewer's image: which frame it shows */
const shown = (page: Page) => viewer(page).locator('img').first().getAttribute('src')

async function toIncident(page: Page, opts?: Parameters<typeof open>[1]) {
  await open(page, opts)
  await goTo(page, 6)
  await expect(toggle(page)).toBeVisible()
}

test.describe('beside the inspector (1000 px)', () => {
  test('the toggle slides it out attached to the inspector: same top and height, the inspector stays where it is', async ({ page }) => {
    await toIncident(page)
    const before = await box(insp(page))
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle(page)).toHaveAttribute('aria-description', 'Incident details')
    await shut(page)
    await toggle(page).click()
    await out(page)
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
    // the slide has played
    await expect.poll(async () => Math.round((await box(fly(page))).x + (await box(fly(page))).width)).toBe(Math.round(before.x))
    const f = await box(fly(page))
    const i = await box(insp(page))
    expect(i).toEqual(before)
    expect(fly(page)).toHaveAttribute('data-fit', 'beside')
    expect(f.y).toBeCloseTo(i.y, 0)
    expect(f.height).toBeCloseTo(i.height, 0)
    expect(f.width).toBeCloseTo(280, 0)
    // the timeline did not move, nothing was selected
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    await expect(page.locator('.ih-t')).toHaveText('#6')
  })

  test('the header names the step and the kind, the three screens come with the incident\'s own picked, and the plain fields and the decisions follow', async ({ page }) => {
    await toIncident(page)
    await toggle(page).click()
    await out(page)
    await expect(fly(page).locator('.fly-t')).toHaveText('Incident #6')
    await expect(fly(page).locator('.fly-s')).toHaveText('· cannot tell the screen')
    await expect(rows(page)).toHaveText(['#3 · menu', '#6 · cannot tell the screen'])
    await expect(rows(page).first()).toHaveAttribute('aria-pressed', 'false')
    await expect(rows(page).last()).toHaveAttribute('aria-pressed', 'true')
    await expect(fly(page).locator('p.note', { hasText: 'Nothing recorded after it' })).toBeVisible()
    await expect(fly(page).locator('.kv > span')).toHaveText(['Kind', 'cannot tell the screen', 'Expected screen', '—', 'Status', 'stuck', 'Time', '0.6s since start', 'Scenario version', 'v1'])
    const dec = fly(page).locator('.row.static')
    await expect(dec).toHaveCount(6)
    await expect(dec.first()).toContainText('#0 · menu')
    await expect(dec.last()).toContainText('#5 · unknown screen')
    // the thumbnails are the run's frames
    await expect(fly(page).locator('.kf-img img').first()).toHaveAttribute('src', /^\/frames\/run\/toy-0001\//)
    // in the viewer: the incident's own screen, said so
    await expect(note(page)).toHaveText('Viewing #6 (incident)')
  })

  test('a row shows that screen in the inspector\'s viewer with its note, the timeline where it was; closing gives the step\'s own back', async ({ page }) => {
    await toIncident(page)
    const own = await shown(page)
    await toggle(page).click()
    await out(page)
    await rows(page).first().click()
    await expect(note(page)).toHaveText('Viewing #3 (before)')
    await expect(rows(page).first()).toHaveAttribute('aria-pressed', 'true')
    expect(await shown(page)).not.toBe(own)
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    await expect(page.locator('.ih-t')).toHaveText('#6')
    // back to the incident's own row
    await rows(page).last().click()
    await expect(note(page)).toHaveText('Viewing #6 (incident)')
    await page.keyboard.press('Escape')
    await shut(page)
    await expect(note(page)).toHaveCount(0)
    expect(await shown(page)).toBe(own)
  })

  test('↑ ↓ move between the rows', async ({ page }) => {
    await toIncident(page)
    await toggle(page).click()
    await out(page)
    await rows(page).first().focus()
    await page.keyboard.press('ArrowDown')
    await expect(rows(page).last()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows(page).last()).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(rows(page).first()).toBeFocused()
    // Enter picks the focused row
    await page.keyboard.press('Enter')
    await expect(note(page)).toHaveText('Viewing #3 (before)')
    // the arrows moved no step
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
  })

  test('Enter and Space work the toggle from the keyboard', async ({ page }) => {
    await toIncident(page)
    await toggle(page).focus()
    await page.keyboard.press('Enter')
    await out(page)
    await page.keyboard.press('Space')
    await shut(page)
  })
})

test.describe('it shuts on', () => {
  test('✕, Esc, and the toggle again; Esc gives the focus back to the toggle', async ({ page }) => {
    await toIncident(page)
    await toggle(page).click()
    await out(page)
    await toggle(page).click()
    await shut(page)
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
    await toggle(page).click()
    await out(page)
    await fly(page).locator('.fly-x').click()
    await shut(page)
    await toggle(page).click()
    await out(page)
    await rows(page).first().focus()
    await page.keyboard.press('Escape')
    await shut(page)
    await expect(toggle(page)).toBeFocused()
    // that Esc did not close the inspector
    await expect(insp(page)).toBeVisible()
    expect((await box(insp(page))).width).toBeGreaterThan(200)
  })

  test('any move of the timeline: keys, a click on the track, a drag', async ({ page }) => {
    await toIncident(page)
    await toggle(page).click()
    await out(page)
    await slider(page).focus()
    await page.keyboard.press('ArrowLeft')
    await shut(page)
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '5')
    await goTo(page, 6)
    await toggle(page).click()
    await out(page)
    const t = await box(slider(page))
    await page.mouse.click(t.x + t.width * 0.1, t.y + t.height / 2)
    await shut(page)
    await goTo(page, 6)
    await toggle(page).click()
    await out(page)
    await page.mouse.move(t.x + t.width * 0.9, t.y + t.height / 2)
    await page.mouse.down()
    await page.mouse.move(t.x + t.width * 0.5, t.y + t.height / 2, { steps: 5 })
    await page.mouse.up()
    await shut(page)
  })

  test('another selection on the canvas, and a closed inspector', async ({ page }) => {
    await toIncident(page)
    await toggle(page).click()
    await out(page)
    // the flyout covers part of the canvas: wait for the node to be somewhere it does not
    const list = await page.evaluate(() => (window as unknown as W).__plm.canvas.nodeRect('s:list'))
    expect(list).not.toBeNull()
    await page.mouse.click(list!.x + list!.width / 2, list!.y + list!.height * 0.6, { force: true } as never)
    await shut(page)
    await goTo(page, 6)
    await toggle(page).click()
    await out(page)
    await page.locator('button.ih-close').click()
    await shut(page)
  })

  test('and the viewer shows the step\'s own frame at once, with no note, after each of them', async ({ page }) => {
    await toIncident(page)
    const own = await shown(page)
    for (const how of ['x', 'esc', 'toggle'] as const) {
      await toggle(page).click()
      await out(page)
      await rows(page).first().click()
      await expect(note(page)).toHaveText('Viewing #3 (before)')
      if (how === 'x') await fly(page).locator('.fly-x').click()
      else if (how === 'esc') await page.keyboard.press('Escape')
      else await toggle(page).click()
      await shut(page)
      await expect(note(page)).toHaveCount(0)
      expect(await shown(page)).toBe(own)
    }
  })
})

for (const width of [750, 600, 400])
  test(`${width} px: no room beside it, so it covers the inspector below the frame viewer, which stays in view`, async ({ page }) => {
    await toIncident(page, { width })
    const before = await box(insp(page))
    await toggle(page).click()
    await out(page)
    await expect(fly(page)).toHaveAttribute('data-fit', 'cover')
    // the slide has played: it ends at the inspector's lower edge
    await expect.poll(async () => Math.round((await box(fly(page))).y + (await box(fly(page))).height)).toBeLessThanOrEqual(Math.round(before.y + before.height) + 1)
    const f = await box(fly(page))
    const v = await box(viewer(page))
    const i = await box(insp(page))
    expect(i).toEqual(before)
    // within the inspector, from its edge to its edge, starting where the viewer ends
    expect(f.x).toBeCloseTo(i.x, 0)
    expect(f.width).toBeCloseTo(i.width, 0)
    expect(f.y).toBeGreaterThanOrEqual(v.y + v.height - 1)
    expect(f.y + f.height).toBeLessThanOrEqual(i.y + i.height + 1)
    // the viewer is whole and says which screen it shows
    await expect(viewer(page)).toBeInViewport({ ratio: 0.99 })
    await expect(note(page)).toHaveText('Viewing #6 (incident)')
    await rows(page).first().scrollIntoViewIfNeeded()
    await rows(page).first().click()
    await expect(note(page)).toHaveText('Viewing #3 (before)')
    await page.keyboard.press('Escape')
    await shut(page)
  })

test('every word is the panel language\'s (zh-TW)', async ({ page }) => {
  await toIncident(page, { locale: 'zh-TW' })
  await expect(toggle(page)).toHaveAttribute('aria-description', '查看事故詳細')
  await toggle(page).click()
  await out(page)
  await expect(fly(page).locator('.fly-t')).toHaveText('事故 #6')
  await expect(fly(page).locator('.fly-s')).toHaveText('· 認不出畫面')
  await expect(fly(page).locator('.sec').first()).toHaveText('前後關鍵畫面')
  await expect(note(page)).toHaveText('正在看 #6（事故）')
  await expect(fly(page).locator('.kv > span').first()).toHaveText('種類')
  await expect(fly(page).locator('p.note', { hasText: '之後沒有紀錄' })).toBeVisible()
  await expect(fly(page).locator('.row.static .row-v').last()).toHaveText('沒有規則觸發')
})

for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the flyout is the inspector's colour and its picked row is marked`, async ({ page }) => {
    await toIncident(page, { theme })
    await toggle(page).click()
    await out(page)
    const colours = () =>
      page.evaluate(() => {
        const bg = (s: string) => getComputedStyle(document.querySelector(s)!).backgroundColor
        return { fly: bg('#incident-flyout'), insp: bg('[data-region="inspector"] .ii'), on: bg('#incident-flyout .kf.on'), off: bg('#incident-flyout .kf:not(.on)') }
      })
    // (a colour still easing after the theme change is not yet its own)
    await expect.poll(async () => (await colours()).fly === (await colours()).insp).toBe(true)
    const c = await colours()
    expect(c.on).not.toBe(c.off)
  })

test.describe('motion', () => {
  test('it slides out and back, taking about a motion time, never jumping', async ({ page }) => {
    await toIncident(page)
    const sample = () =>
      page.evaluate(
        () =>
          new Promise<number[]>((done) => {
            const xs: number[] = []
            const f = document.querySelector('#incident-flyout')!
            const t0 = performance.now()
            const tick = () => {
              xs.push(Math.round(f.getBoundingClientRect().x))
              if (performance.now() - t0 < 500) requestAnimationFrame(tick)
              else done(xs)
            }
            tick()
          }),
      )
    const slide = async (click: () => Promise<void>) => {
      const run = sample()
      await click()
      return run
    }
    const opening = await slide(() => toggle(page).click())
    const closing = await slide(() => toggle(page).click())
    for (const xs of [opening, closing]) {
      const ends = [xs[0], xs.at(-1)!]
      // it moves 280 px, through places between the two, in several frames
      expect(Math.abs(ends[0] - ends[1])).toBeGreaterThan(250)
      expect(new Set(xs).size).toBeGreaterThan(4)
      const mid = xs.filter((x) => x > Math.min(...ends) + 5 && x < Math.max(...ends) - 5)
      expect(mid.length).toBeGreaterThan(2)
    }
    expect(opening[0]).toBeGreaterThan(opening.at(-1)!)
    expect(closing[0]).toBeLessThan(closing.at(-1)!)
  })

  test('with reduced motion it is there and gone at once', async ({ page }) => {
    await toIncident(page, { reduced: true })
    await toggle(page).click()
    await out(page)
    const i = await box(insp(page))
    expect(Math.round((await box(fly(page))).x + 280)).toBe(Math.round(i.x))
    await toggle(page).click()
    await shut(page)
    await expect(fly(page)).toBeHidden()
  })
})

test.describe('the step header keeps its time', () => {
  for (const width of [1000, 600, 400])
    test(`${width} px: the time is whole; the state word gives way, and the whole line is the tip`, async ({ page }) => {
      await toIncident(page, { width })
      const sub = page.locator('.ih-sub')
      await expect(sub.locator('.ih-tm')).toHaveText(/^· \d+(\.\d+)?s$/)
      const s = await box(sub)
      const tm = await box(sub.locator('.ih-tm'))
      expect(tm.x + tm.width).toBeLessThanOrEqual(s.x + s.width + 0.5)
      // the time is not cut: its own text fits its own box
      expect(await sub.locator('.ih-tm').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
      const word = (await sub.locator('.ih-w').textContent())!
      // a narrow header (the 380 px inspector, a 400 px window) says the short word
      if (width <= 400 || width === 1000) expect(word).toBe('unknown')
      else expect(word).toBe('unknown screen')
      await sub.hover()
      await expect(page.locator('[role="tooltip"]')).toHaveText('unknown screen · 0.6s')
    })

  test('a header too narrow for both cuts the word, not the time', async ({ page }) => {
    await toIncident(page, { width: 400 })
    // squeeze the name's room: a long state name with the time still after it
    await page.evaluate(() => {
      const w = document.querySelector('.ih-w')!
      w.textContent = 'a_very_long_state_name_that_cannot_fit_in_this_header_at_all'
    })
    const sub = page.locator('.ih-sub')
    const tm = await box(sub.locator('.ih-tm'))
    const s = await box(sub)
    expect(tm.x + tm.width).toBeLessThanOrEqual(s.x + s.width + 0.5)
    expect(await sub.locator('.ih-w').evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
    expect(await sub.locator('.ih-tm').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  })
})
