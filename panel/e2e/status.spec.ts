import { expect, openPanel, test } from './helpers'

const bar = (p: import('@playwright/test').Page) => p.locator('[data-region="titlebar"]')

for (const theme of ['light', 'dark'] as const) {
  for (const width of [400, 600, 750]) {
    test(`title bar never wraps and the status has a tooltip at ${width} px, ${theme}`, async ({ page }) => {
      await openPanel(page, { width, theme })
      const st = bar(page).locator('.st')
      await expect(st.locator('.st-tx')).not.toHaveText('')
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
