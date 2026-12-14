import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { i18n } from '../i18n'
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
})

describe('the log store', () => {
  it('builds the lines from the run and counts warnings and errors', () => {
    const { log } = setup()
    expect(log.lines.length).toBe(7)
    expect(log.count).toEqual({ error: 1, warn: 1, info: 5 })
    expect(log.say(log.lines[1])).toBe('→ list')
    expect(log.say(log.lines.at(-1)!)).toBe('Run stopped · stopped by the author')
  })

  it('the filter reads the row as shown, and the timeline dims what it drops', () => {
    const { log } = setup()
    expect(log.match).toBeNull()
    log.text = 'menu,list'
    expect([...log.matchSteps!].sort()).toEqual([0, 1, 3])
    expect(log.match!(1)).toBe(true)
    expect(log.match!(2)).toBe(false)
    // the step column is part of the row: "#2" finds step 2
    log.text = '#2'
    expect([...log.matchSteps!]).toEqual([2])
    // levels alone filter too
    log.text = ''
    log.off = ['info']
    expect(log.active).toBe(true)
    expect(log.shown.map((l) => l.level)).toEqual(['warn', 'error'])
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

  it('a live step grows the lines without rebuilding the earlier ones', () => {
    const { log, run } = setup()
    run.doc!.run!.status = 'running'
    run.doc = { ...run.doc! }
    const before = log.lines
    run.stepItem({ type: 'step', run: run.doc!.run!.id, seq: 7, t_ms: 800, state: 'menu', fired: ['go'] })
    expect(log.lines.length).toBe(before.length + 2)
    before.forEach((l, k) => expect(log.lines[k]).toBe(l))
  })
})
