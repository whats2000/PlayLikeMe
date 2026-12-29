import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { thumbOf } from '../composables/markShot'
import { addSurface, targetKey, type MarkTarget } from '../domain/markTarget'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useCanvas } from './canvas'
import { useCode } from './code'
import { useConnection } from './connection'
import { useLayout } from './layout'
import { useInspector } from './inspector'
import { useLog } from './log'
import { useMarks } from './marks'
import { useRun } from './run'
import { useSelection, type Ref } from './selection'
import { useToasts } from './toasts'

vi.mock('../composables/markShot', () => ({
  thumbOf: vi.fn(async () => 'data:image/png;base64,THUMB'),
  frameThumb: vi.fn(async (ref: string) => (ref === 'gone' ? null : `data:image/png;base64,LOADED-${ref}`)),
  imageThumb: vi.fn((img: HTMLImageElement | null) => (img ? 'data:image/png;base64,WHOLE' : null)),
  panelShot: vi.fn(async () => 'iVBORw0KGgo='),
  SHOT_MAX: 8 * 1024 * 1024,
  shotScale: vi.fn(() => 1),
}))

const PICK: Ref = { kind: 'node', state: 'list', event: 'pick_row_0', list: 'actions', index: 0 }
const node = (ref: Ref, name = 'x'): MarkTarget => ({ kind: 'node', ref, name })
const frame: MarkTarget = { kind: 'frame', frame: 'toy-0001/000002.png', box: [10, 20, 30, 40] }
const timeline: MarkTarget = { kind: 'dom', ref: 'timeline', name: 'Timeline' }

const offs: (() => void)[] = []
function setup() {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  run.index = 0
  useConnection().state = 'online'
  return { run, marks: useMarks(), agent: useAgent(), canvas: useCanvas(), sel: useSelection(), layout: useLayout(), log: useLog() }
}

beforeEach(() => {
  i18n.global.locale.value = 'zh-TW'
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  // Esc layers outlive a test's pinia: none is left picking
  useMarks().picking = false
  i18n.global.locale.value = 'en'
  while (offs.length) offs.pop()!()
  vi.clearAllMocks()
})

describe('useMarks', () => {
  it('mark adds an @line to the composer', () => {
    const { marks, agent } = setup()
    agent.text = '整體流程卡住了'
    marks.start()
    expect(marks.picking).toBe(true)
    marks.pick(node({ kind: 'state', id: 'menu' }, 'menu'))
    expect(agent.text).toBe('整體流程卡住了\n@圖片1 ')
    marks.pick(frame)
    expect(agent.text).toBe('整體流程卡住了\n@圖片1 \n@圖片2 ')
    expect(marks.marks.map((m) => m.n)).toEqual([1, 2])
    // the note is the rest of the line, both ways
    marks.setNote(1, '這個標錯了')
    expect(agent.text).toBe('整體流程卡住了\n@圖片1 這個標錯了\n@圖片2 ')
    agent.text = agent.text.replace('@圖片2 ', '@圖片2 畫面')
    expect(marks.marks.map((m) => m.text)).toEqual(['這個標錯了', '畫面'])
  })

  it('remove renumbers marks', () => {
    const { marks, agent } = setup()
    marks.start()
    marks.pick(node({ kind: 'state', id: 'menu' }, 'menu'))
    marks.pick(frame)
    marks.pick(timeline)
    marks.setNote(1, 'a')
    marks.setNote(2, 'b')
    marks.setNote(3, 'c')
    marks.remove(2)
    expect(marks.marks.map((m) => [m.n, m.target.kind, m.text])).toEqual([
      [1, 'node', 'a'],
      [2, 'dom', 'c'],
    ])
    expect(agent.text).toBe('@圖片1 a\n@圖片2 c')
    // picking the same thing again takes its mark back
    marks.toggle(timeline)
    expect(marks.marks.map((m) => m.n)).toEqual([1])
    expect(agent.text).toBe('@圖片1 a')
    // a token deleted from the text takes its mark with it
    agent.text = 'nothing marked'
    return Promise.resolve().then(() => expect(marks.marks).toEqual([]))
  })

  it('goTo enters the level and selects the node', async () => {
    const { marks, agent, canvas, sel } = setup()
    canvas.enterState('list')
    marks.start()
    marks.pick(node(PICK, 'pick_row_0 · actions 1'))
    marks.stop()
    // the author moves on: back to the state graph, something else selected
    canvas.leave()
    sel.set([{ kind: 'state', id: 'menu' }], { kind: 'state', id: 'menu' })
    // the canvas shows the node once level 2 of `list` is open
    offs.push(addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' && canvas.level.kind === 'state' ? { x: 5, y: 5, width: 50, height: 20 } : null) }))
    agent.open = false
    await marks.goTo(1)
    expect(canvas.level).toEqual({ kind: 'state', id: 'list' })
    expect(sel.items).toEqual([PICK])
    expect(sel.showStep).toBe(false)
    expect(canvas.reveal?.ref).toEqual(PICK)
    // the outline flashes once, and the composer opens beside the mark at its line
    expect(marks.flash?.n).toBe(1)
    expect(marks.lost).toBeNull()
    expect(agent.open).toBe(true)
    expect(agent.beside).toBe(1)
    expect(agent.caret?.n).toBe(1)
  })

  it('goTo restores the step, the viewer and, inside a state, the shown step', async () => {
    const { marks, run, canvas, sel, layout } = setup()
    canvas.enterState('list')
    sel.set([PICK], PICK)
    run.select(2)
    sel.showStep = true
    marks.pick(frame)
    // elsewhere now: another step, level 1, the inspector closed
    run.select(5)
    canvas.leave()
    layout.close()
    expect(marks.away(marks.marks[0])).not.toBeNull()
    await marks.goTo(1, 0)
    expect(run.index).toBe(2)
    expect(canvas.level).toEqual({ kind: 'state', id: 'list' })
    expect(layout.inspectorOpen).toBe(true)
    expect(sel.items).toEqual([PICK])
    expect(sel.showStep).toBe(true)
  })

  it('away says why a mark is not on screen; goTo of a gone target says so', async () => {
    const { marks, run, log } = setup()
    run.select(3)
    marks.pick({ kind: 'dom', ref: 'log:3', name: 'row' })
    expect(marks.away(marks.marks[0])).toBe('記錄關著')
    log.open = true
    run.select(1)
    expect(marks.away(marks.marks[0])).toBeNull()
    marks.pick(timeline)
    run.select(4)
    expect(marks.away(marks.marks[1])).toBe('#1')
    // nothing on the page carries the row: the composer shows the thumbnail and that it is gone
    await marks.goTo(1, 0)
    expect(marks.lost).toBe(1)
    expect(marks.marks[0].thumb).toBe('data:image/png;base64,THUMB')
  })
})

describe('a whole-frame mark', () => {
  it('its picture is the whole frame the viewer shows, not the part of it on screen', async () => {
    const { marks } = setup()
    const img = document.createElement('img')
    const wh: MarkTarget = { kind: 'frame', frame: 'f', box: [0, 0, 640, 360], whole: true, step: 2 }
    offs.push(
      addSurface('frame', {
        hit: () => null,
        rect: (t) => (t.kind === 'frame' ? { x: 0, y: 0, width: 300, height: 200 } : null),
        image: (t) => (t.kind === 'frame' && t.frame === 'f' ? img : null),
      }),
    )
    marks.pick(wh)
    await vi.waitFor(() => expect(marks.marks[0].thumb).toBe('data:image/png;base64,WHOLE'))
  })
})

describe('a whole-frame mark of another step than the one shown', () => {
  const of3 = (f: string): MarkTarget => ({ kind: 'frame', frame: f, box: [0, 0, 640, 360], whole: true, step: 3 })
  it('is away under its own step, and a click on it goes there', async () => {
    const { marks, run } = setup()
    run.select(6)
    marks.pick(of3(run.steps[3].frame!))
    expect(marks.away(marks.marks[0])).toBe('#3')
    await marks.goTo(1, 0)
    expect(run.index).toBe(3)
  })
  it('is not away while something shows it, and a click on it leaves the step alone', async () => {
    const { marks, run } = setup()
    run.select(6)
    offs.push(addSurface('frame', { hit: () => null, rect: () => ({ x: 1, y: 1, width: 9, height: 9 }) }))
    marks.pick(of3(run.steps[3].frame!))
    expect(marks.away(marks.marks[0])).toBeNull()
    await marks.goTo(1, 0)
    expect(run.index).toBe(6)
  })
})

describe('a whole-frame mark no screen shows', () => {
  it('loads its frame by its ref and cuts the picture from that (the viewer is on another frame, or none)', async () => {
    const { marks } = setup()
    marks.pick({ kind: 'frame', frame: 'run/toy-0001/abc', box: [0, 0, 640, 360], whole: true, step: 2 })
    await vi.waitFor(() => expect(marks.marks[0].thumb).toBe('data:image/png;base64,LOADED-run/toy-0001/abc'))
    expect(marks.frameGone.size).toBe(0)
  })

  it('a frame that is gone leaves it without a picture, and says so', async () => {
    const { marks } = setup()
    const wh: MarkTarget = { kind: 'frame', frame: 'gone', box: [0, 0, 640, 360], whole: true, step: 2 }
    marks.pick(wh)
    await vi.waitFor(() => expect(marks.frameGone.size).toBe(1))
    expect(marks.marks[0].thumb).toBeNull()
    expect(marks.frameGone.has(targetKey(wh))).toBe(true)
  })

  it('a mark left without a picture gets it when it is sent (cutMissing)', async () => {
    const { marks } = setup()
    marks.pick({ kind: 'frame', frame: 'f2', box: [0, 0, 640, 360], whole: true, step: 2 })
    await vi.waitFor(() => expect(marks.marks[0].thumb).not.toBeNull())
    marks.kept[0].thumb = null
    await marks.cutMissing()
    expect(marks.marks[0].thumb).toBe('data:image/png;base64,LOADED-f2')
  })
})

describe('useMarks, fix round 1', () => {
  it('Backspace on @圖片12 in the composer removes mark 12 only; no note moves to another mark', () => {
    const { marks, agent } = setup()
    for (let i = 1; i <= 12; i++) {
      marks.pick({ kind: 'dom', ref: `log:${i}`, name: `row ${i}` })
      marks.setNote(i, `note ${i}`)
    }
    const old = agent.text
    const end = old.indexOf('@圖片12') + '@圖片12'.length
    const r = marks.edit(old.slice(0, end - 1) + old.slice(end), end - 1)
    expect(marks.marks.map((m) => m.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(marks.marks[0].text).toBe('note 1')
    expect(agent.text).toBe(r.text)
    expect(agent.text.split('\n').at(-1)).toBe('note 12')
  })

  it('one history: Ctrl+Z steps back through typing, marking and notes, and Ctrl+Y forward', () => {
    const { marks, agent } = setup()
    marks.edit('hi', 2)
    marks.pick(timeline)
    marks.setNote(1, 'n')
    expect(agent.text).toBe('hi\n@圖片1 n')
    marks.undo()
    expect(agent.text).toBe('hi\n@圖片1 ')
    marks.undo()
    expect(agent.text).toBe('hi')
    expect(marks.marks).toEqual([])
    marks.redo()
    expect(marks.marks.map((m) => m.target)).toEqual([timeline])
    // a removed mark comes back with its line on undo
    marks.redo()
    marks.remove(1)
    expect(marks.marks).toEqual([])
    marks.undo()
    expect(marks.marks.map((m) => [m.n, m.text])).toEqual([[1, 'n']])
  })

  it('a mark added and taken out within a second are two steps: Ctrl+Z brings the mark back, not the empty prompt before it', () => {
    const { marks, agent } = setup()
    marks.pick(timeline)
    const r = marks.edit('', 0)
    expect(r.text).toBe('')
    expect(marks.marks).toEqual([])
    marks.undo()
    expect(agent.text).toContain('@圖片1')
    expect(marks.marks.map((m) => m.target)).toEqual([timeline])
    // and clicked again (remove) right after picking: one undo brings it back too
    marks.pick(frame)
    marks.remove(2)
    marks.undo()
    expect(marks.marks).toHaveLength(2)
  })

  it('marks, notes and the text survive a reload of the tab (a new store reads them back)', () => {
    const { marks, agent } = setup()
    agent.text = 'look'
    marks.pick(frame)
    marks.setNote(1, 'this')
    // F5: a fresh pinia in the same tab
    const again = setup()
    expect(again.agent.text).toBe('look\n@圖片1 this')
    expect(again.marks.marks.map((m) => [m.n, m.target, m.text])).toEqual([[1, frame, 'this']])
    // sent: nothing is restored after
    again.marks.clear()
    again.agent.text = ''
    const third = setup()
    expect(third.marks.marks).toEqual([])
    expect(third.agent.text).toBe('')
  })

  it('a corrupt saved session is ignored', () => {
    sessionStorage.setItem('plm.compose', '{not json')
    const { marks, agent } = setup()
    expect(marks.marks).toEqual([])
    expect(agent.text).toBe('')
  })

  it('goTo of a run that no longer loads says the place is gone', async () => {
    const { marks, run, agent } = setup()
    marks.pick(timeline)
    run.doc!.run!.id = 'toy-0002'
    vi.spyOn(run, 'load').mockRejectedValue(new Error('no run toy-0001'))
    await marks.goTo(1, 0)
    expect(marks.lost).toBe(1)
    expect(agent.open).toBe(true)
  })

  it('goTo of a level-1 group (no inspector view of its own, as the demo): the level and selection it was marked with come back, the canvas pans to the group', async () => {
    const { marks, canvas, sel } = setup()
    const LANE = { kind: 'group', state: '', id: '@any' } as const
    const MENU = { kind: 'state', id: 'menu' } as const
    sel.set([MENU], MENU)
    marks.pick({ kind: 'node', ref: LANE, name: 'Any time' })
    canvas.enterState('list')
    sel.set([PICK], PICK)
    await marks.goTo(1, 0)
    expect(canvas.level).toEqual({ kind: 'states' })
    expect(sel.items).toEqual([MENU])
    expect(canvas.reveal).toMatchObject({ ref: LANE, items: [MENU], primary: MENU })
  })

  it('goTo of a frame mark asks the canvas to put the selection and the shown step back once the level has changed', async () => {
    const { marks, run, canvas, sel } = setup()
    canvas.enterState('list')
    sel.set([PICK], PICK)
    run.select(2)
    sel.showStep = true
    marks.pick(frame)
    canvas.leave()
    sel.set([{ kind: 'state', id: 'menu' }])
    await marks.goTo(1, 0)
    expect(canvas.reveal).toMatchObject({ ref: null, items: [PICK], primary: PICK, showStep: true })
  })

  it('a mark on level 2 seen from elsewhere: its shelf tag says the state it is in, and the arrow that a click goes there', () => {
    const { marks, canvas } = setup()
    marks.pick({ kind: 'area', level: 'state:list', box: [1, 2, 3, 4] })
    expect(marks.away(marks.marks[0])).toBe('在 list 裡 →')
    canvas.enterState('menu')
    expect(marks.away(marks.marks[0])).toBe('在 list 裡 →')
    for (const [loc, l1, l2] of [
      ['en', 'on level 1 →', 'in list →'],
      ['zh-CN', '在第 1 层 →', '在 list 里 →'],
      ['ja', '第 1 層にある →', 'list の中 →'],
    ] as const) {
      i18n.global.locale.value = loc
      expect(i18n.global.t('mk.level1')).toBe(l1)
      expect(i18n.global.t('mk.inState', { s: 'list' })).toBe(l2)
    }
  })

  it('an area on the canvas: away on another level, and goTo pans the canvas back to it', async () => {
    const { marks, canvas } = setup()
    marks.pick({ kind: 'area', level: 'states', box: [10, 20, 300, 100] })
    canvas.enterState('list')
    // the shelf tag says where it is, and the arrow that a click goes there
    expect(marks.away(marks.marks[0])).toBe('在第 1 層 →')
    expect(marks.whereTo(marks.marks[0])).toBe('canvas')
    await marks.goTo(1, 0)
    expect(canvas.level).toEqual({ kind: 'states' })
    expect(canvas.reveal).toMatchObject({ ref: null, box: [10, 20, 300, 100] })
  })

  it('markOnce (Alt+click) marks without entering marking', () => {
    const { marks, agent } = setup()
    marks.markOnce(timeline)
    expect(marks.picking).toBe(false)
    expect(agent.text).toBe('@圖片1 ')
  })

  it('whereTo names what a badge click opens first for a mark not on screen', () => {
    const { marks, run, log, canvas, layout } = setup()
    run.select(3)
    marks.pick({ kind: 'dom', ref: 'log:3', name: 'row' })
    expect(marks.whereTo(marks.marks[0])).toBe('log')
    log.open = true
    expect(marks.whereTo(marks.marks[0])).toBeNull()
    marks.pick(timeline)
    run.select(4)
    expect(marks.whereTo(marks.marks[1])).toBe('timeline')
    marks.pick(node(PICK))
    canvas.enterState('menu')
    expect(marks.whereTo(marks.marks[2])).toBe('canvas')
    run.select(1)
    marks.pick(frame)
    layout.close()
    expect(marks.whereTo(marks.marks[3])).toBe('inspector')
    marks.kept[3].place.run = 'another'
    expect(marks.whereTo(marks.marks[3])).toBe('run')
  })
})

describe('useMarks, every part of the panel', () => {
  it('a rule or condition row is of its step: away on another step (the inspector closed says so first), goTo goes back', async () => {
    const { marks, run, layout } = setup()
    run.select(2)
    const seq = run.steps[2].seq
    layout.open()
    marks.pick({ kind: 'dom', ref: `rule:states.list.events.pick_row_0@${seq}`, name: 'pick_row_0' })
    marks.pick({ kind: 'dom', ref: `cond:states.list.events.pick_row_0.conditions[1]@${seq}`, name: 'c' })
    run.select(5)
    expect(marks.away(marks.marks[0])).toBe(`#${seq}`)
    expect(marks.whereTo(marks.marks[1])).toBe('timeline')
    run.select(2)
    layout.close()
    expect(marks.whereTo(marks.marks[0])).toBe('inspector')
    run.select(5)
    await marks.goTo(1, 0)
    expect(run.index).toBe(2)
    expect(layout.inspectorOpen).toBe(true)
  })

  it('a timeline step is never away for another step shown; goTo shows that step', async () => {
    const { marks, run } = setup()
    run.select(1)
    const seq = run.steps[4].seq
    marks.pick({ kind: 'step', ref: `#${seq}`, seq, name: 'Timeline' })
    run.select(6)
    expect(marks.away(marks.marks[0])).toBeNull()
    await marks.goTo(1, 0)
    expect(run.index).toBe(4)
  })

  it('a box around a log row or in the log opens the log; one in the inspector opens the inspector', async () => {
    const { marks, log, layout } = setup()
    marks.pick({ kind: 'around', ref: 'log:3:line:k', name: 'row', fit: 'edges', d: [-2, -2, 2, 2] })
    marks.pick({ kind: 'around', ref: 'region:inspector', name: 'Inspector', fit: 'corner', d: [5, 5, 20, 10] })
    layout.close()
    expect(marks.away(marks.marks[0])).toBe('記錄關著')
    expect(marks.whereTo(marks.marks[1])).toBe('inspector')
    await marks.goTo(1, 0)
    expect(log.open).toBe(true)
    await marks.goTo(2, 0)
    expect(layout.inspectorOpen).toBe(true)
  })
})

describe('useMarks, why a mark is away', () => {
  it('a short tag for the badge, and the whole reason for its tip', () => {
    const { marks, run, canvas, layout, log } = setup()
    i18n.global.locale.value = 'en'
    run.select(2)
    const seq = run.steps[2].seq
    marks.pick(frame)
    marks.pick(node({ kind: 'state', id: 'menu' }, 'menu'))
    marks.pick({ kind: 'dom', ref: 'log:3:line:k', name: 'row' })
    run.select(5)
    canvas.enterState('list')
    expect([marks.away(marks.marks[0]), marks.awayWhy(marks.marks[0])]).toEqual([`#${seq}`, i18n.global.t('mk.goneFrame', { n: seq })])
    expect([marks.away(marks.marks[1]), marks.awayWhy(marks.marks[1])]).toEqual([i18n.global.t('mk.level1'), i18n.global.t('mk.goneL1')])
    log.open = false
    expect([marks.away(marks.marks[2]), marks.awayWhy(marks.marks[2])]).toEqual([i18n.global.t('mk.logClosed'), i18n.global.t('mk.goneLog')])
    run.select(2)
    layout.close()
    expect(marks.awayWhy(marks.marks[0])).toBe(i18n.global.t('mk.goneInsp'))
    marks.kept[0].place.run = 'another'
    expect(marks.awayWhy(marks.marks[0])).toBe(i18n.global.t('mk.goneRun', { r: 'another' }))
  })
})

describe('a wire mark', () => {
  const wire: MarkTarget = { kind: 'wire', level: 'state:list', a: 'n:pick:conditions:0', b: 'n:pick:decide:0', name: 'a ↔ b', about: [{ kind: 'event', state: 'list', id: 'pick' }], at: [100, 50] }
  it('is away on another level; goTo goes to its level and pans to the point pressed', async () => {
    const { marks, canvas } = setup()
    i18n.global.locale.value = 'en'
    canvas.enterState('list')
    marks.pick(wire)
    canvas.leave()
    expect(marks.away(marks.marks[0])).toBe(i18n.global.t('mk.inState', { s: 'list' }))
    const reveal = vi.spyOn(canvas, 'revealRef')
    await marks.goTo(1, 0)
    expect(canvas.level).toEqual({ kind: 'state', id: 'list' })
    expect(reveal).toHaveBeenCalledWith(null, expect.objectContaining({ box: [60, 20, 80, 60] }))
  })
  it('its picture is cut round the point pressed, with room', async () => {
    const { marks } = setup()
    const { thumbOf } = await import('../composables/markShot')
    vi.mocked(thumbOf).mockClear()
    offs.push(addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'wire' ? { x: 190, y: 90, width: 20, height: 20 } : null) }))
    marks.pick(wire)
    await vi.waitFor(() => expect(vi.mocked(thumbOf)).toHaveBeenCalled())
    expect(vi.mocked(thumbOf).mock.calls[0][0]).toEqual({ x: 120, y: 50, width: 160, height: 100 })
  })
})

describe('useMarks, goTo brings the thing into view', () => {
  it('a frame mark zoomed off the viewer: the viewer fits again so its box shows', async () => {
    const { marks, run } = setup()
    run.select(2)
    const ins = useInspector()
    offs.push(
      addSurface('frame', {
        hit: () => null,
        rect: () => ({ x: 0, y: 0, width: 4, height: 4 }),
        full: () => (ins.view ? { r: { x: 900, y: 0, width: 20, height: 20 }, clip: { x: 0, y: 0, width: 300, height: 200 } } : { r: { x: 10, y: 10, width: 20, height: 20 }, clip: { x: 0, y: 0, width: 300, height: 200 } }),
      }),
    )
    marks.pick(frame)
    ins.view = { x: -500, y: 0, scale: 3 }
    await marks.goTo(1, 0)
    expect(ins.view).toBeNull()
  })

  it('a condition row: its rule opens, and the row is scrolled into view', async () => {
    const { marks, run } = setup()
    run.select(2)
    const seq = run.steps[2].seq
    const ref = `cond:states.list.events.pick_row_0.conditions[1]@${seq}`
    marks.pick({ kind: 'dom', ref, name: 'c' })
    const ins = useInspector()
    ins.pick = 'start'
    const el = document.createElement('div')
    el.dataset.mark = ref
    el.getBoundingClientRect = () => ({ x: 1, y: 1, width: 10, height: 10, left: 1, top: 1, right: 11, bottom: 11, toJSON: () => ({}) }) as DOMRect
    const seen = vi.fn()
    el.scrollIntoView = seen
    document.body.appendChild(el)
    await marks.goTo(1, 0)
    expect(ins.pick).toBe('pick_row_0')
    expect(seen).toHaveBeenCalled()
    el.remove()
  })
})

describe('useMarks, marking v2', () => {
  it('marking is off at first; ending it leaves the composer as it is', () => {
    const { marks, agent } = setup()
    expect(marks.picking).toBe(false)
    agent.open = true
    marks.start()
    marks.stop()
    expect(agent.open).toBe(true)
    agent.open = false
    marks.start()
    marks.stop()
    expect(agent.open).toBe(false)
  })

  it('a mark opens the composer and puts the caret right after its new chip; the first chip has no line break before it', () => {
    const { marks, agent } = setup()
    agent.open = false
    marks.markOnce(timeline)
    expect(agent.text).toBe('@圖片1 ')
    expect(agent.open).toBe(true)
    expect(agent.caret?.n).toBe(1)
    marks.markOnce(frame)
    expect(agent.text).toBe('@圖片1 \n@圖片2 ')
    expect(agent.caret?.n).toBe(2)
  })

  it('there is no note box: a mark leaves nothing open but its chip line', () => {
    const { marks } = setup()
    marks.markOnce(timeline)
    expect('editing' in marks).toBe(false)
  })

  it('a go-to while marking keeps marking on', async () => {
    const { marks } = setup()
    marks.start()
    marks.pick(timeline)
    await marks.goTo(1, 0)
    expect(marks.picking).toBe(true)
  })

  it('a chip\'s go-to on a gone thing: a toast says why, the composer stays where it is', async () => {
    const { marks, agent } = setup()
    i18n.global.locale.value = 'en'
    marks.pick(node({ kind: 'state', id: 'menu' }, 'menu'))
    agent.beside = null
    await marks.goTo(1, 0, true)
    expect(useToasts().latest?.text).toBe(i18n.global.t('mk.goneNode'))
    expect(agent.beside).toBeNull()
    expect(marks.lost).toBeNull()
    expect(marks.flash).toBeNull()
  })

  it('a badge\'s go-to on a gone thing: the toast too, and the composer opens beside the badge', async () => {
    const { marks, agent } = setup()
    i18n.global.locale.value = 'en'
    marks.pick(timeline)
    await marks.goTo(1, 0)
    expect(useToasts().latest?.text).toBe(i18n.global.t('mk.gone'))
    expect(agent.beside).toBe(1)
  })

  it('a go-to that finds its thing asks the composer to bring it out from under it, then flashes it', async () => {
    const { marks } = setup()
    offs.push(addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' ? { x: 5, y: 5, width: 50, height: 20 } : null) }))
    marks.pick(node({ kind: 'state', id: 'menu' }, 'menu'))
    const order: string[] = []
    marks.revealer = vi.fn(async () => {
      order.push(`reveal:${marks.flash?.n ?? 'none'}`)
    })
    await marks.goTo(1, 0, true)
    order.push(`flash:${marks.flash?.n}`)
    expect(marks.revealer).toHaveBeenCalledWith(marks.marks[0].target)
    expect(order).toEqual(['reveal:none', 'flash:1'])
  })
})

describe('useMarks, lines of a scenario\'s own code', () => {
  const FILES = {
    files: [{ path: 'nodes/next_move.py', text: 'a\nb\nc\n' }, { path: 'nodes/solved.py', text: 'a\n' }],
    nodes: [],
  }
  const lines = (ref = 'code:v1:nodes/next_move.py:2-3'): MarkTarget => ({ kind: 'dom', ref, name: 'next_move.py 2–3' })
  /** the reader's box on those lines */
  function box(ref: string): void {
    const el = document.createElement('div')
    el.dataset.mark = ref
    el.getBoundingClientRect = () => new DOMRect(300, 200, 400, 40)
    document.body.append(el)
    offs.push(() => el.remove())
  }
  async function setupCode() {
    const x = setup()
    vi.spyOn(api, 'scenarioCode').mockResolvedValue(FILES)
    offs.push(() => vi.restoreAllMocks())
    return { ...x, code: useCode() }
  }

  it('are away while the reader is closed, or on another of its files; a click goes to the canvas', async () => {
    const { marks, code } = await setupCode()
    marks.pick(lines())
    expect(marks.away(marks.marks[0])).toBe('程式碼關著')
    expect(marks.whereTo(marks.marks[0])).toBe('canvas')
    await code.openFile('v1', 'nodes/solved.py')
    expect(marks.away(marks.marks[0])).toBe('在 next_move.py 裡 →')
    await code.openFile('v1', 'nodes/next_move.py')
    expect(marks.away(marks.marks[0])).toBeNull()
    // the same file of another version has other lines
    await code.openFile('draft/2', 'nodes/next_move.py')
    expect(marks.away(marks.marks[0])).toBe('程式碼關著')
  })
  it('their picture is of the code the box lies on, not of the empty box', async () => {
    const { marks, code } = await setupCode()
    await code.openFile('v1', 'nodes/next_move.py')
    const sc = document.createElement('div')
    sc.className = 'cm-scroller'
    document.body.append(sc)
    offs.push(() => sc.remove())
    box('code:v1:nodes/next_move.py:2-3')
    const el = document.querySelector<HTMLElement>('[data-mark^="code:"]')!
    el.dataset.markOver = '.cm-scroller'
    sc.append(document.createElement('div'))
    sc.firstElementChild!.append(el)
    marks.pick(lines())
    await Promise.resolve()
    expect(vi.mocked(thumbOf).mock.calls.at(-1)?.[1]).toBe(sc)
  })
  it('goTo opens the reader there again, in the version they were read in', async () => {
    const { marks, code } = await setupCode()
    marks.pick(lines())
    box('code:v1:nodes/next_move.py:2-3')
    await marks.goTo(1)
    expect(code.shown).toMatchObject({ ref: 'v1', file: 'nodes/next_move.py', from: 2, to: 3 })
    expect(marks.lost).toBeNull()
  })
  it('goTo of lines whose file is gone says so', async () => {
    const { marks, code } = await setupCode()
    marks.pick(lines('code:v1:nodes/other.py:1-2'))
    await marks.goTo(1)
    expect(code.shown).toBeNull()
    expect(marks.lost).toBe(1)
    expect(useToasts().items.length).toBe(1)
  })
  it('what is on the canvas is behind the reader while that is open; goTo closes it', async () => {
    const { marks, code } = await setupCode()
    marks.pick(node({ kind: 'state', id: 'menu' }, 'menu'))
    marks.pick({ kind: 'dom', ref: 'breadcrumb', name: 'x' })
    marks.pick(frame)
    expect(marks.away(marks.marks[0])).toBeNull()
    await code.openFile('v1', 'nodes/next_move.py')
    expect(marks.away(marks.marks[0])).toBe('在程式碼後面')
    expect(marks.awayWhy(marks.marks[0])).toBe('程式碼正蓋在它上面')
    expect(marks.away(marks.marks[1])).toBe('在程式碼後面')
    // the frame viewer is beside it
    expect(marks.away(marks.marks[2])).not.toBe('在程式碼後面')
    await marks.goTo(1, 0)
    expect(code.shown).toBeNull()
  })
})
