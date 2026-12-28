import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { mine, workspaceOf } from './engines'
import { test as guarded, expect } from './checklist-kit'
import { BASE, openPanel, token } from './helpers'

// A scenario from somewhere else, with nodes of its own (fixture.py's `someones/`): each test clones it
// into the scenarios folder by hand, and the engine then asks whether it is trusted. Its code leaves a
// line in `ran.txt` when it runs, so what must not run is seen not to have.

const WS = resolve(fileURLToPath(new URL('..', import.meta.url)), workspaceOf(mine()))
const auth = () => ({ headers: { Authorization: `Bearer ${token()}` } })
export interface Entry {
  id: string
  trusted: boolean
  code: boolean
  source: string | null
}

export class Own {
  private before: number
  constructor(
    readonly page: Page,
    readonly id: string,
  ) {
    this.before = this.lines().length
  }
  private lines(): string[] {
    const f = resolve(WS, 'ran.txt')
    return existsSync(f) ? readFileSync(f, 'utf-8').split(/\s+/).filter(Boolean) : []
  }
  /** what of its code ran since this test began */
  ran = (): string[] => this.lines().slice(this.before)
  /** what its install does: waits, fails, or goes on */
  gate(says: 'wait' | 'fail' | 'go'): void {
    writeFileSync(resolve(WS, `gate-${this.id}`), says)
  }
  /** the folders its packages are in */
  packages(): string[] {
    const d = resolve(WS, 'scenarios', this.id, '.plm', 'packages')
    return existsSync(d) ? readdirSync(d) : []
  }
  post = (path: string, data?: unknown) => this.page.request.post(`${BASE}/api/${path}`, { ...auth(), ...(data === undefined ? {} : { data }) })
  put = (path: string, data: unknown) => this.page.request.put(`${BASE}/api/${path}`, { ...auth(), data })
  get = async <T>(path: string): Promise<T> => (await this.page.request.get(`${BASE}/api/${path}`, auth())).json() as Promise<T>
  entry = async (): Promise<Entry | undefined> => (await this.get<Entry[]>('status')).find((e) => e.id === this.id)

  /** a replay of it on the list's frames */
  replay = () => this.post('runs/replay', { scenario: this.id, frames_dir: resolve(WS, 'list-frames') })

  clone(): void {
    execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', resolve(WS, 'someones'), resolve(WS, 'scenarios', this.id)])
  }
  async open(width: number, theme: 'light' | 'dark'): Promise<void> {
    await this.page.addInitScript(() => void (location.protocol !== 'about:' && localStorage.setItem('plm.locale', JSON.stringify('zh-TW'))))
    await openPanel(this.page, { width, theme, scenario: this.id, e2e: true })
    await this.page.waitForFunction(() => ((window as unknown as { __plm?: { canvas?: { nodeKeys(): string[] } } }).__plm?.canvas?.nodeKeys().length ?? 0) > 0)
  }
  async gone(): Promise<void> {
    await this.page.goto('about:blank') // or the panel reads what is being deleted
    this.gate('go')
    await this.post(`scenarios/${this.id}/trust/cancel`)
    // (its name stands for a disk with no recycle bin, so nothing of it reaches the computer's)
    await this.post(`scenarios/${this.id}/delete`, { forGood: true })
    rmSync(resolve(WS, `gate-${this.id}`), { force: true })
  }
}

let made = 0
export const test = guarded.extend<{ own: Own }>({
  own: async ({ page }, use, info) => {
    const own = new Own(page, `zz-nobin-own-${info.workerIndex}-${made++}`)
    own.clone()
    expect((await own.post('scenarios/reread')).status()).toBe(200)
    await use(own)
    await own.gone()
  },
})
export { expect }

/** every frame while `act` does its work and for `ms` after: the height of the bar at `sel`, or what `sel` is
 * drawn with (top, height, opacity); a frame it is not there gives null */
export async function frames(page: Page, sel: string, act: () => Promise<unknown>, ms = 500): Promise<({ top: number; height: number; opacity: number } | null)[]> {
  await page.evaluate((sel) => {
    const w = window as unknown as { __seen: unknown[]; __go: boolean }
    w.__seen = []
    w.__go = true
    const look = () => {
      const e = document.querySelector(sel)
      const r = e?.getBoundingClientRect()
      w.__seen.push(e && r ? { top: r.top, height: r.height, opacity: Number(getComputedStyle(e).opacity) } : null)
      if (w.__go) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }, sel)
  await act()
  await page.waitForTimeout(ms)
  return page.evaluate(() => {
    const w = window as unknown as { __seen: ({ top: number; height: number; opacity: number } | null)[]; __go: boolean }
    w.__go = false
    return w.__seen
  })
}
