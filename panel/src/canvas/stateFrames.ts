// The recorded frame of each state (from earlier runs), loaded once per scenario. A scenario
// switch starts from none, so a state never shows another scenario's frame; a failed load is
// asked again on the next want (the next step, a reconnect).
import { api } from '../api/client'
import type { StateFrames } from '../api/contract'

export interface FramesLoader {
  /** the frames of scenario `id`: empty until they have loaded */
  get(id: string): StateFrames
  /** load `id` unless it is loaded or on its way */
  want(id: string): void
}

/** `fetch`, with one request on its way per scenario: the canvas and the inspector both ask as the
 * panel opens, and the daemon reads every recent run's log for each request. */
export function oneAtATime(fetch: (id: string) => Promise<StateFrames>): (id: string) => Promise<StateFrames> {
  const onTheWay = new Map<string, Promise<StateFrames>>()
  return (id) => {
    const had = onTheWay.get(id)
    if (had) return had
    const p = fetch(id).finally(() => onTheWay.delete(id))
    onTheWay.set(id, p)
    return p
  }
}
/** the panel's own: what every loader asks through */
export const askStateFrames = oneAtATime((id) => api.stateFrames(id))

export function createFramesLoader(fetch: (id: string) => Promise<StateFrames>, onLoad: () => void): FramesLoader {
  let forId: string | null = null
  let frames: StateFrames = {}
  let state: 'idle' | 'loading' | 'loaded' = 'idle'
  let token = 0

  return {
    get: (id) => (id === forId && state === 'loaded' ? frames : {}),
    want(id) {
      if (id === forId && state !== 'idle') return
      forId = id
      frames = {}
      state = 'loading'
      const t = ++token
      fetch(id).then(
        (f) => {
          if (t !== token) return
          frames = f
          state = 'loaded'
          onLoad()
        },
        () => {
          if (t === token) state = 'idle'
        },
      )
    },
  }
}
