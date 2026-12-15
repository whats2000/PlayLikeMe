import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { addSurface, type MarkTarget } from '../domain/markTarget'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useCanvas } from './canvas'
import { useConnection } from './connection'
import { useLayout } from './layout'
import { useLog } from './log'
import { useMarks } from './marks'
import { useRun } from './run'
import { useSelection, type Ref } from './selection'

vi.mock('../composables/markShot', () => ({
  thumbOf: vi.fn(async () => 'data:image/png;base64,THUMB'),
  panelShot: vi.fn(async () => 'iVBORw0KGgo='),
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
