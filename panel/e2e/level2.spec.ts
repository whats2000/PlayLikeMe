import type { Page } from '@playwright/test'
import { BASE, expect, expectNoSidewaysScroll, openPanel, test } from './helpers'

interface Hook {
  view(): { s: number; tx: number; ty: number }
  level(): string
  groups(): { key: string; eid: string | null; title: string; folded: boolean }[]
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): { x: number; y: number; width: number; height: number; hidden?: boolean } | null
  groupTitle(key: string): { x: number; y: number; width: number; height: number; folded: boolean } | null
  preview(key: string): { m: number; evaluated: boolean; line: string; has: boolean } | null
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
  // the page reads the run again once its socket is up: done first, or it replaces what a test sets
  await page.waitForLoadState('networkidle')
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

test('clicking |→ on menu enters it: the breadcrumb reads toy › menu and a group named start exists', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  await expect(crumb(page)).toContainText('toy')
  await expect(crumb(page)).toContainText('›')
  await expect(crumb(page).locator('.bc-state')).toHaveText('menu')
  const groups = await cv(page).groups()
  expect(groups.map((g) => g.eid)).toContain('start')
  // the global event comes first (in the Any time section, listed before it), the state's own after
  expect(groups.map((g) => g.eid)).toEqual([null, 'close_popup', 'start'])
  expect(groups[0].key).toBe('l2:menu:@any')
  // the group that fired has a large preview on its evaluated detector; a group title names the verdict
  const start = groups.find((g) => g.eid === 'start')!
  expect(start.title).toMatch(/^2 · start · /)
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

test('Backspace on level 2 leaves it also with a node or a group selected', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  // a node selected (a click on it, so the canvas has focus)
  const r = (await cv(page).nodeRect('n:start:decide:0'))!
  await page.mouse.click(r.x + r.width / 2, r.y + 8)
  await settle(page)
  expect(await cv(page).selected()).not.toEqual([])
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  // a group selected
  await enterMenu(page)
  const t = (await page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('l2:menu:start')))
  expect(t).not.toBeNull()
  await page.mouse.click(t!.x + t!.width / 2, t!.y + t!.height / 2)
  await settle(page)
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

/** a reload whose state graph changed: a state `add` joined (a copy of the first), or `drop` left */
const reshape = (p: Page, o: { add?: string; drop?: string }) =>
  p.evaluate((o) => {
    const c = (window as unknown as { __plm: { canvas: { doc(): any; setDoc(d: unknown): void } } }).__plm.canvas
    const d = structuredClone(c.doc())
    if (o.add) d.scenario.states.push({ ...structuredClone(d.scenario.states[0]), id: o.add })
    if (o.drop) {
      d.scenario.states = d.scenario.states.filter((x: { id: string }) => x.id !== o.drop)
      d.scenario.edges = d.scenario.edges.filter((e: { from: string; to: string }) => e.from !== o.drop && e.to !== o.drop)
    }
    c.setDoc(d)
  }, o)

test('a new state graph while level 2 is open keeps the entered state open, on canvas and in the breadcrumb', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  await reshape(page, { add: 'added' })
  await settle(page)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await expect(crumb(page)).toContainText('menu')
  await expect.poll(async () => (await cv(page).groups()).length).toBeGreaterThan(0)
  // the way back still works, onto the new state graph
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await expect(crumb(page)).not.toContainText('menu')
  await expect.poll(async () => !!(await cv(page).nodeRect('s:added'))).toBe(true)
})

test('a new state graph without the entered state goes back to the state graph, breadcrumb too', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  await reshape(page, { drop: 'menu' })
  await settle(page)
  await expect.poll(() => cv(page).level()).toBe('states')
  await expect(crumb(page)).not.toContainText('menu')
})

/** click |→ on menu and wait until the enter is playing (level 2 is what the canvas is going to) */
async function enteringMenu(page: Page) {
  // the page reads the run again once its socket is up: done first, or it replaces what the test sets
  await page.waitForLoadState('networkidle')
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await page.waitForFunction(() => (window as unknown as W).__plm.canvas.busy() && (window as unknown as W).__plm.canvas.level() === 'state:menu')
}
/** every level-1 state the canvas shows is inside it (a camera left on level 2 would put them off it) */
async function statesOnScreen(page: Page): Promise<boolean> {
  const box = (await page.locator('.gc-cv').boundingBox())!
  for (const k of ['s:menu', 's:result']) {
    const r = await cv(page).nodeRect(k)
    if (!r || r.x < box.x - 1 || r.y < box.y - 1 || r.x + r.width > box.x + box.width + 1 || r.y + r.height > box.y + box.height + 1) return false
  }
  return true
}

test('a new state graph while a state is being entered keeps it entered when it is still there', async ({ page }) => {
  await open(page)
  await enteringMenu(page)
  await reshape(page, { add: 'added' })
  await settle(page)
  await page.waitForTimeout(200)
  await settle(page)
  expect(await cv(page).level()).toBe('state:menu')
  await expect(crumb(page)).toContainText('menu')
  expect((await cv(page).groups()).length).toBeGreaterThan(0)
  // the way back lands on the new state graph, all of it in view
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await expect(crumb(page)).not.toContainText('menu')
  expect(await cv(page).nodeRect('s:added')).not.toBeNull()
  expect(await statesOnScreen(page)).toBe(true)
})

test('a new state graph without the state being entered goes back to the state graph, its view its own', async ({ page }) => {
  await open(page)
  await enteringMenu(page)
  await reshape(page, { drop: 'menu' })
  await settle(page)
  await page.waitForTimeout(200)
  await settle(page)
  expect(await cv(page).level()).toBe('states')
  await expect(crumb(page)).not.toContainText('menu')
  // level 1 in its own view, not level 2's camera
  const box = (await page.locator('.gc-cv').boundingBox())!
  const r = (await cv(page).nodeRect('s:result'))!
  expect(r.x).toBeGreaterThanOrEqual(box.x - 1)
  expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width + 1)
  expect(r.y + r.height).toBeLessThanOrEqual(box.y + box.height + 1)
})

test('a state graph rebuilt under level 2 comes back laid out as a fresh build would', async ({ page }) => {
  // narrow: level 1 fits zoomed out, so its title bars are taller than level 2's
  await open(page, 700)
  type H = { pos(k: string): number[] | null; doc(): any; setDoc(d: unknown): void }
  const at = () =>
    page.evaluate(() => {
      const c = (window as unknown as { __plm: { canvas: H } }).__plm.canvas
      return ['s:menu', 's:result', 's:list'].map((k) => c.pos(k))
    })
  const th = () => page.evaluate(() => (window as unknown as { __plm: { canvas: { nodeRect(k: string): { height: number }; view(): { s: number } } } }).__plm.canvas.nodeRect('s:menu').height / (window as unknown as { __plm: { canvas: { view(): { s: number } } } }).__plm.canvas.view().s)
  const fresh = await at()
  const fh = await th()
  await enterMenu(page)
  // a new version whose state graph changed only where level 1 lays nothing out (an unknown-screen event)
  await page.evaluate(() => {
    const c = (window as unknown as { __plm: { canvas: H } }).__plm.canvas
    const d = structuredClone(c.doc())
    d.scenario.on_unknown.push({ ...structuredClone(d.scenario.states[0].events[0]), id: 'x' })
    c.setDoc(d)
  })
  await settle(page)
  expect(await cv(page).level()).toBe('state:menu')
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  expect(await th()).toBeCloseTo(fh, 1)
  const back = await at()
  back.forEach((p, i) => {
    expect(p![0]).toBeCloseTo(fresh[i]![0], 0)
    expect(p![1]).toBeCloseTo(fresh[i]![1], 0)
  })
})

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
  // which drafts exist (a new one would be an edit); their states are other tests' business
  const drafts = async () =>
    ((await (await page.request.get(`${BASE}/api/scenarios/toy/drafts`)).json()) as { n: number; reason: string }[]).map((d) => [d.n, d.reason])
  const before = await drafts()
  const r = (await cv(page).nodeRect('s:menu'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await page.keyboard.press('Delete')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  // only a note, nothing changed
  await expect(page.locator('.p-toast-message')).toContainText('view only')
  expect(await drafts()).toEqual(before)
  expect(await cv(page).selected()).toEqual(['state:menu'])
  for (const k of ['s:menu', 's:list', 's:result']) expect(await cv(page).nodeRect(k)).not.toBeNull()
})

for (const key of ['Delete', 'Backspace', 'Control+c', 'Control+x']) {
  test(`${key} alone with a state selected on level 1 says this version only views`, async ({ page }) => {
    await open(page)
    const r = (await cv(page).nodeRect('s:menu'))!
    await page.mouse.click(r.x + 40, r.y + 12)
    expect(await cv(page).selected()).toEqual(['state:menu'])
    await page.keyboard.press(key)
    await expect(page.locator('.p-toast-message')).toContainText('view only')
    // nothing else happened: still level 1, the state still selected
    expect(await cv(page).level()).toBe('states')
    expect(await cv(page).selected()).toEqual(['state:menu'])
  })
}

test('Delete and Ctrl+C with a node selected on level 2 say this version only views', async ({ page }) => {
  await open(page)
  await enterMenu(page)
  for (const key of ['Delete', 'Control+c']) {
    const r = (await cv(page).nodeRect('n:start:decide:0'))!
    if (!(await cv(page).selected()).length) await page.mouse.click(r.x + r.width / 2, r.y + 8)
    await settle(page)
    expect(await cv(page).selected()).not.toEqual([])
    await page.keyboard.press(key)
    await expect(page.locator('.p-toast-message'), key).toContainText('view only')
    expect(await cv(page).level()).toBe('state:menu')
    // the note says it once per 1.5 s: let it go before the next key
    await expect(page.locator('.p-toast-message')).toBeHidden({ timeout: 8000 })
    await page.waitForTimeout(1600)
  }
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
  await expect(page.locator('.p-toast-message')).toContainText('view only')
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

interface Frame {
  t: number
  s: number
  tx: number
  ty: number
  cv: number
  /** the picture of the level left: its opacity and scale, null while it is hidden */
  shot: number | null
  k: number | null
  x: number | null
  y: number | null
  level: string
}
/** Every frame for 450 ms (page time) from `act`: the live view, the canvas's opacity and the
 * picture's. The page's clock runs 4x slower meanwhile, so a loaded machine still shows enough
 * frames of a 200 ms change to see its shape; every time below is in page time. */
async function levelFrames(page: Page, act: () => Promise<void>): Promise<Frame[]> {
  await page.evaluate(() => {
    const p = performance as Performance & { realNow?: () => number }
    const real = (p.realNow ??= performance.now.bind(performance))
    const t0 = real()
    performance.now = () => t0 + (real() - t0) / 4
  })
  const rec = page.evaluate(
    () =>
      new Promise<Frame[]>((done) => {
        const c = (window as unknown as W).__plm.canvas
        const cvEl = document.querySelector('.gc-cv')!
        const shot = document.querySelector('.gc-shot')!
        const out: Frame[] = []
        const t0 = performance.now()
        const tick = () => {
          const v = c.view()
          const on = getComputedStyle(shot).display !== 'none'
          const m = on ? new DOMMatrixReadOnly(getComputedStyle(shot).transform) : null
          out.push({
            t: performance.now() - t0,
            s: v.s,
            tx: v.tx,
            ty: v.ty,
            cv: +getComputedStyle(cvEl).opacity,
            shot: on ? +getComputedStyle(shot).opacity : null,
            k: m ? m.a : null,
            x: m ? m.e : null,
            y: m ? m.f : null,
            level: c.level(),
          })
          if (performance.now() - t0 < 600) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
  await act()
  const all = await rec
  await page.evaluate(() => {
    const p = performance as Performance & { realNow?: () => number }
    if (p.realNow) performance.now = p.realNow
  })
  // from the first frame that changed to the first frame where everything is still again
  const same = (a: Frame, b: Frame) => a.s === b.s && a.tx === b.tx && a.cv === b.cv && a.shot === b.shot && a.k === b.k && a.level === b.level
  const i0 = all.findIndex((f, i) => i > 0 && !same(f, all[i - 1]))
  let i1 = all.length - 1
  while (i1 > i0 && same(all[i1], all[i1 - 1])) i1--
  return all.slice(i0, i1 + 1)
}
const moving = (a: Frame, b: Frame) => Math.abs(a.s / b.s - 1) > 1e-4 || Math.abs(a.tx - b.tx) > 0.05 || Math.abs(a.ty - b.ty) > 0.05

// The demo's level change is one camera move (the scale geometric, the anchor straight):
// entering, the picture of level 1 zooms into the node and level 2 then fades in where it stands;
// leaving, level 2 shrinks back into its node while level 1 fades in, the camera never pausing.
test('entering is one zoom into the node, then level 2 fades in place; leaving shrinks back in one move', async ({ page }) => {
  await open(page)
  const node = (await cv(page).nodeRect('s:list'))!
  const area = (await page.locator('.gc-cv').boundingBox())!
  const [x, y] = (await cv(page).enterPoint('list'))!
  const enter = await levelFrames(page, () => page.mouse.click(x, y))
  expect(enter.at(-1)!.level).toBe('state:list')
  expect(enter.at(-1)!.cv).toBe(1)
  // the demo's 300 ms (a frame or two either way)
  expect(enter.at(-1)!.t - enter[0].t).toBeGreaterThan(260)
  expect(enter.at(-1)!.t - enter[0].t).toBeLessThan(340)
  // the picture of level 1 grows with the camera from the first frame: no zoom that is not it
  const zoom = enter.filter((f) => f.cv === 0)
  expect(zoom.length).toBeGreaterThanOrEqual(3)
  for (const f of zoom) expect(f.shot).toBe(1)
  for (let i = 1; i < zoom.length; i++) expect(zoom[i].k!).toBeGreaterThanOrEqual(zoom[i - 1].k! - 1e-6)
  // it zooms into the node: at the end of the zoom the node covers most of the canvas
  const z = zoom.at(-1)!
  const nx = node.x - area.x
  const ny = node.y - area.y
  const left = z.x! + nx * z.k!
  const top = z.y! + ny * z.k!
  const w = node.width * z.k!
  const h = node.height * z.k!
  expect(Math.max(w / area.width, h / area.height)).toBeGreaterThan(0.75)
  expect(left).toBeLessThan(area.width / 2)
  expect(left + w).toBeGreaterThan(area.width / 2)
  expect(top).toBeLessThan(area.height / 2)
  expect(top + h).toBeGreaterThan(area.height / 2)
  // then level 2 fades in with the camera standing still
  const fade = enter.filter((f) => f.cv > 0 && f.cv < 1)
  expect(fade.length).toBeGreaterThanOrEqual(3)
  for (let i = 1; i < fade.length; i++) {
    expect(moving(fade[i], fade[i - 1])).toBe(false)
    expect(fade[i].cv).toBeGreaterThan(fade[i - 1].cv)
  }
  await settle(page)

  await page.locator('.gc-cv').focus()
  const leave = await levelFrames(page, () => page.keyboard.press('Backspace'))
  expect(leave.at(-1)!.level).toBe('states')
  expect(leave.at(-1)!.t - leave[0].t).toBeGreaterThan(260)
  expect(leave.at(-1)!.t - leave[0].t).toBeLessThan(340)
  // the camera moves on every frame of the change, zooming out, and the fade runs inside the move
  const live = leave.slice(0, -1)
  expect(live.length).toBeGreaterThanOrEqual(6)
  // (the last tenth of an ease-out moves by less than the threshold per frame)
  const span = live.at(-1)!.t - live[0].t
  for (let i = 1; i < live.length && live[i].t - live[0].t < 0.9 * span; i++) expect(moving(live[i], live[i - 1])).toBe(true)
  const scales = live.map((f) => (f.k ?? 1) * f.s)
  for (let i = 1; i < scales.length; i++) expect(scales[i]).toBeLessThanOrEqual(scales[i - 1] * 1.0001)
  await settle(page)
})

// The demo's breadcrumb: a quiet pill (2 px padding, 2 px gaps, 7 px corners, the side colour, a
// thin border, no shadow) of 28 px buttons with 8 px sides; the scenario in the normal text colour,
// the state bold, the step muted, the jump button spaced like the others.
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the level-2 breadcrumb has the demo's spacing and colours`, async ({ page }) => {
    await openPanel(page, { width: 1200, theme, e2e: true })
    await expect(page.locator('.work.ready')).toBeVisible()
    await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
    await settle(page)
    await enterMenu(page)
    const css = (sel: string) =>
      page.locator(sel).evaluate((e) => {
        const c = getComputedStyle(e)
        const r = e.getBoundingClientRect()
        const root = getComputedStyle(document.documentElement)
        const probe = document.createElement('i')
        document.body.append(probe)
        const col = (v: string) => ((probe.style.color = root.getPropertyValue(v)), getComputedStyle(probe).color)
        const vars = { fg: col('--fg'), muted: col('--muted'), side: col('--side') }
        probe.remove()
        return { h: r.height, pad: c.padding, gap: c.gap, radius: c.borderRadius, shadow: c.boxShadow, bg: c.backgroundColor, color: c.color, weight: c.fontWeight, size: c.fontSize, vars }
      })
    const bc = await css('.bc')
    expect(bc.pad).toBe('2px')
    expect(bc.gap).toBe('2px')
    expect(bc.radius).toBe('7px')
    expect(bc.shadow).toBe('none')
    expect(bc.bg).toBe(bc.vars.side)
    const up = await css('.bc-up')
    expect(up.h).toBe(28)
    expect(up.pad).toBe('0px 8px')
    expect(up.color).toBe(up.vars.fg)
    expect(up.weight).toBe('400')
    const st = await css('.bc-state')
    expect(st.h).toBe(28)
    expect(st.weight).toBe('600')
    expect(st.color).toBe(st.vars.fg)
    const jump = await css('.bc-jump')
    expect(jump.h).toBe(28)
    expect(jump.pad).toBe('0px 8px')
    expect(jump.size).toBe('13px')
    expect(jump.color).toBe(jump.vars.muted)
    // clicking the scenario still goes back up
    await page.locator('.bc-up').click()
    await expect.poll(() => cv(page).level()).toBe('states')
  })

// A long scenario and state name do not push the pill out of a narrow canvas: each name is cut
// with an ellipsis inside its button (a flex box would clip it mid-glyph into the padding).
test('long names in the breadcrumb end in an ellipsis and the pill stays inside the canvas', async ({ page }) => {
  await open(page, 400)
  const scen = 'a-very-long-toy-scenario-name-that-cannot-fit'
  const state = 'a-very-long-toy-state-name-that-cannot-fit-either'
  // the renamed doc still shows the toy's frames: ask the server for them under the old names
  const back = (u: string) => u.replaceAll(scen, 'toy').replaceAll(state, 'menu')
  await page.route(/\/(frames|api\/scenarios)\//, (r) => r.continue({ url: back(r.request().url()) }))
  const old = await page.evaluate(() => (window as unknown as { __plm: { canvas: { doc(): any } } }).__plm.canvas.doc().scenario.id)
  expect(old).toBe('toy')
  await page.evaluate(
    ([s, st]) => {
      const c = (window as unknown as { __plm: { canvas: { doc(): any; setDoc(d: unknown): void } } }).__plm.canvas
      const d = JSON.parse(JSON.stringify(c.doc()).replaceAll('"menu"', JSON.stringify(st)))
      d.scenario.id = s
      c.setDoc(d)
    },
    [scen, state],
  )
  await page.waitForFunction((k) => !!(window as unknown as W).__plm.canvas.nodeRect(k), `s:${state}`)
  await settle(page)
  const [x, y] = (await cv(page).enterPoint(state))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe(`state:${state}`)
  await settle(page)
  const cut = (sel: string, name: string) =>
    page.locator(sel).evaluate((b, n) => {
      // the innermost element holding the name is the one that must cut it
      let e = b as HTMLElement
      for (;;) {
        const inner = [...e.children].find((k) => k.textContent?.trim() === n) as HTMLElement | undefined
        if (!inner) break
        e = inner
      }
      const c = getComputedStyle(e)
      const br = b.getBoundingClientRect()
      const er = e.getBoundingClientRect()
      return {
        text: e.textContent?.trim(),
        over: e.scrollWidth > e.clientWidth,
        overflow: c.textOverflow,
        display: c.display,
        // the cut text stays inside the button's 8 px sides
        insideRight: er.right <= br.right - parseFloat(getComputedStyle(b).paddingRight) + 0.5,
      }
    }, name)
  for (const [sel, name] of [['.bc-up', scen], ['.bc-state', state]] as const) {
    const r = await cut(sel, name)
    expect(r.text).toBe(name)
    expect(r.over).toBe(true)
    expect(r.overflow).toBe('ellipsis')
    expect(r.display).not.toMatch(/flex|grid/)
    expect(r.insideRight).toBe(true)
  }
  const pill = await crumb(page).boundingBox()
  const pane = await page.locator('[data-region="canvas"]').boundingBox()
  expect(pill!.x).toBeGreaterThanOrEqual(pane!.x)
  expect(pill!.x + pill!.width).toBeLessThanOrEqual(pane!.x + pane!.width)
})

// B1: level-2 slots carry their type's colour (frame image blue, bool green, act purple), as the
// demo's typed connections do; every title starts with the quiet status dot.
const SLOT = {
  light: { image: [0x5b, 0x8b, 0xd0], bool: [0x3a, 0x9a, 0x6a], act: [0x8a, 0x5a, 0xb0], dot: [0xa3, 0xa3, 0xaa] },
  dark: { image: [0x6a, 0x9b, 0xd8], bool: [0x5a, 0xb8, 0x8a], act: [0xb0, 0x7a, 0xd0], dot: [0x6e, 0x76, 0x81] },
}
const px2 = (p: Page, pts: [number, number][]) =>
  p.evaluate((pts) => {
    const c = document.querySelector<HTMLCanvasElement>('canvas.gc-cv')!
    const b = c.getBoundingClientRect()
    const k = c.width / b.width
    const ctx = c.getContext('2d')!
    return pts.map(([x, y]) => Array.from(ctx.getImageData(Math.round((x - b.left) * k), Math.round((y - b.top) * k), 1, 1).data.slice(0, 3)))
  }, pts)
const near = (a: number[], b: number[], tol = 28) => a.every((v, i) => Math.abs(v - b[i]) <= tol)

for (const theme of ['light', 'dark'] as const)
  test(`${theme}: level-2 slots are coloured by type and every title has its status dot`, async ({ page }) => {
    await open(page, 1400, theme)
    await enterMenu(page)
    const s = (await cv(page).view()).s
    const th = (await page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('l2:menu:start')))!.height
    const C = SLOT[theme]
    const row = (r: { y: number }, i: number) => r.y + th + (i + 0.7) * 20 * s
    const frame = (await cv(page).nodeRect('n:start:frame:0'))!
    const det = (await cv(page).nodeRect('n:start:conditions:0'))!
    const dec = (await cv(page).nodeRect('n:start:decide:0'))!
    const [fo, di, dout, cin, dot] = await px2(page, [
      [frame.x + frame.width - 10 * s, row(frame, 0)],
      [dec.x + 10 * s, row(dec, 0)],
      [dec.x + dec.width - 10 * s, row(dec, 0)],
      [det.x + 10 * s, row(det, 0)],
      [dec.x + th / 2, dec.y + th / 2],
    ])
    expect(near(fo, C.image), `frame out ${fo}`).toBe(true)
    expect(near(cin, C.image), `detector in ${cin}`).toBe(true)
    expect(near(di, C.bool), `decide in ${di}`).toBe(true)
    expect(near(dout, C.act), `decide out ${dout}`).toBe(true)
    expect(near(dot, C.dot), `title dot ${dot}`).toBe(true)
  })

// B4: the empty canvas' menu, as the demo's: fold all and unfold all after fit, an icon on every
// view item, and the locked items marked aria-disabled for assistive tech.
test('right-click on empty canvas offers fold all and unfold all; locked items are aria-disabled', async ({ page }) => {
  await open(page, 1400)
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  const at = { x: box.x + 30, y: box.y + box.height - 40 }
  const menu = page.locator('.gc-menu')
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await expect(menu).toBeVisible()
  const items = menu.locator('[role=menuitem]')
  await expect(items).toHaveCount(8)
  await expect(menu.locator('[role=menuitem][aria-disabled=true]')).toHaveCount(3)
  // every item that acts shows its icon
  for (const it of await menu.locator('[role=menuitem]:not([aria-disabled=true])').all()) await expect(it.locator('svg.gm-icon')).toHaveCount(1)
  await menu.locator('.gm-item', { hasText: /^Fold all$/ }).click()
  await expect.poll(async () => (await cv(page).groups()).every((g) => g.folded)).toBe(true)
  await settle(page)
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await menu.locator('.gm-item', { hasText: /^Unfold all$/ }).click()
  await expect.poll(async () => (await cv(page).groups()).every((g) => !g.folded)).toBe(true)
  await settle(page)
  await page.mouse.click(at.x, at.y, { button: 'right' })
  await expect(menu).toBeVisible()
})

// B7: on level 2, Tab walks level 2's groups and nodes only, never the level-1 nodes behind it
// (the demo had that bug and fixed it).
test('Tab on level 2 walks its own groups and nodes, never the hidden level-1 nodes', async ({ page }) => {
  await open(page, 1400)
  // enter by keyboard: focus the canvas, Tab onto menu, Enter selects it, Enter enters
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  await page.mouse.click(box.x + 20, box.y + box.height - 20)
  const focused = () => page.evaluate(() => (window as unknown as { __plm: { canvas: { focused(): string | null } } }).__plm.canvas.focused())
  for (let i = 0; i < 6 && (await focused()) !== 's:menu'; i++) await page.keyboard.press('Tab')
  expect(await focused()).toBe('s:menu')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
  await expect(page.locator('canvas.gc-cv')).toBeFocused()
  const seen: string[] = []
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    const f = await focused()
    if (!f) break
    seen.push(f)
  }
  expect(seen.length).toBeGreaterThan(2)
  for (const k of seen) expect(k, k).toMatch(/^(n:|l2:)/)
  // then Shift+Tab walks back the same way
  await page.locator('canvas.gc-cv').focus()
  const back: string[] = []
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Shift+Tab')
    const f = await focused()
    if (!f) break
    back.push(f)
  }
  for (const k of back) expect(k, k).toMatch(/^(n:|l2:)/)
})

// C3: level 2's wires are level 1's wires: the same curve, slot to slot (the head's geometry is
// wireEnds.test's).
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: level-2 wires are level 1's curve`, async ({ page }) => {
    await open(page, 1400, theme)
    const [x, y] = (await cv(page).enterPoint('list'))!
    await page.mouse.click(x, y)
    await expect.poll(() => cv(page).level()).toBe('state:list')
    await settle(page)
    const box = (await page.locator('canvas.gc-cv').boundingBox())!
    const inside = (p: number[]) => p[0] > box.x + 10 && p[0] < box.x + box.width - 10 && p[1] > box.y + 10 && p[1] < box.y + box.height - 10
    type Wire = { a: string; b: string; p: [number, number]; q: [number, number] }
    const wires = await page.evaluate(() => (window as unknown as { __plm: { canvas: { wires2(): Wire[] } } }).__plm.canvas.wires2())
    const w = wires.find((w) => w.q[0] - w.p[0] > 40 && Math.abs(w.q[1] - w.p[1]) < 1 && inside(w.p) && inside(w.q))!
    expect(w, JSON.stringify(wires)).toBeTruthy()
    const s = (await cv(page).view()).s
    // the curve leaves and enters level with the same reach, so its middle is the middle of its ends
    const mx = (w.p[0] + w.q[0]) / 2
    const my = (w.p[1] + w.q[1]) / 2
    const [l, on, r, upFar] = await px2(page, [
      [mx - 1, my],
      [mx, my],
      [mx + 1, my],
      [mx, my - 12 * s],
    ])
    const differs = (a: number[], b: number[]) => a.some((v, i) => Math.abs(v - b[i]) > 30)
    // a thin line may straddle two device pixels: one of the three across it is on it
    expect([l, on, r].some((c) => differs(c, upFar)), `middle ${[l, on, r].join(' ')} vs tint ${upFar}`).toBe(true)
  })

// C4: a condition reading a value the state reads every step (perceive) shows it as an input named
// after it, in the result colour (the demo's result slots).
const RESULT = { light: [0xc0, 0x8a, 0x3a], dark: [0xc4, 0x9a, 0x5a] }
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: a condition reading an every-step value has a result input named after it`, async ({ page }) => {
    await open(page, 1400, theme)
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const c = (window as unknown as { __plm: { canvas: { doc(): any; setDoc(d: unknown): void } } }).__plm.canvas
      const d = structuredClone(c.doc())
      const st = d.scenario.states.find((s: { id: string }) => s.id === 'list')
      st.perceive = [{ node: 'core.read_glyphs', params: {}, template: null, as: 'hp', irreversible: false }]
      for (const e of st.events) e.conditions[1].params = { left: 'result.hp', op: '>=', right: 50 }
      c.setDoc(d)
    })
    await settle(page)
    const [x, y] = (await cv(page).enterPoint('list'))!
    await page.mouse.click(x, y)
    await expect.poll(() => cv(page).level()).toBe('state:list')
    await settle(page)
    const s = (await cv(page).view()).s
    const th = (await page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('l2:list:pick_row_1')))!.height
    const r = (await cv(page).nodeRect('n:pick_row_1:conditions:1'))!
    const [dot] = await px2(page, [[r.x + 10 * s, r.y + th + 0.7 * 20 * s]])
    expect(near(dot, RESULT[theme]), `input ${dot}`).toBe(true)
  })

// C2: each event group is headed by a full-width band, darker than its tint, reading
// "<n> · <event> · <status>"; the global events sit in one "Any time" section above, folded while
// none of them fired, and opened by its chevron (the choice is kept).
const lum = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: level-2 groups are headed by a band, and the global events sit in an Any time section`, async ({ page }) => {
    await open(page, 1400, theme)
    await enterMenu(page)
    const gs = await cv(page).groups()
    expect(gs.map((g) => g.key)).toEqual(['l2:menu:@any', 'l2:menu:close_popup', 'l2:menu:start'])
    expect(gs[0].title).toBe('Any time · none fired')
    expect(gs[0].folded).toBe(true)
    expect(gs[2].title).toBe('2 · start · fired')
    type T = { x: number; y: number; width: number; height: number; fullHeight: number; hidden?: boolean }
    const gt = (k: string) => page.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k) as Promise<T>
    const sec = await gt('l2:menu:@any')
    const start = await gt('l2:menu:start')
    expect((await gt('l2:menu:close_popup')).hidden).toBe(true)
    expect(sec.y + sec.fullHeight).toBeLessThan(start.y)
    // the band: darker than the tint under it in light, lighter in dark, all the way across
    const s = (await cv(page).view()).s
    const right = start.x + start.width
    const [bandL, bandR, body] = await px2(page, [
      [start.x + start.width * 0.6, start.y + start.height * 0.2],
      [right - 4 * s, start.y + start.height / 2],
      [right - 4 * s, start.y + start.height + 4 * s],
    ])
    for (const b of [bandL, bandR]) {
      const d = lum(b) - lum(body)
      if (theme === 'light') expect(d, `band ${b} vs tint ${body}`).toBeLessThan(-8)
      else expect(d, `band ${b} vs tint ${body}`).toBeGreaterThan(6)
    }
    // the chevron opens the section: its group shows under its bar, above the state's own
    await page.mouse.click(sec.x + 8, sec.y + sec.height / 2)
    await page.mouse.move(2, 2)
    await settle(page)
    const inner = await gt('l2:menu:close_popup')
    expect(inner.hidden).toBe(false)
    expect(inner.y).toBeGreaterThan(sec.y + sec.height - 1)
    expect(inner.y + inner.fullHeight).toBeLessThan((await gt('l2:menu:start')).y)
    // kept across a reload
    await page.reload()
    await expect(page.locator('.work.ready')).toBeVisible()
    await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
    await settle(page)
    await enterMenu(page)
    expect((await cv(page).groups())[0].folded).toBe(false)
  })

// Fix round 1 (board first): the header words "<n> · <event> · " are in the foreground colour (the
// board's); only the status word takes its colour.
type T1 = { x: number; y: number; width: number; height: number }
const startTitle = (page: Page) => page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('l2:menu:start')) as Promise<T1>
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: a group's header words are in the text colour`, async ({ page }) => {
    await open(page, 1400, theme)
    await enterMenu(page)
    const t = await startTitle(page)
    const s = (await cv(page).view()).s
    // "2 · start · ": its strongest pixel is the text colour, not the grey
    const xs = Array.from({ length: 40 }, (_, i) => t.x + (28 + i) * s)
    const row = await px2(page, xs.map((x) => [x, t.y + t.height / 2] as [number, number]))
    const l = row.map(lum)
    if (theme === 'light') expect(Math.min(...l), row.join(' ')).toBeLessThan(80)
    else expect(Math.max(...l), row.join(' ')).toBeGreaterThan(190)
  })

// Fix round 1 (board first): every group keeps the grey group tint and band, the one that fired too;
// only its status word is green (its node rings and wires already mark it).
const greenish = (c: number[]) => c[1] > c[0] + 25 && c[1] > c[2] + 8
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the fired group's band and tint are the grey of every group`, async ({ page }) => {
    await open(page, 1400, theme)
    await enterMenu(page)
    const t = await startTitle(page)
    const s = (await cv(page).view()).s
    const [band, tint] = await px2(page, [
      [t.x + t.width - 6 * s, t.y + t.height * 0.25],
      [t.x + t.width - 4 * s, t.y + t.height + 4 * s],
    ])
    expect(greenish(band), `band ${band}`).toBe(false)
    expect(greenish(tint), `tint ${tint}`).toBe(false)
  })

// Fit on level 2 (the owner's rule): a group picked from ☰ is what fit and `.` (nothing selected) frame,
// and ☰ marks it with ✓; with none picked they frame all of level 2. The current state's crumb drops
// the pick (the ✓ goes) and shows all of level 2.
test('level 2: fit shows all until a group is picked from ☰ (✓); then it frames that group; the state crumb drops the pick', async ({ page }) => {
  await open(page, 1200)
  await enterMenu(page)
  const jump = crumb(page).locator('.bc-jump')
  const items = page.locator('.bc-menu [role=menuitem]')
  const fitBtn = page.locator('.cc-fit')
  const ticks = async () => {
    await jump.click()
    await expect(items.first()).toBeVisible()
    const t = await page.locator('.bc-menu .bm-item').evaluateAll((els) =>
      els.map((e) => ({ text: e.textContent ?? '', on: e.classList.contains('on'), tick: getComputedStyle(e, '::after').content.includes('✓') })),
    )
    await page.keyboard.press('Escape')
    await expect(items.first()).toBeHidden()
    for (const x of t) expect(x.on, x.text).toBe(x.tick)
    return t
  }
  const near = (a: { s: number; tx: number; ty: number }, b: typeof a) => Math.abs(a.s - b.s) < 1e-3 && Math.abs(a.tx - b.tx) < 2 && Math.abs(a.ty - b.ty) < 2
  const box = (await page.locator('.gc-cv').boundingBox())!
  const pan = async () => {
    const v = await cv(page).view()
    await page.locator('.gc-cv').focus()
    await page.keyboard.down(' ')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 40)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height - 160, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up(' ')
    await settle(page)
    expect(near(await cv(page).view(), v)).toBe(false)
  }
  const dot = async () => {
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('.')
    await settle(page)
    await page.waitForTimeout(300)
  }
  const allOnScreen = async () => {
    for (const gr of await cv(page).groups()) {
      const r = (await page.evaluate((k) => (window as unknown as W).__plm.canvas.groupTitle(k), gr.key))!
      expect(r.x, gr.key).toBeGreaterThanOrEqual(box.x - 1)
      expect(r.y, gr.key).toBeGreaterThanOrEqual(box.y - 1)
      expect(r.x + r.width, gr.key).toBeLessThanOrEqual(box.x + box.width + 1)
      expect(r.y + r.height, gr.key).toBeLessThanOrEqual(box.y + box.height + 1)
    }
  }
  // nothing picked: no ✓ (the group that fired is not marked), and fit and `.` show all of level 2
  expect((await ticks()).some((x) => x.on)).toBe(false)
  await pan()
  await fitBtn.click()
  await settle(page)
  await page.waitForTimeout(300)
  const vAll = await cv(page).view()
  await allOnScreen()
  await pan()
  await dot()
  expect(near(await cv(page).view(), vAll)).toBe(true)
  // a group picked: it carries the ✓, and fit and `.` frame it
  await jump.click()
  const pick = (await items.allTextContents()).find((x) => x.includes('close_popup'))!
  await items.filter({ hasText: pick }).click()
  await settle(page)
  await page.waitForTimeout(400)
  await settle(page)
  const v1 = await cv(page).view()
  expect(near(v1, vAll)).toBe(false)
  const t = await ticks()
  expect(t.filter((x) => x.on).map((x) => x.text)).toEqual([pick])
  await pan()
  await dot()
  expect(near(await cv(page).view(), v1)).toBe(true)
  await pan()
  await fitBtn.click()
  await settle(page)
  await page.waitForTimeout(300)
  expect(near(await cv(page).view(), v1)).toBe(true)
  // the state's crumb drops the pick and shows all of level 2
  await crumb(page).locator('.bc-state').click()
  await settle(page)
  await page.waitForTimeout(300)
  // (the pick opened the Any time section, so all of level 2 is now taller than before)
  const vAll2 = await cv(page).view()
  expect(near(vAll2, v1)).toBe(false)
  await allOnScreen()
  expect((await ticks()).some((x) => x.on)).toBe(false)
  await pan()
  await dot()
  expect(near(await cv(page).view(), vAll2)).toBe(true)
})

// The demo's tooltips (panel.js crumb()): fit says what it will frame (level 2 with a group picked:
// the current event) and adds what a selection or a double-click does; the scenario crumb names
// the scenario on level 1 and goes up a level on level 2; the state crumb fits all.
test('fit and crumb tooltips say what they do on each level', async ({ page }) => {
  await open(page, 1200)
  // the tips on screen: the shared tip element stays in the page, hidden, once it has been used
  const tip = page.locator('.plm-tip:visible, .p-tooltip:visible')
  const hover = async (sel: string) => {
    await page.mouse.move(0, 0)
    await expect(tip).toHaveCount(0)
    await page.locator(sel).hover()
    await expect(tip.first()).toBeVisible()
    // a key is drawn as a chip after its words: read back as "words · key"
    return tip.first().evaluate((e) => [...e.childNodes].map((n) => (n.nodeName === 'KBD' ? `· ${n.textContent}` : n.textContent)).join('').trim())
  }
  let t = await hover('.cc-fit')
  expect(t).toContain('Fit everything · .')
  expect(t).toContain('With a selection, only the selection. Or double-click empty space')
  expect(await hover('.bc .bc-cur')).toContain('toy')
  await enterMenu(page)
  expect(await hover('.bc .bc-up')).toBe('Up a level · Backspace')
  expect(await hover('.bc .bc-state')).toBe('Fit everything · .')
  expect(await hover('.cc-fit')).toContain('Fit everything · .')
  await crumb(page).locator('.bc-jump').click()
  await page.locator('.bc-menu [role=menuitem]').filter({ hasText: 'close_popup' }).click()
  await settle(page)
  t = await hover('.cc-fit')
  expect(t).toContain('Fit the current event · .')
  expect(t).toContain('With a selection, only the selection')
})

// The demo's ☰ jump rings the group it brings into view (graph.js:565, 288): an accent ring that
// fades over 700 ms, so the eye finds it.
test('☰ rings the group it jumps to, and the ring fades away', async ({ page }) => {
  await open(page, 1200)
  await enterMenu(page)
  type F = { __plm: { canvas: { groupFlash(): { key: string; k: number } | null } } }
  const ring = () => page.evaluate(() => (window as unknown as F).__plm.canvas.groupFlash())
  expect(await ring()).toBeNull()
  await crumb(page).locator('.bc-jump').click()
  await page.locator('.bc-menu [role=menuitem]').filter({ hasText: 'start' }).click()
  await expect.poll(async () => (await ring())?.key).toBe('l2:menu:start')
  await expect.poll(async () => (await ring())?.k ?? 0).toBeGreaterThan(0)
  await expect.poll(ring, { timeout: 3000 }).toBeNull()
})

// The demo's previews follow the selection (graph.js:292-296): click node A, its preview opens;
// click node B, B opens and A folds back; Ctrl+A opens them all.
test('level 2: previews follow the selection', async ({ page }) => {
  await open(page, 1400)
  // list, whose rows hold detectors the step never reached (menu's every preview already ran)
  const [ex, ey] = (await cv(page).enterPoint('list'))!
  await page.mouse.click(ex, ey)
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  type K = { __plm: { canvas: { nodeKeys(): string[] } } }
  const keys = await page.evaluate(() => (window as unknown as K).__plm.canvas.nodeKeys())
  const box = (await page.locator('.gc-cv').boundingBox())!
  const closed: string[] = []
  for (const k of keys) {
    const p = await cv(page).preview(k)
    const r = await cv(page).nodeRect(k)
    // a closed preview that a selection can open (an Expect or a Decide has none: it stays a line),
    // whose title is on the canvas to be clicked
    const onCanvas = r && r.y > box.y + 40 && r.y + 20 < box.y + box.height && r.x > box.x && r.x + r.width < box.x + box.width
    if (p && p.has && !p.evaluated && p.m === 0 && r && !r.hidden && onCanvas) closed.push(k)
  }
  expect(closed.length).toBeGreaterThan(1)
  const [a, b] = closed
  const click = async (k: string) => {
    const r = (await cv(page).nodeRect(k))!
    await page.mouse.click(r.x + r.width / 2, r.y + 8)
    await settle(page)
  }
  await click(a)
  await expect.poll(async () => (await cv(page).preview(a))!.m).toBe(1)
  await click(b)
  await expect.poll(async () => (await cv(page).preview(b))!.m).toBe(1)
  await expect.poll(async () => (await cv(page).preview(a))!.m).toBe(0)
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Control+a')
  await expect.poll(async () => (await cv(page).preview(a))!.m).toBe(1)
})
