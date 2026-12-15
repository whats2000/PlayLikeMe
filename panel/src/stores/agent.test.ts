import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { HandoffBody, UiRun } from '../api/contract'
import { TRANSITION } from '../domain/handoff'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useRun } from './run'
import { useSelection } from './selection'
import { useToasts } from './toasts'

function setup() {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  run.index = 0
  useConnection().state = 'online'
  const sent: HandoffBody[] = []
  const withdrawn: number[] = []
  vi.spyOn(api, 'handoff').mockImplementation(async (b) => {
    sent.push(b)
    return { id: 7 }
  })
  vi.spyOn(api, 'withdrawHandoff').mockImplementation(async (id) => {
    withdrawn.push(id)
    return { ok: true }
  })
  return { run, agent: useAgent(), toasts: useToasts(), sent, withdrawn }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => vi.restoreAllMocks())

describe('useAgent', () => {
  it('judgement shows only on its own step', () => {
    const { run, agent } = setup()
    run.select(1)
    agent.judge('result')
    expect(agent.here?.as).toBe('result')
    run.select(2)
    expect(agent.here).toBeNull()
    run.select(1)
    expect(agent.here?.as).toBe('result')
    // what the panel recognised rides along; a second pick replaces the first
    expect(agent.judgements).toEqual([{ seq: 1, as: 'result', was: 'list' }])
    agent.judge(TRANSITION)
    expect(agent.judgements).toEqual([{ seq: 1, as: TRANSITION, was: 'list' }])
    agent.drop(1)
    expect(agent.here).toBeNull()
    expect(agent.judgements).toEqual([])
  })

  it('undo withdraws and restores text', async () => {
    const { run, agent, toasts, withdrawn } = setup()
    run.select(1)
    agent.judge('menu')
    agent.open = true
    agent.text = 'look here'
    await agent.send()
    expect(agent.text).toBe('')
    expect(agent.open).toBe(false)
    expect(agent.judgements).toEqual([])
    expect(toasts.current?.text).toBe('Handed to the agent')
    expect(toasts.current?.label).toBe('Undo')
    toasts.current!.undo!()
    await flushPromises()
    expect(withdrawn).toEqual([7])
    expect(agent.text).toBe('look here')
    expect(agent.open).toBe(true)
    expect(agent.judgements).toEqual([{ seq: 1, as: 'menu', was: 'list' }])
  })

  it('sends exactly the preview, for this scenario', async () => {
    const { run, agent, sent } = setup()
    run.select(2)
    agent.text = 'why?'
    const shown = agent.preview
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(sent[0].prompt).toBe(shown)
    expect(sent[0].note).toBe('why?')
    expect(sent[0].scenario).toBe('toy')
    expect(sent[0].incident).toBeUndefined()
  })

  it('the preview follows the step, the selection and the words', () => {
    const { run, agent } = setup()
    run.select(1)
    const a = agent.preview
    expect(a).toContain('#1')
    run.select(2)
    expect(agent.preview).toContain('#2')
    useSelection().set([{ kind: 'state', id: 'result' }], { kind: 'state', id: 'result' })
    expect(agent.preview).toContain('state:result')
    agent.text = 'hello'
    expect(agent.preview).toContain('Author said: hello')
    expect(agent.where).toContain('#2')
  })

  it('nothing to send without words or a judgement', async () => {
    const { agent, sent } = setup()
    expect(agent.canSend).toBe(false)
    agent.text = '   '
    expect(agent.canSend).toBe(false)
    await agent.send()
    expect(sent).toEqual([])
    agent.judge('list')
    expect(agent.canSend).toBe(true)
  })

  it('offline: nothing is sent and the words stay', async () => {
    const { agent, sent } = setup()
    useConnection().state = 'offline'
    agent.text = 'x'
    expect(agent.canSend).toBe(false)
    await agent.send()
    expect(sent).toEqual([])
    expect(agent.text).toBe('x')
  })

  it('a refused send keeps the words and says why', async () => {
    const { agent, toasts } = setup()
    vi.mocked(api.handoff).mockRejectedValueOnce(new Error('nope'))
    agent.open = true
    agent.text = 'x'
    await agent.send()
    expect(agent.text).toBe('x')
    expect(agent.open).toBe(true)
    expect(toasts.current?.text).toContain('nope')
  })

  it('Debug with agent opens the composer on the stuck step, with its incident', () => {
    const { run, agent } = setup()
    run.select(0)
    agent.debug('it waited too long')
    expect(agent.open).toBe(true)
    expect(agent.text).toContain('it waited too long')
    // the toy run's incident is at its newest steps: the stuck run is looked at there
    expect(agent.incident).toBe('toy-000006-unknown_state')
    expect(agent.preview).toContain('toy-000006-unknown_state')
  })
})
