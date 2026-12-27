// The inspector and the log as the approved design has them: the +N pill, box tones, the
// no-destination tag, waits between screens, a level-2 group's members as rows, and the log's
// Esc / Ctrl+F. Toy fixtures only; a run's record is reshaped in the route where a case needs it.
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

const slider = (page: Page) => page.locator('[data-region="timeline"] .tl-track')
const insp = (page: Page) => page.locator('[data-region="inspector"]')
const log = (page: Page) => page.locator('[data-region="log"]')
const LOAD = { timeout: 30_000 }

interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Hook {
  level(): string
  busy(): boolean
  selected(): string[]
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): Rect | null
  groupTitle(key: string): Rect | null
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())

type Json = Record<string, unknown> & { scenario: { states: { id: string; perceive: unknown[]; events: { id: string; expect: unknown }[] }[] }; run: { steps: Record<string, unknown>[] } }
/** the run's record, reshaped before the panel reads it */
async function reshape(page: Page, edit: (j: Json) => void): Promise<void> {
  await page.route('**/api/ui/run*', async (route) => {
    const res = await route.fetch()
    const j = (await res.json()) as Json
    edit(j)
    await route.fulfill({ response: res, json: j })
  })
}
async function open(page: Page, width = 1400): Promise<void> {
  await openPanel(page, { width, theme: 'light', scenario: 'toy', run: 'toy-0001', e2e: true })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
  await expect(page.locator('.work.ready')).toBeVisible()
  await settle(page)
}
async function stepTo(page: Page, i: number): Promise<void> {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}

test('the others selected ride along as a +N pill beside the name, which says so on hover', async ({ page }) => {
  await open(page)
  // a state's title, in its middle (clear of the title dot and the |→)
  const titleOf = async (key: string) => {
    const r = (await cv(page).nodeRect(key))!
    return [r.x + r.width / 2, r.y + 8] as const
  }
  const [mx, my] = await titleOf('s:menu')
  await page.mouse.click(mx, my)
  await expect(insp(page).locator('.ih-t')).toHaveText('menu')
  await expect(insp(page).locator('.ih-plus')).toHaveCount(0)
  const [lx, ly] = await titleOf('s:list')
  await page.keyboard.down('Control')
  await page.mouse.click(lx, ly)
  await page.keyboard.up('Control')
  await expect(insp(page).locator('.ih-t')).toHaveText('list')
  const plus = insp(page).locator('.ih-plus')
  await expect(plus).toHaveText('+1')
  await plus.hover()
  await expect(page.locator('.plm-tip')).toHaveText('1 more selected')
})

test('a step between screens says what it waits for, in the plain colour', async ({ page }) => {
  await reshape(page, (j) => {
    j.run.steps[3].fired = ['start']
    Object.assign(j.run.steps[4], { status: 'expecting', rules: [], fired: [] })
  })
  await open(page)
  await stepTo(page, 4)
  const sub = insp(page).locator('.ih-sub')
  await expect(sub).toHaveText(/^Between screens · waiting for list \S+ \/ \S+$/)
  await expect(sub).not.toHaveClass(/warn/)
})

test('a rule that can leave the screen with no destination carries the tag, with its reason on hover', async ({ page }) => {
  await reshape(page, (j) => {
    j.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_2')!.expect = null
  })
  await open(page)
  await stepTo(page, 1)
  const tag = insp(page).locator('.ru').filter({ hasText: 'pick_row_2' }).locator('.nodest')
  await expect(tag).toHaveText('No destination declared')
  await tag.hover()
  // the shared tip (the timeline's own may still be fading out)
  await expect(page.locator('.plm-vtip')).toHaveText('Only a real run shows where it goes')
})

test('evidence boxes take their tone; a box with no score says its check in words', async ({ page }) => {
  await open(page)
  await stepTo(page, 1)
  // pick_row_1 fired: its boxes are met (green)
  await expect(insp(page).locator('.fv rect.bx.ok').first()).toBeVisible()
  await expect(insp(page).locator('.fv-lbl.ok').first()).toBeVisible()
  // no label is cut by another: each label sits clear of the others
  const boxes = await insp(page).locator('.fv-lbl:not(.dot)').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as Rect))
  for (let a = 0; a < boxes.length; a++)
    for (let b = a + 1; b < boxes.length; b++) {
      const p = boxes[a]
      const q = boxes[b]
      expect(p.x < q.x + q.width && p.x + p.width > q.x && p.y < q.y + q.height && p.y + p.height > q.y).toBe(false)
    }
})

test('level 2: the values read every step, selected by their title, list the Frame and each reader; a row selects it', async ({ page }) => {
  await reshape(page, (j) => {
    j.scenario.states.find((s) => s.id === 'list')!.perceive = [{ node: 'core.read_glyphs', params: { glyphs: 'digits' }, template: null, as: 'hp', irreversible: false }]
  })
  await open(page)
  const [x, y] = (await cv(page).enterPoint('list'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  // level 2 opens framed on the deciding group; a double-click on empty space fits everything, so
  // the first group (the values read every step) is on the canvas to be clicked
  const cb = (await page.locator('.gc-cv').boundingBox())!
  const empty = { x: cb.x + 12, y: cb.y + cb.height - 12 }
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.classList.contains('gc-cv'), [empty.x, empty.y])).toBe(true)
  await page.mouse.dblclick(empty.x, empty.y)
  await settle(page)
  const t = (await cv(page).groupTitle('l2:list:@perceive'))!
  expect(t.y).toBeGreaterThan(cb.y)
  expect(t.y + t.height).toBeLessThan(cb.y + cb.height)
  await page.mouse.click(t.x + t.width / 2, t.y + t.height / 2)
  await expect.poll(() => cv(page).selected()).toEqual(['group:list:@perceive'])
  const rows = insp(page).locator('button.row')
  await expect(rows.locator('.row-nm')).toHaveText(['Frame', 'read_glyphs'])
  await expect(insp(page).locator('.ih-sub')).toHaveText('2')
  await rows.nth(1).click()
  await expect.poll(() => cv(page).selected()).toEqual(['node:list::perceive:0'])
  await expect(insp(page).locator('.ih-t')).toHaveText('read_glyphs')
})

test('a paused step\'s alert hands it to the agent', async ({ page }) => {
  await open(page)
  await stepTo(page, 6)
  await insp(page).locator('.alert [data-a="debug"]').click()
  await expect(page.locator('.ag[role="dialog"]')).toBeVisible()
})

test.describe('log keys', () => {
  async function openLog(page: Page): Promise<void> {
    await openPanel(page, { width: 1200, theme: 'light', scenario: 'toy', run: 'toy-0001' })
    await expect(slider(page)).toHaveAttribute('aria-valuemax', '7', LOAD)
    await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
    await expect(log(page)).toBeVisible()
    await expect(log(page).getByRole('treeitem').first()).toBeVisible()
  }

  test('Ctrl+F in the list goes to the filter; Esc in the list, or in an empty filter, closes the log and focus goes to its button', async ({ page }) => {
    await openLog(page)
    const input = log(page).getByRole('textbox')
    const list = log(page).getByRole('tree')
    await list.focus()
    await page.keyboard.press('Control+f')
    await expect(input).toBeFocused()
    // words first: Esc clears them, the log stays
    await input.fill('start')
    await input.press('Escape')
    await expect(input).toHaveValue('')
    await expect(log(page)).toBeVisible()
    // an empty filter: Esc closes the log
    await input.press('Escape')
    await expect(log(page)).toBeHidden()
    await expect(page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i })).toBeFocused()
    // from the list too
    await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
    await expect(log(page)).toBeVisible()
    await list.focus()
    await page.keyboard.press('Escape')
    await expect(log(page)).toBeHidden()
  })

  test('the count and the list say what they are on hover', async ({ page }) => {
    await openLog(page)
    await log(page).getByTestId('log-count').hover()
    await expect(page.locator('.plm-tip')).toContainText('lines')
    await log(page).getByRole('tree').hover()
    await expect(page.locator('.plm-tip')).toContainText('↑ ↓')
  })
})

// an action is drawn where it lands, its offset counted; an observe-mode run says so
test('an action with an offset is drawn on the frame at its point, at the same size whatever the zoom', async ({ page }) => {
  await reshape(page, (j) => {
    const ev = j.scenario.states.find((x) => x.id === 'list')!.events.find((e) => e.id === 'pick_row_1') as unknown as { actions: { params: Record<string, unknown> }[] }
    ev.actions[0].params = { at: 'result.go', offset: { x: 12, y: -5 } }
    // a run logged before places were recorded: they are worked out from the rule
    for (const s of j.run!.steps) s.would = s.acts = null
  })
  await open(page, 750)
  await stepTo(page, 1)
  const dot = insp(page).locator('.fv .op.click circle.ink')
  await expect(dot).toHaveCount(1)
  await expect(insp(page).locator('.fv .op.click > g').first()).toHaveAttribute('transform', /translate\(502 170\)/)
  const size = async () => (await dot.boundingBox())!.width
  const small = await size()
  expect(small).toBeGreaterThan(15)
  expect(small).toBeLessThan(23)
  // zoomed in with +: still as big
  await insp(page).locator('.fv').focus()
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await page.waitForTimeout(500)
  expect(Math.abs((await size()) - small)).toBeLessThan(2)
})

test('an observe-mode run says nothing is clicked, a live one does not', async ({ page }) => {
  await reshape(page, (j) => {
    ;(j.run as unknown as { mode: string }).mode = 'observe'
  })
  await open(page, 750)
  await stepTo(page, 6)
  await expect(insp(page).locator('p.note')).toHaveText('Observe mode: nothing is clicked')
})
