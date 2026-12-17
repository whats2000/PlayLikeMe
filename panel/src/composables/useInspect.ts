// What the inspector's views share: the decision record of a step (fetched on demand), the
// recorded frame of each state, and the step-change rule (the open rule goes back to the one
// that decided).
import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import { api } from '../api/client'
import type { StateFrames, UiEvent, UiRule } from '../api/contract'
import { createFramesLoader } from '../canvas/stateFrames'
import { frameOf, lastIn } from '../domain/inspect'
import { createStepHold } from '../domain/stepHold'
import { verdictOf, type Verdict } from '../domain/verdict'
import { useCanvas } from '../stores/canvas'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import { refKey, useSelection } from '../stores/selection'

/** The rules of step `k` (-1: none), and the step they are of (`at`): while the record of a new step
 * is fetched the step before stays, so a live run does not make the view blink (stepHold), and a
 * view shows `at` throughout. Nothing is kept from another run or another `key` (the state, the
 * event). `pending` while a record that should come has not: late, or the fetch failed (asked
 * again on the next snapshot from the daemon). Never a false "not reached" for a step whose
 * record is missing. */
export function useStepRules(k: Ref<number>, key: () => string = () => '') {
  const run = useRun()
  const conn = useConnection()
  const rules = shallowRef<UiRule[] | null>(null)
  const pending = ref(false)
  const drawn = ref(k.value)
  const at = computed(() => Math.min(drawn.value, (run.doc?.run?.steps.length ?? 0) - 1))
  const hold = createStepHold<UiRule[]>()
  let of = ''
  function load(): void {
    const i = k.value
    const s = i >= 0 ? run.doc?.run?.steps[i] : undefined
    if (!s) {
      hold.drop()
      drawn.value = i
      rules.value = null
      pending.value = false
      return
    }
    const now = `${run.doc?.run?.id}\n${key()}`
    const same = now === of && !conn.offline
    of = now
    hold.stand({
      record: s.rules,
      ask: () => run.rulesAt(i),
      same,
      draw: (r, wait) => {
        drawn.value = i
        rules.value = r
        pending.value = wait
      },
    })
  }
  watch([k, () => run.doc, key], load, { immediate: true })
  const off = conn.on('snapshot', () => {
    if (pending.value) load()
  })
  onBeforeUnmount(() => {
    off?.()
    hold.drop()
  })
  return { at, rules, pending }
}

// one loader for the inspector: the recorded frame of each state of the scenario shown
const EMPTY: StateFrames = Object.freeze({}) as StateFrames
const recorded = shallowRef<StateFrames>(EMPTY)
let shownId: string | null = null
function publish(): void {
  const now = shownId ? loader.get(shownId) : EMPTY
  const v = Object.keys(now).length ? now : EMPTY
  if (v !== recorded.value) recorded.value = v
}
const loader = createFramesLoader((id) => api.stateFrames(id), publish)

/** The recorded frame of each state of the scenario shown (from earlier runs). A load that
 * failed is asked again on the next snapshot (a reconnect), not on every step. */
export function useRecordedFrames(): Ref<StateFrames> {
  const run = useRun()
  const conn = useConnection()
  watch(
    () => run.doc?.scenario.id,
    (id) => {
      shownId = id ?? null
      if (id) loader.want(id)
      publish()
    },
    { immediate: true },
  )
  const off = conn.on('snapshot', () => {
    if (shownId) loader.want(shownId)
  })
  onBeforeUnmount(() => off?.())
  return recorded
}

/** One event at the step the inspector stands on: the latest step of its state at or before the
 * current one (a global event inside a state uses the state entered; on level 1 the current step),
 * that step's record and frame. */
export function useEventStep(state: () => string, id: () => string) {
  const run = useRun()
  const canvas = useCanvas()
  const recorded = useRecordedFrames()
  const steps = computed(() => run.doc?.run?.steps ?? [])
  const sid = computed(() => state() || (canvas.level.kind === 'state' ? canvas.level.id : '') || null)
  const def = computed<UiEvent | null>(() => {
    const sc = run.doc?.scenario
    if (!sc) return null
    const own = sc.states.find((x) => x.id === state())?.events.find((e) => e.id === id())
    return own ?? [...sc.global_events, ...sc.on_unknown].find((e) => e.id === id()) ?? null
  })
  const now = computed(() => (sid.value ? lastIn(steps.value, sid.value, run.index) : Math.min(run.index, steps.value.length - 1)))
  const { at: k, rules, pending } = useStepRules(now, () => `${sid.value}\n${state()}\n${id()}`)
  const rule = computed<UiRule | null>(() => rules.value?.find((r) => r.event_id === id()) ?? null)
  const verdict = computed<Verdict | null>(() =>
    k.value < 0 ? { kind: 'not_reached' } : rules.value ? verdictOf(rule.value ?? undefined, def.value ?? ({ enabled: true } as UiEvent)) : null,
  )
  const shown = computed(() => frameOf(steps.value, run.doc?.run?.frame_ranges ?? [], k.value, recorded.value, sid.value))
  return { steps, sid, def, k, rules, pending, rule, verdict, shown }
}

/** A new step or a new selection: the open rule and evidence go back to the deciding ones (the
 * frame viewer's zoom stays); a change selection clears the header line. The caller must be
 * mounted whenever these can change, open inspector or not. */
export function useInspectorReset(): void {
  const run = useRun()
  const sel = useSelection()
  const ins = useInspector()
  watch([() => run.index, () => (sel.primary ? refKey(sel.primary) : '')], () => {
    ins.reset()
    if (sel.primary?.kind === 'change') ins.head = {}
  })
}
