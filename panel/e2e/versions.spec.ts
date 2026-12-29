import type { Page } from '@playwright/test'
import { BASE, expect, openPanel, test, token } from './helpers'

// Scenario `toy-versions` is this spec's own (e2e/fixture.py): draft 1 raises the `menu` identify
// bar to 0.9; draft 2 raises it to 0.95, gives `start` 3 s, adds an event `later` and makes
// `pick_row_1` (list) ask 60 of its row: a node with another node under it. The tests
// take drafts live and back, so `toy` is never touched; each puts back what it changed (the
// version numbers only grow), so the spec can run again on the same daemon.
// Every daemon call here grows slower with the number of versions (about 0.15 s per version on a
// read, measured), and each run of the spec adds four: the time allowed is generous.
test.describe.configure({ mode: 'serial', timeout: 90_000 })

const SCN = 'toy-versions'
const API = `${BASE}/api/scenarios/${SCN}`
const ONE = 'raise the menu identify bar to 0.9'
const TWO = 'raise the bar to 0.95, wait longer, add a later event and ask 60 of row 1'

interface Mark {
  ref: string
  mark: string
  now: boolean
  ghost: boolean
  ba: string[]
}
interface Hook {
  level(): string
  enterPoint(sid: string): [number, number] | null
  busy(): boolean
  selected(): string[]
  marks(): Mark[]
  doc(): { versions: { live: number } } | null
  nodeRect(key: string): { x: number; y: number; width: number; height: number } | null
  baRect(key: string): { x: number; y: number; width: number; height: number } | null
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  marks: () => p.evaluate(() => (window as unknown as W).__plm.canvas.marks()),
  live: () => p.evaluate(() => (window as unknown as W).__plm.canvas.doc()?.versions.live ?? null),
  nodeRect: (k: string) => p.evaluate((x) => (window as unknown as W).__plm.canvas.nodeRect(x), k),
  baRect: (k: string) => p.evaluate((x) => (window as unknown as W).__plm.canvas.baRect(x), k),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())

async function open(page: Page, width = 1200) {
  await openPanel(page, { width, theme: 'light', e2e: true, scenario: SCN })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.enterPoint('menu'))
  await settle(page)
}
const chip = (p: Page) => p.locator('[data-version-chip]')
const bar = (p: Page) => p.locator('.rvb')
const pos = (p: Page) => p.locator('.rvb [data-a="pos"]')
const draftRow = (p: Page, title: string) => p.locator('.vp-draft').filter({ has: p.locator('.vp-title', { hasText: title }) })

const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
const yaml = async (p: Page) => (await (await p.request.get(API, auth())).json()).yaml as string
const liveNow = async (p: Page) => (await (await p.request.get(`${BASE}/api/status`, auth())).json()).find((s: { id: string }) => s.id === SCN).live.live as number
/** the version the panel shows live: a rollback (the daemon appends one) shows as the one it repeats */
const shownNow = async (p: Page) => {
  const n = await liveNow(p)
  const vs = (await (await p.request.get(`${API}/versions`, auth())).json()) as { n: number; same_as?: number | null }[]
  return vs.find((v) => v.n === n)?.same_as ?? n
}
const drafts = async (p: Page) => (await (await p.request.get(`${API}/drafts`, auth())).json()) as { n: number; state: string }[]
const stateOf = async (p: Page, n: number) => (await drafts(p)).find((d) => d.n === n)?.state

/** Whatever a test left behind (it failed half way): the script live at its start, draft 1 waiting. */
async function putBack(p: Page, live: number, before: string) {
  if ((await yaml(p)) !== before) await p.request.post(`${API}/go-live`, { ...auth(), data: { ref: `v${live}` } })
  if ((await stateOf(p, 1)) !== 'pending') await p.request.post(`${API}/drafts/1/restore`, { ...auth(), data: {} })
}

async function startReview(page: Page, title: string) {
  if (!(await page.locator('.vp').isVisible())) await chip(page).click()
  const draft = draftRow(page, title)
  await expect(draft).toBeVisible()
  await draft.locator('[data-a="review"]').click()
  await expect(page.locator('.vp')).toBeHidden()
  await expect(bar(page)).toBeVisible()
}

test('the chip shows the drafts; review marks the change, F7 selects it, Esc puts everything back', async ({ page }) => {
  const live = await liveNow(page)
  await open(page)
  await expect(chip(page).locator('.vc-v')).toHaveText(`v${live}`)
  await expect(chip(page).locator('.vc-n')).toHaveText('2')
  // the list: the drafts, what each changes, then the versions
  await chip(page).click()
  await expect(draftRow(page, ONE).locator('.vp-places')).toHaveText('1 change: menu')
  // Tab stays inside the list, both ways (PrimeVue's focus trap in its popover)
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    expect(await page.evaluate(() => !!document.activeElement?.closest('.p-popover'))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('.vp')).toBeHidden()
  await expect(chip(page)).toBeFocused()

  // what to come back to: level 1, nothing selected, the inspector closed
  await page.locator('.tb-insp').click()
  await expect(page.locator('.work.closed')).toHaveCount(1)
  expect(await cv(page).selected()).toEqual([])

  await startReview(page, ONE)
  // entering marks the change and opens the inspector on the review
  await expect(pos(page)).toHaveText('1 change')
  await expect(page.locator('.work.closed')).toHaveCount(0)
  await expect.poll(() => cv(page).marks()).toEqual([{ ref: 'state:menu', mark: 'changed', now: false, ghost: false, ba: [] }])
  // the mark's label is a button: hovering it says what changes there, Enter goes to it
  const label = page.locator('.gc-rvm[data-ref="state:menu"]')
  await expect(label).toHaveText('Changed 1')
  await label.hover()
  await expect(page.locator('.plm-tip').filter({ hasText: 'Match bar: (none) → 0.9' })).toBeVisible()
  await label.focus()
  await page.keyboard.press('Enter')
  await expect(pos(page)).toHaveText('1/1')
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
  await expect(page.locator('.ic-card .ic-ba ins')).toHaveText('0.9')
  await expect(page.locator('.rvb-cell.on')).toHaveCount(1)
  await expect(page.locator('.rvb [data-a="go-live"]')).toHaveClass(/rvb-accent/)
  await expect.poll(() => cv(page).marks()).toEqual([{ ref: 'state:menu', mark: 'changed', now: true, ghost: false, ba: [] }])
  // the header is the change's: no Enter there while reviewing
  await expect(page.locator('button.ih-enter')).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(page.locator('.rvb-w.on')).toHaveCount(0)
  await settle(page)
  expect(await cv(page).level()).toBe('states')
  await expect.poll(() => cv(page).selected()).toEqual([])
  await expect(page.locator('.work.closed')).toHaveCount(1)
  await expect.poll(() => cv(page).marks()).toEqual([])
  await expect(page.locator('.gc-rvm')).toHaveCount(0)
})

test('a click on the progress goes to that change, between two cells too', async ({ page }) => {
  await open(page)
  await startReview(page, TWO)
  const cells = page.locator('.rvb-cell')
  const n = await cells.count()
  expect(n).toBeGreaterThan(2)
  await cells.nth(n - 1).click()
  await expect(pos(page)).toHaveText(`${n}/${n}`)
  await expect(page.locator('.rvb-cell.on')).toHaveCount(1)
  // just past the drawn cell, above its middle: still the second change's button
  const b = (await cells.nth(1).boundingBox())!
  expect(b.height).toBeGreaterThanOrEqual(24)
  await page.mouse.click(b.x + b.width - 1, b.y + 3)
  await expect(pos(page)).toHaveText(`2/${n}`)
  await expect(page.locator('.ih')).toBeVisible()
  // the keyboard goes on from there
  await page.keyboard.press('F7')
  await expect(pos(page)).toHaveText(`3/${n}`)
  await page.keyboard.press('Escape')
  await expect(page.locator('.rvb-w.on')).toHaveCount(0)
})

test('from inside a state, the change takes the canvas out to it and Esc brings the canvas back in', async ({ page }) => {
  await open(page)
  const [x, y] = (await cv(page).enterPoint('list'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  await startReview(page, ONE)
  await page.keyboard.press('F7')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
  await page.keyboard.press('Escape')
  await expect.poll(() => cv(page).level()).toBe('state:list')
  await settle(page)
  await expect.poll(() => cv(page).selected()).toEqual(['state:list'])
})

test('going live shows the toast; its withdraw puts the live script and the draft back', async ({ page }) => {
  const live = await liveNow(page)
  await open(page)
  const before = await yaml(page)
  expect(before).not.toContain('0.9')
  try {
    await goLiveAndWithdraw(page, live, before)
  } finally {
    await putBack(page, live, before)
  }
})

async function goLiveAndWithdraw(page: Page, live: number, before: string) {
  const shown = await shownNow(page)
  await startReview(page, ONE)
  await page.keyboard.press('F7')
  await page.locator('.rvb [data-a="go-live"]').click()
  // the review ends; the toast says what happened and can withdraw it
  await expect(page.locator('.rvb-w.on')).toHaveCount(0)
  const toast = page.locator('.p-toast-message').last()
  await expect(toast.locator('.toast-tx')).toHaveText(`v${live + 1} is going live`)
  // (the toast lasts a few seconds: withdraw first, look at the daemon after)
  await toast.getByRole('button', { name: 'Withdraw' }).click()
  // the version live before is live again: the chip and the toast name it (the daemon appends a
  // version repeating it, which the panel never shows)
  // (the daemon checks the waiting drafts against each new live version: an answer can take a while)
  await expect(toast.locator('.toast-tx')).toHaveText(`Withdrawn · v${shown} is live`, { timeout: 20_000 })
  await expect(chip(page).locator('.vc-v')).toHaveText(`v${shown}`)
  await expect.poll(() => yaml(page)).toBe(before)
  await expect.poll(() => stateOf(page, 1)).toBe('pending')
  await expect(chip(page).locator('.vc-n')).toHaveText('2')
  // the panel read the scenario again: what it draws is the version live now
  await expect.poll(() => cv(page).live(), { timeout: 20_000 }).toBe(live + 2)
}

test('after a go-live a draft on the same bar still reads whole, and level 2 draws its changes in place', async ({ page }) => {
  const live = await liveNow(page)
  const shown = await shownNow(page)
  await open(page)
  const before = await yaml(page)
  // draft 1 goes live from the list
  await chip(page).click()
  // after the spec before (a go-live withdrawn: the daemon appended a version repeating the old one),
  // draft 1 is made from an older version than live: it goes live on top of it, with no question
  await expect(draftRow(page, ONE).locator('.vp-places')).toHaveText('1 change: menu')
  await draftRow(page, ONE).locator('[data-a="go-live"]').click()
  await expect(page.locator('.p-toast-message .toast-tx').last()).toHaveText(`v${live + 1} is going live`)
  await expect.poll(() => cv(page).live(), { timeout: 20_000 }).toBe(live + 1)

  try {
    // draft 2 raises the same bar, so it conflicts now: it reads against the version it was made from
    await startReview(page, TWO)
    await expect(pos(page)).toHaveText('4 changes')
    await page.keyboard.press('F7')
    await expect(page.locator('.ic-card .ic-ba ins')).toHaveText('0.95')

    // the event change: level 2 of menu, before → after drawn in its group (its own change only)
    await page.keyboard.press('F7')
    await expect.poll(() => cv(page).level()).toBe('state:menu')
    await settle(page)
    await expect
      .poll(async () => (await cv(page).marks()).find((m) => m.ref === 'event:menu:start'))
      .toEqual({ ref: 'event:menu:start', mark: 'changed', now: true, ghost: false, ba: ['Wait for it (ms) 2000 → 3000'] })

    // the new event is not on level 2 yet: a dashed 新 ghost stands for it, with its own label
    const ghost = { ref: 'event:menu:later', mark: 'new', ghost: true, ba: [] }
    await expect.poll(async () => (await cv(page).marks()).find((m) => m.ghost)).toEqual({ ...ghost, now: false })
    await page.keyboard.press('F7')
    await expect(pos(page)).toHaveText('3/4')
    await expect.poll(async () => (await cv(page).marks()).find((m) => m.ghost)).toEqual({ ...ghost, now: true })
    const label = page.locator('.gc-rvm[data-ref="event:menu:later"]')
    await expect(label).toHaveText('New 1')
    await expect(label).toBeInViewport()

    // a node's change (a condition of pick_row_1 in list): drawn once, on the node, never on its
    // group too; its line has room of its own and stays clear of the node under it
    await page.keyboard.press('F7')
    await expect(pos(page)).toHaveText('4/4')
    await expect.poll(() => cv(page).level()).toBe('state:list')
    await settle(page)
    const node = 'node:list:pick_row_1:conditions:1'
    await expect.poll(async () => (await cv(page).marks()).filter((m) => m.ba.length)).toEqual([
      { ref: node, mark: 'changed', now: true, ghost: false, ba: ['Right 50 → 60'] },
    ])
    expect((await cv(page).marks()).some((m) => m.ref === 'event:list:pick_row_1')).toBe(false)
    for (const zoom of ['Zoom out', 'Zoom out', 'Zoom in', 'Zoom in', 'Zoom in']) {
      await page.getByRole('button', { name: zoom, exact: true }).click()
      await settle(page)
      const line = (await cv(page).baRect('n:pick_row_1:conditions:1'))!
      const under = (await cv(page).nodeRect('n:pick_row_1:conditions:2'))!
      const self = (await cv(page).nodeRect('n:pick_row_1:conditions:1'))!
      expect(line.y).toBeGreaterThanOrEqual(self.y + self.height - 0.5)
      expect(line.y + line.height).toBeLessThanOrEqual(under.y + 0.5)
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('.rvb-w.on')).toHaveCount(0)

    // a rollback: the version live before goes live again, and is the one shown live; the
    // version the daemon appends for it is not listed
    if (!(await page.locator('.vp').isVisible())) await chip(page).click()
    const row = page.locator('.vp-ver').filter({ has: page.locator('b', { hasText: new RegExp(`^v${shown}$`) }) })
    await row.locator('[data-a="roll-back"]').click()
    await expect(page.locator('.p-toast-message .toast-tx').last()).toHaveText(`v${shown} is going live`)
    await expect(chip(page).locator('.vc-v')).toHaveText(`v${shown}`)
    await expect(row.locator('.vp-tag')).toHaveText('Live')
    await expect(page.locator('.vp-ver b', { hasText: new RegExp(`^v${live + 2}$`) })).toHaveCount(0)
    await expect.poll(() => yaml(page)).toBe(before)
  } finally {
    // and draft 1 waits again (and whatever a failure left behind is put back)
    await putBack(page, live, before)
    await expect.poll(() => stateOf(page, 1)).toBe('pending')
  }
})

/** Draft 1 live (so the list has a row with 退回 and one with 上線中), then put back. */
async function withDraftLive(page: Page, fn: () => Promise<void>) {
  const live = await liveNow(page)
  const before = await yaml(page)
  try {
    if ((await stateOf(page, 1)) !== 'pending') await page.request.post(`${API}/drafts/1/restore`, { ...auth(), data: {} })
    const r = await page.request.post(`${API}/go-live`, { ...auth(), data: { ref: 'draft/1' } })
    expect(r.ok(), await r.text()).toBe(true)
    await fn()
  } finally {
    await putBack(page, live, before)
  }
}

test('the version rows line up: number, who and when, and one action slot for 退回 or 上線中', async ({ page }) => {
  await withDraftLive(page, async () => {
    await open(page)
    await chip(page).click()
    const rows = page.locator('.vp-ver')
    await expect.poll(() => rows.count()).toBeGreaterThan(1)
    // the list grows out of the chip: measure once it has settled
    await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'))
    const boxes = await rows.evaluateAll((els) =>
      els.map((r) => {
        const at = (sel: string) => {
          const b = r.querySelector(sel)!.getBoundingClientRect()
          return { x: b.x, right: b.right, w: b.width }
        }
        return { n: at('b'), when: at('.vp-vw'), slot: at('.vp-slot'), live: !!r.querySelector('.vp-tag') }
      }),
    )
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(0.5)
    for (const b of boxes) {
      near(b.n.x, boxes[0].n.x)
      near(b.when.right, boxes[0].when.right)
      near(b.slot.x, boxes[0].slot.x)
      near(b.slot.w, boxes[0].slot.w)
      expect(b.slot.w).toBeGreaterThanOrEqual(68)
    }
    expect(boxes.some((b) => b.live) && boxes.some((b) => !b.live)).toBe(true)
    // the button fills the slot
    const btn = (await rows.locator('[data-a="roll-back"]').first().boundingBox())!
    near(btn.x, boxes[0].slot.x)
    near(btn.width, boxes[0].slot.w)
  })
})

test('a version note cut short shows its whole text on hover and on keyboard focus', async ({ page }) => {
  await withDraftLive(page, async () => {
    await open(page)
    await chip(page).click()
    const note = page.locator('.vp-ver .vp-vn').filter({ hasText: 'raise the menu identify bar' }).first()
    await expect(note).toBeVisible()
    expect(await note.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
    // the pointer comes onto the note; the list may still settle under it as it reads again, so
    // the hand comes back on until the tip shows
    await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'))
    await expect(async () => {
      await page.mouse.move(0, 0)
      await note.hover()
      await expect(page.locator('[role="tooltip"]')).toContainText(ONE, { timeout: 1500 })
    }).toPass({ timeout: 10000 })
    await page.mouse.move(0, 0)
    await expect(page.locator('[role="tooltip"]')).toBeHidden()
    // keyboard focus (a key pressed first: focus that follows a key shows as keyboard focus)
    await page.keyboard.press('Shift')
    await note.focus()
    await expect(page.locator('[role="tooltip"]')).toContainText(ONE)
  })
})

// ---- the approved design's version list and review bar (written with the parity work; see the
// report: not run in that task)

test('a draft that conflicts with the live version says so and cannot go live', async ({ page }) => {
  const live = await liveNow(page)
  const before = await yaml(page)
  try {
    await open(page)
    // both drafts raise the same bar: once draft 2 is live, draft 1 does not go on top of it
    await chip(page).click()
    await expect(draftRow(page, TWO).locator('.vp-places')).toHaveText('2 changes: menu, list')
    await expect(page.locator('.vp-conflict')).toHaveCount(0)
    await draftRow(page, TWO).locator('[data-a="go-live"]').click()
    await expect.poll(() => stateOf(page, 2), { timeout: 20_000 }).not.toBe('pending')
    if (!(await page.locator('.vp').isVisible())) await chip(page).click()
    const one = draftRow(page, ONE)
    // the daemon reads the draft against the new live version first: 2 to 4 s, longer on a busy machine
    await expect(one.locator('.vp-conflict')).toBeVisible({ timeout: 20_000 })
    await expect(one.locator('[data-a="go-live"]')).toBeDisabled()
    await expect(one.locator('[data-a="reject"]')).toBeEnabled()
    // the daemon refuses it too, and nothing changed
    const now = await yaml(page)
    const r = await page.request.post(`${API}/go-live`, { ...auth(), data: { ref: 'draft/1' } })
    expect(r.status()).toBe(409)
    expect(await yaml(page)).toBe(now)
    // the review bar says so as well, and grows for it
    await one.locator('[data-a="review"]').click()
    await expect(page.locator('.rvb-conflict')).toBeInViewport()
    await expect(page.locator('.rvb [data-a="go-live"]')).toBeDisabled()
  } finally {
    await putBack(page, live, before)
    if ((await stateOf(page, 2)) !== 'pending') await page.request.post(`${API}/drafts/2/restore`, { ...auth(), data: {} })
  }
})

test('an unverified draft offers 驗證; pressing it shows it at work, then the check', async ({ page }) => {
  // the first read of draft 1's changes comes back as never verified
  let first = true
  await page.route(`**/api/scenarios/${SCN}/drafts/1/changes*`, async (route) => {
    const res = await route.fetch()
    const j = await res.json()
    if (first) j.verify = null
    first = false
    await route.fulfill({ response: res, json: j })
  })
  await open(page)
  await chip(page).click()
  const one = draftRow(page, ONE)
  const verify = one.locator('[data-a="verify"]')
  await expect(verify).toBeVisible()
  await verify.click()
  await expect(one.locator('[data-a="verifying"]')).toBeVisible()
  await expect(one.locator('[data-a="verifying"]')).toBeHidden({ timeout: 30_000 })
  await expect(verify).toHaveCount(0)
})

test('a reload brings the review back where it was', async ({ page }) => {
  await open(page)
  await startReview(page, ONE)
  await page.keyboard.press('F7')
  await expect(pos(page)).toHaveText('1/1')
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  // the daemon is shared: these reads wait while another test adds or deletes a scenario
  await expect(bar(page)).toBeVisible({ timeout: 15_000 })
  await expect(pos(page)).toHaveText('1/1')
  await page.keyboard.press('Escape')
  await expect(page.locator('.rvb-w.on')).toHaveCount(0)
})

test('what went live is on screen at once, though it has not run: a row above the runs, their versions in one column', async ({ page }) => {
  const live = await liveNow(page)
  await open(page)
  const name = page.locator('button.scn .scn-name')
  const wait = () => page.evaluate(() => {
    const d = (window as unknown as { __plm: { canvas: { doc(): { run: { id: string } | null; scenario: { states: { id: string; identify: { params: { threshold?: number } }[] }[] } } | null } } }).__plm.canvas.doc()
    return [d?.run?.id ?? null, d?.scenario.states.find((x) => x.id === 'menu')?.identify[0].params.threshold ?? null]
  })
  await expect(name).toHaveText(/^toy-versions #\d+$/)
  const was = await wait()
  const row = page.locator('.rpk [data-live]')
  await withDraftLive(page, async () => {
    await expect(name).toHaveText(SCN, { timeout: 20_000 })
    await expect.poll(wait).toEqual([null, 0.9])
    await page.locator('button.scn').click()
    await expect(row).toHaveText(`Not runv${live + 1}`)
    await expect(row).toHaveAttribute('aria-current', 'true')
    const old = page.locator(`.rpk [data-run="${was[0]}"]`)
    const [a, b] = await Promise.all([row, old].map(async (r) => (await r.locator('.rpk-v .rpk-mt').boundingBox())!))
    expect(a.x).toBeCloseTo(b.x, 1)
    expect(await page.locator('.rpk').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)

    // an older run is as it was then; the row leads back
    await old.click()
    await expect(name).toHaveText(/#\d+$/)
    await expect.poll(wait).toEqual(was)
    await page.locator('button.scn').click()
    await expect(row).not.toHaveAttribute('aria-current', 'true')
    await row.click()
    await expect(name).toHaveText(SCN)
    await expect.poll(wait).toEqual([null, 0.9])

    // and so after the page is opened again
    await page.reload()
    await expect(name).toHaveText(SCN)
  })
  // taken back: its own run again, and no row
  await expect(name).toHaveText(/#\d+$/, { timeout: 20_000 })
  await expect.poll(wait).toEqual(was)
  await page.locator('button.scn').click()
  await expect(page.locator('.rpk [data-run]').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})
