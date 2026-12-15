import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { TRANSITION } from '../domain/handoff'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useRun } from '../stores/run'
import JudgeMenu from './JudgeMenu.vue'

const mounted: { unmount(): void }[] = []
async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  run.index = 1 // recognised as `list`
  const handoff = vi.spyOn(api, 'handoff')
  const w = mount(JudgeMenu, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  return { w, run, agent: useAgent(), handoff }
}
const items = () => [...document.querySelectorAll<HTMLElement>('.jm [role="menuitem"]')]
async function openMenu(w: Awaited<ReturnType<typeof make>>['w']) {
  await w.find('button.jm-pick').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('JudgeMenu', () => {
  it('offers the states and Transition (normal); the recognised one is marked and cannot be picked', async () => {
    const { w } = await make()
    await openMenu(w)
    const texts = items().map((x) => x.textContent?.trim())
    expect(texts).toEqual(['menu', 'listrecognised', 'result', 'Transition (normal)'])
    expect(items()[1].getAttribute('aria-disabled')).toBe('true')
  })

  it('a pick is recorded on the agent store only, and the focus returns to the button', async () => {
    const { w, agent, handoff } = await make()
    await openMenu(w)
    items()[3].querySelector<HTMLElement>('a, .p-menu-item-content')!.click()
    await flushPromises()
    expect(agent.here).toMatchObject({ seq: 1, as: TRANSITION, was: 'list' })
    expect(handoff).not.toHaveBeenCalled()
    await nextTick()
    expect(document.activeElement).toBe(w.find('button.jm-pick').element)
  })

  it('a step change closes the menu', async () => {
    const { w, run } = await make()
    await openMenu(w)
    expect(items().length).toBeGreaterThan(0)
    run.select(2)
    await flushPromises()
    await new Promise((r) => setTimeout(r, 300))
    expect(items()).toHaveLength(0)
  })
})
