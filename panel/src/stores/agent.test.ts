import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { HandoffBody, UiRun } from '../api/contract'
import { TRANSITION } from '../domain/handoff'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useMarks } from './marks'
import { useRun } from './run'
import { useSelection } from './selection'
import { useToasts } from './toasts'
import { panelShot } from '../composables/markShot'

vi.mock('../composables/markShot', () => ({
  thumbOf: vi.fn(async () => null),
  panelShot: vi.fn(async () => 'iVBORw0KGgo='),
  SHOT_MAX: 8 * 1024 * 1024,
  shotScale: vi.fn(() => 1),
}))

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
    expect(agent.judgements).toMatchObject([{ seq: 1, as: 'result', was: 'list' }])
    agent.judge(TRANSITION)
    expect(agent.judgements).toMatchObject([{ seq: 1, as: TRANSITION, was: 'list' }])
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
    expect(toasts.latest?.text).toBe('Handed to the agent')
    expect(toasts.latest?.label).toBe('Undo')
    toasts.latest!.undo!()
    await flushPromises()
    expect(withdrawn).toEqual([7])
    expect(agent.text).toBe('look here')
    expect(agent.open).toBe(true)
    expect(agent.judgements).toMatchObject([{ seq: 1, as: 'menu', was: 'list' }])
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

  it('sends exactly the preview also when the clock has moved on since it was shown (its time too)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-15T08:30:00.900Z'))
      const { run, agent, sent } = setup()
      run.select(2)
      agent.text = 'why?'
      const shown = agent.preview
      vi.setSystemTime(new Date('2026-12-15T08:30:02.100Z'))
      await agent.send()
      expect(sent[0].prompt).toBe(shown)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the preview follows the step, the selection and the words', () => {
    const { run, agent } = setup()
    run.select(1)
    const a = agent.preview
    expect(a).toContain('#1')
    run.select(2)
    expect(agent.preview).toContain('#2')
    useSelection().set([{ kind: 'state', id: 'result' }], { kind: 'state', id: 'result' })
    expect(agent.preview).toContain('state “result”')
    agent.text = 'hello'
    expect(agent.preview).toContain('<author_request>\nhello\n</author_request>')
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
    expect(toasts.latest?.text).toContain('nope')
  })

  it('a send lost to a drop says it may have been sent, not that it failed', async () => {
    const { agent, toasts } = setup()
    vi.mocked(api.handoff).mockImplementationOnce(async () => {
      useConnection().state = 'offline'
      throw new TypeError('Failed to fetch')
    })
    agent.open = true
    agent.text = 'x'
    await agent.send()
    expect(agent.text).toBe('x')
    expect(toasts.latest?.text).toBe('Offline: it may have been handed to the agent; check before sending it again')
  })

  it('Debug with agent opens the composer with the incident attached and the where-line says so', () => {
    const { run, agent } = setup()
    run.select(0)
    agent.debug('toy-000006-unknown_state', 'The screen is unknown.')
    expect(agent.open).toBe(true)
    expect(agent.text).toContain('The screen is unknown.')
    expect(agent.incident).toBe('toy-000006-unknown_state')
    expect(agent.preview).toContain('toy-000006-unknown_state')
    expect(agent.where).toContain('toy-000006-unknown_state')
    // the step looked at stays where the author put it
    expect(run.index).toBe(0)
  })

  it('a stuck run says stuck, with its reason, in Run status (as the title bar), and names the run in words', () => {
    const { agent } = setup()
    agent.runStatus = { kind: 'failed', reason: '', wait: { state: 'list', elapsedMs: 2500, limitMs: 2000 } }
    const lines = agent.preview.split('\n')
    const i = lines.findIndex((l) => l.startsWith('Run status: '))
    expect(lines[i]).toBe('Run status: Failed · wait ran past its limit')
    expect(lines[i + 1]).toBe('Run: #0001 (Observe)')
  })

  it('This step carries the time since the start and the deciding rule against its bar', async () => {
    const { run, agent } = setup()
    run.select(1)
    await flushPromises()
    expect(agent.preview).toContain('<step seq="1">\n#1 · 0.1s since the start · list · fired “pick_row_1” 1.00 / 0.9 → result\n</step>')
    run.select(4)
    await flushPromises()
    expect(agent.preview).toContain('<step seq="4">\n#4 · 0.4s since the start · unknown screen · closest “close_popup” 0.03 / 0.9\n</step>')
  })

  it('the judged steps\' frames go with them', () => {
    const { run, agent } = setup()
    run.select(1)
    agent.judge('menu')
    run.select(2)
    const j = (agent.context.judgements as { seq: number; frameRef?: string | null; frameState?: string }[])[0]
    expect(j.frameState).toBe('kept')
    expect(j.frameRef).toBe(run.steps[1].frame)
    expect(agent.preview).toContain(`\nframe #1 ${run.steps[1].frame}\n`)
  })

  it('the selection is named by kind', () => {
    const { agent } = setup()
    useSelection().set([{ kind: 'state', id: 'result' }], { kind: 'state', id: 'result' })
    expect(agent.preview).toContain('selected state “result”')
  })

  it('復原 says when the handoff is taken back', async () => {
    const { agent, toasts } = setup()
    agent.text = 'first'
    await agent.send()
    toasts.latest!.undo!()
    await flushPromises()
    expect(toasts.latest!.text).toBe('Taken back')
  })

  it('復原 puts the words back before anything typed since', async () => {
    const { agent, toasts } = setup()
    agent.text = 'first'
    await agent.send()
    const undo = toasts.latest!.undo!
    agent.text = 'second'
    undo()
    await flushPromises()
    expect(agent.text).toBe('first\nsecond')
  })
  it('marks go with the handoff: in the context, the preview and a screenshot; 復原 brings them back', async () => {
    const { run, agent, sent, toasts } = setup()
    const marks = useMarks()
    run.select(2)
    agent.text = 'stuck'
    marks.start()
    marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
    marks.pick({ kind: 'frame', frame: 'toy-0001/000002.png', box: [1, 2, 3, 4] })
    marks.setNote(2, 'this frame')
    marks.stop()
    // marks alone are something to send
    expect(agent.hasSomething).toBe(true)
    expect(agent.preview).toContain('@image2 (box on frame toy-0001/000002.png, frame px [1, 2, 3, 4]) this frame')
    await agent.send()
    expect(sent).toHaveLength(1)
    const [b] = sent
    expect(b.screenshot).toBe('iVBORw0KGgo=')
    expect((b.context as { marks: { n: number; target: { kind: string } }[] }).marks.map((m) => [m.n, m.target.kind])).toEqual([
      [1, 'node'],
      [2, 'frame'],
    ])
    expect(marks.marks).toEqual([])
    toasts.latest!.undo!()
    await flushPromises()
    expect(marks.marks.map((m) => [m.n, m.text])).toEqual([
      [1, ''],
      [2, 'this frame'],
    ])
  })

  it('every handoff carries the panel screenshot, marks or not', async () => {
    const { agent, sent } = setup()
    agent.text = 'just words'
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(sent[0].screenshot).toBe('iVBORw0KGgo=')
  })

  it('the screenshot says its scale (px per css px), so the daemon cuts each mark where it was; none without a screenshot', async () => {
    const shot = await import('../composables/markShot')
    vi.mocked(shot.shotScale).mockReturnValue(1.25)
    onTestFinished(() => void vi.mocked(shot.shotScale).mockReturnValue(1))
    const { agent, sent } = setup()
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await agent.send()
    expect((sent[0].context as { shot_scale?: number }).shot_scale).toBe(1.25)
    vi.mocked(panelShot).mockResolvedValueOnce(null)
    agent.text = 'just words'
    await agent.send()
    expect(sent[1].screenshot).toBeUndefined()
    expect((sent[1].context as { shot_scale?: number }).shot_scale).toBeUndefined()
  })

  it('a screenshot over 8 MB is left out: the handoff goes without it and says so', async () => {
    const { agent, sent, toasts } = setup()
    // base64 of a little over 8 MB of PNG
    vi.mocked(panelShot).mockResolvedValueOnce('A'.repeat(Math.ceil((8 * 1024 * 1024 + 10) / 3) * 4))
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(sent[0].screenshot).toBeUndefined()
    expect(toasts.latest!.text).toBe('Sent without the screenshot: it was over 8 MB')
    expect(toasts.latest!.undo).not.toBeNull()
  })
  it('a screenshot that cannot be drawn: the handoff goes without it and says so', async () => {
    const { agent, sent, toasts } = setup()
    vi.mocked(panelShot).mockResolvedValueOnce(null)
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(toasts.latest!.text).toBe('Sent without the screenshot: it could not be drawn')
  })
  it('Ctrl+Z after a send brings nothing back (復原 is the way back)', async () => {
    const { agent } = setup()
    const marks = useMarks()
    agent.text = 'sent words'
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await agent.send()
    expect(agent.text).toBe('')
    expect(marks.undo()).toBeNull()
    expect(agent.text).toBe('')
    expect(marks.marks).toEqual([])
  })
  it('復原 after new marks: the marks brought back count on after the new ones, no number twice', async () => {
    const { agent, toasts } = setup()
    const marks = useMarks()
    agent.text = 'old'
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await agent.send()
    marks.pick({ kind: 'dom', ref: 'log:1', name: 'row' })
    toasts.latest!.undo!()
    await flushPromises()
    expect(marks.marks.map((m) => [m.n, m.target.kind === 'dom' ? m.target.ref : ''])).toEqual([
      [1, 'log:1'],
      [2, 'timeline'],
    ])
    expect(agent.text).toBe('old\n@image2 \n@image1 ')
  })
})
