import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import SpanThumbs from './SpanThumbs.vue'

const span = { incident: 'toy-000010-unknown_state', from: 3, to: 10, state: 'menu', head: 'run/toy-0001/aa', gap: 6 }

function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(SpanThumbs, { props: { span, tail: 'run/toy-0001/zz', size: 'card' }, global: { plugins: [pinia, i18n] } })
}

beforeEach(() => {
  i18n.global.locale.value = 'zh-TW'
})

describe('SpanThumbs: an incident mark shows only its head and tail', () => {
  it('the head (最後認得, green) and the tail (卡住, red) with an ellipsis and the steps between, not clickable', () => {
    const w = make()
    const head = w.find('[data-end="head"]')
    const tail = w.find('[data-end="tail"]')
    expect(head.find('.sp-pic').classes()).toContain('ok')
    expect(tail.find('.sp-pic').classes()).toContain('bad')
    expect(head.text()).toContain('#3')
    expect(head.text()).toContain('最後認得')
    expect(tail.text()).toContain('#10')
    expect(tail.text()).toContain('卡住')
    expect(head.find('img').attributes('src')).toContain('aa')
    const mid = w.find('[data-mid]')
    expect(mid.text()).toBe('…6 步')
    expect(mid.find('button, a, [tabindex]').exists()).toBe(false)
    expect(w.findAll('img')).toHaveLength(2)
  })

  it('the head is the frame the story kept for the last recognised step, when it has one', async () => {
    const w = make()
    useAgent().story = { id: span.incident, steps: [{ seq: 3, state: 'menu', closest: null, action: null, click: null, changed: null, frame: 'run/toy-0001/own' }] }
    await w.vm.$nextTick()
    expect(w.find('[data-end="head"] img').attributes('src')).toContain('own')
  })
})
