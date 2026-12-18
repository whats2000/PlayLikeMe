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
import { useMarks } from './marks'
import { useRun } from './run'
import { useSelection } from './selection'
import { useToasts } from './toasts'
import { thumbOf } from '../composables/markShot'

vi.mock('../composables/markShot', async (orig) => ({
  ...(await orig<typeof import('../composables/markShot')>()),
  thumbOf: vi.fn(async () => null),
}))
const PNG = 'data:image/png;base64,iVBORw0KGgo='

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

  describe('Debug with agent writes what the author would have: a whole-frame mark and a sentence about it', () => {
    const english = 'The game showed a screen this scenario does not know.'

    it('a stopped step: three lines in the panel language, the step\'s whole frame marked as @image1', () => {
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      expect(agent.text).toBe(
        `This run is stuck: ${english.replace(/\.$/, '')}.\n@image1 is the screen at step #6 when it stuck.\nFind out why and propose a fix.`,
      )
      const m = useMarks()
      expect(m.marks).toHaveLength(1)
      expect(m.marks[0].target).toEqual({
        kind: 'frame', frame: run.steps[6].frame, box: [0, 0, 640, 360], whole: true, step: 6,
      })
      expect(m.marks[0].place.seq).toBe(6)
      expect(agent.open).toBe(true)
    })

    it('a step that shows an earlier step\'s frame marks that frame, as the viewer would say it', () => {
      const { run, agent } = setup()
      run.select(5)
      agent.debug(null, english)
      const [m] = useMarks().marks
      expect(m.target).toMatchObject({ frame: run.steps[4].frame, step: 4 })
      expect(m.place.seq).toBe(5)
      expect(agent.text).toContain('step #5')
    })

    it('says it in zh-TW with the panel words, never the English sentence', () => {
      i18n.global.locale.value = 'zh-TW'
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english, '認不出畫面')
      expect(agent.text).toBe('這次執行卡住了：認不出畫面。\n@圖片1 是第 #6 步卡住時的畫面。\n請找出原因並提出修正。')
      expect(agent.text).not.toMatch(/[A-Za-z]{3,}/)
      // a sentence that already ends in a full stop gets no second one
      agent.text = ''
      useMarks().remove(1)
      agent.debug('toy-000006-unknown_state', english, '遊戲出現腳本不認得的畫面。')
      expect(agent.text.split('\n')[0]).toBe('這次執行卡住了：遊戲出現腳本不認得的畫面。')
    })

    it('the agent still gets the full English reason, in <where> and in the data, whatever the panel says', () => {
      i18n.global.locale.value = 'zh-TW'
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english, '認不出畫面')
      expect(agent.preview).toContain(`卡住的原因：#6 · ${english}`)
      expect((agent.context as { stop?: unknown }).stop).toEqual({ seq: 6, reason: english })
      // and the mark's picture goes as a whole frame, with the frame line of the step
      expect(agent.preview).toContain(`@圖片1: get_handoff_image(<id>, "mark 1") - `)
      expect(agent.preview).toContain(run.steps[6].frame!)
    })

    it('a step with no kept frame: no mark, and no line about an image', () => {
      const { run, agent } = setup()
      // the frames of the last steps were cleared
      run.doc!.run!.frame_ranges = [[0, 4, true], [5, 7, false]]
      run.select(5)
      agent.debug(null, english)
      expect(useMarks().marks).toEqual([])
      expect(agent.text).toBe(`This run is stuck: ${english.replace(/\.$/, '')}.\nFind out why and propose a fix.`)
    })

    it('from an incident, the incident\'s own step is marked, not the one shown', () => {
      const { run, agent } = setup()
      run.select(0)
      agent.debug('toy-000006-unknown_state', english)
      const [m] = useMarks().marks
      expect(m.target).toMatchObject({ kind: 'frame', whole: true, step: 6, frame: run.steps[6].frame })
      // going back to the mark takes the author to that step, not to a selection
      expect(m.place).toMatchObject({ seq: 6, items: [], primary: null })
      expect(agent.text).toContain('step #6')
    })

    it('a second press while the composer holds that mark adds no other, and keeps the words', () => {
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      const said = agent.text
      agent.debug('toy-000006-unknown_state', english)
      expect(useMarks().marks).toHaveLength(1)
      expect(agent.text).toBe(said)
    })

    it('words already typed stay; the mark is added as the next one, with a line of its own', () => {
      const { run, agent } = setup()
      run.select(6)
      agent.text = 'something I wrote'
      agent.debug('toy-000006-unknown_state', english)
      expect(agent.text).toBe('something I wrote\n@image1 ')
      expect(useMarks().marks.map((m) => m.n)).toEqual([1])
    })

    it('it is a mark like any other: Backspace takes the chip and the mark, Ctrl+Z puts them back', () => {
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      const marks = useMarks()
      const said = agent.text
      marks.remove(1)
      expect(marks.marks).toEqual([])
      expect(agent.text).not.toContain('@image1')
      expect(marks.undo()).not.toBeNull()
      expect(agent.text).toBe(said)
      expect(marks.marks).toHaveLength(1)
    })

    it('sent, it carries the picture of the mark and the English reason; 復原 brings the reason back', async () => {
      const { run, agent, sent, toasts } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      useMarks().kept[0].thumb = PNG
      await agent.send()
      expect(sent).toHaveLength(1)
      expect(sent[0].pictures).toEqual([{ n: 1, png: PNG.split(',')[1] }])
      expect(sent[0].prompt).toContain(`Stopped because: #6 · ${english}`)
      expect((sent[0].context as { stop?: unknown }).stop).toEqual({ seq: 6, reason: english })
      // sent: nothing of it is left in the composer
      expect((agent.context as { stop?: unknown }).stop).toBeUndefined()
      toasts.latest!.undo!()
      await flushPromises()
      expect((agent.context as { stop?: unknown }).stop).toEqual({ seq: 6, reason: english })
    })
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
  it('marks go with the handoff: in the context with their address, the preview, and each one\'s own picture; 復原 brings them back', async () => {
    const { run, agent, sent, toasts } = setup()
    const marks = useMarks()
    vi.mocked(thumbOf).mockResolvedValueOnce(PNG)
    run.select(2)
    agent.text = 'stuck'
    marks.start()
    marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
    marks.pick({ kind: 'frame', frame: 'toy-0001/000002.png', box: [1, 2, 3, 4] })
    marks.setNote(2, 'this frame')
    marks.stop()
    await flushPromises()
    // marks alone are something to send
    expect(agent.hasSomething).toBe(true)
    expect(agent.preview).toContain('@image1 (state “menu” · states.menu)')
    expect(agent.preview).toContain('@image2 (box on frame toy-0001/000002.png, frame px [1, 2, 3, 4] · get_frame("toy-0001/000002.png", box=[1, 2, 3, 4])) this frame')
    await agent.send()
    expect(sent).toHaveLength(1)
    const [b] = sent
    // no picture of the whole panel: each mark's own (the frame mark has none here)
    expect(b).not.toHaveProperty('screenshot')
    expect(b.pictures).toEqual([{ n: 1, png: 'iVBORw0KGgo=' }])
    expect((b.context as { marks: { n: number; target: { kind: string }; address: string }[] }).marks.map((m) => [m.n, m.target.kind, m.address])).toEqual([
      [1, 'node', 'states.menu'],
      [2, 'frame', 'get_frame("toy-0001/000002.png", box=[1, 2, 3, 4])'],
    ])
    expect(marks.marks).toEqual([])
    toasts.latest!.undo!()
    await flushPromises()
    expect(marks.marks.map((m) => [m.n, m.text, !!m.thumb])).toEqual([
      [1, '', true],
      [2, 'this frame', false],
    ])
  })

  it('a mark\'s address knows what the panel showed when it was made: the step, the inspected thing, the level, the run\'s stop and the versions', async () => {
    const { run, agent } = setup()
    const marks = useMarks()
    const sel = useSelection()
    run.select(2)
    const seq = run.steps[2].seq
    sel.set([{ kind: 'state', id: 'menu' }], { kind: 'state', id: 'menu' })
    marks.pick({ kind: 'dom', ref: 'inspector-header', name: 'menu state' })
    sel.set([], null)
    marks.pick({ kind: 'dom', ref: 'section:Rules 2', name: 'Rules 2' })
    marks.pick({ kind: 'dom', ref: 'status', name: 'Stopped' })
    marks.pick({ kind: 'dom', ref: 'breadcrumb', name: 'toy' })
    // a frame of an earlier step, shown at this one
    marks.pick({ kind: 'frame', frame: 'f1', box: [0, 0, 640, 360], whole: true, step: run.steps[1].seq })
    await flushPromises()
    const addr = (agent.context.marks as { address: string | null }[]).map((m) => m.address)
    expect(addr).toEqual([
      'states.menu',
      `get_step("${run.doc!.run!.id}", ${seq})`,
      'get_status(); stopped: stopped by the author',
      `scenario ${run.doc!.scenario.id}`,
      `get_frame("f1") · get_step("${run.doc!.run!.id}", ${run.steps[1].seq}) · shown at #${seq}, frame from #${run.steps[1].seq}`,
    ])
  })

  it('a handoff without marks sends no pictures and takes none', async () => {
    const { agent, sent } = setup()
    vi.mocked(thumbOf).mockClear()
    agent.text = 'just words'
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('pictures')
    expect(sent[0]).not.toHaveProperty('screenshot')
    expect(vi.mocked(thumbOf)).not.toHaveBeenCalled()
  })

  it('a mark still without a picture gets one as it is sent', async () => {
    const { agent, sent } = setup()
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    vi.mocked(thumbOf).mockResolvedValueOnce(PNG)
    await agent.send()
    expect(sent[0].pictures).toEqual([{ n: 1, png: 'iVBORw0KGgo=' }])
  })

  it('a picture over 8 MB is left out: the handoff goes without it and says so', async () => {
    const { agent, sent, toasts } = setup()
    // base64 of a little over 8 MB of PNG
    vi.mocked(thumbOf).mockResolvedValueOnce(`data:image/png;base64,${'A'.repeat(Math.ceil((8 * 1024 * 1024 + 10) / 3) * 4)}`)
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('pictures')
    expect(toasts.latest!.text).toBe('Sent without the picture of @image1: it was over 8 MB')
    expect(toasts.latest!.undo).not.toBeNull()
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
