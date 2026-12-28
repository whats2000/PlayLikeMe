import type { Page } from '@playwright/test'
import { fieldIn, textOf } from './field'
import { expect, frames, test } from './own-nodes'
import { atRest, openPanel } from './helpers'

// The code of a scenario's own nodes (plm2-trust), in the ticket's wording (zh-TW), on the real engine:
// </> in a title opens it at its lines, lines of it are asked about, and a draft that changes it shows.

type Rect = { x: number; y: number; width: number; height: number }
const code = (p: Page, key: string) =>
  p.evaluate((k) => (window as unknown as { __plm: { canvas: { codeRect(k: string): Rect | null } } }).__plm.canvas.codeRect(k), key)
const keys = (p: Page) => p.evaluate(() => (window as unknown as { __plm: { canvas: { nodeKeys(): string[] } } }).__plm.canvas.nodeKeys())
async function press(p: Page, key: string, button: 'left' | 'right' = 'left') {
  await atRest(p.locator('.cv'))
  const r = (await code(p, key))!
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button })
}
const reader = (p: Page) => p.locator('.cr')
const tab = (p: Page) => reader(p).locator('[role="tab"][aria-selected="true"]')
const menu = (p: Page) => p.locator('.gc-menu .gm-item')
const gutter = (p: Page, n: number) => reader(p).locator('.cm-lineNumbers .cm-gutterElement').filter({ hasText: new RegExp(`^${n}$`) })
const ask = (p: Page) => reader(p).locator('.cr-ask')
const shut = async (p: Page) => {
  await p.keyboard.press('Escape')
  await expect(reader(p)).toHaveCount(0)
}

test('</> opens the code at its lines: one node at once, several from a menu, also inside a state and by the right button', async ({ page, own }) => {
  await own.open(1200, 'light')
  const { nodes } = await own.get<{ nodes: { node: string; file: string; from: number; to: number }[] }>(`scenarios/${own.id}/code?ref=live`)
  expect(nodes.map((n) => n.node).sort()).toEqual(['local.choose', 'local.steady'])
  const at = (node: string) => nodes.find((n) => n.node === node)!
  // the menu state runs one of its own, the list both, the result none; so does the any-time event
  expect(await code(page, 's:result')).toBeNull()
  expect(await code(page, 'e:close_popup')).not.toBeNull()
  await press(page, 's:menu')
  await expect(tab(page)).toHaveText('steady.py')
  await expect(gutter(page, at('local.steady').from)).toBeInViewport()
  await expect(ask(page)).toBeVisible()
  await shut(page)
  await press(page, 's:list')
  await expect(menu(page)).toHaveCount(2)
  await menu(page).filter({ hasText: 'choose' }).click()
  await expect(tab(page)).toHaveText('choose.py')
  await expect(gutter(page, at('local.choose').from)).toBeInViewport()
  await shut(page)
  await press(page, 's:menu', 'right')
  await menu(page).filter({ hasText: '看程式碼' }).click()
  await expect(tab(page)).toHaveText('steady.py')
  await shut(page)
  // inside the state: the node itself has one, and its details a link
  await page.keyboard.press('Escape')
  const enter = await page.evaluate(() => (window as unknown as { __plm: { canvas: { enterPoint(s: string): [number, number] } } }).__plm.canvas.enterPoint('list'))
  await page.mouse.click(...enter)
  await expect.poll(async () => (await keys(page)).some((k) => k.startsWith('n:take:'))).toBe(true)
  await page.waitForTimeout(600)
  const marked: string[] = []
  for (const k of await keys(page)) if (await code(page, k)) marked.push(k)
  expect(marked).toEqual(['n:take:conditions:3', 'n:take:conditions:4'])
  await press(page, 'n:take:conditions:3')
  await expect(tab(page)).toHaveText('choose.py')
  await shut(page)
  await page.locator('.ib .own-code').click()
  await expect(tab(page)).toHaveText('choose.py')
  await shut(page)
  await expect(page.locator('.ib .own-code')).toBeFocused()
  expect(own.ran()).toEqual([])
})

test('a scenario with no code of its own has no mark and no bar', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light', scenario: 'toy', e2e: true })
  await expect.poll(() => keys(page).catch(() => []), { timeout: 20_000 }).toContain('s:menu')
  for (const k of await keys(page)) expect(await code(page, k)).toBeNull()
  await expect(page.locator('.trb-w')).not.toHaveClass(/\bon\b/)
})

for (const [width, theme] of [[1200, 'dark'], [400, 'light']] as const) {
  test(`lines picked by their numbers are asked about, and their mark leads back to them (${width} px, ${theme})`, async ({ page, own }) => {
    await own.open(width, theme)
    await press(page, 's:menu')
    await expect(ask(page)).toBeVisible()
    await gutter(page, 9).scrollIntoViewIfNeeded()
    const [a, b] = [(await gutter(page, 9).boundingBox())!, (await gutter(page, 11).boundingBox())!]
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
    await page.mouse.up()
    // the button is under the last line, on its right
    const [r, body] = [(await ask(page).boundingBox())!, (await reader(page).boundingBox())!]
    expect(r.y).toBeGreaterThanOrEqual(b.y + b.height - 1)
    expect(r.x + r.width).toBeLessThanOrEqual(body.x + body.width)
    await ask(page).click()
    const field = fieldIn(page.locator('.ag'))
    await expect(field).toBeFocused()
    expect(await textOf(field)).toBe('@圖片1 這幾行在做什麼？')
    await page.locator('.ag').getByRole('button', { name: '預覽' }).click()
    await expect(page.locator('.ag pre')).toContainText(`scenarios/${own.id}/nodes/steady.py:9-11 (v1)`)
    // Esc, one thing at a time: the composer, the lines, the reader
    await expect(async () => {
      await page.keyboard.press('Escape')
      await expect(reader(page)).toHaveCount(0, { timeout: 400 })
    }).toPass()
    const badge = page.locator('[data-badge="1"]')
    await expect(badge).toBeVisible()
    await badge.click()
    await expect(tab(page)).toHaveText('steady.py')
    await expect(gutter(page, 9)).toBeInViewport()
    // another scenario and back: it is there again
    await page.locator('button.scn').click()
    await page.locator('.rpk [data-scenario="toy"]').click()
    await expect(reader(page)).toHaveCount(0)
    await page.locator('button.scn').click()
    await page.locator(`.rpk [data-scenario="${own.id}"]`).click()
    await expect(tab(page)).toHaveText('steady.py')
  })

  test(`it fades in and out where it is, and nothing behind it moves (${width} px, ${theme})`, async ({ page, own }) => {
    await own.open(width, theme)
    await page.waitForTimeout(700)
    const node = () => page.evaluate(() => JSON.stringify((window as unknown as { __plm: { canvas: { nodeRect(k: string): Rect } } }).__plm.canvas.nodeRect('s:list')))
    const was = await node()
    const button = page.locator('.trb [data-a="code"]')
    for (const how of ['open', 'button', 'open', 'Escape'] as const) {
      const seen = await frames(page, '.cr', () => (how === 'Escape' ? page.keyboard.press('Escape') : button.click()))
      const on = seen.filter((f) => f !== null)
      const [first, last] = [on[0]!, on.at(-1)!]
      for (const f of on) expect([f.top, f.height]).toEqual([first.top, first.height])
      if (how === 'open') expect([first.opacity, last.opacity, seen.at(-1)]).toEqual([0, 1, last])
      else expect([first.opacity, last.opacity < 0.1, seen.at(-1)]).toEqual([1, true, null])
      expect(on.some((f) => f.opacity > 0.1 && f.opacity < 0.9), `${how} has frames between`).toBe(true)
      expect(await node()).toBe(was)
    }
    await expect(button).toBeFocused()
  })
}

test('a draft that changes the code: marked on what runs it, its lines as written, and the whole file of the draft', async ({ page, own }) => {
  const { files } = await own.get<{ files: { path: string; text: string }[] }>(`scenarios/${own.id}/code?ref=live`)
  const text = files.find((f) => f.path === 'nodes/steady.py')!.text
  const r = await own.post(`scenarios/${own.id}/drafts`, {
    patch: { 'nodes/steady.py': { text: text.replace('        return Result(Verdict.TRUE, None, 1.0)', '        sure = 0.5\n        return Result(Verdict.TRUE, None, sure)') } },
    reason: 'say it is less sure',
  })
  expect(r.status(), await r.text()).toBe(200)
  await own.open(1200, 'light')
  await page.locator('[data-version-chip]').click()
  // checking it would run its code: not before it is trusted, neither by hand nor by itself
  await expect(page.locator('.vp [data-a="verify"]')).toBeDisabled({ timeout: 20_000 }) // (its changes are read first)
  await page.locator('.vp [data-a="review"]').first().click()
  await expect(page.locator('.rvb-w')).toHaveClass(/\bon\b/)
  // under the trust bar, both there
  const [top, under] = [(await page.locator('.trb-w').boundingBox())!, (await page.locator('.rvb-w').boundingBox())!]
  expect(under.y).toBeCloseTo(top.y + top.height, 0)
  await page.keyboard.press('F7')
  const card = page.locator('.ic-card')
  await expect(card.locator('.ic-where')).toContainText('nodes/steady.py')
  expect(await card.locator('.ic-raw .pl').allTextContents()).toEqual(['+         sure = 0.5', '+         return Result(Verdict.TRUE, None, sure)'])
  const marked = await page.evaluate(() => (window as unknown as { __plm: { canvas: { marks(): { ref: string }[] } } }).__plm.canvas.marks().map((m) => m.ref))
  expect(marked.length).toBeGreaterThan(0)
  await card.locator('[data-a="code"]').click()
  await expect(tab(page)).toHaveText('steady.py')
  await expect(reader(page).locator('.cm-content')).toContainText('sure = 0.5')
  await shut(page)
  await expect(page.locator('.rvb-w')).toHaveClass(/\bon\b/)
  expect(own.ran()).toEqual([])
})
