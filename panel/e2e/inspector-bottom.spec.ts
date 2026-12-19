import type { Locator, Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// Docked at the bottom the inspector is wide and short: from a body 540 px across, every view with a
// frame goes two columns - the frame on the left at the body's full height (as wide as the picture
// there, 160 px at least, never leaving the info under 280), the alert or actions and the scrolled
// fields on the right. Narrower, or docked at a side, nothing changes.

const LOAD = { timeout: 30_000 }
const slider = (p: Page) => p.locator('[data-region="timeline"] [role="slider"]')
const insp = (p: Page) => p.locator('[data-region="inspector"]')
const body = (p: Page) => insp(p).locator('.ib')
const fvw = (p: Page) => insp(p).locator('.fvw')
const sc = (p: Page) => insp(p).locator('.ib-sc')
const box = async (l: Locator) => (await l.boundingBox())!
interface Rect { x: number; y: number; width: number; height: number }
type W = { __plm: { canvas: Record<string, (...a: unknown[]) => unknown> } }

async function open(page: Page, width: number, height = 800, dock?: 'right' | 'bottom') {
  if (dock)
    await page.addInitScript((d) => {
      localStorage.setItem('plm.layout', JSON.stringify({ inspectorOpen: true, preferredDock: d, sizes: { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156 } }))
    }, dock)
  await openPanel(page, { width, theme: 'light', scenario: 'toy', run: 'toy-0001', e2e: true })
  if (height !== 800) await page.setViewportSize({ width, height })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
  await expect(page.locator('.work.ready')).toBeVisible()
}
async function goTo(page: Page, i: number) {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}
/** the toy scenario's viewport is 16:9 */
const ASPECT = 16 / 9

async function twoColumns(page: Page) {
  const b = await box(body(page))
  const f = await box(fvw(page))
  const s = await box(sc(page))
  // the frame on the left, from the body's top to its bottom (its padding aside)
  expect(f.x).toBeLessThan(s.x)
  expect(f.y - b.y).toBeLessThanOrEqual(9)
  expect(Math.abs(f.y + f.height - (b.y + b.height))).toBeLessThanOrEqual(2)
  // as wide as the picture at that height, 160 at least, leaving the info 280
  const want = Math.max(160, Math.min((b.height - 8 - 2) * ASPECT, b.width - 20 - 288))
  expect(Math.abs(f.width - want)).toBeLessThanOrEqual(3)
  expect(s.width).toBeGreaterThanOrEqual(280)
  expect(s.x + s.width).toBeLessThanOrEqual(b.x + b.width + 1)
  // the viewer's own height sash is gone: the frame always fills the column
  await expect(insp(page).locator('.fv-sash')).toBeHidden()
  return { b, f, s }
}

for (const [width, height] of [
  [750, 800],
  [1200, 800],
  [1000, 650],
] as const)
  test(`${width}×${height} at the bottom: the run's step is two columns; the alert sits on top of the info and does not scroll`, async ({ page }) => {
    await open(page, width, height, 'bottom')
    await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
    await goTo(page, 6)
    const { f } = await twoColumns(page)
    const alert = insp(page).locator('.alert')
    const a = await box(alert)
    const s = await box(sc(page))
    expect(a.x).toBeGreaterThan(f.x + f.width)
    expect(a.y + a.height).toBeLessThanOrEqual(s.y + 1)
    // the info scrolls; the alert stays where it is
    await sc(page).evaluate((e) => (e.scrollTop = e.scrollHeight))
    expect((await box(alert)).y).toBeCloseTo(a.y, 0)
  })

test('1200 px at the bottom: a state, an event and a node with a frame are two columns too', async ({ page }) => {
  await open(page, 1200, 800, 'bottom')
  await goTo(page, 1)
  const hook = <T,>(f: string, ...a: unknown[]) =>
    page.evaluate(([g, b]) => (window as unknown as W).__plm.canvas[g as string](...(b as unknown[])), [f, a] as const) as Promise<T>
  const still = () => expect.poll(() => hook<boolean>('busy')).toBe(false)
  const press = async (key: string) => {
    const r = (await hook<Rect>('nodeRect', key))!
    await page.mouse.click(r.x + r.width / 2, r.y + Math.min(8, r.height / 2))
    await still()
  }
  await still()
  await press('s:list')
  expect(await hook<string[]>('selected')).toEqual(['state:list'])
  await twoColumns(page)
  // an event that can happen any time: its group opens by its title
  const g = await hook<Rect & { folded: boolean }>('groupTitle', 'g:any')
  if (g.folded) await page.mouse.click(g.x + 8, g.y + g.height / 2)
  await still()
  await press('e:close_popup')
  expect((await hook<string[]>('selected'))[0]).toContain('close_popup')
  await twoColumns(page)
  // a node of one of the state's events, a level down
  const [x, y] = await hook<[number, number]>('enterPoint', 'list')
  await page.mouse.click(x, y)
  await expect.poll(() => hook<string>('level')).toBe('state:list')
  await still()
  await press('n:pick_row_1:conditions:0')
  expect((await hook<string[]>('selected'))[0]).toContain('conditions')
  await twoColumns(page)
})

test('400 px at the bottom: too narrow, it stacks as before', async ({ page }) => {
  await open(page, 400)
  await goTo(page, 6)
  // (the frame's height eases to what the alert leaves it)
  await expect
    .poll(async () => {
      const f = await box(fvw(page))
      return Math.round((await box(sc(page))).y - f.y - f.height)
    })
    .toBe(6)
  await expect(insp(page).locator('.fv-sash')).toBeVisible()
})

test('1200 px docked at the side: nothing changes, the frame sash stays', async ({ page }) => {
  await open(page, 1200, 800, 'right')
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'right')
  await goTo(page, 6)
  // (the picture's height may still be moving: read until the two agree)
  await expect(async () => {
    const f = await box(fvw(page))
    const s = await box(sc(page))
    expect(s.y).toBeGreaterThanOrEqual(f.y + f.height - 1)
  }).toPass({ timeout: 5000 })
  const f = await box(fvw(page))
  expect(Math.abs(f.width - (await box(body(page))).width + 20)).toBeLessThanOrEqual(2)
  await expect(insp(page).locator('.fv-sash')).toBeVisible()
})

test('the inspector\'s height at the bottom sizes the frame column with it', async ({ page }) => {
  await open(page, 1200, 800, 'bottom')
  await goTo(page, 6)
  const f0 = await box(fvw(page))
  const sash = page.locator('.work > .sash')
  const s = await box(sash)
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2)
  await page.mouse.down()
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2 - 80, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await box(fvw(page))).height)).toBe(Math.round(f0.height + 80))
  await twoColumns(page)
})
