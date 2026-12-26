import { allowFailedLoad, expect, openPanel, test } from './helpers'

// The panel's toasts are one stack just above the timeline, outside the canvas: several show at
// once, the gaps between them let clicks through, and a maximised inspector does not hide them.
// A run that cannot be loaded makes a toast that stays (with Retry); each Retry that fails again
// adds a newer one while the older goes.
test('toasts stack above the timeline, stay visible with the inspector maximised, and let clicks through between them', async ({ page }) => {
  // the run that is not there answers 404: that is the case under test, not a page error
  allowFailedLoad(page, /\/api\/ui\/run/)
  await openPanel(page, { width: 1200, theme: 'light', scenario: 'toy', run: 'toy-no-such-run' })
  const toast = page.locator('.p-toast-message')
  await expect(toast.first()).toContainText('Retry')
  // where it rests: once it has slid in
  await toast.first().evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))))
  // above the timeline, centred over the panel
  const tl = (await page.locator('[data-region="timeline"]').boundingBox())!
  const b = (await toast.first().boundingBox())!
  expect(b.y + b.height).toBeLessThanOrEqual(tl.y)
  expect(Math.abs(b.x + b.width / 2 - 600)).toBeLessThan(12)
  // the stack itself lets clicks through; each toast takes them
  expect(await page.locator('.p-toast').evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('none')
  expect(await toast.first().evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('auto')
  // with the inspector maximised the toast is still there, in full
  await page.locator('button.ih-max').click()
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'))
  await expect(toast.first()).toBeInViewport({ ratio: 1 })
})
