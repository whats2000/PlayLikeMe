import { BASE, expect, openPanel, test, token } from './helpers'

// The scenario button lists every scenario the daemon has, then the runs of the one on screen.
// Picking another scenario shows its newest run, and the panel comes back to it on the next visit.
test('the scenario button switches scenario, and the choice is kept', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light' })
  const btn = page.locator('button.scn')
  await expect(btn.locator('.scn-name')).not.toHaveText('—')
  const first = (await btn.locator('.scn-name').innerText()).split(' ')[0]!
  await btn.click()
  const scns = page.locator('.rpk [data-scenario]')
  await expect.poll(() => scns.count()).toBeGreaterThan(1)
  await expect(page.locator(`.rpk [data-scenario="${first}"]`)).toHaveAttribute('aria-current', 'true')
  const other = (await scns.evaluateAll((els, f) => els.map((e) => (e as HTMLElement).dataset.scenario!).find((s) => s !== f), first))!
  await page.locator(`.rpk [data-scenario="${other}"]`).click()
  await expect(btn.locator('.scn-name')).toHaveText(new RegExp(`^${other}( |$)`))
  // the next visit, with no scenario in the address, opens the one picked
  await page.goto(`${BASE}/?${new URLSearchParams({ token: token() })}`)
  await expect(page.locator('button.scn .scn-name')).toHaveText(new RegExp(`^${other}( |$)`))
  await page.evaluate(() => localStorage.removeItem('plm.scenario'))
})
