import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer as http, type Server } from 'node:http'
import { createServer as tcp } from 'node:net'
import type { Page } from '@playwright/test'
import { allowFailedLoad, expect, expectNoSidewaysScroll, test } from './helpers'

// Changing the debug Chrome's port from the run-start box. Changing it is remembered by the daemon, so
// this spec runs its own daemon (the shared one must keep answering "no debug Chrome" to the others)
// and its own stand-in for a debug Chrome: an HTTP server answering /json/list with two tabs. No
// run is ever started.

test.describe.configure({ mode: 'serial' })

// (PLM_PORT_WS puts its workspace elsewhere: a dev server watching e2e/ holds its folders open on Windows)
const WS = process.env.PLM_PORT_WS ?? 'e2e/.ws-port'
let daemon: ChildProcess | null = null
let chrome: Server | null = null
let base = ''
let token = ''
let live = 0

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = tcp().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port
      s.close(() => resolve(p))
    })
  })
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  live = await freePort()
  chrome = http((req, res) => {
    if (req.url !== '/json/list') return void res.writeHead(404).end()
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify([
      { id: 'P1', type: 'page', title: 'Example page', url: 'https://app.example.test/play' },
      { id: 'W1', type: 'service_worker', title: 'sw', url: 'https://app.example.test/sw.js' },
      { id: 'P2', type: 'page', title: 'Another page', url: 'https://other.example.test/' },
    ]))
  })
  await new Promise<void>((r) => chrome!.listen(live, '127.0.0.1', r))
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  daemon = spawn('uv', ['run', 'python', 'e2e/fixture.py', '--port', String(port), '--workspace', WS], { stdio: 'ignore' })
  const until = Date.now() + 150_000
  for (;;) {
    try {
      await fetch(`${base}/api/ping`) // any answer: it wants a token
      break
    } catch {
      /* not up yet */
    }
    if (Date.now() > until) throw new Error('the fixture daemon did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  token = readFileSync(`${WS}/token`, 'utf-8').trim()
})

test.afterAll(() => {
  chrome?.close()
  if (daemon?.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(daemon.pid), '/T', '/F'])
    else daemon.kill('SIGTERM')
  }
})

const auth = () => ({ headers: { Authorization: `Bearer ${token}` } })
const pop = (p: Page) => p.locator('.rsp')
const field = (p: Page) => pop(p).locator('[data-port-input]')
const msg = (p: Page) => pop(p).locator('.rsp-errw.on .rsp-err') // the box's one error place
const line = (p: Page) => pop(p).locator('[data-port-line]')
const play = (p: Page) => p.locator('[data-region="titlebar"] .rc [data-a="start"]')

async function open(page: Page, width: number, theme: 'light' | 'dark') {
  allowFailedLoad(page, /\/api\/(targets|chrome-port)$/)
  await page.setViewportSize({ width, height: 800 })
  await page.emulateMedia({ colorScheme: theme })
  await page.goto(`${base}/?${new URLSearchParams({ token, scenario: 'toy' })}`)
  await expect(play(page)).toBeEnabled()
  await play(page).click()
  await expect(pop(page)).toBeVisible()
}

for (const [width, theme] of [[400, 'light'], [750, 'dark']] as const) {
  test(`no debug tab (${width} px, ${theme}): the Port row holds the field; a bad port is said above the button, Esc puts it back, an unknown port changes the one line`, async ({ page }) => {
    await open(page, width, theme)
    await expect(pop(page).locator('[data-port] [data-port-input]')).toHaveValue('59997')
    await expect(pop(page).locator('[data-port] input')).toHaveCount(1) // the port alone: no host to give
    await expect(field(page)).not.toHaveAttribute('aria-describedby', /.+/) // nothing to describe yet

    await field(page).fill('80')
    await field(page).press('Enter')
    await expect(field(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(msg(page)).toHaveText('Enter a port from 1024 to 65535')
    await expect(field(page)).toHaveAttribute('aria-describedby', (await msg(page).getAttribute('id'))!)
    await expect(field(page)).toBeFocused()
    await expect(page.locator('.p-dialog, [role="alertdialog"]')).toHaveCount(0)

    await field(page).press('Escape')
    await expect(field(page)).toHaveValue('59997')
    await expect(field(page)).not.toHaveAttribute('aria-invalid', 'true')
    await expect(msg(page)).toHaveCount(0)
    await expect(pop(page)).toBeVisible() // Esc did not close it

    const closed = await freePort()
    await field(page).fill(String(closed))
    await pop(page).locator('[data-a="port-find"]').click()
    // not an error: the one line names the port looked at, and nothing is said twice
    await expect(pop(page).locator('[data-empty]')).toHaveText(`No debug Chrome on port ${closed}`)
    await expect(msg(page)).toHaveCount(0)
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue(String(closed))

    // nothing was kept: the daemon still uses its own port
    const r = await page.request.get(`${base}/api/chrome-port`, auth())
    expect(await r.json()).toEqual({ port: 59997, remembered: false })

    await expectNoSidewaysScroll(page)
    const box = await pop(page).boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width)
  })
}

test('a port with a debug Chrome lists its tabs, is remembered, and is still there after a reload', async ({ page }) => {
  await open(page, 750, 'light')
  await field(page).fill(String(live))
  await field(page).press('Enter')
  await expect(pop(page).locator('[data-tab]')).toHaveCount(2)
  await expect(pop(page).locator('[data-port-input]')).toHaveCount(0)
  await expect(line(page).locator('.l')).toHaveText('Port')
  await expect(line(page).locator('.v')).toHaveText(`${live} · remembered`)
  await expect(line(page).locator('[data-a="port-edit"]')).toHaveText('change')
  await expect(page.locator('.p-toast-message')).toContainText(`Now using port ${live}`)
  expect(await (await page.request.get(`${base}/api/chrome-port`, auth())).json()).toEqual({ port: live, remembered: true })
  expect(JSON.parse(readFileSync(`${WS}/workspace.json`, 'utf-8')).chrome_port).toBe(live)

  // 改 opens the field on the port, focused and selected, with the tabs still there; Esc, Esc leave it
  await pop(page).locator('[data-a="port-edit"]').click()
  await expect(field(page)).toBeFocused()
  expect(await field(page).evaluate((i: HTMLInputElement) => [i.selectionStart, i.selectionEnd])).toEqual([0, String(live).length])
  await expect(pop(page).locator('[data-tab]')).toHaveCount(2)
  await field(page).fill('12')
  await field(page).press('Escape')
  await expect(field(page)).toHaveValue(String(live))
  await expect(pop(page)).toBeVisible()
  await field(page).press('Escape')
  await expect(line(page)).toBeVisible()
  await expect(pop(page)).toBeVisible()

  // the tabs are real choices, and a mode makes 開始 ready; nothing is started
  await pop(page).locator('[data-mode="observe"]').click()
  await expect(pop(page).locator('[data-a="go"]')).toBeEnabled()

  await page.reload()
  await play(page).click()
  await expect(pop(page).locator('[data-tab]')).toHaveCount(2)
  await expect(line(page).locator('.v')).toHaveText(`${live} · remembered`)
})
