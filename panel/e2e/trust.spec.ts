import type { Page } from '@playwright/test'
import { fieldIn, textOf } from './field'
import { allowFailedLoad, atRest } from './helpers'
import { expect, frames, test } from './own-nodes'

// Trusting a scenario from somewhere else (plm2-trust), in the ticket's wording (zh-TW), on the real
// engine: it is asked about once in the bar over its graph, nothing of it runs before, and 信任 installs
// what its own nodes need first.

const bar = (p: Page) => p.locator('.trb')
const btn = (p: Page, a: string) => bar(p).locator(`[data-a="${a}"]`)
const play = (p: Page) => p.locator('.rc [data-a="start"]')
const shut = (p: Page) => expect(p.locator('.trb-w')).not.toHaveClass(/\bon\b/)
/** after it comes, a press on it does nothing for a moment */
const settled = (p: Page) => p.waitForTimeout(700)

/** a slide: every height between where it was and where it goes to only moves one way, and some are between */
function slides(hs: number[], from: number, to: number): void {
  const seen = hs.filter((h, i) => i === 0 || h !== hs[i - 1])
  expect(seen[0]).toBeCloseTo(from, 0)
  expect(seen.at(-1)).toBeCloseTo(to, 0)
  expect(seen.length, `heights ${seen.join(' ')}`).toBeGreaterThan(3)
  for (let i = 1; i < seen.length; i++) expect(Math.sign(seen[i]! - seen[i - 1]!)).toBe(Math.sign(to - from))
}

for (const [width, theme] of [[1200, 'light'], [400, 'dark']] as const) {
  test(`nothing of it runs before 信任, which installs first; then ▶ works and it runs (${width} px, ${theme})`, async ({ page, own }) => {
    allowFailedLoad(page, /\/api\/targets$/) // (the start box looks for a Chrome, and there is none)
    own.gate('wait')
    await own.open(width, theme)
    await expect(bar(page)).toContainText('這個腳本帶有自訂程式碼')
    await expect(play(page)).toHaveAttribute('aria-disabled', 'true')
    await settled(page)
    await btn(page, 'code').click()
    await expect(page.locator('.cr [role="tab"]').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.cr')).toHaveCount(0)
    const refused = await own.replay()
    expect([refused.status(), ((await refused.json()) as { code: string }).code]).toEqual([403, 'untrusted'])
    expect(own.ran()).toEqual([])
    expect(own.packages()).toEqual([])

    // where its buttons had a row of their own, the bar gets lower as they go, without a jump
    const rows = (await page.locator('.trb-w').boundingBox())!.height
    const lower = await frames(page, '.trb-w', () => btn(page, 'trust').click())
    if (rows > 40) slides(lower.map((f) => f!.height), rows, 36)
    else expect(new Set(lower.map((f) => f!.height))).toEqual(new Set([36]))
    await expect(bar(page)).toContainText('正在安裝它需要的套件')
    await expect.poll(own.ran, { timeout: 30_000 }).toEqual(['install'])
    // it goes on while another one is looked at
    await page.locator('button.scn').click()
    await page.locator('.rpk [data-scenario="toy"]').click()
    await shut(page)
    await page.locator('button.scn').click()
    await page.locator(`.rpk [data-scenario="${own.id}"]`).click()
    await expect(bar(page)).toContainText('正在安裝它需要的套件')
    await expect(play(page)).toHaveAttribute('aria-disabled', 'true')
    await atRest(page.locator('.trb-w'))

    const from = (await page.locator('.trb-w').boundingBox())!.height
    const seen = await frames(page, '.trb-w', async () => {
      own.gate('go')
      await shut(page)
    })
    slides(seen.map((f) => f!.height), from, 0)
    await expect(play(page)).not.toHaveAttribute('aria-disabled', 'true')
    expect(await own.entry()).toMatchObject({ trusted: true, code: true })
    expect(own.packages()).toHaveLength(1)
    expect(own.ran()).toEqual(['install'])

    // and it is not asked again
    await page.reload()
    await expect(play(page)).not.toHaveAttribute('aria-disabled', 'true')
    await shut(page)
    await play(page).click()
    await expect(page.locator('.rsp')).toBeVisible()
    await expect(page.locator('.rsp')).not.toContainText('允許操作')
    await page.keyboard.press('Escape')
    expect((await own.replay()).status()).toBe(200)
    await expect.poll(own.ran, { timeout: 20_000 }).toEqual(expect.arrayContaining(['install', 'init', 'choose', 'steady']))
  })
}

test('取消 ends the install and asks again, with nothing left of it', async ({ page, own }) => {
  allowFailedLoad(page, /\/trust$/)
  own.gate('wait')
  await own.open(1000, 'light')
  await settled(page)
  await btn(page, 'trust').click()
  await expect.poll(own.ran, { timeout: 30_000 }).toEqual(['install'])
  await btn(page, 'cancel').click()
  await expect(btn(page, 'trust')).toBeVisible()
  await expect(bar(page)).toContainText('這個腳本帶有自訂程式碼')
  expect(await own.entry()).toMatchObject({ trusted: false })
  expect(own.packages()).toEqual([])
})

test('a failed install says what was not found; 除錯 hands over what the installer printed; 重試 tries again', async ({ page, own }) => {
  allowFailedLoad(page, /\/trust$/)
  own.gate('fail')
  await own.open(1200, 'dark')
  await settled(page)
  await btn(page, 'trust').click()
  await expect(bar(page)).toContainText('裝不起來：找不到 fastgrid', { timeout: 30_000 })
  await expect(play(page)).toHaveAttribute('aria-disabled', 'true')
  await bar(page).locator('[data-a="debug"]').click()
  const box = page.locator('.ag')
  await expect(fieldIn(box)).toBeFocused()
  expect(await textOf(fieldIn(box))).toBe('@圖片1 裝不起來：找不到 fastgrid。請找出原因並提出修正。')
  await expect(page.locator('[data-badge="1"]')).toBeVisible()
  await box.getByRole('button', { name: '預覽' }).click()
  const pre = box.locator('pre')
  await expect(pre).toContainText('<install')
  await expect(pre).toContainText('ERROR: No matching distribution found for fastgrid')
  await expect(pre).toContainText(`scenarios/${own.id}/nodes/requirements.txt`)
  // the bar stays reachable beside the composer
  own.gate('go')
  await page.keyboard.press('Escape')
  await btn(page, 'trust').click()
  await shut(page)
  expect(await own.entry()).toMatchObject({ trusted: true })
})

test('a page loaded again during an install asks again, and 信任 joins that install', async ({ page, own }) => {
  own.gate('wait')
  await own.open(1000, 'light')
  await settled(page)
  await btn(page, 'trust').click()
  await expect.poll(own.ran, { timeout: 30_000 }).toEqual(['install'])
  await page.reload()
  await expect(btn(page, 'trust')).toBeVisible()
  await settled(page)
  await btn(page, 'trust').click()
  await expect(btn(page, 'cancel')).toBeVisible()
  own.gate('go')
  await shut(page)
  expect(own.ran()).toEqual(['install'])
  expect(await own.entry()).toMatchObject({ trusted: true })
})

test('移除 on a disk with no recycle bin asks once, then the next scenario is shown', async ({ page, own }) => {
  await own.open(1000, 'dark')
  await settled(page)
  await btn(page, 'remove').click()
  await expect(bar(page)).toContainText(own.id)
  await btn(page, 'keep').click()
  await btn(page, 'remove').click()
  await btn(page, 'remove-yes').click()
  await shut(page)
  await expect(page.locator('button.scn .scn-name')).not.toContainText(own.id)
  await expect.poll(own.entry).toBeUndefined()
  expect(own.ran()).toEqual([])
})
