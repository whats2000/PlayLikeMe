import { expect, test } from '@playwright/test'
import { AHEAD, ahead, CUBIC_OUT, EASE, type Sample } from './glide'

/** a move of 180 ms from 30 to 0 that starts at 100 ms, drawn every `every` ms */
const drawn = (every: number, at: (k: number) => number): Sample[] =>
  Array.from({ length: Math.ceil(700 / every) + 2 }, (_, i) => ({ t: i * every, v: 30 - 30 * at(Math.min(1, Math.max(0, (i * every - 100) / 180))) }))

for (const [name, curve] of [['--ease', EASE], ['the canvas', CUBIC_OUT]] as const)
  test(`a move along the curve of ${name} is one at any frame rate`, () => {
    for (const every of [7, 16.7, 33, 60, 100, 200]) expect(ahead(drawn(every, curve), 180, curve), `${every} ms a frame`).toBeLessThan(AHEAD)
  })

test('a jump is not, nor a move that starts with one', () => {
  for (const every of [7, 16.7, 33]) {
    expect(ahead(drawn(every, (k) => (k > 0 ? 1 : 0)), 180), `${every} ms a frame`).toBeGreaterThan(AHEAD)
    expect(ahead(drawn(every, (k) => (k > 0 ? 0.75 + 0.25 * EASE(k) : 0)), 180), `${every} ms a frame, part of the way`).toBeGreaterThan(AHEAD)
  }
  expect(ahead([{ t: 0, v: 5 }, { t: 16, v: 5 }], 180)).toBe(Infinity)
})

test('an animation the browser started late, from an earlier time, is still a move; with none it is a jump', () => {
  const late = [{ t: 0, v: 0 }, { t: 200, v: 0 }, { t: 217, v: 1 }]
  expect(ahead(late, 180, undefined, 0)).toBeLessThan(AHEAD)
  expect(ahead(late, 180, undefined, 200)).toBeGreaterThan(AHEAD)
  expect(ahead(late, 180)).toBeGreaterThan(AHEAD)
})
