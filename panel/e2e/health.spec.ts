import { expect, openPanel, test } from './helpers'

// Hold every /ws connection open (proxied to the daemon) until `drop()` closes them and
// refuses new ones; `restore()` lets the next reconnect through.
async function controlSocket(page: import('@playwright/test').Page) {
  let blocked = false
  const open: { close(): void }[] = []
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (blocked) {
      void ws.close()
      return
    }
    ws.connectToServer()
    open.push(ws)
  })
  return {
    drop() {
      blocked = true
      for (const ws of open.splice(0)) void ws.close()
    },
    restore() {
      blocked = false
    },
  }
}

test('at rest the strip is a small dot box', async ({ page }) => {
  await openPanel(page, { width: 750, theme: 'light' })
  const strip = page.locator('[data-region="health"] .hs')
  await expect(strip).toBeVisible()
  const box = (await strip.boundingBox())!
  expect(box.width).toBeLessThan(200)
  await expect(page.locator('html')).not.toHaveClass(/is-offline/)
})

test('a dropped socket goes offline and a restored one comes back', async ({ page }) => {
  const sock = await controlSocket(page)
  await openPanel(page, { width: 750, theme: 'light' })
  await expect(page.locator('[data-region="health"] .hs')).toBeVisible()
  await expect(page.locator('html')).not.toHaveClass(/is-offline/)

  sock.drop()
  await expect(page.locator('html')).toHaveClass(/is-offline/, { timeout: 2000 })
  await expect(page.locator('[data-region="health"] .hs-ban')).toHaveText(/\d+ ?s/)

  sock.restore()
  await expect(page.locator('html')).not.toHaveClass(/is-offline/, { timeout: 8000 })
})

test('no licence notice is shown, and keyboard focus shows the versions', async ({ page }) => {
  await openPanel(page, { width: 750, theme: 'light' })
  await expect(page.locator('[data-region="health"] .hs')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByText(/licen[sc]e/i)).toHaveCount(0)
  // Tab forward to the strip (other parts of the panel come before it)
  const strip = page.locator('[data-region="health"] .hs')
  for (let i = 0; i < 20 && !(await strip.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(strip).toBeFocused()
  const tip = page.getByRole('tooltip')
  await expect(tip).toBeVisible()
  await expect(tip).toContainText(/daemon v/)
})
