// One undo history: a list of states and where we stand in it. Edits of one kind made close
// together (typing a word) are one step, as a text field's own undo groups them.

const GROUP_MS = 1000

export class History<T> {
  private states: { s: T; key?: string; at: number }[]
  private i = 0

  constructor(initial: T) {
    this.states = [{ s: initial, at: -Infinity }]
  }

  get now(): T {
    return this.states[this.i].s
  }

  /** `s` becomes the state now; `key` groups it with the step before when that was the same kind,
   * less than a second ago */
  push(s: T, key?: string, at: number = Date.now()): void {
    this.states.length = this.i + 1
    const top = this.states[this.i]
    if (key && top.key === key && at - top.at < GROUP_MS && this.i > 0) {
      this.states[this.i] = { s, key, at }
      return
    }
    this.states.push({ s, key, at })
    this.i++
  }

  undo(): T | null {
    if (this.i === 0) return null
    return this.states[--this.i].s
  }

  redo(): T | null {
    if (this.i >= this.states.length - 1) return null
    return this.states[++this.i].s
  }

  reset(s: T): void {
    this.states = [{ s, at: -Infinity }]
    this.i = 0
  }
}
