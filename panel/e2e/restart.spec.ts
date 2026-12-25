import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer as tcp } from 'node:net'
import { allowCutRequests, allowRefusedConnections, expect, test } from './helpers'

// 重新啟動: the daemon restarts itself on the version on disk. It ends its own process, so this spec
// runs a daemon of its own (the shared one must stay up for every other spec). The fixture makes the
// version "on disk" a file of the workspace and has the daemon take the version it runs from that
// file when it starts, so writing the file makes the two differ and a restart makes them agree.

// Its workspace lives in test-results/: a dev server watching e2e/ holds the folders it finds there open,
// and on Windows a folder with a file held open cannot be renamed, which the daemon's cache does.
const WS = process.env.PLM_RESTART_WS ?? 'test-results/ws-restart'
let wrapper: ChildProcess | null = null
let base = ''
let token = ''

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = tcp().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port
      s.close(() => resolve(p))
    })
  })
}

const daemonPid = (): number => JSON.parse(readFileSync(`${WS}/daemon.json`, 'utf-8')).pid
const kill = (pid: number) => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'])
  else
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* already gone */
    }
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  wrapper = spawn('uv', ['run', 'python', 'e2e/fixture.py', '--port', String(port), '--workspace', WS], { stdio: 'ignore' })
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
  // the daemon that is up now is the restarted one, no child of the fixture any more
  try {
    kill(daemonPid())
  } catch {
    /* no lock file: it is not running */
  }
  if (wrapper?.pid) kill(wrapper.pid)
})

test('a version mismatch offers 重新啟動; pressing it restarts the daemon and the row retracts', async ({ page }) => {
  test.setTimeout(120_000)
  const auth = { headers: { Authorization: `Bearer ${token}` } }
  const before = daemonPid()
  allowRefusedConnections(page)
  await page.setViewportSize({ width: 750, height: 800 })
  await page.goto(`${base}/?${new URLSearchParams({ token, scenario: 'toy' })}`)
  const ban = page.locator('[data-region="health"] .hs-ban')
  const restart = ban.locator('[data-a="restart"]')
  await expect(page.locator('[data-region="timeline"] .hs')).toBeVisible()
  await expect(ban).not.toHaveClass(/\bon\b/)
  await expect(restart).toHaveCount(0)

  // an upgrade lands on disk: the daemon runs the old code until it restarts
  writeFileSync(`${WS}/disk_version.py`, '__version__ = "9.9.9"\n')
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))) // the panel reads the health again at once
  await expect(ban).toHaveClass(/\bon\b/)
  await expect(ban).toContainText(/Program updated: the engine is still running \S+, installed is 9\.9\.9/)
  await expect(ban).not.toContainText(/mismatch/i)
  await expect(restart).toBeVisible()
  await expect(restart).toHaveText('Restart')
  expect((await (await page.request.get(`${base}/api/health`, auth)).json()).disk_version).toBe('9.9.9')

  // folded into the yellow dot: Restart is behind it, and the dot opens the row again
  const dot = page.locator('[data-region="timeline"] .hs')
  await ban.locator('.hs-fold').click()
  await expect(ban).not.toHaveClass(/\bon\b/)
  await expect(dot).toHaveAttribute('data-tone', 'warn')
  await expect(dot).toBeFocused()
  await dot.press('Enter')
  await expect(ban).toHaveClass(/\bon\b/)
  // folded again, a newer upgrade on disk is a new thing: the row grows by itself
  await ban.locator('.hs-fold').click()
  await expect(ban).not.toHaveClass(/\bon\b/)
  writeFileSync(`${WS}/disk_version.py`, '__version__ = "9.9.10"\n')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(ban).toHaveClass(/\bon\b/)
  await expect(ban).toContainText('9.9.10')

  // by keyboard: it is a button in the tab order, Enter presses it
  await restart.focus()
  await expect(restart).toBeFocused()
  const ended = allowCutRequests(page)
  await page.keyboard.press('Enter')
  // busy from the press until the drop: looked at first, the daemon may end its socket within a frame
  await expect(restart).toBeDisabled()
  await expect(page.getByText('engine restarting · v9.9.10')).toBeVisible()

  // the connection drops (the offline row), then returns on the new version: the row goes away
  await expect(page.locator('html')).toHaveClass(/is-offline/, { timeout: 30_000 })
  await expect(ban).toContainText(/Disconnected/)
  await expect(restart).toHaveCount(0)
  await expect(page.locator('html')).not.toHaveClass(/is-offline/, { timeout: 60_000 })
  // the old daemon closes its socket first and cuts what is unanswered 2 s later: it is gone only now,
  // and a 500 from the new one is an error again
  ended()
  await expect(ban).not.toHaveClass(/\bon\b/, { timeout: 15_000 })
  await expect(restart).toHaveCount(0)

  const health = await (await page.request.get(`${base}/api/health`, auth)).json()
  expect(health).toEqual({ version: '9.9.10', disk_version: '9.9.10' })
  expect(daemonPid()).not.toBe(before)
})
