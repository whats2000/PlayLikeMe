import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { useMarks } from '../stores/marks'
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

  it('a pick marks the step\'s frame and types a line in the composer, and sends nothing', async () => {
    const { w, agent, handoff } = await make()
    await openMenu(w)
    items()[3].querySelector<HTMLElement>('a, .p-menu-item-content')!.click()
    await flushPromises()
    expect(agent.text).toBe('@image1 Step #1 is really a transition (normal)')
    expect(agent.open).toBe(true)
    expect(useMarks().marks).toHaveLength(1)
    expect(handoff).not.toHaveBeenCalled()
  })

  it('a run that goes on leaves the menu open, and a pick is of the step it was opened on', async () => {
    const { w, run, agent } = await make()
    run.follow = true
    await openMenu(w)
    run.index = 3
    await flushPromises()
    await new Promise((r) => setTimeout(r, 300))
    expect(items()).toHaveLength(4)
    expect(items()[1].getAttribute('aria-disabled')).toBe('true') // still what step 1 was recognised as
    items()[3].querySelector<HTMLElement>('a, .p-menu-item-content')!.click()
    await flushPromises()
    expect(agent.text).toBe('@image1 Step #1 is really a transition (normal)')
  })

  it('going to another step closes the menu', async () => {
    const { w, run } = await make()
    await openMenu(w)
    expect(items().length).toBeGreaterThan(0)
    run.select(2)
    await flushPromises()
    await new Promise((r) => setTimeout(r, 300))
    expect(items()).toHaveLength(0)
  })
})
