import type { Page } from '@playwright/test'
import { BASE, expect, openPanel, test, token } from './helpers'

// Scenario `toy-marks` is this spec's own (e2e/fixture.py): `go` has three marks (a handoff's, and two
// from a draft sent back: one should-match, one look-alike) and one archived; `start` has one; `ok`
// none. The tests change them in order, on one engine.
test.describe.configure({ mode: 'serial', timeout: 60_000 })

const SCN = 'toy-marks'
const API = `${BASE}/api/scenarios/${SCN}`
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
interface M { id: string; label: string; archived: boolean; from: { kind: string }; frame: string }
const marks = async (p: Page, t = 'go') => (await (await p.request.get(`${API}/marks/${t}`, auth())).json()) as M[]

type W = { __plm: { canvas: { level(): string; nodeRect(k: string): { x: number; y: number; width: number; height: number } | null; busy(): boolean; enterPoint(s: string): [number, number] | null } } }
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const insp = (p: Page) => p.locator('[data-region="inspector"]')
const tm = (p: Page) => insp(p).locator('.tm')
const toast = (p: Page, text: string) => p.locator('.p-toast-message').filter({ hasText: text })

async function open(page: Page, width = 1200) {
  await openPanel(page, { width, theme: 'light', e2e: true, scenario: SCN })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}
async function enter(page: Page, state: string) {
  const [x, y] = (await page.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), state))!
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe(`state:${state}`)
  await settle(page)
}
async function node(page: Page, key: string) {
  const n = (await page.evaluate((k) => (window as unknown as W).__plm.canvas.nodeRect(k), key))!
  await page.mouse.click(n.x + n.width / 2, n.y + 12)
  await settle(page)
  await expect(tm(page)).toBeVisible()
}

test('the marks of go show under the parameters, the same in every node on go', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  await node(page, 'n:pick_row_0:conditions:2')
  await expect(tm(page).locator('.sec')).toHaveText('Marks · go 3')
  await expect(tm(page).locator('.tm-list .tm-row')).toHaveCount(3)
  await expect(tm(page).locator('.tm-list .tm-from')).toHaveText([/^Handoff · /, /^Sent back · draft 1 · /, /^Sent back · draft 1 · /])
  await expect(tm(page).locator('.tm-list .tm-lab')).toHaveText(['Should match', 'Should match', 'Look-alike'])
  await expect(tm(page).locator('[data-a="marks-archived"]')).toHaveText('Archived 1')
  // the live version finds both go buttons and passes over the ok button
  await expect(tm(page).locator('.tm-list .tm-score[data-holds="true"]')).toHaveCount(3)
  await node(page, 'n:pick_row_1:conditions:2')
  await expect(tm(page).locator('.sec')).toHaveText('Marks · go 3')
})

test('a row shows its own frame and box in the viewer; again or Esc goes back', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  await node(page, 'n:pick_row_0:conditions:2')
  const img = insp(page).locator('.fv > .fv-stage img')
  const before = await img.getAttribute('src')
  const first = tm(page).locator('.tm-list .tm-row').first()
  await first.click()
  await expect(img).toHaveAttribute('src', new RegExp(`/frames/mark/${SCN}/go/[0-9a-f]{16}`))
  await expect(insp(page).locator('.fv-note')).toHaveText("Mark's frame")
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await first.click()
  await expect(img).toHaveAttribute('src', before!)
  await first.click()
  await expect(insp(page).locator('.fv-note')).toHaveText("Mark's frame")
  await page.keyboard.press('Escape')
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await expect(img).toHaveAttribute('src', before!)
})

test('relabel takes effect at once and is kept', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  await node(page, 'n:pick_row_0:conditions:2')
  const id = (await marks(page))[0]!.id
  await tm(page).locator(`[data-a="label-${id}"]`).click()
  await page.locator('.tm-menu .jm-item', { hasText: 'Look-alike' }).click()
  await expect(tm(page).locator(`[data-a="label-${id}"]`)).toHaveText('Look-alike')
  await expect.poll(async () => (await marks(page))[0]!.label).toBe('look_alike')
  // a look-alike the live version finds: the dot asks for attention
  await expect(tm(page).locator(`[data-mark-id="${id}"] .tm-score`)).toHaveAttribute('data-holds', 'false')
  await tm(page).locator(`[data-a="label-${id}"]`).click()
  await page.locator('.tm-menu .jm-item', { hasText: 'Should match' }).click()
  await expect.poll(async () => (await marks(page))[0]!.label).toBe('should_match')
})

test('archive folds the row away with a toast that undoes it; take back from the archive', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  await node(page, 'n:pick_row_0:conditions:2')
  const id = (await marks(page))[1]!.id
  await tm(page).locator(`[data-a="archive-${id}"]`).click()
  await expect(tm(page).locator('.tm-list .tm-row')).toHaveCount(2)
  await expect(tm(page).locator('[data-a="marks-archived"]')).toHaveText('Archived 2')
  await expect.poll(async () => (await marks(page)).find((m) => m.id === id)!.archived).toBe(true)
  await toast(page, 'Mark archived').getByRole('button', { name: 'Undo' }).click()
  await expect(tm(page).locator('.tm-list .tm-row')).toHaveCount(3)
  await expect.poll(async () => (await marks(page)).find((m) => m.id === id)!.archived).toBe(false)

  const old = (await marks(page)).find((m) => m.archived)!.id
  await tm(page).locator('[data-a="marks-archived"]').click()
  await tm(page).locator(`[data-a="restore-${old}"]`).click()
  await expect(tm(page).locator('.tm-list .tm-row')).toHaveCount(4)
  await expect(tm(page).locator('.sec')).toHaveText('Marks · go 4')
  await expect.poll(async () => (await marks(page)).filter((m) => m.archived).length).toBe(0)
})

test('delete from the archive: undo keeps it; let the toast go and it is gone for good', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  await node(page, 'n:pick_row_0:conditions:2')
  const id = (await marks(page)).at(-1)!.id
  await tm(page).locator(`[data-a="archive-${id}"]`).click()
  await tm(page).locator('[data-a="marks-archived"]').click()
  await tm(page).locator(`[data-a="delete-${id}"]`).click()
  await expect(tm(page).locator(`[data-mark-id="${id}"]`)).toHaveCount(0)
  await toast(page, 'Mark deleted').getByRole('button', { name: 'Undo' }).click()
  await expect(tm(page).locator(`[data-mark-id="${id}"]`)).toHaveCount(1)
  await page.waitForTimeout(6600)
  expect((await marks(page)).map((m) => m.id)).toContain(id)

  await tm(page).locator(`[data-a="delete-${id}"]`).click()
  await expect(toast(page, 'Mark deleted')).toHaveCount(1)
  expect((await marks(page)).map((m) => m.id)).toContain(id)   // not yet: the toast is still there
  await expect(toast(page, 'Mark deleted')).toHaveCount(0, { timeout: 10_000 })
  await expect.poll(async () => (await marks(page)).map((m) => m.id)).not.toContain(id)
  // the archived group folds away with its last row
  await expect(tm(page).locator('.tm-ag')).not.toHaveClass(/\bon\b/)
})

test('a node on a template with no marks says how they come', async ({ page }) => {
  await open(page)
  await enter(page, 'result')
  await node(page, 'n:ok:conditions:0')
  await expect(tm(page).locator('.sec')).toHaveText('Marks · ok 0')
  await expect(tm(page).locator('.tm-empty')).toHaveClass(/\bon\b/)
  await expect(tm(page).locator('.tm-empty')).toContainText('Point at a place when you write to the agent, and it keeps what is useful here')
})

test('an archived box marked again comes back into the open list with its new label and source', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  await node(page, 'n:pick_row_0:conditions:2')
  const m = (await marks(page))[0]! as M & { box: number[] }
  await tm(page).locator(`[data-a="archive-${m.id}"]`).click()
  await expect(tm(page).locator(`.tm-list [data-mark-id="${m.id}"]`)).toHaveCount(0)
  await expect.poll(async () => (await marks(page)).find((x) => x.id === m.id)!.archived).toBe(true)
  // the same box marked again (here as a handoff to the agent would), while the list is open
  const r = await page.request.post(`${BASE}/api/handoffs`, {
    ...auth(), data: { note: 'again', scenario: SCN, marks: [{ frame: m.frame, box: m.box, label: 'look_alike', template: 'go' }] },
  })
  expect(r.ok()).toBe(true)
  const row = tm(page).locator(`.tm-list [data-mark-id="${m.id}"]`)
  await expect(row).toHaveCount(1)
  await expect(row.locator('.tm-lab')).toHaveText('Look-alike')
  await expect(row.locator('.tm-from')).toHaveText(/^Handoff · /)
  const after = await marks(page)
  expect(after.filter((x) => x.id === m.id)).toHaveLength(1)
  expect(after.find((x) => x.id === m.id)).toMatchObject({ archived: false, label: 'look_alike', from: { kind: 'handoff' } })
})

test("a state's recognition conditions show their template's marks: one that comes out wrong opens by itself, shows its frame, and is archived there", async ({ page }) => {
  // the list's screen marked as the menu's own picture: wrong, and on a template no event uses
  const from = (await marks(page))[0]!
  const r = await page.request.post(`${BASE}/api/handoffs`, {
    ...auth(), data: { note: 'wrong', scenario: SCN, marks: [{ frame: from.frame, box: [10, 10, 100, 60], label: 'should_match', template: 'menu_marker' }] },
  })
  expect(r.ok()).toBe(true)
  await open(page)
  const n = (await page.evaluate(() => (window as unknown as W).__plm.canvas.nodeRect('s:menu')))!
  await page.mouse.click(n.x + n.width / 2, n.y + 12)
  const idm = insp(page).locator('.idm')
  const head = idm.locator('[data-a="identify-0"]')
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(head.locator('.ru-name')).toHaveText('match · menu_marker')
  await expect(head.locator('.ru-verdict')).toHaveText('1 mark')
  await expect(head.locator('.dot')).toHaveClass(/idm-bad/)
  // the names line up with the rules' above
  const left = async (s: string) => (await insp(page).locator(s).first().boundingBox())!.x
  expect(Math.abs((await left('.idm .ru-name')) - (await left('.rules .ru-name')))).toBeLessThan(1)

  await idm.locator('.tm-row .tm-pic').click()
  await expect(insp(page).locator('.fv-note')).toHaveText("Mark's frame")
  await expect(insp(page).locator('.fv > .fv-stage img')).toHaveAttribute('src', new RegExp(`/frames/mark/${SCN}/menu_marker/`))
  await page.keyboard.press('Escape')
  await expect(insp(page).locator('.fv > .fv-stage img')).not.toHaveAttribute('src', /frames\/mark/)

  await idm.locator('[data-a^="archive-"]').click()
  await expect(head.locator('.ru-verdict')).toHaveText('0 marks')
  await expect(head.locator('.dot')).not.toHaveClass(/idm-bad/)
  await expect.poll(async () => (await marks(page, 'menu_marker'))[0]!.archived).toBe(true)
  await toast(page, 'Mark archived').getByRole('button', { name: 'Undo' }).click()
  await expect(head.locator('.dot')).toHaveClass(/idm-bad/)
  // folds and unfolds
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  // the click folds it with motion
  await expect.poll(async () => (await idm.locator('.rbw').boundingBox())!.height).toBeLessThan(1)
})
