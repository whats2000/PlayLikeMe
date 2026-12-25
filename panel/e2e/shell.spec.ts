import { expect, expectNoSidewaysScroll, openPanel, test } from './helpers'
import { parseUiRun } from '../src/api/parse'

for (const width of [400, 600, 750, 1000, 1200])
  for (const theme of ['light', 'dark'] as const)
    test(`shell at ${width} ${theme}`, async ({ page }) => {
      await openPanel(page, { width, theme })
      await expect(page.locator('[data-region="titlebar"]')).toBeVisible()
      await expectNoSidewaysScroll(page)
    })

test('the served toy run passes parseUiRun', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light' })
  const doc = await page.evaluate(async () => (await fetch('/api/ui/run?scenario=toy', { credentials: 'same-origin' })).json())
  const run = parseUiRun(doc).run
  expect(run!.steps.length).toBeGreaterThan(0)
})
