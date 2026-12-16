import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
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
    expect(tip.text()).toContain('daemon v0.1.0')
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

  it('a run on an older version than the live one grows the row and names both', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() }, { run: { doc: liveDoc('running', 'live', 1, 2) }, versions: { liveN: 2 } })
    expect(w.find('.hs-ban').classes()).toContain('on')
    expect(w.find('.hs-more').text()).toBe('Version mismatch: running v1, newest v2')
    expect(w.find('.hs').attributes('data-tone')).toBe('warn')
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').text()).toContain('running v1, newest v2')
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
  const button = (w: ReturnType<typeof make>['w']) => w.find('.hs-ban button')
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
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' }, { run: { doc: liveDoc('running', 'live', 1, 2) }, versions: { liveN: 2 } })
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
    expect(tip).toContain('Restart the daemon on the version on disk')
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
    expect(useToasts().show).toHaveBeenCalledWith('daemon restarting · v0.2.0')
    const b = button(w)
    expect(b.attributes('disabled')).toBeDefined()
    expect(b.attributes('aria-busy')).toBe('true')
    expect(b.find('.hs-spin').exists()).toBe(true)
    await b.trigger('click')
    expect(api.restart).toHaveBeenCalledTimes(1)
  })

  it('the toast says it in the panel language', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(useToasts().show).toHaveBeenCalledWith('daemon 重新啟動中 · v0.2.0')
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
    expect(b.find('.hs-spin').exists()).toBe(false)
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
    expect(useToasts().show).toHaveBeenCalledWith('Could not restart the daemon: the daemon is already restarting')
    const b = button(w)
    expect(b.attributes('disabled')).toBeUndefined()
    expect(b.find('.hs-spin').exists()).toBe(false)
  })

  it('no answer at all is said too', async () => {
    vi.spyOn(api, 'restart').mockRejectedValue(new TypeError('Failed to fetch'))
    const { w } = make(differ)
    await button(w).trigger('click')
    await settle()
    expect(useToasts().show).toHaveBeenCalledWith('Could not restart the daemon: Failed to fetch')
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
