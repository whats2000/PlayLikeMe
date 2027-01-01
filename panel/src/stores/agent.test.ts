import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { HandoffBody, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useInbox } from './inbox'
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
  // the send toast's 復原 (the inbox's undo route: withdraws the new item)
  vi.spyOn(api, 'undoSend').mockImplementation(async (id) => {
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
  describe('every handoff says what is set on this computer above the scenario', () => {
    const plan = (window: [number, number], url: string | null = null) => ({ kind: 'chrome' as const, url, window, default: { url: null, window: [640, 360] as [number, number] } })
    const runtimeOf = (prompt: string | undefined) => /<runtime [^>]*>\n([\s\S]*?)\n<\/runtime>/.exec(prompt ?? '')?.[1].split('\n') ?? null

    it('a send waits for it, so it is there though 預覽 was built before it came', async () => {
      const { agent, sent } = setup()
      let come!: (p: ReturnType<typeof plan>) => void
      vi.spyOn(api, 'launchPlan').mockImplementation(() => new Promise((r) => (come = r)))
      agent.open = true
      agent.text = 'look'
      await flushPromises()
      expect(runtimeOf(agent.preview)).toBeNull()
      const going = agent.send()
      await flushPromises()
      expect(sent).toHaveLength(0)
      come(plan([481, 643], 'https://example.com/'))
      await going
      expect(runtimeOf(sent[0].prompt)).toEqual(['Window size: 481 × 643 (the scenario\'s own: 640 × 360)', 'Page opened: https://example.com/ (the scenario\'s own: none)'])
    })

    it('a draft sent back has it too', async () => {
      const { agent } = setup()
      vi.spyOn(api, 'launchPlan').mockResolvedValue(plan([481, 643]))
      const reject = vi.spyOn(api, 'reject').mockResolvedValue({ ok: true })
      useInbox().returnDraft(2)
      await flushPromises()
      await agent.send()
      const body = reject.mock.calls[0][3]!
      expect(body.prompt).toMatch(/^<handoff [\s\S]*<\/handoff>$/)
      expect(runtimeOf(body.prompt)).toEqual(['Window size: 481 × 643 (the scenario\'s own: 640 × 360)'])
    })

    it('the same as the scenario\'s, or not to be read: no section, and the send goes', async () => {
      const { agent, sent } = setup()
      vi.spyOn(api, 'launchPlan').mockResolvedValueOnce(plan([640, 360])).mockRejectedValue(new Error('gone'))
      for (const words of ['one', 'two']) {
        agent.open = true
        agent.text = words
        await flushPromises()
        await agent.send()
      }
      expect(sent.map((b) => runtimeOf(b.prompt))).toEqual([null, null])
    })

    it('a run setting of this computer is said with the scenario\'s own; one that is the same is not', async () => {
      const { agent, sent } = setup()
      const own = { resume_after_idle_ms: 60000, frame_stall_ms: 5000, unknown_grace_ms: 3000 }
      vi.spyOn(api, 'launchPlan').mockResolvedValue(plan([640, 360]))
      vi.spyOn(api, 'runSettings').mockResolvedValue({ ...own, resume_after_idle_ms: 0, unknown_grace_ms: 9000, default: own })
      agent.open = true
      agent.text = 'look'
      await flushPromises()
      await agent.send()
      expect(runtimeOf(sent[0].prompt)).toEqual([
        'Pause while the author plays: off (the scenario\'s own: goes on 60 s after they stop)',
        'When the screen is unknown: stops after 9 s (the scenario\'s own: stops after 3 s)',
      ])
      expect((sent[0].context as { runtime?: unknown }).runtime).toEqual({ pause: { now: 0, own: 60000 }, grace: { now: 9000, own: 3000 } })
    })

    it('a run launched at another size says its frames\' size', async () => {
      const { run, agent, sent } = setup()
      vi.spyOn(api, 'launchPlan').mockResolvedValue(plan([640, 360]))
      run.doc!.run!.viewport = [481, 643]
      agent.open = true
      agent.text = 'look'
      await flushPromises()
      await agent.send()
      expect(runtimeOf(sent[0].prompt)).toEqual([`Frames of this run: 481 × 643 (the scenario's own: ${run.doc!.scenario.viewport!.join(' × ')})`])
    })
  })

  describe('「這張其實是…」 writes what the author would have typed: the step\'s whole frame as a mark and a line after it', () => {
    it('a state: the mark first, then the words, the composer open with the caret at the end', () => {
      const { run, agent } = setup()
      run.select(1)
      agent.judge('result')
      expect(agent.text).toBe('@image1 Step #1 is really: result')
      const m = useMarks()
      expect(m.marks).toHaveLength(1)
      expect(m.marks[0].target).toEqual({ kind: 'frame', frame: run.steps[1].frame, box: [0, 0, 640, 360], whole: true, step: 1 })
      expect(m.marks[0].place.seq).toBe(1)
      expect(agent.open).toBe(true)
      expect(agent.caret).toMatchObject({ n: null })
    })

    it('過場 says so in its own words', () => {
      const { run, agent } = setup()
      run.select(1)
      agent.judge(null)
      expect(agent.text).toBe('@image1 Step #1 is really a transition (normal)')
    })

    it('in zh-TW and the other panel languages the line is the panel\'s', () => {
      i18n.global.locale.value = 'zh-TW'
      const { run, agent } = setup()
      run.select(1)
      agent.judge('主畫面')
      expect(agent.text).toBe('@圖片1 第 #1 步這張其實是：主畫面')
      agent.text = ''
      useMarks().remove(1)
      agent.judge(null)
      expect(agent.text).toBe('@圖片1 第 #1 步這張其實是過場（正常）')
    })

    it('a second pick on the same step adds a line, never a second mark', () => {
      const { run, agent } = setup()
      run.select(1)
      agent.judge('result')
      agent.judge('menu')
      expect(useMarks().marks).toHaveLength(1)
      expect(agent.text).toBe('@image1 Step #1 is really: result\n@image1 Step #1 is really: menu')
    })

    it('words already typed stay, the line goes on its own line after them', () => {
      const { run, agent } = setup()
      run.select(1)
      agent.text = 'it stops here'
      agent.judge('result')
      expect(agent.text).toBe('it stops here\n@image1 Step #1 is really: result')
    })

    it('a step shown with an earlier one\'s picture: the words and the mark are of the picture\'s step', () => {
      const { run, agent } = setup()
      run.doc!.run!.steps[2].frame = null
      run.doc!.run!.steps[2].held = null
      run.select(2)
      const m1 = run.steps[1]
      expect(agent.judged).toEqual({ seq: m1.seq, state: m1.state, frame: m1.frame })
      agent.judge('menu')
      expect(agent.text).toBe(`@image1 Step #${m1.seq} is really: menu`)
      expect(useMarks().marks[0].target).toMatchObject({ frame: m1.frame, step: m1.seq })
      expect(useMarks().marks[0].place.seq).toBe(m1.seq)
    })

    it('what was judged is the picture at the start, though the run has gone on', () => {
      const { run, agent } = setup()
      run.select(1)
      const was = agent.judged
      run.select(2)
      agent.judge('result', was)
      expect(agent.text).toBe('@image1 Step #1 is really: result')
      expect(useMarks().marks[0].target).toMatchObject({ step: 1 })
    })

    it('a step with no kept frame: no mark, only the words', () => {
      const { run, agent } = setup()
      run.doc!.run!.frame_ranges = [[0, 4, true], [5, 7, false]]
      run.select(5)
      agent.judge('menu')
      expect(useMarks().marks).toEqual([])
      expect(agent.text).toBe('Step #5 is really: menu')
    })

    it('it is the author\'s own message: no section, no field, nothing but the mark and the words reach the agent', () => {
      const { run, agent } = setup()
      run.select(1)
      agent.judge('result')
      expect(agent.preview).not.toContain('judg')
      expect(agent.context).not.toHaveProperty('judgements')
      expect(agent.preview).toContain('Step #1 is really: result')
      // its picture where it is said, from the handoff's own copy
      expect(agent.preview).toContain('@image1 (whole frame #1 · get_handoff_image(<id>, "mark 1") · ')
    })

    it('Backspace on the chip takes the line\'s mark away, as for any mark', () => {
      const { run, agent } = setup()
      run.select(1)
      agent.judge('result')
      const marks = useMarks()
      marks.remove(1)
      expect(marks.marks).toEqual([])
      expect(agent.text).not.toContain('@image1')
    })
  })

  it('undo withdraws and restores text', async () => {
    const { run, agent, toasts, withdrawn } = setup()
    run.select(1)
    agent.judge('menu')
    agent.open = true
    agent.text = `${agent.text}\nlook here`
    await agent.send()
    expect(agent.text).toBe('')
    expect(agent.open).toBe(false)
    expect(useMarks().marks).toEqual([])
    expect(toasts.latest?.text).toBe('Handed to the agent')
    expect(toasts.latest?.label).toBe('Undo')
    toasts.latest!.undo!()
    await flushPromises()
    expect(withdrawn).toEqual([7])
    expect(agent.text).toBe('@image1 Step #1 is really: menu\nlook here')
    expect(agent.open).toBe(true)
    expect(useMarks().marks).toHaveLength(1)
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

  it('nothing to send without words or a mark', async () => {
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
    expect(toasts.latest?.text).toBe('Offline: it may have been handed to the agent. Check before sending it again')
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

  describe('Debug with agent writes what the author would have: a whole-frame mark, then one sentence after it', () => {
    const english = 'The game showed a screen this scenario does not know.'

    it('a stopped step: the mark first, then one sentence in the panel language', () => {
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      expect(agent.text).toBe(
        `@image1 Stopped at step #6: ${english.replace(/\.$/, '')}. Find out why and propose a fix.`,
      )
      const m = useMarks()
      expect(m.marks).toHaveLength(1)
      // an incident's mark stands for its span: from the last recognised step (#3 menu) to it
      expect(m.marks[0].target).toEqual({
        kind: 'frame', frame: run.steps[6].frame, box: [0, 0, 640, 360], whole: true, step: 6,
        span: { incident: 'toy-000006-unknown_state', from: 3, to: 6, state: 'menu', head: run.steps[3].frame, gap: 2 },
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
      expect(agent.text).toBe('@圖片1 第 #6 步卡住：認不出畫面。請找出原因並提出修正。')
      expect(agent.text).not.toMatch(/[A-Za-z]{3,}/)
      // a sentence that already ends in a full stop gets no second one
      agent.text = ''
      useMarks().remove(1)
      agent.debug('toy-000006-unknown_state', english, '遊戲出現腳本不認得的畫面。')
      expect(agent.text).toBe('@圖片1 第 #6 步卡住：遊戲出現腳本不認得的畫面。請找出原因並提出修正。')
    })

    it('the agent gets nothing but the mark and the words: no stop line, no field of its own', () => {
      i18n.global.locale.value = 'zh-TW'
      const { run, agent } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english, '認不出畫面')
      expect(agent.preview).not.toContain(english)
      expect(agent.preview).not.toContain('卡住的原因')
      expect(agent.context).not.toHaveProperty('stop')
      expect(agent.preview).toContain('@圖片1（事故 #3–#6 · get_handoff_image(<id>, "mark 1") · get_incident("toy-000006-unknown_state")）')
      // the incident still goes along: the daemon links the handoff to its record
      expect(agent.preview).toContain('事故：toy-000006-unknown_state')
    })

    it('an incident with no recognised step before it: the step\'s own frame alone, as before', () => {
      const { run, agent } = setup()
      for (const s of run.doc!.run!.steps.slice(0, 6)) s.state = null
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      const [m] = useMarks().marks
      expect(m.target).toEqual({ kind: 'frame', frame: run.steps[6].frame, box: [0, 0, 640, 360], whole: true, step: 6 })
    })

    it('the incident\'s story goes in <incident> while its mark is in; taking the mark out takes it out; a later mark is a normal one', async () => {
      i18n.global.locale.value = 'zh-TW'
      const { run, agent } = setup()
      const steps = [
        { seq: 3, state: 'menu', closest: { state: 'menu', score: 0.95, bar: 0.8 }, action: null, click: null, changed: true, frame: run.steps[3].frame },
        { seq: 4, state: null, closest: { state: 'menu', score: 0.4, bar: 0.8 }, action: null, click: null, changed: true, frame: run.steps[4].frame },
        { seq: 5, state: null, closest: { state: 'menu', score: 0.4, bar: 0.8 }, action: null, click: null, changed: false, frame: null },
        { seq: 6, state: null, closest: { state: 'menu', score: 0.4, bar: 0.8 }, action: null, click: null, changed: false, frame: null },
      ]
      vi.spyOn(api, 'incident').mockImplementation(async () => ({ story: steps }) as never)
      run.select(6)
      agent.debug('toy-000006-unknown_state', english, '認不出畫面')
      await flushPromises()
      expect(agent.text.startsWith('@圖片1 ')).toBe(true)
      expect(agent.caret).toMatchObject({ n: null })
      expect(agent.preview).toContain('<incident id="toy-000006-unknown_state">\n範圍：#3 最後認得 menu → #4–#5 認不出、重試 → #6 放棄\n')
      expect(agent.preview).toContain('#5–#6 認不出（最接近 menu 0.40/0.80）· 沒有動作 ×2 · 畫面沒變')
      run.select(1)
      agent.judge('result')
      expect(useMarks().marks[1].target).toEqual({ kind: 'frame', frame: run.steps[1].frame, box: [0, 0, 640, 360], whole: true, step: 1 })
      useMarks().remove(1)
      expect(agent.preview).not.toContain('<incident')
    })

    it("the mark spans the incident's whole story when the part of the run held starts in the middle of it", async () => {
      const { run, agent } = setup()
      const head = run.steps[3].frame
      const told = (seq: number, state: string | null, frame: string | null) => ({ seq, state, closest: null, action: null, click: null, changed: null, frame })
      vi.spyOn(api, 'incident').mockImplementation(async () => ({ story: [told(3, 'menu', head), told(4, null, null), told(5, null, null), told(6, null, null)] }) as never)
      // a drawn span: only #5, the incident and its stop marker are held
      const d = structuredClone(run.doc!)
      d.run!.steps = d.run!.steps.slice(5)
      d.run!.frame_ranges = [[0, 2, true]]
      run.doc = d
      run.select(1)
      agent.debug('toy-000006-unknown_state', english)
      await flushPromises()
      const [m] = useMarks().marks
      expect(m.target).toEqual({
        kind: 'frame', frame: run.steps[1].frame, box: [0, 0, 640, 360], whole: true, step: 6,
        span: { incident: 'toy-000006-unknown_state', from: 3, to: 6, state: 'menu', head, gap: 2 },
      })
      expect(agent.text).toBe(`@image1 Stopped at step #6: ${english.replace(/\.$/, '')}. Find out why and propose a fix.`)
      expect(agent.preview).toContain('<incident id="toy-000006-unknown_state">')
      expect(api.incident).toHaveBeenCalledTimes(1)
    })

    it('a second press while the incident\'s story is still on its way sends nothing twice, and the story goes along', async () => {
      const { run, agent, sent } = setup()
      let arrive!: (x: unknown) => void
      vi.spyOn(api, 'incident').mockImplementation(() => new Promise((r) => (arrive = r as never)))
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      await flushPromises()
      const first = agent.send()
      expect(agent.sending).toBe(true)
      const second = agent.send()
      await flushPromises()
      expect(sent).toHaveLength(0)
      arrive({ story: [
        { seq: 3, state: 'menu', closest: null, action: null, click: null, changed: null, frame: null },
        { seq: 6, state: null, closest: null, action: null, click: null, changed: null, frame: null },
      ] })
      await Promise.all([first, second])
      expect(sent).toHaveLength(1)
      expect(sent[0].prompt).toContain('<incident id="toy-000006-unknown_state">')
      expect(agent.sending).toBe(false)
    })

    it('a step with no kept frame: no mark, only the sentence', () => {
      const { run, agent } = setup()
      // the frames of the last steps were cleared
      run.doc!.run!.frame_ranges = [[0, 4, true], [5, 7, false]]
      run.select(5)
      agent.debug(null, english)
      expect(useMarks().marks).toEqual([])
      expect(agent.text).toBe(`Stopped at step #5: ${english.replace(/\.$/, '')}. Find out why and propose a fix.`)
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

    it('sent, it carries the picture of the mark and the words; 復原 brings them back', async () => {
      const { run, agent, sent, toasts } = setup()
      run.select(6)
      agent.debug('toy-000006-unknown_state', english)
      const said = agent.text
      useMarks().kept[0].thumb = PNG
      await agent.send()
      expect(sent).toHaveLength(1)
      expect(sent[0].pictures).toEqual([{ n: 1, png: PNG.split(',')[1] }])
      expect(sent[0].incident).toBe('toy-000006-unknown_state')
      expect(sent[0].note).toBe(said)
      expect(sent[0].context).not.toHaveProperty('stop')
      // sent: nothing of it is left in the composer
      expect(agent.text).toBe('')
      toasts.latest!.undo!()
      await flushPromises()
      expect(agent.text).toBe(said)
      expect(useMarks().marks).toHaveLength(1)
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

  it('a stopped run the daemon does not host says only that it stopped: "not running in this daemon" is no help to the agent', () => {
    const { agent } = setup()
    agent.runStatus = { kind: 'stopped', reason: 'not running in this daemon' }
    const line = agent.preview.split('\n').find((l) => l.startsWith('Run status: '))
    expect(line).toBe('Run status: Stopped')
    expect(agent.preview).not.toMatch(/daemon/)
  })

  it('the step shown is one line in <where>; no section, decision or frame of its own', async () => {
    const { run, agent } = setup()
    run.select(1)
    await flushPromises()
    expect(agent.preview).toContain('This step: #1 · list\n')
    run.select(4)
    await flushPromises()
    expect(agent.preview).toContain('This step: #4 · unknown screen\n')
    // (the rules name the tools the agent may use; nothing else calls one)
    for (const gone of ['<step', '<review>', '<images', '<verify>', 'identify_frame', 'fired', 'closest']) expect(agent.preview.split('<rules>')[0]).not.toContain(gone)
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
    expect(agent.preview).toContain('@image1 (state “menu” · get_handoff_image(<id>, "mark 1") · states.menu)')
    expect(agent.preview).toContain('@image2 (box on frame toy-0001/000002.png, frame px [1, 2, 3, 4] · get_handoff_image(<id>, "mark 2")) this frame')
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

describe('each run keeps its own draft: words, incident and marks', () => {
  /** the doc of run `id` of the toy scenario, or of scenario `scn` with no run */
  const runDoc = (id: string, runs = ['toy-0001', 'toy-0002']) => {
    const d = structuredClone(toy) as unknown as UiRun
    return { ...d, run: { ...d.run!, id }, runs } as UiRun
  }
  const noRunDoc = (scn: string) => {
    const d = structuredClone(toy) as unknown as UiRun
    return { ...d, scenario: { ...d.scenario, id: scn }, run: null, runs: [] } as unknown as UiRun
  }

  it('another run of the scenario opens its own (empty) draft; coming back brings the first one back', () => {
    const { run, agent } = setup()
    agent.debug('toy-000006-unknown_state', 'The screen is unknown.')
    agent.text += ' more'
    const words = agent.text
    expect(useMarks().marks).toHaveLength(1)
    run.doc = runDoc('toy-0002')
    expect(agent.text).toBe('')
    expect(agent.incident).toBeNull()
    expect(useMarks().marks).toHaveLength(0)
    run.doc = runDoc('toy-0001')
    expect(agent.text).toBe(words)
    expect(agent.incident).toBe('toy-000006-unknown_state')
    expect(useMarks().marks).toHaveLength(1)
  })

  it("an incident left unsent in one scenario is not handed over with another scenario's words", async () => {
    const { run, agent, sent } = setup()
    agent.debug('toy-000006-unknown_state', 'The screen is unknown.')
    agent.text = ''
    useMarks().remove(1)
    run.doc = noRunDoc('other')
    agent.text = 'Build this scenario'
    await agent.send()
    expect(sent).toHaveLength(1)
    expect(sent[0].scenario).toBe('other')
    expect(sent[0].incident).toBeUndefined()
    expect(sent[0].prompt).not.toContain('toy-000006')
  })

  it('a scenario that waits to be trusted cannot run: the grey line and the handoff both say so, until it is', () => {
    const { run, agent } = setup()
    const conn = useConnection()
    const entry = (trusted: boolean) => ({ id: 'other', title: null, run: null, trusted }) as unknown as (typeof conn.status)[number]
    run.doc = noRunDoc('other')
    conn.status = [entry(false)]
    const no = i18n.global.t('ag.untrusted')
    expect([agent.where, agent.preview.includes(i18n.global.t('ho.untrusted'))]).toEqual([no, true])
    conn.status = [entry(true)]
    expect([agent.where, agent.preview.includes(i18n.global.t('ho.untrusted'))]).toEqual([i18n.global.t('ag.noRun'), false])
  })

  it('a send empties only the draft it sent; the other runs keep theirs', async () => {
    const { run, agent } = setup()
    agent.text = 'for the first run'
    run.doc = runDoc('toy-0002')
    agent.text = 'for the second run'
    await agent.send()
    expect(agent.text).toBe('')
    run.doc = runDoc('toy-0001')
    expect(agent.text).toBe('for the first run')
  })

  it('words written before the scenario had a run go on into its first run', () => {
    const { run, agent } = setup()
    run.doc = noRunDoc('fresh')
    agent.text = 'Build it'
    const d = runDoc('fresh-0001', ['fresh-0001'])
    run.doc = { ...d, scenario: { ...d.scenario, id: 'fresh' } } as UiRun
    expect(agent.text).toBe('Build it')
  })

  it('a deleted run takes its draft with it', () => {
    const { run, agent } = setup()
    run.doc = runDoc('toy-0002')
    agent.text = 'about the second run'
    run.doc = runDoc('toy-0001')
    // toy-0002 is no longer kept
    run.doc = runDoc('toy-0001', ['toy-0001'])
    run.doc = runDoc('toy-0002', ['toy-0002'])
    expect(agent.text).toBe('')
  })

  it("a deleted scenario takes its runs' drafts with it", () => {
    const { run, agent } = setup()
    agent.text = 'about toy'
    run.doc = noRunDoc('other')
    useConnection().status = [{ id: 'other' }] as never
    run.doc = runDoc('toy-0001')
    expect(agent.text).toBe('')
  })

  it('a reload brings back every run\'s draft, each to its own run', () => {
    const { run, agent } = setup()
    agent.text = 'first'
    run.doc = runDoc('toy-0002')
    agent.text = 'second'
    setActivePinia(createPinia())
    const r2 = useRun()
    r2.doc = runDoc('toy-0002')
    const a2 = useAgent()
    expect(a2.text).toBe('second')
    r2.doc = runDoc('toy-0001')
    expect(a2.text).toBe('first')
  })

  it('the grey header line names the incident with no run as well, as <where> does', () => {
    const { run, agent } = setup()
    run.doc = noRunDoc('other')
    agent.incident = 'x-000001-unknown_state'
    expect(agent.where).toContain('x-000001-unknown_state')
    expect(agent.preview).toContain('x-000001-unknown_state')
  })
})

describe('a frame a draft references stays as long as its run', () => {
  it('marking a frame tells the daemon to keep it', async () => {
    const { run, agent } = setup()
    const kept = vi.spyOn(api, 'keepFrames').mockResolvedValue({ kept: 1 })
    run.select(1)
    agent.judge('result')
    await flushPromises()
    expect(kept).toHaveBeenCalledWith([run.steps[1].frame])
  })

  it('told again once a lost connection is back', async () => {
    const { run, agent } = setup()
    const kept = vi.spyOn(api, 'keepFrames').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ kept: 1 })
    useConnection().state = 'offline'
    run.select(1)
    agent.judge('result')
    await flushPromises()
    expect(kept).toHaveBeenCalledTimes(1)
    useConnection().state = 'online'
    await flushPromises()
    expect(kept).toHaveBeenCalledTimes(2)
    expect(kept).toHaveBeenLastCalledWith([run.steps[1].frame])
  })
})

describe('a draft saved by a tab from before drafts were kept per run', () => {
  const saveOld = (incident: string) =>
    sessionStorage.setItem('plm.compose', JSON.stringify({ text: 'words', incident, marks: [] }))

  it('goes to the run shown first, with its incident when the incident is of that run', () => {
    saveOld('toy-000006-unknown_state')
    const { agent } = setup()
    expect(agent.text).toBe('words')
    expect(agent.incident).toBe('toy-000006-unknown_state')
  })

  it('leaves out an incident of another run: it would be handed over with words about this one', () => {
    saveOld('other-000092-unknown_state')
    const { agent } = setup()
    expect(agent.text).toBe('words')
    expect(agent.incident).toBeNull()
  })
})
