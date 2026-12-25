import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { saveLaunch } from '../domain/runStart'
import { useCanvas } from './canvas'
import { useConnection } from './connection'
import { useLog } from './log'
import { useRun } from './run'

function setup() {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  run.index = 0
  return { run, log: useLog() }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})

describe('the log store', () => {
  it('builds the lines from the run and counts warnings and errors', () => {
    const { log } = setup()
    expect(log.lines.length).toBe(7)
    expect(log.count).toEqual({ error: 1, warn: 1, info: 5 })
    expect(log.say(log.lines[1])).toBe('→ list')
    // a known reason is said in the panel's words
    expect(log.say(log.lines.at(-1)!)).toBe('Run stopped · stopped by you')
  })

  it('the filter reads the row as shown, and the timeline dims what it drops', () => {
    const { log } = setup()
    expect(log.match).toBeNull()
    log.text = 'menu,list'
    const kept = () => [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => log.match!(i))
    expect(kept()).toEqual([0, 1, 3])
    expect(log.match!(1)).toBe(true)
    expect(log.match!(2)).toBe(false)
    // the step column is part of the row: "#2" finds step 2
    log.text = '#2'
    expect(kept()).toEqual([2])
    // levels alone filter too
    log.text = ''
    log.off = ['info']
    expect(log.active).toBe(true)
    expect(log.shownCount).toBe(2)
    // the unknown screen is a warning row inside its section, not a header
    expect(log.rows.filter((r) => r.type === 'line').map((r) => r.line.level)).toEqual(['warn', 'error'])
  })

  it('F8 goes to the next matching step and wraps around', () => {
    const { log, run } = setup()
    log.text = 'menu'
    run.index = 0
    expect(log.jump(1)).toBe(3)
    expect(run.index).toBe(3)
    expect(log.jump(1)).toBe(0)
    expect(log.jump(-1)).toBe(3)
    log.text = 'no such line'
    expect(log.jump(1)).toBeNull()
  })

  it('an unknown screen the stretch begins in the middle of is not warned of again', () => {
    const { log, run } = setup()
    const r = run.doc!.run!
    const part = (k: number) => {
      run.doc = { ...run.doc!, run: { ...r, steps: r.steps.slice(k), stretch: { from: r.steps[k].at, to: r.wall_end, whole: false } } }
      return log.lines.filter((l) => l.level === 'warn').map((l) => l.seq)
    }
    const first = r.steps.findIndex((s) => s.state === null)
    expect(part(first - 1)).toEqual([first]) // it begins inside the stretch
    expect(part(first + 1)).toEqual([]) // it began before it
    expect(log.lines[0]).toMatchObject({ kind: 'unknown', level: 'info' })
  })

  it('a live step grows the lines without rebuilding the earlier ones', () => {
    const { log, run } = setup()
    run.doc!.run!.status = 'running'
    run.doc = { ...run.doc! }
    const before = [...log.lines]
    run.stepItem({ type: 'step', run: run.doc!.run!.id, seq: 7, t_ms: 800, state: 'menu', fired: ['go'] })
    expect(log.lines.length).toBe(before.length + 2)
    before.forEach((l, k) => expect(log.lines[k]).toBe(l))
  })

  it('F8 says when it wraps around, and when only the step on screen matches', () => {
    const { log, run } = setup()
    const canvas = useCanvas()
    log.text = 'menu'
    run.index = 3
    run.follow = false
    expect(log.jump(1)).toBe(0)
    expect(canvas.notice?.text).toBe('Past the last matching step: back to the first (#0)')
    expect(log.jump(-1)).toBe(3)
    expect(canvas.notice?.text).toBe('Before the first matching step: back to the last (#3)')
    log.text = 'result'
    run.index = 2
    expect(log.jump(1)).toBe(2)
    expect(canvas.notice?.text).toBe('Only this step matches')
    // a jump that passes no end says nothing new
    const n = canvas.notice?.n
    log.text = 'menu'
    run.index = 1
    log.jump(1)
    expect(canvas.notice?.n).toBe(n)
  })

  it('following the live run, F8 coming round to the first says nothing; Shift+F8 still does', () => {
    const { log, run } = setup()
    const canvas = useCanvas()
    log.text = 'menu'
    run.index = 3
    run.follow = true
    expect(log.jump(1)).toBe(0)
    expect(canvas.notice).toBeNull()
    run.index = 0
    run.follow = true
    expect(log.jump(-1)).toBe(3)
    expect(canvas.notice?.text).toBe('Before the first matching step: back to the last (#3)')
  })

  it('the filter, words and levels, is kept across reloads', () => {
    let { log } = setup()
    log.text = '!list'
    log.off = ['info']
    ;({ log } = setup())
    expect(log.text).toBe('!list')
    expect(log.off).toEqual(['info'])
    expect(log.active).toBe(true)
  })

  it('a kept filter of the wrong shape is ignored', () => {
    localStorage.setItem('plm.logFilter', JSON.stringify({ text: 3, off: ['loud'] }))
    expect(setup().log.text).toBe('')
    localStorage.setItem('plm.logFilter', '{not json')
    expect(setup().log.off).toEqual([])
    localStorage.setItem('plm.logFilter', JSON.stringify({ text: 'menu', off: ['warn', 'loud'] }))
    const { log } = setup()
    expect([log.text, log.off]).toEqual(['', []])
  })

  it('another run starts the list afresh: following, nothing new, nothing picked', () => {
    const { log, run } = setup()
    log.stick = false
    log.fresh = 4
    log.selected = log.lines[1]
    const other = structuredClone(toy) as unknown as UiRun
    other.run!.id = 'toy-0002'
    run.doc = other
    expect([log.stick, log.fresh, log.selected]).toEqual([true, 0, null])
  })

  it('a run started from the panel opens its log with the start line', () => {
    i18n.global.locale.value = 'zh-TW'
    saveLaunch({ run: 'toy-0001', mode: 'safe', tab: 'Example', v: 1 })
    const { log } = setup()
    expect(log.say(log.lines[0])).toBe('開始 #0001 · 安全 · Example · 跑 v1')
    expect(log.lines[0]).toMatchObject({ kind: 'start', level: 'info', i: 0 })
    expect(log.lines.length).toBe(8)
    expect(log.count.info).toBe(6)
  })

  it('drafts waiting at the start are said not to be used', () => {
    i18n.global.locale.value = 'zh-TW'
    saveLaunch({ run: 'toy-0001', mode: 'observe', tab: 'Example', v: 1, drafts: 2 })
    const { log } = setup()
    expect(log.say(log.lines[0])).toBe('開始 #0001 · 觀察 · Example · 跑 v1（草稿不用）')
  })

  it('a hosted live run with no launch record takes its tab from the daemon', () => {
    setActivePinia(createPinia())
    useConnection().status = [{ id: 'toy', run: 'toy-0001', run_status: 'running', title: 'Example' } as never]
    const run = useRun()
    const d = structuredClone(toy) as unknown as UiRun
    d.run!.kind = 'live'
    d.run!.mode = 'safe'
    run.doc = d
    expect(useLog().say(useLog().lines[0])).toBe('Start #0001 · Safe · Example · runs v1')
  })

  it('a hosted live run with no launch record still names its mode and version', () => {
    setActivePinia(createPinia())
    const run = useRun()
    const d = structuredClone(toy) as unknown as UiRun
    d.run!.kind = 'live'
    d.run!.mode = 'observe'
    run.doc = d
    const log = useLog()
    expect(log.say(log.lines[0])).toBe('Start #0001 · Observe · runs v1')
  })

  it('a wait reads its time so far against its limit', () => {
    const { log } = setup()
    const l = { i: 0, seq: 0, tMs: 0, at: 0, level: 'info' as const, kind: 'wait' as const, state: null, key: 'log.waitFor', args: { s: 'list', e: 1500, l: 6000 } }
    expect(log.say(l)).toBe('Between screens · waiting for list 1.5s / 6.0s')
  })
})
