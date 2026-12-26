import { openPanel, test } from './helpers'

// The guard must be able to fail: a console error in the page fails the test,
// which test.fail() turns into a pass.
test('the guard fails a test on console.error', async ({ page }) => {
  test.fail()
  await openPanel(page, { width: 600, theme: 'light' })
  await page.evaluate(() => console.error('guard probe'))
})

test('the guard fails a test on an uncaught page error', async ({ page }) => {
  test.fail()
  await openPanel(page, { width: 600, theme: 'light' })
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('guard probe')
    }, 0)
  })
})
