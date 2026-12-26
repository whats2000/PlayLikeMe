import type { Page } from '@playwright/test'
import { insp, open as openKit, slider, stepTo, title } from './checklist-kit'
import { BASE, expect, expectNoSidewaysScroll, test, token } from './helpers'
import { expectText, fieldIn, textOf } from './field'

// The agent composer and 「這張其實是…」 (plm2-agent, plm2-judge), in the ticket's wording (zh-TW).
// A handoff is only recorded by the e2e daemon. Each test that sends one finds it by its own
// words and takes it back, so the queue other specs might read holds nothing of this spec's live.
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
interface Handoff {
  id: number
  note: string
  state: string
  prompt: string | null
  scenario: string | null
  shot: boolean
  pics: number[]
}
const handoffs = async (p: Page) => (await (await p.request.get(`${BASE}/api/handoffs`, auth())).json()) as Handoff[]
const mine = async (p: Page, words: string) => (await handoffs(p)).filter((h) => h.note === words)

async function open(page: Page, width = 1200, theme: 'light' | 'dark' = 'light') {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  // the kit's open waits for the canvas to be drawn and settled
  await openKit(page, width, theme, { run: 'toy-0001' })
}
const icon = (p: Page) => p.locator('[data-agent]')
const box = (p: Page) => p.locator('.ag')
/** the box has finished growing out of the icon: shown, at its full size, and nothing left moving (a
 * transition the Transition cuts off as its last frame lands counts as over, not as a failure) */
const grown = (p: Page) =>
  expect
    .poll(() => box(p).evaluate((e) => getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).transform === 'none' && e.getAnimations().length === 0))
    .toBe(true)

/** after a shortcut: hovering @圖片1 shows its picture (not 「沒有預覽」), and 預覽 shows its thumbnail */
/** an incident's mark: its card and its 預覽 thumbnail show the head and the tail of its span (both
 * pictures loaded), an ellipsis between them with the steps it stands for */
async function expectSpan(page: Page, gap: string): Promise<void> {
  await box(page).locator('.ag-chip[data-n="1"]').first().hover()
  const card = page.locator('.ag-card [data-span]')
  await expect(card).toBeVisible()
  const pics = card.locator('[data-end] img')
  await expect(pics).toHaveCount(2)
  for (const i of [0, 1]) await expect.poll(() => pics.nth(i).evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0)
  await expect(card.locator('[data-mid]')).toHaveText(`…${gap}`)
  await expect(card.locator('[data-end="head"] figcaption')).toHaveText('最後認得')
  await expect(card.locator('[data-end="tail"] figcaption')).toHaveText('卡住')
  await page.mouse.move(0, 0)
  await box(page).getByRole('button', { name: '預覽' }).click()
  await expect(box(page).locator('.pv-imgs [data-span] [data-end] img')).toHaveCount(2)
  await expect(box(page).locator('.pv-none')).toHaveCount(0)
}

async function expectPicture(page: Page): Promise<void> {
  await box(page).locator('.ag-chip[data-n="1"]').first().hover()
  const peek = page.locator('.ag-card img')
  await expect(peek).toBeVisible()
  await expect.poll(() => peek.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0)
  await expect(page.locator('.ag-card-none')).toHaveCount(0)
  await page.mouse.move(0, 0)
  await box(page).getByRole('button', { name: '預覽' }).click()
  const thumb = box(page).locator('.pv-imgs img')
  await expect(thumb).toHaveCount(1)
  await expect.poll(() => thumb.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0)
  await expect(box(page).locator('.pv-none')).toHaveCount(0)
}

/** the words of the handoffs this test sent: only those are ever taken back by the clean-up */
let sent: string[] = []
test.beforeEach(() => {
  sent = []
})
test.afterEach(async ({ page }, info) => {
  // whatever a failed test of this file left in the queue is taken back, and nothing of another's
  if (info.status === info.expectedStatus) return
  for (const h of await handoffs(page)) if (sent.includes(h.note) && h.state !== 'withdrawn')
    await page.request.post(`${BASE}/api/handoffs/${h.id}/withdraw`, auth())
})

test('compose, preview, send, and 復原 takes it back', async ({ page }) => {
  const words = `e2e agent ${Date.now()}`
  sent.push(words)
  await open(page)
  await icon(page).click()
  await expect(fieldIn(box(page))).toBeFocused()
  await page.keyboard.type(words)
  // 1. 預覽 is the text the agent receives
  await box(page).getByRole('button', { name: '預覽' }).click()
  const pre = box(page).locator('pre')
  await expect(pre).toContainText('toy')
  await expect(pre).toContainText('#')
  await expect(pre).toContainText(`<author_request>\n${words}\n</author_request>`)
  // no picture of the whole panel is listed, and none is taken
  await expect(pre).not.toContainText('螢幕截圖')
  await expect(box(page).locator('.pv-imgs')).toHaveCount(0)
  await expect(pre.locator('.xt').first()).toHaveText('<handoff')
  const shown = await pre.textContent()
  // 2. sent: the daemon lists it once, with that exact text
  await page.keyboard.press('Control+Enter')
  await expect(box(page)).toHaveCount(0)
  const toast = page.locator('.p-toast-message').last()
  await expect(toast).toContainText('已交給 Agent')
  await expect.poll(async () => (await mine(page, words)).length).toBe(1)
  const [h] = await mine(page, words)
  expect(h.prompt).toBe(shown)
  expect(h.scenario).toBe('toy')
  // nothing marked: no pictures went with it, and no screenshot
  expect(h.shot).toBe(false)
  expect(h.pics).toEqual([])
  expect(h.state).not.toBe('withdrawn')
  // 3. 復原: withdrawn, and the composer opens again with the words
  await toast.getByRole('button', { name: '復原' }).click()
  await expect.poll(async () => (await mine(page, words))[0]?.state).toBe('withdrawn')
  await expectText(fieldIn(box(page)), words)
})

test('the header row: where you are, and × the same as the inspector\'s; Esc and × keep the words', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await page.keyboard.type('kept')
  await grown(page)
  const x = box(page).locator('[data-a="close"]')
  const bx = (await x.boundingBox())!
  const bb = (await box(page).boundingBox())!
  expect(Math.round(bx.width)).toBe(28)
  expect(Math.round(bx.height)).toBe(28)
  // 4 px from the edge, as the inspector's × (the box's 1 px border, its 8 px padding pulled in 4)
  expect(Math.round(bb.x + bb.width - (bx.x + bx.width))).toBe(5)
  const ix = (await page.locator('button.ih-close').boundingBox())!
  expect(Math.round(ix.width)).toBe(28)
  await expect(box(page).locator('.ag-where')).toContainText('#')
  await page.keyboard.press('Escape')
  await expect(box(page)).toHaveCount(0)
  await expect(icon(page)).toBeFocused()
  await icon(page).click()
  await expectText(fieldIn(box(page)), 'kept')
  await x.click()
  await expect(box(page)).toHaveCount(0)
  // a click outside leaves it open while it holds words; empty, a click outside folds it
  await icon(page).click()
  await page.locator('[data-region="canvas"]').click({ position: { x: 20, y: 200 } })
  await expect(box(page)).toBeVisible()
  await fieldIn(box(page)).fill('')
  await page.locator('[data-region="canvas"]').click({ position: { x: 20, y: 200 } })
  await expect(box(page)).toHaveCount(0)
})

test('opening the composer closes the versions list', async ({ page }) => {
  await open(page)
  await page.locator('[data-version-chip]').click()
  await expect(page.locator('.vp')).toBeVisible()
  await icon(page).click()
  await expect(page.locator('.vp')).toHaveCount(0)
  await expect(box(page)).toBeVisible()
})

test('the wheel scrolls the preview: nothing of the inbox lies over the words', async ({ page }) => {
  await open(page, 1200, 'light')
  await page.setViewportSize({ width: 1200, height: 600 })
  await icon(page).click()
  await grown(page)
  await page.locator('.ag [data-a="preview"]').click()
  const pv = page.locator('.ag .pv-box')
  const more = () => pv.evaluate((el) => el.scrollHeight - el.clientHeight)
  await expect.poll(more).toBeGreaterThan(40)
  await page.waitForTimeout(400)   // unfolded, and the box in its place
  await pv.locator('pre').hover({ position: { x: 40, y: 30 } })
  await page.mouse.wheel(0, 200)
  await expect.poll(() => pv.evaluate((el) => el.scrollTop)).toBeGreaterThan(30)
  // and the inbox, which shares the place, still takes its own
  await page.locator('.ag [data-a="inbox"]').click()
  await expect(page.locator('.ag .ib-list')).toBeVisible()
  await page.locator('.ag .ib-list').hover()
})

test('at 400 px the preview wraps without splitting a number and nothing scrolls sideways', async ({ page }) => {
  await open(page, 400, 'dark')
  await icon(page).click()
  await page.keyboard.type('a long sentence 1234567 that wraps 0.98 / 0.85')
  await grown(page)
  await box(page).getByRole('button', { name: '預覽' }).click()
  const split = await box(page)
    .locator('pre .nb')
    .evaluateAll((els) => els.filter((e) => e.getClientRects().length > 1).map((e) => e.textContent))
  expect(split).toEqual([])
  const bb = (await box(page).boundingBox())!
  expect(bb.x).toBeGreaterThanOrEqual(0)
  expect(bb.x + bb.width).toBeLessThanOrEqual(400)
  await expectNoSidewaysScroll(page)
})

test('這張其實是…: a pick marks the step\'s frame as ① and types one line after it; the agent gets nothing else', async ({ page }) => {
  await open(page)
  await stepTo(page, 1)
  const pick = page.locator('.ih button.jm-pick')
  await pick.click()
  const items = page.locator('.jm [role="menuitem"]')
  await expect(items.filter({ hasText: '已認成' })).toHaveAttribute('aria-disabled', 'true')
  await items.filter({ hasText: '過場（正常）' }).click()
  // the composer opens as if the author had made the mark and typed the line: ① first, the words after,
  // the keyboard in the field
  const ta = fieldIn(box(page))
  await expect(ta).toBeFocused()
  expect(await textOf(ta)).toBe('@圖片1 第 #1 步這張其實是過場（正常）')
  await expect(page.locator('[data-badge="1"]')).toBeVisible()
  // nothing is left under the header, on the icon or in the composer apart from the mark and the words
  await expect(page.locator('.ih-judge')).toHaveCount(0)
  await expect(icon(page).locator('.ag-n')).toHaveCount(0)
  await expect(box(page).locator('.ag-jr')).toHaveCount(0)
  // the author goes on typing from the end of the line
  await page.keyboard.type('，請查原因')
  expect(await textOf(ta)).toBe('@圖片1 第 #1 步這張其實是過場（正常），請查原因')
  // a second pick on the same step adds its line and no second mark
  await slider(page).focus()
  await pick.click()
  await items.filter({ hasText: 'result' }).click()
  await expect(page.locator('[data-badge]')).toHaveCount(1)
  expect(await textOf(ta)).toBe('@圖片1 第 #1 步這張其實是過場（正常），請查原因\n@圖片1 第 #1 步這張其實是：result')
  // the mark has its picture, and 預覽 only the mark's own lines, no section of a judgement, a review or a decision
  await expectPicture(page)
  const pre = box(page).locator('pre')
  await expect(pre).toContainText('@圖片1（整張畫面 #1')
  await expect(pre).toContainText('這一步：#1 · ')
  // (the rules at the end name the tools an agent may call, identify_frame among them, so they are left out here)
  const said = (await pre.textContent())!.split('<rules>')[0]!
  for (const gone of ['<judgements>', '<review>', '<step', '這張是：', '觸發', '最高「', 'identify_frame']) expect(said).not.toContain(gone)
})

test('交給 agent 除錯 on a paused step writes what the author would: @圖片1 on the step\'s frame, then one sentence in zh-TW', async ({ page }) => {
  await open(page)
  await stepTo(page, 6)
  const alert = insp(page).locator('.alert')
  await expect(alert).toBeVisible()
  await alert.locator('[data-a="debug"]').click()
  const ta = fieldIn(box(page))
  await expect(ta).toBeFocused()
  // one sentence in the panel's language, the chip first
  const said = await textOf(ta)
  expect(said).toMatch(/^@圖片1 第 #6 步卡住：.+。請找出原因並提出修正。$/)
  expect(said.replace('@圖片1', '')).not.toMatch(/[A-Za-z]{3,}/)
  // badge ① is on the frame viewer: a mark of the whole frame, like an Alt+click on it
  const badge1 = page.locator('[data-badge="1"]')
  await expect(badge1).toBeVisible()
  const bb = (await badge1.boundingBox())!
  const vb = (await insp(page).locator('.fv').boundingBox())!
  // (a badge sits on its thing's top-left corner, half outside it)
  expect(Math.abs(bb.x + bb.width / 2 - vb.x)).toBeLessThanOrEqual(bb.width)
  expect(Math.abs(bb.y + bb.height / 2 - vb.y)).toBeLessThanOrEqual(bb.height)
  // a second press adds no second mark and leaves the words
  await alert.locator('[data-a="debug"]').click()
  await expect(page.locator('[data-badge]')).toHaveCount(1)
  expect(await textOf(ta)).toBe(said)
  // a normal mark: from another step its badge says which, and a click goes back to that step
  await stepTo(page, 2)
  await expect(badge1).toHaveClass(/away/)
  await expect(badge1).toContainText('#6')
  await badge1.click()
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
  await expect(badge1).not.toHaveClass(/away/)
  // the mark stands for the incident's span: its card and 預覽 show its head and tail only; 預覽's
  // text says the span with its picture call and get_incident, and <incident> tells its steps
  await page.mouse.move(0, 0)
  await expectSpan(page, '2 步')
  const pre = box(page).locator('pre')
  await expect(pre).toContainText('@圖片1（事故 #3–#6 · get_handoff_image(<id>, "mark 1") · get_incident("toy-000006-unknown_state")）')
  await expect(pre).toContainText('<incident id="toy-000006-unknown_state">\n範圍：#3 最後認得 menu → #4–#5 認不出、重試 → #6 放棄\n#3 認成 menu（')
  await expect(pre).toContainText('細節用 get_step／get_frame／identify_frame／get_samples 自己查。判斷不出來先問作者。')
  for (const gone of ['卡住的原因', '<step', '<review>', '<judgements>', '<images', '#6 的畫面']) await expect(pre).not.toContainText(gone)
  await expect(box(page).locator('.pv-imgs figcaption').last()).toHaveText('@圖片1')
})

test('除錯 from an incident: sent with the incident, and 復原 leaves nothing on it', async ({ page }) => {
  await open(page)
  await page.locator('[data-region="inspector"] button.row', { hasText: 'unknown_state' }).click()
  // the row took the timeline to the incident's step: its alert's own 除錯, exactly its name (the agent icon's name, 交給 agent 除錯（附完整情境）, has it too)
  await page.getByRole('button', { name: '除錯', exact: true }).click()
  const ta = fieldIn(box(page))
  await expect(ta).toBeFocused()
  // the mark gets its picture (loaded by its ref)
  expect(await textOf(ta)).toMatch(/^@圖片1 第 #\d+ 步卡住：/)
  await expectSpan(page, '2 步')
  await ta.focus()
  const words = `e2e agent debug ${Date.now()}`
  sent.push(words)
  await ta.fill(words)
  await page.keyboard.press('Control+Enter')
  await expect.poll(async () => (await mine(page, words)).length).toBe(1)
  const id = (await page.request.get(`${BASE}/api/handoffs`, auth()).then((r) => r.json()) as (Handoff & { incident: string | null })[]).find(
    (h) => h.note === words,
  )!.incident!
  const notes = async () =>
    ((await (await page.request.get(`${BASE}/api/incidents/${id}`, auth())).json()).feedback as { note: string }[]).map((f) => f.note)
  expect(await notes()).toContain(words)
  await page.locator('.p-toast-message').getByRole('button', { name: '復原' }).last().click()
  await expect.poll(async () => (await mine(page, words))[0]?.state).toBe('withdrawn')
  expect(await notes()).not.toContain(words)
})

test('Tab goes round the composer (PrimeVue FocusTrap): × → text → 預覽 → 標記 → send → inbox → ×, Shift+Tab back; with 預覽 open its pictures are in the round', async ({ page }) => {
  await open(page)
  await icon(page).click()
  await page.keyboard.type('x')
  const name = () =>
    page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null
      if (!a) return '?'
      if (a.hasAttribute('data-field')) return 'text'
      if (a.closest('.pv-imgs')) return 'picture'
      return a.getAttribute('data-a') ?? a.className
    })
  const order: string[] = []
  for (let i = 0; i < 7; i++) {
    order.push(await name())
    await page.keyboard.press('Tab')
  }
  expect(order).toEqual(['text', 'preview', 'mark', 'send', 'inbox', 'close', 'text'])
  // on 預覽 now: back up through the text to ×, and from × round to the inbox and send
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  expect(await name()).toBe('close')
  await page.keyboard.press('Shift+Tab')
  expect(await name()).toBe('inbox')
  await page.keyboard.press('Shift+Tab')
  expect(await name()).toBe('send')
  // 預覽 open, nothing marked: no pictures, and its scrolling box is no stop of its own
  await box(page).locator('[data-a="preview"]').click()
  await expect(box(page).locator('[data-preview]')).toBeVisible()
  await expect(box(page).locator('.pv-imgs')).toHaveCount(0)
  await box(page).locator('[data-field]').focus()
  await page.keyboard.press('Tab')
  expect(await name()).toBe('preview')
  // one mark: from the text the next stops are its picture, then 預覽
  await box(page).locator('[data-a="mark"]').click()
  const at = await title(page, 's:menu')
  await page.mouse.click(at.x, at.y)
  await page.keyboard.press('Escape')
  await expect(box(page).locator('[data-a="mark"]')).toHaveAttribute('aria-pressed', 'false')
  await expect(box(page).locator('.pv-imgs .pv-th')).toHaveCount(1)
  await expect(box(page).locator('.pv-imgs .pv-wait')).toHaveCount(0, { timeout: 20_000 })
  await box(page).locator('[data-field]').focus()
  await page.keyboard.press('Tab')
  const round: string[] = []
  for (let i = 0; i < 7; i++) {
    round.push(await name())
    await page.keyboard.press('Tab')
  }
  expect(round).toEqual(['picture', 'preview', 'mark', 'send', 'inbox', 'close', 'text'])
  // the focus never leaves the box
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('.ag'))).toBe(true)
  }
})
