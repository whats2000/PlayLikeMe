import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { Band } from '../domain/timelineBands'
import TimelineBands from './TimelineBands.vue'

const band = (from: number, to: number, frame: Band['frame'], dim: boolean): Band => ({ from, to, state: 'menu', frame, dim, kind: 'state' })

function make(match: ((i: number) => boolean) | null) {
  return mount(TimelineBands, {
    props: {
      bands: [band(0, 1, 'kept', false), band(2, 2, 'kept', !!match), band(3, 3, 'cleared', false), band(4, 4, 'none', false)],
      pos: Float64Array.from([0, 0.2, 0.4, 0.6, 0.8, 1]),
      changes: [{ x: 0.4, inset: 3 }],
      ticks: [1, 2],
      recovered: [],
      warns: [],
      hues: new Map([['menu', 200]]),
      match,
      steps: [],
      still: 'Paused',
    },
  })
}

describe('TimelineBands and the log filter', () => {
  it('no filter: nothing dims or rises', () => {
    const w = make(null)
    expect(w.findAll('[data-hit]').length).toBe(0)
    expect(w.findAll('[data-dim]').length).toBe(0)
    expect(w.get('svg').classes()).not.toContain('filtering')
  })

  it('filtering: kept steps rise, dropped ones and their ticks dim, the change lines fade', () => {
    const w = make((i) => i !== 2)
    expect(w.findAll('.tl-band[data-hit]').map((x) => x.attributes('data-frame'))).toEqual(['kept', 'cleared', 'none'])
    expect(w.findAll('.tl-band[data-dim]').length).toBe(1)
    const ticks = w.findAll('.tl-tick')
    expect(ticks.map((x) => x.attributes('data-dim') ?? null)).toEqual([null, 'true'])
    expect(w.get('svg').classes()).toContain('filtering')
  })
})
