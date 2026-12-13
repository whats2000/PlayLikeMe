import { expect, test } from '@playwright/test'
import { expectNoSidewaysScroll, guards, openPanel } from './helpers'

for (const width of [400, 600, 750, 1000, 1200])
  for (const theme of ['light', 'dark'] as const)
    test(`shell at ${width} ${theme}`, async ({ page }) => {
      guards(page)
      await openPanel(page, { width, theme })
      await expect(page.locator('[data-region="titlebar"]')).toBeVisible()
      await expectNoSidewaysScroll(page)
    })
