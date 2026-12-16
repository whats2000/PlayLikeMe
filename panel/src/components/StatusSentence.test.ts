import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { i18n } from '../i18n'
import type { Status } from '../domain/status'
import StatusSentence from './StatusSentence.vue'

const mounted: { unmount(): void }[] = []
function make(status: Status) {
  const w = mount(StatusSentence, { attachTo: document.body, props: { status }, global: { plugins: [i18n] } })
  mounted.push(w)
  return w
}
beforeEach(() => { i18n.global.locale.value = 'en' })
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

const wait = (elapsedMs: number): Status => ({ kind: 'waiting', reason: '', wait: { state: 'list', elapsedMs, limitMs: 10000 } })

describe('StatusSentence', () => {
  it('waiting reads the target in bold and the seconds in grey, to the 0.1 s', () => {
    const w = make(wait(3200))
    expect(w.find('.st-tx').text()).toBe('Waiting for list')
    expect(w.find('.st-why').text()).toBe('· 3.2s / 10s')
    expect(w.find('.st-sh').text()).toBe('3/10s')
  })

  it('the seconds follow the status live', async () => {
    const w = make(wait(3200))
    await w.setProps({ status: wait(3300) })
    expect(w.find('.st-why').text()).toBe('· 3.3s / 10s')
  })

  it('a stopped run says why; the short form keeps only a short reason', () => {
    const w = make({ kind: 'stopped', reason: 'stopped by the author' })
    expect(w.find('.st-tx').text()).toBe('Stopped')
    expect(w.find('.st-why').text()).toBe('· stopped by you')
    expect(w.find('.st-sh').text()).toBe('')
  })

  it('the daemon\'s fixed reasons are panel words and follow the language; others are shown as given', async () => {
    const w = make({ kind: 'stopped', reason: 'not running in this daemon' })
    expect(w.find('.st-why').text()).toBe('· not running in this daemon')
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(w.find('.st-why').text()).not.toMatch(/[A-Za-z]/)
    i18n.global.locale.value = 'zh-TW'
    await nextTick()
    expect(w.find('.st-why').text()).toBe('· 不在這個 daemon 執行')
    expect(make({ kind: 'stopped', reason: '自訂的說明' }).find('.st-why').text()).toBe('· 自訂的說明')
  })

  it('a run stopped for a daemon restart says so in the panel language', async () => {
    const w = make({ kind: 'stopped', reason: 'restart' })
    expect(w.find('.st-why').text()).toBe('· daemon restarted')
    for (const [lang, said] of [['zh-TW', '· daemon 重新啟動'], ['zh-CN', '· daemon 重新启动'], ['ja', '· daemon の再起動']] as const) {
      i18n.global.locale.value = lang
      await nextTick()
      expect(w.find('.st-why').text()).toBe(said)
    }
  })

  it('a raw English reason says the reason is in the tip, and the tip has it', async () => {
    const w = make({ kind: 'failed', reason: 'the tab closed' })
    expect(w.find('.st-why').text()).toBe('· reason in the tip')
    w.find<HTMLElement>('.st').element.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    expect(w.find('[role="tooltip"]').text()).toContain('the tab closed')
  })

  it('a timed-out wait is failed and says the wait ran past its limit', () => {
    const w = make({ kind: 'failed', reason: 'wait timed out', wait: { state: 'list', elapsedMs: 10000, limitMs: 10000 } })
    expect(w.find('.st-tx').text()).toBe('Failed')
    expect(w.find('.st-why').text()).toContain('past its limit')
  })

  it('running names the state', () => {
    expect(make({ kind: 'running', reason: 'menu' }).find('.st-why').text()).toBe('· in menu')
  })

  it('no run says so', () => {
    const w = make({ kind: 'idle', reason: '' })
    expect(w.find('.st-tx').text()).toBe('No run')
    expect(w.attributes('data-k')).toBe('idle')
  })

  it('the tooltip opens on focus, carries the full sentence and updates live', async () => {
    const w = make(wait(3200))
    expect(w.find('[role="tooltip"]').exists()).toBe(false)
    w.find<HTMLElement>('.st').element.focus()
    await nextTick()
    const tip = w.find('[role="tooltip"]')
    expect(tip.text()).toBe('Waiting for list: 3.2s elapsed, limit 10s')
    expect(w.find('.st').attributes('aria-describedby')).toBe(tip.attributes('id'))
    await w.setProps({ status: wait(3400) })
    expect(w.find('[role="tooltip"]').text()).toContain('3.4s')
    w.find<HTMLElement>('.st').element.blur()
    await nextTick()
    expect(w.find('[role="tooltip"]').exists()).toBe(false)
  })

  it('Esc closes an open tooltip and stops there; with none open it passes on', async () => {
    const w = make(wait(3200))
    const seen: KeyboardEvent[] = []
    const on = (e: Event) => seen.push(e as KeyboardEvent)
    document.body.addEventListener('keydown', on)
    const st = w.find<HTMLElement>('.st')
    await st.trigger('keydown', { key: 'Escape' })
    expect(seen).toHaveLength(1)
    st.element.focus()
    await nextTick()
    expect(w.find('[role="tooltip"]').exists()).toBe(true)
    await st.trigger('keydown', { key: 'Escape' })
    expect(seen).toHaveLength(1)
    expect(w.find('[role="tooltip"]').exists()).toBe(false)
    document.body.removeEventListener('keydown', on)
  })

  it('the tooltip sits outside the clipped sentence', async () => {
    const w = make(wait(3200))
    w.find<HTMLElement>('.st').element.focus()
    await nextTick()
    expect(w.find('.st').find('[role="tooltip"]').exists()).toBe(false)
    expect(w.find('[role="tooltip"]').exists()).toBe(true)
  })

  it('a kind change keeps the old words until they have slid out', async () => {
    const w = make({ kind: 'running', reason: 'menu' })
    await w.setProps({ status: { kind: 'stopped', reason: '' } })
    await nextTick()
    expect(w.find('.st-tx').text()).toContain('Stopped')
    expect(w.element.querySelectorAll('.stv').length).toBeGreaterThanOrEqual(1)
  })

  it('translates the words', () => {
    i18n.global.locale.value = 'zh-TW'
    expect(make(wait(3200)).find('.st-tx').text()).toBe('等待 list')
  })
})
