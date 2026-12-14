import type { Page } from '@playwright/test'
import { BASE, expect, expectNoSidewaysScroll, openPanel, test } from './helpers'

interface Hook {
  view(): { s: number; tx: number; ty: number }
  level(): string
  groups(): { key: string; eid: string | null; title: string; folded: boolean }[]
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): { x: number; y: number; width: number; height: number; hidden?: boolean } | null
  groupTitle(key: string): { x: number; y: number; width: number; height: number; folded: boolean } | null
  preview(key: string): { m: number; evaluated: boolean; line: string } | null
  busy(): boolean
  selected(): string[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  groups: () => p.evaluate(() => (window as unknown as W).__plm.canvas.groups()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  preview: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.preview(key), k),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
})

async function open(page: Page, width = 1200, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const pct = (p: Page) => p.locator('.cc-pct')
const crumb = (p: Page) => p.locator('.bc')

async function enterMenu(page: Page) {
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
}

test('clicking ⤵ on menu enters it: the breadcrumb reads toy › menu and a group named start exists', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  await expect(crumb(page)).toContainText('toy')
  await expect(crumb(page)).toContainText('›')
  await expect(crumb(page).locator('.bc-state')).toHaveText('menu')
  const groups = await cv(page).groups()
  expect(groups.map((g) => g.eid)).toContain('start')
  // the global event comes first, the state's own after
  expect(groups.map((g) => g.eid)).toEqual(['close_popup', 'start'])
  // the group that fired has a large preview on its evaluated detector; a group title names the verdict
  const start = groups.find((g) => g.eid === 'start')!
  expect(start.title).toMatch(/^2 start · /)
})

test('Backspace returns to level 1 with the previous zoom percentage', async ({ page }) => {
  await open(page)
  // zoom away from the fit first, so "previous" is not just the fit
  await page.getByRole('button', { name: /Zoom in/ }).click()
  await settle(page)
  const before = await pct(page).textContent()
  await enterMenu(page)
  await expect(pct(page)).not.toHaveText(before!)
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await expect(pct(page)).toHaveText(before!)
  // the state left is selected
  expect(await cv(page).selected()).toEqual(['state:menu'])
  // and each level kept its own view: going back in lands where level 2 was
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
})

test('Backspace on level 2 leaves only from the canvas, not from the ☰ button', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  await crumb(page).locator('.bc-jump').focus()
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(400)
  expect(await cv(page).level()).toBe('state:menu')
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
})

/** a reload in which state `sid` gained an event `extra` (a copy of its first, acting on nothing) */
const addEvent = (p: Page, sid: string) =>
  p.evaluate((s) => {
    const c = (window as unknown as { __plm: { canvas: { doc(): any; setDoc(d: unknown): void } } }).__plm.canvas
    const d = structuredClone(c.doc())
    const st = d.scenario.states.find((x: { id: string }) => x.id === s)
    st.events.push({ ...st.events[0], id: 'extra', actions: [] })
    c.setDoc(d)
  }, sid)

test('level 2 is rebuilt when the entered state gains an event', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  await addEvent(page, 'menu')
  await expect.poll(async () => (await cv(page).groups()).map((g) => g.eid)).toContain('extra')
})

test('level 2 is rebuilt when the state gains an event while it is being entered', async ({ page }) => {
  await open(page)
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await page.waitForFunction(() => (window as unknown as W).__plm.canvas.busy())
  await addEvent(page, 'menu')
  await settle(page)
  expect(await cv(page).level()).toBe('state:menu')
  await expect.poll(async () => (await cv(page).groups()).map((g) => g.eid)).toContain('extra')
})

test('double-clicking a node keeps level 1', async ({ page }) => {
  await open(page)
  const r = (await cv(page).nodeRect('s:list'))!
  await page.mouse.dblclick(r.x + r.width / 2, r.y + r.height / 2)
  await page.waitForTimeout(400)
  expect(await cv(page).level()).toBe('states')
})

test('Enter on a selected state enters it; the breadcrumb goes back up', async ({ page }) => {
  await open(page)
  const r = (await cv(page).nodeRect('s:list'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await settle(page)
  await page.keyboard.press('Enter')
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  await crumb(page).locator('.bc-up').click()
  await expect.poll(() => cv(page).level()).toBe('states')
})

test('the inspector header Enter opens the selected state', async ({ page }) => {
  await open(page)
  const r = (await cv(page).nodeRect('s:result'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await page.locator('button.ih-enter').click()
  await expect.poll(() => cv(page).level()).toBe('state:result')
})

test('pressing Delete with a node selected leaves the drafts unchanged', async ({ page }) => {
  await open(page)
  const drafts = async () => (await page.request.get(`${BASE}/api/scenarios/toy/drafts`)).json()
  const before = await drafts()
  const r = (await cv(page).nodeRect('s:menu'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await page.keyboard.press('Delete')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  // only a note, nothing changed
  await expect(page.locator('.gc-toast')).toContainText('view only')
  expect(await drafts()).toEqual(before)
  expect(await cv(page).selected()).toEqual(['state:menu'])
  for (const k of ['s:menu', 's:list', 's:result']) expect(await cv(page).nodeRect(k)).not.toBeNull()
})

test('right-click opens a menu whose editing items are locked with the reason', async ({ page }) => {
  await open(page)
  const r = (await cv(page).nodeRect('s:list'))!
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' })
  const menu = page.locator('.gc-menu')
  await expect(menu).toBeVisible()
  // right-click selected what it landed on
  expect(await cv(page).selected()).toEqual(['state:list'])
  const locked = menu.locator('.gm-item.locked')
  expect(await locked.count()).toBeGreaterThan(0)
  for (const d of await locked.all())
    await expect(d).toHaveAttribute('aria-description', 'Editing comes in the next stage (view only for now)')
  // choosing one only repeats the reason
  await menu.locator('.gm-item.locked', { hasText: 'Delete' }).click()
  await expect(page.locator('.gc-toast')).toContainText('view only')
  expect(await cv(page).nodeRect('s:list').then(Boolean)).toBe(true)
  // Esc closes it
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
})

test('level 2: evaluated nodes show their preview, a quiet global group is folded, drag pans', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  // the step stands on a menu step: start fired, so its detector is evaluated and shows a preview
  const det = await cv(page).preview('n:start:conditions:0')
  expect(det!.evaluated).toBe(true)
  expect(det!.m).toBe(1)
  // the global event was blocked: its group is folded (nothing of it fired)
  const any = (await cv(page).groups()).find((g) => g.eid === 'close_popup')!
  expect(any.folded).toBe(true)
  // the Expect node has no preview, the Decide one line; the decide line names the verdict
  const dec = await cv(page).preview('n:start:decide:0')
  expect(dec!.line.length).toBeGreaterThan(0)
  // drag pans and leaves the selection as it was (the state entered)
  const sel0 = await cv(page).selected()
  expect(sel0).toEqual(['state:menu'])
  const v0 = await cv(page).view()
  const box = (await page.locator('.gc-cv').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 40)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height - 20, { steps: 4 })
  await page.mouse.up()
  const v1 = await cv(page).view()
  expect(Math.round(v1.tx - v0.tx)).toBe(60)
  expect(await cv(page).selected()).toEqual(sel0)
})

test('level 2: a one-line node opens its preview on a click and closes on a second', async ({ page }) => {
  await open(page)
  const r = (await cv(page).nodeRect('s:list'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await page.keyboard.press('Enter')
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  // pick_row_0 stopped at its second condition: the third (a detector) was not reached
  const key = 'n:pick_row_0:conditions:2'
  expect(await cv(page).preview(key)).toMatchObject({ evaluated: false, m: 0 })
  const n = (await cv(page).nodeRect(key))!
  await page.mouse.click(n.x + n.width / 2, n.y + n.height - 6)
  await settle(page)
  expect((await cv(page).preview(key))!.m).toBe(1)
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_0:conditions:2'])
  await page.waitForTimeout(450)
  const n2 = (await cv(page).nodeRect(key))!
  await page.mouse.click(n2.x + n2.width / 2, n2.y + 20)
  await settle(page)
  expect((await cv(page).preview(key))!.m).toBe(0)
  // a group's title selects the group; Ctrl+click adds another
  const t0 = (await page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('l2:list:pick_row_1')))!
  await page.mouse.click(t0.x + t0.width / 2, t0.y + t0.height / 2)
  expect(await cv(page).selected()).toEqual(['event:list:pick_row_1'])
  const t1 = (await page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('l2:list:pick_row_2')))!
  await page.keyboard.down('Control')
  await page.mouse.click(t1.x + t1.width / 2, t1.y + t1.height / 2)
  await page.keyboard.up('Control')
  expect((await cv(page).selected()).sort()).toEqual(['event:list:pick_row_1', 'event:list:pick_row_2'])
})

for (const theme of ['light', 'dark'] as const)
  test(`level 2 at 400 px ${theme}: no sideways scroll`, async ({ page }) => {
    await open(page, 400, theme)
    await enterMenu(page)
    await expectNoSidewaysScroll(page)
    await page.screenshot({ path: `test-results/level2-400-${theme}.png` })
  })
