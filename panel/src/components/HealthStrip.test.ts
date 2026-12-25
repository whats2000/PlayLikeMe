import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { DEFAULTS, useFrameKeep } from '../stores/frameKeep'
import { useToasts } from '../stores/toasts'
import HealthDot from './HealthDot.vue'
import HealthStrip from './HealthStrip.vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { RunStatus, UiRun } from '../api/contract'

/** the toy run, hosted (live) with this status; its steps ran on version `ran`, the scenario's live one is `live` */
function liveDoc(status: RunStatus | null, kind: 'live' | 'replay' | null = 'live', ran = 1, live = 1): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  Object.assign(d.run!, { status, kind })
  for (const st of d.run!.steps) st.version = ran
  d.versions = { ...d.versions, live, history: [] }
  return d
}

/** a run the viewed daemon does not host (its log shows no stop): the daemon's reason is `not running in this daemon` */
function elsewhereDoc(ran = 1, live = 2, id = 'toy-0001'): UiRun {
  const d = liveDoc(null, null, ran, live)
  Object.assign(d.run!, { id, reason: 'not running in this daemon' })
  return d
}

/** the dot (in the timeline row) and the bottom row, side by side as in the panel */
const Both = defineComponent({ components: { HealthDot, HealthStrip }, template: '<div><HealthDot /><HealthStrip /></div>' })

function make(initial: Record<string, unknown>, more: Record<string, unknown> = { run: { doc: liveDoc('running') } }) {
  const w = mount(Both, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: true, initialState: { connection: initial, ...more } }), i18n] },
  })
  return { w, c: useConnection() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T12:00:00'))
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('HealthStrip', () => {
  it('at rest renders dot and age only', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() - 4000 })
    expect(w.find('.hs-dot').exists()).toBe(true)
    expect(w.find('.hs-tx').text()).toBe('frame 4.0s')
    expect(w.find('.hs-ban').attributes('inert')).toBeDefined()
    await vi.advanceTimersByTimeAsync(2000)
    expect(w.find('.hs-tx').text()).toBe('frame 6.0s')
  })

  it('at rest with no step shows the dot alone', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: null })
    expect(w.find('.hs-tx').exists()).toBe(false)
  })

  it('offline shows last update and ticks', async () => {
    const { w } = make({ state: 'offline', lastUpdateAt: Date.now() })
    expect(w.find('.hs-ban').attributes('inert')).toBeUndefined()
    const before = w.find('.hs-ban').text()
    expect(before).toMatch(/12:00:00/)
    expect(before).toMatch(/0 s ago/)
    await vi.advanceTimersByTimeAsync(3000)
    const after = w.find('.hs-ban').text()
    expect(after).not.toBe(before)
    expect(after).toMatch(/3 s ago/)
  })

  it('a mismatch grows the strip with both versions', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.2.0' })
    expect(w.find('.hs-ban').attributes('inert')).toBeUndefined()
    expect(w.find('.hs-ban').text()).toContain('0.1.0')
    expect(w.find('.hs-ban').text()).toContain('0.2.0')
  })

  it('focusing the strip shows the versions', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' })
    expect(w.find('[role=tooltip]').exists()).toBe(false)
    ;(w.find('.hs').element as HTMLElement).focus()
    await w.vm.$nextTick()
    const tip = w.find('[role=tooltip]')
    expect(tip.text()).toContain('engine v0.1.0')
    expect(w.find('.hs').attributes('aria-describedby')).toBe(tip.attributes('id'))
    await w.find('.hs').trigger('blur')
    expect(w.find('[role=tooltip]').exists()).toBe(false)
  })

  it('hovering shows the tooltip too', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() })
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').exists()).toBe(true)
  })

  it('the ticking offline text is not in a live region; the announcement is stable', async () => {
    const { w } = make({ state: 'offline', lastUpdateAt: Date.now() })
    const live = w.find('[role=status]')
    expect(live.text()).toBe('Disconnected')
    expect(live.text()).not.toMatch(/\d+ s/)
    await vi.advanceTimersByTimeAsync(3000)
    expect(w.find('[role=status]').text()).toBe('Disconnected')
    expect(w.find('.hs-ban').element.closest('[role=status]')).toBeNull()
    expect(w.find('.hs-more').attributes('aria-live')).toBe('off')
  })

  it('shows never when no update has arrived', () => {
    const { w } = make({ state: 'offline', lastUpdateAt: null })
    expect(w.find('.hs-ban').text()).toContain('never')
  })

  it('the row shrinking after a reconnect keeps its last words, never a mismatch of equal versions', async () => {
    const { w, c } = make({ state: 'offline', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' })
    const before = w.find('.hs-more').text()
    expect(before).toMatch(/Disconnected/)
    c.state = 'online'
    await w.vm.$nextTick()
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    expect(w.find('.hs-more').text()).toBe(before)
    expect(w.find('.hs-more').text()).not.toMatch(/mismatch/i)
  })

  it('at rest with equal versions the hidden row holds no mismatch text', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' })
    expect(w.find('.hs-more').text()).not.toMatch(/mismatch/i)
  })

  it('the age shows only while the viewed run is hosted and running', () => {
    for (const doc of [liveDoc('stopped'), liveDoc('held'), liveDoc('running', null), null]) {
      const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() - 4000 }, { run: { doc } })
      expect(w.find('.hs-tx').exists()).toBe(false)
    }
  })

  it('a running run silent for over 10 s turns the dot amber, and the tip says how long', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() - 9000 })
    expect(w.find('.hs').attributes('data-tone')).toBe('ok')
    await vi.advanceTimersByTimeAsync(2000)
    expect(w.find('.hs').attributes('data-tone')).toBe('warn')
    expect(w.find('.hs-tx').text()).toBe('frame 11s')
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').text()).toContain('frame 11s')
  })

  it('a finished run on an older version: no row, the dot stays calm, its tip says what ▶ will use', async () => {
    for (const doc of [liveDoc('stopped', null, 1, 2), liveDoc(null, null, 1, 2)]) {
      const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() }, { run: { doc }, versions: { liveN: 2 } })
      expect(w.find('.hs-ban').classes()).not.toContain('on')
      expect(w.find('.hs').attributes('data-tone')).toBe('ok')
      expect(w.find('.hs').attributes('role')).toBeUndefined()
      await w.find('.hs').trigger('mouseenter')
      expect(w.find('[role=tooltip]').text()).toContain('This run used v1. ▶ starts the live v2')
      expect(w.find('[role=status]').text()).toBe('')
    }
  })

  it('a stopped run is history even when its log names the stop', () => {
    const d = liveDoc('stopped', null, 1, 2)
    d.run!.reason = 'stopped by the user'
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: d }, versions: { liveN: 2 } })
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    expect(w.find('.hs').attributes('data-tone')).toBe('ok')
  })

  it('a run still going here on an older version: no row, no yellow, no line in the tip (the version chip says it)', async () => {
    for (const status of ['running', 'held', 'paused', 'yielded'] as const) {
      const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() }, { run: { doc: liveDoc(status, 'live', 1, 2) }, versions: { liveN: 2 } })
      expect(w.find('.hs-ban').classes()).not.toContain('on')
      expect(w.find('.hs').attributes('data-tone')).toBe('ok')
      await w.find('.hs').trigger('mouseenter')
      expect(w.find('[role=tooltip]').text()).not.toContain('This run used')
      expect(w.find('[role=status]').text()).toBe('')
    }
  })

  it('a run another daemon hosts, still on an older version: the row says what to do, the dot is yellow', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: elsewhereDoc(1, 2) }, versions: { liveN: 2 } })
    expect(w.find('.hs-ban').classes()).toContain('on')
    expect(w.find('.hs-ban').attributes('inert')).toBeUndefined()
    expect(w.find('.hs-l').text()).toBe('This run is on another engine, still using v1. Stop it, then press ▶ to start again on v2')
    expect(w.find('.hs').attributes('data-tone')).toBe('warn')
    expect(w.find('.hs-ban button[data-a="restart"]').exists()).toBe(false)
    expect(w.find('[role=status]').text()).toBe(w.find('.hs-l').text())
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').text()).not.toContain('This run used')
  })

  it('another daemon\'s run on the live version needs nothing', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: elsewhereDoc(2, 2) }, versions: { liveN: 2 } })
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    expect(w.find('.hs').attributes('data-tone')).toBe('ok')
  })

  it('a rollback repeating the run version is not an older one, for another daemon\'s run too', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: elsewhereDoc(1, 3) }, versions: { liveN: 3, historyNow: [{ n: 3, same_as: 1, reason: 'rollback to v1', author: { kind: 'author', name: 'a' }, draft: null, at: null }] } })
    expect(w.find('.hs-ban').classes()).not.toContain('on')
  })

  it('a run on a version that a rollback repeats is not on an old version', () => {
    const d = liveDoc('running', 'live', 1, 3)
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() }, { run: { doc: d }, versions: { liveN: 3, historyNow: [{ n: 3, same_as: 1, reason: 'rollback to v1', author: { kind: 'author', name: 'a' }, draft: null, at: null }] } })
    expect(w.find('.hs-ban').classes()).not.toContain('on')
  })

  it('with no run going the tip says no game is connected', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: liveDoc('stopped') } })
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').text()).toContain('no game connected')
  })

  it.each([
    ['en', 'no game connected'],
    ['zh-TW', '沒有連著遊戲'],
    ['zh-CN', '没有连着游戏'],
    ['ja', 'ゲームに接続していません'],
  ])('the no-game tip in %s', async (lang, words) => {
    i18n.global.locale.value = lang as 'en'
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: liveDoc('stopped') } })
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').text()).toContain(words)
  })
})

describe('HealthStrip restart', () => {
  const differ = { state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.2.0' }
  const button = (w: ReturnType<typeof make>['w']) => w.find('.hs-ban button[data-a="restart"]')
  const settle = () => vi.advanceTimersByTimeAsync(0)

  beforeEach(() => {
    vi.spyOn(api, 'restart').mockResolvedValue({ restarting: true, version: '0.2.0' })
  })
  afterEach(() => vi.restoreAllMocks())

  it('the button is in the row only while the daemon and the disk differ', () => {
    expect(button(make(differ).w).exists()).toBe(true)
    expect(button(make({ ...differ, disk: '0.1.0' }).w).exists()).toBe(false)
    expect(button(make({ ...differ, state: 'offline' }).w).exists()).toBe(false)
    expect(button(make({ ...differ, disk: null }).w).exists()).toBe(false)
  })

  it('a run on an older version alone does not offer a restart: the daemon is on the disk version', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' }, { run: { doc: elsewhereDoc(1, 2) }, versions: { liveN: 2 } })
    expect(w.find('.hs-ban').classes()).toContain('on')
    expect(button(w).exists()).toBe(false)
  })

  it('it is a real button, its label and its tip say what it does', async () => {
    const { w } = make(differ)
    const b = button(w)
    expect(b.element.tagName).toBe('BUTTON')
    expect(b.attributes('type')).toBe('button')
    expect(b.text()).toBe('Restart')
    expect(b.find('svg').exists()).toBe(true)
    b.element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    const tip = document.querySelector('[role="tooltip"]')?.textContent ?? ''
    expect(tip).toContain('Restart the engine on the installed version')
    expect(tip).toContain('the run continues from the next step')
  })

  it('the labels in every language', () => {
    for (const [lang, label] of [['en', 'Restart'], ['zh-TW', '重新啟動'], ['zh-CN', '重新启动'], ['ja', '再起動']] as const) {
      i18n.global.locale.value = lang
      expect(button(make(differ).w).text()).toBe(label)
    }
  })

  it('a click posts, says the version it restarts on, and waits with a spinner', async () => {
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(api.restart).toHaveBeenCalledTimes(1)
    expect(useToasts().show).toHaveBeenCalledWith('engine restarting · v0.2.0')
    const b = button(w)
    expect(b.attributes('disabled')).toBeDefined()
    expect(b.attributes('aria-busy')).toBe('true')
    expect(b.find('.ls-ring').exists()).toBe(true)
    await b.trigger('click')
    expect(api.restart).toHaveBeenCalledTimes(1)
  })

  it('the toast says it in the panel language', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(useToasts().show).toHaveBeenCalledWith('引擎重新啟動中 · v0.2.0')
  })

  it('it stays busy through the drop and is free again when the connection returns on the old version', async () => {
    const { w, c } = make(differ)
    await button(w).trigger('click')
    await settle()
    c.state = 'offline'
    await w.vm.$nextTick()
    expect(button(w).exists()).toBe(false)
    c.state = 'online'
    await w.vm.$nextTick()
    const b = button(w)
    expect(b.exists()).toBe(true)
    expect(b.attributes('disabled')).toBeUndefined()
    expect(b.find('.ls-ring').exists()).toBe(false)
  })

  it('the row retracts when the versions match after the restart', async () => {
    const { w, c } = make(differ)
    await button(w).trigger('click')
    await settle()
    c.state = 'offline'
    await w.vm.$nextTick()
    c.state = 'online'
    c.daemon = '0.2.0'
    await w.vm.$nextTick()
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    expect(button(w).exists()).toBe(false)
  })

  it('a refusal is said with its reason and the button is free again', async () => {
    vi.spyOn(api, 'restart').mockRejectedValue(new ApiError(409, 'the daemon is already restarting'))
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(useToasts().show).toHaveBeenCalledWith('Could not restart the engine: the daemon is already restarting')
    const b = button(w)
    expect(b.attributes('disabled')).toBeUndefined()
    expect(b.find('.ls-ring').exists()).toBe(false)
  })

  it('no answer at all is said too', async () => {
    vi.spyOn(api, 'restart').mockRejectedValue(new TypeError('Failed to fetch'))
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(useToasts().show).toHaveBeenCalledWith('Could not restart the engine: Failed to fetch')
    expect(button(w).attributes('disabled')).toBeUndefined()
  })

  it('it never stays busy for good if the connection does not drop', async () => {
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(button(w).attributes('disabled')).toBeDefined()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(button(w).attributes('disabled')).toBeUndefined()
  })
})

describe('HealthStrip program updated', () => {
  const differ = { state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.1' }

  it('says the program is newer on disk, with both versions, and offers Restart; the word mismatch is gone', () => {
    const { w } = make(differ)
    expect(w.find('.hs-ban').classes()).toContain('on')
    expect(w.find('.hs-l').text()).toBe('Program updated: the engine is still running 0.1.0, installed is 0.1.1')
    expect(w.find('.hs-ban button[data-a="restart"]').exists()).toBe(true)
    expect(w.find('.hs').attributes('data-tone')).toBe('warn')
    expect(w.find('.hs-ban').text()).not.toMatch(/mismatch/i)
    expect(w.find('[role=status]').text()).toBe(w.find('.hs-l').text())
  })

  it('the short form is there for a narrow panel', () => {
    const { w } = make(differ)
    expect(w.find('.hs-s').text()).toBe('Program updated: still running 0.1.0, installed 0.1.1')
    expect(w.find('.hs-ban').classes()).toContain('short')
  })

  it('offline has no short form and no ×', () => {
    const { w } = make({ ...differ, state: 'offline' })
    expect(w.find('.hs-s').exists()).toBe(false)
    expect(w.find('.hs-ban').classes()).not.toContain('short')
    expect(w.find('.hs-fold').exists()).toBe(false)
  })
})

describe('HealthStrip fold', () => {
  const prog = { state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.1' }
  const oth = (id = 'toy-0001', ran = 1, live = 2) => ({ run: { doc: elsewhereDoc(ran, live, id) }, versions: { liveN: live } })
  const row = (w: ReturnType<typeof make>['w']) => w.find('.hs-ban')
  const fold = (w: ReturnType<typeof make>['w']) => w.find('.hs-fold')
  const dot = (w: ReturnType<typeof make>['w']) => w.find('.hs')

  it('a × ends the row for the two cases, never for offline', () => {
    expect(fold(make(prog).w).exists()).toBe(true)
    expect(fold(make({ state: 'online', lastUpdateAt: Date.now() }, oth()).w).exists()).toBe(true)
    expect(fold(make({ ...prog, state: 'offline' }).w).exists()).toBe(false)
    expect(fold(make({ state: 'offline', lastUpdateAt: Date.now() }, oth()).w).exists()).toBe(false)
  })

  it('the × is an icon-only button that says what it does and how to get back', async () => {
    const { w } = make(prog)
    const x = fold(w)
    expect(x.element.tagName).toBe('BUTTON')
    expect(x.attributes('type')).toBe('button')
    expect(x.text()).toBe('')
    expect(x.attributes('aria-label')).toBe('Fold')
    x.element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Fold: the yellow dot opens it again')
  })

  it('it is the last control in the row, after Restart', () => {
    const { w } = make(prog)
    const names = w.findAll('.hs-ban button').map((b) => b.classes().includes('hs-fold') ? 'fold' : b.attributes('data-a'))
    expect(names).toEqual(['restart', 'fold'])
  })

  it('folding retracts the row, keeps the dot yellow, moves focus to the dot and says the sentence in its tip', async () => {
    const { w } = make(prog)
    await fold(w).trigger('click')
    expect(row(w).classes()).not.toContain('on')
    expect(row(w).attributes('inert')).toBeDefined()
    expect(dot(w).attributes('data-tone')).toBe('warn')
    expect(document.activeElement).toBe(dot(w).element)
    await vi.advanceTimersByTimeAsync(0)
    const tip = w.find('[role=tooltip]').text()
    expect(tip).toContain('Program updated: the engine is still running 0.1.0, installed is 0.1.1')
    expect(tip).toContain('Click the yellow dot to open the row again (it has Restart)')
    // a screen reader is not told twice
    expect(w.find('[role=status]').text()).toBe('')
  })

  it('while it folds the row keeps its words', async () => {
    const { w } = make(prog)
    const said = w.find('.hs-l').text()
    await fold(w).trigger('click')
    expect(w.find('.hs-l').text()).toBe(said)
    expect(fold(w).exists()).toBe(true)
  })

  it('the folded dot is a button; click, Enter and Space open the row again', async () => {
    const { w } = make(prog)
    expect(dot(w).attributes('role')).toBeUndefined()
    expect(dot(w).attributes('aria-expanded')).toBeUndefined()
    for (const open of [
      () => dot(w).trigger('click'),
      () => dot(w).trigger('keydown', { key: 'Enter' }),
      () => dot(w).trigger('keydown', { key: ' ' }),
    ]) {
      await fold(w).trigger('click')
      expect(dot(w).attributes('role')).toBe('button')
      expect(dot(w).attributes('aria-expanded')).toBe('false')
      await open()
      expect(row(w).classes()).toContain('on')
      expect(dot(w).attributes('role')).toBeUndefined()
      expect(dot(w).attributes('aria-expanded')).toBeUndefined()
    }
  })

  it('Esc never folds or opens: it only hides the tip', async () => {
    const { w } = make(prog)
    await dot(w).trigger('mouseenter')
    expect(w.find('[role=tooltip]').exists()).toBe(true)
    await dot(w).trigger('keydown', { key: 'Escape' })
    expect(w.find('[role=tooltip]').exists()).toBe(false)
    expect(row(w).classes()).toContain('on')
    await fold(w).trigger('click')
    await dot(w).trigger('keydown', { key: 'Escape' })
    expect(row(w).classes()).not.toContain('on')
  })

  it('a program updated again on disk grows the row again by itself; the same version does not', async () => {
    const { w, c } = make(prog)
    await fold(w).trigger('click')
    c.disk = '0.1.1'
    await w.vm.$nextTick()
    expect(row(w).classes()).not.toContain('on')
    c.disk = '0.1.2'
    await w.vm.$nextTick()
    expect(row(w).classes()).toContain('on')
    expect(w.find('.hs-l').text()).toContain('0.1.2')
  })

  it('Restart pressed clears the fold, so a restart onto a still different disk shows the row', async () => {
    vi.spyOn(api, 'restart').mockResolvedValue({ restarting: true, version: '0.1.1' })
    const { w, c } = make(prog)
    await fold(w).trigger('click')
    await dot(w).trigger('click')
    await w.find('button[data-a="restart"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    expect(c.foldedProg).toBeNull()
    vi.restoreAllMocks()
  })

  it('another daemon\'s run folds for that run only', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, oth('toy-0001'))
    const run = (await import('../stores/run')).useRun()
    await fold(w).trigger('click')
    expect(row(w).classes()).not.toContain('on')
    expect(dot(w).attributes('data-tone')).toBe('warn')
    expect(w.find('[role=tooltip]').exists() ? w.find('[role=tooltip]').text() : '').not.toContain('This run used')
    run.doc = elsewhereDoc(1, 2, 'toy-0002')
    await w.vm.$nextTick()
    expect(row(w).classes()).toContain('on')
    expect(dot(w).attributes('role')).toBeUndefined()
    await fold(w).trigger('click')
    run.doc = elsewhereDoc(1, 2, 'toy-0001')
    await w.vm.$nextTick()
    expect(row(w).classes()).not.toContain('on')
    expect(dot(w).attributes('role')).toBe('button')
    const tip = (await (async () => { await dot(w).trigger('mouseenter'); return w.find('[role=tooltip]').text() })())
    expect(tip).toContain('This run is on another engine, still using v1')
    expect(tip).toContain('Click the yellow dot to open the row again')
    expect(tip).not.toContain('(it has Restart)')
  })

  it('a finished run, or one going here, has nothing to fold and its dot is no button', () => {
    for (const doc of [liveDoc('stopped', null, 1, 2), liveDoc('running', 'live', 1, 2)]) {
      const { w } = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc }, versions: { liveN: 2 } })
      expect(fold(w).exists()).toBe(false)
      expect(dot(w).attributes('role')).toBeUndefined()
    }
  })

  it('offline shows its own row over a folded case, and the fold is still there when the connection returns', async () => {
    const { w, c } = make(prog)
    await fold(w).trigger('click')
    c.state = 'offline'
    await w.vm.$nextTick()
    expect(row(w).classes()).toContain('on')
    expect(w.find('.hs-l').text()).toMatch(/Disconnected/)
    expect(fold(w).exists()).toBe(false)
    expect(dot(w).attributes('data-tone')).toBe('off')
    c.state = 'online'
    await w.vm.$nextTick()
    expect(row(w).classes()).not.toContain('on')
    expect(dot(w).attributes('data-tone')).toBe('warn')
    expect(dot(w).attributes('role')).toBe('button')
  })

  it('a fold lives in memory: a new page load shows a case that is still true again, nothing is written', async () => {
    const { w } = make(prog)
    await fold(w).trigger('click')
    expect(sessionStorage.length + localStorage.length).toBe(0)
    w.unmount()
    const again = make(prog)
    expect(row(again.w).classes()).toContain('on')
  })
})

describe('HealthStrip narrow', () => {
  afterEach(() => vi.unstubAllGlobals())
  const narrow = (matches: boolean) =>
    vi.stubGlobal('matchMedia', () => ({ matches, addEventListener() {}, removeEventListener() {} }))

  it('on a narrow panel the row\'s tip holds the full sentence', async () => {
    narrow(true)
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.1' })
    await w.vm.$nextTick()
    w.find('.hs-more').element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Program updated: the engine is still running 0.1.0, installed is 0.1.1')
  })

  it('on a wide one the sentence is already all there: no tip', async () => {
    narrow(false)
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.1' })
    w.find('.hs-more').element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })
})

describe('health words in every language', () => {
  const WORDS: Record<string, { prog: string; oth: string; old: string; fold: string }> = {
    'zh-TW': {
      prog: '程式已更新：引擎還在跑 0.1.0，已安裝的是 0.1.1',
      oth: '這次執行在別的引擎跑，還在用 v1。停止後按 ▶ 重新開始，才會用 v2',
      old: '這次執行用 v1，按 ▶ 開始會用上線中的 v2',
      fold: '收起：點黃點可再打開',
    },
    'zh-CN': {
      prog: '程序已更新：引擎还在运行 0.1.0，已安装的是 0.1.1',
      oth: '这次运行在别的引擎上，还在用 v1。停止后按 ▶ 重新开始，才会用 v2',
      old: '这次运行用 v1，按 ▶ 开始会用上线中的 v2',
      fold: '收起：点黄点可再打开',
    },
    ja: {
      prog: 'プログラムが更新されました：エンジンはまだ 0.1.0 で動作中、インストール済みは 0.1.1',
      oth: 'この実行は別のエンジンで動いていて、まだ v1 を使っています。止めてから ▶ で始め直すと v2 を使います',
      old: 'この実行は v1 でした。▶ で始めると公開中の v2 を使います',
      fold: '閉じる：黄色い点で開き直せます',
    },
    ko: {
      prog: '프로그램이 업데이트됨: 엔진은 아직 0.1.0 실행 중, 설치된 버전은 0.1.1',
      oth: '이 실행은 다른 엔진에서 돌고 있고 아직 v1 버전을 씁니다. 멈춘 뒤 ▶로 다시 시작하면 v2 버전을 씁니다',
      old: '이 실행은 v1 버전을 썼습니다. ▶로 시작하면 라이브 v2 버전을 씁니다',
      fold: '접기: 노란 점을 누르면 다시 열립니다',
    },
  }
  it.each(Object.keys(WORDS))('%s', async (lang) => {
    i18n.global.locale.value = lang as 'en'
    const want = WORDS[lang]
    expect(make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.1' }).w.find('.hs-l').text()).toBe(want.prog)
    const other = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: elsewhereDoc(1, 2) }, versions: { liveN: 2 } })
    expect(other.w.find('.hs-l').text()).toBe(want.oth)
    expect(other.w.find('.hs-fold').attributes('aria-label')).toBeTruthy()
    const done = make({ state: 'online', lastUpdateAt: Date.now() }, { run: { doc: liveDoc('stopped', null, 1, 2) }, versions: { liveN: 2 } })
    await done.w.find('.hs').trigger('mouseenter')
    expect(done.w.find('[role=tooltip]').text()).toContain(want.old)
    other.w.find('.hs-fold').element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(want.fold)
  })

  it('no language says "version mismatch" any more', async () => {
    const files = import.meta.glob('../i18n/locales/*.json', { eager: true, import: 'default' }) as Record<string, { health: Record<string, string> }>
    for (const [name, words] of Object.entries(files)) {
      expect(Object.values(words.health).filter((v) => /mismatch|版本不符|バージョン不一致|버전 불일치/i.test(v)), name).toEqual([])
      for (const gone of ['bannerMismatch', 'bannerOld', 'old']) expect(words.health, name).not.toHaveProperty(gone)
    }
  })
})

describe('HealthStrip: the frames fill the disk', () => {
  const GB = 1e9
  const usage = (u: Partial<{ used: number; protected: number; free: number; total: number; rate: number }> = {}) =>
    ({ used: 48.2 * GB, protected: 16.7 * GB, free: 45 * GB, total: 500 * GB, rate: 1, ...u })
  const online = { state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() }

  it('under 10 % free: a row says what the frames take and how much is left, and 整理 opens Advanced', async () => {
    const { w } = make(online, { run: { doc: liveDoc('running') }, frameKeep: { usage: usage() } })
    await vi.advanceTimersByTimeAsync(0)
    expect(w.find('.hs-ban').classes()).toContain('on')
    expect(w.find('.hs-l').text()).toBe('Recorded frames use 48.2 GB and the disk has 9% left')
    expect(w.find('.hs-s').text()).toBe('Frames 48.2 GB · disk 9% left')
    const keep = useFrameKeep()
    await w.find('[data-a="tidy"]').trigger('click')
    expect(keep.openAsked).toBe(1)
  })

  it('near the storage limit (90 % of it): the limit wording', async () => {
    const { w } = make(online, { run: { doc: liveDoc('running') }, frameKeep: { usage: usage({ free: 300 * GB }), settings: { ...DEFAULTS, limit_gb: 50 } } })
    await vi.advanceTimersByTimeAsync(0)
    expect(w.find('.hs-l').text()).toBe('Recorded frames use 48.2 GB, near your storage limit')
  })

  it('room enough: no row', async () => {
    const { w } = make(online, { run: { doc: liveDoc('running') }, frameKeep: { usage: usage({ free: 300 * GB }) } })
    await vi.advanceTimersByTimeAsync(0)
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    expect(w.find('[data-a="tidy"]').exists()).toBe(false)
  })

  it('× folds it into the dot, whose tip then says how to open it again', async () => {
    const { w } = make(online, { run: { doc: liveDoc('running') }, frameKeep: { usage: usage() } })
    await vi.advanceTimersByTimeAsync(0)
    await w.find('.hs-fold').trigger('click')
    expect(useFrameKeep().folded).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(w.find('.hs-ban').classes()).not.toContain('on')
  })
})
