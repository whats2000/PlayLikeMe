// Shipping evidence: each ticket's key view at every checked width, light and dark, saved under
// test-results/evidence/<ticket>/ (git-ignored), and the motion lengths of the inspector, the log,
// the review bar and the composer. Each view is opened fresh at its width, so it is the layout the
// author would see there, not a resized one. The guards of checklist-kit run on every view.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { allowFailedLoad, guards, openPanel } from './helpers'
import { cv, dragBy, enter, expect, insp, open, settle, slider, stepTo, test, title, type W } from './checklist-kit'

const WIDTHS = [400, 600, 750, 1000, 1200]
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test-results', 'evidence')

type Theme = 'light' | 'dark'
interface Ticket {
  /** opens the panel at the width and theme and brings up the ticket's key view */
  show(page: Page, width: number, theme: Theme): Promise<void>
}

const run = (page: Page, width: number, theme: Theme) => open(page, width, theme, { run: 'toy-0001' })
const zh = (page: Page) => page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
const log = (p: Page) => p.locator('[data-region="log"]')
async function openLog(page: Page) {
  await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
  await expect(log(page).getByRole('treeitem').first()).toBeVisible()
}
async function select(page: Page, key: string) {
  const t = await title(page, key)
  await page.mouse.click(t.x, t.y)
  await settle(page)
}
/** the toy-versions scenario, whose drafts the versions spec reviews (opened here, never changed) */
async function openVersions(page: Page, width: number, theme: Theme) {
  await openPanel(page, { width, theme, e2e: true, scenario: 'toy-versions' })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.enterPoint('menu'))
  await settle(page)
}
async function startReview(page: Page) {
  if (!(await page.locator('.vp').isVisible())) await page.locator('[data-version-chip]').click()
  await page.locator('.vp-draft').first().locator('[data-a="review"]').click()
  await expect(page.locator('.rvb')).toBeVisible()
}

const TICKETS: Record<string, Ticket> = {
  'canvas-nav': {
    async show(page, w, th) {
      await open(page, w, th)
      const t = await title(page, 's:list')
      await page.mouse.move(t.x, t.y + 20)
      await page.mouse.wheel(0, -120)
      await settle(page)
    },
  },
  'node-move': {
    async show(page, w, th) {
      await open(page, w, th)
      await dragBy(page, await title(page, 's:result'), 0, 30)
    },
  },
  'node-collapse': {
    async show(page, w, th) {
      await open(page, w, th)
      const g = (await cv(page).groupTitle('g:any'))!
      await page.mouse.click(g.x + 8, g.y + g.height / 2)
      await page.mouse.move(2, 2)
      await settle(page)
    },
  },
  layout: { show: (page, w, th) => open(page, w, th) },
  'state-node': {
    async show(page, w, th) {
      await run(page, w, th)
      await select(page, 's:list')
    },
  },
  'enter-level': {
    async show(page, w, th) {
      await open(page, w, th)
      await enter(page, 'list')
    },
  },
  level2: {
    async show(page, w, th) {
      await run(page, w, th)
      await stepTo(page, 3)
      await enter(page, 'menu')
    },
  },
  'l2-drag': {
    async show(page, w, th) {
      await open(page, w, th)
      await enter(page, 'list')
      const key = (await cv(page).nodeKeys()).find((k) => k.startsWith('n:'))!
      await dragBy(page, await title(page, key), 0, 24)
    },
  },
  'view-only': {
    async show(page, w, th) {
      await open(page, w, th)
      await select(page, 's:list')
      await expect(async () => {
        await page.keyboard.press('Delete')
        await expect(page.locator('.p-toast-message')).toContainText('view only', { timeout: 300 })
      }).toPass({ timeout: 6000 })
    },
  },
  'inspector-open': {
    async show(page, w, th) {
      await run(page, w, th)
      await select(page, 's:menu')
      await expect(insp(page)).toBeVisible()
    },
  },
  'inspector-dock': {
    async show(page, w, th) {
      await open(page, w, th)
      await page.waitForFunction(() => document.getAnimations().length === 0)
      await page.locator('button.ih-max').click()
      const side = w >= 1000 ? 'width' : 'height'
      await expect.poll(async () => (await page.locator('[data-region="canvas"]').boundingBox())![side]).toBeLessThan(2)
    },
  },
  sashes: {
    async show(page, w, th) {
      await open(page, w, th)
      const s = (await page.locator('.work [role="separator"]').first().boundingBox())!
      const right = w >= 1000
      await dragBy(page, { x: s.x + s.width / 2, y: s.y + s.height / 2 }, right ? -60 : 0, right ? 0 : -40)
      await page.locator('.work [role="separator"]').first().focus()
    },
  },
  'inspector-step': {
    async show(page, w, th) {
      await run(page, w, th)
      await stepTo(page, 3)
      await expect(insp(page).locator('.rules .ru.open')).toBeVisible()
    },
  },
  'frame-viewer': {
    async show(page, w, th) {
      await run(page, w, th)
      await stepTo(page, 2)
      const v = insp(page).locator('.fv')
      await expect(v.locator('> .fv-stage img')).toBeVisible()
      const b = (await v.boundingBox())!
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.wheel(0, -240)
    },
  },
  'frame-cleared': {
    async show(page, w, th) {
      await open(page, w, th, { run: 'toy-0002' })
      await stepTo(page, 1)
      await expect(insp(page).locator('.fv .fv-note')).toHaveText('Cleared')
    },
  },
  timeline: {
    async show(page, w, th) {
      await run(page, w, th)
      const t = (await slider(page).boundingBox())!
      await page.mouse.click(t.x + t.width * 0.3, t.y + t.height / 2)
      await page.mouse.move(t.x + t.width * 0.6, t.y + t.height / 2 + 1, { steps: 2 })
      await expect(page.locator('.tl-tip')).toBeVisible()
    },
  },
  status: {
    async show(page, w, th) {
      await run(page, w, th)
      await page.locator('[data-region="titlebar"] .st').focus()
      await expect(page.locator('#status-tip')).toBeVisible()
    },
  },
  health: {
    async show(page, w, th) {
      let blocked = false
      const socks: { close(): Promise<void> }[] = []
      await page.routeWebSocket(/\/ws$/, (ws) => {
        if (blocked) return void ws.close()
        ws.connectToServer()
        socks.push(ws)
      })
      await open(page, w, th)
      blocked = true
      for (const s of socks.splice(0)) void s.close()
      await expect(page.locator('html')).toHaveClass(/is-offline/, { timeout: 4000 })
      await expect(page.locator('[data-region="health"] .hs-ban')).toBeVisible()
    },
  },
  locale: {
    async show(page, w, th) {
      await open(page, w, th)
      await page.locator('.tb button.tb-set').click()
      await expect(page.locator('.sm-menu').getByRole('menuitemradio').first()).toBeVisible()
    },
  },
  log: {
    async show(page, w, th) {
      await run(page, w, th)
      await openLog(page)
    },
  },
  'log-filter': {
    async show(page, w, th) {
      await run(page, w, th)
      await openLog(page)
      await log(page).getByRole('textbox').fill('start')
    },
  },
  'log-virtual': {
    async show(page, w, th) {
      await run(page, w, th)
      await openLog(page)
      await log(page).locator('.evl-list').evaluate((e) => (e.scrollTop = e.scrollHeight / 2))
    },
  },
  versions: {
    async show(page, w, th) {
      await openVersions(page, w, th)
      await page.locator('[data-version-chip]').click()
      await expect(page.locator('.vp')).toBeVisible()
    },
  },
  'run-start': {
    async show(page, w, th) {
      allowFailedLoad(page, /\/api\/targets$/)
      await open(page, w, th)
      await page.locator('[data-region="titlebar"] .rc [data-a="start"]').click()
      await expect(page.locator('.rsp')).toBeVisible()
    },
  },
  judge: {
    async show(page, w, th) {
      await zh(page)
      await run(page, w, th)
      await stepTo(page, 1)
      await page.locator('.ih button.jm-pick').click()
      await expect(page.locator('.jm [role="menuitem"]').first()).toBeVisible()
    },
  },
  agent: {
    async show(page, w, th) {
      await zh(page)
      await run(page, w, th)
      await page.locator('[data-agent]').click()
      await page.keyboard.type('evidence: the composer')
      await expect(page.locator('.ag')).toBeVisible()
    },
  },
  'feedback-marks': {
    async show(page, w, th) {
      await zh(page)
      await run(page, w, th)
      await stepTo(page, 2)
      await page.locator('[data-agent]').click()
      await page.locator('.ag [data-a="mark"]').click()
      await expect(page.locator('.ag [data-a="mark"]')).toHaveAttribute('aria-pressed', 'true')
      await settle(page)
    },
  },
}

test.describe('evidence', { tag: '@evidence' }, () => {
  test.describe.configure({ timeout: 180_000 })
  for (const [ticket, t] of Object.entries(TICKETS))
    for (const theme of ['light', 'dark'] as const)
      test(`${ticket} (${theme})`, async ({ browser }) => {
        fs.mkdirSync(path.join(OUT, ticket), { recursive: true })
        // a fresh browser context per width: nothing kept by the last width (sash, log, layout) carries over
        for (const width of WIDTHS) {
          const ctx = await browser.newContext()
          const page = await ctx.newPage()
          const errors = guards(page)
          await t.show(page, width, theme)
          await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity))
          await page.screenshot({ path: path.join(OUT, ticket, `${width}-${theme}.png`) })
          const r = await page.evaluate(() => {
            const s = document.scrollingElement ?? document.documentElement
            return { sw: s.scrollWidth, cw: s.clientWidth }
          })
          expect(r.sw, `${width} px: sideways scroll`).toBeLessThanOrEqual(r.cw)
          await page.waitForTimeout(100) // let a late error reach the listeners
          expect(errors, `${width} px`).toEqual([])
          await ctx.close()
        }
      })
})

/** "0.18s, 180ms" -> [180, 180] */
const ms = (css: string) => css.split(',').map((s) => (s.trim().endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000))

test('motion: the inspector, the log, the review bar and the composer move in 120 to 200 ms', async ({ page }) => {
  // every transition and animation that starts is recorded with its element's computed length
  await page.addInitScript(() => {
    const seen: { el: string; kind: string; name: string; ms: string }[] = []
    ;(window as unknown as { __motion: typeof seen }).__motion = seen
    const rec = (kind: string) => (e: Event) => {
      const el = e.target as HTMLElement
      const cs = getComputedStyle(el)
      seen.push({
        el: `${el.getAttribute('data-region') ?? ''}.${String(el.className)}`,
        kind,
        name: (e as TransitionEvent).propertyName ?? (e as AnimationEvent).animationName,
        ms: kind === 'transition' ? cs.transitionDuration : cs.animationDuration,
      })
    }
    document.addEventListener('transitionrun', rec('transition'), true)
    document.addEventListener('animationstart', rec('animation'), true)
  })
  const seen = () => page.evaluate(() => (window as unknown as { __motion: { el: string; kind: string; name: string; ms: string }[] }).__motion.splice(0))
  const found: Record<string, { how: string; ms: number[] }> = {}

  // the inspector: closed and opened from the title bar (a flex-basis transition)
  await run(page, 1200, 'light')
  await page.locator('button.ih-close').click()
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await seen()
  await page.locator('button.tb-insp').click()
  await expect.poll(async () => (await seen()).filter((m) => m.el.includes('insp') && m.kind === 'transition')).not.toHaveLength(0)
  found.inspector = { how: 'transition-duration of .insp', ms: ms(await page.locator('.work .insp').first().evaluate((e) => getComputedStyle(e).transitionDuration)) }

  // the log: it grows above the timeline (a CSS animation, log-up, so its animation-duration)
  await seen()
  await page.locator('[data-region="timeline"]').getByRole('button', { name: /log/i }).click()
  let rows: { el: string; kind: string; name: string; ms: string }[] = []
  await expect.poll(async () => (rows = rows.concat(await seen())).filter((m) => m.name.startsWith('log-up'))).not.toHaveLength(0)
  found.log = { how: 'animation-duration of the log (log-up)', ms: ms(rows.find((m) => m.name.startsWith('log-up'))!.ms) }

  // the composer: it grows out of its icon (a Vue transition on .ag)
  await seen()
  await page.locator('[data-agent]').click()
  rows = []
  const isAg = (m: { el: string }) => /^\.ag(\s|$)/.test(m.el)
  await expect.poll(async () => (rows = rows.concat(await seen())).filter(isAg)).not.toHaveLength(0)
  const ag = rows.find(isAg)!
  found.composer = { how: `${ag.kind}-duration of .ag (${ag.name})`, ms: ms(ag.ms) }

  // the review bar: it slides down out of the title bar (a height and a transform transition)
  await openVersions(page, 1200, 'light')
  await seen()
  await startReview(page)
  const wrap = ms(await page.locator('.rvb-w').evaluate((e) => getComputedStyle(e).transitionDuration))
  const bar = ms(await page.locator('.rvb').evaluate((e) => getComputedStyle(e).transitionDuration))
  found['review bar'] = { how: 'transition-duration of .rvb-w and .rvb', ms: [...wrap, ...bar] }
  await page.keyboard.press('Escape')

  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, 'motion.json'), JSON.stringify(found, null, 2))
  for (const [what, m] of Object.entries(found))
    for (const v of m.ms) {
      expect(v, `${what}: ${m.how}`).toBeGreaterThanOrEqual(120)
      expect(v, `${what}: ${m.how}`).toBeLessThanOrEqual(200)
    }
})

