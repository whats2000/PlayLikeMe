import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { UiNode } from '../api/contract'
import { i18n } from '../i18n'
import RuleConditions from './RuleConditions.vue'

const defs = [
  { node: 'core.find_template', params: {}, template: 'ok', as: null, irreversible: false },
  { node: 'core.read_text', params: {}, template: null, as: null, irreversible: false },
] as UiNode[]

const mounted: { unmount(): void }[] = []
function make(pending: boolean) {
  const w = mount(RuleConditions, { props: { defs, rule: null, pending }, attachTo: document.body, global: { plugins: [i18n, PrimeVue] } })
  mounted.push(w)
  return w
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('RuleConditions while the record has not come', () => {
  it('each row shows the spinner and the word Loading after 300 ms (the row has room), not a bare …', async () => {
    const w = make(true)
    expect(w.findAll('[role="status"]')).toHaveLength(0) // a quick load flashes nothing
    expect(w.findAll('.cd-v').map((x) => x.text())).toEqual(['', ''])
    await new Promise((r) => setTimeout(r, 350))
    const cells = w.findAll('.cd-v')
    expect(cells.map((x) => x.text())).toEqual(['Loading', 'Loading'])
    for (const c of cells) expect(c.find('[role="status"] .ls-ring').exists()).toBe(true)
    expect(w.text()).not.toContain('…')
  })

  it('a record that is not pending still says not reached, with no spinner', () => {
    const w = make(false)
    expect(w.findAll('.cd-v').map((x) => x.text())).toEqual(['not reached', 'not reached'])
    expect(w.find('[role="status"]').exists()).toBe(false)
  })
})
