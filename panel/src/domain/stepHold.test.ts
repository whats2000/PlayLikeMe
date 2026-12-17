import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStepHold, HOLD_MS } from './stepHold'

type Drawn = [record: string | null, pending: boolean]
function make() {
  const hold = createStepHold<string>()
  const drawn: Drawn[] = []
  const answers: ((r: string | null) => void)[] = []
  const stand = (o: { record?: string | null; same?: boolean } = {}) =>
    hold.stand({
      record: o.record ?? null,
      ask: () => new Promise((r) => answers.push(r)),
      same: o.same ?? true,
      draw: (r, p) => drawn.push([r, p]),
    })
  const answer = async (i: number, r: string | null) => {
    answers[i](r)
    await Promise.resolve()
    await Promise.resolve()
  }
  return { hold, drawn, stand, answer }
}
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('createStepHold', () => {
  it('a record that is here is drawn at once', () => {
    const { drawn, stand } = make()
    stand({ record: 'a' })
    expect(drawn).toEqual([['a', false]])
  })

  it('the first step has nothing to keep: it says its record is coming', async () => {
    const { drawn, stand, answer } = make()
    stand()
    expect(drawn).toEqual([[null, true]])
    await answer(0, 'a')
    expect(drawn).toEqual([[null, true], ['a', false]])
  })

  it('the step before stays until the new record is here, then they change in one go', async () => {
    const { drawn, stand, answer } = make()
    stand({ record: 'a' })
    stand()
    vi.advanceTimersByTime(HOLD_MS - 1)
    expect(drawn).toEqual([['a', false]])
    await answer(0, 'b')
    vi.advanceTimersByTime(HOLD_MS)
    expect(drawn).toEqual([['a', false], ['b', false]])
  })

  it('a record that is late is said to be coming', async () => {
    const { drawn, stand, answer } = make()
    stand({ record: 'a' })
    stand()
    vi.advanceTimersByTime(HOLD_MS)
    expect(drawn.at(-1)).toEqual([null, true])
    await answer(0, 'b')
    expect(drawn.at(-1)).toEqual(['b', false])
  })

  it('steps that come faster than their records do not keep the old one for good', async () => {
    const { drawn, stand, answer } = make()
    stand({ record: 'a' })
    for (let i = 0; i < 4; i++) {
      stand()
      vi.advanceTimersByTime(HOLD_MS / 3)
    }
    expect(drawn.filter(([, p]) => p)).toHaveLength(1)
    await answer(0, 'old') // an overtaken answer is not drawn
    expect(drawn.at(-1)).toEqual([null, true])
  })

  it('a failed fetch is not kept quiet', async () => {
    const { drawn, stand, answer } = make()
    stand({ record: 'a' })
    stand()
    await answer(0, null)
    expect(drawn.at(-1)).toEqual([null, true])
  })

  it('what is drawn for something else (another state, another run) is never kept', () => {
    const { drawn, stand } = make()
    stand({ record: 'a' })
    stand({ same: false })
    expect(drawn.at(-1)).toEqual([null, true])
  })

  it('dropped, nothing more is drawn', async () => {
    const { hold, drawn, stand, answer } = make()
    stand({ record: 'a' })
    stand()
    hold.drop()
    await answer(0, 'b')
    vi.advanceTimersByTime(HOLD_MS)
    expect(drawn).toEqual([['a', false]])
  })
})
