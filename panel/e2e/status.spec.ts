import { readFileSync } from 'node:fs'
import { expect, openPanel, test } from './helpers'

const bar = (p: import('@playwright/test').Page) => p.locator('[data-region="titlebar"]')

for (const theme of ['light', 'dark'] as const) {
  for (const width of [400, 600, 750]) {
    test(`title bar never wraps and the status has a tooltip at ${width} px, ${theme}`, async ({ page }) => {
      await openPanel(page, { width, theme })
      const st = bar(page).locator('.st')
      // the run is read (its reason is there, shown or not): beside other tests that takes seconds,
      // and the bar says something shorter until then
      await expect(st.locator('.st-why')).toHaveCount(1, { timeout: 30_000 })
      const { sh, ch, h } = await bar(page).evaluate((el) => ({
        sh: el.scrollHeight,
        ch: el.clientHeight,
        h: el.querySelector('.st')!.getBoundingClientRect().height,
      }))
      expect(sh).toBe(ch) // nothing spills below the bar
      expect(h).toBeLessThanOrEqual(28) // one line
      const sw = await bar(page).evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(sw).toBeLessThanOrEqual(0)

      await st.focus()
      const tip = page.locator('[role="tooltip"]#status-tip')
      await expect(tip).toBeVisible()
      expect((await tip.innerText()).trim().length).toBeGreaterThan(0)
      // no ancestor clips it: wherever one hides overflow, the tooltip lies inside that ancestor
      expect(
        await tip.evaluate((el) => {
          const r = el.getBoundingClientRect()
          for (let a = el.parentElement; a; a = a.parentElement) {
            if (getComputedStyle(a).overflow === 'visible') continue
            const b = a.getBoundingClientRect()
            if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5) return a.className
          }
          return null
        }),
      ).toBeNull()
      await page.keyboard.press('Escape')
      await expect(tip).toBeHidden()

      const why = st.locator('.st-why')
      if (width <= 600) await expect(why).toBeHidden()
      else await expect(why).toBeVisible()
    })
  }
}

test('a finished run offers play alone; the inspector toggle stays', async ({ page }) => {
  await openPanel(page, { width: 750, theme: 'light' })
  await expect(bar(page).locator('.rc button')).toHaveCount(1)
  await expect(bar(page).locator('.rc [data-a="start"]')).toBeEnabled()
  await expect(bar(page).locator('button.tb-insp')).toBeVisible()
})

// A hosted, waiting run (and a stopped one with a long logged reason), served as a patched run
// document: the e2e daemon holds only finished replays.
const LONG = 'the logged reason is far longer than any narrow title bar could ever hold in one line'
for (const mode of ['waiting', 'long reason'] as const) {
  test(`at 400 px the ${mode} tooltip stays inside the viewport and the bar does not wrap`, async ({ page }) => {
    await page.route('**/api/ui/run*', async (route) => {
      // the checked-in copy of the served document: no daemon round trip, which is slow under load
      const j = JSON.parse(readFileSync(new URL('../src/api/__fixtures__/toy-run.json', import.meta.url), 'utf-8'))
      if (mode === 'waiting') {
        Object.assign(j.run, { status: 'running', kind: 'live', reason: null })
        j.run.steps = j.run.steps.slice(0, 4)
        Object.assign(j.run.steps[3], { status: 'expecting', fired: ['start'] })
        j.run.frame_ranges = [[0, 3, true]]
        // a limit the test cannot outlast
        for (const st of j.scenario.states) for (const e of st.events) if (e.expect) e.expect.timeout_ms = 600000
      } else {
        Object.assign(j.run, { status: 'stopped', reason: LONG })
      }
      await route.fulfill({ json: j })
    })
    await openPanel(page, { width: 400, theme: 'light', scenario: 'toy' })
    const st = bar(page).locator('.st')
    await expect(st.locator('.st-tx').last()).toHaveText(mode === 'waiting' ? /Waiting/ : 'Stopped')
    // before the tooltip opens (it is a child of the bar and adds to its scroll height)
    const { sh, ch } = await bar(page).evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }))
    expect(sh).toBe(ch)
    await st.focus()
    const tip = page.locator('#status-tip')
    await expect(tip).toBeVisible()
    const box = (await tip.boundingBox())!
    const iw = await page.evaluate(() => window.innerWidth)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(iw)
    if (mode === 'long reason') await expect(tip).toContainText('far longer')
  })
}

// A yielded run: the daemon sends its reason in every language, and the tooltip speaks the panel's.
const REASONS = {
  en: 'You are using the game tab. The scenario waits until you have left it alone for 60 s.',
  'zh-TW': '你正在操作遊戲分頁，腳本會等你停止操作 60 秒後再繼續。',
  'zh-CN': '你正在操作游戏标签页，脚本会等你停止操作 60 秒后再继续。',
  ja: 'ゲームのタブを操作中です。60 秒操作が止まるまでスクリプトは待ちます。',
}
for (const lang of ['en', 'zh-TW', 'ja'] as const) {
  test(`a yielded run's tooltip gives the daemon's reason in the panel's language (${lang})`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('plm.locale', JSON.stringify(l)), lang)
    await page.route('**/api/ui/run*', async (route) => {
      const j = JSON.parse(readFileSync(new URL('../src/api/__fixtures__/toy-run.json', import.meta.url), 'utf-8'))
      Object.assign(j.run, { status: 'yielded', kind: 'live', reason: REASONS.en, reasons: REASONS })
      await route.fulfill({ json: j })
    })
    await openPanel(page, { width: 750, theme: 'light', scenario: 'toy' })
    const st = bar(page).locator('.st')
    await expect(st.locator('.st-tx').last()).not.toHaveText('')
    await st.focus()
    const tip = page.locator('#status-tip')
    await expect(tip).toBeVisible()
    await expect(tip).toContainText(REASONS[lang])
    for (const other of Object.values(REASONS)) if (other !== REASONS[lang]) await expect(tip).not.toContainText(other)
  })
}
