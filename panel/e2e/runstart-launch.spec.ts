import type { Page, Route } from '@playwright/test'
import { allowFailedLoad, expect, expectNoSidewaysScroll, openPanel, test } from './helpers'
import { AHEAD, ahead, type Sample } from './glide'

// The start box's one button where no debug Chrome is found: 啟動 Chrome, 啟動中…, 開始. No real
// Chrome is ever started: the daemon's /api/launch, /api/targets, /api/chrome-port and the launch plan
// are answered here by a small simulation, and the runs endpoint is answered too so that a press on
// 開始 can be counted without a run existing. This spec measures the layout (every edge, every
// control height, every gap) and the motion in the box's states, at four widths in both themes.

interface Tab {
  id: string
  title: string
  url: string
}
const GAME: Tab = { id: 'T1', title: 'Toy game', url: 'https://example.test/game' }
const BLANK: Tab = { id: 'B1', title: 'New tab', url: 'about:blank' }

interface Sim {
  open: boolean
  tab: Tab
  port: number
  remembered: boolean
  plan: { kind: 'chrome'; url: string | null; window: [number, number]; default?: { url: string | null; window: [number, number] } }
  /** how the next launch answers: a status and body, or ok */
  next: { status: number; json: unknown } | 'ok'
  /** a launch waits for this before it answers */
  gate: Promise<void> | null
  /** lets a launch that waits go on: a test ends with none left hanging */
  release: () => void
  launches: { scenario: string; port: number }[]
  targetsAsked: number
  posts: string[]
  runs: number
}

/** answer every call the box makes from `sim`; the page's own route handlers run last-in first */
async function simulate(page: Page, over: Partial<Sim> = {}): Promise<Sim> {
  const sim: Sim = {
    open: false,
    tab: GAME,
    port: 59997,
    remembered: false,
    plan: { kind: 'chrome', url: 'https://example.test/game', window: [540, 830] },
    next: 'ok',
    gate: null,
    release: () => {},
    launches: [],
    targetsAsked: 0,
    posts: [],
    runs: 0,
    ...over,
  }
  allowFailedLoad(page, /\/api\/(targets|launch|runs|chrome-port)$/)
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (r.method() === 'POST' && path !== '/api/launch') sim.posts.push(`${path}`)
  })
  await page.route('**/api/targets', (route: Route) => {
    sim.targetsAsked++
    return sim.open
      ? route.fulfill({ json: [sim.tab] })
      : route.fulfill({ status: 503, json: { error: `no Chrome on debug port ${sim.port}` } })
  })
  await page.route('**/api/chrome-port', (route) => route.fulfill({ json: { port: sim.port, remembered: sim.remembered } }))
  await page.route('**/api/scenarios/toy/launch', (route) => route.fulfill({ json: { default: { url: sim.plan.url, window: sim.plan.window }, ...sim.plan } }))
  await page.route('**/api/launch', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}')
    sim.launches.push(body)
    if (sim.gate) await sim.gate
    if (sim.next !== 'ok') return route.fulfill(sim.next)
    sim.open = true
    sim.port = body.port
    sim.remembered = true
    return route.fulfill({ json: { port: body.port, remembered: true, targets: [sim.tab], tab: sim.tab.id } })
  })
  await page.route('**/api/runs', (route) => {
    if (route.request().method() === 'POST') {
      sim.runs++
      return route.fulfill({ status: 500, json: { error: 'e2e: no run is started here' } })
    }
    return route.fallback()
  })
  return sim
}

const play = (p: Page) => p.locator('[data-region="titlebar"] .rc [data-a="start"]')
const pop = (p: Page) => p.locator('.rsp')
const go = (p: Page) => pop(p).locator('[data-a="go"]')
const field = (p: Page) => pop(p).locator('[data-port-input]')
const said = (p: Page) => pop(p).locator('.rsp-errw.on .rsp-err')
const tabRow = (p: Page, id: string) => pop(p).locator(`[data-tab="${id}"]`)

async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light'): Promise<void> {
  await openPanel(page, { width, theme, scenario: 'toy' })
  await expect(play(page)).toBeEnabled()
  await play(page).click()
  await expect(pop(page)).toBeVisible()
}
const SETTLE = 450 // ms: the box's own motion (180 ms) and a frame

// -- the layout ---------------------------------------------------------------------------------------------

/** every edge, height and gap of the open box, in CSS px */
function geometry() {
  const box = document.querySelector('.rsp') as HTMLElement
  const cs = getComputedStyle(box)
  const b = box.getBoundingClientRect()
  const L = b.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)
  const R = b.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight)
  const rect = (el: Element) => el.getBoundingClientRect()
  const shown = (el: Element) => {
    // the other run settings' rows are folded away, in the settings' own sizes: runstart-more.spec has them
    if (el.closest('.rsm-all')) return false
    const r = rect(el)
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'
  }
  const all = (sel: string) => [...box.querySelectorAll(sel)].filter(shown)
  const out = {
    padding: [parseFloat(cs.paddingLeft), parseFloat(cs.paddingRight)],
    wide: [] as string[], // blocks whose left or right edge is not the box's
    ends: [] as string[], // right-hand controls that do not end on the right edge
    heights: [] as string[], // controls that are not 28 px
    sizes: [] as string[], // text that is not 12 px
    gaps: [] as string[], // sections not 12 px apart, rows not 4 px
    outside: [] as string[], // anything beyond the box
    scroll: box.scrollWidth - box.clientWidth,
    box: [b.left, b.right, innerWidth],
  }
  const edge = (name: string, el: Element, l = true, r = true) => {
    const x = rect(el)
    if (l && Math.abs(x.left - L) > 0.6) out.wide.push(`${name} left ${x.left - L}`)
    if (r && Math.abs(x.right - R) > 0.6) out.wide.push(`${name} right ${x.right - R}`)
  }
  for (const el of box.children) {
    if (!shown(el)) continue
    const name = (el as HTMLElement).className.split(' ')[0]
    if (name === 'rsp-acts') continue // its button sits on the right edge, checked below
    edge(name, el)
  }
  for (const el of all('.rsp-in > *')) edge((el as HTMLElement).className.split(' ')[0] || 'row', el)
  for (const el of all('.rsp-tab')) edge('rsp-tab', el)
  for (const el of all('.rsp-row .l, .rsp-row .all')) edge('row label', el, true, false)
  const endOf = (name: string, el: Element) => {
    if (Math.abs(rect(el).right - R) > 0.6) out.ends.push(`${name} ${rect(el).right - R}`)
  }
  for (const el of all('.rsp-h .rsp-ib')) endOf('header ⟳', el)
  for (const el of all('.rsp-row > :last-child')) if (el.matches('button')) endOf('row action', el)
  for (const el of all('.rsp-go')) endOf('main button', el)
  const h28 = (name: string, el: Element) => {
    if (Math.abs(rect(el).height - 28) > 0.6) out.heights.push(`${name} ${rect(el).height}`)
  }
  for (const [name, sel] of [['header', '.rsp-h'], ['⟳', '.rsp-ib'], ['tab', '.rsp-tab'], ['segment', '.rsp-seg'], ['field', 'input'], ['改', '.rsp-link'], ['other run settings', '.rsm-h'], ['button', '.rsp-go'], ['row', '.rsp-row'], ['line', '.rsp-stat']] as const) {
    for (const el of all(sel)) h28(name, el)
  }
  for (const el of all('.rsp-ib, .rsp-pgo')) if (Math.abs(rect(el).width - 28) > 0.6) out.heights.push(`⟳ width ${rect(el).width}`)
  // an icon is a line drawing in its button's colour: one without its look is a black blob
  for (const el of all('.rsp-ib svg, .rsp-go[data-kind="launch"] svg')) {
    const s = getComputedStyle(el)
    if (s.fill !== 'none' || s.stroke !== s.color) out.sizes.push(`icon fill ${s.fill} stroke ${s.stroke}`)
  }
  for (const el of box.querySelectorAll('*')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
    if (own && shown(el) && getComputedStyle(el).fontSize !== '12px') out.sizes.push(`${(el as HTMLElement).className || el.tagName} ${getComputedStyle(el).fontSize}`)
  }
  const gap = (name: string, a: Element | null, bEl: Element | null, want: number) => {
    if (!a || !bEl) return
    const d = rect(bEl).top - rect(a).bottom
    if (Math.abs(d - want) > 0.6) out.gaps.push(`${name} ${d} (want ${want})`)
  }
  const secs = all('.rsp-sec')
  gap('header to tabs', box.querySelector('.rsp-h'), secs[0], 12)
  gap('tabs to mode', box.querySelector('.rsp-area'), secs[1], 12)
  const errOn = box.querySelector('.rsp-errw.on .rsp-err')
  const lastMode = [...box.querySelectorAll('.rsp-seg, .rsp-note')].filter(shown).pop() ?? null
  if (errOn) {
    gap('mode to error', lastMode, errOn, 12)
    gap('error to button', errOn, box.querySelector('.rsp-acts'), 12)
  } else gap('mode to button', lastMode, box.querySelector('.rsp-acts'), 12)
  const rows = [...box.querySelectorAll('.rsp-in > *')].filter(shown)
  rows.slice(1).forEach((el, i) => gap('row', rows[i], el, 4))
  for (const el of box.querySelectorAll('*')) {
    if (!shown(el)) continue
    const x = rect(el)
    if (x.left < b.left - 0.6 || x.right > b.right + 0.6) out.outside.push(`${(el as HTMLElement).className || el.tagName} ${x.left - b.left}..${x.right - b.right}`)
  }
  return out
}

const WIDTHS = [400, 600, 750, 1200]
type State = { name: string; show: (p: Page, sim: Sim) => Promise<void> }
const STATES: State[] = [
  { name: 'nothing found', show: async () => {} },
  {
    name: 'an error above the button',
    show: async (p, sim) => {
      sim.next = { status: 503, json: { error: 'x', code: 'no_chrome' } }
      await go(p).click()
      await expect(said(p)).toBeVisible()
    },
  },
  {
    name: 'a bad port',
    show: async (p) => {
      await field(p).fill('80')
      await field(p).press('Enter')
      await expect(said(p)).toHaveText('Enter a port from 1024 to 65535')
    },
  },
  {
    name: 'opening Chrome',
    show: async (p, sim) => {
      sim.gate = new Promise<void>((r) => (sim.release = r))
      sim.next = { status: 503, json: { error: 'x', code: 'no_chrome' } }
      await go(p).click()
      await expect(go(p)).toHaveText('Opening…')
    },
  },
  {
    name: 'tabs found',
    show: async (p) => {
      await go(p).click()
      await expect(tabRow(p, 'T1')).toBeVisible()
    },
  },
  {
    name: 'tabs found, the port field open, a live note',
    show: async (p) => {
      await go(p).click()
      await expect(tabRow(p, 'T1')).toBeVisible()
      await pop(p).locator('[data-a="port-edit"]').click()
      await expect(field(p)).toBeVisible()
      await pop(p).locator('[data-mode="live"]').click()
      await expect(pop(p).locator('.rsp-note.bad')).toBeVisible()
    },
  },
  {
    name: 'a blank tab waiting for its page',
    show: async (p, sim) => {
      sim.tab = BLANK
      await go(p).click()
      await expect(pop(p).locator('[data-waiting]')).toBeVisible()
    },
  },
]

for (const theme of ['light', 'dark'] as const) {
  for (const width of WIDTHS) {
    for (const state of STATES) {
      test(`one grid: ${state.name}: edges, 28 px controls, 12 px text, 12 px gaps, no overflow (${width} px, ${theme})`, async ({ page }) => {
        // a daemon whose version differs from the disk's: the mismatch note is part of the box too
        await page.route('**/api/health', (route) => route.fulfill({ json: { version: '0.1.0', disk_version: '0.2.0' } }))
        const sim = await simulate(page)
        await open(page, width, theme)
        await expect(pop(page).locator('.rsp-note.warn')).toBeVisible()
        await state.show(page, sim)
        await page.waitForTimeout(SETTLE)
        const g = await page.evaluate(geometry)
        expect(g.padding).toEqual([12, 12])
        expect(g.wide).toEqual([])
        expect(g.ends).toEqual([])
        expect(g.heights).toEqual([])
        expect(g.sizes).toEqual([])
        expect(g.gaps).toEqual([])
        expect(g.outside).toEqual([])
        expect(g.scroll).toBeLessThanOrEqual(0)
        expect(g.box[0]).toBeGreaterThanOrEqual(0)
        expect(g.box[1]).toBeLessThanOrEqual(g.box[2])
        await expectNoSidewaysScroll(page)
        sim.release() // a launch still waiting is answered while the routes are there
        await page.waitForTimeout(150)
        await pop(page).locator('[data-mode="observe"]').focus() // Esc in the port field puts the port back first
        await page.keyboard.press('Escape')
        await expect(pop(page)).toHaveCount(0)
      })
    }
  }
}

// -- what it does ---------------------------------------------------------------------------------------------

test('Open Chrome, Opening…, Start: one button, the only spinner, nothing started, the tab chosen and focused', async ({ page }) => {
  let release!: () => void
  const sim = await simulate(page, { gate: new Promise<void>((r) => (release = r)) })
  await open(page, 750)
  await expect(pop(page).locator('[data-empty]')).toHaveText('No debug Chrome on port 59997')
  await expect(pop(page).locator('[data-a="refresh"]')).toBeHidden()
  await expect(pop(page).locator('[data-plan="page"] input')).toHaveValue('https://example.test/game')
  await expect(pop(page).locator('[data-plan="window"] input')).toHaveValue('540 × 830')
  await expect(go(page)).toHaveText('Open Chrome')
  await go(page).click()
  await expect(go(page)).toHaveText('Opening…')
  await expect(go(page)).toBeDisabled()
  // the one spinner of the box is on the button pressed
  await expect(pop(page).locator('.rsp-spin')).toHaveCount(1)
  await expect(go(page).locator('.rsp-spin')).toHaveCount(1)
  await expect(pop(page).locator('.p-button-loading, .p-progressspinner')).toHaveCount(0)
  await expect(field(page)).toBeDisabled()
  release()
  await expect(go(page)).toHaveText('Start')
  await expect(tabRow(page, 'T1')).toHaveAttribute('aria-checked', 'true')
  await expect(tabRow(page, 'T1')).toBeFocused()
  await expect(pop(page).locator('[data-port-line] .v')).toHaveText('59997 · remembered')
  expect(sim.launches).toEqual([{ scenario: 'toy', port: 59997 }])
  expect(sim.runs).toBe(0) // opening Chrome starts nothing
  expect(sim.posts).toEqual([])
})

test('the launch uses the port in the Port field', async ({ page }) => {
  const sim = await simulate(page)
  await open(page, 750)
  await field(page).fill('9444')
  await go(page).click()
  await expect(go(page)).toHaveText('Start')
  expect(sim.launches).toEqual([{ scenario: 'toy', port: 9444 }])
  await expect(pop(page).locator('[data-port-line] .v')).toHaveText('9444 · remembered')
})

test('Esc and a click outside close the box; the launch goes on and reopening shows it', async ({ page }) => {
  let release!: () => void
  const sim = await simulate(page, { gate: new Promise<void>((r) => (release = r)) })
  await open(page, 750)
  await go(page).click()
  await expect(go(page)).toHaveText('Opening…')
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  await play(page).click()
  await expect(go(page)).toHaveText('Opening…') // still going, and shown again
  await page.locator('[data-region="canvas"]').click({ position: { x: 40, y: 40 } })
  await expect(pop(page)).toHaveCount(0)
  release()
  await page.waitForTimeout(300) // it ends while the box is closed
  await play(page).click()
  await expect(go(page)).toHaveText('Start')
  await expect(tabRow(page, 'T1')).toHaveAttribute('aria-checked', 'true')
  expect(sim.launches).toHaveLength(1) // one request: closing and opening again never sent a second
})

test('a press in the 0.6 s after it turned into Start does not start; later it does', async ({ page }) => {
  const sim = await simulate(page)
  await open(page, 750)
  await go(page).click()
  await expect(go(page)).toHaveText('Start')
  await go(page).click({ force: true })
  await page.keyboard.press('Control+Enter')
  expect(sim.runs).toBe(0)
  await page.waitForTimeout(700)
  await go(page).click()
  await expect.poll(() => sim.runs).toBe(1)
})

for (const [code, status, words, focus] of [
  ['no_chrome', 503, 'Chrome is not installed on this computer', 'button'],
  ['timeout', 504, 'Chrome did not answer on port 59997', 'button'],
  ['profile_open', 409, "PlayLikeMe's Chrome is already open without a debug port. Close it, then open again.", 'button'],
  ['port_busy', 409, 'Port 59997 is used by another program', 'field'],
] as const) {
  test(`${code} is said above the button in the panel's words, with the keyboard on the ${focus}`, async ({ page }) => {
    const sim = await simulate(page, { next: { status, json: { error: 'English from the daemon', code } } })
    await open(page, 400)
    await go(page).click()
    await expect(said(page)).toHaveText(words)
    await expect(pop(page).locator('.rsp-err')).toHaveCount(1)
    await expect(pop(page)).not.toContainText('English from the daemon')
    await expect(focus === 'button' ? go(page) : field(page)).toBeFocused()
    await expect(go(page)).toHaveText('Open Chrome')
    // the way out is the same button, pressed again
    sim.next = 'ok'
    await go(page).press('Enter')
    await expect(go(page)).toHaveText('Start')
  })
}

test('every sentence is in the language of the panel', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  const sim = await simulate(page, { tab: BLANK, plan: { kind: 'chrome', url: null, window: [640, 360] } })
  await open(page, 750)
  await expect(pop(page).locator('[data-empty]')).toHaveText('port 59997 沒有 debug Chrome')
  await expect(pop(page).locator('.rsp-row .l')).toHaveText(['網頁', '視窗', 'Port'])
  await expect(pop(page).locator('[data-plan="page"] input')).toHaveAttribute('placeholder', '空白分頁')
  await expect(pop(page).locator('[data-plan="window"] input')).toHaveValue('640 × 360')
  await expect(go(page)).toHaveText('啟動 Chrome')
  sim.next = { status: 503, json: { error: 'x', code: 'no_chrome' } }
  await go(page).click()
  await expect(said(page)).toHaveText('這台電腦找不到 Chrome')
  sim.next = 'ok'
  await go(page).click()
  await expect(pop(page).locator('[data-waiting]')).toHaveText('在 Chrome 開好網頁，這裡會自己更新')
  await expect(go(page)).toHaveText('開始')
})

test('a blank tab: the hint shows, the list reads itself about every second until the page is there, then stops', async ({ page }) => {
  const sim = await simulate(page, { tab: BLANK, plan: { kind: 'chrome', url: null, window: [640, 360] } })
  await open(page, 750)
  await expect(pop(page).locator('[data-plan="page"] input')).toHaveAttribute('placeholder', 'Blank tab')
  await go(page).click()
  await expect(pop(page).locator('[data-waiting]')).toHaveText('Open the page in Chrome. This list updates by itself')
  await expect(tabRow(page, 'B1')).toHaveAttribute('aria-checked', 'true')
  const before = sim.targetsAsked
  await page.waitForTimeout(3300)
  const asked = sim.targetsAsked - before
  expect(asked).toBeGreaterThanOrEqual(2)
  expect(asked).toBeLessThanOrEqual(4)
  await expect(pop(page).locator('[data-listing]')).toHaveCount(0) // it reads quietly: no flicker
  sim.tab = { id: 'B1', title: 'Toy game', url: 'https://example.test/game' }
  await expect(pop(page).locator('[data-waiting]')).toHaveCount(0, { timeout: 3000 })
  await expect(tabRow(page, 'B1')).toContainText('Toy game')
  await expect(tabRow(page, 'B1')).toHaveAttribute('aria-checked', 'true') // still the chosen one
  const settled = sim.targetsAsked
  await page.waitForTimeout(2500)
  expect(sim.targetsAsked).toBe(settled) // a page is there: it stops asking
})

test('the list stops reading itself when the box closes', async ({ page }) => {
  const sim = await simulate(page, { tab: BLANK })
  await open(page, 750)
  await go(page).click()
  await expect(pop(page).locator('[data-waiting]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  const asked = sim.targetsAsked
  await page.waitForTimeout(2500)
  expect(sim.targetsAsked).toBe(asked)
})

test('a declared page leaves no hint and no polling', async ({ page }) => {
  const sim = await simulate(page)
  await open(page, 750)
  await go(page).click()
  await expect(go(page)).toHaveText('Start')
  await expect(pop(page).locator('[data-waiting]')).toHaveCount(0)
  const asked = sim.targetsAsked
  await page.waitForTimeout(2500)
  expect(sim.targetsAsked).toBe(asked)
})

test('keys: Enter on the button and Ctrl+Enter open Chrome; Enter in the field looks at the port instead', async ({ page }) => {
  const sim = await simulate(page)
  const finds: string[] = []
  await page.route('**/api/chrome-port', async (route) => {
    if (route.request().method() === 'PUT') {
      finds.push(route.request().postData() ?? '')
      return route.fulfill({ status: 503, json: { error: 'no Chrome on debug port 12345' } })
    }
    return route.fulfill({ json: { port: sim.port, remembered: sim.remembered } })
  })
  await open(page, 750)
  await field(page).fill('12345')
  await field(page).press('Enter')
  await expect(pop(page).locator('[data-empty]')).toHaveText('No debug Chrome on port 12345')
  expect(finds).toEqual([JSON.stringify({ port: 12345 })])
  expect(sim.launches).toEqual([]) // looking is not launching
  await page.waitForTimeout(450) // past the key that opened the box
  await expect(go(page)).toBeEnabled() // a key does what the button would: nothing while it is off
  await pop(page).locator('[data-mode="safe"]').focus()
  await page.keyboard.press('Control+Enter')
  await expect(go(page)).toHaveText('Start')
  expect(sim.launches).toEqual([{ scenario: 'toy', port: 12345 }])
})

// -- motion -------------------------------------------------------------------------------------------------------

/** heights of `sel` over the next `ms`, one per frame */
/** the height of `sel` on every frame, until `ms` after its first change (the press may come late) */
function sample(page: Page, sel: string, ms: number): Promise<Sample[]> {
  return page.evaluate(
    ([s, t]) =>
      new Promise<{ t: number; v: number }[]>((done) => {
        const out: { t: number; v: number }[] = []
        const began = performance.now()
        let t0: number | null = null
        const tick = (at: number) => {
          out.push({ t: at, v: Math.round(document.querySelector(s)!.getBoundingClientRect().height) })
          if (t0 === null && out.at(-1)!.v !== out[0].v) t0 = performance.now()
          if (t0 === null ? performance.now() - began < 5000 : performance.now() - t0 < (t as number)) requestAnimationFrame(tick)
          else done(out)
        }
        tick(performance.now())
      }),
    [sel, ms] as const,
  )
}

test('motion: the box fades in and out, the area grows into the tabs, the error folds in and out', async ({ page }) => {
  const sim = await simulate(page)
  await page.setViewportSize({ width: 750, height: 800 })
  await openPanel(page, { width: 750, theme: 'light', scenario: 'toy' })
  await expect(play(page)).toBeEnabled()
  // opening: the box is not fully there on the first frame, and is by the end
  const opacity = page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const out: number[] = []
        const t0 = performance.now()
        const tick = () => {
          const el = document.querySelector('.p-popover')
          if (el) out.push(Number(getComputedStyle(el).opacity))
          if (performance.now() - t0 < 600) requestAnimationFrame(tick)
          else done(out)
        }
        tick()
      }),
  )
  await play(page).click()
  const seen = await opacity
  expect(Math.min(...seen)).toBeLessThan(1)
  expect(seen[seen.length - 1]).toBe(1)
  await expect(pop(page)).toBeVisible()
  await page.waitForTimeout(SETTLE)

  // the area: a launch swaps one block for another and the height travels between them
  await page.evaluate(() => {
    ;(window as unknown as { __anims: number }).__anims = 0
    const area = document.querySelector('.rsp-area')!
    new MutationObserver(() => {
      requestAnimationFrame(() => {
        const w = window as unknown as { __anims: number }
        w.__anims = Math.max(w.__anims, area.getAnimations().length)
      })
    }).observe(area, { childList: true, subtree: true })
  })
  await expect(go(page)).toBeEnabled() // or the sampling is over before the press gets through
  const grown = sample(page, '.rsp-area', 500)
  await go(page).click()
  await expect(go(page)).toHaveText('Start')
  const heights = await grown
  expect(ahead(heights, 180)).toBeLessThan(AHEAD) // it travelled, no jump
  expect(await page.evaluate(() => (window as unknown as { __anims: number }).__anims)).toBeGreaterThan(0)
  await page.waitForTimeout(SETTLE)

  // the error: the line folds open above the button and shut again, its words staying while it goes
  sim.next = { status: 503, json: { error: 'x', code: 'no_chrome' } }
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  sim.open = false
  await play(page).click()
  await expect(go(page)).toHaveText('Open Chrome')
  await expect(go(page)).toBeEnabled()
  const folding = sample(page, '.rsp-errw', 500)
  await go(page).click()
  await expect(said(page)).toBeVisible()
  const opening = await folding
  expect(opening[0].v).toBe(0)
  expect(ahead(opening, 180)).toBeLessThan(AHEAD)
  const shutting = sample(page, '.rsp-errw', 400)
  await field(page).fill('9000') // typing takes the sentence away
  const closing = await shutting
  await pop(page).locator('[data-mode="observe"]').focus() // Esc in the field puts the port back first
  expect(closing.at(-1)!.v).toBe(0)
  expect(ahead(closing, 180)).toBeLessThan(AHEAD)

  // closing the box: it is gone, not left half there
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
})

test('motion: a reduced-motion reader gets no travelling height and no spinning', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sim = await simulate(page)
  await open(page, 750)
  await page.waitForTimeout(SETTLE)
  await expect(go(page)).toBeEnabled()
  const grown = sample(page, '.rsp-area', 2000)
  sim.next = 'ok'
  await go(page).click()
  await expect(go(page)).toHaveText('Start')
  const heights = (await grown).map((s) => s.v)
  expect(heights[0]).not.toBe(heights[heights.length - 1]) // it did change
  expect(new Set(heights).size).toBe(2) // before, after: nothing in between
  await expect(pop(page).locator('.rsp-in')).toHaveCSS('animation-name', 'none')
})

// -- the declaration comes from the daemon --------------------------------------------------------------------

test('the page and size shown are the live scenario\'s: the daemon answers them for this scenario', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => {
    if (/\/api\/scenarios\/[^/]+\/launch$/.test(r.url())) asked.push(new URL(r.url()).pathname)
  })
  await page.route('**/api/targets', (route) => route.fulfill({ status: 503, json: { error: 'none' } }))
  allowFailedLoad(page, /\/api\/targets$/)
  await open(page, 750) // the real daemon: the toy scenario declares nothing, so a blank tab at its recorded view
  await expect(pop(page).locator('[data-plan="page"] input')).toHaveAttribute('placeholder', 'Blank tab')
  await expect(pop(page).locator('[data-plan="window"] input')).toHaveValue('640 × 360')
  expect(asked).toEqual(['/api/scenarios/toy/launch'])
})

test('a page and a size typed here are kept by the daemon, and the button beside each goes back to the default', async ({ page }) => {
  // the real daemon keeps them: a scenario of its own, so no other test sees the change
  await openPanel(page, { width: 1200, scenario: 'toy-versions' })
  allowFailedLoad(page, /\/api\/(targets|launch)$/)
  const row = (part: string) => pop(page).locator(`[data-plan="${part}"]`)
  const show = async () => {
    await expect(play(page)).toBeEnabled()
    await play(page).click()
    await expect(row('window').locator('input')).toBeEnabled()
  }
  await show()
  await expect(row('window').locator('[data-a="plan-reset"]')).toBeDisabled()
  await row('window').locator('input').fill('600x900')
  await row('page').locator('input').fill('example.test/mirror') // leaving the size saves it
  await page.keyboard.press('Enter')
  await expect(row('page').locator('input')).toHaveValue('https://example.test/mirror')
  await page.reload()
  await show()
  await expect(row('page').locator('input')).toHaveValue('https://example.test/mirror')
  await expect(row('window').locator('input')).toHaveValue('600 × 900')
  // the three actions are one column
  const x = await pop(page).locator('.rsp-row .rsp-pgo').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)))
  expect(x).toHaveLength(3)
  expect(new Set(x).size).toBe(1)
  await row('page').locator('[data-a="plan-reset"]').click()
  await row('window').locator('[data-a="plan-reset"]').click()
  await expect(row('window').locator('input')).toHaveValue('640 × 360')
  await expect(row('page').locator('input')).toHaveValue('')
  await page.reload()
  await show()
  await expect(row('window').locator('input')).toHaveValue('640 × 360')
})
